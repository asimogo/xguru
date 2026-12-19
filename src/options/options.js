/*
 * X Creator OS 扩展设置页（运行在扩展自身源，不在 x.com 页面内）。
 * 所有界面用 DOM API 构建，用户数据一律通过 textContent / value 写入，不拼接 HTML。
 * 分区：账号战略、内容评估、AI 模型、数据与隐私、决策记录。
 */
(function () {
  'use strict';

  const XP = window.XP || {};
  const Safety = XP.safety;
  const ST = XP.strategy;
  const CJ = XP.contentJudge;
  const DL = XP.decisionLog;
  const XS = XP.xcosStore;
  const store = XS && typeof chrome !== 'undefined' && chrome.storage ? XS.createStore(chrome.storage.local) : null;

  const state = {
    section: 'strategy',
    config: null,
    strategies: [],
    selected: '',
    draft: null,
    draftIsNew: false,
    messages: null,
    aiStatus: null,
    hasKey: false,
    modelList: null, // { origin, at, models: [{ id, created, ownedBy }] }，只在本页内存中保留
    logHandle: '',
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

  function pickFile(accept) {
    return new Promise((resolve) => {
      const input = h('input', { type: 'file', accept: accept || 'application/json,.json' });
      input.addEventListener('change', () => {
        const f = input.files && input.files[0];
        if (!f) { resolve(null); return; }
        if (f.size > 2 * 1024 * 1024) { setStatus('文件过大（上限 2MB）', true); resolve(null); return; }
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
        field('主要内容语言', primary),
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

  async function importFromFile() {
    const text = await pickFile();
    if (text === null) return;
    const res = ST.importStrategies(text);
    let saved = 0;
    for (const item of res.items) {
      const k = ST.handleKey(item.accountHandle);
      if (state.strategies.some((s) => ST.handleKey(s.accountHandle) === k) && !window.confirm(`@${item.accountHandle} 已有战略配置，确定覆盖？`)) continue;
      const r = await store.saveStrategy(item);
      if (r.ok) saved++;
      else res.errors.push(...r.errors.map((e) => `@${item.accountHandle}：${e}`));
    }
    await reloadStrategies();
    state.messages = { ok: saved ? `已导入 ${saved} 个账号战略` : '', errors: res.errors, warnings: res.warnings };
    setStatus(saved ? `已导入 ${saved} 个账号战略` : '没有导入任何战略', !saved);
    render();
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
          h('button', { type: 'button', class: 'btn', text: '导出', onclick: () => download(`xcos-strategy-${s.accountHandle}-${stamp()}.json`, ST.exportStrategies([s])) }),
          h('button', { type: 'button', class: 'btn danger', text: '删除', onclick: () => removeStrategy(s) }),
        ]),
      ]);
    });
    const noExcluded = state.strategies.filter((s) => !s.excludedDomains.length).map((s) => `@${s.accountHandle}`);
    return [
      messagesBlock(),
      h('section', { class: 'card' }, [
        h('h2', { text: '账号战略' }),
        h('p', { class: 'hint', text: '每个 X 账号一份独立战略，按当前登录的账号自动切换。不同账号的战略、评估缓存与决策记录互不混用。' }),
        state.strategies.length ? h('div', {}, rows) : h('div', { class: 'notice', text: '还没有任何账号战略。没有战略时，X 页面上的徽章只显示「战略 未配置」。' }),
        noExcluded.length ? h('div', { class: 'notice', text: `${noExcluded.join('、')} 尚未设置「禁止参与的领域」：初筛不会因领域直接降级。任务书未给出该清单，请按需补充。` }) : null,
        h('div', { class: 'btns' }, [
          h('button', { type: 'button', class: 'btn pri', text: '从觀筑先生预设创建', onclick: createFromPreset }),
          h('button', { type: 'button', class: 'btn', text: '新建空白战略', onclick: () => { state.draft = ST.createEmptyStrategy(''); state.draftIsNew = true; state.messages = null; render(); } }),
          h('button', { type: 'button', class: 'btn', text: '导入 JSON', onclick: importFromFile }),
          h('button', { type: 'button', class: 'btn', text: '导出全部', disabled: !state.strategies.length, onclick: () => download(`xcos-strategies-${stamp()}.json`, ST.exportStrategies(state.strategies)) }),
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
      if (ai.mode === 'manual') return '当前为手动转交模式，不调用 API';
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
    };
    const learned = st.compat && typeof st.compat === 'object' ? st.compat : {};
    const learnedItems = Object.keys(COMPAT_LABELS).filter((k) => learned[k] !== undefined).map((k) => COMPAT_LABELS[k](learned[k]));
    const defaults = st.defaultCompat && st.defaultCompat.tokenParam ? `该服务商的默认：输出上限参数用 ${st.defaultCompat.tokenParam}。` : '';

    const usage = st.usage || {};
    const manual = ai.mode === 'manual';
    const statusPills = [
      h('span', { class: `pill ${ai.enabled ? 'ok' : ''}`, text: ai.enabled ? 'AI 辅助已开启' : 'AI 辅助已关闭' }),
      h('span', { class: 'pill ok', text: manual ? '手动转交模式' : 'API 模式' }),
    ].concat(manual ? [] : [
      h('span', { class: `pill ${st.configured ? 'ok' : 'warn'}`, text: st.configured ? '已配置模型' : '未配置模型' }),
      h('span', { class: `pill ${state.hasKey ? 'ok' : 'warn'}`, text: state.hasKey ? '已保存 Key' : '未保存 Key' }),
      h('span', { class: `pill ${st.permissionGranted ? 'ok' : 'warn'}`, text: st.permissionGranted ? '已授权域名' : '未授权域名' }),
    ]);

    const MODES = [
      ['api', 'API（自带 Key）', '在推文面板点「分析价值」后，由扩展后台调用你配置的 OpenAI 兼容 API；按服务商的 token 价格计费。'],
      ['manual', '手动转交（用 ChatGPT 订阅）', '在推文面板复制提示词，你自己粘贴到 ChatGPT 等聊天工具，再把回复粘贴回来。扩展不发任何 AI 请求，不需要 API Key，也不占每日调用预算。'],
    ];
    const modeChoices = h('div', { class: 'stages' }, MODES.map(([v, title, desc]) => {
      const input = h('input', { type: 'radio', name: 'xcos-ai-mode', value: v, checked: ai.mode === v });
      input.addEventListener('change', async () => {
        if (!input.checked) return;
        try {
          state.config = await Safety.save({ ai: { mode: v } });
          await refreshAiStatus();
          setStatus(v === 'manual' ? '已切换为手动转交：不会调用 API' : '已切换为 API 模式');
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

    return [
      h('section', { class: 'card' }, [
        h('h2', { text: 'AI 模型' }),
        h('p', { class: 'hint', text: '两种调用方式：用你自己的 OpenAI 兼容 API（自带 Key），或手动转交到 ChatGPT 等聊天工具（不需要 Key）。本插件不内置任何模型、价格或可用性信息；X Creator OS 的新功能不使用 X Grok，也不连接 XGuru Pro。' }),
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
          h('button', { type: 'button', class: 'btn', text: '测试连接（计 1 次）', disabled: !ai.enabled || manual, onclick: onTest }),
          h('button', { type: 'button', class: 'btn danger', text: '清除 Key', disabled: !state.hasKey, onclick: onClearKey }),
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
          : '只有你在推文详情面板点击「分析价值」时才会发送，且只发送：' }),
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

    async function onBackup() {
      const backup = await store.exportBackup();
      download(`xcos-backup-${stamp()}.json`, JSON.stringify(backup, null, 2));
      setStatus('已导出本地备份（不含 API Key）');
    }

    async function onClear(scope) {
      const text = scope === 'all'
        ? '清除全部 X Creator OS 数据（账号战略、评估缓存、决策记录、当日用量）？API Key 与开关设置保留。此操作不可撤销，建议先导出备份。'
        : '清除所有账号的评估缓存与决策记录？账号战略保留。此操作不可撤销，建议先导出备份。';
      if (!window.confirm(text)) return;
      const removed = await store.clear({ scope });
      await reloadStrategies();
      setStatus(`已清除 ${removed.length} 项数据`);
      render();
    }

    return [
      h('section', { class: 'card' }, [
        h('h2', { text: 'X Creator OS' }),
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
        h('h3', { text: '本地数据' }),
        h('p', { class: 'hint', text: '所有数据只保存在本机 chrome.storage.local；本插件没有遥测，不上传运营数据。' }),
        h('div', { class: 'btns' }, [
          h('button', { type: 'button', class: 'btn', text: '导出备份（JSON）', onclick: onBackup }),
          h('button', { type: 'button', class: 'btn danger', text: '清除评估与决策记录', onclick: () => onClear('data') }),
          h('button', { type: 'button', class: 'btn danger', text: '清除全部 X Creator OS 数据', onclick: () => onClear('all') }),
        ]),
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
    const strategy = await store.loadStrategy(state.logHandle);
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
      h('button', { type: 'button', class: 'btn', text: '导出 JSON（含战略与评估）', onclick: () => download(`xcos-decisions-${display(state.logHandle)}-${stamp()}.json`, JSON.stringify(DL.exportData(data, strategy), null, 2)) }),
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
      h('p', { class: 'hint', text: '记录 AI 推荐、你的实际选择与反馈，用于复盘和校准。这些记录不会触发任何 X 操作。' }),
      container,
    ]);
  }

  /* ---------- 页面骨架 ---------- */

  const SECTIONS = [
    { id: 'strategy', label: '账号战略', render: renderStrategy },
    { id: 'evaluation', label: '内容评估', render: renderEvaluation },
    { id: 'ai', label: 'AI 模型', render: renderAi },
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
        onclick: () => {
          state.section = s.id;
          state.messages = null;
          if (s.id !== 'strategy') state.draft = null;
          if (s.id === 'ai') refreshAiStatus().then(render);
          render();
        },
      }));
    }
  }

  function render() {
    renderNav();
    const main = document.getElementById('main');
    main.textContent = '';
    const sec = SECTIONS.find((s) => s.id === state.section) || SECTIONS[0];
    const out = sec.render();
    for (const node of [].concat(out)) if (node) main.appendChild(node);
  }

  async function boot() {
    if (!Safety || !ST || !CJ || !DL || !store) {
      setStatus('核心模块未加载', true);
      return;
    }
    const hash = String(location.hash || '').replace(/^#/, '');
    if (SECTIONS.some((s) => s.id === hash)) state.section = hash;
    state.config = await Safety.load();
    Safety.onChange((cfg) => { state.config = cfg; });
    await reloadStrategies();
    await refreshAiStatus();
    render();
  }

  boot().catch((e) => setStatus(`加载失败：${(e && e.message) || e}`, true));
})();
