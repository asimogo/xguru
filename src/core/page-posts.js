/*
 * X「内容」页的数据常常缺最近一天的推文。用户打开自己的主页或推文时，X 已经把公开浏览量发给了页面，
 * 这里用它补上「近期我的爆款」里缺的那几条（docs/ARCHITECTURE.md §7.24）。不发请求，不读写存储。
 *  - hold   认出账号之前收到的推文先留在页面内存里，认出后再由 own 挑
 *  - own    从页面收到的推文里挑出这个账号自己写的
 *  - merge  记进 acct.pagePosts（与正式数据 acct.posts 分开，每日曝光、今日拆解、续写归属都不用它）
 *  - board  榜单用的列表：正式数据 + 缺的那几条（带 page: true）
 */
(function (root) {
  'use strict';

  const DAY = 86400000;
  const KEEP_DAYS = 30; // 榜单最长看 30 天
  const KEEP_MAX = 300;
  /** 「内容」页往下翻会分几次取，相差 10 分钟以内的算同一次 */
  const SAME_SYNC_MS = 600000;

  const low = (v) => String(v || '').replace(/^@+/, '').trim().toLowerCase();
  const list = (v) => (Array.isArray(v) ? v : []);
  const numeric = (v) => (/^\d+$/.test(String(v || '')) ? String(v) : '');

  /** 最近一次「内容」同步没有带回这一条，它的数字停在更早 */
  function isStale(p, contentAt) {
    return Boolean(p.seenAt) && p.seenAt < Number(contentAt) - SAME_SYNC_MS;
  }

  /** 先留着，记下收到的时间；同一条留最新的，最多 300 条。held 为 Map，只在页面内存里 */
  function hold(held, tweets, now) {
    for (const t of list(tweets)) {
      if (!t || !t.id) continue;
      held.delete(t.id);
      held.set(t.id, Object.assign({}, t, { seenAt: now }));
    }
    while (held.size > KEEP_MAX) held.delete(held.keys().next().value);
  }

  /** 载入的数据是不是这个账号的：切换的一瞬间 handle 已经换了，数据还是上一个账号的 */
  function isFor(acct, handle) {
    return Boolean(low(handle)) && low(acct && acct.handle) === low(handle);
  }

  /** tweets 为 radar.extractTimelineTweets 的结果（没有浏览量的不在里面）；转帖不是自己写的，不算 */
  function own(tweets, acct, now) {
    const me = low(acct && acct.handle);
    const id = numeric(acct && acct.userId);
    if (!me) return [];
    return list(tweets).filter((t) => t && t.id && !t.isRetweet && low(t.authorHandle) === me && t.views > 0 && t.createdAt >= now - KEEP_DAYS * DAY
      && (!id || !numeric(t.authorUserId) || numeric(t.authorUserId) === id)).map((t) => ({
      id: String(t.id),
      kind: t.isReply ? 'reply' : t.isArticle ? 'article' : 'post',
      createdAt: t.createdAt,
      text: String(t.text || ''),
      media: t.media === 'video' || t.media === 'image' ? t.media : 'none',
      impressions: t.views,
      likes: t.likes || 0,
      bookmarks: t.bookmarks || 0,
      seenAt: t.seenAt || now,
    }));
  }

  /** 有没有新推文、更高的浏览量，或离上次看到超过 10 分钟；没有就不必写存储 */
  function hasNews(acct, posts) {
    const had = new Map(list(acct && acct.pagePosts).map((p) => [p.id, p]));
    return posts.some((p) => {
      const prev = had.get(p.id);
      return !prev || p.impressions > prev.impressions || p.seenAt > prev.seenAt + SAME_SYNC_MS;
    });
  }

  function merge(acct, posts, now) {
    const byId = new Map(list(acct.pagePosts).map((p) => [p.id, p]));
    for (const p of posts) {
      const prev = byId.get(p.id);
      byId.set(p.id, prev && prev.impressions > p.impressions ? Object.assign({}, p, { impressions: prev.impressions }) : p);
    }
    acct.pagePosts = [...byId.values()].filter((p) => p.createdAt >= now - KEEP_DAYS * DAY).sort((a, b) => b.createdAt - a.createdAt).slice(0, KEEP_MAX);
    return acct;
  }

  /**
   * 正式数据里没有的补上；有但最近一次同步没带回来、页面上的数字又更新的，改用页面上的。
   * 「内容」页给出这一条之后就用回正式数字。互动数据不全，互动率不能算，由显示的地方按 page 处理。
   */
  function board(acct) {
    const posts = list(acct && acct.posts);
    const seen = list(acct && acct.pagePosts);
    if (!seen.length) return posts;
    const at = Number(acct.updated && acct.updated.content) || 0;
    const byId = new Map(posts.map((p) => [String(p.id), p]));
    const extra = new Map();
    for (const q of seen) {
      const p = byId.get(String(q.id));
      if (!p) extra.set(q.id, Object.assign({}, q, { page: true, engagements: 0 }));
      else if (isStale(p, at) && q.seenAt > p.seenAt && q.impressions > p.impressions) {
        extra.set(q.id, Object.assign({}, p, { page: true, impressions: q.impressions, seenAt: q.seenAt, likes: q.likes, bookmarks: q.bookmarks }));
      }
    }
    return extra.size ? posts.filter((p) => !extra.has(String(p.id))).concat([...extra.values()]) : posts;
  }

  const api = { hold, isFor, own, hasNews, merge, board, isStale, KEEP_DAYS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { pagePosts: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
