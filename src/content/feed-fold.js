/*
 * 热点「智能初筛」· 时间线折叠：把主页上低分、重复与点过 ✕ 的帖子收成一行，点一下展开（docs/ARCHITECTURE.md §7.16）。
 *
 * 只改显示：不删除、不移动帖子，也不改 X 的响应。X 的时间线是虚拟列表，会记住每条帖子的高度，所以：
 * 1. 只折屏幕下方还没看到的，或刚出现不到 1 秒的；正在看的与上方的不动（亲手点 ✕ 的除外）；
 * 2. 定下来就不再变，滚回来时在绘制前折好（refold），高度与 X 记住的一致；
 * 3. 连续折叠到 5 条后，下一条低分的留着：整屏都折掉时 X 会以为快到底了，不停加载新帖。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const PF = () => (isNode ? require('../core/prefilter.js') : root.XP.prefilter);
  const FM = () => (isNode ? require('./feed-marks.js') : root.XP.feedMarks);
  const V = () => (isNode ? require('./view.js') : root.XP.view);

  const FRESH_MS = 1000;
  const MAX_RUN = 5;
  const MAX_IDS = 2000;
  const CARD = 'article, [role="article"], [data-testid="cellInnerDiv"]';
  const FOR_YOU = 0;
  const FOLLOWING = 1;
  const STYLE_ID = 'xcos-fold-style';
  const CSS = `
    [data-xcos-fold] > :not(.xcos-fold) { display: none !important; }
    .xcos-fold {
      display: flex; align-items: center; gap: 8px; width: 100%; min-width: 0; box-sizing: border-box; padding: 8px 0; border: 0;
      background: transparent; color: #536471; cursor: pointer; text-align: left;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 13px; line-height: 18px; white-space: nowrap;
    }
    .xcos-fold-why { flex: none; font-weight: 600; }
    .xcos-fold-txt { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; opacity: .8; }
    .xcos-fold-open { flex: none; font-weight: 600; color: #1d9bf0; }
    .xcos-fold:hover .xcos-fold-open { text-decoration: underline; }
    .xcos-fold:focus-visible { outline: 2px solid #1d9bf0; outline-offset: -2px; border-radius: 6px; }
    html[data-xguru-theme="dark"] .xcos-fold { color: #8b98a5; }
  `;

  /* ---------- 折不折 ---------- */

  // 键是「分页:推文 ID」：同一条帖子在 For you 折了，在 Following 仍另外判断
  let state = new Map(); // → { why: '' | 'skip' | 'same' | 'low', like, own, kept }；own 是自己点了 ✕ 折的，kept 为 -1 是点过 ✕ 又展开的
  let first = new Map(); // → 第一次见到的时间
  let docs = new Map(); // → { doc, handle, tab }，比重复用
  let run = 0;
  let epoch = '';

  function reset() {
    state = new Map();
    first = new Map();
    docs = new Map();
    run = 0;
  }

  function trim(map) {
    for (const k of map.keys()) {
      if (map.size <= MAX_IDS) return;
      map.delete(k);
    }
  }

  /** 与同一分页里先出现的哪一条是同一篇稿；短文（早安、表情）相同很常见，不算 */
  function sameAs(key, tab, doc) {
    if (!doc.hash) return '';
    for (const [k, d] of docs) {
      if (k !== key && d.tab === tab && PF().relate(d.doc, doc) === 'same') return d.handle;
    }
    return '';
  }

  /**
   * 定下一条帖子折不折，返回 state 里的记录。定过的只因反馈而变，不随分数变。
   * seen 是 feed-marks 记下的资料，mark 是它的初筛分，canFold() 看位置与出现多久。
   */
  function decide(id, tab, seen, mark, votes, now, canFold) {
    const key = `${tab}:${id}`;
    const prev = state.get(key);
    const put = (s) => {
      if (!prev) run = s.why ? run + 1 : 0;
      state.set(key, s);
      trim(state);
      return s;
    };
    const { vote } = mark;
    if (seen.thread) return prev && !prev.why ? prev : put({ why: '' }); // 与下面的回复连在一起，折了会断掉上下文
    if (prev) {
      if (vote < 0) return prev.why || prev.kept === -1 ? prev : canFold() ? put({ why: 'skip', own: true }) : prev;
      if (prev.kept === -1) prev.kept = 0; // 撤销过 ✕，再点一次要能折
      return prev.why && (vote > 0 || prev.own) ? put({ why: '' }) : prev;
    }
    const doc = PF().docOf(seen.t);
    const like = sameAs(key, tab, doc);
    docs.set(key, { doc, handle: seen.t.authorHandle, tab });
    trim(docs);
    const skip = vote < 0 || PF().isRejected(doc, votes);
    // 低分只在确定是 For you 时折：认不出分页就不折，免得漏看关注的人
    const isLow = tab === FOR_YOU && seen.forYou && mark.foldTier === 'D'
      && mark.parts.relevance !== null // 没有兴趣可参考时，分数低不代表不对口
      && mark.parts.author !== PF().CONFIG.author.listed && run < MAX_RUN;
    const why = vote > 0 ? '' : skip ? 'skip' : like ? 'same' : isLow ? 'low' : '';
    return put(why && canFold() ? { why, like, own: vote < 0 } : { why: '' });
  }

  /* ---------- 页面 ---------- */

  /** 主页当前是第几个分页：0 For you、1 Following、更后面是固定的列表；认不出时为 -1 */
  function tabOf() {
    const list = document.querySelector('[data-testid="primaryColumn"] [role="tablist"], main [role="tablist"]');
    return list ? [...list.querySelectorAll('[role="tab"]')].findIndex((t) => t.getAttribute('aria-selected') === 'true') : -1;
  }

  const barOf = (card) => [...card.children].find((el) => el.classList.contains('xcos-fold'));

  function unfold(card) {
    const bar = barOf(card);
    if (bar) bar.remove();
    delete card.dataset.xcosFold;
  }

  function fold(card, key, html) {
    if (card.dataset.xcosFold !== key) card.dataset.xcosFold = key;
    let bar = barOf(card);
    if (!bar) {
      bar = document.createElement('button');
      bar.type = 'button';
      bar.className = 'xcos-fold';
      bar.setAttribute('aria-expanded', 'false');
      // 只展开，不打开帖子
      bar.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const s = state.get(card.dataset.xcosFold);
        if (s) state.set(card.dataset.xcosFold, { why: '', kept: s.own ? -1 : 0 });
        unfold(card);
      });
      card.append(bar);
    }
    if (bar.xcosHtml !== html) {
      bar.xcosHtml = html;
      bar.innerHTML = html;
    }
  }

  function restore() {
    if (epoch) reset();
    epoch = '';
    document.querySelectorAll('[data-xcos-fold]').forEach(unfold);
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  /** opts：{ acct, handle, now, blocked, handled }。只在主页调用；改了设置或换了账号就从头判断 */
  function apply(targets, opts) {
    ensureStyle();
    const { acct, now } = opts;
    const next = JSON.stringify([opts.handle, PF().readPrefs(acct)]);
    if (epoch !== next) restore();
    epoch = next;
    const tab = tabOf();
    const votes = (acct.radarFeedback && acct.radarFeedback.votes) || {};
    for (const target of targets) {
      const card = target.tweetContainer;
      if (!card || !target.linkInfo || target.isQuoted) continue;
      const id = String(target.linkInfo.id);
      const key = `${tab}:${id}`;
      const seen = FM().seen(id);
      const mark = seen && tab <= FOLLOWING ? FM().markOf(id, acct, now, opts.blocked, '', opts.handled) : null;
      if (!first.has(key)) first.set(key, now);
      trim(first);
      // 资料已被淘汰的旧帖：照原来定的
      const s = !mark ? state.get(key) : decide(id, tab, seen, mark, votes, now, () => {
        const box = card.getBoundingClientRect();
        return box.top >= window.innerHeight || (box.bottom > 0 && now - first.get(key) < FRESH_MS);
      });
      if (s && s.why) {
        if (mark) s.html = V().renderFoldBar(mark, s);
        fold(card, key, s.html);
      } else if (card.dataset.xcosFold) unfold(card);
    }
  }

  /** 亲手点了 ✕：这一条在屏幕上也马上折 */
  function touch(id, now) {
    first.set(`${tabOf()}:${id}`, now);
  }

  /** X 滚动时会拆掉再重建帖子：折过的在绘制前就折好。由 MutationObserver 直接调用 */
  function refold(records) {
    if (!epoch || !FM().onHome(location.pathname)) return;
    let tab = null;
    for (const r of records) {
      for (const node of r.addedNodes) {
        if (node.nodeType !== 1) continue;
        const done = new Set();
        for (const time of node.querySelectorAll('a[href*="/status/"] time')) {
          const card = time.closest(CARD);
          // 每张卡片只看第一个时间：那是帖子自己的，被引用的在后面，或在里层的 article
          if (!card || done.has(card) || card.parentElement.closest('article, [role="article"]')) continue;
          done.add(card);
          const m = /\/status\/(\d+)/.exec(time.closest('a').getAttribute('href'));
          if (!m) continue;
          if (tab === null) tab = tabOf();
          const key = `${tab}:${m[1]}`;
          const s = state.get(key);
          if (s && s.why && s.html) fold(card, key, s.html);
        }
      }
    }
  }

  const api = { FOR_YOU, FOLLOWING, MAX_RUN, FRESH_MS, decide, reset, apply, touch, refold, restore };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { feedFold: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
