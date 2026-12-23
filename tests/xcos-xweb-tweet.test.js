'use strict';
/* X 新版网页的推文格式（docs/ARCHITECTURE.md §7.20）：同一条推文用新旧两种格式写，解析结果必须相同。结构取自 X 公开的网页脚本，内容是合成的 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const XT = require('../src/core/xweb-tweet.js');
const R = require('../src/core/radar.js');
const C = require('../src/core/copilot.js');
const S = require('../src/core/store.js');
const PF = require('../src/core/prefilter.js');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const NOW = Date.UTC(2026, 11, 23, 8, 0, 0);
const AT = Date.UTC(2026, 11, 23, 6, 0, 0);
const PHOTO = { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/a.jpg', ext_alt_text: '图' };

/** 一条推文的两种写法 */
function pair(o) {
  const t = Object.assign({ id: '1870000000000000001', handle: 'big', fans: 300001, text: '越南平阳标准厂房租金涨到每平米 5.2 美元 https://t.co/abc', counts: { favorite_count: 700, reply_count: 70, retweet_count: 140, quote_count: 3, bookmark_count: 170 }, urls: [{ expanded_url: 'https://example.com/a' }], media: [PHOTO] }, o);
  const user = { __typename: 'User', rest_id: '91', avatar: { image_url: 'https://pbs.twimg.com/profile_images/a.jpg' } };
  const base = { __typename: 'Tweet', rest_id: t.id, views: { count: '34000' } };
  const quote = t.quote && pair(t.quote);
  const repost = t.repost && pair(t.repost);
  const before = Object.assign({}, base, {
    core: { user_results: { result: Object.assign({}, user, { is_blue_verified: true, legacy: { screen_name: t.handle, name: '大号', followers_count: t.fans } }) } },
    legacy: Object.assign({
      id_str: t.id, full_text: t.text, created_at: 'Wed Dec 23 06:00:00 +0000 2026', lang: 'zh', conversation_id_str: t.conv || t.id,
      entities: { urls: t.urls, media: t.media }, extended_entities: t.media.length ? { media: t.media } : undefined,
    }, t.counts, t.reply ? { in_reply_to_status_id_str: t.reply, in_reply_to_user_id_str: '92', in_reply_to_screen_name: 'starter' } : {},
    quote ? { quoted_status_id_str: t.quote.id, is_quote_status: true } : {}, repost ? { retweeted_status_result: { result: repost.before } } : {}),
  }, quote ? { quoted_status_result: { result: quote.before } } : {});
  const after = Object.assign({}, base, {
    core: { user_results: { result: Object.assign({}, user, { core: { screen_name: t.handle, name: '大号' }, relationship_counts: { followers: t.fans, following: 1 }, verification: { is_blue_verified: true } }) } },
    details: { full_text: t.text, created_at_ms: AT }, counts: t.counts, url_entities: t.urls, media_entities2: t.media,
    reply_to_results: t.reply ? { rest_id: t.reply, __typename: 'TweetResults' } : null,
    reply_to_user_results: t.reply ? { rest_id: '92', result: { __typename: 'User', rest_id: '92', core: { screen_name: 'starter' } } } : null,
    quoted_tweet_results: quote ? { rest_id: t.quote.id, result: quote.after } : null,
    legacy: { lang: 'zh', conversation_id_str: t.conv || t.id, retweeted_status_results: repost ? { rest_id: t.repost.id, result: repost.after } : null },
  });
  return { before, after };
}
const QUOTE = { id: '1869000000000000002', handle: 'quoted', text: '被引用的那条', fans: 500, media: [], urls: [] };
const CASES = {
  普通: {}, 回复: { reply: '1869000000000000009', conv: '1869000000000000003' }, 引用: { quote: QUOTE }, 转推: { text: 'RT @quoted: 被转的那条', repost: QUOTE, media: [], urls: [] },
  视频: { media: [{ type: 'video', media_url_https: 'https://pbs.twimg.com/v.jpg' }] }, 纯文字: { media: [], urls: [] }, 缺计数: { counts: { favorite_count: 5 } },
};
const entry = (tw, promoted) => ({ entry_id: 'x', content: { __typename: 'TimelineTimelineItem', itemContent: Object.assign({ __typename: 'TimelineTweet', tweet_results: { result: tw } }, promoted ? { promotedMetadata: { impression_id: '1' } } : {}) } });
const home = (...entries) => ({ data: { home: { home_timeline_urt: { instructions: [{ __typename: 'TimelineAddEntries', entries }] } } } });

test('同一条推文，新旧两种格式解析出来完全相同：普通、回复、引用、转推、视频、纯文字、缺计数', () => {
  for (const [name, o] of Object.entries(CASES)) {
    const { before, after } = pair(o);
    const same = (f) => assert.deepEqual(f(after), f(before), name);
    same((t) => R.extractTweetResult(t));
    same((t) => R.extractTweetFacts(t, { now: NOW }));
    same((t) => R.extractTimelineTweets(home(entry(t))));
    same((t) => R.extractTimelineFacts(home(entry(t)), NOW));
    same((t) => [...C.extractTweetGraphFromJson(home(entry(t))).byId.values()]);
    assert.ok(R.extractTweetResult(after) && R.extractTweetFacts(after), name);
  }
});

test('字段逐项核对：正文、时间、互动数、粉丝数、对话与图片都读得到，没给的计数仍是未知', () => {
  const f = R.extractTweetFacts(pair(CASES['回复']).after, { now: NOW });
  assert.deepEqual([f.text, f.createdAt, f.likes, f.replies, f.authorHandle, f.authorFollowers, f.authorVerified, f.inReplyToStatusId, f.inReplyToHandle, f.conversationId, f.contentKind, f.hasImage, f.hasLink],
    ['越南平阳标准厂房租金涨到每平米 5.2 美元', AT, 700, 70, 'big', 300001, true, '1869000000000000009', 'starter', '1869000000000000003', 'reply', true, true]);
  const missing = R.extractTweetResult(pair(CASES['缺计数']).after);
  assert.deepEqual(missing.missingMetrics, ['retweets', 'replies', 'bookmarks']);
  const noTime = pair().after;
  delete noTime.details.created_at_ms;
  assert.equal(R.extractTweetResult(noTime).createdAt, Number((1870000000000000001n >> 22n) + 1288834974657n), '没给时间时照旧由 ID 推算');
});

test('旧格式原样返回；残缺、空的与已删除的不会误当成推文', () => {
  const { before } = pair();
  assert.equal(XT.legacyOf(before), before.legacy, '同一个对象，没有复制或改动');
  for (const bad of [null, undefined, 1, 'x', {}, { rest_id: '1' }, { details: {} }, { legacy: null }, { rest_id: '1', legacy: { lang: 'zh' } }]) assert.equal(XT.legacyOf(bad).id_str, undefined);
  assert.equal(R.extractTweetFacts({ __typename: 'TweetTombstone', rest_id: '1', details: {} }), null);
  assert.equal(R.extractTweetResult({ rest_id: '1' }), null);
  const t = pair().after;
  const copy = JSON.stringify(t);
  R.extractTweetFacts(t);
  assert.equal(JSON.stringify(t), copy, '不改 X 的响应');
});

test('广告、受限可见的外层与帖子页：广告不进热点并标明，外层拆得开，帖子页的新入口读得到', () => {
  const { after } = pair({ quote: QUOTE });
  assert.deepEqual(R.extractTimelineTweets(home(entry(after, true))), []);
  const ads = R.extractTimelineFacts(home(entry(after, true)), NOW);
  assert.deepEqual(ads.map((f) => [f.id, f.isPromoted]), [[after.rest_id, true], [QUOTE.id, false]], '广告里引用的帖子不算广告');
  const wrapped = { __typename: 'TweetWithVisibilityResults', tweet: after };
  assert.equal(R.extractTimelineTweets(home(entry(wrapped)))[0].id, after.rest_id);
  const page = { data: { tweet_result_by_rest_id: { rest_id: after.rest_id, result: after } } };
  assert.ok(R.extractTimelineTweets(page).some((t) => t.id === after.rest_id));
  assert.ok(R.extractTimelineFacts(page, NOW).some((f) => f.id === after.rest_id));
  assert.equal(C.extractTweetGraphFromJson(page).byId.get(after.rest_id).text, '越南平阳标准厂房租金涨到每平米 5.2 美元');
});

test('新版时间线能进「热点」并得到与旧版相同的初筛分与次序', () => {
  const run = (k) => {
    const a = S.emptyAccount('GuanZhu');
    PF.savePrefs(a, { enabled: true, core: '越南' });
    const list = Array.from({ length: 12 }, (_, i) => pair({ id: String(1870000000000000100n + BigInt(i)), handle: `u${i}`, fans: i % 2 ? 300001 : 500, text: `${i % 3 ? '越南' : ''}${Array.from({ length: 34 }, (_, j) => String.fromCharCode(0x4e00 + ((i * 977 + j * j * 131 + j * 17) % 9000))).join('')}`, counts: { favorite_count: 100 + i * 40, reply_count: 9, retweet_count: 20, bookmark_count: 30 } })[k]);
    S.mergeRadarData(a, R.extractTimelineTweets(home(...list.map((t) => entry(t)))), NOW);
    return PF.buildView(a, NOW).ranked.map((c) => [c.id, c.prefilterScore, c.review.level]);
  };
  assert.equal(run('after').length, 12);
  assert.deepEqual(run('after'), run('before'));
});

/** 在沙盒里运行 net-tap.js，返回它转发的消息 */
async function tap(names) {
  const posted = [];
  const listeners = [];
  const win = {
    location: { origin: 'https://x.com', pathname: '/home', href: 'https://x.com/home' }, document: { cookie: 'ct0=t;' }, history: { pushState() {}, replaceState() {} }, performance: { getEntriesByType: () => [] },
    Request: function () {}, Headers: class { get() { return null; } forEach() {} }, XMLHttpRequest: { prototype: { open() {}, setRequestHeader() {}, send() {} } },
    addEventListener(type, fn) { if (type === 'message') listeners.push(fn); },
    postMessage(msg) { posted.push(msg); if (msg.source === 'xguru:tap-ready') listeners.forEach((fn) => fn({ source: win, data: { source: 'xguru:ready' } })); },
    calls: [],
    fetch: async (url) => { win.calls.push(url); return { ok: true, status: 200, headers: new win.Headers(), clone() { return this; }, text: async () => '{"ok":true}' }; },
  };
  win.window = win;
  vm.runInContext(read('src/page/net-tap.js'), vm.createContext(Object.assign({}, win, { window: win, URL, URLSearchParams, btoa, setTimeout: () => 1, clearTimeout() {} })));
  for (const n of names) await win.fetch(`https://x.com/i/api/graphql/q1/${n}?variables=%7B%7D`, { method: 'GET' });
  await new Promise((r) => { setTimeout(r, 15); });
  return { calls: win.calls, seen: posted.filter((m) => /capture$/.test(m.source || '') && m.op).map((m) => [m.op, Boolean(m.tpl)]) };
}

test('新版改了名的查询也接得到；只读页面自己的响应，不多发请求，不存成自动刷新的模板', async () => {
  const names = ['HomeLatestTimelineQuery', 'ListTimeline', 'SearchByRawQuery', 'UserRepliesTimeline', 'BookmarkTimeline', 'CachedFocalTweetQuery', 'HomeTimeline', 'HomeLatestTimeline', 'TweetDetail'];
  const { calls, seen } = await tap(names);
  assert.equal(calls.length, names.length, '没有额外请求');
  assert.deepEqual(seen, [['HomeLatestTimeline', false], ['ListLatestTweetsTimeline', false], ['SearchTimeline', false], ['UserTweetsAndReplies', false], ['Bookmarks', false], ['TweetResultByRestId', false],
    ['HomeTimeline', true], ['HomeLatestTimeline', true], ['TweetDetail', true]]);
});

test('接线：新模块在使用者之前加载，进了检查脚本，没有请求与存储', () => {
  const js = JSON.parse(read('manifest.json')).content_scripts.flatMap((c) => c.js);
  const at = (f) => js.indexOf(f);
  assert.ok(at('src/core/xweb-tweet.js') > 0 && at('src/core/xweb-tweet.js') < at('src/core/radar.js') && at('src/core/xweb-tweet.js') < at('src/core/copilot.js'));
  assert.match(read('package.json'), /node --check src\/core\/xweb-tweet\.js/);
  assert.doesNotMatch(read('src/core/xweb-tweet.js'), /fetch\(|XMLHttpRequest|setInterval|setTimeout|chrome\.|sendMessage/);
});
