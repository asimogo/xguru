'use strict';

/* 通知页显示被回复的原帖（参照上游商店版 0.1.35 的同名功能）：只用本页已收到的推文与本机已同步的本账号帖子 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const P = require('../src/core/xcos-reply-parent.js');
const XV = require('../src/content/xcos-view.js');

const ROOT = path.join(__dirname, '..');

const reply = (extra) => Object.assign({ id: '300', authorHandle: 'fan', text: '说得好', inReplyToStatusId: '200', inReplyToHandle: 'ArchAsset', isRetweet: false, isPromoted: false }, extra || {});
const lookupOf = (facts, posts) => ({
  facts: (id) => (facts || {})[id] || null,
  ownPost: (id) => (posts || {})[id] || null,
});

test('原帖来自本页已收到的推文：作者、链接、去掉 t.co 短链、图片与视频标记', () => {
  const facts = { 200: { id: '200', authorHandle: 'bob', text: '原帖第一句\n第二句 https://t.co/AbC123', hasImage: true, media: [{ type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg' }] } };
  const p = P.parentFor(reply(), lookupOf(facts), { selfHandle: 'ArchAsset' });
  assert.deepEqual(p, { id: '200', url: 'https://x.com/bob/status/200', authorHandle: 'bob', mine: false, isArticle: false, text: '原帖第一句 第二句', media: 'image', source: 'page' });
  const v = P.parentFor(reply(), lookupOf({ 200: { id: '200', authorHandle: 'ArchAsset', text: '', hasVideo: true } }), { selfHandle: 'archasset' });
  assert.equal(v.mine, true);
  assert.equal(v.media, 'video');
  assert.equal(v.text, '');
});

test('原帖来自本账号已同步的帖子：作者是当前账号；文章带标题；本页数据优先', () => {
  const posts = { 200: { id: '200', kind: 'post', text: '我自己的帖子', media: 'none' } };
  const p = P.parentFor(reply(), lookupOf({}, posts), { selfHandle: 'ArchAsset' });
  assert.deepEqual(p, { id: '200', url: 'https://x.com/ArchAsset/status/200', authorHandle: 'ArchAsset', mine: true, isArticle: false, text: '我自己的帖子', media: '', source: 'synced' });
  const art = P.parentFor(reply(), lookupOf({}, { 200: { id: '200', kind: 'article', text: '摘要', title: '文章标题', articleId: '9', media: 'image' } }), { selfHandle: 'ArchAsset' });
  assert.equal(art.isArticle, true);
  assert.equal(art.text, '文章标题 — 摘要');
  assert.equal(art.media, 'image');
  const both = P.parentFor(reply(), lookupOf({ 200: { id: '200', authorHandle: 'ArchAsset', text: '本页读到的全文' } }, posts), { selfHandle: 'ArchAsset' });
  assert.equal(both.text, '本页读到的全文');
  assert.equal(both.source, 'page');
});

test('找不到或不该显示时返回 null', () => {
  const facts = { 200: { id: '200', authorHandle: 'bob', text: '原帖' } };
  assert.equal(P.parentFor(reply(), lookupOf({}), { selfHandle: 'ArchAsset' }), null, '原帖不在本页也没同步：不显示、不请求');
  assert.equal(P.parentFor(reply({ inReplyToStatusId: null }), lookupOf(facts)), null, '不是回复');
  assert.equal(P.parentFor(reply({ inReplyToStatusId: '200x' }), lookupOf(facts)), null);
  assert.equal(P.parentFor(reply({ id: '200' }), lookupOf(facts)), null, '指向自己');
  assert.equal(P.parentFor(reply({ isRetweet: true }), lookupOf(facts)), null);
  assert.equal(P.parentFor(reply({ isPromoted: true }), lookupOf(facts)), null);
  assert.equal(P.parentFor(reply(), lookupOf({ 200: { id: '201', authorHandle: 'bob', text: 'x' } })), null, 'ID 对不上');
  assert.equal(P.parentFor(reply(), lookupOf({ 200: { id: '200', authorHandle: 'bob', text: 'x', isRetweet: true } })), null, '原帖是转帖');
  assert.equal(P.parentFor(reply(), lookupOf({ 200: { id: '200', authorHandle: 'bob', text: '  https://t.co/a  ' } })), null, '没有文字也没有媒体');
  assert.equal(P.parentFor(null, lookupOf(facts)), null);
});

test('账号名不合法时改用 i/web 链接；文字最多 280 字；渲染键随内容与主题变化', () => {
  const p = P.parentFor(reply({ inReplyToHandle: 'bad name' }), lookupOf({ 200: { id: '200', authorHandle: 'x"><img', text: 'a'.repeat(400) } }));
  assert.equal(p.authorHandle, '');
  assert.equal(p.url, 'https://x.com/i/web/status/200');
  assert.equal(p.text.length, 280);
  assert.ok(p.text.endsWith('…'));
  const fromReply = P.parentFor(reply(), lookupOf({ 200: { id: '200', text: '无作者' } }));
  assert.equal(fromReply.authorHandle, 'ArchAsset', '没有作者时用回复里的「回复 @」');
  assert.notEqual(P.parentKey(p, false), P.parentKey(p, true));
  assert.notEqual(P.parentKey(p, false), P.parentKey(Object.assign({}, p, { text: 'b' }), false));
  assert.equal(P.parentKey(null), '');
});

test('渲染：整行是指向原帖的链接（新标签页），文字转义；只接受 https://x.com/ 链接', () => {
  const html = XV.renderReplyParent({ id: '200', url: 'https://x.com/bob/status/200', authorHandle: 'bob', mine: false, isArticle: false, text: '<img src=x onerror=alert(1)>', media: 'image' });
  assert.ok(html.startsWith('<a class="rp" href="https://x.com/bob/status/200" target="_blank" rel="noopener noreferrer"'));
  assert.ok(html.includes('回复了 @bob 的帖子 · 含图片'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;') && !html.includes('<img'));
  const mine = XV.renderReplyParent({ id: '200', url: 'https://x.com/ArchAsset/status/200', authorHandle: 'ArchAsset', mine: true, isArticle: true, text: '标题', media: '' });
  assert.ok(mine.includes('回复了你的文章'));
  const mediaOnly = XV.renderReplyParent({ id: '200', url: 'https://x.com/i/web/status/200', authorHandle: '', text: '', media: 'video' });
  assert.ok(mediaOnly.includes('回复了帖子 · 含视频') && mediaOnly.includes('［视频］'));
  assert.equal(XV.renderReplyParent({ id: '200', url: 'javascript:alert(1)', text: 'x' }), '');
  assert.equal(XV.renderReplyParent(null), '');
  assert.ok(XV.REPLY_PARENT_CSS.includes('-webkit-line-clamp: 2'));
});

test('接线：只在通知页，挂在徽章扫描之后；不请求、不写存储；点击不触发 X 的整行跳转；本账号帖子只读副本', () => {
  const co = fs.readFileSync(path.join(ROOT, 'src/content/creator-os.js'), 'utf8');
  assert.ok(co.includes("const NOTIFICATIONS_RE = /^\\/notifications(\\/|$)/;"));
  assert.match(co, /while \(targetsById\.size > TARGETS_MAX\)[^\n]*\n\s+\}\n\s+decorateReplyParents\(targets, now\);/);
  assert.match(co, /function decorateReplyParents\(targets, now\) \{\s*if \(!XRP \|\| !NOTIFICATIONS_RE\.test\(location\.pathname\)\) \{/);
  assert.ok(co.includes("document.querySelectorAll('[data-xcos-badge]').forEach((el) => el.remove());\n    clearReplyParents();"), '关闭 X Creator OS 时一起移除');
  assert.ok(co.includes("for (const type of ['click', 'auxclick', 'pointerdown', 'mousedown', 'mouseup', 'keydown']) {"));
  assert.equal((co.match(/attachShadow\(\{ mode: 'closed' \}\)/g) || []).length, 2);
  const mod = fs.readFileSync(path.join(ROOT, 'src/core/xcos-reply-parent.js'), 'utf8');
  assert.ok(!/\bfetch\(|XMLHttpRequest|chrome\.|sendMessage|document\./.test(mod));
  const main = fs.readFileSync(path.join(ROOT, 'src/content/main.js'), 'utf8');
  assert.ok(main.includes('getOwnPost: (id) => ownPostById(id),'));
  assert.ok(main.includes("return p ? { id: String(p.id), kind: p.kind, text: p.text || '', title: p.title || '', articleId: p.articleId || '', media: p.media || 'none' } : null;"));
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const js = manifest.content_scripts.find((c) => c.js.includes('src/content/creator-os.js')).js;
  const i = js.indexOf('src/core/xcos-reply-parent.js');
  assert.ok(i >= 0 && i < js.indexOf('src/content/creator-os.js'));
});
