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
