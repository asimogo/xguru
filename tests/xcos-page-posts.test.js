'use strict';
/* X Creator OS ·「近期我的爆款」：X「内容」页缺的推文，用打开页面时收到的公开浏览量补上 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PP = require('../src/core/page-posts.js');
const S = require('../src/core/store.js');
const R = require('../src/core/radar.js');
const C = require('../src/core/copilot.js');
const XD = require('../src/core/xcos-draft.js');
const I = require('../src/core/xcos-sync-items.js');
const AO = require('../src/core/account-owner.js');
const V = require('../src/content/view.js');
const Share = require('../src/content/share.js');
const Safety = require('../src/core/safety.js');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

const NOW = Date.parse('2026-12-24T03:00:00Z');
const H = 3600000;
const SYNC = NOW - 2 * H;
const seen = (id, views, o) => Object.assign({ id: String(id), authorHandle: 'ArchAsset', authorUserId: '111', views, likes: 3, bookmarks: 1, createdAt: NOW - 5 * H, text: `第 ${id} 条`, media: 'none', isReply: false, isRetweet: false, isArticle: false }, o);
const official = (id, impressions, o) => Object.assign({ id: String(id), kind: 'post', impressions, engagements: 10, text: `正式 ${id}`, createdAt: NOW - 30 * H, likes: 5, replies: 1, reposts: 1, bookmarks: 2, follows: 0, media: 'none', seenAt: SYNC }, o);

function account(posts, pagePosts) {
  const a = S.emptyAccount('ArchAsset');
  a.userId = '111';
  a.posts = posts;
  a.pagePosts = pagePosts || [];
  a.daily = { '2026-12-22': { imp: 1000, impV: 100 }, '2026-12-23': { imp: 1200, impV: 120 } };
  a.updated = { overview: SYNC, content: SYNC, ocr: 0, syncAttempt: SYNC };
  return a;
}
const settings = (o) => Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh', timezone: 'Asia/Shanghai' }, o);
const model = (acct, o) => V.buildModel(acct, settings(o), NOW);
const draw = (m) => { const h = V.render(m, { collapsed: false }); return h.slice(h.indexOf('<div class="tophead">')); };
const POSTS = [official(1, 700), official(2, 300), official(3, 200), official(4, 5000, { kind: 'reply', text: '@a 回复' })];

function withXcos(fn) {
  const had = globalThis.XP;
  globalThis.XP = Object.assign({}, had, { safety: { isLoaded: () => true, getConfig: () => Safety.normalizeConfig(null), allows: () => false } });
  try {
    return fn();
  } finally {
    globalThis.XP = had;
  }
}

test('只收这个账号自己写的：别人的、转帖、太旧的、没有浏览量的、同名不同 ID 的都不算', () => {
  const acct = account([]);
  const got = PP.own([
    seen(1, 474), seen(2, 90, { authorHandle: 'archasset', isReply: true }), seen(3, 80, { isArticle: true, media: 'image' }),
    seen(4, 999, { authorHandle: 'someone' }), seen(5, 999, { isRetweet: true }), seen(6, 999, { createdAt: NOW - 31 * 24 * H }), seen(7, 0), seen(8, 999, { authorUserId: '222' }),
    seen(9, 70, { authorUserId: 'VXNlcjoxMTE=' }), null,
  ], acct, NOW);
  assert.deepEqual(got.map((p) => [p.id, p.kind, p.impressions]), [['1', 'post', 474], ['2', 'reply', 90], ['3', 'article', 80], ['9', 'post', 70]]);
  assert.equal(got[0].seenAt, NOW);
  assert.deepEqual(PP.own([seen(1, 5)], S.emptyAccount(''), NOW), []);
});

test('从 X 主页的响应里能取到自己的推文与浏览量', () => {
  const tweet = { __typename: 'Tweet', rest_id: '2135900000000000001', views: { count: '474' }, core: { user_results: { result: { rest_id: '111', core: { screen_name: 'ArchAsset', name: 'A' }, legacy: {} } } }, legacy: { id_str: '2135900000000000001', full_text: '这两天，你会发现', created_at: new Date(NOW - 5 * H).toString(), favorite_count: 3, retweet_count: 0, reply_count: 1, bookmark_count: 0 } };
  const got = PP.own(R.extractTimelineTweets({ data: { entries: [{ tweet_results: { result: tweet } }] } }), account([]), NOW);
  assert.deepEqual(got.map((p) => [p.id, p.impressions, p.text]), [['2135900000000000001', 474, '这两天，你会发现']]);
});

test('记录：浏览量只升不降，只留 30 天与 300 条；没有新内容时不写', () => {
  const acct = account([]);
  const own = (...t) => PP.own(t, acct, NOW);
  assert.equal(PP.hasNews(acct, own(seen(1, 474))), true);
  PP.merge(acct, own(seen(1, 474)), NOW);
  assert.equal(PP.hasNews(acct, own(seen(1, 474))), false);
  assert.equal(PP.hasNews(acct, own(seen(1, 480))), true);
  PP.merge(acct, own(seen(1, 400)), NOW);
  assert.equal(acct.pagePosts[0].impressions, 474);
  PP.merge(acct, Array.from({ length: 400 }, (_, i) => Object.assign(own(seen(1000 + i, 5))[0], { createdAt: NOW - i * 60000 })), NOW + 26 * 24 * H);
  assert.equal(acct.pagePosts.length, 300);
  PP.merge(acct, [], NOW + 31 * 24 * H);
  assert.equal(acct.pagePosts.length, 0);
});

test('认出账号之前先留着：同一条留最新的，最多 300 条；时间按收到时算；数据还是上一个账号的不算认出', () => {
  const held = new Map();
  PP.hold(held, [seen(1, 474), null, { views: 3 }], NOW - H);
  PP.hold(held, [seen(1, 480), seen(2, 9, { authorHandle: 'asimogo', authorUserId: '222' })], NOW - H / 2);
  assert.deepEqual([...held.keys()], ['1', '2']);
  const acct = account([]);
  assert.deepEqual(PP.own([...held.values()], acct, NOW).map((p) => [p.id, p.impressions, p.seenAt]), [['1', 480, NOW - H / 2]]);
  PP.hold(held, Array.from({ length: 400 }, (_, i) => seen(1000 + i, 5)), NOW);
  assert.equal(held.size, 300);
  assert.ok(held.has('1399') && !held.has('1'));
  assert.equal(PP.isFor(acct, 'archasset'), true);
  assert.equal(PP.isFor(acct, 'asimogo'), false);
  assert.equal(PP.isFor(null, 'asimogo'), false);
  assert.equal(PP.isFor(S.emptyAccount(''), ''), false);
});

test('同一条隔 10 分钟再看到会更新时间，正式数据停在更早时才用得上', () => {
  const acct = account([], PP.own([seen(1, 474)], account([]), NOW));
  assert.equal(PP.hasNews(acct, PP.own([seen(1, 474)], acct, NOW + 9 * 60000)), false);
  assert.equal(PP.hasNews(acct, PP.own([seen(1, 474)], acct, NOW + 11 * 60000)), true);
});

test('榜单：缺的补上；「内容」页刚给过的用正式数字；停在更早的换成页面上更新的', () => {
  const page = PP.own([seen(9, 474), seen(1, 900)], account([]), NOW);
  const acct = account(POSTS, page);
  let b = PP.board(acct);
  assert.deepEqual(b.map((p) => [p.id, p.impressions, Boolean(p.page)]), [['1', 700, false], ['2', 300, false], ['3', 200, false], ['4', 5000, false], ['9', 474, true]]);
  acct.posts = [official(1, 15, { seenAt: SYNC - 3 * H })].concat(POSTS.slice(1));
  b = PP.board(acct);
  assert.deepEqual(b.filter((p) => p.page).map((p) => [p.id, p.impressions, p.text]).sort(), [['1', 900, '正式 1'], ['9', 474, '第 9 条']]);
  assert.equal(b.length, 5, '同一条不重复');
  acct.posts = POSTS.concat(official(9, 480));
  assert.equal(PP.board(acct), acct.posts, '「内容」页给出之后用回正式数字');
  acct.posts = [official(1, 950, { seenAt: SYNC - 3 * H })];
  assert.equal(PP.board(acct).find((p) => p.id === '1').impressions, 950, '页面上的数字不比正式的大时不换');
});

test('面板：补上的一条排进榜单，标「公开浏览量」、互动率「—」，并写明怎么补', () => withXcos(() => {
  const acct = account(POSTS, PP.own([seen(9, 474, { text: '这两天，你会发现<b>' })], account([]), NOW));
  const m = model(acct);
  assert.deepEqual(m.top.map((p) => [p.id, p.page]), [['1', false], ['9', true], ['2', false], ['3', false]]);
  assert.equal(m.top[1].rate, null);
  const html = draw(m);
  assert.match(html, /这两天，你会发现&lt;b&gt;[\s\S]*?<b>474<\/b>\s*<span class="mm">公开浏览量 · 互动 — · 藏 1<\/span>/);
  assert.match(html, /最近一天的可能不全，打开一次<a href="https:\/\/x\.com\/ArchAsset">自己的主页<\/a>可补上；1 条是公开浏览量，没有互动率</);
  assert.match(draw(model(account(POSTS))), /打开一次<a href="https:\/\/x\.com\/ArchAsset">自己的主页<\/a>可补上<\/div>/);
  assert.match(draw(model(acct, { tab: 'reply' })), /https:\/\/x\.com\/ArchAsset\/with_replies/);
  assert.match(draw(model(acct, { lang: 'en' })), /Public views · Eng\. —[\s\S]*/);
}));

test('按互动率排序时不列只有公开浏览量的，并写明有几条', () => withXcos(() => {
  const m = model(account(POSTS, PP.own([seen(9, 474)], account([]), NOW)), { sortBy: 'engagementRate' });
  assert.ok(!m.top.some((p) => p.page));
  assert.match(draw(m), /1 条只有公开浏览量，不参加这个排序/);
}));

test('别的统计不受影响；关闭 X Creator OS 时与原来相同', () => {
  const page = PP.own([seen(9, 474), seen(10, 99999, { isReply: true })], account([]), NOW);
  const pick = (m) => [m.allPosts, m.replyShare, m.exposure, m.trend, m.todayTrace, m.spark];
  withXcos(() => assert.deepEqual(pick(model(account(POSTS, page))), pick(model(account(POSTS)))));
  assert.equal(draw(model(account(POSTS, page))), draw(model(account(POSTS))));
  assert.ok(!draw(model(account(POSTS, page))).includes('top-gap'));
  const a = account(POSTS, page);
  S.mergeContent(a, { handle: 'ArchAsset', userId: '111', posts: [official(9, 480)] }, NOW, 'UTC');
  assert.equal(a.pagePosts.length, 2, '同步「内容」不清掉记录');
  assert.ok(!JSON.stringify(a.postSnaps).includes('"10"'), '不进每日快照');
});

test('爆款公式：写明互动率未知，不编成 0%；发送范围写明有几条；不自动解读', () => withXcos(() => {
  const m = model(account(POSTS, PP.own([seen(9, 474)], account([]), NOW)));
  const zh = C.buildTopFormulaPrompt({ topPosts: m.top, statsFacts: [], kind: 'post', rangeDays: 7, sortBy: 'impressions', lang: 'zh' });
  assert.match(zh, /\[2\] 曝光 474（公开浏览量） \| 互动率 未知 \| 收藏 1/);
  assert.match(zh, /\[1\] 曝光 700 \| 互动率 1\.4% \| 收藏 2/);
  assert.match(C.buildTopFormulaPrompt({ topPosts: m.top, kind: 'post', lang: 'en' }), /\[2\] Views 474 \(public count\) \| Eng unknown/);
  const eng = { id: 'xcos', mode: 'api', aiEnabled: true };
  assert.match(XD.sendScopeText(eng, 'topFormula', { count: 4, page: 1, rangeDays: 7 }), /发布时间（其中 1 条是公开浏览量，没有互动率），/);
  assert.ok(!XD.sendScopeText(eng, 'topFormula', { count: 4, page: 0, rangeDays: 7 }).includes('公开浏览量'));
}));

test('海报的单位跟着来源走；改名时一起接过去；不上传云端', () => {
  assert.match(read('src/content/share.js'), /item\.page \? L\('公开浏览', 'public views'\) : L\('曝光', 'views'\)/);
  assert.ok(Share);
  const page = PP.own([seen(9, 474)], account([]), NOW);
  assert.equal(AO.fillAccount(S.emptyAccount('NewName'), account(POSTS, page)).pagePosts.length, 1);
  const items = I.split({ 'acct:archasset': account(POSTS, page) });
  assert.ok(!JSON.stringify(items).includes('pagePosts') && !JSON.stringify(items).includes('第 9 条'));
  assert.ok(I.ACCT_SKIPPED.pagePosts);
});

test('接线：只读页面已经收到的响应；关闭 X Creator OS、登录已换时不记；没有新请求与权限', () => {
  const main = read('src/content/main.js');
  const fn = (name) => main.slice(main.indexOf(`function ${name}(`), main.indexOf('\n  }\n', main.indexOf(`function ${name}(`)));
  const tl = fn('ingestTimeline');
  assert.match(fn('followPageAccount'), /const live = detectHandle\(\);\s*if \(live && live !== handle\) await setHandle\(live, false\);/);
  assert.ok(tl.indexOf('PP.hold(heldTweets') < tl.indexOf('if (!handle || !acct'), '认出账号之前先留着');
  assert.ok(tl.indexOf('if (loginSwitched()) return') < tl.indexOf('fillPagePosts()'));
  assert.match(fn('ingestTweetContextCapture'), /PP\.hold\(heldTweets, tweets, Date\.now\(\)\);\s*await fillPagePosts\(\);/);
  const fill = fn('fillPagePosts');
  assert.match(fill, /if \(!xcosWritingOn\(\)\) \{\s*if \(SAFE && SAFE\.isLoaded\(\)\) heldTweets\.clear\(\);/);
  assert.ok(fill.indexOf('!PP.isFor(acct, handle) || loginSwitched()) return') < fill.indexOf('updateAccount('));
  assert.match(fill, /updateAccount\(handle, \(a\) => \{ PP\.merge\(a, PP\.own\(tweets, a, /, '写入时按要写的那个账号再挑一次');
  assert.match(main, /checkLogin\(\);\s*fillPagePosts\(\);/, '定时检查里补记');
  const js = JSON.parse(read('manifest.json')).content_scripts[1].js;
  assert.ok(js.indexOf('src/core/page-posts.js') >= 0 && js.indexOf('src/core/page-posts.js') < js.indexOf('src/content/view.js'));
  assert.ok(read('package.json').includes('node --check src/core/page-posts.js'));
  assert.ok(!/fetch\(|XMLHttpRequest|chrome\.|sendMessage|postMessage/.test(read('src/core/page-posts.js')));
});
