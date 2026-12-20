'use strict';
/* X Creator OS · 账号包导出与导入（src/core/xcos-pack.js） */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ST = require('../src/core/strategy.js');
const CJ = require('../src/core/content-judge.js');
const DL = require('../src/core/decision-log.js');
const G = require('../src/core/growth.js');
const XS = require('../src/core/xcos-store.js');
const Safety = require('../src/core/safety.js');
const Pack = require('../src/core/xcos-pack.js');
const Bg = require('../src/background.js');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const clone = (v) => JSON.parse(JSON.stringify(v));

const NOW = Date.UTC(2026, 11, 19, 8, 0, 0);
const H = 3600000;
const RUNTIME = { id: 'ext-test' };
const OPTIONS_SENDER = { id: 'ext-test', url: 'chrome-extension://ext-test/src/options/options.html' };
const PAGE_SENDER = { id: 'ext-test', url: 'https://x.com/home' };

const STRATEGY = ST.strategyFromPreset('archasset', 'ArchAsset', NOW).value;

/* ---------- 真实形态的数据 ---------- */

function facts(id, extra) {
  return Object.assign({
    id,
    url: `https://x.com/author_x/status/${id}`,
    authorHandle: 'author_x',
    authorName: 'Author X',
    authorFollowers: 1200,
    text: `这套户型的得房率只有 72%，开发商却宣传成赠送面积。${id}`,
    lang: 'zh',
    createdAt: NOW - 2 * H,
    views: 1800,
    likes: 20,
    replies: 3,
    retweets: 2,
    bookmarks: 10,
    contentKind: 'post',
  }, extra || {});
}

function aiOutput() {
  const dims = {};
  for (const k of CJ.DIMENSION_KEYS) dims[k] = { score: 80, reason: `${k} 的理由` };
  return {
    topicCategory: '住宅产品', relevanceLevel: 'core', matchedTracks: ['住宅产品'], dimensionScores: dims,
    recommendedAction: 'REPLY', alternativeActions: ['QUOTE'], reasons: ['能提供得房率的专业计算'],
    originalAngles: [{ title: '得房率口径', infoGain: '拆解公摊与赠送面积的计价差异', format: 'reply' }],
    contentPotential: 'post', researchAuthor: false, researchAuthorReason: '', followUpTopic: null,
    evidence: ['72%'], missingInformation: [], risks: [], requiresFactCheck: false, confidence: 0.8, needsHumanJudgment: false,
  };
}

function evaluation(id, at) {
  const f = facts(id);
  const screen = CJ.localScreen(f, STRATEGY, { now: NOW });
  const v = CJ.validateAiOutput(aiOutput());
  assert.equal(v.ok, true);
  return CJ.finalizeEvaluation(v.value, { facts: f, strategy: STRATEGY, screen, now: at || NOW, model: 'test-model', handle: 'ArchAsset' });
}

/** 一个账号的本机数据：2 条评估、1 条选择、1 条反馈 */
function sampleData() {
  const data = DL.emptyData('ArchAsset');
  const e1 = evaluation('1870000000000000001');
  const e2 = evaluation('1870000000000000002', NOW + H);
  DL.putEvaluation(data, e1);
  DL.putEvaluation(data, e2);
  assert.equal(DL.addDecision(data, { kind: 'choice', tweetId: e1.tweetId, choice: 'REPLY', evaluation: e1 }, NOW + 2 * H).ok, true);
  assert.equal(DL.addDecision(data, { kind: 'feedback', tweetId: e2.tweetId, verdict: 'misjudged', tags: ['track_irrelevant'], note: '不是住宅', evaluation: e2 }, NOW + 3 * H).ok, true);
  return data;
}

function sid(ms) {
  return (BigInt(ms - 1288834974657) << BigInt(22)).toString();
}

function sampleGrowth() {
  const a = { id: sid(NOW), kind: 'post', createdAt: NOW, text: '原帖' };
  const b = { id: sid(NOW + 30 * H), kind: 'post', createdAt: NOW + 30 * H, text: '续篇' };
  let st = G.applyOp(null, { type: 'saveDraft', draft: { id: 'd1', parentId: a.id, value: 'case', text: '还没发的草稿' } }, { handle: 'archasset', posts: [a, b], now: NOW + 31 * H }).state;
  st = G.applyOp(st, { type: 'confirm', parentId: a.id, childId: b.id, changeNote: '补案例', draftId: 'd1' }, { handle: 'archasset', posts: [a, b], now: NOW + 32 * H }).state;
  return { a, b, state: st };
}

/** chrome.storage.local 替身 */
function fakeArea(initial) {
  const data = clone(initial || {});
  return {
    data,
    async get(keys) {
      if (keys === null || keys === undefined) return clone(data);
      const out = {};
      for (const k of [].concat(keys)) if (k in data) out[k] = clone(data[k]);
      return out;
    },
    async set(obj) { for (const k of Object.keys(obj)) data[k] = clone(obj[k]); },
    async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
  };
}

function bgOp(area, handle, op, sender) {
  return new Promise((resolve) => {
    Bg.handleRuntimeMessage({ type: 'xcos:growth-op', handle, op }, sender || OPTIONS_SENDER, resolve, { storageArea: area, runtime: RUNTIME, now: () => NOW + 100 * H });
  });
}

/** 与设置页 applyImport 相同的写入顺序（不经过界面） */
async function applyEntries(area, parsed, choose) {
  const store = XS.createStore(area);
  const results = [];
  for (const e of parsed.accounts) {
    const local = await store.loadStrategy(e.key);
    const rel = Pack.strategyRelation(local, e.strategy);
    const overwrite = choose ? choose(e, rel) : false;
    const out = { key: e.key, strategy: '', data: null, growth: null };
    if (e.strategy && (rel === 'none' || (rel === 'differs' && overwrite))) out.strategy = (await store.saveStrategy(e.strategy)).ok ? 'saved' : 'failed';
    if (e.data) {
      await store.updateData(e.display, (d) => {
        const m = Pack.mergeData(d, e.data, e.display);
        out.data = m.counts;
        return m.data;
      });
    }
    if (e.growth) out.growth = await bgOp(area, e.key, { type: 'merge', state: e.growth });
    results.push(out);
  }
  return results;
}

/* ---------- 导出 → 导入 ---------- */

test('账号包：一个文件带上战略（含内容评估设置）、评估、决策与续写；不含 AI 设置、Key 与登录信息', () => {
  const data = sampleData();
  const g = sampleGrowth();
  const pack = Pack.buildAccountPack({ handle: 'ArchAsset', strategy: STRATEGY, data, growth: g.state }, NOW);
  assert.equal(pack.format, Pack.ACCOUNT_FORMAT);
  assert.equal(pack.account, 'ArchAsset');
  assert.deepEqual(pack.strategy.evaluation, STRATEGY.evaluation, '内容评估设置在战略里');
  assert.equal(Object.keys(pack.data.evaluations).length, 2);
  assert.equal(pack.data.decisions.length, 2);
  assert.equal(Object.keys(pack.growth.links).length, 1);
  assert.equal(Object.keys(pack.growth.drafts).length, 0, '确认后草稿已收掉');
  const text = JSON.stringify(pack);
  assert.ok(!/aiKey|baseUrl|chatgpt|refresh_token|access_token/i.test(text), '没有应用级设置与凭证');
  assert.equal(Pack.fileName('ArchAsset', '20261219-0800'), 'xcos-account-ArchAsset-20261219-0800.json');
  assert.equal(Pack.fileName('../evil', 'x'), 'xcos-account-account-x.json');
});

test('往返：导出后导入，评估、决策、已处理标记与续写记录逐字相同', () => {
  const data = sampleData();
  const g = sampleGrowth();
  const pack = Pack.buildAccountPack({ handle: 'ArchAsset', strategy: STRATEGY, data, growth: g.state }, NOW);
  const parsed = Pack.parseImport(JSON.stringify(pack));
  assert.equal(parsed.ok, true, parsed.errors.join('；'));
  assert.equal(parsed.kind, 'account');
  assert.deepEqual(parsed.warnings.filter((w) => w.includes('跳过')), []);
  const e = parsed.accounts[0];
  assert.equal(e.key, 'archasset');
  assert.equal(e.display, 'ArchAsset');
  assert.deepEqual(e.data.evaluations, data.evaluations);
  assert.deepEqual(e.data.decisions, data.decisions);
  assert.deepEqual(e.data.handled, data.handled);
  assert.deepEqual(e.data.latestByTweet, data.latestByTweet);
  assert.deepEqual(e.growth.links, g.state.links);
  assert.equal(ST.fingerprint(e.strategy), ST.fingerprint(STRATEGY));
  assert.equal(e.strategy.id, STRATEGY.id);
  assert.equal(e.strategy.version, STRATEGY.version);
});

test('新电脑：导入到空的存储后与原来一致；再导入一次不新增任何记录', async () => {
  const data = sampleData();
  const g = sampleGrowth();
  const pack = Pack.buildAccountPack({ handle: 'ArchAsset', strategy: STRATEGY, data, growth: g.state }, NOW);
  const area = fakeArea({});
  const parsed = Pack.parseImport(JSON.stringify(pack));
  const [r1] = await applyEntries(area, parsed);
  assert.equal(r1.strategy, 'saved');
  assert.deepEqual(r1.data, { evaluations: 2, evaluationsUpdated: 0, decisions: 2, handled: 1 });
  assert.equal(r1.growth.ok, true);
  assert.deepEqual(r1.growth.counts, { links: 1, drafts: 0, conflicts: 0, skipped: 0 });
  const store = XS.createStore(area);
  const s = await store.loadStrategy('archasset');
  assert.equal(s.id, STRATEGY.id, '本机没有战略时保留原 id 与版本，评估缓存仍然匹配');
  assert.equal(s.version, STRATEGY.version);
  const stored = await store.loadData('archasset');
  assert.deepEqual(stored.evaluations, data.evaluations);
  assert.deepEqual(stored.decisions, data.decisions);
  assert.equal(stored.displayHandle, 'ArchAsset');
  assert.deepEqual(area.data['xcos:growth:archasset'].links, g.state.links);
  // 再导入同一个文件
  const before = clone(area.data);
  const [r2] = await applyEntries(area, Pack.parseImport(JSON.stringify(pack)));
  assert.equal(r2.strategy, '', '战略相同，不再写入');
  assert.deepEqual(r2.data, { evaluations: 0, evaluationsUpdated: 0, decisions: 0, handled: 0 });
  assert.equal(r2.growth.changed, false);
  assert.deepEqual(area.data['xcos:data:archasset'], before['xcos:data:archasset']);
  assert.deepEqual(area.data['xcos:growth:archasset'], before['xcos:growth:archasset']);
});

test('合并：本机原有的记录一条不删；决策按编号去重，评估保留较新的，已处理标记取较新的', () => {
  const local = sampleData();
  const localOnly = evaluation('1870000000000000009', NOW);
  DL.putEvaluation(local, localOnly);
  assert.equal(DL.addDecision(local, { kind: 'choice', tweetId: '1870000000000000009', choice: 'SKIP' }, NOW + 5 * H).ok, true);
  // 本机一条旧决策缺 createdAt：保留
  local.decisions.unshift({ id: 'dec_legacy_1', kind: 'choice', tweetId: '1', choice: 'SKIP' });
  const incoming = sampleData();
  const newer = Object.assign(clone(incoming.evaluations[Object.keys(incoming.evaluations)[0]]), { evaluatedAt: NOW + 10 * H, overallScore: 55 });
  incoming.evaluations[newer.cacheKey] = newer;
  const extra = evaluation('1870000000000000003', NOW + 4 * H);
  DL.putEvaluation(incoming, extra);
  assert.equal(DL.addDecision(incoming, { kind: 'choice', tweetId: extra.tweetId, choice: 'OBSERVE', evaluation: extra }, NOW + 6 * H).ok, true);
  incoming.handled['1870000000000000001'] = { choice: 'QUOTE', at: NOW + 20 * H };

  const clean = Pack.sanitizeData(clone(incoming), 'ArchAsset').data;
  const m = Pack.mergeData(clone(local), clean, 'ArchAsset');
  assert.deepEqual(m.counts, { evaluations: 1, evaluationsUpdated: 1, decisions: 3, handled: 2 });
  assert.ok(m.data.evaluations[localOnly.cacheKey], '本机独有的评估还在');
  assert.equal(m.data.evaluations[newer.cacheKey].overallScore, 55, '同一键保留较新的');
  assert.ok(m.data.decisions.some((d) => d.id === 'dec_legacy_1'), '缺字段的旧决策也保留');
  for (const d of local.decisions) assert.ok(m.data.decisions.some((x) => x.id === d.id));
  assert.equal(new Set(m.data.decisions.map((d) => d.id)).size, m.data.decisions.length, '没有重复');
  assert.equal(m.data.handled['1870000000000000001'].choice, 'QUOTE');
  assert.equal(m.data.handled['1870000000000000009'].choice, 'SKIP');
  assert.equal(m.data.latestByTweet['1870000000000000003'], extra.cacheKey);
  // 本机有更新的评估时，导入的旧评估不覆盖
  const back = Pack.mergeData(clone(m.data), Pack.sanitizeData(clone(local), 'ArchAsset').data, 'ArchAsset');
  assert.equal(back.data.evaluations[newer.cacheKey].overallScore, 55);
  assert.equal(back.counts.evaluationsUpdated, 0);
});

/* ---------- 不可信文件 ---------- */

test('评估记录校验：别的账号、错误的版本、越界分数、未知枚举、缺理由整条丢弃；链接只认 x.com', () => {
  const ok = evaluation('1870000000000000001');
  assert.deepEqual(Pack.sanitizeEvaluation(clone(ok), 'archasset'), ok, '合法记录前后相同');
  const bad = (patch) => Pack.sanitizeEvaluation(Object.assign(clone(ok), patch), 'archasset');
  assert.equal(Pack.sanitizeEvaluation(clone(ok), 'asimo'), null, '缓存键属于另一个账号');
  assert.equal(bad({ schemaVersion: 'xcos.eval.v0' }), null);
  assert.equal(bad({ overallScore: 101 }), null);
  assert.equal(bad({ overallScore: '80' }), null);
  assert.equal(bad({ tier: 'legendary' }), null);
  assert.equal(bad({ recommendedAction: 'AUTO_POST' }), null);
  assert.equal(bad({ reasons: [] }), null);
  assert.equal(bad({ tweetId: '../x' }), null);
  assert.equal(bad({ evaluatedAt: 'yesterday' }), null);
  assert.equal(bad({ dimensionScores: { relevance: { score: 80, reason: 'x', weight: 30 } } }), null);
  assert.equal(bad({ tweetUrl: 'javascript:alert(1)' }).tweetUrl, '');
  assert.equal(bad({ tweetUrl: 'https://x.com.evil.example/a' }).tweetUrl, '');
  assert.equal(bad({ tweetUrl: 'http://x.com/a/status/1' }).tweetUrl, '');
  assert.equal(bad({ tweetUrl: 'https://twitter.com/a/status/1' }).tweetUrl, 'https://twitter.com/a/status/1');
  assert.equal(bad({ authorHandle: '<img>' }).authorHandle, '');
  const extra = bad({ injected: 'x', __proto__: { polluted: true }, reasons: ['理'.repeat(1000)] });
  assert.equal(extra.injected, undefined, '未知字段不保留');
  assert.equal(extra.reasons[0].length, 300, '超长文字截断');
  assert.equal({}.polluted, undefined);
});

test('决策记录校验：编号、类型、选择与反馈枚举；未知标签丢弃；恶意链接清空', () => {
  const data = sampleData();
  const [choice, feedback] = data.decisions;
  assert.deepEqual(Pack.sanitizeDecision(clone(choice)), choice);
  assert.deepEqual(Pack.sanitizeDecision(clone(feedback)), feedback);
  const bad = (d, patch) => Pack.sanitizeDecision(Object.assign(clone(d), patch));
  assert.equal(bad(choice, { id: 'x' }), null);
  assert.equal(bad(choice, { kind: 'auto' }), null);
  assert.equal(bad(choice, { choice: 'LIKE_ALL' }), null);
  assert.equal(bad(feedback, { verdict: 'maybe' }), null);
  assert.equal(bad(choice, { createdAt: null }), null);
  assert.deepEqual(bad(feedback, { tags: ['track_irrelevant', 'evil', 'track_irrelevant'] }).tags, ['track_irrelevant']);
  assert.equal(bad(choice, { tweetUrl: 'javascript:alert(1)' }).tweetUrl, '');
  assert.equal(bad(choice, { linkedPostUrl: 'data:text/html,<script>' }).linkedPostUrl, null);
  assert.equal(bad(choice, { note: 5 }).note, '');
});

test('文件中的坏记录跳过并提示条数；__proto__ 之类的键不进数据', () => {
  const data = sampleData();
  const raw = JSON.parse(JSON.stringify(Pack.buildAccountPack({ handle: 'ArchAsset', strategy: STRATEGY, data }, NOW)));
  raw.data.decisions.push({ id: 'dec_x_1', kind: 'choice', tweetId: '1', choice: 'NOPE', createdAt: NOW });
  raw.data.decisions.push(clone(raw.data.decisions[0]));
  raw.data.evaluations.bogus = { schemaVersion: 'x' };
  const text = JSON.stringify(raw).replace('"handled":{', '"handled":{"__proto__":{"choice":"REPLY","at":1},');
  const parsed = Pack.parseImport(text);
  assert.equal(parsed.ok, true);
  const e = parsed.accounts[0];
  assert.equal(e.data.decisions.length, 2);
  assert.equal(Object.keys(e.data.evaluations).length, 2);
  assert.equal(Object.prototype.hasOwnProperty.call(e.data.handled, '__proto__'), false);
  assert.ok(parsed.warnings.some((w) => /跳过了格式不对或重复的记录（评估 1 条、决策 2 条、已处理标记 1 条）/.test(w)), parsed.warnings.join('\n'));
});

test('账号包里的战略属于另一个账号时不导入；账号名无效、不是 JSON、无法识别的文件都拒绝', () => {
  const data = sampleData();
  const other = ST.copyStrategy(STRATEGY, 'asimogo', NOW).value;
  const pack = Pack.buildAccountPack({ handle: 'ArchAsset', strategy: other, data }, NOW);
  pack.account = 'ArchAsset';
  const parsed = Pack.parseImport(JSON.stringify(pack));
  assert.equal(parsed.accounts[0].strategy, null);
  assert.ok(parsed.errors.some((e) => e.includes('属于 @asimogo')));
  assert.equal(parsed.accounts[0].data.decisions.length, 2, '记录照常');
  assert.equal(Pack.parseImport('not json').ok, false);
  assert.equal(Pack.parseImport(JSON.stringify({ format: Pack.ACCOUNT_FORMAT, account: '../acct' })).ok, false);
  const unknownMsg = '无法识别的文件：请选择账号包、备份或战略导出文件';
  for (const junk of [{ hello: 1 }, [], { format: 'xcos.account.v9', account: 'ArchAsset' }, 'null', 42]) {
    const res = Pack.parseImport(typeof junk === 'string' ? junk : JSON.stringify(junk));
    assert.equal(res.ok, false, JSON.stringify(junk));
    assert.deepEqual(res.errors, [unknownMsg], `${JSON.stringify(junk)} 应提示无法识别，而不是战略字段错误`);
  }
  // 看起来像战略的文件仍交给战略校验，给出具体错误
  const badStrategy = Pack.parseImport(JSON.stringify({ accountHandle: 'bad handle' }));
  assert.equal(badStrategy.ok, false);
  assert.ok(badStrategy.errors.some((e) => e.includes('X Handle 无效')));
});

/* ---------- 其他格式 ---------- */

test('全量备份：所有账号一起导入，无效账号名跳过；带应用设置', () => {
  const asimo = ST.copyStrategy(STRATEGY, 'asimogo', NOW).value;
  const backup = {
    format: XS.BACKUP_FORMAT,
    exportedAt: new Date(NOW).toISOString(),
    config: Safety.normalizeConfig({ ai: { enabled: true, baseUrl: 'https://api.openai.com/v1', model: 'gpt-x' } }),
    strategies: [STRATEGY, asimo],
    data: { archasset: sampleData(), 'bad-key!': sampleData() },
    growth: { archasset: sampleGrowth().state },
  };
  const parsed = Pack.parseImport(JSON.stringify(backup));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.kind, 'backup');
  assert.deepEqual(parsed.accounts.map((a) => a.key), ['archasset', 'asimogo']);
  assert.ok(parsed.errors.some((e) => e.includes('bad-key!')));
  assert.equal(parsed.accounts[1].data, null);
  assert.equal(parsed.accounts[1].strategy.accountHandle, 'asimogo');
  assert.ok(parsed.config);
});

test('旧版决策记录导出（评估是数组）与战略导出文件也能导入', () => {
  const data = sampleData();
  const legacy = JSON.parse(JSON.stringify(DL.exportData(data, STRATEGY, NOW)));
  const p1 = Pack.parseImport(JSON.stringify(legacy));
  assert.equal(p1.kind, 'data');
  assert.deepEqual(p1.accounts[0].data.evaluations, data.evaluations);
  assert.deepEqual(p1.accounts[0].data.decisions, data.decisions);
  const p2 = Pack.parseImport(ST.exportStrategies([STRATEGY]));
  assert.equal(p2.kind, 'strategy');
  assert.equal(p2.accounts[0].strategy.accountHandle, 'ArchAsset');
  assert.equal(p2.accounts[0].data, null);
});

test('战略：本机没有时导入；内容相同时跳过；不同时默认保留本机，选择覆盖才写入（版本号递增）', async () => {
  const area = fakeArea({});
  const store = XS.createStore(area);
  const changed = Object.assign(clone(STRATEGY), { goalNote: '换个目标' });
  const parsedSame = Pack.parseImport(JSON.stringify(Pack.buildAccountPack({ handle: 'ArchAsset', strategy: STRATEGY }, NOW)));
  await applyEntries(area, parsedSame);
  assert.equal((await store.loadStrategy('archasset')).version, STRATEGY.version);
  assert.equal(Pack.strategyRelation(await store.loadStrategy('archasset'), parsedSame.accounts[0].strategy), 'same');
  const parsedDiff = Pack.parseImport(JSON.stringify(Pack.buildAccountPack({ handle: 'ArchAsset', strategy: changed }, NOW)));
  assert.equal(Pack.strategyRelation(await store.loadStrategy('archasset'), parsedDiff.accounts[0].strategy), 'differs');
  const [keep] = await applyEntries(area, parsedDiff);
  assert.equal(keep.strategy, '');
  assert.equal((await store.loadStrategy('archasset')).goalNote, STRATEGY.goalNote);
  const [over] = await applyEntries(area, parsedDiff, () => true);
  assert.equal(over.strategy, 'saved');
  const now = await store.loadStrategy('archasset');
  assert.equal(now.goalNote, '换个目标');
  assert.equal(now.version, STRATEGY.version + 1);
  assert.equal(now.id, STRATEGY.id);
});

/* ---------- 续写记录 ---------- */

test('续写记录合并：与本机冲突时保留本机（不改绑），会成环的跳过，本机没有的草稿加入', () => {
  const g = sampleGrowth();
  const c = { id: sid(NOW + 60 * H), kind: 'post', createdAt: NOW + 60 * H };
  const d = sid(NOW + 90 * H);
  const local = G.applyOp(g.state, { type: 'saveDraft', draft: { id: 'dloc', parentId: g.a.id, value: 'qa', text: '本机草稿' } }, { handle: 'archasset', posts: [g.a, g.b, c], now: NOW + 61 * H }).state;
  const incoming = {
    links: {
      [g.b.id]: { parentId: d, childId: g.b.id, confirmedAt: NOW, changeNote: '' }, // 与本机冲突
      [g.a.id]: { parentId: g.b.id, childId: g.a.id, confirmedAt: NOW + 1, changeNote: '' }, // 会成环
      [c.id]: { parentId: g.b.id, childId: c.id, confirmedAt: NOW + 2, changeNote: '续 2' },
    },
    drafts: {
      dloc: { id: 'dloc', parentId: g.a.id, value: 'case', text: '文件里的同编号草稿' },
      dnew: { id: 'dnew', parentId: g.a.id, value: 'fix', text: '文件里的新草稿' },
    },
  };
  const m = G.mergeState(local, incoming, 'archasset');
  assert.deepEqual(m.counts, { links: 1, drafts: 1, conflicts: 1, skipped: 1 });
  assert.equal(m.state.links[g.b.id].parentId, g.a.id, '本机关联不改绑');
  assert.equal(m.state.links[c.id].parentId, g.b.id);
  assert.equal(m.state.drafts.dloc.text, '本机草稿');
  assert.equal(m.state.drafts.dnew.text, '文件里的新草稿');
});

test('后台：导入只接受扩展设置页；功能关闭时仍可导入；页面上的其他写入照样被拒', async () => {
  const g = sampleGrowth();
  const area = fakeArea({ 'xcos:config': Safety.normalizeConfig({ growth: { enabled: false } }) });
  const fromPage = await bgOp(area, 'archasset', { type: 'merge', state: g.state }, PAGE_SENDER);
  assert.equal(fromPage.code, 'untrusted_sender');
  assert.equal(area.data['xcos:growth:archasset'], undefined);
  const ok = await bgOp(area, 'archasset', { type: 'merge', state: g.state });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.counts, { links: 1, drafts: 0, conflicts: 0, skipped: 0 });
  const save = await bgOp(area, 'archasset', { type: 'saveDraft', draft: { id: 'd9', parentId: g.a.id, value: 'case' } }, PAGE_SENDER);
  assert.equal(save.code, 'disabled');
  const bad = await bgOp(area, 'archasset', { type: 'merge', state: 'x' });
  assert.equal(bad.code, 'bad_op');
});

/* ---------- 应用级设置 ---------- */

test('恢复应用设置：列出变化与会被打开的高风险功能；「记住登录」不随备份恢复', () => {
  const current = Safety.normalizeConfig({ ai: { enabled: false, chatgptRemember: false } });
  const incoming = Safety.normalizeConfig({
    enabled: true,
    safety: { autoPublishClick: true },
    ai: { enabled: true, mode: 'api', baseUrl: 'https://api.example.com/v1', model: 'm-1', chatgptRemember: true, dailyBudget: 50 },
    growth: { enabled: false },
  });
  const plan = Pack.configPlan(current, incoming);
  assert.equal(plan.next.ai.chatgptRemember, false);
  assert.equal(plan.next.ai.baseUrl, 'https://api.example.com/v1');
  const autoPublish = Safety.SAFETY_FEATURES.find((f) => f.key === 'autoPublishClick').zh;
  assert.deepEqual(plan.turnsOn, [autoPublish]);
  assert.ok(plan.changes.some((c) => c.includes('api.example.com') && c.includes('m-1') && c.includes('50')));
  assert.ok(plan.changes.some((c) => c.startsWith('续写与回看：开 → 关')));
  assert.deepEqual(Pack.configPlan(current, current).changes, []);
});

/* ---------- 接线 ---------- */

test('接线：设置页加载顺序、按钮与写入入口；check 脚本', () => {
  const html = read('src', 'options', 'options.html');
  const idx = (f) => html.indexOf(f);
  assert.ok(idx('../core/xcos-store.js') < idx('../core/growth.js') && idx('../core/growth.js') < idx('../core/xcos-pack.js') && idx('../core/xcos-pack.js') < idx('options.js'));
  const js = read('src', 'options', 'options.js');
  assert.match(js, /text: '导出账号包'/);
  assert.equal((js.match(/text: '导出账号包'/g) || []).length, 2, '账号战略与决策记录各一处');
  assert.match(js, /text: '导入（账号包 \/ 备份 \/ 战略）', onclick: startImport/);
  assert.match(js, /text: '从备份或账号包导入', onclick: startImport/);
  const privacy = js.slice(js.indexOf('function renderPrivacy'), js.indexOf('/* ---------- 决策记录 ---------- */'));
  assert.match(privacy, /return \[\s*messagesBlock\(\),/, '在「数据与隐私」导入时，结果与提示显示在本页');
  assert.match(js, /所有账号共用这一套 AI 设置/);
  assert.ok(!/importFromFile/.test(js), '旧的战略导入入口已并入');
  // 选文件后只解析与预览；写入只在 applyImport
  const start = js.slice(js.indexOf('async function startImport'), js.indexOf('const hasData'));
  assert.ok(!/saveStrategy|updateData|growth-op|Safety\.save/.test(start));
  assert.match(js, /type: 'merge', state: e\.growth/);
  assert.match(read('package.json'), /node --check src\/core\/xcos-pack\.js/);
});
