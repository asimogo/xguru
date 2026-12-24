/*
 * X Creator OS 全局配置与安全策略：
 * 1. 统一维护 chrome.storage.local['xcos:config']（页内开关、上游高风险功能开关、AI 网关配置）；
 * 2. 上游高风险功能（定时重放、自动巡检、自动发布、Grok）默认全部关闭，
 *    配置加载完成前一律按关闭处理（fail-closed）；
 *    上游的 XGuru Pro 云服务（proCloud）不在列表里，因此始终关闭、没有开关，由自己的后端代替（ARCHITECTURE.md §7.15）；
 * 3. 纯函数部分（normalizeConfig 等）可在 Node 中测试。
 */
(function (root) {
  'use strict';

  const CONFIG_KEY = 'xcos:config';
  const CONFIG_SCHEMA_VERSION = 1;

  /** 上游已有、默认关闭的高风险行为；文案供设置页展示 */
  const SAFETY_FEATURES = [
    {
      key: 'autoAnalyticsSync',
      zh: '自动同步创作者数据',
      desc: '页面可见时每 3 分钟以登录态重放「数据分析」与收益接口。关闭后仍可手动同步，访问分析页时也会被动更新。',
    },
    {
      key: 'autoRadarSync',
      zh: '自动刷新热点雷达',
      desc: '每 15 分钟重放一次首页时间线请求。关闭后只使用正常浏览时看到的推文。',
    },
    {
      key: 'autoBenchmarkSync',
      zh: '自动拉取标杆账号',
      desc: '每 10 分钟后台请求最多 2 个标杆账号的资料与推文。关闭后可在标杆页手动拉取。',
    },
    {
      key: 'autoReplyGuardScan',
      zh: '评论区自动巡检',
      desc: '每 15 分钟请求通知与推文详情接口，并自动调用 AI 批量起草回复。关闭后仍可手动打开巡检。',
    },
    {
      key: 'copilotAutoPeek',
      zh: '小精灵自动弹出',
      desc: '发现热点时自动弹出写稿面板，并查询 Grok 额度。',
    },
    {
      key: 'autoTopFormula',
      zh: '爆款公式自动 AI 解读',
      desc: '数据更新时自动调用 AI 解读爆款公式。关闭后仍可手动点击刷新。',
    },
    {
      key: 'autoPublishClick',
      zh: '一键发布（由插件点击发布按钮）',
      desc: '填入编辑器后由插件点击 X 的「发布 / 回复」按钮。关闭后只填入，由你本人检查并点击发布。',
    },
    {
      key: 'xGrok',
      zh: '使用 X Grok 引擎',
      desc: '借用 X 网页签名与登录会话调用 Grok 内部接口，并读取 ct0 Cookie。存在账号风控风险。',
    },
  ];

  const DEFAULT_SAFETY = Object.freeze(SAFETY_FEATURES.reduce((acc, f) => {
    acc[f.key] = false;
    return acc;
  }, {}));

  const DEFAULT_AI = Object.freeze({
    enabled: false,
    // 调用方式：api = 用自己的 API Key 由扩展后台请求；chatgpt = 用 ChatGPT 账号登录（Sign in with ChatGPT），请求计入订阅额度；
    // manual = 手动转交（复制提示词到 ChatGPT 等聊天工具，再把回复粘贴回来，扩展不发任何请求）
    mode: 'api',
    chatgptModel: '', // ChatGPT 账号模式下使用的模型（从登录账号可用的模型列表中选择）
    // 记住 ChatGPT 登录：默认关闭（令牌只在内存）；打开后续期令牌另存本机，浏览器重启或扩展重载后不必重新登录
    chatgptRemember: false,
    relayModelLabel: '', // 手动转交时记录在评估里的模型名（可选，由用户填写，不做核实）
    provider: 'openai-compatible',
    baseUrl: '',
    model: '',
    jsonMode: true,
    temperature: 0.2,
    timeoutMs: 60000, // 推理型模型常需 20–60 秒；只是上限
    maxRetries: 1,
    maxConcurrent: 2,
    dailyBudget: 100,
    // 高级请求参数：默认「自动」，由网关按服务商默认值与「参数不支持」的报错自动调整；用户可在设置页手动指定
    tokenParam: 'auto', // auto | max_completion_tokens | max_tokens
    reasoningHeadroom: 6000, // 使用 max_completion_tokens 时为内部推理预留的输出额度（只是上限）
    temperatureMode: 'auto', // auto（被拒时省略）| omit（始终不发送）
    reasoningEffort: '', // '' = 不发送，由模型决定
  });

  /** reasoning_effort 的取值（来自 API 参数定义，不是模型列表）；并非每个模型都支持全部取值 */
  const REASONING_EFFORTS = Object.freeze(['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
  const TOKEN_PARAMS = Object.freeze(['auto', 'max_completion_tokens', 'max_tokens']);
  const TEMPERATURE_MODES = Object.freeze(['auto', 'omit']);
  const AI_MODES = Object.freeze(['api', 'chatgpt', 'manual']);

  const DEFAULT_CONFIG = Object.freeze({
    schemaVersion: CONFIG_SCHEMA_VERSION,
    enabled: true,
    safety: DEFAULT_SAFETY,
    ai: DEFAULT_AI,
  });

  function clampInt(v, min, max, fallback) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function clampNum(v, min, max, fallback) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  /** 只接受 https，或本机调试用的 http://localhost / 127.0.0.1；返回去掉末尾斜杠的地址，非法时返回空串 */
  function normalizeBaseUrl(raw) {
    const s = String(raw || '').trim().replace(/\/+$/, '');
    if (!s) return '';
    let u;
    try {
      u = new URL(s);
    } catch (e) {
      return '';
    }
    const isLocal = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLocal)) return '';
    if (u.username || u.password) return '';
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
  }

  function normalizeAiConfig(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    return {
      enabled: r.enabled === true,
      mode: AI_MODES.includes(r.mode) ? r.mode : DEFAULT_AI.mode,
      chatgptModel: String(r.chatgptModel || '').trim().slice(0, 120),
      chatgptRemember: r.chatgptRemember === true,
      relayModelLabel: String(r.relayModelLabel || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60),
      provider: 'openai-compatible',
      baseUrl: normalizeBaseUrl(r.baseUrl),
      model: String(r.model || '').trim().slice(0, 120),
      jsonMode: r.jsonMode !== false,
      temperature: clampNum(r.temperature, 0, 1, DEFAULT_AI.temperature),
      timeoutMs: clampInt(r.timeoutMs, 5000, 120000, DEFAULT_AI.timeoutMs),
      maxRetries: clampInt(r.maxRetries, 0, 2, DEFAULT_AI.maxRetries),
      maxConcurrent: clampInt(r.maxConcurrent, 1, 4, DEFAULT_AI.maxConcurrent),
      dailyBudget: clampInt(r.dailyBudget, 1, 2000, DEFAULT_AI.dailyBudget),
      tokenParam: TOKEN_PARAMS.includes(r.tokenParam) ? r.tokenParam : DEFAULT_AI.tokenParam,
      reasoningHeadroom: clampInt(r.reasoningHeadroom, 0, 32000, DEFAULT_AI.reasoningHeadroom),
      temperatureMode: TEMPERATURE_MODES.includes(r.temperatureMode) ? r.temperatureMode : DEFAULT_AI.temperatureMode,
      reasoningEffort: REASONING_EFFORTS.includes(r.reasoningEffort) ? r.reasoningEffort : DEFAULT_AI.reasoningEffort,
    };
  }

  /** 每日简报的默认安排与用户能改的范围 */
  const BRIEF = Object.freeze({ items: 12, times: Object.freeze(['05:00', '11:00', '16:00', '20:00']), fx: 5, maxItems: 30, maxTimes: 8 });
  const isTime = (v) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(v || ''));

  /**
   * 每日简报的安排。读得坏的部分用默认值。
   * ai 是全天的 AI 次数上限，按条数算（12 条 20 次）：总有几条试了才知道不值得写。key 用来认出安排改过没有。
   */
  function briefPlan(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const items = Number.isInteger(r.briefItems) && r.briefItems >= 1 ? Math.min(r.briefItems, BRIEF.maxItems) : BRIEF.items;
    const given = [...new Set((Array.isArray(r.briefTimes) ? r.briefTimes : []).filter(isTime))].sort().slice(0, BRIEF.maxTimes);
    const times = given.length ? given : BRIEF.times.slice();
    const fxAll = r.briefFx === 'all' || r.briefFx === 12; // 12 是 xcos.22 里「每条都查」的写法
    return { items, times, fxAll, ai: Math.ceil(items * 5 / 3), fx: fxAll ? items : BRIEF.fx, key: `${items}|${times.join()}` };
  }

  /** 到第 n 个时间点为止，全天的 total 该放开多少：早的先多给，最后一个正好给完 */
  const briefShare = (total, n, plan) => Math.ceil(total * n / plan.times.length);

  const accountNames = (list) => [...new Set(list.map((x) => String(x || '').trim().replace(/^@+/, '').toLowerCase()).filter((x) => /^[a-z0-9_]{1,15}$/.test(x)))].slice(0, 30);
  /** 开了每日简报的账号。xcos.27 及以前只存一个名字 */
  const briefAccounts = (o) => accountNames([].concat((o && o.briefFor) || []));

  /**
   * 选题工作台（docs/ARCHITECTURE.md §7.25、§7.26）：几个开关分开，默认全关；own 为自己的其他账号，只用来在本机挡住对外查询。
   * brief 每日简报，briefFor 开了简报的几个账号：X 上登录哪个就为哪个备，次数上限各算各的。briefItems、briefTimes、briefFx 是用户定的条数、时间点与自动查几条评论，几个账号相同。
   */
  function normalizeOpportunity(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const plan = briefPlan(r);
    return { enabled: r.enabled === true, fx: r.fx === true, ai: r.ai === true, brief: r.brief === true, briefFor: briefAccounts(r), briefItems: plan.items, briefTimes: plan.times, briefFx: plan.fxAll ? 'all' : BRIEF.fx, own: accountNames(Array.isArray(r.own) ? r.own : []) };
  }

  function normalizeConfig(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const srcSafety = r.safety && typeof r.safety === 'object' ? r.safety : {};
    const safety = {};
    for (const f of SAFETY_FEATURES) safety[f.key] = srcSafety[f.key] === true;
    return {
      schemaVersion: CONFIG_SCHEMA_VERSION,
      enabled: r.enabled !== false,
      safety,
      ai: normalizeAiConfig(r.ai),
      // 续写与回看（docs/GROWTH_ENGINE.md）：默认开启，只在 X Creator OS 总开关打开时生效
      growth: { enabled: !(r.growth && r.growth.enabled === false) },
      opportunity: normalizeOpportunity(r.opportunity),
    };
  }

  /** AI 网关是否已就绪（总开关打开且 Base URL、模型名已填写）；不检查 Key，Key 只由后台读取 */
  function isAiConfigured(config) {
    const ai = config && config.ai;
    return !!(ai && ai.enabled && ai.baseUrl && ai.model);
  }

  /* ---------- 运行时缓存（内容脚本 / 后台 / 设置页） ---------- */

  let current = normalizeConfig(null);
  let loaded = false;
  let loadPromise = null;
  const listeners = new Set();

  function hasChromeStorage() {
    return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  }

  function applyRaw(raw) {
    current = normalizeConfig(raw);
    loaded = true;
    for (const fn of listeners) {
      try { fn(current); } catch (e) { /* 监听器异常不影响其它监听器 */ }
    }
  }

  function load() {
    if (!hasChromeStorage()) return Promise.resolve(current);
    if (!loadPromise) {
      loadPromise = chrome.storage.local.get(CONFIG_KEY)
        .then((r) => {
          applyRaw(r && r[CONFIG_KEY]);
          return current;
        })
        .catch(() => current);
    }
    return loadPromise;
  }

  async function save(patch) {
    if (!hasChromeStorage()) throw new Error('storage_unavailable');
    const r = await chrome.storage.local.get(CONFIG_KEY);
    const prev = normalizeConfig(r && r[CONFIG_KEY]);
    const p = patch && typeof patch === 'object' ? patch : {};
    const next = normalizeConfig({
      enabled: p.enabled !== undefined ? p.enabled : prev.enabled,
      safety: Object.assign({}, prev.safety, p.safety || {}),
      ai: Object.assign({}, prev.ai, p.ai || {}),
      growth: Object.assign({}, prev.growth, p.growth || {}),
      opportunity: Object.assign({}, prev.opportunity, p.opportunity || {}),
    });
    await chrome.storage.local.set({ [CONFIG_KEY]: next });
    applyRaw(next);
    return next;
  }

  /** 上游高风险功能是否被允许；配置尚未加载完成时一律返回 false */
  function allows(feature) {
    if (!loaded) return false;
    return current.safety[feature] === true;
  }

  function getConfig() {
    return JSON.parse(JSON.stringify(current));
  }

  function isLoaded() {
    return loaded;
  }

  function onChange(fn) {
    if (typeof fn === 'function') listeners.add(fn);
    return () => listeners.delete(fn);
  }

  if (hasChromeStorage()) {
    load();
    if (chrome.storage.onChanged && chrome.storage.onChanged.addListener) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local' || !changes[CONFIG_KEY]) return;
        applyRaw(changes[CONFIG_KEY].newValue);
      });
    }
  }

  const api = {
    CONFIG_KEY,
    CONFIG_SCHEMA_VERSION,
    SAFETY_FEATURES,
    DEFAULT_SAFETY,
    DEFAULT_AI,
    REASONING_EFFORTS,
    TOKEN_PARAMS,
    TEMPERATURE_MODES,
    AI_MODES,
    DEFAULT_CONFIG,
    BRIEF,
    briefAccounts,
    briefPlan,
    briefShare,
    normalizeBaseUrl,
    normalizeAiConfig,
    normalizeConfig,
    isAiConfigured,
    load,
    save,
    allows,
    getConfig,
    isLoaded,
    onChange,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { safety: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
