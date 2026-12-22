/*
 * X Creator OS · 全量备份里的上游（XGuru）设置（使用反馈：重装扩展后所有设置都要重新填一次）。
 *
 * 上游的面板设置在 settings，对标账号、风格卡与评论区黑名单在 acct:<handle>，原先都不在备份里。这里决定带哪些、怎么校验：
 *  - 设置按白名单逐项带出（SETTINGS）；没列进来的一律不带，原因写在 EXCLUDED。上游新增设置时测试会提醒归类。
 *  - 账号级只带用户自己加的：对标账号（名称、赛道、头像、风格卡文字、作为写作分身的使用次数）与黑名单。推文缓存、数据统计、接口模板都能重新获取，不带。
 *  - 导入的文件当作不可信数据：逐项校验类型与取值；合并只补本机没有的，不删也不改本机已有的。
 * 本文件是纯函数，Node 可测；写入在设置页（options.js）。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const mod = (name, file) => (isNode ? require(file) : (root.XP && root.XP[name]));
  const Store = () => mod('store', './store.js');
  const B = () => mod('benchmarks', './benchmarks.js');
  const RG = () => mod('replyGuard', './reply-guard.js');
  const Voices = () => mod('xcosVoices', './xcos-voices.js');

  const SETTINGS_KEY = 'settings';
  const ACCT_PREFIX = 'acct:';
  const MAX_CREATORS = 300;
  const MAX_BLACKLIST = 500; // 与 reply-guard.js 的 MAX_BLACKLIST_ITEMS 相同
  const KEY_RE = /^[a-z0-9_]{1,15}$/;

  const plain = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  const bool = (v) => (typeof v === 'boolean' ? v : undefined);
  const oneOf = (...list) => (v) => (list.includes(v) ? v : undefined);
  const count = (v) => (Number.isFinite(v) && v >= 1 && v <= 1e10 ? Math.round(v) : undefined);
  const word = (v) => (typeof v === 'string' && /^[a-z0-9_]{1,40}$/i.test(v) ? v : undefined);
  const handle = (v) => (v === '' || (typeof v === 'string' && /^[A-Za-z0-9_]{1,15}$/.test(v)) ? v : undefined);
  const zone = (v) => (typeof v === 'string' && /^[A-Za-z0-9_+\-/]{1,60}$/.test(v) ? v : undefined);
  const text = (max) => (v) => (typeof v === 'string' ? v.replace(/\u0000/g, '').replace(/\r\n?/g, '\n').trim().slice(0, max) : undefined);

  /** 带进备份的上游设置：键 → [名称, 校验]；校验不通过返回 undefined，该项跳过 */
  const SETTINGS = {
    copilotPersona: ['小精灵设定', text(2000)],
    copilotVoiceHandle: ['写稿默认分身', handle],
    copilotTemplate: ['写稿默认写法', word],
    copilotReplyTemplate: ['回复默认写法', word],
    copilotFeedBtn: ['推文旁的写稿按钮', bool],
    copilotAutoPeek: ['小精灵主动提醒', bool],
    copilotPeekFreq: ['小精灵提醒频率', oneOf('normal', 'low')],
    replyGuardAutoPeek: ['评论区巡检提醒', bool],
    replyGuardPeekFreq: ['巡检提醒频率', oneOf('normal', 'low')],
    replyGuardWindowHours: ['巡检时间范围（小时）', oneOf(12, 24, 48, 72, 168)],
    replyGuardBatchLimit: ['巡检每批条数', oneOf(3, 5, 8, 10)],
    replyGuardVoiceHandle: ['巡检默认分身', handle],
    feedVelocityBadge: ['推文旁的流速标记', bool],
    embedSidebar: ['面板嵌入右侧栏', bool],
    lang: ['界面语言', oneOf('auto', 'zh', 'en')],
    timezone: ['时区', zone],
    impressionTarget: ['曝光目标', count],
    followerTarget: ['粉丝目标', count],
  };

  /** 不带的上游设置与原因 */
  const EXCLUDED = {
    aiProvider: '上游自带的 AI 引擎：与 Key 配套；接口地址不从文件恢复，避免本机保存的 Key 被发往文件里写的地址',
    aiBaseUrl: '同上',
    aiModel: '同上',
    proActive: 'XGuru Pro 登录状态',
    proEmail: 'XGuru Pro 登录状态',
    proPlan: 'XGuru Pro 登录状态',
    proPeriodEnd: 'XGuru Pro 登录状态',
    proSyncedAt: 'XGuru Pro 登录状态',
    autoSync: '固定值',
    syncIntervalMin: '固定值',
    collapsed: '界面当前状态',
    pos: '界面当前状态',
    tab: '界面当前状态',
    range: '界面当前状态',
    sortBy: '界面当前状态',
    lastShareTemplate: '界面当前状态',
    panelTab: '界面当前状态',
    radarFilter: '界面当前状态',
    bmTrack: '界面当前状态',
    bmRange: '界面当前状态',
    bmSort: '界面当前状态',
  };

  function pickSettings(raw) {
    const out = {};
    if (!plain(raw)) return out;
    for (const k of Object.keys(SETTINGS)) {
      if (!Object.prototype.hasOwnProperty.call(raw, k)) continue;
      const v = SETTINGS[k][1](raw[k]);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }

  /** 头像只认 X 的图片域名，其他地址不带（否则打开面板就会向文件里写的地址发请求） */
  function safeAvatar(v) {
    return typeof v === 'string' && v.length <= 300 && /^https:\/\/pbs\.twimg\.com\/[\w\-./%]+$/.test(v) ? v : '';
  }

  const nameOf = (v, max, fallback) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '') || fallback;

  /** 对标账号列表；导出时的风格卡是对象（{ text }），文件里是文字，两种都认 */
  function pickCreators(list) {
    const Bm = B();
    const seen = new Set();
    const out = [];
    for (const c of Array.isArray(list) ? list : []) {
      const h = plain(c) && typeof c.handle === 'string' ? handle(c.handle) : '';
      if (!h || seen.has(h.toLowerCase()) || out.length >= MAX_CREATORS) continue;
      seen.add(h.toLowerCase());
      const card = text(Bm.MAX_STYLE_CARD_LEN)(plain(c.styleCard) ? c.styleCard.text : c.styleCard) || '';
      const item = { handle: h, name: nameOf(c.name, 60, h), track: Bm.PRESET_TRACKS.some((t) => t.id === c.track) ? c.track : 'custom' };
      const avatar = safeAvatar(c.avatar);
      if (avatar) item.avatar = avatar;
      if (card) item.styleCard = card;
      const uses = Voices().usesOf(c);
      if (uses) item.voiceUses = uses;
      out.push(item);
    }
    return out;
  }

  function pickBlacklist(list) {
    const Rg = RG();
    const seen = new Set();
    const out = [];
    for (const x of Array.isArray(list) ? list : []) {
      const h = plain(x) && typeof x.handle === 'string' ? handle(x.handle) : '';
      if (!h || seen.has(h.toLowerCase()) || out.length >= MAX_BLACKLIST) continue;
      seen.add(h.toLowerCase());
      out.push({ handle: h, name: nameOf(x.name, 64, ''), reason: Rg.normalizeReason(x.reason) });
    }
    return out;
  }

  function pickAccount(display, creators, blacklist) {
    const c = pickCreators(creators);
    const b = pickBlacklist(blacklist);
    return c.length || b.length ? { account: display, creators: c, blacklist: b } : null;
  }

  /** 从整份存储里取出要进备份的上游设置；没有时 settings 为 null、accounts 为空 */
  function exportUpstream(all) {
    const a = plain(all) ? all : {};
    const out = { settings: plain(a[SETTINGS_KEY]) ? pickSettings(a[SETTINGS_KEY]) : null, accounts: {} };
    for (const k of Object.keys(a)) {
      if (!k.startsWith(ACCT_PREFIX) || !plain(a[k])) continue;
      const key = k.slice(ACCT_PREFIX.length);
      if (!KEY_RE.test(key)) continue;
      const display = typeof a[k].handle === 'string' && a[k].handle.toLowerCase() === key ? a[k].handle : key;
      const item = pickAccount(display, a[k].benchmarks && a[k].benchmarks.list, a[k].replyGuard && a[k].replyGuard.blacklist);
      if (item) out.accounts[key] = item;
    }
    return out;
  }

  /** 校验备份文件里的 upstream；旧备份没有这一项时返回 null */
  function parseUpstream(raw) {
    if (!plain(raw)) return null;
    const accounts = {};
    const src = plain(raw.accounts) ? raw.accounts : {};
    for (const key of Object.keys(src)) {
      if (!KEY_RE.test(key) || key === '__proto__' || !plain(src[key])) continue;
      const display = typeof src[key].account === 'string' && src[key].account.toLowerCase() === key ? src[key].account : key;
      const item = pickAccount(display, src[key].creators, src[key].blacklist);
      if (item) accounts[key] = item;
    }
    return { settings: plain(raw.settings) ? pickSettings(raw.settings) : null, accounts };
  }

  function show(key, v) {
    if (typeof v === 'boolean') return v ? '开' : '关';
    if (key === 'copilotPersona') return v ? `${[...v].length} 字` : '空';
    if (v === '') return '无';
    return v === 'auto' ? '自动' : String(v);
  }

  /** 恢复前列出会变化的项。返回 { patch, changes: [文字] } */
  function settingsPlan(current, incoming) {
    const cur = Object.assign({}, Store().DEFAULT_SETTINGS, plain(current) ? current : {});
    const inc = pickSettings(incoming);
    const patch = {};
    const changes = [];
    for (const k of Object.keys(inc)) {
      if (inc[k] === cur[k]) continue;
      patch[k] = inc[k];
      changes.push(`${SETTINGS[k][0]}：${show(k, cur[k])} → ${show(k, inc[k])}`);
    }
    return { patch, changes };
  }

  /** 本机还没改过任何一项（刚安装）：恢复设置不会盖掉什么 */
  function isPristine(current) {
    const def = Store().DEFAULT_SETTINGS;
    const cur = plain(current) ? current : {};
    return Object.keys(SETTINGS).every((k) => cur[k] === undefined || cur[k] === def[k]);
  }

  /** 并入一个账号：只补本机没有的对标账号、风格卡与黑名单，本机已有的不动。返回新增条数 */
  function mergeAccount(acct, item, now) {
    const Bm = B();
    const Rg = RG();
    const counts = { creators: 0, cards: 0, blacklist: 0 };
    // addBenchmark 与 addToBlacklist 都插到最前：倒着加，保持原来的顺序
    for (const c of item.creators.slice().reverse()) {
      const local = Bm.findBenchmark(acct, c.handle);
      const entry = local || Bm.addBenchmark(acct, { handle: c.handle, name: c.name, avatar: c.avatar || '', track: c.track }, now);
      if (!entry) continue;
      if (!local) counts.creators++;
      if (c.styleCard && !(entry.styleCard && entry.styleCard.text)) {
        Bm.saveBenchmarkStyleCard(acct, c.handle, c.styleCard, { now, isEdited: false });
        counts.cards++;
      }
      // 写作分身的使用次数（决定分身的排列顺序）：本机没有计数时才用备份里的
      if (c.voiceUses && !Voices().usesOf(entry)) entry.voiceUses = c.voiceUses;
    }
    const room = MAX_BLACKLIST - Rg.ensureReplyGuardState(acct).blacklist.length;
    const fresh = item.blacklist.filter((x) => !Rg.isBlacklisted(acct, x.handle)).slice(0, Math.max(0, room));
    for (const x of fresh.reverse()) {
      Rg.addToBlacklist(acct, x, now);
      counts.blacklist++;
    }
    return counts;
  }

  const api = { SETTINGS_KEY, ACCT_PREFIX, SETTINGS, EXCLUDED, MAX_CREATORS, MAX_BLACKLIST, exportUpstream, parseUpstream, settingsPlan, isPristine, mergeAccount, safeAvatar };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { xcosUpstream: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
