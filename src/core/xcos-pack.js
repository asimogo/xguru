/*
 * X Creator OS 账号包与备份导入（纯函数，Node 可测）：
 *  - 账号包（xcos.account.v1）：一个账号的全部账号级数据——战略（含内容评估设置）、评估缓存、决策记录、
 *    已处理标记、续写记录。不含 AI 模型等应用级设置，不含 API Key 与登录信息。
 *  - 导入时识别：账号包、全量备份（xcos.backup.v1）、旧版决策记录导出（xcos.data.export.v1）、战略导出。
 *  - 导入的文件一律当作不可信数据：逐条校验，类型或枚举不对的记录丢弃，链接只认 x.com / twitter.com。
 *  - 合并不删除本机已有的任何记录：决策按 ID 去重，评估缓存保留较新的，续写记录见 growth.mergeState。
 * 应用级设置（AI 模型、开关、上游面板设置）只在全量备份里，恢复前列出会变化的项（configPlan、xcos-upstream.settingsPlan）；
 * 对标账号与黑名单也只在全量备份里，跟着各自的账号导入。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const ST = isNode ? require('./strategy.js') : (root.XP && root.XP.strategy);
  const CJ = isNode ? require('./content-judge.js') : (root.XP && root.XP.contentJudge);
  const DL = isNode ? require('./decision-log.js') : (root.XP && root.XP.decisionLog);
  const G = isNode ? require('./growth.js') : (root.XP && root.XP.growth);
  const XS = isNode ? require('./xcos-store.js') : (root.XP && root.XP.xcosStore);
  const Safety = isNode ? require('./safety.js') : (root.XP && root.XP.safety);
  const UP = isNode ? require('./xcos-upstream.js') : (root.XP && root.XP.xcosUpstream);

  const ACCOUNT_FORMAT = 'xcos.account.v1';
  const MAX_ACCOUNTS = 50;
  const MAX_FILE_BYTES = 20 * 1024 * 1024;
  const ID_RE = /^\d{1,25}$/;
  const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
  const KEY_RE = /^[a-z0-9_]{1,15}$/;
  const DECISION_ID_RE = /^dec_[a-z0-9_]{1,40}$/;
  const CHANNELS = ['api', 'manual', 'chatgpt'];

  /* ---------- 基础校验 ---------- */

  const plain = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  const isStr = (v) => typeof v === 'string';
  const clip = (v, max) => String(v).replace(/\u0000/g, '').slice(0, max);
  const strOr = (v, max, fallback) => (isStr(v) ? clip(v, max) : fallback);
  const finite = (v) => typeof v === 'number' && Number.isFinite(v);
  const score = (v) => finite(v) && v >= 0 && v <= 100;
  const handleKey = (v) => (ST ? ST.handleKey(v) : String(v || '').replace(/^@+/, '').toLowerCase());

  /** 字符串列表：非字符串项丢弃，逐项截断，限制条数 */
  function strList(v, maxItems, maxLen) {
    if (!Array.isArray(v)) return [];
    return v.filter(isStr).map((x) => clip(x, maxLen)).filter(Boolean).slice(0, maxItems);
  }

  /** 只认 https 的 x.com / twitter.com 链接，其他一律当作没有 */
  function safeXUrl(v) {
    if (!isStr(v) || !v || v.length > 300) return '';
    try {
      const u = new URL(v);
      const host = u.hostname.toLowerCase();
      if (u.protocol !== 'https:' || u.username || u.password) return '';
      return /^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/.test(host) ? v : '';
    } catch (e) {
      return '';
    }
  }

  function handleOrEmpty(v) {
    return isStr(v) && HANDLE_RE.test(v) ? v : '';
  }

  /* ---------- 记录校验 ---------- */

  /**
   * 评估记录（content-judge.finalizeEvaluation 的输出）。必需字段或枚举不对时整条丢弃；
   * 文字超长时截断，未知字段不保留。合法记录校验前后内容相同。
   */
  function sanitizeEvaluation(r, key) {
    if (!plain(r) || !CJ) return null;
    if (r.schemaVersion !== CJ.SCHEMA_VERSION || r.source !== 'ai') return null;
    if (!isStr(r.tweetId) || !ID_RE.test(r.tweetId)) return null;
    const ck = r.cacheKey;
    if (!isStr(ck) || ck.length > 400 || !ck.startsWith(`${key}|`) || !ck.endsWith(`|${CJ.SCHEMA_VERSION}`) || !ck.includes(`|${r.tweetId}|`)) return null;
    if (!score(r.overallScore) || !score(r.rawScore)) return null;
    if (!Object.prototype.hasOwnProperty.call(CJ.TIERS, r.tier)) return null;
    if (!CJ.ACTIONS.includes(r.recommendedAction)) return null;
    if (!finite(r.evaluatedAt) || r.evaluatedAt <= 0) return null;
    if (!plain(r.dimensionScores)) return null;
    const dims = {};
    for (const k of CJ.DIMENSION_KEYS) {
      const d = r.dimensionScores[k];
      if (!plain(d) || !score(d.score) || !isStr(d.reason) || !score(d.weight)) return null;
      dims[k] = { score: d.score, reason: clip(d.reason, 300), weight: d.weight };
    }
    const reasons = strList(r.reasons, 4, 300);
    if (!reasons.length) return null;
    const angles = (Array.isArray(r.originalAngles) ? r.originalAngles : [])
      .filter((a) => plain(a) && isStr(a.title) && a.title && isStr(a.infoGain) && a.infoGain)
      .slice(0, 3)
      .map((a) => ({ title: clip(a.title, 80), infoGain: clip(a.infoGain, 400), format: CJ.ANGLE_FORMATS.includes(a.format) ? a.format : null }));
    const ls = plain(r.localScreen) ? r.localScreen : {};
    const localScreen = {
      flags: (Array.isArray(ls.flags) ? ls.flags : [])
        .filter((f) => plain(f) && isStr(f.id) && isStr(f.label))
        .slice(0, 12)
        .map((f) => ({ id: clip(f.id, 40), label: clip(f.label, 120), severity: strOr(f.severity, 20, '') })),
      matchedTracks: strList(ls.matchedTracks, 10, 60),
    };
    if (isStr(ls.level) && Object.prototype.hasOwnProperty.call(CJ.SCREEN_LEVEL_LABELS, ls.level)) {
      localScreen.level = ls.level;
    }
    const out = {
      schemaVersion: CJ.SCHEMA_VERSION,
      source: 'ai',
      tweetId: r.tweetId,
      tweetUrl: safeXUrl(r.tweetUrl),
      authorHandle: handleOrEmpty(r.authorHandle),
      accountId: strOr(r.accountId, 30, ''),
      strategyId: strOr(r.strategyId, 60, null),
      strategyVersion: Number.isInteger(r.strategyVersion) && r.strategyVersion > 0 ? r.strategyVersion : null,
      overallScore: r.overallScore,
      rawScore: r.rawScore,
      tier: r.tier,
      dimensionScores: dims,
      topicCategory: strOr(r.topicCategory, 40, null),
      relevanceLevel: CJ.RELEVANCE_LEVELS.includes(r.relevanceLevel) ? r.relevanceLevel : null,
      matchedTracks: strList(r.matchedTracks, 3, 60),
      recommendedAction: r.recommendedAction,
      aiRecommendedAction: CJ.ACTIONS.includes(r.aiRecommendedAction) ? r.aiRecommendedAction : null,
      alternativeActions: (Array.isArray(r.alternativeActions) ? r.alternativeActions : []).filter((a) => CJ.ACTIONS.includes(a) && a !== r.recommendedAction).slice(0, 3),
      reasons,
      originalAngles: angles,
      contentPotential: CJ.CONTENT_POTENTIAL.includes(r.contentPotential) ? r.contentPotential : 'none',
      researchAuthor: r.researchAuthor === true,
      researchAuthorReason: strOr(r.researchAuthorReason, 200, ''),
      followUpTopic: strOr(r.followUpTopic, 160, null),
      evidence: strList(r.evidence, 4, 300),
      missingInformation: strList(r.missingInformation, 4, 300),
      risks: strList(r.risks, 4, 300),
      requiresFactCheck: r.requiresFactCheck === true,
      confidence: finite(r.confidence) && r.confidence >= 0 && r.confidence <= 1 ? r.confidence : null,
      needsHumanJudgment: r.needsHumanJudgment === true,
      adjustments: strList(r.adjustments, 20, 400),
      warnings: strList(r.warnings, 20, 300),
      localScreen,
      textHash: strOr(r.textHash, 80, ''),
      model: strOr(r.model, 120, ''),
      channel: CHANNELS.includes(r.channel) ? r.channel : 'api',
      evaluatedAt: r.evaluatedAt,
      cacheKey: ck,
      ...(r.engage === CJ.ENGAGE_VERSION ? {
        engage: r.engage,
        aiAlternativeActions: (Array.isArray(r.aiAlternativeActions) ? r.aiAlternativeActions : []).filter((a) => CJ.ACTIONS.includes(a)).slice(0, 2),
        aiNeedsHumanJudgment: r.aiNeedsHumanJudgment === true,
        advice: strOr(r.advice, 300, ''),
      } : {}),
    };
    return out;
  }

  /** 决策记录（decision-log.addDecision 的输出） */
  function sanitizeDecision(r) {
    if (!plain(r) || !DL || !CJ) return null;
    if (!isStr(r.id) || !DECISION_ID_RE.test(r.id)) return null;
    if (r.kind !== 'choice' && r.kind !== 'feedback') return null;
    if (!isStr(r.tweetId) || !ID_RE.test(r.tweetId)) return null;
    if (!finite(r.createdAt) || r.createdAt <= 0) return null;
    let choice = null;
    let verdict = null;
    let tags = [];
    if (r.kind === 'choice') {
      if (!CJ.ACTIONS.includes(r.choice)) return null;
      choice = r.choice;
    } else {
      if (r.verdict !== 'accurate' && r.verdict !== 'misjudged') return null;
      verdict = r.verdict;
      tags = [...new Set((Array.isArray(r.tags) ? r.tags : []).filter((t) => DL.FEEDBACK_TAG_IDS.includes(t)))];
    }
    return {
      id: r.id,
      kind: r.kind,
      tweetId: r.tweetId,
      tweetUrl: safeXUrl(r.tweetUrl),
      authorHandle: handleOrEmpty(r.authorHandle),
      accountId: strOr(r.accountId, 30, ''),
      strategyId: strOr(r.strategyId, 60, null),
      strategyVersion: Number.isInteger(r.strategyVersion) && r.strategyVersion > 0 ? r.strategyVersion : null,
      evaluationKey: strOr(r.evaluationKey, 400, null),
      evalSource: isStr(r.evalSource) && /^[a-z_]{1,20}$/.test(r.evalSource) ? r.evalSource : null,
      evalChannel: CHANNELS.includes(r.evalChannel) ? r.evalChannel : null,
      overallScore: score(r.overallScore) ? r.overallScore : null,
      tier: Object.prototype.hasOwnProperty.call(CJ.TIERS, r.tier) ? r.tier : null,
      recommendedAction: CJ.ACTIONS.includes(r.recommendedAction) ? r.recommendedAction : null,
      reasons: strList(r.reasons, 3, 300),
      localLevel: strOr(r.localLevel, 20, null) || null,
      choice,
      adopted: typeof r.adopted === 'boolean' ? r.adopted : null,
      verdict,
      tags,
      note: strOr(r.note, 500, ''),
      linkedPostUrl: safeXUrl(r.linkedPostUrl) || null,
      createdAt: r.createdAt,
    };
  }

  /** 按 evaluatedAt 取每条推文最新的评估；超过上限时丢弃最旧的 */
  function rebuildEvaluationIndex(data) {
    const max = (DL && DL.MAX_EVALUATIONS) || 600;
    const at = (k) => Number(data.evaluations[k] && data.evaluations[k].evaluatedAt) || 0;
    const keys = Object.keys(data.evaluations);
    if (keys.length > max) {
      // 与平时的缓存上限相同：超出时丢弃最旧的
      keys.sort((a, b) => at(a) - at(b));
      for (const k of keys.slice(0, keys.length - max)) delete data.evaluations[k];
    }
    const latest = {};
    for (const k of Object.keys(data.evaluations)) {
      const ev = data.evaluations[k];
      const tid = ev && isStr(ev.tweetId) ? ev.tweetId : '';
      if (!tid) continue;
      const cur = latest[tid];
      if (!cur || at(cur) <= at(k)) latest[tid] = k;
    }
    data.latestByTweet = latest;
    return data;
  }

  function capDecisions(list) {
    const max = (DL && DL.MAX_DECISIONS) || 3000;
    const t = (d) => Number(d && d.createdAt) || 0;
    const sorted = list.slice().sort((a, b) => t(a) - t(b));
    return sorted.length > max ? sorted.slice(sorted.length - max) : sorted;
  }

  function capHandled(map) {
    const max = (DL && DL.MAX_DECISIONS) || 3000;
    const keys = Object.keys(map);
    if (keys.length <= max) return map;
    keys.sort((a, b) => (Number(map[a] && map[a].at) || 0) - (Number(map[b] && map[b].at) || 0));
    for (const k of keys.slice(0, keys.length - max)) delete map[k];
    return map;
  }

  /**
   * 校验一个账号的评估与决策数据。evaluations 可以是对象（按 cacheKey）或数组（旧版导出）。
   * 返回 { data, dropped: { evaluations, decisions, handled } }。
   */
  function sanitizeData(raw, display) {
    const key = handleKey(display);
    const data = DL.emptyData(display);
    const dropped = { evaluations: 0, decisions: 0, handled: 0 };
    const r = plain(raw) ? raw : {};
    const evs = Array.isArray(r.evaluations) ? r.evaluations : (plain(r.evaluations) ? Object.values(r.evaluations) : []);
    for (const ev of evs) {
      const clean = sanitizeEvaluation(ev, key);
      if (!clean) { dropped.evaluations++; continue; }
      const cur = data.evaluations[clean.cacheKey];
      if (!cur || cur.evaluatedAt < clean.evaluatedAt) data.evaluations[clean.cacheKey] = clean;
    }
    const seen = new Set();
    for (const d of Array.isArray(r.decisions) ? r.decisions : []) {
      const clean = sanitizeDecision(d);
      if (!clean || seen.has(clean.id)) { dropped.decisions++; continue; }
      seen.add(clean.id);
      data.decisions.push(clean);
    }
    data.decisions = capDecisions(data.decisions);
    if (plain(r.handled)) {
      for (const tid of Object.keys(r.handled)) {
        const v = r.handled[tid];
        if (!ID_RE.test(tid) || !plain(v) || !CJ.ACTIONS.includes(v.choice) || !finite(v.at)) { dropped.handled++; continue; }
        data.handled[tid] = { choice: v.choice, at: v.at };
      }
    }
    capHandled(data.handled);
    rebuildEvaluationIndex(data);
    return { data, dropped };
  }

  /**
   * 把导入的数据并入本机数据（本机的记录一条不删）：
   *  - 评估缓存：本机没有的加入；同一 cacheKey 时保留较新的；
   *  - 决策记录：按 ID 去重后合并，按时间排序；
   *  - 已处理标记：本机没有或导入的更新时采用导入的。
   * 返回 { data, counts: { evaluations, evaluationsUpdated, decisions, handled } }。
   */
  function mergeData(localRaw, incoming, display) {
    const data = DL.normalizeData(JSON.parse(JSON.stringify(localRaw || null)), display);
    const inc = incoming && plain(incoming) ? incoming : DL.emptyData(display);
    const counts = { evaluations: 0, evaluationsUpdated: 0, decisions: 0, handled: 0 };
    for (const k of Object.keys(inc.evaluations || {})) {
      const ev = inc.evaluations[k];
      const cur = data.evaluations[k];
      if (!cur) { data.evaluations[k] = ev; counts.evaluations++; }
      else if ((Number(cur.evaluatedAt) || 0) < ev.evaluatedAt) { data.evaluations[k] = ev; counts.evaluationsUpdated++; }
    }
    const ids = new Set(data.decisions.map((d) => d && d.id));
    for (const d of inc.decisions || []) {
      if (ids.has(d.id)) continue;
      ids.add(d.id);
      data.decisions.push(d);
      counts.decisions++;
    }
    data.decisions = capDecisions(data.decisions);
    for (const tid of Object.keys(inc.handled || {})) {
      const v = inc.handled[tid];
      const cur = data.handled[tid];
      if (!cur || (Number(cur.at) || 0) < v.at) { data.handled[tid] = v; counts.handled++; }
    }
    capHandled(data.handled);
    rebuildEvaluationIndex(data);
    const incDisplay = DL.displayHandleOf(inc.displayHandle);
    if (incDisplay && incDisplay.toLowerCase() === data.handle && data.displayHandle === data.handle && incDisplay !== data.handle) {
      data.displayHandle = incDisplay;
    }
    return { data, counts };
  }

  /* ---------- 账号包 ---------- */

  /** 生成账号包对象（下载前 JSON.stringify）；data / growth 是本机存储中的原始值 */
  function buildAccountPack(input, now) {
    const i = input || {};
    const key = handleKey(i.handle || (i.strategy && i.strategy.accountHandle));
    const data = DL.normalizeData(i.data, i.handle || key);
    const display = (i.strategy && i.strategy.accountHandle) || data.displayHandle || key;
    return DL.stripSecrets({
      format: ACCOUNT_FORMAT,
      exportedAt: new Date(Number(now) || Date.now()).toISOString(),
      account: display,
      note: '账号级数据：战略（含内容评估设置）、评估缓存、决策记录与续写记录。不含 AI 模型等应用级设置，不含 API Key 与登录信息。',
      strategy: i.strategy || null,
      data: { evaluations: data.evaluations, decisions: data.decisions, handled: data.handled },
      growth: i.growth && G ? G.normalizeState(i.growth, key) : null,
      summary: DL.summarize(data),
    });
  }

  function fileName(display, stamp) {
    const safe = handleOrEmpty(display) || 'account';
    return `xcos-account-${safe}-${stamp}.json`;
  }

  /* ---------- 导入解析 ---------- */

  function countGrowth(raw) {
    const r = plain(raw) ? raw : {};
    return {
      links: plain(r.links) ? Object.keys(r.links).length : 0,
      drafts: plain(r.drafts) ? Object.keys(r.drafts).length : 0,
    };
  }

  /** 组装一个账号的导入项；strategyRaw / dataRaw / growthRaw 都可以为空 */
  function accountEntry(key, display, strategyRaw, dataRaw, growthRaw, errors, warnings) {
    const entry = { key, display: display || key, strategy: null, data: null, growth: null, upstream: null, dropped: { evaluations: 0, decisions: 0, handled: 0, links: 0, drafts: 0 } };
    if (strategyRaw) {
      const res = ST.validateStrategy(strategyRaw);
      if (!res.ok || !res.value) {
        errors.push(`@${entry.display} 的战略没有通过校验，未导入：${res.errors.join('；')}`);
      } else if (handleKey(res.value.accountHandle) !== key) {
        errors.push(`@${entry.display}：文件中的战略属于 @${res.value.accountHandle}，未导入`);
      } else {
        entry.strategy = res.value;
        entry.display = res.value.accountHandle;
        for (const w of res.warnings) warnings.push(`@${entry.display}：${w}`);
      }
    }
    if (dataRaw) {
      const s = sanitizeData(dataRaw, entry.display);
      entry.data = s.data;
      Object.assign(entry.dropped, s.dropped);
      const disp = DL.displayHandleOf(plain(dataRaw) ? dataRaw.displayHandle : '');
      if (!entry.strategy && disp && disp.toLowerCase() === key) entry.display = disp;
    }
    if (growthRaw && G) {
      const before = countGrowth(growthRaw);
      entry.growth = G.normalizeState(growthRaw, key);
      entry.dropped.links = Math.max(0, before.links - Object.keys(entry.growth.links).length);
      entry.dropped.drafts = Math.max(0, before.drafts - Object.keys(entry.growth.drafts).length);
    }
    const d = entry.dropped;
    const dropTotal = d.evaluations + d.decisions + d.handled + d.links + d.drafts;
    if (dropTotal) {
      const parts = [];
      if (d.evaluations) parts.push(`评估 ${d.evaluations} 条`);
      if (d.decisions) parts.push(`决策 ${d.decisions} 条`);
      if (d.handled) parts.push(`已处理标记 ${d.handled} 条`);
      if (d.links) parts.push(`续写关联 ${d.links} 条`);
      if (d.drafts) parts.push(`续写草稿 ${d.drafts} 份`);
      warnings.push(`@${entry.display}：跳过了格式不对或重复的记录（${parts.join('、')}）`);
    }
    return entry;
  }

  /** 战略导出文件（或手写的战略 JSON）的形状：数组、带 strategies 数组、带战略导出格式或带 accountHandle 的对象 */
  function looksLikeStrategy(obj) {
    if (Array.isArray(obj)) return obj.length > 0;
    if (!plain(obj)) return false;
    if (obj.format === ST.EXPORT_FORMAT || Array.isArray(obj.strategies)) return true;
    return !('format' in obj) && 'accountHandle' in obj;
  }

  /**
   * 解析导入文件。返回 { ok, kind, exportedAt, accounts, config, settings, errors, warnings }；
   * kind：account（账号包）| backup（全量备份）| data（旧版决策记录导出）| strategy（战略导出）。
   */
  function parseImport(text) {
    const errors = [];
    const warnings = [];
    const fail = (msg) => ({ ok: false, kind: '', exportedAt: '', accounts: [], config: null, errors: [msg], warnings: [] });
    if (isStr(text) && text.length > MAX_FILE_BYTES) return fail('文件过大');
    let obj;
    try {
      obj = isStr(text) ? JSON.parse(text) : text;
    } catch (e) {
      return fail('不是有效的 JSON 文件');
    }
    const exportedAt = plain(obj) && isStr(obj.exportedAt) ? clip(obj.exportedAt, 40) : '';
    const keyOf = (v) => {
      const k = handleKey(v);
      return KEY_RE.test(k) ? k : '';
    };
    let kind = '';
    const accounts = [];
    let config = null;
    let settings = null; // 上游面板设置

    if (plain(obj) && obj.format === ACCOUNT_FORMAT) {
      kind = 'account';
      const key = keyOf(obj.account || (plain(obj.strategy) && obj.strategy.accountHandle));
      if (!key) return fail('账号包里的账号名无效');
      accounts.push(accountEntry(key, isStr(obj.account) ? obj.account : key, plain(obj.strategy) ? obj.strategy : null, plain(obj.data) ? obj.data : null, plain(obj.growth) ? obj.growth : null, errors, warnings));
    } else if (plain(obj) && XS && obj.format === XS.BACKUP_FORMAT) {
      kind = 'backup';
      const strategies = new Map();
      for (const s of Array.isArray(obj.strategies) ? obj.strategies : []) {
        const k = plain(s) ? keyOf(s.accountHandle) : '';
        if (k) strategies.set(k, s);
        else errors.push('备份中有一份战略的账号名无效，已跳过');
      }
      const dataMap = plain(obj.data) ? obj.data : {};
      const growthMap = plain(obj.growth) ? obj.growth : {};
      const up = UP ? UP.parseUpstream(obj.upstream) : null;
      const upAccounts = up ? up.accounts : {};
      settings = up && up.settings && Object.keys(up.settings).length ? up.settings : null;
      const keys = new Set([...strategies.keys(), ...Object.keys(upAccounts)]);
      for (const k of Object.keys(dataMap).concat(Object.keys(growthMap))) {
        if (KEY_RE.test(k)) keys.add(k);
        else errors.push(`备份中有无效的账号名「${clip(k, 30)}」，已跳过`);
      }
      for (const k of [...keys].sort().slice(0, MAX_ACCOUNTS)) {
        accounts.push(accountEntry(k, k, strategies.get(k) || null, plain(dataMap[k]) ? dataMap[k] : null, plain(growthMap[k]) ? growthMap[k] : null, errors, warnings));
        const own = Object.prototype.hasOwnProperty.call(upAccounts, k) ? upAccounts[k] : null;
        const entry = accounts[accounts.length - 1];
        entry.upstream = own;
        if (own && entry.display === k) entry.display = own.account;
      }
      if (keys.size > MAX_ACCOUNTS) warnings.push(`账号超过 ${MAX_ACCOUNTS} 个，只读取前 ${MAX_ACCOUNTS} 个`);
      config = plain(obj.config) ? obj.config : null;
    } else if (plain(obj) && DL && obj.format === DL.EXPORT_FORMAT) {
      kind = 'data';
      const key = keyOf(obj.account || (plain(obj.strategy) && obj.strategy.accountHandle));
      if (!key) return fail('文件里的账号名无效');
      accounts.push(accountEntry(key, isStr(obj.account) ? obj.account : key, plain(obj.strategy) ? obj.strategy : null, { evaluations: obj.evaluations, decisions: obj.decisions }, null, errors, warnings));
    } else if (!looksLikeStrategy(obj)) {
      return fail('无法识别的文件：请选择账号包、备份或战略导出文件');
    } else {
      const res = ST.importStrategies(obj);
      if (!res.items.length) return { ok: false, kind: '', exportedAt, accounts: [], config: null, errors: res.errors.length ? res.errors : ['无法识别的文件：请选择账号包、备份或战略导出文件'], warnings: res.warnings };
      kind = 'strategy';
      const seen = new Set();
      for (const s of res.items) {
        const k = keyOf(s.accountHandle);
        if (!k || seen.has(k)) continue;
        seen.add(k);
        accounts.push({ key: k, display: s.accountHandle, strategy: s, data: null, growth: null, dropped: { evaluations: 0, decisions: 0, handled: 0, links: 0, drafts: 0 } });
      }
      errors.push(...res.errors);
      warnings.push(...res.warnings);
    }

    const usable = accounts.filter((a) => a.strategy || a.data || a.growth || a.upstream);
    if (!usable.length && !config && !settings) errors.push('文件中没有可以导入的内容');
    return { ok: usable.length > 0 || Boolean(config || settings), kind, exportedAt, accounts: usable, config, settings, errors, warnings };
  }

  /** 导入项的条数（预览用） */
  function entryCounts(entry) {
    const e = entry || {};
    return {
      strategyVersion: e.strategy ? e.strategy.version : null,
      evaluations: e.data ? Object.keys(e.data.evaluations).length : 0,
      decisions: e.data ? e.data.decisions.length : 0,
      links: e.growth ? Object.keys(e.growth.links).length : 0,
      drafts: e.growth ? Object.keys(e.growth.drafts).length : 0,
      creators: e.upstream ? e.upstream.creators.length : 0,
      blacklist: e.upstream ? e.upstream.blacklist.length : 0,
    };
  }

  /** 本机战略与导入的战略：none（本机没有）| same（实质内容相同）| differs */
  function strategyRelation(local, incoming) {
    if (!incoming) return '';
    if (!local) return 'none';
    return ST.fingerprint(local) === ST.fingerprint(incoming) ? 'same' : 'differs';
  }

  /* ---------- 应用级设置 ---------- */

  function hostOf(url) {
    try {
      return url ? new URL(url).host : '';
    } catch (e) {
      return '';
    }
  }

  /**
   * 恢复备份里的应用级设置前列出会变化的项。「记住登录」不随备份恢复（保留本机的值），
   * 避免一份被改过的文件悄悄让登录令牌写入硬盘。
   * 返回 { next, changes: [文字], turnsOn: [会被打开的上游高风险功能] }。
   */
  function configPlan(current, incoming) {
    const cur = Safety.normalizeConfig(current);
    const inc = Safety.normalizeConfig(incoming);
    inc.ai.chatgptRemember = cur.ai.chatgptRemember;
    inc.opportunity = cur.opportunity; // 「选题工作台」的开关与自有账号名单只在本机设置，不随备份恢复
    const changes = [];
    const turnsOn = [];
    const onOff = (v) => (v ? '开' : '关');
    if (cur.enabled !== inc.enabled) changes.push(`在 X 页面显示战略徽章与详情面板：${onOff(cur.enabled)} → ${onOff(inc.enabled)}`);
    if (cur.growth.enabled !== inc.growth.enabled) changes.push(`续写与回看：${onOff(cur.growth.enabled)} → ${onOff(inc.growth.enabled)}`);
    for (const f of Safety.SAFETY_FEATURES) {
      if (cur.safety[f.key] === inc.safety[f.key]) continue;
      changes.push(`${f.zh}：${onOff(cur.safety[f.key])} → ${onOff(inc.safety[f.key])}`);
      if (inc.safety[f.key]) turnsOn.push(f.zh);
    }
    if (JSON.stringify(cur.ai) !== JSON.stringify(inc.ai)) {
      const a = inc.ai;
      const modeText = a.mode === 'chatgpt' ? `ChatGPT 账号（模型 ${a.chatgptModel || '未选'}）` : (a.mode === 'manual' ? '手动转交' : `API（${hostOf(a.baseUrl) || '未填写 Base URL'} · 模型 ${a.model || '未填写'}）`);
      changes.push(`AI 模型：AI 功能${onOff(a.enabled)}，调用方式 ${modeText}，每日预算 ${a.dailyBudget} 次`);
    }
    return { next: inc, changes, turnsOn };
  }

  const api = {
    ACCOUNT_FORMAT,
    MAX_FILE_BYTES,
    safeXUrl,
    sanitizeEvaluation,
    sanitizeDecision,
    sanitizeData,
    mergeData,
    buildAccountPack,
    fileName,
    parseImport,
    entryCounts,
    strategyRelation,
    configPlan,
  };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { xcosPack: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
