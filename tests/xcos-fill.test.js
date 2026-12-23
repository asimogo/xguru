'use strict';
/* X Creator OS ·「填入」之后的光标定位与提醒（src/content/xcos-fill.js） */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const F = require('../src/content/xcos-fill.js');
const G = require('../src/core/growth.js');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const cut = (text) => { const s = F.spotOf(text); return text.slice(s.start, s.end); };
const upTo = (text) => text.slice(0, F.spotOf(text).start);

/** 只够用的 textarea：focus 与选区 */
const area = (value) => ({
  tagName: 'TEXTAREA', value, isConnected: true, selectionStart: 0, selectionEnd: 0, events: [],
  focus() { this.events.push('focus'); },
  setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; },
  dispatchEvent(e) { this.events.push(e.type); },
});
/** 只够用的 contenteditable：几段文字节点 */
function editable(parts) {
  const nodes = parts.map((data) => ({ data }));
  const sel = { setBaseAndExtent(a, i, b, j) { Object.assign(this, { anchorNode: a, anchorOffset: i, focusNode: b, focusOffset: j }); } };
  const el = {
    tagName: 'DIV', isConnected: true, textContent: parts.join(''), focused: 0,
    closest() { return this; }, focus() { this.focused += 1; },
    ownerDocument: { getSelection: () => sel, createTreeWalker: () => { let i = 0; return { nextNode: () => nodes[i++] || null }; } },
  };
  return { el, nodes, sel };
}

test('位置：有【待补充】时选中第一处整个标记；没有时在正文末尾', () => {
  assert.equal(cut('平阳厂房每平米【待补充：你见过的报价】美元，含不含管理费？'), '【待补充：你见过的报价】');
  assert.equal(cut('A【待查】B【待補充：面積】C'), '【待查】');
  assert.equal(F.spotOf('A【待查】B【待補充：面積】C').marks, 2);
  assert.equal(cut('costs [VERIFY: price] per sqm'), '[VERIFY: price]');
  assert.equal(cut('价格【待补充：没有右括号\n下一行'), '【待补充：没有右括号', '缺右括号时只到行尾');
  assert.deepEqual(F.spotOf('第一行\n第二行  \n'), { start: 7, end: 7, marks: 0 });
  assert.deepEqual(F.spotOf('【重点】已经核实'), { start: 8, end: 8, marks: 0 }, '普通的方括号不算');
});

test('位置：结尾只有话题标签或链接的行，停在它们前面；正文行里的标签与链接不算', () => {
  assert.equal(upTo('短评正文\nhttps://x.com/a/status/1'), '短评正文');
  assert.equal(upTo('短评正文\n\n#越南 #工业地产\nhttps://x.com/a/status/1'), '短评正文');
  assert.equal(upTo('短评正文 #越南'), '短评正文 #越南');
  assert.equal(upTo('原文见 https://x.com/a'), '原文见 https://x.com/a');
  assert.equal(upTo('第一条\n#1 先看租约'), '第一条\n#1 先看租约');
  assert.equal(upTo('#只有标签'), '#只有标签');
  const long = `正文\n${'#a'.repeat(20000)}！ 尾`;
  const t = Date.now();
  F.spotOf(long);
  assert.ok(Date.now() - t < 200, '很长的一行也不会卡住');
});

test('放光标：前后已有的文字不算在内；只动光标，不改文字、不发输入事件', () => {
  const text = '第一行\n每平米【待补充：报价】美元';
  const ed = area(`我先写的。${text}后面也有`);
  assert.equal(F.place(ed, text, F.spotOf(text)), true);
  assert.equal(ed.value.slice(ed.selectionStart, ed.selectionEnd), '【待补充：报价】');
  assert.equal(ed.value, `我先写的。${text}后面也有`);
  assert.deepEqual(ed.events, ['focus']);

  const plain = '草稿正文\nhttps://x.com/a/status/1';
  const b = area(`前${plain}`);
  assert.equal(F.place(b, plain, F.spotOf(plain)), true);
  assert.deepEqual([b.selectionStart, b.selectionEnd], [5, 5]);

  const c = area('别的内容');
  assert.equal(F.place(c, text, F.spotOf(text)), false);
  assert.deepEqual([c.selectionStart, c.events.length], [0, 0], '对不上时不动');
  assert.equal(F.place(area(''), '', F.spotOf('')), false);
});

test('放光标：旧版编辑器每行一块、换行与零宽字符不同，也能对上；标记被拆成几段也能选全', () => {
  const text = '第一行\n每平米【待补充：报价】美元👍🏽\n#越南';
  const { el, nodes, sel } = editable(['第一行', '\u200b每平米【待', '补充：报价】', '美元👍🏽', '#越南']);
  assert.equal(F.place(el, text, F.spotOf(text)), true);
  assert.deepEqual([nodes.indexOf(sel.anchorNode), sel.anchorOffset, nodes.indexOf(sel.focusNode), sel.focusOffset], [1, 4, 2, 6]);
  assert.equal(el.focused, 1);
  const plain = '第一行\n美元👍🏽\n#越南';
  const p = editable(['第一行', '美元👍🏽', '#越南']);
  assert.equal(F.place(p.el, plain, F.spotOf(plain)), true);
  assert.deepEqual([p.nodes.indexOf(p.sel.focusNode), p.sel.focusOffset, p.sel.anchorOffset], [1, 6, 6]);
});

test('提醒何时收起：没动时不变；改过一处就收起；还有【待补充】时改为剩下几处；清空或关闭时收起', () => {
  const ed = area('每平米【待补充：报价】美元，空置率【待查】');
  const cur = { seen: ed.value.replace(/\s/g, ''), marks: 2, placed: true };
  assert.equal(F.nextTip(cur, ed), cur);
  ed.value = '每平米 5 美元，空置率【待查】';
  const next = F.nextTip(cur, ed);
  assert.deepEqual([next.marks, next.edited], [1, true]);
  assert.match(F.tipText(next, false), /^还有 1 处【待补充】/);
  ed.value = '每平米 5 美元，空置率 8%';
  assert.equal(F.nextTip(next, ed), null);
  assert.equal(F.nextTip(cur, area('  \n')), null);
  assert.equal(F.nextTip(cur, Object.assign(area('每平米'), { isConnected: false })), null);
});

test('提醒的文字：光标没放好时不说放好了；没确认带上原推时先说；中英文', () => {
  assert.match(F.tipText({ marks: 0, placed: true }, false), /^加一句自己的话再发.*光标已放好.*可能记成粘贴/);
  assert.ok(!/光标/.test(F.tipText({ marks: 0, placed: false }, false)));
  assert.match(F.tipText({ marks: 1, placed: true }, false), /1 处【待补充】，已选中：/);
  assert.match(F.tipText({ marks: 3, placed: true }, false), /3 处【待补充】，已选中第一处/);
  assert.ok(!/选中/.test(F.tipText({ marks: 3, placed: false }, false)));
  assert.match(F.tipText({ marks: 0, placed: true, quoted: 'unsure' }, false), /^先确认带上了原推卡片/);
  assert.ok(!/原推/.test(F.tipText({ marks: 0, placed: true, quoted: 'card' }, false)));
  for (const o of [{ marks: 0, placed: true, quoted: 'unsure' }, { marks: 1, placed: true }, { marks: 2 }, { marks: 2, edited: true }]) assert.ok(!/[\u4e00-\u9fff]/.test(F.tipText(o, true)));
  assert.equal(F.panelNote('已填入', '正文', false), '已填入。发之前加一句自己的话');
  assert.match(F.panelNote('已填入', '【待补充】', false), /换成你自己的内容$/);
  assert.match(F.panelNote('Loaded', 'text', true), /^Loaded\. Add a line/);
});

test('提醒的位置：贴在下方；放不下时到上方；不超出窗口', () => {
  assert.deepEqual(F.tipPos({ left: 200, width: 600, top: 40, bottom: 300 }, 400, 50, 1280, 900), { left: 300, top: 310 });
  assert.equal(F.tipPos({ left: 200, width: 600, top: 500, bottom: 880 }, 400, 50, 1280, 900).top, 440);
  assert.equal(F.tipPos({ left: 0, width: 360, top: 10, bottom: 890 }, 336, 70, 360, 900).top, 8);
  assert.equal(F.tipPos({ left: 0, width: 100, top: 10, bottom: 100 }, 336, 70, 360, 900).left, 12);
});

test('【待补充】的识别与续写共用一份', () => {
  for (const s of ['报价【待查】元', '【待补充：项目面积】', 'costs [VERIFY: price]', '[tbd]', '已核实', '【重点】']) assert.equal(G.pendingFactMarks(s).length > 0, G.hasPendingFactMark(s), s);
});

test('接线：只在 X Creator OS 开启时；填好才调用；没有输入事件、请求与存储；进了清单与检查脚本', () => {
  const src = read('src', 'content', 'xcos-fill.js');
  assert.ok(!/InputEvent|KeyboardEvent|ClipboardEvent|execCommand|dispatchEvent|\.click\(|setRangeText|\.value\s*=[^=]|fetch\(|sendMessage|postMessage|chrome\.|innerHTML/.test(src), '不改文字、不冒充输入、不点按钮、不发请求');
  const main = read('src', 'content', 'main.js');
  assert.match(main, /if \(!FT \|\| !xcosWritingOn\(\)\) return \{\};/);
  assert.match(main, /Object\.assign\(fillOpts, xcosFillOpts\(\)\);/);
  const js = JSON.parse(read('manifest.json')).content_scripts.flatMap((c) => c.js || []);
  const at = (f) => js.indexOf(f);
  assert.ok(at('src/core/growth.js') >= 0 && at('src/core/growth.js') < at('src/content/xcos-fill.js') && at('src/content/xcos-fill.js') < at('src/content/main.js'));
  assert.match(read('package.json'), /node --check src\/content\/xcos-fill\.js/);
});
