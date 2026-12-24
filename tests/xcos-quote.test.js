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

test('选题工作台带来的稿：引不引用只看「怎么发」，换哪种写法都一样', () => {
  for (const tpl of ['voice_native', 'contrarian', 'checklist', 'quote', 'coarse_satire']) {
    const style = { templateId: tpl, generatedTemplateId: tpl };
    assert.deepEqual(QT.targetFor(panel(Object.assign({ sendAs: 'quote' }, style))), TARGET, tpl);
    for (const sendAs of ['reply', 'post']) assert.equal(QT.targetFor(panel(Object.assign({ sendAs }, style))), null, `${sendAs} ${tpl}`);
  }
  assert.deepEqual(QT.targetFor(panel({ sendAs: 'quote', freeWrite: true })), TARGET, '接回来时没有原文，链接还在就能引用');
  assert.deepEqual(QT.targetFor(panel({ sendAs: 'evil' })), TARGET, '认不出的当作没有');
});

test('面板上「怎么发」单独一行：换写法时按钮与标题不变，「引用短评」改叫短评；别的入口没有这一行', () => {
  const V = require('../src/content/view.js');
  const S = require('../src/core/store.js');
  const before = globalThis.XP;
  globalThis.XP = Object.assign({}, before, { xcosQuote: QT, opportunity: require('../src/core/xcos-opportunity.js'), safety: { isLoaded: () => true, allows: () => false, getConfig: () => ({ enabled: true, ai: { enabled: true, mode: 'api' } }) } });
  try {
    V.setLang('zh');
    const m = V.buildModel(S.emptyAccount('my_account'), Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh' }), Date.UTC(2026, 11, 22));
    const draw = (cp) => { const r = V.renderCopilotParts(m, { copilot: Object.assign({ open: true, mode: 'post', source: { id: '2001', url: TARGET.url, authorHandle: 'sorenrio', text: '原推' }, drafts: ['一稿'], draftIdx: 0, text: '一稿' }, cp) }); return r.headHtml + r.mainHtml; };
    const label = { reply: '填入回复', quote: '引用到 X', post: '填入到 X' };
    for (const sendAs of Object.keys(label)) for (const tpl of ['contrarian', 'checklist', 'quote']) {
      const html = draw({ sendAs, templateId: tpl, generatedTemplateId: tpl });
      assert.match(html, new RegExp(`data-act="copilot-fill"[^>]*>${label[sendAs]}<`), `${sendAs} ${tpl}`);
      assert.match(html, new RegExp(`data-v="${sendAs}" aria-pressed="true"`));
      assert.equal((html.match(/data-act="copilot-send"/g) || []).length, 3);
      assert.ok(html.includes('>短评<') && !html.includes('引用短评'));
      assert.match(html, { reply: /写好了，回复 @sorenrio/, quote: /写好了，引用 @sorenrio/, post: /写好了，从 @sorenrio 这条写一条新帖/ }[sendAs]);
    }
    const hint = draw({ sendAs: 'post', templateId: 'contrarian', drafts: [], text: '', research: { how: { as: 'reply', why: '讨论<还热>', also: [] } } });
    assert.match(hint, /AI 建议回复原帖：讨论&lt;还热&gt;/);
    for (const cp of [{ templateId: 'quote', generatedTemplateId: 'quote' }, { mode: 'reply', sendAs: 'quote', templateId: 'witty', generatedTemplateId: 'witty' }]) assert.doesNotMatch(draw(cp), /copilot-send|>短评</, '普通入口照旧');
  } finally { globalThis.XP = before; }
});

test('接线：换写法的处理里不碰怎么发；要引用却没有原帖链接时停下，不会变成一条新帖', () => {
  const main = read('src', 'content', 'main.js');
  const tpl = main.slice(main.indexOf("} else if (act === 'copilot-tpl') {"), main.indexOf("} else if (act === 'copilot-send') {"));
  assert.ok(tpl.length > 200 && !/sendAs/.test(tpl));
  assert.match(main, /if \(sendAs === 'quote' && !quote\) \{[^\n]*\n[\s\S]{0,400}?return;/);
  assert.match(main, /const isReply = sendAs \? sendAs === 'reply' : /);
  for (const re of [/sendAs: entry\.sendAs \|\| ''/, /sendAs: C\.sendAsOf\(old\)/]) assert.match(main, re, '接回与重新写时还记着');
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

test('怎么发改了、上一次的编辑框还开着：不往里填；同一份稿同一种发法可以接着填', () => {
  const box = el(); const editor = el(null, null, { closest: () => box });
  assert.equal(QT.otherBox(null, 'post:'), false, '没有开着的框');
  assert.equal(QT.otherBox(editor, 'reply:1'), true, '不是从这里打开的，分不清是回复还是新帖');
  QT.markBox(editor, 'reply:1');
  assert.equal(QT.otherBox(editor, 'reply:1'), false);
  for (const key of ['post:', 'quote:1', 'reply:2']) assert.equal(QT.otherBox(editor, key), true, key);
  assert.equal(QT.otherBox(editor, ''), false, '平时的入口没有「怎么发」，照旧');
  const inline = el(null, null, { closest: () => null });
  assert.equal(QT.otherBox(inline, 'post:'), false, '帖子页自带的回复框不是弹窗，发新帖不会用到它');
  const main = read('src', 'content', 'main.js');
  const at = (t) => { const i = main.indexOf(t); assert.ok(i > 0, t); return i; };
  assert.ok(at('QT.otherBox(openEditor(), boxKey)') < at('share.fillComposerText(textToFill, fillOpts)'), '先拦再填，「一键发布」也一样');
  assert.ok(at('share.fillComposerText(textToFill, fillOpts)') < at('QT.markBox(openEditor(), boxKey)'));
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
