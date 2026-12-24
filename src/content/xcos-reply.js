/*
 * X Creator OS · 从「评论区待回复审查」直接回复（docs/ARCHITECTURE.md §7.27）。
 *
 * 列表页：点卡片上的「填入回复」，后台在旁边打开那条评论的页面。
 * 评论页：找到这条评论，打开它的回复框，填入草稿、放好光标（share.js 与 xcos-fill.js），由用户自己点发送。
 * 这里只负责三件事：等评论出现、看它有没有真的发出去、显示页面上方那一条进度。不点发送，不调用 X 的接口。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const TICK_MS = 600;
  const WATCH_MS = 30 * 60000;
  const SKEW_MS = 2 * 60000;
  const TWITTER_EPOCH_MS = 1288834974657n;

  const SENT_RE = /your (?:post|reply) was sent|(?:post|reply) sent|已(?:发送|發送|傳送|送出|发布|發佈|发出)|(?:回复|回覆|发布|發佈)成功|送信しました/i;
  const FAIL_RE = /not sent|fail|try again|went wrong|失败|失敗|错误|錯誤|重试|重試/i;

  /** 地址是不是某条帖子的页面；是则返回编号 */
  const statusId = (path) => (/^\/[A-Za-z0-9_]{1,15}\/status\/(\d{1,25})(?:[/?#]|$)/.exec(String(path || '')) || [])[1] || '';

  /** 编号里带着发布时间；太短的旧编号没有 */
  const timeOf = (id) => (/^\d{16,22}$/.test(String(id)) ? Number((BigInt(id) >> 22n) + TWITTER_EPOCH_MS) : 0);

  /** 页面上本人帖子的编号。me 为当前账号 */
  function ownIds(doc, me) {
    const re = new RegExp(`^(?:https?://(?:x|twitter)\\.com)?/${String(me || '').replace(/[^A-Za-z0-9_]/g, '')}/status/(\\d+)`, 'i');
    const out = new Set();
    if (!me) return out;
    for (const a of doc.querySelectorAll('a[href*="/status/"]')) {
      const m = re.exec(a.getAttribute('href') || '');
      if (m) out.add(m[1]);
    }
    return out;
  }

  const textOf = (el) => String((/^TEXTAREA$/i.test(el.tagName || '') ? el.value : el.textContent) || '').replace(/[\s\p{Cf}]/gu, '');

  /**
   * 这一条发出去了没有。可靠的依据：页面上多出一条本人的、填入之后才发布的帖子（X 的提示里也带着它的链接）；
   * 没有链接时，要同时看到 X 说已发送、而且编辑框清空或关掉了。只是关掉编辑框不算。
   */
  function wasSent(o) {
    for (const id of ownIds(o.doc, o.me)) if (!o.before.has(id) && timeOf(id) >= o.since - SKEW_MS) return true;
    if (o.editor.isConnected && textOf(o.editor)) return false;
    return [...o.doc.querySelectorAll('[data-testid="toast"], [role="alert"], [role="status"]')].some((n) => {
      const s = n.textContent || '';
      return SENT_RE.test(s) && !FAIL_RE.test(s);
    });
  }

  /** 看着这个编辑框，发出去时调用 onSent 一次；太久没动静就停。返回停止函数 */
  function watchSent(o) {
    const since = Date.now();
    const doc = o.editor.ownerDocument;
    const before = ownIds(doc, o.me);
    const timer = setInterval(() => {
      if (Date.now() - since > WATCH_MS) { clearInterval(timer); return; }
      if (!wasSent({ doc, me: o.me, before, since, editor: o.editor })) return;
      clearInterval(timer);
      o.onSent();
    }, TICK_MS);
    return () => clearInterval(timer);
  }

  const CSS = `:host{all:initial}
.b{box-sizing:border-box;display:flex;gap:10px;align-items:center;max-width:min(560px,calc(100vw - 24px));padding:9px 12px 9px 14px;border-radius:12px;
font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#0f1419;background:#fff;border:1px solid #1d9bf0;box-shadow:0 6px 20px rgba(0,0,0,.18)}
.b.ok{border-color:#00ba7c}.b.err{border-color:#f4212e}
.b.dark{color:#e7e9ea;background:#15202b;box-shadow:0 6px 20px rgba(0,0,0,.6)}
span{min-width:0;overflow-wrap:anywhere}
button{all:unset;box-sizing:border-box;flex:none;cursor:pointer;border-radius:999px}
button:focus-visible{outline:2px solid #1d9bf0;outline-offset:2px}
.go{padding:4px 12px;font-weight:700;color:#fff;background:#1d9bf0}.go:hover{background:#1a8cd8}
.x{width:22px;height:22px;line-height:22px;text-align:center;color:#536471;font-size:15px}.x:hover{background:rgba(29,155,240,.14)}.dark .x{color:#8b98a5}`;

  let bar = null;
  function hideBar() {
    if (bar) bar.remove();
    bar = null;
  }

  /** 页面上方那一条：{ text, kind: '' | 'ok' | 'err', dark, action?: { label, run }, closeLabel } */
  function showBar(doc, o) {
    hideBar();
    const host = doc.createElement('div');
    host.setAttribute('data-xcos-reply-bar', '');
    host.style.cssText = 'all:initial;position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:2147483301;';
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = doc.createElement('style');
    style.textContent = CSS;
    const box = doc.createElement('div');
    box.className = ['b', o.kind || '', o.dark ? 'dark' : ''].filter(Boolean).join(' ');
    box.setAttribute('role', o.kind === 'err' ? 'alert' : 'status');
    const msg = doc.createElement('span');
    msg.textContent = o.text;
    box.append(msg);
    const add = (cls, label, run) => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = cls;
      b.textContent = cls === 'x' ? '×' : label;
      if (cls === 'x') b.setAttribute('aria-label', label);
      b.addEventListener('click', run);
      box.append(b);
    };
    if (o.action) add('go', o.action.label, o.action.run);
    if (o.closeLabel) add('x', o.closeLabel, hideBar);
    // 点这一条不能让 X 当成点了弹窗外面
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'touchstart', 'click']) host.addEventListener(type, (ev) => ev.stopPropagation());
    shadow.append(style, box);
    doc.documentElement.appendChild(host);
    bar = host;
  }

  const api = { statusId, timeOf, ownIds, wasSent, watchSent, showBar, hideBar };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { xcosReply: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
