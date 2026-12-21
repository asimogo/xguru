/*
 * X Creator OS 观测区间流速（参照上游商店版 0.1.35 的 viewSamples 思路重写）：
 * 1. 同一条推文在本页先后从 X 接口读到的公开浏览数（views.count）记成读数，读数时间是本机收到响应的时间；
 * 2. 取最新一次读数与它之前至少相隔 5 分钟的最近一次读数，算这段时间每小时增加多少浏览，并与发布以来的平均流速对比；
 * 3. 读数只在本页内存中，不写入存储、不发请求；纯函数，可在 Node 中测试。
 */
(function (root) {
  'use strict';

  const MIN_GAP_MS = 5 * 60000; // 两次读数至少相隔 5 分钟才算一段区间，太短时浏览数的分批更新会放大误差
  const MERGE_MS = 60000; // 1 分钟内的多次读数只留最新一次（同一次页面加载里的多个接口）
  const MAX_SAMPLES = 8;

  function validCount(v) {
    const n = Number(v);
    return v !== null && v !== undefined && v !== '' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
  }

  /**
   * 加入一次读数，返回新数组（不修改原数组）。
   * 浏览数比已有的最大值小、或时间不比最后一次新的读数不记（X 偶尔返回缓存的旧数字）；1 分钟内的读数合并为最新一次；最多保留 8 次。
   */
  function addSample(list, views, at) {
    const v = validCount(views);
    const t = Number(at);
    const prev = Array.isArray(list) ? list : [];
    if (v === null || !Number.isFinite(t) || t <= 0) return prev;
    const maxSeen = prev.reduce((m, s) => Math.max(m, s.v), -1);
    if (v < maxSeen) return prev;
    const out = prev.slice();
    const last = out[out.length - 1];
    if (last && t <= last.t) return prev; // 不比最后一次新的读数（迟到的响应）不记，不打乱顺序
    if (last && t - last.t < MERGE_MS) out.pop();
    out.push({ t, v });
    return out.slice(-MAX_SAMPLES);
  }

  /**
   * 区间流速：最新一次读数 L 与 L 之前至少相隔 5 分钟的最近一次读数 E。
   * 返回 { perHour, delta, from, to, minutes, count, avgPerHour, compare }；不足两次合格读数时 { perHour: null, count, reason }。
   * compare：'above' 高于平均流速（≥1.2 倍）、'below' 低于（≤0.8 倍）、'near' 接近；没有发布时间时为 null。
   */
  function intervalVelocity(list, opts) {
    const o = opts || {};
    const samples = Array.isArray(list) ? list.filter((s) => s && Number.isFinite(s.t) && Number.isFinite(s.v)) : [];
    const count = samples.length;
    if (count < 2) return { perHour: null, count, reason: count ? 'one_reading' : 'no_reading' };
    const L = samples[count - 1];
    let E = null;
    for (let i = count - 2; i >= 0; i--) {
      if (L.t - samples[i].t >= MIN_GAP_MS) { E = samples[i]; break; }
    }
    if (!E) return { perHour: null, count, reason: 'too_close', spanMs: L.t - samples[0].t };
    const delta = Math.max(0, L.v - E.v);
    const span = L.t - E.t;
    const perHour = delta / span * 3600000;
    const createdAt = Number(o.createdAt);
    let avgPerHour = null;
    let compare = null;
    if (Number.isFinite(createdAt) && createdAt > 0 && L.t > createdAt) {
      avgPerHour = L.v / ((L.t - createdAt) / 3600000);
      if (avgPerHour > 0) {
        const r = perHour / avgPerHour;
        compare = r >= 1.2 ? 'above' : r <= 0.8 ? 'below' : 'near';
      }
    }
    return { perHour, delta, from: E.t, to: L.t, minutes: Math.round(span / 60000), count, avgPerHour, compare };
  }

  const api = { MIN_GAP_MS, MERGE_MS, MAX_SAMPLES, addSample, intervalVelocity };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { xcosVelocity: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
