/*
 * X Creator OS 通知页显示被回复的原帖（参照上游商店版 0.1.35 的同名功能思路重写）：
 * 回复推文的 in_reply_to_status_id → 在本页已经收到的推文事实或本机已同步的本账号帖子（acct:<handle>.posts）里找原帖；
 * 找不到就不显示，不另外向 X 请求。纯函数。
 */
(function (root) {
  'use strict';

  const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
  const ID_RE = /^\d{1,25}$/;
  const TEXT_MAX = 280;

  /** 原帖文字：去掉 t.co 短链、合并空白，最多 280 字（显示时再按两行截断） */
  function cleanText(s) {
    const t = String(s || '').replace(/https?:\/\/t\.co\/\w+/g, ' ').replace(/\s+/g, ' ').trim();
    return t.length > TEXT_MAX ? `${t.slice(0, TEXT_MAX - 1)}…` : t;
  }

  /**
   * reply：回复推文的事实（radar.extractTweetFacts）；lookup.facts(id)：本页已收到的推文事实；lookup.ownPost(id)：本账号已同步的帖子；
   * opts.selfHandle：当前账号。返回 { id, url, authorHandle, mine, isArticle, text, media, source } 或 null。
   */
  function parentFor(reply, lookup, opts) {
    const r = reply || {};
    const l = lookup || {};
    const o = opts || {};
    if (r.isRetweet || r.isPromoted) return null;
    const id = String(r.inReplyToStatusId || '');
    if (!ID_RE.test(id) || id === String(r.id || '')) return null;
    const facts = typeof l.facts === 'function' ? l.facts(id) : null;
    const f = facts && String(facts.id) === id && !facts.isRetweet ? facts : null;
    const own = typeof l.ownPost === 'function' ? l.ownPost(id) : null;
    const p = own && String(own.id) === id ? own : null;
    if (!f && !p) return null;

    const self = String(o.selfHandle || '').replace(/^@/, '');
    let handle = String((f && f.authorHandle) || '').replace(/^@/, '');
    if (!handle && p) handle = self;
    if (!handle) handle = String(r.inReplyToHandle || '').replace(/^@/, '');
    if (!HANDLE_RE.test(handle)) handle = '';

    const isArticle = !!((f && (f.isArticle || f.contentKind === 'article')) || (p && (p.kind === 'article' || p.articleId)));
    let text = cleanText((f && f.text) || '');
    if (!text && p) text = cleanText(p.text || p.title || '');
    if (isArticle && p && p.title && !text.startsWith(p.title)) text = cleanText(`${p.title} — ${text}`);
    let media = '';
    if (f && (f.hasVideo || (Array.isArray(f.media) && f.media.some((m) => m && m.type !== 'photo')))) media = 'video';
    else if (f && (f.hasImage || (Array.isArray(f.media) && f.media.length))) media = 'image';
    else if (p && (p.media === 'video' || p.media === 'image')) media = p.media;
    if (!text && !media) return null;

    return {
      id,
      url: handle ? `https://x.com/${handle}/status/${id}` : `https://x.com/i/web/status/${id}`,
      authorHandle: handle,
      mine: !!(handle && self && handle.toLowerCase() === self.toLowerCase()),
      isArticle,
      text,
      media,
      source: f ? 'page' : 'synced',
    };
  }

  /** 同一条回复在页面重绘后是否需要重新渲染 */
  function parentKey(parent, dark) {
    if (!parent) return '';
    return [parent.id, parent.authorHandle, parent.mine ? 1 : 0, parent.isArticle ? 1 : 0, parent.media, parent.text, dark ? 'd' : 'l'].join('|');
  }

  const api = { parentFor, parentKey, cleanText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { xcosReplyParent: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
