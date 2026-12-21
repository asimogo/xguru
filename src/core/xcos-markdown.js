/*
 * X Creator OS 复制为 Markdown / 导出 .md（参照上游商店版 0.1.35 的同名功能思路重写）：
 * 1. 推文事实 → Markdown：文件头（来源链接、作者、发布时间、类型、导出时的公开数据与读取时间）、正文、图片、被引用的推文；
 * 2. X 文章：文章页的正文 DOM（标题、段落、小标题、列表、引用、代码块、图片、分隔线、嵌入的推文）→ Markdown；
 *    只读取基本的 DOM 属性（nodeType、tagName、childNodes、getAttribute、textContent），可在 Node 中用简单的对象树测试；
 * 3. 只在本机生成，不发请求、不保存。
 */
(function (root) {
  'use strict';

  const KIND_LABELS = { post: '原帖', reply: '回复', quote: '引用帖', retweet: '转帖', article: 'X 文章' };

  function yamlStr(v) {
    return JSON.stringify(String(v == null ? '' : v));
  }

  /**
   * 正文行首会被 Markdown 当成结构的写法加反斜杠：「# 」标题、> 引用、「- 」「+ 」「* 」列表、「1. 」编号、
   * 只有 - = * _ 的一行（分隔线 / 把上一行变成标题）、``` ~~~ 代码块。#话题、**粗体** 这类不会变成结构的保持原样。
   */
  function escapeLineStarts(text) {
    return String(text || '').split('\n').map((line) => {
      if (/^\s{0,3}([-=*_])(\s*\1){2,}\s*$/.test(line) || /^\s{0,3}(=+|-+)\s*$/.test(line)) return line.replace(/^(\s*)/, '$1\\');
      return line
        .replace(/^(\s*)(#{1,6})(\s|$)/, '$1\\$2$3')
        .replace(/^(\s*)>/, '$1\\>')
        .replace(/^(\s*)([-+*])(\s)/, '$1\\$2$3')
        .replace(/^(\s*)(\d{1,9})([.)])(\s|$)/, '$1$2\\$3$4')
        .replace(/^(\s*)(```|~~~)/, '$1\\$2');
    }).join('\n');
  }

  function quoteBlock(text) {
    return String(text || '').split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n');
  }

  function safeMediaUrl(u) {
    try {
      const p = new URL(String(u || ''));
      return p.protocol === 'https:' && /(^|\.)twimg\.com$/.test(p.hostname) ? p.href : '';
    } catch (e) {
      return '';
    }
  }

  /** 只留 http(s) 链接；相对地址按 x.com 补全 */
  function safeLink(u) {
    try {
      const p = new URL(String(u || ''), 'https://x.com/');
      return p.protocol === 'https:' || p.protocol === 'http:' ? p.href : '';
    } catch (e) {
      return '';
    }
  }

  function linkText(s) {
    return String(s || '').replace(/[[\]]/g, (m) => `\\${m}`).replace(/\s+/g, ' ').trim();
  }

  function fileSafe(s) {
    return String(s || '').replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  }

  /* ---------- X 文章正文 DOM ---------- */

  const BLOCK_SKIP_RE = /^(BUTTON|SVG|SCRIPT|STYLE|NOSCRIPT)$/;

  function tagOf(el) {
    return String((el && el.tagName) || '').toUpperCase();
  }

  function attr(el, name) {
    return el && typeof el.getAttribute === 'function' ? el.getAttribute(name) : null;
  }

  function kids(el) {
    return el && el.childNodes ? Array.from(el.childNodes) : [];
  }

  function styleOf(el) {
    return (el && el.style) || {};
  }

  /** 格式标记包住文字，前后的空格留在标记外（「 粗体 」→「 **粗体** 」） */
  function wrapMark(text, mark) {
    const lead = /^\s*/.exec(text)[0];
    const trail = /\s*$/.exec(text)[0];
    return `${lead}${mark}${text.trim()}${mark}${trail}`;
  }

  /** 行内：粗体、斜体、删除线、链接、行内代码、换行、表情图片的 alt */
  function inlineMd(node) {
    if (!node) return '';
    if (node.nodeType === 3) return String(node.nodeValue || node.textContent || '');
    if (node.nodeType !== 1) return '';
    const tag = tagOf(node);
    if (BLOCK_SKIP_RE.test(tag) || attr(node, 'aria-hidden') === 'true') return '';
    if (tag === 'BR') return '\n';
    if (tag === 'IMG') return String(attr(node, 'alt') || '');
    if (tag === 'CODE') {
      // 行内代码里的反引号：外层用更长的一串反引号包住（反斜杠在代码里不起作用）
      const code = String(node.textContent || '');
      const fence = '`'.repeat(Math.max(0, ...(code.match(/`+/g) || []).map((m) => m.length)) + 1);
      const pad = /^`|`$/.test(code) ? ' ' : '';
      return `${fence}${pad}${code}${pad}${fence}`;
    }
    let text = kids(node).map(inlineMd).join('');
    if (tag === 'A') {
      const href = attr(node, 'href') ? safeLink(attr(node, 'href')) : '';
      const label = linkText(text);
      return href && label ? `[${label}](${href})` : text;
    }
    if (!text.trim()) return text;
    const st = styleOf(node);
    const fw = String(st.fontWeight || '');
    if ((tag === 'B' || tag === 'STRONG' || fw === 'bold' || /^[7-9]00$/.test(fw)) && !/^\s*\*\*[\s\S]*\*\*\s*$/.test(text)) text = wrapMark(text, '**');
    if (tag === 'I' || tag === 'EM' || st.fontStyle === 'italic') text = wrapMark(text, '_');
    if (tag === 'S' || tag === 'DEL' || String(st.textDecoration || '').includes('line-through')) text = wrapMark(text, '~~');
    return text;
  }

  function findAll(el, pred, out) {
    const list = out || [];
    for (const k of kids(el)) {
      if (k.nodeType !== 1) continue;
      if (pred(k)) list.push(k);
      findAll(k, pred, list);
    }
    return list;
  }

  function findFirst(el, pred) {
    for (const k of kids(el)) {
      if (k.nodeType !== 1) continue;
      if (pred(k)) return k;
      const hit = findFirst(k, pred);
      if (hit) return hit;
    }
    return null;
  }

  const byTestId = (id) => (el) => attr(el, 'data-testid') === id;

  /** 嵌入块：代码块、嵌入推文、图片、分隔线、链接卡片 */
  function embeddedMd(section) {
    const pre = findFirst(section, (e) => tagOf(e) === 'PRE');
    if (pre) {
      const code = String(pre.textContent || '').replace(/\s+$/, '');
      const longest = Math.max(2, ...(code.match(/`+/g) || []).map((m) => m.length));
      const fence = '`'.repeat(longest + 1);
      return `${fence}\n${code}\n${fence}`;
    }
    const tweet = findFirst(section, (e) => attr(e, 'data-testid') === 'tweet' || attr(e, 'data-testid') === 'simpleTweet');
    if (tweet) {
      const time = findFirst(tweet, (e) => tagOf(e) === 'TIME');
      let href = '';
      for (let p = time; p && p !== section; p = p.parentNode) {
        if (tagOf(p) === 'A') { href = attr(p, 'href') ? safeLink(attr(p, 'href')) : ''; break; }
      }
      const textEl = findFirst(tweet, byTestId('tweetText'));
      const body = textEl ? String(textEl.textContent || '').trim() : '';
      return quoteBlock([href ? `[嵌入的推文](${href})` : '嵌入的推文', body].filter(Boolean).join('\n\n'));
    }
    const img = findFirst(section, (e) => tagOf(e) === 'IMG' && safeMediaUrl(attr(e, 'src')));
    if (img) return `![${linkText(attr(img, 'alt') || '图片')}](${safeMediaUrl(attr(img, 'src'))})`;
    if (findFirst(section, (e) => tagOf(e) === 'HR')) return '---';
    const a = findFirst(section, (e) => tagOf(e) === 'A' && attr(e, 'href'));
    if (a) {
      const href = safeLink(attr(a, 'href'));
      const label = linkText(a.textContent || href);
      return href ? `[${label || href}](${href})` : '';
    }
    return String(section.textContent || '').trim();
  }

  function liDepth(el) {
    return Number((/depth(\d+)/.exec(String(attr(el, 'class') || '')) || [])[1] || 0);
  }

  function blockMd(el) {
    const tag = tagOf(el);
    if (tag === 'SECTION') return embeddedMd(el);
    const text = inlineMd(el).replace(/\u00a0/g, ' ').trim();
    if (!text) return '';
    const h = /^H([1-6])$/.exec(tag);
    if (h) return `${'#'.repeat(Math.max(2, Number(h[1])))} ${text.replace(/\*\*/g, '').replace(/\n+/g, ' ')}`;
    const cls = String(attr(el, 'class') || '');
    if (tag === 'BLOCKQUOTE' || /blockquote/i.test(cls)) return quoteBlock(text);
    if (tag === 'LI') {
      const depth = liDepth(el);
      let marker = '- ';
      const list = el.parentNode;
      if (tagOf(list) === 'OL') {
        // X 文章的嵌套列表是同一个 <ol> 里不同 depth 的 <li>：同一层从 1 开始数，遇到更浅的一项重新计数
        const siblings = kids(list).filter((k) => k.nodeType === 1);
        let n = 0;
        for (let i = siblings.indexOf(el); i >= 0; i--) {
          const d = liDepth(siblings[i]);
          if (d < depth) break;
          if (d === depth) n++;
        }
        const start = depth === 0 ? Number(attr(list, 'start')) || 1 : 1;
        marker = `${start + n - 1}. `;
      }
      return `${'  '.repeat(Math.min(depth, 8))}${marker}${text.replace(/\n+/g, ' ')}`;
    }
    return escapeLineStarts(text);
  }

  /**
   * 文章页的正文 → { title, body }；找不到正文容器时返回 null。
   * rootEl：包含文章的元素（推文卡片或文档）；正文容器 [data-testid="twitterArticleRichTextView"]，块元素带 data-block="true"。
   */
  function readArticle(rootEl) {
    if (!rootEl) return null;
    const rich = findFirst(rootEl, byTestId('twitterArticleRichTextView'));
    if (!rich) return null;
    const titleEl = findFirst(rootEl, (e) => attr(e, 'data-testid') === 'twitter-article-title' || attr(e, 'data-testid') === 'article-title');
    const blocks = findAll(rich, (e) => attr(e, 'data-block') === 'true');
    let body = '';
    let lastList = null;
    for (const el of blocks) {
      let nested = false;
      for (let p = el.parentNode; p && p !== rich; p = p.parentNode) if (attr(p, 'data-block') === 'true') { nested = true; break; }
      if (nested) continue;
      const md = blockMd(el);
      if (!md) continue;
      const list = tagOf(el) === 'LI' ? el.parentNode : null;
      body += (list && list === lastList ? '\n' : '\n\n') + md;
      lastList = list;
    }
    return { title: titleEl ? String(titleEl.textContent || '').trim() : '', body: body.trim() };
  }

  /* ---------- 推文 → Markdown ---------- */

  function isoOrEmpty(ms) {
    return Number(ms) > 0 ? new Date(Number(ms)).toISOString() : '';
  }

  /**
   * facts：推文事实（radar.extractTweetFacts 或 DOM 兜底）；opts.article：readArticle 的结果；opts.now：导出时间。
   * 返回 { filename, markdown, articleBody }：articleBody 为 false 表示是 X 文章但没有读到正文（只有标题与摘要）。
   */
  function postMarkdown(facts, opts) {
    const f = facts || {};
    const o = opts || {};
    const now = Number(o.now) || Date.now();
    const handle = String(f.authorHandle || '').replace(/^@/, '');
    const url = (f.url && safeLink(f.url)) || (f.id ? `https://x.com/i/web/status/${f.id}` : '');
    const article = o.article && o.article.body ? o.article : null;
    const isArticle = f.contentKind === 'article' || !!f.isArticle || !!article;

    const head = ['---', `source: ${yamlStr(url)}`];
    if (f.authorName) head.push(`author: ${yamlStr(f.authorName)}`);
    if (handle) head.push(`handle: ${yamlStr(`@${handle}`)}`);
    const pub = isoOrEmpty(f.createdAt);
    if (pub) head.push(`published: ${yamlStr(pub)}`);
    head.push(`type: ${yamlStr(isArticle ? KIND_LABELS.article : KIND_LABELS[f.contentKind] || '帖子')}`);
    if (f.lang) head.push(`lang: ${yamlStr(f.lang)}`);
    const metrics = [['views', f.views], ['likes', f.likes], ['replies', f.replies], ['reposts', f.retweets], ['bookmarks', f.bookmarks]]
      .filter(([, v]) => v !== null && v !== undefined && Number.isFinite(Number(v)));
    for (const [k, v] of metrics) head.push(`${k}: ${Number(v)}`);
    if (metrics.length) head.push(`metrics_as_of: ${yamlStr(isoOrEmpty(f.observedAt || now))}`);
    head.push(`exported: ${yamlStr(isoOrEmpty(now))}`, '---');

    const parts = [head.join('\n')];
    if (article) {
      if (article.title) parts.push(`# ${article.title.replace(/\n+/g, ' ')}`);
      parts.push(article.body);
    } else {
      const text = String(f.text || '').trim();
      if (text) parts.push(escapeLineStarts(text));
      if (isArticle) parts.push(`_这是一篇 X 文章，这里只有标题与摘要；在文章页打开全文后再导出可以得到正文。原文：[${linkText(url)}](${url})_`);
    }
    const media = (Array.isArray(f.media) ? f.media : []).map((m) => ({ type: m && m.type, url: safeMediaUrl(m && m.url), alt: m && m.alt })).filter((m) => m.url);
    if (media.length) {
      parts.push(media.map((m, i) => {
        const label = m.type === 'video' ? `视频封面 ${i + 1}` : m.type === 'gif' ? `动图封面 ${i + 1}` : (linkText(m.alt) || `图片 ${i + 1}`);
        return `![${label}](${m.url})`;
      }).join('\n'));
      if (media.some((m) => m.type === 'video' || m.type === 'gif')) parts.push(`视频需要在原帖播放：${url}`);
    }
    if (f.quotedText) {
      const qh = String(f.quotedAuthorHandle || '').replace(/^@/, '');
      const qUrl = f.quotedStatusId ? `https://x.com/${qh || 'i/web'}/status/${f.quotedStatusId}` : '';
      const label = qh ? `引用 @${qh}` : '引用的推文';
      parts.push(quoteBlock(`${qUrl ? `[${label}](${qUrl})` : label}\n\n${String(f.quotedText).trim()}`));
    }

    const base = article && article.title ? fileSafe(article.title) : fileSafe(`${handle || 'x'}-${f.id || 'post'}`);
    return { filename: `${base || 'x-post'}.md`, markdown: `${parts.join('\n\n')}\n`, articleBody: isArticle ? !!article : null };
  }

  const api = { postMarkdown, readArticle, escapeLineStarts, safeMediaUrl };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { xcosMarkdown: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
