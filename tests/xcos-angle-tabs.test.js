'use strict';

/*
 * 使用反馈：写稿面板生成的 3 个方向要横向滑动才能切换，滑块在卡片下方，面板高时要先往下滚才看得到。
 * X Creator OS 开启时，原创的多个方向改用卡片上方的一排分页：点哪个就显示并选中哪个，推荐的那个标 ★。
 * 回复本来就是纵向全部列出，不变；X Creator OS 关闭时与上游相同（横向滑动 + 圆点）。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const XD = require('../src/core/xcos-draft.js');
const XC = require('../src/core/xcos-coarse.js');
const S = require('../src/core/store.js');
const V = require('../src/content/view.js');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const SRC = { id: '1', authorHandle: 'foo', text: '今天把 AI 接进了物业管理系统，结果发现最难的是数据清洗' };
const DRAFTS = ['第一版草稿内容', '第二版草稿内容', '第三版草稿内容'];

function setup(enabled) {
  globalThis.XP = Object.assign(globalThis.XP || {}, {
    xcosCoarse: XC, xcosDraft: XD,
    safety: { isLoaded: () => true, allows: () => false, getConfig: () => ({ enabled, ai: { enabled: true, mode: 'chatgpt' } }) },
  });
}

function render(lang, cp) {
  V.setLang(lang);
  const m = V.buildModel(S.emptyAccount('asimogo'), Object.assign({}, S.DEFAULT_SETTINGS, { lang }), Date.UTC(2026, 11, 22, 2, 0, 0));
  return V.renderCopilotParts(m, { copilot: Object.assign({ open: true, mode: 'post', source: SRC, templateId: 'contrarian', generatedTemplateId: 'contrarian', drafts: DRAFTS, angles: ['同国两样', '新闻<盲区>', ''], draftIdx: 1, text: DRAFTS[1] }, cp) }).mainHtml;
}

test('原创的多个方向：卡片上方一排分页（序号 + 方向名，转义），选中的那个 aria-pressed；不再有圆点与「右滑看」', () => {
  setup(true);
  const html = render('zh', {});
  assert.ok(html.indexOf('cp-angle-tabs') < html.indexOf('cp-carousel'), '分页在卡片上方');
  assert.match(html, /<div class="cp-angle-tabs" role="group" aria-label="切换方向" data-xcos-angle-tabs="1">/);
  const tabs = html.split('class="cp-angle-tab').slice(1).filter((t) => !t.startsWith('s"'));
  assert.equal(tabs.length, 3);
  assert.match(tabs[0], /^" data-act="copilot-pick" data-v="0" aria-pressed="false" title="方向 1 · 同国两样"><span class="cp-at-n">1<\/span><span class="cp-at-t">同国两样<\/span><\/button>/);
  assert.match(tabs[1], /^ on" data-act="copilot-pick" data-v="1" aria-pressed="true" title="方向 2 · 新闻&lt;盲区&gt;"><span class="cp-at-n">2<\/span><span class="cp-at-t">新闻&lt;盲区&gt;<\/span>/);
  assert.match(tabs[2], /title="方向 3"><span class="cp-at-t">方向 3<\/span><\/button>/, '没有方向名时写「方向 3」');
  assert.match(html, /<div class="cp-carousel tabbed">/);
  assert.ok(!/cp-carousel multi|cp-dots|cp-dot|右滑看/.test(html));
  assert.equal((html.match(/class="cp-draft-card/g) || []).length, 3, '三张卡片仍在（各自的修改保留），由样式只显示选中的那张');
  // 英文界面
  const en = render('en', {});
  assert.match(en, /aria-label="Switch angle"/);
  assert.match(en, /title="Angle 3"><span class="cp-at-t">Angle 3<\/span>/);
});

test('分页：推荐的那个标 ★，悬停写明只供参考、不是流量预测', () => {
  setup(true);
  const html = render('zh', { rec: { pick: 1, reason: '最贴合思路', fits: ['', '', ''] } });
  const tabs = html.split('class="cp-angle-tab').slice(1).filter((t) => !t.startsWith('s"'));
  assert.ok(!/cp-at-rec/.test(tabs[0]) && !/cp-at-rec/.test(tabs[2]));
  assert.match(tabs[1], /title="方向 2 · 新闻&lt;盲区&gt;\n推荐：AI 结合选题、原推、你的思路方向和所选风格给出的建议，只供参考，不是流量预测">/);
  assert.match(tabs[1], /<span class="cp-at-rec" aria-label="推荐">★<\/span><\/button>/);
  // 卡片里的推荐理由照常
  assert.match(html, /<b>推荐理由<\/b>最贴合思路/);
});

test('分页：粗鄙流多版本同样适用；只有一个方向、回复、X Creator OS 关闭时与上游相同', () => {
  setup(true);
  const res = XC.parseResult(JSON.stringify({ variants: [{ text: 'A 版正文' }, { text: 'B 版正文' }] }), { task: 'original', topic: 't', mode: 'variants' }).result;
  const d = XC.draftsFromResult(res);
  const coarse = render('zh', { templateId: XC.STYLE_ID, generatedTemplateId: XC.STYLE_ID, coarse: Object.assign(XC.initialState(), { result: res }), drafts: d.drafts, angles: d.labels, draftIdx: 0, text: d.drafts[0] });
  assert.match(coarse, /data-v="0" aria-pressed="true" title="版本 1"><span class="cp-at-t">版本 1<\/span>/);
  assert.match(coarse, /<div class="cp-carousel tabbed">/);
  // 只有一个方向
  const one = render('zh', { drafts: ['唯一'], angles: ['a'], draftIdx: 0, text: '唯一' });
  assert.ok(!/cp-angle-tabs/.test(one));
  assert.match(one, /<div class="cp-carousel">/);
  // 回复：纵向全部列出
  const reply = render('zh', { mode: 'reply' });
  assert.ok(!/cp-angle-tabs/.test(reply));
  assert.match(reply, /class="cp-carousel stack"/);
  // X Creator OS 关闭：上游的横向滑动与圆点
  setup(false);
  const up = render('zh', {});
  assert.ok(!/cp-angle-tab|tabbed/.test(up));
  assert.match(up, /class="cp-carousel multi"/);
  assert.match(up, /cp-dots/);
  assert.match(up, /右滑看 3 个方向/);
  // 没有安全策略（上游测试环境）同样
  delete globalThis.XP.safety;
  assert.match(render('zh', {}), /class="cp-carousel multi"/);
});

test('样式与接线：只显示选中的卡片、卡片头由分页代替；点分页原地切换（同步 on 与 aria-pressed），不滚动', () => {
  const css = read('src/content/styles.js');
  assert.match(css, /\.cp-carousel\.tabbed \{ display: block; overflow: visible;/);
  assert.match(css, /\.cp-carousel\.tabbed \.cp-draft-card:not\(\.on\) \{ display: none; \}/);
  assert.match(css, /\.cp-carousel\.tabbed \.cp-dc-head \{ display: none; \}/);
  assert.match(css, /\.cp-at-t \{[^}]*-webkit-line-clamp: 2;/);
  const main = read('src/content/main.js');
  const sel = main.slice(main.indexOf('function selectCopilotDraft'), main.indexOf('function handleCopilotInput'));
  assert.match(sel, /bubble\.querySelectorAll\('\.cp-dot, \.cp-angle-tab'\)\.forEach\(\(d, i\) => \{\n\s+const on = i === targetIdx;\n\s+d\.classList\.toggle\('on', on\);\n\s+d\.setAttribute\('aria-pressed', on \? 'true' : 'false'\);/);
  assert.match(sel, /const isTabbed = Boolean\(car && car\.classList && car\.classList\.contains\('tabbed'\)\);\n\s+if \(isTabbed\) \{/);
  // 分页按钮与卡片、圆点用同一个动作
  assert.match(main, /act === 'copilot-alt' \|\| act === 'copilot-pick'/);
});
