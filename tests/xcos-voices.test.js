'use strict';
/* X Creator OS · 写作分身的排序、使用次数与输入匹配（src/core/xcos-voices.js），以及选择器里就地展开的风格卡 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const VX = require('../src/core/xcos-voices.js');
const B = require('../src/core/benchmarks.js');
const S = require('../src/core/store.js');
const UP = require('../src/core/xcos-upstream.js');
const V = require('../src/content/view.js');
const SAFE = require('../src/core/safety.js');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const NOW = Date.UTC(2026, 11, 22, 4, 0, 0);

/** list：[账号, 名字, 使用次数, 最近用过的时间] */
function lib(...list) {
  const a = S.emptyAccount('ArchAsset');
  for (const [handle, name, uses, at] of list.slice().reverse()) {
    B.addBenchmark(a, { handle, name }, NOW);
    const bm = B.findBenchmark(a, handle);
    if (uses) bm.voiceUses = uses;
    if (at) bm.lastUsedAsVoiceAt = at;
  }
  return a;
}
const handles = (list) => list.map((b) => b.handle);

function withXcos(fn) {
  const prev = globalThis.XP;
  globalThis.XP = Object.assign({}, prev, {
    xcosVoices: VX,
    safety: Object.assign({}, SAFE, { isLoaded: () => true, getConfig: () => ({ enabled: true }) }),
  });
  try { return fn(); } finally { globalThis.XP = prev; }
}

test('排序：选中的最前，其余按使用次数；次数相同沿用上游顺序；不改原列表', () => {
  const a = lib(['a1', 'A', 2, 0], ['b1', 'B', 9, 0], ['c1', 'C', 0, NOW - 1000], ['d1', 'D', 0, NOW - 10], ['e1', 'E', 2, 5]);
  const before = handles(a.benchmarks.list);
  assert.deepEqual(handles(VX.order(a.benchmarks.list, '')), ['b1', 'e1', 'a1', 'd1', 'c1']);
  assert.deepEqual(handles(VX.order(a.benchmarks.list, '@C1')), ['c1', 'b1', 'e1', 'a1', 'd1'], '选中的不分大小写、带不带 @');
  assert.deepEqual(handles(VX.order(a.benchmarks.list, 'nobody')), ['b1', 'e1', 'a1', 'd1', 'c1']);
  assert.deepEqual(handles(a.benchmarks.list), before);
  assert.deepEqual(VX.order(null, 'x'), []);
});

test('使用次数：每次加一；坏值按 0；不在库里的不记', () => {
  const a = lib(['a1', 'A']);
  assert.equal(VX.countUse(a, '@A1').voiceUses, 1);
  assert.equal(VX.countUse(a, 'a1').voiceUses, 2);
  assert.equal(VX.countUse(a, 'zz'), null);
  for (const bad of [-3, NaN, 'x', null, {}, Infinity]) assert.equal(VX.usesOf({ voiceUses: bad }), 0, String(bad));
  assert.equal(VX.usesOf({ voiceUses: 3.9 }), 3);
  assert.equal(VX.usesOf({ voiceUses: 1e12 }), VX.MAX_USES);
});

test('输入匹配：账号、名字、繁简、全角都能找到，越准的越靠前；没有的有效账号可以添加', () => {
  const a = lib(['laolei', '香港老雷', 1], ['lao_wang', '老王', 5], ['dotey', '宝玉'], ['xlaox', 'X'], ['Lao', '阿勞']);
  const s = (raw) => { const r = VX.suggest(a.benchmarks.list, raw); return [handles(r.rows), r.add]; };
  assert.deepEqual(s('lao'), [['Lao', 'lao_wang', 'laolei', 'xlaox'], ''], '完全相同 → 开头相同（按次数）→ 包含；已在库里不再提示添加');
  assert.deepEqual(s('LAOL'), [['laolei'], 'LAOL']);
  assert.deepEqual(s('＠ｄｏｔｅｙ'), [['dotey'], '']);
  assert.deepEqual(s('寶玉'), [['dotey'], '']);
  assert.deepEqual(s('老 雷'), [['laolei'], '']);
  assert.deepEqual(s('@brand_new'), [[], 'brand_new']);
  assert.deepEqual(s('https://x.com/laolei/status/1'), [['laolei'], ''], '主页链接只认那一个账号');
  assert.deepEqual(s('https://x.com/lao_new'), [[], 'lao_new']);
  assert.deepEqual(s('https://x.com/'), [[], '']);
  for (const empty of ['', '  ', '@', null, undefined]) assert.deepEqual(s(empty), [[], ''], String(empty));
  assert.deepEqual(s('没有这个人'), [[], '']);
  assert.equal(VX.suggest(lib(...'abcdefgh'.split('').map((c) => [`user_${c}`, c])).benchmarks.list, 'user').rows.length, VX.MAX_SUGGEST);
});

test('选用高亮的那一条；↑ / ↓ 到头后回到另一端', () => {
  const list = lib(['laolei', '香港老雷'], ['lao_wang', '老王', 5]).benchmarks.list;
  assert.equal(VX.pick(list, 'lao', 0), 'lao_wang');
  assert.equal(VX.pick(list, 'lao', 1), 'laolei');
  assert.equal(VX.pick(list, 'lao', 2), 'lao');
  assert.equal(VX.pick(list, 'lao', 99), 'lao');
  assert.equal(VX.pick(list, '老雷'), 'laolei', '只打名字也可以');
  assert.equal(VX.pick(list, '没有这个人', 0), '');
  assert.deepEqual([VX.move(3, 0, -1), VX.move(3, 2, 1), VX.move(3, 0, 1), VX.move(0, 5, 1)], [2, 0, 1, 0]);
});

test('全量备份带上使用次数；恢复时本机已有计数的不动，文件里的坏值不带', () => {
  const a = lib(['a1', 'A', 7], ['b1', 'B']);
  const out = UP.exportUpstream({ 'acct:archasset': a }).accounts.archasset;
  assert.deepEqual(out.creators.map((c) => [c.handle, c.voiceUses]), [['a1', 7], ['b1', undefined]]);
  const parsed = UP.parseUpstream(JSON.parse(JSON.stringify({ settings: null, accounts: { archasset: { account: 'ArchAsset', creators: [{ handle: 'a1', voiceUses: 7 }, { handle: 'b1', voiceUses: '<b>' }, { handle: 'c1', voiceUses: -2 }], blacklist: [] } } })));
  assert.deepEqual(parsed.accounts.archasset.creators.map((c) => c.voiceUses), [7, undefined, undefined]);
  const fresh = S.emptyAccount('ArchAsset');
  UP.mergeAccount(fresh, parsed.accounts.archasset, NOW);
  assert.equal(B.findBenchmark(fresh, 'a1').voiceUses, 7);
  const local = lib(['a1', 'A', 2]);
  UP.mergeAccount(local, parsed.accounts.archasset, NOW);
  assert.equal(B.findBenchmark(local, 'a1').voiceUses, 2);
});

test('选择器：排列、候选与就地展开的风格卡；X Creator OS 关闭时是上游的样子', () => {
  V.setLang('zh');
  const a = lib(['laolei', '香港老雷', 1], ['dotey', '宝玉', 9], ['bob', 'Bob']);
  B.saveBenchmarkStyleCard(a, 'dotey', '开场：先给结论', { now: NOW });
  const m = V.buildModel(a, Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh' }), NOW);
  const chips = (html) => [...html.matchAll(/class="cp-v-chip(?: on)?"[^>]*data-v="([^"]*)"/g)].map((x) => x[1]);
  const opts = { scope: 'copilot', selectedHandle: 'bob', quickOpen: true, quickDraft: 'do<b>', ui: {}, styleCardFor: 'bob' };
  const off = V.renderVoicePicker(m, opts);
  assert.ok(!/cp-qv-sug|cp-vm-card|data-vp-sel|combobox|aria-expanded/.test(off));
  assert.ok(off.includes('输入 @handle 设为分身并加入对标'));
  withXcos(() => {
    const on = V.renderVoicePicker(m, opts);
    assert.deepEqual(chips(on), ['', 'bob', 'dotey', 'laolei']);
    assert.match(on, /data-vp-sel="bob"/);
    assert.match(on, /class="cp-vm-card"><div class="bm-style-card empty">/);
    assert.match(on, /class="cp-vm-pill"[^>]*aria-expanded="true"/);
    assert.ok(!on.includes('do<b>'), '输入内容转义后才写进页面');
    const closed = V.renderVoicePicker(m, Object.assign({}, opts, { styleCardFor: 'dotey' }));
    assert.ok(!closed.includes('cp-vm-card') && /aria-expanded="false"/.test(closed), '换了分身就不再展开上一个的');
    // 编辑与报错只显示在对应的账号上
    const edit = { bmStyleEditing: true, bmStyleEditFor: 'dotey', bmStyleDraft: '草稿', bmStyleError: '出错了', bmStyleErrorFor: 'dotey' };
    assert.ok(!/bm-style-inp|出错了/.test(V.renderVoicePicker(m, Object.assign({}, opts, { ui: edit }))));
    assert.match(V.renderVoicePicker(m, Object.assign({}, opts, { selectedHandle: 'dotey', styleCardFor: 'dotey', ui: edit })), /bm-style-inp[^>]*>草稿</);
    const sug = V.voiceSuggestView(m, 'do', 1, 'rg', 'rg-quick-voice-submit');
    assert.equal(sug.count, 2);
    assert.equal(sug.active, 'xcos-qv-rg-1');
    assert.match(sug.html, /data-act="rg-quick-voice-submit" data-v="dotey">[\s\S]*宝玉[\s\S]*@dotey[\s\S]*风格卡[\s\S]*aria-selected="true"[^>]*data-v="do">[\s\S]*添加新账号/);
    assert.match(V.voiceSuggestView(m, '没有这个人', 0, 'rg', 'x').html, /没有匹配的/);
    assert.equal(V.voiceSuggestView(m, ' ', 0, 'rg', 'x').html, '');
  });
});

test('接线：生成才计次；组词时的回车不提交；脚本加载顺序与检查脚本', () => {
  const main = read('src', 'content', 'main.js');
  assert.equal((main.match(/markVoiceUsed\(a, bm\.handle\)/g) || []).length, 2, '写稿与巡检起草各一处');
  assert.match(main, /if \(VX && xcosWritingOn\(\)\) VX\.countUse\(a, bmHandle\);/);
  assert.match(main, /contains\('cp-quick-voice-inp'\) \|\| ev\.isComposing\) return false;/);
  const js = JSON.parse(read('manifest.json')).content_scripts.flatMap((c) => c.js || []);
  const at = (f) => js.indexOf(f);
  for (const dep of ['src/core/benchmarks.js', 'src/core/text-match.js']) assert.ok(at(dep) >= 0 && at(dep) < at('src/core/xcos-voices.js'), dep);
  assert.ok(at('src/core/xcos-voices.js') < at('src/content/view.js'));
  const html = read('src', 'options', 'options.html');
  assert.ok(html.indexOf('../core/xcos-voices.js') > 0 && html.indexOf('../core/xcos-voices.js') < html.indexOf('../core/xcos-upstream.js'));
  assert.match(read('package.json'), /node --check src\/core\/xcos-voices\.js/);
});
