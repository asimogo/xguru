/*
 * 浮层视图：buildModel（纯数据）+ render（HTML 字符串）。
 * 不直接操作 DOM，便于在 Node 里测试。
 */
(function (root) {
  'use strict';

  const E = (root.XP && root.XP.estimate) || (typeof require === 'function' ? require('../core/estimate.js') : null);
  const P = (root.XP && root.XP.parse) || (typeof require === 'function' ? require('../core/parse.js') : null);
  const R = (root.XP && root.XP.radar) || (typeof require === 'function' ? require('../core/radar.js') : null);
  const B = (root.XP && root.XP.benchmarks) || (typeof require === 'function' ? require('../core/benchmarks.js') : null);
  const C = (root.XP && root.XP.copilot) || (typeof require === 'function' ? require('../core/copilot.js') : null);
  const PF = (root.XP && root.XP.prefilter) || (typeof require === 'function' ? require('../core/prefilter.js') : null);
  const RV = (root.XP && root.XP.replyReview) || (typeof require === 'function' ? require('../core/reply-review.js') : null);
  const RG = (root.XP && root.XP.replyGuard) || (typeof require === 'function' ? require('../core/reply-guard.js') : null);
  const AB = (root.XP && root.XP.aiBrain) || (typeof require === 'function' ? require('../core/ai-brain.js') : null);
  const PP = (root.XP && root.XP.pagePosts) || (typeof require === 'function' ? require('../core/page-posts.js') : null);
  const TZ = (root.XP && root.XP.tz) || (typeof require === 'function' ? require('../core/tz.js') : null);

  /*
   * X Creator OS：扩展资源（图标）的根地址，脚本启动时取一次。
   * 扩展重新加载后，没刷新的页面里 chrome.runtime.getURL 会抛错，图标就只剩文字；扩展 ID 固定，这个地址在更新后仍然有效。
   */
  const EXT_BASE = (() => {
    try {
      return chrome.runtime.getURL('') || '';
    } catch (e) {
      return '';
    }
  })();
  function extUrl(path) {
    if (EXT_BASE) return EXT_BASE + path;
    try {
      return chrome.runtime.getURL(path) || '';
    } catch (e) {
      return '';
    }
  }

  /** X Creator OS：扩展已更新，这个页面里的脚本与它断开了（见 store.js extensionGone） */
  function extensionStale() {
    const store = root.XP && root.XP.store;
    return Boolean(store && typeof store.extensionGone === 'function' && store.extensionGone());
  }

  /* ---------- 语言 ---------- */

  let LANG = 'zh';
  function detectPageLang() {
    if (typeof document !== 'undefined') {
      const docLang = document.documentElement && document.documentElement.lang;
      if (docLang) return String(docLang).trim();
      const ck = typeof document.cookie === 'string' ? document.cookie : '';
      const m = ck.match(/(?:^|;\s*)lang=([^;]+)/);
      if (m && m[1]) return String(m[1]).trim();
    }
    return '';
  }
  /** setting: 'auto' | 'zh' | 'en'；auto 优先跟随当前页面语言，再兜底浏览器语言 */
  function resolveLang(setting) {
    if (setting === 'zh' || setting === 'en') return setting;
    const pageLang = detectPageLang();
    if (pageLang) return /^zh/i.test(pageLang) ? 'zh' : 'en';
    const nav = typeof navigator !== 'undefined' ? (navigator.languages && navigator.languages[0]) || navigator.language || '' : 'zh';
    return /^zh/i.test(nav) ? 'zh' : 'en';
  }
  function setLang(lang) {
    LANG = lang === 'en' ? 'en' : 'zh';
  }
  const L = (zh, en) => (LANG === 'en' ? en : zh);
  const brandName = () => L('蓝V大神', 'XGuru');

  /* ---------- 格式化 ---------- */

  function fmtCount(n) {
    if (n == null || !Number.isFinite(n)) return '—';
    const a = Math.abs(n);
    if (a < 10000) return Math.round(n).toLocaleString('en-US');
    // 万 / 亿 统一四舍五入保留一位小数
    if (LANG === 'en') {
      if (Math.round(a / 100) < 1e4) return (n / 1e3).toFixed(1) + 'K';
      if (Math.round(a / 1e5) < 1e4) return (n / 1e6).toFixed(1) + 'M';
      return (n / 1e9).toFixed(1) + 'B';
    }
    if (Math.round(a / 1e3) < 1e5) return (n / 1e4).toFixed(1) + '万';
    return (n / 1e8).toFixed(1) + '亿';
  }

  function fmtMoney(n, digits) {
    if (n == null || !Number.isFinite(n)) return '—';
    const d = digits == null ? 2 : digits;
    return '$' + n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  function fmtDay(d) {
    if (!d) return '—';
    const [, m, day] = d.split('-');
    return `${String(m).padStart(2, '0')}.${String(day).padStart(2, '0')}`;
  }

  function fmtRange(a, b) {
    if (!a) return '—';
    if (!b || a === b) return fmtDay(a);
    return L(`${fmtDay(a)} ～ ${fmtDay(b)}`, `${fmtDay(a)} – ${fmtDay(b)}`);
  }

  function fmtAgo(ms, now) {
    if (!ms) return L('从未', 'never');
    const s = Math.max(0, (now - ms) / 1000);
    if (s < 90) return L('刚刚', 'just now');
    if (s < 3600) return L(`${Math.round(s / 60)} 分钟前`, `${Math.round(s / 60)}m ago`);
    if (s < 86400) return L(`${Math.round(s / 3600)} 小时前`, `${Math.round(s / 3600)}h ago`);
    return L(`${Math.round(s / 86400)} 天前`, `${Math.round(s / 86400)}d ago`);
  }

  function fmtPct(x) {
    return x == null ? '—' : `${Math.round(x * 100)}%`;
  }

  let CUR_TZ = 'Asia/Shanghai';
  function resolveTimezone(setting, lang) {
    const resolvedLang = lang || LANG;
    if (TZ && typeof TZ.resolveTimezone === 'function') {
      return TZ.resolveTimezone(setting, { lang: resolvedLang });
    }
    return resolvedLang === 'en' ? 'America/New_York' : 'Asia/Shanghai';
  }
  function setTimezone(tz) {
    CUR_TZ = (tz && TZ && typeof TZ.isValidTimezone === 'function' && TZ.isValidTimezone(tz)) ? tz : resolveTimezone('auto', LANG);
  }
  function getTimezone() {
    return CUR_TZ;
  }

  function fmtTimeHM(ms, now, tz) {
    if (!ms || !Number.isFinite(ms)) return '—';
    const zone = tz || CUR_TZ;
    const hm = TZ && typeof TZ.fmtHM === 'function'
      ? TZ.fmtHM(ms, zone)
      : (() => {
        const d = new Date(ms);
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      })();
    if (!now || !Number.isFinite(now)) return hm;
    const dayStr = todayStr(ms, zone);
    const curStr = todayStr(now, zone);
    if (dayStr === curStr) return hm;
    if (E.diffDays(dayStr, curStr) === 1) return L(`昨天 ${hm}`, `yesterday ${hm}`);
    return `${fmtDay(dayStr)} ${hm}`;
  }

  function fmtMuteUntil(ms, now, tz) {
    if (!ms || !Number.isFinite(ms)) return '';
    const zone = tz || CUR_TZ;
    const hm = TZ && typeof TZ.fmtHM === 'function'
      ? TZ.fmtHM(ms, zone)
      : (() => {
        const d = new Date(ms);
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      })();
    if (!now || !Number.isFinite(now)) return hm;
    const dayStr = todayStr(ms, zone);
    const curStr = todayStr(now, zone);
    if (dayStr === curStr) return L(`今天 ${hm}`, `today ${hm}`);
    if (E.diffDays(curStr, dayStr) === 1) return L(`明天 ${hm}`, `tomorrow ${hm}`);
    return `${fmtDay(dayStr)} ${hm}`;
  }

  function fmtHour(ms, tz) {
    if (!ms || !Number.isFinite(ms)) return '—';
    const zone = tz || CUR_TZ;
    if (TZ && typeof TZ.fmtHour === 'function') return TZ.fmtHour(ms, zone);
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, '0')}:00`;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function todayStr(now, tz) {
    const zone = tz || CUR_TZ;
    if (TZ && typeof TZ.dayKey === 'function') return TZ.dayKey(now, zone);
    const d = new Date(now);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function mapExposureItem(acctHandle, entry, tz) {
    const p = entry.post || {};
    const chars = [...String(p.text || '')];
    const zone = tz || CUR_TZ;
    return {
      id: p.id,
      kind: p.kind || 'post',
      url: `https://x.com/${encodeURIComponent(acctHandle)}/status/${p.id}`,
      text: chars.slice(0, 72).join('') + (chars.length > 72 ? '…' : ''),
      impressions: Number(p.impressions) || 0,
      delta: Number(entry.delta) || 0,
      rate: E.rate(p),
      bookmarks: Number(p.bookmarks) || 0,
      media: p.media || 'none',
      createdAt: p.createdAt,
      createdDay: Number.isFinite(p.createdAt) ? todayStr(p.createdAt, zone) : null,
      isNewToday: !!entry.isNewToday,
      isOlder: !!entry.isOlder,
    };
  }

  /* ---------- 视图模型 ---------- */

  function buildModel(acct, settings, now) {
    setLang(resolveLang(settings && settings.lang));
    const tz = resolveTimezone(settings && settings.timezone, LANG);
    setTimezone(tz);
    const m = { handle: acct.handle, now, settings, tz };
    const daily = acct.daily || {};
    const hasOverview = Object.keys(daily).length > 0;
    const ocr = acct.ocr;
    m.hasOverview = hasOverview;
    m.hasOcr = !!(ocr && ocr.status && ocr.status !== 'unknown');
    m.dataTo = E.lastDay(daily);
    m.updated = acct.updated || {};

    const status = ocr && ocr.status ? ocr.status : 'unknown';
    m.status = status;
    m.isEnrolled = status === 'enrolled';
    m.showThresholdProgress = status === 'not_eligible' || status === 'eligible' || status === 'pending' || status === 'paused';
    m.hasSyncTemplates = !!(acct.syncTemplates && Object.keys(acct.syncTemplates).length);

    // 门槛：优先用收益页上显示的数字，其次用 X 官方硬性标准
    const OFFICIAL_IMPRESSION_TARGET = 500000;
    const OFFICIAL_FOLLOWER_TARGET = 500;
    const prog = P.classifyProgress(ocr && ocr.progress);
    const impTarget = prog.impressions ? prog.impressions.target : OFFICIAL_IMPRESSION_TARGET;
    const folTarget = prog.followers ? prog.followers.target : OFFICIAL_FOLLOWER_TARGET;
    const r90 = E.rolling90(daily, 'impV');
    const t7 = E.trend7(daily, 'impV');
    const impCur = prog.impressions ? prog.impressions.current : r90 ? r90.value : null;
    const folCur = prog.followers ? prog.followers.current : acct.verifiedFollowers;
    m.followers = acct.followers != null && Number.isFinite(Number(acct.followers)) ? Number(acct.followers) : null;
    m.verifiedFollowers = folCur != null && Number.isFinite(Number(folCur)) ? Number(folCur) : null;

    m.progress = {
      impressions: {
        current: impCur,
        target: impTarget,
        pct: impCur != null && impTarget ? Math.min(1, impCur / impTarget) : null,
        source: prog.impressions ? 'page' : 'settings',
        coveredDays: r90 ? r90.coveredDays : 0,
      },
      followers: {
        current: folCur,
        target: folTarget,
        pct: folCur != null && folTarget ? Math.min(1, folCur / folTarget) : null,
        source: prog.followers ? 'page' : 'settings',
      },
      eta: hasOverview && impTarget ? E.etaDays(daily, impTarget) : null,
    };
    m.trend = t7;
    m.trendTotal = E.trend7(daily, 'imp');

    if (status === 'enrolled') {
      const e = ocr ? E.earnings(daily, ocr) : { total: null, last: null, next: null, calib: { samples: [], rpm: null }, nextEst: null, accrual: null };
      m.earnings = e;
      m.daysToNext = e.next ? E.diffDays(todayStr(now, tz), e.next) : null;
    }

    // 爆款榜
    const posts = acct.posts || [];
    m.allPosts = posts; // X Creator OS 续写与回看：选帖、确认与回看用（growth-view.js）
    m.hasPosts = posts.length > 0;
    m.hasContentSynced = m.hasPosts || !!(acct.updated && acct.updated.content > 0);
    m.topKind = settings.tab === 'reply' && !xcosUiOn() ? 'post' : settings.tab; // 「回复」标签只在 X Creator OS 开启时有
    // X Creator OS：「内容」页缺的推文用页面上的公开浏览量补；它没有完整的互动数据，不参加互动率排序
    const byViews = settings.sortBy !== 'engagementRate';
    const board = xcosUiOn() ? PP.board(acct) : posts;
    const topOpts = { kind: m.topKind, rangeDays: settings.range, sortBy: settings.sortBy, now, limit: 5 };
    const tp = E.topPosts(byViews ? board : posts, topOpts);
    m.topUnrated = byViews ? 0 : E.topPosts(board, topOpts).pool.filter((p) => p.page).length;
    m.poolCount = tp.pool.length;
    m.top = tp.top.map((p) => ({
      id: p.id,
      kind: p.kind,
      url: `https://x.com/${encodeURIComponent(acct.handle)}/status/${p.id}`,
      text: [...E.ownText(p)].slice(0, 40).join('') + ([...E.ownText(p)].length > 40 ? '…' : ''),
      fullText: E.ownText(p),
      title: p.title || '',
      impressions: p.impressions,
      page: Boolean(p.page),
      rate: p.page ? null : E.rate(p),
      likes: p.likes,
      bookmarks: p.bookmarks,
      media: p.media,
      createdAt: p.createdAt,
      seenAt: p.seenAt || 0,
    }));
    m.insights = E.insights(tp.top, tp.pool, byViews ? board : posts, settings.range, now, LANG, tz);
    m.topFormulaKey = C && typeof C.topFormulaSliceKey === 'function'
      ? C.topFormulaSliceKey({ kind: m.topKind, rangeDays: settings.range, sortBy: settings.sortBy, lang: LANG })
      : `${m.topKind || 'post'}:${Number(settings.range) === 7 ? 7 : 30}:${settings.sortBy || 'impressions'}:${LANG}`;
    m.topFormulaSig = C && typeof C.topPostsSignature === 'function'
      ? C.topPostsSignature(tp.top)
      : tp.top.slice(0, 5).map((p) => String((p && p.id) || '')).filter(Boolean).join(',');
    const storedFormula = acct.topFormula && typeof acct.topFormula === 'object' ? acct.topFormula[m.topFormulaKey] : null;
    m.aiFormula = (storedFormula && Array.isArray(storedFormula.bullets) && storedFormula.bullets.length)
      ? {
        v: Number(storedFormula.v) || 1,
        bullets: storedFormula.bullets.slice(0, 3),
        topics: Array.isArray(storedFormula.topics) ? storedFormula.topics.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 3) : [],
        text: String(storedFormula.text || storedFormula.bullets.join('\n')),
        updatedAt: Number(storedFormula.updatedAt) || 0,
        provider: String(storedFormula.provider || 'x-grok'),
        topSig: String(storedFormula.topSig || ''),
      }
      : null;
    m.lang = LANG;
    m.replyShare = E.replyShare(posts, settings.range, now);
    m.avatar = acct.avatar || null;
    m.displayName = acct.displayName || null;
    m.analyticsLocked = !!acct.analyticsLocked && !hasOverview && !m.isEnrolled;
    m.payouts = ocr && ocr.payouts ? ocr.payouts : [];
    m.spark = m.dataTo ? Array.from({ length: 14 }, (_, i) => (daily[E.addDays(m.dataTo, i - 13)] || {}).impV || 0) : null;
    m.daily7 = m.dataTo
      ? Array.from({ length: 7 }, (_, i) => {
        const date = E.addDays(m.dataTo, i - 6);
        const row = daily[date] || {};
        const imp = Math.max(0, Number(row.imp) || 0);
        const impV = Math.max(0, Number(row.impV) || 0);
        const prevDate = E.addDays(date, -1);
        const prevRow = daily[prevDate];
        return {
          date,
          imp,
          impV,
          share: imp > 0 ? impV / imp : null,
          prevImp: prevRow ? Number(prevRow.imp) || 0 : null,
          prevImpV: prevRow ? Number(prevRow.impV) || 0 : null,
        };
      })
      : [];
    m.sincePayout = sincePayout(daily, acct.recent || {}, m.payouts[0], m.dataTo);
    const live = typeof E.aggregateTodayLive === 'function'
      ? E.aggregateTodayLive(acct, daily, now, tz)
      : { today: buildToday(daily, acct.recent || {}, m.sincePayout), todayHourly: [], todayTrace: [] };
    const rawH = live.todayHourly || [];
    m.todayHourly = rawH.map((pt, i) => ({
      ts: pt.ts,
      imp: Math.max(0, Number(pt.imp) || 0),
      prevImp: i > 0 ? Math.max(0, Number(rawH[i - 1].imp) || 0) : null,
    }));
    m.todayTrace = (live.todayTrace || [])
      .filter((pt) => pt && Number.isFinite(pt.ts))
      .map((pt) => ({ ts: pt.ts, total: Math.max(0, Number(pt.total) || 0) }))
      .sort((a, b) => a.ts - b.ts);
    const expToday = E.todayPostBreakdown(posts, acct.postSnaps || {}, live.today ? live.today.date : null, now, tz);
    const exp7 = E.rangePostBreakdown(posts, acct.postSnaps || {}, 7, now, tz);
    if (live.today) {
      let total = Math.max(0, Number(live.today.total) || 0);
      if (live.today.isColdSplitStart && expToday.trackedSum > total) {
        total = expToday.trackedSum;
      }
      const share = resolveRefShare(daily, m.sincePayout);
      const estVerified = share != null && share > 0 ? Math.round(total * share) : null;
      const prevTotal = live.today.prevTotal != null ? Math.max(0, Number(live.today.prevTotal) || 0) : null;
      const changePct = prevTotal != null && prevTotal > 0 ? (total - prevTotal) / prevTotal : null;
      m.today = {
        date: live.today.date,
        total,
        share,
        estVerified,
        prevDate: live.today.prevDate,
        prevTotal,
        changePct,
      };
    } else {
      m.today = null;
    }
    m.exposure = {
      today: Object.assign({}, expToday, { items: expToday.items.map((x) => mapExposureItem(acct.handle, x, tz)) }),
      range7: {
        days: 7,
        published: Object.assign({}, exp7.published, { items: exp7.published.items.map((x) => mapExposureItem(acct.handle, x, tz)) }),
        delta: Object.assign({}, exp7.delta, { items: exp7.delta.items.map((x) => mapExposureItem(acct.handle, x, tz)) }),
      },
    };
    m.pill = pillText(m);
    m.grokQuota = acct.grokQuota && typeof acct.grokQuota === 'object' ? acct.grokQuota : null;
    m.rateLimitUntil = Number(acct.rateLimitUntil) || 0;
    m.radar = acct.radar && typeof acct.radar === 'object'
      ? {
        items: Array.isArray(acct.radar.items) ? acct.radar.items : [],
        updatedAt: Number(acct.radar.updatedAt) || 0,
        lastAutoSyncAt: Number(acct.radar.lastAutoSyncAt) || 0,
      }
      : { items: [], updatedAt: 0, lastAutoSyncAt: 0 };
    // 智能初筛（按账号）：名单在打开「热点」时推算，关闭时 smart 为 null
    m.radarPrefs = PF ? PF.readPrefs(acct) : { enabled: false, core: '', related: '' };
    const xcos = root.XP && root.XP.creatorOs;
    m.radar.smart = PF && settings.panelTab === 'radar'
      ? PF.buildView(acct, now, {
        blocked: xcos && xcos.blockedHandles ? xcos.blockedHandles() : [],
        handled: xcos && xcos.handledPosts ? xcos.handledPosts(acct.handle) : null,
        adviceOf: xcos && xcos.adviceFor,
      })
      : null;
    m.benchmarks = acct.benchmarks && typeof acct.benchmarks === 'object'
      ? {
        list: Array.isArray(acct.benchmarks.list) ? acct.benchmarks.list : [],
        candidates: Array.isArray(acct.benchmarks.candidates) ? acct.benchmarks.candidates : [],
        updatedAt: Number(acct.benchmarks.updatedAt) || 0,
        lastAutoSyncAt: Number(acct.benchmarks.lastAutoSyncAt) || 0,
      }
      : { list: [], candidates: [], updatedAt: 0, lastAutoSyncAt: 0 };
    m.dna = C ? C.extractDna(posts, now) : { samples: [], avgLen: 120 };
    m.voicePerf = C && typeof C.summarizeVoicePerformance === 'function' ? C.summarizeVoicePerformance(acct) : {};
    m.adoptedCount = acct.copilot && Array.isArray(acct.copilot.adopted) ? acct.copilot.adopted.length : 0;
    m.copilotMutedUntil = (acct.copilot && Number(acct.copilot.mutedUntil)) || 0;
    m.copilotIsMuted = m.copilotMutedUntil > now;
    const rgState = RG && typeof RG.ensureReplyGuardState === 'function'
      ? RG.ensureReplyGuardState(acct)
      : (acct.replyGuard && typeof acct.replyGuard === 'object' ? acct.replyGuard : { blacklist: [], repliedIds: [], skippedIds: [], mutedUntil: 0 });
    m.replyGuardBlacklist = Array.isArray(rgState.blacklist) ? rgState.blacklist.slice() : [];
    m.replyGuardMutedUntil = Number(rgState.mutedUntil) || 0;
    m.replyGuardIsMuted = m.replyGuardMutedUntil > now;
    return m;
  }

  function resolveRefShare(daily, since) {
    let share = since && since.share != null ? since.share : null;
    if (share == null) {
      const end = E.lastDay(daily);
      if (end) {
        const from = E.addDays(end, -6);
        const to = E.addDays(end, 1);
        const tot = E.sumRange(daily, from, to, 'imp');
        const ver = E.sumRange(daily, from, to, 'impV');
        if (tot.sum > 0) share = ver.sum / tot.sum;
      }
    }
    return share;
  }

  /** 今日实时总曝光（来自 X hourly_backfill）及按近期蓝V占比估算的今日蓝V曝光 */
  function buildToday(daily, recent, since) {
    if (!recent || typeof recent !== 'object') return null;
    const days = Object.keys(recent).filter((d) => recent[d] != null).sort();
    if (!days.length) return null;
    const date = days[days.length - 1];
    const total = Number(recent[date]) || 0;
    const share = resolveRefShare(daily, since);
    const estVerified = share != null && share > 0 ? Math.round(total * share) : null;
    const prevDate = E.addDays(date, -1);
    const prevTotal = daily && daily[prevDate]
      ? daily[prevDate].imp
      : (recent && recent[prevDate] != null ? Number(recent[prevDate]) || 0 : null);
    const changePct = prevTotal != null && prevTotal > 0 ? (total - prevTotal) / prevTotal : null;
    return { date, total, share, estVerified, prevDate, prevTotal, changePct };
  }

  /** 本期（正在累计、计入下一笔发放）的总曝光与蓝V曝光：从上期周二截止的次日起算 */
  function sincePayout(daily, recent, last, dataTo) {
    if (!last || !dataTo) return null;
    const w = E.currentWindow(last.date, dataTo);
    if (dataTo < w.from) return null;
    const end = E.addDays(dataTo, 1);
    const tot = E.sumRange(daily, w.from, end, 'imp');
    const ver = E.sumRange(daily, w.from, end, 'impV');
    let extra = 0;
    let recentTo = null;
    for (const d of Object.keys(recent).sort()) {
      if (d > dataTo) {
        extra += recent[d];
        recentTo = d;
      }
    }
    const total = tot.sum + extra;
    return {
      from: w.from, cutoff: E.addDays(w.to, -1), payDate: w.payDate, dataTo, recentTo, total, verified: ver.sum, extra,
      share: tot.sum ? ver.sum / tot.sum : null,
      days: tot.covered,
    };
  }

  function pillText(m) {
    if (m.analyticsLocked) return L('需开通蓝V', 'Needs Premium');
    if (m.status === 'enrolled' && m.earnings) {
      const est = m.earnings.nextEst && m.earnings.nextEst.est;
      if (est) return L(`下次 ~${fmtMoney(est.mid, 0)}`, `Next ~${fmtMoney(est.mid, 0)}`);
      return m.earnings.total != null ? fmtMoney(m.earnings.total, 0) : L('已开通', 'Enrolled');
    }
    if (m.showThresholdProgress) {
      const p = m.progress.impressions.pct;
      if (p != null) return L(`达标 ${fmtPct(p)}`, `${fmtPct(p)} to goal`);
    }
    if (m.trend) return L(`近7天 +${fmtCount(m.trend.sum)}`, `7d +${fmtCount(m.trend.sum)}`);
    return brandName();
  }


  /** 收起状态的摘要卡：关键数字一屏看完，点任意处展开 */
  function renderMini(m, logo) {
    const stat = (k, v, cls) => `<div class="mini-s"><div class="mini-k">${k}</div><div class="mini-v${cls ? ' ' + cls : ''}">${v}</div></div>`;
    let sub = '';
    let stats = [];
    let bar = '';
    if (m.isEnrolled && m.earnings) {
      const e = m.earnings;
      const est = e.nextEst && e.nextEst.est;
      if (e.next) {
        const when = m.daysToNext != null && m.daysToNext >= 0 ? (m.daysToNext === 0 ? L('今天', 'today') : L(`${m.daysToNext} 天后`, `in ${m.daysToNext}d`)) : '';
        sub = L(`${fmtDay(e.next)} 发放`, `Payout ${fmtDay(e.next)}`) + (when ? ` · ${when}` : '');
      }
      stats.push(stat(L('下次预估', 'Next payout'), est ? money0(est.mid) : L('待估', 'TBD'), 'blue'));
      if (m.sincePayout) stats.push(stat(L('本期蓝V曝光', 'Verified views'), fmtCount(m.sincePayout.verified)));
      else if (m.trend) stats.push(stat(L('近7天蓝V曝光', 'Verified · 7d'), fmtCount(m.trend.sum)));
      if (e.total != null) stats.push(stat(L('累计收益', 'Total earned'), money0(e.total)));
      if (e.next && m.daysToNext != null && m.daysToNext >= 0) {
        const elapsed = Math.min(14, Math.max(0, 14 - m.daysToNext));
        bar = `<div class="bar seg14 mini-bar">${Array.from({ length: 14 }, (_, i) => `<i class="${i < elapsed ? 'on' : ''}"></i>`).join('')}</div>`;
      }
    } else if (m.showThresholdProgress) {
      const imp = m.progress.impressions;
      const fol = m.progress.followers;
      const eta = m.progress.eta;
      sub = eta && eta.days === 0 ? L('曝光已达标', 'Views goal met') : eta ? L(`预计 ${eta.days} 天后达标`, `~${eta.days}d to goal`) : L('开通原创内容奖励进度', 'Rewards eligibility');
      stats.push(stat(L('90天认证曝光', 'Verified · 90d'), `${fmtCount(imp.current)}<small> / ${fmtCount(imp.target)}</small>`, 'blue'));
      stats.push(stat(L('认证粉丝', 'Verified followers'), `${fmtCount(fol.current)}<small> / ${fmtCount(fol.target)}</small>`));
      if (imp.pct != null) bar = `<div class="bar mini-bar"><i style="width:${Math.round(imp.pct * 100)}%"></i></div>`;
    } else if (m.trend) {
      stats.push(stat(L('近7天认证曝光', 'Verified · 7d'), '+' + fmtCount(m.trend.sum), 'blue'));
      if (m.trend.changePct != null) stats.push(stat(L('较前7天', 'vs prev 7d'), (m.trend.changePct >= 0 ? '+' : '') + Math.round(m.trend.changePct * 100) + '%'));
    }
    const t = m.top && m.top[0];
    const hot = t ? `<div class="mini-hot"><span class="mini-tag">${L(`${m.settings.range}天爆款`, `Top · ${m.settings.range}d`)}</span><b>${fmtCount(t.impressions)}</b><span class="mini-txt">${esc(t.text)}</span></div>` : '';
    return `<div class="mini" data-act="expand" data-drag="1" role="button" tabindex="0" title="${L('点击展开', 'Click to expand')}">
      <div class="mini-h"><span class="brand">${logo}${brandName()}</span>${sub ? `<span class="mini-sub">${esc(sub)}</span>` : ''}<span class="mini-open" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg></span></div>
      ${stats.length ? `<div class="mini-row">${stats.join('')}</div>` : `<div class="mini-sub">${L('点击展开查看收益与爆款', 'Click to see earnings and top posts')}</div>`}
      ${bar}${hot}
    </div>`;
  }

  /** 别的标签页切换了账号，这个页面还停在旧账号：写明自动同步已停，请用户刷新 */
  function renderLoginSwitched(m, ui) {
    if (!ui.loginSwitched) return '';
    return `
      <div class="cp-stale login-other" role="status"><span>${esc(L(`登录账号已更换，请刷新页面。这里还是 @${m.handle}，自动同步已停。`, `You switched accounts. Reload the page: it still shows @${m.handle}, and auto sync is paused.`))}</span><button type="button" class="cp-mute-act" data-act="xcos-page-reload">${L('刷新页面', 'Reload')}</button></div>`;
  }

  /** 底栏：左侧一眼看同步状态（悬停看明细），右侧是可点的快捷按钮 */
  function renderFoot(m, ui) {
    const ov = m.updated.overview || 0;
    const oc = m.updated.ocr || 0;
    const detail = L(`曝光同步于 ${fmtAgo(ov, m.now)}\n收益同步于 ${fmtAgo(oc, m.now)}`, `Views synced ${fmtAgo(ov, m.now)}\nEarnings synced ${fmtAgo(oc, m.now)}`);
    let state;
    let text;
    if (ui.syncing) {
      state = 'busy';
      text = L('正在同步…', 'Syncing…');
    } else if (ui.syncNote) {
      state = 'warn';
      text = ui.syncNote;
    } else if (!ov && !oc) {
      state = 'off';
      text = L('尚未同步', 'Not synced yet');
    } else {
      // 两类数据都同步过时，按较早的那个算，避免收益很久没更新却显示"刚刚"
      const last = ov && oc ? Math.min(ov, oc) : ov || oc;
      state = m.now - last <= 30 * 60000 ? 'ok' : 'warn';
      const ago = fmtAgo(last, m.now);
      text = L(ago === '刚刚' ? '刚刚已同步' : `${ago}已同步`, ago); // 英文更长，圆点已表示同步状态，只写时间
    }
    const ext = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8"/></svg>';
    const ghIcon = '<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>';
    const ghTip = tip(
      L('GitHub 已开源', 'Open Source on GitHub'),
      [[L('仓库', 'Repo'), 'mileson/xguru']],
      L('全部源码公开，感兴趣可以复刻一份自己改，顺手也期待给个 Star ⭐', 'Full source code is open. Feel free to fork and customize it, and a Star ⭐ is always welcome!')
    );
    return `<div class="foot">
      <span class="sync-st st-${state}" title="${esc(ui.syncNote ? ui.syncNote + '\n' + detail : detail)}"><i></i><span>${esc(text)}</span></span>
      <span class="links">
        <a class="chip gh" href="${LINKS.github}" target="_blank" rel="noopener" data-tip="1" aria-label="${L('查看 GitHub 开源仓库，欢迎复刻和 Star', 'Open-source on GitHub — fork or Star')}">${ghIcon}${L('开源', 'GitHub')}${ghTip}</a>
        <a class="chip" href="${LINKS.author}" target="_blank" rel="noopener" title="${L('在 X 上关注作者 @Mileson07', 'Follow the author @Mileson07 on X')}">${L('关注作者', 'Follow Author')}${ext}</a>
        <a class="chip rate" href="${esc(reviewUrl())}" target="_blank" rel="noopener" title="${L('去 Chrome 应用商店给个好评', 'Rate us on the Chrome Web Store')}">★ ${L('好评', 'Rate')}</a>
      </span>
    </div>`;
  }

  /* ---------- 渲染 ---------- */

  const LINKS = {
    analytics: 'https://x.com/i/account_analytics',
    content: 'https://x.com/i/account_analytics/content',
    rewards: 'https://x.com/i/jf/creators/original_content_rewards',
    premium: 'https://x.com/i/premium_sign_up?referring_page=analytics',
    github: 'https://github.com/mileson/xguru',
    author: 'https://x.com/Mileson07',
  };

  const STORE_ID = 'pbnggceodeakkmobobkkghmcdcjcdolb';

  function reviewUrl() {
    const id = STORE_ID || (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id ? chrome.runtime.id : '');
    return id ? `https://chromewebstore.google.com/detail/${encodeURIComponent(id)}/reviews` : 'https://chromewebstore.google.com/';
  }

  function bar(pct) {
    const w = pct == null ? 0 : Math.round(pct * 100);
    return `<div class="bar"><i style="width:${w}%"></i></div>`;
  }

  function renderProgress(m) {
    const p = m.progress;
    const imp = p.impressions;
    const fol = p.followers;
    let eta = '';
    if (p.eta && p.eta.days === 0) eta = `<span class="ok">${L('已达标', 'Goal met')}</span>`;
    else if (p.eta) eta = L(`预计 <b>${p.eta.days}</b> 天达标${p.eta.rough ? '（粗估）' : ''}`, `About <b>${p.eta.days}</b> days to goal${p.eta.rough ? ' (rough)' : ''}`);
    else if (m.hasOverview) eta = L('按当前速度 180 天内难以达标', 'Unlikely within 180 days at this pace');
    const t = m.trend;
    const rows = [];
    rows.push(`
      <div class="row"><span class="k">${L('认证曝光 · 90 天', 'Verified views · 90d')}</span><span class="v">${fmtCount(imp.current)} / ${fmtCount(imp.target)}${imp.pct != null && imp.pct >= 1 ? ' <span class="ok">✓</span>' : ''}</span></div>
      ${bar(imp.pct)}
      <div class="sub">${eta}</div>`);
    if (imp.source === 'settings') {
      rows.push(`<div class="hint">${L(`门槛 ${fmtCount(imp.target)} 为官方标准${imp.coveredDays && imp.coveredDays < 90 ? `；已有 ${imp.coveredDays} 天数据` : ''}`, `Official goal ${fmtCount(imp.target)}${imp.coveredDays && imp.coveredDays < 90 ? `; ${imp.coveredDays} days of data` : ''}`)}</div>`);
    }
    rows.push(`
      <div class="row"><span class="k">${L('认证粉丝', 'Verified followers')}</span><span class="v">${fmtCount(fol.current)} / ${fmtCount(fol.target)}${fol.pct != null && fol.pct >= 1 ? ' <span class="ok">✓</span>' : ''}</span></div>
      ${bar(fol.pct)}`);
    rows.push(renderTrend(m, L('近 7 天认证曝光', 'Verified views · 7d')));
    return rows.join('');
  }

  function sparkline(vals, opts) {
    if (!vals || vals.length < 2) return '';
    const compact = !!(opts && opts.compact);
    const W = 120, H = compact ? 22 : 28, max = Math.max(...vals, 1);
    const pts = vals.map((v, i) => [(i / (vals.length - 1)) * W, H - 2 - (v / max) * (H - 4)]);
    const line = pts.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
    const last = pts[pts.length - 1];
    return `<svg class="spark${compact ? ' compact' : ''}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"${compact ? ' preserveAspectRatio="none"' : ''} aria-hidden="true">
      <polygon points="0,${H} ${line} ${W},${H}" class="area"/><polyline points="${line}" class="ln"/>
      <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="${compact ? '2.2' : '2.5'}" class="pt"/></svg>`;
  }

  function renderTrend(m, label) {
    if (!m.trend) return '';
    const c = m.trend.changePct;
    const badge = c != null ? `<span class="badge ${c >= 0 ? 'up' : 'down'}">${c >= 0 ? '▲' : '▼'}${Math.abs(Math.round(c * 100))}%</span>` : '';
    const td = m.today;
    if (!td) {
      return `<div class="trend trend-btn" role="button" tabindex="0" data-act="open-exposure" data-v="7d"><div><div class="trend-7d-h"><span class="k">${label}</span><span class="trend-go" aria-hidden="true">›</span></div><div class="tv">+${fmtCount(m.trend.sum)} ${badge}</div></div>${sparkline(m.spark)}</div>`;
    }
    const tdBadge = td.changePct != null
      ? `<span class="badge ${td.changePct >= 0 ? 'up' : 'down'}">${td.changePct >= 0 ? '▲' : '▼'}${Math.abs(Math.round(td.changePct * 100))}%</span>`
      : '';
    const sharePct = td.share != null ? Math.round(td.share * 100) : null;
    const todayTip = tip(L(`今日实时曝光 · ${fmtDay(td.date)}`, `Today live · ${fmtDay(td.date)}`), [
      [L('今日总曝光', 'Total today'), td.total.toLocaleString('en-US'), true],
      td.estVerified != null && [L('估算蓝V曝光', 'Est. verified'), L(`约 ${td.estVerified.toLocaleString('en-US')}`, `~${td.estVerified.toLocaleString('en-US')}`), true],
      sharePct != null && [L('参考蓝V占比', 'Ref. verified share'), `${sharePct}%`],
      td.prevTotal != null && [L('昨日总曝光', 'Yesterday total'), fmtCount(td.prevTotal)],
      td.changePct != null && [L('较昨日', 'vs yesterday'), (td.changePct >= 0 ? '+' : '') + Math.round(td.changePct * 100) + '%'],
    ], L(
      'X 实时回填按小时更新总曝光，暂不直接区分蓝V用户；估算蓝V曝光按近期蓝V占比推算，仅供参考。点击可查看各帖子预估曝光明细。',
      'X live backfill updates total views hourly without splitting verified users yet; estimated verified views use your recent verified share, for reference only. Click to view per-post estimated breakdown.'
    ));
    const pctTag = sharePct != null ? `<span class="trend-v-pct">${L(`（${sharePct}%）`, ` (${sharePct}%)`)}</span>` : '';
    const estLine = td.estVerified != null
      ? `<div class="trend-v">${ICONS.verified}<span>${L(`约 ${fmtCount(td.estVerified)}`, `~${fmtCount(td.estVerified)}`)}${pctTag}</span></div>`
      : '';
    return `<div class="trend trend-split">
      <div class="trend-today trend-btn" role="button" tabindex="0" data-act="open-exposure" data-v="today" data-tip="1">${todayTip}
        <div class="trend-live"><span><i class="live-dot" aria-hidden="true"></i><span>${L('今日实时', 'Today live')}</span></span><span class="trend-go" aria-hidden="true">›</span></div>
        <div class="tv">${fmtCount(td.total)}${tdBadge ? ' ' + tdBadge : ''}</div>
        ${estLine}
      </div>
      <div class="trend-7d trend-btn" role="button" tabindex="0" data-act="open-exposure" data-v="7d">
        <div class="trend-7d-h"><span class="k">${label}</span><span class="trend-go" aria-hidden="true">›</span></div>
        <div class="tv">+${fmtCount(m.trend.sum)} ${badge}</div>
        ${sparkline(m.spark, { compact: true })}
      </div>
    </div>`;
  }

  /** 自定义悬停卡片：rows = [[标签, 数值, 高亮?]]；内容放在隐藏节点里，由 main.js 显示到浮层顶层 */
  function tip(title, rows, note) {
    const body = rows.filter(Boolean).map((r) => `<div class="tr"><span>${esc(r[0])}</span><b${r[2] ? ' class="hl"' : ''}>${esc(r[1])}</b></div>`).join('');
    return `<span class="tip-src" hidden><div class="tt">${esc(title)}</div>${body}${note ? `<div class="tn">${esc(note)}</div>` : ''}</span>`;
  }

  /** 蓝V曝光占比的参考水平：X 未公布官方数据，第三方指南与创作者普遍按约 10% 估算 */
  const AVG_V_SHARE = 0.1;

  function renderSince(m, compact) {
    const s = m.sincePayout;
    if (!s) return '';
    const share = s.share != null ? Math.round(s.share * 100) : null;
    const avgPct = Math.round(AVG_V_SHARE * 100);
    const t = tip(L(`本期曝光 · 计入 ${fmtDay(s.payDate)} 发放`, `This period · paid ${fmtDay(s.payDate)}`), [
      [L('总曝光', 'Total views'), fmtCount(s.total), true],
      s.extra && [L('其中最近未分认证', 'Recent, not yet split'), `${fmtCount(s.extra)}（${fmtRange(E.addDays(s.dataTo, 1), s.recentTo)}）`],
      [L('蓝V曝光', 'Verified views'), fmtCount(s.verified), true],
      [L('本期计曝光区间', 'Counting window'), L(`${fmtRange(s.from, s.cutoff)}（周二截止）`, `${fmtRange(s.from, s.cutoff)} (ends Tue)`)],
      [L('已统计到', 'Data through'), fmtDay(s.dataTo)],
      share != null && [L('同期蓝V占比', 'Verified share'), share + '%'],
      share != null && [L('与行业均值相比', 'vs industry avg'), `${(s.share / AVG_V_SHARE).toFixed(1)}×`],
      [L('日均蓝V曝光', 'Verified views / day'), fmtCount(s.days ? s.verified / s.days : 0)],
      [L('行业均值', 'Industry avg'), L(`约 ${avgPct}%`, `~${avgPct}%`)],
    ], L('蓝V曝光即认证用户带来的曝光，与收益直接相关。行业均值为第三方与创作者的常见估计，X 未公布官方数据。每期在发放日前的周二截止，之后的曝光计入下一期；X 通常晚 1–2 天更新',
      'Verified views come from Premium users and drive earnings. The industry average is a common third-party estimate; X publishes no official figure. Each period closes on the Tuesday before payout; later views count toward the next one. X data usually lags 1–2 days.'));
    // 进度条按"占比"放大显示，让自己的占比和参考刻度都看得清：满格 = max(30%, 占比 × 1.25 向上取整到 10%)
    const ratio = s.share != null ? s.share : 0;
    const scale = Math.max(0.3, Math.ceil((ratio * 1.25) * 10) / 10);
    const pctW = Math.min(100, Math.max(0, (ratio / scale) * 100));
    const avgX = Math.round((AVG_V_SHARE / scale) * 1000) / 10;
    const inside = pctW >= (compact ? 32 : 22);
    const pctTxt = share != null ? `${share}%` : '';
    return `<div class="since" data-tip="1">${t}
      <div class="since-h"><span class="k">${L('本期曝光', 'This period')}</span><span class="since-p">${L(`计入 ${fmtDay(s.payDate)} 发放`, `Paid ${fmtDay(s.payDate)}`)}</span></div>
      <div class="since-n">
        <div><div class="lbl">${L('总曝光', 'Total views')}</div><div class="num">${fmtCount(s.total)}</div></div>
        <div><div class="lbl">${ICONS.verified}${L('蓝V曝光', 'Verified')}</div><div class="num blue">${fmtCount(s.verified)}</div></div>
      </div>
      <div class="ratio-row">
        <span class="ratio-d">${fmtDay(s.from)}</span>
        <div class="ratio-wrap"><div class="ratio"><i style="width:${pctW}%">${inside && pctTxt ? `<span>${pctTxt}</span>` : ''}</i>${!inside && pctTxt ? `<span class="ratio-out">${pctTxt}</span>` : ''}</div>
          <span class="ratio-avg${pctW >= avgX ? ' passed' : ''}" style="left:${avgX}%"><em>${L(`行业均值 ${avgPct}%`, `Industry avg ${avgPct}%`)}</em></span></div>
        <span class="ratio-d">${fmtDay(s.dataTo)}</span>
      </div>
    </div>`;
  }

  function money0(n) {
    return fmtMoney(n, 0);
  }

  /** 单次曝光金额格式化，如 $0.0033 / $0.015 / $0.25 / <$0.0001 */
  function fmtUnitMoney(v) {
    if (v == null || !Number.isFinite(v) || v <= 0) return '—';
    if (v < 0.00005) return '<$0.0001';
    if (v < 0.01) return '$' + v.toFixed(4);
    if (v < 0.1) return '$' + v.toFixed(3);
    return fmtMoney(v, 2);
  }

  function renderPastTip(p, ps) {
    const win = ps ? fmtRange(ps.from, E.addDays(ps.to, -1)) : null;
    if (ps && ps.hasRate) {
      const per1M = ps.per1MTotal != null ? fmtMoney(ps.per1MTotal, ps.per1MTotal >= 100 ? 0 : 2) : null;
      const perDollarInlineZh = ps.viewsPerDollarV >= 1 ? `，约 ${fmtCount(Math.round(ps.viewsPerDollarV))} 次 ≈ $1` : '';
      const perDollarZh = ps.viewsPerDollarV >= 1 ? `（约 ${fmtCount(Math.round(ps.viewsPerDollarV))} 次 ≈ $1）` : '';
      const perDollarEn = ps.viewsPerDollarV >= 1 ? ` (~${fmtCount(Math.round(ps.viewsPerDollarV))} views ≈ $1)` : '';
      const unitStr = fmtUnitMoney(ps.perViewV);
      const rpmVal = ps.partial ? L(`约 ${fmtMoney(ps.rpmV)}`, `~${fmtMoney(ps.rpmV)}`) : fmtMoney(ps.rpmV);
      const per1MVal = per1M ? (ps.partial ? L(`约 ${per1M}`, `~${per1M}`) : per1M) : null;
      const note = ps.partial
        ? L(
          `目前仅同步到其中 ${ps.covered} 天曝光，单价按日均推算整期（折合每次蓝V曝光约 ${unitStr}${perDollarInlineZh}）。在「分析」页选 3 个月可补齐完整数据。`,
          `Only ${ps.covered} of ${ps.days} days synced; rate is estimated from the daily average (~${unitStr} per verified view${perDollarEn}). Open Analytics with a 3M range once to fill all days.`
        )
        : L(
          `折合每次蓝V曝光约 ${unitStr}${perDollarZh}；X 未公开实际单价，此为参考值`,
          `~${unitStr} per verified view${perDollarEn}. Implied rate from this period's views; X publishes no official rate.`
        );
      return tip(L(`${fmtDay(p.date)} 已发放`, `Paid ${fmtDay(p.date)}`), [
        [L('金额', 'Amount'), fmtMoney(p.amount), true],
        [L('对应曝光期', 'Views window'), win],
        [L('蓝V曝光', 'Verified views'), fmtCount(ps.rawImpV)],
        per1M && [L('总曝光', 'Total views'), fmtCount(ps.rawImp)],
        [L('每千次蓝V曝光', 'Per 1K verified'), rpmVal, true],
        per1MVal && [L('每百万总曝光', 'Per 1M total views'), per1MVal],
      ], note);
    }
    return tip(L(`${fmtDay(p.date)} 已发放`, `Paid ${fmtDay(p.date)}`), [
      [L('金额', 'Amount'), fmtMoney(p.amount), true],
      win && [L('对应曝光期', 'Views window'), win],
    ], L(
      '暂无该期完整曝光数据；在「分析」页选 3 个月同步后即可反推每曝光单价',
      'Not enough view data for this period yet; open Analytics with a 3-month range to calculate per-view rates.'
    ));
  }


  /** 「?」悬停浮层的预估计算明细：公式 + 三步算式 */
  function renderCalc(e) {
    const ne = e.nextEst;
    const c = e.calib || {};
    const span = (from, to) => fmtRange(from, E.addDays(to, -1));
    const head = `<div class="tt">${L('下次收益是怎么估出来的', 'How the next payout is estimated')}</div>`;
    if (!ne || !ne.est) {
      return `${head}<div class="tn">${L('还缺少数据，暂时估不出来。打开一次「分析」页（时间范围选 3 个月）和「收益」页后即可计算。', 'Not enough data yet. Open Analytics once (set the range to 3 months) and the Rewards page to enable the estimate.')}</div>`;
    }
    if (ne.fromHistory || !c.rpm) {
      return `${head}
        <div class="calc-f">${L('预估 ≈ 最近几次发放金额的中间值', 'Estimate ≈ median of recent payouts')}</div>
        <div class="tn">${L(`还没有往期对应的蓝V曝光数据，只能先按最近几次发放金额粗估：<b>${money0(ne.est.mid)}</b>（${money0(ne.est.lo)} ～ ${money0(ne.est.hi)}）。打开「分析」页、时间范围选 3 个月同步后，会改为按曝光单价精确计算。`,
          `No verified-view history for past periods yet, so this is a rough estimate from recent payouts: <b>${money0(ne.est.mid)}</b> (${money0(ne.est.lo)}–${money0(ne.est.hi)}). Open Analytics with a 3-month range to switch to the per-view rate.`)}</div>`;
    }
    const rows = c.samples.map((x) => `<div class="calc-r"><span>${L(`${fmtDay(x.date)} 发放`, `Paid ${fmtDay(x.date)}`)} <i>${L(`${span(x.from, x.to)} 蓝V曝光`, `Verified ${span(x.from, x.to)}`)}${x.covered < x.days ? L(`（按已同步 ${x.covered} 天推算）`, ` (estimated from ${x.covered} synced days)`) : ''}</i></span><b>${fmtMoney(x.amount)} ÷ ${fmtCount(x.impV)}</b></div>`).join('');
    const n = c.samples.length;
    const step2 = ne.projected
      ? `<div class="calc-r"><span>${L(`本期已统计 ${ne.covered} 天`, `${ne.covered} days so far`)}</span><b>${fmtCount(ne.impV)}</b></div>
         <div class="calc-r"><span>${L(`日均 ${fmtCount(ne.perDay)} × ${ne.days} 天，预计整期`, `${fmtCount(ne.perDay)}/day × ${ne.days} days, full period`)}</span><b>≈ ${fmtCount(ne.projectedImpV)}</b></div>`
      : `<div class="calc-r"><span>${L(`${ne.days} 天合计`, `${ne.days}-day total`)}</span><b>${fmtCount(ne.impV)}</b></div>`;
    const usedImpV = ne.projected ? ne.projectedImpV : ne.impV;
    return `${head}
      <div class="calc-f">${L('预估收益 = 本期蓝V曝光 × 每千次单价 ÷ 1000', 'Estimate = verified views × rate per 1K ÷ 1000')}</div>
      <div class="calc-s"><div class="calc-t"><em>1</em>${L(`算单价：最近 ${n} 期发放 ÷ 对应蓝V曝光`, `Rate: last ${n} payout${n > 1 ? 's' : ''} ÷ their verified views`)}</div>${rows}
        <div class="calc-r sum"><span>${n > 1 ? L('合计 ', 'Total ') : ''}${fmtMoney(c.totalAmount)} ÷ ${fmtCount(c.totalImpV)} × 1000</span><b>${L(`每千次 ${fmtMoney(c.rpm.mid)}`, `${fmtMoney(c.rpm.mid)} / 1K`)}</b></div></div>
      <div class="calc-s"><div class="calc-t"><em>2</em>${L(`本期蓝V曝光（${span(ne.from, ne.to)}，周二截止）`, `This period's verified views (${span(ne.from, ne.to)}, ends Tue)`)}</div>${step2}</div>
      <div class="calc-s"><div class="calc-t"><em>3</em>${L('相乘得出预估', 'Multiply')}</div>
        <div class="calc-r sum"><span>${fmtCount(usedImpV)} × ${fmtMoney(c.rpm.mid)} ÷ 1000</span><b>≈ ${money0(ne.est.mid)}</b></div>
        ${ne.projected && ne.soFar != null ? `<div class="calc-r"><span>${L('其中目前已赚', 'Earned so far')}</span><b>≈ ${money0(ne.soFar)}</b></div>` : ''}
        ${n > 1 ? `<div class="calc-r"><span>${L('按各期单价最低/最高算的区间', 'Range (lowest/highest rate)')}</span><b>${L(`${money0(ne.est.lo)} ～ ${money0(ne.est.hi)}`, `${money0(ne.est.lo)}–${money0(ne.est.hi)}`)}</b></div>` : ''}
      </div>
      <div class="tn">${L('每期只算发放日前那个周二截止的 14 天蓝V曝光；X 的数据通常晚 1–2 天更新。估算仅供参考，以 X 实际发放为准。', 'Each payout counts the 14 days of verified views ending the Tuesday before it. X data usually lags 1–2 days. Estimates only; X\'s actual payout prevails.')}</div>`;
  }

  function renderEarnings(m, ui) {
    const e = m.earnings;
    const out = [];
    const hasMoney = e.total != null || (m.payouts && m.payouts.length) || e.next;
    if (!hasMoney) {
      out.push(`<div class="enrolled-bar"><span class="tag ok">${L('已开通内容创作收益', 'Creator Rewards enrolled')}</span><a class="mini-link" href="${LINKS.rewards}">${L('去收益页同步金额', 'Sync from Rewards')}</a></div>`);
      out.push(renderTrend(m, L('近 7 天认证曝光', 'Verified views · 7d')));
      return out.join('');
    }
    // 柱状图：最新（下次预估）在最左 → 累计中（如有）→ 已发放按时间由近到远向右排列
    const past = (m.payouts || []).slice().sort((a, b) => (a.date < b.date ? 1 : -1));
    const ne = e.nextEst;
    const showEarned = !!(ne && ne.projected && !ne.fromHistory && ne.soFar != null && ne.soFar > 0 && ne.est && ne.est.mid > 0);
    let nextCol = null;
    if (e.next) {
      if (ne && ne.est) {
        const modeNote = ne.fromHistory
          ? L('按近期发放记录粗估；在分析页选「3 个月」可按曝光单价校准', 'Rough estimate from recent payouts; set Analytics to 3 months for a per-view rate')
          : ne.projected
            ? L('按本期目前日均曝光推算整期，估算仅供参考。', 'Projected from this period\'s daily average so far. Estimate only.')
            : L('按历史单价与本期蓝V曝光估算，仅供参考。', 'Based on past rate and this period\'s verified views. Estimate only.');
        nextCol = {
          kind: 'next', amt: ne.est.mid, lo: ne.est.lo, hi: ne.est.hi, label: money0(ne.est.mid), date: fmtDay(e.next),
          soFar: showEarned ? ne.soFar : null,
          soFarLabel: showEarned ? money0(ne.soFar) : '',
          soFarRatio: showEarned ? Math.min(1, Math.max(0, ne.soFar / ne.est.mid)) : 0,
          tip: tip(L(`${fmtDay(e.next)} 下次发放 · 预估`, `Next payout ${fmtDay(e.next)} · estimate`), [
            [showEarned ? L('整期预估', 'Full est.') : L('预估', 'Estimate'), '~' + fmtMoney(ne.est.mid, 0), true],
            showEarned && [L('目前已赚', 'Earned so far'), '~' + fmtMoney(ne.soFar, 0), true],
            [L('区间', 'Range'), L(`${money0(ne.est.lo)} ～ ${money0(ne.est.hi)}`, `${money0(ne.est.lo)} – ${money0(ne.est.hi)}`)],
            !ne.fromHistory && [L('对应曝光期', 'Views window'), fmtRange(ne.from, E.addDays(ne.to, -1))],
            !ne.fromHistory && [L('本期蓝V曝光', 'Verified views'), fmtCount(ne.impV)],
            !ne.fromHistory && ne.projected && [L('预计整期曝光', 'Projected full period'), fmtCount(ne.projectedImpV)],
          ], modeNote),
        };
      } else {
        nextCol = { kind: 'next pending', amt: 0, label: L('待估', 'TBD'), date: fmtDay(e.next) };
      }
    }
    const a = e.accrual;
    const accrualCol = a && a.est
      ? {
          kind: 'accrual', amt: a.est.mid, label: money0(a.est.mid), date: fmtDay(a.payDate),
          tip: tip(L(`${fmtDay(a.payDate)} 发放 · 累计中`, `Payout ${fmtDay(a.payDate)} · accruing`), [[L('目前累计', 'So far'), '~' + fmtMoney(a.est.mid, 0), true], [L('累计起点', 'Started'), fmtDay(a.from)], [L('已累计认证曝光', 'Verified so far'), fmtCount(a.impV)], m.dataTo && [L('数据截至', 'Data through'), fmtDay(m.dataTo)]], L('这一期还在增长，数字会继续变化', 'Still growing; numbers will change')),
        }
      : null;
    const pastCols = past.map((p) => ({
      kind: 'past',
      amt: p.amount,
      label: money0(p.amount),
      date: fmtDay(p.date),
      tip: renderPastTip(p, e.payoutStats && e.payoutStats[p.date]),
    }));
    const rightCols = [accrualCol, ...pastCols].filter(Boolean);
    const cols = [nextCol, ...rightCols].filter(Boolean);
    const useSplit = !!(nextCol && rightCols.length >= 4);
    const showScrollHint = (useSplit && rightCols.length > 5) || (!nextCol && rightCols.length > 6);
    const pillText = past.length ? L(`共 ${past.length} 期 · 右侧可滑 →`, `${past.length} payouts · scroll →`) : '';
    out.push(`<div class="big-row${showScrollHint && pillText ? ' has-pill' : ''}"><div class="big">${fmtMoney(e.total)}<span class="cap">${L('累计收益', 'total earned')}</span></div>${showScrollHint && pillText ? `<span class="hist-pill">${pillText}</span>` : ''}</div>`);

    const max = Math.max(1, ...cols.map((c) => c.amt || 0));
    const pct = (v) => Math.max(2, Math.round((v / max) * 100));
    if (cols.length) {
      const renderInnerBar = (c, barPct) => {
        if (!(c.soFarRatio > 0)) return '';
        const soFarPct = Math.max(4, Math.min(100, Math.round(c.soFarRatio * 100)));
        const fillPx = (barPct / 100) * 78 * (soFarPct / 100);
        const compact = String(c.soFarLabel || '').length >= 6 ? ' compact' : '';
        if (fillPx >= 32) {
          return `<span class="so-far${compact}" style="height:${soFarPct}%"><span class="sf-k">${L('已赚', 'Earned')}</span><span class="sf-v">${c.soFarLabel}</span></span>`;
        }
        if (fillPx >= 18) {
          return `<span class="so-far${compact}" style="height:${soFarPct}%"><span class="sf-v">${c.soFarLabel}</span></span>`;
        }
        return `<span class="so-far" style="height:${soFarPct}%"></span>`;
      };
      const renderCol = (c, extraCls) => {
        const barPct = c.amt ? pct(c.amt) : 42;
        return `
        <div class="col ${c.kind}${extraCls || ''}"${c.tip ? ' data-tip="1"' : ''}>${c.tip || ''}
          <span class="amt">${c.label}</span>
          <div class="track"><i style="height:${barPct}%">${renderInnerBar(c, barPct)}</i></div>
          <span class="d">${c.date}</span>
        </div>`;
      };
      const legendItems = showEarned
        ? `<span><i class="lg past"></i>${L('已发放', 'Paid')}</span><span><i class="lg earned"></i>${L('已赚', 'Earned')} <b class="lg-val">${money0(ne.soFar)}</b></span><span><i class="lg next"></i>${L('整期预估', 'Full est.')}<button type="button" class="q-btn" data-tip="wide" aria-label="${L('预估怎么算的', 'How it\'s estimated')}">?<span class="tip-src" hidden>${renderCalc(e)}</span></button></span>`
        : `<span><i class="lg past"></i>${L('已发放', 'Paid')}</span><span><i class="lg next"></i>${L('下次预估', 'Next (est.)')}<button type="button" class="q-btn" data-tip="wide" aria-label="${L('预估怎么算的', 'How it\'s estimated')}">?<span class="tip-src" hidden>${renderCalc(e)}</span></button></span>`;
      let chartHtml;
      if (useSplit) {
        chartHtml = `<div class="chart-split"><div class="chart-pin">${renderCol(nextCol)}</div><div class="chart-scroll-wrap"><div class="chart-scroll">${rightCols.map((c) => renderCol(c, ' slot-a')).join('')}</div>${showScrollHint ? '<div class="scroll-fade" aria-hidden="true"></div>' : ''}</div></div>`;
      } else if (!nextCol && rightCols.length > 6) {
        chartHtml = `<div class="chart-split"><div class="chart-scroll-wrap"><div class="chart-scroll">${rightCols.map((c) => renderCol(c, ' slot-a')).join('')}</div><div class="scroll-fade" aria-hidden="true"></div></div></div>`;
      } else {
        chartHtml = `<div class="chart">${cols.map((c) => renderCol(c)).join('')}</div>`;
      }
      out.push(`${chartHtml}<div class="legend">${legendItems}${a && a.est ? `<span><i class="lg accrual"></i>${L('累计中', 'Accruing')}</span>` : ''}</div>`);
    }

    // 发放周期进度
    if (e.next && m.daysToNext != null && m.daysToNext >= 0) {
      const elapsed = Math.min(14, Math.max(0, 14 - m.daysToNext));
      const rpm = e.calib && e.calib.rpm;
      const nS = e.calib.samples ? e.calib.samples.length : 0;
      const info = tip(L('估算依据', 'Estimate basis'), [
        ne && !ne.fromHistory && [L('下次发放对应', 'Next payout covers'), fmtRange(ne.from, E.addDays(ne.to, -1))],
        ne && !ne.fromHistory && [L('本期蓝V曝光', 'Verified views'), fmtCount(ne.impV), true],
        rpm && [L('每千次认证曝光', 'Per 1K verified'), fmtMoney(rpm.mid), true],
        rpm && [L('单价区间', 'Rate range'), L(`${fmtMoney(rpm.lo)} ～ ${fmtMoney(rpm.hi)}`, `${fmtMoney(rpm.lo)} – ${fmtMoney(rpm.hi)}`)],
        rpm && [L('校准依据', 'Based on'), e.calib.mode === 'partial' ? L(`按最近 ${nS} 期部分数据粗估`, `partial data, last ${nS} periods`) : L(`最近 ${nS} 次发放`, `last ${nS} payouts`)],
        ne && ne.fromHistory && [L('校准依据', 'Based on'), L('按近期发放记录粗估', 'recent payouts (rough)')],
        a && a.impV > 0 && [L(`下下期累计（${fmtDay(a.from)} 起）`, `Following period (from ${fmtDay(a.from)})`), fmtCount(a.impV)],
        m.dataTo && [L('数据截至', 'Data through'), fmtDay(m.dataTo)],
      ], L('估算仅供参考，以 X 实际发放为准', 'Estimates only; X\'s actual payout prevails'));
      out.push(`<div class="cycle"><div class="row tight"><span class="k">${L('距下次发放内容奖励', 'Next rewards payout in')}</span><span class="v">${L(`${m.daysToNext} 天`, `${m.daysToNext}d`)} <span class="info" data-tip="1" tabindex="0">ⓘ${info}</span></span></div>
        <div class="bar seg14">${Array.from({ length: 14 }, (_, i) => `<i class="${i < elapsed ? 'on' : ''}"></i>`).join('')}</div></div>`);
    }
    out.push(renderSince(m, false));
    out.push(renderTrend(m, L('近 7 天认证曝光', 'Verified views · 7d')));
    return out.join('');
  }

  /**
   * X Creator OS：榜单的数字截至几点。X 每次只返回一部分帖子，这次没返回的停在更早，在标题下写明条数，并在那一行标出时间。
   * 相差 10 分钟以内的算同一次（内容页往下翻会分几次取）。
   */
  function topStale(m, p) {
    return PP.isStale(p, m.updated && m.updated.content);
  }
  function renderTopAsOf(m) {
    const at = Number(m.updated && m.updated.content) || 0;
    if (!at || !xcosUiOn()) return '';
    const old = m.top.filter((p) => topStale(m, p)).length;
    const when = fmtTimeHM(at, m.now, m.tz);
    return `<div class="top-asof">${esc(L(`数据截至 ${when}${old ? `，其中 ${old} 条更早` : ''}`, `Data as of ${when}${old ? `; ${old} older` : ''}`))}</div>${renderTopGap(m)}`;
  }

  /** X「内容」页常缺最近一天的推文：写明怎么补，以及补上的数字是什么 */
  function renderTopGap(m) {
    const page = m.top.filter((p) => p.page).length;
    const mine = `<a href="https://x.com/${encodeURIComponent(m.handle)}${m.topKind === 'reply' ? '/with_replies' : ''}">${L('自己的主页', 'your profile')}</a>`;
    const how = L(`最近一天的可能不全，打开一次${mine}可补上`, `The last day may be incomplete; open ${mine} once to fill it in`);
    const note = page
      ? L(`；${page} 条是公开浏览量，没有互动率`, `; ${page} show public views, without an engagement rate`)
      : m.topUnrated ? L(`；${m.topUnrated} 条只有公开浏览量，不参加这个排序`, `; ${m.topUnrated} with public views only are left out here`) : '';
    return `<div class="top-asof top-gap">${how}${note}</div>`;
  }

  function renderTop(m, ui) {
    const s = m.settings;
    const xcos = xcosUiOn();
    const kind = m.topKind;
    const TAB_ICONS = {
      // 短帖：对话气泡
      post: '<svg class="tab-ic" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z"/><path d="M5 6.2h6M5 8.2h3.5"/></svg>',
      // 文章：带折角的文档
      article: '<svg class="tab-ic" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 1.8h5.5l3 3v9.4H4z"/><path d="M9.5 1.8v3h3M6 8h4.5M6 10.5h4.5"/></svg>',
      // 回复：向左的回复箭头
      reply: '<svg class="tab-ic" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 3.5l-4 4 4 4"/><path d="M2.5 7.5h6a5 5 0 0 1 5 5"/></svg>',
    };
    const tab = (k, label) => `<button class="seg${kind === k ? ' on' : ''}" data-act="tab" data-v="${k}">${TAB_ICONS[k] || ''}${label}</button>`;
    const rng = (k) => `<button class="seg${s.range === k ? ' on' : ''}" data-act="range" data-v="${k}">${L(`近 ${k} 天`, `${k} days`)}</button>`;
    const srt = (k, label) => `<button class="seg${s.sortBy === k ? ' on' : ''}" data-act="sort" data-v="${k}">${label}</button>`;
    // X Creator OS 续写与回看：每行的「续写」与列表下方的「续篇」入口（功能关闭或配置未读到时不显示，原样输出）
    const GV = root.XP && root.XP.growthView;
    const seqOn = Boolean(GV && typeof GV.enabled === 'function' && GV.enabled());
    const seqH = { L, esc, lang: LANG };
    const seqFoot = seqOn ? GV.topHomeLink(seqH) : '';
    const head = `<div class="tophead"><span class="title">${L('近期我的爆款', 'My top posts')}</span><span class="segs">${tab('post', L('短帖', 'Posts'))}${tab('article', L('文章', 'Articles'))}${xcos ? tab('reply', L('回复', 'Replies')) : ''}</span></div>
      <div class="tophead small"><span class="segs">${rng(7)}${rng(30)}</span><span class="segs">${srt('impressions', L('曝光', 'Views'))}${srt('engagementRate', L('互动率', 'Eng. rate'))}</span></div>${m.hasPosts ? renderTopAsOf(m) : ''}`;
    if (!m.hasPosts) {
      return `${head}<a class="ob-step compact" data-onboard-target="stepContent" href="${LINKS.content}">
        ${ONBOARD_SVGS.content}
        <div class="ob-info">
          <div class="ob-sh"><b>${L('同步近期爆款', 'Sync top posts')}</b></div>
          <div class="ob-sd">${L('打开数据分析 › 内容一次，查看你的爆款榜', 'Open Analytics › Content once to see your top posts')}</div>
        </div>
        <span class="ob-cta">${L('去打开 →', 'Open →')}</span>
      </a>`;
    }
    if (!m.top.length) {
      return `${head}<div class="empty">${L(`最近 ${s.range} 天没有${kind === 'article' ? '文章' : kind === 'reply' ? '回复' : '短帖'}数据。可在 <a href="${LINKS.content}">内容页</a> 调整时间范围后再看。`, `No ${kind === 'article' ? 'articles' : kind === 'reply' ? 'replies' : 'posts'} in the last ${s.range} days. Try a wider range on the <a href="${LINKS.content}">Content page</a>.`)}</div>${seqFoot}`;
    }
    const topImp = Math.max(1, ...m.top.map((p) => p.impressions));
    const rowHtml = (p, i) => `
      <a class="post${i < 3 ? ` r${i + 1}` : ''}" href="${esc(p.url)}" target="_blank" rel="noopener">
        <span class="n">${i + 1}</span>
        <span class="body"><span class="txt">${esc(p.text || (p.kind === 'article' ? L('（文章）', '(Article)') : L('（无文字）', '(no text)')))}</span>
        <span class="meta"><span class="pbar"><i style="width:${Math.max(3, Math.round((p.impressions / topImp) * 100))}%"></i></span><b>${fmtCount(p.impressions)}</b>
        <span class="mm">${xcos && topStale(m, p) ? `${L('截至', 'as of')} ${esc(fmtTimeHM(p.seenAt, m.now, m.tz))} · ` : ''}${p.page ? `${L('公开浏览量', 'Public views')} · ` : ''}${L('互动', 'Eng.')} ${p.page ? '—' : `${(p.rate * 100).toFixed(1)}%`}${p.bookmarks ? ` · ${L('藏', 'Saves')} ${fmtCount(p.bookmarks)}` : ''}${p.media === 'video' ? ' · ▶' : p.media === 'image' ? ` · ${L('图', 'Img')}` : ''}</span></span></span>
      </a>`;
    // 「续写」按钮与链接并列（按钮不能放进链接里）
    const items = m.top.map((p, i) => (seqOn
      ? `<div class="post-row has-seq">${rowHtml(p, i)}${GV.topPostButton(p.id, seqH)}</div>`
      : rowHtml(p, i))).join('');
    const isBusy = Boolean(ui && ui.formulaBusyKey && ui.formulaBusyKey === m.topFormulaKey);
    const hasErr = Boolean(ui && ui.formulaError && ui.formulaErrorKey === m.topFormulaKey);
    const ai = m.aiFormula;
    const providerLabel = (p) => (p === 'xcos' ? 'X Creator OS' : (p === 'xguru-pro' ? L('Pro 云端', 'Pro Cloud') : (p === 'openai-compatible' ? L('自定义 API', 'Custom API') : 'Grok')));
    // X Creator OS 引擎：点刷新先在卡片里写明引擎与发送范围，点「开始解读」才发送
    const fEng = xcosEngineFor(s);
    const fXcos = Boolean(fEng && fEng.id === 'xcos');
    const confirming = fXcos && !isBusy && Boolean(ui && ui.formulaConfirmKey && ui.formulaConfirmKey === m.topFormulaKey);
    const lastTip = ai && ai.updatedAt ? `${providerLabel(ai.provider)} · ${fmtAgo(ai.updatedAt, m.now)}更新` : '';
    const refreshTip = fXcos
      ? L(`用 X Creator OS 提炼爆款公式（先显示发送范围${lastTip ? `；上次：${lastTip}` : ''}）`, 'Analyze with X Creator OS (shows what is sent first)')
      : (ai && ai.updatedAt
        ? L(`用 AI 重新提炼（${lastTip}）`, `Re-analyze with AI (${providerLabel(ai.provider)} · ${fmtAgo(ai.updatedAt, m.now)})`)
        : L('用 AI 提炼爆款公式', 'Analyze viral formula with AI'));
    const showInsight = m.top.length >= 3 && (ai || m.insights.length || isBusy || confirming);
    let insBodyHtml = '';
    if (ai && ai.bullets && ai.bullets.length) {
      const topicsHtml = (ai.topics && ai.topics.length)
        ? `<div class="ins-topics">
            <div class="ins-topics-h">
              <span class="ins-topics-lbl">${ICONS.sparkle}<span>${L('近期建议选题', 'Next topic ideas')}</span></span>
              <span class="ins-topics-tip">${L('一键填入去写稿', '1-click to draft')}</span>
            </div>
            <div class="ins-topic-list">
              ${ai.topics.map((tp, idx) => `<button type="button" class="ins-topic-btn" data-act="formula-topic-draft" data-idx="${idx}"><span class="ins-topic-txt">${esc(tp)}</span><span class="ins-topic-go">${L('去写稿', 'Draft')}</span></button>`).join('')}
            </div>
          </div>`
        : '';
      insBodyHtml = `<ul class="ins-list">${ai.bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>`
        + topicsHtml
        + (m.insights.length ? `<div class="ins-facts">${m.insights.map(esc).join(' · ')}</div>` : '');
    } else if (m.insights.length) {
      insBodyHtml = m.insights.map(esc).join(' · ');
    }
    const loadingStrip = isBusy
      ? `<div class="ins-loading"><span class="cp-spin" aria-hidden="true"></span><span>${L('博士小精灵正在提炼爆款公式…', 'Scholar Spirit is distilling your formula…')}</span></div>`
      : '';
    const errStrip = hasErr
      ? `<div class="ins-err">${esc(ui.formulaError)}${fXcos ? ` <button type="button" class="chip-xs" data-act="xcos-open-options">${L('打开扩展设置', 'Open settings')}</button>` : ''}</div>`
      : '';
    const confirmStrip = confirming
      ? `<div class="ins-confirm">${renderCopilotXcosEngineNote(m, 'topFormula', { count: m.top.length, page: m.top.filter((p) => p.page).length, rangeDays: s.range, article: kind === 'article', reply: kind === 'reply' }, { full: true })}
          <div class="ins-confirm-acts">
            <button type="button" class="chip-xs" data-act="formula-cancel">${L('取消', 'Cancel')}</button>
            <button type="button" class="chip-xs pri" data-act="formula-start">${L('开始解读', 'Start')}</button>
          </div>
        </div>`
      : '';
    const ins = showInsight
      ? `<div class="insight${isBusy ? ' is-loading' : ''}">
          <div class="ins-h">
            <span class="ins-h-left">
              ${SCHOLAR_MASCOT_SVG}
              <span class="ins-title">${L('爆款公式解读', 'What your top posts share')}</span>
              ${ai ? `<span class="ins-ai-tag">${esc(providerLabel(ai.provider))}</span>` : ''}
            </span>
            <button type="button" class="ins-refresh${isBusy ? ' spinning' : ''}" data-act="refresh-formula" title="${esc(refreshTip)}" aria-label="${esc(refreshTip)}"${isBusy ? ' disabled' : ''}>${ICONS.sync}</button>
          </div>
          <div class="ins-b">${insBodyHtml}${confirmStrip}${loadingStrip}${errStrip}</div>
        </div>`
      : '';
    const rep = m.replyShare >= 0.15 ? `<div class="hint">${L(`最近 ${s.range} 天 ${fmtPct(m.replyShare)} 的曝光来自回复，回复不计入奖励。`, `${fmtPct(m.replyShare)} of views in the last ${s.range} days came from replies, which don't count toward rewards.`)}</div>` : '';
    return head + ins + items + seqFoot + rep;
  }

  const ICONS = {
    share: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3.5M7.5 8 12 3.5 16.5 8"/><path d="M5 12.5v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>',
    sync: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>',
    crown: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 18h18l-1.5-10-4.5 4-3-6-3 6-4.5-4L3 18Z"/><path d="M5 21h14"/></svg>',
    settings: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>',
    collapse: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>',
    back: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>',
    log: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M12 18v-5"/><path d="M9.5 15.5 12 18l2.5-2.5"/></svg>',
    tabMe: '<svg class="tab-ic" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 13.5h11"/><path d="M4.2 11V8.2M8 11V4.5M11.8 11V6.5"/></svg>',
    tabGeneral: '<svg class="tab-ic" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.5h11M2.5 11.5h11"/><circle cx="5.5" cy="4.5" r="1.6" fill="var(--bg)"/><circle cx="10.5" cy="11.5" r="1.6" fill="var(--bg)"/></svg>',
    tabRadar: '<svg class="tab-ic" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4"/></svg>',
    tabBench: '<svg class="tab-ic" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="5.6"/><circle cx="8" cy="8" r="2.9"/><circle cx="8" cy="8" r=".9" fill="currentColor" stroke="none"/></svg>',
    sparkle: '<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M8 1.2 9.6 6.4 14.8 8 9.6 9.6 8 14.8 6.4 9.6 1.2 8 6.4 6.4Z"/></svg>',
    plus: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>',
    trash: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.5h10M6 4.5V3h4v1.5M5 4.5l.5 8.5h5L11 4.5"/></svg>',
    xLogo: '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M18.24 2.25h3.31l-7.23 8.26 8.5 11.24h-6.66l-5.21-6.82-5.97 6.82H1.68l7.73-8.84L1.25 2.25h6.83l4.71 6.23zm-1.16 17.52h1.83L7.08 4.13H5.12z"/></svg>',
    bellOff: '<svg class="cp-bell-ic" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><g class="cp-bell-body"><path d="M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5"/><path d="M17 17H4a1 1 0 0 1-.8-1.6A5.4 5.4 0 0 0 6 11V8c0-.7.1-1.4.4-2"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></g><path class="cp-bell-slash" d="M3 3l18 18"/></svg>',
    replyGuard: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/><path d="M9 12l2 2 4-4"/></svg>',
    verified: '<svg viewBox="0 0 22 22" width="13" height="13" aria-hidden="true" style="flex:none"><path fill="#1d9bf0" d="M20.396 11c-.018-.646-.215-1.275-.57-1.816-.354-.54-.852-.972-1.438-1.246.223-.607.27-1.264.14-1.897-.131-.634-.437-1.218-.882-1.687-.47-.445-1.053-.75-1.687-.882-.633-.13-1.29-.083-1.897.14-.273-.587-.704-1.086-1.245-1.44S11.647 1.62 11 1.604c-.646.017-1.273.213-1.813.568s-.969.854-1.24 1.44c-.608-.223-1.267-.272-1.902-.14-.635.13-1.22.436-1.69.882-.445.47-.749 1.055-.878 1.688-.13.633-.08 1.29.144 1.896-.587.274-1.087.705-1.443 1.245-.356.54-.555 1.17-.574 1.817.02.647.218 1.276.574 1.817.356.54.856.972 1.443 1.245-.224.606-.274 1.263-.144 1.896.13.634.433 1.218.877 1.688.47.443 1.054.747 1.687.878.633.132 1.29.084 1.897-.136.274.586.705 1.084 1.246 1.439.54.354 1.17.551 1.816.569.647-.016 1.276-.213 1.817-.567s.972-.854 1.245-1.44c.604.239 1.266.296 1.903.164.636-.132 1.22-.447 1.68-.907.46-.46.776-1.044.908-1.681s.075-1.299-.165-1.903c.586-.274 1.084-.705 1.439-1.246.354-.54.551-1.17.569-1.816z"/><path fill="#fff" d="M9.662 14.85l-3.429-3.428 1.293-1.302 2.072 2.072 4.4-4.794 1.347 1.246z"/></svg>',
  };

  const MASCOT_CLOUD_SVG = `<svg class="cp-mascot-svg" viewBox="0 0 88 80" width="66" height="60" aria-hidden="true">
    <ellipse class="cp-m-aura" cx="48" cy="68" rx="22" ry="5.5" fill="#5bc0ff"/>
    <path class="cp-m-star" fill="#f5b301" d="M14 14 16.3 20.7 23 23 16.3 25.3 14 32 11.7 25.3 5 23 11.7 20.7Z"/>
    <g class="cp-m-sparks">
      <path class="cp-m-sp sp1" fill="#f5b301" d="M18 3 19.7 7.8 24.5 9.5 19.7 11.2 18 16 16.3 11.2 11.5 9.5 16.3 7.8Z"/>
      <path class="cp-m-sp sp2" fill="#c084fc" d="M78 6 79.7 10.6 84.3 12.3 79.7 14 78 18.6 76.3 14 71.7 12.3 76.3 10.6Z"/>
      <path class="cp-m-sp sp3" fill="#5bc0ff" d="M84 31 85.4 34.6 89 36 85.4 37.4 84 41 82.6 37.4 79 36 82.6 34.6Z"/>
      <path class="cp-m-sp sp4" fill="#f5b301" d="M8 38 9.2 41.3 12.5 42.5 9.2 43.7 8 47 6.8 43.7 3.5 42.5 6.8 41.3Z"/>
    </g>
    <g class="cp-m-wand">
      <line x1="74" y1="44" x2="86" y2="22" stroke="#f5b301" stroke-width="3" stroke-linecap="round"/>
      <path fill="#fde047" d="M87 13 88.9 18.6 94.5 20.5 88.9 22.4 87 28 85.1 22.4 79.5 20.5 85.1 18.6Z"/>
    </g>
    <g class="cp-m-body">
      <path fill="#1d9bf0" d="M48 11c5.2 0 9.7 3 11.7 7.4 4.8-.6 9.7 1.7 12.2 6.1 2.4 4.3 1.9 9.5-.9 13.3 3.7 3.2 4.8 8.6 2.3 13.1-2.5 4.6-7.7 6.8-12.7 5.7-2.4 4.4-7.1 7.2-12.6 7.2-5.4 0-10.1-2.8-12.5-7.1-5 1.1-10.2-1.2-12.7-5.8-2.4-4.5-1.4-9.8 2.3-13-2.9-3.8-3.3-9-1-13.3 2.5-4.4 7.4-6.7 12.2-6.1C38.3 14 42.8 11 48 11Z"/>
      <g class="cp-m-eyes">
        <rect fill="#ffffff" x="39" y="29" width="5.5" height="10" rx="2.75" transform="rotate(-8 41.7 34)"/>
        <rect fill="#ffffff" x="51" y="29" width="5.5" height="10" rx="2.75" transform="rotate(6 53.7 34)"/>
      </g>
      <path d="M43 44.5c2.2 2.2 6.8 2.2 9 0" fill="none" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round"/>
      <path class="cp-m-arm-l" d="M28 50c-3.5 3.8-4 8.2-1.5 11.2 2.2 2.6 6.2 2.4 8.5-.4" fill="none" stroke="#1d9bf0" stroke-width="7.5" stroke-linecap="round"/>
      <path class="cp-m-arm-r" d="M68 50c3.5 3.8 4 8.2 1.5 11.2-2.2 2.6-6.2 2.4-8.5-.4" fill="none" stroke="#1d9bf0" stroke-width="7.5" stroke-linecap="round"/>
    </g>
  </svg>`;

  const MASCOT_MINI_SVG = `<svg class="xguru-feed-mascot" viewBox="0 0 88 80" width="22" height="20" aria-hidden="true">
    <path fill="#f5b301" d="M14 14 16.3 20.7 23 23 16.3 25.3 14 32 11.7 25.3 5 23 11.7 20.7Z"/>
    <path fill="#1d9bf0" d="M48 11c5.2 0 9.7 3 11.7 7.4 4.8-.6 9.7 1.7 12.2 6.1 2.4 4.3 1.9 9.5-.9 13.3 3.7 3.2 4.8 8.6 2.3 13.1-2.5 4.6-7.7 6.8-12.7 5.7-2.4 4.4-7.1 7.2-12.6 7.2-5.4 0-10.1-2.8-12.5-7.1-5 1.1-10.2-1.2-12.7-5.8-2.4-4.5-1.4-9.8 2.3-13-2.9-3.8-3.3-9-1-13.3 2.5-4.4 7.4-6.7 12.2-6.1C38.3 14 42.8 11 48 11Z"/>
    <rect fill="#ffffff" x="39" y="29" width="5.5" height="10" rx="2.75" transform="rotate(-8 41.7 34)"/>
    <rect fill="#ffffff" x="51" y="29" width="5.5" height="10" rx="2.75" transform="rotate(6 53.7 34)"/>
    <path d="M43 44.5c2.2 2.2 6.8 2.2 9 0" fill="none" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round"/>
  </svg>`;

  const SCHOLAR_MASCOT_SVG = `<svg class="xguru-scholar-mascot" viewBox="0 0 88 80" width="24" height="22" aria-hidden="true">
    <path class="xguru-sm-star" fill="#f5b301" d="M12 18 14.1 23.4 19.5 25.5 14.1 27.6 12 33 9.9 27.6 4.5 25.5 9.9 23.4Z"/>
    <path fill="#1d9bf0" d="M48 21c5.2 0 9.7 2.8 11.7 7 4.8-.6 9.7 1.6 12.2 5.8 2.4 4.1 1.9 9.1-.9 12.8 3.7 3 4.8 8.2 2.3 12.5-2.5 4.4-7.7 6.5-12.7 5.4-2.4 4.2-7.1 6.9-12.6 6.9-5.4 0-10.1-2.7-12.5-6.8-5 1.1-10.2-1.1-12.7-5.5-2.4-4.3-1.4-9.4 2.3-12.5-2.9-3.6-3.3-8.6-1-12.7 2.5-4.2 7.4-6.4 12.2-5.8C38.3 23.8 42.8 21 48 21Z"/>
    <path fill="#0284c7" fill-opacity="0.38" d="M71.9 33.8c2.4 4.1 1.9 9.1-.9 12.8 3.7 3 4.8 8.2 2.3 12.5-2.5 4.4-7.7 6.5-12.7 5.4-2.4 4.2-7.1 6.9-12.6 6.9-5.4 0-10.1-2.7-12.5-6.8-4.5 1-9.1-.8-11.7-4.4 4.4 2.4 9.7 3.2 15.4 2.4 14.3-2 25.4-13.1 27.6-27.1 1.7-1 3.5-1.4 5.1-1.7Z"/>
    <g class="xguru-sm-cap">
      <path fill="#1e293b" stroke="#0f172a" stroke-width="1.6" stroke-linejoin="round" d="M32 23h32v5.5c-8 4-24 4-32 0Z"/>
      <polygon fill="#334155" stroke="#0f172a" stroke-width="1.8" stroke-linejoin="round" points="48,5 76,16.5 48,27 20,16.5"/>
      <path d="M48 15.5l22 4.5v13.5" fill="none" stroke="#f5b301" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      <circle fill="#fde047" cx="48" cy="15.5" r="2.6"/>
      <ellipse fill="#fde047" cx="70" cy="35.5" rx="2.6" ry="3.4"/>
    </g>
    <rect fill="#ffffff" x="35.5" y="38.5" width="5" height="8.6" rx="2.5"/>
    <rect fill="#ffffff" x="53.5" y="38.5" width="5" height="8.6" rx="2.5"/>
    <circle fill="#e0f2fe" fill-opacity="0.22" stroke="#0f172a" stroke-width="2.8" cx="38" cy="43" r="8.2"/>
    <circle fill="#e0f2fe" fill-opacity="0.22" stroke="#0f172a" stroke-width="2.8" cx="56" cy="43" r="8.2"/>
    <path d="M46.2 43h1.6" stroke="#0f172a" stroke-width="2.8" stroke-linecap="round"/>
    <path d="M42.5 55.5c2.4 2.3 7.1 2.3 9.5 0" fill="none" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round"/>
  </svg>`;

  const VELOCITY_MASCOT_SVGS = {
    sprout: `<svg class="xguru-vel-ic xguru-vm-sprout" viewBox="0 0 88 80" width="18" height="16" aria-hidden="true">
      <path class="xguru-vm-prop" d="M48 17V6" stroke="#16a34a" stroke-width="4.4" stroke-linecap="round"/>
      <path class="xguru-vm-prop" fill="#86efac" d="M48 10c-4-7.5-13.5-7.5-15.5-1 3 5.5 11.5 6.5 15.5 1Z"/>
      <path class="xguru-vm-prop" fill="#16a34a" d="M48 10c4-7.5 13.5-7.5 15.5-1-3 5.5-11.5 6.5-15.5 1Z"/>
      <path fill="#4ade80" d="M48 16c5.2 0 9.7 2.8 11.7 7 4.8-.6 9.7 1.6 12.2 5.8 2.4 4.1 1.9 9.1-.9 12.8 3.7 3 4.8 8.2 2.3 12.5-2.5 4.4-7.7 6.5-12.7 5.4-2.4 4.2-7.1 6.9-12.6 6.9-5.4 0-10.1-2.7-12.5-6.8-5 1.1-10.2-1.1-12.7-5.5-2.4-4.3-1.4-9.4 2.3-12.5-2.9-3.6-3.3-8.6-1-12.7 2.5-4.2 7.4-6.4 12.2-5.8C38.3 18.8 42.8 16 48 16Z"/>
      <path fill="#22c55e" fill-opacity="0.55" d="M71.9 28.8c2.4 4.1 1.9 9.1-.9 12.8 3.7 3 4.8 8.2 2.3 12.5-2.5 4.4-7.7 6.5-12.7 5.4-2.4 4.2-7.1 6.9-12.6 6.9-5.4 0-10.1-2.7-12.5-6.8-4.5 1-9.1-.8-11.7-4.4 4.4 2.4 9.7 3.2 15.4 2.4 14.3-2 25.4-13.1 27.6-27.1 1.7-1 3.5-1.4 5.1-1.7Z"/>
      <rect fill="#0f4c24" x="39" y="33" width="5.2" height="9" rx="2.6" transform="rotate(-6 41.6 37.5)"/>
      <rect fill="#0f4c24" x="51" y="33" width="5.2" height="9" rx="2.6" transform="rotate(6 53.6 37.5)"/>
      <path d="M43 47c2.2 2 6.8 2 9 0" fill="none" stroke="#0f4c24" stroke-width="2.8" stroke-linecap="round"/>
    </svg>`,
    surging: `<svg class="xguru-vel-ic xguru-vm-surging" viewBox="0 0 88 80" width="18" height="16" aria-hidden="true">
      <g class="xguru-vm-jet">
        <path fill="#ef4444" d="M27 51c-10 3.5-19 12-20 24 11-1 20-7.5 25-17.5Z"/>
        <path fill="#f97316" d="M26 53.5c-7.5 2.6-14 8.5-15 17 8-.9 14.5-5.5 18.5-12.5Z"/>
        <path fill="#fde047" d="M25.5 56c-4.8 1.8-9 5.5-9.5 11 5.2-.6 9.5-3.6 12-8Z"/>
      </g>
      <path fill="#dc2626" d="M23 42c-7 2-12 7-13 13 6-1 11-3.5 14-7.5Z"/>
      <path fill="#ef4444" d="M72 42c7 2 12 7 13 13-6-1-11-3.5-14-7.5Z"/>
      <path fill="#ef4444" d="M48 3c5 4 8.5 9 9.6 14.5-6.2-2.2-13-2.2-19.2 0C39.5 12 43 7 48 3Z"/>
      <path fill="#e2e8f0" d="M48 15c5.2 0 9.7 2.9 11.7 7.1 4.8-.6 9.7 1.6 12.2 5.9 2.4 4.2 1.9 9.2-.9 12.9 3.7 3.1 4.8 8.3 2.3 12.7-2.5 4.4-7.7 6.6-12.7 5.5-2.4 4.2-7.1 7-12.6 7-5.4 0-10.1-2.7-12.5-6.9-5 1.1-10.2-1.1-12.7-5.6-2.4-4.3-1.4-9.5 2.3-12.6-2.9-3.7-3.3-8.7-1-12.9 2.5-4.3 7.4-6.5 12.2-5.9C38.3 17.9 42.8 15 48 15Z"/>
      <path fill="#94a3b8" fill-opacity="0.55" d="M71.9 28c2.4 4.2 1.9 9.2-.9 12.9 3.7 3.1 4.8 8.3 2.3 12.7-2.5 4.4-7.7 6.6-12.7 5.5-2.4 4.2-7.1 7-12.6 7-5.4 0-10.1-2.7-12.5-6.9-4.5 1-9.2-.8-11.8-4.5 4.5 2.4 9.9 3.2 15.6 2.4 14.5-2 25.8-13.2 28-27.3 1.6-.9 3.2-1.4 4.6-1.8Z"/>
      <circle fill="#1d9bf0" stroke="#0f172a" stroke-width="2.2" cx="40" cy="36" r="5"/>
      <circle fill="#1d9bf0" stroke="#0f172a" stroke-width="2.2" cx="56" cy="36" r="5"/>
      <circle fill="#ffffff" cx="38.5" cy="34.4" r="1.6"/>
      <circle fill="#ffffff" cx="54.5" cy="34.4" r="1.6"/>
      <path d="M42.5 46.5c2.6 2.7 8.4 2.7 11 0" fill="none" stroke="#0f172a" stroke-width="2.8" stroke-linecap="round"/>
    </svg>`,
    viral: `<svg class="xguru-vel-ic xguru-vm-viral" viewBox="0 0 88 80" width="18" height="16" aria-hidden="true">
      <g class="xguru-vm-flame">
        <path fill="#dc2626" d="M48 0c7 7 10 12.5 7.2 19 3.8-2.8 6-6 6.8-9.8 6 5.2 8.6 12.2 5 19.6-7.5-4.2-24.5-4.2-31.5 0-3.5-6.8-.6-14.6 6.2-19.3 0 3.5 1.4 5.9 3.7 7.4C43.2 10.4 45 5.2 48 0Z"/>
        <path fill="#f97316" d="M48 6c4.2 4.6 6 8.2 4.4 12.6 2.3-1.7 3.7-3.8 4.2-6.2 3.8 3.4 5.2 7.8 3 12.6-4.8-2.6-15.4-2.6-19.8 0-2.2-4.4-.3-9.4 3.8-12.4 0 2.2.9 3.8 2.4 4.8C45 12.8 46.2 9.4 48 6Z"/>
        <path fill="#fde047" d="M48 12c2.2 2.6 3.2 4.8 2.2 7.4 2 1.8 2.6 4.4 1.4 7-2.6-1.4-8.2-1.4-10.6 0-1.2-2.4-.2-5.2 2-6.8 1.8-2.2 3.4-4.8 5-7.6Z"/>
      </g>
      <path class="xguru-vm-star" fill="#fde047" d="M13 18 15.2 23.8 21 26 15.2 28.2 13 34 10.8 28.2 5 26 10.8 23.8Z"/>
      <path class="xguru-vm-star2" fill="#fde047" d="M77 14 78.7 18.8 83.5 20.5 78.7 22.2 77 27 75.3 22.2 70.5 20.5 75.3 18.8Z"/>
      <path fill="#f97316" d="M48 16c5.2 0 9.7 2.9 11.7 7.1 4.8-.6 9.7 1.6 12.2 5.9 2.4 4.2 1.9 9.2-.9 12.9 3.7 3.1 4.8 8.3 2.3 12.7-2.5 4.4-7.7 6.6-12.7 5.5-2.4 4.2-7.1 7-12.6 7-5.4 0-10.1-2.7-12.5-6.9-5 1.1-10.2-1.1-12.7-5.6-2.4-4.3-1.4-9.5 2.3-12.6-2.9-3.7-3.3-8.7-1-12.9 2.5-4.3 7.4-6.5 12.2-5.9C38.3 18.9 42.8 16 48 16Z"/>
      <ellipse fill="#fde047" fill-opacity="0.45" cx="48" cy="46" rx="18" ry="13"/>
      <rect fill="#18181b" stroke="#fde047" stroke-width="2" x="33" y="31" width="12.5" height="9" rx="3"/>
      <rect fill="#18181b" stroke="#fde047" stroke-width="2" x="49.5" y="31" width="12.5" height="9" rx="3"/>
      <path d="M45.5 35h4" stroke="#fde047" stroke-width="2.2" stroke-linecap="round"/>
      <path fill="#ffffff" d="M41 45.5h14c-.7 5.2-3.6 8.3-7 8.3s-6.3-3.1-7-8.3Z"/>
    </svg>`,
  };

  const PRO_MASCOT_SVG = `<svg class="xguru-pro-mascot" viewBox="0 0 96 88" width="54" height="50" aria-hidden="true">
    <path class="xguru-pm-star" fill="#fde047" d="M13 21 15.1 26.4 20.5 28.5 15.1 30.6 13 36 10.9 30.6 5.5 28.5 10.9 26.4Z"/>
    <path class="xguru-pm-star2" fill="#93c5fd" d="M83 14 84.7 18.3 89 20 84.7 21.7 83 26 81.3 21.7 77 20 81.3 18.3Z"/>
    <g class="xguru-pm-crown">
      <path fill="#fde047" stroke="#b45309" stroke-width="2" stroke-linejoin="round" d="M32 23 28 10 39 16 48 5 57 16 68 10 64 23Z"/>
      <rect fill="#f59e0b" stroke="#b45309" stroke-width="1.6" x="31" y="21" width="34" height="4.5" rx="2.2"/>
      <polygon fill="#1d9bf0" stroke="#ffffff" stroke-width="1.2" points="48,12 52.2,16.5 48,21 43.8,16.5"/>
      <circle fill="#ffffff" cx="28" cy="9.5" r="2.2"/>
      <circle fill="#ffffff" cx="48" cy="4.5" r="2.4"/>
      <circle fill="#ffffff" cx="68" cy="9.5" r="2.2"/>
    </g>
    <path fill="#fbbf24" stroke="#b45309" stroke-width="1.8" stroke-linejoin="round" d="M48 23c5.2 0 9.7 2.8 11.7 7 4.8-.6 9.7 1.6 12.2 5.8 2.4 4.1 1.9 9.1-.9 12.8 3.7 3 4.8 8.2 2.3 12.5-2.5 4.4-7.7 6.5-12.7 5.4-2.4 4.2-7.1 6.9-12.6 6.9-5.4 0-10.1-2.7-12.5-6.8-5 1.1-10.2-1.1-12.7-5.5-2.4-4.3-1.4-9.4 2.3-12.5-2.9-3.6-3.3-8.6-1-12.7 2.5-4.2 7.4-6.4 12.2-5.8C38.3 25.8 42.8 23 48 23Z"/>
    <path fill="#f59e0b" fill-opacity="0.6" d="M71.9 35.8c2.4 4.1 1.9 9.1-.9 12.8 3.7 3 4.8 8.2 2.3 12.5-2.5 4.4-7.7 6.5-12.7 5.4-2.4 4.2-7.1 6.9-12.6 6.9-5.4 0-10.1-2.7-12.5-6.8-4.5 1-9.1-.8-11.7-4.4 4.4 2.4 9.7 3.2 15.4 2.4 14.3-2 25.4-13.1 27.6-27.1 1.7-1 3.5-1.4 5.1-1.7Z"/>
    <ellipse fill="#fef3c7" fill-opacity="0.55" cx="35" cy="36" rx="5.5" ry="3.2" transform="rotate(-24 35 36)"/>
    <ellipse fill="#fb7185" fill-opacity="0.38" cx="33.5" cy="51.5" rx="4.2" ry="2.5"/>
    <ellipse fill="#fb7185" fill-opacity="0.38" cx="62.5" cy="51.5" rx="4.2" ry="2.5"/>
    <rect fill="#451a03" x="37" y="40" width="5.2" height="8.2" rx="2.6"/>
    <circle fill="#ffffff" cx="38.7" cy="42.1" r="1.3"/>
    <circle fill="#bae6fd" fill-opacity="0.34" stroke="#92400e" stroke-width="2.2" cx="56.5" cy="44" r="6.8"/>
    <circle fill="none" stroke="#fef08a" stroke-width="1.2" cx="56.5" cy="44" r="5.6"/>
    <rect fill="#451a03" x="54.1" y="40.3" width="4.8" height="7.6" rx="2.4"/>
    <circle fill="#ffffff" cx="55.6" cy="42.3" r="1.2"/>
    <path d="M63.3 45c2.8 4.2 3.4 9.5 1.2 14.5" fill="none" stroke="#92400e" stroke-width="1.6" stroke-linecap="round" stroke-dasharray="2 2"/>
    <path d="M42.5 54.5c2.6 2.8 8.4 2.8 11 0" fill="none" stroke="#451a03" stroke-width="2.6" stroke-linecap="round"/>
    <g class="xguru-pm-coin">
      <circle fill="#fde047" stroke="#92400e" stroke-width="2" cx="72" cy="64" r="11.5"/>
      <circle fill="none" stroke="#d97706" stroke-width="1.3" cx="72" cy="64" r="8.2"/>
      <path d="M72 57.5v13M75.3 60.6c0-1.4-1.5-2.3-3.3-2.3s-3.2.9-3.2 2.3c0 1.5 1.4 2.1 3.2 2.6 1.9.5 3.3 1.1 3.3 2.7 0 1.4-1.5 2.4-3.3 2.4s-3.3-1-3.3-2.4" fill="none" stroke="#92400e" stroke-width="1.8" stroke-linecap="round"/>
    </g>
  </svg>`;

  const PRO_MASCOT_MINI_SVG = `<svg class="xguru-pro-mascot-mini" viewBox="0 0 88 80" width="18" height="17" aria-hidden="true">
    <path class="xguru-pm-spark" fill="#fde047" d="M11 16 13 21 18 23 13 25 11 30 9 25 4 23 9 21Z"/>
    <path fill="#fde047" stroke="#92400e" stroke-width="2.4" stroke-linejoin="round" d="M30 21 26 7 38 14 47 3 56 14 68 7 64 21Z"/>
    <polygon fill="#1d9bf0" points="47,10 51.2,14.8 47,19.5 42.8,14.8"/>
    <path fill="#fbbf24" stroke="#92400e" stroke-width="2.2" stroke-linejoin="round" d="M47 19c5.2 0 9.7 2.8 11.7 7 4.8-.6 9.7 1.6 12.2 5.8 2.4 4.1 1.9 9.1-.9 12.8 3.7 3 4.8 8.2 2.3 12.5-2.5 4.4-7.7 6.5-12.7 5.4-2.4 4.2-7.1 6.9-12.6 6.9-5.4 0-10.1-2.7-12.5-6.8-5 1.1-10.2-1.1-12.7-5.5-2.4-4.3-1.4-9.4 2.3-12.5-2.9-3.6-3.3-8.6-1-12.7 2.5-4.2 7.4-6.4 12.2-5.8C37.3 21.8 41.8 19 47 19Z"/>
    <path fill="#f59e0b" fill-opacity="0.65" d="M70.9 31.8c2.4 4.1 1.9 9.1-.9 12.8 3.7 3 4.8 8.2 2.3 12.5-2.5 4.4-7.7 6.5-12.7 5.4-2.4 4.2-7.1 6.9-12.6 6.9-5.4 0-10.1-2.7-12.5-6.8-4.5 1-9.1-.8-11.7-4.4 4.4 2.4 9.7 3.2 15.4 2.4 14.3-2 25.4-13.1 27.6-27.1 1.7-1 3.5-1.4 5.1-1.7Z"/>
    <rect fill="#451a03" x="35.5" y="36" width="5.5" height="9" rx="2.7"/>
    <circle fill="#bae6fd" fill-opacity="0.35" stroke="#78350f" stroke-width="2.6" cx="56" cy="40.5" r="7.2"/>
    <rect fill="#451a03" x="53.5" y="36.2" width="5" height="8.4" rx="2.5"/>
    <path d="M41.5 51.5c2.6 2.8 8.4 2.8 11 0" fill="none" stroke="#451a03" stroke-width="3" stroke-linecap="round"/>
    <circle fill="#fde047" stroke="#92400e" stroke-width="2.4" cx="71" cy="60" r="10.5"/>
    <path d="M71 54.5v11M73.8 57.2c0-1.2-1.3-1.9-2.8-1.9s-2.7.8-2.7 1.9c0 1.2 1.2 1.8 2.7 2.2 1.6.4 2.8 1 2.8 2.3 0 1.2-1.3 2-2.8 2s-2.8-.8-2.8-2" fill="none" stroke="#92400e" stroke-width="2" stroke-linecap="round"/>
  </svg>`;

  const PRO_PERK_SPIRITS = {
    cloud: `<svg class="xguru-perk-spirit-svg xguru-perk-spirit-cloud" viewBox="0 0 88 80" width="34" height="31" aria-hidden="true">
      <path fill="#f5b301" d="M13 18 14.9 22.8 19.7 24.7 14.9 26.6 13 31.4 11.1 26.6 6.3 24.7 11.1 22.8Z"/>
      <path d="M31 15c4.5-6 14.5-8 23-4.5" fill="none" stroke="#38bdf8" stroke-width="3.2" stroke-linecap="round"/>
      <path fill="#38bdf8" d="M55 6l5 6.5-8 1.5Z"/>
      <path fill="#1d9bf0" d="M44 19c4.8 0 9 2.6 10.8 6.4 4.4-.6 8.9 1.5 11.2 5.4 2.2 3.8 1.8 8.4-.8 11.8 3.4 2.8 4.4 7.6 2.1 11.6-2.3 4.1-7.1 6-11.7 5-2.2 3.9-6.5 6.4-11.6 6.4-5 0-9.3-2.5-11.5-6.3-4.6 1-9.4-1-11.7-5.1-2.2-4-1.3-8.7 2.1-11.6-2.7-3.4-3-8-.9-11.8 2.3-3.9 6.8-6 11.2-5.4C35 21.6 39.2 19 44 19Z"/>
      <rect fill="#ffffff" x="35.5" y="34.5" width="5" height="9" rx="2.5" transform="rotate(-6 38 39)"/>
      <rect fill="#ffffff" x="46.5" y="34.5" width="5" height="9" rx="2.5" transform="rotate(6 49 39)"/>
      <path d="M39.5 48.5c2 2 6.5 2 8.5 0" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round"/>
      <path fill="#e0f2fe" stroke="#0284c7" stroke-width="2" stroke-linejoin="round" d="M22 73h44c6.6 0 11.5-4.3 11.5-9.8 0-4.9-3.9-8.9-9.1-9.5-1.5-5.6-6.9-9.7-13.4-9.7-4.7 0-8.9 2.1-11.5 5.4-1.7-1-3.7-1.6-5.9-1.6-5.5 0-10.1 3.8-11.2 8.8-4.5.9-7.9 4.5-7.9 8.9C18.5 69.8 20 73 22 73Z"/>
    </svg>`,
    ai: `<svg class="xguru-perk-spirit-svg xguru-perk-spirit-ai" viewBox="0 0 88 80" width="34" height="31" aria-hidden="true">
      <path fill="#fde047" d="M13 13 15 18.2 20.2 20.2 15 22.2 13 27.4 11 22.2 5.8 20.2 11 18.2Z"/>
      <path fill="#c084fc" d="M77 6 78.6 10.2 82.8 11.8 78.6 13.4 77 17.6 75.4 13.4 71.2 11.8 75.4 10.2Z"/>
      <path fill="#38bdf8" d="M81 36 82.3 39.2 85.5 40.5 82.3 41.8 81 45 79.7 41.8 76.5 40.5 79.7 39.2Z"/>
      <path fill="#1d9bf0" d="M40 16c5 0 9.3 2.8 11.2 6.8 4.6-.6 9.3 1.6 11.7 5.7 2.3 4 1.8 8.8-.9 12.4 3.5 2.9 4.6 7.9 2.2 12.1-2.4 4.2-7.4 6.2-12.2 5.2-2.3 4.1-6.8 6.7-12 6.7-5.2 0-9.7-2.6-12-6.6-4.8 1-9.8-1.1-12.2-5.3-2.3-4.2-1.3-9 2.2-12.1-2.8-3.5-3.2-8.3-1-12.3 2.4-4.1 7.1-6.3 11.7-5.7C30.7 18.8 35 16 40 16Z"/>
      <rect fill="#ffffff" x="31.5" y="33" width="5.2" height="9.4" rx="2.6" transform="rotate(-7 34.1 37.7)"/>
      <rect fill="#ffffff" x="43" y="33" width="5.2" height="9.4" rx="2.6" transform="rotate(6 45.6 37.7)"/>
      <path d="M35.5 47.8c2.2 2.2 6.8 2.2 9 0" fill="none" stroke="#ffffff" stroke-width="2.7" stroke-linecap="round"/>
      <line x1="61" y1="53" x2="75" y2="27" stroke="#f59e0b" stroke-width="3.6" stroke-linecap="round"/>
      <path fill="#fde047" stroke="#d97706" stroke-width="1.3" stroke-linejoin="round" d="M76 16 78.2 21.8 84 24 78.2 26.2 76 32 73.8 26.2 68 24 73.8 21.8Z"/>
    </svg>`,
    packs: `<svg class="xguru-perk-spirit-svg xguru-perk-spirit-packs" viewBox="0 0 88 80" width="34" height="31" aria-hidden="true">
      <path fill="#fde047" d="M12 13 13.8 17.6 18.4 19.4 13.8 21.2 12 25.8 10.2 21.2 5.6 19.4 10.2 17.6Z"/>
      <path fill="#8b5cf6" d="M35 16c4.8 0 8.9 2.6 10.7 6.4 4.4-.6 8.9 1.5 11.2 5.4 2.2 3.8 1.8 8.4-.8 11.8 3.4 2.8 4.4 7.6 2.1 11.6-2.3 4.1-7.1 6-11.7 5-2.2 3.9-6.5 6.4-11.5 6.4-5 0-9.3-2.5-11.5-6.3-4.6 1-9.4-1-11.7-5.1-2.2-4-1.3-8.7 2.1-11.6-2.7-3.4-3-8-.9-11.8 2.3-3.9 6.8-6 11.2-5.4C26.1 18.6 30.2 16 35 16Z"/>
      <path fill="#7c3aed" fill-opacity="0.55" d="M56.9 27.8c2.2 3.8 1.8 8.4-.8 11.8 3.4 2.8 4.4 7.6 2.1 11.6-2.3 4.1-7.1 6-11.7 5-2.2 3.9-6.5 6.4-11.5 6.4-5 0-9.3-2.5-11.5-6.3 8.2 1.8 19.2-2.2 26.2-10.2 4.1-4.7 6.4-11.2 7.2-18.3Z"/>
      <rect fill="#ffffff" x="26.5" y="32" width="5" height="9" rx="2.5" transform="rotate(-6 29 36.5)"/>
      <rect fill="#ffffff" x="37.5" y="32" width="5" height="9" rx="2.5" transform="rotate(6 40 36.5)"/>
      <path d="M30.5 46c2 2 6.2 2 8.2 0" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round"/>
      <g transform="rotate(6 64 51)">
        <rect fill="#0f172a" stroke="#fbbf24" stroke-width="2.2" x="45" y="31" width="36" height="40" rx="7"/>
        <circle fill="#38bdf8" cx="56" cy="43" r="5"/>
        <rect fill="#e2e8f0" x="64" y="40.5" width="11" height="4" rx="2"/>
        <rect fill="#38bdf8" x="51" y="53" width="24" height="3.5" rx="1.75"/>
        <rect fill="#fbbf24" x="51" y="60" width="18" height="3.5" rx="1.75"/>
      </g>
    </svg>`,
  };

  const AI_ENGINE_SPIRITS = {
    grok: `<svg class="xguru-eng-spirit xguru-eng-grok" viewBox="0 0 112 76" width="72" height="49" aria-hidden="true">
      <ellipse cx="56" cy="67" rx="44" ry="5" fill="#0f172a" fill-opacity="0.13"/>
      <path fill="#f5b301" d="M13 10 14.8 14.8 19.6 16.6 14.8 18.4 13 23.2 11.2 18.4 6.4 16.6 11.2 14.8Z"/>
      <circle fill="#38bdf8" fill-opacity="0.7" cx="25" cy="9" r="2.2"/>
      <g transform="translate(80 35)">
        <circle cx="0" cy="0" r="22" fill="#0f1419" stroke="#475569" stroke-width="2"/>
        <circle cx="0" cy="0" r="19" fill="none" stroke="#1e293b" stroke-width="1"/>
        <path d="M-8.8 10.2 L9.4 -10.8" fill="none" stroke="#ffffff" stroke-width="3.4" stroke-linecap="round"/>
        <path d="M9.6 -5.2 A11.2 11.2 0 1 1 -6.2 -9.4" fill="none" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"/>
      </g>
      <g transform="translate(35 45) rotate(-18)">
        <g transform="scale(0.82) translate(-48 -39)">
          <path fill="#1d9bf0" d="M48 11c5.2 0 9.7 3 11.7 7.4 4.8-.6 9.7 1.7 12.2 6.1 2.4 4.3 1.9 9.5-.9 13.3 3.7 3.2 4.8 8.6 2.3 13.1-2.5 4.6-7.7 6.8-12.7 5.7-2.4 4.4-7.1 7.2-12.6 7.2-5.4 0-10.1-2.8-12.5-7.1-5 1.1-10.2-1.2-12.7-5.8-2.4-4.5-1.4-9.8 2.3-13-2.9-3.8-3.3-9-1-13.3 2.5-4.4 7.4-6.7 12.2-6.1C38.3 14 42.8 11 48 11Z"/>
          <path fill="#0284c7" fill-opacity="0.34" d="M71.9 24.5c2.4 4.3 1.9 9.5-.9 13.3 3.7 3.2 4.8 8.6 2.3 13.1-2.5 4.6-7.7 6.8-12.7 5.7-2.4 4.4-7.1 7.2-12.6 7.2-5.4 0-10.1-2.8-12.5-7.1-4.5 1-9.2-.8-11.8-4.5 4.5 2.4 9.8 3.2 15.5 2.4 14.3-2 25.4-13.1 27.6-27.1 1.7-1 3.5-1.4 5.1-3Z"/>
          <ellipse fill="#bae6fd" fill-opacity="0.48" cx="35" cy="24" rx="5.2" ry="3" transform="rotate(-22 35 24)"/>
          <ellipse fill="#fb7185" fill-opacity="0.42" cx="33" cy="43" rx="4.2" ry="2.5"/>
          <ellipse fill="#fb7185" fill-opacity="0.42" cx="62" cy="43" rx="4.2" ry="2.5"/>
          <path d="M36.5 36.5c2.2-3 5.8-3 8 0" fill="none" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"/>
          <path d="M51.5 36.5c2.2-3 5.8-3 8 0" fill="none" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"/>
          <path d="M43.5 45.5c2.2 2.2 6.8 2.2 9 0" fill="none" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round"/>
          <path d="M26 48c-4.2 3.2-5 7.6-2.5 10.6 2.2 2.6 6 2.2 8.2-.4" fill="none" stroke="#1d9bf0" stroke-width="7.2" stroke-linecap="round"/>
          <path d="M68 42c6.5-1.5 11.2-5.5 12.6-10" fill="none" stroke="#1d9bf0" stroke-width="7.2" stroke-linecap="round"/>
        </g>
      </g>
    </svg>`,
    pro: `<svg class="xguru-eng-spirit xguru-eng-pro" viewBox="0 0 112 76" width="72" height="49" aria-hidden="true">
      <ellipse cx="56" cy="67" rx="41" ry="5.5" fill="#fbbf24" fill-opacity="0.22"/>
      <path fill="#fde047" d="M18 16 20 21 25 23 20 25 18 30 16 25 11 23 16 21Z"/>
      <path fill="#38bdf8" d="M94 14 95.6 18.2 99.8 19.8 95.6 21.4 94 25.6 92.4 21.4 88.2 19.8 92.4 18.2Z"/>
      <circle fill="#fbbf24" cx="88" cy="36" r="2.2"/>
      <g transform="translate(56 27)">
        <g transform="scale(0.65) translate(-48 -44)">
          <path fill="#fde047" stroke="#b45309" stroke-width="2.2" stroke-linejoin="round" d="M32 23 28 10 39 16 48 5 57 16 68 10 64 23Z"/>
          <rect fill="#f59e0b" stroke="#b45309" stroke-width="1.8" x="31" y="21" width="34" height="4.5" rx="2.2"/>
          <polygon fill="#1d9bf0" stroke="#ffffff" stroke-width="1.3" points="48,12 52.2,16.5 48,21 43.8,16.5"/>
          <circle fill="#ffffff" cx="28" cy="9.5" r="2.2"/>
          <circle fill="#ffffff" cx="48" cy="4.5" r="2.4"/>
          <circle fill="#ffffff" cx="68" cy="9.5" r="2.2"/>
          <path fill="#fbbf24" stroke="#b45309" stroke-width="2" stroke-linejoin="round" d="M48 23c5.2 0 9.7 2.8 11.7 7 4.8-.6 9.7 1.6 12.2 5.8 2.4 4.1 1.9 9.1-.9 12.8 3.7 3 4.8 8.2 2.3 12.5-2.5 4.4-7.7 6.5-12.7 5.4-2.4 4.2-7.1 6.9-12.6 6.9-5.4 0-10.1-2.7-12.5-6.8-5 1.1-10.2-1.1-12.7-5.5-2.4-4.3-1.4-9.4 2.3-12.5-2.9-3.6-3.3-8.6-1-12.7 2.5-4.2 7.4-6.4 12.2-5.8C38.3 25.8 42.8 23 48 23Z"/>
          <path fill="#f59e0b" fill-opacity="0.58" d="M71.9 35.8c2.4 4.1 1.9 9.1-.9 12.8 3.7 3 4.8 8.2 2.3 12.5-2.5 4.4-7.7 6.5-12.7 5.4-2.4 4.2-7.1 6.9-12.6 6.9-5.4 0-10.1-2.7-12.5-6.8-4.5 1-9.1-.8-11.7-4.4 4.4 2.4 9.7 3.2 15.4 2.4 14.3-2 25.4-13.1 27.6-27.1 1.7-1 3.5-1.4 5.1-1.7Z"/>
          <ellipse fill="#fb7185" fill-opacity="0.42" cx="33.5" cy="51.5" rx="4.2" ry="2.5"/>
          <ellipse fill="#fb7185" fill-opacity="0.42" cx="62.5" cy="51.5" rx="4.2" ry="2.5"/>
          <rect fill="#451a03" x="37" y="40" width="5.4" height="8.6" rx="2.7"/>
          <circle fill="#ffffff" cx="38.8" cy="42.2" r="1.4"/>
          <rect fill="#451a03" x="53.6" y="40" width="5.4" height="8.6" rx="2.7"/>
          <circle fill="#ffffff" cx="55.4" cy="42.2" r="1.4"/>
          <path d="M42.5 54.5c2.6 2.8 8.4 2.8 11 0" fill="none" stroke="#451a03" stroke-width="2.8" stroke-linecap="round"/>
        </g>
      </g>
      <path fill="#e0f2fe" stroke="#38bdf8" stroke-width="2.2" stroke-linejoin="round" d="M26 65h60c7.2 0 12.5-4.3 12.5-9.8 0-4.9-4.1-8.8-9.8-9.5-1.6-4.8-6.4-8.2-12.2-8.2-3.7 0-7.1 1.4-9.5 3.8-2.8-2.8-6.8-4.5-11.3-4.5-5.8 0-10.7 3.3-12.7 8-1.4-.5-3-.8-4.7-.8-6.1 0-11 4.1-11.6 9.3-4.4.9-7.7 4.3-7.7 8.4C19 62.6 21.8 65 26 65Z"/>
      <path fill="#ffffff" fill-opacity="0.68" d="M29 59.5c2.8-3.8 7.6-5.2 12.5-4.5 2.4-4.2 7.5-6.6 13-6 4.4.5 8 2.6 10.2 5.6 4.2-1.8 9.2-1.2 12.8 1.5 2.4 1.8 3.6 3.8 3.5 5.6H29Z"/>
    </svg>`,
    custom: `<svg class="xguru-eng-spirit xguru-eng-custom" viewBox="0 0 112 76" width="72" height="49" aria-hidden="true">
      <ellipse cx="56" cy="67" rx="44" ry="5" fill="#0f172a" fill-opacity="0.13"/>
      <path fill="#fde047" d="M13 11 14.8 15.6 19.4 17.4 14.8 19.2 13 23.8 11.2 19.2 6.6 17.4 11.2 15.6Z"/>
      <g>
        <rect x="57" y="13" width="44" height="43" rx="9" fill="#0f172a" stroke="#64748b" stroke-width="2"/>
        <circle cx="65.5" cy="21" r="2" fill="#ef4444"/>
        <circle cx="72.5" cy="21" r="2" fill="#fbbf24"/>
        <circle cx="79.5" cy="21" r="2" fill="#22c55e"/>
        <path d="M68.5 31c-2.5 0-3 1.5-3 3.2v2c0 1.4-1 2.2-2.2 2.4 1.2.2 2.2 1 2.2 2.4v2c0 1.7.5 3.2 3 3.2" fill="none" stroke="#38bdf8" stroke-width="2.2" stroke-linecap="round"/>
        <path d="M89.5 31c2.5 0 3 1.5 3 3.2v2c0 1.4 1 2.2 2.2 2.4-1.2.2-2.2 1-2.2 2.4v2c0 1.7-.5 3.2-3 3.2" fill="none" stroke="#38bdf8" stroke-width="2.2" stroke-linecap="round"/>
        <rect x="73" y="34.5" width="12" height="2.8" rx="1.4" fill="#fbbf24"/>
        <rect x="73" y="40.5" width="9" height="2.8" rx="1.4" fill="#a78bfa"/>
      </g>
      <g transform="translate(36 42) scale(0.74) translate(-48 -39)">
        <path fill="#8b5cf6" d="M48 11c5.2 0 9.7 3 11.7 7.4 4.8-.6 9.7 1.7 12.2 6.1 2.4 4.3 1.9 9.5-.9 13.3 3.7 3.2 4.8 8.6 2.3 13.1-2.5 4.6-7.7 6.8-12.7 5.7-2.4 4.4-7.1 7.2-12.6 7.2-5.4 0-10.1-2.8-12.5-7.1-5 1.1-10.2-1.2-12.7-5.8-2.4-4.5-1.4-9.8 2.3-13-2.9-3.8-3.3-9-1-13.3 2.5-4.4 7.4-6.7 12.2-6.1C38.3 14 42.8 11 48 11Z"/>
        <path fill="#7c3aed" fill-opacity="0.45" d="M71.9 24.5c2.4 4.3 1.9 9.5-.9 13.3 3.7 3.2 4.8 8.6 2.3 13.1-2.5 4.6-7.7 6.8-12.7 5.7-2.4 4.4-7.1 7.2-12.6 7.2-5.4 0-10.1-2.8-12.5-7.1-4.5 1-9.2-.8-11.8-4.5 4.5 2.4 9.8 3.2 15.5 2.4 14.3-2 25.4-13.1 27.6-27.1 1.7-1 3.5-1.4 5.1-3Z"/>
        <rect fill="#ffffff" x="35.5" y="30" width="5.2" height="8.8" rx="2.6"/>
        <rect fill="#ffffff" x="54.3" y="30" width="5.2" height="8.8" rx="2.6"/>
        <circle fill="#e0f2fe" fill-opacity="0.22" stroke="#1e1b4b" stroke-width="2.8" cx="38" cy="34.5" r="8.2"/>
        <circle fill="#e0f2fe" fill-opacity="0.22" stroke="#1e1b4b" stroke-width="2.8" cx="57" cy="34.5" r="8.2"/>
        <path d="M46.2 34.5h2.6" stroke="#1e1b4b" stroke-width="2.8" stroke-linecap="round"/>
        <path d="M42.5 48c2.4 2.4 7.2 2.4 9.6 0" fill="none" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round"/>
      </g>
      <g transform="translate(56 49) rotate(-14)">
        <circle cx="0" cy="0" r="6" fill="#fbbf24" stroke="#b45309" stroke-width="1.8"/>
        <circle cx="-0.5" cy="0" r="2.2" fill="#ffffff"/>
        <path d="M5.5 0h13v3.8h-3V1.8h-2.5v2h-2.6V1.8H5.5Z" fill="#fbbf24" stroke="#b45309" stroke-width="1.4" stroke-linejoin="round"/>
      </g>
    </svg>`,
  };

  const PRO_PAY_LOGOS = {
    alipay: `<svg class="pay-ic pay-alipay" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <rect width="24" height="24" rx="5.5" fill="#1677FF"/>
      <path d="M12 4.6v3.1M7.1 7.7h9.8M8.3 10.6h7.4c-.9 2.4-2.8 4.4-5.4 5.5-1.9.8-3.9.4-4.3-.9-.4-1.3.7-2.6 2.7-2.8 2.2-.2 5.4 1.2 10.1 3.7" fill="none" stroke="#ffffff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`,
    wechat: `<svg class="pay-ic pay-wechat" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <rect width="24" height="24" rx="5.5" fill="#07C160"/>
      <path fill="#ffffff" d="M12 5.4c-4.2 0-7.5 2.7-7.5 6 0 1.8 1 3.4 2.6 4.5l-.7 2.5 2.7-1.4c.9.2 1.9.4 2.9.4 4.2 0 7.5-2.7 7.5-6s-3.3-6-7.5-6Z"/>
      <path d="M8.9 11.4l2.1 2.1 4.2-4.1" fill="none" stroke="#07C160" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`,
    card: `<svg class="pay-ic pay-card" viewBox="0 0 24 18" width="18" height="13" aria-hidden="true">
      <rect x="0.5" y="1" width="23" height="16" rx="3.2" fill="#1d4ed8"/>
      <rect x="0.5" y="4.4" width="23" height="3" fill="#0f172a" fill-opacity="0.38"/>
      <rect x="3.5" y="9.8" width="4.8" height="3.6" rx="0.9" fill="#fbbf24"/>
      <rect x="11.5" y="11" width="8.5" height="1.8" rx="0.9" fill="#bfdbfe" fill-opacity="0.85"/>
    </svg>`,
    visa: `<svg class="pay-ic pay-visa" viewBox="0 0 60 20" width="31" height="11" aria-hidden="true">
      <path fill="#f7b600" d="M2 3.2h6.8l1.7 8.4L6.8 6c-.5-.8-1.4-1.5-2.7-2L2 3.2Z"/>
      <path class="pay-visa-txt" d="M15.4 3.2h4.4l-5.7 13.6H9.6L6.6 5.6c2.6 1.5 4.4 3.6 5.1 6.1l3.7-8.5Zm9.1 0-2.9 13.6h-3.6l2.9-13.6h3.6Zm11.7 1.3-.9 2.9c-.9-.4-2-.7-3.2-.7-1.5 0-2.2.5-2.2 1.2 0 .8 1.1 1.2 2.4 1.8 2.2 1 3.3 2.1 3.3 3.9 0 2.9-2.5 4.5-6.2 4.5-1.8 0-3.5-.4-4.5-.9l.9-3c1.1.5 2.4.9 3.8.9 1.3 0 2.3-.5 2.3-1.3 0-.8-.8-1.2-2.2-1.8-1.8-.8-3.5-1.9-3.5-4.1 0-2.7 2.4-4.4 5.9-4.4 1.6 0 3 .3 4 .9ZM44.4 3.2h3.4l2.9 13.6h-3.4l-.4-2.1h-4.4l-.9 2.1h-3.8l6.6-13.6Zm-.5 4.2-2.1 4.8h3l-.9-4.8Z"/>
    </svg>`,
    mastercard: `<svg class="pay-ic pay-mc" viewBox="0 0 26 16" width="21" height="13" aria-hidden="true">
      <circle cx="9.2" cy="8" r="6.2" fill="#EB001B"/>
      <circle cx="16.8" cy="8" r="6.2" fill="#F79E1B"/>
      <path fill="#FF5F00" d="M13 3.1a6.2 6.2 0 0 1 0 9.8 6.2 6.2 0 0 1 0-9.8Z"/>
    </svg>`,
    apple: `<svg class="pay-ic pay-apple" viewBox="0 0 18 22" width="11" height="13" aria-hidden="true">
      <path fill="currentColor" d="M14.7 11.7c0-2.4 2-3.6 2.1-3.7-1.1-1.7-2.9-1.9-3.5-1.9-1.5-.2-2.9.9-3.7.9-.8 0-2-.9-3.2-.8-1.7 0-3.2 1-4 2.4-1.7 3-.4 7.4 1.2 9.8.8 1.2 1.8 2.5 3.1 2.4 1.2 0 1.7-.8 3.2-.8s1.9.8 3.2.8c1.3 0 2.2-1.2 3-2.4.9-1.4 1.3-2.7 1.3-2.8-.1 0-2.7-1.1-2.7-3.9ZM12.3 4.5c.7-.8 1.1-2 1-3.1-1 .1-2.1.6-2.8 1.4-.6.7-1.1 1.9-1 3 1.1.1 2.2-.5 2.8-1.3Z"/>
    </svg>`,
    google: `<svg class="pay-ic pay-google" viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
      <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.8-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8Z"/>
      <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1C3.3 21.4 7.3 24 12 24Z"/>
      <path fill="#FBBC05" d="M5.3 14.3c-.2-.7-.4-1.5-.4-2.3s.1-1.6.4-2.3V6.6H1.3C.5 8.2 0 10.1 0 12s.5 3.8 1.3 5.4l4-3.1Z"/>
      <path fill="#EA4335" d="M12 4.7c1.8 0 3.4.6 4.6 1.8l3.5-3.5C18 1.1 15.2 0 12 0 7.3 0 3.3 2.6 1.3 6.6l4 3.1c.9-2.9 3.6-5 6.7-5Z"/>
    </svg>`,
    shield: `<svg class="pay-shield" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
      <path d="M8 1.5 13 3.6v4.1c0 3.2-2.1 5.8-5 6.8-2.9-1-5-3.6-5-6.8V3.6L8 1.5Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M5.6 8.1l1.7 1.7 3.2-3.4" fill="none" stroke="var(--ok)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`,
  };

  function renderVelocityBadgeInner(insight) {
    const ins = insight || {};
    const tier = ins.tier && VELOCITY_MASCOT_SVGS[ins.tier] ? ins.tier : 'sprout';
    const svg = VELOCITY_MASCOT_SVGS[tier];
    const label = String(ins.velocityLabel || '0/h');
    return `${svg}<span class="xguru-vel-num">${esc(label)}</span>`;
  }

  function fmtPopoverDateTime(ms, isEn, ageMs, tz) {
    if (!Number.isFinite(ms) || ms <= 0) return { text: '', full: '', isRelative: false };
    const zone = tz || CUR_TZ;
    const full = (!tz && !TZ)
      ? (() => {
        const d = new Date(ms);
        const pad = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
      })()
      : (tz && TZ && typeof TZ.fmtFull === 'function'
        ? TZ.fmtFull(ms, zone)
        : (() => {
          const d = new Date(ms);
          const pad = (n) => String(n).padStart(2, '0');
          return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
        })());
    const elapsedMs = Number.isFinite(ageMs) ? Math.max(0, ageMs) : Math.max(0, Date.now() - ms);
    const elapsedSec = Math.floor(elapsedMs / 1000);
    if (elapsedSec >= 86400) return { text: full, full, isRelative: false };
    let text;
    if (elapsedSec < 10) text = isEn ? 'Just now' : '刚刚';
    else if (elapsedSec < 60) text = isEn ? `${elapsedSec}s ago` : `${elapsedSec}秒前`;
    else if (elapsedSec < 3600) {
      const m = Math.floor(elapsedSec / 60);
      text = isEn ? `${m}m ago` : `${m}分钟前`;
    } else {
      const h = Math.floor(elapsedSec / 3600);
      text = isEn ? `${h}h ago` : `${h}小时前`;
    }
    return { text, full, isRelative: true };
  }

  function renderVelocityPopover(tweet, insight, lang, tz) {
    const ins = insight || {};
    const tw = tweet || {};
    const isEn = lang ? String(lang).toLowerCase().startsWith('en') : LANG === 'en';
    const txt = (zh, en) => (isEn ? en : zh);
    const tier = ins.tier && VELOCITY_MASCOT_SVGS[ins.tier] ? ins.tier : 'sprout';
    const tierNames = {
      sprout: txt('刚发芽', 'Sprout'),
      surging: txt('起量中', 'Trending'),
      viral: txt('核爆级', 'Viral'),
    };
    const svg = VELOCITY_MASCOT_SVGS[tier];
    const score = Math.max(0, Math.min(100, Math.round(Number(ins.score) || 0)));
    const views = Number.isFinite(Number(ins.views)) ? Number(ins.views) : (Number(tw.views) || 0);
    const likes = Number.isFinite(Number(ins.likes)) ? Number(ins.likes) : (Number(tw.likes) || 0);
    const retweets = Number.isFinite(Number(ins.retweets)) ? Number(ins.retweets) : (Number(tw.retweets) || 0);
    const replies = Number.isFinite(Number(ins.replies)) ? Number(ins.replies) : (Number(tw.replies) || 0);
    const bookmarks = Number.isFinite(Number(ins.bookmarks)) ? Number(ins.bookmarks) : (Number(tw.bookmarks) || 0);
    const engPct = `${((Number(ins.engRate) || 0) * 100).toFixed(1)}%`;
    const createdAt = Number(ins.createdAt || tw.createdAt) || 0;
    const posted = fmtPopoverDateTime(createdAt, isEn, ins.ageMs, tz);
    const timeText = posted.text || txt('实时本地估算', 'Live local metrics');
    const timeHtml = posted.isRelative
      ? `<span class="xguru-vp-time-wrap is-rel" data-tip="${esc(posted.full)}" aria-label="${esc(posted.full)}"><span class="xguru-vp-time">${esc(timeText)}</span></span>`
      : `<span class="xguru-vp-time-wrap"><span class="xguru-vp-time"${posted.full ? ` title="${esc(posted.full)}"` : ''}>${esc(timeText)}</span></span>`;

    const cells = [
      [txt('曝光', 'Views'), fmtCount(views)],
      [txt('点赞', 'Likes'), fmtCount(likes)],
      [txt('转发', 'Reposts'), fmtCount(retweets)],
      [txt('回复', 'Replies'), fmtCount(replies)],
      [txt('收藏', 'Bookmarks'), fmtCount(bookmarks)],
      [txt('互动率', 'Eng. Rate'), engPct],
    ];
    const gridHtml = cells.map(([k, v]) => `<div class="xguru-vp-cell"><span class="xguru-vp-k">${esc(k)}</span><b class="xguru-vp-v">${esc(v)}</b></div>`).join('');

    return `<div class="xguru-vp-card t-${esc(tier)}">
      <div class="xguru-vp-head">
        <span class="xguru-vp-mascot">${svg}</span>
        <div class="xguru-vp-main">
          <div class="xguru-vp-vel-row">
            <b class="xguru-vp-vel">${esc(ins.velocityLabel || '0/h')}</b>
            <span class="xguru-vp-tier">${esc(tierNames[tier])}</span>
          </div>
          <div class="xguru-vp-mood">${esc(ins.tierMood || '')}</div>
        </div>
      </div>
      <div class="xguru-vp-score-card">
        <div class="xguru-vp-score-top">
          <span>${esc(txt('爆款势能', 'Viral Score'))}</span>
          <b>${score}/100</b>
        </div>
        <div class="xguru-vp-bar"><i style="width:${score}%"></i></div>
        ${ins.attribution ? `<div class="xguru-vp-attr">${esc(ins.attribution)}</div>` : ''}
      </div>
      <div class="xguru-vp-grid">${gridHtml}</div>
      <div class="xguru-vp-foot">
        ${timeHtml}
        <button type="button" class="xguru-vp-btn" data-act="vel-breakdown">✦ ${esc(txt('拆解这条', 'Breakdown'))}</button>
      </div>
    </div>`;
  }

  function renderSkeleton() {
    return `<div class="skel-overlay" aria-label="${L('正在同步数据', 'Syncing data')}">
      <div class="skel-card">
        <div class="skel-row"><span class="sk sk-h1"></span><span class="sk sk-pill"></span></div>
        <div class="sk sk-chart"></div>
        <div class="sk sk-trend"></div>
        <div class="skel-sep"></div>
        <div class="skel-row"><span class="sk sk-h2"></span><span class="sk sk-pill"></span></div>
        <div class="skel-list">
          <div class="skel-item"><span class="sk sk-dot"></span><div class="skel-lines"><span class="sk sk-l1"></span><span class="sk sk-l2"></span></div></div>
          <div class="skel-item"><span class="sk sk-dot"></span><div class="skel-lines"><span class="sk sk-l1 w80"></span><span class="sk sk-l2 w55"></span></div></div>
          <div class="skel-item"><span class="sk sk-dot"></span><div class="skel-lines"><span class="sk sk-l1 w90"></span><span class="sk sk-l2 w60"></span></div></div>
          <div class="skel-item"><span class="sk sk-dot"></span><div class="skel-lines"><span class="sk sk-l1 w75"></span><span class="sk sk-l2 w50"></span></div></div>
        </div>
      </div>
    </div>`;
  }

  const MODE_SVGS = {
    sidebar: `<svg class="mode-svg" viewBox="0 0 132 76" aria-hidden="true">
      <rect class="ms-bg" x="1" y="1" width="130" height="74" rx="7"/>
      <rect class="ms-g" x="7" y="9" width="14" height="4" rx="2"/>
      <rect class="ms-g" x="7" y="17" width="16" height="4" rx="2"/>
      <rect class="ms-g" x="7" y="25" width="12" height="4" rx="2"/>
      <rect class="ms-g" x="7" y="33" width="15" height="4" rx="2"/>
      <line class="ms-ln" x1="28" y1="2" x2="28" y2="74"/>
      <rect class="ms-g" x="33" y="9" width="24" height="4" rx="2"/>
      <rect class="ms-card" x="33" y="17" width="49" height="23" rx="4"/>
      <circle class="ms-g" cx="40" cy="24" r="3"/>
      <rect class="ms-g" x="46" y="22" width="28" height="3" rx="1.5"/>
      <rect class="ms-g" x="46" y="28" width="20" height="3" rx="1.5"/>
      <rect class="ms-card" x="33" y="44" width="49" height="23" rx="4"/>
      <circle class="ms-g" cx="40" cy="51" r="3"/>
      <rect class="ms-g" x="46" y="49" width="26" height="3" rx="1.5"/>
      <rect class="ms-g" x="46" y="55" width="18" height="3" rx="1.5"/>
      <line class="ms-ln" x1="87" y1="2" x2="87" y2="74"/>
      <rect class="ms-g" x="92" y="8" width="33" height="6" rx="3"/>
      <rect class="ms-hl" x="92" y="18" width="33" height="33" rx="4.5"/>
      <circle class="ms-hl-dot" cx="97" cy="23.5" r="2"/>
      <rect class="ms-hl-bar" x="102" y="22" width="14" height="3" rx="1.5"/>
      <rect class="ms-hl-bar" x="96" y="30" width="7" height="14" rx="1.5"/>
      <rect class="ms-hl-bar" x="105" y="27" width="7" height="17" rx="1.5"/>
      <rect class="ms-hl-dash" x="114" y="31" width="7" height="13" rx="1.5"/>
      <rect class="ms-card" x="92" y="55" width="33" height="13" rx="4"/>
    </svg>`,
    float: `<svg class="mode-svg" viewBox="0 0 132 76" aria-hidden="true">
      <rect class="ms-bg" x="1" y="1" width="130" height="74" rx="7"/>
      <rect class="ms-g" x="7" y="9" width="14" height="4" rx="2"/>
      <rect class="ms-g" x="7" y="17" width="16" height="4" rx="2"/>
      <rect class="ms-g" x="7" y="25" width="12" height="4" rx="2"/>
      <rect class="ms-g" x="7" y="33" width="15" height="4" rx="2"/>
      <line class="ms-ln" x1="28" y1="2" x2="28" y2="74"/>
      <rect class="ms-g" x="33" y="9" width="24" height="4" rx="2"/>
      <rect class="ms-card" x="33" y="17" width="49" height="23" rx="4"/>
      <circle class="ms-g" cx="40" cy="24" r="3"/>
      <rect class="ms-g" x="46" y="22" width="28" height="3" rx="1.5"/>
      <rect class="ms-g" x="46" y="28" width="20" height="3" rx="1.5"/>
      <rect class="ms-card" x="33" y="44" width="49" height="23" rx="4"/>
      <circle class="ms-g" cx="40" cy="51" r="3"/>
      <rect class="ms-g" x="46" y="49" width="26" height="3" rx="1.5"/>
      <rect class="ms-g" x="46" y="55" width="18" height="3" rx="1.5"/>
      <line class="ms-ln" x1="87" y1="2" x2="87" y2="74"/>
      <rect class="ms-g" x="92" y="8" width="33" height="6" rx="3"/>
      <rect class="ms-card" x="92" y="18" width="33" height="20" rx="4"/>
      <rect class="ms-card" x="92" y="42" width="33" height="25" rx="4"/>
      <rect class="ms-shadow" x="85" y="29" width="40" height="40" rx="5.5"/>
      <rect class="ms-hl-float" x="83" y="27" width="40" height="40" rx="5.5"/>
      <circle class="ms-hl-dot" cx="89" cy="33" r="2.2"/>
      <rect class="ms-hl-bar" x="94" y="31.5" width="16" height="3" rx="1.5"/>
      <rect class="ms-hl-bar" x="88" y="41" width="8" height="16" rx="1.5"/>
      <rect class="ms-hl-bar" x="99" y="38" width="8" height="19" rx="1.5"/>
      <rect class="ms-hl-dash" x="110" y="43" width="8" height="14" rx="1.5"/>
    </svg>`,
  };

  function renderProPanel(m, ui) {
    const s = m.settings || {};
    const active = !!s.proActive;
    const pricingHref = L('https://xguru.org/zh/pricing/', 'https://xguru.org/pricing/');
    const accountHref = L('https://xguru.org/zh/account/', 'https://xguru.org/account/');
    const planRaw = String(s.proPlan || 'pro').toUpperCase();
    const endLabel = s.proPeriodEnd
      ? (TZ && typeof TZ.dayKey === 'function' ? TZ.dayKey(Date.parse(s.proPeriodEnd), m.tz || CUR_TZ) : new Date(s.proPeriodEnd).toISOString().slice(0, 10))
      : '';
    const syncedLabel = s.proSyncedAt ? fmtAgo(Date.parse(s.proSyncedAt), m.now) : L('尚未备份', 'Not synced yet');
    const proNote = (ui && ui.proNote) ? String(ui.proNote) : '';
    const proErr = !!(ui && ui.proErr);

    const perks = [
      {
        ic: PRO_PERK_SPIRITS.cloud,
        title: L('跨设备云同步', 'Cloud Sync'),
        desc: L('对标库与风格卡一键云备份', 'Sync watchlists & style cards'),
      },
      {
        ic: PRO_PERK_SPIRITS.ai,
        title: L('官方 AI 写作额度', 'Hosted AI Quota'),
        desc: L('每日 100 次稳定出稿，免配 Key', '100 drafts/day, zero key setup'),
      },
      {
        ic: PRO_PERK_SPIRITS.packs,
        title: L('精选博主分身包', 'Curated Persona Packs'),
        desc: L('解锁官方分身包并支持持续更新', 'Official packs & priority updates'),
      },
    ];

    const payBadgesHtml = LANG === 'en'
      ? `<span class="pro-pay-badge is-logo-only" data-pay="visa" role="listitem" title="Visa" aria-label="Visa">${PRO_PAY_LOGOS.visa}</span>
         <span class="pro-pay-badge is-logo-only" data-pay="mastercard" role="listitem" title="Mastercard" aria-label="Mastercard">${PRO_PAY_LOGOS.mastercard}</span>
         <span class="pro-pay-badge" data-pay="apple-pay" role="listitem" title="Apple Pay" aria-label="Apple Pay">${PRO_PAY_LOGOS.apple}<span class="pro-pay-lbl">Pay</span></span>
         <span class="pro-pay-badge" data-pay="google-pay" role="listitem" title="Google Pay" aria-label="Google Pay">${PRO_PAY_LOGOS.google}<span class="pro-pay-lbl">Pay</span></span>`
      : `<span class="pro-pay-badge" data-pay="alipay" role="listitem" title="支付宝">${PRO_PAY_LOGOS.alipay}<span class="pro-pay-lbl">支付宝</span></span>
         <span class="pro-pay-badge" data-pay="wechat" role="listitem" title="微信支付">${PRO_PAY_LOGOS.wechat}<span class="pro-pay-lbl">微信</span></span>
         <span class="pro-pay-badge" data-pay="card" role="listitem" title="银行卡">${PRO_PAY_LOGOS.card}<span class="pro-pay-lbl">银行卡</span></span>`;

    const monthlyHref = `${pricingHref}?plan=monthly&checkout=1&source=extension`;
    const yearlyHref = `${pricingHref}?plan=yearly&checkout=1&source=extension`;
    const quarterlyHref = `${pricingHref}?plan=quarterly&checkout=1&source=extension`;

    const plansHtml = active ? '' : `<div class="pro-plans">
      <div class="pro-tiers">
        <a class="pro-tier" data-tier="monthly" href="${esc(monthlyHref)}" target="_blank" rel="noopener">
          <span class="pro-tier-name">${L('月度', 'Monthly')}</span>
          <span class="pro-tier-price">$9.99</span>
          <span class="pro-tier-sub">${L('/月 · 灵活', '/mo')}</span>
        </a>
        <a class="pro-tier is-featured" data-tier="yearly" href="${esc(yearlyHref)}" target="_blank" rel="noopener">
          <span class="pro-tier-badge">${L('最推荐 · 省2月', 'Best · Save 17%')}</span>
          <span class="pro-tier-name">${L('年度 Pro', 'Yearly')}</span>
          <span class="pro-tier-price">$99.99</span>
          <span class="pro-tier-save">${L('$8.33/月', '$8.33/mo')}</span>
          <span class="pro-tier-cta">${L('立即开通', 'Get Pro')}</span>
        </a>
        <a class="pro-tier" data-tier="quarterly" href="${esc(quarterlyHref)}" target="_blank" rel="noopener">
          <span class="pro-tier-name">${L('季度', 'Quarterly')}</span>
          <span class="pro-tier-price">$27.99</span>
          <span class="pro-tier-sub">${L('$9.33/月', '$9.33/mo')}</span>
        </a>
      </div>
      <div class="pro-trust">
        <div class="pro-pay-row" role="list" aria-label="${L('支持的支付方式', 'Supported payment methods')}">${payBadgesHtml}</div>
        <div class="pro-refund">${PRO_PAY_LOGOS.shield}<span>${L('7 天无理由退款', '7-day refund guarantee')}</span></div>
      </div>
    </div>`;

    const activeActionHtml = active
      ? `<div class="pro-card is-active" data-pro-card="active">
          <div class="pro-head">
            <div class="pro-title-row">
              <span class="pro-badge on">${PRO_MASCOT_MINI_SVG}<span>XGuru Pro · ${esc(planRaw)}</span></span>
              <span class="pro-meta">${esc(s.proEmail || '')}${endLabel ? ` · ${L('有效期至', 'Until')} ${esc(endLabel)}` : ''}</span>
            </div>
            <button type="button" class="pro-link-btn" data-act="pro-disconnect">${L('断开', 'Disconnect')}</button>
          </div>
          <div class="pro-sub">${ui && ui.proSyncing ? L('☁ 正在自动云同步…', '☁ Auto-syncing to cloud…') : (s.proSyncedAt ? L(`☁ 已自动云同步（${syncedLabel}）· 对标库与风格卡`, `☁ Auto cloud-synced (${syncedLabel})`) : L('☁ 自动云同步已开启 · 改动后将自动备份', '☁ Auto cloud sync on · backs up changes automatically'))}</div>
          <div class="pro-acts">
            <button type="button" class="pro-btn pri" data-act="pro-sync-push" ${ui && ui.proBusy ? 'disabled' : ''}>${L('云端备份', 'Backup Sync')}</button>
            <button type="button" class="pro-btn" data-act="pro-sync-pull" ${ui && ui.proBusy ? 'disabled' : ''}>${L('云端恢复', 'Restore')}</button>
            <button type="button" class="pro-btn" data-act="pro-open-packs">✦ ${L('官方分身包', 'Official Packs')}</button>
            <a class="pro-btn" href="${esc(accountHref)}" target="_blank" rel="noopener">${L('管理订阅 ↗', 'Billing ↗')}</a>
          </div>
          ${proNote ? `<div class="pro-note${proErr ? ' err' : ''}">${esc(proNote)}</div>` : ''}
        </div>`
      : '';

    return `<div class="pro-panel" data-pro-panel="1">
      <div class="set-head pro-nav-head">
        <button type="button" class="back-btn" data-act="pro-back">${ICONS.back}<span>${L('返回', 'Back')}</span></button>
        <span class="pro-badge${active ? ' on' : ''}">${active ? `XGuru Pro · ${esc(planRaw)}` : L('Free · 本地永久免费', 'Free · Local Forever')}</span>
      </div>
      <div class="pro-hero">
        <div class="pro-hero-mascot" aria-hidden="true">
          <span class="pro-hero-glow"></span>
          ${PRO_MASCOT_SVG}
        </div>
        <div class="pro-hero-title">${active ? L('XGuru Pro 会员已激活', 'XGuru Pro Active') : L('开通 XGuru 会员', 'Unlock XGuru Pro')}</div>
        <p class="pro-hero-sub">${L('本地永久免费 · 升级解锁云端与 AI 额度', 'Local stays free forever · Cloud & hosted AI')}</p>
      </div>
      <div class="pro-perks">
        ${perks.map((p) => `<div class="pro-perk">
          <span class="pro-perk-spirit" aria-hidden="true">${p.ic}</span>
          <div class="pro-perk-body">
            <b>${esc(p.title)}</b>
            <span>${esc(p.desc)}</span>
          </div>
        </div>`).join('')}
      </div>
      ${plansHtml}
      ${activeActionHtml}
    </div>`;
  }

  const CLOUD_ICON = '<svg class="pro-cloud-ic" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.5 19H7a4.5 4.5 0 0 1-.4-8.98A6 6 0 0 1 18.2 8.2 4 4 0 0 1 17.5 19Z"/></svg>';

  /* X Creator OS · 云端同步（自己的后端）：代替上游的 XGuru Pro。总开关开启时面板上不再出现 Pro 入口；关闭时与上游相同 */

  function renderCloudButton(ui) {
    const c = ui && ui.cloud;
    const title = !c ? L('云端同步：换电脑或重装后恢复设置', 'Cloud sync: restore your setup on any computer')
      : (c.error ? L('云端同步暂时连不上，点开查看', 'Cloud sync is offline, open for details') : L('云端同步已连接，点开查看', 'Cloud sync connected, open for details'));
    return `<button type="button" class="pro-head-btn xc-cloud-btn${c ? (c.error ? ' is-err' : ' is-pro') : ''}" data-act="cloud-sync" title="${title}" aria-label="${title}">${CLOUD_ICON}<span>${L('云同步', 'Sync')}</span></button>`;
  }

  function renderCloudStrip(m, ui) {
    const c = ui && ui.cloud;
    if (!c) return '';
    const wait = Number(c.pending) || 0;
    const txt = c.error
      ? L(`云端同步暂时连不上${wait ? `，${wait} 项改动已记在本机` : '，本机照常使用'}`, `Cloud sync offline${wait ? `, ${wait} changes saved locally` : ''}`)
      : (c.lastSyncAt ? L(`已同步到云端（${fmtAgo(c.lastSyncAt, m.now)}）`, `Synced to cloud (${fmtAgo(c.lastSyncAt, m.now)})`) : L('正在第一次同步…', 'First sync in progress…'));
    return `<button type="button" class="pro-cloud-strip${c.error ? ' is-err' : ''}" data-act="cloud-sync" title="${L('打开云端同步设置', 'Open cloud sync settings')}">${CLOUD_ICON}<span class="pro-cloud-txt">${esc(txt)}</span></button>`;
  }

  function renderProCloudStrip(m, ui) {
    if (xcosUiOn()) return renderCloudStrip(m, ui);
    const s = (m && m.settings) || {};
    if (!s.proActive) return '';
    const syncing = !!(ui && ui.proSyncing);
    const cloudIcon = CLOUD_ICON;
    let txt = '';
    if (syncing) {
      txt = L('正在自动云同步…', 'Auto-syncing to cloud…');
    } else if (s.proSyncedAt) {
      const ago = fmtAgo(Date.parse(s.proSyncedAt), m.now);
      txt = L(`已自动云同步（${ago}）`, `Auto cloud-synced (${ago})`);
    } else {
      txt = L('自动云同步已就绪', 'Auto cloud sync ready');
    }
    return `<button type="button" class="pro-cloud-strip${syncing ? ' is-syncing' : ''}" data-act="pro-panel" title="${L('查看云端备份与 Pro 权益', 'View cloud backup & Pro benefits')}">${cloudIcon}<span class="pro-cloud-txt">${esc(txt)}</span><span class="pro-cloud-tag">Pro</span></button>`;
  }

  function renderProFoot(m, ui) {
    const s = (m && m.settings) || {};
    if (s.proActive) return '';
    const proNote = (ui && ui.proNote) ? String(ui.proNote) : '';
    const proErr = !!(ui && ui.proErr);
    return `<div class="pro-activate-box pro-foot-pinned">
      <div class="pro-sub">${L('已订阅？输入 Pro Token 立即激活', 'Already Pro? Paste your token to activate')}</div>
      <div class="pro-token-row">
        <input type="password" class="set-inp pro-tok-inp" data-pro-token-inp="1" value="" placeholder="${L('粘贴 Pro Token (xgp_...)', 'Paste Pro Token (xgp_...)')}">
        <button type="button" class="pro-btn pri" data-act="pro-connect" ${ui && ui.proBusy ? 'disabled' : ''}>${ui && ui.proBusy ? L('激活中…', 'Activating…') : L('激活', 'Activate')}</button>
      </div>
      ${proNote ? `<div class="pro-note${proErr ? ' err' : ''}">${esc(proNote)}</div>` : ''}
    </div>`;
  }

  const FLAG_SVGS = {
    CN: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#DE2910"/><polygon points="6,4.2 6.8,6.6 9.3,6.6 7.3,8.1 8.1,10.5 6,9 3.9,10.5 4.7,8.1 2.7,6.6 5.2,6.6" fill="#FFDE00"/><circle cx="10.8" cy="4.2" r=".95" fill="#FFDE00"/><circle cx="12.2" cy="6.2" r=".95" fill="#FFDE00"/><circle cx="12.2" cy="8.7" r=".95" fill="#FFDE00"/><circle cx="10.8" cy="10.7" r=".95" fill="#FFDE00"/></svg>',
    US: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#B22234"/><path d="M0 3h24v2H0zm0 4h24v2H0zm0 4h24v2H0zm0 4h24v2H0zm0 4h24v2H0z" fill="#fff"/><rect width="12" height="13" fill="#3C3B6E"/><circle cx="3" cy="3" r=".9" fill="#fff"/><circle cx="6.2" cy="3" r=".9" fill="#fff"/><circle cx="9.4" cy="3" r=".9" fill="#fff"/><circle cx="4.6" cy="5.5" r=".9" fill="#fff"/><circle cx="7.8" cy="5.5" r=".9" fill="#fff"/><circle cx="3" cy="8" r=".9" fill="#fff"/><circle cx="6.2" cy="8" r=".9" fill="#fff"/><circle cx="9.4" cy="8" r=".9" fill="#fff"/><circle cx="4.6" cy="10.5" r=".9" fill="#fff"/><circle cx="7.8" cy="10.5" r=".9" fill="#fff"/></svg>',
    GB: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#012169"/><path d="M0 0L24 24M24 0L0 24" stroke="#fff" stroke-width="4.2"/><path d="M0 0L24 24M24 0L0 24" stroke="#C8102E" stroke-width="2"/><path d="M12 0v24M0 12h24" stroke="#fff" stroke-width="6.5"/><path d="M12 0v24M0 12h24" stroke="#C8102E" stroke-width="3.8"/></svg>',
    EU: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#003399"/><circle cx="12" cy="5" r="1.1" fill="#FFCC00"/><circle cx="15.5" cy="5.9" r="1.1" fill="#FFCC00"/><circle cx="18.1" cy="8.5" r="1.1" fill="#FFCC00"/><circle cx="19" cy="12" r="1.1" fill="#FFCC00"/><circle cx="18.1" cy="15.5" r="1.1" fill="#FFCC00"/><circle cx="15.5" cy="18.1" r="1.1" fill="#FFCC00"/><circle cx="12" cy="19" r="1.1" fill="#FFCC00"/><circle cx="8.5" cy="18.1" r="1.1" fill="#FFCC00"/><circle cx="5.9" cy="15.5" r="1.1" fill="#FFCC00"/><circle cx="5" cy="12" r="1.1" fill="#FFCC00"/><circle cx="5.9" cy="8.5" r="1.1" fill="#FFCC00"/><circle cx="8.5" cy="5.9" r="1.1" fill="#FFCC00"/></svg>',
    JP: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#fff"/><circle cx="12" cy="12" r="6" fill="#BC002D"/></svg>',
    KR: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#fff"/><path d="M12 7.2a4.8 4.8 0 0 1 0 9.6 2.4 2.4 0 0 1 0-4.8 2.4 2.4 0 0 0 0-4.8z" fill="#CD2E3A"/><path d="M12 16.8a4.8 4.8 0 0 1 0-9.6 2.4 2.4 0 0 0 0 4.8 2.4 2.4 0 0 1 0 4.8z" fill="#0047A0"/><path d="M4.2 7.2l2.4-2.4M5.4 8.4l2.4-2.4M17.4 4.8l2.4 2.4M16.2 6l2.4 2.4M4.2 16.8l2.4 2.4M5.4 15.6l2.4 2.4M17.4 19.2l2.4-2.4M16.2 18l2.4-2.4" stroke="#111" stroke-width="1.2" stroke-linecap="round"/></svg>',
    SG: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="12" fill="#EF3340"/><rect y="12" width="24" height="12" fill="#fff"/><circle cx="7.8" cy="6.2" r="3.4" fill="#fff"/><circle cx="9.2" cy="6.2" r="2.8" fill="#EF3340"/><circle cx="9.6" cy="4.3" r=".7" fill="#fff"/><circle cx="11.4" cy="5.5" r=".7" fill="#fff"/><circle cx="10.8" cy="7.6" r=".7" fill="#fff"/><circle cx="8.6" cy="7.6" r=".7" fill="#fff"/><circle cx="8.1" cy="5.5" r=".7" fill="#fff"/></svg>',
    HK: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#DE2910"/><g fill="#fff" transform="translate(12 12)"><ellipse cx="0" cy="-4.6" rx="1.6" ry="3.3"/><ellipse cx="0" cy="-4.6" rx="1.6" ry="3.3" transform="rotate(72)"/><ellipse cx="0" cy="-4.6" rx="1.6" ry="3.3" transform="rotate(144)"/><ellipse cx="0" cy="-4.6" rx="1.6" ry="3.3" transform="rotate(216)"/><ellipse cx="0" cy="-4.6" rx="1.6" ry="3.3" transform="rotate(288)"/></g></svg>',
    TW: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#FE0000"/><rect width="12.5" height="12.5" fill="#000095"/><circle cx="6.4" cy="6.4" r="3.3" fill="#fff"/><circle cx="6.4" cy="6.4" r="2.1" fill="#000095"/><circle cx="6.4" cy="6.4" r="1.5" fill="#fff"/></svg>',
    AU: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#00008B"/><rect width="11.5" height="11" fill="#012169"/><path d="M0 0l11.5 11M11.5 0L0 11" stroke="#fff" stroke-width="2.2"/><path d="M5.75 0v11M0 5.5h11.5" stroke="#fff" stroke-width="3.2"/><path d="M5.75 0v11M0 5.5h11.5" stroke="#E4002B" stroke-width="1.8"/><circle cx="6" cy="17.5" r="1.9" fill="#fff"/><circle cx="17.5" cy="6.5" r="1.2" fill="#fff"/><circle cx="20" cy="11.5" r="1.2" fill="#fff"/><circle cx="17" cy="14" r="1.2" fill="#fff"/><circle cx="18" cy="19" r="1.3" fill="#fff"/></svg>',
    AE: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" width="17.5" height="8" fill="#00732F"/><rect x="6.5" y="8" width="17.5" height="8" fill="#fff"/><rect x="6.5" y="16" width="17.5" height="8" fill="#111"/><rect width="7" height="24" fill="#FF0000"/></svg>',
    IN: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="8" fill="#FF9933"/><rect y="8" width="24" height="8" fill="#fff"/><rect y="16" width="24" height="8" fill="#138808"/><circle cx="12" cy="12" r="2.7" fill="none" stroke="#000080" stroke-width="1.3"/><circle cx="12" cy="12" r=".9" fill="#000080"/></svg>',
    CA: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="6" height="24" fill="#FF0000"/><rect x="6" width="12" height="24" fill="#fff"/><rect x="18" width="6" height="24" fill="#FF0000"/><path d="M12 6.5l1.3 2.8 2.4-.7-.7 2.2 2 .9-1.5 1.3.4 1.6-3.1-.5V17h-1.6v-2.9l-3.1.5.4-1.6L7 11.7l2-.9-.7-2.2 2.4.7z" fill="#FF0000"/></svg>',
    BR: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#009B3A"/><polygon points="12,3.5 21,12 12,20.5 3,12" fill="#FEDF00"/><circle cx="12" cy="12" r="4.3" fill="#002776"/><path d="M8.1 11.2c2.4-.9 5.5-.3 7.8 1.5" fill="none" stroke="#fff" stroke-width="1.1"/></svg>',
    KH: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#032EA1"/><rect y="6" width="24" height="12" fill="#E00025"/><path d="M5.5 16.2h13v1.1h-13zM7 13.4h10v2.8H7zM10.8 13.4V10L12 7.4l1.2 2.6v3.4zM7.7 13.4v-2.2l.9-1.6.9 1.6v2.2zM14.5 13.4v-2.2l.9-1.6.9 1.6v2.2z" fill="#fff"/></svg>',
    TH: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#A51931"/><rect y="4" width="24" height="16" fill="#F4F5F8"/><rect y="8" width="24" height="8" fill="#2D2A4A"/></svg>',
    VN: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#DA251D"/><polygon points="12,6 13.35,10.14 17.71,10.15 14.19,12.71 15.53,16.85 12,14.3 8.47,16.85 9.81,12.71 6.29,10.15 10.65,10.14" fill="#FFFF00"/></svg>',
    LA: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#CE1126"/><rect y="6" width="24" height="12" fill="#002868"/><circle cx="12" cy="12" r="4.4" fill="#fff"/></svg>',
    MM: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="8" fill="#FECB00"/><rect y="8" width="24" height="8" fill="#34B233"/><rect y="16" width="24" height="8" fill="#EA2839"/><polygon points="12,4.5 13.69,9.68 19.13,9.68 14.73,12.89 16.41,18.07 12,14.87 7.59,18.07 9.27,12.89 4.87,9.68 10.31,9.68" fill="#fff"/></svg>',
    MY: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#fff"/><path d="M0 0h24v1.71H0zm0 3.43h24v1.71H0zm0 3.43h24v1.71H0zm0 3.43h24v1.71H0zm0 3.43h24v1.71H0zm0 3.43h24v1.71H0zm0 3.43h24v1.71H0z" fill="#CC0001"/><rect width="12" height="13.71" fill="#010066"/><circle cx="5.2" cy="6.86" r="3.6" fill="#FFCC00"/><circle cx="6.3" cy="6.86" r="3" fill="#010066"/><polygon points="9.4,4.86 9.87,6.21 11.3,6.24 10.16,7.11 10.58,8.48 9.4,7.66 8.22,8.48 8.64,7.11 7.5,6.24 8.93,6.21" fill="#FFCC00"/></svg>',
    UTC: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#1d9bf0"/><circle cx="12" cy="12" r="7.2" fill="none" stroke="#fff" stroke-width="1.5"/><ellipse cx="12" cy="12" rx="3.4" ry="7.2" fill="none" stroke="#fff" stroke-width="1.3"/><path d="M4.8 12h14.4M6.5 8.5h11M6.5 15.5h11" fill="none" stroke="#fff" stroke-width="1.2"/></svg>',
  };

  function flagIconHtml(flagCode) {
    const svg = FLAG_SVGS[flagCode] || FLAG_SVGS.UTC;
    return `<span class="tz-flag-wrap" aria-hidden="true">${svg}</span>`;
  }

  function formatResetAt(resetAtMs, tz) {
    if (!Number.isFinite(resetAtMs) || resetAtMs <= 0) return '';
    const zone = tz || CUR_TZ;
    const dStr = todayStr(resetAtMs, zone);
    const hm = TZ && typeof TZ.fmtHM === 'function' ? TZ.fmtHM(resetAtMs, zone) : fmtTimeHM(resetAtMs, null, zone);
    return `${fmtDay(dStr)} ${hm}`;
  }

  function renderGrokQuotaBoxInner(m, ui) {
    const busy = !!(ui && ui.grokQuotaBusy);
    const q = m && m.grokQuota && Number.isFinite(Number(m.grokQuota.remainingPct)) ? m.grokQuota : null;
    if (q) {
      const rem = Math.max(0, Math.min(100, Math.round(Number(q.remainingPct))));
      const resetStr = formatResetAt(Number(q.resetAtMs), m.tz);
      const stateCls = rem === 0 ? ' is-empty' : (rem <= 15 ? ' is-low' : (rem <= 30 ? ' is-warn' : ''));
      const leftLabel = L(`本周剩余 <b>${rem}%</b>`, `<b>${rem}%</b> left this week`);
      const resetLabel = resetStr ? L(`${resetStr} 重置`, `Resets ${resetStr}`) : L('每周自动重置', 'Resets weekly');
      const warnNote = rem === 0
        ? `<div class="set-gq-hint is-low">${L('本周额度已用尽，建议切 Pro 云端或自定义 API', 'Weekly quota used up — switch to Pro Cloud or Custom API')}</div>`
        : (rem <= 15
          ? `<div class="set-gq-hint is-low">${L('余量偏低，可随时切换 Pro 云端或自定义 API', 'Running low — switch to Pro Cloud or Custom API anytime')}</div>`
          : '');
      return `<div class="set-gq-top">
          <span class="set-gq-left">${leftLabel}</span>
          <span class="set-gq-right">
            <span class="set-gq-reset">${esc(resetLabel)}</span>
            <button type="button" class="set-gq-refresh${busy ? ' is-busy' : ''}" data-act="refresh-grok-quota"${busy ? ' disabled' : ''} title="${L('刷新额度', 'Refresh quota')}" aria-label="${L('刷新额度', 'Refresh quota')}">↻</button>
          </span>
        </div>
        <div class="set-gq-bar${stateCls}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${rem}"><i style="width:${rem}%"></i></div>
        ${warnNote}`;
    }
    if (busy) {
      return `<div class="set-gq-empty"><span>${L('正在读取本周额度…', 'Checking weekly quota…')}</span></div>`;
    }
    return `<div class="set-gq-empty">
      <span>${L('暂未读取到本周额度，可正常使用免费额度', 'Weekly quota unavailable — free usage still works')}</span>
      <button type="button" class="link-btn" data-act="refresh-grok-quota">${L('刷新', 'Retry')}</button>
    </div>`;
  }

  /** X Creator OS 总开关已开启（安全策略已加载）；关闭时面板与上游相同 */
  function xcosUiOn() {
    const safety = root.XP && root.XP.safety;
    return Boolean(safety && typeof safety.isLoaded === 'function' && safety.isLoaded() && typeof safety.getConfig === 'function' && safety.getConfig().enabled);
  }

  /** X Creator OS：上游选中的引擎被安全策略关闭时改用 X Creator OS 的 AI 设置；在生成按钮旁写明引擎与发送范围 */
  function xcosEngineFor(settings) {
    const XD = root.XP && root.XP.xcosDraft;
    return XD && typeof XD.currentEngine === 'function' ? XD.currentEngine(settings, root.XP.safety) : null;
  }

  /*
   * 「AI 引擎」说明默认折叠为一行（引擎与调用方式），点「发送范围」展开完整说明；展开状态只在本页内存中记住，所有说明共用。
   * 提示类说明（手动转交、AI 已关闭、X Creator OS 未开启）与专门的确认页（爆款公式、评论区巡检召唤页）始终展开。
   * 折叠时完整说明仍在 DOM 中（hidden），读屏可通过按钮的 aria-expanded 得知。
   */
  let XCOS_NOTE_OPEN = false;
  function setXcosNoteOpen(open) { XCOS_NOTE_OPEN = Boolean(open); }
  function isXcosNoteOpen() { return XCOS_NOTE_OPEN; }

  function xcosNoteHtml({ label, scope, warn, full, engAttr, coarse }) {
    const head = `${L('AI 引擎：', 'AI engine: ')}${label}`;
    const attrs = `data-xcos-engine="${esc(engAttr)}"${coarse ? ' data-xcos-coarse="1"' : ''}`;
    if (warn || full) {
      return `<div class="cp-xcos-note${warn ? ' warn' : ''}" ${attrs}><b>${esc(head)}</b><span>${esc(scope)}</span></div>`;
    }
    const open = XCOS_NOTE_OPEN;
    const more = open ? L('收起', 'Hide') : L('发送范围', 'What is sent');
    return `<div class="cp-xcos-note fold${open ? ' open' : ''}" ${attrs}><button type="button" class="cp-xn-sum" data-act="xcos-note-toggle" aria-expanded="${open ? 'true' : 'false'}" title="${esc(open ? L('收起发送范围说明', 'Hide details') : L('展开：点击生成后发送哪些内容、发给谁', 'Show what is sent and to whom'))}"><b>${esc(head)}</b><span class="cp-xn-more">${esc(more)}<svg class="cp-xn-chev" viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></span></button><span class="cp-xn-body"${open ? '' : ' hidden'}>${esc(scope)}</span></div>`;
  }

  /** kind：'post' | 'reply' | 'breakdown' | 'replyGuard'（extra 为 { windowHours, batchLimit }）| 'styleCard'（extra 为 { handle, hasPosts, redo }）| 'topFormula'（extra 为 { count, rangeDays, article, reply }）；opts.full 为真时不折叠 */
  function renderCopilotXcosEngineNote(m, kind, extra, opts) {
    const eng = xcosEngineFor(m && m.settings);
    if (!eng || eng.id !== 'xcos') return '';
    const XD = root.XP.xcosDraft;
    const warn = eng.mode === 'manual' || !eng.aiEnabled;
    return xcosNoteHtml({ label: eng.label, scope: XD.sendScopeText(eng, kind, extra), warn, full: Boolean(opts && opts.full), engAttr: eng.mode });
  }

  /* ---------- X Creator OS · 粗鄙流（docs/COARSE_SATIRE_SPEC.md）：写稿面板里的风格卡片、选项、结果与迭代 ---------- */

  function coarseApi() {
    return root.XP && root.XP.xcosCoarse;
  }

  function renderCoarseChip(on) {
    const XC = coarseApi();
    const t = XC.TEMPLATE;
    const lb = LANG === 'en' ? t.en : t.zh;
    const tip = LANG === 'en' ? t.descEn : t.descZh;
    const ic = copilotTplIconUrl(t);
    return `<button type="button" class="cp-tpl coarse${on ? ' on' : ''}" data-act="copilot-tpl" data-v="${esc(t.id)}" aria-pressed="${on ? 'true' : 'false'}" title="${esc(tip)}">${ic ? `<img class="cp-tpl-ic" src="${esc(ic)}" alt="" aria-hidden="true">` : ''}<span class="cp-tpl-lb">${esc(lb)}</span></button>`;
  }

  /** 强度（自动 / L1–L5）、输出模式、语言；改动后出现「重新生成」提示，不自动调用（V3.1 起没有「自动判断」风格） */
  /** outLang：写稿面板「语言」一行的数据（xcos-draft.js outputLanguageChoices），只取默认项的文字放到「跟随原推」上 */
  function renderCoarseOptions(opts, busy, outLang) {
    const XC = coarseApi();
    const dis = busy ? ' disabled' : '';
    const autoOpt = outLang && Array.isArray(outLang.options) ? outLang.options.find((o) => o && o.v === 'auto') : null;
    const seg = (key, label, items, cur) => `<div class="cp-co-seg" role="group" aria-label="${esc(label)}"><span class="cp-co-k">${esc(label)}</span>${items.map(([val, lb, tip]) => {
      const on = String(cur) === String(val);
      return `<button type="button" class="cp-co-opt${on ? ' on' : ''}" data-act="coarse-opt" data-k="${key}" data-v="${esc(String(val))}" aria-pressed="${on ? 'true' : 'false'}" title="${esc(tip)}"${dis}>${esc(lb)}</button>`;
    }).join('')}</div>`;
    return `<div class="cp-coarse-opts">
      ${seg('intensity', L('强度', 'Level'), [
        ['auto', L('自动', 'Auto'), L('按题材决定：一般优先 L3，专业主题可适度降低', 'Decided by topic; L3 by default')],
        ...XC.LEVELS.map((n) => [n, `L${n}`, `L${n} ${XC.LEVEL_LABELS[n]}：${XC.LEVEL_DESC[n]}`]),
      ], opts.intensity)}
      ${seg('mode', L('输出', 'Output'), [
        ['draft', L('最佳单稿', 'Best draft'), L('只写一条最好的', 'One best draft')],
        ['angles', L('分析角度', 'Angles'), L('只给 3–5 个角度和推荐理由，选定后再写稿', '3–5 angles first; draft after you pick one')],
        ['variants', L('多版本', 'Variants'), L('2–4 个在角度或强度上不同的版本', '2–4 distinct versions')],
      ], opts.mode)}
      ${seg('lang', L('语言', 'Lang'), [
        ['auto',
          autoOpt && autoOpt.label ? autoOpt.label : L('跟随原推', 'Source'),
          autoOpt && autoOpt.title ? autoOpt.title : L('默认：与原推（回复时为要回复的推文）相同的语言；没有原推时用账号战略的主要语言。中文按账号战略的繁简；思路方向里写明其他语言时以你为准', 'Default: same language as the source post (or the post you reply to); account language when there is none')],
        ['zh-Hant', '繁體', L('繁体中文', 'Traditional Chinese')],
        ['zh-Hans', '简体', L('简体中文', 'Simplified Chinese')],
      ], opts.lang)}
    </div>`;
  }

  function coarseHeadline(o) {
    const at = o.author ? ` @${String(o.author).replace(/^@+/, '')}` : '';
    if (o.isPreGen) {
      return o.isReplyMode
        ? L(`用粗鄙流回复${at}：按所选强度直接起草`, `Coarse Satire reply${at}: drafted at the level you pick`)
        : L('粗鄙流：按所选强度直接起草', 'Coarse Satire: drafted at the level you pick');
    }
    if (o.loading) return o.opts && o.opts.mode === 'angles' ? L('正在分析切入角度：', 'Finding angles:') : L('正在按粗鄙流规范起草：', 'Drafting in Coarse Satire:');
    const res = o.res;
    if (!res) return '';
    if (!o.hasItems && Array.isArray(res.angles) && res.angles.length) return L('可以从这几个角度切入，选一个直接写稿：', 'Pick an angle to draft:');
    if (Array.isArray(res.variants) && res.variants.length) return L(`粗鄙流 ${res.variants.length} 个版本，待你审核：`, `${res.variants.length} Coarse Satire versions for review:`);
    return L(`粗鄙流草稿${res.intensity ? ` · L${res.intensity}` : ''}，待你审核：`, `Coarse Satire draft${res.intensity ? ` · L${res.intensity}` : ''} for review:`);
  }

  function coarseCardTag(i, total, label) {
    const base = total > 1 ? L(`版本 ${i + 1}`, `Version ${i + 1}`) : L('粗鄙流', 'Coarse');
    return label ? `${base} · ${label}` : base;
  }

  function coarsePills(res, withIntensity) {
    const XC = coarseApi();
    const pills = [];
    if (withIntensity && res.intensity) pills.push(`<span class="cp-co-pill">${esc(L(`实际强度 L${res.intensity}`, `Level L${res.intensity}`))}</span>`);
    if (res.qualityScore != null) pills.push(`<span class="cp-co-pill" title="${esc(L('模型按规范 100 分量表的自评，只是启发式，不代表流量预测', 'Self-rated by the model; heuristic, not a traffic forecast'))}">${esc(L(`质量自评 ${res.qualityScore}/100`, `Self-rated ${res.qualityScore}/100`))}</span>`);
    pills.push(`<span class="cp-co-pill ver" title="${esc(L('提示词版本', 'Prompt version'))}">${esc(res.promptVersion || XC.PROMPT_VERSION)}</span>`);
    return pills.join('');
  }

  function coarseFacts(res) {
    const notes = Array.isArray(res.factCheckNotes) ? res.factCheckNotes : [];
    if (!notes.length) return '';
    return `<div class="cp-co-facts"><b>${esc(L('待核实（发布前请自行核对）', 'Check before posting'))}</b><ul>${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>`;
  }

  /** 草稿下方的分析元数据：与正文分开显示，不会填入 X */
  function renderCoarseMeta(res) {
    const single = !(Array.isArray(res.variants) && res.variants.length);
    return `<div class="cp-co-meta" data-coarse-meta="1">
      <div class="cp-co-pills">${coarsePills(res, single)}</div>
      <div class="cp-co-sep">${esc(L('以上评分与说明只在这里显示，不会填入 X', 'Scores and notes stay here and are never filled into X'))}</div>
      ${coarseFacts(res)}
    </div>`;
  }

  /** 在当前选中的草稿（含你的修改）上迭代：保留观点与场景，增强反差与幽默 */
  function renderCoarseRevise(co, busy) {
    const XC = coarseApi();
    const dis = busy ? ' disabled' : '';
    const revVal = String((co && co.revInput) || '');
    return `<div class="cp-co-rev">
      <div class="cp-co-rev-chips"><span class="cp-co-k">${esc(L('在当前稿上迭代', 'Iterate'))}</span>${XC.REVISIONS.map((r) => `<button type="button" class="cp-co-opt" data-act="coarse-revise" data-v="${esc(r.id)}" title="${esc(L('保留原稿观点与场景，增强意外联想、反差与讽刺精度，不只是加脏话', 'Keeps the point; sharpens contrast'))}"${dis}>${esc(r.zh)}</button>`).join('')}</div>
      <div class="cp-co-rev-row">
        <input type="text" class="cp-coarse-rev-inp" maxlength="${XC.LIMITS.revision}" value="${esc(revVal)}" placeholder="${esc(L('其他修改要求，如：换成职场视角、结尾再狠一点', 'Other edits, e.g. sharper ending'))}">
        <button type="button" class="chip-xs" data-act="coarse-revise" data-v="custom"${busy || !revVal.trim() ? ' disabled' : ''}>${esc(L('按要求改', 'Revise'))}</button>
      </div>
      ${co && co.anglesResult ? `<button type="button" class="cp-mute-act cp-co-back" data-act="coarse-angles-back"${dis}>${esc(L('← 回到角度列表', '← Back to angles'))}</button>` : ''}
    </div>`;
  }

  function renderCoarseAngles(res, busy) {
    const norm = (x) => String(x || '').replace(/\s+/g, '').toLowerCase();
    const pick = norm(res.selectedAngle);
    const dis = busy ? ' disabled' : '';
    return `<div class="cp-co-angles">
      ${res.angles.map((a, i) => {
        const t = norm(a.title);
        const rec = Boolean(pick && t && (t === pick || pick.includes(t) || t.includes(pick)));
        return `<div class="cp-co-angle${rec ? ' rec' : ''}">
          <div class="cp-co-a-h"><span class="cp-co-a-n">${i + 1}</span><span class="cp-co-a-t">${esc(a.title)}</span>${rec ? `<span class="cp-co-a-rec">${esc(L('推荐', 'Pick'))}</span>` : ''}</div>
          ${a.rationale ? `<div class="cp-co-a-r">${esc(a.rationale)}</div>` : ''}
          <div class="cp-co-a-act"><button type="button" class="chip-xs pri" data-act="coarse-angle" data-v="${i}"${dis}>${esc(L('用这个角度写', 'Draft this'))}</button></div>
        </div>`;
      }).join('')}
    </div>
    <div class="cp-co-meta"><div class="cp-co-pills">${coarsePills(res, false)}</div>${coarseFacts(res)}</div>`;
  }

  /** 粗鄙流只经 X Creator OS 的 AI 设置生成：在生成按钮旁写明引擎与发送范围 */
  function renderCoarseEngineNote(isReply) {
    const XC = coarseApi();
    if (!XC) return '';
    const eng = XC.currentEngine(root.XP.safety);
    const on = eng.id === 'xcos';
    const warn = !on || eng.mode === 'manual' || !eng.aiEnabled;
    const label = on ? eng.label : L('X Creator OS（未开启）', 'X Creator OS (off)');
    return xcosNoteHtml({ label, scope: XC.sendScopeText(eng, isReply ? 'reply' : 'original'), warn, engAttr: on ? eng.mode : 'off', coarse: true });
  }

  function renderCopilotGrokQuotaNotice(m) {
    if (!m || !m.settings) return '';
    const provider = m.settings.aiProvider === 'openai-compatible'
      ? 'openai-compatible'
      : (m.settings.aiProvider === 'xguru-pro' ? 'xguru-pro' : 'x-grok');
    if (provider !== 'x-grok') return '';
    const q = m.grokQuota;
    if (!q || !Number.isFinite(Number(q.remainingPct))) return '';
    const rem = Math.max(0, Math.min(100, Math.round(Number(q.remainingPct))));
    if (rem > 15) return '';
    if (q.resetAtMs && Number.isFinite(Number(q.resetAtMs)) && Number(q.resetAtMs) <= m.now) return '';
    const resetStr = formatResetAt(Number(q.resetAtMs), m.tz);
    const resetPart = resetStr ? L(`（${resetStr} 重置）`, ` (resets ${resetStr})`) : '';
    const text = rem === 0
      ? L(`Grok 本周额度已用尽${resetPart}`, `Grok weekly quota used up${resetPart}`)
      : L(`Grok 本周仅剩 ${rem}%${resetPart}`, `Grok ${rem}% left this week${resetPart}`);
    return `<div class="cp-quota-warn${rem === 0 ? ' is-empty' : ''}" data-copilot-quota-warn="1">
      <span class="cp-quota-txt">${esc(text)}</span>
      <button type="button" class="cp-quota-act" data-act="copilot-open-ai-settings">${L('切换模型', 'Switch AI')}</button>
    </div>`;
  }

  function renderTimezonePicker(settingVal, lang, now) {
    const curVal = (typeof settingVal === 'string' && settingVal.trim() && settingVal.trim() !== 'auto' && TZ && TZ.isValidTimezone(settingVal.trim()))
      ? settingVal.trim()
      : 'auto';
    const isAuto = curVal === 'auto';
    const autoId = TZ ? TZ.defaultTimezoneForBrowser(undefined, lang) : (lang === 'en' ? 'America/New_York' : 'Asia/Shanghai');
    const getMeta = (id) => (TZ && typeof TZ.getOptionMeta === 'function'
      ? TZ.getOptionMeta(id, lang, now)
      : { id, flag: 'UTC', city: id, region: '', offset: 'UTC', searchText: id.toLowerCase() });

    const activeMeta = getMeta(isAuto ? autoId : curVal);
    const autoMeta = getMeta(autoId);
    const presets = TZ && Array.isArray(TZ.TIMEZONE_OPTIONS) ? TZ.TIMEZONE_OPTIONS.slice() : [];
    if (!isAuto && !presets.some((p) => p.id === curVal)) {
      presets.unshift({ id: curVal });
    }

    const renderRow = (val, meta, selected, rowAuto) => {
      const tag = rowAuto ? `<span class="tz-tag">${L('默认', 'Auto')}</span>` : (meta.region ? `<span class="tz-reg">${esc(meta.region)}</span>` : '');
      return `<button type="button" class="tz-opt${selected ? ' on' : ''}" role="option" aria-selected="${selected ? 'true' : 'false'}" data-act="tz-pick" data-v="${esc(val)}" data-tz-id="${esc(meta.id)}" data-tz-flag="${esc(meta.flag)}" data-tz-city="${esc(meta.city)}" data-tz-reg="${esc(meta.region)}" data-tz-off="${esc(meta.offset)}" data-tz-is-auto="${rowAuto ? '1' : '0'}">
        ${flagIconHtml(meta.flag)}
        <span class="tz-opt-main">
          <span class="tz-opt-city">${esc(meta.city)}</span>
          ${tag}
        </span>
        <span class="tz-offset">${esc(meta.offset)}</span>
      </button>`;
    };

    const optionsHtml = [
      renderRow('auto', autoMeta, isAuto, true),
      ...presets.map((p) => renderRow(p.id, getMeta(p.id), !isAuto && curVal === p.id, false)),
    ].join('');

    const triggerSub = isAuto
      ? `<span class="tz-tag">${L('默认', 'Auto')}</span>`
      : (activeMeta.region ? `<span class="tz-reg">${esc(activeMeta.region)}</span>` : '');

    return `<div class="tz-picker" data-set-select="timezone" data-val="${esc(curVal)}">
      <button type="button" class="tz-trigger" data-act="tz-toggle" aria-haspopup="listbox" aria-expanded="false">
        <span class="tz-trig-flag" data-tz-trig-flag="1">${flagIconHtml(activeMeta.flag)}</span>
        <span class="tz-trig-main">
          <span class="tz-trig-city" data-tz-trig-city="1">${esc(activeMeta.city)}</span>
          <span class="tz-trig-sub" data-tz-trig-sub="1">${triggerSub}</span>
        </span>
        <span class="tz-offset" data-tz-trig-off="1">${esc(activeMeta.offset)}</span>
        <svg class="tz-chev" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
      </button>
      <div class="tz-pop hidden" data-tz-pop="1" role="listbox" aria-label="${L('选择时区', 'Select time zone')}">
        <div class="tz-search-wrap">
          <svg class="tz-search-ic" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
          <input type="text" class="tz-search-inp" data-tz-search="1" placeholder="${L('搜索城市、地区或 UTC+8…', 'Search city, region, or UTC-5…')}" autocomplete="off" spellcheck="false">
        </div>
        <div class="tz-list" data-tz-list="1">
          ${optionsHtml}
          <div class="tz-empty hidden" data-tz-empty="1">${L('未找到匹配时区', 'No matching time zone')}</div>
        </div>
      </div>
    </div>`;
  }

  function renderSettings(m, ui) {
    const s = m.settings;
    const embedSidebar = s.embedSidebar !== false;
    const lang = s.lang === 'zh' || s.lang === 'en' ? s.lang : 'auto';
    const exportDone = !!(ui && ui.exportNote);
    const setTab = (ui && ui.settingsTab === 'spirit') ? 'spirit' : 'general';
    const autoPeekEnabled = s.copilotAutoPeek !== false;
    const autoPeekMutedToday = autoPeekEnabled && !!m.copilotIsMuted;
    const autoPeekOn = autoPeekEnabled && !autoPeekMutedToday;
    const feedBtnOn = s.copilotFeedBtn !== false;
    const velBadgeOn = s.feedVelocityBadge !== false;
    const isLowFreq = s.copilotPeekFreq === 'low';
    const muteUntilLabel = autoPeekMutedToday ? fmtMuteUntil(m.copilotMutedUntil, m.now) : '';
    const autoPeekHintHtml = autoPeekMutedToday
      ? `<span class="set-toggle-hint muted" data-peek-hint="1">${esc(L(`已免打扰至 ${muteUntilLabel}，开启后立即恢复`, `Muted until ${muteUntilLabel} — turn on to resume`))}</span>`
      : (autoPeekOn
        ? (isLowFreq
          ? `<span class="set-toggle-hint" data-peek-hint="1">${L('已调低频次（每天最多 1 次，仅大爆点提醒）', 'Low frequency (max 1/day, major hits only)')}</span>`
          : `<span class="set-toggle-hint" data-peek-hint="1">${L('发现高匹配热点时主动探头递稿', 'Pop up with drafts on matching hot posts')}</span>`)
        : `<span class="set-toggle-hint" data-peek-hint="1">${L('已关闭自动弹出，仍可从热点或推文旁打开', 'Auto-pop off — still available from Hot or tweets')}</span>`);
    const rgAutoEnabled = s.replyGuardAutoPeek !== false;
    const rgMuted = rgAutoEnabled && !!m.replyGuardIsMuted;
    const rgAutoOn = rgAutoEnabled && !rgMuted;
    const isLowRgFreq = s.replyGuardPeekFreq === 'low';
    const rgMuteLabel = rgMuted ? fmtMuteUntil(m.replyGuardMutedUntil, m.now) : '';
    const rgHintHtml = rgMuted
      ? `<span class="set-toggle-hint muted" data-rg-hint="1">${esc(L(`已免打扰至 ${rgMuteLabel}，开启后立即恢复`, `Paused until ${rgMuteLabel} — turn on to resume`))}</span>`
      : (rgAutoOn
        ? (isLowRgFreq
          ? `<span class="set-toggle-hint" data-rg-hint="1">${L('已调低巡检频率（每天最多 1 批）', 'Low scan frequency (max 1 batch/day)')}</span>`
          : `<span class="set-toggle-hint" data-rg-hint="1">${L('发现未回复新评论时批量起草并提醒审查', 'Scan unreplied comments & prepare batch drafts')}</span>`)
        : `<span class="set-toggle-hint" data-rg-hint="1">${L('已关闭自动巡检，仍可从顶栏随时手动开启审查', 'Auto-scan off — still available from the header button')}</span>`);
    return `<div class="settings">
      <div class="set-head">
        <button type="button" class="back-btn" data-act="settings-back">${ICONS.back}<span>${L('返回', 'Back')}</span></button>
      </div>
      <div class="set-tabs segs" role="tablist" aria-label="${L('设置分类', 'Settings category')}">
        <button type="button" class="seg set-tab${setTab === 'general' ? ' on' : ''}" role="tab" aria-selected="${setTab === 'general' ? 'true' : 'false'}" data-act="settings-tab" data-v="general">${ICONS.tabGeneral}<span>${L('通用设置', 'General')}</span></button>
        <button type="button" class="seg set-tab${setTab === 'spirit' ? ' on' : ''}" role="tab" aria-selected="${setTab === 'spirit' ? 'true' : 'false'}" data-act="settings-tab" data-v="spirit">${ICONS.sparkle}<span>${L('小精灵设置', 'AI Spirit')}</span></button>
      </div>
      <div class="set-pane${setTab === 'general' ? '' : ' hidden'}" data-set-pane="general">
        <div class="set-group">
          <div class="set-field">
            <div class="set-lbl">${L('面板显示方式', 'Panel position')}</div>
            <div class="mode-grid" data-set-mode="embedSidebar" data-val="${embedSidebar ? 'sidebar' : 'float'}">
              <button type="button" class="mode-card${embedSidebar ? ' on' : ''}" data-act="set-mode" data-v="sidebar">
                ${MODE_SVGS.sidebar}
                <span class="mode-name">${L('嵌入右侧栏', 'In sidebar')}</span>
                <span class="mode-desc">${L('融入页面，不遮挡内容', 'Blends in, never covers content')}</span>
              </button>
              <button type="button" class="mode-card${!embedSidebar ? ' on' : ''}" data-act="set-mode" data-v="float">
                ${MODE_SVGS.float}
                <span class="mode-name">${L('悬浮弹窗', 'Floating')}</span>
                <span class="mode-desc">${L('右下角悬浮，自由拖动', 'Bottom-right, draggable')}</span>
              </button>
            </div>
          </div>
          <div class="set-field">
            <div class="set-lbl">${L('语言', 'Language')}</div>
            <div class="segs lang-segs" data-set-choice="lang" data-val="${esc(lang)}">
              ${[['auto', L('跟随浏览器', 'Auto')], ['zh', '简体中文'], ['en', 'English']].map(([v, n]) => `<button type="button" class="seg${lang === v ? ' on' : ''}" data-act="set-choice" data-v="${v}">${n}</button>`).join('')}
            </div>
          </div>
          <div class="set-field">
            <div class="set-lbl">${L('统计时区', 'Time zone')}</div>
            ${renderTimezonePicker(s.timezone, LANG, m.now)}
            <div class="set-hint">${L('用于今日实时、发帖时段与每日重置', 'Used for today stats, posting hours & daily resets')}</div>
          </div>
          <div class="set-toggle-list set-gen-toggles">
            <label class="set-toggle-row">
              <div class="set-toggle-info">
                <span class="set-toggle-title">${L('推文流速徽章', 'Tweet velocity badge')}</span>
                <span class="set-toggle-hint">${L('在推文旁显示实时曝光流速与小精灵爆款拆解', 'Show live views/h badge & Spirit breakdown on tweets')}</span>
              </div>
              <span class="switch">
                <input type="checkbox" data-set-bool="feedVelocityBadge"${velBadgeOn ? ' checked' : ''}>
                <span class="slider"></span>
              </span>
            </label>
            <div class="set-vel-stage" aria-hidden="true">
              <div class="set-vel-mock">
                <span class="set-vel-ava"></span>
                <div class="set-vel-body">
                  <div class="set-vel-head">
                    <span class="set-vel-bar w-name"></span>
                    <span class="set-vel-bar w-meta"></span>
                    <span class="set-vel-slot">
                      <span class="vel-pill vel-rising set-vel-live">${VELOCITY_MASCOT_SVGS.surging}<span class="xguru-vel-num">2.8k/h</span></span>
                      <span class="set-vel-dots"><i></i><i></i><i></i></span>
                    </span>
                  </div>
                  <div class="set-vel-lines">
                    <span class="set-vel-bar w-l1"></span>
                    <span class="set-vel-bar w-l2"></span>
                  </div>
                  <div class="set-vel-acts">
                    <span class="set-vel-act"></span>
                    <span class="set-vel-act"></span>
                    <span class="set-vel-act"></span>
                    <span class="set-vel-act"></span>
                  </div>
                </div>
              </div>
              <div class="set-vel-tiers">
                <span class="vel-pill vel-calm">${VELOCITY_MASCOT_SVGS.sprout}<span class="xguru-vel-num">&lt;1k/h</span></span>
                <span class="vel-pill vel-rising">${VELOCITY_MASCOT_SVGS.surging}<span class="xguru-vel-num">1k–10k/h</span></span>
                <span class="vel-pill vel-hot">${VELOCITY_MASCOT_SVGS.viral}<span class="xguru-vel-num">10k+/h</span></span>
              </div>
            </div>
          </div>
        </div>
        <div class="set-cards">
          <button type="button" class="diag-card${exportDone ? ' done' : ''}" data-act="export-log">
            <span class="diag-ic" aria-hidden="true">${ICONS.log}</span>
            <span class="diag-txt">
              <b>${L('导出日志', 'Export log')}</b>
              <span>${exportDone ? esc(ui.exportNote) : L('仅含状态，不含隐私', 'No private data')}</span>
            </span>
            <span class="diag-go">${exportDone ? L('已导出 ✓', 'Exported ✓') : L('导出 JSON', 'Export JSON')}</span>
          </button>
          <a class="rate-card" href="${esc(reviewUrl())}" target="_blank" rel="noopener">
            <span class="rate-stars" aria-hidden="true">★★★★★</span>
            <span class="rate-txt">
              <b>${L('给个五星好评', 'Leave a review')}</b>
              <span>${L('支持作者持续更新', 'Support future updates')}</span>
            </span>
            <span class="rate-go">${L('去评价 →', 'Review →')}</span>
          </a>
        </div>
      </div>
      <div class="set-pane${setTab === 'spirit' ? '' : ' hidden'}" data-set-pane="spirit">
        <div class="set-group">
          <div class="set-persona-box">
            <div class="set-persona-head">
              <span class="set-mascot" aria-hidden="true">${MASCOT_CLOUD_SVG}</span>
              <div class="set-persona-meta">
                <div class="set-subhead">
                  <span>${L('小精灵设定', 'Spirit instructions')}</span>
                </div>
                <div class="set-hint">${L('创作小精灵将严格遵循自定义的创作设定要求', 'The writing spirit strictly follows your custom style instructions')}</div>
              </div>
            </div>
            <textarea class="set-textarea" rows="3" maxlength="2000" data-set-textarea="copilotPersona" placeholder="${L('例如：口语化短句、每段不超过 2 句、少用破折号、多讲实操细节、结尾加一句开放提问…', 'e.g. Short conversational sentences, max 2 lines per paragraph, concrete takeaways, end with a question…')}">${esc(s.copilotPersona || '')}</textarea>
          </div>
          <div class="set-toggle-list">
            <label class="set-toggle-row">
              <div class="set-toggle-info">
                <span class="set-toggle-title">${L('小精灵自动弹出', 'Auto-show Spirit')}</span>
                ${autoPeekHintHtml}
              </div>
              <span class="switch">
                <input type="checkbox" data-set-bool="copilotAutoPeek"${autoPeekOn ? ' checked' : ''}${autoPeekMutedToday ? ' data-was-muted="1"' : ''}>
                <span class="slider"></span>
              </span>
            </label>
            ${autoPeekOn && isLowFreq ? `<div class="set-freq-bar"><span>${L('当前为低打扰频率', 'Low-frequency mode active')}</span><button type="button" class="link-btn" data-act="set-peek-freq-normal">${L('恢复正常频率', 'Restore normal')}</button></div>` : ''}
            <label class="set-toggle-row">
              <div class="set-toggle-info">
                <span class="set-toggle-title">${L('推文旁快捷入口', 'Tweet action buttons')}</span>
                <span class="set-toggle-hint">${L('在推文和评论旁显示「帮我写稿 / 评价」', 'Show Draft / Reply buttons on tweets')}</span>
              </div>
              <span class="switch">
                <input type="checkbox" data-set-bool="copilotFeedBtn"${feedBtnOn ? ' checked' : ''}>
                <span class="slider"></span>
              </span>
            </label>
            <div class="set-toggle-row">
              <div class="set-toggle-info">
                <div class="set-toggle-head">
                  <span class="set-toggle-title">${L('评论区自动巡检', 'Auto-scan comments')}</span>
                  <button type="button" class="set-more-link" data-act="rg-settings-open">${L('更多设置', 'More settings')}</button>
                </div>
                ${rgHintHtml}
              </div>
              <label class="switch">
                <input type="checkbox" data-set-bool="replyGuardAutoPeek"${rgAutoOn ? ' checked' : ''}${rgMuted ? ' data-was-muted="1"' : ''}>
                <span class="slider"></span>
              </label>
            </div>
            ${rgAutoOn && isLowRgFreq ? `<div class="set-freq-bar"><span>${L('当前为低打扰巡检频率', 'Low-frequency patrol active')}</span><button type="button" class="link-btn" data-act="set-rg-freq-normal">${L('恢复正常频率', 'Restore normal')}</button></div>` : ''}
          </div>
          <div class="set-field">
            <div class="set-lbl-head">
              <div class="set-lbl">${L('AI 模型 · 全局大脑', 'Global AI Brain')}</div>
              <span class="set-lbl-sub">${L('写稿、拆解、公式与评论巡检共用', 'Shared by drafting, breakdowns & patrol')}</span>
            </div>
            <div class="ai-engine-grid${xcosUiOn() ? ' is-two' : ''}" data-set-choice="aiProvider" data-val="${esc(s.aiProvider === 'openai-compatible' ? 'openai-compatible' : (s.aiProvider === 'xguru-pro' ? 'xguru-pro' : 'x-grok'))}">
              <button type="button" class="ai-engine-card${s.aiProvider !== 'openai-compatible' && s.aiProvider !== 'xguru-pro' ? ' on' : ''}" data-act="set-choice" data-v="x-grok">
                <span class="ai-eng-art" aria-hidden="true">${AI_ENGINE_SPIRITS.grok}</span>
                <span class="ai-eng-name">X Grok</span>
                <span class="ai-eng-sub is-free">${L('免费', 'Free')}</span>
              </button>
              ${xcosUiOn() ? '' : `<button type="button" class="ai-engine-card${s.aiProvider === 'xguru-pro' ? ' on' : ''}" data-act="set-choice" data-v="xguru-pro">
                <span class="ai-eng-art" aria-hidden="true">${AI_ENGINE_SPIRITS.pro}</span>
                <span class="ai-eng-name">${L('Pro 云端', 'Pro Cloud')}</span>
                <span class="ai-eng-sub is-pro">${L('官方托管', 'Hosted')}</span>
              </button>`}
              <button type="button" class="ai-engine-card${s.aiProvider === 'openai-compatible' ? ' on' : ''}" data-act="set-choice" data-v="openai-compatible">
                <span class="ai-eng-art" aria-hidden="true">${AI_ENGINE_SPIRITS.custom}</span>
                <span class="ai-eng-name">${L('自定义 API', 'Custom API')}</span>
                <span class="ai-eng-sub">${L('自带 Key', 'BYO Key')}</span>
              </button>
            </div>
            ${(() => {
              const engFor = (p) => xcosEngineFor(Object.assign({}, s, { aiProvider: p }));
              const eng = [engFor('x-grok'), engFor('xguru-pro')].find((e) => e && e.id === 'xcos');
              if (!eng) return '';
              const cur = xcosEngineFor(s);
              return `<div class="set-xcos-engine-note${cur && cur.id === 'xcos' ? '' : ' hidden'}" data-xcos-engine-note="1">${esc(L(`当前选中的引擎已按 X Creator OS 安全策略关闭。「帮我写稿 / 帮我评价」、爆款拆解、评论区巡检、风格卡提取与爆款公式解读（都由你点击发起）改用扩展设置页「AI 模型」的调用方式：${eng.label}；自动巡检与爆款公式自动解读不使用它。选「自定义 API」则全部改用这里填写的接口。`, `The selected engine is disabled by the X Creator OS safety policy. Draft / Reply, breakdowns, comment patrols, style cards and formula insights you start yourself now use the extension's AI settings (${eng.label}); automatic patrols and formula refreshes do not use them.`))}</div>`;
            })()}
            <div class="set-grok-quota-box${s.aiProvider !== 'openai-compatible' && s.aiProvider !== 'xguru-pro' ? '' : ' hidden'}" data-grok-quota-box="1">
              ${renderGrokQuotaBoxInner(m, ui)}
            </div>
            <div class="set-api-box${s.aiProvider === 'openai-compatible' ? '' : ' hidden'}" data-api-box="1">
              <input type="text" class="set-inp" data-set-str="aiBaseUrl" value="${esc(s.aiBaseUrl || '')}" placeholder="Base URL (https://api.deepseek.com/v1)">
              <input type="text" class="set-inp" data-set-str="aiModel" value="${esc(s.aiModel || '')}" placeholder="${L('模型名（如 deepseek-chat）', 'Model (e.g. gpt-4o-mini)')}">
              <input type="password" class="set-inp" data-set-aikey="1" value="${esc((ui && ui.aiKeyMasked) || '')}" placeholder="${L('API Key（仅存本机）', 'API Key (stored locally)')}">
            </div>
            <div class="set-pro-ai-note${s.proActive ? ' is-active' : ' is-upsell'}${s.aiProvider === 'xguru-pro' && !xcosUiOn() ? '' : ' hidden'}" data-pro-ai-box="1">
              <span class="set-pro-ai-mascot" aria-hidden="true">${PRO_MASCOT_SVG}</span>
              ${s.proActive
                ? `<div class="set-pro-ai-copy"><b>${L('XGuru Pro 已启用', 'XGuru Pro active')}</b><span>${L('每日 100 次官方稳定出稿', '100 hosted drafts/day')}</span></div>
                   <span class="set-pro-ai-ok">${L('已开通', 'Active')}</span>`
                : `<div class="set-pro-ai-copy"><b>${L('需开通会员才能使用', 'Pro membership required')}</b><span>${L('每日 100 次官方稳定出稿', '100 hosted drafts/day')}</span></div>
                   <button type="button" class="set-pro-ai-cta" data-act="pro-panel">${L('立即开通', 'Get Pro')}</button>`}
            </div>
          </div>
        </div>
      </div>
    </div>`;
  }

  function renderSettingsFoot() {
    return `<div class="btns set-foot">
      <button type="button" data-act="clear" class="danger">${L('清空数据', 'Clear data')}</button>
      <span class="btns-right">
        <button type="button" data-act="settings-back">${L('取消', 'Cancel')}</button>
        <button type="button" data-act="save-settings" class="primary">${L('保存', 'Save')}</button>
      </span>
    </div>`;
  }

  function logoHtml() {
    const url = extUrl('icons/icon48.png');
    return url ? `<img class="logo" src="${esc(url)}" alt="">` : '<span class="dot"></span>';
  }

  const ONBOARD_SVGS = {
    analytics: `<svg class="ob-svg" viewBox="0 0 64 46" aria-hidden="true">
      <rect class="ms-bg" x="1" y="1" width="62" height="44" rx="6"/>
      <rect class="ms-g" x="6" y="7" width="18" height="3.5" rx="1.7"/>
      <rect class="ms-hl" x="6" y="14" width="52" height="25" rx="4"/>
      <polyline class="ob-ln" points="11,33 20,27 29,30 39,20 49,24 54,19"/>
      <circle class="ms-hl-dot" cx="54" cy="19" r="2.2"/>
    </svg>`,
    content: `<svg class="ob-svg" viewBox="0 0 64 46" aria-hidden="true">
      <rect class="ms-bg" x="1" y="1" width="62" height="44" rx="6"/>
      <rect class="ms-g" x="6" y="7" width="20" height="3.5" rx="1.7"/>
      <rect class="ms-hl" x="6" y="14" width="52" height="25" rx="4"/>
      <circle class="ms-hl-dot" cx="12" cy="21" r="2.2"/>
      <rect class="ms-hl-bar" x="17" y="19.5" width="32" height="3" rx="1.5"/>
      <circle class="ms-hl-dot" cx="12" cy="27" r="2.2"/>
      <rect class="ms-hl-bar" x="17" y="25.5" width="24" height="3" rx="1.5"/>
      <circle class="ms-hl-dot" cx="12" cy="33" r="2.2"/>
      <rect class="ms-hl-dash" x="17" y="31.5" width="20" height="3" rx="1.5"/>
    </svg>`,
    rewards: `<svg class="ob-svg" viewBox="0 0 64 46" aria-hidden="true">
      <rect class="ms-bg" x="1" y="1" width="62" height="44" rx="6"/>
      <rect class="ms-g" x="6" y="7" width="22" height="3.5" rx="1.7"/>
      <rect class="ms-hl" x="6" y="14" width="52" height="25" rx="4"/>
      <rect class="ms-hl-bar" x="12" y="25" width="9" height="10" rx="2"/>
      <rect class="ms-hl-bar" x="26" y="21" width="9" height="14" rx="2"/>
      <rect class="ms-hl-dash" x="40" y="23" width="11" height="12" rx="2"/>
    </svg>`,
    done: `<svg class="ob-svg" viewBox="0 0 64 46" aria-hidden="true">
      <rect class="ms-bg" x="1" y="1" width="62" height="44" rx="6"/>
      <rect class="ms-card" x="6" y="7" width="28" height="32" rx="3.5"/>
      <rect class="ms-g" x="10" y="12" width="18" height="3" rx="1.5"/>
      <rect class="ms-g" x="10" y="19" width="20" height="3" rx="1.5"/>
      <rect class="ms-g" x="10" y="26" width="14" height="3" rx="1.5"/>
      <rect class="ms-hl" x="38" y="7" width="20" height="24" rx="4"/>
      <circle class="ms-hl-dot" cx="43" cy="12" r="1.8"/>
      <rect class="ms-hl-bar" x="41" y="18" width="4" height="9" rx="1"/>
      <rect class="ms-hl-bar" x="47" y="16" width="4" height="11" rx="1"/>
      <rect class="ms-hl-dash" x="53" y="19" width="3" height="8" rx="1"/>
      <rect class="ms-card" x="38" y="34" width="20" height="5" rx="2"/>
    </svg>`,
  };

  function renderOnboarding(m) {
    const step1Done = !!(m.updated && m.updated.ocr) || m.status !== 'unknown';
    const step2Done = !!m.hasOverview;
    const stepContentDone = !!m.hasContentSynced;
    const doneCount = (step1Done ? 1 : 0) + (step2Done ? 1 : 0) + (stepContentDone ? 1 : 0);
    return `<div class="ob">
      <div class="ob-top">
        <div>
          <div class="ob-title">${L('3 步开启自动数据看板', '3 steps to your auto dashboard')}</div>
          <div class="ob-sub">${L(`适用于已开通 X 蓝V（Premium）的账号，首次各点开一次，之后每 ${Number(m.settings.syncIntervalMin) || 3} 分钟自动同步`, `For X Premium (Blue) accounts. Open each once to sync every ${Number(m.settings.syncIntervalMin) || 3} min`)}</div>
        </div>
        <span class="ob-prog">${doneCount}/3</span>
      </div>
      <a class="ob-step${step1Done ? ' done' : ''}" data-onboard-target="step1" href="${LINKS.rewards}">
        ${ONBOARD_SVGS.rewards}
        <div class="ob-info">
          <div class="ob-sh"><span class="ob-num">1</span><b>${L('同步收益与状态', 'Sync earnings & status')}</b></div>
          <div class="ob-sd">${L('打开原创内容奖励页，先确认开通状态与收益/门槛', 'Open Creator Rewards to check status, payouts & eligibility')}</div>
        </div>
        <span class="ob-cta">${step1Done ? L('✓ 已同步', '✓ Synced') : L('去打开 →', 'Open →')}</span>
      </a>
      <a class="ob-step${step2Done ? ' done' : ''}" data-onboard-target="step2" href="${LINKS.analytics}">
        ${ONBOARD_SVGS.analytics}
        <div class="ob-info">
          <div class="ob-sh"><span class="ob-num">2</span><b>${L('同步曝光趋势', 'Sync views & trends')}</b></div>
          <div class="ob-sd">${L('打开 X 数据分析页读取每日曝光与蓝V占比', 'Open X Analytics to read daily views & verified share')}</div>
        </div>
        <span class="ob-cta">${step2Done ? L('✓ 已同步', '✓ Synced') : L('去打开 →', 'Open →')}</span>
      </a>
      <a class="ob-step${stepContentDone ? ' done' : ''}" data-onboard-target="stepContent" href="${LINKS.content}">
        ${ONBOARD_SVGS.content}
        <div class="ob-info">
          <div class="ob-sh"><span class="ob-num">3</span><b>${L('同步近期爆款', 'Sync top posts')}</b></div>
          <div class="ob-sd">${L('打开数据分析 › 内容页读取近期爆款榜', 'Open Analytics › Content to load top posts')}</div>
        </div>
        <span class="ob-cta">${stepContentDone ? L('✓ 已同步', '✓ Synced') : L('去打开 →', 'Open →')}</span>
      </a>
      <div class="ob-final">
        ${ONBOARD_SVGS.done}
        <div class="ob-info">
          <div class="ob-sh"><span class="ob-num ok">✓</span><b>${L('完成！常驻 X 右侧栏', 'Done! Lives in your X sidebar')}</b></div>
          <div class="ob-sd">${L('回到主页自动刷新收益、热点、对标与蓝 V 小精灵 AI 写稿', 'Earnings, hot radar, watchlist & AI drafts on Home')}</div>
        </div>
      </div>
    </div>`;
  }

  function renderOnboardingModal(m, logo) {
    return `<div class="ob-backdrop" data-act="dismiss-onboard">
      <div class="ob-modal" role="dialog" aria-modal="true" aria-label="${L('蓝V大神新手引导', 'XGuru setup guide')}" data-stop="1">
        <div class="ob-mhead">
          <span class="brand">${logo}${brandName()}</span>
          <button type="button" class="ob-close" data-act="dismiss-onboard" title="${L('稍后再说', 'Later')}" aria-label="${L('关闭', 'Close')}">✕</button>
        </div>
        ${renderOnboarding(m)}
        <div class="ob-mfoot">
          <button type="button" class="ob-skip" data-act="dismiss-onboard">${L('稍后再说', 'Later')}</button>
        </div>
      </div>
    </div>`;
  }

  function renderPremiumLocked(m) {
    const hasPageProgress = m.showThresholdProgress &&
      (m.progress.impressions.source === 'page' || m.progress.followers.source === 'page');
    const progHtml = hasPageProgress
      ? `<div class="prem-prog">${renderProgress(m)}</div>`
      : `<a class="prem-link" href="${LINKS.rewards}">${L('查看创作者收益门槛 →', 'Check Creator Rewards eligibility →')}</a>`;
    return `<div class="prem-card">
      <span class="prem-badge">${L('需开通 X 蓝V（Premium）', 'X Premium required')}</span>
      <div class="prem-title">${L('当前账号暂未开通蓝V权限', 'Analytics requires X Premium')}</div>
      <div class="prem-desc">${L(`@${esc(m.handle)} 尚未订阅 X 蓝V，X 官方限制免费账号访问数据分析与创作者收益。`, `@${esc(m.handle)} does not have X Premium yet. X limits Analytics and Creator Rewards to Premium accounts.`)}</div>
      ${progHtml}
      <div class="prem-acts">
        <a class="prem-btn pri" href="${LINKS.premium}">${L('去开通 X 蓝V', 'Upgrade to X Premium')}</a>
        <a class="prem-btn" href="${LINKS.analytics}">${L('已开通，重新检测', 'Already subscribed? Recheck')}</a>
      </div>
      <div class="prem-note">${L('如果你还有其他已开通蓝V的 X 账号，切换登录后会自动展示完整看板。', 'Have another X Premium account? Switch accounts and your dashboard will load automatically.')}</div>
    </div>`;
  }

  function renderCelebrateModal(m, logo, ui) {
    ui = ui || {};
    if (ui.celebrateStep === 'spirit') {
      const chips = LANG === 'en'
        ? [
          { id: 'quote', iconPath: 'icons/tpl-quote.png', label: 'Short & punchy', val: 'Short & punchy, conversational tone' },
          { id: 'checklist', iconPath: 'icons/tpl-checklist.png', label: 'Bullet list', val: 'Lead with conclusion, 3 tight bullets' },
          { id: 'contrarian', iconPath: 'icons/tpl-contrarian.png', label: 'Sharp take', val: 'Sharp contrarian take + open question' },
          { id: 'story', iconPath: 'icons/tpl-story.png', label: 'Before / After', val: 'Concrete before/after workflow details' },
        ]
        : [
          { id: 'quote', iconPath: 'icons/tpl-quote.png', label: '口语短句', val: '口语短句，少用破折号' },
          { id: 'checklist', iconPath: 'icons/tpl-checklist.png', label: '干货清单', val: '干货清单，结论先行' },
          { id: 'contrarian', iconPath: 'icons/tpl-contrarian.png', label: '犀利观点', val: '观点犀利，结尾加开放提问' },
          { id: 'story', iconPath: 'icons/tpl-story.png', label: '实操对比', val: '多讲实操细节，真实对比变化' },
        ];
      const draftVal = ui.celebratePersonaDraft !== undefined
        ? ui.celebratePersonaDraft
        : ((m.settings && m.settings.copilotPersona) || '');
      const draftStr = String(draftVal || '');
      const placeholder = L(
        '例如：口语短句、少用破折号、多讲实操细节…',
        'e.g. Short punchy lines, concrete takeaways…',
      );
      const spiritCardsHtml = chips.map((c) => {
        const ic = copilotTplIconUrl(c);
        const on = draftStr.includes(c.val);
        return `<button type="button" class="cp-tpl celeb-spirit-card${on ? ' on' : ''}" data-act="celebrate-persona-chip" data-v="${esc(c.val)}" aria-pressed="${on ? 'true' : 'false'}" title="${esc(c.val)}">${ic ? `<img class="cp-tpl-ic" src="${esc(ic)}" alt="" aria-hidden="true">` : ''}<span class="cp-tpl-lb">${esc(c.label)}</span></button>`;
      }).join('');
      const isPro = !!(m.settings && m.settings.proActive);
      const proNudgeHtml = isPro || xcosUiOn() ? '' : `<button type="button" class="celeb-pro-card" data-act="celebrate-open-pro">
        <span class="celeb-pro-ic" aria-hidden="true">${PRO_MASCOT_MINI_SVG}</span>
        <span class="celeb-pro-txt">
          <b>${L('需要更高额度与跨设备同步？', 'Want higher quota & cloud sync?')}</b>
          <span>${L('开通 Pro 享每日 100 次云端出稿、云备份与精选分身包', 'Pro adds 100 daily AI drafts, cloud backup & curated packs')}</span>
        </span>
        <span class="celeb-pro-cta">${L('了解 Pro →', 'See Pro →')}</span>
      </button>`;
      return `<div class="ob-backdrop" data-act="dismiss-celebrate">
        <div class="ob-modal celeb-modal celeb-spirit" role="dialog" aria-modal="true" aria-label="${L('定制你的蓝V小精灵', 'Meet your AI Spirit')}" data-stop="1">
          <div class="ob-mhead celeb-mhead has-back">
            <button type="button" class="celeb-back" data-act="celebrate-back">← ${L('返回', 'Back')}</button>
            <button type="button" class="ob-close" data-act="dismiss-celebrate" title="${L('关闭', 'Close')}" aria-label="${L('关闭', 'Close')}">✕</button>
          </div>
          <div class="celeb-body celeb-spirit-body">
            <div class="celeb-spirit-hero">
              <span class="celeb-spirit-mascot">${MASCOT_CLOUD_SVG}</span>
              <div class="celeb-speech">${L('告诉我你的口吻，之后都按你的风格写～', "Tell me your style — I'll draft in your voice!")}</div>
            </div>
            <div class="celeb-title">${L('定制你的蓝V小精灵', 'Meet your AI Spirit')}</div>
            <div class="celeb-spirit-grid cp-tpl-row" role="group" aria-label="${esc(L('选择常用写作风格', 'Quick style cards'))}">${spiritCardsHtml}</div>
            <textarea class="celeb-textarea" rows="3" maxlength="2000" data-celeb-persona="1" placeholder="${placeholder}">${esc(draftVal)}</textarea>
            <div class="celeb-trust">
              <div class="celeb-trust-row">
                <span class="celeb-trust-ic" aria-hidden="true">✦</span>
                <span>${L('默认用你自己的 X Grok，无需填 Key', 'Uses your own X Grok · no key needed')}</span>
              </div>
              <div class="celeb-trust-row">
                <span class="celeb-trust-ic" aria-hidden="true">⇄</span>
                <span>${L('支持在设置里随时切换自定义 API', 'Switch to a custom API anytime in Settings')}</span>
              </div>
              <div class="celeb-trust-row">
                <span class="celeb-trust-ic" aria-hidden="true">🛡</span>
                <span>${L('数据仅存本地，100% 归你所有', 'Local-only storage · 100% your data')}</span>
              </div>
            </div>
            ${proNudgeHtml}
          </div>
          <div class="celeb-mfoot">
            <div class="celeb-actions split">
              <button type="button" class="celeb-btn ghost" data-act="celebrate-home">${L('稍后再设', 'Later')}</button>
              <button type="button" class="celeb-btn primary" data-act="celebrate-save-spirit">${L('保存并回主页', 'Save & start')}</button>
            </div>
            <button type="button" class="celeb-foot-link" data-act="celebrate-open-api">${L('去配置自定义 API →', 'Custom API →')}</button>
          </div>
        </div>
      </div>`;
    }
    const sparks = Array.from({ length: 8 }, (_, i) => `<i class="sp sp-${i + 1}"></i>`).join('');
    const sub = m.isEnrolled
      ? L('数据已同步，创作副驾已就绪', 'Synced and ready on Home')
      : L('进度已同步，创作副驾已就绪', 'Progress synced and ready on Home');
    const step2Label = m.isEnrolled
      ? L('创作者收益与状态已同步', 'Creator rewards & status synced')
      : L('收益门槛与进度已同步', 'Eligibility & progress synced');
    const perks = [
      L('24h 热点雷达', '24h hot-post radar'),
      L('对标账号近期爆款', 'Creator watchlist hits'),
      L('蓝 V 小精灵 AI 写稿', 'Copilot AI tweet drafts'),
    ];
    return `<div class="ob-backdrop" data-act="dismiss-celebrate">
      <div class="ob-modal celeb-modal" role="dialog" aria-modal="true" aria-label="${L('恭喜你，加入蓝V大神', 'Welcome to XGuru!')}" data-stop="1">
        <div class="ob-mhead celeb-mhead">
          <button type="button" class="ob-close" data-act="dismiss-celebrate" title="${L('关闭', 'Close')}" aria-label="${L('关闭', 'Close')}">✕</button>
        </div>
        <div class="celeb-body">
          <div class="celeb-stage" aria-hidden="true">
            <span class="celeb-sparks">${sparks}</span>
            <span class="celeb-badge">
              ${m.avatar ? `<img class="celeb-avatar" src="${esc(m.avatar)}" alt="">` : logo}
              <span class="celeb-star">${ICONS.verified}</span>
            </span>
          </div>
          <div class="celeb-title">${L('恭喜你，加入蓝V大神', 'Welcome to XGuru!')}</div>
          <div class="celeb-sub">${sub}</div>
          <div class="celeb-list">
            <div class="celeb-list-in celeb-grid">
              <div class="celeb-col">
                <div class="celeb-item"><span class="celeb-ck">✓</span><span>${L('曝光趋势已同步', 'Views & trends synced')}</span></div>
                <div class="celeb-item"><span class="celeb-ck">✓</span><span>${step2Label}</span></div>
                <div class="celeb-item"><span class="celeb-ck">✓</span><span>${L('近期爆款榜已就绪', 'Top posts ready')}</span></div>
              </div>
              <div class="celeb-col">
                ${perks.map((p) => `<div class="celeb-item"><span class="celeb-ck perk" aria-hidden="true">✦</span><span>${p}</span></div>`).join('')}
              </div>
            </div>
          </div>
        </div>
        <div class="celeb-mfoot">
          <div class="celeb-actions celeb-actions-stack">
            <button type="button" class="celeb-btn primary" data-act="celebrate-next-spirit">${L('下一步：配置小精灵设定 →', 'Next: Set up AI Spirit →')}</button>
            <button type="button" class="celeb-skip-link" data-act="celebrate-home">${L('先跳过，回到主页', 'Skip to Home')}</button>
          </div>
        </div>
      </div>
    </div>`;
  }

  function fmtVelocity(v) {
    if (!Number.isFinite(v) || v <= 0) return '0/h';
    if (v >= 1000000) return `${(v / 1000000).toFixed(1)}M/h`;
    if (v >= 1000) return `${(v / 1000).toFixed(1)}k/h`;
    return `${Math.round(v)}/h`;
  }

  function renderVelocityBadge(v) {
    const num = Number.isFinite(v) && v > 0 ? v : 0;
    const tier = num >= 10000 ? 'hot' : (num >= 1000 ? 'rising' : 'calm');
    const svgKey = tier === 'hot' ? 'viral' : (tier === 'rising' ? 'surging' : 'sprout');
    const svg = VELOCITY_MASCOT_SVGS[svgKey] || '';
    const tip = L(
      `曝光流速：约 ${Math.round(num).toLocaleString('en-US')}/小时`,
      `Velocity: ~${Math.round(num).toLocaleString('en-US')} views/hour`,
    );
    return `<span class="vel-pill vel-${tier}" title="${esc(tip)}">${svg}<span class="xguru-vel-num">${esc(fmtVelocity(num))}</span></span>`;
  }

  function pickTweetText(t) {
    if (R && typeof R.pickDisplayText === 'function') return R.pickDisplayText(t, LANG);
    if (!t) return '';
    const orig = String(t.text || '');
    const tr = String(t.translatedText || '').trim();
    if (!tr) return orig;
    const dst = String(t.translatedLang || '').toLowerCase();
    if (!dst || dst.startsWith(LANG === 'en' ? 'en' : 'zh')) return tr;
    return orig;
  }

  function tweetTitleAttr(t) {
    const disp = pickTweetText(t);
    const orig = String((t && t.text) || '');
    if (disp && orig && disp !== orig) {
      return `${disp}\n\n${L('原文：', 'Original: ')}${orig}`;
    }
    return orig || disp;
  }

  function renderPanelTabs(m) {
    const tab = (m.settings && m.settings.panelTab) || 'me';
    const highMatches = (m.radar && m.radar.items || []).filter((t) => t && t.isHighMatch).length;
    const candCount = (m.benchmarks && m.benchmarks.candidates || []).length;
    const item = (id, icon, label, badge) =>
      `<button type="button" class="seg panel-tab${tab === id ? ' on' : ''}" data-act="panel-tab" data-v="${id}">${icon}<span>${label}</span>${badge ? `<em class="pt-badge">${badge}</em>` : ''}</button>`;
    return `<div class="panel-tabs segs" role="tablist">
      ${item('me', ICONS.tabMe, L('我的', 'Me'), 0)}
      ${item('radar', ICONS.tabRadar, L('热点', 'Hot'), highMatches > 0 && tab !== 'radar' ? Math.min(9, highMatches) : 0)}
      ${item('benchmarks', ICONS.tabBench, L('对标', 'Watch'), candCount > 0 && tab !== 'benchmarks' ? Math.min(9, candCount) : 0)}
    </div>`;
  }

  /**
   * X Creator OS「选题工作台」在 X 页面上的小入口与写稿面板里的材料（opportunity.js 给数据，opportunity-view.js 拼画面）。
   * 研究本身在单独的页面里做（src/workbench/）。没加载、没打开时为 null，画面与原来逐字相同。
   * 出错时只影响它自己的部分：ask 返回 null，html 返回空串。
   */
  function oppUi(now) {
    const XP = root.XP || {};
    const OV = XP.opportunityView;
    const ctl = OV && XP.opportunityUi && typeof XP.opportunityUi.get === 'function' ? XP.opportunityUi.get() : null;
    if (!ctl || !ctl.enabled()) return null;
    const h = { L, esc, fmtAgo, fmtCount, lang: LANG, now: now || Date.now() };
    const quiet = (fn, none) => { try { return fn(); } catch (e) { return none; } };
    return { ask: (name, ...args) => quiet(() => ctl[name](...args), null), html: (name, ...args) => quiet(() => OV[name](...args, h), '') };
  }

  /** 草稿下方的那一块：live 为 true 时只要随打字变化的提示（main.js 局部更新用） */
  function renderOppFoot(cp, ui, live) {
    const opp = oppUi();
    const cv = opp && opp.ask('copilotView', cp);
    return cv ? (live ? opp.html('copilotLive', cv) : opp.html('copilotFoot', cv, cp)) : '';
  }

  function renderRadarTab(m, ui) {
    const opp = oppUi(m.now);
    const page = opp && opp.ask('session');
    const s = m.settings || {};
    const filter = s.radarFilter || 'all';
    const smart = m.radar && m.radar.smart;
    const allItems = smart ? smart.ranked : (m.radar && Array.isArray(m.radar.items)) ? m.radar.items : [];
    const bmHandles = new Set(((m.benchmarks && m.benchmarks.list) || []).map((b) => String(b.handle || '').toLowerCase()));
    const inFilter = (t) => {
      if (filter === 'match') return !!t.isHighMatch;
      if (filter === 'fast') return (t.velocity || 0) >= 2000;
      return true;
    };
    const parts = smart && (filter === 'all' ? smart : PF.filterView(smart, inFilter));
    const shown = parts ? parts.home.concat(parts.more, parts.low) : allItems.filter(inFilter).slice(0, 15);

    const limited = m.rateLimitUntil && m.rateLimitUntil > m.now;
    const coolMin = limited ? Math.max(1, Math.ceil((m.rateLimitUntil - m.now) / 60000)) : 0;
    const syncText = limited
      ? L(`已触发限流保护，约 ${coolMin} 分钟后恢复`, `Rate-limit pause (~${coolMin}m left)`)
      : (ui.radarSyncing
        ? L('正在刷新热点…', 'Refreshing feed…')
        : (m.radar && m.radar.updatedAt
          ? L(`${fmtAgo(m.radar.updatedAt, m.now)}更新 · 每 15 分钟自动同步`, `Updated ${fmtAgo(m.radar.updatedAt, m.now)} · Auto 15m`)
          : L('浏览主页或点刷新捕获圈内 24h 热帖', 'Browse Home or refresh to capture 24h hot posts')));

    const filters = [
      ['all', L('全部', 'All')],
      ['match', L('高匹配', 'Best Match')],
      ['fast', L('高流速', 'Fastest')],
    ].map(([k, lb]) => `<button type="button" class="pill-f${filter === k ? ' on' : ''}" data-act="radar-filter" data-v="${k}">${lb}</button>`).join('');

    const status = `<div class="sub-status${limited ? ' warn' : ''}">${esc(syncText)}</div>`;
    const bench = page ? opp.html('workbenchButton', opp.ask('briefCount')) : ''; // 选题工作台的入口：不是筛选项，放在更新时间那一行
    const toolbar = `<div class="sub-bar">
      <div class="pill-filters">${filters}</div>
      <button type="button" class="mini-act${ui.radarSyncing ? ' busy' : ''}" data-act="radar-sync"${ui.radarSyncing || limited ? ' disabled' : ''}>${ui.radarSyncing ? L('刷新中', 'Syncing') : L('刷新热点', 'Refresh')}</button>
    </div>
    ${bench ? `<div class="opp-entry">${status}${bench}</div>` : status}${renderPrefilterBar(m, ui)}`;

    if (!shown.length) {
      const emptyMsg = filter !== 'all' && allItems.length
        ? L('当前筛选下暂无热帖，试试切换到「全部」或继续刷一会儿时间线。', 'No posts match this filter yet. Switch to All or keep scrolling X.')
        : L('暂无 24h 热帖。刷一下 X 首页时间线，或点击右上角「刷新热点」即可自动捕获圈内起势内容。', 'No 24h hot posts yet. Scroll your X Home feed or click Refresh above.');
      return `${toolbar}<div class="empty-card">${emptyMsg}</div>${smart ? renderPrefilterHandled(m, ui) + renderPrefilterRejected(m, ui) : ''}`;
    }

    const row = (t, i) => {
      const rankCls = i < 3 ? ` r${i + 1}` : '';
      const isBm = bmHandles.has(String(t.authorHandle || '').toLowerCase());
      const displayText = pickTweetText(t);
      const snippet = [...displayText].slice(0, 60).join('') + ([...displayText].length > 60 ? '…' : '');
      const authorLabel = t.authorName || ('@' + (t.authorHandle || ''));
      const initial = (t.authorName || t.authorHandle || '?').slice(0, 1).toUpperCase();
      const avaHtml = t.authorAvatar
        ? `<img class="cp-ava" src="${esc(t.authorAvatar)}" alt="">`
        : `<span class="cp-ava fb" aria-hidden="true">${esc(initial)}</span>`;
      return `<div class="cp-row${rankCls}">
        <span class="n">${i + 1}</span>
        <div class="cp-row-main">
          <a class="cp-row-link" href="${esc(t.url)}" target="_blank" rel="noopener" title="${esc(tweetTitleAttr(t))}">
            <span class="cp-row-txt">${esc(snippet)}</span>
          </a>
          <div class="cp-row-meta">
            <span class="cp-author-wrap" title="@${esc(t.authorHandle || '')}">${avaHtml}<span class="cp-author">${esc(authorLabel)}</span></span>
            ${renderVelocityBadge(t.velocity)}
            <span>· ${L('互动', 'Eng')} ${(Number(t.engRate || 0) * 100).toFixed(1)}%</span>
          </div>${smart ? renderPrefilterNotes(t) : ''}
          <div class="cp-row-foot">
            <span class="cp-row-tags">${smart ? renderPrefilterVotes(t, m, i) : ''}${t.isHighMatch ? `<span class="cp-tag">${L('高匹配', 'Match')}</span>` : ''}</span>
            <div class="cp-row-btns">
              ${isBm ? '' : `<button type="button" class="chip-xs" data-act="bm-quick-add" data-v="${esc(t.authorHandle)}" title="${L('加入对标账号', 'Add to Watchlist')}">+ ${L('对标', 'Watch')}</button>`}${page ? opp.html('rowButton', opp.ask('rowState', t.id) || {}, t.id) : ''}
              <button type="button" class="chip-xs pri" data-act="copilot-open" data-src="radar" data-v="${esc(t.id)}">${ICONS.sparkle}<span>${L('借势写', 'Draft')}</span></button>
            </div>
          </div>${smart ? renderPrefilterSimilar(t, ui) : ''}
        </div>
      </div>`;
    };
    if (!parts) return `${toolbar}<div class="cp-list">${shown.map(row).join('')}</div>`;

    const open = ui.radarSmart || {};
    // 刚标「不要」的那条：在原来的位置留一行，可以马上撤销
    const { undo } = open;
    const undoAt = undo && smart.rejected.some((c) => c.rejectedBy.includes(undo.id)) ? undo.at : -1;
    const line = (t, i) => `${i === undoAt ? `<div class="rp-undo">${L('已移出，之后少推相近的', 'Removed. Fewer like this')} · ${renderPrefilterUndo(undo.id, m)}</div>` : ''}${row(t, i)}`;
    const section = (key, list, from, label) => (list.length
      ? `<button type="button" class="rp-fold" data-act="radar-smart-open" data-v="${key}" aria-expanded="${open[key] ? 'true' : 'false'}">${label}</button>${open[key] ? `<div class="cp-list">${list.map((t, i) => line(t, from + i)).join('')}</div>` : ''}`
      : '');
    const { home, more, low } = parts;
    return `${toolbar}<div class="cp-list">${home.map(line).join('')}</div>${
      section('more', more, home.length, open.more ? L('收起其余候选', 'Hide the rest') : L(`查看其余 ${more.length} 条候选`, `Show ${more.length} more`))}${
      section('low', low, home.length + more.length, open.low ? L('收起低分候选', 'Hide low scores') : L(`${low.length} 条低分候选（D 级）已折叠，点开查看`, `${low.length} low-score posts (tier D) folded — show`))}${renderPrefilterHandled(m, ui)}${renderPrefilterRejected(m, ui)}`;
  }

  /** 智能初筛：开关、兴趣设置与一行说明 */
  function renderPrefilterBar(m, ui) {
    const prefs = m.radarPrefs || {};
    const smart = m.radar && m.radar.smart;
    const st = ui.radarSmart || {};
    const on = Boolean(prefs.enabled);
    const note = !smart ? '' : `${!smart.hasInterest ? L('还没有兴趣可参考，先按热度与时效排序。点「兴趣」填写关注的主题。', 'No interests yet — sorted by heat and freshness. Add topics under Interests.')
      : L(`入选 ${smart.stats.selected} 条 · 折叠相似 ${smart.stats.folded} 条`, `${smart.stats.selected} picked · ${smart.stats.folded} similar folded`)} · ${prefilterLearnText(smart.learn)}`;
    const draft = Object.assign({}, prefs, st.draft);
    const field = (key, label, hint, ph) => `<label class="rp-field"><span><b>${label}</b> ${hint}</span>
        <textarea class="set-textarea" data-rp="${key}" maxlength="2000" spellcheck="false" placeholder="${esc(ph)}">${esc(draft[key])}</textarea></label>`;
    const form = on && st.edit ? `<div class="rp-form" data-rp-form="${esc(m.handle)}">
      <p class="set-hint">${L(`只用于 @${esc(m.handle)}。每行一个主题，同一行用逗号写别名，第一个是显示名称。`, `For @${esc(m.handle)} only. One topic per line; separate aliases with commas, display name first.`)}</p>
      ${field('core', L('核心', 'Core'), L('优先推荐，刚发布、曝光还低的也会收', 'Preferred; fresh low-view posts count too'), '越南, Vietnam, Việt Nam\n工业园, 工業園, industrial park')}
      ${field('related', L('相关', 'Related'), L('次要方向', 'Secondary'), '供应链, 供應鏈, supply chain')}
      <div class="rp-form-foot">
        <button type="button" class="mini-act" data-act="radar-smart-edit">${L('取消', 'Cancel')}</button>
        <button type="button" class="mini-act solid" data-act="radar-smart-save">${L('保存并重排', 'Save & re-rank')}</button>
      </div>${smart ? renderPrefilterFeedback(m, smart.learn, st.votes) : ''}
    </div>` : '';
    return `<div class="rp-bar">
      <button type="button" class="rp-switch${on ? ' on' : ''}" role="switch" aria-checked="${on ? 'true' : 'false'}" data-act="radar-smart" title="${L('在本机过滤、合并相似稿并按你的兴趣排序，不调用 AI；关闭后恢复原榜', 'Filters, folds near-duplicates and ranks by your interests on this device, no AI. Turn off to restore the original list')}"><i aria-hidden="true"></i><span>${L('智能初筛', 'Smart filter')}</span></button>
      ${on ? `<button type="button" class="mini-act" data-act="radar-smart-edit" aria-expanded="${st.edit ? 'true' : 'false'}">${L('兴趣', 'Interests')}</button>` : ''}
    </div>${on ? `<div class="rp-bar">
      <button type="button" class="rp-switch${prefs.engage ? ' on' : ''}" role="switch" aria-checked="${prefs.engage ? 'true' : 'false'}" data-act="radar-smart-engage" title="${L('先推你能补充内容的帖子：明确索取互动的扣 20 分并排到后面，处理过的移到「已处理」；AI 评估建议回复或引用时，要有具体角度。作者粉丝很多时，提示回复会由哪一级模型审核（不影响分数）。不会自动调用 AI；关闭后恢复原来的筛选与评估', 'Puts posts you can add to first: posts asking for engagement lose 20 points and go last, handled posts move to their own list, and AI advice to reply or quote needs a concrete angle. Posts from very large accounts note which model reviews your reply (scores unchanged). Never calls AI on its own. Turn off to restore the previous behavior')}"><i aria-hidden="true"></i><span>${L('参与筛选', 'Worth joining')}</span></button>
    </div>` : ''}${note ? `<div class="sub-status">${note}</div>` : ''}${on ? `<div class="rp-bar">
      <button type="button" class="rp-switch${prefs.feed ? ' on' : ''}" role="switch" aria-checked="${prefs.feed ? 'true' : 'false'}" data-act="radar-smart-feed" title="${L('在主页 For you 与 Following 的帖子顶栏显示初筛分和 ✓ 对口 / ✕ 不要，点进帖子也显示同一个分数。只加标记，不改次序、不隐藏', 'Shows the filter score and ✓ Fit / ✕ Skip on posts in For you and Following, and the same score when you open one. Nothing is hidden or reordered')}"><i aria-hidden="true"></i><span>${L('在时间线上标分', 'Scores in timelines')}</span></button>
      ${prefs.feed ? `<button type="button" class="rp-switch${prefs.fold ? ' on' : ''}" role="switch" aria-checked="${prefs.fold ? 'true' : 'false'}" data-act="radar-smart-fold" title="${L('For you：折叠 D 级、重复和点过 ✕ 的帖子；Following：只折叠重复和点过 ✕ 的。折叠后留一行，点一下就展开，不删除、不改次序', 'For you: folds tier D, repeats and posts marked ✕. Following: only repeats and ✕. Each leaves one line you can open; nothing is removed or reordered')}"><i aria-hidden="true"></i><span>${L('折叠低分与重复', 'Fold low & repeats')}</span></button>` : ''}
    </div>` : ''}${form}`;
  }

  /** 「兴趣」里的反馈：条数、清空，以及可逐条撤销的清单。shown 是已展开的条数 */
  function renderPrefilterFeedback(m, l, shown) {
    if (!l.votes.length) return '';
    const rows = l.votes.slice(0, shown || 0).map((x) => `<li><i class="rp-mark" title="${x.v > 0 ? L('对口', 'Fit') : L('不要', 'Skip')}">${x.v > 0 ? '✓' : '✕'}</i><a href="${esc(x.url)}" target="_blank" rel="noopener" title="${esc(L(`打开原帖。记下的词：${x.words.join('、') || '无'}`, `Open the post. Words kept: ${x.words.join(', ') || 'none'}`))}"><b>${x.author ? `@${esc(x.author)}` : L('作者未知', 'Unknown author')}</b> ${fmtAgo(x.at, m.now)}</a>${renderPrefilterUndo(x.id, m)}</li>`).join('');
    const rest = l.votes.length - shown;
    return `<div class="rp-votes">
        <p class="set-hint">${L(`@${esc(m.handle)} 点过：✓ ${l.good} 条，✕ ${l.bad} 条。只记作者和部分词语，不存正文。`, `@${esc(m.handle)} feedback: ✓ ${l.good}, ✕ ${l.bad}. Only authors and some words are kept, not the posts.`)} <button type="button" class="rp-link" data-act="radar-smart-forget">${L('清空反馈', 'Clear feedback')}</button></p>
        <button type="button" class="rp-fold" data-act="radar-smart-open" data-v="votes" aria-expanded="${rows ? 'true' : 'false'}">${rows ? L('收起反馈清单', 'Hide feedback list') : L(`查看反馈清单（${l.votes.length} 条）`, `Show feedback list (${l.votes.length})`)}</button>${rows ? `<ul class="rp-sim">${rows}</ul>${rest > 0 ? `<button type="button" class="rp-fold" data-act="radar-smart-open" data-v="votes-more">${L(`再显示一些（还有 ${rest} 条）`, `Show more (${rest} left)`)}</button>` : ''}` : ''}
      </div>`;
  }

  /** 学习排序的进度：还差多少条反馈才启用 */
  function prefilterLearnText(l) {
    const total = l.good + l.bad;
    if (l.active) return L(`已按你的 ${total} 条反馈微调`, `Tuned by your ${total} votes`);
    if (total < l.minTotal) return L(`反馈 ${total}/${l.minTotal}，满了开始学习`, `${total}/${l.minTotal} votes until learning starts`);
    return l.good < l.minEach
      ? L(`再点 ${l.minEach - l.good} 条 ✓ 开始学习`, `${l.minEach - l.good} more ✓ votes until learning starts`)
      : L(`再点 ${l.minEach - l.bad} 条 ✕ 开始学习`, `${l.minEach - l.bad} more ✕ votes until learning starts`);
  }

  /**
   * ✓ 对口 / ✕ 不要：「热点」卡片与时间线共用。attrs 是加在每个按钮上的属性。
   * aria-label 不能含「喜欢、回复、更多」一类的字，也不能带 svg：页面扫描靠它们认 X 自己的按钮。
   */
  function renderVoteButtons(vote, attrs) {
    return [
      [1, '✓', L('对口', 'Fit'), L('：之后多推相近的', ': more of this kind')],
      [-1, '✕', L('不要', 'Skip'), L('：移出「热点」，之后少推相近的', ': removed from Hot, fewer of this kind')],
    ].map(([v, icon, label, hint]) => (
      `<button type="button"${attrs || ''} data-vote="${vote === v ? 0 : v}" aria-pressed="${vote === v ? 'true' : 'false'}" aria-label="${label}" title="${label}${hint}">${icon}</button>`
    )).join('');
  }

  const renderPrefilterVotes = (t, m, i) => renderVoteButtons(t.vote, ` class="rp-vote" data-act="radar-smart-vote" data-v="${esc(t.id)}" data-at="${i}" data-h="${esc(m.handle)}"`);

  const renderPrefilterUndo = (id, m) => `<button type="button" class="rp-link" data-act="radar-smart-vote" data-v="${esc(id)}" data-vote="0" data-h="${esc(m.handle)}">${L('撤销', 'Undo')}</button>`;

  /** 标过「不要」的，折叠在最下面，可逐条撤销 */
  function renderPrefilterRejected(m, ui) {
    const list = m.radar.smart.rejected;
    if (!list.length) return '';
    const open = Boolean(ui.radarSmart && ui.radarSmart.rejected);
    return `<button type="button" class="rp-fold" data-act="radar-smart-open" data-v="rejected" aria-expanded="${open ? 'true' : 'false'}">${L(`点过 ✕ 的 ${list.length} 条`, `${list.length} marked ✕`)}</button>${open ? `<ul class="rp-sim">${list.map((c) => `<li><a href="${esc(c.url)}" target="_blank" rel="noopener" title="${esc(tweetTitleAttr(c))}"><b>@${esc(c.authorHandle)}</b> ${esc([...pickTweetText(c)].slice(0, 40).join(''))}</a>${renderPrefilterUndo(c.rejectedBy[0], m)}</li>`).join('')}</ul>` : ''}`;
  }

  /** 处理过的，折叠在最下面。只说选了什么，不代表已经在 X 上做了 */
  function renderPrefilterHandled(m, ui) {
    const { handled: list } = m.radar.smart;
    if (!list.length) return '';
    const open = Boolean(ui.radarSmart && ui.radarSmart.handled);
    const chose = {
      REPLY: L('回复', 'reply'), PRIORITY_REPLY: L('优先回复', 'reply first'), QUOTE: L('引用', 'quote'), ORIGINAL_POST: L('原创选题', 'own post'), ARTICLE: L('长文', 'article'),
      SAVE_FOR_RESEARCH: L('收藏研究', 'research'), BENCHMARK_CANDIDATE: L('标杆候选', 'watch author'), OBSERVE: L('观察', 'observe'), SKIP: L('跳过', 'skip'), VERIFY_FIRST: L('先核实', 'verify first'),
    };
    return `<button type="button" class="rp-fold" data-act="radar-smart-open" data-v="handled" aria-expanded="${open ? 'true' : 'false'}">${L(`已处理的 ${list.length} 条`, `${list.length} handled`)}</button>${open ? `<ul class="rp-sim">${list.map((c) => `<li><a href="${esc(c.url)}" target="_blank" rel="noopener" title="${esc(tweetTitleAttr(c))}">${L('你选了', 'You chose ')}<b>${esc(chose[c.choice] || c.choice)}</b> · @${esc(c.authorHandle)} ${esc([...pickTweetText(c)].slice(0, 40).join(''))}</a><button type="button" class="rp-link" data-act="radar-smart-unhandle" data-v="${esc(c.id)}" data-h="${esc(m.handle)}">${L('撤销', 'Undo')}</button></li>`).join('')}</ul>` : ''}`;
  }

  const baitLabel = (kind) => ({
    raffle: L('索取互动领奖', 'Asks for engagement to win'),
    comment: L('索取评论领取', 'Asks for comments in exchange'),
    share: L('要求转发扩散', 'Asks to be passed on'),
    mutual: L('索取互粉互赞', 'Follow-for-follow'),
  }[kind]);

  function prefilterReason(r) {
    if (r.kind === 'bait') return `${baitLabel(r.bait)} −${r.points}${r.detail ? L(`（${r.detail}）`, ` (${r.detail})`) : ''}`;
    if (r.kind === 'twin') return L('同稿已有处理记录', 'Same text already handled');
    if (r.kind === 'topic') return L(`命中${r.names.join('、')}`, `Matches ${r.names.join(', ')}`);
    if (r.kind === 'fresh') return r.minutes < 60 ? L(`发布 ${r.minutes} 分钟`, `Posted ${r.minutes}m ago`) : L(`发布 ${Math.floor(r.minutes / 60)} 小时`, `Posted ${Math.floor(r.minutes / 60)}h ago`);
    if (r.kind === 'listed') return L('对标作者', 'On your watchlist');
    if (r.kind === 'history') return L(`与你的历史内容接近${r.names.length ? `：${r.names.join('、')}` : ''}`, `Close to your past posts${r.names.length ? `: ${r.names.join(', ')}` : ''}`);
    return L('曝光增长快', 'Gaining views fast');
  }

  /** 时间线顶栏的初筛分：战略徽章与分析面板显示同一份 */
  function feedMarkText(t) {
    const pts = Math.round(t.learn.points);
    const tip = [
      L('推荐的先后顺序，不是成为爆款的概率', 'Priority for you, not the odds of going viral'),
      t.reasons.map(prefilterReason).join(' · '),
      pts ? L(`学习 ${pts > 0 ? '+' : '−'}${Math.abs(pts)}：${t.learn.words.join('、')}`, `Learned ${pts > 0 ? '+' : '−'}${Math.abs(pts)}: ${t.learn.words.join(', ')}`) : '',
    ].filter(Boolean).join('\n');
    const score = t.prefilterScore === null ? '–' : `${Math.round(t.prefilterScore)} · ${t.tier}`;
    return { label: `${L('初筛', 'Filter')} ${score}`, tip, top: t.tier === 'S' || t.tier === 'A' };
  }

  /** 时间线上的 ✓ / ✕；没有战略徽章时连分数与回复审核提示一起显示（有徽章时由徽章显示） */
  function renderFeedMark(t, withScore) {
    const m = feedMarkText(t);
    const rv = RV.textOf(t.review, LANG === 'en');
    const text = rv && rv.short ? `${m.label} · ${rv.short}` : m.label;
    const tip = rv && rv.tip ? `${m.tip}\n${rv.tip}` : m.tip;
    return `${withScore ? `<span class="xcos-mark-score${m.top ? ' is-top' : ''}" title="${esc(tip)}">${esc(text)}</span>` : ''}${renderVoteButtons(t.vote)}`;
  }

  /** 时间线上折叠后留下的一行：为什么折、是谁的什么帖；整行都是「展开」按钮 */
  function renderFoldBar(t, s) {
    const why = s.why === 'skip' ? L('点过 ✕', 'Marked ✕')
      : s.why === 'same' ? L(`与 @${s.like} 的帖子相同`, `Same as @${s.like}`)
        : feedMarkText(t).label;
    return `<span class="xcos-fold-why">${esc(why)}</span><span class="xcos-fold-txt">@${esc(t.authorHandle)} ${esc([...String(t.text).replace(/\s+/g, ' ')].slice(0, 80).join(''))}</span><span class="xcos-fold-open">${L('展开', 'Show')}</span>`;
  }

  /** 卡片上的初筛分、原热度分与推荐理由 */
  function renderPrefilterNotes(t) {
    const tag = (cls, text, title) => `<span class="cp-tag${cls}"${title ? ` title="${esc(title)}"` : ''}>${esc(text)}</span>`;
    const score = t.prefilterScore === null
      ? tag(' rp-none', L('资料不足', 'Not enough data'))
      : tag(` rp-${t.tier.toLowerCase()}`, L(`初筛 ${Math.round(t.prefilterScore)} · ${t.tier}`, `Filter ${Math.round(t.prefilterScore)} · ${t.tier}`), L('推荐的先后顺序，不是成为爆款的概率', 'Priority for you, not the odds of going viral'));
    const pts = Math.round(t.learn.points);
    const learned = pts ? tag(' rp-learn', L(`学习 ${pts > 0 ? '+' : '−'}${Math.abs(pts)}`, `Learned ${pts > 0 ? '+' : '−'}${Math.abs(pts)}`), L(`按你点过的 ✓ / ✕ 加减分，已计入初筛分。主要依据：${t.learn.words.join('、')}`, `From your ✓ / ✕ votes, already in the filter score. Mainly: ${t.learn.words.join(', ')}`)) : '';
    const facts = t.reasons.filter((r) => r.kind !== 'bait' && r.kind !== 'twin');
    const alerts = t.reasons.filter((r) => !facts.includes(r)).map((r) => (r.kind === 'bait'
      ? tag(' rp-none', L(`${baitLabel(r.bait)} · 初筛 −${r.points}`, `${baitLabel(r.bait)} · filter −${r.points}`), `${r.detail ? L(`命中「${r.detail}」。`, `Matched “${r.detail}”. `) : ''}${L('按文字规则判断，只影响这里的先后，不代表 X 会怎样处理', 'A text rule that only affects the order here, not how X treats the post')}`)
      : `${tag(' rp-none', prefilterReason(r))}<a class="rp-link" href="${esc(r.url)}" target="_blank" rel="noopener" title="@${esc(r.author)}">${L('查看来源', 'View source')}</a> `)).join('');
    const rv = RV.textOf(t.review, LANG === 'en');
    const review = rv && rv.tag ? tag(' rp-none', rv.tag, rv.tip) : '';
    return `<div class="rp-notes">${score}${learned}${alerts}${review}${t.slot === 'explore' ? tag(' rp-none', L('探索', 'Explore'), L('随机留给其他主题的位置', 'A spot kept for other topics')) : ''}${t.near ? tag(' rp-none', L('有相似稿', 'Similar post')) : ''}${esc([L(`热度 ${t.score}`, `Heat ${t.score}`)].concat(facts.map(prefilterReason)).join('\u00a0· '))}</div>`;
  }

  /** 折叠在这条下面的相似帖，展开后可逐条打开来源 */
  function renderPrefilterSimilar(t, ui) {
    if (!t.similar.length) return '';
    const open = Boolean(ui.radarSmart && ui.radarSmart.similar === t.id);
    const list = open ? `<ul class="rp-sim">${t.similar.map((x) => `<li><a href="${esc(x.url)}" target="_blank" rel="noopener" title="${esc(tweetTitleAttr(x))}"><b>@${esc(x.authorHandle)}</b> ${esc([...pickTweetText(x)].slice(0, 40).join(''))}</a></li>`).join('')}</ul>` : '';
    return `<button type="button" class="rp-fold" data-act="radar-smart-open" data-v="${esc(t.id)}" aria-expanded="${open ? 'true' : 'false'}">${L(`另有 ${t.similar.length} 条相似帖`, `${t.similar.length} similar post${t.similar.length > 1 ? 's' : ''}`)}</button>${list}`;
  }

  function renderPackImportPreview(bms, ui) {
    const packInput = String((ui && ui.bmPackInput) || '');
    const parsed = packInput.trim() && B && typeof B.parseBenchmarkPack === 'function'
      ? B.parseBenchmarkPack(packInput)
      : null;
    const bmSet = new Set((Array.isArray(bms) ? bms : []).map((b) => String(b.handle || '').toLowerCase()));
    if (parsed && parsed.ok) {
      const newCnt = parsed.creators.filter((c) => !bmSet.has(c.handle.toLowerCase())).length;
      const existCnt = parsed.creators.length - newCnt;
      const hasUpdateCards = parsed.creators.some((c) => bmSet.has(c.handle.toLowerCase()) && c.styleCard);
      const previewChips = parsed.creators.slice(0, 12).map((c) => {
        const exists = bmSet.has(c.handle.toLowerCase());
        return `<span class="bm-pack-prev-chip${exists ? ' exist' : ''}">${esc(c.name || c.handle)} <i>@${esc(c.handle)}</i>${c.styleCard ? ' ✦' : ''}</span>`;
      }).join('');
      return `<div class="bm-pack-prev">
        <div class="bm-pack-prev-st">${esc(L(
          `识别到 ${parsed.creators.length} 位分身（新增 ${newCnt} 位${existCnt ? `，已关注 ${existCnt} 位` : ''}）`,
          `Found ${parsed.creators.length} creator${parsed.creators.length > 1 ? 's' : ''} (${newCnt} new${existCnt ? `, ${existCnt} already watched` : ''})`
        ))}</div>
        <div class="bm-pack-chips">${previewChips}</div>
        ${hasUpdateCards ? `<label class="bm-pack-opt"><input type="checkbox" data-act="bm-pack-toggle-update-cards"${ui.bmPackUpdateCards ? ' checked' : ''}><span>${L('用分享包里的风格卡覆盖已有分身', 'Update style cards for existing creators')}</span></label>` : ''}
        <div class="bm-pack-foot">
          <span></span>
          <button type="button" class="mini-act solid" data-act="bm-pack-confirm-import">${L('确认导入并拉取', 'Import & Fetch')}</button>
        </div>
      </div>`;
    }
    if (packInput.trim()) {
      return `<div class="bm-err">${L('未识别到有效的分身分享码（需包含 XGURU-PACK:v1:... 或 JSON）', 'Invalid share pack (expects XGURU-PACK:v1:... or JSON)')}</div>`;
    }
    return '';
  }

  /**
   * 一个对标账号的风格卡：还没有时可提炼，有了可查看、重新提炼、编辑。
   * 对标详情页与写稿面板、巡检设置里的分身共用（X Creator OS）；编辑与报错只显示在对应的账号上。
   */
  function renderStyleCardBlock(m, ui, target) {
    const same = (h) => String(h || '').toLowerCase() === String(target.handle || '').toLowerCase();
    const postCnt = Array.isArray(target.posts) ? target.posts.length : 0;
    const isStyleBusy = Boolean(ui.bmStyleBusyHandle && same(ui.bmStyleBusyHandle));
    const isStyleEditing = Boolean(ui.bmStyleEditing) && (!ui.bmStyleEditFor || same(ui.bmStyleEditFor));
    const styleCard = target.styleCard && String(target.styleCard.text || '').trim() ? target.styleCard : null;
    const scEng = xcosEngineFor(m.settings || {});
    const scXcos = Boolean(scEng && scEng.id === 'xcos');
    const scNote = renderCopilotXcosEngineNote(m, 'styleCard', { handle: target.handle, hasPosts: postCnt > 0, redo: Boolean(styleCard) });
    const scErrHtml = ui.bmStyleError && (!ui.bmStyleErrorFor || same(ui.bmStyleErrorFor))
      ? `<div class="bm-err">${esc(ui.bmStyleError)}${scXcos ? ` <button type="button" class="chip-xs" data-act="xcos-open-options">${L('打开扩展设置', 'Open settings')}</button>` : ''}</div>`
      : '';
    const maxScLen = B && B.MAX_STYLE_CARD_LEN ? B.MAX_STYLE_CARD_LEN : 800;
    if (isStyleEditing) {
      const draftVal = ui.bmStyleDraft != null ? String(ui.bmStyleDraft) : (styleCard ? styleCard.text : '');
      return `<div class="bm-style-card editing">
        <div class="bm-sc-head">
          <span class="bm-sc-title">${ICONS.sparkle}<span>${L('编辑风格卡', 'Edit Style Card')}</span></span>
          <span class="bm-sc-cnt">${draftVal.length}/${maxScLen}</span>
        </div>
        <textarea class="bm-style-inp" rows="4" maxlength="${maxScLen}" placeholder="${L('写下你希望复刻的开场方式、段落节奏、语气习惯…', 'Describe opening hook, pacing, and tone rules…')}">${esc(draftVal)}</textarea>
        <div class="bm-sc-foot">
          <span>${styleCard ? `<button type="button" class="cp-mute" data-act="bm-style-clear" data-v="${esc(target.handle)}">${L('清空', 'Clear')}</button>` : ''}</span>
          <span class="bm-sc-btns">
            <button type="button" class="chip-xs" data-act="bm-style-cancel">${L('取消', 'Cancel')}</button>
            <button type="button" class="chip-xs pri" data-act="bm-style-save" data-v="${esc(target.handle)}">${L('保存', 'Save')}</button>
          </span>
        </div>
      </div>`;
    }
    if (styleCard) {
      const scLines = String(styleCard.text || '').split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
        const mColon = line.match(/^([^：:]{1,12}[：:])\s*(.+)$/);
        if (mColon) return `<div class="bm-sc-line"><b>${esc(mColon[1])}</b><span>${esc(mColon[2])}</span></div>`;
        return `<div class="bm-sc-line"><span>${esc(line)}</span></div>`;
      }).join('');
      return `<div class="bm-style-card">
        <div class="bm-sc-head">
          <span class="bm-sc-title">${ICONS.sparkle}<span>${L('TA 的风格卡', 'Style Card')}</span><span class="bm-sc-badge">${L('已生效', 'Active')}</span></span>
          <span class="bm-sc-acts">
            <button type="button" class="link-btn" data-act="bm-style-extract" data-v="${esc(target.handle)}"${isStyleBusy ? ' disabled' : ''}>${isStyleBusy ? L('提炼中…', 'Distilling…') : L('重新提炼', 'Redistill')}</button>
            <span class="bm-sc-dot" aria-hidden="true">·</span>
            <button type="button" class="link-btn" data-act="bm-style-edit" data-v="${esc(target.handle)}">${L('编辑', 'Edit')}</button>
          </span>
        </div>
        <div class="bm-sc-body">${scLines}</div>
        <div class="bm-sc-note">${L('写稿时与近期推文共同生效，支持手动微调', 'Applied alongside recent posts when drafting — editable anytime')}</div>
        ${scNote}
        ${scErrHtml}
      </div>`;
    }
    return `<div class="bm-style-card empty">
      <div class="bm-sc-empty-row">
        <span class="bm-sc-empty-txt">${L('提炼 3 条风格特征，与近期推文一起稳定复刻 TA 的写法', 'Distill 3 repeatable style traits to pair with recent posts')}</span>
        <button type="button" class="chip-xs pri" data-act="bm-style-extract" data-v="${esc(target.handle)}"${isStyleBusy ? ' disabled' : ''}>${ICONS.sparkle}<span>${isStyleBusy ? L('提炼中…', 'Distilling…') : L('提炼风格卡', 'Distill Card')}</span></button>
      </div>
      ${scNote}
      ${scErrHtml}
    </div>`;
  }

  function renderBenchmarksTab(m, ui) {
    const s = m.settings || {};
    const bms = (m.benchmarks && Array.isArray(m.benchmarks.list)) ? m.benchmarks.list : [];
    const cands = (m.benchmarks && Array.isArray(m.benchmarks.candidates)) ? m.benchmarks.candidates : [];
    const limited = m.rateLimitUntil && m.rateLimitUntil > m.now;
    const voicePerf = m.voicePerf || {};

    if (ui.bmDetailHandle) {
      const target = bms.find((b) => String(b.handle || '').toLowerCase() === String(ui.bmDetailHandle).toLowerCase());
      if (!target) {
        return `<div class="empty-card">${L('未找到该对标账号', 'Creator not found')} <button type="button" class="chip-xs" data-act="bm-back">${L('返回', 'Back')}</button></div>`;
      }
      const rangeDays = s.bmRange === 30 ? 30 : 7;
      const sortBy = s.bmSort === 'velocity' ? 'velocity' : 'views';
      const detail = B ? B.getBenchmarkTopPosts(target, { rangeDays, sortBy, now: m.now, limit: 8, lang: LANG }) : { top: [], summary: '' };
      const fetching = ui.bmFetchingHandle && ui.bmFetchingHandle.toLowerCase() === target.handle.toLowerCase();
      const postCnt = Array.isArray(target.posts) ? target.posts.length : 0;
      const perf = voicePerf[String(target.handle || '').toLowerCase()] || null;

      const header = `<div class="bm-dhead">
        <button type="button" class="back-btn" data-act="bm-back">${ICONS.back}<span>${L('对标近期爆款', 'Creator top posts')}</span></button>
        <div class="bm-dtools">
          <button type="button" class="icon-btn${fetching ? ' spinning' : ''}" data-act="bm-refresh-one" data-v="${esc(target.handle)}" title="${L('刷新该账号', 'Refresh creator')}"${fetching || limited ? ' disabled' : ''}>${ICONS.sync}</button>
          <button type="button" class="icon-btn" data-act="bm-remove" data-v="${esc(target.handle)}" title="${L('移出对标', 'Remove')}">${ICONS.trash}</button>
          <button type="button" class="mini-act solid bm-write-hero" data-act="bm-write-as" data-v="${esc(target.handle)}">${ICONS.sparkle}<span>${L('用 TA 风格写', 'Write as')}</span></button>
        </div>
      </div>
      <div class="bm-profile-wrap">
        <div class="bm-profile">
          ${target.avatar ? `<img class="bm-ava" src="${esc(target.avatar)}" alt="">` : `<span class="bm-ava fb">${esc(target.handle.slice(0, 1).toUpperCase())}</span>`}
          <div class="bm-pinfo">
            <b>${esc(target.name || target.handle)}</b>
            <span>@${esc(target.handle)} · ${L(`近30天已存 ${postCnt} 条`, `${postCnt} archived`)} · ${target.updatedAt ? L(`${fmtAgo(target.updatedAt, m.now)}更新`, `Updated ${fmtAgo(target.updatedAt, m.now)}`) : L('正在拉取…', 'Fetching…')}</span>
          </div>
        </div>
        ${perf && perf.count > 0 ? `<div class="bm-perf-strip">${esc(L(
          `用 TA 风格发过 ${perf.count} 篇${perf.avgImpressions > 0 ? ` · 平均曝光 ${fmtCount(perf.avgImpressions)}` : ''}${perf.liftPct != null ? `（${perf.liftPct >= 0 ? '高于' : '低于'}均值 ${perf.liftPct >= 0 ? '+' : ''}${perf.liftPct}%）` : ''}`,
          `Drafted ${perf.count} post${perf.count > 1 ? 's' : ''} in voice${perf.avgImpressions > 0 ? ` · avg ${fmtCount(perf.avgImpressions)} views` : ''}${perf.liftPct != null ? ` (${perf.liftPct >= 0 ? '+' : ''}${perf.liftPct}% vs avg)` : ''}`
        ))}</div>` : ''}
      </div>`;

      const styleCardHtml = renderStyleCardBlock(m, ui, target);

      const controls = `<div class="tophead small">
        <span class="segs">
          <button type="button" class="seg${rangeDays === 7 ? ' on' : ''}" data-act="bm-range" data-v="7">${L('近 7 天', '7 days')}</button>
          <button type="button" class="seg${rangeDays === 30 ? ' on' : ''}" data-act="bm-range" data-v="30">${L('近 30 天', '30 days')}</button>
        </span>
        <span class="segs">
          <button type="button" class="seg${sortBy === 'views' ? ' on' : ''}" data-act="bm-sort" data-v="views">${L('曝光', 'Views')}</button>
          <button type="button" class="seg${sortBy === 'velocity' ? ' on' : ''}" data-act="bm-sort" data-v="velocity">${L('流速', 'Velocity')}</button>
        </span>
      </div>${(() => { const opp = oppUi(m.now); return opp && opp.ask('session') ? opp.html('benchmarkButton', target.handle) : ''; })()}`;

      if (target.lastError && !detail.top.length) {
        return `${header}${styleCardHtml}${controls}<div class="empty-card warn">${esc(target.lastError)}</div>`;
      }
      if (!detail.top.length) {
        return `${header}${styleCardHtml}${controls}<div class="empty-card">${fetching ? L('正在从 X 网页拉取该账号近期推文…', 'Loading creator posts from X…') : L(`近 ${rangeDays} 天暂无归档推文，可点右上角刷新按钮同步。`, `No posts archived in last ${rangeDays} days. Click refresh above.`)}</div>`;
      }

      const maxMetric = Math.max(1, ...detail.top.map((p) => sortBy === 'velocity' ? (p.velocity || 0) : (p.views || 0)));
      const ins = detail.summary
        ? `<div class="insight"><div class="ins-h">${L('爆款特征解读', 'Top post patterns')}</div><div class="ins-b">${esc(detail.summary)}</div></div>`
        : '';
      const postsHtml = detail.top.map((p, i) => {
        const val = sortBy === 'velocity' ? p.velocity : p.views;
        const pct = Math.max(4, Math.round((val / maxMetric) * 100));
        const displayText = pickTweetText(p);
        const snippet = [...displayText].slice(0, 44).join('') + ([...displayText].length > 44 ? '…' : '');
        return `<div class="cp-row${i < 3 ? ` r${i + 1}` : ''}">
          <span class="n">${i + 1}</span>
          <div class="cp-row-main">
            <a class="cp-row-link" href="${esc(p.url)}" target="_blank" rel="noopener" title="${esc(tweetTitleAttr(p))}">
              <span class="cp-row-txt">${esc(snippet)}</span>
            </a>
            <div class="cp-row-meta">
              <span class="pbar"><i style="width:${pct}%"></i></span>
              ${sortBy === 'velocity' ? renderVelocityBadge(p.velocity) : `<b>${esc(fmtCount(p.views))}</b>`}
              <span>· ${L('互动', 'Eng')} ${(Number(p.engRate || 0) * 100).toFixed(1)}%${p.bookmarks ? ` · ${L('藏', 'Saves')} ${fmtCount(p.bookmarks)}` : ''}</span>
            </div>
          </div>
          <div class="cp-row-btns">
            <button type="button" class="chip-xs pri" data-act="copilot-open" data-src="bm" data-bm="${esc(target.handle)}" data-v="${esc(p.id)}">${ICONS.sparkle}<span>${L('借势写', 'Draft')}</span></button>
          </div>
        </div>`;
      }).join('');
      return `${header}${styleCardHtml}${controls}${ins}<div class="cp-list">${postsHtml}</div>`;
    }

    const activeTrack = s.bmTrack || 'all';
    const tracks = [{ id: 'all', zh: '全部', en: 'All' }].concat(B ? B.PRESET_TRACKS : []);
    const trackPills = tracks.map((t) =>
      `<button type="button" class="pill-f${activeTrack === t.id ? ' on' : ''}" data-act="bm-track" data-v="${t.id}">${esc(LANG === 'en' ? t.en : t.zh)}</button>`
    ).join('');

    const drawerOpen = ui.bmAddOpen != null ? Boolean(ui.bmAddOpen) : !bms.length;
    const topTools = `<div class="sub-bar bm-top">
      <div class="pill-filters scroll-x">${trackPills}</div>
    </div>`;
    const addBar = `<div class="bm-add-row">
      <input type="text" class="bm-inp" data-bm-input="1" placeholder="${L('输入 @handle 或主页链接', '@handle or x.com URL')}">
      <button type="button" class="mini-act solid" data-act="bm-add-submit">${L('添加', 'Add')}</button>
      <button type="button" class="mini-act bm-discover-btn${drawerOpen ? ' open' : ''}" data-act="bm-toggle-add" aria-expanded="${drawerOpen ? 'true' : 'false'}" title="${drawerOpen ? L('收起推荐博主', 'Hide recommended creators') : L('展开推荐博主', 'Browse recommended creators')}">
        <span>${L('推荐博主', 'Discover')}</span>
        <svg class="bm-chev" viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg>
      </button>
    </div>${ui.bmAddError ? `<div class="bm-err">${esc(ui.bmAddError)}</div>` : ''}`;

    let addDrawer = '';
    if (drawerOpen) {
      const curTrack = activeTrack === 'all' ? 'ai_tools' : activeTrack;
      const presets = (B ? B.PRESET_CREATORS : []).filter((p) => activeTrack === 'all' || p.track === curTrack);
      const bmSet = new Set(bms.map((b) => String(b.handle || '').toLowerCase()));
      const avatarByHandle = new Map();
      const radarItems = m && m.radar && Array.isArray(m.radar.items) ? m.radar.items : [];
      for (const it of radarItems) {
        const h = String((it && (it.authorHandle || (it.author && it.author.handle) || it.handle)) || '').trim().toLowerCase();
        const av = String((it && (it.authorAvatar || (it.author && it.author.avatar) || it.avatar)) || '').trim();
        if (h && av) avatarByHandle.set(h, av);
      }
      for (const c of cands) {
        const h = String((c && c.handle) || '').trim().toLowerCase();
        const av = String((c && c.avatar) || '').trim();
        if (h && av) avatarByHandle.set(h, av);
      }
      for (const b of bms) {
        const h = String((b && b.handle) || '').trim().toLowerCase();
        const av = String((b && b.avatar) || '').trim();
        if (h && av) avatarByHandle.set(h, av);
      }
      if (m && m.handle && m.avatar) {
        avatarByHandle.set(String(m.handle).trim().toLowerCase(), String(m.avatar).trim());
      }
      const candByHandle = new Map();
      for (const c of cands) {
        const ch = String((c && c.handle) || '').trim();
        if (!ch) continue;
        candByHandle.set(ch.toLowerCase(), {
          handle: ch,
          name: String((c && c.name) || ch),
          avatar: String((c && c.avatar) || ''),
          maxViews: Number(c && c.maxViews) || 0,
        });
      }
      const seenHandles = new Set();
      const cards = [];
      const pushCard = (item, candInfo) => {
        const ih = String((item && item.handle) || '').trim();
        const key = ih.toLowerCase();
        if (!key || seenHandles.has(key)) return;
        seenHandles.add(key);
        cards.push({
          handle: ih,
          name: String((item && item.name) || (candInfo && candInfo.name) || ih),
          avatar: String((item && item.avatar) || (candInfo && candInfo.avatar) || ''),
          isCand: Boolean(candInfo),
          maxViews: candInfo ? candInfo.maxViews : 0,
        });
      };
      if (activeTrack === 'all') {
        for (const c of cands) {
          const key = String((c && c.handle) || '').trim().toLowerCase();
          if (key) pushCard(c, candByHandle.get(key));
        }
        for (const p of presets) pushCard(p, null);
      } else {
        for (const p of presets) {
          const key = String((p && p.handle) || '').trim().toLowerCase();
          pushCard(p, key ? candByHandle.get(key) || null : null);
        }
        for (const c of cands) {
          const key = String((c && c.handle) || '').trim().toLowerCase();
          if (key) pushCard(c, candByHandle.get(key));
        }
      }
      const presetChips = cards.map((c) => {
        const key = c.handle.toLowerCase();
        const added = bmSet.has(key);
        const rawAv = avatarByHandle.get(key) || c.avatar || '';
        const safeAv = /^https?:\/\//i.test(rawAv) ? esc(rawAv) : '';
        const initCh = (Array.from(String(c.name || c.handle || '?').trim())[0] || '?').toUpperCase();
        const tagText = c.isCand
          ? (c.maxViews > 0 ? `🔥 ${esc(fmtCount(c.maxViews))}` : esc(L('同频爆款', 'Spotted')))
          : '';
        const titleText = c.isCand
          ? (c.maxViews > 0
            ? L(`同频高爆款博主 · 最高曝光 ${fmtCount(c.maxViews)}`, `Spotted creator · Peak ${fmtCount(c.maxViews)}`)
            : L('同频高爆款博主', 'Spotted creator'))
          : '';
        const titleAttr = titleText ? ` title="${esc(titleText)}"` : '';
        const inner = `<span class="preset-badge" aria-hidden="true">${added ? '✓' : '+'}</span>`
          + `<span class="preset-ava"><span class="preset-ava-fb">${esc(initCh)}</span>${safeAv ? `<img class="preset-ava-img" src="${safeAv}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</span>`
          + `<span class="preset-name">${esc(c.name)}</span>`
          + `<span class="preset-handle">@${esc(c.handle)}</span>`
          + (tagText ? `<span class="preset-tag" aria-hidden="true">${tagText}</span>` : '');
        const act = c.isCand ? 'bm-cand-add' : 'bm-add-preset';
        if (c.isCand && !added) {
          return `<div class="preset-card is-cand" role="button" tabindex="0" data-act="${act}" data-v="${esc(c.handle)}"${titleAttr}>`
            + `<button type="button" class="preset-dismiss" data-act="bm-cand-dismiss" data-v="${esc(c.handle)}" title="${L('忽略推荐', 'Dismiss')}" aria-label="${L('忽略推荐', 'Dismiss')}">×</button>`
            + inner
            + `</div>`;
        }
        return `<button type="button" class="preset-card${c.isCand ? ' is-cand' : ''}${added ? ' added' : ''}" data-act="${act}" data-v="${esc(c.handle)}"${added ? ' disabled' : ''}${titleAttr}>${inner}</button>`;
      }).join('');
      addDrawer = `<div class="bm-add-box">
        <div class="bm-preset-head">
          <span>${L('快速关注宝藏博主', 'Quick-follow creators')}</span>
          ${activeTrack !== 'all' ? `<button type="button" class="link-btn" data-act="bm-add-track" data-v="${esc(activeTrack)}">${L('一键加入本赛道', 'Add whole track')}</button>` : ''}
        </div>
        <div class="bm-preset-grid">${presetChips}</div>
      </div>`;
    }

    const filteredBms = bms.filter((b) => activeTrack === 'all' || b.track === activeTrack);
    const utilBar = `<div class="bm-util-bar">
      <span class="bm-util-st">${bms.length ? L(`已关注 ${bms.length} 位分身 · 自动保鲜`, `${bms.length} persona${bms.length === 1 ? '' : 's'} · auto-fresh`) : L('添加或导入分身包即可使用', 'Add or import a persona pack')}</span>
      <span class="bm-util-acts">
        ${xcosUiOn() ? '' : `<button type="button" class="chip-xs bm-official-btn${ui.bmPackMode === 'official' ? ' pri' : ''}" data-act="bm-pack-official-open">✦ ${L('官方精选包', 'Official Packs')}</button>`}
        <button type="button" class="chip-xs${ui.bmPackMode === 'import' ? ' pri' : ''}" data-act="bm-pack-import-open">${L('导入', 'Import')}</button>
        ${bms.length ? `<button type="button" class="chip-xs${ui.bmPackMode === 'export' ? ' pri' : ''}" data-act="bm-pack-export-open">${L('分享分身包', 'Share Pack')}</button>` : ''}
      </span>
    </div>`;

    let packBox = '';
    if (ui.bmPackMode === 'export' && bms.length) {
      const selSet = Array.isArray(ui.bmPackSelected)
        ? new Set(ui.bmPackSelected.map((x) => String(x || '').toLowerCase()))
        : new Set(bms.map((b) => String(b.handle || '').toLowerCase()));
      const incCards = ui.bmPackIncludeCards !== false;
      const chipsHtml = bms.map((b) => {
        const on = selSet.has(String(b.handle || '').toLowerCase());
        return `<button type="button" class="bm-pack-chip${on ? ' on' : ''}" data-act="bm-pack-toggle-item" data-v="${esc(b.handle)}" aria-pressed="${on ? 'true' : 'false'}">${on ? '✓ ' : ''}${esc(b.name || b.handle)}</button>`;
      }).join('');
      packBox = `<div class="bm-pack-box">
        <div class="bm-pack-head">
          <b>${L('分享写作分身包', 'Share Persona Pack')}</b>
          <button type="button" class="bm-pack-x" data-act="bm-pack-close" aria-label="${L('关闭', 'Close')}">✕</button>
        </div>
        <div class="bm-pack-chips">${chipsHtml}</div>
        <label class="bm-pack-opt">
          <input type="checkbox" data-act="bm-pack-toggle-cards"${incCards ? ' checked' : ''}>
          <span>${L('附带已提炼的风格卡（不含个人数据）', 'Include style cards (zero private data)')}</span>
        </label>
        <div class="bm-pack-foot">
          <span class="bm-pack-cnt">${L(`已选 ${selSet.size} 位`, `${selSet.size} selected`)}</span>
          <button type="button" class="mini-act solid" data-act="bm-pack-copy"${selSet.size === 0 ? ' disabled' : ''}>${L('复制分享包', 'Copy Share Pack')}</button>
        </div>
        ${ui.bmPackNotice ? `<div class="bm-pack-note">${esc(ui.bmPackNotice)}</div>` : ''}
      </div>`;
    } else if (ui.bmPackMode === 'import') {
      const packInput = String(ui.bmPackInput || '');
      const previewHtml = renderPackImportPreview(bms, ui);
      packBox = `<div class="bm-pack-box">
        <div class="bm-pack-head">
          <b>${L('导入分身分享包', 'Import Persona Pack')}</b>
          <button type="button" class="bm-pack-x" data-act="bm-pack-close" aria-label="${L('关闭', 'Close')}">✕</button>
        </div>
        <textarea class="bm-pack-inp" rows="3" placeholder="${L('粘贴整段群分享消息或 XGURU-PACK:v1:... 分享码', 'Paste shared message or XGURU-PACK:v1:... code')}">${esc(packInput)}</textarea>
        <div class="bm-pack-prev-wrap">${previewHtml}</div>
        ${ui.bmPackNotice ? `<div class="bm-pack-note">${esc(ui.bmPackNotice)}</div>` : ''}
      </div>`;
    } else if (ui.bmPackMode === 'official') {
      const packs = Array.isArray(ui.officialPacks) ? ui.officialPacks : [];
      const acctLike = { benchmarks: m.benchmarks };
      let bodyHtml = '';
      if (ui.officialPacksLoading) {
        bodyHtml = `<div class="bm-opack-empty">${L('正在拉取官方精选分身包…', 'Loading curated persona packs…')}</div>`;
      } else if (ui.officialPacksError) {
        bodyHtml = `<div class="bm-opack-empty err">
          <span>${esc(ui.officialPacksError)}</span>
          <button type="button" class="chip-xs" data-act="bm-pack-official-refresh">${L('重试', 'Retry')}</button>
        </div>`;
      } else if (!packs.length) {
        bodyHtml = `<div class="bm-opack-empty">
          <span>${L('暂无可用官方分身包，点刷新重新获取', 'No curated packs loaded yet')}</span>
          <button type="button" class="chip-xs" data-act="bm-pack-official-refresh">${L('刷新', 'Refresh')}</button>
        </div>`;
      } else {
        bodyHtml = `<div class="bm-opack-list">${packs.map((pack) => {
          const title = LANG === 'en' ? (pack.titleEn || pack.titleZh || pack.id) : (pack.titleZh || pack.titleEn || pack.id);
          const desc = LANG === 'en' ? (pack.descEn || pack.descZh || '') : (pack.descZh || pack.descEn || '');
          const trackTxt = B ? B.trackLabel(pack.track, LANG) : String(pack.track || '');
          const items = Array.isArray(pack.creators) && pack.creators.length
            ? pack.creators
            : (Array.isArray(pack.creatorPreviews) ? pack.creatorPreviews : []);
          const cnt = Number(pack.creatorCount) || items.length;
          const canInstall = Boolean(s.proActive && Array.isArray(pack.creators) && pack.creators.length);
          const state = B && typeof B.computeOfficialPackInstallState === 'function'
            ? B.computeOfficialPackInstallState(acctLike, pack)
            : { allInstalled: false };
          const avasHtml = items.slice(0, 4).map((c) => {
            const safeAv = c && /^https?:\/\//i.test(String(c.avatar || '')) ? esc(c.avatar) : '';
            const fb = esc((String((c && (c.name || c.handle)) || '?').trim()[0] || '?').toUpperCase());
            return safeAv
              ? `<img class="bm-opack-ava" src="${safeAv}" alt="" loading="lazy" referrerpolicy="no-referrer">`
              : `<span class="bm-opack-ava fb">${fb}</span>`;
          }).join('');
          const namesSummary = items.slice(0, 3).map((c) => c.name || `@${c.handle}`).join(LANG === 'en' ? ', ' : '、')
            + (items.length > 3 ? (LANG === 'en' ? ` +${items.length - 3}` : ` 等${items.length}位`) : '');
          const actionHtml = canInstall
            ? (state.allInstalled
              ? `<span class="bm-opack-done">✓ ${L('已安装', 'Installed')}</span>
                 <button type="button" class="chip-xs" data-act="bm-pack-official-install" data-v="${esc(pack.id)}" title="${L('同步官方最新风格卡', 'Refresh official style cards')}">${L('更新风格卡', 'Update Cards')}</button>`
              : `<button type="button" class="mini-act solid" data-act="bm-pack-official-install" data-v="${esc(pack.id)}">${L('一键导入', 'Install')}</button>`)
            : `<button type="button" class="mini-act bm-opack-lock" data-act="pro-panel">👑 ${L('Pro 解锁', 'Unlock Pro')}</button>`;
          return `<div class="bm-opack-card" data-opack-id="${esc(pack.id)}">
            <div class="bm-opack-top">
              <div class="bm-opack-title"><b>${esc(title)}</b>${trackTxt ? `<span class="bm-tchip">${esc(trackTxt)}</span>` : ''}</div>
              <span class="bm-opack-meta">${esc(L(`${cnt} 位 · 含风格卡`, `${cnt} creators · style cards`))}</span>
            </div>
            ${desc ? `<div class="bm-opack-desc">${esc(desc)}</div>` : ''}
            <div class="bm-opack-foot">
              <div class="bm-opack-creators">
                <span class="bm-opack-avas">${avasHtml}</span>
                <span class="bm-opack-names">${esc(namesSummary)}</span>
              </div>
              <div class="bm-opack-acts">${actionHtml}</div>
            </div>
          </div>`;
        }).join('')}</div>`;
      }
      packBox = `<div class="bm-pack-box is-official" data-official-packs-box="1">
        <div class="bm-pack-head">
          <div class="bm-pack-head-l">
            <b>✦ ${L('官方精选博主分身包', 'Official Curated Packs')}</b>
            ${ui.officialPacksVersion ? `<span class="bm-pack-ver">v${esc(ui.officialPacksVersion)}</span>` : ''}
          </div>
          <div class="bm-pack-head-r">
            <button type="button" class="chip-xs" data-act="bm-pack-official-refresh"${ui.officialPacksLoading ? ' disabled' : ''}>${L('刷新', 'Refresh')}</button>
            <button type="button" class="bm-pack-x" data-act="bm-pack-close" aria-label="${L('关闭', 'Close')}">✕</button>
          </div>
        </div>
        ${bodyHtml}
        ${ui.bmPackNotice ? `<div class="bm-pack-note">${esc(ui.bmPackNotice)}</div>` : ''}
      </div>`;
    }

    let listHtml = '';
    if (!filteredBms.length) {
      listHtml = `<div class="empty-card">${bms.length ? L('当前分组下暂无对标账号，点上方预设或手动添加即可。', 'No creators in this track yet.') : L('从上方一键导入预设赛道，或输入任意 @handle 开始追踪对标近期爆款。', 'Pick starter creators above or add any @handle to track their recent hits.')}</div>`;
    } else {
      listHtml = `<div class="bm-list">${filteredBms.map((b) => {
        const perf = voicePerf[String(b.handle || '').toLowerCase()] || null;
        const subMetric = b.maxViews7d > 0
          ? L(`7天峰值 ${fmtCount(b.maxViews7d)}`, `7d peak ${fmtCount(b.maxViews7d)}`)
          : (b.updatedAt ? L('近7天暂无记录', 'No 7d posts') : L('待拉取', 'Tap to load'));
        const tLbl = B ? B.trackLabel(b.track, LANG) : '';
        const postCnt = Array.isArray(b.posts) ? b.posts.length : 0;
        const badgeHtml = perf && perf.count > 0
          ? `<span class="bm-perf-pill">${esc(perf.avgImpressions > 0
            ? L(`分身 ${perf.count}篇 · 均曝 ${fmtCount(perf.avgImpressions)}`, `${perf.count} posts · ${fmtCount(perf.avgImpressions)}`)
            : L(`分身 ${perf.count}篇`, `${perf.count} in voice`))}</span>`
          : (b.styleCard && b.styleCard.text
            ? `<span class="bm-tag-pill">${L('风格卡已生成', 'Style card')}</span>`
            : (postCnt > 0 ? `<span class="bm-tag-pill">${L(`已存 ${postCnt} 条`, `${postCnt} posts`)}</span>` : ''));
        return `<div class="bm-row" role="button" tabindex="0" data-act="bm-open" data-v="${esc(b.handle)}">
          ${b.avatar ? `<img class="bm-ava" src="${esc(b.avatar)}" alt="">` : `<span class="bm-ava fb">${esc(b.handle.slice(0, 1).toUpperCase())}</span>`}
          <div class="bm-rmain">
            <div class="bm-rname"><b>${esc(b.name || b.handle)}</b>${tLbl ? `<span class="bm-tchip">${esc(tLbl)}</span>` : ''}</div>
            <div class="bm-rhandle">@${esc(b.handle)} · ${esc(subMetric)}</div>
          </div>
          <div class="bm-rside">
            ${badgeHtml}
            <button type="button" class="chip-xs pri bm-write-btn" data-act="bm-write-as" data-v="${esc(b.handle)}" title="${esc(L(`用 ${b.name || b.handle} 的风格写一条`, `Draft in ${b.name || b.handle}'s voice`))}">${ICONS.sparkle}<span>${L('写', 'Draft')}</span></button>
          </div>
        </div>`;
      }).join('')}</div>`;
    }

    return `${topTools}${addBar}${addDrawer}${utilBar}${packBox}${listHtml}`;
  }

  function renderBenchmarksFoot(m, ui) {
    if (ui && ui.bmDetailHandle) return '';
    const bms = (m.benchmarks && Array.isArray(m.benchmarks.list)) ? m.benchmarks.list : [];
    if (!bms.length) return '';
    const limited = m.rateLimitUntil && m.rateLimitUntil > m.now;
    const coolMin = limited ? Math.max(1, Math.ceil((m.rateLimitUntil - m.now) / 60000)) : 0;
    return `<div class="bm-foot bm-foot-pinned">
      <span class="bm-sync-st">${limited ? L(`限流冷却中（约 ${coolMin}m）`, `Rate limit (${coolMin}m)`) : (ui.bmSyncing ? esc(ui.bmSyncProgress || L('正在轮流更新…', 'Refreshing…')) : (m.benchmarks && m.benchmarks.updatedAt ? L(`${fmtAgo(m.benchmarks.updatedAt, m.now)}同步 · 自动轮转`, `Synced ${fmtAgo(m.benchmarks.updatedAt, m.now)} · Auto`) : L('自动轮转更新', 'Auto round-robin')))}</span>
      <button type="button" class="mini-act" data-act="bm-sync-all"${ui.bmSyncing || limited ? ' disabled' : ''}>${ui.bmSyncing ? L('同步中', 'Syncing') : L('全部刷新', 'Refresh all')}</button>
    </div>`;
  }

  function copilotTplIconUrl(t) {
    const path = (t && t.iconPath) || (t && t.id ? `icons/tpl-${t.id}.png` : '');
    return path ? extUrl(path) : '';
  }

  /** X Creator OS：写作分身的排序与输入匹配（xcos-voices.js）；没开启时返回 null，保持上游的样子 */
  function voicesApi() {
    const VX = (root.XP && root.XP.xcosVoices) || null;
    return VX && xcosUiOn() ? VX : null;
  }

  /**
   * 「临时 @账号」输入框下面的候选：分身库里匹配到的在前，库里没有的有效账号最后一行可以添加。
   * 输入时由 main.js 直接换掉这一块（不重绘输入框，光标与输入法不受影响）。返回 { html, count, active }。
   */
  function voiceSuggestView(m, draft, idx, scope, submitAct) {
    const VX = voicesApi();
    if (!VX || !String(draft || '').trim()) return { html: '', count: 0, active: '' };
    const bms = (m && m.benchmarks && Array.isArray(m.benchmarks.list)) ? m.benchmarks.list : [];
    const sug = VX.suggest(bms, draft);
    const count = VX.handlesOf(sug).length;
    if (!count) {
      return { html: `<div class="cp-qv-none" role="status">${L('分身库里没有匹配的；输入完整的 @账号 可以添加新的', 'No match in your library. Enter a full @handle to add a new one')}</div>`, count: 0, active: '' };
    }
    const cur = Math.max(0, Math.min(count - 1, Number(idx) || 0));
    const optId = (i) => `xcos-qv-${scope}-${i}`;
    const opt = (i, handle, inner) => `<button type="button" class="cp-qv-opt${i === cur ? ' on' : ''}" id="${esc(optId(i))}" role="option" tabindex="-1" aria-selected="${i === cur ? 'true' : 'false'}" data-act="${esc(submitAct)}" data-v="${esc(handle)}">${inner}</button>`;
    const rows = sug.rows.map((bm, i) => {
      const av = bm.avatar && /^https?:\/\//i.test(bm.avatar)
        ? `<img class="cp-v-ava" src="${esc(bm.avatar)}" alt="">`
        : `<span class="cp-v-ava fb">${esc(String(bm.name || bm.handle).slice(0, 1).toUpperCase())}</span>`;
      const card = bm.styleCard && String(bm.styleCard.text || '').trim() ? `<span class="cp-qv-tag">${L('风格卡', 'Card')}</span>` : '';
      return opt(i, bm.handle, `${av}<span class="cp-qv-n">${esc(bm.name || bm.handle)}</span><span class="cp-qv-h">@${esc(bm.handle)}</span>${card}`);
    });
    if (sug.add) rows.push(opt(rows.length, sug.add, `<span class="cp-v-ava fb" aria-hidden="true">+</span><span class="cp-qv-n">${L('添加新账号', 'Add new')}</span><span class="cp-qv-h">@${esc(sug.add)}</span>`));
    return { html: `<div class="cp-qv-list" id="xcos-qv-${esc(scope)}" role="listbox" aria-label="${L('匹配的分身', 'Matching personas')}">${rows.join('')}</div>`, count, active: optId(cur) };
  }

  function renderVoicePicker(m, opts) {
    const o = opts || {};
    const scope = String(o.scope || 'copilot');
    const VX = voicesApi();
    const acts = Object.assign({
      select: 'copilot-voice',
      quickToggle: 'copilot-quick-voice-toggle',
      quickSubmit: 'copilot-quick-voice-submit',
      quickAuthor: 'copilot-quick-voice-author',
      refresh: 'copilot-voice-refresh',
      styleCard: 'copilot-style-card-open',
      goBm: 'copilot-go-bm',
    }, o.actions || {});
    const bms = (m && m.benchmarks && Array.isArray(m.benchmarks.list)) ? m.benchmarks.list : [];
    const rawVoiceHandle = String(o.selectedHandle || '').replace(/^@+/, '').trim();
    const activeVoiceBm = o.activeVoiceBm !== undefined
      ? o.activeVoiceBm
      : (rawVoiceHandle ? bms.find((b) => b && String(b.handle || '').toLowerCase() === rawVoiceHandle.toLowerCase()) || null : null);
    const activeVoiceHandle = activeVoiceBm ? String(activeVoiceBm.handle || '') : '';
    const activeVoiceName = activeVoiceBm ? (activeVoiceBm.name || activeVoiceBm.handle) : '';
    // X Creator OS：当前选中的排在「我的风格」后面，其余按使用次数
    const sortedBms = VX ? VX.order(bms, activeVoiceHandle)
      : (B && typeof B.sortBenchmarksForVoice === 'function' ? B.sortBenchmarksForVoice(bms) : bms);
    const cachedVoiceSet = o.cachedVoiceSet instanceof Set ? o.cachedVoiceSet : new Set();

    const selfCached = cachedVoiceSet.has('');
    const selfAvaHtml = m && m.avatar
      ? `<img class="cp-v-ava" src="${esc(m.avatar)}" alt="">`
      : `<span class="cp-v-ava fb">${esc(String((m && m.handle) || 'M').slice(0, 1).toUpperCase())}</span>`;
    const selfChip = `<button type="button" class="cp-v-chip${!activeVoiceHandle ? ' on' : ''}" data-act="${esc(acts.select)}" data-v="" aria-pressed="${!activeVoiceHandle ? 'true' : 'false'}">
      <span class="cp-v-avawrap">${selfAvaHtml}${selfCached ? '<i class="cp-v-dot" aria-hidden="true"></i>' : ''}</span>
      <span class="cp-v-name">${L('我的风格', 'My Voice')}</span>
    </button>`;
    const bmChips = sortedBms.slice(0, 12).map((b) => {
      const on = activeVoiceHandle.toLowerCase() === String(b.handle || '').toLowerCase();
      const hasCached = cachedVoiceSet.has(String(b.handle || '').toLowerCase());
      const av = b.avatar && /^https?:\/\//i.test(b.avatar)
        ? `<img class="cp-v-ava" src="${esc(b.avatar)}" alt="">`
        : `<span class="cp-v-ava fb">${esc(String(b.name || b.handle || '?').slice(0, 1).toUpperCase())}</span>`;
      return `<button type="button" class="cp-v-chip${on ? ' on' : ''}" data-act="${esc(acts.select)}" data-v="${esc(b.handle)}" aria-pressed="${on ? 'true' : 'false'}" title="@${esc(b.handle)}">
        <span class="cp-v-avawrap">${av}${hasCached ? '<i class="cp-v-dot" aria-hidden="true"></i>' : ''}</span>
        <span class="cp-v-name">${esc(b.name || b.handle)}</span>
      </button>`;
    }).join('');
    const addMoreChip = o.showAddMore === false
      ? ''
      : `<button type="button" class="cp-v-chip add" data-act="${esc(acts.goBm)}" title="${L('去对标库管理更多分身', 'Manage watchlist personas')}">+ ${L('对标', 'Watch')}</button>`;

    const quickBoxOpen = Boolean(o.quickOpen);
    const srcAuthor = String(o.sourceAuthor || '').replace(/^@+/, '').trim();
    const srcAuthorInBm = Boolean(srcAuthor && bms.some((b) => String(b.handle || '').toLowerCase() === srcAuthor.toLowerCase()));
    const quickAuthorBtn = srcAuthor && !srcAuthorInBm && acts.quickAuthor
      ? `<button type="button" class="chip-xs" data-act="${esc(acts.quickAuthor)}" data-v="${esc(srcAuthor)}">${L(`用 @${srcAuthor} 作为分身`, `Use @${srcAuthor}`)}</button>`
      : '';
    const sug = quickBoxOpen && VX ? voiceSuggestView(m, o.quickDraft, o.quickIdx, scope, acts.quickSubmit) : null;
    const quickInpAttrs = sug
      ? ` role="combobox" autocomplete="off" spellcheck="false" aria-autocomplete="list" aria-controls="xcos-qv-${esc(scope)}" aria-expanded="${sug.count ? 'true' : 'false'}"${sug.active ? ` aria-activedescendant="${esc(sug.active)}"` : ''} aria-label="${L('输入名字或 @账号', 'Name or @handle')}"`
      : '';
    const quickPlaceholder = sug
      ? L('输入名字或 @账号，先从分身库匹配', 'Name or @handle — library first')
      : L('输入 @handle 设为分身并加入对标', 'Enter @handle to use as persona');
    const quickBoxHtml = quickBoxOpen
      ? `<div class="cp-quick-voice-box">
          <div class="cp-qv-row">
            <input type="text" class="cp-quick-voice-inp" data-vp-quick-inp="${esc(scope)}" placeholder="${quickPlaceholder}" value="${esc(o.quickDraft || '')}"${quickInpAttrs}>
            <button type="button" class="chip-xs pri" data-act="${esc(acts.quickSubmit)}">${L('设为分身', 'Use')}</button>
          </div>
          ${sug ? `<div class="cp-qv-sug">${sug.html}</div>` : ''}
          ${quickAuthorBtn ? `<div class="cp-qv-hint">${quickAuthorBtn}</div>` : ''}
          ${o.quickError ? `<div class="bm-err">${esc(o.quickError)}</div>` : ''}
        </div>`
      : '';

    let voiceMetaHtml = '';
    let voiceCardHtml = '';
    if (activeVoiceBm) {
      const samplePack = o.samplePack !== undefined
        ? o.samplePack
        : (B && typeof B.extractBenchmarkVoiceSamples === 'function'
          ? B.extractBenchmarkVoiceSamples(activeVoiceBm, { now: m && m.now })
          : null);
      const fetchingVoice = Boolean(
        o.syncing ||
        (o.fetchingHandle && String(o.fetchingHandle).toLowerCase() === activeVoiceHandle.toLowerCase())
      );
      const cnt = samplePack ? samplePack.samples.length : 0;
      const r7Cnt = samplePack ? samplePack.recent7dCount : 0;
      let statusTxt = '';
      if (fetchingVoice) {
        statusTxt = L(`正在拉取 ${activeVoiceName} 近期推文…`, `Fetching ${activeVoiceName}'s posts…`);
      } else if (cnt >= 5) {
        const shownCnt = r7Cnt > 0 ? r7Cnt : cnt;
        statusTxt = r7Cnt > 0
          ? L(`参考 ${activeVoiceName} 近7天 ${shownCnt}条 · ${fmtAgo(activeVoiceBm.updatedAt, m.now)}`, `${shownCnt} posts from ${activeVoiceName} (7d) · ${fmtAgo(activeVoiceBm.updatedAt, m.now)}`)
          : L(`参考 ${activeVoiceName} ${cnt}条 · ${fmtAgo(activeVoiceBm.updatedAt, m.now)}`, `${cnt} posts from ${activeVoiceName} · ${fmtAgo(activeVoiceBm.updatedAt, m.now)}`);
      } else if (cnt > 0) {
        statusTxt = L(`${activeVoiceName} 样本偏少（${cnt} 条），可点右侧刷新补齐`, `Low samples (${cnt}) for ${activeVoiceName} — refresh`);
      } else {
        statusTxt = L(`尚未缓存 ${activeVoiceName} 近期推文，写稿时自动拉取`, `No cached posts for ${activeVoiceName} — auto-fetches`);
      }
      const hasCard = Boolean(activeVoiceBm.styleCard && String(activeVoiceBm.styleCard.text || '').trim());
      const styleBusy = Boolean(o.styleBusyHandle && String(o.styleBusyHandle).toLowerCase() === activeVoiceHandle.toLowerCase());
      // X Creator OS：风格卡就在分身下面展开，不离开当前窗口（主面板不在的页面上，跳去详情页等于窗口直接消失）
      const cardOpen = Boolean(VX && acts.styleCard && o.styleCardFor && String(o.styleCardFor).toLowerCase() === activeVoiceHandle.toLowerCase());
      if (cardOpen) voiceCardHtml = `<div class="cp-vm-card">${renderStyleCardBlock(m, o.ui || {}, activeVoiceBm)}</div>`;
      const pillEng = xcosEngineFor(m && m.settings);
      const pillTitle = VX
        ? ` aria-expanded="${cardOpen ? 'true' : 'false'}" title="${esc(cardOpen
          ? L('收起风格卡', 'Hide the style card')
          : (hasCard
            ? L('在这里查看、编辑或重新提炼风格卡', 'View, edit or redistill the style card here')
            : (pillEng && pillEng.id === 'xcos'
              ? L('在这里展开：先看发送范围，再点「提炼风格卡」', 'Opens here: review what is sent, then distill')
              : L('按 TA 的近期推文提炼风格卡', 'Distill a style card from recent posts'))))}"`
        : '';
      voiceMetaHtml = `<div class="cp-voice-meta">
        <span class="cp-vm-txt" title="${esc(statusTxt)}">${esc(statusTxt)}</span>
        <span class="cp-vm-acts">
          ${acts.styleCard ? `<button type="button" class="cp-vm-pill${hasCard ? ' on' : ''}" data-act="${esc(acts.styleCard)}" data-v="${esc(activeVoiceHandle)}"${pillTitle}${styleBusy ? ' disabled' : ''}>${styleBusy ? L('提炼中…', 'Distilling…') : (hasCard ? L('风格卡已启用', 'Style Card On') : L('提炼风格卡', 'Distill Card'))}</button>` : ''}
          ${acts.refresh ? `<button type="button" class="cp-vm-ref${fetchingVoice ? ' spinning' : ''}" data-act="${esc(acts.refresh)}" data-v="${esc(activeVoiceHandle)}" title="${L('刷新该分身近期推文', 'Refresh recent posts')}"${fetchingVoice ? ' disabled' : ''}>${ICONS.sync}</button>` : ''}
        </span>
      </div>`;
    }

    const secCls = o.extraClass ? `cp-voice-sec ${esc(o.extraClass)}` : 'cp-voice-sec';
    const labelTxt = o.label || L('写作分身', 'Writing Voice');
    return `<div class="${secCls}" data-voice-picker="${esc(scope)}">
      <div class="cp-voice-head">
        <span class="cp-voice-lbl">${esc(labelTxt)}</span>
        ${acts.quickToggle ? `<button type="button" class="cp-voice-quick" data-act="${esc(acts.quickToggle)}">${quickBoxOpen ? L('收起', 'Hide') : `+ ${L('临时 @账号', 'Quick @handle')}`}</button>` : ''}
      </div>
      ${quickBoxHtml}
      <div class="cp-voice-strip"${VX ? ` data-vp-sel="${esc(activeVoiceHandle)}"` : ''}>${selfChip}${bmChips}${addMoreChip}</div>
      ${voiceMetaHtml}${voiceCardHtml}
    </div>`;
  }

  function estimateReplyRows(txt) {
    const raw = String(txt || '').replace(/\r\n?/g, '\n');
    if (!raw.trim()) return 2;
    let lines = 0;
    for (const seg of raw.split('\n')) {
      let units = 0;
      for (let i = 0; i < seg.length; i++) {
        units += seg.charCodeAt(i) > 0x7f ? 1 : 0.55;
      }
      lines += Math.max(1, Math.ceil(units / 20));
    }
    return Math.max(2, Math.min(4, lines));
  }

  /** X Creator OS：没发布的草稿（xcos-drafts.js describe），默认折叠；点一条接回面板 */
  function renderSavedDrafts(list, open, now) {
    const items = Array.isArray(list) ? list : [];
    if (!items.length) return '';
    const rows = open ? `<div class="cp-drafts-list">${items.map((d) => {
      const meta = [
        d.mode === 'reply' ? L('回复', 'Reply') : L('写稿', 'Post'),
        d.author ? `@${d.author}` : (d.topic || ''),
        fmtAgo(d.updatedAt, now),
        d.filled ? L('已填入 X', 'Filled in X') : '',
      ].filter(Boolean).join(' · ');
      return `<div class="cp-dr"><button type="button" class="cp-dr-open" data-act="copilot-draft-open" data-v="${esc(d.id)}" title="${esc(L('打开这份草稿', 'Open this draft'))}"><span class="cp-dr-t">${esc(d.title)}</span><span class="cp-dr-m">${esc(meta)}</span></button><button type="button" class="cp-dr-x" data-act="copilot-draft-del" data-v="${esc(d.id)}" title="${esc(L('删除这份草稿', 'Delete this draft'))}" aria-label="${esc(L('删除这份草稿', 'Delete this draft'))}">✕</button></div>`;
    }).join('')}<div class="cp-dr-tip">${L('只存在本机，7 天后自动清除', 'Stored on this device only; cleared after 7 days')}</div></div>` : '';
    return `<div class="cp-drafts" data-xcos-drafts="${items.length}"><button type="button" class="cp-drafts-bar" data-act="copilot-drafts-toggle" aria-expanded="${open ? 'true' : 'false'}"><span>${L('未发布草稿', 'Unpublished drafts')}</span><span class="cp-p-badge on">${items.length}</span><span class="cp-p-act">${open ? L('收起 ▴', 'Hide ▴') : L('查看 ▾', 'View ▾')}</span></button>${rows}</div>`;
  }

  /** 草稿是否已存到本机；写不进去时（扩展刚更新、存储已满）提醒先复制 */
  function renderSaveState(state) {
    if (state === 'ok') return `<span class="cp-saved" title="${esc(L('刷新、换页或关掉面板后都能接回；只存在本机，保留 7 天', 'Survives reload, navigation and closing; stored on this device for 7 days'))}">${L('已自动保存', 'Saved')}</span>`;
    if (state === 'err') return `<span class="cp-saved err" title="${esc(L('扩展可能刚更新过，或存储已满。刷新页面前请先复制或填入到 X', 'The extension may have just been updated, or storage is full. Copy or fill the draft before reloading'))}">${L('未能保存，请先复制', 'Not saved — copy it')}</span>`;
    return '';
  }

  const sendName = (as) => {
    const s = root.XP.opportunity && root.XP.opportunity.SENDS[as];
    return s ? L(s.zh, s.en) : '';
  };

  /** 选题工作台带来的稿：面板最上面一句说清会怎么发 */
  function sendHeadline(as, o) {
    const who = o.author ? `@${String(o.author).replace(/^@+/, '')}` : L('原帖', 'the original post');
    const doing = { reply: L(`回复 ${who}`, `a reply to ${who}`), quote: L(`引用 ${who}`, `a quote of ${who}`), post: L(`从 ${who} 这条写一条新帖`, `a new post based on ${who}`) }[as];
    const how = o.voice ? L(`用「${o.voice}」的口吻`, ` in ${o.voice}'s voice`) : '';
    if (o.step === 'busy') return L(`正在${how}${doing}：`, `Drafting ${doing}${how}:`);
    if (o.step === 'done') return L(`写好了，${how}${doing}：`, `Drafted ${doing}${how}:`);
    return L(`${how}${doing}，选个写法：`, `Pick a style for ${doing}${how}:`);
  }

  /** 「怎么发」一行：与下面的写法分开，换写法不会改它。how 为简报里 AI 的建议 */
  function renderSendRow(as, how, busy, full) {
    const ids = (C && C.SEND_AS) || [];
    const picks = ids.map((id) => {
      const hint = how && how.as === id;
      return `<button type="button" class="cp-co-opt${id === as ? ' on' : ''}" data-act="copilot-send" data-v="${id}" aria-pressed="${id === as ? 'true' : 'false'}"${hint ? ` title="${esc(`${L('AI 建议', 'AI pick')}${how.why ? `：${how.why}` : ''}`)}"` : ''}${busy ? ' disabled' : ''}>${esc(sendName(id))}${hint ? ` <span class="cp-send-rec">${L('建议', 'pick')}</span>` : ''}</button>`;
    }).join('');
    return `<div class="cp-co-seg cp-send-seg" role="group" aria-label="${esc(L('怎么发', 'How to send it'))}" data-xcos-send="${as}"><span class="cp-co-k">${L('怎么发', 'Send as')}</span>${picks}</div>${full && how && how.why ? `<div class="opp-meta cp-send-why">${esc(L(`AI 建议${sendName(how.as)}：${how.why}`, `AI suggests ${sendName(how.as).toLowerCase()}: ${how.why}`))}</div>` : ''}`;
  }

  function renderCopilotParts(m, ui) {
    const cp = ui && ui.copilot;
    const isTimelineTrigger = Boolean(cp && cp.source && cp.source.sourceType === 'timeline');
    if (!cp || !cp.open || ui.showSettings || (!isTimelineTrigger && ui.collapsed)) return null;
    if (cp.mode === 'sequel') {
      // X Creator OS 续写与回看（growth-view.js）
      const GV = root.XP && root.XP.growthView;
      const opp = oppUi(m.now);
      const sv = opp && opp.ask('sequelView', cp.sequel);
      return GV ? GV.renderSequelParts(m, ui, { L, esc, fmtCount, lang: LANG, engineNote: (kind, extra) => renderCopilotXcosEngineNote(m, kind, extra), research: (part) => (sv ? opp.html(part, sv) : '') }) : null;
    }
    const src = cp.source || {};
    const isReplyMode = cp.mode === 'reply' || Boolean(src && src.isReply);
    const isBreakdownMode = cp.mode === 'breakdown';
    /* 选题工作台带来的稿：怎么发与写法分开（copilot.js sendAsOf）；其他入口为空，一切照旧 */
    const sendAs = C && typeof C.sendAsOf === 'function' ? C.sendAsOf(cp) : '';
    const asReply = isReplyMode || sendAs === 'reply';
    const srcText = (C && typeof C.pickSourceText === 'function')
      ? C.pickSourceText(src, LANG)
      : String(src.text || '');

    if (isBreakdownMode) {
      const ins = cp.insight || null;
      const tierId = ins && ins.tier && VELOCITY_MASCOT_SVGS[ins.tier] ? ins.tier : 'sprout';
      const tierSvg = VELOCITY_MASCOT_SVGS[tierId] || VELOCITY_MASCOT_SVGS.sprout;
      const handleTag = src.authorHandle ? `@${String(src.authorHandle).replace(/^@+/, '')}` : '';
      const bdTitle = handleTag ? L(`爆款拆解 · ${handleTag}`, `Viral Breakdown · ${handleTag}`) : L('爆款拆解', 'Viral Breakdown');
      const velPill = ins
        ? `<span class="cp-bd-pill t-${esc(tierId)}">${tierSvg}<span>${esc(ins.velocityLabel || '0/h')} · ${esc(String(ins.score != null ? ins.score : 0))}/100</span></span>`
        : '';
      const attrNote = ins && ins.attribution
        ? `<div class="cp-bd-attr">${esc(ins.attribution)}${ins.tierMood ? ` · ${esc(ins.tierMood)}` : ''}</div>`
        : '';
      const srcPreview = srcText
        ? `<div class="cp-src-preview cp-bd-src"><div class="cp-src-clamp">${esc(srcText)}</div></div>`
        : '';
      const headHtml = `<div class="cp-top cp-bd-top">
          <div class="cp-bd-title-row">
            <span class="cp-why">${esc(bdTitle)}</span>
            ${velPill}
          </div>
          <button type="button" class="cp-x" data-act="copilot-close" title="${L('关闭', 'Close')}" aria-label="${L('关闭', 'Close')}">✕</button>
        </div>
        ${attrNote}
        ${srcPreview}`;

      const bd = cp.breakdown || null;
      const bdItems = bd ? [
        ['hook', '🎣', L('开头钩子', 'Opening Hook'), bd.hook],
        ['why', '🔥', L('爆点归因', 'Why It Works'), bd.why],
        ['formula', '📐', L('结构公式', 'Formula'), bd.formula],
        ['reuse', '✨', L('可复用切入', 'Reusable Angle'), bd.reuse],
      ].filter((x) => Boolean(x[3])) : [];

      let mainHtml;
      if (cp.loading) {
        mainHtml = `<div class="cp-loading">
          <div class="ld-edge-blur" aria-hidden="true"><div class="ld-edge"></div></div>
          <div class="ld-edge ld-edge-crisp" aria-hidden="true"></div>
          <div class="ld-copy"><span class="cp-spin" aria-hidden="true"></span><span>${L('小精灵正在拆解爆款结构…', 'Spirit is dissecting this post…')}</span></div>
        </div>`;
      } else if (cp.awaitStart && !bdItems.length && !cp.error) {
        mainHtml = `${renderCopilotXcosEngineNote(m, 'breakdown')}
          <div class="cp-foot-stack">
            <div class="cp-foot-pri">
              <button type="button" class="cp-btn pri" data-act="copilot-breakdown-start">${L('开始拆解', 'Start breakdown')}</button>
            </div>
          </div>`;
      } else if (cp.error && !bdItems.length) {
        mainHtml = `<div class="cp-err">
          <div>${esc(cp.error)}</div>
          <div class="cp-err-acts">
            ${cp.needWarmup ? `<a class="chip-xs pri" href="https://x.com/i/grok" target="_blank" rel="noopener">${L('打开一次 Grok', 'Open Grok once')}</a>` : ''}
            ${xcosEngineFor(m.settings) && xcosEngineFor(m.settings).id === 'xcos'
              ? `<button type="button" class="chip-xs" data-act="xcos-open-options">${L('打开扩展设置', 'Open settings')}</button>`
              : `<button type="button" class="chip-xs" data-act="settings">${L('切到自定义 API', 'Use Custom API')}</button>`}
            <button type="button" class="chip-xs" data-act="copilot-breakdown-regen">${L('重试', 'Retry')}</button>
          </div>
        </div>`;
      } else {
        const cardsHtml = bdItems.length
          ? bdItems.map(([k, ic, label, content]) => `<div class="cp-bd-card k-${esc(k)}">
              <div class="cp-bd-k">${ic} <span>${esc(label)}</span></div>
              <div class="cp-bd-v">${esc(content)}</div>
            </div>`).join('')
          : (bd && bd.raw
            ? `<div class="cp-bd-card"><div class="cp-bd-v">${esc(bd.raw)}</div></div>`
            : `<div class="cp-bd-card"><div class="cp-bd-v">${esc(L('暂无拆解结果', 'No breakdown yet'))}</div></div>`);
        const hasBd = Boolean(bdItems.length || (bd && bd.raw));
        mainHtml = `<div class="cp-bd-cards">${cardsHtml}</div>
          ${renderCopilotGrokQuotaNotice(m)}
          ${cp.fillNote ? `<div class="cp-note${cp.fillNoteKind === 'err' ? ' err' : ''}">${esc(cp.fillNote)}</div>` : ''}
          <div class="cp-foot-stack">
            <div class="cp-foot-pri">
              <button type="button" class="cp-btn sec" data-act="copilot-breakdown-copy"${hasBd ? '' : ' disabled'}>${L('复制拆解', 'Copy')}</button>
              <button type="button" class="cp-btn pri" data-act="copilot-breakdown-to-draft"${hasBd ? '' : ' disabled'}>${L('✨ 按这套路帮我写稿', '✨ Draft with this formula')}</button>
            </div>
            <div class="cp-foot-sub cp-foot-sub-end">
              <button type="button" class="cp-mute-act" data-act="copilot-breakdown-regen">${L('重新拆解', 'Re-analyze')}</button>
            </div>
          </div>`;
      }

      return { headHtml, ideaHtml: '', personaHtml: '', mainHtml, isCasting: Boolean(cp.loading), castCardHtml: '', hasVoiceCard: false };
    }

    const modeKey = isReplyMode ? 'reply' : 'post';
    const isFreeWrite = !isReplyMode && (Boolean(cp.freeWrite) || !String(srcText || '').trim());

    const bms = (m.benchmarks && Array.isArray(m.benchmarks.list)) ? m.benchmarks.list : [];
    const rawVoiceHandle = String(cp.voiceHandle || '').replace(/^@+/, '').trim();
    const activeVoiceBm = rawVoiceHandle
      ? bms.find((b) => b && String(b.handle || '').toLowerCase() === rawVoiceHandle.toLowerCase()) || null
      : null;
    const activeVoiceHandle = activeVoiceBm ? activeVoiceBm.handle : '';
    const samplePack = activeVoiceBm && B && typeof B.extractBenchmarkVoiceSamples === 'function'
      ? B.extractBenchmarkVoiceSamples(activeVoiceBm, { now: m.now, excludeTweetId: src.id })
      : null;
    const activeVoiceName = activeVoiceBm ? (activeVoiceBm.name || activeVoiceBm.handle) : '';

    const tpls = (C && typeof C.getTemplatesForMode === 'function')
      ? C.getTemplatesForMode(modeKey)
      : (C ? C.TEMPLATES : []);
    const activeTpl = cp.templateId || (isReplyMode ? 'witty' : (activeVoiceBm ? 'voice_native' : 'contrarian'));
    const activeTplObj = (C && typeof C.getTemplate === 'function')
      ? C.getTemplate(activeTpl, modeKey)
      : tpls.find((t) => t.id === activeTpl);
    const XC = root.XP && root.XP.xcosCoarse;
    const isCoarse = Boolean(XC && activeTpl === XC.STYLE_ID);
    const coarseChipShown = Boolean(XC && (isCoarse || XC.isAvailable(root.XP.safety)));
    const co = isCoarse ? (cp.coarse || XC.initialState()) : null;
    const coOpts = co ? XC.normalizeOptions(co.opts) : null;
    const coarseGen = Boolean(isCoarse && cp.generatedTemplateId === XC.STYLE_ID);
    const coRes = coarseGen && co ? co.result : null;
    /* 「引用短评」只管写法；怎么发另有一行时不再叫引用 */
    const tplName = (t) => (sendAs && t.id === 'quote' ? L('短评', 'Short take') : (LANG === 'en' ? t.en : t.zh));
    const activeTplLabel = isCoarse
      ? (LANG === 'en' ? XC.TEMPLATE.en : XC.TEMPLATE.zh)
      : sendAs && activeTplObj ? tplName(activeTplObj) : (activeTplObj ? (LANG === 'en' ? activeTplObj.en : activeTplObj.zh) : activeTpl);
    const drafts = Array.isArray(cp.drafts) ? cp.drafts : [];
    const items = drafts.length ? drafts : (cp.text ? [cp.text] : []);
    const angles = Array.isArray(cp.angles) ? cp.angles : [];
    const draftIdx = items.length ? Math.max(0, Math.min(items.length - 1, Number(cp.draftIdx) || 0)) : 0;
    const activeText = items.length ? String(items[draftIdx] || cp.text || '') : '';

    const isPreGen = !cp.loading && !items.length && !cp.error && !cp.generatedTemplateId;
    const normalizeIdeaFn = (C && typeof C.normalizeIdea === 'function')
      ? C.normalizeIdea
      : (s) => String(s || '').replace(/\r\n?/g, '\n').trim();
    const ideaVal = String(cp.idea || '');
    const isFromBreakdown = !isReplyMode && Boolean(cp.fromBreakdown);
    const needTopic = isFromBreakdown || isFreeWrite;
    const topicVal = String(cp.topic || '');
    const normalizeTopicFn = C && typeof C.normalizeTopic === 'function'
      ? C.normalizeTopic
      : (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const draftCache = cp.draftCache && typeof cp.draftCache === 'object' ? cp.draftCache : {};
    const cachedVoiceSet = new Set();
    for (const k of Object.keys(draftCache)) {
      const parts = k.split('|');
      if (parts.length >= 2) cachedVoiceSet.add(parts[1]);
    }
    const pendingVoiceSwitch = Boolean(
      cp.generatedTemplateId && !coarseGen &&
      String(cp.generatedVoiceHandle || '').toLowerCase() !== String(activeVoiceHandle || '').toLowerCase()
    );
    const pendingTplSwitch = Boolean(cp.generatedTemplateId && cp.generatedTemplateId !== activeTpl);
    const pendingTopicChange = Boolean(needTopic && cp.generatedTemplateId && normalizeTopicFn(topicVal) !== normalizeTopicFn(cp.generatedTopic));
    const pendingIdeaChange = Boolean(cp.generatedTemplateId && normalizeIdeaFn(ideaVal) !== normalizeIdeaFn(cp.generatedIdea));
    const pendingCoarseOpts = Boolean(coarseGen && co && co.genKey && co.genKey !== XC.optionsKey(coOpts));
    /* X Creator OS：「专业视角」开关（cp.expertiseView，由 main.js 计算）与生成时不同 */
    const expView = !isCoarse && cp.expertiseView && typeof cp.expertiseView.on === 'boolean' ? cp.expertiseView : null;
    const pendingExpertise = Boolean(cp.generatedTemplateId && !coarseGen && expView && typeof cp.generatedExpertise === 'boolean' && cp.generatedExpertise !== expView.on);
    /* X Creator OS：「语言」一行（cp.outLang，由 main.js 计算）选的语言与生成时不同；粗鄙流用自己的语言选项 */
    const langView = !isCoarse && cp.outLang && Array.isArray(cp.outLang.options) && cp.outLang.options.length ? cp.outLang : null;
    const langPickNow = langView && langView.pick !== 'auto' ? langView.pick : null;
    const pendingLang = Boolean(cp.generatedTemplateId && !coarseGen && langView && (cp.generatedLangPick || null) !== langPickNow);
    /* X Creator OS「选题工作台」：研究材料、写前检查与采用状态；没打开时 cv 为 null */
    const opp = oppUi(m.now);
    const cv = opp && opp.ask('copilotView', cp);
    const pendingOpp = Boolean(cv && cv.changed);
    const pendingParamsChange = pendingVoiceSwitch || pendingTplSwitch || pendingTopicChange || pendingIdeaChange || pendingCoarseOpts || pendingExpertise || pendingLang || pendingOpp;

    let headline;
    if (isPreGen) {
      if (isFromBreakdown) {
        if (activeVoiceBm) {
          headline = src.authorHandle
            ? L(`用「${activeVoiceName}」风格，套用 @${src.authorHandle} 的爆款套路：`, `Apply @${src.authorHandle}'s formula in ${activeVoiceName}'s voice:`)
            : L(`用「${activeVoiceName}」风格套用爆款套路：`, `Apply this viral formula in ${activeVoiceName}'s voice:`);
        } else {
          headline = src.authorHandle
            ? L(`套用 @${src.authorHandle} 的爆款套路，填好选题开写：`, `Apply @${src.authorHandle}'s formula to your topic:`)
            : L('套用这条爆款套路，填好选题开写：', 'Apply this viral formula to your topic:');
        }
      } else if (!isReplyMode && src.sourceType === 'formula-topic') {
        headline = activeVoiceBm
          ? L(`按近期爆款公式，用「${activeVoiceName}」风格写这条选题：`, `Draft this topic with your formula in ${activeVoiceName}'s voice:`)
          : L('已按爆款公式填入选题，可直接微调后开写：', 'Topic pre-filled from your formula — tweak or start drafting:');
      } else if (activeVoiceBm) {
        if (isReplyMode) {
          headline = src.authorHandle
            ? L(`用「${activeVoiceName}」的口吻回复 @${src.authorHandle} 这条：`, `Reply to @${src.authorHandle} in ${activeVoiceName}'s voice:`)
            : L(`用「${activeVoiceName}」的口吻回复：`, `Reply in ${activeVoiceName}'s voice:`);
        } else if (isFreeWrite) {
          headline = L(`用「${activeVoiceName}」的近期风格直接写一条：`, `Draft a post in ${activeVoiceName}'s recent voice:`);
        } else if (src.isAutoPeek) {
          headline = L(`刚刷到一条起势热帖（${fmtCount(src.views)} 曝光），用「${activeVoiceName}」风格借势写一条？`, `Spotted a rising post (${fmtCount(src.views)} views) — draft it in ${activeVoiceName}'s voice?`);
        } else {
          headline = src.authorHandle
            ? L(`用「${activeVoiceName}」的近期风格改写 @${src.authorHandle} 这条：`, `Rewrite @${src.authorHandle}'s post in ${activeVoiceName}'s voice:`)
            : L(`用「${activeVoiceName}」的近期风格写一条：`, `Draft in ${activeVoiceName}'s recent voice:`);
        }
      } else {
        headline = isReplyMode
          ? (src.authorHandle
            ? L(`针对 @${src.authorHandle} 这条回复，选个回应风格：`, `Pick a reply style for @${src.authorHandle}'s comment:`)
            : L('选好回复风格并输入思路，让小精灵帮你想几条：', 'Pick a reply style & optional angle:'))
          : (src.isAutoPeek
            ? L(`刚刷到一条起势热帖（${fmtCount(src.views)} 曝光），要不要顺手借势写一条？`, `Spotted a rising post (${fmtCount(src.views)} views) — want to draft a take?`)
            : (src.authorHandle
              ? L(`基于 @${src.authorHandle} 这条，选风格并给个思路：`, `Pick a style & optional angle for @${src.authorHandle}'s post:`)
              : L('选好风格并输入创作思路，让小精灵来写：', 'Pick a style & optional angle to start drafting:')));
      }
    } else if (cp.loading) {
      if (cp.voiceSyncing && activeVoiceBm) {
        headline = L(`正在拉取「${activeVoiceName}」近期推文并起草…`, `Fetching ${activeVoiceName}'s recent posts…`);
      } else if (activeVoiceBm) {
        headline = isReplyMode
          ? L(`正在用「${activeVoiceName}」的口吻生成回复：`, `Drafting replies in ${activeVoiceName}'s voice:`)
          : L(`正在用「${activeVoiceName}」的风格写稿：`, `Drafting in ${activeVoiceName}'s voice:`);
      } else {
        headline = isReplyMode
          ? (src.authorHandle ? L(`正在回复 @${src.authorHandle}：`, `Replying to @${src.authorHandle}:`) : L('正在生成回复：', 'Drafting replies:'))
          : (src.authorHandle ? L(`正在基于 @${src.authorHandle} 写稿：`, `Drafting from @${src.authorHandle}:`) : L('正在写稿：', 'Drafting posts:'));
      }
    } else if (cp.reason) {
      headline = cp.reason;
    } else if (isFromBreakdown) {
      headline = activeVoiceBm
        ? L(`已用「${activeVoiceName}」风格套用爆款公式写好 3 个方向：`, `Drafted 3 angles with this formula in ${activeVoiceName}'s voice:`)
        : L('已按爆款公式围绕你的选题草拟好 3 个方向：', 'Drafted 3 angles on your topic using this formula:');
    } else if (activeVoiceBm) {
      headline = isReplyMode
        ? L(`已用「${activeVoiceName}」的近期口吻草拟好回复：`, `Drafted replies in ${activeVoiceName}'s voice:`)
        : (isFreeWrite
          ? L(`已用「${activeVoiceName}」的近期风格写好 3 个方向：`, `Drafted 3 angles in ${activeVoiceName}'s voice:`)
          : L(`已用「${activeVoiceName}」的近期风格改写完成：`, `Rewritten in ${activeVoiceName}'s recent voice:`));
    } else {
      headline = isReplyMode
        ? L(`结合你的说话口吻，针对 @${src.authorHandle || ''} 这条回复草拟好了：`, `Drafted replies in your voice for @${src.authorHandle || ''}:`)
        : (src.isAutoPeek
          ? L(`刚起势 ${fmtCount(src.views)} 曝光，跟你历史爆款很搭，顺手草拟了一条：`, `Rising fast (${fmtCount(src.views)} views) & matches your past hits — drafted a take:`)
          : L(`结合你的历史爆款风格，基于 @${src.authorHandle || ''} 这条草拟好了：`, `Drafted in your voice based on @${src.authorHandle || ''}'s post:`));
    }

    if (sendAs && (isPreGen || cp.loading || !cp.reason) && !(cp.voiceSyncing && activeVoiceBm)) headline = sendHeadline(sendAs, { author: src.authorHandle, voice: activeVoiceName, step: isPreGen || (cp.error && !items.length) ? 'pick' : cp.loading ? 'busy' : 'done' });

    if (isCoarse && (isPreGen || cp.loading || coarseGen)) {
      const coHead = coarseHeadline({ isPreGen, loading: cp.loading, res: coRes, opts: coOpts, isReplyMode: asReply, author: src.authorHandle || '', hasItems: items.length > 0 });
      if (coHead) headline = coHead;
    }

    const threadCtxList = isReplyMode && Array.isArray(src.threadContext) ? src.threadContext : [];
    const parentCtx = threadCtxList.length ? threadCtxList[0] : null;
    const parentText = parentCtx
      ? ((C && typeof C.pickSourceText === 'function') ? C.pickSourceText(parentCtx, LANG) : String(parentCtx.text || ''))
      : '';
    const parentLabel = parentCtx && parentCtx.authorHandle
      ? L(`原帖 @${String(parentCtx.authorHandle).replace(/^@+/, '')}：`, `Original @${String(parentCtx.authorHandle).replace(/^@+/, '')}: `)
      : L('原帖：', 'Original: ');

    let srcPreviewHtml = '';
    if (isPreGen) {
      if (isReplyMode && parentText) {
        srcPreviewHtml = `<div class="cp-src-preview cp-src-with-parent">
          <div class="cp-src-node cp-src-parent" title="${esc(parentText)}">
            <div class="cp-src-rail" aria-hidden="true"><span class="cp-src-dot"></span>${srcText ? '<span class="cp-src-line"></span>' : ''}</div>
            <div class="cp-src-body"><span class="cp-src-who">${esc(parentLabel)}</span><span class="cp-src-txt">${esc(parentText)}</span></div>
          </div>
          ${srcText ? `<div class="cp-src-node cp-src-reply">
            <div class="cp-src-rail" aria-hidden="true"><span class="cp-src-dot on"></span></div>
            <div class="cp-src-body"><span class="cp-src-txt">${esc(srcText)}</span></div>
          </div>` : ''}
        </div>`;
      } else if (srcText) {
        srcPreviewHtml = `<div class="cp-src-preview"><div class="cp-src-clamp">${esc(srcText)}</div>${isReplyMode && cp.contextLoading ? `<div class="cp-src-hint">${L('正在关联原帖上下文…', 'Loading original post context…')}</div>` : ''}</div>`;
      } else if (isReplyMode && cp.contextLoading) {
        srcPreviewHtml = `<div class="cp-src-preview"><span class="cp-src-hint">${L('正在关联原帖上下文…', 'Loading original post context…')}</span></div>`;
      }
    } else if (isReplyMode && parentText) {
      const compactParent = `${parentLabel}${parentText.replace(/\s+/g, ' ').trim()}`;
      srcPreviewHtml = `<div class="cp-parent-chip" title="${esc(compactParent)}"><i class="cp-parent-dot" aria-hidden="true"></i><span class="cp-parent-chip-txt">${esc(L(`已关联${compactParent}`, `Context · ${compactParent}`))}</span></div>`;
    }

    // 粗鄙流不带入账号的个人特征（规范 V3.2）：不用写作分身，选中时不显示分身选择，改为一行说明
    const voiceSectionHtml = isCoarse
      ? `<div class="cp-co-noself" data-coarse-noself="1">${esc(L('粗鄙流用自己固定的写法，不带入账号的人设与文风：写作分身、账号战略与小精灵设定只用于其他写法。', 'Coarse Satire has its own fixed voice and does not carry your account\'s persona or writing style: Writing Voice, account strategy and spirit settings apply to the other styles only.'))}</div>`
      : renderVoicePicker(m, {
      scope: 'copilot',
      label: L('写作分身', 'Writing Voice'),
      selectedHandle: activeVoiceHandle,
      activeVoiceBm,
      samplePack,
      cachedVoiceSet,
      quickOpen: Boolean(cp.quickVoiceOpen),
      quickDraft: cp.quickVoiceDraft || '',
      quickError: cp.quickVoiceError || '',
      quickIdx: cp.quickVoiceIdx || 0,
      styleCardFor: cp.styleCardFor || '',
      ui,
      sourceAuthor: src.authorHandle || '',
      syncing: Boolean(cp.voiceSyncing),
      fetchingHandle: ui.bmFetchingHandle,
      styleBusyHandle: ui.bmStyleBusyHandle,
      });

    const buildTplCard = (t) => {
      const on = activeTpl === t.id;
      const ic = copilotTplIconUrl(t);
      const lb = tplName(t);
      const tip = LANG === 'en' ? t.descEn : t.descZh;
      return `<button type="button" class="cp-tpl${on ? ' on' : ''}" data-act="copilot-tpl" data-v="${t.id}" aria-pressed="${on ? 'true' : 'false'}" title="${esc(tip || lb)}">${ic ? `<img class="cp-tpl-ic" src="${esc(ic)}" alt="" aria-hidden="true">` : ''}<span class="cp-tpl-lb">${esc(lb)}</span></button>`;
    };

    let tplRowHtml = '';
    if (activeVoiceBm && !isReplyMode && C && C.VOICE_NATIVE_TEMPLATE) {
      const nativeTpl = C.VOICE_NATIVE_TEMPLATE;
      const nativeOn = activeTpl === nativeTpl.id;
      const nativeLb = LANG === 'en' ? nativeTpl.en : nativeTpl.zh;
      const nativeTip = LANG === 'en' ? nativeTpl.descEn : nativeTpl.descZh;
      const nativeAva = activeVoiceBm.avatar && /^https?:\/\//i.test(activeVoiceBm.avatar)
        ? `<span class="cp-tpl-ic cp-tpl-native-ic"><img src="${esc(activeVoiceBm.avatar)}" alt="" aria-hidden="true"><span class="cp-tpl-native-spark" aria-hidden="true">✦</span></span>`
        : `<span class="cp-tpl-ic cp-tpl-native-ic fb" aria-hidden="true">${ICONS.sparkle}</span>`;
      const nativeCard = `<button type="button" class="cp-tpl native${nativeOn ? ' on' : ''}" data-act="copilot-tpl" data-v="${nativeTpl.id}" aria-pressed="${nativeOn ? 'true' : 'false'}" title="${esc(nativeTip)}">${nativeAva}<span class="cp-tpl-lb">${esc(nativeLb)}</span></button>`;
      const otherCards = tpls.map(buildTplCard).join('');
      tplRowHtml = `<div class="cp-tpl-voice-row" role="group" aria-label="${esc(L('选择写作风格', 'Choose writing style'))}">${nativeCard}${otherCards}${coarseChipShown ? renderCoarseChip(isCoarse) : ''}</div>`;
    } else {
      const tplCards = tpls.map(buildTplCard).join('');
      // X Creator OS：原创模式加了震惊体，再加粗鄙流共 6 张，一行放不下文字；超过 5 张时排成 3×2 的紧凑卡片（全部可见，不横向滚动）
      const compact = tpls.length + (coarseChipShown ? 1 : 0) > 5;
      tplRowHtml = `<div class="cp-tpl-row${coarseChipShown ? ' has-coarse' : ''}${compact ? ' cp-tpl-compact' : ''}" role="group" aria-label="${esc(isReplyMode ? L('选择回复风格', 'Choose reply style') : L('选择写作风格', 'Choose writing style'))}">${tplCards}${coarseChipShown ? renderCoarseChip(isCoarse) : ''}</div>`;
    }

    let pendingBarText = '';
    if (pendingVoiceSwitch) {
      const targetVoiceLabel = activeVoiceBm ? activeVoiceName : L('我的风格', 'My Voice');
      pendingBarText = L(`已切到「${targetVoiceLabel}」，点击用新风格重写`, `Switched to "${targetVoiceLabel}" — regenerate`);
    } else if (pendingTplSwitch) {
      pendingBarText = L(`已选「${activeTplLabel}」，点击重新生成`, `"${activeTplLabel}" selected — regenerate`);
    } else if (pendingTopicChange) {
      pendingBarText = L('创作选题已更新，点击重新生成', 'Topic updated — regenerate');
    } else if (pendingLang && !pendingIdeaChange) {
      pendingBarText = L('已改选输出语言，点击重新生成', 'Language changed — regenerate');
    } else if (pendingExpertise && !pendingIdeaChange) {
      pendingBarText = expView.on
        ? L('已打开专业视角，点击重新生成', 'Expertise on — regenerate')
        : L('已关闭专业视角，点击重新生成', 'Expertise off — regenerate');
    } else if (pendingCoarseOpts && !pendingIdeaChange) {
      pendingBarText = L('粗鄙流设置已更新，点击重新生成', 'Coarse Satire options changed — regenerate');
    } else if (cv && cv.resend && !pendingIdeaChange) {
      pendingBarText = L(`已改成「${sendName(sendAs)}」，这一稿是按原来的发法写的；可以直接填，也可以重新生成`, `Now set to "${sendName(sendAs)}". This draft was written for the previous choice: fill it as is, or regenerate`);
    } else if (pendingOpp && !pendingIdeaChange) {
      pendingBarText = L('勾选的材料或规则有变化，点击重新生成', 'Selected material or rules changed — regenerate');
    } else {
      pendingBarText = isReplyMode
        ? L('回复思路已更新，点击重新生成', 'Reply angle updated — regenerate')
        : L('创作思路已更新，点击重新生成', 'Direction updated — regenerate');
    }
    const pendingBar = pendingParamsChange
      ? `<div class="cp-tpl-pending" role="status">
          <span class="cp-tpl-pending-txt">${esc(pendingBarText)}</span>
          <button type="button" class="cp-tpl-pending-btn" data-act="copilot-tpl-regen">${L('重新生成', 'Regenerate')}</button>
        </div>`
      : '';

    let bodyHtml;
    if (isPreGen) {
      bodyHtml = xcosUiOn() ? renderSavedDrafts(ui.savedDrafts, Boolean(cp.draftsOpen), m.now) : '';
    } else if (cp.loading) {
      const loadingCopy = isCoarse
        ? (isReplyMode && cp.contextLoading
          ? L('正在读取原帖上下文…', 'Fetching original post context…')
          : (coOpts.mode === 'angles' ? L('正在分析切入角度…', 'Finding angles…') : L('正在按粗鄙流规范起草…', 'Drafting in Coarse Satire…')))
        : cp.voiceSyncing && activeVoiceBm
        ? L(`正在拉取 ${activeVoiceName} 近期推文…`, `Fetching ${activeVoiceName}'s posts…`)
        : (isReplyMode && cp.contextLoading
          ? L('正在读取原帖上下文…', 'Fetching original post context…')
          : (isReplyMode
            ? L('正在生成回复…', 'Drafting replies…')
            : (activeVoiceBm
              ? L(`正在用「${activeVoiceName}」风格起草…`, `Drafting in ${activeVoiceName}'s voice…`)
              : L('正在生成草稿…', 'Drafting posts…'))));
      bodyHtml = `<div class="cp-loading">
        <div class="ld-edge-blur" aria-hidden="true"><div class="ld-edge"></div></div>
        <div class="ld-edge ld-edge-crisp" aria-hidden="true"></div>
        <div class="ld-copy"><span class="cp-spin" aria-hidden="true"></span><span>${loadingCopy}</span></div>
      </div>`;
    } else if (cp.error && !items.length) {
      bodyHtml = `<div class="cp-err">
        <div>${esc(cp.error)}</div>
        <div class="cp-err-acts">
          ${cp.needWarmup ? `<a class="chip-xs pri" href="https://x.com/i/grok" target="_blank" rel="noopener">${L('打开一次 Grok', 'Open Grok once')}</a>` : ''}
          ${activeVoiceBm && !isCoarse ? `<button type="button" class="chip-xs" data-act="copilot-voice" data-v="">${L('切回我的风格', 'Switch to My Voice')}</button>` : ''}
          ${isCoarse || (xcosEngineFor(m.settings) && xcosEngineFor(m.settings).id === 'xcos')
            ? `<button type="button" class="chip-xs" data-act="xcos-open-options">${L('打开扩展设置', 'Open settings')}</button>`
            : `<button type="button" class="chip-xs" data-act="settings">${L('切到自定义 API', 'Use Custom API')}</button>`}
          <button type="button" class="chip-xs" data-act="copilot-regen">${L('重试', 'Retry')}</button>
        </div>
      </div>`;
    } else if (coRes && !items.length && Array.isArray(coRes.angles) && coRes.angles.length) {
      bodyHtml = `${renderCoarseAngles(coRes, cp.loading)}
        ${cp.fillNote ? `<div class="cp-note${cp.fillNoteKind === 'err' ? ' err' : ''}">${esc(cp.fillNote)}</div>` : ''}`;
    } else {
      /* X Creator OS：推荐的那条标「推荐」并附理由，每条附「适合什么情况」（模型给的建议，不是流量预测） */
      const rec = cp.rec && Array.isArray(cp.rec.fits) ? cp.rec : null;
      const recTip = L('AI 结合选题、原推、你的思路方向和所选风格给出的建议，只供参考，不是流量预测', 'AI suggestion based on the topic, source post, your direction and chosen style; not a reach prediction');
      const cardsHtml = items.map((txt, i) => {
        const on = i === draftIdx;
        const angleText = String(angles[i] || '').trim();
        const isPick = Boolean(rec && rec.pick === i);
        const fitText = rec ? String(rec.fits[i] || '').replace(/^(?:适合|適合|best for|good for)\s*[:：]?\s*/i, '').trim() : '';
        const whyText = isPick ? String(rec.reason || '').trim() : '';
        const notesHtml = fitText || whyText
          ? `<div class="cp-dc-notes">${whyText ? `<div class="cp-dc-why" data-xcos-rec-why="1" title="${esc(whyText)}"><b>${L('推荐理由', 'Why')}</b>${esc(whyText)}</div>` : ''}${fitText ? `<div class="cp-dc-fit" data-xcos-fit="1" title="${esc(fitText)}"><b>${L('适合', 'Best for')}</b>${esc(fitText)}</div>` : ''}</div>`
          : '';
        const tag = coRes
          ? coarseCardTag(i, items.length, angleText)
          : (angleText
            ? L(`方向 ${i + 1} · ${angleText}`, `Angle ${i + 1} · ${angleText}`)
            : L(`方向 ${i + 1}`, `Angle ${i + 1}`));
        const cardRows = isReplyMode ? estimateReplyRows(txt) : 9;
        const cardPh = isReplyMode
          ? L('可在这里直接微调回复…', 'Edit reply before sending…')
          : L('可在这里直接微调草稿…', 'Edit draft before posting…');
        return `<div class="cp-draft-card${on ? ' on' : ''}" data-act="copilot-pick" data-v="${i}">
          <div class="cp-dc-head">
            <span class="cp-dc-tag">${esc(tag)}</span>
            ${isPick ? `<span class="cp-dc-rec" data-xcos-rec="1" title="${esc(recTip)}">${L('推荐', 'Pick')}</span>` : ''}
            <span class="cp-dc-pick">${on ? L('✓ 已选中', '✓ Selected') : L('点击选中', 'Select')}</span>
          </div>
          ${notesHtml}
          <textarea class="cp-text" data-draft-idx="${i}" rows="${cardRows}" placeholder="${cardPh}">${esc(txt || '')}</textarea>
        </div>`;
      }).join('');
      /*
       * X Creator OS：原创的多个方向改用卡片上方的一排分页（点哪个就显示并选中哪个，推荐的标 ★），不再横向滑动；
       * 回复本来就是纵向全部列出。X Creator OS 关闭时与上游相同（横向滑动 + 圆点）。
       */
      const tabbed = !isReplyMode && items.length > 1 && xcosUiOn();
      let metaHtml = '';
      let tabsHtml = '';
      if (tabbed) {
        tabsHtml = `<div class="cp-angle-tabs" role="group" aria-label="${esc(L('切换方向', 'Switch angle'))}" data-xcos-angle-tabs="1">${items.map((_, i) => {
          const on = i === draftIdx;
          const angleText = String(angles[i] || '').trim();
          const isPick = Boolean(rec && rec.pick === i);
          const full = coRes
            ? coarseCardTag(i, items.length, angleText)
            : (angleText ? L(`方向 ${i + 1} · ${angleText}`, `Angle ${i + 1} · ${angleText}`) : L(`方向 ${i + 1}`, `Angle ${i + 1}`));
          /* 有方向名时「序号 + 方向名」（最多两行），没有时「方向 1」 */
          const labelHtml = angleText
            ? `<span class="cp-at-n">${i + 1}</span><span class="cp-at-t">${esc(angleText)}</span>`
            : `<span class="cp-at-t">${esc(coRes ? L(`版本 ${i + 1}`, `Version ${i + 1}`) : L(`方向 ${i + 1}`, `Angle ${i + 1}`))}</span>`;
          const tip = isPick ? `${full}\n${L('推荐', 'Pick')}：${recTip}` : full;
          return `<button type="button" class="cp-angle-tab${on ? ' on' : ''}" data-act="copilot-pick" data-v="${i}" aria-pressed="${on ? 'true' : 'false'}" title="${esc(tip)}">${labelHtml}${isPick ? `<span class="cp-at-rec" aria-label="${esc(L('推荐', 'Pick'))}">★</span>` : ''}</button>`;
        }).join('')}</div>`;
      } else if (isReplyMode) {
        if (cachedVoiceSet.size >= 2 && items.length > 1) {
          metaHtml = `<div class="cp-carousel-meta stack"><span class="cp-swipe-tip">${esc(L('点选任意回复 · 切换分身保留草稿', 'Pick a reply · Voices cached'))}</span></div>`;
        }
      } else if (items.length > 1) {
        const dotsHtml = items.map((_, i) =>
          `<button type="button" class="cp-dot${i === draftIdx ? ' on' : ''}" data-act="copilot-pick" data-v="${i}" aria-label="${esc(L(`切换到方向 ${i + 1}`, `Switch to angle ${i + 1}`))}" aria-pressed="${i === draftIdx ? 'true' : 'false'}"></button>`
        ).join('');
        const swipeTip = cachedVoiceSet.size >= 2
          ? L(`右滑看 ${items.length} 个方向 · 切换分身保留草稿`, `Swipe ${items.length} angles · Voices cached`)
          : (root.XP && root.XP.safety && typeof root.XP.safety.allows === 'function' && !root.XP.safety.allows('autoPublishClick')
            ? L(`右滑看 ${items.length} 个方向 · 点选后填入`, `Swipe ${items.length} angles · Pick, then fill`)
            : L(`右滑看 ${items.length} 个方向 · 点选发布`, `Swipe ${items.length} angles · Click to pick`));
        metaHtml = `<div class="cp-carousel-meta"><span class="cp-dots">${dotsHtml}</span><span class="cp-swipe-tip">${esc(swipeTip)}</span></div>`;
      }
      const carouselCls = isReplyMode ? 'cp-carousel stack' : (tabbed ? 'cp-carousel tabbed' : `cp-carousel${items.length > 1 ? ' multi' : ''}`);
      bodyHtml = `${tabsHtml}<div class="${carouselCls}">${cardsHtml}</div>
        ${metaHtml}
        ${cp.fillNote ? `<div class="cp-note${cp.fillNoteKind === 'err' ? ' err' : ''}">${esc(cp.fillNote)}</div>` : ''}
        ${coRes && items.length ? `${renderCoarseMeta(coRes)}${renderCoarseRevise(co, Boolean(cp.loading || cp.publishing))}` : ''}`;
    }

    const maxLen = C && C.MAX_PERSONA_LEN ? C.MAX_PERSONA_LEN : 2000;
    const savedPersona = String((m.settings && m.settings.copilotPersona) || '').trim();
    const personaOpen = !!(cp.personaOpen);
    const personaVal = personaOpen && cp.personaDraft != null ? String(cp.personaDraft) : savedPersona;
    const personaBar = `<button type="button" class="cp-persona-bar${personaOpen ? ' open' : ''}" data-act="copilot-persona-toggle" aria-expanded="${personaOpen ? 'true' : 'false'}">
      <span class="cp-p-lbl">${L('小精灵设定', 'Spirit instructions')}</span>
      <span class="cp-p-badge${savedPersona ? ' on' : ''}">${savedPersona ? L('已生效', 'Active') : L('默认', 'Default')}</span>
      <span class="cp-p-act">${personaOpen ? L('收起 ▴', 'Hide ▴') : (savedPersona ? L('编辑 ▾', 'Edit ▾') : L('配置 ▾', 'Set ▾'))}</span>
    </button>`;
    const personaDrawer = `<div class="cp-persona-collapse${personaOpen ? ' open' : ''}" aria-hidden="${personaOpen ? 'false' : 'true'}">
      <div class="cp-persona-collapse-inner">
        <div class="cp-persona-panel">
          <div class="cp-p-hint">${L('创作小精灵将严格遵循自定义的创作设定要求', 'The writing spirit strictly follows your custom style instructions')}</div>
          <textarea class="cp-persona-inp" rows="4" maxlength="${maxLen}" placeholder="${L('写下你希望小精灵遵循的人设、口吻、篇幅或忌讳…', 'Describe your preferred persona, tone, length, or rules…')}">${esc(personaVal)}</textarea>
          <div class="cp-p-foot">
            <span class="cp-p-meta"><span class="cp-p-cnt">${personaVal.length}/${maxLen}</span>${personaVal || savedPersona ? `<button type="button" class="cp-mute" data-act="copilot-persona-clear">${L('清空', 'Clear')}</button>` : ''}</span>
            <span class="cp-p-acts">
              <button type="button" class="chip-xs" data-act="copilot-persona-save">${L('仅保存', 'Save')}</button>
              <button type="button" class="chip-xs pri" data-act="copilot-persona-apply"${cp.loading ? ' disabled' : ''}>${L('保存并重写', 'Save & rewrite')}</button>
            </span>
          </div>
        </div>
      </div>
    </div>`;

    const maxTopicLen = C && C.MAX_TOPIC_LEN ? C.MAX_TOPIC_LEN : 120;
    const topicHtml = needTopic ? `<div class="cp-topic-box">
      <div class="cp-idea-head">
        <span class="cp-idea-lbl">${L('创作选题', 'Topic')}</span>
        <span class="cp-idea-opt req">${L('必填', 'Required')}</span>
        <button type="button" class="cp-mute cp-topic-clr" data-act="copilot-topic-clear"${topicVal.trim() ? '' : ' style="display:none"'}>${L('清空', 'Clear')}</button>
      </div>
      <input type="text" class="cp-topic-inp" maxlength="${maxTopicLen}" value="${esc(topicVal)}" placeholder="${L('输入你想写的主题，如：GPT-6.3 发布、新产品上线', 'Topic to write about, e.g. GPT-6.3 launch')}">
    </div>` : '';

    const maxIdeaLen = C && C.MAX_IDEA_LEN ? C.MAX_IDEA_LEN : 500;
    const ideaLbl = isReplyMode ? L('回复思路方向', 'Reply direction') : L('创作思路方向', 'Your direction');
    const ideaBadge = `<span class="cp-idea-opt">${L('选填', 'Optional')}</span>`;
    const ideaPh = isCoarse
      ? (isReplyMode
        ? L('想从什么角度回、要不要简体或其他语言？留空直接写一条', 'Angle or language for your reply; leave blank to draft one')
        : L('写一句你的观点、切入角度或语言要求；留空直接写一条', 'Your take, angle or language; leave blank to draft one'))
      : isReplyMode
      ? L('想幽默接梗、补充细节还是引导互动？写一句话或留空直接生成 3 条…', 'Share the point or vibe for your reply, or leave blank for 3 options…')
      : (isFreeWrite
        ? L('补充切入角度、亲身经历或重点观点；留空则按默认直接生成 3 个版本…', 'Optional angle, story, or key points; leave blank to auto-draft 3 angles…')
        : L('写一句你想表达的观点、经历或切入角度；留空则按默认直接生成 3 个版本…', 'Share your take, story, or angle; leave blank to auto-draft 3 angles…'));
    const ideaHtml = `${topicHtml}<div class="cp-idea-box">
      <div class="cp-idea-head">
        <span class="cp-idea-lbl">${ideaLbl}</span>
        ${ideaBadge}
        <button type="button" class="cp-mute cp-idea-clr" data-act="copilot-idea-clear"${ideaVal.trim() ? '' : ' style="display:none"'}>${L('清空', 'Clear')}</button>
      </div>
      <textarea class="cp-idea-inp" rows="${isPreGen ? 3 : 2}" maxlength="${maxIdeaLen}" placeholder="${ideaPh}">${esc(ideaVal)}</textarea>
    </div>`;

    const headHtml = `<div class="cp-top">
        <span class="cp-why">${esc(headline)}</span>
        <button type="button" class="cp-x" data-act="copilot-close" title="${L('关闭', 'Close')}" aria-label="${L('关闭', 'Close')}">✕</button>
      </div>
      ${xcosUiOn() && extensionStale() ? `<div class="cp-stale" role="status"><span>${esc(items.length
        ? L('插件已更新，这个页面还是旧版本，不能生成和保存。改过的内容请先复制，再刷新页面。', 'The extension was updated and this page still runs the old version, so it cannot draft or save. Copy your edits, then reload.')
        : L('插件已更新，这个页面还是旧版本，不能生成和保存。刷新页面后恢复。', 'The extension was updated and this page still runs the old version, so it cannot draft or save. Reload to continue.'))}</span><button type="button" class="cp-mute-act" data-act="xcos-page-reload">${L('刷新页面', 'Reload')}</button></div>` : ''}
      ${srcPreviewHtml}
      ${sendAs ? renderSendRow(sendAs, cp.research && cp.research.how, Boolean(cp.loading || cp.publishing), isPreGen) : ''}${voiceSectionHtml}
      ${tplRowHtml}
      ${cp.restoredAt && items.length && !cp.loading ? `<div class="cp-restored" data-xcos-restored="1"><span>${esc(L(`已恢复${fmtAgo(cp.restoredAt, m.now)}的草稿`, `Restored draft from ${fmtAgo(cp.restoredAt, m.now)}`))}</span><button type="button" class="cp-mute-act" data-act="copilot-draft-fresh" title="${esc(L('从头开始写；这份草稿仍保留在「未发布草稿」里', 'Start over; this draft stays under Unpublished drafts'))}">${L('重新写', 'Start over')}</button></div>` : ''}
      ${isCoarse ? renderCoarseOptions(coOpts, Boolean(cp.loading), cp.outLang) : ''}
      ${cv ? opp.html('copilotHead', cv) : ''}${pendingBar}`;
    /* X Creator OS：「专业视角」开关放在小精灵设定右侧（它和小精灵设定一样决定用什么身份写，不属于思路方向）；只对这次面板有效 */
    const expertiseHtml = expView && expView.label
      ? `<button type="button" class="cp-expertise${expView.on ? ' on' : ''}" data-act="copilot-expertise" data-xcos-expertise="${expView.on ? 'on' : 'off'}" aria-pressed="${expView.on ? 'true' : 'false'}" title="${esc(expView.title || '')}">${esc(expView.label)}</button>`
      : '';
    const personaRowHtml = expertiseHtml ? `<div class="cp-persona-row${personaOpen ? ' open' : ''}">${personaBar}${expertiseHtml}</div>` : personaBar;
    /* X Creator OS：输出语言单独一行，放在小精灵设定上方；默认跟随原推（没有原推时按账号主要语言），可改选，只对这次面板有效 */
    const langRowHtml = langView
      ? `<div class="cp-co-seg cp-lang-seg" role="group" aria-label="${esc(L('输出语言', 'Output language'))}" data-xcos-out-lang="${esc(langView.pick)}"><span class="cp-co-k">${L('语言', 'Lang')}</span>${langView.options.map((o) => `<button type="button" class="cp-co-opt${o.on ? ' on' : ''}" data-act="copilot-lang" data-v="${esc(o.v)}" aria-pressed="${o.on ? 'true' : 'false'}" title="${esc(o.title || '')}">${esc(o.label)}</button>`).join('')}</div>`
      : '';
    // 粗鄙流不发送「小精灵设定」，选中时不显示设定入口；语言由粗鄙流自己的选项决定
    const personaHtml = isCoarse ? '' : `${langRowHtml}${personaRowHtml}${personaDrawer}`;
    const startBtnLabel = isCoarse && coOpts.mode === 'angles'
      ? L('✨ 分析角度', '✨ Find angles')
      : (isReplyMode ? L('✨ 生成回复', '✨ Draft replies') : L('✨ 开始写稿', '✨ Start drafting'));
    const startDisabled = needTopic && !normalizeTopicFn(topicVal) ? ' disabled' : '';
    /* X Creator OS：引用短评填入时直接引用原推（xcos-quote.js） */
    const QT = root.XP && root.XP.xcosQuote;
    const quoteFill = Boolean(QT && !isReplyMode && xcosUiOn() && QT.targetFor(cp));
    const fillBtnLabel = asReply ? L('填入回复', 'Fill reply') : (quoteFill ? L('引用到 X', 'Quote on X') : L('填入到 X', 'Fill in X'));
    const pubBtnLabel = cp.publishing && !cp.quoteFilling
      ? (asReply ? L('正在回复…', 'Replying…') : L('正在发布…', 'Posting…'))
      : (asReply ? L('一键回复', '1-Click Reply') : L('一键 X 发布', '1-Click Post'));
    const actionDisabled = !activeText || cp.loading || cp.publishing || Boolean(cp.research && (!cv || cv.problem)); // 研究入口判断不了时不让填入
    const safetyApi = root.XP && root.XP.safety;
    const showPublishBtn = !safetyApi || typeof safetyApi.allows !== 'function' || safetyApi.allows('autoPublishClick');
    const isLowFreq = Boolean(m && m.settings && m.settings.copilotPeekFreq === 'low');
    const muteOpen = Boolean(cp.muteMenuOpen);
    const muteBtnHtml = `<div class="cp-mute-wrap">
      <button type="button" class="cp-mute cp-mute-bell${muteOpen ? ' open' : ''}" data-act="copilot-mute-toggle" aria-haspopup="menu" aria-expanded="${muteOpen ? 'true' : 'false'}">${ICONS.bellOff}<span>${L('今日免打扰', 'Mute today')}</span><span class="cp-mute-chev" aria-hidden="true">▾</span></button>
      ${muteOpen ? `<div class="cp-mute-menu" role="menu">
        <button type="button" class="cp-mm-item" role="menuitem" data-act="copilot-snooze" data-v="today"><b>${L('今日暂时不需要', 'Not needed today')}</b><span>${L('今天不再主动弹出，明天自动恢复', 'Pause auto-pop until tomorrow')}</span></button>
        <button type="button" class="cp-mm-item" role="menuitem" data-act="copilot-snooze" data-v="2h"><b>${L('2 小时内别打扰', 'Pause for 2 hours')}</b><span>${L('先专注刷推，2 小时后再提醒', 'Take a 2-hour break')}</span></button>
        <button type="button" class="cp-mm-item" role="menuitem" data-act="copilot-peek-freq" data-v="${isLowFreq ? 'normal' : 'low'}"><b>${isLowFreq ? L('恢复正常频率', 'Restore normal frequency') : L('减少出现频率', 'Show less often')}</b><span>${isLowFreq ? L('当前已调低 · 恢复后及时提醒热帖', 'Currently low · resume normal alerts') : L('每天最多 1 次，仅大爆点提醒', 'Max 1/day, major hits only')}</span></button>
        <div class="cp-mm-sep" aria-hidden="true"></div>
        <button type="button" class="cp-mm-item is-off" role="menuitem" data-act="copilot-peek-off"><b>${L('关闭自动弹出', 'Turn off auto-pop')}</b><span>${L('之后仍可随时点推文旁入口', 'Still available on tweets anytime')}</span></button>
      </div>` : ''}
    </div>`;
    if (cv && !cp.loading) bodyHtml += `<div class="opp-foot" data-opp-foot="1">${opp.html('copilotFoot', cv, cp)}</div>`; // 选题研究：将发送的材料、写作前检查
    const footHtml = isPreGen
      ? `<div class="cp-foot">
          <div class="cp-foot-left">
            ${muteBtnHtml}
          </div>
          <div class="cp-foot-right">
            <button type="button" class="cp-btn pri" data-act="copilot-start"${startDisabled}>${startBtnLabel}</button>
          </div>
        </div>`
      : `<div class="cp-foot-stack">
          <div class="cp-foot-pri">
            <button type="button" class="cp-btn sec" data-act="copilot-fill"${quoteFill ? ` title="${esc(L('打开这条推文的引用框并填入草稿，由你检查后发布', 'Open the quote composer for this post and fill in the draft; you review and post'))}"` : ''}${actionDisabled ? ' disabled' : ''}>${fillBtnLabel}</button>
            ${showPublishBtn ? `<button type="button" class="cp-btn pri" data-act="copilot-publish"${actionDisabled ? ' disabled' : ''}>${ICONS.xLogo}<span>${pubBtnLabel}</span></button>` : ''}
          </div>
          <div class="cp-foot-sub">
            ${muteBtnHtml}
            ${items.length && !cp.loading && !(cp.research && cp.research.adopted === null) ? renderSaveState(cp.saveState) : ''}
            ${pendingParamsChange
              ? `<button type="button" class="cp-mute-act" data-act="copilot-tpl-regen"${cp.loading || cp.publishing ? ' disabled' : ''}>${L('重新生成', 'Regenerate')}</button>`
              : `<button type="button" class="cp-mute-act" data-act="copilot-regen"${cp.loading || cp.publishing ? ' disabled' : ''}>${L('换个角度', 'New angle')}</button>`}
          </div>
        </div>`;
    const castCardAva = activeVoiceBm && activeVoiceBm.avatar && /^https?:\/\//i.test(activeVoiceBm.avatar)
      ? `<img class="cp-cc-ava" src="${esc(activeVoiceBm.avatar)}" alt="">`
      : (activeVoiceBm
        ? `<span class="cp-cc-ava fb">${esc(String(activeVoiceName || activeVoiceHandle || '?').slice(0, 1).toUpperCase())}</span>`
        : '');
    const castCardHtml = activeVoiceBm
      ? `<div class="cp-cast-card-inner">
          <span class="cp-cc-spark" aria-hidden="true">✦</span>
          <span class="cp-cc-badge" aria-hidden="true">${L('分身', 'Voice')}</span>
          <span class="cp-cc-ava-ring">${castCardAva}</span>
          <span class="cp-cc-name">${esc(activeVoiceName)}</span>
          <span class="cp-cc-foil" aria-hidden="true"></span>
        </div>`
      : '';
    const engineNoteHtml = isCoarse ? renderCoarseEngineNote(asReply) : `${renderCopilotGrokQuotaNotice(m)}${renderCopilotXcosEngineNote(m, isReplyMode ? 'reply' : 'post', expView ? { expertise: expView.on } : undefined)}`;
    const mainHtml = `${bodyHtml}${engineNoteHtml}${footHtml}`;
    return { headHtml, ideaHtml, personaHtml, mainHtml, isCasting: Boolean(cp.loading), castCardHtml, hasVoiceCard: Boolean(activeVoiceBm) };
  }

  function renderCopilotBubble(m, ui) {
    const parts = renderCopilotParts(m, ui);
    if (!parts) return '';
    const hasVoiceCard = Boolean(parts.hasVoiceCard);
    const voiceCastCls = parts.isCasting && hasVoiceCard ? ' has-voice-cast' : '';
    const castCls = parts.isCasting ? ' is-casting' : '';
    const mascotCls = parts.isCasting ? ' casting' : '';
    const cardCls = parts.isCasting && hasVoiceCard ? ' casting' : '';
    return `<div class="cp-bubble${castCls}${voiceCastCls}" role="dialog" aria-label="${L('蓝V小精灵草稿建议', 'XGuru draft suggestion')}" data-stop="1">
      <div class="cp-cast-card${cardCls}"${hasVoiceCard ? ' data-has-voice="1"' : ''} aria-hidden="true">${parts.castCardHtml || ''}</div>
      <div class="cp-mascot${mascotCls}" aria-hidden="true">${MASCOT_CLOUD_SVG}</div>
      <div class="cp-scroll">
        <div class="cp-slot-head">${parts.headHtml}</div>
        <div class="cp-slot-idea">${parts.ideaHtml}</div>
        <div class="cp-slot-persona">${parts.personaHtml}</div>
        <div class="cp-slot-main">${parts.mainHtml}</div>
      </div>
    </div>`;
  }

  function renderAccountBar(m) {
    if (m.followers == null && m.verifiedFollowers == null) return '';
    const verifiedIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="var(--blue)"/><path d="M8.4 12.2l2.4 2.5 5-5.2" fill="none" stroke="#fff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const parts = [];
    const tipParts = [];
    if (m.followers != null) {
      const fStr = Math.round(m.followers).toLocaleString('en-US');
      parts.push(`<span class="acct-stat"><b>${esc(fStr)}</b> ${L('粉丝', 'followers')}</span>`);
      tipParts.push(L(`总粉丝 ${fStr}`, `${fStr} followers`));
    }
    if (m.verifiedFollowers != null) {
      const vStr = Math.round(m.verifiedFollowers).toLocaleString('en-US');
      parts.push(`<span class="acct-stat acct-ver">${verifiedIcon}<b>${esc(vStr)}</b> ${L('蓝 V 粉丝', 'verified')}</span>`);
      const pct = m.followers > 0 ? ((m.verifiedFollowers / m.followers) * 100).toFixed(1) : null;
      tipParts.push(L(
        `蓝 V 粉丝 ${vStr}${pct != null ? `（占 ${pct}%）` : ''}`,
        `${vStr} verified${pct != null ? ` (${pct}%)` : ''}`
      ));
    }
    return `<div class="acct-bar" title="${esc(tipParts.join(' · '))}">${parts.join('<span class="acct-dot" aria-hidden="true">·</span>')}</div>`;
  }

  function render(m, ui) {
    ui = ui || {};
    if (m.lang) setLang(m.lang);
    const logo = logoHtml();
    const inSubView = !!(ui.showSettings || ui.showPro);
    if (ui.celebrateModal && !inSubView) {
      return renderCelebrateModal(m, logo, ui);
    }
    if (ui.onboardModal && !inSubView) {
      return renderOnboardingModal(m, logo);
    }
    if (ui.collapsed) {
      return renderMini(m, logo);
    }
    const step2Compact = !m.hasOverview
      ? `<a class="ob-step compact" data-onboard-target="step2" href="${LINKS.analytics}">
          ${ONBOARD_SVGS.analytics}
          <div class="ob-info">
            <div class="ob-sh"><b>${L('第 2 步：同步曝光趋势', 'Step 2: sync views & trends')}</b></div>
            <div class="ob-sd">${L('打开 X 数据分析页读取每日曝光走势', 'Open X Analytics to read daily views')}</div>
          </div>
          <span class="ob-cta">${L('去打开 →', 'Open →')}</span>
        </a>`
      : '';
    let body;
    let showTop = !inSubView;
    const panelTab = (m.settings && m.settings.panelTab) || 'me';
    const showTabs = !inSubView && !m.analyticsLocked;
    if (ui.showSettings) body = renderSettings(m, ui);
    else if (ui.showPro) body = renderProPanel(m, ui);
    else if (m.analyticsLocked) {
      body = renderPremiumLocked(m);
      showTop = false;
    } else if (panelTab === 'radar') {
      body = renderRadarTab(m, ui);
      showTop = false;
    } else if (panelTab === 'benchmarks') {
      body = renderBenchmarksTab(m, ui);
      showTop = false;
    } else if (m.isEnrolled && m.earnings) body = renderEarnings(m, ui) + step2Compact;
    else if (m.showThresholdProgress && (m.hasOverview || m.progress.impressions.source === 'page')) {
      const tag = m.status === 'eligible' ? `<div class="tag ok">${L('已达标，可以申请', 'Eligible — you can apply')}</div>` : m.status === 'pending' ? `<div class="tag">${L('审核中', 'Under review')}</div>` : m.status === 'paused' ? `<div class="tag bad">${L('收益已暂停，详见收益页', 'Rewards paused — see Rewards page')}</div>` : '';
      body = tag + renderProgress(m) + step2Compact;
    } else if (m.hasOverview) {
      body = renderTrend(m, L('近 7 天认证曝光', 'Verified views · 7d')) +
        `<a class="ob-step compact" data-onboard-target="step1" href="${LINKS.rewards}">
          ${ONBOARD_SVGS.rewards}
          <div class="ob-info">
            <div class="ob-sh"><b>${L('还差一步：同步收益页', 'One more step: sync Rewards')}</b></div>
            <div class="ob-sd">${L('自动识别是否已开通并估算下次发放', 'Detects enrollment and estimates your next payout')}</div>
          </div>
          <span class="ob-cta">${L('去打开 →', 'Open →')}</span>
        </a>`;
    } else {
      body = renderOnboarding(m);
      showTop = false;
    }
    const top = showTop ? `<div class="sep"></div>${renderTop(m, ui)}` : '';
    const acctBar = !inSubView && !m.analyticsLocked ? renderAccountBar(m) : '';
    const tabsBar = showTabs ? renderPanelTabs(m) : '';
    const foot = renderFoot(m, ui);
    const hasAnyData = !!(m.hasOverview || m.hasOcr || m.hasPosts);
    const skel = ui.syncing && !inSubView && !hasAnyData && panelTab === 'me' ? renderSkeleton() : '';
    const whoText = m.displayName || ('@' + m.handle);
    const whoTitle = m.displayName ? `${m.displayName} (@${m.handle})` : `@${m.handle}`;
    const copilotHtml = ui.copilotInPortal ? '' : renderCopilotBubble(m, ui);
    const isPro = !!(m.settings && m.settings.proActive);
    let cardFoot = '';
    if (ui.showSettings) cardFoot = renderSettingsFoot();
    else if (ui.showPro) cardFoot = renderProFoot(m, ui);
    else {
      const subFoot = (!m.analyticsLocked && panelTab === 'benchmarks') ? renderBenchmarksFoot(m, ui) : '';
      const proCloudStrip = renderProCloudStrip(m, ui);
      cardFoot = `${subFoot}${proCloudStrip}${foot}`;
    }
    return `<div class="card${ui.syncing ? ' is-syncing' : ''}">
      <div class="head" data-drag="1">
        <div class="head-id">
          ${m.avatar ? `<img class="avatar" src="${esc(m.avatar)}" alt="">` : ''}
          <div class="head-meta">
            <span class="who" title="${esc(whoTitle)}">${esc(whoText)}</span>
            <span class="brand head-brand">${logo}<span>${brandName()}</span></span>
          </div>
        </div>
        <span class="tools">
          ${!inSubView && !m.analyticsLocked && (m.hasOverview || (m.earnings && m.earnings.total != null)) ? `<button type="button" class="icon-btn share-btn" data-act="share" title="${L('分享数据卡片', 'Share stats card')}" aria-label="${L('分享数据卡片', 'Share stats card')}">${ICONS.share}</button>` : ''}
          ${!inSubView && !m.analyticsLocked ? `<button type="button" class="icon-btn rg-head-btn${ui.replyGuard && ui.replyGuard.pendingCount > 0 ? ' has-dot' : ''}" data-act="reply-guard-open" title="${L('评论区巡检 · 批量起草回复', 'Reply Patrol · Batch draft comments')}" aria-label="${L('评论区巡检 · 批量起草回复', 'Reply Patrol · Batch draft comments')}">${ICONS.replyGuard}${ui.replyGuard && ui.replyGuard.pendingCount > 0 ? '<i class="rg-badge-dot" aria-hidden="true"></i>' : ''}</button>` : ''}
          ${!ui.showSettings && !ui.showPro ? `<button type="button" class="icon-btn${ui.syncing ? ' spinning' : ''}" data-act="sync-now" title="${L('立即同步', 'Sync now')}" aria-label="${L('立即同步', 'Sync now')}">${ICONS.sync}</button>` : ''}
          ${xcosUiOn() && !ui.showPro ? renderCloudButton(ui) : !ui.showPro ? `<button type="button" class="pro-head-btn${isPro ? ' is-pro' : ''}${ui.showPro ? ' active' : ''}" data-act="pro-panel" title="${L('XGuru Pro 会员权益', 'XGuru Pro Benefits')}" aria-label="${L('XGuru Pro 会员权益', 'XGuru Pro Benefits')}">${PRO_MASCOT_MINI_SVG}<span>${isPro ? 'Pro ✓' : 'Pro'}</span></button>` : ''}
          <button type="button" class="icon-btn${ui.showSettings ? ' active' : ''}" data-act="settings" title="${ui.showSettings ? L('返回面板', 'Back to panel') : L('设置', 'Settings')}" aria-label="${ui.showSettings ? L('返回面板', 'Back to panel') : L('设置', 'Settings')}">${ICONS.settings}</button>
          <button type="button" class="icon-btn" data-act="collapse" title="${L('收起', 'Collapse')}" aria-label="${L('收起', 'Collapse')}">${ICONS.collapse}</button>
        </span>
      </div>
      ${acctBar}
      ${tabsBar}${renderLoginSwitched(m, ui)}
      <div class="body-wrap">
        <div class="content">${body}${top}</div>
        ${skel}
      </div>
      ${cardFoot}
    </div>${copilotHtml}`;
  }

  function niceMax(v) {
    if (!Number.isFinite(v) || v <= 0) return 10;
    const exp = Math.pow(10, Math.floor(Math.log10(v)));
    for (const s of [1, 1.2, 1.6, 2, 2.4, 3, 4, 5, 6, 8, 10]) {
      if (s * exp >= v) return s * exp;
    }
    return 10 * exp;
  }

  function fmtWeekday(dateStr) {
    if (!dateStr) return '';
    const dow = new Date(dateStr + 'T00:00:00Z').getUTCDay();
    return L(['周日', '周一', '周二', '周三', '周四', '周五', '周六'][dow], ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dow]);
  }

  function buildWavePlot(vals, opts) {
    const rawMin = Math.min(...vals);
    const rawMax = Math.max(...vals, 0);
    let yMin = 0;
    let yMax = niceMax(rawMax);
    if (opts && opts.zoom) {
      if (rawMax === rawMin) {
        const span = Math.max(10, Math.round(rawMax * 0.05) || 10);
        yMin = Math.max(0, rawMin - span);
        yMax = rawMax + span;
      } else {
        const span = rawMax - rawMin;
        const step = niceMax(span / 4) / 2 || 1;
        yMin = Math.max(0, Math.floor((rawMin - span * 0.12) / step) * step);
        yMax = Math.ceil((rawMax + span * 0.12) / step) * step;
        if (yMax <= yMin) yMax = yMin + step;
      }
    }
    const yMid = Math.round((yMin + yMax) / 2);
    const ySpan = Math.max(1, yMax - yMin);
    const peakIdx = rawMax > 0 ? vals.indexOf(rawMax) : -1;

    const W = 420;
    const H = 80;
    const PAD_T = 14;
    const PAD_B = 72;
    const X_PAD = 21;
    const spanY = PAD_B - PAD_T;
    const n = vals.length;
    const pts = vals.map((v, i) => {
      const x = X_PAD + (n > 1 ? (i / (n - 1)) * (W - 2 * X_PAD) : (W - 2 * X_PAD) / 2);
      const y = PAD_B - ((v - yMin) / ySpan) * spanY;
      return { x, y, xPct: (x / W) * 100, yPct: (y / H) * 100 };
    });

    let linePath = `M ${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1];
      const p1 = pts[i];
      const mx = ((p0.x + p1.x) / 2).toFixed(1);
      linePath += ` C ${mx},${p0.y.toFixed(1)} ${mx},${p1.y.toFixed(1)} ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`;
    }
    const areaPath = `${linePath} L ${pts[n - 1].x.toFixed(1)},${PAD_B} L ${pts[0].x.toFixed(1)},${PAD_B} Z`;
    const gridHtml = [PAD_T, (PAD_T + PAD_B) / 2, PAD_B]
      .map((y) => `<line class="exp-chart-grid" x1="${X_PAD}" y1="${y.toFixed(1)}" x2="${W - X_PAD}" y2="${y.toFixed(1)}"/>`)
      .join('');
    return { W, H, rawMax, yMin, yMax, yMid, peakIdx, pts, linePath, areaPath, gridHtml };
  }

  function renderWaveBox(opts) {
    const g = opts.geo;
    return `<div class="exp-chart${opts.dense ? ' dense' : ''}">
      <div class="exp-chart-h">${opts.headHtml}</div>
      <div class="exp-chart-body">
        <div class="exp-chart-y" aria-hidden="true"><span>${fmtCount(g.yMax)}</span><span>${fmtCount(g.yMid)}</span><span>${fmtCount(g.yMin)}</span></div>
        <div class="exp-chart-main">
          <div class="exp-chart-plot">
            <svg class="exp-chart-svg" viewBox="0 0 ${g.W} ${g.H}" preserveAspectRatio="none" aria-hidden="true">
              ${g.gridHtml}
              <path class="exp-chart-area" d="${g.areaPath}"/>
              <path class="exp-chart-line" d="${g.linePath}" vector-effect="non-scaling-stroke"/>
            </svg>
            <div class="exp-chart-hits">${opts.hitsHtml}</div>
          </div>
          <div class="exp-chart-x">${opts.xAxisHtml}</div>
        </div>
      </div>
    </div>`;
  }

  function deriveHourlyFromTrace(trace) {
    if (!trace || trace.length < 4) return [];
    const byHour = new Map();
    for (const pt of trace) {
      const hTs = Math.floor(pt.ts / 3600000) * 3600000;
      byHour.set(hTs, pt.total);
    }
    const hours = [...byHour.keys()].sort((a, b) => a - b);
    if (hours.length < 4) return [];
    const out = [];
    for (let i = 1; i < hours.length; i++) {
      const imp = Math.max(0, byHour.get(hours[i]) - byHour.get(hours[i - 1]));
      out.push({
        ts: hours[i],
        imp,
        prevImp: out.length ? out[out.length - 1].imp : null,
      });
    }
    return out;
  }

  function sparseAxisHtml(list, labelFn) {
    const n = list.length;
    const step = n <= 7 ? 1 : Math.ceil((n - 1) / 5);
    return list.map((item, i) => {
      const show = n <= 7 || i === 0 || i === n - 1 || (i % step === 0 && (n - 1 - i) >= Math.ceil(step * 0.6));
      return show ? { i, label: labelFn(item) } : null;
    });
  }

  /** 近 7 天弹窗顶部每日波浪走势图：左侧 3 档刻度、底部日期、指标切换与逐日悬停明细 */
  function renderExposure7dChart(m, metric) {
    const days = m.daily7;
    if (!days || days.length < 2) return '';
    const key = metric === 'imp' ? 'imp' : 'impV';
    const g = buildWavePlot(days.map((d) => d[key]));
    const hitsHtml = days.map((d, i) => {
      const p = g.pts[i];
      const prev = key === 'imp' ? d.prevImp : d.prevImpV;
      const cur = d[key];
      const diff = prev != null && prev > 0 ? (cur - prev) / prev : null;
      const shareStr = d.share != null ? `${(d.share * 100).toFixed(1)}%` : null;
      const tipHtml = tip(`${fmtDay(d.date)} · ${fmtWeekday(d.date)}`, [
        [L('蓝V曝光', 'Verified views'), fmtCount(d.impV), key === 'impV'],
        [L('总曝光', 'Total views'), fmtCount(d.imp), key === 'imp'],
        shareStr && [L('蓝V占比', 'Verified share'), shareStr],
        diff != null && [L('较前日', 'vs prev day'), `${diff >= 0 ? '+' : ''}${Math.round(diff * 100)}%`],
      ], L('供观察每日曝光波动趋势', 'Daily breakdown for trend reference'));
      const isPeak = i === g.peakIdx;
      const peakTag = isPeak ? `<span class="exp-chart-peak" style="top:${p.yPct.toFixed(2)}%">${fmtCount(g.rawMax)}</span>` : '';
      return `<div class="exp-chart-hit${isPeak ? ' is-peak' : ''}" data-tip="1" tabindex="0" style="left:${p.xPct.toFixed(2)}%">${tipHtml}<i class="exp-chart-vline" aria-hidden="true"></i><i class="exp-chart-dot" style="top:${p.yPct.toFixed(2)}%" aria-hidden="true"></i>${peakTag}</div>`;
    }).join('');
    const xAxisHtml = days.map((d, i) => `<span style="left:${g.pts[i].xPct.toFixed(2)}%">${fmtDay(d.date)}</span>`).join('');
    const headHtml = `<span class="exp-chart-t">${L('近 7 天每日走势', 'Daily trend (7d)')}</span>
      <span class="segs exp-chart-segs">
        <button type="button" class="seg${key === 'impV' ? ' on' : ''}" data-act="exp-metric" data-v="impV">${L('蓝V曝光', 'Verified')}</button>
        <button type="button" class="seg${key === 'imp' ? ' on' : ''}" data-act="exp-metric" data-v="imp">${L('总曝光', 'Total')}</button>
      </span>`;
    return renderWaveBox({ geo: g, headHtml, hitsHtml, xAxisHtml, dense: false });
  }

  /** 今日弹窗顶部走势图：Stage 3 逐小时新增波浪图 → Stage 2 本地累计曲线 → Stage 1 建基准提示 */
  function renderExposureTodayChart(m, ui) {
    const officialH = m.todayHourly && m.todayHourly.length >= 3 ? m.todayHourly : null;
    const derivedH = !officialH ? deriveHourlyFromTrace(m.todayTrace) : null;
    const hours = officialH || (derivedH && derivedH.length >= 3 ? derivedH : null);

    if (hours) {
      const n = hours.length;
      const g = buildWavePlot(hours.map((h) => h.imp));
      const hitW = Math.min(16, Math.max(4, 90 / n));
      const todayTotal = m.today ? m.today.total : 0;
      const tipNote = officialH
        ? L('来自 X 按小时回填的总曝光（不区分蓝V）', 'X hourly total backfill (all viewers)')
        : L('按本地同步记录的相邻整点差值推算，仅供参考', 'Derived from hourly local sync checkpoints, for reference only');
      const hitsHtml = hours.map((pt, i) => {
        const p = g.pts[i];
        const diff = pt.prevImp != null && pt.prevImp > 0 ? (pt.imp - pt.prevImp) / pt.prevImp : null;
        const tipHtml = tip(`${fmtHour(pt.ts)} – ${fmtHour(pt.ts + 3600000)}`, [
          [L('该小时曝光', 'Hourly views'), fmtCount(pt.imp), true],
          todayTotal > 0 && [L('占今日实时', 'Share of today'), `${((pt.imp / todayTotal) * 100).toFixed(1)}%`],
          diff != null && [L('较上一小时', 'vs prev hour'), `${diff >= 0 ? '+' : ''}${Math.round(diff * 100)}%`],
        ], tipNote);
        const isPeak = i === g.peakIdx;
        const peakTag = isPeak ? `<span class="exp-chart-peak" style="top:${p.yPct.toFixed(2)}%">${fmtCount(g.rawMax)}</span>` : '';
        return `<div class="exp-chart-hit${isPeak ? ' is-peak' : ''}" data-tip="1" tabindex="0" style="left:${p.xPct.toFixed(2)}%;width:${hitW.toFixed(2)}%">${tipHtml}<i class="exp-chart-vline" aria-hidden="true"></i><i class="exp-chart-dot" style="top:${p.yPct.toFixed(2)}%" aria-hidden="true"></i>${peakTag}</div>`;
      }).join('');
      const xAxisHtml = sparseAxisHtml(hours, (pt) => fmtHour(pt.ts))
        .map((x) => x ? `<span style="left:${g.pts[x.i].xPct.toFixed(2)}%">${x.label}</span>` : '')
        .join('');
      const headHtml = `<span class="exp-chart-t">${L('今日逐小时走势', 'Hourly trend (today)')}</span><span class="exp-chart-cap">${officialH ? L('总曝光 · 逐小时', 'Total views · hourly') : L('每小时新增 · 本地记录', 'Hourly gains · local')}</span>`;
      return renderWaveBox({ geo: g, headHtml, hitsHtml, xAxisHtml, dense: n > 12 });
    }

    const rawTrace = m.todayTrace || [];
    if (rawTrace.length >= 2) {
      let trace = rawTrace;
      if (rawTrace.length > 24) {
        trace = [];
        for (let i = 0; i < 23; i++) trace.push(rawTrace[Math.round((i / 23) * (rawTrace.length - 1))]);
        trace.push(rawTrace[rawTrace.length - 1]);
      }
      const n = trace.length;
      const g = buildWavePlot(trace.map((x) => x.total), { zoom: true });
      const hitW = Math.min(16, Math.max(4, 90 / n));
      const hitsHtml = trace.map((pt, i) => {
        const p = g.pts[i];
        const prevGain = i > 0 ? Math.max(0, pt.total - trace[i - 1].total) : null;
        const tipHtml = tip(fmtTimeHM(pt.ts, m.now), [
          [L('当时累计曝光', 'Cumulative views'), fmtCount(pt.total), true],
          prevGain != null && [L('较上一点新增', 'Gain since prev'), `+${fmtCount(prevGain)}`],
        ], L('本地同步记录累计走势，满 4 小时后自动切为每小时新增波浪图', 'Local sync trace; switches to hourly gains wave once 4+ hours are recorded'));
        const isPeak = i === g.peakIdx;
        const peakTag = isPeak ? `<span class="exp-chart-peak" style="top:${p.yPct.toFixed(2)}%">${fmtCount(g.rawMax)}</span>` : '';
        return `<div class="exp-chart-hit${isPeak ? ' is-peak' : ''}" data-tip="1" tabindex="0" style="left:${p.xPct.toFixed(2)}%;width:${hitW.toFixed(2)}%">${tipHtml}<i class="exp-chart-vline" aria-hidden="true"></i><i class="exp-chart-dot" style="top:${p.yPct.toFixed(2)}%" aria-hidden="true"></i>${peakTag}</div>`;
      }).join('');
      const xAxisHtml = sparseAxisHtml(trace, (pt) => fmtTimeHM(pt.ts))
        .map((x) => x ? `<span style="left:${g.pts[x.i].xPct.toFixed(2)}%">${x.label}</span>` : '')
        .join('');
      const headHtml = `<span class="exp-chart-t">${L('今日实时走势', 'Today live trend')}</span><span class="exp-chart-cap">${L('累计曝光 · 本地记录', 'Cumulative · local')}</span>`;
      return renderWaveBox({ geo: g, headHtml, hitsHtml, xAxisHtml, dense: n > 12 });
    }

    const headHtml = `<span class="exp-chart-t">${L('今日实时走势', 'Today live trend')}</span><span class="exp-chart-cap">${L('本地同步记录', 'Local trace')}</span>`;
    if (rawTrace.length === 1) {
      const pt = rawTrace[0];
      return `<div class="exp-chart exp-chart-wait-box">
        <div class="exp-chart-h">${headHtml}</div>
        <div class="exp-chart-wait"><span>${esc(L(`已记下 ${fmtTimeHM(pt.ts, m.now)} 基准（${fmtCount(pt.total)}），下次同步后自动画出今日走势图`, `Baseline saved at ${fmtTimeHM(pt.ts, m.now)} (${fmtCount(pt.total)}); trend chart appears on the next sync`))}</span></div>
      </div>`;
    }
    return `<div class="exp-chart exp-chart-wait-box">
      <div class="exp-chart-h">${headHtml}</div>
      <div class="exp-chart-wait">
        <span>${esc(L('同步一次即可建立今日走势起点，之后每次同步自动描点画图。', 'Sync once to start recording today\'s live trend chart.'))}</span>
        <button type="button" class="exp-mini-btn" data-act="exp-sync"${ui && ui.syncing ? ' disabled' : ''}>${ui && ui.syncing ? L('同步中…', 'Syncing…') : L('立即同步', 'Sync now')}</button>
      </div>
    </div>`;
  }

  function buildExposureModalData(m, state, ui) {
    if (m.lang) setLang(m.lang);
    if (m.tz) setTimezone(m.tz);
    const st = state || {};
    const scope = st.scope === 'today' ? 'today' : '7d';
    const kind = st.kind === 'post' || st.kind === 'article' || st.kind === 'reply' ? st.kind : 'all';
    const expAll = m.exposure || {};
    const isToday = scope === 'today';

    let title;
    let note;
    let summaryCards = [];
    let modeHtml = '';
    let active;
    let isDelta = true;
    let untracked = 0;
    let baselineMode = 'no_snap';
    let sinceAt = null;

    let chartHtml = '';
    if (isToday) {
      const exp = expAll.today || { day: null, items: [], trackedSum: 0, replyDelta: 0, counts: { all: 0, post: 0, article: 0, reply: 0 }, baselineMode: 'no_snap', sinceAt: null };
      active = { items: exp.items, sum: exp.trackedSum, replySum: exp.replyDelta, counts: exp.counts };
      baselineMode = exp.baselineMode || 'no_snap';
      sinceAt = exp.sinceAt || null;
      title = L(`今日曝光明细 · ${fmtDay(exp.day)}`, `Today's views · ${fmtDay(exp.day)}`);
      if (baselineMode === 'no_snap') {
        note = L('本列表为本地预估数据（刚升级尚未建立老帖基准，当前仅列出今日新发），仅供参考', 'Estimated locally (baseline not yet synced for older posts; showing today\'s new posts only), for reference only');
      } else if (baselineMode === 'since_first' && sinceAt) {
        note = L(`本列表为本地预估数据（老帖自 ${fmtTimeHM(sinceAt, m.now)} 起追踪，新帖按全天计），仅供参考`, `Estimated locally (older posts tracked since ${fmtTimeHM(sinceAt, m.now)}; new posts full day), for reference only`);
      } else if (baselineMode === 'since_prev' && sinceAt) {
        note = L(`本列表为本地预估数据（自 ${fmtTimeHM(sinceAt, m.now)} 同步起估算），仅供参考`, `Estimated locally since ${fmtTimeHM(sinceAt, m.now)}, for reference only`);
      } else {
        note = L('本列表为本地预估数据，仅供参考', 'Estimated from local snapshots, for reference only');
      }

      const liveTotal = m.today ? m.today.total : null;
      untracked = liveTotal != null ? Math.max(0, liveTotal - exp.trackedSum) : 0;
      const overDiff = liveTotal != null && exp.trackedSum > liveTotal ? exp.trackedSum - liveTotal : 0;
      const liveSub = m.today && m.today.estVerified != null
        ? L(`蓝V 约 ${fmtCount(m.today.estVerified)}`, `~${fmtCount(m.today.estVerified)} verified`)
        : '';
      summaryCards = [
        [L('今日实时总曝光', 'Today live total'), liveTotal != null ? fmtCount(liveTotal) : '—', liveSub, ''],
        [L('已归因到帖子', 'Attributed to posts'), '+' + fmtCount(exp.trackedSum), L(`${exp.counts.all} 篇`, `${exp.counts.all} posts`), 'hl'],
      ];
      if (liveTotal != null && untracked > 0) {
        const unSub = baselineMode === 'no_snap'
          ? L('待同步老帖基准', 'needs baseline sync')
          : baselineMode === 'since_first'
            ? L('建基准前老帖', 'before baseline')
            : L('旧帖或同步时差', 'older/sync lag');
        summaryCards.push([L('未归因曝光', 'Unattributed'), fmtCount(untracked), unSub, 'warn']);
      } else if (overDiff > 0) {
        summaryCards.push([L('接口时差', 'Sync offset'), '+' + fmtCount(overDiff), L('单帖更新更快', 'posts ahead of hourly'), '']);
      } else if (liveTotal != null) {
        summaryCards.push([L('归因覆盖', 'Coverage'), '100%', L('已与实时对齐', 'aligned with live'), '']);
      }
      chartHtml = renderExposureTodayChart(m, ui);
    } else {
      const r7 = expAll.range7 || { days: 7, published: { items: [], sum: 0, replySum: 0, counts: { all: 0, post: 0, article: 0, reply: 0 } }, delta: { items: [], sum: 0, replySum: 0, coveredDays: 0, counts: { all: 0, post: 0, article: 0, reply: 0 } } };
      const mode = st.mode === 'delta' || st.mode === 'published' ? st.mode : (r7.delta.coveredDays >= 7 ? 'delta' : 'published');
      isDelta = mode === 'delta';
      active = isDelta ? r7.delta : r7.published;
      title = L('近 7 天曝光明细', 'Last 7 days views');
      const d = r7.delta;
      const gainLabel = L('近 7 天新增', 'Gains (7d)');
      modeHtml = `<span class="segs exp-modes">
        <button type="button" class="seg${!isDelta ? ' on' : ''}" data-act="exp-mode" data-v="published">${L('近 7 天发布', 'Published (7d)')}</button>
        <button type="button" class="seg${isDelta ? ' on' : ''}" data-act="exp-mode" data-v="delta">${gainLabel}</button>
      </span>`;
      note = isDelta
        ? L(`本列表按近 ${Math.max(1, d.coveredDays)} 天本地同步预估，含老帖新增，仅供参考`, `Estimated from local sync snapshots (${Math.max(1, d.coveredDays)}d tracked, incl. older posts), for reference only`)
        : L('展示近 7 天发布内容的总曝光，不含老帖新增，仅供参考', 'Total views of content published in the last 7 days (excl. older posts), for reference only');
      const total7d = m.trendTotal ? m.trendTotal.sum : null;
      const totalSub = m.trend ? L(`蓝V ${fmtCount(m.trend.sum)}`, `${fmtCount(m.trend.sum)} verified`) : '';
      summaryCards = [
        [L('近 7 天总曝光', 'Total views (7d)'), total7d != null ? fmtCount(total7d) : (m.trend ? '+' + fmtCount(m.trend.sum) : '—'), totalSub, ''],
        [
          isDelta ? L('已追踪新增合计', 'Tracked gains') : L('近 7 天发布总曝光', 'Published total'),
          (isDelta ? '+' : '') + fmtCount(active.sum),
          L(`${active.counts.all} 篇`, `${active.counts.all} items`),
          'hl',
        ],
      ];
      if (total7d != null && total7d > 0) {
        if (!isDelta && total7d > active.sum) {
          summaryCards.push([L('老帖贡献（估算）', 'Older posts (est.)'), fmtCount(total7d - active.sum), L('7天前旧帖带来', 'from pre-7d posts'), 'warn']);
        } else if (isDelta && d.coveredDays < 7) {
          summaryCards.push([L('快照进度', 'Snapshot span'), L(`${d.coveredDays} / 7 天`, `${d.coveredDays} / 7d`), L('满7天自动完整', 'full at 7 days'), '']);
        } else if (isDelta && d.coveredDays >= 7 && total7d > active.sum) {
          summaryCards.push([L('未归因曝光', 'Unattributed'), fmtCount(total7d - active.sum), L('90天外或时差', 'older/sync lag'), 'warn']);
        }
      }
      chartHtml = renderExposure7dChart(m, st.chartMetric);
    }

    const counts = active.counts || { all: 0, post: 0, article: 0, reply: 0 };
    const filterBtn = (k, label) => `<button type="button" class="seg${kind === k ? ' on' : ''}" data-act="exp-kind" data-v="${k}">${label}<em>${counts[k] || 0}</em></button>`;
    const filtersHtml = `<span class="segs exp-filters">
      ${filterBtn('all', L('全部', 'All'))}
      ${filterBtn('post', L('短帖', 'Posts'))}
      ${filterBtn('article', L('文章', 'Articles'))}
      ${filterBtn('reply', L('回复', 'Replies'))}
    </span>`;

    const allItems = active.items || [];
    const filtered = kind === 'all' ? allItems : allItems.filter((x) => x.kind === kind);
    const PAGE_SIZE = 30;
    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    const page = Math.max(1, Math.min(totalPages, Math.floor(Number(st.page) || 1)));
    const startIdx = (page - 1) * PAGE_SIZE;
    const shown = filtered.slice(startIdx, startIdx + PAGE_SIZE);
    const topVal = filtered.length ? (isDelta ? filtered[0].delta : filtered[0].impressions) : 0;
    const maxVal = Math.max(1, topVal, ...shown.map((x) => (isDelta ? x.delta : x.impressions)));

    const kindLabel = (k) => k === 'article' ? L('文章', 'Article') : k === 'reply' ? L('回复', 'Reply') : L('短帖', 'Post');
    const kindFallback = (k) => k === 'article' ? L('（文章）', '(Article)') : k === 'reply' ? L('（回复）', '(Reply)') : L('（无文字）', '(no text)');
    const showUntrackedRow = isToday && kind === 'all' && untracked > 0 && m.hasPosts && page === totalPages;

    let untrackedHtml = '';
    if (showUntrackedRow) {
      let unTitle;
      let unDesc;
      let unAct = '';
      if (baselineMode === 'no_snap') {
        unTitle = L('未归因曝光（老帖今日增量待建基准）', 'Unattributed views (older posts awaiting baseline)');
        unDesc = L('先同步一次建立今日老帖基准，之后老帖每次新增曝光都会自动列在上方。', 'Sync once to set today\'s baseline; subsequent gains on older posts will appear above.');
        unAct = `<button type="button" class="exp-mini-btn" data-act="exp-sync"${ui && ui.syncing ? ' disabled' : ''}>${ui && ui.syncing ? L('同步中…', 'Syncing…') : L('立即同步', 'Sync now')}</button>`;
      } else if (baselineMode === 'since_first') {
        const hm = fmtTimeHM(sinceAt, m.now);
        unTitle = L(`未归因曝光（${hm} 建基准前老帖）`, `Unattributed (older posts before ${hm})`);
        unDesc = L('建基准前产生的老帖曝光无法拆回单帖；明天起将自动衔接昨日基准覆盖全天。', 'Views on older posts before the first sync cannot be split per post; tomorrow will carry over automatically.');
      } else {
        unTitle = L('其他未归因曝光', 'Other unattributed views');
        unDesc = L('可能来自 90 天前旧帖、已删内容，或单帖与小时汇总之间的几分钟同步时差。', 'Likely from posts older than 90 days, deleted posts, or minor sync lag between endpoints.');
      }
      untrackedHtml = `<div class="exp-untracked">
        <div class="exp-untracked-b">
          <div class="exp-untracked-t">${esc(unTitle)}</div>
          <div class="exp-untracked-d">${esc(unDesc)}</div>
          ${unAct}
        </div>
        <div class="exp-untracked-v">${fmtCount(untracked)}</div>
      </div>`;
    }

    let listHtml;
    if (!m.hasPosts) {
      listHtml = `<div class="exp-empty"><p>${L('还没有内容数据，打开一次「数据分析 › 内容」页同步后即可查看每篇帖子曝光。', 'No post data yet. Open Analytics › Content once to load per-post views.')}</p><a class="exp-cta" href="${LINKS.content}">${L('打开内容页同步 →', 'Open Content page →')}</a></div>`;
    } else if (!allItems.length && !showUntrackedRow) {
      const msg = isDelta
        ? L('已记录当前曝光基准，后续新增曝光会在自动或手动同步后出现在这里。', 'Baseline recorded. New view gains will appear here after the next auto or manual sync.')
        : L('最近 7 天内暂无已发布内容。', 'No content published in the last 7 days.');
      const actionBtn = isDelta
        ? `<button type="button" class="exp-cta" data-act="exp-sync"${ui && ui.syncing ? ' disabled' : ''}>${ui && ui.syncing ? L('正在同步…', 'Syncing…') : L('立即同步', 'Sync now')}</button>`
        : '';
      listHtml = `<div class="exp-empty"><p>${msg}</p>${actionBtn}</div>`;
    } else if (!shown.length && !showUntrackedRow) {
      listHtml = `<div class="exp-empty"><p>${L(`当前筛选下暂无${kindLabel(kind)}曝光记录。`, `No ${kindLabel(kind).toLowerCase()} items in this view.`)}</p></div>`;
    } else {
      const rowsHtml = shown.map((item, i) => {
        const rank = startIdx + i + 1;
        const val = isDelta ? item.delta : item.impressions;
        const pctW = Math.max(4, Math.round((val / maxVal) * 100));
        const valText = (isDelta ? '+' : '') + fmtCount(val);
        const subTotal = isDelta ? `<span class="exp-total">${L(`累计 ${fmtCount(item.impressions)}`, `Total ${fmtCount(item.impressions)}`)}</span>` : '';
        const olderTag = isDelta && !isToday && item.isOlder ? `<span class="exp-chip k-older">${L('老帖', 'Older')}</span>` : '';
        const kindTag = `<span class="exp-chip${item.kind === 'reply' ? ' k-reply' : ''}">${kindLabel(item.kind)}</span>`;
        const metaParts = [
          item.createdDay ? fmtDay(item.createdDay) : null,
          `${L('互动', 'Eng.')} ${(item.rate * 100).toFixed(1)}%`,
          item.bookmarks ? `${L('藏', 'Saves')} ${fmtCount(item.bookmarks)}` : null,
        ].filter(Boolean).join(' · ');
        return `<a class="exp-item${rank <= 3 ? ` r${rank}` : ''}" href="${esc(item.url)}" target="_blank" rel="noopener">
          <span class="n">${rank}</span>
          <span class="exp-body">
            <span class="exp-txt">${esc(item.text || kindFallback(item.kind))}</span>
            <span class="exp-meta">${kindTag}${olderTag}<span>${metaParts}</span></span>
          </span>
          <span class="exp-val">
            <span class="exp-delta">${valText}</span>
            <span class="exp-pbar"><i style="width:${pctW}%"></i></span>
            ${subTotal}
          </span>
        </a>`;
      }).join('');
      listHtml = rowsHtml + untrackedHtml;
    }

    const totalSum = active.sum || 0;
    const replyRatio = totalSum > 0 ? (active.replySum || 0) / totalSum : 0;
    const footLeft = replyRatio >= 0.1
      ? L(`其中回复占 ${Math.round(replyRatio * 100)}%，回复不计入收益`, `Replies account for ${Math.round(replyRatio * 100)}% (excluded from rewards)`)
      : L('点击条目可直达原帖', 'Click any item to open on X');
    const footRight = totalPages > 1
      ? `<div class="exp-pager">
          <button type="button" class="exp-pg-btn" data-act="exp-page" data-v="${page - 1}"${page <= 1 ? ' disabled' : ''}>${L('上一页', 'Prev')}</button>
          <span class="exp-pg-num">${page} / ${totalPages}</span>
          <button type="button" class="exp-pg-btn" data-act="exp-page" data-v="${page + 1}"${page >= totalPages ? ' disabled' : ''}>${L('下一页', 'Next')}</button>
        </div>`
      : '';

    const inner = `<div class="exp-head">
      <div class="exp-title-row">
        <div class="exp-title">${esc(title)}</div>
        <div class="exp-actions">
          <button type="button" class="exp-share-btn" data-act="exp-share" title="${L('分享曝光卡片', 'Share views card')}" aria-label="${L('分享曝光卡片', 'Share views card')}">${ICONS.share}<span>${L('分享图片', 'Share')}</span></button>
          <button type="button" class="exp-close" data-act="close-exposure" title="${L('关闭', 'Close')}" aria-label="${L('关闭', 'Close')}">✕</button>
        </div>
      </div>
      <div class="exp-note">${esc(note)}</div>
      <div class="exp-summary">${summaryCards.map((c) => `<div class="exp-kpi"><div class="exp-kpi-k">${esc(c[0])}</div><div class="exp-kpi-v${c[3] ? ` ${c[3]}` : ''}">${esc(c[1])}</div>${c[2] ? `<div class="exp-kpi-sub">${esc(c[2])}</div>` : ''}</div>`).join('')}</div>
      ${chartHtml}
      <div class="exp-toolbar">${filtersHtml}${modeHtml}</div>
    </div>
    <div class="exp-list">${listHtml}</div>
    <div class="exp-foot"><span>${esc(footLeft)}</span>${footRight}</div>`;

    return { title, inner };
  }

  function renderExposureModalInner(m, state, ui) {
    return buildExposureModalData(m, state, ui).inner;
  }

  function renderExposureModal(m, state, ui) {
    const { title, inner } = buildExposureModalData(m, state, ui);
    return `<div class="exp-backdrop" data-act="close-exposure">
      <div class="exp-modal" role="dialog" aria-modal="true" aria-label="${esc(title)}" data-stop="1">${inner}</div>
    </div>`;
  }

  function clampFloatingPos(pos, panel, viewport, margin = 8) {
    const m = Number.isFinite(margin) && margin >= 0 ? margin : 8;
    const vw = Math.max(0, Number(viewport && viewport.width) || 0);
    const vh = Math.max(0, Number(viewport && viewport.height) || 0);
    const pw = Math.max(0, Number(panel && panel.width) || 0);
    const ph = Math.max(0, Number(panel && panel.height) || 0);
    const rawRight = pos && Number.isFinite(Number(pos.right)) ? Number(pos.right) : 96;
    const rawBottom = pos && Number.isFinite(Number(pos.bottom)) ? Number(pos.bottom) : 20;

    let bottom;
    if (vh >= ph + m * 2) bottom = Math.round(Math.max(m, Math.min(vh - ph - m, rawBottom)));
    else if (vh >= ph) bottom = Math.floor((vh - ph) / 2);
    else bottom = Math.round(vh - ph);

    let right;
    if (vw >= pw + m * 2) right = Math.round(Math.max(m, Math.min(vw - pw - m, rawRight)));
    else if (vw >= pw) right = Math.floor((vw - pw) / 2);
    else right = 0;

    return { right, bottom };
  }

  function rgReasonLabel(reason) {
    if (reason === 'bot') return L('AI 机器人', 'AI bot');
    if (reason === 'spam') return L('广告引流', 'Spam');
    return L('不再回复', 'Blocked');
  }

  function rgProviderBadge(settings) {
    const eng = xcosEngineFor(settings);
    if (eng && eng.id === 'xcos') return eng.label;
    const id = AB && typeof AB.resolveProviderId === 'function'
      ? AB.resolveProviderId(settings)
      : (settings && settings.aiProvider) || 'x-grok';
    if (id === 'xguru-pro') return L('Pro 云端', 'Pro Cloud');
    if (id === 'openai-compatible') return L('自定义 API', 'Custom API');
    return 'X Grok';
  }

  function renderReplyGuardSettingsModal(m, ui) {
    const s = m.settings || {};
    const rgUi = (ui && ui.replyGuard) || {};
    const rgWin = Number(s.replyGuardWindowHours) || 24;
    const rgLimit = Number(s.replyGuardBatchLimit) || 5;
    const rgFreq = s.replyGuardPeekFreq === 'low' ? 'low' : 'normal';
    const winChoices = [[12, L('12 小时', '12h')], [24, L('24 小时', '24h')], [48, L('48 小时', '48h')], [168, L('7 天', '7d')]];
    const batchChoices = [[3, L('3 条', '3')], [5, L('5 条', '5')], [8, L('8 条', '8')], [10, L('10 条', '10')]];
    const freqChoices = [['normal', L('正常频率', 'Normal')], ['low', L('低打扰（每日最多 1 批）', 'Low (max 1/day)')]];
    const voicePickerHtml = renderVoicePicker(m, {
      scope: 'rg',
      extraClass: 'rg-voice-sec',
      label: L('回复风格分身', 'Reply Voice Persona'),
      selectedHandle: s.replyGuardVoiceHandle || '',
      quickOpen: Boolean(rgUi.quickVoiceOpen),
      quickDraft: rgUi.quickVoiceDraft || '',
      quickError: rgUi.quickVoiceError || '',
      quickIdx: rgUi.quickVoiceIdx || 0,
      styleCardFor: rgUi.styleCardFor || '',
      ui,
      syncing: Boolean(rgUi.voiceSyncing),
      fetchingHandle: ui && ui.bmFetchingHandle,
      styleBusyHandle: ui && ui.bmStyleBusyHandle,
      actions: {
        select: 'rg-voice',
        quickToggle: 'rg-quick-voice-toggle',
        quickSubmit: 'rg-quick-voice-submit',
        refresh: 'rg-voice-refresh',
        styleCard: 'rg-style-card-open',
        goBm: 'rg-go-bm',
      },
    });
    const bl = Array.isArray(m.replyGuardBlacklist) ? m.replyGuardBlacklist : [];
    const blChipsHtml = bl.length
      ? `<div class="rg-bl-chips">${bl.map((item) => `<span class="rg-bl-chip"><b>@${esc(item.handle)}</b><em>${esc(rgReasonLabel(item.reason))}</em><button type="button" class="rg-bl-del" data-act="rg-bl-remove" data-v="${esc(item.handle)}" title="${L('移出黑名单', 'Remove')}" aria-label="${L('移出黑名单', 'Remove')}">×</button></span>`).join('')}</div>`
      : `<div class="rg-bl-empty">${L('暂无拉黑账号；审查卡片点「不再回复」或下方添加都会自动过滤', 'No blocked accounts yet. Blocked bots and spam accounts are skipped automatically.')}</div>`;

    return `<div class="exp-backdrop rg-backdrop" data-act="rg-settings-close">
      <div class="rg-modal rg-set-modal" role="dialog" aria-modal="true" aria-label="${L('评论区巡检设置', 'Reply Patrol Settings')}" data-stop="1">
        <div class="rg-head">
          <div class="rg-title-row">
            <div class="rg-title-main">
              <span class="rg-head-mascot" aria-hidden="true">${MASCOT_MINI_SVG}</span>
              <div>
                <div class="rg-title">${L('评论区巡检设置', 'Reply Patrol Settings')}</div>
                <div class="rg-sub">${L('调整未回复回看时间、单批起草数与免回复黑名单', 'Configure lookback window, batch size & blocklist')}</div>
              </div>
            </div>
            <button type="button" class="exp-close" data-act="rg-settings-close" title="${L('关闭', 'Close')}" aria-label="${L('关闭', 'Close')}">✕</button>
          </div>
        </div>
        <div class="rg-set-body">
          <div class="rg-set-row">
            <span class="rg-set-k">${L('未回复时间范围', 'Lookback window')}</span>
            <div class="segs rg-segs">
              ${winChoices.map(([v, label]) => `<button type="button" class="seg${rgWin === v ? ' on' : ''}" data-act="rg-set-opt" data-k="replyGuardWindowHours" data-v="${v}">${label}</button>`).join('')}
            </div>
          </div>
          <div class="rg-set-row">
            <span class="rg-set-k">${L('每次生成卡片数', 'Cards per batch')}</span>
            <div class="segs rg-segs">
              ${batchChoices.map(([v, label]) => `<button type="button" class="seg${rgLimit === v ? ' on' : ''}" data-act="rg-set-opt" data-k="replyGuardBatchLimit" data-v="${v}">${label}</button>`).join('')}
            </div>
          </div>
          <div class="rg-set-row">
            <span class="rg-set-k">${L('巡检提醒频率', 'Patrol frequency')}</span>
            <div class="segs rg-segs">
              ${freqChoices.map(([v, label]) => `<button type="button" class="seg${rgFreq === v ? ' on' : ''}" data-act="rg-set-opt" data-k="replyGuardPeekFreq" data-v="${v}">${label}</button>`).join('')}
            </div>
          </div>
          ${voicePickerHtml}
          <div class="rg-bl-box">
            <div class="rg-bl-head">
              <span>${L('免回复黑名单', 'Reply Blocklist')} <em>(${bl.length})</em></span>
            </div>
            ${blChipsHtml}
            <div class="rg-bl-add">
              <input type="text" class="set-inp rg-bl-inp" data-rg-bl-inp="1" placeholder="${L('输入 @handle 加入不再回复名单', '@handle to block')}">
              <button type="button" class="chip-xs pri" data-act="rg-bl-add">${L('拉黑', 'Block')}</button>
            </div>
          </div>
        </div>
        <div class="rg-foot">
          <button type="button" class="link-btn rg-foot-scan" data-act="rg-settings-scan">${L('立即巡检 →', 'Scan now →')}</button>
          <button type="button" class="rg-send-btn" data-act="rg-settings-close">${L('完成', 'Done')}</button>
        </div>
      </div>
    </div>`;
  }

  function renderReplyGuardPeek(m, ui) {
    const rgUi = ui && ui.replyGuard;
    if (!rgUi || !rgUi.peekOpen || rgUi.modalOpen || ui.showSettings || ui.showPro) return '';
    const items = Array.isArray(rgUi.items) ? rgUi.items : [];
    const total = items.length;
    if (!total) return '';
    const isLow = Boolean(m && m.settings && m.settings.replyGuardPeekFreq === 'low');
    const muteOpen = Boolean(rgUi.muteMenuOpen);
    const previewHandles = items.slice(0, 3).map((x) => `@${esc(x.authorHandle)}`).join(' · ');
    const blFiltered = Number(rgUi.filteredBlacklistCount) || 0;
    const muteBtnHtml = `<div class="cp-mute-wrap">
      <button type="button" class="cp-mute cp-mute-bell${muteOpen ? ' open' : ''}" data-act="rg-mute-toggle" aria-haspopup="menu" aria-expanded="${muteOpen ? 'true' : 'false'}">${ICONS.bellOff}<span>${L('今日免打扰', 'Mute today')}</span><span class="cp-mute-chev" aria-hidden="true">▾</span></button>
      ${muteOpen ? `<div class="cp-mute-menu" role="menu">
        <button type="button" class="cp-mm-item" role="menuitem" data-act="rg-snooze" data-v="today"><b>${L('今日暂不巡检', 'Not needed today')}</b><span>${L('今天不再弹出巡检提醒，明天恢复', 'Pause patrol until tomorrow')}</span></button>
        <button type="button" class="cp-mm-item" role="menuitem" data-act="rg-snooze" data-v="2h"><b>${L('2 小时后再查', 'Pause for 2 hours')}</b><span>${L('先专注其他事，2 小时后再提醒', 'Take a 2-hour break')}</span></button>
        <button type="button" class="cp-mm-item" role="menuitem" data-act="rg-peek-freq" data-v="${isLow ? 'normal' : 'low'}"><b>${isLow ? L('恢复正常频率', 'Restore normal frequency') : L('减少巡检频率', 'Show less often')}</b><span>${isLow ? L('当前已调低 · 恢复后及时提醒', 'Currently low · resume normal alerts') : L('每天最多 1 批巡检提醒', 'Max 1 patrol alert per day')}</span></button>
        <div class="cp-mm-sep" aria-hidden="true"></div>
        <button type="button" class="cp-mm-item is-off" role="menuitem" data-act="rg-peek-off"><b>${L('关闭自动巡检', 'Turn off auto-scan')}</b><span>${L('仍可点顶栏图标随时手动巡检', 'Still available in header anytime')}</span></button>
      </div>` : ''}
    </div>`;

    return `<div class="cp-bubble rg-peek" role="dialog" aria-label="${L('评论区待回复提醒', 'Reply Patrol Alert')}" data-stop="1">
      <div class="cp-mascot" aria-hidden="true">${MASCOT_CLOUD_SVG}</div>
      <div class="cp-top">
        <span class="cp-why">${esc(L(`巡检到 ${total} 条未回复评论，已批量草拟好回复`, `Found ${total} unreplied comments — drafts ready`))}</span>
        <button type="button" class="cp-x" data-act="rg-peek-close" title="${L('关闭', 'Close')}" aria-label="${L('关闭', 'Close')}">✕</button>
      </div>
      <div class="rg-peek-meta">
        <span>${previewHandles}${total > 3 ? ` …` : ''}</span>
        ${blFiltered > 0 ? `<em>${esc(L(`已过滤 ${blFiltered} 条黑名单`, `${blFiltered} blocked skipped`))}</em>` : ''}
      </div>
      <div class="cp-foot">
        <div class="cp-foot-left">${muteBtnHtml}</div>
        <div class="cp-foot-right">
          <button type="button" class="cp-btn pri" data-act="rg-open-modal">${L('审查并批量回复 →', 'Review & Reply →')}</button>
        </div>
      </div>
    </div>`;
  }

  function renderReplyGuardModal(m, ui) {
    const rgUi = (ui && ui.replyGuard) || {};
    const s = (m && m.settings) || {};
    const winHours = Number(rgUi.windowHours || s.replyGuardWindowHours) || 24;
    const winText = winHours >= 168 ? L('近 7 天', '7d') : L(`近 ${winHours}h`, `${winHours}h`);
    const batchLimit = Number(s.replyGuardBatchLimit) || 5;
    const items = Array.isArray(rgUi.items) ? rgUi.items : [];
    const blFiltered = Number(rgUi.filteredBlacklistCount) || 0;
    const isBusy = Boolean(rgUi.loading);
    const isSending = Boolean(rgUi.sending);
    const stopRequested = Boolean(rgUi.stopRequested);
    const phase = String(rgUi.phase || '');
    const providerLabelText = rgProviderBadge(s);
    const rgBms = (m && m.benchmarks && Array.isArray(m.benchmarks.list)) ? m.benchmarks.list : [];
    const rgVoiceRaw = String(s.replyGuardVoiceHandle || '').replace(/^@+/, '').trim();
    const rgVoiceBm = rgVoiceRaw
      ? rgBms.find((b) => b && String(b.handle || '').toLowerCase() === rgVoiceRaw.toLowerCase()) || null
      : null;
    const rgVoiceName = rgVoiceBm ? (rgVoiceBm.name || rgVoiceBm.handle) : '';
    const isLow = s.replyGuardPeekFreq === 'low';
    const muteOpen = Boolean(rgUi.muteMenuOpen);
    const isSummon = !isBusy && !items.length && !rgUi.hasScanned && !rgUi.error;
    const isCompact = !items.length;
    const noApiPosting = !!(root.XP && root.XP.safety);

    let replyCount = 0;
    let skipCount = 0;
    let blCount = 0;
    let sentCount = 0;
    let pendingReplyCount = 0;
    for (const it of items) {
      if (it.sendStatus === 'sent') sentCount++;
      if (it.decision === 'reply') {
        replyCount++;
        if (it.sendStatus !== 'sent') pendingReplyCount++;
      } else if (it.decision === 'blacklist') {
        blCount++;
      } else {
        skipCount++;
      }
    }

    const subBar = isSummon ? '' : `<div class="rg-subbar">
      <div class="rg-sub-info">
        <span class="rg-chip">${esc(winText)}</span>
        <span class="rg-chip is-brain">${esc(providerLabelText)}</span>
        ${rgVoiceName ? `<span class="rg-chip is-voice">${esc(L(`分身：${rgVoiceName}`, `Voice: ${rgVoiceName}`))}</span>` : ''}
        ${blFiltered > 0 ? `<span class="rg-chip is-bl">${esc(L(`已自动过滤 ${blFiltered} 条黑名单`, `${blFiltered} blocked filtered`))}</span>` : ''}
      </div>
      ${items.length && !isBusy && !isSending ? `<div class="rg-sub-acts">
        <button type="button" class="link-btn" data-act="rg-select-normal">${L('仅选正常评论', 'Select clean only')}</button>
        <button type="button" class="link-btn" data-act="rg-skip-all">${L('全跳过', 'Skip all')}</button>
      </div>` : ''}
    </div>`;

    let bodyHtml = '';
    if (isBusy) {
      const busyCopy = phase === 'drafting'
        ? L(`AI 大脑（${providerLabelText}）正在批量起草回复并识别 AI 机器人…`, `AI Brain (${providerLabelText}) is drafting replies & checking bots…`)
        : L(`正在扫描 ${winText} 未回复评论并过滤黑名单…`, `Scanning ${winText} unreplied comments & filtering blocklist…`);
      bodyHtml = `<div class="cp-loading rg-magic-stage" data-rg-wave="1">
        <div class="ld-edge-blur" aria-hidden="true"><div class="ld-edge"></div></div>
        <div class="ld-edge ld-edge-crisp" aria-hidden="true"></div>
        <div class="rg-magic-mascot cp-mascot casting" aria-hidden="true">${MASCOT_CLOUD_SVG}</div>
        <div class="ld-copy"><span class="cp-spin" aria-hidden="true"></span><span>${esc(busyCopy)}</span></div>
      </div>`;
    } else if (rgUi.error && !items.length) {
      bodyHtml = `<div class="rg-empty">
        <p class="rg-err-txt">${esc(rgUi.error)}</p>
        <div class="rg-empty-acts">
          <button type="button" class="exp-cta" data-act="rg-rescan">${L('重新扫描', 'Retry')}</button>
          ${xcosEngineFor(s) && xcosEngineFor(s).id === 'xcos'
            ? `<button type="button" class="chip-xs" data-act="xcos-open-options">${L('打开扩展设置', 'Open settings')}</button>`
            : `<button type="button" class="chip-xs" data-act="rg-open-settings">${L('配置 AI 大脑', 'AI Settings')}</button>`}
        </div>
      </div>`;
    } else if (isSummon) {
      bodyHtml = `<div class="rg-summon">
        <div class="rg-summon-art" aria-hidden="true">${MASCOT_CLOUD_SVG}</div>
        <div class="rg-summon-title">${L('你可以召唤精灵帮你自动巡查评论区，并编写回复文案', 'Summon the Spirit to patrol your comments and draft replies')}</div>
        <div class="rg-summon-desc">${esc(L(`自动筛查${winText}未回复评论 · 单批最多 ${batchLimit} 条 · 自动跳过 AI 机器人与黑名单`, `Checks unreplied comments from the last ${winText} · up to ${batchLimit} cards · filters AI bots & blocklist`))}</div>
        ${renderCopilotXcosEngineNote(m, 'replyGuard', { windowHours: winHours, batchLimit }, { full: true })}
        <button type="button" class="rg-summon-btn" data-act="rg-rescan">${ICONS.sparkle}<span>${L('立即召唤精灵', 'Summon Spirit Now')}</span></button>
        <div class="rg-summon-meta">
          <span>${esc(L(`当前大脑：${providerLabelText}${rgVoiceName ? ` · 分身：${rgVoiceName}` : ''}`, `AI Brain: ${providerLabelText}${rgVoiceName ? ` · Voice: ${rgVoiceName}` : ''}`))}</span>
          <span>·</span>
          <button type="button" class="link-btn" data-act="rg-settings-open">${L('调整巡检设置', 'Patrol settings')}</button>
        </div>
      </div>`;
    } else if (!items.length) {
      bodyHtml = `<div class="rg-empty">
        <p>${esc(L(`${winText} 内暂无未回复的新评论${blFiltered > 0 ? `（已自动屏蔽 ${blFiltered} 条黑名单留言）` : ''}。`, `No unreplied comments in ${winText}${blFiltered > 0 ? ` (${blFiltered} blocked skipped)` : ''}.`))}</p>
        <button type="button" class="exp-cta" data-act="rg-rescan">${L('重新扫描', 'Scan again')}</button>
      </div>`;
    } else {
      bodyHtml = `<div class="rg-cards">${items.map((it) => {
        const dec = it.decision === 'reply' || it.decision === 'blacklist' ? it.decision : 'skip';
        const risk = it.risk === 'bot' || it.risk === 'spam' || it.risk === 'review' ? it.risk : 'none';
        const riskLabel = risk === 'bot'
          ? L('🤖 疑似 AI 机器人', '🤖 Suspected AI Bot')
          : (risk === 'spam'
            ? L('⚠️ 广告/引流', '⚠️ Promo / Spam')
            : (risk === 'review' ? L('❓ 需人工核实', '❓ Needs Review') : ''));
        const riskTag = riskLabel
          ? `<span class="rg-risk-chip is-${esc(risk)}" title="${esc(it.riskNote || '')}">${esc(riskLabel)}${it.riskNote ? ` · ${esc(it.riskNote)}` : ''}</span>`
          : '';
        const avaHtml = it.authorAvatar && /^https?:\/\//i.test(it.authorAvatar)
          ? `<img class="rg-ava" src="${esc(it.authorAvatar)}" alt="">`
          : `<span class="rg-ava fb">${esc((it.authorName || it.authorHandle || '?').slice(0, 1).toUpperCase())}</span>`;
        const commentDisplay = it.translatedText || it.text || '';
        const parentLine = it.parentText
          ? `<div class="rg-parent"><span class="rg-parent-dot" aria-hidden="true"></span><span class="rg-parent-txt"><b>${L('原帖', 'Post')}</b> ${esc(it.parentText)}</span></div>`
          : '';
        const riskRow = riskTag ? `<div class="rg-risk-row">${riskTag}</div>` : '';
        const timeStr = it.createdAt ? fmtAgo(it.createdAt, m.now) : '';
        const sendBadge = it.sendStatus === 'sent'
          ? `<span class="rg-send-tag is-sent">${L('✓ 已回复', '✓ Sent')}</span>`
          : (it.sendStatus === 'sending'
            ? `<span class="rg-send-tag is-sending">${L('正在发送…', 'Sending…')}</span>`
            : it.sendStatus === 'opening'
            ? `<span class="rg-send-tag is-sending">${L('正在打开这条评论…', 'Opening the comment…')}</span>`
            : it.sendStatus === 'filled'
            ? `<span class="rg-send-tag is-filled">${L('已填好，等你在 X 上点发送', 'Filled in; press Reply on X')} · <button type="button" class="link-btn" data-act="rg-mark-sent" data-v="${esc(it.id)}">${L('我已发出', 'I sent it')}</button></span>`
            : (it.sendStatus === 'error'
              ? `<span class="rg-send-tag is-err">${esc(it.sendError || L('发送失败', 'Failed'))}${it.noLink ? '' : ` · <a href="https://x.com/intent/post?in_reply_to=${encodeURIComponent(it.id)}&text=${encodeURIComponent(it.replyText || '')}" target="_blank" rel="noopener">${L('去 X 手动回 ↗', 'Reply on X ↗')}</a>`}</span>`
              : ''));
        const blReasons = [['bot', L('AI 机器人', 'AI bot')], ['spam', L('广告引流', 'Spam')], ['skip', L('不再回复', 'No reply')]];
        const blReasonBar = dec === 'blacklist' && it.sendStatus !== 'sent'
          ? `<div class="rg-bl-reasons" role="group" aria-label="${L('拉黑原因', 'Block reason')}">
              ${blReasons.map(([rk, rl]) => `<button type="button" class="rg-reason-pill${it.blacklistReason === rk ? ' on' : ''}" data-act="rg-bl-reason" data-id="${esc(it.id)}" data-v="${rk}">${rl}</button>`).join('')}
            </div>`
          : '';
        const cardDisabled = isSending || it.sendStatus === 'sent';
        /* X Creator OS：不代发。点了在旁边打开这条评论并填好草稿，由用户自己点发送（main.js openGuardReply） */
        const fillRow = noApiPosting && dec === 'reply' && it.sendStatus !== 'sent'
          ? `<button type="button" class="rg-fill-btn" data-act="rg-fill" data-v="${esc(it.id)}"${it.regenBusy ? ' disabled' : ''} title="${esc(L('在旁边打开这条评论，把上面的回复填好；检查后由你点发送', 'Opens this comment in a tab next to this one with the reply filled in; you check it and press Reply'))}">${it.sendStatus === 'filled' ? L('再填一次', 'Fill again') : L('填入回复', 'Fill reply')}</button>`
          : '';
        const showDraft = dec === 'reply' || it.sendStatus === 'sent';
        const draftAreaHtml = showDraft
          ? (it.regenBusy
            ? `<div class="rg-draft-wrap">
              <div class="cp-loading rg-draft-casting" data-rg-wave="1">
                <div class="ld-edge-blur" aria-hidden="true"><div class="ld-edge"></div></div>
                <div class="ld-edge ld-edge-crisp" aria-hidden="true"></div>
                <div class="rg-draft-cast-inner">
                  <span class="rg-mini-cast-mascot cp-mascot casting" aria-hidden="true">${MASCOT_CLOUD_SVG}</span>
                  <span class="ld-copy rg-mini-ld-copy"><span class="cp-spin" aria-hidden="true"></span><span>${L('小精灵重写中…', 'Spirit rewriting…')}</span></span>
                </div>
              </div>
            </div>`
            : `<div class="rg-draft-wrap">
              <textarea class="rg-draft-inp" rows="3" data-rg-draft="${esc(it.id)}"${cardDisabled ? ' disabled' : ''} placeholder="${L('可编辑要回复的文案…', 'Edit reply text…')}">${esc(it.replyText || '')}</textarea>
              <button type="button" class="rg-regen-btn" data-act="rg-regen-one" data-v="${esc(it.id)}"${cardDisabled ? ' disabled' : ''}>${L('重写', 'Rewrite')}</button>
            </div>`)
          : '';
        return `<div class="rg-card dec-${esc(dec)}${it.sendStatus ? ` status-${esc(it.sendStatus)}` : ''}" data-rg-card="${esc(it.id)}">
          <div class="rg-card-main">
            <div class="rg-card-top">
              <div class="rg-author">
                ${avaHtml}
                <div class="rg-author-meta">
                  <b>${esc(it.authorName || it.authorHandle)}</b>
                  <span>@${esc(it.authorHandle)}${timeStr ? ` · ${esc(timeStr)}` : ''}</span>
                </div>
              </div>
              <div class="rg-top-right">
                ${it.url ? `<a class="rg-ext" href="${esc(it.url)}" target="_blank" rel="noopener" title="${L('查看原评论', 'Open comment on X')}">↗</a>` : ''}
              </div>
            </div>
            ${riskRow}
            ${parentLine}
            <div class="rg-comment">${esc(commentDisplay)}</div>
          </div>
          ${draftAreaHtml}
          ${fillRow}
          <div class="rg-card-foot">
            <div class="rg-dec-bar" role="group" aria-label="${L('审查结论', 'Decision')}">
              <button type="button" class="rg-dec-btn${dec === 'reply' ? ' on is-reply' : ''}" data-act="rg-decide" data-id="${esc(it.id)}" data-v="reply"${cardDisabled ? ' disabled' : ''}>✓ ${L('回复', 'Reply')}</button>
              <button type="button" class="rg-dec-btn${dec === 'skip' ? ' on is-skip' : ''}" data-act="rg-decide" data-id="${esc(it.id)}" data-v="skip"${cardDisabled ? ' disabled' : ''}>${L('跳过', 'Skip')}</button>
              <button type="button" class="rg-dec-btn${dec === 'blacklist' ? ' on is-bl' : ''}" data-act="rg-decide" data-id="${esc(it.id)}" data-v="blacklist"${cardDisabled ? ' disabled' : ''}>🚫 ${L('不再回复', 'Block')}</button>
            </div>
            ${sendBadge}
            ${blReasonBar}
          </div>
        </div>`;
      }).join('')}</div>`;
    }

    const summaryStats = items.length
      ? L(`回复 ${replyCount} · 跳过 ${skipCount} · 拉黑 ${blCount}`, `Reply ${replyCount} · Skip ${skipCount} · Block ${blCount}`)
      : L('可随时在设置关闭自动巡检或调整范围', 'Configure patrol or blocklist in Settings');
    const muteMenuHtml = `<div class="cp-mute-wrap">
      <button type="button" class="cp-mute cp-mute-bell${muteOpen ? ' open' : ''}" data-act="rg-mute-toggle" aria-haspopup="menu" aria-expanded="${muteOpen ? 'true' : 'false'}">${ICONS.bellOff}<span>${L('免打扰', 'Snooze')}</span><span class="cp-mute-chev" aria-hidden="true">▾</span></button>
      ${muteOpen ? `<div class="cp-mute-menu" role="menu">
        <button type="button" class="cp-mm-item" role="menuitem" data-act="rg-snooze" data-v="today"><b>${L('今日暂不巡检', 'Not needed today')}</b><span>${L('今天不再自动弹出，明天恢复', 'Pause patrol until tomorrow')}</span></button>
        <button type="button" class="cp-mm-item" role="menuitem" data-act="rg-snooze" data-v="2h"><b>${L('2 小时后再查', 'Pause for 2 hours')}</b><span>${L('先专注其他事，2 小时后再提醒', 'Take a 2-hour break')}</span></button>
        <button type="button" class="cp-mm-item" role="menuitem" data-act="rg-peek-freq" data-v="${isLow ? 'normal' : 'low'}"><b>${isLow ? L('恢复正常频率', 'Restore normal frequency') : L('减少巡检频率', 'Show less often')}</b><span>${isLow ? L('当前已调低 · 恢复后及时提醒', 'Currently low · resume normal alerts') : L('每天最多 1 批巡检提醒', 'Max 1 patrol alert per day')}</span></button>
        <div class="cp-mm-sep" aria-hidden="true"></div>
        <button type="button" class="cp-mm-item is-off" role="menuitem" data-act="rg-peek-off"><b>${L('关闭自动巡检', 'Turn off auto-scan')}</b><span>${L('仍可点顶栏图标随时手动巡检', 'Still available in header anytime')}</span></button>
      </div>` : ''}
    </div>`;

    let primaryBtn = '';
    if (isSending) {
      primaryBtn = `<button type="button" class="rg-send-btn is-stop" data-act="rg-send-stop"${stopRequested ? ' disabled' : ''}>${stopRequested ? L('正在停止…', 'Stopping…') : L(`停止发送 (${sentCount}/${replyCount})`, `Stop (${sentCount}/${replyCount})`)}</button>`;
    } else if (rgUi.finished) {
      primaryBtn = `<button type="button" class="rg-send-btn" data-act="rg-close">${L('完成并关闭', 'Done')}</button>`;
    } else if (items.length) {
      // X Creator OS 加载安全策略后不再代发回复，按钮只保存筛选结果
      const label = pendingReplyCount > 0 && !noApiPosting
        ? L(`一键批量回复 (${pendingReplyCount})`, `Batch Reply (${pendingReplyCount})`)
        : L('保存跳过与黑名单', 'Apply Skips & Blocks');
      primaryBtn = `<button type="button" class="rg-send-btn" data-act="rg-send-batch"${isBusy ? ' disabled' : ''}>${ICONS.xLogo}<span>${label}</span></button>`;
    }

    const noticeStrip = rgUi.notice
      ? `<div class="rg-notice${rgUi.noticeKind === 'err' ? ' err' : ''}">${esc(rgUi.notice)}</div>`
      : '';

    return `<div class="exp-backdrop rg-backdrop" data-act="rg-close">
      <div class="rg-modal${isCompact ? ' is-compact' : ''}" role="dialog" aria-modal="true" aria-label="${L('评论区待回复审查', 'Batch Reply Review')}" data-stop="1">
        <div class="rg-head">
          <div class="rg-title-row">
            <div class="rg-title-main">
              <span class="rg-head-mascot" aria-hidden="true">${MASCOT_MINI_SVG}</span>
              <div>
                <div class="rg-title">${L('评论区待回复审查', 'Batch Reply Review')}</div>
                <div class="rg-sub">${noApiPosting
                  ? L('AI 已批量草拟并标注风险。点「填入回复」打开那条评论并填好，由你点发送', 'AI drafted these and flagged risks. “Fill reply” opens the comment with the text filled in; you press Reply')
                  : L('AI 已批量草拟并标注风险，确认后将逐条自然间隔回复', 'Review drafts & block AI bots — confirmed replies send sequentially')}</div>
              </div>
            </div>
            <div class="exp-actions">
              ${isSummon ? '' : `<button type="button" class="chip-xs" data-act="rg-rescan"${isBusy || isSending ? ' disabled' : ''}>${L('重新巡检', 'Rescan')}</button>`}
              <button type="button" class="exp-close" data-act="rg-close" title="${L('关闭', 'Close')}" aria-label="${L('关闭', 'Close')}">✕</button>
            </div>
          </div>
          ${subBar}
        </div>
        <div class="rg-list">${bodyHtml}</div>
        ${noticeStrip}
        ${isSummon ? '' : `<div class="rg-foot">
          <div class="rg-foot-left">
            ${muteMenuHtml}
            <span class="rg-foot-stat">${esc(summaryStats)}</span>
          </div>
          ${primaryBtn}
        </div>`}
      </div>
    </div>`;
  }

  function resetOverlayShell(container) {
    if (!container) return;
    container.__xpOverlayHtml = '';
    container.innerHTML = '';
  }

  function isOverlayBackdrop(el) {
    if (!el || !el.classList) return false;
    return el.classList.contains('exp-backdrop') ||
      el.classList.contains('ob-backdrop') ||
      el.classList.contains('rg-backdrop') ||
      el.hasAttribute('data-modal-backdrop');
  }

  function syncOverlayAttrs(target, source, preserveClasses) {
    if (!target || !source || !target.attributes || !source.attributes) return;
    const kept = [];
    if (Array.isArray(preserveClasses)) {
      for (const cls of preserveClasses) {
        if (cls && target.classList && target.classList.contains(cls)) kept.push(cls);
      }
    }
    const nextNames = new Set();
    for (let i = 0; i < source.attributes.length; i++) {
      const attr = source.attributes[i];
      if (!attr || attr.name === 'style') continue;
      nextNames.add(attr.name);
      if (target.getAttribute(attr.name) !== attr.value) {
        target.setAttribute(attr.name, attr.value);
      }
    }
    for (let i = target.attributes.length - 1; i >= 0; i--) {
      const attr = target.attributes[i];
      if (!attr || attr.name === 'style' || nextNames.has(attr.name)) continue;
      target.removeAttribute(attr.name);
    }
    if (kept.length && target.classList) {
      for (const cls of kept) target.classList.add(cls);
    }
  }

  /**
   * 通用浮层/弹窗复用补丁器：
   * 仅首次挂载保留 backdrop + [role="dialog"] 外壳节点，后续状态或选项切换时只同步属性与内部 HTML，
   * 避免重建外壳节点触发入场淡入/弹窗缩放动画导致的整窗闪烁，并自动保留滚动位置与输入框焦点。
   */
  function patchOverlayShell(container, html, opts) {
    if (!container) return 'noop';
    const nextHtml = String(html || '');
    if (!nextHtml) {
      resetOverlayShell(container);
      return 'cleared';
    }
    if (container.__xpOverlayHtml === nextHtml && container.firstElementChild) {
      return 'unchanged';
    }
    const o = opts || {};
    const doc = container.ownerDocument || (typeof document !== 'undefined' ? document : null);
    const existingRoot = container.firstElementChild;
    let nextRoot = null;
    if (doc && typeof doc.createElement === 'function') {
      const tpl = doc.createElement('template');
      tpl.innerHTML = nextHtml;
      nextRoot = tpl.content ? tpl.content.firstElementChild : tpl.firstElementChild;
    }

    const canPatchBackdrop = Boolean(
      existingRoot && nextRoot &&
      isOverlayBackdrop(existingRoot) && isOverlayBackdrop(nextRoot) &&
      existingRoot.querySelector('[role="dialog"]') && nextRoot.querySelector('[role="dialog"]')
    );
    const canPatchFloating = Boolean(
      !canPatchBackdrop && existingRoot && nextRoot &&
      existingRoot.getAttribute('role') === 'dialog' && nextRoot.getAttribute('role') === 'dialog' &&
      existingRoot.classList.contains('rg-peek') === nextRoot.classList.contains('rg-peek') &&
      !existingRoot.classList.contains('exp-backdrop')
    );

    if (canPatchBackdrop || canPatchFloating) {
      const targetDialog = canPatchBackdrop ? existingRoot.querySelector('[role="dialog"]') : existingRoot;
      const nextDialog = canPatchBackdrop ? nextRoot.querySelector('[role="dialog"]') : nextRoot;
      const scrollMap = [];
      if (o.preserveScroll !== false && Array.isArray(o.scrollSelectors)) {
        for (const sel of o.scrollSelectors) {
          const el = existingRoot.querySelector(sel);
          if (el && el.scrollTop) scrollMap.push([sel, el.scrollTop]);
        }
      }
      let savedInp = null;
      if (o.preserveInputSelector) {
        const focusScope = o.rootShadow || doc;
        const activeEl = focusScope && focusScope.activeElement;
        const curInp = existingRoot.querySelector(o.preserveInputSelector);
        if (curInp && activeEl === curInp) {
          savedInp = {
            val: curInp.value,
            start: typeof curInp.selectionStart === 'number' ? curInp.selectionStart : null,
            end: typeof curInp.selectionEnd === 'number' ? curInp.selectionEnd : null,
          };
        }
      }
      if (canPatchBackdrop) {
        syncOverlayAttrs(existingRoot, nextRoot);
        syncOverlayAttrs(targetDialog, nextDialog, o.preserveClasses);
      } else {
        syncOverlayAttrs(targetDialog, nextDialog, Array.isArray(o.preserveClasses) ? o.preserveClasses : ['positioned']);
      }
      if (targetDialog.innerHTML !== nextDialog.innerHTML) {
        targetDialog.innerHTML = nextDialog.innerHTML;
      }
      for (const [sel, top] of scrollMap) {
        const el = existingRoot.querySelector(sel);
        if (el) el.scrollTop = top;
      }
      if (savedInp) {
        const nextInp = existingRoot.querySelector(o.preserveInputSelector);
        if (nextInp) {
          nextInp.value = savedInp.val;
          if (typeof nextInp.focus === 'function') nextInp.focus();
          if (savedInp.start != null && savedInp.end != null && typeof nextInp.setSelectionRange === 'function') {
            try { nextInp.setSelectionRange(savedInp.start, savedInp.end); } catch (e) { /* 忽略不支持选区的输入类型 */ }
          }
        }
      }
      container.__xpOverlayHtml = nextHtml;
      return 'patched';
    }

    container.innerHTML = nextHtml;
    container.__xpOverlayHtml = nextHtml;
    return 'mounted';
  }

  const api = { MASCOT_MINI_SVG, SCHOLAR_MASCOT_SVG, VELOCITY_MASCOT_SVGS, PRO_MASCOT_SVG, PRO_MASCOT_MINI_SVG, PRO_PERK_SPIRITS, AI_ENGINE_SPIRITS, PRO_PAY_LOGOS, FLAG_SVGS, renderGrokQuotaBoxInner, renderVelocityBadgeInner, feedMarkText, renderFeedMark, renderFoldBar, renderVelocityPopover, buildModel, render, renderVoicePicker, voiceSuggestView, renderCopilotBubble, renderCopilotParts, renderOppFoot, setXcosNoteOpen, isXcosNoteOpen, renderReplyGuardPeek, renderReplyGuardModal, renderReplyGuardSettingsModal, renderPackImportPreview, renderExposureModal, renderExposureModalInner, patchOverlayShell, resetOverlayShell, clampFloatingPos, fmtCount, fmtMoney, fmtDay, fmtAgo, esc, extUrl, LINKS, STORE_ID, reviewUrl, resolveLang, setLang, resolveTimezone, setTimezone, getTimezone, L, brandName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { view: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
