/*
 * 选题工作台（docs/ARCHITECTURE.md §7.25）：扩展自己的页面，在新标签页里研究选题；写稿仍在 X 页面上。
 * 研究逻辑全在 ../content/opportunity.js，画面在 ../content/opportunity-view.js；这里只做三件事：
 *  - 从本机存储读账号、战略与决策记录，存储有变化时跟着更新；收件箱与交接在浏览器内存（storage.session）里，
 *    那里也放着登录令牌，所以只在这个页面读这两个键，不写进会注入 X 页面的脚本；
 *  - 向开着的 X 页面要「已经读到的」正文与评论（只在本机页面之间传，不联网）；
 *  - 把画面放进页面，重绘时保留焦点、光标与滚动位置。
 * 打开页面、切账号、切标签都不联网，也不调用模型。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const pick = (name, path) => (isNode ? require(path) : root.XP && root.XP[name]);
  const OP = () => pick('opportunity', '../core/xcos-opportunity.js');
  const CJ = () => pick('contentJudge', '../core/content-judge.js');
  const DL = () => pick('decisionLog', '../core/decision-log.js');
  const XD = () => pick('xcosDraft', '../core/xcos-draft.js');

  const X_PAGES = ['https://x.com/*', 'https://twitter.com/*'];
  const ASK_MS = 1500; // 等一个 X 页面回答多久

  /* ---------- 纯函数 ---------- */

  /** 按本机记录算的行动限制，口径与 X 页面相同（creator-os.js 的 gateFor）；没有正文时只看处理记录 */
  function localGate(o) {
    const done = o.data ? DL().isHandled(o.data, o.id) : null;
    const out = { action: '', hardBlock: false, handled: done ? done.choice : '' };
    const s = o.source;
    if (!s) return out;
    const facts = { id: s.id, text: s.text, lang: s.lang, createdAt: s.publishedAt, authorHandle: s.author };
    const screen = CJ().localScreen(facts, o.strategy, { now: o.now, handled: null, engage: o.engage === true });
    const ev = o.data && o.strategy ? CJ().refreshEvaluation(DL().getEvaluation(o.data, CJ().cacheKeyFor(o.handle, o.strategy, s.id, screen.textHash, screen.engage)), { strategy: o.strategy, screen }) : null;
    return Object.assign(out, { action: ev ? ev.recommendedAction : '', hardBlock: Boolean(screen.hardBlock) });
  }

  /** 几个 X 页面各自的回答按帖子合并：评论取并集，行动限制取更严的 */
  function mergeAnswers(lists) {
    const byId = new Map();
    for (const x of lists.flat()) {
      if (!x || !x.id) continue;
      const old = byId.get(x.id);
      byId.set(x.id, old ? { id: x.id, source: old.source || x.source, replies: OP().mergeReplies(old.replies, x.replies || []), gate: OP().stricter(old.gate, x.gate) } : Object.assign({ replies: [] }, x));
    }
    return [...byId.values()];
  }

  /** 打开时看哪个账号：地址里指定的 → 上次在 X 上用的 → 本机有数据的第一个 */
  const pickHandle = (route, last, accounts) => (route && route.handle) || OP().hk(last) || accounts[0] || '';

  /** 后台回报的 AI 设置 → 「分析这组选题」要显示的状态 */
  function aiState(st) {
    const r = XD().aiReadiness(st);
    if (!r.ready) return r;
    if (r.mode === 'manual') return { ready: false, reason: '手动转交：复制提示词，贴到你自己的聊天工具', mode: 'manual' };
    const model = r.mode === 'chatgpt' ? (st.chatgpt && st.chatgpt.model) || '' : st.model || '';
    return { ready: true, reason: '', mode: r.mode, channel: `${r.mode === 'chatgpt' ? 'ChatGPT 订阅额度' : String(st.baseOrigin || 'API')}${model ? ` · ${model}` : ''}` };
  }

  /** 选题研究的一次分析：不带账号名称、战略与身份背景，提示词由 xcos-opportunity.js 组装并脱敏 */
  async function aiChat(ask, req) {
    const r = aiState(await ask({ type: 'xcos:ai-status' }));
    if (r.mode === 'manual') return { ok: false, code: 'manual_mode', error: '当前是手动转交模式，请用「复制提示词，自己去问」。' };
    if (!r.ready) return { ok: false, code: 'not_ready', error: r.reason };
    const res = await ask({ type: 'xcos:ai-chat', requestId: req.requestId, messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.user }], maxTokens: 2500 });
    return res && res.ok ? { ok: true, text: String(res.text || ''), model: String(res.model || '') } : { ok: false, code: (res && res.code) || 'error', error: XD().errorText(res) };
  }

  const api = { localGate, mergeAnswers, pickHandle, aiState, aiChat };
  if (isNode) { module.exports = api; return; }

  /* ---------- 页面 ---------- */

  const XP = root.XP;
  const { store: S, tz: TZ, safety, xcosStore: XS, prefilter: PF, opportunityView: OV } = XP;
  const store = XS.createStore(chrome.storage.local);
  const box = { top: document.getElementById('top'), side: document.getElementById('side'), main: document.getElementById('main'), toast: document.getElementById('toast') };
  const st = { handle: '', acct: null, strategy: null, data: null, settings: {}, accounts: [], ready: false };
  const ui = { opp: null, copilot: null };
  let ctl = null;

  const lang = () => { const s = st.settings.lang; return s === 'zh' || s === 'en' ? s : /^zh/i.test(navigator.language || 'zh') ? 'zh' : 'en'; };
  const L = (zh, en) => (lang() === 'en' ? en : zh);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function fmtAgo(ms, now) {
    if (!ms) return L('时间未知', 'time unknown');
    const s = Math.max(0, (now - ms) / 1000);
    if (s < 90) return L('刚刚', 'just now');
    const [n, zh, en] = s < 3600 ? [s / 60, '分钟', 'm'] : s < 86400 ? [s / 3600, '小时', 'h'] : [s / 86400, '天', 'd'];
    return L(`${Math.round(n)} ${zh}前`, `${Math.round(n)}${en} ago`);
  }
  const fmtCount = (n) => (n == null || !Number.isFinite(n) ? '—' : Math.abs(n) < 10000 ? Math.round(n).toLocaleString('en-US') : lang() === 'en' ? `${(n / 1000).toFixed(1)}K` : `${(n / 10000).toFixed(1)}万`);
  const helpers = () => ({ L, esc, fmtAgo, fmtCount, lang: lang(), now: Date.now() });

  const ask = (msg) => Promise.resolve(chrome.runtime.sendMessage(msg)).catch(() => null);

  /** 问每个开着的 X 页面：没有回应的（没登录、还没加载完）跳过 */
  async function askPages(handle, ids) {
    if (!ids.length) return [];
    const tabs = await chrome.tabs.query({ url: X_PAGES });
    const one = (t) => Promise.race([
      chrome.tabs.sendMessage(t.id, { type: 'xcos:opp-ask', handle, ids }).catch(() => []),
      new Promise((r) => setTimeout(r, ASK_MS, [])),
    ]);
    return mergeAnswers((await Promise.all(tabs.map(one))).map((x) => (Array.isArray(x) ? x : [])));
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) { return false; }
  }

  const creator = {
    blockedHandles: () => (st.strategy && st.strategy.blockedHandles) || [],
    handledPosts: () => (st.data && st.data.handled) || null,
    gateFor: (id, source) => localGate({ id: String(id), source, data: st.data, strategy: st.strategy, handle: st.handle, engage: Boolean(st.acct && PF.engageOn(st.acct)), now: Date.now() }),
  };

  XP.opportunityHost = {
    place: 'workbench',
    getHandle: () => st.handle,
    getAcct: () => st.acct,
    getUi: () => ui,
    render: () => render(),
    live: () => live(),
    lang,
    creator: (name, ...args) => (creator[name] ? creator[name](...args) : undefined),
    askPages,
    copy,
    loadInbox: async (handle) => { const k = OP().inboxKey(handle); return (await chrome.storage.session.get(k))[k] || null; },
    sendDraft: (m) => ask(Object.assign({ type: 'xcos:opp-handoff' }, m)),
    openSettings: () => { ask({ type: 'xcos:open-options', section: 'opportunity' }); }, // 直接到设置页的那张卡片
    aiStatus: async () => aiState(await ask({ type: 'xcos:ai-status' })),
    aiChat: (req) => aiChat(ask, req),
    aiAbort: (id) => { if (id) ask({ type: 'xcos:ai-abort', requestId: id }); },
    dayOf: (ms) => TZ.dayKey(ms, TZ.resolveTimezone(st.settings.timezone, { lang: lang() })),
    later: (fn, ms) => setTimeout(fn, ms),
  };

  /* ---------- 重绘：只换有变化的那一块 ---------- */

  const last = {};
  let composing = false; // 输入法选字途中不重绘
  let missed = false;
  let where = '';

  function blank() {
    const on = OP().flags(safety.getConfig()).on;
    const card = (title, text, btn) => `<div class="wb-guide"><h1>${title}</h1><p>${text}</p>${btn ? `<button type="button" class="mini-act solid" data-act="opp-settings">${btn}</button>` : ''}</div>`;
    const main = !st.ready ? '' : !on ? card(L('选题工作台还没有打开', 'The workbench is off'), L('在扩展设置的「选题工作台」里打开开关，这里就能用。', 'Turn it on under “Topic workbench” in the extension settings.'), L('打开设置', 'Open settings'))
      : card(L('还没有认出你的账号', 'No account yet'), L('先在浏览器里打开 x.com 并登录，再回到这里。', 'Open x.com and sign in, then come back.'));
    return { view: 'none', open: true, top: `<div class="wb-brand">${L('选题工作台', 'Topic workbench')}</div>`, side: '', main, toast: '' };
  }

  const focusable = (scope, key, attr) => (key ? [...scope.querySelectorAll(`[${attr}]`)].find((el) => el.getAttribute(attr) === key) : null);

  /** 换掉一块的内容，把焦点、光标、拉高过的输入框放回去 */
  function swap(name, html) {
    const el = box[name];
    if (last[name] === html) return;
    const on = el.contains(document.activeElement) ? document.activeElement : null;
    const keep = on && { key: on.getAttribute('data-opp-key'), field: on.getAttribute('data-opp-field'), from: on.selectionStart, to: on.selectionEnd };
    const tall = [...el.querySelectorAll('textarea[data-opp-field]')].filter((t) => t.style.height).map((t) => [t.dataset.oppField, t.style.height]);
    el.innerHTML = html;
    last[name] = html;
    for (const [field, height] of tall) { const t = focusable(el, field, 'data-opp-field'); if (t) t.style.height = height; }
    if (!keep) return;
    const next = focusable(el, keep.field, 'data-opp-field') || focusable(el, keep.key, 'data-opp-key');
    if (!next || next.disabled) return;
    next.focus({ preventScroll: true });
    if (keep.field && typeof keep.from === 'number' && next.setSelectionRange) next.setSelectionRange(keep.from, keep.to);
  }

  function render() {
    if (composing) { missed = true; return; }
    const v = st.ready && ctl ? ctl.pageView() : null;
    const p = v ? OV.board(Object.assign(v, { accounts: st.accounts }), helpers()) : blank();
    const o = v ? v.o : {};
    const now = [p.view, o.anchor, o.tab, o.importOpen, o.seq && o.seq.parentId].join('|');
    const held = document.activeElement && document.activeElement !== document.body;
    document.body.dataset.view = p.view;
    document.body.dataset.open = p.open ? '1' : '';
    for (const name of ['top', 'side', 'main', 'toast']) swap(name, p[name]);
    if (now !== where) { box.main.scrollTop = 0; where = now; }
    // 刚才的按钮没了（返回、移出、窄窗口里换了一边）：焦点放到这一页的第一个去处，键盘可以接着用
    const cur = document.activeElement;
    if (held && (!cur || cur === document.body || !cur.offsetParent)) {
      const next = [...document.querySelectorAll('.wb-toast button, .wb-step.on, .wb-back, .wb-row.on, .wb-row, .wb-tab.on')].find((el) => el.offsetParent);
      if (next) next.focus({ preventScroll: true });
    }
    box.side.setAttribute('aria-label', p.view === 'sequel' ? L('自己的帖子', 'Your posts') : L('选题列表', 'Topic list'));
    document.documentElement.lang = lang() === 'en' ? 'en' : 'zh-Hans';
    document.title = `${L('选题工作台', 'Topic workbench')}${st.handle ? ` · @${st.handle}` : ''}`;
  }

  /** 打字时只更新「还缺什么」与角度那一块，不动输入框 */
  function live() {
    const el = box.main.querySelector('[data-opp-live]');
    const v = el && ctl ? ctl.pageView() : null;
    if (v) el.innerHTML = OV.live(v, helpers());
  }

  let timer = 0;
  const renderSoon = () => { clearTimeout(timer); timer = setTimeout(render, 300); };

  /* ---------- 账号 ---------- */

  async function loadAccounts() {
    const area = chrome.storage.local;
    const keys = typeof area.getKeys === 'function' ? await area.getKeys() : Object.keys(await area.get(null));
    st.accounts = keys.filter((k) => k.startsWith('acct:') && OP().storageKey(k.slice(5))).map((k) => k.slice(5)).sort();
  }

  async function loadAccount(handle) {
    const [acct, strategy, data] = handle ? await Promise.all([S.load(handle), store.loadStrategy(handle), store.loadData(handle)]) : [null, null, null];
    Object.assign(st, { handle, acct, strategy, data });
    if (handle && !st.accounts.includes(handle)) st.accounts = st.accounts.concat(handle).sort();
  }

  const mayLeave = () => !ctl || !ctl.unsaved() || window.confirm(L('还有没保存的材料或记录，切换账号会丢掉。继续吗？', 'You have unsaved material or notes. Switching accounts discards them. Continue?'));

  async function switchTo(handle) {
    if (handle === st.handle) return true;
    if (!mayLeave()) return false;
    await loadAccount(handle);
    if (ctl) ctl.onHandle(handle);
    render();
    return true;
  }

  /** 地址里 # 后面的部分：从 X 页面点进来时带着要看的帖子或作者 */
  async function follow() {
    const route = OP().parseRoute(location.hash);
    if (route.handle && !(await switchTo(route.handle))) return;
    if (ctl) await ctl.onRoute(route);
  }

  /* ---------- 事件 ---------- */

  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-act]');
    if (!b || b.disabled) return;
    if (b.dataset.act === 'opp-settings') XP.opportunityHost.openSettings(); // 功能关着时也要能点
    else if (ctl) ctl.onAction(b.dataset.act, Object.assign({}, b.dataset));
  });
  const dirty = (el) => { for (const k of Object.keys(box)) if (box[k].contains(el)) last[k] = null; }; // 用户改过的输入框与上次画的不同了，下次一定重画
  document.addEventListener('input', (ev) => {
    if (!ev.target.dataset.oppField) return;
    dirty(ev.target);
    if (ctl) ctl.onInput(ev.target);
  });
  document.addEventListener('change', (ev) => {
    const el = ev.target;
    if (!el.dataset.oppDo) return;
    dirty(el);
    if (el.dataset.oppDo === 'wb-account') switchTo(el.value).then((ok) => { if (!ok) render(); });
    else if (ctl) ctl.onInput(el);
  });
  document.addEventListener('keydown', (ev) => { if (ctl) ctl.onKey(ev); });
  document.addEventListener('compositionstart', () => { composing = true; });
  document.addEventListener('compositionend', () => { composing = false; if (missed) { missed = false; renderSoon(); } });
  window.addEventListener('beforeunload', (ev) => { if (ctl && ctl.unsaved()) ev.preventDefault(); });
  window.addEventListener('hashchange', follow);

  let askedAt = 0;
  window.addEventListener('focus', () => { // 从 X 页面切回来：把刚读到的评论带过来（只问本机的页面）
    if (!ctl || Date.now() - askedAt < 3000) return;
    askedAt = Date.now();
    ctl.refresh();
  });

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (!st.ready) return;
    if (area === 'session' && ctl) {
      for (const k of Object.keys(changes)) if (k.startsWith(OP().INBOX_PREFIX)) ctl.onInbox(k, changes[k].newValue);
      const h = changes[OP().HANDOFF_KEY];
      if (h) ctl.onHandoff(h.newValue, h.oldValue);
    }
    if (area !== 'local') return;
    const keys = Object.keys(changes);
    if (changes.settings) st.settings = await S.loadSettings();
    if (keys.some((k) => k.startsWith('acct:') && (!changes[k].oldValue || !changes[k].newValue))) await loadAccounts();
    if (!st.handle && st.accounts.length) await loadAccount(st.accounts[0]);
    else if (changes[`acct:${st.handle}`]) st.acct = await S.load(st.handle);
    const [strategy, data] = [XS.STRATEGY_PREFIX + st.handle, XS.DATA_PREFIX + st.handle];
    if (changes[strategy]) st.strategy = await store.loadStrategy(st.handle);
    if (changes[data]) st.data = await store.loadData(st.handle);
    if (changes.settings || keys.some((k) => k.startsWith('acct:') || k === strategy || k === data)) renderSoon();
  });

  (async () => {
    await safety.load();
    st.settings = await S.loadSettings();
    await loadAccounts();
    await loadAccount(pickHandle(OP().parseRoute(location.hash), await S.loadLastHandle(), st.accounts));
    ctl = XP.opportunityUi.get();
    st.ready = true;
    render();
    await follow();
  })();
})(typeof globalThis !== 'undefined' ? globalThis : this);
