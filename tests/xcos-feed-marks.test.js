'use strict';
/* 热点「智能初筛」· 时间线标分（src/content/feed-marks.js）。页面部分另在真实 Chrome 里检查，见 docs/ACCEPTANCE_TESTS.md §5 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FM = require('../src/content/feed-marks.js');
const PF = require('../src/core/prefilter.js');
const R = require('../src/core/radar.js');
const RG = require('../src/core/reply-guard.js');
const S = require('../src/core/store.js');
const V = require('../src/content/view.js');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const NOW = Date.UTC(2026, 11, 22, 8, 0, 0);
const MIN = 60000;
const HOUR = 3600000;

let nextId = 7000;
function tweet(text, o) {
  const id = String(nextId++);
  return Object.assign({
    id, authorHandle: `author${id}`, authorName: `作者${id}`, text, translatedText: '', media: 'none',
    views: 8000, likes: 100, retweets: 20, replies: 10, bookmarks: 20, createdAt: NOW - 3 * HOUR,
    isReply: false, isRetweet: false, quotedStatusId: '', links: [], missingMetrics: null, url: `https://x.com/author${id}/status/${id}`,
  }, o);
}
function account(handle, prefs) {
  const a = S.emptyAccount(handle || 'me');
  PF.savePrefs(a, Object.assign({ enabled: true, core: '越南', related: '', feed: true }, prefs));
  return a;
}
const mark = (t, a, now) => {
  FM.remember('HomeTimeline', [t], now || NOW);
  return FM.markOf(t.id, a, now || NOW);
};

test('开关：默认关闭；初筛与标分都打开、并且在主页时才标', () => {
  assert.equal(PF.feedOn(S.emptyAccount('me')), false);
  assert.deepEqual([FM.wants(account(), '/home'), FM.wants(account(), '/home/'), FM.wants(null, '/home')], [true, true, false]);
  for (const p of ['/explore', '/me', '/i/bookmarks', '/homes', '/me/status/1']) assert.equal(FM.wants(account(), p), false, p);
  // 帖子页：徽章显示分数，不放 ✓ / ✕；两个开关关掉时都没有
  assert.deepEqual(['/home', '/me/status/1', '/me/status/1/photo/1', '/me', '/search', '/me/status/'].map((p) => FM.scores(account(), p)), [true, true, true, false, false, false]);
  for (const o of [{ feed: false }, { enabled: false }]) assert.equal(FM.scores(account('me', o), '/me/status/1'), false);
  assert.equal(FM.scores(null, '/me/status/1'), false);
  assert.equal(FM.wants(account('me', { feed: false }), '/home'), false);
  assert.equal(FM.wants(account('me', { enabled: false }), '/home'), false);
  const a = account('me', { enabled: false });
  PF.savePrefs(a, { enabled: true });
  assert.equal(PF.feedOn(a), true, '关掉初筛再打开，标分的选择还在');
});

test('只记主页的两条时间线；切换账号后清掉；数量有上限', () => {
  FM.forget();
  const a = account();
  const [x, y, z] = [tweet('越南一'), tweet('越南二'), tweet('越南三')];
  FM.remember('HomeTimeline', [x], NOW);
  FM.remember('HomeLatestTimeline', [y], NOW);
  for (const op of ['ListLatestTweetsTimeline', 'SearchTimeline', 'UserTweets', undefined]) FM.remember(op, [z], NOW);
  assert.deepEqual([x, y, z].map((t) => Boolean(FM.markOf(t.id, a, NOW))), [true, true, false]);
  FM.forget();
  assert.equal(FM.markOf(x.id, a, NOW), null);
  const many = Array.from({ length: 900 }, (_, i) => tweet(`越南 ${i}`));
  FM.remember('HomeTimeline', many, NOW);
  assert.deepEqual([many[0], many[99], many[100], many[899]].map((t) => Boolean(FM.markOf(t.id, a, NOW))), [false, false, true, true]);
});

test('帖子页：分数与时间线一致；只在帖子页见过的，回到主页不标', () => {
  FM.forget();
  const a = account();
  const [seen, ad] = [tweet('越南工业园'), tweet('越南广告')];
  const post = (t) => FM.markOf(t.id, a, NOW, [], `/${t.authorHandle}/status/${t.id}`);
  const home = (t) => FM.markOf(t.id, a, NOW, [], '/home');
  FM.remember('HomeTimeline', [seen], NOW);
  assert.ok(home(seen).prefilterScore > 0);
  assert.equal(post(seen).prefilterScore, home(seen).prefilterScore);
  FM.remember('TweetDetail', [seen, ad], NOW);
  assert.equal(post(seen).prefilterScore, home(seen).prefilterScore, '点进去再回来不变');
  assert.ok(post(ad));
  assert.equal(home(ad), null, '主页收到时已排除的广告，点开后回到主页仍不标');
  const other = tweet('越南');
  FM.remember('NotificationsTimeline', [other], NOW);
  assert.equal(post(other), null, '通知页的不记');
  const main = read('src', 'content', 'main.js');
  assert.match(main.slice(main.indexOf('async function ingestTweetContextCapture(')), /^[\s\S]{0,700}FM\.remember\(msg\.op, tweets, Date\.now\(\)\);\n\s*scheduleTimelineScan\(\);/);
});

test('标哪些：低曝光与超过 24 小时的也标；回复、转推、自己的、黑名单的、没有曝光数的不标', () => {
  FM.forget();
  const a = account();
  RG.addToBlacklist(a, { handle: 'bad' }, NOW);
  assert.ok(mark(tweet('今天天气', { views: 30 }), a));
  assert.ok(mark(tweet('越南旧闻', { createdAt: NOW - 72 * HOUR }), a));
  for (const o of [{ isReply: true }, { isRetweet: true }, { authorHandle: 'ME' }, { authorHandle: 'Bad' }, { views: 0 }, { text: '🔥' }]) {
    assert.equal(mark(tweet('越南工业园', o), a), null, JSON.stringify(o));
  }
  const t = tweet('越南');
  FM.remember('HomeTimeline', [t], NOW);
  assert.equal(FM.markOf(t.id, account(), NOW, [t.authorHandle]), null, '账号战略里的黑名单');
});

test('分数与「热点」名单一致；改兴趣、点反馈、过一分钟后更新；名单本身的门槛没有放宽', () => {
  FM.forget();
  const a = account();
  const list = [tweet('越南工业园招商'), tweet('今天的天气'), tweet('越南股市', { views: 90000 })];
  const small = tweet('随手一拍', { views: 30 });
  S.mergeRadarData(a, list.concat(small), NOW);
  FM.remember('HomeTimeline', list.concat(small), NOW);
  const ranked = PF.buildView(a, NOW).ranked;
  assert.equal(ranked.length, 3);
  assert.ok(FM.markOf(small.id, a, NOW) && !R.radarTweets(a).some((t) => t.id === small.id));
  for (const c of ranked) {
    const m = FM.markOf(c.id, a, NOW);
    assert.ok(Math.abs(m.prefilterScore - c.prefilterScore) < 1e-9);
    assert.deepEqual([m.tier, m.reasons], [c.tier, c.reasons]);
  }
  const first = FM.markOf(list[1].id, a, NOW);
  assert.equal(FM.markOf(list[1].id, a, NOW + 30000), first, '同一批不重复计算');
  assert.ok(FM.markOf(list[1].id, a, NOW + 90 * MIN).prefilterScore < first.prefilterScore);
  const b = JSON.parse(JSON.stringify(a));
  PF.savePrefs(b, { core: '天气' });
  assert.ok(FM.markOf(list[1].id, b, NOW).prefilterScore > first.prefilterScore);
});

test('时间线上的反馈：不在候选里的帖子也能记；「不要」只标亮、不藏；撤销', () => {
  FM.forget();
  const a = account();
  const t = tweet('随手一拍', { views: 30 });
  FM.remember('HomeTimeline', [t], NOW);
  PF.vote(a, t.id, 1, NOW);
  assert.deepEqual(a.radarFeedback, {}, '不知道内容的不记');
  PF.vote(a, t.id, -1, NOW, t);
  assert.equal(a.radarFeedback.votes[t.id].v, -1);
  assert.equal(FM.markOf(t.id, Object.assign({}, a), NOW).vote, -1);
  PF.vote(a, t.id, 0, NOW + 1, t);
  assert.equal(FM.markOf(t.id, Object.assign({}, a), NOW).vote, 0);
});

test('标记内容：分数、理由、学习、按钮状态；转义；按钮说明不会被认成 X 自己的按钮', () => {
  FM.forget();
  const a = account('me', { core: '越南"><img src=x>' });
  const html = V.renderFeedMark(mark(tweet('越南"><img src=x> 工业园'), a), true);
  assert.match(html, />初筛 \d+ · [SABCD]<\/span>/);
  assert.ok(!V.renderFeedMark(mark(tweet('越南'), a)).includes('初筛'), '有战略徽章时分数由徽章显示，不重复');
  assert.ok(!html.includes('<img'));
  assert.match(html, /不是成为爆款的概率/);
  assert.match(V.renderFeedMark(Object.assign(mark(tweet('越南'), account()), { vote: 1 })), /data-vote="0" aria-pressed="true" aria-label="对口"[\s\S]*data-vote="-1" aria-pressed="false" aria-label="不要"/);
  assert.match(V.renderFeedMark(Object.assign(mark(tweet('越南'), account()), { learn: { points: -6.2, words: ['旅游'] } }), true), /学习 −6：旅游/);
  // radar.extractDomTweetMetrics 与 copilot 的顶栏扫描靠这些字认按钮，带 svg 的按钮会被当成顶栏菜单
  const x = /\bviews?\b|次查看|浏览|观看|\blikes?\b|喜欢|点赞|\breposts?\b|\bretweets?\b|转[发帖]|\brepl(?:y|ies)\b|回复|\bbookmarks?\b|书签|收藏|more|更多|grok|explain|解释/i;
  for (const lang of ['zh', 'en']) {
    V.setLang(lang);
    const out = V.renderFeedMark(mark(tweet('越南'), account()), true);
    const labels = [...out.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1]);
    assert.equal(labels.length, 2);
    for (const s of labels) assert.doesNotMatch(s, x);
    assert.ok(!/<svg/.test(out));
  }
  V.setLang('zh');

  // 「热点」卡片与时间线的按钮是同一种：图标、说明、状态都一样，只多了面板自己的属性
  const t = tweet('越南工业园');
  const b = account();
  b.radar = { items: [t], extra: [], updatedAt: NOW };
  const page = V.render(V.buildModel(b, Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh', panelTab: 'radar' }), NOW), {});
  const buttons = (out) => (out.match(/<button[^>]*aria-label="(?:对口|不要)"[^>]*>[^<]*<\/button>/g) || []).map((x) => x.replace(/ (?:class|data-act|data-v|data-at|data-h)="[^"]*"/g, ''));
  assert.equal(buttons(page).length, 2);
  assert.deepEqual(buttons(page), buttons(V.renderFeedMark(mark(t, b))));
});

test('面板开关与接线：只加标记，不改响应、不折叠；没有请求、AI、定时器', () => {
  const page = (o) => V.render(V.buildModel(account('me', o), Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh', panelTab: 'radar' }), NOW), {});
  assert.match(page({}), /aria-checked="true" data-act="radar-smart-feed"/);
  assert.match(page({ feed: false }), /aria-checked="false" data-act="radar-smart-feed"/);
  assert.ok(!page({ enabled: false }).includes('radar-smart-feed'));

  const js = JSON.parse(read('manifest.json')).content_scripts.flatMap((c) => c.js || []);
  const at = (f) => js.indexOf(`src/${f}`);
  assert.ok(at('content/feed-marks.js') > at('content/view.js') && at('content/feed-marks.js') < at('content/main.js'));
  assert.match(read('package.json'), /node --check src\/content\/feed-marks\.js/);
  const src = read('src', 'content', 'feed-marks.js');
  assert.doesNotMatch(src, /fetch\(|XMLHttpRequest|sendMessage|postMessage|setTimeout|setInterval|Math\.random|chrome\.|\.click\(\)|display:\s*none(?!; \})/);
  const main = read('src', 'content', 'main.js');
  const ingest = main.slice(main.indexOf('async function ingestTimeline('), main.indexOf('function finishRadarSync('));
  assert.ok(ingest.indexOf('await followPageAccount()') > 0 && ingest.indexOf('await followPageAccount()') < ingest.indexOf('FM.remember('), '先核对账号再记');
  assert.match(main, /if \(!needMarks\) FM\.clear\(\);/);
  assert.match(main.slice(main.indexOf('async function setHandle('), main.indexOf('async function setHandle(') + 400), /if \(acct\) FM\.forget\(\);/);
});
