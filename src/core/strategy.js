/*
 * 账号战略（Strategy Engine）纯函数：
 * 1. 战略配置 Schema、五个运营阶段与觀筑先生（@ArchAsset）预设；
 * 2. 校验与归一化（导入、编辑、复制都会经过这里）；
 * 3. 版本号：每次保存递增，评估缓存键包含该版本，战略变化后旧评估自动失效；
 * 4. 关键词编译缓存与提示词摘要。
 * 阶段只能由用户手动选择；本模块不包含任何自动切换阶段或自动修改目标的逻辑。
 */
(function (root) {
  'use strict';

  const TM = (typeof module !== 'undefined' && module.exports)
    ? require('./text-match.js')
    : (root.XP && root.XP.textMatch);

  const SCHEMA_VERSION = 'xcos.strategy.v1';
  const EXPORT_FORMAT = 'xcos.strategy.export.v1';

  const LIMITS = Object.freeze({
    tracks: 40,
    keywordsPerTrack: 80,
    keywordLength: 40,
    listItems: 40,
    listItemLength: 200,
    handles: 500,
    longText: 2000,
  });

  const STAGES = Object.freeze([
    {
      id: 'cold_start',
      code: 'A',
      label: '冷启动',
      focus: [
        '建立明确的专业定位',
        '发现精准受众',
        '寻找垂直行业标杆账号',
        '输出高质量原创内容',
        '通过有信息增量的真实回复建立行业联系',
        '避免无关热点和低质量高频互动',
      ],
    },
    {
      id: 'precise_growth',
      code: 'B',
      label: '精准增长',
      focus: [
        '提高精准关注者比例',
        '增加认证首页曝光',
        '建立稳定的核心内容方向',
        '识别有效的原创选题',
      ],
    },
    {
      id: 'brand_building',
      code: 'C',
      label: '专业品牌建设',
      focus: [
        '长期积累代表作',
        '深度原创长文',
        '原创案例、数据及研究',
        '形成可辨识的专业观点和创作风格',
      ],
    },
    {
      id: 'commercial',
      code: 'D',
      label: '商业转化',
      focus: [
        '吸引真实潜在客户',
        '展示专业服务及真实产品',
        '建立信任',
        '避免无关推广',
      ],
    },
    {
      id: 'steady',
      code: 'E',
      label: '稳定运营',
      focus: [
        '提高创作效率',
        '维护核心受众关系',
        '保持长期内容质量',
        '定期复盘',
      ],
    },
  ]);

  const STAGE_IDS = STAGES.map((s) => s.id);

  const LANGUAGES = Object.freeze([
    { id: 'zh-Hant', label: '繁体中文' },
    { id: 'zh-Hans', label: '简体中文' },
    { id: 'en', label: 'English' },
    { id: 'ja', label: '日本語' },
    { id: 'ko', label: '한국어' },
  ]);
  const LANGUAGE_IDS = LANGUAGES.map((l) => l.id);

  const DEFAULT_WEIGHTS = Object.freeze({ relevance: 30, audience: 25, originality: 20, propagation: 15, timing: 10 });
  const DEFAULT_THRESHOLDS = Object.freeze({ high: 80, medium: 60, observe: 40 });

  const DEFAULT_EVALUATION = Object.freeze({
    weights: DEFAULT_WEIGHTS,
    thresholds: DEFAULT_THRESHOLDS,
    replyMaxAgeHours: 48,
    minConfidence: 0.5,
    outputLanguage: 'zh-Hans',
  });

  /* ---------- 工具 ---------- */

  function str(v, max) {
    const s = String(v == null ? '' : v).replace(/\u0000/g, '').trim();
    return max ? s.slice(0, max) : s;
  }

  function clampInt(v, min, max, fallback) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function clampNum(v, min, max, fallback) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function toList(v) {
    if (Array.isArray(v)) return v;
    if (typeof v === 'string') return v.split(/\n+/);
    return [];
  }

  function cleanList(v, maxItems, maxLen) {
    const out = [];
    const seen = new Set();
    for (const item of toList(v)) {
      const s = str(item, maxLen || LIMITS.listItemLength);
      if (!s) continue;
      const key = TM ? TM.foldText(s) : s.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(s);
      if (out.length >= (maxItems || LIMITS.listItems)) break;
    }
    return out;
  }

  /** X Handle 归一化：去掉 @ 与首尾空白；非法字符返回空串 */
  function cleanHandle(v) {
    const s = str(v).replace(/^@+/, '');
    return /^[A-Za-z0-9_]{1,15}$/.test(s) ? s : '';
  }

  function handleKey(v) {
    return cleanHandle(v).toLowerCase();
  }

  function cleanHandles(v) {
    const out = [];
    const seen = new Set();
    for (const item of toList(v)) {
      const h = cleanHandle(item);
      if (!h || seen.has(h.toLowerCase())) continue;
      seen.add(h.toLowerCase());
      out.push(h);
      if (out.length >= LIMITS.handles) break;
    }
    return out;
  }

  function cleanTracks(v, label, warnings) {
    const out = [];
    const seen = new Set();
    for (const raw of Array.isArray(v) ? v : []) {
      const t = typeof raw === 'string' ? { name: raw, keywords: [raw] } : (raw && typeof raw === 'object' ? raw : null);
      if (!t) continue;
      const name = str(t.name, 60);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      let keywords = cleanList(t.keywords, LIMITS.keywordsPerTrack, LIMITS.keywordLength);
      if (!keywords.length) keywords = [name];
      const short = keywords.filter((k) => TM && TM.hasHan(k) && TM.foldText(k).replace(/\s+/g, '').length < 2);
      if (short.length && warnings) warnings.push(`${label}「${name}」包含单字关键词（${short.join('、')}），容易误匹配`);
      out.push({ name, keywords });
      if (out.length >= LIMITS.tracks) break;
    }
    return out;
  }

  function cleanTargets(v, defaults) {
    const src = v && typeof v === 'object' ? v : {};
    const out = {};
    for (const key of Object.keys(defaults)) {
      const d = defaults[key];
      const r = src[key] && typeof src[key] === 'object' ? src[key] : {};
      const min = clampInt(r.min, 0, 999, d.min);
      const max = clampInt(r.max, 0, 999, d.max);
      out[key] = { label: d.label, unit: d.unit, min: Math.min(min, max), max: Math.max(min, max) };
    }
    return out;
  }

  const DEFAULT_DAILY_TARGETS = Object.freeze({
    originalPosts: { label: '高质量原创主帖', unit: '条', min: 4, max: 6 },
    qualityReplies: { label: '有信息增量的精准回复', unit: '条', min: 20, max: 30 },
    topicDiscovery: { label: '发现优质选题', unit: '条', min: 3, max: 5 },
  });

  const DEFAULT_WEEKLY_TARGETS = Object.freeze({
    longArticles: { label: '原创深度长文', unit: '篇', min: 1, max: 1 },
    demoVideos: { label: '真实演示或专业案例视频', unit: '条', min: 1, max: 2 },
  });

  /** 权重只做范围限制，不在这里归一化；评估时按比例归一化（见 content-judge.normalizeWeights） */
  function cleanWeights(v) {
    const src = v && typeof v === 'object' ? v : {};
    const out = {};
    for (const k of Object.keys(DEFAULT_WEIGHTS)) out[k] = clampNum(src[k], 0, 100, DEFAULT_WEIGHTS[k]);
    const sum = Object.values(out).reduce((a, b) => a + b, 0);
    return sum > 0 ? out : Object.assign({}, DEFAULT_WEIGHTS);
  }

  /** 阈值保证 high > medium > observe，且位于 1–100 */
  function cleanThresholds(v) {
    const src = v && typeof v === 'object' ? v : {};
    let high = clampInt(src.high, 3, 100, DEFAULT_THRESHOLDS.high);
    let medium = clampInt(src.medium, 2, 99, DEFAULT_THRESHOLDS.medium);
    let observe = clampInt(src.observe, 1, 98, DEFAULT_THRESHOLDS.observe);
    if (medium >= high) medium = high - 1;
    if (observe >= medium) observe = medium - 1;
    return { high, medium, observe };
  }

  function cleanEvaluation(v) {
    const src = v && typeof v === 'object' ? v : {};
    const outputLanguage = LANGUAGE_IDS.includes(src.outputLanguage) ? src.outputLanguage : DEFAULT_EVALUATION.outputLanguage;
    return {
      weights: cleanWeights(src.weights),
      thresholds: cleanThresholds(src.thresholds),
      replyMaxAgeHours: clampInt(src.replyMaxAgeHours, 1, 24 * 30, DEFAULT_EVALUATION.replyMaxAgeHours),
      minConfidence: clampNum(src.minConfidence, 0, 1, DEFAULT_EVALUATION.minConfidence),
      outputLanguage,
    };
  }

  function makeId(now) {
    const rnd = Math.random().toString(36).slice(2, 8);
    return `stg_${(Number(now) || Date.now()).toString(36)}_${rnd}`;
  }

  /* ---------- Schema ---------- */

  function createEmptyStrategy(handle, now) {
    const ts = Number(now) || Date.now();
    return {
      schemaVersion: SCHEMA_VERSION,
      id: makeId(ts),
      accountHandle: cleanHandle(handle),
      accountName: '',
      bio: '',
      background: '',
      coreTracks: [],
      extendedTracks: [],
      excludedDomains: [],
      targetAudience: [],
      primaryLanguage: 'zh-Hans',
      contentLanguages: ['zh-Hans', 'zh-Hant', 'en'],
      writingStyle: [],
      stage: 'cold_start',
      goals: [],
      goalNote: '',
      originalPrinciples: [],
      replyPrinciples: [],
      dailyTargets: JSON.parse(JSON.stringify(DEFAULT_DAILY_TARGETS)),
      weeklyTargets: JSON.parse(JSON.stringify(DEFAULT_WEEKLY_TARGETS)),
      benchmarkHandles: [],
      blockedHandles: [],
      trustedHandles: [],
      evaluation: JSON.parse(JSON.stringify(DEFAULT_EVALUATION)),
      version: 1,
      createdAt: ts,
      updatedAt: ts,
    };
  }

  /**
   * 校验并归一化战略配置。
   * 返回 { ok, value, errors, warnings }；ok=false 时 value 仍是尽力清洗后的结果，调用方不应保存。
   */
  function validateStrategy(raw, opts) {
    const o = opts || {};
    const errors = [];
    const warnings = [];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, value: null, errors: ['战略配置必须是 JSON 对象'], warnings };
    }
    const now = Number(o.now) || Date.now();
    const base = createEmptyStrategy(raw.accountHandle, now);
    const accountHandle = cleanHandle(raw.accountHandle);
    if (!accountHandle) errors.push('X Handle 无效（只允许 1–15 位字母、数字或下划线）');

    const stage = STAGE_IDS.includes(raw.stage) ? raw.stage : 'cold_start';
    if (raw.stage && !STAGE_IDS.includes(raw.stage)) warnings.push(`未知运营阶段「${str(raw.stage, 30)}」，已改为冷启动`);

    const contentLanguages = cleanList(raw.contentLanguages, 6, 10).filter((l) => LANGUAGE_IDS.includes(l));
    const primaryLanguage = LANGUAGE_IDS.includes(raw.primaryLanguage) ? raw.primaryLanguage : base.primaryLanguage;

    const value = {
      schemaVersion: SCHEMA_VERSION,
      id: str(raw.id, 60) || base.id,
      accountHandle,
      accountName: str(raw.accountName, 80),
      bio: str(raw.bio, LIMITS.longText),
      background: str(raw.background, LIMITS.longText),
      coreTracks: cleanTracks(raw.coreTracks, '核心赛道', warnings),
      extendedTracks: cleanTracks(raw.extendedTracks, '延伸赛道', warnings),
      excludedDomains: cleanTracks(raw.excludedDomains, '排除领域', warnings),
      targetAudience: cleanList(raw.targetAudience),
      primaryLanguage,
      contentLanguages: contentLanguages.length ? contentLanguages : base.contentLanguages,
      writingStyle: cleanList(raw.writingStyle),
      stage,
      goals: cleanList(raw.goals, 10),
      goalNote: str(raw.goalNote, 400),
      originalPrinciples: cleanList(raw.originalPrinciples),
      replyPrinciples: cleanList(raw.replyPrinciples),
      dailyTargets: cleanTargets(raw.dailyTargets, DEFAULT_DAILY_TARGETS),
      weeklyTargets: cleanTargets(raw.weeklyTargets, DEFAULT_WEEKLY_TARGETS),
      benchmarkHandles: cleanHandles(raw.benchmarkHandles),
      blockedHandles: cleanHandles(raw.blockedHandles),
      trustedHandles: cleanHandles(raw.trustedHandles),
      evaluation: cleanEvaluation(raw.evaluation),
      version: clampInt(raw.version, 1, 1e9, 1),
      createdAt: Number(raw.createdAt) > 0 ? Number(raw.createdAt) : now,
      updatedAt: Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : now,
    };

    if (!value.coreTracks.length) errors.push('至少需要一个核心赛道');
    if (!value.excludedDomains.length) warnings.push('未设置排除领域：本地初筛不会因领域直接降级');
    if (!value.targetAudience.length) warnings.push('未设置目标受众：受众匹配度只能依据赛道估计');
    const blocked = new Set(value.blockedHandles.map((h) => h.toLowerCase()));
    const overlap = value.trustedHandles.filter((h) => blocked.has(h.toLowerCase()));
    if (overlap.length) errors.push(`同一账号不能同时在黑名单和白名单：${overlap.join(', ')}`);

    return { ok: errors.length === 0, value, errors, warnings };
  }

  /**
   * 准备保存：内容有变化时版本号 +1 并更新 updatedAt；prev 为当前已保存版本（可为空）。
   * 只比较实质字段，避免仅打开再保存就让评估缓存失效。
   */
  function prepareForSave(next, prev, now) {
    const ts = Number(now) || Date.now();
    const res = validateStrategy(next, { now: ts });
    if (!res.ok) return res;
    const value = res.value;
    if (prev && typeof prev === 'object') {
      value.id = prev.id || value.id;
      value.createdAt = Number(prev.createdAt) || value.createdAt;
      const prevVersion = clampInt(prev.version, 1, 1e9, 1);
      if (fingerprint(value) !== fingerprint(prev)) {
        value.version = prevVersion + 1;
        value.updatedAt = ts;
      } else {
        value.version = prevVersion;
        value.updatedAt = Number(prev.updatedAt) || ts;
      }
    } else {
      value.updatedAt = ts;
    }
    return res;
  }

  function fingerprint(s) {
    if (!s || typeof s !== 'object') return '';
    const copy = Object.assign({}, s);
    delete copy.version;
    delete copy.updatedAt;
    delete copy.createdAt;
    delete copy.id;
    return JSON.stringify(copy);
  }

  /** 复制到另一个账号：新 id、版本归 1，原账号不受影响 */
  function copyStrategy(src, targetHandle, now) {
    const ts = Number(now) || Date.now();
    const res = validateStrategy(Object.assign({}, src, { accountHandle: targetHandle }), { now: ts });
    if (!res.value) return res;
    res.value.id = makeId(ts);
    res.value.version = 1;
    res.value.createdAt = ts;
    res.value.updatedAt = ts;
    return res;
  }

  /* ---------- 导入导出 ---------- */

  function exportStrategies(list, now) {
    const items = (Array.isArray(list) ? list : [list]).filter((s) => s && typeof s === 'object');
    return JSON.stringify({
      format: EXPORT_FORMAT,
      exportedAt: new Date(Number(now) || Date.now()).toISOString(),
      strategies: items,
    }, null, 2);
  }

  /** 接受：导出文件、单个战略对象、战略数组；返回 { ok, items, errors, warnings } */
  function importStrategies(text, now) {
    let parsed;
    try {
      parsed = typeof text === 'string' ? JSON.parse(text) : text;
    } catch (e) {
      return { ok: false, items: [], errors: ['不是有效的 JSON'], warnings: [] };
    }
    let list = [];
    if (Array.isArray(parsed)) list = parsed;
    else if (parsed && Array.isArray(parsed.strategies)) list = parsed.strategies;
    else if (parsed && typeof parsed === 'object') list = [parsed];
    const items = [];
    const errors = [];
    const warnings = [];
    list.slice(0, 50).forEach((raw, i) => {
      const res = validateStrategy(raw, { now });
      const tag = (res.value && res.value.accountHandle) ? `@${res.value.accountHandle}` : `第 ${i + 1} 项`;
      if (res.ok) items.push(res.value);
      for (const e of res.errors) errors.push(`${tag}：${e}`);
      for (const w of res.warnings) warnings.push(`${tag}：${w}`);
    });
    if (!list.length) errors.push('文件中没有战略配置');
    return { ok: items.length > 0 && errors.length === 0, items, errors, warnings };
  }

  /* ---------- 匹配器与摘要 ---------- */

  const matcherCache = new WeakMap();

  /** 编译战略中的关键词；按战略对象缓存（对象内容变化时由 id / 版本 / 赛道数量校验失效） */
  function compileMatchers(strategy) {
    if (!strategy || !TM) return { core: [], extended: [], excluded: [] };
    const key = `${strategy.id}|${strategy.version}|${strategy.updatedAt}|${(strategy.coreTracks || []).length}|${(strategy.extendedTracks || []).length}|${(strategy.excludedDomains || []).length}`;
    const hit = matcherCache.get(strategy);
    if (hit && hit.key === key) return hit.value;
    const build = (tracks) => (tracks || []).map((t) => ({ name: t.name, compiled: TM.compileKeywords(t.keywords) }));
    const out = {
      core: build(strategy.coreTracks),
      extended: build(strategy.extendedTracks),
      excluded: build(strategy.excludedDomains),
    };
    matcherCache.set(strategy, { key, value: out });
    return out;
  }

  function stageById(id) {
    return STAGES.find((s) => s.id === id) || STAGES[0];
  }

  /** 供 AI 评估使用的战略摘要（纯文本，不含任何凭证） */
  /**
   * opts.expertise === false：写稿面板关掉「专业视角」时用，只给内容原则（排除领域、回复 / 原创原则、创作风格、语言），
   * 不含账号名称、身份与背景、运营阶段、赛道、目标受众与运营目标。
   */
  function summarizeForPrompt(strategy, opts) {
    const s = strategy || {};
    const list = (arr) => (arr || []).filter(Boolean).join('；');
    const langLabel = (id) => (LANGUAGES.find((l) => l.id === id) || { label: id }).label;
    if (opts && opts.expertise === false) {
      const rows = [`明确排除的领域：${(s.excludedDomains || []).map((t) => t.name).join('、') || '未设置'}`];
      if (s.replyPrinciples && s.replyPrinciples.length) rows.push(`回复原则：${list(s.replyPrinciples)}`);
      if (s.originalPrinciples && s.originalPrinciples.length) rows.push(`原创原则：${list(s.originalPrinciples)}`);
      if (s.writingStyle && s.writingStyle.length) rows.push(`创作风格：${list(s.writingStyle)}`);
      rows.push(`主要内容语言：${langLabel(s.primaryLanguage)}`);
      return rows.join('\n');
    }
    const stage = stageById(s.stage);
    const lines = [];
    lines.push(`账号：${s.accountName || ''}（@${s.accountHandle || ''}）`);
    if (s.background || s.bio) lines.push(`身份与背景：${s.background || s.bio}`);
    lines.push(`当前运营阶段：${stage.code}. ${stage.label}（重点：${stage.focus.join('；')}）`);
    lines.push(`核心赛道：${(s.coreTracks || []).map((t) => t.name).join('、') || '未设置'}`);
    lines.push(`延伸赛道：${(s.extendedTracks || []).map((t) => t.name).join('、') || '未设置'}`);
    lines.push(`明确排除的领域：${(s.excludedDomains || []).map((t) => t.name).join('、') || '未设置'}`);
    lines.push(`目标受众：${list(s.targetAudience) || '未设置'}`);
    if (s.goals && s.goals.length) {
      lines.push(`运营目标（按优先级）：${s.goals.map((g, i) => `${i + 1}. ${g}`).join(' ')}`);
    }
    if (s.goalNote) lines.push(`目标约束：${s.goalNote}`);
    if (s.replyPrinciples && s.replyPrinciples.length) lines.push(`回复原则：${list(s.replyPrinciples)}`);
    if (s.originalPrinciples && s.originalPrinciples.length) lines.push(`原创原则：${list(s.originalPrinciples)}`);
    if (s.writingStyle && s.writingStyle.length) lines.push(`创作风格：${list(s.writingStyle)}`);
    lines.push(`主要内容语言：${langLabel(s.primaryLanguage)}`);
    return lines.join('\n');
  }

  /* ---------- 觀筑先生预设 ---------- */

  const ARCHASSET_PRESET = Object.freeze({
    accountHandle: 'ArchAsset',
    accountName: '觀筑先生',
    bio: '',
    background: '具有建筑设计、住宅产品、空间设计经验，同时从事 AI 软件开发和物业管理 SaaS 创业的专业创作者。',
    stage: 'cold_start',
    primaryLanguage: 'zh-Hant',
    contentLanguages: ['zh-Hant', 'zh-Hans', 'en'],
    coreTracks: [
      { name: '建筑设计', keywords: ['建筑设计', '建筑师', '建筑事务所', '方案设计', '建筑立面', '容积率', '楼间距', '建筑规范', '建筑美学', '地标建筑', '结构设计', 'architectural', 'architecture firm', 'building design', 'facade'] },
      { name: '住宅产品', keywords: ['住宅', '户型', '得房率', '公摊', '精装', '毛坯', '改善型', '刚需', '楼盘', '洋房', '大平层', '板楼', '南北通透', '住宅产品', 'floor plan', 'residential', 'housing design'] },
      { name: '房地产', keywords: ['房地产', '地产', '楼市', '房价', '房市', '开发商', '房企', '去化', '限购', '房贷', '按揭', '首付', '土拍', '拿地', '保交楼', '烂尾', '二手房', '新房', 'real estate', 'housing market', 'home prices', 'mortgage', 'property market', 'homebuilder'] },
      { name: '酒店运营', keywords: ['酒店', '民宿', '入住率', '客房', '酒店管理', '酒店投资', 'RevPAR', 'hotel', 'hospitality', 'occupancy rate'] },
      { name: '公寓运营', keywords: ['公寓', '长租', '服务式公寓', '租赁住房', '保租房', '出租率', '收租', '包租', '二房东', 'rental apartment', 'multifamily', 'build-to-rent', 'serviced apartment', 'coliving', 'landlord', 'tenant'] },
      { name: '物业管理', keywords: ['物业', '物业费', '物业管理', '物管', '业委会', '业主', '设施管理', '社区服务', 'property management', 'facility management', 'property manager', 'HOA'] },
      { name: '城市更新', keywords: ['城市更新', '旧改', '旧城改造', '城中村', '老旧小区', '老旧社区', '加装电梯', '拆迁', '存量改造', '工业遗存', '微更新', 'urban renewal', 'urban regeneration', 'adaptive reuse', 'redevelopment'] },
      { name: '不动产资产运营', keywords: ['不动产', '资产运营', '存量资产', '商业地产', '写字楼', '购物中心', '商场运营', '空置率', 'REITs', '资产证券化', '持有型物业', 'commercial real estate', 'CRE', 'REIT', 'office vacancy', 'cap rate', 'NOI'] },
      { name: '资产保值增值', keywords: ['保值', '增值', '租售比', '租金回报', '租金收益', '资产配置', '抗通胀', 'rental yield', 'appreciation'] },
      { name: '选房方法', keywords: ['选房', '买房', '看房', '购房', '置业', '学区房', '楼层', '朝向', '地段', '小区', 'home buying', 'first-time buyer', 'house hunting'] },
      { name: '建筑空间品质', keywords: ['空间设计', '空间品质', '室内设计', '采光', '层高', '动线', '通风', '隔音', '建材', '收纳', 'interior design', 'natural light', 'ceiling height'] },
    ],
    extendedTracks: [
      { name: '城市经济', keywords: ['城市经济', '城市化', '城镇化', '都市圈', '城市群', '区域经济', '产业园', 'urban economics', 'urbanization'] },
      { name: '土地财政', keywords: ['土地财政', '土地出让', '卖地', '城投', '地方债', '土地收入', 'land finance', 'land sales', 'LGFV'] },
      { name: '人口与城市发展', keywords: ['人口', '出生率', '老龄化', '少子化', '人口流入', '人口流出', 'birth rate', 'aging population', 'demographics', 'population decline'] },
      { name: '东南亚不动产', keywords: ['东南亚', '泰国', '曼谷', '马来西亚', '吉隆坡', '新加坡', '越南', '胡志明', '印尼', '雅加达', '柬埔寨', '金边', '菲律宾', '海外置业', '海外房产', '第二家园', 'Bangkok', 'Kuala Lumpur', 'Singapore', 'Thailand', 'Malaysia', 'Vietnam', 'Ho Chi Minh', 'Indonesia', 'Jakarta', 'Phnom Penh', 'Philippines', 'Southeast Asia', 'MM2H', 'condo'] },
      { name: 'AI 赋能建筑及资产运营', keywords: ['AI建筑', '建筑AI', 'AI设计', '生成式设计', 'BIM', '数字孪生', 'AI物业', '智慧物业', 'AI地产', '智能运维', 'generative design', 'digital twin', 'AI for real estate', 'AI architecture'] },
      { name: '智能建筑', keywords: ['智能建筑', '智慧建筑', '楼宇自控', '智能家居', '智慧社区', '绿色建筑', '装配式', '节能', 'smart building', 'smart home', 'building automation', 'green building', 'LEED', 'modular construction', 'prefab'] },
      { name: 'PropTech', keywords: ['PropTech', '房产科技', '地产科技', '物业SaaS', '租赁管理系统', 'SaaS', 'property technology', 'real estate tech'] },
      { name: '商业模式', keywords: ['商业模式', '盈利模式', '单位经济', '轻资产', '重资产', 'business model', 'unit economics', 'asset-light'] },
      { name: '资产定价', keywords: ['资产定价', '估值', '房价收入比', '资本化率', '收益率', '利率', '降息', '加息', 'valuation', 'interest rate', 'rate cut'] },
      { name: '风水与居住环境', keywords: ['风水', '居住环境', '宜居', '坐北朝南', '居住体验', 'feng shui', 'livability'] },
    ],
    excludedDomains: [],
    targetAudience: [
      '建筑师',
      '室内设计师',
      '房地产行业人士',
      '酒店及公寓运营者',
      '物业管理从业者',
      '不动产资产持有者',
      '企业经营者',
      '对居住品质和选房感兴趣的普通读者',
      '关注 AI 与传统行业融合的人士',
    ],
    goals: [
      '建立专业影响力',
      '吸引与赛道相关的精准关注者，包括认证用户',
      '提高原创主帖的认证首页曝光',
      '积累原创代表作及专业内容资产',
      '总曝光增长',
    ],
    goalNote: '不得为了第五项目标（总曝光增长）牺牲前四项目标。',
    writingStyle: [
      '繁体中文为主要输出语言',
      '自然、有经验、有洞察力',
      '善于结构性思考',
      '善于跨界类比',
      '适当使用幽默与讽刺',
      '允许反常识观点',
      '重视真实案例与数据',
      '不虚构经历、数据、论据或客户',
      '不机械翻译或搬运他人内容',
      '不使用模板化、空洞、过度营销的表达',
    ],
    originalPrinciples: [
      '不虚构经历、数据、论据或客户',
      '不机械翻译或搬运他人内容',
      '重视真实案例与数据',
      '质量优先于数量',
    ],
    replyPrinciples: [
      '只在能提供真实信息增量时回复',
      '没有值得回复的内容时，不为完成数量而回复',
      '事实存疑时先核实，不自动认可原文主张',
      '不参与情绪对立，不追无关热点',
    ],
    evaluation: {
      weights: DEFAULT_WEIGHTS,
      thresholds: DEFAULT_THRESHOLDS,
      replyMaxAgeHours: 48,
      minConfidence: 0.5,
      outputLanguage: 'zh-Hans',
    },
  });

  const PRESETS = Object.freeze([
    { id: 'archasset', label: '觀筑先生（@ArchAsset）', handle: 'ArchAsset', data: ARCHASSET_PRESET },
  ]);

  /** 由预设生成一份新的战略（可指定导入到的账号；默认使用预设里的 Handle） */
  function strategyFromPreset(presetId, handle, now) {
    const p = PRESETS.find((x) => x.id === presetId);
    if (!p) return { ok: false, value: null, errors: [`未知预设：${presetId}`], warnings: [] };
    const ts = Number(now) || Date.now();
    const raw = JSON.parse(JSON.stringify(p.data));
    raw.accountHandle = cleanHandle(handle) || p.handle;
    const res = validateStrategy(raw, { now: ts });
    if (res.value) {
      res.value.id = makeId(ts);
      res.value.version = 1;
      res.value.createdAt = ts;
      res.value.updatedAt = ts;
    }
    return res;
  }

  function presetForHandle(handle) {
    const k = handleKey(handle);
    return PRESETS.find((p) => p.handle.toLowerCase() === k) || null;
  }

  const api = {
    SCHEMA_VERSION,
    EXPORT_FORMAT,
    LIMITS,
    STAGES,
    STAGE_IDS,
    LANGUAGES,
    DEFAULT_WEIGHTS,
    DEFAULT_THRESHOLDS,
    DEFAULT_EVALUATION,
    DEFAULT_DAILY_TARGETS,
    DEFAULT_WEEKLY_TARGETS,
    PRESETS,
    cleanHandle,
    handleKey,
    createEmptyStrategy,
    validateStrategy,
    prepareForSave,
    fingerprint,
    copyStrategy,
    exportStrategies,
    importStrategies,
    compileMatchers,
    stageById,
    summarizeForPrompt,
    strategyFromPreset,
    presetForHandle,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { strategy: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
