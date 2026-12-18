/*
 * X Creator OS 扩展设置页（运行在扩展自身源，不在 x.com 页面内）。
 * 所有界面用 DOM API 构建，用户数据一律通过 textContent / value 写入，不拼接 HTML。
 */
(function () {
  'use strict';

  const XP = window.XP || {};
  const Safety = XP.safety;

  const state = {
    section: 'privacy',
    config: null,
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
    if (text && !isErr) statusTimer = setTimeout(() => { el.textContent = ''; }, 2600);
  }

  function toggle(checked, onChange, disabled) {
    const input = h('input', { type: 'checkbox', checked: !!checked, disabled: !!disabled });
    if (typeof onChange === 'function') input.addEventListener('change', () => onChange(input.checked, input));
    return h('label', { class: 'switch' }, [input, h('span')]);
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

    return h('section', { class: 'card' }, [
      h('h2', { text: '上游高风险功能' }),
      h('p', { class: 'hint', text: '以下功能来自上游 XGuru，会以你的登录态额外请求 X 内部接口、自动调用 AI 或替你点击发布。为保护个人主账号，默认全部关闭；开启前请确认你理解其行为。' }),
      ...rows,
      locked,
    ]);
  }

  /* ---------- 页面骨架 ---------- */

  const SECTIONS = [
    { id: 'privacy', label: '数据与隐私', render: renderPrivacy },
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
    for (const node of [].concat(out)) main.appendChild(node);
  }

  async function boot() {
    if (!Safety) {
      setStatus('安全策略模块未加载', true);
      return;
    }
    state.config = await Safety.load();
    Safety.onChange((cfg) => { state.config = cfg; });
    render();
  }

  boot().catch((e) => setStatus(`加载失败：${(e && e.message) || e}`, true));
})();
