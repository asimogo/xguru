/*
 * X 新版网页的推文格式 → 旧版字段（纯函数，docs/ARCHITECTURE.md §7.20）。
 *
 * 旧版把正文、互动数、回复与引用关系都放在 legacy；新版拆到 details、counts、reply_to_results 等处，legacy 只剩语言与对话 ID。
 * 这里只换算格式，不补不猜：接口没给的仍然没有。旧格式的推文原样返回。
 */
(function (root) {
  'use strict';

  const isObj = (v) => Boolean(v) && typeof v === 'object';
  const idOf = (res) => {
    if (!isObj(res)) return '';
    const r = isObj(res.result) ? res.result : {};
    return String(res.rest_id || r.rest_id || (isObj(r.tweet) && r.tweet.rest_id) || '');
  };

  /** 这条推文的 legacy；新版格式的按旧字段名拼出来 */
  function legacyOf(tweet) {
    const old = isObj(tweet) && isObj(tweet.legacy) ? tweet.legacy : {};
    if (!isObj(tweet) || old.id_str || !tweet.rest_id || !(isObj(tweet.details) || isObj(tweet.counts))) return old;
    const details = tweet.details || {};
    const counts = tweet.counts || {};
    const ms = Number(details.created_at_ms);
    const out = Object.assign({}, old, {
      id_str: String(tweet.rest_id),
      full_text: details.full_text || '',
      favorite_count: counts.favorite_count,
      reply_count: counts.reply_count,
      retweet_count: counts.retweet_count,
      quote_count: counts.quote_count,
      bookmark_count: counts.bookmark_count,
    });
    if (ms > 0 && ms < 8.64e15) out.created_at = new Date(ms).toISOString();

    const to = tweet.reply_to_user_results;
    const toUser = isObj(to) && isObj(to.result) ? to.result : {};
    const parent = idOf(tweet.reply_to_results);
    if (parent) out.in_reply_to_status_id_str = parent;
    if (idOf(to)) out.in_reply_to_user_id_str = idOf(to);
    if (isObj(toUser.core) && toUser.core.screen_name) out.in_reply_to_screen_name = String(toUser.core.screen_name);

    if (idOf(tweet.quoted_tweet_results)) out.quoted_status_id_str = idOf(tweet.quoted_tweet_results);
    if (isObj(old.retweeted_status_results)) {
      out.retweeted_status_result = old.retweeted_status_results;
      if (idOf(old.retweeted_status_results)) out.retweeted_status_id_str = idOf(old.retweeted_status_results);
    }

    const media = Array.isArray(tweet.media_entities2) ? tweet.media_entities2 : [];
    out.entities = Object.assign({}, old.entities, { media }, Array.isArray(tweet.url_entities) ? { urls: tweet.url_entities } : {});
    if (media.length) out.extended_entities = { media };
    return out;
  }

  /** 引用的那条推文（没有拆开外层包装） */
  function quotedOf(tweet) {
    const q = isObj(tweet) && (tweet.quoted_status_result || tweet.quotedStatusResult || tweet.quoted_tweet_results);
    return (isObj(q) && q.result) || null;
  }

  const api = { legacyOf, quotedOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { xwebTweet: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
