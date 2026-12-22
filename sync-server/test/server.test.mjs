import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, test } from 'node:test';
import { createDb } from './db.mjs';

const TOKEN = 'test-token-abcdefghijklmnopqrstuvwxyz';
const MAC = { id: 'macmacmac', name: 'Mac' };
const PC = { id: 'pcpcpcpcpc', name: '公司电脑' };
let db;
let app;
let base;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, body, token = TOKEN) {
  const res = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: Object.assign({ 'content-type': 'application/json' }, token ? { authorization: `Bearer ${token}` } : {}),
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}
const item = (key, value, base = 0, more) => Object.assign({ key, value, base, changedAt: Date.now() }, more);
const push = async (device, ...items) => (await api('/v1/push', { device, items })).body.results;

/** 读完所有分页 */
async function readAll(query = '') {
  const items = [];
  let since = 0;
  for (let more = true; more;) {
    const page = (await api(`/v1/changes?since=${since}${query}`)).body;
    items.push(...page.items);
    ({ next: since, more } = page);
  }
  return items;
}

async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await wait(200);
  }
  return false;
}

before(async () => {
  db = await createDb();
  Object.assign(process.env, db.env);
  const { createApp } = await import('../dist/app.js');
  // 数据库还没启动就先启动服务：停电后常见的顺序
  app = await createApp({ port: 0, tokenHash: createHash('sha256').update(TOKEN).digest() });
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
});

after(async () => {
  await app?.close();
  await db?.remove();
});

test('数据库没启动时返回 503 并继续重试，启动后自动恢复', async () => {
  assert.equal((await api('/health')).status, 503);
  const res = await api('/v1/changes');
  assert.equal(res.status, 503);
  assert.equal(res.body.code, 'db_unavailable');
  await db.start();
  assert.ok(await until(async () => (await api('/health')).status === 200));
});

test('没有令牌或令牌不对时一律拒绝，健康检查除外', async () => {
  for (const token of ['', 'wrong-token-wrong-token-wrong', `${TOKEN}x`]) {
    for (const [path, body] of [['/v1/changes'], ['/v1/history'], ['/v1/push', { device: MAC, items: [item('set/a', 1)] }], ['/v1/restore', { device: MAC, ids: [1] }]]) {
      const res = await api(path, body, token);
      assert.equal(res.status, 401, path);
      assert.equal(res.body.code, 'bad_token');
    }
  }
  assert.equal((await api('/health', null, '')).status, 200);
});

test('写入后另一台电脑读得到，自己写的可以跳过', async () => {
  const [a, b] = await push(MAC, item('set/lang', 'zh'), item('acct/me/voice/foo', { handle: 'Foo', styleCard: { text: '短句' } }));
  assert.equal(a.status, 'ok');
  assert.ok(b.rev > a.rev);
  const pc = (await api(`/v1/changes?since=0&skip=${PC.id}`)).body;
  assert.deepEqual(pc.items.map((x) => [x.key, x.value]), [['set/lang', 'zh'], ['acct/me/voice/foo', { handle: 'Foo', styleCard: { text: '短句' } }]]);
  assert.equal(pc.items[0].device, 'Mac');
  assert.equal(pc.next, b.rev);
  const own = (await api(`/v1/changes?since=0&skip=${MAC.id}`)).body;
  assert.deepEqual([own.items.length, own.next, own.more], [0, b.rev, false]);
});

test('别的电脑先改过时不覆盖，带回服务器上的那一份；内容相同算同一份', async () => {
  const [a] = await push(MAC, item('set/tz', 'Asia/Shanghai'));
  const [b] = await push(PC, item('set/tz', 'Asia/Tokyo', a.rev));
  assert.equal(b.status, 'ok');
  const [c] = await push(MAC, item('set/tz', 'UTC', a.rev));
  assert.equal(c.status, 'conflict');
  assert.deepEqual([c.current.value, c.current.rev, c.current.device], ['Asia/Tokyo', b.rev, '公司电脑']);
  assert.equal((await push(MAC, item('set/tz', 'Asia/Tokyo', 0)))[0].status, 'same');
  await push(MAC, item('data/me/handled', { b: 1, a: { y: 1, x: 2 } }));
  assert.equal((await push(PC, item('data/me/handled', { a: { x: 2, y: 1 }, b: 1 })))[0].status, 'same');
});

test('半个表情、空字符与长数字原样保存', async () => {
  const value = { half: '好的\ud83d', nul: 'a\u0000b', n: 0.1 + 0.2, big: 1e21, id: '1234567890123456789' };
  await push(MAC, item('draft/me/abcdef', value));
  const got = (await api(`/v1/changes?since=0`)).body.items.find((x) => x.key === 'draft/me/abcdef');
  assert.deepEqual(got.value, value);
});

test('改掉和删掉的旧版本留在历史里，可以整批恢复，恢复也能再撤销', async () => {
  const first = await push(MAC, item('strategy/me', { v: 1 }), item('strategy/other', { v: 1 }), item('acct/me/daily', { d: 1 }));
  const rev = Object.fromEntries(first.map((r) => [r.key, r.rev]));
  await push(PC, item('strategy/me', undefined, rev['strategy/me'], { deleted: true }), item('strategy/other', { v: 2 }, rev['strategy/other']), item('acct/me/daily', { d: 2 }, rev['acct/me/daily'], { log: false }));
  const { entries } = (await api('/v1/history')).body;
  const batch = entries.filter((e) => e.batch === entries[0].batch);
  assert.deepEqual(batch.map((e) => [e.key, e.wasDelete, e.replacedBy, e.device]).sort(), [['strategy/me', true, '公司电脑', 'Mac'], ['strategy/other', false, '公司电脑', 'Mac']]);
  assert.match(batch[0].preview, /"v":1/);
  const changes = async () => Object.fromEntries((await api('/v1/changes?since=0')).body.items.map((x) => [x.key, x.deleted ? null : x.value]));
  assert.equal((await changes())['strategy/me'], null);
  assert.equal((await api('/v1/restore', { device: MAC, ids: batch.map((e) => e.id) })).body.restored.length, 2);
  const now = await changes();
  assert.deepEqual([now['strategy/me'], now['strategy/other'], now['acct/me/daily']], [{ v: 1 }, { v: 1 }, { d: 2 }]);
  const undo = (await api('/v1/history')).body.entries[0];
  assert.deepEqual([undo.key, undo.replacedBy], ['strategy/other', 'Mac']);
  assert.equal((await api('/v1/restore', { device: MAC, ids: [99999999] })).status, 404);
});

test('每一项最多留 30 个旧版本', async () => {
  let base = 0;
  for (let i = 0; i < 36; i++) [{ rev: base }] = await push(MAC, item('set/many', i, base));
  const { entries } = (await api('/v1/history?limit=500')).body;
  const mine = entries.filter((e) => e.key === 'set/many');
  assert.equal(mine.length, 30);
  assert.equal(mine[0].preview, '34');
});

test('超过一页时分页读完，不漏也不重', async () => {
  for (let i = 0; i < 3; i++) await push(MAC, ...Array.from({ length: 150 }, (_, n) => item(`draft/page/x${i}x${n}`, n)));
  const keys = (await readAll()).map((x) => x.key);
  assert.equal(keys.filter((k) => k.startsWith('draft/page/')).length, 450);
  assert.equal(new Set(keys).size, keys.length);
});

test('几台电脑同时写：版本号不重复，同一项只有一台成功', async () => {
  const jobs = Array.from({ length: 12 }, (_, n) => push({ id: `device${n}aaaa`, name: `d${n}` }, item('set/race', n), item(`set/own${n}`, n)));
  const all = (await Promise.all(jobs)).flat();
  assert.equal(all.filter((r) => r.key === 'set/race' && r.status === 'ok').length, 1);
  assert.equal(all.filter((r) => r.key === 'set/race' && r.status === 'conflict').length, 11);
  const revs = all.filter((r) => r.status === 'ok').map((r) => r.rev);
  assert.equal(new Set(revs).size, revs.length);
});

test('格式不对的请求返回 400，不写入任何一项', async () => {
  const ok = item('set/fine', 1);
  const bad = [
    { device: MAC, items: [] },
    { device: { id: 'x' }, items: [ok] },
    { device: MAC, items: [ok, item('../etc', 1)] },
    { device: MAC, items: [ok, item('set/x', undefined)] },
    { device: MAC, items: [ok, item('set/x', 1, -1)] },
    { device: MAC, items: [ok, ok] },
    { device: MAC, items: Array.from({ length: 501 }, (_, n) => item(`set/n${n}`, n)) },
  ];
  for (const body of bad) assert.equal((await api('/v1/push', body)).status, 400, JSON.stringify(body).slice(0, 80));
  assert.equal((await api('/v1/changes?since=abc')).status, 400);
  assert.ok(!(await readAll()).some((x) => x.key === 'set/fine'));
});

test('改动时间比服务器快很多时按服务器时间算', async () => {
  await push(MAC, item('set/clock', 1, 0, { changedAt: Date.now() + 86400000 }));
  const got = (await readAll()).find((x) => x.key === 'set/clock');
  assert.ok(got.changedAt < Date.now() + 120000);
});

test('数据库重启后不用重启服务，数据还在', async () => {
  await db.stop();
  assert.equal((await api('/v1/changes')).status, 503);
  await db.start();
  assert.ok(await until(async () => (await api('/health')).status === 200));
  assert.ok((await api('/v1/changes?since=0')).body.items.some((x) => x.key === 'strategy/me'));
});

test('数据库从旧备份恢复后，新的版本号仍比以前的都大', async () => {
  const [a] = await push(MAC, item('set/backup', 1));
  const c = db.client();
  await c.connect();
  await c.query('delete from sync_items where rev > $1', [a.rev - 1]);
  await c.end();
  // 前面的测试一瞬间写了几百项，版本号走在时钟前面一点；实际恢复备份至少隔几分钟
  await until(() => Date.now() > a.rev);
  const [b] = await push(PC, item('set/other', 1));
  assert.ok(b.rev > a.rev);
});
