'use strict';

/* 复制为 Markdown / 导出 .md（参照上游商店版 0.1.35 的同名功能）：只在本机生成，不发请求、不保存 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const M = require('../src/core/xcos-markdown.js');
const R = require('../src/core/radar.js');
const XV = require('../src/content/xcos-view.js');

const ROOT = path.join(__dirname, '..');
const NOW = Date.UTC(2026, 11, 21, 4, 0, 0);

/* 最小的 DOM 对象树：只有 readArticle 用到的属性 */
function txt(s) {
  return { nodeType: 3, nodeValue: s, textContent: s, parentNode: null };
}
function el(tag, attrs, ...children) {
  const node = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    attrs: Object.assign({}, attrs || {}),
    style: (attrs && attrs.style) || {},
    childNodes: [],
    parentNode: null,
    getAttribute(n) {
      return n in this.attrs && n !== 'style' ? String(this.attrs[n]) : null;
    },
  };
  Object.defineProperty(node, 'textContent', { get() { return this.childNodes.map((c) => c.textContent).join(''); } });
  for (const c of children) {
    const k = typeof c === 'string' ? txt(c) : c;
    k.parentNode = node;
    node.childNodes.push(k);
  }
  return node;
}
const blk = (tag, attrs, ...c) => el(tag, Object.assign({ 'data-block': 'true' }, attrs || {}), ...c);
const li = (depth, ...c) => blk('li', { class: `public-DraftStyleDefault-orderedListItem public-DraftStyleDefault-depth${depth}` }, ...c);

function articleCard() {
  const rich = el('div', { 'data-testid': 'twitterArticleRichTextView' },
    blk('h2', null, el('span', { style: { fontWeight: 'bold' } }, '第一部分')),
    blk('div', null, '普通 ', el('b', null, '粗体'), ' 和 ', el('a', { href: 'https://example.com/x' }, '链接'), ' #话题'),
    blk('div', null, '# 不是标题'),
    el('ol', null, li(0, '一'), li(0, '二'), li(1, '二点一'), li(1, '二点二'), li(0, '三')),
    el('ul', null, blk('li', { class: 'public-DraftStyleDefault-depth0' }, '甲')),
    blk('blockquote', null, '引用的话'),
    blk('section', null, el('pre', null, 'const a = 1;\n```')),
    blk('section', null, el('img', { src: 'https://pbs.twimg.com/media/abc.jpg', alt: '示意图' })),
    blk('section', null, el('img', { src: 'javascript:alert(1)' })),
    blk('section', null, el('hr')),
    blk('section', null, el('div', { 'data-testid': 'tweet' },
      el('a', { href: '/bob/status/99' }, el('time', { datetime: '2026-12-20T00:00:00Z' }, '12月20日')),
      el('div', { 'data-testid': 'tweetText' }, '嵌入的内容'))),
    blk('div', null, el('span', { style: { fontWeight: '700' } }, '样式粗体'), el('i', null, '斜体'), el('s', null, '删除')),
    blk('div', null, el('a', { href: 'javascript:alert(1)' }, '坏链接')),
    blk('div', null, '用 ', el('code', null, 'a`b'), ' 和', el('b', null, ' 前后空格 '), '结束', el('b', null, el('span', { style: { fontWeight: 'bold' } }, '不重复'))),
    blk('div', null, el('button', null, '复制')),
    blk('div', null, '外层', blk('span', null, '内层')),
  );
  return el('article', { 'data-testid': 'tweet' },
    el('div', { 'data-testid': 'twitter-article-title' }, '我的文章标题'),
    el('div', { 'data-testid': 'twitterArticleReadView' }, rich));
}

function tweetResult(id, handle, legacy, extra) {
  return Object.assign({
    __typename: 'Tweet',
    rest_id: id,
    core: { user_results: { result: { rest_id: `u_${handle}`, legacy: { screen_name: handle, name: `${handle} name`, followers_count: 1500 } } } },
    views: { count: '4200' },
    legacy: Object.assign({
      id_str: id,
      created_at: 'Sat Dec 19 06:00:00 +0000 2026',
      full_text: `正文 ${id}`,
      favorite_count: 10,
      reply_count: 2,
      retweet_count: 3,
      quote_count: 1,
      bookmark_count: 4,
      lang: 'zh',
      conversation_id_str: id,
      entities: { urls: [] },
    }, legacy || {}),
  }, extra || {});
}

test('推文事实带上图片 / 视频封面：只留 https 的 twimg.com，最多 4 个，没有时为 null', () => {
  const media = [
    { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/p1.jpg', ext_alt_text: '  一张\n图 ' },
    { type: 'video', media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/v.jpg' },
    { type: 'animated_gif', media_url_https: 'https://pbs.twimg.com/tweet_video_thumb/g.jpg' },
    { type: 'photo', media_url_https: 'http://pbs.twimg.com/media/insecure.jpg' },
    { type: 'photo', media_url_https: 'https://evil.example/twimg.com/x.jpg' },
    { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/p1.jpg' },
    { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/p2.jpg' },
    { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/p3.jpg' },
  ];
  const f = R.extractTweetFacts(tweetResult('101', 'alice', { extended_entities: { media } }), { now: NOW });
  assert.deepEqual(f.media, [
    { type: 'photo', url: 'https://pbs.twimg.com/media/p1.jpg', alt: '一张 图' },
    { type: 'video', url: 'https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/v.jpg' },
    { type: 'gif', url: 'https://pbs.twimg.com/tweet_video_thumb/g.jpg' },
    { type: 'photo', url: 'https://pbs.twimg.com/media/p2.jpg' },
  ]);
  assert.equal(f.hasImage, true);
  assert.equal(f.hasVideo, true);
  assert.equal(R.extractTweetFacts(tweetResult('102', 'alice'), { now: NOW }).media, null);
});

test('推文 → Markdown：文件头、正文行首转义、图片、视频提示、被引用的推文', () => {
  const quoted = tweetResult('900', 'bob', { full_text: '被引用的原话\n第二行' });
  const raw = tweetResult('103', 'alice', {
    full_text: '#话题 开头\n# 不是标题\n> 不是引用\n- 不是列表\n1. 不是编号\n**不是粗体格式**\n---\n-\n```\n正常一行',
    is_quote_status: true,
    quoted_status_id_str: '900',
    extended_entities: { media: [
      { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/p1.jpg', ext_alt_text: '截图 [1]' },
      { type: 'video', media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/v.jpg' },
    ] },
  }, { quoted_status_result: { result: quoted } });
  const f = R.extractTweetFacts(raw, { now: NOW });
  const out = M.postMarkdown(f, { now: NOW });
  assert.equal(out.filename, 'alice-103.md');
  assert.equal(out.articleBody, null);
  const md = out.markdown;
  assert.ok(md.startsWith('---\nsource: "https://x.com/alice/status/103"\nauthor: "alice name"\nhandle: "@alice"\npublished: "2026-12-19T06:00:00.000Z"\ntype: "引用帖"\nlang: "zh"\n'));
  assert.ok(md.includes('\nviews: 4200\nlikes: 10\nreplies: 2\nreposts: 3\nbookmarks: 4\nmetrics_as_of: "2026-12-21T04:00:00.000Z"\nexported: "2026-12-21T04:00:00.000Z"\n---\n'));
  assert.ok(md.includes('#话题 开头\n\\# 不是标题\n\\> 不是引用\n\\- 不是列表\n1\\. 不是编号\n**不是粗体格式**\n\\---\n\\-\n\\```\n正常一行'));
  assert.equal(M.escapeLineStarts('  * 列表\n===\n2) 编号\n#3 不变\n12345678901. 太长不算编号'), '  \\* 列表\n\\===\n2\\) 编号\n#3 不变\n12345678901. 太长不算编号');
  assert.ok(md.includes('![截图 \\[1\\]](https://pbs.twimg.com/media/p1.jpg)\n![视频封面 2](https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/v.jpg)'));
  assert.ok(md.includes('视频需要在原帖播放：https://x.com/alice/status/103'));
  assert.ok(md.includes('> [引用 @bob](https://x.com/bob/status/900)\n>\n> 被引用的原话\n> 第二行'));
  assert.ok(md.endsWith('\n') && !md.endsWith('\n\n'));
});

test('不安全的值：非 twimg 图片丢弃，非 http 链接改用推文地址，YAML 值一律加引号转义', () => {
  const out = M.postMarkdown({
    id: '104',
    url: 'javascript:alert(1)',
    authorHandle: 'eve',
    authorName: 'Eve"\nsource: "https://evil.example"',
    text: '正文',
    contentKind: 'post',
    views: null,
    likes: 'abc',
    media: [{ type: 'photo', url: 'https://evil.example/a.jpg' }, { type: 'photo', url: 'javascript:alert(1)' }],
    observedAt: NOW,
  }, { now: NOW });
  const md = out.markdown;
  assert.ok(md.includes('source: "https://x.com/i/web/status/104"'));
  assert.ok(md.includes('author: "Eve\\"\\nsource: \\"https://evil.example\\""'));
  assert.equal((md.match(/^source:/gm) || []).length, 1);
  assert.ok(!md.includes('evil.example/a.jpg') && !md.includes('javascript:'));
  assert.ok(!/^views:|^likes:|^metrics_as_of:/m.test(md), '没有数字时不写数据行');
  assert.equal(M.postMarkdown({ id: '1', authorHandle: 'a/b\\c', text: 'x' }, { now: NOW }).filename, 'a b c-1.md');
});

test('X 文章：读取阅读视图的正文（标题、小标题、列表、引用、代码、图片、分隔线、嵌入推文、行内格式）', () => {
  const art = M.readArticle(articleCard());
  assert.equal(art.title, '我的文章标题');
  assert.equal(art.body, [
    '## 第一部分',
    '普通 **粗体** 和 [链接](https://example.com/x) #话题',
    '\\# 不是标题',
    '1. 一\n2. 二\n  1. 二点一\n  2. 二点二\n3. 三',
    '- 甲',
    '> 引用的话',
    '````\nconst a = 1;\n```\n````',
    '![示意图](https://pbs.twimg.com/media/abc.jpg)',
    '---',
    '> [嵌入的推文](https://x.com/bob/status/99)\n>\n> 嵌入的内容',
    '**样式粗体**_斜体_~~删除~~',
    '坏链接',
    '用 ``a`b`` 和 **前后空格** 结束**不重复**',
    '外层内层',
  ].join('\n\n'));
  assert.equal(M.readArticle(el('article', null, el('div', { 'data-testid': 'tweetText' }, '普通推文'))), null);
  assert.equal(M.readArticle(null), null);

  const facts = { id: '105', url: 'https://x.com/alice/status/105', authorHandle: 'alice', authorName: 'Alice', text: '我的文章标题 — 摘要', contentKind: 'article', isArticle: true, createdAt: NOW, views: 10, observedAt: NOW };
  const full = M.postMarkdown(facts, { article: art, now: NOW });
  assert.equal(full.filename, '我的文章标题.md');
  assert.equal(full.articleBody, true);
  assert.ok(full.markdown.includes('type: "X 文章"\n'));
  assert.ok(full.markdown.includes('---\n\n# 我的文章标题\n\n## 第一部分\n\n'));
  assert.ok(!full.markdown.includes('只有标题与摘要'));

  const thin = M.postMarkdown(facts, { article: null, now: NOW });
  assert.equal(thin.articleBody, false);
  assert.equal(thin.filename, 'alice-105.md');
  assert.ok(thin.markdown.includes('我的文章标题 — 摘要\n\n_这是一篇 X 文章，这里只有标题与摘要'));

  const domOnly = M.postMarkdown({ id: '106', authorHandle: 'alice', text: '页面显示的文字', contentKind: 'post', source: 'dom' }, { article: art, now: NOW });
  assert.equal(domOnly.articleBody, true, '卡片里有文章阅读视图时按 X 文章导出');
  assert.ok(domOnly.markdown.includes('type: "X 文章"'));
});

test('面板：「保存为素材」放在 X 公开数据之后；导出是真实的下载链接（只接受 blob: 地址）；X 文章多一句提示', () => {
  const base = { configured: true, strategy: { accountHandle: 'ArchAsset', stageLabel: 'A', version: 1 }, screen: { level: 'core', matchedTracks: [], flags: [] }, ai: { ready: false } };
  const html = XV.renderPanel(Object.assign({ facts: { id: '1', authorHandle: 'a', contentKind: 'post' }, markdownLink: { href: 'blob:https://x.com/0b1c', filename: 'a"<b>-1.md' } }, base));
  assert.ok(html.includes('<button type="button" class="btn" data-act="md-copy">复制为 Markdown</button>'));
  assert.ok(html.includes('<a class="btn" data-act="md-download" href="blob:https://x.com/0b1c" download="a&quot;&lt;b&gt;-1.md">导出 .md</a>'));
  assert.ok(html.indexOf('保存为素材') > html.indexOf('浏览 / 赞 / 回复'));
  assert.ok(html.includes('不发请求、不保存'));
  assert.ok(!html.includes('在文章页打开全文'));
  const bad = XV.renderPanel(Object.assign({ facts: { id: '1', contentKind: 'post' }, markdownLink: { href: 'javascript:alert(1)', filename: 'x.md' } }, base));
  assert.ok(!bad.includes('md-download') && !bad.includes('javascript:'));
  const art = XV.renderPanel(Object.assign({ facts: { id: '1', authorHandle: 'a', contentKind: 'article', isArticle: true } }, base));
  assert.ok(art.includes('在文章页打开全文后再导出'));
  const off = XV.renderPanel({ configured: false });
  assert.ok(!off.includes('md-copy'));
});

test('接线：只读 DOM 与已捕获的数据，用户点 Blob 链接下载，不模拟点击、不加权限、不发请求；脚本顺序在 creator-os 之前', () => {
  const co = fs.readFileSync(path.join(ROOT, 'src/content/creator-os.js'), 'utf8');
  assert.ok(co.includes("else if (act === 'md-copy') copyMarkdown(id);"));
  assert.ok(co.includes("if (act !== 'md-download') ev.preventDefault();"), '下载链接保留浏览器默认动作');
  assert.ok(co.includes("panel.mdUrl = URL.createObjectURL(new Blob([out.markdown], { type: 'text/markdown;charset=utf-8' }));"));
  assert.ok(co.includes('setTimeout(() => URL.revokeObjectURL(old), 30000);'));
  assert.ok(co.includes('markdownLink: strategy && extensionAlive() ? markdownLinkFor(tweetId) : null,'));
  assert.ok(!/\.click\(\)/.test(co), '不模拟点击：由用户自己点下载链接');
  const mod = fs.readFileSync(path.join(ROOT, 'src/core/xcos-markdown.js'), 'utf8');
  assert.ok(!/\bfetch\(|XMLHttpRequest|chrome\.|sendMessage|innerHTML/.test(mod));
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  assert.ok(!(manifest.permissions || []).includes('downloads'));
  const js = manifest.content_scripts.find((c) => c.js.includes('src/content/creator-os.js')).js;
  const i = js.indexOf('src/core/xcos-markdown.js');
  assert.ok(i >= 0 && i < js.indexOf('src/content/creator-os.js'));
});
