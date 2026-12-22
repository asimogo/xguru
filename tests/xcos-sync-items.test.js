'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const I = require('../src/core/xcos-sync-items.js');
const S = require('../src/core/store.js');
const UP = require('../src/core/xcos-upstream.js');

const D1 = Date.parse('2026-12-20T08:00:00Z');
const D2 = Date.parse('2026-12-21T08:00:00Z');
const evaluation = (k, tweetId, at) => ({ cacheKey: k, tweetId, evaluatedAt: at, overallScore: 70 });
const decision = (id, at) => ({ id, kind: 'choice', tweetId: '1', choice: 'QUOTE', createdAt: at });

function sample() {
  const acct = Object.assign(S.emptyAccount('ArchAsset'), {
    displayName: '建筑资产',
    userId: '42',
    daily: { '2026-12-20': { imp: 10 }, '2026-12-21': { imp: 20 } },
    posts: [{ id: '9', text: '新', createdAt: D2, seenAt: D2 }, { id: '8', text: '旧', createdAt: D1, seenAt: D2 }],
    postSnaps: { '2026-12-19': { tz: 'UTC', open: {}, last: {} }, '2026-12-20': { tz: 'UTC', open: { 8: 1 }, last: { 8: 2 } }, '2026-12-21': { tz: 'UTC', open: { 9: 0 }, last: { 9: 5 } } },
    followers: 1200,
    syncTemplates: { ok: { url: 'u', headers: { authorization: I.PUBLIC_BEARER } }, mine: { url: 'u', headers: { Authorization: 'Bearer my-own-session' } } },
    topFormula: { a: { bullets: ['短'], updatedAt: D1 } },
  });
  acct.updated.overview = D2;
  acct.benchmarks.list = [
    { handle: 'Naval', name: 'Naval', avatar: '', userId: '1', track: 'custom', followers: 5, addedAt: D2, updatedAt: D2, lastUsedAsVoiceAt: D2, voiceUses: 7, styleCard: { text: '短句', updatedAt: D2, sampleCount: 9 }, posts: [{ id: 'p' }], maxViews7d: 3, lastError: null },
    { handle: 'sama', name: 'Sam', avatar: '', userId: '2', track: 'ai', followers: 6, addedAt: D1, updatedAt: D1, lastUsedAsVoiceAt: 0, styleCard: null, posts: [], maxViews7d: 0, lastError: null },
  ];
  acct.benchmarks.dismissed = ['nope'];
  acct.replyGuard.blacklist = [{ handle: 'spam1', name: 's', reason: 'bot', addedAt: D1 }];
  acct.replyGuard.repliedIds = ['11', '12'];
  acct.copilot.adopted = [{ at: D1, snippet: '一段', voiceHandle: 'Naval' }];
  return {
    settings: Object.assign({}, S.DEFAULT_SETTINGS, { copilotPersona: '不说教', timezone: 'Asia/Shanghai', aiProvider: 'openai-compatible', aiBaseUrl: 'https://api.example.com/v1', aiModel: 'm', proEmail: 'x', tab: 'reply' }),
    'xcos:config': { schemaVersion: 1, enabled: true, safety: { autoRadarSync: true, proCloud: false }, ai: { enabled: true, baseUrl: 'https://api.example.com/v1', model: 'big' }, growth: { enabled: true } },
    'xcos:onboardDismissed': true,
    'acct:archasset': acct,
    'xcos:strategy:archasset': { accountHandle: 'ArchAsset', version: 3 },
    'xcos:data:archasset': {
      schemaVersion: 1, handle: 'archasset', displayHandle: 'ArchAsset',
      evaluations: { k1: evaluation('k1', '1', D1), k2: evaluation('k2', '1', D2) },
      latestByTweet: { 1: 'k2' },
      decisions: [decision('dec_a', D1), decision('dec_b', D2)],
      handled: { 1: { choice: 'QUOTE', at: D2 } },
    },
    'xcos:growth:archasset': { v: 1, handle: 'archasset', links: { 9: { parentId: '8', childId: '9', confirmedAt: D2 } }, drafts: { gd_1: { id: 'gd_1', parentId: '8', text: '续', updatedAt: D2 } }, updatedAt: D2 },
    'xcos:draft:archasset:abc123xyz': { v: 1, drafts: [{ text: '草稿' }], savedAt: D2 },
    'xcos:aiKey': 'sk-secret-1',
    xguruAiKey: 'sk-secret-2',
    'xcos:chatgptSaved': { refresh: 'rt-secret-3' },
    xguruProToken: 'xgp_secret-4',
    lastHandle: 'ArchAsset',
  };
}
const patchOf = (items) => new Map(Object.entries(items));

test('同步：每个存储键都归过类；新增的键要在 EXCLUDED 里写明原因或加进同步', () => {
  const root = path.join(__dirname, '..', 'src');
  const text = ['core', 'content', 'options', '.'].flatMap((d) => fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(root, d, f), 'utf8'))).join('\n');
  // 名字后面不带其他字符的是存储键；「xcos:ai-chat」这类是消息名，另有连字符
  const keys = new Set([...text.matchAll(/'(xcos:[A-Za-z]+:?)'/g)].map((m) => m[1]));
  const messages = ['xcos:sync'];
  assert.ok(keys.has('xcos:strategy:') && keys.has('xcos:config'));
  for (const k of keys) assert.ok(I.isSynced(k) || I.EXCLUDED[k] || messages.includes(k), `没有归类：${k}`);
  for (const k of ['settings', 'acct:me', 'xguruAiKey']) assert.ok(I.isSynced(k), k);
  for (const k of ['lastHandle', 'xguruProToken', 'debugLogs']) assert.ok(I.EXCLUDED[k] && !I.isSynced(k), k);
});

test('同步：账号数据与面板设置的每个字段都归过类', () => {
  const known = new Set([].concat(...Object.values(I.ACCT_GROUPS), Object.values(I.ACCT_SINGLE), I.ACCT_PARTIAL, Object.keys(I.ACCT_SKIPPED)));
  for (const f of Object.keys(S.emptyAccount('x'))) assert.ok(known.has(f), `acct 字段没有归类：${f}`);
  for (const f of Object.keys(S.DEFAULT_SETTINGS)) assert.ok(UP.SETTINGS[f] || UP.EXCLUDED[f], `设置没有归类：${f}`);
  for (const f of I.AI_SETTINGS) assert.ok(UP.EXCLUDED[f]);
});

test('同步：拆开再合到一台新电脑上，内容不变', () => {
  const all = sample();
  const items = I.split(all);
  const { set, remove } = I.join({}, patchOf(items));
  assert.deepEqual(remove, []);
  assert.deepEqual(I.split(set), items);
  const a = set['acct:archasset'];
  assert.deepEqual(a.benchmarks.list.map((e) => e.handle), ['Naval', 'sama']);
  assert.deepEqual([a.benchmarks.list[0].styleCard.text, a.benchmarks.list[0].voiceUses, a.benchmarks.list[0].posts], ['短句', 7, []]);
  assert.deepEqual(a.posts, all['acct:archasset'].posts);
  // 新电脑上的账号数据要字段齐全，上游读取时不补默认值
  for (const f of Object.keys(S.emptyAccount('x'))) assert.ok(f in a, f);
  const d = set['xcos:data:archasset'];
  assert.deepEqual(d.decisions.map((x) => x.id), ['dec_a', 'dec_b']);
  assert.deepEqual(d.latestByTweet, { 1: 'k2' });
  assert.equal(set.settings.copilotPersona, '不说教');
  assert.equal(set.settings.tab, undefined);
  assert.ok(Object.keys(items).every((k) => I.kindOf(k) && I.storageKeyOf(k)));
});

test('同步：Key、登录信息与带登录凭证的模板不在里面；打开 Key 同步后只多出两个 Key', () => {
  const all = sample();
  const text = JSON.stringify(I.split(all));
  for (const s of ['sk-secret', 'rt-secret', 'xgp_secret', 'my-own-session', 'proEmail']) assert.ok(!text.includes(s), s);
  const plus = I.split(all, { keys: true });
  assert.deepEqual(Object.keys(plus).filter((k) => !(k in I.split(all))).sort(), ['key/ai', 'key/xguru', 'opt/keys']);
  for (const k of ['key/ai', 'key/xguru', 'cfg/ai', 'set/ai', 'cfg/enabled', 'cfg/safety/xGrok']) assert.equal(I.kindOf(k), 'sealed', k);
});

test('同步：写回一项时，同一个键里的其他内容不动', () => {
  const all = sample();
  const { set } = I.join(all, patchOf({
    'set/lang': 'en',
    'acct/archasset/voice/naval': { handle: 'Naval', name: 'Naval R', track: 'ai', addedAt: D2, styleCard: { text: '新卡', updatedAt: D2 + 1 } },
    'acct/archasset/voice/newone': { handle: 'NewOne', name: 'N', addedAt: D1 + 5 },
    'data/archasset/dec/2026-12-20': { dec_a: decision('dec_a', D1), dec_c: decision('dec_c', D1 + 9) },
  }));
  assert.deepEqual([set.settings.lang, set.settings.copilotPersona, set.settings.tab], ['en', '不说教', 'reply']);
  const list = set['acct:archasset'].benchmarks.list;
  assert.deepEqual(list.map((e) => e.handle), ['Naval', 'NewOne', 'sama']);
  assert.deepEqual([list[0].posts, list[0].voiceUses, list[0].track, list[0].styleCard.text], [[{ id: 'p' }], 7, 'ai', '新卡']);
  assert.deepEqual(set['xcos:data:archasset'].decisions.map((d) => d.id), ['dec_a', 'dec_c', 'dec_b']);
  assert.deepEqual(Object.keys(set).sort(), ['acct:archasset', 'settings', 'xcos:data:archasset']);
  assert.deepEqual(all, sample());
});

test('同步：头像只认 X 的图片域名；云端写了别的地址时不采用，本机原来的保留', () => {
  const good = 'https://pbs.twimg.com/profile_images/1/a.jpg';
  const bad = 'https://evil.example/a.png';
  const acct = { ...S.emptyAccount('me'), avatar: good };
  acct.benchmarks.list = [{ handle: 'star', name: 'Star', avatar: good, track: 'ai', addedAt: 1 }];
  const items = I.split({ 'acct:me': acct });
  assert.equal(items['acct/me/base'].avatar, good);
  assert.equal(items['acct/me/voice/star'].avatar, good);

  const { set } = I.join({ 'acct:me': acct }, new Map([
    ['acct/me/base', { ...items['acct/me/base'], displayName: '新名字', avatar: bad }],
    ['acct/me/voice/star', { ...items['acct/me/voice/star'], name: '新名字', avatar: bad }],
    ['acct/me/voice/other', { handle: 'other', name: 'Other', avatar: bad, addedAt: 2 }],
  ]));
  assert.equal(set['acct:me'].displayName, '新名字');
  assert.equal(set['acct:me'].avatar, good);
  assert.deepEqual(set['acct:me'].benchmarks.list.map((e) => [e.handle, e.name, e.avatar]), [['other', 'Other', ''], ['star', '新名字', good]]);

  // 本机自己有别处的头像（如 X 的默认头像）：照常显示，只是不带出去，也不会因此反复同步
  const local = { ...S.emptyAccount('me'), avatar: 'https://abs.twimg.com/default.png' };
  const sent = I.split({ 'acct:me': local })['acct/me/base'];
  assert.equal(sent.avatar, undefined);
  assert.equal(I.join({ 'acct:me': local }, new Map([['acct/me/base', sent]])).set['acct:me'].avatar, local.avatar);
});

test('同步：删除一项与清空整个账号', () => {
  const all = sample();
  const one = I.join(all, new Map([['acct/archasset/voice/sama', undefined], ['acct/archasset/blacklist', undefined], ['draft/archasset/abc123xyz', undefined], ['growth/archasset/draft/gd_1', undefined]]));
  assert.deepEqual(one.set['acct:archasset'].benchmarks.list.map((e) => e.handle), ['Naval']);
  assert.deepEqual(one.set['acct:archasset'].replyGuard.blacklist, []);
  assert.deepEqual(one.remove, ['xcos:draft:archasset:abc123xyz']);
  assert.deepEqual(Object.keys(one.set['xcos:growth:archasset'].links), ['9']);
  const wipe = I.join(all, new Map(Object.keys(I.split(all)).map((k) => [k, undefined])));
  assert.deepEqual(wipe.remove.sort(), ['acct:archasset', 'xcos:config', 'xcos:data:archasset', 'xcos:draft:archasset:abc123xyz', 'xcos:growth:archasset', 'xcos:onboardDismissed', 'xcos:strategy:archasset'].sort());
  // 不同步的界面状态还在，这个键不能整个删掉
  assert.equal(wipe.set.settings.tab, 'reply');
  assert.equal(wipe.set.settings.copilotPersona, undefined);
  // 只在本机有的分身还没来得及送出：账号不能跟着删掉
  const keep = I.join(all, new Map([['acct/archasset/base', undefined]]));
  assert.equal(keep.set['acct:archasset'].handle, 'ArchAsset');
  // 本机没有的东西被要求删除：什么也不做
  assert.deepEqual(I.join({}, new Map([['acct/x/daily', undefined], ['set/lang', undefined]])), { set: {}, remove: [] });
});

test('同步：两边都改过时，记录取合集，分身保留较新的风格卡，其余以后改的为准', () => {
  assert.equal(I.merge('set/lang', 'zh', 'en', true), 'zh');
  assert.equal(I.merge('set/lang', 'zh', 'en', false), 'en');
  assert.deepEqual(I.merge('data/me/dec/2026-12-20', { a: 1, b: 1 }, { b: 2, c: 2 }, true), { b: 1, c: 2, a: 1 });
  const card = { text: '卡', updatedAt: 5 };
  assert.deepEqual(I.merge('acct/me/voice/x', { track: 'ai', styleCard: null }, { track: 'custom', styleCard: card }, true), { track: 'ai', styleCard: card });
  assert.deepEqual(I.merge('acct/me/voiceuse', { x: { voiceUses: 3 }, y: { voiceUses: 1 } }, { x: { voiceUses: 9, lastUsedAsVoiceAt: 4 } }, true), { x: { voiceUses: 9, lastUsedAsVoiceAt: 4 }, y: { voiceUses: 1, lastUsedAsVoiceAt: 0 } });
  const posts = I.merge('acct/me/posts', [{ id: '1', createdAt: 1, seenAt: 9, imp: 90 }], [{ id: '1', createdAt: 1, seenAt: 5, imp: 50 }, { id: '2', createdAt: 2, seenAt: 5 }], false);
  assert.deepEqual(posts.map((p) => [p.id, p.imp]), [['2', undefined], ['1', 90]]);
  assert.deepEqual(I.merge('acct/me/blacklist', [{ handle: 'A', addedAt: 1 }], [{ handle: 'b', addedAt: 2 }, { handle: 'a', addedAt: 0 }], true).map((x) => x.handle), ['b', 'A']);
  assert.deepEqual(I.merge('acct/me/replied', { repliedIds: ['1'], skippedIds: [] }, { repliedIds: ['2', '1'], skippedIds: ['3'] }, true), { repliedIds: ['2', '1'], skippedIds: ['3'] });
});

test('同步：打开 X 页面自动产生的空账号与默认设置，不算用户自己的数据', () => {
  assert.equal(I.hasOwnData({}), false);
  assert.equal(I.hasOwnData({ settings: Object.assign({}, S.DEFAULT_SETTINGS), 'acct:me': S.emptyAccount('me'), lastHandle: 'me', 'xcos:onboardDismissed': true }), false);
  const all = sample();
  for (const k of ['settings', 'xcos:config', 'acct:archasset', 'xcos:strategy:archasset', 'xcos:draft:archasset:abc123xyz']) assert.equal(I.hasOwnData({ [k]: all[k] }), true, k);
});

test('同步：指纹与键的顺序无关，内容变了就变；每一项都有看得懂的名称', () => {
  assert.equal(I.hashOf({ a: 1, b: [1, { c: 2, d: 3 }] }), I.hashOf({ b: [1, { d: 3, c: 2 }], a: 1 }));
  assert.equal(I.hashOf({ a: 1, x: undefined }), I.hashOf({ a: 1 }));
  assert.notEqual(I.hashOf({ a: 1 }), I.hashOf({ a: '1' }));
  assert.notEqual(I.hashOf([1, 2]), I.hashOf([2, 1]));
  for (const k of Object.keys(I.split(sample(), { keys: true }))) assert.match(I.labelOf(k), /[一-龥]|API/, k);
  assert.equal(I.labelOf('acct/me/voice/naval'), '@me 的分身 @naval');
  assert.equal(I.kindOf('future/thing'), '');
});
