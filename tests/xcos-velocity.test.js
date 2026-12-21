'use strict';

/* 观测区间流速（参照上游商店版 0.1.35 的 viewSamples 思路）：同一条推文在本页先后读到的公开浏览数 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const V = require('../src/core/xcos-velocity.js');
const XV = require('../src/content/xcos-view.js');

const ROOT = path.join(__dirname, '..');
const MIN = 60000;
const T0 = Date.UTC(2026, 11, 21, 4, 0, 0);

function run(readings) {
  let list;
  for (const [t, v] of readings) list = V.addSample(list, v, t);
  return list || [];
}

test('读数：1 分钟内的多次读数只留最新一次；浏览数变小的读数不记；最多 8 次；不修改原数组', () => {
  let list = run([[T0, 1000], [T0 + 20000, 1010], [T0 + 50000, 1030]]);
  assert.deepEqual(list, [{ t: T0 + 50000, v: 1030 }]);
  list = V.addSample(list, 1200, T0 + 10 * MIN);
  assert.equal(list.length, 2);
  const frozen = list.slice();
  const same = V.addSample(list, 900, T0 + 12 * MIN);
  assert.equal(same, list, '比已有最大值小的读数不记');
  assert.deepEqual(list, frozen);
  assert.equal(V.addSample(list, null, T0 + 13 * MIN), list, '浏览数未知不记');
  assert.equal(V.addSample(list, 1300, 0), list, '没有读数时间不记');
  let long = [];
  for (let i = 0; i < 12; i++) long = V.addSample(long, 1000 + i * 10, T0 + i * 2 * MIN);
  assert.equal(long.length, V.MAX_SAMPLES);
  assert.equal(long[long.length - 1].v, 1110);
  // 时间不比最后一次新的读数（迟到的响应）不记，已有的较新读数保留
  const newer = [{ t: T0 + 10 * MIN, v: 2000 }];
  assert.equal(V.addSample(newer, 2000, T0 + 5 * MIN), newer);
  assert.equal(V.addSample(newer, 2100, T0 + 10 * MIN), newer);
});

test('区间流速：最新读数与之前至少相隔 5 分钟的最近一次读数', () => {
  assert.deepEqual(V.intervalVelocity([], {}), { perHour: null, count: 0, reason: 'no_reading' });
  assert.equal(V.intervalVelocity(run([[T0, 1000]])).reason, 'one_reading');
  const close = V.intervalVelocity(run([[T0, 1000], [T0 + 3 * MIN, 1300]]));
  assert.equal(close.perHour, null);
  assert.equal(close.reason, 'too_close');

  // 0 → 1000，10 分钟后 3000，12 分钟后 3200：取 12 分钟的读数与 ≥5 分钟前最近的一次（第 0 分钟）
  const iv = V.intervalVelocity(run([[T0, 1000], [T0 + 10 * MIN, 3000], [T0 + 12 * MIN, 3200]]), { createdAt: T0 - 60 * MIN });
  assert.equal(iv.from, T0);
  assert.equal(iv.to, T0 + 12 * MIN);
  assert.equal(iv.delta, 2200);
  assert.equal(iv.minutes, 12);
  assert.equal(Math.round(iv.perHour), 11000);
  // 平均流速：3200 浏览 / 72 分钟 ≈ 2667/h；区间 11000/h 高于平均
  assert.equal(Math.round(iv.avgPerHour), 2667);
  assert.equal(iv.compare, 'above');

  const slow = V.intervalVelocity(run([[T0, 50000], [T0 + 30 * MIN, 50100]]), { createdAt: T0 - 10 * 3600000 });
  assert.equal(slow.compare, 'below');
  assert.equal(V.intervalVelocity(run([[T0, 100], [T0 + 30 * MIN, 150]])).compare, null, '没有发布时间时不比较');
});

test('面板文字：有结果时写每小时增量、时间段与对比；没有时写原因；没有结果对象时不显示', () => {
  const iv = V.intervalVelocity(run([[T0, 1000], [T0 + 12 * MIN, 3200]]), { createdAt: T0 - 60 * MIN });
  const text = XV.intervalText(iv);
  assert.match(text, /^每小时 \+1\.1 万（\d\d:\d\d → \d\d:\d\d，12 分钟 \+2200） · 高于平均流速$/);
  assert.equal(XV.intervalText({ perHour: null, reason: 'one_reading', count: 1 }), '需要两次相隔 5 分钟以上的接口读数（本页只读到 1 次）');
  assert.equal(XV.intervalText({ perHour: null, reason: 'too_close', count: 2 }), '需要两次相隔 5 分钟以上的接口读数（读数相隔不到 5 分钟）');
  assert.equal(XV.intervalText(null), '');

  const base = {
    configured: true,
    strategy: { accountHandle: 'ArchAsset', stageLabel: 'A. 冷启动', version: 1 },
    facts: { id: '1', authorHandle: 'a', contentKind: 'post', views: 3200, createdAt: T0 - 60 * MIN, source: 'graphql' },
    screen: { level: 'core', matchedTracks: [], flags: [] },
    ai: { ready: false, reason: 'AI 辅助功能已关闭' },
  };
  const html = XV.renderPanel(Object.assign({}, base, { interval: iv }));
  assert.ok(html.includes('<th>观测区间流速</th>'));
  assert.ok(html.includes('读数时间是本机收到接口数据的时间'));
  const none = XV.renderPanel(base);
  assert.ok(!none.includes('观测区间流速'), '没有区间结果对象时与原来相同');
});

test('接线：只记接口读数（不记页面显示的四舍五入值），只在内存；脚本顺序在 creator-os 之前', () => {
  const co = fs.readFileSync(path.join(ROOT, 'src/content/creator-os.js'), 'utf8');
  assert.ok(co.includes('const viewSamples = new Map();'));
  assert.match(co, /function ingestJson\(json\) \{[\s\S]*?rememberViewSample\(f\);/);
  assert.ok(!/domFacts[\s\S]{0,400}rememberViewSample/.test(co), 'DOM 兜底的数字不记为读数');
  assert.ok(!/viewSamples[\s\S]{0,80}chrome\.storage/.test(co), '读数不写入存储');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const js = manifest.content_scripts.find((c) => c.js.includes('src/content/creator-os.js')).js;
  assert.ok(js.indexOf('src/core/xcos-velocity.js') >= 0 && js.indexOf('src/core/xcos-velocity.js') < js.indexOf('src/content/creator-os.js'));
});
