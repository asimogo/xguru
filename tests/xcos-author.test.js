'use strict';

/* 作者底细（参照上游商店版 0.1.35 的作者背景卡）：只用页面已经收到的 X 数据 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const A = require('../src/core/xcos-author.js');
const XV = require('../src/content/xcos-view.js');

const ROOT = path.join(__dirname, '..');
const NOW = Date.UTC(2026, 11, 21, 4, 0, 0);
const DAY = 86400000;

// 新版字段（core / relationship_perspectives / location / profile_bio / privacy / verification）
const NEW_STYLE = {
  __typename: 'User',
  rest_id: '2000000000000000001',
  is_blue_verified: true,
  core: { screen_name: 'Alice_AI', name: 'Alice', created_at: new Date(NOW - 40 * DAY).toUTCString() },
  legacy: { followers_count: 52000, friends_count: 800, entities: { url: { urls: [{ url: 'https://t.co/x', expanded_url: 'https://www.alice.dev/blog/' }] } } },
  relationship_perspectives: { following: false, followed_by: true },
  location: { location: '上海' },
  profile_bio: { description: '做 AI 工具 https://t.co/abc', entities: { description: { urls: [{ url: 'https://t.co/abc', display_url: 'alice.dev/tools', expanded_url: 'https://alice.dev/tools' }] } } },
  professional: { category: [{ name: 'Software Company' }] },
  privacy: { protected: false },
  parody_commentary_fan_label: 'Commentary',
};

// 旧版字段（全在 legacy 里）
const OLD_STYLE = {
  rest_id: '12',
  legacy: {
    screen_name: 'oldtimer', name: 'Old Timer', created_at: 'Wed Mar 21 20:50:14 +0000 2007',
    followers_count: 3000, friends_count: 9000, following: true, followed_by: true, verified: false,
    location: 'SF', description: 'hello <b>', protected: true,
  },
};

test('从接口响应中找出用户对象：新旧两种字段都能读，同一账号合并，只带账号名的提及不算', () => {
  const json = {
    data: { home: { timeline: [
      { tweet_results: { result: { __typename: 'Tweet', core: { user_results: { result: NEW_STYLE } }, legacy: { id_str: '1', entities: { user_mentions: [{ screen_name: 'mentioned_only' }] } } } } },
      { tweet_results: { result: { __typename: 'Tweet', core: { user_results: { result: OLD_STYLE } } } } },
      { user: { result: { __typename: 'UserUnavailable', reason: 'Suspended' } } },
      { tweet_results: { result: { __typename: 'Tweet', core: { user_results: { result: { __typename: 'User', rest_id: '2000000000000000001', core: { screen_name: 'alice_ai', name: 'Alice' }, legacy: { followers_count: 52001 } } } } } } },
    ] } },
  };
  const list = A.extractAuthors(json, NOW);
  assert.deepEqual(list.map((a) => a.key).sort(), ['alice_ai', 'oldtimer']);
  const alice = list.find((a) => a.key === 'alice_ai');
  assert.equal(alice.followers, 52001, '同一账号后读到的数字覆盖');
  assert.equal(alice.following, 800, '后读到的对象缺的字段保留');
  assert.equal(alice.followedBy, true);
  assert.equal(alice.isFollowing, false);
  assert.equal(alice.location, '上海');
  assert.equal(alice.website, 'alice.dev/blog');
  assert.equal(alice.bio, '做 AI 工具 alice.dev/tools');
  assert.equal(alice.category, 'Software Company');
  assert.equal(alice.parody, 'Commentary');
  assert.equal(alice.verified, true);
  const old = list.find((a) => a.key === 'oldtimer');
  assert.equal(old.createdAt, Date.parse('Wed Mar 21 20:50:14 +0000 2007'));
  assert.equal(old.protected, true);
  assert.equal(old.isFollowing, true);
});

test('不猜：缺失字段为 null / 空串；网站只接受 http(s)；X 上线前的注册时间不可信', () => {
  const a = A.authorFromUser({ __typename: 'User', rest_id: '5', core: { screen_name: 'bare', name: 'Bare' } }, NOW);
  assert.equal(a.followers, null);
  assert.equal(a.createdAt, null);
  assert.equal(a.isFollowing, null);
  assert.equal(a.verified, null);
  assert.deepEqual(A.authorRows(a, { now: NOW }), []);
  const js = A.authorFromUser({ rest_id: '6', legacy: { screen_name: 'x1', followers_count: 1, entities: { url: { urls: [{ expanded_url: 'javascript:alert(1)' }] } }, created_at: 'Mon Jan 01 00:00:00 +0000 2001' } }, NOW);
  assert.equal(js.website, '');
  assert.equal(js.createdAt, null);
  assert.equal(A.authorFromUser({ __typename: 'User', core: { screen_name: 'bad name!' } }, NOW), null);
});

test('面板的行：粉丝 / 关注、新号、关系、标识、自填地区、简介；作者是自己时不写关系', () => {
  const a = A.authorFromUser(NEW_STYLE, NOW);
  const rows = Object.fromEntries(A.authorRows(a, { now: NOW, selfHandle: 'ArchAsset' }));
  assert.equal(rows['粉丝 / 关注'], '5.2 万 粉丝 · 800 关注');
  assert.match(rows['注册'], /^新号 · 注册 40 天（2026-11）$/);
  assert.equal(rows['关系'], 'ta 关注了你（你没有关注 ta）');
  assert.equal(rows['标识'], '蓝V · 评论账号');
  assert.equal(rows['职业分类'], 'Software Company');
  assert.equal(rows['自填地区'], '上海');
  assert.equal(rows['网站'], 'alice.dev/blog');
  assert.equal(rows['简介'], '做 AI 工具 alice.dev/tools');
  const self = Object.fromEntries(A.authorRows(a, { now: NOW, selfHandle: 'alice_ai' }));
  assert.equal(self['关系'], undefined);

  const old = Object.fromEntries(A.authorRows(A.authorFromUser(OLD_STYLE, NOW), { now: NOW }));
  assert.match(old['注册'], /^2007-03 注册（约 19 年）$/);
  assert.equal(old['关系'], '互相关注');
  assert.equal(old['标识'], '受保护（推文不公开）');

  assert.equal(A.relationText({ isFollowing: false, followedBy: false }), '互不关注');
  // 某一方向未知时只写已知的方向
  assert.equal(A.relationText({ isFollowing: true, followedBy: null }), '你关注了 ta');
  assert.equal(A.relationText({ isFollowing: null, followedBy: true }), 'ta 关注了你');
  assert.equal(A.relationText({ isFollowing: false, followedBy: null }), '你没有关注 ta');
  assert.equal(A.relationText({ isFollowing: true, followedBy: false }), '你关注了 ta（ta 没有关注你）');
  assert.equal(A.relationText({ isFollowing: null, followedBy: null }), '');
  const biz = Object.fromEntries(A.authorRows(Object.assign({}, A.authorFromUser(NEW_STYLE, NOW), { verifiedType: 'Business', parody: '' }), { now: NOW }));
  assert.equal(biz['标识'], '机构认证');
});

test('面板：作者底细单独一块、全部转义；没有资料时不显示', () => {
  const a = A.authorFromUser(Object.assign({}, OLD_STYLE, { legacy: Object.assign({}, OLD_STYLE.legacy, { description: '<img src=x onerror=alert(1)>' }) }), NOW);
  const html = XV.renderAuthor(a, 'ArchAsset', NOW);
  assert.ok(html.includes('作者底细 · @oldtimer'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('不另外请求'));
  assert.equal(XV.renderAuthor(null), '');
  const panel = XV.renderPanel({
    configured: true,
    strategy: { accountHandle: 'ArchAsset', stageLabel: 'A. 冷启动', version: 1 },
    facts: { id: '1', authorHandle: 'oldtimer', contentKind: 'post', source: 'graphql' },
    screen: { level: 'core', matchedTracks: [], flags: [] },
    ai: { ready: false, reason: 'AI 辅助功能已关闭' },
    author: a,
    selfHandle: 'ArchAsset',
    now: NOW,
  });
  assert.ok(panel.indexOf('作者底细') > panel.indexOf('浏览 / 赞 / 回复'), '放在 X 公开数据之后');
  const none = XV.renderPanel({ configured: true, strategy: { accountHandle: 'ArchAsset', stageLabel: 'A', version: 1 }, facts: { id: '1' }, screen: { level: 'core', matchedTracks: [], flags: [] }, ai: { ready: false } });
  assert.ok(!none.includes('作者底细'));
});

test('接线：从每份接口响应中读取，只在内存，不另外请求；脚本顺序在 creator-os 之前', () => {
  const co = fs.readFileSync(path.join(ROOT, 'src/content/creator-os.js'), 'utf8');
  assert.ok(co.includes('const authors = new Map();'));
  assert.match(co, /function ingestJson\(json\) \{\s*const authorList = rememberAuthors\(json, Date\.now\(\)\);/);
  assert.ok(!/authors[\s\S]{0,60}chrome\.storage/.test(co));
  assert.ok(!/AboutAccountQuery/.test(co + fs.readFileSync(path.join(ROOT, 'src/core/xcos-author.js'), 'utf8').replace(/不调用 AboutAccountQuery/, '')));
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const js = manifest.content_scripts.find((c) => c.js.includes('src/content/creator-os.js')).js;
  assert.ok(js.indexOf('src/core/xcos-author.js') >= 0 && js.indexOf('src/core/xcos-author.js') < js.indexOf('src/content/xcos-view.js'));
});
