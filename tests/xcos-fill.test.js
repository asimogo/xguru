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
  const plain = { marks: 0, after: '', lost: false };
  assert.deepEqual(F.spotOf('第一行\n第二行  \n'), { start: 7, end: 7, ...plain });
  assert.deepEqual(F.spotOf('【重点】已经核实'), { start: 8, end: 8, ...plain }, '普通的方括号不算');
});

const LONG = '我覺得這件事，最關鍵的一個細節沒講清楚。\n\n兩個人一起去登記，\n到底是哪種情況？\n\n1，兩個人拿著證件，直接去前台\n\n2，一個人先開好房，晚上又帶人回來\n\n這完全是兩碼事啊！\n\n我就想知道，\n\n老老實實登記，還會拒絕嗎？\n\n這個搞清楚了，再聊到底禁的是啥。\n\n#越南 #酒店';

test('位置：AI 指了接在哪句后面时停在那句后面；不看简繁、引号与标点；只抄半句时算到整句结束', () => {
  const at = (q, text = LONG) => { const s = F.spotOf(text, q); assert.equal(s.start, s.end); return [text.slice(0, s.start).split('\n').pop(), s.after, s.lost]; };
  const hit = ['這完全是兩碼事啊！', '這完全是兩碼事啊！', false];
  for (const q of ['這完全是兩碼事啊！', '这完全是两码事啊', '「這完全是兩碼事」', '**這完全是兩碼事啊！**']) assert.deepEqual(at(q), hit, q);
  assert.deepEqual(at('兩個人一起去登記，到底是哪種情況？'), ['到底是哪種情況？', '到底是哪種情況？', false], '跨行的一句');
  assert.deepEqual(at('2，一個人先開好房，晚上又帶人回來'), ['2，一個人先開好房，晚上又帶人回來', '…個人先開好房，晚上又帶人回來', false], '称呼太长时只留结尾');
  const en = 'Rent is 7.5 USD. "It depends," he said. Ask first!😂 Then sign.\nDone.';
  const upToEn = (q) => en.slice(0, F.spotOf(en, q).start);
  assert.equal(upToEn('rent is 7.5 usd'), 'Rent is 7.5 USD.', '小数点不是句号');
  assert.equal(upToEn('It depends'), 'Rent is 7.5 USD. "It depends," he said.');
  assert.equal(upToEn('Ask first!'), 'Rent is 7.5 USD. "It depends," he said. Ask first!😂', '跟在后面的表情算这句的');
  assert.equal(F.spotOf(en, 'Ask first!').after, '…depends," he said. Ask first!😂', '不从单词中间切开');
  assert.equal(F.spotOf('他说「不行。」然后走了。最后', '他说「不行').start, 7, '后引号算这句的');
});

test('位置：AI 指的那句草稿里没有、有好几处、就是最后一句或在标签里时，停在正文末尾；有【待补充】时先补标记', () => {
  const end = LONG.indexOf('\n\n#越南');
  for (const [q, lost] of [['草稿裡沒有的一句', true], ['兩個人', true], ['啊', true], ['！！', true], ['再聊到底禁的是啥。', false], ['#越南 #酒店', false], ['', false], [null, false], [undefined, false]]) {
    assert.deepEqual(F.spotOf(LONG, q), { start: end, end, marks: 0, after: '', lost }, String(q));
  }
  const s = F.spotOf('先看这句。再看【待查】这句。最后。', '先看这句。');
  assert.deepEqual([s.marks, s.after], [1, '']);
  const t = Date.now();
  F.spotOf(`${'正文'.repeat(6000)}。最后`, '正文');
  F.spotOf(`${'很长的一句。'.repeat(2000)}`, '很长的一句。'.repeat(40));
  assert.ok(Date.now() - t < 1500, '最长的草稿也不卡');
});

test('放光标：停在正文中间时，新版与旧版编辑器都放到那句后面', () => {
  const spot = F.spotOf(LONG, '這完全是兩碼事啊！');
  const a = area(LONG);
  assert.equal(F.place(a, LONG, spot), true);
  assert.deepEqual([a.value.slice(0, a.selectionStart).slice(-9), a.selectionEnd], ['這完全是兩碼事啊！', a.selectionStart]);
  assert.equal(a.value, LONG);
  const lines = LONG.split('\n');
  const { el, nodes, sel } = editable(lines);
  assert.equal(F.place(el, LONG, spot), true);
  assert.deepEqual([nodes.indexOf(sel.focusNode), sel.focusOffset, sel.anchorOffset], [lines.indexOf('這完全是兩碼事啊！'), 9, 9]);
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
  assert.match(F.tipText({ marks: 0, placed: true }, false), /^加一句自己的话再发.*光标已放在正文末尾。.*可能记成粘贴/);
  assert.match(F.tipText({ marks: 0, placed: true, after: '这是两回事。' }, false), /光标已放在「这是两回事。」后面。/);
  assert.match(F.tipText({ marks: 0, placed: true, lost: true }, false), /光标已放在正文末尾。/, '没有带那句时不用提');
  assert.ok(!/光标/.test(F.tipText({ marks: 0, placed: false, after: '这是两回事。' }, false)));
  assert.ok(!/光标/.test(F.tipText({ marks: 0, placed: false }, false)));
  assert.match(F.tipText({ marks: 1, placed: true }, false), /1 处【待补充】，已选中：/);
  assert.match(F.tipText({ marks: 3, placed: true }, false), /3 处【待补充】，已选中第一处/);
  assert.ok(!/选中/.test(F.tipText({ marks: 3, placed: false }, false)));
  assert.match(F.tipText({ marks: 0, placed: true, quoted: 'unsure' }, false), /^先确认带上了原推卡片/);
  assert.ok(!/原推/.test(F.tipText({ marks: 0, placed: true, quoted: 'card' }, false)));
  for (const o of [{ marks: 0, placed: true, quoted: 'unsure' }, { marks: 1, placed: true }, { marks: 2 }, { marks: 2, edited: true }, { marks: 0, placed: true, after: 'x' }]) assert.ok(!/[\u4e00-\u9fff]/.test(F.tipText(o, true)));
  assert.equal(F.panelNote('已填入', '正文', false), '已填入。发之前加一句自己的话');
  assert.match(F.panelNote('已填入', '【待补充】', false), /换成你自己的内容$/);
  assert.match(F.panelNote('Loaded', 'text', true), /^Loaded\. Add a line/);
});

/* ---------- 建议补上的一句 ---------- */

const REPLY = '厂房报价差这么多，多半是管理费算法不同。';
const REFS = ['平阳的厂房每平米报 5 美元，隔壁园区报 7.5 美元，到底差在哪？'];
const use = (s, o) => F.usableAdd(s, Object.assign({ text: REPLY, original: REPLY, refs: REFS }, o));

test('建议的一句：接得上的判断、条件、追问可以显示；外面的引号去掉，句中的引号留着', () => {
  for (const s of ['先问清楚报价含不含消防验收。', '你拿到的 7.5 美元里，电力扩容算在内吗？', '如果是短租，这个差距反而说明不了什么。', 'Ask whether the 7.5 covers fire approval.', '免租期の長さも確認したほうがいい。']) assert.equal(use(s), s);
  assert.equal(use(' 「先问清楚报价含不含消防验收。」 '), '先问清楚报价含不含消防验收。');
  assert.equal(use('先看合同里的「公摊面积」'), '先看合同里的「公摊面积」');
  assert.equal(use('先问清楚\n报价口径。'), '先问清楚 报价口径。');
});

test('建议的一句：编造的数字与亲身经历、空话、标签链接、求互动都不显示', () => {
  const no = (list, why) => { for (const s of list) assert.equal(use(s), '', `${why}：${s}`); };
  no(['这一带的管理费一般在 0.8 美元左右。', '有的园区能差 30%。', '同一条路上能差三倍。', '至少有两成是公摊。', '百分之二十都是公摊。', 'Expect about 20% on top.'], '素材里没有的数字');
  no(['我们去年谈过一个类似的园区。', '我自己也踩过这个坑。', '我客户就遇到这种情况。', '亲测要先看消防。', '我們的項目也是這樣。', 'I have seen this in Binh Duong.', "We've recently tested this.", 'My client had the same issue.'], '说成你的经历');
  no(['你怎么看？', '大家怎麼看這件事？', '学到了，感谢分享！', 'What do you think about this?', 'Great point, thanks!', '期待更多交流。'], '空话');
  no(['详见 https://a.b/c', '先看消防验收 #越南', '问问 @someone 就知道', 'ADD: <一句话>', '评论 888，我发你资料', '先核实【待补充：管理费】', '先看【待核实】的数字'], '不能放的内容');
  no(['', '无', '没有。', 'N/A', '-', '好的', 'x'.repeat(161), null, undefined, 42], '没有内容、过短或过长');
  assert.equal(use('有的园区能差 30%。', { refs: REFS.concat('我想说差 30% 的情况') }), '有的园区能差 30%。', '你在思路里写过的数字可以用');
  assert.equal(use('5,000 平米以下另算。', { refs: ['5000 平米起租'] }), '5,000 平米以下另算。', '千分位写法不同也认得');
});

test('建议的一句：正文已经说过、草稿还有【待补充】、草稿被改得差很多时不显示', () => {
  assert.equal(use('多半是管理费算法不同'), '');
  assert.equal(use('厂房报价差这么多，多半是因为管理费算法不同。'), '', '只换了几个字');
  assert.equal(use('先问清楚报价含不含消防验收。', { text: `${REPLY}先问清楚报价含不含消防验收！` }), '', '你已经自己加进去了');
  assert.equal(use('先问清楚报价含不含消防验收。', { text: `${REPLY}【待补充：报价】` }), '');
  assert.equal(use('先问清楚报价含不含消防验收。', { text: `${REPLY}另外看看交付标准。` }), '先问清楚报价含不含消防验收。', '小改不影响');
  assert.equal(use('先问清楚报价含不含消防验收。', { text: '今天聊点别的：周末去哪里吃饭比较好？' }), '');
  assert.equal(use('先问清楚报价含不含消防验收。', { original: '' }), '先问清楚报价含不含消防验收。');
  assert.equal(use('先问清楚报价含不含消防验收。', { text: ' ' }), '');
});

test('带建议的提醒：敲字时一直在，敲完、写了差不多长的自己的话、发布或清空后收起', () => {
  const add = '先问清楚报价含不含消防验收。';
  const ed = area(REPLY);
  const cur = { seen: REPLY, base: REPLY.length, marks: 0, placed: true, add };
  assert.equal(F.nextTip(cur, ed), cur);
  ed.value = `${REPLY}先问清楚`;
  const typing = F.nextTip(cur, ed);
  assert.deepEqual([typing.edited, typing.add, typing.marks], [true, add, 0]);
  ed.value = `${REPLY}先问`;
  assert.equal(F.nextTip(typing, ed).edited, true, '删掉几个字还在');
  ed.value = REPLY.slice(0, 10);
  assert.ok(F.nextTip(typing, ed), '改短原稿也还在');
  ed.value = `${REPLY}先问清楚报价含不含消防验收`;
  assert.equal(F.nextTip(typing, ed), null, '少敲最后的句号也算敲完');
  ed.value = `先问清楚报价含不含消防验收。${REPLY.slice(0, 8)}`;
  assert.equal(F.nextTip(typing, ed), null, '敲在别处也算');
  ed.value = `${REPLY}我更在意的是电力够不够用这件事`;
  assert.equal(F.nextTip(typing, ed), null, '写了自己的一句');
  assert.equal(F.nextTip(typing, area('')), null);
  assert.equal(F.nextTip(typing, Object.assign(area(REPLY), { isConnected: false })), null);
});

test('带建议的提醒：文字分三段，说明可用可不用、不要粘贴；没有插入或复制按钮；面板提示也带上', () => {
  const add = '先问清楚报价含不含消防验收。';
  const p = F.addParts({ add, placed: true, quoted: 'unsure' }, false);
  assert.match(p.lead, /^先确认带上了原推卡片。加一句自己的话再发，光标已放在正文末尾。可以照着敲这句，也可以换成你自己的：$/);
  assert.equal(p.add, add);
  assert.match(F.addParts({ add, placed: true, after: '这是两回事。' }, false).lead, /^加一句自己的话再发，光标已放在「这是两回事。」后面。可以照着敲/);
  assert.match(F.addParts({ add, placed: true, lost: true }, false).lead, /光标在正文末尾，但这句原本不是为末尾写的，放哪里合适你看一下。/);
  assert.match(p.foot, /AI .*不认同就别用.*粘贴进去，X 可能记成粘贴/);
  assert.ok(!/光标/.test(F.addParts({ add, placed: false }, false).lead));
  assert.equal(F.addParts({ add, placed: true, quoted: 'unsure', edited: true }, false).lead, '照着敲完，或换成你自己的说法：');
  for (const o of [{ add: 'x', placed: true, quoted: 'unsure' }, { add: 'x', edited: true }, { add: 'x', placed: true, lost: true }, { add: 'x', placed: true, after: 'y' }]) assert.ok(!/[\u4e00-\u9fff]/.test(Object.values(F.addParts(o, true)).join('')));
  assert.equal(F.panelNote('已填入', '正文', false, { add }), `已填入。发之前加一句自己的话，比如「${add}」`);
  assert.equal(F.panelNote('Loaded', 'text', true, { add: 'Ask first.' }), 'Loaded. Add a line of your own before posting, for example: “Ask first.”');
  assert.equal(F.panelNote('已填入', '这是两回事。\n你说呢？', false, { add, after: '这是两回事' }), `已填入。发之前在「这是两回事。」后面加一句自己的话，比如「${add}」`);
  assert.equal(F.panelNote('Loaded', 'Two things. Agree?', true, { add: '', after: 'Two things.' }), 'Loaded. Add a line of your own after “Two things.” before posting');
  assert.match(F.panelNote('已填入', '【待补充】', false, { add, after: '' }), /换成你自己的内容$/);
  const src = read('src', 'content', 'xcos-fill.js');
  assert.ok(!/clipboard|copyText/.test(src));
  assert.equal((src.match(/createElement\('button'\)/g) || []).length, 1, '只有关闭按钮');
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
  assert.match(main, /const addLine = autoPublish \? null : copilotAddLine\(ui\.copilot, textToFill\);\n\s+Object\.assign\(fillOpts, xcosFillOpts\(addLine\)\);/);
  assert.match(main, /function copilotAddLine\(cp, text\) \{\n\s+if \(!FT \|\| !xcosWritingOn\(\)/, '关闭 X Creator OS 时没有这句');
  const js = JSON.parse(read('manifest.json')).content_scripts.flatMap((c) => c.js || []);
  const at = (f) => js.indexOf(f);
  assert.ok(at('src/core/text-match.js') >= 0 && at('src/core/bait.js') > at('src/core/text-match.js') && at('src/core/bait.js') < at('src/content/xcos-fill.js'));
  assert.ok(at('src/core/growth.js') >= 0 && at('src/core/growth.js') < at('src/content/xcos-fill.js') && at('src/content/xcos-fill.js') < at('src/content/main.js'));
  assert.match(read('package.json'), /node --check src\/content\/xcos-fill\.js/);
});
