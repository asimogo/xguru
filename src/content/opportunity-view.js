/*
 * 选题研究的画面（docs/ARCHITECTURE.md §7.25）：只把 opportunity.js 给的数据拼成 HTML，不读存储、不联网、不改状态。
 *  - board()：选题工作台（src/workbench/）的四块：顶栏、左边的列表、右边的内容、底部提示；
 *  - 其余：X 页面上的小入口与写稿面板里的材料，由 view.js 与 growth-view.js 调用；功能关闭时一个字符也不输出。
 *
 * 勾选项用 role=checkbox 的按钮，不用 input：侧边栏里有输入框获得焦点时不会重绘。按钮带 data-opp-key，重绘后据此放回焦点。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const FX = () => (isNode ? require('../core/xcos-fx.js') : root.XP && root.XP.xcosFx);
  const OP = () => (isNode ? require('../core/xcos-opportunity.js') : root.XP && root.XP.opportunity);

  /* ---------- 英文界面：核心模块只写中文，这里按原句换成英文 ---------- */

  const EN = {
    '地点不同': 'different places', '你拆开的': 'split by you', '来源相同，没有新数字': 'Same origin, no new figures', '作者自述的一手记录': 'The author’s own record', '来源不同，带来新的具体信息': 'A different origin with new specifics', '来源相同，多写了具体信息': 'Same origin, more specifics',
    '看不出信息从哪里来': 'Origin is not clear', '正文在否认或更正': 'The text denies or corrects it', '只有线索，还没有能定位的原始依据': 'Only leads so far, no traceable original', '还没有关联证据': 'No evidence linked yet', '已被新版说法修订': 'Revised by a newer statement', '你核对过证据与适用范围': 'You checked the evidence and scope',
    '确认之后，证据、范围或同口径的数字有变化': 'Evidence, scope or a matching figure changed after you confirmed', '有材料支持，也有材料反驳': 'Some material supports it, some refutes it', '有能定位的摘录，还没有人工确认适用范围': 'Has a traceable excerpt; scope not confirmed yet',
    '可留研究笔记或写成问题，不能写成肯定结论': 'Fine as a note or a question, not as a fact', '按来源转述，还没有人工核对适用范围': 'Attribute it to the source; scope not checked', '两边都列出来，先核实，不按热度挑': 'List both sides and verify; do not pick the popular one', '可按已核对的范围写入，保留出处': 'Usable within the checked scope, with the source', '依据变了，复查之前不能使用': 'The basis changed. Recheck before using',
    '本地规则拦截了这条帖子': 'Local rules block this post', '你已经选了跳过': 'You already chose Skip', '原评估建议跳过': 'The evaluation says skip', '原评估要求先核实': 'The evaluation says verify first',
    '不必重复回答，可引用出处': 'Already answered; cite the source', '先看完整对话，确认作者有没有答过': 'Read the full conversation to see whether the author answered', '找一手材料或亲自核对后回答': 'Find first-hand material or check it yourself, then answer', 'AI 整理的问题，回答前自己核对。': 'Suggested by AI. Check before answering.',
    '选一种增量：新数据、新证据、亲测、专业判断、计算、应用场景、工具清单、反例或订正': 'Pick what you add', '写一句读者看完能多知道什么': 'Write what readers will learn', '这句话已读材料里已经有了，换词或翻译不算增量': 'The material already says this; rewording or translating adds nothing', '亲测要有你自己的记录：日期、做法、结果': 'A first-hand test needs your own record: date, method, result', '关联一条证据，或填入你自己的材料': 'Link evidence or add your own material', '写明判断的依据': 'Say what the judgment rests on',
    '用你自己的步骤、结果与失败记录，给出可以照做的过程。': 'Give a process readers can follow, from your own steps, results and failures.', '核对每一步的日期与条件，缺的写成【待核实】。': 'Check the date and conditions of each step; mark gaps 【待核实】.', '把两份材料的日期、范围与原文并排，说明分歧在哪里。': 'Put the dates, scope and wording side by side and show where they differ.', '找到原始公告，确认是否为修订，再写结论。': 'Find the original notice and see whether it is a revision before concluding.', '原始公告与修订日期': 'the original notice and revision date', '附上两处原文与日期。': 'Attach both originals with dates.', '用你自己的记录补充原帖没有的结果或条件。': 'Add a result or condition the post lacks, from your own record.', '写明日期、条件与样本。': 'State the date, conditions and sample.', '一条独立来源或你自己的记录': 'an independent source or your own record', '读者还没得到回答的具体问题': 'a specific question readers still have',
    '触发条件相同，但一条要求写、一条要求不写': 'Same trigger, but one says do and the other says don’t', '哪里不对': 'What is wrong', '能否补一个案例': 'Asks for an example', '漏了什么数据': 'Missing data', '还想知道什么': 'Wants to know', '核对你的记录是否答得上这个问题': 'check that your record answers it', '核对你的记录里有没有日期、做法与结果': 'check that your record has the date, steps and result', '你经历过的一次：日期、做法、结果与失败': 'one case of your own: date, steps, result and what failed', '你自己的记录或能定位的出处': 'your own record or a traceable source', '原说法、改动与依据': 'the original wording, the change and its basis', '把你的记录整理成可以照做的步骤清单': 'Turn your record into steps readers can follow', '每一步的条件与失败情况': 'conditions and failures for each step', '日期、条件与样本数': 'date, conditions and sample size', '这类读者的实际条件': 'what these readers actually face',
    '没有收到内容': 'Nothing received', '内容过长，请只粘贴这一次分析的回复': 'Too long. Paste only this reply', '没能读出有效的 JSON，研究笔记没有改动，可以重试或手动填写': 'No valid JSON. Your notes are unchanged; retry or fill in by hand', '返回的不是约定的结构': 'Not the agreed structure', '这是单帖评估的回复，不是选题研究的回复': 'This is a post evaluation, not a research reply',
    /* 类别 */
    疑问: 'Question', 故障: 'Fault', 纠错: 'Correction', 反例: 'Counter-example', 费用与条件: 'Cost & terms', 其他: 'Other', 不计入: 'Not counted', 开头空泛: 'Vague opening', 缺少证据: 'No evidence', 口径不清: 'Unclear scope', 照搬来源: 'Copies the source', 把猜测写成事实: 'Guess stated as fact', 语气不合账号: 'Off voice', 没有给读者下一步: 'No next step',
    角度: 'Angle', 原创增量: 'What you add', 读者问题: 'Reader question', 主张: 'Claim', 来源摘录: 'Source excerpt', 我的材料: 'My material', 写作规则: 'Writing rule', 交通: 'transport', 住宿: 'housing', 费用: 'cost', 额度: 'quota', 时间: 'time', 地点: 'place', 条件: 'terms', 方法: 'how-to', 出处: 'source', 原因: 'reason',
  };
  /** 指标名（xcos-opportunity.js 的 MEASURES）：只替换开头那个，正文不译 */
  const EN_MEASURE = { 投资额: 'Investment', 管理费: 'Service fee', 租金: 'Rent', 押金: 'Deposit', 工资: 'Wages', 融资额: 'Funding', 估值: 'Valuation', 营收: 'Revenue', 价格: 'Price', 面积: 'Area', 人数: 'Headcount', 用户数: 'Users', 额度: 'Quota', 税率: 'Tax rate', 速度: 'Speed', 增幅: 'Change', 车程: 'Travel time', 末班车: 'Last bus', 首班车: 'First bus', 下班时间: 'Shift end', 开业日期: 'Opening date' };
  const MEASURE_RE = new RegExp(`^(?:${Object.keys(EN_MEASURE).join('|')})(?=\\s|：|$)`);
  const EN_ERR = {
    cleared: 'This account’s research was cleared elsewhere, so the change was not written back.', conflict: 'Another page just changed this. The latest version is shown; check it and edit again.', newer_version: 'Written by a newer extension version; read-only here.', corrupt: 'The stored research cannot be read and was left untouched. Clear it in settings to start over.',
    quota: 'Local storage is full. Nothing was saved; existing data is unchanged.', evidence_changed: 'The evidence just changed. Check it again first.', no_evidence: 'Link at least one piece of evidence first.', not_own_post: 'That post is not among your synced posts.', bad_rule: 'A rule needs its text and trigger words.', disabled: 'This feature is turned off.', unavailable: 'The extension background is unreachable, so nothing was saved. Click Reload on the extensions page, then refresh this page.', account_changed: 'The account changed, so nothing was saved.', loop: 'Two claims cannot revise each other.',
  };
  const EN_RE = [
    [/^用到 (\d+) 条还没解决的主张，先核实或去掉它们$/, (m) => `Uses ${m[1]} unresolved claim(s): verify or remove them`],
    [/^同一口径还有「(.*)」$/, (m) => `Another figure with the same scope: "${m[1]}"`],
    [/^补齐：(.*)$/, (m, t) => `Fill in: ${m[1] === '适用条件' ? 'conditions' : t(m[1])}`],
    [/^(.*)（有一边没写适用范围）$/, (m) => `${m[1]} (one side gives no scope)`],
    [/^回答(?: (\d+) 位读者|读者)问到、已读材料没有答全的问题(?:（(.*)）)?。$/, (m, t) => `Answer what ${m[1] ? `${m[1]} reader(s)` : 'readers'} asked and the material does not fully cover${m[2] ? ` (${t(m[2])})` : ''}.`],
    [/^把「(.*)」与读者的条件对照，回答还没说清的部分(?:（(.*)）)?。$/, (m, t) => `Compare "${m[1]}" with the readers’ situation and answer what is still open${m[2] ? ` (${t(m[2])})` : ''}.`],
    [/^分清 (.*) 与 (.*)，避免混用。$/, (m) => `Separate ${m[1]} from ${m[2]} so they are not mixed up.`],
    [/^两个(.*)说的不是同一个范围$/, (m) => `The two "${m[1]}" figures cover different scopes`],
    [/^完整做法与结果：(.*)$/, (m) => `Full process and results: ${m[1]}`], [/^我的记录：(.*)$/, (m) => `My record: ${m[1]}`],
    [/^沿用「(.*)」的主题与已写过的事实$/, (m) => `the topic and facts of "${m[1]}"`],
    [/^回答「(.*)」(?:（(\d+) 位读者问到）)?$/, (m) => `Answer "${m[1]}"${m[2] ? ` (asked by ${m[2]})` : ''}`],
    [/^按「(.*)」补一个真实案例$/, (m) => `Add a real case, as asked in "${m[1]}"`],
    [/^说明「(.*)」指出的情况，写清哪里要改、哪里仍成立$/, (m) => `Address "${m[1]}": what changes and what still holds`],
    [/^收窄到你记录里的这个情形：「(.*)」$/, (m) => `Narrow it to this case from your record: "${m[1]}"`], [/^改为写给「(.*)」的读者$/, (m) => `Write it for readers in this situation: "${m[1]}"`],
    [/^最多保存 (\d+) (个事件|条规则)，请先整理旧的。$/, (m) => `At most ${m[1]} ${m[2] === '个事件' ? 'events' : 'rules'}. Tidy up old ones first.`], [/^每个事件最多 (\d+) 条(摘录|主张)。$/, (m) => `At most ${m[1]} ${m[2] === '摘录' ? 'excerpts' : 'claims'} per event.`],
    [/^编号对不上：这次的编号是 (.*)$/, (m) => `Wrong ID: this request is ${m[1]}`],
  ];

  /** h = { L(zh, en), esc, fmtAgo(ms, now), fmtCount, lang, now } */
  function helpers(h) {
    const lang = h.lang === 'en' ? 'en' : 'zh';
    const { L, esc } = h;
    /** 核心模块的中文说明 → 当前界面语言；对不上的原样显示（多半是帖子原文） */
    const T = (s) => {
      const t = String(s || '');
      if (lang !== 'en' || !t) return t;
      if (EN[t]) return EN[t];
      for (const [re, fn] of EN_RE) { const m = re.exec(t); if (m) return fn(m, T); }
      return t.includes('、') ? t.split('、').map((x) => EN[x] || x).join(', ') : t;
    };
    const attrs = (d) => Object.keys(d).filter((k) => d[k] !== undefined && d[k] !== '').map((k) => ` data-${k}="${esc(d[k])}"`).join('');
    /** d：v、k 等 data 参数；o：{ cls, off, title, on（按下）, open（展开）, check（勾选）, cur（正在看的那一项） } */
    const btn = (act, label, d, o) => {
      const p = d || {};
      const c = o || {};
      const aria = (c.on === undefined ? '' : ` aria-pressed="${c.on ? 'true' : 'false'}"`) + (c.open === undefined ? '' : ` aria-expanded="${c.open ? 'true' : 'false'}"`) + (c.check === undefined ? '' : ` role="checkbox" aria-checked="${c.check ? 'true' : 'false'}"`) + (c.cur ? ' aria-current="true"' : '');
      return `<button type="button" class="${c.cls || 'chip-xs'}${c.cur ? ' on' : ''}" data-act="${act}"${attrs(p)} data-opp-key="${esc([act, p.v, p.k].join('|'))}"${aria}${c.title ? ` title="${esc(c.title)}"` : ''}${c.off ? ' disabled' : ''}>${label}</button>`;
    };
    const check = (act, on, html, d) => btn(act, `<i aria-hidden="true"></i><span>${html}</span>`, d, { cls: 'opp-check', check: on });
    const input = (field, value, label, o) => {
      const c = o || {};
      return `<input class="cp-seq-inp seq-inp opp-inp" type="${c.type || 'text'}" data-opp-field="${field}"${c.enter ? ` data-opp-enter="${c.enter}" data-opp-key="${field}"` : ''} maxlength="${c.max || 300}" value="${esc(value || '')}" placeholder="${esc(c.ph || label)}" aria-label="${esc(label)}">`;
    };
    const area = (field, value, label, o) => {
      const c = o || {};
      return `<textarea class="cp-seq-inp set-textarea opp-ta" data-opp-field="${field}" rows="${c.rows || 3}" maxlength="${c.max || 4000}" placeholder="${esc(c.ph || label)}" aria-label="${esc(label)}">\n${esc(value || '')}</textarea>`; // 开头补一个换行：HTML 会吃掉第一个换行，不补的话重画一次就少一行
    };
    /** options：[[值, 文字]]；doing 为改完立即执行的动作 */
    const select = (o) => `<select class="cp-seq-inp opp-sel"${o.field ? ` data-opp-field="${o.field}"` : ` data-opp-do="${o.doing}" data-opp-key="${esc([o.doing, 'sel', o.k].join('|'))}"`}${o.k ? ` data-k="${esc(o.k)}"` : ''} aria-label="${esc(o.label)}">${o.options.map(([v, t]) => `<option value="${esc(v)}"${v === o.value ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
    const pairs = (map) => Object.keys(map).map((k) => [k, typeof map[k] === 'string' ? T(map[k]) : map[k][lang]]);
    const tag = (text, cls) => `<span class="cp-tag opp-tag${cls ? ` ${cls}` : ''}">${esc(text)}</span>`;
    const link = (url, text) => (/^https?:\/\//.test(String(url || '')) ? `<a class="rp-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>` : esc(text));
    const short = (s, n) => { const c = [...String(s || '').replace(/\s+/g, ' ').trim()]; return c.length > n ? `${c.slice(0, n).join('')}…` : c.join(''); };
    const note = (text, kind) => (text ? `<div class="cp-note opp-note${kind === 'err' ? ' err' : ''}" role="status">${esc(lang === 'en' ? noteEn(text, T) : text)}</div>` : '');
    const md = (text) => `data:text/markdown;charset=utf-8,${encodeURIComponent(String(text || '')).replace(/'/g, '%27')}`;
    const M = (s) => (lang === 'en' ? String(s || '').replace(MEASURE_RE, (m) => EN_MEASURE[m]) : s);
    return Object.assign({}, h, { lang, T, M, btn, check, input, area, select, pairs, tag, link, short, note, md });
  }

  const EN_FX = {
    disabled: 'Public data from FxTwitter is off.', no_permission: 'Access to FxTwitter is not granted. Allow it in the extension settings.', bad_op: 'This kind of read is not supported.', bad_params: 'Invalid request; nothing was sent.', bad_target: 'Invalid post ID or username; nothing was sent.', bad_cursor: 'Invalid page marker; nothing was sent.',
    own_target: 'This is your own account or post, so it is never looked up outside.', owner_unknown: 'Your own account is not confirmed yet, so nothing is looked up outside.', target_unknown: 'The author is not confirmed, so nothing was sent. Open the post on X first.',
    rate_limited: 'The service asked to wait. Requests are paused.', busy: 'The per-minute limit on this device is reached. Try again later.', timeout: 'Timed out.', server: 'The service had an error.', forbidden: 'The service refused this request. Stopped; your login is never used instead.', redirected: 'The service asked for a redirect. Stopped.',
    not_json: 'The reply was not data (possibly a check page). Stopped.', bad_shape: 'The reply had an unexpected structure. Stopped.', bad_status: 'The service returned an error status.', wrong_entity: 'The reply was for something else and was discarded.', not_found: 'This does not exist or was deleted.', private: 'This account is private.', unavailable: 'Not available right now.', no_new: 'Nothing newer. The last result is kept.',
    cancelled: 'Cancelled.', network: 'Could not reach the service.', stopped: 'This read kept failing and is paused. Try later, or paste instead.', too_large: 'Too large to read.', empty: 'Nothing here.', bad_json: 'Not valid JSON.', has_secrets: 'It contains login credentials, so it was not imported. Remove them first.', untrusted_sender: 'Request from an unknown source was refused.',
  };

  /** 错误提示按编码出英文：先找出它是哪条编码 */
  function noteEn(text, T) {
    const code = Object.keys(EN_ERR).find((c) => OP().errorText(c) === text);
    if (code) return EN_ERR[code];
    const fx = FX() && Object.keys(EN_FX).find((c) => FX().errorText(c) === text);
    return fx ? EN_FX[fx] : T(text);
  }

  /* ---------- X 页面上的入口 ---------- */

  /** n：今天的简报还有几条没处理 */
  const workbenchButton = (n, h) => {
    const x = helpers(h);
    return x.btn('opp-workbench', `${x.L('选题工作台', 'Workbench')}${n ? x.L(` · 简报 ${n} 条`, ` · ${n} new`) : ''} ↗`, {}, { cls: 'mini-act opp-tab', title: x.L('在新标签页里整理选题：读者在问什么、哪些说法要先核实、你能多写什么。打开它不联网、不调用 AI', 'Opens in a new tab: what readers ask, what to verify and what you can add. Opening it uses no network and no AI') });
  };

  /** 热点行：没收过的点一下收进工作台；收过的再点就去看它 */
  const rowButton = (state, id, h) => {
    const x = helpers(h);
    const { L } = x;
    if (state.picked) return x.btn('opp-show', `${L('已收进', 'Added')} ↗`, { v: id, src: 'radar' }, { title: L('已收进选题工作台，点一下去看它', 'In the workbench. Click to open it there') });
    return x.btn('opp-add', state.missed ? L('没收进，重试', 'Not added, retry') : `+ ${L('研究', 'Research')}`, { v: id, src: 'radar' }, { title: L('收进选题工作台，连同已经读到的评论；不影响热点排序与兴趣学习', 'Add to the workbench with the comments already read. Does not change the hot list or what it learns') });
  };

  const benchmarkButton = (handle, h) => {
    const x = helpers(h);
    return `<div class="opp-bm">${x.btn('opp-bm', `${x.L('从已读帖子中找选题', 'Find topics in posts already read')} ↗`, { v: handle }, { cls: 'mini-act' })}</div>`;
  };

  /** 续篇面板：反馈与记录在工作台里整理，这里只留一个去处 */
  function sequelLink(sv, h) {
    const x = helpers(h);
    return `<div class="opp-seq"><div class="opp-acts">${x.btn('opp-seq-open', `${x.L('到选题工作台找续写方向', 'Find a direction in the workbench')} ↗`, {}, { cls: 'rp-link', title: x.L('按读者反馈和你的实践记录找', 'From reader feedback and your own records') })}</div></div>`;
  }

  /* ---------- 列表 ---------- */

  const per1k = (r) => (r >= 100 ? Math.round(r) : r.toFixed(1));

  function growthText(g, x) {
    const { L } = x;
    if (!g) return '';
    const rate = `${x.fmtCount(Math.round(g.perHour))}/h`;
    if (g.kind !== 'interval') return L(`累计均速 ${rate}（只有一次读数）`, `Average ${rate} since posting (one reading)`);
    const trend = { faster: L('，比上一段快', ', faster than before'), slower: L('，比上一段慢', ', slower than before'), steady: L('，与上一段相近', ', about the same as before') }[g.trend] || '';
    return L(`近 ${Math.round(g.minutes)} 分钟 +${x.fmtCount(g.delta)}，${rate}${trend}`, `+${x.fmtCount(g.delta)} in ${Math.round(g.minutes)}m, ${rate}${trend}`);
  }

  const savesText = (s, x) => (s ? x.L(`每千次浏览收藏 ${per1k(s.rate)}（${x.fmtCount(s.bookmarks)}/${x.fmtCount(s.views)}，${x.fmtAgo(s.at, x.now)}读到${s.low ? '，样本少' : ''}）`, `${per1k(s.rate)} saves per 1k views (${x.fmtCount(s.bookmarks)}/${x.fmtCount(s.views)}, read ${x.fmtAgo(s.at, x.now)}${s.low ? ', small sample' : ''})`) : x.L('收藏率 —', 'Save rate —'));

  function questionText(q, x) {
    const { L } = x;
    if (!q || !q.read) return L('读者问题：还没读取评论', 'Questions: comments not read');
    if (!q.groups.length) return L(`已读 ${q.sample} 条评论，没有具体追问`, `${q.sample} comments read, no specific questions`);
    return q.askers === null ? L(`${q.groups.length} 个问题（匿名材料，共读 ${q.sample} 条）`, `${q.groups.length} question(s) (anonymous, ${q.sample} read)`) : L(`${q.askers} 位读者在问 ${q.groups.length} 件事（共读 ${q.sample} 条）`, `${q.askers} reader(s) asking ${q.groups.length} thing(s) (${q.sample} read)`);
  }

  function clueText(ev, x) {
    const c = OP().CLUES[ev.clue.kind] || OP().CLUES.single;
    return `${c[x.lang]}${ev.clue.label ? `：${x.T(ev.clue.label)}` : ''}`;
  }

  function nextStep(ev, q, x) {
    const { L } = x;
    if (ev.conflicts.some((c) => c.kind === 'conflict')) return [L('先核实有分歧的数字', 'Verify the conflicting figure'), 'claims'];
    if (!q || !q.read) return [L('看看读者问了什么', 'See what readers ask'), 'questions'];
    if (q.groups.some((g) => g.state !== 'answered')) return [L('回答还没说清的问题', 'Answer an open question'), 'gain'];
    if (ev.roots <= 1) return [L('找一条独立来源', 'Find an independent source'), 'sources'];
    return [L('写下你能补充什么', 'Write what you can add'), 'gain'];
  }

  const rootsText = (ev, x) => x.L(`来源根 ${ev.roots}${ev.unclear ? ` · 待辨别 ${ev.unclear}` : ''}`, `${ev.roots} origin(s)${ev.unclear ? ` · ${ev.unclear} unclear` : ''}`);
  const authorsText = (ev, x) => x.L(`${ev.authors} 位作者${ev.anonymous ? ` · 匿名 ${ev.anonymous}` : ''}`, `${ev.authors} author(s)${ev.anonymous ? ` · ${ev.anonymous} anonymous` : ''}`);
  const conflictCount = (ev) => ev.conflicts.filter((c) => c.kind === 'conflict').length;

  function listRow(row, sort, x) {
    const { L, esc } = x;
    const { ev, questions: q } = row;
    const n = conflictCount(ev);
    const metric = { growth: growthText(ev.growth, x) || L('增长：没有读数', 'Growth: no reading'), saves: savesText(ev.saves, x) }[sort] || '';
    return x.btn('opp-open', `<b class="wb-t">${esc(ev.title)}</b>
      <span class="wb-m">${row.saved ? x.tag(L('已保存', 'Saved'), 'ok') : ''}${n ? x.tag(L(`${n} 处数字有冲突`, `${n} conflicting figure(s)`), 'warn') : ''}${authorsText(ev, x)} · ${rootsText(ev, x)}</span>
      <span class="wb-m">${esc(questionText(q, x))}</span>${metric ? `<span class="wb-m">${esc(metric)}</span>` : ''}
      <span class="wb-n">${L('下一步', 'Next')}${L('：', ': ')}${esc(nextStep(ev, q, x)[0])}</span>`, { v: ev.representativeId }, { cls: 'wb-row', cur: row.on });
  }

  function savedRow(e, anchor, x) {
    const claims = OP().claimViews(e);
    return x.btn('opp-open', `<b class="wb-t">${x.esc(e.topic || x.L('未命名事件', 'Untitled'))}</b>
      <span class="wb-m">${x.tag(x.L('已保存', 'Saved'), 'ok')}${x.L(`${e.members.length} 条来源 · ${claims.length} 条主张 · ${x.fmtAgo(e.updatedAt, x.now)}更新`, `${e.members.length} source(s) · ${claims.length} claim(s) · updated ${x.fmtAgo(e.updatedAt, x.now)}`)}</span>`, { v: e.representativeId }, { cls: 'wb-row', cur: e.members.some((m) => m.id === anchor) });
  }

  const group = (title, rows, extra, total) => (rows.length || extra ? `<section class="wb-group"><h2>${title}${rows.length ? `<em>${total || rows.length}</em>` : ''}</h2>${extra || ''}${rows.join('')}</section>` : '');

  function ideasSide(v, x) {
    const { L, esc } = x;
    const { o, list } = v;
    const sorts = { default: L('默认', 'Default'), growth: L('增长', 'Growth'), saves: L('收藏', 'Saves'), questions: L('问题', 'Questions') };
    const pills = OP().SORTS.map((s) => x.btn('opp-sort', sorts[s], { v: s }, { cls: `pill-f${o.sort === s ? ' on' : ''}`, on: o.sort === s })).join('');
    const rows = (l) => l.map((r) => listRow(r, o.sort, x));
    const page = o.bmPages[`statuses:${o.bm}`];
    const bm = o.bm ? group(`@${esc(o.bm)} ${L('近 30 天已读到的', 'read in the last 30 days')}`, rows(list.bm), `<div class="opp-acts">${x.btn('opp-bm-clear', L('收起这位作者', 'Remove this author'), {}, { cls: 'rp-link' })}${v.flags.fx ? `${x.btn('opp-bm-fx', page && page.cursor ? L('再读一页公开帖子', 'Load more posts') : L('补充公开帖子', 'Load public posts'), { v: 'statuses' }, { off: Boolean(o.fx) })}${x.btn('opp-bm-fx', L('补充公开文章', 'Load public articles'), { v: 'articles' }, { off: Boolean(o.fx) })}` : ''}</div>`) : '';
    const live = rows(o.more ? list.live : list.live.slice(0, 10));
    const more = list.live.length > 10 ? x.btn('opp-more', o.more ? L('收起', 'Show fewer') : L(`查看其余 ${list.live.length - 10} 件`, `Show ${list.live.length - 10} more`), {}, { cls: 'rp-fold', open: o.more }) : '';
    const old = list.history.length + list.removed.length;
    const removed = list.removed.length ? `<div class="opp-meta">${L('已移出：', 'Removed: ')}</div>${list.removed.slice(0, 20).map((s) => `<div class="opp-line"><span>${esc(x.short(s.text, 40))}</span>${x.btn('opp-restore', L('恢复', 'Restore'), { v: s.id }, { cls: 'rp-link' })}</div>`).join('')}` : '';
    const status = L(`${list.sources} 条已读材料整理成 ${list.total} 件事 · ${list.ranked ? '按智能初筛的范围' : '智能初筛没打开，只用当前热点与手选的'}`, `${list.sources} posts grouped into ${list.total} events · ${list.ranked ? 'smart filter range' : 'smart filter is off; using the visible list and your picks'}`);
    const none = !list.total && !list.stored.length;
    return `<div class="wb-sorts" role="group" aria-label="${L('排序', 'Sort')}">${pills}</div><div class="sub-status">${esc(status)}${o.undo ? ` ${x.btn('opp-undo', L('撤销刚才的整理', 'Undo last change'), {}, { cls: 'rp-link' })}` : ''}</div>
      ${none ? `<div class="empty-card">${L('还没有材料。在 X 的「热点」里点「+ 研究」，或用上面的「导入」粘贴资料。', 'Nothing here yet. Use “+ Research” in the hot list on X, or paste material with Import above.')}</div>` : ''}
      ${bm}${group(L('我收进来的', 'Added by me'), rows(list.mine).concat(list.stored.map((e) => savedRow(e, o.anchor, x))))}
      ${group(L('近 24 小时热点里的', 'From the last 24 hours'), live, '', list.live.length)}${more}
      ${old ? x.btn('opp-history', L(`超过 24 小时的与已移出的（${old}）`, `Older than 24h and removed (${old})`), {}, { cls: 'rp-fold', open: o.history }) : ''}${old && o.history ? `${rows(list.history).join('')}${removed}` : ''}`;
  }

  function importForm(o, x) {
    const { L } = x;
    return `<div class="wb-head">${x.btn('opp-back', L('‹ 返回列表', '‹ Back to list'), {}, { cls: 'wb-back' })}<h1>${L('导入资料', 'Import material')}</h1>
      <p class="opp-meta">${L('粘贴公告、网页摘录或自己的记录；也可以粘贴脱敏后的帖子 JSON。只在本机解析，不联网。', 'Paste a notice, an excerpt or your own notes, or a sanitised post JSON. Parsed on this device; nothing is sent.')}</p></div>
      <div class="rp-form">${x.area('o:import', o.f.import, L('材料正文或 JSON', 'Text or JSON'), { rows: 10, max: 400000 })}
      <div class="opp-row">${x.input('o:importUrl', o.f.importUrl, L('出处链接（选填）', 'Source link (optional)'), { max: 500 })}${x.input('o:importDate', o.f.importDate, L('发布日期，如 2026-12-20', 'Date, e.g. 2026-12-20'), { max: 30 })}</div>
      <div class="rp-form-foot">${x.btn('opp-import-open', L('取消', 'Cancel'), {}, { cls: 'mini-act' })}${x.btn('opp-import', L('加入', 'Add'), {}, { cls: 'mini-act solid' })}</div></div>`;
  }

  /* ---------- 详情 ---------- */

  function sourceRow(v, m, x) {
    const { L, esc } = x;
    const { ev, w } = v.detail;
    const s = m.source;
    const off = Boolean(v.o.fx);
    const own = v.detail.isOwn(s);
    const cls = { conflict: 'warn', complement: 'ok' }[m.relation] || '';
    const ex = s.excerpt;
    const art = ex ? `<div class="opp-meta">${L(`长文摘录：全文读到 ${ex.read} 字，选了第 ${ex.from + 1} 字起的 ${ex.chosen} 字${ex.unread ? '；接口只给了预览' : ''}`, `Article: ${ex.read} characters read, ${ex.chosen} selected from ${ex.from + 1}${ex.unread ? '; preview only' : ''}`)} ${ex.next !== null ? x.btn('opp-article', L('选下一段', 'Next part'), { v: s.id, k: 'next' }, { cls: 'rp-link' }) : ''}${ex.from > 0 ? x.btn('opp-article', L('回到开头', 'Back to start'), { v: s.id, k: 'first' }, { cls: 'rp-link' }) : ''}</div>` : '';
    const fx = v.flags.fx && !own && /^\d+$/.test(s.id) ? `${x.btn('opp-fx', L('补全原帖', 'Load post'), { v: s.id, k: 'status' }, { off })}${x.btn('opp-fx', L('补全串文', 'Load thread'), { v: s.id, k: 'thread' }, { off })}` : '';
    return `<div class="opp-item">
      <div class="opp-meta">${x.tag(OP().RELATIONS[m.relation][x.lang], cls)}${own ? x.tag(L('你自己的帖子', 'Your post')) : ''}<b>${x.link(s.url, s.author ? `@${s.author}` : L('手动材料', 'Pasted'))}</b> <span>${s.publishedAt ? x.fmtAgo(s.publishedAt, x.now) : L('时间未知', 'Time unknown')}${s.partial ? L(' · 可能不完整', ' · may be incomplete') : ''}</span></div>
      <div class="opp-text">${esc(x.short(s.text, 220))}</div>
      <div class="opp-meta">${esc([m.why ? x.T(m.why) : '', m.root.known ? '' : L('来源独立性待辨别', 'Independence unclear')].filter(Boolean).join(' · '))}</div>${art}
      <div class="opp-acts">${fx}${ev.memberIds.length > 1 ? x.btn('opp-split', L('拆成单独一件', 'Split out'), { v: s.id }) : ''}${x.btn('opp-remove', L('移出研究', 'Remove'), { v: s.id })}</div>
    </div>${w.thread.length && s.id === ev.representativeId ? `<div class="opp-meta">${L(`已带上串文 ${w.thread.length} 条`, `${w.thread.length} thread post(s) included`)}</div>` : ''}`;
  }

  function sourcesBody(v, x) {
    const { L, esc } = x;
    const { ev, others, saved } = v.detail;
    const merge = v.o.mergeOpen ? (others.length ? `<div class="opp-pick">${others.map((e) => x.btn('opp-merge', esc(x.short(e.title, 40)), { v: e.representativeId })).join('')}</div>` : `<div class="opp-meta">${L('没有别的事件可以合并。', 'No other events to merge.')}</div>`) : '';
    return `${ev.members.map((m) => sourceRow(v, m, x)).join('')}
      <div class="opp-acts">${x.btn('opp-merge-open', L('合并另一件', 'Merge another'), {}, { open: v.o.mergeOpen })}${saved ? x.btn('opp-event-del', v.o.armed === 'event' ? L('再点一次确认删除', 'Click again to delete') : L('删除保存的研究', 'Delete saved research'), {}) : x.btn('opp-event-save', L('保存这件事', 'Save event'), {})}</div>${merge}
      <div class="opp-meta">${L('保存时只留短摘录、链接和你的整理，不存全文与评论原文。', 'Saving keeps short excerpts, links and your edits, not full text or comments.')}</div>`;
  }

  function gapItem(g, x) {
    const { L, esc } = x;
    const who = { author: L('作者', 'Author'), reader: L('读者', 'Reader'), source: L('材料', 'Source') };
    const count = g.askerCount !== null && g.askerCount !== undefined ? L(`${g.askerCount} 位读者${g.anonymous ? ` + 匿名 ${g.anonymous} 条` : ''}`, `${g.askerCount} reader(s)${g.anonymous ? ` + ${g.anonymous} anonymous` : ''}`) : L(`匿名 ${g.anonymous} 条，不计人数`, `${g.anonymous} anonymous, people not counted`);
    return `<div class="opp-item">
      <div class="opp-q">${esc(g.question)}</div>
      <div class="opp-meta">${x.tag(x.T(OP().COMMENT_KINDS[g.kind]))}${g.ai ? x.tag('AI') : ''}<span>${count} · ${esc(g.refs.join(' '))}</span></div>
      ${g.scene && g.scene.length ? `<div class="opp-meta">${L('场景', 'Situation')}${L('：', ': ')}${esc(g.scene.join(L('、', ', ')))}</div>` : ''}
      ${g.answers.map((a) => `<div class="opp-meta">${L('已有回答', 'Answer')}（${who[a.by]}）：${esc(a.text)}</div>`).join('')}
      ${g.missing ? `<div class="opp-meta">${L('还缺', 'Missing')}${L('：', ': ')}${esc(x.T(g.missing))}</div>` : ''}
      <div class="opp-meta">${L('下一步', 'Next')}${L('：', ': ')}${esc(x.T(g.next))}</div>
      <label class="opp-lbl">${L('回答状态', 'Answer')} ${x.select({ doing: 'opp-gap', k: g.id, value: g.state, label: L('回答状态', 'Answer state'), options: x.pairs(OP().ANSWER_STATES) })}</label>
    </div>`;
  }

  function questionsBody(v, x) {
    const { L, esc } = x;
    const { ev, w, analysis: a, gaps, own } = v.detail;
    // 翻页跟着上次读的那条：补全数据后代表帖可能换成别的
    const reading = w.conv && w.conv.cursor && ev.members.some((m) => m.source.id === w.conv.id) ? w.conv.id : '';
    const head = reading || ev.representativeId;
    const canFx = v.flags.fx && !v.detail.isOwn(ev.members[0].source) && /^\d+$/.test(head);
    const read = `<div class="opp-acts">${x.btn('opp-read-local', L('取 X 上新读到的评论', 'Get comments newly read on X'), {})}${canFx ? x.btn('opp-fx', reading ? L('再读一页公开评论', 'Load more comments') : L('补充公开评论', 'Load public comments'), { v: head, k: 'conversation' }, { off: Boolean(v.o.fx) }) : ''}</div>
      ${own ? `<div class="opp-meta">${L('含有你自己的帖子：它的评论只用本机已读到的或你粘贴的，不会对外查询。', 'Includes your own post: its comments come only from this device or your paste, never from outside.')}</div>` : ''}
      ${x.area('w:paste', w.f.paste, L('或把评论贴到这里，每行一条', 'Or paste comments here, one per line'), { rows: 3, max: 40000, ph: L('或把评论贴到这里，每行一条；写成「@用户名：内容」可以区分不同的人', 'Or paste comments, one per line; “@name: text” tells people apart') })}
      <div class="opp-acts">${x.btn('opp-read-paste', L('读入粘贴的评论', 'Read pasted comments'), {})}</div>`;
    const first = ev.members.map((m) => m.source).find((s) => s.id === ev.representativeId) || ev.members[0].source;
    const go = first.url ? `<div class="opp-meta">${x.link(first.url, L('在 X 上打开原帖', 'Open the post on X'))}${L('，看过的评论会自动带到这里。', '. Comments you have seen there are brought in automatically.')}</div>` : '';
    if (!a.read) return `<div class="opp-meta">${L('还没有读取评论。', 'Comments have not been read yet.')}</div>${gaps.map((g) => gapItem(g, x)).join('')}${read}${go}`;
    const kinds = Object.assign({}, OP().COMMENT_KINDS);
    const list = w.kindsOpen ? a.comments.filter((c) => !c.isAuthor).slice(0, 60).map((c) => `<div class="opp-line"><span>${esc(c.ref)} ${c.author ? `@${esc(c.author)} ` : ''}${esc(x.short(c.text, 60))}</span>${x.select({ doing: 'opp-kind', k: c.ref, value: c.kind, label: L(`${c.ref} 的类别`, `Type of ${c.ref}`), options: x.pairs(kinds) })}</div>`).join('') : '';
    return `<div class="opp-meta">${L(`已读 ${a.sample} 条评论，${a.ignored} 条致谢、广告或表情不计入。`, `${a.sample} comments read; ${a.ignored} thanks, ads or emoji not counted.`)}</div>
      ${gaps.length ? gaps.map((g) => gapItem(g, x)).join('') : `<div class="empty-card">${L('本次已读评论没有发现具体追问', 'No specific questions in the comments read')}</div>`}
      ${a.more ? `<div class="opp-meta">${L(`还有 ${a.more} 个问题没列出，可以在下面改类别来调整。`, `${a.more} more not listed; adjust types below.`)}</div>` : ''}
      ${x.btn('opp-kinds', L('逐条看评论并改类别', 'Review comments and change types'), {}, { cls: 'rp-fold', open: w.kindsOpen })}${list}${read}${go}`;
  }

  const stageText = (c, x) => (c.stage === 'all' ? x.L('全项目', 'whole project') : c.stage ? x.L(`${c.stage} 期`, `phase ${c.stage}`) : x.L('没写范围', 'no scope given'));

  function conflictRow(ev, c, x) {
    const { L, esc } = x;
    const by = (ref) => { const m = ev.members.find((y) => y.source.id === ref); return m && m.source.author ? `@${m.source.author}` : L('手动材料', 'pasted'); };
    const label = { conflict: L('同一范围，数字不同', 'Same scope, different figures'), scope: L('范围不同，可以同时成立', 'Different scopes; both can be true'), unclear: L('有一边没写范围，待辨别', 'One side gives no scope') }[c.kind];
    return `<div class="opp-item"><div class="opp-meta">${x.tag(label, c.kind === 'conflict' ? 'warn' : '')}<b>${esc(x.M(c.measure))}</b></div>${[c.a, c.b].map((s) => `<div class="opp-meta">${esc(s.raw)}（${stageText(s, x)}，${esc(by(s.ref))}）「${esc(x.short(s.clause, 70))}」</div>`).join('')}</div>`;
  }

  const STATE_CLS = { confirmed: 'ok', supported: '', pending: '', conflict: 'warn', expired: 'warn' };

  function evidenceForm(v, x) {
    const { L } = x;
    const { ev, w } = v.detail;
    const { f } = w;
    return `<div class="rp-form">
      <div class="opp-meta">${L('用已读材料作依据：', 'Use material already read:')}</div><div class="opp-pick">${ev.members.map((m) => x.btn('opp-ev-src', x.esc(m.source.author ? `@${m.source.author}` : x.short(m.source.text, 12)), { v: m.source.id })).join('')}</div>
      <div class="opp-meta">${L('或自己打开原文，把看到的内容摘下来：', 'Or open the original yourself and copy what you see:')}</div>
      ${x.area('w:evText', f.evText, L('原文摘录，或你的实测记录', 'Excerpt, or your own test record'), { rows: 3, max: OP().LIMITS.excerptLen })}
      ${x.input('w:evUrl', f.evUrl, L('原文链接（原始公告必填）', 'Link (required for an original notice)'), { max: 500 })}
      <div class="opp-row">${x.select({ field: 'w:evKind', value: f.evKind || 'official', label: L('依据类型', 'Evidence type'), options: x.pairs(OP().EVIDENCE_KINDS) })}${x.select({ field: 'w:evStance', value: f.evStance || 'support', label: L('支持还是反驳', 'Supports or refutes'), options: [['support', L('支持', 'Supports')], ['refute', L('反驳', 'Refutes')]] })}</div>
      <div class="opp-row">${x.input('w:evDate', f.evDate, L('日期，如 2026-12-20', 'Date, e.g. 2026-12-20'), { max: 30 })}${x.input('w:evLimits', f.evLimits, L('条件与限制（实测必填）', 'Conditions and limits (required for tests)'), { max: 120 })}</div>
      <div class="rp-form-foot">${x.btn('opp-ev-open', L('取消', 'Cancel'), { v: w.evidenceFor }, { cls: 'mini-act' })}${x.btn('opp-ev-add', L('加入依据', 'Add evidence'), {}, { cls: 'mini-act solid' })}</div>
    </div>`;
  }

  function claimItem(v, c, x) {
    const { L, esc } = x;
    const { w, claims } = v.detail;
    const { claim } = c;
    const sc = claim.scope;
    const scope = [sc.place, sc.stage, sc.date, sc.version, String(claim.value).includes(sc.unit) ? '' : sc.unit].filter(Boolean).join(' · ');
    const st = OP().CLAIM_STATES[c.state];
    const rows = c.rows.filter((r) => r.excerpt).map(({ stance, excerpt: e }) => `<div class="opp-ev">
        <div class="opp-meta">${x.tag(stance === 'refute' ? L('反驳', 'Refutes') : L('支持', 'Supports'), stance === 'refute' ? 'warn' : '')}${x.select({ doing: 'opp-ev-kind', k: e.id, value: e.kind, label: L('依据类型', 'Evidence type'), options: x.pairs(OP().EVIDENCE_KINDS) })}${e.url || e.author ? x.link(e.url, e.author ? `@${e.author}` : L('出处', 'Source')) : ''}${e.at ? ` ${new Date(e.at).toISOString().slice(0, 10)}` : ''} ${x.btn('opp-ev-del', L('去掉', 'Remove'), { v: e.id, k: claim.id }, { cls: 'rp-link' })}</div>
        <div class="opp-text">${esc(e.text)}</div>${e.limits ? `<div class="opp-meta">${L('条件与限制', 'Limits')}${L('：', ': ')}${esc(e.limits)}</div>` : ''}</div>`).join('');
    const rivals = c.rivals.map((id) => claims.find((y) => y.claim.id === id)).filter(Boolean);
    const okTip = L('你确认：证据看得到、适用范围、日期和口径都对得上', 'You confirm the evidence, scope, date and measure all match');
    return `<div class="opp-item">
      <div class="opp-meta">${x.tag(st[x.lang], STATE_CLS[c.state])}<b>${esc(x.M(claim.statement))}</b></div>
      ${scope ? `<div class="opp-meta">${L('适用范围', 'Scope')}${L('：', ': ')}${esc(scope)}</div>` : ''}
      <div class="opp-meta">${esc(x.T(c.why))}${L('。', '. ')}${esc(x.T(st.use))}</div>
      <div class="opp-meta">${L(`支持 ${c.support} 份 · 反驳 ${c.refute} 份（同一来源只算一份）`, `${c.support} supporting · ${c.refute} refuting (one per origin)`)}${c.missing ? L(` · ${c.missing} 份依据已删除`, ` · ${c.missing} removed`) : ''}</div>${rows}
      <div class="opp-acts">
        ${c.state === 'confirmed' ? x.btn('opp-claim-undo', L('撤销核对', 'Undo check'), { v: claim.id }) : c.rows.length && c.state !== 'conflict' && !claim.revisedBy ? x.btn('opp-claim-ok', L('我已核对', 'I checked this'), { v: claim.id, k: c.sig }, { cls: 'chip-xs pri', title: okTip }) : ''}
        ${c.rows.length ? rivals.map((r) => x.btn('opp-claim-ok', L(`以这条为准，修订「${esc(r.claim.value)}」`, `This one supersedes "${esc(r.claim.value)}"`), { v: claim.id, k: c.sig, revises: r.claim.id }, { title: okTip })).join('') : ''}
        ${x.btn('opp-ev-open', L('添加依据', 'Add evidence'), { v: claim.id }, { open: w.evidenceFor === claim.id })}${x.btn('opp-claim-del', L('删除', 'Delete'), { v: claim.id })}
      </div>${w.evidenceFor === claim.id ? evidenceForm(v, x) : ''}
    </div>`;
  }

  function claimsBody(v, x) {
    const { L, esc } = x;
    const { ev, w, claims, drafts, gate } = v.detail;
    const f = w.f;
    const form = w.claimOpen ? `<div class="rp-form">${x.input('w:statement', f.statement, L('要核实的那句话', 'The statement to verify'), { max: 200 })}
      <div class="opp-row">${x.input('w:measure', f.measure, L('指标，如 投资额', 'Measure, e.g. investment'), { max: 20 })}${x.input('w:value', f.value, L('数值，如 2 亿美元', 'Value, e.g. $200M'), { max: 40 })}</div>
      <div class="opp-row">${x.input('w:place', f.place, L('地域', 'Place'), { max: 40 })}${x.input('w:stage', f.stage, L('阶段或范围，如 一期', 'Stage or scope'), { max: 40 })}</div>
      <div class="opp-row">${x.input('w:date', f.date, L('日期', 'Date'), { max: 40 })}${x.input('w:version', f.version, L('版本', 'Version'), { max: 40 })}${x.input('w:unit', f.unit, L('单位', 'Unit'), { max: 40 })}</div>
      <div class="rp-form-foot">${x.btn('opp-claim-new', L('取消', 'Cancel'), {}, { cls: 'mini-act' })}${x.btn('opp-claim-add', L('加入', 'Add'), {}, { cls: 'mini-act solid' })}</div></div>` : '';
    return `${gate.why ? `<div class="cp-note ${gate.blocked ? 'err' : 'opp-warn'}">${esc(x.T(gate.why))}</div>` : ''}
      ${ev.conflicts.map((c) => conflictRow(ev, c, x)).join('')}
      ${claims.map((c) => claimItem(v, c, x)).join('') || `<div class="opp-meta">${L('还没有要核实的主张。', 'No claims yet.')}</div>`}
      ${drafts.length ? `<div class="opp-meta">${L('材料里出现的数字，点一下开始核实：', 'Figures in the material. Click one to verify:')}</div><div class="opp-pick">${drafts.map((d, i) => x.btn('opp-claim-pick', `${esc(d.measure ? x.M(d.statement) : d.statement)}${d.roots > 1 ? L(`（${d.roots} 个来源）`, ` (${d.roots} origins)`) : ''}`, { v: i })).join('')}</div>` : ''}
      <div class="opp-acts">${x.btn('opp-claim-new', L('自己写一条', 'Write one'), {}, { open: w.claimOpen })}</div>${form}
      <div class="opp-meta">${L('链接能打开、转发多、有认证或 AI 有把握，都不算核对。只有你确认才会标「已核对」；不核对也可以去掉这条，写别的部分。', 'A working link, many reposts, a badge or a confident AI is not a check. Only you can mark a claim as checked; or drop it and write the rest.')}</div>`;
  }

  function angleItem(v, a, x) {
    const { L, esc } = x;
    const { w, gate } = v.detail;
    const fmt = OP().FORMATS[a.format] || OP().FORMATS.post;
    const outline = w.outlineFor === a.id ? `${x.area('w:outline', w.outline, L('长文提纲', 'Outline'), { rows: 12, max: 20000 })}<div class="opp-acts">${x.btn('opp-outline-copy', L('复制 Markdown', 'Copy Markdown'), {})}<a class="chip-xs" download="outline.md" href="${x.md(w.outline)}">${L('导出 Markdown', 'Export Markdown')}</a></div>` : '';
    return `<div class="opp-item">
      <div class="opp-meta">${x.tag(fmt[x.lang])}${a.mine ? x.tag(L('你的角度', 'Yours'), 'ok') : ''}<b>${esc(x.T(a.title))}</b></div>
      <div class="opp-text">${esc(x.T(a.infoGain))}</div>${a.nextStep ? `<div class="opp-meta">${L('下一步', 'Next')}${L('：', ': ')}${esc(x.T(a.nextStep))}</div>` : ''}
      <div class="opp-acts">${x.btn('opp-write', a.format === 'article' ? L('用提纲写长文', 'Draft from outline') : L('用这个角度写', 'Write this'), { v: a.id }, { cls: 'chip-xs pri', off: gate.blocked || v.o.sending, title: L('到 X 上打开写稿面板并带上材料；点生成按钮之前不调用 AI', 'Opens the drafting panel on X with the material. No AI until you press generate') })}${a.format === 'article' ? '' : x.btn('opp-write', L('改写成长文提纲', 'As an article outline'), { v: a.id, k: 'article' }, { off: gate.blocked || v.o.sending })}${x.btn('opp-outline', L('看提纲', 'Outline'), { v: a.id }, { open: w.outlineFor === a.id })}${a.mine ? x.btn('opp-angle-del', L('删除', 'Delete'), { v: a.id }) : ''}</div>${outline}
    </div>`;
  }

  /** 随打字更新的部分：还缺什么、可以写的角度 */
  function gainLive(v, x) {
    const { L, esc } = x;
    const { w, increment, angles, verdict, needs, gate } = v.detail;
    const started = w.inc.type || w.inc.added || w.inc.known;
    return `${started ? (increment.ok ? `<div class="opp-meta">${x.tag(L('增量成立', 'Adds something'), 'ok')}</div>` : `<div class="opp-meta">${L('还缺', 'Still needed')}${L('：', ': ')}${esc(increment.lacks.map(x.T).join(L('；', '; ')))}</div>`) : ''}
      ${gate.why ? `<div class="cp-note ${gate.blocked ? 'err' : 'opp-warn'}">${esc(x.T(gate.why))}</div>` : ''}
      ${angles.map((a) => angleItem(v, a, x)).join('')}
      ${verdict === 'ready' ? '' : `<div class="empty-card">${verdict === 'watch' ? L('继续观察：现在写只是换一种说法。', 'Keep watching: writing now would only reword it.') : L('还缺材料，先不急着写。', 'More material is needed before writing.')} ${L('需要', 'Needed')}${L('：', ': ')}${esc(needs.map(x.T).join(L('；', '; ')))}</div>`}`;
  }

  function gainBody(v, x) {
    const { L } = x;
    const { w } = v.detail;
    return `<div class="opp-q">${L('读者已经知道什么，看完我的内容能多知道什么？', 'What do readers already know, and what more will they know after reading mine?')}</div>
      ${x.area('i:known', w.inc.known, L('读者已经知道', 'Readers already know'), { rows: 2, max: OP().LIMITS.knownLen })}
      ${x.area('i:added', w.inc.added, L('看完能多知道', 'They will also learn'), { rows: 2, max: OP().LIMITS.gainLen })}
      <div class="opp-pick" role="group" aria-label="${L('增量类型', 'What kind')}">${OP().GAIN_TYPES.map((t) => x.btn('opp-gain', t[x.lang], { v: t.id }, { cls: `chip-xs${w.inc.type === t.id ? ' pri' : ''}`, on: w.inc.type === t.id })).join('')}</div>
      ${x.area('w:own', w.own, L('我的材料：实测记录、数据、步骤（不保存，关掉这个页面就没有了）', 'My material: tests, data, steps (not saved; gone when this page closes)'), { rows: 4, max: 4000 })}
      <div class="opp-acts">${x.btn('opp-gain-save', L('保存说明与角度', 'Save note and angles'), {})}</div>
      <div data-opp-live="gain">${gainLive(v, x)}</div>
      <div class="opp-row">${x.input('w:angleTitle', w.f.angleTitle, L('自己写一个角度', 'Write your own angle'), { max: 120, enter: 'opp-angle-add' })}${x.select({ field: 'w:angleFormat', value: w.f.angleFormat || 'post', label: L('体裁', 'Format'), options: x.pairs(OP().FORMATS) })}${x.btn('opp-angle-add', L('加入', 'Add'), {})}</div>`;
  }

  const DROP_PART = { sourceGroups: ['来源分组', 'Source group'], gaps: ['读者问题', 'Question'], claims: ['主张', 'Claim'], angles: ['角度', 'Angle'] };
  /** 「gaps[2]：…」→「读者问题第 2 项：…」 */
  function dropText(text, x) {
    const m = /^(\w+)\[(\d+)\]：([\s\S]*)$/.exec(text);
    const part = m && DROP_PART[m[1]];
    return part ? x.L(`${part[0]}第 ${m[2]} 项：${m[3]}`, `${part[1]} ${m[2]}: ${x.T(m[3])}`) : x.T(text);
  }

  function aiResult(v, x) {
    const { L, esc } = x;
    const { ai } = v.detail.w;
    const r = ai.result;
    if (!r) return '';
    const REL = { same_origin: L('互相转述', 'Same origin'), complement: L('互相补充', 'Complement'), conflict: L('有分歧', 'Conflict'), uncertain: L('看不出', 'Unclear') };
    const name = (ref) => { const id = ai.refs.S.get(ref); const m = v.detail.ev.members.find((y) => y.source.id === id); return m && m.source.author ? `@${m.source.author}` : ref; };
    const take = (k, i) => x.btn('opp-ai-take', L('采用', 'Use'), { v: i, k });
    return `<div class="opp-ai">${ai.cached ? `<div class="opp-meta">${L('材料没变，用的是刚才的结果，没有再次调用。', 'Material unchanged: showing the previous result, no new call.')}</div>` : ''}
      ${r.sourceGroups.map((g) => `<div class="opp-meta">${x.tag(REL[g.relation], g.relation === 'conflict' ? 'warn' : '')}${esc(g.refs.map(name).join(' '))} ${esc(g.reason)}</div>`).join('')}
      ${r.gaps.map((g, i) => `<div class="opp-item"><div class="opp-q">${esc(g.question)}</div><div class="opp-meta">${esc(OP().ANSWER_STATES[g.answerState][x.lang])}${g.missing ? ` · ${L('还缺', 'Missing')}${L('：', ': ')}${esc(g.missing)}` : ''}</div><div class="opp-acts">${take('gap', i)}</div></div>`).join('')}
      ${r.claims.map((k, i) => `<div class="opp-item"><div class="opp-text">${esc(k.statement)}</div><div class="opp-meta">${esc(k.checkNext)}</div><div class="opp-acts">${take('claim', i)}</div></div>`).join('')}
      ${r.angles.map((a, i) => `<div class="opp-item"><div class="opp-meta">${x.tag(OP().FORMATS[a.format][x.lang])}<b>${esc(a.title)}</b></div><div class="opp-text">${esc(a.infoGain)}</div><div class="opp-acts">${take('angle', i)}</div></div>`).join('')}
      ${r.gaps.length + r.claims.length + r.angles.length ? `<div class="opp-meta">${L('AI 只提建议；采用的主张从「待核实」开始。', 'Suggestions only. Adopted claims start as “To verify”.')}</div>` : `<div class="opp-meta">${L('AI 没有给出合格的建议。', 'No usable suggestions.')}</div>`}</div>`;
  }

  function aiBody(v, x) {
    const { L, esc } = x;
    const { w, preview: p, analysis } = v.detail;
    const { ai } = w;
    if (!ai.open || !p) return `<div class="opp-meta">${L('先看会发送什么，再决定要不要发。', 'See what would be sent before deciding.')}</div><div class="opp-acts">${x.btn('opp-ai-open', L('分析这组选题', 'Analyse this topic'), {}, { cls: 'chip-xs pri' })}</div>${aiResult(v, x)}`;
    const rd = ai.readiness;
    const busy = ai.status === 'loading';
    const comments = analysis.read ? analysis.comments.filter((c) => c.kind !== 'noise').slice(0, 60) : [];
    return `<div class="rp-form">
      <div class="opp-meta">${L(`将发送：来源 ${p.sources}/${p.sourcesTotal} 段、评论 ${p.comments} 条${p.commentsTotal > p.comments ? `（选了 ${p.commentsTotal} 条，超出的不发）` : ''}${p.own ? '、你的材料' : ''}，约 ${p.chars} 字，预计调用 ${p.calls} 次。`, `Will send ${p.sources}/${p.sourcesTotal} source(s), ${p.comments} comment(s)${p.commentsTotal > p.comments ? ` (${p.commentsTotal} selected; the rest are left out)` : ''}${p.own ? ', your material' : ''}; about ${p.chars} characters, ${p.calls} call.`)}</div>
      <div class="opp-meta">${p.truncated.length ? L(`截断或不完整：${p.truncated.join('、')}`, `Truncated or partial: ${p.truncated.join(', ')}`) : L('没有截断。', 'Nothing truncated.')} ${L('账号名、链接、邮箱已去掉，不带你的账号与战略。', 'Handles, links and emails are removed; your account and strategy are not included.')}</div>
      <div class="opp-meta">${L('渠道', 'Channel')}${L('：', ': ')}${esc(rd ? (rd.ready ? rd.channel || L('扩展设置里的模型', 'Model from settings') : (x.lang === 'en' ? 'Not configured or turned off (Settings → AI model)' : rd.reason || '还没有配置')) : L('读取中…', 'Checking…'))}</div>
      ${x.btn('opp-ai-src', L('查看来源内容', 'View source text'), {}, { cls: 'rp-fold', open: Boolean(ai.srcOpen) })}${ai.srcOpen ? v.detail.ev.members.slice(0, 12).map((m) => `<div class="opp-text">${esc(x.short(OP().redact(m.source.text), 160))}</div>`).join('') : ''}
      ${comments.length ? `<div class="opp-meta">${L('要发送的评论：', 'Comments to send:')}</div>${comments.map((c) => x.check('opp-ai-comment', p.chosen.has(c.ref), `${esc(c.ref)} ${esc(x.short(OP().redact(c.text), 60))}`, { v: c.ref })).join('')}` : ''}
      ${w.own.trim() ? x.check('opp-ai-own', w.ownOn, L('带上「我的材料」（先确认没有能认出你的内容）', 'Include “My material” (check it does not identify you)'), {}) : ''}
      ${x.input('w:direction', w.direction, L('补充方向（选填，不要写身份信息）', 'Direction (optional; no personal details)'), { max: 200 })}
      ${ai.error ? `<div class="cp-note err" role="status">${esc(x.T(ai.error))}</div>` : ''}
      <div class="opp-acts">${busy ? `<span class="opp-meta">${L('分析中…', 'Analysing…')}</span>${x.btn('opp-ai-cancel', L('取消', 'Cancel'), {})}` : x.btn('opp-ai-run', L('发送并分析', 'Send and analyse'), {}, { cls: 'chip-xs pri', off: !rd || !rd.ready })}${x.btn('opp-ai-copy', L('复制提示词，自己去问', 'Copy prompt instead'), {}, { off: busy })}${x.btn('opp-ai-open', L('收起', 'Close'), {})}</div>
      ${ai.relayRefs ? `${x.area('a:reply', ai.reply, L('把回复贴回来', 'Paste the reply'), { rows: 4, max: 40000 })}<div class="opp-acts">${x.btn('opp-ai-submit', L('读入回复', 'Read reply'), {})}</div>` : ''}
    </div>${ai.dropped.length ? `<div class="opp-meta">${L('没有采用的部分', 'Rejected parts')}${L('：', ': ')}${esc(ai.dropped.slice(0, 5).map((t) => dropText(t, x)).join(L('；', '; ')))}</div>` : ''}${aiResult(v, x)}`;
  }

  /** 自己的一条帖子：帖子还是回复 · 多久以前 · 多少次曝光 */
  function postFacts(p, x) {
    const { L } = x;
    const kind = OP().isReplyPost(p) ? L('回复', 'Reply') : p.kind === 'article' ? L('长文', 'Article') : L('帖子', 'Post');
    return [kind, x.fmtAgo(p.createdAt, x.now), p.impressions > 0 ? L(`${x.fmtCount(p.impressions)} 次曝光`, `${x.fmtCount(p.impressions)} impressions`) : ''].filter(Boolean).join(' · ');
  }

  /** 搜自己帖子的那一行：输入框、搜索、清除 */
  const findRow = (x, field, value, find, reset, on) => `<div class="opp-row">${x.input(field, value, x.L('搜自己发过的帖子，或粘贴链接', 'Search your posts, or paste a link'), { enter: find })}${x.btn(find, x.L('搜索', 'Search'), {})}${on ? x.btn(reset, x.L('清除', 'Clear'), {}) : ''}</div>`;

  const foundText = (total, shown, x) => (total > shown ? x.L(`找到 ${total} 条，先列最近的 ${shown} 条，多写几个字可以缩小范围`, `${total} found, showing the latest ${shown}; add words to narrow down`) : x.L(`找到 ${total} 条`, `${total} found`));
  const noneText = (words, x) => x.L(`没有找到同时带有这些字的帖子：${x.esc(words)}`, `No post contains all of: ${x.esc(words)}`);

  function ownLists(v, f, x) {
    const { L, esc } = x;
    const row = (p, why) => `<div class="opp-line"><span>${esc(x.short(p.title || p.text, 80) || p.id)}<span class="opp-meta">${postFacts(p, x)}${why ? L(` · 回复了来源里的 @${esc(why)}`, ` · replies to @${esc(why)} in the sources`) : ''}</span></span>${x.btn('opp-own-pick', L('是这条', 'This one'), { v: p.id })}</div>`;
    const part = (title, rows) => (rows.length ? `<div class="wb-part"><h2>${title}</h2>${rows.join('')}</div>` : '');
    if (f.query) return f.total ? part(foundText(f.total, f.hits.length, x), f.hits.map((p) => row(p))) : `<div class="opp-meta">${noneText(f.query, x)}</div>`;
    if (!f.count) return '';
    return (part(L('像是在写这件事的', 'Looks related'), f.related.map((r) => row(r.post, r.target))) + part(L('这之后发的帖子', 'Posted since'), f.recent.map((p) => row(p))) || `<div class="opp-meta">${L('这件事之后还没有新帖子。', 'No new posts since.')}</div>`)
      + `<div class="opp-meta">${L('普通回复没有列在这里，要找就搜。', 'Other replies are not listed; search to find them.')}</div>`;
  }

  function ownBody(v, x) {
    const { L, esc } = x;
    const { ownPost: p, ownFind: f, w } = v.detail;
    if (p) return `<div class="opp-item"><div class="opp-text">${esc(x.short(p.text, 100) || p.id)}</div><div class="opp-acts">${x.btn('opp-seq-pick', L('给这条找续写方向', 'Find a follow-up'), { v: p.id }, { cls: 'chip-xs pri' })}${x.btn('opp-own-clear', L('解除关联', 'Unlink'), {})}</div></div>`;
    return `<div class="opp-meta">${L('发布后，把这件事和你自己的帖子连起来，方便以后续写。别人的帖子不能作为续篇的原帖。', 'After publishing, link this to your own post so you can follow up later. Other people’s posts cannot be a follow-up’s original.')}</div>
      ${findRow(x, 'w:ownRef', w.f.ownRef, 'opp-own-find', 'opp-own-reset', f.query)}
      ${ownLists(v, f, x)}
      <div class="opp-meta">${f.count ? L(`从 @${esc(v.o.handle)} 存在本机的 ${f.count} 条里找，不联网${f.syncedAt ? `（「内容」页上次同步：${x.fmtAgo(f.syncedAt, x.now)}）` : ''}。刚发的没有列出来时，在 X 上打开一次自己的主页，再回来看。`, `Searches the ${f.count} posts of @${esc(v.o.handle)} stored on this computer, offline${f.syncedAt ? `; Content last synced ${x.fmtAgo(f.syncedAt, x.now)}` : ''}. Missing a new post? Open your own profile on X once, then come back.`) : L(`本机还没有 @${esc(v.o.handle)} 的帖子。在 X 上打开「内容」页或自己的主页，再回来看。`, `No posts of @${esc(v.o.handle)} on this computer yet. Open the Content page or your profile on X, then come back.`)}</div>`;
  }

  function detailMain(v, x) {
    const { L, esc } = x;
    const { ev, saved, analysis, claims, angles } = v.detail;
    const open = claims.filter((c) => c.unresolved).length;
    const n = conflictCount(ev);
    const steps = [
      ['sources', L('来源', 'Sources'), String(ev.members.length), sourcesBody],
      ['questions', L('读者问题', 'Reader questions'), analysis.read ? String(analysis.groups.length) : '', questionsBody],
      ['claims', L('主张与证据', 'Claims & evidence'), n ? L(`${n} 处冲突`, `${n} conflict(s)`) : open ? L(`${open} 条待解决`, `${open} open`) : claims.length ? String(claims.length) : '', claimsBody],
      ['gain', L('我能补充什么', 'What I can add'), angles.length ? String(angles.length) : '', gainBody],
      ['ai', L('AI 分析（可选）', 'AI analysis (optional)'), '', aiBody],
      ['own', L('我后来发的帖子', 'My published post'), v.detail.ownPost ? '1' : '', ownBody],
    ].filter(([id]) => id !== 'ai' || v.flags.ai);
    const tab = steps.some(([id]) => id === v.o.tab) ? v.o.tab : 'sources';
    const [next, to] = nextStep(ev, analysis, x);
    const say = `${L('下一步', 'Next')}${L('：', ': ')}${esc(next)}`;
    return `<div class="wb-head">${x.btn('opp-back', L('‹ 返回列表', '‹ Back to list'), {}, { cls: 'wb-back' })}<h1>${esc(ev.title)}</h1>
      <div class="opp-meta">${saved ? x.tag(L('已保存', 'Saved'), 'ok') : ''}${authorsText(ev, x)} · ${rootsText(ev, x)} · ${esc(clueText(ev, x))}</div>
      <div class="opp-meta">${esc([growthText(ev.growth, x), savesText(ev.saves, x)].filter(Boolean).join(' · '))}</div>
      <div class="wb-next">${to === tab ? say : x.btn('opp-sec', `${say} →`, { v: to, k: 'next' }, { cls: 'rp-link' })}</div></div>
      <nav class="wb-steps" aria-label="${L('研究步骤', 'Research steps')}">${steps.map(([id, title, badge]) => x.btn('opp-sec', `${title}${badge ? `<em>${badge}</em>` : ''}`, { v: id }, { cls: 'wb-step', cur: id === tab })).join('')}</nav>
      <div class="wb-sec" data-wb-sec="${tab}">${steps.find(([id]) => id === tab)[3](v, x)}</div>`;
  }

  /* ---------- 改稿规则 ---------- */

  function ruleForm(f, h) {
    const x = helpers(h);
    const { L, esc } = x;
    const rel = f.related;
    const dup = rel ? `<div class="cp-note opp-warn">${rel.similar.map((r) => `<div>${L('已有近似的规则', 'Similar rule')}${L('：', ': ')}${esc(r.text)} ${x.btn('opp-rule-merge', L('用这条更新它', 'Update it with this'), { v: r.id }, { cls: 'rp-link' })}</div>`).join('')}${rel.conflicts.map((c) => `<div>${L('与这条矛盾', 'Conflicts with')}${L('：', ': ')}${esc(c.rule.text)}（${esc(x.T(c.why))}）</div>`).join('')}${x.btn('opp-rule-keep', L('两条都留', 'Keep both'), {}, { cls: 'rp-link' })}</div>` : '';
    const langs = [['', L('不限语言', 'Any language')], ['zh', '中文'], ['en', 'English'], ['ja', '日本語'], ['ko', '한국어']];
    return `<div class="rp-form opp-rule-form"><div class="opp-q">${f.editing ? L('修改规则', 'Edit rule') : L('记一条改稿规则', 'Add a writing rule')}</div>
      ${x.input('r:text', f.text, L('规则，如：出现月租金时注明管理费是否另计', 'Rule, e.g. with monthly rent, say whether fees are extra'), { max: 160 })}
      ${x.input('r:trigger', f.trigger, L('触发词，如 月租+美元（+ 为同时出现）', 'Trigger words, e.g. rent+usd (+ means both)'), { max: 160 })}
      ${x.input('r:exception', f.exception, L('例外：句子里有这些词就不提示', 'Exception: skip when the sentence has these words'), { max: 160 })}
      ${x.input('r:suggestion', f.suggestion, L('提示时给出的建议（选填）', 'Suggestion to show (optional)'), { max: 200 })}
      <div class="opp-pick" role="group" aria-label="${L('问题类型', 'Type')}">${Object.keys(OP().RULE_TYPES).map((k) => x.btn('opp-rule-type', x.T(OP().RULE_TYPES[k]), { v: k }, { cls: `chip-xs${f.type === k ? ' pri' : ''}`, on: f.type === k })).join('')}</div>
      <div class="opp-row">${x.select({ field: 'r:lang', value: f.lang, label: L('语言', 'Language'), options: langs })}${x.select({ field: 'r:format', value: f.format, label: L('体裁', 'Format'), options: [['', L('不限体裁', 'Any format')]].concat(x.pairs(OP().FORMATS)) })}${x.input('r:topic', f.topic, L('主题词（选填）', 'Topic words (optional)'), { max: 80 })}</div>
      ${f.diff ? `<div class="opp-meta">${L('刚才的改动', 'Your edit')}${L('：', ': ')}「${esc(f.diff.before)}」→「${esc(f.diff.after)}」 ${f.example ? '' : x.btn('opp-rule-example', L('存为例子（会去掉账号与链接）', 'Keep as example (handles and links removed)'), {}, { cls: 'rp-link' })}</div>` : ''}
      ${f.example ? `<div class="opp-meta">${L('例子', 'Example')}${L('：', ': ')}${esc(f.example)}</div>` : ''}${dup}
      <div class="rp-form-foot">${x.btn('opp-rule-cancel', L('取消', 'Cancel'), {}, { cls: 'mini-act' })}${x.btn('opp-rule-save', L('保存规则', 'Save rule'), {}, { cls: 'mini-act solid' })}</div></div>`;
  }

  function rulesPage(v, x) {
    const { L, esc } = x;
    const { o, rules } = v;
    const name = { zh: '中文', en: 'English', ja: '日本語', ko: '한국어' };
    const list = rules.slice().sort((a, b) => b.updatedAt - a.updatedAt).map((r) => `<div class="opp-item${r.enabled ? '' : ' off'}">
        <div class="opp-meta">${x.tag(x.T(OP().RULE_TYPES[r.type]))}<b>${esc(r.text)}</b></div>
        <div class="opp-meta">${L('触发', 'Trigger')}${L('：', ': ')}${esc(r.trigger)}${r.exception ? ` · ${L('例外', 'Exception')}${L('：', ': ')}${esc(r.exception)}` : ''}</div>
        <div class="opp-meta">${esc([r.lang ? name[r.lang] : '', r.format ? OP().FORMATS[r.format][x.lang] : '', r.topic].filter(Boolean).join(' · ') || L('这个账号的所有草稿', 'All drafts of this account'))}${r.example ? `<br>${esc(r.example)}` : ''}</div>
        <div class="opp-acts">${x.btn('opp-rule-toggle', r.enabled ? L('停用', 'Disable') : L('启用', 'Enable'), { v: r.id, k: r.enabled ? '0' : '1' })}${x.btn('opp-rule-edit', L('修改', 'Edit'), { v: r.id })}${x.btn('opp-rule-del', o.armed === `rule:${r.id}` ? L('再点一次确认删除', 'Click again to delete') : L('删除', 'Delete'), { v: r.id })}</div>
      </div>`).join('');
    return `<div class="wb-head"><h1>${L('改稿规则', 'Writing rules')}</h1><div class="opp-meta">${L('只用于这个账号，存在本机，不同步。在 X 上写稿时最多提示 3 条，由你决定要不要改；不会自动学习。', 'For this account only, stored on this device, not synced. At most 3 reminders while drafting on X; you decide. Nothing is learned automatically.')}</div></div>
      ${o.undoRule ? `<div class="opp-meta">${L('已删除一条规则', 'Rule deleted')} ${x.btn('opp-rule-undo', L('撤销', 'Undo'), {}, { cls: 'rp-link' })}</div>` : ''}
      ${o.rule && o.rule.where === 'page' ? ruleForm(o.rule, x) : `<div class="opp-acts">${x.btn('opp-rule-new', L('记一条改稿规则', 'Add a rule'), {}, { cls: 'chip-xs pri' })}</div>`}
      ${list || `<div class="empty-card">${L('还没有规则。', 'No rules yet.')}</div>`}`;
  }

  /* ---------- 续写 ---------- */

  function sequelSide(v, x) {
    const { L, esc } = x;
    const { found: f } = v;
    const on = v.o.seq ? v.o.seq.parentId : '';
    if (!f.count) return `<div class="empty-card">${L('还没有同步到你的帖子。在 X 上打开一次「内容」页就有了。', 'None of your posts are synced yet. Open the Content page on X once.')}</div>`;
    const status = f.query ? (f.total ? foundText(f.total, f.rows.length, x) : noneText(f.query, x))
      : L(`选一条自己发过的帖子，下面是最近的 ${f.rows.length} 条。${f.hidden ? '回复没有列出来，要找就搜。' : ''}`, `Pick one of your own posts. The latest ${f.rows.length} are below.${f.hidden ? ' Replies are not listed; search to find them.' : ''}`);
    return `${findRow(x, 'o:seqFind', v.o.f.seqFind, 'opp-mine-find', 'opp-mine-reset', f.query)}
      <div class="sub-status">${status}${f.fresh ? L(`。另有 ${f.fresh} 条刚发的，等「内容」页同步到才能续写`, `. ${f.fresh} more just posted; they can be followed up once the Content page syncs them`) : ''}</div>
      ${f.rows.map((p) => x.btn('opp-seq-pick', `<b class="wb-t">${esc(x.short(p.title || p.text, 80))}</b><span class="wb-m">${postFacts(p, x)}</span>`, { v: p.id }, { cls: 'wb-row', cur: String(p.id) === on })).join('')}`;
  }

  function sequelMain(v, x) {
    const { L, esc } = x;
    const { o, sequel: sv } = v;
    const sq = o.seq;
    const { box } = sv;
    const G = { case: L('案例', 'Case'), qa: L('回答提问', 'Answer'), fix: L('订正', 'Correction'), data: L('数据', 'Data') };
    const part = (title, body) => `<section class="wb-part"><h2>${title}</h2>${body}</section>`;
    const feedback = `${sv.window.recheck ? `<div class="opp-meta">${L('发布不到两小时，可以手动看看已读到的评论。', 'Posted under two hours ago; you can review comments already read.')}</div>` : ''}
      ${x.area('s:feedback', box.feedback, L('粘贴评论，每行一条', 'Paste comments, one per line'), { rows: 4, max: 40000 })}
      <div class="opp-acts">${x.btn('opp-seq-local', L('整理评论（含在 X 上读到的）', 'Sort comments (including those read on X)'), {})}</div>
      ${sv.checklist.slice(0, 6).map((c) => `<div class="opp-line"><span>${x.tag(G[c.value])}${esc(x.T(c.ask))}：${esc(x.short(c.text, 60))}${c.askers > 1 ? `（${L(`${c.askers} 人`, `${c.askers} people`)}）` : ''}</span>${x.btn('opp-seq-use', L('用这个', 'Use'), { v: c.id })}</div>`).join('') || `<div class="opp-meta">${L(`已读 ${sv.read} 条，没有具体反馈。`, `${sv.read} read, no specific feedback.`)}</div>`}`;
    const records = `${x.area('s:records', box.records, L('日期、做法、结果、失败（不保存）', 'Dates, steps, results, failures (not saved)'), { rows: 4, max: 6000 })}
      ${sv.records.length ? `<div class="opp-meta">${L('或选几条自己的帖子当材料：', 'Or use some of your posts:')}</div>${sv.records.map((p) => x.check('opp-seq-record', Boolean(box.picked[p.id]), esc(x.short(p.text, 50)), { v: p.id })).join('')}` : ''}
      <div class="opp-acts">${x.btn('opp-seq-material', L('放进本次素材', 'Add to material'), {})}${x.btn('opp-seq-outline', L('整理成长文提纲', 'Turn into an outline'), {})}</div>
      ${box.outline ? `${x.area('s:outline', box.outline, L('长文提纲', 'Article outline'), { rows: 10, max: 20000 })}<div class="opp-acts">${x.btn('opp-seq-copy', L('复制 Markdown', 'Copy Markdown'), {})}<a class="chip-xs" download="outline.md" href="${x.md(box.outline)}">${L('导出 Markdown', 'Export Markdown')}</a></div>` : ''}`;
    const directions = `<div data-opp-live="sequel">${sequelLive(v, x)}</div>
      ${sv.window.revise ? `<div class="opp-row">${x.input('s:before', box.before, L('原说法', 'Original wording'), { max: 120 })}${x.input('s:after', box.after, L('改成', 'Changed to'), { max: 120 })}${x.btn('opp-seq-v2', L('记为当天订正', 'Record as a correction'), {})}</div>` : ''}`;
    const picked = sq.value ? `<div class="opp-item"><div class="opp-meta">${x.tag(G[sq.value] || sq.value, 'ok')}<b>${esc(sq.valueNote)}</b></div></div>` : `<div class="opp-meta">${L('还没选补充什么，也可以到 X 上再选。', 'Nothing chosen yet. You can also choose on X.')}</div>`;
    const go = `${picked}${sq.material ? `<div class="opp-meta">${L(`带上本次素材 ${[...sq.material].length} 字`, `Material: ${[...sq.material].length} characters`)} ${x.btn('opp-seq-unmaterial', L('清空', 'Clear'), {}, { cls: 'rp-link' })}</div>` : ''}
      <div class="opp-acts">${x.btn('opp-seq-send', `${L('到 X 上写续篇', 'Write the follow-up on X')} ↗`, {}, { cls: 'chip-xs pri', off: Boolean(o.sending) })}</div>`;
    return `<div class="wb-head">${x.btn('opp-back', L('‹ 返回列表', '‹ Back to list'), {}, { cls: 'wb-back' })}<h1>${L('给这条帖子找续写方向', 'Find a follow-up for this post')}</h1>
      <div class="opp-text">${esc(x.short(sq.parentText, 400))}</div><div class="opp-meta">${sq.at ? `${x.fmtAgo(sq.at, x.now)} · ` : ''}${x.link(`https://x.com/${o.handle}/status/${sq.parentId}`, L('在 X 上打开', 'Open on X'))}</div></div>
      ${part(L('读者反馈', 'Reader feedback'), feedback)}${part(L('我的实践记录', 'My records'), records)}${part(L('可以往哪边写', 'Where it could go'), directions)}${part(L('带到 X 写', 'Take it to X'), go)}`;
  }

  function sequelLive(v, x) {
    const { L, esc } = x;
    const sv = v.sequel;
    return sv.directions.length ? sv.directions.map((d, i) => `<div class="opp-item"><div class="opp-meta">${x.tag(OP().DIRECTIONS[d.id][x.lang])}</div><div class="opp-meta">${L('沿用', 'Keeps')}${L('：', ': ')}${esc(x.T(d.keep).replace(/^沿用/, ''))}</div><div class="opp-meta">${L('新增', 'Adds')}${L('：', ': ')}${esc(x.T(d.gain))}</div><div class="opp-meta">${L('还缺', 'Needs')}${L('：', ': ')}${esc(x.T(d.lack))}</div><div class="opp-acts">${x.btn('opp-seq-dir', L('按这个写', 'Use this'), { v: i })}</div></div>`).join('') : `<div class="opp-meta">${L('还没有新反馈或新材料。只换标题不建议再发一条。', 'No new feedback or material yet. A new title alone is not worth another post.')}</div>`;
  }

  /* ---------- 今日简报 ---------- */

  /** 没备好的原因，或现在的进度 */
  function briefStatus(b, x, who) {
    const { L } = x;
    const { run, usage, plan } = b;
    if (b.busy) return L('正在后台准备，好一条出现一条。', 'Preparing in the background. Items appear one by one.');
    const text = {
      stale_hot: L(`@${who} 的热点有一阵没更新了。用这个账号在 X 上打开「热点」刷新一下，就会接着准备。`, `The hot list of @${who} is out of date. Refresh it on X with this account and preparation continues.`),
      no_topic: L('热点里暂时没有值得写的新选题，稍后会自动再看。', 'Nothing worth writing in the hot list right now. It will check again later.'),
      manual_mode: L('现在是手动转交模式，后台不能自动调用 AI。到设置的「AI 模型」里换成 API 或 ChatGPT 账号。', 'AI is in manual mode, so nothing can run in the background. Switch to an API or ChatGPT account in settings.'),
      budget_exhausted: L('「AI 模型」里的每日预算用完了（几个账号共用），明天再备。', 'The daily AI budget, shared by all accounts, is used up. It continues tomorrow.'),
      brief_quota: L(`这个账号今天的 ${plan.ai} 次 AI 调用用完了，明天再备。`, `This account’s ${plan.ai} AI calls for today are used up. It continues tomorrow.`),
      fx_busy: L('查评论太快，先停一下，几分钟后接着备。', 'Comment lookups hit the per-minute limit. It continues in a few minutes.'),
      slot_quota: L('这一批能用的 AI 次数用完了，没有凑够条数。', 'This batch used up its AI calls before it was complete.'),
      ai_not_ready: x.T(run.text),
    }[run.code];
    if (run.status === 'failed') return `${L('AI 这次没有成功', 'The AI call failed')}${run.text ? `${L('：', ': ')}${x.T(run.text)}` : ''}${usage.ai < plan.ai ? L(' 半小时后会自动再试。', ' It retries in half an hour.') : ''}`;
    if (text || run.status || usage.held) return text || '';
    return b.slots ? L(`到时间了。X 上登录着 @${who} 时，5 分钟内会开始准备。`, `It is time. Preparation starts within 5 minutes while X is open and signed in as @${who}.`) : L(`今天的还没开始。${plan.times[0]} 以后，X 上登录着 @${who} 时会自动准备。`, `Not started yet. It runs after ${plan.times[0]} while X is open and signed in as @${who}.`);
  }

  const STAGES = { cold_start: ['冷启动', 'Cold start'], precise_growth: ['精准增长', 'Focused growth'], brand_building: ['专业品牌建设', 'Brand building'], commercial: ['商业转化', 'Commercial'], steady: ['稳定运营', 'Steady'] };
  const OLD_MS = 6 * 3600000;

  /** 怎么发：AI 按备好时的数据与账号的阶段、赛道给建议，用户选。没有建议的先按回复原帖 */
  function sendPart(it, as, x) {
    const { L, esc } = x;
    const { how, pulse, fit } = it;
    const picks = Object.entries(OP().SENDS).map(([id, s]) => x.btn('opp-brief-send', `${s[x.lang]}${how && how.as === id ? `<em>${L('AI 建议', 'AI pick')}</em>` : ''}`, { v: it.id, k: id }, { cls: `br-send${id === as ? ' on' : ''}`, on: id === as })).join('');
    const seen = pulse ? `${L(`${x.fmtAgo(pulse.at, x.now)}读到`, `read ${x.fmtAgo(pulse.at, x.now)}`)}${pulse.views === null ? '' : L(` ${x.fmtCount(pulse.views)} 次浏览`, ` ${x.fmtCount(pulse.views)} views`)}${pulse.perHour === null ? '' : L(`、每小时约 ${x.fmtCount(pulse.perHour)}`, `, about ${x.fmtCount(pulse.perHour)}/h`)}` : '';
    const stage = fit ? `${L(`你在「${STAGES[fit.stage][0]}」阶段`, `your stage: ${STAGES[fit.stage][1]}`)}` : '';
    const track = !fit ? '' : fit.track ? L(`命中${fit.core ? '核心' : '延伸'}赛道「${fit.track}」`, `matches your ${fit.core ? 'core' : 'extended'} track "${fit.track}"`) : L('没有命中你设的赛道关键词', 'no match with your track keywords');
    const notes = !how ? [L('这条没有 AI 建议，先按回复原帖。', 'No AI suggestion for this one, so it starts as a reply.')] : [
      `${L('依据：', 'Based on: ')}${[seen, stage, track].filter(Boolean).join(L('；', '; '))}${L('。', '.')}`,
      fit ? '' : L('还没设置账号战略，建议里没有算上运营阶段和赛道。', 'No account strategy yet, so stage and tracks were not considered.'),
      pulse && x.now - pulse.at > OLD_MS ? L('数据是几个小时前的，发之前看一眼原帖现在还有没有人在聊。', 'These numbers are hours old. Check whether the post is still active before you send.') : '',
      how.also.length ? L(`还可以顺手：${how.also.map((k) => OP().ALSO[k].zh).join('、')}。这些由你自己在 X 上点。`, `You could also: ${how.also.map((k) => OP().ALSO[k].en).join(', ')}. You do these yourself on X.`) : ''];
    return `<div class="br-part"><h4>${L('怎么发', 'How to send it')}</h4><div class="br-sends" role="group" aria-label="${L('怎么发', 'How to send it')}">${picks}</div>${how && how.why ? `<p>${esc(how.why)}</p>` : ''}${notes.filter(Boolean).map((t) => `<p class="opp-meta">${esc(t)}</p>`).join('')}</div>`;
  }

  function briefCard(v, it, x) {
    const { L, esc } = x;
    const { o } = v;
    const on = o.pick[it.id] || 0;
    const as = o.send[it.id] || (it.how ? it.how.as : 'reply');
    const url = `https://x.com/${it.author || 'i/web'}/status/${it.id}`;
    const facts = [it.authors > 1 ? L(`${it.authors} 位作者在说这件事`, `${it.authors} authors on this`) : '', it.replies ? L(`${x.fmtCount(it.replies)} 条回复`, `${x.fmtCount(it.replies)} replies`) : '', it.publishedAt ? L(`${x.fmtAgo(it.publishedAt, x.now)}发布`, `posted ${x.fmtAgo(it.publishedAt, x.now)}`) : ''].filter(Boolean);
    const part = (title, body) => `<div class="br-part"><h4>${title}</h4>${body}</div>`;
    const readers = it.readers.length ? `<ul>${it.readers.map((r) => `<li>${esc(r.question)}${r.askers > 1 ? ` <span class="opp-meta">${L(`${r.askers} 人问到`, `asked by ${r.askers}`)}</span>` : ''}</li>`).join('')}</ul>`
      : `<p class="opp-meta">${it.sample ? L(`读到 ${it.sample} 条评论，没有还没答清楚的问题。`, `${it.sample} comment(s) read, no open question.`) : L('还没读到评论，不知道读者在问什么。', 'No comments read yet, so reader questions are unknown.')}</p>`;
    const verify = it.verify.length ? `<ul>${it.verify.map((c) => `<li><b>${esc(c.figure)}</b> ${esc(c.claim)}${c.where ? `<div class="opp-meta">${L('去哪里核对：', 'Where to check: ')}${esc(c.where)}</div>` : ''}</li>`).join('')}</ul>` : `<p class="opp-meta">${L('没有挑出要核实的数字。', 'No figure was flagged.')}</p>`;
    const open = o.briefOpen === it.id;
    const half = !open && String(o.say[it.id] || '').trim() ? ` ${x.tag(L('写了一半', 'Half written'))}` : '';
    const head = `<h3>${x.btn('opp-brief-open', `<span>${esc(it.topic)}</span>`, { v: it.id }, { cls: 'br-top', open })}</h3>`;
    if (!open) return `<article class="opp-item br-card br-min"><div>${head}<div class="opp-meta">${it.why ? esc(x.short(it.why, 60)) : facts.map(esc).join(' · ')}${half}</div></div>${x.btn('opp-brief-skip', L('跳过', 'Skip'), { v: it.id })}</article>`;
    return `<article class="opp-item br-card">
      ${head}
      <div class="opp-meta">${[esc(`@${it.author}`), ...facts.map(esc)].join(' · ')} · ${x.link(url, L('原帖 ↗', 'Original ↗'))}</div>
      ${it.why ? part(L('为什么值得写', 'Why it is worth writing'), `<p>${esc(it.why)}</p>`) : ''}
      ${part(L('读者在问', 'Readers ask'), readers)}
      ${part(L('动笔前先核实', 'Verify first'), verify)}
      ${part(L('选一个角度', 'Pick an angle'), `<div class="br-angles" role="group" aria-label="${L('角度', 'Angle')}">${it.angles.map((a, i) => x.btn('opp-brief-angle', `<b>${esc(a.title)}</b><span>${esc(a.gain)}</span>`, { v: it.id, k: String(i) }, { cls: `br-angle${i === on ? ' on' : ''}`, on: i === on })).join('')}</div>`)}
      ${sendPart(it, as, x)}
      ${part(L('你只需要补这一句', 'Add just this one line'), `<p class="opp-q">${esc(it.ask)}</p>${x.area(`b:${it.id}`, o.say[it.id], it.ask, { rows: 3, max: OP().LIMITS.gainLen, ph: L(`写你自己知道的，AI 不会替你写这一句（最多 ${OP().LIMITS.gainLen} 字）`, `Write what you know. AI will not write this for you (up to ${OP().LIMITS.gainLen} characters)`) })}`)}
      <div class="opp-acts">${x.btn('opp-brief-write', { reply: L('去 X 写回复', 'Write a reply on X'), quote: L('去 X 写引用', 'Write a quote on X'), post: L('去 X 写新帖', 'Write a post on X') }[as], { v: it.id }, { cls: 'chip-xs pri', off: o.sending, title: L('到 X 上打开写稿面板并带上这些材料；点生成按钮之前不调用 AI', 'Opens the drafting panel on X with this material. No AI until you press generate') })}${x.btn('opp-brief-detail', L('看详情', 'Details'), { v: it.id })}${x.btn('opp-brief-skip', L('跳过', 'Skip'), { v: it.id })}</div>
    </article>`;
  }

  function briefPage(v, x) {
    const { L, esc } = x;
    const b = v.brief;
    const { left, plan, stats: s } = b;
    const who = esc(v.o.handle);
    const status = briefStatus(b, x, v.o.handle);
    const done = b.items.filter((it) => it.status !== 'new');
    const rare = s.days >= 10 && s.used < s.days;
    const settings = ['manual_mode', 'ai_not_ready', 'budget_exhausted'].includes(b.run.code) && !b.busy ? x.btn('opp-settings', L('打开设置', 'Open settings'), {}) : '';
    const nameOf = (it) => `${it.day === b.day ? '' : it.day === b.yesterday ? L('昨天 ', 'Yesterday ') : `${it.day.slice(5)} `}${it.batch || L('其他', 'Other')}`;
    const groups = [...new Set(left.map(nameOf))].map((name) => [name, left.filter((it) => nameOf(it) === name)]);
    const then = b.usage.held ? L('今天清除过，不再自动备，明天继续。', 'Cleared today, so it resumes tomorrow.') : b.busy ? '' : b.all ? L('今天的几批都备过了。', 'All of today’s batches are done.') : b.next ? L(`下一批在 ${b.next} 以后。`, `The next batch comes after ${b.next}.`) : '';
    const when = L(`每天 ${plan.items} 条，在 ${plan.times.join('、')} 以后、X 上登录着 @${who} 时自动备好。${then}`, `${plan.items} a day, prepared after ${plan.times.join(', ')} while X is open and signed in as @${who}. ${then}`);
    return `<div class="wb-head br-head"><h1>${L('今日简报', 'Today’s brief')}</h1>
        ${b.busy || !b.canRun ? '' : x.btn('opp-brief-run', b.items.some((it) => it.day === b.day) ? L(`再找 ${b.ask} 条`, `Find ${b.ask} more`) : L('现在备', 'Prepare now'), {}, { cls: 'mini-act', title: L('用今天剩下的次数准备', 'Uses what is left of today’s calls') })}</div>
      <p class="opp-meta">${when.trim()} ${x.btn('opp-settings', L('改条数和时间', 'Change count and times'), {}, { cls: 'rp-link' })}</p>
      <p class="opp-meta">${L(`挑一条，补一句，去 X 写。今天用了 AI ${b.usage.ai}/${plan.ai} 次${v.flags.fx ? `，自动查了 ${b.fxUsed}/${plan.fx} 条帖子的评论${b.fxUsed > b.usage.fx ? '（几个账号合计）' : ''}` : ''}。`, `Pick one, add a line, write on X. Today: ${b.usage.ai}/${plan.ai} AI calls${v.flags.fx ? `, ${b.fxUsed}/${plan.fx} comment lookups${b.fxUsed > b.usage.fx ? ' (all accounts)' : ''}` : ''}.`)}</p>
      ${status ? `<div class="cp-note${b.run.status === 'failed' && !b.busy ? ' err' : ''}" role="status">${esc(status)}${settings ? `<div class="opp-acts">${settings}</div>` : ''}</div>` : ''}
      ${groups.map(([name, list]) => `<section class="wb-part"><h2>${name}<em class="br-n">${list.length}</em></h2>${list.map((it) => briefCard(v, it, x)).join('')}</section>`).join('')}
      ${b.items.length && !left.length ? `<div class="empty-card">${L('备好的都处理完了。', 'Everything prepared so far is done.')}</div>` : ''}
      ${done.length ? `<div class="wb-part"><h2>${L('处理过的', 'Handled')}</h2>${done.map((it) => `<div class="opp-line"><span>${x.tag(it.status === 'used' ? L('拿去写了', 'Opened on X') : L('跳过', 'Skipped'), it.status === 'used' ? 'ok' : '')}${esc(it.topic)}</span>${x.btn('opp-brief-back', L('放回去', 'Put back'), { v: it.id }, { cls: 'rp-link' })}</div>`).join('')}</div>` : ''}
      ${s.made ? `<p class="opp-meta br-stats">${L(`近 14 天：备了 ${s.made} 条，拿去写了 ${s.used} 条，跳过 ${s.skipped} 条。`, `Last 14 days: ${s.made} prepared, ${s.used} opened on X, ${s.skipped} skipped.`)}${rare ? L('平均一天用不到一条，可以在设置里关掉，省下 AI 调用。', ' Fewer than one a day is used: you can turn it off in settings to save AI calls.') : ''}</p>` : ''}
      <p class="opp-meta">${L('内容由 AI 根据已读到的帖子和评论归纳，数字没有核实过。', 'Summarised by AI from posts and comments already read. Figures are not verified.')}</p>`;
  }

  /* ---------- 工作台整页 ---------- */

  const GUIDE = {
    ideas: (L) => [L('从左边选一件事开始', 'Pick an event on the left'), [
      [L('收材料', 'Collect'), L('在 X 的「热点」里点「+ 研究」，或在帖子旁的评估面板点「收进选题工作台」。自己的资料用上面的「导入」。', 'Use “+ Research” in the hot list on X, or “Add to workbench” in the evaluation panel. Use Import above for your own material.')],
      [L('想清楚', 'Think'), L('看读者还在问什么、哪些数字要先核实、你能多写什么。', 'See what readers still ask, which figures to verify and what you can add.')],
      [L('回 X 写', 'Write on X'), L('点「用这个角度写」，会打开原帖和写稿面板，材料一起带过去。', '“Write this” opens the original post and the drafting panel with the material attached.')],
    ]],
    sequel: (L) => [L('从左边选一条自己的帖子', 'Pick one of your posts on the left'), [
      [L('看反馈', 'Feedback'), L('把评论贴进来，或用在 X 上读到的，整理出读者还缺什么。', 'Paste comments or use those read on X to see what readers still miss.')],
      [L('补记录', 'Records'), L('写下你的实践：日期、做法、结果、失败。', 'Note what you did: dates, steps, results, failures.')],
      [L('回 X 写', 'Write on X'), L('选好方向后到 X 的续篇面板里写。', 'Choose a direction, then write in the follow-up panel on X.')],
    ]],
  };
  function guide(view, x) {
    const [title, steps] = GUIDE[view](x.L);
    return `<div class="wb-guide"><h1>${title}</h1><ol>${steps.map(([a, b]) => `<li><b>${a}</b>${b}</li>`).join('')}</ol><p class="opp-meta">${x.L('打开、排序、切换都不联网，也不调用 AI。', 'Opening, sorting and switching use no network and no AI.')}</p></div>`;
  }

  function topBar(v, x) {
    const { L, esc } = x;
    const { o } = v;
    const tabs = [['brief', `${L('今日简报', 'Today’s brief')}${v.briefs ? `<em>${v.briefs}</em>` : ''}`], ['ideas', L('选题', 'Topics')], ['sequel', L('续写', 'Follow-ups')], ['rules', L('改稿规则', 'Rules')]].filter(([id]) => id !== 'brief' || v.flags.briefFor.includes(o.handle));
    const accounts = v.accounts || [];
    const who = accounts.length > 1 ? x.select({ doing: 'wb-account', value: o.handle, label: L('账号', 'Account'), options: accounts.map((a) => [a, `@${a}`]) }) : `<span class="wb-who">@${esc(o.handle)}</span>`;
    return `<div class="wb-brand">${L('选题工作台', 'Topic workbench')}</div>
      <nav class="wb-tabs" aria-label="${L('工作台', 'Workbench')}">${tabs.map(([id, t]) => x.btn('opp-view', t, { v: id }, { cls: 'wb-tab', cur: o.view === id })).join('')}</nav>
      <div class="wb-tools">${who}${o.view === 'ideas' ? x.btn('opp-import-open', L('导入', 'Import'), {}, { cls: 'mini-act', open: Boolean(o.importOpen) }) : ''}${x.btn('opp-settings', L('设置', 'Settings'), {}, { cls: 'mini-act' })}</div>`;
  }

  function toast(v, x) {
    const { L } = x;
    const { o } = v;
    const undo = o.undo && o.noteKind === 'ok' ? x.btn('opp-undo', L('撤销', 'Undo'), { k: 'toast' }, { cls: 'rp-link' }) : '';
    return `${o.fx ? `<div class="wb-toast">${L('正在读取公开资料…', 'Reading public data…')} ${x.btn('opp-fx-cancel', L('取消', 'Cancel'), {}, { cls: 'rp-link' })}</div>` : ''}${o.note ? `<div class="wb-toast${o.noteKind === 'err' ? ' err' : ''}">${x.note(o.note, o.noteKind)}${undo}${x.btn('opp-note-x', '×', {}, { cls: 'wb-x', title: L('关闭提示', 'Dismiss') })}</div>` : ''}`;
  }

  /** 工作台的四块；open 表示右边有内容（窄窗口里只显示一边） */
  function board(v, h) {
    const x = helpers(h);
    const { o } = v;
    const out = { view: o.view, open: o.view === 'rules', top: topBar(v, x), side: '', main: '', toast: toast(v, x) };
    if (v.loading) return Object.assign(out, { main: `<div class="empty-card">${x.L('正在读取本机的研究记录…', 'Loading saved research…')}</div>` });
    const broken = o.loadError && o.loadError !== 'unavailable' ? x.note(OP().errorText(o.loadError), 'err') : '';
    if (o.view === 'rules') return Object.assign(out, { main: broken + rulesPage(v, x) });
    if (o.view === 'brief') return Object.assign(out, { open: true, main: broken + briefPage(v, x) });
    if (o.view === 'sequel') return Object.assign(out, { open: Boolean(v.sequel), side: sequelSide(v, x), main: broken + (v.sequel ? sequelMain(v, x) : guide('sequel', x)) });
    return Object.assign(out, { open: Boolean(v.detail || o.importOpen), side: ideasSide(v, x), main: broken + (o.importOpen ? importForm(o, x) : v.detail ? detailMain(v, x) : guide('ideas', x)) });
  }

  /** 打字时只换这一小块 */
  const live = (v, h) => { const x = helpers(h); return v.detail ? gainLive(v, x) : v.sequel ? sequelLive(v, x) : ''; };

  /* ---------- 写稿面板 ---------- */

  /** 面板上半部：从哪个角度写、将发送的材料、本地提纲 */
  function copilotHead(cv, h) {
    const x = helpers(h);
    const { L, esc } = x;
    const r = cv.research;
    if (!r) return '';
    const fmt = cv.sends ? '' : x.tag(OP().FORMATS[r.formatIntent][x.lang], 'ok'); // 面板上有「怎么发」一行时不再另标
    const on = cv.items.filter((i) => i.on).length;
    if (cv.coarse) return `<div class="opp-cp" data-opp-research="1"><div class="opp-meta">${fmt}<b>${esc(x.T(r.angle.title))}</b></div><div class="opp-meta">${L('粗鄙流不带研究材料与改稿规则，只写进你自己填的思路；没核实的数字仍会标出来。', 'Coarse Satire does not receive the research material or rules, only your own direction. Unverified figures are still marked.')}</div></div>`;
    const items = cv.open ? cv.items.map((i) => x.check('opp-cp-item', i.on, `<b>${esc(x.T(OP().ITEM_LABELS[i.kind]))}</b> ${esc(x.short(i.text, 90))}`, { v: i.id })).join('') : '';
    return `<div class="opp-cp" data-opp-research="1">
      <div class="opp-meta">${fmt}<b>${esc(x.T(r.angle.title))}</b> ${x.btn('opp-cp-back', `${L('回到工作台', 'Back to workbench')} ↗`, { v: 'gain' }, { cls: 'rp-link' })}</div>
      ${cv.gate.why ? `<div class="cp-note ${cv.gate.blocked ? 'err' : 'opp-warn'}">${esc(x.T(cv.gate.why))} ${x.btn('opp-cp-back', `${L('去核实', 'Verify')} ↗`, { v: 'claims' }, { cls: 'rp-link' })}</div>` : ''}
      ${r.increment.length ? `<div class="opp-meta">${L('这次的补充还缺', 'What you add still lacks')}${L('：', ': ')}${esc(r.increment.map(x.T).join(L('；', '; ')))}</div>` : ''}
      ${x.btn('opp-cp-items', L(`将发送的材料（${on}/${cv.items.length}）`, `Material to send (${on}/${cv.items.length})`), {}, { cls: 'rp-fold', open: cv.open })}
      ${items}${cv.open ? `<div class="opp-meta">${L('除了上面的原帖，只发送勾选的；点生成按钮之后才会调用 AI。原来的写稿设置（分身、战略、语言）照常使用。', 'Besides the post above, only ticked items are sent, and only after you press the generate button. Your usual drafting settings still apply.')}</div>` : ''}
      ${r.formatIntent === 'article' ? `<div class="opp-meta">${L('长文提纲（可直接改，不需要 AI）', 'Article outline (editable, no AI needed)')}</div>${x.area('c:outline', r.outline, L('长文提纲', 'Article outline'), { rows: 10, max: 20000 })}
        <div class="opp-acts">${x.btn('opp-cp-outline-copy', L('复制 Markdown', 'Copy Markdown'), {})}<a class="chip-xs" download="outline.md" data-opp-md="outline" href="${x.md(r.outline)}">${L('导出 Markdown', 'Export Markdown')}</a></div>` : ''}
    </div>`;
  }

  /** 会随打字变化的提示：规则命中、没核实的地方、材料里找不到的数字 */
  function copilotLive(cv, h) {
    const x = helpers(h);
    const { L, esc } = x;
    const hits = cv.hits.map(({ rule, hit }) => `<div class="opp-item"><div class="opp-meta">${x.tag(x.T(OP().RULE_TYPES[rule.type]))}<b>${esc(rule.text)}</b></div>
      <div class="opp-meta">「${esc(hit.snippet)}」${rule.suggestion && rule.suggestion !== rule.text ? ` → ${esc(rule.suggestion)}` : ''}</div>
      <div class="opp-acts">${x.check('opp-cp-rule-use', cv.chosen.includes(rule.id), L('写稿时带上这条', 'Send with the draft request'), { v: rule.id })}${x.btn('opp-cp-rule-skip', L('这次忽略', 'Ignore once'), { v: rule.id })}</div></div>`).join('');
    const loose = cv.research && (cv.loose.numbers.length || cv.loose.links.length) ? `<div class="cp-note opp-warn">${L('材料里找不到，发布前自己核对', 'Not in the material; check before posting')}${L('：', ': ')}${esc(cv.loose.numbers.concat(cv.loose.links).join(L('、', ', ')))}</div>` : '';
    return `${hits ? `<div class="opp-meta">${L('写前检查', 'Pre-writing check')}</div>${hits}` : ''}${loose}${cv.research && cv.hasDraft && cv.problem ? `<div class="cp-note err" role="status">${esc(cv.problem)}</div>` : ''}`;
  }

  /** 草稿下方：提示、检查清单、采用与复制 */
  function copilotFoot(cv, cp, h) {
    const x = helpers(h);
    const { L } = x;
    const r = cv.research;
    const live = `<div class="opp-live" data-opp-live="1">${copilotLive(cv, x)}</div>`;
    const rule = cv.rule ? `${x.note(cv.note, cv.noteKind)}${ruleForm(cv.rule, x)}` : cv.hasDraft ? `${x.note(cv.note, cv.noteKind)}<div class="opp-acts">${x.btn('opp-cp-rule', L('记一条改稿规则', 'Add a writing rule'), {}, { cls: 'rp-link' })}</div>` : '';
    if (!r || !cv.hasDraft) return live + rule;
    const checks = OP().AUTHOR_CHECKS.map((c, i) => x.check('opp-cp-check', Boolean(r.checks[i]), x.esc(c[x.lang]), { v: i })).join('');
    const sync = cv.sync ? L('采用后，这一稿的正文会按你的设置同步到自己的服务器；研究材料不会。', 'Once adopted, this draft’s text syncs per your settings; research material does not.') : L('采用后，这一稿的正文存进本机草稿；研究材料不会存进去。', 'Once adopted, this draft’s text is saved on this device; research material is not.');
    const md = r.formatIntent === 'article' ? `<a class="chip-xs" download="draft.md" data-opp-md="draft" href="${x.md(String((cp.drafts || [])[Number(cp.draftIdx) || 0] || ''))}">${L('导出 Markdown', 'Export Markdown')}</a>` : '';
    return `${live}${x.btn('opp-cp-checks', L('发布前自己看一遍', 'Before you post'), {}, { cls: 'rp-fold', open: Boolean(r.checksOpen) })}${r.checksOpen ? checks : ''}
      <div class="opp-meta">${sync}</div>
      <div class="opp-acts">${x.btn('opp-cp-adopt', cv.adopted ? L('已采用', 'Adopted') : L('采用这一稿', 'Adopt this draft'), {}, { cls: `chip-xs${cv.adopted ? '' : ' pri'}`, off: cv.adopted })}${x.btn('opp-cp-copy', r.copied === 'ok' ? L('已复制', 'Copied') : r.copied === 'err' ? L('没能复制，重试', 'Copy failed, retry') : L('复制', 'Copy'), {})}${md}</div>${rule}`;
  }

  /* ---------- 续篇面板（回看） ---------- */

  function sequelReview(sv, h) {
    const x = helpers(h);
    return `<div class="opp-seq">${sv.rule || sv.ruled ? x.note(sv.note, sv.noteKind) : ''}${sv.rule ? ruleForm(sv.rule, x) : `<div class="opp-acts">${x.btn('opp-seq-rule', x.L('记一条改稿规则', 'Add a writing rule'), {}, { cls: 'rp-link' })}</div>`}</div>`;
  }

  const api = { workbenchButton, rowButton, benchmarkButton, board, live, copilotHead, copilotLive, copilotFoot, sequelLink, sequelReview, translate: (s) => helpers({ L: (zh, en) => en, esc: String, lang: 'en' }).T(s) };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { opportunityView: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
