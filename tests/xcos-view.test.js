'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const XV = require('../src/content/xcos-view.js');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

const EV = {
  source: 'ai',
  overallScore: 94,
  rawScore: 94,
  tier: 'high',
  recommendedAction: 'PRIORITY_REPLY',
  aiRecommendedAction: 'PRIORITY_REPLY',
  alternativeActions: ['QUOTE'],
  dimensionScores: {
    relevance: { score: 95, reason: '核心赛道', weight: 30 },
    audience: { score: 90, reason: '受众', weight: 25 },
    originality: { score: 90, reason: '增量', weight: 20 },
    propagation: { score: 40, reason: '流量', weight: 15 },
    timing: { score: 95, reason: '时机', weight: 10 },
  },
  reasons: ['<img src=x onerror=alert(1)>'],
  originalAngles: [{ title: '角度<b>', infoGain: '增量 & 数据', format: 'reply' }],
  contentPotential: 'article',
  researchAuthor: true,
  researchAuthorReason: '长期输出',
  followUpTopic: '得房率',
  evidence: [],
  missingInformation: ['作者背景'],
  risks: [],
  requiresFactCheck: false,
  confidence: 0.82,
  needsHumanJudgment: false,
  adjustments: [],
  model: 'm',
  strategyVersion: 3,
  evaluatedAt: Date.UTC(2026, 11, 19),
};

const FACTS = {
  id: '1',
  authorHandle: 'someone',
  authorFollowers: null,
  views: null,
  likes: 3,
  replies: null,
  retweets: null,
  bookmarks: null,
  createdAt: null,
  contentKind: 'post',
  source: 'graphql',
};

test('徽章：没有初筛分时显示「赛道 …」，虚线样式，不叫「初筛」', () => {
  const m = XV.badgeModel({ configured: true, screen: { level: 'core' }, status: 'idle' });
  assert.equal(m.isLocal, true);
  assert.equal(m.cls, 'c-yellow');
  assert.deepEqual(m.segments, ['赛道 核心']);
  assert.ok(!/战略 \d/.test(m.segments.join('')), '初筛结果不能显示成战略分');
  assert.equal(XV.badgeModel({ configured: true, screen: { level: 'risk' } }).cls, 'c-red');
  assert.equal(XV.badgeModel({ configured: true, screen: { level: 'none' } }).cls, 'c-gray');
  assert.deepEqual(XV.badgeModel({ configured: false }).segments, ['战略 未配置']);
  assert.ok(XV.badgeModel({ configured: true, screen: { level: 'core' }, status: 'loading' }).segments.includes('战略 分析中…'));
});

test('徽章：时间线初筛分取代赛道命中；AI 评估、分析中与风险优先；一直是虚线', () => {
  const mark = { label: '初筛 85 · A', tip: '命中越南', top: true };
  const b = (o) => XV.badgeModel(Object.assign({ configured: true, screen: { level: 'none' }, status: 'idle', mark }, o));
  assert.deepEqual([b().segments, b().isLocal, b().cls], [['初筛 85 · A'], true, 'c-blue']);
  assert.match(b().title, /命中越南\n赛道 未命中\n[^\n]*不是 AI 评分/);
  assert.equal(b({ mark: Object.assign({}, mark, { top: false }) }).cls, 'c-gray');
  const risk = b({ screen: { level: 'risk' } });
  assert.deepEqual([risk.segments, risk.cls], [['风险'], 'c-red']);
  assert.match(risk.title, /初筛 85 · A/);
  const done = b({ evaluation: EV, screen: { level: 'risk' } });
  assert.deepEqual([done.segments, done.isLocal], [['战略 94', '优先回复'], false]);
  assert.deepEqual(b({ status: 'loading' }).segments, ['战略 分析中…']);
  assert.deepEqual(b({ status: 'error' }).segments, ['初筛 85 · A', '分析失败']);
  assert.deepEqual(b({ configured: false, screen: null }).segments, ['初筛 85 · A']);
  assert.match(b({ configured: false, screen: null }).title, /还没有战略配置/);
  assert.notEqual(b().key, b({ mark: Object.assign({}, mark, { tip: '命中关税' }) }).key, '理由变了，悬停文字要跟着更新');
  const panel = XV.renderPanel({ configured: true, strategy: {}, facts: FACTS, screen: { level: 'none' }, mark: { label: '初筛 85 · A', tip: '<b>\n命中越南' } });
  assert.ok(panel.includes('初筛 85 · A') && panel.includes('命中越南') && panel.includes('赛道 未命中') && !panel.includes('<b>'));
});

test('徽章：AI 评估显示「战略 ｜ 行动」，颜色按档位', () => {
  const m = XV.badgeModel({ configured: true, evaluation: EV });
  assert.equal(m.isLocal, false);
  assert.equal(m.cls, 'c-green');
  assert.deepEqual(m.segments, ['战略 94', '优先回复']);
  assert.equal(XV.badgeModel({ configured: true, evaluation: Object.assign({}, EV, { tier: 'medium', recommendedAction: 'REPLY' }) }).cls, 'c-yellow');
  assert.equal(XV.badgeModel({ configured: true, evaluation: Object.assign({}, EV, { tier: 'observe', recommendedAction: 'OBSERVE' }) }).cls, 'c-gray');
  assert.equal(XV.badgeModel({ configured: true, evaluation: Object.assign({}, EV, { tier: 'skip', recommendedAction: 'SKIP' }) }).cls, 'c-red');
  assert.ok(XV.badgeModel({ configured: true, evaluation: Object.assign({}, EV, { needsHumanJudgment: true }) }).segments.includes('优先回复?'));
  assert.equal(XV.renderBadgeInner({ segments: ['<x>'] }), '<span>&lt;x&gt;</span>');
});

test('面板：三种来源分开标注；AI 文本全部转义；未知指标显示「未知」', () => {
  const html = XV.renderPanel({
    configured: true,
    strategy: { accountHandle: 'ArchAsset', stageLabel: 'A. 冷启动', version: 3 },
    facts: FACTS,
    screen: { level: 'core', matchedTracks: [{ name: '住宅产品', tier: 'core', keywords: ['户型'] }], flags: [] },
    evaluation: EV,
    status: 'done',
    viral: null,
  });
  assert.ok(html.includes('AI 评估'));
  assert.ok(html.includes('本地初筛 · 规则'));
  assert.ok(html.includes('X 公开数据'));
  assert.ok(!html.includes('<img src=x'), 'AI 理由必须转义');
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('角度&lt;b&gt;'));
  assert.ok(html.includes('未知'));
  assert.ok(html.includes('值得发展为深度长文'));
  assert.ok(html.includes('建议研究作者'));
  assert.ok(html.includes('按建议：优先回复'));
  assert.ok(html.includes('标记误判'));
  assert.ok(html.includes('不会在 X 上执行任何操作'));
  assert.ok(html.includes('data-act="draft-angle" data-idx="0"'), '原创角度可打开写稿面板');
  assert.ok(html.includes('data-act="copy-angle" data-idx="0"'));
  assert.match(html, /用这个角度写稿/);
  assert.match(html, /点「开始写稿」后才会调用 AI/);
});

test('面板：未评估时显示分析按钮与数据发送范围；AI 未就绪时引导设置；失败时显示原因', () => {
  const base = { configured: true, strategy: { accountHandle: 'a', stageLabel: 'A', version: 1 }, facts: FACTS, screen: { level: 'none', matchedTracks: [], flags: [] } };
  const ready = XV.renderPanel(Object.assign({}, base, { ai: { ready: true }, sentFields: ['推文正文'] }));
  assert.ok(ready.includes('data-act="analyze"'));
  assert.ok(ready.includes('推文正文'));
  assert.ok(ready.includes('不代表语义无关'));
  const notReady = XV.renderPanel(Object.assign({}, base, { ai: { ready: false, reason: 'AI 辅助功能已关闭' } }));
  assert.ok(!notReady.includes('data-act="analyze"'));
  assert.ok(notReady.includes('去设置 AI 模型'));
  const failed = XV.renderPanel(Object.assign({}, base, { ai: { ready: true }, status: 'error', error: { message: 'AI 输出未通过结构校验', details: ['缺少 reasons'] } }));
  assert.ok(failed.includes('AI 评估失败'));
  assert.ok(failed.includes('缺少 reasons'));
  assert.ok(failed.includes('本地初筛结果不受影响'));
  assert.ok(!failed.includes('class="score"'), '失败时不展示任何分数');
  assert.ok(!failed.includes('单次超时'), '非超时错误不显示超时建议');
  const timedOut = XV.renderPanel(Object.assign({}, base, { ai: { ready: true, mode: 'chatgpt' }, status: 'error', error: { code: 'timeout', message: '请求超时（30 秒）', details: [] } }));
  assert.ok(timedOut.includes('请求超时（30 秒）') && timedOut.includes('单次超时调高') && timedOut.includes('推理强度调低'));
  assert.ok(timedOut.includes('data-act="open-options"') && timedOut.includes('data-act="analyze"'), '超时后可直接打开设置或重新分析');
  const loading = XV.renderPanel(Object.assign({}, base, { ai: { ready: true }, status: 'loading' }));
  assert.ok(loading.includes('data-act="cancel"'));
  const unconfigured = XV.renderPanel({ configured: false, handle: 'ArchAsset', presetAvailable: true });
  assert.ok(unconfigured.includes('导入觀筑先生预设'));
});

test('页内控制器：不读取 Key、不调用 X 接口、不点击 X 按钮、不与页面脚本通信', () => {
  const src = read('src', 'content', 'creator-os.js');
  assert.ok(!/storage\.local\.get\([^)]*AI_KEY/.test(src), '内容脚本不读取 API Key');
  assert.ok(!/aiKey/i.test(src.replace(/XS\.AI_KEY/g, '')), '除监听存储变化外不出现 Key');
  assert.ok(!/\bfetch\(/.test(src), '不直接发网络请求');
  assert.ok(!/XMLHttpRequest/.test(src));
  assert.ok(!/postMessage/.test(src), '不经 window.postMessage 与页面脚本通信');
  assert.ok(!/CreateTweet|FavoriteTweet|CreateRetweet|friendships|tweetButton|data-testid="(like|retweet|reply)"/.test(src), '不触发 X 的互动或发布');
  assert.ok(!/\.click\(\)/.test(src), '不模拟点击');
  assert.match(src, /attachShadow\(\{ mode: 'closed' \}\)/);
  assert.match(src, /type: 'xcos:ai-chat'/);
  assert.match(src, /type: 'xcos:ai-abort'/);
  assert.match(src, /data-xcos-badge/);
  assert.match(src, /findOwnBadge/, '每条推文只注入一个徽章');
});

test('main.js 挂钩：账号切换、时间线 JSON、推文详情 JSON、信息流装饰、路由切换', () => {
  const src = read('src', 'content', 'main.js');
  assert.match(src, /handle = h;\n\s+xcosCall\('setHandle', h\);/);
  assert.equal((src.match(/xcosCall\('ingestJson', json\)/g) || []).length, 2);
  assert.match(src, /const needXcos = !!xcosCall\('wantsTargets'\);/);
  assert.match(src, /xcosCall\('decorate', needXcos \? targets : \[\]\);/);
  assert.match(src, /xcosCall\('onRouteChange', location\.pathname\);/);
  assert.match(src, /xcosHost: \{/);
});

test('上游首次引导弹窗：点击关闭与 Esc 都持久记录，启动时在识别账号前读取', () => {
  const src = read('src', 'content', 'main.js');
  assert.match(src, /const XCOS_ONBOARD_DISMISSED_KEY = 'xcos:onboardDismissed';/);
  const clickBranch = src.slice(src.indexOf("act === 'dismiss-onboard'"), src.indexOf("act === 'celebrate-next-spirit'"));
  assert.match(clickBranch, /ui\.dismissOnboard = true;[\s\S]*persistOnboardDismissed\(\);/, '点击关闭（含「稍后再说」与背景）要持久记录');
  const escIdx = src.indexOf("ev.key === 'Escape' && ui.onboardModal");
  assert.ok(escIdx > 0);
  assert.match(src.slice(escIdx, escIdx + 300), /persistOnboardDismissed\(\);/, 'Esc 关闭要持久记录');
  const boot = src.slice(src.lastIndexOf("logEvent('info', 'boot'"));
  const readIdx = boot.indexOf('if (onboardDismissed) ui.dismissOnboard = true;');
  assert.ok(readIdx > 0 && boot.indexOf('loadOnboardDismissed()') < readIdx, '启动时读取关闭记录');
  assert.ok(readIdx < boot.indexOf('await setHandle('), '必须在识别账号（可能弹出引导）之前读取');
  assert.match(src, /changes\[XCOS_ONBOARD_DISMISSED_KEY\][\s\S]{0,200}ui\.dismissOnboard = true;/, '其他标签页关闭后本页同步');
  // 关闭记录属于 X Creator OS 数据：上游「清空数据」后仍然有效，内存状态按记录恢复
  assert.match(src, /await S\.clearAll\(\);[\s\S]{0,600}ui\.dismissOnboard = await loadOnboardDismissed\(\);/);
});

test('manifest 与设置页：脚本顺序、最小权限、设置页无内联脚本', () => {
  const manifest = JSON.parse(read('manifest.json'));
  const js = manifest.content_scripts[1].js;
  const idx = (f) => js.indexOf(f);
  for (const f of ['src/core/text-match.js', 'src/core/strategy.js', 'src/core/content-judge.js', 'src/core/decision-log.js', 'src/core/xcos-store.js', 'src/content/xcos-view.js', 'src/content/creator-os.js']) {
    assert.ok(idx(f) >= 0, `缺少 ${f}`);
  }
  assert.ok(idx('src/core/ai-brain.js') < idx('src/core/content-judge.js'));
  assert.ok(idx('src/core/text-match.js') < idx('src/core/strategy.js'));
  assert.ok(idx('src/core/strategy.js') < idx('src/core/content-judge.js'));
  assert.ok(idx('src/core/content-judge.js') < idx('src/core/decision-log.js'));
  assert.ok(idx('src/core/decision-log.js') < idx('src/core/xcos-store.js'));
  assert.ok(idx('src/content/main.js') < idx('src/content/creator-os.js'), 'creator-os 在 main.js 之后加载');
  assert.ok(idx('src/core/strategy.js') < idx('src/core/xcos-draft.js'), 'xcos-draft 依赖 strategy');
  assert.ok(idx('src/core/xcos-draft.js') >= 0 && idx('src/core/xcos-draft.js') < idx('src/content/view.js') && idx('src/core/xcos-draft.js') < idx('src/content/main.js'), 'xcos-draft 在 view.js / main.js 之前加载');
  assert.equal(js[js.length - 1], 'src/content/creator-os.js');
  assert.deepEqual(manifest.permissions, ['storage']);
  assert.deepEqual(manifest.host_permissions, ['https://x.com/*', 'https://twitter.com/*']);
  assert.ok(manifest.optional_host_permissions.includes('https://*/*'), '自定义 API 域名按需申请');
  const html = read('src', 'options', 'options.html');
  assert.ok(!/<script>(?!\s*<\/script>)/.test(html), '不允许内联脚本');
  for (const f of ['safety.js', 'text-match.js', 'strategy.js', 'content-judge.js', 'decision-log.js', 'xcos-store.js']) assert.ok(html.includes(`../core/${f}`), `设置页缺少 ${f}`);
  const opts = read('src', 'options', 'options.js');
  assert.ok(!/storage\.local\.get\([^)]*AI_KEY/.test(opts), '设置页只写入 Key，不读取 Key 的值');
  assert.match(opts, /chrome\.permissions\.request\(\{ origins: \[pattern\] \}\)/);
});

test('面板：手动转交模式显示复制提示词入口、粘贴框与校验错误，全部转义；不显示 API 分析按钮', () => {
  const base = { configured: true, strategy: { accountHandle: 'a', stageLabel: 'A', version: 1 }, facts: FACTS, screen: { level: 'none', matchedTracks: [], flags: [] }, ai: { ready: true, mode: 'manual' } };
  const start = XV.renderPanel(Object.assign({}, base, { sentFields: ['推文正文'] }));
  assert.ok(start.includes('data-act="relay-start"'));
  assert.ok(!start.includes('data-act="analyze"'));
  assert.ok(start.includes('推文正文') && start.includes('插件不会发送这些数据'));

  const relay = { id: 'R-ABCDEF', prompt: '规则 </textarea><script>alert(1)</script>', createdAt: Date.UTC(2026, 11, 19), copied: true };
  const waiting = XV.renderPanel(Object.assign({}, base, { relay, relayText: '回复 </textarea><img src=x onerror=1>', relayError: { message: '回复未通过结构校验', details: ['<b>缺少 reasons</b>'] } }));
  assert.ok(waiting.includes('R-ABCDEF'));
  assert.ok(waiting.includes('data-role="relay-reply"'));
  assert.ok(waiting.includes('data-act="relay-submit"') && waiting.includes('data-act="relay-cancel"') && waiting.includes('data-act="relay-copy"'));
  assert.ok(waiting.includes(`href="${XV.RELAY_OPEN_URL}"`) && waiting.includes('rel="noopener noreferrer"'));
  assert.ok(!waiting.includes('<script>') && !waiting.includes('<img ') && !waiting.includes('<b>缺少'), '提示词、粘贴内容与错误全部转义');
  assert.equal((waiting.match(/<\/textarea>/g) || []).length, 2, '正文中的 </textarea> 不能提前闭合输入框');
  assert.ok(waiting.includes('&lt;/textarea&gt;&lt;script&gt;'));
  assert.ok(waiting.includes('回复未采用：回复未通过结构校验'));
  assert.ok(!waiting.includes('data-act="relay-start"'));

  const notCopied = XV.renderPanel(Object.assign({}, base, { relay: Object.assign({}, relay, { copied: false }) }));
  assert.ok(notCopied.includes('没能自动复制'));

  const ev = Object.assign({}, EV, { channel: 'manual', model: '' });
  const done = XV.renderPanel(Object.assign({}, base, { evaluation: ev, showDetails: true }));
  assert.ok(done.includes('AI 评估 · 手动转交'));
  assert.ok(done.includes('手动转交 · 模型 未记录'));
  assert.ok(done.includes('data-act="relay-start"') && done.includes('重新转交'));
  assert.ok(!done.includes('data-act="reanalyze"'));
  const apiDone = XV.renderPanel(Object.assign({}, base, { ai: { ready: true, mode: 'api' }, evaluation: EV }));
  assert.ok(apiDone.includes('data-act="reanalyze"') && !apiDone.includes('手动转交'));
});

test('页内控制器：手动转交只复制与解析，不发请求；回复经编号核对与结构校验后才保存', () => {
  const src = read('src', 'content', 'creator-os.js');
  const body = src.slice(src.indexOf('function startRelay'), src.indexOf('function onPanelInput'));
  assert.ok(body.length > 200);
  assert.ok(!/sendMessage\(/.test(body), '转交流程不经后台发任何请求');
  assert.match(body, /CJ\.parseRelayReply\(/);
  assert.match(body, /channel: 'manual'/);
  assert.ok(body.indexOf('parseRelayReply') < body.indexOf('DL.putEvaluation'), '先校验后保存');
  assert.match(body, /r\.strategyVersion !== st\.version/, '战略变化后不采用旧提示词的回复');
});

test('面板：ChatGPT 账号模式显示 Using ChatGPT plan 与 Manage usage；额度用完时显示 Usage limit reached，不自动改用其他计费', () => {
  const Plan = require('../src/core/chatgpt-plan.js');
  assert.equal(XV.CHATGPT_USAGE_URL, Plan.USAGE_URL, '内容脚本与登录模块的用量网址一致');
  const base = { configured: true, strategy: { accountHandle: 'a', stageLabel: 'A', version: 1 }, facts: FACTS, screen: { level: 'none', matchedTracks: [], flags: [] } };
  const ready = XV.renderPanel(Object.assign({}, base, { ai: { ready: true, mode: 'chatgpt' }, sentFields: ['推文正文'] }));
  assert.ok(ready.includes('data-act="analyze"'));
  assert.ok(ready.includes('Using ChatGPT plan'));
  assert.ok(ready.includes(`href="${Plan.USAGE_URL}"`) && ready.includes('Manage usage'));
  assert.ok(ready.includes('发送给 OpenAI') && ready.includes('store=false'));
  const api = XV.renderPanel(Object.assign({}, base, { ai: { ready: true, mode: 'api' }, sentFields: ['推文正文'] }));
  assert.ok(!api.includes('Using ChatGPT plan'), 'API 模式不显示订阅额度标识');

  const limit = XV.renderPanel(Object.assign({}, base, { ai: { ready: true, mode: 'chatgpt' }, status: 'error', error: { code: 'chatgpt_usage_limit', message: 'Usage limit reached：额度用完（请求 ID req_<b>1</b>）', details: [] } }));
  assert.ok(limit.includes('Usage limit reached'));
  assert.ok(limit.includes("Review your plan or this app's limit in ChatGPT settings."));
  assert.ok(limit.includes('class="btn pri"') && limit.indexOf('Manage usage') < limit.indexOf('data-act="analyze"'), 'Manage usage 是主要操作');
  assert.ok(limit.includes('不会自动改用 API Key'));
  assert.ok(limit.includes('请求 ID req_&lt;b&gt;1&lt;/b&gt;') && !limit.includes('<b>1</b>'), '保留请求 ID，且转义');
  assert.equal(limit.split('Manage usage').length - 1, 1, '只出现一次 Manage usage');
  assert.ok(!limit.includes('AI 评估失败'));

  const done = XV.renderPanel(Object.assign({}, base, { ai: { ready: true, mode: 'chatgpt' }, evaluation: Object.assign({}, EV, { channel: 'chatgpt', model: 'plan-model' }), showDetails: true }));
  assert.ok(done.includes('AI 评估 · ChatGPT 账号'));
  assert.ok(done.includes('ChatGPT 订阅额度 · 模型 plan-model'));
  assert.ok(done.includes('data-act="reanalyze"'));
});

test('设置页：ChatGPT 登录按钮在点击的同步阶段申请权限；令牌不经设置页', () => {
  const html = read('src', 'options', 'options.html');
  assert.ok(html.indexOf('../core/chatgpt-plan.js') > html.indexOf('../core/safety.js'));
  const opts = read('src', 'options', 'options.js');
  const body = opts.slice(opts.indexOf('function onSignin'), opts.indexOf('async function onFinish'));
  assert.ok(body.indexOf('chrome.permissions.request') < body.indexOf('sendMessage'), '先同步申请权限，再请后台开始登录');
  assert.match(opts, /'data-oai-siwc-button': ''/);
  assert.match(opts, /Continue with ChatGPT/);
  assert.match(opts, /You’re using your ChatGPT plan/);
  assert.match(opts, /Eligible usage in this app uses your ChatGPT plan\. Manage usage in your ChatGPT settings\./);
  assert.match(opts, /Use your ChatGPT plan/);
  assert.ok(!/accessToken|refreshToken|chatgptTokens'\]\.newValue/.test(opts.replace(/\/\*[\s\S]*?\*\//g, '')), '设置页不读取令牌');
  // 回调网址由设置页读取；后台不监听标签页事件（否则会随每次浏览被唤醒）
  assert.match(opts, /chrome\.tabs\.onUpdated\.addListener/);
  assert.match(opts, /\^http:\\\/\\\/127\\\.0\\\.0\\\.1:\\d\+\\\/auth\\\/callback\\\?/);
  const bg = read('src', 'background.js').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/tabs\.onUpdated\.addListener/.test(bg), '后台不注册 tabs.onUpdated');
  // 「记住登录」：复选框默认跟随配置（默认关闭），打开前先确认；先保存开关再请后台同步
  assert.match(opts, /'data-act': 'chatgpt-remember'/);
  assert.match(opts, /checked: !!ai\.chatgptRemember/);
  const rem = opts.slice(opts.indexOf('async function onRemember'), opts.indexOf('async function onAckWelcome'));
  assert.ok(rem.indexOf('window.confirm') >= 0 && rem.indexOf('window.confirm') < rem.indexOf('Safety.save'), '打开前先确认');
  assert.ok(rem.indexOf('Safety.save') < rem.indexOf("'xcos:chatgpt-remember'"), '先保存开关，再请后台写入或删除');
  // 「换用其他账号」说明会在「已连接应用」里多出一条
  assert.match(opts, /换用其他账号」还会丢掉本应用在 OpenAI 的注册/);
  // 退出登录不会让「已连接应用」里的记录消失（OpenAI 文档）；未登录时可以「重新注册应用」
  assert.match(opts, /吊销登录不会删除已注册的应用/);
  assert.match(opts, /'data-act': 'chatgpt-reregister'/);
});

test('扩展重新加载后：面板只提示刷新页面；页内控制器停止读写扩展存储', () => {
  const base = { configured: true, strategy: { accountHandle: 'a', stageLabel: 'A', version: 1 }, facts: FACTS, screen: { level: 'none', matchedTracks: [], flags: [] }, ai: { ready: true, mode: 'chatgpt' } };
  const stale = XV.renderPanel(Object.assign({}, base, { stale: true, evaluation: EV }));
  assert.ok(stale.includes('需要刷新页面') && stale.includes('data-act="reload-page"'));
  for (const act of ['analyze', 'reanalyze', 'choice', 'relay-start', 'open-options']) assert.ok(!stale.includes(`data-act="${act}"`), act);
  assert.ok(stale.includes('data-act="close"'));

  const src = read('src', 'content', 'creator-os.js');
  assert.match(src, /function extensionAlive\(\)[\s\S]*?chrome\.runtime\.id/);
  const send = src.slice(src.indexOf('function sendMessage'), src.indexOf('function isDarkTheme'));
  assert.ok(send.indexOf('extensionAlive()') < send.indexOf('chrome.runtime.sendMessage'), '断开后不再调用扩展 API');
  assert.match(send, /context invalidated/i);
  assert.match(src, /function decorate\(targets\) \{\s*if \(!extensionAlive\(\)\) return;/);
  assert.match(src, /function wantsTargets\(\) \{\s*return extensionAlive\(\) &&/);
  assert.match(src, /act === 'reload-page'[\s\S]{0,40}location\.reload\(\)/);
  assert.match(read('src', 'core', 'xcos-draft.js'), /st\.code === 'context_invalidated'/);
});

test('帮我写稿、爆款拆解、评论区巡检、风格卡与爆款公式：上游引擎被关闭时改走 X Creator OS 网关，只在用户点击时调用，不自动填入或发布', () => {
  const main = read('src', 'content', 'main.js');
  assert.match(main, /xcosDraft: XD, xcosCoarse: XC, xcosDrafts: DR, xcosQuote: QT, xcosFill: FT, xcosReply: RP, xcosVoices: VX \} = window\.XP;/);
  assert.match(main, /sharedAiBrain\.registerProvider\('xcos', \{[\s\S]*?xcosCall\('aiGenerate', prompt, o\)/);
  const route = main.slice(main.indexOf('function callCopilotAi('), main.indexOf('function cacheCurrentCopilotDraft('));
  assert.match(route, /XD\.currentEngine\(settings, SAFE\)/);
  assert.match(route, /providerId: 'xcos'/);
  assert.equal((main.match(/callCopilotAi\(/g) || []).length, 8, '定义 1 处 + 写稿 + 拆解 + 巡检批量起草 + 巡检单条重写 + 风格卡 + 爆款公式 + 续写（sequelHost.callAi，只在点「请 AI 协助」时）');
  assert.equal((main.match(/callAiProvider\(/g) || []).length, 3, '只剩定义、callCopilotAi 内两处');
  const gen = main.slice(main.indexOf('async function generateCopilotDraft('), main.indexOf("window.addEventListener('message'"));
  assert.match(gen, /await callCopilotAi\(prompt,/);
  const bdGen = main.slice(main.indexOf('async function generateCopilotBreakdown('), main.indexOf('function formatBreakdownCopyText('));
  assert.match(bdGen, /await callCopilotAi\(prompt, \{\n\s+xcosKind: 'breakdown',/);
  assert.match(bdGen, /cp\.awaitStart = false;/);
  const fnBody = (fn) => {
    const start = main.indexOf(`async function ${fn}(`);
    assert.ok(start > 0, fn);
    return main.slice(start, main.indexOf('\n  }\n', start));
  };
  // 爆款公式：手动解读改道；自动解读不用 X Creator OS；点刷新先显示发送范围，点「开始解读」才发送；结果标为 X Creator OS
  const formula = fnBody('maybeRefreshTopFormula');
  assert.match(formula, /await callCopilotAi\(prompt, \{ xcosKind: 'topFormula', timeoutMs: 45000 \}\)/);
  assert.match(formula, /if \(!safetyAllows\('autoTopFormula'\)\) return;\n[\s\S]*?if \(formulaUsesXcos\(\)\) return;\n[\s\S]*?if \(!isAiProviderAutoReady\(\)\) return;/);
  assert.match(formula, /const provider = formulaUsesXcos\(\) \? 'xcos' :/);
  assert.match(main, /function formulaUsesXcos\(\) \{\n\s+return Boolean\(XD && XD\.currentEngine\(settings, SAFE\)\.id === 'xcos'\);/);
  const refresh = main.slice(main.indexOf("act === 'refresh-formula'"), main.indexOf("act === 'formula-topic-draft'"));
  assert.match(refresh, /if \(formulaUsesXcos\(\) && handle && acct && settings\) \{[\s\S]*?ui\.formulaConfirmKey = [\s\S]*?renderSoon\(\);\n\s+return;\n\s+\}\n\s+formulaFailUntil\.clear\(\);\n\s+maybeRefreshTopFormula\(\{ force: true \}\);/);
  assert.match(refresh, /act === 'formula-start'\) \{\n\s+ui\.formulaConfirmKey = '';\n\s+formulaFailUntil\.clear\(\);\n\s+maybeRefreshTopFormula\(\{ force: true \}\);/);
  assert.match(refresh, /act === 'formula-cancel'\) \{\n\s+ui\.formulaConfirmKey = '';/);
  assert.equal((main.match(/maybeRefreshTopFormula\(\{ force: true \}\)/g) || []).length, 2, '只有刷新（上游引擎）与「开始解读」两处强制解读');
  assert.match(fnBody('extractStyleCardForBenchmark'), /await callCopilotAi\(prompt, \{ xcosKind: 'styleCard', timeoutMs: 45000 \}\)/);
  assert.ok(!/callAiProvider/.test(fnBody('extractStyleCardForBenchmark')));
  // 风格卡：写稿面板与巡检设置里就地展开（先写明发送范围），不关窗口；X Creator OS 关闭时走上游的流程
  assert.equal((main.match(/extractStyleCardForBenchmark\(/g) || []).length, 5, '定义 1 处 + 风格卡里的按钮 + 就地展开 + 两个分身入口（上游流程）');
  for (const [a, st] of [['copilot-style-card-open', 'ui.copilot'], ['rg-style-card-open', 'ui.replyGuard']]) {
    const from = main.indexOf(`act === '${a}'`);
    const seg = main.slice(from, main.indexOf('} else if (act ===', from));
    assert.ok(seg.includes(`xcosWritingOn()) {\n        toggleVoiceStyleCard(${st}, bm);\n        return;`), a);
    assert.ok(seg.indexOf('toggleVoiceStyleCard') < seg.indexOf('extractStyleCardForBenchmark'), `${a}：先判断 X Creator OS`);
    assert.match(seg, /&& !styleCardNeedsDisclosure\(\)\) \{\n\s+extractStyleCardForBenchmark\(bm\.handle\);/, a);
  }
  const at = main.indexOf('  function toggleVoiceStyleCard(');
  const toggle = main.slice(at, main.indexOf('\n  }\n', at));
  assert.match(toggle, /const direct = !open && [^\n]+ && !styleCardNeedsDisclosure\(\);/, '要先看发送范围的引擎只展开，不提炼');
  assert.ok(!/\.open = false|closeReplyGuardSettingsModal|panelTab/.test(toggle), '不关窗口、不切换面板');
  assert.match(main, /function styleCardNeedsDisclosure\(\) \{\n\s+return Boolean\(XD && XD\.currentEngine\(settings, SAFE\)\.id === 'xcos'\);/);
  assert.match(fnBody('runReplyGuardScan'), /await callCopilotAi\(prompt, \{ xcosKind: 'replyGuard', xcosExpertise: exMode, timeoutMs: 55000 \}\)/);
  assert.match(fnBody('regenerateOneReplyGuardCard'), /await callCopilotAi\(prompt, \{ xcosExpertise: rgEx === false \? false : undefined, timeoutMs: 45000 \}\)/);
  // 自动巡检不用 X Creator OS；设置弹窗的「立即巡检」在本页第一次时先停在召唤页（显示发送范围）
  const auto = main.slice(main.indexOf('function checkReplyGuardAutoScan('), main.indexOf('async function regenerateOneReplyGuardCard('));
  assert.match(auto, /if \(!safetyAllows\('autoReplyGuardScan'\)\) return;\n[\s\S]*?if \(XD && XD\.currentEngine\(settings, SAFE\)\.id === 'xcos'\) return;/);
  const setScan = main.slice(main.indexOf("act === 'rg-settings-scan'"), main.indexOf("act === 'rg-set-opt'"));
  assert.match(setScan, /const xcosFirstScan = Boolean\(XD && XD\.currentEngine\(settings, SAFE\)\.id === 'xcos' && ui\.replyGuard && !ui\.replyGuard\.hasScanned\);/);
  assert.match(setScan, /!ui\.replyGuard\.loading && !xcosFirstScan\) runReplyGuardScan/);
  assert.equal(main.match(/const API_POSTING_ENABLED = (\w+);/)[1], 'false', '巡检不代发回复');
  assert.match(read('src', 'content', 'view.js'), /点「填入回复」打开那条评论并填好，由你点发送/, '巡检弹窗不再写「确认后将逐条自然间隔回复」');
  // 爆款拆解：X Creator OS 引擎时先显示引擎与发送范围，点「开始拆解」才生成
  const bdOpen = main.slice(main.indexOf('function openBreakdownForSource('), main.indexOf('async function generateCopilotBreakdown('));
  assert.match(bdOpen, /const waitForStart = !cached && Boolean\(xcosEngine && xcosEngine\.id === 'xcos'\);/);
  assert.match(bdOpen, /loading: !cached && !waitForStart,\n\s+awaitStart: waitForStart,/);
  assert.match(bdOpen, /if \(!cached && !waitForStart\) generateCopilotBreakdown\(false\);/);
  assert.match(main, /act === 'copilot-breakdown-start'\) \{\n\s+if \(!ui\.copilot \|\| ui\.copilot\.loading \|\| ui\.copilot\.mode !== 'breakdown'\) return;\n\s+generateCopilotBreakdown\(false\);/);
  // 「用这个角度写稿」只打开面板并预填思路，不生成、不填入、不发布
  assert.match(main, /openDraft: \(src, o\) => openDraftFromXcos\(src, o\)/);
  const open = main.slice(main.indexOf('function openDraftFromXcos('), main.indexOf('/* X Creator OS：上游首次引导弹窗'));
  assert.match(open, /openCopilotForSource\(source,/);
  assert.match(open, /noContextFetch: true/, 'X Creator OS 入口不为原帖上下文重放 TweetDetail');
  assert.match(main, /if \(!src\.id \|\| isRateLimited\(\) \|\| cp\.noContextFetch\) \{/);
  assert.ok(!/generateCopilotDraft|copilot-fill|copilot-publish|fillCopilot|\.click\(\)/.test(open), '打开面板时不生成、不填入、不发布');
  assert.match(main, /act === 'xcos-open-options'\) \{\n\s+xcosCall\('openOptions'\);/);
  assert.match(main, /const autoPublish = act === 'copilot-publish' && safetyAllows\('autoPublishClick'\);/, '发布按钮仍受安全开关控制（默认关闭）');

  const cos = read('src', 'content', 'creator-os.js');
  const gen2 = cos.slice(cos.indexOf('async function aiGenerate('), cos.indexOf('function draftFromAngle('));
  assert.match(gen2, /const kind = XD\.normalizeKind\(opts && opts\.xcosKind\);/);
  assert.match(gen2, /XD\.buildMessages\(prompt, \{ handle, strategy, kind, expertise: ex === false \|\| ex === 'mixed' \? ex : undefined \}\)/);
  assert.match(gen2, /type: 'xcos:ai-chat', requestId: makeRequestId\(\), messages, json: false, maxTokens: XD\.maxTokensFor\(kind\)/);
  assert.match(gen2, /if \(!enabled\(\)\)/);
  assert.match(gen2, /ready\.mode === 'manual'/, '手动转交模式不发请求，给出明确提示');
  const dfa = cos.slice(cos.indexOf('function draftFromAngle('), cos.indexOf('function cancel('));
  assert.match(dfa, /h\.openDraft\(src, o\)/);
  assert.match(cos, /act === 'draft-angle'\) draftFromAngle\(id, Number\(btn\.dataset\.idx\)\)/);
  assert.match(cos, /aiGenerate,\n\s+coarseGenerate,\n\s+openOptions: \(\) => sendMessage\(\{ type: 'xcos:open-options' \}\)/);

  const view = read('src', 'content', 'view.js');
  assert.match(view, /const engineNoteHtml = isCoarse \? renderCoarseEngineNote\(asReply\) : `\$\{renderCopilotGrokQuotaNotice\(m\)\}\$\{renderCopilotXcosEngineNote\(m, isReplyMode \? 'reply' : 'post', expView \? \{ expertise: expView\.on \} : undefined\)\}`;\n\s+const mainHtml = `\$\{bodyHtml\}\$\{engineNoteHtml\}\$\{footHtml\}`;/, '引擎与发送范围显示在生成按钮旁（粗鄙流显示自己的发送范围）');
  assert.match(view, /XD\.sendScopeText\(eng, kind, extra\)/);
  assert.match(view, /cp\.awaitStart && !bdItems\.length && !cp\.error\) \{\n\s+mainHtml = `\$\{renderCopilotXcosEngineNote\(m, 'breakdown'\)\}/, '拆解开始前显示引擎与发送范围');
  assert.match(view, /data-act="copilot-breakdown-start"/);
  assert.match(view, /\$\{renderCopilotXcosEngineNote\(m, 'replyGuard', \{ windowHours: winHours, batchLimit \}, \{ full: true \}\)\}\n\s+<button type="button" class="rg-summon-btn" data-act="rg-rescan">/, '巡检开始前显示引擎与发送范围');
  assert.match(view, /function rgProviderBadge\(settings\) \{\n\s+const eng = xcosEngineFor\(settings\);/);
  assert.match(view, /data-act="xcos-open-options"/);
  assert.match(view, /data-xcos-engine-note="1"/, 'XGuru 设置的 AI 引擎处写明改用 X Creator OS');
  assert.match(view, /const scNote = renderCopilotXcosEngineNote\(m, 'styleCard', \{ handle: target\.handle, hasPosts: postCnt > 0, redo: Boolean\(styleCard\) \}\);/);
  assert.equal((view.match(/\$\{scNote\}/g) || []).length, 2, '首次提炼与重新提炼前都显示发送范围');
  assert.match(view, /风格卡提取与爆款公式解读（都由你点击发起）改用扩展设置页「AI 模型」的调用方式：\$\{eng\.label\}；自动巡检与爆款公式自动解读不使用它/);
  assert.match(view, /const confirming = fXcos && !isBusy && Boolean\(ui && ui\.formulaConfirmKey && ui\.formulaConfirmKey === m\.topFormulaKey\);/);
  assert.match(view, /renderCopilotXcosEngineNote\(m, 'topFormula', \{ count: m\.top\.length, page: m\.top\.filter\(\(p\) => p\.page\)\.length, rangeDays: s\.range, article: kind === 'article', reply: kind === 'reply' \}, \{ full: true \}\)[\s\S]*?data-act="formula-cancel"[\s\S]*?data-act="formula-start"/, '爆款公式解读开始前显示引擎与发送范围');
  assert.match(view, /p === 'xcos' \? 'X Creator OS'/, '结果标签不把 X Creator OS 的结果标成 Grok');
  assert.match(view, /点选后填入/, '发布按钮关闭时不提示「点选发布」');
});
