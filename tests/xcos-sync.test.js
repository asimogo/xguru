'use strict';
/*
 * X Creator OS · 云端同步的过程（src/core/xcos-sync.js）。
 * 两台电脑各有一份模拟的 chrome.storage，服务器换成按同一套规则写的替身；真实服务端的检查在 sync-server/test/。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const X = require('../src/core/xcos-sync.js');
const I = require('../src/core/xcos-sync-items.js');
const S = require('../src/core/store.js');
const BG = require('../src/background.js');

const T0 = Date.UTC(2026, 11, 22, 4, 0, 0);
const HOUR = 3600000;
const URL0 = 'https://sync.example.com';
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

/** 规则与 sync-server/src/sync.service.ts 相同的替身 */
function fakeServer(clock) {
  const srv = { items: new Map(), history: [], epoch: 'e1', rev: 0, tokenHash: '', down: false, calls: [], reply: null };
  const head = () => Math.max(0, ...[...srv.items.values()].map((x) => x.rev));
  const write = (it, device, log) => {
    const cur = srv.items.get(it.key);
    if (log && cur && !cur.deleted) srv.history.push({ id: srv.history.length + 1, batch: srv.rev, key: it.key, value: cur.value, wasDelete: Boolean(it.deleted), replacedBy: device.name });
    srv.rev = Math.max(srv.rev + 1, head() + 1);
    srv.items.set(it.key, { key: it.key, value: it.value, deleted: it.deleted || undefined, rev: srv.rev, changedAt: it.changedAt, device: device.name, deviceId: device.id });
    return srv.rev;
  };
  const view = (x) => clone({ key: x.key, value: x.value, deleted: x.deleted, rev: x.rev, changedAt: x.changedAt, device: x.device });
  const routes = {
    '/v1/changes'(q) {
      const list = [...srv.items.values()].filter((x) => x.rev > Number(q.get('since')) && x.deviceId !== q.get('skip')).sort((a, b) => a.rev - b.rev);
      const page = list.slice(0, 40);
      const more = list.length > page.length;
      return { epoch: srv.epoch, head: head(), next: more ? page[page.length - 1].rev : head(), more, items: page.map(view) };
    },
    '/v1/push'(q, body) {
      srv.batches = (srv.batches || 0) + 1;
      return { results: body.items.map((it) => {
        const cur = srv.items.get(it.key);
        const same = cur ? Boolean(cur.deleted) === Boolean(it.deleted) && I.hashOf(cur.value) === I.hashOf(it.value) : it.deleted;
        if (same) return { key: it.key, status: 'same', rev: cur ? cur.rev : 0 };
        if (cur && cur.rev !== it.base) return { key: it.key, status: 'conflict', current: view(cur) };
        return { key: it.key, status: 'ok', rev: write(it, body.device, it.log) };
      }) };
    },
    '/v1/history': () => ({ entries: srv.history.slice().reverse() }),
    '/v1/restore'(q, body) {
      const list = srv.history.filter((x) => body.ids.includes(x.id));
      for (const x of list) write({ key: x.key, value: x.value, changedAt: clock.t }, body.device, true);
      return { restored: list.map((x) => x.key) };
    },
  };
  srv.fetch = async (url, init) => {
    const u = new URL(url);
    srv.calls.push(u.pathname);
    if (srv.down) throw new TypeError('Failed to fetch');
    if (srv.reply) return srv.reply;
    if (srv.during) { const fn = srv.during; srv.during = null; await fn(); }
    const token = init.headers.authorization.slice(7);
    const ok = crypto.createHash('sha256').update(token).digest('hex') === srv.tokenHash;
    const body = ok ? routes[u.pathname](u.searchParams, init.body && JSON.parse(init.body)) : { code: 'bad_token', message: 'x' };
    return new Response(JSON.stringify(body), { status: ok ? 200 : 401 });
  };
  srv.value = (key) => (srv.items.get(key) || {}).value;
  srv.dump = () => JSON.stringify([[...srv.items.values()], srv.history]);
  return srv;
}

function computer(srv, clock, mem) {
  const c = { mem: clone(mem || {}), timers: [], locks: [] };
  c.area = {
    async get(k) {
      if (k === null) return clone(c.mem);
      return Object.fromEntries([].concat(k).filter((x) => c.mem[x] !== undefined).map((x) => [x, clone(c.mem[x])]));
    },
    async set(o) { Object.assign(c.mem, clone(o)); c.sync.onChanged(o, 'local'); },
    async remove(k) { for (const x of [].concat(k)) delete c.mem[x]; c.sync.onChanged(Object.fromEntries([].concat(k).map((x) => [x, {}])), 'local'); },
  };
  c.boot = () => {
    c.sync = X.createSync({ area: c.area, fetch: srv.fetch, now: () => clock.t, setTimeout: (fn) => { c.timers.push(fn); return c.timers.length; }, lock: (keys, fn) => { c.locks.push(...keys); return fn(); } });
  };
  c.boot();
  /** 等到时间到、同步做完 */
  c.settle = async () => {
    for (let i = 0; c.timers.length && i < 20; i++) { c.timers.shift()(); await c.sync.flush(); }
    assert.equal(c.timers.length, 0, '同步没有停下来');
  };
  c.edit = async (key, fn) => { const v = clone(c.mem[key]) || {}; await c.area.set({ [key]: fn(v) || v }); clock.t += 1000; };
  c.op = (op, more) => c.sync.handle(Object.assign({ op }, more));
  c.kick = async () => { clock.t += 2 * 60000; await c.sync.kick(); await c.settle(); };
  c.connect = async (code, more) => { const r = await c.op('connect', Object.assign({ code, name: c.name || '电脑' }, more)); await c.settle(); return r; };
  c.voices = () => c.mem['acct:me'].benchmarks.list;
  return c;
}

async function setup() {
  const clock = { t: T0 };
  const srv = fakeServer(clock);
  const nc = await X.newCode(URL0);
  srv.tokenHash = nc.tokenHash;
  return { clock, srv, code: nc.code };
}

function mine() {
  const acct = Object.assign(S.emptyAccount('Me'), { daily: { '2026-12-21': { imp: 10 } }, posts: [{ id: '1', text: 'x', createdAt: T0 - HOUR, seenAt: T0 - HOUR }] });
  acct.benchmarks.list = [{ handle: 'Star', name: 'Star', avatar: '', userId: '7', track: 'ai', addedAt: T0 - HOUR, voiceUses: 4, lastUsedAsVoiceAt: T0 - HOUR, styleCard: { text: '短句', updatedAt: T0 - HOUR }, posts: [{ id: 'p' }] }];
  return {
    settings: Object.assign({}, S.DEFAULT_SETTINGS, { copilotPersona: '说人话', lang: 'zh' }),
    'acct:me': acct,
    'xcos:config': { schemaVersion: 1, enabled: true, safety: { xGrok: true }, ai: { enabled: true, baseUrl: 'https://api.one.com/v1', model: 'm1' }, growth: { enabled: true } },
    'xcos:strategy:me': { accountHandle: 'Me', version: 3 },
    'xcos:data:me': { handle: 'me', displayHandle: 'Me', evaluations: {}, latestByTweet: {}, decisions: [{ id: 'd1', createdAt: T0 - HOUR }], handled: {} },
    'xcos:growth:me': { v: 1, handle: 'me', links: {}, drafts: { gd_1: { id: 'gd_1', parentId: '1', text: '续', updatedAt: T0 } }, updatedAt: T0 },
    'xcos:draft:me:abcdef12': { id: 'abcdef12', text: '没发布的稿' },
    'xcos:onboardDismissed': true,
    'xcos:aiKey': 'sk-SECRET-ONE',
  };
}

/** 两台都连上的电脑 */
async function pair(more) {
  const env = await setup();
  const a = computer(env.srv, env.clock, mine());
  a.name = '家里';
  const b = computer(env.srv, env.clock, more);
  b.name = '公司';
  assert.equal((await a.connect(env.code)).ok, true);
  assert.equal((await b.connect(env.code)).ok, true);
  env.clock.t += 1000;
  return Object.assign(env, { a, b });
}

test('连接码：能还原地址与密钥；少一截、http 地址、带帐号密码的地址都不收', async () => {
  const nc = await X.newCode('sync.example.com/');
  assert.equal(nc.url, URL0);
  assert.match(nc.tokenHash, /^[0-9a-f]{64}$/);
  const p = X.parseCode(` ${nc.code.slice(0, 20)}\n${nc.code.slice(20)} `);
  assert.equal(p.url, URL0);
  const { token } = await X.derive(p.secret);
  assert.equal(crypto.createHash('sha256').update(token).digest('hex'), nc.tokenHash);
  assert.ok(!nc.code.includes(token) && token !== p.secret);
  for (const bad of ['', 'abc', nc.code.slice(0, -1), nc.code.slice(5), X.makeCode('http://evil.example', p.secret)]) assert.equal(X.parseCode(bad), null, bad);
  for (const bad of ['http://sync.example.com', 'https://u:p@sync.example.com', 'ftp://x', '']) assert.equal(await X.newCode(bad), null, bad);
  assert.equal((await X.newCode('http://127.0.0.1:8787')).url, 'http://127.0.0.1:8787');
});

test('下载连接码：连接码单独一行、整行贴回来能用；文件名不带连接码与服务地址', async () => {
  const made = await X.newCode('https://sync.example.com');
  const file = X.codeFile(made.code, made.url, '2026-12-24');
  assert.equal(file.name, 'XGuru-连接码-2026-12-24.txt');
  assert.equal(file.text[0], '\uFEFF');
  const lines = file.text.slice(1).split('\r\n');
  assert.equal(lines.filter((l) => l.includes('xcsync1.')).length, 1);
  const line = lines.find((l) => l.startsWith('xcsync1.'));
  assert.equal(line, made.code);
  assert.deepEqual(X.parseCode(line), X.parseCode(made.code));
  assert.match(file.text, /服务器：https:\/\/sync\.example\.com/);
  assert.match(file.text, /不要发给别人/);
  assert.match(file.text, /没有加密/);
  assert.ok(!file.text.includes(made.tokenHash));

  const read = (...p) => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', ...p), 'utf8');
  const panel = read('src/options/sync-panel.js');
  assert.equal(panel.split("text: '下载连接码'").length - 1, 2, '刚生成时与连接后各一个');
  assert.match(panel, /saveCode\(st\.made\.code, st\.made\.url\)/);
  assert.match(panel, /await op\('code'\);\s*if \(res\.ok\) saveCode\(res\.code, st\.conn\.url\)/);
  assert.match(read('src/options/options.js'), /SyncPanel\.create\(\{[^}]*\bdownload, stamp\b/);
  const mf = JSON.parse(read('manifest.json'));
  assert.deepEqual(mf.permissions, ['storage'], '不需要 downloads 权限');
});

test('重装或换电脑：填连接码后，设置、分身与风格卡、战略、记录、草稿都回来', async () => {
  const { b, a, srv } = await pair({ settings: Object.assign({}, S.DEFAULT_SETTINGS), 'acct:me': S.emptyAccount('Me') });
  const items = (c) => { const x = I.split(c.mem); for (const k of Object.keys(x)) if (I.kindOf(k) === 'stat') delete x[k]; return x; };
  assert.deepEqual(items(b), items(a));
  assert.equal(b.mem.settings.copilotPersona, '说人话');
  assert.deepEqual([b.voices()[0].styleCard.text, b.voices()[0].voiceUses, b.voices()[0].posts], ['短句', 4, []]);
  assert.equal(b.mem['acct:me'].posts.length, 1);
  assert.deepEqual(a.voices()[0].posts, [{ id: 'p' }]);
  assert.ok(b.locks.includes('xcos:growth:me'));
  // Key 默认不同步，服务器上哪里都没有；AI 接口地址是加密的
  assert.equal(b.mem['xcos:aiKey'], undefined);
  assert.ok(!srv.dump().includes('sk-SECRET'));
  assert.ok(!srv.dump().includes('api.one.com'));
  assert.equal(b.mem['xcos:config'].ai.baseUrl, 'https://api.one.com/v1');
});

test('连上之后：各改各的互不影响，不会来回送个没完', async () => {
  const { a, b, srv } = await pair();
  await a.edit('settings', (s) => { s.lang = 'en'; });
  await b.edit('settings', (s) => { s.copilotTemplate = 'story'; });
  await b.edit('acct:me', (x) => { x.benchmarks.list.unshift({ handle: 'New1', name: 'N', addedAt: T0 + 5, posts: [] }); });
  await a.edit('acct:me', (x) => { x.replyGuard.blacklist = [{ handle: 'spam', addedAt: T0 }]; });
  await a.settle();
  await b.settle();
  await a.kick();
  for (const c of [a, b]) {
    assert.deepEqual([c.mem.settings.lang, c.mem.settings.copilotTemplate], ['en', 'story']);
    assert.deepEqual(c.voices().map((v) => v.handle), ['New1', 'Star']);
    assert.equal(c.mem['acct:me'].replyGuard.blacklist[0].handle, 'spam');
    assert.equal(c.mem['xcos:sync'].pending, 0);
  }
  const before = srv.batches;
  await a.kick();
  await b.kick();
  await a.kick();
  assert.equal(srv.batches, before);
});

test('同一项两边都改：以后改的为准，先改的离线电脑晚连上也不会盖掉；分身的风格卡与赛道都保留', async () => {
  const { a, b, srv, clock } = await pair();
  srv.down = true;
  await a.edit('settings', (s) => { s.copilotPersona = '先改的'; });
  await a.edit('acct:me', (x) => { x.benchmarks.list[0].styleCard = { text: '新提炼的', updatedAt: clock.t }; });
  await a.settle();
  assert.equal(a.mem['xcos:sync'].errorCode, 'offline');
  assert.equal(a.mem['xcos:sync'].pending, 2);
  clock.t += HOUR;
  srv.down = false;
  await b.edit('settings', (s) => { s.copilotPersona = '后改的'; });
  await b.edit('acct:me', (x) => { x.benchmarks.list[0].track = 'design'; });
  await b.settle();
  await a.kick();
  await b.kick();
  for (const c of [a, b]) {
    assert.equal(c.mem.settings.copilotPersona, '后改的');
    assert.deepEqual([c.voices()[0].track, c.voices()[0].styleCard.text], ['design', '新提炼的']);
  }
  assert.equal(a.mem['xcos:sync'].error, undefined);
});

test('NAS 关机时：照常使用，改动与删除记在本机；后台重启过也不丢，恢复后送出', async () => {
  const { a, b, srv, clock } = await pair();
  srv.down = true;
  await a.edit('settings', (s) => { s.lang = 'en'; });
  await a.area.remove('xcos:draft:me:abcdef12');
  await a.settle();
  const tries = srv.calls.length;
  await a.edit('settings', (s) => { s.copilotTemplate = 'story'; });
  await a.settle();
  assert.equal(srv.calls.length, tries, '刚失败过，30 秒内不重试');
  a.boot();
  clock.t += 10 * 60000;
  srv.down = false;
  await a.kick();
  await b.kick();
  assert.deepEqual([b.mem.settings.lang, b.mem.settings.copilotTemplate, b.mem['xcos:draft:me:abcdef12']], ['en', 'story', undefined]);
});

test('删除会同步，历史里能整批恢复', async () => {
  const { a, b, srv } = await pair();
  await a.edit('acct:me', (x) => { x.benchmarks.list = []; });
  await a.area.remove('xcos:strategy:me');
  await a.settle();
  await b.kick();
  assert.equal(b.voices().length, 0);
  assert.equal(b.mem['xcos:strategy:me'], undefined);
  assert.equal(b.mem['acct:me'].posts.length, 1);
  const { entries } = await a.op('history');
  assert.deepEqual(entries.filter((e) => e.wasDelete && I.kindOf(e.key) === 'note').map((e) => I.labelOf(e.key)).sort(), ['@me 的分身 @star', '@me 的账号战略']);
  const r = await a.op('restore', { ids: entries.filter((e) => e.wasDelete).map((e) => e.id) });
  assert.equal(r.ok, true);
  await a.settle();
  await b.kick();
  for (const c of [a, b]) {
    assert.equal(c.voices()[0].styleCard.text, '短句');
    assert.equal(c.mem['xcos:strategy:me'].version, 3);
  }
  assert.equal(srv.value('acct/me/voice/star').handle, 'Star');
});

test('第一次连接时两边都有自己的内容：先问以哪边为准，不选就什么都不改', async () => {
  const other = Object.assign(mine(), { settings: Object.assign({}, S.DEFAULT_SETTINGS, { copilotPersona: '公司写的' }), 'xcos:strategy:two': { accountHandle: 'two', version: 1 } });
  for (const prefer of ['cloud', 'local']) {
    const { clock, srv, code } = await setup();
    const a = computer(srv, clock, mine());
    await a.connect(code);
    clock.t += HOUR;
    const b = computer(srv, clock, other);
    const ask = await b.connect(code);
    assert.deepEqual([ask.ok, ask.code, ask.cloud.device], [false, 'choose', '电脑']);
    assert.ok(ask.diffs.includes('小精灵设定'), ask.diffs.join());
    assert.deepEqual(b.mem, other);
    assert.equal((await b.connect(code, { prefer })).ok, true);
    await a.kick();
    for (const c of [a, b]) {
      assert.equal(c.mem.settings.copilotPersona, prefer === 'cloud' ? '说人话' : '公司写的', prefer);
      assert.equal(c.mem['xcos:strategy:two'].version, 1, '只有一边有的内容两边都保留');
      assert.equal(c.voices().length, 1);
    }
  }
});

test('云端以前删过的项，不会在第一次连接时删掉本机的', async () => {
  const { a, clock, srv, code } = await pair();
  await a.area.remove('xcos:strategy:me');
  await a.settle();
  clock.t += HOUR;
  const c = computer(srv, clock, mine());
  assert.equal((await c.connect(code, { prefer: 'cloud' })).ok, true);
  assert.equal(c.mem['xcos:strategy:me'].version, 3);
  await a.kick();
  assert.equal(a.mem['xcos:strategy:me'].version, 3);
});

test('同步 API Key：打开后加密送出，另一台与重装后都拿得到；关掉后云端删除，本机的保留', async () => {
  const { a, b, srv, clock, code } = await pair();
  assert.equal((await a.op('keys', { on: true })).ok, true);
  await b.kick();
  assert.equal(b.mem['xcos:aiKey'], 'sk-SECRET-ONE');
  assert.equal(b.mem['xcos:sync'].keys, true);
  assert.ok(srv.value('key/ai').sealed && !srv.dump().includes('sk-SECRET'));
  const fresh = computer(srv, clock, {});
  await fresh.connect(code);
  assert.equal(fresh.mem['xcos:aiKey'], 'sk-SECRET-ONE');
  await b.area.set({ 'xcos:aiKey': 'sk-SECRET-TWO' });
  await b.settle();
  await a.kick();
  assert.equal(a.mem['xcos:aiKey'], 'sk-SECRET-TWO');
  await a.area.remove('xcos:aiKey');
  await a.settle();
  await b.kick();
  assert.equal(b.mem['xcos:aiKey'], 'sk-SECRET-TWO');
  await b.op('keys', { on: false });
  await b.settle();
  await a.kick();
  assert.equal(a.mem['xcos:sync'].keys, false);
  assert.ok(!srv.value('key/ai') && !srv.value('opt/keys'));
  assert.equal(b.mem['xcos:aiKey'], 'sk-SECRET-TWO');
  assert.ok(!srv.history.some((h) => h.key.startsWith('key/')));
});

test('没有同步 Key 时，AI 接口换了服务商，存着自己 Key 的另一台不跟着换', async () => {
  const { a, b } = await pair({ 'xcos:aiKey': 'sk-B' });
  await a.edit('xcos:config', (c) => { c.ai.model = 'm2'; });
  await a.settle();
  await b.kick();
  assert.equal(b.mem['xcos:config'].ai.model, 'm2');
  await a.edit('xcos:config', (c) => { c.ai.baseUrl = 'https://api.two.com/v1'; });
  await a.settle();
  await b.kick();
  assert.equal(b.mem['xcos:config'].ai.baseUrl, 'https://api.one.com/v1');
  await a.kick();
  assert.equal(a.mem['xcos:config'].ai.baseUrl, 'https://api.two.com/v1');
});

test('服务器上的密文被改过或换了位置：不采用，用本机的重新送', async () => {
  const { a, b, srv, clock } = await pair();
  const it = srv.items.get('cfg/ai');
  Object.assign(it, { value: { sealed: 'AAAA.BBBB' }, rev: srv.rev += 1, changedAt: clock.t, deviceId: 'zzz' });
  await b.kick();
  assert.equal(b.mem['xcos:config'].ai.baseUrl, 'https://api.one.com/v1');
  assert.notEqual(srv.value('cfg/ai').sealed, 'AAAA.BBBB');
  await a.kick();
  assert.equal(a.mem['xcos:config'].ai.model, 'm1');
  const { key } = await X.derive(X.parseCode((await a.op('code')).code).secret);
  const box = await X.seal(key, 'cfg/ai', { x: 1 });
  assert.deepEqual(await X.unseal(key, 'cfg/ai', box), { x: 1 });
  await assert.rejects(X.unseal(key, 'set/ai', box));
});

test('写回的同时页面存了旧内容：发现后再写一次，不会把旧内容当成新改动送出去', async () => {
  const { a, b, srv } = await pair();
  await a.edit('settings', (s) => { s.copilotPersona = '新设定'; });
  await a.settle();
  const set = b.area.set;
  b.area.set = async (o) => {
    await set(o);
    if (o.settings && o.settings.copilotPersona === '新设定') { b.area.set = set; b.mem.settings.copilotPersona = '说人话'; }
  };
  await b.kick();
  assert.equal(b.mem.settings.copilotPersona, '新设定');
  assert.equal(srv.value('set/copilotPersona'), '新设定');
});

test('刚收到的内容，过两秒就被用户改回原样或删掉：算用户的改动', async () => {
  const { a, b, srv, clock } = await pair();
  await a.edit('settings', (s) => { s.lang = 'en'; });
  await a.edit('acct:me', (x) => { x.benchmarks.list.push({ handle: 'Second', addedAt: 1, posts: [] }); });
  await a.settle();
  await b.kick();
  assert.equal(b.voices().length, 2);
  clock.t += 2000;
  await b.edit('settings', (s) => { s.lang = 'zh'; });
  await b.edit('acct:me', (x) => { x.benchmarks.list.pop(); });
  await b.settle();
  assert.equal(srv.value('set/lang'), 'zh');
  assert.equal(srv.value('acct/me/voice/second'), undefined);
  assert.equal(b.voices().length, 1);
});

test('等服务器回复时本机又改了：新的改动不丢', async () => {
  const { a, b, srv } = await pair();
  await a.edit('settings', (s) => { s.lang = 'en'; });
  await a.settle();
  srv.during = () => b.edit('settings', (s) => { s.copilotPersona = '等待时写的'; });
  await b.kick();
  assert.deepEqual([b.mem.settings.lang, b.mem.settings.copilotPersona], ['en', '等待时写的']);
  assert.equal(srv.value('set/copilotPersona'), '等待时写的');
});

test('统计数据最多半小时送一次，历史里不留旧版本；点「立即同步」马上送', async () => {
  const { a, srv, clock } = await pair();
  const bump = (n) => a.edit('acct:me', (x) => { x.daily['2026-12-22'] = { imp: n }; });
  await bump(1);
  await a.settle();
  assert.equal(srv.value('acct/me/daily')['2026-12-22'], undefined);
  assert.equal(a.mem['xcos:sync'].pending, 0);
  await a.op('now');
  assert.equal(srv.value('acct/me/daily')['2026-12-22'].imp, 1);
  clock.t += X.STAT_MS + 1000;
  await bump(2);
  await a.settle();
  assert.equal(srv.value('acct/me/daily')['2026-12-22'].imp, 2);
  assert.ok(!srv.history.some((h) => h.key.endsWith('/daily')));
});

test('服务器的数据库换成空的，或从旧备份恢复：本机的重新送上去', async () => {
  const { a, b, srv } = await pair();
  srv.items.clear();
  srv.epoch = 'e2';
  await a.kick();
  assert.equal(srv.value('set/copilotPersona'), '说人话');
  assert.equal(srv.value('acct/me/voice/star').styleCard.text, '短句');
  await b.kick();
  await b.edit('settings', (s) => { s.copilotPersona = '备份之后改的'; });
  await b.settle();
  const it = srv.items.get('set/copilotPersona');
  Object.assign(it, { value: '说人话', rev: 1, changedAt: T0 });
  await b.op('now');
  assert.equal(srv.value('set/copilotPersona'), '备份之后改的');
});

test('另一台电脑的插件比较新：本机不认识的项不动、不删', async () => {
  const { a, b, srv } = await pair();
  srv.items.set('future/me/x', { key: 'future/me/x', value: 1, rev: srv.rev += 1, changedAt: T0, device: 'n', deviceId: 'n' });
  srv.items.set('acct/me/newpart', { key: 'acct/me/newpart', value: { a: 1 }, rev: srv.rev += 1, changedAt: T0, device: 'n', deviceId: 'n' });
  await a.kick();
  await a.op('now');
  await b.kick();
  assert.deepEqual([srv.value('future/me/x'), srv.value('acct/me/newpart')], [1, { a: 1 }]);
});

test('出错时说清楚原因：连接码不对、地址不是同步服务、隧道断了、数据库没起来', async () => {
  const { srv, clock } = await setup();
  const c = computer(srv, clock, mine());
  const wrong = (await X.newCode(URL0)).code;
  assert.equal((await c.connect(wrong)).code, 'bad_token');
  assert.equal((await c.connect('xcsync1.x')).code, 'bad_code');
  assert.equal(c.mem['xcos:sync'], undefined);
  const reply = async (body, status) => { srv.reply = new Response(body, { status }); return (await c.connect(wrong)).code; };
  assert.equal(await reply('<html>login</html>', 200), 'not_service');
  assert.equal(await reply('<html>challenge</html>', 403), 'not_service');
  assert.equal(await reply('error code: 1033', 530), 'offline');
  assert.equal(await reply('{"code":"db_unavailable","message":"x"}', 503), 'db_unavailable');
  assert.equal(await reply('{"statusCode":413,"message":"too large"}', 413), 'server');
  srv.reply = null;
  srv.down = true;
  assert.equal((await c.connect(wrong)).code, 'offline');
  const denied = X.createSync({ area: c.area, fetch: srv.fetch, hasPermission: async () => false });
  assert.equal((await denied.handle({ op: 'connect', code: wrong })).code, 'no_permission');
});

test('断开后本机与云端数据都保留，不再请求；页面读得到的状态里没有密钥', async () => {
  const { a, srv, code } = await pair();
  const { secret } = X.parseCode(code);
  assert.ok(!JSON.stringify(a.mem['xcos:sync']).includes(secret));
  assert.equal((await a.op('code')).code, code);
  await a.op('disconnect');
  const n = srv.calls.length;
  await a.edit('settings', (s) => { s.lang = 'en'; });
  await a.settle();
  await a.sync.kick();
  assert.equal(srv.calls.length, n);
  assert.deepEqual(Object.keys(a.mem).filter((k) => k.startsWith('xcos:sync')), []);
  assert.equal(srv.value('set/copilotPersona'), '说人话');
});

test('没有连接时：不发任何请求，也不写任何东西', async () => {
  const { srv, clock } = await setup();
  const c = computer(srv, clock, mine());
  const before = clone(c.mem);
  await c.sync.kick();
  await c.sync.flush();
  assert.equal((await c.op('now')).ok, false);
  assert.deepEqual([srv.calls.length, c.mem], [0, before]);
});

test('后台消息：X 页面只能触发一次读取，连接与历史只接受扩展设置页', async () => {
  const rt = { id: 'abc' };
  const got = [];
  const sync = { kick: async () => { got.push('kick'); }, handle: async (m) => { got.push(m.op); return { ok: true }; } };
  const send = (msg, url) => new Promise((resolve) => BG.handleRuntimeMessage(msg, { id: 'abc', url }, resolve, { runtime: rt, sync }));
  assert.equal((await send({ type: 'xcos:sync-kick' }, 'https://x.com/home')).ok, true);
  for (const op of ['connect', 'code', 'history', 'restore', 'disconnect', 'keys']) assert.equal((await send({ type: 'xcos:sync', op }, 'https://x.com/home')).code, 'untrusted_sender', op);
  assert.equal((await send({ type: 'xcos:sync-kick' }, 'https://evil.example/')).ok, false);
  assert.equal((await send({ type: 'xcos:sync', op: 'now' }, 'chrome-extension://abc/src/options/options.html')).ok, true);
  assert.deepEqual(got, ['kick', 'now']);
});

test('面板：XGuru Pro 的入口换成自己的云端同步；关掉 X Creator OS 时与上游相同', () => {
  const V = require('../src/content/view.js');
  const Safety = require('../src/core/safety.js');
  const settings = Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh', proActive: true, proSyncedAt: new Date(T0).toISOString() });
  const acct = S.emptyAccount('Me');
  acct.updated.overview = T0;
  acct.daily = { '2026-12-20': { imp: 5 } };
  const page = (ui) => V.render(V.buildModel(acct, settings, T0), Object.assign({ collapsed: false }, ui));
  const spirit = { showSettings: true, settingsTab: 'spirit' };
  const saved = globalThis.XP;
  const withSwitch = (enabled, fn) => {
    globalThis.XP = Object.assign({}, saved, { safety: { isLoaded: () => true, getConfig: () => Safety.normalizeConfig({ enabled }), allows: () => false } });
    try { return fn(); } finally { globalThis.XP = saved; }
  };
  const cloud = { url: 'https://sync.example.com', lastSyncAt: T0, pending: 0 };
  withSwitch(true, () => {
    const html = page({ cloud });
    assert.match(html, /xc-cloud-btn/);
    assert.match(html, /已同步到云端/);
    assert.ok(!html.includes('data-act="pro-panel"'), '以前激活过 Pro 也不再显示它的入口');
    const set = page(spirit);
    assert.match(set, /data-v="x-grok"/);
    assert.match(set, /data-v="openai-compatible"/);
    assert.ok(!set.includes('data-v="xguru-pro"'));
  });
  withSwitch(false, () => {
    assert.match(page({ cloud }), /data-act="pro-panel"/);
    assert.match(page(spirit), /data-v="xguru-pro"/);
  });
});
