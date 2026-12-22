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

test('断开后：图标地址用启动时记住的，面板照常画出图标；写明要刷新页面，点了才刷新', () => {
  const file = require.resolve('../src/content/view.js');
  const cached = require.cache[file];
  const prevXP = globalThis.XP;
  const C = require('../src/core/copilot.js');
  let gone = false;
  const at = Date.UTC(2026, 11, 22, 2, 0, 0);
  try {
    delete require.cache[file];
    global.chrome = { runtime: { get id() { return gone ? undefined : 'abc'; }, getURL: (p) => (gone ? INVALID() : `chrome-extension://abc/${p}`) } };
    let enabled = true;
    globalThis.XP = Object.assign({}, prevXP, { store: S, safety: { isLoaded: () => true, allows: () => false, getConfig: () => ({ enabled, ai: { enabled: true, mode: 'api' } }) } });
    const V = require('../src/content/view.js');
    const cp = { open: true, mode: 'post', source: { id: '1', authorHandle: 'foo', text: 'hi' }, templateId: 'contrarian' };
    const render = (extra, lang) => {
      V.setLang(lang || 'zh');
      const m = V.buildModel(S.emptyAccount('asimogo'), Object.assign({}, S.DEFAULT_SETTINGS, { lang: lang || 'zh' }), at);
      return V.renderCopilotParts(m, { copilot: Object.assign({}, cp, extra) }).headHtml;
    };
    const icons = (html) => (html.match(/<img class="cp-tpl-ic" src="chrome-extension:\/\/abc\/icons\/tpl-/g) || []).length;
    const before = render();
    assert.ok(icons(before) >= C.TEMPLATES.length);
    assert.ok(!/cp-stale/.test(before));
    gone = true;
    const after = render();
    assert.equal(icons(after), icons(before), '图标一个不少');
    assert.match(after, /class="cp-stale" role="status"><span>插件已更新，这个页面还是旧版本，不能生成和保存。刷新页面后恢复。<\/span><button type="button" class="cp-mute-act" data-act="xcos-page-reload">刷新页面</);
    assert.match(render({ drafts: ['稿'], text: '稿', generatedTemplateId: 'contrarian' }), /改过的内容请先复制，再刷新页面。/);
    assert.match(render({}, 'en'), /The extension was updated[^<]*Reload to continue\./);
    enabled = false;
    assert.ok(!/cp-stale/.test(render()), 'X Creator OS 关闭时不加提示');
    assert.equal(V.extUrl('icons/icon48.png'), 'chrome-extension://abc/icons/icon48.png');
  } finally {
    delete global.chrome;
    globalThis.XP = prevXP;
    require.cache[file] = cached;
    if (!cached) delete require.cache[file];
  }
  const fs = require('node:fs');
  const path = require('node:path');
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', 'content', f), 'utf8');
  assert.ok(!/chrome\.runtime\.getURL/.test(read('share.js')), '海报与心情图标也走 extUrl');
  assert.equal((read('main.js').match(/location\.reload\(\)/g) || []).length, 1, '只有用户点「刷新页面」才刷新');
  assert.match(read('main.js'), /act === 'xcos-page-reload'\) \{[\s\S]{0,120}location\.reload\(\);/);
});
