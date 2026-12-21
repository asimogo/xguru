/*
 * X Creator OS 作者底细（参照上游商店版 0.1.35 的作者背景卡思路重写）：
 * 1. 从页面已经收到的 X 接口响应里找出用户对象，整理成作者资料：粉丝 / 关注数、注册时间、你与 ta 的关注关系、
 *    认证类型、模仿 / 评论 / 粉丝账号标签、受保护、自填地区、网站、简介、职业分类、所属机构；
 * 2. 只用响应里已有的字段，不另外请求 X（不调用 AboutAccountQuery，因此没有平台判定的所在地、改名记录等）；
 * 3. 生成详情面板「作者底细」的行；纯函数，可在 Node 中测试。
 */
(function (root) {
  'use strict';

  const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
  const DAY = 86400000;
  const NEW_ACCOUNT_DAYS = 180;
  const MIN_CREATED = Date.UTC(2006, 2, 1); // X 上线之前的时间不可信
  const BIO_MAX = 300;

  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n || 200) : '');
  const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : (typeof v === 'string' && /^\d{1,12}$/.test(v) ? Number(v) : null));
  const bool = (v) => (typeof v === 'boolean' ? v : null);
  const first = (...vals) => vals.find((v) => v !== undefined && v !== null);

  function parseCreated(core, legacy, now) {
    const ms = Number(first(core.created_at_ms, legacy.created_at_ms));
    const limit = (Number(now) || Date.now()) + DAY;
    if (Number.isFinite(ms) && ms >= MIN_CREATED && ms <= limit) return ms;
    const raw = first(core.created_at, legacy.created_at);
    if (typeof raw === 'string' && raw) {
      const p = Date.parse(raw);
      if (Number.isFinite(p) && p >= MIN_CREATED && p <= limit) return p;
    }
    return null;
  }

  /** 简介里的 t.co 短链换成展开后的地址（只换响应里给出的那几个） */
  function readableBio(text, urls) {
    let out = String(text || '');
    for (const u of Array.isArray(urls) ? urls : []) {
      if (!isObj(u) || typeof u.url !== 'string' || !u.url) continue;
      const shown = str(u.display_url || u.expanded_url, 120);
      if (shown) out = out.split(u.url).join(shown);
    }
    return out.replace(/\s+\n/g, '\n').trim();
  }

  function websiteOf(entities) {
    const list = isObj(entities) && isObj(entities.url) && Array.isArray(entities.url.urls) ? entities.url.urls : [];
    const u = list.find((x) => isObj(x) && typeof x.expanded_url === 'string');
    if (!u) return '';
    try {
      const p = new URL(u.expanded_url);
      if (p.protocol !== 'https:' && p.protocol !== 'http:') return '';
      return (p.hostname.replace(/^www\./, '') + p.pathname.replace(/\/$/, '')).slice(0, 120);
    } catch (e) {
      return '';
    }
  }

  /** 一个用户对象 → 作者资料；不是用户对象（或没有合法账号名）时返回 null。所有字段缺失时为 null / 空串，不猜 */
  function authorFromUser(node, now) {
    if (!isObj(node)) return null;
    const type = String(node.__typename || '');
    if (type && type !== 'User') return null;
    const core = isObj(node.core) ? node.core : {};
    const legacy = isObj(node.legacy) ? node.legacy : {};
    const handle = str(first(core.screen_name, legacy.screen_name), 15);
    if (!HANDLE_RE.test(handle)) return null;
    const userId = String(first(node.rest_id, legacy.id_str, '') || '');
    // 必须像一个用户对象：有 ID，或有粉丝数 / 名字之类的资料字段（避免把只带 screen_name 的提及当成用户）
    if (!/^\d{1,25}$/.test(userId) && legacy.followers_count == null && !core.name) return null;

    const rel = isObj(node.relationship_perspectives) ? node.relationship_perspectives : {};
    const counts = isObj(node.relationship_counts) ? node.relationship_counts : {};
    const verification = isObj(node.verification) ? node.verification : {};
    const privacy = isObj(node.privacy) ? node.privacy : {};
    const bioObj = isObj(node.profile_bio) ? node.profile_bio : {};
    const loc = node.location;
    const prof = isObj(node.professional) ? node.professional : {};
    const cat = Array.isArray(prof.category) && isObj(prof.category[0]) ? prof.category[0] : {};
    const aff = isObj(node.affiliates_highlighted_label) && isObj(node.affiliates_highlighted_label.label) ? node.affiliates_highlighted_label.label : {};
    const bioEnt = isObj(bioObj.entities) ? bioObj.entities : {};
    const legEnt = isObj(legacy.entities) ? legacy.entities : {};
    const bioUrls = (isObj(bioEnt.description) && bioEnt.description.urls) || (isObj(legEnt.description) && legEnt.description.urls) || null;
    const bioText = first(bioObj.description, legacy.description);
    const parody = str(node.parody_commentary_fan_label, 40);
    const vType = str(first(verification.verified_type, legacy.verified_type), 20);

    return {
      handle,
      key: handle.toLowerCase(),
      userId: /^\d{1,25}$/.test(userId) ? userId : '',
      name: str(first(core.name, legacy.name), 100),
      followers: count(first(counts.followers, legacy.followers_count)),
      following: count(first(counts.following, legacy.friends_count)),
      createdAt: parseCreated(core, legacy, now),
      verified: bool(first(node.is_blue_verified, verification.is_blue_verified, legacy.verified)),
      verifiedType: vType === 'Business' || vType === 'Government' ? vType : '',
      protected: bool(first(privacy.protected, legacy.protected)),
      isFollowing: bool(first(rel.following, legacy.following)),
      followedBy: bool(first(rel.followed_by, legacy.followed_by)),
      location: str(typeof loc === 'string' ? loc : (isObj(loc) ? loc.location : legacy.location), 100),
      website: websiteOf(bioEnt) || websiteOf(legEnt),
      bio: typeof bioText === 'string'
        ? readableBio(bioText, bioUrls).slice(0, BIO_MAX)
        : '',
      category: str(cat.name, 60),
      affiliate: str(aff.description, 80),
      parody: parody && parody !== 'None' ? parody : '',
      seenAt: Number(now) || Date.now(),
    };
  }

  /** 递归找出 JSON 中的全部用户对象（同一账号保留字段最全的合并结果） */
  function extractAuthors(json, now) {
    const byKey = new Map();
    const seen = new Set();
    const stack = [json];
    let steps = 0;
    while (stack.length && steps++ < 200000) {
      const cur = stack.pop();
      if (!cur || typeof cur !== 'object' || seen.has(cur)) continue;
      seen.add(cur);
      if (Array.isArray(cur)) {
        for (let i = cur.length - 1; i >= 0; i--) stack.push(cur[i]);
        continue;
      }
      const looksUser = cur.__typename === 'User' || (isObj(cur.legacy) && typeof cur.legacy.screen_name === 'string') || (isObj(cur.core) && typeof cur.core.screen_name === 'string');
      if (looksUser) {
        const a = authorFromUser(cur, now);
        if (a) byKey.set(a.key, mergeAuthor(byKey.get(a.key), a));
      }
      for (const k of Object.keys(cur)) {
        const v = cur[k];
        if (v && typeof v === 'object') stack.push(v);
      }
    }
    return [...byKey.values()];
  }

  /** 合并：新读到的非空字段覆盖旧值，其余保留 */
  function mergeAuthor(prev, next) {
    if (!prev) return next;
    if (!next) return prev;
    const out = Object.assign({}, prev);
    for (const k of Object.keys(next)) {
      const v = next[k];
      if (v !== null && v !== undefined && v !== '') out[k] = v;
    }
    return out;
  }

  function fmtCount(n) {
    if (n == null) return '未知';
    if (n >= 1e8) return `${(n / 1e8).toFixed(1).replace(/\.0$/, '')} 亿`;
    if (n >= 1e4) return `${(n / 1e4).toFixed(1).replace(/\.0$/, '')} 万`;
    return String(n);
  }

  function ageText(createdAt, now) {
    if (!createdAt) return '';
    const days = Math.max(0, Math.floor(((Number(now) || Date.now()) - createdAt) / DAY));
    const d = new Date(createdAt);
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (days < NEW_ACCOUNT_DAYS) return `新号 · 注册 ${days} 天（${ym}）`;
    const years = days / 365.25;
    return `${ym} 注册（约 ${years >= 1 ? `${Math.floor(years)} 年` : `${Math.floor(days / 30)} 个月`}）`;
  }

  /** 你与作者的关注关系；某一方向未知时只写已知的那一方向，不猜 */
  function relationText(a) {
    const you = a.isFollowing === true ? true : a.isFollowing === false ? false : null;
    const them = a.followedBy === true ? true : a.followedBy === false ? false : null;
    if (you === null && them === null) return '';
    if (you && them) return '互相关注';
    if (you === false && them === false) return '互不关注';
    if (them) return you === false ? 'ta 关注了你（你没有关注 ta）' : 'ta 关注了你';
    if (you) return them === false ? '你关注了 ta（ta 没有关注你）' : '你关注了 ta';
    return you === false ? '你没有关注 ta' : 'ta 没有关注你';
  }

  const PARODY_LABELS = { Parody: '模仿账号', Commentary: '评论账号', Fan: '粉丝账号' };

  /**
   * 详情面板「作者底细」的行：[[标签, 值], …]；没有资料时返回空数组。
   * selfHandle：当前登录账号（作者就是自己时不写关注关系）。
   */
  function authorRows(a, opts) {
    if (!a) return [];
    const o = opts || {};
    const rows = [];
    const follow = [a.followers != null ? `${fmtCount(a.followers)} 粉丝` : '', a.following != null ? `${fmtCount(a.following)} 关注` : ''].filter(Boolean).join(' · ');
    if (follow) rows.push(['粉丝 / 关注', follow]);
    const age = ageText(a.createdAt, o.now);
    if (age) rows.push(['注册', age]);
    const self = o.selfHandle && String(o.selfHandle).toLowerCase() === a.key;
    const rel = self ? '' : relationText(a);
    if (rel) rows.push(['关系', rel]);
    const marks = [];
    if (a.verifiedType === 'Business') marks.push('机构认证');
    else if (a.verifiedType === 'Government') marks.push('政府认证');
    else if (a.verified === true) marks.push('蓝V');
    if (a.parody) marks.push(PARODY_LABELS[a.parody] || a.parody);
    if (a.protected === true) marks.push('受保护（推文不公开）');
    if (marks.length) rows.push(['标识', marks.join(' · ')]);
    if (a.affiliate) rows.push(['所属机构', a.affiliate]);
    if (a.category) rows.push(['职业分类', a.category]);
    if (a.location) rows.push(['自填地区', a.location]);
    if (a.website) rows.push(['网站', a.website]);
    if (a.bio) rows.push(['简介', a.bio.length > 160 ? `${a.bio.slice(0, 159)}…` : a.bio]);
    return rows;
  }

  const api = { NEW_ACCOUNT_DAYS, authorFromUser, extractAuthors, mergeAuthor, authorRows, ageText, relationText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { xcosAuthor: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
