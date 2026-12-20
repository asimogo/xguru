const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const XC = require('../src/core/xcos-coarse.js');
const XD = require('../src/core/xcos-draft.js');
const S = require('../src/core/store.js');
const V = require('../src/content/view.js');

const CFG = (ai, extra) => Object.assign({ enabled: true, ai: Object.assign({ enabled: true, mode: 'chatgpt' }, ai || {}) }, extra || {});
const fakeSafety = (loaded, cfg) => ({ isLoaded: () => loaded, allows: () => false, getConfig: () => JSON.parse(JSON.stringify(cfg)) });
const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

function setup(cfg) {
  globalThis.XP = Object.assign(globalThis.XP || {}, { xcosCoarse: XC, xcosDraft: XD, safety: fakeSafety(true, cfg || CFG()) });
  V.setLang('zh');
  const m = V.buildModel(S.emptyAccount('ArchAsset'), Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh' }), Date.UTC(2026, 11, 21, 2, 0, 0));
  const src = { id: 's1', authorHandle: 'foo', text: '品牌溢价与产品责任' };
  const ui = (cp) => ({ copilot: Object.assign({ open: true, mode: 'post', source: src, drafts: [], draftIdx: 0 }, cp) });
  return { m, ui };
}

test('「AI 引擎」说明：默认折叠为一行（引擎与调用方式仍可见），点开显示完整发送范围；提示类说明不折叠', () => {
  const { m, ui } = setup();
  V.setXcosNoteOpen(false);
  try {
    // 常规写稿：折叠
    let html = V.renderCopilotParts(m, ui()).mainHtml;
    assert.match(html, /class="cp-xcos-note fold"/);
    assert.match(html, /<b>AI 引擎：X Creator OS · ChatGPT 账号<\/b>/, '折叠时仍显示引擎与调用方式');
    assert.match(html, /data-act="xcos-note-toggle" aria-expanded="false"/);
    assert.match(html, />发送范围</);
    assert.match(html, /<span class="cp-xn-body" hidden>点击生成后发送给OpenAI/, '完整说明仍在页面中，只是收起');

    // 展开后所有说明一起展开
    V.setXcosNoteOpen(true);
    html = V.renderCopilotParts(m, ui()).mainHtml;
    assert.match(html, /class="cp-xcos-note fold open"/);
    assert.match(html, /aria-expanded="true"/);
    assert.match(html, /<span class="cp-xn-body">点击生成后发送给OpenAI/);
    assert.match(html, />收起</);
    const coarseOpen = V.renderCopilotParts(m, ui({ templateId: XC.STYLE_ID, coarse: XC.initialState() })).mainHtml;
    assert.match(coarseOpen, /class="cp-xcos-note fold open" data-xcos-engine="chatgpt" data-xcos-coarse="1"/);
    V.setXcosNoteOpen(false);

    // 粗鄙流的说明同样折叠
    const coarse = V.renderCopilotParts(m, ui({ templateId: XC.STYLE_ID, coarse: XC.initialState() })).mainHtml;
    assert.match(coarse, /class="cp-xcos-note fold" data-xcos-engine="chatgpt" data-xcos-coarse="1"/);
    assert.match(coarse, /<span class="cp-xn-body" hidden>粗鄙流只经 X Creator OS 的 AI 设置生成/);

    // 提示类说明（手动转交、AI 已关闭、X Creator OS 未开启）始终完整显示
    const manual = setup(CFG({ mode: 'manual' }));
    const mh = V.renderCopilotParts(manual.m, manual.ui()).mainHtml;
    assert.match(mh, /class="cp-xcos-note warn"/);
    assert.ok(!mh.includes('xcos-note-toggle'));
    const aiOff = setup(CFG({ enabled: false }));
    assert.match(V.renderCopilotParts(aiOff.m, aiOff.ui()).mainHtml, /class="cp-xcos-note warn"/);
    const off = setup(CFG({}, { enabled: false }));
    const offCoarse = V.renderCopilotParts(off.m, off.ui({ templateId: XC.STYLE_ID, coarse: XC.initialState() })).mainHtml;
    assert.match(offCoarse, /class="cp-xcos-note warn" data-xcos-engine="off" data-xcos-coarse="1"><b>AI 引擎：X Creator OS（未开启）/);
    assert.ok(!offCoarse.includes('xcos-note-toggle'));
  } finally {
    V.setXcosNoteOpen(false);
    globalThis.XP.safety = fakeSafety(true, CFG());
  }

  const view = read('src/content/view.js');
  assert.match(view, /if \(warn \|\| full\) \{\n\s+return `<div class="cp-xcos-note\$\{warn \? ' warn' : ''\}" \$\{attrs\}><b>/, '提示类与确认页不折叠');

  // 折叠 / 展开只改显示：不调用模型、不发消息
  const main = read('src/content/main.js');
  const seg = main.slice(main.indexOf("} else if (act === 'xcos-note-toggle') {"), main.indexOf("} else if (act === 'xcos-open-options') {"));
  assert.ok(seg.includes('V.setXcosNoteOpen(!V.isXcosNoteOpen())') && seg.includes('renderCopilotUi()'));
  assert.ok(!/xcosCall|sendMessage|generate\w*Draft\(|callCopilotAi/.test(seg));
});

test('写稿面板高于窗口时在面板内滚动，底部「填入 / 发布」按钮固定可见', () => {
  const { m, ui } = setup();
  const bubble = V.renderCopilotBubble(m, ui());
  assert.match(bubble, /<div class="cp-scroll">\s*<div class="cp-slot-head">[\s\S]*<div class="cp-slot-idea">[\s\S]*<div class="cp-slot-persona">[\s\S]*<div class="cp-slot-main">[\s\S]*<\/div>\s*<\/div>\s*<\/div>$/, '四个区都在滚动区内');
  assert.ok(bubble.indexOf('cp-mascot') < bubble.indexOf('cp-scroll'), '小精灵在滚动区外，不会被裁掉');

  const css = read('src/content/styles.js');
  assert.match(css, /\.cp-portal-wrap \.cp-bubble:not\(\.rg-peek\) \{ display: flex; flex-direction: column; max-height: calc\(100vh - 72px\); \}/);
  assert.match(css, /\.cp-portal-wrap \.cp-scroll \{\n\s+flex: 1 1 auto; min-height: 0; overflow-x: hidden; overflow-y: auto; overscroll-behavior-y: contain;/);
  assert.match(css, /\.cp-portal-wrap \.cp-slot-main > \.cp-foot,\n\.cp-portal-wrap \.cp-slot-main > \.cp-foot-stack \{\n\s+position: sticky; bottom: 0;/);

  // 定位时面板顶部不高于 56px、底部留 16px：max-height = 100vh - 56 - 16
  const main = read('src/content/main.js');
  assert.match(main, /const top = Math\.round\(Math\.max\(56, Math\.min\(vh - bubbleH - 16, hostRect\.top \+ 88\)\)\);/);
  assert.match(main, /const AUTO_HIDE_SCROLL_SEL = \[[\s\S]*?'\.cp-scroll',/);
  // 草稿区的更新仍按类名查找，不依赖层级
  assert.match(main, /const mainSlot = existingBubble\.querySelector\('\.cp-slot-main'\);/);
});
