'use strict';
/*
 * 回复模式的「已关联原帖」：推文详情页的主帖在 findFeedTweetTargets 的第二遍扫描里、排在所有评论之后，
 * 原来按数组下标取「上方的推文」，把主帖下面的评论当成了原帖。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const C = require('../src/core/copilot.js');
const S = require('../src/core/store.js');

/** 带页面位置的推文替身：compareDocumentPosition 按 pos 比较（4 = 在后，2 = 在前） */
function makeTarget(id, author, text, pos) {
  const textNode = { tagName: 'DIV', textContent: text, innerText: text, parentElement: null };
  const container = {
    tagName: 'ARTICLE',
    pos,
    parentElement: null,
    querySelectorAll: (sel) => (sel.includes('tweetText') ? [textNode] : []),
    querySelector: () => null,
    compareDocumentPosition(other) { return other.pos > this.pos ? 4 : other.pos < this.pos ? 2 : 0; },
  };
  textNode.parentElement = container;
  return {
    linkInfo: { id, authorHandle: author, url: `https://x.com/${author}/status/${id}` },
    tweetContainer: container,
    headerRow: { contains: () => false },
    userCol: { querySelectorAll: () => [] },
    timeEl: null,
  };
}

const acct = S.emptyAccount('asimogo');

test('根帖详情页：主帖排在评论之后时，不把下面的评论当成原帖', () => {
  const focal = makeTarget('500', 'mrWHHJ', '日本人听好了：对我们中国人来说，饺子是主食。', 1);
  const r1 = makeTarget('601', 'Nim87498316', '哎，我男朋友每一次都三分钟……', 2);
  const r2 = makeTarget('602', 'other', '饺子配米饭也挺好', 3);
  // findFeedTweetTargets 的实际顺序：第一遍扫描到的评论在前，第二遍扫描到的主帖在最后
  const targets = [r1, r2, focal];
  const ctx = C.extractThreadContextFromTargets(focal, targets, acct, { pathname: '/mrWHHJ/status/500' });
  assert.deepEqual(ctx, [], '根帖上方没有推文，没有原帖上下文');
  assert.deepEqual(targets.map((t) => t.linkInfo.id), ['601', '602', '500'], '不改动调用方的数组');
});

test('回复的详情页：只取主帖上方的原帖，不混进下面的评论；回复评论时取到主帖为止', () => {
  const root = makeTarget('400', 'author', '原帖：收纳要跟着动线走。', 1);
  const focal = makeTarget('500', 'me', '同意，玄关最容易忽略。', 2);
  const r1 = makeTarget('601', 'x1', '下面的评论一', 3);
  const r2 = makeTarget('602', 'x2', '下面的评论二', 4);
  const targets = [root, r1, r2, focal];
  const ctx = C.extractThreadContextFromTargets(focal, targets, acct, { pathname: '/me/status/500' });
  assert.deepEqual(ctx.map((x) => x.id), ['400']);
  assert.match(ctx[0].text, /收纳要跟着动线走/);

  const forReply = C.extractThreadContextFromTargets(r2, targets, acct, { pathname: '/me/status/500' });
  assert.deepEqual(forReply.map((x) => x.id), ['400', '500'], '原帖链到主帖为止，不含旁边的其他评论');
});

test('没有页面位置信息时（测试替身）保持原来的顺序', () => {
  const plain = (t) => { delete t.tweetContainer.compareDocumentPosition; return t; };
  const parent = plain(makeTarget('400', 'a', '原帖', 1));
  const focal = plain(makeTarget('500', 'b', '主帖', 2));
  const ctx = C.extractThreadContextFromTargets(focal, [parent, focal], acct, { pathname: '/b/status/500' });
  assert.deepEqual(ctx.map((x) => x.id), ['400']);
});

test('X 的数据表明是根帖时：不退回页面顺序或 TweetDetail 顺序去猜原帖', () => {
  const graph = new Map([
    ['500', { id: '500', authorHandle: 'mrWHHJ', text: '饺子是主食', inReplyToStatusId: '', conversationId: '500' }],
    ['601', { id: '601', authorHandle: 'Nim87498316', text: '评论', inReplyToStatusId: '500', conversationId: '500' }],
  ]);
  const wrongDom = [{ id: '601', authorHandle: 'Nim87498316', text: '评论' }];
  const r = C.resolveThreadContext('500', { graphMap: graph, domAncestors: wrongDom, orderedIds: ['601', '500'] });
  assert.equal(r.isRoot, true);
  assert.deepEqual(r.threadContext, []);

  // 回复：照旧沿 in_reply_to 找到原帖
  const reply = C.resolveThreadContext('601', { graphMap: graph });
  assert.ok(!reply.isRoot);
  assert.deepEqual(reply.threadContext.map((x) => x.id), ['500']);

  // X 的数据里没有这条推文时，照旧用页面上的上下文
  const unknown = C.resolveThreadContext('700', { graphMap: graph, domAncestors: [{ id: '500', authorHandle: 'mrWHHJ', text: '饺子是主食' }] });
  assert.ok(!unknown.isRoot);
  assert.deepEqual(unknown.threadContext.map((x) => x.id), ['500']);
});

test('写稿面板：根帖清掉猜出来的上下文，也不为它另外请求 TweetDetail', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'content', 'main.js'), 'utf8');
  const apply = main.slice(main.indexOf('function applyResolvedThreadToSource'), main.indexOf('async function ensureReplyThreadContext'));
  assert.match(apply, /else if \(resolved\.isRoot\) \{[\s\S]*src\.threadContext = \[\];/);
  const ensure = main.slice(main.indexOf('async function ensureReplyThreadContext'), main.indexOf('function renderCopilotUi'));
  const stop = ensure.indexOf('syncResolved && syncResolved.isRoot');
  assert.ok(stop > 0 && stop < ensure.indexOf('requestTweetContextFromTap'), '根帖在请求 TweetDetail 之前就结束');
});
