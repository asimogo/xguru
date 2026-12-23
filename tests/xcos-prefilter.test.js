'use strict';
/* 热点「智能初筛」（src/core/prefilter.js）：规则、去重、计分、名额、账号隔离与回退。全部用合成数据与固定时间，不代表真实推荐效果 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PF = require('../src/core/prefilter.js');
const R = require('../src/core/radar.js');
const S = require('../src/core/store.js');
const B = require('../src/core/benchmarks.js');
const C = require('../src/core/copilot.js');
const RG = require('../src/core/reply-guard.js');
const TM = require('../src/core/text-match.js');
const V = require('../src/content/view.js');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const NOW = Date.UTC(2026, 11, 22, 8, 0, 0);
const MIN = 60000;
const HOUR = 3600000;
const CORE = '越南, Vietnam, Việt Nam\n工業園, 工业园, industrial park';
const RELATED = '供應鏈, 供应链, supply chain';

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
/** 互不相似的正文：按序号取不同的字 */
function unlike(i, word) {
  const chars = Array.from({ length: 36 }, (_, k) => String.fromCharCode(0x4e00 + ((i * 977 + k * k * 131 + k * 17) % 9000)));
  return `${word || ''}${chars.join('')}`;
}
const vn = (o) => tweet(Object.assign({ text: '越南北宁省新工业园启动招商，欢迎电子制造企业考察', views: 200, likes: 4, retweets: 1, replies: 1, bookmarks: 1, createdAt: NOW - 5 * MIN }, o));

function account(handle, prefs) {
  const a = S.emptyAccount(handle || 'GuanZhu');
  PF.savePrefs(a, Object.assign({ enabled: true, core: CORE, related: RELATED }, prefs));
  return a;
}
const feed = (a, list, now) => S.mergeRadarData(a, list, now || NOW);
const ids = (cards) => cards.map((c) => c.id);
const shown = (view) => view.home.concat(view.more, view.low);
const freeze = (o) => { for (const v of Object.values(o)) if (v && typeof v === 'object') freeze(v); return Object.freeze(o); };
const HISTORY = [
  { id: '1', kind: 'post', impV: 900, text: 'Claude 编程 实测 Claude 编程 工作流' },
  { id: '2', kind: 'post', impV: 800, text: 'Claude 编程 自动化 工作流 复盘' },
];

/* ---------- 关闭时与原来一致 ---------- */

test('关闭：候选、次序、原分数与改动前的版本相同；旧账号与损坏的设置都能打开', () => {
  const posts = [{ id: '1', kind: 'post', text: '越南工业园投资与供应链观察', impV: 100 }, { id: '2', kind: 'post', text: 'Claude workflow 实测记录', impV: 50 }];
  const list = Array.from({ length: 120 }, (_, k) => {
    const i = k + 1;
    return { id: String(9000 + i), authorHandle: `u${i % 17}`, authorName: 'U', text: i % 3 ? `普通热帖 ${i} 谈谈今天的天气` : `越南工业园新动向 ${i}`, views: 200 + ((i * 7919) % 90000), likes: (i * 37) % 900, retweets: (i * 13) % 300, replies: (i * 7) % 90, bookmarks: (i * 19) % 240, createdAt: NOW - ((i * 2137) % 1500) * MIN, isReply: i % 23 === 0, isRetweet: i % 29 === 0, url: `https://x.com/u/status/${9000 + i}` };
  });
  const a = Object.assign(S.emptyAccount('me'), { posts });
  delete a.radarPrefilter; // 旧版本存下的账号没有这个字段
  feed(a, list);
  // 2fce96a1 由改动前的 radar.js 对同一批输入算出
  assert.equal(TM.hashText(a.radar.items.map((t) => [t.id, t.score, t.velocity.toFixed(6), t.matchScore, t.isHighMatch].join(':')).join('|')), '2fce96a1');
  assert.deepEqual(Object.keys(a.radar).sort(), ['items', 'lastAutoSyncAt', 'updatedAt']);
  assert.equal(PF.buildView(a, NOW), null);
  for (const bad of [null, 'x', [], 7, { enabled: 'yes', core: 3, related: null }]) {
    a.radarPrefilter = bad;
    assert.deepEqual(PF.readPrefs(a), { enabled: false, core: '', related: '', feed: false, fold: false, engage: true });
    assert.equal(PF.engageOn(a), false, '没有打开智能初筛时「参与筛选」不生效');
    assert.doesNotThrow(() => feed(a, list));
  }
});

/* ---------- 最重要的案例 ---------- */

test('5 分钟、200 曝光的越南工业园帖进首屏；无关的、超过 2 小时的低曝光帖不放宽', () => {
  const a = account();
  const hot = Array.from({ length: 60 }, (_, i) => tweet({ text: unlike(i), views: 400000 + i * 1000, likes: 9000, retweets: 3000, bookmarks: 2000, createdAt: NOW - 2 * HOUR }));
  const target = vn();
  const other = vn({ text: '今天天气不错，出门走走' });
  const late = vn({ text: '越南平阳省工业园扩建二期', createdAt: NOW - 2 * HOUR - MIN });
  const zero = vn({ text: '越南同奈工业园刚签约', views: 0 });
  feed(a, hot.concat(target, other, late, zero));
  assert.equal(a.radar.items.length, 40);
  assert.ok(!ids(a.radar.items).includes(target.id), '原榜收不进来');
  const view = PF.buildView(a, NOW);
  assert.ok(ids(view.home).includes(target.id));
  for (const t of [other, late, zero]) assert.ok(!ids(view.ranked).includes(t.id));
  const card = view.home.find((c) => c.id === target.id);
  assert.deepEqual(card.reasons, [{ kind: 'topic', names: ['越南', '工業園'] }, { kind: 'fresh', minutes: 5 }]);
  // 过了 2 小时还没到 500 曝光：不再采集也会从名单里消失
  assert.ok(ids(PF.buildView(a, NOW + 115 * MIN).ranked).includes(target.id));
  assert.ok(!ids(PF.buildView(a, NOW + 116 * MIN).ranked).includes(target.id));
  // 没填手动词时，符合原有高匹配条件的同样放宽
  const h = Object.assign(account('hist', { core: '', related: '' }), { posts: HISTORY });
  const match = vn({ text: 'Claude 编程 工作流更新' });
  feed(h, [match, vn({ text: '今天天气不错' })]);
  assert.deepEqual(ids(PF.buildView(h, NOW).ranked), [match.id]);
});

/* ---------- 规则 ---------- */

test('排除：本人、转推、回复、无效 ID、没有文字、超过 24 小时、黑名单；保留引用帖，旧候选会重新检查', () => {
  const a = account('Me');
  const text = '越南工业园招商进展';
  const quote = tweet({ text: `${text}，我的看法是配套还不够`, quotedStatusId: '77' });
  const old = tweet({ text: `${text}，快到期的`, createdAt: NOW - 23 * HOUR });
  const spammer = tweet({ text: `${text}，之后被屏蔽的`, authorHandle: 'Bad_One' });
  feed(a, [quote, old, spammer,
    tweet({ text, authorHandle: 'ME' }), tweet({ text, isRetweet: true }), tweet({ text, isReply: true }), tweet({ text, id: 'abc' }),
    tweet({ text: '🔥🔥 !!' }), tweet({ text, createdAt: NOW - 24 * HOUR - 1 }), tweet({ text, createdAt: NOW + 40 * HOUR }), tweet({ text, createdAt: NaN }), null]);
  assert.deepEqual(ids(PF.buildView(a, NOW).ranked).sort(), [quote.id, old.id, spammer.id].sort());
  RG.addToBlacklist(a, { handle: 'bad_one' }, NOW);
  assert.deepEqual(ids(PF.buildView(a, NOW + 2 * HOUR).ranked), [quote.id]);
  assert.deepEqual(PF.buildView(a, NOW, { blocked: ['@' + quote.authorHandle.toUpperCase()] }).ranked.map((c) => c.id), [old.id], '账号战略里的黑名单同样沿用');
});

test('引流模板扣 20 分且只扣一次；讨论营销现象、短正文、带链接的不算', () => {
  for (const s of ['互粉互讚，有粉必回，評論區留下帳號', '关注+转发+评论，抽 3 位送会员', 'Giveaway! Follow & RT to win', '互粉秒回，关注转发抽奖']) assert.equal(PF.isBait(s), true, s);
  for (const s of ['互粉', '抽奖', '早', '为什么互粉帖的评论区总有人留言？我看了 100 条', '抽奖活动的套路：关注、转发、评论，最后没人开奖', 'Giveaway scams: why you should never follow and retweet', '今年抽奖节目很好看', '看这里 https://a.com']) assert.equal(PF.isBait(s), false, s);
  const ctx = PF.contextOf(account(), NOW);
  const plain = PF.evaluate(tweet({ text: '越南工业园，关注转发' }), ctx);
  const bait = PF.evaluate(tweet({ text: '越南工业园，互粉秒回，关注转发抽奖' }), ctx);
  assert.deepEqual([plain.penalty, bait.penalty], [0, 20]);
  assert.ok(Math.abs(plain.score - bait.score - 20) < 1e-9);
});

/* ---------- 兴趣 ---------- */

test('兴趣：每行一组，简繁英文别名只计一次；分数按规定计算；用户输入只当普通文字', () => {
  const rel = (prefs, t) => PF.evaluate(tweet(t), PF.contextOf(account('x', prefs), NOW)).rel;
  assert.deepEqual(PF.parseTopics({ core: '越南， Vietnam ,Việt Nam\n\n , \n工業園,工业园', related: '工业园, park\n供應鏈' }).map((t) => [t.name, t.group, t.words.length]), [['越南', 'core', 3], ['工業園', 'core', 4], ['供應鏈', 'related', 1]]);
  assert.equal(rel({}, { text: '越南 Vietnam VIETNAM Việt Nam 越南' }).manual, 80);
  assert.equal(rel({}, { text: 'Ｖｉｅｔｎａｍ　update' }).manual, 80, '全角');
  assert.equal(rel({}, { text: '越南工業園' }).manual, 100);
  assert.equal(rel({}, { text: '供应链重组' }).manual, 45);
  assert.equal(rel({}, { text: '普通内容' }).manual, 0);
  assert.equal(rel({}, { text: 'New factory zone', translatedText: '越南的新工厂' }).manual, 80, '译文也算');
  assert.equal(rel({}, { text: '越', translatedText: '南' }).manual, 0, '原文与译文不拼在一起匹配');
  assert.equal(rel({ core: 'AI', related: '' }, { text: 'I said it again' }).manual, 0, '英文按词界');
  assert.equal(rel({ core: 'AI', related: '' }, { text: '用AI写代码' }).manual, 80);
  assert.equal(rel({ core: '.*\n(a+)+$\nC++', related: '' }, { text: '学 C++ 的第一天' }).manual, 80);
});

test('兴趣与历史：都有时七三开；历史不能否决新兴趣；都没有时不计相关性', () => {
  const old = Object.assign(account(), { posts: HISTORY });
  const ctx = PF.contextOf(old, NOW);
  const fresh = PF.evaluate(tweet({ text: '越南工业园招商' }), ctx);
  assert.deepEqual([fresh.group, fresh.rel.manual, fresh.rel.past, fresh.parts.relevance], ['core', 100, 0, 70]);
  const past = PF.evaluate(tweet({ text: 'Claude 编程 工作流' }), ctx);
  assert.equal(past.group, 'related', '设了手动词，历史高匹配最多算相关');
  assert.ok(Math.abs(past.parts.relevance - 0.3 * past.rel.past) < 1e-9);
  assert.equal(past.rel.history.isHighMatch, R.matchRelevance(past.tweet, R.extractCreatorProfile(HISTORY)).isHighMatch);

  const only = PF.contextOf(Object.assign(account('b', { core: '', related: '' }), { posts: HISTORY }), NOW);
  const m = PF.evaluate(tweet({ text: 'Claude 编程 工作流' }), only);
  assert.deepEqual([m.group, m.rel.manual, m.parts.relevance], ['core', null, m.rel.history.matchScore]);

  const none = account('c', { core: '', related: '' });
  const n = PF.evaluate(tweet({}), PF.contextOf(none, NOW));
  assert.equal(n.parts.relevance, null);
  feed(none, Array.from({ length: 30 }, (_, i) => tweet({ text: unlike(i), views: 20000 + i * 900 })));
  const view = PF.buildView(none, NOW);
  assert.equal(view.hasInterest, false);
  assert.equal(view.home.length, 15);
  assert.equal(view.home.filter((c) => c.slot === 'explore').length, 1);
});

/* ---------- 去重 ---------- */

const LONG = '越南北宁省新工业园今天启动招商，首期投资2亿美元，规划面积300公顷，重点引进电子与供应链配套企业，预计明年三季度交付首批标准厂房。';
const kind = (x, y) => PF.relate(PF.docOf(typeof x === 'string' ? { text: x } : x), PF.docOf(typeof y === 'string' ? { text: y } : y));

test('同 ID 只更新指标；十条同稿折叠成一张、可查看来源，原稿不因被搬运而扣分', () => {
  const a = account();
  const first = vn({ text: LONG, createdAt: NOW - 50 * MIN });
  const copies = Array.from({ length: 9 }, (_, i) => vn({ text: i % 2 ? LONG.replace(/，/g, ', ') : `🚨${LONG}`, createdAt: NOW - (40 - i) * MIN }));
  feed(a, [first].concat(copies));
  feed(a, [Object.assign({}, first, { views: 420, likes: 30, retweets: 15, bookmarks: 10 }), Object.assign({}, first, { views: 300 })], NOW + MIN);
  const view = PF.buildView(a, NOW + MIN);
  assert.equal(view.ranked.length, 1);
  const [card] = view.home;
  assert.equal(card.id, first.id);
  assert.deepEqual([card.views, card.likes, card.similar.length, card.parts.novelty], [420, 30, 9, 100]);
  assert.deepEqual(new Set([card.id].concat(card.similar.map((s) => s.id))).size, 10);
  assert.ok(card.similar.every((s) => s.url));
  assert.equal(view.stats.folded, 9);
});

test('有实质差异的分开保留：短句变化、金额、否认、地名、补充说明、引用来源、外链', () => {
  assert.equal(kind(LONG, LONG.replace('越南', '越 南')), 'same');
  assert.equal(kind('越南工业园招商', '越南工業園 招商！'), 'same', '短文规范化后相同');
  assert.equal(kind('越南工业园招商', '越南工业园停止招商'), '');
  assert.equal(kind('BTC 📈', 'BTC 📉'), '');
  const zoned = LONG.replace('北宁省', '平阳省');
  for (const other of [LONG.replace('2亿', '3亿'), LONG.replace('美元', '人民币'), LONG.replace('今天启动', '否认启动'), LONG.replace('越南', '泰国'), zoned, `网传不实：${LONG}`, `${LONG}增长5%`, `${LONG}另据当地税务部门消息，入园企业可以享受四免九减半的优惠政策。`]) {
    assert.notEqual(kind(LONG, other), 'same', other);
  }
  const en = 'Vietnam approves a new industrial park in Bac Ninh province targeting electronics and supply chain companies from across Asia';
  assert.equal(kind(en, `🚨 ${en.toUpperCase()}!!!`), 'same');
  for (const other of [en.replace('approves', 'does not approve'), `unconfirmed ${en}`.replace('unconfirmed', 'reportedly'), `un${en}`]) assert.notEqual(kind(en, other), 'same', other);
  const link = (l, q) => ({ text: LONG, links: l ? [l] : [], quotedStatusId: q || '' });
  assert.equal(kind(link('https://a.com/n?id=1&utm_source=x'), link('https://www.a.com/n/?fbclid=2&id=1')), 'same');
  assert.equal(kind(link('https://a.com/n?id=1'), link('https://a.com/n?id=2')), '');
  assert.equal(kind(link(''), link('https://a.com/n')), '');
  assert.equal(kind(link('', '11'), link('', '12')), '');
  assert.equal(kind(link('https://x.com/i/article/1'), link('https://t.co/abc')), 'same', 'X 自己的链接不算外链');
  // 译文相同、原文不同：不合并
  assert.equal(kind({ text: unlike(1), translatedText: LONG }, { text: unlike(2), translatedText: LONG }), '');
});

test('汉明距离的界线：3 可折叠，4 与 6 只标记，7 各自独立；指纹是 16 位十六进制', () => {
  const doc = PF.docOf({ text: LONG });
  assert.match(doc.hash, /^[0-9a-f]{16}$/);
  assert.equal(PF.docOf({ text: LONG }).hash, doc.hash);
  const flip = (n) => {
    const bits = [...BigInt(`0x${doc.hash}`).toString(2).padStart(64, '0')];
    for (let i = 0; i < n; i++) bits[i * 9] = bits[i * 9] === '1' ? '0' : '1';
    return BigInt(`0b${bits.join('')}`).toString(16).padStart(16, '0');
  };
  // 正文只多了「快讯」两个字，指纹换成指定的距离
  const at = (n) => ({ text: `快讯${doc.text}`, source: doc.source, hash: flip(n) });
  for (const n of [0, 3, 4, 6, 7]) assert.equal(PF.hamming(doc.hash, flip(n)), n);
  assert.deepEqual([3, 4, 6, 7].map((n) => PF.relate(doc, at(n))), ['same', 'similar', 'similar', '']);
  assert.equal(PF.relate(doc, Object.assign(at(3), { text: doc.text.replace('2亿', '3亿') })), '', '指纹相近但数字不同');
});

test('相似但不折叠的：后发的那条新颖度 50 并标出相似；不沿着相似关系传递', () => {
  const ctx = PF.contextOf(account(), NOW);
  const early = tweet({ text: LONG, createdAt: NOW - 90 * MIN });
  const late = tweet({ text: `${LONG} via @xinhua`, createdAt: NOW - 80 * MIN, views: 9000 });
  assert.equal(kind(early, late), 'similar');
  const reps = PF.dedupe([late, early].map((t) => PF.evaluate(t, ctx)));
  const of = (t) => reps.find((e) => e.id === t.id);
  assert.deepEqual([of(early).parts.novelty, of(early).near || '', of(late).parts.novelty, of(late).near], [100, '', 50, early.id]);
  // 乙包含甲、丙包含乙，但丙比代表（甲）多出太多：只和代表比，丙自己成一条
  const body = LONG + Array.from({ length: 12 }, (_, i) => unlike(3 + i)).join(''); // 够长，加几个字指纹仍然相近
  const chain = [body, `${body}附图供参考说明`, `${body}附图供参考说明另见后续报道全文`].map((text, i) => tweet({ text, createdAt: NOW - 90 * MIN, views: 9000 - i * 1000 }));
  assert.deepEqual([kind(chain[0], chain[1]), kind(chain[1], chain[2])], ['same', 'same']);
  const out = PF.dedupe(chain.map((t) => PF.evaluate(t, ctx)));
  assert.deepEqual(out.map((e) => [e.id, e.similar.map((x) => x.id)]).sort(), [[chain[0].id, [chain[1].id]], [chain[2].id, []]]);
  assert.equal(PF.dedupe([PF.evaluate(early, ctx)])[0].parts.novelty, null, '没有可比的内容时不计新颖度');
});

/* ---------- 计分 ---------- */

test('计分可由输入重算；缺失的计数与分母为 0 的比例不参与，真零照算', () => {
  const a = account();
  const star = tweet({ authorHandle: 'star', text: '越南工业园', views: 5000, likes: 100, retweets: 25, replies: 25, bookmarks: 15, createdAt: NOW - 6 * HOUR });
  B.addBenchmark(a, { handle: 'STAR' }, NOW);
  const e = PF.evaluate(star, PF.contextOf(a, NOW));
  const velocity = 5000 / 6;
  const want = { relevance: 100, velocity: (100 * Math.log1p(velocity)) / Math.log1p(50000), recency: 50, quality: ((0.03 / 0.1) * 25 + (0.25 / 0.5) * 20 + (0.15 / 0.3) * 15) / 60 * 100, author: 100 };
  for (const [k, v] of Object.entries(want)) assert.ok(Math.abs(e.parts[k] - v) < 1e-9, k);
  assert.ok(Math.abs(e.score - (35 * want.relevance + 20 * want.velocity + 15 * want.recency + 15 * want.quality + 10 * 100) / 95) < 1e-9);
  assert.equal(PF.evaluate(tweet({ text: '越南' }), PF.contextOf(a, NOW)).parts.author, 50);
  assert.equal(PF.evaluate(tweet({ text: '越南' }), PF.contextOf(account(), NOW)).parts.author, null);

  const q = (o) => PF.evaluate(tweet(Object.assign({ text: '越南' }, o)), PF.contextOf(a, NOW)).parts.quality;
  const none = { likes: 0, retweets: 0, replies: 0, bookmarks: 0 };
  assert.equal(q(none), 0, '真零：互动率是 0，另外两项没有分母');
  assert.equal(q(Object.assign({ missingMetrics: ['likes', 'retweets', 'replies', 'bookmarks'] }, none)), null, '都不知道：不计这一项');
  assert.equal(q({ views: 1000, likes: 100, retweets: 0, replies: 0, bookmarks: 0, missingMetrics: ['bookmarks'] }), (25 / 45) * 100);
  const future = PF.evaluate(tweet({ text: '越南', createdAt: NOW + HOUR }), PF.contextOf(a, NOW));
  assert.deepEqual([future.parts.velocity, future.parts.recency, future.fresh], [null, null, false]);
  assert.equal(PF.evaluate(tweet({ text: '越南', createdAt: NOW + 2 * MIN }), PF.contextOf(a, NOW)).parts.recency, 100);
  assert.equal(PF.totalOf({ relevance: null, velocity: NaN, recency: Infinity }, 20), null);
  assert.equal(PF.totalOf({ relevance: 10 }, 20), 0);
  assert.deepEqual([85, 84.9, 70, 55, 40, 39.9, 0].map(PF.tierOf), ['S', 'A', 'A', 'B', 'C', 'D', 'D']);
  assert.equal(PF.tierOf(null), '');
  assert.equal(Object.values(PF.CONFIG.weights).reduce((x, y) => x + y), 100);
});

test('提取：外链（含长文里的）与接口没给的计数另外记下，原来的数字口径不变', () => {
  const raw = (legacy, note) => ({ rest_id: '5', legacy: Object.assign({ id_str: '5', full_text: '看 https://t.co/a', created_at: 'Tue Dec 22 07:00:00 +0000 2026', favorite_count: 0, retweet_count: 2, reply_count: 1, bookmark_count: 3 }, legacy), views: { count: '900' }, core: { user_results: { result: { legacy: { screen_name: 'who', name: 'W' } } } }, note_tweet: note });
  const t = R.extractTweetResult(raw({ entities: { urls: [{ url: 'https://t.co/a', expanded_url: 'https://a.com/1' }] } }, { note_tweet_results: { result: { text: '长文 https://t.co/b', entity_set: { urls: [{ expanded_url: 'https://b.com/2' }] } } } }));
  assert.deepEqual([t.links, t.missingMetrics, t.likes], [['https://a.com/1', 'https://b.com/2'], null, 0]);
  const m = R.extractTweetResult(raw({ favorite_count: undefined, bookmark_count: null }));
  assert.deepEqual([m.missingMetrics, m.likes, m.bookmarks, m.links], [['likes', 'bookmarks'], 0, 0, []]);
});

/* ---------- 名额 ---------- */

function fullPool(a) {
  const make = (n, base, word, o) => Array.from({ length: n }, (_, i) => tweet(Object.assign({ text: unlike(base + i, word), views: 60000 + i * 500, likes: 3000, retweets: 900, bookmarks: 700, createdAt: NOW - (30 + i) * MIN }, o)));
  const list = make(60, 0, '越南').concat(make(40, 100, '供应链'), make(60, 200, '', { views: 900000 }));
  feed(a, list);
  return list;
}

test('候选充足：40 条为 24 / 8 / 6 / 2，首屏 15 条为 9 / 3 / 2 / 1，没有重复，重绘不变', () => {
  const a = account();
  fullPool(a);
  const view = PF.buildView(a, NOW);
  const count = (cards) => ['core', 'related', 'hot', 'explore'].map((s) => cards.filter((c) => c.slot === s).length);
  assert.deepEqual(count(view.home), [9, 3, 2, 1]);
  assert.deepEqual(count(shown(view)), [24, 8, 6, 2]);
  assert.equal(new Set(ids(shown(view))).size, 40);
  assert.ok(view.stats.compared <= 120);
  for (const part of [view.home, view.more, view.low]) assert.deepEqual(part.map((c) => c.prefilterScore), part.map((c) => c.prefilterScore).sort((x, y) => y - x));
  // 同一天里再画一次、存盘重启后都一样；换一天、换一个账号，探索位可以不同
  assert.deepEqual(PF.buildView(a, NOW), view);
  assert.deepEqual(PF.buildView(JSON.parse(JSON.stringify(a)), NOW), view);
  const explore = (v) => ids(shown(v)).filter((id) => shown(v).find((c) => c.id === id).slot === 'explore').sort().join();
  const others = Array.from({ length: 5 }, (_, i) => explore(PF.buildView(Object.assign({}, a, { handle: `other${i}` }), NOW)));
  assert.ok(others.some((x) => x !== explore(view)));
});

test('候选不足时按初筛分补位，不凑数；低分折叠可查看，探索位的低分留在外面', () => {
  const a = account();
  const dull = (i) => tweet({ text: unlike(i), views: 600, likes: 0, retweets: 0, replies: 0, bookmarks: 0, createdAt: NOW - 20 * HOUR });
  feed(a, Array.from({ length: 12 }, (_, i) => vn({ text: unlike(400 + i, '越南') })).concat(Array.from({ length: 6 }, (_, i) => dull(500 + i))));
  const view = PF.buildView(a, NOW);
  assert.equal(view.home.filter((c) => c.group === 'core').length, 12);
  assert.deepEqual(view.home.filter((c) => c.tier === 'D').map((c) => c.slot), ['explore']);
  assert.equal(shown(view).length, 18);
  assert.ok(view.low.length > 0 && view.low.every((c) => c.tier === 'D' && c.slot !== 'explore'));
  const fast = PF.filterView(view, (t) => t.velocity >= 2000);
  assert.deepEqual(new Set(ids(fast.home.concat(fast.more, fast.low))), new Set(ids(view.ranked.filter((t) => t.velocity >= 2000))));
  assert.deepEqual(PF.buildView(account('empty'), NOW).home, []);
});

/* ---------- 账号、回退与原有功能 ---------- */

test('两个账号互不影响；改兴趣立即重排；关闭再打开都不用重新采集', () => {
  const vnAcct = account('GuanZhu');
  const aiAcct = account('ASIMO', { core: 'AI coding, Claude Code', related: 'SaaS' });
  const list = [vn(), vn({ text: 'Claude Code now ships background agents for AI coding' })].concat(Array.from({ length: 45 }, (_, i) => tweet({ text: unlike(i), views: 90000 })));
  feed(vnAcct, list);
  feed(aiAcct, list);
  const top = (a) => PF.buildView(a, NOW).home.filter((c) => c.group === 'core').map((c) => c.id);
  assert.deepEqual([top(vnAcct), top(aiAcct)], [[list[0].id], [list[1].id]]);
  const cold = JSON.parse(JSON.stringify(vnAcct));
  assert.deepEqual(top(cold), [list[0].id], '重启后');

  const word = list[5].text.slice(3, 6);
  PF.savePrefs(vnAcct, { core: word });
  assert.deepEqual(top(vnAcct), [list[5].id]);
  assert.equal(PF.readPrefs(vnAcct).related, RELATED);

  const before = JSON.stringify(vnAcct.radar.items);
  PF.savePrefs(vnAcct, { enabled: false });
  assert.equal(PF.buildView(vnAcct, NOW), null);
  assert.equal(JSON.stringify(vnAcct.radar.items), before);
  PF.savePrefs(vnAcct, { enabled: true, core: CORE });
  assert.deepEqual(top(vnAcct), [list[0].id]);
  PF.savePrefs(vnAcct, { enabled: false });
  const missed = vn({ text: '越南新的低曝光帖' });
  feed(vnAcct, [missed], NOW + MIN);
  assert.ok(!R.radarTweets(vnAcct).some((t) => t.id === missed.id), '关闭后不再收低曝光的');
  feed(vnAcct, [], NOW + 25 * HOUR);
  assert.equal(vnAcct.radar.extra, undefined, '关闭后留下的候选过期即清除');
});

test('原有功能不受影响：收到的推文不改动，对标与候选照旧，自动提示只看原榜，新候选能按 ID 找到', () => {
  const on = account('me');
  const off = account('me', { enabled: false });
  const list = Array.from({ length: 45 }, (_, i) => tweet({ text: unlike(i), views: 90000, authorHandle: `u${i % 9}` })).concat(vn({ authorHandle: 'u3' }));
  const target = list[45];
  for (const a of [on, off]) {
    B.addBenchmark(a, { handle: 'u3' }, NOW);
    feed(a, freeze(list.map((t) => Object.assign({}, t))));
  }
  assert.deepEqual(on.radar.items, off.radar.items);
  assert.deepEqual(on.benchmarks, off.benchmarks);
  assert.ok(B.findBenchmark(on, 'u3').posts.some((p) => p.id === target.id));
  assert.ok(on.radar.extra.some((t) => t.id === target.id));

  const peek = (a) => C.shouldAutoPeek({ acct: a, radar: a.radar, settings: { copilotAutoPeek: true }, now: NOW });
  assert.equal(peek(on).id, peek(off).id);
  const only = account('solo');
  feed(only, [vn()]);
  assert.equal(only.radar.items.length, 0);
  assert.equal(peek(only), null, '低曝光的新候选不会触发自动提示');
  const hit = R.radarTweets(only).find((t) => t.id === only.radar.extra[0].id);
  assert.ok(hit.text && hit.url && Number.isFinite(hit.velocity) && hit.isHighMatch === false);
});

test('另存的候选有上限：长文截短后仍按全文判断是否同稿；采集与重算都不超过名额', () => {
  const a = account();
  const body = `越南工业园 ${unlike(1).repeat(120)}`;
  assert.ok(body.length > PF.CONFIG.maxText);
  feed(a, [vn({ text: body }), vn({ text: body }), vn({ text: `${body}结尾不同` })]);
  assert.ok(a.radar.extra.every((t) => t.text.length === PF.CONFIG.maxText));
  assert.deepEqual(PF.buildView(a, NOW).ranked.map((c) => c.similar.length).sort(), [0, 1]);
  assert.equal(PF.relate(PF.docOf(a.radar.extra[0]), PF.docOf({ text: body })) === 'same' || PF.relate(PF.docOf(a.radar.extra[2]), PF.docOf({ text: body })) === 'same', true);
});

test('1000 条合成数据：参与比较不超过 120、入选不超过 40，另存不超过 120 条', () => {
  const a = account();
  const list = Array.from({ length: 1000 }, (_, i) => tweet({ text: unlike(i % 700, i % 5 ? '' : '越南'), views: 100 + ((i * 7919) % 200000), createdAt: NOW - ((i * 37) % 1400) * MIN }));
  const t0 = performance.now();
  feed(a, list);
  const t1 = performance.now();
  const view = PF.buildView(a, NOW);
  const t2 = performance.now();
  assert.ok(a.radar.items.length <= 40 && a.radar.extra.length <= 120);
  assert.ok(view.stats.compared <= 120 && view.stats.selected <= 40 && view.home.length === 15);
  assert.ok(t1 - t0 < 3000 && t2 - t1 < 1000, `采集 ${t1 - t0}ms，显示 ${t2 - t1}ms`);
});

/* ---------- 界面与接线 ---------- */

test('界面：关闭时只多一个开关；打开后有分数、理由、相似帖与折叠；内容转义；中英文', () => {
  const settings = (o) => Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh', panelTab: 'radar' }, o);
  const html = (a, ui, o) => V.render(V.buildModel(a, settings(o), NOW), ui || {});
  const list = [vn({ text: LONG, authorHandle: 'star' }), vn({ text: LONG, authorName: '<img src=x>' }), vn({ text: LONG })]
    .concat(Array.from({ length: 22 }, (_, i) => tweet({ text: unlike(i, '供应链'), views: 90000, createdAt: NOW - HOUR })), Array.from({ length: 5 }, (_, i) => tweet({ text: unlike(60 + i), views: 600, likes: 0, retweets: 0, replies: 0, bookmarks: 0, createdAt: NOW - 20 * HOUR })));
  const off = account('me', { enabled: false });
  feed(off, list);
  const plain = html(off);
  assert.match(plain, /role="switch" aria-checked="false" data-act="radar-smart"/);
  assert.ok(!/rp-notes|rp-fold|radar-smart-edit/.test(plain));
  assert.equal((plain.match(/class="cp-row[ "]/g) || []).length, 15);

  const on = account('me', { core: `${CORE}\n<b>x</b>` });
  feed(on, list);
  const page = html(on);
  assert.match(page, /aria-checked="true" data-act="radar-smart"/);
  assert.match(page, /初筛 \d+ · [SABC]<\/span>/);
  assert.match(page, /热度 \d+/);
  assert.match(page, /命中越南、工業園、供應鏈/);
  assert.match(page, /发布 5 分钟/);
  assert.match(page, /不是成为爆款的概率/);
  assert.match(page, /另有 2 条相似帖/);
  assert.match(page, /data-v="more" aria-expanded="false">查看其余 \d+ 条候选/);
  assert.match(page, /data-v="low" aria-expanded="false">\d+ 条低分候选/);
  assert.ok(!page.includes('rp-sim'));
  const view = PF.buildView(on, NOW);
  const open = html(on, { radarSmart: { more: true, low: true, similar: view.home[0].id, edit: true, draft: {} } });
  assert.equal((open.match(/class="cp-row[ "]/g) || []).length, view.stats.selected);
  assert.equal((open.match(/<li><a href="https:\/\/x\.com\//g) || []).length, 2);
  assert.match(open, /data-rp-form="me"[\s\S]*data-rp="core"[^>]*>越南, Vietnam[\s\S]*&lt;b&gt;x&lt;\/b&gt;/);
  assert.ok(!open.includes('<b>x</b>') && !open.includes('<img src=x>'));
  assert.ok(html(on, {}, { radarFilter: 'fast' }).includes('初筛'));

  const en = html(on, {}, { lang: 'en' });
  assert.match(en, /Smart filter[\s\S]*Interests[\s\S]*Matches 越南[\s\S]*Posted 5m ago/);
  assert.match(html(account('new', { core: '', related: '' })), /还没有兴趣可参考/);
  assert.equal(V.buildModel(on, settings({ panelTab: 'me' }), NOW).radar.smart, null, '不在「热点」时不计算');
  V.setLang('zh');
});

test('接线：加载顺序、检查脚本、按账号写入；模块里没有请求、AI、定时器与随机数', () => {
  const js = JSON.parse(read('manifest.json')).content_scripts.flatMap((c) => c.js || []);
  const at = (f) => js.indexOf(`src/${f}`);
  for (const dep of ['core/radar.js', 'core/text-match.js', 'core/reply-guard.js']) assert.ok(at(dep) >= 0 && at(dep) < at('core/prefilter.js'), dep);
  for (const user of ['core/store.js', 'content/view.js', 'content/main.js']) assert.ok(at(user) > at('core/prefilter.js'), user);
  assert.match(read('package.json'), /node --check src\/core\/prefilter\.js/);
  assert.doesNotMatch(read('src', 'core', 'prefilter.js'), /fetch\(|XMLHttpRequest|sendMessage|postMessage|setTimeout|setInterval|Math\.random|Date\.now|chrome\./);

  const main = read('src', 'content', 'main.js');
  assert.match(main, /const updated = await S\.update\(h, fn\);\n\s+if \(h === handle\) acct = updated;/);
  const ingest = main.slice(main.indexOf('async function ingestTimeline('), main.indexOf('function finishRadarSync('));
  assert.ok(ingest.indexOf('await followPageAccount()') > 0 && ingest.indexOf('await followPageAccount()') < ingest.indexOf('updateAccount(handle'));
  const branch = main.slice(main.indexOf("act === 'radar-smart'"), main.indexOf("act === 'bm-track'"));
  assert.match(branch, /rpForm\.toLowerCase\(\) === handle\.toLowerCase\(\)/);
  assert.doesNotMatch(branch, /openCopilot|triggerRadarSync|AB\.|C\./, '打开、重排、展开都不调用模型，也不重新采集');
  assert.match(main, /shouldAutoPeek\(\{ acct, radar: acct\.radar,/);
});
