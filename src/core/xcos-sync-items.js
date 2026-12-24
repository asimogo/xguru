/*
 * X Creator OS · 云端同步：同步什么、怎么拆、两边都改过时怎么合（纯函数，docs/ARCHITECTURE.md §7.15）。
 *
 * 本机存储里一个键常常装着很多东西（一个账号的全部数据是一个键）。整键同步的话，两台电脑各改一处就会互相盖掉，
 * 所以拆成小项：每个设置一项、每个分身一项、每份草稿一项、每天的评估与决策各一项。项的名字像路径：
 *   set/<字段>  cfg/<字段>  acct/<账号>/<部分>  strategy/<账号>  data/<账号>/ev/<日期>  growth/<账号>/links  draft/<账号>/<id>
 * 没列进来的一律不同步，原因写在 EXCLUDED 与 ACCT_SKIPPED；上游新增存储键或字段时测试会提醒归类。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const UP = () => (isNode ? require('./xcos-upstream.js') : root.XP.xcosUpstream);
  const Store = () => (isNode ? require('./store.js') : root.XP.store);
  const Learn = () => (isNode ? require('./radar-learn.js') : root.XP.radarLearn);
  const Safety = () => (isNode ? require('./safety.js') : root.XP.safety);

  const SETTINGS = 'settings';
  const CONFIG = 'xcos:config';
  const ONBOARD = 'xcos:onboardDismissed';
  const PREFIX = { acct: 'acct:', strategy: 'xcos:strategy:', data: 'xcos:data:', growth: 'xcos:growth:', draft: 'xcos:draft:' };
  const AI_KEYS = { 'key/ai': 'xcos:aiKey', 'key/xguru': 'xguruAiKey' };
  /** 上游自带 AI 引擎的三项放在一起，避免地址换了模型没换 */
  const AI_SETTINGS = ['aiProvider', 'aiBaseUrl', 'aiModel'];

  /** 不同步的存储键与原因 */
  const EXCLUDED = {
    lastHandle: '这台电脑上次看的账号',
    xguruProToken: 'XGuru Pro 令牌',
    debugLogs: '诊断日志',
    'xcos:chatgpt': 'ChatGPT 登录',
    'xcos:chatgptTokens': 'ChatGPT 登录',
    'xcos:chatgptPending': 'ChatGPT 登录',
    'xcos:chatgptState': 'ChatGPT 登录',
    'xcos:chatgptSaved': 'ChatGPT 登录',
    'xcos:usage': '这台电脑当日的 AI 用量',
    'xcos:aiCompat': '自动记住的参数调整，会重新得到',
    'xcos:sync': '同步状态本身',
    'xcos:syncSecret': '连接码',
    'xcos:syncState': '同步状态本身',
    'xcos:opportunity:': '选题研究记录与摘录，只在这台电脑',
    'xcos:writing-rules:': '个人改稿规则，只在这台电脑',
    'xcos:brief:': '每日选题简报，只在这台电脑',
    'xcos:brief-usage': '这台电脑当日的简报次数',
  };

  /** acct:<handle> 里按原样合成一项的字段 */
  const ACCT_GROUPS = {
    base: ['handle', 'displayName', 'userId', 'avatar', 'onboardStarted', 'onboardSpotlightDismissed', 'onboardCelebrated', 'onboardHomeHintPending'],
    stats: ['analyticsLocked', 'recent', 'recentHourly', 'todayTrace', 'backfillHourly', 'verifiedFollowers', 'followers', 'ocr', 'updated'],
  };
  /** 单独成一项的字段 */
  const ACCT_SINGLE = { daily: 'daily', posts: 'posts', titles: 'articleTitles', formula: 'topFormula', prefilter: 'radarPrefilter', learn: 'radarFeedback' };
  const TEMPLATES = ['syncTemplates', 'radarTemplates', 'gqlTemplates'];
  /** 只同步其中一部分的字段：benchmarks 不含抓来的推文与候选，copilot 只要采用记录，replyGuard 不含提醒计数，postSnaps 只要近两天 */
  const ACCT_PARTIAL = ['benchmarks', 'copilot', 'replyGuard', 'postSnaps'].concat(TEMPLATES);
  const ACCT_SKIPPED = { pagePosts: '打开自己的主页或推文会重新得到', radar: '热点会重新获取', grokQuota: '会重新获取', rateLimitUntil: '这台电脑的请求限制' };
  const VOICE_FIELDS = ['handle', 'name', 'avatar', 'userId', 'track', 'addedAt', 'styleCard'];
  const SNAP_DAYS = 2;

  /**
   * X 网页版对所有访客相同的公开标识（与 net-tap.js 的 DEFAULT_BEARER 相同），不是用户的登录凭证。
   * 获取数据用的请求模板里只允许出现它；带了别的 authorization 的模板不同步，打开一次「分析」页会重新得到。
   */
  const PUBLIC_BEARER = 'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';

  /*
   * 每一项属于哪一类，决定什么时候送、服务器留不留旧版本：
   *  note    用户自己写的、选的：马上送，改掉或删掉的旧版本都留
   *  mark    自动产生的记录与计数：马上送，只在删除时留
   *  stat    从 X 取来的统计：每 30 分钟最多送一次，只在删除时留
   *  sealed  API Key、AI 接口地址，以及总开关与高风险功能的开关：加密后送，服务器看不到也改不了，不留旧版本
   */
  const SEALED = new Set(['cfg/ai', 'set/ai', 'key/ai', 'key/xguru']);
  const KIND = { set: 'note', cfg: 'sealed', strategy: 'note', flag: 'mark', opt: 'mark', data: 'mark', growth: 'mark', draft: 'mark' };
  const ACCT_KIND = {
    voice: 'note', blacklist: 'note', prefilter: 'note', base: 'mark', voiceuse: 'mark', dismissed: 'mark', replied: 'mark', adopted: 'mark', formula: 'mark', learn: 'mark',
    stats: 'stat', daily: 'stat', posts: 'stat', titles: 'stat', templates: 'stat', snaps: 'stat',
  };

  /** 认不出的项返回空串：可能是另一台电脑上更新的版本写的，本机不动它 */
  function kindOf(key) {
    if (SEALED.has(key)) return 'sealed';
    const [area, , part] = String(key).split('/');
    return (area === 'acct' ? ACCT_KIND[part] : KIND[area]) || '';
  }

  const plain = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  const list = (v) => (Array.isArray(v) ? v : []);
  const obj = (v) => (plain(v) ? v : {});
  const low = (v) => String(v || '').replace(/^@+/, '').trim().toLowerCase();
  const filled = (v) => (typeof v === 'object' && v !== null ? Object.keys(v).length > 0 : Boolean(v));
  const clone = (v) => JSON.parse(JSON.stringify(v));

  function pick(o, names) {
    const out = {};
    for (const n of names) if (o[n] !== undefined && o[n] !== null) out[n] = o[n];
    return out;
  }

  /** 头像会直接显示，只认 X 的图片域名（与导入备份相同），否则打开面板就会向云端写的地址发请求；其他地址不同步 */
  function pickSafe(o, names) {
    const out = pick(o, names);
    if (!UP().safeAvatar(out.avatar)) delete out.avatar;
    return out;
  }

  function dayOf(ms) {
    const n = Number(ms);
    return Number.isFinite(n) && n > 0 && n < 8.64e15 ? new Date(n).toISOString().slice(0, 10) : '0';
  }

  function publicTemplates(raw) {
    const out = {};
    for (const [op, tpl] of Object.entries(obj(raw))) {
      const headers = obj(tpl && tpl.headers);
      if (Object.keys(headers).every((h) => h.toLowerCase() !== 'authorization' || headers[h] === PUBLIC_BEARER)) out[op] = tpl;
    }
    return out;
  }

  /* ---------- 拆：本机存储 → 小项 ---------- */

  const KEY_RE = /^[a-z]+(\/[A-Za-z0-9_.:-]{1,80}){1,5}$/; // 与服务端 sync.input.ts 的规则相同

  /** opts.keys：API Key 是否也同步（默认不同步） */
  function split(all, opts) {
    const a = obj(all);
    const out = {};
    const put = (key, value) => {
      if (value !== undefined && value !== null && KEY_RE.test(key)) out[key] = value;
    };

    const settings = obj(a[SETTINGS]);
    for (const [f, [, check]] of Object.entries(UP().SETTINGS)) if (settings[f] !== undefined) put(`set/${f}`, check(settings[f]));
    const ai = pick(settings, AI_SETTINGS);
    if (filled(ai)) put('set/ai', ai);

    const cfg = obj(a[CONFIG]);
    if (typeof cfg.enabled === 'boolean') put('cfg/enabled', cfg.enabled);
    if (plain(cfg.growth)) put('cfg/growth', cfg.growth);
    if (plain(cfg.ai)) put('cfg/ai', cfg.ai);
    for (const f of Safety().SAFETY_FEATURES) if (typeof obj(cfg.safety)[f.key] === 'boolean') put(`cfg/safety/${f.key}`, cfg.safety[f.key]);
    if (a[ONBOARD]) put('flag/onboard', a[ONBOARD]);

    if (opts && opts.keys) {
      put('opt/keys', true);
      for (const [key, sk] of Object.entries(AI_KEYS)) if (typeof a[sk] === 'string' && a[sk]) put(key, a[sk]);
    }

    for (const [sk, v] of Object.entries(a)) {
      const area = Object.keys(PREFIX).find((p) => sk.startsWith(PREFIX[p]));
      if (!area || !plain(v)) continue;
      const h = sk.slice(PREFIX[area].length);
      if (area === 'strategy') put(`strategy/${h}`, v);
      else if (area === 'draft') put(`draft/${h.replace(':', '/')}`, v);
      else if (area === 'acct') splitAcct(`acct/${h}`, v, put);
      else if (area === 'data') splitData(`data/${h}`, v, put);
      else {
        if (filled(v.links)) put(`growth/${h}/links`, v.links);
        for (const [id, d] of Object.entries(obj(v.drafts))) put(`growth/${h}/draft/${id}`, d);
      }
    }
    return out;
  }

  function splitAcct(p, acct, put) {
    put(`${p}/base`, pickSafe(acct, ACCT_GROUPS.base));
    const stats = {};
    for (const f of ACCT_GROUPS.stats) if (f === 'updated' ? Object.values(obj(acct[f])).some(Boolean) : filled(acct[f])) stats[f] = acct[f];
    if (filled(stats)) put(`${p}/stats`, stats);
    for (const [part, f] of Object.entries(ACCT_SINGLE)) if (filled(acct[f])) put(`${p}/${part}`, acct[f]);
    const templates = {};
    for (const f of TEMPLATES) {
      const t = publicTemplates(acct[f]);
      if (filled(t)) templates[f] = t;
    }
    if (filled(templates)) put(`${p}/templates`, templates);
    const snaps = obj(acct.postSnaps);
    const days = Object.keys(snaps).sort().slice(-SNAP_DAYS);
    if (days.length) put(`${p}/snaps`, pick(snaps, days));

    const bm = obj(acct.benchmarks);
    const uses = {};
    for (const e of list(bm.list)) {
      const h = low(e && e.handle);
      if (!h) continue;
      put(`${p}/voice/${h}`, pickSafe(e, VOICE_FIELDS));
      if (e.voiceUses || e.lastUsedAsVoiceAt) uses[h] = pick(e, ['voiceUses', 'lastUsedAsVoiceAt']);
    }
    if (filled(uses)) put(`${p}/voiceuse`, uses);
    if (filled(bm.dismissed)) put(`${p}/dismissed`, bm.dismissed);
    if (filled(obj(acct.copilot).adopted)) put(`${p}/adopted`, acct.copilot.adopted);
    const rg = obj(acct.replyGuard);
    if (filled(rg.blacklist)) put(`${p}/blacklist`, rg.blacklist);
    if (filled(rg.repliedIds) || filled(rg.skippedIds)) put(`${p}/replied`, { repliedIds: list(rg.repliedIds), skippedIds: list(rg.skippedIds) });
  }

  function splitData(p, data, put) {
    const days = {};
    const add = (part, day, id, v) => {
      const key = `${p}/${part}/${day}`;
      (days[key] = days[key] || {})[id] = v;
    };
    for (const [k, r] of Object.entries(obj(data.evaluations))) if (plain(r)) add('ev', dayOf(r.evaluatedAt), k, r);
    for (const r of list(data.decisions)) if (plain(r) && r.id) add('dec', dayOf(r.createdAt), r.id, r);
    for (const [id, r] of Object.entries(obj(data.handled))) if (plain(r)) add('done', dayOf(r.at), id, r);
    for (const [key, v] of Object.entries(days)) put(key, v);
    if (filled(days) && data.displayHandle) put(`${p}/info`, { displayHandle: data.displayHandle });
  }

  /* ---------- 合：小项写回本机存储 ---------- */

  function storageKeyOf(key) {
    if (AI_KEYS[key]) return AI_KEYS[key];
    const [area, h, id] = String(key).split('/');
    if (area === 'set') return SETTINGS;
    if (area === 'cfg') return CONFIG;
    if (area === 'flag') return ONBOARD;
    if (area === 'draft') return `${PREFIX.draft}${h}:${id}`;
    return PREFIX[area] ? PREFIX[area] + h : '';
  }

  /** 这个存储键改了要不要看一遍有没有东西要同步 */
  function isSynced(storageKey) {
    return [SETTINGS, CONFIG, ONBOARD].concat(Object.values(AI_KEYS)).includes(storageKey) || Object.values(PREFIX).some((p) => storageKey.startsWith(p));
  }

  /**
   * patch：Map（项 → 新值，undefined 表示删除）；cur：相关存储键现在的值。
   * 返回 { set, remove }。只改 patch 里的那几项，同一个键里的其他内容不动。
   */
  function join(cur, patch) {
    const next = {};
    const whole = {};
    const touched = new Set();
    const at = (sk, make) => {
      if (!next[sk]) next[sk] = plain(cur[sk]) ? clone(cur[sk]) : make();
      return next[sk];
    };
    // 分身先于它的使用次数
    const keys = [...patch.keys()].sort((a, b) => Number(a.endsWith('/voiceuse')) - Number(b.endsWith('/voiceuse')));
    for (const key of keys) {
      const sk = storageKeyOf(key);
      const v = patch.get(key);
      const p = key.split('/');
      if (!sk) continue;
      if (AI_KEYS[key] || ['flag', 'strategy', 'draft'].includes(p[0])) {
        whole[sk] = v;
        continue;
      }
      if (v === undefined && !next[sk] && !plain(cur[sk])) continue;
      touched.add(sk);
      if (p[0] === 'set') joinSetting(at(sk, () => ({})), p[1], v);
      else if (p[0] === 'cfg') joinConfig(at(sk, () => ({})), p, v);
      else if (p[0] === 'acct') joinAcct(at(sk, () => Store().emptyAccount(p[1])), p[2], p[3], v);
      else if (p[0] === 'data') joinData(at(sk, () => ({ handle: p[1], evaluations: {}, latestByTweet: {}, decisions: [], handled: {} })), p[2], p[3], v);
      else joinGrowth(at(sk, () => ({ handle: p[1], links: {}, drafts: {}, updatedAt: 0 })), p, v);
    }
    const set = {};
    const remove = [];
    for (const sk of touched) {
      if (isEmpty(sk, next[sk], patch)) remove.push(sk);
      else set[sk] = next[sk];
    }
    for (const [sk, v] of Object.entries(whole)) {
      if (v === undefined) remove.push(sk);
      else set[sk] = v;
    }
    return { set, remove };
  }

  /** 删完之后什么都不剩的键整个去掉；账号只有在另一台电脑上清空过、且本机没有自己加的内容时才算 */
  function isEmpty(sk, v, patch) {
    if (sk === SETTINGS) return !filled(v); // 界面当前状态不同步，还在的话这个键要留着
    const left = Object.keys(split({ [sk]: v }));
    if (!sk.startsWith(PREFIX.acct)) return !left.length;
    const base = `acct/${sk.slice(PREFIX.acct.length)}/base`;
    return patch.has(base) && patch.get(base) === undefined && left.every((k) => k === base || kindOf(k) === 'stat');
  }

  function assign(o, name, v) {
    if (v === undefined) delete o[name];
    else o[name] = v;
  }

  function joinSetting(s, field, v) {
    if (field === 'ai') {
      for (const f of AI_SETTINGS) assign(s, f, v && typeof v[f] === 'string' ? v[f] : undefined);
      return;
    }
    const def = UP().SETTINGS[field];
    if (def) assign(s, field, v === undefined ? undefined : def[1](v));
  }

  function joinConfig(cfg, p, v) {
    if (p[1] !== 'safety') {
      assign(cfg, p[1], v);
      return;
    }
    cfg.safety = obj(cfg.safety);
    assign(cfg.safety, p[2], v);
  }

  function joinAcct(acct, part, id, v) {
    const blank = Store().emptyAccount(acct.handle);
    const reset = (f, value) => assign(acct, f, value === undefined ? blank[f] : value);
    if (ACCT_GROUPS[part]) {
      const from = v ? pickSafe(v, ACCT_GROUPS[part]) : {};
      for (const f of ACCT_GROUPS[part]) if (from[f] !== undefined || !(f === 'handle' || (v && f === 'avatar'))) reset(f, from[f]);
      return;
    }
    if (ACCT_SINGLE[part]) {
      reset(ACCT_SINGLE[part], v);
      return;
    }
    if (part === 'templates') {
      for (const f of TEMPLATES) reset(f, v && v[f] ? publicTemplates(v[f]) : undefined);
      return;
    }
    if (part === 'snaps') {
      acct.postSnaps = Object.assign({}, acct.postSnaps, v);
      return;
    }
    acct.benchmarks = Object.assign({}, blank.benchmarks, acct.benchmarks);
    acct.copilot = Object.assign({}, blank.copilot, acct.copilot);
    acct.replyGuard = Object.assign({}, blank.replyGuard, acct.replyGuard);
    const bm = acct.benchmarks;
    bm.list = list(bm.list);
    if (part === 'voice') joinVoice(bm, id, v);
    else if (part === 'voiceuse') {
      for (const e of bm.list) Object.assign(e, pick(obj(obj(v)[low(e.handle)]), ['voiceUses', 'lastUsedAsVoiceAt']));
    } else if (part === 'dismissed') bm.dismissed = list(v);
    else if (part === 'adopted') acct.copilot.adopted = list(v);
    else if (part === 'blacklist') acct.replyGuard.blacklist = list(v);
    else if (part === 'replied') Object.assign(acct.replyGuard, { repliedIds: list(v && v.repliedIds), skippedIds: list(v && v.skippedIds) });
  }

  /** 已有的分身只更新这几项，抓来的推文不动；新的按加入时间插到对应位置（列表是新的在前） */
  function joinVoice(bm, id, v) {
    const found = bm.list.find((e) => low(e && e.handle) === id);
    if (v === undefined) {
      bm.list = bm.list.filter((e) => e !== found);
      return;
    }
    const entry = found || { followers: 0, updatedAt: 0, lastUsedAsVoiceAt: 0, posts: [], maxViews7d: 0, lastError: null };
    Object.assign(entry, { handle: id, name: '', avatar: entry.avatar || '', userId: '', track: 'custom', addedAt: 0, styleCard: null }, pickSafe(v, VOICE_FIELDS));
    if (found) return;
    const i = bm.list.findIndex((e) => (Number(e.addedAt) || 0) < entry.addedAt);
    bm.list.splice(i < 0 ? bm.list.length : i, 0, entry);
  }

  function joinData(data, part, day, v) {
    if (part === 'info') {
      if (v && v.displayHandle) data.displayHandle = v.displayHandle;
      return;
    }
    const records = obj(v);
    if (part === 'dec') {
      data.decisions = list(data.decisions).filter((r) => r && (!r.id || (dayOf(r.createdAt) !== day && !records[r.id]))).concat(Object.values(records))
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || (a.id < b.id ? -1 : 1));
      return;
    }
    const [name, time] = part === 'ev' ? ['evaluations', 'evaluatedAt'] : ['handled', 'at'];
    const kept = {};
    for (const [k, r] of Object.entries(obj(data[name]))) if (dayOf(r && r[time]) !== day) kept[k] = r;
    data[name] = Object.assign(kept, records);
    if (part !== 'ev') return;
    data.latestByTweet = {};
    const newest = Object.keys(data.evaluations).sort((a, b) => (data.evaluations[a].evaluatedAt || 0) - (data.evaluations[b].evaluatedAt || 0));
    for (const k of newest) if (data.evaluations[k].tweetId) data.latestByTweet[data.evaluations[k].tweetId] = k;
  }

  function joinGrowth(st, p, v) {
    if (p[2] === 'links') st.links = obj(v);
    else if (p[2] === 'draft') {
      st.drafts = obj(st.drafts);
      assign(st.drafts, p[3], v);
    }
    st.updatedAt = Object.values(obj(st.drafts)).reduce((m, d) => Math.max(m, Number(d && d.updatedAt) || 0), Number(st.updatedAt) || 0);
  }

  /* ---------- 同一项两边都改过 ---------- */

  function unionBy(older, newer, idOf, better) {
    const map = new Map();
    for (const x of list(older).concat(list(newer))) {
      const id = idOf(x);
      if (!map.has(id) || !better || better(x, map.get(id))) map.set(id, x);
    }
    return [...map.values()];
  }
  const desc = (f) => (a, b) => (Number(b[f]) || 0) - (Number(a[f]) || 0);
  const tail = (a, b, max) => [...new Set(list(a).concat(list(b)))].slice(-max);

  /** 记录类取两边的合集，同一条以后改的为准；其余的以后改的为准 */
  function merge(key, local, remote, localIsNewer) {
    const [older, newer] = localIsNewer ? [remote, local] : [local, remote];
    const [area, , part] = key.split('/');
    if ((area === 'data' && part !== 'info') || (area === 'growth' && part === 'links')) return Object.assign({}, older, newer);
    if (area !== 'acct') return newer;
    if (['daily', 'titles', 'formula', 'snaps'].includes(part)) return Object.assign({}, older, newer);
    if (part === 'posts') return unionBy(older, newer, (p) => p.id, (a, b) => (a.seenAt || 0) >= (b.seenAt || 0)).sort(desc('createdAt'));
    if (part === 'blacklist') return unionBy(older, newer, (x) => low(x && x.handle)).sort(desc('addedAt')).slice(0, UP().MAX_BLACKLIST);
    if (part === 'adopted') return unionBy(older, newer, (x) => `${x.at}|${x.snippet}`).sort(desc('at')).slice(0, 50);
    if (part === 'learn') return Learn().merge(older, newer);
    if (part === 'dismissed') return tail(older, newer, 500);
    if (part === 'replied') return { repliedIds: tail(older.repliedIds, newer.repliedIds, 400), skippedIds: tail(older.skippedIds, newer.skippedIds, 400) };
    if (part === 'voiceuse') {
      const out = Object.assign({}, older, newer);
      for (const h of Object.keys(out)) {
        const a = obj(older[h]);
        const b = obj(newer[h]);
        out[h] = { voiceUses: Math.max(a.voiceUses || 0, b.voiceUses || 0), lastUsedAsVoiceAt: Math.max(a.lastUsedAsVoiceAt || 0, b.lastUsedAsVoiceAt || 0) };
      }
      return out;
    }
    if (part === 'voice') {
      // 风格卡看它自己的更新时间：一边提炼了风格卡、另一边只改了赛道时，两处都保留
      const cards = [older.styleCard, newer.styleCard].filter((c) => c && c.text).sort(desc('updatedAt'));
      return Object.assign({}, newer, { styleCard: cards[0] || null });
    }
    return newer;
  }

  /** 本机已经有用户自己的数据：第一次连接时不能不问就用云端的盖掉。打开 X 页面时自动产生的空账号记录不算 */
  function hasOwnData(all) {
    const a = obj(all);
    return Boolean(a[CONFIG]) || !UP().isPristine(a[SETTINGS])
      || Object.keys(split(a)).some((k) => !/^(set|flag)\//.test(k) && !k.endsWith('/base'));
  }

  /* ---------- 内容指纹：键的顺序不同、内容相同的算同一份 ---------- */

  function stable(v) {
    if (Array.isArray(v)) return `[${v.map((x) => stable(x === undefined ? null : x)).join(',')}]`;
    if (!plain(v)) return JSON.stringify(v === undefined ? null : v);
    return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  }

  /** cyrb53；只用来判断内容有没有变，不用于安全用途 */
  function hashOf(value) {
    const s = stable(value);
    let a = 0xdeadbeef;
    let b = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return `${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}.${s.length.toString(36)}`;
  }

  /* ---------- 给人看的名称 ---------- */

  const PART_LABELS = {
    base: '账号资料', stats: '数据统计', daily: '每日数据', posts: '帖子数据', titles: '文章标题', templates: '同步模板', snaps: '当日曝光记录',
    voiceuse: '分身使用次数', dismissed: '不再推荐的账号', replied: '巡检已处理记录', adopted: '采用过的草稿记录', formula: '爆款公式', blacklist: '评论区黑名单', prefilter: '智能初筛与关注的主题', learn: '智能初筛的反馈',
  };
  const DATA_LABELS = { ev: '评估缓存', dec: '决策记录', done: '已处理标记', info: '账号名' };

  function labelOf(key) {
    const [area, h, part, id] = String(key).split('/');
    if (SEALED.has(key)) return area === 'key' ? 'API Key' : 'AI 接口设置';
    if (area === 'set') return (UP().SETTINGS[h] || [h])[0];
    if (area === 'cfg') {
      const f = h === 'safety' && Safety().SAFETY_FEATURES.find((x) => x.key === part);
      return f ? f.zh : { enabled: '总开关', growth: '续写与回看开关' }[h] || h;
    }
    if (area === 'opt') return '同步 API Key 的开关';
    if (area === 'flag') return '首次引导已关闭';
    const who = `@${h} 的`;
    if (area === 'strategy') return `${who}账号战略`;
    if (area === 'draft') return `${who}未发布草稿`;
    if (area === 'growth') return who + (part === 'links' ? '续篇关联' : '续篇草稿');
    if (area === 'data') return who + (DATA_LABELS[part] || part);
    return part === 'voice' ? `${who}分身 @${id}` : who + (PART_LABELS[part] || part);
  }

  const api = {
    AI_KEYS, AI_SETTINGS, EXCLUDED, ACCT_GROUPS, ACCT_SINGLE, ACCT_PARTIAL, ACCT_SKIPPED, PUBLIC_BEARER,
    kindOf, split, join, storageKeyOf, isSynced, merge, hasOwnData, hashOf, labelOf,
  };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { xcosSyncItems: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
