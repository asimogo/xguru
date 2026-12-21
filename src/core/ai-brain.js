/*
 * 公共 AI 大脑（Shared AI Brain）：
 * 统一封装「免费 X Grok / XGuru Pro 云端 / 自定义 OpenAI 兼容 API」调度与错误归一化，
 * 供小精灵写稿、爆款拆解、公式解读、风格卡提炼与评论区巡检共同调用，支持注册扩展更多引擎。
 */
(function (root) {
  'use strict';

  const BUILTIN_PROVIDERS = [
    { id: 'x-grok', zh: 'X Grok', en: 'X Grok', kind: 'free' },
    { id: 'xguru-pro', zh: 'Pro 云端', en: 'Pro Cloud', kind: 'hosted' },
    { id: 'openai-compatible', zh: '自定义 API', en: 'Custom API', kind: 'byok' },
  ];

  const defaultRegistry = new Map();
  for (const meta of BUILTIN_PROVIDERS) {
    defaultRegistry.set(meta.id, Object.assign({}, meta));
  }

  function registerProvider(id, adapter) {
    const key = String(id || '').trim();
    if (!key) throw new Error('Provider id is required');
    const prev = defaultRegistry.get(key) || { id: key };
    const next = Object.assign({}, prev, adapter || {}, { id: key });
    defaultRegistry.set(key, next);
    return next;
  }

  function getProvider(id) {
    const key = String(id || '').trim();
    return defaultRegistry.get(key) || null;
  }

  function listProviders() {
    return [...defaultRegistry.values()].map((p) => Object.assign({}, p));
  }

  function resolveProviderId(settings, registry) {
    const raw = settings && typeof settings.aiProvider === 'string' ? settings.aiProvider.trim() : '';
    const map = registry || defaultRegistry;
    if (raw && map.has(raw)) return raw;
    if (raw === 'openai-compatible' || raw === 'xguru-pro' || raw === 'x-grok') return raw;
    return 'x-grok';
  }

  function isProviderReady(settings) {
    const id = resolveProviderId(settings);
    if (id === 'xguru-pro') return Boolean(settings && settings.proActive);
    if (id === 'openai-compatible') return Boolean(settings && settings.aiBaseUrl && String(settings.aiBaseUrl).trim());
    return true;
  }

  function createBrain(transport) {
    const t = transport || {};
    const L = typeof t.L === 'function' ? t.L : (zh, en) => (en || zh);
    const localRegistry = new Map();
    for (const [k, v] of defaultRegistry.entries()) localRegistry.set(k, Object.assign({}, v));

    function registerLocalProvider(id, adapter) {
      const key = String(id || '').trim();
      if (!key) throw new Error('Provider id is required');
      const prev = localRegistry.get(key) || { id: key };
      const next = Object.assign({}, prev, adapter || {}, { id: key });
      localRegistry.set(key, next);
      return next;
    }

    async function runXguruPro(prompt, settings) {
      if (typeof t.loadProToken !== 'function' || typeof t.sendRuntimeMessage !== 'function') {
        return { ok: false, provider: 'xguru-pro', error: L('当前环境不支持读取 Pro Token', 'Pro token storage unavailable') };
      }
      try {
        const token = await t.loadProToken();
        if (!token) {
          return {
            ok: false,
            provider: 'xguru-pro',
            code: 'missing_pro_token',
            error: L('未连接 XGuru Pro，请先在设置填 Token 或切回免费 X Grok', 'Connect Pro Token in Settings or switch to free X Grok'),
          };
        }
        const res = await t.sendRuntimeMessage({
          type: 'xguru:pro-generate',
          token,
          payload: { prompt },
        });
        if (!res || !res.ok) {
          const code = (res && res.error) || 'pro_request_failed';
          const msg = code === 'hosted_ai_not_configured'
            ? L('云端托管 AI 正在配置中，可先切回免费的 X Grok 或自定义 API', 'Hosted Pro AI is being provisioned; switch to free X Grok or Custom API meanwhile')
            : (code === 'daily_quota_exceeded'
              ? L('今日 Pro 云端额度已用完，可先切回免费 X Grok 或明日重置', 'Daily Pro AI quota reached — switch to free X Grok or try tomorrow')
              : (res && res.error) || L('Pro 云端请求失败，可先切回免费 X Grok', 'Pro AI request failed — try free X Grok'));
          return { ok: false, provider: 'xguru-pro', code, error: msg };
        }
        return { ok: true, provider: 'xguru-pro', text: String(res.text || '') };
      } catch (e) {
        return { ok: false, provider: 'xguru-pro', error: (e && e.message) || L('Pro 调用失败', 'Pro AI error') };
      }
    }

    async function runOpenAiCompat(prompt, settings) {
      if (typeof t.loadAiKey !== 'function' || typeof t.sendRuntimeMessage !== 'function') {
        return { ok: false, provider: 'openai-compatible', error: L('当前环境不支持自定义 API', 'Custom API storage unavailable') };
      }
      try {
        const apiKey = await t.loadAiKey();
        const s = settings || {};
        const res = await t.sendRuntimeMessage({
          type: 'xguru:byok-generate',
          payload: { baseUrl: s.aiBaseUrl || '', model: s.aiModel || '', apiKey, prompt },
        });
        if (!res || !res.ok) {
          return {
            ok: false,
            provider: 'openai-compatible',
            code: (res && res.code) || 'byok_failed',
            error: (res && res.error) || L('自定义 API 请求失败', 'Custom API request failed'),
          };
        }
        return { ok: true, provider: 'openai-compatible', text: String(res.text || '') };
      } catch (e) {
        return { ok: false, provider: 'openai-compatible', error: (e && e.message) || L('API 调用失败', 'API error') };
      }
    }

    async function runGrok(prompt, opts) {
      if (typeof t.callGrok !== 'function') {
        return { ok: false, provider: 'x-grok', error: L('当前页面无法访问 X Grok', 'X Grok client unavailable') };
      }
      try {
        const res = await t.callGrok(prompt, opts || {});
        if (!res || !res.ok) {
          return Object.assign({ provider: 'x-grok' }, res || { ok: false, error: L('Grok 调用失败', 'Grok request failed') });
        }
        return Object.assign({ provider: 'x-grok' }, res, { text: String(res.text || '') });
      } catch (e) {
        return { ok: false, provider: 'x-grok', error: (e && e.message) || L('Grok 调用失败', 'Grok request failed') };
      }
    }

    registerLocalProvider('x-grok', { generate: (prompt, _s, opts) => runGrok(prompt, opts) });
    registerLocalProvider('xguru-pro', { generate: (prompt, s, opts) => runXguruPro(prompt, s, opts) });
    registerLocalProvider('openai-compatible', { generate: (prompt, s, opts) => runOpenAiCompat(prompt, s, opts) });

    async function generate(prompt, opts) {
      const o = opts || {};
      const settings = o.settings || (typeof t.getSettings === 'function' ? t.getSettings() : {}) || {};
      const providerId = o.providerId && localRegistry.has(o.providerId)
        ? o.providerId
        : resolveProviderId(settings, localRegistry);
      const adapter = localRegistry.get(providerId) || localRegistry.get('x-grok');
      if (!adapter || typeof adapter.generate !== 'function') {
        return { ok: false, provider: providerId, error: L('未配置可用的 AI 引擎', 'No AI provider configured') };
      }
      const res = await adapter.generate(String(prompt || ''), settings, o);
      if (res && typeof res === 'object') {
        return Object.assign({ provider: providerId }, res);
      }
      return { ok: false, provider: providerId, error: L('AI 返回格式异常', 'Invalid AI response') };
    }

    return {
      generate,
      resolveProviderId: (s) => resolveProviderId(s, localRegistry),
      isProviderReady,
      listProviders: () => [...localRegistry.values()].map((p) => Object.assign({}, p)),
      registerProvider: registerLocalProvider,
    };
  }

  /* ---------- X Creator OS：OpenAI 兼容网关的通用工具（后台使用，纯函数可测试） ---------- */

  /** 从模型输出中取出第一个完整的 JSON 对象文本（兼容 ```json 代码块与前后多余文字） */
  function extractJsonText(text) {
    let s = String(text || '').trim();
    const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence && fence[1].includes('{')) s = fence[1];
    const start = s.indexOf('{');
    if (start < 0) return '';
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < s.length; i++) {
      const ch = s[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) return s.slice(start, i + 1);
      }
    }
    return '';
  }

  /** 简单并发闸门：同时最多 max 个任务，其余排队 */
  function createLimiter(max) {
    let limit = Math.max(1, Number(max) || 1);
    let active = 0;
    const queue = [];
    function pump() {
      while (active < limit && queue.length) {
        const job = queue.shift();
        if (job.signal && job.signal.aborted) {
          job.reject(Object.assign(new Error('aborted'), { code: 'aborted' }));
          continue;
        }
        active++;
        Promise.resolve()
          .then(job.fn)
          .then(job.resolve, job.reject)
          .finally(() => {
            active--;
            pump();
          });
      }
    }
    return {
      run(fn, signal) {
        return new Promise((resolve, reject) => {
          queue.push({ fn, resolve, reject, signal });
          pump();
        });
      },
      setMax(n) {
        limit = Math.max(1, Number(n) || 1);
        pump();
      },
      stats() {
        return { active, queued: queue.length, limit };
      },
    };
  }

  /** 可重试：网络错误（0）、超时、限流与服务端临时错误；4xx 参数 / 鉴权错误不重试 */
  function isRetryableStatus(status) {
    const n = Number(status) || 0;
    return n === 0 || n === 408 || n === 409 || n === 425 || n === 429 || n === 500 || n === 502 || n === 503 || n === 504;
  }

  /** 指数退避（上限 8 秒）；服务端给出 Retry-After 时取较大值，但不超过 20 秒 */
  function backoffMs(attempt, retryAfter, rand) {
    const r = typeof rand === 'function' ? rand() : Math.random();
    const base = Math.min(8000, 800 * Math.pow(2, Math.max(0, Number(attempt) || 0)));
    const jitter = Math.round(base * 0.25 * r);
    const ra = Number(retryAfter);
    const fromHeader = Number.isFinite(ra) && ra > 0 ? Math.min(20000, ra * 1000) : 0;
    return Math.max(base + jitter, fromHeader);
  }

  /** 本地日期键（YYYY-MM-DD），预算按用户本地时区每天重置 */
  function dayKey(now) {
    const d = new Date(Number(now) || Date.now());
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${mm}-${dd}`;
  }

  function normalizeUsage(usage, now) {
    const day = dayKey(now);
    const u = usage && typeof usage === 'object' && usage.day === day ? usage : null;
    return {
      day,
      calls: u ? Math.max(0, Number(u.calls) || 0) : 0,
      failures: u ? Math.max(0, Number(u.failures) || 0) : 0,
      promptTokens: u ? Math.max(0, Number(u.promptTokens) || 0) : 0,
      completionTokens: u ? Math.max(0, Number(u.completionTokens) || 0) : 0,
    };
  }

  /** 每日预算检查：budget 为当天允许的请求次数（含重试） */
  function checkBudget(usage, budget, now) {
    const u = normalizeUsage(usage, now);
    const limit = Math.max(0, Number(budget) || 0);
    return { ok: u.calls < limit, used: u.calls, remaining: Math.max(0, limit - u.calls), limit, day: u.day };
  }

  function recordUsage(usage, now, delta) {
    const u = normalizeUsage(usage, now);
    const d = delta || {};
    u.calls += Number(d.calls) || 0;
    u.failures += Number(d.failures) || 0;
    u.promptTokens += Number(d.promptTokens) || 0;
    u.completionTokens += Number(d.completionTokens) || 0;
    return u;
  }

  /**
   * 推理型模型的 max_completion_tokens 同时计入内部推理 token；
   * 使用该参数时额外预留推理额度，避免推理用尽额度后返回空内容。只是上限，实际按用量计费。
   */
  const REASONING_TOKEN_HEADROOM = 6000;

  function hostOf(baseUrl) {
    try {
      return new URL(String(baseUrl || '')).hostname.toLowerCase();
    } catch (e) {
      return '';
    }
  }

  /** 已知服务商的默认请求参数：OpenAI 官方接口统一用 max_completion_tokens（所有对话模型都支持，推理模型只接受它） */
  function defaultCompat(baseUrl) {
    return hostOf(baseUrl) === 'api.openai.com' ? { tokenParam: 'max_completion_tokens' } : {};
  }

  /** 规范化兼容参数：tokenParam、omitTemperature、noJsonMode、noHeadroom、maxOutput */
  function normalizeCompat(c) {
    const src = c && typeof c === 'object' ? c : {};
    const out = {};
    if (src.tokenParam === 'max_completion_tokens' || src.tokenParam === 'max_tokens') out.tokenParam = src.tokenParam;
    if (src.omitTemperature === true) out.omitTemperature = true;
    if (src.noJsonMode === true) out.noJsonMode = true;
    if (src.noHeadroom === true) out.noHeadroom = true;
    // 服务商允许的最大输出（从「输出上限过大」的报错中学到）；之后的请求不超过它
    if (Number.isInteger(src.maxOutput) && src.maxOutput >= 256 && src.maxOutput <= 1000000) out.maxOutput = src.maxOutput;
    return out;
  }

  /**
   * 从 HTTP 400 的错误体中识别「该模型不支持某个参数」，返回参数名（max_tokens / max_completion_tokens / temperature / response_format）；
   * 输出上限超过模型允许值时返回 'token_limit'；无法识别时返回空串。
   * 参数名优先取 OpenAI 风格错误中的 error.param，其次解析错误信息。
   */
  function unsupportedParamFrom(detail) {
    const text = String(detail || '');
    let param = '';
    let message = text;
    try {
      const j = JSON.parse(text);
      const e = j && typeof j === 'object' ? (j.error && typeof j.error === 'object' ? j.error : j) : null;
      if (e) {
        param = String(e.param || '').trim();
        message = String(e.message || text);
      }
    } catch (e) {
      /* 非 JSON 错误体，按文本解析 */
    }
    const known = ['max_tokens', 'max_completion_tokens', 'temperature', 'response_format', 'reasoning_effort'];
    const tokenNamed = /max_(completion_)?tokens/i.test(param + ' ' + message);
    if (tokenNamed && /too large|at most|maximum|exceed|less than or equal|range/i.test(message)) return 'token_limit';
    if (/maximum context length|context length exceeded|context window/i.test(message)) return 'token_limit';
    const unsupported = /unsupported|not supported|does not support|only the default|unrecognized|unknown (?:parameter|field|argument)|not allowed|use ['"`]?max_completion_tokens/i.test(message);
    if (known.includes(param) && (unsupported || param === 'response_format')) return param;
    const m = message.match(/(?:unsupported (?:parameter|value)|unrecognized request argument supplied|unknown (?:parameter|field|argument)|invalid parameter)\s*:?\s*['"`]?([a-z_]+)/i)
      || message.match(/['"`]([a-z_]+)['"`]\s+(?:is not supported|does not support|is not allowed|is unsupported)/i);
    const named = m ? m[1].toLowerCase() : '';
    if (known.includes(named)) return named;
    if (/response_format|json_object|json mode/i.test(message)) return 'response_format';
    return '';
  }

  /**
   * 「输出上限过大」报错里的允许值：OpenAI「at most 16384」、DeepSeek / 通义「range of max_tokens is [1, 8192]」、
   * 「less than or equal to 8192」「<= 8192」；上下文长度超出时按「上下文长度 − 输入 token − 余量」估算。认不出时返回 0。
   */
  function allowedOutputFrom(detail) {
    let text = String(detail || '');
    try {
      const j = JSON.parse(text);
      const e = j && typeof j === 'object' ? (j.error && typeof j.error === 'object' ? j.error : j) : null;
      if (e && e.message) text = String(e.message);
    } catch (e) {
      /* 非 JSON 错误体，按文本解析 */
    }
    const ctx = text.match(/maximum context length is\s*(\d+)/i);
    const input = text.match(/\(\s*(\d+)\s+in the messages/i) || text.match(/(\d+)\s+tokens? (?:in|from) (?:the )?(?:messages|prompt|input)/i);
    if (ctx && input) {
      const n = Number(ctx[1]) - Number(input[1]) - 64;
      return n >= 256 ? n : 0;
    }
    const m = text.match(/at most\s*(\d+)/i)
      || text.match(/\[\s*\d+\s*,\s*(\d+)\s*\]/)
      || text.match(/less than or equal to\s*(\d+)/i)
      || text.match(/<=\s*(\d+)/)
      || text.match(/maximum[^0-9]{0,40}(\d{3,7})/i);
    const n = m ? Number(m[1]) : 0;
    return n >= 256 ? n : 0;
  }

  function buildChatBody(opts) {
    const o = opts || {};
    const body = {
      model: String(o.model || ''),
      messages: Array.isArray(o.messages) ? o.messages.map((m) => ({ role: m.role, content: String(m.content || '') })) : [],
    };
    if (!o.omitTemperature) body.temperature = Number.isFinite(Number(o.temperature)) ? Number(o.temperature) : 0.2;
    if (o.jsonMode) body.response_format = { type: 'json_object' };
    if (o.reasoningEffort) body.reasoning_effort = String(o.reasoningEffort);
    if (Number(o.maxTokens) > 0) {
      const n = Math.floor(Number(o.maxTokens));
      const headroom = Number.isFinite(Number(o.reasoningHeadroom)) && o.reasoningHeadroom !== null && o.reasoningHeadroom !== ''
        ? Math.max(0, Math.floor(Number(o.reasoningHeadroom)))
        : REASONING_TOKEN_HEADROOM;
      const cap = Number.isInteger(o.maxOutput) && o.maxOutput > 0 ? o.maxOutput : Infinity;
      if (o.tokenParam === 'max_completion_tokens') body.max_completion_tokens = Math.min(o.noHeadroom ? n : n + headroom, cap);
      else body.max_tokens = Math.min(n, cap);
    }
    return body;
  }

  function parseChatResponse(data) {
    const choice = data && Array.isArray(data.choices) ? data.choices[0] : null;
    const content = choice && choice.message ? choice.message.content : null;
    const text = typeof content === 'string'
      ? content
      : (Array.isArray(content) ? content.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('') : '');
    const usage = data && data.usage ? data.usage : {};
    return {
      text: String(text || ''),
      finishReason: choice ? choice.finish_reason || null : null,
      promptTokens: Number(usage.prompt_tokens) || 0,
      completionTokens: Number(usage.completion_tokens) || 0,
      model: data && data.model ? String(data.model) : '',
    };
  }

  function sleepMs(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) {
        reject(Object.assign(new Error('aborted'), { code: 'aborted' }));
        return;
      }
      const t = setTimeout(resolve, ms);
      if (signal) {
        signal.addEventListener('abort', () => {
          clearTimeout(t);
          reject(Object.assign(new Error('aborted'), { code: 'aborted' }));
        }, { once: true });
      }
    });
  }

  /**
   * 调用 OpenAI 兼容的 /chat/completions。
   * 处理：单次超时、外部取消、可重试错误的有限重试；模型不支持某个参数（max_tokens、temperature、response_format）
   * 或输出上限过大时，各调整一次后重发，调整结果在返回值 compat 中，供调用方记住。
   * onAttempt(info) 在每次真正发出请求前调用（用于计入预算）。错误对象带 code / status，不含 Key。
   * totalTimeoutMs（可选）：包括重试在内的总时限；剩余不到 15 秒时不再重试（长输出用，见 background.js）。
   * 服务商报「输出上限过大」时：先去掉推理余量，再按报错里的允许值（认不出时依次 8192、4096）调低，最多两次，记在 compat.maxOutput。
   */
  async function runChatCompletion(opts) {
    const o = opts || {};
    const fetchImpl = o.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchImpl) throw Object.assign(new Error('fetch 不可用'), { code: 'no_fetch' });
    const baseUrl = String(o.baseUrl || '').replace(/\/+$/, '');
    const url = `${baseUrl}/chat/completions`;
    const maxRetries = Math.max(0, Math.min(2, Number(o.maxRetries) || 0));
    const timeoutMs = Math.max(1000, Number(o.timeoutMs) || 30000);
    const sleep = o.sleep || sleepMs;
    // 兼容参数：已知服务商默认值 ← 之前学到的结果；遇到「参数不支持」的 400 时各调整一次并重发
    const compat = Object.assign(defaultCompat(baseUrl), normalizeCompat(o.compat));
    // 用户在设置页手动指定的参数优先，且不会被自动调整；其余按「自动」处理
    const tokenFixed = o.tokenParamMode === 'max_completion_tokens' || o.tokenParamMode === 'max_tokens';
    const tempFixed = o.temperatureMode === 'omit';
    if (tokenFixed) compat.tokenParam = o.tokenParamMode;
    if (tempFixed) compat.omitTemperature = true;
    let jsonMode = !!o.jsonMode && !compat.noJsonMode;
    let jsonFallbackUsed = false;
    const adjusted = new Set();
    let capTries = 0;
    let attempt = 0;
    let lastErr = null;
    const startedAt = Date.now();
    const totalMs = Number(o.totalTimeoutMs) > 0 ? Number(o.totalTimeoutMs) : 0;

    while (attempt <= maxRetries) {
      if (o.signal && o.signal.aborted) throw Object.assign(new Error('已取消'), { code: 'aborted' });
      let attemptMs = timeoutMs;
      if (totalMs) {
        const left = totalMs - (Date.now() - startedAt);
        if (lastErr && left < 15000) throw lastErr;
        attemptMs = Math.max(1000, Math.min(timeoutMs, left));
      }
      const body = buildChatBody(Object.assign({}, o, {
        jsonMode,
        tokenParam: compat.tokenParam,
        omitTemperature: !!compat.omitTemperature,
        noHeadroom: !!compat.noHeadroom,
        maxOutput: compat.maxOutput,
        reasoningHeadroom: o.reasoningHeadroom,
        reasoningEffort: o.reasoningEffort,
      }));
      const sentTokens = Number(body.max_tokens || body.max_completion_tokens) || 0;
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, attemptMs);
      const onAbort = () => controller.abort();
      if (o.signal) o.signal.addEventListener('abort', onAbort, { once: true });
      if (typeof o.onAttempt === 'function') await o.onAttempt({ attempt, jsonMode });
      let res;
      try {
        const headers = { 'content-type': 'application/json' };
        if (o.apiKey) headers.authorization = `Bearer ${o.apiKey}`;
        res = await fetchImpl(url, {
          method: 'POST',
          headers,
          signal: controller.signal,
          body: JSON.stringify(body),
        });
      } catch (e) {
        clearTimeout(timer);
        if (o.signal) o.signal.removeEventListener('abort', onAbort);
        if (o.signal && o.signal.aborted) throw Object.assign(new Error('已取消'), { code: 'aborted' });
        lastErr = timedOut
          ? Object.assign(new Error(`请求超时（${Math.round(attemptMs / 1000)} 秒）`), { code: 'timeout', status: 0 })
          : Object.assign(new Error('网络请求失败'), { code: 'network', status: 0 });
        if (attempt < maxRetries) {
          await sleep(backoffMs(attempt, 0), o.signal);
          attempt++;
          continue;
        }
        throw lastErr;
      }
      clearTimeout(timer);
      if (o.signal) o.signal.removeEventListener('abort', onAbort);

      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        const status = Number(res.status) || 0;
        if (status === 400) {
          const p = unsupportedParamFrom(detail);
          if (p === 'reasoning_effort' && o.reasoningEffort) {
            throw Object.assign(new Error(`该模型不接受推理强度「${o.reasoningEffort}」：请在设置页「AI 模型 → 高级请求参数」改为其他取值或「模型默认」${detail ? `（${detail.replace(/\s+/g, ' ').slice(0, 120)}）` : ''}`), { code: 'unsupported_reasoning_effort', status });
          }
          if (p === 'max_tokens' && !tokenFixed && !adjusted.has('tokens') && Number(o.maxTokens) > 0) {
            adjusted.add('tokens');
            compat.tokenParam = 'max_completion_tokens';
            continue;
          }
          if (p === 'max_completion_tokens' && !tokenFixed && !adjusted.has('tokens') && Number(o.maxTokens) > 0) {
            adjusted.add('tokens');
            compat.tokenParam = 'max_tokens';
            continue;
          }
          if (p === 'token_limit' && compat.tokenParam === 'max_completion_tokens' && !compat.noHeadroom) {
            compat.noHeadroom = true;
            continue;
          }
          if (p === 'token_limit' && sentTokens > 0 && capTries < 2) {
            const allowed = allowedOutputFrom(detail);
            const next = allowed && allowed < sentTokens ? allowed : (sentTokens > 8192 ? 8192 : (sentTokens > 4096 ? 4096 : 0));
            if (next) {
              capTries++;
              compat.maxOutput = next;
              continue;
            }
          }
          if (p === 'temperature' && !compat.omitTemperature) {
            compat.omitTemperature = true;
            continue;
          }
          if (jsonMode && !jsonFallbackUsed && (p === 'response_format' || /response_format|json_object|json mode/i.test(detail))) {
            jsonMode = false;
            jsonFallbackUsed = true;
            compat.noJsonMode = true;
            continue;
          }
        }
        let code = 'http_error';
        if (status === 401 || status === 403) code = 'auth';
        else if (status === 404) code = 'not_found';
        else if (status === 429) code = 'rate_limited';
        else if (status >= 500) code = 'server_error';
        lastErr = Object.assign(new Error(`API 请求失败（HTTP ${status}）${detail ? `：${detail.replace(/\s+/g, ' ').slice(0, 160)}` : ''}`), { code, status });
        if (isRetryableStatus(status) && attempt < maxRetries) {
          const ra = res.headers && typeof res.headers.get === 'function' ? res.headers.get('retry-after') : null;
          await sleep(backoffMs(attempt, ra), o.signal);
          attempt++;
          continue;
        }
        throw lastErr;
      }

      let data;
      try {
        data = await res.json();
      } catch (e) {
        throw Object.assign(new Error('API 返回的不是 JSON'), { code: 'bad_response', status: res.status });
      }
      const parsed = parseChatResponse(data);
      if (!parsed.text) {
        if (parsed.finishReason === 'length') {
          throw Object.assign(new Error('模型输出被截断（finish_reason=length）：推理型模型可能把输出额度用在了内部推理上，可换用非推理型模型后重试'), { code: 'truncated', status: res.status });
        }
        throw Object.assign(new Error('API 返回内容为空'), { code: 'empty', status: res.status });
      }
      // 只返回「自动」部分的调整，供调用方记住；手动指定的参数不写入记忆
      const learned = normalizeCompat(compat);
      if (tokenFixed) delete learned.tokenParam;
      if (tempFixed) delete learned.omitTemperature;
      return Object.assign(parsed, { attempts: attempt + 1, jsonMode, compat: learned });
    }
    throw lastErr || Object.assign(new Error('API 请求失败'), { code: 'unknown' });
  }

  const api = {
    BUILTIN_PROVIDERS,
    registerProvider,
    getProvider,
    listProviders,
    resolveProviderId,
    isProviderReady,
    createBrain,
    extractJsonText,
    createLimiter,
    defaultCompat,
    normalizeCompat,
    unsupportedParamFrom,
    allowedOutputFrom,
    REASONING_TOKEN_HEADROOM,
    isRetryableStatus,
    backoffMs,
    dayKey,
    normalizeUsage,
    checkBudget,
    recordUsage,
    buildChatBody,
    parseChatResponse,
    runChatCompletion,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { aiBrain: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
