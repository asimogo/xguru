'use strict';

/*
 * 使用反馈：「帮我写稿 / 帮我评价」等写作功能的生成结果以原推的语言为准（原推是英文就写英文），
 * 并要求用该语言在 X 上、账号赛道圈内地道的说法（写稿面板关掉「专业视角」时为话题所在的圈子）。X Creator OS 开启时生效；关闭时上游照旧按界面语言。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const XD = require('../src/core/xcos-draft.js');
const XC = require('../src/core/xcos-coarse.js');
const ST = require('../src/core/strategy.js');
const C = require('../src/core/copilot.js');
const RG = require('../src/core/reply-guard.js');
const S = require('../src/core/store.js');
const V = require('../src/content/view.js');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const EN = 'Just shipped an AI agent that triages support tickets. Here is what broke first.';
const ZH_HANS = '今天把 AI 接进了物业管理系统，结果发现最难的是数据清洗';
const ZH_HANT = '今天把 AI 接進了物業管理系統，結果發現最難的是資料清洗';

test('原推语言：英文、繁简中文、中英混用、X 标注的其他语言、日文；链接与 @提及不算；页面显示 X 翻译时用原文', () => {
  const lang = (text, extra) => XD.sourceLanguage(Object.assign({ text }, extra || {}));
  assert.deepEqual(lang(EN), { id: 'en', mixed: false });
  assert.deepEqual(lang(ZH_HANS), { id: 'zh-Hans', mixed: false });
  assert.deepEqual(lang(ZH_HANT), { id: 'zh-Hant', mixed: false });
  assert.deepEqual(lang('用 Claude Code 写了一个 SaaS dashboard，MRR tracking 和 churn analysis 都搞定了 workflow automation'), { id: 'zh-Hans', mixed: true });
  // 本地只能认出「英文」的拉丁字母语言，用 X 的语言标注（页面元素的 lang、接口的 lang 或翻译的源语言）
  assert.deepEqual(lang('Hoy lanzamos una nueva versión del producto', { lang: 'es' }), { id: 'es', mixed: false });
  assert.deepEqual(lang('Hoy lanzamos una nueva versión', { sourceLang: 'es' }), { id: 'es', mixed: false });
  assert.deepEqual(lang('Apa kabar semua', { lang: 'in' }), { id: 'id', mixed: false }, 'X 的旧代码 in → id');
  assert.deepEqual(lang('今日は新しいプロダクトをリリースしました'), { id: 'ja', mixed: false });
  assert.deepEqual(lang('東京の天気', { lang: 'ja' }), { id: 'ja', mixed: false });
  // 有文字但判断不出：交给模型「与原推相同的语言」
  assert.deepEqual(lang('Сегодня мы запустили новый продукт'), { id: 'und', mixed: false });
  // 只有链接、@提及、表情：没有可跟随的语言
  assert.equal(lang('🔥🔥 https://t.co/abc'), null);
  assert.equal(lang('@elonmusk 🔥', { lang: 'qme' }), null);
  assert.equal(lang(''), null);
  // 页面显示的是 X 的翻译（与缓存译文相同）：用缓存的原文
  assert.deepEqual(lang('今天天气不错，出去走走', { originalText: 'Nice weather today, going out', translatedText: '今天天气不错，出去走走' }), { id: 'en', mixed: false });
  assert.equal(XD.originalText({ text: '页面正文', originalText: 'cached', translatedText: '' }), '页面正文', '没有译文时用页面正文');
  // X 的语言标注规范化
  assert.equal(XD.normLangHint('zh-TW'), 'zh-Hant');
  assert.equal(XD.normLangHint('zh-cn'), 'zh-Hans');
  assert.equal(XD.normLangHint('und'), '');
  assert.equal(XD.normLangHint('qht'), '');
  assert.equal(XD.normLangHint('iw'), 'he');
  assert.equal(XD.normLangHint('<script>'), '');
});

test('输出语言：有原推时跟随原推；没有原推时用账号主要语言，再没有用界面语言；中文按账号的繁简', () => {
  const out = (o) => XD.outputLanguage(o);
  assert.deepEqual(out({ source: { text: EN }, primaryLanguage: 'zh-Hant', uiLang: 'zh' }), { id: 'en', from: 'source', mixed: false, reply: false });
  assert.deepEqual(out({ source: { text: EN }, reply: true, uiLang: 'zh' }), { id: 'en', from: 'source', mixed: false, reply: true });
  // 中文原推：账号主要语言是繁体（觀筑先生预设）时写繁体；账号主要语言是英文时跟随原推的简繁
  assert.equal(out({ source: { text: ZH_HANS }, primaryLanguage: 'zh-Hant' }).id, 'zh-Hant');
  assert.equal(out({ source: { text: ZH_HANS }, primaryLanguage: 'en' }).id, 'zh-Hans');
  assert.equal(out({ source: { text: ZH_HANT } }).id, 'zh-Hant');
  // 没有原推（自由写作）或只有表情链接
  assert.deepEqual(out({ source: null, primaryLanguage: 'en', uiLang: 'zh' }), { id: 'en', from: 'account', mixed: false, reply: false });
  assert.deepEqual(out({ source: { text: '🔥 https://t.co/x' }, primaryLanguage: 'zh-Hant' }), { id: 'zh-Hant', from: 'account', mixed: false, reply: false });
  assert.deepEqual(out({ source: null, uiLang: 'zh' }), { id: 'zh', from: 'ui', mixed: false, reply: false });
  assert.deepEqual(out({ source: null, uiLang: 'en' }), { id: 'en', from: 'ui', mixed: false, reply: false });
  assert.equal(out({ source: null, primaryLanguage: 'fr', uiLang: 'zh' }).from, 'ui', '只接受账号战略里的语言');
  // 面板显示
  assert.deepEqual(XD.outputLanguageLabel(out({ source: { text: EN } }), 'zh'), { label: '输出：英文', title: '草稿用英文写（跟随原推）。要换语言，可在「语言」一行选择，或在思路方向里写明。' });
  assert.equal(XD.outputLanguageLabel(out({ source: { text: EN }, reply: true }), 'zh').title, '草稿用英文写（跟随要回复的推文）。要换语言，可在「语言」一行选择，或在思路方向里写明。');
  assert.equal(XD.outputLanguageLabel(out({ source: null, primaryLanguage: 'en' }), 'en').label, 'Output: English');
  assert.match(XD.outputLanguageLabel(out({ source: { text: '用 Claude Code 写了一个 SaaS dashboard，MRR tracking 和 churn analysis 都搞定了 workflow automation' } }), 'zh').title, /原推中英混用/);
  assert.equal(XD.outputLanguageLabel({ id: '"><img>' }, 'zh'), null, '无效的输出语言不显示');
  assert.equal(XD.normalizeOutputLanguage({ id: 'en', from: 'evil' }).from, 'source');
});

test('写稿提示词：传入输出语言时，候选语言、原文素材与【输出语言与表达】一节都按原推；不传时与上游相同', () => {
  const src = { id: '1', authorHandle: 'foo', text: EN, translatedText: '刚发布了一个 AI 代理', translatedLang: 'zh' };
  const base = { sourceTweet: src, mode: 'post', templateId: '', lang: 'zh', dna: { samples: [], avgLen: 120 } };
  // 上游原样：中文界面写中文候选，素材用 X 的中文翻译
  const up = C.buildDraftPrompt(base);
  assert.match(up, /起草 3 条可直接发布到 X 的中文短帖候选/);
  assert.match(up, /刚发布了一个 AI 代理/);
  assert.ok(!up.includes(EN));
  assert.ok(!up.includes('【输出语言与表达'));

  const pl = XD.promptLanguage(XD.outputLanguage({ source: src }), 'zh');
  assert.deepEqual([pl.id, pl.zh, pl.en, pl.family], ['en', '英文', 'English', 'en']);
  const p = C.buildDraftPrompt(Object.assign({}, base, { outputLang: pl }));
  assert.match(p, /起草 3 条可直接发布到 X 的英文短帖候选/);
  assert.ok(p.includes(EN), '素材为原文');
  assert.ok(!p.includes('刚发布了一个 AI 代理'), '不用 X 的翻译');
  assert.match(p, /【输出语言与表达（优先于上文模板、样本与分身说明里出现的语言要求）】\n- 草稿正文用英文写：与参考原推相同。/);
  assert.match(p, /用英文在 X 上地道的说法：贴近账号所在赛道圈内常用、惯用的表达与术语，符合 X 的发帖习惯/);
  assert.match(p, /不要逐字翻译，不要翻译腔/);
  assert.match(p, /思路方向本身用什么语言写，不代表输出语言/);
  assert.match(p, /「WHY:」与「ANGLE:」后的说明用中文写（给创作者看）；代码块里只放英文正文/);
  assert.match(p, /请用真实、口语化、像一线创作者在 X 上聊天的英文表达/);
  assert.ok(p.indexOf('【输出语言与表达') < p.indexOf('【硬性写作边界】'));

  // 小精灵设定仍是最高优先级，排在语言一节之后
  const withPersona = C.buildDraftPrompt(Object.assign({}, base, { outputLang: pl, customPrompt: '一律用繁體中文' }));
  assert.ok(withPersona.indexOf('【输出语言与表达') < withPersona.indexOf('【用户自定义小精灵设定'));

  // 回复：要回复的推文与原帖上下文都用原文
  const rsrc = Object.assign({}, src, { isReply: true, threadContext: [{ authorHandle: 'bar', text: 'Original root post in English', translatedText: '英文原帖', translatedLang: 'zh' }] });
  const rpl = XD.promptLanguage(XD.outputLanguage({ source: rsrc, reply: true }), 'zh');
  const r = C.buildDraftPrompt({ sourceTweet: rsrc, mode: 'reply', lang: 'zh', outputLang: rpl, dna: { samples: [] } });
  assert.match(r, /可直接发出的英文回复候选/);
  assert.match(r, /原帖（@bar）：Original root post in English/);
  assert.match(r, /草稿正文用英文写：与要回复的推文相同/);
  assert.ok(!r.includes('英文原帖'));

  // 英文界面、中文原推：英文写的一节，正文用繁体中文
  const zpl = XD.promptLanguage(XD.outputLanguage({ source: { text: ZH_HANS }, primaryLanguage: 'zh-Hant' }), 'en');
  const e = C.buildDraftPrompt({ sourceTweet: { text: ZH_HANS }, mode: 'post', lang: 'en', outputLang: zpl, dna: { samples: [] } });
  assert.match(e, /\[Output Language & Voice[^\]]*\]\n- Write the post body in Traditional Chinese: the same language as the source post\./);
  assert.match(e, /Write the WHY: and ANGLE: notes in English for the creator; put only the Traditional Chinese body inside the code blocks/);

  // 写作分身跨语言：分身以中文为主、输出英文
  const voice = { mode: 'benchmark', handle: 'zhwriter', name: 'ZH', samples: [{ text: '样本' }], detectedLang: 'zh', avgLen: 100 };
  const v = C.buildDraftPrompt(Object.assign({}, base, { outputLang: pl, voice }));
  assert.match(v, /@zhwriter 的原帖以中文为主，请你吸收其叙事结构、逻辑拆解方式与节奏感，但最终必须用自然地道的英文输出/);
  const vUp = C.buildDraftPrompt(Object.assign({}, base, { voice: Object.assign({}, voice, { detectedLang: 'en' }) }));
  assert.match(vUp, /以英文为主[\s\S]*最终必须用自然地道的中文输出/, '不传输出语言时上游的跨语言说明不变');
});

test('X Creator OS 系统规则：写稿与评论区巡检要求按原推语言写、用账号赛道圈内地道的说法；拆解、风格卡、爆款公式不加', () => {
  const st = ST.validateStrategy(Object.assign(ST.createEmptyStrategy('asimogo'), {
    accountName: 'ASIMO', primaryLanguage: 'en', coreTracks: [{ id: 'ai', name: 'AI 及 AI 应用', keywords: ['AI'] }],
  })).value;
  const sys = (kind, strategy) => XD.buildMessages('P', { handle: 'asimogo', strategy, kind })[0].content;
  assert.match(sys('draft', st), /6\. 草稿用什么语言写，按用户消息中的要求（有【输出语言与表达】时以它为准）。无论用哪种语言，都要用 X 上地道的说法：贴近账号核心赛道（AI 及 AI 应用）圈内常用、惯用的表达与术语/);
  assert.match(sys('draft', null), /贴近账号所在赛道圈内常用/);
  assert.match(sys('replyGuard', st), /6\. 每条回复用该评论原文的语言写（不是界面语言，也不是 X 翻译后的语言）[\s\S]*贴近账号核心赛道（AI 及 AI 应用）圈内常用的说法/);
  for (const k of ['breakdown', 'styleCard', 'topFormula']) assert.ok(!/\n6\. /.test(sys(k, st)), k);
});

test('评论区巡检：X Creator OS 开启时评论给原文、回复跟随每条评论的语言；关闭时与上游相同', () => {
  const candidates = [{ id: '9', authorHandle: 'amy', authorName: 'Amy', text: 'Does this work with Notion?', translatedText: '这能和 Notion 一起用吗？', parentText: '我的新工具' }];
  const up = RG.buildBatchReplyPrompt({ candidates, myHandle: 'asimogo', lang: 'zh' });
  assert.match(up, /Comment: 这能和 Notion 一起用吗？/);
  assert.ok(!up.includes('回复的语言以评论原文为准'));
  const p = RG.buildBatchReplyPrompt({ candidates, myHandle: 'asimogo', lang: 'zh', followCommentLanguage: true });
  assert.match(p, /Comment: Does this work with Notion\?/);
  assert.match(p, /回复的语言以评论原文为准（不是界面语言）；用该语言在 X 上地道的口语，贴近账号所在赛道圈内常用的说法，不要翻译腔/);
  const pe = RG.buildBatchReplyPrompt({ candidates, myHandle: 'asimogo', lang: 'en', followCommentLanguage: true });
  assert.match(pe, /Reply in the language of the original comment text \(not the interface language\)/);
});

test('粗鄙流：语言默认「跟随原推」，按 X Creator OS 判断的语言写；非中文时按该语言的 X 习惯，不直译中文的梗', () => {
  const u = (req) => XC.buildMessages(Object.assign({ task: 'original', topic: 't' }, req))[1].content;
  const en = XD.outputLanguage({ source: { text: EN } });
  const msg = u({ source: { text: EN }, outputLang: en });
  assert.match(msg, /【语言】英文（跟随参考原推；创作者在思路方向里明确要求其他语言时，服从创作者）。/);
  assert.match(msg, /用英文写正文时，按该语言母语者在 X 上的俚语、梗、粗口与讽刺习惯来写，不要把中文的梗、粗口和示例直译/);
  assert.match(msg, /角度标题与理由、factCheckNotes 仍用中文写/);
  assert.match(msg, /用英文在 X 上地道的口语、俚语与说法；不要翻译腔。/);
  assert.match(u({ task: 'reply', source: { text: EN }, outputLang: XD.outputLanguage({ source: { text: EN }, reply: true }) }), /【语言】英文（跟随要回复的推文；/);
  // 中文：按账号的繁简；判断不出简繁时用规范默认的繁体；不加非中文的说明
  const zh = u({ source: { text: ZH_HANS }, outputLang: XD.outputLanguage({ source: { text: ZH_HANS }, primaryLanguage: 'zh-Hant' }) });
  assert.match(zh, /【语言】繁体中文（跟随参考原推；/);
  assert.ok(!zh.includes('母语者在 X 上的俚语'));
  assert.match(u({ outputLang: { id: 'zh', from: 'ui' } }), /【语言】繁体中文（没有参考原推，按界面语言；/);
  assert.match(u({ outputLang: { id: 'en', from: 'account' } }), /【语言】英文（没有参考原推，按账号的主要语言；/);
  assert.match(u({ outputLang: { id: 'zh-Hans', from: 'source', mixed: true } }), /原推中英混用：可以像原推一样保留常用的英文术语/);
  // 选了繁体 / 简体时不看输出语言；无效的输出语言被丢弃
  assert.match(u({ lang: 'zh-Hans', outputLang: en }), /【语言】简体中文（/);
  assert.equal(XC.normalizeRequest({ lang: 'zh-Hant', outputLang: en }).outputLang, null);
  assert.equal(XC.normalizeRequest({ outputLang: { id: 'x"y' } }).outputLang, null);
  // 结果与采用记录带上实际输出语言
  const r = XC.parseResult(JSON.stringify({ intensity: 3, draft: 'D' }), { task: 'original', outputLang: en });
  assert.equal(r.ok, true);
  assert.equal(r.result.request.outputLang, 'en');
  const meta = XC.adoptMeta(r.result, {});
  assert.equal(meta.lang, 'auto');
  assert.equal(meta.outputLang, 'en');
  assert.equal(meta.promptVersion, 'coarse_satire@3.2.0');
});

test('写稿面板：「语言」一行在小精灵设定上方（转义），思路方向旁不再显示；粗鄙流的「跟随原推」带上判断出的语言', () => {
  globalThis.XP = Object.assign(globalThis.XP || {}, {
    xcosCoarse: XC, xcosDraft: XD,
    safety: { isLoaded: () => true, allows: () => false, getConfig: () => ({ enabled: true, ai: { enabled: true, mode: 'chatgpt' } }) },
  });
  V.setLang('zh');
  const m = V.buildModel(S.emptyAccount('asimogo'), Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh' }), Date.UTC(2026, 11, 21, 2, 0, 0));
  const ui = (cp) => ({ copilot: Object.assign({ open: true, mode: 'post', source: { id: 's', authorHandle: 'foo', text: EN }, drafts: [], draftIdx: 0 }, cp) });
  const auto = XD.outputLanguage({ source: { text: EN } });
  const parts = V.renderCopilotParts(m, ui({ outLang: XD.outputLanguageChoices(auto, null, 'zh') }));
  assert.ok(!/cp-out-lang|data-xcos-out-lang/.test(parts.ideaHtml), '思路方向旁不再显示输出语言');
  const p = parts.personaHtml;
  assert.match(p, /^<div class="cp-co-seg cp-lang-seg" role="group" aria-label="输出语言" data-xcos-out-lang="auto"><span class="cp-co-k">语言<\/span>/);
  assert.match(p, /data-act="copilot-lang" data-v="auto" aria-pressed="true" title="默认。草稿用英文写（跟随原推）。要换语言，可在「语言」一行选择，或在思路方向里写明。">跟随原推 · English<\/button>/);
  assert.match(p, /data-act="copilot-lang" data-v="zh-Hant" aria-pressed="false" title="繁体中文">繁體<\/button>/);
  assert.match(p, /data-v="zh-Hans"[^>]*>简体<\/button>/);
  assert.match(p, /data-v="en"[^>]*>English<\/button>/);
  assert.ok(p.indexOf('cp-lang-seg') < p.indexOf('cp-persona-bar'), '在小精灵设定上方');
  // 选了简体
  const picked = V.renderCopilotParts(m, ui({ outLang: XD.outputLanguageChoices(auto, 'zh-Hans', 'zh') })).personaHtml;
  assert.match(picked, /data-xcos-out-lang="zh-Hans"/);
  assert.match(picked, /data-v="zh-Hans" aria-pressed="true"/);
  assert.match(picked, /data-v="auto" aria-pressed="false"/);
  assert.ok(!/cp-lang-seg/.test(V.renderCopilotParts(m, ui({})).personaHtml), '没有输出语言（X Creator OS 关闭）时不显示');
  const evil = V.renderCopilotParts(m, ui({ outLang: { pick: 'auto', options: [{ v: '"><i>', label: '<b>x</b>', title: '"><img src=x>', on: true }] } })).personaHtml;
  assert.ok(!evil.includes('<b>x</b>') && !evil.includes('"><img') && !evil.includes('"><i>'));
  // 粗鄙流：不显示「语言」一行，自己的「跟随原推」带上判断出的语言
  const coarseParts = V.renderCopilotParts(m, ui({ templateId: XC.STYLE_ID, coarse: XC.initialState(), outLang: XD.outputLanguageChoices(auto, 'zh-Hans', 'zh') }));
  assert.equal(coarseParts.personaHtml, '');
  assert.match(coarseParts.headHtml, /data-k="lang" data-v="auto" aria-pressed="true" title="默认。草稿用英文写（跟随原推）[^"]*"[^>]*>跟随原推 · English</);
  assert.match(coarseParts.headHtml, /data-k="lang" data-v="zh-Hant" aria-pressed="false"/);
  // 没有语言数据时粗鄙流照旧
  const coarse = V.renderCopilotParts(m, ui({ templateId: XC.STYLE_ID, coarse: XC.initialState() })).headHtml;
  assert.match(coarse, /data-k="lang" data-v="auto" aria-pressed="true" title="默认：与原推（回复时为要回复的推文）相同的语言[^"]*"[^>]*>跟随原推</);
});

test('写稿面板「语言」一行：默认跟随原推，可选繁体 / 简体 / English；选定后提示词写明是创作者选定的', () => {
  const src = XD.outputLanguage({ source: { text: EN } });
  const acct = XD.outputLanguage({ source: null, primaryLanguage: 'zh-Hant' });
  const ui = XD.outputLanguage({ source: null, uiLang: 'en' });
  const reply = XD.outputLanguage({ source: { text: EN }, reply: true });
  const labels = (a, u) => XD.outputLanguageChoices(a, null, u).options.map((o) => o.label);
  assert.deepEqual(labels(src, 'zh'), ['跟随原推 · English', '繁體', '简体', 'English']);
  assert.deepEqual(labels(acct, 'zh'), ['账号语言 · 繁體', '繁體', '简体', 'English']);
  assert.deepEqual(labels(reply, 'zh'), ['跟随原推 · English', '繁體', '简体', 'English']);
  assert.match(XD.outputLanguageChoices(reply, null, 'zh').options[0].title, /跟随要回复的推文/);
  assert.deepEqual(labels(XD.outputLanguage({ source: { text: 'これは日本語の投稿です。今日はとても良い天気ですね。' } }), 'zh')[0], '跟随原推 · 日本語');
  assert.deepEqual(labels(ui, 'en'), ['UI · English', '繁體', '简体', 'English']);
  assert.deepEqual(labels(src, 'en'), ['Source · English', '繁體', '简体', 'English']);
  assert.deepEqual(labels(acct, 'en'), ['Account · 繁體', '繁體', '简体', 'English']);
  assert.equal(labels({ id: 'und', from: 'source' }, 'zh')[0], '跟随原推');
  assert.equal(labels({ id: 'fr', from: 'source' }, 'en')[0], 'Source · French');
  assert.equal(XD.outputLanguageChoices(src, null, 'en').options[0].title, 'Default. Drafts are written in English (follows the source post). To use another language, pick one in the Language row or say so in your direction.');
  // 选定：只接受这几个，其他当默认
  assert.equal(XD.outputLanguageChoices(src, 'en', 'zh').pick, 'en');
  assert.equal(XD.outputLanguageChoices(src, 'auto', 'zh').pick, 'auto');
  assert.equal(XD.outputLanguageChoices(src, 'ja', 'zh').pick, 'auto');
  assert.equal(XD.outputLanguageChoices(src, '"><img>', 'zh').pick, 'auto');
  assert.deepEqual(XD.LANG_PICKS, ['auto', 'zh-Hant', 'zh-Hans', 'en']);
  assert.equal(XD.normalizeLangPick('auto'), null);
  assert.equal(XD.normalizeLangPick('zh-Hant'), 'zh-Hant');
  assert.equal(XD.outputLanguageChoices(null, 'en', 'zh'), null, 'X Creator OS 关闭（没有输出语言）时不显示');
  // applyLangPick：默认原样，选定时 from 为 pick，保留回复标记
  assert.deepEqual(XD.applyLangPick(src, null), XD.normalizeOutputLanguage(src));
  assert.deepEqual(XD.applyLangPick(reply, 'zh-Hans'), { id: 'zh-Hans', from: 'pick', mixed: false, reply: true });
  assert.equal(XD.applyLangPick(null, 'en'), null);
  assert.equal(XD.normalizeOutputLanguage({ id: 'en', from: 'pick' }).from, 'pick');
  // 提示词
  const zh = XD.promptLanguage(XD.applyLangPick(src, 'zh-Hant'), 'zh');
  assert.equal(zh.id, 'zh-Hant');
  assert.match(zh.rule, /- 草稿正文用繁体中文写：创作者在面板上选定。/);
  const en = XD.promptLanguage(XD.applyLangPick(src, 'en'), 'en');
  assert.match(en.rule, /- Write the post body in English: the language the creator picked in the panel\./);
  assert.match(XD.outputLanguageLabel(XD.applyLangPick(src, 'zh-Hans'), 'zh').title, /草稿用简体中文写（你选定的）/);
  // 写稿提示词：候选语言按选定
  const p = C.buildDraftPrompt({ sourceTweet: { id: '1', text: EN }, mode: 'post', templateId: '', lang: 'zh', dna: { samples: [], avgLen: 120 }, outputLang: XD.promptLanguage(XD.applyLangPick(src, 'zh-Hans'), 'zh') });
  assert.match(p, /简体中文/);
  // 缓存键：默认与上游相同，选了语言单独缓存
  const base = { mode: 'post', voiceHandle: '', templateId: 'contrarian', idea: '', topic: '' };
  assert.equal(C.buildDraftCacheKey(Object.assign({ lang: 'auto' }, base)), C.buildDraftCacheKey(base));
  assert.equal(C.buildDraftCacheKey(Object.assign({ lang: 'en' }, base)), `${C.buildDraftCacheKey(base)}|l:en`);
  assert.equal(C.buildDraftCacheKey(Object.assign({ lang: 'en', expertise: false }, base)), `${C.buildDraftCacheKey(base)}|x:off|l:en`);
});

test('写稿面板「语言」一行：改选后提示重新生成；粗鄙流不受影响', () => {
  globalThis.XP = Object.assign(globalThis.XP || {}, {
    xcosCoarse: XC, xcosDraft: XD,
    safety: { isLoaded: () => true, allows: () => false, getConfig: () => ({ enabled: true, ai: { enabled: true, mode: 'chatgpt' } }) },
  });
  V.setLang('zh');
  const m = V.buildModel(S.emptyAccount('asimogo'), Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh' }), Date.UTC(2026, 11, 21, 2, 0, 0));
  const auto = XD.outputLanguage({ source: { text: EN } });
  const gen = (pick, genPick) => V.renderCopilotParts(m, { copilot: { open: true, mode: 'post', source: { id: 's', authorHandle: 'foo', text: EN }, templateId: 'contrarian', generatedTemplateId: 'contrarian', drafts: ['A'], draftIdx: 0, text: 'A', outLang: XD.outputLanguageChoices(auto, pick, 'zh'), generatedLangPick: genPick } }).headHtml;
  assert.ok(!/已改选输出语言/.test(gen(null, null)));
  assert.ok(!/已改选输出语言/.test(gen('en', 'en')));
  assert.match(gen('zh-Hans', null), /已改选输出语言，点击重新生成/);
  assert.match(gen(null, 'zh-Hant'), /已改选输出语言，点击重新生成/);
});

test('接线：只在 X Creator OS 开启时按原推语言写；巡检单条重写传对了素材与小精灵设定；页面推文带上 X 的语言标注', () => {
  const main = read('src/content/main.js');
  const cos = read('src/content/creator-os.js');
  const cop = read('src/core/copilot.js');
  assert.match(main, /function xcosWritingOn\(\) \{\n\s+return Boolean\(XD && typeof XD\.outputLanguage === 'function' && SAFE && typeof SAFE\.isLoaded === 'function' && SAFE\.isLoaded\(\) && SAFE\.getConfig\(\)\.enabled\);/);
  assert.match(main, /function writingLanguageFor\(source, isReply\) \{\n\s+if \(!xcosWritingOn\(\)\) return null;/);
  assert.match(main, /cp\.generatedLangPick = copilotLangPick\(cp\);\n\n\s+const outLang = copilotDraftLanguage\(cp\);\n[\s\S]{0,200}?const prompt = C\.buildDraftPrompt\(\{[\s\S]*?outputLang: outLang \? XD\.promptLanguage\(outLang, lang, \{ expertise: cp\.generatedExpertise !== false \}\) : null,\n[\s\S]{0,40}?\}\);/);
  assert.match(main, /followCommentLanguage: xcosWritingOn\(\),/);
  assert.match(main, /outputLang: opts\.lang === 'auto' \? copilotWritingLanguage\(cp\) : null,/);
  assert.match(main, /if \(showCopilot\) \{\n\s+ui\.copilot\.outLang = copilotOutLangView\(ui\.copilot\);/);
  // 「语言」一行：只对这次面板有效（不保存）；粗鄙流不用它；缓存与生成时的选定一致
  const langAct = main.slice(main.indexOf("act === 'copilot-lang'"), main.indexOf("act === 'copilot-lang'") + 600);
  assert.match(langAct, /cacheCurrentCopilotDraft\(\);\n\s+ui\.copilot\.langPick = next;\n\s+tryRestoreCachedDraft\(\);\n\s+renderCopilotUi\(\);/);
  assert.ok(!/saveSettings/.test(langAct.slice(0, langAct.indexOf('return;'))));
  assert.match(main, /function copilotLangPick\(cp\) \{\n[^\n]*\n\s+if \(XC && cp\.templateId === XC\.STYLE_ID\) return null;/);
  assert.match(main, /lang: cp\.generatedLangPick \|\| undefined,/);
  assert.match(main, /lang: copilotLangPick\(cp\) \|\| undefined,/);
  assert.equal((main.match(/cp\.generatedLangPick = null;/g) || []).length, 3, '粗鄙流两处 + 拆解进入写稿');
  assert.equal((main.match(/langPick: null,\n\s+generatedLangPick: null,/g) || []).length, 3, '三处面板初始化');
  // 单条重写：buildDraftPrompt 读 sourceTweet / customPrompt
  const regen = main.slice(main.indexOf('async function regenerateOneReplyGuardCard'), main.indexOf('async function regenerateOneReplyGuardCard') + 2000);
  assert.match(regen, /sourceTweet: rgSource,/);
  assert.match(regen, /customPrompt: settings\.copilotPersona \|\| '',/);
  assert.ok(!/\n\s+source: Object\.assign/.test(regen) && !/\n\s+persona: settings/.test(regen));
  // 账号主要语言只在 X Creator OS 开启时提供
  assert.match(cos, /writingLanguage: \(\) => \(enabled\(\) && strategy && strategy\.primaryLanguage\) \|\| '',/);
  // 页面推文：lang 属性、缓存的原文与翻译源语言
  assert.match(cop, /if \(t && !domLang && typeof tn\.getAttribute === 'function'\) domLang = String\(tn\.getAttribute\('lang'\) \|\| ''\);/);
  assert.match(cop, /lang: domLang,\n\s+originalText: \(cached && cached\.text\) \|\| '',\n\s+sourceLang: \(cached && cached\.sourceLang\) \|\| '',/);
  assert.equal(XD.sourceFromFacts({ id: '1', text: 'hola', lang: 'es' }).lang, 'es');
  // 设置页：「主要内容语言」写明它在写稿中的作用（兜底语言、中文繁简；有原推时跟随原推）
  assert.match(read('src/options/options.js'), /field\('主要内容语言', primary, \{ hint: '写稿的兜底语言：没有原推（如自由写作）时用这个语言写；原推是中文时按这里决定繁简。有原推时跟随原推的语言。' \}\)/);
});
