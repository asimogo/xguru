/*
 * X Creator OS 设置页 · 云端同步（docs/ARCHITECTURE.md §7.15）：连接、状态、同步 API Key 的开关、历史版本。
 * 同步本身在后台进行（core/xcos-sync.js），这里只发消息、显示结果。连接码只在本页生成与显示，不发到任何地方。
 */
(function (root) {
  'use strict';

  const X = root.XP.xcosSync;
  const Items = root.XP.xcosSyncItems;
  const Safety = root.XP.safety;

  const WHAT = '设置、写作分身与风格卡、对标账号、黑名单、账号战略、评估与决策记录、续写记录、未发布的草稿、数据统计';

  /** ui：options.js 的 DOM 工具与刷新函数 */
  function create(ui) {
    const { h, field, toggle, setStatus, sendMessage, fmtTime, render, download, stamp } = ui;
    const st = { conn: null, busy: '', code: '', name: '', ask: null, made: null, message: null, history: null };
    const op = (name, more) => sendMessage(Object.assign({ type: 'xcos:sync', op: name }, more));

    async function load() {
      st.conn = ((await chrome.storage.local.get(X.CONN_KEY)) || {})[X.CONN_KEY] || null;
      if (!st.name) {
        const p = navigator.userAgentData && navigator.userAgentData.platform;
        st.name = p || (/Mac/.test(navigator.platform) ? 'macOS' : navigator.platform) || '';
      }
    }

    async function run(label, fn) {
      if (st.busy) return;
      st.busy = label;
      st.message = null;
      render();
      try {
        await fn();
      } catch (e) {
        setStatus((e && e.message) || String(e), true);
      }
      st.busy = '';
      await load();
      render();
    }

    async function copy(text, done) {
      try {
        await navigator.clipboard.writeText(text);
        setStatus(done);
      } catch (e) {
        setStatus('复制失败，请手动选中复制', true);
      }
    }

    /** 只存成这台电脑上的一个文本文件，不发到任何地方。Chrome 可能先问存到哪里，所以请用户自己确认一下 */
    function saveCode(code, url) {
      const file = X.codeFile(code, url, stamp());
      download(file.name, file.text, 'text/plain;charset=utf-8');
      setStatus(`正在下载「${file.name}」，请确认已存好，不要发给别人`);
    }

    /* ---------- 连接 ---------- */

    function onConnect(prefer) {
      const parsed = X.parseCode(st.code);
      if (!parsed) {
        setStatus('连接码不完整或格式不对，请整段复制', true);
        return;
      }
      // permissions.request 必须在用户点击的同步阶段调用；只请求这一个域名
      const grant = chrome.permissions.request({ origins: [`${new URL(parsed.url).origin}/*`] });
      run('正在连接…', async () => {
        if (!(await grant)) {
          setStatus('没有授权访问这个域名，无法连接', true);
          return;
        }
        const res = await op('connect', { code: st.code, name: st.name, prefer });
        if (res.code === 'choose') {
          st.ask = res;
          return;
        }
        if (!res.ok) {
          setStatus(res.error || '连接失败', true);
          if (!res.connected) return;
        }
        st.ask = null;
        st.code = '';
        st.made = null;
        if (res.ok) st.message = await summary(res);
        setStatus(res.ok ? '已连接' : res.error, !res.ok);
        await ui.reload();
      });
    }

    async function summary(res) {
      const lines = [`已连接：收到云端 ${res.pulled} 项，送出本机 ${res.pushed} 项。已打开的 X 页面会自动更新。`];
      const risky = Safety.SAFETY_FEATURES.filter((f) => (res.risky || []).includes(f.key)).map((f) => f.zh);
      if (risky.length) lines.push(`随设置一起打开了这些上游高风险功能：${risky.join('、')}。不需要的可在「数据与隐私」关闭。`);
      const ai = await sendMessage({ type: 'xcos:ai-status' });
      if (ai && ai.baseOrigin && (!ai.hasKey || !ai.permissionGranted)) {
        lines.push(`AI 接口 ${ai.baseOrigin} 在这台电脑上还不能用：到「AI 模型」${ai.hasKey ? '' : '填写 Key 并'}点「保存并授权」。`);
      }
      return lines;
    }

    function connectCard() {
      const code = h('input', { type: 'password', value: st.code, autocomplete: 'off', spellcheck: 'false', placeholder: 'xcsync1.…', 'data-sync-code': '' });
      code.addEventListener('input', () => { st.code = code.value; });
      const name = h('input', { type: 'text', value: st.name, maxlength: '40', 'data-sync-name': '' });
      name.addEventListener('input', () => { st.name = name.value; });
      return h('section', { class: 'card', 'data-sync': 'off' }, [
        h('h2', { text: '云端同步' }),
        h('p', { class: 'hint', text: `把${WHAT}同步到你自己的服务器。换电脑或重装插件后，填一次连接码就全部回来。数据仍以本机为准：服务器关机或断网时照常使用，恢复后自动补送。` }),
        h('div', { class: 'grid' }, [
          field('连接码', code, { hint: '在第一台电脑上生成，保存在你的密码管理器，或下载的「XGuru-连接码」文件里' }),
          field('这台电脑的名称', name, { hint: '显示在历史版本里，用来分辨是哪台电脑改的' }),
        ]),
        st.ask ? askBlock() : h('div', { class: 'btns' }, [h('button', { type: 'button', class: 'btn pri', text: st.busy || '连接', disabled: Boolean(st.busy), onclick: () => onConnect() })]),
      ]);
    }

    function askBlock() {
      const { diffs, cloud } = st.ask;
      const shown = diffs.slice(0, 6).join('、');
      return h('div', { class: 'notice', 'data-sync-ask': '' }, [
        h('div', { text: `这台电脑和云端都有内容，其中 ${diffs.length} 项不一样：${shown}${diffs.length > 6 ? ' 等' : ''}。云端最近一次改动在 ${fmtTime(cloud.at)}（${cloud.device}）。` }),
        h('div', { text: '这几项以哪边为准？只有一边有的内容两边都会保留，评估与决策这类记录会合在一起。' }),
        h('div', { class: 'btns' }, [
          h('button', { type: 'button', class: 'btn pri', text: '以云端为准', disabled: Boolean(st.busy), onclick: () => onConnect('cloud') }),
          h('button', { type: 'button', class: 'btn', text: '以这台电脑为准', disabled: Boolean(st.busy), onclick: () => onConnect('local') }),
          h('button', { type: 'button', class: 'btn', text: '先不连接', onclick: () => { st.ask = null; render(); } }),
        ]),
      ]);
    }

    function makeCard() {
      const url = h('input', { type: 'text', placeholder: 'https://sync.你的域名', value: st.made ? st.made.url : '', 'data-sync-url': '' });
      const line = st.made && `SYNC_TOKEN_HASH=${st.made.tokenHash}`;
      const shown = (value, name) => h('input', { type: 'text', readonly: true, value, [name]: '', onfocus: (e) => e.target.select() });
      return h('section', { class: 'card', 'data-sync-make': '' }, [
        h('h2', { text: '还没有连接码？' }),
        h('p', { class: 'hint', text: '需要先在 NAS 或自己的服务器上运行同步服务（仓库里的 sync-server，附安装说明）。每个服务器只要生成一次；其他电脑用同一个连接码。' }),
        h('div', { class: 'grid' }, [field('同步服务的地址', url)]),
        h('div', { class: 'btns' }, [h('button', {
          type: 'button', class: 'btn', text: '生成连接码', onclick: async () => {
            const made = await X.newCode(url.value);
            if (!made) {
              setStatus('地址无效：要以 https:// 开头', true);
              return;
            }
            st.made = made;
            render();
          },
        })]),
        st.made ? h('div', { class: 'sync-made' }, [
          h('div', { class: 'grid' }, [
            field('1. 连接码：存进密码管理器，不要发给别人', shown(st.made.code, 'data-sync-made'), { wide: true }),
            field('2. 填进服务器 .env 的这一行：只用来核对，拿到它的人也连不进来', shown(line, 'data-sync-hash'), { wide: true }),
          ]),
          h('div', { class: 'btns' }, [
            h('button', { type: 'button', class: 'btn pri', text: '复制连接码', onclick: () => copy(st.made.code, '已复制连接码') }),
            h('button', { type: 'button', class: 'btn', text: '下载连接码', title: '存成一个文本文件', onclick: () => saveCode(st.made.code, st.made.url) }),
            h('button', { type: 'button', class: 'btn', text: '复制 .env 那一行', onclick: () => copy(line, '已复制') }),
            h('button', { type: 'button', class: 'btn', text: '填到上面的连接码', onclick: () => { st.code = st.made.code; render(); } }),
          ]),
          h('p', { class: 'hint', text: '离开本页后不再显示，先下载或复制存好。服务启动后，在上面点「连接」。' }),
        ]) : null,
      ]);
    }

    /* ---------- 已连接 ---------- */

    function onDisconnect() {
      if (!window.confirm('断开这台电脑？\n\n本机和云端的数据都保留，只是不再同步。之后要再连接，需要连接码：还没有保存的话，先点「下载连接码」或「复制连接码」。')) {
        render();
        return;
      }
      run('正在断开…', async () => {
        await op('disconnect');
        // 不再需要这个域名的授权；AI 接口在同一个域名时保留
        const origin = new URL(st.conn.url).origin;
        const ai = await sendMessage({ type: 'xcos:ai-status' });
        if (!ai || ai.baseOrigin !== origin) await chrome.permissions.remove({ origins: [`${origin}/*`] }).catch(() => {});
        st.history = null;
        setStatus('已断开');
      });
    }

    function onKeys(on) {
      const text = '把本机的 API Key 用连接码加密后一起同步？\n\n服务器上只有密文；拿到连接码的人才能解开。其他已连接的电脑会换成这一个 Key。';
      if (on && !window.confirm(text)) {
        render();
        return;
      }
      run('正在同步…', async () => {
        const res = await op('keys', { on });
        setStatus(res.ok ? (on ? '已打开：Key 会加密同步' : '已关闭：云端的 Key 已删除，各台电脑上的保留') : res.error, !res.ok);
      });
    }

    function statusCard() {
      const c = st.conn;
      return h('section', { class: 'card', 'data-sync': c.error ? 'error' : 'on' }, [
        h('h2', { text: '云端同步' }),
        c.error ? h('div', { class: 'notice err-notice', text: `${c.error}。上次尝试：${fmtTime(c.errorAt)}` }) : null,
        h('table', { class: 'kv' }, [
          h('tr', {}, [h('td', { text: '服务器' }), h('td', { text: c.url })]),
          h('tr', {}, [h('td', { text: '这台电脑' }), h('td', { text: c.deviceName || '—' })]),
          h('tr', {}, [h('td', { text: '上次同步' }), h('td', { text: fmtTime(c.lastSyncAt) })]),
          h('tr', {}, [h('td', { text: '等待送出' }), h('td', { text: c.pending ? `${c.pending} 项` : '没有' })]),
        ]),
        h('p', { class: 'hint', text: `改动几秒内送出；数据统计每半小时送一次。打开或切回 X 页面时会读取其他电脑的改动。同步的内容：${WHAT}。不同步：ChatGPT 登录、XGuru Pro 令牌、当日 AI 用量、面板位置。` }),
        h('div', { class: 'btns' }, [
          h('button', { type: 'button', class: 'btn pri', text: st.busy || '立即同步', disabled: Boolean(st.busy), onclick: () => run('正在同步…', async () => {
            const res = await op('now');
            setStatus(res.ok ? `已同步：收到 ${res.pulled} 项，送出 ${res.pushed} 项` : res.error, !res.ok);
          }) }),
          h('button', { type: 'button', class: 'btn', text: '复制连接码', title: '在另一台电脑上填写', onclick: async () => {
            const res = await op('code');
            if (res.ok) copy(res.code, '已复制连接码。它等于数据的钥匙，不要发给别人');
          } }),
          h('button', { type: 'button', class: 'btn', text: '下载连接码', title: '存成一个文本文件，重装或换电脑时用', onclick: async () => {
            const res = await op('code');
            if (res.ok) saveCode(res.code, st.conn.url);
            else setStatus(res.error, true);
          } }),
          h('button', { type: 'button', class: 'btn danger', text: '断开', disabled: Boolean(st.busy), onclick: onDisconnect }),
        ]),
        h('div', { class: 'row' }, [
          h('div', { class: 'info' }, [
            h('div', { class: 'title', text: '同时同步 API Key' }),
            h('div', { class: 'desc', text: '默认关闭，每台电脑各自填写。打开后，Key 先用连接码加密再送出，服务器上只有密文。' }),
          ]),
          toggle(c.keys, onKeys, Boolean(st.busy)),
        ]),
      ]);
    }

    /* ---------- 历史版本 ---------- */

    async function loadHistory(more) {
      const old = more && st.history ? st.history.entries : [];
      const res = await op('history', { before: old.length ? old[old.length - 1].id : 0 });
      if (!res.ok) {
        setStatus(res.error, true);
        return;
      }
      st.history = { entries: old.concat(res.entries), more: res.entries.length >= 300 };
    }

    /** 文字设置改之前的开头；其他内容是结构化数据，不显示 */
    function previewOf(entry) {
      const p = String(entry.preview || '');
      if (p[0] !== '"') return '';
      return p.slice(1).replace(/"$/, '').replace(/\\n/g, ' ').replace(/\\(.)/g, '$1').slice(0, 80);
    }

    function batches() {
      const map = new Map();
      for (const e of st.history.entries) {
        if (!map.has(e.batch)) map.set(e.batch, []);
        map.get(e.batch).push(e);
      }
      return [...map.values()];
    }

    function historyRow(list) {
      // 用户自己写的排前面，跟着变的计数之类排后面
      const sorted = list.slice().sort((a, b) => Number(Items.kindOf(b.key) === 'note') - Number(Items.kindOf(a.key) === 'note'));
      const names = (del) => [...new Set(sorted.filter((e) => e.wasDelete === del).map((e) => Items.labelOf(e.key)))];
      const say = (word, all) => (all.length ? `${word}：${all.slice(0, 5).join('、')}${all.length > 5 ? ` 等 ${all.length} 种` : ''}` : '');
      const text = [say('删除', names(true)), say('修改', names(false))].filter(Boolean).join('；');
      const old = list.length === 1 ? previewOf(list[0]) : '';
      return h('tr', { 'data-sync-batch': String(list[0].batch) }, [
        h('td', { text: fmtTime(list[0].replacedAt) }),
        h('td', {}, [
          h('div', { text: `${text}（${list[0].replacedBy}）` }),
          old ? h('div', { class: 'hint', text: `原来是：${old}` }) : null,
        ]),
        h('td', {}, [h('button', { type: 'button', class: 'btn', text: '撤销', disabled: Boolean(st.busy), onclick: () => {
          if (!window.confirm(`撤销这次改动，把 ${list.length} 项恢复成改动之前的内容？\n\n所有已连接的电脑都会跟着恢复。现在的内容会留在历史里，可以再撤销回来。`)) return;
          run('正在恢复…', async () => {
            const res = await op('restore', { ids: list.map((e) => e.id) });
            setStatus(res.ok ? (res.restored ? `已恢复 ${res.restored} 项` : '现在的内容和那时一样，不用恢复') : res.error, !res.ok);
            await loadHistory();
            await ui.reload();
          });
        } })]),
      ]);
    }

    function historyCard() {
      const list = st.history ? batches() : [];
      return h('section', { class: 'card', 'data-sync-history': '' }, [
        h('h2', { text: '历史版本' }),
        h('p', { class: 'hint', text: '改掉或删掉的设置、分身、战略等会留下旧版本：每一项最多 30 份、180 天。评估、草稿与统计只在删除时留。' }),
        st.history && list.length ? h('table', { class: 'kv list sync-history' }, list.map(historyRow)) : null,
        st.history && !list.length ? h('div', { class: 'desc', text: '还没有旧版本。' }) : null,
        !st.history || st.history.more ? h('div', { class: 'btns' }, [h('button', {
          type: 'button', class: 'btn', text: st.history ? '更早的' : '查看历史版本', disabled: Boolean(st.busy), onclick: () => run('正在读取…', () => loadHistory(Boolean(st.history))),
        })]) : null,
      ]);
    }

    function view() {
      const done = st.message ? h('div', { class: 'notice ok', 'data-sync-message': '' }, st.message.map((t) => h('div', { text: t }))) : null;
      return st.conn ? [done, statusCard(), historyCard()] : [connectCard(), makeCard()];
    }

    /** 「数据与隐私」里的开关，代替上游的「连接 XGuru Pro 云服务」。open：去「云端同步」填连接码 */
    function switchRow(open) {
      const c = st.conn;
      const now = !c ? '' : `已连接 ${c.url}，${c.error ? '暂时连不上，改动记在本机' : `上次同步 ${fmtTime(c.lastSyncAt)}`}。`;
      return h('div', { class: 'row', 'data-sync-switch': c ? 'on' : 'off' }, [
        h('div', { class: 'info' }, [
          h('div', { class: 'title', text: '连接我自己的后端服务' }),
          h('div', { class: 'desc', text: `${now}把设置、分身、战略与草稿同步到你自己的服务器，换电脑或重装后恢复。代替上游的「连接 XGuru Pro 云服务」：本版本不会向 xguru.org 发送任何请求。` }),
        ]),
        toggle(Boolean(c), (on) => (on ? open() : onDisconnect()), Boolean(st.busy)),
      ]);
    }

    return { load, view, switchRow };
  }

  root.XP.syncPanel = { create };
})(window);
