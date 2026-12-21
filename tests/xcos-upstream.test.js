'use strict';
/* X Creator OS · 全量备份里的上游设置（src/core/xcos-upstream.js）：重装或换电脑后一次恢复 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const UP = require('../src/core/xcos-upstream.js');
const S = require('../src/core/store.js');
const B = require('../src/core/benchmarks.js');
const RG = require('../src/core/reply-guard.js');
const XS = require('../src/core/xcos-store.js');
const Pack = require('../src/core/xcos-pack.js');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const NOW = Date.UTC(2026, 11, 22, 8, 0, 0);

function account() {
  const a = S.emptyAccount('ArchAsset');
  B.addBenchmark(a, { handle: 'dotey' }, NOW);
  B.addBenchmark(a, { handle: 'my_star', name: '我的对标', avatar: 'https://pbs.twimg.com/profile_images/1/a_bigger.jpg' }, NOW);
  B.saveBenchmarkStyleCard(a, 'my_star', '短句，先给结论', { now: NOW });
  RG.addToBlacklist(a, { handle: 'ad_bot', name: '广告', reason: 'bot' }, NOW);
  a.posts = [{ id: '1', text: '帖子正文' }];
  a.gqlTemplates = { x: { headers: { authorization: 'Bearer zzz' } } };
  return a;
}

const SETTINGS = { copilotPersona: '说人话', timezone: 'Asia/Taipei', lang: 'zh', copilotVoiceHandle: 'dotey', feedVelocityBadge: false, impressionTarget: 800000, aiProvider: 'openai-compatible', aiBaseUrl: 'https://my.example/v1', proEmail: 'a@b.c', panelTab: 'radar' };
const ALL = () => ({ settings: Object.assign({}, S.DEFAULT_SETTINGS, SETTINGS), 'acct:archasset': account(), 'acct:nobody': S.emptyAccount('nobody'), xguruAiKey: 'sk-up', xguruProToken: 'pro-tok', 'xcos:aiKey': 'sk-x', lastHandle: 'ArchAsset', 'xcos:draft:archasset:abc123': { v: 1 } });

function areaOf(data) {
  return { async get(k) { return k === null ? data : Object.fromEntries([].concat(k).map((x) => [x, data[x]])); }, async set(o) { Object.assign(data, o); }, async remove(k) { for (const x of [].concat(k)) delete data[x]; } };
}

test('上游每一项设置都已归类：带进备份，或写明不带的原因', () => {
  const known = [...Object.keys(UP.SETTINGS), ...Object.keys(UP.EXCLUDED)].sort();
  assert.deepEqual(known, Object.keys(S.DEFAULT_SETTINGS).sort(), '上游新增设置时，在 xcos-upstream.js 的 SETTINGS 或 EXCLUDED 里归类');
  for (const [k, [, check]] of Object.entries(UP.SETTINGS)) assert.equal(check(S.DEFAULT_SETTINGS[k]), S.DEFAULT_SETTINGS[k], `${k} 的默认值要能通过校验`);
  assert.equal(UP.MAX_BLACKLIST, Number(read('src', 'core', 'reply-guard.js').match(/MAX_BLACKLIST_ITEMS = (\d+)/)[1]));
});

test('导出：设置、对标账号、风格卡、黑名单；没有 Key、Pro 资料、接口模板、推文与草稿', async () => {
  const backup = await XS.createStore(areaOf(ALL())).exportBackup(NOW);
  const up = backup.upstream;
  assert.equal(up.settings.copilotPersona, '说人话');
  assert.deepEqual(Object.keys(up.accounts), ['archasset'], '没有内容的账号不带');
  assert.deepEqual(up.accounts.archasset, {
    account: 'ArchAsset',
    creators: [{ handle: 'my_star', name: '我的对标', track: 'custom', avatar: 'https://pbs.twimg.com/profile_images/1/a_bigger.jpg', styleCard: '短句，先给结论' }, Object.assign({ handle: 'dotey', name: '宝玉', track: 'ai_tools' }, { avatar: up.accounts.archasset.creators[1].avatar })],
    blacklist: [{ handle: 'ad_bot', name: '广告', reason: 'bot' }],
  });
  const text = JSON.stringify(backup);
  for (const s of ['sk-up', 'sk-x', 'pro-tok', 'a@b.c', 'my.example', 'Bearer', '帖子正文', 'xcos:draft', 'panelTab']) assert.ok(!text.includes(s), s);
});

test('重装后导入：设置、对标账号、黑名单与原来一致，顺序不变；再导入一次不新增', async () => {
  const backup = await XS.createStore(areaOf(ALL())).exportBackup(NOW);
  const parsed = Pack.parseImport(JSON.stringify(backup));
  assert.equal(parsed.ok, true);
  assert.equal(UP.isPristine(undefined), true);
  const plan = UP.settingsPlan(undefined, parsed.settings);
  assert.deepEqual(plan.patch, { copilotPersona: '说人话', copilotVoiceHandle: 'dotey', feedVelocityBadge: false, lang: 'zh', timezone: 'Asia/Taipei', impressionTarget: 800000 });
  assert.ok(plan.changes.includes('时区：自动 → Asia/Taipei') && plan.changes.includes('小精灵设定：空 → 3 字'));
  const entry = parsed.accounts.find((a) => a.key === 'archasset');
  assert.equal(entry.display, 'ArchAsset');
  const acct = S.emptyAccount(entry.display);
  assert.deepEqual(UP.mergeAccount(acct, entry.upstream, NOW), { creators: 2, cards: 1, blacklist: 1 });
  assert.deepEqual(acct.benchmarks.list.map((b) => b.handle), ['my_star', 'dotey']);
  assert.equal(B.findBenchmark(acct, 'my_star').styleCard.text, '短句，先给结论');
  assert.equal(RG.isBlacklisted(acct, 'AD_BOT'), true);
  assert.deepEqual(UP.mergeAccount(acct, entry.upstream, NOW), { creators: 0, cards: 0, blacklist: 0 });
});

test('合并：本机已有的对标账号、风格卡与黑名单不动', () => {
  const local = S.emptyAccount('ArchAsset');
  B.addBenchmark(local, { handle: 'My_Star', name: '本机名' }, 1);
  B.saveBenchmarkStyleCard(local, 'my_star', '本机风格', { now: 1 });
  RG.addToBlacklist(local, { handle: 'ad_bot', reason: 'spam' }, 1);
  const item = UP.exportUpstream({ 'acct:archasset': account() }).accounts.archasset;
  assert.deepEqual(UP.mergeAccount(local, item, NOW), { creators: 1, cards: 0, blacklist: 0 });
  const kept = B.findBenchmark(local, 'my_star');
  assert.deepEqual([kept.name, kept.styleCard.text], ['本机名', '本机风格']);
  assert.equal(local.replyGuard.blacklist[0].reason, 'spam');
});

test('本机改过设置就不算刚安装，恢复设置不会默认勾选', () => {
  assert.equal(UP.isPristine(Object.assign({}, S.DEFAULT_SETTINGS, { panelTab: 'radar', lastDark: true })), true, '界面状态不算');
  assert.equal(UP.isPristine({ timezone: 'Asia/Tokyo' }), false);
  const js = read('src', 'options', 'options.js');
  assert.match(js, /restoreConfig: fresh && Boolean\(parsed\.config \|\| parsed\.settings\)/);
});

test('文件不可信：类型或取值不对的设置跳过；头像只认 X 的图片域名；坏账号名与 __proto__ 不进数据', () => {
  const up = UP.parseUpstream(JSON.parse(`{
    "settings": {"__proto__": {"x": 1}, "lang": "fr", "timezone": "<img src=x>", "replyGuardBatchLimit": 999, "embedSidebar": "no", "impressionTarget": -5, "copilotVoiceHandle": "a b", "copilotTemplate": "x y", "aiBaseUrl": "https://evil.example", "proActive": true, "followerTarget": 900},
    "accounts": {"__proto__": {"creators": [{"handle": "x"}]}, "bad-name!": {"creators": [{"handle": "x"}]}, "archasset": {"account": "Other", "creators": [
      {"handle": "ok_1", "name": "a\\u0000b", "track": "nope", "avatar": "https://evil.example/a.png", "styleCard": "${'长'.repeat(900)}"},
      {"handle": "OK_1"}, {"handle": "bad name"}, null, {"handle": 5}, {"handle": "ok_2", "avatar": "https://pbs.twimg.com.evil.example/a.png"}],
      "blacklist": [{"handle": "b1", "reason": "<x>"}, {"handle": "../"}, "b2"]}}}`));
  assert.deepEqual(up.settings, { followerTarget: 900 });
  assert.deepEqual(Object.keys(up.accounts), ['archasset']);
  const a = up.accounts.archasset;
  assert.equal(a.account, 'archasset', '显示名与账号不符时用账号名');
  assert.deepEqual(a.creators, [{ handle: 'ok_1', name: 'a b', track: 'custom', styleCard: '长'.repeat(B.MAX_STYLE_CARD_LEN) }, { handle: 'ok_2', name: 'ok_2', track: 'custom' }]);
  assert.deepEqual(a.blacklist, [{ handle: 'b1', name: '', reason: 'skip' }]);
  assert.equal(UP.parseUpstream(undefined), null);
});

test('旧备份没有这一部分时照常导入；只有面板设置的备份也能导入', () => {
  const base = { format: XS.BACKUP_FORMAT, exportedAt: '', config: { enabled: true }, strategies: [], data: {}, growth: {} };
  assert.deepEqual([Pack.parseImport(JSON.stringify(base)).ok, Pack.parseImport(JSON.stringify(base)).settings], [true, null]);
  const only = Pack.parseImport(JSON.stringify(Object.assign({}, base, { config: null, upstream: { settings: { lang: 'zh' }, accounts: {} } })));
  assert.deepEqual([only.ok, only.settings], [true, { lang: 'zh' }]);
});

test('固定扩展 ID：换文件夹或换电脑加载时 ID 不变；key 改动会让所有人的设置变空', () => {
  const key = JSON.parse(read('manifest.json')).key;
  const der = Buffer.from(key, 'base64');
  assert.equal(der.toString('base64'), key);
  assert.equal(crypto.createPublicKey({ key: der, type: 'spki', format: 'der' }).asymmetricKeyType, 'rsa');
  const id = [...crypto.createHash('sha256').update(der).digest('hex').slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
  assert.equal(id, 'ohjpfaagoabkcakjddciolkpndnebipc', '不要改动或删除 manifest.json 的 key');
  assert.notEqual(id, read('src', 'content', 'view.js').match(/STORE_ID = '([a-p]{32})'/)[1], '不与上游商店版同一个 ID');
});

test('换 ID 之前提醒备份：旧 ID 还在运行、磁盘上的 manifest 已有 key', () => {
  const js = read('src', 'options', 'options.js');
  const fn = js.slice(js.indexOf('async function detectSetupHint'), js.indexOf('function setupHintBlock'));
  assert.match(fn, /!chrome\.runtime\.getManifest\(\)\.key/);
  assert.match(fn, /disk && disk\.key \? 'move' : ''/);
  assert.match(js, /state\.setupHint = await detectSetupHint\(\);\s*render\(\);/);
});

test('接线：设置页按依赖顺序加载；写入只在确认之后；写明更新时不要移除', () => {
  const html = read('src', 'options', 'options.html');
  const at = (f) => { const i = html.indexOf(`src="${f}"`); assert.ok(i > 0, f); return i; };
  const order = ['../core/benchmarks.js', '../core/reply-guard.js', '../core/store.js', '../core/xcos-upstream.js', '../core/xcos-store.js', '../core/xcos-pack.js', 'options.js'].map(at);
  assert.deepEqual(order, order.slice().sort((a, b) => a - b));
  const js = read('src', 'options', 'options.js');
  const start = js.slice(js.indexOf('async function startImport'), js.indexOf('const hasData'));
  assert.ok(!/saveSettings|Upstream\.update/.test(start), '预览阶段不写入');
  assert.match(js, /Upstream\.saveSettings\(pv\.settingsPlan\.patch\)/);
  assert.match(js, /更新插件时不要点「移除」/);
  assert.equal(JSON.parse(read('manifest.json')).content_scripts.flatMap((c) => c.js || []).includes('src/core/xcos-upstream.js'), false, '只有设置页用到');
  assert.match(read('package.json'), /node --check src\/core\/xcos-upstream\.js/);
});
