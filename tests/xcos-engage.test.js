'use strict';
/* 「参与筛选」（docs/ARCHITECTURE.md §7.17）：诱导识别、候补与已处理、参与建议的约束、缓存与回退。全部是合成数据与固定时间，不代表真实推荐或涨粉效果 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const BT = require('../src/core/bait.js');
const PF = require('../src/core/prefilter.js');
const CJ = require('../src/core/content-judge.js');
const DL = require('../src/core/decision-log.js');
const PK = require('../src/core/xcos-pack.js');
const S = require('../src/core/store.js');
const ST = require('../src/core/strategy.js');
const LN = require('../src/core/radar-learn.js');
const V = require('../src/content/view.js');
const XV = require('../src/content/xcos-view.js');
const FF = require('../src/content/feed-fold.js');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const NOW = Date.UTC(2026, 11, 23, 8, 0, 0);
const MIN = 60000;
const HOUR = 3600000;
const BAIT_EN = "Comment AI and I'll DM you the template";

let nextId = 1000;
function tweet(o) {
  const id = String(nextId++);
  return Object.assign({
    id, authorHandle: `author${id}`, authorName: `作者${id}`, authorAvatar: '', authorUserId: '', authorFollowers: 0,
    text: `第 ${id} 条普通热帖`, translatedText: '', translatedLang: '', sourceLang: '', media: 'none',
    views: 8000, likes: 100, retweets: 20, replies: 10, bookmarks: 20, createdAt: NOW - 3 * HOUR,
    isReply: false, isRetweet: false, isArticle: false, quotedStatusId: '', links: [], missingMetrics: null,
    url: `https://x.com/author${id}/status/${id}`,
  }, o);
}
/** 互不相似的正文 */
const unlike = (i, word) => `${word || ''}${Array.from({ length: 36 }, (_, k) => String.fromCharCode(0x4e00 + ((i * 977 + k * k * 131 + k * 17) % 9000))).join('')}`;
const many = (n, make) => Array.from({ length: n }, (_, i) => make(i));
function account(prefs) {
  const a = S.emptyAccount('GuanZhu');
  PF.savePrefs(a, Object.assign({ enabled: true, core: '越南, Vietnam\n工業園, 工业园', related: '供應鏈, 供应链' }, prefs));
  return a;
}
const feed = (a, list, handled) => S.mergeRadarData(a, list, NOW, handled);
const ids = (cards) => cards.map((c) => c.id);
const shown = (v) => v.home.concat(v.more, v.low);
const done = (list, choice) => Object.fromEntries(list.map((t, i) => [t.id, { choice: choice || 'REPLY', at: NOW - i }]));

/* ---------- 诱导识别 ---------- */

test('诱导识别：简繁英的明确组合都认得；提到互动词、分析、劝阻、提问、转述、祝福与单独的数字都不算', () => {
  for (const s of ['评论 888 接财', '评论 888 接财，转发给三位朋友', '留言＋轉發抽獎', BAIT_EN, 'Comment “AI” and I’ll DM you the template', '算法研究，转发这条抽奖', '研究了算法，评论 AI 领取模板',
    '評論區留言「想要」，我私發你完整模板', '互粉互讚，有粉必回，評論區留下帳號', '关注+转发+评论，抽 3 位送会员', 'Giveaway! Follow & RT to win', '转发给 3 个群，保平安', '不要错过！评论 AI 领取完整教程',
    '这不是骗局，转发抽 3 位送 100U', '不要相信别人，评论 888 我发你真的', '评论 888。\n明天统一发给你', '转发领奖', 'Tag 3 friends who need this']) assert.ok(BT.detect(s), s);
  for (const s of ['你所在城市的物业费是多少？', '为什么别信‘转发抽奖’', '分析互粉骗局', '中秋快乐，愿大家月圆人团圆，阖家安康', '888', '中奖号码 888', '视频来了', '让你关注并转发才能抽奖的，千万不要参加',
    `有人发「${BAIT_EN}」，这条的获客话术值得拆开看`, '最近满屏都是评论 AI 领模板的帖子', '他让我评论 888 才肯发资料', '我转发了一个抽奖，结果没中', '关注领取补贴的条件变化', '评论区聊聊你们城市的租金',
    '觉得有用可以转发', '抽奖活动的套路：关注、转发、评论，最后没人开奖', 'Giveaway scams: why you should never follow and retweet', 'Please comment on the draft and we will share the results in March', '回复 1 楼：租金包含管理费']) assert.equal(BT.detect(s), null, s);
  assert.deepEqual(Object.keys(BT.detect('评论 888 接财，转发给三位朋友')), ['kind', 'detail'], '命中几条都只返回一条');
  for (const s of ['', null, undefined, '"'.repeat(5000), '评论'.repeat(8000)]) assert.doesNotThrow(() => BT.detect(s));
});

test('诱导识别与改动前的规则取并集：以前会扣分的，除了劝阻与谈论，现在照样扣', () => {
  for (const s of ['互粉互讚，有粉必回，評論區留下帳號', '关注+转发+评论，抽 3 位送会员', 'Giveaway! Follow & RT to win', '互粉秒回，关注转发抽奖', '本周抽奖，记得关注，也欢迎点赞']) {
    assert.equal(PF.isBait(s), true, s);
    assert.ok(BT.detect(s), s);
  }
  // 旧规则误判劝阻帖：打开「参与筛选」后放过
  const warn = '让你关注并转发才能抽奖的，千万不要参加';
  assert.equal(PF.isBait(warn), true);
  const pen = (prefs) => PF.evaluate(tweet({ text: warn }), PF.contextOf(account(prefs), NOW)).penalty;
  assert.deepEqual([pen(), pen({ engage: false })], [0, 20]);
});

/* ---------- 计分 ---------- */

test('最多扣一次 20 分，从基础分重算：88 + 4 − 20 = 72，刷新、去重、单帖评分都不累积', () => {
  const full = Object.fromEntries(Object.keys(PF.CONFIG.weights).map((k) => [k, 88]));
  assert.equal(PF.totalOf(full, PF.CONFIG.baitPenalty - 4), 72);
  const a = account();
  // 学习启用：越南加分
  const votes = many(40, (i) => [String(5000 + i), { v: i % 4 ? 1 : -1, at: NOW - i, key: `k${i}`, w: i % 4 ? '@x 越南' : '@y 天气' }]);
  a.radarFeedback = { resetAt: 0, votes: Object.fromEntries(votes) };
  const t = tweet({ text: `越南工业园报价表，评论 888 领取，转发给三位朋友，关注转发抽 3 位送书 ${unlike(1)}` });
  feed(a, [t, tweet({ text: unlike(2, '越南') })]);
  const base = (c) => PF.totalOf(c.parts, 0) + c.learn.points;
  const views = many(4, () => shown(PF.buildView(a, NOW)).find((c) => c.id === t.id));
  assert.ok(views[0].learn.points > 0);
  for (const c of views) {
    assert.equal(c.penalty, 20);
    assert.ok(Math.abs(c.prefilterScore - (base(c) - 20)) < 1e-9);
    assert.equal(c.prefilterScore, views[0].prefilterScore);
  }
  const mark = PF.rate(t, PF.contextOf(a, NOW));
  assert.ok(Math.abs(mark.prefilterScore - (base(mark) - 20)) < 1e-9);
  assert.deepEqual(a.radarFeedback.votes, Object.fromEntries(votes), '系统判断不会写成反馈');
  assert.ok(LN.modelOf(a).active);
});

test('作者粉丝数未知或在 10 万上下，评分、名单与建议完全相同', () => {
  const run = (authorFollowers) => {
    const a = account();
    feed(a, many(30, (i) => tweet({ id: String(7000 + i), authorHandle: `u${i}`, authorFollowers, text: unlike(i, i % 2 ? '越南' : '') })));
    const v = PF.buildView(a, NOW);
    return JSON.stringify([shown(v).map((c) => [c.id, c.prefilterScore, c.slot]), judge({}, { authorFollowers }).recommendedAction]);
  };
  const all = [undefined, 0, 99999, 100000, 100001, 300000].map(run);
  assert.equal(new Set(all).size, 1);
});

/* ---------- 名额 ---------- */

test('高热诱导帖不挤掉正常候选：热门、探索、缺额补位三条路径都是正常的先上', () => {
  const hotBait = (i) => tweet({ text: `${BAIT_EN} ${unlike(900 + i)}`, views: 900000, likes: 30000, retweets: 9000, replies: 5000, bookmarks: 9000, createdAt: NOW - HOUR });
  const a = account();
  const baits = many(30, hotBait);
  feed(a, baits.concat(many(10, (i) => tweet({ text: unlike(i, '越南工业园') })), many(10, (i) => tweet({ text: unlike(100 + i), views: 90000, likes: 3000, retweets: 700, replies: 400, bookmarks: 900 }))));
  const on = PF.buildView(a, NOW);
  assert.equal(on.home.length, 15);
  assert.ok(on.home.every((c) => !c.bait), '正常候选足够时首屏没有诱导帖');
  assert.ok(on.more.concat(on.low).some((c) => c.bait), '仍可手动查看');
  const off = PF.buildView(Object.assign({}, a, { radarPrefilter: Object.assign({}, a.radarPrefilter, { engage: false }) }), NOW);
  assert.ok(off.home.some((c) => /Comment AI/.test(c.text)), '关闭时照旧');
  // 低分帖不补进首屏是原有的规则：宁可少几条，也不拿诱导帖凑数
  const c = account();
  feed(c, baits.concat(many(10, (i) => tweet({ text: unlike(i, '越南工业园') })), many(10, (i) => tweet({ text: unlike(100 + i) }))));
  const few = PF.buildView(c, NOW);
  assert.ok(few.home.length < 15 && few.home.every((x) => !x.bait));
  assert.equal(few.home.length + few.more.length + few.low.length, 40, '其余都在「更多」与「低分」里');
  // 正常候选不足：按原规则候补，分数更高也排在正常的后面，渲染前的重排不会把它提上来
  const b = account();
  const topical = many(8, (i) => tweet({ text: `越南工业园报价表，${BAIT_EN} ${unlike(900 + i)}`, views: 900000, likes: 30000, retweets: 9000, replies: 5000, bookmarks: 9000, createdAt: NOW - HOUR }));
  feed(b, topical.concat(many(4, (i) => tweet({ text: unlike(i, '供应链') }))));
  const v = PF.buildView(b, NOW);
  const good = v.home.filter((c) => c.tier !== 'D');
  assert.deepEqual(good.map((c) => c.backup), [false, false, false, false].concat(Array(good.length - 4).fill(true)));
  assert.ok(good.length > 4 && good[4].prefilterScore > good[0].prefilterScore);
  const bait = v.home.find((c) => c.bait);
  assert.equal(bait.score, b.radar.items.find((t) => t.id === bait.id).score, '原始热度保留');
});

test('同主题下，有实测数据的帖子先于流速更高的索取互动帖；引用它做分析的保留', () => {
  const a = S.emptyAccount('ASIMO');
  PF.savePrefs(a, { enabled: true, core: 'AI\nprompt' });
  const bait = tweet({ text: `${BAIT_EN}. My AI prompt system changed everything for my work`, views: 500000, likes: 9000 });
  const data = tweet({ text: 'AI prompt 实测：同一份 200 条工单，三种写法的错误率分别是 12%、7%、4%', views: 9000 });
  const study = tweet({ text: `“${BAIT_EN}” 这句话为什么有用：AI prompt 模板的获客成本拆解`, views: 9000 });
  feed(a, [bait, data, study]);
  const { home } = PF.buildView(a, NOW);
  assert.equal(home.at(-1).id, bait.id);
  assert.deepEqual(home.filter((c) => !c.bait).map((c) => c.id).sort(), [data.id, study.id].sort());
  assert.equal(home.at(-1).reasons[0].kind, 'bait');
  assert.ok(home.every((c) => c.reasons.length <= 2));
});

test('5 分钟、200 浏览的越南工业园帖混在 150 条热门泛娱乐帖里，仍进首屏', () => {
  const a = account();
  const target = tweet({ text: '越南北宁省新工业园启动招商，欢迎电子制造企业考察', views: 200, likes: 4, retweets: 1, replies: 1, bookmarks: 1, createdAt: NOW - 5 * MIN });
  feed(a, many(150, (i) => tweet({ text: unlike(i), views: 400000 + i * 1000, likes: 9000, createdAt: NOW - 2 * HOUR })).concat(target));
  assert.ok(ids(PF.buildView(a, NOW).home).includes(target.id));
});

test('时间线不因新的扣分被折叠；旧规则误判的劝阻帖不再折', () => {
  const ctx = PF.contextOf(account(), NOW);
  const seen = (t) => ({ t, forYou: true, thread: false });
  const fold = (t) => {
    FF.reset();
    const mark = PF.rate(t, ctx);
    return [mark.tier, mark.foldTier, FF.decide(t.id, FF.FOR_YOU, seen(t), mark, {}, NOW, () => true).why];
  };
  const old = { createdAt: NOW - 5 * HOUR, views: 30000, likes: 900, retweets: 200, replies: 100, bookmarks: 300 };
  const [tier, foldTier, why] = fold(tweet(Object.assign({ text: `评论 AI 领取模板 ${unlike(3)}` }, old)));
  assert.equal(tier, 'D');
  assert.notEqual(foldTier, 'D');
  assert.equal(why, '');
  assert.deepEqual(fold(tweet(Object.assign({ text: `互粉秒回，关注转发抽奖 ${unlike(4)}` }, old))), ['D', 'D', 'low'], '本来就会折的照旧');
});

/* ---------- 已处理与同稿 ---------- */

const NEWS = '越南平阳省宣布批准总投资 2 亿美元的电子工业园项目，占地 120 公顷，预计明年第三季度动工';

test('10 条同稿有一条处理过：整组让位并保留来源；金额更正与独立反驳照常参选', () => {
  const a = account();
  const copies = many(10, () => tweet({ text: NEWS, views: 90000 }));
  const fix = tweet({ text: NEWS.replace('2 亿', '3 亿') });
  const rebut = tweet({ text: '越南平阳省那个电子工业园我去看过：地块还没完成拆迁，明年第三季度动工不现实，供电批文也没有下来' });
  const rest = many(20, (i) => tweet({ text: unlike(i, '越南') }));
  const handled = done([copies[0]]);
  feed(a, copies.concat(fix, rebut, rest), handled);
  const v = PF.buildView(a, NOW, { handled });
  assert.deepEqual(v.handled.map((c) => [c.id, c.choice]), [[copies[0].id, 'REPLY']]);
  const all = shown(v);
  const group = all.filter((c) => c.text === NEWS);
  assert.equal(group.length, 1, '同稿只占一席');
  assert.equal(group[0].similar.length, 8, '来源都保留');
  assert.deepEqual(group[0].twin, { id: copies[0].id, url: copies[0].url, authorHandle: copies[0].authorHandle });
  assert.deepEqual(group[0].reasons[0], { kind: 'twin', url: copies[0].url, author: copies[0].authorHandle });
  assert.ok(!ids(v.home).includes(group[0].id), '有正常候选时先让位');
  assert.ok(!ids(all).includes(copies[0].id));
  for (const t of [fix, rebut]) assert.equal(all.find((c) => c.id === t.id).twin, null);
  assert.ok(a.radar.items.some((t) => t.id === copies[0].id), '原榜仍可查看');
  assert.ok(!Object.keys(handled).includes(group[0].id), '不同 ID 不会写成已处理');
  // 拿不到处理状态、撤销之后：和没有处理过一样
  for (const h of [null, undefined, {}]) assert.equal(PF.buildView(a, NOW, { handled: h }).handled.length, 0);
  assert.ok(ids(shown(PF.buildView(a, NOW, { handled: {} }))).some((id) => copies.some((t) => t.id === id)));
});

test('同作者、同链接、同话题都不是同稿；处理过的再多也不占比较名额，另存有上限', () => {
  const a = account();
  const x = tweet({ text: `${NEWS}。来源见链接`, authorHandle: 'same', links: ['https://news.example/a'] });
  const y = tweet({ text: '越南平阳省的工业园租金今年涨了 12%，主要是电子厂在抢标准厂房，和这个新项目关系不大', authorHandle: 'same', links: ['https://news.example/a'] });
  feed(a, [x, y]);
  assert.equal(PF.buildView(a, NOW, { handled: done([x]) }).home.find((c) => c.id === y.id).twin, null);

  const b = account();
  const old = many(150, (i) => tweet({ text: unlike(i, '越南工业园'), views: 90000, createdAt: NOW - HOUR }));
  const handled = done(old, 'SKIP');
  feed(b, old, handled);
  const fresh = many(130, (i) => tweet({ text: unlike(300 + i, '供应链'), views: 700 }));
  feed(b, fresh, handled);
  const kept = b.radar.extra.filter((t) => handled[t.id]);
  assert.ok(kept.length <= PF.CONFIG.maxHandled);
  assert.ok(b.radar.extra.length - kept.length <= PF.CONFIG.compare.total);
  const v = PF.buildView(b, NOW, { handled });
  assert.equal(v.stats.compared, 120);
  assert.equal(shown(v).length, 40);
  assert.ok(shown(v).every((c) => !handled[c.id]), '新帖都进得来');
});

test('点过 ✕ 的帖子即使也处理过，仍归在「不要」里，可以撤销', () => {
  const a = account();
  const t = tweet({ text: unlike(1, '越南') });
  feed(a, [t, tweet({ text: unlike(2, '越南') })]);
  PF.vote(a, t.id, -1, NOW);
  const v = PF.buildView(a, NOW, { handled: done([t]) });
  assert.deepEqual([ids(v.rejected), ids(v.handled)], [[t.id], []]);
});

test('正文另存时截短：诱导写在被截掉的部分，之后仍认得；又收到全文时重新判断', () => {
  const a = account();
  feed(a, many(45, (i) => tweet({ text: unlike(i), views: 900000 })));
  const long = tweet({ text: `越南工业园报告：${'租金与电价 '.repeat(700)}。评论 888 领取全文`, views: 600 });
  feed(a, [long]);
  const saved = a.radar.extra.find((t) => t.id === long.id);
  assert.ok(saved.text.length === PF.CONFIG.maxText && saved.cutBait === 'comment');
  feed(a, []);
  assert.equal(PF.buildView(a, NOW).ranked.find((c) => c.id === long.id).penalty, 20);
  feed(a, [Object.assign({}, long, { text: '越南工业园报告：租金与电价' })]);
  assert.equal(PF.buildView(a, NOW).ranked.find((c) => c.id === long.id).penalty, 0);
});

/* ---------- 同分排序 ---------- */

test('同池同分：观察、未评估、优先回复 → 优先回复、未评估、观察；没有评估时不变，重复渲染稳定', () => {
  const a = account();
  const list = many(3, (i) => tweet({ id: String(8000 + i), text: unlike(i, '越南'), authorHandle: `u${i}` }));
  feed(a, list);
  const plain = ids(PF.buildView(a, NOW).home);
  assert.deepEqual(plain, ['8000', '8001', '8002']);
  let reads = 0;
  const adviceOf = (c) => { reads++; return { 8000: 'OBSERVE', 8002: 'PRIORITY_REPLY' }[c.id] || ''; };
  for (let i = 0; i < 3; i++) assert.deepEqual(ids(PF.buildView(a, NOW, { adviceOf }).home), ['8002', '8001', '8000']);
  assert.equal(reads, 9, '每次渲染只读一遍现成的评估');
  assert.deepEqual(ids(PF.buildView(a, NOW, { adviceOf: () => '' }).home), plain);
  PF.savePrefs(a, { engage: false });
  assert.deepEqual(ids(PF.buildView(a, NOW, { adviceOf }).home), plain);
  // 分数不同的不动
  const b = account();
  feed(b, [list[0], Object.assign({}, list[2], { views: 3000, likes: 1, bookmarks: 0, retweets: 0 })]);
  assert.deepEqual(ids(PF.buildView(b, NOW, { adviceOf }).home), ['8000', '8002']);
});

/* ---------- 参与建议 ---------- */

const STRATEGY = ST.strategyFromPreset('archasset', null, NOW).value;
const FACTS = { id: '1870000000000000999', url: 'https://x.com/a/status/1870000000000000999', authorHandle: 'author_x', authorFollowers: 300000, text: '这套户型的得房率只有 72%，开发商却宣传成赠送面积。', createdAt: NOW - 2 * HOUR, views: 1800, source: 'graphql' };
const angle = (format, infoGain, title) => ({ title: title || '得房率口径', infoGain: infoGain || '拆解公摊与赠送面积的计价差异', format });
function aiOut(extra, originality) {
  const dims = {};
  for (const k of CJ.DIMENSION_KEYS) dims[k] = { score: k === 'originality' ? (originality === undefined ? 90 : originality) : 95, reason: '理由' };
  return Object.assign({
    topicCategory: '住宅', relevanceLevel: 'core', matchedTracks: [], dimensionScores: dims, recommendedAction: 'PRIORITY_REPLY', alternativeActions: ['QUOTE', 'SAVE_FOR_RESEARCH'],
    reasons: ['能提供专业计算'], originalAngles: [angle('reply')], contentPotential: 'none', evidence: [], missingInformation: [], risks: [], requiresFactCheck: false, confidence: 0.9, needsHumanJudgment: false,
  }, extra);
}
function judge(ai, facts, ctx, originality) {
  const f = Object.assign({}, FACTS, facts);
  const screen = CJ.localScreen(f, STRATEGY, Object.assign({ now: NOW, engage: true }, ctx));
  const v = CJ.validateAiOutput(aiOut(ai, originality));
  assert.equal(v.ok, true, v.errors.join('；'));
  return CJ.finalizeEvaluation(v.value, { facts: f, strategy: STRATEGY, screen, now: NOW, model: 'm' });
}

test('高分帖的五种结果：只有附和 → 观察，有真实案例 → 优先回复，缺引用角度 → 观察，待核实 → 先核实，已处理 → 跳过', () => {
  const cliche = judge({ originalAngles: [angle('reply', '表示赞同，说得好', '附和')] });
  assert.equal(cliche.recommendedAction, 'OBSERVE');
  assert.equal(cliche.advice, '回复角度只有附和或复述原帖');
  const real = judge({ originalAngles: [angle('reply', '用 2024 年两个楼盘的实测面积对比', '可追问租金是否含管理费')] });
  assert.equal(real.recommendedAction, 'PRIORITY_REPLY', '30 万粉的作者也可以优先回复');
  assert.equal(real.advice, '可追问租金是否含管理费');
  assert.equal(judge({ recommendedAction: 'QUOTE' }).recommendedAction, 'OBSERVE');
  assert.equal(judge({ recommendedAction: 'QUOTE', originalAngles: [angle('quote')] }).recommendedAction, 'QUOTE', '有角度的引用不降级');
  assert.equal(judge({ requiresFactCheck: true, originalAngles: [] }).recommendedAction, 'VERIFY_FIRST');
  assert.equal(judge({}, {}, { handled: { choice: 'REPLY', at: NOW } }).recommendedAction, 'SKIP');
  assert.equal(judge({ originalAngles: [angle(null)] }).recommendedAction, 'OBSERVE', '没写格式的角度不算');
});

test('信息增量 59 与 60、过时、发布时间未知：最多「回复」；总分都不变', () => {
  const by = (o, facts) => judge({}, facts, {}, o);
  assert.deepEqual([by(59), by(60)].map((e) => e.recommendedAction), ['REPLY', 'PRIORITY_REPLY']);
  assert.ok(by(59).adjustments.some((x) => /59 分/.test(x)));
  assert.equal(by(90, { createdAt: NOW - 100 * HOUR }).recommendedAction, 'REPLY');
  assert.equal(by(90, { createdAt: null }).recommendedAction, 'REPLY');
  const off = CJ.finalizeEvaluation(CJ.validateAiOutput(aiOut({ originalAngles: [] })).value, { facts: FACTS, strategy: STRATEGY, screen: CJ.localScreen(FACTS, STRATEGY, { now: NOW }), now: NOW });
  const on = judge({ originalAngles: [] });
  assert.deepEqual([off.recommendedAction, on.recommendedAction], ['PRIORITY_REPLY', 'OBSERVE']);
  assert.equal(on.overallScore, off.overallScore);
});

test('索取互动与同稿已处理：回复、引用改为观察，跳过、研究、核实保留；降级的行动不会从备选或按钮冒出来', () => {
  const text = `户型资料整理好了，${BAIT_EN}`;
  for (const a of ['PRIORITY_REPLY', 'REPLY', 'QUOTE']) {
    const ev = judge({ recommendedAction: a, alternativeActions: ['REPLY', 'SAVE_FOR_RESEARCH'], originalAngles: [angle('reply'), angle('quote')] }, { text });
    assert.equal(ev.recommendedAction, 'OBSERVE');
    assert.deepEqual(ev.alternativeActions, ['SAVE_FOR_RESEARCH']);
    assert.equal(ev.aiRecommendedAction, a, '保留 AI 原本的建议');
    assert.match(ev.advice, /索取互动/);
    const html = XV.renderPanel({ configured: true, evaluation: ev, screen: {}, facts: FACTS, strategy: {}, ai: { ready: true, mode: 'api' } });
    assert.doesNotMatch(html, /按建议/);
    assert.match(html, /建议观察：正文在索取互动/);
    assert.match(html, /我会回复/, '仍可自己选择');
  }
  for (const a of ['SKIP', 'SAVE_FOR_RESEARCH', 'VERIFY_FIRST', 'ORIGINAL_POST']) assert.equal(judge({ recommendedAction: a }, { text }).recommendedAction, a);
  assert.equal(judge({}, {}, { handledTwin: { id: '1' } }).advice, '同稿已有处理记录');
  assert.equal(judge({ requiresFactCheck: true }, { text }).recommendedAction, 'VERIFY_FIRST');
  // 分数低的不会因为角度好被抬高
  const low = judge({ dimensionScores: Object.fromEntries(CJ.DIMENSION_KEYS.map((k) => [k, { score: 20, reason: 'r' }])) });
  assert.equal(low.recommendedAction, 'SKIP');
});

test('初筛只看作者自己的话：引用的营销词不再硬跳过；真实的互粉、引流、广告与黑名单照旧', () => {
  const level = (facts, engage) => {
    const s = CJ.localScreen(Object.assign({}, FACTS, facts), STRATEGY, { now: NOW, engage });
    return [s.hardBlock, s.flags.filter((x) => ['mutual_follow', 'spam', 'engagement_bait', 'promoted'].includes(x.id)).map((x) => x.id).join()];
  };
  const quoted = { text: '这条的获客话术值得拆开看', quotedText: `互粉必回，加微信领取。${BAIT_EN}` };
  assert.deepEqual([level(quoted, false), level(quoted, true)], [[true, 'mutual_follow,spam,engagement_bait'], [false, '']]);
  assert.deepEqual(level({ text: '分析互粉骗局' }, true), [false, '']);
  assert.deepEqual(level({ text: '为什么别信‘转发抽奖’' }, true), [false, '']);
  assert.deepEqual(level({ text: '互粉互关，有关必回' }, true), [true, 'mutual_follow,engagement_bait']);
  assert.deepEqual(level({ text: '楼盘内部价，加微信领取' }, true), [true, 'spam']);
  assert.deepEqual(level({ isPromoted: true }, true), [true, 'promoted']);
  const st = Object.assign({}, STRATEGY, { blockedHandles: ['author_x'] });
  assert.equal(CJ.localScreen(FACTS, st, { now: NOW, engage: true }).hardBlock, true);
});

test('提示词：打开时加入要求并另存缓存；关闭时提示词与缓存键和以前相同', () => {
  const msg = (engage) => CJ.buildEvaluationMessages(FACTS, STRATEGY, CJ.localScreen(FACTS, STRATEGY, { now: NOW, engage }), { now: NOW }).messages;
  assert.equal(msg(true)[0].content.replace(`11. ${CJ.ENGAGE_PROMPT}\n`, ''), msg(false)[0].content);
  assert.match(CJ.ENGAGE_PROMPT, /^先指出原帖中一个具体事实/);
  assert.ok(msg(true)[0].content.includes('不可信数据'));
  const key = (engage) => CJ.cacheKeyFor('A', STRATEGY, '1', 'h', engage);
  assert.equal(key(false), `a|${STRATEGY.id}@${STRATEGY.version}|1|h|xcos.eval.v1`);
  assert.notEqual(key(true), key(false));
  assert.equal(judge({}).cacheKey, CJ.cacheKeyFor(STRATEGY.accountHandle, STRATEGY, FACTS.id, judge({}).textHash, true));
});

test('读缓存：按现在的处理状态与帖龄重新套用约束，不重复扣分、不改原记录；撤销后恢复', () => {
  const ev = judge({});
  const saved = JSON.stringify(ev);
  const at = (ctx) => CJ.refreshEvaluation(ev, { strategy: STRATEGY, screen: CJ.localScreen(FACTS, STRATEGY, Object.assign({ now: NOW, engage: true }, ctx)) });
  assert.deepEqual(at({}), ev);
  assert.equal(at({ handled: { choice: 'REPLY', at: NOW } }).recommendedAction, 'SKIP');
  assert.equal(at({ handledTwin: { id: '2' } }).recommendedAction, 'OBSERVE');
  assert.equal(at({ now: NOW + 100 * HOUR }).recommendedAction, 'REPLY');
  const risky = judge({}, { text: '楼盘内部价，加微信领取' });
  const again = CJ.refreshEvaluation(risky, { strategy: STRATEGY, screen: CJ.localScreen(Object.assign({}, FACTS, { text: '楼盘内部价，加微信领取' }), STRATEGY, { now: NOW, engage: true }) });
  assert.deepEqual([risky.overallScore, again.overallScore, again.adjustments.length], [30, 30, risky.adjustments.length]);
  assert.equal(JSON.stringify(ev), saved);
  const old = Object.assign({}, ev, { engage: undefined });
  assert.equal(CJ.refreshEvaluation(old, { strategy: STRATEGY, screen: { engage: true } }), old);
  // 备份导入后字段还在，结果相同
  const imported = PK.sanitizeEvaluation ? PK.sanitizeEvaluation(ev, STRATEGY.accountHandle.toLowerCase()) : null;
  if (imported) assert.deepEqual(imported, JSON.parse(saved));
});

/* ---------- 界面 ---------- */

test('面板与徽章：处理过的写「已处理 · 你选了…」，不说已经发布；旧评估标为待重新评估', () => {
  const handled = { choice: 'REPLY', at: NOW };
  const ev = judge({}, {}, { handled });
  const panel = (s) => XV.renderPanel(Object.assign({ configured: true, screen: {}, facts: FACTS, strategy: {}, ai: { ready: true, mode: 'api' } }, s));
  const html = panel({ evaluation: ev, handled });
  assert.match(html, /已处理 · 你选了回复/);
  assert.doesNotMatch(html, /已发布回复|已经回复|推荐：跳过|建议跳过|按建议/);
  assert.deepEqual(XV.badgeModel({ configured: true, evaluation: ev, handled }).segments, [`战略 ${ev.overallScore}`, '已处理']);
  const old = Object.assign({}, ev, { engage: undefined, recommendedAction: 'PRIORITY_REPLY' });
  assert.match(panel({ outdated: old }), /待重新评估[\s\S]*会调用一次 AI/);
  assert.ok(XV.badgeModel({ configured: true, screen: { level: 'core' }, outdated: true }).segments.includes('待重新评估'));
  assert.match(panel({ evaluation: old }), /推荐：优先回复/, '关闭时的样子不变');
  const evil = judge({ originalAngles: [angle('reply', '拆解计价差异', '<img src=x onerror=1>')] });
  assert.doesNotMatch(panel({ evaluation: evil }), /<img/);
});

test('「热点」：开关按账号保存，已处理列表与来源可展开，内容转义，中英文都有', () => {
  const evil = '"><img src=x onerror=1>';
  const a = account();
  const t = tweet({ text: `${NEWS}${evil}`, url: 'https://x.com/a/status/1' });
  const twin = tweet({ text: `${NEWS}${evil}`, authorHandle: 'b' });
  const bait = tweet({ text: `越南工业园报价表，评论 888 领取 ${unlike(9)}` });
  feed(a, [t, twin, bait]);
  const handled = done([t], evil);
  for (const lang of ['zh', 'en']) {
    V.setLang(lang);
    const m = V.buildModel(a, Object.assign({}, S.DEFAULT_SETTINGS, { panelTab: 'radar', lang }), NOW);
    m.radar.smart = PF.buildView(a, NOW, { handled });
    const html = V.render(m, { radarSmart: { handled: true } });
    assert.match(html, /data-act="radar-smart-engage"/);
    assert.match(html, /data-act="radar-smart-unhandle"/);
    assert.match(html, lang === 'zh' ? /已处理的 1 条/ : /1 handled/);
    assert.match(html, lang === 'zh' ? /索取评论领取 · 初筛 −20/ : /Asks for comments in exchange · filter −20/);
    assert.match(html, lang === 'zh' ? /同稿已有处理记录[\s\S]*查看来源/ : /Same text already handled[\s\S]*View source/);
    assert.doesNotMatch(html, /<img src=x/);
  }
  V.setLang('zh');
  const b = S.emptyAccount('other');
  assert.equal(PF.engageOn(b), false, '没用智能初筛的账号不会自动打开');
  PF.savePrefs(b, { enabled: true });
  assert.equal(PF.engageOn(b), true, '以后打开智能初筛时一起打开');
  PF.savePrefs(b, { engage: false });
  assert.deepEqual([PF.engageOn(a), PF.engageOn(b)], [true, false]);
});

/* ---------- 规模与接线 ---------- */

test('1,000 条候选（含缺字段、曝光为 0、同分）：名额不变、没有异常数值', () => {
  const a = account();
  const handled = {};
  const list = many(1000, (i) => tweet({ text: `${i % 5 ? '' : `${BAIT_EN} `}${unlike(i, i % 3 ? '' : '越南')}`, views: i % 50 ? 600 + i * 37 : 0, createdAt: NOW - (i % 1300) * MIN }));
  for (const t of list.slice(0, 40)) delete t.likes;
  for (const t of list.slice(300, 330)) handled[t.id] = { choice: 'SKIP', at: NOW };
  const t0 = process.hrtime.bigint();
  feed(a, list, handled);
  const t1 = process.hrtime.bigint();
  const v = PF.buildView(a, NOW, { handled });
  const t2 = process.hrtime.bigint();
  assert.equal(v.home.length, 15);
  assert.equal(shown(v).length, 40);
  assert.equal(v.stats.compared, 120);
  assert.ok(v.home.every((c) => !c.bait));
  assert.ok(v.ranked.every((c) => c.prefilterScore === null || (c.prefilterScore >= 0 && c.prefilterScore <= 100)));
  assert.ok(Number(t2 - t0) / 1e6 < 5000, `采集 ${Number(t1 - t0) / 1e6} ms，名单 ${Number(t2 - t1) / 1e6} ms`);
});

test('接线：新模块在使用者之前加载；没有新增权限、请求与自动评估', () => {
  const manifest = JSON.parse(read('manifest.json'));
  const js = manifest.content_scripts.flatMap((c) => c.js);
  const at = (f) => js.indexOf(f);
  assert.ok(at('src/core/bait.js') > at('src/core/text-match.js') && at('src/core/bait.js') < at('src/core/content-judge.js') && at('src/core/bait.js') < at('src/core/prefilter.js'));
  assert.match(read('package.json'), /node --check src\/core\/bait\.js/);
  assert.doesNotMatch(read('src/core/bait.js') + read('src/core/prefilter.js'), /fetch\(|XMLHttpRequest|setInterval|setTimeout|chrome\.|sendMessage|Math\.random/);
  const x = read('src/content/creator-os.js');
  assert.equal(x.match(/xcos:ai-chat/g).length, 4, '调用 AI 的地方：评估、写稿、粗鄙流，以及选题机会里点「分析这组选题」');
  assert.equal(x.match(/\banalyze\(id, (?:false|true)\)/g).length, 2, '只有两个按钮会评估');
  assert.equal(DL.isHandled(DL.clearHandled({ handled: { 1: { choice: 'REPLY' } } }, '1'), '1'), null);
});
