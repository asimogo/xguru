/*
 * 解析 X 页面数据：
 * - accountOverviewDailyQuery（数据分析 · 概览）：每日曝光、认证曝光、粉丝
 * - contentPageQuery（数据分析 · 内容）：每条帖子的数据
 * - 原创内容奖励页的页面文字：累计收益、下次发放日期、发放记录、达标进度
 * 只做纯函数，便于在 Node 里测试。
 */
(function (root) {
  'use strict';

  const DAY = 86400000;

  function isoDay(ms) {
    return new Date(ms).toISOString().slice(0, 10);
  }

  const ALLOWED_STATIC_ROUTES = [
    '/home',
    '/explore',
    '/notifications',
    '/i/history',
    '/i/jf/creators/studio',
    '/i/jf/creators/original_content_rewards',
    '/i/jf/creators/subscriptionsv2/dashboard',
    '/i/jf/creators/creator_academy',
    '/i/jf/creators/analytics_paywall',
    '/i/account_analytics',
  ];
  const OWN_PROFILE_TABS = new Set(['with_replies', 'highlights', 'articles', 'media', 'likes', 'affiliates', 'subs']);

  function normalizePathname(rawPath) {
    const clean = String(rawPath || '').split(/[?#]/)[0].trim();
    if (!clean) return '/';
    const withSlash = clean.startsWith('/') ? clean : '/' + clean;
    const trimmed = withSlash.length > 1 ? withSlash.replace(/\/+$/, '') : withSlash;
    return trimmed || '/';
  }

  /** 判断当前路径是否在允许展示浮层/引导的白名单路由内 */
  function isAllowedPanelRoute(pathname, handle) {
    const p = normalizePathname(pathname);
    const low = p.toLowerCase();
    for (const prefix of ALLOWED_STATIC_ROUTES) {
      if (low === prefix || low.startsWith(prefix + '/')) return true;
    }
    const h = String(handle || '').trim().replace(/^@/, '');
    if (!h) return false;
    const segs = p.slice(1).split('/');
    if (!segs[0] || segs[0].toLowerCase() !== h.toLowerCase()) return false;
    if (segs.length === 1) return true;
    if (segs.length === 2) {
      const sub = segs[1].toLowerCase();
      return sub === 'lists' || sub === 'communities' || OWN_PROFILE_TABS.has(sub);
    }
    return false;
  }

  function extractViewerUser(json) {
    if (!json || typeof json !== 'object') return null;
    const d = json.data || json;
    const v = d.viewer_v2 || d.viewerV2 || d.viewer;
    if (v && typeof v === 'object') {
      const ur = v.user_results || v.userResults;
      if (ur && ur.result) return ur.result;
      if (v.user && typeof v.user === 'object') return v.user.result || v.user;
      if (v.current_time_series || v.currentTimeSeries || v.tweets_results || v.tweetsResults || v.tweets) return v;
    }
    const u = d.user && (d.user.result || d.user);
    if (u && (u.current_time_series || u.currentTimeSeries || u.tweets_results || u.tweetsResults || u.tweets)) return u;
    return null;
  }

  function unwrapTweetNode(item) {
    let t = item && (item.result || item.node || item);
    if (t && t.__typename === 'TweetWithVisibilityResults') t = t.tweet;
    return t && typeof t === 'object' ? t : null;
  }

  function metricMap(list) {
    const out = {};
    for (const m of list || []) {
      const k = m && (m.metric_type || m.metricType);
      if (k) out[k] = Number((m.metric_value != null ? m.metric_value : m.metricValue) || 0);
    }
    return out;
  }

  /* X Creator OS：metricMap 把缺值记成 0。转换前先记下接口真正给了数值的指标，供续写回看区分真零与缺值 */
  function metricPresent(list) {
    const out = new Set();
    for (const m of list || []) {
      const k = m && (m.metric_type || m.metricType);
      const raw = m && (m.metric_value != null ? m.metric_value : m.metricValue);
      if (k && raw != null && raw !== '' && Number.isFinite(Number(raw))) out.add(k);
    }
    return out;
  }

  const POST_METRIC_KEYS = {
    impressions: ['Impressions'],
    engagements: ['Engagements'],
    likes: ['Likes'],
    replies: ['Replies'],
    reposts: ['Retweets'],
    bookmarks: ['Bookmark', 'Bookmarks'],
    follows: ['Follows'],
  };

  /** 概览接口 → { daily: {yyyy-mm-dd: {imp, impV}}, verifiedFollowers, followers, range } */
  function parseOverview(json) {
    const r = extractViewerUser(json);
    const tsList = r && (r.current_time_series || r.currentTimeSeries);
    if (!r || !Array.isArray(tsList)) return null;
    const daily = {};
    let minTs = Infinity;
    let maxTs = -Infinity;
    for (const p of tsList) {
      if (typeof p.timestamp !== 'number') continue;
      minTs = Math.min(minTs, p.timestamp);
      maxTs = Math.max(maxTs, p.timestamp);
      const engType = p.engagement_type || p.engagementType;
      if (engType !== 'Displayed') continue;
      const d = isoDay(p.timestamp);
      const day = daily[d] || (daily[d] = { imp: 0, impV: 0 });
      const c = Number(p.count || 0);
      day.imp += c;
      const verified = p.is_engaging_user_verified != null ? p.is_engaging_user_verified : p.isEngagingUserVerified;
      if (verified === true || String(verified) === 'true') day.impV += c;
    }
    // 范围内没有曝光记录的日子也记为 0，表示"已知为 0"而不是"缺数据"
    if (Number.isFinite(minTs)) {
      for (let t = minTs; t <= maxTs; t += DAY) {
        const d = isoDay(t);
        if (!daily[d]) daily[d] = { imp: 0, impV: 0 };
      }
    }
    // 最近一两天：日数据还没出来，X 先给按小时回填的总曝光（不区分认证用户）
    const recent = {};
    const recentHourlyMap = {};
    const backfillHourlyMap = {};
    const backfill = r.hourly_backfill || r.hourlyBackfill || [];
    for (const p of backfill) {
      const engType = p.engagement_type || p.engagementType;
      if (engType !== 'Displayed' || typeof p.timestamp !== 'number') continue;
      const c = Number(p.count || 0);
      const hTs = Math.floor(p.timestamp / 3600000) * 3600000;
      backfillHourlyMap[hTs] = (backfillHourlyMap[hTs] || 0) + c;
      const d = isoDay(p.timestamp);
      if (daily[d]) continue;
      recent[d] = (recent[d] || 0) + c;
      const dm = recentHourlyMap[d] || (recentHourlyMap[d] = {});
      dm[hTs] = (dm[hTs] || 0) + c;
    }
    const recentHourly = {};
    for (const d of Object.keys(recentHourlyMap)) {
      const dm = recentHourlyMap[d];
      const hours = Object.keys(dm).map(Number).sort((a, b) => a - b);
      if (!hours.length) continue;
      const series = [];
      for (let t = hours[0]; t <= hours[hours.length - 1]; t += 3600000) {
        series.push({ ts: t, imp: dm[t] || 0 });
      }
      recentHourly[d] = series;
    }
    const backfillHourly = Object.keys(backfillHourlyMap)
      .map(Number)
      .sort((a, b) => a - b)
      .map((ts) => ({ ts, imp: backfillHourlyMap[ts] || 0 }));
    const vf = r.verified_follower_count != null ? r.verified_follower_count : r.verifiedFollowerCount;
    const relCounts = r.relationship_counts || r.relationshipCounts;
    const followersRaw = relCounts ? (relCounts.followers != null ? relCounts.followers : relCounts.followersCount) : undefined;
    const rawName = (r.core && r.core.name) || (r.legacy && r.legacy.name);
    const displayName = rawName ? String(rawName).trim() || undefined : undefined;
    const handle = (r.core && (r.core.screen_name || r.core.screenName)) ||
      (r.legacy && (r.legacy.screen_name || r.legacy.screenName)) ||
      r.screen_name || r.screenName || undefined;
    const userId = r.rest_id || r.restId || decodeUserId(r.id);
    return {
      daily,
      recent,
      recentHourly,
      backfillHourly,
      verifiedFollowers: vf == null ? undefined : Number(vf),
      followers: followersRaw == null ? undefined : Number(followersRaw),
      userId: userId ? String(userId) : undefined,
      handle: handle ? String(handle).trim() || undefined : undefined,
      displayName,
    };
  }

  function decodeUserId(gid) {
    if (gid == null) return undefined;
    const raw = String(gid).trim();
    if (/^\d+$/.test(raw)) return raw;
    try {
      const s = typeof atob === 'function' ? atob(raw) : Buffer.from(raw, 'base64').toString('utf8');
      const m = /^User:(\d+)$/.exec(s);
      return m ? m[1] : undefined;
    } catch (e) {
      return undefined;
    }
  }

  /** 内容接口 → { handle, posts: [...] } */
  function parseContent(json) {
    const r = extractViewerUser(json);
    const rawList = r && (r.tweets_results || r.tweetsResults || (r.tweets && Array.isArray(r.tweets.edges) ? r.tweets.edges : null));
    if (!r || !Array.isArray(rawList)) return null;
    const handle = (r.core && (r.core.screen_name || r.core.screenName)) ||
      (r.legacy && (r.legacy.screen_name || r.legacy.screenName)) ||
      r.screen_name || r.screenName;
    const posts = [];
    for (const item of rawList) {
      const t = unwrapTweetNode(item);
      if (!t) continue;
      const tweetId = t.rest_id || t.restId;
      const details = t.details || {};
      const legacy = t.legacy || {};
      const createdAtRaw = details.created_at_ms != null ? details.created_at_ms
        : details.createdAtMs != null ? details.createdAtMs
          : t.createdAtMs != null ? t.createdAtMs
            : Date.parse(legacy.created_at || t.createdAt || '');
      const createdAt = Number(createdAtRaw);
      const hasDetailsOrMetrics = !!(t.details || t.organic_metrics_total || t.organicMetricsTotal);
      if (!tweetId || !hasDetailsOrMetrics || !Number.isFinite(createdAt)) continue;
      const m = metricMap(t.organic_metrics_total || t.organicMetricsTotal);
      const present = metricPresent(t.organic_metrics_total || t.organicMetricsTotal);
      const urls = (t.url_entities || t.urlEntities || legacy.entities?.urls || []).map((u) => (u && (u.expanded_url || u.expandedUrl)) || '');
      let articleId;
      for (const u of urls) {
        const am = /x\.com\/i\/article\/(\d+)/.exec(u);
        if (am) {
          articleId = am[1];
          break;
        }
      }
      const media = t.media_entities2 || t.mediaEntities2 || t.media_entities || t.mediaEntities || [];
      const rawFullText = details.full_text != null ? details.full_text
        : details.fullText != null ? details.fullText
          : legacy.full_text != null ? legacy.full_text
            : legacy.fullText != null ? legacy.fullText
              : (t.fullText || '');
      const rawText = String(rawFullText).replace(/\s*https:\/\/t\.co\/\S+$/g, '').trim();
      const artObj = t.article && ((t.article.article_results && t.article.article_results.result) ||
        (t.article.articleResults && t.article.articleResults.result) ||
        t.article);
      const inlineTitle = artObj && artObj.title ? String(artObj.title).trim() : '';
      const text = rawText || inlineTitle;
      const isReply = !!(t.reply_to_results || t.replyToResults || legacy.in_reply_to_status_id_str || t.inReplyToStatusId);
      const post = {
        id: String(tweetId),
        kind: isReply ? 'reply' : articleId ? 'article' : 'post',
        createdAt,
        text,
        media: media.some((x) => x && (x.type === 'video' || x.type === 'animated_gif')) ? 'video' : media.length ? 'image' : 'none',
        impressions: m.Impressions || 0,
        engagements: m.Engagements || 0,
        likes: m.Likes || 0,
        replies: m.Replies || 0,
        reposts: m.Retweets || 0,
        bookmarks: m.Bookmark || m.Bookmarks || 0,
        follows: m.Follows || 0,
        // 接口没给数值的指标（上面已记成 0）；旧数据没有这个字段
        unknown: Object.keys(POST_METRIC_KEYS).filter((f) => !POST_METRIC_KEYS[f].some((k) => present.has(k))),
      };
      if (articleId) post.articleId = articleId;
      if (inlineTitle) post.title = inlineTitle;
      posts.push(post);
    }
    const avatarUrl = r.avatar && (r.avatar.image_url || r.avatar.imageUrl);
    const avatar = avatarUrl ? String(avatarUrl).replace('_normal.', '_bigger.') : undefined;
    const rawName = (r.core && r.core.name) || (r.legacy && r.legacy.name);
    const displayName = rawName ? String(rawName).trim() || undefined : undefined;
    let userId = (r.rest_id || r.restId) ? String(r.rest_id || r.restId) : (r.id ? decodeUserId(r.id) : undefined);
    if (!userId) {
      for (const item of rawList) {
        const t = unwrapTweetNode(item);
        const ur = t && t.core && (t.core.user_results || t.core.userResults);
        const uRes = ur && ur.result;
        const uid = uRes && (uRes.rest_id || uRes.restId || uRes.id);
        if (uid) {
          userId = decodeUserId(uid);
          if (userId) break;
        }
      }
    }
    return { handle, userId, displayName, avatar, posts };
  }

  /* ---------- 原创内容奖励页（页面文字） ---------- */

  const MONEY_RE = /^\$\s?([\d,]+(?:\.\d{1,2})?)$/;
  const EN_DATE_RE = /^([A-Z][a-z]{2,8})\.? (\d{1,2}), (\d{4})$/;
  const ZH_DATE_RE = /^(\d{4})年(\d{1,2})月(\d{1,2})日$/;
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

  function parseMoney(s) {
    const m = MONEY_RE.exec(String(s).trim());
    return m ? Number(m[1].replace(/,/g, '')) : null;
  }

  function pad(n) {
    return String(n).padStart(2, '0');
  }

  /** "Dec 18, 2026" / "2026年12月18日" / "2026/12/18" → "2026-12-18" */
  function parseDate(s) {
    s = String(s).trim();
    let m = EN_DATE_RE.exec(s);
    if (m) {
      const mi = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
      if (mi >= 0) return `${m[3]}-${pad(mi + 1)}-${pad(m[2])}`;
    }
    m = ZH_DATE_RE.exec(s);
    if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
    m = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(s);
    if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
    return null;
  }

  /** "1.2万" "41万" "3,343" "412.3K" "1.2M" → number */
  function parseCount(s) {
    s = String(s).replace(/\s/g, '');
    const m = /^([\d,]+(?:\.\d+)?)([KkMm万亿]?)$/.exec(s);
    if (!m) return null;
    const n = Number(m[1].replace(/,/g, ''));
    const mul = { K: 1e3, k: 1e3, M: 1e6, m: 1e6, 万: 1e4, 亿: 1e8 }[m[2]] || 1;
    return Math.round(n * mul);
  }

  const TOTAL_LABEL = /累计|总计|Total|Lifetime|All[- ]time/i;
  const NEXT_LABEL = /下次|Next/i;
  const PAUSED_RE = /暂停|已停用|suspended|paused/i;
  const APPLY_RE = /^(申请|立即申请|Apply|Apply now|Join)$/i;
  const PENDING_RE = /审核中|正在审核|Under review|In review|Pending/i;
  const NOT_ELIGIBLE_RE = /check back later|few steps away from joining|to enroll,\s*you must|稍后再回来查看|离加入.*奖励.*还有|要加入.*必须/i;
  const REQ_TARGET_RE = /(?:at least|至少(?:拥有|有)?)\s*([\d.,]+\s*[KkMm万亿]?)/i;

  /**
   * 收益页文字 → { status, total, nextPayoutDate, payouts:[{date, amount}], progress:[{label, current, target}] }
   * lines：页面主区域 innerText 按行切分（去空行）。
   */
  function parseOcrLines(lines) {
    lines = lines.map((l) => String(l).trim()).filter(Boolean);
    const out = { status: 'unknown', total: null, nextPayoutDate: null, payouts: [], progress: [] };

    // 累计收益：带"累计/Total"标签的金额（标签在金额前后一行内）
    for (let i = 0; i < lines.length; i++) {
      const v = parseMoney(lines[i]);
      if (v == null) continue;
      if (TOTAL_LABEL.test(lines[i + 1] || '') || TOTAL_LABEL.test(lines[i - 1] || '')) {
        out.total = v;
        break;
      }
    }

    // 下次发放日期：标签后 3 行内的第一个日期
    let nextIdx = -1;
    for (let i = 0; i < lines.length && nextIdx < 0; i++) {
      if (!NEXT_LABEL.test(lines[i])) continue;
      for (let j = i + 1; j <= i + 3 && j < lines.length; j++) {
        const d = parseDate(lines[j]);
        if (d) {
          out.nextPayoutDate = d;
          nextIdx = j;
          break;
        }
      }
    }

    // 发放记录：紧挨着的「金额 + 日期」对
    for (let i = Math.max(0, nextIdx + 1); i < lines.length - 1; i++) {
      const amount = parseMoney(lines[i]);
      const date = parseDate(lines[i + 1]);
      if (amount != null && date) {
        out.payouts.push({ date, amount });
        i++;
      }
    }
    if (out.total == null && out.payouts.length) {
      out.total = Math.round(out.payouts.reduce((s, p) => s + p.amount, 0) * 100) / 100;
    }

    // 达标进度：
    // 1) "412.3K / 500K" 或 "3,343 / 500"（同一行或拆成"a"、"/ b"两行）
    for (let i = 0; i < lines.length; i++) {
      let m = /^([\d.,]+[KkMm万]?)\s*\/\s*([\d.,]+[KkMm万]?)$/.exec(lines[i]);
      let cur;
      let tgt;
      if (m) {
        cur = parseCount(m[1]);
        tgt = parseCount(m[2]);
      } else if (/^\/\s*[\d.,]+[KkMm万]?$/.test(lines[i]) && i > 0) {
        cur = parseCount(lines[i - 1]);
        tgt = parseCount(lines[i].replace(/^\/\s*/, ''));
      }
      if (cur != null && tgt) {
        const label = findLabel(lines, i);
        out.progress.push({ label, current: cur, target: tgt });
      }
    }

    // 2) X 真实未达标页结构：要求文案行（如 "Have at least 500 Verified followers"）+ 下一行当前数值（如 "0"）
    const seenKinds = new Set();
    for (const p of out.progress) {
      if (/曝光|展示|impression/i.test(p.label)) seenKinds.add('impressions');
      else if (/粉丝|关注者|follower/i.test(p.label)) seenKinds.add('followers');
    }
    for (let i = 0; i < lines.length - 1; i++) {
      const kind = /曝光|展示|impression/i.test(lines[i]) ? 'impressions' : /粉丝|关注者|follower/i.test(lines[i]) ? 'followers' : null;
      if (!kind || seenKinds.has(kind)) continue;
      const rm = REQ_TARGET_RE.exec(lines[i]);
      if (!rm) continue;
      const tgt = parseCount(rm[1]);
      const cur = parseCount(lines[i + 1]);
      if (cur != null && tgt > 0) {
        seenKinds.add(kind);
        out.progress.push({ label: lines[i], current: cur, target: tgt });
        i++;
      }
    }

    if (lines.some((l) => PAUSED_RE.test(l)) && !out.payouts.length) out.status = 'paused';
    else if (out.total != null || out.payouts.length || out.nextPayoutDate) out.status = 'enrolled';
    else if (lines.some((l) => PENDING_RE.test(l))) out.status = 'pending';
    else if (lines.some((l) => APPLY_RE.test(l))) out.status = 'eligible';
    else if (out.progress.length || lines.some((l) => NOT_ELIGIBLE_RE.test(l))) out.status = 'not_eligible';
    return out;
  }

  function findLabel(lines, i) {
    for (let k = i - 1; k >= Math.max(0, i - 3); k--) {
      if (/[A-Za-z一-龥]{2,}/.test(lines[k]) && parseCount(lines[k]) == null) return lines[k];
    }
    return '';
  }

  /** 把进度项归类成 impressions / followers */
  function classifyProgress(progress) {
    const out = {};
    for (const p of progress || []) {
      if (/曝光|展示|impression/i.test(p.label)) out.impressions = p;
      else if (/粉丝|关注者|follower/i.test(p.label)) out.followers = p;
    }
    return out;
  }

  /* ---------- 原创内容奖励页（接口 JSON 通用解析） ---------- */

  function parseAnyDate(v) {
    if (v == null) return null;
    if (typeof v === 'number' && Number.isFinite(v)) {
      const ms = v > 1e12 ? v : v > 1e9 ? v * 1000 : null;
      if (!ms) return null;
      const y = new Date(ms).getUTCFullYear();
      return y >= 2020 && y <= 2035 ? isoDay(ms) : null;
    }
    if (typeof v === 'string') {
      const s = v.trim();
      if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
      const d = parseDate(s);
      if (d) return d;
      if (/^\d{10,13}$/.test(s)) return parseAnyDate(Number(s));
      const ms = Date.parse(s);
      if (Number.isFinite(ms)) {
        const y = new Date(ms).getUTCFullYear();
        return y >= 2020 && y <= 2035 ? isoDay(ms) : null;
      }
    }
    return null;
  }

  function parseAnyMoney(v, keyHint) {
    if (v == null) return null;
    if (typeof v === 'string') {
      const m = parseMoney(v);
      if (m != null) return m;
      if (/^\d+(?:\.\d{1,2})?$/.test(v.trim())) {
        const n = Number(v.trim());
        return /cent|minor/i.test(keyHint || '') ? Math.round(n) / 100 : n;
      }
      return null;
    }
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      if (/cent|minor/i.test(keyHint || '')) return Math.round(v) / 100;
      return Math.round(v * 100) / 100;
    }
    if (typeof v === 'object') {
      if (v.amount_cents != null) return parseAnyMoney(v.amount_cents, 'cents');
      if (v.amount_micros != null && Number.isFinite(Number(v.amount_micros))) return Math.round(Number(v.amount_micros) / 10000) / 100;
      if (v.amount != null) return parseAnyMoney(v.amount, keyHint);
      if (v.value != null) return parseAnyMoney(v.value, keyHint);
      if (v.formatted != null) return parseAnyMoney(v.formatted, '');
    }
    return null;
  }

  /**
   * 从收益页捕获到的 JSON 响应中提取收益状态、累计金额、下次发放日期与发放记录。
   * 未识别到收益相关结构时返回 status: 'unknown'。
   */
  function parseOcrJson(json) {
    const out = { status: 'unknown', total: null, nextPayoutDate: null, payouts: [], progress: [] };
    if (!json || typeof json !== 'object') return out;
    const seen = new Set();
    const byDate = new Map();
    let statusHint = null;

    function walk(node, depth) {
      if (!node || typeof node !== 'object' || depth > 12 || seen.has(node)) return;
      seen.add(node);
      if (Array.isArray(node)) {
        for (const item of node) {
          if (item && typeof item === 'object' && !Array.isArray(item)) {
            let amt = null;
            let dt = null;
            for (const [k, v] of Object.entries(item)) {
              if (amt == null && /(amount|payout|earning|reward|usd|total)/i.test(k) && !/(date|time|at|count|id|status|currency)/i.test(k)) {
                amt = parseAnyMoney(v, k);
              }
              if (dt == null && /(payout_date|paid_at|pay_date|disbursement|date|created_at|timestamp|period_end)/i.test(k)) {
                dt = parseAnyDate(v);
              }
            }
            if (amt != null && dt) byDate.set(dt, { date: dt, amount: amt });
          }
          walk(item, depth + 1);
        }
        return;
      }
      for (const [k, v] of Object.entries(node)) {
        if (out.total == null && /^(total|lifetime|all_time).*(earning|payout|reward|amount)|^(earning|payout|reward)s?_total$/i.test(k)) {
          const m = parseAnyMoney(v, k);
          if (m != null) out.total = m;
        } else if (!out.nextPayoutDate && /next.*(payout|pay|payment|disbursement)|upcoming.*payout/i.test(k)) {
          const d = parseAnyDate(v);
          if (d) out.nextPayoutDate = d;
        } else if (!statusHint && /(enrollment_status|reward_status|payout_status|eligibility_status|is_enrolled)/i.test(k)) {
          if (v === true) statusHint = 'enrolled';
          else if (typeof v === 'string') {
            if (/enroll|active|approved|enabled/i.test(v)) statusHint = 'enrolled';
            else if (/pause|suspend/i.test(v)) statusHint = 'paused';
            else if (/pending|review/i.test(v)) statusHint = 'pending';
            else if (/eligible/i.test(v) && !/not|in/i.test(v)) statusHint = 'eligible';
            else if (/not_eligible|ineligible/i.test(v)) statusHint = 'not_eligible';
          }
        }
        if (v && typeof v === 'object') walk(v, depth + 1);
      }
    }

    walk(json, 0);
    out.payouts = [...byDate.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
    if (out.total == null && out.payouts.length) {
      out.total = Math.round(out.payouts.reduce((s, p) => s + p.amount, 0) * 100) / 100;
    }
    if (out.total != null || out.payouts.length || out.nextPayoutDate) out.status = 'enrolled';
    else if (statusHint) out.status = statusHint;
    return out;
  }

  /** 从账号切换器文本行中提取真实昵称：跳过头像区第三方插件注入的徽章，取紧邻 @handle 上方的一行 */
  function extractDisplayNameFromLines(lines, handle) {
    const clean = (lines || []).map((s) => String(s || '').trim()).filter(Boolean);
    if (!clean.length) return null;
    const target = handle ? '@' + String(handle).toLowerCase() : null;
    const atIdx = target
      ? clean.findIndex((l) => l.toLowerCase() === target)
      : clean.findIndex((l) => /^@[A-Za-z0-9_]{1,15}$/.test(l));
    if (atIdx > 0) {
      const cand = clean[atIdx - 1];
      if (cand && !cand.startsWith('@')) return cand;
    }
    return null;
  }

  const PAYWALL_RE = /advanced analytics with (?:plus|x premium)|upgrade to continue|订阅\s*x\s*premium|升级.*继续.*分析|升级.*高级分析/i;
  const PAYWALL_PATH_RE = /^\/i\/jf\/creators\/analytics_paywall/;
  const OCR_PREMIUM_ROW_RE = /subscribe to a paid x subscription|premium business|订阅.*付费.*x|订阅.*x\s*premium|订阅.*premium/i;

  /** 判断当前路径或页面/弹窗文案是否命中 X 非蓝V数据分析付费墙 */
  function isAnalyticsPaywall(pathname, texts) {
    if (PAYWALL_PATH_RE.test(String(pathname || ''))) return true;
    const list = Array.isArray(texts) ? texts : [texts];
    return list.some((t) => PAYWALL_RE.test(String(t || '')));
  }

  /** 判断原创内容奖励页的文本行是否对应"开通 X 蓝V / 订阅计划"门槛行 */
  function isOcrPremiumRow(text) {
    return OCR_PREMIUM_ROW_RE.test(String(text || ''));
  }

  /** 根据门槛行左侧状态 SVG 的 path d 列表判断该项已满足（met）/ 未满足（unmet）/ 未知（unknown） */
  function classifyOcrRequirementIcon(paths) {
    const list = (Array.isArray(paths) ? paths : []).map((d) => String(d || '').trim()).filter(Boolean);
    if (!list.length) return 'unknown';
    if (list.some((d) => /3\.54\s+3\.22\s+5\.41-6\.84/.test(d))) return 'met';
    if (list.some((d) => /^M15\.7\s+9\.7\b|13\.42\s+12\b/.test(d)) ||
      (list.length >= 2 && list.some((d) => /m0\s+2a8\s+8\s+0/.test(d)))) {
      return 'unmet';
    }
    return 'unknown';
  }

  /** 从 UserArticlesTweets / ArticleEntitiesSlice 等接口提取文章 ID / 推文 ID → 标题映射 */
  function parseArticleTitles(json) {
    if (!json || typeof json !== 'object') return null;
    const titles = {};
    const seen = new WeakSet();
    const walk = (node) => {
      if (!node || typeof node !== 'object') return;
      if (seen.has(node)) return;
      seen.add(node);
      if (Array.isArray(node)) {
        for (const item of node) walk(item);
        return;
      }
      const tid = node.rest_id || node.restId;
      const inlineArt = node.article && ((node.article.article_results && node.article.article_results.result) ||
        (node.article.articleResults && node.article.articleResults.result) ||
        node.article);
      if (tid && inlineArt && inlineArt.title) {
        const title = String(inlineArt.title || '').trim();
        if (title) {
          titles[String(tid)] = title;
          const artId = inlineArt.rest_id || inlineArt.restId;
          if (artId) titles[String(artId)] = title;
        }
      }
      const entArt = (node.article_entity_results && node.article_entity_results.result) ||
        (node.articleEntityResults && node.articleEntityResults.result);
      if (entArt) {
        const title = String(entArt.title || '').trim();
        const artId = entArt.rest_id || entArt.restId;
        if (title && artId) titles[String(artId)] = title;
      }
      const resArt = (node.article_results && node.article_results.result) ||
        (node.articleResults && node.articleResults.result);
      if (resArt) {
        const title = String(resArt.title || '').trim();
        const artId = resArt.rest_id || resArt.restId;
        if (title && artId) titles[String(artId)] = title;
      }
      for (const k of Object.keys(node)) walk(node[k]);
    };
    walk(json);
    return Object.keys(titles).length ? { titles } : null;
  }

  /* ---------- 原创内容奖励页（Jetfuel 二进制响应解析 & 同步 URL 滚动窗口） ---------- */

  const UTF8_DECODER = typeof TextDecoder === 'function' ? new TextDecoder('utf-8', { fatal: true }) : null;

  function decodeBase64Bytes(b64) {
    if (typeof b64 !== 'string' || !b64) return null;
    try {
      if (typeof atob === 'function') {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return bytes;
      }
      if (typeof Buffer !== 'undefined') {
        return new Uint8Array(Buffer.from(b64, 'base64'));
      }
    } catch (e) {
      return null;
    }
    return null;
  }

  function toUint8Array(input) {
    if (!input) return null;
    if (input instanceof Uint8Array) return input;
    if (typeof ArrayBuffer !== 'undefined') {
      if (input instanceof ArrayBuffer) return new Uint8Array(input);
      if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    return null;
  }

  function isHtmlHead(buf) {
    let i = 0;
    while (i < buf.length && (buf[i] === 0x20 || buf[i] === 0x09 || buf[i] === 0x0a || buf[i] === 0x0d)) i++;
    if (i + 2 > buf.length) return false;
    let head = '';
    const end = Math.min(buf.length, i + 5);
    for (let k = i; k < end; k++) head += String.fromCharCode(buf[k]);
    const lower = head.toLowerCase();
    return lower.startsWith('<!') || lower.startsWith('<html');
  }

  /**
   * 从 X Jetfuel 二进制帧（`0x00 <LEB128 varint len> <UTF-8 bytes>`）中提取有效可读字符串。
   * 遇到 HTML 壳页或非法字节时返回空数组。
   */
  function extractJetfuelStrings(bytes) {
    const buf = toUint8Array(bytes);
    if (!buf || !buf.length || !UTF8_DECODER || isHtmlHead(buf)) return [];
    const out = [];
    let i = 0;
    while (i < buf.length - 2) {
      if (buf[i] === 0x00) {
        let len = 0;
        let shift = 0;
        let j = i + 1;
        let ok = false;
        while (j < buf.length && shift <= 21) {
          const b = buf[j++];
          len |= (b & 0x7f) << shift;
          if ((b & 0x80) === 0) {
            ok = true;
            break;
          }
          shift += 7;
        }
        if (ok && len >= 1 && len <= 4096 && j + len <= buf.length) {
          const slice = buf.subarray(j, j + len);
          let hasCtrl = false;
          for (let k = 0; k < slice.length; k++) {
            const c = slice[k];
            if (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) {
              hasCtrl = true;
              break;
            }
          }
          if (!hasCtrl) {
            try {
              const s = UTF8_DECODER.decode(slice).trim();
              if (s && /[A-Za-z0-9$\u4e00-\u9fff]/.test(s)) {
                out.push(s);
                i = j + len;
                continue;
              }
            } catch (e) { /* 忽略非 UTF-8 片段 */ }
          }
        }
      }
      i++;
    }
    return out;
  }

  /** 解析 `/i/jfapi/creators/original_content_rewards` 返回的 Jetfuel 二进制或 base64 数据 */
  function parseOcrJetfuel(input) {
    const empty = { status: 'unknown', total: null, nextPayoutDate: null, payouts: [], progress: [] };
    const buf = typeof input === 'string' ? decodeBase64Bytes(input) : toUint8Array(input);
    if (!buf || !buf.length) return empty;
    const lines = extractJetfuelStrings(buf);
    if (!lines.length) return empty;
    return parseOcrLines(lines);
  }

  function readProtoVarint(buf, pos) {
    let lo = 0;
    let hi = 0;
    let shift = 0;
    let i = pos;
    while (i < buf.length && shift < 64) {
      const b = buf[i++];
      const low = b & 0x7f;
      if (shift < 28) lo |= low << shift;
      else if (shift === 28) {
        lo |= (low & 0x0f) << 28;
        hi |= low >>> 4;
      } else {
        hi |= low << (shift - 32);
      }
      if ((b & 0x80) === 0) {
        const val = (hi >>> 0) * 4294967296 + (lo >>> 0);
        return { val, next: i };
      }
      shift += 7;
    }
    return null;
  }

  function readProtoFloat32LE(buf, pos) {
    if (pos + 4 > buf.length) return null;
    const dv = new DataView(buf.buffer, buf.byteOffset + pos, 4);
    return dv.getFloat32(0, true);
  }

  function walkProtoFields(buf, fn) {
    let i = 0;
    while (i < buf.length) {
      const tag = readProtoVarint(buf, i);
      if (!tag) break;
      i = tag.next;
      const field = Math.floor(tag.val / 8);
      const wire = tag.val & 7;
      if (wire === 0) {
        const v = readProtoVarint(buf, i);
        if (!v) break;
        i = v.next;
        fn(field, wire, v.val);
      } else if (wire === 1) {
        if (i + 8 > buf.length) break;
        i += 8;
      } else if (wire === 2) {
        const len = readProtoVarint(buf, i);
        if (!len || len.val < 0 || len.next + len.val > buf.length) break;
        const sub = buf.subarray(len.next, len.next + len.val);
        i = len.next + len.val;
        fn(field, wire, sub);
      } else if (wire === 5) {
        const f = readProtoFloat32LE(buf, i);
        if (f == null) break;
        i += 4;
        fn(field, wire, f);
      } else {
        break;
      }
    }
  }

  function decodeProtoTimestampMs(sub) {
    let sec = 0;
    walkProtoFields(sub, (field, wire, val) => {
      if (field === 1 && wire === 0 && Number.isFinite(val)) sec = val;
    });
    return sec > 1e9 ? Math.round(sec * 1000) : null;
  }

  /**
   * 解析 `grok.com/grok_api_v2.GrokBuildBilling/GetGrokCreditsConfig` 的 gRPC-Web 响应：
   * 返回 { ok, usedPct, remainingPct, periodStartMs, resetAtMs }。
   */
  function parseGrokCreditsConfig(input) {
    const fail = { ok: false };
    const buf = typeof input === 'string' ? decodeBase64Bytes(input) : toUint8Array(input);
    if (!buf || buf.length < 5 || buf[0] !== 0x00) return fail;
    const frameLen = ((buf[1] << 24) | (buf[2] << 16) | (buf[3] << 8) | buf[4]) >>> 0;
    if (!frameLen || 5 + frameLen > buf.length) return fail;
    const payload = buf.subarray(5, 5 + frameLen);

    let cfgBuf = null;
    walkProtoFields(payload, (field, wire, val) => {
      if (field === 1 && wire === 2 && !cfgBuf) cfgBuf = val;
    });
    if (!cfgBuf || !cfgBuf.length) return fail;

    let usedPctRaw = null;
    let periodStartMs = null;
    let resetAtMs = null;
    let fallbackStartMs = null;
    let fallbackResetMs = null;

    walkProtoFields(cfgBuf, (field, wire, val) => {
      if (field === 1 && wire === 5 && Number.isFinite(val)) {
        usedPctRaw = val;
      } else if (field === 4 && wire === 2) {
        const ms = decodeProtoTimestampMs(val);
        if (ms) periodStartMs = ms;
      } else if (field === 5 && wire === 2) {
        const ms = decodeProtoTimestampMs(val);
        if (ms) resetAtMs = ms;
      } else if (field === 8 && wire === 2) {
        walkProtoFields(val, (sf, sw, sv) => {
          if (sf === 2 && sw === 2) {
            const ms = decodeProtoTimestampMs(sv);
            if (ms) fallbackStartMs = ms;
          } else if (sf === 3 && sw === 2) {
            const ms = decodeProtoTimestampMs(sv);
            if (ms) fallbackResetMs = ms;
          }
        });
      }
    });

    if (usedPctRaw == null || !Number.isFinite(usedPctRaw) || usedPctRaw < 0 || usedPctRaw > 100) {
      return fail;
    }
    const usedPct = Math.max(0, Math.min(100, Math.round(usedPctRaw)));
    const remainingPct = Math.max(0, Math.min(100, 100 - usedPct));
    return {
      ok: true,
      usedPct,
      remainingPct,
      periodStartMs: periodStartMs || fallbackStartMs || null,
      resetAtMs: resetAtMs || fallbackResetMs || null,
    };
  }

  function refreshVariablesObj(op, vars, now, opts) {
    if (!vars || typeof vars !== 'object') return false;
    const ts = typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
    const minSpanMs = opts && opts.minSpanDays > 0 ? opts.minSpanDays * DAY : 0;
    let changed = false;

    if (op === 'accountOverviewDailyQuery') {
      const nextMidnight = (Math.floor(ts / DAY) + 1) * DAY;
      const toKey = typeof vars.current_to === 'number' ? 'current_to' : typeof vars.currentTo === 'number' ? 'currentTo' : null;
      if (toKey) {
        const camel = toKey === 'currentTo';
        const fromKey = camel ? 'currentFrom' : 'current_from';
        const toIsoKey = camel ? 'currentToIso' : 'current_to_iso';
        const fromIsoKey = camel ? 'currentFromIso' : 'current_from_iso';
        const prevToKey = camel ? 'prevTo' : 'prev_to';
        const prevFromKey = camel ? 'prevFrom' : 'prev_from';
        const prevToIsoKey = camel ? 'prevToIso' : 'prev_to_iso';
        const prevFromIsoKey = camel ? 'prevFromIso' : 'prev_from_iso';
        const bfToKey = camel ? 'backfillTo' : 'backfill_to';
        const bfFromKey = camel ? 'backfillFrom' : 'backfill_from';

        const origSpan = typeof vars[fromKey] === 'number' && vars[toKey] > vars[fromKey]
          ? vars[toKey] - vars[fromKey]
          : 7 * DAY;
        const needAdvance = nextMidnight > vars[toKey];
        const needExpand = minSpanMs > origSpan;
        if (needAdvance || needExpand) {
          const targetTo = needAdvance ? nextMidnight : vars[toKey];
          const span = Math.max(origSpan, minSpanMs);
          vars[toKey] = targetTo;
          vars[fromKey] = targetTo - span;
          if (toIsoKey in vars) vars[toIsoKey] = new Date(vars[toKey]).toISOString();
          if (fromIsoKey in vars) vars[fromIsoKey] = new Date(vars[fromKey]).toISOString();
          if (typeof vars[prevToKey] === 'number' && typeof vars[prevFromKey] === 'number') {
            const origPrevSpan = vars[prevToKey] > vars[prevFromKey] ? vars[prevToKey] - vars[prevFromKey] : origSpan;
            const prevSpan = Math.max(origPrevSpan, span);
            vars[prevToKey] = vars[fromKey];
            vars[prevFromKey] = vars[prevToKey] - prevSpan;
            if (prevToIsoKey in vars) vars[prevToIsoKey] = new Date(vars[prevToKey]).toISOString();
            if (prevFromIsoKey in vars) vars[prevFromIsoKey] = new Date(vars[prevFromKey]).toISOString();
          }
          if (needAdvance && typeof vars[bfToKey] === 'number' && typeof vars[bfFromKey] === 'number') {
            const bfSpan = vars[bfToKey] > vars[bfFromKey] ? vars[bfToKey] - vars[bfFromKey] : 2 * DAY;
            vars[bfToKey] = targetTo;
            vars[bfFromKey] = targetTo - bfSpan;
          }
          changed = true;
        }
      }
    } else if (op === 'contentPageQuery') {
      const todayEnd = (Math.floor(ts / DAY) + 1) * DAY - 1;
      const toKey = typeof vars.to_time === 'string' ? 'to_time' : typeof vars.toTime === 'string' ? 'toTime' : null;
      if (toKey) {
        const fromKey = toKey === 'toTime' ? 'fromTime' : 'from_time';
        const origTo = Date.parse(vars[toKey]);
        const origFrom = typeof vars[fromKey] === 'string' ? Date.parse(vars[fromKey]) : NaN;
        if (Number.isFinite(origTo) && todayEnd > origTo) {
          const span = Number.isFinite(origFrom) && origTo > origFrom ? origTo - origFrom : 90 * DAY;
          const newFrom = Math.floor((todayEnd - span) / DAY) * DAY;
          vars[toKey] = new Date(todayEnd).toISOString();
          if (fromKey in vars) vars[fromKey] = new Date(newFrom).toISOString();
          changed = true;
        }
      }
    }
    return changed;
  }

  /** 跨天重放同步模板时滚动推进查询时间窗，保留原时间跨度与其他字段；支持 minSpanDays 自动扩窗补齐 */
  function refreshTemplateUrl(op, rawUrl, now, opts) {
    if (!rawUrl || (op !== 'accountOverviewDailyQuery' && op !== 'contentPageQuery')) return rawUrl;
    const isAbs = /^https?:\/\//i.test(rawUrl);
    let u;
    try {
      u = new URL(rawUrl, 'https://x.com');
    } catch (e) {
      return rawUrl;
    }
    const rawVars = u.searchParams.get('variables');
    if (!rawVars) return rawUrl;
    let vars;
    try {
      vars = JSON.parse(rawVars);
    } catch (e) {
      return rawUrl;
    }
    if (!refreshVariablesObj(op, vars, now, opts)) return rawUrl;
    u.searchParams.set('variables', JSON.stringify(vars));
    return isAbs ? u.toString() : u.pathname + u.search + u.hash;
  }

  /** 同时刷新模板 URL query 与 POST JSON body 中的 variables，保留 __relay_internal__pv__* 等字段 */
  function refreshTemplate(op, tpl, now, opts) {
    if (!tpl || typeof tpl !== 'object') return tpl;
    const nextUrl = refreshTemplateUrl(op, tpl.url, now, opts);
    let nextBody = tpl.body;
    if ((op === 'accountOverviewDailyQuery' || op === 'contentPageQuery') && typeof tpl.body === 'string' && tpl.body) {
      try {
        const parsed = JSON.parse(tpl.body);
        if (parsed && typeof parsed === 'object' && parsed.variables && typeof parsed.variables === 'object') {
          if (refreshVariablesObj(op, parsed.variables, now, opts)) {
            nextBody = JSON.stringify(parsed);
          }
        }
      } catch (e) { /* 非 JSON body 时保持原样 */ }
    }
    return Object.assign({}, tpl, { url: nextUrl, body: nextBody });
  }

  const api = {
    parseOverview, parseContent, parseArticleTitles, parseOcrLines, parseOcrJson, extractJetfuelStrings, parseOcrJetfuel, parseGrokCreditsConfig, refreshTemplateUrl, refreshTemplate, isAllowedPanelRoute, classifyProgress, extractDisplayNameFromLines,
    isAnalyticsPaywall, isOcrPremiumRow, classifyOcrRequirementIcon, parseMoney, parseDate, parseCount, isoDay, DAY,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { parse: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
