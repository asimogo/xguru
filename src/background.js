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

  const PRO_MESSAGE_TYPES = new Set([
    'xguru:pro-status',
    'xguru:pro-sync-push',
    'xguru:pro-sync-pull',
    'xguru:pro-generate',
    'xguru:pro-packs-list',
    'xguru:packs-preview',
  ]);

  const PRO_BLOCKED_ERROR = '已按 X Creator OS 安全策略关闭 XGuru Pro 云服务（可在扩展设置页「数据与隐私」中开启）';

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
    if (!Safety.isAiConfigured(cfg)) return { ok: false, code: 'ai_not_configured', error: '请先在设置页「AI 模型」填写 Base URL 与模型名' };
    const msgError = validateChatMessages(msg.messages);
    if (msgError) return { ok: false, code: 'bad_request', error: msgError };
    if (!(await hasHostPermission(cfg.ai.baseUrl, d.permissions))) {
      return { ok: false, code: 'host_permission_missing', error: '尚未授权访问该 API 域名：请在设置页「AI 模型」点击「保存并授权」' };
    }
    const budget = AiBrain.checkBudget((await area.get(XCOS_USAGE_KEY))[XCOS_USAGE_KEY], cfg.ai.dailyBudget, Date.now());
    if (!budget.ok) return { ok: false, code: 'budget_exhausted', error: `今日 AI 调用预算已用完（${budget.used}/${budget.limit}），可在设置页调整` };

    const keyRes = await area.get(XCOS_AI_KEY);
    const apiKey = String((keyRes && keyRes[XCOS_AI_KEY]) || '');
    const requestId = String(msg.requestId || '').slice(0, 80);
    const controller = new AbortController();
    if (requestId) xcosControllers.set(requestId, controller);
    xcosLimiter.setMax(cfg.ai.maxConcurrent);
    const compat = await loadAiCompat(area, cfg.ai.baseUrl, cfg.ai.model);
    try {
      const out = await xcosLimiter.run(() => AiBrain.runChatCompletion({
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
        jsonMode: cfg.ai.jsonMode && msg.json !== false,
        maxTokens: Number(msg.maxTokens) > 0 ? Math.min(4000, Number(msg.maxTokens)) : 0,
        timeoutMs: cfg.ai.timeoutMs,
        maxRetries: cfg.ai.maxRetries,
        signal: controller.signal,
        onAttempt: () => bumpXcosUsage(area, cfg.ai.dailyBudget, { calls: 1 }, true),
      }), controller.signal);
      const usage = await bumpXcosUsage(area, cfg.ai.dailyBudget, { promptTokens: out.promptTokens, completionTokens: out.completionTokens }, false);
      if (out.compat) await saveAiCompat(area, cfg.ai.baseUrl, cfg.ai.model, out.compat).catch(() => {});
      return {
        ok: true,
        text: out.text,
        model: out.model || cfg.ai.model,
        attempts: out.attempts,
        jsonMode: out.jsonMode,
        finishReason: out.finishReason,
        usage: { used: usage.calls, limit: cfg.ai.dailyBudget },
      };
    } catch (err) {
      const code = (err && err.code) || 'error';
      if (code !== 'aborted' && code !== 'budget_exhausted') {
        await bumpXcosUsage(area, cfg.ai.dailyBudget, { failures: 1 }, false).catch(() => {});
      }
      return {
        ok: false,
        code,
        status: (err && err.status) || 0,
        error: code === 'aborted' ? '已取消' : ((err && err.message) || 'AI 请求失败'),
      };
    } finally {
      if (requestId) xcosControllers.delete(requestId);
    }
  }

  async function handleXcosAiStatus(deps) {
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
      const job = msg.type === 'xcos:ai-chat' ? handleXcosAiChat(msg, d) : handleXcosAiStatus(d);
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
    if (msg.type === 'xcos:open-options') {
      const rt = d.runtime || (typeof chrome !== 'undefined' && chrome.runtime);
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
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { background: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
