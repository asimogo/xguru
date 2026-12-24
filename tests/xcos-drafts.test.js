'use strict';
/* X Creator OS · 写稿草稿自动保存（src/core/xcos-drafts.js）：刷新、换页或关掉面板后可以接回 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const DR = require('../src/core/xcos-drafts.js');
const XS = require('../src/core/xcos-store.js');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const clone = (v) => JSON.parse(JSON.stringify(v));
const NOW = Date.UTC(2026, 11, 22, 8, 0, 0);
const DAY = 86400000;

function version(drafts, extra) {
  return Object.assign({ drafts, angles: drafts.map((_, i) => `方向${i + 1}`), reason: 'why', rec: { pick: 1, reason: '贴近原推', fits: ['a', 'b'] }, draftIdx: 1, text: drafts[1], generatedTemplateId: 'contrarian' }, extra || {});
}

function panel(extra) {
  return Object.assign({
    open: true, mode: 'post', loading: false, templateId: 'contrarian', generatedTemplateId: 'contrarian', voiceHandle: '', idea: '思路', topic: '', expertise: false, langPick: 'zh-Hant',
    source: { id: '2001', authorHandle: 'sorenrio', text: '原推', threadContext: [{ id: '1', text: '上文', el: {} }], el: { nodeType: 1 }, fn() {} },
    drafts: ['一', '二'], draftIdx: 1, draftCache: { k1: version(['一', '二']) },
  }, extra || {});
}

const entryOf = (extra, meta) => DR.buildEntry(panel(extra), 'k1', Object.assign({ id: 'abc123', handle: 'ArchAsset', now: NOW }, meta || {}));

function fakeArea(init) {
  const data = clone(init || {});
  return {
    data,
    async get(keys) {
      if (keys === null) return clone(data);
      return Object.fromEntries([].concat(keys).filter((k) => k in data).map((k) => [k, clone(data[k])]));
    },
    async set(o) { Object.assign(data, clone(o)); },
    async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
  };
}

test('存什么：正文、所选参数、参考推文的公开字段；页面元素与函数不进存储', () => {
  const e = entryOf();
  assert.equal(e.handle, 'archasset');
  assert.deepEqual([e.templateId, e.idea, e.expertise, e.langPick, e.current], ['contrarian', '思路', false, 'zh-Hant', 'k1']);
  assert.equal(e.versions.k1.text, '二');
  assert.deepEqual(e.source, { id: '2001', authorHandle: 'sorenrio', text: '原推', threadContext: [{ id: '1', text: '上文' }] });
  assert.deepEqual(clone(e), e, '可以原样存取');
  assert.deepEqual(DR.normalizeEntry(clone(e), NOW), e, '读出后再校验不变');
});

test('每条可以补上的一句跟着草稿存；以前存的没有，读出来也没有', () => {
  const rec = { pick: 1, reason: '贴近原推', fits: ['a', 'b'], adds: ['', '补一句'] };
  const e = entryOf({ draftCache: { k1: version(['一', '二'], { rec }) } });
  assert.deepEqual(e.versions.k1.rec, rec);
  assert.deepEqual(DR.normalizeEntry(clone(e), NOW), e);
  assert.ok(!('adds' in entryOf().versions.k1.rec));
  const odd = entryOf({ draftCache: { k1: version(['一', '二'], { rec: Object.assign({}, rec, { adds: [{}, 'x'.repeat(900), '多出来的'] }) }) } });
  assert.deepEqual(odd.versions.k1.rec.adds.map((a) => a.length), [0, 300]);
  assert.ok(!('afters' in odd.versions.k1.rec));
  assert.deepEqual(entryOf({ draftCache: { k1: version(['一', '二'], { rec: Object.assign({}, rec, { afters: ['', '接在这句后面', '多的'] }) }) } }).versions.k1.rec.afters, ['', '接在这句后面']);
});

test('什么时候存：有正文的写稿与回复才存；生成中、拆解、续写、空稿不存', () => {
  assert.equal(DR.isSavable(panel()), true);
  assert.equal(DR.isSavable(panel({ mode: 'reply' })), true);
  for (const x of [{ loading: true }, { mode: 'sequel' }, { mode: 'breakdown' }, { generatedTemplateId: '' }, { drafts: ['', ' '] }, { drafts: null }]) assert.equal(DR.isSavable(panel(x)), false, JSON.stringify(x));
  assert.equal(DR.isSavable(null), false);
  assert.equal(DR.buildEntry(panel(), 'missing', { id: 'abc123', handle: 'a', now: NOW }), null);
});

test('大小有上限：当前版本必留，其他版本从最近的开始；单稿截到 12000 字', () => {
  const cache = {};
  for (let i = 0; i < 10; i++) cache[`o${i}`] = version(['旧', `版${i}`]);
  cache.k1 = version(['长'.repeat(13000), '二']);
  const e = entryOf({ draftCache: cache });
  assert.deepEqual(Object.keys(e.versions), ['k1', 'o9', 'o8', 'o7', 'o6', 'o5']);
  assert.equal(e.versions.k1.drafts[0].length, 12000);
  const big = entryOf({ draftCache: { huge: version(['字'.repeat(61000), 'x']), k1: version(['一', '二']) } });
  assert.deepEqual(Object.keys(big.versions), ['k1'], '放不下的旧版本不带');
});

test('读出时校验：版本、编号、账号、过期、缺正文都不要；__proto__ 不进数据', () => {
  const ok = entryOf();
  for (const bad of [null, [], 'x', { v: 2 }, { id: '../x' }, { handle: 'bad-name!' }, { updatedAt: 0 }, { updatedAt: NOW - DR.TTL_MS - 1 }, { current: 'nope' }, { current: 'toString' }, { versions: { k1: { drafts: ['  '] } } }]) {
    const raw = bad && typeof bad === 'object' && !Array.isArray(bad) ? Object.assign(clone(ok), bad) : bad;
    assert.equal(DR.normalizeEntry(raw, NOW), null, JSON.stringify(bad));
  }
  const evil = JSON.parse(JSON.stringify(ok).replace('"source":{', '"source":{"__proto__":{"polluted":1},').replace('"versions":{', '"versions":{"__proto__":{"drafts":["x"]},'));
  const e = DR.normalizeEntry(evil, NOW);
  assert.equal(e.source.polluted, undefined);
  assert.deepEqual(Object.keys(e.versions), ['k1']);
  assert.equal(DR.normalizeEntry(Object.assign(clone(ok), { mode: 'x', draftIdx: 9, expertise: 'yes' }), NOW).mode, 'post');
});

test('签名：只看内容，不看时间与离开标记', () => {
  const e = entryOf();
  assert.equal(DR.signature(e), DR.signature(Object.assign({}, e, { updatedAt: 1, leftAt: 2, page: '/x' })));
  assert.notEqual(DR.signature(e), DR.signature(entryOf({ idea: '别的' })));
  assert.equal(DR.signature(DR.normalizeEntry(clone(e), NOW)), DR.signature(e), '存取一次签名不变，接回后不会重写');
});

test('同一条推文接回最近一份；已填入 X、自由写作、拆解来的不自动接回', () => {
  const at = (id, updatedAt, extra) => Object.assign(entryOf(null, { id }), { updatedAt }, extra || {});
  const list = [at('old001', NOW - 5), at('new001', NOW - 1), at('fill01', NOW, { filledAt: NOW })];
  assert.equal(DR.findForSource(list, '2001', 'post').id, 'new001');
  assert.equal(DR.findForSource(list, '2001', 'reply'), null);
  assert.equal(DR.findForSource(list, '9', 'post'), null);
  assert.equal(DR.findForSource(list, '', 'post'), null);
  assert.equal(DR.findForSource([at('free01', NOW, { freeWrite: true }), at('brk001', NOW, { fromBreakdown: true })], '2001', 'post'), null);
});

test('怎么发跟着草稿存：接回后还是回复、引用或新帖；回复的那份从「帮我评价」接回，不会当成写稿', () => {
  for (const sendAs of ['reply', 'quote', 'post']) assert.equal(DR.normalizeEntry(clone(entryOf({ sendAs })), NOW).sendAs, sendAs);
  for (const cp of [{}, { sendAs: '' }, { sendAs: 'dm' }, { sendAs: 'quote', mode: 'reply' }]) assert.ok(!('sendAs' in entryOf(cp)), JSON.stringify(cp));
  const reply = Object.assign(entryOf({ sendAs: 'reply' }), { updatedAt: NOW });
  assert.equal(DR.findForSource([reply], '2001', 'post'), null);
  assert.equal(DR.findForSource([reply], '2001', 'reply'), reply);
  assert.deepEqual(['reply', 'quote'].map((sendAs) => DR.describe(entryOf({ sendAs })).mode), ['reply', 'post']);
});

test('刷新后自动接回：离开时开着、同一页、2 分钟内、没填入 X', () => {
  const e = (extra) => Object.assign(entryOf(), { leftAt: NOW - 3000, page: '/home' }, extra || {});
  assert.ok(DR.findReopen([e()], '/home', NOW));
  assert.equal(DR.findReopen([e()], '/explore', NOW), null);
  assert.equal(DR.findReopen([e({ leftAt: 0 })], '/home', NOW), null);
  assert.equal(DR.findReopen([e({ leftAt: NOW - DR.REOPEN_MS - 1 })], '/home', NOW), null);
  assert.equal(DR.findReopen([e({ leftAt: NOW + 5000 })], '/home', NOW), null);
  assert.equal(DR.findReopen([e({ filledAt: NOW })], '/home', NOW), null);
});

test('份数与总量上限：先删最早的，最新一份总是保留', () => {
  const list = Array.from({ length: 23 }, (_, i) => Object.assign(entryOf(), { id: `id${String(i).padStart(4, '0')}`, updatedAt: NOW + i }));
  assert.deepEqual(DR.overflow(list).map((e) => e.id).sort(), ['id0000', 'id0001', 'id0002']);
  const huge = Object.assign(entryOf(), { id: 'huge01', updatedAt: NOW + 99, idea: 'x'.repeat(DR.MAX_TOTAL_CHARS) });
  assert.ok(!DR.overflow([huge, list[0]]).some((e) => e.id === 'huge01'));
});

test('存储：一份一个键，账号隔离；读出时清掉过期与损坏的，不碰别的键', async () => {
  const other = entryOf(null, { id: 'other1', handle: 'asimogo' });
  const area = fakeArea({
    settings: { lang: 'zh' }, 'xcos:data:archasset': { a: 1 },
    'xcos:draft:asimogo:other1': other,
    'xcos:draft:archasset:dead01': Object.assign(entryOf(null, { id: 'dead01' }), { updatedAt: NOW - 8 * DAY }),
    'xcos:draft:archasset:wrong1': entryOf(null, { id: 'abc999' }),
    'xcos:draft:archasset:junk01': 'x',
  });
  const store = DR.createStore(area);
  assert.equal(await store.save(entryOf()), true);
  assert.equal(await store.save(entryOf(null, { id: 'def456', now: NOW + 1 })), true);
  assert.deepEqual((await store.list('@ArchAsset', NOW + 2)).map((e) => e.id), ['def456', 'abc123']);
  assert.deepEqual(Object.keys(area.data).sort(), ['settings', 'xcos:data:archasset', 'xcos:draft:archasset:abc123', 'xcos:draft:archasset:def456', 'xcos:draft:asimogo:other1']);
  await store.remove('ArchAsset', 'abc123');
  assert.equal(area.data['xcos:draft:archasset:abc123'], undefined);
  assert.deepEqual(await store.remove('ArchAsset', ['../x', '']), []);
  assert.equal(await store.save(Object.assign(entryOf(), { handle: 'bad name' })), false);
});

test('清除数据时一并删除草稿；前缀与清除模块一致', async () => {
  assert.equal(XS.DRAFT_PREFIX, DR.PREFIX);
  const area = fakeArea({ 'xcos:draft:archasset:abc123': entryOf(), 'xcos:config': {}, settings: {} });
  assert.deepEqual(await XS.createStore(area).clear({ scope: 'data' }), ['xcos:draft:archasset:abc123']);
});

test('列表显示：正文首行、作者、是否已填入；编号可用且不重复', () => {
  const e = entryOf({ draftCache: { k1: version(['一', '\n\n  第一行标题  \n第二行']) } });
  assert.deepEqual(DR.describe(e), { id: 'abc123', mode: 'post', title: '第一行标题', author: 'sorenrio', topic: '', updatedAt: NOW, filled: false });
  assert.match(DR.newId(NOW, 0), /^[a-z0-9]{6,32}$/);
  assert.match(DR.newId(NOW, 0.999999999), /^[a-z0-9]{6,32}$/);
  assert.notEqual(DR.newId(NOW, 0.1), DR.newId(NOW, 0.2));
});

test('接线：发布后不写回、离开页面时保存、刚改完先写完再接回；只在 X Creator OS 开启时工作', () => {
  const main = read('src', 'content', 'main.js');
  const save = main.slice(main.indexOf('function saveDraftNow('), main.indexOf('function draftStoreRun('));
  assert.match(save, /if \(!owner \|\| cp\.draftClosed \|\| !draftsOn\(\)\) return;/);
  assert.match(main, /return Boolean\(draftStore && xcosWritingOn\(\)\);/);
  assert.match(main, /if \(r\.published\) \{\s*ui\.copilot\.draftClosed = true;\s*forgetSavedDraft\(ui\.copilot\.savedId\);/);
  assert.match(main, /cp\.draftClosed = false;\s*saveDraftNow\(cp\);/, '重新生成后又会保存');
  assert.match(main, /ui\.copilot\.draftClosed = false;\s*scheduleDraftSave\(\);/, '继续修改后又会保存');
  assert.match(main, /addEventListener\('pagehide'[\s\S]{0,200}saveDraftNow\(ui\.copilot, true\)/);
  assert.match(main, /if \(draftSavePending\) saveDraftNow\(draftSavePending\);[^\n]*\n\s*if \(!o\.restoring && !o\.startFresh/);
  const restore = main.slice(main.indexOf('function restoreSavedDraft('), main.indexOf('function onDraftStorageChange('));
  assert.ok(!/generateCopilot|fetch|sendMessage/.test(restore.replace(/noContextFetch/g, '')), '接回不调用模型、不发请求');
  const view = read('src', 'content', 'view.js');
  assert.match(view, /xcosUiOn\(\) \? renderSavedDrafts\(/);
  assert.match(view, /data-v="\$\{esc\(d\.id\)\}"/);
  assert.match(view, /<span class="cp-dr-t">\$\{esc\(d\.title\)\}<\/span><span class="cp-dr-m">\$\{esc\(meta\)\}<\/span>/);
  const js = JSON.parse(read('manifest.json')).content_scripts.flatMap((c) => c.js || []);
  assert.ok(js.indexOf('src/core/xcos-drafts.js') >= 0 && js.indexOf('src/core/xcos-drafts.js') < js.indexOf('src/content/main.js'));
  assert.match(read('package.json'), /node --check src\/core\/xcos-drafts\.js/);
});
