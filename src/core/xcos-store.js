/*
 * X Creator OS 存储适配层：
 *  - xcos:strategy:<handle>  每个账号一份战略配置
 *  - xcos:data:<handle>      每个账号一份评估缓存与决策记录
 *  - xcos:growth:<handle>    每个账号一份续写记录（草稿与已确认的续篇关联；只由后台 xcos:growth-op 写入，见 growth.js）
 *  - xcos:draft:<handle>:<id> 写稿面板自动保存的草稿（7 天；由 xcos-drafts.js 读写，本模块只负责清除）
 *  - xcos:usage              AI 网关当天调用计数（后台写入）
 *  - xcos:aiKey              API Key（只由设置页写入、后台读取；本模块的导出与清除默认不碰它）
 * 同一个 key 的写入串行排队，避免内容脚本多处并发更新互相覆盖。
 * area 需提供 Promise 风格的 get / set / remove（chrome.storage.local 或测试替身）。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const ST = isNode ? require('./strategy.js') : (root.XP && root.XP.strategy);
  const DL = isNode ? require('./decision-log.js') : (root.XP && root.XP.decisionLog);
  /** 只有设置页导出备份时用到；页面里的内容脚本不加载它 */
  const UP = () => (isNode ? require('./xcos-upstream.js') : root.XP.xcosUpstream);

  const STRATEGY_PREFIX = 'xcos:strategy:';
  const DATA_PREFIX = 'xcos:data:';
  const GROWTH_PREFIX = 'xcos:growth:';
  const DRAFT_PREFIX = 'xcos:draft:';
  /** 「选题工作台」的研究记录与改稿规则：只在本机，不进备份、账号包与云端同步 */
  const RESEARCH_PREFIX = 'xcos:opportunity:';
  const RULES_PREFIX = 'xcos:writing-rules:';
  const BRIEF_PREFIX = 'xcos:brief:'; // 每日简报，随选题研究一起清除
  const USAGE_KEY = 'xcos:usage';
  const AI_KEY = 'xcos:aiKey';
  const CONFIG_KEY = 'xcos:config';
  const BACKUP_FORMAT = 'xcos.backup.v1';

  function hk(handle) {
    return ST ? ST.handleKey(handle) : String(handle || '').replace(/^@+/, '').toLowerCase();
  }

  function createStore(area) {
    const queues = new Map();

    async function getKey(key) {
      const r = await area.get(key);
      return r ? r[key] : undefined;
    }

    function queued(key, fn) {
      const prev = queues.get(key) || Promise.resolve();
      const next = prev.catch(() => {}).then(fn);
      queues.set(key, next);
      next.finally(() => { if (queues.get(key) === next) queues.delete(key); }).catch(() => {});
      return next;
    }

    async function loadStrategy(handle) {
      const k = hk(handle);
      if (!k) return null;
      const raw = await getKey(STRATEGY_PREFIX + k);
      if (!raw) return null;
      const res = ST.validateStrategy(raw);
      return res.value && res.value.accountHandle ? res.value : null;
    }

    /** 保存战略：校验失败不写入；内容变化时版本号自动 +1 */
    function saveStrategy(next, now) {
      const k = hk(next && next.accountHandle);
      if (!k) return Promise.resolve({ ok: false, errors: ['X Handle 无效'], warnings: [] });
      return queued(STRATEGY_PREFIX + k, async () => {
        const prevRaw = await getKey(STRATEGY_PREFIX + k);
        const prev = prevRaw ? ST.validateStrategy(prevRaw).value : null;
        const res = ST.prepareForSave(next, prev, now);
        if (!res.ok) return res;
        await area.set({ [STRATEGY_PREFIX + k]: res.value });
        return res;
      });
    }

    function deleteStrategy(handle) {
      const k = hk(handle);
      return queued(STRATEGY_PREFIX + k, () => area.remove(STRATEGY_PREFIX + k));
    }

    async function listStrategies() {
      const all = (await area.get(null)) || {};
      return Object.keys(all)
        .filter((key) => key.startsWith(STRATEGY_PREFIX))
        .map((key) => ST.validateStrategy(all[key]).value)
        .filter((s) => s && s.accountHandle)
        .sort((a, b) => a.accountHandle.localeCompare(b.accountHandle));
    }

    async function loadData(handle) {
      const k = hk(handle);
      // 传入原始大小写，供 displayHandle 使用；存储键始终是小写
      return DL.normalizeData(k ? await getKey(DATA_PREFIX + k) : null, handle);
    }

    /** 串行更新账号数据：fn(data) 可直接修改 data 或返回新对象 */
    function updateData(handle, fn) {
      const k = hk(handle);
      if (!k) return Promise.reject(new Error('handle_required'));
      return queued(DATA_PREFIX + k, async () => {
        const data = DL.normalizeData(await getKey(DATA_PREFIX + k), handle);
        const out = await fn(data);
        const next = out && typeof out === 'object' ? out : data;
        await area.set({ [DATA_PREFIX + k]: next });
        return next;
      });
    }

    async function listDataHandles() {
      const all = (await area.get(null)) || {};
      return Object.keys(all).filter((key) => key.startsWith(DATA_PREFIX)).map((key) => key.slice(DATA_PREFIX.length));
    }

    /** 有数据的账号：{ key: 小写键, displayHandle: 原始大小写（未知时为小写键） } */
    async function listDataAccounts() {
      const all = (await area.get(null)) || {};
      return Object.keys(all)
        .filter((key) => key.startsWith(DATA_PREFIX))
        .map((key) => {
          const k = key.slice(DATA_PREFIX.length);
          const d = DL.normalizeData(all[key], k);
          return { key: k, displayHandle: d.displayHandle || k };
        });
    }

    /**
     * 本地备份：战略、各账号数据与续写记录、全局配置，以及上游面板的设置、对标账号与黑名单（xcos-upstream.js）。
     * 不含 API Key 与登录信息；不含自动保存的草稿（只留 7 天）和上游的统计数据（会重新同步）。
     */
    /** 「选题工作台」的开关与自有账号名单只在本机设置，不写进备份 */
    function configForBackup(cfg) {
      if (!cfg || typeof cfg !== 'object') return cfg || null;
      const out = Object.assign({}, cfg);
      delete out.opportunity;
      return out;
    }

    async function exportBackup(now) {
      const all = (await area.get(null)) || {};
      const out = {
        format: BACKUP_FORMAT,
        exportedAt: new Date(Number(now) || Date.now()).toISOString(),
        config: configForBackup(all[CONFIG_KEY]),
        strategies: [],
        data: {},
        growth: {},
        upstream: UP().exportUpstream(all),
      };
      for (const key of Object.keys(all)) {
        if (key.startsWith(STRATEGY_PREFIX)) out.strategies.push(all[key]);
        else if (key.startsWith(DATA_PREFIX)) out.data[key.slice(DATA_PREFIX.length)] = all[key];
        else if (key.startsWith(GROWTH_PREFIX)) out.growth[key.slice(GROWTH_PREFIX.length)] = all[key];
      }
      return DL.stripSecrets(out);
    }

    /**
     * 清除 X Creator OS 数据。scope: 'data'（评估、决策、续写记录、选题研究与自动保存的草稿）| 'all'（再加战略、改稿规则与用量）；
     * 'research' 只清选题研究，'rules' 只清改稿规则。
     * API Key 与全局配置只有 includeKey / includeConfig 为 true 时才清除。
     */
    async function clear(opts) {
      const o = opts || {};
      const all = (await area.get(null)) || {};
      const keys = Object.keys(all).filter((key) => {
        const research = key.startsWith(RESEARCH_PREFIX) || key.startsWith(BRIEF_PREFIX);
        if (o.scope === 'research') return research;
        if (o.scope === 'rules') return key.startsWith(RULES_PREFIX);
        if (research) return true;
        if (o.scope === 'all' && key.startsWith(RULES_PREFIX)) return true;
        if (key.startsWith(DATA_PREFIX) || key.startsWith(GROWTH_PREFIX) || key.startsWith(DRAFT_PREFIX)) return true;
        if (o.scope === 'all' && (key.startsWith(STRATEGY_PREFIX) || key === USAGE_KEY)) return true;
        if (o.includeKey && key === AI_KEY) return true;
        if (o.includeConfig && key === CONFIG_KEY) return true;
        return false;
      });
      if (keys.length) await area.remove(keys);
      return keys;
    }

    return {
      loadStrategy,
      saveStrategy,
      deleteStrategy,
      listStrategies,
      loadData,
      updateData,
      listDataHandles,
      listDataAccounts,
      exportBackup,
      clear,
    };
  }

  const api = {
    STRATEGY_PREFIX,
    DATA_PREFIX,
    GROWTH_PREFIX,
    DRAFT_PREFIX,
    RESEARCH_PREFIX,
    RULES_PREFIX,
    USAGE_KEY,
    AI_KEY,
    CONFIG_KEY,
    BACKUP_FORMAT,
    createStore,
  };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { xcosStore: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
