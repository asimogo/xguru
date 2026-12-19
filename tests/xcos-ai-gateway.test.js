'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const AB = require('../src/core/ai-brain.js');
const Bg = require('../src/background.js');

function fakeArea(initial) {
  const data = Object.assign({}, initial || {});
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  return {
    data,
    async get(keys) {
      if (keys === null || keys === undefined) return clone(data);
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) if (k in data) out[k] = clone(data[k]);
      return out;
    },
    async set(obj) { for (const k of Object.keys(obj)) data[k] = clone(obj[k]); },
    async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
  };
}

function res(status, body, headers) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => (headers || {})[String(k).toLowerCase()] || null },
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

const OK_BODY = { model: 'test-model', choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 3 } };
const noSleep = () => Promise.resolve();

test('extractJsonText：代码块、前后文字、字符串中的花括号', () => {
  assert.equal(AB.extractJsonText('```json\n{"a":1}\n```'), '{"a":1}');
  assert.equal(AB.extractJsonText('结果：{"a":"含有 } 的字符串","b":{"c":2}} 结束'), '{"a":"含有 } 的字符串","b":{"c":2}}');
  assert.equal(AB.extractJsonText('没有 JSON'), '');
  assert.equal(AB.extractJsonText('{"a":'), '');
});

test('并发闸门：同时运行的任务不超过上限', async () => {
  const limiter = AB.createLimiter(2);
  let active = 0;
  let peak = 0;
  const job = () => limiter.run(async () => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 5));
    active--;
    return 1;
  });
  const out = await Promise.all([job(), job(), job(), job(), job()]);
  assert.equal(out.length, 5);
  assert.equal(peak, 2);
  const ctrl = new AbortController();
  ctrl.abort();
  const blocker = AB.createLimiter(1);
  await assert.rejects(blocker.run(() => 1, ctrl.signal), (e) => e.code === 'aborted');
});

test('重试判定、退避上限与每日预算', () => {
  for (const s of [0, 408, 429, 500, 502, 503, 504]) assert.equal(AB.isRetryableStatus(s), true, String(s));
  for (const s of [400, 401, 403, 404, 422]) assert.equal(AB.isRetryableStatus(s), false, String(s));
  assert.equal(AB.backoffMs(0, null, () => 0), 800);
  assert.equal(AB.backoffMs(10, null, () => 0), 8000);
  assert.equal(AB.backoffMs(0, '120', () => 0), 20000, 'Retry-After 不超过 20 秒');
  const day1 = new Date(2026, 11, 19, 10).getTime();
  const day2 = new Date(2026, 11, 20, 0, 5).getTime();
  let u = AB.recordUsage(null, day1, { calls: 2, promptTokens: 10 });
  assert.equal(AB.checkBudget(u, 3, day1).remaining, 1);
  u = AB.recordUsage(u, day1, { calls: 1 });
  assert.equal(AB.checkBudget(u, 3, day1).ok, false);
  assert.equal(AB.checkBudget(u, 3, day2).ok, true, '按本地日期每天重置');
  assert.equal(AB.dayKey(day1), '2026-12-19');
});

test('runChatCompletion：可重试错误有限重试；鉴权错误不重试；请求体含 JSON 模式', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return calls.length === 1 ? res(503, 'busy') : res(200, OK_BODY);
  };
  const out = await AB.runChatCompletion({ fetchImpl, sleep: noSleep, baseUrl: 'https://api.example.com/v1/', apiKey: 'k', model: 'm', messages: [{ role: 'user', content: 'hi' }], jsonMode: true, maxRetries: 1 });
  assert.equal(out.text, '{"ok":true}');
  assert.equal(out.attempts, 2);
  assert.equal(calls[0].url, 'https://api.example.com/v1/chat/completions');
  assert.equal(JSON.parse(calls[0].init.body).response_format.type, 'json_object');
  assert.equal(calls[0].init.headers.authorization, 'Bearer k');

  let n = 0;
  await assert.rejects(
    AB.runChatCompletion({ fetchImpl: async () => { n++; return res(401, 'bad key'); }, sleep: noSleep, baseUrl: 'https://a.example', model: 'm', messages: [], maxRetries: 2 }),
    (e) => e.code === 'auth' && e.status === 401
  );
  assert.equal(n, 1);

  let m = 0;
  await assert.rejects(
    AB.runChatCompletion({ fetchImpl: async () => { m++; return res(429, 'slow down', { 'retry-after': '1' }); }, sleep: noSleep, baseUrl: 'https://a.example', model: 'm', messages: [], maxRetries: 2 }),
    (e) => e.code === 'rate_limited'
  );
  assert.equal(m, 3, '最多重试 maxRetries 次');
});

test('runChatCompletion：服务商不支持 JSON 模式时去掉 response_format 再试一次', async () => {
  const bodies = [];
  const fetchImpl = async (url, init) => {
    bodies.push(JSON.parse(init.body));
    return bodies.length === 1 ? res(400, '{"error":"response_format is not supported"}') : res(200, OK_BODY);
  };
  const out = await AB.runChatCompletion({ fetchImpl, sleep: noSleep, baseUrl: 'https://a.example', model: 'm', messages: [], jsonMode: true, maxRetries: 0 });
  assert.equal(out.jsonMode, false);
  assert.ok(bodies[0].response_format);
  assert.equal(bodies[1].response_format, undefined);
});

test('runChatCompletion：超时与取消', async () => {
  const hang = (url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });
  await assert.rejects(
    AB.runChatCompletion({ fetchImpl: hang, sleep: noSleep, baseUrl: 'https://a.example', model: 'm', messages: [], timeoutMs: 1000, maxRetries: 0 }),
    (e) => e.code === 'timeout'
  );
  const ctrl = new AbortController();
  const p = AB.runChatCompletion({ fetchImpl: hang, sleep: noSleep, baseUrl: 'https://a.example', model: 'm', messages: [], timeoutMs: 60000, maxRetries: 2, signal: ctrl.signal });
  setTimeout(() => ctrl.abort(), 5);
  await assert.rejects(p, (e) => e.code === 'aborted');
});

/* ---------- 后台网关 ---------- */

const RUNTIME = { id: 'ext-test' };
const X_SENDER = { id: 'ext-test', url: 'https://x.com/home', tab: { url: 'https://x.com/home' } };
const MESSAGES = [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }];

function readyConfig(over) {
  return {
    'xcos:config': {
      enabled: true,
      safety: {},
      ai: Object.assign({ enabled: true, baseUrl: 'https://api.example.com/v1', model: 'test-model', dailyBudget: 5, maxRetries: 0, timeoutMs: 5000 }, over || {}),
    },
    'xcos:aiKey': 'sk-test-secret',
  };
}

function call(msg, sender, deps) {
  return new Promise((resolve) => {
    const async = Bg.handleRuntimeMessage(msg, sender, resolve, deps);
    assert.equal(typeof async, 'boolean');
  });
}

const granted = { contains: async () => true };

test('网关：拒绝来自非 x.com 页面或其他扩展的请求', async () => {
  const deps = { storageArea: fakeArea(readyConfig()), runtime: RUNTIME, permissions: granted, fetchImpl: async () => res(200, OK_BODY) };
  const r1 = await call({ type: 'xcos:ai-chat', messages: MESSAGES }, { id: 'other-ext', url: 'https://x.com/home' }, deps);
  assert.equal(r1.code, 'untrusted_sender');
  const r2 = await call({ type: 'xcos:ai-chat', messages: MESSAGES }, { id: 'ext-test', url: 'https://evil.example/' }, deps);
  assert.equal(r2.code, 'untrusted_sender');
  const r3 = await call({ type: 'xcos:ai-status' }, undefined, deps);
  assert.equal(r3.code, 'untrusted_sender');
  assert.equal(Bg.isTrustedXcosSender({ id: 'ext-test', url: 'chrome-extension://ext-test/src/options/options.html' }, RUNTIME), true);
});

test('网关：总开关、AI 开关、未配置、未授权域名、预算用尽时都不发请求', async () => {
  let fetched = 0;
  const fetchImpl = async () => { fetched++; return res(200, OK_BODY); };
  const cases = [
    [Object.assign(readyConfig(), { 'xcos:config': Object.assign(readyConfig()['xcos:config'], { enabled: false }) }), granted, 'xcos_disabled'],
    [readyConfig({ enabled: false }), granted, 'ai_disabled'],
    [readyConfig({ model: '' }), granted, 'ai_not_configured'],
    [readyConfig(), { contains: async () => false }, 'host_permission_missing'],
    [Object.assign(readyConfig(), { 'xcos:usage': { day: AB.dayKey(Date.now()), calls: 5 } }), granted, 'budget_exhausted'],
  ];
  for (const [store, permissions, code] of cases) {
    const r = await call({ type: 'xcos:ai-chat', messages: MESSAGES }, X_SENDER, { storageArea: fakeArea(store), runtime: RUNTIME, permissions, fetchImpl });
    assert.equal(r.code, code);
  }
  const bad = await call({ type: 'xcos:ai-chat', messages: [{ role: 'assistant', content: 'x' }] }, X_SENDER, { storageArea: fakeArea(readyConfig()), runtime: RUNTIME, permissions: granted, fetchImpl });
  assert.equal(bad.code, 'bad_request');
  assert.equal(fetched, 0);
});

test('网关：Key 只在后台读取并放进请求头，响应与用量记录里都没有 Key', async () => {
  const area = fakeArea(readyConfig());
  let seenAuth = '';
  const fetchImpl = async (url, init) => { seenAuth = init.headers.authorization; return res(200, OK_BODY); };
  const r = await call({ type: 'xcos:ai-chat', requestId: 'r1', messages: MESSAGES }, X_SENDER, { storageArea: area, runtime: RUNTIME, permissions: granted, fetchImpl, sleep: noSleep });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.text, '{"ok":true}');
  assert.equal(seenAuth, 'Bearer sk-test-secret');
  assert.ok(!JSON.stringify(r).includes('sk-test-secret'));
  assert.equal(area.data['xcos:usage'].calls, 1);
  assert.equal(area.data['xcos:usage'].promptTokens, 12);
  assert.ok(!JSON.stringify(area.data['xcos:usage']).includes('sk-'));

  const st = await call({ type: 'xcos:ai-status' }, X_SENDER, { storageArea: area, runtime: RUNTIME, permissions: granted });
  assert.equal(st.ok, true);
  assert.equal(st.hasKey, true);
  assert.equal(st.permissionGranted, true);
  assert.equal(st.usage.used, 1);
  assert.equal(st.baseOrigin, 'https://api.example.com');
  assert.ok(!JSON.stringify(st).includes('sk-test-secret'), '状态接口只回报是否有 Key');
});

test('网关：失败计入当天失败次数；重试也计入预算', async () => {
  const area = fakeArea(readyConfig({ maxRetries: 1 }));
  const r = await call({ type: 'xcos:ai-chat', messages: MESSAGES }, X_SENDER, { storageArea: area, runtime: RUNTIME, permissions: granted, fetchImpl: async () => res(503, 'busy'), sleep: noSleep });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'server_error');
  assert.equal(area.data['xcos:usage'].calls, 2);
  assert.equal(area.data['xcos:usage'].failures, 1);
});

test('网关：可按 requestId 取消进行中的请求', async () => {
  const area = fakeArea(readyConfig());
  const hang = (url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new Error('aborted')));
  });
  const p = call({ type: 'xcos:ai-chat', requestId: 'cancel-me', messages: MESSAGES }, X_SENDER, { storageArea: area, runtime: RUNTIME, permissions: granted, fetchImpl: hang, sleep: noSleep });
  await new Promise((r) => setTimeout(r, 20));
  const ab = await call({ type: 'xcos:ai-abort', requestId: 'cancel-me' }, X_SENDER, { runtime: RUNTIME });
  assert.equal(ab.aborted, true);
  const r = await p;
  assert.equal(r.code, 'aborted');
});

/* ---------- OpenAI 兼容：推理型模型不接受的参数 ---------- */

// 与 OpenAI 实际返回的错误结构一致
const ERR_MAX_TOKENS = { error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.", type: 'invalid_request_error', param: 'max_tokens', code: 'unsupported_parameter' } };
const ERR_TEMPERATURE = { error: { message: "Unsupported value: 'temperature' does not support 0.2 with this model. Only the default (1) value is supported.", type: 'invalid_request_error', param: 'temperature', code: 'unsupported_value' } };

/** 模拟推理型模型：拒绝 max_tokens 与非默认 temperature；记录每次请求体 */
function reasoningServer() {
  const bodies = [];
  const fetchImpl = async (url, init) => {
    const b = JSON.parse(init.body);
    bodies.push(b);
    if ('max_tokens' in b) return res(400, ERR_MAX_TOKENS);
    if ('temperature' in b && b.temperature !== 1) return res(400, ERR_TEMPERATURE);
    return res(200, OK_BODY);
  };
  return { bodies, fetchImpl };
}

test('OpenAI 官方接口默认用 max_completion_tokens，并为推理预留额度', async () => {
  const bodies = [];
  const out = await AB.runChatCompletion({
    fetchImpl: async (url, init) => { bodies.push(JSON.parse(init.body)); return res(200, OK_BODY); },
    sleep: noSleep, baseUrl: 'https://api.openai.com/v1', model: 'plain-model', messages: MESSAGES, maxTokens: 1800, temperature: 0.2, jsonMode: true,
  });
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].max_completion_tokens, 1800 + AB.REASONING_TOKEN_HEADROOM);
  assert.ok(!('max_tokens' in bodies[0]));
  assert.equal(bodies[0].temperature, 0.2, '非推理模型仍发送用户设置的温度');
  assert.deepEqual(bodies[0].response_format, { type: 'json_object' });
  assert.deepEqual(out.compat, { tokenParam: 'max_completion_tokens' });
  // 其他服务商保持 max_tokens
  const other = [];
  await AB.runChatCompletion({ fetchImpl: async (u, i) => { other.push(JSON.parse(i.body)); return res(200, OK_BODY); }, sleep: noSleep, baseUrl: 'https://api.deepseek.com/v1', model: 'm', messages: MESSAGES, maxTokens: 1800 });
  assert.equal(other[0].max_tokens, 1800);
  assert.ok(!('max_completion_tokens' in other[0]));
});

test('推理型模型：自动改用 max_completion_tokens、省略温度，结果可记住；不占用失败重试次数', async () => {
  const srv = reasoningServer();
  let attempts = 0;
  const out = await AB.runChatCompletion({
    fetchImpl: srv.fetchImpl, sleep: noSleep, baseUrl: 'https://proxy.example/v1', model: 'o-reasoner', messages: MESSAGES,
    maxTokens: 1800, temperature: 0.2, jsonMode: true, maxRetries: 0, onAttempt: () => { attempts++; },
  });
  assert.equal(out.text, '{"ok":true}');
  assert.equal(srv.bodies.length, 3, '先后调整 max_tokens 与 temperature');
  assert.equal(attempts, 3, '每次真实请求都计入预算');
  const last = srv.bodies[2];
  assert.equal(last.max_completion_tokens, 1800 + AB.REASONING_TOKEN_HEADROOM);
  assert.ok(!('temperature' in last));
  assert.deepEqual(last.response_format, { type: 'json_object' }, 'JSON 模式保留');
  assert.deepEqual(out.compat, { tokenParam: 'max_completion_tokens', omitTemperature: true });

  // 带上记住的结果：一次成功
  const srv2 = reasoningServer();
  await AB.runChatCompletion({ fetchImpl: srv2.fetchImpl, sleep: noSleep, baseUrl: 'https://proxy.example/v1', model: 'o-reasoner', messages: MESSAGES, maxTokens: 1800, temperature: 0.2, compat: out.compat });
  assert.equal(srv2.bodies.length, 1);
});

test('参数调整各只做一次：同一错误反复出现时停止并报告', async () => {
  let n = 0;
  await assert.rejects(
    AB.runChatCompletion({ fetchImpl: async () => { n++; return res(400, ERR_TEMPERATURE); }, sleep: noSleep, baseUrl: 'https://a.example', model: 'm', messages: MESSAGES, temperature: 0.2, maxRetries: 2 }),
    (e) => e.code === 'http_error' && /temperature/.test(e.message),
  );
  assert.equal(n, 2);
});

test('输出上限超过模型允许值：去掉推理预留额度后重发', async () => {
  const bodies = [];
  const fetchImpl = async (url, init) => {
    const b = JSON.parse(init.body);
    bodies.push(b);
    if (b.max_completion_tokens > 4096) {
      return res(400, { error: { message: `max_tokens is too large: ${b.max_completion_tokens}. This model supports at most 4096 completion tokens, whereas you provided ${b.max_completion_tokens}.`, type: 'invalid_request_error', param: 'max_tokens', code: null } });
    }
    return res(200, OK_BODY);
  };
  const out = await AB.runChatCompletion({ fetchImpl, sleep: noSleep, baseUrl: 'https://api.openai.com/v1', model: 'old-model', messages: MESSAGES, maxTokens: 1800 });
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].max_completion_tokens, 1800);
  assert.deepEqual(out.compat, { tokenParam: 'max_completion_tokens', noHeadroom: true });
});

test('推理用尽输出额度（finish_reason=length 且无内容）时给出明确原因', async () => {
  const body = { model: 'o-reasoner', choices: [{ message: { content: '' }, finish_reason: 'length' }], usage: { prompt_tokens: 900, completion_tokens: 7800 } };
  await assert.rejects(
    AB.runChatCompletion({ fetchImpl: async () => res(200, body), sleep: noSleep, baseUrl: 'https://api.openai.com/v1', model: 'o-reasoner', messages: MESSAGES, maxTokens: 1800 }),
    (e) => e.code === 'truncated' && /推理/.test(e.message),
  );
});

test('网关：按 API 源 + 模型记住参数调整，下次直接成功；记录里没有 Key', async () => {
  const area = fakeArea(readyConfig({ baseUrl: 'https://api.openai.com/v1', model: 'o-reasoner' }));
  const srv = reasoningServer();
  const deps = { storageArea: area, runtime: RUNTIME, permissions: granted, fetchImpl: srv.fetchImpl, sleep: noSleep };
  const r1 = await call({ type: 'xcos:ai-chat', requestId: 'c1', messages: MESSAGES, maxTokens: 1800 }, X_SENDER, deps);
  assert.equal(r1.ok, true, r1.error);
  assert.equal(srv.bodies.length, 2, 'OpenAI 默认已用 max_completion_tokens，只需再省略温度');
  const saved = area.data['xcos:aiCompat'];
  assert.deepEqual(Object.keys(saved), ['https://api.openai.com|o-reasoner']);
  assert.equal(saved['https://api.openai.com|o-reasoner'].omitTemperature, true);
  assert.ok(!JSON.stringify(saved).includes('sk-test-secret'));
  const r2 = await call({ type: 'xcos:ai-chat', requestId: 'c2', messages: MESSAGES, maxTokens: 1800 }, X_SENDER, deps);
  assert.equal(r2.ok, true);
  assert.equal(srv.bodies.length, 3, '第二次一次成功');
  assert.equal(area.data['xcos:usage'].calls, 3);
  // 换模型不沿用
  area.data['xcos:config'].ai.model = 'plain-model';
  const plain = [];
  const r3 = await call({ type: 'xcos:ai-chat', requestId: 'c3', messages: MESSAGES, maxTokens: 1800 }, X_SENDER, Object.assign({}, deps, { fetchImpl: async (u, i) => { plain.push(JSON.parse(i.body)); return res(200, OK_BODY); } }));
  assert.equal(r3.ok, true);
  assert.equal(plain[0].temperature, 0.2);
});

/* ---------- 用户可选的模型与请求参数（不在代码里写死） ---------- */

const EXT_PAGE = { id: 'ext-test', url: 'chrome-extension://ext-test/src/options/options.html' };

test('手动参数：固定输出上限参数后不自动切换；温度可设为不发送；推理预留额度可调；手动项不写入记忆', async () => {
  // 固定 max_tokens：服务商拒绝时直接报错，不改成 max_completion_tokens
  const srv = reasoningServer();
  await assert.rejects(
    AB.runChatCompletion({ fetchImpl: srv.fetchImpl, sleep: noSleep, baseUrl: 'https://proxy.example/v1', model: 'o-reasoner', messages: MESSAGES, maxTokens: 1800, temperatureMode: 'omit', tokenParamMode: 'max_tokens' }),
    (e) => e.code === 'http_error' && /max_tokens/.test(e.message),
  );
  assert.equal(srv.bodies.length, 1);
  assert.ok(!('temperature' in srv.bodies[0]), '温度设为不发送');

  // 固定 max_completion_tokens + 自定义预留额度 + 不发送温度：一次成功，记忆里不含手动项
  const srv2 = reasoningServer();
  const out = await AB.runChatCompletion({
    fetchImpl: srv2.fetchImpl, sleep: noSleep, baseUrl: 'https://proxy.example/v1', model: 'o-reasoner', messages: MESSAGES,
    maxTokens: 1800, temperature: 0.2, temperatureMode: 'omit', tokenParamMode: 'max_completion_tokens', reasoningHeadroom: 2000,
  });
  assert.equal(srv2.bodies.length, 1);
  assert.equal(srv2.bodies[0].max_completion_tokens, 3800);
  assert.ok(!('temperature' in srv2.bodies[0]));
  assert.deepEqual(out.compat, {}, '手动指定的参数不写入自动记忆');

  // 预留额度为 0：只发送原始上限
  const b0 = AB.buildChatBody({ model: 'm', messages: MESSAGES, maxTokens: 1800, tokenParam: 'max_completion_tokens', reasoningHeadroom: 0 });
  assert.equal(b0.max_completion_tokens, 1800);
  // 未提供时用默认值
  const bd = AB.buildChatBody({ model: 'm', messages: MESSAGES, maxTokens: 1800, tokenParam: 'max_completion_tokens' });
  assert.equal(bd.max_completion_tokens, 1800 + AB.REASONING_TOKEN_HEADROOM);
});

test('推理强度：选择后写入请求体；默认不发送；模型不接受时明确报错且不擅自改掉', async () => {
  const bodies = [];
  await AB.runChatCompletion({ fetchImpl: async (u, i) => { bodies.push(JSON.parse(i.body)); return res(200, OK_BODY); }, sleep: noSleep, baseUrl: 'https://api.openai.com/v1', model: 'm', messages: MESSAGES, maxTokens: 100, reasoningEffort: 'low' });
  assert.equal(bodies[0].reasoning_effort, 'low');
  const plain = AB.buildChatBody({ model: 'm', messages: MESSAGES, maxTokens: 100 });
  assert.ok(!('reasoning_effort' in plain));

  const ERR_EFFORT = { error: { message: "Unsupported value: 'reasoning_effort' does not support 'none' with this model. Supported values are: 'low', 'medium', and 'high'.", type: 'invalid_request_error', param: 'reasoning_effort', code: 'unsupported_value' } };
  assert.equal(AB.unsupportedParamFrom(JSON.stringify(ERR_EFFORT)), 'reasoning_effort');
  let n = 0;
  await assert.rejects(
    AB.runChatCompletion({ fetchImpl: async () => { n++; return res(400, ERR_EFFORT); }, sleep: noSleep, baseUrl: 'https://api.openai.com/v1', model: 'm', messages: MESSAGES, maxTokens: 100, reasoningEffort: 'none', maxRetries: 2 }),
    (e) => e.code === 'unsupported_reasoning_effort' && /推理强度「none」/.test(e.message),
  );
  assert.equal(n, 1, '不重试、不自动改值');
});

test('网关：设置页的高级参数会传到请求里', async () => {
  const area = fakeArea(readyConfig({ baseUrl: 'https://api.openai.com/v1', reasoningEffort: 'low', temperatureMode: 'omit', tokenParam: 'max_completion_tokens', reasoningHeadroom: 1000 }));
  const bodies = [];
  const r = await call({ type: 'xcos:ai-chat', requestId: 'adv', messages: MESSAGES, maxTokens: 500 }, X_SENDER, {
    storageArea: area, runtime: RUNTIME, permissions: granted, sleep: noSleep,
    fetchImpl: async (u, i) => { bodies.push(JSON.parse(i.body)); return res(200, OK_BODY); },
  });
  assert.equal(r.ok, true, r.error);
  assert.equal(bodies[0].reasoning_effort, 'low');
  assert.equal(bodies[0].max_completion_tokens, 1500);
  assert.ok(!('temperature' in bodies[0]));
});

test('模型列表：只允许扩展设置页请求；解析、去重、按创建时间排序；不计入预算；不发送推文数据', async () => {
  const area = fakeArea(readyConfig());
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return res(200, { object: 'list', data: [
      { id: 'model-old', created: 100, owned_by: 'system' },
      { id: 'model-new', created: 300, owned_by: 'system' },
      { id: 'model-new', created: 300, owned_by: 'system' },
      { id: 'embed-x', created: 200, owned_by: 'system' },
      { id: '' },
    ] });
  };
  const deps = { storageArea: area, runtime: RUNTIME, permissions: granted, fetchImpl };
  const denied = await call({ type: 'xcos:ai-models' }, X_SENDER, deps);
  assert.equal(denied.code, 'untrusted_sender', 'x.com 页面不能触发');
  assert.equal(calls.length, 0);
  assert.equal(Bg.isExtensionPageSender(EXT_PAGE, RUNTIME), true);
  assert.equal(Bg.isExtensionPageSender({ id: 'other', url: 'chrome-extension://other/x.html' }, RUNTIME), false);

  const r = await call({ type: 'xcos:ai-models' }, EXT_PAGE, deps);
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.models.map((m) => m.id), ['model-new', 'embed-x', 'model-old']);
  assert.equal(r.baseOrigin, 'https://api.example.com');
  assert.equal(calls[0].url, 'https://api.example.com/v1/models');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.headers.authorization, 'Bearer sk-test-secret');
  assert.equal(calls[0].init.body, undefined, '不发送任何请求体');
  assert.ok(!JSON.stringify(r).includes('sk-test-secret'));
  assert.equal(area.data['xcos:usage'], undefined, '不计入每日预算');

  // 开关、未授权域名、鉴权失败
  const off = await call({ type: 'xcos:ai-models' }, EXT_PAGE, { storageArea: fakeArea(readyConfig({ enabled: false })), runtime: RUNTIME, permissions: granted, fetchImpl });
  assert.equal(off.code, 'ai_disabled');
  const noPerm = await call({ type: 'xcos:ai-models' }, EXT_PAGE, { storageArea: fakeArea(readyConfig()), runtime: RUNTIME, permissions: { contains: async () => false }, fetchImpl });
  assert.equal(noPerm.code, 'host_permission_missing');
  assert.equal(calls.length, 1);
  const auth = await call({ type: 'xcos:ai-models' }, EXT_PAGE, { storageArea: fakeArea(readyConfig()), runtime: RUNTIME, permissions: granted, fetchImpl: async () => res(401, { error: { message: 'Incorrect API key provided' } }) });
  assert.equal(auth.code, 'auth');
  assert.ok(!auth.error.includes('sk-test-secret'));
});

test('已记住的参数调整：状态里可见，可在设置页清除', async () => {
  const area = fakeArea(Object.assign(readyConfig({ baseUrl: 'https://api.openai.com/v1', model: 'o-reasoner' }), {
    'xcos:aiCompat': {
      'https://api.openai.com|o-reasoner': { omitTemperature: true, at: 1 },
      'https://api.openai.com|other': { noJsonMode: true, at: 2 },
    },
  }));
  const deps = { storageArea: area, runtime: RUNTIME, permissions: granted };
  const st = await call({ type: 'xcos:ai-status' }, EXT_PAGE, deps);
  assert.deepEqual(st.compat, { omitTemperature: true });
  assert.deepEqual(st.defaultCompat, { tokenParam: 'max_completion_tokens' });
  const denied = await call({ type: 'xcos:ai-compat-reset' }, X_SENDER, deps);
  assert.equal(denied.code, 'untrusted_sender');
  const r = await call({ type: 'xcos:ai-compat-reset' }, EXT_PAGE, deps);
  assert.deepEqual(r, { ok: true, cleared: true });
  assert.deepEqual(Object.keys(area.data['xcos:aiCompat']), ['https://api.openai.com|other'], '只清除当前 API 源 + 模型');
  const again = await call({ type: 'xcos:ai-compat-reset' }, EXT_PAGE, deps);
  assert.equal(again.cleared, false);
});

test('手动转交模式：后台拒绝 API 请求与模型列表，不发任何请求；状态里报告调用方式', async () => {
  let fetched = 0;
  const fetchImpl = async () => { fetched++; return res(200, OK_BODY); };
  const area = fakeArea(readyConfig({ mode: 'manual', relayModelLabel: 'ChatGPT' }));
  const deps = { storageArea: area, runtime: RUNTIME, permissions: granted, fetchImpl, sleep: noSleep };
  const chat = await call({ type: 'xcos:ai-chat', requestId: 'm1', messages: MESSAGES }, X_SENDER, deps);
  assert.equal(chat.code, 'manual_mode');
  assert.match(chat.error, /手动转交/);
  const models = await call({ type: 'xcos:ai-models' }, EXT_PAGE, deps);
  assert.equal(models.code, 'manual_mode');
  assert.equal(fetched, 0);
  assert.equal(area.data['xcos:usage'], undefined, '不计入预算');
  const st = await call({ type: 'xcos:ai-status' }, X_SENDER, deps);
  assert.equal(st.mode, 'manual');
  assert.equal(st.relayModelLabel, 'ChatGPT');
  assert.ok(!JSON.stringify(st).includes('sk-test-secret'));
});
