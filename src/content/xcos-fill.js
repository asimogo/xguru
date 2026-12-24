/*
 * X Creator OS ·「填入」之后：把光标放到最该写你自己内容的位置（AI 写稿时选的那句后面，没有就在末尾），并在编辑框旁边提醒加一句自己的话（docs/ARCHITECTURE.md §7.21）。
 *
 * 只移动光标、显示提醒：不改文字，不发输入事件，不影响 X 对「粘贴」的判断；不拦发布，也不替你发布。
 * 提醒里可以带一句按这条内容写的话（写稿时随草稿一起生成），只给你看，由你自己敲；没有插入或复制按钮。
 * 提醒单独显示在编辑框旁边：X 打开发帖弹窗时网址会变，写稿面板随之关闭，写在面板里看不到。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const G = () => (isNode ? require('../core/growth.js') : (root.XP && root.XP.growth));
  const TM = () => (isNode ? require('../core/text-match.js') : (root.XP && root.XP.textMatch));
  const BT = () => (isNode ? require('../core/bait.js') : (root.XP && root.XP.bait));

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

  /** 从 from 起，这句话到哪里结束：句末标点、后引号与紧跟着的表情都算它的；没有标点时到行尾 */
  function sentenceEnd(s, from) {
    const ender = /[。！？!?…\n]|\.(?=["'”’)\]]*(?:\s|$))/g;
    ender.lastIndex = from;
    const m = ender.exec(s);
    const at = m ? m.index : s.length;
    const tail = s.slice(at).match(/^[^\p{L}\p{N}\s#＃@([{<（［｛「『“‘【《〈]+/u);
    return at + (tail ? tail[0].length : 0);
  }

  /**
   * AI 照抄的那句话（quote）在草稿里到哪里结束。不看空白、简繁、大小写与首尾标点；只抄了半句时算到整句结束。
   * 草稿里没有，或有好几处对得上时返回 -1，不猜。
   */
  function endOfQuote(text, quote) {
    const flat = (s) => {
      const at = [];
      let str = '';
      for (let i = 0; i < s.length; i += 1) {
        if (SKIP.test(s[i])) continue;
        const f = TM().foldText(s[i]);
        str += f.length === 1 ? f : s[i];
        at.push(i);
      }
      return { str, at };
    };
    const want = flat(String(quote || '').replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, '')).str;
    if (want.length < 2) return -1;
    const hay = flat(text);
    const ends = new Set();
    for (let k = hay.str.indexOf(want); k >= 0; k = hay.str.indexOf(want, k + 1)) ends.add(sentenceEnd(text, hay.at[k + want.length - 1] + 1));
    return ends.size === 1 ? [...ends][0] : -1;
  }

  /** 提醒里怎么称呼光标前面那句：太长时只留结尾，英文不切开单词 */
  function nameOf(text, at) {
    const line = text.slice(text.lastIndexOf('\n', at - 1) + 1, at).trim();
    const chars = Array.from(line);
    const cjk = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(line);
    const max = cjk ? 14 : 32;
    if (chars.length <= max) return line;
    const tail = chars.slice(-max).join('');
    return `…${cjk ? tail : tail.replace(/^\S*\s+(?=\S)/, '')}`;
  }

  /**
   * 草稿里该停在哪：有【待补充】时选中第一处，直接打字就换掉；AI 指了该接在哪句后面（quote）而且对得上时停在那句后面，after 为那句的称呼；
   * 都没有时停在正文末尾（结尾的标签与链接之前），after 为空；指了位置却对不上时 lost 为 true。
   */
  function spotOf(text, quote) {
    const s = String(text || '');
    const marks = marksIn(s);
    if (marks.length) return { start: marks[0].start, end: marks[0].end, marks: marks.length, after: '', lost: false };
    const lines = s.trimEnd().split('\n');
    while (lines.length > 1 && isTailLine(lines[lines.length - 1])) lines.pop();
    const end = lines.join('\n').trimEnd().length;
    const at = quote ? endOfQuote(s, quote) : -1;
    return at > 0 && at < end ? { start: at, end: at, marks: 0, after: nameOf(s, at), lost: false } : { start: end, end, marks: 0, after: '', lost: Boolean(quote) && at < 0 };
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

  /** 光标在屏幕上的上下沿。textarea 取不到，用一个看不见的、同样排版的块量出来 */
  function caretBox(editor) {
    const doc = editor.ownerDocument;
    if (!isArea(editor)) return doc.getSelection().getRangeAt(0).getBoundingClientRect();
    const css = root.getComputedStyle(editor);
    const twin = doc.createElement('div');
    for (const k of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'wordSpacing', 'lineHeight', 'textIndent', 'textTransform', 'tabSize', 'direction', 'wordBreak', 'lineBreak', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft']) twin.style[k] = css[k];
    Object.assign(twin.style, { position: 'absolute', top: '0', left: '-9999px', visibility: 'hidden', boxSizing: 'border-box', width: `${editor.clientWidth}px`, whiteSpace: 'pre-wrap', overflowWrap: 'break-word' });
    const dot = doc.createElement('span');
    dot.textContent = '\u200b';
    twin.append(editor.value.slice(0, editor.selectionEnd), dot);
    doc.body.appendChild(twin);
    const top = editor.getBoundingClientRect().top + editor.clientTop - editor.scrollTop + dot.offsetTop;
    const box = { top, bottom: top + dot.offsetHeight };
    twin.remove();
    return box;
  }

  /** 长文里光标可能不在编辑框看得见的那一段：滚过去。看得见时不动，也不滚动网页 */
  function reveal(editor) {
    let { top, bottom } = caretBox(editor);
    if (bottom <= top) return;
    for (let el = editor; el && el !== editor.ownerDocument.body; el = el.parentElement) {
      if (el.scrollHeight <= el.clientHeight + 1 || !/auto|scroll/.test(root.getComputedStyle(el).overflowY)) continue;
      const r = el.getBoundingClientRect();
      const by = top < r.top ? top - r.top - 48 : (bottom > r.bottom ? bottom - r.bottom + 48 : 0);
      if (!by) continue;
      const was = el.scrollTop;
      el.scrollTop += by;
      top -= el.scrollTop - was;
      bottom -= el.scrollTop - was;
    }
  }

  /* ---------- 建议补上的一句：来自 AI，用你的名义发出，所以显示前在本机再核对一遍 ---------- */

  const NONE_RE = /^(?:无|没有|略|不需要|none|n\/?a|null|nil|-+)[。.]?$/;
  /** 标签、链接、@、尖括号（没填的模板） */
  const JUNK_RE = /https?:|www\.|[#@]\S|[<>]/;
  const EMPTY_TALK_RE = /你们?怎么看|大家怎么看|你觉得呢|欢迎(?:关注|交流|讨论|留言)|求关注|期待.{0,4}交流|学到了|学习了|感谢分享|说得(?:太)?(?:好|对)|what do you think|\bthoughts\?|follow me|(?:great|good|nice) (?:post|point)|thanks for sharing/;
  /** 说成你的亲身经历、客户或项目：AI 不知道你有没有，不能替你编 */
  const OWN_CLAIM_RE = /亲测|实测|亲历|亲眼|亲自|我们?[^，。,.!?;]{0,6}(?:试|用|做|见|遇到|碰到|踩|跑|谈|问|去|买|卖|接触|处理|经手|帮)过|我们?这?边?的?(?:客户|项目|团队|公司|经验|朋友)|\b(?:i|we)(?:['’]ve| have)? (?:\w+ly |just |once |also )?(?:tested|tried|used|ran|built|visited|bought|sold|measured|worked|saw|seen|met|hit|learned|found|asked)\b|\b(?:my|our) (?:\w+ )?(?:clients?|customers?|projects?|team|company|experience|friends?)\b|hands[- ]on/;
  const NUM_RE = /\d+(?:[.:]\d+)*/g;
  const ZH_NUM_RE = /百分之[零一二两三四五六七八九十百点]+|[一二两三四五六七八九十百]+(?:倍|万|亿|个百分点)|[二两三四五六七八九]成(?![本为熟功立交长员果绩型分效])/g;

  const fold = (s) => TM().foldText(s).replace(/(\d),(?=\d{3})/g, '$1');
  const bare = (s) => solid(s).replace(/[\p{P}\p{S}]+$/u, '');

  /**
   * 随草稿生成的那句能不能显示：能用时返回整理好的文字，否则为空（提醒照旧，只是不带这句）。
   * ctx：{ text 要填入的全文, original 生成时的草稿, refs 原推、上下文与你写的思路 }。
   * 不用的情况：空话、标签与链接、求互动、正文已经写了、说成你的亲身经历、出现素材与正文里没有的数字；草稿被你改得和生成时差很多。
   */
  function usableAdd(raw, ctx) {
    const c = ctx || {};
    const text = String(c.text || '');
    let s = String(raw || '').replace(/\s+/g, ' ').trim();
    const wrapped = s.match(/^(["“「『`*]+)(.+?)(["”」』`*]+)$/);
    if (wrapped && !/["“”「」『』`*]/.test(wrapped[2])) s = wrapped[2].trim();
    const size = Array.from(s).length;
    if (size < 4 || size > 160 || !text.trim()) return '';
    if (marksIn(text).length || marksIn(s).length || /【[^】]*(?:核实|補充|补充|待)[^】]*】/.test(s)) return '';
    const f = fold(s);
    if (NONE_RE.test(f) || JUNK_RE.test(f) || EMPTY_TALK_RE.test(f) || OWN_CLAIM_RE.test(f) || BT().detect(s)) return '';
    if (solid(text).includes(bare(s))) return '';
    if (text.split(/[。！？!?\n]|\.\s/).some((x) => G().similarity(x, s) >= 0.7)) return '';
    if (c.original && G().similarity(c.original, text) < 0.5) return '';
    const known = fold([text, ...(Array.isArray(c.refs) ? c.refs : [])].filter(Boolean).join('\n'));
    const nums = new Set(known.match(NUM_RE) || []);
    if ((f.match(NUM_RE) || []).some((n) => !nums.has(n))) return '';
    if ((f.match(ZH_NUM_RE) || []).some((n) => !known.includes(n))) return '';
    return s;
  }

  /** 草稿里是不是已经有这句 */
  const hasLine = (text, line) => Boolean(bare(line)) && solid(text).includes(bare(line));

  /** 光标放在哪；没放好时不提 */
  function whereText(o, en) {
    if (!o.placed) return '';
    if (o.after) return en ? `; the cursor is right after “${o.after}”` : `，光标已放在「${o.after}」后面`;
    if (o.lost && o.add) return en ? '; the cursor is at the end, but this line was written for another spot, so check where it fits' : '，光标在正文末尾，但这句原本不是为末尾写的，放哪里合适你看一下';
    return en ? '; the cursor is at the end' : '，光标已放在正文末尾';
  }

  /** 带建议时提醒分三段：上面一句说明、那句话本身、下面一行小字 */
  function addParts(o, en) {
    const L = (zh, eng) => (en ? eng : zh);
    const head = o.quoted === 'unsure' && !o.edited ? L('先确认带上了原推卡片。', 'First make sure the quoted post is attached. ') : '';
    return {
      lead: head + (o.edited
        ? L('照着敲完，或换成你自己的说法：', 'Type it out, or put it your own way:')
        : L(`加一句自己的话再发${whereText(o, en)}。可以照着敲这句，也可以换成你自己的：`, `Add a line of your own before posting${whereText(o, en)}. You can type this one or write your own:`)),
      add: o.add,
      foot: L('AI 按这条内容写的，不认同就别用。原样发出或把它粘贴进去，X 可能记成粘贴。', 'Written by AI for this post; skip it if you disagree. Posted as is, or with this pasted in, X may record it as pasted.'),
    };
  }

  /** 提醒的文字。marks 还剩几处【待补充】；placed 光标放好了；after 放在哪句后面（空为末尾）；lost 没找到 AI 选的位置；edited 已经动过草稿；quoted 见 share.js（unsure 为没确认带上原推卡片） */
  function tipText(o, en) {
    const L = (zh, eng) => (en ? eng : zh);
    const head = o.quoted === 'unsure' ? L('先确认带上了原推卡片。', 'First make sure the quoted post is attached. ') : '';
    if (o.marks && o.edited) return L(`还有 ${o.marks} 处【待补充】，换成你自己的内容再发。`, `${o.marks} placeholder${o.marks > 1 ? 's' : ''} left. Replace ${o.marks > 1 ? 'them' : 'it'} with your own content before posting.`);
    if (o.marks) {
      return head + (o.placed
        ? L(`草稿里有 ${o.marks} 处【待补充】，已选中${o.marks > 1 ? '第一处' : ''}：直接打字，换成你自己的内容再发。`, `The draft has ${o.marks} placeholder${o.marks > 1 ? 's' : ''}; ${o.marks > 1 ? 'the first' : 'it'} is selected. Type to replace it with your own content before posting.`)
        : L(`草稿里有 ${o.marks} 处【待补充】，换成你自己的内容再发。`, `The draft has ${o.marks} placeholder${o.marks > 1 ? 's' : ''}. Replace ${o.marks > 1 ? 'them' : 'it'} with your own content before posting.`));
    }
    return head + L(`加一句自己的话再发，比如你的数据、案例或看法${whereText(o, en)}。原样发出，X 可能记成粘贴。`,
      `Add a line of your own before posting, such as your data, a case or your view${whereText(o, en)}. Posted as is, X may record it as pasted.`);
  }

  /** 写稿面板提示后面补的一句：面板没有关闭，或改开了带草稿的新标签页时看得到。hint 见 onFilled 的 ui */
  function panelNote(note, text, en, hint) {
    const { add, after: quote } = hint || {};
    const { marks, after } = spotOf(text, quote);
    const todo = marks
      ? (en ? 'Replace the placeholders with your own content before posting' : '发之前把【待补充】换成你自己的内容')
      : (en ? `Add a line of your own${after ? ` after “${after}”` : ''} before posting` : `发之前${after ? `在「${after}」后面` : ''}加一句自己的话`);
    const eg = !marks && add ? (en ? `, for example: “${add}”` : `，比如「${add}」`) : '';
    return `${note}${en ? '. ' : '。'}${todo}${eg}`;
  }

  /** 建议的那句敲完了没有：正文里已经有它，或新加的字不比它少（写了你自己的一句） */
  function addDone(cur, now) {
    const want = bare(cur.add);
    return now.includes(want) || now.length - cur.base >= want.length;
  }

  /**
   * 草稿被动过之后提醒怎么变：没动时不变；动过而且没有剩下的标记，或编辑器清空、关闭时收起（null）。
   * 带着建议的那句时，要照着敲，所以敲完（addDone）才收起。
   */
  function nextTip(cur, el) {
    const now = el.isConnected ? solid(readText(el)) : '';
    if (!now) return null;
    if (now === cur.seen) return cur;
    const marks = marksIn(readText(el)).length;
    if (!marks && (!cur.add || addDone(cur, now))) return null;
    return Object.assign({}, cur, { seen: now, marks, edited: true });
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
.b{display:flex;flex-direction:column;gap:6px;min-width:0}
.b .a{font-size:15px;font-weight:600;padding:6px 10px;border-left:3px solid #1d9bf0;border-radius:4px;background:rgba(29,155,240,.1);overflow-wrap:anywhere;user-select:none;-webkit-user-select:none}
.b .f{font-size:12px;color:#536471}.dark .b .f{color:#8b98a5}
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
    for (const type of ['compositionstart', 'compositionend']) s.host.ownerDocument.removeEventListener(type, s.onIme, true);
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
    const seen = solid(readText(ctx.editor));
    let cur = Object.assign({ seen, base: seen.length }, state);
    const paint = () => {
      if (!cur.add || cur.marks) {
        msg.className = '';
        msg.textContent = tipText(cur, ui.en);
        return;
      }
      const p = addParts(cur, ui.en);
      msg.className = 'b';
      msg.replaceChildren(...[['', p.lead], ['a', p.add], ['f', p.foot]].map(([cls, value]) => {
        const row = doc.createElement('span');
        row.className = cls;
        if (cls === 'a') row.dir = 'auto';
        row.textContent = value;
        return row;
      }));
    };
    paint();
    // 输入法还在选字时编辑器里是拼音，字数不作数，等选完再看
    let ime = false;
    const onIme = (ev) => { ime = ev.type === 'compositionstart'; };
    // 只在提醒显示期间运行：发布、关闭弹窗、改字都不一定有事件可听
    const tick = () => {
      if (!(ime && ctx.editor.isConnected && solid(readText(ctx.editor)))) {
        const next = nextTip(cur, ctx.editor);
        if (!next) { hideTip(); return; }
        if (next !== cur) {
          const same = next.edited === cur.edited && next.marks === cur.marks;
          cur = next;
          if (!same) paint();
        }
      }
      move();
    };
    doc.documentElement.appendChild(host);
    shown = { host, move, onIme, timer: setInterval(tick, TICK_MS) };
    for (const type of ['compositionstart', 'compositionend']) doc.addEventListener(type, onIme, true);
    root.addEventListener('scroll', move, { capture: true, passive: true });
    root.addEventListener('resize', move, { passive: true });
    move();
  }

  /**
   * share.js 填好文字、不自动发布时调用。ctx：{ editor, button（发布按钮，可能为空）, text（填入的全文）, quoted }；
   * ui：{ en, dark, add（usableAdd 核对过的那句，可能为空；草稿有标记时先补标记，不显示它）, after（AI 说它该接在哪句后面，照抄的原文，可能为空） }。
   * 出错时只是没有光标定位或提醒，不影响填入的结果。
   */
  function onFilled(ctx, ui) {
    const spot = spotOf(ctx.text, ui && ui.after);
    let placed = false;
    try { placed = place(ctx.editor, ctx.text, spot); } catch { /* 光标留在 X 放的位置 */ }
    try { if (placed) reveal(ctx.editor); } catch { /* 开始打字时浏览器自己会滚过去 */ }
    const add = spot.marks ? '' : String((ui && ui.add) || '');
    try { showTip(ctx, { marks: spot.marks, after: spot.after, lost: spot.lost, placed, quoted: ctx.quoted || '', add }, ui || {}); } catch { hideTip(); }
  }

  const api = { spotOf, place, usableAdd, hasLine, addParts, tipText, panelNote, nextTip, tipPos, anchorOf, onFilled, hideTip };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { xcosFill: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
