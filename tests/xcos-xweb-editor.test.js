'use strict';
/* X Creator OS · 「填入」认得 X 新版网页的编辑器（原生 textarea，src/content/share.js） */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const Share = require('../src/content/share.js');
const QT = require('../src/content/xcos-quote.js');
const FT = require('../src/content/xcos-fill.js');
const C = require('../src/core/copilot.js');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const FAST = { textPasteTimeout: 50, textFallbackTimeout: 50, textInterval: 8, textStableMatches: 2, editorTimeout: 200 };

/* ---------- 只够用的假页面：标签、属性、后代选择器、事件冒泡 ---------- */

class El {
  constructor(tag, attrs, kids) {
    this.tagName = tag.toUpperCase();
    this.attrs = Object.assign({}, attrs);
    this.children = [];
    this.parentElement = null;
    this.on = {};
    this.hidden = false;
    this.disabled = 'disabled' in this.attrs;
    this.readOnly = false;
    this.own = '';
    if (this.tagName === 'TEXTAREA') Object.assign(this, { value: '', selectionStart: 0, selectionEnd: 0 });
    for (const k of kids || []) typeof k === 'string' ? (this.own += k) : this.append(k);
  }
  get isConnected() { let c = this; while (c.parentElement) c = c.parentElement; return c === global.document; }
  get textContent() { return this.own + this.children.map((c) => c.textContent).join(''); }
  append(k) { k.parentElement = this; this.children.push(k); return k; }
  remove() { this.parentElement.children = this.parentElement.children.filter((c) => c !== this); this.parentElement = null; }
  getClientRects() { return this.hidden ? [] : [1]; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  hasAttribute(k) { return k in this.attrs; }
  contains(o) { for (let c = o; c; c = c.parentElement) if (c === this) return true; return false; }
  matchesOne(sel) {
    const m = sel.match(/^([a-z]+)?((?:\[[^\]]+\])*)$/i);
    if (!m) throw new Error('假页面不支持的选择器：' + sel);
    if (m[1] && m[1].toUpperCase() !== this.tagName) return false;
    return (m[2].match(/\[[^\]]+\]/g) || []).every((a) => {
      const [, k, op, v] = a.match(/^\[([\w-]+)(?:([*^]?=)"([^"]*)"(?: i)?)?\]$/);
      const have = this.getAttribute(k);
      if (have == null) return false;
      return !op || (op === '=' ? have === v : (op === '^=' ? have.startsWith(v) : have.includes(v)));
    });
  }
  matches(list) {
    return list.split(',').some((raw) => {
      const chain = raw.trim().split(/\s+(?![^[]*\])/);
      if (!this.matchesOne(chain.pop())) return false;
      let c = this.parentElement;
      while (chain.length) {
        const need = chain.pop();
        while (c && !c.matchesOne(need)) c = c.parentElement;
        if (!c) return false;
        c = c.parentElement;
      }
      return true;
    });
  }
  closest(sel) { for (let c = this; c; c = c.parentElement) if (c.matches(sel)) return c; return null; }
  querySelectorAll(sel) { const out = []; const walk = (e) => e.children.forEach((c) => { if (c.matches(sel)) out.push(c); walk(c); }); walk(this); return out; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  addEventListener(t, fn) { (this.on[t] = this.on[t] || []).push(fn); }
  dispatchEvent(ev) { ev.target = this; for (let c = this; c; c = c.parentElement) (c.on[ev.type] || []).forEach((fn) => fn(ev)); return !ev.defaultPrevented; }
  click() { this.clicks = (this.clicks || 0) + 1; this.dispatchEvent({ type: 'click' }); }
  focus() { global.document.activeElement = this; }
  setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; }
  setRangeText(t, a, b) { this.value = this.value.slice(0, a) + t + this.value.slice(b); this.setSelectionRange(a + t.length, a + t.length); }
}
const h = (tag, attrs, ...kids) => new El(tag, attrs, kids);

function withPage(kids, fn, pathname) {
  const names = ['document', 'window', 'location', 'DataTransfer', 'ClipboardEvent', 'InputEvent'];
  const prev = names.map((k) => Object.getOwnPropertyDescriptor(global, k));
  const opened = [];
  const put = (k, value) => Object.defineProperty(global, k, { configurable: true, writable: true, value });
  class Ev { constructor(type, init) { Object.assign(this, init, { type, defaultPrevented: false }); } preventDefault() { this.defaultPrevented = true; } }
  put('document', new El('document', {}, []));
  put('window', { open: (u) => opened.push(u) });
  put('location', { pathname: pathname || '/home' });
  put('DataTransfer', class { constructor() { this.d = {}; } setData(k, v) { this.d[k] = v; } getData(k) { return this.d[k] || ''; } });
  put('ClipboardEvent', Ev);
  put('InputEvent', Ev);
  global.document.execCommand = () => { throw new Error('新版编辑器不走 execCommand'); };
  kids.forEach((k) => global.document.append(k));
  return Promise.resolve(fn({ opened })).finally(() => names.forEach((k, i) => (prev[i] ? Object.defineProperty(global, k, prev[i]) : delete global[k])));
}

/** v1：正文框自己接住粘贴；v2：粘贴只管文件，文字靠 input 事件进入。log 记下 X 能看到的事件 */
function xEditor(v) {
  const ed = h('textarea', v === 'v1' ? { 'aria-multiline': 'true' } : { 'aria-autocomplete': 'list' });
  ed.log = [];
  ed.addEventListener('paste', (e) => {
    ed.log.push('paste');
    if (v !== 'v1') return;
    e.preventDefault();
    ed.setRangeText(e.clipboardData.getData('text/plain'), ed.selectionStart, ed.selectionEnd, 'end');
  });
  ed.addEventListener('input', (e) => ed.log.push(e.inputType));
  return ed;
}
const xDialog = (v, ed, ...rest) => h('div', { role: 'dialog', 'data-composer': v }, h('div', { 'data-compose-post-id': 'post-0' }, ed), ...rest);

/* ---------- 测试 ---------- */

test('新版两种编辑器都能直接填进去，如实报告为粘贴，不开新标签页', async () => {
  for (const v of ['v1', 'v2']) {
    const ed = xEditor(v);
    await withPage([xDialog(v, ed, h('button', {}, 'Post'))], async ({ opened }) => {
      assert.deepEqual(await Share.fillComposerText('第一行\n第二行', { autoPublish: false, timings: FAST }), { ok: true }, v);
      assert.equal(ed.value, '第一行\n第二行', v);
      assert.deepEqual(ed.log, v === 'v1' ? ['paste'] : ['paste', 'insertFromPaste'], '只有粘贴，没有冒充手动输入');
      assert.deepEqual(opened, []);
      assert.equal(global.document.querySelector('button').clicks, undefined, '不点发布');
    });
  }
});

test('编辑器里已有的文字保留；再填同一份不会重复', async () => {
  for (const v of ['v1', 'v2']) {
    const ed = xEditor(v);
    ed.value = '我先写的。';
    await withPage([xDialog(v, ed)], async () => {
      await Share.fillComposerText('草稿正文', { timings: FAST });
      assert.equal(ed.value, '我先写的。草稿正文', `${v}：光标没动过时接在末尾`);
      assert.deepEqual(await Share.fillComposerText('草稿正文', { timings: FAST }), { ok: true });
      assert.equal(ed.value, '我先写的。草稿正文', v);
      ed.value = '前后';
      ed.setSelectionRange(1, 1);
      await Share.fillComposerText('草稿正文', { timings: FAST });
      assert.equal(ed.value, '前草稿正文后', `${v}：按用户的光标位置`);
    });
  }
});

test('文字变了却对不上时不插第二次，退回原来的做法：打开带草稿的发帖页', async () => {
  const ed = h('textarea', { 'aria-multiline': 'true' });
  let times = 0;
  ed.addEventListener('paste', (e) => { e.preventDefault(); times += 1; ed.value += '被改过'; });
  await withPage([xDialog('v1', ed)], async ({ opened }) => {
    assert.deepEqual(await Share.fillComposerText('草稿正文', { timings: FAST }), { ok: false, intent: true });
    assert.equal(times, 1);
    assert.equal(ed.value, '被改过');
    assert.equal(opened.length, 1);
  });
});

test('只认弹窗里的正文框：首页自带的输入框、图片描述、投票、Grok、只读的都不填', async () => {
  const home = xEditor('v1');
  const alt = h('textarea', { 'aria-label': 'Description' });
  const grok = h('div', { role: 'textbox', contenteditable: 'true' });
  const locked = xEditor('v2');
  locked.readOnly = true;
  await withPage([
    h('main', {}, h('div', { 'data-composer': 'v1' }, home)),
    h('div', { role: 'dialog' }, h('fieldset', { 'data-grok-composer': '' }, grok)),
    h('div', { role: 'dialog', 'data-composer': 'v1' }, alt, h('input', { 'aria-autocomplete': 'list' })),
    xDialog('v2', locked),
  ], async ({ opened }) => {
    assert.equal(Share.composerEditor(), null);
    assert.deepEqual(await Share.fillComposerText('草稿正文', { timings: FAST }), { ok: false, intent: true });
    assert.equal(home.value + alt.value + locked.value + grok.textContent, '');
    assert.equal(opened.length, 1);
  });
});

test('写新帖：点 X 自己的发帖入口，填进打开的弹窗；串帖填光标所在的那条', async () => {
  const home = xEditor('v2');
  const ed = xEditor('v2');
  const second = xEditor('v2');
  const link = h('a', { href: '/compose/post' }, 'Post');
  link.addEventListener('click', () => global.document.append(xDialog('v2', ed, second)));
  await withPage([h('nav', {}, link), h('main', {}, h('div', { 'data-composer': 'v2' }, home))], async () => {
    assert.deepEqual(await Share.fillComposerText('草稿正文', { timings: FAST }), { ok: true });
    assert.equal(link.clicks, 1);
    assert.equal(ed.value, '草稿正文');
    second.focus();
    await Share.fillComposerText('第二条正文', { timings: FAST });
    assert.equal(second.value, '第二条正文');
    assert.equal(ed.value, '草稿正文');
    assert.equal(home.value, '');
  });
});

test('回复：认得新版的回复按钮；不能回复时不点；旧版按钮与兜底不变', async () => {
  const btn = h('button', {}, '3');
  const card = h('article', {}, h('button', { 'data-xguru-write-btn': '1' }), h('span', { 'data-engagement-action': 'reply' }, btn), h('span', { 'data-engagement-action': 'like' }, h('button', {}, '9')));
  const ed = xEditor('v1');
  btn.addEventListener('click', () => global.document.append(xDialog('v1', ed)));
  await withPage([card], async ({ opened }) => {
    assert.equal(Share.findReplyButton(card), btn);
    assert.deepEqual(await Share.fillComposerText('回复正文', { replyToId: '401', replyButton: btn, timings: FAST }), { ok: true });
    assert.equal(ed.value, '回复正文');
    assert.deepEqual(opened, []);
    btn.attrs['aria-disabled'] = 'true';
    assert.equal(Share.findReplyButton(card), null, '限制回复的帖子');
    const old = h('button', { 'data-testid': 'reply' });
    assert.equal(Share.findReplyButton(h('article', {}, h('div', { role: 'group' }, h('button', {}), old))), old);
    const first = h('button', {});
    assert.equal(Share.findReplyButton(h('article', {}, h('div', { role: 'group' }, h('button', { 'data-xguru-write-btn': '1' }), first))), first);
    assert.equal(Share.findReplyButton(null), null);
  });
});

test('帖子页自带的回复框：认得出、直接填；X 换掉整个回复框时只在同一条帖子的页面上改用新的', async () => {
  const style = (e) => ({ display: e.attrs.flex ? 'flex' : 'block', flexDirection: 'row' });
  const make = (v) => {
    const ed = xEditor(v);
    const send = h('button', {}, 'Reply');
    const row = h('div', { flex: '1' }, send);
    return { ed, send, row, box: h('div', { 'data-composer': v }, h('div', {}, h('div', {}, ed), row)) };
  };
  for (const v of ['v1', 'v2']) {
    const a = make(v);
    const main = h('main', {}, a.box);
    await withPage([main], async ({ opened }) => {
      const found = C.findInlineReplyComposerTargets(global.document, style, { pathname: '/someone/status/401' });
      assert.equal(found.length, 1, v);
      assert.equal(found[0].composerContainer, a.box);
      assert.equal(found[0].insertParent, a.row);
      assert.deepEqual(await Share.fillComposerText('回复正文', { replyToId: '401', inlineComposerEl: a.box, timings: FAST }), { ok: true });
      assert.equal(a.ed.value, '回复正文');

      const b = make(v);
      a.box.remove();
      main.append(b.box);
      assert.deepEqual(await Share.fillComposerText('回复正文', { replyToId: '401', inlineComposerEl: a.box, timings: FAST }), { ok: true });
      assert.equal(b.ed.value, '回复正文');
      assert.deepEqual(opened, []);
      b.ed.value = '';
      assert.deepEqual(await Share.fillComposerText('回复正文', { replyToId: '999', inlineComposerEl: a.box, timings: FAST }), { ok: false, intent: true });
      assert.equal(b.ed.value, '', '页面已经是别的帖子：不填进去');
      assert.match(opened[0], /in_reply_to=999/);
    }, '/someone/status/401');
  }
});

test('引用：新版弹窗里看得到原推链接或作者账号才算带上了；正文高亮层与 @ 补全不算', async () => {
  const target = { id: '2001', handle: 'sorenrio', url: 'https://x.com/sorenrio/status/2001' };
  const has = (...rest) => { const ed = xEditor('v1'); return withPage([xDialog('v1', ed, ...rest)], () => QT.hasQuoteCard(ed, target)); };
  assert.equal(await has(h('div', {}, h('span', {}, 'Soren'), h('span', {}, '@SorenRio'))), true);
  assert.equal(await has(h('a', { href: '/sorenrio/status/2001' }, '1h')), true);
  assert.equal(await has(h('a', { href: '/other/status/5' }, '1h'), h('span', {}, '@other')), false);
  assert.equal(await has(h('div', { 'aria-hidden': 'true' }, h('span', {}, '@sorenrio')), h('div', { role: 'listbox' }, h('span', {}, '@sorenrio'))), false);
  assert.equal(await has(), false);
});

test('填好后才放光标、提醒：仍如实报告为粘贴；改开新标签页或自动发布时不调用', async () => {
  for (const v of ['v1', 'v2']) {
    const ed = xEditor(v);
    const post = h('button', {}, 'Post');
    const calls = [];
    const onFilled = (ctx) => { calls.push(ctx); FT.place(ctx.editor, ctx.text, FT.spotOf(ctx.text)); };
    const text = '每平米【待补充：报价】美元';
    await withPage([xDialog(v, ed, post)], async () => {
      assert.deepEqual(await Share.fillComposerText(text, { autoPublish: false, timings: FAST, onFilled }), { ok: true });
      assert.deepEqual([calls.length, calls[0].editor, calls[0].button, calls[0].text, calls[0].quoted], [1, ed, post, text, '']);
      assert.equal(ed.value.slice(ed.selectionStart, ed.selectionEnd), '【待补充：报价】', v);
      assert.deepEqual(ed.log, v === 'v1' ? ['paste'] : ['paste', 'insertFromPaste'], '放光标不算手动输入');
      ed.value = '';
      await Share.fillComposerText('草稿正文', { autoPublish: true, onFilled, timings: Object.assign({ settleBeforeSendMs: 0, buttonInterval: 5, confirmTimeout: 20, confirmInterval: 5 }, FAST) });
      assert.equal(calls.length, 1, '自动发布时不调用');
    });
    await withPage([], async ({ opened }) => {
      assert.deepEqual(await Share.fillComposerText(text, { onFilled, timings: FAST }), { ok: false, intent: true });
      assert.deepEqual([opened.length, calls.length], [1, 1], '开新标签页时不调用');
    });
  }
});

test('接线：报告给 X 的只有粘贴；面板、续写都走同一个填入', () => {
  const share = read('src', 'content', 'share.js');
  assert.deepEqual(share.match(/new InputEvent\([^)]*\)/g), ["new InputEvent('input', { inputType: 'insertFromPaste', data: text, bubbles: true })"]);
  const main = read('src', 'content', 'main.js');
  assert.match(main, /share\.findReplyButton\(ui\.copilot\.replyTargetEl\)/);
  assert.match(main, /fillComposerText\(text, Object\.assign\(\{ autoPublish: false \}, xcosFillOpts\(\)\)\)/);
});
