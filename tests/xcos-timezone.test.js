const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const TZ = require('../src/core/tz.js');
const S = require('../src/core/store.js');
const V = require('../src/content/view.js');

const INDOCHINA = [
  ['Asia/Phnom_Penh', 'KH', '金边', 'UTC+7'],
  ['Asia/Bangkok', 'TH', '曼谷', 'UTC+7'],
  ['Asia/Ho_Chi_Minh', 'VN', '胡志明市 / 河内', 'UTC+7'],
  ['Asia/Vientiane', 'LA', '万象', 'UTC+7'],
  ['Asia/Yangon', 'MM', '仰光', 'UTC+6:30'],
  ['Asia/Kuala_Lumpur', 'MY', '吉隆坡', 'UTC+8'],
];

test('统计时区：中南半岛时区预设（金边等）可选、偏移与自然日正确', () => {
  const now = Date.parse('2026-12-20T16:30:00Z');
  for (const [id, flag, city, offset] of INDOCHINA) {
    const opt = TZ.TIMEZONE_OPTIONS.find((o) => o.id === id);
    assert.ok(opt, `${id} 应在预设中`);
    assert.equal(opt.flag, flag);
    assert.ok(TZ.isValidTimezone(id), `${id} 应是有效的 IANA 时区`);
    assert.equal(TZ.resolveTimezone(id, { lang: 'zh' }), id, '选中后不被改回默认时区');
    const meta = TZ.getOptionMeta(id, 'zh', now);
    assert.equal(meta.city, city);
    assert.equal(meta.offset, offset);
  }
  // 金边与北京差一小时：UTC 16:30 时金边仍是 12 月 20 日，北京已是 21 日
  assert.equal(TZ.dayKey(now, 'Asia/Phnom_Penh'), '2026-12-20');
  assert.equal(TZ.dayKey(now, 'Asia/Shanghai'), '2026-12-21');
  assert.equal(TZ.dayStartMs('2026-12-21', 'Asia/Phnom_Penh'), Date.parse('2026-12-20T17:00:00Z'));
  // 预设没有重复
  const ids = TZ.TIMEZONE_OPTIONS.map((o) => o.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('统计时区：可用中文（简繁）、拼音、英文、UTC 偏移与「中南半岛」搜到金边', () => {
  const now = Date.parse('2026-12-20T16:30:00Z');
  const hay = (id) => TZ.getOptionMeta(id, 'zh', now).searchText;
  for (const q of ['金边', '金邊', '柬埔寨', 'jinbian', 'Phnom Penh', 'cambodia', 'utc+7', 'UTC7', '中南半岛', '中南半島']) {
    assert.ok(TZ.fuzzyMatchTimezone(hay('Asia/Phnom_Penh'), q), `「${q}」应搜到金边`);
  }
  assert.ok(TZ.fuzzyMatchTimezone(hay('Asia/Ho_Chi_Minh'), '西贡'));
  assert.ok(TZ.fuzzyMatchTimezone(hay('Asia/Ho_Chi_Minh'), 'hanoi'));
  assert.ok(TZ.fuzzyMatchTimezone(hay('Asia/Yangon'), 'rangoon'));
  assert.ok(TZ.fuzzyMatchTimezone(hay('Asia/Bangkok'), '泰國'));
  assert.ok(!TZ.fuzzyMatchTimezone(hay('Asia/Phnom_Penh'), '东京'));
});

test('统计时区：设置页显示金边与柬埔寨国旗，每个预设都有国旗图标', () => {
  const now = Date.parse('2026-12-20T16:30:00Z');
  const acct = S.emptyAccount('ArchAsset');
  const mZh = V.buildModel(acct, Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh', timezone: 'Asia/Phnom_Penh' }), now);
  const html = V.render(mZh, { showSettings: true, settingsTab: 'general' });
  assert.ok(html.includes('data-set-select="timezone" data-val="Asia/Phnom_Penh"'));
  assert.ok(html.includes('aria-selected="true" data-act="tz-pick" data-v="Asia/Phnom_Penh"'));
  assert.ok(html.includes('data-tz-city="金边" data-tz-reg="柬埔寨" data-tz-off="UTC+7"'));
  assert.ok(html.includes('fill="#032EA1"'), '应显示柬埔寨国旗而不是 UTC 图标');
  for (const [id] of INDOCHINA) assert.ok(html.includes(`data-act="tz-pick" data-v="${id}"`), `${id} 应在列表中`);

  const mEn = V.buildModel(acct, Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'en', timezone: 'Asia/Phnom_Penh' }), now);
  const htmlEn = V.render(mEn, { showSettings: true, settingsTab: 'general' });
  assert.ok(htmlEn.includes('data-tz-city="Phnom Penh" data-tz-reg="Cambodia" data-tz-off="UTC+7"'));

  const src = fs.readFileSync(path.join(__dirname, '../src/content/view.js'), 'utf8');
  for (const o of TZ.TIMEZONE_OPTIONS) {
    assert.ok(src.includes(`\n    ${o.flag}: '<svg class="tz-flag"`), `${o.id} 的国旗 ${o.flag} 应有图标`);
  }
});
