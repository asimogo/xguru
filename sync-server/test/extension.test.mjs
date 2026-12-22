/* 扩展的同步核心（src/core/xcos-sync.js）直接连真实的服务与数据库：两边对接口的理解要一致 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createDb, freePort } from './db.mjs';

const require = createRequire(import.meta.url);
const X = require('../../src/core/xcos-sync.js');
const S = require('../../src/core/store.js');
const clone = (v) => JSON.parse(JSON.stringify(v));
let db;
let app;
let code;

function computer(name, mem) {
  const area = {
    async get(k) { return k === null ? clone(mem) : Object.fromEntries([].concat(k).filter((x) => mem[x] !== undefined).map((x) => [x, clone(mem[x])])); },
    async set(o) { Object.assign(mem, clone(o)); },
    async remove(k) { for (const x of [].concat(k)) delete mem[x]; },
  };
  const sync = X.createSync({ area, setTimeout: () => 0 });
  const op = (o, more) => sync.handle(Object.assign({ op: o }, more));
  return { mem, op, connect: (more) => op('connect', Object.assign({ code, name }, more)), now: () => op('now') };
}

function sample() {
  const acct = Object.assign(S.emptyAccount('Me'), { posts: Array.from({ length: 1500 }, (_, i) => ({ id: String(i), text: '正文'.repeat(150), createdAt: 1e12 + i, seenAt: 1 })) });
  acct.benchmarks.list = [{ handle: 'Star', name: 'S', avatar: '', userId: '1', track: 'ai', addedAt: 5, styleCard: { text: '半个表情\ud83d', updatedAt: 5 }, posts: [] }];
  return { settings: Object.assign({}, S.DEFAULT_SETTINGS, { copilotPersona: '说人话\u0000' }), 'acct:me': acct, 'xcos:strategy:me': { accountHandle: 'Me', version: 2 }, 'xcos:aiKey': 'sk-SECRET' };
}

before(async () => {
  db = await createDb();
  await db.start();
  Object.assign(process.env, db.env);
  const port = await freePort();
  const made = await X.newCode(`http://127.0.0.1:${port}`);
  code = made.code;
  const { createApp } = await import('../dist/app.js');
  app = await createApp({ port, tokenHash: Buffer.from(made.tokenHash, 'hex') });
  await app.listen(port, '127.0.0.1');
  for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${port}/health`)).ok; i++) await new Promise((r) => setTimeout(r, 100));
});

after(async () => {
  await app?.close();
  await db?.remove();
});

test('真实服务：连接、换电脑恢复、两边同时改、撤销删除、加密 Key', async () => {
  const a = computer('家里', sample());
  const first = await a.connect();
  assert.deepEqual([first.ok, first.pulled], [true, 0], first.error);
  assert.equal((await a.now()).pushed, 0, '没有改动时不再送出');

  const b = computer('公司', {});
  assert.equal((await b.connect()).ok, true);
  assert.equal(b.mem['acct:me'].posts.length, 1500);
  assert.equal(b.mem['acct:me'].benchmarks.list[0].styleCard.text, '半个表情\ud83d');
  assert.equal(b.mem['xcos:aiKey'], undefined);
  assert.equal((await b.now()).pushed, 0);

  // 同步写回后 1.5 秒内变回原样会被当成页面存了旧内容；人不会这么快
  await new Promise((r) => setTimeout(r, 1600));
  a.mem.settings.lang = 'en';
  b.mem.settings.copilotPersona = '公司改的';
  b.mem['acct:me'].benchmarks.list = [];
  await Promise.all([a.now(), b.now()]);
  await a.now();
  await b.now();
  for (const c of [a, b]) assert.deepEqual([c.mem.settings.lang, c.mem.settings.copilotPersona, c.mem['acct:me'].benchmarks.list.length], ['en', '公司改的', 0]);

  const { entries } = await a.op('history');
  const gone = entries.find((e) => e.key === 'acct/me/voice/star');
  assert.deepEqual([gone.wasDelete, gone.replacedBy], [true, '公司']);
  assert.equal((await a.op('restore', { ids: [gone.id] })).restored, 1);
  await b.now();
  for (const c of [a, b]) assert.equal(c.mem['acct:me'].benchmarks.list[0].styleCard.updatedAt, 5);

  assert.equal((await a.op('keys', { on: true })).ok, true);
  await b.now();
  assert.equal(b.mem['xcos:aiKey'], 'sk-SECRET');
  const c = db.client();
  await c.connect();
  const { rows } = await c.query('select value::text from sync_items union all select value::text from sync_history');
  await c.end();
  assert.ok(!JSON.stringify(rows).includes('sk-SECRET'));
});
