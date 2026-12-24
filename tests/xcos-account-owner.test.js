'use strict';
/* 数据属于哪个 X 账号（src/core/account-owner.js）：登录换人、整轮核对、改了用户名 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const A = require('../src/core/account-owner.js');
const S = require('../src/core/store.js');
const V = require('../src/content/view.js');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

test('登录 ID：X 的几种写法都认得，读不到时为空', () => {
  assert.equal(A.loginId('lang=zh; twid=u%3D1111; ct0=abc'), '1111');
  assert.equal(A.loginId('twid="u=1111"'), '1111');
  assert.equal(A.loginId('twid=%22u%3D1111%22'), '1111');
  assert.equal(A.loginId('xtwid=u%3D1111'), '');
  assert.equal(A.loginId('twid=%E0%A4%A; ct0=1'), '');
  assert.equal(A.loginId(''), '');
  assert.equal(A.loginId(undefined), '');
});

test('登录有没有换过：只比前后；读不到时不下结论', () => {
  assert.equal(A.loginChanged('1', '2'), true);
  assert.equal(A.loginChanged('1', '1'), false);
  assert.equal(A.loginChanged('', '2'), false);
  assert.equal(A.loginChanged('1', ''), false, '退出登录时请求本来就会失败');
});

test('一轮的归属：对上了才算，矛盾或是别人的整轮不存，没有证据时收益不存', () => {
  const a = { handle: 'ExampleUserB', userId: '222' };
  const j = (o, acct) => A.judgeRound(acct || a, o);
  assert.equal(j({ overview: { userId: '222' } }), 'ok');
  assert.equal(j({ overview: { userId: '111' } }), 'mismatch');
  assert.equal(j({ overview: { userId: '222' }, content: { handle: 'exampleuserb', userId: '222' } }), 'ok');
  assert.equal(j({ overview: { userId: '222' }, content: { handle: 'ArchAsset', userId: '111' } }), 'mismatch', '取到一半时换了登录');
  assert.equal(j({ overview: { userId: '111' }, content: { handle: 'exampleuserb', userId: '222' } }), 'mismatch');
  assert.equal(j({ overview: null, content: { handle: 'exampleuserb' } }), 'ok');
  assert.equal(j({ overview: { handle: 'ArchAsset' } }), 'mismatch');
  assert.equal(j({}), 'unknown', '只有收益');
  assert.equal(j({ overview: {} }), 'unknown', '概览里没有 ID');
  assert.equal(j({ login: '222' }), 'ok', '登录的 ID 就是这个账号');
  assert.equal(j({ login: '111' }), 'unknown', '代管账号时登录 ID 可以不同，不当成换了人');
  assert.equal(j({ overview: { userId: '222' }, login: '111' }), 'ok', '以响应为准');
  const wrong = { handle: 'exampleuserb', userId: '111' };
  assert.equal(j({ overview: { userId: '222' }, content: { handle: 'exampleuserb', userId: '222' } }, wrong), 'ok', '以前记错的 ID 不挡住自己的数据');
  const fresh = { handle: 'exampleuserb' };
  assert.equal(j({ overview: { userId: '333' }, others: ['111'] }, fresh), 'ok');
  assert.equal(j({ overview: { userId: '111' }, others: ['111'] }, fresh), 'other');
  assert.equal(j({ login: '222' }, fresh), 'unknown');
});

const old = () => Object.assign(S.emptyAccount('OldName'), {
  userId: '222', daily: { '2026-12-22': { imp: 5, impV: 1 } }, posts: [{ id: '1' }], updated: { overview: 5, content: 9, ocr: 0, syncAttempt: 3 },
  benchmarks: { list: [{ handle: 'voice1' }], candidates: [], dismissed: ['x'], updatedAt: 4, lastAutoSyncAt: 0 }, radarPrefilter: { on: true }, radar: { items: [{ id: 'r' }], updatedAt: 2 },
});

test('改名：数字 ID 相同、新名下还没有自己的数据，才认作同一个账号', () => {
  const accounts = { oldname: old(), other: { userId: '111' }, newname: S.emptyAccount('NewName') };
  assert.equal(A.formerName(accounts, 'NewName', '222'), 'oldname');
  assert.equal(A.formerName(accounts, 'NewName', '999'), '');
  assert.equal(A.formerName(accounts, 'NewName', ''), '');
  assert.equal(A.formerName({ oldname: old() }, 'NewName', 222), 'oldname');
  assert.equal(A.formerName(Object.assign({}, accounts, { newname: Object.assign(S.emptyAccount('NewName'), { posts: [{ id: '9' }] }) }), 'NewName', '222'), '', '新名下已有帖子：不合并');
  const older = Object.assign(old(), { updated: { content: 1 } });
  assert.equal(A.formerName({ older, oldname: old() }, 'NewName', '222'), 'oldname', '改过两次名：取最近的');
});

test('改名：旧数据补到新名下，新名下已有的不覆盖', () => {
  const next = Object.assign(S.emptyAccount('NewName'), { displayName: '新名字', radar: { items: [{ id: 'new' }], updatedAt: 8 }, onboardStarted: true });
  next.updated.syncAttempt = 7;
  A.fillAccount(next, old());
  assert.equal(next.handle, 'NewName');
  assert.equal(next.userId, '222');
  assert.equal(next.displayName, '新名字');
  assert.deepEqual(next.posts, [{ id: '1' }]);
  assert.deepEqual(next.radar.items, [{ id: 'new' }]);
  assert.deepEqual(next.benchmarks.list, [{ handle: 'voice1' }]);
  assert.deepEqual(next.updated, { overview: 5, content: 9, ocr: 0, syncAttempt: 7 });
  const all = {
    'xcos:strategy:oldname': { accountHandle: 'OldName', version: 3 }, 'xcos:data:oldname': { handle: 'oldname', displayHandle: 'OldName', decisions: [1] },
    'xcos:growth:oldname': { handle: 'oldname', links: {} }, 'xcos:growth:newname': { handle: 'newname', links: { a: 1 } },
    'xcos:draft:oldname:abc123': { id: 'abc123', handle: 'oldname', text: '草稿' }, 'xcos:draft:oldname2:abc123': { handle: 'oldname2' }, 'xcos:config': { enabled: true },
  };
  const { set, remove } = A.renamePatch(all, 'oldname', '@NewName');
  assert.deepEqual(set, {
    'xcos:strategy:newname': { accountHandle: 'NewName', version: 3 }, 'xcos:data:newname': { handle: 'newname', displayHandle: 'NewName', decisions: [1] },
    'xcos:draft:newname:abc123': { id: 'abc123', handle: 'newname', text: '草稿' },
  });
  assert.deepEqual(remove, ['xcos:draft:oldname:abc123'], '只有草稿是搬过去的，其余旧数据都留着');
  const cfg = (briefFor) => A.renamePatch({ 'xcos:config': { enabled: true, ai: { model: 'm' }, opportunity: { brief: true, briefFor } } }, 'oldname', 'NewName').set['xcos:config'];
  assert.deepEqual(cfg(['other', 'oldname']), { enabled: true, ai: { model: 'm' }, opportunity: { brief: true, briefFor: ['other', 'newname'] } }, '每日简报接着为新名字备，别的设置不动');
  assert.deepEqual([cfg('OldName').opportunity.briefFor, cfg(['newname', 'oldname']).opportunity.briefFor, cfg(['other']), cfg(undefined)], [['newname'], ['newname'], undefined, undefined]);
});

test('改名：存储适配只在数字 ID 对得上时写入', async () => {
  const data = { 'acct:oldname': old(), 'acct:other': { userId: '111' }, 'xcos:strategy:oldname': { accountHandle: 'OldName' }, 'xcos:draft:oldname:abc123': { id: 'abc123', handle: 'oldname' }, settings: {} };
  const had = globalThis.chrome;
  globalThis.chrome = { runtime: { id: 'x' }, storage: { local: {
    getKeys: async () => Object.keys(data),
    get: async (k) => JSON.parse(JSON.stringify(Object.fromEntries((k === null ? Object.keys(data) : [].concat(k)).filter((x) => x in data).map((x) => [x, data[x]])))),
    set: async (o) => { Object.assign(data, JSON.parse(JSON.stringify(o))); },
    remove: async (k) => { for (const x of [].concat(k)) delete data[x]; },
  } } };
  try {
    const before = JSON.stringify(data);
    assert.equal(await S.adoptRenamed('NewName', '999'), '');
    assert.equal(JSON.stringify(data), before);
    assert.equal(await S.adoptRenamed('NewName', '222'), 'oldname');
    assert.equal(data['acct:newname'].handle, 'NewName');
    assert.deepEqual(data['acct:newname'].posts, [{ id: '1' }]);
    assert.equal(data['xcos:strategy:newname'].accountHandle, 'NewName');
    assert.ok(data['xcos:draft:newname:abc123'] && !data['xcos:draft:oldname:abc123']);
    assert.deepEqual(data['acct:oldname'].posts, [{ id: '1' }], '旧名下的数据还在');
    assert.equal(await S.adoptRenamed('NewName', '222'), '', '只接一次');
  } finally {
    globalThis.chrome = had;
  }
});

test('面板：登录换人时写明已停并给出「刷新页面」；平时没有这一条', () => {
  const settings = Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh' });
  const m = V.buildModel(Object.assign(old(), { handle: 'ArchAsset' }), settings, Date.parse('2026-12-24T03:00:00Z'));
  const on = V.render(m, { collapsed: false, loginSwitched: true });
  assert.match(on, /class="cp-stale login-other"[^>]*><span>登录账号已更换，请刷新页面。这里还是 @ArchAsset，自动同步已停。<\/span><button[^>]*data-act="xcos-page-reload">刷新页面</);
  const off = V.render(m, { collapsed: false });
  assert.ok(!off.includes('login-other'));
  assert.equal(on.replace(/\s*<div class="cp-stale login-other"[\s\S]*?<\/div>/, ''), off, '其余不变');
});

test('接线：一轮攒齐核对后才存；换了登录就不再自动请求；没有新的请求、权限与存储键', () => {
  const main = read('src/content/main.js');
  const tap = read('src/page/net-tap.js');
  const fn = (name) => main.slice(main.indexOf(`function ${name}(`), main.indexOf('\n  }\n', main.indexOf(`function ${name}(`)));
  assert.equal((tap.match(/, op, '(?:base64|text)', true, id\);/g) || []).length, 2);
  assert.match(main, /activeSync\.id === ev\.data\.round && !activeSync\.settling\) activeSync\.got\.push\(ev\.data\);/);
  const settle = fn('settleSync');
  assert.ok(settle.indexOf('AO.judgeRound(') < settle.indexOf('await ingest('));
  assert.match(settle, /verdict === 'ok' \|\| m\.op !== 'ocrApi'/);
  assert.match(fn('ingest'), /msg\.fromReplay \? !verified : loginSwitched\(\)/);
  assert.match(fn('ingest'), /!known\.userId && loginSwitched\(\) \? 'login_switched'/, 'ID 没绑定又换过登录：曝光不存、不绑定');
  assert.match(fn('ingest'), /if \(c\.handle\) foreignFor = '';/, '又收到自己的内容：提示收起');
  for (const name of ['checkAutoSync', 'triggerRadarSync', 'checkBenchmarkAutoSync', 'checkReplyGuardAutoScan', 'ingestTimeline', 'watchOcrPage', 'watchAnalyticsPaywall']) assert.match(fn(name), /loginSwitched\(\)/, name);
  assert.ok(fn('triggerSync').indexOf('AO.loginChanged(') < fn('triggerSync').indexOf("'xguru:sync-req'"));
  const js = JSON.parse(read('manifest.json')).content_scripts[1].js;
  assert.ok(js.indexOf('src/core/account-owner.js') >= 0 && js.indexOf('src/core/account-owner.js') < js.indexOf('src/core/store.js'));
  assert.ok(read('package.json').includes('node --check src/core/account-owner.js'));
  const src = read('src/core/account-owner.js');
  assert.ok(!/fetch\(|XMLHttpRequest|chrome\.|sendMessage/.test(src));
  assert.ok(!/logEvent\([^)]*readLogin/.test(main), '登录 ID 不写进日志');
});
