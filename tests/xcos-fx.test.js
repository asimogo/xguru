'use strict';
/* X Creator OS · 选题工作台：FxTwitter 公开资料适配器与出站边界（docs/ARCHITECTURE.md §7.25）。全部用替身 fetch，不访问网络。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FX = require('../src/core/xcos-fx.js');
const Bg = require('../src/background.js');
const Safety = require('../src/core/safety.js');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const NOW = Date.UTC(2026, 11, 24, 4);
const ME = 'my_account';
const ALT = 'my_alt';
const OWN_ID = '900000000000000001';
const OWN_POST = '1868000000000000009';
const RUNTIME = { id: 'ext-test' };
const SENDER = { id: 'ext-test', url: 'https://x.com/home' };

const author = (name, id) => ({ id: id || '55', screen_name: name, name: `${name} 的名字` });
const status = (id, name, text, x) => Object.assign({ type: 'status', provider: 'twitter', id, url: `https://x.com/${name}/status/${id}`, text, author: author(name), created_at: 'Thu Dec 24 01:00:00 +0000 2026', created_timestamp: Date.UTC(2026, 11, 24, 1) / 1000, likes: 10, reposts: 2, quotes: 1, replies: 4, views: 900, bookmarks: 7 }, x || {});
const reply = (id, name, text, to, x) => status(id, name, text, Object.assign({ replying_to: { screen_name: to.name, status: to.id } }, x || {}));

const jsonRes = (body, o) => {
  const c = o || {};
  return { status: c.status || 200, url: c.url || '', redirected: !!c.redirected, type: c.type || 'cors', headers: { get: (k) => (c.headers || {})[k.toLowerCase()] || (k.toLowerCase() === 'content-type' ? c.contentType || 'application/json' : null) }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
};

/** 可控的时钟、定时器与网络 */
function rig(respond) {
  const calls = [];
  const timers = [];
  let t = NOW;
  const client = FX.createClient({
    now: () => t,
    setTimer: (fn, ms) => { const h = { fn, ms }; timers.push(h); if (ms === FX.CONFIG.backoffMs) queueMicrotask(fn); return h; },
    clearTimer: () => {},
    fetch: async (url, init) => { calls.push({ url, init }); return respond(url, init, calls.length); },
  });
  return { client, calls, timers, advance: (ms) => { t += ms; } };
}
const OWN = { handles: [ME, ALT], ids: [OWN_ID], postIds: [OWN_POST] };
const job = (op, params, x) => Object.assign({ op, params, scope: 'a|1', own: OWN, known: { author: 'third_party', authorId: '55', confirmed: true }, check: async () => '' }, x || {});

/* ---------- T13：出站边界 ---------- */

test('T13 地址只由固定操作与校验过的参数拼出：别的操作、多余参数、混进路径的字符都拒绝', () => {
  assert.equal(FX.buildUrl('status', { id: '1868123456789012345' }).url, 'https://api.fxtwitter.com/2/status/1868123456789012345');
  assert.equal(FX.buildUrl('thread', { id: '1868123456789012345' }).url, 'https://api.fxtwitter.com/2/thread/1868123456789012345');
  assert.match(FX.buildUrl('conversation', { id: '1868123456789012345', cursor: 'a+b/c=' }).url, /\/2\/conversation\/1868123456789012345\?cursor=a%2Bb%2Fc%3D$/);
  assert.match(FX.buildUrl('statuses', { handle: 'third_party', since: 1766534400 }).url, /\/2\/profile\/third_party\/statuses\?count=20&since=1766534400$/);
  assert.match(FX.buildUrl('articles', { handle: 'third_party' }).url, /\/2\/profile\/third_party\/articles\?count=20$/);
  for (const op of ['search', 'quotes', 'typeahead', 'profile', 'constructor', '__proto__', '', undefined]) assert.equal(FX.buildUrl(op, { id: '1868123456789012345' }).code, 'bad_op', String(op));
  for (const id of ['../profile/x', '123/../../x', '12 3', '12?x=1', '12#a', '1e5', '012345', '%31', '', 123456, '１２３４']) assert.equal(FX.buildUrl('status', { id }).ok, false, String(id));
  for (const handle of ['a/b', '../x', 'a b', '@abc', 'toolonghandle_123', 'ａｂｃ', 'a?x']) assert.equal(FX.buildUrl('statuses', { handle }).ok, false, handle);
  for (const extra of [{ url: 'https://evil.example' }, { headers: { Cookie: 'x' } }, { cursor: 'x' }, { since: 1766534400 }]) assert.equal(FX.buildUrl('status', Object.assign({ id: '1868123456789012345' }, extra)).code, 'bad_params');
  assert.equal(FX.buildUrl('statuses', { handle: 'third_party', cursor: 'abc', since: 1766534400 }).code, 'bad_params', '翻页只带游标');
  assert.equal(FX.buildUrl('conversation', { id: '1868123456789012345', cursor: 'a&b' }).code, 'bad_cursor');
  for (const u of ['http://api.fxtwitter.com/2/status/123', 'https://api.fxtwitter.com:8443/2/status/123', 'https://api.fxtwitter.com.evil.example/2/status/123', 'https://u:p@api.fxtwitter.com/2/status/123', 'https://api.fxtwitter.com/2/search?q=1', 'https://api.fxtwitter.com/2/status/123/quotes']) assert.equal(FX.allowedUrl(u), false, u);
});

test('T13 请求选项固定：GET、不带凭证与来源、不跟随跳转、不缓存、只有 Accept，没有请求体', async () => {
  const r = rig((url) => jsonRes({ code: 200, status: status('1868123456789012345', 'third_party', '正文') }, { url }));
  assert.equal((await r.client.run(job('status', { id: '1868123456789012345' }))).ok, true);
  const { init } = r.calls[0];
  assert.deepEqual(Object.keys(init).sort(), ['cache', 'credentials', 'headers', 'method', 'redirect', 'referrerPolicy', 'signal']);
  assert.deepEqual([init.method, init.credentials, init.referrerPolicy, init.redirect, init.cache, init.headers], ['GET', 'omit', 'no-referrer', 'error', 'no-store', { Accept: 'application/json' }]);
});

/* ---------- T13：本人与归属不明的目标 ---------- */

test('T13 本人账号、别名、本人帖子、作者数字 ID 相同、归属不明：一个请求都不发', async () => {
  const r = rig(() => { throw new Error('不该发出'); });
  const cases = [
    [job('statuses', { handle: 'My_Account' }), 'own_target'],
    [job('articles', { handle: ALT }), 'own_target'],
    [job('status', { id: OWN_POST }), 'own_target'],
    [job('status', { id: '1868123456789012345' }, { known: { author: ME } }), 'own_target'],
    [job('status', { id: '1868123456789012345' }, { known: { author: 'renamed_me', authorId: OWN_ID } }), 'own_target'],
    [job('status', { id: '1868123456789012345' }, { known: {} }), 'target_unknown'],
    [job('statuses', { handle: 'stranger' }, { known: {} }), 'target_unknown'],
    [job('status', { id: '1868123456789012345' }, { own: { handles: [] } }), 'owner_unknown'],
  ];
  for (const [j, code] of cases) assert.equal((await r.client.run(j)).code, code);
  assert.equal(r.calls.length, 0);
  for (const code of ['own_target', 'owner_unknown', 'target_unknown']) assert.ok(!FX.errorText(code).includes(ME), '提示里也不带账号名');
});

/* ---------- T14：成功、204、429、失败、迟到 ---------- */

test('T14 对话分页：去重、游标不变就停；评论里本人的回复剔除', async () => {
  const root = status('1868123456789012345', 'third_party', '主帖');
  const to = { id: root.id, name: 'third_party' };
  const p1 = { code: 200, status: root, thread: [root], replies: [reply('1868123456789012400', 'r1', '夜班怎么办？', to), reply('1868123456789012401', ME, '我的回复', to), reply('1868123456789012402', 'renamed', '也是我', to, { author: author('renamed', OWN_ID) })], cursor: { bottom: 'CUR1' } };
  const p2 = { code: 200, status: root, thread: [root], replies: [reply('1868123456789012400', 'r1', '夜班怎么办？', to), reply('1868123456789012403', 'r2', '几点下班？', to)], cursor: { bottom: 'CUR1' } };
  const r = rig((url) => jsonRes(url.includes('cursor') ? p2 : p1, { url }));
  const a = await r.client.run(job('conversation', { id: root.id }));
  assert.deepEqual(a.items.map((x) => x.id), ['1868123456789012400']);
  const m1 = FX.mergePage(null, a);
  assert.equal(m1.cursor, 'CUR1');
  const b = await r.client.run(job('conversation', { id: root.id, cursor: m1.cursor }));
  const m2 = FX.mergePage(m1, b);
  assert.deepEqual([m2.items.map((x) => x.id), m2.cursor, m2.pages], [['1868123456789012400', '1868123456789012403'], '', 2]);
  assert.ok(r.calls.every((c) => !c.url.includes(ME) && !c.url.includes('1868123456789012401')));
});

test('T14 204 不解析 JSON；429 按 Retry-After 停；500 与超时只重试一次；403、网页、跳转、结构不对都不再试', async () => {
  const id = '1868123456789012345';
  let r = rig((url) => Object.assign(jsonRes('', { status: 204, url }), { text: async () => { throw new Error('不该读正文'); } }));
  assert.equal((await r.client.run(job('statuses', { handle: 'third_party', since: 1766534400 }))).code, 'no_new');

  r = rig((url) => jsonRes('', { status: 429, url, headers: { 'retry-after': '30' } }));
  const lim = await r.client.run(job('status', { id }));
  assert.deepEqual([lim.code, lim.retryAt, r.calls.length], ['rate_limited', NOW + 30000, 1]);
  assert.equal((await r.client.run(job('status', { id: '1868123456789012346' }))).code, 'rate_limited');
  assert.equal(r.calls.length, 1, '冷却期内不再发');
  r.advance(31000);
  await r.client.run(job('status', { id: '1868123456789012346' }));
  assert.equal(r.calls.length, 2);

  r = rig((url, init, n) => (n === 1 ? jsonRes('oops', { status: 502, url }) : jsonRes({ code: 200, status: status(id, 'third_party', '好了') }, { url })));
  assert.equal((await r.client.run(job('status', { id }))).ok, true);
  assert.equal(r.calls.length, 2);
  r = rig((url) => jsonRes('oops', { status: 500, url }));
  assert.equal((await r.client.run(job('status', { id }))).code, 'server');
  assert.equal(r.calls.length, 2, '只重试一次');

  for (const [res, code] of [[{ status: 403 }, 'forbidden'], [{ contentType: 'text/html' }, 'not_json'], [{ redirected: true }, 'redirected'], [{ url: 'https://elsewhere.example/' }, 'redirected'], [{ status: 404 }, 'not_found'], [{ status: 401 }, 'private']]) {
    r = rig((url) => jsonRes('<html>challenge</html>', Object.assign({ url }, res)));
    assert.equal((await r.client.run(job('status', { id }))).code, code);
    assert.equal(r.calls.length, 1, code);
  }
  r = rig((url) => jsonRes({ code: 200, status: { id: 'x' } }, { url }));
  assert.equal((await r.client.run(job('status', { id }))).code, 'bad_shape');
  assert.equal((await r.client.run(job('status', { id }))).code, 'stopped', '结构变了先停用这一种读取');
  r = rig((url) => jsonRes({ code: 200, status: status('1868123456789012999', 'third_party', '别的帖子') }, { url }));
  assert.equal((await r.client.run(job('status', { id }))).code, 'wrong_entity');
});

test('T14 同一目标并发只发一次；每分钟最多 10 次；最多两个同时在途', async () => {
  let live = 0;
  let peak = 0;
  const r = rig(async (url) => { live++; peak = Math.max(peak, live); await new Promise((x) => setTimeout(x, 2)); live--; return jsonRes({ code: 200, status: status(url.split('/').pop(), 'third_party', '正文') }, { url }); });
  const [a, b] = await Promise.all([r.client.run(job('status', { id: '1868123456789012345' })), r.client.run(job('status', { id: '1868123456789012345' }))]);
  assert.ok(a.ok && b.ok);
  assert.equal(r.calls.length, 1);
  await Promise.all(Array.from({ length: 6 }, (_, i) => r.client.run(job('status', { id: `186812345678901240${i}` }))));
  assert.equal(peak, FX.CONFIG.concurrency);
  const more = [];
  for (let i = 0; i < 5; i++) more.push(await r.client.run(job('status', { id: `186812345678901250${i}` })));
  assert.deepEqual(more.map((x) => x.code || 'ok'), ['ok', 'ok', 'ok', 'busy', 'busy']);
  assert.equal(r.calls.length, FX.CONFIG.perMinute);
});

test('T14 超时、取消、途中关闭：结果不交回', async () => {
  const hang = (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted'))));
  let r = rig(hang);
  let p = r.client.run(job('status', { id: '1868123456789012345' }));
  await new Promise((x) => setTimeout(x, 1));
  r.timers.find((x) => x.ms === FX.CONFIG.timeoutMs).fn();
  await new Promise((x) => setTimeout(x, 1));
  r.timers.filter((x) => x.ms === FX.CONFIG.timeoutMs)[1].fn();
  assert.equal((await p).code, 'timeout');
  assert.equal(r.calls.length, 2);

  r = rig(hang);
  p = r.client.run(job('status', { id: '1868123456789012345' }, { requestId: 'one' }));
  await new Promise((x) => setTimeout(x, 1));
  assert.equal(r.client.cancel((e) => e.id === 'one'), 1);
  assert.equal((await p).code, 'cancelled');
  assert.equal(r.client.pending(), 0);

  let off = '';
  r = rig((url) => { off = 'disabled'; return jsonRes({ code: 200, status: status('1868123456789012345', 'third_party', '迟到') }, { url }); });
  assert.deepEqual(await r.client.run(job('status', { id: '1868123456789012345' }, { check: async () => off })), { ok: false, code: 'disabled' });
});

test('T14 主页分页：13 + 12 条跨页重复 1 条，得到 24 个不同的 ID；失败时上一页留着', async () => {
  const mk = (n, from) => Array.from({ length: n }, (_, i) => status(String(1868123456789013000n + BigInt(from + i)), 'third_party', `第 ${from + i} 条`));
  const r = rig((url, init, n) => (n === 1 ? jsonRes({ code: 200, results: mk(13, 0), cursor: { bottom: 'P2' } }, { url }) : n === 2 ? jsonRes({ code: 200, results: mk(12, 12), cursor: { bottom: 'P3' } }, { url }) : jsonRes('', { status: 503, url })));
  let m = FX.mergePage(null, await r.client.run(job('statuses', { handle: 'third_party' })));
  m = FX.mergePage(m, await r.client.run(job('statuses', { handle: 'third_party', cursor: m.cursor })));
  assert.deepEqual([m.items.length, new Set(m.items.map((x) => x.id)).size, m.cursor], [24, 24, 'P3']);
  assert.equal((await r.client.run(job('statuses', { handle: 'third_party', cursor: m.cursor }))).code, 'server');
  assert.equal(m.items.length, 24);
  assert.ok(r.calls[1].url.includes('cursor=P2') && !r.calls[1].url.includes('since'));
});

/* ---------- 解析 ---------- */

test('解析：缺的数字是未知；引用正文直接用，不再请求；已删除的引用标明原因', () => {
  const q = status('1868123456789012300', 'quoted_one', '被引用的正文');
  const s = status('1868123456789012345', 'third_party', '正文', { views: null, bookmarks: undefined, quote: q, raw_text: { text: '', facets: [{ type: 'url', original: 'https://t.co/x', replacement: 'https://docs.example/a?v=2' }, { type: 'media' }] } });
  const p = FX.parseStatus(s, NOW);
  assert.deepEqual([p.views, p.bookmarks, p.likes, p.missingMetrics], [null, null, 10, ['views', 'bookmarks']]);
  assert.deepEqual([p.createdAt, p.retrievedAt, p.metricsAsOf], [Date.UTC(2026, 11, 24, 1), NOW, null], '发布、读到、指标截至是三个时间');
  assert.deepEqual([p.quoted.text, p.quotedStatusId, p.quotes, p.contentKind, p.links], ['被引用的正文', q.id, 1, 'quote', ['https://docs.example/a?v=2']]);
  assert.deepEqual(FX.parseStatus(Object.assign({}, s, { quote: { type: 'tombstone', reason: 'deleted', id: q.id } }), NOW).quoted, { unavailable: 'deleted', id: q.id });
});

test('T15 长文：提示词、嵌入帖、图片、链接留在正文里原来的位置；分段摘录说清读了多少；空正文算预览', () => {
  const long = '过程说明。'.repeat(120);
  const art = {
    id: '1868000000000000500', title: 'AI 工作流手册', preview_text: '预览', created_at: '2026-12-20T00:00:00Z', modified_at: '2026-12-22T00:00:00Z',
    content: {
      blocks: [
        { key: 'a', type: 'header-one', text: '成果', entityRanges: [] },
        { key: 'b', type: 'unstyled', text: long },
        { key: 'c', type: 'atomic', text: ' ', entityRanges: [{ key: 3, offset: 0, length: 1 }] },
        { key: 'd', type: 'atomic', text: ' ', entityRanges: [{ key: 1, offset: 0, length: 1 }] },
        { key: 'e', type: 'atomic', text: ' ', entityRanges: [{ key: 0, offset: 0, length: 1 }] },
        { key: 'f', type: 'unstyled', text: '文档见这里', entityRanges: [{ key: 2, offset: 3, length: 2 }] },
        { key: 'g', type: 'atomic', text: ' ', entityRanges: [{ key: 9, offset: 0, length: 1 }] },
      ],
      // 次序与正文不同，必须按 key 对应
      entityMap: [{ key: '3', value: { type: 'MARKDOWN', data: { markdown: '```\n提示词：先列结论\n```' } } }, { key: '0', value: { type: 'MEDIA', data: { mediaItems: [{ mediaId: 'm1' }], caption: '对照图' } } }, { key: '2', value: { type: 'LINK', data: { url: 'https://docs.example/x' } } }, { key: '1', value: { type: 'TWEET', data: { tweetId: '1868000000000000777' } } }],
    },
  };
  const p = FX.parseStatus(status('1868123456789012345', 'third_party', '', { article: art }), NOW);
  const order = ['# 成果', '过程说明', '提示词：先列结论', '［嵌入帖子 1868000000000000777］', '［图片，未读取内容：对照图］', '这里（https://docs.example/x）', '［未识别的内容］'].map((x) => p.text.indexOf(x));
  assert.ok(order.every((x, i) => x >= 0 && (!i || x > order[i - 1])), order.join());
  assert.deepEqual([p.article.articleId, p.id, p.contentKind, p.partial, p.article.quotes], ['1868000000000000500', '1868123456789012345', 'article', false, ['1868000000000000777']]);
  const ex = FX.articleExcerpt(p.article, 0, 610);
  assert.deepEqual([ex.read, ex.chosen, ex.truncated, ex.next], [7, 2, true, 2]);
  assert.match(FX.articleExcerpt(p.article, ex.next, 610).text, /提示词：先列结论/);
  const empty = FX.parseStatus(status('1868123456789012346', 'third_party', '', { article: { id: '1868000000000000501', title: '只有预览', preview_text: '预览文字', content: { blocks: [] } } }), NOW);
  assert.deepEqual([empty.partial, empty.text, FX.articleExcerpt(empty.article, 0, 100).unread], [true, '预览文字', true]);
});

test('T15 五百多块的长文：逐段取完不丢内容，一共读了多少说得清楚', () => {
  const blocks = Array.from({ length: 541 }, (_, i) => ({ key: `k${i}`, type: 'unstyled', text: `第 ${i} 段 ${'内容'.repeat(40)}` }));
  const p = FX.parseStatus(status('1868123456789012345', 'third_party', '', { article: { id: '1868000000000000500', title: '九周复盘', content: { blocks, entityMap: {} } } }), NOW);
  assert.equal(p.article.blocks.length, 541);
  assert.ok(p.article.chars > 45000 && p.text.length === p.article.chars);
  let at = 0;
  let got = 0;
  let rounds = 0;
  while (at !== null) {
    const ex = FX.articleExcerpt(p.article, at, 2000);
    assert.ok(ex.text.length <= 2100 && ex.read === 541);
    assert.equal(ex.truncated, ex.next !== null, '截断一定标明');
    got += ex.chosen;
    at = ex.next;
    assert.ok(++rounds < 100);
  }
  assert.equal(got, 541);
});

test('脱敏导入：走同一套解析；带凭证的整份拒绝，本人的内容剔除；不是 JSON 就当手动材料', () => {
  const root = status('1868123456789012345', 'third_party', '主帖');
  const to = { id: root.id, name: 'third_party' };
  const r = FX.parseImport(JSON.stringify({ code: 200, status: root, thread: [], replies: [reply('1868123456789012400', 'r1', '夜班呢？', to), reply('1868123456789012401', ME, '我', to)] }), { now: NOW, own: OWN });
  assert.deepEqual([r.ok, r.kind, r.posts.map((x) => x.id), r.comments.map((x) => x.id)], [true, 'conversation', [root.id], ['1868123456789012400']]);
  assert.equal(FX.parseImport(JSON.stringify({ code: 200, status: status('1868123456789012345', ME, '我自己的') }), { now: NOW, own: OWN }).code, 'own_target');
  assert.equal(FX.parseImport(JSON.stringify({ status: root, request: { headers: { Cookie: 'auth_token=1' } } }), { now: NOW, own: OWN }).code, 'has_secrets');
  assert.equal(FX.parseImport('{"status":', { now: NOW, own: OWN }).code, 'bad_json');
  assert.deepEqual([FX.parseImport('甲：夜班呢？\n乙：几点', { now: NOW }).kind, FX.parseImport('  ', {}).code], ['text', 'empty']);
});

/* ---------- 后台：发送者、消息结构、开关、权限、账号代次 ---------- */

function bgRig(o) {
  const c = o || {};
  const calls = [];
  const data = Object.assign({
    lastHandle: ME,
    'xcos:config': Object.assign(Safety.normalizeConfig(null), { enabled: true, opportunity: { enabled: true, fx: true, ai: false, own: [ALT] } }),
    [`acct:${ME}`]: { handle: ME, userId: OWN_ID, posts: [{ id: OWN_POST }], pagePosts: [{ id: '1868000000000000010' }], benchmarks: { list: [{ handle: 'bench_one' }] }, radar: { items: [{ id: '1868123456789012345', authorHandle: 'third_party' }], extra: [] } },
  }, c.data || {});
  let granted = c.granted !== false;
  const area = {
    data,
    async get(k) { if (k === null || k === undefined) return JSON.parse(JSON.stringify(data)); const out = {}; for (const x of [].concat(k)) if (data[x] !== undefined) out[x] = JSON.parse(JSON.stringify(data[x])); return out; },
    async set(v) { Object.assign(data, v); }, async remove(k) { for (const x of [].concat(k)) delete data[x]; },
  };
  const fxClient = FX.createClient({ now: () => NOW, fetch: async (url, init) => { calls.push({ url, init }); return (c.respond || ((u) => jsonRes({ code: 200, status: status(u.split('/').pop(), 'third_party', '正文') }, { url: u })))(url, init); } });
  const deps = { storageArea: area, runtime: RUNTIME, now: () => NOW, fxClient, permissions: c.permissions === undefined ? { contains: async (p) => granted && p.origins.join() === 'https://api.fxtwitter.com/*' } : c.permissions };
  const send = (msg, sender) => new Promise((res) => Bg.handleRuntimeMessage(Object.assign({ handle: ME }, msg), sender || SENDER, res, deps));
  return { send, calls, data, area, revoke: () => { granted = false; } };
}
const ask = (x) => Object.assign({ type: 'xcos:fx-read', op: 'status', params: { id: '1868123456789012345' }, known: { author: 'third_party', authorId: '55' }, requestId: 'q1' }, x || {});

test('T13 后台：来源不对、多余字段、默认关闭、没授权、查不到权限接口，都不发请求', async () => {
  let r = bgRig();
  assert.equal((await r.send(ask(), { id: 'other', url: 'https://x.com/home' })).code, 'untrusted_sender');
  assert.equal((await r.send(ask(), { id: 'ext-test', url: 'https://evil.example/' })).code, 'untrusted_sender');
  for (const x of [{ url: 'https://evil.example' }, { headers: { Cookie: 'x' } }, { method: 'POST' }]) assert.equal((await r.send(ask(x))).code, 'bad_params');
  assert.equal((await r.send(ask({ params: { id: '1868123456789012345', extra: 1 } }))).code, 'bad_params');
  assert.equal(r.calls.length, 0);
  assert.equal((await r.send(ask())).ok, true);
  assert.equal(r.calls.length, 1);
  for (const cfg of [undefined, null, 'broken', Safety.normalizeConfig(null)]) {
    r = bgRig({ data: { 'xcos:config': cfg } });
    assert.equal((await r.send(ask())).code, 'disabled');
    assert.equal(r.calls.length, 0);
  }
  for (const o of [{ granted: false }, { permissions: null }, { permissions: {} }]) {
    r = bgRig(o);
    assert.equal((await r.send(ask())).code, 'no_permission');
    assert.equal(r.calls.length, 0);
  }
});

test('T13 后台：本人的帖子、主页读过的帖子、其他自有账号、冒名的作者都拦下；对标以外的主页不查', async () => {
  const r = bgRig();
  const codes = [];
  for (const x of [
    { params: { id: OWN_POST } }, { params: { id: '1868000000000000010' } }, { op: 'statuses', params: { handle: ME } }, { op: 'statuses', params: { handle: ALT } },
    { params: { id: '1868123456789012999' }, known: { author: ME } }, { params: { id: '1868123456789012999' }, known: { author: 'new_name', authorId: OWN_ID } },
  ]) codes.push((await r.send(ask(x))).code);
  assert.deepEqual(codes, Array(6).fill('own_target'));
  assert.equal((await r.send(ask({ known: { author: 'someone_else' } }))).code, 'target_unknown', '与本机存过的作者对不上');
  assert.equal((await r.send(ask({ known: undefined }))).code, 'target_unknown');
  assert.equal((await r.send(ask({ op: 'statuses', params: { handle: 'stranger' }, known: { confirmed: true } }))).code, 'target_unknown', '页面自称已确认不算数');
  assert.equal(r.calls.length, 0);
});

test('T13 脱敏外发检查：允许的请求里没有本人账号、数字 ID、帖子、别名、战略或安装标识', async () => {
  const r = bgRig({ data: { 'xcos:strategy:my_account': { accountHandle: ME, positioning: '机密定位' }, installId: 'install-123' }, respond: (url) => jsonRes({ code: 200, status: status('1868123456789012345', 'third_party', '正文'), thread: [], replies: [], results: [status('1868123456789012345', 'bench_one', '正文')] }, { url }) });
  await r.send(ask());
  await r.send(ask({ op: 'thread' }));
  await r.send(ask({ op: 'conversation' }));
  await r.send(ask({ op: 'statuses', params: { handle: 'bench_one' }, known: {} }));
  await r.send(ask({ op: 'articles', params: { handle: 'bench_one' }, known: {} }));
  assert.equal(r.calls.length, 5);
  const wire = JSON.stringify(r.calls.map((c) => [c.url, Object.assign({}, c.init, { signal: undefined })]));
  for (const secret of [ME, ALT, OWN_ID, OWN_POST, '机密定位', 'install-123', 'x.com', 'q1', 'ext-test']) assert.ok(!wire.includes(secret), secret);
  assert.deepEqual([...new Set(r.calls.map((c) => new URL(c.url).origin))], ['https://api.fxtwitter.com']);
});

test('T16 后台：途中关开关、撤权、清账号、取消，迟到的响应都不交回', async () => {
  const cases = [
    [(r) => { r.data['xcos:config'].opportunity.fx = false; }, 'disabled'],
    [(r) => r.revoke(), 'no_permission'],
    [(r) => { delete r.data[`acct:${ME}`]; }, 'cancelled'],
    [() => Bg.dropFx(), 'cancelled'],
  ];
  for (const [change, code] of cases) {
    let r;
    r = bgRig({ respond: (url) => { change(r); return jsonRes({ code: 200, status: status('1868123456789012345', 'third_party', '迟到') }, { url }); } });
    assert.deepEqual(await r.send(ask()), { ok: false, code });
  }
  const r = bgRig({ respond: (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('x')))) });
  const p = r.send(ask());
  await new Promise((x) => setTimeout(x, 5));
  assert.deepEqual(await r.send({ type: 'xcos:fx-abort', handle: ME }), { ok: true, cancelled: 1 });
  assert.equal((await p).code, 'cancelled');
});

test('接线：只有后台引用 Fx 请求器；没有别处拼 Fx 地址；清单没有新增主机权限', () => {
  const src = path.join(ROOT, 'src');
  const files = fs.readdirSync(src, { recursive: true }).map(String).filter((f) => f.endsWith('.js'));
  const hit = files.filter((f) => /api\.fxtwitter\.com/.test(read('src', f)));
  assert.deepEqual(hit.filter((f) => f !== path.join('core', 'xcos-fx.js') && !f.startsWith('options')), []);
  for (const f of files.filter((x) => /^(?:page|content|options)/.test(x))) assert.doesNotMatch(read('src', f), /xcosFx\.(?:createClient|requestInit)|FX\(\)\.(?:createClient|requestInit)|fxtwitter\.com\/2/, f);
  const m = JSON.parse(read('manifest.json'));
  assert.deepEqual(m.host_permissions, ['https://x.com/*', 'https://twitter.com/*']);
  assert.ok(m.optional_host_permissions.includes('https://*/*'));
  assert.deepEqual(m.permissions, ['storage']);
});
