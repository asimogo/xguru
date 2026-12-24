/*
 * X Creator OS · 写稿草稿的自动保存（使用反馈：刚写好的稿没来得及发布，刷新页面就没了）。
 *
 * 上游的写稿面板只把草稿放在页面内存里，刷新、换页或关掉面板就丢了。这里把生成好的草稿（含修改）存到本机：
 *  - xcos:draft:<handle 小写>:<id>：一次写稿一个键。各标签页各写各的键，不会互相覆盖。
 *  - 存：各方向正文、所选参数（写法、分身、思路、选题、语言、专业视角）、切换过的版本、参考推文的公开内容。不存账号战略与提示词。
 *  - 保留 7 天；每个账号最多 20 份，总量也有上限（chrome.storage.local 共 10MB），超出时先删最早的。
 * 本文件是纯函数与存储适配，读出时逐项校验；面板的接线在 main.js，显示在 view.js。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;

  const PREFIX = 'xcos:draft:';
  const VERSION = 1;
  const MAX_ENTRIES = 20;
  const TTL_MS = 7 * 86400000;
  /** 离开页面后多久内重新打开同一页，才自动接回面板（刷新只要几秒；更久的从列表里打开） */
  const REOPEN_MS = 2 * 60000;
  const MAX_ENTRY_CHARS = 60000;
  const MAX_TOTAL_CHARS = 400000;
  const MAX_VERSIONS = 6;
  const MAX_DRAFTS = 8;
  const MAX_DRAFT_LEN = 12000;
  const MAX_SOURCE_LEN = 6000;
  const MAX_THREAD = 8;

  const ID_RE = /^[a-z0-9]{6,32}$/;
  const HANDLE_RE = /^[a-z0-9_]{1,15}$/;
  const plain = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  /** 选题工作台带来的稿怎么发（copilot.js SEND_AS）；其他稿没有这一项 */
  const sends = (v) => (['reply', 'quote', 'post'].includes(v) ? { sendAs: v } : {});
  /** 是回复还是帖子：看怎么发，没有时看入口 */
  const kindOf = (e) => (e.sendAs === 'reply' ? 'reply' : e.mode);
  const time = (v) => (Number.isFinite(v) && v > 0 ? v : 0);

  function handleKey(handle) {
    const h = String(handle || '').replace(/^@+/, '').trim().toLowerCase();
    return HANDLE_RE.test(h) ? h : '';
  }

  function entryKey(handle, id) {
    const h = handleKey(handle);
    return h && ID_RE.test(String(id || '')) ? `${PREFIX}${h}:${id}` : '';
  }

  function newId(now, random) {
    const r = Math.floor((typeof random === 'number' ? random : Math.random()) * 2176782336).toString(36).padStart(6, '0');
    return `${Math.floor(Number(now) || Date.now()).toString(36)}${r}`;
  }

  /* ---------- 整理成可以存、可以信任的形态（写入与读出都用） ---------- */

  /** 参考推文：只留文字、数字、布尔字段与原帖上下文 */
  function cleanSource(src) {
    const out = {};
    if (!plain(src)) return out;
    for (const k of Object.keys(src)) {
      if (k === '__proto__') continue;
      const v = src[k];
      if (typeof v === 'string') out[k] = v.slice(0, MAX_SOURCE_LEN);
      else if (typeof v === 'boolean' || Number.isFinite(v)) out[k] = v;
    }
    if (Array.isArray(src.replyToHandles)) out.replyToHandles = src.replyToHandles.filter((x) => typeof x === 'string').slice(0, 10).map((x) => x.slice(0, 20));
    if (Array.isArray(src.threadContext)) out.threadContext = src.threadContext.filter(plain).slice(0, MAX_THREAD).map((t) => cleanSource(Object.assign({}, t, { threadContext: null })));
    return out;
  }

  /** 一个版本（main.js 的 draftCache 条目）；没有正文时为 null */
  function cleanVersion(v) {
    if (!plain(v) || !Array.isArray(v.drafts)) return null;
    const drafts = v.drafts.slice(0, MAX_DRAFTS).map((d) => str(d, MAX_DRAFT_LEN));
    if (!drafts.some((d) => d.trim())) return null;
    const idx = Math.max(0, Math.min(drafts.length - 1, Math.floor(Number(v.draftIdx) || 0)));
    const rec = plain(v.rec) && Array.isArray(v.rec.fits)
      ? { pick: Number.isInteger(v.rec.pick) && v.rec.pick < drafts.length ? v.rec.pick : -1, reason: str(v.rec.reason, 600), fits: v.rec.fits.slice(0, drafts.length).map((f) => str(f, 600)) }
      : null;
    /* 每条可以补上的一句与它接在哪句后面（填入后的光标与提醒用）；以前存的草稿没有 */
    for (const key of ['adds', 'afters']) if (rec && Array.isArray(v.rec[key]) && v.rec[key].some((a) => str(a, 300))) rec[key] = drafts.map((_, i) => str(v.rec[key][i], 300));
    return {
      drafts,
      angles: (Array.isArray(v.angles) ? v.angles : []).slice(0, drafts.length).map((a) => str(a, 120)),
      reason: str(v.reason, 1000),
      rec,
      draftIdx: idx,
      text: drafts[idx],
      generatedTemplateId: str(v.generatedTemplateId, 40),
      generatedVoiceHandle: str(v.generatedVoiceHandle, 20),
      generatedIdea: str(v.generatedIdea, 2000),
      generatedTopic: str(v.generatedTopic, 400),
      generatedExpertise: typeof v.generatedExpertise === 'boolean' ? v.generatedExpertise : null,
      generatedLangPick: str(v.generatedLangPick, 10) || null,
      coarseResult: plain(v.coarseResult) ? v.coarseResult : null,
      coarseGenKey: str(v.coarseGenKey, 80),
    };
  }

  /** 校验一份保存的草稿；格式不对、过期或没有正文时为 null */
  function normalizeEntry(raw, now) {
    if (!plain(raw) || raw.v !== VERSION || !ID_RE.test(String(raw.id || '')) || !handleKey(raw.handle)) return null;
    const updatedAt = time(raw.updatedAt);
    if (!updatedAt || (Number.isFinite(now) && now - updatedAt > TTL_MS)) return null;
    const versions = {};
    const src = plain(raw.versions) ? raw.versions : {};
    for (const k of Object.keys(src)) {
      if (k === '__proto__') continue;
      const v = cleanVersion(src[k]);
      if (v) versions[k] = v;
    }
    const cur = str(raw.current, 8000);
    if (!Object.prototype.hasOwnProperty.call(versions, cur)) return null;
    return Object.assign({
      v: VERSION,
      id: String(raw.id),
      handle: handleKey(raw.handle),
      createdAt: time(raw.createdAt) || updatedAt,
      updatedAt,
      leftAt: time(raw.leftAt),
      page: str(raw.page, 300),
      filledAt: time(raw.filledAt),
      mode: raw.mode === 'reply' ? 'reply' : 'post',
      freeWrite: raw.freeWrite === true,
      fromBreakdown: raw.fromBreakdown === true,
      source: cleanSource(raw.source),
      templateId: str(raw.templateId, 40),
      voiceHandle: str(raw.voiceHandle, 20),
      idea: str(raw.idea, 2000),
      topic: str(raw.topic, 400),
      expertise: typeof raw.expertise === 'boolean' ? raw.expertise : null,
      langPick: str(raw.langPick, 10) || null,
      coarseOpts: plain(raw.coarseOpts) ? { intensity: raw.coarseOpts.intensity, mode: raw.coarseOpts.mode, lang: raw.coarseOpts.lang } : null,
      current: cur,
      versions,
    }, raw.mode === 'reply' ? {} : sends(raw.sendAs));
  }

  /* ---------- 面板状态 ↔ 保存的草稿 ---------- */

  /** 面板里有生成好的草稿（写稿或回复，不含拆解与续写；续写有自己的草稿记录） */
  function isSavable(cp) {
    return Boolean(cp && !cp.loading && (cp.mode === 'post' || cp.mode === 'reply') && cp.generatedTemplateId
      && Array.isArray(cp.drafts) && cp.drafts.some((d) => String(d || '').trim()));
  }

  /** currentKey 为当前这一版在 cp.draftCache 里的键；meta：{ id, handle, now } */
  function buildEntry(cp, currentKey, meta) {
    if (!isSavable(cp) || !cp.draftCache || !cp.draftCache[currentKey]) return null;
    // 切换写法等留下的其他版本：当前这版必留，其余从最近的开始，直到版本数或字数上限
    const versions = { [currentKey]: cp.draftCache[currentKey] };
    let chars = JSON.stringify(versions).length;
    for (const k of Object.keys(cp.draftCache).reverse()) {
      if (k === currentKey || Object.keys(versions).length >= MAX_VERSIONS) continue;
      const n = JSON.stringify(cp.draftCache[k] || null).length;
      if (chars + n > MAX_ENTRY_CHARS) continue;
      versions[k] = cp.draftCache[k];
      chars += n;
    }
    return normalizeEntry({
      v: VERSION,
      id: meta.id,
      handle: meta.handle,
      createdAt: cp.savedCreatedAt || meta.now,
      updatedAt: meta.now,
      filledAt: cp.filledAt || 0,
      mode: cp.mode === 'reply' || (cp.source && cp.source.isReply) ? 'reply' : 'post',
      sendAs: cp.sendAs,
      freeWrite: Boolean(cp.freeWrite),
      fromBreakdown: Boolean(cp.fromBreakdown),
      source: cp.source,
      templateId: cp.templateId,
      voiceHandle: cp.voiceHandle || '',
      idea: cp.idea || '',
      topic: cp.topic || '',
      expertise: cp.expertise,
      langPick: cp.langPick,
      coarseOpts: cp.coarse && cp.coarse.opts,
      current: currentKey,
      versions,
    }, meta.now);
  }

  /** 内容相同则签名相同（不看时间与离开页面的标记），用来跳过没有变化的写入 */
  function signature(entry) {
    return entry ? JSON.stringify(Object.assign({}, entry, { updatedAt: 0, leftAt: 0, page: '' })) : '';
  }

  /* ---------- 列表 ---------- */

  function sortEntries(list) {
    return (Array.isArray(list) ? list : []).slice().sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** 超出份数或总量时要删的（最早的先删，最新的一份总是保留） */
  function overflow(list) {
    let total = 0;
    return sortEntries(list).filter((e, i) => {
      total += JSON.stringify(e).length;
      return i > 0 && (i >= MAX_ENTRIES || total > MAX_TOTAL_CHARS);
    });
  }

  /** 同一条推文、同一种写法（写稿 / 回复）里最近的一份；已填入 X 的不自动接回 */
  function findForSource(list, sourceId, mode) {
    const id = String(sourceId || '');
    if (!id) return null;
    return sortEntries(list).find((e) => !e.filledAt && !e.freeWrite && !e.fromBreakdown && kindOf(e) === mode && String(e.source.id || '') === id) || null;
  }

  /** 刷新后要自动接回的：离开时面板开着、同一个页面、刚离开不久、还没填入 X */
  function findReopen(list, page, now) {
    return (Array.isArray(list) ? list : [])
      .filter((e) => e.leftAt && !e.filledAt && e.page === page && now - e.leftAt >= 0 && now - e.leftAt <= REOPEN_MS)
      .sort((a, b) => b.leftAt - a.leftAt)[0] || null;
  }

  /** 列表里显示的内容：正文首行与参考推文作者 */
  function describe(entry) {
    const v = entry.versions[entry.current];
    const text = v.drafts[v.draftIdx] || v.drafts.find((d) => d.trim()) || '';
    return {
      id: entry.id,
      mode: kindOf(entry),
      title: (text.split('\n').map((l) => l.trim()).find(Boolean) || '').slice(0, 60),
      author: str(entry.source.authorHandle, 20).replace(/^@+/, ''),
      topic: entry.topic,
      updatedAt: entry.updatedAt,
      filled: Boolean(entry.filledAt),
    };
  }

  /* ---------- 存储 ---------- */

  function createStore(area) {
    async function draftKeys() {
      const keys = typeof area.getKeys === 'function' ? await area.getKeys() : Object.keys((await area.get(null)) || {});
      return keys.filter((k) => String(k).startsWith(PREFIX));
    }

    /** 读出一个账号的草稿；顺便删掉过期或损坏的（所有账号） */
    async function list(handle, now) {
      const h = handleKey(handle);
      const keys = await draftKeys();
      if (!keys.length) return [];
      const all = (await area.get(keys)) || {};
      const out = [];
      const dead = [];
      for (const k of keys) {
        const e = normalizeEntry(all[k], now);
        if (!e || entryKey(e.handle, e.id) !== k) dead.push(k);
        else if (e.handle === h) out.push(e);
      }
      if (dead.length) await area.remove(dead);
      return sortEntries(out);
    }

    async function save(entry) {
      const k = entry && entryKey(entry.handle, entry.id);
      if (!k) return false;
      await area.set({ [k]: entry });
      return true;
    }

    async function remove(handle, ids) {
      const keys = (Array.isArray(ids) ? ids : [ids]).map((id) => entryKey(handle, id)).filter(Boolean);
      if (keys.length) await area.remove(keys);
      return keys;
    }

    return { list, save, remove };
  }

  const api = {
    PREFIX, MAX_ENTRIES, TTL_MS, REOPEN_MS, MAX_TOTAL_CHARS, MAX_VERSIONS,
    handleKey, entryKey, newId, cleanSource, normalizeEntry, isSavable, buildEntry, signature,
    sortEntries, overflow, findForSource, findReopen, describe, createStore,
  };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { xcosDrafts: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
