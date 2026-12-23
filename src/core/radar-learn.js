/*
 * 热点「智能初筛」的学习排序（按账号，纯函数，docs/ARCHITECTURE.md §7.16）。
 *
 * 只学用户亲手点的「对口 / 不要」，不看其他行为。每条反馈存作者与若干个去重后的词（按字典序，不是原文）。
 * 每个词按贝叶斯估计「带这个词的帖子有多大可能对口」：先验取这个账号的总体对口率，见得少的词自动贴近先验，
 * 只点过一种反馈的词也不会得出极端的结论。各词相对先验的对数几率相加，压到 ±maxPoints 分，叠加在初筛分上。
 * 不发请求、不调用 AI、没有随机数。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const TM = () => (isNode ? require('./text-match.js') : root.XP.textMatch);
  const R = () => (isNode ? require('./radar.js') : root.XP.radar);

  /** 可调的数字都在这里 */
  const CONFIG = {
    minTotal: 30, // 反馈满这么多条、两种各不少于 minEach 条，才开始影响排序
    minEach: 5,
    maxPoints: 15, // 最多加减这么多分（一个等级的宽度）；属于哪一类、各类名额都不变
    prior: 2, // 先验相当于几条反馈
    minSeen: 2, // 只见过一次的词不算
    topWords: 8, // 一条帖子只取影响最大的几个词，免得长帖靠字数取胜
    scale: 3,
    maxVotes: 300,
    maxWords: 30,
  };

  const low = (v) => String(v || '').replace(/^@+/, '').trim().toLowerCase();
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  let segmenter = null;

  /** 原文与已有译文里的词，去重；最前面是作者 */
  function wordsOf(t) {
    segmenter = segmenter || new Intl.Segmenter('zh', { granularity: 'word' });
    const text = TM().foldText([t.text, t.translatedText].filter(Boolean).join('\n').replace(/https?:\/\/\S+|@\w+/g, ' '));
    const out = new Set();
    let single = '';
    for (const { segment, isWordLike } of segmenter.segment(text)) {
      if (out.size >= CONFIG.maxWords) break;
      // 分词词典里没有的词（编程、招商）会被拆成单字：相邻的两个单字接起来算一个词
      const w = single && /^\p{Script=Han}$/u.test(segment) ? single + segment : segment;
      single = /^\p{Script=Han}$/u.test(segment) ? segment : '';
      if (isWordLike && w.length >= 2 && w.length <= 30 && !/^[\d.,]+$|\s/.test(w) && !R().isStopword(w)) out.add(w);
    }
    const author = low(t.authorHandle);
    return (author ? [`@${author}`] : []).concat([...out].sort());
  }

  /* ---------- 反馈记录：{ resetAt, votes: { <推文 ID>: { v: 1 对口 | -1 不要 | 0 已撤销, at, key, w } } } ---------- */

  function clean(raw) {
    const resetAt = Number(obj(raw).resetAt) || 0;
    const votes = Object.entries(obj(obj(raw).votes))
      .filter(([id, x]) => /^\d+$/.test(id) && x && [1, 0, -1].includes(x.v) && Number(x.at) > resetAt)
      .sort((a, b) => b[1].at - a[1].at || (a[0] < b[0] ? -1 : 1))
      .slice(0, CONFIG.maxVotes);
    return { resetAt, votes: Object.fromEntries(votes) };
  }

  /** key 是正文的指纹：之后换个人原样转发，仍认得出是标过的那篇 */
  function vote(acct, tweet, v, key, now) {
    const fb = clean(acct.radarFeedback);
    fb.votes[String(tweet.id)] = { v, at: now, key, w: wordsOf(tweet).join(' ') };
    acct.radarFeedback = clean(fb);
  }

  /** 撤销一条；撤销「不要」时，同一篇稿子的「不要」一起撤销。留下空记录，云端同步时另一台电脑才知道 */
  function undo(acct, id, now) {
    const fb = clean(acct.radarFeedback);
    const was = fb.votes[id];
    if (!was) return;
    for (const [k, x] of Object.entries(fb.votes)) {
      if (k === String(id) || (was.v < 0 && x.v < 0 && x.key === was.key)) fb.votes[k] = { v: 0, at: now };
    }
    acct.radarFeedback = clean(fb);
  }

  /** 反馈清单：新的在前，不含已撤销的。作者与词都来自记录本身，没有正文 */
  function listOf(votes) {
    return Object.entries(votes).filter(([, x]) => x.v).map(([id, { v, at, w }]) => {
      const words = String(w || '').split(' ').filter(Boolean);
      const author = /^@\w+$/.test(words[0] || '') ? words.shift().slice(1) : '';
      return { id, v, at, author, words, url: `https://x.com/${author || 'i/web'}/status/${id}` };
    }).sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
  }

  function reset(acct, now) {
    acct.radarFeedback = { resetAt: now, votes: {} };
  }

  /** 两台电脑各自点过：同一条以后点的为准；任何一边清空过，清空之前的都不要 */
  function merge(a, b) {
    const x = clean(a);
    const y = clean(b);
    const votes = Object.assign({}, x.votes);
    for (const [id, one] of Object.entries(y.votes)) if (!votes[id] || one.at >= votes[id].at) votes[id] = one;
    return clean({ resetAt: Math.max(x.resetAt, y.resetAt), votes });
  }

  /* ---------- 模型 ---------- */

  const logit = (p) => Math.log(p / (1 - p));

  /** 一个账号的反馈与由它得到的词权重；还不够启用时 weights 为 null */
  function modelOf(acct) {
    const { votes } = clean(acct && acct.radarFeedback);
    const model = { votes, good: 0, bad: 0, active: false, weights: null };
    const seen = new Map();
    for (const { v, w } of Object.values(votes)) {
      if (!v) continue;
      model[v > 0 ? 'good' : 'bad']++;
      for (const word of new Set(String(w || '').split(' ').filter(Boolean))) {
        const n = seen.get(word) || { good: 0, all: 0 };
        n.all++;
        if (v > 0) n.good++;
        seen.set(word, n);
      }
    }
    const total = model.good + model.bad;
    model.active = total >= CONFIG.minTotal && Math.min(model.good, model.bad) >= CONFIG.minEach;
    if (!model.active) return model;
    const base = model.good / total;
    model.weights = new Map();
    for (const [word, n] of seen) {
      if (n.all >= CONFIG.minSeen) model.weights.set(word, logit((n.good + CONFIG.prior * base) / (n.all + CONFIG.prior)) - logit(base));
    }
    return model;
  }

  /** 这条推文按反馈加减多少分，以及影响最大的词 */
  function adjust(model, tweet) {
    if (!model.weights) return { points: 0, words: [] };
    const hits = wordsOf(tweet).filter((w) => model.weights.get(w)).map((w) => [w, model.weights.get(w)])
      .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]) || (a[0] < b[0] ? -1 : 1)).slice(0, CONFIG.topWords);
    const sum = hits.reduce((n, [, x]) => n + x, 0);
    const points = CONFIG.maxPoints * Math.tanh(sum / CONFIG.scale);
    return { points, words: hits.filter(([, x]) => x * points > 0).slice(0, 3).map(([w]) => w) };
  }

  const api = { CONFIG, wordsOf, vote, undo, reset, listOf, merge, modelOf, adjust };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { radarLearn: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
