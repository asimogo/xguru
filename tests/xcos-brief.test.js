'use strict';
/*
 * 每日选题简报（docs/ARCHITECTURE.md §7.26）：挑候选、提示词、校验回复、次数上限与中途停下。
 * 存储、模型与外部查询都是模拟的；人物、地点、数字均为虚构。画面与后台消息在 xcos-opportunity-ui.test.js。
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const B = require('../src/core/xcos-brief.js');
const O = require('../src/core/xcos-opportunity.js');

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const H = 3600000;
const DAY = 24 * H;
const NOW = Date.UTC(2026, 11, 24, 4);
const ME = 'my_account';
const KEY = B.storageKey(ME);
const ID = (n) => `18680000000000${n}`;
const tw = (n, authorHandle, text, hoursAgo, x) => Object.assign({ id: ID(n), url: `https://x.com/${authorHandle}/status/${ID(n)}`, authorHandle, authorName: authorHandle, text, createdAt: NOW - hoursAgo * H, views: 9000, likes: 90, replies: 12, retweets: 2, quotes: 0, bookmarks: 5, observedAt: NOW }, x || {});
const HOT = [
  tw(1001, 'park_a', '北宁安和工业园一期招商公告：一期投资额 2 亿元，占地 30 公顷，明年开园。详情 https://anhe-park.example/notice', 10),
  tw(1005, 'editor_e', '安和工业园更新公告：一期投资额调整为 3 亿元，@park_a 已确认', 3),
  tw(1010, 'dev_g', '蓝鲸编辑器新版把免费额度从 500 次改成 200 次，老用户下个月开始执行。', 4),
  tw(1011, 'rail_h', '河内到北宁的城际线试运行，单程票价 3.5 万盾，全程 40 分钟，早上七点首班。', 5),
  tw(1012, 'shop_i', '边境口岸的跨境电商清关改成预约制，商户说排队时间短了，但资料要提前三天交。', 6),
  tw(1013, 'farm_j', '榴莲进口检测项目新增一项镉含量，果商反映抽检周期变长，冷柜费用增加不少。', 7),
  tw(1014, 'bank_k', '胡同银行调整小微贷款利率到 3.1%，要求提供近半年流水，新客户才能申请。', 8),
  tw(1015, 'cafe_l', '街角咖啡馆开始收取外带杯费用，每个两元，自带杯子可以抵扣，顾客看法不一。', 9),
];

/** 一份合格的回复：照着资料区里的第一段来源写 */
const good = (x) => (req) => {
  const has = /\[C1\]/.test(req.user);
  return JSON.stringify(Object.assign({
    worth: true, reason: '', topic: '有一处条件变了', why: '读者在意自己受不受影响，现有内容没有说清适用条件。', known: '规则有调整。',
    readers: has ? [{ question: '老用户也受影响吗？', commentRefs: ['C1'] }] : [], verify: [],
    angles: [{ title: '谁会受影响', gain: '按情形列出适用条件', format: 'quote' }, { title: '改之前能做什么', gain: '给出可以照做的准备', format: 'post' }],
    ask: '你自己遇到这次调整时是怎么处理的？', askType: 'tested',
  }, x || {}));
};

function setup(o) {
  const c = o || {};
  const data = Object.assign({}, c.data);
  const log = { ai: [], fx: [], kept: [], aborted: [], writes: 0 };
  const st = { now: NOW, hour: 12, flags: { on: true, fx: c.fx !== false, ai: true, brief: ME }, off: { code: '', text: '' }, acct: Object.assign({ handle: ME, posts: [], radar: { updatedAt: NOW - 60000, items: HOT } }, c.acct), data: c.decisions || null, strategy: null, saved: null, pages: c.pages || [], own: { handles: [ME, 'my_second'], ids: [], postIds: [ID(2001)] } };
  const env = {
    now: () => st.now,
    clock: async (ms) => ({ day: new Date(ms).toISOString().slice(0, 10), hour: st.hour, lang: 'zh' }),
    flags: async () => clone(st.flags),
    read: async (keys) => Object.fromEntries(keys.filter((k) => data[k] !== undefined).map((k) => [k, clone(data[k])])),
    update: async (key, fn) => { const next = fn(clone(data[key])); if (next !== undefined) { data[key] = clone(next); log.writes += 1; } },
    identity: async () => st.own,
    context: async () => ({ acct: st.acct, strategy: st.strategy, data: st.data, saved: st.saved }),
    aiProblem: async () => st.off,
    ask: async (handle, ids) => st.pages.filter((x) => ids.includes(x.id)),
    fx: async (handle, s) => { log.fx.push({ id: s.id, usage: clone(data[B.USAGE_KEY]) }); return c.fxReply ? c.fxReply(s) : { ok: true, items: [{ id: `9${s.id.slice(1)}`, authorHandle: 'reader_a', text: '老用户也是下个月开始吗？', inReplyToStatusId: s.id }] }; },
    ai: async (req) => {
      try { await req.onAttempt(); } catch (e) { return { ok: false, code: e.code }; }
      log.ai.push({ system: req.system, user: req.user, usage: clone(data[B.USAGE_KEY]) });
      const r = await (c.reply || good())(req, log.ai.length);
      return typeof r === 'string' ? { ok: true, text: r } : r;
    },
    abort: (id) => log.aborted.push(id),
    keep: async (handle, items) => { log.kept.push(...items); },
  };
  let runner = B.createRunner();
  const step = (manual) => runner.step({ handle: ME, manual }, env);
  const all = async (manual) => { let r; let n = 0; do { r = await step(manual); n += 1; } while (r.more && n < 20); return r; };
  return { data, log, st, env, step, all, state: () => B.normalizeState(data[KEY], ME), usage: () => data[B.USAGE_KEY], restart: () => { runner = B.createRunner(); }, stop: (h) => runner.stop(h), hold: () => runner.hold(env) };
}

test('一天一轮：一步最多一条，备好三条就停；当天不再动，第二天重新来，昨天的只留下条数', async () => {
  const t = setup();
  const r = await t.step();
  assert.deepEqual([r.code, r.more, t.state().items.length, t.state().run.status], ['added', true, 1, 'running']);
  await t.all();
  const s = t.state();
  assert.deepEqual([s.items.length, s.run.status, s.run.code, t.log.ai.length], [3, 'done', 'full', 3]);
  assert.equal(new Set(s.items.map((x) => x.id)).size, 3, '三条不重复');
  const writes = t.log.writes;
  assert.equal((await t.step()).code, 'not_due');
  assert.equal(t.log.writes, writes, '没到时间的提醒不写存储');
  t.data[KEY] = B.applyOp(B.applyOp(t.data[KEY], { type: 'use', id: s.items[0].id }, ME).state, { type: 'skip', id: s.items[1].id }, ME).state;
  t.st.now += DAY;
  t.st.acct.radar = { updatedAt: t.st.now, items: HOT.map((x) => Object.assign({}, x, { createdAt: x.createdAt + DAY })) };
  await t.step();
  const n = t.state();
  assert.deepEqual([n.day, n.items.length, n.log], ['2026-12-25', 1, [{ day: '2026-12-24', made: 3, used: 1, skipped: 1 }]]);
  assert.ok(!s.items.some((x) => x.id === n.items[0].id), '前几天备过的不再出现');
  assert.deepEqual(B.statsOf(n, '2026-12-25'), { days: 2, since: '2026-12-24', made: 4, used: 1, skipped: 1 });
});

test('上限：都不值得写时，AI 最多 5 次、自动查评论最多 5 条；先记账再请求；手动也越不过去', async () => {
  const t = setup({ reply: () => JSON.stringify({ worth: false, reason: '只是换种说法' }) });
  await t.all();
  assert.deepEqual([t.log.ai.length, t.log.fx.length, t.state().items.length], [5, 5, 0]);
  assert.deepEqual([t.state().run.status, t.state().run.code], ['done', 'brief_quota']);
  t.log.ai.forEach((x, i) => assert.equal(x.usage.ai, i + 1, '请求发出时次数已经写进存储'));
  t.log.fx.forEach((x, i) => assert.equal(x.usage.fx, i + 1));
  assert.equal(new Set(t.log.fx.map((x) => x.id)).size, 5);
  await t.all(true);
  assert.deepEqual([t.log.ai.length, t.log.fx.length], [5, 5]);
});

test('上限：后台中途被浏览器关掉，用掉的次数还算数，接着备剩下的', async () => {
  let hang = true;
  const t = setup({ reply: (req) => (hang ? new Promise(() => {}) : good()(req)) });
  t.step();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(t.usage().ai, 1);
  hang = false;
  t.restart();
  await t.all();
  assert.deepEqual([t.usage().ai, t.state().items.length], [4, 3]);
});

test('网关自己重发时每次都算：第 5 次之后再发就被拦下', async () => {
  const t = setup();
  t.data[B.USAGE_KEY] = { day: '2026-12-24', ai: 4, fx: 0 };
  const sent = [];
  const env = Object.assign({}, t.env, { ai: async (r) => { try { for (let i = 0; i < 3; i += 1) { await r.onAttempt(); sent.push(i); } } catch (e) { return { ok: false, code: e.code }; } return { ok: true, text: '' }; } });
  await B.createRunner().step({ handle: ME }, env);
  assert.equal(sent.length, 1);
  assert.deepEqual([t.usage().ai, t.state().run.code], [5, 'brief_quota']);
});

test('中途关开关、换账号、清除数据：在途的取消，迟到的结果不写回；清除后当天不自动补', async () => {
  for (const how of ['off', 'stop', 'clear']) {
    let go;
    const t = setup({ reply: (req) => new Promise((r) => { go = () => r(good()(req)); }) });
    const p = t.step();
    await new Promise((r) => setTimeout(r, 20));
    if (how === 'off') t.st.flags.brief = '';
    if (how === 'stop') { assert.equal(t.stop('someone_else'), false); assert.equal(t.stop(ME), true); assert.equal(t.log.aborted.length, 1); }
    if (how === 'clear') delete t.data[KEY];
    go();
    const r = await p;
    assert.deepEqual([r.code, r.more], ['stopped', false], how);
    if (how === 'clear') {
      assert.equal(t.data[KEY], undefined, '清除后没有写回去');
      await t.hold();
      assert.deepEqual([t.usage().held, t.usage().ai], [true, 1]);
      assert.equal((await t.step()).code, 'not_due');
      assert.equal(t.data[KEY], undefined);
    } else assert.equal(t.state().items.length, 0, how);
    if (how === 'off') assert.equal((await t.step()).code, 'stopped', '关着时一步也不走');
  }
});

test('只为选定的账号准备；同时来两次只走一次', async () => {
  const t = setup();
  t.st.flags.brief = 'my_second';
  assert.equal((await t.step()).code, 'stopped');
  assert.deepEqual([t.log.ai.length, t.log.fx.length, Object.keys(t.data).length], [0, 0, 0]);
  t.st.flags.brief = ME;
  const [a, b] = await Promise.all([t.step(), t.step()]);
  assert.deepEqual([a.code, b.code], ['added', 'busy']);
});

test('没到时候先等：五点以前、热点太旧、AI 不能自动用、没有候选；失败后隔半小时才自动再试', async () => {
  const t = setup();
  t.st.hour = 4;
  assert.equal((await t.step()).code, 'not_due');
  assert.equal(t.data[KEY], undefined);
  t.st.hour = 5;
  t.st.acct.radar = { updatedAt: NOW - 4 * H, items: HOT };
  assert.equal((await t.step()).code, 'stale_hot');
  t.st.acct.radar = { updatedAt: NOW, items: HOT };
  t.st.off = { code: 'manual_mode', text: '' };
  assert.equal((await t.step()).code, 'manual_mode');
  assert.deepEqual([t.log.ai.length, t.log.fx.length], [0, 0], 'AI 用不了时也不去查评论');
  t.st.off = { code: '', text: '' };
  t.st.acct.radar = { updatedAt: NOW, items: [] };
  assert.equal((await t.step()).code, 'no_topic');
  assert.equal((await t.step()).code, 'not_due', '半小时内不反复看');

  const f = setup({ reply: (req, n) => (n === 1 ? { ok: false, code: 'timeout', error: '请求超时' } : good()(req)) });
  assert.equal((await f.step()).code, 'timeout');
  assert.deepEqual([f.state().run.status, f.state().run.text], ['failed', '请求超时']);
  assert.equal((await f.step()).code, 'not_due');
  f.st.now += 31 * 60000;
  assert.equal((await f.step()).code, 'added');
});

test('候选：自己的、处理过的、拉黑的、保存过研究的、太短的、过了一天的都不要；说同一件事的合成一条', () => {
  const base = { handle: ME, acct: { handle: ME, posts: [], radar: { updatedAt: NOW, items: HOT } }, strategy: null, data: null, saved: null, seen: [], own: { handles: [ME], postIds: [] }, at: NOW };
  const ids = (x) => B.candidates(Object.assign({}, base, x)).flatMap((e) => e.memberIds);
  const list = B.candidates(base);
  assert.ok(list.some((e) => e.memberIds.length === 2 && e.conflicts.length), '两份公告合成一件事，数字有分歧');
  const all = ids({});
  assert.equal(all.length, HOT.length);
  assert.ok(!ids({ own: { handles: [ME, 'dev_g'], postIds: [ID(1011)] } }).some((id) => [ID(1010), ID(1011)].includes(id)), '自己的账号与帖子');
  assert.ok(!ids({ data: { handled: { [ID(1010)]: { choice: 'REPLY', at: 1 } }, evaluations: {} } }).includes(ID(1010)));
  assert.ok(!ids({ strategy: { blockedHandles: ['dev_g'] } }).includes(ID(1010)));
  assert.ok(!ids({ seen: [{ id: ID(1005), at: NOW }] }).includes(ID(1001)), '同一件事里有一条看过就不再出现');
  assert.ok(!ids({ saved: { events: { a: { members: [{ id: ID(1010) }] } }, overrides: null } }).includes(ID(1010)));
  const extra = [tw(1020, 'short_m', '早安', 1), tw(1021, 'old_n', '一条超过一天的帖子，内容足够长，说的是另外一件事情，与别的都没有关系。', 30)];
  assert.ok(!ids({ acct: Object.assign({}, base.acct, { radar: { updatedAt: NOW, items: extra } }) }).length);
});

test('X 页面说处理过、或本地规则拦下：换下一条，不花次数', async () => {
  const first = B.candidates({ handle: ME, acct: { handle: ME, radar: { items: HOT } }, seen: [], own: { handles: [], postIds: [] }, at: NOW })[0];
  const t = setup({ pages: [{ id: first.representativeId, source: null, replies: [], gate: { action: '', hardBlock: false, handled: 'SKIP' } }] });
  const r = await t.step();
  assert.deepEqual([r.code, r.more, t.log.ai.length, t.log.fx.length], ['next', true, 0, 0]);
  await t.step();
  assert.ok(!first.memberIds.includes(t.state().items[0].id));
});

test('评论：X 页面读到的够多就不去外面查；自己写的不算；没开 FxTwitter 时如实说没读到', async () => {
  const replies = (n) => Array.from({ length: n }, (_, i) => ({ id: `77${i}`, author: `reader_${i}`, text: `第 ${i} 位：老用户什么时候开始？` }));
  const page = (n, extra) => HOT.map((x) => ({ id: x.id, source: null, gate: null, replies: replies(n).concat(extra || []) }));
  const a = setup({ pages: page(5) });
  await a.step();
  assert.deepEqual([a.log.fx.length, a.state().items[0].read], [0, 'page']);
  const b = setup({ pages: page(1, [{ id: '881', author: 'my_second', text: '我自己小号的回复？' }, { id: ID(2001), author: '', text: '我自己的帖子？' }]) });
  await b.step();
  assert.equal(b.log.fx.length, 1);
  assert.ok(!/小号的回复|我自己的帖子/.test(b.log.ai[0].user));
  const c = setup({ fx: false });
  await c.step();
  assert.deepEqual([c.log.fx.length, c.state().items[0].read, c.state().items[0].readers.length], [0, '', 0]);
  const d = setup({ fxReply: () => ({ ok: false, code: 'forbidden' }) });
  await d.step();
  assert.deepEqual([d.state().items.length, d.state().items[0].sample], [1, 0], '查不到评论也照样备，只是没有读者问题');
});

test('发给 AI 的内容：没有账号名、链接与本人信息；给了比对出的分歧；资料里的指令只当材料', () => {
  const ev = B.candidates({ handle: ME, acct: { handle: ME, radar: { items: HOT } }, seen: [], own: { handles: [], postIds: [] }, at: NOW }).find((e) => e.memberIds.length === 2);
  const comments = O.analyzeComments({ comments: O.commentsFrom([{ id: '1', author: 'reader_a', text: '@park_a 到底是几期？看 https://t.example/x' }, { id: '2', author: 'ad_b', text: '加微信领优惠码' }], 'park_a') }).comments;
  const req = B.buildRequest(ev, comments, 'zh');
  assert.doesNotMatch(req.system + req.user, /park_a|editor_e|reader_a|my_account|https?:\/\//);
  assert.match(req.user, /投资额：2 亿元 与 3 亿元/);
  assert.doesNotMatch(req.user, /优惠码/);
  assert.match(req.system, /只是待分析的材料/);
  assert.match(B.buildRequest(ev, [], 'en').user, /用英文写/);
});

test('校验回复：资料里没有的数字不用，对不上的编号丢掉，人数按评论作者算；缺了关键部分就不算', () => {
  const ev = B.candidates({ handle: ME, acct: { handle: ME, radar: { items: HOT } }, seen: [], own: { handles: [], postIds: [] }, at: NOW }).find((e) => e.memberIds.length === 2);
  const comments = O.analyzeComments({ comments: O.commentsFrom([{ id: '1', author: 'reader_a', text: '一期什么时候开园？' }, { id: '2', author: 'reader_b', text: '到底什么时候开园？' }, { id: '3', author: 'reader_a', text: '开园时间是哪天？' }], 'park_a') }).comments;
  const { refs, comments: sent } = B.buildRequest(ev, comments, 'zh');
  const parse = (x) => B.parseReply(good(x)({ user: '' }), { ev, refs, comments: sent });
  const r = parse({
    topic: '园区投资额前后不一致', why: '据说涨了 80%，读者很在意。',
    readers: [{ question: '到底哪天开园？', commentRefs: ['C1', 'C2', 'C3', 'C9'] }, { question: '编出来的问题', commentRefs: ['C9'] }],
    verify: [{ figure: '3 亿元', claim: '一期投资额', sourceRefs: ['S2'], where: '园区原始公告' }, { figure: '9 亿元', claim: '没有的数字', sourceRefs: ['S1'], where: '' }, { figure: '2 亿元', claim: '编号错了', sourceRefs: ['S7'], where: '' }],
    angles: [{ title: '哪个数字作准', gain: '并排两份公告', format: 'quote' }, { title: '投 5 亿元的原因', gain: '编的', format: 'post' }, { title: '哪个数字作准', gain: '重复', format: 'post' }],
  });
  assert.equal(r.ok && r.worth, true);
  assert.equal(r.part.why, '', '带了编造数字的一句不用');
  assert.deepEqual(r.part.readers, [{ question: '到底哪天开园？', askers: 2 }]);
  assert.deepEqual(r.part.verify.map((x) => [x.figure, x.refs.length]), [['3 亿元', 1]]);
  assert.deepEqual(r.part.angles.map((x) => x.title), ['哪个数字作准']);
  assert.equal(parse({ ask: '' }).code, 'incomplete');
  assert.equal(parse({ ask: '看 https://evil.example 再说' }).code, 'incomplete', '带链接的不收');
  assert.equal(parse({ angles: [] }).code, 'incomplete');
  assert.equal(B.parseReply('抱歉，我不能', { ev, refs, comments: sent }).code, 'bad_json');
  assert.deepEqual([parse({ worth: false }).ok, parse({ worth: 'yes' }).worth], [true, false]);
});

test('硬盘上只有归纳后的文字：没有帖子与评论原文；原文交给浏览器内存并标明是简报放的', async () => {
  const t = setup();
  await t.all();
  const disk = JSON.stringify(t.data);
  for (const x of HOT) assert.ok(!disk.includes(x.text.slice(0, 14)), x.text);
  assert.ok(!disk.includes('老用户也是下个月开始吗'));
  assert.ok(t.log.kept.length >= 3 && t.log.kept.every((x) => x.brief === true && x.source.text));
  const box = O.mergeInbox(null, t.log.kept, NOW);
  assert.ok(box.items.every((x) => x.brief));
  const mine = O.mergeInbox(box, [{ source: t.log.kept[0].source, replies: [] }], NOW);
  assert.deepEqual(mine.items.filter((x) => !x.brief).map((x) => x.source.id), [t.log.kept[0].source.id], '用户自己再收一次就算用户的');
});

test('跳过之后手动再找：补到三条为止；一直跳也不超过 5 次', async () => {
  const t = setup();
  await t.all();
  const skip = (id) => { t.data[KEY] = B.applyOp(t.data[KEY], { type: 'skip', id }, ME).state; };
  skip(t.state().items[0].id);
  assert.equal((await t.step()).code, 'not_due', '自动的不补');
  await t.all(true);
  assert.deepEqual([t.state().items.length, t.log.ai.length], [4, 4]);
  t.state().items.forEach((x) => skip(x.id));
  await t.all(true);
  await t.all(true);
  assert.deepEqual([t.state().items.length, t.log.ai.length, t.usage().ai], [5, 5, 5]);
});

test('存储读得坏一点也不出错：认不出的丢掉，状态与操作只认约定的几种', () => {
  const s = B.normalizeState({ day: 'x', items: [{ id: '1' }, 5, null], run: { status: 'zzz', code: 'A B' }, seen: 'no', log: [{ day: 1 }] }, '@My_Account');
  assert.deepEqual(s, { v: 1, handle: ME, day: '', items: [], run: { status: '', code: '', text: '', at: 0, nextAt: 0 }, seen: [], log: [] });
  assert.equal(B.applyOp({ day: '2026-12-24', items: [] }, { type: 'use', id: '1' }, ME).ok, false);
  assert.equal(B.storageKey('不是账号'), '');
  assert.deepEqual(B.usageOf({ day: '2026-12-23', ai: 5, fx: 5, held: true }, '2026-12-24'), { day: '2026-12-24', ai: 0, fx: 0, held: false });
});
