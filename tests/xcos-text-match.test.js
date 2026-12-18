'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const TM = require('../src/core/text-match.js');

test('繁简对照表：每项两个不同字符、繁体字不重复、无冲突映射', () => {
  const pairs = TM._pairsSource.split(/\s+/).filter(Boolean);
  const seen = new Map();
  for (const p of pairs) {
    const chars = Array.from(p);
    assert.equal(chars.length, 2, `对照项必须是两个字符：${p}`);
    assert.notEqual(chars[0], chars[1], `对照项不能相同：${p}`);
    if (seen.has(chars[0])) assert.equal(seen.get(chars[0]), chars[1], `繁体字 ${chars[0]} 映射冲突`);
    seen.set(chars[0], chars[1]);
  }
  assert.ok(TM.T2S_SIZE > 1000, '对照表应覆盖常用字');
});

test('foldText：繁转简、全角转半角、大小写与空白统一', () => {
  assert.equal(TM.foldText('建築設計　與　城市更新'), '建筑设计 与 城市更新');
  assert.equal(TM.foldText('ＡＩ 物業ＳａａＳ'), 'ai 物业saas');
  assert.equal(TM.foldText('  Real   Estate\n'), 'real estate');
  assert.equal(TM.foldText(null), '');
});

test('中文关键词：简繁互通、连续文本子串匹配、关键词内空白不影响', () => {
  assert.deepEqual(TM.matchKeywords('這套戶型的得房率很高', ['户型', '得房率', '公摊']), ['户型', '得房率']);
  assert.deepEqual(TM.matchKeywords('这套户型的得房率很高', ['戶型']), ['戶型']);
  assert.deepEqual(TM.matchKeywords('老旧小区城市更新案例', ['城市 更新']), ['城市 更新'], '关键词中的空白按连续文本处理');
  assert.deepEqual(TM.matchKeywords('城市  更新的难点', ['城市更新']), ['城市更新'], '正文中的空白不影响中文匹配');
  assert.deepEqual(TM.matchKeywords('AI 建築正在改变设计流程', ['AI建筑']), ['AI建筑'], '中英混合关键词');
  assert.deepEqual(TM.matchKeywords('物业', ['物业管理']), [], '关键词比正文长时不应命中');
});

test('英文关键词：按完整单词匹配，不误中单词片段', () => {
  assert.deepEqual(TM.matchKeywords('The chairman said no.', ['AI']), [], 'AI 不能命中 said/chairman');
  assert.deepEqual(TM.matchKeywords('AI is changing property management', ['AI', 'property management']), ['AI', 'property management']);
  assert.deepEqual(TM.matchKeywords('Software architecture review', ['architect']), [], 'architect 不能命中 architecture');
  assert.deepEqual(TM.matchKeywords('New build-to-rent pipeline', ['build-to-rent']), ['build-to-rent']);
  assert.deepEqual(TM.matchKeywords('RevPAR fell 3%', ['revpar']), ['revpar'], '大小写不敏感');
  assert.deepEqual(TM.matchKeywords('ＲｅｖＰＡＲ fell', ['RevPAR']), ['RevPAR'], '全角英文');
});

test('compileKeywords：去重并可复用', () => {
  const compiled = TM.compileKeywords(['物业', '物業', ' ', '', 'HOA', 'hoa']);
  assert.equal(compiled.length, 2);
  assert.deepEqual(TM.matchKeywords('物業費上漲，HOA fees too', compiled), ['物业', 'HOA']);
});

test('detectLanguage：繁体、简体、英文、中英混合、日文', () => {
  assert.equal(TM.detectLanguage('這是一個關於城市更新的長文，談舊改與資產運營').lang, 'zh-Hant');
  assert.equal(TM.detectLanguage('这是一个关于城市更新的长文，谈旧改与资产运营').lang, 'zh-Hans');
  assert.equal(TM.detectLanguage('台灣的房價還在漲').lang, 'zh-Hant', '「台」属于两岸共用字，不应把繁体判为简体');
  assert.equal(TM.detectLanguage('The housing market in Bangkok is cooling down').lang, 'en');
  assert.equal(TM.detectLanguage('PropTech 公司如何用 AI 做物业管理 SaaS and property management software for landlords').lang, 'mixed');
  assert.equal(TM.detectLanguage('東京のマンション価格が上がっています').lang, 'ja');
  assert.equal(TM.detectLanguage('', 'und').lang, 'unknown');
  assert.equal(TM.detectLanguage('住宅').lang, 'zh', '无法区分简繁时返回 zh');
});

test('languageAccepted：zh 与 mixed 的兼容规则', () => {
  assert.equal(TM.languageAccepted({ lang: 'zh' }, ['zh-Hant']), true);
  assert.equal(TM.languageAccepted({ lang: 'mixed' }, ['en']), true);
  assert.equal(TM.languageAccepted({ lang: 'ja' }, ['zh-Hant', 'en']), false);
  assert.equal(TM.languageAccepted({ lang: 'unknown' }, ['en']), true, '未知语言不判为不匹配');
  assert.equal(TM.languageAccepted({ lang: 'ko' }, []), true, '未设置时全部接受');
});

test('hashText：简繁与全角写法得到同一指纹，不同正文不同', () => {
  assert.equal(TM.hashText('建築'), TM.hashText('建筑'));
  assert.equal(TM.hashText('ＡＩ'), TM.hashText('ai'));
  assert.notEqual(TM.hashText('住宅产品'), TM.hashText('住宅设计'));
  assert.match(TM.hashText('x'), /^[0-9a-f]{8}$/);
});
