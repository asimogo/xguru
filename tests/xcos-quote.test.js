'use strict';
/* X Creator OS · 「引用短评」填入 X 时直接引用原推（src/content/xcos-quote.js） */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const QT = require('../src/content/xcos-quote.js');
const Share = require('../src/content/share.js');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const TARGET = { id: '2001', handle: 'sorenrio', url: 'https://x.com/sorenrio/status/2001' };
const panel = (extra, src) => Object.assign({ mode: 'post', templateId: 'quote', generatedTemplateId: 'quote', source: Object.assign({ id: '2001', url: TARGET.url }, src || {}) }, extra || {});

/** 只实现用得到的部分：每个元素自带「选择器 → 结果」 */
function el(attrs, found, extra) {
  const a = attrs || {};
  const f = found || {};
  return Object.assign({
    isConnected: true, hidden: false, clicks: 0, parentElement: null, textContent: '', tagName: 'DIV',
    getClientRects: () => [1],
    getAttribute: (k) => (k in a ? a[k] : null),
    querySelector: (s) => (f[s] || [])[0] || null,
    querySelectorAll: (s) => f[s] || [],
    closest: () => null,
    contains: () => false,
    click() { this.clicks++; },
  }, extra || {});
}
const menuDoc = (items) => el(null, { '[role="menuitem"]': items });

test('哪些草稿会引用原推：引用短评、有原推链接；自由写作、拆解来的、回复与其他写法不引用', () => {
  assert.deepEqual(QT.targetFor(panel()), TARGET);
  assert.deepEqual(QT.targetFor(panel(null, { url: 'https://twitter.com/sorenrio/status/2001?s=20' })), TARGET, '链接统一成 x.com，不带跟踪参数');
  assert.deepEqual(QT.targetFor(panel({ templateId: 'contrarian' })), TARGET, '按正在显示的这份草稿的写法，不按刚点选还没生成的写法');
  for (const cp of [null, panel({ generatedTemplateId: 'contrarian' }), panel({ mode: 'reply' }), panel({ freeWrite: true }), panel({ fromBreakdown: true }), panel(null, { isReply: true }), panel(null, { url: '' }), panel(null, { url: 'https://evil.example/sorenrio/status/2001' }), panel(null, { id: '999' })]) {
    assert.equal(QT.targetFor(cp), null, JSON.stringify(cp));
  }
});

test('菜单里只认「引用」：转推与撤销转推永远不选；不止一个或认不出时不选', () => {
  const repost = el({ 'data-testid': 'retweetConfirm' }, null, { textContent: 'Quote' });
  const undo = el({ 'data-testid': 'unretweetConfirm' }, null, { textContent: '引用' });
  const wrapped = el(null, { '[data-testid="retweetConfirm"], [data-testid="unretweetConfirm"]': [repost] }, { textContent: 'Quote' });
  const quote = el({ href: '/compose/post' }, null, { textContent: 'whatever' });
  assert.equal(QT.findQuoteItem(menuDoc([repost, undo, wrapped])), null);
  assert.equal(QT.findQuoteItem(menuDoc([repost, quote])), quote);
  assert.equal(QT.findQuoteItem(menuDoc([repost, quote, el({ href: '/compose/post' })])), null);
  for (const t of ['引用', 'Quote', ' quote post ', 'Repost as quote']) assert.ok(QT.findQuoteItem(menuDoc([repost, el(null, null, { textContent: t })])), t);
  for (const t of ['View quotes', '查看引用', '转发', 'Repost', 'Undo repost']) assert.equal(QT.findQuoteItem(menuDoc([el(null, null, { textContent: t })])), null, t);
  assert.equal(QT.findQuoteItem(menuDoc([el({ href: '/compose/post' }, null, { hidden: true })])), null);
});

test('引用卡片：看原推链接或作者；别人的卡片不算，正文里提到作者也不算', () => {
  const editorWith = (cards, dialogExtra) => el(null, null, { closest: () => el(null, { '[data-testid="attachments"], article, [role="article"]': cards }, dialogExtra) });
  const link = (href) => ({ 'a[href*="/status/"]': [el({ href })] });
  assert.equal(QT.hasQuoteCard(editorWith([el(null, link('/sorenrio/status/2001'))]), TARGET), true);
  assert.equal(QT.hasQuoteCard(editorWith([el(null, link('/other/status/5'), { textContent: '@sorenrio' })]), TARGET), false);
  assert.equal(QT.hasQuoteCard(editorWith([el(null, null, { textContent: 'Soren @SorenRio1h' })]), TARGET), true);
  assert.equal(QT.hasQuoteCard(editorWith([el(null, null, { textContent: '@someone' })]), TARGET), false);
  assert.equal(QT.hasQuoteCard(editorWith([], { textContent: '@sorenrio' }), TARGET), false);
  assert.equal(QT.hasQuoteCard(null, TARGET), false);
});

test('原推不在页面上、已开着别的发帖框或菜单时，不点任何按钮', async () => {
  const waitFor = async (fn) => fn();
  assert.equal(await QT.openQuoteComposer(TARGET, { document: el(), composerEditor: () => null, waitFor }), '');
  const other = el(null, null, { closest: () => el() });
  assert.equal(await QT.openQuoteComposer(TARGET, { document: el(), composerEditor: () => other, waitFor }), '');
  const item = el({ href: '/compose/post' });
  assert.equal(await QT.openQuoteComposer(TARGET, { document: menuDoc([item]), composerEditor: () => null, waitFor }), '');
  assert.equal(item.clicks, 0);
});

test('填入：带上卡片时只填正文；打不开引用框或出错时末尾附原推链接；都打不开时开发帖页，正文不重复带链接', async () => {
  const prev = { document: global.document, window: global.window };
  const T = { textInterval: 1, textPasteTimeout: 5, textFallbackTimeout: 5, textStableMatches: 1 };
  const run = async (openQuote, initial) => {
    const editor = initial === undefined ? null : el(null, null, { textContent: initial, focus() {}, dispatchEvent() {} });
    if (editor) editor.closest = () => el();
    global.document = el(null, { '[data-testid="tweetTextarea_0"]': editor ? [editor] : [] });
    const opened = [];
    global.window = { open: (u) => opened.push(u) };
    const r = await Share.fillComposerText('短评', { quoteUrl: TARGET.url, openQuote, autoPublish: false, timings: T });
    return { r, opened };
  };
  try {
    assert.deepEqual((await run(async () => 'card', '短评')).r, { ok: true, quoted: 'card' });
    assert.deepEqual((await run(async () => 'unsure', '短评')).r, { ok: true, quoted: 'unsure' });
    assert.deepEqual((await run(async () => '', `短评\n${TARGET.url}`)).r, { ok: true, quoted: 'link' });
    assert.deepEqual((await run(async () => { throw new Error('x'); }, `短评\n${TARGET.url}`)).r, { ok: true, quoted: 'link' });
    const none = await run(async () => '');
    assert.deepEqual(none.r, { ok: false, intent: true });
    assert.deepEqual(none.opened, [`https://x.com/intent/post?text=${encodeURIComponent('短评')}&url=${encodeURIComponent(TARGET.url)}`]);
  } finally { Object.assign(global, prev); }
});

test('接线：只在 X Creator OS 开启时引用；没确认带上原推时不自动发布；按钮写明「引用到 X」', () => {
  const main = read('src', 'content', 'main.js');
  assert.match(main, /const quote = !isReply && QT && xcosWritingOn\(\) \? QT\.targetFor\(ui\.copilot\) : null;/);
  assert.match(read('src', 'content', 'share.js'), /if \(quoted !== 'card'\) autoPublish = false;/);
  const view = read('src', 'content', 'view.js');
  assert.match(view, /const quoteFill = Boolean\(QT && !isReplyMode && xcosUiOn\(\) && QT\.targetFor\(cp\)\);/);
  assert.match(view, /quoteFill \? L\('引用到 X', 'Quote on X'\)/);
  assert.ok(!/fetch\(|sendMessage|postMessage/.test(read('src', 'content', 'xcos-quote.js')), '不发请求，不走 X 内部接口');
  const js = JSON.parse(read('manifest.json')).content_scripts.flatMap((c) => c.js || []);
  assert.ok(js.indexOf('src/content/xcos-quote.js') > js.indexOf('src/core/copilot.js') && js.indexOf('src/content/xcos-quote.js') < js.indexOf('src/content/main.js'));
  assert.match(read('package.json'), /node --check src\/content\/xcos-quote\.js/);
});
