/*
 * X Creator OS · 续写与回看的面板 HTML（纯函数，可在 Node 中测试；所有文字转义）。
 * 由 view.js 的 renderCopilotParts 在 ui.copilot.mode === 'sequel' 时调用，状态在 ui.copilot.sequel（sequel.js 维护）。
 * 视图：home（选帖与记录列表）/ write（回答问题、手写、请 AI 协助、填入）/ confirm（确认是哪条新帖）/ review（并排回看）。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const G = () => (isNode ? require('../core/growth.js') : root.XP && root.XP.growth);

  function escDefault(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function fmtCountDefault(n) {
    const v = Number(n) || 0;
    if (v >= 1e6) return `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M`;
    if (v >= 1e4) return `${(v / 1e3).toFixed(0)}K`;
    if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
    return String(Math.round(v));
  }

  /** h = { L(zh, en), esc, fmtCount, lang, engineNote(kind, extra) } */
  function helpers(h) {
    const x = h || {};
    const lang = x.lang === 'en' ? 'en' : 'zh';
    return {
      lang,
      L: typeof x.L === 'function' ? x.L : (zh, en) => (lang === 'en' ? en : zh),
      esc: typeof x.esc === 'function' ? x.esc : escDefault,
      fmtCount: typeof x.fmtCount === 'function' ? x.fmtCount : fmtCountDefault,
      engineNote: typeof x.engineNote === 'function' ? x.engineNote : () => '',
      research: typeof x.research === 'function' ? x.research : () => '', // 选题工作台的入口（opportunity-view.js）：没打开时为空
    };
  }

  function fmtTime(ms, tz, lang) {
    if (!Number.isFinite(Number(ms)) || !ms) return '';
    const d = new Date(Number(ms));
    try {
      return d.toLocaleString(lang === 'en' ? 'en-US' : 'zh-CN', { timeZone: tz || undefined, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
    } catch (e) {
      return d.toISOString().slice(5, 16).replace('T', ' ');
    }
  }

  function excerpt(text, n) {
    const chars = [...String(text || '').replace(/\s+/g, ' ').trim()];
    return chars.length > n ? `${chars.slice(0, n).join('')}…` : chars.join('');
  }

  /** 「续写与回看」是否启用：X Creator OS 配置已读到，总开关与本功能开关都打开 */
  function enabled() {
    const g = G();
    const sa = root.XP && root.XP.safety;
    if (!g || !sa || typeof sa.isLoaded !== 'function' || !sa.isLoaded()) return false;
    return g.featureOn(sa.getConfig());
  }

  /** 「近期我的爆款」每行右侧的入口 */
  function topPostButton(id, h) {
    const { L, esc } = helpers(h);
    return `<button type="button" class="post-seq" data-act="seq-open" data-id="${esc(id)}" title="${esc(L('写续篇：给这条补一个新观点', 'Write a follow-up that adds something new'))}">${esc(L('续写', 'Follow up'))}</button>`;
  }

  /** 「近期我的爆款」标题旁的入口：粘贴链接选帖、继续草稿、回看已确认的续篇 */
  /** 「近期我的爆款」列表下方的入口：按链接或 ID 选帖、继续草稿、回看已确认的续篇（不挤占原标题行） */
  function topHomeLink(h) {
    const { L, esc } = helpers(h);
    return `<div class="seq-top-foot"><button type="button" class="seq-home-btn" data-act="seq-home" title="${esc(L('粘贴自己的帖子链接续写，或继续草稿、回看已确认的续篇', 'Continue any of your posts by link, resume drafts, or review linked follow-ups'))}">${esc(L('续篇：草稿与回看 →', 'Follow-ups: drafts & review →'))}</button></div>`;
  }

  function postMap(m) {
    const map = new Map();
    for (const p of (m && Array.isArray(m.allPosts) ? m.allPosts : [])) {
      if (p && p.id != null) map.set(String(p.id), p);
    }
    return map;
  }

  function numCell(v, x) {
    return v == null ? '—' : x.fmtCount(v);
  }

  function sideStats(side, x, m) {
    const { L, esc } = x;
    const g = G();
    const src = side.source && g.SOURCES[side.source];
    const readTxt = side.readAt != null
      ? fmtTime(side.readAt, m.tz, x.lang)
      : L('时间未知', 'Time unknown');
    const legacyTip = side.legacy ? L('旧数据：0 与缺值无法区分，0 按未知显示', 'Older data: 0 and missing look the same, so 0 shows as unknown') : '';
    return `<div class="seq-stats">
      <div class="seq-stat"><span>${esc(L('曝光', 'Views'))}</span><b${legacyTip ? ` title="${esc(legacyTip)}"` : ''}>${esc(numCell(side.impressions, x))}</b></div>
      <div class="seq-stat"><span>${esc(L('收藏', 'Saves'))}</span><b${legacyTip ? ` title="${esc(legacyTip)}"` : ''}>${esc(numCell(side.bookmarks, x))}</b></div>
      <div class="seq-stat"><span>${esc(L('读数时间', 'Read at'))}</span><b>${esc(readTxt)}</b></div>
    </div>${src ? `<div class="seq-src">${esc(L(`来源：${src.zh}（最新已知累计值）`, `Source: ${src.en} (latest known totals)`))}</div>` : ''}`;
  }

  function parentCard(post, sq, x, m, opts) {
    const { L, esc } = x;
    const g = G();
    const o = opts || {};
    if (!post) {
      return `<div class="seq-parent missing">${esc(L('原帖不在本机已同步的数据里（可能已超过 120 天或被清空）', 'The original post is not in the synced data (older than 120 days or cleared)'))}</div>`;
    }
    const side = g.postSide(post);
    const text = String(post.text || '').trim();
    const meta = [g.kindLabel(side.kind, x.lang), fmtTime(side.createdAt, m.tz, x.lang)].filter(Boolean).join(' · ');
    const textHtml = text
      ? `<div class="seq-txt">${esc(text)}</div>`
      : (o.compact
        ? `<div class="seq-txt muted">${esc(L('（原帖正文缺失）', '(post text unavailable)'))}</div>`
        : `<div class="seq-txt muted">${esc(L('这条帖子没有同步到正文（例如只有图片）。请把原帖正文粘贴到下面，只用于本次写稿，不保存。', 'No text was synced for this post (e.g. image only). Paste its text below; it is used for this draft only and not saved.'))}</div>
          <textarea class="cp-idea-inp cp-seq-inp seq-ta" rows="2" maxlength="${g.MAX_TEXT}" data-seq-field="parentTextInput" placeholder="${esc(L('原帖正文', 'Original post text'))}">${esc(sq.parentTextInput || '')}</textarea>`);
    return `<div class="seq-parent">
      <div class="seq-meta">${esc(meta)}</div>
      ${textHtml}
      ${o.compact ? '' : sideStats(side, x, m)}
    </div>`;
  }

  function noteHtml(sq, x) {
    if (!sq.note) return '';
    return `<div class="cp-note${sq.noteKind === 'err' ? ' err' : ''}" role="status">${x.esc(sq.note)}</div>`;
  }

  /* ---------- home ---------- */

  function renderHome(m, sq, x) {
    const { L, esc } = x;
    const g = G();
    const pm = postMap(m);
    const st = sq.state;
    const lookup = `<div class="seq-sec-h">${esc(L('选一条自己的帖子写续篇', 'Pick one of your posts to follow up'))}</div>
      <div class="seq-paste">
        <input type="text" class="cp-seq-inp seq-inp" data-seq-field="lookup" value="${esc(sq.lookup || '')}" placeholder="${esc(L('粘贴自己的帖子链接或 ID（回复也可以）', 'Paste a link or ID of your own post (replies work too)'))}" aria-label="${esc(L('帖子链接或 ID', 'Post link or ID'))}">
        <button type="button" class="chip-xs pri" data-act="seq-lookup">${esc(L('打开', 'Open'))}</button>
      </div>
      ${sq.lookupError ? `<div class="cp-note err" role="alert">${esc(sq.lookupError)}</div>` : ''}
      <div class="seq-sub">${esc(L('也可以在「近期我的爆款」每条右侧点「续写」。', 'Or click “Follow up” next to any post in My top posts.'))}</div>`;
    if (!st) return `${lookup}<div class="seq-empty">${esc(sq.loadError || L('正在读取续写记录…', 'Loading…'))}</div>`;
    const drafts = Object.values(st.drafts).sort((a, b) => b.updatedAt - a.updatedAt);
    const links = Object.values(st.links).sort((a, b) => b.confirmedAt - a.confirmedAt);
    const STATUS = {
      note: L('笔记', 'Note'),
      draft: L('草稿', 'Draft'),
      pending: L('待确认', 'To confirm'),
    };
    const draftRows = drafts.map((d) => {
      const p = pm.get(d.parentId);
      const status = g.draftStatus(d);
      const armed = sq.armDelete === d.id;
      return `<div class="seq-item">
        <div class="seq-item-main">
          <div class="seq-meta"><span class="seq-badge s-${esc(status)}">${esc(STATUS[status] || '')}</span>${d.value && d.value !== g.NOTE_ONLY ? ` ${esc(g.valueLabel(d.value, x.lang))}` : ''} · ${esc(fmtTime(d.updatedAt, m.tz, x.lang))}${d.pendingChildId ? ` · ${esc(L(`新帖 ${d.pendingChildId}`, `post ${d.pendingChildId}`))}` : ''}</div>
          <div class="seq-item-txt">${esc(excerpt(p ? p.text : '', 60) || L('（原帖不在本机）', '(original not synced)'))}</div>
        </div>
        <div class="seq-item-acts">
          <button type="button" class="chip-xs" data-act="seq-resume" data-draft="${esc(d.id)}">${esc(status === 'pending' ? L('去确认', 'Confirm') : L('继续', 'Open'))}</button>
          <button type="button" class="chip-xs seq-danger" data-act="seq-del-draft" data-draft="${esc(d.id)}">${esc(armed ? L('再点一次删除', 'Click again') : L('删除', 'Delete'))}</button>
        </div>
      </div>`;
    }).join('');
    const linkRows = links.map((l) => {
      const p = pm.get(l.parentId);
      const c = pm.get(l.childId);
      return `<div class="seq-item">
        <div class="seq-item-main">
          <div class="seq-meta">${esc(L('已确认', 'Linked'))} · ${esc(fmtTime(l.confirmedAt, m.tz, x.lang))}</div>
          <div class="seq-item-txt">${esc(excerpt(p ? p.text : '', 28) || L('（原帖不在本机）', '(original not synced)'))} <span class="seq-arrow" aria-hidden="true">→</span> ${esc(excerpt(c ? c.text : '', 28) || L('（续篇不在本机）', '(follow-up not synced)'))}</div>
        </div>
        <div class="seq-item-acts"><button type="button" class="chip-xs" data-act="seq-review" data-child="${esc(l.childId)}">${esc(L('回看', 'Review'))}</button></div>
      </div>`;
    }).join('');
    const clearArmed = sq.armDelete === '*';
    return `${lookup}
      <div class="seq-sec-h">${esc(L('进行中', 'In progress'))}</div>
      ${draftRows || `<div class="seq-empty">${esc(L('还没有草稿或笔记。', 'No drafts or notes yet.'))}</div>`}
      <div class="seq-sec-h">${esc(L('已确认的续篇', 'Linked follow-ups'))}</div>
      ${linkRows || `<div class="seq-empty">${esc(L('还没有确认过的续篇。', 'No linked follow-ups yet.'))}</div>`}
      ${noteHtml(sq, x)}
      ${drafts.length || links.length ? `<div class="seq-foot-sub"><button type="button" class="cp-mute-act seq-danger" data-act="seq-clear-all">${esc(clearArmed ? L('再点一次：清除本账号全部续写记录', 'Click again to clear all follow-up records of this account') : L('清除本账号续写记录', 'Clear this account’s records'))}</button></div>` : ''}`;
  }

  /* ---------- write ---------- */

  function writeState(sq) {
    const g = G();
    const value = sq.value || '';
    const noteOnly = value === g.NOTE_ONLY;
    const text = String(sq.text || '').trim();
    const pendingMark = g.hasPendingFactMark(sq.text);
    const parentText = String(sq.parentText || sq.parentTextInput || '').trim();
    return {
      value,
      noteOnly,
      hasValue: Boolean(value),
      pendingMark,
      canSave: Boolean(value) && !sq.busy,
      canAi: Boolean(value) && !noteOnly && Boolean(parentText) && !(sq.ai && sq.ai.loading) && !sq.busy,
      canFill: Boolean(value) && !noteOnly && Boolean(text) && !pendingMark && !sq.busy,
      canConfirm: Boolean(value) && !noteOnly && !sq.busy,
    };
  }

  /** 「请 AI 协助」上方的发送内容（素材勾选「发给 AI 参考」且不为空时才列出）；输入时由 sequel.js 局部更新 */
  function scopeText(sq, lang) {
    const items = G().sendScopeItems({ parentText: sq.parentText || sq.parentTextInput, valueNote: sq.valueNote, material: sq.material, materialPublic: sq.materialPublic }, lang);
    return lang === 'en'
      ? `“Ask AI” sends only when you click: ${items.join(', ')}. Material and AI replies are not saved.`
      : `「请 AI 协助」只在你点击时发送：${items.join('、')}。素材与 AI 回复都不保存。`;
  }

  function renderWrite(m, sq, x) {
    const { L, esc } = x;
    const g = G();
    const pm = postMap(m);
    const post = pm.get(sq.parentId) || null;
    const ws = writeState(sq);
    const kids = sq.state ? g.childrenOf(sq.state, sq.parentId) : [];
    const kidsHtml = kids.length
      ? `<div class="seq-kids">${esc(L(`已有续篇 ${kids.length} 条：`, `${kids.length} linked follow-up(s): `))}${kids.slice(0, 3).map((k) => `<button type="button" class="chip-xs" data-act="seq-review" data-child="${esc(k.childId)}">${esc(fmtTime(k.confirmedAt, m.tz, x.lang) || k.childId)}</button>`).join('')}</div>`
      : '';
    const vals = g.VALUE_TYPES.map((v) => `<button type="button" class="cp-tpl seq-val${sq.value === v.id ? ' on' : ''}" data-act="seq-value" data-v="${esc(v.id)}" aria-pressed="${sq.value === v.id ? 'true' : 'false'}">${esc(x.lang === 'en' ? v.en : v.zh)}</button>`).join('')
      + `<button type="button" class="cp-tpl seq-val seq-val-none${ws.noteOnly ? ' on' : ''}" data-act="seq-value" data-v="${esc(g.NOTE_ONLY)}" aria-pressed="${ws.noteOnly ? 'true' : 'false'}">${esc(g.valueLabel(g.NOTE_ONLY, x.lang))}</button>`;
    const question = `<div class="seq-q">
        <div class="seq-q-h">${esc(L('这次多给读者什么？', 'What does this give readers that the original didn’t?'))}<span class="cp-idea-opt req">${esc(L('必答', 'Required'))}</span></div>
        <div class="seq-vals" role="group">${vals}</div>
        <input type="text" class="cp-seq-inp seq-inp" data-seq-field="valueNote" maxlength="${g.MAX_NOTE}" value="${esc(sq.valueNote || '')}" placeholder="${esc(ws.noteOnly ? L('记一句想法，之后再写', 'Jot the idea down for later') : L('一句话说清新增了什么（会保存）', 'One line on what is new (saved)'))}" aria-label="${esc(L('新增内容说明', 'What is new'))}">
      </div>`;
    if (ws.noteOnly) {
      return `${parentCard(post, sq, x, m)}${kidsHtml}${x.research('sequelLink')}${question}
        <div class="seq-sub">${esc(L('还没有新增价值时只存笔记：不写稿、不调用 AI。想好补什么后再回来。', 'Without something new to add, keep a note only: no draft, no AI. Come back when you have it.'))}</div>
        ${noteHtml(sq, x)}
        <div class="cp-foot-stack"><div class="cp-foot-pri seq-one">
          <button type="button" class="cp-btn pri" data-act="seq-save"${ws.canSave ? '' : ' disabled'}>${esc(L('保存笔记', 'Save note'))}</button>
        </div></div>`;
    }
    const material = `<div class="cp-idea-box seq-box">
        <div class="cp-idea-head"><span class="cp-idea-lbl">${esc(L('本次素材', 'Material for this post'))}</span><span class="cp-idea-opt">${esc(L('可选 · 不保存', 'Optional · not saved'))}</span></div>
        <textarea class="cp-idea-inp cp-seq-inp" rows="2" maxlength="${g.MAX_MATERIAL}" data-seq-field="material" placeholder="${esc(L('案例、数据、读者问题…；还没核实的写【待查】', 'Cases, data, reader questions… mark anything unverified [VERIFY]'))}">${esc(sq.material || '')}</textarea>
        <label class="seq-check"><input type="checkbox" class="cp-seq-inp" data-seq-field="materialPublic"${sq.materialPublic ? ' checked' : ''}> ${esc(L('发给 AI 参考（不勾选则只留在本机）', 'Send to AI as reference (unchecked: stays on this device)'))}</label>
      </div>`;
    const count = [...String(sq.text || '')].length;
    const draft = `<div class="cp-idea-box seq-box">
        <div class="cp-idea-head"><span class="cp-idea-lbl">${esc(L('续篇草稿', 'Follow-up draft'))}</span><span class="cp-idea-opt">${esc(L('先自己写', 'Write it yourself first'))}</span><span class="seq-count" data-seq-count>${count}</span></div>
        <textarea class="cp-idea-inp cp-seq-inp seq-draft" rows="5" maxlength="${g.MAX_TEXT}" data-seq-field="text" placeholder="${esc(L('写成一条能单独看懂的新帖：开头一句接上原帖的话题，然后给出新增的内容。', 'Write a post that stands on its own: one line tying it to the original, then the new part.'))}">${esc(sq.text || '')}</textarea>
        <div class="seq-warn" data-seq-warn${ws.pendingMark ? '' : ' hidden'}>${esc(L('草稿里还有【待查】：核实后删掉标记才能填入 X。', 'The draft still has [VERIFY] marks. Check the facts and remove them before filling X.'))}</div>
        ${sq.undoText != null ? `<div class="seq-undo">${esc(L('已用 AI 版本替换草稿。', 'Draft replaced with the AI version.'))} <button type="button" class="cp-mute-act" data-act="seq-ai-undo">${esc(L('撤销', 'Undo'))}</button></div>` : ''}
      </div>`;
    const ai = sq.ai || {};
    const aiCards = Array.isArray(ai.drafts) && ai.drafts.length
      ? `<div class="seq-ai-list">${ai.drafts.map((t, i) => `<div class="seq-ai-card">
          ${ai.angles && ai.angles[i] ? `<div class="seq-ai-angle">${esc(ai.angles[i])}</div>` : ''}
          <div class="seq-ai-txt">${esc(t)}</div>
          ${g.hasPendingFactMark(t) ? `<div class="seq-ai-flag">${esc(L('含【待查】', 'Has [VERIFY]'))}</div>` : ''}
          <button type="button" class="chip-xs" data-act="seq-ai-use" data-idx="${i}">${esc(L('用这版替换草稿', 'Use this version'))}</button>
        </div>`).join('')}</div>`
      : '';
    /* X Creator OS：「专业视角」开关（x.expertise 为 main.js 算好的 expertiseView；没有时不显示），默认跟随原帖的初筛 */
    const ex = x.expertise && typeof x.expertise.on === 'boolean' ? x.expertise : null;
    const exHtml = ex && ex.label
      ? `<div class="seq-expertise"><button type="button" class="cp-expertise${ex.on ? ' on' : ''}" data-act="copilot-expertise" data-xcos-expertise="${ex.on ? 'on' : 'off'}" aria-pressed="${ex.on ? 'true' : 'false'}" title="${esc(ex.title || '')}">${esc(ex.label)}</button></div>`
      : '';
    const aiHtml = `<div class="seq-ai">
        <div class="seq-scope" data-seq-scope>${esc(scopeText(sq, x.lang))}</div>
        ${exHtml}
        ${x.engineNote('sequel', ex ? { expertise: ex.on } : {})}
        ${ai.loading ? `<div class="seq-loading"><span class="cp-spin" aria-hidden="true"></span><span>${esc(L('正在请 AI 起草…', 'Asking AI…'))}</span></div>` : ''}
        ${ai.error ? `<div class="cp-err">${esc(ai.error)}</div>` : ''}
        ${aiCards}
      </div>`;
    return `${parentCard(post, sq, x, m)}${kidsHtml}${x.research('sequelLink')}${question}${material}${draft}${aiHtml}
      <div class="seq-sub" data-seq-needvalue${ws.hasValue ? ' hidden' : ''}>${esc(L('先选这次多给读者什么，才能保存或写稿。', 'Choose what this adds before saving or drafting.'))}</div>
      ${noteHtml(sq, x)}
      <div class="cp-foot-stack">
        <div class="cp-foot-pri">
          <button type="button" class="cp-btn sec" data-act="seq-ai"${ws.canAi ? '' : ' disabled'}>${esc(L('请 AI 协助', 'Ask AI'))}</button>
          <button type="button" class="cp-btn pri" data-act="seq-fill"${ws.canFill ? '' : ' disabled'}>${esc(L('填入到 X', 'Fill in X'))}</button>
        </div>
        <div class="cp-foot-sub">
          <button type="button" class="cp-mute-act" data-act="seq-save"${ws.canSave ? '' : ' disabled'}>${esc(L('保存草稿', 'Save draft'))}</button>
          <button type="button" class="cp-mute-act" data-act="seq-to-confirm"${ws.canConfirm ? '' : ' disabled'}>${esc(L('已发布，去确认 →', 'Published? Confirm →'))}</button>
        </div>
      </div>`;
  }

  /* ---------- confirm ---------- */

  function renderConfirm(m, sq, x) {
    const { L, esc } = x;
    const g = G();
    const pm = postMap(m);
    const post = pm.get(sq.parentId) || null;
    const st = sq.state || g.emptyState('');
    const cands = g.childCandidates(st, m.allPosts || [], sq.parentId, { draftText: sq.text, limit: 12 });
    const draft = sq.draftId ? st.drafts[sq.draftId] : null;
    const pendingId = draft && draft.pendingChildId ? draft.pendingChildId : '';
    const list = cands.length
      ? cands.map((c) => {
        const id = String(c.post.id);
        const on = sq.confirmChildId === id;
        const taken = c.linkedTo && c.linkedTo !== sq.parentId;
        const already = c.linkedTo === sq.parentId;
        const tags = [g.kindLabel(c.post.kind, x.lang), fmtTime(c.post.createdAt, m.tz, x.lang)].filter(Boolean).join(' · ');
        const btn = taken
          ? `<span class="seq-tag">${esc(L('已是另一条的续篇', 'Follows another post'))}</span>`
          : (already
            ? `<span class="seq-tag">${esc(L('已关联', 'Linked'))}</span>`
            : `<button type="button" class="chip-xs${on ? ' pri' : ''}" data-act="seq-pick" data-id="${esc(id)}" aria-pressed="${on ? 'true' : 'false'}">${esc(on ? L('已选', 'Selected') : L('是这条', 'This one'))}</button>`);
        return `<div class="seq-cand${on ? ' on' : ''}">
          <div class="seq-item-main">
            <div class="seq-meta">${esc(tags)}${c.similar ? ` <span class="seq-badge s-hint" title="${esc(L('只是文字相近的提示，仍需你确认', 'Only a text-similarity hint; you still decide'))}">${esc(L('文字相近', 'Similar text'))}</span>` : ''}</div>
            <div class="seq-item-txt">${esc(excerpt(c.post.text, 70) || L('（无文字）', '(no text)'))}</div>
          </div>
          <div class="seq-item-acts">${btn}</div>
        </div>`;
      }).join('')
      : `<div class="seq-empty">${esc(L('还没有晚于原帖的已同步帖子。发布后打开「数据分析 › 内容」同步一次，或在下面粘贴新帖链接。', 'No synced posts newer than the original yet. After publishing, open Analytics › Content once, or paste the new post link below.'))}</div>`;
    const pendingHtml = pendingId
      ? `<div class="seq-pending">${esc(L(`待确认：${pendingId}。还核对不了作者，同步到这条帖子后点「核对」。`, `To confirm: ${pendingId}. The author can’t be verified until this post is synced; then click Check.`))}
          <button type="button" class="cp-mute-act" data-act="seq-pending-clear">${esc(L('撤销', 'Remove'))}</button></div>`
      : '';
    const picked = sq.confirmChildId
      ? `<div class="cp-idea-box seq-box">
          <div class="cp-idea-head"><span class="cp-idea-lbl">${esc(L('本次改动（确认后保存，只写可公开的摘要）', 'What changed (saved; public summary only)'))}</span></div>
          <input type="text" class="cp-seq-inp seq-inp" data-seq-field="changeNote" maxlength="${g.MAX_NOTE}" value="${esc(sq.changeNote || '')}" aria-label="${esc(L('本次改动', 'What changed'))}">
        </div>`
      : '';
    return `${parentCard(post, sq, x, m, { compact: true })}
      <div class="seq-sec-h">${esc(L('续篇发布后是哪一条？', 'Which post is the follow-up?'))}</div>
      <div class="seq-cands">${list}</div>
      <div class="seq-paste">
        <input type="text" class="cp-seq-inp seq-inp" data-seq-field="confirmInput" value="${esc(sq.confirmInput || '')}" placeholder="${esc(L('或粘贴新帖链接 / ID', 'Or paste the new post link / ID'))}" aria-label="${esc(L('新帖链接或 ID', 'New post link or ID'))}">
        <button type="button" class="chip-xs" data-act="seq-check">${esc(L('核对', 'Check'))}</button>
      </div>
      ${pendingHtml}
      ${picked}
      ${noteHtml(sq, x)}
      <div class="cp-foot-stack"><div class="cp-foot-pri seq-one">
        <button type="button" class="cp-btn pri" data-act="seq-confirm"${sq.confirmChildId && !sq.busy ? '' : ' disabled'}>${esc(L('确认关联', 'Confirm link'))}</button>
      </div></div>`;
  }

  /* ---------- review ---------- */

  function renderReview(m, sq, x) {
    const { L, esc } = x;
    const g = G();
    const rv = sq.state ? g.reviewModel(sq.state, m.allPosts || [], sq.reviewChildId) : null;
    if (!rv) return `<div class="seq-empty">${esc(L('这条关联已不存在（可能在别的标签页解除了）。', 'This link no longer exists (maybe removed in another tab).'))}</div>${noteHtml(sq, x)}`;
    const col = (title, side) => {
      const meta = side.found ? [g.kindLabel(side.kind, x.lang), fmtTime(side.createdAt, m.tz, x.lang)].filter(Boolean).join(' · ') : L('不在本机已同步的数据里', 'Not in the synced data');
      return `<div class="seq-rv-col">
        <div class="seq-rv-h">${esc(title)}</div>
        <div class="seq-meta">${esc(meta)}</div>
        <div class="seq-txt">${esc(excerpt(side.text, 120) || '—')}</div>
        ${sideStats(side, x, m)}
      </div>`;
    };
    const cmp = rv.compare;
    const cmpTxt = cmp.comparable
      ? L(`可比：曝光 ${cmp.uplift == null ? '—' : `${cmp.uplift >= 0 ? '+' : ''}${(cmp.uplift * 100).toFixed(1)}%`}`, `Comparable: views ${cmp.uplift == null ? '—' : `${cmp.uplift >= 0 ? '+' : ''}${(cmp.uplift * 100).toFixed(1)}%`}`)
      : `${L('不可比，只列原值', 'Not comparable; raw values only')}：${cmp.reasons.map((r) => g.reasonText(r, x.lang)).join(L('；', '; '))}`;
    const armed = sq.unlinkArm === rv.link.childId;
    return `<div class="seq-rv">${col(L('原帖', 'Original'), rv.parent)}${col(L('续篇', 'Follow-up'), rv.child)}</div>
      <div class="seq-rv-rows">
        <div class="seq-rv-row"><span>${esc(L('本次改动', 'What changed'))}</span><b>${esc(rv.link.changeNote || '—')}</b></div>
        <div class="seq-rv-row"><span>${esc(L('关联', 'Link'))}</span><b>${esc(L(`已由你确认 · ${fmtTime(rv.link.confirmedAt, m.tz, x.lang)}`, `Confirmed by you · ${fmtTime(rv.link.confirmedAt, m.tz, x.lang)}`))}</b></div>
        <div class="seq-rv-row"><span>${esc(L('可比较性', 'Comparable?'))}</span><b>${esc(cmpTxt)}</b></div>
      </div>
      <div class="seq-sub">${esc(L('关联只说明这两条是你确认过的原帖与续篇，不代表续篇的数据来自原帖。', 'A link only records that you confirmed these two posts; it does not mean one caused the other’s numbers.'))}</div>
      ${noteHtml(sq, x)}${x.research('sequelReview')}
      <div class="seq-foot-sub"><button type="button" class="cp-mute-act seq-danger" data-act="seq-unlink" data-child="${esc(rv.link.childId)}">${esc(armed ? L('再点一次确认解除', 'Click again to unlink') : L('关联错了？解除关联', 'Wrong link? Unlink'))}</button></div>`;
  }

  /** 返回与 renderCopilotParts 相同的结构 */
  function renderSequelParts(m, ui, h) {
    const cp = ui && ui.copilot;
    const sq = cp && cp.sequel;
    if (!cp || !cp.open || !sq) return null;
    const x = Object.assign(helpers(h), { expertise: cp.expertiseView || null });
    const { L, esc } = x;
    const TITLES = {
      home: L('续篇', 'Follow-ups'),
      write: L('写续篇', 'Write a follow-up'),
      confirm: L('确认续篇', 'Confirm the follow-up'),
      review: L('回看续篇', 'Review follow-up'),
    };
    const view = TITLES[sq.view] ? sq.view : 'home';
    const back = view === 'home'
      ? ''
      : `<button type="button" class="cp-mute-act seq-back" data-act="${view === 'confirm' ? 'seq-back-write' : 'seq-back'}">${esc(view === 'confirm' ? L('‹ 返回草稿', '‹ Back to draft') : L('‹ 全部续篇', '‹ All follow-ups'))}</button>`;
    const headHtml = `<div class="cp-top">
        <span class="cp-why">${esc(TITLES[view])}</span>
        <button type="button" class="cp-x" data-act="copilot-close" title="${esc(L('关闭', 'Close'))}" aria-label="${esc(L('关闭', 'Close'))}">✕</button>
      </div>${back ? `<div class="seq-nav">${back}</div>` : ''}`;
    const mm = m || {};
    let body;
    if (view === 'write') body = renderWrite(mm, sq, x);
    else if (view === 'confirm') body = renderConfirm(mm, sq, x);
    else if (view === 'review') body = renderReview(mm, sq, x);
    else body = renderHome(mm, sq, x);
    return { headHtml, ideaHtml: '', personaHtml: '', mainHtml: `<div class="seq-wrap">${body}</div>`, isCasting: false, castCardHtml: '', hasVoiceCard: false };
  }

  const api = { enabled, topPostButton, topHomeLink, renderSequelParts, writeState, scopeText, fmtTime };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { growthView: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
