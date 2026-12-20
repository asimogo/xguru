/*
 * 评估缓存与决策记录（纯函数）：
 * 1. 按账号隔离：每个账号一份数据（chrome.storage.local['xcos:data:<handle>']）；
 * 2. evaluations：AI 评估结果缓存（按缓存键，最多 600 条，超出按评估时间淘汰最旧）；
 * 3. decisions：用户本人的实际选择与反馈（最多 3000 条）；只记录，不触发任何 X 操作；
 * 4. 导出：JSON（全部）与 CSV（决策），不包含任何凭证。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const CJ = isNode ? require('./content-judge.js') : (root.XP && root.XP.contentJudge);

  const DATA_SCHEMA = 'xcos.data.v1';
  const EXPORT_FORMAT = 'xcos.data.export.v1';
  const MAX_EVALUATIONS = 600;
  const MAX_DECISIONS = 3000;

  const FEEDBACK_TAGS = Object.freeze([
    { id: 'accurate', label: '判断准确' },
    { id: 'track_irrelevant', label: '赛道不相关' },
    { id: 'traffic_unreasonable', label: '流量判断不合理' },
    { id: 'weak_angles', label: '回复角度缺乏价值' },
    { id: 'factual_error', label: '存在事实错误' },
    { id: 'worth_digging', label: '内容值得深挖' },
    { id: 'other', label: '其他' },
  ]);
  const FEEDBACK_TAG_IDS = FEEDBACK_TAGS.map((t) => t.id);

  const ACTIONS = (CJ && CJ.ACTIONS) || [];

  function handleKey(h) {
    return String(h || '').replace(/^@+/, '').trim().toLowerCase();
  }

  /** 保留原始大小写的 Handle（X 页面上显示的样子）；不合法时返回空串 */
  function displayHandleOf(h) {
    const s = String(h || '').replace(/^@+/, '').trim();
    return /^[A-Za-z0-9_]{1,15}$/.test(s) ? s : '';
  }

  const hasUpper = (s) => !!s && s !== s.toLowerCase();

  function emptyData(handle) {
    return {
      schemaVersion: DATA_SCHEMA,
      handle: handleKey(handle),
      displayHandle: displayHandleOf(handle),
      evaluations: {},
      latestByTweet: {},
      decisions: [],
      handled: {},
    };
  }

  /** 旧数据没有 displayHandle 时，从评估与决策记录的 accountId 中找回原始大小写 */
  function displayFromRecords(raw, key) {
    const pools = [
      Array.isArray(raw.decisions) ? raw.decisions.slice().reverse() : [],
      raw.evaluations && typeof raw.evaluations === 'object' ? Object.values(raw.evaluations) : [],
    ];
    for (const pool of pools) {
      for (const r of pool) {
        const d = displayHandleOf(r && r.accountId);
        if (d && d.toLowerCase() === key && hasUpper(d)) return d;
      }
    }
    return '';
  }

  /**
   * handle 可以是任意大小写：存储键与 data.handle 始终用小写；displayHandle 保留原始大小写。
   * 调用方给出带大写的 Handle（来自 X 页面或战略配置）时以它为准，否则沿用已保存的记录。
   */
  function normalizeData(raw, handle) {
    const base = emptyData(handle);
    if (!raw || typeof raw !== 'object') return base;
    if (raw.evaluations && typeof raw.evaluations === 'object' && !Array.isArray(raw.evaluations)) base.evaluations = raw.evaluations;
    if (raw.latestByTweet && typeof raw.latestByTweet === 'object') base.latestByTweet = raw.latestByTweet;
    if (Array.isArray(raw.decisions)) base.decisions = raw.decisions.filter((d) => d && typeof d === 'object');
    if (raw.handled && typeof raw.handled === 'object') base.handled = raw.handled;
    if (!hasUpper(base.displayHandle)) {
      const stored = displayHandleOf(raw.displayHandle);
      const known = stored && stored.toLowerCase() === base.handle ? stored : displayFromRecords(raw, base.handle);
      if (known) base.displayHandle = known;
    }
    return base;
  }

  /* ---------- 评估缓存 ---------- */

  function pruneEvaluations(data) {
    const keys = Object.keys(data.evaluations);
    if (keys.length <= MAX_EVALUATIONS) return;
    keys.sort((a, b) => (Number(data.evaluations[a].evaluatedAt) || 0) - (Number(data.evaluations[b].evaluatedAt) || 0));
    const drop = keys.slice(0, keys.length - MAX_EVALUATIONS);
    for (const k of drop) {
      const tid = data.evaluations[k] && data.evaluations[k].tweetId;
      delete data.evaluations[k];
      if (tid && data.latestByTweet[tid] === k) delete data.latestByTweet[tid];
    }
  }

  function putEvaluation(data, record) {
    if (!data || !record || !record.cacheKey) return data;
    data.evaluations[record.cacheKey] = record;
    if (record.tweetId) data.latestByTweet[record.tweetId] = record.cacheKey;
    pruneEvaluations(data);
    return data;
  }

  function getEvaluation(data, cacheKey) {
    return (data && data.evaluations && data.evaluations[cacheKey]) || null;
  }

  /** 该推文最近一次评估（可能来自旧的战略版本；调用方需比较 cacheKey 判断是否过期） */
  function latestEvaluationForTweet(data, tweetId) {
    if (!data || !tweetId) return null;
    const k = data.latestByTweet[String(tweetId)];
    return k ? getEvaluation(data, k) : null;
  }

  /* ---------- 决策记录 ---------- */

  function makeId(now) {
    return `dec_${(Number(now) || Date.now()).toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function str(v, max) {
    return String(v == null ? '' : v).replace(/\u0000/g, '').trim().slice(0, max);
  }

  /**
   * 追加一条决策：
   *  - kind='choice'：用户实际选择（choice 为行动枚举），会把推文标记为已处理；
   *  - kind='feedback'：对评估的反馈（verdict = accurate | misjudged，tags 为反馈标签）。
   * 返回 { ok, record, error }。
   */
  function addDecision(data, input, now) {
    const ts = Number(now) || Date.now();
    const i = input || {};
    const kind = i.kind === 'feedback' ? 'feedback' : 'choice';
    const tweetId = str(i.tweetId, 30);
    if (!/^\d{1,25}$/.test(tweetId)) return { ok: false, error: '推文 ID 无效' };
    const ev = i.evaluation && typeof i.evaluation === 'object' ? i.evaluation : null;

    const record = {
      id: makeId(ts),
      kind,
      tweetId,
      tweetUrl: str(i.tweetUrl || (ev && ev.tweetUrl), 300),
      authorHandle: str(i.authorHandle || (ev && ev.authorHandle), 30),
      accountId: str(i.accountId || (ev && ev.accountId) || (data && data.handle), 30),
      strategyId: ev ? ev.strategyId || null : (i.strategyId || null),
      strategyVersion: ev ? ev.strategyVersion || null : (i.strategyVersion || null),
      evaluationKey: ev ? ev.cacheKey || null : null,
      evalSource: ev ? ev.source || 'ai' : (i.evalSource || null),
      evalChannel: ev ? (ev.channel === 'manual' || ev.channel === 'chatgpt' ? ev.channel : 'api') : null,
      overallScore: ev && Number.isFinite(ev.overallScore) ? ev.overallScore : null,
      tier: ev ? ev.tier || null : null,
      recommendedAction: ev ? ev.recommendedAction || null : null,
      reasons: ev && Array.isArray(ev.reasons) ? ev.reasons.slice(0, 3) : [],
      localLevel: str(i.localLevel || (ev && ev.localScreen && ev.localScreen.level), 20) || null,
      choice: null,
      adopted: null,
      verdict: null,
      tags: [],
      note: str(i.note, 500),
      linkedPostUrl: null,
      createdAt: ts,
    };

    if (kind === 'choice') {
      const choice = String(i.choice || '').toUpperCase();
      if (!ACTIONS.includes(choice)) return { ok: false, error: `未知的行动：${str(i.choice, 30)}` };
      record.choice = choice;
      record.adopted = record.recommendedAction ? choice === record.recommendedAction : null;
    } else {
      const verdict = i.verdict === 'accurate' ? 'accurate' : (i.verdict === 'misjudged' ? 'misjudged' : null);
      if (!verdict) return { ok: false, error: '反馈必须是「判断准确」或「标记误判」' };
      record.verdict = verdict;
      const tags = (Array.isArray(i.tags) ? i.tags : []).filter((t) => FEEDBACK_TAG_IDS.includes(t));
      record.tags = verdict === 'accurate' ? ['accurate'] : [...new Set(tags.filter((t) => t !== 'accurate'))];
      if (verdict === 'misjudged' && !record.tags.length && !record.note) return { ok: false, error: '请至少选择一个误判原因或填写备注' };
    }

    data.decisions.push(record);
    if (data.decisions.length > MAX_DECISIONS) data.decisions.splice(0, data.decisions.length - MAX_DECISIONS);
    if (kind === 'choice') {
      data.handled[tweetId] = { choice: record.choice, at: ts };
      const keys = Object.keys(data.handled);
      if (keys.length > MAX_DECISIONS) {
        keys.sort((a, b) => (data.handled[a].at || 0) - (data.handled[b].at || 0));
        for (const k of keys.slice(0, keys.length - MAX_DECISIONS)) delete data.handled[k];
      }
    }
    return { ok: true, record };
  }

  /** 撤销对某推文的「已处理」标记（保留历史决策，只追加一条记录说明） */
  function clearHandled(data, tweetId) {
    if (data && data.handled) delete data.handled[String(tweetId)];
    return data;
  }

  function isHandled(data, tweetId) {
    return (data && data.handled && data.handled[String(tweetId)]) || null;
  }

  function decisionsForTweet(data, tweetId) {
    const id = String(tweetId);
    return ((data && data.decisions) || []).filter((d) => d.tweetId === id);
  }

  function summarize(data) {
    const decisions = (data && data.decisions) || [];
    const choices = decisions.filter((d) => d.kind === 'choice');
    const withRec = choices.filter((d) => d.adopted !== null);
    const feedback = decisions.filter((d) => d.kind === 'feedback');
    const accurate = feedback.filter((d) => d.verdict === 'accurate').length;
    const misjudged = feedback.filter((d) => d.verdict === 'misjudged').length;
    const tagCounts = {};
    for (const d of feedback) for (const t of d.tags || []) tagCounts[t] = (tagCounts[t] || 0) + 1;
    const choiceCounts = {};
    for (const d of choices) choiceCounts[d.choice] = (choiceCounts[d.choice] || 0) + 1;
    return {
      evaluations: Object.keys((data && data.evaluations) || {}).length,
      decisions: decisions.length,
      choices: choices.length,
      adopted: withRec.filter((d) => d.adopted).length,
      withRecommendation: withRec.length,
      adoptionRate: withRec.length ? withRec.filter((d) => d.adopted).length / withRec.length : null,
      feedbackAccurate: accurate,
      feedbackMisjudged: misjudged,
      feedbackAccuracy: accurate + misjudged ? accurate / (accurate + misjudged) : null,
      tagCounts,
      choiceCounts,
    };
  }

  /* ---------- 导出 ---------- */

  const SECRET_KEY_RE = /^(api[-_]?key|apikey|xcos:aikey|xguruaikey|authorization|bearer|access[-_]?token|auth[-_]?token|token|pro[-_]?token|secret|client[-_]?secret|password|cookie|ct0)$/i;

  /** 递归去掉疑似凭证字段（防御性：正常数据中不应出现） */
  function stripSecrets(value, depth) {
    const d = depth || 0;
    if (d > 8 || value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((v) => stripSecrets(v, d + 1));
    const out = {};
    for (const k of Object.keys(value)) {
      if (SECRET_KEY_RE.test(k)) continue;
      out[k] = stripSecrets(value[k], d + 1);
    }
    return out;
  }

  function exportData(data, strategy, now) {
    return stripSecrets({
      format: EXPORT_FORMAT,
      exportedAt: new Date(Number(now) || Date.now()).toISOString(),
      account: data ? (data.displayHandle || data.handle) : '',
      strategy: strategy || null,
      summary: summarize(data),
      evaluations: Object.values((data && data.evaluations) || {}),
      decisions: (data && data.decisions) || [],
    });
  }

  function csvCell(v) {
    let s = v === null || v === undefined ? '' : (Array.isArray(v) ? v.join(' | ') : String(v));
    // 防止表格软件把单元格当公式执行
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  const CSV_COLUMNS = [
    ['createdAt', '记录时间'],
    ['accountId', '账号'],
    ['kind', '类型'],
    ['tweetId', '推文 ID'],
    ['tweetUrl', '推文链接'],
    ['authorHandle', '作者'],
    ['strategyVersion', '战略版本'],
    ['evalSource', '评估来源'],
    ['evalChannel', '评估通道'],
    ['overallScore', '战略分'],
    ['tier', '分档'],
    ['recommendedAction', '推荐行动'],
    ['choice', '实际选择'],
    ['adopted', '是否采用推荐'],
    ['verdict', '反馈'],
    ['tags', '反馈标签'],
    ['note', '备注'],
    ['reasons', '推荐理由'],
  ];

  function decisionsToCsv(decisions) {
    const rows = [CSV_COLUMNS.map((c) => c[1]).join(',')];
    for (const d of decisions || []) {
      rows.push(CSV_COLUMNS.map(([k]) => {
        if (k === 'createdAt') return csvCell(d.createdAt ? new Date(d.createdAt).toISOString() : '');
        if (k === 'evalChannel') return csvCell({ manual: '手动转交', chatgpt: 'ChatGPT 账号', api: 'API' }[d.evalChannel] || '');
        if (k === 'adopted') return csvCell(d.adopted === null || d.adopted === undefined ? '' : (d.adopted ? '是' : '否'));
        return csvCell(d[k]);
      }).join(','));
    }
    return '\ufeff' + rows.join('\r\n');
  }

  const api = {
    DATA_SCHEMA,
    EXPORT_FORMAT,
    MAX_EVALUATIONS,
    MAX_DECISIONS,
    FEEDBACK_TAGS,
    FEEDBACK_TAG_IDS,
    emptyData,
    normalizeData,
    displayHandleOf,
    putEvaluation,
    getEvaluation,
    latestEvaluationForTweet,
    addDecision,
    clearHandled,
    isHandled,
    decisionsForTweet,
    summarize,
    stripSecrets,
    exportData,
    decisionsToCsv,
  };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { decisionLog: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
