'use strict';
/*
 * X Creator OS · 选题工作台的连线（docs/ARCHITECTURE.md §7.25）：从真实画面里取按钮 → 控制器 → 后台消息处理 → 存储，
 * 一台「电脑」上开着一个工作台标签页和一个 X 标签页，两边只经后台与标签页消息来往；只有存储、网络、标签页与 X 页面是模拟的。
 * 人物、园区、数字均为虚构；这里不能代替真实浏览器的检查。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const UI = require('../src/content/opportunity.js');
const OV = require('../src/content/opportunity-view.js');
const V = require('../src/content/view.js');
const O = require('../src/core/xcos-opportunity.js');
const FX = require('../src/core/xcos-fx.js');
const BR = require('../src/core/xcos-brief.js');
const S = require('../src/core/store.js');
const XS = require('../src/core/xcos-store.js');
const I = require('../src/core/xcos-sync-items.js');
const UP = require('../src/core/xcos-pack.js');
const XDS = require('../src/core/xcos-drafts.js');
const Safety = require('../src/core/safety.js');
const TZ = require('../src/core/tz.js');
const Bg = require('../src/background.js');
const WB = require('../src/workbench/workbench.js');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const H = 3600000;
const NOW = Date.UTC(2026, 11, 24, 4);
const ME = 'my_account';
const EXT = 'chrome-extension://ext-test/';
const RUNTIME = { id: 'ext-test', getURL: (x) => EXT + x };
const DESK_URL = `${EXT}src/workbench/workbench.html`;
const X_TAB = 11;
const DESK_TAB = 12;
const X_SENDER = { id: 'ext-test', url: 'https://x.com/home', tab: { id: X_TAB, index: 0 } };
const DESK_SENDER = { id: 'ext-test', url: DESK_URL, tab: { id: DESK_TAB, index: 1 } };
const EV_KEY = `xcos:opportunity:${ME}`;
const RULES_KEY = `xcos:writing-rules:${ME}`;
const tick = () => new Promise((r) => setTimeout(r, 0));

const NOTICE = 'https://anhe-park.example/notice/2026-011';
const ID = (n) => `18680000000000${n}`;
const tw = (n, authorHandle, text, hoursAgo, x) => Object.assign({ id: ID(n), url: `https://x.com/${authorHandle}/status/${ID(n)}`, authorHandle, authorName: authorHandle, text, createdAt: NOW - hoursAgo * H, views: 1000, likes: 10, replies: 3, retweets: 2, quotes: 0, bookmarks: 5, observedAt: NOW }, x || {});
/** A 公告、B C 转载、D 实测、E 修订，另有海防同名园区 */
const STORY = [
  tw(1001, 'park_a', '北宁安和工业园一期招商公告：一期投资额 2 亿元，占地 30 公顷，明年开园。', 10, { links: [`${NOTICE}?utm_source=x`] }),
  tw(1002, 'repost_b', '快讯！安和工业园一期开始招商，投资额 2 亿元，占地 30 公顷', 9, { links: ['https://www.anhe-park.example/notice/2026-011?utm_medium=t'] }),
  tw(1003, 'repost_c', '转：安和工业园一期招商了，大家看看', 8, { quotedStatusId: ID(1001) }),
  tw(1004, 'walker_d', '实地去了安和工业园一期，班车末班 21:40，站牌在北门。', 6),
  tw(1005, 'editor_e', '安和工业园更新公告：一期投资额调整为 3 亿元', 3, { links: [`${NOTICE}?version=2`] }),
  tw(1006, 'other_f', '海防安和工业园一期招商，投资额 5 亿元', 5),
];
const OWN_POST = { id: ID(2001), text: '夜班工人算过账：便宜 40 美元的房子，多花 55 美元打车', createdAt: NOW - H, impressions: 0, type: 'post' };
const OWN_REPLY = { id: ID(2002), text: '回复：末班车是 21:40', createdAt: NOW - 2 * H, type: 'reply' };

/** 一台「电脑」：共用的存储与后台；可以开多个标签页 */
function machine(o) {
  const c = o || {};
  const fxCalls = [];
  const listeners = [];
  const cfg = Object.assign(Safety.normalizeConfig(null), { enabled: true, opportunity: Object.assign({ enabled: true, fx: false, ai: false, own: [] }, c.flags || {}) });
  const data = Object.assign({ lastHandle: ME, 'xcos:config': cfg, [`acct:${ME}`]: { handle: ME, posts: [OWN_POST, OWN_REPLY] } }, c.data || {});
  let quota = false;
  const makeArea = (box, name) => {
    const fire = (k, newValue, oldValue) => listeners.forEach((f) => f(k, clone(newValue), name, clone(oldValue)));
    return {
      data: box,
      async get(k) { if (k === null || k === undefined) return clone(box); const out = {}; for (const x of [].concat(k)) if (box[x] !== undefined) out[x] = clone(box[x]); return out; },
      async set(v) { if (quota) throw new Error('QUOTA_BYTES'); for (const [k, x] of Object.entries(v)) { const old = box[k]; box[k] = clone(x); fire(k, x, old); } },
      async remove(k) { for (const x of [].concat(k)) { const old = box[x]; delete box[x]; if (old !== undefined) fire(x, undefined, old); } },
    };
  };
  const area = makeArea(data, 'local');
  const mem = {}; // 浏览器内存：关闭浏览器就没有了
  const session = makeArea(mem, 'session');
  /* 标签页：一个 X 页面、一个工作台；新开的只记下来 */
  const tabs = { list: [{ id: X_TAB, url: 'https://x.com/home', windowId: 1 }].concat(c.noDesk ? [] : [{ id: DESK_TAB, url: `${DESK_URL}#n=1`, windowId: 1 }]), opened: [], focused: [], onMessage: new Map() };
  tabs.api = {
    // 与真浏览器一样：没有 tabs 权限时，只查得到有站点权限的网页，查不到扩展自己的页面
    query: async ({ url }) => tabs.list.filter((t) => /^https:/.test(t.url) && [].concat(url).some((u) => (u.endsWith('*') ? t.url.startsWith(u.slice(0, -1)) : t.url.split('#')[0] === u))),
    create: async (t) => { const made = { id: 100 + tabs.opened.length, url: t.url, windowId: 1 }; tabs.opened.push(made); tabs.list.push(made); return made; },
    update: async (id, x) => { const t = tabs.list.find((y) => y.id === id); if (x.url && t) t.url = x.url; if (x.active) tabs.focused.push(id); return t; },
    sendMessage: async (id, msg) => { const f = tabs.onMessage.get(id); if (!f) throw new Error('Receiving end does not exist'); return clone(await f(clone(msg))); },
  };
  const runtime = Object.assign({}, RUNTIME, { getContexts: async () => tabs.list.filter((t) => t.url.startsWith('chrome-extension:')).map((t) => ({ contextType: 'TAB', tabId: t.id, windowId: t.windowId, documentUrl: t.url })) });
  let hold = null;
  const fxClient = FX.createClient({ now: () => NOW, fetch: async (url, init) => {
    fxCalls.push({ url, init });
    if (hold) await hold;
    const id = url.split('/').pop().split('?')[0];
    const body = { code: 200, status: { type: 'status', id, url: `https://x.com/park_a/status/${id}`, text: '北宁安和工业园一期招商公告 RAWNET', author: { id: '77', screen_name: 'park_a', name: 'A' }, created_timestamp: (NOW - 10 * H) / 1000, views: 5000, likes: 1, reposts: 1, quotes: 0, replies: 1 }, thread: [], replies: [
      { type: 'status', id: ID(3001), text: '夜班下班以后还有班车吗？RAWNET', author: { id: '88', screen_name: 'reader_a', name: 'r' }, created_timestamp: NOW / 1000, replying_to: { screen_name: 'park_a', status: id } },
      { type: 'status', id: ID(3002), text: '我自己的回复 OWNREPLY', author: { id: '99', screen_name: ME, name: 'me' }, created_timestamp: NOW / 1000, replying_to: { screen_name: 'park_a', status: id } }] };
    return { status: 200, url, redirected: false, type: 'cors', headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) }, text: async () => JSON.stringify(body) };
  } });
  const deps = { storageArea: area, sessionArea: session, tabs: tabs.api, runtime, now: () => NOW, fxClient, permissions: { contains: async () => c.granted !== false }, fetchImpl: c.aiFetch };
  const send = (msg, sender) => new Promise((res) => Bg.handleRuntimeMessage(clone(msg), sender || X_SENDER, (r) => res(clone(r)), deps));
  return { area, data, mem, session, tabs, fxCalls, send, listeners, setQuota: (v) => { quota = v; }, holdNet: () => { let go; hold = new Promise((r) => { go = r; }); return () => { hold = null; go(); }; }, config: () => Safety.normalizeConfig(data['xcos:config']) };
}

const decode = (s) => String(s).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
/** 画面里的控件：标签、dataset、是否停用、文字 */
function controls(html) {
  return [...String(html).matchAll(/<(button|input|textarea|select)\b([^>]*)>([\s\S]*?)(?=<\/\1>|<(?:button|input|textarea|select)\b|$)/g)].map((m) => {
    const dataset = {};
    for (const a of m[2].matchAll(/data-([a-z-]+)="([^"]*)"/g)) dataset[a[1].replace(/-([a-z])/g, (_, x) => x.toUpperCase())] = decode(a[2]);
    return { tag: m[1], dataset, disabled: /\sdisabled\b/.test(m[2]), text: decode(m[3].replace(/<[^>]+>/g, '')).trim() };
  });
}

const helpersFor = (st) => ({ L: (zh, en) => (st.lang === 'en' ? en : zh), esc: (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'), fmtAgo: () => '刚刚', fmtCount: String, lang: st.lang, now: NOW });

/** 两个标签页共用的部分：控制器、存储通知、从画面上找按钮来点 */
function tabOf(m, c, sender, host, draw) {
  const ui = { copilot: null };
  const log = { ai: [], calls: [], drafts: [], sequels: [], copied: [], saved: [], renders: 0 };
  const st = { handle: c.handle || ME, lang: c.lang || 'zh', n: 0 };
  const ctl = UI.createController(Object.assign({
    config: m.config, now: () => (c.clock ? c.clock() : NOW), newId: () => `${c.tab || 't'}${sender.tab.id}-${(st.n += 1)}`, rand: () => 0.42,
    loadState: async (handle) => ({ events: clone(m.data[O.storageKey(handle)]), rules: clone(m.data[O.rulesKey(handle)]), brief: clone(m.data[BR.storageKey(handle)]), briefUsage: clone(m.data[BR.USAGE_KEY]) }),
    sendBrief: (x) => m.send(x, sender), login: () => (typeof c.login === 'function' ? c.login() : c.login === undefined ? st.handle : c.login),
    sendOp: (handle, store, op) => m.send({ type: 'xcos:opp-op', handle, store, op }, sender),
    sendFx: (x) => m.send(Object.assign({ type: 'xcos:fx-read' }, x), sender), abortFx: (x) => { m.send(Object.assign({ type: 'xcos:fx-abort' }, x), sender); },
    openWorkbench: (to) => m.send({ type: 'xcos:opp-open', to }, sender),
    getHandle: () => st.handle, getAcct: () => st.acct, getUi: () => ui, render: () => { log.renders += 1; }, lang: () => st.lang,
    copy: async (t) => { log.copied.push(t); return true; }, dayOf: (ms) => new Date(ms).toISOString().slice(0, 10), clock: (ms) => TZ.wallClock(ms, (m.data.settings || {}).timezone),
  }, host({ ui, log, st })));
  m.listeners.push((k, v, area, old) => {
    if (area === 'session') { if (sender === DESK_SENDER) { if (k.startsWith(O.INBOX_PREFIX)) ctl.onInbox(k, v); else if (k === O.HANDOFF_KEY) ctl.onHandoff(v, old); } return; }
    if (k === 'xcos:config') ctl.onConfigChange(); else if (k.startsWith('xcos:')) ctl.onStorageChange(k, v);
  });
  const html = (w) => draw(ctl, helpersFor(st), ui, w);
  const find = (act, x, w) => {
    const list = controls(html(w)).filter((b) => b.dataset.act === act && (!x || Object.entries(x).every(([k, v]) => (k === 'text' ? b.text.includes(v) : b.dataset[k] === v))));
    assert.ok(list.length, `画面上没有 ${act} ${JSON.stringify(x || {})}`);
    return list[0];
  };
  const click = async (act, x, w) => { const b = find(act, x, w); assert.equal(b.disabled, false, `${act} 是停用的`); return ctl.onAction(act, b.dataset); };
  const type = (field, value, w) => { const el = controls(html(w)).find((b) => b.dataset.oppField === field || b.dataset.oppDo === field); assert.ok(el, `画面上没有输入框 ${field}`); ctl.onInput({ dataset: el.dataset, value }); };
  return { ctl, ui, log, st, html, find, click, type, has: (act, w) => controls(html(w)).some((b) => b.dataset.act === act), text: (w) => decode(html(w).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')), ready: async () => { const s = ctl.session(); if (s) await s.ready; await tick(); } };
}

const accountOf = (c) => { const a = Object.assign(S.emptyAccount(c.handle || ME), { posts: clone(c.posts || [OWN_POST, OWN_REPLY]), pagePosts: clone(c.pagePosts || []) }); if (c.radar !== false) S.mergeRadarData(a, clone(c.radar || STORY), NOW); return a; };

/** X 标签页：侧边栏的小入口、写稿面板、续篇面板 */
function xTab(m, o) {
  const c = o || {};
  const t = tabOf(m, c, X_SENDER, ({ ui, log, st }) => {
    st.acct = accountOf(c);
    const creator = Object.assign({
      blockedHandles: () => c.blocked || [], handledPosts: () => c.handled || null, viewSamples: () => [], factsFor: (id) => (c.seen || []).find((x) => x.id === id) || null, knownReplies: (id) => (c.replies || {})[id] || [],
      gateFor: () => c.gate || { action: '', hardBlock: false, handled: '' }, targetFor: (id) => (c.noTarget ? null : { id }),
    }, c.creator || {});
    return {
      place: 'x', creator: (name, ...a) => { log.calls.push([name]); return creator[name] ? creator[name](...a) : undefined; },
      collected: async (handle) => (await m.send({ type: 'xcos:opp-inbox', handle, items: [] })).ids, sendInbox: (handle, items) => m.send({ type: 'xcos:opp-inbox', handle, items }),
      saveDraft: (cp) => log.saved.push(t.ctl.adoptedView(cp)), syncOn: () => true, waitTarget: async (id) => creator.targetFor(id),
      openDraft: (d) => { log.drafts.push(d); ui.copilot = { open: true, mode: d.mode, sendAs: d.sendAs, source: d.source, templateId: d.templateId || 'contrarian', topic: d.freeTopic || '', idea: '', drafts: [], draftIdx: 0, text: '', draftCache: {}, research: d.research }; return true; },
      openSequel: (p) => { log.sequels.push(p); return ''; },
    };
  }, (ctl, h, ui) => {
    const v = ctl.copilotView(ui.copilot);
    const sv = ui.copilot && ui.copilot.mode === 'sequel' ? ctl.sequelView(ui.copilot.sequel) : null;
    return `${v ? OV.copilotHead(v, h) + OV.copilotFoot(v, ui.copilot, h) : ''}${sv ? OV.sequelLink(sv, h) + OV.sequelReview(sv, h) : ''}${ctl.session() ? OV.workbenchButton(ctl.briefCount(), h) + STORY.map((x) => OV.rowButton(ctl.rowState(x.id), x.id, h)).join('') + OV.benchmarkButton('park_a', h) : ''}`;
  });
  m.tabs.onMessage.set(X_TAB, async (msg) => (msg.type === 'xcos:opp-ask' ? t.ctl.answer(msg.handle, msg.ids) : { ok: t.ctl.enabled() }));
  /** 与 main.js 的 takeFromWorkbench 相同的次序：来取 → 打开面板 → 回报结果 */
  t.take = async (tabId) => {
    const from = Object.assign({}, X_SENDER, { tab: { id: tabId || X_TAB } });
    const r = await m.send({ type: 'xcos:opp-take', handle: t.st.handle }, from);
    if (!r.ok) return r.code;
    const why = await t.ctl.receive(r.kind, r.payload);
    await m.send(Object.assign({ type: 'xcos:opp-take', handle: t.st.handle }, why ? { failed: why } : { done: true }), from);
    return why;
  };
  return t;
}

/** 工作台标签页 */
function deskTab(m, o) {
  const c = o || {};
  return tabOf(m, c, DESK_SENDER, ({ log, st }) => {
    st.acct = accountOf(c);
    const creator = { blockedHandles: () => c.blocked || [], handledPosts: () => c.handled || null, gateFor: () => c.deskGate || { action: '', hardBlock: false, handled: '' } };
    return {
      place: 'workbench', creator: (name, ...a) => { log.calls.push([name]); return creator[name] ? creator[name](...a) : undefined; },
      loadInbox: async (handle) => clone(m.mem[O.inboxKey(handle)]) || null, sendDraft: (x) => m.send(Object.assign({ type: 'xcos:opp-handoff' }, x), DESK_SENDER),
      askPages: async (handle, ids) => O.mergeAnswers(await Promise.all(m.tabs.list.filter((t) => t.url.startsWith('https://x.com/')).map((t) => m.tabs.api.sendMessage(t.id, { type: 'xcos:opp-ask', handle, ids }).catch(() => [])))),
      aiStatus: async () => ({ ready: true, reason: '', channel: '测试模型' }), aiChat: async (req) => { log.ai.push(req); return typeof c.reply === 'function' ? c.reply(req) : { ok: false, error: '没有模型' }; }, aiAbort: (id) => { log.calls.push(['abort', id]); },
    };
  }, (ctl, h) => { const v = ctl.pageView(); if (!v) return ''; const b = OV.board(v, h); return b.top + b.side + b.main + b.toast; });
}

/**
 * 同一台电脑上的工作台与 X 页面。研究在 desk 里做，写稿在 x 里做；w 为 'cp' 时看 X 页面的画面。
 * 点「用这个角度写」之后，后台打开的标签页由 x 充当。
 */
function page(m, o) {
  const c = o || {};
  const x = xTab(m, c);
  const desk = deskTab(m, c);
  const on = (w) => (w === 'cp' ? x : desk);
  return {
    x, desk, ctl: desk.ctl, cp: x.ctl, ui: x.ui, log: x.log, ai: desk.log.ai, copied: desk.log.copied, st: desk.st,
    html: (w) => on(w).html(), find: (a, d, w) => on(w).find(a, d), type: (f, v, w) => on(w).type(f, v), has: (a, w) => on(w).has(a), text: (w) => on(w).text(),
    click: async (a, d, w) => { const r = await on(w).click(a, d); if (a === 'opp-write' && r) await x.take(m.tabs.opened[m.tabs.opened.length - 1].id); return r; },
    ready: async () => { await x.ready(); await desk.ready(); },
  };
}

const rowsOf = (l) => [...l.bm, ...l.mine, ...l.live, ...l.history];
async function openStory(p, n) {
  await p.ready();
  await p.click('opp-open', { v: rowsOf(p.ctl.pageView().list).find((x) => x.ev.memberIds.includes(ID(n || 1001))).ev.representativeId });
}

/* ---------- 一次完整的离线流程 ---------- */

test('T18 没有网络、没有模型：从研究到写稿、续篇、错题本都走得完', async () => {
  const m = machine();
  const p = page(m);
  assert.match(p.html('cp'), /data-act="opp-workbench"/);
  await openStory(p);

  // ① 同一事件：公告、转载、实测、修订在一起，海防的同名园区不在
  const ev = p.ctl.pageView().detail.ev;
  assert.deepEqual(ev.memberIds.slice().sort(), [1001, 1002, 1003, 1004, 1005].map(ID));
  assert.match(p.text(), /转述/);

  // ② 读者问题：粘贴评论，末班车只答了一半
  await p.click('opp-sec', { v: 'questions' });
  p.type('w:paste', '@reader_a：夜班下班以后还有班车吗？\n@reader_b：夜班下班之后有没有班车？\n@reader_c：厉害👍\n@reader_d：租金包含管理费吗？');
  await p.click('opp-read-paste');
  const { gaps, analysis } = p.ctl.pageView().detail;
  assert.equal(analysis.read, true);
  assert.ok(gaps.some((g) => /班车/.test(g.question) && g.askerCount === 2 && g.state !== 'answered'), '两个人问了同一件事');

  // ③ 主张与证据：两笔金额分开，核对以后才算数
  await p.click('opp-sec', { v: 'claims' });
  assert.match(p.text(), /2 亿元/);
  assert.match(p.text(), /3 亿元/);
  await p.click('opp-claim-pick');
  assert.equal(p.ctl.pageView().detail.claims[0].state, 'pending');
  await p.click('opp-ev-open');
  p.type('w:evText', '公告第 2 版写明一期投资额 3 亿元');
  p.type('w:evUrl', `${NOTICE}?version=2`);
  await p.click('opp-ev-add');
  assert.notEqual(p.ctl.pageView().detail.claims[0].state, 'confirmed', '加了依据也不会自己变成已核对');
  await p.click('opp-claim-ok');
  assert.equal(p.ctl.pageView().detail.claims[0].state, 'confirmed');

  // ④ 增量与角度：缺本人材料时写明缺什么
  await p.click('opp-sec', { v: 'gain' });
  await p.click('opp-gain', { v: 'tested' });
  assert.ok(p.ctl.pageView().detail.increment.lacks.some((x) => /亲测要有你自己的记录/.test(x)));
  p.type('w:own', '12-20 晚上 21:35 到北门，21:40 末班车开走；凌晨 2 点打车回市区 55 元');
  p.type('i:added', '夜班 2 点下班没有班车，打车一趟 55 元，便宜的房租要先减掉这笔钱');
  assert.equal(p.ctl.pageView().detail.increment.ok, true);
  p.type('w:angleTitle', '先看末班车，再看房租');
  await p.click('opp-angle-add');
  await p.click('opp-gain-save');
  const mine = p.ctl.pageView().detail.angles.find((a) => a.title === '先看末班车，再看房租');
  await p.click('opp-write', { v: mine.id });
  assert.equal(p.log.drafts.length, 1);
  assert.match(p.html('cp'), /将发送的材料/);

  // ⑤ 续篇：只能关联本人已同步的帖子
  await p.click('opp-sec', { v: 'own' });
  await p.click('opp-own-pick', { v: OWN_POST.id });
  assert.equal(p.ctl.pageView().detail.ownPost.id, OWN_POST.id);
  await p.click('opp-seq-pick', { v: OWN_POST.id });
  assert.equal(p.ctl.pageView().sequel.directions.length, 0, '没有新材料不建议再发一条');
  p.type('s:feedback', '@reader_a：漏了打车费\n@reader_b：能不能补一个案例');
  const v = p.ctl.pageView().sequel;
  assert.ok(v.checklist.length >= 2);
  assert.equal(v.directions.length, 2);
  await p.click('opp-seq-use', { v: v.checklist[0].id });
  p.type('s:records', '12-22 又走了一趟，打车 55 元');
  await p.click('opp-seq-material');
  await p.click('opp-seq-send');
  assert.equal(await p.x.take(m.tabs.opened[m.tabs.opened.length - 1].id), '');
  assert.equal(p.log.sequels[0].parentId, OWN_POST.id);
  assert.ok(['case', 'qa', 'fix', 'data'].includes(p.log.sequels[0].value));
  assert.match(p.log.sequels[0].material, /打车 55 元/);

  // ⑥ 错题本：确认后才生效，只提示一次
  p.ui.copilot = null;
  await p.click('opp-view', { v: 'rules' });
  await p.click('opp-rule-new');
  p.type('r:text', '出现月租金时注明管理费是否另计');
  p.type('r:trigger', '月租+美元');
  p.type('r:exception', '管理费');
  await p.click('opp-rule-save');
  p.ui.copilot = { open: true, mode: 'post', source: { id: '1', text: '' }, templateId: 'contrarian', topic: '', idea: '', drafts: ['月租 350 美元', '月租 350 美元，已含管理费'], draftIdx: 0, draftCache: {} };
  assert.equal(p.cp.copilotView(p.ui.copilot).hits.length, 1);
  p.ui.copilot.draftIdx = 1;
  assert.equal(p.cp.copilotView(p.ui.copilot).hits.length, 0);

  assert.equal(m.fxCalls.length, 0);
  assert.equal(p.ai.length, 0);
  assert.ok(!p.log.calls.concat(p.desk.log.calls).some(([name]) => /decide|feedback|vote|choose|handle[A-Z]/.test(name)), '研究不写反馈、不标成已处理');
});

/* ---------- 关闭与默认状态 ---------- */

test('T01 默认关闭：没有入口、不建会话、写稿的提示词与缓存键不变；画面与没加载这个模块时逐字相同', () => {
  const m = machine({ flags: { enabled: false, fx: true, ai: true } });
  const p = page(m);
  assert.equal(p.ctl.session(), null);
  assert.equal(p.ctl.pageView(), null);
  assert.equal(p.cp.session(), null);
  const cp = { open: true, mode: 'post', source: { id: '1' }, drafts: ['x'], draftIdx: 0 };
  assert.equal(p.cp.promptBlock(cp), '');
  assert.deepEqual(p.cp.keyParts(cp), {});
  assert.equal(p.cp.adoptedView(cp), cp);
  assert.equal(p.cp.copilotView(cp), null);
  assert.equal(p.cp.fillProblem(cp, 'x'), '');
  assert.deepEqual(p.cp.answer(ME, [ID(1001)]), [], '关着时不回答工作台');
  assert.equal(p.ui.opp, undefined);

  const before = globalThis.XP;
  try {
    for (const tab of ['radar', 'benchmarks', 'me']) {
      const draw = () => { const model = V.buildModel(p.x.st.acct, Object.assign({}, S.DEFAULT_SETTINGS, { panelTab: tab }), NOW); return V.render(model, { collapsed: false }); };
      globalThis.XP = undefined;
      const plain = draw();
      globalThis.XP = { opportunityView: OV, opportunityUi: { get: () => p.cp } };
      assert.equal(draw(), plain, tab);
      if (tab !== 'radar') continue;
      m.data['xcos:config'].opportunity.enabled = true;
      const on = draw();
      assert.match(on, /data-act="opp-workbench"/);
      const order = (html) => [...html.matchAll(/data-act="copilot-open"[^>]*data-v="(\d+)"/g)].map((x) => x[1]);
      assert.deepEqual(order(on), order(plain), '打开后原榜的候选与次序也不变');
      m.data['xcos:config'].opportunity.enabled = false;
    }
  } finally { globalThis.XP = before; }
  assert.equal(m.fxCalls.length + p.ai.length, 0);
});

test('回滚：打开着时关闭功能，入口撤下、任务取消、面板收起；已保存的研究与规则还在，重新打开照旧', async () => {
  const m = machine({ flags: { ai: true } });
  let answer;
  const p = page(m, { reply: () => new Promise((r) => { answer = r; }) });
  await openStory(p);
  await p.click('opp-event-save');
  await p.click('opp-sec', { v: 'ai' });
  await p.click('opp-ai-open');
  const run = p.click('opp-ai-run');
  await tick();
  assert.equal(p.ai.length, 1);
  const saved = clone(m.data[EV_KEY]);
  const cfg = m.config();
  cfg.opportunity = { enabled: false, fx: false, ai: false, own: [] };
  p.ui.copilot = { open: true, research: { handle: ME } };
  await m.area.set({ 'xcos:config': cfg });
  assert.equal(p.ctl.pageView(), null);
  assert.equal(p.html(), '');
  assert.equal(p.ui.copilot.open, false);
  assert.ok(p.desk.log.calls.some(([n]) => n === 'abort'));
  answer({ ok: true, text: '{}' });
  assert.equal(await run, false, '迟到的结果不采用');
  assert.deepEqual(m.data[EV_KEY], saved);
  await m.area.set({ 'xcos:config': Object.assign(m.config(), { opportunity: { enabled: true, fx: false, ai: false, own: [] } }) });
  await p.ready();
  assert.equal(Object.keys(p.ctl.session().state.events).length, 1);
});

/* ---------- 联网与模型都要用户点 ---------- */

test('打开、排序、展开、返回、切账号都不联网、不调用模型；点了才请求一次，正文不落存储', async () => {
  const m = machine({ flags: { fx: true, ai: true } });
  const p = page(m);
  await openStory(p);
  for (const v of ['claims', 'gain', 'own', 'ai']) await p.click('opp-sec', { v });
  await p.click('opp-ai-open');
  assert.match(p.text(), /将发送：来源 \d+\/\d+ 段、评论 0 条/);
  await p.click('opp-back');
  for (const v of ['growth', 'saves', 'questions', 'default']) await p.click('opp-sort', { v });
  p.st.handle = 'second_me';
  p.ctl.onHandle('second_me');
  p.st.handle = ME;
  assert.equal(p.ctl.session().anchor, '', '切走再回来：重新开始');
  assert.deepEqual([m.fxCalls.length, p.ai.length], [0, 0]);

  await openStory(p);
  await p.click('opp-sec', { v: 'questions' });
  await p.click('opp-fx', { k: 'conversation' });
  await tick();
  assert.equal(m.fxCalls.length, 1);
  assert.match(m.fxCalls[0].url, /^https:\/\/api\.fxtwitter\.com\/2\/conversation\/\d+$/);
  assert.ok(p.ctl.pageView().detail.analysis.comments.some((c) => /夜班下班/.test(c.text)));
  assert.ok(!JSON.stringify(p.ctl.pageView().detail.analysis.comments).includes('OWNREPLY'), '本人的回复不进第三方材料');
  await p.click('opp-sec', { v: 'sources' });
  await p.click('opp-event-save');
  const stored = JSON.stringify(m.data);
  assert.ok(!stored.includes('RAWNET') && !stored.includes('OWNREPLY') && !stored.includes('reader_a'));
  assert.equal(p.ai.length, 0);
});

test('Fx 开关没开：画面上没有联网按钮；硬发消息也被后台拒绝', async () => {
  const m = machine();
  const p = page(m);
  await openStory(p);
  assert.equal(p.has('opp-fx'), false);
  assert.equal(p.has('opp-ai-open'), false);
  assert.equal(await p.ctl.onAction('opp-fx', { k: 'status', v: ID(1001) }), false);
  assert.equal((await m.send({ type: 'xcos:fx-read', handle: ME, op: 'status', params: { id: ID(1001) }, known: { author: 'park_a' }, requestId: 'r' })).code, 'disabled');
  assert.equal(m.fxCalls.length, 0);
});

/* ---------- 写稿面板 ---------- */

async function withAngle(p, format) {
  if (!controls(p.html()).some((b) => b.dataset.oppField === 'w:angleTitle')) await p.click('opp-sec', { v: 'gain' });
  p.type('w:angleFormat', format);
  p.type('w:angleTitle', `末班车与房租 ${format}`);
  await p.click('opp-angle-add');
  const a = p.ctl.pageView().detail.angles.find((x) => x.title === `末班车与房租 ${format}`);
  return p.click('opp-write', { v: a.id });
}

test('T08 四种体裁：回复要有原帖、引用保留原作者、长文带提纲；缓存键各不相同；打开不调用模型', async () => {
  const m = machine();
  const p = page(m);
  await openStory(p);
  const keys = [];
  for (const f of ['reply', 'quote', 'post', 'article']) {
    await withAngle(p, f);
    const d = p.log.drafts[p.log.drafts.length - 1];
    assert.equal(d.research.formatIntent, f);
    assert.deepEqual([d.mode, d.sendAs], ['post', f === 'article' ? '' : f], '写法都照帖子的来，怎么发单独记');
    assert.equal(d.templateId, f === 'quote' ? 'quote' : '');
    assert.equal(d.source.authorHandle, 'park_a');
    assert.ok(d.source.url.endsWith(d.source.id));
    if (f === 'reply' || f === 'quote') assert.equal(d.target.id, d.source.id, '目标就是这条原帖');
    assert.equal(m.tabs.opened[m.tabs.opened.length - 1].url, d.source.url, '打开的就是这条原帖');
    if (f === 'article') {
      assert.match(d.research.outline, /^# 末班车与房租/);
      p.ui.copilot.drafts = ['正文'];
      assert.match(p.cp.fillProblem(p.ui.copilot, '正文'), /长文提纲请复制或导出/);
    }
    keys.push(JSON.stringify(p.cp.keyParts(p.ui.copilot)));
  }
  assert.equal(new Set(keys).size, 4);
  assert.ok(keys.every((k) => !/末班车|park_a|my_account/.test(k)), '键里只有哈希，没有文字');
  assert.equal(p.ai.length + m.fxCalls.length, 0);

  const q = page(machine(), { noTarget: true });
  await openStory(q);
  await withAngle(q, 'reply');
  q.ui.copilot.drafts = ['可以坐车'];
  assert.match(q.cp.fillProblem(q.ui.copilot, '可以坐车'), /找不到要回复的原帖/);
});

test('T08 材料：默认只勾角度，勾选的才进提示词；改一项材料或规则，缓存键跟着变；粗鄙流不带材料', async () => {
  const p = page(machine());
  await openStory(p);
  await withAngle(p, 'post');
  const { copilot } = p.ui;
  const first = p.cp.promptBlock(copilot);
  assert.match(first, /末班车与房租 post/);
  assert.ok(!first.includes('实地去了安和工业园'), '没勾选的来源不发送');
  const k1 = p.cp.keyParts(copilot).researchRev;
  const item = controls(p.html('cp')).filter((b) => b.dataset.act === 'opp-cp-item').find((b) => /实地去了/.test(b.text));
  await p.cp.onAction('opp-cp-item', item.dataset);
  assert.match(p.cp.promptBlock(copilot), /实地去了安和工业园/);
  assert.notEqual(p.cp.keyParts(copilot).researchRev, k1);
  copilot.templateId = 'coarse_satire';
  assert.match(p.text('cp'), /粗鄙流不带研究材料/);
});

test('T06 / T07 没核对的数字：换写法丢了标记会补回；删掉依据后原来的核对失效，草稿不能填入', async () => {
  const p = page(machine());
  await openStory(p);
  await p.click('opp-sec', { v: 'claims' });
  await p.click('opp-claim-pick');
  await withAngle(p, 'post');
  const { copilot } = p.ui;
  const claim = p.ctl.pageView().detail.claims[0].claim;
  copilot.drafts = p.cp.guardDrafts(copilot, [`这个园区投资额 ${claim.value}，先看末班车`]);
  assert.match(copilot.drafts[0], /【待核实】/);
  assert.match(p.cp.fillProblem(copilot, copilot.drafts[0]), /还没核实|待核实/);
  assert.match(p.cp.fillProblem(copilot, copilot.drafts[0].replace(/【待核实】/g, '')), /还没核实/, '手动删掉标记也不放行');
  assert.equal(p.cp.fillProblem(copilot, '先看末班车，再看房租'), '');

  await p.click('opp-sec', { v: 'claims' });
  await p.click('opp-ev-open');
  p.type('w:evText', `公告写明一期投资额 ${claim.value}`);
  p.type('w:evUrl', NOTICE);
  await p.click('opp-ev-add');
  await p.click('opp-claim-ok');
  assert.equal(p.cp.fillProblem(copilot, `投资额 ${claim.value}`), '');
  await p.click('opp-ev-del');
  assert.notEqual(p.ctl.pageView().detail.claims[0].state, 'confirmed');
  assert.match(p.cp.fillProblem(copilot, `投资额 ${claim.value}`), /还没核实/);
});

test('T09 行动限制：已跳过、硬拦截、先核实的帖子从工作台进来也绕不过去；看研究不会改动这些记录', async () => {
  for (const [gate, opens] of [[{ action: 'PRIORITY_REPLY', hardBlock: true }, false], [{ action: 'SKIP' }, false], [{ action: 'PRIORITY_REPLY', handled: 'SKIP' }, false], [{ action: 'VERIFY_FIRST' }, true]]) {
    const m = machine();
    const p = page(m, { gate, seen: STORY });
    await openStory(p);
    if (!opens) {
      await p.click('opp-sec', { v: 'gain' });
      p.type('w:angleTitle', '末班车与房租');
      await p.click('opp-angle-add');
      const b = p.find('opp-write');
      assert.equal(b.disabled, true, '按钮停用：X 页面说不行，工作台就不行');
      await p.ctl.onAction('opp-write', b.dataset);
      assert.equal(p.log.drafts.length, 0, `${JSON.stringify(gate)}：绕过按钮也不行`);
      assert.match(p.text(), /不能从这里写稿/);
      assert.equal(m.tabs.opened.length, 0);
    } else {
      await withAngle(p, 'reply');
      assert.equal(p.log.drafts.length, 1);
      p.ui.copilot.drafts = ['可以坐车'];
      assert.match(p.cp.fillProblem(p.ui.copilot, '可以坐车'), /核对后再填入/);
    }
    assert.ok(p.log.calls.every(([n]) => ['blockedHandles', 'handledPosts', 'viewSamples', 'factsFor', 'gateFor', 'targetFor', 'knownReplies'].includes(n)), '只读');
  }
});

test('T09 手动转交：编号对不上、材料变过都不收；收下的主张一律是待核实', async () => {
  const p = page(machine({ flags: { ai: true } }));
  await openStory(p);
  await p.click('opp-sec', { v: 'questions' });
  p.type('w:paste', '@reader_a：夜班下班以后还有班车吗？');
  await p.click('opp-read-paste');
  await p.click('opp-sec', { v: 'ai' });
  await p.click('opp-ai-open');
  await p.click('opp-ai-copy');
  const { requestId } = p.ctl.pageView().detail.w.ai;
  assert.ok(p.copied[0].includes(requestId));
  for (const s of ['park_a', 'reader_a', ME, 'https://']) assert.ok(!p.copied[0].includes(s), s);
  const body = (id) => `\`\`\`json\n${JSON.stringify({ requestId: id, topic: '班车', sourceGroups: [], gaps: [{ id: 'G1', question: '夜班后有班车吗？', commentRefs: ['C1'], answerState: 'partial', answerRefs: ['S1'], missing: '下班时间' }], claims: [{ id: 'K1', statement: '一期投资额 2 亿元', supportRefs: ['S1'], conflictRefs: [], checkNext: '核对版本' }], angles: [{ title: '先看末班车', infoGain: '对照下班时间与末班车', format: 'post', gapRefs: ['G1'], claimRefs: ['K1'], sourceRefs: ['S1'], nextStep: '补时间' }] })}\n\`\`\``;
  p.type('a:reply', body('other-id'));
  await p.click('opp-ai-submit');
  assert.equal(p.ctl.pageView().detail.w.ai.result, null);
  p.type('a:reply', body(requestId));
  await p.click('opp-ai-submit');
  assert.ok(p.ctl.pageView().detail.w.ai.result, p.ctl.pageView().detail.w.ai.error);
  await p.click('opp-ai-take', { k: 'angle' });
  assert.deepEqual(p.ctl.pageView().detail.claims.map((c) => c.state), ['pending']);
  assert.equal(p.ai.length, 0, '手动转交不调用模型');
});

/* ---------- 续篇 ---------- */

test('T10 只有本人已同步的帖子能当续篇原帖；别人的、没同步的都不行，伪造消息也被后台拒绝', async () => {
  const m = machine();
  const p = page(m);
  await openStory(p);
  await p.click('opp-sec', { v: 'own' });
  assert.ok(!p.has('opp-seq-pick'), '第三方帖子没有续写按钮');
  for (const ref of [`https://x.com/park_a/status/${ID(1001)}`, `https://x.com/${ME}/status/${ID(9999)}`]) {
    p.type('w:ownRef', ref);
    await p.click('opp-own-find');
    assert.equal(p.ctl.pageView().detail.ownPost, null, ref);
  }
  await p.click('opp-sec', { v: 'sources' });
  await p.click('opp-event-save');
  const saved = Object.values(m.data[EV_KEY].events)[0];
  const r = await m.send({ type: 'xcos:opp-op', handle: ME, store: 'events', op: { type: 'patch', opId: 'forged', id: saved.id, baseRev: saved.rev, epoch: m.data[EV_KEY].epoch, patch: { ownPostId: ID(1001) } } });
  assert.equal(Object.values(m.data[EV_KEY].events)[0].ownPostId || '', '', JSON.stringify(r.code));
  await p.click('opp-sec', { v: 'own' });
  p.type('w:ownRef', `https://x.com/${ME}/status/${OWN_REPLY.id}`);
  await p.click('opp-own-find');
  assert.equal(p.ctl.pageView().detail.ownPost.id, OWN_REPLY.id, '没有浏览量的普通回复也可以手选');
  await p.click('opp-seq-pick', { v: OWN_REPLY.id });
  assert.equal(p.ctl.session().seq.parentId, OWN_REPLY.id);
  assert.equal(await p.ctl.onAction('opp-seq-pick', { v: ID(1001) }), false, '别人的帖子不能拿来续写');
  assert.equal(m.fxCalls.length, 0, '本人的帖子不对外查询');
});

test('我后来发的帖子：直接搜当前账号，不联网；不相干的回复不列；刚发的从主页上看到的里找', async () => {
  const acct = { handle: ME, updated: { content: NOW - 2 * H }, posts: [
    { id: ID(2101), kind: 'reply', text: '@reader_x 这个点子很好呢！', createdAt: NOW - H, impressions: 5 },
    { id: ID(2102), kind: 'reply', text: '@reader_y 人家要的是钱到账', createdAt: NOW - H + 1, impressions: 9 },
    { id: ID(2103), kind: 'post', text: '周末吃了一碗鸭肉粉', createdAt: NOW - H + 2, impressions: 1200 },
    { id: ID(2104), kind: 'post', text: '很久以前寫過一次夜班房租', createdAt: NOW - 60 * 24 * H, impressions: 88 },
  ], pagePosts: [{ id: ID(2105), kind: 'post', text: '刚发的：夜班工人的房租我又算了一遍', createdAt: NOW - 60000, impressions: 3 }], radar: { updatedAt: NOW - 60000, items: STORY } };
  const m = machine({ data: { [`acct:${ME}`]: acct } });
  const p = page(m, { posts: acct.posts, pagePosts: acct.pagePosts });
  await openStory(p);
  await p.click('opp-sec', { v: 'own' });
  assert.ok(!/这个点子很好|人家要的是钱/.test(p.html()), '不相干的回复不列');
  assert.match(p.html(), /鸭肉粉/);
  assert.match(p.html(), /刚发的：夜班工人/);
  assert.match(p.html(), /存在本机的 5 条里找，不联网/);
  p.type('w:ownRef', '房租 夜班');
  await p.click('opp-own-find');
  const f = p.ctl.pageView().detail.ownFind;
  assert.deepEqual(f.hits.map((x) => x.id), [ID(2105), ID(2104)], '简繁都能搜到，旧的也在');
  assert.match(p.html(), /找到 2 条/);
  p.type('w:ownRef', '点子');
  await p.click('opp-own-find');
  assert.match(p.html(), /这个点子很好/);
  p.type('w:ownRef', '没有这句 <b>');
  await p.click('opp-own-find');
  assert.match(p.html(), /没有找到同时带有这些字的帖子：没有这句 &lt;b&gt;/);
  await p.click('opp-own-reset');
  assert.equal(p.ctl.pageView().detail.ownFind.query, '');
  await p.click('opp-own-pick', { v: ID(2105) });
  assert.equal(p.ctl.pageView().detail.ownPost.id, ID(2105), '主页上看到的也能关联');
  await p.click('opp-seq-pick', { v: ID(2105) });
  assert.match(p.html(), /还没进「内容」页的数据/);
  assert.deepEqual([m.fxCalls.length, m.tabs.opened.length], [0, 0]);
});

test('T10 订正窗口：两小时内可以复查、当天可以记订正，过后不再出现；没有可靠读数时不给倍数', async () => {
  let at = NOW;
  const p = page(machine(), { clock: () => at });
  await p.ready();
  await p.click('opp-view', { v: 'sequel' });
  await p.click('opp-seq-pick', { v: OWN_POST.id });
  const win = () => p.ctl.pageView().sequel.window;
  const sq = p.ctl.session().seq;
  assert.deepEqual(win(), { recheck: true, revise: true });
  await p.click('opp-seq-v2');
  assert.equal(sq.value, '', '没写清原说法不记');
  p.type('s:before', '便宜 40 美元');
  p.type('s:after', '便宜 30 美元');
  await p.click('opp-seq-v2');
  assert.equal(sq.value, 'fix');
  assert.match(sq.valueNote, /便宜 40 美元.*便宜 30 美元/);
  at = NOW + 4 * H;
  assert.deepEqual(win(), { recheck: false, revise: true });
  at = NOW + 40 * H;
  assert.deepEqual(win(), { recheck: false, revise: false });
  assert.doesNotMatch(read('src/content/opportunity-view.js'), /anomaly|五倍/);
});

/* ---------- 错题本 ---------- */

test('T12 规则：换语言、换账号、停用、本次忽略、删除都立即失效，撤销删除才回来；不产生选帖反馈', async () => {
  const m = machine();
  const p = page(m);
  await p.ready();
  await p.click('opp-view', { v: 'rules' });
  await p.click('opp-rule-new');
  p.type('r:text', '写到 350 时注明管理费是否另计');
  p.type('r:trigger', '350');
  p.type('r:lang', 'zh');
  await p.click('opp-rule-save');
  const cp = { open: true, mode: 'post', source: { id: '1', text: '' }, templateId: 'contrarian', topic: '', idea: '', drafts: ['月租 350 美元'], draftIdx: 0, draftCache: {} };
  p.ui.copilot = cp;
  const hits = () => p.cp.copilotView(cp).hits.length;
  assert.equal(hits(), 1);
  assert.equal(p.cp.promptBlock(cp), '', '没选中就不进提示词');
  await p.click('opp-cp-rule-use', null, 'cp');
  assert.match(p.cp.promptBlock(cp), /管理费是否另计/);
  assert.ok(p.cp.keyParts(cp).rulesRev);
  cp.drafts = ['The monthly rent is 350 dollars, ten minutes from the gate.'];
  assert.equal(hits(), 0, '英文稿不提示');
  cp.drafts = ['月租 350 美元'];
  await p.click('opp-rule-toggle', { k: '0' });
  assert.deepEqual([hits(), p.cp.promptBlock(cp), Object.keys(p.cp.keyParts(cp)).length], [0, '', 0], '停用后，已经选中的也不再带');
  await p.click('opp-rule-toggle', { k: '1' });
  await p.click('opp-cp-rule-skip', null, 'cp');
  assert.equal(hits(), 0, '本次忽略');
  cp.ruleOff = [];
  assert.equal(hits(), 1);
  await p.click('opp-rule-del');
  assert.equal(hits(), 1, '第一次点只是确认');
  await p.click('opp-rule-del');
  assert.equal(hits(), 0);
  assert.equal(Object.keys(m.data[RULES_KEY].rules).length, 0);
  await p.click('opp-rule-undo');
  assert.equal(hits(), 1);
  p.x.st.handle = 'praying_me';
  p.cp.onHandle('praying_me');
  p.ui.copilot = Object.assign({}, cp, { open: true });
  await p.ready();
  assert.equal(p.cp.copilotView(p.ui.copilot).hits.length, 0, '别的账号不继承');
  assert.deepEqual(Object.keys(m.data).filter((k) => /learn|vote|xcos:data/.test(k)), []);
});

test('T12 近似与矛盾的规则：先问再合并；改稿只记差异的那一句，点了才存成例子', async () => {
  const m = machine();
  const p = page(m);
  await p.ready();
  await p.click('opp-view', { v: 'rules' });
  const add = async (text, trigger) => { await p.click('opp-rule-new'); p.type('r:text', text); p.type('r:trigger', trigger); await p.click('opp-rule-save'); };
  await add('出现月租金时注明管理费是否另计', '月租+美元');
  await add('写到月租金时注明管理费是否另计', '月租+美元');
  assert.equal(Object.keys(m.data[RULES_KEY].rules).length, 1, '近似的先问');
  assert.match(p.text(), /已有近似的规则/);
  await p.click('opp-rule-merge');
  assert.equal(Object.keys(m.data[RULES_KEY].rules).length, 1);

  const cp = { open: true, mode: 'post', source: { id: '1', text: '' }, templateId: 'contrarian', topic: '', idea: '', firstDrafts: ['园区旁边月租很便宜。整稿的其他内容不应该被存下来。'], drafts: ['园区旁边月租 350 美元 @reader_a。整稿的其他内容不应该被存下来。'], draftIdx: 0, draftCache: {} };
  p.ui.copilot = cp;
  await p.click('opp-cp-rule', null, 'cp');
  p.type('r:text', '租金写具体数字', 'cp');
  p.type('r:trigger', '很便宜', 'cp');
  await p.click('opp-rule-example', null, 'cp');
  await p.click('opp-rule-save', null, 'cp');
  const stored = JSON.stringify(m.data[RULES_KEY]);
  assert.match(stored, /租金写具体数字/);
  assert.ok(!stored.includes('整稿的其他内容') && !stored.includes('reader_a'));
});

test('续篇面板（X）：只留一个去处和「记一条改稿规则」；英文界面里续写方向没有漏翻的句子', async () => {
  const m = machine();
  const p = page(m);
  await p.ready();
  const sq = { handle: ME, view: 'review', parentId: OWN_POST.id, parentText: OWN_POST.text };
  p.ui.copilot = { open: true, mode: 'sequel', sequel: sq };
  assert.ok(!p.html('cp').includes('已保存规则'));
  await p.click('opp-seq-rule', null, 'cp');
  p.type('r:text', '续篇先交代上一条漏了什么', 'cp');
  p.type('r:trigger', '续篇', 'cp');
  await p.click('opp-rule-save', null, 'cp');
  assert.match(p.html('cp'), /已保存规则/);
  assert.match(p.html('cp'), /data-act="opp-seq-rule"/);
  assert.equal(Object.keys(m.data[RULES_KEY].rules).length, 1);
  await p.click('opp-seq-open', null, 'cp');
  assert.deepEqual(O.parseRoute(m.tabs.list.find((t) => t.id === DESK_TAB).url.split('#')[1]), { handle: ME, view: 'sequel', post: OWN_POST.id });

  p.st.lang = 'en';
  await p.ctl.onRoute({ view: 'sequel', post: OWN_POST.id });
  p.type('s:feedback', '@r1: what does it cost per month?\n@r2: could you add a real example?');
  assert.deepEqual(p.ctl.pageView().sequel.directions.map((d) => d.id), ['answer', 'form']);
  const main = [OWN_POST.text, OWN_REPLY.text, '刚刚'].reduce((x, own) => x.split(own).join(''), OV.board(p.ctl.pageView(), helpersFor(p.st)).main);
  assert.doesNotMatch(main, /[\u4e00-\u9fff]/, '除了自己帖子的原文，没有中文');
});

/* ---------- 并发、切换、清除、配额 ---------- */

test('T16 两个标签页：先后保存都留下；另一页清除之后，这一页的材料一起丢掉，写不回去', async () => {
  const m = machine();
  const a = deskTab(m, { tab: 'a' });
  const b = deskTab(m, { tab: 'b' });
  await openStory(a);
  await b.ready();
  await b.click('opp-view', { v: 'rules' });
  await Promise.all([a.click('opp-event-save'), (async () => { await b.click('opp-rule-new'); b.type('r:text', '写清楚范围'); b.type('r:trigger', '投资额'); await b.click('opp-rule-save'); })()]);
  assert.equal(Object.keys(m.data[EV_KEY].events).length, 1);
  assert.equal(Object.keys(m.data[RULES_KEY].rules).length, 1);
  await b.click('opp-view', { v: 'ideas' });
  await openStory(b, 1006);
  await b.click('opp-event-save');
  assert.equal(Object.keys(m.data[EV_KEY].events).length, 2, '后保存的不覆盖先保存的');

  await a.click('opp-sec', { v: 'questions' });
  a.type('w:paste', '@reader_a：夜班下班以后还有班车吗？');
  await a.click('opp-read-paste');
  await XS.createStore(m.area).clear({ scope: 'research' });
  await a.ready();
  assert.equal(m.data[EV_KEY], undefined);
  assert.equal(a.ui.opp.work.size, 0, '内存里的评论也丢掉');
  assert.equal(Object.keys(m.data[RULES_KEY].rules).length, 1, '规则没有跟着清掉');
});

test('T16 请求途中切账号、撤权、清除：结果不写回，也不串到别的账号', async () => {
  for (const how of ['switch', 'off', 'clear']) {
    const m = machine({ flags: { fx: true } });
    const p = page(m);
    await openStory(p);
    await p.click('opp-sec', { v: 'questions' });
    const go = m.holdNet();
    const run = p.click('opp-fx', { k: 'conversation' });
    await tick(); await tick();
    assert.equal(m.fxCalls.length, 1, how);
    if (how === 'switch') { p.st.handle = 'second_me'; p.ctl.onHandle('second_me'); }
    if (how === 'off') await m.area.set({ 'xcos:config': Object.assign(m.config(), { opportunity: { enabled: true, fx: false, ai: false, own: [] } }) });
    if (how === 'clear') await m.area.remove(`acct:${ME}`);
    go();
    await run;
    await tick();
    const s = p.ctl.session();
    const seen = JSON.stringify([...s.picked.values()]) + JSON.stringify([...s.work.values()].map((w) => w.conv || null));
    assert.ok(!seen.includes('RAWNET'), how);
    assert.ok(!JSON.stringify(m.data).includes('RAWNET'), how);
  }
});

test('T16 空间不足：画面说明原因，内存里的编辑还在；腾出空间后可以再存', async () => {
  const m = machine();
  const p = page(m);
  await openStory(p);
  m.setQuota(true);
  assert.equal(await p.click('opp-event-save'), false);
  assert.match(p.text(), /空间/);
  assert.equal(m.data[EV_KEY], undefined);
  assert.equal(p.ctl.pageView().detail.ev.memberIds.length, 5);
  m.setQuota(false);
  await p.click('opp-event-save');
  assert.equal(Object.keys(m.data[EV_KEY].events).length, 1);
});

/* ---------- 数据边界 ---------- */

test('T17 草稿：没点采用不存；采用后只有那一稿，材料、评论、规则、其他候选都不夹带；备份、账号包、云同步同样没有', async () => {
  const MARK = 'PRIVATEMARK';
  const m = machine();
  const p = page(m);
  await openStory(p);
  await p.click('opp-sec', { v: 'questions' });
  p.type('w:paste', `@reader_a：夜班下班以后还有班车吗？${MARK}`);
  await p.click('opp-read-paste');
  await p.click('opp-sec', { v: 'gain' });
  p.type('w:own', `本人记录 ${MARK}`);
  await withAngle(p, 'post');
  const { copilot } = p.ui;
  Object.assign(copilot, { drafts: [`候选一 ${MARK}`, '采用的正文'], angles: [`角度 ${MARK}`], reason: MARK, idea: MARK, draftIdx: 0, text: `候选一 ${MARK}`, draftCache: { k: { drafts: [MARK] } }, generatedTemplateId: 'contrarian' });
  assert.equal(p.cp.adoptedView(copilot), null, '没有采用就没有可存的草稿');
  copilot.draftIdx = 1;
  await p.click('opp-cp-adopt', null, 'cp');
  const kept = p.log.saved[0];
  assert.deepEqual(kept.drafts, ['采用的正文']);
  assert.equal(kept.research, null);
  assert.ok(!JSON.stringify(kept).includes(MARK));
  const entry = XDS.buildEntry(Object.assign({}, kept, { draftCache: { cur: { drafts: kept.drafts } } }), 'cur', { id: 'd1', now: NOW });
  assert.ok(!JSON.stringify(entry || {}).includes(MARK));

  await p.click('opp-sec', { v: 'sources' });
  await p.click('opp-event-save');
  await p.click('opp-view', { v: 'rules' });
  await p.click('opp-rule-new');
  p.type('r:text', `私有规则 ${MARK}`);
  p.type('r:trigger', '月租');
  await p.click('opp-rule-save');
  assert.ok(JSON.stringify(m.data[RULES_KEY]).includes(MARK));
  assert.ok(!JSON.stringify(m.data[EV_KEY]).includes(MARK), '评论原文与本人材料不随事件保存');
  const backup = JSON.stringify(await XS.createStore(m.area).exportBackup(NOW));
  assert.ok(!backup.includes(MARK) && !backup.includes('xcos:opportunity') && !backup.includes('writing-rules'));
  assert.ok(!JSON.stringify(I.split(clone(m.data))).includes(MARK), '云同步的拆分里没有');
  assert.ok(!JSON.stringify(UP.buildAccountPack({ handle: ME, strategy: null, data: {}, growth: null }, NOW)).includes(MARK));
});

test('只从外部接口得来的原文不随草稿保存；用户在页面上读过的照旧', async () => {
  const m = machine();
  const p = page(m, { radar: [] });
  await p.ready();
  await p.click('opp-import-open');
  p.type('o:import', JSON.stringify({ code: 200, status: { type: 'status', id: ID(4001), url: `https://x.com/park_a/status/${ID(4001)}`, text: '外部正文 EXTERNAL，一期投资额 2 亿元', author: { id: '77', screen_name: 'park_a', name: 'A' }, created_timestamp: (NOW - H) / 1000 } }));
  await p.click('opp-import');
  assert.equal(p.ctl.pageView().detail.ev.memberIds.length, 1, p.text());
  await withAngle(p, 'post');
  p.ui.copilot.drafts = ['自己写的正文'];
  await p.click('opp-cp-adopt', null, 'cp');
  assert.ok(!JSON.stringify(p.log.saved[0]).includes('EXTERNAL'));
  assert.equal(p.log.saved[0].source.id, ID(4001), '只留链接');
  assert.equal(m.fxCalls.length, 0);
});

/* ---------- 工作台 ⇄ X 页面 ---------- */

const REPLIES = { [ID(1001)]: [
  { id: ID(5001), author: 'reader_a', text: '夜班下班以后还有班车吗？', parentId: ID(1001), isAuthor: false, createdAt: NOW - H },
  { id: ID(5002), author: 'reader_b', text: '租金包含管理费吗？', parentId: ID(1001), isAuthor: false, createdAt: NOW - H },
] };
const deskUrl = (m) => O.parseRoute(m.tabs.list.find((t) => t.id === DESK_TAB).url.split('#')[1]);

test('「+ 研究」：点一下连同已读评论收进工作台，只在浏览器内存里；不联网、不调用模型、不写硬盘，也不动热点与决策记录', async () => {
  const m = machine();
  const before = JSON.stringify(m.data);
  const p = page(m, { replies: REPLIES });
  await p.ready();
  assert.equal(p.ctl.pageView().list.mine.length, 0);
  await p.click('opp-add', { v: ID(1001) }, 'cp');
  assert.equal(JSON.stringify(m.data), before, '硬盘上什么都没变');
  assert.deepEqual(m.tabs.focused, [], '不切走页面');
  assert.match(p.find('opp-show', { v: ID(1001) }, 'cp').text, /已收进/);
  assert.ok(controls(p.html('cp')).some((b) => b.dataset.act === 'opp-add' && b.dataset.v === ID(1004)), '别的行不受影响');
  const mine = p.ctl.pageView().list.mine;
  assert.equal(mine.length, 1);
  assert.match(p.text(), /我收进来的 1/);
  assert.equal(mine[0].questions.groups.length, 2, '列表上直接看得到问了几件事');

  await p.click('opp-show', { v: ID(1001) }, 'cp');
  assert.deepEqual(deskUrl(m), { handle: ME, post: ID(1001) });
  assert.deepEqual(m.tabs.focused, [DESK_TAB], '工作台已经开着就切过去，不再开新的');
  assert.equal(m.tabs.opened.length, 0);
  await p.ctl.onRoute(deskUrl(m));
  await p.click('opp-sec', { v: 'questions' });
  assert.equal(p.ctl.pageView().detail.analysis.sample, 2, '收进来的评论打开就用上，不必再点一次');
  assert.equal(m.fxCalls.length + p.ai.length, 0);
  assert.ok(!p.log.calls.some(([n]) => /decide|feedback|vote|choose/.test(n)));

  const late = deskTab(m, {});
  await late.ready();
  assert.equal(late.ctl.pageView().list.mine.length, 1, '之后才打开的工作台也收得到');
  assert.equal(xTab(m, { handle: 'second_me' }).ctl.answer(ME, [ID(1001)]).length, 0, '别的账号的页面不回答');
});

test('评论打开就用上：列表与详情口径一致，自己写的不算读者；看的过程中新读到的接在后面，改过的类别不乱', async () => {
  const mine = { id: ID(5009), author: ME, text: '我也想问，末班车是几点？', parentId: ID(1001), isAuthor: false, createdAt: NOW - H };
  const replies = { [ID(1001)]: REPLIES[ID(1001)].concat(mine) };
  const m = machine();
  const p = page(m, { replies });
  await p.ready();
  await p.click('opp-add', { v: ID(1001) }, 'cp');
  const row = p.ctl.pageView().list.mine[0].questions;
  const all = p.ctl.pageView().list;
  assert.equal(all.sources, new Set(all.mine.concat(all.live, all.history, all.bm).flatMap((x) => x.ev.memberIds)).size, '同一条帖子从几个地方读到只数一次');
  assert.deepEqual([row.sample, row.askers], [2, 2]);
  await p.ctl.onRoute({ handle: ME, post: ID(1001), section: 'questions' });
  const seen = () => p.ctl.pageView().detail.analysis;
  assert.deepEqual([seen().sample, seen().askers], [2, 2]);
  assert.ok(!p.text().includes('末班车是几点'));
  const first = seen().groups.map((g) => [g.refs.join(), g.question]);

  replies[ID(1001)] = [{ id: ID(5003), author: 'reader_c', text: '停车位够不够？', parentId: ID(1001), isAuthor: false, createdAt: NOW }].concat(replies[ID(1001)]);
  await p.ctl.refresh();
  assert.equal(seen().sample, 3);
  for (const [ref, q] of first) assert.equal(seen().groups.find((g) => g.refs.join() === ref).question, q, '原来的编号不变');
  assert.equal(m.fxCalls.length + p.ai.length, 0);
});

test('评估面板带着角度过来：工作台里就有这个角度和说明；之后改过的不会被覆盖', async () => {
  const m = machine();
  const p = page(m, { seen: STORY });
  await p.ready();
  assert.equal(await p.cp.openFrom(STORY[0], { angle: { title: '夜班怎么回市区', infoGain: '对照末班车', format: 'reply' }, note: '我去站台看过' }), true);
  await p.ctl.onRoute(deskUrl(m));
  const d = () => p.ctl.pageView().detail;
  assert.equal(p.ctl.session().tab, 'gain');
  assert.equal(d().w.inc.added, '我去站台看过');
  assert.ok(d().angles.some((a) => a.title === '夜班怎么回市区' && a.format === 'reply' && a.mine));
  p.type('i:added', '改过的说明');
  await p.click('opp-angle-del');
  await p.ctl.onRoute(deskUrl(m));
  assert.equal(d().w.inc.added, '改过的说明');
  assert.ok(!d().angles.some((a) => a.title === '夜班怎么回市区'), '删掉的不会自己回来');
});

test('工作台没开着时新开一个标签页；地址里认不出的部分丢掉', async () => {
  const m = machine({ noDesk: true });
  const p = xTab(m, {});
  await p.ready();
  await p.click('opp-bm');
  assert.equal(m.tabs.opened.length, 1);
  assert.ok(m.tabs.opened[0].url.startsWith(`${DESK_URL}#`));
  assert.deepEqual(O.parseRoute(m.tabs.opened[0].url.split('#')[1]), { handle: ME, bm: 'park_a' });
  assert.deepEqual(O.parseRoute('#handle=a/../b&post=12x&view=evil&section=<b>&rule=old&bm=%00'), {});
});

test('交接：只有指定的标签页、同一个账号取得到；取走就删；别的页面与内容脚本拿不到，也不能伪造', async () => {
  const m = machine();
  const p = page(m, {});
  await openStory(p);
  await p.click('opp-sec', { v: 'gain' });
  p.type('w:own', '我的材料 OWNMAT');
  p.type('w:angleTitle', '先看末班车');
  await p.click('opp-angle-add');
  const a = p.ctl.pageView().detail.angles.find((x) => x.mine);
  await p.desk.click('opp-write', { v: a.id });
  const opened = m.tabs.opened[0];
  assert.match(opened.url, /^https:\/\/x\.com\/park_a\/status\/\d+$/);
  assert.ok(!opened.url.includes('OWNMAT') && !JSON.stringify(m.data).includes('OWNMAT'), '材料不进网址，也不写硬盘');
  assert.equal(await p.x.take(X_TAB), 'none', '不是给这个标签页的');
  assert.equal(p.log.drafts.length, 0);
  assert.equal((await m.send({ type: 'xcos:opp-handoff', handle: ME, kind: 'draft', payload: {} })).code, 'untrusted_sender', 'X 页面不能放材料');
  assert.equal((await m.send({ type: 'xcos:opp-forget' })).code, 'untrusted_sender');
  for (const url of ['https://evil.example/', 'https://x.com.evil.example/']) assert.equal((await m.send({ type: 'xcos:opp-inbox', handle: ME, items: [] }, { id: 'ext-test', url })).code, 'untrusted_sender', url);
  assert.equal(await p.x.take(opened.id), '');
  assert.equal(p.log.drafts[0].research.angle.title, '先看末班车');
  assert.equal(m.mem[O.HANDOFF_KEY], undefined);
  assert.match(p.text(), /已在 X 上打开写稿面板/);
  assert.equal(await p.x.take(opened.id), 'none', '不会再打开第二次');
  assert.equal(p.ai.length, 0);
});

test('交接：原帖的页面已经开着就直接用它；X 上是别的账号、那条已不能参与时，回到工作台说明原因', async () => {
  const go = async (o, make) => {
    const m = machine();
    const p = page(m, o);
    await openStory(p);
    if (make) make(m, p);
    await p.click('opp-sec', { v: 'gain' });
    p.type('w:angleFormat', 'reply');
    p.type('w:angleTitle', '先看末班车');
    await p.click('opp-angle-add');
    await p.desk.click('opp-write', { v: p.ctl.pageView().detail.angles.find((x) => x.mine).id });
    return { m, p };
  };
  const { m, p } = await go({}, (x, q) => { x.tabs.list[0].url = q.ctl.pageView().detail.ev.members.find((y) => y.source.id === q.ctl.session().anchor).source.url; });
  assert.equal(m.tabs.opened.length, 0);
  assert.ok(m.tabs.focused.includes(X_TAB));
  assert.equal(await p.x.take(X_TAB), '');
  assert.equal(p.log.drafts[0].sendAs, 'reply');

  const w = await go({}, (_, q) => { q.x.st.handle = 'second_me'; });
  assert.equal(await w.p.x.take(w.m.tabs.opened[0].id), 'wrong_account');
  assert.match(w.p.text(), /X 上登录的是别的账号/);
  assert.equal(w.m.tabs.focused.pop(), DESK_TAB, '切回工作台');
  assert.equal(w.p.log.drafts.length, 0);
  assert.ok(!JSON.stringify(w.m.mem).includes('先看末班车'), '材料已经丢掉');

  let gate = { action: '' };
  const b = await go({ creator: { gateFor: () => gate } });
  gate = { action: '', handled: 'SKIP' };
  assert.equal(await b.p.x.take(b.m.tabs.opened[0].id), 'blocked', '打开之前又点了跳过');
  assert.match(b.p.text(), /已经不能参与/);
  assert.equal(b.p.log.drafts.length, 0);
});

test('关闭功能、清除研究：内存里收着的和没取走的一起丢掉；关着时收不进、打不开', async () => {
  const m = machine();
  const p = page(m, { replies: REPLIES });
  await p.ready();
  await p.click('opp-add', { v: ID(1001) }, 'cp');
  assert.ok(m.mem[O.inboxKey(ME)]);
  assert.equal((await m.send({ type: 'xcos:opp-forget' }, DESK_SENDER)).ok, true);
  assert.deepEqual(Object.keys(m.mem), []);
  await m.area.set({ 'xcos:config': Object.assign(m.config(), { opportunity: { enabled: false, fx: false, ai: false, own: [] } }) });
  assert.equal((await m.send({ type: 'xcos:opp-inbox', handle: ME, items: [{ source: O.sourceFrom(STORY[0], 'page'), replies: [] }] })).code, 'disabled');
  assert.equal((await m.send({ type: 'xcos:opp-handoff', handle: ME, kind: 'draft', payload: {} }, DESK_SENDER)).code, 'disabled');
  assert.deepEqual(Object.keys(m.mem), []);
  assert.equal(p.html(), '');
  assert.equal(p.html('cp'), '');
});

test('收件箱：同一条只留一份、评论合并；条数与总量有上限；认不出的不收', () => {
  const src = (n) => O.sourceFrom(tw(n, 'park_a', `第 ${n} 条`, 1), 'page');
  let box = O.mergeInbox(null, [{ source: src(1001), replies: [{ id: '1', author: 'a', text: 'x' }] }], NOW);
  box = O.mergeInbox(box, [{ source: src(1001), replies: [{ id: '1', author: 'a', text: 'x' }, { id: '2', author: 'b', text: 'y' }] }], NOW + 1);
  assert.equal(box.items.length, 1);
  assert.equal(box.items[0].replies.length, 2);
  for (const bad of [null, {}, { source: { id: 'abc' } }, { source: { id: '1', text: 'x' } }]) assert.equal(O.mergeInbox(null, [bad], NOW).items.length, 0);
  let many = null;
  for (let i = 0; i < 60; i += 1) many = O.mergeInbox(many, [{ source: src(3000 + i), replies: Array.from({ length: 200 }, (_, k) => ({ id: String(i * 1000 + k + 1), author: 'r', text: '长'.repeat(2000) })) }], NOW + i);
  assert.ok(many.items.length <= O.INBOX.items);
  assert.equal(many.items[0].source.id, ID(3059), '最近收的在前');
  assert.ok(JSON.stringify(many).length <= O.INBOX.chars + 1000, String(JSON.stringify(many).length));
});

test('工作台自己算的行动限制与 X 页面同口径；两边不一致时取更严的', () => {
  const source = O.sourceFrom(STORY[0], 'page');
  const strategy = { id: 's', version: 1, blockedHandles: ['park_a'], coreTracks: [], extendedTracks: [], excludedDomains: [], contentLanguages: [], evaluation: {} };
  const base = { id: source.id, source, data: null, strategy: null, handle: ME, engage: false, now: NOW };
  assert.deepEqual(O.localGate(base), { action: '', hardBlock: false, handled: '' });
  assert.equal(O.localGate(Object.assign({}, base, { strategy })).hardBlock, true, '黑名单作者');
  assert.equal(O.localGate(Object.assign({}, base, { data: { handled: { [source.id]: { choice: 'SKIP' } }, evaluations: {} } })).handled, 'SKIP');
  const ok = { action: 'REPLY', hardBlock: false, handled: '' };
  assert.equal(O.stricter(ok, { action: 'VERIFY_FIRST' }).action, 'VERIFY_FIRST');
  assert.equal(O.stricter({ action: 'SKIP' }, ok).action, 'SKIP');
  assert.equal(O.stricter(ok, null).action, 'REPLY');
  const both = O.mergeAnswers([[{ id: '1', source: null, replies: [{ id: '9', text: 'a' }], gate: { action: 'SKIP' } }], [{ id: '1', source, replies: [{ id: '9', text: 'a' }, { id: '8', text: 'b' }], gate: ok }]]);
  assert.equal(both.length, 1);
  assert.deepEqual([both[0].gate.action, both[0].replies.length, both[0].source.id], ['SKIP', 2, source.id]);
});

test('工作台的 AI：没配置、手动转交时不发送；能用时只发一次，不带账号信息', async () => {
  const sent = [];
  const ask = (st) => async (msg) => { sent.push(msg); return msg.type === 'xcos:ai-status' ? st : { ok: true, text: '{}', model: 'm' }; };
  const req = { requestId: 'r1', system: 's', user: 'u' };
  assert.equal((await WB.aiChat(ask({ ok: true, aiEnabled: false }), req)).code, 'not_ready');
  assert.equal((await WB.aiChat(ask({ ok: true, aiEnabled: true, mode: 'manual' }), req)).code, 'manual_mode');
  assert.equal(sent.filter((x) => x.type === 'xcos:ai-chat').length, 0);
  const ready = { ok: true, aiEnabled: true, mode: 'api', configured: true, permissionGranted: true, hasKey: true, baseOrigin: 'https://api.example', model: 'm1' };
  assert.equal(WB.aiState(ready).channel, 'https://api.example · m1');
  assert.equal((await WB.aiChat(ask(ready), req)).ok, true);
  assert.deepEqual(sent.filter((x) => x.type === 'xcos:ai-chat'), [{ type: 'xcos:ai-chat', requestId: 'r1', messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }], maxTokens: 2500 }]);
});

test('没保存的材料会提醒；换着看几条自己的帖子时，各自写了一半的都留着', async () => {
  const p = page(machine(), {});
  await p.ready();
  assert.equal(p.ctl.unsaved(), false);
  await p.click('opp-view', { v: 'sequel' });
  await p.click('opp-seq-pick', { v: OWN_POST.id });
  p.type('s:records', '写了一半');
  assert.deepEqual(p.ctl.pageView().found.rows.map((x) => x.id), [OWN_POST.id], '回复默认不列');
  p.type('o:seqFind', '末班車');
  await p.click('opp-mine-find');
  await p.click('opp-seq-pick', { v: OWN_REPLY.id });
  assert.equal(p.ctl.pageView().sequel.box.records, '');
  p.type('s:records', '回复这条也写了一半');
  await p.click('opp-mine-reset');
  await p.click('opp-seq-pick', { v: OWN_POST.id });
  assert.equal(p.ctl.pageView().sequel.box.records, '写了一半');
  await p.click('opp-seq-pick', { v: OWN_REPLY.id });
  assert.equal(p.ctl.pageView().sequel.box.records, '回复这条也写了一半', '打开过的回复清掉搜索后还在列表里');
  assert.equal(p.ctl.unsaved(), true);
});

test('续写页也能搜自己的帖子：默认只列帖子与长文，回复搜得到并标明；链接直接打开；刚发的说明要等', async () => {
  const posts = Array.from({ length: 40 }, (_, i) => ({ id: ID(2200 + i), kind: i % 4 ? 'reply' : 'post', text: i % 4 ? `@reader_${i} 第 ${i} 条回复` : `第 ${i} 篇：夜班房租怎么算`, createdAt: NOW - (i + 1) * H, impressions: i * 100 }));
  const m = machine({ data: { [`acct:${ME}`]: { handle: ME, posts } } });
  const p = page(m, { posts, pagePosts: [{ id: ID(2300), kind: 'post', text: '刚发的夜班房租', createdAt: NOW - 1000, impressions: 1 }] });
  await p.ready();
  await p.click('opp-view', { v: 'sequel' });
  assert.equal(p.ctl.pageView().found.rows.length, 10);
  assert.ok(!/条回复</.test(p.html()));
  assert.match(p.html(), /回复没有列出来，要找就搜/);
  p.type('o:seqFind', '回复');
  await p.click('opp-mine-find');
  assert.match(p.html(), /找到 30 条/);
  assert.match(p.html(), /回复 · .*100 次曝光/);
  p.type('o:seqFind', '夜班 房租');
  await p.click('opp-mine-find');
  assert.match(p.html(), /找到 10 条。另有 1 条刚发的，等「内容」页同步到才能续写/);
  p.type('o:seqFind', '<i>没有');
  await p.click('opp-mine-find');
  assert.match(p.html(), /没有找到同时带有这些字的帖子：&lt;i&gt;没有/);
  for (const [ref, re] of [[`https://x.com/park_a/status/${ID(1001)}`, /不在本机已同步的本人帖子里/], ['https://x.com/park_a', /没认出帖子链接或编号/], [`https://x.com/${ME}/status/${ID(2300)}`, /还没进「内容」页的数据/]]) {
    p.type('o:seqFind', ref);
    await p.click('opp-mine-find');
    assert.match(p.html(), re);
    assert.equal(p.ctl.pageView().sequel, null, ref);
  }
  p.type('o:seqFind', `https://x.com/${ME}/status/${ID(2201)}`);
  await p.click('opp-mine-find');
  assert.equal(p.ctl.session().seq.parentId, ID(2201), '回复的链接也能直接打开');
  assert.deepEqual([m.fxCalls.length, m.tabs.opened.length], [0, 0]);
  const only = page(machine(), { posts: posts.filter((x) => x.kind === 'reply').slice(0, 3) });
  await only.ready();
  await only.click('opp-view', { v: 'sequel' });
  assert.equal(only.ctl.pageView().found.rows.length, 3, '只有回复时照样列出来');
});

/* ---------- 每日选题简报（docs/ARCHITECTURE.md §7.26） ---------- */

const BRIEF_KEY = BR.storageKey(ME);
const EXTRA = [
  tw(1010, 'dev_g', '蓝鲸编辑器新版把免费额度从 500 次改成 200 次，老用户下个月开始执行。', 4),
  tw(1011, 'rail_h', '河内到北宁的城际线试运行，单程票价 3.5 万盾，全程 40 分钟，早上七点首班。', 5),
];
/** 照着资料区写的一份回复；没有评论时不写读者问题 */
const briefReply = (user) => {
  const figure = (/一期投资额调整为 (3 亿元)/.exec(user) || /改成 (200 次)/.exec(user) || /票价 (3\.5 万盾)/.exec(user) || [])[1];
  const ref = (/\[(S\d)\][^[]*(?:调整为 3 亿元|改成 200 次|票价 3\.5 万盾)/.exec(user) || [])[1];
  return { worth: true, reason: '', topic: '一处数字前后不一致', why: '读者在意到底以哪个为准。', known: '有新公告。', readers: /\[C1\]/.test(user) ? [{ question: '夜班还有车吗？', commentRefs: ['C1'] }] : [], verify: figure && ref ? [{ figure, claim: '最新公布的数字', sourceRefs: [ref], where: '原始公告' }] : [], angles: [{ title: '以哪个为准', gain: '并排两份材料的日期', format: 'quote' }, { title: '对谁有影响', gain: '按情形说清楚', format: 'post' }], ask: '你去现场时看到的是哪个数字？', askType: 'tested' };
};
const withHow = (reply, how) => (how ? Object.assign(reply, { how }) : reply);
function briefMachine(o) {
  const c = o || {};
  const ai = [];
  const m = machine(Object.assign({}, c, {
    flags: Object.assign({ fx: true, ai: true, brief: true, briefFor: [ME] }, c.flags),
    aiFetch: async (url, init) => { const body = JSON.parse(init.body); ai.push({ url, body }); if (c.hold) await c.hold; return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ choices: [{ message: { content: JSON.stringify(withHow(briefReply(body.messages[1].content), c.how)) }, finish_reason: 'stop' }], model: 'm' }), text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify(withHow(briefReply(body.messages[1].content), c.how)) }, finish_reason: 'stop' }], model: 'm' }) }; },
    data: Object.assign({ settings: { lang: 'zh', timezone: c.timezone || 'Asia/Dubai' }, 'xcos:aiKey': 'sk-test', [`acct:${ME}`]: { handle: ME, posts: [OWN_POST, OWN_REPLY], radar: { updatedAt: NOW - 60000, items: c.items || STORY.concat(EXTRA) } } }, c.data), // 迪拜这时是早上 8 点：只到第一批
  }));
  m.data['xcos:config'].ai = Object.assign(m.data['xcos:config'].ai, { enabled: true, mode: c.mode || 'api', baseUrl: 'https://ai.example/v1', model: 'm' });
  return Object.assign(m, { ai, brief: () => BR.normalizeState(m.data[BRIEF_KEY], ME) });
}
const briefPage = async (o, p) => { const m = briefMachine(o); const pg = page(m, Object.assign({ radar: STORY.concat(EXTRA) }, p)); await pg.ready(); return { m, p: pg }; };

test('简报：X 页面提醒一声，后台备好三条；工作台打开先看到它们，入口上有条数；请求里没有本人信息', async () => {
  const { m, p } = await briefPage();
  assert.equal(await p.cp.briefTick(), true);
  assert.deepEqual([m.brief().items.length, m.brief().run.status, m.ai.length, m.data[BR.USAGE_KEY].by[ME].ai], [3, 'done', 3, 3]);
  assert.match(p.html('cp'), /简报 3 条/);
  assert.equal(p.ctl.pageView().o.view, 'brief');
  const text = p.html();
  for (const x of ['今日简报', '为什么值得写', '读者在问', '夜班还有车吗', '动笔前先核实', '选一个角度', '你只需要补这一句', '你去现场时看到的是哪个数字', '去 X 写', '看详情', '跳过', 'AI 3/20 次', '查了 2/5 条帖子的评论', '每天 12 条', '下一批在 11:00 以后', '05:00', '改条数和时间']) assert.ok(text.includes(x), x);
  const sent = JSON.stringify(m.ai.map((x) => x.body)) + JSON.stringify(m.fxCalls.map((x) => x.url));
  assert.ok(!new RegExp(`${ME}|OWNREPLY|park_a|便宜 40 美元`).test(sent.replace(/api\.fxtwitter\.com/g, '')), '没有账号名、本人的帖子与回复');
  assert.ok(m.fxCalls.length > 0 && m.fxCalls.length <= 5);
  for (const c of m.fxCalls) assert.deepEqual([c.init.method, c.init.credentials, c.init.referrerPolicy, c.init.redirect, c.init.cache], ['GET', 'omit', 'no-referrer', 'error', 'no-store']);
  assert.ok(!/RAWNET|调整为 3 亿元/.test(JSON.stringify(m.data[BRIEF_KEY])), '硬盘上没有原文');
  assert.ok(/RAWNET/.test(JSON.stringify(m.mem)), '原文只在浏览器内存');
  assert.deepEqual(await p.x.ctl.session().added.size, 0, '不算用户自己收的');
  await p.cp.briefTick();
  assert.equal(m.ai.length, 3, '下一批之前不再调用');
});

test('简报：补一句才能去写；带过去的是那一句、角度与读者问题，数字登记成待核实；真的打开写稿面板才算用过', async () => {
  const { m, p } = await briefPage();
  await p.cp.briefTick();
  const it = m.brief().items.find((x) => x.verify.length);
  await p.click('opp-brief-write', { v: it.id });
  assert.match(p.html(), /先补上这一句/);
  assert.equal(m.tabs.opened.length, 0);
  p.type(`b:${it.id}`, '我上周去现场，门口牌子写的还是旧数字');
  assert.equal(p.ctl.unsaved(), true);
  await p.click('opp-brief-angle', { v: it.id, k: '1' });
  await p.click('opp-brief-send', { v: it.id, k: 'post' });
  assert.equal(await p.desk.click('opp-brief-write', { v: it.id }), true);
  assert.equal(m.brief().items.find((x) => x.id === it.id).status, 'new', '还没打开之前不算');
  const calls = m.ai.length;
  assert.equal(await p.x.take(m.tabs.opened[0].id), '');
  await tick();
  assert.equal(m.brief().items.find((x) => x.id === it.id).status, 'used');
  assert.equal(m.ai.length, calls, '交接不调用 AI');
  const { research } = p.log.drafts[0];
  const on = research.offered.filter((x) => x.on).map((x) => x.text).join('\n');
  assert.match(on, /我上周去现场/);
  assert.match(on, /对谁有影响/);
  assert.equal(research.formatIntent, 'post');
  const saved = Object.values(O.normalizeState(m.data[EV_KEY], ME).events)[0];
  assert.deepEqual(saved.claims.map((c) => c.value), [it.verify[0].figure]);
  assert.match(p.html(), /拿去写了/);
  assert.match(p.html(), /近 14 天：备了 3 条，拿去写了 1 条/);
  const cp = Object.assign({ open: true, drafts: [`现在是 ${it.verify[0].figure}。`], draftIdx: 0 }, { research });
  p.ui.copilot = cp;
  assert.equal(p.cp.guardDrafts(cp, cp.drafts)[0], `现在是 ${it.verify[0].figure}【待核实】。`);
  assert.match(p.cp.fillProblem(cp, cp.drafts[0]), /还没核实/);
});

test('简报：AI 建议怎么发，依据写在卡片上；先选中建议的，可以改；带去 X 的是选定的发法，之后换写法不会变', async () => {
  const strategy = require('../src/core/strategy.js').validateStrategy({ accountHandle: ME, background: 'MYBACKGROUND', stage: 'cold_start', coreTracks: [{ name: '东南亚轨道交通', keywords: ['城际线', '河内'] }] }).value;
  const { m, p } = await briefPage({ how: { as: 'quote', why: '读者得先看到原帖里的数字。', also: ['follow'] }, data: { [`xcos:strategy:${ME}`]: strategy } });
  await p.cp.briefTick();
  assert.match(JSON.stringify(m.ai.map((x) => x.body)), /冷启动[\s\S]*东南亚轨道交通/);
  assert.doesNotMatch(JSON.stringify(m.ai.map((x) => x.body)), new RegExp(`MYBACKGROUND|${ME}`));
  assert.doesNotMatch(JSON.stringify(m.fxCalls), /冷启动|cold_start|轨道交通|%E8%BD%A8/, '查公开资料时不带');
  const it = m.brief().items.find((x) => x.fit.track);
  await p.click('opp-brief-open', { v: it.id });
  const html = p.html();
  for (const x of ['怎么发', '引用原帖<em>AI 建议</em>', '读者得先看到原帖里的数字。', '你在「冷启动」阶段', '命中核心赛道「东南亚轨道交通」', '还可以顺手：关注原作者。这些由你自己在 X 上点。', '去 X 写引用']) assert.ok(html.includes(x), x);
  assert.doesNotMatch(html, /<em>(?:主帖|引用|回复)<\/em>/, '角度上不再标体裁');
  const picked = () => (p.html().match(/<button[^>]*opp-brief-send[^>]*>/g) || []).filter((b) => /aria-pressed="true"/.test(b)).map((b) => /data-k="(\w+)"/.exec(b)[1]);
  assert.deepEqual(picked(), ['quote']);
  await p.click('opp-brief-send', { v: it.id, k: 'reply' });
  assert.deepEqual([picked(), p.html().includes('去 X 写回复')], [['reply'], true]);
  p.type(`b:${it.id}`, '我上周坐过一次，人不多');
  assert.equal(await p.desk.click('opp-brief-write', { v: it.id }), true);
  assert.equal(await p.x.take(m.tabs.opened[0].id), '');
  const d = p.log.drafts[0];
  assert.deepEqual([d.mode, d.sendAs, d.templateId, d.research.how.as], ['post', 'reply', '', 'quote']);

  const cp = p.ui.copilot;
  for (const tpl of ['voice_native', 'contrarian', 'checklist', 'quote']) {
    cp.templateId = tpl;
    assert.match(p.cp.promptBlock(cp), /怎么发：回复原帖。/, tpl);
    assert.equal(p.cp.keyParts(cp).formatIntent, 'reply');
  }
  Object.assign(cp, { drafts: ['写好的一稿'], generatedTemplateId: 'contrarian', generatedOpp: p.cp.keyParts(cp) });
  cp.sendAs = 'post';
  assert.match(p.cp.promptBlock(cp), /怎么发：发新帖。/);
  const cv = p.cp.copilotView(cp);
  assert.deepEqual([cv.changed, cv.resend, cv.sends], [true, true, true]);
  cp.research.adopted = 0;
  assert.equal(p.cp.adoptedView(cp).sendAs, 'post', '采用后存下来的草稿也记着怎么发');
  assert.match(p.cp.promptBlock(Object.assign({}, cp, { research: null })), /^【怎么发：发新帖。/, '接回来的草稿没有材料了，怎么发还在');
  assert.equal(p.cp.promptBlock({ mode: 'post', templateId: 'quote' }), '', '普通写稿的提示词不变');
});

test('简报：以前备好的没有建议，先按回复原帖；数据旧了会提醒；没设置账号战略时说明没有算进去', async () => {
  const how = { as: 'post', why: '', also: [] };
  const items = [ready(11, 1, { angles: [{ title: '旧的', gain: '', format: 'quote' }] }), ready(12, 1, { how, pulse: { at: NOW - 7 * H, views: 1200, perHour: null }, fit: null }), ready(13, 1, { how, pulse: { at: NOW - H, views: null, perHour: null }, fit: { stage: 'steady', track: '', core: false } })];
  const { p } = await briefPage({ data: { [BRIEF_KEY]: { v: 1, handle: ME, day: '2026-12-24', items, run: { status: 'done', code: 'full', slot: 1, plan: Safety.briefPlan().key }, seen: [], log: [] } } });
  const show = async (n) => { await p.click('opp-brief-open', { v: ready(n, 1).id }); return p.html(); };
  const first = p.html();
  assert.match(first, /这条没有 AI 建议，先按回复原帖/);
  assert.match(first, /去 X 写回复/);
  const old = await show(12);
  assert.match(old, /数据是几个小时前的/);
  assert.match(old, /还没设置账号战略/);
  assert.match(old, /去 X 写新帖/);
  const fresh = await show(13);
  assert.match(fresh, /你在「稳定运营」阶段；没有命中你设的赛道关键词/);
  assert.doesNotMatch(fresh, /数据是几个小时前的|还没设置账号战略|还可以顺手|null/);
});

test('简报：补的话可以写到一千字，保存下来与带去 X 的都是完整的，换行也在；AI 归纳得再长也不挤掉', async () => {
  const { m, p } = await briefPage();
  await p.cp.briefTick();
  const it = m.brief().items[0];
  m.data[BRIEF_KEY].items[0].known = '已'.repeat(300);
  await m.area.set({ [BRIEF_KEY]: m.data[BRIEF_KEY] });
  await tick();
  assert.match(p.html(), /maxlength="1000"[^>]*最多 1000 字/);
  const say = `${'我在现场看到的情况'.repeat(60)}\n\n${'门口牌子写的还是旧数字。'.repeat(37)}`;
  assert.ok(say.length > 980 && say.length <= 1000);
  p.type(`b:${it.id}`, say);
  assert.equal(await p.desk.click('opp-brief-write', { v: it.id }), true);
  assert.equal(await p.x.take(m.tabs.opened[0].id), '');
  const { research } = p.log.drafts[0];
  assert.ok(research.offered.find((x) => x.id === 'increment').text.endsWith(say), '交给写稿面板的是完整的');
  assert.ok(O.handoffBlock(research.offered, 'post').includes(say.split('\n\n')[1]), '写稿提示词里也有最后一段');
  assert.equal(O.cleanEvent({ increment: { added: say } }).increment.added, say, '在详情里点保存时也不截短');
});

test('简报：跳过与放回；看详情打开那件事并用上已查到的评论；处理完显示做完了', async () => {
  const { m, p } = await briefPage();
  await p.cp.briefTick();
  const [a, b, c] = m.brief().items;
  await p.click('opp-brief-write', { v: a.id });
  assert.match(p.html(), /先补上这一句/);
  await p.click('opp-brief-skip', { v: a.id });
  assert.ok(!/先补上这一句/.test(p.html()), '上一次的提示不留着');
  assert.equal(p.ctl.briefCount(), 2);
  await p.click('opp-brief-back', { v: a.id });
  assert.equal(p.ctl.briefCount(), 3);
  const calls = [m.ai.length, m.fxCalls.length];
  await p.click('opp-brief-open', { v: a.id });
  await p.click('opp-brief-detail', { v: a.id });
  assert.equal(p.ctl.pageView().o.view, 'ideas');
  assert.ok(p.ctl.pageView().detail.analysis.read, '查到的评论不必再查');
  assert.deepEqual([m.ai.length, m.fxCalls.length], calls);
  await p.click('opp-view', { v: 'brief' });
  for (const x of [a, b, c]) await p.click('opp-brief-skip', { v: x.id });
  assert.match(p.html(), /备好的都处理完了/);
  assert.match(p.find('opp-brief-run').text, /再找 3 条/);
});

/** 一条已经备好的，用来看画面 */
const ready = (n, slot, x) => Object.assign({ id: `18690000000000${n}`, author: 'writer_a', publishedAt: NOW - 3600000, at: NOW, day: '2026-12-24', batch: ['05:00', '11:00', '16:00', '20:00'][slot - 1], status: 'new', topic: `第 ${n} 条选题`, why: `第 ${n} 条的理由`, known: '', ask: `第 ${n} 条要问你的`, type: '', angles: [{ title: '角度一', gain: '', format: 'post' }], readers: [], verify: [], read: '', sample: 0, authors: 1, replies: 0, extra: false }, x || {});

test('简报：一天十二条分批排，新的一批在前；一次只展开一条，跳过后接着看下一条；自己收起的不会又弹开', async () => {
  const items = [1, 2, 3, 4].flatMap((slot) => [1, 2, 3].map((k) => ready(slot * 10 + k, slot, { day: '2026-12-23' }))); // 洛杉矶这时是 23 日 20:00
  const { m, p } = await briefPage({ data: { [BRIEF_KEY]: { v: 1, handle: ME, day: '2026-12-23', items, run: { status: 'done', code: 'full', text: '', at: NOW, nextAt: 0, slot: 4, plan: Safety.briefPlan().key, goal: 0 }, seen: [], log: [] } }, timezone: 'America/Los_Angeles' });
  const heads = () => [...p.html().matchAll(/<h2>([^<]+)<em class="br-n">(\d+)/g)].map((x) => x[1] + x[2]);
  const opened = () => (p.html().match(/<button[^>]*opp-brief-open[^>]*>/g) || []).filter((b) => /aria-expanded="true"/.test(b)).map((b) => /data-v="(\d+)"/.exec(b)[1]);
  assert.deepEqual(heads(), ['20:003', '16:003', '11:003', '05:003']);
  assert.match(p.html(), /今天的几批都备过了/);
  assert.deepEqual([opened(), (p.html().match(/data-act="opp-brief-write"/g) || []).length], [[items[9].id], 1]);
  await p.click('opp-brief-open', { v: items[4].id });
  assert.deepEqual(opened(), [items[4].id]);
  p.type(`b:${items[4].id}`, '我写了一半');
  await p.click('opp-brief-skip', { v: items[0].id });
  assert.deepEqual([opened(), heads()], [[items[4].id], ['20:003', '16:003', '11:003', '05:002']], '跳过别的，正在看的不动');
  await p.click('opp-brief-open', { v: items[5].id });
  assert.match(p.html(), /写了一半/);
  await p.click('opp-brief-skip', { v: items[5].id });
  assert.deepEqual(opened(), [items[1].id], '跳过正在看的，展开它后面那条');
  await p.click('opp-brief-open', { v: items[1].id });
  assert.deepEqual(opened(), []);
  await p.click('opp-brief-skip', { v: items[1].id });
  assert.deepEqual(opened(), [], '都收起时不会又弹开');
  assert.equal(p.ctl.briefCount(), 9);
  assert.equal(m.ai.length, 0);
});

test('简报：昨晚没处理的早上还在，标着昨天；处理过的与满一天的不列；用户改过的条数与时间照着显示', async () => {
  const old = (n, x) => ready(n, 4, Object.assign({ day: '2026-12-23', at: NOW - 12 * H }, x));
  const items = [old(1), old(2, { status: 'used' }), old(3, { at: NOW - 25 * H })];
  const flags = { briefItems: 5, briefTimes: ['09:30', '21:15'] };
  const { m, p } = await briefPage({ flags, data: { [BRIEF_KEY]: { v: 1, handle: ME, day: '2026-12-23', items, run: { status: 'done', code: 'full', slot: 4 }, seen: [], log: [] } } });
  assert.match(p.html(), /<h2>昨天 20:00<em class="br-n">1</);
  assert.match(p.html(), /每天 5 条，在 09:30、21:15 以后/);
  assert.match(p.html(), /今天的还没开始。09:30 以后/);
  assert.match(p.html(), /AI 0\/9 次/);
  assert.ok(!/处理过的/.test(p.html()));
  assert.deepEqual([p.ctl.briefCount(), p.find('opp-brief-run').text], [1, '现在备']);
  await p.cp.briefTick();
  assert.equal(m.ai.length, 0, '没到用户定的时间就不动');
});

test('简报：中午才打开 X，把早上那批一起补上；再找 3 条不占后面几批', async () => {
  const names = ['渡轮夜班', '菜场摊位费', '图书馆借期', '充电桩排队', '公园门票', '快递柜超时费', '驾校学时', '泳池水质', '社区食堂', '地铁早高峰'];
  const items = names.map((x, i) => tw(1100 + i, `writer_${i}`, `${x}今天换了做法，${x}的常客说${x}比以前麻烦，也有人觉得${x}这样更省心。`, 2));
  const { m, p } = await briefPage({ timezone: 'Asia/Shanghai', items }, { radar: items });
  await p.cp.briefTick();
  assert.deepEqual([m.brief().items.length, m.brief().run.code, m.brief().run.slot, m.ai.length], [6, 'full', 2, 6]);
  assert.match(p.html(), /下一批在 16:00 以后/);
  await p.click('opp-brief-run');
  assert.deepEqual([m.brief().items.length, m.brief().items.filter((x) => x.extra).length, m.ai.length], [9, 3, 9], '点一次只多三条');
  assert.equal(m.data[BR.USAGE_KEY].by[ME].asked, 3);
});

test('简报：换一个账号，次数从它自己的算起；画面写的是这个账号的，合计的写明是合计', async () => {
  const day = '2026-12-24';
  const run = { status: 'done', code: 'brief_quota', text: '', at: NOW - 60000, nextAt: 0, slot: 1, plan: Safety.briefPlan().key, goal: 0 };
  const { m, p } = await briefPage({ data: { [BR.USAGE_KEY]: { day, ai: 20, fx: 5, asked: 0, held: false }, [BRIEF_KEY]: { v: 1, handle: ME, day, items: [], run, seen: [], log: [] } } });
  assert.match(p.html(), /今天用了 AI 0\/20 次，自动查了 5\/5 条帖子的评论（几个账号合计）/);
  assert.ok(!/用完了/.test(p.html()));
  assert.match(p.html(), new RegExp(`到时间了。X 上登录着 @${ME} 时，5 分钟内会开始准备`));
  assert.equal(p.find('opp-brief-run').text, '现在备');
  await p.cp.briefTick();
  assert.deepEqual([m.brief().items.length, m.ai.length, m.fxCalls.length], [3, 3, 0]);
  assert.match(p.html(), /今天用了 AI 3\/20 次/);
  m.data[BR.USAGE_KEY].by[ME].ai = 20;
  const full = page(m, { radar: STORY.concat(EXTRA) });
  await full.ready();
  assert.match(full.html(), /AI 20\/20 次/);
  assert.ok(!/data-act="opp-brief-run"/.test(full.html()), '自己的用完了照样停');
});

test('简报：几个账号都开着，登录哪个就为哪个备；没刷新的旧页面不再替旧账号备；没开的账号画面上没有', async () => {
  const OTHER = 'my_second';
  const m = briefMachine({ flags: { briefFor: [ME, OTHER] }, data: { [`acct:${OTHER}`]: { handle: OTHER, posts: [], radar: { updatedAt: NOW - 60000, items: STORY.concat(EXTRA) } } } });
  const open = async (handle, o) => { const p = page(m, Object.assign({ handle, radar: STORY.concat(EXTRA) }, o)); await p.ready(); return p; };
  const made = (handle) => BR.normalizeState(m.data[BR.storageKey(handle)], handle).items.length;
  let now = ME;
  const a = await open(ME, { login: () => now });
  assert.equal(await a.cp.briefTick(), true);
  assert.deepEqual([made(ME), made(OTHER)], [3, 0]);
  now = ''; // 别的标签页换了账号：main.js 认出登录变过，这个旧页面不再算登录着
  delete m.data[BR.storageKey(ME)];
  assert.equal(await a.cp.briefTick(), false);
  assert.equal(m.ai.length, 3);
  const b = await open(OTHER);
  assert.equal(await b.cp.briefTick(), true);
  assert.deepEqual([made(ME), made(OTHER), m.data[BR.USAGE_KEY].by[ME].ai, m.data[BR.USAGE_KEY].by[OTHER].ai], [0, 3, 3, 3]);
  assert.match(b.html(), new RegExp(`X 上登录着 @${OTHER} 时自动备好`));
  assert.match(b.html('cp'), /简报 3 条/);
  assert.ok(!new RegExp(`${ME}|${OTHER}`).test(JSON.stringify(m.ai.map((x) => x.body)) + m.fxCalls.map((x) => x.url).join()), '请求里两个账号的名字都没有');
  const c = await open('third_one');
  assert.equal(await c.cp.briefTick(), false);
  assert.ok(!/简报/.test(c.html() + c.html('cp')));
  assert.equal(m.ai.length, 6);
  assert.match(read('src/content/main.js'), /login: \(\) => \(loginSwitched\(\) \? '' : detectHandle\(\)\)/);
});

test('简报：备到一半，登录换成别的账号：手上这一条做完就停，不接着备', async () => {
  let go;
  let now = ME;
  const { m, p } = await briefPage({ hold: new Promise((r) => { go = r; }) }, { login: () => now });
  const run = p.cp.briefTick();
  while (!m.ai.length) await tick();
  now = ''; // 别的标签页换了登录
  go();
  await run;
  assert.deepEqual([m.ai.length, m.brief().items.length, m.brief().run.status], [1, 1, 'running']);
  now = ME;
  await p.cp.briefTick();
  assert.deepEqual([m.ai.length, m.brief().items.length], [3, 3], '换回来接着备剩下的');
});

test('简报：浏览器重开、热点也换过之后还能写；原文由 X 页面打开的原帖补上', async () => {
  const { m, p } = await briefPage();
  await p.cp.briefTick();
  const it = m.brief().items.find((x) => x.author === 'dev_g') || m.brief().items[0];
  for (const k of Object.keys(m.mem)) delete m.mem[k];
  const src = STORY.concat(EXTRA).find((x) => x.id === it.id);
  const later = page(m, { radar: [], seen: [src] });
  await later.ready();
  if (it.id !== m.brief().items[0].id) await later.click('opp-brief-open', { v: it.id });
  assert.match(later.html(), /data-act="opp-brief-write"/);
  later.type(`b:${it.id}`, '我自己的账号上个月就已经改了');
  assert.equal(await later.desk.click('opp-brief-write', { v: it.id }), true);
  assert.equal(await later.x.take(m.tabs.opened[m.tabs.opened.length - 1].id), '');
  const d = later.log.drafts[0];
  assert.equal(d.source.text, src.text);
  assert.ok(d.research.offered.find((x) => x.id === `source:${it.id}`).text.includes(src.text.slice(0, 12)));
});

test('简报边界：X 页面不能手动准备或改状态；登录的是别的账号、没开、手动转交、没授权都不会多做', async () => {
  const { m, p } = await briefPage();
  for (const type of ['xcos:brief-run', 'xcos:brief-op']) assert.equal((await m.send({ type, handle: ME, op: { type: 'use', id: '1' } }, X_SENDER)).code, 'untrusted_sender');
  assert.equal((await m.send({ type: 'xcos:brief-tick', handle: ME }, { id: 'other', url: 'https://x.com/home' })).code, 'untrusted_sender');
  assert.equal((await m.send({ type: 'xcos:brief-tick', handle: 'someone' }, X_SENDER)).ok, false);
  assert.equal(m.ai.length, 0);
  const other = await briefPage({}, { login: 'my_second' });
  assert.equal(await other.p.cp.briefTick(), false);
  for (const flags of [{ brief: false }, { ai: false }, { enabled: false }, { briefFor: [] }, { briefFor: ['someone'] }]) {
    const off = await briefPage({ flags });
    assert.equal(await off.p.cp.briefTick(), false);
    assert.equal((await off.m.send({ type: 'xcos:brief-tick', handle: ME }, X_SENDER)).ok, false);
    assert.deepEqual([off.m.ai.length, off.m.fxCalls.length, off.m.data[BRIEF_KEY]], [0, 0, undefined]);
    if (flags.enabled !== false) assert.ok(!/今日简报|简报/.test(off.p.html() + off.p.html('cp')), '没开时画面上没有');
  }
  const manual = await briefPage({ mode: 'manual' });
  await manual.p.cp.briefTick();
  assert.deepEqual([manual.m.ai.length, manual.m.fxCalls.length], [0, 0]);
  assert.match(manual.p.html(), /手动转交模式/);
  const denied = await briefPage({ granted: true });
  denied.m.data['xcos:config'].opportunity.fx = false;
  await denied.p.cp.briefTick();
  assert.deepEqual([denied.m.fxCalls.length, denied.m.data[BR.USAGE_KEY].fx, denied.m.brief().items.length], [0, 0, 3]);
});

test('简报：后台中途被浏览器收回，页面不停在「正在准备」，能接着备', async () => {
  const { m, p } = await briefPage();
  const real = m.send;
  m.send = async (x, s) => {
    if (x.type !== 'xcos:brief-run') return real(x, s);
    await m.area.set({ [BRIEF_KEY]: Object.assign(m.brief(), { day: BR.normalizeState({ day: '2026-12-24' }, ME).day, run: { status: 'running', code: '', text: '', at: NOW, nextAt: 0 } }) });
    return null;
  };
  p.ctl.pageView();
  await p.click('opp-view', { v: 'brief' });
  await p.click('opp-brief-run');
  await tick();
  assert.match(p.html(), /这次没有备成/);
  assert.ok(!/正在后台准备/.test(p.html()));
  m.send = real;
  await p.click('opp-brief-run');
  assert.deepEqual([m.brief().items.length, m.brief().run.status], [3, 'done']);
});

test('简报：清除选题研究时一起清掉，次数留着；备份、账号包与云同步里都没有；改名后接过去', async () => {
  const { m, p } = await briefPage();
  await p.cp.briefTick();
  const store = XS.createStore(m.area);
  const mark = m.brief().items[0].topic;
  assert.ok(!JSON.stringify(await store.exportBackup(NOW)).includes(mark));
  assert.ok(!JSON.stringify(I.split(clone(m.data))).includes(mark));
  assert.ok(!JSON.stringify(UP.buildAccountPack({ handle: ME, strategy: null, data: {}, growth: null }, NOW)).includes(mark));
  const moved = require('../src/core/account-owner.js').renamePatch(clone(m.data), ME, 'new_name');
  assert.equal(moved.set['xcos:brief:new_name'].items.length, 3);
  assert.deepEqual([moved.set[BR.USAGE_KEY].by.new_name.ai, moved.set[BR.USAGE_KEY].by[ME].ai], [3, 3], '改名不能换来更多次数');
  await store.clear({ scope: 'research' });
  assert.equal(m.data[BRIEF_KEY], undefined);
  assert.equal(m.data[BR.USAGE_KEY].by[ME].ai, 3, '清除不能换来更多次数');
  assert.equal(p.ctl.pageView().brief.items.length, 0);
});

/* ---------- 接线 ---------- */

test('接线：清单与检查脚本带上新文件且次序正确；画面上的每个动作都有处理；设置页的权限只在点开关时申请', () => {
  const js = JSON.parse(read('manifest.json')).content_scripts.flatMap((c) => c.js || []);
  const at = (f) => js.indexOf(f);
  for (const f of ['src/core/xcos-opportunity.js', 'src/core/xcos-fx.js', 'src/core/xcos-brief.js', 'src/content/opportunity-view.js', 'src/content/opportunity.js']) {
    assert.ok(at(f) > 0, f);
    assert.ok(read('package.json').includes(f), f);
  }
  assert.ok(!js.some((f) => f.includes('workbench')), '工作台不注入 X 页面');
  const page0 = read('src/workbench/workbench.html');
  const loaded = [...page0.matchAll(/<script src="\.\.\/([^"]+)"/g)].map((x) => `src/${x[1]}`);
  for (const f of loaded) assert.ok(fs.existsSync(path.join(ROOT, f)), f);
  const order = loaded.filter((f) => js.includes(f));
  assert.deepEqual(order, js.filter((f) => order.includes(f)), '共用模块的加载次序与 X 页面相同');
  assert.doesNotMatch(page0, /<script>|onclick=|https?:/, '没有内联脚本，也不加载外部资源');
  assert.ok(read('package.json').includes('src/workbench/workbench.js'));
  assert.ok(at('src/core/prefilter.js') < at('src/core/xcos-opportunity.js') && at('src/core/text-match.js') < at('src/core/xcos-opportunity.js') && at('src/content/opportunity.js') < at('src/content/main.js'));

  // 后台挑候选用的是同一套文件，次序也相同；缺一个简报就不运行
  const bg = [...read('src/background.js').matchAll(/'(core\/[a-z-]+\.js)'/g)].map((x) => `src/${x[1]}`);
  for (const f of bg) assert.ok(fs.existsSync(path.join(ROOT, f)), f);
  const brief = bg.slice(bg.indexOf('src/core/tz.js'), bg.indexOf('src/core/xcos-brief.js') + 1);
  assert.ok(brief.includes('src/core/prefilter.js') && brief.length > 8);
  assert.deepEqual(brief.filter((f) => js.includes(f)), js.filter((f) => brief.includes(f)));

  const view = read('src/content/opportunity-view.js');
  const ctl = read('src/content/opportunity.js');
  const desk = read('src/workbench/workbench.js');
  assert.equal(desk.match(/xcos:ai-chat/g).length, 1, '工作台里调用 AI 的地方只有「分析这组选题」');
  assert.doesNotMatch(desk, /fetch\(|XMLHttpRequest|setInterval/);
  const acts = new Set([...view.matchAll(/(?:btn|check|select|input)\('(opp-[a-z0-9-]+)'/g), ...view.matchAll(/(?:act|enter|do): '(opp-[a-z0-9-]+)'/g)].map((x) => x[1]));
  assert.ok(acts.size > 50, String(acts.size));
  for (const a of acts) assert.ok(ctl.includes(`case '${a}'`) || ctl.includes(`act === '${a}'`), `${a} 没有处理`);

  const opt = read('src/options/options.js');
  assert.match(opt, /chrome\.permissions\.request\(\{ origins: \[FX_PERMISSION\] \}\)/);
  assert.equal(FX.PERMISSION, 'https://api.fxtwitter.com/*');
  for (const f of ['src/content/opportunity.js', 'src/content/opportunity-view.js', 'src/workbench/workbench.js', 'src/background.js']) assert.doesNotMatch(read(f), /permissions\.request\(/, f);
});
