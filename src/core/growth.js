/*
 * X Creator OS · 续写与回看（Growth Engine P0，见 docs/GROWTH_ENGINE.md）：纯函数，可在 Node 中测试。
 *
 * 流程：选一条自己的帖子 → 回答「这次多给读者什么」→ 先手写续篇（可选请 AI 协助）→ 发布后由本人确认是哪条新帖 → 并排回看两条帖子。
 *
 * 存储：xcos:growth:<handle 小写> = { v, handle, links, drafts, updatedAt }
 *   links[childId]  = { parentId, childId, confirmedAt, changeNote, draftId, parentKind, childKind }（每条续篇只有一个直接来源）
 *   drafts[draftId] = { id, parentId, parentKind, value, valueNote, text, createdAt, updatedAt, pendingChildId, pendingAt }
 * 所有 ID 是字符串，时间是 UTC 毫秒。原帖与续篇的正文、数据沿用上游的 acct:<handle>.posts，这里不另存；
 * 素材与 AI 的完整回复只在内存中，不落库。
 *
 * 写入只经后台 Service Worker 的 xcos:growth-op 串行执行（applyOp），两个标签页同时写入不会互相覆盖。
 */
(function (root) {
  'use strict';

  const KEY_PREFIX = 'xcos:growth:';
  const STATE_VERSION = 1;
  const MAX_DRAFTS = 200;
  const MAX_LINKS = 2000;
  /* 续篇草稿与补填的原帖正文最长 12000 字（与写稿的单条上限 copilot.MAX_DRAFT_LEN 一致；原为 4000） */
  const MAX_TEXT = 12000;
  /* 所有续篇草稿正文合计上限（字）：单条上限提高到 12000 后，200 条全写满会占去扩展存储配额的大半；
   * 超过时只保留最近更新的草稿（至少保留最新一条），合计不超过约 1.8 MB */
  const MAX_DRAFT_CHARS = 600000;
  const MAX_NOTE = 280;
  const MAX_MATERIAL = 2000;
  const MAX_PARENT_TEXT = 1200;
  const SNOWFLAKE_EPOCH = 1288834974657;
  const NOTE_ONLY = 'none';

  /** 「这次多给读者什么？」的选项；none 表示还没有新增价值，只存笔记 */
  const VALUE_TYPES = [
    {
      id: 'case',
      zh: '补案例',
      en: 'Add a case',
      ruleZh: '给一个具体案例：谁、在什么情况下、怎么做、结果如何；案例细节只能来自原帖、说明或素材。',
      ruleEn: 'Give one concrete case: who, in what situation, what they did, what happened. Case details may only come from the original post, the note or the material.',
    },
    {
      id: 'qa',
      zh: '答疑',
      en: 'Answer questions',
      ruleZh: '回答读者对原帖最常问的问题；问题来自创作者的说明或素材，一问一答写清楚。',
      ruleEn: "Answer the questions readers asked about the original post. Take the questions from the creator's note or material and answer each one plainly.",
    },
    {
      id: 'fix',
      zh: '订正',
      en: 'Correct',
      ruleZh: '直接指出原帖哪里不准确或不完整，给出更正后的说法与理由；坦诚，不找借口。',
      ruleEn: 'Say plainly what in the original post was inaccurate or incomplete, then give the corrected version and why. Be candid, no excuses.',
    },
    {
      id: 'data',
      zh: '补数据',
      en: 'Add data',
      ruleZh: '补上原帖缺的数字或对比；数字只能来自素材，没有就写【待查】。',
      ruleEn: 'Add the numbers or comparison the original post lacked. Numbers may only come from the material; if there are none, write [VERIFY].',
    },
  ];
  const VALUE_IDS = VALUE_TYPES.map((v) => v.id);

  const KIND_LABELS = {
    post: { zh: '帖子', en: 'Post' },
    reply: { zh: '回复', en: 'Reply' },
    article: { zh: '文章', en: 'Article' },
  };

  /**
   * 第 1 步核对的结论（docs/GROWTH_ENGINE.md §2）：现有来源都给不出「指标截至时间」，因此读数时间一律为未知，
   * 不记录 48 小时读数，也不显示提升百分比。
   */
  const SOURCES = {
    analytics_content: {
      zh: '数据分析 › 内容',
      en: 'Analytics › Content',
      scope: 'analytics_impressions',
      asOfTime: false,
    },
  };

  /* ---------- 基础 ---------- */

  function hk(handle) {
    return String(handle || '').trim().replace(/^@+/, '').toLowerCase();
  }

  function storageKey(handle) {
    const k = hk(handle);
    return k ? KEY_PREFIX + k : '';
  }

  /** X 帖子 ID：只接受数字字符串（也挡住 __proto__ 之类的键） */
  function validId(id) {
    return typeof id === 'string' && /^\d{1,25}$/.test(id) && !/^0+$/.test(id);
  }

  function validDraftId(id) {
    return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id);
  }

  function clip(s, n) {
    return String(s == null ? '' : s).replace(/\r\n?/g, '\n').trim().slice(0, n);
  }

  function num(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }

  function valueType(id) {
    return VALUE_TYPES.find((v) => v.id === id) || null;
  }

  function normValue(v) {
    if (v === NOTE_ONLY) return NOTE_ONLY;
    return VALUE_IDS.includes(v) ? v : '';
  }

  function valueLabel(id, lang) {
    if (id === NOTE_ONLY) return lang === 'en' ? 'Not sure yet (note only)' : '还没想好（只存笔记）';
    const t = valueType(id);
    return t ? (lang === 'en' ? t.en : t.zh) : '';
  }

  function kindLabel(kind, lang) {
    const k = KIND_LABELS[kind];
    if (!k) return lang === 'en' ? 'Unknown type' : '类型未知';
    return lang === 'en' ? k.en : k.zh;
  }

  /** X Creator OS 总开关与「续写与回看」开关都打开才启用；配置没读到时按关闭处理 */
  function featureOn(config) {
    return !!(config && config.enabled !== false && !(config.growth && config.growth.enabled === false));
  }

  /** 雪花 ID 中的发布时间（毫秒）；不是雪花 ID 时为 null */
  function snowflakeMs(id) {
    if (typeof id !== 'string' || !/^\d{15,25}$/.test(id)) return null;
    try {
      const ms = Number(BigInt(id) >> BigInt(22)) + SNOWFLAKE_EPOCH;
      return ms > SNOWFLAKE_EPOCH && ms < 4102444800000 ? ms : null;
    } catch (e) {
      return null;
    }
  }

  /**
   * 解析用户粘贴的帖子链接或 ID：返回 { id, handle }（handle 为链接里的账号，没有时为 null），无法识别时为 null。
   * 链接里的账号只能用来排除别人的帖子，不能证明是自己的（X 会把任意账号路径跳到真正的作者）。
   */
  function parsePostRef(input) {
    const s = String(input == null ? '' : input).trim();
    if (!s) return null;
    if (/^\d+$/.test(s)) return validId(s) ? { id: s, handle: null } : null;
    let u;
    try {
      u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
    } catch (e) {
      return null;
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const host = u.hostname.toLowerCase().replace(/^(www|mobile)\./, '');
    if (host !== 'x.com' && host !== 'twitter.com') return null;
    let m = /^\/i\/(?:web\/)?status\/(\d+)(?:\/|$)/.exec(u.pathname);
    if (m) return validId(m[1]) ? { id: m[1], handle: null } : null;
    m = /^\/([A-Za-z0-9_]{1,15})\/status(?:es)?\/(\d+)(?:\/|$)/.exec(u.pathname);
    if (!m || !validId(m[2])) return null;
    return { id: m[2], handle: m[1].toLowerCase() === 'i' ? null : m[1] };
  }

  /** 只接受当前账号「数据分析 › 内容」里同步到的帖子（上游只在账号一致时入库） */
  function resolveOwnPost(posts, ref, currentHandle) {
    if (!ref || !validId(ref.id)) return { ok: false, code: 'bad_ref' };
    if (ref.handle && hk(ref.handle) !== hk(currentHandle)) return { ok: false, code: 'other_account' };
    const post = (Array.isArray(posts) ? posts : []).find((p) => p && String(p.id) === ref.id);
    if (!post) return { ok: false, code: 'not_synced', id: ref.id };
    return { ok: true, post };
  }

  /* ---------- 读数：真零、缺值与时间未知分开 ---------- */

  /**
   * 帖子的最新已知数值；未知时为 null。
   * 新数据由 parse.js 在 unknown 中列出接口没给的指标；旧数据没有 unknown，缺值已被记成 0，0 无法与真零区分，按未知处理。
   */
  function metricValue(post, field) {
    if (!post) return null;
    const v = Number(post[field]);
    if (!Number.isFinite(v) || v < 0) return null;
    if (Array.isArray(post.unknown)) return post.unknown.includes(field) ? null : v;
    return v > 0 ? v : null;
  }

  /** 回看的一侧：帖子不在本机时 found 为 false；readAt 为指标截至时间（现有来源都给不出，恒为 null） */
  function postSide(post, id) {
    if (!post) return { id: String(id || ''), found: false, kind: '', text: '', createdAt: null, impressions: null, bookmarks: null, readAt: null, source: '', scope: '', legacy: false };
    const src = SOURCES.analytics_content;
    return {
      id: String(post.id),
      found: true,
      kind: KIND_LABELS[post.kind] ? post.kind : '',
      text: String(post.text || ''),
      createdAt: Number.isFinite(Number(post.createdAt)) ? Number(post.createdAt) : null,
      impressions: metricValue(post, 'impressions'),
      bookmarks: metricValue(post, 'bookmarks'),
      readAt: null,
      source: 'analytics_content',
      scope: src.scope,
      legacy: !Array.isArray(post.unknown),
    };
  }

  /**
   * 两侧能否比较：帖子类型、来源与口径、读数时间与帖龄都一致且数值已知才可比，可比时才给提升比例。
   * 原因：missing_post / kind_differs / time_unknown / scope_differs / age_differs / value_missing
   */
  function comparability(a, b) {
    const reasons = [];
    if (!a || !b || !a.found || !b.found) reasons.push('missing_post');
    else {
      if (!a.kind || a.kind !== b.kind) reasons.push('kind_differs');
      if (!Number.isFinite(a.readAt) || !Number.isFinite(b.readAt)) reasons.push('time_unknown');
      else if (a.source !== b.source || a.scope !== b.scope) reasons.push('scope_differs');
      else if (!Number.isFinite(a.createdAt) || !Number.isFinite(b.createdAt)
        || Math.abs((a.readAt - a.createdAt) - (b.readAt - b.createdAt)) > 4 * 3600000) reasons.push('age_differs');
      if (a.impressions == null || b.impressions == null) reasons.push('value_missing');
    }
    const comparable = reasons.length === 0;
    const uplift = comparable && a.impressions > 0 ? (b.impressions - a.impressions) / a.impressions : null;
    return { comparable, reasons, uplift };
  }

  function reasonText(code, lang) {
    const T = {
      missing_post: ['有一条帖子不在本机已同步的数据里', 'One of the posts is not in the synced data'],
      kind_differs: ['两条帖子类型不同', 'The posts are of different types'],
      time_unknown: ['读数截至时间未知（数据分析只给累计值）', 'Reading time unknown (Analytics gives running totals only)'],
      scope_differs: ['两边的数据来源或口径不同', 'Different data source or metric'],
      age_differs: ['读数时两条帖子的帖龄不同', 'The posts were read at different ages'],
      value_missing: ['有一边缺少曝光数', 'Views missing on one side'],
    };
    const t = T[code];
    return t ? (lang === 'en' ? t[1] : t[0]) : code;
  }

  /* ---------- 状态 ---------- */

  function emptyState(handle) {
    return { v: STATE_VERSION, handle: hk(handle), links: {}, drafts: {}, updatedAt: 0 };
  }

  function kindOrEmpty(k) {
    return KIND_LABELS[k] ? k : '';
  }

  function normLink(key, l) {
    if (!l || typeof l !== 'object') return null;
    const childId = String(l.childId || '');
    const parentId = String(l.parentId || '');
    if (childId !== key || !validId(childId) || !validId(parentId) || childId === parentId) return null;
    return {
      parentId,
      childId,
      confirmedAt: num(l.confirmedAt),
      changeNote: clip(l.changeNote, MAX_NOTE),
      draftId: validDraftId(l.draftId) ? l.draftId : '',
      parentKind: kindOrEmpty(l.parentKind),
      childKind: kindOrEmpty(l.childKind),
    };
  }

  /** 按更新时间从新到旧，保留不超过 MAX_DRAFTS 条、正文合计不超过 MAX_DRAFT_CHARS 字的草稿（最新一条总是保留） */
  function newestDrafts(list) {
    const sorted = list.slice().sort((a, b) => b.updatedAt - a.updatedAt);
    const out = [];
    let chars = 0;
    for (const d of sorted) {
      if (out.length >= MAX_DRAFTS) break;
      const n = String(d.text || '').length;
      if (out.length && chars + n > MAX_DRAFT_CHARS) break;
      out.push(d);
      chars += n;
    }
    return out;
  }

  function normDraft(key, d) {
    if (!d || typeof d !== 'object' || d.id !== key || !validDraftId(key) || !validId(String(d.parentId || ''))) return null;
    const pending = validId(String(d.pendingChildId || '')) && String(d.pendingChildId) !== String(d.parentId) ? String(d.pendingChildId) : '';
    return {
      id: key,
      parentId: String(d.parentId),
      parentKind: kindOrEmpty(d.parentKind),
      value: normValue(d.value),
      valueNote: clip(d.valueNote, MAX_NOTE),
      text: clip(d.text, MAX_TEXT),
      createdAt: num(d.createdAt),
      updatedAt: num(d.updatedAt),
      pendingChildId: pending,
      pendingAt: pending ? num(d.pendingAt) : 0,
    };
  }

  /** 沿父链向上找祖先（含自身），遇到环时停止 */
  function ancestors(links, id) {
    const seen = new Set();
    let cur = id;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const l = links[cur];
      cur = l ? l.parentId : '';
    }
    return seen;
  }

  /**
   * 读出时规范化：丢弃格式不对的记录、自连与环（按确认时间先后保留，后确认的成环记录丢弃），按上限截断。
   * 旧版本或缺字段的数据都能读；handle 一律以存储键对应的账号为准。
   */
  function normalizeState(raw, handle) {
    const st = emptyState(handle);
    const r = raw && typeof raw === 'object' ? raw : {};
    st.updatedAt = num(r.updatedAt);
    const linkList = [];
    if (r.links && typeof r.links === 'object') {
      for (const key of Object.keys(r.links)) {
        const l = normLink(key, r.links[key]);
        if (l) linkList.push(l);
      }
    }
    linkList.sort((a, b) => (a.confirmedAt - b.confirmedAt) || (a.childId < b.childId ? -1 : 1));
    for (const l of linkList) {
      if (ancestors(st.links, l.parentId).has(l.childId)) continue;
      st.links[l.childId] = l;
    }
    const keepLinks = Object.values(st.links).sort((a, b) => b.confirmedAt - a.confirmedAt).slice(0, MAX_LINKS);
    if (keepLinks.length < Object.keys(st.links).length) {
      st.links = {};
      for (const l of keepLinks) st.links[l.childId] = l;
    }
    const draftList = [];
    if (r.drafts && typeof r.drafts === 'object') {
      for (const key of Object.keys(r.drafts)) {
        const d = normDraft(key, r.drafts[key]);
        if (d) draftList.push(d);
      }
    }
    for (const d of newestDrafts(draftList)) st.drafts[d.id] = d;
    return st;
  }

  /**
   * 导入：把另一份续写记录并入本机，不删除本机的任何记录。
   * 关联：续篇在本机已有关联时保留本机的（不改绑，记为冲突）；并入后会成环的跳过。草稿：本机没有的才加入。
   * 返回 { state, counts: { links, drafts, conflicts, skipped } }。
   */
  function mergeState(localRaw, incomingRaw, handle) {
    const st = normalizeState(localRaw, handle);
    const inc = normalizeState(incomingRaw, handle);
    const counts = { links: 0, drafts: 0, conflicts: 0, skipped: 0 };
    const incLinks = Object.values(inc.links).sort((a, b) => (a.confirmedAt - b.confirmedAt) || (a.childId < b.childId ? -1 : 1));
    for (const l of incLinks) {
      const cur = st.links[l.childId];
      if (cur) {
        if (cur.parentId !== l.parentId) counts.conflicts++;
        continue;
      }
      if (ancestors(st.links, l.parentId).has(l.childId)) {
        counts.skipped++;
        continue;
      }
      st.links[l.childId] = l;
      counts.links++;
    }
    for (const d of Object.values(inc.drafts)) {
      if (st.drafts[d.id]) continue;
      st.drafts[d.id] = d;
      counts.drafts++;
    }
    // 再规范化一次：套用条数上限
    const out = normalizeState(st, handle);
    out.updatedAt = st.updatedAt;
    return { state: out, counts };
  }

  /* ---------- 写入（只在后台串行执行） ---------- */

  function postMap(posts) {
    const m = new Map();
    for (const p of Array.isArray(posts) ? posts : []) {
      if (p && p.id != null) m.set(String(p.id), p);
    }
    return m;
  }

  function fail(st, code) {
    return { ok: false, code, state: st, changed: false };
  }

  function done(st, now, extra) {
    st.updatedAt = now;
    return Object.assign({ ok: true, state: st, changed: true }, extra || {});
  }

  /**
   * 执行一次写操作。ctx = { handle, posts（该账号 acct.posts）, now }。
   * op.type：
   *  - saveDraft { draft: { id, parentId, value, valueNote, text } }：原帖必须是该账号已同步的帖子
   *  - deleteDraft { draftId }
   *  - markPending { draftId, childId }：新帖还没同步、核对不了作者时记为待确认（不建立关联）
   *  - clearPending { draftId }
   *  - confirm { parentId, childId, changeNote, draftId }：两条都必须是该账号已同步的帖子，续篇晚于原帖；
   *      同一对重复确认不新增；续篇已关联到别的原帖时拒绝（先解除，不静默改绑）；拒绝自连与成环
   *  - unlink { childId, parentId }：只解除与界面上看到的一致的那条关联
   *  - clear {}：清除该账号的续写记录
   *  - merge { state }：导入另一份续写记录（mergeState；不删本机记录、不改绑）
   */
  function applyOp(raw, op, ctx) {
    const c = ctx || {};
    const now = num(c.now) || Date.now();
    const st = normalizeState(raw, c.handle);
    const o = op && typeof op === 'object' ? op : {};
    const posts = postMap(c.posts);

    if (o.type === 'saveDraft') {
      const d = o.draft || {};
      if (!validDraftId(d.id)) return fail(st, 'bad_draft');
      const parentId = String(d.parentId || '');
      if (!validId(parentId)) return fail(st, 'bad_ref');
      const parent = posts.get(parentId);
      if (!parent) return fail(st, 'parent_not_own');
      const prev = st.drafts[d.id];
      if (prev && prev.parentId !== parentId) return fail(st, 'draft_parent_changed');
      st.drafts[d.id] = {
        id: d.id,
        parentId,
        parentKind: kindOrEmpty(parent.kind),
        value: normValue(d.value),
        valueNote: clip(d.valueNote, MAX_NOTE),
        text: clip(d.text, MAX_TEXT),
        createdAt: prev ? prev.createdAt : now,
        updatedAt: now,
        pendingChildId: prev ? prev.pendingChildId : '',
        pendingAt: prev ? prev.pendingAt : 0,
      };
      const keep = newestDrafts(Object.values(st.drafts));
      st.drafts = {};
      for (const x of keep) st.drafts[x.id] = x;
      return done(st, now, { draftId: d.id });
    }

    if (o.type === 'deleteDraft') {
      if (!validDraftId(o.draftId) || !st.drafts[o.draftId]) return Object.assign(fail(st, 'absent'), { ok: true });
      delete st.drafts[o.draftId];
      return done(st, now);
    }

    if (o.type === 'markPending') {
      const d = validDraftId(o.draftId) ? st.drafts[o.draftId] : null;
      if (!d) return fail(st, 'no_draft');
      const childId = String(o.childId || '');
      if (!validId(childId)) return fail(st, 'bad_ref');
      if (childId === d.parentId) return fail(st, 'self_link');
      if (st.links[childId]) return fail(st, st.links[childId].parentId === d.parentId ? 'exists' : 'child_has_parent');
      const parent = posts.get(d.parentId);
      const childMs = snowflakeMs(childId);
      const parentMs = parent && Number.isFinite(Number(parent.createdAt)) ? Number(parent.createdAt) : snowflakeMs(d.parentId);
      if (childMs != null && parentMs != null && !(childMs > parentMs)) return fail(st, 'time_order');
      d.pendingChildId = childId;
      d.pendingAt = now;
      return done(st, now);
    }

    if (o.type === 'clearPending') {
      const d = validDraftId(o.draftId) ? st.drafts[o.draftId] : null;
      if (!d) return fail(st, 'no_draft');
      d.pendingChildId = '';
      d.pendingAt = 0;
      return done(st, now);
    }

    if (o.type === 'confirm') {
      const parentId = String(o.parentId || '');
      const childId = String(o.childId || '');
      if (!validId(parentId) || !validId(childId)) return fail(st, 'bad_ref');
      if (parentId === childId) return fail(st, 'self_link');
      const parent = posts.get(parentId);
      if (!parent) return fail(st, 'parent_not_own');
      const child = posts.get(childId);
      if (!child) return fail(st, 'child_unverified');
      if (!(num(child.createdAt) > num(parent.createdAt))) return fail(st, 'time_order');
      const draftId = validDraftId(o.draftId) && st.drafts[o.draftId] && st.drafts[o.draftId].parentId === parentId ? o.draftId : '';
      const existing = st.links[childId];
      if (existing) {
        if (existing.parentId !== parentId) return fail(st, 'child_has_parent');
        // 重复确认不新增关联；从草稿确认时只收掉这份草稿
        if (!draftId) return { ok: true, state: st, changed: false, code: 'exists' };
        delete st.drafts[draftId];
        return done(st, now, { code: 'exists' });
      }
      if (ancestors(st.links, parentId).has(childId)) return fail(st, 'cycle');
      st.links[childId] = {
        parentId,
        childId,
        confirmedAt: now,
        changeNote: clip(o.changeNote, MAX_NOTE),
        draftId,
        parentKind: kindOrEmpty(parent.kind),
        childKind: kindOrEmpty(child.kind),
      };
      // 确认后这份草稿的任务完成：删除草稿正文，只留关联与改动摘要
      if (draftId) delete st.drafts[draftId];
      return done(st, now);
    }

    if (o.type === 'unlink') {
      const childId = String(o.childId || '');
      const l = st.links[childId];
      if (!l) return { ok: true, state: st, changed: false, code: 'absent' };
      if (o.parentId != null && String(o.parentId) !== l.parentId) return fail(st, 'stale');
      delete st.links[childId];
      return done(st, now);
    }

    if (o.type === 'clear') {
      return done(emptyState(c.handle), now);
    }

    if (o.type === 'merge') {
      if (!o.state || typeof o.state !== 'object') return fail(st, 'bad_op');
      const m = mergeState(st, o.state, c.handle);
      if (!m.counts.links && !m.counts.drafts) return { ok: true, state: st, changed: false, counts: m.counts };
      return done(m.state, now, { counts: m.counts });
    }

    return fail(st, 'bad_op');
  }

  function errorText(code, lang) {
    const T = {
      bad_ref: ['认不出这个链接或 ID', 'Could not read that link or ID'],
      other_account: ['这条是其他账号的帖子：只能续写当前账号自己的帖子', "That post belongs to another account. You can only continue your own posts"],
      not_synced: ['本机还没有这条帖子的数据：打开「数据分析 › 内容」同步后再试', "This post is not synced yet. Open Analytics › Content once, then try again"],
      parent_not_own: ['原帖不在当前账号已同步的帖子里', 'The original post is not among the synced posts of this account'],
      child_unverified: ['还核对不了这条新帖的作者：已同步的帖子里没有它', "Can't verify the author of this post yet: it is not among the synced posts"],
      time_order: ['续篇必须晚于原帖发布', 'The follow-up must be published after the original'],
      self_link: ['不能把帖子关联到它自己', 'A post cannot follow itself'],
      cycle: ['这样关联会形成循环', 'This link would create a loop'],
      child_has_parent: ['这条帖子已经是另一条的续篇：先在回看里解除，再重新关联', 'That post already follows another post. Unlink it first'],
      exists: ['已经关联过了', 'Already linked'],
      stale: ['关联已变化，请刷新后再试', 'The link changed; refresh and retry'],
      no_draft: ['找不到这份草稿', 'Draft not found'],
      bad_draft: ['草稿编号无效', 'Invalid draft'],
      draft_parent_changed: ['草稿的原帖不能更换', "A draft's original post can't change"],
      disabled: ['「续写与回看」已关闭（扩展设置页 › 数据与隐私）', 'Follow-ups are turned off (extension options › Data & privacy)'],
      account_changed: ['账号已切换：请在当前账号重新打开', 'Account switched. Reopen it on the current account'],
      unavailable: ['后台暂时不可用，请刷新页面后重试', 'Background unavailable; reload the page and retry'],
    };
    const t = T[code];
    return t ? (lang === 'en' ? t[1] : t[0]) : (lang === 'en' ? 'Something went wrong' : '操作失败');
  }

  /* ---------- 读取视图 ---------- */

  function childrenOf(state, parentId) {
    const st = state || emptyState('');
    return Object.values(st.links || {}).filter((l) => l.parentId === parentId).sort((a, b) => b.confirmedAt - a.confirmedAt);
  }

  function draftsFor(state, parentId) {
    return Object.values((state && state.drafts) || {}).filter((d) => d.parentId === parentId).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  function draftStatus(d) {
    if (!d) return '';
    if (d.value === NOTE_ONLY || !d.value) return 'note';
    return d.pendingChildId ? 'pending' : 'draft';
  }

  /** 字符二元组 Dice 系数，只作「文字相近」的搜索提示，不据此建立关联 */
  function similarity(a, b) {
    const norm = (s) => String(s || '').toLowerCase().replace(/https?:\/\/\S+/g, '').replace(/[\s\p{P}\p{S}]+/gu, '').slice(0, 240);
    const x = norm(a);
    const y = norm(b);
    if (x.length < 2 || y.length < 2) return 0;
    const grams = (s) => {
      const m = new Map();
      for (let i = 0; i < s.length - 1; i++) {
        const g = s.slice(i, i + 2);
        m.set(g, (m.get(g) || 0) + 1);
      }
      return m;
    };
    const gx = grams(x);
    const gy = grams(y);
    let inter = 0;
    for (const [g, n] of gx) inter += Math.min(n, gy.get(g) || 0);
    return (2 * inter) / (x.length - 1 + y.length - 1);
  }

  /** 确认步骤的候选：当前账号已同步、晚于原帖的帖子（新的在前）；文字与草稿相近的排前面并标出，仍需本人点选 */
  function childCandidates(state, posts, parentId, opts) {
    const o = opts || {};
    const pm = postMap(posts);
    const parent = pm.get(String(parentId || ''));
    if (!parent) return [];
    const links = (state && state.links) || {};
    const list = [...pm.values()]
      .filter((p) => validId(String(p.id)) && String(p.id) !== parent.id && num(p.createdAt) > num(parent.createdAt))
      .sort((a, b) => num(b.createdAt) - num(a.createdAt))
      .slice(0, Number(o.limit) > 0 ? Number(o.limit) : 12)
      .map((p) => ({
        post: p,
        linkedTo: links[String(p.id)] ? links[String(p.id)].parentId : '',
        similar: o.draftText ? similarity(o.draftText, p.text) >= 0.6 : false,
      }));
    return list.filter((c) => c.similar).concat(list.filter((c) => !c.similar));
  }

  /** 回看：两侧数值、关联与可比较性分开给出 */
  function reviewModel(state, posts, childId) {
    const link = state && state.links ? state.links[String(childId || '')] : null;
    if (!link) return null;
    const pm = postMap(posts);
    const parent = postSide(pm.get(link.parentId), link.parentId);
    const child = postSide(pm.get(link.childId), link.childId);
    return { link, parent, child, compare: comparability(parent, child) };
  }

  const PENDING_MARK = '[【[]\\s*(?:待查|待核实|待核實|待补充|待補充|VERIFY|TBD)';

  /** 草稿里还有【待查】/【待补充】/ [VERIFY] 之类的标记时不能填入 X（X Creator OS 的系统规则让模型用【待补充：…】） */
  function hasPendingFactMark(text) {
    return new RegExp(PENDING_MARK, 'i').test(String(text || ''));
  }

  /** 每一处标记的起止位置，含括号；没有右括号时到行尾 */
  function pendingFactMarks(text) {
    return [...String(text || '').matchAll(new RegExp(`${PENDING_MARK}[^】\\]\\n]*[】\\]]?`, 'gi'))].map((m) => ({ start: m.index, end: m.index + m[0].length }));
  }

  /* ---------- 请 AI 协助 ---------- */

  /** 发送给 AI 的内容：原帖正文、新增方向与说明；素材只有勾选「发给 AI 参考」时才附上（填写素材时默认勾选，作者可取消） */
  function sendParts(input) {
    const o = input || {};
    return {
      parentText: clip(o.parentText, MAX_PARENT_TEXT),
      valueNote: clip(o.valueNote, MAX_NOTE),
      material: o.materialPublic ? clip(o.material, MAX_MATERIAL) : '',
    };
  }

  /**
   * 续篇提示词。输出格式与上游写稿相同（WHY / ANGLE / ```text```），用 copilot.parseDraftResponse 解析。
   * o = { parentText, parentKind, value, valueNote, material, materialPublic, lang, outputLang }
   */
  function buildSequelPrompt(o) {
    const x = o || {};
    const vt = valueType(x.value);
    if (!vt) return '';
    const parts = sendParts(x);
    const en = x.lang === 'en';
    const out = x.outputLang && x.outputLang.rule ? x.outputLang : null;
    const outSection = out ? ['', String(out.rule)] : [];
    const kind = kindLabel(x.parentKind, en ? 'en' : 'zh');
    if (en) {
      return [
        `You are a writing copilot for an X (Twitter) creator. Below is a ${kind.toLowerCase()} the creator already published. The creator wants to publish a new, standalone post as a follow-up that gives readers one new thing: ${vt.en}. Draft 3 follow-up candidates${out ? ` in ${out.en}` : ''}.`,
        '',
        "[The creator's published post]",
        parts.parentText || '(text unavailable)',
        '',
        `[What this follow-up adds: ${vt.en}]`,
        parts.valueNote || '(no extra note)',
        ...(parts.material ? ['', "[Material from the creator (use only these facts)]", parts.material] : []),
        '',
        '[Follow-up rules]',
        '1. It must make sense on its own: open with one line that ties it to the earlier post; do not restate the original.',
        `2. Focus on "${vt.en}": ${vt.ruleEn}`,
        '3. Use only facts, numbers and cases that appear in the original post, the note or the material. Never invent experiences, data, clients or quotes.',
        '4. Keep any [VERIFY] marks from the material as they are. If a fact is needed but not provided, write [VERIFY: what is missing] instead of filling it in.',
        "5. Sound like the creator, not like customer service or an AI; no hashtags.",
        ...outSection,
        '',
        '[Output format]',
        'First line starts with `WHY:` and says in one sentence what each follow-up adds. Then 3 candidates, each preceded by a line `ANGLE: <2-5 words>` and followed by a ```text``` code block containing only the ready-to-post body.',
      ].join('\n');
    }
    return [
      `你是 X（Twitter）创作者的写作副驾。下面是创作者本人已经发布的一条${kind}。创作者要另发一条独立的新帖作为续篇，给读者补上一样新东西：${vt.zh}。请起草 3 条续篇候选${out ? `（用${out.zh}）` : ''}。`,
      '',
      '【创作者本人已发布的原帖】',
      parts.parentText || '（原帖正文缺失）',
      '',
      `【这次多给读者的东西：${vt.zh}】`,
      parts.valueNote || '（创作者没有补充说明）',
      ...(parts.material ? ['', '【创作者提供的本次素材（只用这里的事实）】', parts.material] : []),
      '',
      '【续篇要求】',
      '1. 新帖要能单独看懂：开头一句交代接着哪个话题，不要整段复述原帖。',
      `2. 重点放在「${vt.zh}」：${vt.ruleZh}`,
      '3. 只用原帖、说明与素材里已有的事实、数字和案例，不要编造新的经历、数据、客户或引语。',
      '4. 素材里标了【待查】的内容，草稿里原样保留【待查】标记；需要事实却没有素材时写成【待查：要补什么】，不要自己填。',
      '5. 像创作者本人说话，不要客服腔与 AI 腔，不加 #标签。',
      ...outSection,
      '',
      '【输出格式】',
      '第一行用 `WHY:` 开头，一句话说明这几条续篇各补了什么；随后输出 3 条候选，每条前用一行 `ANGLE: <2-6字方向标签>`，再紧跟一个 ```text``` 代码块（代码块内只放可直接发布的正文）。',
    ].join('\n');
  }

  /** 点「请 AI 协助」前给作者看的发送内容（与 sendParts 一致） */
  function sendScopeItems(input, lang) {
    const p = sendParts(input);
    const en = lang === 'en';
    const items = [en ? 'the original post text' : '原帖正文', en ? 'the value you chose and your note' : '你选的新增方向与说明'];
    if (p.material) items.push(en ? 'this material' : '本次素材');
    return items;
  }

  const api = {
    KEY_PREFIX,
    STATE_VERSION,
    MAX_DRAFTS,
    MAX_DRAFT_CHARS,
    MAX_LINKS,
    MAX_TEXT,
    MAX_NOTE,
    MAX_MATERIAL,
    NOTE_ONLY,
    VALUE_TYPES,
    KIND_LABELS,
    SOURCES,
    hk,
    storageKey,
    mergeState,
    validId,
    validDraftId,
    valueType,
    valueLabel,
    kindLabel,
    featureOn,
    snowflakeMs,
    parsePostRef,
    resolveOwnPost,
    metricValue,
    postSide,
    comparability,
    reasonText,
    emptyState,
    normalizeState,
    applyOp,
    errorText,
    childrenOf,
    draftsFor,
    draftStatus,
    similarity,
    childCandidates,
    reviewModel,
    hasPendingFactMark,
    pendingFactMarks,
    sendParts,
    buildSequelPrompt,
    sendScopeItems,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { growth: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
