/*
 * 内容脚本（插件环境）：
 * 1. 接收 net-tap.js 转来的数据分析接口响应，解析后存本地；
 * 2. 在原创内容奖励页读页面文字，解析收益；
 * 3. 在 x.com 页面右下角渲染浮层。
 */
(() => {
  'use strict';
  if (window.__xguruMain) return;
  window.__xguruMain = true;

  const { accountOwner: AO, pagePosts: PP, parse: P, store: S, view: V, log: Log, radar: R, benchmarks: B, copilot: C, aiBrain: AB, replyGuard: RG, tz: TZ, safety: SAFE, prefilter: PF, radarLearn: LN, feedMarks: FM, feedFold: FF, xcosDraft: XD, xcosCoarse: XC, xcosDrafts: DR, xcosQuote: QT, xcosFill: FT, xcosReply: RP, xcosVoices: VX } = window.XP;

  /* X Creator OS：插件不通过内部接口代发任何内容（与 net-tap.js 的 ALLOW_API_POSTING 一致） */
  const API_POSTING_ENABLED = false;

  /** X Creator OS 安全策略：上游高风险功能默认关闭，配置加载完成前同样按关闭处理 */
  function safetyAllows(feature) {
    return !!(SAFE && typeof SAFE.allows === 'function' && SAFE.allows(feature));
  }

  function safetyBlockedNote(zhName, enName) {
    return V.L(
      `「${zhName}」已按 X Creator OS 安全策略关闭，可在扩展设置页「数据与隐私」中开启`,
      `${enName} is disabled by the X Creator OS safety policy (Settings → Data & Privacy)`
    );
  }

  /* X Creator OS 页内控制器（creator-os.js 在本文件之后加载，按需惰性获取；异常不影响上游流程） */
  function xcosCall(name, ...args) {
    const x = window.XP && window.XP.creatorOs;
    if (!x || typeof x[name] !== 'function') return undefined;
    try {
      return x[name](...args);
    } catch (e) {
      logEvent('warn', 'xcos.hook_error', { hook: name, message: String((e && e.message) || e).slice(0, 120) });
      return undefined;
    }
  }
  window.XP = Object.assign(window.XP || {}, {
    xcosHost: {
      requestScan: () => scheduleTimelineScan(),
      getHandle: () => handle,
      /* X Creator OS 面板「用这个角度写稿」：只打开写稿面板并预填思路，生成仍需用户点「开始写稿」 */
      openDraft: (src, o) => openDraftFromXcos(src, o),
      /* X Creator OS 通知页「被回复的原帖」：只读本机已同步的本账号帖子，返回副本 */
      getOwnPost: (id) => ownPostById(id),
      /* 战略徽章与分析面板：热点「智能初筛」在时间线上的分数，不评分时为 null */
      getFeedMark: (id) => {
        const path = location.pathname;
        const m = FM.scores(acct, path) ? FM.markOf(id, acct, Date.now(), xcosCall('blockedHandles') || [], path, handledPosts()) : null;
        if (m) V.setLang(V.resolveLang(settings && settings.lang));
        return m ? V.feedMarkText(m) : null;
      },
      /* 「参与筛选」（智能初筛里的开关）：该账号打开时返回它的数据，只供读取；还没读到或正在切换账号时为 null */
      getEngageAccount: (h) => {
        const same = (x) => String(x || '').toLowerCase() === String(h || '').toLowerCase();
        return acct && same(handle) && same(acct.handle) && PF.engageOn(acct) ? acct : null;
      },
      refreshPanel: () => renderSoon(),
      /* 选题工作台（opportunity.js）：评估面板里的入口；没打开时 on() 为 false，按钮不出现 */
      research: {
        on: () => Boolean(oppCall('enabled')),
        open: (facts, o) => oppCall('openFrom', facts, o),
        rule: () => oppCall('ruleFrom'),
      },
    },
  });
  /** 当前账号处理过的帖子（creator-os.js）；拿不到时为 null，筛选照旧 */
  const handledPosts = () => xcosCall('handledPosts', handle) || null;

  /* X Creator OS · 续写与回看（sequel.js，docs/GROWTH_ENGINE.md）：面板状态放在 ui.copilot（mode 'sequel'），
     只在点「请 AI 协助」时调用 AI；填入编辑器不发布、不建立关联；存储只经后台 xcos:growth-op */
  window.XP.sequelHost = {
    getHandle: () => handle,
    getAcct: () => acct,
    getUi: () => ui,
    render: () => renderCopilotUi(),
    lang: () => V.resolveLang(settings && settings.lang),
    callAi: (prompt, o) => callCopilotAi(prompt, o),
    outputLang: (source, o) => {
      const out = writingLanguageFor(source, false);
      return out ? XD.promptLanguage(out, V.resolveLang(settings && settings.lang), o) : null;
    },
    /* 续写面板的「专业视角」开关（与写稿面板相同，默认跟随原帖的初筛）：true / false；没有开关时为 null */
    expertise: () => {
      const v = ui.copilot && ui.copilot.mode === 'sequel' ? copilotExpertise(ui.copilot) : null;
      return v ? v.on : null;
    },
    fill: (text) => (window.XP.share && typeof window.XP.share.fillComposerText === 'function'
      ? window.XP.share.fillComposerText(text, Object.assign({ autoPublish: false }, xcosFillOpts()))
      : Promise.resolve({ ok: false })),
  };

  function sequelCall(name, ...args) {
    const mod = window.XP && window.XP.sequel;
    const ctl = mod && typeof mod.get === 'function' ? mod.get() : null;
    if (!ctl || typeof ctl[name] !== 'function') return undefined;
    try {
      const r = ctl[name](...args);
      if (r && typeof r.catch === 'function') {
        return r.catch((e) => {
          logEvent('warn', 'sequel.hook_error', { hook: name, message: String((e && e.message) || e).slice(0, 120) });
          return undefined;
        });
      }
      return r;
    } catch (e) {
      logEvent('warn', 'sequel.hook_error', { hook: name, message: String((e && e.message) || e).slice(0, 120) });
      return undefined;
    }
  }

  /* X Creator OS · 选题工作台（opportunity.js，docs/ARCHITECTURE.md §7.25）：研究在单独的页面里做，这里只把帖子收过去、
     接回写稿的材料。材料挂在 ui.copilot.research，不进素材、思路与草稿记录 */
  window.XP.opportunityHost = {
    place: 'x',
    getHandle: () => handle,
    login: () => (loginSwitched() ? '' : detectHandle()), // 别的标签页换过账号：这个旧页面上显示的不算
    getAcct: () => acct,
    getUi: () => ui,
    render: () => renderCopilotUi(),
    lang: () => V.resolveLang(settings && settings.lang),
    creator: (name, ...args) => xcosCall(name, ...args),
    copy: (text) => copyTextToClipboard(text),
    saveDraft: (cp) => saveDraftNow(cp),
    syncOn: () => Boolean(ui.cloud),
    dayOf: (ms) => (TZ && typeof TZ.dayKey === 'function' ? TZ.dayKey(ms, currentTz()) : new Date(ms).toDateString()),
    clock: (ms) => TZ.wallClock(ms, settings && settings.timezone),
    openDraft: (o) => openResearchDraft(o),
    /* 从工作台打开的页面：原帖可能还没画出来，等它出现再打开面板；等不到就照旧打开，由「填入」说明原因 */
    waitTarget: async (id) => { for (let i = 0; i < 40; i += 1) { const t = xcosCall('targetFor', id); if (t) return t; await new Promise((r) => setTimeout(r, 250)); } return null; },
    openSequel: (p) => {
      if (!sequelCall('open', p.parentId)) return 'failed';
      const sq = ui.copilot && ui.copilot.sequel;
      if (!sq || sq.parentId !== String(p.parentId)) return 'not_synced';
      ui.copilot.fromWorkbench = true; // 帖子页上没有侧边栏，这个面板要自己显示
      // touched：带了新材料时不再接回上次的旧草稿
      if (p.value || p.valueNote || p.material) Object.assign(sq, { value: p.value || '', valueNote: p.valueNote || '', material: p.material || '', touched: true });
      renderCopilotUi();
      return '';
    },
  };

  /* 工作台交来的材料：后台只给指定的那个标签页。账号还没认出、资料还没读完时先等 */
  let oppTaking = false;
  async function takeFromWorkbench() {
    if (oppTaking) return;
    oppTaking = true;
    const ask = (m) => chrome.runtime.sendMessage(Object.assign({ type: 'xcos:opp-take', handle }, m)).catch(() => null);
    try {
      for (let i = 0; i < 40; i += 1) {
        const login = detectHandle();
        // 刚打开的页面先用上次的账号，等认出登录的是谁再取；一直认不出就按现在的账号
        const known = login ? login.toLowerCase() === String(handle || '').toLowerCase() : i > 16;
        if (known && handle && acct && settings && oppCall('enabled')) {
          const r = await ask({});
          if (r && r.ok) {
            const why = await oppCall('receive', r.kind, r.payload);
            await ask(why === '' ? { done: true } : { failed: why || 'failed' });
            return;
          }
          if (!r || r.code !== 'wait') return;
        }
        await new Promise((r) => setTimeout(r, 500));
      }
    } finally { oppTaking = false; }
  }
  if (chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, sender, reply) => {
      if (!msg || !sender || sender.id !== chrome.runtime.id || (sender.tab && !String(sender.url || '').startsWith(chrome.runtime.getURL('')))) return false;
      if (msg.type === 'xcos:opp-ready') { reply({ ok: Boolean(oppCall('enabled')) }); takeFromWorkbench(); }
      else if (msg.type === 'xcos:opp-ask') reply(oppCall('answer', msg.handle, msg.ids) || []); // 只交已经在内存里的，不为此读取任何东西
      else if (msg.type === 'xcos:reply-ready') { reply({ ok: !replyTaking }); takeGuardReply(msg.id); }
      else if (msg.type === 'xcos:reply-state') { onGuardReplyState(msg); reply({ ok: true }); }
      return false;
    });
  }

  /* ---------- 评论区待回复审查：从卡片直接去回复（xcos-reply.js，docs/ARCHITECTURE.md §7.27） ---------- */

  const replyAsk = (m) => (chrome.runtime && chrome.runtime.id ? Promise.resolve(chrome.runtime.sendMessage(m)).catch(() => null) : Promise.resolve(null));

  /** 列表页：把这张卡片的草稿交给后台，在旁边打开那条评论。发送由用户在 X 上点 */
  async function openGuardReply(id) {
    const it = ui.replyGuard && (ui.replyGuard.items || []).find((x) => String(x.id) === String(id));
    const text = it ? String(it.replyText || '').trim() : '';
    if (!it || !handle || it.regenBusy || it.sendStatus === 'sent') return;
    if (it.sendStatus === 'opening' && Date.now() - it.openedAt < 8000) return; // 连点两下只开一页
    if (!text) {
      Object.assign(ui.replyGuard, { noticeKind: 'err', notice: V.L('先在框里写好要回复的话，再填入', 'Write the reply in the box first') });
      renderRgModalPortal();
      return;
    }
    Object.assign(it, { decision: 'reply', sendStatus: 'opening', sendError: '', openedAt: Date.now() });
    ui.replyGuard.notice = '';
    countGuardPending();
    renderRgModalPortal();
    const hint = FT && xcosWritingOn() && it.add
      ? { add: FT.usableAdd(it.add, { text, original: it.firstReply, refs: [it.text, it.translatedText, it.parentText] }), after: FT.hasLine(text, it.add) ? '' : it.after }
      : { add: '', after: '' };
    const r = await replyAsk(Object.assign({ type: 'xcos:reply-open', handle, id: it.id, author: it.authorHandle, text }, hint));
    if (r && r.ok) return;
    Object.assign(it, { sendStatus: 'error', sendError: guardReplyWhy(r ? 'open' : 'stale') });
    renderRgModalPortal();
  }

  function guardReplyWhy(why) {
    return {
      stale: V.L('插件已更新，请刷新这个页面', 'The extension was updated; reload this page'),
      open: V.L('没能打开这条评论', 'Could not open this comment'),
      wrong_account: V.L('X 上登录的是别的账号', 'Another account is signed in on X'),
      not_found: V.L('没找到这条评论，可能已删除', 'Comment not found; it may have been deleted'),
      no_box: V.L('没能打开回复框，可能限制了谁能回复', 'Could not open the reply box; replies may be limited'),
      not_filled: V.L('草稿没有完整填进去', 'The draft was not filled in completely'),
    }[why] || V.L('没能填入', 'Could not fill it in');
  }

  function countGuardPending() {
    ui.replyGuard.pendingCount = (ui.replyGuard.items || []).filter((x) => x.decision === 'reply' && x.sendStatus !== 'sent').length;
  }

  /** 列表页：评论页报告的进度 */
  function onGuardReplyState(msg) {
    const it = ui.replyGuard && (ui.replyGuard.items || []).find((x) => String(x.id) === String(msg.id));
    if (!it || it.sendStatus === 'sent' || String(msg.handle) !== String(handle || '').toLowerCase()) return;
    it.sendStatus = { filled: 'filled', sent: 'sent' }[msg.state] || 'error';
    it.sendError = msg.state === 'failed' ? guardReplyWhy(msg.why) : '';
    it.noLink = ['wrong_account', 'not_found'].includes(msg.why); // 换个网页打开也回不了，或者会用错账号发出去
    countGuardPending();
    renderRgModalPortal();
    renderSoon();
  }

  /** 没认出已经发送时，由用户自己标记 */
  async function markGuardReplied(id) {
    const it = ui.replyGuard && (ui.replyGuard.items || []).find((x) => String(x.id) === String(id));
    if (!it || !handle || !RG) return;
    it.sendStatus = 'sent';
    countGuardPending();
    renderRgModalPortal();
    acct = await S.update(handle, (a) => { RG.markReplied(a, it.id); });
    renderSoon();
  }

  /** 评论页：取到草稿后找到这条评论、打开回复框、填入、放好光标，再看着它有没有发出去。不点发送 */
  let replyTaking = false;
  let stopReplyWatch = null;
  async function takeGuardReply(askedId) {
    const id = String(askedId || (RP && RP.statusId(location.pathname)) || '');
    const share = window.XP.share;
    if (!RP || !id || replyTaking || !share) return;
    replyTaking = true;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const report = (state, why) => replyAsk({ type: 'xcos:reply-progress', id, state, why });
    const say = (text, o) => RP.showBar(document, Object.assign({ text, dark: isDark(), closeLabel: V.L('关闭', 'Dismiss') }, o));
    const goBack = async () => {
      const r = await report('back');
      if (!r || !r.ok) say(V.L('列表所在的页面已经关掉了。', 'The page with the list has been closed.'));
    };
    const back = { label: V.L('关闭这一页，回到列表', 'Close and go back to the list'), run: goBack };
    const fail = (why) => { report('failed', why); say(`${guardReplyWhy(why)}${V.L('。草稿还在列表里。', '. The draft is still in the list.')}`, { kind: 'err', action: back }); };
    try {
      const has = await replyAsk({ type: 'xcos:reply-take', id, peek: true });
      if (!has || !has.ok) return;
      for (let i = 0; i < 40; i += 1) { // 与 takeFromWorkbench 相同：先等认出登录的是谁
        const login = detectHandle();
        if (handle && acct && settings && (login ? login.toLowerCase() === handle.toLowerCase() : i > 16)) break;
        await wait(500);
      }
      V.setLang(V.resolveLang(settings && settings.lang));
      const got = await replyAsk({ type: 'xcos:reply-take', id, handle });
      if (!got || !got.ok) {
        if (got && got.code === 'wrong_account') say(`${guardReplyWhy('wrong_account')}${V.L('，没有填入。草稿还在列表里。', ', so nothing was filled in. The draft is still in the list.')}`, { kind: 'err', action: back });
        return;
      }
      const open = share.composerEditor(); // 回复框还开着：里面有字就不动它，免得盖掉或重复
      if (open && String(open.value || open.textContent || '').trim()) { open.focus(); report('filled'); return; }
      say(V.L('正在把草稿填进这条评论的回复框…', 'Filling your draft into the reply box for this comment…'));
      const getStyle = window.getComputedStyle;
      const find = () => (C.findFeedTweetTargets(document, getStyle, { pathname: location.pathname }) || []).find((t) => t.linkInfo && String(t.linkInfo.id) === id);
      let target = find();
      for (let i = 0; i < 60 && !target; i += 1) { await wait(250); target = find(); }
      if (!target) { fail('not_found'); return; }
      let editor = null;
      const tip = xcosFillOpts({ add: got.add, after: got.after });
      const fill = (o) => share.fillComposerText(got.text, Object.assign({ replyToId: id, autoPublish: false, noIntent: true, onFilled: (ctx) => { editor = ctx.editor; RP.hideBar(); if (tip.onFilled) tip.onFilled(ctx); } }, o));
      let r = await fill({ replyButton: share.findReplyButton(target.tweetContainer) });
      if (!r.ok && r.reason === 'editor') { // 没有弹出回复框：用这一页自带的那个
        const box = (C.findInlineReplyComposerTargets(document, getStyle, { pathname: location.pathname }) || []).find((x) => String(x.detailId) === id);
        if (box) r = await fill({ inlineComposerEl: box.composerContainer });
      }
      if (!r.ok || !editor) { fail(r.reason === 'text' ? 'not_filled' : 'no_box'); return; }
      if (QT) QT.markBox(editor, `reply:${id}`);
      report('filled');
      if (stopReplyWatch) stopReplyWatch();
      stopReplyWatch = RP.watchSent({
        editor,
        me: handle,
        onSent: async () => {
          const me = handle;
          report('sent');
          say(V.L('已回复，列表里记下了。', 'Replied, and marked in the list.'), { kind: 'ok', action: back });
          const next = await S.update(me, (a) => { RG.markReplied(a, id); });
          if (me === handle) acct = next;
        },
      });
    } finally { replyTaking = false; }
  }

  function oppCall(name, ...args) {
    const mod = window.XP && window.XP.opportunityUi;
    const ctl = mod && typeof mod.get === 'function' ? mod.get() : null;
    if (!ctl || typeof ctl[name] !== 'function') return undefined;
    const failed = (e) => {
      logEvent('warn', 'opportunity.hook_error', { hook: name, kind: String((e && e.name) || 'Error').slice(0, 40) }); // 只记类型：出错信息里可能带材料
      return undefined;
    };
    try {
      const r = ctl[name](...args);
      return r && typeof r.catch === 'function' ? r.catch(failed) : r;
    } catch (e) {
      return failed(e);
    }
  }

  /** 选题工作台交过来的写稿：与普通入口用同一个面板，材料单独挂上。不补抓上下文，不接回旧草稿，也不自动开始 */
  function openResearchDraft(o) {
    if (!o || !o.research || !C) return false;
    if (o.source && o.source.id) {
      if (!openDraftFromXcos(o.source, { mode: o.mode, sendAs: o.sendAs, templateId: o.templateId, target: o.target, fresh: true })) return false;
    } else openCopilotForSource(o.source, '', { mode: 'post', freeWrite: true, topic: o.freeTopic || '', noContextFetch: true, startFresh: true });
    if (!ui.copilot || !ui.copilot.open) return false;
    ui.copilot.research = o.research;
    renderCopilotUi();
    return true;
  }

  /** 这一稿现在能不能填入。普通写稿总是可以；带研究材料时由 opportunity.js 判断，判断不了就不填 */
  function researchBlock(cp, text) {
    if (!cp || !cp.research) return '';
    const why = oppCall('fillProblem', cp, text);
    return typeof why === 'string' ? why : V.L('暂时核对不了研究材料，请先复制文字，刷新页面后重试', 'The research material cannot be checked right now. Copy the text and reload the page');
  }

  /** 补回没核实的标记：写稿返回、换写法、接回缓存之后都经过这里 */
  function guardResearchDrafts(cp, fresh) {
    if (!cp || !cp.research || !Array.isArray(cp.drafts) || !cp.drafts.length) return;
    const next = oppCall('guardDrafts', cp, cp.drafts);
    if (!Array.isArray(next)) return;
    cp.drafts = next;
    if (fresh || !cp.userEdited) cp.text = next[Number(cp.draftIdx) || 0] || cp.text; // 手改过的正文不动，填入前会再核对
  }

  function oppKeyParts(cp) {
    const k = oppCall('keyParts', cp);
    return k && Object.keys(k).length ? k : null;
  }

  /** 重绘之后把键盘焦点放回同一个按钮；按钮没了就放到写稿面板里研究材料的第一个按钮 */
  let oppFocus = '';
  function keepOppFocus(scope) {
    const el = scope && scope.activeElement;
    const key = (el && el.dataset && el.dataset.oppKey) || oppFocus;
    oppFocus = '';
    if (!key) return () => {};
    return () => {
      if (scope.activeElement) return;
      const next = [...scope.querySelectorAll('[data-opp-key]')].find((x) => x.dataset.oppKey === key) || scope.querySelector('.opp-cp [data-opp-key]');
      if (next) next.focus({ preventScroll: true });
    };
  }

  /** 改稿时更新下方的提示与「填入」按钮；整块重绘会打断输入。whole 为换了一条草稿：采用状态也要换 */
  function syncOppLive(rootShadow, whole) {
    const cp = ui.copilot;
    const box = rootShadow && rootShadow.querySelector(whole ? '[data-opp-foot]' : '[data-opp-live]');
    if (!cp || !box || typeof V.renderOppFoot !== 'function') return;
    box.innerHTML = V.renderOppFoot(cp, ui, !whole);
    const md = !whole && rootShadow.querySelector('[data-opp-md="draft"]');
    if (md) md.href = `data:text/markdown;charset=utf-8,${encodeURIComponent(cp.text || '')}`;
  }

  /** 与信息流「帮我写稿 / 帮我评价」按钮相同：推文仍在页面上时按 DOM 重新提取素材（含回复上下文），否则用面板里的事实 */
  function openDraftFromXcos(src, o) {
    const opts = o || {};
    if (!src || !src.id || !C) return false;
    const isReply = opts.mode === 'reply';
    const target = opts.target && opts.target.tweetContainer && opts.target.tweetContainer.isConnected ? opts.target : null;
    let source = src;
    if (target && typeof C.extractTweetFromContainer === 'function') {
      const fromDom = C.extractTweetFromContainer(target, acct);
      if (fromDom && String(fromDom.id) === String(src.id)) source = fromDom;
    }
    if (isReply) {
      source = Object.assign({}, source, { isReply: true });
      if (target && typeof C.extractThreadContextFromTargets === 'function' && typeof C.findFeedTweetTargets === 'function') {
        const getStyle = typeof window.getComputedStyle === 'function' ? window.getComputedStyle : null;
        const all = C.findFeedTweetTargets(document, getStyle, { pathname: location.pathname });
        source.threadContext = C.extractThreadContextFromTargets(target, all, acct, { pathname: location.pathname });
      }
    }
    openCopilotForSource(source, opts.templateId || '', {
      mode: isReply ? 'reply' : 'post',
      sendAs: opts.sendAs || '',
      idea: opts.idea || '',
      replyTargetEl: target ? target.tweetContainer : null,
      noContextFetch: true,
      startFresh: Boolean(opts.templateId || opts.fresh),
    });
    return true;
  }

  /* X Creator OS：上游首次引导弹窗关闭后持久保持关闭（上游只记在内存，刷新后会再次弹出） */
  const XCOS_ONBOARD_DISMISSED_KEY = 'xcos:onboardDismissed';
  async function loadOnboardDismissed() {
    try {
      const got = await chrome.storage.local.get(XCOS_ONBOARD_DISMISSED_KEY);
      return !!(got && got[XCOS_ONBOARD_DISMISSED_KEY]);
    } catch (e) {
      return false;
    }
  }
  /* X Creator OS · 云端同步：同步在后台进行；页面只显示状态，并在打开、切回页面时叫后台看看其他电脑有没有新内容 */
  const XCOS_SYNC_KEY = 'xcos:sync';
  const CLOUD_KICK_MS = 5 * 60000;
  let cloudKickAt = 0;
  async function loadCloudState() {
    try {
      const got = await chrome.storage.local.get(XCOS_SYNC_KEY);
      ui.cloud = (got && got[XCOS_SYNC_KEY]) || null;
    } catch (e) {
      ui.cloud = null;
    }
  }
  function kickCloudSync(minGap) {
    if (!ui.cloud || document.visibilityState !== 'visible' || Date.now() - cloudKickAt < minGap) return;
    cloudKickAt = Date.now();
    try {
      chrome.runtime.sendMessage({ type: 'xcos:sync-kick' }, () => { void chrome.runtime.lastError; });
    } catch (e) { /* 扩展更新过：刷新页面后恢复 */ }
  }
  function persistOnboardDismissed() {
    try {
      Promise.resolve(chrome.storage.local.set({ [XCOS_ONBOARD_DISMISSED_KEY]: Date.now() })).catch(() => {});
    } catch (e) {
      /* 扩展上下文失效时忽略，下次关闭再写 */
    }
  }

  function currentTz() {
    const lang = V && typeof V.resolveLang === 'function' ? V.resolveLang(settings && settings.lang) : 'zh';
    if (TZ && typeof TZ.resolveTimezone === 'function') {
      return TZ.resolveTimezone(settings && settings.timezone, { lang });
    }
    return lang === 'en' ? 'America/New_York' : 'Asia/Shanghai';
  }
  const OCR_PATH = /^\/i\/jf\/creators\/original_content_rewards/;
  const PAYWALL_PATH = /^\/i\/jf\/creators\/analytics_paywall/;
  const CREATOR_PATH = /^\/i\/jf\/creators\//;
  const ANALYTICS_PATH = /^\/i\/account_analytics/;
  const CONTENT_PATH = /^\/i\/account_analytics\/content/;
  const HOME_PATH = /^\/home\/?$/;
  const NOTIFICATIONS_PATH = /^\/notifications/;
  const DEFAULT_OCR_URL = 'https://x.com/i/jfapi/creators/original_content_rewards';

  let handle = null;
  let settings = null;
  let acct = null;
  /** 智能初筛的界面状态：兴趣表单、展开了哪些、刚移出的那条；切换账号时重置，免得把没保存的兴趣带到另一个账号 */
  const newRadarSmart = () => ({ edit: false, draft: {}, more: false, low: false, rejected: false, handled: false, votes: 0, similar: '', undo: null });
  const ui = {
    collapsed: false,
    showSettings: false,
    showPro: false,
    settingsTab: 'general',
    syncing: false,
    syncNote: '',
    loginSwitched: false, // 浏览器登录的已经是另一个账号：自动同步已停，提示刷新
    exportNote: '',
    dismissOnboard: false,
    onboardModal: false,
    dismissSpotlight: false,
    celebrateModal: false,
    celebrateStep: 'welcome',
    celebratePersonaDraft: undefined,
    exposureModal: null,
    onSetupPage: false,
    radarSyncing: false,
    radarSmart: newRadarSmart(),
    bmSyncing: false,
    bmSyncProgress: '',
    bmDetailHandle: null,
    bmFetchingHandle: null,
    bmAddOpen: null,
    bmAddError: '',
    bmCandOpen: false,
    bmStyleEditing: false,
    bmStyleEditFor: '',
    bmStyleDraft: '',
    bmStyleBusyHandle: null,
    bmStyleError: '',
    bmStyleErrorFor: '',
    bmPackMode: null,
    bmPackIncludeCards: true,
    bmPackSelected: null,
    bmPackInput: '',
    bmPackUpdateCards: false,
    bmPackNotice: '',
    aiKeyMasked: '',
    proBusy: false,
    proNote: '',
    proErr: false,
    grokQuotaBusy: false,
    formulaBusyKey: '',
    formulaConfirmKey: '',
    formulaError: '',
    formulaErrorKey: '',
    copilot: {
      open: false,
      reqId: 0,
      source: null,
      templateId: 'contrarian',
      generatedTemplateId: '',
      voiceHandle: '',
      generatedVoiceHandle: '',
      draftCache: {},
      voiceSyncing: false,
      quickVoiceOpen: false,
      quickVoiceDraft: '',
      quickVoiceError: '',
      contextLoading: false,
      contextPromise: null,
      contextAttempted: false,
      freeWrite: false,
      idea: '',
      generatedIdea: '',
      topic: '',
      generatedTopic: '',
      expertise: null,
      generatedExpertise: null,
      langPick: null,
      generatedLangPick: null,
      loading: false,
      text: '',
      drafts: [],
      angles: [],
      draftIdx: 0,
      reason: '',
      error: '',
      needWarmup: false,
      fillNote: '',
      fillNoteKind: '',
      publishing: false,
      userEdited: false,
      personaOpen: false,
      personaDraft: null,
      muteMenuOpen: false,
    },
    replyGuard: {
      peekOpen: false,
      modalOpen: false,
      settingsModalOpen: false,
      hasScanned: false,
      loading: false,
      phase: '',
      sending: false,
      stopRequested: false,
      finished: false,
      muteMenuOpen: false,
      quickVoiceOpen: false,
      quickVoiceDraft: '',
      quickVoiceError: '',
      voiceSyncing: false,
      items: [],
      filteredBlacklistCount: 0,
      totalUnreplied: 0,
      windowHours: 24,
      pendingCount: 0,
      error: '',
      notice: '',
      noticeKind: '',
    },
  };
  let host = null;
  let shadow = null;
  let isEmbedded = false;
  let isModalHost = false;
  let draggedSincePress = false;
  let positionSave = Promise.resolve();
  let scrollLocked = false;
  let prevOverflow = null;
  let mountObserver = null;
  let bootAt = Date.now();
  const startedAt = Date.now();
  let lastHtml = '';
  let pending = []; // handle 识别前收到的数据
  let syncSeq = 0;
  let activeSync = null;
  let ocrHeldAt = 0; // 收益因为归属无法证明而没存：10 分钟内不为它单独再取
  let syncNoteTimer = null;
  let exportNoteTimer = null;
  let onboardingSyncLock = false;
  const articleFetchAttempted = new Set();
  const articleSkipLogged = new Set();
  let articleWebpackRetries = 0;
  let articleRetryTimer = null;
  let pendingArticleKeys = [];

  function logEvent(level, event, data) {
    if (Log && typeof Log.record === 'function') Log.record(level, event, data);
  }

  const seenGqlLog = new Set();

  /* ---------- 当前账号 ---------- */

  const RESERVED_X_PATHS = new Set([
    'home', 'explore', 'notifications', 'messages', 'settings', 'compose',
    'search', 'i', 'jobs', 'lists', 'bookmarks', 'communities', 'premium',
    'grok', 'tos', 'privacy', 'login', 'logout', 'signup', 'intent',
    'share', 'download', 'about', 'help', 'money', 'calls', 'chat',
    'articles', 'history', 'verified', 'creators',
  ]);

  const GENERIC_AVATAR_ALT_RE = /^(?:avatar|profile|account|user|头像|頭像|账号|帳號|个人资料|個人資料|アカウント|プロフィール)$/i;
  const AVATAR_IMG_SEL = 'img[src*="pbs.twimg.com/profile_images/"]';

  function findAccountSwitcherBtn(currentHandle) {
    const byTestId = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
    if (byTestId) return byTestId;
    const targetAt = currentHandle ? '@' + String(currentHandle).toLowerCase() : null;
    const buttons = document.querySelectorAll('header button, nav button, [role="navigation"] button');
    for (const btn of buttons) {
      if (btn.closest && btn.closest('main, [data-testid="primaryColumn"]')) continue;
      const txt = btn.textContent || '';
      if (targetAt) {
        if (txt.toLowerCase().includes(targetAt)) return btn;
      } else if (/@([A-Za-z0-9_]{1,15})\b/.test(txt)) {
        return btn;
      }
    }
    const menuBtns = document.querySelectorAll(
      'button[aria-label="Account menu" i], button[aria-label="账号菜单"], button[aria-label="帳戶選單"], button[aria-label="アカウントメニュー"], header button[aria-haspopup], nav button[aria-haspopup]'
    );
    let fallbackMenu = null;
    for (const btn of menuBtns) {
      if (btn.querySelector(AVATAR_IMG_SEL)) return btn;
      if (!fallbackMenu) fallbackMenu = btn;
    }
    for (const btn of buttons) {
      if (btn.querySelector(AVATAR_IMG_SEL)) return btn;
    }
    return fallbackMenu;
  }

  function extractSingleSegmentHandle(href) {
    const m = /^\/([A-Za-z0-9_]{1,15})(?:\/|$)/.exec(String(href || '').trim());
    if (!m) return null;
    return RESERVED_X_PATHS.has(m[1].toLowerCase()) ? null : m[1];
  }

  function detectHandle() {
    const btn = findAccountSwitcherBtn(null);
    const m = btn && /@([A-Za-z0-9_]{1,15})/.exec(btn.textContent || '');
    if (m) return m[1];
    const prof = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
    const h = prof && extractSingleSegmentHandle(prof.getAttribute('href'));
    if (h) return h;
    const ariaLinks = document.querySelectorAll(
      'nav a[aria-label="Profile" i], nav a[aria-label="个人资料"], nav a[aria-label="個人資料"], nav a[aria-label="プロフィール"], nav a[aria-label="Perfil" i], nav a[aria-label="Profil" i], nav a[aria-label="프로필"]'
    );
    for (const a of ariaLinks) {
      const ah = extractSingleSegmentHandle(a.getAttribute('href'));
      if (ah) return ah;
    }
    // x-web 无 aria-label/多语言兜底：从含 /home 的主导航中提取单段个人主页链接
    const navs = document.querySelectorAll('nav, [role="navigation"]');
    for (const nav of navs) {
      if (!nav.querySelector('a[href="/home"], a[href="/explore"]')) continue;
      for (const a of nav.querySelectorAll('a[href]')) {
        const href = String(a.getAttribute('href') || '').trim();
        if (!/^\/[A-Za-z0-9_]{1,15}$/.test(href)) continue;
        const cand = extractSingleSegmentHandle(href);
        if (cand) return cand;
      }
    }
    return null;
  }

  function readNodeText(el) {
    let out = '';
    for (const n of el.childNodes) {
      if (n.nodeType === 3) out += n.nodeValue || '';
      else if (n.nodeType === 1) {
        if (n.tagName === 'IMG' && /emoji/i.test(n.getAttribute('src') || '')) out += n.getAttribute('alt') || '';
        else out += readNodeText(n);
      }
    }
    return out.trim();
  }

  function detectDisplayName(currentHandle) {
    const btn = findAccountSwitcherBtn(currentHandle);
    if (!btn) return null;
    // 移除头像容器，彻底排除第三方插件挂在头像上的排名等徽章
    const clone = btn.cloneNode(true);
    clone.querySelectorAll('[data-testid^="UserAvatar-Container-"]').forEach((el) => el.remove());
    const blocks = [...clone.querySelectorAll('div[dir="ltr"]')];
    const lines = [];
    if (blocks.length) {
      for (const el of blocks) {
        const t = readNodeText(el);
        if (t && lines[lines.length - 1] !== t) lines.push(t);
      }
    }
    if (!lines.length) {
      const walk = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walk.nextNode())) {
        const t = (node.nodeValue || '').trim();
        if (t && lines[lines.length - 1] !== t) lines.push(t);
      }
    }
    const fromText = P.extractDisplayNameFromLines(lines, currentHandle);
    if (fromText) return fromText;
    const avatarImg = btn.querySelector(AVATAR_IMG_SEL) || document.querySelector(`header ${AVATAR_IMG_SEL}, nav ${AVATAR_IMG_SEL}`);
    const alt = avatarImg ? (avatarImg.getAttribute('alt') || '').trim() : '';
    if (alt && currentHandle && !alt.startsWith('@') && !GENERIC_AVATAR_ALT_RE.test(alt)) {
      return P.extractDisplayNameFromLines([alt, '@' + currentHandle], currentHandle);
    }
    return null;
  }

  async function syncOnboardingState() {
    if (!handle || !acct || onboardingSyncLock) return;
    if (acct.analyticsLocked) return;
    const hasOverview = !!(acct.daily && Object.keys(acct.daily).length > 0);
    const hasContentSynced = !!(acct.posts && acct.posts.length > 0) || !!(acct.updated && acct.updated.content > 0);
    const hasOcr = !!(acct.ocr && acct.ocr.status && acct.ocr.status !== 'unknown');
    if ((!hasOverview || !hasContentSynced || !hasOcr) && !acct.onboardStarted) {
      onboardingSyncLock = true;
      try {
        acct = await S.update(handle, (a) => { a.onboardStarted = true; });
        logEvent('info', 'onboard.started', { hasOverview, hasContentSynced, hasOcr });
      } finally {
        onboardingSyncLock = false;
      }
      return;
    }
    if (acct.onboardStarted && !acct.onboardCelebrated && hasOverview && hasContentSynced && hasOcr && !ui.celebrateModal) {
      ui.celebrateModal = true;
      ui.celebrateStep = 'welcome';
      ui.celebratePersonaDraft = undefined;
      ui.dismissSpotlight = true;
      hideSpotlight();
      logEvent('info', 'onboard.celebrate_show', { path: location.pathname });
    }
  }

  /* ---------- 浏览器登录的还是不是这个页面的账号（account-owner.js） ---------- */

  /*
   * 登录是整个浏览器共用的：别的标签页切换账号后，这个没刷新的页面还显示旧账号，请求拿回来的却是新账号的数据。
   * 登录换过，或响应证明是别人的，就停下自动同步、不再存这个页面收到的账号数据，并提示刷新；登录换回来会自己恢复。
   */
  const readLogin = () => AO.loginId(document.cookie);
  let loginAtLoad = readLogin();
  let foreignFor = ''; // 响应证明登录的不是它时，记下页面上的账号
  let loginWasOther = false;
  let loginHeldAt = 0;

  function loginSwitched() {
    return AO.loginChanged(loginAtLoad, readLogin()) || Boolean(foreignFor && foreignFor === handle);
  }

  /** X 在本页切换账号时会先换登录再刷新，所以停顿 2 秒再提示；用户点了同步就立刻提示 */
  function checkLogin(now) {
    if (!loginAtLoad) loginAtLoad = readLogin();
    const other = AO.loginChanged(loginAtLoad, readLogin());
    if (loginWasOther && !other) foreignFor = ''; // 登录换回来了
    loginWasOther = other;
    if (!loginSwitched()) loginHeldAt = 0;
    else if (!loginHeldAt) loginHeldAt = Date.now();
    const show = Boolean(loginHeldAt) && (Boolean(now) || ui.loginSwitched || Date.now() - loginHeldAt >= 2000);
    if (show === ui.loginSwitched) return;
    ui.loginSwitched = show;
    if (show) logEvent('warn', 'login.switched', { byResponse: Boolean(foreignFor && foreignFor === handle) });
    renderSoon();
  }

  /** 存数据前按页面确认一次当前账号：刚打开页面时用的是上次缓存的，刚切换时定时检查还没轮到 */
  async function followPageAccount() {
    const live = detectHandle();
    if (live && live !== handle) await setHandle(live, false);
  }

  async function setHandle(h, fromCache) {
    if (!h || h === handle) return;
    if (handle) loginAtLoad = readLogin(); // 页面自己换到了新账号，从现在的登录重新算
    foreignFor = '';
    handle = h;
    xcosCall('setHandle', h);
    sequelCall('onHandle', h);
    oppCall('onHandle', h);
    ui.radarSmart = newRadarSmart();
    if (acct) FM.forget(); // 第一次认出账号时不清：直接打开帖子页时，推文可能先到
    logEvent('info', 'handle.set', { handle: h, fromCache: !!fromCache });
    if (!fromCache) S.saveLastHandle(handle).catch(() => {});
    acct = await S.load(handle);
    const queued = pending;
    pending = [];
    for (const msg of queued) await ingest(msg);
    await syncOnboardingState();
    await syncProfileMeta();
    watchAnalyticsPaywall();
    maybeFetchArticleTitles();
    await loadSavedDrafts(h);
    render();
    scheduleTimelineScan();
    setTimeout(checkAutoSync, 3000);
    scheduleTopFormulaCheck(800);
    maybeBootCloudSync();
  }

  function logArticleSkip(reason, extra) {
    const key = (handle ? handle.toLowerCase() : '') + ':' + reason;
    if (articleSkipLogged.has(key)) return;
    articleSkipLogged.add(key);
    logEvent('info', 'articles.fetch_skip', Object.assign({ reason }, extra));
  }

  function maybeFetchArticleTitles() {
    if (!handle || !acct) return;
    const prefix = handle.toLowerCase() + ':';
    const missing = (acct.posts || []).filter(
      (p) => p && p.kind === 'article' && !p.text && !articleFetchAttempted.has(prefix + (p.articleId || p.id))
    );
    if (!missing.length) return;
    const templates = acct.syncTemplates || {};
    const articleTpl = templates.UserArticlesTweets || templates.ArticleEntitiesSlice || null;
    if (!acct.userId && !articleTpl) {
      logArticleSkip('no_user_id', { missing: missing.length });
      return;
    }
    let auth = null;
    for (const tpl of Object.values(templates)) {
      if (tpl && tpl.headers && tpl.headers.authorization) {
        auth = tpl.headers.authorization;
        break;
      }
    }
    if (!auth) {
      logArticleSkip('no_sync_cred', { missing: missing.length, ops: Object.keys(templates) });
      return;
    }
    pendingArticleKeys = missing.map((p) => prefix + (p.articleId || p.id));
    for (const k of pendingArticleKeys) articleFetchAttempted.add(k);
    logEvent('info', 'articles.fetch_start', { missing: missing.length, retry: articleWebpackRetries, path: location.pathname });
    window.postMessage({ source: 'xguru:fetch-articles', userId: acct.userId || null, auth, tpl: articleTpl }, location.origin);
  }

  /* ---------- 采集：数据分析接口 ---------- */

  function safeUrlPath(rawUrl) {
    try {
      return new URL(String(rawUrl || ''), location.origin).pathname;
    } catch (e) {
      return '';
    }
  }

  function findAuthHeader(templates) {
    for (const tpl of Object.values(templates || {})) {
      if (tpl && tpl.headers && tpl.headers.authorization) return tpl.headers.authorization;
    }
    return null;
  }

  function buildReplayTemplates(a, now) {
    const src = (a && a.syncTemplates) || {};
    const out = {};
    const dailyCount = a && a.daily ? Object.keys(a.daily).length : 0;
    for (const [op, tpl] of Object.entries(src)) {
      if (!tpl || !tpl.url) continue;
      const opts = op === 'accountOverviewDailyQuery' ? { minSpanDays: dailyCount < 60 ? 90 : 0 } : undefined;
      const refreshed = typeof P.refreshTemplate === 'function'
        ? P.refreshTemplate(op, tpl, now, opts)
        : Object.assign({}, tpl, { url: typeof P.refreshTemplateUrl === 'function' ? P.refreshTemplateUrl(op, tpl.url, now, opts) : tpl.url });
      out[op] = refreshed;
    }
    const hasAnyTpl = Object.keys(out).length > 0;
    const hasOcrRecord = !!(a && ((a.ocr && a.ocr.status && a.ocr.status !== 'unknown') || (a.updated && a.updated.ocr > 0)));
    if (!out.ocrApi && (hasAnyTpl || hasOcrRecord)) {
      const auth = findAuthHeader(out);
      out.ocrApi = {
        url: DEFAULT_OCR_URL,
        method: 'GET',
        headers: Object.assign(
          { 'x-twitter-active-user': 'yes', 'x-twitter-auth-type': 'OAuth2Session' },
          auth ? { authorization: auth } : {}
        ),
        body: null,
      };
    }
    // 收益响应里没有账号标识：这一轮没有别的数据能证明是谁的，就不取
    if (out.ocrApi && !out.accountOverviewDailyQuery && !out.contentPageQuery && !(a.userId && readLogin() === String(a.userId))) delete out.ocrApi;
    return out;
  }

  /** verified：来自已核对过归属的一轮自动同步 */
  async function ingest(msg, verified) {
    const now = Date.now();
    if (msg.op === 'accountSettings' || msg.op === 'viewerProfile') {
      let info;
      try {
        info = JSON.parse(msg.body);
      } catch (e) {
        return;
      }
      const sn = info && typeof info.screen_name === 'string' ? info.screen_name.trim() : '';
      if (sn && !handle) await setHandle(sn, false);
      if (sn && handle && acct && sn.toLowerCase() === handle.toLowerCase()) {
        const netName = typeof info.name === 'string' ? info.name.trim() : '';
        const netAvatar = typeof info.avatar === 'string' && info.avatar.startsWith('https://pbs.twimg.com/')
          ? info.avatar.replace('_normal.', '_bigger.')
          : '';
        const needName = !!(netName && !acct.displayName);
        const needAvatar = !!(netAvatar && !acct.avatar);
        if (needName || needAvatar) {
          acct = await S.update(handle, (a) => {
            if (needName) a.displayName = netName;
            if (needAvatar) a.avatar = netAvatar;
          });
          if (settings) renderSoon();
        }
      }
      return;
    }
    if (msg.op === 'ocrApi') {
      // 收益没有账号标识：自动同步的要整轮核对过，页面自己加载的要求登录没有换过
      await followPageAccount();
      if (msg.fromReplay ? !verified : loginSwitched()) {
        logEvent('warn', 'ingest.ocr_unverified', { fromReplay: Boolean(msg.fromReplay) });
        return;
      }
      let ocr = null;
      let format = 'json';
      if (msg.encoding === 'base64') {
        format = 'jetfuel';
        ocr = P.parseOcrJetfuel(msg.body);
      } else {
        let json;
        try {
          json = JSON.parse(msg.body);
        } catch (e) {
          logEvent('warn', 'ingest.json_error', { op: msg.op, path: safeUrlPath(msg.url) });
          return;
        }
        ocr = P.parseOcrJson(json);
      }
      if (!ocr || ocr.status === 'unknown') {
        logEvent('info', 'ingest.ocr_ignored', {
          format,
          path: safeUrlPath(msg.url),
          status: ocr ? ocr.status : 'null',
          len: msg.body ? msg.body.length : 0,
        });
        return;
      }
      if (!handle) return void pending.push(msg);
      acct = await S.update(handle, (a) => {
        S.mergeOcr(a, ocr, now);
        if (msg.tpl && (!msg.fromReplay || !a.syncTemplates || !a.syncTemplates[msg.op])) {
          a.syncTemplates = Object.assign({}, a.syncTemplates, { ocrApi: msg.tpl });
        }
      });
      logEvent('info', 'ingest.ocr_api_ok', {
        format,
        status: ocr.status,
        payouts: ocr.payouts ? ocr.payouts.length : 0,
        progress: ocr.progress ? ocr.progress.length : 0,
      });
      await syncOnboardingState();
      renderSoon();
      return;
    }

    let json;
    try {
      json = JSON.parse(msg.body);
    } catch (e) {
      logEvent('warn', 'ingest.json_error', { op: msg.op });
      return;
    }
    if (msg.op === 'accountOverviewDailyQuery') {
      const ov = P.parseOverview(json);
      if (!ov) {
        logEvent('warn', 'ingest.overview_empty', { op: msg.op });
        return;
      }
      if (!handle && ov.handle) await setHandle(ov.handle, false);
      // 响应里没有 @用户名：先按页面确认当前账号，再核对数字 ID，不是这个账号的不存
      await followPageAccount();
      if (!handle) return void pending.push(msg);
      const owner = handle;
      const known = await S.load(owner);
      const mismatch = S.overviewMismatch(known, ov, known.userId ? [] : await S.otherUserIds(owner))
        || (!known.userId && loginSwitched() ? 'login_switched' : ''); // ID 还没绑定，登录又换过：绑上去就会认错
      if (mismatch) {
        logEvent('warn', 'ingest.overview_account_mismatch', { reason: mismatch, expected: owner });
        if (mismatch !== 'other_account') foreignFor = owner;
        return;
      }
      acct = await S.update(owner, (a) => {
        S.mergeOverview(a, ov, now);
        if (msg.tpl && (!msg.fromReplay || !a.syncTemplates || !a.syncTemplates[msg.op])) {
          a.syncTemplates = Object.assign({}, a.syncTemplates, { [msg.op]: msg.tpl });
        }
      });
      const ovDays = Object.keys(ov.daily || {}).sort();
      const recentVals = Object.values(ov.recent || {});
      const recentSum = recentVals.reduce((s, v) => s + (Number(v) || 0), 0);
      logEvent('info', 'ingest.overview_ok', {
        days: ovDays.length,
        recent: recentVals.length,
        dataTo: ovDays.length ? ovDays[ovDays.length - 1] : null,
        recentSum,
      });
    } else if (msg.op === 'contentPageQuery') {
      const c = P.parseContent(json);
      if (!c) {
        logEvent('warn', 'ingest.content_empty', { op: msg.op });
        return;
      }
      await followPageAccount();
      const h = c.handle || handle;
      if (!h) return void pending.push(msg);
      if (!handle) await setHandle(h);
      if (h.toLowerCase() !== handle.toLowerCase()) {
        logEvent('warn', 'ingest.content_handle_mismatch', { got: h, expected: handle });
        foreignFor = handle;
        return; // 不是当前登录账号的数据
      }
      if (c.handle) foreignFor = ''; // 收到的就是这个账号自己的
      // 改了 @用户名：数字 ID 与另一个名字下的数据相同，先接过来再存这次的
      if (c.handle && c.userId && !(await S.load(handle)).userId) {
        const former = await S.adoptRenamed(handle, c.userId);
        if (former) {
          logEvent('info', 'account.renamed', { from: former, to: handle });
          await loadSavedDrafts(handle);
          showSyncNote(V.L(`已接上改名前 @${former} 的数据`, `Continued from @${former}`));
        }
      }
      acct = await S.update(handle, (a) => {
        S.mergeContent(a, c, now, currentTz());
        if (C) C.reconcileAdopted(a);
        if (msg.tpl && (!msg.fromReplay || !a.syncTemplates || !a.syncTemplates[msg.op])) {
          a.syncTemplates = Object.assign({}, a.syncTemplates, { [msg.op]: msg.tpl });
        }
      });
      if (Array.isArray(c.posts) && c.posts.length) {
        recordFeedMetrics(c.posts.map((p) => ({
          id: p.id,
          authorHandle: h,
          text: p.text || '',
          views: p.impressions || 0,
          likes: p.likes || 0,
          retweets: p.retweets || p.reposts || 0,
          replies: p.replies || 0,
          bookmarks: p.bookmarks || 0,
          createdAt: p.createdAt || 0,
        })));
      }
      const allPosts = acct.posts || [];
      const articlePosts = allPosts.filter((p) => p && p.kind === 'article');
      logEvent('info', 'ingest.content_ok', {
        posts: c.posts ? c.posts.length : 0,
        total: allPosts.length,
        articles: articlePosts.length,
        untitledArticles: articlePosts.filter((p) => !p.text).length,
        hasUserId: !!acct.userId,
      });
    } else if (msg.op === 'UserArticlesTweets' || msg.op === 'ArticleEntitiesSlice') {
      const parsed = P.parseArticleTitles(json);
      if (!parsed) {
        logEvent('warn', 'ingest.article_titles_empty', {
          op: msg.op,
          dataKeys: json && json.data ? Object.keys(json.data) : [],
        });
        return;
      }
      if (!handle) return void pending.push(msg);
      const untitledBefore = (acct && acct.posts ? acct.posts : []).filter((p) => p && p.kind === 'article' && !p.text).length;
      acct = await S.update(handle, (a) => {
        S.mergeArticleTitles(a, parsed);
        if (msg.tpl && (!msg.fromReplay || !a.syncTemplates || !a.syncTemplates[msg.op])) {
          a.syncTemplates = Object.assign({}, a.syncTemplates, { [msg.op]: msg.tpl });
        }
      });
      const remainingUntitled = (acct && acct.posts ? acct.posts : []).filter((p) => p && p.kind === 'article' && !p.text).length;
      logEvent('info', 'ingest.article_titles_ok', {
        op: msg.op,
        parsedCount: Object.keys(parsed.titles).length,
        untitledBefore,
        remainingUntitled,
      });
    }
    if (msg.op === 'contentPageQuery' || msg.op === 'accountOverviewDailyQuery') {
      maybeFetchArticleTitles();
    }
    await syncOnboardingState();
    renderSoon();
    if (msg.op === 'contentPageQuery' || msg.op === 'UserArticlesTweets' || msg.op === 'ArticleEntitiesSlice') {
      scheduleTopFormulaCheck(600);
    }
  }

  function showSyncNote(text) {
    clearTimeout(syncNoteTimer);
    ui.syncNote = text;
    renderSoon();
    syncNoteTimer = setTimeout(() => {
      ui.syncNote = '';
      renderSoon();
    }, 4000);
  }

  /**
   * 一轮自动同步结束（或超时）：攒下的响应先整轮核对归属，再一起存。对不上的整轮不存；
   * 没有东西能证明归属时收益不存，其余照旧（每日曝光与内容各自还会再核对一次）。
   */
  async function settleSync(res) {
    const round = activeSync;
    if (!round || round.settling) return;
    round.settling = true;
    clearTimeout(round.timeout);
    const parsed = (op, parse) => {
      const msg = round.got.find((m) => m.op === op);
      try {
        return msg ? parse(JSON.parse(msg.body)) : null;
      } catch (e) {
        return null;
      }
    };
    let out = res;
    try {
      if (round.got.length) {
        const known = await S.load(round.owner);
        const verdict = round.owner !== handle ? 'moved' : AO.loginChanged(loginAtLoad, readLogin()) ? 'mismatch' : AO.judgeRound(known, {
          overview: parsed('accountOverviewDailyQuery', P.parseOverview),
          content: parsed('contentPageQuery', P.parseContent),
          others: known.userId ? [] : await S.otherUserIds(round.owner),
          login: readLogin(),
        });
        if (verdict === 'ok' || verdict === 'unknown') {
          if (verdict === 'ok') foreignFor = '';
          else ocrHeldAt = Date.now();
          // 内容响应带 @用户名，先存它：以前记错的数字 ID 会先改正
          const list = round.got.filter((m) => verdict === 'ok' || m.op !== 'ocrApi');
          for (const msg of list.sort((a, b) => Number(b.op === 'contentPageQuery') - Number(a.op === 'contentPageQuery'))) await ingest(msg, verdict === 'ok');
          if (verdict === 'unknown') out = Object.assign({}, res, { synced: res.synced.filter((op) => op !== 'ocrApi') });
        } else {
          if (verdict === 'mismatch') foreignFor = round.owner;
          logEvent('warn', 'sync.account_mismatch', { reason: verdict, expected: round.owner });
          out = { synced: [], failed: [], dropped: true };
        }
      }
    } finally {
      finishSync(out);
      checkLogin();
    }
  }

  function finishSync(res) {
    if (!activeSync) return;
    const { startedAt, timeout, reason } = activeSync;
    clearTimeout(timeout);
    activeSync = null;
    const elapsed = Date.now() - startedAt;
    const wait = reason === 'manual' ? Math.max(0, 500 - elapsed) : 0;
    setTimeout(() => {
      ui.syncing = false;
      const synced = res && Array.isArray(res.synced) ? res.synced : [];
      const failed = res && Array.isArray(res.failed) ? res.failed : [];
      logEvent(
        failed.length ? 'warn' : 'info',
        'sync.done',
        { reason, synced, failed, timings: res && res.timings ? res.timings : undefined }
      );
      if (res && res.dropped) {
        renderSoon();
      } else if (failed.length && !synced.length) {
        showSyncNote(V.L('自动同步暂未成功，打开分析页可重新同步', 'Auto sync failed; open Analytics to resync'));
      } else if (reason === 'manual' && !synced.includes('ocrApi') && !OCR_PATH.test(location.pathname)) {
        showSyncNote(V.L('已同步曝光；打开一次「收益」页后可同步收益', 'Views synced; open Rewards once to sync earnings'));
      } else {
        renderSoon();
      }
      if (reason === 'manual') maybeFetchArticleTitles();
    }, wait);
  }

  async function triggerSync(reason) {
    if (ui.syncing || !handle || !acct) return;
    if (AO.loginChanged(loginAtLoad, readLogin())) return checkLogin(true); // 登录已换人，取回来的不会是这个账号的
    if (reason === 'manual') {
      const prefix = handle.toLowerCase() + ':';
      for (const k of [...articleFetchAttempted]) {
        if (k.startsWith(prefix)) articleFetchAttempted.delete(k);
      }
      articleSkipLogged.clear();
      articleWebpackRetries = 0;
    }
    const templates = acct.syncTemplates || {};
    const replayTemplates = buildReplayTemplates(acct, Date.now());
    const hasTpl = Object.keys(replayTemplates).length > 0;
    const onOcr = OCR_PATH.test(location.pathname);
    if (!hasTpl && !onOcr) {
      logEvent('info', 'sync.skip_no_tpl', { reason, path: location.pathname });
      if (reason === 'manual') showSyncNote(V.L('请先打开一次「分析」页以建立自动同步', 'Open Analytics once to enable auto sync'));
      return;
    }
    logEvent('info', 'sync.start', {
      reason,
      ops: Object.keys(replayTemplates),
      onOcr,
      synthesizedOcr: !templates.ocrApi && !!replayTemplates.ocrApi,
    });
    ui.syncing = true;
    ui.syncNote = '';
    renderSoon();

    const now = Date.now();
    acct = await S.update(handle, (a) => {
      a.updated = Object.assign({ overview: 0, content: 0, ocr: 0, syncAttempt: 0 }, a.updated, { syncAttempt: now });
    });

    if (onOcr) watchOcrPage();
    if (!hasTpl) {
      activeSync = { id: 0, startedAt: now, timeout: setTimeout(() => finishSync({ synced: ['ocr'], failed: [] }), 750) };
      return;
    }

    const id = ++syncSeq;
    const timeout = setTimeout(() => settleSync({ synced: [], failed: [{ op: 'timeout', status: 0 }] }), 20000);
    activeSync = { id, startedAt: now, timeout, reason, hadOcrReq: !!replayTemplates.ocrApi, owner: handle, got: [] };
    window.postMessage({ source: 'xguru:sync-req', id, templates: replayTemplates }, location.origin);
  }

  function checkAutoSync() {
    if (!handle || !acct || !settings || ui.syncing || ui.showSettings) return;
    if (settings.autoSync === false) return;
    if (!safetyAllows('autoAnalyticsSync')) return;
    if (document.visibilityState !== 'visible' || loginSwitched()) return;
    const now = Date.now();
    const templates = acct.syncTemplates || {};
    const replayTemplates = buildReplayTemplates(acct, now);
    if (!Object.keys(replayTemplates).length) return;
    const intervalMs = Math.max(3, Number(settings.syncIntervalMin) || 3) * 60000;
    const u = acct.updated || {};
    const lastAttempt = u.syncAttempt || 0;
    const lastCore = Math.max(u.overview || 0, u.content || 0, lastAttempt);
    const needOcrBackfill = !templates.ocrApi && !!replayTemplates.ocrApi && u.ocr > 0 && now - u.ocr >= 10 * 60000 && now - lastAttempt >= 30000 && now - ocrHeldAt >= 10 * 60000;
    if (needOcrBackfill || now - lastCore >= intervalMs) triggerSync('auto');
  }

  /* ---------- 热点雷达 & 对标账号同步与副驾出稿 ---------- */

  let radarSeq = 0;
  let activeRadarSync = null;
  let bmSeq = 0;
  const pendingBmFetches = new Map();
  let grokSeq = 0;
  const pendingGrokReqs = new Map();
  let grokQuotaSeq = 0;
  const pendingGrokQuotaReqs = new Map();
  let lastGrokQuotaFetchAt = 0;

  function patchGrokQuotaBoxInDom() {
    if (!shadow || !acct || !settings || !V || typeof V.renderGrokQuotaBoxInner !== 'function') return;
    const box = shadow.querySelector('[data-grok-quota-box]');
    if (!box) return;
    box.innerHTML = V.renderGrokQuotaBoxInner(V.buildModel(acct, settings, Date.now()), ui);
  }

  function refreshGrokQuota(force) {
    if (!handle || !acct || ui.grokQuotaBusy) return Promise.resolve(null);
    const cur = acct.grokQuota && typeof acct.grokQuota === 'object' ? acct.grokQuota : null;
    if (!safetyAllows('xGrok')) return Promise.resolve(cur);
    const now = Date.now();
    const resetValid = !cur || !cur.resetAtMs || cur.resetAtMs > now;
    if (!force && cur && cur.updatedAt && (now - cur.updatedAt) < 5 * 60000 && resetValid) {
      return Promise.resolve(cur);
    }
    if (force && (now - lastGrokQuotaFetchAt) < 5000) {
      return Promise.resolve(cur);
    }
    lastGrokQuotaFetchAt = now;
    ui.grokQuotaBusy = true;
    patchGrokQuotaBoxInDom();
    return new Promise((resolve) => {
      const id = ++grokQuotaSeq;
      const timeout = setTimeout(() => {
        if (!pendingGrokQuotaReqs.has(id)) return;
        pendingGrokQuotaReqs.delete(id);
        ui.grokQuotaBusy = false;
        patchGrokQuotaBoxInDom();
        resolve(null);
      }, 10000);
      pendingGrokQuotaReqs.set(id, { timeout, resolve });
      window.postMessage({ source: 'xguru:grok-quota-req', id }, location.origin);
    });
  }

  function isRateLimited(now) {
    return !!(acct && acct.rateLimitUntil && acct.rateLimitUntil > (now || Date.now()));
  }

  /** 写入指定账号；等待期间切换了账号时，只写回原来的账号，不把它的数据显示在新账号下 */
  async function updateAccount(h, fn) {
    const updated = await S.update(h, fn);
    if (h === handle) acct = updated;
    scheduleTimelineScan(); // 时间线上的分数随兴趣与反馈更新
  }

  /** 记下「对口 / 不要」；owner 是按钮所属的账号，切换账号后还没重绘的旧按钮不记到新账号名下 */
  async function voteRadar(id, v, owner, tweet) {
    if (owner.toLowerCase() !== handle.toLowerCase()) return;
    await updateAccount(handle, (a) => { PF.vote(a, id, v, Date.now(), tweet); });
  }

  /* 页面收到的推文先留在内存里：响应可能比账号数据、设置先到，刚切换账号时尤其如此 */
  const heldTweets = new Map();

  /** 认出账号后，把留着的推文里它自己写的记下来，补榜单里缺的那几条（page-posts.js）。没到时候就继续留着，下一次定时检查再看 */
  async function fillPagePosts() {
    if (!heldTweets.size) return;
    if (!xcosWritingOn()) {
      if (SAFE && SAFE.isLoaded()) heldTweets.clear(); // 设置已读到，是关着的
      return;
    }
    if (!acct || !PP.isFor(acct, handle) || loginSwitched()) return;
    const tweets = [...heldTweets.values()];
    if (detectHandle() === handle) heldTweets.clear(); // 页面也确认是这个账号，不用再留
    if (!PP.hasNews(acct, PP.own(tweets, acct, Date.now()))) return;
    await updateAccount(handle, (a) => { PP.merge(a, PP.own(tweets, a, Date.now()), Date.now()); });
    renderSoon();
  }

  async function ingestTimeline(msg) {
    if (!msg || !msg.body) return;
    let json;
    try {
      json = JSON.parse(msg.body);
    } catch (e) {
      return;
    }
    indexTweetGraphFromJson(json);
    xcosCall('ingestJson', json);
    const now = Date.now();
    const tweets = R ? R.extractTimelineTweets(json) : [];
    PP.hold(heldTweets, tweets, now);
    if (recordFeedMetrics(tweets)) scheduleTimelineScan();
    // 刚打开页面时用的是上次缓存的账号：写入前按页面核对一次，切换账号后的时间线不会记到旧账号名下
    await followPageAccount();
    if (!handle || !acct || !R) return;
    FM.remember(msg.op, tweets, now);
    if (loginSwitched()) return; // 这是另一个账号的时间线，不记进这个账号的热点
    const hasRateWarn = msg.rateRemaining != null && Number.isFinite(Number(msg.rateRemaining)) && Number(msg.rateRemaining) <= 2;
    if (!tweets.length && !msg.tpl && !hasRateWarn) return;

    const done = handledPosts();
    await updateAccount(handle, (a) => {
      if (tweets.length) S.mergeRadarData(a, tweets, now, done);
      S.updateRateLimit(a, msg.rateRemaining, msg.rateReset, 200, now);
      if (msg.tpl && (msg.op === 'HomeTimeline' || msg.op === 'HomeLatestTimeline')) {
        a.radarTemplates = Object.assign({}, a.radarTemplates, { [msg.op]: msg.tpl });
      }
      if (msg.tpl && (msg.op === 'UserTweets' || msg.op === 'UserOriginalsTimeline' || msg.op === 'UserByScreenName')) {
        a.gqlTemplates = Object.assign({}, a.gqlTemplates, { [msg.op]: msg.tpl });
      }
    });
    await fillPagePosts();
    renderSoon();
    maybeTriggerAutoPeek();
  }

  function finishRadarSync(res) {
    if (!activeRadarSync) return;
    clearTimeout(activeRadarSync.timeout);
    const h = activeRadarSync.handle;
    activeRadarSync = null;
    ui.radarSyncing = false;
    const now = Date.now();
    if (handle && acct && res) {
      updateAccount(h, (a) => {
        S.updateRateLimit(a, res.rateRemaining, res.rateReset, res.status, now);
        if (!a.radar || typeof a.radar !== 'object') a.radar = { items: [], updatedAt: 0, lastAutoSyncAt: 0 };
        a.radar.lastAutoSyncAt = now;
      }).then(renderSoon, renderSoon);
    } else {
      renderSoon();
    }
  }

  function triggerRadarSync(reason) {
    if (ui.radarSyncing || !handle || !acct || isRateLimited()) return;
    if (loginSwitched()) return reason === 'auto' ? undefined : checkLogin(true);
    const rTpl = acct.radarTemplates || {};
    const op = rTpl.HomeTimeline ? 'HomeTimeline' : (rTpl.HomeLatestTimeline ? 'HomeLatestTimeline' : 'HomeTimeline');
    const tpl = rTpl[op] || null;
    if (!tpl && reason === 'auto' && !HOME_PATH.test(location.pathname)) return;
    ui.radarSyncing = true;
    renderSoon();
    const id = ++radarSeq;
    const timeout = setTimeout(() => finishRadarSync({ ok: false, status: 0 }), 18000);
    activeRadarSync = { id, reason, timeout, handle };
    const targetLang = V.resolveLang(settings && settings.lang);
    window.postMessage({ source: 'xguru:radar-sync-req', id, op, tpl, targetLang }, location.origin);
  }

  function checkRadarAutoSync() {
    if (!handle || !acct || !settings || ui.radarSyncing || ui.showSettings) return;
    if (!safetyAllows('autoRadarSync')) return;
    if (document.visibilityState !== 'visible' || isRateLimited()) return;
    const rTpl = acct.radarTemplates || {};
    if (!rTpl.HomeTimeline && !rTpl.HomeLatestTimeline) return;
    const now = Date.now();
    const last = (acct.radar && (acct.radar.lastAutoSyncAt || acct.radar.updatedAt)) || 0;
    if (now - last >= 15 * 60000) {
      triggerRadarSync('auto');
    }
  }

  function fetchBenchmarkOne(bmHandle) {
    return new Promise((resolve) => {
      if (!handle || !acct || !B || !bmHandle) return resolve({ ok: false });
      const now = Date.now();
      if (isRateLimited(now)) return resolve({ ok: false, rateLimited: true });
      const bm = B.findBenchmark(acct, bmHandle);
      const id = ++bmSeq;
      ui.bmFetchingHandle = bmHandle;
      renderSoon();
      if (ui.replyGuard && ui.replyGuard.settingsModalOpen) renderRgModalPortal();
      const timeout = setTimeout(() => {
        pendingBmFetches.delete(id);
        if (ui.bmFetchingHandle && ui.bmFetchingHandle.toLowerCase() === bmHandle.toLowerCase()) {
          ui.bmFetchingHandle = null;
        }
        renderSoon();
        if (ui.replyGuard && ui.replyGuard.settingsModalOpen) renderRgModalPortal();
        resolve({ ok: false, status: 0 });
      }, 20000);
      pendingBmFetches.set(id, { resolve, timeout, handle: bmHandle });
      const targetLang = V.resolveLang(settings && settings.lang);
      window.postMessage({
        source: 'xguru:bm-fetch-req',
        id,
        handle: bmHandle,
        userId: (bm && bm.userId) || '',
        templates: acct.gqlTemplates || {},
        targetLang,
      }, location.origin);
    });
  }

  async function handleBmFetchDone(msg) {
    const req = pendingBmFetches.get(msg.id);
    if (!req) return;
    clearTimeout(req.timeout);
    pendingBmFetches.delete(msg.id);
    if (ui.bmFetchingHandle && ui.bmFetchingHandle.toLowerCase() === String(req.handle).toLowerCase()) {
      ui.bmFetchingHandle = null;
    }
    const now = Date.now();
    if (handle && acct && B) {
      let tweets = null;
      if (msg.ok && msg.tweetsBody && R) {
        try {
          tweets = R.extractTimelineTweets(JSON.parse(msg.tweetsBody));
        } catch (e) { tweets = []; }
      }
      acct = await S.update(handle, (a) => {
        S.updateRateLimit(a, msg.rateRemaining, msg.rateReset, msg.status, now);
        if (msg.profile) B.mergeBenchmarkProfile(a, req.handle, msg.profile, now);
        if (Array.isArray(tweets)) B.mergeBenchmarkTweets(a, req.handle, tweets, now);
        else if (!msg.ok) {
          const target = B.findBenchmark(a, req.handle);
          if (target) {
            target.lastError = msg.status === 429
              ? V.L('已触发 X 限流保护，稍后将自动恢复同步', 'Rate limited by X, cooling down')
              : (msg.error || V.L('拉取失败，请稍后重试', 'Fetch failed, please retry'));
          }
        }
      });
    }
    renderSoon();
    if (ui.replyGuard && ui.replyGuard.settingsModalOpen) renderRgModalPortal();
    req.resolve(msg);
  }

  async function syncBenchmarkBatch(targets) {
    if (ui.bmSyncing || !targets.length || isRateLimited()) return;
    ui.bmSyncing = true;
    const now0 = Date.now();
    if (handle && acct) {
      acct = await S.update(handle, (a) => {
        B.ensureBenchmarksState(a).lastAutoSyncAt = now0;
      });
    }
    for (let i = 0; i < targets.length; i++) {
      if (isRateLimited()) break;
      const bm = targets[i];
      ui.bmSyncProgress = V.L(`同步中 ${i + 1}/${targets.length}`, `Syncing ${i + 1}/${targets.length}`);
      renderSoon();
      await fetchBenchmarkOne(bm.handle);
      if (i < targets.length - 1 && !isRateLimited()) {
        await new Promise((r) => setTimeout(r, 2500));
      }
    }
    ui.bmSyncing = false;
    ui.bmSyncProgress = '';
    renderSoon();
  }

  function checkBenchmarkAutoSync() {
    if (!handle || !acct || !settings || !B || ui.bmSyncing || ui.showSettings) return;
    if (!safetyAllows('autoBenchmarkSync')) return;
    if (document.visibilityState !== 'visible' || isRateLimited() || loginSwitched()) return;
    const bms = acct.benchmarks && Array.isArray(acct.benchmarks.list) ? acct.benchmarks.list : [];
    if (!bms.length) return;
    const now = Date.now();
    const lastAuto = (acct.benchmarks && acct.benchmarks.lastAutoSyncAt) || 0;
    if (now - lastAuto < 10 * 60000) return;
    const stale = B.pickNextStaleBenchmarks(acct, now, { staleMs: 60 * 60000, maxCount: 2 });
    if (stale.length) syncBenchmarkBatch(stale);
  }

  async function maybeTriggerAutoPeek() {
    if (!handle || !acct || !settings || !C) return;
    if (!safetyAllows('copilotAutoPeek')) return;
    if (!HOME_PATH.test(location.pathname)) return;
    if (ui.collapsed || ui.showSettings || ui.onboardModal || ui.celebrateModal || ui.exposureModal) return;
    if (ui.copilot && ui.copilot.open) return;
    const now = Date.now();
    const tz = currentTz();
    const hit = C.shouldAutoPeek({ acct, radar: acct.radar, settings, now, tz });
    if (!hit) return;
    acct = await S.update(handle, (a) => { C.markPeekShown(a, hit.id, now, tz); });
    openCopilotForSource(Object.assign({}, hit, { sourceType: 'radar', isAutoPeek: true }), settings.copilotTemplate || 'contrarian');
  }

  let copilotReqSeq = 0;
  let tweetCtxSeq = 0;
  const pendingTweetCtxReqs = new Map();
  const tweetMetaCache = new Map();
  const TWEET_META_CACHE_MAX = 400;
  const FEED_METRICS_CACHE_MAX = 1500;
  const feedMetricsCache = new Map();
  const BREAKDOWN_CACHE_MAX = 60;
  const breakdownCache = new Map();

  function recordFeedMetrics(tweets) {
    if (!Array.isArray(tweets) || !tweets.length) return false;
    let changed = false;
    for (const t of tweets) {
      if (!t || !t.id) continue;
      const id = String(t.id);
      const views = Math.max(0, Number(t.views) || 0);
      const createdAt = Number(t.createdAt) || 0;
      if (!views || !createdAt) continue;
      const prev = feedMetricsCache.get(id);
      if (prev) feedMetricsCache.delete(id);
      const merged = {
        id,
        authorHandle: t.authorHandle || (prev && prev.authorHandle) || '',
        authorName: t.authorName || (prev && prev.authorName) || '',
        text: (t.text && (!prev || !prev.text || t.text.length >= prev.text.length)) ? t.text : (prev && prev.text) || '',
        translatedText: t.translatedText || (prev && prev.translatedText) || '',
        translatedLang: t.translatedLang || (prev && prev.translatedLang) || '',
        views: Math.max(prev ? prev.views : 0, views),
        likes: Math.max(prev ? prev.likes : 0, Math.max(0, Number(t.likes) || 0)),
        retweets: Math.max(prev ? prev.retweets : 0, Math.max(0, Number(t.retweets) || 0)),
        replies: Math.max(prev ? prev.replies : 0, Math.max(0, Number(t.replies) || 0)),
        bookmarks: Math.max(prev ? prev.bookmarks : 0, Math.max(0, Number(t.bookmarks) || 0)),
        createdAt: createdAt || (prev && prev.createdAt) || 0,
        quotedStatusId: String(t.quotedStatusId || (prev && prev.quotedStatusId) || ''),
        fromGraphql: true,
      };
      feedMetricsCache.set(id, merged);
      changed = true;
    }
    while (feedMetricsCache.size > FEED_METRICS_CACHE_MAX) {
      const oldestKey = feedMetricsCache.keys().next().value;
      if (oldestKey === undefined) break;
      feedMetricsCache.delete(oldestKey);
    }
    return changed;
  }

  function cacheTweetMetaNode(node) {
    if (!node || !node.id) return;
    const id = String(node.id);
    const prev = tweetMetaCache.get(id);
    if (prev) tweetMetaCache.delete(id);
    tweetMetaCache.set(id, Object.assign({}, prev || {}, node, {
      text: node.text || (prev && prev.text) || '',
      translatedText: node.translatedText || (prev && prev.translatedText) || '',
      translatedLang: node.translatedLang || (prev && prev.translatedLang) || '',
      authorHandle: node.authorHandle || (prev && prev.authorHandle) || '',
      authorName: node.authorName || (prev && prev.authorName) || '',
      inReplyToStatusId: node.inReplyToStatusId || (prev && prev.inReplyToStatusId) || '',
      inReplyToScreenName: node.inReplyToScreenName || (prev && prev.inReplyToScreenName) || '',
      conversationId: node.conversationId || (prev && prev.conversationId) || '',
      quotedStatusId: node.quotedStatusId || (prev && prev.quotedStatusId) || '',
    }));
    while (tweetMetaCache.size > TWEET_META_CACHE_MAX) {
      const oldestKey = tweetMetaCache.keys().next().value;
      if (oldestKey === undefined) break;
      tweetMetaCache.delete(oldestKey);
    }
  }

  let ownPostIndex = { src: null, map: null };
  function ownPostById(id) {
    const posts = acct && Array.isArray(acct.posts) ? acct.posts : null;
    if (!posts || !id) return null;
    if (ownPostIndex.src !== posts) ownPostIndex = { src: posts, map: new Map(posts.filter((p) => p && p.id).map((p) => [String(p.id), p])) };
    const p = ownPostIndex.map.get(String(id));
    return p ? { id: String(p.id), kind: p.kind, text: p.text || '', title: p.title || '', articleId: p.articleId || '', media: p.media || 'none' } : null;
  }

  function indexTweetGraphFromJson(json) {
    if (!C || typeof C.extractTweetGraphFromJson !== 'function' || !json) return null;
    const graph = C.extractTweetGraphFromJson(json);
    if (graph && graph.byId && typeof graph.byId.forEach === 'function') {
      graph.byId.forEach((node) => cacheTweetMetaNode(node));
    }
    return graph;
  }

  async function ingestTweetContextCapture(msg) {
    if (!msg || !msg.body) return;
    let json;
    try {
      json = JSON.parse(msg.body);
    } catch (e) {
      return;
    }
    indexTweetGraphFromJson(json);
    xcosCall('ingestJson', json);
    if (R && typeof R.extractTimelineTweets === 'function') {
      const tweets = R.extractTimelineTweets(json);
      if (recordFeedMetrics(tweets)) scheduleTimelineScan();
      FM.remember(msg.op, tweets, Date.now());
      scheduleTimelineScan();
      // 打开的是自己的推文：公开浏览量用来补榜单里缺的那几条
      PP.hold(heldTweets, tweets, Date.now());
      await fillPagePosts();
    }
    if (msg.tpl && (msg.op === 'TweetDetail' || msg.op === 'TweetResultByRestId' || msg.op === 'NotificationsTimeline') && handle && acct) {
      try {
        acct = await S.update(handle, (a) => {
          a.gqlTemplates = Object.assign({}, a.gqlTemplates, { [msg.op]: msg.tpl });
        });
      } catch (e) { /* 模板缓存失败不影响主流程 */ }
    }
    if (msg.op && /^Notifications/i.test(msg.op)) {
      scheduleReplyGuardAutoCheck(1400);
    }
  }

  function requestTweetContextFromTap(tweetId, parentTweetId) {
    return new Promise((resolve) => {
      if (!tweetId && !parentTweetId) {
        resolve({ ok: false, reason: 'missing_id' });
        return;
      }
      const id = ++tweetCtxSeq;
      const timeout = setTimeout(() => {
        pendingTweetCtxReqs.delete(id);
        resolve({ ok: false, timedOut: true, reason: 'timeout' });
      }, 4500);
      pendingTweetCtxReqs.set(id, { resolve, timeout });
      const targetLang = V.resolveLang(settings && settings.lang);
      window.postMessage({
        source: 'xguru:tweet-ctx-req',
        id,
        tweetId: tweetId ? String(tweetId) : '',
        parentTweetId: parentTweetId ? String(parentTweetId) : '',
        templates: (acct && acct.gqlTemplates) || {},
        targetLang,
      }, location.origin);
    });
  }

  function applyResolvedThreadToSource(src, resolved) {
    if (!src || !resolved) return;
    const f = resolved.focalUpdate;
    if (f) {
      if (f.text && (!src.text || f.text.length > src.text.length)) src.text = f.text;
      if (f.translatedText && !src.translatedText) src.translatedText = f.translatedText;
      if (f.translatedLang && !src.translatedLang) src.translatedLang = f.translatedLang;
      if (f.inReplyToStatusId && !src.inReplyToStatusId) src.inReplyToStatusId = f.inReplyToStatusId;
      if (f.conversationId && !src.conversationId) src.conversationId = f.conversationId;
    }
    if (Array.isArray(resolved.threadContext) && resolved.threadContext.length) {
      src.threadContext = resolved.threadContext;
    } else if (resolved.isRoot) {
      /* X Creator OS：根帖没有原帖上下文，清掉按页面顺序猜出来的那几条 */
      src.threadContext = [];
    }
  }

  async function ensureReplyThreadContext(cp) {
    if (!cp || !cp.source || !C || typeof C.resolveThreadContext !== 'function') return;
    const src = cp.source;
    const syncResolved = C.resolveThreadContext(src.id, {
      graphMap: tweetMetaCache,
      acct,
      domAncestors: src.threadContext,
    });
    applyResolvedThreadToSource(src, syncResolved);
    if ((Array.isArray(src.threadContext) && src.threadContext.length) || (syncResolved && syncResolved.isRoot)) {
      cp.contextAttempted = true;
      return;
    }
    /* X Creator OS 入口只用页面上可见与已捕获的数据，不为补全原帖上下文重放 TweetDetail */
    if (!src.id || isRateLimited() || cp.noContextFetch) {
      cp.contextAttempted = true;
      return;
    }
    cp.contextAttempted = true;
    cp.contextLoading = true;
    renderCopilotUi();
    let res = null;
    try {
      res = await requestTweetContextFromTap(src.id, src.inReplyToStatusId || '');
    } catch (e) {
      res = null;
    }
    if (res && res.ok && res.body) {
      let json = null;
      try {
        json = JSON.parse(res.body);
      } catch (e) { json = null; }
      if (json) {
        const graph = indexTweetGraphFromJson(json);
        if (res.tpl && (res.op === 'TweetDetail' || res.op === 'TweetResultByRestId') && handle && acct) {
          try {
            acct = await S.update(handle, (a) => {
              a.gqlTemplates = Object.assign({}, a.gqlTemplates, { [res.op]: res.tpl });
            });
          } catch (e) { /* 忽略 */ }
        }
        const fetchedResolved = C.resolveThreadContext(src.id, {
          graphMap: tweetMetaCache,
          acct,
          domAncestors: src.threadContext,
          orderedIds: graph && graph.orderedIds,
        });
        applyResolvedThreadToSource(src, fetchedResolved);
      }
    }
    cp.contextLoading = false;
    if (ui.copilot === cp) renderCopilotUi();
  }

  function renderCopilotUi() {
    if (isPanelAllowed() && handle && acct && settings) renderSoon();
    else renderCopilotPortal();
  }

  function resolveInitialVoiceHandle(requestedVoice) {
    const bms = (acct && acct.benchmarks && Array.isArray(acct.benchmarks.list)) ? acct.benchmarks.list : [];
    const cand = requestedVoice != null
      ? String(requestedVoice).replace(/^@+/, '').trim()
      : String((settings && settings.copilotVoiceHandle) || '').replace(/^@+/, '').trim();
    if (!cand) return '';
    const hit = bms.find((b) => b && String(b.handle || '').toLowerCase() === cand.toLowerCase());
    return hit ? hit.handle : '';
  }

  function focusTopicInputAtEnd() {
    const scope = copilotShadow || shadow;
    const inp = scope && scope.querySelector('.cp-topic-inp');
    if (!inp || typeof inp.focus !== 'function') return;
    inp.focus();
    const end = String(inp.value || '').length;
    if (typeof inp.setSelectionRange === 'function') {
      try { inp.setSelectionRange(end, end); } catch (e) { /* 忽略 */ }
    }
    inp.scrollLeft = inp.scrollWidth;
  }

  function openCopilotForSource(srcObj, templateId, opts) {
    if (!srcObj || !C) return;
    const o = opts || {};
    /* 选题工作台带来的稿：怎么发单独记着，写法照帖子的来；原帖本身是一条回复时也一样 */
    const sendAs = C.sendAsOf({ mode: 'post', sendAs: o.sendAs });
    if (sendAs && srcObj.isReply) srcObj = Object.assign({}, srcObj, { isReply: false });
    const mode = !sendAs && (o.mode === 'reply' || srcObj.isReply) ? 'reply' : 'post';
    const freeWrite = Boolean(o.freeWrite);
    const voiceHandle = resolveInitialVoiceHandle(o.voiceHandle);
    const tpl = templateId || (mode === 'reply'
      ? ((settings && settings.copilotReplyTemplate) || 'witty')
      : (voiceHandle ? 'voice_native' : ((settings && settings.copilotTemplate) || 'contrarian')));
    const initTopic = o.topic != null
      ? (typeof C.normalizeTopic === 'function' ? C.normalizeTopic(o.topic) : String(o.topic || '').replace(/\s+/g, ' ').trim())
      : '';
    const initIdea = o.idea != null
      ? (typeof C.normalizeIdea === 'function' ? C.normalizeIdea(o.idea) : String(o.idea || '').replace(/\r\n?/g, '\n').trim())
      : '';
    /* X Creator OS：这条推文有没发布的草稿、又没有指定新的思路或写法时，直接接回那份 */
    if (draftSavePending) saveDraftNow(draftSavePending); // 刚改完就换了一条：先写完，接回的才是最新内容
    if (!o.restoring && !o.startFresh && !freeWrite && !o.fromBreakdown && !initIdea && !initTopic && draftsOn()) {
      const saved = DR.findForSource([...savedDrafts.values()], srcObj.id, mode);
      if (saved) {
        restoreSavedDraft(saved, Object.assign({}, o, { source: srcObj }));
        return;
      }
    }
    ui.copilot = {
      open: true,
      mode,
      sendAs,
      freeWrite,
      fromBreakdown: Boolean(o.fromBreakdown),
      replyTargetEl: o.replyTargetEl || null,
      inlineComposerEl: o.inlineComposerEl || null,
      noContextFetch: Boolean(o.noContextFetch),
      reqId: 0,
      source: srcObj,
      voiceHandle,
      generatedVoiceHandle: '',
      draftCache: {},
      voiceSyncing: false,
      quickVoiceOpen: false,
      quickVoiceDraft: '',
      quickVoiceError: '',
      contextLoading: false,
      contextPromise: null,
      contextAttempted: false,
      templateId: tpl,
      generatedTemplateId: '',
      idea: initIdea,
      generatedIdea: '',
      topic: initTopic,
      generatedTopic: '',
      expertise: null,
      generatedExpertise: null,
      langPick: null,
      generatedLangPick: null,
      loading: false,
      text: '',
      drafts: [],
      angles: [],
      draftIdx: 0,
      reason: '',
      error: '',
      needWarmup: false,
      fillNote: '',
      fillNoteKind: '',
      publishing: false,
      userEdited: false,
      personaOpen: false,
      personaDraft: null,
      muteMenuOpen: false,
      coarse: XC ? XC.initialState() : null,
    };
    renderSoon();
    if (!isPanelAllowed() || !handle || !acct || !settings) {
      renderCopilotPortal();
    }
    if (mode === 'reply' && srcObj.id && !o.restoring) {
      ui.copilot.contextPromise = ensureReplyThreadContext(ui.copilot);
    }
    if (freeWrite && voiceHandle && B && !o.restoring) {
      const bm = B.findBenchmark(acct, voiceHandle);
      if (bm && (!Array.isArray(bm.posts) || !bm.posts.length || !B.isCacheFresh(bm, Date.now())) && !isRateLimited()) {
        fetchBenchmarkOne(bm.handle);
      }
    }
    if (o.restoring) return;
    if ((freeWrite || o.fromBreakdown) && typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => focusTopicInputAtEnd());
    }
    if (!settings || settings.aiProvider !== 'openai-compatible' && settings.aiProvider !== 'xguru-pro') {
      refreshGrokQuota(false);
    }
  }

  function openBreakdownForSource(srcObj, insight) {
    if (!srcObj || !C) return;
    const tid = srcObj.id ? String(srcObj.id) : '';
    const cached = tid ? breakdownCache.get(tid) : null;
    /* X Creator OS 引擎：先显示引擎与发送范围，用户点「开始拆解」后才生成（上游引擎照旧立即生成） */
    const xcosEngine = XD ? XD.currentEngine(settings, SAFE) : null;
    const waitForStart = !cached && Boolean(xcosEngine && xcosEngine.id === 'xcos');
    ui.copilot = {
      open: true,
      mode: 'breakdown',
      freeWrite: false,
      fromBreakdown: false,
      replyTargetEl: null,
      inlineComposerEl: null,
      reqId: 0,
      source: Object.assign({}, srcObj, { sourceType: srcObj.sourceType || 'timeline' }),
      insight: insight || null,
      breakdown: cached ? Object.assign({}, cached) : null,
      voiceHandle: '',
      generatedVoiceHandle: '',
      draftCache: {},
      voiceSyncing: false,
      quickVoiceOpen: false,
      quickVoiceDraft: '',
      quickVoiceError: '',
      contextLoading: false,
      contextPromise: null,
      contextAttempted: false,
      templateId: (settings && settings.copilotTemplate) || 'contrarian',
      generatedTemplateId: '',
      idea: '',
      generatedIdea: '',
      topic: '',
      generatedTopic: '',
      expertise: null,
      generatedExpertise: null,
      langPick: null,
      generatedLangPick: null,
      loading: !cached && !waitForStart,
      awaitStart: waitForStart,
      text: '',
      drafts: [],
      angles: [],
      draftIdx: 0,
      reason: '',
      error: '',
      needWarmup: false,
      fillNote: '',
      fillNoteKind: '',
      publishing: false,
      userEdited: false,
      personaOpen: false,
      personaDraft: null,
      muteMenuOpen: false,
      coarse: XC ? XC.initialState() : null,
    };
    renderSoon();
    if (!isPanelAllowed() || !handle || !acct || !settings) {
      renderCopilotPortal();
    }
    if (!cached && !waitForStart) generateCopilotBreakdown(false);
    if (!settings || (settings.aiProvider !== 'openai-compatible' && settings.aiProvider !== 'xguru-pro')) {
      refreshGrokQuota(false);
    }
  }

  async function generateCopilotBreakdown(forceRegen) {
    if (!ui.copilot || !ui.copilot.open || ui.copilot.mode !== 'breakdown' || !C) return;
    const cp = ui.copilot;
    const tid = cp.source && cp.source.id ? String(cp.source.id) : '';
    if (!forceRegen && tid && breakdownCache.has(tid)) {
      cp.breakdown = Object.assign({}, breakdownCache.get(tid));
      cp.loading = false;
      cp.error = '';
      renderCopilotUi();
      return;
    }
    const lang = V.resolveLang(settings && settings.lang);
    const reqId = ++copilotReqSeq;
    cp.reqId = reqId;
    cp.awaitStart = false;
    cp.loading = true;
    cp.error = '';
    cp.needWarmup = false;
    cp.fillNote = '';
    cp.fillNoteKind = '';
    cp.breakdown = null;
    renderCopilotUi();

    const prompt = C.buildBreakdownPrompt({
      sourceTweet: cp.source,
      insight: cp.insight,
      lang,
    });
    const res = await callCopilotAi(prompt, {
      xcosKind: 'breakdown',
      timeoutMs: 45000,
      onProgress: (partialText) => {
        if (!ui.copilot || ui.copilot.reqId !== reqId || ui.copilot.mode !== 'breakdown' || !C) return;
        const parsed = C.parseBreakdownResponse(partialText);
        if (parsed && (parsed.hook || parsed.why || parsed.formula || parsed.reuse || parsed.raw)) {
          ui.copilot.breakdown = parsed;
        }
      },
    });
    if (!ui.copilot || ui.copilot.reqId !== reqId || ui.copilot.mode !== 'breakdown' || !C) return;
    ui.copilot.loading = false;
    if (!res || !res.ok) {
      ui.copilot.error = (res && res.error) || V.L('拆解失败，请稍后重试', 'Breakdown failed, please retry');
      ui.copilot.needWarmup = Boolean(res && res.needWarmup);
    } else {
      const parsed = C.parseBreakdownResponse(res.text);
      if (!parsed || (!parsed.hook && !parsed.why && !parsed.formula && !parsed.reuse && !parsed.raw)) {
        ui.copilot.error = V.L('未能解析出拆解内容，请点重试', 'Could not parse breakdown, please retry');
      } else {
        ui.copilot.breakdown = parsed;
        if (tid) {
          if (breakdownCache.has(tid)) breakdownCache.delete(tid);
          breakdownCache.set(tid, Object.assign({}, parsed));
          while (breakdownCache.size > BREAKDOWN_CACHE_MAX) {
            const oldestKey = breakdownCache.keys().next().value;
            if (oldestKey === undefined) break;
            breakdownCache.delete(oldestKey);
          }
        }
      }
    }
    renderCopilotUi();
  }

  function formatBreakdownCopyText(bd) {
    if (!bd) return '';
    const parts = [];
    if (bd.hook) parts.push(`${V.L('🎣 开头钩子', '🎣 Opening Hook')}\n${bd.hook}`);
    if (bd.why) parts.push(`${V.L('🔥 爆点归因', '🔥 Why It Works')}\n${bd.why}`);
    if (bd.formula) parts.push(`${V.L('📐 结构公式', '📐 Formula')}\n${bd.formula}`);
    if (bd.reuse) parts.push(`${V.L('✨ 可复用切入', '✨ Reusable Angle')}\n${bd.reuse}`);
    if (!parts.length && bd.raw) parts.push(bd.raw);
    return parts.join('\n\n');
  }

  let rgFetchSeq = 0;
  let rgSendSeq = 0;
  let rgScanSeq = 0;
  let rgAutoTimer = null;
  let rgLastAutoCheckAt = 0;
  const pendingRgFetchReqs = new Map();
  const pendingRgSendReqs = new Map();

  function requestReplyGuardFetch() {
    return new Promise((resolve) => {
      const id = ++rgFetchSeq;
      const timeout = setTimeout(() => {
        pendingRgFetchReqs.delete(id);
        resolve({ ok: false, timedOut: true, reason: 'timeout' });
      }, 9000);
      pendingRgFetchReqs.set(id, { resolve, timeout });
      const targetLang = V.resolveLang(settings && settings.lang);
      window.postMessage({
        source: 'xguru:reply-guard-fetch-req',
        id,
        templates: (acct && acct.gqlTemplates) || {},
        targetLang,
      }, location.origin);
    });
  }

  function requestReplyGuardSend(replyToId, text) {
    return new Promise((resolve) => {
      const id = ++rgSendSeq;
      const timeout = setTimeout(() => {
        pendingRgSendReqs.delete(id);
        resolve({ ok: false, timedOut: true, error: V.L('发送超时，请重试', 'Send timed out') });
      }, 15000);
      pendingRgSendReqs.set(id, { resolve, timeout });
      const targetLang = V.resolveLang(settings && settings.lang);
      window.postMessage({
        source: 'xguru:reply-guard-send-req',
        id,
        replyToId: String(replyToId || ''),
        text: String(text || ''),
        targetLang,
      }, location.origin);
    });
  }

  const sharedAiBrain = AB && typeof AB.createBrain === 'function'
    ? AB.createBrain({
      getSettings: () => settings || S.DEFAULT_SETTINGS,
      loadProToken: () => (S.loadProToken ? S.loadProToken() : Promise.resolve('')),
      loadAiKey: () => (S.loadAiKey ? S.loadAiKey() : Promise.resolve('')),
      sendRuntimeMessage: (msg) => new Promise((resolve) => {
        if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) {
          resolve({ ok: false, error: 'runtime_unavailable' });
          return;
        }
        chrome.runtime.sendMessage(msg, resolve);
      }),
      callGrok: (prompt, o) => new Promise((resolve) => {
        if (!safetyAllows('xGrok')) {
          resolve({ ok: false, code: 'blocked_by_policy', error: safetyBlockedNote('使用 X Grok 引擎', 'X Grok engine') });
          return;
        }
        const id = ++grokSeq;
        const timeoutMs = Number(o && o.timeoutMs) || 45000;
        const timeout = setTimeout(() => {
          const pReq = pendingGrokReqs.get(id);
          if (!pReq) return;
          pendingGrokReqs.delete(id);
          resolve({ ok: false, timedOut: true, error: V.L('Grok 响应超时，请稍后重试', 'Grok timed out, please retry') });
        }, timeoutMs);
        pendingGrokReqs.set(id, {
          timeout,
          onProgress: o && typeof o.onProgress === 'function' ? o.onProgress : null,
          resolve,
        });
        window.postMessage({ source: 'xguru:grok-req', id, prompt, temporaryChat: true }, location.origin);
      }),
      L: (...args) => V.L(...args),
    })
    : null;

  function callAiProvider(prompt, opts) {
    if (sharedAiBrain) return sharedAiBrain.generate(prompt, opts);
    return Promise.resolve({ ok: false, error: V.L('AI 大脑模块未就绪', 'AI Brain unavailable') });
  }

  /* X Creator OS：上游选中的 X Grok / Pro 云端被安全策略关闭时，写稿、爆款拆解与评论区巡检改走 X Creator OS 的 AI 网关
     （creator-os.js 加系统规则与账号战略后交给后台）；面板里已写明引擎与发送范围 */
  if (sharedAiBrain && XD) {
    sharedAiBrain.registerProvider('xcos', {
      generate: (prompt, _s, o) => {
        const pending = xcosCall('aiGenerate', prompt, o);
        if (!pending) return Promise.resolve({ ok: false, error: V.L('X Creator OS 尚未就绪，请刷新页面后重试', 'X Creator OS is not ready; reload the page') });
        return Promise.resolve(pending).catch((e) => ({ ok: false, error: (e && e.message) || V.L('写稿失败，请稍后重试', 'Draft failed, please retry') }));
      },
    });
  }

  /** 写稿、爆款拆解、评论区巡检、风格卡提取与爆款公式解读专用；opts.xcosKind：'draft'（默认）| 'breakdown' | 'replyGuard' | 'styleCard' | 'topFormula' */
  function callCopilotAi(prompt, opts) {
    const eng = XD ? XD.currentEngine(settings, SAFE) : null;
    if (eng && eng.id === 'xcos') return callAiProvider(prompt, Object.assign({}, opts, { providerId: 'xcos' }));
    return callAiProvider(prompt, opts);
  }

  /* ---------- X Creator OS · 写作输出语言跟随原推（xcos-draft.js outputLanguage）；X Creator OS 关闭或配置未读到时上游照旧按界面语言 ---------- */

  function xcosWritingOn() {
    return Boolean(XD && typeof XD.outputLanguage === 'function' && SAFE && typeof SAFE.isLoaded === 'function' && SAFE.isLoaded() && SAFE.getConfig().enabled);
  }

  /** 「填入」之后放好光标、在编辑框旁提醒加一句自己的话（xcos-fill.js）；X Creator OS 关闭时与上游相同 */
  function xcosFillOpts(add) {
    if (!FT || !xcosWritingOn()) return {};
    return { onFilled: (ctx) => FT.onFilled(ctx, Object.assign({ en: V.resolveLang(settings && settings.lang) === 'en', dark: isDark() }, add)) };
  }

  /** 当前这条附带的「可以补上的一句」add 与它接在哪句后面 after：写稿时一起生成的，这里不请求 AI。add 核对不过（usableAdd）时为空，光标仍可以停在那里 */
  function copilotAddLine(cp, text) {
    if (!FT || !xcosWritingOn() || !cp || !cp.rec || !Array.isArray(cp.rec.adds)) return { add: '', after: '' };
    const i = Number(cp.draftIdx) || 0;
    const src = cp.source || {};
    const thread = Array.isArray(src.threadContext) ? src.threadContext.map((t) => t && t.text) : [];
    const add = FT.usableAdd(cp.rec.adds[i], {
      text,
      original: Array.isArray(cp.firstDrafts) ? cp.firstDrafts[i] : '',
      refs: [src.text, src.originalText, src.translatedText, cp.generatedIdea, cp.generatedTopic, ...thread],
    });
    /* 已经自己写进去了就不用再指位置 */
    return { add, after: !FT.hasLine(text, cp.rec.adds[i]) && Array.isArray(cp.rec.afters) ? cp.rec.afters[i] || '' : '' };
  }

  /** source 为原推（原创的参考推文；回复为要回复的推文或评论）；没有原推时按账号战略的主要语言，再没有则按界面语言 */
  function writingLanguageFor(source, isReply) {
    if (!xcosWritingOn()) return null;
    const src = source && (String(source.text || '').trim() || String(source.originalText || '').trim()) ? source : null;
    return XD.outputLanguage({ source: src, reply: Boolean(isReply), primaryLanguage: xcosCall('writingLanguage') || '', uiLang: V.resolveLang(settings && settings.lang) });
  }

  /** 写稿面板的原推：回复为要回复的推文；原创为参考推文（自由写作没有，与 buildDraftPrompt 的 isFreeWrite 一致） */
  function copilotLangSource(cp) {
    if (!cp) return null;
    if (isCopilotReply(cp)) return cp.source || null;
    return cp.freeWrite ? null : (cp.source || null);
  }

  function copilotWritingLanguage(cp) {
    return writingLanguageFor(copilotLangSource(cp), isCopilotReply(cp));
  }

  /** 写稿面板「语言」一行选定的语言（只对这次面板有效，不保存）；粗鄙流有自己的语言选项，不用它。null 为默认（跟随原推） */
  function copilotLangPick(cp) {
    if (!cp || !XD || typeof XD.normalizeLangPick !== 'function') return null;
    if (XC && cp.templateId === XC.STYLE_ID) return null;
    return xcosWritingOn() ? XD.normalizeLangPick(cp.langPick) : null;
  }

  /** 常规写稿的输出语言：默认按 copilotWritingLanguage，面板上选了语言时以选定为准 */
  function copilotDraftLanguage(cp) {
    const auto = copilotWritingLanguage(cp);
    const pick = copilotLangPick(cp);
    return auto && pick && typeof XD.applyLangPick === 'function' ? XD.applyLangPick(auto, pick) : auto;
  }

  /** 面板「语言」一行（xcos-draft.js outputLanguageChoices）；粗鄙流只用其中默认项的文字，显示在自己的「跟随原推」上 */
  function copilotOutLangView(cp) {
    if (!cp || !XD || typeof XD.outputLanguageChoices !== 'function') return null;
    const auto = copilotWritingLanguage(cp);
    return auto ? XD.outputLanguageChoices(auto, copilotLangPick(cp), V.resolveLang(settings && settings.lang)) : null;
  }

  /* ---------- X Creator OS · 写稿面板「专业视角」开关：开时带入账号的身份背景与赛道，关时不发送；默认跟随推文旁的初筛 ---------- */

  /**
   * 面板上的开关（xcos-draft.js expertiseView）；只在经 X Creator OS 引擎写稿、已配置战略时显示（上游引擎的提示词不带账号战略），
   * 粗鄙流本来就不带入账号的个人特征，也不显示。返回 null 表示没有开关，生成时照旧。
   */
  function copilotExpertise(cp) {
    if (!cp || !XD || typeof XD.expertiseView !== 'function') return null;
    if (XC && cp.templateId === XC.STYLE_ID) return null;
    const eng = XD.currentEngine(settings, SAFE);
    if (!eng || eng.id !== 'xcos') return null;
    /* 从爆款拆解进入写稿：选题由创作者自己填，爆款推文只作结构参考，默认与自由写作一样打开 */
    const ownTopic = !isCopilotReply(cp) && Boolean(cp.fromBreakdown) && !cp.freeWrite;
    const def = ownTopic ? xcosCall('expertiseDefault', null, { topic: true }) : xcosCall('expertiseDefault', copilotLangSource(cp));
    return def ? XD.expertiseView(def, cp.expertise, V.resolveLang(settings && settings.lang)) : null;
  }

  /**
   * 评论区巡检：这条评论是否带入「专业视角」——原帖与评论任一命中账号赛道（与推文旁的初筛相同的本地关键词匹配）就带入。
   * 只在经 X Creator OS 引擎时判断（上游引擎的提示词不带账号战略）；返回 null 表示不判断，照旧。
   */
  function rgExpertiseFor(c) {
    if (!c || !XD) return null;
    const eng = XD.currentEngine(settings, SAFE);
    if (!eng || eng.id !== 'xcos') return null;
    const text = [c.parentText, c.text || c.translatedText].map((x) => String(x || '').trim()).filter(Boolean).join('\n');
    const def = xcosCall('expertiseDefault', { id: '', text });
    return def ? Boolean(def.on) : null;
  }

  /* ---------- X Creator OS · 写稿方向推荐：每个方向一句「适合什么情况」，推荐一条并附理由；只是建议，不预测流量 ---------- */

  /** parseDraftResponse / draftsFromResult 的推荐 → 面板状态 { pick, reason, fits, adds?, afters? }；没有任何推荐信息时为 null */
  function copilotRecFrom(parsed, n) {
    if (!parsed) return null;
    const count = Number(n) || 0;
    const pick = Number.isInteger(parsed.pick) && parsed.pick >= 0 && parsed.pick < count ? parsed.pick : -1;
    const fits = Array.isArray(parsed.fits) ? parsed.fits.slice(0, count).map((f) => String(f || '').trim()) : [];
    const reason = pick >= 0 ? String(parsed.pickReason || '').trim() : '';
    const adds = Array.isArray(parsed.adds) ? parsed.adds.slice(0, count).map((a) => String(a || '').trim()) : [];
    if (pick < 0 && !fits.some(Boolean) && !adds.some(Boolean)) return null;
    const afters = Array.isArray(parsed.afters) ? parsed.afters.slice(0, count).map((a) => String(a || '').trim()) : [];
    return Object.assign({ pick, reason, fits }, adds.some(Boolean) ? { adds } : null, afters.some(Boolean) ? { afters } : null);
  }

  /** 生成完成后切到推荐的那条；用户在生成过程中点选或修改过就不切 */
  function applyCopilotPick(cp) {
    if (!cp || !cp.rec || cp.rec.pick < 0 || cp.userEdited || cp.userPicked) return;
    const list = Array.isArray(cp.drafts) ? cp.drafts : [];
    if (!list[cp.rec.pick]) return;
    cp.draftIdx = cp.rec.pick;
    cp.text = list[cp.rec.pick];
    cp.revealPick = true;
  }

  /** 自动切到推荐的那条后，把它滚进可见范围（只滚卡片列表，不滚页面） */
  function revealCopilotPick(cw) {
    const cp = ui.copilot;
    if (!cp || !cp.revealPick) return;
    cp.revealPick = false;
    const car = cw && cw.querySelector('.cp-bubble .cp-carousel');
    const card = car && car.querySelectorAll('.cp-draft-card')[Number(cp.draftIdx) || 0];
    if (!card || typeof card.getBoundingClientRect !== 'function') return;
    const cr = car.getBoundingClientRect();
    const kr = card.getBoundingClientRect();
    if (car.classList.contains('stack')) {
      if (kr.top < cr.top || kr.bottom > cr.bottom) car.scrollTop += kr.top - cr.top - 2;
    } else {
      car.scrollLeft += kr.left - cr.left - 2;
    }
  }

  function cacheCurrentCopilotDraft(target) {
    const cp = target || ui.copilot;
    if (!cp || !C || !cp.generatedTemplateId) return '';
    const list = Array.isArray(cp.drafts) ? cp.drafts : [];
    if (!list.length) return '';
    const isReplyMode = cp.mode === 'reply' || Boolean(cp.source && cp.source.isReply);
    const key = C.buildDraftCacheKey(Object.assign({
      mode: isReplyMode ? 'reply' : 'post',
      voiceHandle: cp.generatedVoiceHandle || '',
      templateId: cp.generatedTemplateId,
      idea: cp.generatedIdea || '',
      topic: cp.generatedTopic || '',
      expertise: cp.generatedExpertise === false ? false : undefined,
      lang: cp.generatedLangPick || undefined,
    }, cp.generatedOpp));
    if (!cp.draftCache || typeof cp.draftCache !== 'object') cp.draftCache = {};
    cp.draftCache[key] = {
      drafts: list.slice(),
      angles: Array.isArray(cp.angles) ? cp.angles.slice() : [],
      reason: cp.reason || '',
      rec: cp.rec ? { pick: cp.rec.pick, reason: cp.rec.reason, fits: cp.rec.fits.slice() } : null,
      draftIdx: Number(cp.draftIdx) || 0,
      text: String(list[Number(cp.draftIdx) || 0] || cp.text || ''),
      generatedTemplateId: cp.generatedTemplateId,
      generatedVoiceHandle: cp.generatedVoiceHandle || '',
      generatedIdea: cp.generatedIdea || '',
      generatedTopic: cp.generatedTopic || '',
      generatedExpertise: typeof cp.generatedExpertise === 'boolean' ? cp.generatedExpertise : null,
      generatedLangPick: cp.generatedLangPick || null,
      coarseResult: XC && cp.generatedTemplateId === XC.STYLE_ID && cp.coarse ? cp.coarse.result : null,
      coarseGenKey: XC && cp.generatedTemplateId === XC.STYLE_ID && cp.coarse ? cp.coarse.genKey : '',
    };
    if (cp.rec && cp.rec.adds) cp.draftCache[key].rec.adds = cp.rec.adds.slice();
    if (cp.rec && cp.rec.afters) cp.draftCache[key].rec.afters = cp.rec.afters.slice();
    if (cp.generatedOpp) cp.draftCache[key].generatedOpp = cp.generatedOpp;
    return key;
  }

  function tryRestoreCachedDraft() {
    const cp = ui.copilot;
    if (!cp || !C || !cp.draftCache) return false;
    const isReplyMode = cp.mode === 'reply' || Boolean(cp.source && cp.source.isReply);
    const exp = copilotExpertise(cp);
    const key = C.buildDraftCacheKey(Object.assign({
      mode: isReplyMode ? 'reply' : 'post',
      voiceHandle: cp.voiceHandle || '',
      templateId: cp.templateId,
      idea: cp.idea || '',
      topic: cp.topic || '',
      expertise: exp && !exp.on ? false : undefined,
      lang: copilotLangPick(cp) || undefined,
    }, oppKeyParts(cp)));
    const hit = cp.draftCache[key];
    if (!hit || !Array.isArray(hit.drafts) || !hit.drafts.length) return false;
    applyCachedDraft(cp, hit);
    return true;
  }

  function applyCachedDraft(cp, hit) {
    cp.drafts = hit.drafts.slice();
    cp.angles = Array.isArray(hit.angles) ? hit.angles.slice() : [];
    cp.draftIdx = Math.max(0, Math.min(hit.drafts.length - 1, Number(hit.draftIdx) || 0));
    cp.text = hit.drafts[cp.draftIdx] || hit.text || hit.drafts[0];
    cp.reason = hit.reason || '';
    cp.rec = hit.rec ? { pick: hit.rec.pick, reason: hit.rec.reason, fits: hit.rec.fits.slice() } : null;
    if (cp.rec && Array.isArray(hit.rec.adds)) cp.rec.adds = hit.rec.adds.slice();
    if (cp.rec && Array.isArray(hit.rec.afters)) cp.rec.afters = hit.rec.afters.slice();
    cp.generatedTemplateId = hit.generatedTemplateId;
    cp.generatedVoiceHandle = hit.generatedVoiceHandle || '';
    cp.generatedIdea = hit.generatedIdea || '';
    cp.generatedTopic = hit.generatedTopic || '';
    cp.generatedExpertise = typeof hit.generatedExpertise === 'boolean' ? hit.generatedExpertise : null;
    cp.generatedLangPick = hit.generatedLangPick || null;
    cp.generatedOpp = hit.generatedOpp || null;
    if (cp.research) cp.research.adopted = null; // 换了一版稿，要重新点「采用」
    guardResearchDrafts(cp, true);
    cp.firstDrafts = cp.drafts.slice();
    cp.error = '';
    cp.needWarmup = false;
    cp.userEdited = false;
    if (XC && cp.coarse && hit.generatedTemplateId === XC.STYLE_ID) {
      cp.coarse.result = hit.coarseResult || null;
      cp.coarse.genKey = hit.coarseGenKey || '';
    }
  }

  /* ---------- X Creator OS · 草稿自动保存（xcos-drafts.js）：生成好与修改后存到本机，刷新、换页或关掉面板后可以接回 ---------- */

  const draftStore = DR ? DR.createStore(chrome.storage.local) : null;
  /** 当前账号保存着的草稿：id → 条目 */
  const savedDrafts = new Map();
  let draftSaveTimer = 0;
  let draftSavePending = null;

  function draftsOn() {
    return Boolean(draftStore && xcosWritingOn());
  }

  function syncSavedDraftsView() {
    ui.savedDrafts = DR.sortEntries([...savedDrafts.values()]).map(DR.describe);
  }

  /** 改动后稍等再写；换到另一份稿时先写完上一份 */
  function scheduleDraftSave(target) {
    const cp = target || ui.copilot;
    if (!cp || !draftsOn()) return;
    if (draftSavePending && draftSavePending !== cp) saveDraftNow(draftSavePending);
    draftSavePending = cp;
    clearTimeout(draftSaveTimer);
    draftSaveTimer = setTimeout(() => saveDraftNow(cp), 600);
  }

  /** 写入一份草稿。leaving：正在离开页面，面板还开着时记下来，刷新后自动接回 */
  function saveDraftNow(target, leaving) {
    const cp = target || ui.copilot;
    if (draftSavePending === cp) {
      clearTimeout(draftSaveTimer);
      draftSavePending = null;
    }
    const owner = cp && (cp.savedHandle || handle);
    if (!owner || cp.draftClosed || !draftsOn()) return;
    /* 选题工作台交来的稿：没点「采用」之前不写入草稿（草稿可能同步到自己的服务器）；采用后也只写那一稿 */
    const body = cp.research ? oppCall('adoptedView', cp) || null : cp;
    if (!body) return;
    const now = Date.now();
    let entry = null;
    if (DR.isSavable(body)) entry = DR.buildEntry(body, cacheCurrentCopilotDraft(body), { id: cp.savedId || DR.newId(now), handle: owner, now });
    else if (leaving && cp.savedEntry) entry = Object.assign({}, cp.savedEntry); // 正在重新生成：保留上一次写好的
    if (!entry) return;
    const reopen = Boolean(leaving && cp.open && !cp.filledAt);
    const sig = DR.signature(entry);
    const same = sig === cp.savedSig;
    if (same && !reopen && !(cp.savedEntry && cp.savedEntry.leftAt)) return;
    if (same && cp.savedEntry) entry.updatedAt = cp.savedEntry.updatedAt;
    entry.leftAt = reopen ? now : 0;
    entry.page = reopen ? location.pathname : '';
    const prevState = cp.saveState;
    Object.assign(cp, { savedId: entry.id, savedHandle: owner, savedCreatedAt: entry.createdAt, savedSig: sig, savedEntry: entry });
    if (DR.handleKey(handle) === entry.handle) {
      savedDrafts.set(entry.id, entry);
      const extra = DR.overflow([...savedDrafts.values()]);
      extra.forEach((e) => savedDrafts.delete(e.id));
      syncSavedDraftsView();
      if (extra.length) draftStoreRun(() => draftStore.remove(entry.handle, extra.map((e) => e.id)));
    }
    draftStoreRun(() => draftStore.save(entry)).then((ok) => {
      cp.saveState = ok ? 'ok' : 'err';
      if (!ok) cp.savedSig = ''; // 下次改动或离开时再试
      if (cp.saveState !== prevState && ui.copilot === cp && cp.open) renderCopilotUi();
    });
  }

  /** 扩展更新后旧页面与扩展断开，或存储已满时写不进去：返回 false，面板上提示 */
  function draftStoreRun(fn) {
    return Promise.resolve().then(fn).then(() => true, (e) => {
      logEvent('warn', 'draft.store_error', { message: String((e && e.message) || e).slice(0, 120) });
      return false;
    });
  }

  async function loadSavedDrafts(h) {
    savedDrafts.clear();
    ui.savedDrafts = [];
    // 换了账号：上一个账号接回的草稿不留在这个账号的页面上
    if (ui.copilot && ui.copilot.open && ui.copilot.savedHandle && DR && DR.handleKey(ui.copilot.savedHandle) !== DR.handleKey(h)) ui.copilot.open = false;
    if (!draftStore) return;
    try {
      if (SAFE && typeof SAFE.load === 'function') await SAFE.load();
      const list = await draftStore.list(h, Date.now());
      if (handle !== h) return;
      list.forEach((e) => savedDrafts.set(e.id, e));
    } catch (e) {
      logEvent('warn', 'draft.load_error', { message: String((e && e.message) || e).slice(0, 120) });
      return;
    }
    syncSavedDraftsView();
    if (!draftsOn() || (ui.copilot && ui.copilot.open)) return;
    const back = DR.findReopen([...savedDrafts.values()], location.pathname, Date.now());
    if (back) restoreSavedDraft(back);
  }

  /** 把保存的草稿接回面板：不调用模型、不发请求。o.source：同一条推文刚从页面上读到的素材 */
  function restoreSavedDraft(entry, o) {
    const opt = o || {};
    openCopilotForSource(opt.source || entry.source, entry.templateId, {
      mode: entry.mode,
      sendAs: entry.sendAs || '',
      freeWrite: entry.freeWrite,
      fromBreakdown: entry.fromBreakdown,
      voiceHandle: entry.voiceHandle,
      replyTargetEl: opt.replyTargetEl || null,
      inlineComposerEl: opt.inlineComposerEl || null,
      noContextFetch: true,
      restoring: true,
    });
    const cp = ui.copilot;
    Object.assign(cp, {
      templateId: entry.templateId,
      idea: entry.idea,
      topic: entry.topic,
      expertise: entry.expertise,
      langPick: entry.langPick,
      draftCache: Object.assign({}, entry.versions),
      savedId: entry.id,
      savedHandle: entry.handle,
      savedCreatedAt: entry.createdAt,
      savedEntry: entry,
      savedSig: DR.signature(entry),
      saveState: 'ok',
      filledAt: entry.filledAt,
      restoredAt: entry.updatedAt,
    });
    applyCachedDraft(cp, entry.versions[entry.current]);
    if (XC && cp.coarse) {
      cp.coarse.opts = XC.normalizeOptions(entry.coarseOpts);
      if (cp.generatedTemplateId === XC.STYLE_ID) cp.coarse.resultFor = coarseInputKey(cp);
    }
    if (entry.leftAt) saveDraftNow(cp); // 清掉「离开时开着」的标记
    renderCopilotUi();
  }

  /** 其他标签页存了或删了草稿：更新列表 */
  function onDraftStorageChange(changes, keys) {
    const h = DR.handleKey(handle);
    for (const k of keys) {
      const id = k.slice(k.lastIndexOf(':') + 1);
      if (!h || DR.entryKey(h, id) !== k) continue;
      const e = DR.normalizeEntry(changes[k].newValue, Date.now());
      if (e) savedDrafts.set(id, e);
      else savedDrafts.delete(id);
    }
    syncSavedDraftsView();
    if (ui.copilot && ui.copilot.open && !ui.copilot.generatedTemplateId) renderCopilotUi();
  }

  /** 新生成的稿：不再是「已恢复」或「已填入」的那份，立即存 */
  function onDraftGenerated(cp) {
    cp.restoredAt = 0;
    cp.filledAt = 0;
    cp.draftClosed = false;
    saveDraftNow(cp);
  }

  function forgetSavedDraft(id) {
    const cp = ui.copilot;
    if (cp && cp.savedId === id) {
      // 面板里正是这一份：之后的定时保存与离开页面时的保存都不能把它写回去；再修改或重新生成时另存一份
      if (draftSavePending === cp) {
        clearTimeout(draftSaveTimer);
        draftSavePending = null;
      }
      Object.assign(cp, { draftClosed: true, savedId: '', savedHandle: '', savedCreatedAt: 0, savedSig: '', savedEntry: null, saveState: '' });
    }
    const e = savedDrafts.get(id);
    if (!e) return;
    savedDrafts.delete(id);
    syncSavedDraftsView();
    draftStoreRun(() => draftStore.remove(e.handle, id));
  }

  window.addEventListener('pagehide', () => {
    if (draftSavePending && draftSavePending !== ui.copilot) saveDraftNow(draftSavePending);
    saveDraftNow(ui.copilot, true);
  });

  /* ---------- X Creator OS · 粗鄙流（docs/COARSE_SATIRE_SPEC.md）：只经 X Creator OS 的 AI 设置，用户点击后才生成 ---------- */

  function isCopilotReply(cp) {
    return Boolean(cp && (cp.mode === 'reply' || (cp.source && cp.source.isReply)));
  }

  /** 这一稿会不会作为回复发出：普通入口看模式，选题工作台带来的看「怎么发」 */
  function sendsReply(cp) {
    const as = C.sendAsOf(cp);
    return as ? as === 'reply' : isCopilotReply(cp);
  }

  function ensureCoarseState(cp) {
    if (!XC || !cp) return null;
    if (!cp.coarse) cp.coarse = XC.initialState();
    return cp.coarse;
  }

  /** 粗鄙流结果对应的输入（创作类型、选题、思路）；写作分身与粗鄙流无关，不计入 */
  function coarseInputKey(cp) {
    return C.buildDraftCacheKey({ mode: sendsReply(cp) ? 'reply' : 'post', voiceHandle: '', templateId: XC.STYLE_ID, idea: cp.idea || '', topic: cp.topic || '' });
  }

  function applyCoarseResult(cp, result) {
    const co = ensureCoarseState(cp);
    co.result = result || null;
    const d = XC.draftsFromResult(result);
    cp.drafts = d.drafts;
    cp.angles = d.labels;
    cp.draftIdx = 0;
    cp.text = d.drafts[0] || '';
    cp.reason = '';
    cp.error = '';
    /* 多版本：模型推荐的那版标「推荐」，并切过去（粗鄙流一次给全，生成中没有可点选的卡片） */
    cp.rec = copilotRecFrom(d, d.drafts.length);
    applyCopilotPick(cp);
    if (cp.research) cp.research.adopted = null;
    cp.generatedOpp = null; // 粗鄙流不带研究材料与改稿规则
    guardResearchDrafts(cp, true);
    cp.firstDrafts = cp.drafts.slice();
  }

  /**
   * 切换写稿风格后同步粗鄙流的显示（tryRestoreCachedDraft 没有命中时）：
   * - 离开粗鄙流且当前没有草稿（分析角度、退回常规或失败）：回到生成前，避免显示空白卡片；
   * - 回到粗鄙流且上次是同一输入下的分析角度 / 退回常规结果：恢复显示，不重新调用。
   */
  function syncCoarseAfterTplSwitch(cp) {
    if (!XC || !cp) return;
    const co = ensureCoarseState(cp);
    const toCoarse = cp.templateId === XC.STYLE_ID;
    const hasDrafts = Array.isArray(cp.drafts) && cp.drafts.length > 0;
    if (!toCoarse && cp.generatedTemplateId === XC.STYLE_ID && !hasDrafts) {
      cp.generatedTemplateId = '';
      cp.error = '';
      cp.fillNote = '';
      return;
    }
    if (toCoarse && co.result && co.resultFor === coarseInputKey(cp) && !XC.draftsFromResult(co.result).drafts.length) {
      applyCoarseResult(cp, co.result);
      cp.generatedTemplateId = XC.STYLE_ID;
      cp.generatedExpertise = null; // 粗鄙流没有「专业视角」开关
      cp.generatedLangPick = null; // 粗鄙流用自己的语言选项
      cp.generatedIdea = typeof C.normalizeIdea === 'function' ? C.normalizeIdea(cp.idea) : String(cp.idea || '').trim();
      cp.generatedTopic = typeof C.normalizeTopic === 'function' ? C.normalizeTopic(cp.topic) : String(cp.topic || '').trim();
      cp.generatedVoiceHandle = String(cp.voiceHandle || '').replace(/^@+/, '').trim();
      cp.fillNote = '';
    }
  }

  /** 填入编辑器时的风格记录（规范 §0.3 Analytics）：只记粗鄙流生成的草稿，拿不到的数据为 null */
  function coarseAdoptMeta(textToFill) {
    const cp = ui.copilot;
    if (!XC || !cp || cp.generatedTemplateId !== XC.STYLE_ID || !cp.coarse || !cp.coarse.result) return null;
    const res = cp.coarse.result;
    const original = XC.draftsFromResult(res).drafts[Number(cp.draftIdx) || 0] || '';
    return XC.adoptMeta(res, { draftIdx: cp.draftIdx, model: res.model, edited: String(original).trim() !== String(textToFill || '').trim() });
  }

  /**
   * 粗鄙流生成：o.angleHint（换个角度）、o.selectedAngle（按选定角度直接写稿）、o.revision（在当前草稿上迭代）。
   * 选定角度与迭代失败时恢复原来的结果，只提示错误。
   */
  async function generateCoarseDraft(o) {
    if (!ui.copilot || !ui.copilot.open || !C || !XC) return;
    const cp = ui.copilot;
    const opt = o || {};
    const co = ensureCoarseState(cp);
    const ideaClean = typeof C.normalizeIdea === 'function' ? C.normalizeIdea(cp.idea) : String(cp.idea || '').replace(/\r\n?/g, '\n').trim();
    const topicClean = typeof C.normalizeTopic === 'function' ? C.normalizeTopic(cp.topic) : String(cp.topic || '').replace(/\s+/g, ' ').trim();
    const isReplyMode = isCopilotReply(cp);
    if (!isReplyMode && (cp.fromBreakdown || cp.freeWrite) && !topicClean) {
      cp.error = V.L('请先填写你要写的创作选题', 'Please enter your topic first');
      renderCopilotUi();
      const scope = copilotShadow || shadow;
      const tInp = scope && scope.querySelector('.cp-topic-inp');
      if (tInp && typeof tInp.focus === 'function') tInp.focus();
      return;
    }
    const list = Array.isArray(cp.drafts) ? cp.drafts : [];
    const currentText = String(list[Number(cp.draftIdx) || 0] || cp.text || '').trim();
    const revision = String(opt.revision || '').trim();
    const selectedAngle = String(opt.selectedAngle || '').trim();
    if (revision && !currentText) return;
    const snapshot = (revision || selectedAngle) && co.result ? {
      result: co.result, opts: Object.assign({}, co.opts), genKey: co.genKey, resultFor: co.resultFor, anglesResult: co.anglesResult,
      drafts: list.slice(), angles: Array.isArray(cp.angles) ? cp.angles.slice() : [], rec: cp.rec || null, draftIdx: cp.draftIdx, text: cp.text,
      generatedTemplateId: cp.generatedTemplateId, generatedIdea: cp.generatedIdea, generatedTopic: cp.generatedTopic, generatedVoiceHandle: cp.generatedVoiceHandle,
    } : null;
    if (revision || selectedAngle) co.opts = XC.setOption(co.opts, 'mode', 'draft');
    const opts = XC.normalizeOptions(co.opts);
    const avoidAngle = opt.angleHint && co.result ? String(co.result.selectedAngle || '') : '';

    const reqId = ++copilotReqSeq;
    cp.reqId = reqId;
    cp.loading = true;
    cp.error = '';
    cp.needWarmup = false;
    cp.fillNote = '';
    cp.fillNoteKind = '';
    cp.publishing = false;
    cp.userEdited = false;
    cp.userPicked = false;
    cp.text = '';
    cp.drafts = [];
    cp.angles = [];
    cp.rec = null;
    cp.draftIdx = 0;
    cp.reason = '';
    renderCopilotUi();

    if (isReplyMode) {
      if (cp.contextPromise) {
        try { await cp.contextPromise; } catch (e) { /* 忽略 */ }
      } else if (cp.source && cp.source.id && !cp.contextAttempted && (!Array.isArray(cp.source.threadContext) || !cp.source.threadContext.length)) {
        cp.contextPromise = ensureReplyThreadContext(cp);
        try { await cp.contextPromise; } catch (e) { /* 忽略 */ }
      }
      if (!ui.copilot || ui.copilot.reqId !== reqId) return;
    }
    cp.generatedTemplateId = XC.STYLE_ID;
    cp.generatedExpertise = null; // 粗鄙流没有「专业视角」开关，缓存键不带它
    cp.generatedLangPick = null; // 粗鄙流用自己的语言选项（opts.lang），不用面板「语言」一行
    cp.generatedVoiceHandle = String(cp.voiceHandle || '').replace(/^@+/, '').trim();
    cp.generatedIdea = ideaClean;
    cp.generatedTopic = topicClean;
    co.genKey = XC.optionsKey(opts);
    co.resultFor = coarseInputKey(cp);

    const src = cp.source || {};
    const req = {
      task: sendsReply(cp) ? 'reply' : 'original',
      style: opts.style,
      intensity: opts.intensity,
      mode: opts.mode,
      lang: opts.lang,
      /* 「跟随原推」时的输出语言（X Creator OS 判断）；选了繁体 / 简体时不需要 */
      outputLang: opts.lang === 'auto' ? copilotWritingLanguage(cp) : null,
      source: { authorHandle: src.authorHandle || '', authorName: src.authorName || '', text: XD && typeof XD.originalText === 'function' ? XD.originalText(src) : String(src.text || '') },
      thread: isReplyMode && Array.isArray(src.threadContext)
        ? src.threadContext.map((t) => ({ authorHandle: (t && t.authorHandle) || '', text: String((t && t.text) || '') }))
        : [],
      topic: topicClean,
      idea: ideaClean,
      selectedAngle,
      previousDraft: revision ? currentText : '',
      revisionInstruction: revision,
      avoidAngle,
    };
    const res = await xcosCall('coarseGenerate', req);
    if (!ui.copilot || ui.copilot.reqId !== reqId) return;
    cp.loading = false;
    if (!res || !res.ok) {
      const err = (res && res.error) || V.L('X Creator OS 尚未就绪，请刷新页面后重试', 'X Creator OS is not ready; reload the page');
      if (snapshot) {
        co.opts = snapshot.opts;
        co.genKey = snapshot.genKey;
        co.resultFor = snapshot.resultFor;
        co.anglesResult = snapshot.anglesResult;
        co.result = snapshot.result;
        cp.drafts = snapshot.drafts;
        cp.angles = snapshot.angles;
        cp.rec = snapshot.rec;
        cp.draftIdx = snapshot.draftIdx;
        cp.text = snapshot.text;
        cp.generatedTemplateId = snapshot.generatedTemplateId;
        cp.generatedIdea = snapshot.generatedIdea;
        cp.generatedTopic = snapshot.generatedTopic;
        cp.generatedVoiceHandle = snapshot.generatedVoiceHandle;
        cp.fillNote = err;
        cp.fillNoteKind = 'err';
      } else {
        co.result = null;
        cp.error = err;
      }
    } else {
      if (selectedAngle) {
        if (snapshot && snapshot.result && Array.isArray(snapshot.result.angles) && snapshot.result.angles.length) co.anglesResult = snapshot.result;
      } else if (!revision) {
        co.anglesResult = null;
      }
      if (revision) co.revInput = '';
      applyCoarseResult(cp, res.result);
      if (cp.drafts.length) {
        cacheCurrentCopilotDraft();
        onDraftGenerated(cp);
      } else if (cp.draftCache && typeof cp.draftCache === 'object') {
        // 最新结果没有正文（分析角度）：删掉同一输入下较早的草稿缓存，切回粗鄙流时显示最新结果
        delete cp.draftCache[C.buildDraftCacheKey({
          mode: isReplyMode ? 'reply' : 'post',
          voiceHandle: cp.generatedVoiceHandle || '',
          templateId: XC.STYLE_ID,
          idea: cp.generatedIdea || '',
          topic: cp.generatedTopic || '',
        })];
      }
    }
    renderCopilotUi();
  }

  async function switchCopilotVoice(rawHandle, opts) {
    if (!ui.copilot || ui.copilot.loading) return;
    const o = opts || {};
    const cp = ui.copilot;
    cacheCurrentCopilotDraft();
    const cleanHandle = rawHandle ? resolveInitialVoiceHandle(rawHandle) : '';
    cp.voiceHandle = cleanHandle;
    cp.quickVoiceError = '';
    if (!o.keepQuickOpen) cp.quickVoiceOpen = false;
    const isReplyMode = cp.mode === 'reply' || Boolean(cp.source && cp.source.isReply);
    if (!isReplyMode) {
      if (!cleanHandle && cp.templateId === 'voice_native') {
        cp.templateId = (settings && settings.copilotTemplate) || 'contrarian';
      } else if (cleanHandle && !cp.generatedTemplateId) {
        cp.templateId = 'voice_native';
      }
    }
    tryRestoreCachedDraft();
    settings = await S.saveSettings({ copilotVoiceHandle: cleanHandle });
    renderCopilotUi();
    if (cleanHandle && B) {
      const bm = B.findBenchmark(acct, cleanHandle);
      if (bm && (!Array.isArray(bm.posts) || !bm.posts.length || !B.isCacheFresh(bm, Date.now())) && !isRateLimited() && ui.bmFetchingHandle !== bm.handle) {
        fetchBenchmarkOne(bm.handle);
      }
    }
  }

  /* ---------- X Creator OS · 写作分身（xcos-voices.js）：就地展开风格卡、输入时匹配分身库。写稿面板与巡检设置共用 ---------- */

  /** 风格卡会同时出现在对标详情页、写稿面板与巡检设置里 */
  function renderStyleCardViews() {
    renderSoon();
    renderCopilotPortal();
    if (ui.replyGuard && ui.replyGuard.settingsModalOpen) renderRgModalPortal();
  }

  /** 在当前窗口里展开 / 收起某个分身的风格卡；st 为写稿面板或巡检设置的状态 */
  function toggleVoiceStyleCard(st, bm) {
    const open = String(st.styleCardFor || '').toLowerCase() === bm.handle.toLowerCase();
    st.styleCardFor = open ? '' : bm.handle;
    // 没有风格卡、又不需要先看发送范围的引擎：展开的同时直接提炼（与上游一致）
    const direct = !open && !(bm.styleCard && String(bm.styleCard.text || '').trim()) && !styleCardNeedsDisclosure();
    if (direct) extractStyleCardForBenchmark(bm.handle);
    renderStyleCardViews();
  }

  function voiceLibrary() {
    return (acct && acct.benchmarks && Array.isArray(acct.benchmarks.list)) ? acct.benchmarks.list : [];
  }

  /** 「临时 @账号」这次用哪个账号：点了候选就是那一条，否则是高亮的那条；X Creator OS 关闭时只认输入的账号（上游） */
  function resolveQuickVoice(clicked, typed, idx) {
    if (clicked) return B.normalizeHandle(clicked) || '';
    if (VX && xcosWritingOn()) return VX.pick(voiceLibrary(), typed, idx);
    return B.normalizeHandle(typed) || '';
  }

  function quickVoiceErrorText() {
    return xcosWritingOn()
      ? V.L('没有匹配的分身。添加新账号请输入完整的 @handle 或主页链接', 'No match. To add a new account, enter a full @handle or x.com URL')
      : V.L('请输入有效的 @handle 或主页链接', 'Enter a valid @handle or x.com URL');
  }

  /** 输入或移动高亮后只换候选列表：输入框不重绘，光标与输入法不受影响 */
  function patchVoiceSuggest(rootShadow) {
    const inp = rootShadow && rootShadow.querySelector('.cp-quick-voice-inp');
    const box = inp && rootShadow.querySelector('.cp-qv-sug');
    if (!box || !V || typeof V.voiceSuggestView !== 'function') return;
    const isRg = rootShadow === rgShadow;
    const st = isRg ? ui.replyGuard : ui.copilot;
    const sug = V.voiceSuggestView(acct, st.quickVoiceDraft, st.quickVoiceIdx, isRg ? 'rg' : 'copilot', isRg ? 'rg-quick-voice-submit' : 'copilot-quick-voice-submit');
    box.innerHTML = sug.html;
    inp.setAttribute('aria-expanded', sug.count ? 'true' : 'false');
    if (sug.active) inp.setAttribute('aria-activedescendant', sug.active);
    else inp.removeAttribute('aria-activedescendant');
    const err = rootShadow.querySelector('.cp-quick-voice-box .bm-err');
    if (err) err.remove();
    if (!isRg) scheduleCopilotPos();
  }

  function onQuickVoiceInput(rootShadow, inp) {
    const st = rootShadow === rgShadow ? ui.replyGuard : ui.copilot;
    st.quickVoiceDraft = inp.value;
    st.quickVoiceError = '';
    st.quickVoiceIdx = 0;
    patchVoiceSuggest(rootShadow);
  }

  /** 输入框里的按键：回车使用、↑ / ↓ 选候选；输入法组词时的按键交给输入法。已处理时返回 true */
  function onQuickVoiceKey(ev, rootShadow) {
    const t = ev.target;
    if (!t || !t.classList || !t.classList.contains('cp-quick-voice-inp') || ev.isComposing) return false;
    if (ev.key === 'Enter') {
      ev.preventDefault();
      const btn = rootShadow.querySelector('.cp-qv-row [data-act$="-quick-voice-submit"]');
      if (btn) btn.click();
      return true;
    }
    if ((ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') || !VX || !xcosWritingOn()) return false;
    const count = VX.handlesOf(VX.suggest(voiceLibrary(), t.value)).length;
    if (!count) return false;
    ev.preventDefault();
    const st = rootShadow === rgShadow ? ui.replyGuard : ui.copilot;
    st.quickVoiceIdx = VX.move(count, st.quickVoiceIdx, ev.key === 'ArrowDown' ? 1 : -1);
    patchVoiceSuggest(rootShadow);
    return true;
  }

  /** 按住候选时焦点留在输入框，避免这一下引起重绘、点击落空 */
  function keepQuickVoiceFocus(ev) {
    if (ev.target && ev.target.closest && ev.target.closest('.cp-qv-opt')) ev.preventDefault();
  }

  /** 用这个分身生成一次：记下时间（上游）与次数（X Creator OS，分身按它排序） */
  function markVoiceUsed(a, bmHandle) {
    B.markBenchmarkVoiceUsed(a, bmHandle, Date.now());
    if (VX && xcosWritingOn()) VX.countUse(a, bmHandle);
  }

  /** 用 X Creator OS 引擎时，先在「提炼风格卡」按钮旁写明发送范围，点了才提炼 */
  function styleCardNeedsDisclosure() {
    return Boolean(XD && XD.currentEngine(settings, SAFE).id === 'xcos');
  }

  async function extractStyleCardForBenchmark(bmHandle) {
    if (!handle || !acct || !B || !C || !bmHandle || ui.bmStyleBusyHandle) return;
    let bm = B.findBenchmark(acct, bmHandle);
    if (!bm) return;
    ui.bmStyleBusyHandle = bm.handle;
    ui.bmStyleError = '';
    ui.bmStyleErrorFor = bm.handle;
    renderStyleCardViews();
    if ((!Array.isArray(bm.posts) || !bm.posts.length) && !isRateLimited()) {
      await fetchBenchmarkOne(bm.handle);
      bm = B.findBenchmark(acct, bm.handle);
    }
    const samplePack = bm ? B.extractBenchmarkVoiceSamples(bm, { now: Date.now() }) : null;
    if (!samplePack || !samplePack.samples.length) {
      ui.bmStyleBusyHandle = null;
      ui.bmStyleError = (bm && bm.lastError) || V.L('暂无足够近期推文，请先刷新该账号后再试', 'Not enough recent posts — refresh first');
      renderStyleCardViews();
      return;
    }
    const lang = V.resolveLang(settings && settings.lang);
    const prompt = C.buildStyleCardPrompt(bm, samplePack, lang);
    const res = await callCopilotAi(prompt, { xcosKind: 'styleCard', timeoutMs: 45000 });
    ui.bmStyleBusyHandle = null;
    if (!res || !res.ok) {
      ui.bmStyleError = (res && res.error) || V.L('风格卡提炼失败，请稍后重试', 'Style card extraction failed');
    } else {
      const cardText = C.parseStyleCardResponse(res.text);
      if (!cardText) {
        ui.bmStyleError = V.L('未能解析出有效风格卡，请重试', 'Could not parse style card, please retry');
      } else {
        acct = await S.update(handle, (a) => {
          B.saveBenchmarkStyleCard(a, bm.handle, cardText, {
            now: Date.now(),
            sampleCount: samplePack.samples.length,
            isEdited: false,
          });
        });
        ui.bmStyleError = '';
        scheduleAutoCloudSync();
      }
    }
    renderStyleCardViews();
  }

  const formulaFailUntil = new Map();
  let formulaDebounceTimer = 0;

  let proAutoSyncTimer = 0;
  let lastAutoCloudPushAt = 0;
  let proBootSyncDone = false;

  function buildProSyncPayload() {
    if (!acct) return null;
    const bms = (acct.benchmarks && Array.isArray(acct.benchmarks.list)) ? acct.benchmarks.list.slice(0, 60) : [];
    return {
      handle: acct.handle || '',
      benchmarks: bms.map((item) => ({
        handle: item.handle,
        name: item.name,
        avatar: item.avatar,
        track: item.track,
        addedAt: item.addedAt,
        styleCard: item.styleCard || null,
      })),
      settings: {
        copilotPersona: (settings && settings.copilotPersona) || '',
        copilotVoiceHandle: (settings && settings.copilotVoiceHandle) || '',
        copilotTemplate: (settings && settings.copilotTemplate) || 'contrarian',
        copilotReplyTemplate: (settings && settings.copilotReplyTemplate) || 'witty',
      },
    };
  }

  function runProCloudPush({ silent = false } = {}) {
    return new Promise(async (resolve) => {
      if (!S.loadProToken || !acct) return resolve(false);
      const token = await S.loadProToken();
      if (!token) return resolve(false);
      const payload = buildProSyncPayload();
      if (!payload) return resolve(false);
      ui.proSyncing = true;
      if (!silent) {
        ui.proBusy = true;
        ui.proErr = false;
        ui.proNote = '';
      }
      renderSoon();
      chrome.runtime.sendMessage({ type: 'xguru:pro-sync-push', token, payload }, async (res) => {
        ui.proSyncing = false;
        if (!silent) ui.proBusy = false;
        if (!res || !res.ok || !res.data) {
          if (!silent) {
            ui.proErr = true;
            ui.proNote = (res && res.error) || V.L('云端备份失败，请稍后重试', 'Cloud backup failed');
          }
          renderSoon();
          return resolve(false);
        }
        lastAutoCloudPushAt = Date.now();
        settings = await S.saveSettings({ proSyncedAt: res.data.updatedAt || new Date().toISOString() });
        if (!silent) {
          ui.proErr = false;
          ui.proNote = V.L(`已备份 ${res.data.count || 0} 个对标分身与设置到云端`, `Backed up ${res.data.count || 0} benchmarks & settings`);
        }
        renderSoon();
        resolve(true);
      });
    });
  }

  function runProCloudPull({ silent = false, prefixNote = '' } = {}) {
    return new Promise(async (resolve) => {
      if (!S.loadProToken || !B || !handle || !acct) return resolve(false);
      const token = await S.loadProToken();
      if (!token) return resolve(false);
      ui.proSyncing = true;
      if (!silent) {
        ui.proBusy = true;
        ui.proErr = false;
        ui.proNote = '';
      }
      renderSoon();
      chrome.runtime.sendMessage({ type: 'xguru:pro-sync-pull', token }, async (res) => {
        ui.proSyncing = false;
        if (!silent) ui.proBusy = false;
        if (!res || !res.ok || !res.data || !res.data.data) {
          if (!silent) {
            ui.proErr = true;
            ui.proNote = (res && res.error) || V.L('云端暂无备份记录', 'No cloud backup found yet');
          }
          renderSoon();
          return resolve(false);
        }
        const remote = res.data.data;
        const now = Date.now();
        let restored = 0;
        acct = await S.update(handle, (a) => {
          for (const rb of (remote.benchmarks || [])) {
            if (!rb || !rb.handle) continue;
            B.addBenchmark(a, { handle: rb.handle, name: rb.name, avatar: rb.avatar, track: rb.track }, rb.addedAt || now);
            if (rb.styleCard && rb.styleCard.text) {
              const cur = B.findBenchmark(a, rb.handle);
              if (!cur || !cur.styleCard || !cur.styleCard.text) {
                B.saveBenchmarkStyleCard(a, rb.handle, rb.styleCard.text, { now, model: rb.styleCard.model || 'sync' });
              }
            }
            restored++;
          }
        });
        if (remote.settings && typeof remote.settings === 'object') {
          settings = await S.saveSettings({
            copilotPersona: remote.settings.copilotPersona || settings.copilotPersona || '',
            copilotVoiceHandle: remote.settings.copilotVoiceHandle || settings.copilotVoiceHandle || '',
            copilotTemplate: remote.settings.copilotTemplate || settings.copilotTemplate || 'contrarian',
            copilotReplyTemplate: remote.settings.copilotReplyTemplate || settings.copilotReplyTemplate || 'witty',
            proSyncedAt: remote.updatedAt || new Date().toISOString(),
          });
        } else {
          settings = await S.saveSettings({ proSyncedAt: remote.updatedAt || new Date().toISOString() });
        }
        if (!silent) {
          ui.proErr = false;
          ui.proNote = prefixNote
            ? `${prefixNote}（${V.L(`${restored} 个对标分身与设置`, `${restored} benchmarks & settings`)}）`
            : V.L(`已从云端恢复 ${restored} 个对标分身与写作设置`, `Restored ${restored} benchmarks & settings`);
        }
        renderSoon();
        resolve(true);
      });
    });
  }

  function scheduleAutoCloudSync(delayMs = 15000) {
    if (!settings || !settings.proActive || !S.loadProToken || !acct) return;
    if (!safetyAllows('proCloud')) return;
    clearTimeout(proAutoSyncTimer);
    const wait = Math.max(delayMs, lastAutoCloudPushAt ? Math.max(0, 90000 - (Date.now() - lastAutoCloudPushAt)) : 0);
    proAutoSyncTimer = setTimeout(() => {
      proAutoSyncTimer = 0;
      if (settings && settings.proActive) runProCloudPush({ silent: true });
    }, wait);
  }

  function maybeBootCloudSync() {
    if (proBootSyncDone || !settings || !settings.proActive || !acct || !handle) return;
    if (!safetyAllows('proCloud')) return;
    proBootSyncDone = true;
    const localCount = (acct.benchmarks && Array.isArray(acct.benchmarks.list)) ? acct.benchmarks.list.length : 0;
    if (localCount === 0) {
      setTimeout(() => runProCloudPull({ silent: true }), 2200);
      return;
    }
    const lastMs = settings.proSyncedAt ? Date.parse(settings.proSyncedAt) : 0;
    if (!lastMs || Date.now() - lastMs > 30 * 60000) {
      scheduleAutoCloudSync(4500);
    }
  }

  async function loadOfficialPacksCatalog({ force = false } = {}) {
    if (!safetyAllows('proCloud')) {
      ui.officialPacksLoading = false;
      ui.officialPacksError = V.L('本版本不连接 XGuru Pro 云服务，没有官方包', 'XGuru Pro is not available in this build');
      renderSoon();
      return [];
    }
    const isPro = Boolean(settings && settings.proActive);
    const wantMode = isPro ? 'pro' : 'preview';
    if (!force && Array.isArray(ui.officialPacks) && ui.officialPacks.length && ui.officialPacksMode === wantMode) {
      return ui.officialPacks;
    }
    ui.officialPacksLoading = true;
    ui.officialPacksError = '';
    renderSoon();
    const token = isPro && S.loadProToken ? await S.loadProToken() : '';
    if (isPro && token) {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'xguru:pro-packs-list', token }, (res) => {
          ui.officialPacksLoading = false;
          if (res && res.ok && res.data && Array.isArray(res.data.packs)) {
            ui.officialPacks = res.data.packs;
            ui.officialPacksVersion = res.data.version || '';
            ui.officialPacksMode = 'pro';
            ui.officialPacksError = '';
            renderSoon();
            resolve(ui.officialPacks);
            return;
          }
          if (res && (res.status === 401 || res.status === 403)) {
            chrome.runtime.sendMessage({ type: 'xguru:packs-preview' }, (prevRes) => {
              if (prevRes && prevRes.ok && prevRes.data && Array.isArray(prevRes.data.packs)) {
                ui.officialPacks = prevRes.data.packs;
                ui.officialPacksVersion = prevRes.data.version || '';
                ui.officialPacksMode = 'preview';
              } else {
                ui.officialPacksError = (res && res.error) || V.L('拉取官方分身包失败', 'Failed to load curated packs');
              }
              renderSoon();
              resolve(ui.officialPacks || []);
            });
            return;
          }
          ui.officialPacksError = (res && res.error) || V.L('拉取官方分身包失败，请稍后重试', 'Failed to load curated packs');
          renderSoon();
          resolve([]);
        });
      });
    }
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'xguru:packs-preview' }, (res) => {
        ui.officialPacksLoading = false;
        if (!res || !res.ok || !res.data || !Array.isArray(res.data.packs)) {
          ui.officialPacksError = (res && res.error) || V.L('拉取官方分身包预览失败', 'Failed to load curated packs preview');
          renderSoon();
          return resolve([]);
        }
        ui.officialPacks = res.data.packs;
        ui.officialPacksVersion = res.data.version || '';
        ui.officialPacksMode = 'preview';
        ui.officialPacksError = '';
        renderSoon();
        resolve(ui.officialPacks);
      });
    });
  }

  function isAiProviderAutoReady() {
    const provider = (settings && settings.aiProvider) || 'x-grok';
    if (provider === 'xguru-pro') return !!(settings && settings.proActive);
    if (provider === 'openai-compatible') return Boolean(String((settings && settings.aiBaseUrl) || '').trim());
    return true;
  }

  /** 爆款公式解读是否改用 X Creator OS（上游引擎被安全策略关闭时） */
  function formulaUsesXcos() {
    return Boolean(XD && XD.currentEngine(settings, SAFE).id === 'xcos');
  }

  function scheduleTopFormulaCheck(delayMs) {
    clearTimeout(formulaDebounceTimer);
    formulaDebounceTimer = setTimeout(() => {
      formulaDebounceTimer = 0;
      maybeRefreshTopFormula({ force: false });
    }, Number.isFinite(delayMs) ? delayMs : 600);
  }

  async function maybeRefreshTopFormula(opts) {
    const o = opts || {};
    const force = !!o.force;
    if (!handle || !acct || !settings || !C || !S || !isPanelAllowed()) return;
    if (ui.formulaBusyKey) return;
    if (!force) {
      if (!safetyAllows('autoTopFormula')) return;
      // X Creator OS 只用于用户点击发起的解读（先显示发送范围），不做自动解读
      if (formulaUsesXcos()) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (ui.collapsed || ui.showSettings || ui.showPro || ui.onboardModal || ui.celebrateModal || ui.exposureModal) return;
      if ((settings.panelTab || 'me') !== 'me' || acct.analyticsLocked) return;
      if (!isAiProviderAutoReady()) return;
    }

    const now = Date.now();
    const m = V.buildModel(acct, settings, now);
    // 「回复」榜、补了公开浏览量的榜单，只在点了解读之后才请求 AI
    if (!force && (m.topKind === 'reply' || m.top.some((p) => p.page))) return;
    const sliceKey = m.topFormulaKey;
    const decision = C.shouldRefreshTopFormula({
      entry: m.aiFormula,
      topSig: m.topFormulaSig,
      topCount: m.top.length,
      now,
      force,
    });
    if (!decision.refresh) return;
    if (!force) {
      const until = formulaFailUntil.get(sliceKey) || 0;
      if (now < until) return;
    }

    ui.formulaBusyKey = sliceKey;
    ui.formulaError = '';
    ui.formulaErrorKey = '';
    renderSoon();

    const prompt = C.buildTopFormulaPrompt({
      topPosts: m.top,
      statsFacts: m.insights,
      kind: m.topKind,
      rangeDays: settings.range,
      sortBy: settings.sortBy,
      lang: m.lang,
      tz: m.tz || currentTz(),
    });

    const provider = formulaUsesXcos() ? 'xcos' : ((settings && settings.aiProvider) || 'x-grok');
    const res = await callCopilotAi(prompt, { xcosKind: 'topFormula', timeoutMs: 45000 });
    if (ui.formulaBusyKey === sliceKey) ui.formulaBusyKey = '';

    if (!res || !res.ok) {
      if (force) {
        ui.formulaError = (res && res.error) || V.L('AI 解读失败，请稍后重试', 'AI analysis failed — please retry');
        ui.formulaErrorKey = sliceKey;
      } else {
        formulaFailUntil.set(sliceKey, Date.now() + 30 * 60000);
      }
      logEvent('warn', 'formula.err', { sliceKey, provider, force, error: (res && res.error) || 'unknown' });
      renderSoon();
      return;
    }

    const parsed = C.parseTopFormulaResponse(res.text);
    if (!parsed || !parsed.bullets.length) {
      if (force) {
        ui.formulaError = V.L('未能解析出有效公式，请重试', 'Could not parse formula — please retry');
        ui.formulaErrorKey = sliceKey;
      } else {
        formulaFailUntil.set(sliceKey, Date.now() + 30 * 60000);
      }
      logEvent('warn', 'formula.parse_empty', { sliceKey, provider, force });
      renderSoon();
      return;
    }

    formulaFailUntil.delete(sliceKey);
    const savedAt = Date.now();
    acct = await S.update(handle, (a) => {
      S.saveTopFormula(a, sliceKey, {
        v: C.TOP_FORMULA_VERSION || 2,
        bullets: parsed.bullets,
        topics: parsed.topics || [],
        topSig: m.topFormulaSig,
        updatedAt: savedAt,
        provider,
      });
    });
    logEvent('info', 'formula.ok', { sliceKey, provider, reason: decision.reason, force, count: parsed.bullets.length, topics: (parsed.topics || []).length });
    renderSoon();
  }

  async function generateCopilotDraft(angleHint) {
    if (!ui.copilot || !ui.copilot.open || !C) return;
    if (XC && ui.copilot.templateId === XC.STYLE_ID) return generateCoarseDraft({ angleHint: !!angleHint });
    const cp = ui.copilot;
    const lang = V.resolveLang(settings && settings.lang);
    const dna = C.extractDna((acct && acct.posts) || [], Date.now());
    const ideaClean = typeof C.normalizeIdea === 'function'
      ? C.normalizeIdea(cp.idea)
      : String(cp.idea || '').replace(/\r\n?/g, '\n').trim();
    const topicClean = typeof C.normalizeTopic === 'function'
      ? C.normalizeTopic(cp.topic)
      : String(cp.topic || '').replace(/\s+/g, ' ').trim();
    const isReplyMode = cp.mode === 'reply' || Boolean(cp.source && cp.source.isReply);
    if (!isReplyMode && (cp.fromBreakdown || cp.freeWrite) && !topicClean) {
      cp.error = V.L('请先填写你要写的创作选题', 'Please enter your topic first');
      renderCopilotUi();
      const scope = copilotShadow || shadow;
      const tInp = scope && scope.querySelector('.cp-topic-inp');
      if (tInp && typeof tInp.focus === 'function') tInp.focus();
      return;
    }

    const reqId = ++copilotReqSeq;
    cp.reqId = reqId;
    cp.loading = true;
    cp.error = '';
    cp.needWarmup = false;
    cp.fillNote = '';
    cp.fillNoteKind = '';
    cp.publishing = false;
    cp.userEdited = false;
    cp.userPicked = false;
    cp.text = '';
    cp.drafts = [];
    cp.angles = [];
    cp.rec = null;
    cp.draftIdx = 0;
    cp.reason = '';
    if (cp.research) cp.research.adopted = null;
    renderCopilotUi();

    let voicePayload = { mode: 'self' };
    const activeVoice = String(cp.voiceHandle || '').replace(/^@+/, '').trim();
    if (activeVoice && B) {
      let bm = B.findBenchmark(acct, activeVoice);
      if (!bm) {
        if (!ui.copilot || ui.copilot.reqId !== reqId) return;
        cp.loading = false;
        cp.error = V.L('未找到该写作分身，请重新选择', 'Persona not found');
        renderCopilotUi();
        return;
      }
      if ((!Array.isArray(bm.posts) || !bm.posts.length || !B.isCacheFresh(bm, Date.now())) && !isRateLimited()) {
        cp.voiceSyncing = true;
        renderCopilotUi();
        await fetchBenchmarkOne(bm.handle);
        if (!ui.copilot || ui.copilot.reqId !== reqId) return;
        cp.voiceSyncing = false;
        bm = B.findBenchmark(acct, activeVoice);
      }
      const samplePack = bm
        ? B.extractBenchmarkVoiceSamples(bm, { now: Date.now(), excludeTweetId: cp.source && cp.source.id })
        : null;
      if (!samplePack || !samplePack.samples.length) {
        cp.loading = false;
        cp.error = (bm && bm.lastError) || V.L(
          `暂未拉取到 @${activeVoice} 的近期原创推文，请点重试或先切回「我的风格」`,
          `Could not load recent posts for @${activeVoice}. Retry or switch to My Voice.`
        );
        renderCopilotUi();
        return;
      }
      if (handle && acct) {
        acct = await S.update(handle, (a) => { markVoiceUsed(a, bm.handle); });
      }
      voicePayload = Object.assign({ mode: 'benchmark' }, samplePack);
    }

    if (!ui.copilot || ui.copilot.reqId !== reqId) return;
    if (isReplyMode) {
      if (cp.contextPromise) {
        try { await cp.contextPromise; } catch (e) { /* 忽略 */ }
      } else if (cp.source && cp.source.id && !cp.contextAttempted && (!Array.isArray(cp.source.threadContext) || !cp.source.threadContext.length)) {
        cp.contextPromise = ensureReplyThreadContext(cp);
        try { await cp.contextPromise; } catch (e) { /* 忽略 */ }
      }
      if (!ui.copilot || ui.copilot.reqId !== reqId) return;
    }
    cp.generatedTemplateId = cp.templateId;
    cp.generatedVoiceHandle = activeVoice;
    cp.generatedIdea = ideaClean;
    cp.generatedTopic = topicClean;
    /* 「专业视角」开关：没有开关（上游引擎、未配置战略）时为 null，照旧 */
    const expView = copilotExpertise(cp);
    cp.generatedExpertise = expView ? expView.on : null;
    /* 选题工作台：勾选的材料与选中的改稿规则接在提示词里；都没有时提示词与原来相同 */
    cp.generatedOpp = oppKeyParts(cp);
    /* 面板「语言」一行：选了语言时以选定为准，默认跟随原推 */
    cp.generatedLangPick = copilotLangPick(cp);

    const outLang = copilotDraftLanguage(cp);
    /* X Creator OS 开启时：每个方向附「适合什么情况」，并推荐一条（关闭时与上游相同，不要求、不显示） */
    const recOn = xcosWritingOn();
    const prompt = C.buildDraftPrompt({
      sourceTweet: cp.source,
      dna,
      voice: voicePayload,
      freeWrite: Boolean(cp.freeWrite),
      mode: isReplyMode ? 'reply' : 'post',
      templateId: cp.templateId,
      lang,
      angleHint: !!angleHint,
      idea: ideaClean,
      topic: topicClean,
      research: oppCall('promptBlock', cp) || '',
      customPrompt: (settings && settings.copilotPersona) || '',
      outputLang: outLang ? XD.promptLanguage(outLang, lang, { expertise: cp.generatedExpertise !== false }) : null,
      recommend: recOn,
    });

    const res = await callCopilotAi(prompt, {
      xcosExpertise: cp.generatedExpertise === false ? false : undefined,
      timeoutMs: 45000,
      onProgress: (partialText) => {
        if (!ui.copilot || ui.copilot.reqId !== reqId || ui.copilot.userEdited || !C) return;
        const parsed = C.parseDraftResponse(partialText, { adds: recOn });
        if (parsed.reason) ui.copilot.reason = parsed.reason;
        if (parsed.drafts.length) {
          ui.copilot.drafts = parsed.drafts;
          ui.copilot.angles = parsed.angles || [];
          ui.copilot.rec = recOn ? copilotRecFrom(parsed, parsed.drafts.length) : null;
          const keepIdx = Math.max(0, Math.min(parsed.drafts.length - 1, Number(ui.copilot.draftIdx) || 0));
          ui.copilot.draftIdx = keepIdx;
          ui.copilot.text = parsed.drafts[keepIdx] || parsed.drafts[0];
          guardResearchDrafts(ui.copilot);
        }
      },
    });

    if (!ui.copilot || ui.copilot.reqId !== reqId || !C) return;
    ui.copilot.loading = false;
    if (!res || !res.ok) {
      if (!ui.copilot.text) {
        ui.copilot.error = (res && res.error) || V.L('生成失败，请稍后重试', 'Generation failed, please retry');
        ui.copilot.needWarmup = Boolean(res && res.needWarmup);
      }
    } else {
      const parsed = C.parseDraftResponse(res.text, { adds: recOn });
      if (!parsed.drafts.length) {
        ui.copilot.error = V.L('未能解析出可用草稿，请点「换个角度」再试一次', 'Could not parse draft, please retry');
      } else {
        if (parsed.reason) ui.copilot.reason = parsed.reason;
        ui.copilot.drafts = parsed.drafts;
        ui.copilot.angles = parsed.angles || [];
        ui.copilot.rec = recOn ? copilotRecFrom(parsed, parsed.drafts.length) : null;
        const keepIdx = Math.max(0, Math.min(parsed.drafts.length - 1, Number(ui.copilot.draftIdx) || 0));
        ui.copilot.draftIdx = keepIdx;
        if (!ui.copilot.userEdited) ui.copilot.text = parsed.drafts[keepIdx] || parsed.drafts[0];
        guardResearchDrafts(ui.copilot);
        ui.copilot.firstDrafts = ui.copilot.drafts.slice(); // 「记一条改稿规则」用来找出改了哪一句
        applyCopilotPick(ui.copilot);
        cacheCurrentCopilotDraft();
        onDraftGenerated(ui.copilot);
      }
    }
    renderCopilotUi();
  }

  window.addEventListener('message', (ev) => {
    if (ev.source !== window || !ev.data) return;
    if (ev.data.source === 'xguru:tap-ready') {
      window.postMessage({ source: 'xguru:ready' }, location.origin);
      return;
    }
    if (ev.data.source === 'xguru:capture') {
      if (ev.data.round && activeSync && activeSync.id === ev.data.round && !activeSync.settling) activeSync.got.push(ev.data);
      else ingest(ev.data);
    }
    else if (ev.data.source === 'xguru:timeline-capture') ingestTimeline(ev.data);
    else if (ev.data.source === 'xguru:tweet-ctx-capture') ingestTweetContextCapture(ev.data);
    else if (ev.data.source === 'xguru:tweet-ctx-done') {
      const req = pendingTweetCtxReqs.get(ev.data.id);
      if (req) {
        clearTimeout(req.timeout);
        pendingTweetCtxReqs.delete(ev.data.id);
        req.resolve(ev.data);
      }
    } else if (ev.data.source === 'xguru:reply-guard-fetch-done') {
      const req = pendingRgFetchReqs.get(ev.data.id);
      if (req) {
        clearTimeout(req.timeout);
        pendingRgFetchReqs.delete(ev.data.id);
        req.resolve(ev.data);
      }
    } else if (ev.data.source === 'xguru:reply-guard-send-done') {
      const req = pendingRgSendReqs.get(ev.data.id);
      if (req) {
        clearTimeout(req.timeout);
        pendingRgSendReqs.delete(ev.data.id);
        req.resolve(ev.data);
      }
    } else if (ev.data.source === 'xguru:radar-sync-done' && activeRadarSync && ev.data.id === activeRadarSync.id) {
      finishRadarSync(ev.data);
    } else if (ev.data.source === 'xguru:bm-fetch-done') {
      handleBmFetchDone(ev.data);
    } else if (ev.data.source === 'xguru:grok-progress') {
      const pReq = pendingGrokReqs.get(ev.data.id);
      if (pReq && typeof pReq.onProgress === 'function') {
        pReq.onProgress(ev.data.text);
      }
    } else if (ev.data.source === 'xguru:grok-done') {
      const pReq = pendingGrokReqs.get(ev.data.id);
      if (pReq) {
        clearTimeout(pReq.timeout);
        pendingGrokReqs.delete(ev.data.id);
        pReq.resolve({
          ok: Boolean(ev.data.ok),
          text: ev.data.text,
          error: ev.data.error || V.L('Grok 生成失败', 'Grok failed'),
          needWarmup: Boolean(ev.data.needWarmup),
        });
      }
      if (ev.data.ok) refreshGrokQuota(true);
    } else if (ev.data.source === 'xguru:grok-quota-done') {
      const qReq = pendingGrokQuotaReqs.get(ev.data.id);
      if (qReq) {
        clearTimeout(qReq.timeout);
        pendingGrokQuotaReqs.delete(ev.data.id);
        ui.grokQuotaBusy = false;
        let saved = null;
        if (ev.data.ok && ev.data.dataB64 && typeof P.parseGrokCreditsConfig === 'function' && handle && acct) {
          const parsed = P.parseGrokCreditsConfig(ev.data.dataB64);
          if (parsed && parsed.ok) {
            const entry = {
              usedPct: parsed.usedPct,
              remainingPct: parsed.remainingPct,
              periodStartMs: parsed.periodStartMs || null,
              resetAtMs: parsed.resetAtMs || null,
              tier: String(ev.data.tier || ''),
              updatedAt: Date.now(),
            };
            saved = entry;
            S.update(handle, (a) => { a.grokQuota = entry; }).then((updated) => {
              acct = updated;
              patchGrokQuotaBoxInDom();
              if (ui.copilot && ui.copilot.open) renderCopilotUi();
            }).catch(() => {});
          }
        }
        if (!saved) patchGrokQuotaBoxInDom();
        qReq.resolve(saved);
      }
    } else if (ev.data.source === 'xguru:route') handleRouteChange();
    else if (ev.data.source === 'xguru:gql-seen') {
      const { opName, host: gqlHost, method, path } = ev.data;
      const k = `${path}|${gqlHost}|${opName}`;
      if (!seenGqlLog.has(k) && seenGqlLog.size < 40) {
        seenGqlLog.add(k);
        logEvent('info', 'net.gql_unmatched', { opName, host: gqlHost, method, path });
      }
    } else if (ev.data.source === 'xguru:sync-done' && activeSync && ev.data.id === activeSync.id) {
      settleSync(ev.data);
    } else if (ev.data.source === 'xguru:fetch-articles-done') {
      const d = ev.data;
      logEvent(d.ok ? 'info' : 'warn', 'articles.fetch_done', {
        ok: !!d.ok,
        reason: d.reason || null,
        status: d.status || 0,
        queryId: d.queryId || null,
        len: d.len || 0,
        chunks: d.chunks != null ? d.chunks : null,
        errName: d.errName || null,
      });
      if (!d.ok && d.reason === 'no_webpack_op' && articleWebpackRetries < 2) {
        for (const k of pendingArticleKeys) articleFetchAttempted.delete(k);
        articleWebpackRetries++;
        clearTimeout(articleRetryTimer);
        articleRetryTimer = setTimeout(maybeFetchArticleTitles, 3500);
      }
    }
  });
  window.postMessage({ source: 'xguru:ready' }, location.origin);

  /* ---------- 采集：原创内容奖励页文字 ---------- */

  let ocrTimer = null;
  let ocrDomPending = false;

  /** 检查原创内容奖励页中“订阅 X 蓝V”门槛行左侧图标（已勾选 met / 未满足打叉 unmet / 未知 unknown） */
  function detectOcrPremiumStatus(root) {
    if (!root || typeof document === 'undefined' || !document.createTreeWalker) return 'unknown';
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walk.nextNode())) {
      const txt = (node.nodeValue || '').trim();
      if (!txt || !P.isOcrPremiumRow(txt)) continue;
      let el = node.parentElement;
      for (let depth = 0; depth < 6 && el && el !== root.parentElement; depth++, el = el.parentElement) {
        const svgs = el.querySelectorAll('svg');
        if (svgs.length > 3) break; // 限制在单个门槛行容器内，避免跨行误读其他门槛的对勾图标
        for (const svg of svgs) {
          const paths = [...svg.querySelectorAll('path')].map((p) => p.getAttribute('d') || '');
          const st = P.classifyOcrRequirementIcon(paths);
          if (st === 'met' || st === 'unmet') return st;
        }
      }
    }
    return 'unknown';
  }

  function watchOcrPage() {
    clearInterval(ocrTimer);
    if (!OCR_PATH.test(location.pathname)) {
      ocrDomPending = false;
      return;
    }
    ocrDomPending = true;
    let tries = 0;
    let lastSig = '';
    let checking = false;
    const checkOcr = async () => {
      if (checking) return;
      checking = true;
      try {
        tries++;
        if (!OCR_PATH.test(location.pathname) || tries > 30) {
          ocrDomPending = false;
          clearInterval(ocrTimer);
          scheduleSpotlight();
          return;
        }
        const main = document.querySelector('main[role="main"]') || document.querySelector('main');
        if (!main || !handle || loginSwitched()) return;
        const primary = main.querySelector('[data-testid="primaryColumn"]') || main;
        const lines = (primary.innerText || '').split('\n');
        const ocr = P.parseOcrLines(lines);
        if (ocr.status === 'unknown') return;
        const premStatus = detectOcrPremiumStatus(primary);
        if (premStatus === 'unmet') ocr.needsPremium = true;
        else if (premStatus === 'met') ocr.needsPremium = false;
        if (ocr.status === 'enrolled' || premStatus !== 'unknown' || tries >= 4) {
          ocrDomPending = false;
        }
        const sig = JSON.stringify(ocr);
        if (sig === lastSig) {
          ocrDomPending = false;
          clearInterval(ocrTimer); // 连续两次一致，页面已稳定
          scheduleSpotlight();
          return;
        }
        lastSig = sig;
        acct = await S.update(handle, (a) => S.mergeOcr(a, ocr, Date.now()));
        if (acct.analyticsLocked) {
          ui.onboardModal = false;
          hideSpotlight();
        }
        logEvent('info', 'ocr.dom_parsed', {
          status: ocr.status,
          payouts: ocr.payouts.length,
          progress: ocr.progress.length,
          needsPremium: ocr.needsPremium != null ? ocr.needsPremium : null,
        });
        await syncOnboardingState();
        renderSoon();
      } finally {
        checking = false;
      }
    };
    checkOcr();
    ocrTimer = setInterval(checkOcr, 700);
  }

  /* ---------- 识别：非蓝V付费墙拦截 ---------- */

  let paywallTimer = null;
  function watchAnalyticsPaywall() {
    clearInterval(paywallTimer);
    if (!PAYWALL_PATH.test(location.pathname) && !ANALYTICS_PATH.test(location.pathname)) return;
    let tries = 0;
    const check = async () => {
      tries++;
      if ((!PAYWALL_PATH.test(location.pathname) && !ANALYTICS_PATH.test(location.pathname)) || tries > 15) {
        clearInterval(paywallTimer);
        return;
      }
      if (!handle || !acct || loginSwitched()) return;
      const hasOverview = !!(acct.daily && Object.keys(acct.daily).length > 0);
      const hasContentSynced = !!(acct.posts && acct.posts.length > 0) || !!(acct.updated && acct.updated.content > 0);
      const isEnrolled = !!(acct.ocr && acct.ocr.status === 'enrolled');
      if (hasOverview || hasContentSynced || isEnrolled) {
        clearInterval(paywallTimer);
        return;
      }
      const main = document.querySelector('main[role="main"]') || document.querySelector('main');
      const texts = [...document.querySelectorAll('[role="dialog"]')].map((d) => d.innerText || '');
      if (main) texts.push(main.innerText || '');
      if (!P.isAnalyticsPaywall(location.pathname, texts)) return;
      clearInterval(paywallTimer);
      if (!acct.analyticsLocked) {
        acct = await S.update(handle, (a) => { a.analyticsLocked = true; });
        ui.onboardModal = false;
        hideSpotlight();
        logEvent('info', 'analytics.paywall_detected', { path: location.pathname });
        renderSoon();
      }
    };
    check();
    paywallTimer = setInterval(check, 700);
  }

  /* ---------- SPA 路由 ---------- */

  /* 头像与昵称：读左下角账号按钮（跳过头像区第三方徽章） */
  async function syncProfileMeta() {
    if (!handle || !acct) return;
    const btn = findAccountSwitcherBtn(handle);
    const img = (btn && btn.querySelector(AVATAR_IMG_SEL)) ||
      document.querySelector(`header button ${AVATAR_IMG_SEL}, nav button ${AVATAR_IMG_SEL}`) ||
      document.querySelector(`nav a[href="/${CSS && CSS.escape ? CSS.escape(handle) : handle}"] ${AVATAR_IMG_SEL}`);
    const src = img && /^https:\/\/pbs\.twimg\.com\//.test(img.src) ? img.src.replace('_normal.', '_bigger.') : null;
    const name = detectDisplayName(handle);
    const needAvatar = !!(src && src !== acct.avatar);
    const needName = !!(name && name !== acct.displayName);
    if (needAvatar || needName) {
      acct = await S.update(handle, (a) => {
        if (needAvatar) a.avatar = src;
        if (needName) a.displayName = name;
      });
      if (settings) render();
    }
  }

  let lastPath = location.pathname;
  function handleRouteChange() {
    if (location.pathname === lastPath) return;
    lastPath = location.pathname;
    logEvent('info', 'route.change', { path: lastPath, allowed: isPanelAllowed() });
    bootAt = Date.now();
    watchOcrPage();
    watchAnalyticsPaywall();
    if (ui.copilot && ui.copilot.open) {
      ui.copilot.open = false;
      hideCopilotPortal();
    }
    hideVelocityPopover(true);
    xcosCall('onRouteChange', location.pathname);
    scheduleTimelineScan();
    if (!isPanelAllowed()) {
      hidePanelUi(true);
      return;
    }
    startMountObserver();
    if (handle && acct && settings) render();
  }

  setInterval(() => {
    const detected = detectHandle();
    if (detected && detected !== handle) setHandle(detected, false);
    else if (handle) syncProfileMeta();
    checkLogin();
    fillPagePosts();
    handleRouteChange();
    scheduleTimelineScan();
    if (!isPanelAllowed()) {
      hidePanelUi(true);
      return;
    }
    if (handle && acct && settings) {
      if ((ui.onboardModal || ui.celebrateModal) && host && host.isConnected) return;
      const hostVisible = host && host.isConnected && host.getBoundingClientRect().width >= 200;
      if (!hostVisible || (settings.embedSidebar !== false && !isEmbedded)) {
        render();
      } else if (isEmbedded) {
        applyEmbedMetrics();
      }
    }
  }, 800);

  /* ---------- 浮层 ---------- */

  /*
   * X 刷新时先显示启动页：<body style="background-color:#000"> + #placeholder（黑底 X 标志），
   * 应用加载完才换成真正的主题背景。启动页期间不显示面板，也不按它的黑底判断深浅色，
   * 否则面板会先黑一下再变亮。
   */
  function appReady() {
    if (document.getElementById('placeholder')) return false;
    if (document.querySelector('[data-testid="primaryColumn"], main[role="main"], main')) return true;
    return Date.now() - startedAt > 10000; // 兜底：结构变化时最多等 10 秒
  }

  let readyObserver = null;
  function waitAppReady() {
    if (readyObserver || !document.documentElement) return;
    readyObserver = new MutationObserver(() => {
      if (!appReady()) return;
      readyObserver.disconnect();
      readyObserver = null;
      if (handle && acct && settings) render();
    });
    readyObserver.observe(document.documentElement, { childList: true, subtree: true });
  }

  function isDark() {
    if (document.body && appReady()) {
      const bg = getComputedStyle(document.body).backgroundColor;
      const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(bg || '');
      if (m && (m[4] == null || Number(m[4]) > 0)) {
        const dark = 0.299 * m[1] + 0.587 * m[2] + 0.114 * m[3] < 128;
        if (settings && settings.lastDark !== dark) {
          settings.lastDark = dark;
          S.saveSettings({ lastDark: dark }).catch(() => {});
        }
        return dark;
      }
    }
    const cs = document.documentElement && document.documentElement.style && document.documentElement.style.colorScheme;
    if (cs === 'dark') return true;
    if (cs === 'light') return false;
    return !!(settings && settings.lastDark);
  }

  function isNoSidebarRoute() {
    return /^\/(messages|i\/account_analytics|i\/jf\/|settings\/)/.test(location.pathname);
  }

  function isPanelAllowed() {
    return P.isAllowedPanelRoute(location.pathname, handle);
  }

  /** 不靠侧边栏、在帖子页上也显示的写稿面板：从时间线上点开的，或从选题工作台跳过来的 */
  function copilotStandsAlone() {
    const cp = ui.copilot;
    return Boolean(cp && ((cp.source && cp.source.sourceType === 'timeline') || cp.fromWorkbench));
  }

  function hidePanelUi(keepTimelineCopilot) {
    hideTip();
    hideSpotlight();
    const keepPortal = Boolean(keepTimelineCopilot && ui.copilot && ui.copilot.open && copilotStandsAlone());
    if (keepPortal) renderCopilotPortal();
    else hideCopilotPortal();
    closeExposureModal();
    stopMountObserver();
    setScrollLock(false);
    if (host && host.parentElement) host.remove();
    isEmbedded = false;
    isModalHost = false;
    lastHtml = '';
  }

  let obsRaf = 0;
  function startMountObserver() {
    if (mountObserver || !document.documentElement) return;
    if (!isPanelAllowed()) return;
    if (settings && settings.embedSidebar === false) return;
    mountObserver = new MutationObserver(() => {
      if (obsRaf) return;
      obsRaf = requestAnimationFrame(() => {
        obsRaf = 0;
        if (!handle || !acct || !settings) return;
        if (!isPanelAllowed()) {
          hidePanelUi();
          return;
        }
        if (ui.onboardModal || ui.celebrateModal) return;
        if (settings.embedSidebar === false) return stopMountObserver();
        const hostOk = host && host.isConnected && host.getBoundingClientRect().width >= 200;
        if (isEmbedded && hostOk) return;
        if (findSidebarSlot()) render();
      });
    });
    mountObserver.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => {
      if (handle && acct && settings && isPanelAllowed()) {
        const hostOk = host && host.isConnected && host.getBoundingClientRect().width >= 200;
        if (!hostOk) render();
      }
      stopMountObserver();
    }, 8000);
  }

  function stopMountObserver() {
    if (!mountObserver) return;
    mountObserver.disconnect();
    mountObserver = null;
  }

  /*
   * X 右侧栏结构：sidebarColumn > … > 粘性容器(position:sticky，X 用 JS 把 top 设成负值，
   * 让整列滚到底部对齐后停住) > 卡片栈。搜索框是卡片栈里 position:fixed 的第一项，后面跟一个等高占位块。
   * 面板如果夹在卡片中间，就会随整列被推出可视区、或滑到搜索框底下被盖住。
   * 所以把面板放在搜索框占位块之后（卡片栈第一张卡片位置），并用 position:sticky 吸附在搜索框下方，
   * X 原生卡片滚动时从面板下方经过，面板始终在最上层可见。
   */
  function findSearchBar(col) {
    const form = col.querySelector('form[role="search"]') || col.querySelector('[data-testid="SearchBox_Search_Input"]');
    if (!form) return null;
    let el = form;
    while (el && el !== col) {
      const pos = getComputedStyle(el).position;
      if (pos === 'fixed') return el;
      if (pos === 'sticky') {
        const r = el.getBoundingClientRect();
        if (r.height >= 24 && r.height <= 120) return el;
      }
      el = el.parentElement;
    }
    // x-web 中搜索框可能为普通流式块（不固定），沿父链找 col 内与其它卡片同级的搜索栏容器
    let candidate = null;
    el = form;
    while (el && el !== col) {
      const p = el.parentElement;
      if (p && p.children.length >= 2 && p.getBoundingClientRect().width >= 240) {
        const r = el.getBoundingClientRect();
        if (r.height >= 24 && r.height <= 120) candidate = el;
      }
      el = p;
    }
    return candidate;
  }

  function findSidebarColumn() {
    const byTestId = document.querySelector('[data-testid="sidebarColumn"]');
    if (byTestId) return byTestId;
    if (typeof window === 'undefined' || window.innerWidth < 980) return null;
    const primary = document.querySelector('[data-testid="primaryColumn"]');
    const header = document.querySelector('header');
    const seeds = [...document.querySelectorAll('aside, [role="complementary"], form[role="search"], [data-testid="SearchBox_Search_Input"]')];
    for (const seed of seeds) {
      if ((header && header.contains(seed)) || (primary && primary.contains(seed))) continue;
      if (seed.closest && seed.closest('nav')) continue;
      const seedMain = seed.closest && seed.closest('main');
      if (seedMain && seedMain.getBoundingClientRect().width <= 760) continue;
      let el = seed;
      let best = null;
      while (el && el.tagName !== 'MAIN' && el !== document.body && el !== document.documentElement) {
        const r = el.getBoundingClientRect();
        if (r.width >= 260 && r.width <= 480 && r.left >= window.innerWidth * 0.5) {
          best = el;
        }
        el = el.parentElement;
      }
      if (best) return best;
    }
    return null;
  }

  const EMBED_GAP = 12;
  function embedTop() {
    const col = findSidebarColumn();
    const bar = col && findSearchBar(col);
    const pos = bar ? getComputedStyle(bar).position : '';
    const pinned = pos === 'fixed' || pos === 'sticky';
    const rawBottom = pinned && bar ? bar.getBoundingClientRect().bottom : 0;
    const bottom = rawBottom > 0 && rawBottom <= 160 ? rawBottom : 0;
    return Math.round(bottom) + EMBED_GAP;
  }

  /* 吸附位置与最大高度：随搜索框高度、窗口高度变化 */
  function applyEmbedMetrics() {
    if (!host || !isEmbedded) return;
    const top = embedTop();
    const maxH = Math.max(240, window.innerHeight - top - 16);
    if (host.style.top !== top + 'px') host.style.top = top + 'px';
    if (host.style.getPropertyValue('--xp-max-h') !== maxH + 'px') host.style.setProperty('--xp-max-h', maxH + 'px');
  }

  function findSidebarSlot() {
    const col = findSidebarColumn();
    if (!col || !col.isConnected) return null;
    const colRect = col.getBoundingClientRect();
    if (colRect.width < 260) return null;

    // 首选：搜索框（及其占位块）正下方
    const bar = findSearchBar(col);
    if (bar && bar.parentElement && bar.parentElement.getBoundingClientRect().width >= 240) {
      let after = bar;
      const next = bar.nextElementSibling;
      if (next && next !== host && next.children.length === 0) after = next; // 搜索框的占位块
      return { container: bar.parentElement, after };
    }

    // 优先定位 sidebarColumn 内带 position:sticky 的滚动跟随容器，保证随右侧栏一起跟随滚动
    const stickyRoot = [...col.querySelectorAll('div')].find((d) => {
      const pos = getComputedStyle(d).position;
      return pos === 'sticky' && d.getBoundingClientRect().width >= 240;
    }) || col;

    // 只匹配顶层卡片（aside / section / article），避免误匹配卡片内部的 UserCell/trend
    const cards = stickyRoot.querySelectorAll('aside, section, article');
    let firstCard = null;
    for (const c of cards) {
      if (c !== col && c.getBoundingClientRect().width >= 200) {
        firstCard = c;
        break;
      }
    }
    if (firstCard) {
      // 在 stickyRoot 内部向上找到卡片所在的纵向 flex 列表，把面板插在第一张卡片正上方（搜索框下方）
      let best = null;
      let el = firstCard;
      while (el && el.parentElement && el.parentElement !== col) {
        const p = el.parentElement;
        if (stickyRoot !== col && !stickyRoot.contains(p)) break;
        if (p.children.length >= 2) {
          const cs = getComputedStyle(p);
          if (cs.display === 'flex' && cs.flexDirection === 'column' && p.getBoundingClientRect().width >= 240) {
            best = { container: p, before: el };
          }
        }
        el = p;
      }
      if (best) return best;
      if (firstCard.parentElement && firstCard.parentElement.getBoundingClientRect().width >= 240) {
        return { container: firstCard.parentElement, before: firstCard };
      }
    }

    // x-web 兜底：当 <aside> 内卡片均为纯 div 时，定位纵向容器并在搜索栏后（或首张卡片前）插入
    const stack = [stickyRoot, ...stickyRoot.querySelectorAll('div')].find((d) => {
      if (d === host) return false;
      const cs = getComputedStyle(d);
      if (cs.display !== 'flex' || cs.flexDirection !== 'column') return false;
      if (d.getBoundingClientRect().width < 240) return false;
      return [...d.children].some((ch) => ch !== host && ch.getBoundingClientRect().height >= 24);
    }) || stickyRoot;
    const firstChild = [...stack.children].find((ch) => ch !== host && ch.getBoundingClientRect().height >= 24 && ch.getBoundingClientRect().width >= 200);
    if (!firstChild) return null;
    if (firstChild.querySelector && firstChild.querySelector('form[role="search"], [data-testid="SearchBox_Search_Input"], input[type="search"]')) {
      return { container: stack, after: firstChild };
    }
    return { container: stack, before: firstChild };
  }

  function shouldShowOnboardModal() {
    if (!document.body || !acct || !settings || ui.dismissOnboard || ui.showSettings) return false;
    if (!isPanelAllowed()) return false;
    if (acct.analyticsLocked) return false;
    if (ANALYTICS_PATH.test(location.pathname) || CREATOR_PATH.test(location.pathname)) return false;
    const hasOcr = !!(acct.ocr && acct.ocr.status && acct.ocr.status !== 'unknown');
    const hasOverview = acct.daily && Object.keys(acct.daily).length > 0;
    const hasContentSynced = !!(acct.posts && acct.posts.length > 0) || !!(acct.updated && acct.updated.content > 0);
    return !hasOcr && !hasOverview && !hasContentSynced;
  }

  function setScrollLock(locked) {
    if (locked === scrollLocked) return;
    const html = document.documentElement;
    const body = document.body;
    if (locked) {
      prevOverflow = {
        html: html ? html.style.overflow : '',
        body: body ? body.style.overflow : '',
      };
      if (html) html.style.overflow = 'hidden';
      if (body) body.style.overflow = 'hidden';
      scrollLocked = true;
    } else {
      if (html) html.style.overflow = prevOverflow ? prevOverflow.html : '';
      if (body) body.style.overflow = prevOverflow ? prevOverflow.body : '';
      prevOverflow = null;
      scrollLocked = false;
    }
  }

  function syncScrollLock() {
    const locked = !!ui.onboardModal || (!!ui.celebrateModal && !ui.showSettings) || !!ui.exposureModal || !!(ui.replyGuard && (ui.replyGuard.modalOpen || ui.replyGuard.settingsModalOpen));
    setScrollLock(locked);
  }

  function syncMount() {
    if (!host) return;
    const onboard = shouldShowOnboardModal();
    ui.onboardModal = onboard;
    const modal = onboard || (!!ui.celebrateModal && !ui.showSettings);
    syncScrollLock();
    if (modal) {
      hideSpotlight();
      if (host.parentElement !== document.documentElement && document.documentElement) {
        hideTip();
        document.documentElement.appendChild(host);
      }
      isEmbedded = false;
      isModalHost = true;
      host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483000;';
      if (shadow) {
        const wrap = shadow.querySelector('.wrap');
        if (wrap) wrap.classList.remove('embedded');
      }
      return;
    }

    const wantEmbed = settings ? settings.embedSidebar !== false : true;

    // 已稳定嵌入在可见的 sidebarColumn 内时保持原位，避免滚动导致卡片虚拟化时误跳回浮层
    if (wantEmbed && isEmbedded && host.isConnected) {
      const col = findSidebarColumn();
      if (col && col.contains(host) && col.getBoundingClientRect().width >= 260) {
        // 搜索框后出现时（先挂在了备用位置），仍需挪到搜索框正下方
        const bar = findSearchBar(col);
        const prev = host.previousElementSibling;
        const atTop = !bar || prev === bar || (prev && prev.previousElementSibling === bar && prev.children.length === 0);
        if (atTop) {
          applyEmbedMetrics();
          return;
        }
      }
    }

    const slot = wantEmbed ? findSidebarSlot() : null;
    if (slot) {
      const needMove = host.parentElement !== slot.container || !host.isConnected ||
        (slot.after && host.previousElementSibling !== slot.after);
      if (needMove) {
        hideTip();
        if (slot.after && slot.after.parentElement === slot.container) {
          slot.container.insertBefore(host, slot.after.nextSibling);
        } else if (slot.before && slot.before.parentElement === slot.container) {
          slot.container.insertBefore(host, slot.before);
        } else {
          slot.container.prepend(host);
        }
      }
      if (!isEmbedded || isModalHost || needMove) {
        isEmbedded = true;
        isModalHost = false;
        // sticky + z-index:1：吸附在搜索框下方，盖在 X 原生卡片之上；搜索框(z-index:2)及其下拉仍在面板之上
        host.style.cssText = 'all:initial;display:block;position:sticky;z-index:1;width:100%;margin:0 0 16px 0;box-sizing:border-box;';
        if (shadow) {
          const wrap = shadow.querySelector('.wrap');
          if (wrap) wrap.classList.add('embedded');
        }
      }
      applyEmbedMetrics();
    } else {
      // 嵌入模式下页面刚加载前 2.5 秒等待右侧栏出现，避免先在右下角闪烁
      if (wantEmbed && !isNoSidebarRoute() && Date.now() - bootAt < 2500) {
        startMountObserver();
        return;
      }
      const needMove = host.parentElement !== document.documentElement || !host.isConnected;
      if (needMove && document.documentElement) {
        hideTip();
        document.documentElement.appendChild(host);
      }
      const wasModal = isModalHost;
      isModalHost = false;
      if (isEmbedded || wasModal || needMove) {
        isEmbedded = false;
        host.style.cssText = 'all:initial;position:fixed;z-index:2147483000;right:96px;bottom:20px;';
        applyPos();
        if (shadow) {
          const wrap = shadow.querySelector('.wrap');
          if (wrap) wrap.classList.remove('embedded');
        }
      }
    }
  }

  const AUTO_HIDE_SCROLL_SEL = [
    '.content', '.ob-modal > .ob', '.celeb-modal > .celeb-body', '.exp-list', '.rg-list', '.rg-set-body',
    '.bm-preset-grid', '.cp-voice-strip', '.cp-carousel', '.cp-text', '.cp-bd-cards', '.cp-scroll',
    '.celeb-textarea', '.bm-pack-inp', '.bm-style-inp', '.cp-idea-inp', '.set-textarea', '.cp-persona-inp', '.rg-draft-inp',
  ].join(', ');
  function bindAutoHideScrollbars(root, delayMs = 1100) {
    if (!root || typeof root.addEventListener !== 'function') return;
    const timers = new WeakMap();
    const reveal = (el) => {
      if (!el || !el.classList) return;
      el.classList.add('xp-scrolling');
      const prev = timers.get(el);
      if (prev) clearTimeout(prev);
      timers.set(el, setTimeout(() => {
        timers.delete(el);
        el.classList.remove('xp-scrolling');
      }, delayMs));
    };
    root.addEventListener('scroll', (ev) => {
      const el = ev && ev.target;
      if (el && el.nodeType === 1) reveal(el);
    }, true);
    root.addEventListener('wheel', (ev) => {
      let cur = ev && ev.target;
      while (cur && cur.nodeType === 1) {
        if (cur.matches && cur.matches(AUTO_HIDE_SCROLL_SEL)) {
          const canY = cur.scrollHeight > cur.clientHeight + 1;
          const canX = cur.scrollWidth > cur.clientWidth + 1;
          if (canY || canX) {
            reveal(cur);
            return;
          }
        }
        cur = cur.parentElement;
      }
    }, { passive: true });
  }

  function ensureHost() {
    if (!host) {
      host = document.createElement('div');
      host.id = 'xguru-root';
      host.style.cssText = 'all:initial;position:fixed;z-index:2147483000;right:96px;bottom:20px;';
      shadow = host.attachShadow({ mode: 'open' });
      shadow.innerHTML = `<style>${window.XP.styles}</style><div class="wrap"></div>`;
      shadow.addEventListener('click', onClick);
      shadow.addEventListener('error', (ev) => {
        const el = ev && ev.target;
        if (el && el.tagName === 'IMG' && el.classList && el.classList.contains('preset-ava-img')) {
          el.remove();
        }
      }, true);
      shadow.addEventListener('mouseover', onTipOver);
      shadow.addEventListener('mouseout', onTipOut);
      shadow.addEventListener('focusin', onTipOver);
      shadow.addEventListener('focusout', onTipOut);
      shadow.addEventListener('scroll', () => {
        hideTip();
        scheduleSpotlight();
      }, true);
      bindAutoHideScrollbars(shadow);
      shadow.addEventListener('wheel', (ev) => {
        const sc = ev.target && ev.target.closest && ev.target.closest('.chart-scroll, .bm-preset-grid, .cp-voice-strip, .cp-tpl-voice-row');
        if (!sc || sc.scrollWidth <= sc.clientWidth) return;
        if (Math.abs(ev.deltaY) <= Math.abs(ev.deltaX)) return;
        const prev = sc.scrollLeft;
        sc.scrollLeft += ev.deltaY;
        if (sc.scrollLeft !== prev) {
          ev.preventDefault();
          hideTip();
        }
      }, { passive: false });
      shadow.addEventListener('mousedown', onDragStart);
      shadow.addEventListener('input', (ev) => {
        if (ev.target && ev.target.dataset && ev.target.dataset.celebPersona) {
          ui.celebratePersonaDraft = ev.target.value;
          return;
        }
        if (ev.target && ev.target.dataset && ev.target.dataset.tzSearch) {
          filterTimezonePicker(shadow, ev.target.value);
          return;
        }
        if (onOppInput(ev.target)) return;
        if (ev.target && ev.target.dataset && ev.target.dataset.rp) {
          ui.radarSmart.draft[ev.target.dataset.rp] = ev.target.value;
          return;
        }
        handleCopilotInput(shadow, ev.target);
      });
      shadow.addEventListener('change', (ev) => {
        const cb = ev.target;
        if (!cb || !cb.dataset) return;
        const key = cb.dataset.setBool;
        if (key !== 'copilotAutoPeek' && key !== 'replyGuardAutoPeek') return;
        cb.dataset.changed = '1';
        const row = cb.closest('.set-toggle-row');
        const hint = row && row.querySelector(key === 'replyGuardAutoPeek' ? '[data-rg-hint]' : '[data-peek-hint]');
        if (hint) {
          hint.classList.remove('muted');
          hint.textContent = key === 'replyGuardAutoPeek'
            ? (cb.checked
              ? V.L('发现未回复新评论时批量起草并提醒审查', 'Scan unreplied comments & prepare batch drafts')
              : V.L('已关闭自动巡检，仍可从顶栏随时手动开启审查', 'Auto-scan off — still available from the header button'))
            : (cb.checked
              ? V.L('发现高匹配热点时主动探头递稿', 'Pop up with drafts on matching hot posts')
              : V.L('已关闭自动弹出，仍可从热点或推文旁打开', 'Auto-pop off — still available from Hot or tweets'));
        }
      });
      shadow.addEventListener('keydown', (ev) => {
        const t = ev.target;
        if (t && t.dataset && t.dataset.tzSearch) {
          if (ev.key === 'Escape') {
            ev.preventDefault();
            closeTimezonePicker(shadow);
            return;
          }
          if (ev.key === 'Enter') {
            ev.preventDefault();
            const firstOpt = shadow.querySelector('.tz-opt:not(.hidden)');
            if (firstOpt) firstOpt.click();
            return;
          }
        }
        if (ev.key === 'Enter' && t && t.dataset && t.dataset.rgBlInp) {
          ev.preventDefault();
          const btn = shadow.querySelector('[data-act="rg-bl-add"]');
          if (btn) btn.click();
          return;
        }
        if (ev.key === 'Enter' && t && t.dataset && t.dataset.bmInput) {
          ev.preventDefault();
          const btn = shadow.querySelector('[data-act="bm-add-submit"]');
          if (btn) btn.click();
          return;
        }
        if (onOppKey(ev)) return;
        if (onQuickVoiceKey(ev, shadow)) return;
        if ((ev.key === 'Enter' || ev.key === ' ') && t && t.getAttribute && t.getAttribute('role') === 'button' && t.dataset.act) {
          ev.preventDefault();
          t.click();
        }
      });
    }
    syncMount();
  }

  function isFloatingHost() {
    return !!(host && shadow && !isEmbedded && !isModalHost);
  }

  function measureFloatingSize() {
    const wrap = shadow && shadow.querySelector('.wrap');
    const target = (wrap && wrap.firstElementChild) || host;
    if (!target) return { width: 0, height: 0 };
    const r = target.getBoundingClientRect();
    return {
      width: r.width || target.offsetWidth || 0,
      height: r.height || target.offsetHeight || 0,
    };
  }

  function applyPos(overridePos) {
    if (!isFloatingHost()) return null;
    const desired = overridePos || (settings && settings.pos) || null;
    const clamped = V.clampFloatingPos(
      desired,
      measureFloatingSize(),
      { width: window.innerWidth, height: window.innerHeight },
      8
    );
    // 默认放在 X 右下角悬浮按钮（Grok、私信）的左侧，避免遮挡；仅修正显示坐标，不覆写用户偏好
    host.style.right = clamped.right + 'px';
    host.style.bottom = clamped.bottom + 'px';
    return clamped;
  }

  let raf = 0;
  function renderSoon() {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      render();
    });
  }

  function render() {
    syncFeedWriteButtons();
    syncFeedVelocityBadges();
    if (!handle || !acct || !settings) {
      if (ui.copilot && ui.copilot.open) renderCopilotPortal();
      return;
    }
    if (!isPanelAllowed()) {
      hidePanelUi(true);
      return;
    }
    if (!appReady()) return void waitAppReady();
    ui.onSetupPage = OCR_PATH.test(location.pathname) || ANALYTICS_PATH.test(location.pathname);
    ensureHost();
    if (!host) return;
    const wrap = shadow.querySelector('.wrap');
    wrap.className = 'wrap' + (isDark() ? ' dark' : '') + (isEmbedded ? ' embedded' : '');
    const model = V.buildModel(acct, settings, Date.now());
    // 输入框、文本域或下拉框聚焦时不重绘，避免打断输入
    const activeEl = shadow.activeElement;
    const activeTag = activeEl && activeEl.tagName;
    if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return;
    const html = V.render(model, Object.assign({}, ui, { copilotInPortal: true }));
    if (html === lastHtml) {
      if (isFloatingHost()) applyPos();
      if (ui.exposureModal) renderExposureModal(model);
      renderCopilotPortal(model);
      scheduleSpotlight();
      return;
    }
    lastHtml = html;
    // 重绘会重建面板内部的滚动区，先记下滚动位置再还原，切换 Tab / 筛选时停在原处
    const oldContent = wrap.querySelector('.content');
    const keepTop = oldContent ? oldContent.scrollTop : 0;
    const pageY = window.scrollY;
    hideTip();
    const refocus = keepOppFocus(shadow);
    const isModalWrapNow = Boolean(wrap.firstElementChild && wrap.firstElementChild.classList && wrap.firstElementChild.classList.contains('ob-backdrop'));
    const isModalNext = /^\s*<div[^>]*\bclass="[^"]*\bob-backdrop\b/.test(html);
    if (isModalWrapNow && isModalNext && typeof V.patchOverlayShell === 'function') {
      V.patchOverlayShell(wrap, html, {
        rootShadow: shadow,
        scrollSelectors: ['.ob', '.celeb-body'],
        preserveInputSelector: '[data-celeb-persona]',
      });
    } else {
      wrap.__xpOverlayHtml = '';
      wrap.innerHTML = html;
    }
    if (isFloatingHost()) applyPos();
    const newContent = wrap.querySelector('.content');
    if (newContent && keepTop) newContent.scrollTop = keepTop;
    if (window.scrollY !== pageY) window.scrollTo(window.scrollX, pageY);
    refocus();
    if (ui.exposureModal) renderExposureModal(model);
    if (ui.replyGuard && (ui.replyGuard.modalOpen || ui.replyGuard.settingsModalOpen)) renderRgModalPortal(model);
    renderCopilotPortal(model);
    scheduleSpotlight();
  }

  /* ---------- 蓝V小精灵探头递稿顶层 Portal（脱离 X 侧栏层叠上下文） ---------- */
  function selectCopilotDraft(rootShadow, idx, scrollCard) {
    if (!ui.copilot) return false;
    const n = Number(idx);
    const list = Array.isArray(ui.copilot.drafts) ? ui.copilot.drafts : [];
    const targetIdx = list.length ? Math.max(0, Math.min(list.length - 1, Number.isFinite(n) ? n : 0)) : 0;
    ui.copilot.draftIdx = targetIdx;
    if (list[targetIdx] != null) ui.copilot.text = list[targetIdx];
    const scope = rootShadow || copilotShadow || shadow;
    const bubble = scope && scope.querySelector('.cp-bubble');
    if (bubble) {
      const cards = bubble.querySelectorAll('.cp-draft-card');
      cards.forEach((c, i) => {
        const on = i === targetIdx;
        c.classList.toggle('on', on);
        const pickEl = c.querySelector('.cp-dc-pick');
        if (pickEl) pickEl.textContent = on ? V.L('✓ 已选中', '✓ Selected') : V.L('点击选中', 'Select');
      });
      /* 圆点（上游）与 X Creator OS 的方向分页 */
      bubble.querySelectorAll('.cp-dot, .cp-angle-tab').forEach((d, i) => {
        const on = i === targetIdx;
        d.classList.toggle('on', on);
        d.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      const fillBtn = bubble.querySelector('[data-act="copilot-fill"]');
      if (fillBtn) fillBtn.disabled = !String(ui.copilot.text || '').trim() || ui.copilot.loading || Boolean(researchBlock(ui.copilot, ui.copilot.text));
      syncOppLive(scope, true);
      if (scrollCard && cards[targetIdx] && typeof cards[targetIdx].scrollIntoView === 'function') {
        const car = cards[targetIdx].parentElement;
        const isStack = Boolean(car && car.classList && car.classList.contains('stack'));
        /* 方向分页（X Creator OS）：卡片就在分页下方原地切换，不滚动 */
        const isTabbed = Boolean(car && car.classList && car.classList.contains('tabbed'));
        if (isTabbed) {
          /* 不滚动 */
        } else if (!isStack) {
          cards[targetIdx].scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });
        } else if (car.scrollHeight > car.clientHeight) {
          cards[targetIdx].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }
      scheduleDraftSave();
      if (scope === copilotShadow && V.renderCopilotParts && acct && settings) {
        const nextParts = V.renderCopilotParts(V.buildModel(acct, settings, Date.now()), ui);
        if (nextParts) copilotLastMain = nextParts.mainHtml;
      }
    }
    return true;
  }

  /** 选题研究的输入框：改内存，不重绘；下拉框与回车会失去焦点，记下来重绘后放回去 */
  function onOppInput(t) {
    if (!t || !t.dataset || !(t.dataset.oppField || t.dataset.oppDo)) return false;
    if (t.dataset.oppDo) oppFocus = t.dataset.oppKey || '';
    oppCall('onInput', t);
    return true;
  }

  function onOppKey(ev) {
    const t = ev.target;
    if (!t || !t.dataset || !t.dataset.oppEnter || ev.key !== 'Enter' || ev.isComposing) return false;
    oppFocus = t.dataset.oppKey || '';
    return Boolean(oppCall('onKey', ev));
  }

  function handleCopilotInput(rootShadow, t) {
    if (!t || !t.classList || !ui.copilot) return;
    if (onOppInput(t)) return;
    if (t.dataset && t.dataset.seqField) {
      sequelCall('onInput', t, rootShadow);
      return;
    }
    if (t.classList.contains('cp-text')) {
      const rawIdx = t.dataset && t.dataset.draftIdx != null ? Number(t.dataset.draftIdx) : ui.copilot.draftIdx;
      const idx = Number.isFinite(rawIdx) ? rawIdx : 0;
      if (Array.isArray(ui.copilot.drafts)) ui.copilot.drafts[idx] = t.value;
      if (ui.copilot.draftIdx !== idx) selectCopilotDraft(rootShadow, idx, false);
      ui.copilot.text = t.value;
      ui.copilot.userEdited = true;
      ui.copilot.filledAt = 0;
      ui.copilot.draftClosed = false;
      scheduleDraftSave();
      const fillBtn = rootShadow.querySelector('[data-act="copilot-fill"]');
      if (fillBtn) fillBtn.disabled = !t.value.trim() || ui.copilot.loading || Boolean(researchBlock(ui.copilot, t.value));
      syncOppLive(rootShadow);
    } else if (t.classList.contains('cp-topic-inp')) {
      ui.copilot.topic = t.value;
      const clrBtn = rootShadow.querySelector('.cp-topic-clr');
      if (clrBtn) clrBtn.style.display = t.value.trim() ? '' : 'none';
      if (ui.copilot.fromBreakdown || ui.copilot.freeWrite) {
        const startBtn = rootShadow.querySelector('[data-act="copilot-start"]');
        if (startBtn) startBtn.disabled = !t.value.trim();
      }
      if (ui.copilot.generatedTemplateId) {
        if (isPanelAllowed() && handle && acct && settings) renderSoon();
        else renderCopilotPortal();
      }
      syncOppLive(rootShadow);
    } else if (t.classList.contains('cp-idea-inp')) {
      ui.copilot.idea = t.value;
      const clrBtn = rootShadow.querySelector('.cp-idea-clr');
      if (clrBtn) clrBtn.style.display = t.value.trim() ? '' : 'none';
      if (ui.copilot.generatedTemplateId) {
        if (isPanelAllowed() && handle && acct && settings) renderSoon();
        else renderCopilotPortal();
      }
      syncOppLive(rootShadow);
    } else if (t.classList.contains('cp-persona-inp')) {
      ui.copilot.personaDraft = t.value;
      const cnt = rootShadow.querySelector('.cp-p-cnt');
      const maxLen = C && C.MAX_PERSONA_LEN ? C.MAX_PERSONA_LEN : 2000;
      if (cnt) cnt.textContent = `${t.value.length}/${maxLen}`;
    } else if (t.classList.contains('cp-coarse-rev-inp')) {
      if (ui.copilot.coarse) ui.copilot.coarse.revInput = t.value;
      const revBtn = rootShadow.querySelector('[data-act="coarse-revise"][data-v="custom"]');
      if (revBtn) revBtn.disabled = !t.value.trim() || ui.copilot.loading;
    } else if (t.classList.contains('cp-quick-voice-inp')) {
      onQuickVoiceInput(rootShadow, t);
    } else if (t.classList.contains('bm-style-inp')) {
      ui.bmStyleDraft = t.value;
      const cnt = rootShadow.querySelector('.bm-sc-cnt');
      const maxLen = B && B.MAX_STYLE_CARD_LEN ? B.MAX_STYLE_CARD_LEN : 800;
      if (cnt) cnt.textContent = `${t.value.length}/${maxLen}`;
    } else if (t.classList.contains('bm-pack-inp')) {
      ui.bmPackInput = t.value;
      ui.bmPackNotice = '';
      const prevWrap = rootShadow.querySelector('.bm-pack-prev-wrap');
      if (prevWrap && V && typeof V.renderPackImportPreview === 'function') {
        if (settings) V.setLang(V.resolveLang(settings.lang));
        const bms = (acct && acct.benchmarks && Array.isArray(acct.benchmarks.list)) ? acct.benchmarks.list : [];
        prevWrap.innerHTML = V.renderPackImportPreview(bms, ui);
      }
    }
  }

  let copilotPortal = null;
  let copilotShadow = null;
  let copilotWrap = null;
  let copilotLastHead = '';
  let copilotLastIdea = '';
  let copilotLastPersona = '';
  let copilotLastMain = '';
  let copilotLastCastCard = '';
  let copilotPosRaf = 0;
  let stopCopilotWaves = null;
  let copilotWavesEl = null;
  let copilotWavesDark = null;

  function stopLoadingEffect() {
    if (stopCopilotWaves) {
      stopCopilotWaves();
      stopCopilotWaves = null;
    }
    copilotWavesEl = null;
    copilotWavesDark = null;
  }

  function syncCopilotWaves() {
    const el = copilotWrap && copilotPortal && copilotPortal.style.display !== 'none'
      ? copilotWrap.querySelector('.cp-loading')
      : null;
    if (!el) {
      stopLoadingEffect();
      return;
    }
    const dark = true;
    if (el === copilotWavesEl && dark === copilotWavesDark) return;
    stopLoadingEffect();
    const fn = window.XP.share && typeof window.XP.share.startLoadingWaves === 'function'
      ? window.XP.share.startLoadingWaves
      : null;
    if (!fn) return;
    copilotWavesEl = el;
    copilotWavesDark = dark;
    stopCopilotWaves = fn(el, dark);
  }

  function syncCopilotMascot() {
    const bubble = copilotWrap && copilotPortal && copilotPortal.style.display !== 'none'
      ? copilotWrap.querySelector('.cp-bubble')
      : null;
    const mascot = bubble && bubble.querySelector('.cp-mascot');
    if (!bubble || !mascot) return;
    const card = bubble.querySelector('.cp-cast-card');
    const hasVoice = Boolean(card && card.dataset.hasVoice === '1' && card.firstElementChild);
    const bRect = bubble.getBoundingClientRect();
    const bubbleW = bubble.offsetWidth || bRect.width;
    const bubbleH = bubble.offsetHeight || bRect.height;
    const scaleX = (bubbleW > 0 && bRect.width > 0) ? (bRect.width / bubbleW) : 1;
    const scaleY = (bubbleH > 0 && bRect.height > 0) ? (bRect.height / bubbleH) : 1;
    if (card && hasVoice && bubbleW > 0) {
      const activeChip = bubble.querySelector('.cp-v-chip.on:not([data-v=""])') || bubble.querySelector('.cp-v-chip.on');
      if (activeChip) {
        const cRect = activeChip.getBoundingClientRect();
        if (cRect.width > 0) {
          const cCenterX = ((cRect.left - bRect.left) + cRect.width / 2) / scaleX;
          const cCenterY = ((cRect.top - bRect.top) + cRect.height / 2) / scaleY;
          card.style.setProperty('--cp-card-home-x', `${Math.round(cCenterX - 28)}px`);
          card.style.setProperty('--cp-card-home-y', `${Math.round(cCenterY - 35)}px`);
        }
      }
    }
    const loading = bubble.querySelector('.cp-loading');
    if (loading) {
      const lRect = loading.getBoundingClientRect();
      if (bubbleW > 0 && lRect.width > 0) {
        // MASCOT_CLOUD_SVG viewBox="0 0 88 80" (66x60) 的云朵主体中心在 x=48（66*48/88=36px），而非 33px
        const homeX = bubbleW - 40 - 66 + 36;
        const homeY = -44 + 30;
        const centerX = ((lRect.left - bRect.left) + lRect.width / 2) / scaleX;
        const loadTop = (lRect.top - bRect.top) / scaleY;
        const loadH = lRect.height / scaleY;
        const copyEl = loading.querySelector('.ld-copy');
        const copyRect = copyEl ? copyEl.getBoundingClientRect() : null;
        const copyTop = (copyRect && copyRect.height > 0) ? ((copyRect.top - bRect.top) / scaleY) : 0;
        const stageY = copyTop > 0
          ? (copyTop - (hasVoice ? 35 : 30))
          : (loadTop + Math.min(86, Math.max(66, loadH * 0.44)));
        const targetX = hasVoice ? (centerX + 26) : centerX;
        mascot.style.setProperty('--cp-cast-x', `${Math.round(targetX - homeX)}px`);
        mascot.style.setProperty('--cp-cast-y', `${Math.round(stageY - homeY)}px`);
        if (card && hasVoice) {
          card.style.setProperty('--cp-card-cast-x', `${Math.round(centerX - 38 - 28)}px`);
          card.style.setProperty('--cp-card-cast-y', `${Math.round(stageY - 37)}px`);
          if (!card.classList.contains('casting')) void card.offsetWidth;
        }
      }
      bubble.classList.add('is-casting');
      bubble.classList.toggle('has-voice-cast', hasVoice);
      mascot.classList.add('casting');
      if (card) card.classList.toggle('casting', hasVoice);
    } else {
      bubble.classList.remove('is-casting', 'has-voice-cast');
      mascot.classList.remove('casting');
      if (card) card.classList.remove('casting');
    }
  }

  function ensureCopilotPortal() {
    if (copilotWrap) {
      if (copilotPortal && copilotPortal.parentElement !== document.documentElement && document.documentElement) {
        document.documentElement.appendChild(copilotPortal);
      }
      return copilotWrap;
    }
    if (!document.documentElement) return null;
    copilotPortal = document.createElement('div');
    copilotPortal.id = 'xguru-copilot';
    copilotPortal.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483400;pointer-events:none;display:none;';
    copilotShadow = copilotPortal.attachShadow({ mode: 'open' });
    const styleEl = document.createElement('style');
    styleEl.textContent = (window.XP && window.XP.styles) || (shadow && shadow.querySelector('style') && shadow.querySelector('style').textContent) || '';
    copilotShadow.appendChild(styleEl);
    copilotWrap = document.createElement('div');
    copilotWrap.className = 'wrap cp-portal-wrap';
    copilotShadow.addEventListener('click', onClick);
    copilotShadow.addEventListener('input', (ev) => {
      handleCopilotInput(copilotShadow, ev.target);
    });
    const stopHotkeys = (ev) => {
      const t = ev.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') && ev.key !== 'Escape') {
        ev.stopPropagation();
      }
    };
    copilotShadow.addEventListener('keydown', (ev) => {
      stopHotkeys(ev);
      const t = ev.target;
      if (onOppKey(ev)) return;
      if (t && t.dataset && t.dataset.seqField) {
        sequelCall('onKey', ev, copilotShadow);
      } else if (t && t.classList && t.classList.contains('cp-topic-inp') && !ev.isComposing && ev.key === 'Enter') {
        ev.preventDefault();
        if (t.value.trim()) generateCopilotDraft(false);
      } else if (t && t.classList && t.classList.contains('cp-idea-inp') && (ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') {
        ev.preventDefault();
        generateCopilotDraft(false);
      } else if (t && t.classList && t.classList.contains('cp-coarse-rev-inp') && !ev.isComposing && ev.key === 'Enter') {
        ev.preventDefault();
        const btn = copilotShadow.querySelector('[data-act="coarse-revise"][data-v="custom"]');
        if (btn && !btn.disabled) btn.click();
      } else {
        onQuickVoiceKey(ev, copilotShadow);
      }
    });
    copilotShadow.addEventListener('mousedown', keepQuickVoiceFocus);
    copilotShadow.addEventListener('wheel', (ev) => {
      const sc = ev.target && ev.target.closest && ev.target.closest('.cp-voice-strip, .cp-tpl-voice-row');
      if (!sc || sc.scrollWidth <= sc.clientWidth) return;
      if (Math.abs(ev.deltaY) <= Math.abs(ev.deltaX)) return;
      const prev = sc.scrollLeft;
      sc.scrollLeft += ev.deltaY;
      if (sc.scrollLeft !== prev) ev.preventDefault();
    }, { passive: false });
    bindAutoHideScrollbars(copilotShadow);
    copilotShadow.addEventListener('keypress', stopHotkeys);
    copilotShadow.addEventListener('keyup', stopHotkeys);
    copilotShadow.addEventListener('focusin', (ev) => {
      const t = ev.target;
      if (t && t.classList && t.classList.contains('cp-text') && t.dataset && t.dataset.draftIdx != null) {
        const idx = Number(t.dataset.draftIdx);
        /* 点进某条草稿也算用户自己选过：生成完成时不再自动切到推荐的那条 */
        if (Number.isFinite(idx) && ui.copilot) ui.copilot.userPicked = true;
        if (Number.isFinite(idx) && ui.copilot && ui.copilot.draftIdx !== idx) {
          selectCopilotDraft(copilotShadow, idx, false);
        }
      }
    });
    copilotWrap.addEventListener('transitionend', (ev) => {
      if (ev.target && ev.target.classList && ev.target.classList.contains('cp-persona-collapse')) {
        scheduleCopilotPos();
      }
    });
    copilotShadow.appendChild(copilotWrap);
    document.documentElement.appendChild(copilotPortal);
    return copilotWrap;
  }

  function hideCopilotPortal() {
    stopLoadingEffect();
    if (copilotPortal) copilotPortal.style.display = 'none';
    if (copilotWrap) {
      if (V && typeof V.resetOverlayShell === 'function') V.resetOverlayShell(copilotWrap);
      else copilotWrap.innerHTML = '';
    }
    copilotLastHead = '';
    copilotLastIdea = '';
    copilotLastPersona = '';
    copilotLastMain = '';
    copilotLastCastCard = '';
  }

  function positionCopilotPortal() {
    if (!copilotWrap || !copilotPortal || copilotPortal.style.display === 'none') return;
    const bubble = copilotWrap.querySelector('.cp-bubble');
    if (!bubble) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const bubbleW = Math.min(328, Math.max(240, vw - 24));
    const bubbleH = bubble.offsetHeight || 280;
    const hostRect = host && host.isConnected ? host.getBoundingClientRect() : null;
    if (hostRect && hostRect.width > 0 && hostRect.left >= bubbleW + 20) {
      const top = Math.round(Math.max(56, Math.min(vh - bubbleH - 16, hostRect.top + 88)));
      bubble.style.left = Math.round(hostRect.left - bubbleW - 14) + 'px';
      bubble.style.right = 'auto';
      bubble.style.top = top + 'px';
      bubble.style.bottom = 'auto';
    } else if (hostRect && hostRect.width > 0 && vw - hostRect.right >= bubbleW + 20) {
      const top = Math.round(Math.max(56, Math.min(vh - bubbleH - 16, hostRect.top + 88)));
      bubble.style.left = Math.round(hostRect.right + 14) + 'px';
      bubble.style.right = 'auto';
      bubble.style.top = top + 'px';
      bubble.style.bottom = 'auto';
    } else {
      bubble.style.left = 'auto';
      bubble.style.right = '16px';
      bubble.style.top = 'auto';
      bubble.style.bottom = '16px';
    }
  }

  function scheduleCopilotPos() {
    if (copilotPosRaf || !copilotPortal || copilotPortal.style.display === 'none') return;
    copilotPosRaf = requestAnimationFrame(() => {
      copilotPosRaf = 0;
      positionCopilotPortal();
    });
  }

  function renderCopilotPortal(model) {
    const showCopilot = Boolean(
      ui.copilot &&
      ui.copilot.open &&
      !ui.showSettings &&
      !ui.onboardModal &&
      !ui.celebrateModal &&
      ((isPanelAllowed() && !ui.collapsed) || copilotStandsAlone())
    );
    const showRgPeek = Boolean(
      !showCopilot &&
      ui.replyGuard &&
      ui.replyGuard.peekOpen &&
      !ui.replyGuard.modalOpen &&
      !ui.showSettings &&
      !ui.showPro &&
      !ui.onboardModal &&
      !ui.celebrateModal &&
      isPanelAllowed() &&
      !ui.collapsed
    );
    if (!showCopilot && !showRgPeek) {
      hideCopilotPortal();
      return;
    }
    const cw = ensureCopilotPortal();
    if (!cw) return;
    cw.className = 'wrap cp-portal-wrap' + (isDark() ? ' dark' : '');
    const m = model || V.buildModel(acct || S.emptyAccount(handle || 'me'), settings || S.DEFAULT_SETTINGS, Date.now());
    if (showCopilot) {
      ui.copilot.outLang = copilotOutLangView(ui.copilot);
      ui.copilot.expertiseView = copilotExpertise(ui.copilot);
    }
    if (showRgPeek) {
      const html = V.renderReplyGuardPeek ? V.renderReplyGuardPeek(m, ui) : '';
      if (!html) {
        hideCopilotPortal();
        return;
      }
      copilotLastHead = '';
      copilotLastIdea = '';
      copilotLastPersona = '';
      copilotLastMain = '';
      copilotLastCastCard = '';
      const patchMode = typeof V.patchOverlayShell === 'function'
        ? V.patchOverlayShell(cw, html, { rootShadow: copilotShadow, preserveClasses: ['positioned'] })
        : ((cw.innerHTML = html), 'mounted');
      copilotPortal.style.display = '';
      const b = cw.querySelector('.cp-bubble');
      if (patchMode === 'mounted' || (b && !b.classList.contains('positioned'))) {
        positionCopilotPortal();
        requestAnimationFrame(() => {
          const cur = cw.querySelector('.cp-bubble');
          if (cur) cur.classList.add('positioned');
        });
      }
      return;
    }
    const parts = V.renderCopilotParts ? V.renderCopilotParts(m, ui) : null;
    if (!parts) {
      hideCopilotPortal();
      return;
    }
    const existingBubble = cw.querySelector('.cp-bubble:not(.rg-peek)');
    if (!existingBubble) {
      cw.__xpOverlayHtml = '';
      cw.innerHTML = V.renderCopilotBubble(m, ui);
      copilotLastHead = parts.headHtml;
      copilotLastIdea = parts.ideaHtml;
      copilotLastPersona = parts.personaHtml;
      copilotLastMain = parts.mainHtml;
      copilotLastCastCard = parts.castCardHtml || '';
      copilotPortal.style.display = '';
      positionCopilotPortal();
      syncCopilotWaves();
      syncCopilotMascot();
      revealCopilotPick(cw);
      requestAnimationFrame(() => {
        const b = cw.querySelector('.cp-bubble');
        if (b) b.classList.add('positioned');
      });
      return;
    }
    const activeEl = copilotShadow && copilotShadow.activeElement;
    const headSlot = existingBubble.querySelector('.cp-slot-head');
    const ideaSlot = existingBubble.querySelector('.cp-slot-idea');
    const personaSlot = existingBubble.querySelector('.cp-slot-persona');
    const mainSlot = existingBubble.querySelector('.cp-slot-main');
    const refocus = keepOppFocus(copilotShadow);
    const inOutline = Boolean(activeEl && activeEl.dataset && activeEl.dataset.oppField && headSlot && headSlot.contains(activeEl));
    if (headSlot && parts.headHtml !== copilotLastHead && !inOutline && !(activeEl && activeEl.classList && (activeEl.classList.contains('cp-quick-voice-inp') || activeEl.classList.contains('bm-style-inp')))) {
      const prevStrip = headSlot.querySelector('.cp-voice-strip');
      const keepVoiceLeft = prevStrip ? prevStrip.scrollLeft : 0;
      const prevTplStrip = headSlot.querySelector('.cp-tpl-voice-row');
      const keepTplLeft = prevTplStrip ? prevTplStrip.scrollLeft : 0;
      copilotLastHead = parts.headHtml;
      headSlot.innerHTML = parts.headHtml;
      if (keepVoiceLeft > 0) {
        const nextStrip = headSlot.querySelector('.cp-voice-strip');
        // 换了分身：选中的已排到最前，回到开头才看得到（X Creator OS）；其他情况停在原处
        if (nextStrip && nextStrip.dataset.vpSel === prevStrip.dataset.vpSel) nextStrip.scrollLeft = keepVoiceLeft;
      }
      if (keepTplLeft > 0) {
        const nextTplStrip = headSlot.querySelector('.cp-tpl-voice-row');
        if (nextTplStrip) nextTplStrip.scrollLeft = keepTplLeft;
      }
    }
    const activeIdeaInput = Boolean(
      activeEl && activeEl.classList &&
      (activeEl.classList.contains('cp-idea-inp') || activeEl.classList.contains('cp-topic-inp'))
    );
    if (ideaSlot && parts.ideaHtml !== copilotLastIdea && !activeIdeaInput) {
      copilotLastIdea = parts.ideaHtml;
      ideaSlot.innerHTML = parts.ideaHtml;
    }
    if (personaSlot && parts.personaHtml !== copilotLastPersona && !(activeEl && activeEl.classList && activeEl.classList.contains('cp-persona-inp'))) {
      copilotLastPersona = parts.personaHtml;
      personaSlot.innerHTML = parts.personaHtml;
    }
    if (mainSlot && parts.mainHtml !== copilotLastMain && !(activeEl && activeEl.classList && (activeEl.classList.contains('cp-text') || activeEl.classList.contains('cp-coarse-rev-inp') || activeEl.classList.contains('cp-seq-inp')))) {
      const prevCar = mainSlot.querySelector('.cp-carousel');
      const keepLeft = prevCar ? prevCar.scrollLeft : 0;
      const keepTop = prevCar ? prevCar.scrollTop : 0;
      copilotLastMain = parts.mainHtml;
      mainSlot.innerHTML = parts.mainHtml;
      if (keepLeft > 0 || keepTop > 0) {
        const nextCar = mainSlot.querySelector('.cp-carousel');
        if (nextCar) {
          if (keepLeft > 0) nextCar.scrollLeft = keepLeft;
          if (keepTop > 0) nextCar.scrollTop = keepTop;
        }
      }
      revealCopilotPick(cw);
    }
    refocus();
    const cardSlot = existingBubble.querySelector('.cp-cast-card');
    if (cardSlot) {
      const nextCardHtml = parts.castCardHtml || '';
      cardSlot.dataset.hasVoice = parts.hasVoiceCard ? '1' : '';
      if (nextCardHtml !== copilotLastCastCard) {
        copilotLastCastCard = nextCardHtml;
        cardSlot.innerHTML = nextCardHtml;
      }
    }
    copilotPortal.style.display = '';
    positionCopilotPortal();
    syncCopilotWaves();
    syncCopilotMascot();
  }

  /* 曝光明细全屏遮罩弹窗（独立挂在页面根节点，避免被右侧栏容器裁切） */
  let modalPortal = null;
  let modalWrap = null;
  let lastModalViewKey = '';
  function ensureModal() {
    if (modalWrap) return modalWrap;
    modalPortal = document.createElement('div');
    modalPortal.id = 'xguru-modal';
    modalPortal.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483300;display:none;';
    const modalShadow = modalPortal.attachShadow({ mode: 'open' });
    modalShadow.appendChild(shadow.querySelector('style').cloneNode(true));
    modalWrap = document.createElement('div');
    modalWrap.className = 'wrap';
    modalShadow.addEventListener('click', (ev) => {
      const b = ev.target.closest && ev.target.closest('[data-act]');
      if (!b || !ui.exposureModal) return;
      const act = b.dataset.act;
      const v = b.dataset.v;
      if (act === 'close-exposure') {
        if (ev.target.closest('[data-stop]') && !b.classList.contains('exp-close')) return;
        closeExposureModal();
      } else if (act === 'exp-kind') {
        ui.exposureModal.kind = v;
        ui.exposureModal.page = 1;
        renderExposureModal();
      } else if (act === 'exp-mode') {
        ui.exposureModal.mode = v;
        ui.exposureModal.page = 1;
        renderExposureModal();
      } else if (act === 'exp-page') {
        const next = Number(v);
        if (Number.isFinite(next) && next >= 1) {
          ui.exposureModal.page = next;
          renderExposureModal();
        }
      } else if (act === 'exp-metric') {
        hideTip();
        ui.exposureModal.chartMetric = v === 'imp' ? 'imp' : 'impV';
        renderExposureModal();
      } else if (act === 'exp-share') {
        hideTip();
        if (window.XP.share) {
          window.XP.share.open(V.buildModel(acct, settings, Date.now()), {
            dark: isDark(),
            exposure: Object.assign({}, ui.exposureModal),
            onPosted: () => closeExposureModal(),
            onClose: () => syncScrollLock(),
          });
        }
      } else if (act === 'exp-sync') {
        triggerSync('manual');
        renderExposureModal();
      }
    });
    modalShadow.addEventListener('mouseover', onTipOver);
    modalShadow.addEventListener('mouseout', onTipOut);
    modalShadow.addEventListener('focusin', onTipOver);
    modalShadow.addEventListener('focusout', onTipOut);
    modalShadow.addEventListener('scroll', hideTip, true);
    bindAutoHideScrollbars(modalShadow);
    modalShadow.appendChild(modalWrap);
    document.documentElement.appendChild(modalPortal);
    return modalWrap;
  }
  function renderExposureModal(model) {
    if (!ui.exposureModal || !acct || !settings) return;
    const w = ensureModal();
    w.className = 'wrap' + (isDark() ? ' dark' : '');
    const m = model || V.buildModel(acct, settings, Date.now());
    const viewKey = `${ui.exposureModal.scope}:${ui.exposureModal.kind}:${ui.exposureModal.mode || ''}:${ui.exposureModal.page || 1}`;
    const sameView = viewKey === lastModalViewKey;
    lastModalViewKey = viewKey;
    const modalHtml = V.renderExposureModal(m, ui.exposureModal, ui);
    if (typeof V.patchOverlayShell === 'function') {
      V.patchOverlayShell(w, modalHtml, {
        rootShadow: modalShadow,
        scrollSelectors: ['.exp-list'],
        preserveScroll: sameView,
      });
    } else {
      const existingModal = w.querySelector('.exp-modal');
      if (!existingModal) {
        w.innerHTML = modalHtml;
      } else {
        const oldList = existingModal.querySelector('.exp-list');
        const keepTop = sameView && oldList ? oldList.scrollTop : 0;
        existingModal.innerHTML = V.renderExposureModalInner(m, ui.exposureModal, ui);
        const newList = existingModal.querySelector('.exp-list');
        if (newList && keepTop) newList.scrollTop = keepTop;
      }
    }
    modalPortal.style.display = '';
  }
  function openExposureModal(scope) {
    if (!acct || !settings) return;
    hideTip();
    hideSpotlight();
    lastModalViewKey = '';
    const m = V.buildModel(acct, settings, Date.now());
    const defMode = m.exposure && m.exposure.range7 && m.exposure.range7.delta && m.exposure.range7.delta.coveredDays >= 7
      ? 'delta'
      : 'published';
    ui.exposureModal = { scope: scope === 'today' ? 'today' : '7d', kind: 'all', mode: defMode, page: 1, chartMetric: 'impV' };
    renderExposureModal(m);
    syncScrollLock();
    if (ui.exposureModal.scope === 'today' && !ui.syncing && ((m.exposure && m.exposure.today && !m.exposure.today.hasSnap) || !(m.todayTrace && m.todayTrace.length))) {
      triggerSync('auto');
    }
  }
  function closeExposureModal() {
    if (!ui.exposureModal) return;
    hideTip();
    ui.exposureModal = null;
    lastModalViewKey = '';
    if (modalPortal) modalPortal.style.display = 'none';
    if (modalWrap) {
      if (V && typeof V.resetOverlayShell === 'function') V.resetOverlayShell(modalWrap);
      else modalWrap.innerHTML = '';
    }
    syncScrollLock();
    scheduleSpotlight();
  }

  /* ---------- 评论区巡检批量审查弹窗（独立顶层 Portal） ---------- */
  let rgPortal = null;
  let rgShadow = null;
  let rgWrap = null;

  const rgWaveStops = new Map();
  function stopRgWaves() {
    for (const stop of rgWaveStops.values()) {
      try { stop(); } catch (e) { /* 忽略 */ }
    }
    rgWaveStops.clear();
  }
  function syncRgWaves() {
    if (!rgWrap || !rgPortal || rgPortal.style.display === 'none') {
      stopRgWaves();
      return;
    }
    const live = new Set(rgWrap.querySelectorAll('[data-rg-wave]'));
    for (const [el, stop] of rgWaveStops.entries()) {
      if (!live.has(el) || !el.isConnected) {
        try { stop(); } catch (e) { /* 忽略 */ }
        rgWaveStops.delete(el);
      }
    }
    const fn = window.XP.share && typeof window.XP.share.startLoadingWaves === 'function'
      ? window.XP.share.startLoadingWaves
      : null;
    if (!fn) return;
    for (const el of live) {
      if (!rgWaveStops.has(el)) rgWaveStops.set(el, fn(el, true));
    }
  }

  function ensureRgModal() {
    if (rgWrap) return rgWrap;
    rgPortal = document.createElement('div');
    rgPortal.id = 'xguru-rg-modal';
    rgPortal.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483350;display:none;';
    rgShadow = rgPortal.attachShadow({ mode: 'open' });
    const styleEl = document.createElement('style');
    styleEl.textContent = (window.XP && window.XP.styles) || (shadow && shadow.querySelector('style') && shadow.querySelector('style').textContent) || '';
    rgShadow.appendChild(styleEl);
    rgWrap = document.createElement('div');
    rgWrap.className = 'wrap';
    rgShadow.addEventListener('click', (ev) => {
      const b = ev.target.closest && ev.target.closest('[data-act]');
      if (!b || !ui.replyGuard || (!ui.replyGuard.modalOpen && !ui.replyGuard.settingsModalOpen)) {
        if (ui.replyGuard && ui.replyGuard.muteMenuOpen && !(ev.target && ev.target.closest && ev.target.closest('.cp-mute-wrap'))) {
          ui.replyGuard.muteMenuOpen = false;
          renderRgModalPortal();
        }
        return;
      }
      if ((b.dataset.act === 'rg-close' || b.dataset.act === 'rg-settings-close') && ev.target.closest('[data-stop]') && !b.classList.contains('exp-close') && !b.closest('.rg-foot')) {
        return;
      }
      onClick(ev);
    });
    const stopRgHotkeys = (ev) => {
      const t = ev.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') && ev.key !== 'Escape') {
        ev.stopPropagation();
      }
    };
    rgShadow.addEventListener('keydown', (ev) => {
      stopRgHotkeys(ev);
      const t = ev.target;
      if (ev.key === 'Enter' && !ev.isComposing && t && t.dataset && t.dataset.rgBlInp) {
        ev.preventDefault();
        const btn = rgShadow.querySelector('[data-act="rg-bl-add"]');
        if (btn) btn.click();
      } else {
        onQuickVoiceKey(ev, rgShadow);
      }
    });
    rgShadow.addEventListener('mousedown', keepQuickVoiceFocus);
    rgShadow.addEventListener('keypress', stopRgHotkeys);
    rgShadow.addEventListener('keyup', stopRgHotkeys);
    rgShadow.addEventListener('input', (ev) => {
      const ta = ev.target;
      if (!ta || !ui.replyGuard) return;
      if (ta.classList && ta.classList.contains('cp-quick-voice-inp')) {
        onQuickVoiceInput(rgShadow, ta);
        return;
      }
      if (ta.classList && ta.classList.contains('bm-style-inp')) {
        handleCopilotInput(rgShadow, ta);
        return;
      }
      if (!ta.dataset || !ta.dataset.rgDraft) return;
      const id = String(ta.dataset.rgDraft);
      const hit = (ui.replyGuard.items || []).find((x) => String(x.id) === id);
      if (hit) hit.replyText = ta.value;
    });
    rgShadow.addEventListener('wheel', (ev) => {
      const sc = ev.target && ev.target.closest && ev.target.closest('.cp-voice-strip');
      if (!sc || sc.scrollWidth <= sc.clientWidth) return;
      if (Math.abs(ev.deltaY) <= Math.abs(ev.deltaX)) return;
      const prev = sc.scrollLeft;
      sc.scrollLeft += ev.deltaY;
      if (sc.scrollLeft !== prev) ev.preventDefault();
    }, { passive: false });
    bindAutoHideScrollbars(rgShadow);
    rgShadow.appendChild(rgWrap);
    document.documentElement.appendChild(rgPortal);
    return rgWrap;
  }

  function renderRgModalPortal(model) {
    if (!ui.replyGuard || (!ui.replyGuard.modalOpen && !ui.replyGuard.settingsModalOpen) || !acct || !settings) return;
    const w = ensureRgModal();
    w.className = 'wrap' + (isDark() ? ' dark' : '');
    const m = model || V.buildModel(acct, settings, Date.now());
    if (ui.replyGuard.settingsModalOpen) {
      const html = V.renderReplyGuardSettingsModal ? V.renderReplyGuardSettingsModal(m, ui) : '';
      if (typeof V.patchOverlayShell === 'function') {
        const focused = rgShadow && rgShadow.activeElement;
        const typing = ['.cp-quick-voice-inp', '.bm-style-inp'].find((sel) => focused && focused.matches && focused.matches(sel));
        V.patchOverlayShell(w, html, {
          rootShadow: rgShadow,
          scrollSelectors: ['.rg-set-body', '.cp-voice-strip'],
          preserveInputSelector: typing || '[data-rg-bl-inp]',
        });
      } else {
        w.innerHTML = html;
      }
    } else {
      const activeEl = rgShadow && rgShadow.activeElement;
      const activeDraftId = activeEl && activeEl.dataset ? activeEl.dataset.rgDraft : '';
      if (!activeDraftId) {
        const html = V.renderReplyGuardModal ? V.renderReplyGuardModal(m, ui) : '';
        if (typeof V.patchOverlayShell === 'function') {
          V.patchOverlayShell(w, html, {
            rootShadow: rgShadow,
            scrollSelectors: ['.rg-list'],
          });
        } else {
          w.innerHTML = html;
        }
      }
    }
    rgPortal.style.display = '';
    syncRgWaves();
  }

  function openReplyGuardSettingsModal() {
    if (!acct || !settings || !ui.replyGuard) return;
    hideTip();
    hideSpotlight();
    stopRgWaves();
    ui.replyGuard.modalOpen = false;
    ui.replyGuard.settingsModalOpen = true;
    ui.replyGuard.muteMenuOpen = false;
    syncScrollLock();
    renderRgModalPortal();
  }

  function closeReplyGuardSettingsModal() {
    if (!ui.replyGuard || !ui.replyGuard.settingsModalOpen) return;
    ui.replyGuard.settingsModalOpen = false;
    if (!ui.replyGuard.modalOpen) {
      stopRgWaves();
      if (rgPortal) rgPortal.style.display = 'none';
      if (rgWrap) {
        if (V && typeof V.resetOverlayShell === 'function') V.resetOverlayShell(rgWrap);
        else rgWrap.innerHTML = '';
      }
    }
    syncScrollLock();
    renderSoon();
  }

  function openReplyGuardModal() {
    if (!acct || !settings) return;
    hideTip();
    hideSpotlight();
    ui.replyGuard.peekOpen = false;
    ui.replyGuard.settingsModalOpen = false;
    ui.replyGuard.modalOpen = true;
    ui.replyGuard.muteMenuOpen = false;
    syncScrollLock();
    renderRgModalPortal();
    renderCopilotPortal();
  }

  function closeReplyGuardModal() {
    if (!ui.replyGuard || !ui.replyGuard.modalOpen) return;
    ui.replyGuard.modalOpen = false;
    ui.replyGuard.muteMenuOpen = false;
    ui.replyGuard.stopRequested = true;
    stopRgWaves();
    if (rgPortal) rgPortal.style.display = 'none';
    if (rgWrap) {
      if (V && typeof V.resetOverlayShell === 'function') V.resetOverlayShell(rgWrap);
      else rgWrap.innerHTML = '';
    }
    syncScrollLock();
    renderSoon();
  }

  async function resolveVoicePayloadForHandle(voiceHandle, opts) {
    const clean = String(voiceHandle || '').replace(/^@+/, '').trim();
    if (!clean || !B || !acct) return null;
    let bm = B.findBenchmark(acct, clean);
    if (!bm) return null;
    if ((!Array.isArray(bm.posts) || !bm.posts.length || !B.isCacheFresh(bm, Date.now())) && !isRateLimited()) {
      await fetchBenchmarkOne(bm.handle);
      bm = B.findBenchmark(acct, clean);
    }
    const samplePack = bm
      ? B.extractBenchmarkVoiceSamples(bm, { now: Date.now(), excludeTweetId: opts && opts.excludeTweetId })
      : null;
    if (!samplePack || !samplePack.samples.length) return null;
    if (handle && acct) {
      acct = await S.update(handle, (a) => { markVoiceUsed(a, bm.handle); });
    }
    return Object.assign({ mode: 'benchmark' }, samplePack);
  }

  async function runReplyGuardScan(opts) {
    if (!handle || !acct || !settings || !RG || !C) return;
    const o = opts || {};
    const trigger = o.trigger === 'auto' ? 'auto' : 'manual';
    if (ui.replyGuard.loading || ui.replyGuard.sending) return;
    const seq = ++rgScanSeq;
    const now = Date.now();
    const winHours = (settings && Number(settings.replyGuardWindowHours)) || 24;
    const maxBatch = (settings && Number(settings.replyGuardBatchLimit)) || 5;

    ui.replyGuard.hasScanned = true;
    ui.replyGuard.loading = true;
    ui.replyGuard.phase = 'scanning';
    ui.replyGuard.error = '';
    ui.replyGuard.notice = '';
    ui.replyGuard.noticeKind = '';
    ui.replyGuard.finished = false;
    ui.replyGuard.windowHours = winHours;
    if (ui.replyGuard.modalOpen) renderRgModalPortal();

    try {
      const fetchRes = await requestReplyGuardFetch();
      if (seq !== rgScanSeq) return;
      if (fetchRes && (fetchRes.rateRemaining != null || fetchRes.status === 429)) {
        acct = await S.update(handle, (a) => S.updateRateLimit(a, fetchRes.rateRemaining, fetchRes.rateReset, fetchRes.status, Date.now()));
      }
      if (fetchRes && fetchRes.ok && fetchRes.body) {
        try {
          const json = JSON.parse(fetchRes.body);
          indexTweetGraphFromJson(json);
        } catch (e) { /* 忽略畸形响应，退回已缓存节点 */ }
      }

      const pool = [...tweetMetaCache.values()];
      const collected = RG.collectUnrepliedCandidates({
        acct,
        tweets: pool,
        myHandle: handle,
        myPosts: acct.posts,
        now,
        windowHours: winHours,
        maxBatch,
      });

      ui.replyGuard.filteredBlacklistCount = collected.filteredBlacklistCount;
      ui.replyGuard.totalUnreplied = collected.totalUnreplied;

      const verified = [];
      for (const c of collected.candidates) {
        if (seq !== rgScanSeq) return;
        let cand = Object.assign({}, c);
        if (cand.parentId || cand.id) {
          const ctxRes = await requestTweetContextFromTap(cand.id, cand.parentId);
          if (ctxRes && ctxRes.ok && ctxRes.body) {
            try {
              const ctxJson = JSON.parse(ctxRes.body);
              const graph = indexTweetGraphFromJson(ctxJson);
              if (graph && RG.hasOwnReplyInGraph(graph, cand.id, handle)) {
                acct = await S.update(handle, (a) => { RG.markReplied(a, cand.id); });
                continue;
              }
              if (graph && graph.byId && cand.parentId && !cand.parentText) {
                const pNode = graph.byId.get(String(cand.parentId));
                if (pNode && (pNode.translatedText || pNode.text)) {
                  cand.parentText = String(pNode.translatedText || pNode.text).trim();
                }
              }
            } catch (e) { /* 保留原候选 */ }
          }
        }
        verified.push(cand);
      }

      if (seq !== rgScanSeq) return;
      acct = await S.update(handle, (a) => {
        RG.ensureReplyGuardState(a).lastScanAt = Date.now();
      });

      if (!verified.length) {
        ui.replyGuard.items = [];
        ui.replyGuard.pendingCount = 0;
        ui.replyGuard.loading = false;
        ui.replyGuard.phase = '';
        if (ui.replyGuard.modalOpen) renderRgModalPortal();
        renderSoon();
        return;
      }

      ui.replyGuard.phase = 'drafting';
      if (ui.replyGuard.modalOpen) renderRgModalPortal();

      const lang = V.resolveLang(settings.lang);
      let voicePayload = null;
      if (settings.replyGuardVoiceHandle) {
        ui.replyGuard.voiceSyncing = true;
        voicePayload = await resolveVoicePayloadForHandle(settings.replyGuardVoiceHandle);
        ui.replyGuard.voiceSyncing = false;
        if (seq !== rgScanSeq) return;
      }
      /* 「专业视角」按每条评论自动标注；整批都没命中时只发内容原则（false），有的命中有的没命中时照常发战略（'mixed'） */
      const exFlags = verified.map(rgExpertiseFor);
      const exLabeled = exFlags.every((f) => typeof f === 'boolean');
      const exMode = !exLabeled ? undefined : (exFlags.every((f) => !f) ? false : (exFlags.some((f) => !f) ? 'mixed' : undefined));
      const prompt = RG.buildBatchReplyPrompt({
        candidates: exLabeled ? verified.map((c, i) => Object.assign({}, c, { expertise: exFlags[i] })) : verified,
        dna: C.extractDna(acct.posts || [], Date.now()),
        voice: voicePayload,
        persona: settings.copilotPersona || '',
        myHandle: handle,
        lang,
        followCommentLanguage: xcosWritingOn(),
        expertiseLabels: exLabeled,
        addLine: xcosWritingOn(),
      });
      const aiRes = await callCopilotAi(prompt, { xcosKind: 'replyGuard', xcosExpertise: exMode, timeoutMs: 55000 });
      if (seq !== rgScanSeq) return;

      if (!aiRes || !aiRes.ok || !aiRes.text) {
        ui.replyGuard.loading = false;
        ui.replyGuard.phase = '';
        ui.replyGuard.error = (aiRes && aiRes.error) || V.L('AI 批量起草失败，请稍后重试', 'AI batch drafting failed, please retry');
        if (ui.replyGuard.modalOpen) renderRgModalPortal();
        return;
      }

      const items = RG.parseBatchReplyResponse(aiRes.text, verified);
      ui.replyGuard.items = items;
      ui.replyGuard.pendingCount = items.filter((x) => x.decision === 'reply').length;
      ui.replyGuard.loading = false;
      ui.replyGuard.phase = '';

      if (trigger === 'auto') {
        const busyUi = ui.copilot.open || ui.replyGuard.modalOpen || ui.showSettings || ui.showPro || ui.onboardModal || ui.celebrateModal || ui.exposureModal;
        const tz = currentTz();
        if (!busyUi && RG.shouldAutoPeekReplies({ acct, candidates: items, settings, now: Date.now(), tz })) {
          acct = await S.update(handle, (a) => { RG.markPeekShown(a, Date.now(), tz); });
          ui.replyGuard.peekOpen = true;
        }
      }
      if (ui.replyGuard.modalOpen) renderRgModalPortal();
      renderSoon();
    } catch (e) {
      if (seq !== rgScanSeq) return;
      ui.replyGuard.loading = false;
      ui.replyGuard.phase = '';
      ui.replyGuard.error = (e && e.message) || V.L('巡检失败，请重试', 'Scan failed, please retry');
      if (ui.replyGuard.modalOpen) renderRgModalPortal();
    }
  }

  function scheduleReplyGuardAutoCheck(delayMs = 1500) {
    if (rgAutoTimer) clearTimeout(rgAutoTimer);
    rgAutoTimer = setTimeout(() => {
      rgAutoTimer = null;
      checkReplyGuardAutoScan();
    }, delayMs);
  }

  function checkReplyGuardAutoScan() {
    if (!handle || !acct || !settings || !RG) return;
    if (!safetyAllows('autoReplyGuardScan')) return;
    /* X Creator OS 的调用方式只用于用户点击发起的巡检：上游引擎被关闭、写稿改用 X Creator OS 时不自动巡检 */
    if (XD && XD.currentEngine(settings, SAFE).id === 'xcos') return;
    if (!HOME_PATH.test(location.pathname) && !NOTIFICATIONS_PATH.test(location.pathname)) return;
    if (document.visibilityState !== 'visible' || isRateLimited() || loginSwitched()) return;
    if (settings.replyGuardAutoPeek === false) return;
    if (ui.collapsed || ui.showSettings || ui.showPro || ui.onboardModal || ui.celebrateModal || ui.exposureModal) return;
    if ((ui.copilot && ui.copilot.open) || ui.replyGuard.modalOpen || ui.replyGuard.peekOpen) return;
    const now = Date.now();
    if (now - rgLastAutoCheckAt < 15 * 60000) return;
    if (!RG.shouldAutoPeekReplies({ acct, candidates: [1], settings, now, tz: currentTz() })) return;
    rgLastAutoCheckAt = now;
    runReplyGuardScan({ trigger: 'auto' });
  }

  async function regenerateOneReplyGuardCard(tweetId) {
    if (!ui.replyGuard || !C || !acct || !settings) return;
    const target = (ui.replyGuard.items || []).find((x) => String(x.id) === String(tweetId));
    if (!target || target.regenBusy || target.sendStatus === 'sent') return;
    target.regenBusy = true;
    renderRgModalPortal();
    const lang = V.resolveLang(settings.lang);
    const voicePayload = settings.replyGuardVoiceHandle
      ? (await resolveVoicePayloadForHandle(settings.replyGuardVoiceHandle, { excludeTweetId: target.id })) || { mode: 'self' }
      : { mode: 'self' };
    /* 原来传的是 source / persona，buildDraftPrompt 读的是 sourceTweet / customPrompt，单条重写时模型看不到评论与小精灵设定 */
    const rgSource = Object.assign({}, target, {
      isReply: true,
      threadContext: target.parentText ? [{ authorHandle: handle, text: target.parentText }] : [],
    });
    const outLang = writingLanguageFor(rgSource, true);
    /* 与批量巡检相同：原帖与评论都没命中账号赛道时不带入专业视角 */
    const rgEx = rgExpertiseFor(target);
    const prompt = C.buildDraftPrompt({
      sourceTweet: rgSource,
      templateId: (settings && settings.copilotReplyTemplate) || 'witty',
      mode: 'reply',
      dna: C.extractDna(acct.posts || [], Date.now()),
      voice: voicePayload,
      customPrompt: settings.copilotPersona || '',
      lang,
      outputLang: outLang ? XD.promptLanguage(outLang, lang, { expertise: rgEx !== false }) : null,
      addLine: xcosWritingOn(),
    });
    const res = await callCopilotAi(prompt, { xcosExpertise: rgEx === false ? false : undefined, timeoutMs: 45000 });
    target.regenBusy = false;
    if (res && res.ok && res.text) {
      const parsed = C.parseDraftResponse(res.text, { adds: xcosWritingOn() });
      const nextText = (parsed && parsed.drafts && parsed.drafts[0]) || String(res.text).trim();
      if (nextText) Object.assign(target, { replyText: nextText, firstReply: nextText, add: (parsed && parsed.adds && parsed.adds[0]) || '', after: (parsed && parsed.afters && parsed.afters[0]) || '' });
    } else {
      ui.replyGuard.noticeKind = 'err';
      ui.replyGuard.notice = (res && res.error) || V.L('单条重写失败，请重试', 'Rewrite failed, please retry');
    }
    renderRgModalPortal();
  }

  async function executeBatchReplySend() {
    if (!handle || !acct || !RG || !ui.replyGuard || ui.replyGuard.sending) return;
    const items = Array.isArray(ui.replyGuard.items) ? ui.replyGuard.items : [];
    if (!items.length) return;

    const now = Date.now();
    const toBlock = items.filter((it) => it.decision === 'blacklist' && it.authorHandle);
    const toSkip = items.filter((it) => it.decision === 'skip' && it.id);
    if (toBlock.length || toSkip.length) {
      acct = await S.update(handle, (a) => {
        for (const it of toBlock) RG.addToBlacklist(a, { handle: it.authorHandle, name: it.authorName, reason: it.blacklistReason || 'skip' }, now);
        for (const it of toSkip) RG.markSkipped(a, it.id);
      });
    }

    const queue = items.filter((it) => it.decision === 'reply' && it.sendStatus !== 'sent' && String(it.replyText || '').trim());
    if (!queue.length) {
      ui.replyGuard.finished = true;
      ui.replyGuard.pendingCount = 0;
      ui.replyGuard.noticeKind = '';
      ui.replyGuard.notice = V.L(
        `已保存筛选（跳过 ${toSkip.length} · 拉黑 ${toBlock.length}）`,
        `Saved decisions (${toSkip.length} skipped · ${toBlock.length} blocked)`
      );
      renderRgModalPortal();
      renderSoon();
      return;
    }

    if (!API_POSTING_ENABLED) {
      ui.replyGuard.finished = false;
      ui.replyGuard.pendingCount = queue.length;
      ui.replyGuard.noticeKind = '';
      ui.replyGuard.notice = V.L(
        `已保存筛选（跳过 ${toSkip.length} · 拉黑 ${toBlock.length}）。还有 ${queue.length} 条待回复：点卡片上的「填入回复」，填好后由你点发送`,
        `Decisions saved (${toSkip.length} skipped · ${toBlock.length} blocked). ${queue.length} left to reply: click “Fill reply” on a card, then press Reply on X yourself`
      );
      renderRgModalPortal();
      renderSoon();
      return;
    }

    ui.replyGuard.sending = true;
    ui.replyGuard.stopRequested = false;
    ui.replyGuard.notice = '';
    ui.replyGuard.noticeKind = '';
    renderRgModalPortal();

    let sentOk = 0;
    let failedCnt = 0;
    for (let i = 0; i < queue.length; i++) {
      if (ui.replyGuard.stopRequested || !ui.replyGuard.modalOpen) break;
      const item = queue[i];
      item.sendStatus = 'sending';
      item.sendError = '';
      renderRgModalPortal();

      const res = await requestReplyGuardSend(item.id, String(item.replyText || '').trim());
      if (res && res.ok) {
        item.sendStatus = 'sent';
        sentOk++;
        acct = await S.update(handle, (a) => { RG.markReplied(a, item.id); });
      } else {
        item.sendStatus = 'error';
        item.sendError = (res && res.error) || V.L('发送失败', 'Failed');
        failedCnt++;
        if (res && res.rateLimited) {
          acct = await S.update(handle, (a) => S.updateRateLimit(a, '0', null, 429, Date.now()));
          ui.replyGuard.noticeKind = 'err';
          ui.replyGuard.notice = V.L('触发 X 发帖限流，已安全暂停后续发送', 'Rate limited by X — batch send paused safely');
          break;
        }
      }
      renderRgModalPortal();

      if (i < queue.length - 1 && !ui.replyGuard.stopRequested && ui.replyGuard.modalOpen) {
        const waitMs = 2500 + Math.floor(Math.random() * 2000);
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }

    ui.replyGuard.sending = false;
    const stopped = ui.replyGuard.stopRequested;
    ui.replyGuard.stopRequested = false;
    ui.replyGuard.pendingCount = items.filter((it) => it.decision === 'reply' && it.sendStatus !== 'sent').length;
    if (!ui.replyGuard.notice) {
      ui.replyGuard.finished = failedCnt === 0 && !stopped;
      ui.replyGuard.noticeKind = failedCnt > 0 ? 'err' : '';
      ui.replyGuard.notice = V.L(
        `本轮完成：成功回复 ${sentOk} 条${failedCnt ? `，失败 ${failedCnt} 条` : ''}${toBlock.length ? `，拉黑 ${toBlock.length} 人` : ''}`,
        `Done: ${sentOk} sent${failedCnt ? `, ${failedCnt} failed` : ''}${toBlock.length ? `, ${toBlock.length} blocked` : ''}`
      );
    }
    renderRgModalPortal();
    renderSoon();
  }

  /* 悬停卡片独立挂在页面根节点，避开 X 侧栏的裁切和层叠上下文。 */
  let tipFor = null;
  let tip = null;
  function ensureTip() {
    if (tip) return tip;
    const portal = document.createElement('div');
    portal.id = 'xguru-tooltip';
    portal.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483500;pointer-events:none;';
    const tipShadow = portal.attachShadow({ mode: 'open' });
    tipShadow.appendChild(shadow.querySelector('style').cloneNode(true));
    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    tip = document.createElement('div');
    tip.className = 'tip-layer';
    wrap.appendChild(tip);
    tipShadow.appendChild(wrap);
    document.documentElement.appendChild(portal);
    return tip;
  }
  function hideTip() {
    if (!tipFor) return;
    tipFor = null;
    tip.classList.remove('show');
  }
  function onTipOver(ev) {
    const t = ev.target.closest && ev.target.closest('[data-tip]');
    if (!t || t === tipFor) return;
    const src = t.querySelector(':scope > .tip-src');
    if (!src) return;
    tipFor = t;
    const layer = ensureTip();
    layer.parentElement.classList.toggle('dark', shadow.querySelector('.wrap').classList.contains('dark'));
    layer.innerHTML = src.innerHTML;
    layer.classList.toggle('wide', t.dataset.tip === 'wide');
    layer.classList.remove('show');
    const r = t.getBoundingClientRect();
    const w = layer.offsetWidth;
    const h = layer.offsetHeight;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    const topRoom = r.top - 18;
    const bottomRoom = window.innerHeight - r.bottom - 18;
    const above = topRoom >= h || topRoom > bottomRoom;
    const top = Math.max(8, Math.min(window.innerHeight - h - 8, above ? r.top - h - 10 : r.bottom + 10));
    layer.style.left = left + 'px';
    layer.style.top = top + 'px';
    layer.dataset.side = above ? 'top' : 'bottom';
    layer.style.setProperty('--ax', Math.max(14, Math.min(w - 14, r.left + r.width / 2 - left)) + 'px');
    layer.classList.add('show');
  }
  function onTipOut(ev) {
    if (!tipFor) return;
    const to = ev.relatedTarget;
    if (to && tipFor.contains(to)) return;
    hideTip();
  }

  /* ---------- 遮罩聚焦引导（Spotlight Portal） ---------- */
  let spotPortal = null;
  let spotWrap = null;
  let spotRaf = 0;
  let activeSpotlightStep = null;

  function ensureSpotlight() {
    if (spotWrap) return spotWrap;
    spotPortal = document.createElement('div');
    spotPortal.id = 'xguru-spotlight';
    spotPortal.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483200;pointer-events:none;';
    const spotShadow = spotPortal.attachShadow({ mode: 'open' });
    spotShadow.appendChild(shadow.querySelector('style').cloneNode(true));
    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    wrap.innerHTML = `<div class="spot-wrap">
      <div class="spot-dim"></div>
      <div class="spot-ring"></div>
      <div class="spot-tip" role="dialog" aria-live="polite">
        <div class="spot-badge"></div>
        <div class="spot-title"></div>
        <div class="spot-desc"></div>
        <div class="spot-foot">
          <a class="spot-hint" href="#"></a>
          <button type="button" class="spot-skip" data-act="dismiss-spotlight"></button>
        </div>
      </div>
    </div>`;
    spotShadow.addEventListener('click', (ev) => {
      if (ev.target.closest('.spot-dim') || ev.target.closest('[data-act="dismiss-spotlight"]')) {
        dismissSpotlight();
      }
    });
    spotShadow.appendChild(wrap);
    document.documentElement.appendChild(spotPortal);
    spotWrap = wrap.querySelector('.spot-wrap');
    return spotWrap;
  }

  function hideSpotlight() {
    activeSpotlightStep = null;
    if (spotWrap) spotWrap.classList.remove('show');
    if (spotPortal) spotPortal.style.display = 'none';
  }

  async function dismissSpotlight() {
    const step = activeSpotlightStep || getSpotlightStep();
    if (step === 'homeCard') {
      hideSpotlight();
      logEvent('info', 'onboard.home_hint_dismissed', {});
      if (handle && acct && acct.onboardHomeHintPending) {
        acct.onboardHomeHintPending = false;
        acct = await S.update(handle, (a) => { a.onboardHomeHintPending = false; });
      }
      return;
    }
    ui.dismissSpotlight = true;
    hideSpotlight();
    logEvent('info', 'onboard.spotlight_dismissed', { step });
    if (handle && acct && !acct.onboardSpotlightDismissed) {
      acct.onboardSpotlightDismissed = true;
      acct = await S.update(handle, (a) => { a.onboardSpotlightDismissed = true; });
    }
  }

  function getSpotlightStep() {
    if (!handle || !acct || !settings || !shadow) return null;
    if (!isPanelAllowed()) return null;
    if (ui.collapsed || ui.showSettings || ui.onboardModal || ui.celebrateModal || ui.exposureModal) return null;
    if (acct.onboardHomeHintPending && HOME_PATH.test(location.pathname)) {
      const wantEmbed = settings ? settings.embedSidebar !== false : true;
      if (host && host.isConnected && (!wantEmbed || isEmbedded || Date.now() - bootAt >= 2500)) {
        return 'homeCard';
      }
      return null;
    }
    if (ui.dismissSpotlight || acct.onboardSpotlightDismissed || acct.analyticsLocked) return null;
    if (ocrDomPending && OCR_PATH.test(location.pathname)) return null;
    const hasOverview = !!(acct.daily && Object.keys(acct.daily).length > 0);
    const hasContentSynced = !!(acct.posts && acct.posts.length > 0) || !!(acct.updated && acct.updated.content > 0);
    const hasOcr = !!(acct.ocr && acct.ocr.status && acct.ocr.status !== 'unknown');
    if (!hasOcr && !OCR_PATH.test(location.pathname)) return 'step1';
    if (hasOcr && !hasOverview && !ANALYTICS_PATH.test(location.pathname)) return 'step2';
    if (hasOcr && hasOverview && !hasContentSynced && !CONTENT_PATH.test(location.pathname)) return 'stepContent';
    return null;
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function syncSpotlight() {
    const step = getSpotlightStep();
    if (!step) return hideSpotlight();
    const target = step === 'homeCard'
      ? shadow.querySelector('.card')
      : shadow.querySelector(`[data-onboard-target="${step}"]`);
    if (!target) return hideSpotlight();
    const firstShow = activeSpotlightStep !== step;
    if (firstShow && step !== 'homeCard') {
      const contentEl = shadow.querySelector('.content');
      if (contentEl) {
        const cr = contentEl.getBoundingClientRect();
        const tr = target.getBoundingClientRect();
        if (tr.top < cr.top || tr.bottom > cr.bottom) {
          target.scrollIntoView({ block: 'nearest' });
        }
      }
    }
    const r = target.getBoundingClientRect();
    if (r.width < 10 || r.height < 10 || r.bottom <= 0 || r.top >= window.innerHeight) {
      return hideSpotlight();
    }
    const sw = ensureSpotlight();
    spotPortal.style.display = '';
    sw.parentElement.classList.toggle('dark', shadow.querySelector('.wrap').classList.contains('dark'));

    const pad = 4;
    const left = Math.max(0, Math.round(r.left - pad));
    const top = Math.max(0, Math.round(r.top - pad));
    const right = Math.min(window.innerWidth, Math.round(r.right + pad));
    const bottom = Math.min(window.innerHeight, Math.round(r.bottom + pad));
    const w = Math.max(0, right - left);
    const h = Math.max(0, bottom - top);
    if (!w || !h) return hideSpotlight();

    const dimEl = sw.querySelector('.spot-dim');
    dimEl.style.clipPath = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${left}px ${top}px, ${right}px ${top}px, ${right}px ${bottom}px, ${left}px ${bottom}px, ${left}px ${top}px)`;
    const ringEl = sw.querySelector('.spot-ring');
    ringEl.style.left = left + 'px';
    ringEl.style.top = top + 'px';
    ringEl.style.width = w + 'px';
    ringEl.style.height = h + 'px';

    V.setLang(V.resolveLang(settings && settings.lang));
    const hintEl = sw.querySelector('.spot-hint');
    const skipBtn = sw.querySelector('.spot-skip');
    if (step === 'homeCard') {
      sw.querySelector('.spot-badge').textContent = V.L('引导完成', 'All set');
      sw.querySelector('.spot-title').textContent = V.L('以后就在这里看数据', 'Your dashboard lives right here');
      sw.querySelector('.spot-desc').textContent = isEmbedded
        ? V.L('蓝V大神已嵌入主页右侧栏，以后打开 X 就能直接在这里看收益和爆款。', 'XGuru is pinned in your right sidebar—just check right here whenever you open X.')
        : V.L('蓝V大神已常驻在页面右下角，以后打开 X 就能直接在这里看收益和爆款。', 'XGuru stays right here at the bottom-right—check earnings and top posts anytime you open X.');
      hintEl.style.display = 'none';
      hintEl.removeAttribute('href');
      skipBtn.textContent = V.L('知道了', 'Got it');
      skipBtn.classList.add('primary');
    } else {
      const cfg = step === 'step2'
        ? {
            badge: V.L('第 2/3 步', 'Step 2 of 3'),
            title: V.L('点这里同步曝光趋势', 'Click to sync Analytics'),
            desc: V.L('打开一次数据分析页，即可读取每日曝光与蓝V占比趋势', 'Open X Analytics once to load daily views and verified share'),
            hint: V.L('直接点击高亮卡片 →', 'Click highlighted card →'),
            href: V.LINKS.analytics,
          }
        : step === 'stepContent'
          ? {
              badge: V.L('第 3/3 步', 'Step 3 of 3'),
              title: V.L('点这里同步近期爆款', 'Click to sync top posts'),
              desc: V.L('打开一次「数据分析 › 内容」页，即可抓取近期爆款榜', 'Open Analytics › Content once to load your top posts'),
              hint: V.L('去内容页同步 →', 'Open Content page →'),
              href: V.LINKS.content,
            }
          : {
              badge: V.L('第 1/3 步', 'Step 1 of 3'),
              title: V.L('点这里同步收益页', 'Click to sync Rewards'),
              desc: V.L('打开一次原创内容奖励页，即可确认开通状态与收益/进度', 'Open Creator Rewards once to check enrollment and rewards or progress'),
              hint: V.L('直接点击高亮卡片 →', 'Click highlighted card →'),
              href: V.LINKS.rewards,
            };
      sw.querySelector('.spot-badge').textContent = cfg.badge;
      sw.querySelector('.spot-title').textContent = cfg.title;
      sw.querySelector('.spot-desc').textContent = cfg.desc;
      hintEl.style.display = '';
      hintEl.textContent = cfg.hint;
      hintEl.href = target.getAttribute('href') || cfg.href;
      skipBtn.textContent = V.L('稍后再说', 'Later');
      skipBtn.classList.remove('primary');
    }

    const tipEl = sw.querySelector('.spot-tip');
    const tipW = tipEl.offsetWidth || 268;
    const tipH = tipEl.offsetHeight || 126;
    let side = 'left';
    let tipLeft = 12;
    let tipTop = 12;
    if (left >= tipW + 20) {
      side = 'left';
      tipLeft = left - tipW - 14;
      tipTop = clamp(Math.round(top + h / 2 - tipH / 2), 12, Math.max(12, window.innerHeight - tipH - 12));
      tipEl.style.setProperty('--ay', clamp(Math.round(top + h / 2 - tipTop), 18, tipH - 18) + 'px');
    } else if (window.innerWidth - right >= tipW + 20) {
      side = 'right';
      tipLeft = right + 14;
      tipTop = clamp(Math.round(top + h / 2 - tipH / 2), 12, Math.max(12, window.innerHeight - tipH - 12));
      tipEl.style.setProperty('--ay', clamp(Math.round(top + h / 2 - tipTop), 18, tipH - 18) + 'px');
    } else if (top >= tipH + 20) {
      side = 'top';
      tipTop = top - tipH - 14;
      tipLeft = clamp(Math.round(left + w / 2 - tipW / 2), 12, Math.max(12, window.innerWidth - tipW - 12));
      tipEl.style.setProperty('--ax', clamp(Math.round(left + w / 2 - tipLeft), 18, tipW - 18) + 'px');
    } else {
      side = 'bottom';
      tipTop = Math.min(window.innerHeight - tipH - 12, bottom + 14);
      tipLeft = clamp(Math.round(left + w / 2 - tipW / 2), 12, Math.max(12, window.innerWidth - tipW - 12));
      tipEl.style.setProperty('--ax', clamp(Math.round(left + w / 2 - tipLeft), 18, tipW - 18) + 'px');
    }
    tipEl.dataset.side = side;
    tipEl.style.left = tipLeft + 'px';
    tipEl.style.top = tipTop + 'px';

    if (firstShow) {
      activeSpotlightStep = step;
      logEvent('info', 'onboard.spotlight_show', { step, path: location.pathname });
    }
    sw.classList.add('show');
  }

  function scheduleSpotlight() {
    if (spotRaf) return;
    spotRaf = requestAnimationFrame(() => {
      spotRaf = 0;
      syncSpotlight();
    });
  }

  async function exportDiagnosticLog() {
    if (!Log) return;
    const logs = await Log.loadLogs();
    let version = '';
    try {
      version = (chrome.runtime && chrome.runtime.getManifest && chrome.runtime.getManifest().version) || '';
    } catch (e) { /* 忽略 */ }
    const model = acct && settings ? V.buildModel(acct, settings, Date.now()) : null;
    const report = Log.buildDiagnosticReport({
      version,
      lang: settings ? settings.lang : 'auto',
      ua: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      path: location.pathname,
      settings,
      acct,
      model,
      logs,
      now: Date.now(),
    });
    const d = new Date();
    const pad2 = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `xguru-diagnostic-${stamp}.json`;
    (document.body || document.documentElement).appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    logEvent('info', 'log.exported', { count: logs.length });
    clearTimeout(exportNoteTimer);
    ui.exportNote = V.L('诊断日志已导出', 'Diagnostic log exported');
    render();
    exportNoteTimer = setTimeout(() => {
      ui.exportNote = '';
      if (ui.showSettings) render();
    }, 4000);
  }

  async function copyTextToClipboard(text) {
    const str = String(text || '');
    if (!str) return false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(str);
        return true;
      }
    } catch (e) { /* 回退 execCommand */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = str;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
      (document.body || document.documentElement).appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return !!ok;
    } catch (e) {
      return false;
    }
  }

  function closeTimezonePicker(rootEl) {
    if (!rootEl) return;
    rootEl.querySelectorAll('.tz-picker.open').forEach((pk) => {
      pk.classList.remove('open');
      const pop = pk.querySelector('[data-tz-pop]');
      if (pop) pop.classList.add('hidden');
      const trig = pk.querySelector('[data-act="tz-toggle"]');
      if (trig) trig.setAttribute('aria-expanded', 'false');
    });
  }

  function filterTimezonePicker(rootEl, rawQuery) {
    if (!rootEl) return;
    const list = rootEl.querySelector('[data-tz-list]');
    if (!list) return;
    const matchFn = TZ && typeof TZ.fuzzyMatchTimezone === 'function'
      ? TZ.fuzzyMatchTimezone
      : (hay, q) => !q || String(hay || '').toLowerCase().includes(String(q || '').trim().toLowerCase());
    const now = Date.now();
    let shown = 0;
    list.querySelectorAll('.tz-opt').forEach((opt) => {
      const tzId = opt.dataset.tzId || opt.dataset.v || '';
      const meta = TZ && typeof TZ.getOptionMeta === 'function' && tzId
        ? TZ.getOptionMeta(tzId, 'zh', now)
        : null;
      const baseText = meta ? meta.searchText : (opt.textContent || '');
      const hay = opt.dataset.tzIsAuto === '1' ? `${baseText} default auto 默认 跟随浏览器` : baseText;
      const ok = matchFn(hay, rawQuery);
      opt.classList.toggle('hidden', !ok);
      if (ok) shown++;
    });
    const emptyEl = list.querySelector('[data-tz-empty]');
    if (emptyEl) emptyEl.classList.toggle('hidden', shown > 0);
  }

  async function onClick(ev) {
    // 同一次按压越过拖动阈值后，松手产生的点击不再执行面板操作。
    if (draggedSincePress && ev.detail > 0) {
      ev.preventDefault();
      ev.stopPropagation();
      return;
    }
    if (shadow && !ev.target.closest('.tz-picker')) {
      closeTimezonePicker(shadow);
    }
    const b = ev.target.closest('[data-act]');
    if (!b) {
      if (ui.copilot && ui.copilot.muteMenuOpen && !ev.target.closest('.cp-mute-wrap')) {
        ui.copilot.muteMenuOpen = false;
        if (isPanelAllowed() && handle && acct && settings) render();
        else renderCopilotPortal();
      }
      if (ui.replyGuard && ui.replyGuard.muteMenuOpen && !ev.target.closest('.cp-mute-wrap')) {
        ui.replyGuard.muteMenuOpen = false;
        if (ui.replyGuard.modalOpen) renderRgModalPortal();
        else renderCopilotPortal();
      }
      return;
    }
    const act = b.dataset.act;
    const v = b.dataset.v;
    if (ui.copilot && ui.copilot.muteMenuOpen && act !== 'copilot-mute-toggle' && !b.closest('.cp-mute-wrap')) {
      ui.copilot.muteMenuOpen = false;
    }
    if (ui.replyGuard && ui.replyGuard.muteMenuOpen && act !== 'rg-mute-toggle' && !b.closest('.cp-mute-wrap')) {
      ui.replyGuard.muteMenuOpen = false;
    }
    if (act && act.startsWith('seq-')) {
      // 续写与回看：由 sequel.js 处理并自行重绘
      ev.preventDefault();
      await sequelCall('onAction', act, Object.assign({}, b.dataset));
      return;
    }
    if (act && act.startsWith('opp-')) {
      // 选题工作台的入口与写稿面板里的材料：由 opportunity.js 处理并自行重绘
      ev.preventDefault();
      await oppCall('onAction', act, Object.assign({}, b.dataset));
      return;
    }
    if (act === 'collapse' || act === 'expand') {
      ui.collapsed = act === 'collapse';
      await positionSave;
      settings = await S.saveSettings({ collapsed: ui.collapsed });
      if (!ui.collapsed) scheduleTopFormulaCheck(600);
    } else if (act === 'refresh-formula') {
      if (formulaUsesXcos() && handle && acct && settings) {
        // X Creator OS 引擎：先在卡片里写明引擎与发送范围，点「开始解读」才发送
        const key = V.buildModel(acct, settings, Date.now()).topFormulaKey;
        ui.formulaConfirmKey = ui.formulaConfirmKey === key ? '' : key;
        ui.formulaError = '';
        ui.formulaErrorKey = '';
        renderSoon();
        return;
      }
      formulaFailUntil.clear();
      maybeRefreshTopFormula({ force: true });
      return;
    } else if (act === 'formula-start') {
      ui.formulaConfirmKey = '';
      formulaFailUntil.clear();
      maybeRefreshTopFormula({ force: true });
      return;
    } else if (act === 'formula-cancel') {
      ui.formulaConfirmKey = '';
      renderSoon();
      return;
    } else if (act === 'formula-topic-draft') {
      if (!handle || !acct || !settings || !C) return;
      const m = V.buildModel(acct, settings, Date.now());
      const idx = Number(b.dataset.idx);
      const ai = m.aiFormula;
      const fromModel = ai && Array.isArray(ai.topics) && Number.isInteger(idx) ? ai.topics[idx] : '';
      const txtEl = b.querySelector('.ins-topic-txt');
      const topicText = String(fromModel || (txtEl && txtEl.textContent) || '').trim();
      if (!topicText) return;
      const bullets = ai && Array.isArray(ai.bullets) ? ai.bullets : [];
      const ideaHeader = V.L('按近期爆款公式来写：', 'Follow my recent viral formula:');
      const ideaSeed = bullets.length ? `${ideaHeader}\n${bullets.map((x) => `- ${x}`).join('\n')}` : '';
      openCopilotForSource(
        { sourceType: 'formula-topic', authorHandle: '', text: '' },
        settings && settings.copilotTemplate,
        { freeWrite: true, voiceHandle: '', topic: topicText, idea: ideaSeed }
      );
      return;
    } else if (act === 'sync-now') {
      if (ui.showSettings) ui.showSettings = false;
      if (ui.showPro) ui.showPro = false;
      triggerSync('manual');
      return;
    } else if (act === 'pro-panel') {
      ui.showPro = !ui.showPro;
      if (ui.showPro) ui.showSettings = false;
      ui.proNote = '';
      ui.proErr = false;
    } else if (act === 'pro-back') {
      ui.showPro = false;
      ui.proNote = '';
      ui.proErr = false;
    } else if (act === 'settings') {
      ui.showSettings = !ui.showSettings;
      if (ui.showSettings) ui.showPro = false;
      ui.settingsTab = 'general';
      if (!ui.showSettings) ui.exportNote = '';
      else if (S.loadAiKey) {
        S.loadAiKey().then((k) => {
          ui.aiKeyMasked = k ? '••••••••' : '';
          renderSoon();
        }).catch(() => {});
      }
    } else if (act === 'settings-tab') {
      ui.settingsTab = v === 'spirit' ? 'spirit' : 'general';
      if (shadow) {
        shadow.querySelectorAll('[data-act="settings-tab"]').forEach((el) => {
          const on = el.dataset.v === ui.settingsTab;
          el.classList.toggle('on', on);
          el.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        shadow.querySelectorAll('[data-set-pane]').forEach((pane) => {
          pane.classList.toggle('hidden', pane.dataset.setPane !== ui.settingsTab);
        });
        closeTimezonePicker(shadow);
      }
      if (ui.settingsTab === 'spirit' && settings && settings.aiProvider !== 'openai-compatible' && settings.aiProvider !== 'xguru-pro') {
        refreshGrokQuota(false);
      }
      return;
    } else if (act === 'tz-toggle') {
      const pk = b.closest('.tz-picker');
      if (!pk) return;
      const pop = pk.querySelector('[data-tz-pop]');
      const willOpen = !pk.classList.contains('open');
      closeTimezonePicker(shadow);
      if (willOpen && pop) {
        pk.classList.add('open');
        pop.classList.remove('hidden');
        b.setAttribute('aria-expanded', 'true');
        const inp = pk.querySelector('[data-tz-search]');
        if (inp) {
          inp.value = '';
          filterTimezonePicker(shadow, '');
          setTimeout(() => { try { inp.focus(); } catch (e) {} }, 0);
        }
        const activeOpt = pk.querySelector('.tz-opt.on');
        if (activeOpt && typeof activeOpt.scrollIntoView === 'function') {
          activeOpt.scrollIntoView({ block: 'nearest' });
        }
      }
      return;
    } else if (act === 'tz-pick') {
      const pk = b.closest('.tz-picker');
      if (!pk) return;
      pk.dataset.val = v || 'auto';
      pk.querySelectorAll('.tz-opt').forEach((el) => {
        const on = el === b;
        el.classList.toggle('on', on);
        el.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      const flagWrap = pk.querySelector('[data-tz-trig-flag]');
      const cityEl = pk.querySelector('[data-tz-trig-city]');
      const subEl = pk.querySelector('[data-tz-trig-sub]');
      const offEl = pk.querySelector('[data-tz-trig-off]');
      const flagCode = b.dataset.tzFlag || 'UTC';
      if (flagWrap && V && V.FLAG_SVGS) {
        flagWrap.innerHTML = `<span class="tz-flag-wrap" aria-hidden="true">${V.FLAG_SVGS[flagCode] || V.FLAG_SVGS.UTC}</span>`;
      }
      if (cityEl) cityEl.textContent = b.dataset.tzCity || '';
      if (subEl) {
        if (b.dataset.tzIsAuto === '1') {
          subEl.innerHTML = `<span class="tz-tag">${V.esc(V.L('默认', 'Auto'))}</span>`;
        } else if (b.dataset.tzReg) {
          subEl.innerHTML = `<span class="tz-reg">${V.esc(b.dataset.tzReg)}</span>`;
        } else {
          subEl.innerHTML = '';
        }
      }
      if (offEl) offEl.textContent = b.dataset.tzOff || '';
      closeTimezonePicker(shadow);
      return;
    } else if (act === 'open-exposure') {
      openExposureModal(v);
      return;
    } else if (act === 'share') {
      if (window.XP.share) window.XP.share.open(V.buildModel(acct, settings, Date.now()), { dark: isDark() });
      return;
    } else if (act === 'settings-back') {
      ui.showSettings = false;
      ui.settingsTab = 'general';
      ui.exportNote = '';
    } else if (act === 'export-log') {
      await exportDiagnosticLog();
      return;
    } else if (act === 'dismiss-onboard') {
      if (ev.target.closest('[data-stop]') && !b.classList.contains('ob-close') && !b.classList.contains('ob-skip')) return;
      ui.dismissOnboard = true;
      ui.onboardModal = false;
      persistOnboardDismissed();
      logEvent('info', 'onboard.modal_dismissed', {});
      syncMount();
    } else if (act === 'celebrate-next-spirit') {
      ui.celebrateStep = 'spirit';
      if (ui.celebratePersonaDraft === undefined) {
        ui.celebratePersonaDraft = (settings && settings.copilotPersona) || '';
      }
      render();
      return;
    } else if (act === 'celebrate-back') {
      ui.celebrateStep = 'welcome';
      render();
      return;
    } else if (act === 'celebrate-persona-chip') {
      const chip = String(v || '').trim();
      if (!chip) return;
      const ta = shadow.querySelector('[data-celeb-persona]');
      const cur = String(ta ? ta.value : (ui.celebratePersonaDraft !== undefined ? ui.celebratePersonaDraft : (settings && settings.copilotPersona) || '')).trim();
      const parts = cur ? cur.split(/[；;]+/).map((s) => s.trim()).filter(Boolean) : [];
      const idx = parts.indexOf(chip);
      if (idx < 0) parts.push(chip);
      else parts.splice(idx, 1);
      ui.celebratePersonaDraft = parts.join(V.L('；', '; ')).slice(0, 2000);
      if (ta) {
        ta.value = ui.celebratePersonaDraft;
        ta.focus();
      }
      if (shadow) {
        shadow.querySelectorAll('.celeb-spirit-card').forEach((card) => {
          const on = parts.includes(String(card.dataset.v || '').trim());
          card.classList.toggle('on', on);
          card.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
      }
      return;
    } else if (act === 'celebrate-save-spirit' || act === 'celebrate-open-api' || act === 'celebrate-open-pro') {
      const ta = shadow.querySelector('[data-celeb-persona]');
      const raw = ta ? ta.value : (ui.celebratePersonaDraft !== undefined ? ui.celebratePersonaDraft : (settings && settings.copilotPersona) || '');
      const cleaned = C ? C.normalizePersona(raw) : String(raw || '').trim().slice(0, 2000);
      settings = await S.saveSettings({ copilotPersona: cleaned });
      scheduleAutoCloudSync();
      ui.celebrateModal = false;
      ui.celebrateStep = 'welcome';
      ui.celebratePersonaDraft = undefined;
      if (handle && acct && (!acct.onboardCelebrated || !acct.onboardHomeHintPending)) {
        acct = await S.update(handle, (a) => {
          a.onboardCelebrated = true;
          a.onboardHomeHintPending = true;
        });
      }
      logEvent('info', 'onboard.spirit_saved', { hasPersona: !!cleaned, openApi: act === 'celebrate-open-api', openPro: act === 'celebrate-open-pro' });
      if (act === 'celebrate-open-api') {
        ui.showSettings = true;
        ui.settingsTab = 'spirit';
        ui.collapsed = false;
        syncMount();
        setTimeout(() => {
          const el = shadow && shadow.querySelector('[data-set-choice="aiProvider"]');
          if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }, 60);
        return;
      }
      if (act === 'celebrate-open-pro') {
        ui.showPro = true;
        ui.showSettings = false;
        ui.proNote = '';
        ui.proErr = false;
        ui.collapsed = false;
        syncMount();
        return;
      }
      if (!HOME_PATH.test(location.pathname)) {
        location.assign('https://x.com/home');
        return;
      }
      syncMount();
    } else if (act === 'dismiss-celebrate' || act === 'celebrate-home') {
      if (act === 'dismiss-celebrate' && ev.target.closest('[data-stop]') && !b.classList.contains('ob-close') && !b.classList.contains('celeb-btn')) return;
      ui.celebrateModal = false;
      ui.celebrateStep = 'welcome';
      ui.celebratePersonaDraft = undefined;
      if (handle && acct && (!acct.onboardCelebrated || !acct.onboardHomeHintPending)) {
        acct = await S.update(handle, (a) => {
          a.onboardCelebrated = true;
          a.onboardHomeHintPending = true;
        });
      }
      logEvent('info', 'onboard.celebrate_done', { goHome: act === 'celebrate-home' });
      if (act === 'celebrate-home' && !HOME_PATH.test(location.pathname)) {
        location.assign('https://x.com/home');
        return;
      }
      syncMount();
    } else if (act === 'set-choice') {
      const grp = b.closest('[data-set-choice]');
      if (grp) {
        grp.dataset.val = v;
        grp.querySelectorAll('[data-act="set-choice"]').forEach((el) => el.classList.toggle('on', el === b));
        if (grp.dataset.setChoice === 'aiProvider') {
          const box = shadow.querySelector('[data-api-box]');
          if (box) box.classList.toggle('hidden', v !== 'openai-compatible');
          const proBox = shadow.querySelector('[data-pro-ai-box]');
          if (proBox) proBox.classList.toggle('hidden', v !== 'xguru-pro');
          const grokBox = shadow.querySelector('[data-grok-quota-box]');
          if (grokBox) grokBox.classList.toggle('hidden', v === 'openai-compatible' || v === 'xguru-pro');
          const xcosNote = shadow.querySelector('[data-xcos-engine-note]');
          if (xcosNote && XD) xcosNote.classList.toggle('hidden', XD.currentEngine(Object.assign({}, settings, { aiProvider: v }), SAFE).id !== 'xcos');
          if (v === 'x-grok') refreshGrokQuota(false);
        }
      }
      return;
    } else if (act === 'refresh-grok-quota') {
      refreshGrokQuota(true);
      return;
    } else if (act === 'copilot-open-ai-settings') {
      if (ui.copilot) ui.copilot.open = false;
      ui.showPro = false;
      ui.showSettings = true;
      ui.settingsTab = 'spirit';
      if (S.loadAiKey) {
        S.loadAiKey().then((k) => {
          ui.aiKeyMasked = k ? '••••••••' : '';
          renderSoon();
        }).catch(() => {});
      }
      renderCopilotPortal();
      render();
      refreshGrokQuota(false);
      return;
    } else if (act === 'pro-connect') {
      const inp = shadow && shadow.querySelector('[data-pro-token-inp]');
      const token = String(inp ? inp.value : '').trim();
      if (!/^xgp_[a-f0-9]{32}$/i.test(token)) {
        ui.proErr = true;
        ui.proNote = V.L('请输入有效的 xgp_ 开头 Pro Token', 'Enter a valid Pro Token starting with xgp_');
        render();
        return;
      }
      ui.proBusy = true;
      ui.proErr = false;
      ui.proNote = '';
      render();
      chrome.runtime.sendMessage({ type: 'xguru:pro-status', token }, async (res) => {
        ui.proBusy = false;
        if (!res || !res.ok || !res.data || !res.data.active) {
          ui.proErr = true;
          ui.proNote = (res && res.error) || V.L('订阅未激活或 Token 无效', 'Subscription inactive or invalid token');
          render();
          return;
        }
        if (S.saveProToken) await S.saveProToken(token);
        settings = await S.saveSettings({
          proActive: true,
          proEmail: res.data.email || '',
          proPlan: res.data.plan || 'pro',
          proPeriodEnd: res.data.currentPeriodEnd || '',
          proSyncedAt: res.data.syncUpdatedAt || '',
        });
        ui.officialPacks = null;
        ui.officialPacksMode = '';
        ui.proErr = false;
        ui.proNote = V.L('已激活 XGuru Pro，可直接云端备份或启用托管 AI', 'XGuru Pro activated!');
        formulaFailUntil.clear();
        render();
        scheduleTopFormulaCheck(600);
        if (res.data.syncUpdatedAt) {
          runProCloudPull({ silent: false, prefixNote: V.L('已激活 XGuru Pro，并已自动恢复云端数据', 'XGuru Pro active — restored cloud backup') });
        } else {
          const localBms = (acct && acct.benchmarks && Array.isArray(acct.benchmarks.list)) ? acct.benchmarks.list.length : 0;
          if (localBms > 0 || (settings && settings.copilotPersona)) {
            scheduleAutoCloudSync(800);
          }
        }
      });
      return;
    } else if (act === 'pro-disconnect') {
      if (S.saveProToken) await S.saveProToken('');
      ui.officialPacks = null;
      ui.officialPacksMode = '';
      const fallbackProvider = settings && settings.aiProvider === 'xguru-pro' ? 'x-grok' : (settings && settings.aiProvider);
      settings = await S.saveSettings({
        proActive: false,
        proEmail: '',
        proPlan: '',
        proPeriodEnd: '',
        aiProvider: fallbackProvider || 'x-grok',
      });
      ui.proErr = false;
      ui.proNote = V.L('已断开 Pro 连接，本机数据与免费功能不受影响', 'Disconnected Pro (local data preserved)');
      render();
      return;
    } else if (act === 'pro-sync-push') {
      await runProCloudPush({ silent: false });
      return;
    } else if (act === 'pro-sync-pull') {
      await runProCloudPull({ silent: false });
      return;
    } else if (act === 'pro-open-packs') {
      ui.showPro = false;
      ui.bmDetailHandle = null;
      ui.bmAddOpen = false;
      ui.bmPackMode = 'official';
      ui.bmPackNotice = '';
      settings = await S.saveSettings({ panelTab: 'benchmarks' });
      render();
      loadOfficialPacksCatalog({ force: false });
      return;
    } else if (act === 'panel-tab') {
      settings = await S.saveSettings({ panelTab: v });
      if (v === 'radar') checkRadarAutoSync();
      else if (v === 'benchmarks') checkBenchmarkAutoSync();
      else if (v === 'me') scheduleTopFormulaCheck(600);
    } else if (act === 'radar-filter') {
      settings = await S.saveSettings({ radarFilter: v });
    } else if (act === 'radar-sync') {
      triggerRadarSync('manual');
      return;
    } else if (act === 'radar-smart') {
      ui.radarSmart = newRadarSmart();
      await updateAccount(handle, (a) => { PF.savePrefs(a, { enabled: !PF.readPrefs(a).enabled }); });
    } else if (act === 'radar-smart-feed') {
      await updateAccount(handle, (a) => { PF.savePrefs(a, { feed: !PF.readPrefs(a).feed }); });
    } else if (act === 'radar-smart-fold') {
      await updateAccount(handle, (a) => { PF.savePrefs(a, { fold: !PF.readPrefs(a).fold }); });
    } else if (act === 'radar-smart-engage') {
      await updateAccount(handle, (a) => { PF.savePrefs(a, { engage: !PF.readPrefs(a).engage }); });
    } else if (act === 'radar-smart-unhandle') {
      await xcosCall('unhandle', v, b.dataset.h);
    } else if (act === 'radar-smart-edit') {
      ui.radarSmart = Object.assign(newRadarSmart(), { edit: !ui.radarSmart.edit });
    } else if (act === 'radar-smart-save') {
      const form = b.closest('[data-rp-form]');
      ui.radarSmart = newRadarSmart();
      // 表单打开期间切换了账号：不保存，重绘成当前账号的内容
      if (form && form.dataset.rpForm.toLowerCase() === handle.toLowerCase()) {
        const patch = {};
        form.querySelectorAll('[data-rp]').forEach((ta) => { patch[ta.dataset.rp] = ta.value; });
        await updateAccount(handle, (a) => { PF.savePrefs(a, patch); });
      }
    } else if (act === 'radar-smart-open') {
      const st = ui.radarSmart;
      if (v === 'more' || v === 'low' || v === 'rejected' || v === 'handled') st[v] = !st[v];
      else if (v === 'votes') st.votes = st.votes ? 0 : 20;
      else if (v === 'votes-more') st.votes += 20;
      else st.similar = st.similar === v ? '' : v;
    } else if (act === 'radar-smart-vote') {
      const n = Number(b.dataset.vote);
      ui.radarSmart.undo = n < 0 ? { id: v, at: Number(b.dataset.at) } : null;
      await voteRadar(v, n, b.dataset.h);
    } else if (act === 'radar-smart-forget') {
      if (!confirm(V.L(
        `清空 @${handle} 点过的 ✓ / ✕？\n\n学习从头开始，点过 ✕ 的帖子会重新参加排序。关注的主题不受影响。`,
        `Clear the ✓ / ✕ votes for @${handle}?\n\nLearning starts over and posts marked ✕ can show up again. Your topics are kept.`
      ) + (ui.cloud ? V.L('\n\n已连接云端同步：其他电脑上的反馈也会一起清空。', '\n\nCloud sync is on: feedback on your other computers is cleared too.') : ''))) return;
      await updateAccount(handle, (a) => { LN.reset(a, Date.now()); });
    } else if (act === 'bm-track') {
      settings = await S.saveSettings({ bmTrack: v });
    } else if (act === 'bm-toggle-add') {
      const hasBms = !!(acct && acct.benchmarks && Array.isArray(acct.benchmarks.list) && acct.benchmarks.list.length);
      const curOpen = ui.bmAddOpen != null ? Boolean(ui.bmAddOpen) : !hasBms;
      ui.bmAddOpen = !curOpen;
      ui.bmAddError = '';
    } else if (act === 'bm-add-submit') {
      const inp = shadow.querySelector('[data-bm-input]');
      const raw = inp ? inp.value : '';
      const h = B ? B.normalizeHandle(raw) : null;
      if (!h) {
        ui.bmAddError = V.L('请输入有效的 @handle 或 x.com 主页链接', 'Enter a valid @handle or x.com URL');
        render();
        return;
      }
      const now = Date.now();
      let created = null;
      acct = await S.update(handle, (a) => {
        created = B.addBenchmark(a, { handle: h, track: (settings && settings.bmTrack !== 'all') ? settings.bmTrack : 'custom' }, now);
      });
      ui.bmAddError = '';
      ui.bmAddOpen = false;
      render();
      if (created) {
        fetchBenchmarkOne(created.handle);
        scheduleAutoCloudSync();
      }
      return;
    } else if (act === 'bm-add-preset' || act === 'bm-quick-add' || act === 'bm-cand-add') {
      if (!B || !v) return;
      const now = Date.now();
      const preset = B.PRESET_CREATORS.find((p) => p.handle.toLowerCase() === v.toLowerCase());
      const fromRadar = act === 'bm-quick-add' && R.radarTweets(acct).find((t) => String(t.authorHandle || '').toLowerCase() === v.toLowerCase());
      const fromCand = act === 'bm-cand-add' && acct && acct.benchmarks && acct.benchmarks.candidates.find((c) => c.handle.toLowerCase() === v.toLowerCase());
      const activeTrack = (settings && settings.bmTrack && settings.bmTrack !== 'all') ? settings.bmTrack : 'custom';
      const candMeta = Object.assign({}, fromCand || { handle: v }, {
        track: (fromCand && fromCand.track && fromCand.track !== 'custom') ? fromCand.track : activeTrack,
      });
      const meta = preset || (fromRadar ? {
        handle: fromRadar.authorHandle,
        name: fromRadar.authorName,
        avatar: fromRadar.authorAvatar,
        userId: fromRadar.authorUserId,
        followers: fromRadar.authorFollowers,
      } : (act === 'bm-cand-add' ? candMeta : { handle: v }));
      acct = await S.update(handle, (a) => {
        B.addBenchmark(a, meta, now);
      });
      scheduleAutoCloudSync();
      render();
      fetchBenchmarkOne(meta.handle || v);
      scheduleAutoCloudSync();
      return;
    } else if (act === 'bm-add-track') {
      if (!B || !v) return;
      const now = Date.now();
      acct = await S.update(handle, (a) => { B.addPresetTrack(a, v, now); });
      ui.bmAddOpen = false;
      render();
      const stale = B.pickNextStaleBenchmarks(acct, now, { staleMs: 60000, maxCount: 4 });
      if (stale.length) syncBenchmarkBatch(stale);
      scheduleAutoCloudSync();
      return;
    } else if (act === 'bm-toggle-cand') {
      ui.bmCandOpen = !ui.bmCandOpen;
    } else if (act === 'bm-cand-dismiss') {
      if (B && v) acct = await S.update(handle, (a) => { B.dismissCandidate(a, v); });
    } else if (act === 'bm-open') {
      ui.bmDetailHandle = v;
      ui.bmStyleEditing = false;
      ui.bmStyleDraft = '';
      ui.bmStyleError = '';
      ui.bmPackMode = null;
      render();
      const bm = B && acct ? B.findBenchmark(acct, v) : null;
      if (bm && !B.isCacheFresh(bm, Date.now())) fetchBenchmarkOne(bm.handle);
      return;
    } else if (act === 'bm-back') {
      ui.bmDetailHandle = null;
      ui.bmStyleEditing = false;
      ui.bmStyleDraft = '';
      ui.bmStyleError = '';
    } else if (act === 'bm-write-as') {
      const bm = B && acct && v ? B.findBenchmark(acct, v) : null;
      if (!bm) return;
      openCopilotForSource(
        { sourceType: 'bm-free', authorHandle: bm.handle, authorName: bm.name || bm.handle, text: '' },
        'voice_native',
        { voiceHandle: bm.handle, freeWrite: true }
      );
      return;
    } else if (act === 'bm-style-extract') {
      if (v) extractStyleCardForBenchmark(v);
      return;
    } else if (act === 'bm-style-edit') {
      const bm = B && acct && v ? B.findBenchmark(acct, v) : null;
      ui.bmStyleEditing = true;
      ui.bmStyleEditFor = (bm && bm.handle) || '';
      ui.bmStyleDraft = (bm && bm.styleCard && bm.styleCard.text) || '';
      ui.bmStyleError = '';
    } else if (act === 'bm-style-cancel') {
      ui.bmStyleEditing = false;
      ui.bmStyleDraft = '';
      ui.bmStyleError = '';
    } else if (act === 'bm-style-clear') {
      if (B && handle && acct && v) {
        acct = await S.update(handle, (a) => {
          B.saveBenchmarkStyleCard(a, v, '', { now: Date.now(), isEdited: true });
        });
        scheduleAutoCloudSync();
      }
      ui.bmStyleEditing = false;
      ui.bmStyleDraft = '';
      ui.bmStyleError = '';
    } else if (act === 'bm-style-save') {
      const inp = b.closest('.bm-style-card') && b.closest('.bm-style-card').querySelector('.bm-style-inp');
      const rawVal = inp ? inp.value : ui.bmStyleDraft;
      if (B && handle && acct && v) {
        acct = await S.update(handle, (a) => {
          B.saveBenchmarkStyleCard(a, v, rawVal, { now: Date.now(), isEdited: true });
        });
        scheduleAutoCloudSync();
      }
      ui.bmStyleEditing = false;
      ui.bmStyleDraft = '';
      ui.bmStyleError = '';
    } else if (act === 'bm-pack-export-open') {
      const next = ui.bmPackMode === 'export' ? null : 'export';
      ui.bmPackMode = next;
      ui.bmPackNotice = '';
      if (next === 'export') {
        const list = (acct && acct.benchmarks && Array.isArray(acct.benchmarks.list)) ? acct.benchmarks.list : [];
        ui.bmPackSelected = list.map((item) => String(item && item.handle || '').toLowerCase()).filter(Boolean);
      }
    } else if (act === 'bm-pack-import-open') {
      const next = ui.bmPackMode === 'import' ? null : 'import';
      ui.bmPackMode = next;
      ui.bmPackNotice = '';
      ui.bmPackInput = '';
      ui.bmPackUpdateCards = false;
    } else if (act === 'bm-pack-official-open') {
      const next = ui.bmPackMode === 'official' ? null : 'official';
      ui.bmPackMode = next;
      ui.bmPackNotice = '';
      render();
      if (next === 'official') loadOfficialPacksCatalog({ force: false });
      return;
    } else if (act === 'bm-pack-official-refresh') {
      ui.bmPackNotice = '';
      loadOfficialPacksCatalog({ force: true });
      return;
    } else if (act === 'bm-pack-official-install') {
      if (!B || !handle || !acct) return;
      const packs = Array.isArray(ui.officialPacks) ? ui.officialPacks : [];
      const pack = packs.find((p) => p && p.id === v);
      if (!settings || !settings.proActive || !pack || !Array.isArray(pack.creators) || !pack.creators.length) {
        ui.showPro = true;
        render();
        return;
      }
      const now = Date.now();
      const lang = V.resolveLang(settings && settings.lang);
      const packTitle = lang === 'en' ? (pack.titleEn || pack.titleZh || pack.id) : (pack.titleZh || pack.titleEn || pack.id);
      let res = { addedHandles: [], updatedHandles: [], skippedHandles: [] };
      acct = await S.update(handle, (a) => {
        res = B.importBenchmarkPack(a, { title: packTitle, creators: pack.creators }, {
          updateExistingStyleCard: true,
          now,
        });
      });
      const addedCount = res.addedHandles.length;
      const cardCount = pack.creators.filter((c) => c && c.styleCard).length;
      ui.bmPackNotice = addedCount > 0
        ? V.L(
          `已导入「${packTitle}」：新增 ${addedCount} 位，已同步 ${cardCount} 张风格卡`,
          `Installed "${packTitle}": +${addedCount} creators, ${cardCount} style cards synced`
        )
        : V.L(
          `已刷新「${packTitle}」：全部 ${res.updatedHandles.length || cardCount} 位风格卡已同步最新`,
          `Updated "${packTitle}": ${res.updatedHandles.length || cardCount} style cards refreshed`
        );
      ui.bmAddOpen = false;
      render();
      scheduleAutoCloudSync();
      if (res.addedHandles.length && !isRateLimited()) {
        const targets = res.addedHandles
          .slice(0, 8)
          .map((h) => B.findBenchmark(acct, h))
          .filter(Boolean);
        if (targets.length) syncBenchmarkBatch(targets);
      }
      return;
    } else if (act === 'bm-pack-close') {
      ui.bmPackMode = null;
      ui.bmPackNotice = '';
    } else if (act === 'bm-pack-toggle-item') {
      const low = String(v || '').toLowerCase();
      if (!low) return;
      const list = (acct && acct.benchmarks && Array.isArray(acct.benchmarks.list)) ? acct.benchmarks.list : [];
      const cur = Array.isArray(ui.bmPackSelected)
        ? ui.bmPackSelected.slice()
        : list.map((item) => String(item && item.handle || '').toLowerCase()).filter(Boolean);
      const idx = cur.indexOf(low);
      if (idx >= 0) cur.splice(idx, 1);
      else cur.push(low);
      ui.bmPackSelected = cur;
      ui.bmPackNotice = '';
    } else if (act === 'bm-pack-toggle-cards') {
      ui.bmPackIncludeCards = b.tagName === 'INPUT' ? Boolean(b.checked) : !(ui.bmPackIncludeCards !== false);
      ui.bmPackNotice = '';
      return;
    } else if (act === 'bm-pack-toggle-update-cards') {
      ui.bmPackUpdateCards = b.tagName === 'INPUT' ? Boolean(b.checked) : !ui.bmPackUpdateCards;
      return;
    } else if (act === 'bm-pack-copy') {
      if (!B || !acct) return;
      const list = (acct.benchmarks && Array.isArray(acct.benchmarks.list)) ? acct.benchmarks.list : [];
      const selSet = Array.isArray(ui.bmPackSelected)
        ? new Set(ui.bmPackSelected.map((x) => String(x || '').toLowerCase()))
        : new Set(list.map((x) => String(x && x.handle || '').toLowerCase()));
      const selected = list.filter((item) => item && selSet.has(String(item.handle || '').toLowerCase()));
      if (!selected.length) return;
      const lang = V.resolveLang(settings && settings.lang);
      const pack = B.exportBenchmarkPack(selected, {
        includeStyleCards: ui.bmPackIncludeCards !== false,
        lang,
      });
      const copied = await copyTextToClipboard(pack.shareText);
      ui.bmPackNotice = copied
        ? V.L(`已复制 ${pack.count} 位分身包，可直接发给好友或微信群`, `Copied ${pack.count}-creator pack — paste to share`)
        : V.L('复制失败，请检查浏览器剪贴板权限', 'Copy failed — check clipboard permission');
    } else if (act === 'bm-pack-confirm-import') {
      if (!B || !handle || !acct) return;
      const inp = shadow && shadow.querySelector('.bm-pack-inp');
      const raw = inp ? inp.value : ui.bmPackInput;
      const parsed = B.parseBenchmarkPack(raw);
      if (!parsed || !parsed.ok) {
        ui.bmPackNotice = V.L('未识别到有效的分身分享码', 'Invalid share pack code');
        render();
        return;
      }
      const now = Date.now();
      let res = { addedHandles: [], updatedHandles: [], skippedHandles: [] };
      acct = await S.update(handle, (a) => {
        res = B.importBenchmarkPack(a, parsed, {
          updateExistingStyleCard: Boolean(ui.bmPackUpdateCards),
          now,
        });
      });
      ui.bmPackInput = '';
      ui.bmPackMode = null;
      ui.bmAddOpen = false;
      ui.bmPackNotice = '';
      render();
      scheduleAutoCloudSync();
      if (res.addedHandles.length && !isRateLimited()) {
        const targets = res.addedHandles
          .slice(0, 8)
          .map((h) => B.findBenchmark(acct, h))
          .filter(Boolean);
        if (targets.length) syncBenchmarkBatch(targets);
      }
      return;
    } else if (act === 'bm-refresh-one') {
      if (v) fetchBenchmarkOne(v);
      return;
    } else if (act === 'bm-remove') {
      if (B && v) {
        acct = await S.update(handle, (a) => { B.removeBenchmark(a, v); });
        ui.bmDetailHandle = null;
        scheduleAutoCloudSync();
      }
    } else if (act === 'bm-sync-all') {
      const list = (acct && acct.benchmarks && acct.benchmarks.list) || [];
      if (list.length) syncBenchmarkBatch(list.slice(0, 8));
      return;
    } else if (act === 'bm-range') {
      settings = await S.saveSettings({ bmRange: Number(v) === 30 ? 30 : 7 });
    } else if (act === 'bm-sort') {
      settings = await S.saveSettings({ bmSort: v === 'velocity' ? 'velocity' : 'views' });
    } else if (act === 'copilot-open') {
      let src = null;
      const srcKind = b.dataset.src;
      if (srcKind === 'radar') {
        const hit = R.radarTweets(acct).find((t) => String(t.id) === String(v));
        if (hit) src = Object.assign({}, hit, { sourceType: 'radar' });
      } else if (srcKind === 'bm' && acct && B) {
        const bm = B.findBenchmark(acct, b.dataset.bm);
        const hit = bm && (bm.posts || []).find((p) => String(p.id) === String(v));
        if (hit) src = Object.assign({}, hit, { authorHandle: bm.handle, authorName: bm.name, sourceType: 'bm' });
      }
      if (src) openCopilotForSource(src, settings && settings.copilotTemplate);
      return;
    } else if (act === 'copilot-voice') {
      if (!ui.copilot || ui.copilot.loading) return;
      await switchCopilotVoice(v || '');
      return;
    } else if (act === 'copilot-voice-refresh') {
      const targetH = v || (ui.copilot && ui.copilot.voiceHandle);
      if (targetH) fetchBenchmarkOne(targetH);
      return;
    } else if (act === 'copilot-go-bm') {
      // 这个页面没有主面板：跳去对标库等于窗口直接消失，改为就地打开输入框（X Creator OS）
      if (ui.copilot && xcosWritingOn() && !isPanelAllowed()) {
        ui.copilot.quickVoiceOpen = true;
        renderCopilotUi();
        return;
      }
      if (ui.copilot) ui.copilot.open = false;
      ui.bmDetailHandle = null;
      ui.bmAddOpen = true;
      settings = await S.saveSettings({ panelTab: 'benchmarks' });
      render();
      return;
    } else if (act === 'copilot-quick-voice-toggle') {
      if (!ui.copilot) return;
      ui.copilot.quickVoiceOpen = !ui.copilot.quickVoiceOpen;
      ui.copilot.quickVoiceError = '';
      renderCopilotUi();
      return;
    } else if (act === 'copilot-quick-voice-submit' || act === 'copilot-quick-voice-author') {
      if (!ui.copilot || !B || !handle || !acct) return;
      const rootScope = copilotWrap && copilotWrap.contains(b) ? copilotShadow : shadow;
      const inp = rootScope && rootScope.querySelector('.cp-quick-voice-inp');
      const h = resolveQuickVoice(v, inp ? inp.value : ui.copilot.quickVoiceDraft, ui.copilot.quickVoiceIdx);
      // 焦点还在输入框里时面板头部不重绘（避免打断输入）：先移开，输入框才会收起、报错才会显示
      if (inp) inp.blur();
      if (!h) {
        ui.copilot.quickVoiceError = quickVoiceErrorText();
        renderCopilotUi();
        return;
      }
      const now = Date.now();
      const src = ui.copilot.source || {};
      const meta = { handle: h, track: 'custom' };
      if (src.authorHandle && src.authorHandle.toLowerCase() === h.toLowerCase() && src.authorName) {
        meta.name = src.authorName;
      }
      acct = await S.update(handle, (a) => {
        B.addBenchmark(a, meta, now);
      });
      scheduleAutoCloudSync();
      ui.copilot.quickVoiceDraft = '';
      ui.copilot.quickVoiceIdx = 0;
      ui.copilot.quickVoiceOpen = false;
      ui.copilot.quickVoiceError = '';
      await switchCopilotVoice(h);
      return;
    } else if (act === 'copilot-style-card-open') {
      const targetH = v || (ui.copilot && ui.copilot.voiceHandle);
      const bm = B && acct && targetH ? B.findBenchmark(acct, targetH) : null;
      if (!bm) return;
      // X Creator OS：就在这个窗口里展开风格卡（含发送范围说明），不关掉窗口；关闭 X Creator OS 时与上游相同
      if (ui.copilot && xcosWritingOn()) {
        toggleVoiceStyleCard(ui.copilot, bm);
        return;
      }
      if ((!bm.styleCard || !String(bm.styleCard.text || '').trim()) && !styleCardNeedsDisclosure()) {
        extractStyleCardForBenchmark(bm.handle);
        return;
      }
      if (ui.copilot) ui.copilot.open = false;
      ui.bmDetailHandle = bm.handle;
      ui.bmStyleEditing = false;
      settings = await S.saveSettings({ panelTab: 'benchmarks' });
      render();
      return;
    } else if (act === 'copilot-tpl') {
      if (!ui.copilot || !v || ui.copilot.templateId === v) return;
      cacheCurrentCopilotDraft();
      ui.copilot.templateId = v;
      if (!tryRestoreCachedDraft()) syncCoarseAfterTplSwitch(ui.copilot);
      const isReply = ui.copilot.mode === 'reply' || Boolean(ui.copilot.source && ui.copilot.source.isReply);
      // 粗鄙流不保存为默认写稿风格（规范：不设为强制默认）
      if (v !== 'voice_native' && !(XC && v === XC.STYLE_ID)) {
        settings = await S.saveSettings(isReply ? { copilotReplyTemplate: v } : { copilotTemplate: v });
      }
      renderCopilotUi();
      return;
    } else if (act === 'copilot-send') {
      /* 「怎么发」：只改发到哪里，写法不动。按这种发法写过的换回那一份，没写过的留着现在这份并提示可以重新生成 */
      const cp = ui.copilot;
      if (!cp || cp.publishing || cp.loading || !C.SEND_AS.includes(v) || !C.sendAsOf(cp) || cp.sendAs === v) return;
      cacheCurrentCopilotDraft();
      cp.sendAs = v;
      cp.fillNote = '';
      cp.fillNoteKind = '';
      if (cp.research && !(XC && cp.templateId === XC.STYLE_ID)) tryRestoreCachedDraft();
      scheduleDraftSave(cp);
      renderCopilotUi();
      return;
    } else if (act === 'copilot-drafts-toggle') {
      if (!ui.copilot) return;
      ui.copilot.draftsOpen = !ui.copilot.draftsOpen;
      renderCopilotUi();
      return;
    } else if (act === 'copilot-draft-open') {
      const saved = savedDrafts.get(String(v || ''));
      if (saved) restoreSavedDraft(saved);
      return;
    } else if (act === 'copilot-draft-del') {
      forgetSavedDraft(String(v || ''));
      renderCopilotUi();
      return;
    } else if (act === 'xcos-page-reload') {
      /* 扩展更新后，没刷新的页面：只在用户点「刷新页面」时刷新 */
      location.reload();
      return;
    } else if (act === 'copilot-draft-fresh') {
      /* 「重新写」：同一条素材从头开始；原来那份仍在「未发布草稿」里 */
      const old = ui.copilot;
      if (!old || old.loading) return;
      openCopilotForSource(old.source, old.templateId, {
        mode: isCopilotReply(old) ? 'reply' : 'post',
        sendAs: C.sendAsOf(old),
        freeWrite: old.freeWrite,
        fromBreakdown: old.fromBreakdown,
        voiceHandle: old.voiceHandle,
        replyTargetEl: old.replyTargetEl,
        inlineComposerEl: old.inlineComposerEl,
        noContextFetch: old.noContextFetch,
        startFresh: true,
      });
      return;
    } else if (act === 'copilot-expertise') {
      /* 「专业视角」开关：只对这次面板有效，不保存；已生成过时与换写法相同，提示重新生成（有对应缓存时直接恢复） */
      const cur = ui.copilot ? copilotExpertise(ui.copilot) : null;
      if (!cur) return;
      cacheCurrentCopilotDraft();
      ui.copilot.expertise = !cur.on;
      tryRestoreCachedDraft();
      renderCopilotUi();
      return;
    } else if (act === 'copilot-lang') {
      /* 「语言」一行：只对这次面板有效，不保存；已生成过时提示重新生成（有对应缓存时直接恢复） */
      if (!ui.copilot || !XD || typeof XD.normalizeLangPick !== 'function') return;
      const next = XD.normalizeLangPick(v);
      if (next === copilotLangPick(ui.copilot)) return;
      cacheCurrentCopilotDraft();
      ui.copilot.langPick = next;
      tryRestoreCachedDraft();
      renderCopilotUi();
      return;
    } else if (act === 'copilot-start' || act === 'copilot-tpl-regen') {
      if (!ui.copilot) return;
      generateCopilotDraft(false);
      return;
    } else if (act === 'copilot-topic-clear') {
      if (!ui.copilot) return;
      ui.copilot.topic = '';
      const rootScope = copilotWrap && copilotWrap.contains(b) ? copilotShadow : shadow;
      const inp = rootScope && rootScope.querySelector('.cp-topic-inp');
      if (inp) inp.value = '';
      if (isPanelAllowed() && handle && acct && settings) render();
      else renderCopilotPortal();
      const nextInp = rootScope && rootScope.querySelector('.cp-topic-inp');
      if (nextInp && typeof nextInp.focus === 'function') nextInp.focus();
      return;
    } else if (act === 'copilot-idea-clear') {
      if (!ui.copilot) return;
      ui.copilot.idea = '';
      const rootScope = copilotWrap && copilotWrap.contains(b) ? copilotShadow : shadow;
      const inp = rootScope && rootScope.querySelector('.cp-idea-inp');
      if (inp) inp.value = '';
      if (isPanelAllowed() && handle && acct && settings) render();
      else renderCopilotPortal();
      return;
    } else if (act === 'copilot-alt' || act === 'copilot-pick') {
      if (!ui.copilot) return;
      const rootScope = copilotWrap && copilotWrap.contains(b) ? copilotShadow : shadow;
      ui.copilot.userEdited = false;
      ui.copilot.userPicked = true;
      selectCopilotDraft(rootScope, Number(v), act === 'copilot-pick');
      if (rootScope === copilotShadow) return;
    } else if (act === 'xcos-note-toggle') {
      // 「AI 引擎」说明的折叠 / 展开：只改显示，不调用模型
      if (V && typeof V.setXcosNoteOpen === 'function') V.setXcosNoteOpen(!V.isXcosNoteOpen());
      renderCopilotUi();
      if (ui.replyGuard && ui.replyGuard.settingsModalOpen) renderRgModalPortal();
      return;
    } else if (act === 'xcos-open-options') {
      xcosCall('openOptions');
      return;
    } else if (act === 'cloud-sync') {
      try {
        chrome.runtime.sendMessage({ type: 'xcos:open-options', section: 'sync' }, () => { void chrome.runtime.lastError; });
      } catch (e) { /* 扩展更新过：刷新页面后恢复 */ }
      return;
    } else if (act === 'coarse-opt') {
      const cp = ui.copilot;
      if (!cp || !XC || cp.loading) return;
      const co = ensureCoarseState(cp);
      co.opts = XC.setOption(co.opts, b.dataset.k, v);
      renderCopilotUi();
      return;
    } else if (act === 'coarse-angle') {
      const cp = ui.copilot;
      if (!cp || !XC || !cp.coarse || cp.loading || !cp.coarse.result) return;
      const a = (cp.coarse.result.angles || [])[Number(v)];
      if (!a) return;
      generateCoarseDraft({ selectedAngle: a.rationale ? `${a.title}：${a.rationale}` : a.title });
      return;
    } else if (act === 'coarse-angles-back') {
      const cp = ui.copilot;
      if (!cp || !XC || !cp.coarse || cp.loading || !cp.coarse.anglesResult) return;
      cacheCurrentCopilotDraft();
      const back = cp.coarse.anglesResult;
      cp.coarse.anglesResult = null;
      cp.coarse.opts = XC.setOption(cp.coarse.opts, 'mode', 'angles');
      cp.coarse.genKey = XC.optionsKey(cp.coarse.opts);
      applyCoarseResult(cp, back);
      cp.fillNote = '';
      cp.fillNoteKind = '';
      renderCopilotUi();
      return;
    } else if (act === 'coarse-revise') {
      const cp = ui.copilot;
      if (!cp || !XC || !cp.coarse || cp.loading || cp.publishing) return;
      const preset = XC.REVISIONS.find((r) => r.id === v);
      const instr = v === 'custom' ? String(cp.coarse.revInput || '').trim() : (preset ? preset.instruction : '');
      if (!instr) return;
      generateCoarseDraft({ revision: instr });
      return;
    } else if (act === 'copilot-regen') {
      const normIdea = C && typeof C.normalizeIdea === 'function'
        ? C.normalizeIdea
        : (s) => String(s || '').replace(/\r\n?/g, '\n').trim();
      const normTopic = C && typeof C.normalizeTopic === 'function'
        ? C.normalizeTopic
        : (s) => String(s || '').replace(/\s+/g, ' ').trim();
      const switched = Boolean(
        ui.copilot &&
        ui.copilot.generatedTemplateId &&
        (ui.copilot.generatedTemplateId !== ui.copilot.templateId ||
          String(ui.copilot.generatedVoiceHandle || '').toLowerCase() !== String(ui.copilot.voiceHandle || '').toLowerCase() ||
          normIdea(ui.copilot.idea) !== normIdea(ui.copilot.generatedIdea) ||
          normTopic(ui.copilot.topic) !== normTopic(ui.copilot.generatedTopic))
      );
      generateCopilotDraft(!switched);
      return;
    } else if (act === 'copilot-breakdown-regen') {
      if (!ui.copilot || ui.copilot.loading) return;
      generateCopilotBreakdown(true);
      return;
    } else if (act === 'copilot-breakdown-start') {
      if (!ui.copilot || ui.copilot.loading || ui.copilot.mode !== 'breakdown') return;
      generateCopilotBreakdown(false);
      return;
    } else if (act === 'copilot-breakdown-copy') {
      if (!ui.copilot || !ui.copilot.breakdown) return;
      const copyStr = formatBreakdownCopyText(ui.copilot.breakdown);
      if (!copyStr) return;
      try {
        if (navigator && navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(copyStr);
        }
        ui.copilot.fillNote = V.L('已复制爆款拆解', 'Breakdown copied');
        ui.copilot.fillNoteKind = '';
      } catch (e) {
        ui.copilot.fillNote = V.L('复制失败，请手动选中复制', 'Copy failed — please copy manually');
        ui.copilot.fillNoteKind = 'err';
      }
      renderCopilotUi();
      return;
    } else if (act === 'copilot-breakdown-to-draft') {
      if (!ui.copilot || !ui.copilot.breakdown) return;
      const cp = ui.copilot;
      const bd = cp.breakdown;
      const lang = V.resolveLang(settings && settings.lang);
      const angleSeed = (C && typeof C.buildBreakdownIdeaSeed === 'function')
        ? C.buildBreakdownIdeaSeed(bd, lang)
        : String(bd.formula || bd.hook || bd.reuse || bd.why || bd.raw || '').trim();
      const maxIdea = C && C.MAX_IDEA_LEN ? C.MAX_IDEA_LEN : 500;
      const voiceHandle = resolveInitialVoiceHandle();
      cp.mode = 'post';
      cp.freeWrite = false;
      cp.fromBreakdown = true;
      cp.source = Object.assign({}, cp.source || {}, { isReply: false });
      cp.voiceHandle = voiceHandle;
      cp.templateId = voiceHandle ? 'voice_native' : ((settings && settings.copilotTemplate) || 'contrarian');
      cp.generatedTemplateId = '';
      cp.generatedVoiceHandle = '';
      cp.generatedIdea = '';
      cp.generatedTopic = '';
      cp.generatedExpertise = null;
      cp.generatedLangPick = null;
      cp.topic = '';
      cp.idea = angleSeed.slice(0, maxIdea);
      cp.loading = false;
      cp.error = '';
      cp.needWarmup = false;
      cp.fillNote = '';
      cp.fillNoteKind = '';
      cp.drafts = [];
      cp.angles = [];
      cp.text = '';
      cp.userEdited = false;
      renderCopilotUi();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => focusTopicInputAtEnd());
      }
      return;
    } else if (act === 'copilot-persona-toggle') {
      if (!ui.copilot) return;
      const nextOpen = !ui.copilot.personaOpen;
      const saved = String((settings && settings.copilotPersona) || '');
      ui.copilot.personaOpen = nextOpen;
      ui.copilot.personaDraft = nextOpen ? saved : null;
      const bubble = copilotWrap && copilotWrap.querySelector('.cp-bubble');
      if (bubble) {
        const bar = bubble.querySelector('.cp-persona-bar');
        const col = bubble.querySelector('.cp-persona-collapse');
        const actEl = bar && bar.querySelector('.cp-p-act');
        const inp = bubble.querySelector('.cp-persona-inp');
        const cnt = bubble.querySelector('.cp-p-cnt');
        const clearBtn = bubble.querySelector('[data-act="copilot-persona-clear"]');
        const maxLen = C && C.MAX_PERSONA_LEN ? C.MAX_PERSONA_LEN : 2000;
        const savedTrim = saved.trim();
        if (bar) {
          bar.classList.toggle('open', nextOpen);
          bar.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
          // X Creator OS：有「专业视角」开关时，小精灵设定与开关同在一行
          const row = bar.parentElement && bar.parentElement.classList.contains('cp-persona-row') ? bar.parentElement : null;
          if (row) row.classList.toggle('open', nextOpen);
        }
        if (actEl) {
          actEl.textContent = nextOpen ? V.L('收起 ▴', 'Hide ▴') : (savedTrim ? V.L('编辑 ▾', 'Edit ▾') : V.L('配置 ▾', 'Set ▾'));
        }
        if (col) {
          col.classList.toggle('open', nextOpen);
          col.setAttribute('aria-hidden', nextOpen ? 'false' : 'true');
        }
        if (nextOpen && inp) {
          inp.value = saved;
          if (cnt) cnt.textContent = `${saved.length}/${maxLen}`;
          if (clearBtn) clearBtn.style.display = savedTrim ? '' : 'none';
        }
        if (V.renderCopilotParts && acct && settings) {
          const nextParts = V.renderCopilotParts(V.buildModel(acct, settings, Date.now()), ui);
          if (nextParts) copilotLastPersona = nextParts.personaHtml;
        }
        positionCopilotPortal();
        syncCopilotMascot();
        setTimeout(() => { scheduleCopilotPos(); syncCopilotMascot(); }, 210);
        return;
      }
    } else if (act === 'copilot-persona-clear') {
      if (!ui.copilot) return;
      ui.copilot.personaDraft = '';
      settings = await S.saveSettings({ copilotPersona: '' });
      ui.copilot.fillNote = V.L('已清空小精灵设定，恢复默认写法', 'Cleared spirit instructions');
    } else if (act === 'copilot-persona-save' || act === 'copilot-persona-apply') {
      if (!ui.copilot) return;
      const inp = (copilotShadow && copilotShadow.querySelector('.cp-persona-inp')) || (shadow && shadow.querySelector('.cp-persona-inp'));
      const rawVal = inp ? inp.value : (ui.copilot.personaDraft != null ? ui.copilot.personaDraft : ((settings && settings.copilotPersona) || ''));
      const maxLen = C && C.MAX_PERSONA_LEN ? C.MAX_PERSONA_LEN : 2000;
      const cleanVal = C && typeof C.normalizePersona === 'function'
        ? C.normalizePersona(rawVal)
        : String(rawVal || '').replace(/\r\n?/g, '\n').trim().slice(0, maxLen);
      settings = await S.saveSettings({ copilotPersona: cleanVal });
      ui.copilot.personaOpen = false;
      ui.copilot.personaDraft = null;
      if (act === 'copilot-persona-apply') {
        generateCopilotDraft(false);
        return;
      }
      ui.copilot.fillNote = cleanVal
        ? V.L('已保存小精灵设定，写稿时优先按你的设定执行', 'Spirit instructions saved with top priority')
        : V.L('已保存为默认写法', 'Saved default spirit style');
    } else if (act === 'copilot-fill' || act === 'copilot-publish') {
      if (!ui.copilot || ui.copilot.publishing || ui.copilot.loading) return;
      // 安全策略关闭「一键发布」时，发布按钮退化为只填入，由用户本人检查并点击 X 的发布按钮
      const autoPublish = act === 'copilot-publish' && safetyAllows('autoPublishClick');
      const list = Array.isArray(ui.copilot.drafts) ? ui.copilot.drafts : [];
      const textToFill = String(list[ui.copilot.draftIdx] || ui.copilot.text || '').trim();
      if (!textToFill) return;
      const blocked = researchBlock(ui.copilot, textToFill);
      if (blocked) {
        ui.copilot.fillNote = blocked;
        ui.copilot.fillNoteKind = 'err';
        renderCopilotUi();
        return;
      }
      const src = ui.copilot.source || {};
      const sendAs = C ? C.sendAsOf(ui.copilot) : '';
      const isReply = sendAs ? sendAs === 'reply' : ui.copilot.mode === 'reply' || Boolean(src && src.isReply);
      /* X Creator OS：引用短评直接引用原推（xcos-quote.js）；关闭时与上游相同 */
      const quote = !isReply && QT && xcosWritingOn() ? QT.targetFor(ui.copilot) : null;
      const quoteUrl = quote ? quote.url : (!isReply && !sendAs && ui.copilot.templateId === 'quote' && src.url ? src.url : null);
      if (sendAs === 'quote' && !quote) { // 绝不悄悄变成一条没带原帖的新帖
        ui.copilot.fillNote = V.L('找不到原帖的链接，不能引用。可以改成「发新帖」，或复制后自己引用', 'The link to the original post is missing, so it cannot be quoted. Switch to New post, or copy the text and quote it yourself');
        ui.copilot.fillNoteKind = 'err';
        renderCopilotUi();
        return;
      }
      const openEditor = () => (window.XP.share && typeof window.XP.share.composerEditor === 'function' ? window.XP.share.composerEditor() : null);
      const boxKey = sendAs && QT ? `${sendAs}:${sendAs === 'post' ? '' : src.id || ''}` : '';
      if (boxKey && QT.otherBox(openEditor(), boxKey)) { // 例如回复框还开着就改选「发新帖」：填进去会发成回复
        ui.copilot.fillNote = V.L('X 上还开着一个编辑框，先关掉它再填入，免得发错形式', 'A composer is still open on X. Close it first, then fill, so this is not sent the wrong way');
        ui.copilot.fillNoteKind = 'err';
        renderCopilotUi();
        return;
      }
      const onPage = sendAs === 'reply' ? xcosCall('targetFor', src.id) : null; // 打开面板后页面可能重画过，也可能是后来才改成回复
      const replyEl = (onPage && onPage.tweetContainer) || ui.copilot.replyTargetEl;
      const replyButton = isReply && window.XP.share && typeof window.XP.share.findReplyButton === 'function'
        ? window.XP.share.findReplyButton(replyEl)
        : null;
      const fillOpts = isReply
        ? { replyToId: src.id || '', replyButton, inlineComposerEl: ui.copilot.inlineComposerEl || null, autoPublish }
        : { quoteUrl, autoPublish, openQuote: quote ? (env) => QT.openQuoteComposer(quote, env) : null };
      const addLine = autoPublish ? null : copilotAddLine(ui.copilot, textToFill);
      Object.assign(fillOpts, xcosFillOpts(addLine));
      ui.copilot.quoteFilling = Boolean(quote && !autoPublish);
      if (autoPublish || quote) {
        ui.copilot.publishing = true;
        ui.copilot.fillNote = '';
        ui.copilot.fillNoteKind = '';
        if (isPanelAllowed() && handle && acct && settings) render();
        else renderCopilotPortal();
      }
      const r = window.XP.share && typeof window.XP.share.fillComposerText === 'function'
        ? await window.XP.share.fillComposerText(textToFill, fillOpts)
        : { ok: false };
      if (boxKey && r.ok && !r.published) QT.markBox(openEditor(), boxKey);
      if (!ui.copilot) return;
      ui.copilot.publishing = false;
      /* 草稿记录：已发布的删掉；只是填入的留着并标「已填入」（X 编辑器里的内容刷新后也会没），刷新后不自动弹出 */
      if (r.published) {
        ui.copilot.draftClosed = true;
        forgetSavedDraft(ui.copilot.savedId);
      } else if (r.ok || r.intent) {
        ui.copilot.filledAt = Date.now();
        saveDraftNow(ui.copilot);
      }
      if (C && handle && acct && (r.ok || r.published)) {
        acct = await S.update(handle, (a) => {
          C.recordAdoptedDraft(a, {
            text: textToFill,
            templateId: ui.copilot.templateId,
            sourceType: src.sourceType || 'radar',
            sourceHandle: src.authorHandle || '',
            sourceId: src.id || '',
            voiceHandle: ui.copilot.voiceHandle || '',
            styleMeta: coarseAdoptMeta(textToFill),
          }, Date.now());
        });
      }
      if (r.ok && r.quoted && !r.published) {
        ui.copilot.fillNoteKind = 'ok';
        ui.copilot.fillNote = r.quoted === 'card'
          ? V.L('已打开引用框并填入，确认原推卡片无误后点击发布即可', 'Quote composer opened and filled — check the quoted post, then post')
          : (r.quoted === 'unsure'
            ? V.L('已打开引用框并填入，请先确认带上了原推卡片再发布', 'Quote composer opened and filled — make sure the quoted post is attached before posting')
            : V.L('当前页面上找不到原推的引用按钮：已填入，并在末尾附上原推链接，X 会把它显示为引用', 'No quote button for the original post on this page — filled with its link at the end, which X shows as a quote'));
      } else if (autoPublish) {
        if (r.published) {
          ui.copilot.fillNoteKind = 'ok';
          ui.copilot.fillNote = isReply
            ? V.L('已一键发布回复到 X', 'Reply posted on X')
            : V.L('已一键发布到 X', 'Posted on X');
        } else if (r.needsCheck) {
          ui.copilot.fillNoteKind = 'err';
          ui.copilot.fillNote = V.L('已提交，请在 X 页面确认是否发布成功', 'Submitted — please check on X');
        } else if (r.intent) {
          ui.copilot.fillNoteKind = 'ok';
          ui.copilot.fillNote = isReply
            ? V.L('未找到页内回复框，已打开回复页带入草稿', 'Opened X reply composer with draft')
            : V.L('未找到页内发帖框，已打开发帖页带入草稿', 'Opened X composer with draft');
        } else {
          ui.copilot.fillNoteKind = 'err';
          ui.copilot.fillNote = isReply
            ? V.L('未能自动发送，请改点「填入回复」后手动发送', 'Could not auto-send — use Fill reply instead')
            : V.L('未能自动发布，请改点「填入到 X」后手动发布', 'Could not auto-post — use Fill in X instead');
        }
      } else {
        ui.copilot.fillNoteKind = 'ok';
        ui.copilot.fillNote = isReply
          ? (r.ok
            ? V.L('已填入 X 回复框，确认无误后点击回复即可', 'Loaded into X reply box — review and reply')
            : V.L('已打开回复页并带入草稿', 'Opened X reply composer with draft'))
          : (r.ok
            ? V.L('已填入 X 发帖框，确认无误后点击发布即可', 'Loaded into X composer — review and post')
            : V.L('已打开发帖页并带入草稿', 'Opened X composer with draft'));
      }
      if (fillOpts.onFilled && !r.published && !r.needsCheck && (r.ok || r.intent)) {
        ui.copilot.fillNote = FT.panelNote(ui.copilot.fillNote, textToFill, V.resolveLang(settings && settings.lang) === 'en', addLine);
      }
      if (isPanelAllowed() && handle && acct && settings) render();
      else renderCopilotPortal();
      return;
    } else if (act === 'copilot-mute-toggle') {
      if (ui.copilot) ui.copilot.muteMenuOpen = !ui.copilot.muteMenuOpen;
      if (isPanelAllowed() && handle && acct && settings) render();
      else renderCopilotPortal();
      return;
    } else if (act === 'copilot-snooze') {
      if (C && handle && acct) {
        const now = Date.now();
        const until = typeof C.calcSnoozeUntil === 'function'
          ? C.calcSnoozeUntil(v === '2h' ? '2h' : 'today', now, currentTz())
          : now + (v === '2h' ? 2 : 24) * 3600000;
        acct = await S.update(handle, (a) => {
          C.ensureCopilotState(a).mutedUntil = until;
        });
      }
      if (ui.copilot) {
        ui.copilot.open = false;
        ui.copilot.muteMenuOpen = false;
      }
    } else if (act === 'copilot-peek-freq') {
      const nextFreq = v === 'low' ? 'low' : 'normal';
      settings = await S.saveSettings({ copilotPeekFreq: nextFreq });
      if (ui.copilot) {
        ui.copilot.muteMenuOpen = false;
        ui.copilot.fillNoteKind = '';
        ui.copilot.fillNote = nextFreq === 'low'
          ? V.L('已降低自动弹出频率（每天最多 1 次，仅大爆点提醒）', 'Switched to low frequency (max 1/day, major hits only)')
          : V.L('已恢复小精灵正常提醒频率', 'Restored normal alert frequency');
      }
      if (isPanelAllowed() && handle && acct && settings) render();
      else renderCopilotPortal();
      return;
    } else if (act === 'copilot-peek-off') {
      settings = await S.saveSettings({ copilotAutoPeek: false });
      if (ui.copilot) {
        ui.copilot.open = false;
        ui.copilot.muteMenuOpen = false;
      }
    } else if (act === 'copilot-mute') {
      if (C && handle && acct) {
        const now = Date.now();
        const until = typeof C.calcSnoozeUntil === 'function' ? C.calcSnoozeUntil('today', now, currentTz()) : now + 24 * 3600000;
        acct = await S.update(handle, (a) => {
          C.ensureCopilotState(a).mutedUntil = until;
        });
      }
      if (ui.copilot) {
        ui.copilot.open = false;
        ui.copilot.muteMenuOpen = false;
      }
    } else if (act === 'reply-guard-open') {
      openReplyGuardModal();
      return;
    } else if (act === 'rg-settings-open') {
      openReplyGuardSettingsModal();
      return;
    } else if (act === 'rg-settings-close') {
      closeReplyGuardSettingsModal();
      return;
    } else if (act === 'rg-settings-scan') {
      if (ui.replyGuard) ui.replyGuard.settingsModalOpen = false;
      ui.showSettings = false;
      ui.settingsTab = 'general';
      openReplyGuardModal();
      /* X Creator OS 引擎：本页第一次巡检先停在「立即召唤精灵」，让用户看到引擎与发送范围再点击 */
      const xcosFirstScan = Boolean(XD && XD.currentEngine(settings, SAFE).id === 'xcos' && ui.replyGuard && !ui.replyGuard.hasScanned);
      if (ui.replyGuard && !ui.replyGuard.loading && !xcosFirstScan) runReplyGuardScan({ trigger: 'manual' });
      renderSoon();
      return;
    } else if (act === 'rg-set-opt') {
      const grp = b.closest('.segs');
      if (grp) {
        grp.querySelectorAll('[data-act="rg-set-opt"]').forEach((el) => el.classList.toggle('on', el === b));
      }
      const k = b.dataset.k;
      if (k === 'replyGuardWindowHours' || k === 'replyGuardBatchLimit') {
        settings = await S.saveSettings({ [k]: Number(v) });
      } else if (k === 'replyGuardPeekFreq') {
        settings = await S.saveSettings({ replyGuardPeekFreq: v === 'low' ? 'low' : 'normal' });
      }
      renderRgModalPortal();
      renderSoon();
      return;
    } else if (act === 'rg-voice') {
      const cleanVoice = String(v || '').replace(/^@+/, '').trim();
      settings = await S.saveSettings({ replyGuardVoiceHandle: cleanVoice });
      if (cleanVoice && B && handle && acct) {
        const bm = B.findBenchmark(acct, cleanVoice);
        if (bm) {
          acct = await S.update(handle, (a) => {
            B.markBenchmarkVoiceUsed(a, bm.handle, Date.now());
          });
          if ((!Array.isArray(bm.posts) || !bm.posts.length) && !isRateLimited()) {
            fetchBenchmarkOne(bm.handle);
          }
        }
      }
      renderRgModalPortal();
      renderSoon();
      return;
    } else if (act === 'rg-quick-voice-toggle') {
      if (!ui.replyGuard) return;
      ui.replyGuard.quickVoiceOpen = !ui.replyGuard.quickVoiceOpen;
      ui.replyGuard.quickVoiceError = '';
      renderRgModalPortal();
      return;
    } else if (act === 'rg-quick-voice-submit') {
      if (!ui.replyGuard || !B || !handle || !acct) return;
      const inp = rgShadow && rgShadow.querySelector('.cp-quick-voice-inp');
      const h = resolveQuickVoice(v, inp ? inp.value : ui.replyGuard.quickVoiceDraft, ui.replyGuard.quickVoiceIdx);
      if (!h) {
        ui.replyGuard.quickVoiceError = quickVoiceErrorText();
        renderRgModalPortal();
        return;
      }
      acct = await S.update(handle, (a) => {
        B.addBenchmark(a, { handle: h, track: 'custom' }, Date.now());
        B.markBenchmarkVoiceUsed(a, h, Date.now());
      });
      settings = await S.saveSettings({ replyGuardVoiceHandle: h });
      ui.replyGuard.quickVoiceDraft = '';
      ui.replyGuard.quickVoiceIdx = 0;
      ui.replyGuard.quickVoiceOpen = false;
      ui.replyGuard.quickVoiceError = '';
      if (!isRateLimited()) fetchBenchmarkOne(h);
      renderRgModalPortal();
      renderSoon();
      return;
    } else if (act === 'rg-voice-refresh') {
      const targetH = v || (settings && settings.replyGuardVoiceHandle);
      if (targetH) fetchBenchmarkOne(targetH);
      return;
    } else if (act === 'rg-style-card-open') {
      const targetH = v || (settings && settings.replyGuardVoiceHandle);
      const bm = B && acct && targetH ? B.findBenchmark(acct, targetH) : null;
      if (!bm) return;
      if (ui.replyGuard && xcosWritingOn()) {
        toggleVoiceStyleCard(ui.replyGuard, bm);
        return;
      }
      if ((!bm.styleCard || !String(bm.styleCard.text || '').trim()) && !styleCardNeedsDisclosure()) {
        extractStyleCardForBenchmark(bm.handle);
        return;
      }
      closeReplyGuardSettingsModal();
      ui.showSettings = false;
      ui.bmDetailHandle = bm.handle;
      ui.bmStyleEditing = false;
      settings = await S.saveSettings({ panelTab: 'benchmarks' });
      render();
      return;
    } else if (act === 'rg-go-bm') {
      closeReplyGuardSettingsModal();
      ui.showSettings = false;
      ui.bmDetailHandle = null;
      ui.bmAddOpen = true;
      settings = await S.saveSettings({ panelTab: 'benchmarks' });
      render();
      return;
    } else if (act === 'rg-open-modal') {
      openReplyGuardModal();
      return;
    } else if (act === 'rg-peek-close') {
      if (ui.replyGuard) {
        ui.replyGuard.peekOpen = false;
        ui.replyGuard.muteMenuOpen = false;
      }
      renderCopilotPortal();
      return;
    } else if (act === 'rg-close') {
      closeReplyGuardModal();
      return;
    } else if (act === 'rg-rescan') {
      runReplyGuardScan({ trigger: 'manual' });
      return;
    } else if (act === 'rg-open-settings') {
      closeReplyGuardModal();
      ui.showSettings = true;
      ui.showPro = false;
      ui.settingsTab = 'spirit';
      openReplyGuardSettingsModal();
      syncMount();
    } else if (act === 'rg-decide') {
      const target = ui.replyGuard && (ui.replyGuard.items || []).find((x) => String(x.id) === String(b.dataset.id));
      if (target && target.sendStatus !== 'sent' && !(ui.replyGuard && ui.replyGuard.sending)) {
        target.decision = v === 'reply' || v === 'blacklist' ? v : 'skip';
        ui.replyGuard.pendingCount = ui.replyGuard.items.filter((x) => x.decision === 'reply' && x.sendStatus !== 'sent').length;
        renderRgModalPortal();
      }
      return;
    } else if (act === 'rg-bl-reason') {
      const target = ui.replyGuard && (ui.replyGuard.items || []).find((x) => String(x.id) === String(b.dataset.id));
      if (target && target.sendStatus !== 'sent') {
        target.blacklistReason = RG ? RG.normalizeReason(v) : v;
        renderRgModalPortal();
      }
      return;
    } else if (act === 'rg-fill') {
      openGuardReply(v);
      return;
    } else if (act === 'rg-mark-sent') {
      markGuardReplied(v);
      return;
    } else if (act === 'rg-regen-one') {
      regenerateOneReplyGuardCard(v);
      return;
    } else if (act === 'rg-select-normal') {
      if (ui.replyGuard && Array.isArray(ui.replyGuard.items)) {
        for (const it of ui.replyGuard.items) {
          if (it.sendStatus === 'sent') continue;
          it.decision = it.risk === 'none' && String(it.replyText || '').trim() ? 'reply' : 'skip';
        }
        ui.replyGuard.pendingCount = ui.replyGuard.items.filter((x) => x.decision === 'reply' && x.sendStatus !== 'sent').length;
        renderRgModalPortal();
      }
      return;
    } else if (act === 'rg-skip-all') {
      if (ui.replyGuard && Array.isArray(ui.replyGuard.items)) {
        for (const it of ui.replyGuard.items) {
          if (it.sendStatus === 'sent') continue;
          it.decision = 'skip';
        }
        ui.replyGuard.pendingCount = 0;
        renderRgModalPortal();
      }
      return;
    } else if (act === 'rg-send-batch') {
      executeBatchReplySend();
      return;
    } else if (act === 'rg-send-stop') {
      if (ui.replyGuard) ui.replyGuard.stopRequested = true;
      renderRgModalPortal();
      return;
    } else if (act === 'rg-mute-toggle') {
      if (ui.replyGuard) ui.replyGuard.muteMenuOpen = !ui.replyGuard.muteMenuOpen;
      if (ui.replyGuard && ui.replyGuard.modalOpen) renderRgModalPortal();
      else renderCopilotPortal();
      return;
    } else if (act === 'rg-snooze') {
      if (RG && handle && acct) {
        const now = Date.now();
        const until = RG.calcSnoozeUntil(v === '2h' ? '2h' : 'today', now, currentTz());
        acct = await S.update(handle, (a) => { RG.ensureReplyGuardState(a).mutedUntil = until; });
      }
      if (ui.replyGuard) {
        ui.replyGuard.peekOpen = false;
        ui.replyGuard.muteMenuOpen = false;
        if (ui.replyGuard.modalOpen) closeReplyGuardModal();
      }
      renderCopilotPortal();
    } else if (act === 'rg-peek-freq') {
      const nextFreq = v === 'low' ? 'low' : 'normal';
      settings = await S.saveSettings({ replyGuardPeekFreq: nextFreq });
      if (ui.replyGuard) {
        ui.replyGuard.muteMenuOpen = false;
        ui.replyGuard.noticeKind = '';
        ui.replyGuard.notice = nextFreq === 'low'
          ? V.L('已降低评论巡检频率（每天最多 1 批）', 'Switched reply patrol to low frequency (max 1/day)')
          : V.L('已恢复评论巡检正常频率', 'Restored normal reply patrol frequency');
        if (ui.replyGuard.modalOpen) renderRgModalPortal();
        else renderCopilotPortal();
      }
      return;
    } else if (act === 'rg-peek-off') {
      settings = await S.saveSettings({ replyGuardAutoPeek: false });
      if (ui.replyGuard) {
        ui.replyGuard.peekOpen = false;
        ui.replyGuard.muteMenuOpen = false;
      }
      renderCopilotPortal();
    } else if (act === 'set-rg-freq-normal') {
      settings = await S.saveSettings({ replyGuardPeekFreq: 'normal' });
    } else if (act === 'rg-bl-add') {
      const inp = (rgShadow && rgShadow.querySelector('[data-rg-bl-inp]')) || (shadow && shadow.querySelector('[data-rg-bl-inp]'));
      const clean = RG && inp ? RG.normalizeHandle(inp.value) : '';
      if (!clean || !handle || !acct) return;
      acct = await S.update(handle, (a) => {
        RG.addToBlacklist(a, { handle: clean, reason: 'skip' }, Date.now());
      });
      if (inp) inp.value = '';
      if (ui.replyGuard && ui.replyGuard.settingsModalOpen) {
        renderRgModalPortal();
        return;
      }
    } else if (act === 'rg-bl-remove') {
      if (RG && v && handle && acct) {
        acct = await S.update(handle, (a) => { RG.removeFromBlacklist(a, v); });
      }
      if (ui.replyGuard && ui.replyGuard.settingsModalOpen) {
        renderRgModalPortal();
        return;
      }
    } else if (act === 'set-peek-freq-normal') {
      settings = await S.saveSettings({ copilotPeekFreq: 'normal' });
    } else if (act === 'copilot-close') {
      if (ui.copilot) ui.copilot.open = false;
    } else if (act === 'set-mode') {
      const grp = b.closest('[data-set-mode]');
      if (grp) {
        grp.dataset.val = v;
        grp.querySelectorAll('.mode-card').forEach((el) => el.classList.toggle('on', el === b));
      }
      return;
    } else if (act === 'tab') {
      settings = await S.saveSettings({ tab: v });
      scheduleTopFormulaCheck(600);
    } else if (act === 'range') {
      settings = await S.saveSettings({ range: Number(v) });
      scheduleTopFormulaCheck(600);
    } else if (act === 'sort') {
      settings = await S.saveSettings({ sortBy: v });
      scheduleTopFormulaCheck(600);
    } else if (act === 'save-settings') {
      const patch = {};
      let clearCopilotMute = false;
      let clearRgMute = false;
      shadow.querySelectorAll('input[data-set]').forEach((i) => {
        let n = Number(i.value);
        if (!Number.isFinite(n) || n <= 0) return;
        if (i.dataset.set === 'syncIntervalMin') n = Math.min(30, Math.max(3, Math.round(n)));
        patch[i.dataset.set] = n;
      });
      shadow.querySelectorAll('[data-set-mode]').forEach((grp) => {
        if (grp.dataset.val) patch[grp.dataset.setMode] = grp.dataset.val === 'sidebar';
      });
      shadow.querySelectorAll('[data-set-choice]').forEach((grp) => {
        if (grp.dataset.val) patch[grp.dataset.setChoice] = grp.dataset.val;
      });
      shadow.querySelectorAll('[data-set-select]').forEach((el) => {
        if (!el.dataset.setSelect) return;
        const val = el.tagName === 'SELECT' ? el.value : el.dataset.val;
        patch[el.dataset.setSelect] = String(val || '').trim() || 'auto';
      });
      shadow.querySelectorAll('input[data-set-bool]').forEach((cb) => {
        const key = cb.dataset.setBool;
        if (key === 'copilotAutoPeek') {
          if (cb.checked) {
            patch.copilotAutoPeek = true;
            clearCopilotMute = true;
          } else if (cb.dataset.wasMuted === '1' && cb.dataset.changed !== '1') {
            // 仅处于今日免打扰且用户未手动改开关时保留 24h 免打扰，不改成永久关闭
          } else {
            patch.copilotAutoPeek = false;
          }
        } else if (key === 'replyGuardAutoPeek') {
          if (cb.checked) {
            patch.replyGuardAutoPeek = true;
            clearRgMute = true;
          } else if (cb.dataset.wasMuted === '1' && cb.dataset.changed !== '1') {
            // 保持免打扰截止时间不变
          } else {
            patch.replyGuardAutoPeek = false;
          }
        } else {
          patch[key] = !!cb.checked;
        }
      });
      shadow.querySelectorAll('input[data-set-str]').forEach((i) => {
        patch[i.dataset.setStr] = String(i.value || '').trim();
      });
      shadow.querySelectorAll('textarea[data-set-textarea]').forEach((ta) => {
        const maxLen = C && C.MAX_PERSONA_LEN ? C.MAX_PERSONA_LEN : 2000;
        patch[ta.dataset.setTextarea] = C && typeof C.normalizePersona === 'function'
          ? C.normalizePersona(ta.value)
          : String(ta.value || '').replace(/\r\n?/g, '\n').trim().slice(0, maxLen);
      });
      const keyInp = shadow.querySelector('input[data-set-aikey]');
      if (keyInp && keyInp.value && keyInp.value !== '••••••••' && S.saveAiKey) {
        await S.saveAiKey(keyInp.value);
      }
      if (patch.aiProvider === 'openai-compatible' && patch.aiBaseUrl && typeof chrome !== 'undefined' && chrome.permissions && chrome.permissions.request) {
        try {
          const u = new URL(patch.aiBaseUrl);
          await chrome.permissions.request({ origins: [`${u.protocol}//${u.host}/*`] });
        } catch (e) { /* 忽略 */ }
      }
      const prevTz = currentTz();
      settings = await S.saveSettings(patch);
      const nextTz = currentTz();
      if (nextTz !== prevTz && handle && acct) {
        acct = await S.update(handle, (a) => {
          S.recordPostSnaps(a, a.posts || [], Date.now(), nextTz);
        });
      }
      if (clearCopilotMute && C && handle && acct && acct.copilot && acct.copilot.mutedUntil > 0) {
        acct = await S.update(handle, (a) => {
          C.ensureCopilotState(a).mutedUntil = 0;
        });
      }
      if (clearRgMute && RG && handle && acct && acct.replyGuard && acct.replyGuard.mutedUntil > 0) {
        acct = await S.update(handle, (a) => {
          RG.ensureReplyGuardState(a).mutedUntil = 0;
        });
      }
      ui.showSettings = false;
      ui.settingsTab = 'general';
      formulaFailUntil.clear();
      syncMount();
      syncFeedWriteButtons();
      syncFeedVelocityBadges();
      if (settings.copilotFeedBtn !== false || settings.feedVelocityBadge !== false) scheduleTimelineScan();
      scheduleTopFormulaCheck(600);
    } else if (act === 'clear') {
      if (!confirm(V.L(
        '清空 蓝V大神 在本机保存的数据？\n\nX Creator OS 的账号战略、评估与决策记录、AI 设置与 Key 会保留，可在扩展设置页单独导出或清除。',
        'Clear XGuru data stored on this device?\n\nX Creator OS strategies, evaluations, decision log, AI settings and key are kept. Export or clear them in the extension options page.'
      ) + (ui.cloud ? V.L(
        '\n\n已连接云端同步：云端和其他电脑上的这些数据也会一起清空。清错了可以在扩展设置页「云端同步 → 历史版本」撤销。',
        '\n\nCloud sync is on: this data is also cleared in the cloud and on your other computers. You can undo it in the extension options page, Cloud sync history.'
      ) : ''))) return;
      await S.clearAll();
      if (Log && typeof Log.clearLogs === 'function') await Log.clearLogs();
      settings = await S.loadSettings();
      acct = await S.load(handle);
      ui.showSettings = false;
      ui.settingsTab = 'general';
      // 首次引导弹窗的关闭记录属于 X Creator OS 数据（xcos:onboardDismissed），清空上游数据后仍然有效
      ui.dismissOnboard = await loadOnboardDismissed();
      ui.dismissSpotlight = false;
      ui.celebrateModal = false;
      ui.exportNote = '';
      await syncOnboardingState();
    }
    // 风格卡在写稿面板或巡检设置里操作时，主面板可能不在这个页面上：三处都重绘
    if (act.startsWith('bm-style-') && b.getRootNode() !== shadow) {
      renderStyleCardViews();
      return;
    }
    render();
  }

  /* 拖动：按住标题栏（仅悬浮模式） */
  function onDragStart(ev) {
    if (ev.button !== 0) return;
    draggedSincePress = false;
    if (!isFloatingHost()) return;
    const head = ev.target.closest('[data-drag], .pill');
    if (!head || ev.target.closest('button[data-act]:not(.pill)')) return;
    const sx = ev.clientX;
    const sy = ev.clientY;
    const size = measureFloatingSize();
    const r0 = parseFloat(host.style.right) || 0;
    const b0 = parseFloat(host.style.bottom) || 0;
    const move = (e) => {
      const dx = e.clientX - sx;
      const dy = e.clientY - sy;
      if (!draggedSincePress) {
        if (Math.abs(dx) + Math.abs(dy) <= 3) return;
        draggedSincePress = true;
        hideTip();
      }
      const clamped = V.clampFloatingPos(
        { right: r0 - dx, bottom: b0 - dy },
        size,
        { width: window.innerWidth, height: window.innerHeight },
        8
      );
      host.style.right = clamped.right + 'px';
      host.style.bottom = clamped.bottom + 'px';
    };
    const finish = () => {
      window.removeEventListener('mousemove', move, true);
      window.removeEventListener('mouseup', finish, true);
      window.removeEventListener('blur', finish);
      if (!draggedSincePress) return;
      const pos = { right: parseFloat(host.style.right), bottom: parseFloat(host.style.bottom) };
      if (settings) settings = Object.assign({}, settings, { pos });
      positionSave = positionSave.then(async () => {
        settings = await S.saveSettings({ pos });
      }).catch(() => {});
    };
    window.addEventListener('mousemove', move, true);
    window.addEventListener('mouseup', finish, true);
    window.addEventListener('blur', finish);
  }

  /* 其他标签页或本页写入存储后同步刷新 */
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'local') return;
    const draftKeys = DR ? Object.keys(changes).filter((k) => k.startsWith(DR.PREFIX)) : [];
    if (draftKeys.length) {
      onDraftStorageChange(changes, draftKeys);
      if (draftKeys.length === Object.keys(changes).length) return;
    }
    if (changes.settings) {
      settings = Object.assign({}, S.DEFAULT_SETTINGS, changes.settings.newValue || {});
      syncFeedWriteButtons();
      syncFeedVelocityBadges();
      if (settings.copilotFeedBtn !== false || settings.feedVelocityBadge !== false) scheduleTimelineScan();
    }
    if (changes[XCOS_SYNC_KEY]) ui.cloud = changes[XCOS_SYNC_KEY].newValue || null;
    if (handle && changes['acct:' + handle.toLowerCase()]) {
      acct = changes['acct:' + handle.toLowerCase()].newValue || S.emptyAccount(handle);
      await syncOnboardingState();
    }
    if (changes[XCOS_ONBOARD_DISMISSED_KEY] && changes[XCOS_ONBOARD_DISMISSED_KEY].newValue && !ui.dismissOnboard) {
      // 其他标签页关闭了首次引导弹窗：本页同步关闭
      ui.dismissOnboard = true;
      if (ui.onboardModal) {
        ui.onboardModal = false;
        syncMount();
      }
    }
    renderSoon();
  });

  takeFromWorkbench(); // 这个标签页可能就是从选题工作台打开的
  takeGuardReply(); // 也可能是从「评论区待回复审查」打开的

  /* 时间相关文字（"N 分钟前"）每分钟刷新；每 30 秒检查一次自动同步 */
  setInterval(renderSoon, 60000);
  setInterval(() => {
    checkAutoSync();
    checkRadarAutoSync();
    checkBenchmarkAutoSync();
    checkReplyGuardAutoScan();
    kickCloudSync(CLOUD_KICK_MS);
  }, 30000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      kickCloudSync(0);
      checkAutoSync();
      checkRadarAutoSync();
      checkBenchmarkAutoSync();
      checkReplyGuardAutoScan();
      scheduleTopFormulaCheck(800);
    }
  });
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      hideTip();
      hideVelocityPopover(true);
    }
    if (ev.key === 'Escape' && ui.replyGuard && ui.replyGuard.settingsModalOpen) {
      closeReplyGuardSettingsModal();
      return;
    }
    if (ev.key === 'Escape' && ui.replyGuard && ui.replyGuard.modalOpen) {
      closeReplyGuardModal();
      return;
    }
    if (ev.key === 'Escape' && ui.replyGuard && ui.replyGuard.peekOpen) {
      ui.replyGuard.peekOpen = false;
      ui.replyGuard.muteMenuOpen = false;
      renderCopilotPortal();
      return;
    }
    if (ev.key === 'Escape' && ui.copilot && ui.copilot.open) {
      ui.copilot.open = false;
      renderSoon();
      return;
    }
    if (ev.key === 'Escape' && ui.exposureModal) {
      closeExposureModal();
    } else if (ev.key === 'Escape' && ui.showSettings) {
      ui.showSettings = false;
      ui.settingsTab = 'general';
      ui.exportNote = '';
      renderSoon();
    } else if (ev.key === 'Escape' && ui.celebrateModal) {
      ui.celebrateModal = false;
      if (handle && acct) {
        acct.onboardCelebrated = true;
        acct.onboardHomeHintPending = true;
        S.update(handle, (a) => {
          a.onboardCelebrated = true;
          a.onboardHomeHintPending = true;
        }).then((updated) => { acct = updated; });
      }
      syncMount();
      renderSoon();
    } else if (ev.key === 'Escape' && ui.onboardModal) {
      ui.dismissOnboard = true;
      ui.onboardModal = false;
      persistOnboardDismissed();
      syncMount();
      renderSoon();
    } else if (ev.key === 'Escape' && activeSpotlightStep) {
      dismissSpotlight();
    }
  });

  window.addEventListener('resize', () => {
    hideTip();
    hideVelocityPopover(true);
    if (host) syncMount();
    if (isEmbedded) applyEmbedMetrics();
    else if (isFloatingHost()) applyPos();
    scheduleCopilotPos();
    scheduleSpotlight();
  });
  window.addEventListener('scroll', () => {
    hideTip();
    hideVelocityPopover(true);
    scheduleCopilotPos();
    scheduleSpotlight();
  }, true);

  document.addEventListener('DOMContentLoaded', () => {
    scheduleTimelineScan();
    if (handle && acct && settings) render();
  });
  window.addEventListener('load', () => {
    scheduleTimelineScan();
    if (handle && acct && settings) render();
  });

  /* ---------- 信息流推文流速徽章与悬停仪表盘 ---------- */
  const FEED_VEL_STYLE_ID = 'xguru-feed-vel-style';
  const FEED_VEL_CSS = `
    .xguru-vel-badge {
      position: relative; z-index: 1;
      margin-left: auto; margin-right: 4px; flex: 0 0 auto; align-self: center;
      display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 2px 7px 2px 6px;
      border-radius: 999px; border: 0; box-shadow: none;
      background: rgba(22, 163, 74, 0.25); color: #0f6b32;
      font-family: inherit;
      font-size: 12px; font-weight: 700; line-height: 16px; white-space: nowrap; font-variant-numeric: tabular-nums;
      cursor: pointer; box-sizing: border-box;
      transition: transform .15s ease, filter .15s ease;
    }
    .xguru-vel-badge + [data-xguru-write-btn] { margin-left: 2px !important; }
    .xguru-vel-badge.xguru-in-quoted { margin-left: auto; margin-right: 0; }
    .xguru-vel-badge .xguru-vel-ic {
      display: block; flex: none; width: 16px; height: 14px; overflow: visible;
      transition: transform .18s cubic-bezier(.22,1,.36,1);
    }
    .xguru-vel-badge:hover { transform: translateY(-1px); filter: brightness(1.06); }
    .xguru-vel-badge:hover .xguru-vel-ic { transform: scale(1.12) rotate(-4deg); }
    .xguru-vel-badge.t-sprout {
      color: #0f6b32; background: rgba(22, 163, 74, 0.25);
    }
    .xguru-vel-badge.t-surging {
      color: #c2410c; background: rgba(234, 88, 12, 0.25);
    }
    .xguru-vel-badge.t-viral {
      color: #b91c1c; background: rgba(220, 38, 38, 0.25);
    }
    .xguru-vel-badge.t-viral .xguru-vm-star,
    .xguru-vel-badge.t-viral .xguru-vm-star2 {
      transform-box: fill-box; transform-origin: center;
      animation: xguru-vel-twinkle 1.6s ease-in-out infinite;
    }
    .xguru-vel-badge.t-surging .xguru-vm-bolt {
      transform-box: fill-box; transform-origin: center;
      animation: xguru-vel-twinkle 1.8s ease-in-out infinite;
    }
    .xguru-vel-badge.t-surging .xguru-vm-jet {
      transform-box: fill-box; transform-origin: 85% 15%;
      animation: xguru-vel-flicker 1.1s ease-in-out infinite;
    }
    .xguru-vel-badge.t-viral .xguru-vm-flame {
      transform-box: fill-box; transform-origin: 50% 90%;
      animation: xguru-vel-flicker 1.2s ease-in-out infinite;
    }
    @keyframes xguru-vel-twinkle {
      0%, 100% { transform: scale(.9) rotate(0deg); opacity: .78; }
      50% { transform: scale(1.16) rotate(10deg); opacity: 1; }
    }
    @keyframes xguru-vel-flicker {
      0%, 100% { transform: scaleY(1) rotate(-2deg); }
      50% { transform: scaleY(1.1) rotate(2deg); }
    }
    @media (prefers-reduced-motion: reduce) {
      .xguru-vel-badge, .xguru-vel-badge * { animation: none !important; transition: none !important; }
    }
  `;

  const VEL_POPOVER_CSS = `
    :host { all: initial; }
    .xguru-vp-wrap {
      --bg: #ffffff; --fg: #0f1419; --mute: #536471; --line: #eff3f4; --soft: #f7f9f9;
      --blue: #1d9bf0; --gold: #f5b301; --ok: #00ba7c;
      font: 12.5px/1.4 -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", Roboto, sans-serif;
      color: var(--fg);
    }
    .xguru-vp-wrap.dark { --bg: #16181c; --fg: #e7e9ea; --mute: #8b98a5; --line: #2f3336; --soft: #202327; }
    .xguru-vp-card {
      width: 274px; padding: 12px; border-radius: 14px; box-sizing: border-box;
      background: var(--bg); color: var(--fg);
      border: 1px solid var(--line);
      box-shadow: 0 12px 32px rgba(0,0,0,.20), 0 0 0 1px rgba(0,0,0,.04);
      animation: vp-in .14s cubic-bezier(.2,.8,.2,1);
    }
    .xguru-vp-wrap.dark .xguru-vp-card { box-shadow: 0 14px 36px rgba(0,0,0,.55); }
    @keyframes vp-in { from { opacity: 0; transform: translateY(-3px) scale(.98); } to { opacity: 1; transform: none; } }
    .xguru-vp-head { display: flex; align-items: center; gap: 9px; margin-bottom: 10px; }
    .xguru-vp-mascot {
      width: 38px; height: 34px; border-radius: 10px; flex: none;
      display: inline-flex; align-items: center; justify-content: center;
      background: var(--soft); border: 0;
    }
    .xguru-vp-mascot .xguru-vel-ic { width: 30px; height: 27px; display: block; overflow: visible; }
    .xguru-vp-card.t-sprout .xguru-vp-mascot { background: rgba(22, 163, 74, 0.25); }
    .xguru-vp-card.t-surging .xguru-vp-mascot { background: rgba(234, 88, 12, 0.25); }
    .xguru-vp-card.t-viral .xguru-vp-mascot { background: rgba(220, 38, 38, 0.25); }
    .xguru-vp-main { flex: 1; min-width: 0; }
    .xguru-vp-vel-row { display: flex; align-items: center; gap: 6px; }
    .xguru-vp-vel { font-size: 18px; font-weight: 800; letter-spacing: -.3px; font-variant-numeric: tabular-nums; }
    .xguru-vp-tier {
      font-size: 10.5px; font-weight: 700; padding: 1px 7px; border-radius: 999px; border: 0;
      background: var(--soft); color: var(--mute);
    }
    .xguru-vp-card.t-sprout .xguru-vp-tier { background: rgba(22, 163, 74, 0.25); color: #0f6b32; }
    .xguru-vp-card.t-surging .xguru-vp-tier { background: rgba(234, 88, 12, 0.25); color: #c2410c; }
    .xguru-vp-card.t-viral .xguru-vp-tier { background: rgba(220, 38, 38, 0.25); color: #b91c1c; }
    .xguru-vp-mood { font-size: 11.5px; color: var(--mute); margin-top: 1px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .xguru-vp-score-card {
      padding: 8px 9px; border-radius: 10px; background: var(--soft); border: 1px solid var(--line); margin-bottom: 9px;
    }
    .xguru-vp-score-top { display: flex; justify-content: space-between; align-items: center; font-size: 11.5px; margin-bottom: 5px; }
    .xguru-vp-score-top span { color: var(--mute); font-weight: 600; }
    .xguru-vp-score-top b { font-weight: 800; font-variant-numeric: tabular-nums; color: var(--fg); }
    .xguru-vp-bar { height: 5px; border-radius: 999px; background: rgba(15, 20, 25, .07); overflow: hidden; }
    .xguru-vp-wrap.dark .xguru-vp-bar { background: rgba(255, 255, 255, .1); }
    .xguru-vp-bar i { display: block; height: 100%; border-radius: 999px; background: var(--blue); }
    .xguru-vp-card.t-sprout .xguru-vp-bar i { background: linear-gradient(90deg, #34d399, #00ba7c); }
    .xguru-vp-card.t-surging .xguru-vp-bar i { background: linear-gradient(90deg, #fbbf24, #f97316); }
    .xguru-vp-card.t-viral .xguru-vp-bar i { background: linear-gradient(90deg, #fb923c, #f4212e); }
    .xguru-vp-attr { margin-top: 6px; font-size: 11px; font-weight: 600; color: var(--blue); }
    .xguru-vp-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 5px; margin-bottom: 10px; }
    .xguru-vp-cell {
      padding: 5px 6px; border-radius: 8px; background: var(--soft); border: 1px solid var(--line);
      display: flex; flex-direction: column; gap: 1px; min-width: 0;
    }
    .xguru-vp-k { font-size: 10px; color: var(--mute); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .xguru-vp-v { font-size: 12px; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--fg); }
    .xguru-vp-foot {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding-top: 8px; border-top: 1px solid var(--line);
    }
    .xguru-vp-time-wrap {
      position: relative; min-width: 0; max-width: 100%; display: inline-flex; align-items: center;
    }
    .xguru-vp-time {
      font-size: 10.5px; color: var(--mute); min-width: 0; overflow: hidden; text-overflow: ellipsis;
      white-space: nowrap; font-variant-numeric: tabular-nums;
    }
    .xguru-vp-time-wrap.is-rel { cursor: default; }
    .xguru-vp-time-wrap.is-rel .xguru-vp-time {
      border-bottom: 1px dashed rgba(83, 100, 113, .45); transition: color .12s ease, border-color .12s ease;
    }
    .xguru-vp-wrap.dark .xguru-vp-time-wrap.is-rel .xguru-vp-time { border-bottom-color: rgba(139, 152, 165, .45); }
    .xguru-vp-time-wrap.is-rel:hover .xguru-vp-time { color: var(--fg); border-bottom-color: currentColor; }
    .xguru-vp-time-wrap[data-tip]::after {
      content: attr(data-tip); position: absolute; left: 0; bottom: calc(100% + 6px);
      padding: 4px 8px; border-radius: 7px; background: #0f1419; color: #fff;
      font-size: 10.5px; font-weight: 600; line-height: 1.3; white-space: nowrap;
      font-variant-numeric: tabular-nums; box-shadow: 0 6px 16px rgba(0, 0, 0, .24);
      opacity: 0; transform: translateY(3px); pointer-events: none; z-index: 4;
      transition: opacity .12s ease, transform .12s ease;
    }
    .xguru-vp-wrap.dark .xguru-vp-time-wrap[data-tip]::after {
      background: #2f3336; color: #e7e9ea; box-shadow: 0 8px 20px rgba(0, 0, 0, .48);
    }
    .xguru-vp-time-wrap[data-tip]:hover::after { opacity: 1; transform: translateY(0); }
    .xguru-vp-btn {
      flex: none; height: 26px; padding: 0 10px; border-radius: 999px; border: 0;
      background: var(--blue); color: #fff; font: inherit; font-size: 11.5px; font-weight: 700;
      cursor: pointer; white-space: nowrap; transition: background-color .15s ease, transform .1s ease;
    }
    .xguru-vp-btn:hover { background: #1a8cd8; }
    .xguru-vp-btn:active { transform: scale(.96); }
  `;

  function ensureFeedVelStyle() {
    if (!document || document.getElementById(FEED_VEL_STYLE_ID)) return;
    const parent = document.head || document.documentElement;
    if (!parent) return;
    const st = document.createElement('style');
    st.id = FEED_VEL_STYLE_ID;
    st.textContent = FEED_VEL_CSS;
    parent.appendChild(st);
  }

  const badgeMetaMap = new WeakMap();
  let velPopoverHost = null;
  let velPopoverShadow = null;
  let velPopoverWrap = null;
  let velActiveBadge = null;
  let velActivePayload = null;
  let velHideTimer = 0;

  function ensureVelocityPopover() {
    if (velPopoverWrap) return velPopoverWrap;
    if (!document || !document.body) return null;
    velPopoverHost = document.createElement('div');
    velPopoverHost.id = 'xguru-vel-popover';
    velPopoverHost.style.cssText = 'all:initial;position:fixed;left:0;top:0;z-index:2147483350;display:none;pointer-events:auto;';
    velPopoverShadow = velPopoverHost.attachShadow({ mode: 'open' });
    const st = document.createElement('style');
    st.textContent = VEL_POPOVER_CSS;
    velPopoverShadow.appendChild(st);
    velPopoverWrap = document.createElement('div');
    velPopoverWrap.className = 'xguru-vp-wrap';
    velPopoverShadow.appendChild(velPopoverWrap);
    velPopoverHost.addEventListener('mouseenter', () => {
      clearTimeout(velHideTimer);
    });
    velPopoverHost.addEventListener('mouseleave', () => {
      scheduleHideVelocityPopover(140);
    });
    velPopoverShadow.addEventListener('click', (ev) => {
      const btn = ev.target && ev.target.closest && ev.target.closest('[data-act="vel-breakdown"]');
      if (!btn || !velActivePayload) return;
      ev.preventDefault();
      ev.stopPropagation();
      const payload = velActivePayload;
      hideVelocityPopover(true);
      const containerSrc = (!payload.target || !payload.target.isQuoted) && C && typeof C.extractTweetFromContainer === 'function'
        ? C.extractTweetFromContainer(payload.target, acct)
        : null;
      let domQuotedText = '';
      if (payload.target && payload.target.isQuoted && payload.target.tweetContainer && payload.target.tweetContainer.querySelector) {
        const qtNode = payload.target.tweetContainer.querySelector('[data-testid="tweetText"]');
        domQuotedText = qtNode ? String(qtNode.textContent || '').trim() : '';
      }
      const mergedSrc = Object.assign(
        { sourceType: 'timeline' },
        containerSrc || {},
        payload.tweet || {},
        {
          id: (payload.tweet && payload.tweet.id) || (containerSrc && containerSrc.id) || (payload.target && payload.target.linkInfo && payload.target.linkInfo.id) || '',
          text: (payload.tweet && payload.tweet.text) || (containerSrc && containerSrc.text) || domQuotedText || '',
          translatedText: (payload.tweet && payload.tweet.translatedText) || (containerSrc && containerSrc.translatedText) || '',
          translatedLang: (payload.tweet && payload.tweet.translatedLang) || (containerSrc && containerSrc.translatedLang) || '',
          authorHandle: (payload.tweet && payload.tweet.authorHandle) || (containerSrc && containerSrc.authorHandle) || (payload.target && payload.target.linkInfo && payload.target.linkInfo.authorHandle) || '',
          authorName: (payload.tweet && payload.tweet.authorName) || (containerSrc && containerSrc.authorName) || '',
          sourceType: 'timeline',
        }
      );
      openBreakdownForSource(mergedSrc, payload.insight);
    });
    document.body.appendChild(velPopoverHost);
    return velPopoverWrap;
  }

  function hideVelocityPopover(immediate) {
    clearTimeout(velHideTimer);
    if (!velPopoverHost) return;
    if (immediate) {
      velPopoverHost.style.display = 'none';
      velActiveBadge = null;
      velActivePayload = null;
    } else {
      scheduleHideVelocityPopover(140);
    }
  }

  function scheduleHideVelocityPopover(delayMs) {
    clearTimeout(velHideTimer);
    velHideTimer = setTimeout(() => {
      if (velPopoverHost) velPopoverHost.style.display = 'none';
      velActiveBadge = null;
      velActivePayload = null;
    }, Number.isFinite(delayMs) ? delayMs : 160);
  }

  function showVelocityPopover(badgeEl) {
    if (!badgeEl || !badgeEl.isConnected || !V || typeof V.renderVelocityPopover !== 'function') return;
    const payload = badgeMetaMap.get(badgeEl);
    if (!payload) return;
    clearTimeout(velHideTimer);
    const wrap = ensureVelocityPopover();
    if (!wrap || !velPopoverHost) return;
    const lang = settings ? V.resolveLang(settings.lang) : 'zh';
    const createdAt = Number((payload.insight && payload.insight.createdAt) || (payload.tweet && payload.tweet.createdAt)) || 0;
    const liveInsight = createdAt > 0
      ? Object.assign({}, payload.insight || {}, { ageMs: Math.max(0, Date.now() - createdAt) })
      : payload.insight;
    wrap.className = 'xguru-vp-wrap' + (isDark() ? ' dark' : '');
    wrap.innerHTML = V.renderVelocityPopover(payload.tweet, liveInsight, lang, currentTz());
    velActiveBadge = badgeEl;
    velActivePayload = payload;
    velPopoverHost.style.display = 'block';
    velPopoverHost.style.visibility = 'hidden';
    const rect = badgeEl.getBoundingClientRect();
    const card = wrap.firstElementChild;
    const cardW = (card && card.offsetWidth) || 274;
    const cardH = (card && card.offsetHeight) || 220;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = Math.round(rect.left + rect.width / 2 - cardW / 2);
    left = Math.max(8, Math.min(vw - cardW - 8, left));
    let top = Math.round(rect.bottom + 8);
    if (top + cardH > vh - 8 && rect.top - cardH - 8 >= 8) {
      top = Math.round(rect.top - cardH - 8);
    }
    velPopoverHost.style.left = `${left}px`;
    velPopoverHost.style.top = `${top}px`;
    velPopoverHost.style.visibility = 'visible';
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('pointerdown', (ev) => {
      if (!velPopoverHost || velPopoverHost.style.display === 'none') return;
      const t = ev.target;
      if (t === velPopoverHost || (t && t.closest && t.closest('[data-xguru-vel-badge]'))) return;
      hideVelocityPopover(true);
    }, true);
  }

  function resolveFeedMetricsForTarget(target, now) {
    let tid = String((target && target.linkInfo && target.linkInfo.id) || '').trim();
    let cached = tid ? feedMetricsCache.get(tid) : null;
    if (!cached && target && target.isQuoted && target.parentTweetId) {
      const pKey = String(target.parentTweetId);
      const parentMetrics = feedMetricsCache.get(pKey);
      const parentMeta = tweetMetaCache.get(pKey);
      const quotedId = String((parentMetrics && parentMetrics.quotedStatusId) || (parentMeta && parentMeta.quotedStatusId) || '').trim();
      if (quotedId) {
        tid = quotedId;
        cached = feedMetricsCache.get(quotedId) || null;
      }
    }
    const dom = R && typeof R.extractDomTweetMetrics === 'function' ? R.extractDomTweetMetrics(target, now) : null;
    if (cached && dom) {
      return Object.assign({}, cached, {
        views: Math.max(cached.views || 0, dom.views || 0),
        likes: Math.max(cached.likes || 0, dom.likes || 0),
        retweets: Math.max(cached.retweets || 0, dom.retweets || 0),
        replies: Math.max(cached.replies || 0, dom.replies || 0),
        bookmarks: Math.max(cached.bookmarks || 0, dom.bookmarks || 0),
      });
    }
    if (cached) return cached;
    if (dom) {
      const containerSrc = (!target || !target.isQuoted) && C && typeof C.extractTweetFromContainer === 'function'
        ? C.extractTweetFromContainer(target, acct)
        : null;
      return Object.assign({}, containerSrc || {}, dom);
    }
    return null;
  }

  function syncFeedVelocityBadges() {
    if (!document || !document.documentElement) return;
    document.documentElement.dataset.xguruTheme = isDark() ? 'dark' : 'light';
    if (settings && settings.feedVelocityBadge === false) {
      document.querySelectorAll('[data-xguru-vel-badge]').forEach((el) => el.remove());
      hideVelocityPopover(true);
    }
  }

  function findOwnVelocityBadge(target) {
    if (!target) return null;
    if (target.insertParent && target.insertParent.children) {
      for (const ch of target.insertParent.children) {
        if (ch && ch.getAttribute && ch.getAttribute('data-xguru-vel-badge') === '1') return ch;
      }
    }
    if (target.headerRow && target.headerRow.querySelectorAll) {
      for (const b of target.headerRow.querySelectorAll('[data-xguru-vel-badge]')) {
        if (target.isQuoted) return b;
        if (!(C && typeof C.isInsideQuotedCard === 'function' && C.isInsideQuotedCard(b, target.tweetContainer))) {
          return b;
        }
      }
    }
    return null;
  }

  function injectFeedVelocityBadges(targets) {
    if (!document || !document.body || !R || typeof R.buildVelocityInsight !== 'function') return;
    if (settings && settings.feedVelocityBadge === false) {
      document.querySelectorAll('[data-xguru-vel-badge]').forEach((el) => el.remove());
      hideVelocityPopover(true);
      return;
    }
    if (/^\/(i\/account_analytics|i\/jf\/|settings\/|messages)/.test(location.pathname)) return;
    ensureFeedVelStyle();
    document.documentElement.dataset.xguruTheme = isDark() ? 'dark' : 'light';
    const lang = settings ? V.resolveLang(settings.lang) : 'zh';
    const now = Date.now();
    for (const target of targets || []) {
      if (!target || !target.insertParent) continue;
      const metrics = resolveFeedMetricsForTarget(target, now);
      const existingBadge = findOwnVelocityBadge(target);
      if (!metrics || !metrics.views || !metrics.createdAt) {
        if (existingBadge) existingBadge.remove();
        continue;
      }
      const insight = R.buildVelocityInsight(metrics, now, lang);
      const velKey = `${insight.tier}|${insight.velocityLabel}|${lang}`;
      let badge = existingBadge;
      if (!badge) {
        badge = document.createElement('button');
        badge.type = 'button';
        badge.setAttribute('data-xguru-vel-badge', '1');
        badge.addEventListener('mouseenter', (ev) => {
          if (target.isQuoted) ev.stopPropagation();
          showVelocityPopover(badge);
        });
        badge.addEventListener('mouseleave', () => scheduleHideVelocityPopover(180));
        badge.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (velActiveBadge === badge && velPopoverHost && velPopoverHost.style.display === 'block') {
            hideVelocityPopover(true);
          } else {
            showVelocityPopover(badge);
          }
        });
        const writeBtn = target.insertParent.querySelector('[data-xguru-write-btn]');
        target.insertParent.insertBefore(badge, writeBtn || target.insertBefore || null);
      }
      badge.className = `xguru-vel-badge t-${insight.tier}`
        + (target.insertMode === 'prependRight' ? ' xguru-in-right' : '')
        + (target.isQuoted ? ' xguru-in-quoted' : '');
      badge.setAttribute('aria-label', `${insight.velocityLabel} · ${insight.score}/100`);
      if (badge.dataset.xguruVelKey !== velKey) {
        badge.dataset.xguruVelKey = velKey;
        badge.innerHTML = V.renderVelocityBadgeInner(insight);
      }
      badgeMetaMap.set(badge, { tweet: metrics, insight, target });
      if (velActiveBadge === badge && velPopoverHost && velPopoverHost.style.display === 'block') {
        velActivePayload = { tweet: metrics, insight, target };
      }
    }
  }

  /* ---------- 信息流推文旁「帮我写稿 / 帮我评价」小精灵入口 ---------- */
  const FEED_BTN_STYLE_ID = 'xguru-feed-btn-style';
  const FEED_BTN_CSS = `
    .xguru-feed-write-btn {
      position: relative; z-index: 1;
      margin-left: auto; margin-right: 6px; flex: 0 0 auto; align-self: center;
      display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 5px;
      border-radius: 999px; border: 0;
      background: transparent; color: #536471;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", sans-serif;
      font-size: 12px; font-weight: 700; line-height: 1; white-space: nowrap;
      cursor: pointer; box-sizing: border-box;
      transition: background-color .15s ease, color .15s ease, transform .1s ease;
    }
    .xguru-feed-write-btn.xguru-in-right { margin-left: auto; margin-right: 6px; }
    .xguru-feed-write-btn.xguru-inline-reply { margin-left: auto; margin-right: 8px; height: 32px; padding: 0 8px; font-size: 13px; }
    .xguru-feed-write-btn:hover { background: rgba(29,155,240,.10); color: #1d9bf0; }
    .xguru-feed-write-btn:active { transform: scale(.96); }
    .xguru-feed-mascot { display: block; flex: none; width: 22px; height: 20px; }
    html[data-xguru-theme="dark"] .xguru-feed-write-btn {
      background: transparent; border: 0; color: #8b98a5;
    }
    html[data-xguru-theme="dark"] .xguru-feed-write-btn:hover {
      background: rgba(29,155,240,.14); color: #5bc0ff;
    }
  `;

  function feedBtnCopy(isReply) {
    return isReply
      ? {
          mode: 'reply',
          lbl: V.L('帮我评价', 'Reply'),
          aria: V.L('用蓝V小精灵帮我评价', 'Reply with XGuru Copilot'),
        }
      : {
          mode: 'post',
          lbl: V.L('帮我写稿', 'Draft'),
          aria: V.L('用蓝V小精灵帮我写稿', 'Draft with XGuru Copilot'),
        };
  }

  function ensureFeedBtnStyle() {
    if (!document || document.getElementById(FEED_BTN_STYLE_ID)) return;
    const parent = document.head || document.documentElement;
    if (!parent) return;
    const st = document.createElement('style');
    st.id = FEED_BTN_STYLE_ID;
    st.textContent = FEED_BTN_CSS;
    parent.appendChild(st);
  }

  function applyFeedBtnCopy(btn, isReply) {
    const copy = feedBtnCopy(isReply);
    if (btn.dataset.xguruMode !== copy.mode) btn.dataset.xguruMode = copy.mode;
    const span = btn.querySelector('span');
    if (span && span.textContent !== copy.lbl) span.textContent = copy.lbl;
    if (btn.getAttribute('aria-label') !== copy.aria) btn.setAttribute('aria-label', copy.aria);
  }

  function syncFeedWriteButtons() {
    if (!document || !document.documentElement) return;
    document.documentElement.dataset.xguruTheme = isDark() ? 'dark' : 'light';
    if (settings && settings.copilotFeedBtn === false) {
      document.querySelectorAll('[data-xguru-write-btn]').forEach((btn) => btn.remove());
      return;
    }
    if (settings) V.setLang(V.resolveLang(settings.lang));
    document.querySelectorAll('[data-xguru-write-btn]').forEach((btn) => {
      applyFeedBtnCopy(btn, btn.dataset.xguruMode === 'reply');
    });
  }

  function injectTweetWriteButtons(preTargets, preGetStyle) {
    if (!document || !document.body || !C || typeof C.findFeedTweetTargets !== 'function') return;
    if (settings && settings.copilotFeedBtn === false) {
      document.querySelectorAll('[data-xguru-write-btn]').forEach((btn) => btn.remove());
      return;
    }
    if (/^\/(i\/account_analytics|i\/jf\/|settings\/|messages)/.test(location.pathname)) return;
    ensureFeedBtnStyle();
    document.documentElement.dataset.xguruTheme = isDark() ? 'dark' : 'light';
    if (settings) V.setLang(V.resolveLang(settings.lang));
    const getStyle = preGetStyle || (typeof window.getComputedStyle === 'function' ? window.getComputedStyle : null);
    const targets = preTargets || C.findFeedTweetTargets(document, getStyle, { pathname: location.pathname });
    for (const target of targets) {
      const existingBtn = (target.headerRow && target.headerRow.querySelector('[data-xguru-write-btn]'))
        || (target.tweetContainer && target.tweetContainer.querySelector('[data-xguru-write-btn]'));
      if (existingBtn) {
        applyFeedBtnCopy(existingBtn, Boolean(target.isReply));
        continue;
      }
      const copy = feedBtnCopy(Boolean(target.isReply));
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'xguru-feed-write-btn' + (target.insertMode === 'prependRight' ? ' xguru-in-right' : '');
      btn.setAttribute('data-xguru-write-btn', '1');
      btn.dataset.xguruMode = copy.mode;
      btn.setAttribute('aria-label', copy.aria);
      btn.innerHTML = `${V.MASCOT_MINI_SVG || ''}<span>${V.esc(copy.lbl)}</span>`;
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const src = C.extractTweetFromContainer(target, acct);
        if (!src) return;
        const isReply = btn.dataset.xguruMode === 'reply';
        if (isReply) {
          src.isReply = true;
          if (typeof C.extractThreadContextFromTargets === 'function') {
            src.threadContext = C.extractThreadContextFromTargets(target, targets, acct, { pathname: location.pathname });
          }
        }
        const tpl = isReply
          ? (settings && settings.copilotReplyTemplate)
          : (settings && settings.copilotTemplate);
        openCopilotForSource(src, tpl, {
          mode: isReply ? 'reply' : 'post',
          replyTargetEl: target.tweetContainer,
        });
      });
      target.insertParent.insertBefore(btn, target.insertBefore || null);
    }
    injectInlineReplyButtons(targets, getStyle);
  }

  function injectInlineReplyButtons(feedTargets, getStyle) {
    if (!document || !document.body || !C || typeof C.findInlineReplyComposerTargets !== 'function') return;
    const inlineTargets = C.findInlineReplyComposerTargets(document, getStyle, { pathname: location.pathname });
    for (const it of inlineTargets) {
      const existing = it.composerContainer.querySelector('[data-xguru-inline-reply-btn]');
      if (existing) {
        applyFeedBtnCopy(existing, true);
        if (existing.parentElement !== it.insertParent || existing.nextSibling !== it.insertBefore) {
          it.insertParent.insertBefore(existing, it.insertBefore || null);
        }
        continue;
      }
      const copy = feedBtnCopy(true);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'xguru-feed-write-btn xguru-inline-reply';
      btn.setAttribute('data-xguru-write-btn', '1');
      btn.setAttribute('data-xguru-inline-reply-btn', '1');
      btn.dataset.xguruMode = copy.mode;
      btn.setAttribute('aria-label', copy.aria);
      btn.innerHTML = `${V.MASCOT_MINI_SVG || ''}<span>${V.esc(copy.lbl)}</span>`;
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const latestTargets = (typeof C.findFeedTweetTargets === 'function')
          ? C.findFeedTweetTargets(document, getStyle, { pathname: location.pathname })
          : feedTargets;
        const focal = (latestTargets || []).find((t) => t.linkInfo && t.linkInfo.id === it.detailId) || null;
        const src = (focal && C.extractTweetFromContainer(focal, acct)) || {
          id: it.detailId,
          url: `https://x.com/${it.detailAuthor}/status/${it.detailId}`,
          authorHandle: it.detailAuthor,
          authorName: it.detailAuthor,
          text: '',
          sourceType: 'timeline',
          isReply: true,
          replyToHandles: [],
        };
        src.isReply = true;
        if (focal && typeof C.extractThreadContextFromTargets === 'function') {
          src.threadContext = C.extractThreadContextFromTargets(focal, latestTargets, acct, { pathname: location.pathname });
        }
        openCopilotForSource(src, settings && settings.copilotReplyTemplate, {
          mode: 'reply',
          replyTargetEl: focal ? focal.tweetContainer : null,
          inlineComposerEl: it.composerContainer,
        });
      });
      it.insertParent.insertBefore(btn, it.insertBefore || null);
    }
  }

  let timelineScanRaf = 0;
  let timelineObserver = null;
  function injectFeedDecorations() {
    if (!document || !document.body || !C || typeof C.findFeedTweetTargets !== 'function') return;
    const needWrite = !(settings && settings.copilotFeedBtn === false);
    const needVel = !(settings && settings.feedVelocityBadge === false);
    if (!needWrite) document.querySelectorAll('[data-xguru-write-btn]').forEach((btn) => btn.remove());
    if (!needVel) {
      document.querySelectorAll('[data-xguru-vel-badge]').forEach((el) => el.remove());
      hideVelocityPopover(true);
    }
    const needXcos = !!xcosCall('wantsTargets');
    const needMarks = FM.wants(acct, location.pathname);
    if (!needMarks) FM.clear();
    if (!PF.foldOn(acct)) FF.restore();
    if (!needWrite && !needVel && !needXcos && !needMarks) {
      xcosCall('decorate', []);
      return;
    }
    if (/^\/(i\/account_analytics|i\/jf\/|settings\/|messages)/.test(location.pathname)) return;
    const getStyle = typeof window.getComputedStyle === 'function' ? window.getComputedStyle : null;
    const targets = C.findFeedTweetTargets(document, getStyle, { pathname: location.pathname });
    if (needVel) {
      const quotedTargets = typeof C.findQuotedTweetTargets === 'function'
        ? C.findQuotedTweetTargets(document, getStyle, targets)
        : [];
      injectFeedVelocityBadges(quotedTargets.length ? targets.concat(quotedTargets) : targets);
    }
    if (needWrite) injectTweetWriteButtons(targets, getStyle);
    if (needMarks) {
      document.documentElement.dataset.xguruTheme = isDark() ? 'dark' : 'light';
      V.setLang(V.resolveLang(settings && settings.lang));
    }
    xcosCall('decorate', needXcos ? targets : []);
    if (needMarks) { // 排在战略徽章之后：✓ / ✕ 要跟在它后面
      FM.decorate(targets, {
        acct, handle, now: Date.now(), blocked: xcosCall('blockedHandles') || [], handled: handledPosts(),
        onVote: (id, v, owner, tweet) => {
          if (v < 0) FF.touch(id, Date.now());
          return voteRadar(id, v, owner, tweet).then(renderSoon);
        },
      });
    }
    // 离开主页时不动：帖子可能还在弹窗后面，改了高度会跳
    if (needMarks && PF.foldOn(acct)) FF.apply(targets, { acct, handle, now: Date.now(), blocked: xcosCall('blockedHandles') || [], handled: handledPosts() });
  }
  function scheduleTimelineScan() {
    if (timelineScanRaf) return;
    timelineScanRaf = requestAnimationFrame(() => {
      timelineScanRaf = 0;
      injectFeedDecorations();
    });
  }
  function startTimelineObserver() {
    if (timelineObserver || !document.documentElement) return;
    injectFeedDecorations();
    timelineObserver = new MutationObserver((records) => {
      FF.refold(records);
      scheduleTimelineScan();
    });
    timelineObserver.observe(document.documentElement, { childList: true, subtree: true });
  }

  (async () => {
    logEvent('info', 'boot', { path: location.pathname });
    const [s, cachedHandle, onboardDismissed] = await Promise.all([S.loadSettings(), S.loadLastHandle(), loadOnboardDismissed(), loadCloudState()]);
    settings = s;
    kickCloudSync(0);
    if (onboardDismissed) ui.dismissOnboard = true;
    ui.collapsed = !!settings.collapsed;
    if (settings.embedSidebar !== false) startMountObserver();
    const detected = detectHandle();
    if (detected) await setHandle(detected, false);
    else if (cachedHandle) await setHandle(cachedHandle, true);
    watchOcrPage();
    watchAnalyticsPaywall();
    startTimelineObserver();
  })();
})();
