'use strict';

/* 震惊体写法（参照上游商店版 0.1.35）：原创模式的第 5 个写法卡片 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const C = require('../src/core/copilot.js');

const ROOT = path.join(__dirname, '..');
const dna = { samples: [], avgLen: 120 };
const src = { authorHandle: 'someone', views: 52000, velocity: 9000, text: '某开源模型在一张消费级显卡上跑出了比去年旗舰更高的分数' };

test('震惊体只出现在原创模式，回复模式仍是原来的 4 个', () => {
  const post = C.getTemplatesForMode('post').map((t) => t.id);
  assert.deepEqual(post, ['contrarian', 'checklist', 'quote', 'story', 'surprise']);
  assert.equal(C.getTemplatesForMode('reply').length, 4);
  assert.ok(!C.getTemplatesForMode('reply').some((t) => t.id === 'surprise'));
  // 回复模式传 surprise 时回落到回复的第一个模板，不会把震惊体规则带进回复
  assert.equal(C.getTemplate('surprise', 'reply').id, 'witty');
});

test('震惊体的图标存在且可被 x.com 页面加载', () => {
  const tpl = C.getTemplate('surprise', 'post');
  assert.equal(tpl.iconPath, 'icons/tpl-surprise.png');
  assert.ok(fs.existsSync(path.join(ROOT, tpl.iconPath)));
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  assert.ok(manifest.web_accessible_resources[0].resources.includes(tpl.iconPath));
});

test('选震惊体时提示词带上开场与「惊讶要有事实支撑」的规则', () => {
  const zh = C.buildDraftPrompt({ sourceTweet: src, dna, templateId: 'surprise', lang: 'zh' });
  assert.ok(zh.includes('震惊体'));
  assert.ok(zh.includes('「。。」'));
  assert.ok(zh.includes('不夸大、不编造数据'));
  assert.ok(!zh.includes('反常识'), '只带选中的写法，不混入其他模板');

  const en = C.buildDraftPrompt({ sourceTweet: { ...src, text: 'An open model beat last year\'s flagship on one consumer GPU' }, dna, templateId: 'surprise', lang: 'en' });
  assert.ok(en.includes('Mind-blown'));
  assert.ok(en.includes('no invented numbers'));
});

test('写法卡片一行等分，不按上游写死的 4 列（覆盖规则在上游规则之后）', () => {
  const css = fs.readFileSync(path.join(ROOT, 'src/content/styles.js'), 'utf8');
  const base = css.indexOf('.cp-tpl-row { display: grid; grid-template-columns: repeat(4');
  const over = css.indexOf('.cp-tpl-row { grid-template-columns: none; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); }');
  assert.ok(base >= 0, '上游的 4 列规则保持不变');
  assert.ok(over > base, '后面的覆盖规则改为一行等分');
  assert.ok(!css.includes('.cp-tpl-row.has-coarse { grid-template-columns'));
});

test('超过 5 张卡片（原创 5 个写法 + 粗鄙流）时用 3×2 紧凑卡片，回复模式不受影响', () => {
  const css = fs.readFileSync(path.join(ROOT, 'src/content/styles.js'), 'utf8');
  assert.ok(css.includes('.cp-tpl-row.cp-tpl-compact { grid-auto-flow: row; grid-template-columns: repeat(3, minmax(0, 1fr)); }'));
  const view = fs.readFileSync(path.join(ROOT, 'src/content/view.js'), 'utf8');
  assert.ok(view.includes("const compact = tpls.length + (coarseChipShown ? 1 : 0) > 5;"));
});
