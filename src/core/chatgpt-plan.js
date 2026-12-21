/*
 * X Creator OS · Sign in with ChatGPT（OAuth）与 ChatGPT 订阅额度调用。
 *
 * 按 OpenAI 官方文档「Token sharing for open-source apps」实现（developers.openai.com/siwc/token-sharing-open-source）：
 *  - 授权：auth.openai.com，PKCE（S256）+ state + nonce；首次用 dynamic_agent_client 动态注册，之后用签发的 client_id；
 *  - 回调：只能是 http://127.0.0.1:<端口>/auth/callback。浏览器扩展不能在本机开端口，
 *    由后台在登录标签页中截获跳转到该地址的网址（文档未覆盖这种做法），或由用户手动粘贴地址栏中的网址；
 *  - ID 令牌：按 JWKS（RS256）验签，并核对 iss、aud、exp、iat、nonce、sub；
 *  - 调用：POST https://api.openai.com/v1/responses，必须 store=false、stream=true，
 *    不发送 temperature、max_output_tokens 等文档列为不支持的字段；只有收到 response.completed 才算成功。
 *
 * 本文件只包含纯函数与可注入 fetch / crypto 的网络函数，不读写存储；令牌的保存位置由后台决定。
 */
(function (root) {
  'use strict';

  const ISSUER = 'https://auth.openai.com';
  const AUTHORIZE_URL = 'https://auth.openai.com/api/accounts/authorize';
  const TOKEN_URL = 'https://auth.openai.com/api/accounts/oauth/token';
  const REVOKE_URL = 'https://auth.openai.com/api/accounts/oauth/revoke';
  const JWKS_URL = 'https://auth.openai.com/.well-known/jwks.json';
  const RESOURCE = 'https://api.openai.com/v1';
  const API_BASE = 'https://api.openai.com/v1';
  const SCOPES = Object.freeze(['openid', 'profile', 'email', 'offline_access', 'resource.invoke', 'chatgpt.tokens.use.direct']);
  const PLAN_SCOPE = 'chatgpt.tokens.use.direct';
  const DYNAMIC_CLIENT_ID = 'dynamic_agent_client';
  const AGENT_NAME = 'X Creator OS';
  const CALLBACK_PATH = '/auth/callback';
  const USAGE_URL = 'https://chatgpt.com/settings/usage';
  const HELP_URL = 'https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites';
  /** 登录与调用需要的可选主机权限：授权服务器、API、本机回调地址（只用于读取登录标签页跳转到的网址） */
  const PERMISSION_ORIGINS = Object.freeze(['https://auth.openai.com/*', 'https://api.openai.com/*', 'http://127.0.0.1/*']);
  /** 刷新失败时表示登录已失效、需要重新登录的错误码（文档「Errors and recovery」） */
  const TERMINAL_REFRESH_ERRORS = Object.freeze(['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused']);
  const CLOCK_SKEW_SEC = 5;
  const REFRESH_LEEWAY_MS = 2 * 60 * 1000;

  function cryptoOf(c) {
    const x = c || (typeof globalThis !== 'undefined' ? globalThis.crypto : null);
    if (!x || !x.subtle || typeof x.getRandomValues !== 'function') throw Object.assign(new Error('WebCrypto 不可用'), { code: 'no_crypto' });
    return x;
  }

  function err(code, message, extra) {
    return Object.assign(new Error(message), { code }, extra || {});
  }

  /* ---------- 编码工具 ---------- */

  function b64url(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let s = '';
    for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function b64urlToBytes(str) {
    const s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
    const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
    const bin = atob(s + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function b64urlJson(str) {
    return JSON.parse(new TextDecoder().decode(b64urlToBytes(str)));
  }

  function randomToken(bytes, cryptoImpl) {
    const c = cryptoOf(cryptoImpl);
    const buf = new Uint8Array(Number(bytes) || 32);
    c.getRandomValues(buf);
    return b64url(buf);
  }

  async function pkceChallenge(verifier, cryptoImpl) {
    const c = cryptoOf(cryptoImpl);
    const digest = await c.subtle.digest('SHA-256', new TextEncoder().encode(String(verifier)));
    return b64url(new Uint8Array(digest));
  }

  /** 每台主机一个、长期不变、不含用户信息的标识（文档接受 urn:uuid: 格式） */
  function newHostId(cryptoImpl) {
    const c = cryptoOf(cryptoImpl);
    if (typeof c.randomUUID === 'function') return `urn:uuid:${c.randomUUID()}`;
    const b = new Uint8Array(16);
    c.getRandomValues(b);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    return `urn:uuid:${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  function isValidHostId(v) {
    return /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(v || ''));
  }

  function safeEqual(a, b) {
    const x = String(a || '');
    const y = String(b || '');
    if (!x || x.length !== y.length) return false;
    let r = 0;
    for (let i = 0; i < x.length; i++) r |= x.charCodeAt(i) ^ y.charCodeAt(i);
    return r === 0;
  }

  /* ---------- 授权请求与回调 ---------- */

  /** 随机选一个高位端口（文档允许每次登录使用不同的空闲端口；扩展并不真正监听它） */
  function pickLoopbackPort(rand) {
    const r = typeof rand === 'function' ? rand() : Math.random();
    return 49152 + Math.floor(r * 16000);
  }

  function redirectUriFor(port) {
    return `http://127.0.0.1:${Number(port)}${CALLBACK_PATH}`;
  }

  /**
   * 生成一次授权请求。registration = { hostId, clientId, email, emailVerified }（来自本机，不含令牌）。
   * 返回 { url, pending }：pending 由调用方暂存（只放内存会话存储），回调时用来校验。
   */
  async function startAuthorization(opts) {
    const o = opts || {};
    const reg = o.registration || {};
    if (!isValidHostId(reg.hostId)) throw err('bad_host_id', '缺少本机标识 ext_agent_host_id');
    const isNew = !reg.clientId;
    const clientId = isNew ? DYNAMIC_CLIENT_ID : String(reg.clientId);
    const redirectUri = redirectUriFor(o.port || pickLoopbackPort(o.rand));
    const state = randomToken(32, o.cryptoImpl);
    const nonce = randomToken(32, o.cryptoImpl);
    const verifier = randomToken(48, o.cryptoImpl);
    const challenge = await pkceChallenge(verifier, o.cryptoImpl);
    const q = new URLSearchParams();
    q.set('client_id', clientId);
    q.set('response_type', 'code');
    q.set('redirect_uri', redirectUri);
    q.set('scope', SCOPES.join(' '));
    q.set('resource', RESOURCE);
    q.set('state', state);
    q.set('nonce', nonce);
    q.set('code_challenge', challenge);
    q.set('code_challenge_method', 'S256');
    q.set('ext_agent_host_id', reg.hostId);
    if (isNew) q.set('agent_name_hint', AGENT_NAME);
    else if (reg.email && reg.emailVerified === true) q.set('login_hint', String(reg.email));
    return {
      url: `${AUTHORIZE_URL}?${q.toString()}`,
      pending: { state, nonce, verifier, redirectUri, clientId, isNew, hostId: reg.hostId, startedAt: Number(o.now) || Date.now() },
    };
  }

  /** 网址是否是这次登录的回调地址（同一端口、路径 /auth/callback） */
  function isCallbackUrl(url, pending) {
    if (!pending || !pending.redirectUri) return false;
    try {
      const u = new URL(String(url));
      const r = new URL(pending.redirectUri);
      return u.protocol === 'http:' && u.host === r.host && u.pathname === r.pathname;
    } catch (e) {
      return false;
    }
  }

  /**
   * 解析并校验回调网址。返回 { ok, code, clientId, scopes } 或 { ok:false, error:{ code, message } }。
   * 先核对 state；error=access_denied 时不换取令牌；新注册必须带回签发的 client_id；已注册时不得换成另一个 client_id。
   */
  /**
   * 用已签发的 client_id 登录时被拒绝为「应用无效」：多半是用户在 ChatGPT 设置里断开了本应用。
   * OpenAI 文档只说吊销登录不会删除已注册的应用、用户可在 ChatGPT 设置中断开，没有说明断开后 client_id 是否失效，所以只给出提示。
   */
  const REREGISTER_HINT = '本应用在 OpenAI 的注册可能已在 ChatGPT 设置中断开：请在设置页点「重新注册应用」后再登录';

  function isClientRejected(oauthError) {
    return oauthError === 'invalid_client' || oauthError === 'unauthorized_client';
  }

  function parseCallbackUrl(url, pending) {
    const fail = (code, message) => ({ ok: false, error: { code, message } });
    if (!isCallbackUrl(url, pending)) return fail('not_callback', '不是这次登录的回调网址（应以 http://127.0.0.1 开头，路径为 /auth/callback，端口与本次登录一致）');
    const q = new URL(String(url)).searchParams;
    if (!safeEqual(q.get('state'), pending.state)) return fail('state_mismatch', 'state 不一致：回调不属于这次登录，已忽略');
    const iss = q.get('iss');
    if (iss && iss !== ISSUER) return fail('issuer_mismatch', `回调的签发方不是 ${ISSUER}`);
    const e = q.get('error');
    if (e && !pending.isNew && isClientRejected(e)) {
      return fail('client_rejected', `授权失败：${String(e).slice(0, 60)}。${REREGISTER_HINT}`);
    }
    if (e) {
      return fail(e === 'access_denied' ? 'access_denied' : 'authorize_error', e === 'access_denied' ? '你在授权页取消了授权' : `授权失败：${String(e).slice(0, 60)}`);
    }
    const code = q.get('code');
    if (!code) return fail('no_code', '回调中没有授权码');
    const returned = q.get('client_id') || '';
    let clientId;
    if (pending.isNew) {
      if (!returned || returned === DYNAMIC_CLIENT_ID) return fail('registration_incomplete', '注册未完成：回调中没有签发的 client_id');
      clientId = returned;
    } else {
      if (returned && returned !== pending.clientId) return fail('client_mismatch', '回调中的 client_id 与本机保存的不一致，已拒绝');
      clientId = pending.clientId;
    }
    const scopes = String(q.get('scope') || '').split(/[\s+]+/).filter(Boolean);
    return { ok: true, code, clientId, scopes };
  }

  /* ---------- 令牌 ---------- */

  function parseTokenResponse(json, now) {
    const j = json && typeof json === 'object' ? json : {};
    const t = Number(now) || Date.now();
    if (!j.access_token) throw err('bad_token_response', '令牌响应中没有 access_token');
    const expiresIn = Number(j.expires_in) > 0 ? Number(j.expires_in) : 3600;
    const earliest = Number(j.earliest_refresh_at);
    return {
      accessToken: String(j.access_token),
      refreshToken: j.refresh_token ? String(j.refresh_token) : '',
      idToken: j.id_token ? String(j.id_token) : '',
      tokenType: String(j.token_type || 'Bearer'),
      expiresAt: t + expiresIn * 1000,
      // 文档未说明 earliest_refresh_at 的单位；按秒级时间戳理解，异常值忽略
      earliestRefreshAt: Number.isFinite(earliest) && earliest > 1e9 && earliest < 1e11 ? earliest * 1000 : 0,
      scopes: String(j.scope || '').split(/\s+/).filter(Boolean),
    };
  }

  function oauthErrorFrom(status, text) {
    let code = '';
    let desc = '';
    try {
      const j = JSON.parse(text || '{}');
      code = String(j.error || (j.error && j.error.code) || '');
      if (j.error && typeof j.error === 'object') code = String(j.error.code || j.error.type || '');
      desc = String(j.error_description || (j.error && j.error.message) || j.detail || '');
    } catch (e) {
      desc = String(text || '');
    }
    return { status: Number(status) || 0, code, description: desc.replace(/\s+/g, ' ').slice(0, 160) };
  }

  async function postForm(fetchImpl, url, params, signal) {
    const f = fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!f) throw err('no_fetch', 'fetch 不可用');
    const body = new URLSearchParams(params).toString();
    let res;
    try {
      res = await f(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body, signal });
    } catch (e) {
      throw err('network', '网络请求失败', { status: 0 });
    }
    const text = await res.text().catch(() => '');
    return { res, text };
  }

  /** 授权码换令牌（form 编码，无 client secret；client_id 必须是签发的那个） */
  async function exchangeCode(opts) {
    const o = opts || {};
    const { res, text } = await postForm(o.fetchImpl, TOKEN_URL, {
      grant_type: 'authorization_code',
      client_id: o.clientId,
      code: o.code,
      code_verifier: o.verifier,
      redirect_uri: o.redirectUri,
      resource: RESOURCE,
    }, o.signal);
    if (!res.ok) {
      const e = oauthErrorFrom(res.status, text);
      throw err(e.code === 'invalid_grant' ? 'invalid_grant' : 'token_exchange_failed', `换取令牌失败（HTTP ${e.status}${e.code ? ` ${e.code}` : ''}）${e.description ? `：${e.description}` : ''}`, { status: e.status, oauthError: e.code });
    }
    let json;
    try { json = JSON.parse(text); } catch (e) { throw err('bad_token_response', '令牌响应不是 JSON'); }
    return parseTokenResponse(json, o.now);
  }

  /** 刷新令牌：省略 scope 以保持原授权；terminal=true 表示需要重新登录 */
  async function refreshTokens(opts) {
    const o = opts || {};
    const { res, text } = await postForm(o.fetchImpl, TOKEN_URL, {
      grant_type: 'refresh_token',
      client_id: o.clientId,
      refresh_token: o.refreshToken,
      resource: RESOURCE,
    }, o.signal);
    if (!res.ok) {
      const e = oauthErrorFrom(res.status, text);
      const terminal = TERMINAL_REFRESH_ERRORS.includes(e.code);
      throw err(terminal ? 'refresh_terminal' : (e.code === 'invalid_client' ? 'invalid_client' : 'refresh_failed'),
        `刷新登录失败（HTTP ${e.status}${e.code ? ` ${e.code}` : ''}）`, { status: e.status, oauthError: e.code, terminal });
    }
    let json;
    try { json = JSON.parse(text); } catch (e) { throw err('bad_token_response', '令牌响应不是 JSON'); }
    const t = parseTokenResponse(json, o.now);
    if (!t.refreshToken) t.refreshToken = String(o.refreshToken || '');
    return t;
  }

  /** 是否需要刷新：快过期（2 分钟内）时刷新；未到 earliest_refresh_at 且令牌仍有效时不刷新 */
  function needsRefresh(tokens, now) {
    if (!tokens || !tokens.accessToken) return false;
    const t = Number(now) || Date.now();
    if (t >= tokens.expiresAt) return true;
    if (tokens.earliestRefreshAt && t < tokens.earliestRefreshAt) return false;
    return t >= tokens.expiresAt - REFRESH_LEEWAY_MS;
  }

  /** 吊销刷新令牌（结束可续期会话）。空 200 即成功，已失效的令牌也返回 200 */
  async function revokeRefreshToken(opts) {
    const o = opts || {};
    const { res } = await postForm(o.fetchImpl, REVOKE_URL, {
      token: o.refreshToken,
      token_type_hint: 'refresh_token',
      client_id: o.clientId,
    }, o.signal);
    if (res.ok) return { confirmed: true };
    throw err(res.status >= 500 ? 'revoke_server_error' : 'revoke_failed', `吊销失败（HTTP ${res.status}）`, { status: res.status });
  }

  function hasPlanScope(scopes) {
    return Array.isArray(scopes) && scopes.includes(PLAN_SCOPE);
  }

  /* ---------- ID 令牌校验（RS256 + JWKS） ---------- */

  async function fetchJwks(fetchImpl, signal) {
    const f = fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!f) throw err('no_fetch', 'fetch 不可用');
    let res;
    try {
      res = await f(JWKS_URL, { method: 'GET', headers: { accept: 'application/json' }, signal });
    } catch (e) {
      throw err('network', '获取签名公钥失败（网络）');
    }
    if (!res.ok) throw err('jwks_failed', `获取签名公钥失败（HTTP ${res.status}）`);
    const j = await res.json().catch(() => null);
    if (!j || !Array.isArray(j.keys)) throw err('jwks_failed', '签名公钥格式不正确');
    return j.keys;
  }

  function rsaModulusBits(n) {
    try {
      const bytes = b64urlToBytes(n);
      let i = 0;
      while (i < bytes.length && bytes[i] === 0) i++;
      if (i >= bytes.length) return 0;
      return (bytes.length - i - 1) * 8 + (32 - Math.clz32(bytes[i]));
    } catch (e) {
      return 0;
    }
  }

  function rsaExponentOk(e) {
    try {
      const bytes = b64urlToBytes(e);
      let v = 0;
      for (const b of bytes) v = v * 256 + b;
      return v >= 3 && v % 2 === 1;
    } catch (x) {
      return false;
    }
  }

  /**
   * 校验 ID 令牌：只用配置的 JWKS（不信任令牌里给的地址），要求 alg=RS256 与 kid；
   * 核对签名、iss、aud（含 azp）、exp、iat、nonce、sub、sid。返回 { ok, claims } 或 { ok:false, error }。
   */
  async function verifyIdToken(idToken, opts) {
    const o = opts || {};
    const fail = (message) => ({ ok: false, error: message });
    const parts = String(idToken || '').split('.');
    if (parts.length !== 3) return fail('ID 令牌格式不正确');
    let header;
    let claims;
    try {
      header = b64urlJson(parts[0]);
      claims = b64urlJson(parts[1]);
    } catch (e) {
      return fail('ID 令牌无法解析');
    }
    if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) return fail('ID 令牌必须是带 kid 的 RS256 签名');
    const jwk = (o.jwks || []).find((k) => k && k.kid === header.kid);
    if (!jwk) return fail('找不到对应的签名公钥（kid）');
    if (jwk.kty !== 'RSA' || (jwk.alg && jwk.alg !== 'RS256') || (jwk.use && jwk.use !== 'sig')) return fail('签名公钥类型不符');
    if (rsaModulusBits(jwk.n) < 2048 || !rsaExponentOk(jwk.e)) return fail('签名公钥强度不足');
    const c = cryptoOf(o.cryptoImpl);
    let valid = false;
    try {
      const key = await c.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
      valid = await c.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    } catch (e) {
      valid = false;
    }
    if (!valid) return fail('ID 令牌签名无效');
    const nowSec = Math.floor((Number(o.now) || Date.now()) / 1000);
    if (claims.iss !== ISSUER) return fail('ID 令牌签发方不符');
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!o.clientId || !aud.includes(o.clientId)) return fail('ID 令牌的受众不是本应用');
    if ((aud.length > 1 || claims.azp !== undefined) && claims.azp !== o.clientId) return fail('ID 令牌的 azp 不是本应用');
    if (!Number.isFinite(claims.exp) || claims.exp + CLOCK_SKEW_SEC < nowSec) return fail('ID 令牌已过期');
    if (!Number.isFinite(claims.iat) || claims.iat - CLOCK_SKEW_SEC > nowSec) return fail('ID 令牌签发时间不正确');
    if (claims.exp < claims.iat) return fail('ID 令牌有效期不正确');
    if (!safeEqual(claims.nonce, o.nonce)) return fail('ID 令牌 nonce 不符');
    if (typeof claims.sub !== 'string' || !claims.sub) return fail('ID 令牌缺少 sub');
    if (claims.sid !== undefined && (typeof claims.sid !== 'string' || !claims.sid)) return fail('ID 令牌的 sid 不正确');
    const email = typeof claims.email === 'string' ? claims.email.slice(0, 200) : '';
    return { ok: true, claims: { sub: claims.sub, email, emailVerified: !!email && claims.email_verified === true, exp: claims.exp } };
  }

  /* ---------- 模型列表 ---------- */

  /** GET /v1/models 的返回：models[] 中 visibility=list 的项，保持服务端顺序；slug 作为 model，display_name 用于显示 */
  function parseModelList(json) {
    const j = json && typeof json === 'object' ? json : {};
    const out = [];
    const seen = new Set();
    if (Array.isArray(j.models)) {
      for (const m of j.models) {
        if (!m || m.visibility !== 'list') continue;
        const id = String(m.slug || '').trim().slice(0, 120);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push({ id, name: String(m.display_name || id).slice(0, 120) });
      }
    }
    return out.slice(0, 200);
  }

  /* ---------- Responses 流式调用 ---------- */

  /**
   * 构造请求体：system 消息放进 instructions（文档：input 中不能有 system 角色），user 消息放进 input 数组；
   * store=false、stream=true；不发送 temperature、max_output_tokens 等不支持的字段。
   * reasoning 与 text.format 文档未列为支持或不支持：只在用户选择推理强度 / 开启 JSON 模式时发送，被拒时另行处理。
   */
  /** JSON 模式下 OpenAI 要求 input 中（instructions 不算）出现「json」一词；没有时追加这一句 */
  const JSON_HINT = '请只输出 JSON 对象。';

  function buildResponsesBody(o) {
    const msgs = Array.isArray(o.messages) ? o.messages : [];
    const instructions = msgs.filter((m) => m && m.role === 'system').map((m) => String(m.content || '')).join('\n\n');
    const input = msgs.filter((m) => m && m.role === 'user').map((m) => ({ role: 'user', content: String(m.content || '') }));
    const body = { model: String(o.model || ''), input, store: false, stream: true };
    if (instructions) body.instructions = instructions;
    if (o.reasoningEffort) body.reasoning = { effort: String(o.reasoningEffort) };
    if (o.jsonMode) {
      body.text = { format: { type: 'json_object' } };
      if (!input.some((m) => /json/i.test(m.content))) input.push({ role: 'user', content: JSON_HINT });
    }
    return body;
  }

  /** 解析一个 SSE 事件块（以空行分隔）；返回 data 解析后的对象（没有 type 时用 event: 行补上） */
  function parseSseBlock(block) {
    let event = '';
    const data = [];
    for (const line of String(block).split(/\r?\n/)) {
      if (!line || line.startsWith(':')) continue;
      const i = line.indexOf(':');
      const field = i < 0 ? line : line.slice(0, i);
      const value = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '');
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
    }
    if (!data.length) return null;
    const raw = data.join('\n');
    if (raw === '[DONE]') return { type: '[DONE]' };
    let obj;
    try { obj = JSON.parse(raw); } catch (e) { return { type: 'unparsable', raw: raw.slice(0, 200) }; }
    if (obj && typeof obj === 'object' && !obj.type && event) obj.type = event;
    return obj;
  }

  /** 读完整个事件流，逐个回调；返回是否正常读到结尾 */
  async function readSse(body, onEvent) {
    if (!body) throw err('bad_response', '响应没有内容');
    const decoder = new TextDecoder();
    let buf = '';
    const handle = (chunk) => {
      buf += chunk;
      let idx;
      while ((idx = buf.search(/\r?\n\r?\n/)) >= 0) {
        const block = buf.slice(0, idx);
        buf = buf.slice(idx).replace(/^\r?\n\r?\n/, '');
        const ev = parseSseBlock(block);
        if (ev && onEvent(ev) === false) return false;
      }
      return true;
    };
    if (typeof body.getReader === 'function') {
      const reader = body.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (handle(decoder.decode(value, { stream: true })) === false) {
          try { await reader.cancel(); } catch (e) { /* 忽略 */ }
          return;
        }
      }
    } else if (typeof body === 'string') {
      handle(body);
    } else if (body[Symbol.asyncIterator]) {
      for await (const chunk of body) {
        if (handle(typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true })) === false) return;
      }
    }
    if (buf.trim()) {
      const ev = parseSseBlock(buf);
      if (ev) onEvent(ev);
    }
  }

  /** 从 response.completed 的 response.output 中取文本（没有收到增量事件时兜底） */
  function outputTextOf(response) {
    const out = response && Array.isArray(response.output) ? response.output : [];
    const parts = [];
    for (const item of out) {
      const content = item && Array.isArray(item.content) ? item.content : [];
      for (const c of content) if (c && c.type === 'output_text' && typeof c.text === 'string') parts.push(c.text);
    }
    return parts.join('');
  }

  /** 把 ChatGPT 订阅额度相关的错误码映射为界面可用的说明（文档「Errors and recovery」） */
  const PLAN_ERRORS = Object.freeze({
    subscription_sharing_usage_limit_exceeded: { code: 'chatgpt_usage_limit', retry: false, message: 'Usage limit reached：ChatGPT 订阅额度或本应用的用量上限已用完。请在 ChatGPT 设置中查看用量（Manage usage）；这里不会改用其他计费方式。' },
    subscription_sharing_user_not_eligible: { code: 'chatgpt_not_eligible', retry: false, message: '当前 ChatGPT 账号或工作区不能在本应用使用订阅额度（可能是套餐、工作区设置或地区限制）。可改用 API Key 或手动转交。' },
    subscription_sharing_usage_unavailable: { code: 'chatgpt_unavailable', retry: true, message: 'ChatGPT 订阅额度暂时不可用，请稍后再试。' },
    subscription_sharing_user_unavailable: { code: 'chatgpt_unavailable', retry: true, message: 'ChatGPT 账号状态暂时不可用，请稍后再试。' },
    subscription_sharing_unsupported_capability: { code: 'chatgpt_unsupported', retry: false, message: '请求中包含订阅额度调用不支持的参数。' },
    subscription_sharing_route_not_supported: { code: 'chatgpt_route', retry: false, message: '订阅额度只支持 POST /v1/responses。' },
    subscription_sharing_invalid_user: { code: 'chatgpt_auth', retry: false, message: 'ChatGPT 登录凭证无效，需要重新登录。' },
    chatpass_v2_scope_not_authorized: { code: 'chatgpt_scope', retry: false, message: '登录时没有授权使用 ChatGPT 订阅额度，请重新登录并同意授权。' },
    chatpass_v2_invalid_authorization_context: { code: 'chatgpt_scope', retry: false, message: 'ChatGPT 授权状态无效，请重新登录。' },
  });

  function planErrorFromBody(status, text) {
    let code = '';
    let param = '';
    let message = '';
    try {
      const j = JSON.parse(text || '{}');
      if (j && j.error && typeof j.error === 'object') {
        code = String(j.error.code || '');
        param = String(j.error.param || '');
        message = String(j.error.message || '');
      } else if (j && j.detail) {
        message = String(typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail));
      }
    } catch (e) {
      message = String(text || '');
    }
    return { status: Number(status) || 0, code, param, message: message.replace(/\s+/g, ' ').slice(0, 200) };
  }

  function planError(info, requestId) {
    const known = PLAN_ERRORS[info.code];
    const suffix = requestId ? `（请求 ID ${String(requestId).slice(0, 80)}）` : '';
    if (known) return err(known.code, `${known.message}${info.param ? `［${info.param}］` : ''}${suffix}`, { status: info.status, planCode: info.code, param: info.param, retryable: known.retry, requestId: requestId || '' });
    let code = info.status === 200 ? 'model_error' : 'http_error';
    if (info.status === 401) code = 'chatgpt_auth';
    else if (info.status === 403) code = 'chatgpt_forbidden';
    else if (info.status === 404) code = 'not_found';
    else if (info.status === 429) code = 'rate_limited';
    else if (info.status >= 500) code = 'server_error';
    // 事件流中的错误（HTTP 200）不写状态码，避免误以为请求成功
    const head = info.status === 200 ? `OpenAI 拒绝了请求${info.code ? `（${info.code}）` : ''}` : `请求失败（HTTP ${info.status}${info.code ? ` ${info.code}` : ''}）`;
    return err(code, `${head}${info.message ? `：${info.message}` : ''}${suffix}`, { status: info.status, planCode: info.code, param: info.param, retryable: info.status === 503 || info.status >= 500, requestId: requestId || '' });
  }

  function isTextParam(p) {
    return /^text(\.|$)|format|json/i.test(String(p || ''));
  }

  /** 是否是 JSON 输出格式（text.format）被拒：按参数名或错误说明判断 */
  function isJsonFormatError(info) {
    return isTextParam(info.param) || /text\.format|json_object|response_format|'json'/i.test(String(info.message || ''));
  }

  function isReasoningParam(p) {
    return /reasoning/i.test(String(p || ''));
  }

  /**
   * 用 ChatGPT 订阅额度调用 POST /v1/responses（流式）。
   * opts: { fetchImpl, getAccessToken():Promise<string>, onAuthFailure():Promise<void>, model, messages, reasoningEffort, jsonMode,
   *         timeoutMs, totalTimeoutMs, maxRetries, signal, onAttempt, sleep, backoff }
   * 只在收到 response.completed 时返回成功；错误不含令牌。
   * totalTimeoutMs（可选）：包括重试在内的总时限；剩余不到 15 秒时不再重试（长输出用，见 background.js）。
   */
  async function runResponses(opts) {
    const o = opts || {};
    const fetchImpl = o.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchImpl) throw err('no_fetch', 'fetch 不可用');
    if (typeof o.getAccessToken !== 'function') throw err('chatgpt_signed_out', '尚未用 ChatGPT 账号登录');
    const maxRetries = Math.max(0, Math.min(2, Number(o.maxRetries) || 0));
    const timeoutMs = Math.max(1000, Number(o.timeoutMs) || 60000);
    const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    const backoff = o.backoff || ((attempt) => Math.min(8000, 800 * Math.pow(2, attempt)));
    let jsonMode = !!o.jsonMode;
    let authRetried = false;
    let attempt = 0;
    let lastErr = null;

    const startedAt = Date.now();
    const totalMs = Number(o.totalTimeoutMs) > 0 ? Number(o.totalTimeoutMs) : 0;

    while (attempt <= maxRetries) {
      if (o.signal && o.signal.aborted) throw err('aborted', '已取消');
      let attemptMs = timeoutMs;
      if (totalMs) {
        const left = totalMs - (Date.now() - startedAt);
        if (lastErr && left < 15000) throw lastErr;
        attemptMs = Math.max(1000, Math.min(timeoutMs, left));
      }
      const token = await o.getAccessToken();
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, attemptMs);
      const onAbort = () => controller.abort();
      if (o.signal) o.signal.addEventListener('abort', onAbort, { once: true });
      const cleanup = () => {
        clearTimeout(timer);
        if (o.signal) o.signal.removeEventListener('abort', onAbort);
      };
      const abortedErr = () => (o.signal && o.signal.aborted
        ? err('aborted', '已取消')
        : (timedOut ? err('timeout', `请求超时（${Math.round(attemptMs / 1000)} 秒）`, { status: 0, retryable: true }) : null));
      if (typeof o.onAttempt === 'function') await o.onAttempt({ attempt, jsonMode });
      let res;
      try {
        res = await fetchImpl(`${API_BASE}/responses`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'text/event-stream' },
          body: JSON.stringify(buildResponsesBody({ model: o.model, messages: o.messages, reasoningEffort: o.reasoningEffort, jsonMode })),
          signal: controller.signal,
        });
      } catch (e) {
        cleanup();
        const a = abortedErr();
        if (a && a.code === 'aborted') throw a;
        lastErr = a || err('network', '网络请求失败', { status: 0, retryable: true });
        if (attempt < maxRetries) { await sleep(backoff(attempt)); attempt++; continue; }
        throw lastErr;
      }
      const requestId = res.headers && typeof res.headers.get === 'function' ? (res.headers.get('x-request-id') || '') : '';

      if (!res.ok) {
        cleanup();
        const info = planErrorFromBody(res.status, await res.text().catch(() => ''));
        if (info.status === 400 && info.code === 'subscription_sharing_unsupported_capability') {
          if (jsonMode && isTextParam(info.param)) { jsonMode = false; continue; }
          if (o.reasoningEffort && isReasoningParam(info.param)) {
            throw err('unsupported_reasoning_effort', `订阅额度调用不接受推理强度「${o.reasoningEffort}」：请在设置页「AI 模型」改为「模型默认」`, { status: 400, param: info.param, requestId });
          }
        }
        if (info.status === 400 && jsonMode && isJsonFormatError(info)) { jsonMode = false; continue; }
        if (info.status === 401 && !authRetried && typeof o.onAuthFailure === 'function') {
          authRetried = true;
          await o.onAuthFailure();
          continue;
        }
        lastErr = planError(info, requestId);
        if (lastErr.retryable && attempt < maxRetries) { await sleep(backoff(attempt)); attempt++; continue; }
        throw lastErr;
      }

      // 读取事件流，直到终止事件
      const textParts = [];
      let completed = null;
      let failure = null;
      let failureInfo = null;
      try {
        await readSse(res.body, (ev) => {
          const type = ev && ev.type;
          if (type === 'response.output_text.delta' && typeof ev.delta === 'string') textParts.push(ev.delta);
          else if (type === 'response.completed') { completed = ev.response || {}; return false; }
          else if (type === 'response.failed') {
            const e = (ev.response && ev.response.error) || {};
            failureInfo = { status: 200, code: String(e.code || ''), param: String(e.param || ''), message: String(e.message || '') };
            failure = planError(failureInfo, requestId);
            return false;
          } else if (type === 'response.incomplete') {
            const reason = ev.response && ev.response.incomplete_details && ev.response.incomplete_details.reason;
            failure = err('incomplete', `模型没有完成输出（${String(reason || '原因未知').slice(0, 60)}）`, { status: 200, requestId });
            return false;
          } else if (type === 'error') {
            const e = ev.error || ev;
            failureInfo = { status: 200, code: String(e.code || ''), param: String(e.param || ''), message: String(e.message || '') };
            failure = planError(failureInfo, requestId);
            return false;
          }
          return true;
        });
      } catch (e) {
        cleanup();
        const a = abortedErr();
        if (a && a.code === 'aborted') throw a;
        lastErr = a || err('stream_interrupted', '事件流中断', { status: 0, retryable: true, requestId });
        if (attempt < maxRetries) { await sleep(backoff(attempt)); attempt++; continue; }
        throw lastErr;
      }
      cleanup();
      // JSON 输出格式在流中被拒：改为普通文本再试一次（结果仍做结构校验；不占失败重试次数）
      if (failure && jsonMode && failureInfo && isJsonFormatError(failureInfo)) { jsonMode = false; continue; }
      if (failure) {
        lastErr = failure;
        if (failure.retryable && attempt < maxRetries) { await sleep(backoff(attempt)); attempt++; continue; }
        throw failure;
      }
      if (!completed) {
        const a = abortedErr();
        if (a && a.code === 'aborted') throw a;
        lastErr = a || err('stream_interrupted', '事件流在完成前结束，未采用结果', { status: 0, retryable: true, requestId });
        if (attempt < maxRetries) { await sleep(backoff(attempt)); attempt++; continue; }
        throw lastErr;
      }
      const text = textParts.join('') || outputTextOf(completed);
      if (!text) throw err('empty', '模型返回内容为空', { requestId });
      const usage = completed.usage || {};
      return {
        text,
        model: String(completed.model || o.model || ''),
        attempts: attempt + 1,
        jsonMode,
        promptTokens: Number(usage.input_tokens) || 0,
        completionTokens: Number(usage.output_tokens) || 0,
        requestId,
      };
    }
    throw lastErr || err('unknown', '请求失败');
  }

  const api = {
    ISSUER,
    AUTHORIZE_URL,
    TOKEN_URL,
    REVOKE_URL,
    JWKS_URL,
    RESOURCE,
    API_BASE,
    SCOPES,
    PLAN_SCOPE,
    DYNAMIC_CLIENT_ID,
    AGENT_NAME,
    CALLBACK_PATH,
    USAGE_URL,
    HELP_URL,
    PERMISSION_ORIGINS,
    TERMINAL_REFRESH_ERRORS,
    PLAN_ERRORS,
    b64url,
    b64urlToBytes,
    randomToken,
    pkceChallenge,
    newHostId,
    isValidHostId,
    pickLoopbackPort,
    redirectUriFor,
    startAuthorization,
    isCallbackUrl,
    parseCallbackUrl,
    isClientRejected,
    REREGISTER_HINT,
    parseTokenResponse,
    exchangeCode,
    refreshTokens,
    needsRefresh,
    revokeRefreshToken,
    hasPlanScope,
    fetchJwks,
    verifyIdToken,
    parseModelList,
    JSON_HINT,
    buildResponsesBody,
    parseSseBlock,
    readSse,
    runResponses,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { chatgptPlan: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
