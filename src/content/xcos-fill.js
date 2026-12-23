/*
 * X Creator OS ·「填入」之后：把光标放到最该写你自己内容的位置，并在编辑框旁边提醒加一句自己的话（docs/ARCHITECTURE.md §7.21）。
 *
 * 只移动光标、显示提醒：不改文字，不发输入事件，不影响 X 对「粘贴」的判断；不拦发布，也不替你发布。
 * 提醒单独显示在编辑框旁边：X 打开发帖弹窗时网址会变，写稿面板随之关闭，写在面板里看不到。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const G = () => (isNode ? require('../core/growth.js') : (root.XP && root.XP.growth));

  /** 比对时不看空白与零宽字符：编辑器会改动换行，旧版每行是单独一块 */
  const SKIP = /[\s\p{Cf}]/u;
  const solid = (s) => String(s || '').split('').filter((c) => !SKIP.test(c)).join('');
  const TICK_MS = 300;

  const marksIn = (text) => G().pendingFactMarks(text);
  const isArea = (el) => /^TEXTAREA$/i.test((el && el.tagName) || '');
  const readText = (el) => String((isArea(el) ? el.value : el.textContent) || '');

  /** 只有话题标签或链接的一行：引用短评附上的原推链接、草稿末尾的标签 */
  function isTailLine(line) {
    return line.split(/\s+/).every((w) => !w || /^(?:[#＃]\S|https?:\/\/)/i.test(w));
  }

  /** 草稿里该停在哪：有【待补充】时选中第一处，直接打字就换掉；没有时停在正文末尾（结尾的标签与链接之前） */
  function spotOf(text) {
    const s = String(text || '');
    const marks = marksIn(s);
    if (marks.length) return { start: marks[0].start, end: marks[0].end, marks: marks.length };
    const lines = s.trimEnd().split('\n');
    while (lines.length > 1 && isTailLine(lines[lines.length - 1])) lines.pop();
    const end = lines.join('\n').trimEnd().length;
    return { start: end, end, marks: 0 };
  }

  /** 编辑器里每个看得见的字在哪个节点的第几位；textarea 没有节点 */
  function solidChars(editor) {
    const out = [];
    const take = (node, value) => { for (let i = 0; i < value.length; i += 1) if (!SKIP.test(value[i])) out.push({ node, at: i, ch: value[i] }); };
    if (isArea(editor)) take(null, editor.value);
    else {
      const walker = editor.ownerDocument.createTreeWalker(editor, 4);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) take(n, n.data);
    }
    return out;
  }

  /** 按 spot 放光标或选中；在编辑器里对不上草稿时不动，返回 false */
  function place(editor, text, spot) {
    const want = solid(text);
    const chars = solidChars(editor);
    const from = want ? chars.map((c) => c.ch).join('').lastIndexOf(want) : -1;
    if (from < 0) return false;
    const before = from + solid(text.slice(0, spot.start)).length;
    const size = solid(text.slice(spot.start, spot.end)).length;
    const last = chars[before + size - 1];
    if (!last) return false;
    const a = size ? { node: chars[before].node, at: chars[before].at } : { node: last.node, at: last.at + 1 };
    const b = { node: last.node, at: last.at + 1 };
    if (isArea(editor)) {
      editor.focus();
      editor.setSelectionRange(a.at, b.at);
      return editor.selectionStart === a.at && editor.selectionEnd === b.at;
    }
    const sel = editor.ownerDocument.getSelection();
    if (!sel) return false;
    (editor.closest('[contenteditable="true"]') || editor).focus();
    sel.setBaseAndExtent(a.node, a.at, b.node, b.at);
    return sel.focusNode === b.node && sel.focusOffset === b.at;
  }

  /** 提醒的文字。marks 还剩几处【待补充】；placed 光标放好了；edited 已经动过草稿；quoted 见 share.js（unsure 为没确认带上原推卡片） */
  function tipText(o, en) {
    const L = (zh, eng) => (en ? eng : zh);
    const head = o.quoted === 'unsure' ? L('先确认带上了原推卡片。', 'First make sure the quoted post is attached. ') : '';
    if (o.marks && o.edited) return L(`还有 ${o.marks} 处【待补充】，换成你自己的内容再发。`, `${o.marks} placeholder${o.marks > 1 ? 's' : ''} left. Replace ${o.marks > 1 ? 'them' : 'it'} with your own content before posting.`);
    if (o.marks) {
      return head + (o.placed
        ? L(`草稿里有 ${o.marks} 处【待补充】，已选中${o.marks > 1 ? '第一处' : ''}：直接打字，换成你自己的内容再发。`, `The draft has ${o.marks} placeholder${o.marks > 1 ? 's' : ''}; ${o.marks > 1 ? 'the first' : 'it'} is selected. Type to replace it with your own content before posting.`)
        : L(`草稿里有 ${o.marks} 处【待补充】，换成你自己的内容再发。`, `The draft has ${o.marks} placeholder${o.marks > 1 ? 's' : ''}. Replace ${o.marks > 1 ? 'them' : 'it'} with your own content before posting.`));
    }
    return head + L(`加一句自己的话再发，比如你的数据、案例或看法${o.placed ? '，光标已放好' : ''}。原样发出，X 可能记成粘贴。`,
      `Add a line of your own before posting, such as your data, a case or your view${o.placed ? '; the cursor is ready' : ''}. Posted as is, X may record it as pasted.`);
  }

  /** 写稿面板提示后面补的一句：面板没有关闭，或改开了带草稿的新标签页时看得到 */
  function panelNote(note, text, en) {
    const add = marksIn(text).length
      ? (en ? 'Replace the placeholders with your own content before posting' : '发之前把【待补充】换成你自己的内容')
      : (en ? 'Add a line of your own before posting' : '发之前加一句自己的话');
    return `${note}${en ? '. ' : '。'}${add}`;
  }

  /** 草稿被动过之后提醒怎么变：没动时不变；动过而且没有剩下的标记，或编辑器清空、关闭时收起（null） */
  function nextTip(cur, el) {
    const now = el.isConnected ? solid(readText(el)) : '';
    if (!now) return null;
    if (now === cur.seen) return cur;
    const marks = marksIn(readText(el)).length;
    return marks ? Object.assign({}, cur, { seen: now, marks, edited: true }) : null;
  }

  /** 贴着编辑框下方；下面放不下时放到上方，再不行贴着窗口顶部，不挡发布按钮 */
  function tipPos(r, w, h, vw, vh) {
    const left = Math.max(12, Math.min(vw - w - 12, r.left + (r.width - w) / 2));
    if (r.bottom + 10 + h <= vh - 8) return { left, top: r.bottom + 10 };
    return { left, top: Math.max(8, r.top - h - 10) };
  }

  /** 提醒贴着哪一块：同时包住正文与发布按钮的最小一块 */
  function anchorOf(editor, button) {
    let el = editor;
    while (button && el && !el.contains(button)) el = el.parentElement;
    return button && el && el !== el.ownerDocument.body && el !== el.ownerDocument.documentElement
      ? el
      : (editor.closest('[data-composer], [role="dialog"]') || editor);
  }

  const CSS = `:host{all:initial}
.t{box-sizing:border-box;display:flex;gap:8px;align-items:flex-start;width:max-content;max-width:min(420px,calc(100vw - 24px));padding:9px 8px 9px 12px;border-radius:12px;
font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#0f1419;background:#fff;border:1px solid #1d9bf0;box-shadow:0 6px 20px rgba(0,0,0,.18)}
.t.dark{color:#e7e9ea;background:#15202b;box-shadow:0 6px 20px rgba(0,0,0,.6)}
button{all:unset;flex:none;width:22px;height:22px;line-height:22px;text-align:center;border-radius:50%;cursor:pointer;color:#536471;font-size:15px}
button:hover{background:rgba(29,155,240,.14)}.dark button{color:#8b98a5}`;

  let shown = null;

  function hideTip() {
    if (!shown) return;
    const s = shown;
    shown = null;
    clearInterval(s.timer);
    root.removeEventListener('scroll', s.move, true);
    root.removeEventListener('resize', s.move);
    s.host.remove();
  }

  function showTip(ctx, state, ui) {
    hideTip();
    const doc = ctx.editor.ownerDocument;
    const host = doc.createElement('div');
    host.setAttribute('data-xcos-fill-tip', '');
    host.style.cssText = 'all:initial;position:fixed;left:0;top:0;z-index:2147483300;';
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = doc.createElement('style');
    style.textContent = CSS;
    const box = doc.createElement('div');
    box.className = ui.dark ? 't dark' : 't';
    box.setAttribute('role', 'status');
    const msg = doc.createElement('span');
    const close = doc.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', ui.en ? 'Dismiss' : '关闭提醒');
    box.append(msg, close);
    shadow.append(style, box);
    // 点提醒不能让编辑器失去光标，也不能让 X 当成点了别处
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'touchstart', 'click']) host.addEventListener(type, (ev) => ev.stopPropagation());
    box.addEventListener('mousedown', (ev) => ev.preventDefault());
    close.addEventListener('click', hideTip);

    const anchor = anchorOf(ctx.editor, ctx.button);
    const move = () => {
      const r = anchor.getBoundingClientRect();
      const vh = root.innerHeight;
      const p = tipPos(r, box.offsetWidth, box.offsetHeight, doc.documentElement.clientWidth || root.innerWidth, vh);
      host.style.visibility = r.bottom < 0 || r.top > vh ? 'hidden' : 'visible';
      host.style.transform = `translate(${Math.round(p.left)}px, ${Math.round(p.top)}px)`;
    };
    let cur = Object.assign({ seen: solid(readText(ctx.editor)) }, state);
    msg.textContent = tipText(cur, ui.en);
    // 只在提醒显示期间运行：发布、关闭弹窗、改字都不一定有事件可听
    const tick = () => {
      const next = nextTip(cur, ctx.editor);
      if (!next) { hideTip(); return; }
      if (next !== cur) { cur = next; msg.textContent = tipText(cur, ui.en); }
      move();
    };
    doc.documentElement.appendChild(host);
    shown = { host, move, timer: setInterval(tick, TICK_MS) };
    root.addEventListener('scroll', move, { capture: true, passive: true });
    root.addEventListener('resize', move, { passive: true });
    move();
  }

  /**
   * share.js 填好文字、不自动发布时调用。ctx：{ editor, button（发布按钮，可能为空）, text（填入的全文）, quoted }；ui：{ en, dark }。
   * 出错时只是没有光标定位或提醒，不影响填入的结果。
   */
  function onFilled(ctx, ui) {
    const spot = spotOf(ctx.text);
    let placed = false;
    try { placed = place(ctx.editor, ctx.text, spot); } catch { /* 光标留在 X 放的位置 */ }
    try { showTip(ctx, { marks: spot.marks, placed, quoted: ctx.quoted || '' }, ui || {}); } catch { hideTip(); }
  }

  const api = { spotOf, place, tipText, panelNote, nextTip, tipPos, anchorOf, onFilled, hideTip };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { xcosFill: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
