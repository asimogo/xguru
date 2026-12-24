/*
 * 选题研究的控制（docs/ARCHITECTURE.md §7.25）：把 xcos-opportunity.js 的纯函数接到画面上。同一份代码用在两处，由 host.place 区分：
 *  - 选题工作台（'workbench'，src/workbench/）：选题、读者问题、主张与证据、角度、找续写方向、改稿规则；
 *  - X 页面（main.js 的 XP.opportunityHost）：把帖子收进来、写稿面板里的材料与检查。研究本身不在这里做。
 *
 * 状态放在 ui.opp（按账号，切换账号即丢弃）；帖子正文、评论、粘贴的材料、AI 回复只在内存里，
 * 用户点「保存」后才经后台写入短摘录、主张与角度。画面由 opportunity-view.js 渲染。
 * 两处之间只经后台传：X → 工作台是收件箱与「已经读到的」，工作台 → X 是交给写稿面板的材料；都不写硬盘。
 *
 * 不变量：
 *  - 打开、排序、滚动、切换账号、看缓存都不联网、不调用模型；读取公开评论与 AI 分析各有自己的按钮。
 *    只有用户单独打开的「每日选题简报」例外（§7.26）：X 页面隔几分钟提醒后台一次，联网与调用模型都在后台，次数有上限。
 *  - 本人的帖子不对外查询；对外请求由后台按操作名重新拼出，这里只给操作名与编号。
 *  - 交给写稿面板的材料放在 cp.research，不进素材、思路与草稿；没有点「采用」的稿不写入草稿存储。
 *  - 行动限制在展示、交接、填入三处各算一次，只会更保守；没核实的数字换语言、换写法后仍带【待核实】。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const pick = (name, path) => (isNode ? require(path) : root.XP && root.XP[name]);
  const OP = () => pick('opportunity', '../core/xcos-opportunity.js');
  const FX = () => pick('xcosFx', '../core/xcos-fx.js');
  const TM = () => pick('textMatch', '../core/text-match.js');
  const G = () => pick('growth', '../core/growth.js');
  const XD = () => pick('xcosDraft', '../core/xcos-draft.js');
  const BR = () => pick('xcosBrief', '../core/xcos-brief.js');

  const DAY_MS = 24 * 3600000;
  const BM_POSTS = 40;
  const EXCERPT_CHARS = 1800; // 长文一次选进来的字数
  const LATE_MS = 25000; // 交给 X 页面后多久没动静就提醒
  const ASK_MAX = 200; // 一次问 X 页面多少条
  const BRIEF_STEPS = 12; // 一轮最多叫后台走几步
  const OWN_HITS = 10; // 「我后来发的帖子」：搜到的最多列几条
  const OWN_RELATED = 3;
  const OWN_RECENT = 5;
  const SEQ_ROWS = 30; // 续写页左边最多列几条
  const BRIEF_FIRST_MS = 30000; // X 页面打开多久后第一次提醒后台看看今天的简报
  const BRIEF_EVERY_MS = 5 * 60000;
  const COARSE_ID = 'coarse_satire'; // 粗鄙流（xcos-coarse.js 的 STYLE_ID）有自己的提示词，不带研究材料与规则
  const PAGE_ORIGINS = new Set(['radar', 'page', 'benchmark']); // 在 X 页面上读到过，正文本来就会随草稿保存
  const SEEN_ORIGINS = new Set(['radar', 'page', 'benchmark', 'fx']); // 作者来自读到的数据，不是只有链接

  const NO_METRICS = ['views', 'likes', 'replies', 'reposts', 'quotes', 'bookmarks'];

  const newId = () => `o${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const cut = (s, n) => String(s == null ? '' : s).slice(0, n);

  function createController(host) {
    const h = host || {};
    const wb = h.place === 'workbench';
    const now = () => (h.now ? h.now() : Date.now());
    const makeId = () => (h.newId ? h.newId() : newId());
    const lang = () => (h.lang && h.lang() === 'en' ? 'en' : 'zh');
    const L = (zh, en) => (lang() === 'en' ? en : zh);
    const render = () => { if (h.render) h.render(); };
    const uiObj = () => (h.getUi && h.getUi()) || {};
    const flags = () => OP().flags(h.config ? h.config() : null);
    const enabled = () => flags().on;
    const creator = (name, ...args) => (h.creator ? h.creator(name, ...args) : undefined);
    const handleKey = () => OP().hk(h.getHandle ? h.getHandle() : '');

    /* ---------- 会话 ---------- */

    function fresh(key) {
      return {
        handle: key, view: 'ideas', sort: 'default', more: false, history: false, state: null, rules: null, loadError: '',
        picked: new Map(), mine: new Set(), seen: new Map(), seeds: new Map(), added: new Set(), missed: new Set(), rev: 0, bm: '', anchor: '', tab: 'sources', work: new Map(), undo: '', armed: '',
        note: '', noteKind: '', noteAt: 'page', at: 'page', f: {}, importOpen: false, mergeOpen: false, rule: null, undoRule: null, fx: null, bmPages: {}, memo: null, seq: null, seqs: new Map(), seqQuery: '', sending: false, waiting: '',
        brief: null, briefUsage: null, briefing: false, briefLost: 0, briefOpen: '', briefSent: '', say: {}, pick: {}, send: {},
      };
    }

    /** 当前账号的会话；账号还没认出、功能关闭时为 null */
    function session() {
      const key = handleKey();
      if (!enabled() || !OP().storageKey(key)) return null;
      const ui = uiObj();
      if (!ui.opp || ui.opp.handle !== key) {
        ui.opp = fresh(key);
        ui.opp.ready = load(ui.opp);
      }
      return ui.opp;
    }

    const same = (o) => Boolean(o) && uiObj().opp === o && o.handle === handleKey();

    async function load(o) {
      const read = async (fn) => { try { return fn ? await fn(o.handle) : null; } catch (e) { return null; } };
      const [r, box, ids] = await Promise.all([read(h.loadState), read(wb && h.loadInbox), read(!wb && h.collected)]);
      if (!same(o)) return;
      const raw = r || {};
      o.loadError = r ? OP().stateProblem(raw.events, 'events') || OP().stateProblem(raw.rules, 'rules') : 'unavailable';
      o.state = OP().normalizeState(raw.events, o.handle);
      o.rules = OP().normalizeRules(raw.rules, o.handle);
      o.brief = BR().normalizeState(raw.brief, o.handle);
      o.briefUsage = raw.briefUsage || null;
      if (wb && briefOn()) o.view = 'brief'; // 开了每日简报的账号，打开先看今天的几条
      if (wb) receiveInbox(o, box);
      else o.added = new Set(ids || []);
      o.memo = null;
      render();
      if (wb) refresh(o); // 不等：睡着的 X 页面可能很久才回
    }

    /* ---------- X 页面 ⇄ 工作台 ---------- */

    /** 收件箱里的帖子：放进材料，标成「我收进来的」 */
    function receiveInbox(o, box) {
      for (const x of (box && Array.isArray(box.items) && box.items) || []) {
        putSource(o, x.source);
        if (!x.brief) o.mine.add(x.source.id);
        absorb(o, [{ id: x.source.id, replies: x.replies }]);
        const key = `${x.source.id}|${x.at}`;
        if (x.seed && !o.seeds.has(key)) o.seeds.set(key, { id: x.source.id, seed: x.seed, used: false });
      }
    }

    /** 记下 X 页面上「已经读到的」：正文、浏览快照、评论与行动限制 */
    function absorb(o, items) {
      for (const x of Array.isArray(items) ? items : []) {
        if (!x || !x.id) continue;
        const old = o.seen.get(x.id) || { source: null, replies: [], gate: null };
        o.seen.set(x.id, { source: x.source || old.source, replies: OP().mergeReplies(x.replies || [], old.replies), gate: x.gate || old.gate });
      }
      o.rev += 1;
    }

    /** 问开着的 X 页面：这些帖子读到了什么。只在本机的页面之间传，不联网 */
    async function refresh(o, ids) {
      if (!h.askPages) return false;
      const want = ids || board(o).events.flatMap((e) => e.memberIds);
      let list = [];
      try { list = await h.askPages(o.handle, want.filter((id) => /^\d+$/.test(id)).slice(0, ASK_MAX)); } catch (e) { list = []; }
      if (!same(o) || !list.length) return false;
      absorb(o, list);
      useSeen(o);
      render();
      return true;
    }

    /** X 页面回答工作台：只给同一个账号、只给已经在内存里的 */
    function answer(handle, ids) {
      const o = session();
      if (!o || wb || OP().hk(handle) !== o.handle) return [];
      return (Array.isArray(ids) ? ids : []).slice(0, ASK_MAX).map((raw) => {
        const id = String(raw);
        const facts = creator('factsFor', id);
        const replies = (creator('knownReplies', id) || []).slice(0, OP().INBOX.replies);
        return facts || replies.length ? { id, source: facts ? fromSeen(facts, 'page') : null, replies, gate: creator('gateFor', id) || null } : null;
      }).filter(Boolean);
    }

    /** 「+ 研究」：把这条和已经读到的评论收进工作台。不写热点、不投票、不标成已处理 */
    async function collect(o, id, facts, origin, seed) {
      const t = facts || creator('factsFor', id) || rowsOf(o, (x) => x && String(x.id) === String(id))[0];
      const s = t ? fromSeen(t, origin || 'page') : null;
      let r = null;
      try { r = s && h.sendInbox ? await h.sendInbox(o.handle, [{ source: s, replies: creator('knownReplies', s.id) || [], seed: seed || null }]) : null; } catch (e) { r = null; }
      if (!same(o)) return false;
      const ok = Boolean(r && r.ok);
      if (ok) { o.added = new Set(r.ids); o.missed.delete(String(id)); } else o.missed.add(String(id));
      return ok;
    }

    /** 这件事在 X 上已经读到的评论。自己写的不算读者；原帖就是自己发的时候留着，那是作者的回答 */
    const localReplies = (o, ev) => {
      const mine = headOf(ev).source.author === o.handle;
      return ev.memberIds.flatMap((id) => knownReplies(o, id)).filter((c) => mine || OP().hk(c.author) !== o.handle);
    };

    /** 正在看的这件事：读到过的评论直接用上，不必再点一次。已经读进来的不动，新的接在后面 */
    function useSeen(o) {
      const ev = wb && o.view === 'ideas' ? current(o) : null;
      const list = ev ? localReplies(o, ev) : [];
      if (list.length) readComments(o, list);
    }

    const knownReplies = (o, id) => (wb ? (o.seen.get(String(id)) || { replies: [] }).replies : creator('knownReplies', id) || []);

    function note(o, text, kind) {
      o.note = text || '';
      o.noteKind = kind || '';
      o.noteAt = o.at; // 只显示在操作发生的那一处
      return kind !== 'err';
    }

    const failed = (o, code) => note(o, OP().errorText(code), 'err');

    /** 同一页里的写操作排队发出，避免自己和自己冲突 */
    function queued(o, fn) {
      const run = (o.chain || Promise.resolve()).then(fn);
      o.chain = run.catch(() => {});
      return run;
    }

    async function send(o, store, op) {
      if (!same(o)) return { ok: false, code: 'account_changed' };
      if (!enabled() && op.type !== 'clear') return { ok: false, code: 'disabled' };
      const cur = store === 'rules' ? o.rules : o.state;
      const full = Object.assign({ opId: makeId(), epoch: (cur && cur.epoch) || '' }, op);
      let r = null;
      try { r = h.sendOp ? await h.sendOp(o.handle, store, full) : null; } catch (e) { r = null; }
      const res = r && typeof r === 'object' ? r : { ok: false, code: 'unavailable' };
      if (!same(o)) return { ok: false, code: 'account_changed' };
      if (res.state) applyStored(o, store, res.state);
      if (!res.ok) failed(o, res.code);
      return Object.assign({}, res, { opId: full.opId });
    }

    function applyStored(o, store, raw) {
      if (store === 'rules') o.rules = OP().normalizeRules(raw, o.handle);
      else o.state = OP().normalizeState(raw, o.handle);
      o.memo = null;
    }

    /* ---------- 候选与事件 ---------- */

    const acctOf = (o) => { const a = h.getAcct ? h.getAcct() : null; return a && OP().hk(a.handle) === o.handle ? a : null; };
    const ownPosts = (o) => { const a = acctOf(o); return a && Array.isArray(a.posts) ? a.posts : []; };
    const ownPost = (o, id) => ownPosts(o).find((p) => p && String(p.id) === String(id)) || null;
    /** 「内容」数据加上打开自己主页时看到的：刚发的只在后者里 */
    const allOwn = (o) => {
      const a = acctOf(o);
      const have = new Set(ownPosts(o).map((p) => p && String(p.id)));
      return ownPosts(o).concat((a && Array.isArray(a.pagePosts) ? a.pagePosts : []).filter((p) => p && !have.has(String(p.id))));
    };
    const anyOwn = (o, id) => allOwn(o).find((p) => p && String(p.id) === String(id)) || null;
    const isOwn = (o, s) => Boolean(s) && (s.author === o.handle || Boolean(ownPost(o, s.id)));

    function rowsOf(o, t) {
      const a = acctOf(o);
      return a && a.radar ? [a.radar.items, a.radar.extra].flatMap((x) => (Array.isArray(x) ? x : [])).filter(t || Boolean) : [];
    }

    /** 本页读到的浏览数快照，按来源分开放；不同来源的不混在一起算增长 */
    const withSamples = (id, extra) => {
      const list = creator('viewSamples', id);
      return Object.assign({}, extra, Array.isArray(list) && list.length ? { samples: { page: list } } : {});
    };

    const fromSeen = (t, origin, extra) => OP().sourceFrom(Object.assign({}, t, { retrievedAt: t.retrievedAt || t.observedAt || t.seenAt || null }), origin, withSamples(String(t.id || ''), Object.assign({ authorId: String(t.authorUserId || '') }, extra)));

    /** 参与整理的材料：热点里的（见 OP().hotSources），再加上手选的、对标页带过来的 */
    function pool(o, at) {
      const acct = acctOf(o);
      const hot = OP().hotSources(acct, at, { blocked: creator('blockedHandles') || [], handled: creator('handledPosts', o.handle) || null, make: (t, extra) => fromSeen(t, 'radar', extra) });
      const out = hot.list;
      const add = (s) => { if (s) out.push(s); };
      if (o.bm && acct) benchmarkPosts(acct, o.bm, at).forEach((t) => add(fromSeen(t, 'benchmark')));
      for (const s of o.picked.values()) add(s);
      for (const id of new Set(out.map((s) => s.id))) {
        const seen = o.seen.get(id);
        if (seen && seen.source) add(seen.source); // 页面读到的字段更全，缺的数字保持未知
      }
      return { sources: out, ranked: hot.ranked };
    }

    function benchmarkPosts(acct, handle, at) {
      const b = ((acct.benchmarks && acct.benchmarks.list) || []).find((x) => x && OP().hk(x.handle) === handle);
      return (b && Array.isArray(b.posts) ? b.posts : []).filter((p) => p && p.id && p.text && at - (p.createdAt || 0) <= 30 * DAY_MS)
        .sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0)).slice(0, BM_POSTS).map((p) => Object.assign({ authorHandle: b.handle, authorName: b.name }, p));
    }

    /** 整理结果按材料、人工决定与分钟缓存：同一份材料重绘时不重算 */
    function board(o) {
      const at = now();
      const acct = acctOf(o);
      const handled = creator('handledPosts', o.handle) || null;
      const sig = [acct, handled, o.rev, o.state && o.state.updatedAt, o.bm, Math.floor(at / 60000)];
      if (o.memo && o.memo.sig.every((x, i) => x === sig[i])) return o.memo;
      const p = pool(o, at);
      const g = OP().groupSources(p.sources, o.state ? o.state.overrides : null, at);
      const memo = { sig, at, ranked: p.ranked, sources: new Set(p.sources.map((s) => s.id)).size, live: g.events.filter((e) => !e.history), history: g.events.filter((e) => e.history), removed: g.removed, events: g.events };
      const covered = new Set(g.events.flatMap((e) => e.memberIds));
      memo.stored = o.state ? Object.values(o.state.events).filter((e) => !e.members.some((m) => covered.has(m.id))).sort((a, b) => b.updatedAt - a.updatedAt) : [];
      o.memo = memo;
      return memo;
    }

    /** 已保存事件对应的那条：成员重合最多的一个 */
    function savedFor(o, ev) {
      if (!o.state) return null;
      const n = (e) => e.members.filter((m) => ev.memberIds.includes(m.id)).length;
      return Object.values(o.state.events).filter(n).sort((a, b) => n(b) - n(a) || (a.id < b.id ? -1 : 1))[0] || null;
    }

    /** 保存过、但原帖已不在候选里的：用当时存下的短摘录重建，不去重新读取 */
    function rebuilt(o, saved) {
      const sources = saved.members.map((m) => {
        const own = saved.excerpts.filter((e) => e.sourceId === m.id);
        const text = own.map((e) => e.text).join('\n') || (m.id === saved.representativeId ? saved.topic : L('（原文没有保存）', '(text not kept)'));
        return OP().sourceFrom({ id: m.id, authorHandle: m.author, text, createdAt: m.at, url: m.url, missingMetrics: NO_METRICS, partial: true }, 'saved');
      }).filter(Boolean);
      const merges = saved.members.slice(1).map((m) => ({ a: saved.members[0].id, b: m.id }));
      return OP().groupSources(sources, { merges }, now()).events[0] || null;
    }

    function current(o) {
      if (!o.anchor) return null;
      const b = board(o);
      const live = b.events.find((e) => e.memberIds.includes(o.anchor));
      if (live) return live;
      const saved = o.state && Object.values(o.state.events).find((e) => e.members.some((m) => m.id === o.anchor));
      if (saved) return rebuilt(o, saved);
      const t = briefItem(o, [o.anchor]); // 简报里的那条已经不在热点里、浏览器也重开过：原文没有留，只剩归纳
      return t ? OP().groupSources([OP().sourceFrom({ id: t.id, authorHandle: t.author, text: t.topic, createdAt: t.publishedAt, missingMetrics: NO_METRICS, partial: true }, 'saved')], null, now()).events[0] || null : null;
    }

    /* ---------- 一个事件的研究 ---------- */

    const newAi = () => ({ open: false, status: '', error: '', result: null, dropped: [], key: '', requestId: '', reply: '', readiness: null, cached: false });

    function workFor(o, ev) {
      const key = ev.memberIds.find((id) => o.work.has(id));
      if (key) return o.work.get(key);
      const saved = savedFor(o, ev);
      const w = {
        raw: null, thread: [], conv: null, kind: {}, state: {}, off: {}, own: '', ownOn: false, direction: '', f: {}, inc: saved ? Object.assign({}, saved.increment) : { type: '', known: '', added: '' },
        angles: saved ? saved.angles.slice() : [], aiGaps: [], ai: newAi(), claimOpen: false, evidenceFor: '', kindsOpen: false, outline: '', outlineFor: '', incTouched: false,
      };
      o.work.set(ev.representativeId, w);
      return w;
    }

    const headOf = (ev) => ev.members.find((m) => m.source.id === ev.representativeId) || ev.members[0];

    /** 问题分析的输入：主帖 + 串文与其他来源 + 已读评论。raw 为 null 表示还没读 */
    function analysisOf(ev, w) {
      const head = headOf(ev);
      const extra = ev.members.filter((m) => m !== head).map((m) => ({ ref: m.source.id, id: m.source.id, text: m.source.text, facts: m.facts }))
        .concat(w.thread.map((t) => ({ ref: t.id, id: t.id, text: t.text })));
      return OP().analyzeComments({ post: { ref: head.source.id, id: head.source.id, text: head.source.text, facts: head.facts, partial: head.source.partial }, comments: w.raw ? OP().commentsFrom(w.raw, head.source.author) : null, extra, overrides: { kind: w.kind, state: w.state } });
    }

    /** 列表按「问题」排序时用：研究过的用研究结果，其余只看本页已经读到的回复；没有就是未读取 */
    function questionsOf(o) {
      const seen = new Map();
      return (ev) => {
        if (seen.has(ev.id)) return seen.get(ev.id);
        const key = ev.memberIds.find((id) => o.work.has(id));
        const w = key ? o.work.get(key) : null;
        let a = w && w.raw ? analysisOf(ev, w) : null;
        if (!a) {
          const local = localReplies(o, ev);
          a = local.length ? analysisOf(ev, { raw: local, thread: [], kind: {}, state: {} }) : { read: false, sample: 0, askers: null, groups: [], top: [] };
        }
        seen.set(ev.id, a);
        return a;
      };
    }

    /** 原评估与本地规则给出的行动限制；used 为这次用到的主张 */
    function gateOf(o, ev, used, postId) {
      const id = String(postId || ev.representativeId);
      const m = ev.members && ev.members.find((x) => x.source.id === id);
      const g = OP().stricter(creator('gateFor', id, m ? m.source : null), (o.seen.get(id) || {}).gate);
      return OP().limitAction(g.action || '', { hardBlock: g.hardBlock, handled: g.handled, unresolved: (used || []).filter((v) => v.unresolved).length });
    }

    function detail(o) {
      const ev = current(o);
      if (!ev) return null;
      const w = workFor(o, ev);
      const saved = savedFor(o, ev);
      const analysis = analysisOf(ev, w);
      const claims = saved ? OP().claimViews(saved) : [];
      const have = new Set(claims.map((v) => claimKey(v.claim)));
      const gaps = analysis.top.concat(w.aiGaps.filter((g) => !analysis.top.some((x) => x.refs.some((r) => g.refs.includes(r)))));
      const gate = gateOf(o, ev, claims);
      const evidence = claims.filter((v) => v.state === 'confirmed' || v.state === 'supported').length;
      const suggested = OP().suggestAngles(ev, { gaps: analysis.top, own: w.own, action: gate.action === 'VERIFY_FIRST' ? '' : gate.action });
      const mine = w.angles.map((a) => Object.assign({ mine: true }, a));
      const angles = mine.concat(suggested.angles.filter((a) => !mine.some((x) => x.title === a.title)).map((a) => Object.assign({ id: `s-${TM().hashText(a.title)}` }, a)));
      return {
        ev, w, saved, analysis, gaps, claims, gate, angles, verdict: suggested.verdict, needs: suggested.needs,
        drafts: OP().draftClaims(ev).filter((c) => !have.has(claimKey(c))).slice(0, 6),
        increment: OP().checkIncrement({ type: w.inc.type, added: w.inc.added, own: w.own || w.say || '', anyType: Boolean(w.say), sources: ev.members.map((m) => m.source), evidence }),
        own: ev.members.some((m) => isOwn(o, m.source)),
        ownPost: saved && saved.ownPostId ? anyOwn(o, saved.ownPostId) || { id: saved.ownPostId, text: '' } : null,
        ownFind: o.tab === 'own' ? ownFind(o, ev, w, saved) : null,
      };
    }

    /** 搜索框里填的：帖子链接或编号 → id；像链接又认不出 → bad；其余当关键词 → words */
    function readQuery(raw) {
      const q = cut(String(raw || '').trim(), 300);
      const ref = /^\d{1,14}$/.test(q) ? null : G().parsePostRef(q); // 短的数字当关键词，不当编号
      return { id: ref ? ref.id : '', bad: !ref && /^https?:\/\/|^(?:www\.)?(?:x|twitter)\.com\//i.test(q), words: q };
    }

    /** 「我后来发的帖子」：默认列出像是在写这件事的与最近发的；搜过就列搜到的。都在本机找 */
    function ownFind(o, ev, w, saved) {
      const a = acctOf(o);
      const posts = allOwn(o);
      const base = { count: posts.length, syncedAt: (a && a.updated && a.updated.content) || 0, query: w.ownQuery || '' };
      if (w.ownQuery) {
        const hits = OP().searchOwn(posts, w.ownQuery);
        return Object.assign(base, { total: hits.length, hits: hits.slice(0, OWN_HITS) });
      }
      const times = ev.members.map((m) => m.source.publishedAt).concat(saved ? saved.createdAt - DAY_MS : 0).filter((t) => t > 0);
      const r = OP().relatedOwn(posts, {
        texts: ev.members.slice(0, 6).map((m) => `${m.source.title || ''}\n${m.source.text}`).concat(w.angles.map((x) => x.title), w.inc.added || ''),
        authors: ev.members.map((m) => m.source.author), since: times.length ? Math.min(...times) : 0,
      });
      const related = r.related.slice(0, OWN_RELATED);
      return Object.assign(base, { related, recent: r.recent.slice(0, OWN_RECENT) });
    }

    const claimKey = (c) => [c.measure || c.statement, c.value, c.scope && c.scope.stage, c.scope && c.scope.version, c.scope && c.scope.date].map((x) => String(x || '')).join('|');

    /* ---------- 材料 ---------- */

    function putSource(o, s) {
      if (!s) return false;
      const prev = o.picked.get(s.id);
      o.picked.set(s.id, prev ? OP().mergeSources([prev, s])[0] : s);
      o.rev += 1;
      return true;
    }

    function openAt(o, id, section) {
      o.view = 'ideas';
      o.anchor = String(id);
      o.armed = '';
      o.importOpen = false;
      o.mergeOpen = false;
      o.tab = section || 'sources';
      applySeed(o, id);
      useSeen(o);
    }

    /** 评估面板里选好的角度与增量说明：第一次打开时带进来，之后不再覆盖用户改过的 */
    function applySeed(o, id) {
      const ev = current(o);
      if (!ev) return;
      for (const x of o.seeds.values()) {
        if (x.used || x.id !== String(id)) continue;
        x.used = true;
        const w = workFor(o, ev);
        const { angle, note: text } = x.seed;
        if (text && !w.inc.added) w.inc.added = cut(text, OP().LIMITS.gainLen);
        putAngle(w, { title: cut(angle.title, 120), infoGain: cut(text || angle.infoGain, 400), format: angle.format, type: '', gapRefs: [], claimRefs: [], sourceRefs: [x.id], nextStep: '' });
      }
    }

    function importText(o) {
      const raw = String(o.f.import || '');
      const own = { handles: [o.handle].concat((h.config && h.config().opportunity && h.config().opportunity.own) || []) };
      const r = FX().parseImport(raw, { now: now(), own });
      if (!r.ok) return note(o, FX().errorText(r.code), 'err');
      if (r.kind === 'text') {
        const url = String(o.f.importUrl || '').trim();
        const at = Date.parse(o.f.importDate || '');
        const s = OP().sourceFrom({ id: `m-${TM().hashText(r.text)}`, text: r.text.slice(0, EXCERPT_CHARS), authorHandle: '', url: /^https:\/\//.test(url) ? url : '', links: /^https:\/\//.test(url) ? [url] : [], createdAt: Number.isFinite(at) ? at : null, retrievedAt: now(), partial: r.text.length > EXCERPT_CHARS || r.truncated }, 'manual');
        if (!putSource(o, s)) return note(o, L('没有可用的文字。', 'No usable text.'), 'err');
        o.mine.add(s.id);
        openAt(o, s.id, 'sources');
      } else {
        r.posts.forEach((t) => { if (putSource(o, fxSource(t, 'manual'))) o.mine.add(String(t.id)); });
        if (r.main || r.posts[0]) openAt(o, r.main || r.posts[0].id, 'questions');
        if (r.comments.length) readComments(o, r.comments.map(replyOf));
      }
      o.f.import = '';
      o.importOpen = false;
      return note(o, r.kind === 'text' ? L('已加入一段手动材料，没有联网。', 'Added pasted material. Nothing was sent.')
        : L(`已导入 ${r.posts.length} 条帖子、${r.comments.length} 条评论，没有联网。`, `Imported ${r.posts.length} post(s) and ${r.comments.length} comment(s). Nothing was sent.`), 'ok');
    }

    /** 外部资料 → 来源。长文先选开头一段，可以往后翻；全文留在内存 */
    function fxSource(t, origin, start) {
      const s = OP().sourceFrom(t, origin || 'fx', { authorId: t.authorUserId || '' });
      if (!s || !t.article) return s;
      const ex = FX().articleExcerpt(t.article, start || 0, EXCERPT_CHARS);
      return Object.assign(s, { text: ex.text || s.text.slice(0, EXCERPT_CHARS), partial: ex.truncated || ex.unread || ex.from > 0, article: t.article, excerpt: { read: ex.read, chosen: ex.chosen, from: ex.from, next: ex.next, truncated: ex.truncated, unread: ex.unread } });
    }

    function turnArticle(o, id, dir) {
      const s = o.picked.get(id);
      if (!s || !s.article) return false;
      const from = dir === 'first' ? 0 : s.excerpt.next;
      if (from === null) return false;
      const ex = FX().articleExcerpt(s.article, from, EXCERPT_CHARS);
      o.picked.set(id, Object.assign({}, s, { text: ex.text, partial: ex.truncated || from > 0, excerpt: { read: ex.read, chosen: ex.chosen, from: ex.from, next: ex.next, truncated: ex.truncated, unread: ex.unread } }));
      o.rev += 1;
      return true;
    }

    const replyOf = (t) => ({ id: t.id, author: t.authorHandle || t.author || '', text: t.text, parentId: t.inReplyToStatusId || t.parentId || null, isAuthor: t.isAuthor === true, publishedAt: t.createdAt || t.publishedAt || null });

    function readComments(o, list) {
      const ev = current(o);
      if (!ev) return 0;
      const w = workFor(o, ev);
      const before = w.raw ? w.raw.length : 0;
      const ids = new Set((w.raw || []).map((c) => c.id).filter(Boolean));
      w.raw = (w.raw || []).concat(list.filter((c) => c && c.text && !(c.id && ids.has(c.id)))).slice(0, OP().LIMITS.comments);
      return w.raw.length - before;
    }

    /* ---------- 外部公开资料（只在点击后，由后台请求） ---------- */

    const knownOf = (s) => (s.origins.some((x) => SEEN_ORIGINS.has(x)) ? { author: s.author, authorId: s.authorId || '' } : {});

    async function fxRead(o, op, params, known, apply) {
      if (!flags().fx) return note(o, FX().errorText('disabled'), 'err');
      if (o.fx) return false;
      const job = { requestId: makeId(), op };
      o.fx = job;
      note(o, '');
      render();
      let r = null;
      try { r = h.sendFx ? await h.sendFx({ handle: o.handle, op, params, known, requestId: job.requestId }) : null; } catch (e) { r = null; }
      if (!same(o) || o.fx !== job) return false; // 切换账号、取消或关闭之后回来的，不用
      o.fx = null;
      if (!enabled() || !flags().fx) return false;
      if (!r || !r.ok) note(o, FX().errorText(r ? r.code : 'network'), r && r.code === 'no_new' ? '' : 'err');
      else apply(r);
      render();
      return Boolean(r && r.ok);
    }

    function fxPost(o, op, id) {
      const ev = current(o);
      const m = ev && ev.members.find((x) => x.source.id === String(id));
      if (!m) return false;
      if (isOwn(o, m.source)) return note(o, FX().errorText('own_target'), 'err');
      const w = workFor(o, ev);
      const cursor = op === 'conversation' && w.conv && w.conv.id === m.source.id ? w.conv.cursor : '';
      return fxRead(o, op, Object.assign({ id: m.source.id }, cursor ? { cursor } : {}), knownOf(m.source), (r) => {
        putSource(o, fxSource(r.post));
        if (r.thread && r.thread.length) w.thread = w.thread.concat(r.thread.filter((t) => !w.thread.some((x) => x.id === t.id)));
        if (op !== 'conversation') return note(o, op === 'thread' ? L(`读到串文 ${r.thread.length} 条。`, `Read ${r.thread.length} thread post(s).`) : L('已补全这条公开帖子。', 'Loaded the public post.'), 'ok');
        const page = FX().mergePage(w.conv && w.conv.id === m.source.id ? w.conv : null, { items: r.items, cursor: r.cursor });
        w.conv = Object.assign(page, { id: m.source.id });
        const n = readComments(o, r.items.map(replyOf));
        if (!w.raw) w.raw = [];
        return note(o, L(`新读到 ${n} 条公开评论。`, `Read ${n} new public comment(s).`), 'ok');
      });
    }

    function fxProfile(o, op) {
      const target = o.bm;
      if (!target) return false;
      const key = `${op}:${target}`;
      const page = o.bmPages[key];
      const more = page && page.cursor;
      // 首屏只要上次确认过的最新一条之后的；翻页只带游标
      const params = Object.assign({ handle: target }, more ? { cursor: page.cursor } : op === 'statuses' && page && page.newest ? { since: Math.floor(page.newest / 1000) } : {});
      return fxRead(o, op, params, {}, (r) => {
        const next = FX().mergePage(page, { items: r.items, cursor: r.cursor });
        next.newest = Math.max(0, ...next.items.map((t) => t.createdAt || 0));
        o.bmPages[key] = next;
        r.items.forEach((t) => putSource(o, fxSource(t)));
        note(o, L(`读到 ${r.items.length} 条公开${op === 'articles' ? '文章' : '帖子'}。`, `Read ${r.items.length} public ${op === 'articles' ? 'article(s)' : 'post(s)'}.`), 'ok');
      });
    }

    function cancelFx(o) {
      if (!o || !o.fx) return false;
      const { requestId } = o.fx;
      o.fx = null;
      if (h.abortFx) h.abortFx({ requestId });
      return note(o, FX().errorText('cancelled'));
    }

    /* ---------- 保存 ---------- */

    const memberRow = (m) => ({ id: m.source.id, author: m.source.author, url: m.source.url, at: m.source.publishedAt, relation: m.relation, root: m.root.key });

    async function ensureSaved(o, ev) {
      const s = savedFor(o, ev);
      if (s) return s;
      const r = await send(o, 'events', { type: 'save', event: { id: ev.id, topic: ev.title, representativeId: ev.representativeId, members: ev.members.map(memberRow) } });
      return r.ok ? savedFor(o, ev) : null;
    }

    /** 改已保存事件的几个字段；还没保存时先保存。make(saved) 返回要改的字段 */
    function patch(o, ev, make) {
      return queued(o, async () => {
        const s = await ensureSaved(o, ev);
        if (!s) return false;
        const p = make(s);
        if (!p) return false;
        const r = await send(o, 'events', { type: 'patch', id: s.id, baseRev: s.rev, patch: p });
        return Boolean(r.ok);
      });
    }

    async function override(o, kind, body) {
      const r = await queued(o, () => send(o, 'events', Object.assign({ type: 'override', kind }, body)));
      if (r.ok) o.undo = r.opId;
      return Boolean(r.ok);
    }

    const excerptId = (sourceId, text) => `x-${TM().hashText(`${sourceId}|${text}`)}`;

    function excerptFrom(m, text, kind) {
      const t = cut(text || m.source.text, OP().LIMITS.excerptLen);
      return { id: excerptId(m.source.id, t), sourceId: m.source.id, kind: kind || 'secondhand', url: m.source.url, author: m.source.author, text: t, at: m.source.publishedAt || 0, rootId: m.root.key, limits: '' };
    }

    const addExcerpts = (saved, list) => saved.excerpts.concat(list.filter((x, i) => !saved.excerpts.some((y) => y.id === x.id) && list.findIndex((y) => y.id === x.id) === i));

    /** 把来源里的一个数字存成主张，附上提到它的原句；同一来源根只留一份 */
    function pickClaim(o, idx) {
      const d = detail(o);
      const c = d && d.drafts[idx];
      if (!c) return false;
      const roots = new Set();
      const refs = c.refs.filter((r) => !roots.has(r.rootId) && roots.add(r.rootId)).slice(0, 3);
      const ex = refs.map((r) => excerptFrom(d.ev.members.find((m) => m.source.id === r.id), r.clause, r.kind));
      return patch(o, d.ev, (s) => ({ excerpts: addExcerpts(s, ex), claims: s.claims.concat({ id: `k-${makeId()}`, statement: c.statement, measure: c.measure, value: c.value, scope: c.scope, evidence: ex.map((x, i) => ({ id: x.id, stance: refs[i].stance || 'support' })) }) }));
    }

    function addClaim(o, extra) {
      const d = detail(o);
      if (!d) return false;
      const f = Object.assign({}, d.w.f, extra);
      if (!String(f.statement || '').trim()) return note(o, L('先写清楚要核实哪一句。', 'Write the statement to verify first.'), 'err');
      return patch(o, d.ev, (s) => ({ claims: s.claims.concat({ id: `k-${makeId()}`, statement: f.statement, measure: f.measure, value: f.value, scope: { place: f.place, stage: f.stage, date: f.date, version: f.version, unit: f.unit }, evidence: [] }) })).then((ok) => {
        if (ok) {
          for (const k of ['statement', 'measure', 'value', 'place', 'stage', 'date', 'version', 'unit']) delete d.w.f[k];
          d.w.claimOpen = false;
        }
        return ok;
      });
    }

    function addEvidence(o) {
      const d = detail(o);
      const id = d && d.w.evidenceFor;
      if (!id) return false;
      const f = d.w.f;
      const text = cut(String(f.evText || '').trim(), OP().LIMITS.excerptLen);
      const kind = f.evKind || 'official';
      const url = String(f.evUrl || '').trim();
      if (!text) return note(o, L('贴上看到的原文或你的记录；只有链接不算依据。', 'Paste what you saw or your own record. A link alone is not evidence.'), 'err');
      if (url && !/^https?:\/\//.test(url)) return note(o, L('链接要以 https:// 开头。', 'The link must start with https://.'), 'err');
      const at = Date.parse(f.evDate || '');
      const x = { id: excerptId(url || kind, text), sourceId: '', kind, url, author: '', text, at: Number.isFinite(at) ? at : 0, rootId: url ? `doc:${OP().canonicalUrl(url) || url}` : `own:${excerptId(kind, text)}`, limits: f.evLimits || '' };
      const stance = f.evStance === 'refute' ? 'refute' : 'support';
      return patch(o, d.ev, (s) => ({ excerpts: addExcerpts(s, [x]), claims: s.claims.map((c) => (c.id === id && !c.evidence.some((e) => e.id === x.id) ? Object.assign({}, c, { evidence: c.evidence.concat({ id: x.id, stance }) }) : c)) })).then((ok) => {
        if (ok) {
          for (const k of ['evText', 'evUrl', 'evDate', 'evLimits', 'evStance', 'evKind']) delete f[k];
          d.w.evidenceFor = '';
        }
        return ok;
      });
    }

    /** 把一条已读材料关联为依据：默认是二手转述，类型与支持、反驳由用户再定 */
    function linkSource(o, sourceId) {
      const d = detail(o);
      const m = d && d.ev.members.find((x) => x.source.id === sourceId);
      const id = d && d.w.evidenceFor;
      if (!m || !id) return false;
      const claim = d.claims.map((v) => v.claim).find((c) => c.id === id);
      const fact = claim && m.facts.find((f) => f.measure === claim.measure);
      const x = excerptFrom(m, fact && fact.clause, m.own ? 'experience' : 'secondhand');
      const stance = d.w.f.evStance === 'refute' ? 'refute' : 'support';
      return patch(o, d.ev, (s) => ({ excerpts: addExcerpts(s, [x]), claims: s.claims.map((c) => (c.id === id && !c.evidence.some((e) => e.id === x.id) ? Object.assign({}, c, { evidence: c.evidence.concat({ id: x.id, stance }) }) : c)) })).then((ok) => { if (ok) d.w.evidenceFor = ''; return ok; });
    }

    const dropEvidence = (o, claimId, exId) => {
      const d = detail(o);
      return d && d.saved ? patch(o, d.ev, (s) => {
        const claims = s.claims.map((c) => (c.id === claimId ? Object.assign({}, c, { evidence: c.evidence.filter((e) => e.id !== exId) }) : c));
        return { claims, excerpts: s.excerpts.filter((x) => x.id !== exId || claims.some((c) => c.evidence.some((e) => e.id === exId))) };
      }) : false;
    };

    async function confirmClaim(o, id, sig, revises) {
      const d = detail(o);
      if (!d || !d.saved) return false;
      const r = await queued(o, () => send(o, 'events', { type: 'confirm', id: d.saved.id, claimId: id, sig, revises: revises || '' }));
      if (r.ok) note(o, L('已标为「已核对」。证据或范围一变就会失效。', 'Marked as checked. It lapses if the evidence or scope changes.'), 'ok');
      return Boolean(r.ok);
    }

    function saveIncrement(o) {
      const d = detail(o);
      if (!d) return false;
      return patch(o, d.ev, () => ({ increment: d.w.inc, angles: d.w.angles, gaps: d.gaps.map((g) => ({ id: g.id, question: g.question, kind: g.kind, askerCount: g.askerCount, sample: d.analysis.sample, state: g.state, missing: g.missing, refs: [] })) })).then((ok) => { if (ok) d.w.incTouched = false; if (ok) note(o, L('已保存增量说明、角度与问题，评论原文没有保存。', 'Saved the note, angles and questions. Comment text was not kept.'), 'ok'); return ok; });
    }

    /* ---------- AI 分析（可选） ---------- */

    const chosenComments = (d) => d.analysis.comments.filter((c) => (d.w.off[c.ref] === undefined ? c.kind !== 'noise' && c.kind !== 'other' : !d.w.off[c.ref]));

    function aiRequest(o, d, requestId) {
      return OP().buildResearchRequest({ requestId, sources: d.ev.members, comments: chosenComments(d), own: d.w.own, ownOn: d.w.ownOn, direction: d.w.direction });
    }

    const aiKey = (o, d) => OP().researchCacheKey({ handle: o.handle, eventId: d.ev.id, sources: d.ev.members, comments: chosenComments(d), claims: d.claims, own: d.w.own, ownOn: d.w.ownOn, direction: d.w.direction });

    async function openAi(o) {
      const d = detail(o);
      if (!d) return false;
      const { ai } = d.w;
      ai.open = !ai.open;
      render();
      if (!ai.open) return true;
      const r = h.aiStatus ? await h.aiStatus() : null; // 只问本机后台的设置，不联网
      if (!same(o)) return false;
      ai.readiness = r || { ready: false, reason: L('AI 设置暂时读不到。', 'AI settings are unavailable.') };
      return true;
    }

    async function runAi(o) {
      const d = detail(o);
      if (!d || !flags().ai) return false;
      const { ai } = d.w;
      if (ai.status === 'loading') return false;
      const key = aiKey(o, d);
      if (ai.result && ai.key === key) { ai.cached = true; return true; }
      const requestId = OP().requestIdFrom(h.rand || Math.random);
      const req = aiRequest(o, d, requestId);
      Object.assign(ai, { status: 'loading', error: '', requestId, cached: false });
      render();
      const r = h.aiChat ? await h.aiChat({ requestId, system: req.system, user: req.user }) : null;
      if (!same(o) || ai.requestId !== requestId || ai.status !== 'loading') return false;
      ai.status = '';
      if (!flags().ai) return false;
      if (!r || !r.ok) { ai.error = (r && r.error) || L('AI 分析没有成功，手动整理照常可用。', 'The AI analysis failed. Manual editing still works.'); return false; }
      return takeReply(o, d, r.text, req.refs, key, false);
    }

    /** 手动转交：只复制提示词，由用户自己贴到聊天工具 */
    function relay(o) {
      const d = detail(o);
      if (!d || !flags().ai) return false;
      const requestId = OP().requestIdFrom(h.rand || Math.random);
      const req = aiRequest(o, d, requestId);
      Object.assign(d.w.ai, { requestId, relayRefs: req.refs, relayKey: aiKey(o, d), error: '', reply: '' });
      return h.copy(OP().relayText(req, requestId)).then((ok) => note(o, ok ? L(`提示词已复制（编号 ${requestId}）。`, `Prompt copied (${requestId}).`) : L('没能复制，请重试。', 'Copy failed. Try again.'), ok ? 'ok' : 'err'));
    }

    function submitRelay(o) {
      const d = detail(o);
      if (!d || !d.w.ai.relayRefs || !flags().ai) return false;
      const { ai } = d.w;
      if (ai.relayKey !== aiKey(o, d)) { ai.error = L('复制之后材料有变化，请重新复制提示词。', 'The material changed after copying. Copy the prompt again.'); return false; }
      return takeReply(o, d, ai.reply, ai.relayRefs, ai.relayKey, true);
    }

    function takeReply(o, d, text, refs, key, viaRelay) {
      const { ai } = d.w;
      const p = OP().parseResearchReply(text, { refs, relay: viaRelay, requestId: ai.requestId });
      ai.dropped = p.dropped;
      if (!p.ok) { ai.error = p.error; return false; }
      Object.assign(ai, { result: p.result, refs, key, error: '', reply: '' });
      return true;
    }

    /** 采用 AI 的一条建议：编号换回本地的来源与评论，人数、状态由本地重算；主张一律从「待核实」开始 */
    async function adoptAi(o, kind, idx) {
      const d = detail(o);
      const r = d && d.w.ai.result;
      if (!r) return false;
      const { w } = d;
      const S = (list) => list.map((x) => w.ai.refs.S.get(x)).filter(Boolean);
      const gapOf = (g) => {
        const refs = g.commentRefs.map((x) => w.ai.refs.C.get(x)).filter(Boolean);
        const local = d.gaps.find((x) => x.refs.some((c) => refs.includes(c)));
        if (local) return local.id;
        const list = d.analysis.comments.filter((c) => refs.includes(c.ref));
        const people = new Set(list.map((c) => c.author).filter(Boolean)).size;
        const id = `ai-${TM().hashText(g.question)}`;
        if (!w.aiGaps.some((x) => x.id === id)) w.aiGaps.push({ id, kind: 'question', question: g.question, refs, members: list, askerCount: people || null, anonymous: list.filter((c) => !c.author).length, scene: [], answers: [], state: g.answerState === 'answered' ? 'partial' : g.answerState, missing: g.missing, next: L('AI 整理的问题，回答前自己核对。', 'Suggested by AI. Check before answering.'), ai: true });
        return id;
      };
      const claimsOf = (list) => {
        const ex = [];
        const claims = list.map((k) => {
          const ev = [['support', k.supportRefs], ['refute', k.conflictRefs]].flatMap(([stance, refs]) => S(refs).map((id) => {
            const x = excerptFrom(d.ev.members.find((m) => m.source.id === id));
            ex.push(x);
            return { id: x.id, stance };
          }));
          return { id: `k-ai-${TM().hashText(k.statement)}`, statement: k.statement, evidence: ev };
        });
        return { ex, claims };
      };
      if (kind === 'gap' && r.gaps[idx]) { gapOf(r.gaps[idx]); return true; }
      const wanted = kind === 'claim' ? [r.claims[idx]].filter(Boolean) : kind === 'angle' && r.angles[idx] ? r.claims.filter((k) => r.angles[idx].claimRefs.includes(k.id)) : null;
      if (!wanted) return false;
      if (wanted.length) {
        const add = claimsOf(wanted);
        const ok = await patch(o, d.ev, (s) => ({ excerpts: addExcerpts(s, add.ex), claims: s.claims.concat(add.claims.filter((c) => !s.claims.some((x) => x.id === c.id))) }));
        if (!ok) return false;
      }
      if (kind === 'angle') {
        const a = r.angles[idx];
        putAngle(w, { title: a.title, infoGain: a.infoGain, format: a.format, type: '', gapRefs: r.gaps.filter((g) => a.gapRefs.includes(g.id)).map(gapOf), claimRefs: wanted.map((k) => `k-ai-${TM().hashText(k.statement)}`), sourceRefs: S(a.sourceRefs), nextStep: a.nextStep });
      }
      return true;
    }

    function putAngle(w, a) {
      const id = `a-${TM().hashText(a.title)}`;
      w.angles = [Object.assign({ id }, a)].concat(w.angles.filter((x) => x.id !== id)).slice(0, OP().LIMITS.angles);
      return id;
    }

    /* ---------- 交给写稿面板 ---------- */

    function outlineFor(d, angle) {
      const refs = (angle.sourceRefs || []);
      return OP().buildOutline({ angle, own: d.w.own, claims: d.claims.filter((v) => v.state !== 'expired'), gaps: d.gaps.filter((g) => !angle.gapRefs || !angle.gapRefs.length || angle.gapRefs.includes(g.id)), sources: d.ev.members.map((m) => m.source).filter((s) => !refs.length || refs.includes(s.id)) });
    }

    const HANDOFF_ERR = {
      wrong_account: () => L('X 上登录的是别的账号。请先切换到这份研究所属的账号，再点一次。', 'X is signed in with another account. Switch to the account this research belongs to, then try again.'),
      blocked: () => L('这条帖子已经不能参与（本地规则或你自己的选择），写稿面板没有打开。', 'This post can no longer be used (local rules or your own choice), so the drafting panel was not opened.'),
      not_synced: () => L('X 页面还没同步到你的这条帖子，打开一次自己的主页后再试。', 'That page has not synced this post of yours yet. Open your profile once and try again.'),
      disabled: () => L('X 页面上这个功能是关闭的，刷新 X 页面后再试。', 'This feature is off on the X page. Refresh it and try again.'),
    };
    const handoffError = (code) => (HANDOFF_ERR[code] ? HANDOFF_ERR[code]() : L('X 页面没有打开写稿面板。请刷新 X 页面，再点一次。', 'The drafting panel did not open. Refresh the X page and try again.'));

    /** 交给 X 页面：材料先放进后台的内存，再打开那条帖子；这里不调用 AI，也不填入 */
    async function sendToX(o, msg, briefId) {
      if (o.sending) return false;
      o.sending = true;
      o.briefSent = briefId || '';
      note(o, L('正在打开 X…', 'Opening X…'));
      render();
      let r = null;
      try { r = h.sendDraft ? await h.sendDraft(Object.assign({ handle: o.handle }, msg)) : null; } catch (e) { r = null; }
      if (!same(o)) return false;
      o.sending = false;
      if (!r || !r.ok) return note(o, r && r.code === 'quota' ? OP().errorText('quota') : handoffError(''), 'err');
      o.waiting = r.id || '';
      const early = o.early && o.early.id === r.id ? o.early : null;
      o.early = null;
      if (early) { onHandoff(early.rec, early.old); return !early.rec; }
      if (h.later) h.later(() => handoffLate(r.id), LATE_MS);
      return note(o, L('已在 X 上打开，写稿面板稍后出现。点生成按钮之后才会调用 AI。', 'Opened on X; the drafting panel will appear shortly. AI runs only after you press the generate button.'), 'ok');
    }

    /** 后台那份交接的变化：被取走就算成功；X 页面说打不开时显示原因 */
    function onHandoff(rec, old) {
      const o = uiObj().opp;
      const id = (rec || old || {}).id;
      if (!o || !wb || !id || (rec && !rec.error)) return false;
      if (o.sending) { o.early = { id, rec, old }; return false; } // X 页面取得比后台回话还快
      if (id !== o.waiting) return false;
      o.waiting = '';
      if (rec) note(o, handoffError(rec.error), 'err');
      else {
        note(o, L('已在 X 上打开写稿面板。', 'The drafting panel is open on X.'), 'ok');
        if (o.briefSent) markBrief(o, 'use', o.briefSent); // 真的打开了才算用过
      }
      render();
      return true;
    }

    /** 过了一会儿还没被取走：多半是 X 没登录或页面没加载完 */
    function handoffLate(id) {
      const o = uiObj().opp;
      if (!o || !id || o.waiting !== id) return false;
      note(o, L('X 页面还没接到材料：确认已经登录这份研究所属的账号、页面加载完成；还是没有就再点一次。', 'X has not picked up the material yet. Check that you are signed in with this account and the page has loaded, then try again.'), 'err');
      render();
      return true;
    }

    /** 用一个角度写：带上可勾选的材料，到 X 页面打开现有写稿面板 */
    function handoff(o, angleId, format) {
      const d = detail(o);
      const found = d && d.angles.find((a) => a.id === angleId);
      if (!found) return false;
      const angle = format ? Object.assign({}, found, { format }) : found;
      const target = d.ev.members.map((m) => m.source).find((s) => (angle.sourceRefs || []).includes(s.id) && /^\d+$/.test(s.id)) || headOf(d.ev).source;
      const gate = gateOf(o, d.ev, [], target.id);
      if (gate.blocked) return note(o, `${gate.why}${L('，不能从这里写稿。', '. Drafting from here is not available.')}`, 'err');
      const isPost = /^\d+$/.test(target.id);
      const sendAs = isPost && OP().SENDS[angle.format] ? angle.format : ''; // 长文提纲与手动材料没有「怎么发」
      const from = briefItem(o, d.ev.memberIds);
      const research = {
        handle: o.handle, anchor: o.anchor, sourceId: target.id, onPage: target.origins.some((x) => PAGE_ORIGINS.has(x)), formatIntent: angle.format, angle, adopted: null, checks: {}, offered: OP().materialItems({ angle, increment: d.w.inc.added ? d.w.inc : null, gaps: d.gaps, claims: d.claims, sources: d.ev.members.map((m) => m.source), own: d.w.own }),
        outline: angle.format === 'article' ? outlineFor(d, angle) : '', noTarget: false, increment: d.increment.ok ? [] : d.increment.lacks, how: (sendAs && from && from.how) || null,
      };
      const views = target.metrics && target.metrics.views;
      const src = isPost ? XD().sourceFromFacts({ id: target.id, url: target.url, authorHandle: target.author, authorName: target.authorName, text: cut(target.text, 2000), lang: target.lang, views, createdAt: target.publishedAt }, now()) : { sourceType: 'research', authorHandle: '', text: '' };
      return sendToX(o, { kind: 'draft', post: isPost ? { id: target.id, author: target.author } : null, payload: { source: src, research, mode: 'post', sendAs, templateId: sendAs === 'quote' ? 'quote' : '', freeTopic: isPost ? '' : cut(angle.title, 120), refill: isPost && target.origins.every((x) => x === 'saved') } }, (from || {}).id);
    }

    /** X 页面收到工作台交来的材料：行动限制再算一次，等原帖出现，再打开写稿面板。返回空串为成功，否则是原因 */
    async function receive(kind, p) {
      const o = session();
      if (!o || wb || !p) return 'disabled';
      await o.ready;
      if (!same(o)) return 'wrong_account';
      if (kind === 'sequel') return h.openSequel ? h.openSequel(p) : 'failed';
      const r = p.research;
      if (!r || r.handle !== o.handle) return 'wrong_account';
      const needsPost = p.sendAs === 'reply' || p.sendAs === 'quote';
      const el = (needsPost || p.refill) && h.waitTarget ? await h.waitTarget(r.sourceId) : null;
      if (!same(o)) return 'wrong_account';
      if (gateOf(o, { representativeId: r.sourceId }, [], r.sourceId).blocked) return 'blocked';
      const full = p.refill ? refill(p) : p;
      const research = Object.assign({}, full.research, { noTarget: !(el || creator('targetFor', r.sourceId)) }); // 打开后可能改成回复，先记下原帖在不在
      return h.openDraft && h.openDraft(Object.assign({}, full, { research, target: needsPost ? el : null })) ? '' : 'failed';
    }

    /** 工作台那边没有留原文（只剩归纳或短摘录）：原帖已经在这个页面上打开了，用这里读到的 */
    function refill(p) {
      const t = creator('factsFor', p.research.sourceId);
      if (!t || !t.text) return p;
      const s = fromSeen(t, 'page');
      const item = OP().materialItems({ sources: [s] })[0];
      const offered = p.research.offered.map((x) => (item && x.id === item.id ? Object.assign({}, x, { text: item.text }) : x));
      return Object.assign({}, p, { source: XD().sourceFromFacts(Object.assign({}, t, { text: cut(t.text, 2000) }), now()), research: Object.assign({}, p.research, { offered, onPage: true }) });
    }

    /** 研究材料的现状：主张可能在别处被核对、改动或删除，每次用到时重新取 */
    function researchNow(cp) {
      const r = cp && cp.research;
      const o = session();
      if (!r || !o || r.handle !== o.handle) return null;
      const saved = o.state && Object.values(o.state.events).find((e) => e.members.some((m) => m.id === r.anchor));
      const views = saved ? OP().claimViews(saved) : [];
      const fresh = OP().materialItems({ claims: views, angle: r.angle });
      const items = r.offered.map((x) => {
        if (x.kind !== 'claim') return x;
        const n = fresh.find((y) => y.id === x.id);
        return n ? Object.assign({}, n, { on: x.on }) : null;
      }).filter(Boolean);
      const pending = views.filter((v) => v.unresolved && v.claim.value).map((v) => ({ id: v.claim.id, statement: v.claim.statement, value: v.claim.value }));
      return { r, o, items, pending, views };
    }

    function usedClaims(n, text) {
      const on = new Set(n.items.filter((x) => x.on && x.kind === 'claim').map((x) => x.id.slice(6)));
      const inText = new Set(OP().missingMarks(text || '', n.pending).map((x) => x.statement));
      return n.views.filter((v) => on.has(v.claim.id) || inText.has(v.claim.statement));
    }

    /** 不能填入的原因；空串为可以。普通写稿不受影响 */
    function fillProblem(cp, text) {
      if (!cp || !cp.research) return '';
      const n = researchNow(cp);
      if (!n) return L('研究材料已失效，可以复制文字，不能直接填入。', 'The research material is no longer valid. You can copy the text.');
      const body = String(text || '');
      const used = usedClaims(n, body);
      const gate = gateOf(n.o, { representativeId: n.r.sourceId }, used, n.r.sourceId);
      if (gate.blocked) return `${gate.why}${L('，不能填入。', '. Filling is not available.')}`;
      if (n.r.formatIntent === 'article') return L('长文提纲请复制或导出 Markdown，不填进短帖编辑框。', 'Copy or export the outline as Markdown. It does not go into the short-post composer.');
      if (cp.sendAs === 'reply' && n.r.noTarget && !creator('targetFor', n.r.sourceId)) return L('页面上找不到要回复的原帖。打开原帖再填，或把「怎么发」改成引用、发新帖，也可以先复制。', 'The post to reply to is not on this page. Open it first, switch to Quote or New post, or copy the draft.');
      const missing = OP().missingMarks(body, n.pending);
      if (missing.length) return L(`「${missing[0].statement}」还没核实：先核对，或从稿里去掉。`, `"${missing[0].statement}" is unverified. Check it or take it out.`);
      if (body.includes(OP().PENDING_MARK)) return L('稿里还有【待核实】：核对后删掉标记，或去掉那句。', 'The draft still has 【待核实】 marks. Check them or remove those lines.');
      if (gate.action === 'VERIFY_FIRST' && !n.views.some((v) => v.state === 'confirmed')) return `${gate.why}${L('。到选题工作台的「主张与证据」核对后再填入。', '. Check it under Claims & evidence in the workbench first.')}`;
      return '';
    }

    /** 模型返回、换语言、换写法、接回缓存之后都要过一遍：没核实的数字补上标记 */
    function guardDrafts(cp, drafts) {
      const n = researchNow(cp);
      return n && n.pending.length ? drafts.map((t) => OP().restoreMarks(t, n.pending)) : drafts;
    }

    /* ---------- 改稿规则 ---------- */

    const activeRules = (o) => (o && o.rules ? Object.values(o.rules.rules) : []);

    /** 带着研究材料的稿怎么发：面板上改过的为准；长文提纲与手动材料没有这一项，看交过来时的体裁 */
    const sendOf = (cp) => cp.sendAs || cp.research.formatIntent;

    function formatOf(cp) {
      if (cp.sendAs || cp.research) return sendOf(cp);
      if (cp.mode === 'reply' || (cp.source && cp.source.isReply)) return 'reply';
      return (cp.generatedTemplateId || cp.templateId) === 'quote' ? 'quote' : 'post';
    }

    function ruleHits(cp) {
      const o = session();
      if (!o || !cp || !activeRules(o).length) return [];
      const n = researchNow(cp);
      const draft = String((Array.isArray(cp.drafts) ? cp.drafts[Number(cp.draftIdx) || 0] : '') || cp.text || '').trim();
      const text = draft || [cp.topic, cp.idea, n ? n.items.filter((x) => x.on).map((x) => x.text).join('\n') : ''].filter(Boolean).join('\n');
      if (!text.trim()) return [];
      return OP().matchRules(activeRules(o), { text, format: formatOf(cp), topic: [cp.topic, cp.idea, cp.source && cp.source.text, cp.research && cp.research.angle.title].filter(Boolean).join('\n'), ignored: cp.ruleOff || [] });
    }

    /** 选中的规则只在仍然存在、仍然启用时才算数：删掉或停用后立刻失效 */
    const chosenRules = (cp) => { const o = session(); return activeRules(o).filter((r) => r.enabled && (cp.ruleOn || []).includes(r.id)); };

    /** 追加在写稿提示词后面的内容；没有研究材料、也没有选中规则时为空，提示词与原来一样 */
    function promptBlock(cp) {
      if (!enabled() || !cp) return '';
      const rules = chosenRules(cp).map((r) => ({ id: `rule:${r.id}`, kind: 'rule', text: `${r.text}${r.exception ? `（例外：${r.exception}）` : ''}`, on: true }));
      const n = researchNow(cp);
      const block = n ? OP().handoffBlock(n.items.concat(rules), sendOf(cp)) : '';
      if (block) return block;
      const how = OP().sendLine(cp.sendAs); // 接回来的草稿没有研究材料，或材料全去掉了：怎么发还在
      return [how ? `【${how}】` : '', rules.length ? `【写作规则】以下是作者自己定的规则，只约束写法；缺少依据时写「${OP().PENDING_MARK}」，不要替作者补事实。\n${rules.map((r) => `- ${r.text}`).join('\n')}` : ''].filter(Boolean).join('\n\n');
    }

    /** 草稿缓存键要加的部分：体裁、研究材料与规则的版本（只有哈希，不含文字）；都没有时为空，键与原来一样 */
    function keyParts(cp) {
      if (!enabled() || !cp) return {};
      const out = {};
      const n = researchNow(cp);
      if (n) {
        out.formatIntent = sendOf(cp);
        out.researchRev = TM().hashText(n.items.filter((x) => x.on).map((x) => x.text).join('\n'));
      }
      const rules = chosenRules(cp);
      if (rules.length) out.rulesRev = TM().hashText(rules.map((r) => `${r.id}:${r.rev}`).join('|'));
      return out;
    }

    /** 能存进草稿的样子：只含点过「采用」的那一稿，不带其他候选、研究材料与旧版本；没采用时为 null */
    function adoptedView(cp) {
      if (!cp || !cp.research) return cp || null;
      const idx = cp.research.adopted;
      const text = idx === null || idx === undefined || !Array.isArray(cp.drafts) ? '' : String(cp.drafts[idx] || '');
      if (!text.trim()) return null;
      // 只从外部接口或手动材料得来的原文不随草稿保存，只留链接
      const src = cp.research.onPage || !cp.source ? {} : { source: Object.assign({}, cp.source, { text: '', translatedText: '' }), freeWrite: cp.mode !== 'reply' };
      return Object.assign({}, cp, src, { research: null, drafts: [text], angles: [], reason: '', rec: null, draftIdx: 0, text, idea: '', generatedIdea: '', draftCache: {}, generatedOpp: null });
    }

    /** 两稿里第一处不同的句子；只拿来给用户看，点了才会存成例子 */
    function firstDiff(before, after) {
      const split = (s) => String(s || '').split(/(?<=[。！？!?\n])/).map((x) => x.trim()).filter(Boolean);
      const a = split(before);
      const b = split(after);
      const gone = a.find((x) => !b.includes(x)) || '';
      const added = b.find((x) => !a.includes(x)) || '';
      return gone || added ? { before: cut(gone, 120), after: cut(added, 120) } : null;
    }

    function openRule(o, where, seed) {
      const s = seed || {};
      o.rule = Object.assign({ where, id: `r-${makeId()}`, baseRev: 0, text: '', type: 'other', trigger: '', exception: '', suggestion: '', example: '', lang: '', format: '', topic: '', enabled: true, diff: null, related: null }, s);
      return true;
    }

    function ruleFromDraft(o, cp) {
      const idx = Number(cp.draftIdx) || 0;
      const after = String((cp.drafts || [])[idx] || cp.text || '');
      const detected = TM().detectLanguage(after).lang;
      return openRule(o, 'copilot', { lang: { zh: 'zh', 'zh-Hans': 'zh', 'zh-Hant': 'zh', mixed: 'zh', en: 'en', ja: 'ja', ko: 'ko' }[detected] || '', format: formatOf(cp), diff: firstDiff((cp.firstDrafts || [])[idx], after) });
    }

    async function saveRule(o, mode, targetId) {
      const f = o.rule;
      if (!f) return false;
      const old = targetId ? o.rules.rules[targetId] : null;
      const rule = OP().cleanRule(Object.assign({}, f, old ? { id: old.id } : {}));
      if (!rule.text || !OP().splitWords(rule.trigger).length) return failed(o, 'bad_rule');
      if (!mode) {
        const rel = OP().relatedRules(activeRules(o), rule);
        if (rel.similar.length || rel.conflicts.length) { f.related = rel; return false; } // 近似或矛盾：由用户决定
      }
      const r = await queued(o, () => send(o, 'rules', { type: 'put', rule, baseRev: old ? old.rev : f.baseRev }));
      if (!r.ok) return false;
      if (o.rule === f) o.rule = null;
      return note(o, L('已保存规则，只用于这个账号。', 'Rule saved for this account only.'), 'ok');
    }

    /* ---------- 每日选题简报（docs/ARCHITECTURE.md §7.26）：内容由后台备好，这里只看、选、补一句、交给 X ---------- */

    const briefFor = (key) => Boolean(key) && flags().briefFor.includes(key);
    const briefOn = () => briefFor(handleKey());
    /** 浏览器现在登录的就是它。别的标签页换过账号后，没刷新的旧页面不再替旧账号备 */
    const loggedIn = (key) => Boolean(h.login) && OP().hk(h.login()) === key;
    const briefItem = (o, ids) => (o.brief && o.brief.items.find((x) => ids.includes(x.id))) || null;
    /** 现在是哪天、几点几分：与后台准备简报用的是同一个钟 */
    const clock = () => { const iso = new Date(now()).toISOString(); return h.clock ? h.clock(now()) : { day: iso.slice(0, 10), hm: iso.slice(11, 16) }; };
    /** 此刻该看到的简报：昨天处理过的不列，没处理的留满一天 */
    const briefNow = (o) => BR().roll(o.brief, clock().day, now());

    /** 让后台一步一步往前走：每步最多备一条，关掉页面、换账号、关开关就不再叫 */
    async function briefSteps(type, key) {
      const go = () => handleKey() === key && briefFor(key) && (wb || loggedIn(key));
      let r = null;
      for (let i = 0; i < BRIEF_STEPS; i += 1) {
        r = h.sendBrief ? await h.sendBrief(Object.assign({ type, handle: key }, i ? { again: true } : {})) : null;
        if (!r || !r.more || !go()) break;
      }
      return r;
    }

    /** X 页面隔几分钟来一次，登录哪个账号就为哪个备；它没开简报就不叫。到没到时间、还有没有次数由后台判断 */
    async function briefTick() {
      const key = handleKey();
      if (wb || !briefFor(key) || !loggedIn(key)) return false;
      await briefSteps('xcos:brief-tick', key);
      return true;
    }

    async function runBrief(o) {
      if (o.briefing) return false;
      o.briefing = true;
      note(o, '');
      render();
      const r = await briefSteps('xcos:brief-run', o.handle);
      o.briefing = false;
      if (!same(o)) return false;
      if ((!r || !r.ok) && !(r && r.code === 'busy') && o.brief) o.briefLost = o.brief.run.at; // 后台被浏览器收回时，存着的「正在准备」没人来改
      const why = { busy: L('后台已经在准备了，稍后会自己出现。', 'Already being prepared. It will appear here shortly.'), stopped: L('设置或账号有变化，已经停下。', 'Stopped because a setting or the account changed.') };
      return !r || !r.ok ? note(o, why[r && r.code] || L('这次没有备成，请稍后再试。', 'That did not work. Try again later.'), 'err') : true; // 其余原因写在页面上
    }

    async function markBrief(o, type, id) {
      const r = h.sendBrief ? await h.sendBrief({ type: 'xcos:brief-op', handle: o.handle, op: { type, id } }) : null;
      if (!same(o)) return false;
      if (!r || !r.ok) return note(o, OP().errorText('unavailable'), 'err');
      o.brief = BR().normalizeState(r.state, o.handle);
      if (type !== 'use') note(o, ''); // 上一次操作的提示不再适用
      render();
      return true;
    }

    /** 怎么发：自己点过的为准，其次是 AI 的建议；都没有时回复原帖 */
    const sendPick = (o, item) => o.send[item.id] || (item.how ? item.how.as : 'reply');

    /** 去 X 写：补的那一句当作「看完能多知道什么」，要核实的数字登记成待核实，之后与别的选题走同一条路 */
    async function writeBrief(o, item) {
      const say = cut(String(o.say[item.id] || '').trim(), OP().LIMITS.gainLen);
      if ((say.match(/[\p{L}\p{N}]/gu) || []).length < 4) return note(o, L('先补上这一句。这是只有你知道的部分，AI 不会替你写。', 'Add your line first. Only you know it, so AI will not write it for you.'), 'err');
      o.anchor = item.id;
      const ev = current(o);
      if (!ev) return note(o, L('这条选题已经找不到了。', 'This topic is no longer available.'), 'err');
      const w = workFor(o, ev);
      const a = item.angles[o.pick[item.id] || 0] || item.angles[0];
      Object.assign(w, { inc: { type: item.type, known: item.known, added: say }, say });
      for (const g of item.readers) {
        const id = `ai-${TM().hashText(g.question)}`;
        if (!w.aiGaps.some((x) => x.id === id)) w.aiGaps.push({ id, kind: 'question', question: g.question, refs: [], members: [], askerCount: g.askers || null, anonymous: 0, scene: [], answers: [], state: 'not_seen', missing: '', next: L('AI 整理的问题，回答前自己核对。', 'Suggested by AI. Check before answering.'), ai: true });
      }
      const angle = putAngle(w, { title: a.title, infoGain: a.gain, format: sendPick(o, item), type: item.type, gapRefs: [], claimRefs: [], sourceRefs: [item.id], nextStep: '' });
      if (item.verify.length) {
        const ex = [];
        const claims = item.verify.map((v) => {
          const evidence = v.refs.map((id) => ev.members.find((m) => m.source.id === id && !m.source.origins.every((x) => x === 'saved'))).filter(Boolean).map((m) => {
            const x = excerptFrom(m, String(m.source.text).split(/(?<=[。！？!?\n])/).find((t) => t.includes(v.figure)));
            ex.push(x);
            return { id: x.id, stance: 'support' };
          });
          return { id: `k-br-${TM().hashText(`${v.claim}|${v.figure}`)}`, statement: v.claim.includes(v.figure) ? v.claim : `${v.claim}：${v.figure}`, value: v.figure, evidence };
        });
        if (!(await patch(o, ev, (s) => ({ excerpts: addExcerpts(s, ex), claims: s.claims.concat(claims.filter((c) => !s.claims.some((x) => x.id === c.id))) })))) return false;
      }
      return handoff(o, angle);
    }

    async function briefAction(o, name, v, d) {
      const item = briefItem(o, [v]);
      if (!item && name !== 'opp-brief-run') return false;
      switch (name) {
        case 'opp-brief-run': return runBrief(o);
        case 'opp-brief-open': o.briefOpen = o.briefOpen === v ? '-' : v; return note(o, '');
        case 'opp-brief-angle': o.pick[v] = Number(d.k) || 0; return true;
        case 'opp-brief-send': if (OP().SENDS[d.k]) o.send[v] = d.k; return true;
        case 'opp-brief-write': return writeBrief(o, item);
        case 'opp-brief-detail': openAt(o, v, 'questions'); return note(o, '');
        case 'opp-brief-skip': {
          const list = briefLeft(o);
          const next = list[list.findIndex((x) => x.id === v) + 1];
          if (o.briefOpen === v && next) o.briefOpen = next.id; // 跳过正在看的这条，接着看下一条
          return markBrief(o, 'skip', v);
        }
        case 'opp-brief-back': return markBrief(o, 'back', v);
        default: return false;
      }
    }

    /** 还没处理的，刚备好的一批在前 */
    const briefLeft = (o) => {
      const when = (x) => `${x.day} ${x.batch}`;
      return o.brief ? briefNow(o).items.filter((x) => x.status === 'new').sort((a, b) => (when(a) === when(b) ? 0 : when(a) < when(b) ? 1 : -1)) : [];
    };

    /** 简报那一页的数据 */
    function briefView(o) {
      const { day, hm } = clock();
      const b = briefNow(o);
      const left = briefLeft(o);
      if (o.briefOpen !== '-' && !left.some((x) => x.id === o.briefOpen)) o.briefOpen = left.length ? left[0].id : ''; // 一次只展开一条；新的一批来了也不换掉正在看的
      const { plan } = flags();
      const slots = BR().slotOf(hm, plan);
      const usage = BR().usageOf(o.briefUsage, day, o.handle, BR().madeOn(b, day));
      const closed = BR().closedOf(b.run, usage, plan, slots); // 到点的几批都备过了
      const run = BR().wronglySpent(b.run, usage, plan, slots) ? Object.assign({}, b.run, { status: '', code: '', text: '' }) : b.run; // 其实还有次数，会接着备
      const running = b.run.status === 'running' && b.run.at !== o.briefLost && now() - b.run.at < BR().RUNNING_MS;
      return {
        day, yesterday: BR().dayBefore(day, 1), left, items: b.items, run, plan, ask: BR().ASK, busy: o.briefing || running, usage, fxUsed: BR().fxUsed(usage, plan), stats: BR().statsOf(b, day),
        slots, next: closed || !slots ? plan.times[slots] || '' : '', all: closed && slots === plan.times.length, canRun: usage.ai < plan.ai,
      };
    }

    /** 还没处理的有几条：X 页面的入口与工作台的标签上显示 */
    function briefCount() {
      const o = session();
      return o && briefOn() ? briefLeft(o).length : 0;
    }

    /* ---------- 续篇面板里的读者反馈与实践记录 ---------- */

    function sequelOf() {
      if (wb) { const o = uiObj().opp; return (o && o.seq) || null; }
      const c = uiObj().copilot;
      return c && c.open && c.mode === 'sequel' && c.sequel && c.sequel.handle === handleKey() ? c.sequel : null;
    }

    const seqBox = (sq) => (sq.opp = sq.opp || { feedback: '', records: '', picked: {}, before: '', after: '', outline: '', local: 0 });

    /** 工作台里选一条自己的帖子来续写 */
    function pickSequel(o, id) {
      const p = ownPost(o, id);
      if (!p && anyOwn(o, id)) return note(o, L('这条刚发不久，还没进「内容」页的数据。在 X 上打开「内容」页同步到它之后，就能找续写方向。', 'This post is too new to be in your Content data. Open the Content page on X to sync it, then look for a follow-up.'), 'err');
      if (!p) return failed(o, 'not_own_post');
      o.view = 'sequel';
      const key = String(id);
      if (!o.seqs.has(key)) o.seqs.set(key, { handle: o.handle, parentId: key, parentText: String(p.text || ''), at: p.createdAt || 0, value: '', valueNote: '', material: '' });
      o.seq = o.seqs.get(key); // 换着看几条帖子时，各自写了一半的都留着
      return note(o, '');
    }

    function sequelView(sq) {
      const o = session();
      if (!o || !sq || sq.handle !== o.handle) return null;
      const box = seqBox(sq);
      const post = ownPost(o, sq.parentId);
      const comments = OP().commentsFrom((box.known || []).concat(OP().parsePastedComments(box.feedback)), o.handle);
      const own = [box.records].concat(ownPosts(o).filter((p) => box.picked[p.id]).map((p) => p.text)).filter(Boolean).join('\n');
      const checklist = OP().checklistOf(comments);
      return {
        box, read: comments.length, checklist, own, rule: o.rule && o.rule.where === 'sequel' ? o.rule : null, ruled: String(o.did || '').startsWith('opp-rule'), note: o.noteAt === 'sequel' ? o.note : '', noteKind: o.noteKind,
        directions: OP().sequelDirections({ parentText: sq.parentText || sq.parentTextInput, checklist, own }),
        window: post ? OP().revisionWindow(post.createdAt, now(), h.dayOf) : { recheck: false, revise: false },
        records: ownPosts(o).filter((p) => p && p.text && String(p.id) !== sq.parentId).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 6),
      };
    }

    async function sequelAction(o, act, d) {
      if (act === 'opp-seq-pick') return pickSequel(o, d.v);
      const sq = sequelOf();
      if (!sq) return false;
      const v = sequelView(sq);
      const { box } = v;
      const use = (value, text) => { sq.value = value; sq.valueNote = cut(text, G().MAX_NOTE); sq.touched = true; return note(o, ''); };
      switch (act) {
        case 'opp-seq-open': return goTo(Object.assign({ view: 'sequel' }, sq.parentId ? { post: sq.parentId } : {}));
        case 'opp-seq-unmaterial': sq.material = ''; return true;
        case 'opp-seq-send': // 到 X 的续篇面板：带上这次给读者的东西与素材，草稿在那里写
          return sendToX(o, { kind: 'sequel', post: { id: sq.parentId, author: o.handle }, payload: { parentId: sq.parentId, value: sq.value, valueNote: sq.valueNote, material: sq.material } });
        case 'opp-seq-local': {
          await refresh(o, [sq.parentId]);
          if (!same(o)) return false;
          box.known = knownReplies(o, sq.parentId).filter((c) => OP().hk(c.author) !== o.handle); // 只看本机读到的，不联网
          box.local = box.known.length;
          if (!box.local && String(box.feedback || '').trim()) return note(o, '');
          return note(o, box.local ? L(`本机读到过 ${box.local} 条回复。`, `${box.local} repl(ies) already read on this device.`) : L('还没读到这条帖子的回复。在 X 上打开它看一眼（那个页面先别关），或把评论贴过来。', 'No replies read yet. Open the post on X and keep that tab open, or paste the comments here.'));
        }
        case 'opp-seq-use': { const x = v.checklist.find((c) => c.id === d.v); return x ? use(x.value, x.text) : false; }
        case 'opp-seq-dir': { const x = v.directions[Number(d.v)]; return x ? use(x.value, x.gain) : false; }
        case 'opp-seq-record': box.picked[d.v] = !box.picked[d.v]; return true;
        case 'opp-seq-v2': {
          const t = OP().revisionNote(box.before, box.after);
          return t ? use('fix', t) : note(o, L('写明原说法和改成什么。', 'Write the original wording and the new one.'), 'err');
        }
        case 'opp-seq-material': // 放进续篇原有的「本次素材」：要不要发给 AI 仍由那里的勾选决定
          if (!v.own.trim()) return note(o, L('先贴上你的实践记录，或勾选几条自己的帖子。', 'Paste your records or pick a few of your posts first.'), 'err');
          sq.material = cut([sq.material, v.own].filter(Boolean).join('\n'), G().MAX_MATERIAL);
          return note(o, L('已放进「本次素材」，会一起带到 X；要给 AI 参考请在那里勾选。', 'Added to the material box and carried over to X. Tick the box there to send it to AI.'), 'ok');
        case 'opp-seq-outline':
          if (!v.own.trim()) return note(o, L('先贴上你的实践记录，或勾选几条自己的帖子。', 'Paste your records or pick a few of your posts first.'), 'err');
          box.outline = OP().buildOutline({ angle: { title: cut(String(sq.parentText || sq.parentTextInput || '').split(/[。！？!?\n]/)[0], 60) || L('我的实践记录', 'My practice notes'), infoGain: sq.valueNote || '' }, own: v.own, gaps: v.checklist.slice(0, 5).map((c) => ({ question: c.text, state: 'not_seen' })), sources: ownPosts(o).filter((p) => box.picked[p.id] || String(p.id) === sq.parentId).map((p) => ({ author: o.handle, url: `https://x.com/${o.handle}/status/${p.id}`, publishedAt: p.createdAt })) });
          return true;
        case 'opp-seq-copy': return h.copy(box.outline).then((ok) => note(o, ok ? L('已复制提纲。', 'Outline copied.') : L('没能复制。', 'Copy failed.'), ok ? 'ok' : 'err'));
        case 'opp-seq-rule': return openRule(o, 'sequel', { example: '' });
        default: return false;
      }
    }

    /* ---------- 动作分发 ---------- */

    const arm = (o, key) => { if (o.armed === key) { o.armed = ''; return true; } o.armed = key; return false; };

    async function act(o, name, d) {
      const v = d.v === undefined ? '' : String(d.v);
      if (name !== 'opp-event-del' && name !== 'opp-rule-del') o.armed = '';
      if (name.startsWith('opp-seq-')) return sequelAction(o, name, d);
      if (name.startsWith('opp-rule-')) return ruleAction(o, name, v, d);
      if (name.startsWith('opp-cp-')) return copilotAction(o, name, v);
      if (name.startsWith('opp-brief-')) return briefAction(o, name, v, d);
      switch (name) {
        case 'opp-workbench': return goTo({});
        case 'opp-view': if (!OP().VIEWS.includes(v)) return false; o.view = v; o.importOpen = false; if (v !== 'rules') o.rule = null; return note(o, '');
        case 'opp-mine-find': {
          const q = readQuery(o.f.seqFind);
          if (q.bad) return note(o, L('没认出帖子链接或编号。', 'That is not a post link or ID.'), 'err');
          if (q.id) return pickSequel(o, q.id);
          o.seqQuery = q.words;
          return note(o, '');
        }
        case 'opp-mine-reset': o.seqQuery = ''; o.f.seqFind = ''; return note(o, '');
        case 'opp-sort': if (!OP().SORTS.includes(v)) return false; o.sort = v; return true;
        case 'opp-more': o.more = !o.more; return true;
        case 'opp-history': o.history = !o.history; return true;
        case 'opp-open': openAt(o, v); return note(o, '');
        case 'opp-back': if (o.view === 'sequel') o.seq = null; else o.anchor = ''; o.mergeOpen = false; o.importOpen = false; return note(o, '');
        case 'opp-note-x': return note(o, '');
        case 'opp-add': return collect(o, v, null, d.src === 'radar' ? 'radar' : 'page');
        case 'opp-show': return (await collect(o, v, null, 'radar')) ? goTo({ post: v }) : false; // 顺便把新读到的评论也带过去
        case 'opp-bm': return goTo({ bm: v });
        case 'opp-bm-clear': o.bm = ''; return true;
        case 'opp-fx-cancel': return cancelFx(o);
        case 'opp-bm-fx': return fxProfile(o, v === 'articles' ? 'articles' : 'statuses');
        case 'opp-import-open': o.importOpen = !o.importOpen; return true;
        case 'opp-import': return importText(o);
        case 'opp-settings': if (h.openSettings) h.openSettings(); return true;
        case 'opp-undo': {
          const op = o.undo;
          o.undo = '';
          const r = op ? await queued(o, () => send(o, 'events', { type: 'undo', op })) : { ok: false };
          return r.ok ? note(o, L('已撤销。', 'Undone.'), 'ok') : false;
        }
        case 'opp-restore': {
          const x = o.state && o.state.overrides.removed.find((y) => y.id === v);
          return x ? queued(o, () => send(o, 'events', { type: 'undo', op: x.op })).then((r) => (r.ok ? note(o, L('已恢复。', 'Restored.'), 'ok') : false)) : false;
        }
        default: return detailAction(o, name, v, d);
      }
    }

    async function detailAction(o, name, v, d) {
      const x = detail(o);
      if (!x) return note(o, L('这个事件已经不在当前材料里。', 'This event is no longer in the current material.'), 'err');
      const { ev, w, saved } = x;
      switch (name) {
        case 'opp-sec': if (!OP().SECTIONS.includes(v)) return false; o.tab = v; return note(o, '');
        case 'opp-event-save': return queued(o, () => ensureSaved(o, ev)).then((s) => (s ? note(o, L('已保存这个事件，正文没有保存。', 'Event saved without the full text.'), 'ok') : false));
        case 'opp-event-del': {
          if (!saved || !arm(o, 'event')) return true;
          const r = await queued(o, () => send(o, 'events', { type: 'delete', id: saved.id }));
          return r.ok ? note(o, L('已删除保存的研究。', 'Saved research deleted.'), 'ok') : false;
        }
        case 'opp-remove':
          if (ev.memberIds.length === 1) o.anchor = ''; else if (o.anchor === v) o.anchor = ev.memberIds.find((id) => id !== v);
          return (await override(o, 'remove', { ids: [v] })) ? note(o, L('已移出研究。', 'Removed from research.'), 'ok') : false;
        case 'opp-split':
          if (ev.memberIds.length < 2) return false;
          if (o.anchor === v) o.anchor = ev.memberIds.find((id) => id !== v);
          return (await override(o, 'split', { pairs: ev.memberIds.filter((id) => id !== v).map((id) => [id, v]) })) ? note(o, L('已拆成单独的事件。', 'Split into its own event.'), 'ok') : false;
        case 'opp-merge-open': o.mergeOpen = !o.mergeOpen; return true;
        case 'opp-merge': {
          const other = board(o).events.find((e) => e.memberIds.includes(v));
          if (!other || other.id === ev.id) return false;
          o.mergeOpen = false;
          return (await override(o, 'merge', { pairs: other.memberIds.map((id) => [ev.representativeId, id]) })) ? note(o, L('已合并到一起。', 'Merged.'), 'ok') : false;
        }
        case 'opp-article': return turnArticle(o, v, d.k);
        case 'opp-fx': return ['status', 'thread', 'conversation'].includes(d.k) ? fxPost(o, d.k, v) : false;
        case 'opp-read-local': {
          await refresh(o, ev.memberIds);
          if (!same(o)) return false;
          const list = localReplies(o, ev);
          readComments(o, list);
          if (!w.raw || !w.raw.length) { w.raw = null; return note(o, L('还没读到评论。在 X 上打开原帖看一眼（那个页面先别关），再点一次；也可以把评论贴到下面。', 'No comments read yet. Open the post on X, keep that tab open and try again, or paste comments below.')); }
          return note(o, L(`用本机已读到的 ${list.length} 条评论，没有联网。`, `Using ${list.length} comment(s) already read. Nothing was sent.`), 'ok');
        }
        case 'opp-read-paste': {
          const list = OP().parsePastedComments(w.f.paste).map((c) => Object.assign({ parentId: null }, c));
          if (!list.length) return note(o, L('先把评论贴进来，每行一条。', 'Paste comments first, one per line.'), 'err');
          readComments(o, list);
          w.f.paste = '';
          return note(o, L(`读入 ${list.length} 条，没有联网。`, `Read ${list.length}. Nothing was sent.`), 'ok');
        }
        case 'opp-kinds': w.kindsOpen = !w.kindsOpen; return true;
        case 'opp-kind': if (!OP().COMMENT_KINDS[v]) return false; w.kind[d.k] = v; return true;
        case 'opp-gap': if (!OP().ANSWER_STATES[v]) return false; w.state[d.k] = v; return true;
        case 'opp-claim-pick': return pickClaim(o, Number(v));
        case 'opp-claim-new': w.claimOpen = !w.claimOpen; return true;
        case 'opp-claim-add': return addClaim(o);
        case 'opp-claim-del': return patch(o, ev, (s) => { const claims = s.claims.filter((c) => c.id !== v); return { claims, excerpts: s.excerpts.filter((e) => claims.some((c) => c.evidence.some((y) => y.id === e.id))) }; });
        case 'opp-claim-ok': return confirmClaim(o, v, d.k, d.revises);
        case 'opp-claim-undo': return queued(o, () => send(o, 'events', { type: 'unconfirm', id: saved.id, claimId: v })).then((r) => Boolean(r.ok));
        case 'opp-ev-open': w.evidenceFor = w.evidenceFor === v ? '' : v; return true;
        case 'opp-ev-add': return addEvidence(o);
        case 'opp-ev-src': return linkSource(o, v);
        case 'opp-ev-del': return dropEvidence(o, d.k, v);
        case 'opp-ev-kind': return OP().EVIDENCE_KINDS[v] ? patch(o, ev, (s) => ({ excerpts: s.excerpts.map((e) => (e.id === d.k ? Object.assign({}, e, { kind: v }) : e)) })) : false;
        case 'opp-gain': w.inc.type = w.inc.type === v ? '' : v; w.incTouched = true; return true;
        case 'opp-gain-save': return saveIncrement(o);
        case 'opp-angle-add': {
          const title = String(w.f.angleTitle || '').trim();
          if (!title) return note(o, L('先写一句角度。', 'Write the angle first.'), 'err');
          putAngle(w, { title: cut(title, 120), infoGain: cut(w.inc.added, 400), format: OP().FORMATS[w.f.angleFormat] ? w.f.angleFormat : 'post', type: w.inc.type, gapRefs: [], claimRefs: [], sourceRefs: [], nextStep: '' });
          w.f.angleTitle = '';
          return true;
        }
        case 'opp-angle-del': w.angles = w.angles.filter((a) => a.id !== v); return true;
        case 'opp-write': return handoff(o, v, d.k);
        case 'opp-outline': { const a = x.angles.find((y) => y.id === v); if (!a) return false; w.outlineFor = w.outlineFor === v ? '' : v; w.outline = w.outlineFor ? outlineFor(x, a) : ''; return true; }
        case 'opp-outline-copy': return h.copy(w.outline).then((ok) => note(o, ok ? L('已复制提纲。', 'Outline copied.') : L('没能复制。', 'Copy failed.'), ok ? 'ok' : 'err'));
        case 'opp-ai-open': return openAi(o);
        case 'opp-ai-src': w.ai.srcOpen = !w.ai.srcOpen; return true;
        case 'opp-ai-own': w.ownOn = !w.ownOn; return true;
        case 'opp-ai-comment': w.off[v] = chosenComments(x).some((c) => c.ref === v); return true;
        case 'opp-ai-run': return runAi(o);
        case 'opp-ai-cancel': if (w.ai.status !== 'loading') return false; if (h.aiAbort) h.aiAbort(w.ai.requestId); Object.assign(w.ai, { status: '', requestId: '' }); return true;
        case 'opp-ai-copy': return relay(o);
        case 'opp-ai-submit': return submitRelay(o);
        case 'opp-ai-take': return adoptAi(o, d.k, Number(v));
        case 'opp-own-pick': return patch(o, ev, () => ({ ownPostId: v })).then((ok) => (ok ? note(o, L('已关联你自己的帖子。', 'Linked to your own post.'), 'ok') : false));
        case 'opp-own-find': {
          const q = readQuery(w.f.ownRef);
          if (q.bad) return note(o, L('没认出帖子链接或编号。', 'That is not a post link or ID.'), 'err');
          if (!q.id) { w.ownQuery = q.words; return note(o, ''); }
          if (!anyOwn(o, q.id)) return failed(o, 'not_own_post');
          return patch(o, ev, () => ({ ownPostId: q.id }));
        }
        case 'opp-own-reset': w.ownQuery = ''; w.f.ownRef = ''; return note(o, '');
        case 'opp-own-clear': return patch(o, ev, () => ({ ownPostId: '' }));
        default: return false;
      }
    }

    async function ruleAction(o, name, v, d) {
      const list = o.rules ? o.rules.rules : {};
      const f = o.rule;
      switch (name) {
        case 'opp-rule-new': return openRule(o, 'page');
        case 'opp-rule-edit': return list[v] ? openRule(o, 'page', Object.assign({}, list[v], { baseRev: list[v].rev, editing: true })) : false;
        case 'opp-rule-cancel': o.rule = null; return true;
        case 'opp-rule-type': if (!f || !OP().RULE_TYPES[v]) return false; f.type = v; return true;
        case 'opp-rule-example': if (!f || !f.diff) return false; f.example = OP().redact(L(`原：${f.diff.before} → 改：${f.diff.after}`, `Was: ${f.diff.before} → Now: ${f.diff.after}`)).slice(0, 160); return true;
        case 'opp-rule-save': return saveRule(o, f && f.editing ? 'keep' : '');
        case 'opp-rule-keep': return saveRule(o, 'keep');
        case 'opp-rule-merge': return saveRule(o, 'merge', v);
        case 'opp-rule-toggle': return queued(o, () => send(o, 'rules', { type: 'toggle', id: v, enabled: d.k === '1' })).then((r) => Boolean(r.ok));
        case 'opp-rule-del': {
          const old = list[v];
          if (!old || !arm(o, `rule:${v}`)) return true;
          const r = await queued(o, () => send(o, 'rules', { type: 'delete', id: v }));
          if (r.ok) o.undoRule = old;
          return Boolean(r.ok);
        }
        case 'opp-rule-undo': {
          const old = o.undoRule;
          o.undoRule = null;
          return old ? queued(o, () => send(o, 'rules', { type: 'put', rule: old, baseRev: 0 })).then((r) => Boolean(r.ok)) : false;
        }
        default: return false;
      }
    }

    function copilotAction(o, name, v) {
      const cp = uiObj().copilot;
      if (!cp || !cp.open) return false;
      const flip = (key, id) => { const s = new Set(cp[key] || []); if (s.has(id)) s.delete(id); else s.add(id); cp[key] = [...s]; return true; };
      switch (name) {
        case 'opp-cp-rule': return ruleFromDraft(o, cp);
        case 'opp-cp-rule-use': return flip('ruleOn', v);
        case 'opp-cp-rule-skip': cp.ruleOn = (cp.ruleOn || []).filter((x) => x !== v); return flip('ruleOff', v);
        default: break;
      }
      const r = cp.research;
      if (!r) return false;
      switch (name) {
        case 'opp-cp-item': r.offered = r.offered.map((x) => (x.id === v ? Object.assign({}, x, { on: !x.on }) : x)); return true;
        case 'opp-cp-items': r.open = !itemsOpen(r, cp); return true;
        case 'opp-cp-check': r.checks[v] = !r.checks[v]; return true;
        case 'opp-cp-checks': r.checksOpen = !r.checksOpen; return true;
        case 'opp-cp-adopt': {
          if (cp.loading || !String((cp.drafts || [])[Number(cp.draftIdx) || 0] || '').trim()) return false;
          r.adopted = Number(cp.draftIdx) || 0;
          if (h.saveDraft) h.saveDraft(cp);
          return true;
        }
        case 'opp-cp-copy': {
          const text = r.formatIntent === 'article' && !(cp.drafts || []).length ? r.outline : String((cp.drafts || [])[Number(cp.draftIdx) || 0] || '');
          return h.copy(text).then((ok) => { r.copied = ok ? 'ok' : 'err'; return ok; });
        }
        case 'opp-cp-outline-copy': return h.copy(r.outline).then((ok) => { r.copied = ok ? 'ok' : 'err'; return ok; });
        case 'opp-cp-back': return goTo({ post: r.anchor, section: v || 'claims' });
        default: return false;
      }
    }

    async function onAction(name, data) {
      const o = session();
      if (!o) return false;
      o.at = name.startsWith('opp-seq') ? 'sequel' : name.startsWith('opp-cp') && name !== 'opp-cp-back' ? 'copilot' : name.startsWith('opp-rule') && o.rule ? o.rule.where || 'page' : 'page';
      if (!o.state && name !== 'opp-workbench') await o.ready; // 存储还没读完：先等它，免得把已有记录当成空的
      o.did = name;
      const ok = await act(o, name, data || {});
      if (same(o)) render();
      return ok;
    }

    /* ---------- 输入 ---------- */

    /** 输入只改内存，不整页重绘；data-opp-do 的下拉框改完立即执行对应动作 */
    function onInput(el) {
      const field = el && el.dataset ? el.dataset.oppField || '' : '';
      const doing = el && el.dataset ? el.dataset.oppDo || '' : '';
      if (!field && !doing) return false;
      const o = session();
      if (!o) return true;
      if (doing) {
        const data = Object.assign({}, el.dataset, { v: el.value });
        if (typeof el.blur === 'function') el.blur();
        onAction(doing, data);
        return true;
      }
      const at = field.indexOf(':');
      const space = field.slice(0, at);
      const key = field.slice(at + 1);
      const value = String(el.value == null ? '' : el.value);
      if (space === 'o') o.f[key] = value;
      else if (space === 'b') o.say[key] = value;
      else if (space === 'r' && o.rule) o.rule[key] = value;
      else if (space === 's' && sequelOf()) { seqBox(sequelOf())[key] = value; if (h.live && key !== 'outline') h.live(); }
      else if (space === 'c') { const cp = uiObj().copilot; if (cp && cp.research) cp.research[key] = value; }
      else if (space === 'w' || space === 'i' || space === 'a') {
        const ev = current(o);
        if (!ev) return true;
        const w = workFor(o, ev);
        if (space === 'i') { w.inc[key] = value; w.incTouched = true; }
        else if (space === 'a') w.ai[key] = value;
        else if (key === 'own' || key === 'direction' || key === 'outline') w[key] = value;
        else w.f[key] = value;
        if (h.live && (space === 'i' || key === 'own')) h.live(); // 只更新「还缺什么」与角度那一块
      }
      return true;
    }

    /** 回车：单行输入框触发旁边的按钮 */
    function onKey(ev) {
      const t = ev && ev.target;
      const go = t && t.dataset ? t.dataset.oppEnter : '';
      if (!go || ev.key !== 'Enter' || ev.isComposing) return false;
      ev.preventDefault();
      if (typeof t.blur === 'function') t.blur();
      onAction(go, Object.assign({}, t.dataset));
      return true;
    }

    /* ---------- 从别处进来 ---------- */

    /** 打开选题工作台的某一处；已经开着就切过去 */
    async function goTo(route) {
      const o = session();
      if (!o || !h.openWorkbench) return false;
      const r = await h.openWorkbench(Object.assign({ handle: o.handle }, route));
      return Boolean(r && r.ok);
    }

    /** 评估面板：收进工作台；带位置或角度时直接打开那一处 */
    async function openFrom(facts, opts) {
      const o = session();
      const p = opts || {};
      if (!o || !facts || !facts.id) return false;
      const ok = await collect(o, facts.id, facts, 'page', p.angle ? { angle: p.angle, note: p.note || '' } : null);
      render();
      return ok && (p.section || p.angle) ? goTo({ post: String(facts.id), section: p.section || 'gain' }) : ok;
    }

    const ruleFrom = () => goTo({ view: 'rules', rule: 'new' });

    /** 工作台收到地址里的位置 */
    async function onRoute(route) {
      const o = session();
      if (!o || !wb) return false;
      await o.ready;
      if (!same(o)) return false;
      const r = route || {};
      o.at = 'page';
      if (r.bm) Object.assign(o, { bm: r.bm, view: 'ideas', anchor: '' });
      if (r.view) o.view = r.view;
      if (r.view === 'rules' && r.rule === 'new') openRule(o, 'page');
      if (r.view === 'sequel' && r.post) pickSequel(o, r.post);
      else if (r.post) {
        if (h.loadInbox) receiveInbox(o, await h.loadInbox(o.handle)); // 刚收进来的可能比通知先到
        if (!same(o)) return false;
        openAt(o, r.post, r.section);
        if (!current(o)) { o.anchor = ''; note(o, L('没有找到这条帖子，请在 X 上重新点一次「+ 研究」。', 'That post was not found. Use “+ Research” on X again.'), 'err'); }
      }
      render();
      return true;
    }

    /** 收件箱有变化：新收的放进来；被清空时不动已经在看的 */
    function onInbox(key, box) {
      const o = uiObj().opp;
      if (!o || !wb || !o.state || !box || key !== OP().inboxKey(o.handle)) return false;
      receiveInbox(o, box);
      useSeen(o);
      render();
      return true;
    }

    /* ---------- 账号、开关与存储变化 ---------- */

    /** 丢掉内存里的研究、取消在途任务；带着研究材料的写稿面板一并关掉 */
    function drop(handle) {
      const ui = uiObj();
      const o = ui.opp;
      if (o) {
        o.fx = null;
        for (const w of o.work.values()) if (w.ai.status === 'loading' && h.aiAbort) h.aiAbort(w.ai.requestId);
      }
      if (handle && h.abortFx) h.abortFx({ handle });
      ui.opp = null;
      if (ui.copilot && ui.copilot.research) ui.copilot.open = false;
    }

    function onHandle(next) {
      const o = uiObj().opp;
      if (!o || o.handle === OP().hk(next)) return false;
      drop(o.handle);
      return true;
    }

    function onConfigChange() {
      const o = uiObj().opp;
      const f = flags();
      if (!f.on) {
        if (!o) return false;
        drop(o.handle);
        render();
        return true;
      }
      if (o && !f.fx) cancelFx(o);
      if (o && !f.ai) for (const w of o.work.values()) {
        if (w.ai.status === 'loading' && h.aiAbort) h.aiAbort(w.ai.requestId);
        w.ai = newAi();
      }
      render();
      return true;
    }

    /** 别的页面改了或清除了：清除时连同内存里的材料一起丢掉 */
    function onStorageChange(key, value) {
      const o = uiObj().opp;
      if (!o) return false;
      if (key === BR().storageKey(o.handle) || key === BR().USAGE_KEY) {
        if (key === BR().USAGE_KEY) o.briefUsage = value || null;
        else o.brief = BR().normalizeState(value, o.handle);
        render();
        return true;
      }
      const store = key === OP().storageKey(o.handle) ? 'events' : key === OP().rulesKey(o.handle) ? 'rules' : '';
      if (!store) return false;
      if (value === undefined && store === 'events' && o.state && o.state.epoch) {
        const keep = { rules: o.rules, view: o.view };
        drop(o.handle);
        uiObj().opp = Object.assign(fresh(o.handle), keep, { state: OP().normalizeState(null, o.handle) });
      } else applyStored(o, store, value);
      render();
      return true;
    }

    /* ---------- 给画面用的数据 ---------- */

    function listView(o) {
      const b = board(o);
      const q = questionsOf(o);
      const wrap = (e) => ({ ev: e, saved: savedFor(o, e), on: e.memberIds.includes(o.anchor), questions: o.sort === 'questions' || e.memberIds.some((id) => o.work.has(id) || knownReplies(o, id).length) ? q(e) : { read: false } });
      const rows = (list) => OP().sortEvents(list, o.sort, q).map(wrap);
      const fromBm = (e) => Boolean(o.bm) && e.members.some((m) => m.source.author === o.bm);
      const mine = (e) => !fromBm(e) && (e.memberIds.some((id) => o.mine.has(id)) || Boolean(savedFor(o, e)));
      const rest = (e) => !fromBm(e) && !mine(e);
      return Object.assign({}, b, { total: b.events.length, bm: rows(b.events.filter(fromBm)), mine: rows(b.events.filter(mine)), live: rows(b.live.filter(rest)), history: rows(b.history.filter(rest)) });
    }

    /** 续写页左边：没搜时列最近的帖子与长文，一条都没有才列回复；搜过就列搜到的，回复也在内 */
    function sequelPosts(o) {
      const posts = ownPosts(o).filter((p) => p && p.id && p.text);
      const words = o.seqQuery;
      if (words) {
        const hits = OP().searchOwn(posts, words);
        const fresh = OP().searchOwn(allOwn(o), words).filter((p) => !ownPost(o, p.id)).length; // 刚发的还不能续写，只说有几条
        return { query: words, total: hits.length, rows: hits.slice(0, SEQ_ROWS), count: posts.length, hidden: 0, fresh };
      }
      const main = posts.filter((p) => !OP().isReplyPost(p));
      const late = (a, b) => (b.createdAt || 0) - (a.createdAt || 0);
      const top = (main.length ? main : posts.slice()).sort(late).slice(0, SEQ_ROWS);
      const rows = top.concat(posts.filter((p) => o.seqs.has(String(p.id)) && !top.includes(p))).sort(late); // 打开过的都留着，写了一半的才找得回来
      return { query: '', total: rows.length, rows, count: posts.length, hidden: main.length ? posts.length - main.length : 0, fresh: 0 };
    }

    /** 工作台的画面数据；功能关闭或还没有账号时为 null */
    function pageView() {
      const o = session();
      if (!o) return null;
      if (o.view === 'brief' && !briefOn()) o.view = 'ideas';
      const base = { o, flags: flags(), loading: !o.state, rules: activeRules(o), briefs: briefCount() };
      if (!o.state || o.view === 'rules') return base;
      if (o.view === 'brief') return Object.assign(base, { brief: briefView(o) });
      if (o.view === 'sequel') return Object.assign(base, { found: sequelPosts(o), sequel: o.seq ? sequelView(o.seq) : null });
      base.list = listView(o);
      if (o.anchor && !o.importOpen) {
        const d = detail(o);
        if (d) {
          const canAi = flags().ai && d.w.ai.open;
          return Object.assign(base, { detail: Object.assign(d, { others: o.mergeOpen ? board(o).events.filter((e) => e.id !== d.ev.id).slice(0, 12) : [], preview: canAi ? Object.assign(aiRequest(o, d, '').stats, { chosen: new Set(chosenComments(d).map((c) => c.ref)) }) : null, isOwn: (s) => isOwn(o, s) }) });
        }
        o.anchor = '';
      }
      return base;
    }

    /** 关掉或刷新工作台会丢的：没保存的粘贴材料、自己写的记录与说明 */
    function unsaved() {
      const o = uiObj().opp;
      if (!o) return false;
      if (o.brief && o.brief.items.some((x) => x.status === 'new' && String(o.say[x.id] || '').trim())) return true;
      return [...o.work.values()].some((w) => String(w.own || '').trim() || String(w.f.paste || '').trim() || w.incTouched) || [...o.seqs.values()].some((q) => q.opp && [q.opp.feedback, q.opp.records].some((x) => String(x || '').trim()));
    }

    /** 材料清单：写稿前展开，写完收起；自己点过就按点的来 */
    const itemsOpen = (r, cp) => (typeof r.open === 'boolean' ? r.open : !(cp.drafts || []).length);

    /** 写稿面板里多出来的部分；没有研究材料、没有规则时为 null，面板与原来一样 */
    function copilotView(cp) {
      const o = session();
      if (!o || !cp || cp.mode === 'sequel' || cp.mode === 'breakdown') return null;
      const n = researchNow(cp);
      const text = String((Array.isArray(cp.drafts) ? cp.drafts[Number(cp.draftIdx) || 0] : '') || '');
      const hits = ruleHits(cp);
      const rule = o.rule && o.rule.where === 'copilot' ? o.rule : null;
      const out = { hits, chosen: chosenRules(cp).map((r) => r.id), rule, note: o.noteAt === 'copilot' ? o.note : '', noteKind: o.noteKind, hasDraft: Boolean(text.trim()), changed: Boolean(cp.generatedTemplateId) && cp.generatedTemplateId !== COARSE_ID && JSON.stringify(cp.generatedOpp || {}) !== JSON.stringify(keyParts(cp)), coarse: cp.templateId === COARSE_ID, sends: Boolean(cp.sendAs), resend: Boolean(cp.sendAs && cp.generatedOpp && cp.generatedOpp.formatIntent && cp.generatedOpp.formatIntent !== cp.sendAs), research: null };
      if (!n) return out;
      const used = usedClaims(n, text);
      return Object.assign(out, {
        research: n.r, items: n.items, open: itemsOpen(n.r, cp), pending: n.pending, gate: gateOf(o, { representativeId: n.r.sourceId }, used, n.r.sourceId), problem: fillProblem(cp, text), loose: text ? OP().unsourced(text, n.items.concat({ on: true, text: (cp.source && cp.source.text) || '' })) : { numbers: [], links: [] },
        adopted: n.r.adopted !== null && n.r.adopted === (Number(cp.draftIdx) || 0), sync: h.syncOn ? h.syncOn() : false,
      });
    }

    /** 热点行、对标页上的小按钮要不要显示、是否已加入 */
    function rowState(id) {
      const o = session();
      return o ? { on: true, picked: o.added.has(String(id)), missed: o.missed.has(String(id)) } : null;
    }

    return {
      enabled, flags, session, onAction, onInput, onKey, onHandle, onConfigChange, onStorageChange, openFrom, ruleFrom, pageView, copilotView, sequelView, rowState, fillProblem, guardDrafts, promptBlock, keyParts, adoptedView,
      answer, receive, onRoute, onInbox, onHandoff, unsaved, briefTick, briefCount, refresh: (ids) => { const o = session(); return o && o.state ? refresh(o, ids) : Promise.resolve(false); },
    };
  }

  /* ---------- 浏览器中的接线：host 由 main.js（X 页面）或 workbench.js（工作台）提供，存储与外部请求走后台 ---------- */

  let instance = null;

  function browserDeps() {
    const alive = () => typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id && chrome.storage && chrome.storage.local;
    // 扩展重新加载后旧页面的 runtime 失效，sendMessage 会同步抛错
    const ask = (msg, code) => {
      try {
        return alive() ? Promise.resolve(chrome.runtime.sendMessage(msg)).catch(() => ({ ok: false, code })) : Promise.resolve({ ok: false, code });
      } catch (e) {
        return Promise.resolve({ ok: false, code });
      }
    };
    const sa = () => root.XP && root.XP.safety;
    return {
      collected: async (handle) => ((await ask({ type: 'xcos:opp-inbox', handle, items: [] }, 'unavailable')) || {}).ids, // 只要编号，内容读不到
      sendInbox: (handle, items) => ask({ type: 'xcos:opp-inbox', handle, items }, 'unavailable'),
      openWorkbench: (to) => ask({ type: 'xcos:opp-open', to }, 'unavailable'),
      config: () => (sa() && sa().isLoaded && sa().isLoaded() ? sa().getConfig() : null),
      now: () => Date.now(),
      sendOp: (handle, store, op) => ask({ type: 'xcos:opp-op', handle, store, op }, 'unavailable'),
      sendFx: (m) => ask({ type: 'xcos:fx-read', handle: m.handle, op: m.op, params: m.params, known: m.known, requestId: m.requestId }, 'network'),
      sendBrief: (m) => ask(m, 'unavailable'),
      abortFx: (m) => { ask(Object.assign({ type: 'xcos:fx-abort' }, m), 'network'); },
      loadState: async (handle) => {
        if (!alive()) return null;
        const keys = [OP().storageKey(handle), OP().rulesKey(handle), BR().storageKey(handle), BR().USAGE_KEY];
        const r = await chrome.storage.local.get(keys);
        return { events: r[keys[0]], rules: r[keys[1]], brief: r[keys[2]], briefUsage: r[keys[3]] };
      },
    };
  }

  function get() {
    if (instance) return instance;
    const host = root.XP && root.XP.opportunityHost;
    if (!host || !OP() || !FX() || !BR()) return null;
    instance = createController(Object.assign({}, browserDeps(), host));
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local' || !changes) return;
        for (const k of Object.keys(changes)) if ([OP().KEY_PREFIX, OP().RULES_PREFIX, BR().KEY_PREFIX, BR().USAGE_KEY].some((p) => k.startsWith(p))) instance.onStorageChange(k, changes[k].newValue);
      });
    }
    const sa = root.XP && root.XP.safety;
    if (sa && typeof sa.onChange === 'function') sa.onChange(() => instance.onConfigChange());
    if (host.place === 'x') { // 没开简报时只看一眼开关，不发任何消息
      const tick = () => { instance.briefTick().catch(() => {}); };
      setTimeout(tick, BRIEF_FIRST_MS);
      setInterval(tick, BRIEF_EVERY_MS);
    }
    return instance;
  }

  const api = { createController, get };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { opportunityUi: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
