'use strict';
/*
 * Sign in with ChatGPT（OAuth）与 ChatGPT 订阅额度调用：模块单元测试 + 后台网关集成测试。
 * 所有网络请求都由假 fetch 返回；ID 令牌用测试内生成的 RSA 密钥签名。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const Plan = require('../src/core/chatgpt-plan.js');
const Bg = require('../src/background.js');

const subtle = globalThis.crypto.subtle;

/* ---------- 测试工具 ---------- */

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

function jsonRes(status, body, headers) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: Object.assign({ 'content-type': 'application/json' }, headers || {}) });
}

function sse(events, opts) {
  const o = opts || {};
  const text = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
  if (!o.chunked) return new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream', 'x-request-id': o.requestId || 'req_1' } });
  // 按很小的块切开，检验跨块拼接
  const enc = new TextEncoder();
  const bytes = enc.encode(text);
  let i = 0;
  const body = new ReadableStream({
    pull(ctrl) {
      if (i >= bytes.length) { ctrl.close(); return; }
      ctrl.enqueue(bytes.slice(i, i + 7));
      i += 7;
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream', 'x-request-id': o.requestId || 'req_1' } });
}

function completedEvents(text, extra) {
  return [
    { type: 'response.created', response: { id: 'resp_1' } },
    { type: 'response.output_text.delta', delta: text.slice(0, 5) },
    { type: 'response.output_text.delta', delta: text.slice(5) },
    Object.assign({ type: 'response.completed', response: { id: 'resp_1', model: 'plan-model', usage: { input_tokens: 40, output_tokens: 9 } } }, extra || {}),
  ];
}

const b64urlStr = (s) => Plan.b64url(new TextEncoder().encode(s));

let keyPairPromise = null;
function keyPair() {
  if (!keyPairPromise) {
    keyPairPromise = subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])
      .then(async (kp) => {
        const jwk = await subtle.exportKey('jwk', kp.publicKey);
        return { privateKey: kp.privateKey, jwk: { kty: 'RSA', n: jwk.n, e: jwk.e, kid: 'k1', alg: 'RS256', use: 'sig' } };
      });
  }
  return keyPairPromise;
}

async function signJwt(claims, header) {
  const kp = await keyPair();
  const h = b64urlStr(JSON.stringify(Object.assign({ alg: 'RS256', kid: 'k1', typ: 'JWT' }, header || {})));
  const p = b64urlStr(JSON.stringify(claims));
  const sig = await subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${Plan.b64url(new Uint8Array(sig))}`;
}

function idClaims(over) {
  const now = Math.floor(Date.now() / 1000);
  return Object.assign({ iss: 'https://auth.openai.com', aud: 'oaiapp_test', sub: 'user-1', iat: now, exp: now + 3600, nonce: 'n1', email: 'me@example.com', email_verified: true }, over || {});
}

/* ---------- 模块：PKCE、授权请求、回调校验 ---------- */

test('PKCE：S256 与 RFC 7636 附录 B 的示例一致；随机值为 base64url', async () => {
  assert.equal(await Plan.pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  const t = Plan.randomToken(48);
  assert.match(t, /^[A-Za-z0-9_-]{64}$/);
  assert.notEqual(Plan.randomToken(32), Plan.randomToken(32));
  const hostId = Plan.newHostId();
  assert.equal(Plan.isValidHostId(hostId), true);
  assert.equal(Plan.isValidHostId('urn:uuid:not-a-uuid'), false);
});

test('授权请求：首次用 dynamic_agent_client 并附应用名；之后用签发的 client_id，只对已验证邮箱附 login_hint', async () => {
  const hostId = Plan.newHostId();
  const first = await Plan.startAuthorization({ registration: { hostId }, port: 50001 });
  const q1 = new URL(first.url).searchParams;
  assert.equal(new URL(first.url).origin + new URL(first.url).pathname, Plan.AUTHORIZE_URL);
  assert.equal(q1.get('client_id'), 'dynamic_agent_client');
  assert.equal(q1.get('response_type'), 'code');
  assert.equal(q1.get('redirect_uri'), 'http://127.0.0.1:50001/auth/callback');
  assert.equal(q1.get('scope'), 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct');
  assert.equal(q1.get('resource'), 'https://api.openai.com/v1');
  assert.equal(q1.get('code_challenge_method'), 'S256');
  assert.equal(q1.get('code_challenge'), await Plan.pkceChallenge(first.pending.verifier));
  assert.equal(q1.get('state'), first.pending.state);
  assert.equal(q1.get('nonce'), first.pending.nonce);
  assert.equal(q1.get('ext_agent_host_id'), hostId);
  assert.equal(q1.get('agent_name_hint'), 'X Creator OS');
  assert.equal(q1.get('login_hint'), null);
  assert.equal(first.pending.isNew, true);
  assert.ok(!first.url.includes(first.pending.verifier), '授权网址里没有 PKCE verifier');

  const again = await Plan.startAuthorization({ registration: { hostId, clientId: 'oaiapp_test', email: 'me@example.com', emailVerified: true }, port: 50002 });
  const q2 = new URL(again.url).searchParams;
  assert.equal(q2.get('client_id'), 'oaiapp_test');
  assert.equal(q2.get('agent_name_hint'), null);
  assert.equal(q2.get('login_hint'), 'me@example.com');
  assert.notEqual(again.pending.state, first.pending.state);
  const unverified = await Plan.startAuthorization({ registration: { hostId, clientId: 'oaiapp_test', email: 'me@example.com', emailVerified: false } });
  assert.equal(new URL(unverified.url).searchParams.get('login_hint'), null);
  const port = Number(new URL(unverified.pending.redirectUri).port);
  assert.ok(port >= 49152 && port <= 65535);
  await assert.rejects(Plan.startAuthorization({ registration: {} }), (e) => e.code === 'bad_host_id');
});

test('回调校验：state、端口与路径、取消授权、签发方、client_id 规则', () => {
  const pending = { state: 'S'.repeat(43), redirectUri: 'http://127.0.0.1:50001/auth/callback', clientId: 'dynamic_agent_client', isNew: true };
  const base = 'http://127.0.0.1:50001/auth/callback';
  const ok = Plan.parseCallbackUrl(`${base}?code=c1&state=${pending.state}&client_id=oaiapp_new&scope=openid+chatgpt.tokens.use.direct`, pending);
  assert.equal(ok.ok, true);
  assert.equal(ok.clientId, 'oaiapp_new');
  assert.equal(ok.code, 'c1');
  assert.deepEqual(ok.scopes, ['openid', 'chatgpt.tokens.use.direct']);

  const code = (url, p) => Plan.parseCallbackUrl(url, p || pending).error.code;
  assert.equal(code(`http://127.0.0.1:50002/auth/callback?code=c&state=${pending.state}`), 'not_callback', '端口不同');
  assert.equal(code(`http://localhost:50001/auth/callback?code=c&state=${pending.state}`), 'not_callback', '不接受 localhost');
  assert.equal(code(`${base}?code=c&state=wrong`), 'state_mismatch');
  assert.equal(code(`${base}?error=access_denied&state=${pending.state}`), 'access_denied');
  assert.equal(code(`${base}?code=c&state=${pending.state}&client_id=oaiapp_new&iss=https://evil.example`), 'issuer_mismatch');
  assert.equal(code(`${base}?state=${pending.state}`), 'no_code');
  assert.equal(code(`${base}?code=c&state=${pending.state}`), 'registration_incomplete', '新注册必须带回签发的 client_id');
  const re = Object.assign({}, pending, { clientId: 'oaiapp_old', isNew: false });
  assert.equal(code(`${base}?code=c&state=${pending.state}&client_id=oaiapp_other`, re), 'client_mismatch');
  const reOk = Plan.parseCallbackUrl(`${base}?code=c&state=${pending.state}`, re);
  assert.equal(reOk.ok, true);
  assert.equal(reOk.clientId, 'oaiapp_old');
});

test('令牌：解析响应、刷新时机、刷新被拒的分类', async () => {
  const t = Plan.parseTokenResponse({ access_token: 'at', refresh_token: 'rt', id_token: 'it', expires_in: 3600, scope: 'openid chatgpt.tokens.use.direct', earliest_refresh_at: 1900000000 }, 1000);
  assert.equal(t.expiresAt, 1000 + 3600 * 1000);
  assert.equal(t.earliestRefreshAt, 1900000000 * 1000);
  assert.equal(Plan.hasPlanScope(t.scopes), true);
  assert.throws(() => Plan.parseTokenResponse({}), (e) => e.code === 'bad_token_response');

  const now = 10_000_000;
  assert.equal(Plan.needsRefresh({ accessToken: 'a', expiresAt: now + 3600_000 }, now), false);
  assert.equal(Plan.needsRefresh({ accessToken: 'a', expiresAt: now + 60_000 }, now), true, '2 分钟内到期就刷新');
  assert.equal(Plan.needsRefresh({ accessToken: 'a', expiresAt: now + 60_000, earliestRefreshAt: now + 30_000 }, now), false, '未到 earliest_refresh_at 且仍有效');
  assert.equal(Plan.needsRefresh({ accessToken: 'a', expiresAt: now - 1, earliestRefreshAt: now + 30_000 }, now), true, '已过期必须刷新');

  let body = '';
  const terminal = Plan.refreshTokens({ fetchImpl: async (u, init) => { body = init.body; return jsonRes(400, { error: 'refresh_token_reused' }); }, clientId: 'oaiapp_test', refreshToken: 'rt1' });
  await assert.rejects(terminal, (e) => e.code === 'refresh_terminal' && e.terminal === true);
  const p = new URLSearchParams(body);
  assert.equal(p.get('grant_type'), 'refresh_token');
  assert.equal(p.get('client_id'), 'oaiapp_test');
  assert.equal(p.get('resource'), 'https://api.openai.com/v1');
  assert.equal(p.get('scope'), null, '刷新时不发送 scope');
  await assert.rejects(Plan.refreshTokens({ fetchImpl: async () => jsonRes(401, { error: 'invalid_client' }), clientId: 'x', refreshToken: 'r' }), (e) => e.code === 'invalid_client' && !e.terminal);
  await assert.rejects(Plan.refreshTokens({ fetchImpl: async () => jsonRes(503, 'busy'), clientId: 'x', refreshToken: 'r' }), (e) => e.code === 'refresh_failed' && !e.terminal);
  await assert.rejects(Plan.refreshTokens({ fetchImpl: async () => { throw new TypeError('offline'); }, clientId: 'x', refreshToken: 'r' }), (e) => e.code === 'network');
  const kept = await Plan.refreshTokens({ fetchImpl: async () => jsonRes(200, { access_token: 'at2', expires_in: 3600 }), clientId: 'x', refreshToken: 'r-old' });
  assert.equal(kept.refreshToken, 'r-old', '服务端没有轮换时保留原刷新令牌');
});

test('ID 令牌：签名、签发方、受众、过期、nonce、算法都要核对', async () => {
  const kp = await keyPair();
  const jwks = [kp.jwk];
  const opts = { jwks, clientId: 'oaiapp_test', nonce: 'n1' };
  const good = await Plan.verifyIdToken(await signJwt(idClaims()), opts);
  assert.equal(good.ok, true, good.error);
  assert.deepEqual({ sub: good.claims.sub, email: good.claims.email, emailVerified: good.claims.emailVerified }, { sub: 'user-1', email: 'me@example.com', emailVerified: true });
  const unverified = await Plan.verifyIdToken(await signJwt(idClaims({ email_verified: 'true' })), opts);
  assert.equal(unverified.claims.emailVerified, false, '只有布尔 true 才算已验证');

  const bad = async (claims, header, o) => (await Plan.verifyIdToken(await signJwt(idClaims(claims), header), Object.assign({}, opts, o || {}))).ok;
  assert.equal(await bad({ iss: 'https://evil.example' }), false);
  assert.equal(await bad({ aud: 'oaiapp_other' }), false);
  assert.equal(await bad({ aud: ['oaiapp_test', 'other'] }), false, '多个受众时必须有 azp');
  assert.equal(await bad({ aud: ['oaiapp_test', 'other'], azp: 'oaiapp_test' }), true);
  assert.equal(await bad({ exp: Math.floor(Date.now() / 1000) - 60 }), false);
  assert.equal(await bad({ iat: Math.floor(Date.now() / 1000) + 600 }), false);
  assert.equal(await bad({ nonce: 'other' }), false);
  assert.equal(await bad({ sub: '' }), false);
  assert.equal(await bad({ sid: '' }), false);
  assert.equal(await bad({}, { kid: 'unknown' }), false);
  assert.equal(await bad({}, { alg: 'HS256' }), false);
  const token = await signJwt(idClaims());
  const parts = token.split('.');
  const tampered = `${parts[0]}.${b64urlStr(JSON.stringify(idClaims({ sub: 'attacker' })))}.${parts[2]}`;
  assert.equal((await Plan.verifyIdToken(tampered, opts)).ok, false, '改动内容后签名失效');
  const weak = Object.assign({}, kp.jwk, { n: Plan.b64url(new Uint8Array(128).fill(255)) });
  assert.equal((await Plan.verifyIdToken(token, Object.assign({}, opts, { jwks: [weak] }))).ok, false, '拒绝短于 2048 位的公钥');
});

test('模型列表：只保留 visibility=list，用 slug 作模型名、display_name 作显示', () => {
  const list = Plan.parseModelList({ models: [
    { slug: 'm-a', display_name: 'Model A', visibility: 'list' },
    { slug: 'm-hidden', display_name: 'Hidden', visibility: 'hide' },
    { slug: 'm-a', display_name: 'dup', visibility: 'list' },
    { slug: '', visibility: 'list' },
    { slug: 'm-b', visibility: 'list' },
  ] });
  assert.deepEqual(list, [{ id: 'm-a', name: 'Model A' }, { id: 'm-b', name: 'm-b' }]);
  assert.deepEqual(Plan.parseModelList({ data: [{ id: 'x' }] }), []);
});

/* ---------- 模块：Responses 流式调用 ---------- */

const MESSAGES = [{ role: 'system', content: '规则' }, { role: 'user', content: '数据' }];

test('请求体：system 进 instructions，store=false、stream=true，不发送不支持的字段', () => {
  const body = Plan.buildResponsesBody({ model: 'plan-model', messages: MESSAGES, jsonMode: true, reasoningEffort: 'low' });
  assert.deepEqual(body, {
    model: 'plan-model',
    input: [{ role: 'user', content: '数据' }, { role: 'user', content: Plan.JSON_HINT }],
    store: false,
    stream: true,
    instructions: '规则',
    reasoning: { effort: 'low' },
    text: { format: { type: 'json_object' } },
  });
  assert.match(Plan.JSON_HINT, /json/i, 'JSON 模式下 input 中必须出现 json 一词（instructions 不算）');
  const already = Plan.buildResponsesBody({ model: 'm', messages: [{ role: 'system', content: 's' }, { role: 'user', content: '按 JSON 输出' }], jsonMode: true });
  assert.equal(already.input.length, 1, 'input 已含 json 时不追加');
  const plain = Plan.buildResponsesBody({ model: 'm', messages: MESSAGES });
  assert.equal(plain.input.length, 1, '非 JSON 模式不追加');
  for (const k of ['temperature', 'max_output_tokens', 'top_p', 'metadata', 'user', 'previous_response_id', 'service_tier', 'reasoning', 'text']) assert.ok(!(k in plain), k);
});

test('runResponses：拼接增量文本（跨块），只有 response.completed 才算成功；令牌只放在请求头', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return sse(completedEvents('{"ok":true}'), { chunked: true }); };
  const out = await Plan.runResponses({ fetchImpl, getAccessToken: async () => 'AT-secret', model: 'plan-model', messages: MESSAGES, jsonMode: true });
  assert.equal(out.text, '{"ok":true}');
  assert.equal(out.model, 'plan-model');
  assert.equal(out.promptTokens, 40);
  assert.equal(out.completionTokens, 9);
  assert.equal(calls[0].url, 'https://api.openai.com/v1/responses');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.authorization, 'Bearer AT-secret');
  assert.ok(!calls[0].init.body.includes('AT-secret'));
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.store, false);
  assert.equal(sent.stream, true);

  // 流在 completed 之前结束：不采用
  const cut = Plan.runResponses({ fetchImpl: async () => sse(completedEvents('{"ok":true}').slice(0, 3)), getAccessToken: async () => 'a', model: 'm', messages: MESSAGES });
  await assert.rejects(cut, (e) => e.code === 'stream_interrupted');
  // 只有 completed 的 output 没有增量时用 output 兜底
  const fallback = await Plan.runResponses({
    fetchImpl: async () => sse([{ type: 'response.completed', response: { output: [{ type: 'message', content: [{ type: 'output_text', text: '{"a":1}' }] }] } }]),
    getAccessToken: async () => 'a', model: 'm', messages: MESSAGES,
  });
  assert.equal(fallback.text, '{"a":1}');
  // response.failed / incomplete
  await assert.rejects(Plan.runResponses({ fetchImpl: async () => sse([{ type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'limit' } } }]), getAccessToken: async () => 'a', model: 'm', messages: MESSAGES }), (e) => e.code === 'chatgpt_usage_limit');
  await assert.rejects(Plan.runResponses({ fetchImpl: async () => sse([{ type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' } } }]), getAccessToken: async () => 'a', model: 'm', messages: MESSAGES }), (e) => e.code === 'incomplete');
});

test('runResponses：额度用完不重试；暂时不可用有限重试；错误保留请求 ID、不含令牌', async () => {
  let n = 0;
  const limit = Plan.runResponses({
    fetchImpl: async () => { n++; return jsonRes(429, { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'Usage limit reached' } }, { 'x-request-id': 'req_9' }); },
    getAccessToken: async () => 'AT-secret', model: 'm', messages: MESSAGES, maxRetries: 2, sleep: async () => {},
  });
  await assert.rejects(limit, (e) => e.code === 'chatgpt_usage_limit' && e.status === 429 && e.requestId === 'req_9' && !e.message.includes('AT-secret'));
  assert.equal(n, 1, '额度用完不重试');

  n = 0;
  const flaky = await Plan.runResponses({
    fetchImpl: async () => { n++; return n === 1 ? jsonRes(503, { error: { code: 'subscription_sharing_usage_unavailable' } }) : sse(completedEvents('{"ok":true}')); },
    getAccessToken: async () => 'a', model: 'm', messages: MESSAGES, maxRetries: 1, sleep: async () => {},
  });
  assert.equal(flaky.attempts, 2);

  n = 0;
  await assert.rejects(Plan.runResponses({
    fetchImpl: async () => { n++; return jsonRes(403, { error: { code: 'subscription_sharing_user_not_eligible' } }); },
    getAccessToken: async () => 'a', model: 'm', messages: MESSAGES, maxRetries: 2, sleep: async () => {},
  }), (e) => e.code === 'chatgpt_not_eligible');
  assert.equal(n, 1);
  // 直接准入错误：{"detail": "..."}
  await assert.rejects(Plan.runResponses({ fetchImpl: async () => jsonRes(403, { detail: 'region not permitted' }), getAccessToken: async () => 'a', model: 'm', messages: MESSAGES }), (e) => e.code === 'chatgpt_forbidden' && /region not permitted/.test(e.message));
});

test('runResponses：JSON 格式被拒时回退；推理强度被拒时明确报错；401 时刷新一次再试', async () => {
  const bodies = [];
  const out = await Plan.runResponses({
    fetchImpl: async (u, init) => {
      bodies.push(JSON.parse(init.body));
      return bodies.length === 1 ? jsonRes(400, { error: { code: 'subscription_sharing_unsupported_capability', param: 'text.format' } }) : sse(completedEvents('{"ok":true}'));
    },
    getAccessToken: async () => 'a', model: 'm', messages: MESSAGES, jsonMode: true,
  });
  assert.equal(out.jsonMode, false);
  assert.ok(bodies[0].text && !bodies[1].text);

  await assert.rejects(Plan.runResponses({
    fetchImpl: async () => jsonRes(400, { error: { code: 'subscription_sharing_unsupported_capability', param: 'reasoning.effort' } }),
    getAccessToken: async () => 'a', model: 'm', messages: MESSAGES, reasoningEffort: 'xhigh',
  }), (e) => e.code === 'unsupported_reasoning_effort');

  // 事件流中的 JSON 格式错误（HTTP 200）：改为普通文本再试一次，错误信息不写「HTTP 200」
  const streamBodies = [];
  const viaStream = await Plan.runResponses({
    fetchImpl: async (u, init) => {
      streamBodies.push(JSON.parse(init.body));
      return streamBodies.length === 1
        ? sse([{ type: 'error', code: 'invalid_request_error', param: 'input', message: "Response input messages must contain the word 'json' in some form to use 'text.format' of type 'json_object'." }])
        : sse(completedEvents('{"ok":true}'));
    },
    getAccessToken: async () => 'a', model: 'm', messages: MESSAGES, jsonMode: true, maxRetries: 0,
  });
  assert.equal(viaStream.text, '{"ok":true}');
  assert.equal(viaStream.jsonMode, false);
  assert.ok(streamBodies[0].text && !streamBodies[1].text);
  await assert.rejects(Plan.runResponses({
    fetchImpl: async () => sse([{ type: 'error', code: 'server_is_overloaded', message: 'busy' }]),
    getAccessToken: async () => 'a', model: 'm', messages: MESSAGES,
  }), (e) => e.code === 'model_error' && !/HTTP 200/.test(e.message) && /OpenAI 拒绝了请求/.test(e.message));

  let token = 'old';
  let refreshed = 0;
  const seen = [];
  const r = await Plan.runResponses({
    fetchImpl: async (u, init) => { seen.push(init.headers.authorization); return init.headers.authorization === 'Bearer old' ? jsonRes(401, { error: { code: 'subscription_sharing_invalid_user' } }) : sse(completedEvents('{"ok":true}')); },
    getAccessToken: async () => token,
    onAuthFailure: async () => { refreshed++; token = 'new'; },
    model: 'm', messages: MESSAGES,
  });
  assert.equal(r.text, '{"ok":true}');
  assert.equal(refreshed, 1);
  assert.deepEqual(seen, ['Bearer old', 'Bearer new']);
  await assert.rejects(Plan.runResponses({
    fetchImpl: async () => jsonRes(401, { error: { code: 'subscription_sharing_invalid_user' } }),
    getAccessToken: async () => 'x', onAuthFailure: async () => {}, model: 'm', messages: MESSAGES,
  }), (e) => e.code === 'chatgpt_auth', '刷新后仍 401 时停止');
});

/* ---------- 后台：登录、令牌保存位置、调用、退出 ---------- */

const RUNTIME = { id: 'ext-test' };
const X_SENDER = { id: 'ext-test', url: 'https://x.com/home', tab: { url: 'https://x.com/home' } };
const EXT_PAGE = { id: 'ext-test', url: 'chrome-extension://ext-test/src/options/options.html' };
const granted = { contains: async () => true };

function cfg(over) {
  return {
    'xcos:config': {
      enabled: true,
      safety: {},
      ai: Object.assign({ enabled: true, mode: 'chatgpt', chatgptModel: 'plan-model', baseUrl: '', model: '', dailyBudget: 20, maxRetries: 0, timeoutMs: 5000 }, over || {}),
    },
  };
}

function call(msg, sender, deps) {
  return new Promise((resolve) => {
    const async = Bg.handleRuntimeMessage(msg, sender, resolve, deps);
    assert.equal(typeof async, 'boolean');
  });
}

/** 模拟 auth.openai.com 与 api.openai.com */
function fakeOpenAI(opts) {
  const o = opts || {};
  const log = [];
  let n = 0;
  const server = {
    log,
    nonce: '',
    clientId: o.clientId || 'oaiapp_test',
    sub: o.sub || 'user-1',
    refreshError: '',
    exchangeError: '',
    responses: o.responses || (() => sse(completedEvents('{"ok":true}'))),
    async fetchImpl(url, init) {
      const u = String(url);
      const entry = { url: u, init };
      log.push(entry);
      if (u === Plan.TOKEN_URL) {
        const p = new URLSearchParams(init.body);
        entry.form = Object.fromEntries(p);
        if (p.get('grant_type') === 'refresh_token' && server.refreshError) return jsonRes(400, { error: server.refreshError });
        if (p.get('grant_type') === 'authorization_code' && server.exchangeError) return jsonRes(401, { error: server.exchangeError });
        n++;
        const idToken = await signJwt(idClaims({ aud: server.clientId, sub: server.sub, nonce: server.nonce }));
        return jsonRes(200, { access_token: `AT-${n}`, refresh_token: `RT-${n}`, id_token: idToken, token_type: 'Bearer', expires_in: 3600, scope: o.scope || 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct' });
      }
      if (u === Plan.JWKS_URL) return jsonRes(200, { keys: [(await keyPair()).jwk] });
      if (u === Plan.REVOKE_URL) {
        entry.form = Object.fromEntries(new URLSearchParams(init.body));
        return new Response('', { status: 200 });
      }
      if (u === `${Plan.API_BASE}/responses`) return server.responses(entry);
      if (u === `${Plan.API_BASE}/models`) return jsonRes(200, { models: [{ slug: 'plan-model', display_name: 'Plan Model', visibility: 'list' }, { slug: 'internal', visibility: 'hide' }] });
      return jsonRes(404, { error: { message: 'not found' } });
    },
  };
  return server;
}

function makeDeps(server, over) {
  const tabsLog = { created: [], removed: [] };
  return Object.assign({
    storageArea: fakeArea(cfg()),
    sessionArea: fakeArea(),
    runtime: RUNTIME,
    permissions: granted,
    fetchImpl: server.fetchImpl,
    sleep: async () => {},
    tabs: {
      async create(p) { tabsLog.created.push(p); return { id: 70 + tabsLog.created.length }; },
      async remove(id) { tabsLog.removed.push(id); },
    },
    tabsLog,
  }, over || {});
}

/** 走完一次登录：开始 → 登录标签页跳转到回调地址 → 设置页把网址与标签页 id 交给后台 */
async function signIn(deps, server, extraQuery) {
  const start = await call({ type: 'xcos:chatgpt-signin' }, EXT_PAGE, deps);
  assert.equal(start.ok, true, start.error);
  const pending = deps.sessionArea.data[Bg.XCOS_CHATGPT_PENDING];
  server.nonce = pending.nonce;
  const tabId = 70 + deps.tabsLog.created.length;
  const q = new URLSearchParams(Object.assign({ code: 'code-1', state: pending.state, scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct' }, pending.isNew ? { client_id: server.clientId } : {}, extraQuery || {}));
  const done = await call({ type: 'xcos:chatgpt-finish', url: `${pending.redirectUri}?${q}`, tabId }, EXT_PAGE, deps);
  return { start, pending, done, tabId };
}

test('登录：只允许设置页发起；令牌只进会话存储，本机只存注册信息；登录标签页自动关闭', async () => {
  const server = fakeOpenAI();
  const deps = makeDeps(server);
  const denied = await call({ type: 'xcos:chatgpt-signin' }, X_SENDER, deps);
  assert.equal(denied.code, 'untrusted_sender', 'x.com 页面不能发起登录');
  for (const type of ['xcos:chatgpt-finish', 'xcos:chatgpt-signout', 'xcos:chatgpt-remember', 'xcos:chatgpt-cancel', 'xcos:chatgpt-ack-welcome']) {
    assert.equal((await call({ type }, X_SENDER, deps)).code, 'untrusted_sender', type);
  }
  const wrongMode = await call({ type: 'xcos:chatgpt-signin' }, EXT_PAGE, makeDeps(server, { storageArea: fakeArea(cfg({ mode: 'api' })) }));
  assert.equal(wrongMode.code, 'wrong_mode');
  const noPerm = await call({ type: 'xcos:chatgpt-signin' }, EXT_PAGE, makeDeps(server, { permissions: { contains: async () => false } }));
  assert.equal(noPerm.code, 'host_permission_missing');

  const { pending, done, tabId } = await signIn(deps, server);
  assert.equal(deps.tabsLog.created.length, 1);
  assert.ok(deps.tabsLog.created[0].url.startsWith(Plan.AUTHORIZE_URL));
  assert.equal(new URL(deps.tabsLog.created[0].url).searchParams.get('client_id'), 'dynamic_agent_client');
  assert.ok(!(Bg.XCOS_CHATGPT_PENDING in deps.storageArea.data), '进行中的登录不写入本机存储');
  assert.equal(done.ok, true, done.error);
  assert.equal(done.planUsage, true);
  assert.deepEqual(deps.tabsLog.removed, [tabId]);

  const exchange = server.log.find((e) => e.url === Plan.TOKEN_URL).form;
  assert.equal(exchange.grant_type, 'authorization_code');
  assert.equal(exchange.client_id, 'oaiapp_test');
  assert.equal(exchange.code, 'code-1');
  assert.equal(exchange.code_verifier, pending.verifier);
  assert.equal(exchange.redirect_uri, pending.redirectUri);
  assert.equal(exchange.resource, 'https://api.openai.com/v1');

  const tokens = deps.sessionArea.data[Bg.XCOS_CHATGPT_TOKENS];
  assert.equal(tokens.accessToken, 'AT-1');
  assert.equal(tokens.refreshToken, 'RT-1');
  assert.ok(!(Bg.XCOS_CHATGPT_PENDING in deps.sessionArea.data), '完成后清除 PKCE verifier 等');
  const local = JSON.stringify(deps.storageArea.data);
  assert.ok(!/AT-1|RT-1|eyJ/.test(local), '本机存储中没有任何令牌');
  assert.ok(!(Bg.XCOS_CHATGPT_SAVED in deps.storageArea.data), '「记住登录」默认关闭：不另存续期令牌');
  const reg = deps.storageArea.data[Bg.XCOS_CHATGPT_KEY];
  assert.equal(reg.clientId, 'oaiapp_test');
  assert.equal(reg.sub, 'user-1');
  assert.equal(reg.email, 'me@example.com');
  assert.equal(reg.emailVerified, true);
  assert.equal(Plan.isValidHostId(reg.hostId), true);

  // 状态：x.com 页面看不到邮箱；任何状态里都没有令牌
  const stPage = await call({ type: 'xcos:ai-status' }, X_SENDER, deps);
  assert.equal(stPage.chatgpt.signedIn, true);
  assert.equal(stPage.chatgpt.planUsage, true);
  assert.equal(stPage.chatgpt.email, undefined);
  const stOpt = await call({ type: 'xcos:ai-status' }, EXT_PAGE, deps);
  assert.equal(stOpt.chatgpt.email, 'me@example.com');
  assert.equal(stOpt.chatgpt.welcomeShown, false);
  assert.ok(!/AT-1|RT-1|eyJ/.test(JSON.stringify([stPage, stOpt])));

  // 欢迎提示只出现一次
  await call({ type: 'xcos:chatgpt-ack-welcome' }, EXT_PAGE, deps);
  assert.equal((await call({ type: 'xcos:ai-status' }, EXT_PAGE, deps)).chatgpt.welcomeShown, true);
});

test('登录：其他网址、state 不符不影响进行中的登录；取消授权、ID 令牌不符时不保存令牌，但先记下签发的 client_id', async () => {
  const server = fakeOpenAI();
  const deps = makeDeps(server);
  await call({ type: 'xcos:chatgpt-signin' }, EXT_PAGE, deps);
  const pending = deps.sessionArea.data[Bg.XCOS_CHATGPT_PENDING];
  assert.equal(await Bg.onChatgptTabUrl(71, 'http://127.0.0.1:1/other', deps), null, '与本次登录无关的地址不处理');
  const wrongState = await Bg.onChatgptTabUrl(71, `${pending.redirectUri}?code=c&state=forged&client_id=oaiapp_test`, deps);
  assert.equal(wrongState.code, 'state_mismatch');
  assert.ok(deps.sessionArea.data[Bg.XCOS_CHATGPT_PENDING], 'state 不符时保留进行中的登录');
  assert.equal(server.log.length, 0, '不换取令牌');

  const denied = await Bg.onChatgptTabUrl(71, `${pending.redirectUri}?error=access_denied&state=${pending.state}`, deps);
  assert.equal(denied.code, 'access_denied');
  assert.ok(!deps.sessionArea.data[Bg.XCOS_CHATGPT_TOKENS]);
  assert.ok(!deps.sessionArea.data[Bg.XCOS_CHATGPT_PENDING]);

  // ID 令牌 nonce 不符
  const deps2 = makeDeps(server);
  await call({ type: 'xcos:chatgpt-signin' }, EXT_PAGE, deps2);
  const p2 = deps2.sessionArea.data[Bg.XCOS_CHATGPT_PENDING];
  server.nonce = 'someone-else';
  const bad = await call({ type: 'xcos:chatgpt-finish', url: `${p2.redirectUri}?code=c&state=${p2.state}&client_id=oaiapp_test` }, EXT_PAGE, deps2);
  assert.equal(bad.code, 'id_token_invalid');
  assert.ok(!deps2.sessionArea.data[Bg.XCOS_CHATGPT_TOKENS], 'ID 令牌校验失败时不保存令牌');
  const reg2 = deps2.storageArea.data[Bg.XCOS_CHATGPT_KEY];
  assert.equal(reg2.clientId, 'oaiapp_test', '签发的 client_id 先记下，下次登录沿用同一个应用注册');
  assert.ok(!reg2.sub && !reg2.email, '未通过校验的账号信息不保存');
  const st = await call({ type: 'xcos:ai-status' }, EXT_PAGE, deps2);
  assert.match(st.chatgpt.lastError, /nonce/);
  assert.equal(st.chatgpt.signedIn, false);

  // 再次登录：用已签发的 client_id，不再动态注册，也就不会在「已连接应用」里多出一条
  server.nonce = '';
  await call({ type: 'xcos:chatgpt-signin' }, EXT_PAGE, deps2);
  const q = new URL(deps2.tabsLog.created[1].url).searchParams;
  assert.equal(q.get('client_id'), 'oaiapp_test');
  assert.equal(q.get('agent_name_hint'), null);
  const p3 = deps2.sessionArea.data[Bg.XCOS_CHATGPT_PENDING];
  server.nonce = p3.nonce;
  const ok = await call({ type: 'xcos:chatgpt-finish', url: `${p3.redirectUri}?code=c3&state=${p3.state}` }, EXT_PAGE, deps2);
  assert.equal(ok.ok, true, ok.error);
  assert.equal(deps2.storageArea.data[Bg.XCOS_CHATGPT_KEY].sub, 'user-1');
});

test('手动粘贴回调网址也能完成登录；再次登录用签发的 client_id，账号不一致时拒绝', async () => {
  const server = fakeOpenAI();
  const deps = makeDeps(server);
  await call({ type: 'xcos:chatgpt-signin' }, EXT_PAGE, deps);
  const p = deps.sessionArea.data[Bg.XCOS_CHATGPT_PENDING];
  server.nonce = p.nonce;
  const fin = await call({ type: 'xcos:chatgpt-finish', url: `  ${p.redirectUri}?code=c&state=${p.state}&client_id=oaiapp_test&scope=openid+chatgpt.tokens.use.direct  ` }, EXT_PAGE, deps);
  assert.equal(fin.ok, true, fin.error);

  // 浏览器重启：会话存储清空，本机注册保留
  deps.sessionArea = fakeArea();
  const st = await call({ type: 'xcos:ai-status' }, X_SENDER, deps);
  assert.equal(st.chatgpt.signedIn, false);
  assert.equal(st.chatgpt.registered, true);
  await call({ type: 'xcos:chatgpt-signin' }, EXT_PAGE, deps);
  const q = new URL(deps.tabsLog.created[1].url).searchParams;
  assert.equal(q.get('client_id'), 'oaiapp_test');
  assert.equal(q.get('agent_name_hint'), null);
  assert.equal(q.get('login_hint'), 'me@example.com');
  assert.equal(q.get('ext_agent_host_id'), deps.storageArea.data[Bg.XCOS_CHATGPT_KEY].hostId, '本机标识不变');

  // 另一个账号登录：拒绝
  const p2 = deps.sessionArea.data[Bg.XCOS_CHATGPT_PENDING];
  server.nonce = p2.nonce;
  server.sub = 'user-2';
  const other = await Bg.onChatgptTabUrl(72, `${p2.redirectUri}?code=c2&state=${p2.state}`, deps);
  assert.equal(other.code, 'account_mismatch');
  assert.ok(!deps.sessionArea.data[Bg.XCOS_CHATGPT_TOKENS]);
  assert.equal(deps.storageArea.data[Bg.XCOS_CHATGPT_KEY].sub, 'user-1');
});

test('调用：用订阅额度走 /v1/responses，令牌不出后台；计入预算；评估通道为 chatgpt', async () => {
  const server = fakeOpenAI();
  const deps = makeDeps(server);
  const before = await call({ type: 'xcos:ai-chat', messages: MESSAGES }, X_SENDER, deps);
  assert.equal(before.code, 'chatgpt_signed_out');
  await signIn(deps, server);
  const r = await call({ type: 'xcos:ai-chat', requestId: 'c1', messages: MESSAGES }, X_SENDER, deps);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.text, '{"ok":true}');
  assert.equal(r.channel, 'chatgpt');
  assert.equal(r.model, 'plan-model');
  assert.ok(!/AT-|RT-/.test(JSON.stringify(r)));
  const req = server.log.find((e) => e.url.endsWith('/responses'));
  assert.equal(req.init.headers.authorization, 'Bearer AT-1');
  const body = JSON.parse(req.init.body);
  assert.equal(body.model, 'plan-model');
  assert.equal(body.store, false);
  assert.equal(body.stream, true);
  assert.equal(body.instructions, '规则');
  assert.ok(!('temperature' in body) && !('max_output_tokens' in body));
  assert.equal(deps.storageArea.data['xcos:usage'].calls, 1);
  assert.equal(deps.storageArea.data['xcos:usage'].promptTokens, 40);

  // 未选模型、未授权 api.openai.com
  const noModel = await call({ type: 'xcos:ai-chat', messages: MESSAGES }, X_SENDER, Object.assign({}, deps, { storageArea: fakeArea(Object.assign(cfg({ chatgptModel: '' }), { [Bg.XCOS_CHATGPT_KEY]: deps.storageArea.data[Bg.XCOS_CHATGPT_KEY] })) }));
  assert.equal(noModel.code, 'ai_not_configured');
  const noPerm = await call({ type: 'xcos:ai-chat', messages: MESSAGES }, X_SENDER, Object.assign({}, deps, { permissions: { contains: async () => false } }));
  assert.equal(noPerm.code, 'host_permission_missing');
});

test('调用：额度用完时给出 Manage usage，不重试、不改用 API Key；账号不符合条件后本次会话不再请求', async () => {
  const server = fakeOpenAI({ responses: () => jsonRes(429, { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'limit' } }) });
  const deps = makeDeps(server, { storageArea: fakeArea(Object.assign(cfg({ maxRetries: 2, baseUrl: 'https://api.example.com/v1', model: 'paid' }), { 'xcos:aiKey': 'sk-should-not-be-used' })) });
  await signIn(deps, server);
  const r = await call({ type: 'xcos:ai-chat', messages: MESSAGES }, X_SENDER, deps);
  assert.equal(r.code, 'chatgpt_usage_limit');
  assert.equal(r.manageUsageUrl, 'https://chatgpt.com/settings/usage');
  assert.equal(server.log.filter((e) => e.url.endsWith('/responses')).length, 1);
  assert.ok(!server.log.some((e) => e.url.startsWith('https://api.example.com')), '不会悄悄改用 API Key');
  assert.ok(!server.log.some((e) => JSON.stringify(e.init.headers || {}).includes('sk-should-not-be-used')));

  server.responses = () => jsonRes(403, { error: { code: 'subscription_sharing_user_not_eligible' } });
  const ne = await call({ type: 'xcos:ai-chat', messages: MESSAGES }, X_SENDER, deps);
  assert.equal(ne.code, 'chatgpt_not_eligible');
  const count = server.log.length;
  const again = await call({ type: 'xcos:ai-chat', messages: MESSAGES }, X_SENDER, deps);
  assert.equal(again.code, 'chatgpt_not_eligible');
  assert.equal(server.log.length, count, '不再发请求');
  const st = await call({ type: 'xcos:ai-status' }, X_SENDER, deps);
  assert.equal(st.chatgpt.planBlocked, true);
});

test('令牌刷新：快过期时只刷新一次（并发请求共用），刷新被拒时清除令牌并要求重新登录', async () => {
  const server = fakeOpenAI();
  const deps = makeDeps(server, { storageArea: fakeArea(cfg({ maxConcurrent: 4 })) });
  await signIn(deps, server);
  deps.sessionArea.data[Bg.XCOS_CHATGPT_TOKENS].expiresAt = Date.now() + 10_000;
  const [a, b] = await Promise.all([
    call({ type: 'xcos:ai-chat', requestId: 'p1', messages: MESSAGES }, X_SENDER, deps),
    call({ type: 'xcos:ai-chat', requestId: 'p2', messages: MESSAGES }, X_SENDER, deps),
  ]);
  assert.equal(a.ok && b.ok, true, a.error || b.error);
  const refreshes = server.log.filter((e) => e.url === Plan.TOKEN_URL && e.form.grant_type === 'refresh_token');
  assert.equal(refreshes.length, 1, '刷新令牌会轮换，不能并发刷新');
  assert.equal(refreshes[0].form.refresh_token, 'RT-1');
  assert.equal(deps.sessionArea.data[Bg.XCOS_CHATGPT_TOKENS].accessToken, 'AT-2');
  assert.equal(deps.sessionArea.data[Bg.XCOS_CHATGPT_TOKENS].refreshToken, 'RT-2');
  assert.ok(server.log.filter((e) => e.url.endsWith('/responses')).every((e) => e.init.headers.authorization === 'Bearer AT-2'));

  // 临时故障：令牌仍有效时继续用旧令牌，不删除
  deps.sessionArea.data[Bg.XCOS_CHATGPT_TOKENS].expiresAt = Date.now() + 10_000;
  server.refreshError = 'temporarily_unavailable';
  const t = await call({ type: 'xcos:ai-chat', messages: MESSAGES }, X_SENDER, deps);
  assert.equal(t.ok, true, t.error);
  assert.ok(deps.sessionArea.data[Bg.XCOS_CHATGPT_TOKENS]);

  // 刷新被明确拒绝：清除令牌
  server.refreshError = 'invalid_grant';
  const r = await call({ type: 'xcos:ai-chat', messages: MESSAGES }, X_SENDER, deps);
  assert.equal(r.code, 'chatgpt_signed_out');
  assert.ok(!deps.sessionArea.data[Bg.XCOS_CHATGPT_TOKENS]);
  assert.ok(deps.storageArea.data[Bg.XCOS_CHATGPT_KEY].clientId, '注册信息保留，可直接重新登录');
});

test('模型列表：ChatGPT 账号模式下按账号查询；只允许设置页；不计入预算', async () => {
  const server = fakeOpenAI();
  const deps = makeDeps(server);
  const out = await call({ type: 'xcos:ai-models' }, EXT_PAGE, deps);
  assert.equal(out.code, 'chatgpt_signed_out');
  await signIn(deps, server);
  assert.equal((await call({ type: 'xcos:ai-models' }, X_SENDER, deps)).code, 'untrusted_sender');
  const r = await call({ type: 'xcos:ai-models' }, EXT_PAGE, deps);
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.models, [{ id: 'plan-model', name: 'Plan Model' }]);
  const req = server.log.find((e) => e.url.endsWith('/models'));
  assert.equal(req.init.method, 'GET');
  assert.equal(req.init.headers.authorization, 'Bearer AT-1');
  assert.equal(deps.storageArea.data['xcos:usage'], undefined);
});

test('退出登录：吊销刷新令牌并清除会话；「换用其他账号」忘记账号但保留本机标识', async () => {
  const server = fakeOpenAI();
  const deps = makeDeps(server);
  await signIn(deps, server);
  const hostId = deps.storageArea.data[Bg.XCOS_CHATGPT_KEY].hostId;
  const out = await call({ type: 'xcos:chatgpt-signout' }, EXT_PAGE, deps);
  assert.deepEqual(out, { ok: true, hadSession: true, revoked: true, revokeError: '' });
  const revoke = server.log.find((e) => e.url === Plan.REVOKE_URL).form;
  assert.deepEqual(revoke, { token: 'RT-1', token_type_hint: 'refresh_token', client_id: 'oaiapp_test' });
  assert.ok(!deps.sessionArea.data[Bg.XCOS_CHATGPT_TOKENS]);
  assert.equal(deps.storageArea.data[Bg.XCOS_CHATGPT_KEY].clientId, 'oaiapp_test', '普通退出保留注册');

  await signIn(deps, server);
  await call({ type: 'xcos:chatgpt-signout', forget: true }, EXT_PAGE, deps);
  assert.deepEqual(deps.storageArea.data[Bg.XCOS_CHATGPT_KEY], { hostId });

  // 吊销遇到网络错误：有限重试，仍清除本机会话并如实报告
  const flaky = fakeOpenAI();
  const d2 = makeDeps(flaky);
  await signIn(d2, flaky);
  let tries = 0;
  d2.fetchImpl = async (url, init) => {
    if (url === Plan.REVOKE_URL) { tries++; throw new TypeError('offline'); }
    return flaky.fetchImpl(url, init);
  };
  const r2 = await call({ type: 'xcos:chatgpt-signout' }, EXT_PAGE, d2);
  assert.equal(r2.revoked, false);
  assert.equal(tries, 3);
  assert.ok(!d2.sessionArea.data[Bg.XCOS_CHATGPT_TOKENS]);
});

test('隔离：页面脚本与内容脚本不接触 ChatGPT 令牌；备份与导出不含 ChatGPT 登录信息', async () => {
  const root = path.join(__dirname, '..', 'src');
  const scan = (dir) => fs.readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return fs.statSync(p).isDirectory() ? scan(p) : (p.endsWith('.js') ? [p] : []);
  });
  for (const file of scan(path.join(root, 'content')).concat(scan(path.join(root, 'page')))) {
    // 去掉注释后检查：不读取会话存储、不引用登录模块、不接触令牌
    const src = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    assert.ok(!/chatgptTokens|chatgptSaved|storage\.session|chatgpt-plan|chatgptPlan|accessToken|refreshToken/.test(src), path.relative(root, file));
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(root, '..', 'manifest.json'), 'utf8'));
  const contentFiles = (manifest.content_scripts || []).flatMap((c) => c.js || []);
  assert.ok(!contentFiles.some((f) => f.includes('chatgpt-plan')), '登录模块不注入 x.com 页面');
  assert.deepEqual(manifest.permissions, ['storage'], '没有新增 tabs、identity 等权限');
  for (const o of Plan.PERMISSION_ORIGINS) {
    const ok = manifest.optional_host_permissions.includes(o) || (o.startsWith('https://') && manifest.optional_host_permissions.includes('https://*/*'));
    assert.ok(ok, `${o} 是可选权限，需用户点击时授权`);
  }
  assert.ok(!manifest.host_permissions.some((o) => /openai|127\.0\.0\.1/.test(o)), '不默认授予 OpenAI 或本机地址');

  const XS = require('../src/core/xcos-store.js');
  const area = fakeArea(Object.assign(cfg({ chatgptRemember: true }), {
    [Bg.XCOS_CHATGPT_KEY]: { hostId: Plan.newHostId(), clientId: 'oaiapp_test', sub: 'user-1', email: 'me@example.com' },
    [Bg.XCOS_CHATGPT_SAVED]: { refreshToken: 'RT-saved', clientId: 'oaiapp_test', sub: 'user-1', scopes: [] },
    'xcos:strategy:arch': { accountHandle: 'arch', version: 1 },
  }));
  const backup = await XS.createStore(area).exportBackup();
  assert.ok(!/oaiapp_test|me@example\.com|urn:uuid|RT-saved/.test(JSON.stringify(backup)));
  assert.equal(backup.config.ai.chatgptRemember, true, '备份只带开关本身');
});

/* ---------- 记住登录（默认关闭） ---------- */

test('记住登录：打开后续期令牌另存本机（不含访问令牌）；扩展重载后自动续期，轮换的刷新令牌同步更新', async () => {
  const server = fakeOpenAI();
  const deps = makeDeps(server, { storageArea: fakeArea(cfg({ chatgptRemember: true })) });
  await signIn(deps, server);
  const saved = deps.storageArea.data[Bg.XCOS_CHATGPT_SAVED];
  assert.equal(saved.refreshToken, 'RT-1');
  assert.equal(saved.clientId, 'oaiapp_test');
  assert.equal(saved.sub, 'user-1');
  assert.ok(!/AT-1|eyJ/.test(JSON.stringify(deps.storageArea.data)), '访问令牌与 ID 令牌仍只在内存');

  // 重新加载扩展：会话存储清空
  deps.sessionArea = fakeArea();
  const before = server.log.length;
  const stPage = await call({ type: 'xcos:ai-status' }, X_SENDER, deps);
  assert.equal(stPage.chatgpt.signedIn, true, '记住的登录视为已登录');
  assert.equal(stPage.chatgpt.restorable, true);
  assert.equal(stPage.chatgpt.planUsage, true);
  assert.ok(!/RT-1/.test(JSON.stringify(stPage)), '状态里没有令牌');
  assert.equal(server.log.length, before, '查状态不发网络请求');

  const r = await call({ type: 'xcos:ai-chat', messages: MESSAGES }, X_SENDER, deps);
  assert.equal(r.ok, true, r.error);
  const refreshes = server.log.filter((e) => e.url === Plan.TOKEN_URL && e.form.grant_type === 'refresh_token');
  assert.equal(refreshes.length, 1);
  assert.equal(refreshes[0].form.refresh_token, 'RT-1');
  assert.equal(refreshes[0].form.client_id, 'oaiapp_test');
  assert.equal(deps.sessionArea.data[Bg.XCOS_CHATGPT_TOKENS].accessToken, 'AT-2');
  assert.equal(deps.storageArea.data[Bg.XCOS_CHATGPT_SAVED].refreshToken, 'RT-2', '轮换后的刷新令牌立即写回');
  assert.equal(server.log.filter((e) => e.url.endsWith('/responses')).pop().init.headers.authorization, 'Bearer AT-2');
  assert.equal(deps.tabsLog.created.length, 1, '没有再次打开登录页');

  // 浏览器重启后先获取模型列表也能自动续期
  deps.sessionArea = fakeArea();
  const models = await call({ type: 'xcos:ai-models' }, EXT_PAGE, deps);
  assert.equal(models.ok, true, models.error);
  assert.equal(deps.storageArea.data[Bg.XCOS_CHATGPT_SAVED].refreshToken, 'RT-3');
});

test('记住登录：默认关闭时扩展重载后需要重新登录；关闭开关立即删除，已登录时打开开关立即保存', async () => {
  const server = fakeOpenAI();
  const area = fakeArea(cfg());
  const deps = makeDeps(server, { storageArea: area });
  await signIn(deps, server);
  deps.sessionArea = fakeArea();
  assert.equal((await call({ type: 'xcos:ai-status' }, X_SENDER, deps)).chatgpt.signedIn, false);
  assert.equal((await call({ type: 'xcos:ai-chat', messages: MESSAGES }, X_SENDER, deps)).code, 'chatgpt_signed_out');

  // 已登录时打开开关：把当前续期令牌保存下来
  await signIn(deps, server);
  area.data['xcos:config'].ai.chatgptRemember = true;
  const on = await call({ type: 'xcos:chatgpt-remember' }, EXT_PAGE, deps);
  assert.deepEqual(on, { ok: true, remember: true, saved: true });
  assert.equal(area.data[Bg.XCOS_CHATGPT_SAVED].refreshToken, deps.sessionArea.data[Bg.XCOS_CHATGPT_TOKENS].refreshToken);
  assert.equal((await call({ type: 'xcos:ai-status' }, EXT_PAGE, deps)).chatgpt.remember, true);

  // 关闭开关：立即删除；本次会话仍保持登录
  area.data['xcos:config'].ai.chatgptRemember = false;
  const off = await call({ type: 'xcos:chatgpt-remember' }, EXT_PAGE, deps);
  assert.deepEqual(off, { ok: true, remember: false, saved: false });
  assert.ok(!(Bg.XCOS_CHATGPT_SAVED in area.data));
  assert.equal((await call({ type: 'xcos:ai-status' }, X_SENDER, deps)).chatgpt.signedIn, true);

  // 开关已关但本机还留着一份（例如同步消息没送达）：读取时视为没有并删除
  area.data[Bg.XCOS_CHATGPT_SAVED] = { refreshToken: 'RT-stale', clientId: 'oaiapp_test', sub: 'user-1', scopes: [] };
  deps.sessionArea = fakeArea();
  const st = await call({ type: 'xcos:ai-status' }, X_SENDER, deps);
  assert.equal(st.chatgpt.signedIn, false);
  assert.ok(!(Bg.XCOS_CHATGPT_SAVED in area.data));
  assert.ok(!server.log.some((e) => e.form && e.form.refresh_token === 'RT-stale'), '不使用开关关闭时留下的令牌');
});

test('记住登录：续期被拒时删除本机保存的令牌；退出登录时吊销保存的令牌（即使会话为空）', async () => {
  const server = fakeOpenAI();
  const deps = makeDeps(server, { storageArea: fakeArea(cfg({ chatgptRemember: true })) });
  await signIn(deps, server);
  deps.sessionArea = fakeArea();
  server.refreshError = 'invalid_grant';
  const r = await call({ type: 'xcos:ai-chat', messages: MESSAGES }, X_SENDER, deps);
  assert.equal(r.code, 'chatgpt_signed_out');
  assert.ok(!(Bg.XCOS_CHATGPT_SAVED in deps.storageArea.data));
  const st = await call({ type: 'xcos:ai-status' }, EXT_PAGE, deps);
  assert.equal(st.chatgpt.signedIn, false);
  assert.match(st.chatgpt.lastError, /记住的登录已失效/);
  assert.equal(deps.storageArea.data[Bg.XCOS_CHATGPT_KEY].clientId, 'oaiapp_test', '注册信息保留');

  // 网络临时故障：不删除保存的令牌
  server.refreshError = '';
  await signIn(deps, server);
  deps.sessionArea = fakeArea();
  const realFetch = deps.fetchImpl;
  deps.fetchImpl = async (url, init) => { if (url === Plan.TOKEN_URL) throw new TypeError('offline'); return realFetch(url, init); };
  const net = await call({ type: 'xcos:ai-chat', messages: MESSAGES }, X_SENDER, deps);
  assert.equal(net.ok, false);
  assert.ok(deps.storageArea.data[Bg.XCOS_CHATGPT_SAVED], '临时故障不删除');
  deps.fetchImpl = realFetch;

  // 浏览器重启后直接退出登录：用保存的令牌吊销，并删除
  const savedRt = deps.storageArea.data[Bg.XCOS_CHATGPT_SAVED].refreshToken;
  const out = await call({ type: 'xcos:chatgpt-signout' }, EXT_PAGE, deps);
  assert.equal(out.revoked, true);
  assert.equal(out.hadSession, true);
  const revokes = server.log.filter((e) => e.url === Plan.REVOKE_URL);
  assert.equal(revokes.length, 1);
  assert.equal(revokes[0].form.token, savedRt);
  assert.ok(!(Bg.XCOS_CHATGPT_SAVED in deps.storageArea.data));
  assert.equal((await call({ type: 'xcos:ai-status' }, X_SENDER, deps)).chatgpt.signedIn, false);

  // 「换用其他账号」也删除保存的令牌
  await signIn(deps, server);
  assert.ok(deps.storageArea.data[Bg.XCOS_CHATGPT_SAVED]);
  await call({ type: 'xcos:chatgpt-signout', forget: true }, EXT_PAGE, deps);
  assert.ok(!(Bg.XCOS_CHATGPT_SAVED in deps.storageArea.data));
});

/* ---------- 在 ChatGPT 设置里断开本应用之后 ---------- */

test('应用注册被拒（invalid_client）时提示重新注册；未登录时也能忘记应用注册，下次登录重新注册', async () => {
  const pending = { state: 's', redirectUri: 'http://127.0.0.1:1455/auth/callback', clientId: 'oaiapp_old', isNew: false };
  const r1 = Plan.parseCallbackUrl('http://127.0.0.1:1455/auth/callback?error=invalid_client&state=s', pending);
  assert.equal(r1.error.code, 'client_rejected');
  assert.match(r1.error.message, /重新注册应用/);
  const r2 = Plan.parseCallbackUrl('http://127.0.0.1:1455/auth/callback?error=invalid_client&state=s', Object.assign({}, pending, { isNew: true, clientId: 'dynamic_agent_client' }));
  assert.equal(r2.error.code, 'authorize_error', '首次注册时不提示重新注册');
  assert.equal(Plan.parseCallbackUrl('http://127.0.0.1:1455/auth/callback?error=access_denied&state=s', pending).error.code, 'access_denied');

  const server = fakeOpenAI();
  const deps = makeDeps(server);
  await signIn(deps, server);
  const hostId = deps.storageArea.data[Bg.XCOS_CHATGPT_KEY].hostId;
  await call({ type: 'xcos:chatgpt-signout' }, EXT_PAGE, deps);

  // 用户在 ChatGPT 设置里断开了本应用：用旧 client_id 换取令牌被拒
  server.exchangeError = 'invalid_client';
  const again = await signIn(deps, server);
  assert.equal(again.done.code, 'client_rejected');
  assert.match(again.done.error, /重新注册应用/);
  let st = await call({ type: 'xcos:ai-status' }, EXT_PAGE, deps);
  assert.equal(st.chatgpt.signedIn, false);
  assert.equal(st.chatgpt.registered, true);
  assert.match(st.chatgpt.lastError, /重新注册应用/);

  // 未登录时「重新注册应用」：不发吊销请求，只忘记注册（保留本机标识）
  const revokesBefore = server.log.filter((e) => e.url === Plan.REVOKE_URL).length;
  const forgot = await call({ type: 'xcos:chatgpt-signout', forget: true }, EXT_PAGE, deps);
  assert.deepEqual(forgot, { ok: true, hadSession: false, revoked: false, revokeError: '' });
  assert.equal(server.log.filter((e) => e.url === Plan.REVOKE_URL).length, revokesBefore);
  assert.deepEqual(deps.storageArea.data[Bg.XCOS_CHATGPT_KEY], { hostId });
  st = await call({ type: 'xcos:ai-status' }, EXT_PAGE, deps);
  assert.equal(st.chatgpt.registered, false);

  // 下次登录重新动态注册
  server.exchangeError = '';
  const fresh = await signIn(deps, server);
  assert.equal(fresh.done.ok, true, fresh.done.error);
  const q = new URL(deps.tabsLog.created[deps.tabsLog.created.length - 1].url).searchParams;
  assert.equal(q.get('client_id'), 'dynamic_agent_client');
  assert.equal(q.get('agent_name_hint'), 'X Creator OS');
  assert.equal(q.get('ext_agent_host_id'), hostId, '本机标识不变');

  // 续期时被拒为 invalid_client：不删除令牌（可能是暂时的），访问令牌未过期时照常使用，同时提示重新注册
  deps.sessionArea.data[Bg.XCOS_CHATGPT_TOKENS].expiresAt = Date.now() + 10_000;
  server.refreshError = 'invalid_client';
  const stillValid = await call({ type: 'xcos:ai-chat', messages: MESSAGES }, X_SENDER, deps);
  assert.equal(stillValid.ok, true, stillValid.error);
  assert.ok(deps.sessionArea.data[Bg.XCOS_CHATGPT_TOKENS]);
  assert.match((await call({ type: 'xcos:ai-status' }, EXT_PAGE, deps)).chatgpt.lastError, /重新注册应用/);
  deps.sessionArea.data[Bg.XCOS_CHATGPT_TOKENS].expiresAt = Date.now() - 1000;
  const expired = await call({ type: 'xcos:ai-chat', messages: MESSAGES }, X_SENDER, deps);
  assert.equal(expired.ok, false);
  assert.match(expired.error, /重新注册应用/);
});
