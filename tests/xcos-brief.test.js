'use strict';
/*
 * 每日选题简报（docs/ARCHITECTURE.md §7.26）：挑候选、提示词、校验回复、次数上限与中途停下。
 * 存储、模型与外部查询都是模拟的；人物、地点、数字均为虚构。画面与后台消息在 xcos-opportunity-ui.test.js。
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const B = require('../src/core/xcos-brief.js');
const O = require('../src/core/xcos-opportunity.js');
const Safety = require('../src/core/safety.js');
const TZ = require('../src/core/tz.js');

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

/** 互不相干的热点，给一天备 12 条用：n 条，从第 from 条起，都是 hoursAgo 小时前发的 */
const THINGS = ['渡轮夜班', '菜场摊位费', '图书馆借期', '充电桩排队', '公园门票', '快递柜超时费', '驾校学时', '泳池水质', '社区食堂', '地铁早高峰', '电影院退票', '宠物疫苗', '旧书回收', '停车包月', '校车路线', '共享雨伞', '羽毛球场', '体检套餐', '水费账单', '夜市摊主', '洗衣店会员', '健身私教', '租房押金', '机场大巴'];
const more = (n, from, at) => THINGS.slice(from, from + n).map((name, i) => tw(2100 + from + i, `writer_${from + i}`, `${name}今天换了做法，${name}的常客说${name}比以前麻烦，也有人觉得${name}这样更省心。`, 0, { createdAt: at - H, observedAt: at }));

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

const SLOT_AT = [5, 11, 16, 20];

function setup(o) {
  const c = o || {};
  const data = Object.assign({}, c.data);
  const log = { ai: [], fx: [], kept: [], aborted: [], writes: 0 };
  const st = { now: NOW, hour: c.hour || 8, flags: { on: true, fx: c.fx !== false, ai: true, briefFor: [ME], plan: Safety.briefPlan(c.plan) }, off: { code: '', text: '' }, acct: Object.assign({ handle: ME, posts: [], radar: { updatedAt: NOW - 60000, items: HOT } }, c.acct), data: c.decisions || null, strategy: null, saved: null, pages: c.pages || [], own: { handles: [ME, 'my_second'], ids: [], postIds: [ID(2001)] } };
  const env = {
    now: () => st.now,
    clock: async (ms) => { const d = new Date(ms + 4 * H).toISOString(); return { day: d.slice(0, 10), hm: st.hour === null ? d.slice(11, 16) : `${String(st.hour).padStart(2, '0')}:00`, lang: 'zh' }; }, // 东四区：NOW 是早上 8 点；hour 设成 null 就照 now 走
    flags: async () => clone(st.flags),
    read: async (keys) => Object.fromEntries(keys.filter((k) => data[k] !== undefined).map((k) => [k, clone(data[k])])),
    update: async (key, fn) => { const next = fn(clone(data[key])); if (next !== undefined) { data[key] = clone(next); log.writes += 1; } },
    identity: async () => st.own,
    context: async () => ({ acct: st.acct, strategy: st.strategy, data: st.data, saved: st.saved }),
    aiProblem: async () => st.off,
    ask: async (handle, ids) => st.pages.filter((x) => ids.includes(x.id)),
    fx: async (handle, s) => { log.fx.push({ id: s.id, usage: usage() }); return c.fxReply ? c.fxReply(s) : { ok: true, items: [{ id: `9${s.id.slice(1)}`, authorHandle: 'reader_a', text: '老用户也是下个月开始吗？', inReplyToStatusId: s.id }] }; },
    ai: async (req) => {
      try { await req.onAttempt(); } catch (e) { return { ok: false, code: e.code }; }
      log.ai.push({ system: req.system, user: req.user, usage: usage() });
      const r = await (c.reply || good())(req, log.ai.length);
      return typeof r === 'string' ? { ok: true, text: r } : r;
    },
    abort: (id) => log.aborted.push(id),
    keep: async (handle, items) => { log.kept.push(...items); },
  };
  const usage = (h) => { const r = data[B.USAGE_KEY]; return clone(Object.assign({ fxSum: r.fx }, r.by[h || ME])); }; // 存储里这个账号的次数
  let runner = B.createRunner();
  const step = (manual, again, handle) => runner.step({ handle: handle || ME, manual, again }, env);
  const all = async (manual, handle) => { let r; let n = 0; do { r = await step(manual, n > 0, handle); n += 1; } while (r.more && n < 40); return r; };
  /** 到了这个钟点，热点也换了一轮 */
  const at = (hour, items) => { st.now = NOW + (hour - 8) * H; st.hour = hour; st.acct.radar = { updatedAt: st.now - 60000, items: items || more(6, SLOT_AT.indexOf(hour) * 6, st.now) }; };
  return { data, log, st, env, step, all, at, state: (h) => B.normalizeState(data[h ? B.storageKey(h) : KEY], h || ME), usage, restart: () => { runner = B.createRunner(); }, stop: (h) => runner.stop(h), hold: (list) => runner.hold(env, list || [ME]) };
}

test('一批三条：一步最多一条，备好就停；下一批之前不再动，第二天重新来，昨天的只留下条数', async () => {
  const t = setup();
  const r = await t.step();
  assert.deepEqual([r.code, r.more, t.state().items.length, t.state().run.status], ['added', true, 1, 'running']);
  await t.all();
  const s = t.state();
  assert.deepEqual([s.items.length, s.run.status, s.run.code, s.run.slot, t.log.ai.length], [3, 'done', 'full', 1, 3]);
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

test('上限：都不值得写时，一批最多 5 次 AI，全天 20 次；自动查评论全天 5 条，按批放开；先记账再请求；手动也越不过去', async () => {
  const t = setup({ reply: () => JSON.stringify({ worth: false, reason: '只是换种说法' }) });
  const seen = [];
  for (const hour of SLOT_AT) {
    t.at(hour);
    await t.all();
    seen.push([t.log.ai.length, t.log.fx.length, t.state().run.status, t.state().run.code]);
    assert.equal((await t.step()).code, 'not_due', '这一批的次数用完就等下一批');
  }
  assert.deepEqual(seen, [[5, 2, 'done', 'slot_quota'], [10, 3, 'done', 'slot_quota'], [15, 4, 'done', 'slot_quota'], [20, 5, 'done', 'brief_quota']]);
  t.log.ai.forEach((x, i) => assert.equal(x.usage.ai, i + 1, '请求发出时次数已经写进存储'));
  t.log.fx.forEach((x, i) => assert.equal(x.usage.fx, i + 1));
  assert.equal(new Set(t.log.fx.map((x) => x.id)).size, 5);
  await t.all(true);
  assert.deepEqual([t.log.ai.length, t.log.fx.length], [20, 5]);
});

test('一天四批：到点才备下一批，各三条，合计十二条；每条记着是哪一批', async () => {
  const t = setup();
  for (const [i, hour] of SLOT_AT.entries()) {
    t.at(hour);
    await t.all();
    const s = t.state();
    assert.deepEqual([s.items.length, s.run.code, s.run.slot, t.log.ai.length], [3 * (i + 1), 'full', i + 1, 3 * (i + 1)], `${hour} 点`);
    t.st.hour = hour + 3;
    assert.equal((await t.step()).code, 'not_due');
  }
  const { items } = t.state();
  assert.deepEqual(items.map((x) => x.batch), ['05:00', '11:00', '16:00', '20:00'].flatMap((x) => [x, x, x]));
  assert.equal(new Set(items.map((x) => x.id)).size, 12, '十二条不重复');
  assert.equal(t.log.fx.length, 5, '自动查评论默认全天 5 条');
});

test('晚上才打开 X：错过的几批一次补上；热点不够时有几条备几条，换了热点再接着补', async () => {
  const t = setup();
  t.at(20, more(12, 0, NOW + 12 * H));
  await t.all();
  assert.deepEqual([t.state().items.length, t.state().run.code, t.log.ai.length], [12, 'full', 12]);
  const f = setup();
  f.at(16, more(4, 0, NOW + 8 * H));
  await f.all();
  assert.deepEqual([f.state().items.length, f.state().run.status, f.state().run.code], [4, 'waiting', 'no_topic']);
  f.st.now += 31 * 60000;
  f.st.acct.radar = { updatedAt: f.st.now, items: more(8, 4, f.st.now) };
  await f.all();
  assert.deepEqual([f.state().items.length, f.state().run.code], [9, 'full'], '16 点一共该有三批');
});

test('自动查评论：用户在设置里改成每条都查后，每条都查；关掉 FxTwitter 就一条也不查', async () => {
  const counts = async (o) => { const t = setup(o); for (const hour of SLOT_AT) { t.at(hour); await t.all(); } return [t.log.fx.length, t.state().items.length, t.usage().fx]; };
  assert.deepEqual(await counts({ plan: { briefFx: 'all' } }), [12, 12, 12]);
  assert.deepEqual(await counts({}), [5, 12, 5]);
  assert.deepEqual(await counts({ plan: { briefFx: 'all' }, fx: false }), [0, 12, 0]);
});

test('本机每分钟的查询次数到了：没发出去的那次退回，先停下，下次来问时接着备同一条，不出没有评论的', async () => {
  let busy = true;
  const t = setup({ fxReply: (s) => (busy ? { ok: false, code: 'busy' } : { ok: true, items: [{ id: `9${s.id.slice(1)}`, authorHandle: 'reader_a', text: '老用户也是下个月开始吗？', inReplyToStatusId: s.id }] }) });
  assert.deepEqual([(await t.step()).code, t.state().run.status, t.usage().fx, t.log.ai.length, t.state().items.length], ['fx_busy', 'waiting', 0, 0, 0]);
  busy = false;
  assert.equal((await t.step()).code, 'added');
  assert.equal(t.log.fx[0].id, t.log.fx[1].id, '还是同一条');
  assert.deepEqual([t.usage().fx, t.state().items[0].read], [1, 'fx']);
});

test('用户定的条数与时间：精确到分钟，除不尽时早的先多给，加起来正好；AI 上限跟着条数走', async () => {
  const t = setup({ plan: { briefItems: 10, briefTimes: ['23:30', '07:45', '12:30'] } });
  assert.deepEqual([t.st.flags.plan.times, t.st.flags.plan.ai], [['07:45', '12:30', '23:30'], 17]);
  t.st.hour = null;
  const go = async (h, m, from) => { t.st.now = NOW + (h - 8) * H + m * 60000; t.st.acct.radar = { updatedAt: t.st.now - 60000, items: more(6, from, t.st.now) }; await t.all(); return t.state().items.length; };
  assert.equal(await go(7, 44, 0), 0, '差一分钟也不动');
  assert.equal(await go(7, 45, 0), 4);
  assert.equal(await go(12, 29, 6), 4);
  assert.equal(await go(12, 30, 6), 7);
  assert.equal(await go(23, 30, 12), 10);
  assert.deepEqual([t.state().items.map((x) => x.batch).join(), t.log.ai.length], ['07:45,07:45,07:45,07:45,12:30,12:30,12:30,23:30,23:30,23:30', 10]);
  const bad = setup({ plan: { briefItems: 10, briefTimes: ['07:45', '12:30', '23:30'] }, reply: () => JSON.stringify({ worth: false, reason: '只是换种说法' }) });
  bad.st.hour = 23;
  bad.st.acct.radar.items = more(24, 0, NOW);
  await bad.all();
  assert.equal(bad.log.ai.length, 12, '第二批为止放开三分之二');
});

test('时间排到半夜：零点以后的一批不会清掉刚备好的，没处理的留满一天；条数记在各自那天', async () => {
  const t = setup({ plan: { briefItems: 6, briefTimes: ['14:00', '23:30', '01:00'] } });
  t.st.hour = null;
  const go = async (hours, from) => { t.st.now = NOW + (hours - 8) * H; t.st.acct.radar = { updatedAt: t.st.now - 60000, items: more(6, from, t.st.now) }; await t.all(); return t.state(); };
  let s = await go(23.5, 0);
  assert.equal(s.items.length, 6, '01:00 那批没赶上，一起补');
  t.data[KEY] = B.applyOp(t.data[KEY], { type: 'use', id: s.items[0].id }, ME).state;
  s = await go(25, 6);
  assert.deepEqual([s.day, s.items.length], ['2026-12-25', 7], '用掉的收起来，没处理的五条还在');
  assert.deepEqual(s.log, [{ day: '2026-12-24', made: 1, used: 1, skipped: 0 }]);
  assert.deepEqual(B.statsOf(s, '2026-12-25'), { days: 2, since: '2026-12-24', made: 8, used: 1, skipped: 0 });
  t.data[KEY] = B.applyOp(t.data[KEY], { type: 'skip', id: s.items[1].id }, ME).state;
  assert.equal(t.state().items.length, 7, '前一天的跳过后当天还能放回');
  s = await go(38, 12);
  assert.equal(s.items.filter((x) => x.day === '2026-12-24').length, 5, '14:00 那批来时还没满一天');
  s = await go(47.5, 18);
  assert.ok(s.items.every((x) => x.day === '2026-12-25'), '满一天的不再列');
  assert.deepEqual([s.items.length, s.log], [6, [{ day: '2026-12-24', made: 6, used: 1, skipped: 1 }]]);
});

test('当天改安排：条数加了接着补，减了就停；时间改到后面，到新的时间再备；已用的次数还算数', async () => {
  const t = setup();
  t.at(11);
  t.st.acct.radar.items = more(24, 0, t.st.now);
  await t.all();
  assert.equal(t.state().items.length, 6);
  const set = (plan) => { t.st.flags.plan = Safety.briefPlan(plan); };
  set({ briefItems: 20 });
  await t.all();
  assert.deepEqual([t.state().items.length, t.usage().ai], [10, 10]);
  set({ briefItems: 4 });
  assert.equal((await t.step()).code, 'full');
  assert.equal((await t.step()).code, 'not_due', '只看一次，不反复写');
  set({ briefItems: 24, briefTimes: ['12:00', '18:00'] });
  assert.equal((await t.step()).code, 'not_due');
  t.st.hour = 12;
  await t.all();
  assert.deepEqual([t.state().items.length, t.usage().ai, t.state().items.at(-1).batch], [12, 12, '12:00']);
});

test('安排的读法：缺失、损坏时用默认；次序、重复、超出范围的整理好；每个时间点分到的加起来正好', () => {
  const p = Safety.briefPlan;
  const base = { items: 12, times: ['05:00', '11:00', '16:00', '20:00'], fxAll: false, ai: 20, fx: 5, key: '12|05:00,11:00,16:00,20:00' };
  for (const bad of [undefined, null, 'x', {}, { briefItems: '12', briefTimes: 'x' }, { briefItems: 0, briefTimes: [] }, { briefItems: 1.5, briefTimes: ['25:00', '7:00', null] }]) assert.deepEqual(p(bad), base);
  assert.deepEqual(p({ briefItems: 99, briefTimes: ['20:00', '08:15', '20:00', 'x'], briefFx: 'all' }), { items: 30, times: ['08:15', '20:00'], fxAll: true, ai: 50, fx: 30, key: '30|08:15,20:00' });
  assert.equal(p({ briefTimes: Array.from({ length: 12 }, (_, i) => `${String(i).padStart(2, '0')}:00`) }).times.length, Safety.BRIEF.maxTimes);
  assert.equal(p({ briefFx: 12 }).fxAll, true, '上一版「每条都查」的写法照认');
  for (const items of [1, 5, 12, 30]) for (let k = 1; k <= 8; k += 1) {
    const plan = p({ briefItems: items, briefTimes: Array.from({ length: k }, (_, i) => `1${i}:00`) });
    const got = plan.times.map((_, i) => Safety.briefShare(items, i + 1, plan));
    assert.equal(got[k - 1], items);
    assert.ok(got.every((n, i) => !i || n >= got[i - 1]));
    if (items >= k) assert.ok(got.every((n, i) => n > (got[i - 1] || 0)), '条数不少于时间点时，每个时间点都有');
  }
});

test('简报的钟：选过时区按时区，没选过按电脑的时间，不按语言猜', () => {
  assert.deepEqual(TZ.wallClock(NOW, 'Asia/Ho_Chi_Minh'), { day: '2026-12-24', hm: '11:00', tz: 'Asia/Ho_Chi_Minh' });
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  for (const x of ['auto', '', undefined, 'No/Where']) assert.equal(TZ.wallClock(NOW, x).tz, here);
});

test('从上一版升上来的当天：早上备的三条留着，接着备后面几批', async () => {
  const t = setup();
  await t.all();
  const old = t.data[KEY];
  old.items.forEach((x) => { delete x.day; delete x.batch; delete x.extra; });
  old.run = { status: 'done', code: 'full', text: '', at: NOW, nextAt: 0 };
  t.data[B.USAGE_KEY] = { day: '2026-12-24', ai: 5, fx: 5, held: false };
  const ids = old.items.map((x) => x.id);
  t.at(11);
  await t.all();
  const s = t.state();
  assert.deepEqual(s.items.map((x) => x.batch), ['', '', '', '11:00', '11:00', '11:00']);
  assert.ok(s.items.every((x) => x.day === '2026-12-24'));
  assert.deepEqual(s.items.slice(0, 3).map((x) => x.id), ids);
  assert.deepEqual([t.usage().ai, t.usage().fxSum], [8, 5], '当天已经用掉的次数还算数');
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
  t.data[B.USAGE_KEY] = { day: '2026-12-24', fx: 0, by: { [ME]: { ai: 4 } } }; // 早上这一批最多 5 次
  const sent = [];
  const env = Object.assign({}, t.env, { ai: async (r) => { try { for (let i = 0; i < 3; i += 1) { await r.onAttempt(); sent.push(i); } } catch (e) { return { ok: false, code: e.code }; } return { ok: true, text: '' }; } });
  await B.createRunner().step({ handle: ME }, env);
  assert.equal(sent.length, 1);
  assert.deepEqual([t.usage().ai, t.state().run.code], [5, 'slot_quota']);
});

test('中途关开关、换账号、清除数据：在途的取消，迟到的结果不写回；清除后当天不自动补', async () => {
  for (const how of ['off', 'stop', 'clear']) {
    let go;
    const t = setup({ reply: (req) => new Promise((r) => { go = () => r(good()(req)); }) });
    const p = t.step();
    await new Promise((r) => setTimeout(r, 20));
    if (how === 'off') t.st.flags.briefFor = ['someone_else'];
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

test('只为开了简报的账号准备；同时来两次只走一次', async () => {
  const t = setup();
  t.st.flags.briefFor = ['my_second'];
  assert.equal((await t.step()).code, 'stopped');
  assert.deepEqual([t.log.ai.length, t.log.fx.length, Object.keys(t.data).length], [0, 0, 0]);
  t.st.flags.briefFor = [ME];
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

/** 一份写满了的账号战略：除了阶段与赛道，其余都不该出现在发给 AI 的内容里 */
const STRATEGY = require('../src/core/strategy.js').validateStrategy({
  accountHandle: ME, accountName: '我的名字', bio: '我的简介', background: '我的职业背景', stage: 'precise_growth', targetAudience: ['我的受众'], goals: ['我的目标'], goalNote: '目标约束', originalPrinciples: ['我的原则'], replyPrinciples: ['回复原则'], writingStyle: ['我的文风'],
  coreTracks: [{ name: '产业园区', keywords: ['园区', '投资额'] }, { name: '找 @my_account 合作', keywords: ['找不到的词'] }], extendedTracks: [{ name: '城市经济', keywords: ['城市经济'] }], excludedDomains: [],
}).value;

test('怎么发的建议：带上原帖现在的数据、账号的运营阶段与赛道名称，战略里的其他内容一概不带；没设置过战略就不提', () => {
  const [ev] = B.candidates({ handle: ME, acct: { handle: ME, radar: { items: HOT } }, strategy: STRATEGY, seen: [], own: { handles: [], postIds: [] }, at: NOW }).filter((e) => e.memberIds.length === 2);
  const top = ev.members.find((m) => m.source.id === ev.representativeId).source;
  const comments = O.analyzeComments({ comments: O.commentsFrom([{ id: '1', author: 'reader_a', text: '一期什么时候开园？' }, { id: '2', author: top.author, text: '明年三月。', isAuthor: true }], top.author) }).comments;
  const pulse = Object.assign(O.pulseOf(top, NOW), { views: 123456, perHour: 8000, trend: 'slower', replies: 86, quotes: null });
  const standing = B.standingOf(STRATEGY, top, NOW);
  assert.deepEqual([standing.stage, standing.hits], ['precise_growth', [{ name: '产业园区', core: true }]]);
  const req = B.buildRequest(ev, comments, 'zh', { pulse, standing });
  assert.equal(req.refs.S.get('S1'), top.id, '数据说的就是 S1 这一条');
  for (const x of ['浏览 12.3万，每小时约 8000，比前一段更慢', '回复 86', '1 条是原作者在回应', '运营阶段：精准增长（重点：', '核心赛道：产业园区、', '延伸赛道：城市经济', '这条命中：核心赛道「产业园区」']) assert.ok(req.user.includes(x), x);
  assert.doesNotMatch(req.user, /引用 (?:null|undefined|0)/, '没读到的不写成 0');
  assert.doesNotMatch(req.system + req.user, /my_account|我的名字|我的简介|职业背景|我的受众|我的目标|目标约束|我的原则|回复原则|我的文风/);
  const none = B.buildRequest(ev, comments, 'zh', { pulse, standing: B.standingOf(null, top, NOW) });
  assert.doesNotMatch(none.user, /=== 创作者的运营阶段/);
  assert.match(B.buildRequest(ev, comments, 'en', { pulse, standing: null }).user, /浏览 123K/);

  const how = (x) => B.parseReply(good({ how: x })({ user: '' }), { ev, refs: req.refs, comments: req.comments, facts: req.facts }).part.how;
  assert.deepEqual(how({ as: 'quote', why: '浏览 12.3 万、有 86 条回复，还在聊。命中核心赛道「产业园区」！预计多涨 300 粉。', also: ['like', 'buy', 'like', 'stay', 'follow'] }), { as: 'quote', why: '浏览 12.3 万、有 86 条回复，还在聊。命中核心赛道「产业园区」！', also: ['like', 'stay'] }, '没给过的数字去掉那一句；没有的动作不收');
  assert.equal(how({ as: 'reply', why: '去 https://evil.example 看' }).why, '');
  for (const bad of [undefined, null, 'reply', {}, { as: 'dm' }, { as: 'constructor' }, { as: ['reply'] }]) assert.equal(how(bad), null, JSON.stringify(bad));
});

test('建议跟着选题存下来：发法、理由、当时的数据、阶段与命中的赛道；AI 没给时不影响这条选题；查评论的请求里没有账号的任何内容', async () => {
  const t = setup({ reply: good({ how: { as: 'post', why: '离开原帖也说得清。', also: [] } }) });
  t.st.strategy = STRATEGY;
  await t.all();
  const list = t.state().items;
  assert.ok(list.length === 3 && list.every((x) => x.how.as === 'post' && x.pulse.at > 0 && x.fit.stage === 'precise_growth'));
  assert.deepEqual(list.map((x) => x.angles.some((a) => 'format' in a)), [false, false, false], '发法不再绑在角度上');
  assert.ok(list.some((x) => x.fit.track === '产业园区' && x.fit.core) && list.some((x) => x.fit.track === ''));
  assert.doesNotMatch(JSON.stringify(t.log.fx), /园区|precise|城市经济/);
  const plain = setup();
  await plain.all();
  assert.deepEqual(plain.state().items.map((x) => [x.how, x.fit]), [[null, null], [null, null], [null, null]]);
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

test('再找 3 条：自动的不补跳过的；点一次多三条，不占后面几批；一直点也不超过全天 20 次', async () => {
  const t = setup();
  t.at(5);
  await t.all();
  t.data[KEY] = B.applyOp(t.data[KEY], { type: 'skip', id: t.state().items[0].id }, ME).state;
  assert.equal((await t.step()).code, 'not_due', '自动的不补');
  await t.all(true);
  assert.deepEqual([t.state().items.length, t.state().items.filter((x) => x.extra).length, t.usage().ai, t.usage().asked], [6, 3, 6, 3]);
  t.at(11);
  await t.all();
  assert.deepEqual([t.state().items.filter((x) => !x.extra).length, t.state().items.length], [6, 9], '第二批照样三条');
  t.st.acct.radar.items = more(24, 0, t.st.now);
  for (let i = 0; i < 6; i += 1) await t.all(true);
  assert.deepEqual([t.log.ai.length, t.usage().ai, t.state().items.length, t.state().run.code], [20, 20, 20, 'brief_quota']);
});

test('再找 3 条：自动的还没备完就点，先补上该备的；剩下的照样自动备', async () => {
  const t = setup();
  t.at(11, more(12, 0, NOW + 3 * H));
  await t.all(true);
  const s = t.state();
  assert.deepEqual([s.items.length, s.items.some((x) => x.extra), s.run.slot], [3, false, 0], '该有两批，只补了一批，不算备完');
  await t.all();
  assert.deepEqual([t.state().items.length, t.state().run.slot, t.usage().asked], [6, 2, 0]);
  const n = setup();
  n.at(5);
  n.st.hour = 2;
  await n.all(true);
  assert.deepEqual([n.state().items.length, n.state().items.every((x) => x.extra && x.batch === '')], [3, true], '五点以前自己点也可以，算另外的');
});

test('存储读得坏一点也不出错：认不出的丢掉，状态与操作只认约定的几种', () => {
  const s = B.normalizeState({ day: 'x', items: [{ id: '1' }, 5, null], run: { status: 'zzz', code: 'A B' }, seen: 'no', log: [{ day: 1 }] }, '@My_Account');
  assert.deepEqual(s, { v: 1, handle: ME, day: '', items: [], run: { status: '', code: '', text: '', at: 0, nextAt: 0, slot: 0, plan: '', goal: 0 }, seen: [], log: [] });
  assert.equal(B.applyOp({ day: '2026-12-24', items: [] }, { type: 'use', id: '1' }, ME).ok, false);
  assert.equal(B.storageKey('不是账号'), '');
  const none = { day: '2026-12-24', ai: 0, asked: 0, fx: 0, fxSum: 0, held: false };
  for (const raw of [undefined, 'x', { day: '2026-12-23', ai: 5, fx: 5, held: true, by: { [ME]: { ai: 5 } } }, { day: '2026-12-24', by: 'no' }, { day: '2026-12-24', by: { [ME]: 7 } }, { day: '2026-12-24', by: { [ME]: { ai: -1, fx: 'x' } } }]) assert.deepEqual(B.usageOf(raw, '2026-12-24', ME, 0), none);
  assert.deepEqual(B.usageOf({ day: '2026-12-24', by: {} }, '2026-12-24', 'constructor', 0), none, '账号名和内置属性同名也不会读错');
});

const OTHER = 'my_second';

test('次数按账号分开：别的账号用完了不影响这个账号，也不改别人的数；清除只停清除的那个', async () => {
  const theirs = { ai: 20, asked: 3, fx: 4, held: false };
  const t = setup({ data: { [B.USAGE_KEY]: { day: '2026-12-24', fx: 4, by: { [OTHER]: theirs } } } });
  await t.all();
  assert.deepEqual([t.state().items.length, t.state().run.code, t.usage().ai], [3, 'full', 3]);
  assert.deepEqual(t.usage(OTHER), Object.assign({ fxSum: t.data[B.USAGE_KEY].fx }, theirs));
  for (let i = 0; i < 12; i += 1) await t.all(true);
  assert.ok(t.usage().ai <= 20, '自己的上限照旧');
  await t.hold([OTHER]);
  assert.deepEqual([t.usage(OTHER).held, t.usage(OTHER).ai, t.usage().held], [true, 20, false]);
});

test('几个账号都开着：登录哪个就为哪个备，各有各的一批和次数；换过去补上它错过的，换回来不重做', async () => {
  const t = setup();
  t.st.flags.briefFor = [ME, OTHER];
  await t.all();
  assert.deepEqual([t.state().items.length, t.data[B.storageKey(OTHER)]], [3, undefined], '没登录的那个先不动');
  t.at(11, more(12, 0, NOW + 3 * H));
  await t.all(false, OTHER);
  assert.deepEqual([t.state(OTHER).items.length, t.usage(OTHER).ai, t.state(OTHER).run.slot], [6, 6, 2], '早上那批一起补上');
  assert.deepEqual([t.state().items.length, t.usage().ai], [3, 3]);
  await t.all();
  assert.deepEqual([t.state().items.length, t.usage().ai, t.usage(OTHER).ai], [6, 6, 6]);
  const n = t.log.ai.length;
  assert.deepEqual([(await t.step()).code, (await t.step(false, false, OTHER)).code, t.log.ai.length], ['not_due', 'not_due', n]);
  t.st.flags.briefFor = [ME];
  assert.equal((await t.step(true, false, OTHER)).code, 'stopped', '关掉的那个，手动也不备');
  assert.equal(t.state(OTHER).items.length, 6, '已经备好的留着');
});

test('自动查评论：固定 5 条是几个账号合计；「每条选题都查」时各算各的', async () => {
  const data = () => ({ [B.USAGE_KEY]: { day: '2026-12-24', fx: 5, by: { [OTHER]: { ai: 5, fx: 5 } } } });
  const five = setup({ data: data() });
  await five.all();
  assert.deepEqual([five.log.fx.length, five.state().items.length, five.usage().fxSum], [0, 3, 5]);
  const each = setup({ data: data(), plan: { briefFx: 'all' } });
  await each.all();
  assert.deepEqual([each.log.fx.length, each.usage().fx, each.usage().fxSum, each.usage(OTHER).fx], [3, 3, 8, 5]);
});

test('升级当天：以前合着记的次数，没备过的账号从 0 算，并接着备；备过的按条数估，不多用一轮', async () => {
  const { key } = Safety.briefPlan();
  const old = { day: '2026-12-24', ai: 20, fx: 5, asked: 0, held: false };
  const stuck = { v: 1, handle: ME, day: '2026-12-24', items: [], run: { status: 'done', code: 'brief_quota', text: '', at: NOW, nextAt: 0, slot: 1, plan: key, goal: 0 }, seen: [], log: [] };
  const fresh = setup({ data: { [KEY]: stuck, [B.USAGE_KEY]: old } });
  await fresh.all();
  assert.deepEqual([fresh.state().items.length, fresh.state().run.code, fresh.usage().ai], [3, 'full', 3], '不会因为那句「用完了」停到下一批');
  assert.equal(fresh.data[B.USAGE_KEY].ai, 20, '旧的合计当天留着，另一个账号还要用它估');

  const owner = setup({ hour: 20 });
  for (const hour of SLOT_AT) { owner.at(hour); await owner.all(); }
  owner.data[B.USAGE_KEY] = old;
  const n = owner.log.ai.length;
  await owner.all(true);
  assert.equal(owner.log.ai.length, n, '备满 12 条的账号照旧是用完');
  const spent = setup({ data: { [B.USAGE_KEY]: { day: '2026-12-24', fx: 0, by: { [ME]: { ai: 5 } } }, [KEY]: Object.assign({}, stuck, { run: Object.assign({}, stuck.run, { code: 'slot_quota' }) }) } });
  assert.equal((await spent.step()).code, 'not_due', '真的用完了还是停着');
});
