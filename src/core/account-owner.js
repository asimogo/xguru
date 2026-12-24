/*
 * 这份数据是哪个 X 账号的：登录是整个浏览器共用的，别的标签页切换账号后，没刷新的页面还显示旧账号，
 * 请求拿回来的却是新账号的数据。这里只做判断，不读写存储，也不发请求：
 *  - loginId      当前登录账号的数字 ID（X 自己的网页脚本也这样读）
 *  - judgeRound   一轮自动同步的响应是不是这个账号的
 *  - renamePatch  改了 @用户名：数字 ID 相同的旧名数据接到新名下
 */
(function (root) {
  'use strict';

  const low = (v) => String(v || '').replace(/^@+/, '').trim().toLowerCase();
  const plain = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

  /** 读不到时为空串 */
  function loginId(cookie) {
    const raw = /(?:^|;\s*)twid=([^;]+)/.exec(String(cookie || ''));
    if (!raw) return '';
    let v = raw[1];
    try {
      v = decodeURIComponent(v);
    } catch (e) { /* 不是编码过的，按原样认 */ }
    const m = /u=(\d+)/.exec(v);
    return m ? m[1] : '';
  }

  /**
   * 打开页面后登录有没有换过。只比前后，不和页面上的 @用户名比：代管账号时登录 ID 与页面上的账号本来就不同。
   * 任何一边读不到都当作没换，由响应里的 ID 把关。
   */
  function loginChanged(atLoad, now) {
    return Boolean(atLoad && now && atLoad !== now);
  }

  /**
   * 一轮自动同步的归属。overview / content 为解析后的概览与内容响应（没有就是 null）；others 为其他已保存账号的数字 ID。
   *  ok        是这个账号的
   *  mismatch  是别的账号的，或两份响应互相矛盾：整轮不存
   *  other     这个账号的 ID 还不知道，来的是另一个已保存账号的：整轮不存
   *  unknown   没有东西能证明：收益不存，其余照旧
   */
  function judgeRound(acct, o) {
    const own = low(acct && acct.handle);
    const { overview: ov, content: c, others, login } = o || {};
    const bound = String((acct && acct.userId) || '');
    const ovId = String((ov && ov.userId) || (c && !c.handle && c.userId) || '');
    // 内容响应带 @用户名，最可靠；它给出的 ID 与以前记下的不同时，以它为准
    if (c && c.handle) {
      if (low(c.handle) !== own) return 'mismatch';
      const id = String(c.userId || bound);
      return ovId && id && ovId !== id ? 'mismatch' : 'ok';
    }
    if (ov && ov.handle && low(ov.handle) !== own) return 'mismatch';
    if (ovId) {
      if (bound) return bound === ovId ? 'ok' : 'mismatch';
      return (others || []).some((id) => String(id) === ovId) ? 'other' : 'ok';
    }
    return bound && String(login || '') === bound ? 'ok' : 'unknown';
  }

  /* ---------- 改了 @用户名 ---------- */

  const COPIED = { strategy: 'xcos:strategy:', data: 'xcos:data:', growth: 'xcos:growth:', research: 'xcos:opportunity:', rules: 'xcos:writing-rules:', brief: 'xcos:brief:' };
  const DRAFT = 'xcos:draft:';
  const BRIEF_USAGE = 'xcos:brief-usage'; // 简报当天的次数，一条里按账号分开（xcos-brief.js）
  const CONFIG = 'xcos:config';
  /** 新名下已经有一部分内容时，这几项逐个字段补 */
  const NESTED = new Set(['benchmarks', 'copilot', 'replyGuard', 'updated']);

  const blank = (v) => (Array.isArray(v) ? !v.length : plain(v) ? !Object.keys(v).length : !v);

  /** 新名下是空的才补上旧名的，已有的不覆盖 */
  function fillAccount(acct, from) {
    for (const [k, v] of Object.entries(from || {})) {
      if (k === 'handle' || blank(v)) continue;
      if (blank(acct[k])) acct[k] = v;
      else if (NESTED.has(k) && plain(v) && plain(acct[k])) {
        for (const [f, x] of Object.entries(v)) if (blank(acct[k][f]) && !blank(x)) acct[k][f] = x;
      } else if (k === 'radar' && plain(v) && blank(acct.radar.items)) acct.radar = v;
    }
    return acct;
  }

  /** 新名下还没有自己的数据时，数字 ID 相同的已保存账号就是改名前的那个；有多个时取最近同步过的 */
  function formerName(accounts, handle, userId) {
    const id = String(userId || '');
    const own = low(handle);
    if (!id) return '';
    const mine = accounts[own];
    if (mine && (mine.userId || !blank(mine.posts) || !blank(mine.daily))) return '';
    const at = (h) => Number(accounts[h].updated && accounts[h].updated.content) || 0;
    return Object.keys(accounts).filter((h) => h !== own && accounts[h] && String(accounts[h].userId || '') === id).sort((a, b) => at(b) - at(a))[0] || '';
  }

  /**
   * 旧名下的战略、评估与决策、续写记录复制到新名下（新名下已有的不动，旧名下的留着），草稿搬过去；开过每日简报的，名单里换成新名。
   * all 为相关存储键的内容；返回 { set, remove }。acct: 由 fillAccount 处理。
   */
  function renamePatch(all, from, to) {
    const a = low(from);
    const b = low(to);
    const display = String(to || '').replace(/^@+/, '').trim();
    const set = {};
    const remove = [];
    for (const [kind, prefix] of Object.entries(COPIED)) {
      const v = all[prefix + a];
      if (!plain(v) || all[prefix + b] !== undefined) continue;
      set[prefix + b] = Object.assign({}, v, kind === 'strategy' ? { accountHandle: display } : { handle: b }, kind === 'data' ? { displayHandle: display } : {});
    }
    const used = all[BRIEF_USAGE];
    if (plain(used) && plain(used.by) && plain(used.by[a]) && !plain(used.by[b])) set[BRIEF_USAGE] = Object.assign({}, used, { by: { ...used.by, [b]: used.by[a] } }); // 改名不换来更多次数
    const opp = plain(all[CONFIG]) && all[CONFIG].opportunity;
    const briefFor = plain(opp) ? [].concat(opp.briefFor || []) : [];
    if (briefFor.some((x) => low(x) === a)) set[CONFIG] = Object.assign({}, all[CONFIG], { opportunity: Object.assign({}, opp, { briefFor: [...new Set(briefFor.map((x) => (low(x) === a ? b : low(x))))] }) });
    for (const [k, v] of Object.entries(all)) {
      if (!k.startsWith(`${DRAFT}${a}:`) || !plain(v)) continue;
      const next = `${DRAFT}${b}:${k.slice(DRAFT.length + a.length + 1)}`;
      if (all[next] !== undefined) continue;
      set[next] = Object.assign({}, v, { handle: b });
      remove.push(k);
    }
    return { set, remove };
  }

  const api = { loginId, loginChanged, judgeRound, fillAccount, formerName, renamePatch };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { accountOwner: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
