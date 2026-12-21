'use strict';

/* 写稿结果解析（copilot.parseDraftResponse）的两处修正，参照上游商店版 0.1.35：
 * 1. 单条草稿上限 2000 → 12000 字，长帖不再被直接丢掉；
 * 2. 没有代码块时只按 ANGLE / 角度 / 方向 标签分稿，不再按「1.」「-」开头的行拆，清单留在同一条草稿里。 */

const test = require('node:test');
const assert = require('node:assert/strict');

const C = require('../src/core/copilot.js');

const fenced = (bodies) => `WHY: 理由\n\n${bodies.map((b, i) => `ANGLE: 方向${i + 1}\n\`\`\`text\n${b}\n\`\`\``).join('\n\n')}`;

test('长草稿：上限 12000 字，超过 2000 字的不再被丢掉', () => {
  assert.equal(C.MAX_DRAFT_LEN, 12000);
  const long = 'Long-form post. '.repeat(250).trim(); // 约 4000 字符
  assert.ok(long.length > 2000);
  const p = C.parseDraftResponse(fenced([long, '第二条短草稿，正常保留']));
  assert.deepEqual(p.drafts, [long, '第二条短草稿，正常保留']);
  assert.deepEqual(p.angles, ['方向1', '方向2']);
  const edge = 'x'.repeat(12000);
  assert.equal(C.parseDraftResponse(fenced([edge])).drafts[0], edge, '正好 12000 字保留');
  assert.deepEqual(C.parseDraftResponse(fenced(['y'.repeat(12001), '第二条短草稿，正常保留'])).drafts, ['第二条短草稿，正常保留'], '超过 12000 字仍然丢掉');
  const plainLong = `中文长帖第一段。${'这一段用来把篇幅撑到两千字以上。'.repeat(150)}`;
  assert.ok(plainLong.length > 2000);
  assert.deepEqual(C.parseDraftResponse(`WHY: 理由\n${plainLong}`).drafts, [plainLong], '没有代码块的长帖也保留');
});

test('没有代码块：清单留在同一条草稿里，不按编号或项目符号拆开', () => {
  const list = '新手最容易踩的三个坑：\n1. 只看面积不看动线\n2. 收纳全堆在卧室\n3. 玄关没留换鞋的位置\n- 补充：先量再买';
  const p = C.parseDraftResponse(`WHY: 干货清单最适合这个话题\n${list}`);
  assert.deepEqual(p.drafts, [list]);
  assert.equal(p.reason, '干货清单最适合这个话题');
  const onlyItems = C.parseDraftResponse('1. 第一条：只看面积不看动线的问题\n2. 第二条：收纳全堆在卧室的问题');
  assert.equal(onlyItems.drafts.length, 1, '只有编号行时也是一条');
});

test('没有代码块但有方向标签：按标签分稿，FIT 不进正文，标签里的修饰符号去掉，PICK 按第几条换算', () => {
  const raw = [
    'WHY: 三个方向',
    '**ANGLE:** 清单',
    'FIT: 想要干货时',
    '1. 只看面积不看动线',
    '2. 收纳全堆在卧室',
    '',
    'ANGLE: 故事',
    '上周帮朋友看房，样板间看着很大，搬进去才发现没地方放东西。',
    '',
    '方向：「反常识」',
    '房子越大，收纳越容易乱，因为动线更长。',
    '',
    'PICK: 3 | 反常识更容易引发讨论',
  ].join('\n');
  const p = C.parseDraftResponse(raw);
  assert.deepEqual(p.drafts, ['1. 只看面积不看动线\n2. 收纳全堆在卧室', '上周帮朋友看房，样板间看着很大，搬进去才发现没地方放东西。', '房子越大，收纳越容易乱，因为动线更长。']);
  assert.deepEqual(p.angles, ['清单', '故事', '反常识']);
  assert.deepEqual(p.fits, ['想要干货时', '', '']);
  assert.equal(p.pick, 2);
  assert.equal(p.pickReason, '反常识更容易引发讨论');
});

test('标签前已有正文：标签算正文的一部分，整段一条（帖子里本来就写了「方向：」）', () => {
  const post = '今天聊收纳。\n方向：先做减法，再谈收纳。\n东西少了，动线自然顺。';
  assert.deepEqual(C.parseDraftResponse(`WHY: w\n${post}`).drafts, [post]);
});

test('流式输出：代码块还没写出内容、只有标签时不显示残缺草稿；代码块照旧逐条预览', () => {
  assert.deepEqual(C.parseDraftResponse('WHY: 理由\nANGLE: 踩坑\n```text\n第一').drafts, [], '代码块刚开始：不把 ``` 与标签当正文');
  assert.deepEqual(C.parseDraftResponse('WHY: 理由\nANGLE: 踩坑实感\nFIT: 想要真实感时').drafts, [], '只有标签与 FIT');
  assert.deepEqual(C.parseDraftResponse('WHY: 理由').drafts, []);
  const stream = C.parseDraftResponse('WHY: 理由\nANGLE: 踩坑\n```text\n第一版草稿：很多人以为工具越复杂越好\n```\nANGLE: 清单\n```text\n1. 第二版的第一点内容\n2. 第二版的第二点');
  assert.deepEqual(stream.drafts, ['第一版草稿：很多人以为工具越复杂越好', '1. 第二版的第一点内容\n2. 第二版的第二点']);
  assert.deepEqual(stream.angles, ['踩坑', '清单']);
});

test('有代码块时的解析不变（上游格式）', () => {
  const p = C.parseDraftResponse(fenced(['第一版草稿：很多人以为工具越复杂越好', '第二版草稿：少堆参数，先跑顺核心一步', '第三版草稿：比拼的是工作流切换成本']));
  assert.equal(p.reason, '理由');
  assert.equal(p.drafts.length, 3);
  assert.deepEqual(p.angles, ['方向1', '方向2', '方向3']);
  assert.deepEqual(C.parseDraftResponse(''), { reason: '', drafts: [], angles: [], fits: [], pick: -1, pickReason: '' });
});
