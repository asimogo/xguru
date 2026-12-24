/*
 * X Creator OS 扩展设置页（运行在扩展自身源，不在 x.com 页面内）。
 * 所有界面用 DOM API 构建，用户数据一律通过 textContent / value 写入，不拼接 HTML。
 * 分区：账号战略、内容评估、AI 模型、云端同步（sync-panel.js）、数据与隐私、决策记录。
 * 应用级（所有账号共用）：AI 模型、数据与隐私里的开关；账号级：战略（含内容评估设置）、评估缓存、决策记录、续写记录，
 * 可按账号一次导出为账号包、一次导入（xcos-pack.js）。
 */
(function () {
  'use strict';

  const XP = window.XP || {};
  const Safety = XP.safety;
  const ST = XP.strategy;
  const CJ = XP.contentJudge;
  const DL = XP.decisionLog;
  const XS = XP.xcosStore;
  const Pack = XP.xcosPack;
  const UP = XP.xcosUpstream;
  const TZ = XP.tz;
  const Upstream = XP.store; // 上游的存储：面板设置与账号数据
  const Plan = XP.chatgptPlan;
  const SyncPanel = XP.syncPanel;
  const FX_PERMISSION = XP.xcosFx ? XP.xcosFx.PERMISSION : ''; // 本页只用这个域名声明，请求一律在后台
  const store = XS && typeof chrome !== 'undefined' && chrome.storage ? XS.createStore(chrome.storage.local) : null;

  const state = {
    oppAccounts: [],
    zone: '', // 用户在插件面板里选的时区，没选过是 auto
    briefDraft: null, // 每日简报改了还没保存的条数与时间 { items, times }
    section: 'strategy',
    config: null,
    strategies: [],
    selected: '',
    draft: null,
    draftIsNew: false,
    messages: null,
    aiStatus: null,
    hasKey: false,
    fxGranted: false, // 是否已授权访问 api.fxtwitter.com
    modelList: null, // { origin, at, models: [{ id, created, ownedBy }] }，只在本页内存中保留
    chatgptModels: null, // { at, models: [{ id, name }] }，ChatGPT 账号可用的模型，只在本页内存中保留
    callbackUrl: '', // 手动粘贴的登录回调网址（只在本页内存中）
    logHandle: '',
    setupHint: '', // 'move'：换固定 ID 前先备份；'import'：本机还没有任何设置，可以从备份导入
    importPreview: null, // 导入预览：{ kind, exportedAt, rows, plan, settingsPlan, restoreConfig, fresh, errors, warnings, busy }
  };

  /* ---------- DOM 工具 ---------- */

  function h(tag, attrs, children) {
    const el = document.createElement(tag);
    const a = attrs || {};
    for (const k of Object.keys(a)) {
      const v = a[k];
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'checked' || k === 'disabled' || k === 'value' || k === 'selected') el[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of [].concat(children || [])) {
      if (c === null || c === undefined || c === false) continue;
      el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return el;
  }

  let statusTimer = 0;
  function setStatus(text, isErr) {
    const el = document.getElementById('status');
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('err', !!isErr);
    clearTimeout(statusTimer);
    if (text && !isErr) statusTimer = setTimeout(() => { el.textContent = ''; }, 3200);
  }

  function toggle(checked, onChange, disabled) {
    const input = h('input', { type: 'checkbox', checked: !!checked, disabled: !!disabled });
    if (typeof onChange === 'function') input.addEventListener('change', () => onChange(input.checked, input));
    return h('label', { class: 'switch' }, [input, h('span')]);
  }

  /** 表单项；控件内含多个可交互元素时用 group（div），避免 label 嵌套 */
  function field(label, control, opts) {
    const o = opts || {};
    return h(o.group ? 'div' : 'label', { class: `field${o.wide ? ' wide' : ''}` }, [label, control, o.hint ? h('span', { class: 'hint', text: o.hint }) : null]);
  }

  function download(filename, text, mime) {
    const blob = new Blob([text], { type: mime || 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function pickFile(accept, maxBytes) {
    const limit = Number(maxBytes) > 0 ? Number(maxBytes) : 2 * 1024 * 1024;
    return new Promise((resolve) => {
      const input = h('input', { type: 'file', accept: accept || 'application/json,.json' });
      input.addEventListener('change', () => {
        const f = input.files && input.files[0];
        if (!f) { resolve(null); return; }
        if (f.size > limit) { setStatus(`文件过大（上限 ${Math.round(limit / 1024 / 1024)}MB）`, true); resolve(null); return; }
        f.text().then(resolve, () => resolve(null));
      });
      input.click();
    });
  }

  function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  }

  function fmtTime(ms) {
    if (!Number(ms)) return '—';
    const d = new Date(Number(ms));
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function messagesBlock() {
    const m = state.messages;
    if (!m) return null;
    const nodes = [];
    if (m.ok) nodes.push(h('div', { class: 'notice ok', text: m.ok }));
    for (const t of m.okList || []) nodes.push(h('div', { class: 'notice ok', text: t }));
    for (const e of m.errors || []) nodes.push(h('div', { class: 'notice err-notice', text: `错误：${e}` }));
    for (const w of m.warnings || []) nodes.push(h('div', { class: 'notice', text: `提示：${w}` }));
    return h('div', {}, nodes);
  }

  function sendMessage(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          const err = chrome.runtime.lastError;
          resolve(err ? { ok: false, error: err.message } : (res || { ok: false, error: '无响应' }));
        });
      } catch (e) {
        resolve({ ok: false, error: (e && e.message) || String(e) });
      }
    });
  }

  /* ---------- 文本 ↔ 结构 ---------- */

  function tracksToText(tracks) {
    return (tracks || []).map((t) => `${t.name}：${(t.keywords || []).join('、')}`).join('\n');
  }

  function textToTracks(text) {
    const out = [];
    for (const raw of String(text || '').split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      const m = line.match(/^([^:：]+)[:：](.*)$/);
      const name = (m ? m[1] : line).trim();
      const kws = (m ? m[2] : line).split(/[、,，;；|]+/).map((x) => x.trim()).filter(Boolean);
      out.push({ name, keywords: kws.length ? kws : [name] });
    }
    return out;
  }

  const lines = (text) => String(text || '').split('\n').map((x) => x.trim()).filter(Boolean);
  const handlesFrom = (text) => String(text || '').split(/[\s,，、;；]+/).map((x) => x.trim().replace(/^@+/, '')).filter(Boolean);

  /* ---------- 数据加载 ---------- */

  async function reloadStrategies() {
    state.strategies = store ? await store.listStrategies() : [];
    if (state.selected && !state.strategies.some((s) => ST.handleKey(s.accountHandle) === state.selected)) state.selected = '';
    if (!state.selected && state.strategies.length) state.selected = ST.handleKey(state.strategies[0].accountHandle);
  }

  function selectedStrategy() {
    return state.strategies.find((s) => ST.handleKey(s.accountHandle) === state.selected) || null;
  }

  async function saveStrategy(next, okText) {
    const res = await store.saveStrategy(next);
    if (!res.ok) {
      state.messages = { errors: res.errors, warnings: res.warnings };
      setStatus('保存失败，请检查错误提示', true);
      render();
      return null;
    }
    state.messages = { ok: `${okText || '已保存'}（@${res.value.accountHandle}，版本 v${res.value.version}）`, warnings: res.warnings };
    state.selected = ST.handleKey(res.value.accountHandle);
    await reloadStrategies();
    setStatus(okText || '已保存');
    return res.value;
  }

  /* ---------- 账号战略 ---------- */

  function stageControl(current) {
    const wrap = h('div', { class: 'stages' });
    for (const s of ST.STAGES) {
      const input = h('input', { type: 'radio', name: 'stage', value: s.id, checked: s.id === current });
      wrap.appendChild(h('label', { class: 'stage' }, [
        input,
        h('div', {}, [
          h('div', { class: 'title', text: `${s.code}. ${s.label}` }),
          h('div', { class: 'desc', text: s.focus.join('；') }),
        ]),
      ]));
    }
    return wrap;
  }

  function langSelect(value) {
    const sel = h('select', {});
    for (const l of ST.LANGUAGES) sel.appendChild(h('option', { value: l.id, text: l.label, selected: l.id === value }));
    return sel;
  }

  function langChecks(values) {
    const wrap = h('div', { class: 'chips' });
    for (const l of ST.LANGUAGES) {
      wrap.appendChild(h('label', { class: 'chip' }, [h('input', { type: 'checkbox', value: l.id, checked: (values || []).includes(l.id) }), l.label]));
    }
    return wrap;
  }

  function targetInputs(targets) {
    const wrap = h('div', { class: 'grid' });
    const inputs = {};
    for (const key of Object.keys(targets || {})) {
      const t = targets[key];
      const min = h('input', { type: 'number', min: '0', max: '999', value: String(t.min) });
      const max = h('input', { type: 'number', min: '0', max: '999', value: String(t.max) });
      inputs[key] = { min, max };
      wrap.appendChild(field(`${t.label}（${t.unit}）`, h('div', { class: 'range' }, [min, h('span', { text: '–' }), max]), { group: true }));
    }
    return { wrap, read: () => {
      const out = {};
      for (const k of Object.keys(inputs)) out[k] = { min: Number(inputs[k].min.value), max: Number(inputs[k].max.value) };
      return out;
    } };
  }

  function renderStrategyEditor() {
    const d = state.draft;
    const handleInput = h('input', { type: 'text', value: d.accountHandle || '', disabled: !state.draftIsNew, placeholder: '不带 @，例如 ArchAsset' });
    const nameInput = h('input', { type: 'text', value: d.accountName || '' });
    const bio = h('textarea', { value: d.bio || '' });
    const background = h('textarea', { value: d.background || '' });
    const core = h('textarea', { class: 'code', value: tracksToText(d.coreTracks) });
    const ext = h('textarea', { class: 'code', value: tracksToText(d.extendedTracks) });
    const excl = h('textarea', { class: 'code small', value: tracksToText(d.excludedDomains), placeholder: '例如：加密货币：币圈、空投、memecoin' });
    const audience = h('textarea', { value: (d.targetAudience || []).join('\n') });
    const primary = langSelect(d.primaryLanguage);
    const contentLangs = langChecks(d.contentLanguages);
    const style = h('textarea', { value: (d.writingStyle || []).join('\n') });
    const goals = h('textarea', { value: (d.goals || []).join('\n') });
    const goalNote = h('input', { type: 'text', value: d.goalNote || '' });
    const origP = h('textarea', { value: (d.originalPrinciples || []).join('\n') });
    const replyP = h('textarea', { value: (d.replyPrinciples || []).join('\n') });
    const daily = targetInputs(d.dailyTargets);
    const weekly = targetInputs(d.weeklyTargets);
    const bench = h('textarea', { value: (d.benchmarkHandles || []).join('\n'), placeholder: '每行一个 Handle' });
    const blocked = h('textarea', { value: (d.blockedHandles || []).join('\n'), placeholder: '这些作者的推文在初筛中标为风险' });
    const trusted = h('textarea', { value: (d.trustedHandles || []).join('\n') });
    const stages = stageControl(d.stage);

    async function onSave() {
      const stageEl = stages.querySelector('input[name="stage"]:checked');
      const next = Object.assign({}, d, {
        accountHandle: state.draftIsNew ? handleInput.value : d.accountHandle,
        accountName: nameInput.value,
        bio: bio.value,
        background: background.value,
        stage: stageEl ? stageEl.value : d.stage,
        coreTracks: textToTracks(core.value),
        extendedTracks: textToTracks(ext.value),
        excludedDomains: textToTracks(excl.value),
        targetAudience: lines(audience.value),
        primaryLanguage: primary.value,
        contentLanguages: [...contentLangs.querySelectorAll('input:checked')].map((x) => x.value),
        writingStyle: lines(style.value),
        goals: lines(goals.value),
        goalNote: goalNote.value,
        originalPrinciples: lines(origP.value),
        replyPrinciples: lines(replyP.value),
        dailyTargets: daily.read(),
        weeklyTargets: weekly.read(),
        benchmarkHandles: handlesFrom(bench.value),
        blockedHandles: handlesFrom(blocked.value),
        trustedHandles: handlesFrom(trusted.value),
      });
      if (state.draftIsNew) {
        const k = ST.handleKey(next.accountHandle);
        if (k && state.strategies.some((s) => ST.handleKey(s.accountHandle) === k) && !window.confirm(`@${next.accountHandle} 已有战略配置，确定覆盖？`)) return;
      }
      const saved = await saveStrategy(next, '战略已保存');
      if (saved) {
        state.draft = null;
        state.draftIsNew = false;
      }
      render();
    }

    return h('section', { class: 'card' }, [
      h('h2', { text: state.draftIsNew ? '新建账号战略' : `编辑 @${d.accountHandle}` }),
      h('p', { class: 'hint', text: '保存后版本号 +1，旧版本的 AI 评估缓存自动失效。赛道每行一个：「赛道名：关键词、关键词」。中文关键词按连续文本匹配并兼容简繁；英文关键词按完整单词匹配。' }),
      h('div', { class: 'grid' }, [
        field('X Handle', handleInput),
        field('账号名称', nameInput),
        field('账号简介', bio, { wide: true }),
        field('个人专业背景', background, { wide: true }),
      ]),
      h('h3', { text: '当前运营阶段' }),
      h('p', { class: 'hint', text: '阶段只能由你手动切换；系统不会自动修改阶段或运营目标。' }),
      stages,
      h('h3', { text: '赛道' }),
      h('div', { class: 'grid' }, [
        field('核心赛道', core, { wide: true }),
        field('延伸赛道', ext, { wide: true }),
        field('禁止参与的领域（命中即在初筛中标为风险，AI 评估总分上限 30）', excl, { wide: true }),
      ]),
      h('h3', { text: '受众、语言与风格' }),
      h('div', { class: 'grid' }, [
        field('目标受众（每行一个）', audience, { wide: true }),
        field('主要内容语言', primary, { hint: '写稿的兜底语言：没有原推（如自由写作）时用这个语言写；原推是中文时按这里决定繁简。有原推时跟随原推的语言。' }),
        field('评估接受的内容语言（其他语言在初筛中提示「语言不匹配」）', contentLangs, { wide: true, group: true }),
        field('创作风格（每行一条）', style, { wide: true }),
      ]),
      h('h3', { text: '运营目标与原则' }),
      h('div', { class: 'grid' }, [
        field('运营目标（按优先级从高到低，每行一个）', goals, { wide: true }),
        field('目标约束', goalNote, { wide: true }),
        field('原创内容原则', origP, { wide: true }),
        field('回复原则', replyP, { wide: true }),
      ]),
      h('h3', { text: '参考目标（不是硬性任务，质量优先于数量）' }),
      h('div', { class: 'lbl', text: '每日' }),
      daily.wrap,
      h('div', { class: 'lbl', text: '每周' }),
      weekly.wrap,
      h('h3', { text: '账号名单' }),
      h('div', { class: 'grid' }, [
        field('标杆账号', bench),
        field('黑名单', blocked),
        field('白名单', trusted),
      ]),
      h('div', { class: 'btns' }, [
        h('button', { type: 'button', class: 'btn pri', text: '保存战略', onclick: onSave }),
        h('button', { type: 'button', class: 'btn', text: '取消', onclick: () => { state.draft = null; state.messages = null; render(); } }),
      ]),
    ]);
  }

  async function createFromPreset() {
    const preset = ST.PRESETS[0];
    const target = window.prompt(`导入「${preset.label}」预设到哪个账号？（输入 X Handle，不带 @）`, preset.handle);
    if (target === null) return;
    const res = ST.strategyFromPreset(preset.id, target);
    if (!res.ok) {
      state.messages = { errors: res.errors, warnings: res.warnings };
      render();
      return;
    }
    const k = ST.handleKey(res.value.accountHandle);
    if (state.strategies.some((s) => ST.handleKey(s.accountHandle) === k) && !window.confirm(`@${res.value.accountHandle} 已有战略配置，确定用预设覆盖？`)) return;
    await saveStrategy(res.value, '已导入预设');
    render();
  }

  /* ---------- 账号包与导入（xcos-pack.js） ---------- */

  async function readRaw(keys) {
    return (await chrome.storage.local.get(keys)) || {};
  }

  /** 导出一个账号的全部账号级数据：战略（含内容评估设置）、评估缓存、决策记录与续写记录 */
  async function exportAccountPack(key, display) {
    try {
      const k = ST.handleKey(key);
      const raw = await readRaw([XS.DATA_PREFIX + k, XS.GROWTH_PREFIX + k]);
      const strategy = await store.loadStrategy(k);
      const pack = Pack.buildAccountPack({ handle: display || k, strategy, data: raw[XS.DATA_PREFIX + k], growth: raw[XS.GROWTH_PREFIX + k] });
      download(Pack.fileName(pack.account, stamp()), JSON.stringify(pack, null, 2));
      setStatus(`已导出 @${pack.account} 的账号包（不含 AI 设置与 API Key）`);
    } catch (e) {
      setStatus(`导出失败：${(e && e.message) || e}`, true);
    }
  }

  async function onBackup() {
    const backup = await store.exportBackup();
    download(`xcos-backup-${stamp()}.json`, JSON.stringify(backup, null, 2));
    setStatus('已导出全量备份（不含 API Key 与登录信息）');
  }

  /**
   * manifest 加了固定 key 之后，扩展 ID 会变化一次，新 ID 下没有原来的数据（旧数据留在旧 ID 下）。
   * 文件已覆盖、还没重新加载时，这个页面已是新文件，但仍以旧 ID 运行、读得到旧数据：正好在这时提醒先备份。
   * 判断方法：正在运行的 manifest 没有 key，而磁盘上的已经有了。
   */
  async function detectSetupHint() {
    try {
      if (!chrome.runtime.getManifest().key) {
        const disk = await (await fetch(chrome.runtime.getURL('manifest.json'))).json();
        return disk && disk.key ? 'move' : '';
      }
      const raw = await readRaw([XS.CONFIG_KEY, UP.SETTINGS_KEY]);
      return !raw[XS.CONFIG_KEY] && UP.isPristine(raw[UP.SETTINGS_KEY]) && !state.strategies.length ? 'import' : '';
    } catch (e) {
      return '';
    }
  }

  function setupHintBlock() {
    if (state.setupHint === 'move') {
      return h('section', { class: 'card', 'data-setup-hint': 'move' }, [
        h('h2', { text: '先导出备份，再重新加载扩展' }),
        h('p', { class: 'hint', text: '这个版本固定了扩展 ID，以后换文件夹加载也能保留设置。代价是 ID 要变化一次：重新加载后，新 ID 下的设置是空的，要用备份恢复。' }),
        h('div', { class: 'desc', text: '1. 点下面的按钮，导出全量备份。未发布的草稿、API Key 与 ChatGPT 登录不在备份里，需要的草稿请先发布或复制。' }),
        h('div', { class: 'desc', text: '2. 到 chrome://extensions，点这个扩展的「重新加载」。列表里会多出一个新的，旧的变为停用；先不要移除旧的。' }),
        h('div', { class: 'desc', text: '3. 打开新扩展的设置页，导入刚才的备份，重新填写 API Key。确认都对了，再移除旧的那个。' }),
        h('div', { class: 'btns' }, [h('button', { type: 'button', class: 'btn pri', text: '导出全量备份', onclick: onBackup })]),
      ]);
    }
    // 导入结果只显示在这两页
    if (state.setupHint === 'import' && !state.importPreview && !state.strategies.length && ['strategy', 'privacy'].includes(state.section)) {
      return h('section', { class: 'card', 'data-setup-hint': 'import' }, [
        h('h2', { text: '有以前的备份吗？' }),
        h('p', { class: 'hint', text: '本机还没有任何设置。如果刚更新、重装或换了电脑，可以连接云端同步，或从全量备份一次恢复；第一次使用可以忽略。' }),
        h('div', { class: 'btns' }, [
          h('button', { type: 'button', class: 'btn pri', text: '从备份导入', onclick: startImport }),
          h('button', { type: 'button', class: 'btn', text: '连接云端同步', onclick: () => go('sync') }),
        ]),
      ]);
    }
    return null;
  }

  /** 选文件 → 校验 → 显示预览；确认前不写入任何数据 */
  async function startImport() {
    const text = await pickFile('application/json,.json', Pack.MAX_FILE_BYTES);
    if (text === null) return;
    const parsed = Pack.parseImport(text);
    if (!parsed.ok) {
      state.importPreview = null;
      state.messages = { errors: parsed.errors, warnings: parsed.warnings };
      setStatus('没有可以导入的内容', true);
      render();
      return;
    }
    const keys = parsed.accounts.map((a) => a.key);
    const raw = await readRaw(keys.flatMap((k) => [XS.DATA_PREFIX + k, XS.GROWTH_PREFIX + k, UP.ACCT_PREFIX + k]).concat(UP.SETTINGS_KEY));
    const rows = parsed.accounts.map((entry) => {
      const local = state.strategies.find((x) => ST.handleKey(x.accountHandle) === entry.key) || null;
      const data = DL.normalizeData(raw[XS.DATA_PREFIX + entry.key], entry.key);
      const g = raw[XS.GROWTH_PREFIX + entry.key];
      const acct = raw[UP.ACCT_PREFIX + entry.key];
      return {
        entry,
        include: true,
        relation: Pack.strategyRelation(local, entry.strategy),
        overwrite: false,
        localVersion: local ? local.version : null,
        local: {
          decisions: data.decisions.length,
          evaluations: Object.keys(data.evaluations).length,
          links: g && g.links && typeof g.links === 'object' ? Object.keys(g.links).length : 0,
          creators: acct && acct.benchmarks && Array.isArray(acct.benchmarks.list) ? acct.benchmarks.list.length : 0,
        },
      };
    });
    /* 本机设置都还是默认值（刚安装）：恢复设置不会盖掉什么，默认勾选；否则由用户自己决定 */
    const fresh = UP.isPristine(raw[UP.SETTINGS_KEY]) && JSON.stringify(Safety.normalizeConfig(state.config)) === JSON.stringify(Safety.normalizeConfig(null));
    state.importPreview = {
      kind: parsed.kind,
      exportedAt: parsed.exportedAt,
      rows,
      plan: parsed.config ? Pack.configPlan(state.config, parsed.config) : null,
      settingsPlan: parsed.settings ? UP.settingsPlan(raw[UP.SETTINGS_KEY], parsed.settings) : null,
      restoreConfig: fresh && Boolean(parsed.config || parsed.settings),
      fresh,
      errors: parsed.errors,
      warnings: parsed.warnings,
      busy: false,
    };
    state.messages = null;
    render();
    window.scrollTo(0, 0);
  }

  const hasData = (d) => Boolean(d && (Object.keys(d.evaluations).length || d.decisions.length || Object.keys(d.handled).length));

  /** 按预览中的选择写入：战略、评估与决策（合并）、续写记录（经后台合并）、应用设置（可选） */
  async function applyImport() {
    const pv = state.importPreview;
    if (!pv || pv.busy) return;
    const rows = pv.rows.filter((r) => r.include);
    const withConfig = Boolean((pv.plan || pv.settingsPlan) && pv.restoreConfig);
    if (!rows.length && !withConfig) {
      setStatus('没有选择要导入的内容', true);
      return;
    }
    if (withConfig && pv.plan && pv.plan.turnsOn.length && !window.confirm(`恢复应用设置会打开以下上游高风险功能：\n\n${pv.plan.turnsOn.join('\n')}\n\n确定恢复？`)) return;
    pv.busy = true;
    render();
    const okList = [];
    const errors = [];
    for (const r of rows) {
      const e = r.entry;
      const parts = [];
      try {
        if (e.strategy) {
          if (r.relation === 'none' || (r.relation === 'differs' && r.overwrite)) {
            const res = await store.saveStrategy(e.strategy);
            if (res.ok) parts.push(`${r.relation === 'none' ? '战略已导入' : '战略已覆盖'}（v${res.value.version}）`);
            else errors.push(`@${e.display} 的战略：${res.errors.join('；')}`);
          } else {
            parts.push(r.relation === 'same' ? '战略与本机相同' : '保留本机战略');
          }
        }
        if (hasData(e.data)) {
          let c = null;
          await store.updateData(e.display, (local) => {
            const m = Pack.mergeData(local, e.data, e.display);
            c = m.counts;
            return m.data;
          });
          parts.push(`决策 +${c.decisions} 条、评估 +${c.evaluations} 条${c.evaluationsUpdated ? `（更新 ${c.evaluationsUpdated} 条）` : ''}`);
        }
        if (e.growth && (Object.keys(e.growth.links).length || Object.keys(e.growth.drafts).length)) {
          const res = await sendMessage({ type: 'xcos:growth-op', handle: e.key, op: { type: 'merge', state: e.growth } });
          if (res && res.ok) {
            const c = res.counts || { links: 0, drafts: 0, conflicts: 0, skipped: 0 };
            parts.push(`续写关联 +${c.links} 条、草稿 +${c.drafts} 份${c.conflicts ? `（${c.conflicts} 条与本机的关联冲突，保留本机）` : ''}${c.skipped ? `（${c.skipped} 条会形成循环，已跳过）` : ''}`);
          } else {
            errors.push(`@${e.display} 的续写记录：${(res && (res.error || res.code)) || '导入失败'}`);
          }
        }
        if (e.upstream) {
          let c = null;
          await Upstream.update(e.display, (acct) => { c = UP.mergeAccount(acct, e.upstream, Date.now()); });
          parts.push(`对标账号 +${c.creators} 位、风格卡 +${c.cards} 张、黑名单 +${c.blacklist} 人`);
        }
        okList.push(`@${e.display}：${parts.join('；') || '没有需要写入的内容'}`);
      } catch (err) {
        errors.push(`@${e.display}：${(err && err.message) || err}`);
      }
    }
    if (withConfig) {
      try {
        if (pv.settingsPlan && Object.keys(pv.settingsPlan.patch).length) await Upstream.saveSettings(pv.settingsPlan.patch);
        if (pv.plan) state.config = await Safety.save(pv.plan.next);
        okList.push('应用设置已恢复。API Key 与 ChatGPT 登录不在备份里：请在「AI 模型」重新填写 Key 并点「保存并授权」，或重新登录 ChatGPT。');
      } catch (err) {
        errors.push(`应用设置：${(err && err.message) || err}`);
      }
    }
    await reloadStrategies();
    state.importPreview = null;
    state.setupHint = await detectSetupHint();
    state.messages = { ok: '导入完成（合并：本机原有的记录没有删除）', okList, errors, warnings: pv.warnings };
    setStatus(errors.length ? '导入完成，部分内容失败' : '导入完成', errors.length > 0);
    render();
  }

  function importPreviewBlock() {
    const pv = state.importPreview;
    if (!pv) return null;
    const KIND = { account: '账号包', backup: '全量备份', data: '决策记录导出（旧版）', strategy: '战略导出' };
    const rows = pv.rows.map((r) => {
      const e = r.entry;
      const c = Pack.entryCounts(e);
      const lines = [];
      if (e.strategy) lines.push(`战略 v${c.strategyVersion}（本机：${r.localVersion ? `v${r.localVersion}` : '没有'}${r.relation === 'same' ? '，内容相同' : ''}）`);
      if (hasData(e.data)) lines.push(`决策 ${c.decisions} 条、评估缓存 ${c.evaluations} 条（本机：决策 ${r.local.decisions} 条、评估 ${r.local.evaluations} 条）`);
      if (e.growth) lines.push(`续写关联 ${c.links} 条、草稿 ${c.drafts} 份（本机关联 ${r.local.links} 条）`);
      if (e.upstream) lines.push(`对标账号 ${c.creators} 位（本机：${r.local.creators} 位）、评论区黑名单 ${c.blacklist} 人`);
      const pick = h('input', { type: 'checkbox', checked: r.include, disabled: pv.busy, 'aria-label': `导入 @${e.display}` });
      pick.addEventListener('change', () => { r.include = pick.checked; render(); });
      let over = null;
      if (r.relation === 'differs') {
        const box = h('input', { type: 'checkbox', checked: r.overwrite, disabled: pv.busy || !r.include });
        box.addEventListener('change', () => { r.overwrite = box.checked; });
        over = h('label', { class: 'inline' }, [box, ` 用文件中的战略覆盖本机的 v${r.localVersion}（不勾选则保留本机战略，只合并记录）`]);
      }
      return h('div', { class: 'row' }, [
        pick,
        h('div', { class: 'info' }, [
          h('div', { class: 'title', text: `@${e.display}` }),
          ...lines.map((t) => h('div', { class: 'desc', text: t })),
          over,
        ]),
      ]);
    });
    let configBlock = null;
    if (pv.plan || pv.settingsPlan) {
      const changes = (pv.plan ? pv.plan.changes : []).concat(pv.settingsPlan ? pv.settingsPlan.changes : []);
      const turnsOn = pv.plan ? pv.plan.turnsOn : [];
      const box = h('input', { type: 'checkbox', checked: pv.restoreConfig, disabled: pv.busy });
      box.addEventListener('change', () => { pv.restoreConfig = box.checked; });
      configBlock = h('div', { class: 'row' }, [
        box,
        h('div', { class: 'info' }, [
          h('div', { class: 'title', text: '同时恢复应用设置（所有账号共用）' }),
          h('div', { class: 'desc', text: `包括 AI 模型、各项开关与面板设置（小精灵设定、时区、语言等）；不含 API Key、ChatGPT 登录与「记住登录」。${pv.fresh ? '本机还是默认设置，已替你勾选。' : ''}` }),
          ...(changes.length ? changes.map((t) => h('div', { class: 'desc', text: `· ${t}` })) : [h('div', { class: 'desc', text: '与本机设置相同。' })]),
          turnsOn.length ? h('div', { class: 'notice err-notice', text: `会打开上游高风险功能：${turnsOn.join('、')}` }) : null,
        ]),
      ]);
    }
    return h('section', { class: 'card' }, [
      h('h2', { text: `导入预览 · ${KIND[pv.kind] || '文件'}` }),
      h('p', { class: 'hint', text: `${Date.parse(pv.exportedAt) ? `导出时间 ${fmtTime(Date.parse(pv.exportedAt))}。` : ''}导入是合并：决策按记录编号去重，评估缓存保留较新的，续写关联与本机冲突时保留本机，对标账号与黑名单只补本机没有的；本机原有的记录不会被删除。确认前不会写入任何数据。` }),
      ...(pv.errors || []).map((t) => h('div', { class: 'notice err-notice', text: `错误：${t}` })),
      ...(pv.warnings || []).map((t) => h('div', { class: 'notice', text: `提示：${t}` })),
      h('div', {}, rows),
      configBlock,
      h('div', { class: 'btns' }, [
        h('button', { type: 'button', class: 'btn pri', text: pv.busy ? '正在导入…' : '导入所选', disabled: pv.busy, onclick: applyImport }),
        h('button', { type: 'button', class: 'btn', text: '取消', disabled: pv.busy, onclick: () => { state.importPreview = null; render(); } }),
      ]),
    ]);
  }

  async function copyTo(s) {
    const target = window.prompt(`把 @${s.accountHandle} 的战略复制到哪个账号？（输入 X Handle）`, '');
    if (!target) return;
    const res = ST.copyStrategy(s, target);
    if (!res.ok) {
      state.messages = { errors: res.errors, warnings: res.warnings };
      render();
      return;
    }
    const k = ST.handleKey(res.value.accountHandle);
    if (state.strategies.some((x) => ST.handleKey(x.accountHandle) === k) && !window.confirm(`@${res.value.accountHandle} 已有战略配置，确定覆盖？`)) return;
    await saveStrategy(res.value, '已复制');
    render();
  }

  async function removeStrategy(s) {
    if (!window.confirm(`删除 @${s.accountHandle} 的战略配置？此操作不可撤销（建议先导出）。`)) return;
    await store.deleteStrategy(s.accountHandle);
    if (window.confirm(`是否同时删除 @${s.accountHandle} 的评估缓存与决策记录？选择「取消」则保留。`)) {
      await chrome.storage.local.remove(XS.DATA_PREFIX + ST.handleKey(s.accountHandle));
    }
    await reloadStrategies();
    state.messages = { ok: `已删除 @${s.accountHandle} 的战略` };
    render();
  }

  function renderStrategy() {
    if (state.draft) return [messagesBlock(), renderStrategyEditor()];
    const rows = state.strategies.map((s) => {
      const stage = ST.stageById(s.stage);
      return h('div', { class: 'row' }, [
        h('div', { class: 'info' }, [
          h('div', { class: 'title', text: `@${s.accountHandle}${s.accountName ? ` · ${s.accountName}` : ''}` }),
          h('div', { class: 'desc', text: `阶段 ${stage.code}. ${stage.label} · 版本 v${s.version} · 更新于 ${fmtTime(s.updatedAt)} · 核心赛道 ${s.coreTracks.length} 个 · 延伸赛道 ${s.extendedTracks.length} 个 · 排除领域 ${s.excludedDomains.length} 个` }),
        ]),
        h('div', { class: 'btns tight' }, [
          h('button', { type: 'button', class: 'btn', text: '编辑', onclick: () => { state.draft = JSON.parse(JSON.stringify(s)); state.draftIsNew = false; state.messages = null; render(); } }),
          h('button', { type: 'button', class: 'btn', text: '复制到…', onclick: () => copyTo(s) }),
          h('button', { type: 'button', class: 'btn', text: '导出账号包', title: '战略（含内容评估设置）、评估缓存、决策记录与续写记录，一个文件', onclick: () => exportAccountPack(s.accountHandle, s.accountHandle) }),
          h('button', { type: 'button', class: 'btn danger', text: '删除', onclick: () => removeStrategy(s) }),
        ]),
      ]);
    });
    const noExcluded = state.strategies.filter((s) => !s.excludedDomains.length).map((s) => `@${s.accountHandle}`);
    return [
      messagesBlock(),
      h('section', { class: 'card' }, [
        h('h2', { text: '账号战略' }),
        h('p', { class: 'hint', text: '每个 X 账号一份独立战略，按当前登录的账号自动切换。不同账号的战略、评估缓存与决策记录互不混用。「导出账号包」把一个账号的战略（含内容评估设置）、评估缓存、决策记录与续写记录存成一个文件；「导入」接受账号包、全量备份与战略文件，先预览再合并。AI 模型与「数据与隐私」里的开关是所有账号共用的，不在账号包里。' }),
        state.strategies.length ? h('div', {}, rows) : h('div', { class: 'notice', text: '还没有任何账号战略。没有战略时，X 页面上的徽章只显示「战略 未配置」。' }),
        noExcluded.length ? h('div', { class: 'notice', text: `${noExcluded.join('、')} 尚未设置「禁止参与的领域」：初筛不会因领域直接降级。任务书未给出该清单，请按需补充。` }) : null,
        h('div', { class: 'btns' }, [
          h('button', { type: 'button', class: 'btn pri', text: '从觀筑先生预设创建', onclick: createFromPreset }),
          h('button', { type: 'button', class: 'btn', text: '新建空白战略', onclick: () => { state.draft = ST.createEmptyStrategy(''); state.draftIsNew = true; state.messages = null; render(); } }),
          h('button', { type: 'button', class: 'btn', text: '导入（账号包 / 备份 / 战略）', onclick: startImport }),
          h('button', { type: 'button', class: 'btn', text: '导出全部战略', title: '只含战略，便于在账号之间复用；要带上记录请用「导出账号包」或「数据与隐私」里的全量备份', disabled: !state.strategies.length, onclick: () => download(`xcos-strategies-${stamp()}.json`, ST.exportStrategies(state.strategies)) }),
        ]),
      ]),
    ];
  }

  /* ---------- 内容评估 ---------- */

  function accountSelect(value, onChange, list) {
    const sel = h('select', { onchange: () => onChange(sel.value) });
    for (const s of list || state.strategies) {
      const k = ST.handleKey(s.accountHandle || s);
      sel.appendChild(h('option', { value: k, text: `@${s.accountHandle || s}`, selected: k === value }));
    }
    return sel;
  }

  function renderEvaluation() {
    const s = selectedStrategy();
    if (!s) return h('section', { class: 'card' }, [h('h2', { text: '内容评估' }), h('div', { class: 'notice', text: '请先在「账号战略」中创建战略。' })]);
    const ev = s.evaluation;
    const wInputs = {};
    const normCells = {};
    const normRow = () => {
      const w = {};
      for (const k of Object.keys(wInputs)) w[k] = Number(wInputs[k].value);
      const n = CJ.normalizeWeights(w);
      for (const k of Object.keys(normCells)) normCells[k].textContent = `${(n[k] * 100).toFixed(1)}%`;
    };
    const weightRows = CJ.DIMENSIONS.map((d) => {
      wInputs[d.key] = h('input', { type: 'number', min: '0', max: '100', step: '1', value: String(ev.weights[d.key]), oninput: normRow });
      normCells[d.key] = h('span', { class: 'pill' });
      return field(d.label, h('div', { class: 'range' }, [wInputs[d.key], normCells[d.key]]), { group: true });
    });
    const th = {
      high: h('input', { type: 'number', min: '3', max: '100', value: String(ev.thresholds.high) }),
      medium: h('input', { type: 'number', min: '2', max: '99', value: String(ev.thresholds.medium) }),
      observe: h('input', { type: 'number', min: '1', max: '98', value: String(ev.thresholds.observe) }),
    };
    const maxAge = h('input', { type: 'number', min: '1', max: '720', value: String(ev.replyMaxAgeHours) });
    const minConf = h('input', { type: 'number', min: '0', max: '1', step: '0.05', value: String(ev.minConfidence) });
    const outLang = langSelect(ev.outputLanguage);
    setTimeout(normRow, 0);

    async function onSave() {
      const weights = {};
      for (const k of Object.keys(wInputs)) weights[k] = Number(wInputs[k].value);
      const next = Object.assign({}, s, {
        evaluation: {
          weights,
          thresholds: { high: Number(th.high.value), medium: Number(th.medium.value), observe: Number(th.observe.value) },
          replyMaxAgeHours: Number(maxAge.value),
          minConfidence: Number(minConf.value),
          outputLanguage: outLang.value,
        },
      });
      await saveStrategy(next, '评估设置已保存');
      render();
    }

    return [
      messagesBlock(),
      h('section', { class: 'card' }, [
        h('h2', { text: '内容评估' }),
        h('div', { class: 'grid' }, [field('账号', accountSelect(state.selected, (v) => { state.selected = v; state.messages = null; render(); }))]),
        h('h3', { text: '战略价值评分权重' }),
        h('p', { class: 'hint', text: '权重按比例自动归一化。AI 只给出各维度分与理由，总分由本地按这里的权重计算。传播潜力只是其中一个维度，流量分不会替代战略价值。' }),
        h('div', { class: 'grid' }, weightRows),
        h('h3', { text: '分档阈值' }),
        h('div', { class: 'grid' }, [
          field('高战略价值（≥）', th.high, { hint: '优先考虑参与' }),
          field('中等战略价值（≥）', th.medium, { hint: '选择性参与' }),
          field('观察研究（≥）', th.observe, { hint: '低于此分建议跳过' }),
        ]),
        h('h3', { text: '本地约束' }),
        h('table', { class: 'kv' }, [
          h('tr', {}, [h('td', { text: '赛道相关性闸门' }), h('td', { text: '相关性 < 35 时总分上限 39；< 55 时上限 59（固定规则）' })]),
          h('tr', {}, [h('td', { text: '风险降级' }), h('td', { text: '广告、互关互推、垃圾引流、排除领域、黑名单 → 总分上限 30，建议跳过' })]),
          h('tr', {}, [h('td', { text: '事实存疑' }), h('td', { text: '需要对外发声的建议改为「先核实」' })]),
          h('tr', {}, [h('td', { text: '分档一致性' }), h('td', { text: '比分档更激进的 AI 建议会被降级，并在详情中写明' })]),
        ]),
        h('div', { class: 'grid' }, [
          field('回复时效（小时）', maxAge, { hint: '超过后初筛提示「回复时机减弱」，「优先回复」降为「回复」' }),
          field('最低置信度（0–1）', minConf, { hint: '低于此值标记为「需要人工判断」' }),
          field('分析结果语言', outLang),
        ]),
        h('div', { class: 'btns' }, [h('button', { type: 'button', class: 'btn pri', text: '保存评估设置', onclick: onSave })]),
      ]),
    ];
  }

  /* ---------- AI 模型 ---------- */

  /** Key 是否已保存由后台回报；设置页只写入 Key，不读取 Key 的值 */
  async function refreshAiStatus() {
    state.aiStatus = await sendMessage({ type: 'xcos:ai-status' });
    state.hasKey = !!(state.aiStatus && state.aiStatus.hasKey);
  }

  function originPatternOf(baseUrl) {
    try {
      const u = new URL(baseUrl);
      return `${u.protocol}//${u.host}/*`;
    } catch (e) {
      return '';
    }
  }

  /** 「登录有效期」一栏：区分内存中的登录、本机记住的登录与未登录 */
  function loginLifetimeText(cg) {
    if (cg.signedIn && cg.restorable) return '已记住登录：下次调用时用本机保存的续期令牌自动换取访问令牌';
    if (cg.signedIn) {
      return `访问令牌 ${fmtTime(cg.expiresAt)} 到期，到期前自动续期；${cg.remember ? '已记住登录，浏览器重启或扩展重载后自动续期' : '关闭浏览器、重新加载或更新扩展后需要重新登录'}`;
    }
    return cg.remember ? '已打开「记住登录」：登录后浏览器重启或扩展重载不必重新登录' : '关闭浏览器、重新加载或更新扩展后需要重新登录';
  }

  /** ChatGPT 账号（Sign in with ChatGPT）：登录状态、登录 / 退出、模型与请求设置 */
  function renderChatgptSection(ai, cg, onTest) {
    if (!Plan) return [h('p', { class: 'notice err-notice', text: 'ChatGPT 登录模块未加载' })];

    function onSignin() {
      // permissions.request 必须在用户点击的同步阶段调用
      const grant = chrome.permissions && chrome.permissions.request
        ? chrome.permissions.request({ origins: Plan.PERMISSION_ORIGINS.slice() })
        : Promise.resolve(true);
      Promise.resolve(grant).then(async (granted) => {
        if (!granted) {
          setStatus('未获得授权：登录需要访问 auth.openai.com、api.openai.com 与本机回调地址 127.0.0.1', true);
          return;
        }
        const res = await sendMessage({ type: 'xcos:chatgpt-signin' });
        await refreshAiStatus();
        if (!res.ok) setStatus(`无法开始登录：${res.error || res.code}`, true);
        else setStatus('已在新标签页打开 ChatGPT 登录页；登录并同意后会自动完成（请保持本设置页打开）');
        render();
      }, (e) => setStatus(`授权失败：${(e && e.message) || e}`, true));
    }

    async function onFinish() {
      const url = pasteInput.value.trim();
      if (!url) {
        setStatus('请粘贴登录标签页地址栏中的完整网址', true);
        return;
      }
      const res = await sendMessage({ type: 'xcos:chatgpt-finish', url });
      state.callbackUrl = '';
      await refreshAiStatus();
      if (res.ok) setStatus(res.planUsage ? '登录成功' : '已登录，但没有授权使用 ChatGPT 订阅额度', !res.planUsage);
      else setStatus(`登录未完成：${res.error || res.code}`, true);
      render();
    }

    async function onCancel() {
      await sendMessage({ type: 'xcos:chatgpt-cancel' });
      state.callbackUrl = '';
      await refreshAiStatus();
      setStatus('已取消登录');
      render();
    }

    async function onSignout(forget) {
      const ask = cg.signedIn
        ? '退出并忘记这个 ChatGPT 账号？下次登录可以选择其他账号（需重新同意授权）。\n\n这会丢掉本应用在 OpenAI 的注册：下次登录会生成新的注册，ChatGPT 设置的「已连接应用」里会多出一条记录（旧的一条可在那里断开）。只想重新登录同一账号时，请用「退出登录」。'
        : '忘记本机保存的应用注册？\n\n在 ChatGPT 设置里断开了 X Creator OS，或登录时提示应用无效时使用。下次登录会重新注册，ChatGPT 设置的「已连接应用」里会出现一条新记录。';
      if (forget && !window.confirm(ask)) return;
      const res = await sendMessage({ type: 'xcos:chatgpt-signout', forget: !!forget });
      state.chatgptModels = null;
      await refreshAiStatus();
      if (!res.ok) setStatus(`退出失败：${res.error || res.code}`, true);
      else if (res.hadSession && !res.revoked) setStatus(`已在本机退出，但未能确认 OpenAI 已吊销登录（${res.revokeError || '未知原因'}）；可在 ChatGPT 设置中管理已授权的应用`, true);
      else if (forget) setStatus(res.hadSession ? '已退出并忘记该账号' : '已忘记应用注册：下次登录会重新注册');
      else setStatus(`已退出登录${res.revoked ? '，OpenAI 已确认吊销这次登录' : ''}。ChatGPT 设置「已连接应用」里的 X Creator OS 不会因此消失，不再使用时请在那里断开`);
      render();
    }

    async function onRemember(ev) {
      const box = ev.currentTarget;
      const on = !!box.checked;
      if (on && !window.confirm('打开「记住登录」？\n\n打开后，ChatGPT 的续期令牌会保存在本机硬盘（chrome.storage.local，与 API Key 同一存储区；扩展在 x.com 上的内容脚本也能读到，网页自身的脚本读不到），浏览器重启或扩展重载后自动续期，不必重新登录。\n\n不进入备份与导出；关闭开关、退出登录或换用其他账号时立即删除。OpenAI 建议不要把令牌放在浏览器存储中，这个选项偏离了该建议。')) {
        box.checked = false;
        return;
      }
      box.disabled = true;
      try {
        state.config = await Safety.save({ ai: { chatgptRemember: on } });
        const res = await sendMessage({ type: 'xcos:chatgpt-remember' });
        await refreshAiStatus();
        if (!res.ok) setStatus(`已保存开关，但同步登录状态失败：${res.error || res.code}`, true);
        else if (!on) setStatus('已关闭「记住登录」，并已删除本机保存的续期令牌；本次浏览器会话内仍保持登录');
        else setStatus(res.saved ? '已打开「记住登录」：浏览器重启或扩展重载后不必重新登录' : '已打开「记住登录」：下次登录后生效');
      } catch (e) {
        setStatus(`保存失败：${(e && e.message) || e}`, true);
      }
      render();
    }

    async function onAckWelcome() {
      await sendMessage({ type: 'xcos:chatgpt-ack-welcome' });
      await refreshAiStatus();
      render();
    }

    const cModel = h('input', { type: 'text', value: ai.chatgptModel || '', placeholder: '登录后点「获取可用模型」选择', list: 'xcos-chatgpt-models' });
    const cModelOptions = h('datalist', { id: 'xcos-chatgpt-models' });
    const cModelPick = h('select', { onchange: () => { if (cModelPick.value) cModel.value = cModelPick.value; } });
    const cModelHint = h('span', { class: 'hint' });
    const cEffort = h('select', {}, Safety.REASONING_EFFORTS.map((v) => h('option', { value: v, text: v ? v : '模型默认（不发送该参数）', selected: ai.reasoningEffort === v })));
    const cJson = h('input', { type: 'checkbox', checked: ai.jsonMode });
    const cTimeout = h('input', { type: 'number', min: '5', max: '120', value: String(Math.round(ai.timeoutMs / 1000)) });
    const cRetries = h('input', { type: 'number', min: '0', max: '2', value: String(ai.maxRetries) });
    const cConc = h('input', { type: 'number', min: '1', max: '4', value: String(ai.maxConcurrent) });
    const cBudget = h('input', { type: 'number', min: '1', max: '2000', value: String(ai.dailyBudget) });
    const pasteInput = h('input', { type: 'url', value: state.callbackUrl, placeholder: 'http://127.0.0.1:端口/auth/callback?code=…', oninput: () => { state.callbackUrl = pasteInput.value; } });

    function fillModels() {
      const ml = state.chatgptModels;
      cModelPick.textContent = '';
      cModelOptions.textContent = '';
      if (!ml || !ml.models.length) {
        cModelPick.appendChild(h('option', { value: '', text: ml ? '（账号没有可用模型）' : '（尚未获取）' }));
        cModelPick.disabled = true;
        cModelHint.textContent = '向 api.openai.com 查询这个 ChatGPT 账号可用的模型（GET /v1/models）；只发送登录令牌，不发送推文数据，不计入每日预算。换账号后请重新获取。';
        return;
      }
      cModelPick.disabled = false;
      cModelPick.appendChild(h('option', { value: '', text: `— 从列表选择（${ml.models.length} 个）—` }));
      for (const m of ml.models) {
        cModelPick.appendChild(h('option', { value: m.id, text: m.name && m.name !== m.id ? `${m.name}（${m.id}）` : m.id, selected: m.id === cModel.value }));
        cModelOptions.appendChild(h('option', { value: m.id }));
      }
      cModelHint.textContent = `已于 ${fmtTime(ml.at)} 获取 ${ml.models.length} 个模型（按 OpenAI 返回的顺序）。选择后需点「保存 ChatGPT 设置」才生效。`;
    }

    async function onFetchModels(ev) {
      const btn = ev && ev.currentTarget;
      if (btn) btn.disabled = true;
      setStatus('正在获取可用模型…');
      const res = await sendMessage({ type: 'xcos:ai-models' });
      if (btn) btn.disabled = false;
      if (!res.ok) {
        setStatus(`获取模型失败：${res.error || res.code}`, true);
        return;
      }
      state.chatgptModels = { at: Date.now(), models: Array.isArray(res.models) ? res.models : [] };
      fillModels();
      setStatus(`已获取 ${state.chatgptModels.models.length} 个模型`);
    }

    async function onSave() {
      try {
        state.config = await Safety.save({
          ai: {
            chatgptModel: cModel.value,
            reasoningEffort: cEffort.value,
            jsonMode: cJson.checked,
            timeoutMs: Number(cTimeout.value) * 1000,
            maxRetries: Number(cRetries.value),
            maxConcurrent: Number(cConc.value),
            dailyBudget: Number(cBudget.value),
          },
        });
        await refreshAiStatus();
        setStatus('已保存 ChatGPT 设置');
        render();
      } catch (e) {
        setStatus(`保存失败：${(e && e.message) || e}`, true);
      }
    }

    fillModels();
    const signedIn = !!cg.signedIn;
    const account = signedIn
      ? `${cg.email || '（未提供邮箱）'}${cg.email ? (cg.emailVerified ? ' · 邮箱已验证' : ' · 邮箱未验证') : ''}`
      : (cg.pending ? '等待你在登录标签页完成登录…' : '未登录');
    const rows = [
      ['账号', account],
      ['订阅额度', signedIn ? (cg.planUsage ? (cg.planBlocked ? '此账号不能在本应用使用订阅额度（本次浏览器会话内不再尝试）' : 'Using ChatGPT plan：可用额度以 ChatGPT 为准') : '登录时没有授权 chatgpt.tokens.use.direct，不能使用订阅额度') : '—'],
      ['登录有效期', loginLifetimeText(cg)],
      ['访问授权', cg.permissionGranted ? '已授权 auth.openai.com、api.openai.com、127.0.0.1' : '未授权（点「Continue with ChatGPT」时会请求）'],
    ];
    if (cg.lastError) rows.push(['最近错误', cg.lastError]);

    const welcome = signedIn && cg.planUsage && !cg.welcomeShown
      ? h('div', { class: 'notice ok siwc-welcome', role: 'status' }, [
        h('div', { class: 'title', text: 'You’re using your ChatGPT plan' }),
        h('p', { text: 'Eligible usage in this app uses your ChatGPT plan. Manage usage in your ChatGPT settings.' }),
        h('p', { class: 'hint', text: '本应用中符合条件的调用会使用你的 ChatGPT 套餐额度，可在 ChatGPT 设置中管理用量。' }),
        h('div', { class: 'btns' }, [
          h('button', { type: 'button', class: 'btn pri', text: 'Got it', onclick: onAckWelcome }),
          h('a', { class: 'btn', href: cg.usageUrl || Plan.USAGE_URL, target: '_blank', rel: 'noopener noreferrer', text: 'Manage usage' }),
        ]),
      ])
      : null;

    const pendingBlock = !signedIn && cg.pending
      ? h('div', { class: 'notice' }, [
        h('p', { text: '已在新标签页打开 ChatGPT 登录页。登录并同意授权后，该标签页会跳转到 http://127.0.0.1:端口/auth/callback，并显示「无法访问此网站」——这是正常的：本设置页会从地址栏读取授权码并自动完成登录，然后关闭该标签页。登录完成前请不要关闭本设置页。' }),
        h('p', { text: '如果几秒后仍未完成，请把那个标签页地址栏中的完整网址复制粘贴到这里（如果授权页提示应用无效或不存在，先点「取消登录」，再点「重新注册应用」）：' }),
        h('div', { class: 'inline-row' }, [pasteInput, h('button', { type: 'button', class: 'btn pri', text: '完成登录', onclick: onFinish })]),
        h('div', { class: 'btns' }, [h('button', { type: 'button', class: 'btn', text: '取消登录', onclick: onCancel })]),
      ])
      : null;

    const authButtons = signedIn
      ? [
        h('button', { type: 'button', class: 'btn', text: '退出登录', onclick: () => onSignout(false) }),
        h('button', { type: 'button', class: 'btn', text: '换用其他账号', onclick: () => onSignout(true) }),
        h('span', { class: 'hint', text: '「退出登录」会通知 OpenAI 吊销这次登录，但 ChatGPT 设置「已连接应用」里的 X Creator OS 不会因此消失（OpenAI 文档：吊销登录不会删除已注册的应用），彻底断开要在那里操作。「换用其他账号」还会丢掉本应用在 OpenAI 的注册，下次登录时那里会多出一条新记录。' }),
      ]
      : cg.pending ? [] : [
        h('button', { type: 'button', class: 'btn pri siwc', 'data-oai-siwc-button': '', text: 'Continue with ChatGPT', disabled: !ai.enabled, title: ai.enabled ? null : '需先打开上方「AI 辅助功能总开关」', onclick: onSignin }),
        ...(cg.registered ? [
          h('button', { type: 'button', class: 'btn', text: '重新注册应用', 'data-act': 'chatgpt-reregister', onclick: () => onSignout(true) }),
          h('span', { class: 'hint', text: '本机记着 OpenAI 发给本应用的注册，下次登录沿用它。如果你在 ChatGPT 设置里断开了 X Creator OS，或登录时提示应用无效，先点「重新注册应用」再登录（会出现一条新记录）。' }),
        ] : []),
      ];

    return [
      h('h3', { text: 'ChatGPT 账号' }),
      h('div', { class: 'row' }, [
        h('div', { class: 'info' }, [
          h('div', { class: 'title', text: 'Use your ChatGPT plan' }),
          h('div', { class: 'desc', text: 'Complete eligible AI requests in this app with usage included in your ChatGPT plan or credits balance.' }),
          h('div', { class: 'desc' }, [
            '用 ChatGPT 账号登录后，「分析价值」会用你 ChatGPT 套餐（或 credits 余额）包含的额度调用模型，不需要 API Key。OpenAI 说明 Go、Plus、Pro、Business 等套餐可用，以其规定为准。',
            h('a', { href: cg.helpUrl || Plan.HELP_URL, target: '_blank', rel: 'noopener noreferrer', text: 'Learn more' }),
          ]),
        ]),
      ]),
      welcome,
      h('table', { class: 'kv' }, rows.map(([k, v]) => h('tr', {}, [h('td', { text: k }), h('td', { text: v })]))),
      pendingBlock,
      authButtons.length ? h('div', { class: 'btns' }, authButtons) : null,
      h('div', { class: 'field remember' }, [
        h('label', { class: 'inline' }, [
          h('input', { type: 'checkbox', checked: !!ai.chatgptRemember, 'data-act': 'chatgpt-remember', onchange: onRemember }),
          ' 记住登录（默认关闭）',
        ]),
        h('span', { class: 'hint', text: ai.chatgptRemember
          ? '已打开：续期令牌保存在本机硬盘（与 API Key 同一存储区，不进入备份与导出），浏览器重启或扩展重载后自动续期。关闭开关会立即删除它。'
          : '关闭时登录只保存在内存，关闭浏览器、重新加载或更新扩展后要重新登录，每次登录 OpenAI 都会发通知邮件，「已连接应用」里也可能多出一条。打开后改为在本机硬盘保存续期令牌（偏离 OpenAI「不要把令牌放在浏览器存储」的建议）。' }),
      ]),
      signedIn && cg.planUsage && !cg.planBlocked ? h('p', { class: 'plan-ind' }, [h('span', { class: 'pill ok', text: 'Using ChatGPT plan' }), h('span', { class: 'hint', text: '下方模型的调用使用你的 ChatGPT 套餐额度' }), h('a', { href: cg.usageUrl || Plan.USAGE_URL, target: '_blank', rel: 'noopener noreferrer', text: 'Manage usage' })]) : null,
      h('div', { class: 'grid' }, [
        field('模型', h('div', { class: 'stack' }, [
          cModel,
          cModelOptions,
          h('div', { class: 'inline-row' }, [
            cModelPick,
            h('button', { type: 'button', class: 'btn', text: '获取可用模型', disabled: !signedIn, title: signedIn ? null : '需先登录', onclick: onFetchModels }),
          ]),
          cModelHint,
        ]), { group: true, wide: true, hint: '模型列表由 OpenAI 按你的账号返回；插件不内置模型名。' }),
        field('推理强度 reasoning', cEffort, { hint: '对应 Responses 接口的 reasoning.effort；订阅额度调用不接受时会明确报错，不会擅自改掉你的选择。' }),
        field('单次超时（秒）', cTimeout),
        field('失败重试次数（0–2）', cRetries, { hint: '额度用完（Usage limit reached）不会重试；服务暂时不可用时有限重试。' }),
        field('并发上限（1–4）', cConc),
        field('每日调用预算（次，含重试）', cBudget, { hint: '本机的调用次数上限，与 ChatGPT 套餐额度无关；ChatGPT 的额度与本应用上限请在 Manage usage 中查看。' }),
        h('div', { class: 'field' }, [h('span', { text: 'JSON 输出格式' }), h('label', { class: 'inline' }, [cJson, ' 请求 text.format=json_object（被拒时自动回退为普通文本，仍做结构校验）'])]),
      ]),
      h('div', { class: 'btns' }, [
        h('button', { type: 'button', class: 'btn pri', text: '保存 ChatGPT 设置', onclick: onSave }),
        h('button', { type: 'button', class: 'btn', text: '测试连接（计 1 次）', disabled: !ai.enabled || !signedIn || !ai.chatgptModel, onclick: onTest }),
      ]),
      h('details', { class: 'adv' }, [
        h('summary', { text: '实现说明与限制' }),
        h('ul', {}, [
          '登录走 OpenAI 官方的 Sign in with ChatGPT（OAuth 2.0 授权码 + PKCE），在 auth.openai.com 完成；扩展看不到你的密码。',
          '官方要求回调地址为本机 http://127.0.0.1:端口/auth/callback。浏览器扩展不能在本机开端口，所以由本设置页读取登录标签页跳转到的网址来取得授权码（OpenAI 文档未覆盖这种做法），因此登录时要保持本设置页打开；读不到时可手动粘贴网址。',
          '默认情况下登录令牌只保存在浏览器内存（chrome.storage.session），x.com 上的脚本都读不到，不写入硬盘、日志、备份或导出文件；关闭浏览器、重新加载或更新扩展时清除，之后需要重新登录。每次登录 OpenAI 都会发一封「某个应用对你账户的访问权限已更新」的通知邮件，ChatGPT 设置的「已连接应用」里也可能多出一条记录；扩展丢失内存中的令牌时来不及通知 OpenAI 吊销，旧记录需要在那里手动断开。',
          '打开「记住登录」后，续期令牌（refresh token）与 client_id、账号 ID、授权范围另存到本机存储（chrome.storage.local，与 API Key 同一存储区；扩展在 x.com 上的内容脚本也能读到，网页自身的脚本读不到），访问令牌仍只在内存；不进入备份与导出。续期令牌轮换时同步更新；关闭开关、退出登录、换用其他账号或续期被 OpenAI 拒绝时立即删除。OpenAI 建议不要把令牌放在浏览器存储中，这一选项偏离了该建议。',
          '「退出登录」按 OpenAI 发布的吊销地址（auth.openai.com/api/accounts/oauth/revoke，与其 openid-configuration 一致）吊销续期令牌。OpenAI 文档说明吊销登录不会删除已注册的应用，ChatGPT 设置「已连接应用」里的记录要在那里断开（2026-12-20 实测退出后记录仍在）。',
          '本机长期保存：随机生成的本机标识、OpenAI 签发给本应用的 client_id、账号 ID（sub）与邮箱，用于下次登录时沿用同一个应用注册并核对是同一账号。client_id 在授权页跳回时就先记下（即使随后换取令牌失败），避免下次登录生成新的注册。',
          '调用 POST https://api.openai.com/v1/responses，固定 store=false、stream=true；不发送温度与输出上限参数（订阅额度调用不支持）。',
          '额度用完、账号不符合条件时会明确提示，不会自动改用 API Key 或其他计费方式。',
          '已用真实 ChatGPT 账号验证登录、模型列表与调用；OpenAI 的这套文档面向开源本机应用，今后是否继续允许浏览器扩展这样使用，以其条款为准。',
        ].map((t) => h('li', { text: t }))),
      ]),
    ];
  }

  function renderAi() {
    const ai = state.config.ai;
    const st = state.aiStatus || {};
    const baseUrl = h('input', { type: 'url', value: ai.baseUrl, placeholder: 'https://你的服务商域名/v1' });
    const model = h('input', { type: 'text', value: ai.model, placeholder: '填写或从列表选择模型名', list: 'xcos-model-options' });
    const modelOptions = h('datalist', { id: 'xcos-model-options' });
    const modelPick = h('select', { onchange: () => { if (modelPick.value) model.value = modelPick.value; } });
    const modelListHint = h('span', { class: 'hint' });
    const tokenParam = h('select', {}, [
      ['auto', '自动（推荐）'],
      ['max_completion_tokens', '固定 max_completion_tokens'],
      ['max_tokens', '固定 max_tokens'],
    ].map(([v, t]) => h('option', { value: v, text: t, selected: ai.tokenParam === v })));
    const headroom = h('input', { type: 'number', min: '0', max: '32000', step: '500', value: String(ai.reasoningHeadroom) });
    const tempMode = h('select', {}, [
      ['auto', '自动（推荐）'],
      ['omit', '不发送（用模型默认温度）'],
    ].map(([v, t]) => h('option', { value: v, text: t, selected: ai.temperatureMode === v })));
    const effort = h('select', {}, Safety.REASONING_EFFORTS.map((v) => h('option', {
      value: v,
      text: v ? v : '模型默认（不发送该参数）',
      selected: ai.reasoningEffort === v,
    })));

    /** 「获取模型列表」不可用的原因；可用时返回空串 */
    function fetchBlocker() {
      if (st.enabled === false) return '需先在「数据与隐私」打开「在 X 页面显示战略徽章与详情面板」';
      if (!ai.enabled) return '需先打开上方「AI 辅助功能总开关」';
      if (ai.mode !== 'api') return '当前调用方式不是「API」';
      if (!st.baseOrigin) return '需先填写 Base URL 并点「保存并授权」';
      return '';
    }

    /** 用已获取的列表填充下拉框；原地更新，不重绘整页，避免丢失未保存的输入 */
    function fillModelList() {
      const ml = state.modelList;
      const current = st.baseOrigin || '';
      modelPick.textContent = '';
      modelOptions.textContent = '';
      if (!ml || ml.origin !== current || !ml.models.length) {
        modelPick.appendChild(h('option', { value: '', text: ml && ml.origin === current ? '（服务商未返回模型）' : '（尚未获取）' }));
        modelPick.disabled = true;
        const blocker = fetchBlocker();
        modelListHint.textContent = `${blocker ? `${blocker}。` : ''}按「已保存」的 Base URL 与 Key 向服务商查询 GET {Base URL}/models；只发送 Key，不发送推文数据，不计入每日预算。列表为服务商返回的全部模型，请自行选择对话类模型。`;
        return;
      }
      modelPick.disabled = false;
      modelPick.appendChild(h('option', { value: '', text: `— 从列表选择（${ml.models.length} 个）—` }));
      for (const m of ml.models) {
        const label = m.ownedBy ? `${m.id}（${m.ownedBy}）` : m.id;
        modelPick.appendChild(h('option', { value: m.id, text: label, selected: m.id === model.value }));
        modelOptions.appendChild(h('option', { value: m.id }));
      }
      modelListHint.textContent = `已于 ${fmtTime(ml.at)} 从 ${ml.origin} 获取 ${ml.models.length} 个模型（按服务商返回的创建时间从新到旧）。选择后需点「保存并授权」才生效。`;
    }

    async function onFetchModels(ev) {
      const btn = ev && ev.currentTarget;
      if (btn) btn.disabled = true;
      setStatus('正在获取模型列表…');
      const res = await sendMessage({ type: 'xcos:ai-models' });
      if (btn) btn.disabled = false;
      if (!res.ok) {
        setStatus(`获取模型列表失败：${res.error || res.code}`, true);
        return;
      }
      state.modelList = { origin: res.baseOrigin || '', at: Date.now(), models: Array.isArray(res.models) ? res.models : [] };
      fillModelList();
      setStatus(`已获取 ${state.modelList.models.length} 个模型`);
    }

    async function onResetCompat() {
      const res = await sendMessage({ type: 'xcos:ai-compat-reset' });
      if (!res.ok) {
        setStatus(`清除失败：${res.error || res.code}`, true);
        return;
      }
      await refreshAiStatus();
      setStatus(res.cleared ? '已清除自动记住的参数调整' : '当前没有自动记住的参数调整');
      render();
    }
    const key = h('input', { type: 'password', value: '', autocomplete: 'off', placeholder: state.hasKey ? '已保存（不显示）；留空则保持不变' : '粘贴 API Key' });
    const jsonMode = h('input', { type: 'checkbox', checked: ai.jsonMode });
    const temp = h('input', { type: 'number', min: '0', max: '1', step: '0.1', value: String(ai.temperature) });
    const timeout = h('input', { type: 'number', min: '5', max: '120', value: String(Math.round(ai.timeoutMs / 1000)) });
    const retries = h('input', { type: 'number', min: '0', max: '2', value: String(ai.maxRetries) });
    const conc = h('input', { type: 'number', min: '1', max: '4', value: String(ai.maxConcurrent) });
    const budget = h('input', { type: 'number', min: '1', max: '2000', value: String(ai.dailyBudget) });

    function onSaveAndGrant() {
      const normalized = Safety.normalizeBaseUrl(baseUrl.value);
      if (!normalized) {
        setStatus('Base URL 无效：只支持 https，或本机 http://localhost / 127.0.0.1', true);
        return;
      }
      const pattern = originPatternOf(normalized);
      // permissions.request 必须在用户点击的同步阶段调用
      const grant = chrome.permissions && chrome.permissions.request
        ? chrome.permissions.request({ origins: [pattern] })
        : Promise.resolve(true);
      Promise.resolve(grant).then(async (granted) => {
        state.config = await Safety.save({
          ai: {
            baseUrl: normalized,
            model: model.value,
            jsonMode: jsonMode.checked,
            temperature: Number(temp.value),
            temperatureMode: tempMode.value,
            tokenParam: tokenParam.value,
            reasoningHeadroom: Number(headroom.value),
            reasoningEffort: effort.value,
            timeoutMs: Number(timeout.value) * 1000,
            maxRetries: Number(retries.value),
            maxConcurrent: Number(conc.value),
            dailyBudget: Number(budget.value),
          },
        });
        if (key.value.trim()) await chrome.storage.local.set({ [XS.AI_KEY]: key.value.trim() });
        await refreshAiStatus();
        setStatus(granted ? '已保存并授权该域名' : '已保存，但未获得该域名的访问授权', !granted);
        render();
      }, (e) => setStatus(`授权失败：${(e && e.message) || e}`, true));
    }

    async function onClearKey() {
      if (!window.confirm('清除已保存的 API Key？')) return;
      await chrome.storage.local.remove(XS.AI_KEY);
      await refreshAiStatus();
      setStatus('已清除 API Key');
      render();
    }

    async function onTest() {
      setStatus('测试中…');
      const res = await sendMessage({
        type: 'xcos:ai-chat',
        requestId: `test_${Date.now()}`,
        maxTokens: 20,
        messages: [
          { role: 'system', content: '你是连通性测试。只输出 JSON。' },
          { role: 'user', content: '请只输出 {"ok": true}' },
        ],
      });
      await refreshAiStatus();
      if (res.ok) setStatus(`连接成功（模型 ${res.model || '未知'}，今日已用 ${res.usage ? res.usage.used : '?'} 次）`);
      else setStatus(`连接失败：${res.error || res.code}`, true);
      render();
    }

    const COMPAT_LABELS = {
      tokenParam: (v) => `输出上限参数改用 ${v}`,
      omitTemperature: () => '不发送温度',
      noJsonMode: () => '不使用 JSON 模式',
      noHeadroom: () => '不额外加推理预留额度',
      maxOutput: (v) => `输出上限不超过 ${v} token（服务商允许的最大值）`,
    };
    const learned = st.compat && typeof st.compat === 'object' ? st.compat : {};
    const learnedItems = Object.keys(COMPAT_LABELS).filter((k) => learned[k] !== undefined).map((k) => COMPAT_LABELS[k](learned[k]));
    const defaults = st.defaultCompat && st.defaultCompat.tokenParam ? `该服务商的默认：输出上限参数用 ${st.defaultCompat.tokenParam}。` : '';

    const usage = st.usage || {};
    const manual = ai.mode === 'manual';
    const viaChatgpt = ai.mode === 'chatgpt';
    const cg = st.chatgpt || {};
    const statusPills = [
      h('span', { class: `pill ${ai.enabled ? 'ok' : ''}`, text: ai.enabled ? 'AI 辅助已开启' : 'AI 辅助已关闭' }),
      h('span', { class: 'pill ok', text: { api: 'API 模式', chatgpt: 'ChatGPT 账号模式', manual: '手动转交模式' }[ai.mode] || ai.mode }),
    ].concat(manual ? [] : viaChatgpt ? [
      h('span', { class: `pill ${cg.signedIn ? 'ok' : 'warn'}`, text: cg.signedIn ? '已登录 ChatGPT' : (cg.pending ? '等待登录完成' : '未登录 ChatGPT') }),
      h('span', { class: `pill ${cg.planUsage && !cg.planBlocked ? 'ok' : 'warn'}`, text: cg.planUsage && !cg.planBlocked ? 'Using ChatGPT plan' : '未启用订阅额度' }),
      h('span', { class: `pill ${ai.chatgptModel ? 'ok' : 'warn'}`, text: ai.chatgptModel ? '已选模型' : '未选模型' }),
    ] : [
      h('span', { class: `pill ${st.configured ? 'ok' : 'warn'}`, text: st.configured ? '已配置模型' : '未配置模型' }),
      h('span', { class: `pill ${state.hasKey ? 'ok' : 'warn'}`, text: state.hasKey ? '已保存 Key' : '未保存 Key' }),
      h('span', { class: `pill ${st.permissionGranted ? 'ok' : 'warn'}`, text: st.permissionGranted ? '已授权域名' : '未授权域名' }),
    ]);

    const MODES = [
      ['api', 'API（自带 Key）', '在推文面板点「分析价值」后，由扩展后台调用你配置的 OpenAI 兼容 API；按服务商的 token 价格计费。'],
      ['chatgpt', 'ChatGPT 账号（Sign in with ChatGPT）', '用 ChatGPT 账号登录（OpenAI 官方 OAuth），由扩展后台用你 ChatGPT 套餐包含的额度调用模型；不需要 API Key。可用套餐与额度以 OpenAI 的规定为准。'],
      ['manual', '手动转交（复制粘贴）', '在推文面板复制提示词，你自己粘贴到 ChatGPT 等聊天工具，再把回复粘贴回来。扩展不发任何 AI 请求，不需要 API Key，也不占每日调用预算。'],
    ];
    const modeChoices = h('div', { class: 'stages' }, MODES.map(([v, title, desc]) => {
      const input = h('input', { type: 'radio', name: 'xcos-ai-mode', value: v, checked: ai.mode === v });
      input.addEventListener('change', async () => {
        if (!input.checked) return;
        try {
          state.config = await Safety.save({ ai: { mode: v } });
          await refreshAiStatus();
          setStatus({ manual: '已切换为手动转交：不会调用 API', chatgpt: '已切换为 ChatGPT 账号：请登录后选择模型', api: '已切换为 API 模式' }[v]);
          render();
        } catch (e) {
          setStatus(`保存失败：${(e && e.message) || e}`, true);
          render();
        }
      });
      return h('label', { class: 'stage' }, [input, h('div', {}, [h('div', { class: 'title', text: title }), h('div', { class: 'desc', text: desc })])]);
    }));

    const relayLabel = h('input', { type: 'text', maxlength: '60', value: ai.relayModelLabel || '', placeholder: '例如你在 ChatGPT 里选用的模型名（可留空）' });
    relayLabel.addEventListener('change', async () => {
      try {
        state.config = await Safety.save({ ai: { relayModelLabel: relayLabel.value } });
        setStatus('已保存');
      } catch (e) {
        setStatus(`保存失败：${(e && e.message) || e}`, true);
      }
    });
    const relaySection = manual ? [
      h('h3', { text: '手动转交' }),
      h('ol', {}, [
        '在 x.com 点推文的战略徽章，面板里点「复制提示词」',
        '打开 ChatGPT（或其他聊天工具），新建对话，粘贴并发送',
        '把它的完整回复粘贴回面板，点「提交回复」',
      ].map((t) => h('li', { text: t }))),
      h('p', { class: 'hint', text: '回复按不可信数据处理：必须带回本次提示词的编号，并通过与 API 模式相同的结构校验；总分由本地按你的权重计算，并应用相同的规则约束。每条推文需要你手动复制、粘贴各一次。' }),
      h('div', { class: 'grid' }, [
        field('记录的模型名（可选）', relayLabel, { hint: '写进评估与决策记录，便于以后对比不同模型的一致率；插件不核实。修改后离开输入框即保存。' }),
      ]),
      h('p', { class: 'hint', text: '数据范围：提示词包含的内容与 API 模式发送的相同（见下方「数据发送范围」）。扩展不会发送它们；你粘贴到哪个服务，数据就交给谁，并按该服务的账号与数据设置保存。' }),
    ] : [];

    fillModelList();

    /** ChatGPT 账号模式下，API 设置折叠起来（仍可编辑，切回「API」后生效） */
    function apiSectionWrap(nodes) {
      if (!viaChatgpt) return nodes;
      return [h('details', { class: 'adv' }, [h('summary', { text: 'API 设置（当前未使用，切回「API」后生效）' })].concat(nodes))];
    }

    return [
      h('section', { class: 'card' }, [
        h('h2', { text: 'AI 模型' }),
        h('p', { class: 'hint', text: '所有账号共用这一套 AI 设置。三种调用方式：用你自己的 OpenAI 兼容 API（自带 Key）；用 ChatGPT 账号登录，使用 ChatGPT 套餐的额度；或手动转交到 ChatGPT 等聊天工具。本插件不内置任何模型、价格或可用性信息；X Creator OS 的新功能不使用 X Grok，也不连接 XGuru Pro。' }),
        h('div', { class: 'row' }, [
          h('div', { class: 'info' }, [
            h('div', { class: 'title', text: 'AI 辅助功能总开关' }),
            h('div', { class: 'desc', text: '关闭后不会发出任何 AI 请求，页面只保留本地初筛。这是一键关闭所有新增 AI 辅助功能的开关。' }),
          ]),
          toggle(ai.enabled, async (checked, input) => {
            try {
              state.config = await Safety.save({ ai: { enabled: checked } });
              await refreshAiStatus();
              setStatus(checked ? '已开启 AI 辅助' : '已关闭 AI 辅助');
              render();
            } catch (e) {
              input.checked = !checked;
              setStatus(`保存失败：${(e && e.message) || e}`, true);
            }
          }),
        ]),
        h('div', {}, statusPills),
        h('h3', { text: '调用方式' }),
        modeChoices,
        ...relaySection,
        ...(viaChatgpt ? renderChatgptSection(ai, cg, onTest) : []),
        ...apiSectionWrap([
        h('h3', { text: 'API 设置' }),
        manual ? h('p', { class: 'notice', text: '当前为手动转交模式：以下 API 设置暂不使用，扩展后台会拒绝 API 请求；切回「API」后生效。' }) : null,
        h('div', { class: 'grid' }, [
          field('API Base URL', baseUrl, { wide: true, hint: '请求地址为 {Base URL}/chat/completions。OpenAI 官方填 https://api.openai.com/v1。保存时会请求该域名的访问授权。' }),
          field('模型名', h('div', { class: 'stack' }, [
            model,
            modelOptions,
            h('div', { class: 'inline-row' }, [
              modelPick,
              h('button', { type: 'button', class: 'btn', text: '获取模型列表', disabled: !!fetchBlocker(), title: fetchBlocker() || null, onclick: onFetchModels }),
            ]),
            modelListHint,
          ]), { group: true, wide: true, hint: '可手动填写，也可从服务商返回的列表中选择；插件不内置模型名。推理型模型更慢，建议把超时设为 60–90 秒。' }),
          field('API Key', key, { hint: '只保存在本机 chrome.storage.local，仅扩展后台读取；不会进入 x.com 页面、日志或导出文件。' }),
          field('温度（0–1）', temp, { hint: '只接受默认温度的模型会自动省略该参数；也可在「高级请求参数」中设为不发送。' }),
          field('单次超时（秒）', timeout),
          field('失败重试次数（0–2）', retries),
          field('并发上限（1–4）', conc),
          field('每日调用预算（次，含重试）', budget),
          h('div', { class: 'field' }, [h('span', { text: 'JSON 模式' }), h('label', { class: 'inline' }, [jsonMode, ' 请求 response_format=json_object（服务商不支持时自动回退）'])]),
        ]),
        h('details', { class: 'adv', open: ai.tokenParam !== 'auto' || ai.temperatureMode !== 'auto' || !!ai.reasoningEffort || learnedItems.length > 0 }, [
          h('summary', { text: '高级请求参数（默认自动，一般不需要改）' }),
          h('div', { class: 'grid' }, [
            field('推理强度 reasoning_effort', effort, { hint: '只对支持推理强度的模型有效，且不是每个模型都支持全部取值；不支持时会明确报错，不会擅自改掉你的选择。较低强度通常更快、推理消耗的输出 token 更少。' }),
            field('输出上限参数', tokenParam, { hint: '「自动」：OpenAI 官方用 max_completion_tokens，其他服务商先用 max_tokens；服务商返回「参数不支持」时切换一次并记住。固定后不再自动切换。' }),
            field('推理预留额度（token）', headroom, { hint: '仅在使用 max_completion_tokens 时加到输出上限上，供模型内部推理使用；这只是上限，不是实际消耗。设为 0 表示不预留。' }),
            field('温度参数', tempMode, { hint: '「自动」：发送上方的温度，被拒时省略并记住。' }),
          ]),
          h('h3', { text: '已自动记住的调整（当前 API 源 + 模型）' }),
          h('p', { class: 'hint', text: `${st.baseOrigin && ai.model ? `${st.baseOrigin} · ${ai.model}：` : ''}${learnedItems.length ? learnedItems.join('；') : '暂无'}。${defaults}` }),
          h('div', { class: 'btns' }, [
            h('button', { type: 'button', class: 'btn', text: '清除记住的调整', disabled: !learnedItems.length, onclick: onResetCompat }),
          ]),
        ]),
        h('div', { class: 'btns' }, [
          h('button', { type: 'button', class: 'btn pri', text: '保存并授权', onclick: onSaveAndGrant }),
          h('button', { type: 'button', class: 'btn', text: '测试连接（计 1 次）', disabled: !ai.enabled || ai.mode !== 'api', onclick: onTest }),
          h('button', { type: 'button', class: 'btn danger', text: '清除 Key', disabled: !state.hasKey, onclick: onClearKey }),
        ]),
        ]),
        h('h3', { text: `今日用量（${usage.day || '—'}）` }),
        h('table', { class: 'kv' }, [
          h('tr', {}, [h('td', { text: '请求次数 / 预算' }), h('td', { text: `${usage.used != null ? usage.used : '—'} / ${usage.limit != null ? usage.limit : ai.dailyBudget}` })]),
          h('tr', {}, [h('td', { text: '失败次数' }), h('td', { text: String(usage.failures != null ? usage.failures : '—') })]),
          h('tr', {}, [h('td', { text: 'Token（服务商返回）' }), h('td', { text: `输入 ${usage.promptTokens || 0} · 输出 ${usage.completionTokens || 0}` })]),
        ]),
        h('h3', { text: '数据发送范围' }),
        h('p', { class: 'hint', text: manual
          ? '手动转交模式下扩展不发送任何数据。复制的提示词只包含以下内容：'
          : (viaChatgpt
            ? '只有你在推文详情面板点击「分析价值」时，才会经你的 ChatGPT 账号发送给 OpenAI（api.openai.com，请求带 store=false），且只发送：'
            : '只有你在推文详情面板点击「分析价值」时才会发送，且只发送：') }),
        h('ul', {}, [
          '当前账号的战略摘要（账号名、Handle、背景、阶段、赛道、受众、目标、原则、风格）',
          '被分析推文的正文（最多 2000 字）及被引用推文正文（最多 600 字）',
          '作者 Handle、显示名、公开粉丝数、认证标识',
          '发布时间与公开互动计数（浏览、点赞、回复、转发、收藏）',
          '本地初筛命中的赛道与规则标记',
        ].map((t) => h('li', { text: t }))),
        h('p', { class: 'hint', text: '不会发送：Cookie、私信、你的创作者后台数据、其他推文、决策记录；不会在后台自动批量调用 AI。' }),
      ]),
    ];
  }

  /* ---------- 数据与隐私 ---------- */

  /* ---------- 选题工作台（docs/ARCHITECTURE.md §7.25） ---------- */

  /** 本机有数据的账号，上次用的排第一：给「每日选题简报」选为谁准备 */
  async function loadOppAccounts() {
    const all = await chrome.storage.local.get(null).catch(() => ({}));
    const list = Object.keys(all).filter((k) => /^acct:[a-z0-9_]{1,15}$/.test(k)).map((k) => k.slice(5)).sort();
    const last = String(all.lastHandle || '').replace(/^@+/, '').toLowerCase();
    state.zone = (all.settings && all.settings.timezone) || '';
    state.oppAccounts = list.includes(last) ? [last].concat(list.filter((x) => x !== last)) : list;
  }

  async function refreshFxGranted() {
    try {
      state.fxGranted = Boolean(FX_PERMISSION && chrome.permissions && await chrome.permissions.contains({ origins: [FX_PERMISSION] }));
    } catch (e) { state.fxGranted = false; }
  }

  /** 收回域名授权：后台收到撤权通知后取消在途与排队的请求 */
  async function dropFxPermission() {
    try { await chrome.permissions.remove({ origins: [FX_PERMISSION] }); } catch (e) { /* 没有授权过，或包含在更大的授权里 */ }
    await refreshFxGranted();
  }

  /**
   * 每日简报的条数与时间：改完一起保存。没保存的放在 state.briefDraft，动了别的开关、整页重画也不会丢。
   * 时间按 tz.wallClock：选过时区就按它，没选过按电脑的时间。
   */
  function briefPlanBlock(o, save) {
    const { BRIEF } = Safety;
    const saved = Safety.briefPlan(o);
    const draft = state.briefDraft || { items: String(saved.items), times: saved.times.slice() };
    const { zone } = state;
    const own = TZ.isValidTimezone(zone);
    const read = () => {
      const items = Number(draft.items);
      const times = [...new Set(draft.times)].sort();
      const wrong = !/^\d{1,2}$/.test(String(draft.items).trim()) || items < 1 || items > BRIEF.maxItems ? `每天的条数填 1 到 ${BRIEF.maxItems}。`
        : draft.times.some((t) => !t) ? '有一个时间还没有填完。'
          : times.length < draft.times.length ? '有两个时间是一样的，改一个或删一个。'
            : items < times.length ? `有 ${times.length} 个时间，条数至少要 ${times.length} 条，不然有的时间没有选题。` : '';
      return { wrong, items, times };
    };
    const note = h('p', { class: 'hint', role: 'status' });
    const saveBtn = h('button', { type: 'button', class: 'btn pri', text: '保存条数和时间' });
    const list = h('div', { class: 'plan-times' });
    const show = () => {
      const { wrong, items, times } = read();
      const changed = wrong || items !== saved.items || times.join() !== saved.times.join();
      state.briefDraft = changed ? draft : null;
      saveBtn.disabled = Boolean(wrong) || !changed;
      if (wrong) { note.textContent = wrong; return; }
      const p = Safety.briefPlan({ briefItems: items, briefTimes: times, briefFx: o.briefFx });
      const upTo = (n) => Safety.briefShare(items, n, p);
      const budget = (state.config.ai || {}).dailyBudget;
      const n = o.briefFor.length;
      const all = p.ai * n;
      note.textContent = `${changed ? '还没保存。' : ''}${times.map((t, i) => `${t} 备 ${upTo(i + 1) - upTo(i)} 条`).join('，')}。每个账号一天最多用 ${p.ai} 次 AI${n > 1 ? `，${n} 个账号合起来最多 ${all} 次` : ''}${o.fx ? `，自动查最多 ${p.fx} 条帖子的评论${p.fxAll ? '' : '（几个账号合计）'}` : ''}。${budget < all ? `「AI 模型」的每日预算是 ${budget} 次${n > 1 ? '（几个账号共用）' : ''}，不够时会备不满。` : ''}`;
    };
    const paint = (at) => {
      list.textContent = '';
      draft.times.forEach((t, i) => {
        const input = h('input', { type: 'time', value: t, 'aria-label': `第 ${i + 1} 个时间` });
        input.addEventListener('input', () => { draft.times[i] = input.value; show(); });
        list.appendChild(h('div', { class: 'plan-time' }, [input, h('button', { type: 'button', class: 'btn', text: '删掉', 'aria-label': `删掉 ${t || '这个时间'}`, disabled: draft.times.length < 2, onclick: () => { draft.times.splice(i, 1); paint(Math.min(i, draft.times.length - 1)); } })]));
      });
      if (draft.times.length < BRIEF.maxTimes) list.appendChild(h('button', { type: 'button', class: 'btn', text: '加一个时间', onclick: () => { draft.times.push(''); paint(draft.times.length - 1); } }));
      if (at >= 0) list.querySelectorAll('input')[at].focus();
      show();
    };
    const items = h('input', { type: 'number', min: '1', max: String(BRIEF.maxItems), step: '1', value: draft.items });
    items.addEventListener('input', () => { draft.items = items.value; show(); });
    saveBtn.addEventListener('click', () => {
      const p = read();
      if (p.wrong) return;
      state.briefDraft = null;
      save({ briefItems: p.items, briefTimes: p.times }, `已保存：每天 ${p.items} 条，${p.times.join('、')} 备好`);
    });
    paint(-1);
    const now = TZ.wallClock(Date.now(), zone);
    return h('div', { class: 'plan' }, [
      h('div', { class: 'grid' }, [field('每天备几条', items, { hint: `1 到 ${BRIEF.maxItems} 条。热点不够时，有几条备几条。` })]),
      field('什么时候备', list, { group: true, wide: true, hint: `${own ? `按你在插件里选的时区（${TZ.formatOptionLabel(zone, 'zh')}）` : '按你电脑的时间'}，现在是 ${now.hm}。到点后 5 分钟内开始备，要开着 X 页面。想 8 点就能看，设早一点，例如 07:45。` }),
      note,
      h('div', { class: 'btns' }, [saveBtn]),
    ]);
  }

  function opportunityCard() {
    const cfg = state.config;
    const o = cfg.opportunity || {};
    const row = (title, desc, control) => h('div', { class: 'row' }, [
      h('div', { class: 'info' }, [h('div', { class: 'title', text: title }), h('div', { class: 'desc', text: desc })]),
      control,
    ]);
    const save = async (patch, done) => {
      try {
        state.config = await Safety.save({ opportunity: patch });
        setStatus(done);
      } catch (e) {
        setStatus(`保存失败：${(e && e.message) || e}`, true);
      }
      render();
    };

    async function onMain(checked) {
      if (checked) return save({ enabled: true }, '已开启选题工作台：点「打开选题工作台」，或在 X 页面的「热点」里打开');
      // 关掉总入口时，联网、AI 与每日简报一起关，下次要重新打开
      await save({ enabled: false, fx: false, ai: false, brief: false }, '已关闭选题工作台');
      return dropFxPermission().then(render);
    }

    function onFx(checked) {
      if (!checked) {
        save({ fx: false }, '已关闭，并收回该域名的授权').then(dropFxPermission).then(render);
        return;
      }
      // permissions.request 必须在用户点击的同步阶段调用；只申请这一个域名
      const grant = FX_PERMISSION && chrome.permissions && chrome.permissions.request ? chrome.permissions.request({ origins: [FX_PERMISSION] }) : Promise.resolve(false);
      Promise.resolve(grant).then(async (granted) => {
        await refreshFxGranted();
        if (granted) await save({ fx: true }, o.brief ? `已开启：你点「补充」时查询，每日简报每天最多自动查 ${Safety.briefPlan(o).fx} 条` : '已开启：只在你点击时查询');
        else {
          setStatus('没有授权访问 api.fxtwitter.com，保持关闭', true);
          render();
        }
      }, (e) => {
        setStatus(`授权失败：${(e && e.message) || e}`, true);
        render();
      });
    }

    /** 每日简报：要能自动调用的 AI，所以连同「用 AI 分析选题」一起打开。第一次先给最近在 X 上用的账号开，其他的由用户勾选 */
    function onBrief(checked) {
      if (!checked) return save({ brief: false }, '已关闭每日选题简报，已经备好的留着');
      const kept = o.briefFor.filter((a) => state.oppAccounts.includes(a));
      const who = kept.length ? kept : state.oppAccounts.slice(0, 1);
      if (!who.length) {
        setStatus('还没有认出你的账号：先打开 x.com 并登录，再回来打开', true);
        return render();
      }
      return save({ ai: true, brief: true, briefFor: who }, `已为 ${who.map((a) => `@${a}`).join('、')} 开启每日选题简报${o.ai ? '' : '；「用 AI 分析选题」也一起打开了'}`);
    }

    /** 每个账号各自开关。一个都不剩时，简报也关掉 */
    async function onBriefFor(a, checked) {
      const next = checked ? o.briefFor.concat(a) : o.briefFor.filter((x) => x !== a);
      if (!next.length) await save({ brief: false, briefFor: [] }, `已为 @${a} 关闭。没有账号开着，每日选题简报也关了，已经备好的留着`);
      else await save({ briefFor: next }, checked ? `已为 @${a} 开启，在 X 上登录它时准备` : `已为 @${a} 关闭，已经备好的留着`);
      const box = [...document.querySelectorAll('.picks input')].find((x) => x.value === a);
      if (box) box.focus(); // 整页重画过，键盘接着往下勾
    }

    const own = h('input', { type: 'text', value: (o.own || []).map((x) => `@${x}`).join(' '), placeholder: '例如 @my_second @my_old_name', autocomplete: 'off', spellcheck: 'false' });
    const onOwn = () => {
      const parts = own.value.split(/[\s,，、]+/).filter(Boolean);
      const bad = parts.filter((x) => !/^@?[A-Za-z0-9_]{1,15}$/.test(x));
      if (bad.length) return setStatus(`账号名不对：${bad.slice(0, 3).join('、')}`, true);
      return save({ own: parts }, '已保存自己的账号名单');
    };

    async function onClearPart(scope) {
      const what = scope === 'rules' ? '所有账号的改稿规则' : '所有账号的选题研究（收集的帖子、评论、主张与证据、角度、手动整理和每日简报）';
      if (!window.confirm(`清除${what}？\n\n只清这一项，其他数据不动。不可撤销。`)) return;
      const removed = await store.clear({ scope });
      if (scope === 'research') await sendMessage({ type: 'xcos:opp-forget' }); // 只在浏览器内存里收着的也一起丢掉
      setStatus(removed.length ? `已清除 ${removed.length} 个账号的数据` : '没有可清除的数据');
    }

    const fxOn = Boolean(o.enabled && o.fx);
    const briefOn = Boolean(o.enabled && o.ai && o.brief);
    const aiMode = cfg.ai || {};
    const briefAi = !aiMode.enabled ? '「AI 模型」还没有打开，简报暂时不会准备。' : aiMode.mode === 'manual' ? '「AI 模型」现在是手动转交，后台不能自动调用，简报暂时不会准备。换成 API 或 ChatGPT 账号后会自动开始。' : '';
    const briefFor = h('div', { class: 'picks' }, briefOn ? [...new Set(state.oppAccounts.concat(o.briefFor))].map((a) => {
      const box = h('input', { type: 'checkbox', value: a, checked: o.briefFor.includes(a) });
      box.addEventListener('change', () => onBriefFor(a, box.checked));
      return h('label', { class: 'pick' }, [box, `@${a}`]);
    }) : []);
    const plan = Safety.briefPlan(o);
    const briefFx = h('select', {}, [[String(Safety.BRIEF.fx), `最多 ${Safety.BRIEF.fx} 条，几个账号合计`], ['all', `每条选题都查（现在是每个账号最多 ${plan.items} 条）`]].map(([value, text]) => h('option', { value, text, selected: value === String(o.briefFx) })));
    briefFx.addEventListener('change', () => { const patch = { briefFx: briefFx.value === 'all' ? 'all' : Safety.BRIEF.fx }; const p = Safety.briefPlan(Object.assign({}, o, patch)); save(patch, `之后每天自动查最多 ${p.fx} 条帖子的评论，${p.fxAll ? '每个账号各算' : '几个账号合计'}`); });
    return h('section', { class: 'card', id: 'opportunity' }, [
      h('h2', { text: '选题工作台' }),
      h('p', { class: 'hint', text: '一个单独的页面：把说同一件事的帖子合在一起，整理读者还在问什么、哪些说法要先核实、你能多写什么，再回到 X 的写稿面板去写。几个开关分开，默认全关；后面三个不开也能用。' }),
      o.enabled && cfg.enabled !== false ? h('div', { class: 'btns' }, [h('button', { type: 'button', class: 'btn pri', text: '打开选题工作台', onclick: () => sendMessage({ type: 'xcos:opp-open', to: {} }) })]) : null,
      row('打开选题工作台', '开启后，X 的「热点」里多一个「选题工作台」按钮，每条热点多一个「+ 研究」：点一下就把这条和已经读到的评论收进去，不打断刷帖。只用已经读到的帖子、你收进来的帖子和你粘贴的内容，全部在本机处理。打开、滚动、排序和切换账号都不会联网，也不会调用 AI。关闭后入口消失，原来的热点榜与写稿不受影响。需要上面的总开关打开。',
        toggle(o.enabled, onMain)),
      row('用 FxTwitter 补充公开资料', '开启后，在选题工作台里点「补充」时才查询：一条公开帖子、它的作者串、评论，或某位作者最近的帖子与长文。开了下面的「每日选题简报」时，后台每天还会自动查几条公开帖子的评论（默认最多 5 条，在简报下面可以改）。只查别人的公开内容，请求里不带你的账号、登录信息、Cookie、战略或草稿；自己的帖子不能查。',
        toggle(fxOn, onFx, !o.enabled)),
      fxOn && !state.fxGranted ? h('div', { class: 'notice' }, ['浏览器里已经没有 api.fxtwitter.com 的授权，点「补充」不会发出请求。 ', h('button', { type: 'button', class: 'btn', text: '重新授权', onclick: () => onFx(true) })]) : null,
      h('div', { class: 'notice', text: 'FxTwitter 是第三方服务（api.fxtwitter.com），不是 X 官方。它仍然能看到你的 IP 地址、查询时间，以及你查了哪条帖子或哪位作者。关闭开关、收回授权、切换账号或清除数据时，正在进行和排队的查询会一起取消。' }),
      row('用 AI 分析选题', '开启后，选题工作台里出现「分析这组选题」。发送前会列出要发的内容、评论条数、用哪个模型和预计调用几次，点确认才发；也可以在那里复制提示词，自己去问常用的 AI，再把结果贴回来。',
        toggle(o.enabled && o.ai, (checked) => save(checked ? { ai: true } : { ai: false, brief: false }, checked ? '已开启：只在你点击时分析' : o.brief ? '已关闭 AI 分析，每日选题简报也一起关了' : '已关闭 AI 分析'), !o.enabled)),
      row('每日选题简报', '到了你定的时间，只要 X 页面开着，就在后台为当前登录的账号，从它已经读到的热点里备好一批选题；错过的下次打开 X 时补上。为哪些账号开、每天几条、什么时候备，打开后在下面设。每条写明为什么值得写、读者在问什么、哪个数字要先核实、两个角度、建议怎么发（回复、引用还是发新帖），还有一句只有你能补的话。你挑一条、补一句，再去 X 写。这里只有这一项会不等你点击就联网和调用 AI：每天最多几次 AI 按条数算，下面会写明，也算进「AI 模型」的每日预算；上面的 FxTwitter 打开时还会自动查公开帖子的评论，每天最多几条由你在下面选。发给 AI 的内容会去掉账号名和链接；为了建议怎么发，会带上「账号战略」里的运营阶段和赛道名称，战略的其他内容、你的草稿和经历都不带。它不写草稿、不填入、不发布。',
        toggle(briefOn, onBrief, !o.enabled)),
      briefOn ? h('div', { class: 'grid' }, [field('为哪些账号准备', briefFor, { group: true, wide: true, hint: '在 X 上登录哪个，就为哪个准备；换过去时，把它当天错过的几批一起补上。选题、条数和 AI 次数每个账号分开算，下面的条数和时间几个账号相同。「AI 模型」的每日预算是几个账号共用的。没看到的账号，先在 X 上登录它、打开一次首页，再刷新这个页面。' }), fxOn ? field('每天自动查几条帖子的评论', briefFx, { hint: `查到评论，才知道读者在问什么。每查一条，FxTwitter 就知道你的 IP 地址看过哪条帖子。${o.briefFor.length > 1 && !plan.fxAll ? '合计的几条，先登录的账号先用。' : ''}` }) : null].filter(Boolean)) : null,
      briefOn ? briefPlanBlock(o, save) : null,
      briefOn && briefAi ? h('div', { class: 'notice', text: briefAi }) : null,
      h('div', { class: 'grid' }, [
        field('自己的其他账号', own, { wide: true, hint: '填了之后，这些账号的帖子也不会被拿去查询。本插件已经知道的自有账号不用填。名单只留在本机，不进备份，也不同步。' }),
      ]),
      h('div', { class: 'btns' }, [
        h('button', { type: 'button', class: 'btn', text: '保存账号名单', onclick: onOwn }),
        h('button', { type: 'button', class: 'btn danger', text: '清除选题研究', onclick: () => onClearPart('research') }),
        h('button', { type: 'button', class: 'btn danger', text: '清除改稿规则', onclick: () => onClearPart('rules') }),
      ]),
      h('p', { class: 'hint', text: '选题研究、每日简报与改稿规则只存在本机，不进备份、账号包和云端同步。刚收进来、还没点保存的帖子与评论只在浏览器内存里，关闭浏览器就清除。只有你在写稿面板点「采用这一稿」之后，那一稿的文字才按原来的草稿规则保存；已连接云端同步时会一起同步。' }),
    ]);
  }

  function renderPrivacy() {
    const cfg = state.config;
    const rows = Safety.SAFETY_FEATURES.map((f) => h('div', { class: 'row' }, [
      h('div', { class: 'info' }, [
        h('div', { class: 'title', text: f.zh }),
        h('div', { class: 'desc', text: f.desc }),
      ]),
      toggle(cfg.safety[f.key], async (checked, input) => {
        try {
          state.config = await Safety.save({ safety: { [f.key]: checked } });
          setStatus(checked ? `已开启：${f.zh}` : `已关闭：${f.zh}`);
        } catch (e) {
          input.checked = !checked;
          setStatus(`保存失败：${(e && e.message) || e}`, true);
        }
      }),
    ]));

    const locked = h('div', { class: 'row locked' }, [
      h('div', { class: 'info' }, [
        h('div', { class: 'title', text: '通过内部接口代发回复 / 发帖' }),
        h('div', { class: 'desc', text: '上游评论巡检曾可调用 X 内部接口 CreateTweet 批量发送回复。本版本在页面脚本中以构建常量关闭，任何设置都无法开启。' }),
      ]),
      toggle(false, null, true),
    ]);

    async function onClear(scope) {
      const text = scope === 'all'
        ? '清除全部 X Creator OS 数据（账号战略、评估缓存、决策记录、续写记录、选题研究、改稿规则、自动保存的未发布草稿、当日用量）？API Key、ChatGPT 登录与开关设置保留。'
        : '清除所有账号的评估缓存、决策记录、续写记录（续篇草稿与已确认的关联）与选题研究，以及自动保存的未发布草稿？账号战略与改稿规则保留。';
      const synced = (await readRaw([XP.xcosSync.CONN_KEY]))[XP.xcosSync.CONN_KEY];
      const undo = synced
        ? '已连接云端同步：云端和其他电脑上的这些数据也会一起清除。清错了可以在「云端同步 → 历史版本」撤销。'
        : '此操作不可撤销，建议先导出备份。';
      if (!window.confirm(`${text}\n\n${undo}`)) return;
      const removed = await store.clear({ scope });
      await reloadStrategies();
      setStatus(`已清除 ${removed.length} 项数据`);
      render();
    }

    return [
      messagesBlock(),
      h('section', { class: 'card' }, [
        h('h2', { text: 'X Creator OS' }),
        h('p', { class: 'hint', text: '本页的开关对所有账号生效。' }),
        h('div', { class: 'row' }, [
          h('div', { class: 'info' }, [
            h('div', { class: 'title', text: '在 X 页面显示战略徽章与详情面板' }),
            h('div', { class: 'desc', text: '关闭后不注入战略徽章，也不会发出任何 X Creator OS 的 AI 请求。上游 XGuru 功能不受影响。' }),
          ]),
          toggle(cfg.enabled, async (checked, input) => {
            try {
              state.config = await Safety.save({ enabled: checked });
              setStatus(checked ? '已开启' : '已关闭');
            } catch (e) {
              input.checked = !checked;
              setStatus(`保存失败：${(e && e.message) || e}`, true);
            }
          }),
        ]),
        h('div', { class: 'row' }, [
          h('div', { class: 'info' }, [
            h('div', { class: 'title', text: '续写与回看' }),
            h('div', { class: 'desc', text: '在「近期我的爆款」每条旁显示「续写」：选一条自己的帖子，补一个新观点写续篇；发布后由你确认是哪条新帖，再并排回看两条的数据。只有点「请 AI 协助」才调用 AI。关闭后不显示入口、不再写入续写记录，已有记录保留（可用下方按钮清除）。需同时打开上面的总开关。' }),
          ]),
          toggle(!(cfg.growth && cfg.growth.enabled === false), async (checked, input) => {
            try {
              state.config = await Safety.save({ growth: { enabled: checked } });
              setStatus(checked ? '已开启续写与回看' : '已关闭续写与回看');
            } catch (e) {
              input.checked = !checked;
              setStatus(`保存失败：${(e && e.message) || e}`, true);
            }
          }),
        ]),
        h('h3', { text: '本地数据' }),
        h('p', { class: 'hint', text: '数据保存在本机 chrome.storage.local；本插件没有遥测。只有你连接「云端同步」后，才会同步到你自己的服务器。全量备份包含所有账号的战略、评估、决策与续写记录，应用设置，以及面板设置（小精灵设定、时区等）、对标账号与评论区黑名单，可在新电脑或重装后一次导入。不含 API Key 与登录信息，也不含自动保存的未发布草稿（只在本机留 7 天）。只要一个账号时，在「账号战略」或「决策记录」导出账号包。' }),
        h('div', { class: 'notice', text: '更新插件时不要点「移除」：Chrome 会连同本机的全部设置、Key 与草稿一起删除。请用新文件覆盖原来的文件夹，到 chrome://extensions 点这个插件卡片上的「重新加载」（圆形箭头）；或者直接加载新文件夹，会替换旧版本。两种方式都会保留设置，之后刷新 X 页面即可。换电脑或必须移除时，先连接「云端同步」或导出全量备份，装好后再连接或导入。' }),
        h('div', { class: 'btns' }, [
          h('button', { type: 'button', class: 'btn', text: '导出全量备份（JSON）', onclick: onBackup }),
          h('button', { type: 'button', class: 'btn', text: '从备份或账号包导入', onclick: startImport }),
          h('button', { type: 'button', class: 'btn danger', text: '清除评估、决策、续写与草稿', onclick: () => onClear('data') }),
          h('button', { type: 'button', class: 'btn danger', text: '清除全部 X Creator OS 数据', onclick: () => onClear('all') }),
        ]),
      ]),
      opportunityCard(),
      h('section', { class: 'card' }, [
        h('h2', { text: '后端服务' }),
        syncPanel.switchRow(() => go('sync')),
      ]),
      h('section', { class: 'card' }, [
        h('h2', { text: '上游高风险功能' }),
        h('p', { class: 'hint', text: '以下功能来自上游 XGuru，会以你的登录态额外请求 X 内部接口、自动调用 AI 或替你点击发布。为保护个人主账号，默认全部关闭；开启前请确认你理解其行为。' }),
        ...rows,
        locked,
      ]),
    ];
  }

  /* ---------- 决策记录 ---------- */

  async function renderDecisionsAsync(container) {
    // 账号名按原始大小写显示：优先 X 页面上记录的大小写，其次战略配置；都没有时才用小写的存储键
    const names = new Map();
    const offer = (key, name) => {
      if (!key) return;
      const n = DL.displayHandleOf(name);
      const cur = names.get(key);
      if (!cur) names.set(key, n && n.toLowerCase() === key ? n : key);
      else if (n && n.toLowerCase() === key && cur === key && n !== key) names.set(key, n);
    };
    for (const a of await store.listDataAccounts()) offer(a.key, a.displayHandle);
    for (const s of state.strategies) offer(ST.handleKey(s.accountHandle), s.accountHandle);
    const display = (k) => names.get(k) || k;
    const list = [...names.keys()].sort();
    if (!list.length) {
      container.appendChild(h('div', { class: 'notice', text: '还没有任何评估或决策记录。' }));
      return;
    }
    if (!state.logHandle || !list.includes(state.logHandle)) state.logHandle = list[0];
    const data = await store.loadData(state.logHandle);
    const sum = DL.summarize(data);
    const pct = (v) => (v === null ? '—（样本不足）' : `${Math.round(v * 100)}%`);
    const tagLabels = Object.fromEntries(DL.FEEDBACK_TAGS.map((t) => [t.id, t.label]));
    const choiceText = Object.keys(sum.choiceCounts).map((k) => `${CJ.ACTION_LABELS[k] || k} ${sum.choiceCounts[k]}`).join('，') || '—';
    const tagText = Object.keys(sum.tagCounts).map((k) => `${tagLabels[k] || k} ${sum.tagCounts[k]}`).join('，') || '—';

    container.appendChild(h('div', { class: 'grid' }, [
      field('账号', accountSelect(state.logHandle, (v) => { state.logHandle = v; render(); }, list.map((k) => ({ accountHandle: display(k) })))),
    ]));
    container.appendChild(h('table', { class: 'kv' }, [
      h('tr', {}, [h('td', { text: 'AI 评估缓存' }), h('td', { text: `${sum.evaluations} 条（上限 ${DL.MAX_EVALUATIONS}）` })]),
      h('tr', {}, [h('td', { text: '实际选择记录' }), h('td', { text: `${sum.choices} 条：${choiceText}` })]),
      h('tr', {}, [h('td', { text: '采用推荐比例' }), h('td', { text: `${pct(sum.adoptionRate)}（有 AI 推荐的选择 ${sum.withRecommendation} 条）` })]),
      h('tr', {}, [h('td', { text: '人工反馈准确率' }), h('td', { text: `${pct(sum.feedbackAccuracy)}（判断准确 ${sum.feedbackAccurate} · 误判 ${sum.feedbackMisjudged}）` })]),
      h('tr', {}, [h('td', { text: '反馈标签' }), h('td', { text: tagText })]),
    ]));
    container.appendChild(h('p', { class: 'hint', text: '采用比例与准确率只反映你的人工反馈，不代表实际运营效果；账号整体数据变化无法归因到单条回复或单次建议。' }));
    container.appendChild(h('div', { class: 'btns' }, [
      h('button', { type: 'button', class: 'btn', text: '导出账号包', title: '战略（含内容评估设置）、评估缓存、决策记录与续写记录，一个文件', onclick: () => exportAccountPack(state.logHandle, display(state.logHandle)) }),
      h('button', { type: 'button', class: 'btn', text: '导出决策 CSV', disabled: !data.decisions.length, onclick: () => download(`xcos-decisions-${display(state.logHandle)}-${stamp()}.csv`, DL.decisionsToCsv(data.decisions), 'text/csv;charset=utf-8') }),
    ]));
    const recent = data.decisions.slice(-30).reverse();
    if (recent.length) {
      container.appendChild(h('h3', { text: '最近 30 条' }));
      container.appendChild(h('table', { class: 'kv list' }, recent.map((d) => h('tr', {}, [
        h('td', { text: fmtTime(d.createdAt) }),
        h('td', {}, [
          h('a', { href: d.tweetUrl || `https://x.com/i/web/status/${d.tweetId}`, target: '_blank', rel: 'noopener noreferrer', text: d.authorHandle ? `@${d.authorHandle}` : d.tweetId }),
          ` · ${d.kind === 'choice' ? `选择：${CJ.ACTION_LABELS[d.choice] || d.choice}` : `反馈：${d.verdict === 'accurate' ? '判断准确' : '误判'}${d.tags.length ? `（${d.tags.map((t) => tagLabels[t] || t).join('、')}）` : ''}`}`,
          d.overallScore != null ? ` · 战略 ${d.overallScore} · 推荐 ${CJ.ACTION_LABELS[d.recommendedAction] || '—'}` : ' · 无 AI 评估',
        ]),
      ]))));
    }
  }

  function renderDecisions() {
    const container = h('div');
    renderDecisionsAsync(container).catch((e) => container.appendChild(h('div', { class: 'notice', text: `读取失败：${(e && e.message) || e}` })));
    return h('section', { class: 'card' }, [
      h('h2', { text: '决策记录' }),
      h('p', { class: 'hint', text: '记录 AI 推荐、你的实际选择与反馈，用于复盘和校准。这些记录不会触发任何 X 操作。时间线与「热点」里点的 ✓ / ✕ 不在这里：切换到对应账号，在「热点」→「兴趣」查看。' }),
      container,
    ]);
  }

  /* ---------- 页面骨架 ---------- */

  const SECTIONS = [
    { id: 'strategy', label: '账号战略', render: renderStrategy },
    { id: 'evaluation', label: '内容评估', render: renderEvaluation },
    { id: 'ai', label: 'AI 模型', render: renderAi },
    { id: 'sync', label: '云端同步', render: () => syncPanel.view() },
    { id: 'privacy', label: '数据与隐私', render: renderPrivacy },
    { id: 'decisions', label: '决策记录', render: renderDecisions },
  ];

  function renderNav() {
    const nav = document.getElementById('nav');
    nav.textContent = '';
    for (const s of SECTIONS) {
      nav.appendChild(h('button', {
        type: 'button',
        class: state.section === s.id ? 'on' : '',
        text: s.label,
        onclick: () => go(s.id),
      }));
    }
  }

  function go(id) {
    state.section = id;
    state.messages = null;
    if (id !== 'strategy') state.draft = null;
    if (id === 'ai') refreshAiStatus().then(render);
    render();
  }

  /** 云端同步写回本机后，重新读取本页已经读过的内容；正在编辑战略时不动 */
  async function reloadAll() {
    if (state.draft) return;
    await reloadStrategies();
    await refreshAiStatus();
    state.setupHint = await detectSetupHint();
  }

  const syncPanel = SyncPanel.create({ h, field, toggle, setStatus, sendMessage, fmtTime, render, download, stamp, reload: reloadAll });

  function watchSync() {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes[XP.xcosSync.CONN_KEY]) return;
      Promise.all([syncPanel.load(), reloadAll()]).then(() => {
        if (state.section === 'sync' || state.section === 'privacy') render();
      }).catch(() => {});
    });
  }

  function render() {
    renderNav();
    const main = document.getElementById('main');
    main.textContent = '';
    const sec = SECTIONS.find((s) => s.id === state.section) || SECTIONS[0];
    for (const top of [setupHintBlock(), importPreviewBlock()]) if (top) main.appendChild(top);
    const out = sec.render();
    for (const node of [].concat(out)) if (node) main.appendChild(node);
  }

  /**
   * 读取登录标签页的回调网址：标签页跳转到 http://127.0.0.1:<端口>/auth/callback 时（没有程序监听，页面显示无法访问），
   * 把网址与标签页 id 交给后台完成登录。只有授权了 http://127.0.0.1/* 才读得到该地址；其他网站的网址读不到。
   * 放在设置页而不是后台：Chrome 的 tabs.onUpdated 不支持网址过滤，放在后台会让它随用户的每次浏览被唤醒。
   */
  const sentCallbacks = new Set();
  function watchLoginTab() {
    if (typeof chrome === 'undefined' || !chrome.tabs || !chrome.tabs.onUpdated) return;
    chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
      const url = (changeInfo && changeInfo.url) || (tab && (tab.pendingUrl || tab.url)) || '';
      if (!/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback\?/.test(url) || sentCallbacks.has(url)) return;
      const cg = state.aiStatus && state.aiStatus.chatgpt;
      if (cg && cg.pending === false && cg.signedIn) return;
      sentCallbacks.add(url);
      sendMessage({ type: 'xcos:chatgpt-finish', url, tabId }).then(async (res) => {
        if (res && res.code === 'not_callback') return;
        await refreshAiStatus();
        if (res && res.ok) setStatus(res.planUsage ? '登录成功' : '已登录，但没有授权使用 ChatGPT 订阅额度', !res.planUsage);
        else if (res && res.code !== 'no_pending' && res.code !== 'busy') setStatus(`登录未完成：${res.error || res.code}`, true);
        if (state.section === 'ai') render();
      });
    });
  }

  /** 登录完成或状态变化后，刷新「AI 模型」页的登录状态（只比较状态标记，不读取令牌） */
  function watchChatgptState() {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.onChanged) return;
    const keys = ['xcos:chatgptTokens', 'xcos:chatgptPending', 'xcos:chatgptState', 'xcos:chatgpt', 'xcos:chatgptSaved'];
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'session' && area !== 'local') return;
      if (!keys.some((k) => Object.prototype.hasOwnProperty.call(changes, k))) return;
      if (state.section !== 'ai') return;
      const before = JSON.stringify(state.aiStatus && state.aiStatus.chatgpt);
      refreshAiStatus().then(() => {
        if (JSON.stringify(state.aiStatus && state.aiStatus.chatgpt) !== before) render();
      });
    });
  }

  async function boot() {
    if (!Safety || !ST || !CJ || !DL || !store) {
      setStatus('核心模块未加载', true);
      return;
    }
    const hash = String(location.hash || '').replace(/^#/, '');
    if (SECTIONS.some((s) => s.id === hash)) state.section = hash;
    else if (hash === 'opportunity') state.section = 'privacy'; // 选题工作台的卡片在这一栏
    state.config = await Safety.load();
    Safety.onChange((cfg) => { state.config = cfg; });
    watchChatgptState();
    watchLoginTab();
    watchSync();
    await syncPanel.load();
    await reloadStrategies();
    await refreshAiStatus();
    await refreshFxGranted();
    await loadOppAccounts();
    state.setupHint = await detectSetupHint();
    render();
    if (hash === 'opportunity') document.getElementById('opportunity').scrollIntoView();
  }

  boot().catch((e) => setStatus(`加载失败：${(e && e.message) || e}`, true));
})();
