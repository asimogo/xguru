'use strict';
/* 回复审核提示（docs/ARCHITECTURE.md §7.19）：门槛、谁的粉丝数、未知、只提示不改分、三处界面与接线。全部是合成数据与固定时间 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RV = require('../src/core/reply-review.js');
const PF = require('../src/core/prefilter.js');
const R = require('../src/core/radar.js');
const S = require('../src/core/store.js');
const V = require('../src/content/view.js');
const XV = require('../src/content/xcos-view.js');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const NOW = Date.UTC(2026, 11, 23, 8, 0, 0);
const HOUR = 3600000;
const post = (authorFollowers, o) => Object.assign({ authorHandle: 'big', authorFollowers, isReply: false }, o);
const top = (authorFollowers, o) => Object.assign({ authorHandle: 'starter', authorFollowers }, o);
const reply = (authorFollowers) => post(authorFollowers, { isReply: true });
const level = (...a) => RV.reviewOf(...a).level;

function tweet(id, o) {
  return Object.assign({
    id: String(id), authorHandle: `a${id}`, authorName: `作者${id}`, authorAvatar: '', authorUserId: '', authorFollowers: 0,
    text: `${Array.from({ length: 36 }, (_, k) => String.fromCharCode(0x4e00 + ((id * 977 + k * k * 131 + k * 17) % 9000))).join('')}`, translatedText: '', translatedLang: '', sourceLang: '', media: 'none',
    views: 8000 + id * 100, likes: 100, retweets: 20, replies: 10, bookmarks: 20, createdAt: NOW - 3 * HOUR,
    isReply: false, isRetweet: false, isArticle: false, quotedStatusId: '', links: [], missingMetrics: null, url: `https://x.com/a${id}/status/${id}`,
  }, o);
}
function account(list, prefs) {
  const a = S.emptyAccount('GuanZhu');
  PF.savePrefs(a, Object.assign({ enabled: true }, prefs));
  S.mergeRadarData(a, list, NOW);
  return a;
}

test('门槛与 X 公开代码一致：10 万、25 万都是超过才算，18 万是达到就算', () => {
  assert.deepEqual([100, 100000, 100001, 250000, 250001].map((n) => level(post(n))), ['normal', 'normal', 'large', 'large', 'grok']);
  assert.deepEqual([179999, 180000].map((n) => RV.reviewOf(reply(50), top(n)).coordinated), [false, true]);
  assert.equal(RV.reviewOf(post(900000)).coordinated, false, '直接回原帖不查配合刷评');
});

test('看楼主与被回复的人谁的粉丝多，不看你自己有多少粉丝', () => {
  const byRoot = RV.reviewOf(reply(80), top(300000), 'me');
  assert.deepEqual([byRoot.level, byRoot.by, byRoot.handle, byRoot.followers], ['grok', 'root', 'starter', 300000]);
  const byAuthor = RV.reviewOf(reply(300000), top(80), 'me');
  assert.deepEqual([byAuthor.level, byAuthor.by, byAuthor.handle], ['grok', 'author', 'big']);
  assert.equal(level(post(5000), top(900000)), 'normal', '原帖不看别的帖子');
  assert.equal(RV.reviewOf.length, 3, '没有「你的粉丝数」这一项');
});

test('自己的帖子、自己帖子下面的回复 X 不审核；粉丝数未知就说未知，不当成 0', () => {
  assert.equal(RV.reviewOf(post(900000, { authorHandle: 'Me' }), null, '@me'), null);
  assert.equal(RV.reviewOf(reply(900000), top(900000, { authorHandle: 'ME' }), 'me'), null);
  for (const bad of [null, {}, { authorHandle: '' }]) assert.equal(RV.reviewOf(bad), null);
  for (const n of [null, undefined, 0, NaN, -5, 'x']) {
    assert.equal(level(post(n)), 'unknown');
    assert.match(RV.textOf(RV.reviewOf(post(n))).lines.join(), /作者的粉丝数未知/);
  }
  // 楼主没见过：已知的一方够高就能下结论，不够就说不知道
  assert.equal(level(reply(300000), null), 'grok');
  assert.match(RV.textOf(RV.reviewOf(reply(5000), null)).lines.join(), /楼主的粉丝数未知/);
  const maybe = RV.textOf(RV.reviewOf(reply(150000), null));
  assert.equal(maybe.tag, '专审回复');
  assert.match(maybe.lines.join(), /也可能由 Grok 审核/);
});

test('文字：写明原因、后果与出处，不说概率，不说一定会被处罚；中英文都有', () => {
  const zh = RV.textOf(RV.reviewOf(reply(80), top(300000)));
  assert.equal(zh.tag, 'Grok 审回复');
  assert.match(zh.tip, /楼主 @starter 有 300,000 粉丝，超过 25 万/);
  assert.match(zh.tip, /多个账号配合刷评/);
  assert.match(zh.tip, /不进搜索，也不推荐给没关注你的人/);
  assert.match(zh.tip, /2026-12-23.*线上可能不同.*不影响分数、次序和建议/);
  const plain = RV.textOf(RV.reviewOf(post(5000)));
  assert.deepEqual([plain.tag, plain.tip], ['', ''], '普通帖子不标');
  assert.match(plain.more.join(), /再引用一条帖子：不论对方多少粉丝，都由 Grok 审核/);
  for (const r of [post(300000), post(150000), post(5000), post(0)].map((p) => RV.reviewOf(p)).concat(RV.reviewOf(reply(80), top(300000)), RV.reviewOf(reply(150000)), RV.reviewOf(reply(1)))) {
    const all = (t) => [t.tag, t.note, t.tip].concat(t.lines, t.more).join('\n');
    assert.doesNotMatch(all(RV.textOf(r)), /概率|%|处罚|降权|一定|undefined|null|NaN/);
    assert.doesNotMatch(all(RV.textOf(r, true)), /[\u4e00-\u9fff]|undefined|null|NaN|penalt/i);
  }
  assert.equal(RV.textOf(null), null);
});

test('只提示：粉丝数从未知到百万，名单、次序、分数、折叠等级都不变；关掉「参与筛选」就没有提示', () => {
  const view = (n, prefs) => PF.buildView(account(Array.from({ length: 30 }, (_, i) => tweet(i + 1, { authorFollowers: n })), prefs), NOW);
  const shape = (v) => JSON.stringify([v.home, v.more, v.low].map((l) => l.map((c) => [c.id, c.prefilterScore, c.tier, c.foldTier, c.slot, c.penalty, c.backup, c.reasons])));
  assert.equal(new Set([0, 5000, 150000, 1000000].map((n) => shape(view(n)))).size, 1);
  assert.ok(view(1000000).home.every((c) => c.review.level === 'grok'));
  const off = view(1000000, { engage: false });
  assert.ok(off.home.concat(off.more, off.low).every((c) => c.review === null));
  const a = account([tweet(1, { authorFollowers: 1000000 })]);
  assert.doesNotMatch(JSON.stringify(a), /"review"/, '不存进账号数据');
});

test('热点名单：大号帖带短标签与说明，普通帖没有；中英文与关闭时', () => {
  const html = (prefs, lang) => {
    const a = account([tweet(1, { authorFollowers: 300000 }), tweet(2, { authorFollowers: 150000 }), tweet(3, { authorFollowers: 5000 })], prefs);
    V.setLang(lang);
    return V.render(V.buildModel(a, Object.assign({}, S.DEFAULT_SETTINGS, { lang, panelTab: 'radar' }), NOW), {});
  };
  const zh = html({}, 'zh');
  assert.equal(zh.match(/>Grok 审回复</g).length, 1);
  assert.equal(zh.match(/>专审回复</g).length, 1);
  assert.match(zh, /title="作者有 300,000 粉丝，超过 25 万/);
  assert.match(html({}, 'en'), />Grok reviews replies</);
  assert.doesNotMatch(html({ engage: false }, 'zh'), /审回复|公开代码/);
  V.setLang('zh');
});

test('没有战略徽章时，时间线的分数后面带短标签；有徽章时不重复', () => {
  V.setLang('zh');
  const mark = PF.rate(tweet(1, { authorFollowers: 300000 }), PF.contextOf(account([]), NOW));
  assert.match(V.renderFeedMark(mark, true), / · Grok 审<\/span>/);
  assert.doesNotMatch(V.renderFeedMark(mark, false), /Grok/);
  assert.doesNotMatch(V.feedMarkText(mark).label + V.feedMarkText(mark).tip, /Grok/);
});

test('战略徽章：可能要回复时才占一格，其余只写在悬停说明里；没有提示时与以前相同', () => {
  const review = RV.reviewOf(post(300000));
  const b = (o) => XV.badgeModel(Object.assign({ configured: true, screen: { level: 'core' }, status: 'idle', review }, o));
  const ev = (recommendedAction) => ({ overallScore: 88, tier: 'high', recommendedAction, engage: true });
  assert.equal(b().segments.at(-1), 'Grok 审');
  for (const a of ['REPLY', 'PRIORITY_REPLY']) assert.ok(b({ evaluation: ev(a) }).segments.includes('Grok 审'));
  for (const o of [{ evaluation: ev('QUOTE') }, { evaluation: ev('OBSERVE') }, { evaluation: ev('SKIP') }, { screen: { level: 'risk' } }, { handled: { choice: 'REPLY' } }]) {
    const m = b(o);
    assert.ok(!m.segments.includes('Grok 审'), JSON.stringify(o));
    assert.match(m.title, /超过 25 万/);
  }
  assert.doesNotMatch(JSON.stringify(b({ status: 'loading' })) + JSON.stringify(XV.badgeModel({ configured: false, review })), /Grok/);
  for (const r of [null, undefined, RV.reviewOf(post(5000)), RV.reviewOf(post(0))]) assert.deepEqual(b({ review: r }), XV.badgeModel({ configured: true, screen: { level: 'core' }, status: 'idle' }));
  assert.notEqual(b().key, b({ review: RV.reviewOf(post(300001)) }).key, '说明变了徽章会更新');
});

test('战略面板：大号的放在「我的实际选择」前面，其余放在后面；作者名转义；没打开时没有这一段', () => {
  const panel = (review) => XV.renderPanel({ configured: true, screen: {}, facts: { authorHandle: 'big' }, strategy: {}, ai: { ready: true, mode: 'api' }, review });
  const none = panel(null);
  assert.doesNotMatch(none, /回复审核/);
  const at = (html) => html.indexOf('回复审核') < html.indexOf('我的实际选择');
  assert.ok(none.includes('我的实际选择'));
  assert.equal(at(panel(RV.reviewOf(post(300000)))), true);
  assert.equal(at(panel(RV.reviewOf(post(5000)))), false);
  assert.match(panel(RV.reviewOf(post(0))), /作者的粉丝数未知/);
  const xss = panel(RV.reviewOf(reply(80), top(300000, { authorHandle: '<img src=x>' })));
  assert.ok(xss.includes('&lt;img src=x&gt;') && !xss.includes('<img src=x>'));
});

test('粉丝数：认得新版响应的 relationship_counts；这次没给的不盖掉已知的', () => {
  const raw = (user) => ({
    __typename: 'Tweet', rest_id: '1870000000000000001', views: { count: '4200' }, core: { user_results: { result: Object.assign({ rest_id: '9' }, user) } },
    legacy: { id_str: '1870000000000000001', full_text: '正文', created_at: 'Wed Dec 23 06:00:00 +0000 2026', favorite_count: 1, conversation_id_str: '1870000000000000001' },
  });
  const both = (user) => [R.extractTweetResult(raw(user)).authorFollowers, R.extractTweetFacts(raw(user), { now: NOW }).authorFollowers];
  assert.deepEqual(both({ core: { screen_name: 'a' }, relationship_counts: { followers: 300001 } }), [300001, 300001]);
  assert.deepEqual(both({ legacy: { screen_name: 'a', followers_count: 1500 } }), [1500, 1500]);
  assert.deepEqual(both({ core: { screen_name: 'a' }, relationship_counts: {} }), [0, null]);
  const seen = R.mergeSeen({ id: '1', authorFollowers: 300000 }, { id: '1', authorFollowers: 0 }, NOW);
  assert.equal(seen.authorFollowers, 300000);
  assert.equal(R.mergeSeen(seen, { id: '1', authorFollowers: 310000 }, NOW).authorFollowers, 310000);
});

test('接线：在使用者之前加载；没有请求、存储与 AI；提示不进筛查、提示词与缓存', () => {
  const js = JSON.parse(read('manifest.json')).content_scripts.flatMap((c) => c.js);
  const at = (f) => js.indexOf(f);
  assert.ok(at('src/core/reply-review.js') > 0);
  for (const f of ['src/core/prefilter.js', 'src/content/view.js', 'src/content/xcos-view.js', 'src/content/creator-os.js']) assert.ok(at('src/core/reply-review.js') < at(f), f);
  assert.match(read('package.json'), /node --check src\/core\/reply-review\.js/);
  assert.doesNotMatch(read('src/core/reply-review.js'), /fetch\(|XMLHttpRequest|setInterval|setTimeout|chrome\.|sendMessage|Math\.random/);
  assert.doesNotMatch(read('src/core/content-judge.js') + read('src/core/copilot.js') + read('src/background.js'), /replyReview|reply-review/);
  const x = read('src/content/creator-os.js');
  assert.equal(x.match(/reviewFor\(facts\)/g).length, 4, '定义一处，徽章两处，面板一处');
  assert.match(x, /function reviewFor\(facts\) \{\s*if \(!RV \|\| !facts \|\| !engageAcct\(\)\) return null;/);
});
