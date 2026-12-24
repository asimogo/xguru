'use strict';
/*
 * X Creator OS · 选题机会的连线（docs/ARCHITECTURE.md §7.25）：从真实画面里取按钮 → 页内控制器 → 后台消息处理 → 存储，
 * 只有存储、网络与 X 页面是模拟的。人物、园区、数字均为虚构；这里不能代替真实浏览器的检查。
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
const S = require('../src/core/store.js');
const XS = require('../src/core/xcos-store.js');
const I = require('../src/core/xcos-sync-items.js');
const UP = require('../src/core/xcos-pack.js');
const XDS = require('../src/core/xcos-drafts.js');
const Safety = require('../src/core/safety.js');
const Bg = require('../src/background.js');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const H = 3600000;
const NOW = Date.UTC(2026, 11, 24, 4);
const ME = 'my_account';
const RUNTIME = { id: 'ext-test' };
const SENDER = { id: 'ext-test', url: 'https://x.com/home' };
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
  const fire = (k, newValue) => listeners.forEach((f) => f(k, clone(newValue)));
  const area = {
    data,
    async get(k) { if (k === null || k === undefined) return clone(data); const out = {}; for (const x of [].concat(k)) if (data[x] !== undefined) out[x] = clone(data[x]); return out; },
    async set(v) { if (quota) throw new Error('QUOTA_BYTES'); for (const [k, x] of Object.entries(v)) { data[k] = clone(x); fire(k, x); } },
    async remove(k) { for (const x of [].concat(k)) { delete data[x]; fire(x, undefined); } },
  };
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
  const deps = { storageArea: area, runtime: RUNTIME, now: () => NOW, fxClient, permissions: { contains: async () => c.granted !== false } };
  const send = (msg) => new Promise((res) => Bg.handleRuntimeMessage(clone(msg), SENDER, res, deps));
  return { area, data, fxCalls, send, listeners, setQuota: (v) => { quota = v; }, holdNet: () => { let go; hold = new Promise((r) => { go = r; }); return () => { hold = null; go(); }; }, config: () => Safety.normalizeConfig(data['xcos:config']) };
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

/** 一个打开着 x.com 的标签页 */
function page(m, o) {
  const c = o || {};
  const me = c.handle || ME;
  const ui = { copilot: null };
  const acct = Object.assign(S.emptyAccount(me), { posts: clone(c.posts || [OWN_POST, OWN_REPLY]) });
  if (c.radar !== false) S.mergeRadarData(acct, clone(c.radar || STORY), NOW);
  const log = { ai: [], calls: [], drafts: [], copied: [], saved: [], renders: 0 };
  const st = { handle: me, acct, lang: c.lang || 'zh', n: 0 };
  const creator = Object.assign({
    blockedHandles: () => c.blocked || [], handledPosts: () => c.handled || null, viewSamples: () => [], factsFor: () => null, knownReplies: () => c.replies || [],
    gateFor: () => c.gate || { action: '', hardBlock: false, handled: '' }, targetFor: (id) => (c.noTarget ? null : { id }),
    researchStatus: async () => ({ ready: true, reason: '', channel: '测试模型' }), researchChat: async (req) => { log.ai.push(req); return typeof c.reply === 'function' ? c.reply(req) : { ok: false, error: '没有模型' }; }, researchAbort: (id) => { log.calls.push(['abort', id]); }, openOptions: () => {},
  }, c.creator || {});
  const ctl = UI.createController({
    config: m.config, now: () => (c.clock ? c.clock() : NOW), newId: () => `${c.tab || 't'}${(st.n += 1)}`, rand: () => 0.42,
    loadState: async (handle) => ({ events: clone(m.data[O.storageKey(handle)]), rules: clone(m.data[O.rulesKey(handle)]) }),
    sendOp: (handle, store, op) => m.send({ type: 'xcos:opp-op', handle, store, op }),
    sendFx: (x) => m.send(Object.assign({ type: 'xcos:fx-read' }, x)), abortFx: (x) => { m.send(Object.assign({ type: 'xcos:fx-abort' }, x)); },
    getHandle: () => st.handle, getAcct: () => st.acct, getUi: () => ui, render: () => { log.renders += 1; }, lang: () => st.lang,
    creator: (name, ...a) => { log.calls.push([name]); return creator[name] ? creator[name](...a) : undefined; },
    copy: async (t) => { log.copied.push(t); return true; }, saveDraft: (cp) => log.saved.push(ctl.adoptedView(cp)), syncOn: () => true, dayOf: (ms) => new Date(ms).toISOString().slice(0, 10), showPanel: async () => {},
    openDraft: (d) => { log.drafts.push(d); ui.copilot = { open: true, mode: d.mode, source: d.source, templateId: d.templateId || 'contrarian', topic: d.freeTopic || '', idea: '', drafts: [], draftIdx: 0, text: '', draftCache: {}, research: d.research }; return true; },
  });
  m.listeners.push((k, v) => { if (k.startsWith('xcos:')) { if (k === 'xcos:config') ctl.onConfigChange(); else ctl.onStorageChange(k, v); } });
  const h = () => ({ L: (zh, en) => (st.lang === 'en' ? en : zh), esc: (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'), fmtAgo: () => '刚刚', fmtCount: String, lang: st.lang, now: NOW });
  const views = {
    page: () => { const v = ctl.pageView(); return v && v.on ? OV.page(v, h()) : v ? OV.toggle(false, h()) : ''; },
    cp: () => { const v = ctl.copilotView(ui.copilot); return v ? `${OV.copilotHead(v, h())}${OV.copilotFoot(v, ui.copilot, h())}` : ''; },
    seq: () => { const v = ctl.sequelView(ui.copilot && ui.copilot.sequel); return v ? OV.sequelPart ? OV.sequelPart(v, h()) : '' : ''; },
  };
  const html = (w) => views[w || 'page']();
  const find = (act, x, w) => {
    const list = controls(html(w)).filter((b) => b.dataset.act === act && (!x || Object.entries(x).every(([k, v]) => (k === 'text' ? b.text.includes(v) : b.dataset[k] === v))));
    assert.ok(list.length, `画面上没有 ${act} ${JSON.stringify(x || {})}`);
    return list[0];
  };
  const click = async (act, x, w) => { const b = find(act, x, w); assert.equal(b.disabled, false, `${act} 是停用的`); return ctl.onAction(act, b.dataset); };
  const type = (field, value, w) => { const el = controls(html(w)).find((b) => b.dataset.oppField === field || b.dataset.oppDo === field); assert.ok(el, `画面上没有输入框 ${field}`); ctl.onInput({ dataset: el.dataset, value }); };
  return { ctl, ui, log, st, html, find, click, type, has: (act, w) => controls(html(w)).some((b) => b.dataset.act === act), text: (w) => decode(html(w).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')), ready: async () => { const s = ctl.session(); if (s) await s.ready; await tick(); } };
}

async function openStory(p) {
  await p.click('opp-toggle');
  await p.ready();
  await p.click('opp-open', { v: p.ctl.pageView().list.live.find((x) => x.ev.memberIds.includes(ID(1001))).ev.representativeId });
}

/* ---------- 一次完整的离线流程 ---------- */

test('T18 没有网络、没有模型：从研究到写稿、续篇、错题本都走得完', async () => {
  const m = machine();
  const p = page(m);
  assert.match(p.html(), /选题机会/);
  await openStory(p);

  // ① 同一事件：公告、转载、实测、修订在一起，海防的同名园区不在
  const ev = p.ctl.pageView().detail.ev;
  assert.deepEqual(ev.memberIds.slice().sort(), [1001, 1002, 1003, 1004, 1005].map(ID));
  assert.match(p.text(), /转述/);

  // ② 读者问题：粘贴评论，末班车只答了一半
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
  p.ui.copilot = { open: true, mode: 'sequel', sequel: { handle: ME, view: 'write', parentId: OWN_POST.id, parentText: OWN_POST.text, value: '', valueNote: '', material: '' } };
  let v = p.ctl.sequelView(p.ui.copilot.sequel);
  assert.equal(v.directions.length, 0, '没有新材料不建议再发一条');
  p.ctl.onInput({ dataset: { oppField: 's:feedback' }, value: '@reader_a：漏了打车费\n@reader_b：能不能补一个案例' });
  v = p.ctl.sequelView(p.ui.copilot.sequel);
  assert.ok(v.checklist.length >= 2);
  assert.equal(v.directions.length, 2);
  await p.ctl.onAction('opp-seq-use', { v: v.checklist[0].id });
  assert.ok(['case', 'qa', 'fix', 'data'].includes(p.ui.copilot.sequel.value));

  // ⑥ 错题本：确认后才生效，只提示一次
  p.ui.copilot = null;
  await p.click('opp-rules');
  await p.click('opp-rule-new');
  p.type('r:text', '出现月租金时注明管理费是否另计');
  p.type('r:trigger', '月租+美元');
  p.type('r:exception', '管理费');
  await p.click('opp-rule-save');
  p.ui.copilot = { open: true, mode: 'post', source: { id: '1', text: '' }, templateId: 'contrarian', topic: '', idea: '', drafts: ['月租 350 美元', '月租 350 美元，已含管理费'], draftIdx: 0, draftCache: {} };
  assert.equal(p.ctl.copilotView(p.ui.copilot).hits.length, 1);
  p.ui.copilot.draftIdx = 1;
  assert.equal(p.ctl.copilotView(p.ui.copilot).hits.length, 0);

  assert.equal(m.fxCalls.length, 0);
  assert.equal(p.log.ai.length, 0);
  assert.ok(!p.log.calls.some(([name]) => /decide|feedback|vote|choose|handle[A-Z]/.test(name)), '研究不写反馈、不标成已处理');
});

/* ---------- 关闭与默认状态 ---------- */

test('T01 默认关闭：没有入口、不建会话、写稿的提示词与缓存键不变；画面与没加载这个模块时逐字相同', () => {
  const m = machine({ flags: { enabled: false, fx: true, ai: true } });
  const p = page(m);
  assert.equal(p.ctl.session(), null);
  assert.equal(p.ctl.pageView(), null);
  const cp = { open: true, mode: 'post', source: { id: '1' }, drafts: ['x'], draftIdx: 0 };
  assert.equal(p.ctl.promptBlock(cp), '');
  assert.deepEqual(p.ctl.keyParts(cp), {});
  assert.equal(p.ctl.adoptedView(cp), cp);
  assert.equal(p.ctl.copilotView(cp), null);
  assert.equal(p.ctl.fillProblem(cp, 'x'), '');
  assert.equal(p.ui.opp, undefined);

  const before = globalThis.XP;
  try {
    for (const tab of ['radar', 'benchmarks', 'me']) {
      const draw = () => { const model = V.buildModel(p.st.acct, Object.assign({}, S.DEFAULT_SETTINGS, { panelTab: tab }), NOW); return V.render(model, { collapsed: false }); };
      globalThis.XP = undefined;
      const plain = draw();
      globalThis.XP = { opportunityView: OV, opportunityUi: { get: () => p.ctl } };
      assert.equal(draw(), plain, tab);
      if (tab !== 'radar') continue;
      m.data['xcos:config'].opportunity.enabled = true;
      const on = draw();
      assert.match(on, /data-act="opp-toggle"/);
      const order = (html) => [...html.matchAll(/data-act="copilot-open"[^>]*data-v="(\d+)"/g)].map((x) => x[1]);
      assert.deepEqual(order(on), order(plain), '打开后原榜的候选与次序也不变');
      m.data['xcos:config'].opportunity.enabled = false;
    }
  } finally { globalThis.XP = before; }
  assert.equal(m.fxCalls.length + p.log.ai.length, 0);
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
  assert.equal(p.log.ai.length, 1);
  const saved = clone(m.data[EV_KEY]);
  const cfg = m.config();
  cfg.opportunity = { enabled: false, fx: false, ai: false, own: [] };
  p.ui.copilot = { open: true, research: { handle: ME } };
  await m.area.set({ 'xcos:config': cfg });
  assert.equal(p.ctl.pageView(), null);
  assert.equal(p.html(), '');
  assert.equal(p.ui.copilot.open, false);
  assert.ok(p.log.calls.some(([n]) => n === 'abort' || n === 'researchAbort'));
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
  for (const v of ['claims', 'gain', 'ai', 'own']) await p.click('opp-sec', { v });
  await p.click('opp-ai-open');
  assert.match(p.text(), /将发送：来源 \d+\/\d+ 段、评论 0 条/);
  await p.click('opp-back');
  for (const v of ['growth', 'saves', 'questions', 'default']) await p.click('opp-sort', { v });
  p.st.handle = 'second_me';
  p.ctl.onHandle('second_me');
  p.st.handle = ME;
  assert.equal(p.ctl.pageView().on, false, '切走再回来：重新开始');
  assert.deepEqual([m.fxCalls.length, p.log.ai.length], [0, 0]);

  await openStory(p);
  await p.click('opp-fx', { k: 'conversation' });
  await tick();
  assert.equal(m.fxCalls.length, 1);
  assert.match(m.fxCalls[0].url, /^https:\/\/api\.fxtwitter\.com\/2\/conversation\/\d+$/);
  assert.ok(p.ctl.pageView().detail.analysis.comments.some((c) => /夜班下班/.test(c.text)));
  assert.ok(!JSON.stringify(p.ctl.pageView().detail.analysis.comments).includes('OWNREPLY'), '本人的回复不进第三方材料');
  await p.click('opp-event-save');
  const stored = JSON.stringify(m.data);
  assert.ok(!stored.includes('RAWNET') && !stored.includes('OWNREPLY') && !stored.includes('reader_a'));
  assert.equal(p.log.ai.length, 0);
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
    assert.equal(d.mode, f === 'reply' ? 'reply' : 'post');
    assert.equal(d.templateId, f === 'quote' ? 'quote' : '');
    assert.equal(d.source.authorHandle, 'park_a');
    assert.ok(d.source.url.endsWith(d.source.id));
    if (f === 'reply' || f === 'quote') assert.equal(d.target.id, d.source.id, '目标就是这条原帖');
    if (f === 'article') {
      assert.match(d.research.outline, /^# 末班车与房租/);
      p.ui.copilot.drafts = ['正文'];
      assert.match(p.ctl.fillProblem(p.ui.copilot, '正文'), /长文提纲请复制或导出/);
    }
    keys.push(JSON.stringify(p.ctl.keyParts(p.ui.copilot)));
  }
  assert.equal(new Set(keys).size, 4);
  assert.ok(keys.every((k) => !/末班车|park_a|my_account/.test(k)), '键里只有哈希，没有文字');
  assert.equal(p.log.ai.length + m.fxCalls.length, 0);

  const q = page(machine(), { noTarget: true });
  await openStory(q);
  await withAngle(q, 'reply');
  q.ui.copilot.drafts = ['可以坐车'];
  assert.match(q.ctl.fillProblem(q.ui.copilot, '可以坐车'), /找不到要回复的原帖/);
});

test('T08 材料：默认只勾角度，勾选的才进提示词；改一项材料或规则，缓存键跟着变；粗鄙流不带材料', async () => {
  const p = page(machine());
  await openStory(p);
  await withAngle(p, 'post');
  const { copilot } = p.ui;
  const first = p.ctl.promptBlock(copilot);
  assert.match(first, /末班车与房租 post/);
  assert.ok(!first.includes('实地去了安和工业园'), '没勾选的来源不发送');
  const k1 = p.ctl.keyParts(copilot).researchRev;
  const item = controls(p.html('cp')).filter((b) => b.dataset.act === 'opp-cp-item').find((b) => /实地去了/.test(b.text));
  await p.ctl.onAction('opp-cp-item', item.dataset);
  assert.match(p.ctl.promptBlock(copilot), /实地去了安和工业园/);
  assert.notEqual(p.ctl.keyParts(copilot).researchRev, k1);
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
  copilot.drafts = p.ctl.guardDrafts(copilot, [`这个园区投资额 ${claim.value}，先看末班车`]);
  assert.match(copilot.drafts[0], /【待核实】/);
  assert.match(p.ctl.fillProblem(copilot, copilot.drafts[0]), /还没核实|待核实/);
  assert.match(p.ctl.fillProblem(copilot, copilot.drafts[0].replace(/【待核实】/g, '')), /还没核实/, '手动删掉标记也不放行');
  assert.equal(p.ctl.fillProblem(copilot, '先看末班车，再看房租'), '');

  await p.click('opp-ev-open');
  p.type('w:evText', `公告写明一期投资额 ${claim.value}`);
  p.type('w:evUrl', NOTICE);
  await p.click('opp-ev-add');
  await p.click('opp-claim-ok');
  assert.equal(p.ctl.fillProblem(copilot, `投资额 ${claim.value}`), '');
  await p.click('opp-ev-del');
  assert.notEqual(p.ctl.pageView().detail.claims[0].state, 'confirmed');
  assert.match(p.ctl.fillProblem(copilot, `投资额 ${claim.value}`), /还没核实/);
});

test('T09 行动限制：已跳过、硬拦截、先核实的帖子从选题机会进来也绕不过去；看研究不会改动这些记录', async () => {
  for (const [gate, opens] of [[{ action: 'PRIORITY_REPLY', hardBlock: true }, false], [{ action: 'SKIP' }, false], [{ action: 'PRIORITY_REPLY', handled: 'SKIP' }, false], [{ action: 'VERIFY_FIRST' }, true]]) {
    const p = page(machine(), { gate });
    await openStory(p);
    if (!opens) {
      await p.click('opp-sec', { v: 'gain' });
      p.type('w:angleTitle', '末班车与房租');
      await p.click('opp-angle-add');
      const b = p.find('opp-write');
      assert.equal(b.disabled, true, '按钮停用');
      await p.ctl.onAction('opp-write', b.dataset);
      assert.equal(p.log.drafts.length, 0, `${JSON.stringify(gate)}：绕过按钮也不行`);
      assert.match(p.text(), /不能从这里写稿/);
    } else {
      await withAngle(p, 'reply');
      assert.equal(p.log.drafts.length, 1);
      p.ui.copilot.drafts = ['可以坐车'];
      assert.match(p.ctl.fillProblem(p.ui.copilot, '可以坐车'), /核对后再填入/);
    }
    assert.ok(p.log.calls.every(([n]) => ['blockedHandles', 'handledPosts', 'viewSamples', 'factsFor', 'gateFor', 'targetFor'].includes(n)), '只读');
  }
});

test('T09 手动转交：编号对不上、材料变过都不收；收下的主张一律是待核实', async () => {
  const p = page(machine({ flags: { ai: true } }));
  await openStory(p);
  p.type('w:paste', '@reader_a：夜班下班以后还有班车吗？');
  await p.click('opp-read-paste');
  await p.click('opp-sec', { v: 'ai' });
  await p.click('opp-ai-open');
  await p.click('opp-ai-copy');
  const { requestId } = p.ctl.pageView().detail.w.ai;
  assert.ok(p.log.copied[0].includes(requestId));
  for (const s of ['park_a', 'reader_a', ME, 'https://']) assert.ok(!p.log.copied[0].includes(s), s);
  const body = (id) => `\`\`\`json\n${JSON.stringify({ requestId: id, topic: '班车', sourceGroups: [], gaps: [{ id: 'G1', question: '夜班后有班车吗？', commentRefs: ['C1'], answerState: 'partial', answerRefs: ['S1'], missing: '下班时间' }], claims: [{ id: 'K1', statement: '一期投资额 2 亿元', supportRefs: ['S1'], conflictRefs: [], checkNext: '核对版本' }], angles: [{ title: '先看末班车', infoGain: '对照下班时间与末班车', format: 'post', gapRefs: ['G1'], claimRefs: ['K1'], sourceRefs: ['S1'], nextStep: '补时间' }] })}\n\`\`\``;
  p.type('a:reply', body('other-id'));
  await p.click('opp-ai-submit');
  assert.equal(p.ctl.pageView().detail.w.ai.result, null);
  p.type('a:reply', body(requestId));
  await p.click('opp-ai-submit');
  assert.ok(p.ctl.pageView().detail.w.ai.result, p.ctl.pageView().detail.w.ai.error);
  await p.click('opp-ai-take', { k: 'angle' });
  assert.deepEqual(p.ctl.pageView().detail.claims.map((c) => c.state), ['pending']);
  assert.equal(p.log.ai.length, 0, '手动转交不调用模型');
});

/* ---------- 续篇 ---------- */

test('T10 只有本人已同步的帖子能当续篇原帖；别人的、没同步的都不行，伪造消息也被后台拒绝', async () => {
  const m = machine();
  const p = page(m);
  await openStory(p);
  await p.click('opp-sec', { v: 'own' });
  assert.ok(!controls(p.html()).some((b) => b.dataset.act === 'seq-open'), '第三方帖子没有续写按钮');
  for (const ref of [`https://x.com/park_a/status/${ID(1001)}`, `https://x.com/${ME}/status/${ID(9999)}`]) {
    p.type('w:ownRef', ref);
    await p.click('opp-own-find');
    assert.equal(p.ctl.pageView().detail.ownPost, null, ref);
  }
  await p.click('opp-event-save');
  const saved = Object.values(m.data[EV_KEY].events)[0];
  const r = await m.send({ type: 'xcos:opp-op', handle: ME, store: 'events', op: { type: 'patch', opId: 'forged', id: saved.id, baseRev: saved.rev, epoch: m.data[EV_KEY].epoch, patch: { ownPostId: ID(1001) } } });
  assert.equal(Object.values(m.data[EV_KEY].events)[0].ownPostId || '', '', JSON.stringify(r.code));
  p.type('w:ownRef', `https://x.com/${ME}/status/${OWN_REPLY.id}`);
  await p.click('opp-own-find');
  assert.equal(p.ctl.pageView().detail.ownPost.id, OWN_REPLY.id, '没有浏览量的普通回复也可以手选');
  assert.ok(controls(p.html()).some((b) => b.dataset.act === 'seq-open' && b.dataset.id === OWN_REPLY.id));
  assert.equal(m.fxCalls.length, 0, '本人的帖子不对外查询');
});

test('T10 订正窗口：两小时内可以复查、当天可以记订正，过后不再出现；没有可靠读数时不给倍数', async () => {
  let at = NOW;
  const p = page(machine(), { clock: () => at });
  await p.click('opp-toggle');
  await p.ready();
  const sq = { handle: ME, view: 'write', parentId: OWN_POST.id, parentText: OWN_POST.text, value: '', valueNote: '' };
  p.ui.copilot = { open: true, mode: 'sequel', sequel: sq };
  assert.deepEqual(p.ctl.sequelView(sq).window, { recheck: true, revise: true });
  await p.ctl.onAction('opp-seq-v2', {});
  assert.equal(sq.value, '', '没写清原说法不记');
  p.ctl.onInput({ dataset: { oppField: 's:before' }, value: '便宜 40 美元' });
  p.ctl.onInput({ dataset: { oppField: 's:after' }, value: '便宜 30 美元' });
  await p.ctl.onAction('opp-seq-v2', {});
  assert.equal(sq.value, 'fix');
  assert.match(sq.valueNote, /便宜 40 美元.*便宜 30 美元/);
  at = NOW + 4 * H;
  assert.deepEqual(p.ctl.sequelView(sq).window, { recheck: false, revise: true });
  at = NOW + 40 * H;
  assert.deepEqual(p.ctl.sequelView(sq).window, { recheck: false, revise: false });
  assert.doesNotMatch(read('src/content/opportunity-view.js'), /anomaly|五倍/);
});

/* ---------- 错题本 ---------- */

test('T12 规则：换语言、换账号、停用、本次忽略、删除都立即失效，撤销删除才回来；不产生选帖反馈', async () => {
  const m = machine();
  const p = page(m);
  await p.click('opp-toggle');
  await p.ready();
  await p.click('opp-rules');
  await p.click('opp-rule-new');
  p.type('r:text', '写到 350 时注明管理费是否另计');
  p.type('r:trigger', '350');
  p.type('r:lang', 'zh');
  await p.click('opp-rule-save');
  const cp = { open: true, mode: 'post', source: { id: '1', text: '' }, templateId: 'contrarian', topic: '', idea: '', drafts: ['月租 350 美元'], draftIdx: 0, draftCache: {} };
  p.ui.copilot = cp;
  const hits = () => p.ctl.copilotView(cp).hits.length;
  assert.equal(hits(), 1);
  assert.equal(p.ctl.promptBlock(cp), '', '没选中就不进提示词');
  await p.click('opp-cp-rule-use', null, 'cp');
  assert.match(p.ctl.promptBlock(cp), /管理费是否另计/);
  assert.ok(p.ctl.keyParts(cp).rulesRev);
  cp.drafts = ['The monthly rent is 350 dollars, ten minutes from the gate.'];
  assert.equal(hits(), 0, '英文稿不提示');
  cp.drafts = ['月租 350 美元'];
  await p.click('opp-rule-toggle', { k: '0' });
  assert.deepEqual([hits(), p.ctl.promptBlock(cp), Object.keys(p.ctl.keyParts(cp)).length], [0, '', 0], '停用后，已经选中的也不再带');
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
  p.st.handle = 'praying_me';
  p.ctl.onHandle('praying_me');
  p.ui.copilot = Object.assign({}, cp, { open: true });
  await p.ready();
  assert.equal(p.ctl.copilotView(p.ui.copilot).hits.length, 0, '别的账号不继承');
  assert.deepEqual(Object.keys(m.data).filter((k) => /learn|vote|xcos:data/.test(k)), []);
});

test('T12 近似与矛盾的规则：先问再合并；改稿只记差异的那一句，点了才存成例子', async () => {
  const m = machine();
  const p = page(m);
  await p.click('opp-toggle');
  await p.ready();
  await p.click('opp-rules');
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

test('续篇回看页：记一条规则，保存后有提示；英文界面里续写方向没有漏翻的句子', async () => {
  const m = machine();
  const p = page(m);
  await p.click('opp-toggle');
  await p.ready();
  const sq = { handle: ME, view: 'review', parentId: OWN_POST.id, parentText: OWN_POST.text };
  p.ui.copilot = { open: true, mode: 'sequel', sequel: sq };
  const draw = (name) => OV[name](p.ctl.sequelView(sq), { L: (zh, en) => (p.st.lang === 'en' ? en : zh), esc: String, fmtAgo: () => '', fmtCount: String, lang: p.st.lang, now: NOW });
  assert.ok(!draw('sequelReview').includes('已保存规则'));
  await p.ctl.onAction('opp-seq-rule', {});
  for (const [f, v] of [['r:text', '续篇先交代上一条漏了什么'], ['r:trigger', '续篇']]) p.ctl.onInput({ dataset: { oppField: f }, value: v });
  await p.ctl.onAction('opp-rule-save', {});
  assert.match(draw('sequelReview'), /已保存规则/);
  assert.match(draw('sequelReview'), /data-act="opp-seq-rule"/);
  assert.equal(Object.keys(m.data[RULES_KEY].rules).length, 1);

  await p.ctl.onAction('opp-seq-toggle', {});
  p.st.lang = 'en';
  p.ctl.onInput({ dataset: { oppField: 's:feedback' }, value: '@r1: what does it cost per month?\n@r2: could you add a real example?' });
  const v = p.ctl.sequelView(sq);
  assert.deepEqual(v.directions.map((d) => d.id), ['answer', 'form']);
  assert.doesNotMatch(draw('sequelWrite').replace(/「[^」]*」|"[^"]*"/g, ''), /按|补一个|你经历过的|回答/);
});

/* ---------- 并发、切换、清除、配额 ---------- */

test('T16 两个标签页：先后保存都留下；另一页清除之后，这一页的材料一起丢掉，写不回去', async () => {
  const m = machine();
  const a = page(m, { tab: 'a' });
  const b = page(m, { tab: 'b' });
  await openStory(a);
  await b.click('opp-toggle');
  await b.ready();
  await b.click('opp-rules');
  const viet = a.ctl.pageView().detail.ev.id;
  await Promise.all([a.click('opp-event-save'), (async () => { await b.click('opp-rule-new'); b.type('r:text', '写清楚范围'); b.type('r:trigger', '投资额'); await b.click('opp-rule-save'); })()]);
  assert.equal(Object.keys(m.data[EV_KEY].events).length, 1);
  assert.equal(Object.keys(m.data[RULES_KEY].rules).length, 1);
  await b.click('opp-back');
  await b.click('opp-open', { v: b.ctl.pageView().list.live.concat(b.ctl.pageView().list.history).find((x) => x.ev.memberIds.includes(ID(1006))).ev.representativeId });
  await b.click('opp-event-save');
  assert.equal(Object.keys(m.data[EV_KEY].events).length, 2, '后保存的不覆盖先保存的');
  assert.ok(viet);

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
  p.type('w:paste', `@reader_a：夜班下班以后还有班车吗？${MARK}`);
  await p.click('opp-read-paste');
  await p.click('opp-sec', { v: 'gain' });
  p.type('w:own', `本人记录 ${MARK}`);
  await withAngle(p, 'post');
  const { copilot } = p.ui;
  Object.assign(copilot, { drafts: [`候选一 ${MARK}`, '采用的正文'], angles: [`角度 ${MARK}`], reason: MARK, idea: MARK, draftIdx: 0, text: `候选一 ${MARK}`, draftCache: { k: { drafts: [MARK] } }, generatedTemplateId: 'contrarian' });
  assert.equal(p.ctl.adoptedView(copilot), null, '没有采用就没有可存的草稿');
  copilot.draftIdx = 1;
  await p.click('opp-cp-adopt', null, 'cp');
  const kept = p.log.saved[0];
  assert.deepEqual(kept.drafts, ['采用的正文']);
  assert.equal(kept.research, null);
  assert.ok(!JSON.stringify(kept).includes(MARK));
  const entry = XDS.buildEntry(Object.assign({}, kept, { draftCache: { cur: { drafts: kept.drafts } } }), 'cur', { id: 'd1', now: NOW });
  assert.ok(!JSON.stringify(entry || {}).includes(MARK));

  await p.click('opp-event-save');
  await p.click('opp-rules');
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
  await p.click('opp-toggle');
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

/* ---------- 接线 ---------- */

test('接线：清单与检查脚本带上新文件且次序正确；画面上的每个动作都有处理；设置页的权限只在点开关时申请', () => {
  const js = JSON.parse(read('manifest.json')).content_scripts.flatMap((c) => c.js || []);
  const at = (f) => js.indexOf(f);
  for (const f of ['src/core/xcos-opportunity.js', 'src/core/xcos-fx.js', 'src/content/opportunity-view.js', 'src/content/opportunity.js']) {
    assert.ok(at(f) > 0, f);
    assert.ok(read('package.json').includes(f), f);
  }
  assert.ok(at('src/core/prefilter.js') < at('src/core/xcos-opportunity.js') && at('src/core/text-match.js') < at('src/core/xcos-opportunity.js') && at('src/content/opportunity.js') < at('src/content/main.js'));

  const view = read('src/content/opportunity-view.js');
  const ctl = read('src/content/opportunity.js');
  const acts = new Set([...view.matchAll(/(?:btn|check|select|input)\('(opp-[a-z0-9-]+)'/g), ...view.matchAll(/(?:act|enter|do): '(opp-[a-z0-9-]+)'/g)].map((x) => x[1]));
  assert.ok(acts.size > 50, String(acts.size));
  for (const a of acts) assert.ok(ctl.includes(`case '${a}'`), `${a} 没有处理`);

  const opt = read('src/options/options.js');
  assert.match(opt, /chrome\.permissions\.request\(\{ origins: \[FX_PERMISSION\] \}\)/);
  assert.equal(FX.PERMISSION, 'https://api.fxtwitter.com/*');
  for (const f of ['src/content/opportunity.js', 'src/content/opportunity-view.js', 'src/background.js']) assert.doesNotMatch(read(f), /permissions\.request\(/, f);
});
