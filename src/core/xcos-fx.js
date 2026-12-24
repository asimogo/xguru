/*
 * FxTwitter v2 公开资料适配器（docs/ARCHITECTURE.md §7.25）：只在后台运行，默认关闭，只在用户点击后请求。
 *
 * 出站边界（全部在这里收口）：
 *  - 只有下面 OPS 列出的几种操作；地址由操作名与校验过的 ID / 用户名重新拼出，不接受外部传入的 URL、请求头或多余参数。
 *  - 只发 GET 到 https://api.fxtwitter.com，不带 Cookie、登录信息、来源页面，不跟随跳转，不用缓存，只写一个 Accept 请求头。
 *  - 目标属于本人账号、或归属说不清时直接拒绝；判断只用本机资料，不去问服务方。拒绝理由里也不带账号名。
 * 失败不会改用登录态重试；403、验证页、跳转、结构不对都直接停下。
 *
 * 解析与请求分开：手动导入的 JSON 走同一套解析。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;

  const ORIGIN = 'https://api.fxtwitter.com';
  const PERMISSION = `${ORIGIN}/*`;
  const CONFIG = Object.freeze({ concurrency: 2, perMinute: 10, timeoutMs: 15000, coolDownMs: 60000, maxCoolDownMs: 15 * 60000, backoffMs: 1500, maxQueue: 6, maxBytes: 6000000, pageSize: 20 });

  const ID_RE = /^[1-9]\d{1,19}$/;
  const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
  /** 游标是服务方给的不透明字符串：只放行这些字符，拼进查询参数时再编码 */
  const CURSOR_RE = /^[A-Za-z0-9+/=_\-.:|~]{1,600}$/;

  /** 每种操作：接受哪些参数、路径怎么拼。没列出的操作与参数一律拒绝 */
  const OPS = Object.freeze({
    status: { target: 'id', params: ['id'], path: (p) => `/2/status/${p.id}` },
    thread: { target: 'id', params: ['id'], path: (p) => `/2/thread/${p.id}` },
    conversation: { target: 'id', params: ['id', 'cursor'], path: (p) => `/2/conversation/${p.id}` },
    statuses: { target: 'handle', params: ['handle', 'cursor', 'since'], path: (p) => `/2/profile/${p.handle}/statuses` },
    articles: { target: 'handle', params: ['handle', 'cursor'], path: (p) => `/2/profile/${p.handle}/articles` },
  });

  const hk = (h) => String(h || '').trim().replace(/^@+/, '').toLowerCase();
  const plain = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

  /**
   * 请求 → { ok, url, key } 或 { ok:false, code }。多余的字段、混进路径的字符、翻页时同时带 since 都拒绝。
   */
  function buildUrl(op, params) {
    const def = Object.prototype.hasOwnProperty.call(OPS, op) ? OPS[op] : null;
    if (!def) return { ok: false, code: 'bad_op' };
    if (!plain(params)) return { ok: false, code: 'bad_params' };
    const given = Object.keys(params).filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '');
    if (given.some((k) => !def.params.includes(k))) return { ok: false, code: 'bad_params' };
    const p = {};
    for (const k of given) {
      const v = params[k];
      if (k === 'since') {
        if (!Number.isInteger(v) || v < 1e9 || v > 1e13) return { ok: false, code: 'bad_params' };
      } else if (typeof v !== 'string' || !{ id: ID_RE, handle: HANDLE_RE, cursor: CURSOR_RE }[k].test(v)) return { ok: false, code: k === 'cursor' ? 'bad_cursor' : 'bad_target' };
      p[k] = v;
    }
    if (!p[def.target]) return { ok: false, code: 'bad_target' };
    if (p.cursor && p.since) return { ok: false, code: 'bad_params' };
    const q = new URLSearchParams();
    if (op === 'statuses' || op === 'articles') q.set('count', String(CONFIG.pageSize));
    if (p.cursor) q.set('cursor', p.cursor);
    if (p.since) q.set('since', String(p.since));
    const query = q.toString();
    const url = `${ORIGIN}${def.path(p)}${query ? `?${query}` : ''}`;
    return allowedUrl(url) ? { ok: true, url, key: url } : { ok: false, code: 'bad_target' };
  }

  /** 最后一道核对：协议、主机、端口、路径都必须是预期的样子 */
  function allowedUrl(raw) {
    let u;
    try { u = new URL(raw); } catch (e) { return false; }
    return u.origin === ORIGIN && !u.port && !u.username && !u.password && !u.hash
      && (/^\/2\/(?:status|thread|conversation)\/[1-9]\d{1,19}$/.test(u.pathname) || /^\/2\/profile\/[A-Za-z0-9_]{1,15}\/(?:statuses|articles)$/.test(u.pathname));
  }

  /**
   * 目标能不能查，只用本机资料判断。o：{ own: { handles, ids, postIds }（本人的账号、历史别名、数字 ID 与帖子）, known: { author } }。
   * known 是本机读到这条帖子时的作者；只有链接里的用户名不算数。返回 '' 或拒绝原因。
   */
  function targetProblem(op, params, o) {
    const own = (o && o.own) || {};
    const handles = new Set((own.handles || []).map(hk).filter(Boolean));
    if (!handles.size) return 'owner_unknown'; // 还不知道本人是谁：分不清，不发
    const def = OPS[op];
    if (!def) return 'bad_op';
    if (def.target === 'handle') {
      const h = hk(params && params.handle);
      if (handles.has(h)) return 'own_target';
      return o.known && o.known.confirmed ? '' : 'target_unknown';
    }
    const id = String((params && params.id) || '');
    if ((own.postIds || []).some((x) => String(x) === id)) return 'own_target';
    const known = (o && o.known) || {};
    if (known.authorId && (own.ids || []).some((x) => String(x) === String(known.authorId))) return 'own_target';
    if (!known.author) return 'target_unknown';
    return handles.has(hk(known.author)) ? 'own_target' : '';
  }

  /* ---------- 解析：远端 JSON → 与 radar 相同字段的帖子 ---------- */

  const text = (v, max) => (typeof v === 'string' ? v.replace(/\u0000/g, '').slice(0, max) : '');
  const count = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);
  const idOf = (v) => (/^\d{1,25}$/.test(String(v || '')) ? String(v) : '');
  const FIELD = { views: 'views', likes: 'likes', replies: 'replies', retweets: 'reposts', quotes: 'quotes', bookmarks: 'bookmarks' };

  function whenOf(s) {
    const t = Number(s.created_timestamp);
    if (Number.isFinite(t) && t > 0) return t < 1e12 ? t * 1000 : t;
    const d = Date.parse(s.created_at || '');
    return Number.isFinite(d) ? d : null;
  }

  /** 不可用的帖子（已删除、受保护等）：返回原因，不当作普通内容 */
  const tombstone = (s) => (plain(s) && s.type === 'tombstone' ? { unavailable: text(s.reason, 20) || 'unavailable', id: idOf(s.id) } : null);

  /**
   * 一条帖子。缺的数字保持 null 并记在 missingMetrics 里，不补 0；quote 是被引用的帖子，quotes 是引用次数。
   * 服务方没有给出指标截至时间：retrievedAt 是本机读到的时间，metricsAsOf 为 null。
   */
  function parseStatus(s, now, depth) {
    if (!plain(s) || s.type === 'tombstone' || (s.provider && s.provider !== 'twitter')) return null;
    const id = idOf(s.id);
    const author = plain(s.author) ? s.author : {};
    if (!id || typeof s.text !== 'string') return null;
    const out = { id, authorHandle: HANDLE_RE.test(author.screen_name || '') ? author.screen_name : '', authorName: text(author.name, 80), authorUserId: idOf(author.id), text: text(s.text, 60000), lang: text(s.lang, 12), createdAt: whenOf(s), retrievedAt: now, metricsAsOf: null, source: 'fx', missingMetrics: [] };
    for (const [k, from] of Object.entries(FIELD)) {
      out[k] = count(s[from]);
      if (out[k] === null) out.missingMetrics.push(k);
    }
    out.url = `https://x.com/${out.authorHandle || 'i/web'}/status/${id}`;
    const to = plain(s.replying_to) ? s.replying_to : null;
    out.isReply = Boolean(to);
    out.inReplyToStatusId = to ? idOf(to.status) || null : null;
    out.inReplyToHandle = to && HANDLE_RE.test(to.screen_name || '') ? to.screen_name : '';
    const facets = plain(s.raw_text) && Array.isArray(s.raw_text.facets) ? s.raw_text.facets : [];
    out.links = [...new Set(facets.filter((f) => f && f.type === 'url').map((f) => f.replacement || f.original).filter((u) => typeof u === 'string' && /^https?:\/\//.test(u)))].slice(0, 20);
    if (plain(s.quote) && !depth) {
      const gone = tombstone(s.quote);
      out.quoted = gone || parseStatus(s.quote, now, 1); // 正文已经带回来了，不再另外请求
      out.quotedStatusId = out.quoted ? out.quoted.id : '';
    }
    if (plain(s.article)) out.article = parseArticle(s.article);
    out.contentKind = out.article ? 'article' : out.isReply ? 'reply' : out.quoted ? 'quote' : 'post';
    if (out.article) {
      out.title = out.article.title;
      if (out.article.text) out.text = out.article.text;
      else if (out.article.previewText && !out.text) out.text = out.article.previewText;
      out.partial = out.article.preview;
    }
    return out;
  }

  /** entityMap 可能是对象，也可能是 [{ key, value }]，次序都不可靠：一律按 key 查 */
  function entityIndex(map) {
    const out = new Map();
    if (Array.isArray(map)) {
      map.forEach((e, i) => { if (plain(e)) out.set(String(e.key !== undefined ? e.key : i), plain(e.value) ? e.value : e); });
    } else if (plain(map)) for (const [k, v] of Object.entries(map)) out.set(String(k), plain(v) && plain(v.value) ? v.value : v);
    return out;
  }

  /**
   * X 文章正文：按段落次序排好，代码与提示词（entity data.markdown）、嵌入帖（data.tweetId）、图片、链接放在正文里原来的位置。
   * 图片只留占位，不下载、不猜图里的数字；嵌入帖只留编号，不再追取。blocks 为空时标成预览，不当作全文。
   */
  function parseArticle(a) {
    const content = plain(a.content) ? a.content : {};
    const raw = Array.isArray(content.blocks) ? content.blocks : [];
    const entities = entityIndex(content.entityMap || content.entity_map);
    const media = new Map((Array.isArray(a.media_entities) ? a.media_entities : []).filter(plain).map((m) => [String(m.media_id || m.id || m.media_key || ''), plain(m.media_info) ? m.media_info.__typename : '']));
    const blocks = [];
    raw.forEach((b, i) => {
      if (!plain(b)) return;
      const t = text(b.text, 20000);
      const parts = [];
      const embeds = [];
      const ranges = (Array.isArray(b.entityRanges) ? b.entityRanges : []).filter(plain).slice().sort((x, y) => (x.offset || 0) - (y.offset || 0));
      let at = 0;
      for (const r of ranges) {
        const e = entities.get(String(r.key));
        const d = e && plain(e.data) ? e.data : {};
        const from = Math.max(at, Math.min(t.length, Number(r.offset) || 0));
        const to = Math.max(from, Math.min(t.length, from + (Number(r.length) || 0)));
        const piece = inlineOf(e, d, t.slice(from, to), media);
        if (!piece) continue;
        parts.push(t.slice(at, from), piece.text);
        at = to;
        if (piece.embed) embeds.push(piece.embed);
      }
      parts.push(t.slice(at));
      const body = parts.join('').trim();
      if (body) blocks.push({ i, type: text(b.type, 40) || 'unstyled', text: prefixOf(b.type) + body, embeds });
    });
    const full = blocks.map((b) => b.text).join('\n\n');
    return {
      articleId: idOf(a.id), title: text(a.title, 300), previewText: text(a.preview_text, 2000), modifiedAt: Date.parse(a.modified_at || '') || null,
      preview: !blocks.length, blocks, text: full, chars: full.length, images: blocks.reduce((n, b) => n + b.embeds.filter((e) => e.kind === 'image').length, 0),
      quotes: blocks.flatMap((b) => b.embeds.filter((e) => e.kind === 'post').map((e) => e.id)),
    };
  }

  const prefixOf = (type) => ({ 'header-one': '# ', 'header-two': '## ', 'header-three': '### ', 'unordered-list-item': '- ', 'ordered-list-item': '1. ', blockquote: '> ' }[type] || '');

  function inlineOf(e, d, label, media) {
    const type = String((e && e.type) || '').toUpperCase();
    if (typeof d.markdown === 'string' && d.markdown.trim()) return { text: `\n${d.markdown.trim()}\n`, embed: { kind: 'code' } };
    if (idOf(d.tweetId)) return { text: `［嵌入帖子 ${idOf(d.tweetId)}］`, embed: { kind: 'post', id: idOf(d.tweetId) } };
    if (type === 'MEDIA' || type === 'IMAGE' || Array.isArray(d.mediaItems)) {
      const items = Array.isArray(d.mediaItems) ? d.mediaItems : [d];
      const video = items.some((m) => m && /video|gif/i.test(media.get(String(m.mediaId || m.media_id || '')) || ''));
      const caption = text(d.caption || '', 200);
      return { text: `［${video ? '视频' : '图片'}，未读取内容${caption ? `：${caption}` : ''}］`, embed: { kind: 'image' } };
    }
    if (type === 'DIVIDER') return { text: '---' };
    if (typeof d.url === 'string' && /^https?:\/\//.test(d.url)) return { text: label && label !== d.url ? `${label}（${d.url.slice(0, 500)}）` : d.url.slice(0, 500), embed: { kind: 'link', url: d.url.slice(0, 500) } };
    return label.trim() ? null : { text: '［未识别的内容］', embed: { kind: 'unknown' } };
  }

  /**
   * 长文按段选摘录：从第 start 段起取到 maxChars 为止，说清读了多少、选了多少、有没有截断。
   */
  function articleExcerpt(article, start, maxChars) {
    const all = article ? article.blocks : [];
    const out = [];
    let used = 0;
    let cut = false;
    for (const b of all.slice(start || 0)) {
      if (used + b.text.length > maxChars) {
        if (!out.length) out.push(b.text.slice(0, maxChars));
        cut = true;
        break;
      }
      out.push(b.text);
      used += b.text.length;
    }
    return { text: out.join('\n\n'), read: all.length, chosen: out.length, from: start || 0, next: cut ? (start || 0) + Math.max(1, out.length) : null, truncated: cut, unread: Boolean(article && article.preview) };
  }

  /** 一页结果去掉已有的 ID；游标没有变化或见过时当作到底，避免死循环 */
  function mergePage(prev, page) {
    const seen = new Set((prev ? prev.items : []).map((x) => x.id));
    const items = (prev ? prev.items : []).concat(page.items.filter((x) => !seen.has(x.id) && seen.add(x.id)));
    const cursors = (prev ? prev.cursors : []).slice();
    const next = page.cursor && !cursors.includes(page.cursor) ? page.cursor : '';
    if (next) cursors.push(next);
    return Object.assign({}, prev, page, { items, cursors, cursor: next, pages: (prev ? prev.pages : 0) + 1 });
  }

  const cursorOf = (j) => { const c = plain(j.cursor) ? j.cursor.bottom : null; return typeof c === 'string' && CURSOR_RE.test(c) ? c : ''; };

  /**
   * 解析一次响应。o：{ params, now, own }。实体归属对不上（问的是 A、给的是 B）算结构错误；
   * 本人的回复一律剔除，不进素材，也不会再拿去查询。
   */
  function parseResponse(op, j, o) {
    const c = o || {};
    const fail = (code) => ({ ok: false, code });
    if (!plain(j)) return fail('bad_shape');
    if (j.code !== undefined && Number(j.code) !== 200) return fail(Number(j.code) === 404 ? 'not_found' : Number(j.code) === 401 ? 'private' : 'bad_status');
    const now = c.now;
    const handles = new Set(((c.own && c.own.handles) || []).map(hk));
    const ids = new Set(((c.own && c.own.ids) || []).map(String));
    const mine = (t) => handles.has(hk(t.authorHandle)) || (t.authorUserId && ids.has(t.authorUserId));
    const listOf = (v) => {
      const seen = new Set();
      return (Array.isArray(v) ? v : []).flatMap((s) => (plain(s) && s.type === 'thread' ? (Array.isArray(s.statuses) ? s.statuses : []) : [s])).map((s) => parseStatus(s, now)).filter((t) => t && !mine(t) && !seen.has(t.id) && seen.add(t.id));
    };
    if (op === 'status' || op === 'thread' || op === 'conversation') {
      const gone = tombstone(j.status);
      if (gone) return fail('unavailable');
      const main = parseStatus(j.status, now);
      if (!main) return fail('bad_shape');
      if (c.params && c.params.id && main.id !== c.params.id) return fail('wrong_entity');
      if (mine(main)) return fail('own_target');
      const out = { ok: true, op, post: main };
      if (main.quoted && !main.quoted.unavailable && mine(main.quoted)) main.quoted = null;
      if (op !== 'status') {
        if (j.thread !== undefined && j.thread !== null && !Array.isArray(j.thread)) return fail('bad_shape');
        out.thread = listOf(j.thread).filter((t) => t.id !== main.id);
        out.gaps = (Array.isArray(j.thread) ? j.thread : []).filter(tombstone).length;
      }
      if (op === 'conversation') {
        if (!Array.isArray(j.replies)) return fail('bad_shape');
        const inThread = new Set(out.thread.map((t) => t.id).concat(main.id));
        out.items = listOf(j.replies).filter((t) => !inThread.has(t.id));
        out.cursor = cursorOf(j);
      }
      return out;
    }
    if (!Array.isArray(j.results)) return fail('bad_shape');
    const items = listOf(j.results);
    // 主页列表里混进别人的帖子时只留这位作者的；一条都对不上说明拿错了人
    const want = hk(c.params && c.params.handle);
    const theirs = want ? items.filter((t) => hk(t.authorHandle) === want) : items;
    if (items.length && !theirs.length) return fail('wrong_entity');
    return { ok: true, op, items: theirs, cursor: cursorOf(j) };
  }

  /* ---------- 手动导入 ---------- */

  const SECRET_KEY_RE = /cookie|authorization|token|secret|passw|csrf|ct0|session|api[_-]?key|headers?$/i;

  /**
   * 粘贴的内容 → 帖子与评论。认得 FxTwitter 的 JSON；其他 JSON 按 { posts, comments } 读；
   * 不是 JSON 就当成一段手动材料。带有凭证字段的整份拒绝，本人的内容剔除。
   */
  function parseImport(raw, o) {
    const c = o || {};
    const s = String(raw || '').trim();
    if (!s) return { ok: false, code: 'empty' };
    if (s.length > 2000000) return { ok: false, code: 'too_large' };
    if (!/^[[{]/.test(s)) return { ok: true, kind: 'text', text: s.slice(0, 20000), truncated: s.length > 20000, posts: [], comments: [] };
    let j;
    let secret = false;
    try {
      j = JSON.parse(s, (k, v) => { if (typeof k === 'string' && SECRET_KEY_RE.test(k) && v) secret = true; return v; });
    } catch (e) { return { ok: false, code: 'bad_json' }; }
    if (secret) return { ok: false, code: 'has_secrets' };
    if (Array.isArray(j)) j = { results: j };
    const op = plain(j.status) ? (Array.isArray(j.replies) ? 'conversation' : j.thread ? 'thread' : 'status') : 'statuses';
    if (op === 'statuses' && !Array.isArray(j.results)) return { ok: false, code: 'bad_shape' };
    const r = parseResponse(op, j, { now: c.now, own: c.own, params: {} });
    if (!r.ok) return r;
    return { ok: true, kind: op, posts: [r.post].concat(r.thread || [], op === 'statuses' ? r.items : []).filter(Boolean), comments: op === 'conversation' ? r.items : [], main: r.post ? r.post.id : '' };
  }

  /* ---------- 请求 ---------- */

  const ERRORS = Object.freeze({
    disabled: '「FxTwitter 补充公开资料」没有打开。', no_permission: '还没有允许访问 api.fxtwitter.com，请在扩展设置里授权。', bad_op: '不支持这种读取。', bad_params: '请求参数不合格，没有发出。', bad_target: '目标编号或用户名不合格，没有发出。', bad_cursor: '翻页标记不合格，没有发出。',
    own_target: '这是你自己的账号或帖子，不会拿去外部查询。', owner_unknown: '还没有确认你自己的账号，暂不对外查询。', target_unknown: '还不能确认这条内容的作者，没有发出。请先在 X 上打开它。',
    rate_limited: '服务方要求稍后再试，已暂停请求。', busy: '本机每分钟的读取次数已到上限，请稍后再试。', timeout: '读取超时。', server: '服务方暂时出错。', forbidden: '服务方拒绝了这次访问，已停止，不会改用你的登录状态。', redirected: '服务方要求跳转，已停止。',
    not_json: '返回的不是数据（可能是验证页面），已停止。', bad_shape: '返回的结构与预期不同，已停止。', bad_status: '服务方返回了错误状态。', wrong_entity: '返回的不是要查的那条内容，已丢弃。', not_found: '这条内容不存在或已删除。', private: '这个账号的内容不公开。', unavailable: '这条内容目前不可用。', no_new: '没有更新的内容，保留上次的结果。',
    cancelled: '已取消。', network: '连不上服务方。', stopped: '这项读取连续失败，已暂停；可以稍后再试，或改用粘贴。', too_large: '内容过大，没有读取。', empty: '没有内容。', bad_json: '不是有效的 JSON。', has_secrets: '内容里带有登录凭证之类的字段，没有导入；请先删掉它们。', untrusted_sender: '拒绝来自未知来源的请求。',
  });
  const errorText = (code) => ERRORS[code] || '没有读取成功。';
  const RETRY = new Set(['server', 'timeout']);
  const STOP = new Set(['forbidden', 'not_json', 'bad_shape', 'redirected']);

  /** 固定的请求选项；写成函数是为了每次都是新对象，不会被改掉 */
  const requestInit = (signal) => ({ method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store', headers: { Accept: 'application/json' }, signal });

  function retryAfterMs(res, now) {
    const v = res.headers && typeof res.headers.get === 'function' ? res.headers.get('retry-after') : '';
    const n = /^\d+$/.test(String(v || '').trim()) ? Number(v) * 1000 : Date.parse(v || '') - now;
    return Math.min(CONFIG.maxCoolDownMs, Number.isFinite(n) && n > 0 ? n : CONFIG.coolDownMs);
  }

  /**
   * 请求器。deps：{ fetch, now, setTimer, clearTimer }；每次请求前后都调用 job.check()，返回非空就中止或丢弃
   * （开关关闭、权限撤回、账号切换、数据清除之后，迟到的响应不会交回去）。
   */
  function createClient(deps) {
    const d = deps || {};
    const now = () => (d.now ? d.now() : Date.now());
    const setTimer = d.setTimer || ((fn, ms) => setTimeout(fn, ms));
    const clearTimer = d.clearTimer || ((t) => clearTimeout(t));
    const inflight = new Map(); // scope|url → { promise, abort, scope }
    const queue = [];
    const failures = new Map();
    let sent = [];
    let active = 0;
    let coolUntil = 0;

    function pump() {
      while (active < CONFIG.concurrency && queue.length) {
        active++;
        const job = queue.shift();
        job.start().finally(() => { active--; pump(); });
      }
    }

    const slot = (run) => new Promise((resolve) => {
      queue.push({ start: () => Promise.resolve().then(run).then(resolve, () => resolve({ ok: false, code: 'network' })) });
      pump();
    });

    async function once(url, job, ctl) {
      const before = await job.check();
      if (before) return { ok: false, code: before };
      if (ctl.signal.aborted) return { ok: false, code: 'cancelled' };
      const t = now();
      if (t < coolUntil) return { ok: false, code: 'rate_limited', retryAt: coolUntil };
      sent = sent.filter((x) => t - x < 60000);
      if (sent.length >= CONFIG.perMinute) return { ok: false, code: 'busy', retryAt: sent[0] + 60000 };
      if (!allowedUrl(url)) return { ok: false, code: 'bad_target' };
      sent.push(t);
      let timedOut = false;
      const one = new AbortController();
      const stop = () => one.abort();
      ctl.signal.addEventListener('abort', stop);
      const timer = setTimer(() => { timedOut = true; one.abort(); }, CONFIG.timeoutMs);
      try {
        const res = await (d.fetch || fetch)(url, requestInit(one.signal));
        const r = await readBody(res, url);
        const after = await job.check();
        if (after) return { ok: false, code: after };
        return ctl.signal.aborted ? { ok: false, code: 'cancelled' } : r;
      } catch (e) {
        return { ok: false, code: ctl.signal.aborted ? 'cancelled' : timedOut ? 'timeout' : 'network' };
      } finally {
        clearTimer(timer);
        ctl.signal.removeEventListener('abort', stop);
      }
    }

    async function readBody(res, url) {
      if (res.redirected || (res.url && res.url !== url) || res.type === 'opaqueredirect') return { ok: false, code: 'redirected' };
      if (res.status === 204) return { ok: false, code: 'no_new' };
      if (res.status === 429) {
        coolUntil = now() + retryAfterMs(res, now());
        return { ok: false, code: 'rate_limited', retryAt: coolUntil };
      }
      if (res.status === 401) return { ok: false, code: 'private' };
      if (res.status === 403) return { ok: false, code: 'forbidden' };
      if (res.status === 404) return { ok: false, code: 'not_found' };
      if (res.status >= 500) return { ok: false, code: 'server' };
      if (res.status !== 200) return { ok: false, code: 'bad_status' };
      const body = await res.text();
      if (body.length > CONFIG.maxBytes) return { ok: false, code: 'too_large' };
      const type = res.headers && typeof res.headers.get === 'function' ? String(res.headers.get('content-type') || '') : '';
      if (/html/i.test(type) || /^\s*</.test(body)) return { ok: false, code: 'not_json' };
      try { return { ok: true, json: JSON.parse(body) }; } catch (e) { return { ok: false, code: 'not_json' }; }
    }

    /**
     * job：{ op, params, scope（账号代次，同一代次的相同请求才合并）, own, known, check }。
     */
    function run(job) {
      const bad = targetProblem(job.op, job.params, job);
      if (bad) return Promise.resolve({ ok: false, code: bad });
      const b = buildUrl(job.op, job.params);
      if (!b.ok) return Promise.resolve(b);
      if ((failures.get(job.op) || 0) >= 2 && now() - (failures.get(`${job.op}:at`) || 0) < CONFIG.coolDownMs) return Promise.resolve({ ok: false, code: 'stopped' });
      const key = `${job.scope}|${b.key}`;
      const same = inflight.get(key);
      if (same) return same.promise;
      if (queue.length >= CONFIG.maxQueue) return Promise.resolve({ ok: false, code: 'busy' });
      const ctl = new AbortController();
      const entry = { scope: job.scope, id: job.requestId || '', abort: () => ctl.abort() };
      entry.promise = slot(async () => {
        let r = await once(b.url, job, ctl);
        if (!r.ok && RETRY.has(r.code) && !ctl.signal.aborted) {
          await new Promise((res) => setTimer(res, CONFIG.backoffMs));
          r = ctl.signal.aborted ? { ok: false, code: 'cancelled' } : await once(b.url, job, ctl);
        }
        const out = r.ok ? parseResponse(job.op, r.json, { params: job.params, now: now(), own: job.own }) : r;
        if (out.ok || out.code === 'no_new' || out.code === 'not_found') failures.delete(job.op);
        else if (RETRY.has(out.code) || STOP.has(out.code)) {
          failures.set(job.op, (failures.get(job.op) || 0) + (STOP.has(out.code) ? 2 : 1));
          failures.set(`${job.op}:at`, now());
        }
        return out;
      }).finally(() => inflight.delete(key));
      inflight.set(key, entry);
      return entry.promise;
    }

    /** 取消在途与排队的请求；不给条件时全部取消 */
    function cancel(match) {
      let n = 0;
      for (const e of inflight.values()) if (!match || match(e)) { e.abort(); n++; }
      return n;
    }

    return { run, cancel, pending: () => inflight.size };
  }

  const api = { ORIGIN, PERMISSION, CONFIG, OPS: Object.keys(OPS), buildUrl, allowedUrl, targetProblem, parseStatus, parseArticle, articleExcerpt, parseResponse, mergePage, parseImport, requestInit, createClient, errorText };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { xcosFx: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
