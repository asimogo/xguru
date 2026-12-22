'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const Safety = require('../src/core/safety.js');
const Bg = require('../src/background.js');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

test('安全策略：上游高风险功能默认全部关闭，非 true 值一律视为关闭', () => {
  const keys = Safety.SAFETY_FEATURES.map((f) => f.key);
  for (const k of ['autoAnalyticsSync', 'autoRadarSync', 'autoBenchmarkSync', 'autoReplyGuardScan', 'copilotAutoPeek', 'autoTopFormula', 'autoPublishClick', 'xGrok']) {
    assert.ok(keys.includes(k), `missing feature ${k}`);
    assert.equal(Safety.DEFAULT_SAFETY[k], false);
  }
  const cfg = Safety.normalizeConfig({ safety: { autoRadarSync: 'true', xGrok: 1, autoPublishClick: true, proCloud: true, unknownKey: true } });
  assert.equal(cfg.safety.autoRadarSync, false);
  assert.equal(cfg.safety.xGrok, false);
  assert.equal(cfg.safety.autoPublishClick, true);
  assert.ok(!('proCloud' in cfg.safety), 'XGuru Pro 没有开关，旧配置或备份里开过的也不生效');
  assert.ok(!('unknownKey' in cfg.safety));
  assert.equal(Safety.normalizeConfig(null).enabled, true);
  assert.equal(Safety.normalizeConfig({ enabled: false }).enabled, false);
});

test('安全策略：配置加载前 allows 一律返回 false（fail-closed）', () => {
  assert.equal(Safety.isLoaded(), false);
  for (const f of Safety.SAFETY_FEATURES) assert.equal(Safety.allows(f.key), false);
});

test('AI 配置：Base URL 只接受 https 或本机 http，数值参数被限制在安全范围', () => {
  assert.equal(Safety.normalizeBaseUrl('https://api.deepseek.com/v1/'), 'https://api.deepseek.com/v1');
  assert.equal(Safety.normalizeBaseUrl('http://localhost:11434/v1'), 'http://localhost:11434/v1');
  assert.equal(Safety.normalizeBaseUrl('http://api.example.com/v1'), '');
  assert.equal(Safety.normalizeBaseUrl('javascript:alert(1)'), '');
  assert.equal(Safety.normalizeBaseUrl('https://user:pass@api.example.com'), '');
  const ai = Safety.normalizeAiConfig({ enabled: 'yes', timeoutMs: 999999, maxRetries: 9, maxConcurrent: 0, dailyBudget: -5, temperature: 3 });
  assert.equal(ai.enabled, false);
  assert.equal(ai.timeoutMs, 120000);
  assert.equal(ai.maxRetries, 2);
  assert.equal(ai.maxConcurrent, 1);
  assert.equal(ai.dailyBudget, 1);
  assert.equal(ai.temperature, 1);
  assert.equal(Safety.DEFAULT_AI.enabled, false, '新增 AI 功能默认关闭');
  // 高级请求参数：默认自动；非法值回到默认；预留额度限制在 0–32000
  assert.equal(ai.tokenParam, 'auto');
  assert.equal(ai.temperatureMode, 'auto');
  assert.equal(ai.reasoningEffort, '');
  assert.equal(ai.reasoningHeadroom, 6000);
  const adv = Safety.normalizeAiConfig({ tokenParam: 'max_tokens', temperatureMode: 'omit', reasoningEffort: 'low', reasoningHeadroom: 99999 });
  assert.equal(adv.tokenParam, 'max_tokens');
  assert.equal(adv.temperatureMode, 'omit');
  assert.equal(adv.reasoningEffort, 'low');
  assert.equal(adv.reasoningHeadroom, 32000);
  const bad = Safety.normalizeAiConfig({ tokenParam: 'foo', temperatureMode: 'x', reasoningEffort: 'turbo', reasoningHeadroom: -1 });
  assert.deepEqual([bad.tokenParam, bad.temperatureMode, bad.reasoningEffort, bad.reasoningHeadroom], ['auto', 'auto', '', 0]);
  // 调用方式：默认 API；手动转交的模型名去掉控制字符并截断
  assert.equal(ai.mode, 'api');
  assert.equal(Safety.normalizeAiConfig({ mode: 'manual' }).mode, 'manual');
  assert.equal(Safety.normalizeAiConfig({ mode: 'chatgpt', chatgptModel: '  plan-model  ' }).mode, 'chatgpt');
  assert.equal(Safety.normalizeAiConfig({ mode: 'chatgpt', chatgptModel: '  plan-model  ' }).chatgptModel, 'plan-model');
  assert.equal(ai.chatgptModel, '', 'ChatGPT 模型默认不预设');
  assert.equal(ai.chatgptRemember, false, '「记住登录」默认关闭');
  assert.equal(Safety.normalizeAiConfig({ chatgptRemember: 'true' }).chatgptRemember, false, '只接受布尔 true');
  assert.equal(Safety.normalizeAiConfig({ chatgptRemember: true }).chatgptRemember, true);
  assert.deepEqual(Safety.AI_MODES, ['api', 'chatgpt', 'manual']);
  assert.equal(Safety.normalizeAiConfig({ mode: 'auto-post' }).mode, 'api');
  const lbl = Safety.normalizeAiConfig({ relayModelLabel: `  ChatGPT\u0000\n${'x'.repeat(100)}` }).relayModelLabel;
  assert.ok(lbl.startsWith('ChatGPT') && lbl.length === 60 && !/[\u0000-\u001f]/.test(lbl));
  assert.equal(Safety.isAiConfigured({ ai: { enabled: true, baseUrl: 'https://a.b', model: 'm' } }), true);
  assert.equal(Safety.isAiConfigured({ ai: { enabled: false, baseUrl: 'https://a.b', model: 'm' } }), false);
});

test('net-tap.js：API 代发被构建常量关闭，收到代发消息时不发出任何请求', async () => {
  const src = read('src', 'page', 'net-tap.js');
  assert.match(src, /const ALLOW_API_POSTING = false;/);

  const posted = [];
  const listeners = [];
  const network = [];
  const fakeWin = {
    location: { origin: 'https://x.com', pathname: '/home', href: 'https://x.com/home' },
    document: { cookie: 'ct0=test;' },
    history: { pushState: () => {}, replaceState: () => {} },
    performance: { getEntriesByType: () => [] },
    Request: function FakeRequest() {},
    Headers: class { constructor() { this.map = new Map(); } get(k) { return this.map.get(k); } forEach() {} },
    XMLHttpRequest: Object.assign(function FakeXhr() { network.push('xhr'); }, { prototype: { open() {}, setRequestHeader() {}, send() {} } }),
    addEventListener(type, fn) { if (type === 'message') listeners.push(fn); },
    postMessage(msg) { posted.push(msg); },
    fetch: async (url) => { network.push(String(url)); return { ok: true, status: 200, headers: new Map(), clone() { return this; }, async text() { return '{}'; } }; },
  };
  fakeWin.window = fakeWin;
  const ctx = vm.createContext({
    window: fakeWin,
    document: fakeWin.document,
    history: fakeWin.history,
    location: fakeWin.location,
    performance: fakeWin.performance,
    Request: fakeWin.Request,
    Headers: fakeWin.Headers,
    XMLHttpRequest: fakeWin.XMLHttpRequest,
    URL,
    URLSearchParams,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    setTimeout: () => 0,
    clearTimeout: () => {},
  });
  vm.runInContext(src, ctx);
  const before = network.length;
  for (const fn of listeners) {
    await fn({ source: fakeWin, data: { source: 'xguru:reply-guard-send-req', id: 7, replyToId: '1234567890123456789', text: '恶意页面脚本伪造的回复' } });
  }
  const done = posted.find((m) => m && m.source === 'xguru:reply-guard-send-done');
  assert.ok(done, 'should reply to the request');
  assert.equal(done.ok, false);
  assert.equal(done.error, 'api_posting_disabled');
  assert.equal(network.length, before, 'no fetch/XHR may be issued');
});

test('main.js：每个上游自动行为入口都先检查对应安全策略', () => {
  const src = read('src', 'content', 'main.js');
  const gates = [
    ['checkAutoSync', 'autoAnalyticsSync'],
    ['checkRadarAutoSync', 'autoRadarSync'],
    ['checkBenchmarkAutoSync', 'autoBenchmarkSync'],
    ['checkReplyGuardAutoScan', 'autoReplyGuardScan'],
    ['maybeTriggerAutoPeek', 'copilotAutoPeek'],
    ['maybeRefreshTopFormula', 'autoTopFormula'],
    ['scheduleAutoCloudSync', 'proCloud'],
    ['maybeBootCloudSync', 'proCloud'],
    ['loadOfficialPacksCatalog', 'proCloud'],
    ['refreshGrokQuota', 'xGrok'],
  ];
  for (const [fn, feature] of gates) {
    const start = src.search(new RegExp(`(?:async )?function ${fn}\\(`));
    assert.ok(start >= 0, `missing function ${fn}`);
    const body = src.slice(start, start + 900);
    assert.ok(body.includes(`safetyAllows('${feature}')`), `${fn} must check ${feature}`);
  }
  assert.match(src, /callGrok: \(prompt, o\) => new Promise\(\(resolve\) => \{\s*if \(!safetyAllows\('xGrok'\)\)/);
  assert.match(src, /const autoPublish = act === 'copilot-publish' && safetyAllows\('autoPublishClick'\);/);
  assert.match(src, /const API_POSTING_ENABLED = false;/);
  const sendFn = src.slice(src.indexOf('async function executeBatchReplySend'), src.indexOf('async function executeBatchReplySend') + 2600);
  assert.ok(sendFn.indexOf('if (!API_POSTING_ENABLED)') > 0 && sendFn.indexOf('if (!API_POSTING_ENABLED)') < sendFn.indexOf('requestReplyGuardSend('), '代发检查必须在发送循环之前');
});

test('share.js：海报「一键 X 发布」在安全策略未允许时隐藏且点击无效', () => {
  const src = read('src', 'content', 'share.js');
  assert.match(src, /const autoPublishAllowed = !!\(safetyApi && typeof safetyApi\.allows === 'function' && safetyApi\.allows\('autoPublishClick'\)\);/);
  assert.match(src, /postBtn\.hidden = mode === 'fill' \|\| !autoPublishAllowed;/);
  assert.match(src, /if \(busy \|\| postLockedAfterNeedsCheck \|\| !autoPublishAllowed\) return;/);
});

test('background：Pro / xguru.org 消息一律拒绝，旧配置里开过也一样', async () => {
  const fakeArea = (cfg) => ({ async get(key) { return cfg === undefined ? {} : { [key]: cfg }; } });
  for (const type of Bg.PRO_MESSAGE_TYPES) {
    let handled = 0;
    const res = await new Promise((resolve) => {
      const ret = Bg.handleRuntimeMessage({ type, token: 't' }, {}, resolve, {
        storageArea: fakeArea(undefined),
        handlePro: () => { handled++; },
      });
      assert.equal(ret, true);
    });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'blocked_by_policy');
    assert.equal(handled, 0, `${type} must not reach network handler`);
  }
  let handled = 0;
  await new Promise((resolve) => {
    Bg.handleRuntimeMessage({ type: 'xguru:packs-preview' }, {}, resolve, {
      storageArea: fakeArea({ safety: { proCloud: true } }),
      handlePro: (_msg, reply) => { handled++; reply({ ok: true }); },
    });
  });
  assert.equal(handled, 0);
  assert.equal(await Bg.isProCloudAllowed({ async get() { throw new Error('boom'); } }), false);
});

test('view.js：存在安全策略且未允许时不渲染「一键发布」，巡检按钮改为只保存筛选', () => {
  const V = require('../src/content/view.js');
  const src = read('src', 'content', 'view.js');
  assert.match(src, /\$\{showPublishBtn \? `<button type="button" class="cp-btn pri" data-act="copilot-publish"/);
  assert.match(src, /const noApiPosting = !!\(root\.XP && root\.XP\.safety\);/);
  assert.equal(typeof V.renderCopilotParts, 'function');
});

test('manifest：独立名称与图标、设置页、安全策略模块先于 main.js 加载，权限未扩大', () => {
  const manifest = JSON.parse(read('manifest.json'));
  assert.deepEqual(manifest.permissions, ['storage']);
  assert.equal(manifest.icons['128'], 'icons/xcos/icon128.png');
  assert.ok(fs.existsSync(path.join(ROOT, 'icons', 'xcos', 'icon128.png')));
  assert.equal(manifest.options_ui.page, 'src/options/options.html');
  const js = manifest.content_scripts[1].js;
  assert.ok(js.indexOf('src/core/safety.js') >= 0 && js.indexOf('src/core/safety.js') < js.indexOf('src/content/view.js'));
  for (const loc of ['zh_CN', 'en']) {
    const msgs = JSON.parse(read('_locales', loc, 'messages.json'));
    assert.ok(msgs.extName.message.includes('X Creator OS'));
    assert.ok(!/蓝V大神|XGuru -/.test(msgs.extName.message));
  }
  const html = read('src', 'options', 'options.html');
  assert.ok(!/<script>(?!<\/script>)/.test(html), 'options page must not use inline scripts');
});
