/*
 * 扩展后台 Service Worker：
 * 点击工具栏扩展图标时，若当前标签页不在 x.com / twitter.com 域名下，
 * 则在新标签页打开 https://x.com/home。
 */
(function (root) {
  'use strict';

  const X_HOME_URL = 'https://x.com/home';

  function isXDomainUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    let u;
    try {
      u = new URL(rawUrl);
    } catch (e) {
      return false;
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return host === 'x.com' || host.endsWith('.x.com') || host === 'twitter.com' || host.endsWith('.twitter.com');
  }

  function handleActionClick(tab, tabsApi) {
    const url = tab && (tab.url || tab.pendingUrl);
    if (isXDomainUrl(url)) return false;
    if (tabsApi && typeof tabsApi.create === 'function') {
      tabsApi.create({ url: X_HOME_URL });
    }
    return true;
  }

  async function callOpenAiCompat(payload) {
    const baseUrl = String((payload && payload.baseUrl) || '').trim().replace(/\/+$/, '');
    const model = String((payload && payload.model) || '').trim() || 'gpt-4o-mini';
    const apiKey = String((payload && payload.apiKey) || '').trim();
    const prompt = String((payload && payload.prompt) || '').trim();
    if (!baseUrl) throw new Error('请先在设置中填写 API Base URL');
    if (!prompt) throw new Error('提示词为空');
    const url = `${baseUrl}/chat/completions`;
    const headers = { 'content-type': 'application/json' };
    if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.7,
        }),
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(`API 请求失败 (${res.status})${detail ? `: ${detail.slice(0, 120)}` : ''}`);
      }
      const data = await res.json();
      const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (!text) throw new Error('API 返回内容为空');
      return String(text);
    } finally {
      clearTimeout(timer);
    }
  }

  const PRO_API_ORIGIN = 'https://xguru.org';

  async function callXguruProApi(path, opts) {
    const o = opts || {};
    const token = String(o.token || '').trim();
    if (!token) throw new Error('Missing XGuru Pro token');
    const url = `${PRO_API_ORIGIN}${path}`;
    const headers = { authorization: `Bearer ${token}` };
    if (o.body !== undefined) headers['content-type'] = 'application/json';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Number(o.timeoutMs) || 30000);
    try {
      const res = await fetch(url, {
        method: o.method || 'GET',
        headers,
        signal: controller.signal,
        body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) {
        const err = new Error(data.error || `XGuru Pro request failed (${res.status})`);
        err.status = res.status;
        err.code = data.error || null;
        throw err;
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchPublicPacksPreview(opts) {
    const o = opts || {};
    const url = `${PRO_API_ORIGIN}/api/packs/preview`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Number(o.timeoutMs) || 15000);
    try {
      const res = await fetch(url, { method: 'GET', signal: controller.signal });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) {
        const err = new Error(data.error || `Official packs preview failed (${res.status})`);
        err.status = res.status;
        err.code = data.error || null;
        throw err;
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  /* ---------- X Creator OS 安全策略（后台独立从存储读取，不信任内容脚本传来的开关） ---------- */

  function loadSafetyModule() {
    if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
      try { return require('./core/safety.js'); } catch (e) { return null; }
    }
    if (typeof importScripts === 'function' && !(root.XP && root.XP.safety)) {
      try { importScripts('core/safety.js'); } catch (e) { /* 缺失时按全部关闭处理 */ }
    }
    return (root.XP && root.XP.safety) || null;
  }

  const Safety = loadSafetyModule();

  function loadAiBrainModule() {
    if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
      try { return require('./core/ai-brain.js'); } catch (e) { return null; }
    }
    if (typeof importScripts === 'function' && !(root.XP && root.XP.aiBrain)) {
      try { importScripts('core/ai-brain.js'); } catch (e) { /* 缺失时 AI 网关不可用 */ }
    }
    return (root.XP && root.XP.aiBrain) || null;
  }

  const AiBrain = loadAiBrainModule();

  function loadPlanModule() {
    if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
      try { return require('./core/chatgpt-plan.js'); } catch (e) { return null; }
    }
    if (typeof importScripts === 'function' && !(root.XP && root.XP.chatgptPlan)) {
      try { importScripts('core/chatgpt-plan.js'); } catch (e) { /* 缺失时 ChatGPT 账号模式不可用 */ }
    }
    return (root.XP && root.XP.chatgptPlan) || null;
  }

  const Plan = loadPlanModule();

  const PRO_MESSAGE_TYPES = new Set([
    'xguru:pro-status',
    'xguru:pro-sync-push',
    'xguru:pro-sync-pull',
    'xguru:pro-generate',
    'xguru:pro-packs-list',
    'xguru:packs-preview',
  ]);

  const PRO_BLOCKED_ERROR = '本版本不连接 XGuru Pro 云服务；云端同步用你自己的后端（扩展设置页「云端同步」）';

  async function readSafetyConfig(storageArea) {
    const area = storageArea || (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local);
    if (!Safety || !area) return null;
    try {
      const r = await area.get(Safety.CONFIG_KEY);
      return Safety.normalizeConfig(r && r[Safety.CONFIG_KEY]);
    } catch (e) {
      return null;
    }
  }

  /** Pro 云服务是否允许：配置缺失或读取失败时一律视为不允许 */
  async function isProCloudAllowed(storageArea) {
    const cfg = await readSafetyConfig(storageArea);
    return !!(cfg && cfg.safety && cfg.safety.proCloud === true);
  }

  function handleProMessage(msg, sendResponse) {
    const fail = (fallback) => (err) => sendResponse({ ok: false, status: (err && err.status) || 0, error: (err && err.message) || fallback });
    if (msg.type === 'xguru:pro-status') {
      callXguruProApi('/api/pro/status', { token: msg.token })
        .then((data) => sendResponse({ ok: true, data }))
        .catch(fail('Pro status check failed'));
      return;
    }
    if (msg.type === 'xguru:pro-sync-push') {
      callXguruProApi('/api/pro/sync', { method: 'PUT', token: msg.token, body: msg.payload })
        .then((data) => sendResponse({ ok: true, data }))
        .catch(fail('Pro cloud backup failed'));
      return;
    }
    if (msg.type === 'xguru:pro-sync-pull') {
      callXguruProApi('/api/pro/sync', { method: 'GET', token: msg.token })
        .then((data) => sendResponse({ ok: true, data }))
        .catch(fail('Pro cloud restore failed'));
      return;
    }
    if (msg.type === 'xguru:pro-generate') {
      callXguruProApi('/api/pro/ai/draft', {
        method: 'POST',
        token: msg.token,
        timeoutMs: 45000,
        body: { prompt: msg.payload && msg.payload.prompt },
      })
        .then((data) => sendResponse({ ok: true, text: data.text, dailyQuota: data.dailyQuota }))
        .catch(fail('Pro AI draft failed'));
      return;
    }
    if (msg.type === 'xguru:pro-packs-list') {
      callXguruProApi('/api/pro/packs', { method: 'GET', token: msg.token })
        .then((data) => sendResponse({ ok: true, data }))
        .catch(fail('Pro official packs failed'));
      return;
    }
    if (msg.type === 'xguru:packs-preview') {
      fetchPublicPacksPreview()
        .then((data) => sendResponse({ ok: true, data }))
        .catch(fail('Official packs preview failed'));
    }
  }

  /* ---------- X Creator OS AI 网关（API Key 只在这里读取，不经过内容脚本与页面） ---------- */

  const XCOS_AI_KEY = 'xcos:aiKey';
  const XCOS_USAGE_KEY = 'xcos:usage';
  /** 按「API 源 + 模型」记住请求参数的兼容调整（如推理模型不接受 max_tokens / temperature），避免每次先失败一次 */
  const XCOS_AI_COMPAT_KEY = 'xcos:aiCompat';
  const XCOS_AI_COMPAT_MAX = 20;
  /** 单次请求的输出上限：写稿与续写最多 16000 token（单条草稿最长 12000 字，见 xcos-draft.js）；只是上限，按实际用量计费 */
  const XCOS_MAX_OUTPUT_TOKENS = 16000;
  /** 输出上限超过这个值算长输出：单次时限放宽到 4.5 分钟，包括重试在内总共不超过 4 分 40 秒——
   *  Chrome 会结束处理单个事件超过 5 分钟的扩展后台，超过就拿不到结果 */
  const XCOS_LONG_OUTPUT_TOKENS = 4000;
  const XCOS_LONG_TIMEOUT_MS = 270000;
  const XCOS_LONG_TOTAL_MS = 280000;

  function compatKey(baseUrl, model) {
    return `${originPattern(baseUrl).replace(/\/\*$/, '')}|${String(model || '')}`;
  }

  async function loadAiCompat(area, baseUrl, model) {
    try {
      const all = (await area.get(XCOS_AI_COMPAT_KEY))[XCOS_AI_COMPAT_KEY] || {};
      const hit = all[compatKey(baseUrl, model)];
      return hit && typeof hit === 'object' ? hit : null;
    } catch (e) {
      return null;
    }
  }

  async function saveAiCompat(area, baseUrl, model, compat) {
    if (!AiBrain || typeof AiBrain.normalizeCompat !== 'function') return;
    const next = AiBrain.normalizeCompat(compat);
    const key = compatKey(baseUrl, model);
    const all = Object.assign({}, (await area.get(XCOS_AI_COMPAT_KEY))[XCOS_AI_COMPAT_KEY] || {});
    const prev = all[key] ? AiBrain.normalizeCompat(all[key]) : null;
    if (prev && JSON.stringify(prev) === JSON.stringify(next)) return;
    all[key] = Object.assign(next, { at: Date.now() });
    const keys = Object.keys(all).sort((a, b) => (Number(all[b].at) || 0) - (Number(all[a].at) || 0));
    for (const k of keys.slice(XCOS_AI_COMPAT_MAX)) delete all[k];
    await area.set({ [XCOS_AI_COMPAT_KEY]: all });
  }
  const XCOS_MAX_PROMPT_CHARS = 24000;
  const xcosControllers = new Map();
  const xcosLimiter = AiBrain ? AiBrain.createLimiter(2) : null;
  let xcosUsageChain = Promise.resolve();

  /** 只接受本扩展自身的内容脚本（x.com / twitter.com 页面）与扩展页面 */
  function isTrustedXcosSender(sender, runtime) {
    const rid = runtime && runtime.id;
    if (!sender || !rid || sender.id !== rid) return false;
    const url = String(sender.url || (sender.tab && sender.tab.url) || '');
    if (url.startsWith(`chrome-extension://${rid}/`)) return true;
    return isXDomainUrl(url);
  }

  function originPattern(baseUrl) {
    try {
      const u = new URL(baseUrl);
      return `${u.protocol}//${u.host}/*`;
    } catch (e) {
      return '';
    }
  }

  async function hasHostPermission(baseUrl, permissionsApi) {
    const pattern = originPattern(baseUrl);
    if (!pattern) return false;
    const api = permissionsApi || (typeof chrome !== 'undefined' && chrome.permissions);
    if (!api || typeof api.contains !== 'function') return true;
    try {
      return !!(await api.contains({ origins: [pattern] }));
    } catch (e) {
      return false;
    }
  }

  /** 串行更新当天用量；beforeCall=true 时先检查预算，超出则抛出 budget_exhausted */
  function bumpXcosUsage(area, budget, delta, beforeCall) {
    const run = async () => {
      const r = await area.get(XCOS_USAGE_KEY);
      const usage = r && r[XCOS_USAGE_KEY];
      if (beforeCall) {
        const b = AiBrain.checkBudget(usage, budget, Date.now());
        if (!b.ok) throw Object.assign(new Error(`今日 AI 调用预算已用完（${b.used}/${b.limit}），可在设置页调整`), { code: 'budget_exhausted' });
      }
      const next = AiBrain.recordUsage(usage, Date.now(), delta);
      await area.set({ [XCOS_USAGE_KEY]: next });
      return next;
    };
    const p = xcosUsageChain.then(run, run);
    xcosUsageChain = p.catch(() => {});
    return p;
  }

  const MANUAL_MODE_ERROR = '当前为手动转交模式，不会调用 API：可在设置页「AI 模型」把调用方式切换为「API」';

  function validateChatMessages(messages) {
    if (!Array.isArray(messages) || !messages.length || messages.length > 6) return '消息格式无效';
    let total = 0;
    for (const m of messages) {
      if (!m || (m.role !== 'system' && m.role !== 'user') || typeof m.content !== 'string') return '消息格式无效';
      total += m.content.length;
    }
    if (total > XCOS_MAX_PROMPT_CHARS) return '提示词过长';
    return '';
  }

  async function handleXcosAiChat(msg, deps) {
    const d = deps || {};
    const area = d.storageArea || (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local);
    if (!AiBrain || !Safety || !area) return { ok: false, code: 'unavailable', error: 'AI 网关不可用' };
    const cfg = await readSafetyConfig(area);
    if (!cfg || !cfg.enabled) return { ok: false, code: 'xcos_disabled', error: 'X Creator OS 已在设置页关闭' };
    if (!cfg.ai.enabled) return { ok: false, code: 'ai_disabled', error: 'AI 辅助功能已关闭（设置页「AI 模型」）' };
    if (cfg.ai.mode === 'manual') return { ok: false, code: 'manual_mode', error: MANUAL_MODE_ERROR };
    const chatgpt = cfg.ai.mode === 'chatgpt';
    if (chatgpt) {
      const gate = await chatgptChatGate(d, area, cfg);
      if (!gate.ok) return gate;
    } else if (!Safety.isAiConfigured(cfg)) {
      return { ok: false, code: 'ai_not_configured', error: '请先在设置页「AI 模型」填写 Base URL 与模型名' };
    }
    const msgError = validateChatMessages(msg.messages);
    if (msgError) return { ok: false, code: 'bad_request', error: msgError };
    if (!chatgpt && !(await hasHostPermission(cfg.ai.baseUrl, d.permissions))) {
      return { ok: false, code: 'host_permission_missing', error: '尚未授权访问该 API 域名：请在设置页「AI 模型」点击「保存并授权」' };
    }
    const budget = AiBrain.checkBudget((await area.get(XCOS_USAGE_KEY))[XCOS_USAGE_KEY], cfg.ai.dailyBudget, Date.now());
    if (!budget.ok) return { ok: false, code: 'budget_exhausted', error: `今日 AI 调用预算已用完（${budget.used}/${budget.limit}），可在设置页调整` };

    const requestId = String(msg.requestId || '').slice(0, 80);
    const controller = new AbortController();
    if (requestId) xcosControllers.set(requestId, controller);
    xcosLimiter.setMax(cfg.ai.maxConcurrent);
    const onAttempt = async () => {
      if (d.onAttempt) await d.onAttempt(); // 每日简报：自己的次数上限也在每次真正发出前记账
      return bumpXcosUsage(area, cfg.ai.dailyBudget, { calls: 1 }, true);
    };
    const maxRetries = Number.isInteger(d.maxRetries) ? d.maxRetries : cfg.ai.maxRetries;
    const jsonMode = cfg.ai.jsonMode && msg.json !== false;
    const maxTokens = Number(msg.maxTokens) > 0 ? Math.min(XCOS_MAX_OUTPUT_TOKENS, Math.floor(Number(msg.maxTokens))) : 0;
    const longOutput = maxTokens > XCOS_LONG_OUTPUT_TOKENS;
    const timeoutMs = longOutput ? Math.max(cfg.ai.timeoutMs, XCOS_LONG_TIMEOUT_MS) : cfg.ai.timeoutMs;
    const totalTimeoutMs = longOutput ? XCOS_LONG_TOTAL_MS : 0;
    try {
      let out;
      if (chatgpt) {
        out = await xcosLimiter.run(() => Plan.runResponses({
          fetchImpl: d.fetchImpl,
          sleep: d.sleep,
          getAccessToken: () => chatgptAccessToken(d, false),
          onAuthFailure: () => chatgptAccessToken(d, true),
          model: cfg.ai.chatgptModel,
          messages: msg.messages,
          reasoningEffort: cfg.ai.reasoningEffort,
          jsonMode,
          timeoutMs,
          totalTimeoutMs,
          maxRetries,
          signal: controller.signal,
          onAttempt,
        }), controller.signal);
      } else {
        const keyRes = await area.get(XCOS_AI_KEY);
        const apiKey = String((keyRes && keyRes[XCOS_AI_KEY]) || '');
        const compat = await loadAiCompat(area, cfg.ai.baseUrl, cfg.ai.model);
        out = await xcosLimiter.run(() => AiBrain.runChatCompletion({
          compat,
          fetchImpl: d.fetchImpl,
          sleep: d.sleep,
          baseUrl: cfg.ai.baseUrl,
          apiKey,
          model: cfg.ai.model,
          messages: msg.messages,
          temperature: cfg.ai.temperature,
          temperatureMode: cfg.ai.temperatureMode,
          tokenParamMode: cfg.ai.tokenParam,
          reasoningHeadroom: cfg.ai.reasoningHeadroom,
          reasoningEffort: cfg.ai.reasoningEffort,
          jsonMode,
          maxTokens,
          timeoutMs,
          totalTimeoutMs,
          maxRetries,
          signal: controller.signal,
          onAttempt,
        }), controller.signal);
        if (out.compat) await saveAiCompat(area, cfg.ai.baseUrl, cfg.ai.model, out.compat).catch(() => {});
      }
      const usage = await bumpXcosUsage(area, cfg.ai.dailyBudget, { promptTokens: out.promptTokens, completionTokens: out.completionTokens }, false);
      return {
        ok: true,
        text: out.text,
        model: out.model || (chatgpt ? cfg.ai.chatgptModel : cfg.ai.model),
        channel: chatgpt ? 'chatgpt' : 'api',
        attempts: out.attempts,
        jsonMode: out.jsonMode,
        finishReason: out.finishReason || null,
        usage: { used: usage.calls, limit: cfg.ai.dailyBudget },
      };
    } catch (err) {
      const code = (err && err.code) || 'error';
      if (code !== 'aborted' && code !== 'budget_exhausted') {
        await bumpXcosUsage(area, cfg.ai.dailyBudget, { failures: 1 }, false).catch(() => {});
      }
      if (chatgpt && code === 'chatgpt_not_eligible') {
        await setChatgptState(sessionAreaOf(d), { planBlocked: true, lastError: err.message }).catch(() => {});
      }
      let error = code === 'aborted' ? '已取消' : ((err && err.message) || 'AI 请求失败');
      if (longOutput && code === 'timeout') {
        error = `${error}：写稿最长等 4 分半钟（扩展后台单次处理不能超过 5 分钟）。长帖可以换用输出更快的模型，或把长帖分成几段来写`;
      }
      const out = {
        ok: false,
        code,
        status: (err && err.status) || 0,
        error,
      };
      if (chatgpt && code === 'chatgpt_usage_limit' && Plan) out.manageUsageUrl = Plan.USAGE_URL;
      if (longOutput && code === 'timeout') out.longOutput = true;
      return out;
    } finally {
      if (requestId) xcosControllers.delete(requestId);
    }
  }

  async function handleXcosAiStatus(deps, includeAccount) {
    const d = deps || {};
    const area = d.storageArea || (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local);
    const cfg = await readSafetyConfig(area);
    if (!cfg || !AiBrain) return { ok: false, code: 'unavailable' };
    const r = await area.get([XCOS_USAGE_KEY, XCOS_AI_KEY]);
    const budget = AiBrain.checkBudget(r[XCOS_USAGE_KEY], cfg.ai.dailyBudget, Date.now());
    const usage = AiBrain.normalizeUsage(r[XCOS_USAGE_KEY], Date.now());
    return {
      ok: true,
      enabled: cfg.enabled,
      aiEnabled: cfg.ai.enabled,
      configured: Safety.isAiConfigured(cfg),
      mode: cfg.ai.mode,
      relayModelLabel: cfg.ai.relayModelLabel,
      hasKey: !!(r[XCOS_AI_KEY]),
      permissionGranted: cfg.ai.baseUrl ? await hasHostPermission(cfg.ai.baseUrl, d.permissions) : false,
      model: cfg.ai.model,
      baseOrigin: originPattern(cfg.ai.baseUrl).replace(/\/\*$/, ''),
      compat: cfg.ai.baseUrl && cfg.ai.model ? AiBrain.normalizeCompat(await loadAiCompat(area, cfg.ai.baseUrl, cfg.ai.model)) : {},
      defaultCompat: cfg.ai.baseUrl ? AiBrain.defaultCompat(cfg.ai.baseUrl) : {},
      chatgpt: await chatgptStatus(d, cfg, !!includeAccount),
      usage: { day: budget.day, used: budget.used, limit: budget.limit, failures: usage.failures, promptTokens: usage.promptTokens, completionTokens: usage.completionTokens },
    };
  }

  /** 只允许本扩展自己的页面（设置页）发起的请求 */
  function isExtensionPageSender(sender, runtime) {
    const rid = runtime && runtime.id;
    if (!sender || !rid || sender.id !== rid) return false;
    return String(sender.url || '').startsWith(`chrome-extension://${rid}/`);
  }

  /**
   * 向服务商查询当前 Key 可用的模型列表（GET {Base URL}/models），供设置页选择；不在代码里写死模型名。
   * 只发送 Key，不发送任何推文或运营数据；不是生成请求，不计入每日预算。
   */
  async function handleXcosAiModels(deps) {
    const d = deps || {};
    const area = d.storageArea || (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local);
    if (!AiBrain || !Safety || !area) return { ok: false, code: 'unavailable', error: 'AI 网关不可用' };
    const cfg = await readSafetyConfig(area);
    if (!cfg || !cfg.enabled) return { ok: false, code: 'xcos_disabled', error: 'X Creator OS 已在设置页关闭' };
    if (!cfg.ai.enabled) return { ok: false, code: 'ai_disabled', error: '请先打开 AI 辅助功能总开关' };
    if (cfg.ai.mode === 'manual') return { ok: false, code: 'manual_mode', error: MANUAL_MODE_ERROR };
    if (cfg.ai.mode === 'chatgpt') return handleChatgptModels(d, cfg);
    if (!cfg.ai.baseUrl) return { ok: false, code: 'ai_not_configured', error: '请先填写 Base URL 并保存' };
    if (!(await hasHostPermission(cfg.ai.baseUrl, d.permissions))) {
      return { ok: false, code: 'host_permission_missing', error: '尚未授权访问该 API 域名：请先点击「保存并授权」' };
    }
    const apiKey = String(((await area.get(XCOS_AI_KEY)) || {})[XCOS_AI_KEY] || '');
    const fetchImpl = d.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchImpl) return { ok: false, code: 'unavailable', error: 'fetch 不可用' };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(30000, cfg.ai.timeoutMs));
    try {
      const headers = {};
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;
      const res = await fetchImpl(`${cfg.ai.baseUrl}/models`, { method: 'GET', headers, signal: controller.signal });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        const code = res.status === 401 || res.status === 403 ? 'auth' : (res.status === 404 ? 'not_found' : 'http_error');
        return { ok: false, code, status: res.status, error: `获取模型列表失败（HTTP ${res.status}）${detail ? `：${detail.replace(/\s+/g, ' ').slice(0, 160)}` : ''}` };
      }
      const data = await res.json().catch(() => null);
      const list = data && Array.isArray(data.data) ? data.data : (Array.isArray(data) ? data : []);
      const seen = new Set();
      const models = [];
      for (const m of list) {
        const id = String((m && (m.id || m.name)) || '').trim().slice(0, 120);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        models.push({ id, created: Number(m.created) || 0, ownedBy: String(m.owned_by || m.ownedBy || '').slice(0, 60) });
        if (models.length >= 500) break;
      }
      models.sort((a, b) => (b.created - a.created) || a.id.localeCompare(b.id));
      return { ok: true, models, baseOrigin: originPattern(cfg.ai.baseUrl).replace(/\/\*$/, '') };
    } catch (e) {
      return { ok: false, code: controller.signal.aborted ? 'timeout' : 'network', error: controller.signal.aborted ? '获取模型列表超时' : '网络请求失败' };
    } finally {
      clearTimeout(timer);
    }
  }

  /** 清除当前 API 源 + 模型已记住的参数调整 */
  async function handleXcosAiCompatReset(deps) {
    const d = deps || {};
    const area = d.storageArea || (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local);
    const cfg = await readSafetyConfig(area);
    if (!cfg || !cfg.ai.baseUrl || !cfg.ai.model) return { ok: true, cleared: false };
    const all = Object.assign({}, (await area.get(XCOS_AI_COMPAT_KEY))[XCOS_AI_COMPAT_KEY] || {});
    const key = compatKey(cfg.ai.baseUrl, cfg.ai.model);
    const had = key in all;
    delete all[key];
    await area.set({ [XCOS_AI_COMPAT_KEY]: all });
    return { ok: true, cleared: had };
  }

  /* ---------- Sign in with ChatGPT：用 ChatGPT 订阅额度调用模型 ---------- */

  const XCOS_CHATGPT_KEY = 'xcos:chatgpt'; // 本机存储：本机标识、签发的 client_id、账号 sub 与邮箱；不含任何令牌
  const XCOS_CHATGPT_TOKENS = 'xcos:chatgptTokens'; // 会话存储（只在内存；关闭浏览器、重新加载或更新扩展时清除；内容脚本不可读）：令牌
  const XCOS_CHATGPT_PENDING = 'xcos:chatgptPending'; // 会话存储：进行中的登录（state、nonce、PKCE verifier）
  const XCOS_CHATGPT_STATE = 'xcos:chatgptState'; // 会话存储：最近一次错误、订阅额度是否被拒
  // 本机存储，只在用户打开「记住登录」（默认关闭）后存在：续期令牌、client_id、账号 sub 与授权范围；不含访问令牌。
  // 不进入备份与导出；退出登录、换用其他账号、关闭开关或续期被拒时删除。扩展在 x.com 上的内容脚本也能读到本机存储（与 API Key 相同）。
  const XCOS_CHATGPT_SAVED = 'xcos:chatgptSaved';
  const CHATGPT_PENDING_TTL_MS = 15 * 60 * 1000;
  let chatgptRefreshing = null;
  let chatgptCallbackBusy = '';

  function chatgptErr(code, message, extra) {
    return Object.assign(new Error(message), { code }, extra || {});
  }

  function sessionAreaOf(d) {
    const x = d || {};
    return x.sessionArea || (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.session) || null;
  }

  function localAreaOf(d) {
    const x = d || {};
    return x.storageArea || (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local);
  }

  async function readKey(area, key) {
    if (!area) return undefined;
    const r = await area.get(key);
    return r ? r[key] : undefined;
  }

  async function loadRegistration(area) {
    const r = await readKey(area, XCOS_CHATGPT_KEY);
    return r && typeof r === 'object' ? r : {};
  }

  async function saveRegistration(area, patch) {
    const next = Object.assign({}, await loadRegistration(area), patch);
    await area.set({ [XCOS_CHATGPT_KEY]: next });
    return next;
  }

  async function setChatgptState(session, patch) {
    if (!session) return;
    const prev = (await readKey(session, XCOS_CHATGPT_STATE)) || {};
    await session.set({ [XCOS_CHATGPT_STATE]: Object.assign({}, prev, patch) });
  }

  async function hasOriginPatterns(patterns, permissionsApi) {
    const api = permissionsApi || (typeof chrome !== 'undefined' && chrome.permissions);
    if (!api || typeof api.contains !== 'function') return true;
    try {
      return !!(await api.contains({ origins: patterns.slice() }));
    } catch (e) {
      return false;
    }
  }

  /**
   * 「记住登录」保存在本机的续期令牌。开关关闭时视为没有并顺手删除；配置读不到时只当作没有，不删除。
   */
  async function loadSavedLogin(d, cfg) {
    const area = localAreaOf(d);
    const saved = await readKey(area, XCOS_CHATGPT_SAVED);
    if (!saved) return null;
    const c = cfg || (await readSafetyConfig(area));
    if (!c) return null;
    if (!c.ai.chatgptRemember || typeof saved !== 'object' || !saved.refreshToken || !saved.clientId) {
      await area.remove(XCOS_CHATGPT_SAVED);
      return null;
    }
    return saved;
  }

  /** 按「记住登录」开关同步本机保存的续期令牌：打开时写入最新的一份（刷新令牌可能轮换），否则删除 */
  async function syncSavedLogin(d, tokens, cfg) {
    const area = localAreaOf(d);
    if (!area) return false;
    const c = cfg || (await readSafetyConfig(area));
    if (c && c.ai.chatgptRemember && tokens && tokens.refreshToken && tokens.clientId) {
      await area.set({
        [XCOS_CHATGPT_SAVED]: {
          refreshToken: tokens.refreshToken,
          clientId: tokens.clientId,
          sub: tokens.sub || '',
          scopes: Array.isArray(tokens.scopes) ? tokens.scopes.slice() : [],
          savedAt: Date.now(),
        },
      });
      return true;
    }
    await area.remove(XCOS_CHATGPT_SAVED);
    return false;
  }

  async function chatgptStatus(d, cfg, includeAccount) {
    const session = sessionAreaOf(d);
    if (!Plan || !session) return { available: false };
    const area = localAreaOf(d);
    const [reg, tokens, pending, state] = await Promise.all([
      loadRegistration(area),
      readKey(session, XCOS_CHATGPT_TOKENS),
      readKey(session, XCOS_CHATGPT_PENDING),
      readKey(session, XCOS_CHATGPT_STATE),
    ]);
    const st = state || {};
    const live = !!(tokens && tokens.accessToken);
    // 浏览器重启或扩展重载后会话为空：有本机保存的登录时视为已登录，下次调用时自动续期
    const saved = live ? null : await loadSavedLogin(d, cfg);
    const scopes = live ? tokens.scopes : (saved ? saved.scopes : []);
    const out = {
      available: true,
      signedIn: live || !!saved,
      restorable: !live && !!saved,
      remember: !!(cfg && cfg.ai && cfg.ai.chatgptRemember),
      planUsage: !!((live || saved) && reg.planUsage && Plan.hasPlanScope(scopes)),
      planBlocked: !!st.planBlocked,
      registered: !!reg.clientId,
      expiresAt: live ? Number(tokens.expiresAt) || 0 : 0,
      pending: !!(pending && Date.now() - Number(pending.startedAt) < CHATGPT_PENDING_TTL_MS),
      lastError: st.lastError || '',
      welcomeShown: !!reg.welcomeShown,
      model: cfg && cfg.ai ? cfg.ai.chatgptModel : '',
      permissionGranted: await hasOriginPatterns(Plan.PERMISSION_ORIGINS, d.permissions),
      usageUrl: Plan.USAGE_URL,
      helpUrl: Plan.HELP_URL,
    };
    if (includeAccount) {
      out.email = reg.email || '';
      out.emailVerified = !!reg.emailVerified;
    }
    return out;
  }

  /** 调用前检查：已登录、授权了订阅额度、未被判定为不可用、已选模型、已授权 api.openai.com */
  async function chatgptChatGate(d, area, cfg) {
    const session = sessionAreaOf(d);
    if (!Plan || !session) return { ok: false, code: 'unavailable', error: 'ChatGPT 账号模式不可用（浏览器不支持会话存储）' };
    const [reg, tokens, state] = await Promise.all([loadRegistration(area), readKey(session, XCOS_CHATGPT_TOKENS), readKey(session, XCOS_CHATGPT_STATE)]);
    let scopes = tokens && tokens.accessToken ? tokens.scopes : null;
    if (!scopes) {
      const saved = await loadSavedLogin(d, cfg);
      if (!saved) {
        return { ok: false, code: 'chatgpt_signed_out', error: '尚未用 ChatGPT 账号登录（关闭浏览器或重新加载扩展后需要重新登录，除非打开了「记住登录」）：请在设置页「AI 模型」点击「Continue with ChatGPT」' };
      }
      scopes = saved.scopes;
    }
    if (!reg.planUsage || !Plan.hasPlanScope(scopes)) {
      return { ok: false, code: 'chatgpt_scope', error: '登录时没有授权使用 ChatGPT 订阅额度（chatgpt.tokens.use.direct）：可重新登录并同意，或改用 API Key / 手动转交' };
    }
    if (state && state.planBlocked) {
      return { ok: false, code: 'chatgpt_not_eligible', error: '当前 ChatGPT 账号不能在本应用使用订阅额度（本次会话不再重试）：可改用 API Key 或手动转交' };
    }
    if (!cfg.ai.chatgptModel) return { ok: false, code: 'ai_not_configured', error: '请先在设置页「AI 模型」选择 ChatGPT 模型' };
    if (!(await hasOriginPatterns(['https://api.openai.com/*'], d.permissions))) {
      return { ok: false, code: 'host_permission_missing', error: '尚未授权访问 api.openai.com：请在设置页重新点击「Continue with ChatGPT」' };
    }
    return { ok: true };
  }

  /**
   * 取可用的访问令牌；快过期时刷新（同一时间只刷新一次，避免轮换的刷新令牌被重复使用）。
   * 会话中没有令牌但打开了「记住登录」时，用本机保存的续期令牌换一份新的（浏览器重启或扩展重载后）。
   * 刷新被明确拒绝（invalid_grant 等）时清除令牌（含本机保存的一份）并要求重新登录；网络等临时错误不删除令牌。
   */
  async function chatgptAccessToken(d, force) {
    const session = sessionAreaOf(d);
    const area = localAreaOf(d);
    const tokens = await readKey(session, XCOS_CHATGPT_TOKENS);
    const live = !!(tokens && tokens.accessToken);
    if (!live && !(await loadSavedLogin(d))) throw chatgptErr('chatgpt_signed_out', '尚未用 ChatGPT 账号登录，或关闭浏览器、重新加载扩展后需要重新登录（设置页「AI 模型」）');
    if (live && !force && !Plan.needsRefresh(tokens, Date.now())) return tokens.accessToken;
    if (!chatgptRefreshing) {
      chatgptRefreshing = (async () => {
        let cur = await readKey(session, XCOS_CHATGPT_TOKENS);
        let restoring = false;
        if (!cur || !cur.accessToken) {
          const saved = await loadSavedLogin(d);
          if (!saved) throw chatgptErr('chatgpt_signed_out', '尚未用 ChatGPT 账号登录');
          cur = { accessToken: '', refreshToken: saved.refreshToken, clientId: saved.clientId, sub: saved.sub, scopes: saved.scopes || [], expiresAt: 0 };
          restoring = true;
        }
        if (!cur.refreshToken) {
          if (!force && Date.now() < cur.expiresAt) return cur.accessToken;
          await session.remove(XCOS_CHATGPT_TOKENS);
          throw chatgptErr('chatgpt_signed_out', 'ChatGPT 登录已过期，请重新登录');
        }
        try {
          const next = await Plan.refreshTokens({ fetchImpl: d.fetchImpl, clientId: cur.clientId, refreshToken: cur.refreshToken });
          const merged = Object.assign({}, cur, {
            accessToken: next.accessToken,
            refreshToken: next.refreshToken || cur.refreshToken,
            idToken: next.idToken || cur.idToken,
            expiresAt: next.expiresAt,
            earliestRefreshAt: next.earliestRefreshAt,
            scopes: next.scopes.length ? next.scopes : cur.scopes,
          });
          await session.set({ [XCOS_CHATGPT_TOKENS]: merged });
          // 刷新令牌可能已轮换：立即更新本机保存的一份，避免下次用到已作废的旧令牌
          await syncSavedLogin(d, merged);
          if (!Plan.hasPlanScope(merged.scopes)) await saveRegistration(area, { planUsage: false });
          return merged.accessToken;
        } catch (e) {
          if (e && e.terminal) {
            await session.remove(XCOS_CHATGPT_TOKENS);
            await area.remove(XCOS_CHATGPT_SAVED);
            const hint = Plan.isClientRejected(e.oauthError) ? `；${Plan.REREGISTER_HINT}` : '';
            await setChatgptState(session, { lastError: `${restoring ? '记住的' : ''}登录已失效（${e.oauthError || '刷新被拒绝'}），请重新登录${hint}` });
            throw chatgptErr('chatgpt_signed_out', 'ChatGPT 登录已失效，请在设置页「AI 模型」重新登录');
          }
          // invalid_client 不当作终止性错误（不删除令牌），但多半是应用注册已在 ChatGPT 设置中断开：给出重新注册的提示
          const rejectedHint = e && Plan.isClientRejected(e.oauthError) ? `；${Plan.REREGISTER_HINT}` : '';
          if (rejectedHint) await setChatgptState(session, { lastError: `刷新登录被拒（${e.oauthError}）${rejectedHint}` });
          if (!restoring && !force && Date.now() < cur.expiresAt) return cur.accessToken;
          throw chatgptErr(e && e.code === 'network' ? 'network' : 'refresh_failed', `刷新 ChatGPT 登录失败：${(e && e.message) || '未知错误'}${rejectedHint}`);
        }
      })().finally(() => { chatgptRefreshing = null; });
    }
    return chatgptRefreshing;
  }

  /** 开始登录：生成 PKCE / state / nonce，在新标签页打开授权页；进行中的登录只存会话存储 */
  async function handleChatgptSignin(deps) {
    const d = deps || {};
    const area = localAreaOf(d);
    const session = sessionAreaOf(d);
    if (!Plan || !Safety || !area || !session) return { ok: false, code: 'unavailable', error: 'ChatGPT 账号模式不可用' };
    const cfg = await readSafetyConfig(area);
    if (!cfg || !cfg.enabled) return { ok: false, code: 'xcos_disabled', error: 'X Creator OS 已在设置页关闭' };
    if (!cfg.ai.enabled) return { ok: false, code: 'ai_disabled', error: '请先打开 AI 辅助功能总开关' };
    if (cfg.ai.mode !== 'chatgpt') return { ok: false, code: 'wrong_mode', error: '请先把调用方式切换为「ChatGPT 账号」' };
    if (!(await hasOriginPatterns(Plan.PERMISSION_ORIGINS, d.permissions))) {
      return { ok: false, code: 'host_permission_missing', error: '需要授权访问 auth.openai.com、api.openai.com 与本机回调地址 127.0.0.1 才能登录' };
    }
    let reg = await loadRegistration(area);
    if (!Plan.isValidHostId(reg.hostId)) reg = await saveRegistration(area, { hostId: Plan.newHostId(d.cryptoImpl) });
    const { url, pending } = await Plan.startAuthorization({ registration: reg, cryptoImpl: d.cryptoImpl, rand: d.rand });
    await session.set({ [XCOS_CHATGPT_PENDING]: pending });
    await setChatgptState(session, { lastError: '' });
    const tabs = d.tabs || (typeof chrome !== 'undefined' && chrome.tabs);
    let tab = null;
    try {
      tab = await tabs.create({ url, active: true });
    } catch (e) {
      await session.remove(XCOS_CHATGPT_PENDING);
      return { ok: false, code: 'tab_failed', error: '无法打开 ChatGPT 登录页' };
    }
    if (tab && tab.id !== undefined) {
      // 登录可能已经完成（已登录且同意过时授权页会立即跳转）：只在同一次登录仍在进行时补记标签页
      const cur = await readKey(session, XCOS_CHATGPT_PENDING);
      if (cur && cur.state === pending.state && (cur.tabId === undefined || cur.tabId === null)) {
        await session.set({ [XCOS_CHATGPT_PENDING]: Object.assign({}, cur, { tabId: tab.id }) });
      }
    }
    return { ok: true, isNew: pending.isNew, callbackOrigin: new URL(pending.redirectUri).origin };
  }

  function closeTabQuietly(d, tabId) {
    const tabs = (d && d.tabs) || (typeof chrome !== 'undefined' && chrome.tabs);
    if (tabId === undefined || tabId === null || !tabs || typeof tabs.remove !== 'function') return;
    Promise.resolve(tabs.remove(tabId)).catch(() => {});
  }

  /**
   * 处理回调网址（来自登录标签页的跳转，或用户手动粘贴）：校验 state / client_id → 换取令牌 → 按 JWKS 校验 ID 令牌 → 保存。
   * 令牌写入会话存储；本机存储记录 client_id、账号 sub 与邮箱，打开「记住登录」时另存续期令牌。
   */
  async function handleChatgptCallback(url, deps) {
    const d = deps || {};
    const area = localAreaOf(d);
    const session = sessionAreaOf(d);
    if (!Plan || !area || !session) return { ok: false, code: 'unavailable', error: 'ChatGPT 账号模式不可用' };
    const pending = await readKey(session, XCOS_CHATGPT_PENDING);
    if (!pending) return { ok: false, code: 'no_pending', error: '没有进行中的登录，请重新点击「Continue with ChatGPT」' };
    if (Date.now() - Number(pending.startedAt) > CHATGPT_PENDING_TTL_MS) {
      await session.remove(XCOS_CHATGPT_PENDING);
      return { ok: false, code: 'pending_expired', error: '这次登录已超时，请重新登录' };
    }
    const parsed = Plan.parseCallbackUrl(url, pending);
    if (!parsed.ok) {
      // 与本次登录无关的网址：保留进行中的登录
      if (parsed.error.code === 'not_callback' || parsed.error.code === 'state_mismatch') return Object.assign({ ok: false }, parsed.error, { error: parsed.error.message });
      await session.remove(XCOS_CHATGPT_PENDING);
      await setChatgptState(session, { lastError: parsed.error.message });
      closeTabQuietly(d, pending.tabId);
      return { ok: false, code: parsed.error.code, error: parsed.error.message };
    }
    if (chatgptCallbackBusy === pending.state) return { ok: false, code: 'busy', error: '正在完成登录' };
    chatgptCallbackBusy = pending.state;
    try {
      // 首次注册时 OpenAI 已在回调里签发 client_id（state 已核对）：先记下来，即使随后换取令牌或校验失败，
      // 下次登录也沿用同一个应用注册，不会在 ChatGPT 设置的「已连接应用」里多出一条
      if (pending.isNew) await saveRegistration(area, { clientId: parsed.clientId });
      const tokens = await Plan.exchangeCode({ fetchImpl: d.fetchImpl, clientId: parsed.clientId, code: parsed.code, verifier: pending.verifier, redirectUri: pending.redirectUri });
      if (!tokens.idToken) throw chatgptErr('id_token_missing', '令牌响应中没有 ID 令牌，无法确认账号');
      const jwks = await Plan.fetchJwks(d.fetchImpl);
      const v = await Plan.verifyIdToken(tokens.idToken, { jwks, clientId: parsed.clientId, nonce: pending.nonce, cryptoImpl: d.cryptoImpl });
      if (!v.ok) throw chatgptErr('id_token_invalid', `ID 令牌校验失败：${v.error}`);
      const reg = await loadRegistration(area);
      if (reg.clientId && reg.clientId === parsed.clientId && reg.sub && reg.sub !== v.claims.sub) {
        throw chatgptErr('account_mismatch', '登录的 ChatGPT 账号与本机此前注册的不一致：请先点「换用其他账号」再登录');
      }
      const scopes = tokens.scopes.length ? tokens.scopes : parsed.scopes;
      const planUsage = Plan.hasPlanScope(scopes);
      await saveRegistration(area, {
        clientId: parsed.clientId,
        sub: v.claims.sub,
        email: v.claims.email,
        emailVerified: v.claims.emailVerified,
        planUsage,
        signedInAt: Date.now(),
      });
      const sessionTokens = {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        idToken: tokens.idToken,
        expiresAt: tokens.expiresAt,
        earliestRefreshAt: tokens.earliestRefreshAt,
        scopes,
        clientId: parsed.clientId,
        sub: v.claims.sub,
      };
      await session.set({ [XCOS_CHATGPT_TOKENS]: sessionTokens });
      await syncSavedLogin(d, sessionTokens);
      await session.remove(XCOS_CHATGPT_PENDING);
      await setChatgptState(session, { lastError: planUsage ? '' : '已登录，但没有授权使用 ChatGPT 订阅额度', planBlocked: false });
      closeTabQuietly(d, pending.tabId);
      return { ok: true, planUsage };
    } catch (e) {
      const rejected = !pending.isNew && e && Plan.isClientRejected(e.oauthError);
      const message = rejected ? `${e.message}。${Plan.REREGISTER_HINT}` : ((e && e.message) || '登录失败');
      await session.remove(XCOS_CHATGPT_PENDING);
      await setChatgptState(session, { lastError: message });
      closeTabQuietly(d, pending.tabId);
      return { ok: false, code: rejected ? 'client_rejected' : ((e && e.code) || 'error'), error: message };
    } finally {
      chatgptCallbackBusy = '';
    }
  }

  /**
   * 登录标签页跳转到本机回调地址时（该地址没有程序监听，页面会显示无法访问），设置页读到网址后连同标签页 id 发来。
   * 后台不监听标签页事件（Chrome 的 tabs.onUpdated 不支持网址过滤，监听会让后台随用户的每次浏览被唤醒）。
   */
  async function onChatgptTabUrl(tabId, url, deps) {
    const d = deps || {};
    if (!Plan || !String(url || '').startsWith('http://127.0.0.1:')) return null;
    const session = sessionAreaOf(d);
    const pending = await readKey(session, XCOS_CHATGPT_PENDING);
    if (!pending || !Plan.isCallbackUrl(url, pending)) return null;
    if (pending.tabId === undefined || pending.tabId === null || pending.tabId !== tabId) {
      await session.set({ [XCOS_CHATGPT_PENDING]: Object.assign({}, pending, { tabId }) });
    }
    return handleChatgptCallback(url, d);
  }

  /**
   * 退出登录：先吊销刷新令牌（会话中的与「记住登录」保存的；网络或服务端错误时有限重试），再清除两处令牌；
   * forget=true 时同时忘记账号注册（保留本机标识），下次登录会生成新的应用注册。
   */
  async function handleChatgptSignout(msg, deps) {
    const d = deps || {};
    const area = localAreaOf(d);
    const session = sessionAreaOf(d);
    if (!Plan || !area || !session) return { ok: false, code: 'unavailable', error: 'ChatGPT 账号模式不可用' };
    const tokens = await readKey(session, XCOS_CHATGPT_TOKENS);
    const saved = await readKey(area, XCOS_CHATGPT_SAVED);
    const grants = [];
    for (const t of [tokens, saved]) {
      if (t && typeof t === 'object' && t.refreshToken && t.clientId && !grants.some((g) => g.refreshToken === t.refreshToken)) {
        grants.push({ clientId: t.clientId, refreshToken: t.refreshToken });
      }
    }
    let revoked = grants.length > 0;
    let revokeError = '';
    const wait = d.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    for (const g of grants) {
      let done = false;
      for (let i = 0; i < 3; i++) {
        try {
          await Plan.revokeRefreshToken({ fetchImpl: d.fetchImpl, clientId: g.clientId, refreshToken: g.refreshToken });
          done = true;
          break;
        } catch (e) {
          revokeError = (e && e.message) || '吊销失败';
          if (!(e && (e.code === 'network' || e.code === 'revoke_server_error'))) break;
          if (i < 2) await wait(800 * (i + 1));
        }
      }
      if (!done) revoked = false;
    }
    await session.remove([XCOS_CHATGPT_TOKENS, XCOS_CHATGPT_PENDING]);
    await area.remove(XCOS_CHATGPT_SAVED);
    await setChatgptState(session, { lastError: '', planBlocked: false });
    if (msg && msg.forget) {
      const reg = await loadRegistration(area);
      await area.set({ [XCOS_CHATGPT_KEY]: reg.hostId ? { hostId: reg.hostId } : {} });
    }
    return { ok: true, hadSession: grants.length > 0 || !!tokens, revoked, revokeError: revoked ? '' : revokeError };
  }

  /** 设置页切换「记住登录」后调用：按已保存的开关写入或删除本机保存的续期令牌 */
  async function handleChatgptRemember(deps) {
    const d = deps || {};
    const area = localAreaOf(d);
    const session = sessionAreaOf(d);
    if (!Plan || !area || !session) return { ok: false, code: 'unavailable', error: 'ChatGPT 账号模式不可用' };
    const cfg = await readSafetyConfig(area);
    if (!cfg) return { ok: false, code: 'config_unreadable', error: '无法读取设置' };
    if (!cfg.ai.chatgptRemember) {
      await area.remove(XCOS_CHATGPT_SAVED);
      return { ok: true, remember: false, saved: false };
    }
    const tokens = await readKey(session, XCOS_CHATGPT_TOKENS);
    if (tokens && tokens.accessToken) return { ok: true, remember: true, saved: await syncSavedLogin(d, tokens, cfg) };
    return { ok: true, remember: true, saved: !!(await loadSavedLogin(d, cfg)) };
  }

  async function handleChatgptModels(d, cfg) {
    const chk = await chatgptChatGate(d, localAreaOf(d), Object.assign({}, cfg, { ai: Object.assign({}, cfg.ai, { chatgptModel: cfg.ai.chatgptModel || '-' }) }));
    if (!chk.ok && chk.code !== 'chatgpt_not_eligible') return chk;
    const fetchImpl = d.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(30000, cfg.ai.timeoutMs));
    try {
      const token = await chatgptAccessToken(d, false);
      const res = await fetchImpl(`${Plan.API_BASE}/models`, { method: 'GET', headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, signal: controller.signal });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        return { ok: false, code: res.status === 401 ? 'chatgpt_auth' : 'http_error', status: res.status, error: `获取模型列表失败（HTTP ${res.status}）${detail ? `：${detail.replace(/\s+/g, ' ').slice(0, 160)}` : ''}` };
      }
      const models = Plan.parseModelList(await res.json().catch(() => null));
      return { ok: true, models, baseOrigin: 'https://api.openai.com', source: 'chatgpt' };
    } catch (e) {
      if (e && e.code && e.code !== 'network') return { ok: false, code: e.code, error: e.message };
      return { ok: false, code: controller.signal.aborted ? 'timeout' : 'network', error: controller.signal.aborted ? '获取模型列表超时' : '网络请求失败' };
    } finally {
      clearTimeout(timer);
    }
  }

  async function handleChatgptMessage(msg, d) {
    if (msg.type === 'xcos:chatgpt-signin') return handleChatgptSignin(d);
    if (msg.type === 'xcos:chatgpt-finish') {
      const url = String(msg.url || '').trim().slice(0, 4000);
      if (Number.isInteger(msg.tabId)) return (await onChatgptTabUrl(msg.tabId, url, d)) || { ok: false, code: 'not_callback', error: '不是这次登录的回调网址' };
      return handleChatgptCallback(url, d);
    }
    if (msg.type === 'xcos:chatgpt-signout') return handleChatgptSignout(msg, d);
    if (msg.type === 'xcos:chatgpt-remember') return handleChatgptRemember(d);
    if (msg.type === 'xcos:chatgpt-cancel') {
      const session = sessionAreaOf(d);
      if (session) await session.remove(XCOS_CHATGPT_PENDING);
      return { ok: true };
    }
    if (msg.type === 'xcos:chatgpt-ack-welcome') {
      await saveRegistration(localAreaOf(d), { welcomeShown: true });
      return { ok: true };
    }
    return { ok: false, code: 'unknown', error: '未知操作' };
  }

  /* ---------- X Creator OS · 续写与回看（docs/GROWTH_ENGINE.md）：所有标签页的写入都经这里，按账号串行 ---------- */

  function loadGrowthModule() {
    if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
      try { return require('./core/growth.js'); } catch (e) { return null; }
    }
    if (typeof importScripts === 'function' && !(root.XP && root.XP.growth)) {
      try { importScripts('core/growth.js'); } catch (e) { /* 缺失时续写记录不可写 */ }
    }
    return (root.XP && root.XP.growth) || null;
  }

  const Growth = loadGrowthModule();
  const growthQueues = new Map();
  /* 需要核对帖子归属（读该账号 acct:<handle>.posts）的操作 */
  const GROWTH_OPS_NEED_POSTS = new Set(['saveDraft', 'markPending', 'confirm']);

  function growthQueued(key, fn) {
    const prev = growthQueues.get(key) || Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    growthQueues.set(key, next);
    next.finally(() => { if (growthQueues.get(key) === next) growthQueues.delete(key); }).catch(() => {});
    return next;
  }

  /**
   * msg = { handle, op }。后台是扩展里唯一的 Service Worker，各标签页的写入在这里排队：
   * 读出 → Growth.applyOp（校验归属、时间顺序、自连、成环、改绑）→ 有变化才写回。
   * 帖子归属以存储中该账号的 acct:<handle>.posts 为准，不信任页面传来的帖子数据。
   * 功能关闭时只允许清除。
   */
  async function handleGrowthOp(msg, d) {
    const area = localAreaOf(d);
    if (!Growth || !area) return { ok: false, code: 'unavailable' };
    const handle = Growth.hk(msg && msg.handle);
    if (!/^[a-z0-9_]{1,15}$/.test(handle)) return { ok: false, code: 'bad_handle' };
    const op = msg && msg.op && typeof msg.op === 'object' ? msg.op : {};
    // 功能关闭时只接受清除与导入（设置页的数据管理操作），页面上的写入一律拒绝
    if (op.type !== 'clear' && op.type !== 'merge' && !Growth.featureOn(await readSafetyConfig(area))) return { ok: false, code: 'disabled' };
    const key = Growth.storageKey(handle);
    return growthQueued(key, async () => {
      const acctKey = `acct:${handle}`;
      const keys = GROWTH_OPS_NEED_POSTS.has(op.type) ? [key, acctKey] : [key];
      const r = (await area.get(keys)) || {};
      const acct = r[acctKey];
      const posts = acct && Array.isArray(acct.posts) ? acct.posts : [];
      const now = typeof d.now === 'function' ? d.now() : Date.now();
      const res = Growth.applyOp(r[key], op, { handle, posts, now });
      if (res.ok && res.changed) await area.set({ [key]: res.state });
      return { ok: res.ok, code: res.code || '', changed: !!res.changed, state: res.state, draftId: res.draftId || '', counts: res.counts || null };
    });
  }

  /* ---------- X Creator OS · 选题研究（docs/ARCHITECTURE.md §7.25）：研究记录按账号串行写入，公开资料只在后台请求 ---------- */

  function loadOpportunityModules() {
    if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
      try { return { opp: require('./core/xcos-opportunity.js'), fx: require('./core/xcos-fx.js') }; } catch (e) { return {}; }
    }
    if (typeof importScripts === 'function') {
      try {
        if (!(root.XP && root.XP.textMatch)) importScripts('core/text-match.js');
        importScripts('core/xcos-opportunity.js', 'core/xcos-fx.js');
      } catch (e) { /* 缺失时选题研究不可写、公开资料不可读，其他功能照常 */ }
    }
    return { opp: root.XP && root.XP.opportunity, fx: root.XP && root.XP.xcosFx };
  }

  const { opp: Opp, fx: Fx } = loadOpportunityModules();

  /** 每日简报在后台挑候选，要用到的本地规则与 X 页面上是同一套文件 */
  function loadBriefModules() {
    if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
      try { return { brief: require('./core/xcos-brief.js'), tz: require('./core/tz.js'), st: require('./core/strategy.js'), dl: require('./core/decision-log.js'), xd: require('./core/xcos-draft.js') }; } catch (e) { return {}; }
    }
    if (typeof importScripts === 'function') {
      try {
        importScripts('core/tz.js', 'core/xweb-tweet.js', 'core/radar.js', 'core/bait.js', 'core/strategy.js', 'core/content-judge.js', 'core/decision-log.js',
          'core/xcos-draft.js', 'core/xcos-velocity.js', 'core/reply-guard.js', 'core/radar-learn.js', 'core/prefilter.js', 'core/xcos-brief.js');
      } catch (e) { return {}; /* 缺失时没有每日简报，其他功能照常 */ }
    }
    const XP = root.XP || {};
    return { brief: XP.xcosBrief, tz: XP.tz, st: XP.strategy, dl: XP.decisionLog, xd: XP.xcosDraft };
  }

  const { brief: Brief, tz: Tz, st: Strategy, dl: Decisions, xd: DraftRules } = loadBriefModules();

  /**
   * msg = { handle, store: 'events' | 'rules', op }。本人帖子的归属以存储中的 acct:<handle>.posts 为准。
   * 空间不足时让出可以重建的部分再试一次；仍不够就如实返回，原有内容不变。功能关闭时只允许清除。
   */
  async function handleOppOp(msg, d) {
    const area = localAreaOf(d);
    if (!Opp || !area) return { ok: false, code: 'unavailable' };
    const rules = msg.store === 'rules';
    const key = rules ? Opp.rulesKey(msg.handle) : Opp.storageKey(msg.handle);
    if (!key || (!rules && msg.store !== 'events')) return { ok: false, code: 'bad_handle' };
    const op = msg.op && typeof msg.op === 'object' ? msg.op : {};
    if (op.type !== 'clear' && !Opp.flags(await readSafetyConfig(area)).on) return { ok: false, code: 'disabled' };
    return growthQueued(key, async () => {
      const acctKey = `acct:${Opp.hk(msg.handle)}`;
      const needPosts = !rules && op.type === 'patch' && op.patch && op.patch.ownPostId;
      const r = (await area.get(needPosts ? [key, acctKey] : [key])) || {};
      const mine = (needPosts && r[acctKey]) || {};
      const posts = [mine.posts, mine.pagePosts].flatMap((x) => (Array.isArray(x) ? x : [])); // 刚发的要过一天才进「内容」数据，先认主页上看到的
      const now = typeof d.now === 'function' ? d.now() : Date.now();
      const res = (rules ? Opp.applyRuleOp : Opp.applyOp)(r[key], op, { handle: msg.handle, now, posts });
      if (res.ok && res.remove) await area.remove(key);
      else if (res.ok && res.changed) {
        try { await area.set({ [key]: res.state }); } catch (e) {
          try {
            res.state = Opp.slim(res.state, now);
            await area.set({ [key]: res.state });
          } catch (e2) { return { ok: false, code: 'quota', changed: false }; }
        }
      }
      return { ok: res.ok, code: res.code || '', changed: !!res.changed, state: res.state };
    });
  }

  /* ---------- 选题工作台与 X 页面之间：收进来的帖子、交给写稿面板的材料只放浏览器内存（storage.session），关闭浏览器即清除 ---------- */

  const WORKBENCH_PATH = 'src/workbench/workbench.html';
  const HANDOFF_MS = 3 * 60000;
  const X_PAGES = ['https://x.com/*', 'https://twitter.com/*'];
  const tabsOf = (d) => d.tabs || (typeof chrome !== 'undefined' && chrome.tabs) || null;
  const nowOf = (d) => (typeof d.now === 'function' ? d.now() : Date.now());

  /** 收进选题：{ handle, items }；items 为空时只返回已经收了哪些 */
  async function handleInbox(msg, d) {
    const area = localAreaOf(d);
    const mem = sessionAreaOf(d);
    if (!Opp || !area || !mem) return { ok: false, code: 'unavailable' };
    const key = Opp.inboxKey(msg.handle);
    if (!key) return { ok: false, code: 'bad_handle' };
    return growthQueued(key, async () => {
      if (!Opp.flags(await readSafetyConfig(area)).on) return { ok: false, code: 'disabled' };
      const cur = await readKey(mem, key);
      const ids = (v) => ((v && v.items) || []).filter((x) => !x.brief).map((x) => x.source.id); // 简报放进来的不算用户收的
      if (!Array.isArray(msg.items) || !msg.items.length) return { ok: true, ids: ids(cur) };
      const next = Opp.mergeInbox(cur, msg.items, nowOf(d));
      try { await mem.set({ [key]: next }); } catch (e) { return { ok: false, code: 'quota' }; }
      return { ok: true, ids: ids(next) };
    });
  }

  /** 丢掉内存里收着的材料：不指定账号时全部丢掉，连同还没被取走的交接 */
  async function dropInbox(handle, d) {
    const mem = sessionAreaOf(d || {});
    if (!Opp || !mem) return;
    const keys = handle ? [Opp.inboxKey(handle)].filter(Boolean) : Object.keys((await mem.get(null)) || {}).filter((k) => k.startsWith(Opp.INBOX_PREFIX));
    for (const k of keys) await growthQueued(k, () => mem.remove(k));
    await growthQueued(Opp.HANDOFF_KEY, async () => {
      const rec = await readKey(mem, Opp.HANDOFF_KEY);
      if (rec && (!handle || rec.handle === Opp.hk(handle))) await mem.remove(Opp.HANDOFF_KEY);
    });
  }

  async function focusTab(tab, tabs) {
    await tabs.update(tab.id, { active: true });
    if (tab.windowId !== undefined && typeof chrome !== 'undefined' && chrome.windows && chrome.windows.update) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  }

  /** 新标签页开在来源页旁边 */
  const besideOf = (sender) => (sender && sender.tab && Number.isInteger(sender.tab.index) ? { index: sender.tab.index + 1, openerTabId: sender.tab.id } : {});

  /**
   * 已经开着的那个工作台标签页。没有 tabs 权限时 tabs.query 看不到扩展自己的页面，所以从扩展的页面列表里找；
   * 浏览器太旧、没有这个接口时返回 null，照样能新开一个。
   */
  async function workbenchTab(rt, base) {
    if (typeof rt.getContexts !== 'function') return null;
    const list = await Promise.resolve(rt.getContexts({ contextTypes: ['TAB'] })).catch(() => []);
    const hit = (list || []).find((c) => c && c.tabId >= 0 && String(c.documentUrl || '').split('#')[0] === base);
    return hit ? { id: hit.tabId, windowId: hit.windowId } : null;
  }

  /** 打开选题工作台：已经开着就切过去，只改地址里 # 后面的部分，页面不重新加载 */
  async function openWorkbench(msg, sender, d) {
    const tabs = tabsOf(d);
    const rt = d.runtime || chrome.runtime;
    if (!Opp || !tabs) return { ok: false, code: 'unavailable' };
    const base = rt.getURL(WORKBENCH_PATH);
    const url = `${base}#${Opp.routeHash(msg.to, nowOf(d).toString(36))}`;
    const open = await workbenchTab(rt, base);
    if (open) {
      await tabs.update(open.id, { url });
      await focusTab(open, tabs);
    } else await tabs.create(Object.assign({ url, active: true }, besideOf(sender)));
    return { ok: true };
  }

  /**
   * 工作台 → X：先放好材料，再打开那条帖子的页面；已经开着这条帖子的页面就直接用它，不动用户其他的 X 页面。
   * 这里不发帖、不填入；页面取走材料后只打开写稿面板。
   */
  async function handleHandoff(msg, sender, d) {
    const area = localAreaOf(d);
    const mem = sessionAreaOf(d);
    const tabs = tabsOf(d);
    if (!Opp || !area || !mem || !tabs) return { ok: false, code: 'unavailable' };
    if (!Opp.storageKey(msg.handle)) return { ok: false, code: 'bad_handle' };
    if (!Opp.flags(await readSafetyConfig(area)).on) return { ok: false, code: 'disabled' };
    const p = msg.post && typeof msg.post === 'object' ? msg.post : {};
    const id = /^\d{1,25}$/.test(String(p.id || '')) ? String(p.id) : '';
    const author = /^[A-Za-z0-9_]{1,15}$/.test(String(p.author || '')) ? p.author : '';
    const at = nowOf(d);
    const rec = { id: `h${at.toString(36)}${Math.random().toString(36).slice(2, 8)}`, handle: Opp.hk(msg.handle), at, kind: msg.kind === 'sequel' ? 'sequel' : 'draft', payload: msg.payload, from: (sender && sender.tab && sender.tab.id) || 0, tabId: null };
    const put = () => growthQueued(Opp.HANDOFF_KEY, () => mem.set({ [Opp.HANDOFF_KEY]: rec }));
    try { await put(); } catch (e) { return { ok: false, code: 'quota' }; }
    const same = new RegExp(`/status/${id}(?:[/?#]|$)`);
    const hit = id ? (await Promise.resolve(tabs.query({ url: X_PAGES })).catch(() => [])).find((t) => same.test(String(t.url || ''))) : null;
    if (hit) {
      rec.tabId = hit.id;
      await put();
      const ready = await Promise.resolve(tabs.sendMessage(hit.id, { type: 'xcos:opp-ready' })).then((r) => Boolean(r && r.ok), () => false);
      if (ready) { await focusTab(hit, tabs); return { ok: true, id: rec.id }; }
    }
    const tab = await tabs.create(Object.assign({ url: id ? `https://x.com/${author || 'i/web'}/status/${id}` : X_HOME_URL, active: true }, besideOf(sender)));
    rec.tabId = tab.id;
    await put();
    return { ok: true, id: rec.id };
  }

  /** X 页面来取：只有指定的那个标签页、登录的是同一个账号才给；写稿面板打开后（done）删掉。打不开时告诉工作台原因，并切回去 */
  async function handleTake(msg, sender, d) {
    const mem = sessionAreaOf(d);
    const area = localAreaOf(d);
    const tabs = tabsOf(d);
    const tabId = sender && sender.tab && sender.tab.id;
    if (!Opp || !mem || !area || !tabId) return { ok: false, code: 'none' };
    return growthQueued(Opp.HANDOFF_KEY, async () => {
      const rec = await readKey(mem, Opp.HANDOFF_KEY);
      if (!rec || (rec.tabId !== null && rec.tabId !== tabId)) return { ok: false, code: 'none' };
      if (nowOf(d) - rec.at > HANDOFF_MS || !Opp.flags(await readSafetyConfig(area)).on) {
        await mem.remove(Opp.HANDOFF_KEY);
        return { ok: false, code: 'none' };
      }
      if (rec.tabId === null) return { ok: false, code: 'wait' };
      const back = async (error) => {
        await mem.set({ [Opp.HANDOFF_KEY]: { id: rec.id, handle: rec.handle, at: rec.at, tabId, from: rec.from, error } });
        if (rec.from && tabs) await focusTab({ id: rec.from }, tabs).catch(() => {});
        return { ok: false, code: error };
      };
      if (msg.failed) return back(/^[a-z_]{1,30}$/.test(String(msg.failed)) ? msg.failed : 'failed');
      if (rec.error) return { ok: false, code: 'none' };
      if (Opp.hk(msg.handle) !== rec.handle) return back('wrong_account');
      if (msg.done) await mem.remove(Opp.HANDOFF_KEY);
      return { ok: true, id: rec.id, kind: rec.kind, payload: msg.done ? null : rec.payload };
    });
  }

  /* ---------- 评论区待回复审查 → 那条评论的页面：草稿只在内存里停到页面取走，网址里只有作者与编号；不发送 ---------- */

  const REPLY_PREFIX = 'xcos:reply-tab:'; // 浏览器内存（storage.session），不写硬盘
  const REPLY_KEEP_MS = 12 * 3600000;
  const replyKey = (tabId) => `${REPLY_PREFIX}${tabId}`;
  const replyText = (v, max) => (typeof v === 'string' ? v : '').slice(0, max);

  /** 清除账号时，还没取走的草稿一起丢掉 */
  async function dropReplies(handle, d) {
    const mem = sessionAreaOf(d || {});
    if (!mem) return;
    await growthQueued(REPLY_PREFIX, async () => {
      const keys = Object.entries((await mem.get(null)) || {}).filter(([k, v]) => k.startsWith(REPLY_PREFIX) && v && v.handle === String(handle || '').toLowerCase()).map(([k]) => k);
      if (keys.length) await mem.remove(keys);
    });
  }

  /** 告诉列表所在的标签页这一条现在怎样；它已经关掉时返回 false */
  const tellList = (rec, tabs, state, why) => Promise.resolve(tabs.sendMessage(rec.from, { type: 'xcos:reply-state', handle: rec.handle, id: rec.id, state, why: why || '' })).then(() => true, () => false);

  /** 打开那条评论的页面；同一条已经开着时直接用它 */
  async function openReply(msg, sender, d) {
    const mem = sessionAreaOf(d);
    const tabs = tabsOf(d);
    const from = sender && sender.tab && sender.tab.id;
    if (!mem || !tabs || !from) return { ok: false, code: 'unavailable' };
    const name = (v) => (/^[A-Za-z0-9_]{1,15}$/.test(String(v || '')) ? String(v) : '');
    const id = /^\d{1,25}$/.test(String(msg.id || '')) ? String(msg.id) : '';
    const author = name(msg.author);
    const handle = name(msg.handle).toLowerCase();
    const text = replyText(msg.text, 25000).trim();
    if (!id || !author || !handle || !text) return { ok: false, code: 'bad_request' };
    const at = nowOf(d);
    const rec = { id, handle, at, from, text, add: replyText(msg.add, 300), after: replyText(msg.after, 300) };
    const url = `https://x.com/${author}/status/${id}`;
    return growthQueued(REPLY_PREFIX, async () => {
      const all = Object.entries((await mem.get(null)) || {}).filter(([k, v]) => k.startsWith(REPLY_PREFIX) && v);
      const old = all.filter(([, v]) => at - v.at > (v.text ? HANDOFF_MS : REPLY_KEEP_MS)).map(([k]) => k);
      if (old.length) await mem.remove(old);
      const hit = all.find(([k, v]) => v.id === id && v.from === from && !old.includes(k));
      if (hit) {
        const tabId = Number(hit[0].slice(REPLY_PREFIX.length));
        try { await mem.set({ [hit[0]]: rec }); } catch (e) { return { ok: false, code: 'quota' }; }
        // 上次没填成的那一页（评论没出来、账号不对）重新加载再试；其余的直接用
        const ready = hit[1].failed
          ? await Promise.resolve(tabs.update(tabId, { url, active: true })).then(() => true, () => false)
          : await Promise.resolve(tabs.sendMessage(tabId, { type: 'xcos:reply-ready', id })).then((r) => Boolean(r && r.ok), () => false);
        if (ready) { if (!hit[1].failed) await focusTab({ id: tabId }, tabs).catch(() => {}); return { ok: true }; }
        await mem.remove(hit[0]);
      }
      const tab = await tabs.create(Object.assign({ url, active: true }, besideOf(sender)));
      try { await mem.set({ [replyKey(tab.id)]: rec }); } catch (e) { return { ok: false, code: 'quota' }; } // 页面来取要排在这后面，不会扑空
      return { ok: true };
    });
  }

  /** 评论页来取草稿：只给指定的那个标签页、同一个账号，只给一次。peek 只问有没有 */
  async function takeReply(msg, sender, d) {
    const mem = sessionAreaOf(d);
    const tabs = tabsOf(d);
    const tabId = sender && sender.tab && sender.tab.id;
    if (!mem || !tabs || !tabId) return { ok: false, code: 'none' };
    return growthQueued(REPLY_PREFIX, async () => {
      const key = replyKey(tabId);
      const rec = await readKey(mem, key);
      if (!rec || !rec.text || rec.id !== String(msg.id || '')) return { ok: false, code: 'none' };
      const { text, add, after, ...left } = rec;
      if (nowOf(d) - rec.at > HANDOFF_MS) { await mem.set({ [key]: left }); return { ok: false, code: 'none' }; }
      if (msg.peek) return { ok: true };
      const wrong = String(msg.handle || '').toLowerCase() !== rec.handle;
      await mem.set({ [key]: wrong ? Object.assign(left, { failed: true }) : left });
      if (wrong) { await tellList(rec, tabs, 'failed', 'wrong_account'); return { ok: false, code: 'wrong_account' }; }
      return { ok: true, text, add, after };
    });
  }

  /** 评论页报告进度（filled / sent / failed），或回到列表（back：关掉这一页）。只认由列表打开的标签页 */
  async function replyProgress(msg, sender, d) {
    const mem = sessionAreaOf(d);
    const tabs = tabsOf(d);
    const tabId = sender && sender.tab && sender.tab.id;
    const rec = mem && tabs && tabId ? await readKey(mem, replyKey(tabId)) : null;
    if (!rec || rec.id !== String(msg.id || '')) return { ok: false, code: 'none' };
    if (msg.state === 'back') {
      const list = await Promise.resolve(tabs.get(rec.from)).catch(() => null);
      if (!list) return { ok: false, code: 'gone' };
      await focusTab(list, tabs);
      await mem.remove(replyKey(tabId));
      await tabs.remove(tabId);
      return { ok: true };
    }
    if (!['filled', 'sent', 'failed'].includes(msg.state)) return { ok: false, code: 'bad_state' };
    if (msg.state === 'failed') await growthQueued(REPLY_PREFIX, async () => { const cur = await readKey(mem, replyKey(tabId)); if (cur) await mem.set({ [replyKey(tabId)]: Object.assign(cur, { failed: true }) }); });
    return { ok: await tellList(rec, tabs, msg.state, /^[a-z_]{1,30}$/.test(String(msg.why || '')) ? msg.why : '') };
  }

  let fxGeneration = 0; // 开关、权限、账号数据一有变化就加一，迟到的响应据此丢弃
  let fxClient = null;
  const fxClientOf = (d) => d.fxClient || (fxClient = fxClient || (Fx ? Fx.createClient({}) : null));
  const cancelFx = (match, d) => { const c = (d && d.fxClient) || fxClient; return c ? c.cancel(match) : 0; };

  /** 本人的全部账号、数字 ID 与帖子编号：只在本机用来拦住对外查询，不会拼进请求 */
  async function ownIdentity(area, msgHandle) {
    const all = (await area.get(null)) || {};
    const handles = new Set([Opp.hk(msgHandle), Opp.hk(all.lastHandle)]);
    const ids = new Set();
    const postIds = new Set();
    for (const [k, v] of Object.entries(all)) {
      if (k.startsWith('acct:')) {
        const h = Opp.hk(k.slice(5));
        handles.add(h);
        const a = v && typeof v === 'object' ? v : {};
        for (const x of [a.handle, a.profile && a.profile.handle]) handles.add(Opp.hk(x));
        for (const x of [a.userId, a.profile && a.profile.userId]) if (x) ids.add(String(x));
        for (const list of [a.posts, a.pagePosts]) for (const p of Array.isArray(list) ? list : list && Array.isArray(list.list) ? list.list : []) if (p && p.id) postIds.add(String(p.id));
      } else if (k.startsWith('xcos:strategy:')) handles.add(Opp.hk(k.slice(14)));
      else if (k.startsWith('xcos:growth:')) {
        handles.add(Opp.hk(k.slice(12)));
        for (const [child, link] of Object.entries((v && v.links) || {})) { postIds.add(child); if (link && link.parentId) postIds.add(String(link.parentId)); }
      } else if ([Opp.KEY_PREFIX, Opp.RULES_PREFIX, Brief && Brief.KEY_PREFIX].some((p) => p && k.startsWith(p))) handles.add(Opp.hk(k.split(':').pop()));
    }
    const cfg = all['xcos:config'];
    for (const h of (cfg && cfg.opportunity && Array.isArray(cfg.opportunity.own) && cfg.opportunity.own) || []) handles.add(Opp.hk(h));
    handles.delete('');
    return { own: { handles: [...handles], ids: [...ids], postIds: [...postIds] }, all };
  }

  /** 要查的主页必须是本机「对标」里的外部账号；帖子的作者以页面读到的 X 数据为准，与本机存过的不一致时拒绝 */
  function fxKnown(msg, own, all) {
    const k = msg.known && typeof msg.known === 'object' ? msg.known : {};
    const p = msg.params && typeof msg.params === 'object' ? msg.params : {};
    if (p.handle) {
      const want = Opp.hk(p.handle);
      const listed = Object.entries(all).some(([key, a]) => key.startsWith('acct:') && a && a.benchmarks && Array.isArray(a.benchmarks.list) && a.benchmarks.list.some((b) => b && Opp.hk(b.handle) === want));
      return { confirmed: listed };
    }
    const id = String(p.id || '');
    let author = Opp.hk(k.author);
    for (const [key, a] of Object.entries(all)) {
      if (!key.startsWith('acct:') || !a || !a.radar) continue;
      const t = [a.radar.items, a.radar.extra].flatMap((x) => (Array.isArray(x) ? x : [])).find((x) => x && String(x.id) === id);
      if (t && t.authorHandle && author && Opp.hk(t.authorHandle) !== author) author = '';
    }
    return { author, authorId: /^\d{1,25}$/.test(String(k.authorId || '')) ? String(k.authorId) : '' };
  }

  async function fxGranted(d) {
    const perms = d.permissions || (typeof chrome !== 'undefined' && chrome.permissions);
    if (!perms || typeof perms.contains !== 'function') return false; // 查不到权限时当作没有
    try { return !!(await perms.contains({ origins: [Fx.PERMISSION] })); } catch (e) { return false; }
  }

  const FX_KEYS = new Set(['type', 'handle', 'op', 'params', 'known', 'requestId']);

  /** 只接受固定几种读取；开关、权限、账号数据在请求前后各核对一次 */
  async function handleFx(msg, d) {
    const area = localAreaOf(d);
    const client = Opp && Fx && area ? fxClientOf(d) : null;
    if (!client) return { ok: false, code: 'unavailable' };
    if (Object.keys(msg).some((k) => !FX_KEYS.has(k))) return { ok: false, code: 'bad_params' };
    const handle = Opp.hk(msg.handle);
    if (!Opp.storageKey(handle)) return { ok: false, code: 'bad_handle' };
    const granted = () => fxGranted(d);
    const generation = fxGeneration;
    const { own, all } = await ownIdentity(area, handle);
    const acctKey = `acct:${handle}`;
    const had = Boolean(all[acctKey]);
    const check = async () => {
      if (generation !== fxGeneration) return 'cancelled';
      if (!Opp.flags(await readSafetyConfig(area)).fx) return 'disabled';
      if (!(await granted())) return 'no_permission';
      if (had && !(await readKey(area, acctKey))) return 'cancelled'; // 账号数据在途中被清除
      return generation === fxGeneration ? '' : 'cancelled';
    };
    const first = await check();
    if (first) return { ok: false, code: first };
    return client.run({ op: msg.op, params: msg.params, scope: `${handle}|${generation}`, own, known: fxKnown(msg, own, all), check, requestId: String(msg.requestId || '').slice(0, 80) });
  }

  function dropFx() {
    fxGeneration++;
    cancelFx();
  }

  /* ---------- 每日选题简报（docs/ARCHITECTURE.md §7.26）：X 页面隔几分钟来叫一声，一次最多备一条；次数上限在 xcos-brief.js 里先记账 ---------- */

  const ASK_PAGE_MS = 1500;

  /** 问每个开着的 X 页面已经读到了什么；没有回应的跳过 */
  async function askXPages(handle, ids, d) {
    const tabs = tabsOf(d);
    if (!tabs || !ids.length) return [];
    const list = await Promise.resolve(tabs.query({ url: X_PAGES })).catch(() => []);
    const one = (t) => Promise.race([
      Promise.resolve(tabs.sendMessage(t.id, { type: 'xcos:opp-ask', handle, ids })).catch(() => []),
      new Promise((r) => setTimeout(r, ASK_PAGE_MS, [])),
    ]);
    return Opp.mergeAnswers((await Promise.all(list.map(one))).map((x) => (Array.isArray(x) ? x : [])));
  }

  function briefEnv(d) {
    const area = localAreaOf(d);
    const settings = async () => (await readKey(area, 'settings')) || {};
    return {
      now: () => nowOf(d),
      read: async (keys) => (await area.get(keys)) || {},
      update: (key, fn) => growthQueued(key, async () => { const next = fn(await readKey(area, key)); if (next !== undefined) await area.set({ [key]: next }); }),
      clock: async (ms) => {
        const s = await settings();
        const lang = s.lang === 'zh' || s.lang === 'en' ? s.lang : /^zh/i.test((typeof navigator !== 'undefined' && navigator.language) || 'zh') ? 'zh' : 'en';
        return Object.assign(Tz.wallClock(ms, s.timezone), { lang });
      },
      flags: async () => {
        const f = Opp.flags(await readSafetyConfig(area));
        return Object.assign(f, { fx: Boolean(f.fx && f.briefFor.length && Fx && (await fxGranted(d))) });
      },
      identity: async (handle) => (await ownIdentity(area, handle)).own,
      context: async (handle) => {
        const keys = [`acct:${handle}`, `xcos:strategy:${handle}`, `xcos:data:${handle}`, Opp.storageKey(handle)];
        const r = (await area.get(keys)) || {};
        const strategy = r[keys[1]] ? Strategy.validateStrategy(r[keys[1]]).value : null;
        return { acct: r[keys[0]] || null, strategy: strategy && strategy.accountHandle ? strategy : null, data: Decisions.normalizeData(r[keys[2]], handle), saved: Opp.normalizeState(r[keys[3]], handle) };
      },
      aiProblem: async () => {
        const st = await handleXcosAiStatus(d, false);
        const r = DraftRules.aiReadiness(st);
        if (!r.ready) return { code: 'ai_not_ready', text: r.reason };
        if (r.mode === 'manual') return { code: 'manual_mode', text: '' };
        return st.usage.used >= st.usage.limit ? { code: 'budget_exhausted', text: '' } : { code: '', text: '' };
      },
      ask: (handle, ids) => askXPages(handle, ids, d),
      fx: (handle, s, requestId) => handleFx({ type: 'xcos:fx-read', handle, op: 'conversation', params: { id: s.id }, known: { author: s.author, authorId: s.authorId || '' }, requestId }, d),
      ai: async (r) => {
        const res = await handleXcosAiChat({ requestId: r.requestId, messages: [{ role: 'system', content: r.system }, { role: 'user', content: r.user }], maxTokens: 2500 }, Object.assign({}, d, { maxRetries: 0, onAttempt: r.onAttempt }));
        return res && res.ok ? res : { ok: false, code: (res && res.code) || 'error', error: DraftRules.errorText(res) };
      },
      abort: (id) => { const c = xcosControllers.get(id); if (c) c.abort(); },
      /** 原文与评论只放浏览器内存，工作台打开「看详情」时直接用上 */
      keep: async (handle, items) => {
        const mem = sessionAreaOf(d);
        const key = Opp.inboxKey(handle);
        if (!mem) return;
        await growthQueued(key, async () => mem.set({ [key]: Opp.mergeInbox(await readKey(mem, key), items, nowOf(d)) })).catch(() => {}); // 放不下就算了：要用时从原帖重新读
      },
    };
  }

  const briefReady = Boolean(Opp && Brief && Tz && Strategy && Decisions && DraftRules);
  const briefRunner = briefReady ? Brief.createRunner() : null;

  /** 简报往前走一步。manual 只有工作台里的按钮会带 */
  async function handleBriefStep(msg, d) {
    if (!briefRunner || !localAreaOf(d)) return { ok: false, code: 'unavailable', more: false };
    return briefRunner.step({ handle: msg.handle, manual: msg.type === 'xcos:brief-run', again: msg.again === true }, briefEnv(d));
  }

  async function handleBriefOp(msg, d) {
    const area = localAreaOf(d);
    const key = briefReady && area ? Brief.storageKey(msg.handle) : '';
    if (!key) return { ok: false, code: 'unavailable' };
    return growthQueued(key, async () => {
      const raw = await readKey(area, key);
      if (!raw || !Opp.flags(await readSafetyConfig(area)).on) return { ok: false, code: 'disabled' };
      const r = Brief.applyOp(raw, msg.op, msg.handle);
      if (r.changed) await area.set({ [key]: r.state });
      return { ok: r.ok, state: r.state };
    });
  }

  if (Fx && typeof chrome !== 'undefined') {
    if (chrome.permissions && chrome.permissions.onRemoved) chrome.permissions.onRemoved.addListener((p) => { if (!p || !p.origins || p.origins.some((o) => o === Fx.PERMISSION || o === 'https://*/*')) dropFx(); });
    if (chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        const cfg = changes['xcos:config'];
        const fxOf = (v) => JSON.stringify((v && v.enabled !== false && v.opportunity) || null, (k, x) => (['briefFor', 'briefItems', 'briefTimes', 'briefFx'].includes(k) ? undefined : x)); // 改简报的账号、条数与时间，不打断正在查的
        const gone = Object.entries(changes).filter(([k, v]) => (k.startsWith('acct:') || k.startsWith(Opp.KEY_PREFIX) || (Brief && k.startsWith(Brief.KEY_PREFIX))) && v.newValue === undefined).map(([k]) => k);
        for (const k of gone) dropInbox(k.split(':').pop()).catch(() => {}); // 清除账号或研究时，内存里收着的一起丢掉
        for (const k of gone) if (k.startsWith('acct:')) dropReplies(k.slice(5)).catch(() => {});
        if (cfg && !Opp.flags(cfg.newValue).on) dropInbox().catch(() => {});
        if (gone.length || (cfg && fxOf(cfg.oldValue) !== fxOf(cfg.newValue))) dropFx();
        if (!briefRunner) return;
        for (const k of gone) briefRunner.stop(k.split(':').pop());
        const left = cfg ? Opp.flags(cfg.newValue).briefFor : [];
        for (const h of cfg ? Opp.flags(cfg.oldValue).briefFor.filter((x) => !left.includes(x)) : []) { // 关掉了简报的账号：只停它的
          briefRunner.stop(h);
          cancelFx((e) => e.id.startsWith('brief-fx-') && e.scope.split('|')[0] === h);
        }
        const cleared = gone.filter((k) => k.startsWith(Brief.KEY_PREFIX)).map((k) => k.split(':').pop());
        if (cleared.length) briefRunner.hold(briefEnv({}), cleared).catch(() => {}); // 清除后当天不自动补
      });
    }
  }

  /* ---------- X Creator OS · 云端同步（docs/ARCHITECTURE.md §7.15）：只在后台读写与请求 ---------- */

  function loadSyncModule() {
    if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
      try { return require('./core/xcos-sync.js'); } catch (e) { return null; }
    }
    if (typeof importScripts === 'function' && !(root.XP && root.XP.xcosSync)) {
      try {
        importScripts('core/store.js', 'core/xcos-upstream.js', 'core/radar-learn.js', 'core/xcos-sync-items.js', 'core/xcos-sync.js');
      } catch (e) { /* 缺失时云端同步不可用，其他功能照常 */ }
    }
    return (root.XP && root.XP.xcosSync) || null;
  }

  const Sync = loadSyncModule();
  /** 续写记录由后台按账号排队写入，同步写回时排在同一个队列里 */
  const syncLock = (keys, fn) => keys.filter((k) => k.startsWith('xcos:growth:')).reduceRight((run, k) => () => growthQueued(k, run), fn)();
  const sync = Sync && typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local && chrome.storage.onChanged
    ? Sync.createSync({ area: chrome.storage.local, lock: syncLock, hasPermission: (url) => hasHostPermission(url) })
    : null;

  if (sync) {
    const kick = () => { sync.kick().catch(() => {}); };
    chrome.storage.onChanged.addListener(sync.onChanged);
    if (chrome.runtime.onStartup) chrome.runtime.onStartup.addListener(kick);
    if (chrome.runtime.onInstalled) chrome.runtime.onInstalled.addListener(kick);
  }

  const CHATGPT_MESSAGE_TYPES = new Set(['xcos:chatgpt-signin', 'xcos:chatgpt-finish', 'xcos:chatgpt-signout', 'xcos:chatgpt-remember', 'xcos:chatgpt-cancel', 'xcos:chatgpt-ack-welcome']);

  /** 统一处理运行时消息；返回 true 表示异步回复 */
  function handleRuntimeMessage(msg, sender, sendResponse, deps) {
    const d = deps || {};
    if (!msg || !msg.type) return false;
    if (msg.type === 'xguru:byok-generate') {
      callOpenAiCompat(msg.payload)
        .then((text) => sendResponse({ ok: true, text }))
        .catch((err) => sendResponse({ ok: false, error: (err && err.message) || 'API 调用失败' }));
      return true;
    }
    if (PRO_MESSAGE_TYPES.has(msg.type)) {
      isProCloudAllowed(d.storageArea).then((allowed) => {
        if (!allowed) {
          sendResponse({ ok: false, status: 0, code: 'blocked_by_policy', error: PRO_BLOCKED_ERROR });
          return;
        }
        (d.handlePro || handleProMessage)(msg, sendResponse);
      });
      return true;
    }
    if (msg.type === 'xcos:ai-chat' || msg.type === 'xcos:ai-status' || msg.type === 'xcos:ai-abort') {
      const rt = d.runtime || (typeof chrome !== 'undefined' && chrome.runtime);
      if (!isTrustedXcosSender(sender, rt)) {
        sendResponse({ ok: false, code: 'untrusted_sender', error: '拒绝来自未知来源的请求' });
        return false;
      }
      if (msg.type === 'xcos:ai-abort') {
        const c = xcosControllers.get(String(msg.requestId || ''));
        if (c) c.abort();
        sendResponse({ ok: true, aborted: !!c });
        return false;
      }
      const job = msg.type === 'xcos:ai-chat' ? handleXcosAiChat(msg, d) : handleXcosAiStatus(d, isExtensionPageSender(sender, rt));
      job.then(sendResponse, (err) => sendResponse({ ok: false, code: 'error', error: (err && err.message) || 'AI 网关异常' }));
      return true;
    }
    if (msg.type === 'xcos:ai-models' || msg.type === 'xcos:ai-compat-reset') {
      const rt = d.runtime || (typeof chrome !== 'undefined' && chrome.runtime);
      if (!isExtensionPageSender(sender, rt)) {
        sendResponse({ ok: false, code: 'untrusted_sender', error: '只允许在扩展设置页操作' });
        return false;
      }
      const job = msg.type === 'xcos:ai-models' ? handleXcosAiModels(d) : handleXcosAiCompatReset(d);
      job.then(sendResponse, (err) => sendResponse({ ok: false, code: 'error', error: (err && err.message) || 'AI 网关异常' }));
      return true;
    }
    if (CHATGPT_MESSAGE_TYPES.has(msg.type)) {
      const rt = d.runtime || (typeof chrome !== 'undefined' && chrome.runtime);
      if (!isExtensionPageSender(sender, rt)) {
        sendResponse({ ok: false, code: 'untrusted_sender', error: '只允许在扩展设置页操作' });
        return false;
      }
      handleChatgptMessage(msg, d).then(sendResponse, (err) => sendResponse({ ok: false, code: 'error', error: (err && err.message) || 'ChatGPT 登录异常' }));
      return true;
    }
    if (msg.type === 'xcos:growth-op') {
      const rt = d.runtime || (typeof chrome !== 'undefined' && chrome.runtime);
      if (!isTrustedXcosSender(sender, rt)) {
        sendResponse({ ok: false, code: 'untrusted_sender', error: '拒绝来自未知来源的请求' });
        return false;
      }
      // 导入不核对帖子归属（恢复的关联可能早于本机同步），只接受扩展设置页
      if (msg.op && msg.op.type === 'merge' && !isExtensionPageSender(sender, rt)) {
        sendResponse({ ok: false, code: 'untrusted_sender', error: '导入只能在扩展设置页进行' });
        return false;
      }
      handleGrowthOp(msg, d).then(sendResponse, (err) => sendResponse({ ok: false, code: 'error', error: (err && err.message) || '续写记录保存失败' }));
      return true;
    }
    if (msg.type === 'xcos:opp-op' || msg.type === 'xcos:fx-read' || msg.type === 'xcos:fx-abort') {
      const rt = d.runtime || (typeof chrome !== 'undefined' && chrome.runtime);
      if (!isTrustedXcosSender(sender, rt)) {
        sendResponse({ ok: false, code: 'untrusted_sender', error: '拒绝来自未知来源的请求' });
        return false;
      }
      if (msg.type === 'xcos:fx-abort') {
        const id = String(msg.requestId || '');
        const handle = Opp ? Opp.hk(msg.handle) : '';
        // 指定编号时只取消那一次；切换账号时取消那个账号的全部请求
        if (!id && handle && briefRunner) briefRunner.stop(handle); // 切换账号：正在准备的简报也停下，下次再接着备
        const n = !id && !handle ? 0 : cancelFx((e) => (id ? e.id === id : e.scope.split('|')[0] === handle), d);
        sendResponse({ ok: true, cancelled: n });
        return false;
      }
      (msg.type === 'xcos:fx-read' ? handleFx(msg, d) : handleOppOp(msg, d)).then(sendResponse, () => sendResponse({ ok: false, code: 'error' }));
      return true;
    }
    if (msg.type === 'xcos:opp-inbox' || msg.type === 'xcos:opp-open' || msg.type === 'xcos:opp-take' || msg.type === 'xcos:opp-handoff' || msg.type === 'xcos:opp-forget') {
      const rt = d.runtime || (typeof chrome !== 'undefined' && chrome.runtime);
      // 交接材料、清空收件箱只接受扩展自己的页面；X 页面只能收帖子、打开工作台、取走给它的那一份
      const own = isExtensionPageSender(sender, rt);
      const allowed = msg.type === 'xcos:opp-handoff' || msg.type === 'xcos:opp-forget' ? own : isTrustedXcosSender(sender, rt);
      if (!allowed) {
        sendResponse({ ok: false, code: 'untrusted_sender', error: '拒绝来自未知来源的请求' });
        return false;
      }
      const jobs = { 'xcos:opp-inbox': () => handleInbox(msg, d), 'xcos:opp-open': () => openWorkbench(msg, sender, d), 'xcos:opp-take': () => handleTake(msg, sender, d), 'xcos:opp-handoff': () => handleHandoff(msg, sender, d), 'xcos:opp-forget': () => dropInbox('', d).then(() => ({ ok: true })) };
      jobs[msg.type]().then(sendResponse, () => sendResponse({ ok: false, code: 'error' }));
      return true;
    }
    if (msg.type === 'xcos:reply-open' || msg.type === 'xcos:reply-take' || msg.type === 'xcos:reply-progress') {
      const rt = d.runtime || (typeof chrome !== 'undefined' && chrome.runtime);
      if (!isTrustedXcosSender(sender, rt)) {
        sendResponse({ ok: false, code: 'untrusted_sender', error: '拒绝来自未知来源的请求' });
        return false;
      }
      const job = { 'xcos:reply-open': openReply, 'xcos:reply-take': takeReply, 'xcos:reply-progress': replyProgress }[msg.type];
      job(msg, sender, d).then(sendResponse, () => sendResponse({ ok: false, code: 'error' }));
      return true;
    }
    if (msg.type === 'xcos:brief-tick' || msg.type === 'xcos:brief-run' || msg.type === 'xcos:brief-op') {
      const rt = d.runtime || (typeof chrome !== 'undefined' && chrome.runtime);
      // X 页面只能提醒「到时间了没有」；手动准备、跳过与标记用过只接受扩展自己的页面
      if (!(msg.type === 'xcos:brief-tick' ? isTrustedXcosSender(sender, rt) : isExtensionPageSender(sender, rt))) {
        sendResponse({ ok: false, code: 'untrusted_sender', error: '拒绝来自未知来源的请求' });
        return false;
      }
      (msg.type === 'xcos:brief-op' ? handleBriefOp(msg, d) : handleBriefStep(msg, d)).then(sendResponse, () => sendResponse({ ok: false, code: 'error' }));
      return true;
    }
    if (msg.type === 'xcos:sync-kick' || msg.type === 'xcos:sync') {
      const rt = d.runtime || (typeof chrome !== 'undefined' && chrome.runtime);
      const engine = d.sync || sync;
      // X 页面只能叫一声「看看有没有新内容」；连接、断开、历史版本只接受扩展设置页
      const allowed = msg.type === 'xcos:sync-kick' ? isTrustedXcosSender(sender, rt) : isExtensionPageSender(sender, rt);
      if (!allowed || !engine) {
        sendResponse({ ok: false, code: allowed ? 'unavailable' : 'untrusted_sender', error: allowed ? '云端同步不可用' : '只允许在扩展设置页操作' });
        return false;
      }
      const job = msg.type === 'xcos:sync-kick' ? engine.kick().then(() => ({ ok: true })) : engine.handle(msg);
      job.then(sendResponse, (err) => sendResponse({ ok: false, code: 'error', error: (err && err.message) || '云端同步出错' }));
      return true;
    }
    if (msg.type === 'xcos:open-options') {
      const rt = d.runtime || (typeof chrome !== 'undefined' && chrome.runtime);
      // 直接打开设置页的某一栏（openOptionsPage 不能带位置）
      if (/^[a-z]+$/.test(msg.section || '') && typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.create) {
        chrome.tabs.create({ url: `${rt.getURL('src/options/options.html')}#${msg.section}` });
        sendResponse({ ok: true });
        return false;
      }
      if (rt && typeof rt.openOptionsPage === 'function') {
        Promise.resolve(rt.openOptionsPage()).then(
          () => sendResponse({ ok: true }),
          (err) => sendResponse({ ok: false, error: (err && err.message) || 'open_options_failed' })
        );
        return true;
      }
      sendResponse({ ok: false, error: 'open_options_unavailable' });
      return false;
    }
    return false;
  }

  if (typeof chrome !== 'undefined' && chrome.action && chrome.action.onClicked) {
    chrome.action.onClicked.addListener((tab) => {
      handleActionClick(tab, chrome.tabs);
    });
  }

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => handleRuntimeMessage(msg, sender, sendResponse));
  }


  const api = {
    X_HOME_URL,
    isXDomainUrl,
    handleActionClick,
    callOpenAiCompat,
    callXguruProApi,
    fetchPublicPacksPreview,
    PRO_MESSAGE_TYPES,
    PRO_BLOCKED_ERROR,
    readSafetyConfig,
    isProCloudAllowed,
    isTrustedXcosSender,
    isExtensionPageSender,
    handleXcosAiChat,
    handleXcosAiModels,
    handleXcosAiCompatReset,
    handleXcosAiStatus,
    handleRuntimeMessage,
    handleGrowthOp,
    handleOppOp,
    handleFx,
    ownIdentity,
    dropFx,
    CHATGPT_MESSAGE_TYPES,
    XCOS_CHATGPT_KEY,
    XCOS_CHATGPT_TOKENS,
    XCOS_CHATGPT_PENDING,
    XCOS_CHATGPT_SAVED,
    chatgptAccessToken,
    handleChatgptSignin,
    handleChatgptCallback,
    handleChatgptSignout,
    handleChatgptRemember,
    onChatgptTabUrl,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { background: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
