/*
 * X Creator OS 页内视图（纯函数，返回 HTML 字符串；所有外部文本一律转义）：
 * 1. 战略徽章：本地初筛（虚线、无数字）/ AI 评估（实底、带分数）/ 分析中 / 失败，颜色区分价值档位；
 * 2. 详情面板：先结论 → 再理由 → 最后操作；明确标注「本地初筛」「AI 评估」「X 公开数据」三种来源。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const CJ = isNode ? require('../core/content-judge.js') : (root.XP && root.XP.contentJudge);
  const DL = isNode ? require('../core/decision-log.js') : (root.XP && root.XP.decisionLog);
  const RV = isNode ? require('../core/reply-review.js') : (root.XP && root.XP.replyReview);

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  const ACTION_LABELS = (CJ && CJ.ACTION_LABELS) || {};
  const TIERS = (CJ && CJ.TIERS) || {};
  const LEVEL_LABELS = (CJ && CJ.SCREEN_LEVEL_LABELS) || {};

  function fmtNum(v) {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return '未知';
    const n = Number(v);
    if (n >= 1e8) return `${(n / 1e8).toFixed(1).replace(/\.0$/, '')} 亿`;
    if (n >= 1e4) return `${(n / 1e4).toFixed(1).replace(/\.0$/, '')} 万`;
    return String(n);
  }

  function fmtTime(ms) {
    if (!Number(ms)) return '未知';
    const d = new Date(Number(ms));
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  /* ---------- 徽章 ---------- */

  function colorForEvaluation(ev) {
    if (!ev) return 'c-gray';
    if (ev.recommendedAction === 'SKIP' || ev.tier === 'skip') return 'c-red';
    if (ev.tier === 'high') return 'c-green';
    if (ev.tier === 'medium') return 'c-yellow';
    return 'c-gray';
  }

  /** 赛道命中。不叫「初筛」：那是热点「智能初筛」的分数 */
  function trackText(level) {
    const label = LEVEL_LABELS[level] || '—';
    return ['core', 'extended', 'none'].includes(level) ? `赛道 ${label}` : label;
  }

  function colorForScreen(screen) {
    if (!screen) return 'c-gray';
    if (screen.level === 'risk') return 'c-red';
    if (screen.level === 'core' || screen.level === 'extended') return 'c-yellow';
    return 'c-gray';
  }

  /**
   * 计算徽章展示模型。input: { configured, screen, evaluation, status, handled, mark, outdated }
   * outdated：「参与筛选」打开之前评估过，等用户重新评估。
   * mark 是热点「智能初筛」在时间线上的分数 { label, tip, top }，没有时为 null。先后：AI 评估 > 风险 > 初筛分 > 赛道命中。
   * review 是回复审核提示（reply-review.js reviewOf），「参与筛选」没打开时为 null；处理过的、有风险的、建议里没有回复的只写在悬停说明里。
   * 返回 { cls, isLocal, segments: [...], title, key }
   */
  function badgeModel(input) {
    const i = input || {};
    const segs = [];
    const mark = i.mark || null;
    let cls = 'c-gray';
    let isLocal = false;
    let title = '';

    if (!i.configured && !mark) {
      segs.push('战略 未配置');
      title = '当前账号还没有战略配置，点击查看';
    } else if (i.status === 'loading') {
      segs.push('战略 分析中…');
      title = 'AI 正在评估，点击查看或取消';
    } else if (i.evaluation) {
      const ev = i.evaluation;
      const done = ev.engage && i.handled;
      cls = done ? 'c-gray' : colorForEvaluation(ev);
      segs.push(`战略 ${ev.overallScore}`);
      segs.push(done ? '已处理' : `${ACTION_LABELS[ev.recommendedAction] || ev.recommendedAction}${ev.needsHumanJudgment ? '?' : ''}`);
      title = `AI 评估：${(TIERS[ev.tier] && TIERS[ev.tier].label) || ''}${ev.needsHumanJudgment ? '（需要人工判断）' : ''}，点击查看详情`;
    } else {
      isLocal = true;
      const s = i.screen || {};
      const risk = s.level === 'risk';
      cls = mark && !risk ? (mark.top ? 'c-blue' : 'c-gray') : colorForScreen(s);
      segs.push(mark && !risk ? mark.label : trackText(s.level));
      if (i.status === 'error') segs.push('分析失败');
      else if (i.outdated) segs.push('待重新评估');
      title = '本地规则初筛结果（不是 AI 评分），点击查看并分析价值';
      if (mark) title = `${risk ? `${mark.label}\n` : ''}${mark.tip}\n${i.configured ? trackText(s.level) : '当前账号还没有战略配置'}\n${title}`;
    }
    if (i.handled && !i.evaluation) segs.push('已处理');
    const rv = i.status !== 'loading' && (i.evaluation || isLocal) && RV.isAlert(i.review) ? RV.textOf(i.review) : null;
    if (rv) {
      const reply = i.evaluation ? /REPLY$/.test(i.evaluation.recommendedAction) : (i.screen || {}).level !== 'risk';
      if (reply && !i.handled) segs.push(rv.short);
      title += `\n${rv.tip}`;
    }
    const key = [cls, isLocal ? 'L' : 'A', segs.join('|'), i.handled ? 'h' : '', mark || rv ? title : ''].join('#');
    return { cls, isLocal, segments: segs, title, key };
  }

  function renderBadgeInner(model) {
    const m = model || { segments: [] };
    return m.segments.map((s, idx) => `${idx ? '<span class="xcos-sep">｜</span>' : ''}<span>${esc(s)}</span>`).join('');
  }

  /* ---------- 详情面板 ---------- */

  function list(items, cls) {
    const arr = (items || []).filter(Boolean);
    if (!arr.length) return '';
    return `<ul class="${cls || ''}">${arr.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
  }

  function sourceTag(kind) {
    if (kind === 'ai') return '<span class="src src-ai">AI 评估</span>';
    if (kind === 'ai-manual') return '<span class="src src-ai">AI 评估 · 手动转交</span>';
    if (kind === 'ai-chatgpt') return '<span class="src src-ai">AI 评估 · ChatGPT 账号</span>';
    if (kind === 'relay') return '<span class="src src-ai">手动转交</span>';
    if (kind === 'local') return '<span class="src src-local">本地初筛 · 规则</span>';
    return '<span class="src src-data">X 公开数据</span>';
  }

  function fmtClock(ms) {
    const d = new Date(Number(ms));
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  /** 观测区间流速（xcos-velocity.intervalVelocity 的结果）→ 一行文字；没有结果对象时返回空串 */
  function intervalText(iv) {
    if (!iv) return '';
    if (iv.perHour == null) {
      const why = iv.reason === 'too_close' ? '读数相隔不到 5 分钟' : iv.reason === 'one_reading' ? '本页只读到 1 次' : '本页还没读到';
      return `需要两次相隔 5 分钟以上的接口读数（${why}）`;
    }
    const cmp = { above: ' · 高于平均流速', below: ' · 低于平均流速', near: ' · 接近平均流速' }[iv.compare] || '';
    return `每小时 +${fmtNum(Math.round(iv.perHour))}（${fmtClock(iv.from)} → ${fmtClock(iv.to)}，${iv.minutes} 分钟 +${fmtNum(iv.delta)}）${cmp}`;
  }

  /** 作者底细（xcos-author.authorRows）：只列响应里有的字段；没有资料时不显示 */
  function renderAuthor(author, selfHandle, now) {
    const XA = (root.XP && root.XP.xcosAuthor) || (isNode ? require('../core/xcos-author.js') : null);
    if (!author || !XA) return '';
    const rows = XA.authorRows(author, { now: now || Date.now(), selfHandle });
    if (!rows.length) return '';
    return `<section class="blk"><div class="blk-h">${sourceTag('data')}<span class="lvl">作者底细 · @${esc(author.handle)}</span></div>
      <table class="kv">${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>
      <p class="muted">来自页面已经收到的 X 数据，不另外请求；「自填地区」是作者自己填写的，不是 X 判定的所在地。</p></section>`;
  }

  /** 保存为素材：复制为 Markdown / 导出 .md（xcos-markdown，在本机生成）；导出是真实的下载链接，由用户点击 */
  function renderExport(facts, link) {
    const f = facts || {};
    const article = f.contentKind === 'article' || !!f.isArticle;
    const dl = link && /^blob:/.test(String(link.href || ''))
      ? `<a class="btn" data-act="md-download" href="${esc(link.href)}" download="${esc(link.filename || 'x-post.md')}">导出 .md</a>`
      : '';
    return `<section class="blk"><div class="blk-h"><span class="lvl">保存为素材</span></div>
      <div class="btns"><button type="button" class="btn" data-act="md-copy">复制为 Markdown</button>${dl}</div>
      <p class="muted">在本机生成：正文、图片链接、被引用的推文，加上来源链接和此刻的公开数据。不发请求、不保存。${article ? '这是 X 文章：在文章页打开全文后再导出才有完整正文，否则只有标题与摘要。' : ''}</p></section>`;
  }

  function renderFacts(facts, viral, interval) {
    const f = facts || {};
    const kind = { post: '原帖', reply: '回复', quote: '引用帖', retweet: '转帖', article: 'X 长文' }[f.contentKind] || '未知';
    const rows = [
      ['作者', `@${f.authorHandle || '未知'}${f.authorFollowers != null ? ` · ${fmtNum(f.authorFollowers)} 粉丝` : ' · 粉丝数未知'}${f.authorVerified === true ? ' · 显示认证标识' : ''}`],
      ['类型', `${kind}${f.hasImage ? ' · 图片' : ''}${f.hasVideo ? ' · 视频' : ''}${f.hasLink ? ' · 外链' : ''}`],
      ['发布', fmtTime(f.createdAt)],
      ['浏览 / 赞 / 回复 / 转发 / 收藏', [f.views, f.likes, f.replies, f.retweets, f.bookmarks].map(fmtNum).join(' / ')],
    ];
    if (viral && Number.isFinite(viral.score)) rows.push(['传播评分（上游爆款模型）', `${Math.round(viral.score)}${viral.velocityLabel ? ` · 平均流速 ${viral.velocityLabel}` : ''}`]);
    const ivText = intervalText(interval);
    if (ivText) rows.push(['观测区间流速', ivText]);
    const srcNote = (f.source === 'dom' ? '<p class="muted">数据来自页面显示（未捕获到接口数据），0 可能表示 X 未显示该计数。</p>' : '') +
      (ivText ? '<p class="muted">区间流速用 X 公开的浏览数；读数时间是本机收到接口数据的时间，只保存在本页，刷新页面后重新开始。</p>' : '');
    return `<section class="blk"><div class="blk-h">${sourceTag('data')}</div>
      <table class="kv">${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>${srcNote}</section>`;
  }

  function renderScreen(screen, mark) {
    const s = screen || {};
    const tracks = (s.matchedTracks || []).map((t) => `${t.name}（${t.tier === 'core' ? '核心' : '延伸'}：${t.keywords.join('、')}）`);
    const flags = (s.flags || []).map((f) => f.label);
    return `<section class="blk"><div class="blk-h">${sourceTag('local')}<span class="lvl">${esc(trackText(s.level))}</span></div>
      ${mark ? `<div class="lbl">${esc(mark.label)}</div>${list(mark.tip.split('\n'))}` : ''}
      ${tracks.length ? `<div class="lbl">关键词命中</div>${list(tracks)}` : '<p class="muted">没有命中赛道关键词（不代表语义无关，可点击「分析价值」让 AI 判断）。</p>'}
      ${flags.length ? `<div class="lbl">规则标记</div>${list(flags, 'flags')}` : ''}
    </section>`;
  }

  /** 回复审核提示。要标的放在「我的实际选择」前面，其余放在后面；没有打开「参与筛选」时为空 */
  function renderReview(review) {
    const t = RV.textOf(review);
    if (!t) return '';
    return `<section class="blk"><div class="blk-h"><span class="src src-local">回复审核 · 按 X 公开代码</span>${t.tag ? `<span class="lvl">${esc(t.tag)}</span>` : ''}</div>
      ${list(t.lines)}
      <details class="scope"><summary>还有哪些情况会多查</summary>${list(t.more)}</details>
      <p class="muted">${esc(t.note)}</p></section>`;
  }

  function renderDims(ev) {
    const dims = (CJ && CJ.DIMENSIONS) || [];
    return `<table class="dims">${dims.map((d) => {
      const x = ev.dimensionScores[d.key] || {};
      return `<tr><th>${esc(d.label)}<small>权重 ${esc(x.weight)}%</small></th><td class="sc">${esc(x.score)}</td><td>${esc(x.reason)}</td></tr>`;
    }).join('')}</table>`;
  }

  /** research：打开了「选题工作台」时为 { gainNotes }，在角度下面多一行增量说明与入口；没打开时为空，面板与原来一样 */
  function renderAngles(ev, research) {
    const angles = ev.originalAngles || [];
    if (!angles.length) return '<p class="muted">AI 认为没有足够实质的原创切入角度。</p>';
    const fmt = { reply: '回复', quote: '引用', post: '主帖', article: '长文' };
    return `<ol class="angles">${angles.map((a, idx) => `<li>
      <div class="a-t">${esc(a.title)}${a.format ? `<span class="pill">${esc(fmt[a.format] || a.format)}</span>` : ''}</div>
      <div class="a-g">${esc(a.infoGain)}</div>
      <div class="a-acts">
        <button type="button" class="lnk" data-act="draft-angle" data-idx="${idx}" title="打开「帮我写稿」面板并预填这个角度；点「开始写稿」后才会调用 AI，草稿只在你点「填入」时写进编辑器">用这个角度写稿</button>
        <button type="button" class="lnk" data-act="copy-angle" data-idx="${idx}">复制角度</button>
      </div>${research ? `
      <textarea class="note gain" rows="2" data-role="gain-note" data-idx="${idx}" maxlength="300" aria-label="增量说明" placeholder="读者已经知道什么，看完我的内容能多知道什么？">${esc((research.gainNotes || {})[idx] || '')}</textarea>
      <div class="a-acts"><button type="button" class="lnk" data-act="opp-angle" data-idx="${idx}" title="带着这个角度和说明打开选题工作台：补问题、证据与自己的材料，再决定写不写">补上依据再写</button></div>` : ''}
    </li>`).join('')}</ol>`;
  }

  /** 结论那一行。「参与筛选」的结果把理由放在建议后面；处理过的只说选了什么，不说已经回复或发布 */
  function conclusionOf(ev, handled) {
    const label = ACTION_LABELS[ev.recommendedAction] || ev.recommendedAction;
    if (!ev.engage) return `推荐：${label}`;
    if (handled) return `已处理 · 你选了${ACTION_LABELS[handled.choice] || handled.choice}`;
    return `建议${label}${ev.advice ? `：${ev.advice}` : ''}`;
  }

  function renderEvaluation(ev, showDetails, handled, research) {
    const tier = TIERS[ev.tier] || { label: '', hint: '' };
    const done = ev.engage && handled;
    const changed = ev.engage && !done && ev.aiRecommendedAction && ev.aiRecommendedAction !== ev.recommendedAction;
    const alts = done ? [] : (ev.alternativeActions || []).map((a) => ACTION_LABELS[a] || a);
    const potential = { none: '不建议发展为主帖或长文', post: '值得发展为原创主帖', article: '值得发展为深度长文' }[ev.contentPotential] || '';
    const detail = showDetails ? `
      <div class="lbl">各维度评分（总分 = 各维度 × 你设置的权重）</div>
      ${renderDims(ev)}
      ${ev.evidence && ev.evidence.length ? `<div class="lbl">依据</div>${list(ev.evidence)}` : ''}
      ${ev.adjustments && ev.adjustments.length ? `<div class="lbl">本地校正（规则约束，非 AI）</div>${list(ev.adjustments, 'adj')}` : ''}
      <p class="muted">AI 原始总分 ${esc(ev.rawScore)} · 原始建议 ${esc(ACTION_LABELS[ev.aiRecommendedAction] || ev.aiRecommendedAction)} · ${ev.channel === 'manual' ? `手动转交 · 模型 ${esc(ev.model || '未记录')}` : `${ev.channel === 'chatgpt' ? 'ChatGPT 订阅额度 · ' : ''}模型 ${esc(ev.model || '未知')}`} · 战略 v${esc(ev.strategyVersion)} · ${esc(fmtTime(ev.evaluatedAt))}</p>` : '';
    return `<section class="blk">
      <div class="blk-h">${sourceTag(ev.channel === 'manual' ? 'ai-manual' : (ev.channel === 'chatgpt' ? 'ai-chatgpt' : 'ai'))}<span class="muted">置信度 ${esc(Math.round((ev.confidence || 0) * 100))}%</span></div>
      <div class="concl ${done ? 'c-gray' : colorForEvaluation(ev)}">
        <div class="score">${esc(ev.overallScore)}</div>
        <div><div class="tier">${esc(tier.label)}${ev.engage ? '' : ` · ${esc(tier.hint)}`}</div>
          <div class="act">${esc(conclusionOf(ev, handled))}${alts.length ? `<span class="muted"> · 备选：${esc(alts.join('、'))}</span>` : ''}</div>${changed ? `<div class="muted">AI 原本建议「${esc(ACTION_LABELS[ev.aiRecommendedAction])}」，已由本地规则调整</div>` : ''}</div>
      </div>
      ${ev.needsHumanJudgment ? '<p class="warn">信息不足或置信度低：需要你人工判断。</p>' : ''}
      ${ev.requiresFactCheck ? '<p class="warn">推文含待核实的事实主张，参与前请先核实。</p>' : ''}${research && (ev.requiresFactCheck || ev.recommendedAction === 'VERIFY_FIRST') ? '<div class="btns"><button type="button" class="btn" data-act="opp-claims">到工作台核对「主张与证据」↗</button></div>' : ''}
      <div class="lbl">理由</div>${list(ev.reasons)}
      <div class="lbl">原创切入角度</div>${renderAngles(ev, research)}
      <div class="lbl">内容潜力</div>
      <p>${esc(potential)}${ev.followUpTopic ? `；可延伸选题：${esc(ev.followUpTopic)}` : ''}</p>
      <p>${ev.researchAuthor ? `建议研究作者${ev.researchAuthorReason ? `：${esc(ev.researchAuthorReason)}` : ''}` : '暂不需要研究作者'}</p>
      ${(ev.missingInformation && ev.missingInformation.length) || (ev.risks && ev.risks.length) ? `<div class="lbl">不确定信息与风险</div>${list((ev.missingInformation || []).map((x) => `缺失：${x}`).concat((ev.risks || []).map((x) => `风险：${x}`)))}` : ''}
      <button type="button" class="lnk" data-act="toggle-details">${showDetails ? '收起详细理由' : '查看详细理由（各维度评分、依据、本地校正）'}</button>
      ${detail}
    </section>`;
  }

  const RELAY_OPEN_URL = 'https://chatgpt.com/';
  /** 与 core/chatgpt-plan.js 的 USAGE_URL 一致（内容脚本不加载登录模块） */
  const CHATGPT_USAGE_URL = 'https://chatgpt.com/settings/usage';

  /** Sign in with ChatGPT：在模型调用入口旁说明正在使用 ChatGPT 订阅额度 */
  function renderPlanIndicator() {
    return `<p class="plan-ind"><span class="pill">Using ChatGPT plan</span><span class="muted">用你的 ChatGPT 订阅额度调用</span><a href="${CHATGPT_USAGE_URL}" target="_blank" rel="noopener noreferrer">Manage usage</a></p>`;
  }

  /** 超时：多见于推理型模型（先思考、后输出），给出可操作的设置项 */
  const TIMEOUT_HINT = `<p class="muted">推理型模型会先思考再输出，耗时可能超过「单次超时」。可在设置页「AI 模型」把单次超时调高（最长 120 秒），或把推理强度调低（如 low）后重试。</p>
      <div class="btns"><button type="button" class="btn" data-act="open-options">打开设置页</button></div>`;

  /** ChatGPT 订阅额度用完：不重试，也不改用其他计费方式 */
  function renderUsageLimit(err) {
    return `<div class="limit" role="alert">
      <p class="limit-t">Usage limit reached</p>
      <p>Review your plan or this app's limit in ChatGPT settings.</p>
      <p class="muted">ChatGPT 订阅额度或本应用的用量上限已用完。插件不会自动改用 API Key 或其他计费方式；可等额度恢复，或在设置页手动改用 API / 手动转交。</p>
      ${err && /请求 ID ([^）)]+)/.test(err.message || '') ? `<p class="muted">请求 ID ${esc(/请求 ID ([^）)]+)/.exec(err.message)[1])}</p>` : ''}
      <div class="btns"><a class="btn pri" href="${CHATGPT_USAGE_URL}" target="_blank" rel="noopener noreferrer">Manage usage</a><button type="button" class="btn" data-act="open-options">打开设置页</button></div>
    </div>`;
  }

  /** 手动转交：尚未复制提示词时的说明与入口 */
  function renderRelayStart(s) {
    return `<div class="blk-h">${sourceTag('relay')}<span class="muted">不调用 API，用你自己的 ChatGPT 等聊天工具</span></div>
      <ol class="steps">
        <li>点「复制提示词」</li>
        <li>打开 ChatGPT，新建对话，粘贴并发送</li>
        <li>把它的完整回复粘贴回这里，点「提交回复」</li>
      </ol>
      <div class="btns"><button type="button" class="btn pri" data-act="relay-start">复制提示词</button></div>
      ${s.sentFields && s.sentFields.length ? `<details class="scope"><summary>提示词包含的数据（由你自己粘贴到聊天工具）</summary>${list(s.sentFields)}<p class="muted">插件不会发送这些数据。你粘贴到哪个服务，数据就交给谁，并按该服务的账号与数据设置保存。</p></details>` : ''}`;
  }

  /** 手动转交：已复制提示词，等待粘贴回复 */
  function renderRelay(s) {
    const r = s.relay || {};
    const err = s.relayError;
    return `<section class="blk relay">
      <div class="blk-h">${sourceTag('relay')}<span class="muted">编号 ${esc(r.id)} · ${esc(fmtTime(r.createdAt))}</span></div>
      <p class="${r.copied ? 'ok' : 'warn'}">${r.copied ? '提示词已复制到剪贴板。' : '没能自动复制，请展开「查看提示词全文」手动复制。'}粘贴到 ChatGPT 发送后，把完整回复粘贴到下面。</p>
      <div class="btns">
        <button type="button" class="btn" data-act="relay-copy">再次复制</button>
        <a class="btn" href="${RELAY_OPEN_URL}" target="_blank" rel="noopener noreferrer">打开 ChatGPT</a>
      </div>
      <details class="scope"><summary>查看提示词全文</summary><textarea class="note prompt" readonly>${esc(r.prompt)}</textarea></details>
      <div class="lbl">粘贴回复</div>
      <textarea class="note reply" data-role="relay-reply" maxlength="30000" placeholder="把聊天工具的完整回复粘贴到这里（带代码块或前后说明文字也可以）">${esc(s.relayText || '')}</textarea>
      ${err ? `<p class="err">回复未采用：${esc(err.message)}</p>${list(err.details, 'errs')}` : ''}
      <div class="btns"><button type="button" class="btn pri" data-act="relay-submit">提交回复</button><button type="button" class="btn" data-act="relay-cancel">取消转交</button></div>
      <p class="muted">回复会经过与 API 模式相同的结构校验；总分由本地按你的权重计算，并应用相同的规则约束。</p>
    </section>`;
  }

  const CHOICE_BUTTONS = [
    ['REPLY', '我会回复'],
    ['QUOTE', '我会引用'],
    ['ORIGINAL_POST', '记为原创选题'],
    ['SAVE_FOR_RESEARCH', '收藏研究'],
    ['BENCHMARK_CANDIDATE', '加入标杆候选'],
    ['SKIP', '跳过'],
  ];

  function renderDecisionArea(state) {
    const s = state || {};
    const ev = s.evaluation;
    const handled = s.handled;
    const parts = [];
    if (handled) {
      parts.push(`<p class="ok">已记录你的选择：${esc(ACTION_LABELS[handled.choice] || handled.choice)}（${esc(fmtTime(handled.at))}）
        <button type="button" class="lnk" data-act="unhandle">撤销标记</button></p>`);
    }
    const btns = [];
    if (ev && ev.recommendedAction && ev.recommendedAction !== 'SKIP' && ev.recommendedAction !== 'OBSERVE') {
      btns.push(`<button type="button" class="btn pri" data-act="choose" data-choice="${esc(ev.recommendedAction)}">按建议：${esc(ACTION_LABELS[ev.recommendedAction])}</button>`);
    }
    for (const [action, label] of CHOICE_BUTTONS) {
      btns.push(`<button type="button" class="btn" data-act="choose" data-choice="${action}">${esc(label)}</button>`);
    }
    parts.push(`<div class="lbl">我的实际选择</div><div class="btns">${btns.join('')}</div>`);
    if (ev) {
      if (s.feedbackOpen) {
        const tags = ((DL && DL.FEEDBACK_TAGS) || []).filter((t) => t.id !== 'accurate');
        parts.push(`<div class="lbl">误判原因</div><div class="chips">${tags.map((t) => `<label class="chip"><input type="checkbox" data-tag="${esc(t.id)}"${(s.feedbackTags || []).includes(t.id) ? ' checked' : ''}>${esc(t.label)}</label>`).join('')}</div>
          <textarea class="note" data-role="note" maxlength="500" placeholder="补充说明（可选）"></textarea>
          <div class="btns"><button type="button" class="btn pri" data-act="feedback-submit">提交误判反馈</button><button type="button" class="btn" data-act="feedback-cancel">取消</button></div>`);
      } else {
        parts.push(`<div class="lbl">这次评估准吗？</div><div class="btns"><button type="button" class="btn" data-act="feedback-accurate">判断准确</button><button type="button" class="btn" data-act="feedback-open">标记误判</button></div>`);
      }
    }
    if (s.research) {
      parts.push(`<div class="lbl">选题工作台</div><div class="btns"><button type="button" class="btn" data-act="opp-add">收进选题工作台</button><button type="button" class="btn" data-act="opp-ask">分析读者问题 ↗</button>${ev ? '<button type="button" class="btn" data-act="opp-rule">记一条改稿规则 ↗</button>' : ''}</div>`);
    }
    parts.push('<p class="muted">选择与反馈只保存在本机，用于复盘；不会在 X 上执行任何操作，回复、引用、发帖都由你本人完成。</p>');
    return `<section class="blk">${parts.join('')}</section>`;
  }

  /**
   * 面板 HTML。state:
   * { configured, strategy:{accountHandle, accountName, stageLabel, version}, handle, presetAvailable,
   *   facts, screen, evaluation, outdated, status, error:{code, message, details[]}, ai:{ready, reason, mode},
   *   sentFields[], viral:{score, velocityLabel}, mark:{label, tip}, handled, showDetails, feedbackOpen, feedbackTags[], notice,
   *   relay:{id, prompt, createdAt, copied}, relayText, relayError:{message, details[]} }
   */
  function renderPanel(state) {
    const s = state || {};
    const head = `<header>
      <div class="ttl">战略价值<span class="muted">${s.strategy ? ` · @${esc(s.strategy.accountHandle)} · ${esc(s.strategy.stageLabel)} · v${esc(s.strategy.version)}` : ''}</span></div>
      <button type="button" class="x" data-act="close" aria-label="关闭">×</button>
    </header>`;
    const notice = s.notice ? `<p class="${s.noticeErr ? 'err' : 'ok'}">${esc(s.notice)}</p>` : '';

    // 扩展重新加载或更新后，本页面里的旧脚本已与扩展断开：只提示刷新，不再提供任何操作
    if (s.stale) {
      return `${head}<div class="body"><section class="blk">
        <p class="err">需要刷新页面</p>
        <p>扩展刚刚更新或重新加载，本页面里的旧版本已与扩展断开，无法读取设置或保存记录。</p>
        <p class="muted">已保存的战略、评估与决策记录不受影响。</p>
        <div class="btns"><button type="button" class="btn pri" data-act="reload-page">刷新页面</button></div>
      </section></div>`;
    }

    if (!s.configured) {
      return `${head}<div class="body">${notice}
        <p>当前账号${s.handle ? `（@${esc(s.handle)}）` : ''}还没有战略配置。没有战略时无法判断内容对你的价值。</p>
        <div class="btns">
          ${s.presetAvailable ? '<button type="button" class="btn pri" data-act="import-preset">导入觀筑先生预设</button>' : ''}
          <button type="button" class="btn" data-act="open-options">打开设置页配置战略</button>
        </div>
      </div>`;
    }

    const sections = [];
    const manual = !!(s.ai && s.ai.ready && s.ai.mode === 'manual');
    if (s.outdated && !s.evaluation) {
      const old = s.outdated;
      sections.push(`<section class="blk"><p class="warn">待重新评估</p>
        <p class="muted">${esc(fmtTime(old.evaluatedAt))} 评估过：战略 ${esc(old.overallScore)}，建议「${esc(ACTION_LABELS[old.recommendedAction] || old.recommendedAction)}」。那次没有检查你能不能补充具体内容，不作为现在的建议。重新评估由你决定，会调用一次 AI。</p></section>`);
    }
    if (manual && s.relay) sections.push(renderRelay(s));
    if (s.evaluation) {
      sections.push(renderEvaluation(s.evaluation, s.showDetails, s.handled, s.research));
    } else if (manual) {
      if (!s.relay) sections.push(`<section class="blk">${renderRelayStart(s)}</section>`);
    } else {
      const aiBlock = [];
      if (s.status === 'loading') {
        aiBlock.push('<p>AI 正在评估这条推文…</p><div class="btns"><button type="button" class="btn" data-act="cancel">取消</button></div>');
      } else {
        const viaPlan = !!(s.ai && s.ai.mode === 'chatgpt');
        const limitHit = !!(s.status === 'error' && s.error && s.error.code === 'chatgpt_usage_limit');
        if (limitHit) {
          aiBlock.push(renderUsageLimit(s.error));
        } else if (s.status === 'error' && s.error) {
          aiBlock.push(`<p class="err">AI 评估失败：${esc(s.error.message)}</p>${list(s.error.details, 'errs')}${s.error.code === 'timeout' ? TIMEOUT_HINT : ''}<p class="muted">本地初筛结果不受影响。</p>`);
        }
        if (s.ai && s.ai.ready) {
          if (viaPlan && !limitHit) aiBlock.push(renderPlanIndicator());
          aiBlock.push(`<div class="btns"><button type="button" class="btn${limitHit ? '' : ' pri'}" data-act="analyze">${s.status === 'error' ? '重新分析' : '分析价值'}</button></div>`);
          if (s.sentFields && s.sentFields.length) {
            aiBlock.push(viaPlan
              ? `<details class="scope"><summary>点击分析后会经你的 ChatGPT 账号发送给 OpenAI 的数据</summary>${list(s.sentFields)}<p class="muted">请求发往 api.openai.com，使用你的 ChatGPT 订阅额度（不保存对话：store=false）。不会发送 Cookie、私信或你的创作者数据；登录令牌只在扩展后台使用。</p></details>`
              : `<details class="scope"><summary>点击分析后会发送给你配置的 AI 服务的数据</summary>${list(s.sentFields)}<p class="muted">不会发送 Cookie、私信、你的创作者数据或 API Key 以外的任何凭证；API Key 只在扩展后台使用。</p></details>`);
          }
        } else {
          aiBlock.push(`<p class="muted">${esc((s.ai && s.ai.reason) || 'AI 评估未启用')}</p><div class="btns"><button type="button" class="btn" data-act="open-options">去设置 AI 模型</button></div>`);
        }
      }
      sections.push(`<section class="blk">${aiBlock.join('')}</section>`);
    }
    const flagged = RV.isAlert(s.review);
    if (flagged) sections.push(renderReview(s.review));
    sections.push(renderDecisionArea(s));
    sections.push(renderScreen(s.screen, s.mark));
    if (!flagged) sections.push(renderReview(s.review));
    sections.push(renderFacts(s.facts, s.viral, s.interval));
    const authorHtml = renderAuthor(s.author, s.selfHandle, s.now);
    if (authorHtml) sections.push(authorHtml);
    sections.push(renderExport(s.facts, s.markdownLink));
    if (s.evaluation && manual && !s.relay) {
      sections.push('<section class="blk"><div class="btns"><button type="button" class="btn" data-act="relay-start">重新转交（复制新的提示词）</button></div></section>');
    } else if (s.evaluation && !manual) {
      sections.push('<section class="blk"><div class="btns"><button type="button" class="btn" data-act="reanalyze">重新分析（会再次调用 AI）</button></div></section>');
    }
    return `${head}<div class="body">${notice}${sections.join('')}</div>`;
  }

  /**
   * 通知页：回复上方的「被回复的原帖」一行（xcos-reply-parent.parentFor 的结果）。
   * 整行是指向原帖的链接，在新标签页打开；文字最多两行。
   */
  function renderReplyParent(parent) {
    const p = parent || {};
    if (!p.id || !/^https:\/\/x\.com\//.test(String(p.url || ''))) return '';
    const whose = p.mine ? '你的' : p.authorHandle ? ` @${esc(p.authorHandle)} 的` : '';
    const kind = p.isArticle ? '文章' : '帖子';
    const mediaNote = p.media === 'video' ? ' · 含视频' : p.media === 'image' ? ' · 含图片' : '';
    const text = p.text ? esc(p.text) : (p.media === 'video' ? '［视频］' : '［图片］');
    return `<a class="rp" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer" title="在新标签页打开被回复的${kind}">
      <span class="rp-lbl">回复了${whose}${kind}${mediaNote}</span><span class="rp-text" dir="auto">${text}</span></a>`;
  }

  const REPLY_PARENT_CSS = `
    :host { display: block; margin: 4px 0 6px; min-width: 0; }
    .rp { position: relative; display: block; padding: 1px 4px 1px 12px; border-radius: 4px; text-decoration: none;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
      color: #536471; }
    .rp::before { content: ""; position: absolute; top: 2px; bottom: 2px; left: 0; width: 3px; border-radius: 3px; background: #1d9bf0; }
    .rp-lbl { display: block; font-size: 12px; line-height: 16px; }
    .rp-text { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; overflow-wrap: anywhere;
      font-size: 14px; line-height: 19px; }
    .rp:hover, .rp:focus-visible { background: rgba(29, 155, 240, 0.06); }
    .rp:hover .rp-text, .rp:focus-visible .rp-text { color: #1d9bf0; }
    .rp:focus-visible { outline: 2px solid #1d9bf0; outline-offset: 1px; }
    :host([data-theme="dark"]) .rp { color: #8b98a5; }
    :host([data-theme="dark"]) .rp:hover .rp-text, :host([data-theme="dark"]) .rp:focus-visible .rp-text { color: #6cc4ff; }
  `;

  const BADGE_CSS = `
    .xcos-badge {
      position: relative; z-index: 1;
      margin-left: auto; margin-right: 4px; flex: 0 0 auto; align-self: center;
      display: inline-flex; align-items: center; gap: 2px; height: 20px; padding: 1px 8px;
      border-radius: 999px; border: 1px solid transparent; box-shadow: none;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 12px; font-weight: 700; line-height: 16px; white-space: nowrap; font-variant-numeric: tabular-nums;
      cursor: pointer; box-sizing: border-box; max-width: 260px; overflow: hidden; text-overflow: ellipsis;
    }
    [data-xguru-vel-badge] + .xcos-badge { margin-left: 0; }
    .xcos-badge + [data-xguru-write-btn] { margin-left: 2px !important; }
    .xcos-badge .xcos-sep { opacity: .45; }
    .xcos-badge:focus-visible { outline: 2px solid #1d9bf0; outline-offset: 1px; }
    .xcos-badge.c-green { background: rgba(0,186,124,.16); color: #006b47; }
    .xcos-badge.c-yellow { background: rgba(255,173,31,.22); color: #7a4f00; }
    .xcos-badge.c-blue { background: rgba(29,155,240,.14); color: #0b6cb0; }
    .xcos-badge.c-gray { background: rgba(83,100,113,.12); color: #536471; }
    .xcos-badge.c-red { background: rgba(244,33,46,.13); color: #a3111c; }
    .xcos-badge.is-local { background: transparent; border-style: dashed; border-color: currentColor; font-weight: 600; }
    html[data-xcos-theme="dark"] .xcos-badge.c-green { color: #3ddc97; background: rgba(0,186,124,.20); }
    html[data-xcos-theme="dark"] .xcos-badge.c-yellow { color: #ffc95c; background: rgba(255,173,31,.18); }
    html[data-xcos-theme="dark"] .xcos-badge.c-blue { color: #6cc4ff; background: rgba(29,155,240,.20); }
    html[data-xcos-theme="dark"] .xcos-badge.c-gray { color: #8b98a5; background: rgba(139,152,165,.14); }
    html[data-xcos-theme="dark"] .xcos-badge.c-red { color: #ff7a85; background: rgba(244,33,46,.18); }
    html[data-xcos-theme="dark"] .xcos-badge.is-local { background: transparent; }
  `;

  const PANEL_CSS = `
    :host { all: initial; }
    .panel {
      --bg: #ffffff; --fg: #0f1419; --muted: #536471; --line: #eff3f4; --soft: #f7f9f9; --pri: #1d9bf0;
      --green: #00a36c; --yellow: #c78300; --red: #d81b2a; --gray: #536471;
      position: fixed; z-index: 2147483000; width: 400px; max-width: calc(100vw - 16px); max-height: min(72vh, 680px);
      overflow: auto; overscroll-behavior: contain; box-sizing: border-box;
      background: var(--bg); color: var(--fg); border: 1px solid var(--line); border-radius: 14px;
      box-shadow: 0 10px 32px rgba(0,0,0,.18);
      font: 13px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
    }
    .panel[data-theme="dark"] { --bg: #15202b; --fg: #e7e9ea; --muted: #8b98a5; --line: #2f3336; --soft: #1e2732; --green: #3ddc97; --yellow: #ffc95c; --red: #ff7a85; --gray: #8b98a5; }
    header { position: sticky; top: 0; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px; background: var(--bg); border-bottom: 1px solid var(--line); }
    .ttl { font-weight: 800; font-size: 14px; }
    .x { border: 0; background: transparent; color: var(--muted); font-size: 20px; line-height: 1; cursor: pointer; padding: 0 4px; }
    .body { padding: 4px 12px 12px; }
    .blk { padding: 10px 0; border-bottom: 1px solid var(--line); }
    .blk:last-child { border-bottom: 0; }
    .blk-h { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
    .src { font-size: 11px; font-weight: 700; padding: 1px 6px; border-radius: 999px; }
    .src-ai { background: rgba(29,155,240,.14); color: var(--pri); }
    .src-local { border: 1px dashed var(--muted); color: var(--muted); }
    .src-data { background: var(--soft); color: var(--muted); }
    .lvl { font-weight: 700; }
    .concl { display: flex; align-items: center; gap: 12px; padding: 8px 10px; border-radius: 10px; background: var(--soft); }
    .concl .score { font-size: 30px; font-weight: 800; line-height: 1; min-width: 44px; text-align: center; }
    .concl.c-green .score { color: var(--green); } .concl.c-yellow .score { color: var(--yellow); }
    .concl.c-red .score { color: var(--red); } .concl.c-gray .score { color: var(--gray); }
    .tier { font-weight: 700; } .act { font-weight: 700; margin-top: 2px; }
    .lbl { margin: 10px 0 4px; font-size: 12px; font-weight: 700; color: var(--muted); }
    ul, ol { margin: 0; padding-left: 18px; } li { margin: 2px 0; }
    p { margin: 6px 0; }
    .muted { color: var(--muted); font-size: 12px; }
    .warn { color: var(--yellow); font-weight: 600; }
    .err { color: var(--red); font-weight: 600; }
    .plan-ind { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 0 0 6px; }
    .plan-ind .pill { padding: 1px 8px; border-radius: 999px; background: rgba(16,163,127,.14); color: #0f8a6c; font-weight: 600; font-size: 12px; }
    .plan-ind a { color: var(--pri); }
    .limit { border: 1px solid var(--red); border-radius: 10px; padding: 8px 10px; margin-bottom: 8px; }
    .limit-t { font-weight: 700; margin: 0 0 4px; }
    .ok { color: var(--green); font-weight: 600; }
    .angles li { margin-bottom: 8px; }
    .a-t { font-weight: 700; } .a-g { color: var(--fg); }
    .pill { display: inline-block; margin-left: 6px; padding: 0 6px; border-radius: 999px; background: var(--soft); color: var(--muted); font-size: 11px; font-weight: 600; }
    table { width: 100%; border-collapse: collapse; }
    .kv th { text-align: left; font-weight: 600; color: var(--muted); padding: 2px 8px 2px 0; white-space: nowrap; vertical-align: top; width: 1%; }
    .kv td { padding: 2px 0; }
    .dims th { text-align: left; vertical-align: top; padding: 4px 6px 4px 0; font-weight: 600; width: 34%; }
    .dims th small { display: block; color: var(--muted); font-weight: 400; }
    .dims td { vertical-align: top; padding: 4px 0; }
    .dims .sc { font-weight: 800; width: 36px; text-align: center; }
    .btns { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
    .btn { border: 1px solid var(--line); background: var(--bg); color: var(--fg); border-radius: 999px; padding: 4px 10px; font: inherit; font-weight: 600; cursor: pointer; }
    .btn:hover { background: var(--soft); }
    .btn.pri { background: var(--pri); border-color: var(--pri); color: #fff; }
    .btn:disabled { opacity: .5; cursor: default; }
    .a-acts { display: flex; gap: 14px; margin-top: 2px; }
    .lnk { border: 0; background: transparent; color: var(--pri); padding: 0; font: inherit; font-size: 12px; cursor: pointer; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border: 1px solid var(--line); border-radius: 999px; cursor: pointer; }
    .note { width: 100%; box-sizing: border-box; margin-top: 6px; min-height: 48px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); color: var(--fg); font: inherit; padding: 6px; }
    details.scope { margin-top: 8px; } details.scope summary { cursor: pointer; color: var(--muted); font-size: 12px; }
    .steps { margin: 4px 0; padding-left: 18px; }
    a.btn { text-decoration: none; display: inline-block; }
    .note.prompt { min-height: 120px; font-size: 11.5px; color: var(--muted); }
    .note.reply { min-height: 96px; }
    .note.gain { min-height: 38px; }
    button:focus-visible, summary:focus-visible { outline: 2px solid var(--pri); outline-offset: 1px; }
  `;

  const api = {
    esc,
    fmtNum,
    badgeModel,
    renderBadgeInner,
    renderPanel,
    intervalText,
    renderAuthor,
    renderExport,
    renderReplyParent,
    REPLY_PARENT_CSS,
    colorForEvaluation,
    colorForScreen,
    CHOICE_BUTTONS,
    RELAY_OPEN_URL,
    CHATGPT_USAGE_URL,
    BADGE_CSS,
    PANEL_CSS,
  };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { xcosView: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
