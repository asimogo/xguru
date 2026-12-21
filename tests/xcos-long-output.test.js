'use strict';
/*
 * 写稿最长 12000 字：输出上限 16000 token、服务商上限更低时自动调低并记住、长输出的时限（Chrome 扩展后台单个事件不能超过 5 分钟）。
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const AB = require('../src/core/ai-brain.js');
const Plan = require('../src/core/chatgpt-plan.js');
const Bg = require('../src/background.js');
const XD = require('../src/core/xcos-draft.js');
const C = require('../src/core/copilot.js');
const G = require('../src/core/growth.js');

function fakeArea(initial) {
  const data = JSON.parse(JSON.stringify(initial || {}));
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  return {
    data,
    async get(keys) {
      if (keys === null || keys === undefined) return clone(data);
      const out = {};
      for (const k of [].concat(keys)) if (k in data) out[k] = clone(data[k]);
      return out;
    },
    async set(obj) { for (const k of Object.keys(obj)) data[k] = clone(obj[k]); },
    async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
  };
}

function res(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

const OK_BODY = { model: 'm', choices: [{ message: { content: '正文' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2 } };
const MESSAGES = [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }];
const noSleep = () => Promise.resolve();
const RUNTIME = { id: 'ext-test' };
const X_SENDER = { id: 'ext-test', url: 'https://x.com/home', tab: { url: 'https://x.com/home' } };
const granted = { contains: async () => true };

function readyConfig(over) {
  return {
    'xcos:config': {
      enabled: true,
      safety: {},
      ai: Object.assign({ enabled: true, baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', dailyBudget: 20, maxRetries: 0, timeoutMs: 5000 }, over || {}),
    },
    'xcos:aiKey': 'sk-test-secret',
  };
}

function call(msg, deps) {
  return new Promise((resolve) => { Bg.handleRuntimeMessage(msg, X_SENDER, resolve, deps); });
}

/** 一直不返回，直到被取消（模拟输出很慢的模型） */
function hangingFetch(log) {
  return (url, init) => new Promise((resolve, reject) => {
    log.push(Date.now());
    init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });
}

/** 在模拟时钟下推进，直到 promise 结束 */
async function runClock(t, p, stepMs, maxSteps) {
  let done = false;
  p.then(() => { done = true; }, () => { done = true; });
  for (let i = 0; i < maxSteps && !done; i++) {
    await new Promise((r) => setImmediate(r));
    t.mock.timers.tick(stepMs);
  }
  return p;
}

const DEEPSEEK_LIMIT = { error: { message: 'Invalid max_tokens value, the valid range of max_tokens is [1, 8192]', type: 'invalid_request_error', param: null, code: 'invalid_request_error' } };

test('写稿与续写：单条草稿最长 12000 字，输出上限 16000 token；其他用途不变', () => {
  assert.equal(C.MAX_DRAFT_LEN, 12000);
  assert.equal(XD.maxTokensFor('draft'), 16000);
  assert.equal(XD.maxTokensFor('sequel'), 16000);
  assert.equal(XD.maxTokensFor('styleCard'), 2000);
  assert.equal(XD.maxTokensFor('replyGuard'), 3000);
  // 续篇草稿与补填的原帖正文同样最长 12000 字
  assert.equal(G.MAX_TEXT, 12000);
});

test('从「输出上限过大」的报错里读出允许值', () => {
  const openai = JSON.stringify({ error: { message: 'max_tokens is too large: 16000. This model supports at most 4096 completion tokens, whereas you provided 16000.' } });
  assert.equal(AB.allowedOutputFrom(openai), 4096);
  assert.equal(AB.allowedOutputFrom(JSON.stringify(DEEPSEEK_LIMIT)), 8192);
  assert.equal(AB.allowedOutputFrom('max_tokens must be less than or equal to 32768'), 32768);
  assert.equal(AB.allowedOutputFrom('max_tokens: must be <= 8000'), 8000);
  // 上下文超长：上下文长度 − 输入 − 64 的余量
  const ctx = "This model's maximum context length is 65536 tokens. However, you requested 70000 tokens (54000 in the messages, 16000 in the completion).";
  assert.equal(AB.allowedOutputFrom(JSON.stringify({ error: { message: ctx } })), 65536 - 54000 - 64);
  assert.equal(AB.allowedOutputFrom('bad request'), 0);
  assert.equal(AB.allowedOutputFrom('max_tokens must be at most 100'), 0, '太小的值不采用');
  // 这些报错都算「输出上限过大」
  assert.equal(AB.unsupportedParamFrom(JSON.stringify(DEEPSEEK_LIMIT)), 'token_limit');
  assert.equal(AB.unsupportedParamFrom(JSON.stringify({ error: { message: ctx } })), 'token_limit');
});

test('服务商上限更低（DeepSeek 8192）：按报错调低后重发，记在 compat.maxOutput；下次直接用，短请求不受影响', async () => {
  const bodies = [];
  const fetchImpl = async (u, i) => {
    const b = JSON.parse(i.body);
    bodies.push(b);
    return b.max_tokens > 8192 ? res(400, DEEPSEEK_LIMIT) : res(200, OK_BODY);
  };
  const out = await AB.runChatCompletion({ fetchImpl, sleep: noSleep, baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', messages: MESSAGES, maxTokens: 16000 });
  assert.deepEqual(bodies.map((b) => b.max_tokens), [16000, 8192]);
  assert.equal(out.text, '正文');
  assert.deepEqual(out.compat, { maxOutput: 8192 });

  bodies.length = 0;
  await AB.runChatCompletion({ fetchImpl, sleep: noSleep, baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', messages: MESSAGES, maxTokens: 16000, compat: out.compat });
  assert.deepEqual(bodies.map((b) => b.max_tokens), [8192], '记住后一次成功');
  bodies.length = 0;
  await AB.runChatCompletion({ fetchImpl, sleep: noSleep, baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', messages: MESSAGES, maxTokens: 2000, compat: out.compat });
  assert.deepEqual(bodies.map((b) => b.max_tokens), [2000], '上限只往下截，不会把短请求调大');

  // 记忆的取值范围
  assert.deepEqual(AB.normalizeCompat({ maxOutput: 8192 }), { maxOutput: 8192 });
  assert.deepEqual(AB.normalizeCompat({ maxOutput: 100 }), {});
  assert.deepEqual(AB.normalizeCompat({ maxOutput: '8192' }), {});
  assert.deepEqual(AB.normalizeCompat({ maxOutput: 8192.5 }), {});
});

test('报错里读不出允许值：依次试 8192、4096，最多调两次', async () => {
  const bodies = [];
  const tooLarge = { error: { message: 'max_tokens is too large', type: 'invalid_request_error' } };
  await assert.rejects(
    AB.runChatCompletion({ fetchImpl: async (u, i) => { bodies.push(JSON.parse(i.body)); return res(400, tooLarge); }, sleep: noSleep, baseUrl: 'https://proxy.example/v1', model: 'm', messages: MESSAGES, maxTokens: 16000 }),
    (e) => e.code === 'http_error' && e.status === 400,
  );
  assert.deepEqual(bodies.map((b) => b.max_tokens), [16000, 8192, 4096]);

  const ok = [];
  const out = await AB.runChatCompletion({
    fetchImpl: async (u, i) => { const b = JSON.parse(i.body); ok.push(b.max_tokens); return b.max_tokens > 4096 ? res(400, tooLarge) : res(200, OK_BODY); },
    sleep: noSleep, baseUrl: 'https://proxy.example/v1', model: 'm', messages: MESSAGES, maxTokens: 16000,
  });
  assert.deepEqual(ok, [16000, 8192, 4096]);
  assert.equal(out.compat.maxOutput, 4096);
});

test('OpenAI（max_completion_tokens）：先去掉推理预留额度，仍超出时再按允许值调低', async () => {
  const bodies = [];
  const fetchImpl = async (u, i) => {
    const b = JSON.parse(i.body);
    bodies.push(b.max_completion_tokens);
    if (b.max_completion_tokens > 4096) {
      return res(400, { error: { message: `max_tokens is too large: ${b.max_completion_tokens}. This model supports at most 4096 completion tokens, whereas you provided ${b.max_completion_tokens}.`, param: 'max_tokens' } });
    }
    return res(200, OK_BODY);
  };
  const out = await AB.runChatCompletion({ fetchImpl, sleep: noSleep, baseUrl: 'https://api.openai.com/v1', model: 'small-model', messages: MESSAGES, maxTokens: 16000 });
  assert.deepEqual(bodies, [16000 + AB.REASONING_TOKEN_HEADROOM, 16000, 4096]);
  assert.deepEqual(out.compat, { tokenParam: 'max_completion_tokens', noHeadroom: true, maxOutput: 4096 });
});

test('总时限：包括重试在内不超过 totalTimeoutMs；剩余不到 15 秒时不再重试', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const log = [];
  const p = AB.runChatCompletion({ fetchImpl: hangingFetch(log), sleep: noSleep, baseUrl: 'https://a.example', model: 'm', messages: MESSAGES, timeoutMs: 270000, totalTimeoutMs: 280000, maxRetries: 2 });
  let err = null;
  try { await runClock(t, p, 1000, 400); } catch (e) { err = e; }
  assert.equal(err && err.code, 'timeout');
  assert.match(err.message, /270 秒/);
  assert.equal(log.length, 1, '270 秒超时后只剩 10 秒，不再重试');

  // 单次时限比剩余时间长时，按剩余时间截短
  const log2 = [];
  const start2 = Date.now();
  const p2 = AB.runChatCompletion({ fetchImpl: hangingFetch(log2), sleep: noSleep, baseUrl: 'https://a.example', model: 'm', messages: MESSAGES, timeoutMs: 120000, totalTimeoutMs: 200000, maxRetries: 3 });
  let err2 = null;
  try { await runClock(t, p2, 1000, 400); } catch (e) { err2 = e; }
  assert.equal(err2 && err2.code, 'timeout');
  assert.equal(log2.length, 2);
  assert.match(err2.message, /80 秒/, '第二次只等剩下的 80 秒');
  assert.ok(Date.now() - start2 <= 200000 + 1000);
});

test('ChatGPT 账号：同样遵守总时限', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const log = [];
  const p = Plan.runResponses({ fetchImpl: hangingFetch(log), sleep: noSleep, getAccessToken: async () => 'a', onAuthFailure: async () => {}, model: 'm', messages: MESSAGES, timeoutMs: 270000, totalTimeoutMs: 280000, maxRetries: 2 });
  let err = null;
  try { await runClock(t, p, 1000, 400); } catch (e) { err = e; }
  assert.equal(err && err.code, 'timeout');
  assert.equal(log.length, 1);
});

test('网关：输出上限截到 16000（原为 4000）；学到的上限按 API 源 + 模型记住', async () => {
  const area = fakeArea(readyConfig());
  const bodies = [];
  const deps = {
    storageArea: area, runtime: RUNTIME, permissions: granted, sleep: noSleep,
    fetchImpl: async (u, i) => { const b = JSON.parse(i.body); bodies.push(b.max_tokens); return b.max_tokens > 8192 ? res(400, DEEPSEEK_LIMIT) : res(200, OK_BODY); },
  };
  const r1 = await call({ type: 'xcos:ai-chat', requestId: 'l1', messages: MESSAGES, json: false, maxTokens: 50000 }, deps);
  assert.equal(r1.ok, true, r1.error);
  assert.deepEqual(bodies, [16000, 8192]);
  assert.equal(area.data['xcos:aiCompat']['https://api.deepseek.com|deepseek-chat'].maxOutput, 8192);
  const r2 = await call({ type: 'xcos:ai-chat', requestId: 'l2', messages: MESSAGES, json: false, maxTokens: XD.maxTokensFor('draft') }, deps);
  assert.equal(r2.ok, true);
  assert.deepEqual(bodies.slice(2), [8192], '第二次直接用学到的上限');
  assert.ok(!JSON.stringify(area.data['xcos:aiCompat']).includes('sk-test-secret'));
});

test('网关：长输出等 4 分半钟，超时提示写明原因；短请求仍按设置页的单次超时', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const log = [];
  const deps = { storageArea: fakeArea(readyConfig({ maxRetries: 1 })), runtime: RUNTIME, permissions: granted, sleep: noSleep, fetchImpl: hangingFetch(log) };
  const out = await runClock(t, call({ type: 'xcos:ai-chat', requestId: 'slow', messages: MESSAGES, json: false, maxTokens: 16000 }, deps), 1000, 400);
  assert.equal(out.ok, false);
  assert.equal(out.code, 'timeout');
  assert.equal(out.longOutput, true);
  assert.equal(log.length, 1, '超时后剩余不到 15 秒，不重试');
  assert.ok(Date.now() >= 270000 && Date.now() < 300000, '在 Chrome 结束扩展后台（5 分钟）之前返回');
  assert.match(out.error, /4 分半钟/);
  assert.ok(!/单次超时/.test(XD.errorText(out)), '不再建议调高最长只有 120 秒的设置');

  const log2 = [];
  const start = Date.now();
  const deps2 = { storageArea: fakeArea(readyConfig()), runtime: RUNTIME, permissions: granted, sleep: noSleep, fetchImpl: hangingFetch(log2) };
  const short = await runClock(t, call({ type: 'xcos:ai-chat', requestId: 'short', messages: MESSAGES, maxTokens: 2000 }, deps2), 1000, 400);
  assert.equal(short.code, 'timeout');
  assert.ok(!short.longOutput);
  assert.ok(Date.now() - start <= 6000, '按设置页的 5 秒超时');
  assert.match(XD.errorText(short), /单次超时/);
});

test('续篇草稿合计不超过 MAX_DRAFT_CHARS：超出时丢最旧的，刚保存的总会留下', () => {
  const T0 = Date.parse('2026-12-01T00:00:00Z');
  const sid = (ms) => (BigInt(ms - 1288834974657) << BigInt(22)).toString();
  const parent = { id: sid(T0), kind: 'post', createdAt: T0, text: '原帖', unknown: [] };
  const big = '长'.repeat(G.MAX_TEXT);
  let st = null;
  const n = Math.floor(G.MAX_DRAFT_CHARS / G.MAX_TEXT) + 2;
  for (let i = 0; i < n; i++) {
    const r = G.applyOp(st, { type: 'saveDraft', draft: { id: `d${i}`, parentId: parent.id, value: 'case', text: big + 'x' } }, { handle: 'me', posts: [parent], now: T0 + (i + 1) * 1000 });
    assert.equal(r.ok, true, r.code);
    st = r.state;
  }
  const ids = Object.keys(st.drafts);
  assert.ok(ids.includes(`d${n - 1}`), '最新的草稿留下');
  assert.ok(!ids.includes('d0'), '最旧的被丢掉');
  const total = Object.values(st.drafts).reduce((s, d) => s + d.text.length, 0);
  assert.ok(total <= G.MAX_DRAFT_CHARS);
  assert.equal(st.drafts[`d${n - 1}`].text.length, G.MAX_TEXT, '单条截到 12000 字');
  // 读回时同样限制
  const again = G.normalizeState(JSON.parse(JSON.stringify(st)), 'me');
  assert.deepEqual(Object.keys(again.drafts).sort(), ids.sort());
});
