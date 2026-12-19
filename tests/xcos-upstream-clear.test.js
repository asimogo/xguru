'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const S = require('../src/core/store.js');

function fakeArea(initial, withGetKeys) {
  const data = Object.assign({}, initial);
  const area = {
    data,
    removed: [],
    async get(keys) {
      if (keys === null) return Object.assign({}, data);
      throw new Error('只应以 null 读取全部');
    },
    async remove(keys) {
      for (const k of [].concat(keys)) {
        area.removed.push(k);
        delete data[k];
      }
    },
    async clear() {
      throw new Error('不允许调用 storage.clear()：会删除 X Creator OS 数据');
    },
  };
  if (withGetKeys) area.getKeys = async () => Object.keys(data);
  return area;
}

const INITIAL = {
  // 上游数据
  'acct:archasset': { handle: 'ArchAsset', daily: { '2026-12-01': 1 } },
  settings: { lang: 'zh' },
  lastHandle: 'ArchAsset',
  xguruAiKey: 'sk-upstream',
  xguruProToken: 'pro-token',
  debugLogs: [{ ev: 'boot' }],
  // X Creator OS 数据
  'xcos:config': { enabled: true },
  'xcos:strategy:archasset': { accountHandle: 'ArchAsset', version: 3 },
  'xcos:data:archasset': { decisions: [{ choice: 'REPLY' }] },
  'xcos:usage': { day: '2026-12-19', calls: 4 },
  'xcos:aiKey': 'sk-xcos',
  'xcos:onboardDismissed': 1797654165695,
};

for (const withGetKeys of [true, false]) {
  test(`上游「清空数据」只删除上游数据，保留全部 X Creator OS 数据（${withGetKeys ? 'getKeys' : 'get(null) 兜底'}）`, async () => {
    const prev = global.chrome;
    const area = fakeArea(INITIAL, withGetKeys);
    global.chrome = { storage: { local: area } };
    try {
      const removed = await S.clearAll();
      assert.deepEqual(removed.sort(), ['acct:archasset', 'debugLogs', 'lastHandle', 'settings', 'xguruAiKey', 'xguruProToken']);
      assert.deepEqual(Object.keys(area.data).sort(), Object.keys(INITIAL).filter((k) => k.startsWith('xcos:')).sort());
      for (const k of Object.keys(area.data)) assert.deepEqual(area.data[k], INITIAL[k], `${k} 内容不变`);
    } finally {
      if (prev === undefined) delete global.chrome;
      else global.chrome = prev;
    }
  });
}

test('上游「清空数据」：没有上游数据时不调用 remove', async () => {
  const prev = global.chrome;
  const area = fakeArea({ 'xcos:config': { enabled: true } }, true);
  global.chrome = { storage: { local: area } };
  try {
    assert.deepEqual(await S.clearAll(), []);
    assert.equal(area.removed.length, 0);
    assert.deepEqual(Object.keys(area.data), ['xcos:config']);
  } finally {
    if (prev === undefined) delete global.chrome;
    else global.chrome = prev;
  }
});

test('上游「清空数据」：确认文案说明保留 X Creator OS 数据；源码中不再有 storage.clear()', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'content', 'main.js'), 'utf8');
  const branch = main.slice(main.indexOf("act === 'clear'"), main.indexOf('await S.clearAll();'));
  assert.match(branch, /X Creator OS 的账号战略、评估与决策记录、AI 设置与 Key 会保留/);
  for (const dir of ['src/core', 'src/content', 'src/page', 'src/options']) {
    for (const f of fs.readdirSync(path.join(__dirname, '..', dir)).filter((x) => x.endsWith('.js'))) {
      const src = fs.readFileSync(path.join(__dirname, '..', dir, f), 'utf8');
      assert.ok(!/storage\.local\.clear\(/.test(src), `${dir}/${f} 不得调用 storage.local.clear()`);
    }
  }
  assert.ok(!/storage\.local\.clear\(/.test(fs.readFileSync(path.join(__dirname, '..', 'src', 'background.js'), 'utf8')));
});
