/*
 * X Creator OS · 续写与回看的面板控制（docs/GROWTH_ENGINE.md）。
 *
 * 状态放在 ui.copilot（mode === 'sequel'）的 sequel 字段里，画面由 growth-view.js 渲染、main.js 的写稿面板外壳承载。
 * 与 main.js 只经 host 交互（XP.sequelHost）：
 *   getHandle / getAcct / getUi / render / lang / callAi(prompt, opts) / outputLang(source, opts) / expertise() / fill(text)
 * 存储只经后台：sendOp(handle, op) → xcos:growth-op（串行写入），loadState(handle) 只读。
 *
 * 不变量：
 *  - 打开、刷新与输入都不调用模型；只有「请 AI 协助」调用。AI 回复与素材只在内存中。
 *  - 填入编辑器、复制或文字相近都不建立关联；关联只在本人点「确认关联」后由后台校验写入。
 *  - 写入一律带打开面板时的账号；账号切换后关闭面板，迟到的 AI 回复与操作结果直接丢弃。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const G = () => (isNode ? require('../core/growth.js') : root.XP && root.XP.growth);
  const GV = () => (isNode ? require('./growth-view.js') : root.XP && root.XP.growthView);
  const Cp = () => (isNode ? require('../core/copilot.js') : root.XP && root.XP.copilot);

  const INPUT_FIELDS = new Set(['lookup', 'valueNote', 'material', 'materialPublic', 'text', 'parentTextInput', 'confirmInput', 'changeNote']);
  const TOUCH_FIELDS = new Set(['valueNote', 'material', 'text', 'parentTextInput']);

  function newId() {
    return `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }

  function createController(host) {
    const h = host || {};
    let aiSeq = 0;

    const g = () => G();
    const lang = () => (typeof h.lang === 'function' && h.lang() === 'en' ? 'en' : 'zh');
    const L = (zh, en) => (lang() === 'en' ? en : zh);
    const now = () => (typeof h.now === 'function' ? h.now() : Date.now());
    const makeId = () => (typeof h.newId === 'function' ? h.newId() : newId());
    const render = () => { if (typeof h.render === 'function') h.render(); };
    const enabled = () => (typeof h.enabled === 'function' ? !!h.enabled() : false);

    function uiObj() {
      return (typeof h.getUi === 'function' && h.getUi()) || {};
    }

    function cp() {
      const c = uiObj().copilot;
      return c && c.open && c.mode === 'sequel' && c.sequel ? c : null;
    }

    function sqOf() {
      const c = cp();
      return c ? c.sequel : null;
    }

    function handleKey() {
      return g().hk(typeof h.getHandle === 'function' ? h.getHandle() : '');
    }

    /** 当前账号的已同步帖子；acct 与 handle 不一致（切换账号的过渡期）时为空 */
    function posts() {
      const a = typeof h.getAcct === 'function' ? h.getAcct() : null;
      const k = handleKey();
      return a && k && g().hk(a.handle) === k && Array.isArray(a.posts) ? a.posts : [];
    }

    function findPost(id) {
      return posts().find((p) => p && String(p.id) === String(id)) || null;
    }

    function sameAccount(sq) {
      return !!(sq && sq.handle && sq.handle === handleKey());
    }

    function setNote(sq, text, kind) {
      sq.note = text || '';
      sq.noteKind = kind || '';
    }

    function emptyAi() {
      return { loading: false, error: '', drafts: [], angles: [], reason: '' };
    }

    function newSequel(hkey, view) {
      return {
        handle: hkey,
        view,
        state: null,
        loadError: '',
        lookup: '',
        lookupError: '',
        parentId: '',
        parentKind: '',
        parentText: '',
        parentTextInput: '',
        draftId: '',
        value: '',
        valueNote: '',
        material: '',
        materialPublic: false,
        materialPublicSet: false,
        text: '',
        touched: false,
        ai: emptyAi(),
        aiReq: 0,
        undoText: null,
        note: '',
        noteKind: '',
        confirmInput: '',
        confirmChildId: '',
        changeNote: '',
        reviewChildId: '',
        unlinkArm: '',
        armDelete: '',
        busy: false,
      };
    }

    function sourceFor(sq) {
      return { id: sq.parentId || '', text: sq.parentText || sq.parentTextInput || '', sourceType: 'sequel', isReply: false };
    }

    function openPanel(sq) {
      uiObj().copilot = {
        open: true,
        mode: 'sequel',
        source: sourceFor(sq),
        sequel: sq,
        reqId: 0,
        loading: false,
        error: '',
        text: '',
        drafts: [],
        angles: [],
        draftIdx: 0,
        fillNote: '',
        fillNoteKind: '',
        publishing: false,
        draftCache: {},
      };
      render();
      reload(sq);
    }

    async function reload(sq) {
      let raw = null;
      try {
        raw = typeof h.loadState === 'function' ? await h.loadState(sq.handle) : null;
      } catch (e) {
        if (sqOf() === sq) {
          sq.loadError = g().errorText('unavailable', lang());
          render();
        }
        return;
      }
      if (sqOf() !== sq) return;
      sq.state = g().normalizeState(raw, sq.handle);
      sq.loadError = '';
      if (sq.view === 'write' && !sq.touched && !sq.value) resumeLatestDraft(sq);
      render();
    }

    function setParent(sq, post) {
      sq.parentId = String(post.id);
      sq.parentKind = post.kind || '';
      sq.parentText = String(post.text || '').trim();
      sq.parentTextInput = '';
      sq.draftId = makeId();
      sq.value = '';
      sq.valueNote = '';
      sq.material = '';
      sq.materialPublic = false;
      sq.materialPublicSet = false;
      sq.text = '';
      sq.touched = false;
      sq.ai = emptyAi();
      sq.undoText = null;
      sq.confirmInput = '';
      sq.confirmChildId = '';
      sq.changeNote = '';
      const c = cp();
      if (c) {
        c.source = sourceFor(sq);
        c.expertise = null; // 换了原帖：「专业视角」回到默认（跟随这条原帖的初筛）
      }
    }

    function loadDraft(sq, d) {
      sq.draftId = d.id;
      sq.value = d.value || '';
      sq.valueNote = d.valueNote || '';
      sq.text = d.text || '';
      sq.touched = false;
      sq.ai = emptyAi();
      sq.undoText = null;
      sq.confirmInput = d.pendingChildId || '';
      sq.confirmChildId = '';
      sq.changeNote = '';
    }

    function resumeLatestDraft(sq) {
      const d = g().draftsFor(sq.state, sq.parentId)[0];
      if (!d) return;
      loadDraft(sq, d);
      setNote(sq, L('已打开这条帖子上次的草稿。', 'Opened your last draft for this post.'));
    }

    /* ---------- 打开 ---------- */

    function open(postId) {
      if (!enabled()) return false;
      const hkey = handleKey();
      if (!hkey) return false;
      const sq = newSequel(hkey, 'write');
      const post = findPost(postId);
      if (post) setParent(sq, post);
      else {
        sq.view = 'home';
        sq.lookup = String(postId || '');
        sq.lookupError = g().errorText('not_synced', lang());
      }
      openPanel(sq);
      return true;
    }

    function openHome() {
      if (!enabled()) return false;
      const hkey = handleKey();
      if (!hkey) return false;
      openPanel(newSequel(hkey, 'home'));
      return true;
    }

    /* ---------- 写操作（经后台） ---------- */

    async function send(sq, op) {
      if (!sameAccount(sq)) return { ok: false, code: 'account_changed' };
      if (!enabled() && op.type !== 'clear') return { ok: false, code: 'disabled' };
      let res;
      try {
        res = typeof h.sendOp === 'function' ? await h.sendOp(sq.handle, op) : null;
      } catch (e) {
        res = null;
      }
      return res && typeof res === 'object' ? res : { ok: false, code: 'unavailable' };
    }

    /** 结果回来时面板还是同一个、账号也没变才应用 */
    function stillHere(sq) {
      return sqOf() === sq && sameAccount(sq);
    }

    function applyState(sq, res) {
      if (res && res.state) sq.state = g().normalizeState(res.state, sq.handle);
    }

    async function save(opts) {
      const o = opts || {};
      const sq = sqOf();
      if (!sq) return false;
      if (!sq.value) {
        setNote(sq, L('先选这次多给读者什么。', 'Choose what this adds first.'), 'err');
        render();
        return false;
      }
      if (!sq.parentId) return false;
      sq.busy = true;
      render();
      const res = await send(sq, {
        type: 'saveDraft',
        draft: {
          id: sq.draftId,
          parentId: sq.parentId,
          value: sq.value,
          valueNote: sq.valueNote,
          text: sq.value === g().NOTE_ONLY ? '' : sq.text,
        },
      });
      if (sqOf() !== sq) return false;
      sq.busy = false;
      if (res.ok) {
        applyState(sq, res);
        if (!o.quiet) setNote(sq, sq.value === g().NOTE_ONLY ? L('已保存笔记。', 'Note saved.') : L('已保存草稿。', 'Draft saved.'), 'ok');
      } else {
        setNote(sq, g().errorText(res.code, lang()), 'err');
      }
      render();
      return !!res.ok;
    }

    /* ---------- 请 AI 协助（只在点击时） ---------- */

    async function assist() {
      const sq = sqOf();
      if (!sq || !sameAccount(sq)) return false;
      const ws = GV().writeState(sq);
      if (!ws.canAi) return false;
      const reqId = ++aiSeq;
      sq.aiReq = reqId;
      sq.ai = Object.assign(emptyAi(), { loading: true });
      setNote(sq, '');
      render();
      const parentText = sq.parentText || sq.parentTextInput;
      /* 「专业视角」开关（main.js，默认跟随原帖的初筛）：false 时不发送身份背景、赛道与目标受众；null 为没有开关，照旧 */
      const ex = typeof h.expertise === 'function' ? h.expertise() : null;
      const outLang = typeof h.outputLang === 'function' ? h.outputLang({ id: sq.parentId, text: parentText }, { expertise: ex !== false }) : null;
      const prompt = g().buildSequelPrompt({
        parentText,
        parentKind: sq.parentKind,
        value: sq.value,
        valueNote: sq.valueNote,
        material: sq.material,
        materialPublic: sq.materialPublic,
        lang: lang(),
        outputLang: outLang,
      });
      let res;
      try {
        res = typeof h.callAi === 'function' ? await h.callAi(prompt, { timeoutMs: 45000, xcosKind: 'sequel', xcosExpertise: ex === false ? false : undefined }) : null;
      } catch (e) {
        res = { ok: false, error: (e && e.message) || '' };
      }
      // 面板已关闭、发起了新的请求或账号已切换：丢弃这次回复
      if (!stillHere(sq) || sq.aiReq !== reqId) return false;
      sq.ai.loading = false;
      if (!res || !res.ok) {
        sq.ai.error = (res && res.error) || L('AI 协助失败，可以继续手写，或稍后再试。', 'AI help failed. Keep writing yourself or retry later.');
      } else {
        const C = Cp();
        const parsed = C && typeof C.parseDraftResponse === 'function' ? C.parseDraftResponse(res.text) : { drafts: [], angles: [] };
        if (!parsed.drafts.length) sq.ai.error = L('没能解析出草稿，可以再试一次。', 'Could not read a draft from the reply. Try again.');
        else {
          sq.ai.drafts = parsed.drafts.slice(0, 3);
          sq.ai.angles = (parsed.angles || []).slice(0, 3);
          sq.ai.reason = parsed.reason || '';
        }
      }
      render();
      return true;
    }

    /* ---------- 填入 X（不发布，不建立关联） ---------- */

    async function fill() {
      const sq = sqOf();
      if (!sq) return false;
      const ws = GV().writeState(sq);
      if (!ws.canFill) {
        if (ws.pendingMark) {
          setNote(sq, L('草稿里还有【待查】：核实后删掉标记才能填入 X。', 'Remove the [VERIFY] marks after checking the facts.'), 'err');
          render();
        }
        return false;
      }
      const text = String(sq.text || '').trim();
      let r;
      try {
        r = typeof h.fill === 'function' ? await h.fill(text) : null;
      } catch (e) {
        r = null;
      }
      if (sqOf() !== sq) return false;
      if (r && (r.ok || r.intent)) {
        await save({ quiet: true });
        if (sqOf() !== sq) return false;
        setNote(sq, L('已填入 X 编辑器，检查后由你点发布。发布后回来点「已发布，去确认」。', 'Filled into X. Review and post it yourself, then come back and click “Published? Confirm”.'), 'ok');
      } else {
        setNote(sq, L('没能填入 X 编辑器：可以复制草稿手动发布。', 'Could not fill the X composer. Copy the draft and post it manually.'), 'err');
      }
      render();
      return !!(r && (r.ok || r.intent));
    }

    /* ---------- 确认是哪条新帖 ---------- */

    async function toConfirm() {
      const sq = sqOf();
      if (!sq || !GV().writeState(sq).canConfirm) return false;
      const ok = await save({ quiet: true });
      if (!ok || sqOf() !== sq) return false;
      sq.view = 'confirm';
      if (!sq.changeNote) {
        const lbl = g().valueLabel(sq.value, lang());
        sq.changeNote = [lbl, String(sq.valueNote || '').trim()].filter(Boolean).join(L('：', ': ')).slice(0, g().MAX_NOTE);
      }
      setNote(sq, '');
      render();
      return true;
    }

    async function check() {
      const sq = sqOf();
      if (!sq) return false;
      const ref = g().parsePostRef(sq.confirmInput);
      if (!ref) return fail(sq, 'bad_ref');
      if (ref.handle && g().hk(ref.handle) !== sq.handle) return fail(sq, 'other_account');
      if (ref.id === sq.parentId) return fail(sq, 'self_link');
      const post = findPost(ref.id);
      if (post) {
        sq.confirmChildId = ref.id;
        setNote(sq, L('这条在已同步的帖子里，核对无误后点「确认关联」。', 'Found among your synced posts. Click “Confirm link” if it is right.'), 'ok');
        render();
        return true;
      }
      // 核对不了作者：只记为待确认，不建立关联
      const res = await send(sq, { type: 'markPending', draftId: sq.draftId, childId: ref.id });
      if (sqOf() !== sq) return false;
      if (!res.ok) return fail(sq, res.code);
      applyState(sq, res);
      sq.confirmChildId = '';
      setNote(sq, L('还核对不了作者：已记为待确认。发布后打开「数据分析 › 内容」同步一次，再回来点「核对」。', "Can't verify the author yet; saved as to-confirm. Open Analytics › Content once after posting, then click Check again."), 'ok');
      render();
      return true;
    }

    function fail(sq, code) {
      setNote(sq, g().errorText(code, lang()), 'err');
      render();
      return false;
    }

    async function confirm() {
      const sq = sqOf();
      if (!sq || !sq.confirmChildId) return false;
      sq.busy = true;
      render();
      const res = await send(sq, {
        type: 'confirm',
        parentId: sq.parentId,
        childId: sq.confirmChildId,
        changeNote: sq.changeNote,
        draftId: sq.draftId,
      });
      if (sqOf() !== sq) return false;
      sq.busy = false;
      if (!res.ok) return fail(sq, res.code);
      applyState(sq, res);
      sq.reviewChildId = sq.confirmChildId;
      sq.view = 'review';
      sq.unlinkArm = '';
      // 草稿已随确认收掉；再写一条续篇时用新的草稿编号
      sq.draftId = makeId();
      sq.value = '';
      sq.valueNote = '';
      sq.text = '';
      sq.confirmChildId = '';
      sq.confirmInput = '';
      setNote(sq, res.code === 'exists' ? g().errorText('exists', lang()) : L('已确认关联。', 'Linked.'), 'ok');
      render();
      return true;
    }

    /* ---------- 动作分发 ---------- */

    async function onAction(act, data) {
      const d = data || {};
      if (act === 'seq-open') return open(d.id);
      if (act === 'seq-home') return openHome();
      const sq = sqOf();
      if (!sq) return false;
      if (act !== 'seq-del-draft' && act !== 'seq-clear-all') sq.armDelete = '';
      if (act !== 'seq-unlink') sq.unlinkArm = '';
      if (!sameAccount(sq)) {
        setNote(sq, g().errorText('account_changed', lang()), 'err');
        render();
        return false;
      }
      switch (act) {
        case 'seq-back':
          sq.view = 'home';
          setNote(sq, '');
          render();
          return true;
        case 'seq-back-write':
          sq.view = 'write';
          setNote(sq, '');
          render();
          return true;
        case 'seq-lookup': {
          const ref = g().parsePostRef(sq.lookup);
          if (!ref) {
            sq.lookupError = g().errorText('bad_ref', lang());
            render();
            return false;
          }
          const r = g().resolveOwnPost(posts(), ref, sq.handle);
          if (!r.ok) {
            sq.lookupError = g().errorText(r.code, lang());
            render();
            return false;
          }
          sq.lookupError = '';
          sq.lookup = '';
          setParent(sq, r.post);
          sq.view = 'write';
          setNote(sq, '');
          if (sq.state) resumeLatestDraft(sq);
          render();
          return true;
        }
        case 'seq-value': {
          const v = d.v === g().NOTE_ONLY || g().valueType(d.v) ? d.v : '';
          if (!v) return false;
          sq.value = v;
          sq.touched = true;
          setNote(sq, '');
          render();
          return true;
        }
        case 'seq-save':
          return save();
        case 'seq-ai':
          return assist();
        case 'seq-ai-use': {
          const t = sq.ai && sq.ai.drafts ? sq.ai.drafts[Number(d.idx)] : null;
          if (t == null) return false;
          sq.undoText = sq.text;
          sq.text = t;
          sq.touched = true;
          render();
          return true;
        }
        case 'seq-ai-undo':
          if (sq.undoText == null) return false;
          sq.text = sq.undoText;
          sq.undoText = null;
          render();
          return true;
        case 'seq-fill':
          return fill();
        case 'seq-to-confirm':
          return toConfirm();
        case 'seq-pick':
          if (!g().validId(String(d.id || ''))) return false;
          sq.confirmChildId = String(d.id);
          setNote(sq, '');
          render();
          return true;
        case 'seq-check':
          return check();
        case 'seq-pending-clear': {
          const res = await send(sq, { type: 'clearPending', draftId: sq.draftId });
          if (sqOf() !== sq) return false;
          if (!res.ok) return fail(sq, res.code);
          applyState(sq, res);
          sq.confirmInput = '';
          setNote(sq, '');
          render();
          return true;
        }
        case 'seq-confirm':
          return confirm();
        case 'seq-resume': {
          const dr = sq.state && sq.state.drafts[d.draft];
          if (!dr) return false;
          const post = findPost(dr.parentId);
          if (!post) return fail(sq, 'parent_not_own');
          setParent(sq, post);
          loadDraft(sq, dr);
          setNote(sq, '');
          if (dr.pendingChildId && g().draftStatus(dr) === 'pending') {
            sq.view = 'confirm';
            sq.changeNote = [g().valueLabel(dr.value, lang()), dr.valueNote].filter(Boolean).join(L('：', ': ')).slice(0, g().MAX_NOTE);
            if (findPost(dr.pendingChildId)) {
              sq.confirmChildId = dr.pendingChildId;
              setNote(sq, L('待确认的新帖已同步，核对无误后点「确认关联」。', 'The pending post is synced now. Click “Confirm link” if it is right.'), 'ok');
            }
          } else {
            sq.view = 'write';
          }
          render();
          return true;
        }
        case 'seq-del-draft': {
          const id = String(d.draft || '');
          if (sq.armDelete !== id) {
            sq.armDelete = id;
            render();
            return false;
          }
          sq.armDelete = '';
          const res = await send(sq, { type: 'deleteDraft', draftId: id });
          if (sqOf() !== sq) return false;
          if (!res.ok) return fail(sq, res.code);
          applyState(sq, res);
          setNote(sq, L('已删除。', 'Deleted.'), 'ok');
          render();
          return true;
        }
        case 'seq-review':
          if (!sq.state || !sq.state.links[String(d.child || '')]) return false;
          sq.reviewChildId = String(d.child);
          sq.view = 'review';
          setNote(sq, '');
          render();
          return true;
        case 'seq-unlink': {
          const child = String(d.child || '');
          const l = sq.state && sq.state.links[child];
          if (!l) return false;
          if (sq.unlinkArm !== child) {
            sq.unlinkArm = child;
            render();
            return false;
          }
          sq.unlinkArm = '';
          const res = await send(sq, { type: 'unlink', childId: child, parentId: l.parentId });
          if (sqOf() !== sq) return false;
          if (!res.ok) return fail(sq, res.code);
          applyState(sq, res);
          sq.view = 'home';
          setNote(sq, L('已解除关联。', 'Unlinked.'), 'ok');
          render();
          return true;
        }
        case 'seq-clear-all': {
          if (sq.armDelete !== '*') {
            sq.armDelete = '*';
            render();
            return false;
          }
          sq.armDelete = '';
          const res = await send(sq, { type: 'clear' });
          if (sqOf() !== sq) return false;
          if (!res.ok) return fail(sq, res.code);
          applyState(sq, res);
          setNote(sq, L('已清除本账号的续写记录。', 'Cleared.'), 'ok');
          render();
          return true;
        }
        default:
          return false;
      }
    }

    /** 输入只改内存状态，不整体重绘（避免打断输入）；按钮可用状态、【待查】提示与字数直接在 DOM 上更新 */
    function onInput(el, scope) {
      const field = el && el.dataset ? el.dataset.seqField : '';
      if (!field || !INPUT_FIELDS.has(field)) return false;
      const sq = sqOf();
      if (!sq) return true;
      if (field === 'materialPublic') {
        sq.materialPublic = !!el.checked;
        sq.materialPublicSet = true; // 作者自己点过：之后不再自动勾选或取消
      } else sq[field] = String(el.value == null ? '' : el.value);
      // 素材从空变为有内容时自动勾选「发给 AI 参考」，清空时取消
      if (field === 'material' && !sq.materialPublicSet) sq.materialPublic = Boolean(sq.material.trim());
      if (TOUCH_FIELDS.has(field)) sq.touched = true;
      if (field === 'parentTextInput') {
        const c = cp();
        if (c) c.source = sourceFor(sq);
      }
      syncDom(scope, sq);
      return true;
    }

    function syncDom(scope, sq) {
      if (!scope || typeof scope.querySelector !== 'function') return;
      const ws = GV().writeState(sq);
      const setDis = (act, on) => {
        const b = scope.querySelector(`[data-act="${act}"]`);
        if (b) b.disabled = !on;
      };
      if (sq.view === 'write') {
        setDis('seq-ai', ws.canAi);
        setDis('seq-fill', ws.canFill);
        setDis('seq-save', ws.canSave);
        setDis('seq-to-confirm', ws.canConfirm);
        const warn = scope.querySelector('[data-seq-warn]');
        if (warn) warn.hidden = !ws.pendingMark;
        const cnt = scope.querySelector('[data-seq-count]');
        if (cnt) cnt.textContent = String([...String(sq.text || '')].length);
        // 选方向后的整页重绘若被输入框焦点挡住（重绘在下一帧），这里补上选中态与提示
        const need = scope.querySelector('[data-seq-needvalue]');
        if (need) need.hidden = ws.hasValue;
        // 输入素材时自动勾选：重绘被焦点挡住时，补上勾选框与发送内容
        const pub = scope.querySelector('[data-seq-field="materialPublic"]');
        if (pub) pub.checked = Boolean(sq.materialPublic);
        const scopeEl = scope.querySelector('[data-seq-scope]');
        if (scopeEl) scopeEl.textContent = GV().scopeText(sq, lang());
        const chips = typeof scope.querySelectorAll === 'function' ? scope.querySelectorAll('[data-act="seq-value"]') : [];
        for (const b of chips) {
          const on = b.dataset.v === ws.value;
          b.classList.toggle('on', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        }
      }
    }

    /** 回车：选帖框与确认框分别触发「打开」「核对」 */
    function onKey(ev, scope) {
      const t = ev && ev.target;
      const field = t && t.dataset ? t.dataset.seqField : '';
      if (!field || ev.key !== 'Enter' || ev.isComposing) return false;
      const act = field === 'lookup' ? 'seq-lookup' : (field === 'confirmInput' ? 'seq-check' : '');
      if (!act) return false;
      if (typeof ev.preventDefault === 'function') ev.preventDefault();
      const btn = scope && scope.querySelector ? scope.querySelector(`[data-act="${act}"]`) : null;
      if (btn && !btn.disabled) btn.click();
      return true;
    }

    /** main.js 识别到账号切换：关掉别的账号的面板，迟到的回复因账号不符被丢弃 */
    function onHandle(newHandle) {
      const sq = sqOf();
      if (!sq || sq.handle === g().hk(newHandle)) return false;
      const c = cp();
      if (c) c.open = false;
      render();
      return true;
    }

    /** 另一个标签页写入后同步显示 */
    function onStorageChange(key, newValue) {
      const sq = sqOf();
      if (!sq || key !== g().storageKey(sq.handle)) return false;
      sq.state = g().normalizeState(newValue, sq.handle);
      render();
      return true;
    }

    /** 功能被关闭：关掉面板 */
    function onConfigChange() {
      if (enabled()) return false;
      const c = cp();
      if (!c) return false;
      c.open = false;
      render();
      return true;
    }

    return { open, openHome, onAction, onInput, onKey, onHandle, onStorageChange, onConfigChange, save, assist, fill, confirm, check };
  }

  /* ---------- 浏览器中的接线：host 由 main.js 提供，存储走后台 ---------- */

  let instance = null;

  function browserDeps() {
    const hasChrome = typeof chrome !== 'undefined' && chrome.runtime && chrome.storage && chrome.storage.local;
    return {
      enabled: () => !!(GV() && GV().enabled()),
      newId,
      now: () => Date.now(),
      sendOp: (handle, op) => {
        // 扩展重新加载后旧页面的 runtime 失效，sendMessage 会同步抛错
        try {
          if (!hasChrome || !chrome.runtime.id) return Promise.resolve({ ok: false, code: 'unavailable' });
          return Promise.resolve(chrome.runtime.sendMessage({ type: 'xcos:growth-op', handle, op })).catch(() => ({ ok: false, code: 'unavailable' }));
        } catch (e) {
          return Promise.resolve({ ok: false, code: 'unavailable' });
        }
      },
      loadState: async (handle) => {
        const key = G().storageKey(handle);
        if (!hasChrome || !key) return null;
        const r = await chrome.storage.local.get(key);
        return r ? r[key] : null;
      },
    };
  }

  function get() {
    if (instance) return instance;
    const host = root.XP && root.XP.sequelHost;
    if (!host || !G() || !GV()) return null;
    instance = createController(Object.assign({}, browserDeps(), host));
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local' || !changes) return;
        for (const k of Object.keys(changes)) {
          if (k.startsWith(G().KEY_PREFIX)) instance.onStorageChange(k, changes[k].newValue);
        }
      });
    }
    const sa = root.XP && root.XP.safety;
    if (sa && typeof sa.onChange === 'function') sa.onChange(() => instance.onConfigChange());
    return instance;
  }

  const api = { createController, get, newId };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { sequel: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
