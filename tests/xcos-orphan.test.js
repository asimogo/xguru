'use strict';
/*
 * 扩展被重新加载或更新后，已打开页面里的旧内容脚本与扩展断开：chrome.runtime 还在，但 id 变为 undefined，
 * 读写存储会同步抛出「Extension context invalidated」。上游 store.js 与 log.js 此时不再碰存储，也不抛错。
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const S = require('../src/core/store.js');
const Log = require('../src/core/log.js');

const INVALID = () => { throw new Error('Extension context invalidated.'); };

function withChrome(fake, fn) {
  const prev = global.chrome;
  global.chrome = fake;
  return Promise.resolve().then(fn).finally(() => {
    if (prev === undefined) delete global.chrome;
    else global.chrome = prev;
  });
}

/** 50 毫秒内既没有完成也没有失败 */
async function staysPending(p) {
  let state = 'pending';
  p.then(() => { state = 'resolved'; }, (e) => { state = `rejected: ${e && e.message}`; });
  await new Promise((r) => setTimeout(r, 50));
  return state;
}

test('断开后：读写账号数据、设置与上次账号都停住，不抛错、不碰存储', async () => {
  let touched = 0;
  const fake = {
    runtime: {},
    storage: { local: { get: () => { touched++; return INVALID(); }, set: () => { touched++; return INVALID(); }, remove: () => { touched++; return INVALID(); }, getKeys: () => { touched++; return INVALID(); } } },
  };
  await withChrome(fake, async () => {
    const calls = {
      load: () => S.load('ArchAsset'),
      save: () => S.save(S.emptyAccount('ArchAsset')),
      update: () => S.update('ArchAsset', (a) => a),
      loadSettings: () => S.loadSettings(),
      saveSettings: () => S.saveSettings({ lang: 'zh' }),
      loadLastHandle: () => S.loadLastHandle(),
      saveLastHandle: () => S.saveLastHandle('ArchAsset'),
      clearAll: () => S.clearAll(),
    };
    for (const [name, call] of Object.entries(calls)) {
      if (typeof S[name] !== 'function') continue;
      let p;
      assert.doesNotThrow(() => { p = call(); }, name);
      assert.equal(await staysPending(p), 'pending', name);
    }
    assert.equal(touched, 0, '没有调用存储');
  });
});

test('未断开或没有 chrome.runtime（测试替身）时照常读写', async () => {
  const mem = {};
  const local = { async get(k) { return { [k]: mem[k] }; }, async set(o) { Object.assign(mem, o); } };
  await withChrome({ runtime: { id: 'ext' }, storage: { local } }, async () => {
    await S.save(Object.assign(S.emptyAccount('ArchAsset'), { followers: 7 }));
    assert.equal((await S.load('ArchAsset')).followers, 7);
  });
  await withChrome({ storage: { local } }, async () => {
    assert.equal((await S.load('archasset')).followers, 7);
    await S.saveLastHandle('ArchAsset');
    assert.equal(await S.loadLastHandle(), 'ArchAsset');
  });
});

test('日志：断开后只记在内存，不碰存储、不抛错', async () => {
  let touched = 0;
  const fake = { runtime: {}, storage: { local: { get: () => { touched++; return INVALID(); }, set: () => { touched++; return INVALID(); }, remove: () => { touched++; return INVALID(); } } } };
  await withChrome(fake, async () => {
    await Log.clearLogs();
    assert.doesNotThrow(() => Log.record('info', 'orphan.test', { a: 1 }));
    await new Promise((r) => setTimeout(r, 350)); // 超过写入的 300 毫秒延迟
    const logs = await Log.loadLogs();
    assert.ok(logs.some((l) => l.event === 'orphan.test'));
    assert.equal(touched, 0);
  });
});
