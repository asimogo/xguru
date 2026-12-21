'use strict';

/*
 * 使用反馈：「帮我写稿 / 帮我回复」每批生成的几个方向，标出最建议用的一条（「推荐」+ 一句理由），
 * 每个方向另附一句「适合什么情况」；生成完自动切到推荐的那条（用户已点选或修改过就不切）。粗鄙流「多版本」同样处理。
 * 只是模型给的建议，不是流量预测；X Creator OS 关闭时与上游相同，不要求、不显示。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const XD = require('../src/core/xcos-draft.js');
const XC = require('../src/core/xcos-coarse.js');
const C = require('../src/core/copilot.js');
const S = require('../src/core/store.js');
const V = require('../src/content/view.js');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const SRC = { id: '1', authorHandle: 'foo', text: '今天把 AI 接进了物业管理系统，结果发现最难的是数据清洗' };
const dna = { samples: [], avgLen: 120 };

test('提示词：X Creator OS 开启时要求每条附 FIT、最后给 PICK；依据按本次实际有的条件列出；关闭时与上游逐字相同', () => {
  const base = { sourceTweet: SRC, dna, mode: 'post', templateId: 'contrarian', lang: 'zh', idea: '从数据清洗的成本切入' };
  const off = C.buildDraftPrompt(base);
  assert.equal(C.buildDraftPrompt(Object.assign({}, base, { recommend: false })), off, 'recommend 为假时不改变提示词');
  assert.ok(!/FIT:|PICK:/.test(off));

  const on = C.buildDraftPrompt(Object.assign({}, base, { recommend: true }));
  assert.ok(on.startsWith(off), '只在上游提示词末尾追加');
  const tail = on.slice(off.length);
  assert.match(tail, /【每个方向的适用说明与推荐（给创作者挑选时参考，不影响草稿正文的内容与风格）】/);
  assert.match(tail, /每条的 `ANGLE:` 行下面再加一行 `FIT: <一句话：这条草稿适合什么情况、什么意图时用>`，然后才是代码块/);
  const tpl = C.getTemplate('contrarian', 'post');
  assert.ok(tail.includes(`\`PICK: <序号 1-3> | <一句话推荐理由>\`：结合本次的参考原推、创作者给出的思路方向、所选写法模板「${tpl.zh}」，选出最建议用的一条`));
  assert.match(tail, /不要预测或编造流量、曝光、互动，不要打分或打星/);
  assert.match(tail, /FIT 与 PICK 的说明用中文写：这是给创作者看的，不是草稿正文/);

  // 小精灵设定与写作分身：推荐放在小精灵设定和输出格式之后，并把它们列为依据
  const persona = C.buildDraftPrompt(Object.assign({}, base, { recommend: true, customPrompt: '短句，多用反问', voice: { mode: 'benchmark', handle: 'bob', samples: [{ text: 'x' }] } }));
  assert.ok(persona.indexOf('【每个方向的适用说明与推荐') > persona.indexOf('【输出格式要求（仅用于程序解析'));
  assert.ok(persona.indexOf('【每个方向的适用说明与推荐') > persona.indexOf('短句，多用反问'));
  assert.match(persona, /、小精灵设定、写作分身 @bob 的风格，选出最建议用的一条/);

  // 回复：依据是评论与原帖上下文、回复风格；说的是「回复」
  const reply = C.buildDraftPrompt({ sourceTweet: Object.assign({}, SRC, { isReply: true }), dna, mode: 'reply', templateId: 'witty', lang: 'zh', recommend: true });
  const rtpl = C.getTemplate('witty', 'reply');
  assert.ok(reply.includes(`结合本次的要回复的评论与原帖上下文、所选回复风格「${rtpl.zh}」，选出最建议用的一条`));
  assert.match(reply, /`FIT: <一句话：这条回复适合什么情况、什么意图时用>`/);

  // 自由写作：没有原推，依据是选题
  const free = C.buildDraftPrompt({ sourceTweet: {}, dna, mode: 'post', freeWrite: true, topic: '物业 AI', templateId: 'contrarian', lang: 'zh', recommend: true });
  assert.match(free, /结合本次的创作选题、所选写法模板「/);
  assert.ok(!/结合本次的参考原推/.test(free));

  // 英文界面：说明用英文
  const en = C.buildDraftPrompt(Object.assign({}, base, { lang: 'en', recommend: true }));
  assert.match(en, /\[Per-angle notes and pick \(for the creator to choose; do not change the content or style of the drafts\)\]/);
  assert.match(en, /`PICK: <1-3> \| <one-sentence reason>`: the draft that best fits the source post, the creator's direction, the chosen template "/);
  assert.match(en, /Do not predict or invent reach, impressions or engagement, and do not give scores or stars\./);
});

test('解析：FIT 与 PICK 不进正文；方向标签照旧；PICK 序号按模型输出的第几条换算，对不上就不推荐', () => {
  const full = [
    'WHY: 这个话题跟你的物业实测吻合',
    '',
    'ANGLE: 成本账',
    'FIT: 想引发同行算账讨论时用',
    '```text',
    '第一版草稿：数据清洗才是物业 AI 最贵的一步。',
    '```',
    '',
    'ANGLE: 踩坑实录',
    'FIT：适合讲自己的经历、拉近距离',
    '```text',
    '第二版草稿：我们接 AI 的第一周，全耗在对账上。',
    '```',
    '',
    'ANGLE: 反常识',
    'FIT: 想要转发、立观点时用',
    '```text',
    '第三版草稿：别急着买 AI，先把表格整理干净。',
    '```',
    '',
    'PICK: 2 | 原推讲的是落地难点，第一人称的踩坑最贴合你给的「成本」思路',
  ].join('\n');
  const p = C.parseDraftResponse(full);
  assert.equal(p.reason, '这个话题跟你的物业实测吻合');
  assert.deepEqual(p.angles, ['成本账', '踩坑实录', '反常识']);
  assert.deepEqual(p.fits, ['想引发同行算账讨论时用', '适合讲自己的经历、拉近距离', '想要转发、立观点时用']);
  assert.equal(p.pick, 1);
  assert.equal(p.pickReason, '原推讲的是落地难点，第一人称的踩坑最贴合你给的「成本」思路');
  assert.ok(p.drafts.every((d) => !/FIT|PICK/.test(d)));

  // 其他写法：PICK：第3条 / 没有理由
  assert.equal(C.parseDraftResponse(full.replace(/PICK: 2 \|.*$/, 'PICK：第3条：更适合想要讨论的时候')).pick, 2);
  const noWhy = C.parseDraftResponse(full.replace(/PICK: 2 \|.*$/, 'PICK: 1'));
  assert.equal(noWhy.pick, 0);
  assert.equal(noWhy.pickReason, '');
  // 超出范围、没有 PICK、PICK 写在代码块里：都不推荐
  assert.equal(C.parseDraftResponse(full.replace(/PICK: 2/, 'PICK: 4')).pick, -1);
  assert.equal(C.parseDraftResponse(full.replace(/\n\nPICK:.*$/, '')).pick, -1);
  assert.equal(C.parseDraftResponse(full.replace(/\n\nPICK:.*$/, '').replace('第一版草稿：', 'PICK: 1 | x\n第一版草稿：')).pick, -1);

  // 模型输出的第 2 条与第 1 条重复被去掉：PICK 3 指的是现在的第 2 条
  const dup = full.replace('第二版草稿：我们接 AI 的第一周，全耗在对账上。', '第一版草稿：数据清洗才是物业 AI 最贵的一步。').replace('PICK: 2', 'PICK: 3');
  const d = C.parseDraftResponse(dup);
  assert.equal(d.drafts.length, 2);
  assert.equal(d.pick, 1);
  assert.equal(d.drafts[d.pick], '第三版草稿：别急着买 AI，先把表格整理干净。');
  assert.equal(C.parseDraftResponse(dup.replace('PICK: 3', 'PICK: 2')).pick, -1, '推荐的那条被去掉了：不推荐');

  // 流式：还没写到 PICK
  const partial = C.parseDraftResponse(full.slice(0, full.indexOf('ANGLE: 反常识')));
  assert.equal(partial.pick, -1);
  assert.deepEqual(partial.fits, ['想引发同行算账讨论时用', '适合讲自己的经历、拉近距离']);

  // 上游格式（没有 FIT / PICK）照旧
  const old = C.parseDraftResponse('WHY: w\n\nANGLE: a\n```text\n第一版草稿：很多人以为工具越复杂越好。\n```\n\nANGLE: b\n```text\n第二版草稿：少堆参数，先跑顺一步。\n```');
  assert.deepEqual(old.drafts.length, 2);
  assert.deepEqual(old.angles, ['a', 'b']);
  assert.deepEqual(old.fits, ['', '']);
  assert.equal(old.pick, -1);
  assert.equal(old.pickReason, '');
  assert.deepEqual(C.parseDraftResponse(''), { reason: '', drafts: [], angles: [], fits: [], pick: -1, pickReason: '' });

  // 没有代码块的兜底解析：PICK / FIT 行不当正文；没有方向标签时整段算一条（编号清单不再拆成多条，见 xcos-draft-parse 测试）
  const plain = C.parseDraftResponse('1. 第一条没有代码块的草稿内容在这里\n2. 第二条没有代码块的草稿内容在这里\nFIT: 不该进正文\nPICK: 2 | 第二条更直接');
  assert.deepEqual(plain.drafts, ['1. 第一条没有代码块的草稿内容在这里\n2. 第二条没有代码块的草稿内容在这里']);
  assert.equal(plain.pick, -1, '只有一条，PICK 2 对不上');
  const labeled = C.parseDraftResponse('ANGLE: 甲\nFIT: 想要干货时\n第一条没有代码块的草稿内容在这里\nANGLE: 乙\n第二条没有代码块的草稿内容在这里\nPICK: 2 | 第二条更直接');
  assert.equal(labeled.drafts.length, 2);
  assert.ok(labeled.drafts.every((x) => !/FIT|PICK|ANGLE/.test(x)));
  assert.deepEqual(labeled.fits, ['想要干货时', '']);
  assert.equal(labeled.pick, 1);
  assert.equal(labeled.pickReason, '第二条更直接');
});

test('粗鄙流多版本：提示词要求每版 fit 与推荐序号；推荐字段不合法时不推荐、不拒绝结果；单稿模式没有推荐', () => {
  assert.equal(XC.PROMPT_VERSION, 'coarse_satire@3.0.3');
  const u = (req) => XC.buildMessages(Object.assign({ task: 'original', topic: '物业 AI' }, req))[1].content;
  const v = u({ mode: 'variants', idea: '算成本', source: { text: SRC.text } });
  assert.match(v, /【版本说明与推荐】每个版本在 fit 里用一句话写这版适合什么情况、什么意图时用；在 recommendedVariant 填最建议用的那版的序号（从 1 开始），recommendReason 用一句话说明为什么：结合参考原推、创作选题、创作者的思路方向、所选的风格与强度。只是建议，不要预测流量、曝光或互动，不要打分或打星。/);
  assert.match(v, /"recommendedVariant": 最建议用的那版的序号，从 1 开始的整数（只在多版本模式）/);
  assert.match(v, /"fit": "一句话：这版适合什么情况用"/);
  assert.match(u({ mode: 'variants', task: 'reply', topic: '', source: { text: SRC.text } }), /recommendReason 用一句话说明为什么：结合要回复的推文、所选的风格与强度。/);
  assert.ok(!/【版本说明与推荐】/.test(u({ mode: 'draft' })));

  const parse = (obj, req) => XC.parseResult(JSON.stringify(obj), Object.assign({ task: 'original', topic: 't' }, req));
  const variants = [{ text: 'A 版正文', intensity: 2, angle: '双标', fit: '想轻松接梗时用' }, { text: 'B 版正文', intensity: 4, angle: '账本', fit: '想狠一点时用' }];
  const ok = parse({ recommendedStyle: 'coarse_satire', variants, recommendedVariant: 2, recommendReason: '原推在算账，账本角度最贴' }, { mode: 'variants' });
  assert.equal(ok.ok, true);
  assert.equal(ok.result.recommendedVariant, 2);
  assert.equal(ok.result.recommendReason, '原推在算账，账本角度最贴');
  assert.equal(ok.result.variants[0].fit, '想轻松接梗时用');
  assert.deepEqual(XC.draftsFromResult(ok.result), {
    drafts: ['A 版正文', 'B 版正文'], labels: ['L2 · 双标', 'L4 · 账本'], fits: ['想轻松接梗时用', '想狠一点时用'], pick: 1, pickReason: '原推在算账，账本角度最贴',
  });
  assert.equal(parse({ recommendedStyle: 'coarse_satire', variants, recommendedVariant: '1' }, { mode: 'variants' }).result.recommendedVariant, 1);
  for (const bad of [0, 3, 1.5, 'x', -1, true]) {
    const r = parse({ recommendedStyle: 'coarse_satire', variants, recommendedVariant: bad, recommendReason: 'r' }, { mode: 'variants' });
    assert.equal(r.ok, true, `recommendedVariant=${JSON.stringify(bad)} 不拒绝结果`);
    assert.equal(r.result.recommendedVariant, null);
    assert.equal(r.result.recommendReason, '');
    assert.equal(XC.draftsFromResult(r.result).pick, -1);
  }
  const noFit = parse({ recommendedStyle: 'coarse_satire', variants: [{ text: 'A', fit: 3 }, { text: 'B' }] }, { mode: 'variants' });
  assert.equal(noFit.ok, true);
  assert.ok(!('fit' in noFit.result.variants[0]));
  const single = parse({ recommendedStyle: 'coarse_satire', draft: 'D', recommendedVariant: 1, recommendReason: 'r' }, { mode: 'draft' });
  assert.equal(single.result.recommendedVariant, null);
  assert.deepEqual(XC.draftsFromResult(single.result), { drafts: ['D'], labels: [''] });
});

test('写稿卡片：推荐的那条标「推荐」并附理由，每条附「适合」（转义、两行截断）；没有推荐信息时与上游相同', () => {
  globalThis.XP = Object.assign(globalThis.XP || {}, {
    xcosCoarse: XC, xcosDraft: XD,
    safety: { isLoaded: () => true, allows: () => false, getConfig: () => ({ enabled: true, ai: { enabled: true, mode: 'chatgpt' } }) },
  });
  V.setLang('zh');
  const m = V.buildModel(S.emptyAccount('asimogo'), Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh' }), Date.UTC(2026, 11, 21, 2, 0, 0));
  const drafts = ['第一版草稿内容', '第二版草稿内容', '第三版草稿内容'];
  const ui = (cp) => ({ copilot: Object.assign({ open: true, mode: 'post', source: SRC, generatedTemplateId: 'contrarian', templateId: 'contrarian', drafts, angles: ['a', 'b', 'c'], draftIdx: 1 }, cp) });
  const html = V.renderCopilotParts(m, ui({ rec: { pick: 1, reason: '最贴合<你的>思路', fits: ['适合：想讨论时', '想讲经历时', ''] } })).mainHtml;
  const cards = html.split('class="cp-draft-card').slice(1);
  assert.equal(cards.length, 3);
  assert.ok(!/data-xcos-rec="1"/.test(cards[0]) && !/data-xcos-rec="1"/.test(cards[2]));
  assert.match(cards[1], /<span class="cp-dc-rec" data-xcos-rec="1" title="AI 结合选题、原推、你的思路方向和所选风格给出的建议，只供参考，不是流量预测">推荐<\/span>/);
  assert.match(cards[1], /data-xcos-rec-why="1" title="最贴合&lt;你的&gt;思路"><b>推荐理由<\/b>最贴合&lt;你的&gt;思路<\/div>/);
  assert.match(cards[0], /data-xcos-fit="1" title="想讨论时"><b>适合<\/b>想讨论时<\/div>/, '去掉模型自己写的「适合：」前缀');
  assert.match(cards[1], /<b>适合<\/b>想讲经历时/);
  assert.ok(!/data-xcos-fit/.test(cards[2]) && !/cp-dc-notes/.test(cards[2]), '没有说明的那条不加空行');
  assert.ok(!/data-xcos-rec-why/.test(cards[0]));
  // 上游（没有 rec）：不显示任何推荐元素
  const plain = V.renderCopilotParts(m, ui({})).mainHtml;
  assert.ok(!/data-xcos-rec|data-xcos-fit|cp-dc-notes/.test(plain));
  // 粗鄙流多版本同样显示
  const res = XC.parseResult(JSON.stringify({ recommendedStyle: 'coarse_satire', variants: [{ text: 'A 版正文', fit: '轻松时' }, { text: 'B 版正文', fit: '狠一点' }], recommendedVariant: 1, recommendReason: '更贴原推' }), { task: 'original', topic: 't', mode: 'variants' }).result;
  const d = XC.draftsFromResult(res);
  const co = Object.assign(XC.initialState(), { result: res });
  const coarse = V.renderCopilotParts(m, ui({ templateId: XC.STYLE_ID, generatedTemplateId: XC.STYLE_ID, coarse: co, drafts: d.drafts, angles: d.labels, draftIdx: 0, rec: { pick: d.pick, reason: d.pickReason, fits: d.fits } })).mainHtml;
  const cc = coarse.split('class="cp-draft-card').slice(1);
  assert.match(cc[0], /data-xcos-rec="1"/);
  assert.match(cc[0], /<b>推荐理由<\/b>更贴原推/);
  assert.match(cc[1], /<b>适合<\/b>狠一点/);
  const css = read('src/content/styles.js');
  assert.match(css, /\.cp-dc-why, \.cp-dc-fit \{[^}]*-webkit-line-clamp: 2;/);
});

test('面板状态：推荐只在 X Creator OS 开启时请求；生成完切到推荐的那条，用户点选或修改过就不切；缓存与粗鄙流快照带上推荐', () => {
  const main = read('src/content/main.js');
  assert.match(main, /const recOn = xcosWritingOn\(\);\n\s+const prompt = C\.buildDraftPrompt\(\{/);
  assert.match(main, /recommend: recOn,\n\s+\}\);/);
  assert.equal((main.match(/ui\.copilot\.rec = recOn \? copilotRecFrom\(parsed, parsed\.drafts\.length\) : null;/g) || []).length, 2, '流式与完成时都按开关存');
  assert.match(main, /applyCopilotPick\(ui\.copilot\);\n\s+cacheCurrentCopilotDraft\(\);/);
  assert.match(main, /ui\.copilot\.userEdited = false;\n\s+ui\.copilot\.userPicked = true;\n\s+selectCopilotDraft\(rootScope, Number\(v\), act === 'copilot-pick'\);/);
  assert.match(main, /if \(Number\.isFinite\(idx\) && ui\.copilot\) ui\.copilot\.userPicked = true;/);
  assert.equal((main.match(/cp\.userPicked = false;\n\s+cp\.text = '';\n\s+cp\.drafts = \[\];\n\s+cp\.angles = \[\];\n\s+cp\.rec = null;/g) || []).length, 2, '常规与粗鄙流开始生成时都清掉');
  assert.match(main, /rec: cp\.rec \? \{ pick: cp\.rec\.pick, reason: cp\.rec\.reason, fits: cp\.rec\.fits\.slice\(\) \} : null,/);
  assert.match(main, /cp\.rec = hit\.rec \? \{/);
  assert.match(main, /cp\.rec = snapshot\.rec;/);
  assert.match(main, /cp\.rec = copilotRecFrom\(d, d\.drafts\.length\);\n\s+applyCopilotPick\(cp\);/);
  assert.equal((main.match(/revealCopilotPick\(cw\);/g) || []).length, 2);

  // 取出 main.js 里的两个纯函数实际跑一遍
  const start = main.indexOf('  function copilotRecFrom(');
  const end = main.indexOf('  /** 自动切到推荐的那条后');
  const fns = new Function(`${main.slice(start, end)}; return { copilotRecFrom, applyCopilotPick };`)();
  const parsed = { drafts: ['a1', 'b2', 'c3'], fits: ['x', '', 'z'], pick: 2, pickReason: '理由' };
  assert.deepEqual(fns.copilotRecFrom(parsed, 3), { pick: 2, reason: '理由', fits: ['x', '', 'z'] });
  assert.deepEqual(fns.copilotRecFrom(Object.assign({}, parsed, { pick: 5 }), 3), { pick: -1, reason: '', fits: ['x', '', 'z'] });
  assert.equal(fns.copilotRecFrom({ fits: ['', ''], pick: -1 }, 2), null, '什么推荐信息都没有：与上游相同');
  assert.equal(fns.copilotRecFrom(null, 3), null);
  const cp = (o) => Object.assign({ drafts: ['a1', 'b2', 'c3'], draftIdx: 0, text: 'a1', rec: { pick: 2, reason: '', fits: [] } }, o);
  const a = cp();
  fns.applyCopilotPick(a);
  assert.equal(a.draftIdx, 2);
  assert.equal(a.text, 'c3');
  assert.equal(a.revealPick, true);
  for (const o of [{ userPicked: true }, { userEdited: true }, { rec: { pick: -1, reason: '', fits: [] } }, { rec: null }]) {
    const b = cp(o);
    fns.applyCopilotPick(b);
    assert.equal(b.draftIdx, 0, JSON.stringify(o));
    assert.equal(b.text, 'a1');
  }
});
