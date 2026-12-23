/*
 * 热点「智能初筛」· 时间线标分：在主页 For you / Following 的帖子顶栏显示初筛分与「对口 / 不要」（docs/ARCHITECTURE.md §7.16）。
 * 分数由战略徽章显示（creator-os.js，点开是战略价值分析），这里放紧跟其后的 ✓ / ✕。点进帖子后徽章显示同一个分数，不放 ✓ / ✕：
 * 帖子页的顶栏可能有「订阅」按钮，再加两个按钮会挤掉作者名。
 *
 * 只加标记：不折叠、不隐藏、不改次序，也不改 X 的响应。推文取自页面自己收到的这两条时间线与帖子页，只留在内存里；
 * 其他页面、固定的列表、广告、回复、转推与没有曝光数的帖都不标。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const PF = () => (isNode ? require('../core/prefilter.js') : root.XP.prefilter);
  const R = () => (isNode ? require('../core/radar.js') : root.XP.radar);
  const C = () => (isNode ? require('../core/copilot.js') : root.XP.copilot);
  const V = () => (isNode ? require('./view.js') : root.XP.view);

  const HOME_OPS = new Set(['HomeTimeline', 'HomeLatestTimeline']);
  const POST_OPS = new Set(['TweetDetail', 'TweetResultByRestId']);
  const MAX_TWEETS = 800;
  const REFRESH_MS = 60000; // 时效会变：同一批帖子最多隔这么久重算一次
  const SEL = '[data-xcos-mark]';
  const BADGE = '[data-xcos-badge]'; // 战略徽章（creator-os.js）
  const STYLE_ID = 'xcos-mark-style';
  const CSS = `
    .xcos-mark {
      position: relative; z-index: 1; flex: 0 0 auto; align-self: center; margin: -4px 4px -4px auto; /* 不撑高顶栏 */
      display: inline-flex; align-items: center; height: 22px; box-sizing: border-box; cursor: default;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 12px; font-weight: 700; line-height: 16px; white-space: nowrap; font-variant-numeric: tabular-nums; color: #536471;
    }
    .xcos-badge + .xcos-mark { margin-left: -2px; }
    [data-xguru-vel-badge] + .xcos-mark { margin-left: 0; }
    .xcos-mark + [data-xguru-write-btn] { margin-left: 2px !important; }
    .xcos-mark-score { padding: 1px 8px; border-radius: 999px; border: 1px dashed currentColor; font-weight: 600; }
    .xcos-mark-score.is-top { color: #0b6cb0; }
    .xcos-mark button {
      display: inline-flex; align-items: center; justify-content: center;
      width: 22px; height: 22px; padding: 0; border: 0; border-radius: 999px; background: transparent; color: inherit;
      font: inherit; font-size: 13px; line-height: 1; cursor: pointer;
    }
    .xcos-mark button:hover { background: rgba(29,155,240,.12); color: #1d9bf0; }
    .xcos-mark button[aria-pressed="true"] { background: #1d9bf0; color: #fff; }
    .xcos-mark button:focus-visible { outline: 2px solid #1d9bf0; outline-offset: 1px; }
    html[data-xguru-theme="dark"] .xcos-mark { color: #8b98a5; }
    html[data-xguru-theme="dark"] .xcos-mark-score.is-top { color: #6cc4ff; }
  `;

  /* ---------- 本页收到的推文 ---------- */

  const tweets = new Map(); // ID → { t, home, forYou }；home 为真表示在主页的两条时间线里出现过，forYou 表示在 For you 里出现过
  const threads = new Set(); // 主页上有人接着回复的帖子：与回复连在一起显示
  let cache = { acct: null, handled: null, at: 0, ctx: null, marks: new Map() };

  /** 记下主页两条时间线或帖子页的推文；其他来源不记 */
  function remember(op, list, now) {
    const home = HOME_OPS.has(op);
    if (!home && !POST_OPS.has(op)) return;
    for (const t of list) {
      const id = String(t.id);
      const prev = tweets.get(id);
      const merged = R().mergeSeen(prev && prev.t, t, now);
      tweets.delete(id);
      tweets.set(id, { t: merged, home: home || Boolean(prev && prev.home), forYou: op === 'HomeTimeline' || Boolean(prev && prev.forYou) });
      if (home && t.replyToId) threads.add(t.replyToId);
      cache.marks.delete(id);
    }
    for (const id of tweets.keys()) {
      if (tweets.size <= MAX_TWEETS) break;
      tweets.delete(id);
      threads.delete(id);
    }
  }

  /** 切换账号时调用 */
  function forget() {
    tweets.clear();
    threads.clear();
    cache = { acct: null, handled: null, at: 0, ctx: null, marks: new Map() };
  }

  /** 主页时间线里的一条，附带是否在对话串里；没见过时为 null */
  function seen(id) {
    const s = tweets.get(id);
    return s && s.home ? { t: s.t, forYou: s.forYou, thread: threads.has(id) } : null;
  }

  const onHome = (path) => /^\/home\/?$/.test(path);
  const onPost = (path) => /^\/[^/]+\/status\/\d+/.test(path);

  /**
   * 这条推文的标记；不评分的返回 null。只在帖子页见过的（点开的广告、固定列表里的帖子），回到主页仍不标。
   * handled 是处理过的帖子（prefilter.contextOf），记录一变就重算。
   */
  function markOf(id, acct, now, blocked, path, handled) {
    const seen = tweets.get(id);
    if (!seen || !(seen.home || onPost(path))) return null;
    const done = handled || null;
    if (cache.acct !== acct || cache.handled !== done || now - cache.at > REFRESH_MS) {
      cache = { acct, handled: done, at: now, ctx: PF().contextOf(acct, now, blocked, done), marks: new Map() };
    }
    if (!cache.marks.has(id)) cache.marks.set(id, PF().rate(seen.t, cache.ctx));
    return cache.marks.get(id);
  }

  /* ---------- 页面 ---------- */

  /** 徽章显示分数：主页与帖子页 */
  const scores = (acct, path) => Boolean(acct && (onHome(path) || onPost(path)) && PF().feedOn(acct));
  /** 放 ✓ / ✕：只在主页 */
  const wants = (acct, path) => onHome(path) && scores(acct, path);

  function clear() {
    document.querySelectorAll(SEL).forEach((el) => el.remove());
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  const own = (target, sel) => [...target.tweetContainer.querySelectorAll(sel)].filter((el) => !C().isInsideQuotedCard(el, target.tweetContainer));

  /** 紧跟在战略徽章后面；没有徽章（X Creator OS 关闭）时放在「帮我写稿」前面 */
  function place(target, badge, box) {
    if (badge) {
      if (badge.nextSibling !== box) badge.after(box);
    } else if (!box.parentNode) {
      const parent = target.insertParent;
      const write = [...parent.children].find((ch) => ch.hasAttribute('data-xguru-write-btn'));
      parent.insertBefore(box, write || target.insertBefore || null);
    }
  }

  /** opts：{ acct, handle, now, blocked, handled, onVote(id, v, handle, tweet) } */
  function decorate(targets, opts) {
    ensureStyle();
    for (const target of targets) {
      if (!target.tweetContainer || !target.linkInfo) continue;
      const id = String(target.linkInfo.id);
      const [el, ...extra] = own(target, SEL);
      extra.forEach((x) => x.remove());
      const mark = markOf(id, opts.acct, opts.now, opts.blocked, '', opts.handled);
      if (!mark) {
        if (el) el.remove();
        continue;
      }
      const badge = own(target, BADGE)[0] || null; // 分数由它显示
      const html = V().renderFeedMark(mark, !badge);
      const box = el || document.createElement('span');
      if (!el) {
        box.className = 'xcos-mark';
        // 点在标记上不打开帖子
        box.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const btn = ev.target.closest('button');
          if (btn) opts.onVote(box.dataset.xcosMark, Number(btn.dataset.vote), box.dataset.owner, (tweets.get(box.dataset.xcosMark) || {}).t);
        });
      }
      // 内容没变就不碰页面：每次改动都会再触发一轮扫描
      if (box.dataset.xcosMark !== id) box.dataset.xcosMark = id;
      if (box.dataset.owner !== opts.handle) box.dataset.owner = opts.handle;
      if (box.xcosHtml !== html) {
        box.xcosHtml = html;
        box.innerHTML = html;
      }
      place(target, badge, box);
    }
  }

  const api = { remember, forget, seen, onHome, markOf, scores, wants, clear, decorate };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { feedMarks: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
