'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const DL = require('../src/core/decision-log.js');
const XS = require('../src/core/xcos-store.js');
const ST = require('../src/core/strategy.js');

const NOW = Date.UTC(2026, 11, 19, 8, 0, 0);

function fakeArea(initial) {
  const data = Object.assign({}, initial || {});
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  return {
    data,
    async get(keys) {
      if (keys === null || keys === undefined) return clone(data);
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) if (k in data) out[k] = clone(data[k]);
      return out;
    },
    async set(obj) { for (const k of Object.keys(obj)) data[k] = clone(obj[k]); },
    async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
  };
}

const EVAL = {
  source: 'ai',
  cacheKey: 'archasset|stg@1|111|aaaa|xcos.eval.v1',
  tweetId: '111',
  tweetUrl: 'https://x.com/a/status/111',
  authorHandle: 'a',
  accountId: 'ArchAsset',
  strategyId: 'stg',
  strategyVersion: 1,
  overallScore: 86,
  tier: 'high',
  recommendedAction: 'PRIORITY_REPLY',
  reasons: ['r1', 'r2', 'r3', 'r4'],
  localScreen: { level: 'core' },
  evaluatedAt: NOW,
};

test('决策记录：实际选择会标记已处理，并计算是否采用推荐', () => {
  const d = DL.emptyData('ArchAsset');
  const r = DL.addDecision(d, { kind: 'choice', choice: 'reply', tweetId: '111', evaluation: EVAL }, NOW);
  assert.equal(r.ok, true);
  assert.equal(r.record.choice, 'REPLY');
  assert.equal(r.record.adopted, false);
  assert.equal(r.record.overallScore, 86);
  assert.equal(r.record.reasons.length, 3);
  assert.deepEqual(DL.isHandled(d, '111'), { choice: 'REPLY', at: NOW });
  const r2 = DL.addDecision(d, { kind: 'choice', choice: 'PRIORITY_REPLY', tweetId: '111', evaluation: EVAL }, NOW + 1);
  assert.equal(r2.record.adopted, true);
  const noEval = DL.addDecision(d, { kind: 'choice', choice: 'SKIP', tweetId: '222' }, NOW);
  assert.equal(noEval.record.adopted, null, '没有 AI 推荐时不计算采用率');
  DL.clearHandled(d, '111');
  assert.equal(DL.isHandled(d, '111'), null);
  assert.equal(DL.decisionsForTweet(d, '111').length, 2, '撤销标记不删除历史');
});

test('决策记录：拒绝非法行动、非法推文 ID；误判反馈需要原因', () => {
  const d = DL.emptyData('x');
  assert.equal(DL.addDecision(d, { kind: 'choice', choice: 'AUTO_POST', tweetId: '1' }, NOW).ok, false);
  assert.equal(DL.addDecision(d, { kind: 'choice', choice: 'SKIP', tweetId: 'abc' }, NOW).ok, false);
  assert.equal(DL.addDecision(d, { kind: 'feedback', verdict: 'maybe', tweetId: '1' }, NOW).ok, false);
  assert.equal(DL.addDecision(d, { kind: 'feedback', verdict: 'misjudged', tweetId: '1' }, NOW).ok, false);
  const mis = DL.addDecision(d, { kind: 'feedback', verdict: 'misjudged', tags: ['track_irrelevant', 'bogus', 'accurate'], tweetId: '1', evaluation: EVAL }, NOW);
  assert.equal(mis.ok, true);
  assert.deepEqual(mis.record.tags, ['track_irrelevant']);
  const acc = DL.addDecision(d, { kind: 'feedback', verdict: 'accurate', tweetId: '1', evaluation: EVAL }, NOW);
  assert.deepEqual(acc.record.tags, ['accurate']);
  assert.equal(DL.isHandled(d, '1'), null, '反馈不算已处理');
  assert.deepEqual(DL.FEEDBACK_TAGS.map((t) => t.label), ['判断准确', '赛道不相关', '流量判断不合理', '回复角度缺乏价值', '存在事实错误', '内容值得深挖', '其他']);
});

test('容量上限：评估 600 条、决策 3000 条，超出淘汰最旧', () => {
  const d = DL.emptyData('x');
  for (let i = 0; i < DL.MAX_EVALUATIONS + 25; i++) {
    DL.putEvaluation(d, { cacheKey: `k${i}`, tweetId: String(i), evaluatedAt: NOW + i });
  }
  assert.equal(Object.keys(d.evaluations).length, DL.MAX_EVALUATIONS);
  assert.equal(DL.getEvaluation(d, 'k0'), null);
  assert.ok(DL.getEvaluation(d, `k${DL.MAX_EVALUATIONS + 24}`));
  assert.equal(DL.latestEvaluationForTweet(d, '0'), null);
  for (let i = 0; i < DL.MAX_DECISIONS + 10; i++) DL.addDecision(d, { kind: 'choice', choice: 'SKIP', tweetId: String(1000 + i) }, NOW + i);
  assert.equal(d.decisions.length, DL.MAX_DECISIONS);
  assert.ok(Object.keys(d.handled).length <= DL.MAX_DECISIONS);
});

test('汇总：采用率与反馈准确率只基于有记录的样本', () => {
  const d = DL.emptyData('x');
  assert.equal(DL.summarize(d).adoptionRate, null);
  DL.addDecision(d, { kind: 'choice', choice: 'PRIORITY_REPLY', tweetId: '1', evaluation: EVAL }, NOW);
  DL.addDecision(d, { kind: 'choice', choice: 'SKIP', tweetId: '2', evaluation: EVAL }, NOW);
  DL.addDecision(d, { kind: 'feedback', verdict: 'accurate', tweetId: '1', evaluation: EVAL }, NOW);
  DL.addDecision(d, { kind: 'feedback', verdict: 'misjudged', tags: ['weak_angles'], tweetId: '2', evaluation: EVAL }, NOW);
  const s = DL.summarize(d);
  assert.equal(s.adoptionRate, 0.5);
  assert.equal(s.feedbackAccuracy, 0.5);
  assert.equal(s.tagCounts.weak_angles, 1);
  assert.equal(s.choiceCounts.SKIP, 1);
});

test('导出：JSON 去掉凭证字段；CSV 防公式注入并正确转义', () => {
  const d = DL.emptyData('x');
  DL.putEvaluation(d, Object.assign({}, EVAL, { apiKey: 'sk-should-not-leak', nested: { authorization: 'Bearer zzz', keep: 1 } }));
  DL.addDecision(d, { kind: 'choice', choice: 'REPLY', tweetId: '111', evaluation: EVAL, note: '=HYPERLINK("http://evil")' }, NOW);
  const out = DL.exportData(d, { accountHandle: 'x', token: 't' }, NOW);
  const text = JSON.stringify(out);
  assert.ok(!text.includes('sk-should-not-leak'));
  assert.ok(!text.includes('Bearer zzz'));
  assert.ok(text.includes('"keep":1'));
  assert.equal(out.format, DL.EXPORT_FORMAT);
  assert.equal(out.decisions.length, 1);
  const csv = DL.decisionsToCsv(d.decisions);
  assert.ok(csv.startsWith('\ufeff记录时间,'));
  assert.ok(csv.includes(`"'=HYPERLINK(""http://evil"")"`), csv);
  assert.ok(csv.includes('优先回复') === false, '推荐行动以枚举值导出');
  assert.ok(csv.includes('PRIORITY_REPLY'));
});

test('存储：不同账号的战略与数据互相隔离；保存时版本号递增', async () => {
  const area = fakeArea();
  const store = XS.createStore(area);
  const a = ST.strategyFromPreset('archasset', null, NOW).value;
  const b = ST.copyStrategy(a, 'second_acct', NOW).value;
  assert.equal((await store.saveStrategy(a)).ok, true);
  assert.equal((await store.saveStrategy(b)).ok, true);
  const changed = await store.saveStrategy(Object.assign({}, a, { stage: 'brand_building' }));
  assert.equal(changed.value.version, 2);
  assert.equal((await store.loadStrategy('second_acct')).version, 1);
  assert.equal((await store.loadStrategy('@archasset')).stage, 'brand_building');
  assert.deepEqual((await store.listStrategies()).map((s) => s.accountHandle), ['ArchAsset', 'second_acct']);

  await Promise.all([
    store.updateData('ArchAsset', (d) => { DL.addDecision(d, { kind: 'choice', choice: 'SKIP', tweetId: '1' }, NOW); }),
    store.updateData('ArchAsset', (d) => { DL.addDecision(d, { kind: 'choice', choice: 'REPLY', tweetId: '2' }, NOW); }),
    store.updateData('second_acct', (d) => { DL.addDecision(d, { kind: 'choice', choice: 'QUOTE', tweetId: '3' }, NOW); }),
  ]);
  const da = await store.loadData('archasset');
  const db = await store.loadData('second_acct');
  assert.equal(da.decisions.length, 2, '同一账号并发更新不能互相覆盖');
  assert.equal(db.decisions.length, 1);
  assert.equal(DL.isHandled(db, '1'), null, '账号 B 看不到账号 A 的处理记录');
  assert.equal((await store.saveStrategy(Object.assign({}, a, { accountHandle: '' }))).ok, false);
});

test('存储：备份不含 API Key；清除默认保留 Key 与配置', async () => {
  const area = fakeArea({
    'xcos:aiKey': 'sk-secret',
    'xcos:config': { enabled: true, ai: { baseUrl: 'https://api.example.com/v1' } },
    'xcos:usage': { day: '2026-12-19', calls: 3 },
    'acct:archasset': { upstream: true },
  });
  const store = XS.createStore(area);
  await store.saveStrategy(ST.strategyFromPreset('archasset', null, NOW).value);
  await store.updateData('ArchAsset', (d) => { DL.addDecision(d, { kind: 'choice', choice: 'SKIP', tweetId: '9' }, NOW); });
  const backup = await store.exportBackup(NOW);
  const text = JSON.stringify(backup);
  assert.ok(!text.includes('sk-secret'));
  assert.ok(!text.includes('acct:archasset'), '备份不包含上游 XGuru 数据');
  assert.equal(backup.strategies.length, 1);
  assert.ok(backup.data.archasset);

  const removed = await store.clear({ scope: 'data' });
  assert.deepEqual(removed, ['xcos:data:archasset']);
  assert.ok(area.data['xcos:strategy:archasset']);
  await store.clear({ scope: 'all' });
  assert.equal(area.data['xcos:strategy:archasset'], undefined);
  assert.equal(area.data['xcos:usage'], undefined);
  assert.equal(area.data['xcos:aiKey'], 'sk-secret');
  assert.ok(area.data['xcos:config']);
  assert.ok(area.data['acct:archasset'], '不清除上游数据');
  await store.clear({ scope: 'all', includeKey: true });
  assert.equal(area.data['xcos:aiKey'], undefined);
});

test('账号名保留原始大小写：存储键与 data.handle 用小写，displayHandle 保留 X 上的写法', () => {
  const d = DL.emptyData('@ArchAsset');
  assert.equal(d.handle, 'archasset');
  assert.equal(d.displayHandle, 'ArchAsset');
  // 只给出小写键时，沿用已保存的大小写
  assert.equal(DL.normalizeData({ displayHandle: 'ArchAsset', decisions: [] }, 'archasset').displayHandle, 'ArchAsset');
  // 调用方给出带大写的 Handle（来自 X 页面）时以它为准
  assert.equal(DL.normalizeData({ displayHandle: 'ArchAsset' }, 'ARCHasset').displayHandle, 'ARCHasset');
  // 已保存的值与账号不符时忽略
  assert.equal(DL.normalizeData({ displayHandle: 'SomeoneElse' }, 'archasset').displayHandle, 'archasset');
  // 本来就是全小写的 Handle 保持小写
  assert.equal(DL.normalizeData({ displayHandle: 'lower_case' }, 'lower_case').displayHandle, 'lower_case');
  // 旧数据没有 displayHandle：从决策或评估记录的 accountId 找回
  assert.equal(DL.normalizeData({ decisions: [{ accountId: 'ArchAsset', kind: 'choice' }] }, 'archasset').displayHandle, 'ArchAsset');
  assert.equal(DL.normalizeData({ evaluations: { k: { accountId: 'ArchAsset' } } }, 'archasset').displayHandle, 'ArchAsset');
  assert.equal(DL.normalizeData({ decisions: [{ accountId: 'Other' }] }, 'archasset').displayHandle, 'archasset');
  // 导出使用原始大小写
  assert.equal(DL.exportData(DL.emptyData('ArchAsset'), null, NOW).account, 'ArchAsset');
});

test('存储：按原始大小写写入后，用小写键读取与列出账号仍得到原始大小写', async () => {
  const area = fakeArea();
  const store = XS.createStore(area);
  await store.updateData('ArchAsset', (d) => d);
  assert.deepEqual(Object.keys(area.data), ['xcos:data:archasset'], '存储键仍是小写');
  assert.equal(area.data['xcos:data:archasset'].displayHandle, 'ArchAsset');
  assert.equal((await store.loadData('archasset')).displayHandle, 'ArchAsset');
  // 设置页以小写键更新时不会把大小写改丢
  await store.updateData('archasset', (d) => d);
  assert.equal(area.data['xcos:data:archasset'].displayHandle, 'ArchAsset');
  assert.deepEqual(await store.listDataAccounts(), [{ key: 'archasset', displayHandle: 'ArchAsset' }]);
  // 旧数据（无 displayHandle、也没有记录）只能显示小写键
  area.data['xcos:data:old_acct'] = { schemaVersion: 'xcos.data.v1', handle: 'old_acct', decisions: [] };
  const list = await store.listDataAccounts();
  assert.deepEqual(list.find((a) => a.key === 'old_acct'), { key: 'old_acct', displayHandle: 'old_acct' });
});

test('决策记录：记录评估通道（API / 手动转交），CSV 中可区分', () => {
  const d = DL.emptyData('ArchAsset');
  const r1 = DL.addDecision(d, { kind: 'choice', tweetId: '111', choice: 'REPLY', evaluation: Object.assign({}, EVAL, { channel: 'manual' }) }, NOW);
  const r2 = DL.addDecision(d, { kind: 'choice', tweetId: '112', choice: 'SKIP', evaluation: EVAL }, NOW + 1);
  const r3 = DL.addDecision(d, { kind: 'choice', tweetId: '113', choice: 'SKIP', evalSource: 'local' }, NOW + 2);
  assert.equal(r1.record.evalChannel, 'manual');
  assert.equal(r2.record.evalChannel, 'api', '旧评估没有 channel 字段时按 API 处理');
  assert.equal(r3.record.evalChannel, null, '没有 AI 评估时为空');
  const csv = DL.decisionsToCsv(d.decisions);
  assert.ok(csv.split('\r\n')[0].includes('评估通道'));
  assert.ok(csv.includes('手动转交') && csv.includes(',API,'));
  const r4 = DL.addDecision(d, { kind: 'choice', tweetId: '114', choice: 'REPLY', evaluation: Object.assign({}, EVAL, { channel: 'chatgpt' }) }, NOW + 3);
  assert.equal(r4.record.evalChannel, 'chatgpt');
  assert.ok(DL.decisionsToCsv(d.decisions).includes('ChatGPT 账号'));
});
