/*
 * X Creator OS · 「引用短评」填入 X 时带上原推（使用反馈：写好短评后能不能直接引用那条推文）。
 *
 * 引用短评的提示词假设读者看得到原推、不复述原推内容，而上游「填入到 X」打开的是普通发帖框，原推没有带上。这里：
 *  1. 原推在当前页面上：点它的转推按钮，在 X 的菜单里选「引用」，由 X 自己打开带原推卡片的发帖框（返回 card / unsure）；
 *  2. 不在页面上，或没有「引用」这一项：返回空，由 share.js 打开普通发帖框，在正文末尾附上原推链接。
 * 只点菜单里的「引用」，不会点「转推」「撤销转推」；不发布，由用户检查后自己点。参照上游商店版 0.1.36 的同名流程重写。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const C = () => (isNode ? require('../core/copilot.js') : (root.XP && root.XP.copilot));

  const REPOST_SEL = '[data-testid="retweet"], [data-testid="unretweet"], [data-engagement-action="retweet"]';
  /** 菜单里的转推与撤销转推：任何情况下都不点 */
  const REPOST_ITEM_RE = /^(?:un)?retweetConfirm$/;
  const QUOTE_ITEM_RE = /^(?:引用|引用帖子|引用推文|引用貼文|引用贴文|Quote|Quote post|Repost as quote)$/i;

  /**
   * 这份草稿要引用的推文：{ id, handle, url }；不引用或没有原推链接时为 null。
   * 选题工作台带来的稿看「怎么发」，与写法无关；其他的稿只有「引用短评」才引用，自由写作与拆解来的（只借结构）不引用。
   */
  function targetFor(cp) {
    if (!cp || cp.mode !== 'post' || cp.fromBreakdown) return null;
    const as = C().sendAsOf(cp);
    if (as ? as !== 'quote' : cp.freeWrite || (cp.generatedTemplateId || cp.templateId) !== 'quote') return null;
    const src = cp.source || {};
    if (src.isReply) return null;
    const info = C().parseStatusHref(src.url);
    return info && (!src.id || String(src.id) === info.id) ? { id: info.id, handle: info.authorHandle, url: info.url } : null;
  }

  function visible(el) {
    return Boolean(el && el.isConnected && !el.hidden && el.getClientRects && el.getClientRects().length);
  }

  /** 页面上这条推文自己的转推按钮；被别的推文引用的那张卡片不算 */
  function findRepostButton(doc, id) {
    for (const time of doc.querySelectorAll('a[href*="/status/"] time')) {
      const link = time.closest('a[href*="/status/"]');
      const info = link && C().parseStatusHref(link.getAttribute('href'));
      if (!info || info.id !== id) continue;
      const card = link.closest('article, [role="article"]');
      if (!card || C().isInsideQuotedCard(link, card)) continue;
      for (const hit of card.querySelectorAll(REPOST_SEL)) {
        if (C().isInsideQuotedCard(hit, card)) continue;
        const btn = hit.closest('button, [role="button"]') || hit.querySelector('button, [role="button"]') || hit;
        if (visible(btn) && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true') return btn;
      }
    }
    return null;
  }

  /** 菜单里唯一的「引用」；认不出或不止一个时为 null */
  function findQuoteItem(doc) {
    const items = [...doc.querySelectorAll('[role="menuitem"]')].filter((el) => visible(el)
      && !REPOST_ITEM_RE.test(el.getAttribute('data-testid') || '') && !el.querySelector('[data-testid="retweetConfirm"], [data-testid="unretweetConfirm"]'));
    const byLink = items.filter((el) => el.getAttribute('href') === '/compose/post' || el.querySelector('a[href="/compose/post"]'));
    const found = byLink.length ? byLink : items.filter((el) => QUOTE_ITEM_RE.test(String(el.textContent || '').trim()));
    return found.length === 1 ? found[0] : null;
  }

  /** 发帖框里是不是带着这条推文的引用卡片。只看卡片，不看正文（正文里可能提到作者） */
  function hasQuoteCard(editor, target) {
    const dialog = editor && editor.closest('[role="dialog"]');
    if (!dialog) return false;
    const cards = [...dialog.querySelectorAll('[data-testid="attachments"], article, [role="article"]')].filter((el) => !el.contains(editor));
    for (const card of cards) {
      const ids = [...card.querySelectorAll('a[href*="/status/"]')].map((a) => C().parseStatusHref(a.getAttribute('href'))).filter(Boolean).map((x) => x.id);
      if (ids.includes(target.id)) return true;
      const names = String(card.textContent || '').toLowerCase().match(/@[a-z0-9_]{1,15}/g) || [];
      if (!ids.length && names.some((n) => n.startsWith(`@${target.handle.toLowerCase()}`))) return true;
    }
    /* X 新版网页：卡片没有可识别的外层标记，看弹窗里有没有原推链接，或单独显示的作者账号。
       正文高亮层是 aria-hidden，@ 补全在 listbox 里，都不算 */
    if (!editor.closest('[data-composer]')) return false;
    const shown = (el) => !el.contains(editor) && !el.closest('[aria-hidden="true"], [role="listbox"]');
    const linked = [...dialog.querySelectorAll('a[href*="/status/"]')].some((a) => {
      const info = shown(a) && C().parseStatusHref(a.getAttribute('href'));
      return info && info.id === target.id;
    });
    return linked || [...dialog.querySelectorAll('span, a, div, p')].some((el) => shown(el)
      && String(el.textContent || '').trim().toLowerCase() === `@${target.handle.toLowerCase()}`);
  }

  /**
   * 打开 X 的引用框。env：{ document, composerEditor, waitFor }（由 share.js 提供）。
   * 返回 'card'（确认带上了原推）| 'unsure'（引用框已打开，但没认出卡片）| ''（没有打开引用框，改附链接）。
   */
  async function openQuoteComposer(target, env) {
    const doc = env.document;
    const open = env.composerEditor();
    if (open) return hasQuoteCard(open, target) ? 'card' : '';
    if (findQuoteItem(doc)) return ''; // 已经开着别的推文的转推菜单：不替用户选
    const btn = findRepostButton(doc, target.id);
    if (!btn) return '';
    if (typeof btn.scrollIntoView === 'function') btn.scrollIntoView({ block: 'nearest' });
    btn.click();
    const item = await env.waitFor(() => findQuoteItem(doc), 2000);
    if (!item) {
      const menu = doc.querySelector('[role="menu"]');
      if (menu) menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
      return '';
    }
    item.click();
    if (!(await env.waitFor(env.composerEditor, 6000))) return '';
    if (await env.waitFor(() => hasQuoteCard(env.composerEditor(), target), 3000)) return 'card';
    return env.composerEditor() ? 'unsure' : '';
  }

  /* 选题工作台带来的稿可以随时改「怎么发」。填入时 X 上可能还开着上一次的编辑框，而回复框里也显示原帖，光看内容分不清是回复还是引用。
     所以只认自己填过的框：记下它是哪条帖子、哪种发法；其他的一律当作别的框，不往里填 */
  const boxes = new WeakMap();
  const boxOf = (editor) => (editor && editor.closest('[role="dialog"]')) || null;
  function markBox(editor, key) {
    const box = boxOf(editor);
    if (box && key) boxes.set(box, key);
  }
  /** 页面上开着的编辑框不是为这份稿、这种发法打开的 */
  function otherBox(editor, key) {
    const box = boxOf(editor);
    return Boolean(box && key && boxes.get(box) !== key);
  }

  const api = { markBox, otherBox, targetFor, findRepostButton, findQuoteItem, hasQuoteCard, openQuoteComposer };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { xcosQuote: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
