'use strict';
/* 从「评论区待回复审查」直接回复：后台交接、认出已发送、卡片、随草稿附的那句话。帖子、账号、对话都是虚构的 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const Bg = require('../src/background.js');
const RP = require('../src/content/xcos-reply.js');
const RG = require('../src/core/reply-guard.js');
const C = require('../src/core/copilot.js');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

const NOW = Date.UTC(2026, 11, 24, 8);
const idAt = (ms, n) => String((BigInt(ms - 1288834974657) << 22n) + BigInt(n || 0));
const CID = idAt(NOW - 3600000, 7);
const RUNTIME = { id: 'ext-test', getURL: (p) => `chrome-extension://ext-test/${p}` };
const LIST = 1;
const from = (id, url) => ({ id: 'ext-test', url: url || 'https://x.com/home', tab: { id, index: 3, url: url || 'https://x.com/home' } });

function machine() {
  const mem = {};
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const sessionArea = {
    get: async (k) => { if (k === null || k === undefined) return clone(mem); const o = {}; for (const x of [].concat(k)) if (mem[x] !== undefined) o[x] = clone(mem[x]); return o; },
    set: async (v) => { Object.assign(mem, clone(v)); },
    remove: async (k) => { for (const x of [].concat(k)) delete mem[x]; },
  };
  const m = { mem, at: NOW, tabs: new Map([[LIST, { id: LIST, windowId: 1, url: 'https://x.com/home' }]]), opened: [], focused: [], removed: [], loaded: [], got: [], ready: new Set() };
  const tabs = {
    create: async (o) => { const t = Object.assign({ id: 100 + m.opened.length, windowId: 1 }, o); m.opened.push(t); m.tabs.set(t.id, t); return t; },
    get: async (id) => { if (!m.tabs.has(id)) throw new Error('No tab'); return m.tabs.get(id); },
    update: async (id, x) => { if (!m.tabs.has(id)) throw new Error('No tab'); if (x.url) m.loaded.push([id, x.url]); m.focused.push(id); return m.tabs.get(id); },
    remove: async (id) => { m.removed.push(id); m.tabs.delete(id); },
    sendMessage: async (id, msg) => { if (!m.tabs.has(id) || (msg.type === 'xcos:reply-ready' && !m.ready.has(id))) throw new Error('Receiving end does not exist'); m.got.push([id, msg]); return { ok: true }; },
  };
  m.send = (msg, sender) => new Promise((res) => Bg.handleRuntimeMessage(clone(msg), sender || from(LIST), (r) => res(clone(r)), { sessionArea, tabs, runtime: RUNTIME, now: () => m.at }));
  m.open = (o, sender) => m.send(Object.assign({ type: 'xcos:reply-open', handle: 'demo_me', id: CID, author: 'reader_a', text: '谢谢，长文本大约两万字。' }, o), sender);
  m.take = (o, tab) => m.send(Object.assign({ type: 'xcos:reply-take', id: CID, handle: 'demo_me' }, o), from(tab || 100, `https://x.com/reader_a/status/${CID}`));
  m.tell = (state, o, tab) => m.send(Object.assign({ type: 'xcos:reply-progress', id: CID, state }, o), from(tab || 100));
  return m;
}

test('点「填入回复」：在旁边打开那条评论；网址里没有草稿；草稿只给那个标签页、只给一次，不留在内存', async () => {
  const m = machine();
  assert.deepEqual(await m.open({ add: '短文本差别更小。', after: '谢谢，长文本大约两万字。' }), { ok: true });
  assert.equal(m.opened[0].url, `https://x.com/reader_a/status/${CID}`);
  assert.equal(m.opened[0].index, 4, '开在列表旁边');
  assert.equal(m.opened[0].active, true);
  assert.equal((await m.take({}, 55)).code, 'none', '别的标签页拿不到');
  assert.equal((await m.take({ id: '123' })).code, 'none', '同一个标签页换了一条也拿不到');
  assert.equal((await m.take({ peek: true })).ok, true);
  assert.deepEqual(await m.take(), { ok: true, text: '谢谢，长文本大约两万字。', add: '短文本差别更小。', after: '谢谢，长文本大约两万字。' });
  assert.equal((await m.take()).code, 'none', '刷新那一页不会再填第二次');
  assert.ok(!JSON.stringify(m.mem).includes('两万字'));
});

test('进度只告诉打开它的列表；「回到列表」只关那一页；列表已经关掉时如实说', async () => {
  const m = machine();
  await m.open();
  await m.take();
  await m.tell('filled');
  await m.tell('sent');
  assert.deepEqual(m.got.map(([id, x]) => [id, x.type, x.id, x.state, x.handle]), [[LIST, 'xcos:reply-state', CID, 'filled', 'demo_me'], [LIST, 'xcos:reply-state', CID, 'sent', 'demo_me']]);
  assert.equal((await m.tell('sent', {}, 77)).code, 'none', '不是从列表打开的页面不能冒充');
  assert.equal((await m.tell('publish')).code, 'bad_state');
  assert.equal((await m.tell('back')).ok, true);
  assert.deepEqual([m.focused, m.removed], [[LIST], [100]]);
  assert.deepEqual(m.mem, {});

  const n = machine();
  await n.open();
  n.tabs.delete(LIST);
  assert.equal((await n.tell('back')).code, 'gone');
  assert.deepEqual(n.removed, [], '列表没了就不关这一页');
});

test('再填一次：那一页还开着就用它，不越开越多；已经关掉就重新开', async () => {
  const m = machine();
  await m.open();
  await m.take();
  m.ready.add(100);
  assert.equal((await m.open({ text: '改过的一稿' })).ok, true);
  assert.equal(m.opened.length, 1);
  assert.deepEqual(m.focused, [100]);
  assert.equal((await m.take()).text, '改过的一稿');
  m.tabs.delete(100);
  await m.open({ text: '第三稿' });
  assert.equal(m.opened.length, 2);
  assert.equal((await m.take({}, 101)).text, '第三稿');
  await m.open({ id: idAt(NOW - 60000, 9), author: 'reader_b' });
  assert.equal(m.opened.length, 3, '别的评论另开一页');

  // 上次没填成：那一页重新加载再试
  m.ready.add(101);
  await m.tell('failed', { why: 'not_found' }, 101);
  await m.open({ text: '第四稿' });
  assert.deepEqual([m.opened.length, m.loaded], [3, [[101, `https://x.com/reader_a/status/${CID}`]]]);
  assert.equal((await m.take({}, 101)).text, '第四稿');
});

test('换了账号不填；放久了不填；参数不对不开；陌生来源拒绝', async () => {
  const m = machine();
  await m.open();
  assert.equal((await m.take({ handle: 'demo_two' })).code, 'wrong_account');
  assert.deepEqual([m.got[0][1].state, m.got[0][1].why], ['failed', 'wrong_account']);
  assert.equal((await m.take()).code, 'none', '草稿已经丢掉');

  const old = machine();
  await old.open();
  old.at += 4 * 60000;
  assert.equal((await old.take({ peek: true })).code, 'none');
  assert.ok(!JSON.stringify(old.mem).includes('两万字'));

  for (const bad of [{ id: '12x' }, { id: '' }, { author: '../evil' }, { author: 'a/b' }, { handle: '' }, { text: '   ' }, { text: 5 }]) assert.equal((await machine().open(bad)).code, 'bad_request', JSON.stringify(bad));
  for (const url of ['https://evil.example/', 'https://x.com.evil.example/']) assert.equal((await m.open({}, from(LIST, url))).code, 'untrusted_sender');
});

/* ---------- 认出已经发送 ---------- */

const link = (href) => ({ getAttribute: () => href });
const docOf = (o) => ({ querySelectorAll: (sel) => (sel.startsWith('a[') ? (o.links || []).map(link) : (o.toasts || []).map((t) => ({ textContent: t }))) });
const box = (text, on) => ({ tagName: 'DIV', textContent: text, isConnected: on !== false });

test('认出已发送：多出一条本人刚发的帖子才算；只关掉编辑框、别人的帖子、本人的旧帖都不算', () => {
  const mine = idAt(NOW + 5000, 1);
  const base = { me: 'Demo_Me', before: new Set(), since: NOW };
  const sent = (o) => RP.wasSent(Object.assign({}, base, { doc: docOf(o), editor: o.editor || box('草稿') }, o.over));
  assert.equal(sent({ links: [`/demo_me/status/${mine}`] }), true, 'X 的提示或评论区里出现新回复');
  assert.equal(sent({ links: [`https://x.com/demo_me/status/${mine}/analytics`] }), true);
  assert.equal(sent({ links: [`/reader_a/status/${mine}`] }), false);
  assert.equal(sent({ links: [`/demo_me2/status/${mine}`] }), false);
  assert.equal(sent({ links: [`/demo_me/status/${idAt(NOW - 86400000)}`], editor: box('', false) }), false, '后加载出来的旧回复');
  assert.equal(sent({ links: [`/demo_me/status/${mine}`], over: { before: new Set([mine]) } }), false);
  assert.equal(sent({ editor: box('', false) }), false, '只是关掉编辑框');
  assert.equal(sent({ editor: box('') }), false, '只是清空');
  for (const t of ['Your reply was sent.', '你的帖子已发送', '你的貼文已傳送', '已發佈你的回覆', '回复成功']) assert.equal(sent({ toasts: [t], editor: box('') }), true, t);
  assert.equal(sent({ toasts: ['已发送'], editor: box('还有字') }), false, '编辑框里还有字，说的是别的事');
  for (const t of ['发送失败，请重试', 'Your post was not sent', 'Something went wrong. Try again.']) assert.equal(sent({ toasts: [t], editor: box('') }), false, t);
});

test('从地址认出评论编号；账号名里的特殊字符不进正则', () => {
  assert.equal(RP.statusId(`/reader_a/status/${CID}`), CID);
  assert.equal(RP.statusId(`/reader_a/status/${CID}/photo/1`), CID);
  for (const p of ['/home', '/i/bookmarks', '/reader_a', '/a/b/status/1', '', null]) assert.equal(RP.statusId(p), '');
  assert.equal(RP.timeOf(CID), NOW - 3600000);
  assert.equal(RP.timeOf('20'), 0);
  assert.equal(RP.ownIds(docOf({ links: ['/x/status/1'] }), '').size, 0);
  assert.equal(RP.ownIds(docOf({ links: ['/x/status/1'] }), '.*').size, 0);
});

/* ---------- 随草稿附的一句话 ---------- */

test('批量起草：X Creator OS 开启时每条多要一句可以自己敲的话与位置；不开时提示词与解析结果和原来一样', () => {
  const cand = [{ id: CID, authorHandle: 'reader_a', authorName: 'A', text: '长文本是多长？', parentText: '实测推理速度' }];
  const base = { candidates: cand, myHandle: 'demo_me', lang: 'zh' };
  const plain = RG.buildBatchReplyPrompt(base);
  assert.ok(!/`add`|"add"/.test(plain));
  assert.equal(RG.buildBatchReplyPrompt(Object.assign({ addLine: false }, base)), plain);
  for (const lang of ['zh', 'en']) {
    const p = RG.buildBatchReplyPrompt(Object.assign({}, base, { lang, addLine: true }));
    assert.match(p, /`add`[\s\S]*`after`/);
    assert.match(p, /"add":"","after":""\}\]/);
    assert.ok(!/ADD: <|代码块后面|after each code block/.test(p), 'JSON 里没有代码块');
    assert.match(p, lang === 'zh' ? /不要写成创作者的亲身经历/ : /Never present it as the creator's own experience/);
  }
  const raw = (row) => `\`\`\`json\n${JSON.stringify([Object.assign({ id: CID, reply: '大约两万字。', risk: 'none', riskNote: '' }, row)])}\n\`\`\``;
  assert.deepEqual(Object.keys(RG.parseBatchReplyResponse(raw({}), cand)[0]).filter((k) => ['add', 'after', 'firstReply'].includes(k)), []);
  const it = RG.parseBatchReplyResponse(raw({ add: ' 短文本差别更小。 ', after: '大约两万字。' }), cand)[0];
  assert.deepEqual([it.add, it.after, it.firstReply], ['短文本差别更小。', '大约两万字。', '大约两万字。']);
  assert.equal(RG.parseBatchReplyResponse(raw({ add: { x: 1 }, after: 3 }), cand)[0].add, undefined);
});

test('单条重写也要这一句，但不要推荐；不传时与原来一样', () => {
  const o = { sourceTweet: { id: CID, text: '长文本是多长？', isReply: true, authorHandle: 'reader_a' }, mode: 'reply', templateId: 'witty', lang: 'zh' };
  const plain = C.buildDraftPrompt(o);
  const p = C.buildDraftPrompt(Object.assign({ addLine: true }, o));
  assert.ok(p.startsWith(`${plain}\n\n`));
  assert.match(p, /ADD: <一句话>/);
  assert.ok(!/PICK:/.test(p));
});

/* ---------- 卡片 ---------- */

test('卡片：要回复的才有「填入回复」；填好、已回复、出错各有说明；没有代发按钮', () => {
  global.XP = Object.assign(global.XP || {}, { safety: require('../src/core/safety.js') });
  try {
    const V = require('../src/content/view.js');
    const S = require('../src/core/store.js');
    const acct = S.emptyAccount('demo_me');
    const html = (it, lang) => {
      V.setLang(lang || 'zh');
      const m = V.buildModel(acct, Object.assign({}, S.DEFAULT_SETTINGS, { lang: lang || 'zh' }), NOW);
      return V.renderReplyGuardModal(m, { replyGuard: { modalOpen: true, hasScanned: true, items: [Object.assign({ id: CID, url: `https://x.com/reader_a/status/${CID}`, authorHandle: 'reader_a', authorName: 'A', text: '长文本是多长？', risk: 'none', decision: 'reply', replyText: '大约两万字。', sendStatus: '' }, it)] } });
    };
    const btn = new RegExp(`data-act="rg-fill" data-v="${CID}"`);
    assert.match(html({}), btn);
    assert.match(html({}), /填入回复/);
    assert.match(html({}, 'en'), /Fill reply/);
    for (const it of [{ decision: 'skip' }, { decision: 'blacklist' }, { sendStatus: 'sent' }]) assert.doesNotMatch(html(it), btn, JSON.stringify(it));
    assert.match(html({ regenBusy: true }), /data-act="rg-fill"[^>]* disabled/);
    assert.match(html({ sendStatus: 'filled' }), /已填好，等你在 X 上点发送[\s\S]*data-act="rg-mark-sent"[\s\S]*我已发出/);
    assert.match(html({ sendStatus: 'filled' }), /再填一次/);
    assert.match(html({ sendStatus: 'opening' }), /正在打开这条评论/);
    assert.match(html({ sendStatus: 'error', sendError: '没找到这条评论，可能已删除' }), /没找到这条评论/);
    assert.match(html({ sendStatus: 'error', sendError: '没能打开回复框' }), /去 X 手动回/);
    assert.doesNotMatch(html({ sendStatus: 'error', sendError: 'X 上登录的是别的账号', noLink: true }), /去 X 手动回/, '免得用错账号发出去');
    assert.ok(!/一键批量回复|请到原帖亲自回复/.test(html({})));
  } finally { delete global.XP; }
});

test('接线：只由点击触发；不自动发布、不另开带草稿的网页；页面脚本不碰内存存储；排在 main.js 前面', () => {
  const main = read('src', 'content', 'main.js');
  assert.equal((main.match(/openGuardReply\(/g) || []).length, 2, '只有定义和按钮');
  assert.match(main, /act === 'rg-fill'\) \{\n\s+openGuardReply\(v\);/);
  const take = main.slice(main.indexOf('async function takeGuardReply('), main.indexOf('function oppCall('));
  assert.match(take, /autoPublish: false, noIntent: true/);
  assert.ok(!/callCopilotAi|requestReplyGuardSend|autoPublish: true|fetch\(/.test(take), '不请求 AI、不代发');
  assert.match(read('src', 'content', 'share.js'), /if \(o\.noIntent\) return \{ ok: false, reason: editor \? 'text' : 'editor' \};/);
  const src = read('src', 'content', 'xcos-reply.js');
  assert.ok(!/\.click\(|dispatchEvent|InputEvent|execCommand|innerHTML|fetch\(|sendMessage|postMessage|chrome\.|\.value\s*=[^=]/.test(src), '只看、只显示，不点按钮、不改文字、不发请求');
  assert.ok(!/请打开原帖亲自回复/.test(main));
  const js = JSON.parse(read('manifest.json')).content_scripts.flatMap((c) => c.js || []);
  assert.ok(js.indexOf('src/content/xcos-reply.js') > 0 && js.indexOf('src/content/xcos-reply.js') < js.indexOf('src/content/main.js'));
  assert.match(read('package.json'), /node --check src\/content\/xcos-reply\.js/);
});
