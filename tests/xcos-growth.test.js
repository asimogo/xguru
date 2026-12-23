'use strict';
/* X Creator OS · 续写与回看（Growth Engine P0，docs/GROWTH_ENGINE.md） */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const G = require('../src/core/growth.js');
const GV = require('../src/content/growth-view.js');
const SQ = require('../src/content/sequel.js');
const Bg = require('../src/background.js');
const P = require('../src/core/parse.js');
const C = require('../src/core/copilot.js');
const XS = require('../src/core/xcos-store.js');
const XD = require('../src/core/xcos-draft.js');
const Safety = require('../src/core/safety.js');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

const RUNTIME = { id: 'ext-test' };
const SENDER = { id: 'ext-test', url: 'https://x.com/home' };
const H = 3600000;
const T0 = Date.parse('2026-12-01T00:00:00Z');

/** 真实形态的雪花 ID：发布时间可由 ID 推出 */
function sid(ms) {
  return (BigInt(ms - 1288834974657) << BigInt(22)).toString();
}

function post(hoursAfter, extra) {
  const ms = T0 + hoursAfter * H;
  return Object.assign({ id: sid(ms), kind: 'post', createdAt: ms, text: `帖子 ${hoursAfter}`, impressions: 1000, bookmarks: 10, unknown: [] }, extra || {});
}

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

/** chrome.storage.local 替身；delay 为真时每次读写随机让出，模拟两个标签页交错 */
function fakeArea(initial, opts) {
  const data = clone(initial || {});
  const tick = () => new Promise((r) => setTimeout(r, opts && opts.delay ? Math.floor(Math.random() * 4) : 0));
  return {
    data,
    async get(keys) {
      await tick();
      if (keys === null || keys === undefined) return clone(data);
      const out = {};
      for (const k of [].concat(keys)) if (k in data) out[k] = clone(data[k]);
      return out;
    },
    async set(obj) {
      await tick();
      for (const k of Object.keys(obj)) data[k] = clone(obj[k]);
    },
    async remove(keys) {
      for (const k of [].concat(keys)) delete data[k];
    },
  };
}

function bgOp(area, handle, op, opts) {
  const o = opts || {};
  return new Promise((resolve) => {
    Bg.handleRuntimeMessage({ type: 'xcos:growth-op', handle, op }, o.sender || SENDER, resolve, { storageArea: area, runtime: RUNTIME, now: () => o.now || T0 + 500 * H });
  });
}

const flush = () => new Promise((r) => setTimeout(r, 15));

/* ---------- 纯函数：选帖 ---------- */

test('parsePostRef：x.com / twitter.com / mobile / i/web 链接与纯 ID；其他网站与非数字一律不认', () => {
  assert.deepEqual(G.parsePostRef('https://x.com/ArchAsset/status/1868123456789012345'), { id: '1868123456789012345', handle: 'ArchAsset' });
  assert.deepEqual(G.parsePostRef('twitter.com/archasset/status/1868123456789012345/photo/1?s=20'), { id: '1868123456789012345', handle: 'archasset' });
  assert.deepEqual(G.parsePostRef('https://mobile.x.com/a_b/statuses/123456789'), { id: '123456789', handle: 'a_b' });
  assert.deepEqual(G.parsePostRef('https://x.com/i/web/status/1868123456789012345'), { id: '1868123456789012345', handle: null });
  assert.deepEqual(G.parsePostRef(' 1868123456789012345 '), { id: '1868123456789012345', handle: null });
  for (const bad of ['', 'https://evil.example/x/status/1', 'javascript:alert(1)', '__proto__', '0', 'https://x.com/home', 'https://x.com/a/status/abc']) {
    assert.equal(G.parsePostRef(bad), null, bad);
  }
});

test('resolveOwnPost：链接里是别的账号时拒绝；只认当前账号已同步的帖子（大小写不敏感）', () => {
  const p = post(0);
  const posts = [p];
  assert.equal(G.resolveOwnPost(posts, { id: p.id, handle: 'someone_else' }, 'ArchAsset').code, 'other_account');
  assert.equal(G.resolveOwnPost(posts, { id: sid(T0 + 5 * H), handle: 'archasset' }, 'ArchAsset').code, 'not_synced');
  assert.equal(G.resolveOwnPost(posts, { id: p.id, handle: 'ARCHASSET' }, 'ArchAsset').post, p);
  assert.equal(G.resolveOwnPost(posts, { id: p.id, handle: null }, 'ArchAsset').post, p);
});

test('snowflakeMs：由 ID 推出发布时间；非雪花 ID 为 null', () => {
  assert.equal(G.snowflakeMs(sid(T0)), T0);
  assert.equal(G.snowflakeMs('123'), null);
  assert.equal(G.snowflakeMs('abc'), null);
});

/* ---------- 真零、缺值与旧数据 ---------- */

test('parseContent 记下接口没给数值的指标；数值与原来相同，真零与缺值可以区分', () => {
  const tw = (id, metrics) => ({
    __typename: 'Tweet', rest_id: id,
    details: { created_at_ms: T0, full_text: `内容 ${id}` },
    organic_metrics_total: metrics,
  });
  const json = { data: { viewer_v2: { user_results: { result: { core: { screen_name: 'ArchAsset' }, tweets_results: [
    { result: tw('11', [{ metric_type: 'Impressions', metric_value: 0 }, { metric_type: 'Bookmarks', metric_value: 3 }, { metric_type: 'Likes' }]) },
    { result: tw('12', [{ metric_type: 'Impressions', metric_value: 900 }]) },
  ] } } } } };
  const c = P.parseContent(json);
  const [a, b] = c.posts;
  // 原有字段的数值不变（缺值仍是 0）
  assert.equal(a.impressions, 0);
  assert.equal(a.likes, 0);
  assert.equal(a.bookmarks, 3);
  assert.ok(a.unknown.includes('likes'));
  assert.ok(!a.unknown.includes('impressions'));
  assert.equal(G.metricValue(a, 'impressions'), 0, '接口给了 0：真零');
  assert.equal(G.metricValue(a, 'likes'), null, '接口没给值：缺值');
  assert.equal(G.metricValue(b, 'bookmarks'), null);
  assert.equal(G.metricValue(b, 'impressions'), 900);
  // 旧数据没有 unknown：0 无法与缺值区分，按未知处理；大于 0 照常
  assert.equal(G.metricValue({ impressions: 0 }, 'impressions'), null);
  assert.equal(G.metricValue({ impressions: 15 }, 'impressions'), 15);
  assert.equal(G.postSide({ id: '5', kind: 'post', impressions: 0 }).legacy, true);
});

test('只含 A 账号的一批数据：只并入 A，B 已缓存的帖子与续写记录不多出任何读数', () => {
  const store = require('../src/core/store.js');
  const tw = (id, imp) => ({
    __typename: 'Tweet', rest_id: id,
    details: { created_at_ms: T0, full_text: `A 的帖子 ${id}` },
    organic_metrics_total: [{ metric_type: 'Impressions', metric_value: imp }],
  });
  const json = { data: { viewer_v2: { user_results: { result: { core: { screen_name: 'ArchAsset' }, tweets_results: [{ result: tw('21', 500) }] } } } } };
  const acctA = store.emptyAccount('ArchAsset');
  const acctB = store.emptyAccount('asimo');
  acctB.posts = [post(5, { text: 'B 的帖子', impressions: 300 })];
  const growthB = G.applyOp(null, { type: 'saveDraft', draft: { id: 'd1', parentId: acctB.posts[0].id, value: 'case', text: 'B 的草稿' } }, { handle: 'asimo', posts: acctB.posts, now: T0 }).state;
  const beforeB = JSON.stringify(acctB);
  const beforeGrowthB = JSON.stringify(growthB);
  store.mergeContent(acctA, P.parseContent(json), T0 + H, 'UTC');
  assert.deepEqual(acctA.posts.map((p) => p.id), ['21']);
  assert.equal(JSON.stringify(acctB), beforeB, 'B 的缓存不变');
  assert.equal(JSON.stringify(growthB), beforeGrowthB, 'B 的续写记录不变');
  // 续写记录里本来就没有读数字段：回看只读最新已知值，不记录时间序列
  assert.deepEqual(Object.keys(growthB).sort(), ['drafts', 'handle', 'links', 'updatedAt', 'v']);
});

/* ---------- 关联规则 ---------- */

function ctxOf(posts, handle) {
  return { handle: handle || 'archasset', posts, now: T0 + 500 * H };
}

test('确认关联：自连、原帖不是自己的、续篇核对不了、时间顺序不对都拒绝；成功后草稿收掉', () => {
  const a = post(0);
  const b = post(10);
  const posts = [a, b];
  let st = G.applyOp(null, { type: 'saveDraft', draft: { id: 'd1', parentId: a.id, value: 'case', valueNote: '补一个案例', text: '续篇正文' } }, ctxOf(posts)).state;
  assert.equal(G.applyOp(st, { type: 'confirm', parentId: a.id, childId: a.id }, ctxOf(posts)).code, 'self_link');
  assert.equal(G.applyOp(st, { type: 'confirm', parentId: sid(T0 - H), childId: b.id }, ctxOf(posts)).code, 'parent_not_own');
  assert.equal(G.applyOp(st, { type: 'confirm', parentId: a.id, childId: sid(T0 + 20 * H) }, ctxOf(posts)).code, 'child_unverified');
  assert.equal(G.applyOp(st, { type: 'confirm', parentId: b.id, childId: a.id }, ctxOf(posts)).code, 'time_order');
  const ok = G.applyOp(st, { type: 'confirm', parentId: a.id, childId: b.id, changeNote: '补案例：报价包含什么', draftId: 'd1' }, ctxOf(posts));
  assert.equal(ok.ok, true);
  st = ok.state;
  assert.deepEqual(Object.keys(st.links), [b.id]);
  assert.equal(st.links[b.id].parentId, a.id);
  assert.equal(st.links[b.id].changeNote, '补案例：报价包含什么');
  assert.equal(st.drafts.d1, undefined, '确认后草稿正文不再保留');
});

test('重复确认不新增；续篇已关联到别的原帖时拒绝（不静默改绑），解除后才能重新关联；一条原帖可有多条续篇', () => {
  const a = post(0);
  const b = post(5);
  const c = post(10);
  const posts = [a, b, c];
  let st = G.applyOp(null, { type: 'confirm', parentId: a.id, childId: c.id }, ctxOf(posts)).state;
  const again = G.applyOp(st, { type: 'confirm', parentId: a.id, childId: c.id }, ctxOf(posts));
  assert.equal(again.ok, true);
  assert.equal(again.code, 'exists');
  assert.equal(again.changed, false);
  assert.equal(Object.keys(again.state.links).length, 1);
  const rebind = G.applyOp(st, { type: 'confirm', parentId: b.id, childId: c.id }, ctxOf(posts));
  assert.equal(rebind.ok, false);
  assert.equal(rebind.code, 'child_has_parent');
  assert.equal(G.applyOp(st, { type: 'unlink', childId: c.id, parentId: b.id }, ctxOf(posts)).code, 'stale', '只解除界面上看到的那条');
  st = G.applyOp(st, { type: 'unlink', childId: c.id, parentId: a.id }, ctxOf(posts)).state;
  assert.deepEqual(st.links, {});
  st = G.applyOp(st, { type: 'confirm', parentId: b.id, childId: c.id }, ctxOf(posts)).state;
  assert.equal(st.links[c.id].parentId, b.id);
  st = G.applyOp(st, { type: 'confirm', parentId: a.id, childId: b.id }, ctxOf(posts)).state;
  assert.equal(G.childrenOf(st, a.id).length, 1);
  assert.equal(G.childrenOf(st, b.id).length, 1);
});

test('成环：applyOp 拒绝，读出时也丢弃后确认的成环记录', () => {
  const a = post(0);
  const b = post(10);
  // 帖子时间被改过等异常情况：已有 a → b，再试 b → a
  const weird = [Object.assign({}, a, { createdAt: T0 + 20 * H }), b];
  const st = { links: { [b.id]: { parentId: a.id, childId: b.id, confirmedAt: 1 } } };
  assert.equal(G.applyOp(st, { type: 'confirm', parentId: b.id, childId: a.id }, ctxOf(weird)).code, 'cycle');
  const raw = { links: {
    [b.id]: { parentId: a.id, childId: b.id, confirmedAt: 1 },
    [a.id]: { parentId: b.id, childId: a.id, confirmedAt: 2 },
    '999': { parentId: '999', childId: '999', confirmedAt: 3 },
  } };
  const n = G.normalizeState(raw, 'x');
  assert.deepEqual(Object.keys(n.links), [b.id]);
});

test('跨账号：帖子只在另一个账号的数据里时，存草稿与确认都拒绝', () => {
  const mine = post(0);
  const theirs = post(10);
  const ctxA = ctxOf([mine], 'archasset');
  assert.equal(G.applyOp(null, { type: 'confirm', parentId: mine.id, childId: theirs.id }, ctxA).code, 'child_unverified');
  assert.equal(G.applyOp(null, { type: 'saveDraft', draft: { id: 'd1', parentId: theirs.id, value: 'qa' } }, ctxA).code, 'parent_not_own');
});

test('待确认：新帖还没同步时只记下 ID，不建立关联；早于原帖的 ID 直接拒绝', () => {
  const a = post(0);
  let st = G.applyOp(null, { type: 'saveDraft', draft: { id: 'd1', parentId: a.id, value: 'fix', valueNote: '订正' } }, ctxOf([a])).state;
  assert.equal(G.applyOp(st, { type: 'markPending', draftId: 'd1', childId: sid(T0 - H) }, ctxOf([a])).code, 'time_order');
  assert.equal(G.applyOp(st, { type: 'markPending', draftId: 'd1', childId: a.id }, ctxOf([a])).code, 'self_link');
  const r = G.applyOp(st, { type: 'markPending', draftId: 'd1', childId: sid(T0 + 3 * H) }, ctxOf([a]));
  assert.equal(r.ok, true);
  st = r.state;
  assert.equal(st.drafts.d1.pendingChildId, sid(T0 + 3 * H));
  assert.equal(G.draftStatus(st.drafts.d1), 'pending');
  assert.deepEqual(st.links, {});
});

test('旧版本或缺字段的记录也能读；格式不对、__proto__ 之类的键丢弃；草稿的原帖不能更换', () => {
  const a = post(0);
  const raw = JSON.parse('{"links":{"__proto__":{"parentId":"1","childId":"__proto__"}},"drafts":{"d1":{"id":"d1","parentId":"' + a.id + '","value":"weird","text":5},"bad id":{"id":"bad id","parentId":"1"}}}');
  const n = G.normalizeState(raw, '@ArchAsset');
  assert.equal(n.handle, 'archasset');
  assert.equal(n.v, G.STATE_VERSION);
  assert.deepEqual(n.links, {});
  assert.deepEqual(Object.keys(n.drafts), ['d1']);
  assert.equal(n.drafts.d1.value, '');
  assert.equal(n.drafts.d1.text, '5');
  assert.equal(G.draftStatus(n.drafts.d1), 'note');
  const b = post(2);
  assert.equal(G.applyOp(n, { type: 'saveDraft', draft: { id: 'd1', parentId: b.id, value: 'qa' } }, ctxOf([a, b])).code, 'draft_parent_changed');
  assert.deepEqual(G.normalizeState(undefined, 'x'), G.emptyState('x'));
});

/* ---------- 回看与可比较性 ---------- */

test('可比较性：帖子类型不同或读数时间未知时不可比、不给提升比例；条件一致才给', () => {
  const reply = G.postSide(post(0, { kind: 'reply', impressions: 300 }));
  const main = G.postSide(post(10, { impressions: 900 }));
  const r1 = G.comparability(reply, main);
  assert.equal(r1.comparable, false);
  assert.ok(r1.reasons.includes('kind_differs'));
  assert.ok(r1.reasons.includes('time_unknown'), '数据分析只给累计值，没有读数截至时间');
  assert.equal(r1.uplift, null);
  const same = G.comparability(G.postSide(post(0)), G.postSide(post(10)));
  assert.deepEqual(same.reasons, ['time_unknown']);
  assert.equal(same.uplift, null);
  // 将来有了同条件读数（同来源、同口径、同帖龄）才可比
  const a = Object.assign({}, G.postSide(post(0, { impressions: 200 })), { readAt: T0 + 48 * H });
  const b = Object.assign({}, G.postSide(post(10, { impressions: 300 })), { readAt: T0 + 58 * H });
  const ok = G.comparability(a, b);
  assert.equal(ok.comparable, true);
  assert.equal(ok.uplift, 0.5);
  const older = Object.assign({}, b, { readAt: T0 + 200 * H });
  assert.ok(G.comparability(a, older).reasons.includes('age_differs'));
  const zeroImp = G.postSide(post(10, { impressions: 0, unknown: ['impressions'] }));
  assert.ok(G.comparability(G.postSide(post(0)), zeroImp).reasons.includes('value_missing'));
});

test('回看：上游数据被清空后关联仍在，两侧显示为不在本机、数值未知', () => {
  const a = post(0);
  const b = post(10);
  const st = G.applyOp(null, { type: 'confirm', parentId: a.id, childId: b.id }, ctxOf([a, b])).state;
  const rv = G.reviewModel(st, [], b.id);
  assert.equal(rv.parent.found, false);
  assert.equal(rv.child.impressions, null);
  assert.equal(rv.compare.comparable, false);
  assert.deepEqual(rv.compare.reasons, ['missing_post']);
});

test('确认候选：只列晚于原帖的自己的帖子；文字相近的排前面并标出，已是别的续篇的标出', () => {
  const a = post(0, { text: '同一套住宅的灯光设计费包含哪些工作' });
  const old = post(-5);
  const b = post(5, { text: '今天聊点别的' });
  const c = post(9, { text: '续：同一套住宅，灯具报价和灯光设计费各包含哪些工作' });
  const d = post(12);
  const st = G.applyOp(null, { type: 'confirm', parentId: b.id, childId: d.id }, ctxOf([a, old, b, c, d])).state;
  const list = G.childCandidates(st, [a, old, b, c, d], a.id, { draftText: '续：同一套住宅，灯具报价和灯光设计费各包含哪些工作。' });
  assert.deepEqual(list.map((x) => x.post.id), [c.id, d.id, b.id]);
  assert.equal(list[0].similar, true);
  assert.equal(list[1].linkedTo, b.id);
});

test('【待查】/【待补充】/ [VERIFY] 标记挡住填入；没有标记时不挡', () => {
  assert.equal(G.hasPendingFactMark('报价是【待查】元'), true);
  assert.equal(G.hasPendingFactMark('【待补充：项目面积】'), true);
  assert.equal(G.hasPendingFactMark('costs [VERIFY: price]'), true);
  assert.equal(G.hasPendingFactMark('已经核实过的正文'), false);
});

/* ---------- 请 AI 协助的提示词 ---------- */

test('续篇提示词：素材只有勾选「发给 AI 参考」时才发送；只存笔记时不生成提示词；输出格式可被上游解析', () => {
  const base = { parentText: '原帖：灯光设计费到底买的是什么', parentKind: 'reply', value: 'case', valueNote: '补一个住宅案例', material: '客户 A 的内部报价单', lang: 'zh' };
  const hidden = G.buildSequelPrompt(Object.assign({}, base, { materialPublic: false }));
  assert.ok(hidden.includes('原帖：灯光设计费到底买的是什么'));
  assert.ok(hidden.includes('补一个住宅案例'));
  assert.ok(!hidden.includes('客户 A 的内部报价单'));
  assert.ok(hidden.includes('一条回复'));
  assert.ok(hidden.includes('【待查'));
  const shown = G.buildSequelPrompt(Object.assign({}, base, { materialPublic: true }));
  assert.ok(shown.includes('客户 A 的内部报价单'));
  assert.equal(G.buildSequelPrompt(Object.assign({}, base, { value: 'none' })), '');
  const en = G.buildSequelPrompt(Object.assign({}, base, { lang: 'en', value: 'data' }));
  assert.ok(en.includes('[VERIFY'));
  // 上游解析器会丢掉不足 8 个字的草稿，样例用正常长度
  const parsed = C.parseDraftResponse('WHY: 补了案例\nANGLE: 案例\n```text\n续篇一：同一套住宅的报价拆开看\n```\nANGLE: 答疑\n```text\n续篇二：读者问得最多的三个问题\n```');
  assert.deepEqual(parsed.drafts, ['续篇一：同一套住宅的报价拆开看', '续篇二：读者问得最多的三个问题']);
  assert.deepEqual(parsed.angles, ['案例', '答疑']);
  assert.deepEqual(G.sendScopeItems(Object.assign({}, base, { materialPublic: false }), 'zh'), ['原帖正文', '你选的新增方向与说明']);
  assert.deepEqual(G.sendScopeItems(Object.assign({}, base, { materialPublic: true }), 'zh'), ['原帖正文', '你选的新增方向与说明', '本次素材']);
  assert.deepEqual(G.sendScopeItems(Object.assign({}, base, { materialPublic: true, material: '  ' }), 'zh'), ['原帖正文', '你选的新增方向与说明'], '勾选但素材为空时不列');
});

test('X Creator OS 引擎：续写有自己的规则（原帖是本人的帖子）与发送范围说明', () => {
  assert.equal(XD.normalizeKind('sequel'), 'sequel');
  const msgs = XD.buildMessages('PROMPT', { handle: 'ArchAsset', kind: 'sequel' });
  assert.match(msgs[0].content, /创作者本人已发布的原帖】是创作者自己的帖子/);
  assert.match(msgs[0].content, /^6\. /m, '语言规则与写稿相同');
  assert.doesNotMatch(msgs[0].content, /不要照搬其中的观点、数据、案例或经历/);
  const draftMsgs = XD.buildMessages('PROMPT', { handle: 'ArchAsset', kind: 'draft' });
  assert.match(draftMsgs[0].content, /不要照搬其中的观点、数据、案例或经历/, '其他写稿规则不变');
  const scope = XD.sendScopeText({ id: 'xcos', mode: 'api', aiEnabled: true }, 'sequel', {});
  assert.match(scope, /请 AI 协助/);
  assert.match(scope, /你选的新增方向与说明（勾选了「发给 AI 参考」时还有本次素材）/, '不随勾选变化，写明条件');
  assert.match(scope, /不发送其他帖子/);
});

/* ---------- 开关 ---------- */

test('开关：默认开启；X Creator OS 总开关或本功能关闭时都不启用', () => {
  assert.equal(G.featureOn(Safety.normalizeConfig(null)), true);
  assert.equal(G.featureOn(Safety.normalizeConfig({ growth: { enabled: false } })), false);
  assert.equal(G.featureOn(Safety.normalizeConfig({ enabled: false })), false);
  assert.equal(G.featureOn(null), false, '配置没读到时按关闭处理');
  assert.equal(Safety.normalizeConfig({ growth: { enabled: false } }).growth.enabled, false);
});

/* ---------- 后台：唯一写入口 ---------- */

test('对照：每个标签页各一份页内队列时，两个标签页同时写同一个键会互相覆盖', async () => {
  const area = fakeArea({}, { delay: true });
  const tab1 = XS.createStore(area);
  const tab2 = XS.createStore(area);
  await Promise.all([
    tab1.updateData('archasset', (d) => { d.handled.a = { at: 1 }; }),
    tab2.updateData('archasset', (d) => { d.handled.b = { at: 2 }; }),
  ]);
  const saved = area.data['xcos:data:archasset'].handled;
  assert.equal(Object.keys(saved).length, 1, '其中一个标签页的写入丢失：所以续写记录不挂在账号对象上、也不在页内排队');
});

test('后台串行写入：两个标签页同时保存不同草稿、同时确认同一对帖子，都不丢不重', async () => {
  const a = post(0);
  const b = post(10);
  const area = fakeArea({ 'acct:archasset': { handle: 'ArchAsset', posts: [a, b] } }, { delay: true });
  const saves = [];
  for (let i = 0; i < 6; i++) {
    saves.push(bgOp(area, 'ArchAsset', { type: 'saveDraft', draft: { id: `d${i}`, parentId: a.id, value: 'qa', valueNote: `问题 ${i}` } }));
  }
  const rs = await Promise.all(saves);
  assert.ok(rs.every((r) => r.ok));
  assert.equal(Object.keys(area.data['xcos:growth:archasset'].drafts).length, 6);
  const confirms = await Promise.all([
    bgOp(area, 'archasset', { type: 'confirm', parentId: a.id, childId: b.id, draftId: 'd0' }),
    bgOp(area, 'archasset', { type: 'confirm', parentId: a.id, childId: b.id, draftId: 'd1' }),
  ]);
  assert.ok(confirms.every((r) => r.ok));
  assert.deepEqual(confirms.map((r) => r.code).sort(), ['', 'exists']);
  const st = area.data['xcos:growth:archasset'];
  assert.equal(Object.keys(st.links).length, 1);
  assert.equal(Object.keys(st.drafts).length, 4);
});

test('后台：帖子归属以存储里该账号的数据为准；账号之间互不可见；只接受本扩展与 x.com 的请求', async () => {
  const mine = post(0);
  const theirs = post(10);
  const area = fakeArea({
    'acct:archasset': { handle: 'ArchAsset', posts: [mine] },
    'acct:asimo': { handle: 'ASIMO', posts: [theirs] },
  });
  const cross = await bgOp(area, 'archasset', { type: 'confirm', parentId: mine.id, childId: theirs.id });
  assert.equal(cross.code, 'child_unverified');
  await bgOp(area, 'archasset', { type: 'saveDraft', draft: { id: 'd1', parentId: mine.id, value: 'case' } });
  assert.ok(area.data['xcos:growth:archasset']);
  assert.equal(area.data['xcos:growth:asimo'], undefined);
  const r = await bgOp(area, 'asimo', { type: 'saveDraft', draft: { id: 'd1', parentId: mine.id, value: 'case' } });
  assert.equal(r.code, 'parent_not_own');
  const evil = await bgOp(area, 'archasset', { type: 'clear' }, { sender: { id: 'ext-test', url: 'https://evil.example/' } });
  assert.equal(evil.code, 'untrusted_sender');
  const bad = await bgOp(area, '../acct', { type: 'clear' });
  assert.equal(bad.code, 'bad_handle');
  assert.ok(area.data['xcos:growth:archasset'], '被拒绝的请求不改数据');
});

test('后台：功能关闭时拒绝写入（清除除外），已有记录保留', async () => {
  const a = post(0);
  const area = fakeArea({
    'acct:archasset': { handle: 'ArchAsset', posts: [a] },
    'xcos:config': { enabled: true, growth: { enabled: false } },
    'xcos:growth:archasset': { links: {}, drafts: { d0: { id: 'd0', parentId: a.id, value: 'qa', updatedAt: 1 } } },
  });
  const r = await bgOp(area, 'archasset', { type: 'saveDraft', draft: { id: 'd1', parentId: a.id, value: 'qa' } });
  assert.equal(r.code, 'disabled');
  assert.ok(area.data['xcos:growth:archasset'].drafts.d0);
  const cleared = await bgOp(area, 'archasset', { type: 'clear' });
  assert.equal(cleared.ok, true);
  assert.deepEqual(area.data['xcos:growth:archasset'].drafts, {});
});

test('清除：本账号清除只动本账号；设置页「清除评估、决策、续写与草稿」清掉所有账号的续写记录；备份带上续写记录', async () => {
  const a = post(0);
  const area = fakeArea({
    'acct:archasset': { handle: 'ArchAsset', posts: [a] },
    'xcos:growth:archasset': { links: {}, drafts: { d0: { id: 'd0', parentId: a.id, value: 'qa', updatedAt: 1 } } },
    'xcos:growth:asimo': { links: {}, drafts: { d9: { id: 'd9', parentId: '42', value: 'qa', updatedAt: 1 } } },
  });
  await bgOp(area, 'archasset', { type: 'clear' });
  assert.deepEqual(area.data['xcos:growth:archasset'].drafts, {});
  assert.ok(area.data['xcos:growth:asimo'].drafts.d9);
  const store = XS.createStore(area);
  const backup = await store.exportBackup(T0);
  assert.ok(backup.growth.asimo.drafts.d9);
  const removed = await store.clear({ scope: 'data' });
  assert.ok(removed.includes('xcos:growth:asimo'));
  assert.equal(area.data['xcos:growth:asimo'], undefined);
  assert.ok(area.data['acct:archasset'], '上游数据不动');
});

/* ---------- 面板控制（假 host，不依赖浏览器） ---------- */

function makeEnv(opts) {
  const o = opts || {};
  const posts = o.posts || [];
  const storage = Object.assign({ [`acct:${(o.handle || 'ArchAsset').toLowerCase()}`]: { handle: o.handle || 'ArchAsset', posts } }, o.storage || {});
  const area = fakeArea(storage);
  let n = 0;
  const env = {
    handle: o.handle || 'ArchAsset',
    acct: { handle: o.handle || 'ArchAsset', posts: clone(posts) },
    ui: {},
    enabled: o.enabled !== false,
    renders: 0,
    aiCalls: [],
    fills: [],
    ops: [],
    aiImpl: null,
    now: T0 + 500 * H,
    area,
    html: '',
  };
  env.render = () => {
    const parts = GV.renderSequelParts({ allPosts: env.acct.posts, tz: 'UTC', settings: {} }, env.ui, { lang: 'zh' });
    env.html = parts ? parts.headHtml + parts.mainHtml : '';
  };
  const host = {
    getHandle: () => env.handle,
    getAcct: () => env.acct,
    getUi: () => env.ui,
    render: () => { env.renders++; env.render(); },
    lang: () => 'zh',
    callAi: (prompt, opt) => {
      env.aiCalls.push({ prompt, opt });
      return env.aiImpl ? env.aiImpl(prompt, opt) : Promise.resolve({ ok: false, error: 'AI 未配置' });
    },
    outputLang: () => null,
    fill: (text) => { env.fills.push(text); return Promise.resolve({ ok: true }); },
    enabled: () => env.enabled,
    newId: () => `d${++n}`,
    now: () => env.now,
    sendOp: (handle, op) => { env.ops.push({ handle, op }); return bgOp(area, handle, op, { now: env.now }); },
    loadState: async (handle) => (await area.get(G.storageKey(handle)))[G.storageKey(handle)],
  };
  env.ctl = SQ.createController(host);
  env.input = (field, value) => env.ctl.onInput(field === 'materialPublic' ? { dataset: { seqField: field }, checked: value } : { dataset: { seqField: field }, value });
  env.sq = () => env.ui.copilot && env.ui.copilot.sequel;
  env.stored = () => G.normalizeState(area.data[G.storageKey(env.handle)], env.handle);
  return env;
}

test('选方向后的重绘被输入框焦点挡住时，输入会补上选中态与「先选方向」提示', async () => {
  const a = post(0, { text: '灯光设计费到底买的是什么' });
  const env = makeEnv({ posts: [a] });
  env.ctl.open(a.id);
  await flush();
  env.render();
  assert.match(env.html, /data-seq-needvalue>/, '未选方向时显示提示');
  await env.ctl.onAction('seq-value', { v: 'qa' });
  env.render();
  assert.match(env.html, /data-seq-needvalue hidden>/, '选了方向后提示隐藏');
  // 模拟 DOM 仍是选方向前的样子（重绘被焦点挡住），输入时 syncDom 补上
  const el = (attrs) => ({ hidden: false, disabled: false, textContent: '', dataset: attrs.dataset || {}, cls: new Set(), attrs: {},
    classList: { toggle(c, on) { if (on) this.owner.cls.add(c); else this.owner.cls.delete(c); } },
    setAttribute(k, v) { this.attrs[k] = v; } });
  const mk = (attrs) => { const e = el(attrs); e.classList.owner = e; return e; };
  const hint = mk({});
  const chips = ['case', 'qa', 'fix', 'data', G.NOTE_ONLY].map((v) => mk({ dataset: { v } }));
  const scope = {
    querySelector: (sel) => (sel === '[data-seq-needvalue]' ? hint : null),
    querySelectorAll: (sel) => (sel === '[data-act="seq-value"]' ? chips : []),
  };
  env.ctl.onInput({ dataset: { seqField: 'text' }, value: '读者问得最多的三个问题' }, scope);
  assert.equal(hint.hidden, true);
  assert.deepEqual(chips.map((c) => c.cls.has('on')), [false, true, false, false, false]);
  assert.equal(chips[1].attrs['aria-pressed'], 'true');
  assert.equal(chips[0].attrs['aria-pressed'], 'false');
});

test('没配置 AI、没有任何快照：选帖、手写、填入、确认、回看、解除都能完成；打开与刷新不调用模型', async () => {
  const a = post(0, { text: '灯光设计费到底买的是什么' });
  const b = post(30, { text: '续：同一套住宅，灯具报价和灯光设计费各包含哪些工作' });
  const env = makeEnv({ posts: [a] });
  assert.equal(env.ctl.open(a.id), true);
  await flush();
  for (let i = 0; i < 5; i++) env.render();
  assert.equal(env.sq().view, 'write');
  assert.match(env.html, /这次多给读者什么？/);
  assert.match(env.html, /灯光设计费到底买的是什么/);
  assert.match(env.html, /时间未知/);
  assert.equal(env.aiCalls.length, 0, '打开与刷新不调用模型');

  await env.ctl.onAction('seq-value', { v: 'case' });
  env.input('valueNote', '补一个住宅案例');
  env.input('text', '续：同一套住宅，灯具报价和灯光设计费各包含哪些工作');
  assert.equal(await env.ctl.onAction('seq-fill', {}), true);
  assert.deepEqual(env.fills, ['续：同一套住宅，灯具报价和灯光设计费各包含哪些工作']);
  assert.deepEqual(env.stored().links, {}, '填入不建立关联');
  assert.equal(Object.keys(env.stored().drafts).length, 1, '填入后自动存草稿，便于发布后回来确认');

  // 发布后数据分析同步到了新帖
  env.acct.posts.push(b);
  env.area.data['acct:archasset'].posts.push(clone(b));
  assert.equal(await env.ctl.onAction('seq-to-confirm', {}), true);
  assert.equal(env.sq().view, 'confirm');
  assert.match(env.html, /文字相近/);
  assert.deepEqual(env.stored().links, {}, '文字相近只是提示');
  await env.ctl.onAction('seq-pick', { id: b.id });
  assert.equal(await env.ctl.onAction('seq-confirm', {}), true);
  assert.equal(env.sq().view, 'review');
  assert.equal(env.stored().links[b.id].parentId, a.id);
  assert.equal(env.stored().links[b.id].changeNote, '补案例：补一个住宅案例');
  assert.match(env.html, /已由你确认/);
  assert.match(env.html, /不可比，只列原值/);
  assert.doesNotMatch(env.html, /%/);

  assert.equal(await env.ctl.onAction('seq-unlink', { child: b.id }), false, '第一次点只是确认提示');
  assert.match(env.html, /再点一次确认解除/);
  assert.equal(await env.ctl.onAction('seq-unlink', { child: b.id }), true);
  assert.deepEqual(env.stored().links, {});
  assert.equal(env.aiCalls.length, 0, '整个流程没有调用模型');
});

test('开头 14 字相同、复制、填入或上游采用记录自动匹配，都不建立确认关系', async () => {
  const a = post(0, { text: '原帖' });
  const twin1 = post(10, { text: '一二三四五六七八九十一二三四：第一条' });
  const twin2 = post(11, { text: '一二三四五六七八九十一二三四：第二条' });
  const env = makeEnv({ posts: [a, twin1, twin2] });
  env.ctl.open(a.id);
  await flush();
  await env.ctl.onAction('seq-value', { v: 'qa' });
  env.input('text', '一二三四五六七八九十一二三四：第一条');
  await env.ctl.onAction('seq-fill', {});
  // 上游的采用记录按开头 14 字匹配到帖子
  const acct = { posts: env.acct.posts, copilot: {} };
  C.recordAdoptedDraft(acct, { text: '一二三四五六七八九十一二三四：第一条' }, T0);
  assert.equal(C.reconcileAdopted(acct), 1);
  await env.ctl.onAction('seq-to-confirm', {});
  assert.deepEqual(env.stored().links, {});
  assert.equal(env.ops.filter((x) => x.op.type === 'confirm').length, 0);
});

test('回复延展成主帖：保留来源类型，两者不算提升率', async () => {
  const reply = post(0, { kind: 'reply', text: '回复：灯光设计和灯具是两回事', impressions: 320 });
  const main = post(20, { text: '主帖：灯具报价和设计费各包含什么', impressions: 2400 });
  const env = makeEnv({ posts: [reply, main] });
  env.ctl.open(reply.id);
  await flush();
  assert.match(env.html, /回复/);
  await env.ctl.onAction('seq-value', { v: 'case' });
  await env.ctl.onAction('seq-to-confirm', {});
  await env.ctl.onAction('seq-pick', { id: main.id });
  await env.ctl.onAction('seq-confirm', {});
  const link = env.stored().links[main.id];
  assert.equal(link.parentKind, 'reply');
  assert.equal(link.childKind, 'post');
  assert.match(env.html, /两条帖子类型不同/);
  assert.doesNotMatch(env.html, /%/);
});

test('切到另一个账号：面板关闭，迟到的 AI 回复丢弃且不写入新账号；新账号看不到前者的记录', async () => {
  const a = post(0, { text: '觀筑先生的原帖' });
  const env = makeEnv({ posts: [a], handle: 'ArchAsset' });
  env.ctl.open(a.id);
  await flush();
  await env.ctl.onAction('seq-value', { v: 'qa' });
  await env.ctl.onAction('seq-save', {});
  let release;
  env.aiImpl = () => new Promise((r) => { release = r; });
  const pending = env.ctl.onAction('seq-ai', {});
  assert.equal(env.aiCalls.length, 1);
  // 账号切换（main.js setHandle → onHandle）
  env.handle = 'ASIMO';
  env.acct = { handle: 'ASIMO', posts: [] };
  assert.equal(env.ctl.onHandle('ASIMO'), true);
  assert.equal(env.ui.copilot.open, false);
  release({ ok: true, text: 'WHY: x\nANGLE: y\n```text\n迟到的草稿\n```' });
  await pending;
  const opsBefore = env.ops.length;
  await flush();
  assert.equal(env.ops.length, opsBefore);
  assert.equal(env.area.data['xcos:growth:asimo'], undefined);
  assert.ok(env.ui.copilot.sequel.ai.loading, '回复没有被应用');
  // 新账号打开续篇首页：只读自己的键
  assert.equal(env.ctl.openHome(), true);
  await flush();
  assert.match(env.html, /还没有草稿或笔记/);
  assert.doesNotMatch(env.html, /觀筑先生的原帖/);
});

test('请 AI 协助：只在点击时调用；素材取消勾选「发给 AI 参考」时不发送；回复只放在内存，用哪版由作者选', async () => {
  const a = post(0, { text: '原帖正文' });
  const env = makeEnv({ posts: [a] });
  env.ctl.open(a.id);
  await flush();
  await env.ctl.onAction('seq-value', { v: 'data' });
  env.input('valueNote', '补上报价数字');
  env.input('material', '私下的报价单');
  env.input('materialPublic', false);
  env.aiImpl = async () => ({ ok: true, text: 'WHY: 补了数据\nANGLE: 数字\n```text\n报价是【待查】元\n```\nANGLE: 对比\n```text\n两种报价各自包含的工作内容\n```' });
  await env.ctl.onAction('seq-ai', {});
  assert.equal(env.aiCalls.length, 1);
  assert.equal(env.aiCalls[0].opt.xcosKind, 'sequel');
  assert.ok(!env.aiCalls[0].prompt.includes('私下的报价单'));
  assert.equal(env.sq().ai.drafts.length, 2);
  assert.ok(!JSON.stringify(env.area.data).includes('两种报价各自包含的工作内容'), 'AI 回复不落库');
  env.input('materialPublic', true);
  await env.ctl.onAction('seq-ai', {});
  assert.ok(env.aiCalls[1].prompt.includes('私下的报价单'));
  await env.ctl.onAction('seq-ai-use', { idx: 0 });
  assert.equal(env.sq().text, '报价是【待查】元');
  assert.equal(await env.ctl.onAction('seq-fill', {}), false, '有【待查】时不能填入');
  assert.equal(env.fills.length, 0);
  await env.ctl.onAction('seq-ai-undo', {});
  assert.equal(env.sq().text, '');
});

test('没有新增价值：只能存笔记，不能请 AI、不能填入', async () => {
  const a = post(0);
  const env = makeEnv({ posts: [a] });
  env.ctl.open(a.id);
  await flush();
  await env.ctl.onAction('seq-value', { v: 'none' });
  env.input('valueNote', '想补一个案例，还没找到能公开的');
  assert.match(env.html, /保存笔记/);
  assert.doesNotMatch(env.html, /data-act="seq-ai"/);
  assert.equal(GV.writeState(env.sq()).canAi, false);
  assert.equal(await env.ctl.onAction('seq-ai', {}), false);
  assert.equal(await env.ctl.onAction('seq-fill', {}), false);
  await env.ctl.onAction('seq-save', {});
  const d = Object.values(env.stored().drafts)[0];
  assert.equal(d.value, 'none');
  assert.equal(d.text, '');
  assert.equal(env.aiCalls.length, 0);
});

test('新帖还没同步：粘贴链接只记为待确认；同步后从首页「去确认」再确认', async () => {
  const a = post(0);
  const b = post(6, { text: '刚发的续篇' });
  const env = makeEnv({ posts: [a] });
  env.ctl.open(a.id);
  await flush();
  await env.ctl.onAction('seq-value', { v: 'fix' });
  await env.ctl.onAction('seq-to-confirm', {});
  env.input('confirmInput', `https://x.com/someone/status/${b.id}`);
  assert.equal(await env.ctl.onAction('seq-check', {}), false);
  assert.match(env.html, /其他账号的帖子/);
  env.input('confirmInput', `https://x.com/ArchAsset/status/${b.id}`);
  assert.equal(await env.ctl.onAction('seq-check', {}), true);
  assert.deepEqual(env.stored().links, {});
  const draftId = env.sq().draftId;
  assert.equal(env.stored().drafts[draftId].pendingChildId, b.id);
  // 同步到了
  env.acct.posts.push(b);
  env.area.data['acct:archasset'].posts.push(clone(b));
  await env.ctl.onAction('seq-back', {});
  assert.match(env.html, /待确认/);
  await env.ctl.onAction('seq-resume', { draft: draftId });
  assert.equal(env.sq().view, 'confirm');
  assert.equal(env.sq().confirmChildId, b.id);
  await env.ctl.onAction('seq-confirm', {});
  assert.equal(env.stored().links[b.id].parentId, a.id);
});

test('原帖正文缺失时请作者补入（只用于本次）；首页粘贴链接选帖与报错', async () => {
  const a = post(0, { text: '' });
  const env = makeEnv({ posts: [a] });
  env.ctl.openHome();
  await flush();
  env.input('lookup', 'https://x.com/other/status/123456');
  await env.ctl.onAction('seq-lookup', {});
  assert.match(env.html, /其他账号的帖子/);
  env.input('lookup', a.id);
  await env.ctl.onAction('seq-lookup', {});
  assert.equal(env.sq().view, 'write');
  assert.match(env.html, /请把原帖正文粘贴到下面/);
  await env.ctl.onAction('seq-value', { v: 'qa' });
  assert.equal(GV.writeState(env.sq()).canAi, false, '没有原帖正文时不能请 AI');
  env.input('parentTextInput', '作者补入的原帖正文');
  assert.equal(GV.writeState(env.sq()).canAi, true);
  await env.ctl.onAction('seq-save', {});
  assert.ok(!JSON.stringify(env.area.data['xcos:growth:archasset']).includes('作者补入的原帖正文'), '补入的正文不保存');
});

test('功能关闭：不打开面板、不显示入口；已打开的面板随配置关闭', async () => {
  const a = post(0);
  const env = makeEnv({ posts: [a], enabled: false });
  assert.equal(env.ctl.open(a.id), false);
  assert.equal(env.ctl.openHome(), false);
  assert.equal(env.ui.copilot, undefined);
  env.enabled = true;
  env.ctl.open(a.id);
  await flush();
  env.enabled = false;
  assert.equal(env.ctl.onConfigChange(), true);
  assert.equal(env.ui.copilot.open, false);
});

test('另一个标签页写入后，本页面板同步显示', async () => {
  const a = post(0);
  const env = makeEnv({ posts: [a] });
  env.ctl.openHome();
  await flush();
  const other = G.applyOp(null, { type: 'saveDraft', draft: { id: 'x1', parentId: a.id, value: 'qa', valueNote: '另一个标签页写的' } }, ctxOf([a])).state;
  assert.equal(env.ctl.onStorageChange('xcos:growth:archasset', other), true);
  assert.match(env.html, /答疑/);
  assert.equal(env.ctl.onStorageChange('xcos:growth:asimo', other), false, '别的账号的键不影响本面板');
});

/* ---------- 画面 ---------- */

test('面板 HTML：用户与帖子文字全部转义；缺值显示「—」', async () => {
  const evil = '<img src=x onerror=alert(1)>';
  const a = post(0, { text: evil, impressions: 0, unknown: ['impressions'], bookmarks: 0 });
  const b = post(10, { text: evil });
  const env = makeEnv({ posts: [a, b] });
  env.ctl.open(a.id);
  await flush();
  env.input('valueNote', evil);
  await env.ctl.onAction('seq-value', { v: 'case' });
  assert.ok(!env.html.includes('<img'));
  assert.ok(env.html.includes('&lt;img'));
  assert.match(env.html, /<b>—<\/b>/, '缺值显示 —');
  assert.match(env.html, /<b>0<\/b>/, '真零显示 0');
});

test('「近期我的爆款」：功能开启时每行有「续写」（与链接并列，不嵌在链接里），关闭时与原来一致', () => {
  const view = require('../src/content/view.js');
  const store = require('../src/core/store.js');
  const now = T0 + 2 * 24 * H;
  const acct = store.emptyAccount('ArchAsset');
  acct.posts = [post(1, { text: '第一条' }), post(2, { text: '第二条', kind: 'reply' }), post(3, { text: '第三条' })];
  acct.daily = { '2026-11-30': { imp: 1200, impV: 300 }, '2026-12-01': { imp: 1500, impV: 420 }, '2026-12-02': { imp: 900, impV: 200 } };
  const settings = Object.assign({}, store.DEFAULT_SETTINGS, { lang: 'zh', tab: 'post', range: 7 });
  const off = view.render(view.buildModel(acct, settings, now), { collapsed: false });
  assert.ok(!off.includes('data-act="seq-open"'));
  assert.ok(!off.includes('post-row'));
  globalThis.XP = Object.assign(globalThis.XP || {}, {
    growthView: GV,
    safety: { isLoaded: () => true, getConfig: () => Safety.normalizeConfig(null), allows: () => false },
  });
  try {
    const m = view.buildModel(acct, settings, now);
    assert.equal(m.allPosts.length, 3);
    const on = view.render(m, { collapsed: false });
    assert.equal((on.match(/data-act="seq-open"/g) || []).length, m.top.length);
    assert.match(on, /data-act="seq-home"/);
    const headOf = (html) => (html.match(/<div class="tophead">[\s\S]*?<\/div>\s*<div class="tophead small">[\s\S]*?<\/div>/) || [''])[0];
    assert.ok(headOf(on), '找到标题行');
    // 「回复」标签只在 X Creator OS 开启时有（xcos-top-reply.test.js），其余与关闭时完全相同
    assert.equal(headOf(on).replace(/<button class="seg" data-act="tab" data-v="reply">[\s\S]*?<\/button>/, ''), headOf(off), '续篇的入口在列表下方，不挤占标题行');
    assert.ok(!/<a class="post[^>]*>(?:(?!<\/a>)[\s\S])*seq-open/.test(on), '按钮不在链接里');
    // 关闭本功能：与原来相同
    globalThis.XP.safety.getConfig = () => Safety.normalizeConfig({ growth: { enabled: false } });
    // 总开关打开时，标题栏的 Pro 入口换成云端同步（xcos-sync），与本功能无关，比较时不算
    const rest = (html) => html.replace(/<button type="button" class="pro-head-btn[\s\S]*?<\/button>|<button class="seg" data-act="tab" data-v="reply">[\s\S]*?<\/button>/g, '');
    assert.equal(rest(view.render(view.buildModel(acct, settings, now), { collapsed: false })), rest(off));
    // 排行与数值不受影响
    assert.deepEqual(view.buildModel(acct, settings, now).top.map((p) => [p.id, p.impressions]), m.top.map((p) => [p.id, p.impressions]));
  } finally {
    delete globalThis.XP.growthView;
    delete globalThis.XP.safety;
  }
});

test('接线：manifest 加载顺序、main.js 挂钩、后台消息、设置页开关与 check 脚本', () => {
  const manifest = JSON.parse(read('manifest.json'));
  const js = manifest.content_scripts[1].js;
  const idx = (f) => js.indexOf(f);
  assert.ok(idx('src/core/growth.js') >= 0 && idx('src/core/growth.js') < idx('src/content/growth-view.js'));
  assert.ok(idx('src/content/growth-view.js') > idx('src/content/xcos-view.js'));
  assert.ok(idx('src/content/sequel.js') > idx('src/content/growth-view.js') && idx('src/content/sequel.js') < idx('src/content/main.js'));
  assert.deepEqual(manifest.permissions, ['storage'], '没有新增权限');
  const main = read('src', 'content', 'main.js');
  assert.match(main, /window\.XP\.sequelHost = \{/);
  assert.match(main, /sequelCall\('onHandle', h\)/);
  assert.match(main, /act\.startsWith\('seq-'\)/);
  assert.match(main, /activeEl\.classList\.contains\('cp-seq-inp'\)/);
  assert.match(main, /fillComposerText\(text, Object\.assign\(\{ autoPublish: false \}, xcosFillOpts\(\)\)\)/, '续写只填入，不自动发布');
  const bg = read('src', 'background.js');
  assert.match(bg, /msg\.type === 'xcos:growth-op'/);
  assert.match(bg, /importScripts\('core\/growth\.js'\)/);
  const opts = read('src', 'options', 'options.js');
  assert.match(opts, /Safety\.save\(\{ growth: \{ enabled: checked \} \}\)/);
  const pkg = JSON.parse(read('package.json'));
  for (const f of ['src/core/growth.js', 'src/content/growth-view.js', 'src/content/sequel.js']) assert.ok(pkg.scripts.check.includes(`node --check ${f}`), f);
});

test('本次素材：填写后自动勾选「发给 AI 参考」、清空后取消；作者点过就不再自动改；换原帖重置；局部更新勾选框与发送内容', async () => {
  const a = post(0, { text: '原帖正文' });
  const b = post(5, { text: '另一条' });
  const env = makeEnv({ posts: [a, b] });
  env.ctl.open(a.id);
  await flush();
  await env.ctl.onAction('seq-value', { v: 'case' });
  env.render();
  assert.match(env.html, /data-seq-field="materialPublic"> 发给 AI 参考（不勾选则只留在本机）<\/label>/, '默认不勾选');
  assert.match(env.html, /data-seq-scope>「请 AI 协助」只在你点击时发送：原帖正文、你选的新增方向与说明。素材与 AI 回复都不保存。</);

  // 重绘被输入框焦点挡住时，onInput 的局部更新补上勾选框与发送内容
  const box = { checked: false };
  const scopeEl = { textContent: '' };
  const scope = { querySelector: (sel) => (sel === '[data-seq-field="materialPublic"]' ? box : (sel === '[data-seq-scope]' ? scopeEl : null)), querySelectorAll: () => [] };
  const type = (value) => env.ctl.onInput({ dataset: { seqField: 'material' }, value }, scope);
  type('读者');
  assert.equal(env.sq().materialPublic, true, '有内容自动勾选');
  assert.equal(box.checked, true);
  assert.equal(scopeEl.textContent, '「请 AI 协助」只在你点击时发送：原帖正文、你选的新增方向与说明、本次素材。素材与 AI 回复都不保存。');
  type('   ');
  assert.equal(env.sq().materialPublic, false, '清空（只剩空白）时取消');
  assert.equal(box.checked, false);
  assert.equal(scopeEl.textContent, '「请 AI 协助」只在你点击时发送：原帖正文、你选的新增方向与说明。素材与 AI 回复都不保存。');

  // 作者自己取消后，再输入也不自动勾选，素材不发送
  type('客户 A 的内部报价');
  env.ctl.onInput({ dataset: { seqField: 'materialPublic' }, checked: false }, scope);
  type('客户 A 的内部报价单');
  assert.equal(env.sq().materialPublic, false);
  assert.equal(box.checked, false);
  env.aiImpl = async () => ({ ok: true, text: 'WHY: x\nANGLE: a\n```text\n续篇草稿一条\n```' });
  await env.ctl.onAction('seq-ai', {});
  assert.ok(!env.aiCalls[0].prompt.includes('客户 A 的内部报价单'));
  // 作者自己勾选后，清空也不自动取消
  env.ctl.onInput({ dataset: { seqField: 'materialPublic' }, checked: true }, scope);
  type('');
  assert.equal(env.sq().materialPublic, true);
  type('公开的案例数据');
  await env.ctl.onAction('seq-ai', {});
  assert.ok(env.aiCalls[1].prompt.includes('公开的案例数据'));

  // 换一条原帖：素材与勾选重置，重新自动勾选
  env.ctl.open(b.id);
  await flush();
  assert.equal(env.sq().material, '');
  assert.equal(env.sq().materialPublic, false);
  assert.equal(env.sq().materialPublicSet, false);
  await env.ctl.onAction('seq-value', { v: 'case' });
  env.input('material', '新素材');
  assert.equal(env.sq().materialPublic, true);
});
