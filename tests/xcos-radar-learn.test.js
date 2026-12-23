'use strict';
/* 热点「智能初筛」的学习排序（src/core/radar-learn.js）。全部用合成数据与固定时间，不代表真实推荐效果 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const LN = require('../src/core/radar-learn.js');
const PF = require('../src/core/prefilter.js');
const S = require('../src/core/store.js');
const C = require('../src/core/copilot.js');
const I = require('../src/core/xcos-sync-items.js');
const V = require('../src/content/view.js');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const NOW = Date.UTC(2026, 11, 22, 8, 0, 0);
const MIN = 60000;
const HOUR = 3600000;

let nextId = 5000;
function tweet(text, o) {
  const id = String(nextId++);
  return Object.assign({
    id, authorHandle: `author${id}`, authorName: `作者${id}`, text, translatedText: '', media: 'none',
    views: 8000, likes: 100, retweets: 20, replies: 10, bookmarks: 20, createdAt: NOW - 3 * HOUR,
    isReply: false, isRetweet: false, quotedStatusId: '', links: [], missingMetrics: null, url: `https://x.com/author${id}/status/${id}`,
  }, o);
}
function account(handle) {
  const a = S.emptyAccount(handle || 'me');
  PF.savePrefs(a, { enabled: true, core: '越南', related: '' });
  return a;
}
/** 直接写入 n 条反馈 */
function teach(a, text, v, n, o) {
  for (let i = 0; i < n; i++) LN.vote(a, tweet(text, o), v, `k${nextId}`, NOW - HOUR + nextId);
  return a;
}
const taught = (good, bad, a) => teach(teach(a || account(), '越南关税谈判与出口订单', 1, good), '越南海滩旅游攻略', -1, bad);
const points = (a, text, o) => LN.adjust(LN.modelOf(a), tweet(text, o)).points;
const ids = (list) => list.map((c) => c.id);

test('取词：繁简、大小写、全半角算同一个词；译文也算；不含链接、@、数字与常用虚词；有上限，不留原来的语序', () => {
  assert.deepEqual(LN.wordsOf(tweet('關稅與供應鏈 ＳａａＳ', { authorHandle: '@Foo' })), LN.wordsOf(tweet('关税与供应链 saas', { authorHandle: 'foo' })));
  const words = LN.wordsOf(tweet('The AI coding tools for 2026, see https://t.co/abc @someone 我们 觉得', { translatedText: '编程工具，招商' }));
  for (const w of ['ai', 'coding', 'tools', '编程', '工具', '招商']) assert.ok(words.includes(w), w);
  for (const w of ['the', 'for', '2026', 't.co', 'abc', 'someone', '我们', '觉得']) assert.ok(!words.includes(w), w);
  const text = Array.from({ length: 80 }, (_, i) => `word${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`).reverse().join(' ');
  const many = LN.wordsOf(tweet(text));
  assert.equal(many.length, LN.CONFIG.maxWords + 1);
  assert.deepEqual(many.slice(1), many.slice(1).sort());
  const a = account();
  const long = '越南平阳省工业园二期正式动工，首批入驻的电子制造企业将在明年投产';
  LN.vote(a, tweet(long), 1, 'k', NOW);
  assert.ok(!JSON.stringify(a.radarFeedback).includes(long.slice(0, 12)), '不存正文');
});

test('启用门槛：满 30 条且两种各至少 5 条；没启用时分数与次序和没有反馈时完全相同', () => {
  const active = (g, b) => LN.modelOf(taught(g, b)).active;
  assert.deepEqual([active(24, 5), active(25, 5), active(26, 4), active(4, 40), active(5, 25), active(0, 0)], [false, true, false, false, true, false]);
  const list = ['越南关税谈判最新进展', '越南海滩旅游推荐', '越南股市收盘', '今天的天气'].map((s) => tweet(s));
  const views = [account(), taught(20, 9)].map((a) => {
    S.mergeRadarData(a, list, NOW);
    return PF.buildView(a, NOW).ranked.map((c) => [c.id, c.prefilterScore, c.learn.points]);
  });
  assert.deepEqual(views[0], views[1]);
});

test('方向与上限：像「对口」的加分、像「不要」的减分，最多 15 分；没见过或只见过一次的词不算', () => {
  const a = taught(20, 15);
  LN.vote(a, tweet('柬埔寨地铁规划'), 1, 'k', NOW);
  assert.ok(points(a, '出口关税谈判') > 5);
  assert.ok(points(a, '海滩旅游攻略') < -5);
  assert.equal(points(a, '柬埔寨地铁规划'), 0);
  assert.equal(points(a, '猫咪咖啡'), 0);
  for (const s of ['越南关税谈判与出口订单', '越南海滩旅游攻略']) assert.ok(Math.abs(points(a, s)) <= LN.CONFIG.maxPoints);
  assert.ok(Math.abs(points(a, '越南')) < 1, '两边都有的词不影响');
  const by = teach(taught(20, 10), '随便聊聊', -1, 4, { authorHandle: 'Spammy' });
  assert.ok(points(by, '猫咪咖啡', { authorHandle: '@spammy' }) < 0, '作者也算');
});

test('词权重可以由反馈重算；反馈偏向一边时不会把方向弄反', () => {
  const a = taught(20, 10);
  const logit = (p) => Math.log(p / (1 - p));
  const base = 20 / 30;
  assert.ok(Math.abs(LN.modelOf(a).weights.get('关税') - (logit((20 + 2 * base) / 22) - logit(base))) < 1e-12);
  // 几乎都点「不要」：只在「不要」里见过两次的词仍然是减分，只在「对口」里见过的仍然是加分
  const picky = teach(teach(teach(account(), '普通内容', -1, 40), '罕见话题', -1, 2), '产业新闻', 1, 5);
  assert.ok(LN.modelOf(picky).weights.get('罕见') < 0 && LN.modelOf(picky).weights.get('产业') > 0);
  // 见得越多越肯定
  const w = (n) => LN.modelOf(teach(teach(account(), '普通内容', -1, 30), '产业新闻', 1, 5 + n)).weights.get('产业');
  assert.ok(w(10) > 0 && LN.modelOf(taught(25, 5)).weights.get('旅游') < 0);
});

test('接入排序：加减分计入初筛分，仍在 0–100；重绘与重启结果一致；原榜与自动提示不变', () => {
  const list = [tweet('越南出口关税谈判进展'), tweet('越南海滩旅游攻略大全')].concat(Array.from({ length: 20 }, (_, i) => tweet(`越南话题 ${String.fromCharCode(0x4e00 + i * 37).repeat(3)}`)));
  const plain = account();
  const smart = taught(20, 15);
  for (const a of [plain, smart]) S.mergeRadarData(a, list, NOW);
  assert.deepEqual(smart.radar.items, plain.radar.items);
  const peek = (a) => C.shouldAutoPeek({ acct: a, radar: a.radar, settings: { copilotAutoPeek: true }, now: NOW });
  assert.deepEqual(peek(smart), peek(plain));
  const view = PF.buildView(smart, NOW);
  const old = PF.buildView(plain, NOW);
  const score = (v, t) => v.ranked.find((c) => c.id === t.id).prefilterScore;
  assert.equal(view.ranked[0].id, list[0].id);
  assert.ok(score(view, list[0]) > score(old, list[0]) && score(view, list[1]) < score(old, list[1]));
  for (const c of view.ranked) {
    assert.ok(c.prefilterScore >= 0 && c.prefilterScore <= 100);
    assert.equal(c.prefilterScore, PF.totalOf(c.parts, c.penalty - c.learn.points));
  }
  assert.ok(view.ranked[0].learn.words.includes('关税'));
  assert.deepEqual(PF.buildView(JSON.parse(JSON.stringify(smart)), NOW), view);
});

test('「不要」整组移出，换人原样转发也不再出现；更正的那条保留；撤销后都回来', () => {
  const a = account();
  const text = '越南北宁省新工业园启动招商，投资额 2 亿美元，欢迎电子制造企业实地考察，明年动工';
  const [first, copy, fixed, other] = [tweet(text, { views: 9000 }), tweet(text), tweet(text.replace('2 亿', '3 亿')), tweet('越南股市收盘上涨')];
  S.mergeRadarData(a, [first, copy, fixed, other], NOW);
  const shown = (now) => ids(PF.buildView(a, now || NOW).ranked).sort();
  const before = JSON.stringify(a.radar);
  PF.vote(a, first.id, -1, NOW);
  assert.equal(JSON.stringify(a.radar), before, '候选本身不动');
  assert.deepEqual(shown(), [fixed.id, other.id]);
  assert.equal(PF.buildView(a, NOW).stats.folded, 0);
  assert.deepEqual(PF.buildView(a, NOW).rejected.map((c) => [c.id, c.rejectedBy]), [[first.id, [first.id]]]);

  // 原帖过期后，别人原样再发
  const later = NOW + 30 * HOUR;
  const again = tweet(text, { createdAt: later - HOUR });
  S.mergeRadarData(a, [again], later);
  const view = PF.buildView(a, later);
  assert.deepEqual([ids(view.ranked), view.rejected.map((c) => [c.id, c.rejectedBy])], [[], [[again.id, [first.id]]]]);
  PF.vote(a, view.rejected[0].rejectedBy[0], 0, later);
  assert.deepEqual(shown(later), [again.id]);

  // 对口：留在名单里并记住；已经不在候选里的不记
  PF.vote(a, again.id, 1, later);
  assert.equal(PF.buildView(a, later).ranked[0].vote, 1);
  PF.vote(a, '999', 1, later);
  assert.equal(a.radarFeedback.votes['999'], undefined);
  assert.deepEqual([LN.modelOf(a).good, LN.modelOf(a).bad], [1, 0]);
});

test('账号隔离、关闭、清空、数量上限；损坏的记录按没有处理', () => {
  const [a, b] = [account('GuanZhu'), account('ASIMO')];
  const t = tweet('越南关税谈判');
  for (const x of [a, b]) S.mergeRadarData(x, [t], NOW);
  PF.vote(a, t.id, -1, NOW);
  assert.deepEqual([PF.buildView(a, NOW).ranked.length, PF.buildView(b, NOW).ranked.length], [0, 1]);
  assert.deepEqual(b.radarFeedback, {});
  PF.savePrefs(a, { enabled: false });
  assert.equal(PF.buildView(a, NOW), null);
  assert.ok(ids(a.radar.items).includes(t.id), '关闭后原榜照旧');
  PF.savePrefs(a, { enabled: true });
  assert.equal(PF.buildView(a, NOW).ranked.length, 0, '再打开时反馈还在');
  LN.reset(a, NOW + MIN);
  assert.equal(PF.buildView(a, NOW + MIN).ranked.length, 1);

  const full = teach(account(), '越南关税', 1, LN.CONFIG.maxVotes + 20);
  assert.equal(Object.keys(full.radarFeedback.votes).length, LN.CONFIG.maxVotes);
  assert.ok(JSON.stringify(full.radarFeedback).length < 200000);
  for (const bad of [null, [], 'x', { votes: [] }, { votes: { 1: null, 2: { v: 9, at: 1 }, x: { v: 1, at: 1 }, 3: { v: 1 }, 4: { v: 1, at: NOW } } }, { resetAt: 'x', votes: 5 }]) {
    const c = Object.assign(account(), { radarFeedback: bad });
    S.mergeRadarData(c, [t], NOW);
    assert.equal(PF.buildView(c, NOW).ranked.length, 1);
    PF.vote(c, t.id, 1, NOW);
    assert.equal(c.radarFeedback.votes[t.id].v, 1);
  }
});

test('两台电脑各自点过：取合集，同一条以后点的为准；撤销与清空也会带过去', () => {
  const one = (v, at) => ({ v, at, key: 'k', w: '越南' });
  const a = { votes: { 1: one(1, 10), 2: one(-1, 20), 3: one(1, 5) } };
  const b = { votes: { 1: one(-1, 30), 2: { v: 0, at: 25 }, 4: one(1, 8) } };
  const merged = LN.merge(a, b);
  assert.deepEqual(Object.fromEntries(Object.entries(merged.votes).map(([k, x]) => [k, x.v])), { 1: -1, 2: 0, 3: 1, 4: 1 });
  assert.deepEqual(LN.merge(b, a), merged, '先后次序不影响结果');
  assert.deepEqual(Object.keys(LN.merge(a, { resetAt: 9, votes: {} }).votes).sort(), ['1', '2']);
  assert.deepEqual(LN.merge(null, { votes: { 1: null } }), { resetAt: 0, votes: {} });

  const key = 'acct/me/learn';
  const acct = teach(account(), '越南关税', 1, 3);
  const items = I.split({ 'acct:me': acct });
  assert.deepEqual((items instanceof Map ? items.get(key) : items[key]), acct.radarFeedback);
  assert.equal(I.kindOf(key), 'mark');
  assert.deepEqual(I.merge(key, a, b, false), merged);
});

test('界面：两个按钮、进度、加减分、原位撤销、已移出的列表；转义；关闭时都没有；中英文', () => {
  const html = (a, ui, lang) => V.render(V.buildModel(a, Object.assign({}, S.DEFAULT_SETTINGS, { lang: lang || 'zh', panelTab: 'radar' }), NOW), ui || {});
  const list = [tweet('越南出口关税谈判进展'), tweet('越南海滩旅游攻略'), tweet('越南<b>股市</b>', { authorHandle: 'x"><u>' }), tweet('越南天气')];
  const a = account();
  S.mergeRadarData(a, list, NOW);
  const page = html(a);
  assert.equal((page.match(/data-act="radar-smart-vote"[^>]*data-h="me" data-vote="1" aria-pressed="false"/g) || []).length, 4);
  assert.match(page, /反馈 0\/30，满了开始学习/);
  assert.ok(!/rp-learn|rp-undo|点过 ✕ 的/.test(page));

  PF.vote(a, list[0].id, 1, NOW);
  PF.vote(a, list[2].id, -1, NOW);
  const after = html(a, { radarSmart: { undo: { id: list[2].id, at: 0 }, rejected: true, edit: true, draft: {} } });
  assert.match(after, new RegExp(`data-act="radar-smart-vote" data-v="${list[0].id}"[^>]*data-vote="0" aria-pressed="true"`));
  assert.match(after, /class="rp-undo">已移出[^<]*<button[^>]*data-vote="0"[^>]*>撤销/);
  assert.match(after, /点过 ✕ 的 1 条<\/button><ul class="rp-sim">/);
  assert.match(after, /✓ 1 条，✕ 1 条[\s\S]*data-act="radar-smart-forget"/);
  assert.ok(!after.includes('<b>股市') && !after.includes('<u>'));
  assert.ok(!html(a, { radarSmart: { undo: { id: list[1].id, at: 0 } } }).includes('rp-undo'), '已经撤销或不在名单外的不显示');

  const on = taught(20, 15);
  S.mergeRadarData(on, list, NOW);
  assert.match(html(on), /已按你的 35 条反馈微调/);
  assert.match(html(on), /主要依据：[^"]*关税[^"]*">学习 \+\d+</);
  assert.match(html(on), /">学习 −\d+</);
  const progress = (g, b) => /再点 \d 条 [✓✕]/.exec(html(Object.assign(taught(g, b), { radar: on.radar })));
  assert.deepEqual([progress(28, 2)[0], progress(1, 33)[0]], ['再点 3 条 ✕', '再点 4 条 ✓']);
  assert.match(html(on, {}, 'en'), /Tuned by your 35 votes[\s\S]*aria-label="Fit"[^>]*>✓<[\s\S]*aria-label="Skip"[^>]*>✕</);
  PF.savePrefs(on, { enabled: false });
  assert.ok(!/radar-smart-vote|学习|反馈 \d/.test(html(on)));

  // 全部标成「不要」后仍能撤销
  const none = account();
  S.mergeRadarData(none, [list[0]], NOW);
  PF.vote(none, list[0].id, -1, NOW);
  assert.match(html(none), /empty-card[\s\S]*点过 ✕ 的 1 条/);
  V.setLang('zh');
});

test('「兴趣」里的反馈清单：新的在前，链到原帖，可逐条撤销；不含正文与已撤销的；按账号分开', () => {
  const html = (a, st, lang) => V.render(V.buildModel(a, Object.assign({}, S.DEFAULT_SETTINGS, { lang: lang || 'zh', panelTab: 'radar' }), NOW), { radarSmart: Object.assign({ edit: true, draft: {} }, st) });
  const listed = (page) => [...page.matchAll(/class="rp-mark"[^>]*>([✓✕])<\/i><a href="([^"]+)"[^>]*><b>([^<]+)<\/b> ([^<]+)<\/a><button[^>]*data-v="(\d+)" data-vote="0" data-h="me"/g)].map((x) => x.slice(1));
  const a = account();
  const seen = tweet('越南出口关税谈判进展');
  S.mergeRadarData(a, [seen], NOW);
  assert.ok(!/rp-votes/.test(html(a)), '没点过就不显示');
  PF.vote(a, '101', 1, NOW - 2 * 60 * MIN, tweet('越南关税<b>细则</b>', { id: '101', authorHandle: 'Alice' }));
  PF.vote(a, seen.id, -1, NOW);
  PF.vote(a, '103', 1, NOW - 5 * MIN, tweet('供应链搬迁', { id: '103', authorHandle: '' }));
  PF.vote(a, '104', 1, NOW - 9 * MIN, tweet('越南股市', { id: '104' }));
  PF.vote(a, '104', 0, NOW - 8 * MIN);

  const closed = html(a);
  assert.match(closed, /@me 点过：✓ 2 条，✕ 1 条[\s\S]*aria-expanded="false">查看反馈清单（3 条）/);
  assert.equal(listed(closed).length, 0, '默认收起');
  const page = html(a, { votes: 20 });
  assert.deepEqual(listed(page), [
    ['✕', `https://x.com/${seen.authorHandle.toLowerCase()}/status/${seen.id}`, `@${seen.authorHandle.toLowerCase()}`, '刚刚', seen.id],
    ['✓', 'https://x.com/i/web/status/103', '作者未知', '5 分钟前', '103'],
    ['✓', 'https://x.com/alice/status/101', '@alice', '2 小时前', '101'],
  ]);
  assert.match(page, /收起反馈清单/);
  assert.ok(!page.includes('votes-more') && !page.includes('细则</b>') && !page.includes('越南关税<'));
  assert.match(html(a, { votes: 20 }, 'en'), /Hide feedback list[\s\S]*title="Skip">✕<[\s\S]*Unknown author/);
  V.setLang('zh');

  PF.vote(a, '101', 0, NOW);
  assert.deepEqual(listed(html(a, { votes: 20 })).map((x) => x[4]), [seen.id, '103']);
  const b = account();
  S.mergeRadarData(b, [seen], NOW);
  assert.ok(!/rp-votes/.test(html(b, { votes: 20 })), '另一个账号看不到');

  const many = Object.assign(teach(account(), '越南关税', 1, 45), { radar: a.radar });
  assert.equal(listed(html(many, { votes: 20 })).length, 20);
  assert.match(html(many, { votes: 20 }), /data-v="votes-more">再显示一些（还有 25 条）/);
  assert.equal(listed(html(many, { votes: 60 })).length, 45);
  assert.ok(!html(many, { votes: 60 }).includes('votes-more'));

  // 记录被改坏时也不会拼出别的网址
  const odd = LN.listOf({ 7: { v: 1, at: 1, w: '@a/../x" 词' }, 8: { v: 1, at: 2 } });
  assert.deepEqual(odd.map((x) => [x.author, x.url]), [['', 'https://x.com/i/web/status/8'], ['', 'https://x.com/i/web/status/7']]);
});

test('接线：各处的载入顺序；只有点按钮才记；模块里没有请求、AI、定时器与随机数', () => {
  const js = JSON.parse(read('manifest.json')).content_scripts.flatMap((c) => c.js || []);
  const at = (f) => js.indexOf(`src/${f}`);
  assert.ok(at('core/radar-learn.js') > at('core/text-match.js') && at('core/radar-learn.js') < at('core/prefilter.js'));
  assert.match(read('src', 'background.js'), /'core\/radar-learn\.js', 'core\/xcos-sync-items\.js'/);
  const page = read('src', 'options', 'options.html');
  assert.ok(page.indexOf('radar-learn.js') > 0 && page.indexOf('radar-learn.js') < page.indexOf('xcos-sync-items.js'));
  assert.match(read('package.json'), /node --check src\/core\/radar-learn\.js/);
  assert.doesNotMatch(read('src', 'core', 'radar-learn.js'), /fetch\(|XMLHttpRequest|sendMessage|postMessage|setTimeout|setInterval|Math\.random|Date\.now|chrome\./);
  const main = read('src', 'content', 'main.js');
  assert.equal(main.split('PF.vote(').length, 2);
  const branch = main.slice(main.indexOf("act === 'radar-smart-vote'"), main.indexOf("act === 'bm-track'"));
  assert.match(branch, /voteRadar\(v, n, b\.dataset\.h\)/);
  assert.match(main, /async function voteRadar\(id, v, owner, tweet\) \{\n\s+if \(owner\.toLowerCase\(\) !== handle\.toLowerCase\(\)\) return;/);
  assert.match(branch, /if \(!confirm\([\s\S]*LN\.reset\(a, Date\.now\(\)\)/);
  assert.doesNotMatch(branch, /openCopilot|triggerRadarSync|AB\./);
});
