/*
 * 运行在页面主环境（MAIN world）。
 * 1. 读取 X 页面自己发出的两个数据分析请求的响应副本与请求模板，转交给插件；
 * 2. 收到插件的同步指令时，用当前登录态同源重放已捕获的只读查询接口。
 */
(() => {
  'use strict';
  if (window.__xguruNetTap) return;
  window.__xguruNetTap = true;

  const ALLOWED_X_HOSTS = new Set(['x.com', 'twitter.com', 'api.x.com', 'api.twitter.com', 'www.x.com', 'mobile.x.com']);
  const GQL_PATH_RE = /(?:^|\/i\/api)\/graphql\/[^/]+\/([A-Za-z0-9_]+)(?:\/|$)/;
  const WATCH_OP_CANONICAL = {
    accountoverviewdailyquery: 'accountOverviewDailyQuery',
    contentpagequery: 'contentPageQuery',
    userarticlestweets: 'UserArticlesTweets',
    articleentitiesslice: 'ArticleEntitiesSlice',
  };
  const REPLAYABLE_OPS = new Set(['accountOverviewDailyQuery', 'contentPageQuery']);
  const IGNORE_GQL_LOG_OPS = new Set([
    'ViewerBadgeCounts',
    'DataSaverMode',
    'grokAccountJwtQuery',
    'GrokBotInXChatSettings',
    'useFetchProductSubscriptionsQuery',
    'ExploreSidebar',
    'SidebarUserRecommendations',
    'UsersByRestIds',
    'CreatorStudioTabBarItemQuery',
  ]);
  const ANALYTICS_OR_CREATOR_PATH = /^\/i\/(account_analytics|jf\/creators\/)/;
  const ACCOUNT_SETTINGS_RE = /\/1\.1\/account\/(?:settings|verify_credentials)\.json(?:\?|$)/;
  const VIEWER_GQL_RE = /^(?:viewer(?:query|data|v2)?|accountswitcher|fetchviewer)$/i;
  const OCR_PATH = /^\/i\/jf\/creators\/original_content_rewards/;
  const OCR_JFAPI = /\/i\/jfapi\/creators\/original_content_rewards\b/;
  const OCR_API = /\/i\/(api|jf|jfapi)\//;
  const TAG = 'xguru:capture';
  const READY_MSG = 'xguru:ready';
  const TAP_READY_MSG = 'xguru:tap-ready';
  const ROUTE_MSG = 'xguru:route';
  const GQL_SEEN_MSG = 'xguru:gql-seen';
  const SYNC_REQ = 'xguru:sync-req';
  const SYNC_DONE = 'xguru:sync-done';
  const FETCH_ARTICLES_REQ = 'xguru:fetch-articles';
  const FETCH_ARTICLES_DONE = 'xguru:fetch-articles-done';
  const TIMELINE_CAPTURE_MSG = 'xguru:timeline-capture';
  const RADAR_SYNC_REQ = 'xguru:radar-sync-req';
  const RADAR_SYNC_DONE = 'xguru:radar-sync-done';
  const BM_FETCH_REQ = 'xguru:bm-fetch-req';
  const BM_FETCH_DONE = 'xguru:bm-fetch-done';
  const TWEET_CTX_CAPTURE_MSG = 'xguru:tweet-ctx-capture';
  const TWEET_CTX_REQ = 'xguru:tweet-ctx-req';
  const TWEET_CTX_DONE = 'xguru:tweet-ctx-done';
  const RG_FETCH_REQ = 'xguru:reply-guard-fetch-req';
  const RG_FETCH_DONE = 'xguru:reply-guard-fetch-done';
  const RG_SEND_REQ = 'xguru:reply-guard-send-req';
  const RG_SEND_DONE = 'xguru:reply-guard-send-done';
  /*
   * X Creator OS：禁止通过内部接口 CreateTweet 代发任何内容。
   * 本文件运行在页面主环境，消息通道无法鉴权，因此用构建常量关闭，页面脚本与设置均无法开启。
   */
  const ALLOW_API_POSTING = false;
  const GROK_ADD_RE = /\/2\/grok\/add_response\.json(?:\?|$)/;
  const NOTIFICATIONS_REST_RE = /\/(?:i\/api\/)?2\/notifications\/[^?]+\.json(?:\?|$)/i;
  const DEFAULT_BEARER = 'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';
  const TIMELINE_OP_CANONICAL = {
    hometimeline: 'HomeTimeline',
    homelatesttimeline: 'HomeLatestTimeline',
    listlatesttweetstimeline: 'ListLatestTweetsTimeline',
    searchtimeline: 'SearchTimeline',
    explorepage: 'ExplorePage',
    usertweets: 'UserTweets',
    usertweetsandreplies: 'UserTweetsAndReplies',
    usermedia: 'UserMedia',
    userhighlightstweets: 'UserHighlightsTweets',
    useroriginalstimeline: 'UserOriginalsTimeline',
    userbyscreenname: 'UserByScreenName',
    bookmarks: 'Bookmarks',
    bookmarksearchtimeline: 'BookmarkSearchTimeline',
    likes: 'Likes',
    communitytweetstimeline: 'CommunityTweetsTimeline',
    // X Creator OS：X 新版网页改了名的同类查询，只读页面自己收到的响应
    homelatesttimelinequery: 'HomeLatestTimeline',
    listtimeline: 'ListLatestTweetsTimeline',
    searchbyrawquery: 'SearchTimeline',
    userrepliestimeline: 'UserTweetsAndReplies',
    bookmarktimeline: 'Bookmarks',
  };
  /* X Creator OS：新版改了名的查询不存成请求模板，自动刷新不会因此多发一种请求 */
  const NO_TPL_RE = /\/(?:HomeLatestTimelineQuery|CachedFocalTweetQuery)(?:[/?]|$)/i;
  const SAVE_TIMELINE_TPL_OPS = new Set(['HomeTimeline', 'HomeLatestTimeline', 'UserTweets', 'UserOriginalsTimeline', 'UserByScreenName']);
  const CTX_OP_CANONICAL = {
    tweetdetail: 'TweetDetail',
    tweetresultbyrestid: 'TweetResultByRestId',
    cachedfocaltweetquery: 'TweetResultByRestId', // X 新版网页
    notificationstimeline: 'NotificationsTimeline',
  };
  const SAVE_CTX_TPL_OPS = new Set(['TweetDetail', 'TweetResultByRestId', 'NotificationsTimeline']);
  let capturedCreateTweet = null;
  const DEFAULT_GQL_FEATURES = {
    rweb_tipjar_consumption_enabled: true,
    responsive_web_graphql_exclude_directive_enabled: true,
    verified_phone_label_enabled: false,
    creator_subscriptions_tweet_preview_api_enabled: true,
    responsive_web_graphql_timeline_navigation_enabled: true,
    responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
    communities_web_enable_tweet_community_results_fetch: true,
    c9s_tweet_anatomy_moderator_badge_enabled: true,
    articles_preview_enabled: true,
    responsive_web_edit_tweet_api_enabled: true,
    graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
    responsive_web_grok_show_grok_translated_post: true,
    view_counts_everywhere_api_enabled: true,
    longform_notetweets_consumption_enabled: true,
    responsive_web_twitter_article_tweet_consumption_enabled: true,
    tweet_awards_web_tipping_enabled: false,
    creator_subscriptions_quote_tweet_preview_enabled: false,
    freedom_of_speech_not_reach_fetch_enabled: true,
    standardized_nudges_misinfo: true,
    tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
    rweb_video_timestamps_enabled: true,
    longform_notetweets_rich_text_read_enabled: true,
    longform_notetweets_inline_media_enabled: true,
    responsive_web_enhance_cards_enabled: false,
    hidden_profile_subscriptions_enabled: true,
    subscriptions_verification_info_is_identity_verified_enabled: true,
    subscriptions_verification_info_verified_since_enabled: true,
    highlights_tweets_tab_ui_enabled: true,
    responsive_web_twitter_article_notes_tab_enabled: true,
    subscriptions_feature_can_gift_premium: true,
    profile_label_improvements_pcf_label_in_post_enabled: true,
    rweb_video_screen_enabled: false,
  };
  const KEEP_HEADERS = new Set([
    'authorization',
    'content-type',
    'x-twitter-active-user',
    'x-twitter-auth-type',
    'x-twitter-client-language',
  ]);
  let lastAuth = null;
  let mainReady = false;
  const earlyQueue = [];
  const seenGqlOps = new Set();

  function parseXUrl(rawUrl) {
    if (!rawUrl) return null;
    try {
      const u = new URL(String(rawUrl), location.origin);
      const h = u.hostname.toLowerCase();
      if (!ALLOWED_X_HOSTS.has(h) && !h.endsWith('.x.com') && !h.endsWith('.twitter.com')) return null;
      return u;
    } catch (e) {
      return null;
    }
  }

  function extractGqlInfo(rawUrl) {
    const u = parseXUrl(rawUrl);
    if (!u) return null;
    const m = GQL_PATH_RE.exec(u.pathname);
    if (!m) return null;
    return { opName: m[1], host: u.hostname.toLowerCase() };
  }

  function matchTimelineOp(url) {
    const gql = extractGqlInfo(url);
    if (!gql) return null;
    return TIMELINE_OP_CANONICAL[gql.opName.toLowerCase()] || null;
  }

  function matchContextOp(url) {
    const gql = extractGqlInfo(url);
    if (gql) {
      const low = gql.opName.toLowerCase();
      if (CTX_OP_CANONICAL[low]) return CTX_OP_CANONICAL[low];
      if (low.startsWith('notifications')) return gql.opName;
    }
    const u = parseXUrl(url);
    if (u && NOTIFICATIONS_REST_RE.test(u.pathname)) return 'NotificationsRest';
    return null;
  }

  function forwardTweetCtx(url, body, tpl, op) {
    if (!op || !body) return;
    postCapture({
      source: TWEET_CTX_CAPTURE_MSG,
      op,
      url: String(url),
      body,
      tpl: SAVE_CTX_TPL_OPS.has(op) && !NO_TPL_RE.test(String(url)) ? (tpl || null) : null,
    });
  }

  function readHeaderValue(raw, targetName) {
    if (!raw) return null;
    const lkTarget = targetName.toLowerCase();
    if (typeof Headers !== 'undefined' && raw instanceof Headers) return raw.get(targetName);
    if (Array.isArray(raw)) {
      for (const pair of raw) {
        if (Array.isArray(pair) && pair.length >= 2 && String(pair[0]).toLowerCase() === lkTarget) return String(pair[1]);
      }
      return null;
    }
    if (typeof raw === 'object') {
      for (const k of Object.keys(raw)) {
        if (k.toLowerCase() === lkTarget && raw[k]) return String(raw[k]);
      }
    }
    return null;
  }

  function captureGrokTxHeader(url, rawHeaders) {
    if (!url) return;
    const s = String(url);
    const gql = extractGqlInfo(s);
    if (gql && gql.opName && gql.opName.toLowerCase() === 'grokaccountjwtquery') {
      const qm = /\/graphql\/([^/]+)\//.exec(s);
      if (qm && qm[1]) window.__xguruGrokJwtQueryId = qm[1];
    }
    if (!GROK_ADD_RE.test(s)) return;
    const tx = readHeaderValue(rawHeaders, 'x-client-transaction-id');
    if (typeof tx === 'string' && tx.length > 16) {
      window.__xguruCapturedGrokTxId = tx;
    }
  }

  function parseUserByScreenName(rawText) {
    try {
      const json = JSON.parse(rawText);
      const res = json && json.data && json.data.user && json.data.user.result;
      if (!res || res.__typename === 'UserUnavailable') return null;
      const legacy = res.legacy || {};
      const core = res.core || {};
      const avatar = (res.avatar && (res.avatar.image_url || res.avatar.imageUrl)) ||
        legacy.profile_image_url_https || legacy.profile_image_url || '';
      return {
        userId: String(res.rest_id || res.id || ''),
        handle: String(legacy.screen_name || core.screen_name || '').trim(),
        name: String(legacy.name || core.name || '').trim(),
        avatar: typeof avatar === 'string' && avatar.startsWith('http') ? avatar : '',
        followers: Number(legacy.followers_count) || 0,
      };
    } catch (e) {
      return null;
    }
  }

  function forwardTimeline(url, body, tpl, op, rateRemaining, rateReset, fromReplay) {
    if (!op || !body) return;
    postCapture({
      source: TIMELINE_CAPTURE_MSG,
      op,
      url: String(url),
      body,
      tpl: SAVE_TIMELINE_TPL_OPS.has(op) && !NO_TPL_RE.test(String(url)) ? (tpl || null) : null,
      rateRemaining: rateRemaining != null ? Number(rateRemaining) : null,
      rateReset: rateReset != null ? Number(rateReset) : null,
      fromReplay: !!fromReplay,
    });
  }

  function matchOp(url) {
    const gql = extractGqlInfo(url);
    if (gql) {
      const canon = WATCH_OP_CANONICAL[gql.opName.toLowerCase()];
      if (canon) return canon;
      if (VIEWER_GQL_RE.test(gql.opName)) return 'viewerProfile';
    }
    if (ACCOUNT_SETTINGS_RE.test(String(url || ''))) return 'accountSettings';
    if (OCR_JFAPI.test(url)) return 'ocrApi';
    if (OCR_PATH.test(location.pathname) && OCR_API.test(url)) return 'ocrApi';
    return null;
  }

  function reportUnmatchedGql(url, method) {
    try {
      if (!ANALYTICS_OR_CREATOR_PATH.test(location.pathname)) return;
      const info = extractGqlInfo(url);
      if (!info) return;
      if (WATCH_OP_CANONICAL[info.opName.toLowerCase()] || IGNORE_GQL_LOG_OPS.has(info.opName)) return;
      const key = `${location.pathname}|${info.host}|${info.opName}`;
      if (seenGqlOps.has(key)) return;
      if (seenGqlOps.size >= 40) return;
      seenGqlOps.add(key);
      window.postMessage(
        {
          source: GQL_SEEN_MSG,
          opName: info.opName,
          host: info.host,
          method: method || 'GET',
          path: location.pathname,
        },
        location.origin
      );
    } catch (e) { /* 不影响页面 */ }
  }

  function isReplayableUrl(op, url) {
    if (!url) return false;
    if (op === 'ocrApi') return OCR_API.test(url);
    if (!REPLAYABLE_OPS.has(op)) return false;
    const gql = extractGqlInfo(url);
    return !!(gql && WATCH_OP_CANONICAL[gql.opName.toLowerCase()] === op);
  }

  function pickHeaders(raw) {
    const out = {};
    if (!raw) return out;
    if (typeof Headers !== 'undefined' && raw instanceof Headers) {
      raw.forEach((v, k) => {
        const lk = String(k).toLowerCase();
        if (KEEP_HEADERS.has(lk)) out[lk] = String(v);
      });
      return out;
    }
    if (Array.isArray(raw)) {
      for (const pair of raw) {
        if (!Array.isArray(pair) || pair.length < 2) continue;
        const lk = String(pair[0]).toLowerCase();
        if (KEEP_HEADERS.has(lk)) out[lk] = String(pair[1]);
      }
      return out;
    }
    if (typeof raw === 'object') {
      for (const k of Object.keys(raw)) {
        const lk = String(k).toLowerCase();
        if (KEEP_HEADERS.has(lk)) out[lk] = String(raw[k]);
      }
    }
    return out;
  }

  function captureAuthFromHeaders(raw) {
    if (!raw) return;
    if (typeof Headers !== 'undefined' && raw instanceof Headers) {
      const a = raw.get('authorization');
      if (a) lastAuth = String(a);
      return;
    }
    if (Array.isArray(raw)) {
      for (const pair of raw) {
        if (Array.isArray(pair) && pair.length >= 2 && String(pair[0]).toLowerCase() === 'authorization' && pair[1]) {
          lastAuth = String(pair[1]);
        }
      }
      return;
    }
    if (typeof raw === 'object') {
      for (const k of Object.keys(raw)) {
        if (String(k).toLowerCase() === 'authorization' && raw[k]) lastAuth = String(raw[k]);
      }
    }
  }

  function readCt0() {
    const m = /(?:^|;\s*)ct0=([^;]+)/.exec(document.cookie || '');
    return m ? decodeURIComponent(m[1]) : null;
  }

  function bytesToBase64(buf) {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 8192) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    }
    return btoa(bin);
  }

  function flushEarlyQueue() {
    while (earlyQueue.length) {
      window.postMessage(earlyQueue.shift(), location.origin);
    }
  }

  function postCapture(payload) {
    if (!mainReady) {
      if (earlyQueue.length >= 30) earlyQueue.shift();
      earlyQueue.push(payload);
      return;
    }
    window.postMessage(payload, location.origin);
  }

  function readNodeAvatar(node) {
    if (!node || typeof node !== 'object') return undefined;
    const raw = node.profile_image_url_https ||
      (node.avatar && (node.avatar.image_url || node.avatar.imageUrl)) ||
      node.profile_image_url || '';
    return typeof raw === 'string' && raw.startsWith('https://pbs.twimg.com/') ? raw : undefined;
  }

  function findViewerNode(node, depth) {
    if (!node || typeof node !== 'object' || depth > 5) return null;
    if (Array.isArray(node)) {
      for (let i = 0; i < Math.min(node.length, 10); i++) {
        const hit = findViewerNode(node[i], depth + 1);
        if (hit) return hit;
      }
      return null;
    }
    const rawSn = typeof node.screen_name === 'string'
      ? node.screen_name
      : (typeof node.screenName === 'string' ? node.screenName : '');
    const sn = rawSn.trim();
    if (/^[A-Za-z0-9_]{1,15}$/.test(sn)) {
      const rawName = typeof node.name === 'string' ? node.name.trim() : '';
      return { screen_name: sn, name: rawName || undefined, avatar: readNodeAvatar(node) };
    }
    for (const k of Object.keys(node)) {
      const v = node[k];
      if (v && typeof v === 'object') {
        const hit = findViewerNode(v, depth + 1);
        if (hit) {
          if (!hit.avatar) hit.avatar = readNodeAvatar(node);
          if (!hit.name && typeof node.name === 'string' && node.name.trim()) hit.name = node.name.trim();
          return hit;
        }
      }
    }
    return null;
  }

  function extractViewerProfile(rawText) {
    try {
      const obj = JSON.parse(rawText);
      const hit = findViewerNode(obj, 0);
      return hit ? JSON.stringify(hit) : null;
    } catch (e) {
      return null;
    }
  }

  /** round：自动同步那一轮的编号，main.js 攒齐一轮再核对归属；页面自己的请求没有 */
  function forward(url, body, tpl, forcedOp, encoding, fromReplay, round) {
    const op = forcedOp || matchOp(url);
    if (!op || !body) return;
    let safeBody = body;
    let safeTpl = tpl || null;
    if (op === 'accountSettings' || op === 'viewerProfile') {
      safeBody = extractViewerProfile(body);
      if (!safeBody) return;
      safeTpl = null;
    }
    postCapture({
      source: TAG,
      op,
      url: String(url),
      body: safeBody,
      encoding: encoding || 'text',
      fromReplay: !!fromReplay,
      round: round || 0,
      tpl: safeTpl,
    });
  }

  const origFetch = window.fetch;
  window.__xguruOrigFetch = origFetch;
  window.__xguruGetAuth = () => lastAuth;
  window.fetch = function (input, init) {
    const p = origFetch.apply(this, arguments);
    try {
      const isReq = typeof Request !== 'undefined' && input instanceof Request;
      if (isReq) captureAuthFromHeaders(input.headers);
      if (init && init.headers) captureAuthFromHeaders(init.headers);
      const url = typeof input === 'string' ? input : input && input.url;
      if (url) {
        if (isReq) captureGrokTxHeader(String(url), input.headers);
        if (init && init.headers) captureGrokTxHeader(String(url), init.headers);
      }
      const method = ((init && init.method) || (isReq && input.method) || 'GET').toUpperCase();
      const op = url ? matchOp(String(url)) : null;
      const tlOp = !op && url ? matchTimelineOp(String(url)) : null;
      const ctxOp = !op && !tlOp && url ? matchContextOp(String(url)) : null;
      if (op) {
        const headers = Object.assign(
          {},
          isReq ? pickHeaders(input.headers) : {},
          init && init.headers ? pickHeaders(init.headers) : {}
        );
        const body = init && typeof init.body === 'string' ? init.body : null;
        const tpl = (op === 'accountSettings' || op === 'viewerProfile') ? null : { url: String(url), method, headers, body };
        if (op === 'ocrApi' && OCR_JFAPI.test(String(url))) {
          p.then((res) => res.clone().arrayBuffer().then((buf) => forward(url, bytesToBase64(buf), tpl, op, 'base64'))).catch(() => {});
        } else {
          p.then((res) => res.clone().text().then((t) => forward(url, t, tpl, op, 'text'))).catch(() => {});
        }
      } else if (tlOp) {
        const headers = Object.assign(
          {},
          isReq ? pickHeaders(input.headers) : {},
          init && init.headers ? pickHeaders(init.headers) : {}
        );
        const body = init && typeof init.body === 'string' ? init.body : null;
        const tpl = SAVE_TIMELINE_TPL_OPS.has(tlOp) ? { url: String(url), method, headers, body } : null;
        p.then((res) => {
          if (!res || !res.ok) return;
          const rem = res.headers && res.headers.get ? res.headers.get('x-rate-limit-remaining') : null;
          const rst = res.headers && res.headers.get ? res.headers.get('x-rate-limit-reset') : null;
          return res.clone().text().then((t) => forwardTimeline(url, t, tpl, tlOp, rem, rst, false));
        }).catch(() => {});
      } else if (ctxOp) {
        const headers = Object.assign(
          {},
          isReq ? pickHeaders(input.headers) : {},
          init && init.headers ? pickHeaders(init.headers) : {}
        );
        const body = init && typeof init.body === 'string' ? init.body : null;
        const tpl = SAVE_CTX_TPL_OPS.has(ctxOp) ? { url: String(url), method, headers, body } : null;
        p.then((res) => {
          if (!res || !res.ok) return;
          return res.clone().text().then((t) => forwardTweetCtx(url, t, tpl, ctxOp));
        }).catch(() => {});
      } else if (url) {
        const gInfo = extractGqlInfo(String(url));
        if (gInfo && gInfo.opName && gInfo.opName.toLowerCase() === 'createtweet' && method === 'POST' && init && typeof init.body === 'string') {
          try {
            const bodyObj = JSON.parse(init.body);
            const u = parseXUrl(String(url));
            const qm = u && /\/graphql\/([^/]+)\//.exec(u.pathname);
            if (qm) {
              capturedCreateTweet = {
                queryId: qm[1],
                origin: u.origin,
                prefix: u.pathname.startsWith('/i/api/') ? '/i/api/graphql' : '/graphql',
                features: bodyObj && bodyObj.features && typeof bodyObj.features === 'object' ? bodyObj.features : null,
              };
            }
          } catch (e) { /* 忽略模板解析失败 */ }
        }
        reportUnmatchedGql(String(url), method);
      }
    } catch (e) {
      /* 不影响页面 */
    }
    return p;
  };

  const origOpen = XMLHttpRequest.prototype.open;
  const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url) {
    try {
      const sUrl = url ? String(url) : '';
      const mUpper = String(method || 'GET').toUpperCase();
      const op = sUrl ? matchOp(sUrl) : null;
      const tlOp = !op && sUrl ? matchTimelineOp(sUrl) : null;
      const ctxOp = !op && !tlOp && sUrl ? matchContextOp(sUrl) : null;
      if (op) {
        this.__xguru = { op, url: sUrl, method: mUpper, headers: {}, body: null };
        this.addEventListener('load', () => {
          try {
            const tpl = (op === 'accountSettings' || op === 'viewerProfile') ? null : (this.__xguru || null);
            if (this.responseType === '' || this.responseType === 'text') forward(sUrl, this.responseText, tpl, op, 'text');
            else if (this.responseType === 'json') forward(sUrl, JSON.stringify(this.response), tpl, op, 'text');
            else if (this.responseType === 'arraybuffer' && this.response instanceof ArrayBuffer) {
              forward(sUrl, bytesToBase64(this.response), tpl, op, 'base64');
            } else if (this.responseType === 'blob' && op === 'ocrApi' && this.response && typeof this.response.arrayBuffer === 'function') {
              this.response.arrayBuffer().then((buf) => forward(sUrl, bytesToBase64(buf), tpl, op, 'base64')).catch(() => {});
            }
          } catch (e) {
            /* 忽略 */
          }
        });
      } else if (tlOp) {
        this.__xguru = { op: tlOp, isTimeline: true, url: sUrl, method: mUpper, headers: {}, body: null };
        this.addEventListener('load', () => {
          try {
            if (this.status < 200 || this.status >= 300) return;
            const tpl = SAVE_TIMELINE_TPL_OPS.has(tlOp) ? { url: sUrl, method: mUpper, headers: this.__xguru.headers, body: this.__xguru.body } : null;
            const rem = this.getResponseHeader && this.getResponseHeader('x-rate-limit-remaining');
            const rst = this.getResponseHeader && this.getResponseHeader('x-rate-limit-reset');
            if (this.responseType === '' || this.responseType === 'text') forwardTimeline(sUrl, this.responseText, tpl, tlOp, rem, rst, false);
            else if (this.responseType === 'json') forwardTimeline(sUrl, JSON.stringify(this.response), tpl, tlOp, rem, rst, false);
          } catch (e) { /* 忽略 */ }
        });
      } else if (ctxOp) {
        this.__xguru = { op: ctxOp, isCtx: true, url: sUrl, method: mUpper, headers: {}, body: null };
        this.addEventListener('load', () => {
          try {
            if (this.status < 200 || this.status >= 300) return;
            const tpl = SAVE_CTX_TPL_OPS.has(ctxOp) ? { url: sUrl, method: mUpper, headers: this.__xguru.headers, body: this.__xguru.body } : null;
            if (this.responseType === '' || this.responseType === 'text') forwardTweetCtx(sUrl, this.responseText, tpl, ctxOp);
            else if (this.responseType === 'json') forwardTweetCtx(sUrl, JSON.stringify(this.response), tpl, ctxOp);
          } catch (e) { /* 忽略 */ }
        });
      } else {
        this.__xguru = GROK_ADD_RE.test(sUrl) ? { grokUrl: sUrl, headers: {} } : null;
        if (sUrl) {
          captureGrokTxHeader(sUrl, null);
          reportUnmatchedGql(sUrl, mUpper);
        }
      }
    } catch (e) {
      /* 忽略 */
    }
    return origOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    try {
      if (name) {
        const lk = String(name).toLowerCase();
        if (lk === 'authorization' && value) lastAuth = String(value);
        if (lk === 'x-client-transaction-id' && this.__xguru && this.__xguru.grokUrl && String(value || '').length > 16) {
          window.__xguruCapturedGrokTxId = String(value);
        }
        if (this.__xguru && KEEP_HEADERS.has(lk)) this.__xguru.headers[lk] = String(value);
      }
    } catch (e) {
      /* 忽略 */
    }
    return origSetHeader.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function (body) {
    try {
      if (this.__xguru && typeof body === 'string') this.__xguru.body = body;
    } catch (e) {
      /* 忽略 */
    }
    return origSend.apply(this, arguments);
  };

  function findWebpackOp(opName) {
    const chunk = window.webpackChunk_twitter_responsive_web;
    if (!Array.isArray(chunk)) return null;
    const needle = `operationName:"${opName}"`;
    for (const entry of chunk) {
      const mods = entry && entry[1];
      if (!mods || typeof mods !== 'object') continue;
      for (const id of Object.keys(mods)) {
        const fn = mods[id];
        if (typeof fn !== 'function') continue;
        if (!String(fn).includes(needle)) continue;
        const m = {};
        try {
          fn(m);
          if (m.exports && m.exports.queryId) return m.exports;
        } catch (e) { /* 忽略 */ }
      }
    }
    return null;
  }

  function findResourceOp(opName) {
    if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') return null;
    try {
      const entries = performance.getEntriesByType('resource') || [];
      for (let i = entries.length - 1; i >= 0; i--) {
        const raw = entries[i] && entries[i].name;
        const info = extractGqlInfo(raw);
        if (!info || info.opName.toLowerCase() !== String(opName).toLowerCase()) continue;
        const u = parseXUrl(raw);
        const queryIdMatch = /\/graphql\/([^/]+)\//.exec(u.pathname);
        if (!queryIdMatch) continue;
        const features = {};
        const fieldToggles = {};
        try {
          const f = JSON.parse(u.searchParams.get('features') || '{}');
          if (f && typeof f === 'object') Object.assign(features, f);
        } catch (e) { /* 忽略 */ }
        try {
          const ft = JSON.parse(u.searchParams.get('fieldToggles') || '{}');
          if (ft && typeof ft === 'object') Object.assign(fieldToggles, ft);
        } catch (e) { /* 忽略 */ }
        return {
          queryId: queryIdMatch[1],
          origin: u.origin,
          prefix: u.pathname.startsWith('/i/api/') ? '/i/api/graphql' : '/graphql',
          metadata: { featureSwitches: Object.keys(features), fieldToggles: Object.keys(fieldToggles) },
        };
      }
    } catch (e) { /* 忽略 */ }
    return null;
  }

  let lastEmittedPath = location.pathname;
  function notifyRouteChange() {
    try {
      if (location.pathname === lastEmittedPath) return;
      lastEmittedPath = location.pathname;
      window.postMessage({ source: ROUTE_MSG, pathname: lastEmittedPath }, location.origin);
    } catch (e) { /* 不影响页面 */ }
  }

  for (const fnName of ['pushState', 'replaceState']) {
    try {
      const orig = history[fnName];
      if (typeof orig === 'function') {
        history[fnName] = function () {
          const ret = orig.apply(this, arguments);
          notifyRouteChange();
          return ret;
        };
      }
    } catch (e) { /* 不影响页面 */ }
  }
  window.addEventListener('popstate', notifyRouteChange);
  setTimeout(() => {
    if (!mainReady) {
      mainReady = true;
      flushEarlyQueue();
    }
  }, 2000);

  function ensureGrokTranslationFeatures(u) {
    if (!u || !u.searchParams) return;
    const raw = u.searchParams.get('features');
    if (!raw) return;
    try {
      const feats = JSON.parse(raw);
      if (feats && typeof feats === 'object' && !Array.isArray(feats)) {
        feats.responsive_web_grok_show_grok_translated_post = true;
        feats.graphql_is_translatable_rweb_tweet_is_translatable_enabled = true;
        u.searchParams.set('features', JSON.stringify(feats));
      }
    } catch (e) { /* 保留原 features */ }
  }

  window.__xguruFindGqlOp = (opName) => findResourceOp(opName) || findWebpackOp(opName);

  async function buildGqlRequestUrl(opName, variables, savedTpl) {
    const varsJson = JSON.stringify(variables || {});
    if (savedTpl && savedTpl.url && parseXUrl(savedTpl.url)) {
      const u = parseXUrl(savedTpl.url);
      if (u) {
        u.searchParams.set('variables', varsJson);
        ensureGrokTranslationFeatures(u);
        return { url: u.toString(), headers: pickHeaders(savedTpl.headers) };
      }
    }
    const opMeta = findResourceOp(opName) || findWebpackOp(opName);
    if (!opMeta || !opMeta.queryId) return null;
    const features = Object.assign({}, DEFAULT_GQL_FEATURES);
    const featureKeys = (opMeta.metadata && opMeta.metadata.featureSwitches) || [];
    for (const k of featureKeys) {
      if (!Object.prototype.hasOwnProperty.call(features, k)) features[k] = true;
    }
    const fieldToggles = {};
    const toggleKeys = (opMeta.metadata && opMeta.metadata.fieldToggles) || [];
    for (const k of toggleKeys) fieldToggles[k] = false;
    const q = new URLSearchParams({
      variables: varsJson,
      features: JSON.stringify(features),
    });
    if (Object.keys(fieldToggles).length) q.set('fieldToggles', JSON.stringify(fieldToggles));
    const prefix = (opMeta.origin || location.origin) + (opMeta.prefix || '/i/api/graphql');
    return { url: `${prefix}/${opMeta.queryId}/${opName}?${q}`, headers: {} };
  }

  function xhrRequest(url, method, headers, body) {
    return new Promise((resolve, reject) => {
      try {
        const xhr = new XMLHttpRequest();
        origOpen.call(xhr, method, url, true);
        xhr.withCredentials = true;
        xhr.timeout = 18000;
        for (const k of Object.keys(headers || {})) {
          if (headers[k] != null) origSetHeader.call(xhr, k, String(headers[k]));
        }
        xhr.addEventListener('load', () => {
          resolve({
            ok: xhr.status >= 200 && xhr.status < 300,
            status: xhr.status,
            text: typeof xhr.responseText === 'string' ? xhr.responseText : '',
            rateRemaining: xhr.getResponseHeader('x-rate-limit-remaining'),
            rateReset: xhr.getResponseHeader('x-rate-limit-reset'),
          });
        });
        xhr.addEventListener('error', () => reject(new Error('network_error')));
        xhr.addEventListener('timeout', () => reject(new Error('timeout')));
        origSend.call(xhr, body && method !== 'GET' && method !== 'HEAD' ? body : null);
      } catch (e) {
        reject(e);
      }
    });
  }

  function readLangCookie() {
    try {
      const ck = typeof document !== 'undefined' && typeof document.cookie === 'string' ? document.cookie : '';
      const m = ck.match(/(?:^|;\s*)lang=([^;]+)/);
      return m && m[1] ? decodeURIComponent(m[1].trim()) : '';
    } catch (e) {
      return '';
    }
  }

  function resolveClientLang(targetLang) {
    const t = String(targetLang || '').trim().toLowerCase();
    if (t === 'zh' || t === 'zh-cn') return 'zh-cn';
    if (t === 'en') return 'en';
    const docLang = typeof document !== 'undefined' && document.documentElement && document.documentElement.lang
      ? String(document.documentElement.lang).trim()
      : '';
    if (docLang) return /^zh/i.test(docLang) ? 'zh-cn' : docLang;
    const ckLang = readLangCookie();
    if (ckLang) return /^zh/i.test(ckLang) ? 'zh-cn' : ckLang;
    const nav = typeof navigator !== 'undefined' && navigator.language ? String(navigator.language).trim() : '';
    return nav || 'zh-cn';
  }

  async function callXJson(reqSpec, methodOverride, bodyOverride, targetLang) {
    const ct0 = readCt0();
    const useAuth = (reqSpec.headers && reqSpec.headers.authorization) || lastAuth || DEFAULT_BEARER;
    if (!ct0) return { ok: false, status: 401, error: 'no_ct0' };
    const u = parseXUrl(reqSpec.url);
    if (!u) return { ok: false, status: 0, error: 'bad_url' };
    const method = (methodOverride || reqSpec.method || 'GET').toUpperCase();
    const headers = Object.assign({}, pickHeaders(reqSpec.headers), {
      authorization: useAuth,
      'x-csrf-token': ct0,
      'x-twitter-active-user': 'yes',
      'x-twitter-auth-type': 'OAuth2Session',
      'x-twitter-client-language': resolveClientLang(targetLang),
    });
    if (window.__xguruXct && typeof window.__xguruXct.generateTxId === 'function') {
      try {
        headers['x-client-transaction-id'] = await window.__xguruXct.generateTxId(method, u.pathname);
      } catch (e) { /* 忽略签名降级 */ }
    }
    const body = bodyOverride !== undefined ? bodyOverride : reqSpec.body;
    return xhrRequest(reqSpec.url, method, headers, body);
  }

  /* 接收插件的同源只读同步指令与文章标题回填请求 */
  window.addEventListener('message', async (ev) => {
    if (ev.source !== window || !ev.data) return;
    if (ev.data.source === READY_MSG) {
      mainReady = true;
      flushEarlyQueue();
      return;
    }
    if (ev.data.source === RADAR_SYNC_REQ) {
      const { id, tpl, op, targetLang } = ev.data;
      const reply = (payload) => window.postMessage(Object.assign({ source: RADAR_SYNC_DONE, id }, payload), location.origin);
      try {
        const useOp = op || 'HomeTimeline';
        let reqSpec = tpl && tpl.url && parseXUrl(tpl.url) ? Object.assign({}, tpl) : null;
        if (reqSpec) {
          const ru = parseXUrl(reqSpec.url);
          if (ru) {
            ensureGrokTranslationFeatures(ru);
            reqSpec.url = ru.toString();
          }
        }
        if (!reqSpec) {
          reqSpec = await buildGqlRequestUrl(useOp, {
            count: 20,
            includePromotedContent: true,
            latestControlAvailable: true,
            requestContext: 'launch',
            withCommunity: true,
          }, null);
        }
        if (!reqSpec) {
          reply({ ok: false, status: 0, reason: 'no_template' });
          return;
        }
        const res = await callXJson(reqSpec, undefined, undefined, targetLang);
        if (res.ok && res.text) {
          forwardTimeline(reqSpec.url, res.text, reqSpec, useOp, res.rateRemaining, res.rateReset, true);
        }
        reply({
          ok: res.ok,
          status: res.status,
          rateRemaining: res.rateRemaining != null ? Number(res.rateRemaining) : null,
          rateReset: res.rateReset != null ? Number(res.rateReset) : null,
        });
      } catch (e) {
        reply({ ok: false, status: 0, reason: 'network_error' });
      }
      return;
    }
    if (ev.data.source === TWEET_CTX_REQ) {
      const { id, tweetId, parentTweetId, templates, targetLang } = ev.data;
      const reply = (payload) => window.postMessage(Object.assign({ source: TWEET_CTX_DONE, id }, payload), location.origin);
      try {
        let lastStatus = 0;
        let reason = 'no_template';
        if (tweetId) {
          const detailSpec = await buildGqlRequestUrl('TweetDetail', {
            focalTweetId: String(tweetId),
            with_rux_injections: false,
            rankingMode: 'Relevance',
            includePromotedContent: false,
            withCommunity: true,
            withQuickPromoteEligibilityTweetFields: true,
            withBirdwatchNotes: true,
            withVoice: true,
          }, templates && templates.TweetDetail);
          if (detailSpec) {
            const dRes = await callXJson(detailSpec, 'GET', undefined, targetLang);
            lastStatus = dRes.status || 0;
            if (dRes.ok && dRes.text) {
              reply({ ok: true, status: dRes.status, op: 'TweetDetail', body: dRes.text, tpl: detailSpec });
              return;
            }
            reason = `http_${lastStatus}`;
          }
        }
        if (parentTweetId) {
          const restSpec = await buildGqlRequestUrl('TweetResultByRestId', {
            tweetId: String(parentTweetId),
            withCommunity: false,
            includePromotedContent: false,
            withVoice: false,
          }, templates && templates.TweetResultByRestId);
          if (restSpec) {
            const rRes = await callXJson(restSpec, 'GET', undefined, targetLang);
            lastStatus = rRes.status || lastStatus;
            if (rRes.ok && rRes.text) {
              reply({ ok: true, status: rRes.status, op: 'TweetResultByRestId', body: rRes.text, tpl: restSpec });
              return;
            }
            reason = `http_${rRes.status || 0}`;
          }
        }
        reply({ ok: false, status: lastStatus, reason });
      } catch (e) {
        reply({ ok: false, status: 0, reason: 'network_error' });
      }
      return;
    }
    if (ev.data.source === RG_FETCH_REQ) {
      const { id, templates, targetLang } = ev.data;
      const reply = (payload) => window.postMessage(Object.assign({ source: RG_FETCH_DONE, id }, payload), location.origin);
      try {
        let lastStatus = 0;
        const restUrl = `${location.origin}/i/api/2/notifications/mentions.json?include_profile_interstitial_type=1&include_blocking=1&include_blocked_by=1&include_followed_by=1&include_want_retweets=1&include_mute_edge=1&include_can_dm=1&include_can_media_tag=1&include_ext_is_blue_verified=1&include_ext_verified_type=1&include_ext_profile_image_shape=1&skip_status=1&cards_platform=Web-12&include_cards=1&include_ext_alt_text=true&include_ext_limited_action_results=true&include_quote_count=true&include_reply_count=1&tweet_mode=extended&include_ext_views=true&count=40`;
        const restRes = await callXJson({ url: restUrl, headers: {} }, 'GET', undefined, targetLang);
        lastStatus = restRes.status || 0;
        if (restRes.ok && restRes.text && restRes.text.length > 20) {
          reply({
            ok: true,
            status: restRes.status,
            op: 'NotificationsRest',
            body: restRes.text,
            rateRemaining: restRes.rateRemaining != null ? Number(restRes.rateRemaining) : null,
            rateReset: restRes.rateReset != null ? Number(restRes.rateReset) : null,
          });
          return;
        }
        const ntSpec = await buildGqlRequestUrl('NotificationsTimeline', {
          timeline_type: 'Mentions',
          count: 40,
        }, templates && templates.NotificationsTimeline);
        if (ntSpec) {
          const ntRes = await callXJson(ntSpec, 'GET', undefined, targetLang);
          lastStatus = ntRes.status || lastStatus;
          if (ntRes.ok && ntRes.text) {
            reply({
              ok: true,
              status: ntRes.status,
              op: 'NotificationsTimeline',
              body: ntRes.text,
              rateRemaining: ntRes.rateRemaining != null ? Number(ntRes.rateRemaining) : null,
              rateReset: ntRes.rateReset != null ? Number(ntRes.rateReset) : null,
            });
            return;
          }
        }
        reply({ ok: false, status: lastStatus, reason: lastStatus ? `http_${lastStatus}` : 'no_notifications_endpoint' });
      } catch (e) {
        reply({ ok: false, status: 0, reason: 'network_error' });
      }
      return;
    }
    if (ev.data.source === RG_SEND_REQ) {
      const { id, replyToId, text, targetLang } = ev.data;
      const reply = (payload) => window.postMessage(Object.assign({ source: RG_SEND_DONE, id, replyToId }, payload), location.origin);
      if (!ALLOW_API_POSTING) {
        reply({ ok: false, status: 0, error: 'api_posting_disabled' });
        return;
      }
      try {
        const cleanText = String(text || '').trim();
        const inReplyTo = String(replyToId || '').trim();
        if (!cleanText || !inReplyTo) {
          reply({ ok: false, status: 400, error: 'missing_params' });
          return;
        }
        const opMeta = capturedCreateTweet || findWebpackOp('CreateTweet') || findResourceOp('CreateTweet');
        if (!opMeta || !opMeta.queryId) {
          reply({ ok: false, status: 0, error: 'no_create_tweet_op' });
          return;
        }
        const features = Object.assign({}, DEFAULT_GQL_FEATURES, (opMeta.features && typeof opMeta.features === 'object') ? opMeta.features : {});
        const featureKeys = (opMeta.metadata && opMeta.metadata.featureSwitches) || [];
        for (const k of featureKeys) {
          if (!Object.prototype.hasOwnProperty.call(features, k)) features[k] = true;
        }
        const prefix = (opMeta.origin || location.origin) + (opMeta.prefix || '/i/api/graphql');
        const url = `${prefix}/${opMeta.queryId}/CreateTweet`;
        const payload = {
          variables: {
            tweet_text: cleanText,
            reply: {
              in_reply_to_tweet_id: inReplyTo,
              exclude_reply_user_ids: [],
            },
            dark_request: false,
            media: {
              media_entities: [],
              possibly_sensitive: false,
            },
            semantic_annotation_ids: [],
          },
          features,
          queryId: opMeta.queryId,
        };
        const res = await callXJson({ url, headers: { 'content-type': 'application/json' } }, 'POST', JSON.stringify(payload), targetLang);
        if (!res.ok) {
          let errMsg = `http_${res.status || 0}`;
          try {
            const j = JSON.parse(res.text || '{}');
            if (j && Array.isArray(j.errors) && j.errors[0] && j.errors[0].message) {
              errMsg = String(j.errors[0].message);
            }
          } catch (e) { /* 保留状态码 */ }
          reply({
            ok: false,
            status: res.status || 0,
            rateLimited: res.status === 429 || Number(res.rateRemaining) === 0,
            error: errMsg,
          });
          return;
        }
        let postedId = '';
        let apiErr = '';
        try {
          const j = JSON.parse(res.text || '{}');
          if (Array.isArray(j.errors) && j.errors[0] && j.errors[0].message && !(j.data && j.data.create_tweet)) {
            apiErr = String(j.errors[0].message);
          }
          const twRes = j && j.data && j.data.create_tweet && j.data.create_tweet.tweet_results && j.data.create_tweet.tweet_results.result;
          if (twRes && twRes.rest_id) postedId = String(twRes.rest_id);
        } catch (e) { /* 忽略解析细节 */ }
        if (apiErr) {
          reply({ ok: false, status: res.status || 200, error: apiErr });
          return;
        }
        reply({ ok: true, status: res.status || 200, tweetId: postedId });
      } catch (e) {
        reply({ ok: false, status: 0, error: (e && e.message) || 'network_error' });
      }
      return;
    }
    if (ev.data.source === BM_FETCH_REQ) {
      const { id, handle, userId: initUserId, templates, targetLang } = ev.data;
      const reply = (payload) => window.postMessage(Object.assign({ source: BM_FETCH_DONE, id, handle }, payload), location.origin);
      try {
        let userId = initUserId ? String(initUserId) : '';
        let profile = null;
        let lastRem = null;
        let lastReset = null;

        if (!userId) {
          const userSpec = await buildGqlRequestUrl('UserByScreenName', {
            screen_name: String(handle || ''),
            withSafetyModeUserFields: true,
          }, templates && templates.UserByScreenName);
          if (!userSpec) {
            reply({ ok: false, status: 0, error: '未找到用户信息查询模板，请刷新 X 后重试' });
            return;
          }
          const uRes = await callXJson(userSpec, 'GET', undefined, targetLang);
          lastRem = uRes.rateRemaining;
          lastReset = uRes.rateReset;
          if (!uRes.ok) {
            reply({
              ok: false,
              status: uRes.status,
              rateRemaining: lastRem != null ? Number(lastRem) : null,
              rateReset: lastReset != null ? Number(lastReset) : null,
              error: uRes.status === 429 ? 'rate_limited' : `HTTP ${uRes.status}`,
            });
            return;
          }
          profile = parseUserByScreenName(uRes.text);
          if (!profile || !profile.userId) {
            reply({ ok: false, status: 404, error: `未找到账号 @${handle}` });
            return;
          }
          userId = profile.userId;
        }

        let twSpec = null;
        if (!(templates && templates.UserOriginalsTimeline && !(templates && templates.UserTweets))) {
          twSpec = await buildGqlRequestUrl('UserTweets', {
            userId,
            count: 30,
            includePromotedContent: true,
            withQuickPromoteEligibilityTweetFields: true,
            withVoice: true,
            withV2Timeline: true,
          }, templates && templates.UserTweets);
        }
        if (!twSpec) {
          twSpec = await buildGqlRequestUrl('UserOriginalsTimeline', {
            userId,
            count: 30,
            includePromotedContent: true,
            withQuickPromoteEligibilityTweetFields: true,
            withVoice: true,
          }, templates && templates.UserOriginalsTimeline);
        }
        if (!twSpec) {
          reply({ ok: false, status: 0, profile, error: '未找到推文查询模板，请先浏览任意用户主页后重试' });
          return;
        }
        const tRes = await callXJson(twSpec, 'GET', undefined, targetLang);
        lastRem = tRes.rateRemaining != null ? tRes.rateRemaining : lastRem;
        lastReset = tRes.rateReset != null ? tRes.rateReset : lastReset;
        if (!tRes.ok) {
          reply({
            ok: false,
            status: tRes.status,
            profile,
            rateRemaining: lastRem != null ? Number(lastRem) : null,
            rateReset: lastReset != null ? Number(lastReset) : null,
            error: tRes.status === 429 ? 'rate_limited' : `HTTP ${tRes.status}`,
          });
          return;
        }
        reply({
          ok: true,
          status: tRes.status,
          profile,
          tweetsBody: tRes.text,
          rateRemaining: lastRem != null ? Number(lastRem) : null,
          rateReset: lastReset != null ? Number(lastReset) : null,
        });
      } catch (e) {
        reply({ ok: false, status: 0, error: (e && e.message) || 'network_error' });
      }
      return;
    }
    if (ev.data.source === FETCH_ARTICLES_REQ) {
      const reply = (payload) => window.postMessage(Object.assign({ source: FETCH_ARTICLES_DONE }, payload), location.origin);
      const { userId, auth, tpl } = ev.data;
      const useAuth = auth || lastAuth;
      const validTpl = tpl && tpl.url && parseXUrl(tpl.url) ? tpl : null;
      if (!useAuth) {
        reply({ ok: false, reason: 'no_sync_cred', status: 0 });
        return;
      }
      const ct0 = readCt0();
      if (validTpl) {
        if (!ct0) {
          reply({ ok: false, reason: 'no_ct0', status: 0 });
          return;
        }
        try {
          const headers = Object.assign({}, pickHeaders(validTpl.headers), {
            authorization: useAuth,
            'x-csrf-token': ct0,
            'x-twitter-active-user': 'yes',
            'x-twitter-auth-type': 'OAuth2Session',
          });
          const opts = { method: validTpl.method || 'GET', headers, credentials: 'include' };
          if (validTpl.body && opts.method !== 'GET' && opts.method !== 'HEAD') opts.body = validTpl.body;
          const res = await origFetch.call(window, validTpl.url, opts);
          if (res.ok) {
            const text = await res.text();
            forward(validTpl.url, text, null, matchOp(validTpl.url) || 'UserArticlesTweets');
            reply({ ok: true, status: res.status, len: text.length });
            return;
          }
        } catch (e) { /* 回退其它方式 */ }
      }
      if (!userId) {
        reply({ ok: false, reason: 'no_user_id', status: 0 });
        return;
      }
      const opMeta = findWebpackOp('UserArticlesTweets') || findResourceOp('UserArticlesTweets');
      if (!opMeta || !opMeta.queryId) {
        const hasWebpack = Array.isArray(window.webpackChunk_twitter_responsive_web);
        const chunks = hasWebpack ? window.webpackChunk_twitter_responsive_web.length : -1;
        reply({ ok: false, reason: hasWebpack ? 'no_webpack_op' : 'x_web_no_op', status: 0, chunks });
        return;
      }
      if (!ct0) {
        reply({ ok: false, reason: 'no_ct0', status: 0, queryId: opMeta.queryId });
        return;
      }
      try {
        const features = {};
        for (const k of (opMeta.metadata && opMeta.metadata.featureSwitches) || []) features[k] = true;
        const fieldToggles = {};
        for (const k of (opMeta.metadata && opMeta.metadata.fieldToggles) || []) fieldToggles[k] = false;
        const q = new URLSearchParams({
          variables: JSON.stringify({ userId: String(userId), count: 40, includePromotedContent: false, withVoice: true }),
          features: JSON.stringify(features),
          fieldToggles: JSON.stringify(fieldToggles),
        });
        const prefix = (opMeta.origin || '') + (opMeta.prefix || '/i/api/graphql');
        const url = `${prefix}/${opMeta.queryId}/UserArticlesTweets?${q}`;
        const headers = {
          authorization: useAuth,
          'x-csrf-token': ct0,
          'x-twitter-active-user': 'yes',
          'x-twitter-auth-type': 'OAuth2Session',
        };
        const res = await origFetch.call(window, url, { credentials: 'include', headers });
        if (!res.ok) {
          reply({ ok: false, reason: 'http_error', status: res.status, queryId: opMeta.queryId });
          return;
        }
        const text = await res.text();
        forward(url, text, null, 'UserArticlesTweets');
        reply({ ok: true, status: res.status, queryId: opMeta.queryId, len: text.length });
      } catch (e) {
        reply({ ok: false, reason: 'network_error', status: 0, errName: e && e.name ? String(e.name) : 'Error' });
      }
      return;
    }
    if (ev.data.source !== SYNC_REQ) return;
    const { id, templates } = ev.data;
    const synced = [];
    const failed = [];
    const timings = [];
    const ct0 = readCt0();
    const entries = (templates && typeof templates === 'object' ? Object.entries(templates) : [])
      .filter(([op, tpl]) => tpl && isReplayableUrl(op, tpl.url));
    await Promise.all(entries.map(async ([op, tpl]) => {
      const t0 = Date.now();
      try {
        const headers = Object.assign({}, pickHeaders(tpl.headers));
        if (op === 'ocrApi' && !headers.authorization && lastAuth) headers.authorization = lastAuth;
        if (ct0) headers['x-csrf-token'] = ct0;
        const opts = { method: tpl.method || 'GET', headers, credentials: 'include' };
        if (tpl.body && opts.method !== 'GET' && opts.method !== 'HEAD') opts.body = tpl.body;
        const res = await origFetch.call(window, tpl.url, opts);
        timings.push({ op, status: res.status, ms: Date.now() - t0 });
        if (!res.ok) {
          failed.push({ op, status: res.status });
          return;
        }
        if (op === 'ocrApi' && OCR_JFAPI.test(tpl.url)) {
          const ct = res.headers && res.headers.get ? (res.headers.get('content-type') || '') : '';
          if (/text\/html/i.test(ct)) {
            failed.push({ op, status: res.status || 401, reason: 'html_response' });
            return;
          }
          const buf = await res.arrayBuffer();
          forward(tpl.url, bytesToBase64(buf), tpl, op, 'base64', true, id);
          synced.push(op);
          return;
        }
        const text = await res.text();
        forward(tpl.url, text, tpl, op, 'text', true, id);
        synced.push(op);
      } catch (e) {
        timings.push({ op, status: 0, ms: Date.now() - t0 });
        failed.push({ op, status: 0 });
      }
    }));
    window.postMessage({ source: SYNC_DONE, id, synced, failed, timings }, location.origin);
  });
  try {
    window.postMessage({ source: TAP_READY_MSG }, location.origin);
  } catch (e) { /* 不影响页面 */ }
})();
