const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PF = require('../src/core/prefilter.js');
const R = require('../src/core/radar.js');
const S = require('../src/core/store.js');
const V = require('../src/content/view.js');
const FM = require('../src/content/feed-marks.js');
const FF = require('../src/content/feed-fold.js');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const NOW = Date.UTC(2026, 11, 22, 8, 0, 0);
const HOUR = 3600000;
const { FOR_YOU, FOLLOWING } = FF;
const LONG = '越南北宁省新工业园启动招商，欢迎电子制造、纺织与新能源企业前往考察并洽谈合作事宜';

let nextId = 9000;
function tweet(text, o) {
  const id = String(nextId++);
  return Object.assign({
    id, authorHandle: `author${id}`, authorName: `作者${id}`, text, translatedText: '', media: 'none',
    views: 8000, likes: 100, retweets: 20, replies: 10, bookmarks: 20, createdAt: NOW - 3 * HOUR,
    isReply: false, isRetweet: false, quotedStatusId: '', links: [], missingMetrics: null, url: `https://x.com/author${id}/status/${id}`,
  }, o);
}
const dull = (o) => tweet(`今天的天气真不错适合散步 ${nextId}`, Object.assign({ views: 60, likes: 0, retweets: 0, replies: 0, bookmarks: 0, createdAt: NOW - 20 * HOUR }, o));
function account(prefs) {
  const a = S.emptyAccount('me');
  PF.savePrefs(a, Object.assign({ enabled: true, core: '越南', related: '', feed: true, fold: true }, prefs));
  return a;
}
function start(list, op) {
  FF.reset();
  FM.forget();
  FM.remember(op || 'HomeTimeline', list, NOW);
}
const votesOf = (a) => (a.radarFeedback && a.radarFeedback.votes) || {};
const decide = (t, a, tab, can) => {
  const acct = Object.assign({}, a); // 每次写入都会换一个新对象，与页面上相同
  return FF.decide(t.id, tab === undefined ? FOR_YOU : tab, FM.seen(t.id), FM.markOf(t.id, acct, NOW, [], '/home'), votesOf(a), NOW, () => can !== false);
};

test('开关：默认关闭；初筛、标分、折叠都打开才折', () => {
  assert.equal(PF.foldOn(S.emptyAccount('me')), false);
  assert.equal(PF.foldOn(account()), true);
  for (const o of [{ fold: false }, { feed: false }, { enabled: false }]) assert.equal(PF.foldOn(account(o)), false);
  assert.equal(PF.readPrefs({ radarPrefilter: { fold: 'yes' } }).fold, false);
});

test('低分：只在 For you 折；Following、认不出分页、没有兴趣、对标作者、点过 ✓ 的不折', () => {
  const a = account();
  const [low, good] = [dull(), tweet(LONG)];
  start([low, good]);
  assert.equal(FM.markOf(low.id, a, NOW).tier, 'D');
  assert.equal(decide(low, a).why, 'low');
  assert.equal(decide(good, a).why, '');
  assert.equal(decide(low, a, FOLLOWING).why, '', '两个分页分开判断');
  assert.equal(decide(low, a, -1).why, '');
  start([low], 'HomeLatestTimeline');
  assert.equal(decide(low, a).why, '', '只在 Following 收到过的');
  start([low]);
  assert.equal(decide(low, account({ core: '' })).why, '', '没有兴趣可参考');
  const listed = account();
  listed.benchmarks = { list: [{ handle: low.authorHandle }] };
  start([low]);
  assert.equal(decide(low, listed).why, '', '对标作者');
  const liked = account();
  PF.vote(liked, low.id, 1, NOW, low);
  start([low]);
  assert.equal(decide(low, liked).why, '');
});

test('低分连续最多折 5 条，中间留一条；定下来后不随分数与位置变', () => {
  const a = account();
  const list = Array.from({ length: 13 }, () => dull());
  start(list);
  assert.equal(list.map((t) => (decide(t, a).why ? 'x' : 'o')).join(''), 'xxxxxoxxxxxox');
  assert.equal(list.map((t) => (decide(t, a, FOR_YOU, false).why ? 'x' : 'o')).join(''), 'xxxxxoxxxxxox');
  const seen = dull();
  start([seen]);
  assert.equal(decide(seen, a, FOR_YOU, false).why, '', '已经在看的不折');
  assert.equal(decide(seen, a, FOR_YOU, true).why, '', '之后滚出屏幕也不再折');
});

test('重复：同一分页里后出现的折；短文、改了内容的、不同分页的不折', () => {
  const a = account();
  const [x, copy, other] = [tweet(LONG), tweet(`【${LONG}】！ https://t.co/abc123`), tweet(LONG.replace('越南', '泰国'))];
  start([x, copy, other]);
  assert.equal(decide(x, a, FOLLOWING).why, '');
  const s = decide(copy, a, FOLLOWING);
  assert.deepEqual([s.why, s.like], ['same', x.authorHandle], 'Following 也折重复的');
  assert.equal(decide(other, a, FOLLOWING).why, '', '越南与泰国是两回事');
  assert.equal(decide(copy, a, FOR_YOU).why, '', '在 For you 是第一条');
  assert.equal(decide(x, a, FOLLOWING).why, '', '先出现的一直留着');
  const [m1, m2] = [tweet('大家早安'), tweet('大家早安')];
  start([m1, m2], 'HomeLatestTimeline');
  assert.deepEqual([m1, m2].map((t) => decide(t, a, FOLLOWING).why), ['', '']);
});

test('点过 ✕：马上折、展开后不再折、撤销后恢复；相同的稿子一起折', () => {
  const a = account();
  const [t, copy] = [tweet(LONG), tweet(LONG)];
  start([t]);
  assert.equal(decide(t, a, FOLLOWING, false).why, '');
  PF.vote(a, t.id, -1, NOW, t);
  assert.equal(decide(t, a, FOLLOWING, false).why, '', '从面板点的：正在看的不动');
  assert.equal(decide(t, a, FOLLOWING, true).why, 'skip');
  assert.equal(decide(t, a, FOLLOWING, false).why, 'skip');
  PF.vote(a, t.id, 0, NOW + 1, t);
  assert.equal(decide(t, a, FOLLOWING).why, '', '撤销后展开');
  PF.vote(a, t.id, -1, NOW + 2, t);
  start([copy], 'HomeLatestTimeline'); // 重新打开页面，只看到另一个人发的同一篇
  assert.equal(decide(copy, a, FOLLOWING).why, 'skip');
  assert.equal(decide(copy, a, FOLLOWING).why, 'skip', '不是自己点的 ✕，下一轮不能被当成撤销');
  const short = tweet('大家早安');
  PF.vote(a, short.id, -1, NOW, short);
  const again = tweet('大家早安');
  start([again]);
  assert.equal(decide(again, account({ core: '早安' })).why, '');
  assert.equal(PF.isRejected(PF.docOf(again), votesOf(a)), false, '短文相同不算');
});

test('对话串：有人接着回复的帖子不折；评论区里的回复不算', () => {
  const a = account();
  const [root, alone] = [dull(), dull()];
  start([root, tweet('接着说', { isReply: true, replyToId: root.id }), alone]);
  FM.remember('TweetDetail', [tweet('评论', { isReply: true, replyToId: alone.id })], NOW);
  assert.equal(decide(root, a).why, '');
  assert.equal(decide(alone, a).why, 'low');
  PF.vote(a, root.id, -1, NOW, root);
  assert.equal(decide(root, a).why, '');
  const user = { rest_id: '1', legacy: { screen_name: 'u', name: 'u' }, core: {} };
  const raw = (legacy) => ({ rest_id: '55', core: { user_results: { result: user } }, views: { count: '900' }, legacy: Object.assign({ id_str: '55', full_text: '正文', created_at: new Date(NOW).toUTCString() }, legacy) });
  const pick = (legacy) => R.extractTimelineTweets({ tweet_results: { result: raw(legacy) } })[0];
  assert.equal(pick({ in_reply_to_status_id_str: '44' }).replyToId, '44');
  assert.ok(!('replyToId' in pick({})), '普通帖子的资料不变');
});

test('折叠后的一行：原因、作者、正文开头；转义；中英文', () => {
  const t = dull({ text: '<img src=x>\n第二行', authorHandle: 'a<b' });
  start([t]);
  const mark = FM.markOf(t.id, account(), NOW);
  const bar = (s) => V.renderFoldBar(mark, s);
  assert.match(bar({ why: 'low' }), />初筛 \d+ · D<[\s\S]*@a&lt;b &lt;img src=x&gt; 第二行[\s\S]*>展开</);
  assert.match(bar({ why: 'same', like: 'x<y' }), /与 @x&lt;y 的帖子相同/);
  assert.match(bar({ why: 'skip' }), /点过 ✕/);
  assert.ok(!/<svg|aria-label|<img/.test(bar({ why: 'low' })));
  V.setLang('en');
  assert.match(bar({ why: 'skip' }), />Marked ✕<[\s\S]*>Show</);
  V.setLang('zh');
});

test('面板开关与接线：标分打开才有；只改显示；没有请求、AI、定时器', () => {
  const page = (o) => V.render(V.buildModel(account(o), Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh', panelTab: 'radar' }), NOW), {});
  assert.match(page({}), /aria-checked="true" data-act="radar-smart-fold"/);
  assert.match(page({ fold: false }), /aria-checked="false" data-act="radar-smart-fold"/);
  assert.ok(!page({ feed: false }).includes('radar-smart-fold'));
  assert.ok(!page({ enabled: false }).includes('radar-smart-fold'));

  const js = JSON.parse(read('manifest.json')).content_scripts.flatMap((c) => c.js || []);
  const at = (f) => js.indexOf(`src/content/${f}.js`);
  assert.ok(at('feed-fold') > at('feed-marks') && at('feed-fold') < at('main'));
  assert.match(read('package.json'), /node --check src\/content\/feed-fold\.js/);
  const src = read('src', 'content', 'feed-fold.js');
  assert.doesNotMatch(src, /fetch\(|XMLHttpRequest|sendMessage|postMessage|setTimeout|setInterval|Math\.random|chrome\.|\.click\(\)|scrollTo|scrollBy/);
  const main = read('src', 'content', 'main.js');
  assert.match(main, /new MutationObserver\(\(records\) => \{\s*FF\.refold\(records\);\s*scheduleTimelineScan\(\);/, '绘制前折好，再排下一轮扫描');
  assert.match(main, /if \(!PF\.foldOn\(acct\)\) FF\.restore\(\);/);
  assert.match(main, /if \(needMarks && PF\.foldOn\(acct\)\) FF\.apply\(/);
});
