/*
 * X Creator OS 页内控制器（隔离世界内容脚本，在 main.js 之后加载）：
 * 1. 从 main.js 转来的 GraphQL 响应中提取推文事实（保留未知值），DOM 兜底；
 * 2. 在推文头部注入战略徽章（每条推文只注入一个，随 X 的 SPA 路由与 DOM 更新增量刷新）；
 * 3. 点击徽章打开详情面板（Shadow DOM），用户点击「分析价值」后才调用 AI（经扩展后台网关，Key 不进入本脚本）；
 * 4. 记录用户本人的选择与反馈；不触发任何 X 操作（不点赞、不关注、不转发、不回复、不发帖）。
 */
(function (root) {
  'use strict';

  const XP = root.XP || {};
  const TM = XP.textMatch;
  const ST = XP.strategy;
  const CJ = XP.contentJudge;
  const DL = XP.decisionLog;
  const XS = XP.xcosStore;
  const XV = XP.xcosView;
  const R = XP.radar;
  const C = XP.copilot;
  const SAFE = XP.safety;
  const XD = XP.xcosDraft;
  const XC = XP.xcosCoarse;
  const XVEL = XP.xcosVelocity;
  const XA = XP.xcosAuthor;
  const XM = XP.xcosMarkdown;
  const XRP = XP.xcosReplyParent;
  const PF = XP.prefilter;
  const RV = XP.replyReview;
  if (!TM || !ST || !CJ || !DL || !XS || !XV || !SAFE || typeof chrome === 'undefined' || !chrome.storage) return;

  const store = XS.createStore(chrome.storage.local);
  const FACTS_MAX = 1500;
  const DOM_FACTS_TTL = 8000;
  const EXCLUDED_PATH_RE = /^\/(i\/account_analytics|i\/jf\/|settings\/|messages|compose\/)/;
  const STYLE_ID = 'xcos-badge-style';

  const factsCache = new Map();
  // 观测区间流速：每条推文在本页从 X 接口读到的公开浏览数（只在内存，刷新页面后重新开始）
  const viewSamples = new Map();
  // 作者底细：页面收到的 X 接口响应里的用户资料（按账号名小写，只在内存）
  const authors = new Map();
  const AUTHORS_MAX = 3000;
  const domFactsCache = new Map();
  const textHashOwner = new Map();
  const uiState = new Map();
  const inflight = new Map();
  const targetsById = new Map();
  const TARGETS_MAX = 300;
  // 通知页「被回复的原帖」：推文卡片 → { node, key }
  const NOTIFICATIONS_RE = /^\/notifications(\/|$)/;
  const replyParentRows = new Map();

  let handle = '';
  let strategy = null;
  let data = null;
  let loadSeq = 0;
  let aiStatus = null;
  let aiStatusAt = 0;
  let panel = null;

  /* ---------- 基础 ---------- */

  function enabled() {
    return !!(SAFE.isLoaded() && SAFE.getConfig().enabled);
  }

  function host() {
    return (root.XP && root.XP.xcosHost) || null;
  }

  const sameHandle = (h) => !!handle && String(h || '').toLowerCase() === handle.toLowerCase();

  function requestScan() {
    const h = host();
    if (h && typeof h.requestScan === 'function') h.requestScan();
  }

  /**
   * 扩展被重新加载或更新后，已打开页面里的这份脚本与扩展断开（chrome.runtime.id 变为 undefined），
   * 之后任何扩展 API 调用都会抛出「Extension context invalidated」。此时停止工作，只提示刷新页面。
   */
  function extensionAlive() {
    try {
      return !!(typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id);
    } catch (e) {
      return false;
    }
  }

  const STALE_ERROR = '扩展刚刚更新或重新加载，本页面里的旧版本已与扩展断开，请刷新本页面后继续使用。已保存的战略、评估与决策记录不受影响。';
  const staleResult = () => ({ ok: false, code: 'context_invalidated', error: STALE_ERROR });

  function sendMessage(msg) {
    if (!extensionAlive()) return Promise.resolve(staleResult());
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          const err = chrome.runtime.lastError;
          if (err && (/context invalidated/i.test(err.message || '') || !extensionAlive())) resolve(staleResult());
          else resolve(err ? { ok: false, code: 'runtime', error: err.message || '扩展通信失败' } : (res || { ok: false, error: '无响应' }));
        });
      } catch (e) {
        resolve(/context invalidated/i.test((e && e.message) || '') || !extensionAlive()
          ? staleResult()
          : { ok: false, code: 'runtime', error: (e && e.message) || '扩展通信失败（可能需要刷新页面）' });
      }
    });
  }

  function isDarkTheme() {
    try {
      const bg = getComputedStyle(document.body).backgroundColor || '';
      const m = bg.match(/(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
      if (!m) return false;
      const lum = (0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])) / 255;
      return lum < 0.5;
    } catch (e) {
      return false;
    }
  }

  function ensureStyle() {
    if (!document.getElementById(STYLE_ID)) {
      const st = document.createElement('style');
      st.id = STYLE_ID;
      st.textContent = XV.BADGE_CSS;
      (document.head || document.documentElement).appendChild(st);
    }
    const theme = isDarkTheme() ? 'dark' : 'light';
    if (document.documentElement.dataset.xcosTheme !== theme) document.documentElement.dataset.xcosTheme = theme;
  }

  function removeAllBadges() {
    document.querySelectorAll('[data-xcos-badge]').forEach((el) => el.remove());
    clearReplyParents();
  }

  /* ---------- 通知页：被回复的原帖 ---------- */

  function clearReplyParents() {
    for (const row of replyParentRows.values()) row.node.remove();
    replyParentRows.clear();
  }

  /** 回复正文（没有正文时是图片、视频、链接卡片或操作栏）所在的那一块：在它前面插入原帖 */
  function replyParentAnchor(target) {
    const card = target.tweetContainer;
    if (!card || !target.headerRow || !card.contains(target.headerRow)) return null;
    const sel = '[data-testid="tweetText"], [data-testid="tweetPhoto"], [data-testid="videoPlayer"], [data-testid="card.wrapper"], [role="group"]';
    for (const el of card.querySelectorAll(sel)) {
      if (target.headerRow.contains(el) || el.contains(target.headerRow) || el.closest('[data-xcos-reply-parent]')) continue;
      if (C && typeof C.isInsideQuotedCard === 'function' && C.isInsideQuotedCard(el, card)) continue;
      let block = el;
      while (block.parentElement && block.parentElement !== card && !block.parentElement.contains(target.headerRow)) block = block.parentElement;
      return block.parentElement ? block : null;
    }
    return null;
  }

  function ownPostFor(id) {
    const h = host();
    try {
      return h && typeof h.getOwnPost === 'function' ? h.getOwnPost(id) : null;
    } catch (e) {
      return null;
    }
  }

  /** 热点「智能初筛」在时间线上的分数（main.js）；没有打开、不在主页或这条不评分时为 null */
  function markFor(id) {
    const h = host();
    try {
      return h && typeof h.getFeedMark === 'function' ? h.getFeedMark(id) : null;
    } catch (e) {
      return null;
    }
  }

  function renderReplyParentNode(parent, dark) {
    const node = document.createElement('div');
    node.setAttribute('data-xcos-reply-parent', parent.id);
    node.dataset.theme = dark ? 'dark' : 'light';
    const shadow = node.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `<style>${XV.REPLY_PARENT_CSS}</style>${XV.renderReplyParent(parent)}`;
    // 点击原帖链接只打开链接，不触发 X 整行跳到这条回复（链接的默认动作保留）
    for (const type of ['click', 'auxclick', 'pointerdown', 'mousedown', 'mouseup', 'keydown']) {
      shadow.addEventListener(type, (ev) => ev.stopPropagation());
    }
    return node;
  }

  /** 只在通知页：回复上方显示被回复的原帖（只用本页已收到的推文与本机已同步的本账号帖子，找不到就不显示） */
  function decorateReplyParents(targets, now) {
    if (!XRP || !NOTIFICATIONS_RE.test(location.pathname)) {
      if (replyParentRows.size) clearReplyParents();
      return;
    }
    const dark = isDarkTheme();
    const keep = new Set();
    const lookup = { facts: (id) => factsCache.get(id) || null, ownPost: ownPostFor };
    for (const target of targets || []) {
      if (!target || target.isQuoted || !target.linkInfo || !target.tweetContainer) continue;
      const card = target.tweetContainer;
      if (keep.has(card)) continue;
      const facts = factsForTarget(target, now);
      const parent = facts ? XRP.parentFor(facts, lookup, { selfHandle: handle }) : null;
      const anchor = parent ? replyParentAnchor(target) : null;
      if (!anchor) continue;
      keep.add(card);
      const key = `${facts.id}|${XRP.parentKey(parent, dark)}`;
      const row = replyParentRows.get(card);
      if (row && row.key === key && row.node.isConnected && row.node.nextSibling === anchor) continue;
      if (row) row.node.remove();
      const node = renderReplyParentNode(parent, dark);
      anchor.parentNode.insertBefore(node, anchor);
      replyParentRows.set(card, { node, key });
    }
    for (const [card, row] of replyParentRows) {
      if (!keep.has(card) || !card.isConnected) {
        row.node.remove();
        replyParentRows.delete(card);
      }
    }
  }

  /* ---------- 账号与数据 ---------- */

  /** 读取账号战略与数据；resetUi=true 时清空页内状态（切换账号或战略变化时） */
  async function loadAccount(h, resetUi) {
    const seq = ++loadSeq;
    const [s, d] = await Promise.all([store.loadStrategy(h), store.loadData(h)]);
    if (seq !== loadSeq || h !== handle) return;
    strategy = s;
    data = d;
    if (resetUi) {
      for (const [id, st] of uiState) {
        if (st.status !== 'loading') uiState.delete(id);
      }
    }
    requestScan();
    refreshRadar();
    if (panel && panel.tweetId) renderPanel();
  }

  function setHandle(h) {
    const next = ST.cleanHandle(h);
    if (!next || next === handle) return;
    handle = next;
    strategy = null;
    data = null;
    uiState.clear();
    closePanel();
    removeAllBadges();
    loadAccount(handle, true).catch(() => {});
  }

  /* ---------- 推文事实 ---------- */

  function rememberFacts(f) {
    if (!f || !f.id) return;
    const prev = factsCache.get(f.id);
    if (prev) factsCache.delete(f.id);
    let merged = f;
    if (prev) {
      merged = Object.assign({}, prev);
      for (const k of Object.keys(f)) {
        if (f[k] !== null && f[k] !== undefined && f[k] !== '') merged[k] = f[k];
      }
      if (prev.views != null && f.views != null) merged.views = Math.max(prev.views, f.views);
      merged.isPromoted = !!(prev.isPromoted || f.isPromoted);
    }
    factsCache.set(f.id, merged);
    while (factsCache.size > FACTS_MAX) factsCache.delete(factsCache.keys().next().value);
    const compactLen = TM.foldText(merged.text || '').replace(/\s+/g, '').length;
    if (compactLen >= 24 && !merged.isRetweet) {
      const hsh = TM.hashText(merged.text);
      if (!textHashOwner.has(hsh)) textHashOwner.set(hsh, merged.id);
      if (textHashOwner.size > FACTS_MAX * 2) textHashOwner.delete(textHashOwner.keys().next().value);
    }
  }

  function rememberViewSample(f) {
    if (!XVEL || !f || !f.id || f.views == null) return;
    const prev = viewSamples.get(f.id);
    const next = XVEL.addSample(prev, f.views, f.observedAt);
    if (next === prev) return;
    viewSamples.delete(f.id);
    viewSamples.set(f.id, next);
    while (viewSamples.size > FACTS_MAX) viewSamples.delete(viewSamples.keys().next().value);
  }

  function intervalFor(facts) {
    if (!XVEL || !facts || !facts.id) return null;
    return XVEL.intervalVelocity(viewSamples.get(facts.id), { createdAt: facts.createdAt });
  }

  function rememberAuthors(json, now) {
    if (!XA || !json) return [];
    let list = [];
    try { list = XA.extractAuthors(json, now); } catch (e) { return []; }
    for (const a of list) {
      const merged = XA.mergeAuthor(authors.get(a.key), a);
      authors.delete(a.key);
      authors.set(a.key, merged);
    }
    while (authors.size > AUTHORS_MAX) authors.delete(authors.keys().next().value);
    return list;
  }

  function authorFor(facts) {
    if (!facts || !facts.authorHandle) return null;
    return authors.get(String(facts.authorHandle).toLowerCase()) || null;
  }

  function ingestJson(json) {
    const authorList = rememberAuthors(json, Date.now());
    if (!R || typeof R.extractTimelineFacts !== 'function' || !json) return;
    const list = R.extractTimelineFacts(json, Date.now());
    for (const f of list) {
      rememberFacts(f);
      rememberViewSample(f);
    }
    // 打开着的面板这条推文有了新读数或作者资料：刷新
    if (panel && panel.tweetId) {
      const pf = panel.lastFacts;
      const authorKey = pf && pf.authorHandle ? String(pf.authorHandle).toLowerCase() : '';
      if (list.some((f) => f.id === panel.tweetId) || (authorKey && authorList.some((a) => a.key === authorKey))) renderPanel();
    }
    if (list.length && enabled()) requestScan();
  }

  function domFacts(target, now) {
    const id = target.linkInfo.id;
    const cached = domFactsCache.get(id);
    if (cached && now - cached.at < DOM_FACTS_TTL) return cached.facts;
    const ex = C && typeof C.extractTweetFromContainer === 'function' ? C.extractTweetFromContainer(target, null) : null;
    if (!ex) return null;
    const dom = R && typeof R.extractDomTweetMetrics === 'function' ? R.extractDomTweetMetrics(target, now) : null;
    let createdAt = dom ? dom.createdAt : null;
    if (!createdAt && target.timeEl && target.timeEl.getAttribute) {
      const ms = Date.parse(target.timeEl.getAttribute('datetime') || '');
      createdAt = Number.isFinite(ms) && ms > 0 ? ms : null;
    }
    const facts = {
      id,
      url: ex.url || `https://x.com/i/web/status/${id}`,
      authorHandle: ex.authorHandle || '',
      authorName: ex.authorName || ex.authorHandle || '',
      authorUserId: '',
      authorVerified: null,
      authorFollowers: null,
      text: ex.text || '',
      lang: null,
      createdAt: createdAt || null,
      views: dom ? dom.views : null,
      likes: dom ? dom.likes : null,
      replies: dom ? dom.replies : null,
      retweets: dom ? dom.retweets : null,
      quotes: null,
      bookmarks: dom ? dom.bookmarks : null,
      contentKind: ex.isReply ? 'reply' : 'post',
      isReply: !!ex.isReply,
      isQuote: null,
      isRetweet: false,
      isArticle: false,
      isPromoted: false,
      inReplyToHandle: ex.replyToHandles && ex.replyToHandles[0] ? ex.replyToHandles[0] : null,
      quotedText: null,
      hasImage: false,
      hasVideo: false,
      hasLink: false,
      source: 'dom',
      observedAt: now,
    };
    domFactsCache.set(id, { at: now, facts });
    if (domFactsCache.size > 400) domFactsCache.delete(domFactsCache.keys().next().value);
    return facts;
  }

  function factsForTarget(target, now) {
    const id = target && target.linkInfo && String(target.linkInfo.id || '');
    if (!id) return null;
    const f = factsCache.get(id);
    if (f && f.text) return f;
    const d = domFacts(target, now);
    if (f && d) return Object.assign({}, d, f, { text: f.text || d.text });
    return f || d;
  }

  function viralFor(facts, now) {
    if (!R || typeof R.buildVelocityInsight !== 'function' || !facts || !facts.views || !facts.createdAt) return null;
    try {
      const ins = R.buildVelocityInsight({
        views: facts.views,
        likes: facts.likes || 0,
        retweets: facts.retweets || 0,
        replies: facts.replies || 0,
        bookmarks: facts.bookmarks || 0,
        createdAt: facts.createdAt,
      }, now, 'zh');
      return ins && Number.isFinite(ins.score) ? { score: ins.score, velocityLabel: ins.velocityLabel || '' } : null;
    } catch (e) {
      return null;
    }
  }

  /* ---------- 参与筛选（docs/ARCHITECTURE.md §7.17） ---------- */

  /** 当前账号打开了「参与筛选」时返回它在 main.js 里的数据；没打开、还没读到或正在切换账号时为 null，一切照旧 */
  function engageAcct() {
    const h = host();
    try {
      return (h && typeof h.getEngageAccount === 'function' && h.getEngageAccount(handle)) || null;
    } catch (e) {
      return null;
    }
  }

  let twins = { handled: null, at: 0, posts: [], seen: new Map() };

  /** 与处理过的哪一条是同一篇稿：只用本机已有的候选与本页收到的资料，说不准的不算 */
  function handledTwinFor(facts, acct, hash) {
    if (!acct || !data || !PF) return null;
    const at = (acct.radar && acct.radar.updatedAt) || 0;
    if (twins.handled !== data.handled || twins.at !== at) {
      twins = { handled: data.handled, at, posts: PF.handledPosts(acct, data.handled, (id) => factsCache.get(id)), seen: new Map() };
    }
    if (!twins.posts.length) return null;
    const key = `${facts.id}|${hash}`;
    if (!twins.seen.has(key)) {
      const t = R.radarTweets(acct).find((x) => String(x.id) === facts.id) || PF.comparable(facts);
      twins.seen.set(key, t ? PF.twinOf(twins.posts, facts.id, PF.docOf(t)) : null);
    }
    return twins.seen.get(key);
  }

  /** 回复这条会由哪一级模型审核（reply-review.js）：只用本页已收到的粉丝数。没打开「参与筛选」时为 null */
  function reviewFor(facts) {
    if (!RV || !facts || !engageAcct()) return null;
    const withFans = (f) => {
      const a = f.authorFollowers == null ? authorFor(f) : null;
      return { authorHandle: f.authorHandle, authorFollowers: a ? a.followers : f.authorFollowers, isReply: f.isReply };
    };
    const top = facts.isReply && facts.conversationId ? factsCache.get(facts.conversationId) : null;
    return RV.reviewOf(withFans(facts), top ? withFans(top) : null, handle);
  }

  /** 处理状态或数据变了：「热点」的已处理列表跟着更新 */
  function refreshRadar() {
    const h = host();
    if (engageAcct() && typeof h.refreshPanel === 'function') h.refreshPanel();
  }

  /* ---------- 评估状态 ---------- */

  /** beforeChoice：当作还没处理过，记录选择时用来取用户当时看到的建议 */
  function screenFor(facts, now, beforeChoice) {
    const handled = data && !beforeChoice ? DL.isHandled(data, facts.id) : null;
    const hsh = TM.hashText(facts.text || '');
    const owner = textHashOwner.get(hsh);
    const acct = engageAcct();
    return CJ.localScreen(facts, strategy, {
      now,
      handled,
      duplicateOf: owner && owner !== facts.id ? owner : null,
      engage: Boolean(acct),
      handledTwin: handledTwinFor(facts, acct, hsh),
    });
  }

  function evaluationFor(facts, screen) {
    if (!data || !strategy) return null;
    const key = CJ.cacheKeyFor(handle, strategy, facts.id, screen.textHash, screen.engage);
    return CJ.refreshEvaluation(DL.getEvaluation(data, key), { strategy, screen });
  }

  /** 打开「参与筛选」之前的评估：没有按新的要求检查过，只提示重新评估，不当作现在的建议 */
  function outdatedFor(facts, screen) {
    if (!screen.engage || !data || !strategy) return null;
    return DL.getEvaluation(data, CJ.cacheKeyFor(handle, strategy, facts.id, screen.textHash));
  }

  function stateFor(tweetId) {
    let s = uiState.get(tweetId);
    if (!s) {
      s = { status: 'idle', error: null, gainNotes: {}, showDetails: false, feedbackOpen: false, feedbackTags: [], notice: '', noticeErr: false, relay: null, relayText: '', relayError: null, relaySubmitting: false };
      uiState.set(tweetId, s);
    }
    return s;
  }

  /* ---------- 徽章 ---------- */

  function findOwnBadge(target) {
    const parent = target.insertParent;
    if (parent && parent.children) {
      for (const ch of parent.children) {
        if (ch.hasAttribute && ch.hasAttribute('data-xcos-badge')) return ch;
      }
    }
    if (target.headerRow && target.headerRow.querySelectorAll) {
      for (const b of target.headerRow.querySelectorAll('[data-xcos-badge]')) {
        if (!(C && typeof C.isInsideQuotedCard === 'function' && C.isInsideQuotedCard(b, target.tweetContainer))) return b;
      }
    }
    return null;
  }

  function placeBadge(target, badge) {
    const parent = target.insertParent;
    let vel = null;
    let write = null; // 「帮我写稿」，或排在它前面的 ✓ / ✕（feed-marks.js）
    for (const ch of parent.children) {
      if (ch.getAttribute('data-xguru-vel-badge') === '1') vel = ch;
      else if (!write && (ch.hasAttribute('data-xguru-write-btn') || ch.hasAttribute('data-xcos-mark'))) write = ch;
    }
    const ref = vel ? vel.nextSibling : (write || target.insertBefore || null);
    if (badge.parentNode === parent && (badge.nextSibling === ref || badge === ref)) return;
    if (ref && ref.parentNode !== parent) parent.appendChild(badge);
    else parent.insertBefore(badge, ref);
  }

  function decorate(targets) {
    if (!extensionAlive()) return; // 已与扩展断开：保留已有徽章（点开后提示刷新），不再读写扩展存储
    if (!enabled() || !handle) {
      removeAllBadges();
      return;
    }
    if (EXCLUDED_PATH_RE.test(location.pathname)) return;
    ensureStyle();
    const now = Date.now();
    const selfKey = handle.toLowerCase();
    for (const target of targets || []) {
      if (!target || target.isQuoted || !target.insertParent || !target.linkInfo) continue;
      const existing = findOwnBadge(target);
      const facts = factsForTarget(target, now);
      if (!facts || String(facts.authorHandle || target.linkInfo.authorHandle || '').toLowerCase() === selfKey) {
        if (existing) existing.remove();
        continue;
      }
      const s = stateFor(facts.id);
      const mark = markFor(facts.id);
      let model;
      if (!strategy) {
        model = XV.badgeModel({ configured: false, mark, review: reviewFor(facts) });
      } else {
        const screen = screenFor(facts, now);
        const ev = evaluationFor(facts, screen);
        model = XV.badgeModel({
          configured: true,
          screen,
          evaluation: ev,
          status: s.status,
          mark,
          handled: data ? DL.isHandled(data, facts.id) : null,
          outdated: !ev && !!outdatedFor(facts, screen),
          review: reviewFor(facts),
        });
      }
      let badge = existing;
      if (!badge) {
        badge = document.createElement('button');
        badge.type = 'button';
        badge.setAttribute('data-xcos-badge', '1');
        badge.addEventListener('click', onBadgeClick, true);
      }
      badge.dataset.xcosTweet = facts.id;
      placeBadge(target, badge);
      const cls = `xcos-badge ${model.cls}${model.isLocal ? ' is-local' : ''}`;
      if (badge.className !== cls) badge.className = cls;
      if (badge.dataset.xcosKey !== model.key) {
        badge.dataset.xcosKey = model.key;
        badge.innerHTML = XV.renderBadgeInner(model);
        badge.title = model.title;
        badge.setAttribute('aria-label', model.segments.join('，'));
      }
      if (targetsById.has(facts.id)) targetsById.delete(facts.id);
      targetsById.set(facts.id, target);
      while (targetsById.size > TARGETS_MAX) targetsById.delete(targetsById.keys().next().value);
    }
    decorateReplyParents(targets, now);
    if (panel && panel.tweetId && panel.anchor && !panel.anchor.isConnected) {
      const replacement = document.querySelector(`[data-xcos-badge][data-xcos-tweet="${CSS.escape(panel.tweetId)}"]`);
      if (replacement) panel.anchor = replacement;
    }
  }

  function onBadgeClick(ev) {
    ev.preventDefault();
    ev.stopPropagation();
    const badge = ev.currentTarget;
    const id = badge && badge.dataset.xcosTweet;
    if (!id) return;
    if (panel && panel.tweetId === id && panel.host.isConnected) {
      closePanel();
      return;
    }
    openPanel(id, badge);
  }

  /* ---------- 详情面板 ---------- */

  function ensurePanel() {
    if (panel && panel.host.isConnected) return panel;
    const hostEl = document.createElement('div');
    hostEl.setAttribute('data-xcos-panel-host', '1');
    const shadow = hostEl.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = XV.PANEL_CSS;
    const box = document.createElement('div');
    box.className = 'panel';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'X Creator OS 战略价值');
    shadow.appendChild(style);
    shadow.appendChild(box);
    document.body.appendChild(hostEl);
    box.addEventListener('click', onPanelClick);
    box.addEventListener('change', onPanelChange);
    box.addEventListener('input', onPanelInput);
    panel = { host: hostEl, shadow, box, tweetId: '', anchor: null };
    return panel;
  }

  function closePanel() {
    if (panel && panel.host && panel.host.isConnected) panel.host.remove();
    if (panel) {
      panel.tweetId = '';
      panel.anchor = null;
      panel.markdown = null;
      releaseMarkdownLink();
    }
  }

  function positionPanel() {
    if (!panel || !panel.box) return;
    const box = panel.box;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = Math.min(400, vw - 16);
    const a = panel.anchor && panel.anchor.isConnected ? panel.anchor.getBoundingClientRect() : null;
    if (!a) return;
    const left = Math.min(vw - w - 8, Math.max(8, a.right - w));
    let top = a.bottom + 6;
    const maxH = Math.min(vh * 0.72, 680);
    if (top + Math.min(maxH, 320) > vh) top = Math.max(8, a.top - 6 - Math.min(maxH, box.offsetHeight || maxH));
    box.style.left = `${Math.round(left)}px`;
    box.style.top = `${Math.round(top)}px`;
  }

  async function refreshAiStatus(force) {
    if (!force && aiStatus && Date.now() - aiStatusAt < 20000) return aiStatus;
    const res = await sendMessage({ type: 'xcos:ai-status' });
    aiStatus = res;
    aiStatusAt = Date.now();
    return res;
  }

  function aiReadiness(st) {
    if (st && st.code === 'context_invalidated') return { ready: false, reason: st.error, stale: true };
    if (!st || !st.ok) return { ready: false, reason: `无法读取 AI 设置：${(st && st.error) || '未知错误'}` };
    if (!st.aiEnabled) return { ready: false, reason: 'AI 辅助功能已关闭。可在设置页「AI 模型」开启，选择用自己的 API 或手动转交到 ChatGPT。' };
    if (st.mode === 'manual') return { ready: true, reason: '', mode: 'manual' };
    if (st.mode === 'chatgpt') {
      const g = st.chatgpt || {};
      const plan = { usageUrl: g.usageUrl || '' };
      if (!g.available) return { ready: false, reason: 'ChatGPT 账号模式不可用，请在设置页改用 API 或手动转交。', mode: 'chatgpt' };
      if (!g.signedIn) return { ready: false, reason: '尚未用 ChatGPT 账号登录（关闭浏览器或重新加载扩展后需要重新登录；设置页可打开「记住登录」）。请在设置页「AI 模型」点击「Continue with ChatGPT」。', mode: 'chatgpt' };
      if (!g.planUsage) return { ready: false, reason: '登录时没有授权使用 ChatGPT 订阅额度，请在设置页重新登录并同意授权。', mode: 'chatgpt' };
      if (g.planBlocked) return { ready: false, reason: '当前 ChatGPT 账号不能在本应用使用订阅额度。可在设置页改用 API 或手动转交。', mode: 'chatgpt' };
      if (!g.model) return { ready: false, reason: '尚未选择 ChatGPT 模型，请在设置页「AI 模型」选择。', mode: 'chatgpt' };
      if (!g.permissionGranted) return { ready: false, reason: '尚未授权访问 OpenAI 登录与 API 域名，请在设置页重新点击「Continue with ChatGPT」。', mode: 'chatgpt' };
      return Object.assign({ ready: true, reason: '', mode: 'chatgpt' }, plan);
    }
    if (!st.configured) return { ready: false, reason: '尚未配置 AI 模型（Base URL 与模型名）。' };
    if (!st.permissionGranted) return { ready: false, reason: '尚未授权访问你配置的 API 域名，请在设置页「AI 模型」点击「保存并授权」。' };
    const local = /\/\/(localhost|127\.0\.0\.1)(:|$)/.test(String(st.baseOrigin || ''));
    if (!st.hasKey && !local) return { ready: false, reason: '尚未保存 API Key。' };
    return { ready: true, reason: '', mode: 'api' };
  }

  function currentFactsFor(tweetId) {
    const target = targetsById.get(tweetId);
    const now = Date.now();
    if (target && target.insertParent && target.insertParent.isConnected) return factsForTarget(target, now);
    return factsCache.get(tweetId) || null;
  }

  function renderPanel() {
    if (!panel || !panel.tweetId) return;
    const tweetId = panel.tweetId;
    const facts = currentFactsFor(tweetId) || panel.lastFacts;
    if (!facts) {
      closePanel();
      return;
    }
    panel.lastFacts = facts;
    const s = stateFor(tweetId);
    const now = Date.now();
    const screen = strategy ? screenFor(facts, now) : CJ.localScreen(facts, null, { now });
    const ev = strategy ? evaluationFor(facts, screen) : null;
    const viral = viralFor(facts, now);
    const interval = intervalFor(facts);
    let sentFields = [];
    if (strategy && !ev) {
      try { sentFields = CJ.buildEvaluationMessages(facts, strategy, screen, { now }).sentFields; } catch (e) { sentFields = []; }
    }
    const stage = strategy ? ST.stageById(strategy.stage) : null;
    const preset = ST.presetForHandle(handle);
    const scrollTop = panel.box.scrollTop;
    // 重绘会替换整个面板；正在粘贴回复时保留输入框的焦点与光标
    const active = panel.shadow && panel.shadow.activeElement;
    const role = active && active.dataset ? active.dataset.role : '';
    const keepFocus = role === 'relay-reply' || role === 'gain-note' ? [active.selectionStart, active.selectionEnd, role === 'gain-note' ? `[data-role="gain-note"][data-idx="${Number(active.dataset.idx)}"]` : '[data-role="relay-reply"]'] : null;
    panel.box.dataset.theme = isDarkTheme() ? 'dark' : 'light';
    panel.box.innerHTML = XV.renderPanel({
      stale: !extensionAlive(),
      configured: !!strategy,
      handle,
      presetAvailable: !strategy && !!preset,
      strategy: strategy ? { accountHandle: strategy.accountHandle, accountName: strategy.accountName, stageLabel: `${stage.code}. ${stage.label}`, version: strategy.version } : null,
      facts,
      screen,
      evaluation: ev,
      outdated: strategy && !ev ? outdatedFor(facts, screen) : null,
      status: s.status,
      error: s.error,
      ai: aiReadiness(aiStatus),
      sentFields,
      viral,
      mark: markFor(tweetId),
      review: reviewFor(facts),
      interval,
      author: authorFor(facts),
      selfHandle: handle,
      markdownLink: strategy && extensionAlive() ? markdownLinkFor(tweetId) : null,
      handled: data ? DL.isHandled(data, tweetId) : null,
      showDetails: s.showDetails,
      feedbackOpen: s.feedbackOpen,
      feedbackTags: s.feedbackTags,
      notice: s.notice,
      noticeErr: s.noticeErr,
      relay: s.relay,
      relayText: s.relayText,
      relayError: s.relayError,
      research: research() ? { gainNotes: s.gainNotes } : null,
    });
    panel.box.scrollTop = scrollTop;
    if (keepFocus) {
      const ta = panel.box.querySelector(keepFocus[2]);
      if (ta) {
        ta.focus();
        try { ta.setSelectionRange(keepFocus[0], keepFocus[1]); } catch (e) { /* 忽略 */ }
      }
    }
    positionPanel();
  }

  function openPanel(tweetId, anchor) {
    ensurePanel();
    panel.tweetId = tweetId;
    panel.anchor = anchor;
    panel.lastFacts = null;
    const s = stateFor(tweetId);
    s.notice = '';
    renderPanel();
    refreshAiStatus(false).then(() => {
      if (panel && panel.tweetId === tweetId) renderPanel();
    });
  }

  function setNotice(tweetId, text, isErr) {
    const s = stateFor(tweetId);
    s.notice = text;
    s.noticeErr = !!isErr;
  }

  /* ---------- 分析 ---------- */

  function makeRequestId() {
    return `xcos_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  async function analyze(tweetId, force) {
    const facts = currentFactsFor(tweetId) || (panel && panel.lastFacts);
    if (!facts || !strategy || !data) return;
    const h = handle;
    const st = strategy;
    const now = Date.now();
    const screen = screenFor(facts, now);
    const key = CJ.cacheKeyFor(h, st, facts.id, screen.textHash, screen.engage);
    if (!force && DL.getEvaluation(data, key)) {
      renderPanel();
      return;
    }
    if (inflight.has(key)) return;
    const s = stateFor(tweetId);
    const ready = aiReadiness(await refreshAiStatus(true));
    if (!ready.ready) {
      s.status = 'error';
      s.error = { code: ready.stale ? 'context_invalidated' : 'not_ready', message: ready.reason, details: [] };
      renderPanel();
      return;
    }
    const requestId = makeRequestId();
    s.status = 'loading';
    s.error = null;
    s.requestId = requestId;
    s.notice = '';
    renderPanel();
    requestScan();

    const job = (async () => {
      const { messages } = CJ.buildEvaluationMessages(facts, st, screen, { now });
      const res = await sendMessage({ type: 'xcos:ai-chat', requestId, messages, maxTokens: 1800 });
      if (!res || !res.ok) {
        return { ok: false, error: { code: (res && res.code) || 'error', message: (res && res.error) || 'AI 请求失败', details: [], manageUsageUrl: (res && res.manageUsageUrl) || '' } };
      }
      const parsed = CJ.parseAiOutput(res.text);
      if (!parsed.ok) {
        if (res.finishReason === 'length') {
          return { ok: false, error: { code: 'truncated', message: 'AI 输出被截断（finish_reason=length），未采用该结果', details: ['推理型模型可能把输出额度用在了内部推理上；可换用非推理型模型，或稍后重试'].concat(parsed.errors.slice(0, 3)) } };
        }
        return { ok: false, error: { code: 'invalid_output', message: 'AI 输出未通过结构校验，未采用该结果', details: parsed.errors.slice(0, 6) } };
      }
      const final = CJ.finalizeEvaluation(parsed.value, { facts, strategy: st, screen, now: Date.now(), model: res.model, warnings: parsed.warnings, handle: h, channel: res.channel === 'chatgpt' ? 'chatgpt' : 'api' });
      await store.updateData(h, (d) => DL.putEvaluation(d, final));
      return { ok: true, final };
    })();
    inflight.set(key, job);
    let out;
    try {
      out = await job;
    } catch (e) {
      out = { ok: false, error: { code: 'error', message: (e && e.message) || '评估失败', details: [] } };
    } finally {
      inflight.delete(key);
    }
    if (h !== handle) return;
    if (out.ok) {
      data = await store.loadData(h);
      s.status = 'done';
      s.error = null;
    } else {
      s.status = out.error.code === 'aborted' ? 'idle' : 'error';
      s.error = out.error.code === 'aborted' ? null : out.error;
    }
    s.requestId = '';
    requestScan();
    if (panel && panel.tweetId === tweetId) renderPanel();
  }

  /* ---------- 写稿、爆款拆解与评论区巡检（上游面板经 main.js 注册的 'xcos' 引擎调用；只在用户点击生成、拆解或巡检时触发） ---------- */

  async function aiGenerate(prompt, opts) {
    if (!extensionAlive()) return staleResult();
    if (!enabled()) return { ok: false, code: 'disabled', error: 'X Creator OS 已关闭，写稿、拆解、巡检、风格卡与爆款公式解读无法使用它的 AI 设置。可在扩展设置页打开总开关，或在 XGuru 设置里改用「自定义 API」。' };
    const kind = XD.normalizeKind(opts && opts.xcosKind);
    const ready = aiReadiness(await refreshAiStatus(true));
    if (!ready.ready) return { ok: false, code: ready.stale ? 'context_invalidated' : 'not_ready', error: ready.reason };
    if (ready.mode === 'manual') return { ok: false, code: 'manual_mode', error: XD.sendScopeText({ id: 'xcos', mode: 'manual', aiEnabled: true }, kind) };
    /* opts.xcosExpertise：「专业视角」（写稿、续写的开关；评论区巡检按每条评论自动标注，可为 'mixed'）；false 时不发送身份背景、赛道与目标受众 */
    const ex = opts && opts.xcosExpertise;
    const messages = XD.buildMessages(prompt, { handle, strategy, kind, expertise: ex === false || ex === 'mixed' ? ex : undefined });
    const res = await sendMessage({ type: 'xcos:ai-chat', requestId: makeRequestId(), messages, json: false, maxTokens: XD.maxTokensFor(kind) });
    if (!res || !res.ok) return { ok: false, code: (res && res.code) || 'error', error: XD.errorText(res) };
    const text = String(res.text || '');
    if (!text.trim()) return { ok: false, code: 'empty', error: res.finishReason === 'length' ? 'AI 输出被截断，没有得到结果：推理型模型可能把输出额度用在了内部推理上，可调低推理强度或换用非推理型模型' : 'AI 没有返回内容，请重试' };
    return { ok: true, text, model: res.model || '', channel: res.channel === 'chatgpt' ? 'chatgpt' : 'api' };
  }

  /**
   * 粗鄙流（docs/COARSE_SATIRE_SPEC.md）：只经 X Creator OS 的 AI 设置生成，用户在写稿面板点击后才调用。
   * req 见 xcos-coarse.js normalizeRequest；返回 { ok, result, model, channel } 或 { ok: false, code, error }。结果只是草稿，不触发任何 X 操作。
   */
  async function coarseGenerate(req) {
    if (!extensionAlive()) return staleResult();
    if (!XC) return { ok: false, code: 'unavailable', error: '粗鄙流模块未加载，请刷新页面后重试' };
    if (!enabled()) return { ok: false, code: 'disabled', error: 'X Creator OS 已关闭，粗鄙流无法生成。可在扩展设置页打开总开关后刷新页面。' };
    const task = req && req.task === 'reply' ? 'reply' : 'original';
    const bad = XC.requestError(req);
    if (bad) return { ok: false, code: 'bad_request', error: bad };
    const ready = aiReadiness(await refreshAiStatus(true));
    if (!ready.ready) return { ok: false, code: ready.stale ? 'context_invalidated' : 'not_ready', error: ready.reason };
    if (ready.mode === 'manual') return { ok: false, code: 'manual_mode', error: XC.sendScopeText({ id: 'xcos', mode: 'manual', aiEnabled: true }, task) };
    // 粗鄙流不带入账号的个人特征（规范 V3.2）：不传账号名称与账号战略
    const messages = XC.buildMessages(req);
    const res = await sendMessage({ type: 'xcos:ai-chat', requestId: makeRequestId(), messages, maxTokens: XC.MAX_TOKENS });
    if (!res || !res.ok) return { ok: false, code: (res && res.code) || 'error', error: XD.errorText(res) };
    const text = String(res.text || '');
    if (!text.trim()) return { ok: false, code: 'empty', error: res.finishReason === 'length' ? 'AI 输出被截断，没有得到结果：推理型模型可能把输出额度用在了内部推理上，可调低推理强度或换用非推理型模型' : 'AI 没有返回内容，请重试' };
    const parsed = XC.parseResult(text, req);
    if (!parsed.ok) {
      return { ok: false, code: 'invalid_result', error: res.finishReason === 'length' ? `${parsed.error}（输出被截断：可调低推理强度，或改用「最佳单稿」）` : parsed.error };
    }
    const model = String(res.model || '');
    return { ok: true, result: Object.assign(parsed.result, { model }), model, channel: res.channel === 'chatgpt' ? 'chatgpt' : 'api' };
  }

  /* ---------- 选题机会（opportunity.js，docs/ARCHITECTURE.md §7.25）：没打开时入口不出现 ---------- */

  function research() {
    const h = host();
    const x = h && h.research;
    return x && typeof x.on === 'function' && x.on() ? x : null;
  }

  /** 从评估面板进入选题机会：只把这条的公开事实交过去，不写反馈、不标成已处理 */
  function toResearch(tweetId, opts, ok) {
    const x = research();
    const facts = currentFactsFor(tweetId) || (panel && panel.lastFacts);
    if (!x || !facts) return;
    Promise.resolve(x.open(facts, opts || {})).then((done) => {
      if (done && opts && (opts.section || opts.angle)) {
        closePanel();
        return;
      }
      setNotice(tweetId, done ? ok : '没有读到这条帖子的内容，没有加入研究', !done);
      if (panel && panel.tweetId === tweetId) renderPanel();
    }, () => {});
  }

  function angleToResearch(tweetId, idx) {
    const facts = currentFactsFor(tweetId) || (panel && panel.lastFacts);
    const ev = facts && strategy ? evaluationFor(facts, screenFor(facts, Date.now())) : null;
    const angle = ev && ev.originalAngles[idx];
    if (angle) toResearch(tweetId, { angle, note: String(stateFor(tweetId).gainNotes[idx] || '') });
  }

  /** 这条帖子现在的行动限制：本地规则、已处理的选择与仍然有效的评估；不触发新的评估 */
  function gateFor(tweetId) {
    const id = String(tweetId || '');
    if (!enabled()) return { action: '', hardBlock: false, handled: '' };
    const done = data ? DL.isHandled(data, id) : null;
    const out = { action: '', hardBlock: false, handled: done ? done.choice : '' };
    const facts = currentFactsFor(id);
    if (!facts) return out;
    const now = Date.now();
    const screen = strategy ? screenFor(facts, now, true) : CJ.localScreen(facts, null, { now });
    const ev = strategy ? evaluationFor(facts, screen) : null;
    return Object.assign(out, { action: ev ? ev.recommendedAction : '', hardBlock: Boolean(screen.hardBlock) });
  }

  /** 本页已经收到的、回复这条帖子的内容（只读内存，不请求）。直接回复与同一会话里的都算，父级照实带上 */
  function knownReplies(tweetId) {
    const id = String(tweetId || '');
    const top = factsCache.get(id);
    const author = top ? String(top.authorHandle || '').toLowerCase() : '';
    const out = [];
    for (const f of factsCache.values()) {
      if (f.id === id || f.isPromoted || !f.text || !(f.inReplyToStatusId === id || f.conversationId === id)) continue;
      out.push({ id: f.id, author: f.authorHandle || '', text: f.text, parentId: f.inReplyToStatusId || null, isAuthor: Boolean(author) && String(f.authorHandle || '').toLowerCase() === author, createdAt: f.createdAt || null });
    }
    return out;
  }

  /** 选题研究的一次分析：不带账号名称、战略与身份背景，提示词由 xcos-opportunity.js 组装并脱敏 */
  async function researchChat(req) {
    if (!extensionAlive()) return staleResult();
    if (!enabled() || !research()) return { ok: false, code: 'disabled', error: '「选题机会」已关闭' };
    const ready = aiReadiness(await refreshAiStatus(true));
    if (!ready.ready) return { ok: false, code: 'not_ready', error: ready.reason };
    if (ready.mode === 'manual') return { ok: false, code: 'manual_mode', error: '当前是手动转交模式，请用「复制提示词，自己去问」。' };
    const res = await sendMessage({ type: 'xcos:ai-chat', requestId: req.requestId, messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.user }], maxTokens: 2500 });
    if (!res || !res.ok) return { ok: false, code: (res && res.code) || 'error', error: XD.errorText(res) };
    return { ok: true, text: String(res.text || ''), model: String(res.model || '') };
  }

  async function researchStatus() {
    const st = await refreshAiStatus(true);
    const r = aiReadiness(st);
    if (!r.ready) return r;
    if (r.mode === 'manual') return { ready: false, reason: '手动转交：复制提示词，贴到你自己的聊天工具', mode: 'manual' };
    const model = r.mode === 'chatgpt' ? (st.chatgpt && st.chatgpt.model) || '' : st.model || '';
    return { ready: true, reason: '', mode: r.mode, channel: `${r.mode === 'chatgpt' ? 'ChatGPT 订阅额度' : String(st.baseOrigin || 'API')}${model ? ` · ${model}` : ''}` };
  }

  function draftFromAngle(tweetId, idx) {
    const facts = currentFactsFor(tweetId) || (panel && panel.lastFacts);
    const ev2 = facts && strategy ? evaluationFor(facts, screenFor(facts, Date.now())) : null;
    const a = ev2 && ev2.originalAngles[idx];
    if (!a) return;
    const h = host();
    const src = XD.sourceFromFacts(facts);
    if (!src || !h || typeof h.openDraft !== 'function') {
      setNotice(tweetId, '写稿面板未就绪，请刷新页面后重试；也可以先复制角度', true);
      renderPanel();
      return;
    }
    const o = Object.assign(XD.draftOptionsForAngle(a), { target: targetsById.get(tweetId) || null });
    if (h.openDraft(src, o)) {
      closePanel();
    } else {
      setNotice(tweetId, '没能打开写稿面板，请刷新页面后重试；也可以先复制角度', true);
      renderPanel();
    }
  }

  function cancel(tweetId) {
    const s = stateFor(tweetId);
    if (s.requestId) sendMessage({ type: 'xcos:ai-abort', requestId: s.requestId });
  }

  /* ---------- 手动转交：复制提示词 → 用户自己粘贴到 ChatGPT → 粘贴回复 ---------- */

  /** 同步执行到复制为止（剪贴板写入需要点击带来的用户激活）；扩展本身不发任何请求 */
  function startRelay(tweetId) {
    const facts = currentFactsFor(tweetId) || (panel && panel.lastFacts);
    if (!facts || !strategy || !data) return;
    const s = stateFor(tweetId);
    const ready = aiReadiness(aiStatus);
    if (!ready.ready || ready.mode !== 'manual') {
      setNotice(tweetId, ready.reason || '当前不是手动转交模式', true);
      renderPanel();
      return;
    }
    const now = Date.now();
    const screen = screenFor(facts, now);
    const id = CJ.makeRelayId();
    const { messages } = CJ.buildEvaluationMessages(facts, strategy, screen, { now });
    s.relay = {
      id,
      prompt: CJ.buildRelayPrompt(messages, id),
      createdAt: now,
      copied: false,
      facts: Object.assign({}, facts),
      screen,
      handle,
      strategyId: strategy.id,
      strategyVersion: strategy.version,
    };
    s.relayText = '';
    s.relayError = null;
    s.notice = '';
    copyRelay(tweetId);
    renderPanel();
  }

  function copyRelay(tweetId) {
    const s = stateFor(tweetId);
    const r = s.relay;
    if (!r) return;
    copyText(r.prompt).then((ok) => {
      if (s.relay !== r) return;
      r.copied = ok;
      if (panel && panel.tweetId === tweetId) renderPanel();
    });
  }

  function cancelRelay(tweetId) {
    const s = stateFor(tweetId);
    s.relay = null;
    s.relayText = '';
    s.relayError = null;
    renderPanel();
  }

  /** 粘贴回来的回复按不可信数据处理：核对编号 → 与 API 模式相同的严格校验 → 本地计算总分与规则约束 */
  async function submitRelay(tweetId) {
    const s = stateFor(tweetId);
    const r = s.relay;
    if (!r || s.relaySubmitting) return;
    const ta = panel && panel.box.querySelector('[data-role="relay-reply"]');
    if (ta) s.relayText = String(ta.value || '').slice(0, CJ.RELAY_REPLY_MAX);
    const h = handle;
    const st = strategy;
    if (!st || !data || r.handle !== h || r.strategyId !== st.id || r.strategyVersion !== st.version) {
      s.relayError = { message: '复制提示词之后，当前账号或账号战略已经变化', details: ['请点「取消转交」，再重新复制提示词'] };
      renderPanel();
      return;
    }
    const parsed = CJ.parseRelayReply(s.relayText, r.id);
    if (!parsed.ok) {
      s.relayError = parsed.value
        ? { message: '结构校验未通过', details: parsed.errors.slice(0, 6) }
        : { message: parsed.errors[0] || '无法读取回复', details: parsed.errors.slice(1, 4) };
      renderPanel();
      return;
    }
    s.relaySubmitting = true;
    try {
      const final = CJ.finalizeEvaluation(parsed.value, {
        facts: r.facts,
        strategy: st,
        screen: r.screen,
        now: Date.now(),
        model: (aiStatus && aiStatus.relayModelLabel) || '',
        warnings: parsed.warnings,
        handle: h,
        channel: 'manual',
      });
      await store.updateData(h, (d) => DL.putEvaluation(d, final));
      if (h !== handle) return;
      data = await store.loadData(h);
      s.relay = null;
      s.relayText = '';
      s.relayError = null;
      s.status = 'done';
      s.error = null;
      setNotice(tweetId, '已采用这次回复（已通过校验，总分由本地计算）');
    } catch (e) {
      s.relayError = { message: (e && e.message) || '保存失败', details: [] };
    } finally {
      s.relaySubmitting = false;
    }
    requestScan();
    if (panel && panel.tweetId === tweetId) renderPanel();
  }

  /* ---------- 决策与反馈 ---------- */

  async function record(tweetId, input) {
    const facts = currentFactsFor(tweetId) || (panel && panel.lastFacts);
    if (!facts || !handle) return;
    const h = handle;
    const screen = strategy ? screenFor(facts, Date.now(), true) : null;
    const ev = screen ? evaluationFor(facts, screen) : null;
    let result = null;
    data = await store.updateData(h, (d) => {
      result = DL.addDecision(d, Object.assign({
        tweetId: facts.id,
        tweetUrl: facts.url,
        authorHandle: facts.authorHandle,
        accountId: h,
        evaluation: ev,
        strategyId: strategy ? strategy.id : null,
        strategyVersion: strategy ? strategy.version : null,
        evalSource: ev ? 'ai' : 'local',
        localLevel: screen ? screen.level : null,
      }, input), Date.now());
    });
    if (h !== handle) return;
    const s = stateFor(tweetId);
    if (result && result.ok) {
      if (input.kind === 'feedback') {
        s.feedbackOpen = false;
        s.feedbackTags = [];
        setNotice(tweetId, input.verdict === 'accurate' ? '已记录：判断准确' : '已记录误判反馈，谢谢');
      } else {
        setNotice(tweetId, `已记录你的选择：${CJ.ACTION_LABELS[input.choice] || input.choice}`);
      }
    } else {
      setNotice(tweetId, (result && result.error) || '记录失败', true);
    }
    requestScan();
    refreshRadar();
    renderPanel();
  }

  async function unhandle(tweetId) {
    if (!handle) return;
    const h = handle;
    const next = await store.updateData(h, (d) => DL.clearHandled(d, tweetId));
    if (h !== handle) return;
    data = next;
    setNotice(tweetId, '已撤销「已处理」标记（历史记录仍保留）');
    requestScan();
    refreshRadar();
    renderPanel();
  }

  async function importPreset() {
    const preset = ST.presetForHandle(handle);
    if (!preset || strategy) return;
    const res = ST.strategyFromPreset(preset.id, handle);
    if (!res.ok) return;
    const saved = await store.saveStrategy(res.value);
    if (saved.ok) {
      strategy = saved.value;
      uiState.clear();
      requestScan();
      renderPanel();
    }
  }

  function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(text).then(() => true, () => fallbackCopy(text));
    }
    return Promise.resolve(fallbackCopy(text));
  }

  function fallbackCopy(text) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) {
      return false;
    }
  }

  /* ---------- 保存为素材（Markdown） ---------- */

  /** 当前推文的 Markdown：正文来自已捕获的事实；X 文章的正文从推文卡片里的文章阅读视图读取（只读 DOM，不发请求） */
  function markdownFor(tweetId) {
    const facts = currentFactsFor(tweetId) || (panel && panel.lastFacts);
    if (!facts || !XM) return null;
    const target = targetsById.get(tweetId);
    const card = target && target.tweetContainer && target.tweetContainer.isConnected ? target.tweetContainer : null;
    let article = null;
    try {
      article = card ? XM.readArticle(card) : null;
    } catch (e) {
      article = null;
    }
    const out = XM.postMarkdown(facts, { article, now: Date.now() });
    out.folded = !!(facts.source === 'dom' && card && card.querySelector('[data-testid="tweet-text-show-more-link"]'));
    return out;
  }

  function markdownNotice(out, done) {
    const extra = out.articleBody === false ? '这是 X 文章，但页面上没有读到全文，只导出了标题与摘要；在文章页打开全文后再导出。'
      : out.folded ? '正文在页面上被折叠，没有捕获到全文，导出的是页面显示的部分。' : '';
    return `${done}${extra ? ` ${extra}` : ''}`;
  }

  /**
   * 「导出 .md」是面板里的真实下载链接（<a download>）：每次重绘时生成本机的 Blob 地址，由用户自己点击下载，
   * 不模拟点击、不需要下载权限。旧地址在 30 秒后释放，避免正在开始的下载读不到文件。
   */
  function markdownLinkFor(tweetId) {
    let out = null;
    try {
      out = markdownFor(tweetId);
    } catch (e) {
      out = null;
    }
    releaseMarkdownLink();
    panel.markdown = out;
    if (!out) return null;
    panel.mdUrl = URL.createObjectURL(new Blob([out.markdown], { type: 'text/markdown;charset=utf-8' }));
    return { href: panel.mdUrl, filename: out.filename };
  }

  function releaseMarkdownLink() {
    if (!panel || !panel.mdUrl) return;
    const old = panel.mdUrl;
    panel.mdUrl = '';
    setTimeout(() => URL.revokeObjectURL(old), 30000);
  }

  function copyMarkdown(tweetId) {
    let out = null;
    try {
      out = markdownFor(tweetId);
    } catch (e) {
      out = null;
    }
    if (!out) {
      setNotice(tweetId, '没有可导出的内容', true);
      renderPanel();
      return;
    }
    copyText(out.markdown).then((ok) => {
      setNotice(tweetId, ok ? markdownNotice(out, '已复制 Markdown 到剪贴板。') : '复制失败，可以改用「导出 .md」', !ok);
      renderPanel();
    });
  }

  function onPanelChange(ev) {
    const t = ev.target;
    if (!panel || !t || !t.dataset || !t.dataset.tag) return;
    const s = stateFor(panel.tweetId);
    const set = new Set(s.feedbackTags);
    if (t.checked) set.add(t.dataset.tag);
    else set.delete(t.dataset.tag);
    s.feedbackTags = [...set];
  }

  function onPanelInput(ev) {
    const t = ev.target;
    if (panel && t && t.dataset && t.dataset.role === 'gain-note') {
      stateFor(panel.tweetId).gainNotes[Number(t.dataset.idx)] = String(t.value || '').slice(0, 300);
      return;
    }
    if (!panel || !t || !t.dataset || t.dataset.role !== 'relay-reply') return;
    stateFor(panel.tweetId).relayText = String(t.value || '').slice(0, CJ.RELAY_REPLY_MAX);
  }

  function onPanelClick(ev) {
    const btn = ev.target && ev.target.closest ? ev.target.closest('[data-act]') : null;
    if (!btn || !panel) return;
    const act = btn.dataset.act;
    // 「导出 .md」是真实的下载链接，保留浏览器的默认动作（下载），其余按钮都拦下默认动作
    if (act !== 'md-download') ev.preventDefault();
    ev.stopPropagation();
    const id = panel.tweetId;
    const s = stateFor(id);
    if (act === 'reload-page') {
      location.reload();
      return;
    }
    if (act !== 'close' && !extensionAlive()) {
      renderPanel();
      return;
    }
    if (act === 'close') closePanel();
    else if (act === 'analyze') analyze(id, false);
    else if (act === 'reanalyze') analyze(id, true);
    else if (act === 'cancel') cancel(id);
    else if (act === 'relay-start') startRelay(id);
    else if (act === 'relay-copy') copyRelay(id);
    else if (act === 'relay-submit') submitRelay(id);
    else if (act === 'relay-cancel') cancelRelay(id);
    else if (act === 'open-options') sendMessage({ type: 'xcos:open-options' });
    else if (act === 'import-preset') importPreset();
    else if (act === 'toggle-details') { s.showDetails = !s.showDetails; renderPanel(); }
    else if (act === 'choose') record(id, { kind: 'choice', choice: btn.dataset.choice });
    else if (act === 'feedback-accurate') record(id, { kind: 'feedback', verdict: 'accurate' });
    else if (act === 'feedback-open') { s.feedbackOpen = true; s.feedbackTags = []; renderPanel(); }
    else if (act === 'feedback-cancel') { s.feedbackOpen = false; renderPanel(); }
    else if (act === 'feedback-submit') {
      const noteEl = panel.box.querySelector('[data-role="note"]');
      record(id, { kind: 'feedback', verdict: 'misjudged', tags: s.feedbackTags.slice(), note: noteEl ? noteEl.value : '' });
    } else if (act === 'unhandle') unhandle(id);
    else if (act === 'draft-angle') draftFromAngle(id, Number(btn.dataset.idx));
    else if (act === 'opp-angle') angleToResearch(id, Number(btn.dataset.idx));
    else if (act === 'opp-claims') toResearch(id, { section: 'claims' });
    else if (act === 'opp-ask') toResearch(id, { section: 'questions' });
    else if (act === 'opp-add') toResearch(id, {}, '已加入研究，可在侧边栏「热点 › 选题机会」里整理');
    else if (act === 'opp-rule') { const x = research(); if (x) { closePanel(); x.rule({}); } }
    else if (act === 'md-copy') copyMarkdown(id);
    else if (act === 'md-download') {
      const out = panel.markdown;
      setNotice(id, out ? markdownNotice(out, `已生成 ${out.filename}（浏览器会按下载设置保存）。`) : '没有可导出的内容', !out);
      // 等浏览器开始下载后再重绘（重绘会换掉这个链接）
      setTimeout(() => { if (panel && panel.tweetId === id) renderPanel(); }, 0);
    }
    else if (act === 'copy-angle') {
      const facts = currentFactsFor(id) || panel.lastFacts;
      const ev2 = facts && strategy ? evaluationFor(facts, screenFor(facts, Date.now())) : null;
      const a = ev2 && ev2.originalAngles[Number(btn.dataset.idx)];
      if (!a) return;
      copyText(`${a.title}\n${a.infoGain}`).then((ok) => {
        setNotice(id, ok ? '已复制到剪贴板（只复制，不会填入或发布）' : '复制失败，请手动选择文字复制', !ok);
        renderPanel();
      });
    }
  }

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && panel && panel.tweetId) closePanel();
  }, true);

  document.addEventListener('pointerdown', (ev) => {
    if (!panel || !panel.tweetId) return;
    const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
    if (path.includes(panel.host)) return;
    if (ev.target && ev.target.closest && ev.target.closest('[data-xcos-badge]')) return;
    closePanel();
  }, true);

  let scrollRaf = 0;
  window.addEventListener('scroll', () => {
    if (!panel || !panel.tweetId || scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      positionPanel();
    });
  }, { passive: true });

  function onRouteChange() {
    closePanel();
    if (!NOTIFICATIONS_RE.test(location.pathname)) clearReplyParents();
  }

  function wantsTargets() {
    return extensionAlive() && enabled() && !!handle && !EXCLUDED_PATH_RE.test(location.pathname);
  }

  /* ---------- 设置变化 ---------- */

  SAFE.onChange(() => {
    if (!enabled()) {
      closePanel();
      removeAllBadges();
    } else {
      requestScan();
    }
    aiStatusAt = 0;
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !handle) return;
    const k = handle.toLowerCase();
    if (changes[XS.STRATEGY_PREFIX + k] || changes[XS.DATA_PREFIX + k]) {
      loadAccount(handle, !!changes[XS.STRATEGY_PREFIX + k]).catch(() => {});
    }
    if (changes[XS.AI_KEY] || changes[XS.USAGE_KEY]) aiStatusAt = 0;
  });

  const api = {
    setHandle,
    ingestJson,
    decorate,
    wantsTargets,
    onRouteChange,
    aiGenerate,
    coarseGenerate,
    openOptions: () => sendMessage({ type: 'xcos:open-options' }),
    /* 账号战略里的黑名单作者：热点「智能初筛」沿用 */
    blockedHandles: () => (enabled() && strategy && strategy.blockedHandles) || [],
    /* 「参与筛选」：该账号处理过的帖子 { <推文 ID>: { choice, at } }；关闭、还没读到或不是当前账号时为 null */
    handledPosts: (h) => (enabled() && data && sameHandle(h) ? data.handled : null),
    /* 热点里撤销「已处理」；h 是按钮所属的账号 */
    unhandle: (id, h) => (enabled() && sameHandle(h) ? unhandle(id) : null),
    /* 首屏同分时的先后：这条推文现成的、仍然有效的评估建议；没有时为空，不触发评估 */
    adviceFor: (t) => {
      if (!enabled() || !strategy || !data || !DL.latestEvaluationForTweet(data, t.id)) return '';
      const facts = factsCache.get(String(t.id)) || t;
      const screen = screenFor(facts, Date.now());
      const ev = screen.engage ? evaluationFor(facts, screen) : null;
      return ev ? ev.recommendedAction : '';
    },
    /* 选题机会（opportunity.js）：只读本页内存里已有的东西；researchChat 只在用户点「发送并分析」时调用 */
    viewSamples: (id) => (enabled() ? viewSamples.get(String(id)) || [] : []),
    factsFor: (id) => (enabled() ? factsCache.get(String(id)) || null : null),
    knownReplies: (id) => (enabled() ? knownReplies(id) : []),
    gateFor,
    targetFor: (id) => {
      const t = targetsById.get(String(id));
      return t && t.tweetContainer && t.tweetContainer.isConnected ? t : null;
    },
    researchStatus,
    researchChat,
    researchAbort: (id) => { if (id) sendMessage({ type: 'xcos:ai-abort', requestId: id }); },
    /* 写作输出语言的兜底：没有原推时用当前账号战略的主要语言；X Creator OS 关闭或未配置战略时为空 */
    writingLanguage: () => (enabled() && strategy && strategy.primaryLanguage) || '',
    /* 「专业视角」的默认值，与推文旁的初筛相同（xcos-draft.js expertiseDefault）：src 为写稿面板的原推（自由写作为空）、
       续写的原帖，或评论区巡检的原帖加评论；o.topic 为选题由创作者自己填（从爆款拆解进入写稿）。
       X Creator OS 关闭或未配置战略时为 null：没有可带入的专业视角，不显示开关、不标注 */
    expertiseDefault: (src, o) => {
      if (!enabled() || !strategy) return null;
      if (o && o.topic) return XD.expertiseDefault(null, false, { topic: true });
      if (!src) return XD.expertiseDefault(null, false);
      const id = src.id ? String(src.id) : '';
      const facts = (id && currentFactsFor(id)) || { id, text: XD.originalText(src), quotedText: String(src.quotedText || '') };
      return XD.expertiseDefault(CJ.localScreen(facts, strategy, { now: Date.now() }), true);
    },
  };
  root.XP = Object.assign(root.XP || {}, { creatorOs: api });

  const h0 = host();
  if (h0 && typeof h0.getHandle === 'function' && h0.getHandle()) setHandle(h0.getHandle());
})(typeof globalThis !== 'undefined' ? globalThis : this);
