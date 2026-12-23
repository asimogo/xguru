'use strict';
/* X Creator OS ·「近期我的爆款」的回复榜、数据截至时间，以及每日曝光入库前的账号核对 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const S = require('../src/core/store.js');
const P = require('../src/core/parse.js');
const E = require('../src/core/estimate.js');
const C = require('../src/core/copilot.js');
const XD = require('../src/core/xcos-draft.js');
const V = require('../src/content/view.js');
const Share = require('../src/content/share.js');
const Safety = require('../src/core/safety.js');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

const NOW = Date.parse('2026-12-24T03:00:00Z');
const H = 3600000;
const SYNC = NOW - 2 * H; // 上海时间 09:00
const post = (id, kind, impressions, text, extra) => Object.assign({
  id: String(id), kind, impressions, text, createdAt: NOW - 30 * H, engagements: 10, likes: 5, replies: 1, reposts: 1, bookmarks: 2, follows: 0, media: 'none', seenAt: SYNC,
}, extra);

function account(posts) {
  const a = S.emptyAccount('ArchAsset');
  a.posts = posts;
  a.daily = { '2026-12-22': { imp: 1000, impV: 100 }, '2026-12-23': { imp: 1200, impV: 120 } };
  a.updated = { overview: SYNC, content: SYNC, ocr: 0, syncAttempt: SYNC };
  return a;
}
const POSTS = [
  post(1, 'post', 700, '平阳厂房租金'), post(2, 'post', 600, '海防港口'), post(3, 'article', 400, '越南建厂手册'),
  post(11, 'reply', 100000, '@someone @other_1 我们厂上个月也遇到了，多等了两天'),
  post(12, 'reply', 9000, '@someone', { media: 'image' }),
  post(13, 'reply', 8000, '@someone 电价要看峰谷', { seenAt: SYNC - 50 * H }),
  post(14, 'reply', 50, '自己帖子下面接着说的一条'),
];
const settings = (o) => Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh', timezone: 'Asia/Shanghai' }, o);
const topPart = (html) => html.slice(html.indexOf('<div class="tophead">'));
const draw = (acct, set) => topPart(V.render(V.buildModel(acct, set, NOW), { collapsed: false }));

function withXcos(fn) {
  const had = globalThis.XP;
  globalThis.XP = Object.assign({}, had, { safety: { isLoaded: () => true, getConfig: () => Safety.normalizeConfig(null), allows: () => false } });
  try {
    return fn();
  } finally {
    globalThis.XP = had;
  }
}

test('回复榜：只列回复，按曝光排，去掉开头的 @对方', () => withXcos(() => {
  const acct = account(POSTS);
  const m = V.buildModel(acct, settings({ tab: 'reply' }), NOW);
  assert.deepEqual(m.top.map((p) => p.id), ['11', '12', '13', '14']);
  assert.equal(m.top[0].text, '我们厂上个月也遇到了，多等了两天');
  assert.equal(m.top[0].fullText, '我们厂上个月也遇到了，多等了两天');
  assert.equal(m.top[3].text, '自己帖子下面接着说的一条');
  const html = draw(acct, settings({ tab: 'reply' }));
  assert.match(html, /class="seg on" data-act="tab" data-v="reply"/);
  assert.match(html, /（无文字）/, '只有 @对方 和图片的回复');
  assert.ok(!html.includes('@someone'));
  assert.equal(acct.posts[3].text, '@someone @other_1 我们厂上个月也遇到了，多等了两天', '保存的正文不变');
  assert.equal(E.ownText({ kind: 'post', text: '@someone 看这里' }), '@someone 看这里', '短帖开头的 @ 是自己写的');
  assert.equal(E.ownText({ kind: 'reply', text: '@someone，中文逗号' }), '@someone，中文逗号');
  assert.match(draw(account(POSTS.slice(0, 3)), settings({ tab: 'reply' })), /最近 7 天没有回复数据/);
}));

test('数据截至：写明最近一次内容同步的时间；这次没返回的标出更早的时间', () => withXcos(() => {
  const html = draw(account(POSTS), settings({ tab: 'reply' }));
  assert.match(html, /<div class="top-asof">数据截至 09:00，其中 1 条更早<\/div>/);
  assert.equal((html.match(/截至 12\.22 07:00 · 互动/g) || []).length, 1);
  assert.match(draw(account(POSTS), settings({ tab: 'post' })), /<div class="top-asof">数据截至 09:00<\/div>/);
  assert.match(draw(account(POSTS), settings({ tab: 'reply', lang: 'en' })), /Data as of 09:00; 1 older/);
  const paged = account(POSTS.slice(0, 2).map((p) => Object.assign({}, p, { seenAt: SYNC - 9 * 60000 })));
  assert.match(draw(paged, settings()), /数据截至 09:00<\/div>/, '同一次翻页取到的不算更早');
  const old = account(POSTS);
  old.updated.content = NOW - 26 * H;
  assert.match(draw(old, settings()), /数据截至 昨天 09:00/);
  const never = account(POSTS);
  never.updated.content = 0;
  assert.ok(!draw(never, settings()).includes('top-asof'), '没有同步时间就不写');
  const empty = account([]);
  assert.ok(!draw(empty, settings()).includes('top-asof'));
}));

test('关闭 X Creator OS：没有「回复」标签和截至时间；停在「回复」时按短帖显示', () => {
  const acct = account(POSTS);
  const off = draw(acct, settings({ tab: 'post' }));
  assert.ok(!off.includes('data-v="reply"') && !off.includes('top-asof'));
  assert.equal(draw(acct, settings({ tab: 'reply' })), off);
});

test('爆款公式：回复单独存一份，不和短帖共用；提示词与发送范围写明是回复', () => withXcos(() => {
  const acct = account(POSTS);
  const m = V.buildModel(acct, settings({ tab: 'reply' }), NOW);
  assert.equal(m.topFormulaKey, 'reply:7:impressions:zh');
  S.saveTopFormula(acct, 'post:7:impressions:zh', { v: 2, bullets: ['短帖的规律'], topics: ['甲'], topSig: '1', updatedAt: NOW, provider: 'xcos' });
  assert.equal(V.buildModel(acct, settings({ tab: 'reply' }), NOW).aiFormula, null);
  assert.ok(V.buildModel(acct, settings({ tab: 'post' }), NOW).aiFormula);
  const o = { topPosts: m.top, statsFacts: m.insights, kind: 'reply', rangeDays: 7, sortBy: 'impressions' };
  const zh = C.buildTopFormulaPrompt(Object.assign({ lang: 'zh' }, o));
  assert.match(zh, /（回复 · 近 7 天/);
  assert.match(zh, /没有附上原帖：不要猜测原帖说了什么/);
  assert.ok(!zh.includes('@someone'), '不把对方的 @用户名发出去');
  assert.match(C.buildTopFormulaPrompt(Object.assign({ lang: 'en' }, o)), /Replies, last 7d[\s\S]*do not guess what they said/);
  assert.ok(!/回复|原帖/.test(C.buildTopFormulaPrompt(Object.assign({}, o, { lang: 'zh', kind: 'post' }))), '短帖的提示词不变');
  const scope = XD.sendScopeText({ id: 'xcos', mode: 'api', aiEnabled: true }, 'topFormula', { count: 4, rangeDays: 7, reply: true });
  assert.match(scope, /近 7 天回复）排名前 4 条的正文（去掉开头的 @对方，不附原帖，每条最多 280 字）/);
}));

test('统计特征：回复用「条」与「其余回复」，字数不算开头的 @对方；短帖的说法不变', () => {
  const r = Array.from({ length: 8 }, (_, i) => post(100 + i, 'reply', 1000 - i, `@a_long_handle ${'字'.repeat(i < 5 ? 10 : 40)}`));
  const out = E.insights(r.slice(0, 5), r, r, 7, NOW, 'zh', 'Asia/Shanghai');
  assert.ok(out.includes('5 条都是纯文字'), out.join('｜'));
  assert.ok(out.includes('平均 10 字，比其余回复短（40 字）'), out.join('｜'));
  const p = r.map((x) => Object.assign({}, x, { kind: 'post' }));
  assert.match(E.insights(p.slice(0, 5), p, p, 7, NOW, 'zh', 'Asia/Shanghai').join('｜'), /5 篇都是纯文字[\s\S]*比其余帖子短/);
});

test('晒数海报：跟着当前榜单走，选了回复就在标题写明是回复', () => withXcos(() => {
  const d = Share.collect(V.buildModel(account(POSTS), settings({ tab: 'reply' }), NOW));
  assert.equal(d.topKind, 'reply');
  assert.deepEqual(d.topPosts.map((p) => p.text), ['我们厂上个月也遇到了，多等了两天', '（无文字）', '电价要看峰谷']);
  assert.equal(Share.collect(V.buildModel(account(POSTS), settings(), NOW)).topKind, 'post');
  assert.match(read('src/content/share.js'), /d\.topKind === 'reply'\s*\? L\(`🔥 近 \$\{d\.range\} 天最爆回复`/);
}));

/** X 的概览响应：只有编码过的数字 ID，没有 @用户名 */
const overview = (userId, extra) => P.parseOverview({ data: { viewer_v2: { user_results: { result: Object.assign({
  __typename: 'User', id: Buffer.from(`User:${userId}`).toString('base64'),
  current_time_series: [{ count: 20236, engagement_type: 'Displayed', is_engaging_user_verified: 'true', timestamp: Date.parse('2026-12-22T00:00:00Z') }],
}, extra) } } } });

test('账号核对：数字 ID 对不上的概览不存；对得上、认不出的照旧', () => {
  const a = S.emptyAccount('exampleuserb');
  a.userId = '222';
  assert.equal(S.overviewMismatch(a, overview('222')), '');
  assert.equal(S.overviewMismatch(a, overview('111')), 'user_id');
  a.userId = 222;
  assert.equal(S.overviewMismatch(a, overview('222')), '', '数字与文字写法相同');
  const fresh = S.emptyAccount('exampleuserb');
  assert.equal(S.overviewMismatch(fresh, overview('111'), ['111']), 'other_account', '还不知道自己的 ID，但它是另一个账号的');
  assert.equal(S.overviewMismatch(fresh, overview('333'), ['111']), '');
  assert.equal(S.overviewMismatch(fresh, overview('333', { core: { screen_name: 'ArchAsset' } })), 'handle');
  assert.equal(S.overviewMismatch(fresh, overview('333', { core: { screen_name: 'ExampleUserB' } })), '', '大小写不同是同一个');
  assert.equal(S.overviewMismatch(a, Object.assign(overview('222'), { userId: undefined })), '', '响应里没有 ID：照原来的做法');
});

test('账号核对：内容响应带 @用户名，以它的数字 ID 为准，记错的能改回来', () => {
  const a = S.emptyAccount('exampleuserb');
  S.mergeOverview(a, overview('111'), NOW);
  assert.equal(a.userId, '111');
  S.mergeContent(a, { handle: 'exampleuserb', userId: '222', posts: [] }, NOW, 'UTC');
  assert.equal(a.userId, '222');
  S.mergeContent(a, { userId: '111', posts: [] }, NOW, 'UTC');
  assert.equal(a.userId, '222', '没有 @用户名的响应不改已知的 ID');
  assert.equal(S.overviewMismatch(a, overview('111')), 'user_id');
});

test('账号核对：只读其他账号的数字 ID', async () => {
  const data = { 'acct:archasset': { userId: '111' }, 'acct:exampleuserb': { userId: '222' }, 'acct:new': {}, settings: { userId: '9' }, 'xcos:data:archasset': { userId: '8' } };
  const asked = [];
  const had = globalThis.chrome;
  globalThis.chrome = { runtime: { id: 'x' }, storage: { local: {
    getKeys: async () => Object.keys(data),
    get: async (k) => { asked.push(k); return Object.fromEntries([].concat(k).filter((x) => x in data).map((x) => [x, data[x]])); },
  } } };
  try {
    assert.deepEqual(await S.otherUserIds('ExampleUserB'), ['111']);
    assert.deepEqual(asked, [['acct:archasset', 'acct:new']]);
  } finally {
    globalThis.chrome = had;
  }
});

test('接线：核对在保存之前；回复榜不自动请求 AI', () => {
  const main = read('src/content/main.js');
  const branch = main.slice(main.indexOf("if (msg.op === 'accountOverviewDailyQuery') {"), main.indexOf("} else if (msg.op === 'contentPageQuery') {"));
  assert.ok(branch.indexOf('followPageAccount()') < branch.indexOf('S.overviewMismatch(') && branch.indexOf('S.overviewMismatch(') < branch.indexOf('S.mergeOverview('));
  assert.match(branch, /if \(mismatch\) \{\s*logEvent\('warn', 'ingest\.overview_account_mismatch'[\s\S]*?return;\s*\}\s*acct = await S\.update\(owner,/);
  assert.match(main, /if \(!force && \(m\.topKind === 'reply' \|\| m\.top\.some\(\(p\) => p\.page\)\)\) return;/);
  assert.match(main, /kind: m\.topKind,/);
});
