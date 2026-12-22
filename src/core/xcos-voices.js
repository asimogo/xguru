/*
 * X Creator OS · 写作分身的排序、使用次数与输入匹配（纯函数，docs/ARCHITECTURE.md §7.14）：
 * 1. order：当前选中的分身排最前，其余按使用次数从多到少，次数相同时沿用上游的顺序（最近用过的在前）；
 * 2. countUse：用这个分身生成一次记一次；只是点选不算；
 * 3. suggest / pick：在「临时 @账号」里输入时，先从当前账号的分身库里按账号名与显示名匹配，没有的可以作为新账号添加。
 * 分身库在 acct:<handle>.benchmarks.list，每个 X 账号各有一份；次数记在每条的 voiceUses。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const Bm = () => (isNode ? require('./benchmarks.js') : root.XP.benchmarks);
  const Tm = () => (isNode ? require('./text-match.js') : root.XP.textMatch);

  const MAX_SUGGEST = 5;
  const MAX_USES = 1000000;

  const low = (v) => String(v || '').replace(/^@+/, '').trim().toLowerCase();

  /** 使用次数：坏值按 0 处理 */
  function usesOf(bm) {
    const n = Math.floor(Number(bm && bm.voiceUses));
    return Number.isFinite(n) && n > 0 ? Math.min(MAX_USES, n) : 0;
  }

  function countUse(acct, handle) {
    const bm = Bm().findBenchmark(acct, low(handle));
    if (!bm) return null;
    bm.voiceUses = Math.min(MAX_USES, usesOf(bm) + 1);
    return bm;
  }

  function order(list, selected) {
    const sel = low(selected);
    const first = (b) => (sel && low(b.handle) === sel ? 1 : 0);
    // sort 是稳定的：两项都相同时保持上游的顺序
    return Bm().sortBenchmarksForVoice(list).sort((a, b) => first(b) - first(a) || usesOf(b) - usesOf(a));
  }

  /** 折叠全半角、大小写、繁简并去掉空白，「老雷」「老 雷」、「寶玉」「宝玉」按同一个写法比较 */
  const fold = (v) => Tm().foldText(v).replace(/\s+/g, '');

  /** 数字越小越靠前；-1 表示不匹配 */
  function rank(bm, needle) {
    const h = low(bm.handle);
    const n = fold(bm.name);
    if (h === needle) return 0;
    if (n === needle) return 1;
    if (h.startsWith(needle)) return 2;
    if (n.startsWith(needle)) return 3;
    if (h.includes(needle) || n.includes(needle)) return 4;
    return -1;
  }

  /**
   * 输入内容对应的候选。rows：库里匹配到的分身（最多 5 个，同一档内按使用次数）；
   * add：输入本身是有效账号、库里还没有时，可以添加的账号名（否则为空）。粘贴主页链接时只认那一个账号。
   */
  function suggest(list, raw) {
    const text = String(raw || '').normalize('NFKC').trim();
    const handle = Bm().normalizeHandle(text) || '';
    const isLink = /^https?:\/\/|\//i.test(text);
    const needle = isLink ? handle.toLowerCase() : fold(text).replace(/^@+/, '');
    if (!needle) return { rows: [], add: '' };
    const rows = order(list)
      .map((bm) => ({ bm, r: rank(bm, needle) }))
      .filter((x) => (isLink ? x.r === 0 : x.r >= 0))
      .sort((a, b) => a.r - b.r)
      .slice(0, MAX_SUGGEST)
      .map((x) => x.bm);
    const known = rows.some((bm) => low(bm.handle) === handle.toLowerCase());
    return { rows, add: handle && !known ? handle : '' };
  }

  /** 候选的账号名，顺序与列表显示的一致：库里的在前，「添加新账号」在最后 */
  function handlesOf(s) {
    return s.rows.map((bm) => bm.handle).concat(s.add ? [s.add] : []);
  }

  /** 按回车或点「设为分身」时用哪个账号：列表里高亮的那一条；没有候选时返回空 */
  function pick(list, raw, idx) {
    const all = handlesOf(suggest(list, raw));
    if (!all.length) return '';
    return all[Math.max(0, Math.min(all.length - 1, Math.floor(Number(idx)) || 0))];
  }

  /** ↑ / ↓ 移动高亮，到头后回到另一端 */
  function move(count, idx, step) {
    if (!(count > 0)) return 0;
    return (((Math.floor(Number(idx)) || 0) + step) % count + count) % count;
  }

  const api = { MAX_SUGGEST, MAX_USES, usesOf, countUse, order, suggest, handlesOf, pick, move };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { xcosVoices: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
