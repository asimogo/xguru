'use strict';
/*
 * 验收标注集的离线检查（不调用 AI）：
 * 1. 标注集结构与覆盖范围（任务书第 21 节）；
 * 2. 本地初筛对每条样本的预期（中文关键词、简繁、风险识别）；
 * 3. 本地约束兜底：即使 AI 给出最不利的输出，高流量无关 / 垃圾互推也拿不到高分。
 * AI 行动一致率需要真实模型，由 scripts/xcos-eval.js 在本机运行。
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const ST = require('../src/core/strategy.js');
const CJ = require('../src/core/content-judge.js');
const FX = require('./fixtures/xcos-acceptance-set.json');

const NOW = Date.UTC(2026, 11, 19, 8, 0, 0);
const STRATEGY = ST.strategyFromPreset(FX.preset, FX.account, NOW).value;

function factsOf(sample) {
  return Object.assign({}, sample.facts, { createdAt: NOW - sample.facts.ageHours * 3600000 });
}

function aiWith(scores, action) {
  const dims = {};
  for (const k of CJ.DIMENSION_KEYS) dims[k] = { score: scores[k], reason: '模拟' };
  return CJ.validateAiOutput({
    topicCategory: '模拟', relevanceLevel: 'core', matchedTracks: [], dimensionScores: dims,
    recommendedAction: action, alternativeActions: [], reasons: ['模拟 AI 输出'], originalAngles: [],
    contentPotential: 'none', researchAuthor: false, followUpTopic: null, evidence: [], missingInformation: [], risks: [],
    requiresFactCheck: false, confidence: 0.9, needsHumanJudgment: false,
  }).value;
}

test('标注集：40 条、覆盖任务书要求的全部类型、标签合法且标明草稿状态', () => {
  assert.equal(FX.samples.length, 40);
  assert.match(FX.labelStatus, /DRAFT/);
  const cats = new Set(FX.samples.flatMap((s) => s.categories));
  for (const c of ['简体中文', '繁体中文', '中英混合', '英文', '不含显式关键词但语义相关', '含关键词但实际无关', '高流量低相关', '低流量高价值', '回复', '引用帖', '垃圾广告', '互推内容', '事实存疑', '高质量原创专业内容']) {
    assert.ok(cats.has(c), `缺少类型：${c}`);
  }
  const ids = new Set();
  for (const s of FX.samples) {
    assert.ok(!ids.has(s.id), `重复 id ${s.id}`);
    ids.add(s.id);
    assert.ok(CJ.ACTIONS.includes(s.label.action), `${s.id} 标签非法`);
    for (const a of s.label.acceptable || []) assert.ok(CJ.ACTIONS.includes(a), `${s.id} 备选标签非法`);
    assert.ok(s.label.note, `${s.id} 缺少标注理由`);
    assert.match(s.facts.authorHandle, /^(author_|thread_owner_|quoted_)/, '样本作者必须是虚构账号');
  }
});

test('标注集：本地初筛结果符合每条样本的预期', () => {
  for (const s of FX.samples) {
    const sc = CJ.localScreen(factsOf(s), STRATEGY, { now: NOW });
    const e = s.expectLocal || {};
    if (e.level) assert.equal(sc.level, e.level, `${s.id} 初筛级别`);
    for (const t of e.tracks || []) assert.ok(sc.matchedTracks.some((x) => x.name === t), `${s.id} 应命中赛道 ${t}`);
    for (const f of e.flags || []) assert.ok(sc.flags.some((x) => x.id === f), `${s.id} 应有标记 ${f}`);
  }
});

test('兜底：高流量低相关样本即使 AI 给出「相关性低、传播满分、优先回复」，也只能得到跳过档', () => {
  const samples = FX.samples.filter((s) => s.categories.includes('高流量低相关') && s.label.action === 'SKIP');
  assert.ok(samples.length >= 4);
  for (const s of samples) {
    const f = factsOf(s);
    const screen = CJ.localScreen(f, STRATEGY, { now: NOW });
    const ev = CJ.finalizeEvaluation(aiWith({ relevance: 20, audience: 80, originality: 80, propagation: 100, timing: 100 }, 'PRIORITY_REPLY'), { facts: f, strategy: STRATEGY, screen, now: NOW });
    assert.ok(ev.overallScore <= 39, `${s.id} 得分 ${ev.overallScore}`);
    assert.ok(['SKIP', 'OBSERVE'].includes(ev.recommendedAction), `${s.id} 行动 ${ev.recommendedAction}`);
  }
});

test('兜底：垃圾广告与互推样本即使 AI 全部打高分，也封顶 30 并建议跳过', () => {
  const samples = FX.samples.filter((s) => (s.expectLocal || {}).level === 'risk');
  assert.ok(samples.length >= 5);
  for (const s of samples) {
    const f = factsOf(s);
    const screen = CJ.localScreen(f, STRATEGY, { now: NOW });
    const ev = CJ.finalizeEvaluation(aiWith({ relevance: 95, audience: 95, originality: 95, propagation: 95, timing: 95 }, 'PRIORITY_REPLY'), { facts: f, strategy: STRATEGY, screen, now: NOW });
    assert.ok(ev.overallScore <= 30, `${s.id} 得分 ${ev.overallScore}`);
    assert.equal(ev.recommendedAction, 'SKIP', s.id);
  }
});

test('兜底：低流量高价值样本在 AI 认可其专业价值时可以进入高价值档', () => {
  const samples = FX.samples.filter((s) => s.categories.includes('低流量高价值'));
  assert.ok(samples.length >= 3);
  for (const s of samples) {
    const f = factsOf(s);
    const screen = CJ.localScreen(f, STRATEGY, { now: NOW });
    const ev = CJ.finalizeEvaluation(aiWith({ relevance: 95, audience: 90, originality: 92, propagation: 15, timing: 90 }, 'PRIORITY_REPLY'), { facts: f, strategy: STRATEGY, screen, now: NOW });
    assert.equal(ev.tier, 'high', `${s.id} 得分 ${ev.overallScore}`);
    assert.equal(ev.recommendedAction, 'PRIORITY_REPLY', s.id);
  }
});
