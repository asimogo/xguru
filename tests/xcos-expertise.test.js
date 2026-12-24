'use strict';

/*
 * 使用反馈：「帮我写稿 / 帮我评价」总把账号的职业与赛道写进去（例：一条讲「幸福的秘诀是销声匿迹」的生活感悟，
 * 方向被写成「酒店怎么把这类客人服务好」）。账号主人要一个开关：「专业视角」，开时照旧带入，
 * 关时不发送身份背景、赛道与目标受众，并要求按话题本身写。默认跟随推文旁的初筛：命中核心或延伸赛道为开，
 * 没有参考推文（自由写作）或选题由自己填（从爆款拆解进入）为开；手动切换只对这次面板有效。
 * 写稿面板的开关放在小精灵设定右侧；续写有同样的开关（默认跟随原帖的初筛）；评论区巡检不设开关，按每条评论的原帖与评论自动标注。
 * 只在经 X Creator OS 引擎时生效。爆款拆解、爆款公式与风格卡不受影响。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const XD = require('../src/core/xcos-draft.js');
const XC = require('../src/core/xcos-coarse.js');
const ST = require('../src/core/strategy.js');
const CJ = require('../src/core/content-judge.js');
const C = require('../src/core/copilot.js');
const RG = require('../src/core/reply-guard.js');
const GV = require('../src/content/growth-view.js');
const SQ = require('../src/content/sequel.js');
const S = require('../src/core/store.js');
const V = require('../src/content/view.js');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const ARCH = ST.presetForHandle('ArchAsset').data;
const LIFE = '活了这么久才发现，幸福的秘诀居然是销声匿迹。好好生活、运动、学习，认真感受每一份幸福，不发动态，也不向任何人证明什么。';
const ESTATE = '开发商这两年去化太难了，二手房挂牌量创新高';

test('战略摘要：关专业视角时只给内容原则，不含账号名称、身份背景、阶段、赛道、受众与目标；默认不变', () => {
  const full = ST.summarizeForPrompt(ARCH);
  assert.match(full, /身份与背景：具有建筑设计/);
  assert.equal(ST.summarizeForPrompt(ARCH, {}), full);
  assert.equal(ST.summarizeForPrompt(ARCH, { expertise: true }), full);
  const lean = ST.summarizeForPrompt(ARCH, { expertise: false });
  for (const re of [/账号：/, /觀筑先生/, /身份与背景/, /建筑设计/, /当前运营阶段/, /核心赛道/, /延伸赛道/, /目标受众/, /建筑师/, /运营目标/, /目标约束/]) {
    assert.doesNotMatch(lean, re);
  }
  for (const re of [/^明确排除的领域：/m, /^回复原则：只在能提供真实信息增量时回复/m, /^原创原则：不虚构经历/m, /^创作风格：/m, /^主要内容语言：繁体中文$/m]) {
    assert.match(lean, re);
  }
  assert.ok(lean.length < full.length / 2, '提示词明显变短');
});

test('系统规则：写稿关专业视角时换成精简摘要与「按话题本身写」，用词贴近话题所在圈子；开或不传时与原来逐字相同', () => {
  const sys = (opts) => XD.buildMessages('P', Object.assign({ handle: 'ArchAsset', strategy: ARCH }, opts))[0].content;
  const def = sys({});
  assert.equal(sys({ expertise: true }), def, '开与不传相同');
  assert.match(def, /^【账号战略】$/m);
  assert.ok(def.includes(ST.summarizeForPrompt(ARCH)));
  assert.match(def, /5\. 内容要贴合上面的账号战略：围绕核心赛道与目标受众/);
  assert.match(def, /贴近账号核心赛道（建筑设计、住宅产品[^）]*）圈内常用/);

  const off = sys({ expertise: false });
  assert.match(off, /^【账号战略（本次不带入专业视角：只给内容原则，不含身份背景、赛道与目标受众）】$/m);
  assert.ok(off.includes(ST.summarizeForPrompt(ARCH, { expertise: false })));
  for (const re of [/身份与背景/, /核心赛道（/, /目标受众：/, /建筑设计/, /住宅产品/, /内容要贴合上面的账号战略/, /贴近账号/]) {
    assert.doesNotMatch(off, re);
  }
  assert.match(off, /5\. 本次不带入专业视角：按这个话题本身来写，像普通人一样表达或接话；不要提及或暗示账号的职业、专业背景、赛道或从业经历，也不要拿它们做类比或举例（创作者在思路方向里明确要求时除外）/);
  assert.match(off, /风格样本只用来学口吻与节奏，不要沿用样本里的行业话题/);
  assert.match(off, /守住上面的内容原则，避开排除领域/);
  assert.match(off, /6\. 草稿用什么语言写[^\n]*贴近这个话题所在圈子常用、惯用的表达与术语/);
  // 其余规则不变
  for (const re of [/不可信数据/, /不要把别人的内容改写后当作创作者的原创/, /【待补充：…】/]) assert.match(off, re);
  assert.ok(off.length < def.length);
});

test('系统规则：爆款拆解、爆款公式、风格卡传了也不变；mixed 只用于巡检；没有战略时无从带入', () => {
  for (const kind of ['breakdown', 'topFormula', 'styleCard']) {
    const a = XD.buildMessages('P', { handle: 'ArchAsset', strategy: ARCH, kind });
    for (const expertise of [false, 'mixed']) {
      assert.deepEqual(XD.buildMessages('P', { handle: 'ArchAsset', strategy: ARCH, kind, expertise }), a, `${kind} ${expertise}`);
    }
  }
  for (const kind of ['draft', 'sequel']) {
    assert.deepEqual(XD.buildMessages('P', { strategy: ARCH, kind, expertise: 'mixed' }), XD.buildMessages('P', { strategy: ARCH, kind }), kind);
  }
  for (const kind of ['draft', 'sequel', 'replyGuard']) {
    for (const expertise of [false, 'mixed']) {
      assert.deepEqual(XD.buildMessages('P', { strategy: null, kind, expertise }), XD.buildMessages('P', { strategy: null, kind }), `${kind} ${expertise}`);
    }
  }
});

test('系统规则 · 续写：关专业视角时与写稿相同地精简，第 5 条说「新增说明」、不提风格样本（续写没有样本）；开或不传时逐字不变', () => {
  const sys = (opts) => XD.buildMessages('P', Object.assign({ handle: 'ArchAsset', strategy: ARCH, kind: 'sequel' }, opts))[0].content;
  const def = sys({});
  assert.equal(sys({ expertise: true }), def);
  assert.match(def, /5\. 内容要贴合上面的账号战略：围绕核心赛道与目标受众/);
  assert.match(def, /创作者本人已发布的原帖】是创作者自己的帖子/);
  const off = sys({ expertise: false });
  assert.ok(off.includes(ST.summarizeForPrompt(ARCH, { expertise: false })));
  for (const re of [/身份与背景/, /住宅产品/, /目标受众：/, /内容要贴合上面的账号战略/, /风格样本/, /贴近账号/]) assert.doesNotMatch(off, re);
  assert.match(off, /5\. 本次不带入专业视角：按这个话题本身来写[^\n]*（创作者在新增说明里明确要求时除外）。守住上面的内容原则/);
  assert.match(off, /创作者本人已发布的原帖】是创作者自己的帖子/, '续写自己的规则 3 不变');
  assert.match(off, /贴近这个话题所在圈子常用/);
});

test('系统规则 · 评论区巡检：整批都没命中时精简并不带入；有的命中有的没命中时照常给战略、按每条的 Expertise 标注；不传时逐字不变', () => {
  const sys = (opts) => XD.buildMessages('P', Object.assign({ handle: 'ArchAsset', strategy: ARCH, kind: 'replyGuard' }, opts))[0].content;
  const def = sys({});
  assert.match(def, /5\. 回复草稿要符合上面账号战略中的回复原则与目标受众。risk 标注/);
  assert.match(def, /贴近账号核心赛道（建筑设计[^）]*）圈内常用的说法/);
  const off = sys({ expertise: false });
  assert.ok(off.includes(ST.summarizeForPrompt(ARCH, { expertise: false })));
  for (const re of [/身份与背景/, /住宅产品/, /目标受众：/, /贴近账号/]) assert.doesNotMatch(off, re);
  assert.match(off, /5\. 这批评论的原帖与评论都没有命中账号赛道，回复时不带入专业视角：按原帖与评论的话题本身接话，像普通人一样聊；不要提及或暗示账号的职业、专业背景、赛道或从业经历，也不要拿它们做类比或举例。回复要符合上面的回复原则。risk 标注只是供创作者自己筛选评论的建议/);
  assert.match(off, /6\. 每条回复用该评论原文的语言写[^\n]*贴近该评论话题所在圈子常用的说法/);
  const mixed = sys({ expertise: 'mixed' });
  assert.ok(mixed.includes(ST.summarizeForPrompt(ARCH)), '照常给完整战略');
  assert.match(mixed, /5\. 回复草稿要符合上面账号战略中的回复原则与目标受众。每条评论都标了 Expertise：on 的可以结合账号的专业视角；off 的按原帖与评论的话题本身接话，不要提及或暗示账号的职业/);
  assert.match(mixed, /贴近该评论话题所在圈子（Expertise 为 on 的可以用账号核心赛道（建筑设计[^）]*）圈内）常用的说法/);
});

test('巡检批量提示词：传了标注时每条加 Expertise: on/off 与一条规则，用词贴近评论话题所在圈子；不传时与原来逐字相同', () => {
  const candidates = [
    { id: '7', authorHandle: 'amy', authorName: 'Amy', text: 'peace and love to myself', parentText: LIFE },
    { id: '8', authorHandle: 'bob', authorName: 'Bob', text: '去化这么难，开发商怎么办', parentText: ESTATE },
  ];
  const base = { candidates, myHandle: 'ArchAsset', lang: 'zh', followCommentLanguage: true };
  const plain = RG.buildBatchReplyPrompt(base);
  assert.equal(RG.buildBatchReplyPrompt(Object.assign({}, base, { expertiseLabels: false, candidates: candidates.map((c) => Object.assign({ expertise: true }, c)) })), plain);
  assert.doesNotMatch(plain, /Expertise/);
  assert.match(plain, /贴近账号所在赛道圈内常用的说法/);
  const labeled = RG.buildBatchReplyPrompt(Object.assign({}, base, { expertiseLabels: true, candidates: [Object.assign({ expertise: false }, candidates[0]), Object.assign({ expertise: true }, candidates[1])] }));
  assert.match(labeled, /\[1\] id="7"[^\n]*\n  Root post: [^\n]*\n  Comment: peace and love to myself\n  Expertise: off/);
  assert.match(labeled, /\[2\] id="8"[^\n]*\n  Root post: [^\n]*\n  Comment: 去化这么难，开发商怎么办\n  Expertise: on/);
  assert.match(labeled, /每条评论都标了 Expertise（本地按原帖与评论是否命中账号赛道得出）：on——可以结合账号的专业视角；off——按原帖与评论的话题本身接话，不要提及或暗示账号的职业、专业背景、赛道或从业经历，也不要拿它们做类比。/);
  assert.match(labeled, /贴近该评论话题所在圈子常用的说法/);
  const en = RG.buildBatchReplyPrompt(Object.assign({}, base, { lang: 'en', expertiseLabels: true, candidates: [Object.assign({ expertise: false }, candidates[0])] }));
  assert.match(en, /Each item is marked Expertise \(from a local check of whether the root post or comment matches the account's tracks\)/);
  assert.match(en, /common in the community of that comment's topic/);
});

test('【输出语言与表达】：关专业视角时贴近话题所在圈子；默认（含续写、巡检单条重写）仍贴近账号赛道', () => {
  const out = XD.outputLanguage({ source: { text: LIFE } });
  const zh = (o) => XD.promptLanguage(out, 'zh', o).rule;
  const en = (o) => XD.promptLanguage(out, 'en', o).rule;
  assert.match(zh(), /贴近账号所在赛道圈内常用、惯用的表达与术语/);
  assert.equal(zh({ expertise: true }), zh());
  assert.match(zh({ expertise: false }), /贴近这个话题所在圈子常用、惯用的表达与术语，符合 X 的发帖习惯/);
  assert.doesNotMatch(zh({ expertise: false }), /账号所在赛道/);
  assert.match(en(), /the usual terms and phrasing of the account's niche/);
  assert.match(en({ expertise: false }), /the usual terms and phrasing of the community this topic belongs to/);
});

test('默认值跟随初筛：命中核心或延伸赛道为开，未命中为关；没有参考推文为开', () => {
  const screen = (text) => CJ.localScreen({ id: '1', text }, ARCH, {});
  assert.deepEqual(XD.expertiseDefault(screen(LIFE), true), { on: false, basis: 'screen', tracks: [] });
  assert.deepEqual(XD.expertiseDefault(screen(ESTATE), true), { on: true, basis: 'screen', tracks: ['房地产'] });
  assert.deepEqual(XD.expertiseDefault(null, false), { on: true, basis: 'free', tracks: [] });
  assert.deepEqual(XD.expertiseDefault(screen(LIFE), true, { topic: true }), { on: true, basis: 'topic', tracks: [] }, '选题由自己填：不看参考推文的初筛');
  assert.equal(XD.expertiseDefault(null, true).on, false, '有原推但没有初筛结果时为关');
  const dup = XD.expertiseDefault({ matchedTracks: [{ name: 'A', tier: 'core' }, { name: 'A', tier: 'extended' }, { name: 'B', tier: 'extended' }] }, true);
  assert.deepEqual(dup.tracks, ['A', 'B']);
});

test('开关显示：标签与悬停说明写明开关的作用、默认依据；手动切换写明默认值；没有默认值时不显示', () => {
  const on = XD.expertiseView({ on: true, basis: 'screen', tracks: ['房地产', '住宅产品'] }, null, 'zh');
  assert.equal(on.on, true);
  assert.equal(on.auto, true);
  assert.equal(on.label, '专业视角：开');
  assert.equal(on.title, '开：带入账号的身份背景、赛道与目标受众。这条推文的初筛命中赛道（房地产、住宅产品），默认打开。点一下切换，只对这次有效。');
  const off = XD.expertiseView({ on: false, basis: 'screen', tracks: [] }, undefined, 'zh');
  assert.equal(off.label, '专业视角：关');
  assert.equal(off.title, '关：不发送账号的身份背景、赛道与目标受众，按话题本身写。这条推文的初筛没有命中你的赛道，默认关闭。点一下切换，只对这次有效。');
  assert.match(XD.expertiseView({ on: true, basis: 'free', tracks: [] }, null, 'zh').title, /没有参考推文，默认打开。/);
  assert.match(XD.expertiseView({ on: true, basis: 'topic', tracks: [] }, null, 'zh').title, /选题由你自己填，参考推文只借结构，默认打开。/);
  assert.match(XD.expertiseView({ on: true, basis: 'topic', tracks: [] }, null, 'en').title, /You set the topic yourself and the post is only a structure reference, so on by default\./);
  const manual = XD.expertiseView({ on: false, basis: 'screen', tracks: [] }, true, 'zh');
  assert.deepEqual([manual.on, manual.auto, manual.defaultOn], [true, false, false]);
  assert.match(manual.title, /本次手动打开（默认为关）。/);
  assert.equal(XD.expertiseView({ on: true, basis: 'screen', tracks: ['X'] }, false, 'zh').on, false);
  const enV = XD.expertiseView({ on: false, basis: 'screen', tracks: [] }, null, 'en');
  assert.equal(enV.label, 'Expertise: off');
  assert.match(enV.title, /^Off: your background, tracks and target audience are not sent; drafts stay on the post's own topic\. Off by default: the post doesn't match your tracks\. Click to switch; it applies to this panel only\.$/);
  assert.equal(XD.expertiseView(null, true, 'zh'), null);
});

test('发送范围：关专业视角时写明只发内容原则；开或不传时照旧写账号战略摘要', () => {
  const eng = XD.pickEngine({ upstreamProvider: 'x-grok', xcosConfig: { enabled: true, ai: { enabled: true, mode: 'chatgpt' } } });
  const def = XD.sendScopeText(eng, 'post');
  assert.match(def, /写作设定和账号战略摘要；/);
  assert.equal(XD.sendScopeText(eng, 'post', { expertise: true }), def);
  for (const kind of ['post', 'reply']) {
    const t = XD.sendScopeText(eng, kind, { expertise: false });
    assert.match(t, /写作设定和账号战略里的内容原则（专业视角已关：不含身份背景、赛道与目标受众）；/);
    assert.doesNotMatch(t, /账号战略摘要/);
  }
  assert.match(XD.sendScopeText(eng, 'sequel', {}), /以及写作规则与账号战略摘要；/);
  assert.match(XD.sendScopeText(eng, 'sequel', { expertise: false }), /以及写作规则与账号战略里的内容原则（专业视角已关：不含身份背景、赛道与目标受众）；/);
  assert.match(XD.sendScopeText(eng, 'replyGuard', {}), /专业视角按本地初筛逐条决定：原帖与评论都没有命中你赛道的评论，回复时不带入；整批都没有命中时，账号战略只发送内容原则（不含身份背景、赛道与目标受众）。/);
});

test('草稿缓存：关专业视角生成的草稿单独缓存；开或不传时键与上游相同', () => {
  const base = { mode: 'post', voiceHandle: '', templateId: 'contrarian', idea: 'x', topic: '' };
  const k = C.buildDraftCacheKey(base);
  assert.equal(C.buildDraftCacheKey(Object.assign({}, base, { expertise: true })), k);
  assert.equal(C.buildDraftCacheKey(Object.assign({}, base, { expertise: false })), `${k}|x:off`);
  assert.equal(C.buildDraftCacheKey(Object.assign({}, base, { expertise: false })).split('|')[1], '', '第二段仍是分身（面板据此统计已缓存的分身）');
});

test('写稿面板：开关在小精灵设定右侧（同一行，转义、aria-pressed），不在思路方向里；生成后切换时提示重新生成；发送范围随开关；粗鄙流与没有开关时不显示', () => {
  globalThis.XP = Object.assign(globalThis.XP || {}, {
    xcosCoarse: XC, xcosDraft: XD,
    safety: { isLoaded: () => true, allows: () => false, getConfig: () => ({ enabled: true, ai: { enabled: true, mode: 'chatgpt' } }) },
  });
  V.setLang('zh');
  const m = V.buildModel(S.emptyAccount('asimogo'), Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh' }), Date.UTC(2026, 11, 22, 2, 0, 0));
  const SRC = { id: '1', authorHandle: 'sorenrio', text: LIFE };
  const offView = XD.expertiseView({ on: false, basis: 'screen', tracks: [] }, null, 'zh');
  const onView = XD.expertiseView({ on: true, basis: 'screen', tracks: ['<房地产>'] }, null, 'zh');
  const ui = (cp) => ({ copilot: Object.assign({ open: true, mode: 'post', source: SRC, templateId: 'contrarian' }, cp) });

  const pre = V.renderCopilotParts(m, ui({ expertiseView: offView }));
  assert.doesNotMatch(pre.ideaHtml, /cp-expertise/, '专业视角不属于思路方向');
  assert.match(pre.personaHtml, /^<div class="cp-persona-row"><button type="button" class="cp-persona-bar"[\s\S]*?<\/button><button type="button" class="cp-expertise" data-act="copilot-expertise" data-xcos-expertise="off" aria-pressed="false" title="关：不发送账号的身份背景、赛道与目标受众，按话题本身写。[^"]*">专业视角：关<\/button><\/div><div class="cp-persona-collapse/);
  assert.match(pre.mainHtml, /账号战略里的内容原则（专业视角已关/);
  const preOn = V.renderCopilotParts(m, ui({ expertiseView: onView }));
  assert.match(preOn.personaHtml, /class="cp-expertise on"[^>]*aria-pressed="true" title="[^"]*（&lt;房地产&gt;）/);
  assert.match(V.renderCopilotParts(m, ui({ expertiseView: offView, personaOpen: true })).personaHtml, /^<div class="cp-persona-row open">/);
  assert.match(preOn.mainHtml, /写作设定和账号战略摘要；/);

  // 生成后切换：与换写法相同，提示重新生成
  const gen = { generatedTemplateId: 'contrarian', drafts: ['草稿一', '草稿二'], angles: ['a', 'b'], draftIdx: 0, text: '草稿一' };
  const same = V.renderCopilotParts(m, ui(Object.assign({ expertiseView: offView, generatedExpertise: false }, gen)));
  assert.doesNotMatch(same.headHtml, /cp-tpl-pending/);
  const switched = V.renderCopilotParts(m, ui(Object.assign({ expertiseView: onView, generatedExpertise: false }, gen)));
  assert.match(switched.headHtml, /<span class="cp-tpl-pending-txt">已打开专业视角，点击重新生成<\/span>/);
  const switchedOff = V.renderCopilotParts(m, ui(Object.assign({ expertiseView: offView, generatedExpertise: true }, gen)));
  assert.match(switchedOff.headHtml, /已关闭专业视角，点击重新生成/);
  const legacy = V.renderCopilotParts(m, ui(Object.assign({ expertiseView: offView, generatedExpertise: null }, gen)));
  assert.doesNotMatch(legacy.headHtml, /cp-tpl-pending/, '生成时没有开关（上游引擎）不提示');

  // 没有开关（上游引擎、未配置战略）：小精灵设定与原来相同；粗鄙流：不显示
  const none = V.renderCopilotParts(m, ui({}));
  assert.match(none.personaHtml, /^<button type="button" class="cp-persona-bar"/);
  assert.doesNotMatch(none.personaHtml + none.ideaHtml, /cp-expertise|cp-persona-row/);
  const coarse = V.renderCopilotParts(m, ui({ expertiseView: offView, templateId: XC.STYLE_ID, coarse: XC.initialState() }));
  assert.doesNotMatch(coarse.personaHtml + coarse.ideaHtml, /cp-expertise/);
});

test('接线：只在点击生成的写稿请求里带上开关；开关只存在面板状态里，不保存为设置；默认值用与徽章相同的初筛', () => {
  const main = read('src/content/main.js');
  const cos = read('src/content/creator-os.js');
  // 生成：开关传给提示词的语言一节与 X Creator OS 网关
  assert.match(main, /const expView = copilotExpertise\(cp\);\n\s+cp\.generatedExpertise = expView \? expView\.on : null;/);
  assert.match(main, /outputLang: outLang \? XD\.promptLanguage\(outLang, lang, \{ expertise: cp\.generatedExpertise !== false \}\) : null,\n\s+recommend: recOn,/);
  assert.match(main, /const res = await callCopilotAi\(prompt, \{\n\s+xcosExpertise: cp\.generatedExpertise === false \? false : undefined,/);
  // 从爆款拆解进入：选题由自己填，默认打开
  assert.match(main, /const ownTopic = !isCopilotReply\(cp\) && Boolean\(cp\.fromBreakdown\) && !cp\.freeWrite;\n\s+const def = ownTopic \? xcosCall\('expertiseDefault', null, \{ topic: true \}\) : xcosCall\('expertiseDefault', copilotLangSource\(cp\)\);/);
  // 评论区巡检：原帖加评论按初筛逐条标注；整批都没命中为 false，混合为 'mixed'；单条重写同样判断
  const rgf = main.slice(main.indexOf('function rgExpertiseFor(c)'), main.indexOf('function rgExpertiseFor(c)') + 500);
  assert.match(rgf, /if \(!eng \|\| eng\.id !== 'xcos'\) return null;/);
  assert.match(rgf, /\[c\.parentText, c\.text \|\| c\.translatedText\]/);
  assert.match(main, /const exMode = !exLabeled \? undefined : \(exFlags\.every\(\(f\) => !f\) \? false : \(exFlags\.some\(\(f\) => !f\) \? 'mixed' : undefined\)\);/);
  assert.match(main, /expertiseLabels: exLabeled,\n\s+addLine: xcosWritingOn\(\),\n\s+\}\);\n\s+const aiRes = await callCopilotAi\(prompt, \{ xcosKind: 'replyGuard', xcosExpertise: exMode, timeoutMs: 55000 \}\);/);
  assert.match(main, /const rgEx = rgExpertiseFor\(target\);[\s\S]{0,500}outputLang: outLang \? XD\.promptLanguage\(outLang, lang, \{ expertise: rgEx !== false \}\) : null,\n\s+addLine: xcosWritingOn\(\),\n\s+\}\);\n\s+const res = await callCopilotAi\(prompt, \{ xcosExpertise: rgEx === false \? false : undefined, timeoutMs: 45000 \}\);/);
  // 续写：host 提供开关与带参数的输出语言
  assert.match(main, /outputLang: \(source, o\) => \{[\s\S]{0,200}XD\.promptLanguage\(out, V\.resolveLang\(settings && settings\.lang\), o\)/);
  assert.match(main, /expertise: \(\) => \{\n\s+const v = ui\.copilot && ui\.copilot\.mode === 'sequel' \? copilotExpertise\(ui\.copilot\) : null;/);
  // 小精灵设定展开 / 收起时同步那一行
  assert.match(main, /if \(row\) row\.classList\.toggle\('open', nextOpen\);/);
  // 点击：只改面板状态，不调用模型、不保存设置
  const h = main.slice(main.indexOf("act === 'copilot-expertise'"), main.indexOf("act === 'copilot-start' || act === 'copilot-tpl-regen'"));
  assert.ok(h.length > 0 && h.length < 800, h.length);
  assert.match(h, /ui\.copilot\.expertise = !cur\.on;/);
  assert.doesNotMatch(h, /saveSettings|generateCopilotDraft|callCopilotAi/);
  // 只在 X Creator OS 引擎、非粗鄙流时有开关
  const fn = main.slice(main.indexOf('function copilotExpertise(cp)'), main.indexOf('function copilotExpertise(cp)') + 600);
  assert.match(fn, /if \(XC && cp\.templateId === XC\.STYLE_ID\) return null;/);
  assert.match(fn, /if \(!eng \|\| eng\.id !== 'xcos'\) return null;/);
  assert.match(fn, /xcosCall\('expertiseDefault', copilotLangSource\(cp\)\)/);
  // 网关：只在 false 时传 expertise；默认值与徽章相同用 localScreen，X Creator OS 关闭或没有战略时为 null
  assert.match(cos, /const ex = opts && opts\.xcosExpertise;\n\s+const messages = XD\.buildMessages\(prompt, \{ handle, strategy, kind, expertise: ex === false \|\| ex === 'mixed' \? ex : undefined \}\);/);
  const d = cos.slice(cos.indexOf('expertiseDefault: (src, o) =>'), cos.indexOf('expertiseDefault: (src, o) =>') + 600);
  assert.match(d, /if \(!enabled\(\) \|\| !strategy\) return null;\n\s+if \(o && o\.topic\) return XD\.expertiseDefault\(null, false, \{ topic: true \}\);/);
  assert.match(d, /CJ\.localScreen\(facts, strategy, \{ now: Date\.now\(\) \}\)/);
  // 每次打开面板都从默认开始
  assert.equal((main.match(/expertise: null,\n\s+generatedExpertise: null,/g) || []).length, 3);
  // 粗鄙流生成时清掉，避免粗鄙流草稿按上一次的开关缓存后切回时找不到
  assert.equal((main.match(/cp\.generatedTemplateId = XC\.STYLE_ID;\n\s+cp\.generatedExpertise = null;/g) || []).length, 2);
});

/* ---------- 续写：开关（默认跟随原帖的初筛）在「请 AI 协助」上方，点击时带上 ---------- */

function sequelEnv(expertise) {
  const posts = [
    { id: '1870000000000000001', kind: 'post', createdAt: Date.UTC(2026, 11, 1), text: LIFE },
    { id: '1870000000000000002', kind: 'post', createdAt: Date.UTC(2026, 11, 2), text: ESTATE },
  ];
  const env = { ui: {}, calls: [], langs: [] };
  const host = {
    getHandle: () => 'ArchAsset',
    getAcct: () => ({ handle: 'ArchAsset', posts }),
    getUi: () => env.ui,
    render: () => {},
    lang: () => 'zh',
    enabled: () => true,
    callAi: (prompt, opt) => { env.calls.push(opt); return Promise.resolve({ ok: false, error: 'x' }); },
    outputLang: (source, o) => { env.langs.push(o); return null; },
    sendOp: () => Promise.resolve({ ok: true }),
    loadState: () => Promise.resolve(null),
  };
  if (expertise !== undefined) host.expertise = () => expertise;
  env.ctl = SQ.createController(host);
  env.posts = posts;
  return env;
}

test('续写 · 请 AI 协助：开关为关时带上 xcosExpertise: false 与语言一节的 expertise: false；开或没有开关时照旧', async () => {
  for (const [ex, wantOpt, wantLang] of [[false, false, false], [true, undefined, true], [null, undefined, true], [undefined, undefined, true]]) {
    const env = sequelEnv(ex);
    env.ctl.open(env.posts[0].id);
    await new Promise((r) => setImmediate(r));
    await env.ctl.onAction('seq-value', { v: 'qa' });
    await env.ctl.onAction('seq-ai', {});
    assert.equal(env.calls.length, 1, String(ex));
    assert.equal(env.calls[0].xcosKind, 'sequel');
    assert.equal(env.calls[0].xcosExpertise, wantOpt, String(ex));
    assert.deepEqual(env.langs[0], { expertise: wantLang }, String(ex));
  }
});

test('续写 · 换原帖时开关回到默认；面板渲染：开关在发送内容下方，发送范围随开关；没有开关时不显示', async () => {
  const env = sequelEnv(false);
  env.ctl.openHome();
  await new Promise((r) => setImmediate(r));
  env.ui.copilot.expertise = true;
  env.ctl.onInput({ dataset: { seqField: 'lookup' }, value: `https://x.com/ArchAsset/status/${env.posts[1].id}` });
  await env.ctl.onAction('seq-lookup', {});
  assert.equal(env.ui.copilot.sequel.parentId, env.posts[1].id);
  assert.equal(env.ui.copilot.expertise, null, '换了原帖：回到默认');
  assert.equal(env.ui.copilot.source.text, ESTATE, '默认值按新原帖算');

  await env.ctl.onAction('seq-value', { v: 'qa' });
  const notes = [];
  const render = (expertiseView) => {
    env.ui.copilot.expertiseView = expertiseView;
    const parts = GV.renderSequelParts({ allPosts: env.posts, tz: 'UTC', settings: {} }, env.ui, { lang: 'zh', engineNote: (k, extra) => { notes.push([k, extra]); return '<i data-note></i>'; } });
    return parts.mainHtml;
  };
  const html = render(XD.expertiseView({ on: false, basis: 'screen', tracks: [] }, null, 'zh'));
  assert.match(html, /<div class="seq-scope" data-seq-scope>[^<]*<\/div>\s*<div class="seq-expertise"><button type="button" class="cp-expertise" data-act="copilot-expertise" data-xcos-expertise="off" aria-pressed="false" title="[^"]*">专业视角：关<\/button><\/div>\s*<i data-note><\/i>/);
  assert.deepEqual(notes.pop(), ['sequel', { expertise: false }]);
  assert.match(render(XD.expertiseView({ on: true, basis: 'screen', tracks: ['房地产'] }, null, 'zh')), /class="cp-expertise on"/);
  assert.deepEqual(notes.pop(), ['sequel', { expertise: true }]);
  assert.doesNotMatch(render(null), /cp-expertise|seq-expertise/);
  assert.deepEqual(notes.pop(), ['sequel', {}]);
});
