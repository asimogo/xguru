'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const ST = require('../src/core/strategy.js');

const NOW = Date.UTC(2026, 11, 19, 8, 0, 0);

test('五个运营阶段 A–E，与任务书一致', () => {
  assert.deepEqual(ST.STAGES.map((s) => `${s.code}:${s.label}`), ['A:冷启动', 'B:精准增长', 'C:专业品牌建设', 'D:商业转化', 'E:稳定运营']);
  for (const s of ST.STAGES) assert.ok(s.focus.length >= 4, `${s.label} 缺少重点`);
  assert.equal(ST.stageById('nope').id, 'cold_start');
});

test('觀筑先生预设：账号、阶段、赛道、目标顺序与写作风格', () => {
  const res = ST.strategyFromPreset('archasset', null, NOW);
  assert.equal(res.ok, true, res.errors.join('；'));
  const s = res.value;
  assert.equal(s.accountHandle, 'ArchAsset');
  assert.equal(s.accountName, '觀筑先生');
  assert.equal(s.stage, 'cold_start');
  assert.equal(s.primaryLanguage, 'zh-Hant');
  assert.deepEqual(s.coreTracks.map((t) => t.name), ['建筑设计', '住宅产品', '房地产', '酒店运营', '公寓运营', '物业管理', '城市更新', '不动产资产运营', '资产保值增值', '选房方法', '建筑空间品质']);
  assert.deepEqual(s.extendedTracks.map((t) => t.name), ['城市经济', '土地财政', '人口与城市发展', '东南亚不动产', 'AI 赋能建筑及资产运营', '智能建筑', 'PropTech', '商业模式', '资产定价', '风水与居住环境']);
  assert.equal(s.targetAudience.length, 9);
  assert.equal(s.goals[0], '建立专业影响力');
  assert.equal(s.goals[4], '总曝光增长');
  assert.match(s.goalNote, /不得为了第五项目标/);
  assert.ok(s.writingStyle.includes('繁体中文为主要输出语言'));
  assert.ok(s.writingStyle.includes('不虚构经历、数据、论据或客户'));
  assert.deepEqual(s.evaluation.weights, { relevance: 30, audience: 25, originality: 20, propagation: 15, timing: 10 });
  assert.deepEqual(s.evaluation.thresholds, { high: 80, medium: 60, observe: 40 });
  assert.equal(s.excludedDomains.length, 0, '任务书未给出排除领域，预设不能自行编造');
  assert.ok(res.warnings.some((w) => w.includes('排除领域')), '未设置排除领域需要提示');
  assert.equal(s.version, 1);
  for (const t of s.coreTracks.concat(s.extendedTracks)) {
    for (const k of t.keywords) {
      const folded = k.replace(/\s+/g, '');
      assert.ok(!/[\u4e00-\u9fff]/.test(folded) || folded.length >= 2, `${t.name} 含单字中文关键词 ${k}`);
    }
  }
  assert.equal(ST.presetForHandle('@archasset').id, 'archasset');
  assert.equal(ST.presetForHandle('someone'), null);
});

test('validateStrategy：拒绝无效 Handle、空核心赛道、黑白名单重叠', () => {
  const base = ST.strategyFromPreset('archasset', null, NOW).value;
  assert.equal(ST.validateStrategy(Object.assign({}, base, { accountHandle: 'bad handle!' })).ok, false);
  assert.equal(ST.validateStrategy(Object.assign({}, base, { coreTracks: [] })).ok, false);
  const overlap = ST.validateStrategy(Object.assign({}, base, { blockedHandles: ['Foo'], trustedHandles: ['@foo'] }));
  assert.equal(overlap.ok, false);
  assert.ok(overlap.errors.some((e) => e.includes('foo')));
  assert.equal(ST.validateStrategy('not an object').ok, false);
  const unknownStage = ST.validateStrategy(Object.assign({}, base, { stage: 'rocket' }));
  assert.equal(unknownStage.value.stage, 'cold_start');
  assert.ok(unknownStage.warnings.length);
});

test('validateStrategy：权重与阈值范围、顺序自动修正', () => {
  const base = ST.strategyFromPreset('archasset', null, NOW).value;
  const res = ST.validateStrategy(Object.assign({}, base, {
    evaluation: { weights: { relevance: 500, audience: -3, originality: 'x' }, thresholds: { high: 50, medium: 70, observe: 90 }, minConfidence: 3, outputLanguage: 'fr' },
  }));
  const ev = res.value.evaluation;
  assert.equal(ev.weights.relevance, 100);
  assert.equal(ev.weights.audience, 0);
  assert.equal(ev.weights.originality, 20, '非法值回退默认');
  assert.ok(ev.thresholds.high > ev.thresholds.medium && ev.thresholds.medium > ev.thresholds.observe);
  assert.equal(ev.minConfidence, 1);
  assert.equal(ev.outputLanguage, 'zh-Hans');
  const zero = ST.validateStrategy(Object.assign({}, base, { evaluation: { weights: { relevance: 0, audience: 0, originality: 0, propagation: 0, timing: 0 } } }));
  assert.deepEqual(zero.value.evaluation.weights, ST.DEFAULT_WEIGHTS, '全为 0 时回退默认权重');
});

test('prepareForSave：内容变化才递增版本号；保留 id 与创建时间', () => {
  const v1 = ST.strategyFromPreset('archasset', null, NOW).value;
  const same = ST.prepareForSave(JSON.parse(JSON.stringify(v1)), v1, NOW + 1000);
  assert.equal(same.value.version, 1);
  const changed = ST.prepareForSave(Object.assign({}, v1, { stage: 'precise_growth' }), v1, NOW + 2000);
  assert.equal(changed.value.version, 2);
  assert.equal(changed.value.id, v1.id);
  assert.equal(changed.value.createdAt, v1.createdAt);
  assert.equal(changed.value.updatedAt, NOW + 2000);
  const bad = ST.prepareForSave(Object.assign({}, v1, { coreTracks: [] }), v1, NOW);
  assert.equal(bad.ok, false);
});

test('copyStrategy：复制到另一个账号，生成新 id、版本归 1', () => {
  const src = ST.prepareForSave(Object.assign({}, ST.strategyFromPreset('archasset', null, NOW).value, { stage: 'steady' }), ST.strategyFromPreset('archasset', null, NOW).value, NOW).value;
  const res = ST.copyStrategy(src, '@second_acct', NOW + 5);
  assert.equal(res.ok, true);
  assert.equal(res.value.accountHandle, 'second_acct');
  assert.notEqual(res.value.id, src.id);
  assert.equal(res.value.version, 1);
  assert.equal(res.value.stage, 'steady');
  assert.equal(src.accountHandle, 'ArchAsset', '源配置不受影响');
});

test('导入导出：往返一致，兼容单个对象与数组，拒绝非法 JSON', () => {
  const a = ST.strategyFromPreset('archasset', null, NOW).value;
  const b = ST.copyStrategy(a, 'other', NOW).value;
  const text = ST.exportStrategies([a, b], NOW);
  const parsed = JSON.parse(text);
  assert.equal(parsed.format, ST.EXPORT_FORMAT);
  const back = ST.importStrategies(text, NOW);
  assert.equal(back.ok, true, back.errors.join('；'));
  assert.deepEqual(back.items.map((s) => s.accountHandle), ['ArchAsset', 'other']);
  assert.deepEqual(back.items[0].coreTracks, a.coreTracks);
  assert.equal(ST.importStrategies(JSON.stringify(a), NOW).items.length, 1);
  assert.equal(ST.importStrategies(JSON.stringify([a]), NOW).items.length, 1);
  assert.equal(ST.importStrategies('{oops', NOW).ok, false);
  const partial = ST.importStrategies(JSON.stringify([a, { accountHandle: '' }]), NOW);
  assert.equal(partial.ok, false, '任一项无效时整体标记为有错误');
  assert.equal(partial.items.length, 1);
  assert.ok(!/api[-_]?key|authorization/i.test(text), '导出不含凭证字段');
});

test('summarizeForPrompt：包含阶段、赛道、受众与目标顺序', () => {
  const s = ST.strategyFromPreset('archasset', null, NOW).value;
  const text = ST.summarizeForPrompt(s);
  assert.match(text, /A\. 冷启动/);
  assert.match(text, /核心赛道：建筑设计、住宅产品/);
  assert.match(text, /1\. 建立专业影响力/);
  assert.match(text, /明确排除的领域：未设置/);
});

test('compileMatchers：同一战略对象复用缓存，不同对象或版本重新编译', () => {
  const s = ST.strategyFromPreset('archasset', null, NOW).value;
  const m1 = ST.compileMatchers(s);
  assert.equal(ST.compileMatchers(s), m1);
  const s2 = Object.assign({}, s, { excludedDomains: [{ name: '加密货币', keywords: ['币圈'] }] });
  const m2 = ST.compileMatchers(s2);
  assert.notEqual(m2, m1, '同 id 同版本但内容不同的对象不能复用旧缓存');
  assert.equal(m2.excluded.length, 1);
  s.version = 2;
  assert.notEqual(ST.compileMatchers(s), m1);
  assert.equal(m1.core.length, 11);
});
