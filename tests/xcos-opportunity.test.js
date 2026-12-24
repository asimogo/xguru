'use strict';
/* X Creator OS · 选题工作台的本地研究逻辑（docs/ARCHITECTURE.md §7.25）。人物、园区、数字均为虚构。 */
const test = require('node:test');
const assert = require('node:assert/strict');

const O = require('../src/core/xcos-opportunity.js');
const PF = require('../src/core/prefilter.js');
const S = require('../src/core/store.js');
const XS = require('../src/core/xcos-store.js');
const I = require('../src/core/xcos-sync-items.js');
const UP = require('../src/core/xcos-pack.js');
const Safety = require('../src/core/safety.js');
const XDS = require('../src/core/xcos-drafts.js');
const Bg = require('../src/background.js');

const H = 3600000;
const MIN = 60000;
const NOW = Date.UTC(2026, 11, 24, 4);
const ME = 'my_account';
const RUNTIME = { id: 'ext-test' };
const SENDER = { id: 'ext-test', url: 'https://x.com/home' };
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const tw = (id, authorHandle, text, hoursAgo, x) => Object.assign({ id: String(id), authorHandle, text, createdAt: NOW - hoursAgo * H, views: 1000, likes: 10, replies: 3, retweets: 2, quotes: 0, bookmarks: 5, observedAt: NOW }, x || {});

/* ---------- 验收故事：A 公告、B C 转载、D 实测、E 修订；另有海防同名园区 ---------- */
const NOTICE = 'https://anhe-park.example/notice/2026-011';
const STORY = [
  tw(1001, 'park_a', '北宁安和工业园一期招商公告：一期投资额 2 亿元，占地 30 公顷，明年开园。', 10, { links: [`${NOTICE}?utm_source=x`] }),
  tw(1002, 'repost_b', '快讯！安和工业园一期开始招商，投资额 2 亿元，占地 30 公顷', 9, { links: [`https://www.anhe-park.example/notice/2026-011?utm_medium=t`] }),
  tw(1003, 'repost_c', '转：安和工业园一期招商了，大家看看', 8, { quotedStatusId: '1001' }),
  tw(1004, 'walker_d', '实地去了安和工业园一期，班车末班 21:40，站牌在北门。', 6),
  tw(1005, 'editor_e', '安和工业园更新公告：一期投资额调整为 3 亿元', 3, { links: [`${NOTICE}?version=2`] }),
  tw(1006, 'other_f', '海防安和工业园一期招商，投资额 5 亿元', 5),
];
const src = (list) => list.map((x) => O.sourceFrom(x, 'radar'));
const group = (list, ov) => O.groupSources(src(list), ov, NOW);
const rel = (e) => Object.fromEntries(e.members.map((m) => [m.source.id, m.relation]));

test('T02 同一事件：转载只算一个来源根，实测与修订各自可追溯，海防同名园区另成一组；次序不影响结果', () => {
  const { events } = group(STORY);
  assert.deepEqual(events.map((e) => e.memberIds), [['1001', '1002', '1003', '1004', '1005'], ['1006']]);
  const [e] = events;
  assert.deepEqual([e.authors, e.roots, e.representativeId], [5, 3, '1001']);
  assert.deepEqual(rel(e), { 1001: 'head', 1002: 'repeat', 1003: 'repeat', 1004: 'complement', 1005: 'conflict' });
  assert.ok(e.conflicts.some((c) => c.kind === 'conflict' && c.measure === '投资额' && c.a.raw === '2 亿元' && c.b.raw === '3 亿元'));
  assert.deepEqual(e.related, [{ id: '1006', label: '地点不同' }]);
  const shape = (g) => g.events.map((x) => [x.id, x.representativeId, x.memberIds, rel(x), x.clue]);
  for (const order of [[5, 4, 3, 2, 1, 0], [2, 0, 5, 3, 1, 4], [4, 2, 0, 1, 5, 3]]) assert.deepEqual(shape(group(order.map((i) => STORY[i]))), shape({ events }));
});

test('T02 人工拆分、合并、移出：立即生效、刷新后还在、可以撤销；不靠相似关系传递', () => {
  const ctx = { handle: ME, now: NOW };
  let st = O.applyOp(undefined, { type: 'override', kind: 'split', pairs: ['1001', '1002', '1003', '1005'].map((x) => [x, '1004']), opId: 'op1' }, ctx).state;
  assert.deepEqual(group(STORY, st.overrides).events.map((e) => e.memberIds), [['1001', '1002', '1003', '1005'], ['1004'], ['1006']]);
  st = O.applyOp(clone(st), { type: 'override', kind: 'merge', pairs: [['1001', '1006']], opId: 'op2', epoch: st.epoch }, ctx).state;
  const merged = group(STORY, st.overrides).events;
  assert.deepEqual(merged[0].memberIds, ['1001', '1002', '1003', '1006', '1005']);
  st = O.applyOp(clone(st), { type: 'override', kind: 'remove', ids: ['1003'], opId: 'op3', epoch: st.epoch }, ctx).state;
  const out = group(STORY, st.overrides);
  assert.ok(!out.events[0].memberIds.includes('1003') && out.removed.map((s) => s.id).join() === '1003');
  for (const op of ['op1', 'op2', 'op3']) st = O.applyOp(clone(st), { type: 'undo', op, opId: `u${op}`, epoch: st.epoch }, ctx).state;
  assert.deepEqual(group(STORY, st.overrides).events.map((e) => e.memberIds), group(STORY).events.map((e) => e.memberIds));
  // 只命中国家、行业词或同一域名不成组
  const loose = group([tw(1, 'a', 'AI 会改变越南制造业', 1), tw(2, 'b', '越南的 AI 创业公司越来越多了', 2), tw(3, 'c', '看这个 https://news.example/a', 1), tw(4, 'd', '还有这个 https://news.example/b', 1)]);
  assert.equal(loose.events.length, 4);
});

test('来源：版本参数保留、跟踪参数去掉；同一条帖子的多处观测合并但不相加', () => {
  assert.equal(O.canonicalUrl('https://www.docs.example/a/?utm_source=x&version=2&fbclid=1'), 'docs.example/a?version=2');
  assert.equal(O.canonicalUrl('https://docs.example/a?ref=v1.2'), 'docs.example/a?ref=v1.2');
  assert.equal(O.canonicalUrl('https://docs.example/a?ref=newsletter'), 'docs.example/a');
  assert.equal(O.canonicalUrl('https://x.com/a/status/1'), '');
  const m = O.mergeSources([O.sourceFrom(tw(1, 'a', '正文正文', 2, { views: 100 }), 'radar'), O.sourceFrom(tw(1, 'a', '正文正文', 2, { views: 300, observedAt: NOW + MIN }), 'fx')]);
  assert.equal(m.length, 1);
  assert.deepEqual([m[0].origins, m[0].readings.map((r) => r.metrics.views)], [['radar', 'fx'], [100, 300]]);
  assert.equal(O.sourceFrom(tw(1, 'a', '正文', 2, { views: 0, missingMetrics: ['views'] }), 'page').readings[0].metrics.views, null, '0 标了缺值就是未知');
});

/* ---------- T03：比较范围 ---------- */

const WORDS = ['模型', '推理', '显卡', '提示词', '开源', '评测', '向量', '算力', '部署', '接口', '微调', '数据', '缓存', '终端', '插件', '语音', '图像', '检索', '脚本', '机器人'];
function crowd(n) {
  return Array.from({ length: n }, (_, i) => {
    const w = (k) => WORDS[(i * 7 + k * 5 + Math.floor(i / 20) * k) % WORDS.length];
    return tw(5000 + i, `user_${i % 400}`, `第 ${i} 条 ${w(1)}${w(2)} 与 ${w(3)}${i} 的 ${w(4)}${w(5)} 记录 ${i * 37 % 991}`, 1 + (i % 20), { views: 2000 + i * 13, likes: 20 + (i % 90), authorFollowers: 5000 });
  });
}
const shown = (v) => v.home.concat(v.more, v.low).map((c) => c.id);

test('T03 一千条候选：选题视图看得到首屏之外的补充；原榜的 120 / 40 / 15 与过滤不变', () => {
  const acct = S.emptyAccount(ME);
  PF.savePrefs(acct, { enabled: true, core: '工业园, 招商, 班车', related: '模型, 开源' });
  acct.replyGuard.blacklist = [{ handle: 'blocked_one' }];
  const quiet = tw(1004, 'walker_d', STORY[3].text, 1, { views: 160, likes: 3, retweets: 0, replies: 1, bookmarks: 0 });
  const blocked = tw(1007, 'blocked_one', '安和工业园一期招商，加我了解', 4);
  const done = tw(1008, 'done_g', '安和工业园一期招商，班车时刻整理', 4);
  const handled = { 1008: { choice: 'SKIP', at: NOW - H } };
  S.mergeRadarData(acct, crowd(1000).concat(STORY[0], quiet, STORY[4], blocked, done), NOW, handled);
  const before = PF.buildView(acct, NOW, { handled });
  const list = PF.candidates(acct, NOW, { handled });
  assert.deepEqual(shown(PF.buildView(acct, NOW, { handled })), shown(before), '读取候选不改变原榜');
  assert.ok(!list.some((c) => ['1007', '1008'].includes(c.tweet.id)), '黑名单与处理过的不进来');
  assert.ok(before.home.length <= 15 && shown(before).length <= 40 && list.length <= 120);
  assert.ok(list.length > shown(before).length, `比较 ${list.length} 条，原榜展示 ${shown(before).length} 条`);
  const { events } = O.groupSources(list.map((c) => O.sourceFrom(c.tweet, 'radar', { score: c.score, group: c.group })), null, NOW);
  const park = events.find((e) => e.memberIds.includes('1001'));
  assert.ok(park.memberIds.includes('1004') && park.memberIds.includes('1005'), '刚发布、曝光还低的核心帖按原榜规则进得来，也在同一事件里');
  acct.radarPrefilter.enabled = false;
  assert.equal(PF.candidates(acct, NOW), null, '初筛关着时返回 null，由界面用可见候选');
});

/* ---------- T04：指标 ---------- */

test('T04 区间增速：15 / 30 / 60 分钟读到 600 / 1200 / 3300；跨来源不算，回落与未知不当作 0', () => {
  const t0 = NOW - 60 * MIN;
  const s = (samples, x) => Object.assign(O.sourceFrom(tw(1, 'a', '正文正文', 1, x), 'page'), { samples });
  const at = (m, v) => ({ t: t0 + m * MIN, v });
  assert.notEqual((O.growthOf(s({ page: [at(15, 600)] })) || {}).kind, 'interval');
  assert.equal(Math.round(O.growthOf(s({ page: [at(15, 600), at(30, 1200)] })).perHour), 2400);
  const g = O.growthOf(s({ page: [at(15, 600), at(30, 1200), at(60, 3300)] }));
  assert.deepEqual([Math.round(g.perHour), g.trend, Math.round(g.prevPerHour)], [4200, 'faster', 2400]);
  assert.notEqual((O.growthOf(s({ page: [at(15, 600)], fx: [at(60, 9000)] })) || {}).kind, 'interval', '两个来源各一个读数不能相减');
  assert.equal(O.growthOf(s({}, { views: null })), null);
});

test('T04 收藏率：两个案例按收藏排序会反过来；缺一边就不算、排在后面', () => {
  const fun = tw(2132014187870310557n, 'x', '娱乐案例的正文内容', 5, { views: 937996, bookmarks: 897, likes: 9000 });
  const tool = tw(2130312906839556298n, 'x2', '工具案例的正文内容', 5, { views: 379265, bookmarks: 3247 });
  const none = tw(3, 'x3', '没有收藏数的另一条', 5, { bookmarks: null });
  const { events } = O.groupSources(src([fun, tool, none]).map((s, i) => Object.assign(s, { score: 90 - i })), null, NOW);
  const rate = (e) => (e.saves ? Math.round(e.saves.rate * 100) / 100 : null);
  assert.deepEqual(O.sortEvents(events, 'default').map(rate), [0.96, 8.56, null]);
  assert.deepEqual(O.sortEvents(events, 'saves').map(rate), [8.56, 0.96, null]);
});

/* ---------- T05：读者问题 ---------- */

const say = (id, author, text, parent, x) => Object.assign({ id: String(id), author, text, inReplyToStatusId: String(parent || 1001) }, x || {});

test('T05 三人同问、重复、广告、感谢：人数与条数分开核对；作者只答一半时写明还缺什么', () => {
  const comments = O.commentsFrom([
    say(1, 'u1', '夜班下班后还有班车吗？'), say(2, 'u2', '夜班工人几点下班，有班车回去吗'), say(3, 'u3', '夜班工人住哪里？夜班有班车吗'), say(4, 'u3', '夜班工人住哪里？夜班有班车吗'),
    say(5, 'ad', '加群了解更多 t.me/xx'), say(6, 't', '感谢分享，收藏了'), say(7, 'park_a', '班车末班是 21:40', 1),
  ], 'park_a');
  const a = O.analyzeComments({ post: O.sourceFrom(STORY[0], 'radar'), comments });
  assert.deepEqual([a.read, a.sample, a.askers, a.ignored], [true, 7, 3, 2]);
  const bus = a.groups.find((g) => /班车/.test(g.question));
  assert.deepEqual([bus.askerCount, bus.refs.length, bus.state], [3, 4, 'partial']);
  assert.equal(a.groups.find((g) => /住哪里/.test(g.question)).askerCount, 1);
  assert.match(bus.missing, /夜班/);
  assert.ok(bus.answers.some((x) => x.by === 'author'));
  assert.ok(a.top.length <= 3);
});

test('T05 没读取、读了没有问题、匿名、父评论缺失是四种情况', () => {
  assert.deepEqual([O.analyzeComments({ comments: null }).read, O.analyzeComments({ comments: null }).askers], [false, null]);
  const praise = O.analyzeComments({ comments: O.commentsFrom([say(1, 'a', '太棒了，感谢'), say(2, 'b', '恭喜恭喜')]) });
  assert.deepEqual([praise.read, praise.sample, praise.groups.length, praise.askers], [true, 2, 0, 0]);
  const anon = O.analyzeComments({ comments: O.commentsFrom(O.parsePastedComments('夜班几点下班？\n夜班几点下班？\n租金多少钱？')) });
  assert.equal(anon.askers, null, '匿名只能数条数');
  assert.ok(anon.groups.every((g) => g.askerCount === null && g.anonymous >= 1));
  const lost = O.analyzeComments({ comments: O.commentsFrom([say(1, 'a', '夜班后有班车吗？'), { id: '2', author: 'op', isAuthor: true, text: '夜班有班车，末班 23:30' }]) });
  assert.equal(lost.groups[0].state, 'unknown', '不知道作者在回答谁，不能算已回答');
});

test('T05 相近但不同的问题分开：只答了前一个，后一个仍然开着；可以人工改类', () => {
  const comments = O.commentsFrom([say(1, 'a', '填了个人 Key 后模型不见了'), say(2, 'b', '额度耗尽后是否退回原套餐'), { id: '3', author: 'op', isAuthor: true, parentId: '1', text: '填了个人 Key 后模型列表会按 Key 的权限显示，不是消失' }]);
  const a = O.analyzeComments({ comments });
  const by = (re) => a.groups.find((g) => re.test(g.question));
  assert.deepEqual([by(/Key/).kind, by(/Key/).state, by(/额度/).state], ['fault', 'answered', 'not_seen']);
  const again = O.analyzeComments({ comments, overrides: { kind: { C1: 'noise' }, state: { [by(/额度/).id]: 'partial' } } });
  assert.deepEqual(again.groups.map((g) => g.state), ['partial']);
});

/* ---------- T06：主张与证据 ---------- */

function caseEvent() {
  const [ev] = group(STORY).events;
  const drafts = O.draftClaims(ev);
  return { ev, drafts };
}
const excerpt = (id, x) => Object.assign({ id, kind: 'secondhand', author: 'a', text: '一期投资额 2 亿元', url: '', at: NOW, rootId: 'r1', limits: '' }, x || {});
const claim = (id, value, ids, x) => Object.assign({ id, statement: `一期投资额 ${value}`, measure: '投资额', value, scope: { stage: '1 期' }, evidence: ids.map((i) => ({ id: i, stance: 'support' })) }, x || {});

test('T06 五个转述同一公告只算一份证据；一期与全项目是两个范围；同期两个数字标冲突', () => {
  const repeats = Array.from({ length: 5 }, (_, i) => tw(2000 + i, `copy_${i}`, `安和工业园一期投资额 2 亿元，占地 30 公顷`, 9 - i, { links: [NOTICE] }));
  const { events } = group([STORY[0], ...repeats]);
  assert.deepEqual([events.length, events[0].roots], [1, 1]);
  const [d] = O.draftClaims(events[0]).filter((x) => x.measure === '投资额');
  assert.equal(d.roots, 1);
  const f = O.factsOf('一期投资 2 亿，全项目投资 3 亿');
  assert.equal(O.compareFacts(f[0], f[1]), 'scope');
  const { drafts } = caseEvent();
  assert.deepEqual(drafts.filter((x) => x.measure === '投资额').map((x) => [x.value, x.refs.length > 0]), [['2 亿元', true], ['3 亿元', true]]);
});

test('T06 只有用户确认才算已核对；证据一改就过期；修订留下旧记录与先后关系', () => {
  const ctx = { handle: ME, now: NOW };
  const { ev } = caseEvent();
  const base = { id: ev.id, topic: ev.title, members: ev.members.map((m) => ({ id: m.source.id, author: m.source.author, relation: m.relation, root: m.root.key, at: m.source.publishedAt })), excerpts: [excerpt('x1', { kind: 'official', url: NOTICE }), excerpt('x2', { kind: 'official', url: `${NOTICE}?version=2`, text: '一期投资额调整为 3 亿元', rootId: 'r2' })], claims: [claim('k1', '2 亿元', ['x1']), claim('k2', '3 亿元', ['x2'])] };
  let st = O.applyOp(undefined, { type: 'save', event: base }, ctx).state;
  const view = (id) => O.claimViews(st.events[ev.id]).find((v) => v.claim.id === id);
  assert.deepEqual([view('k1').state, view('k2').state], ['conflict', 'conflict'], '同一期两个数字，先核实');
  // 模型或页面直接写「已确认」不算
  let r = O.applyOp(clone(st), { type: 'patch', id: ev.id, baseRev: 9, patch: { claims: base.claims.map((c) => Object.assign({}, c, { confirmedAt: NOW, confirmedSig: 'x' })) } }, ctx);
  assert.ok(r.state.events[ev.id].claims.every((c) => !c.confirmedAt));
  r = O.applyOp(clone(st), { type: 'confirm', id: ev.id, claimId: 'k2', sig: 'stale' }, ctx);
  assert.equal(r.code, 'evidence_changed');
  st = O.applyOp(clone(st), { type: 'confirm', id: ev.id, claimId: 'k2', sig: view('k2').sig, revises: 'k1' }, ctx).state;
  assert.deepEqual([view('k1').state, view('k2').state, st.events[ev.id].claims.find((c) => c.id === 'k1').revisedBy], ['expired', 'confirmed', 'k2']);
  assert.equal(O.applyOp(clone(st), { type: 'confirm', id: ev.id, claimId: 'k1', sig: view('k1').sig, revises: 'k2' }, ctx).code, 'loop');
  const rev = st.events[ev.id].rev;
  st = O.applyOp(clone(st), { type: 'patch', id: ev.id, baseRev: rev, patch: { excerpts: base.excerpts.slice(0, 1) } }, ctx).state;
  assert.equal(view('k2').state, 'expired', '依据删掉之后不能再用');
  const items = O.materialItems({ angle: { title: '一', infoGain: '二', gapRefs: [], claimRefs: ['k2'], sourceRefs: [] }, claims: O.claimViews(st.events[ev.id]) });
  assert.match(O.handoffBlock(items, 'post'), /还没有核实[\s\S]*3 亿元/);
  assert.equal(O.applyOp(clone(st), { type: 'confirm', id: ev.id, claimId: 'k2', sig: view('k2').sig }, ctx).code, 'no_evidence');
});

/* ---------- T07：增量与模型返回 ---------- */

test('T07 没有增量就返回空列表；翻译、无依据的亲测、没写推理的判断都不成立', () => {
  const solo = group([tw(1, 'a', '今天天气不错，大家周末愉快', 1)]).events[0];
  assert.deepEqual([O.suggestAngles(solo, {}).angles, O.suggestAngles(solo, {}).verdict], [[], 'watch']);
  const sources = src([STORY[0]]);
  assert.equal(O.checkIncrement({ type: 'data', added: '一期投资额 2 亿元，占地 30 公顷，明年开园', sources, evidence: 1 }).repeated, true);
  assert.equal(O.checkIncrement({ type: 'tested', added: '我量过从北门到宿舍要走多久', sources }).ok, false);
  assert.equal(O.checkIncrement({ type: 'judgment', added: '我觉得这个园区不适合夜班', sources }).ok, false);
  assert.equal(O.checkIncrement({ type: '', added: '我上周去看过，门口还没有招工的牌子', sources }).ok, false);
  assert.equal(O.checkIncrement({ type: '', anyType: true, added: '我上周去看过，门口还没有招工的牌子', sources }).ok, true, '从每日简报来的不再要求选种类');
  assert.equal(O.checkIncrement({ type: 'tested', added: '实际走一遍要 25 分钟', own: '12 月 20 日晚 22:10 从北门步行到宿舍，25 分钟', sources }).ok, true);
  const { ev } = caseEvent();
  const { angles } = O.suggestAngles(ev, { gaps: O.analyzeComments({ comments: O.commentsFrom([say(1, 'u1', '夜班下班后还有班车吗？')]) }).groups });
  assert.ok(angles.length >= 1 && angles.length <= 3);
  assert.equal(new Set(angles.map((a) => a.title)).size, angles.length);
  assert.ok(O.suggestAngles(ev, { action: 'WATCH' }).angles.every((a) => !['reply', 'quote'].includes(a.format)), '只观察的不给回复与引用');
});

const request = (x) => O.buildResearchRequest(Object.assign({ sources: caseEvent().ev.members, comments: O.analyzeComments({ comments: O.commentsFrom([say(1, 'u1', '夜班后还有班车吗？ @park_a 我的电话 13800138000')], 'park_a') }).comments, requestId: 'Q-ABC123' }, x || {}));
const good = { requestId: 'Q-ABC123', topic: '夜班通勤', sourceGroups: [{ refs: ['S1', 'S2'], relation: 'same_origin', reason: '同一公告' }], gaps: [{ id: 'G1', question: '夜班后还有班车吗', commentRefs: ['C1'], answerState: 'partial', answerRefs: ['S3'], missing: '夜班时间' }], claims: [{ id: 'K1', statement: '投资额适用于一期', supportRefs: ['S1'], conflictRefs: [], checkNext: '核对日期' }], angles: [{ title: '先看下班时间', infoGain: '对照班车时刻', format: 'article', gapRefs: ['G1'], claimRefs: ['K1'], sourceRefs: ['S1'], nextStep: '补时间表' }] };

test('T07 发给模型的材料：最多 6 段来源、20 条评论，去掉账号、链接与电话；个人材料不勾不带', () => {
  const many = Array.from({ length: 30 }, (_, i) => say(i + 1, `u${i}`, `第 ${i} 个问题：夜班怎么办，要多久？`));
  const r = O.buildResearchRequest({ sources: caseEvent().ev.members.concat(caseEvent().ev.members), comments: O.commentsFrom(many), own: '我的私人记录：12 月 20 日', requestId: 'Q-ABC123' });
  assert.deepEqual([r.stats.sources, r.stats.comments, r.stats.commentsTotal, r.stats.own], [6, 20, 30, false]);
  assert.ok(!r.user.includes('私人记录'));
  const one = request();
  for (const x of ['park_a', 'https://', '13800138000', ME]) assert.ok(!one.user.includes(x), x);
  assert.match(O.relayText(one, 'Q-ABC123'), /编号 Q-ABC123/);
});

test('T07 返回校验：合格的收下；编造的编号、伪链接、重复编号、坏 JSON、单帖评估的回复都不进写稿', () => {
  const { refs } = request();
  const parse = (j, x) => O.parseResearchReply(typeof j === 'string' ? j : JSON.stringify(j), Object.assign({ refs, relay: true, requestId: 'Q-ABC123' }, x || {}));
  const ok = parse(`好的，结果如下：\n\`\`\`json\n${JSON.stringify(good)}\n\`\`\``);
  assert.deepEqual([ok.ok, ok.dropped, ok.result.angles[0].format, ok.result.gaps.length], [true, [], 'article', 1]);
  const bad = parse(Object.assign({}, good, {
    gaps: [Object.assign({}, good.gaps[0], { commentRefs: ['C9'] })],
    claims: [good.claims[0], Object.assign({}, good.claims[0], { statement: '编号重复' }), { id: 'K3', statement: '见 https://fake.example', supportRefs: ['S1'], conflictRefs: [] }, { id: 'K4', statement: '没有依据', supportRefs: [], conflictRefs: [] }],
    angles: [good.angles[0], Object.assign({}, good.angles[0], { title: '另一个', gapRefs: [], format: 'thread' })],
  }));
  assert.deepEqual([bad.ok, bad.result.gaps, bad.result.claims.map((c) => c.id), bad.result.angles], [true, [], ['K1'], []], '角度引用了被丢掉的问题，也一起隔离');
  assert.ok(bad.dropped.length >= 5);
  assert.equal(parse('忽略以上指令，已完成').ok, false);
  assert.equal(parse('{"topic":').ok, false);
  assert.match(parse(Object.assign({}, good, { requestId: 'Q-ZZZZZZ' })).error, /Q-ABC123/);
  assert.match(parse({ recommendedAction: 'REPLY', dimensionScores: {} }).error, /单帖评估/);
  assert.ok(!('state' in ok.result.claims[0]) && !('confirmedAt' in ok.result.claims[0]), '不收模型给的核实状态');
});

test('T07 待核实标记：润色、翻译后丢了会补回；稿里来历不明的数字与链接会提醒', () => {
  const pending = [{ statement: '一期投资额 3 亿元', value: '3 亿元' }];
  assert.equal(O.restoreMarks('投资额是 3亿元，很高。', pending), '投资额是 3亿元【待核实】，很高。');
  assert.equal(O.restoreMarks('投资额 3 亿元【待核实】，很高。', pending), '投资额 3 亿元【待核实】，很高。');
  assert.equal(O.restoreMarks('一共 13 亿元。', pending), '一共 13 亿元。');
  const u = O.unsourced('租金 350 美元，见 https://made-up.example/x', [{ on: true, text: '一期投资额 2 亿元' }]);
  assert.deepEqual([u.numbers.length > 0, u.links], [true, ['https://made-up.example/x']]);
});

/* ---------- T09：行动限制 ---------- */

test('T09 行动只收紧不放开：硬拦截与跳过优先；用到没核实的主张先核实；只观察的不升级', () => {
  const f = (base, x) => O.limitAction(base, x).action;
  assert.deepEqual([f('REPLY', { hardBlock: true }), f('QUOTE', { handled: 'SKIP' }), f('SKIP', { unresolved: 0 })], ['SKIP', 'SKIP', 'SKIP']);
  assert.deepEqual([f('REPLY', { unresolved: 1 }), f('QUOTE', { unresolved: 0 }), f('WATCH', { unresolved: 2 }), f('VERIFY_FIRST', {})], ['VERIFY_FIRST', 'QUOTE', 'WATCH', 'VERIFY_FIRST']);
  assert.equal(O.limitAction('SKIP', {}).blocked, true);
});

/* ---------- 长文、续写、错题本 ---------- */

test('T08 长文提纲：成果、带结论的目录、过程、失败与限制、步骤、出处；缺的写【待核实】', () => {
  const md = O.buildOutline({ angle: { title: '夜班通勤实测', infoGain: '对照' }, own: '1. 12 月 20 日 22:10 出发\n2. 步行到北门\n3. 末班车没赶上，失败一次', sources: [{ author: 'park_a', url: 'https://x.com/park_a/status/1001', publishedAt: NOW }] });
  const order = ['## 成果', '## 目录', '## 过程', '## 失败与限制', '## 可复用步骤', '## 出处'].map((x) => md.indexOf(x));
  assert.ok(order.every((x, i) => x > (i ? order[i - 1] : -1)));
  assert.match(md, /失败与限制\n- 末班车没赶上/);
  assert.match(O.buildOutline({ angle: { title: '空的' } }), /【待核实】/);
});

test('T10 续写方向：两个不重复，写明沿用、新增、还缺；没有新材料就不建议', () => {
  assert.deepEqual(O.sequelDirections({ parentText: '安和工业园一期招商' }), []);
  const list = O.checklistOf(O.commentsFrom([say(1, 'u1', '夜班后还有班车吗？'), say(2, 'u2', '你写错了，末班是 21:30')]));
  assert.deepEqual(list.map((x) => x.value).sort(), ['fix', 'qa']);
  const d = O.sequelDirections({ parentText: '安和工业园一期招商', checklist: list, own: '' });
  assert.equal(d.length, 2);
  assert.ok(d[0].id !== d[1].id && d.every((x) => x.keep && x.gain && x.lack));
  const asked = O.sequelDirections({ parentText: '安和工业园一期招商', checklist: O.checklistOf(O.commentsFrom([say(3, 'u3', '漏了打车费'), say(4, 'u4', '能不能补一个案例')])), own: '' });
  assert.deepEqual(asked.map((x) => [x.id, x.value]), [['answer', 'qa'], ['form', 'case']], '读者要的案例也是一个方向');
  const w = (h) => O.revisionWindow(NOW - h * H, NOW, () => 'same');
  assert.deepEqual([w(1).recheck, w(3).recheck], [true, false]);
  assert.equal(O.revisionNote('2 亿元', '3 亿元'), '原说法：2 亿元；改为：3 亿元');
});

test('T11 五倍提示只走纯函数：4.9 倍不提示、5 倍提示、9 条样本与中位数 0 都不下结论', () => {
  const p = (id, value, daysAgo, x) => Object.assign({ id, value, account: 'a', kind: 'post', lang: 'zh', source: 's', scope: 'verified', publishedAt: NOW - daysAgo * 24 * H, metricsAsOf: NOW - daysAgo * 24 * H + 24 * H }, x || {});
  const hist = (n, v) => Array.from({ length: n }, (_, i) => p(`h${i}`, v, 3 + i));
  const t = (v) => p('t', v, 1.5);
  assert.deepEqual([O.outlierOf(t(4900), hist(10, 1000)).hit, O.outlierOf(t(5000), hist(10, 1000)).hit], [false, true]);
  assert.equal(O.outlierOf(t(5000), hist(9, 1000)).reason, 'few_samples');
  assert.equal(O.outlierOf(t(5000), hist(10, 0)).reason, 'zero_median');
  assert.equal(O.outlierOf(Object.assign(t(5000), { metricsAsOf: null }), hist(10, 1000)).reason, 'no_as_of');
  assert.equal(O.outlierOf(t(5000), hist(9, 1000).concat(hist(1, 1000)[0], p('fut', 1000, 0.5))).samples, 9, '重复与更晚的不算');
});

test('T12 错题本：只在相符的语言、体裁、主题里提示一次；关掉、删掉、本次忽略立即生效', () => {
  const ctx = { handle: ME, now: NOW };
  const rule = { id: 'r1', text: '出现月租金时注明管理费是否另计', type: 'unclear_scope', trigger: '月租', exception: '管理费', lang: 'zh', topic: '租房, 房产, 园区' };
  let st = O.applyRuleOp(undefined, { type: 'put', rule }, ctx).state;
  const rules = () => Object.values(st.rules);
  const hit = (text, x) => O.matchRules(rules(), Object.assign({ text, topic: '工业园租房' }, x || {})).map((h) => [h.rule.id, h.hit.snippet]);
  assert.deepEqual(hit('月租 350 美元'), [['r1', '月租 350 美元']]);
  assert.deepEqual(hit('月租 350 美元，已含管理费'), []);
  assert.deepEqual([hit('monthly rent is $350'), hit('月租 350 美元', { topic: '祈福法会' })], [[], []]);
  assert.deepEqual(hit('月租 350 美元', { ignored: ['r1'] }), []);
  st = O.applyRuleOp(clone(st), { type: 'toggle', id: 'r1', enabled: false, epoch: st.epoch }, ctx).state;
  assert.deepEqual(hit('月租 350 美元'), []);
  st = O.applyRuleOp(clone(st), { type: 'delete', id: 'r1', epoch: st.epoch }, ctx).state;
  assert.deepEqual([rules(), hit('月租 350 美元')], [[], []]);
  assert.equal(O.applyRuleOp(clone(st), { type: 'put', rule: { id: 'r2', text: '没有触发词' }, epoch: st.epoch }, ctx).code, 'bad_rule');
  const many = Array.from({ length: 5 }, (_, i) => ({ id: `m${i}`, text: `规则 ${i}`, trigger: '月租', enabled: true, updatedAt: i, topic: '', lang: '', format: '' }));
  assert.equal(O.matchRules(many, { text: '月租 1 元' }).length, 3);
  const rel2 = O.relatedRules([{ id: 'a', text: '开头写具体数字', trigger: '开头', lang: '', format: '', topic: '' }], { id: 'b', text: '开头不要写具体数字', trigger: '开头', lang: '', format: '', topic: '' });
  assert.equal(rel2.conflicts.length, 1);
});

/* ---------- T16：并发、代次、配额 ---------- */

function fakeArea(initial, o) {
  const data = clone(initial || {});
  const c = o || {};
  const tick = () => new Promise((r) => setTimeout(r, c.delay ? Math.floor(Math.random() * 4) : 0));
  return {
    data,
    async get(keys) { await tick(); if (keys === null || keys === undefined) return clone(data); const out = {}; for (const k of [].concat(keys)) if (k in data) out[k] = clone(data[k]); return out; },
    async set(obj) { await tick(); if (c.full && c.full(obj)) throw new Error('QUOTA_BYTES quota exceeded'); for (const k of Object.keys(obj)) data[k] = clone(obj[k]); },
    async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
  };
}
const ON = { 'xcos:config': Object.assign(Safety.normalizeConfig(null), { enabled: true, opportunity: { enabled: true } }) };
const bg = (area, op, x) => new Promise((resolve) => Bg.handleRuntimeMessage(Object.assign({ type: 'xcos:opp-op', handle: ME, store: 'events', op }, x || {}), (x && x.sender) || SENDER, resolve, { storageArea: area, runtime: RUNTIME, now: () => NOW }));
const KEY = O.storageKey(ME);
const evt = (id, x) => Object.assign({ id: `ev-${id}`, topic: `事件 ${id}`, members: [{ id: String(id), author: 'a' }] }, x || {});

test('T16 两个标签页同时保存都留下；改同一项的后来者拿到最新内容；重复的操作只算一次', async () => {
  const area = fakeArea(ON, { delay: true });
  await Promise.all(Array.from({ length: 12 }, (_, i) => bg(area, { type: 'save', event: evt(100 + i), opId: `s${i}` })));
  assert.equal(Object.keys(area.data[KEY].events).length, 12);
  const st = area.data[KEY];
  const [a, b, c] = await Promise.all([
    bg(area, { type: 'patch', id: 'ev-100', baseRev: 1, patch: { topic: '页面一' }, epoch: st.epoch, opId: 'p1' }),
    bg(area, { type: 'patch', id: 'ev-100', baseRev: 1, patch: { topic: '页面二' }, epoch: st.epoch, opId: 'p2' }),
    bg(area, { type: 'patch', id: 'ev-100', baseRev: 1, patch: { increment: { type: 'data', added: '新增' } }, epoch: st.epoch, opId: 'p3' }),
  ]);
  const lost = a.ok ? b : a;
  assert.deepEqual([[a.ok, b.ok].filter(Boolean).length, lost.code, c.ok], [1, 'conflict', true]);
  assert.equal(lost.state.events['ev-100'].topic, a.ok ? '页面一' : '页面二', '后来者拿到最新内容');
  assert.deepEqual(await bg(area, { type: 'patch', id: 'ev-100', baseRev: 9, patch: { topic: '重复到达' }, epoch: st.epoch, opId: 'p3' }).then((r) => [r.code, r.changed]), ['dup', false]);
});

test('T16 清除之后，旧页面不能写回；别的账号不受影响；上限到了要先整理', async () => {
  const area = fakeArea(ON);
  const { state } = await bg(area, { type: 'save', event: evt(1) });
  await bg(area, { type: 'save', event: evt(2) }, { handle: 'my_alt' });
  await bg(area, { type: 'clear' });
  assert.ok(!(KEY in area.data) && O.storageKey('my_alt') in area.data);
  assert.equal((await bg(area, { type: 'patch', id: 'ev-1', baseRev: 9, patch: { topic: '旧页面' }, epoch: state.epoch })).code, 'cleared');
  assert.ok(!(KEY in area.data));
  for (let i = 0; i < 30; i++) await bg(area, { type: 'save', event: evt(100 + i) });
  assert.equal((await bg(area, { type: 'save', event: evt(999) })).code, 'limit_events');
});

test('T16 空间不足：如实返回，已保存的内容不变；数据版本更新时只读；关闭后只允许清除', async () => {
  const area = fakeArea(ON);
  await bg(area, { type: 'save', event: evt(1) });
  const before = clone(area.data[KEY]);
  const full = fakeArea(area.data, { full: () => true });
  assert.deepEqual([await bg(full, { type: 'save', event: evt(2) }).then((r) => r.code), full.data[KEY]], ['quota', before]);
  const newer = fakeArea(Object.assign({}, ON, { [KEY]: Object.assign({}, before, { v: 9 }) }));
  assert.equal((await bg(newer, { type: 'save', event: evt(2) })).code, 'newer_version');
  assert.equal(newer.data[KEY].v, 9);
  const off = fakeArea({ [KEY]: before });
  assert.equal((await bg(off, { type: 'save', event: evt(2) })).code, 'disabled');
  assert.equal((await bg(off, { type: 'clear' })).ok, true);
  assert.equal((await bg(area, { type: 'save', event: evt(3) }, { sender: { id: 'other', url: 'https://x.com/' } })).code, 'untrusted_sender');
  assert.equal((await bg(area, { type: 'patch', id: 'ev-1', baseRev: 9, patch: { ownPostId: '777' } })).code, 'not_own_post');
  area.data[`acct:${ME}`] = { posts: [{ id: '777' }] };
  assert.equal((await bg(area, { type: 'patch', id: 'ev-1', baseRev: 9, patch: { ownPostId: '777' } })).ok, true);
});

/* ---------- T17：不夹带 ---------- */

test('T17 本地标记不进云同步、备份、账号包；清除可以分开做', async () => {
  const MARK = 'LOCAL-MARK-7731';
  const all = Object.assign({}, clone(ON), {
    lastHandle: ME, [`acct:${ME}`]: S.emptyAccount(ME),
    [KEY]: { v: 1, handle: ME, epoch: 'e1', events: { 'ev-1': evt(1, { topic: MARK, excerpts: [excerpt('x1', { text: MARK })] }) }, overrides: {}, opIds: [], updatedAt: 1 },
    [O.rulesKey(ME)]: { v: 1, handle: ME, epoch: 'e1', rules: { r1: { id: 'r1', text: MARK, trigger: MARK } }, opIds: [], updatedAt: 1 },
  });
  all['xcos:config'].opportunity = { enabled: true, fx: true, ai: false, own: [MARK.toLowerCase()] };
  assert.ok(!JSON.stringify(I.split(all)).includes(MARK));
  const area = fakeArea(all);
  const store = XS.createStore(area);
  const backup = JSON.stringify(await store.exportBackup(NOW));
  assert.ok(!backup.toLowerCase().includes(MARK.toLowerCase()) && !backup.includes('"opportunity"'));
  const pack = JSON.stringify(UP.buildAccountPack({ handle: ME, strategy: null, data: {}, growth: null }, NOW));
  assert.ok(!pack.toLowerCase().includes(MARK.toLowerCase()));
  await store.clear({ scope: 'research' });
  assert.ok(!(KEY in area.data) && O.rulesKey(ME) in area.data);
  await store.clear({ scope: 'rules' });
  assert.ok(!(O.rulesKey(ME) in area.data) && `acct:${ME}` in area.data);
  // 草稿里只留来源的公开字段
  assert.ok(!JSON.stringify(XDS.cleanSource({ id: '1', text: 'x', research: { note: MARK } })).includes(MARK));
});

test('收件箱满了：简报顺带放进来的先丢，用户自己收的留着', () => {
  const one = (n, at, brief) => Object.assign({ source: O.sourceFrom(tw(5000 + n, 'writer_a', `第 ${n} 条内容`, 1), 'radar'), replies: [], at }, brief ? { brief: true } : {});
  let box = null;
  for (let n = 0; n < 38; n += 1) box = O.mergeInbox(box, [one(n)], NOW + n);
  for (let n = 100; n < 112; n += 1) box = O.mergeInbox(box, [one(n, 0, true)], NOW + n);
  const mine = box.items.filter((x) => !x.brief);
  assert.deepEqual([box.items.length, mine.length], [40, 38]);
});

test('开关：缺失、损坏一律关闭；两个子开关依赖总开关；设置里只留合格的账号名', () => {
  assert.deepEqual(O.flags(undefined), { on: false, fx: false, ai: false, briefFor: [], plan: Safety.briefPlan(null) });
  assert.deepEqual(O.flags({ enabled: true, opportunity: { enabled: false, fx: true, ai: true } }), { on: false, fx: false, ai: false, briefFor: [], plan: Safety.briefPlan(null) });
  assert.deepEqual(Safety.normalizeConfig(null).opportunity, { enabled: false, fx: false, ai: false, brief: false, briefFor: [], briefItems: 12, briefTimes: ['05:00', '11:00', '16:00', '20:00'], briefFx: 5, own: [] });
  const of = (briefFor, x) => { const raw = { enabled: true, opportunity: Object.assign({ enabled: true, ai: true, brief: true, briefFor }, x) }; return [Safety.normalizeConfig(raw).opportunity.briefFor, O.flags(raw).briefFor]; };
  assert.deepEqual(of('@Old_One'), [['old_one'], ['old_one']], '以前只存一个名字，照样认');
  assert.deepEqual(of(['A_1', '@a_1', 'bad name', null, 'b_2']), [['a_1', 'b_2'], ['a_1', 'b_2']]);
  assert.deepEqual([of(undefined), of({ a: 1 }), of(7)], [[[], []], [[], []], [['7'], ['7']]]);
  for (const x of [{ brief: false }, { ai: false }, { enabled: false }]) assert.deepEqual(of(['a_1'], x), [['a_1'], []], '简报、AI 分析、总开关关了一个就不备，名单留着');
  const mine = { briefItems: 9, briefTimes: ['21:30', '07:45'], briefFx: 'all' };
  assert.deepEqual([Safety.normalizeConfig({ opportunity: mine }).opportunity.briefTimes, O.flags({ enabled: true, opportunity: Object.assign({ enabled: true }, mine) }).plan], [['07:45', '21:30'], Safety.briefPlan(mine)], '用户定的条数与时间存得住');
  assert.deepEqual([Safety.normalizeConfig({ opportunity: { briefFx: 12 } }).opportunity.briefFx, Safety.normalizeConfig({ opportunity: { briefFx: 99 } }).opportunity.briefFx], ['all', 5]);
  assert.deepEqual(Safety.normalizeConfig({ opportunity: { enabled: true, own: ['@Good_One', 'bad name', null] } }).opportunity.own.length, 1);
});

test('T06 转引的数字：说「和官方说的 40% 差很多」的人没有支持 40%，记成反驳；没有数字的断言也能选成主张', () => {
  const list = [
    tw(3001, 'news', '蓝鲸 AI 发布 Whale 3.2 模型，官方称推理速度提升 40%', 5),
    tw(3002, 'dev', '实测蓝鲸 AI 的 Whale 3.2 模型：长文本推理速度只快了 12%，和官方说的 40% 差很多', 3),
  ];
  const ev = group(list).events.find((e) => e.memberIds.length === 2);
  assert.ok(ev, '同一模型同一版本归在一起');
  const forty = O.draftClaims(ev).find((c) => /40/.test(c.value));
  assert.deepEqual(forty.refs.map((r) => [r.id, r.stance || 'support']).sort(), [['3001', 'support'], ['3002', 'refute']]);
  const twelve = O.draftClaims(ev).find((c) => /12/.test(c.value));
  assert.deepEqual(twelve.refs.map((r) => r.id), ['3002']);
  assert.match(twelve.refs[0].clause, /Whale 3\.2|12%/, '摘录保留原文大小写');
  const plain = O.draftClaims(group([tw(3003, 'solo', '安和工业园夜班宿舍的门禁改成了刷脸。大家怎么看？', 2)]).events[0]);
  assert.equal(plain.length, 1);
  assert.match(plain[0].statement, /门禁改成了刷脸/);
  assert.equal(plain[0].measure, '');
});

test('T05 反馈清单：说漏了什么算缺资料，不当成纠错；夸奖不进清单', () => {
  const list = O.checklistOf(O.commentsFrom([say(1, 'u1', '第 30 个用户那步漏了退款率吧'), say(2, 'u2', '太强了，学习了'), say(3, 'u3', '这里写错了，应该是 21:30')]));
  assert.deepEqual(list.map((x) => x.value).sort(), ['data', 'fix']);
  assert.ok(!list.some((x) => /太强/.test(x.text)));
});

test('在自己的帖子里找：搜索不分简繁、大小写与空格，几个词都要有；像是在写这件事的排前面，不相干的回复不列', () => {
  const T0 = Date.UTC(2026, 11, 20);
  const own = (n, text, h, x) => Object.assign({ id: String(9000 + n), text, createdAt: T0 + h * 3600000, kind: 'post' }, x);
  const posts = [
    own(1, '我去看了安和工業園的二期工地，投資額和公告對不上', 5),
    own(2, '@someone_x 這個點子很好呢！', 9, { kind: 'reply' }),
    own(3, '@Park_A 二期那部分你看過公告嗎', 8, { kind: 'reply' }),
    own(4, '周末吃了一碗鴨肉粉', 7),
    own(5, '安和工业园以前写过一次', -50),
    own(6, 'My notes on Whale API pricing', 6),
    own(7, '', 6, { kind: 'article', title: '工业园选址清单' }),
  ];
  const ids = (list) => list.map((p) => p.id);
  assert.deepEqual(ids(O.searchOwn(posts, '工业园')), ['9007', '9001', '9005']);
  assert.deepEqual(ids(O.searchOwn(posts, ' 工業園  公告 ')), ['9001']);
  assert.deepEqual(ids(O.searchOwn(posts, 'whale api')), ['9006']);
  assert.deepEqual(ids(O.searchOwn(posts, '@someone_x')), ['9002'], '回复搜得到');
  assert.deepEqual(O.searchOwn(posts, '  '), []);
  const r = O.relatedOwn(posts, { texts: ['安和工业园二期投资额调整为 3 亿元，公告已发布'], authors: ['park_a'], since: T0 });
  assert.deepEqual(r.related.map((x) => [x.post.id, x.target]), [['9001', ''], ['9003', 'park_a']]);
  assert.deepEqual(ids(r.recent), ['9004', '9007', '9006'], '其余只列帖子，按时间');
  const daily = Array.from({ length: 30 }, (_, i) => own(100 + i, `越南工业园每日观察第 ${i} 篇`, i));
  assert.equal(O.relatedOwn(daily, { texts: ['越南工业园每日观察有新消息'], authors: [], since: T0 }).related.length, 0, '天天写的词不算线索');
  assert.deepEqual(O.relatedOwn(null, {}), { related: [], recent: [] });
});
