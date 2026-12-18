#!/usr/bin/env node
/*
 * X Creator OS 验收评估脚本（由你本人在本机运行，会调用你自己配置的 OpenAI 兼容 API）：
 *   XCOS_BASE_URL=https://.../v1 XCOS_MODEL=... XCOS_API_KEY=... \
 *     node scripts/xcos-eval.js --confirm-send [--fixture tests/fixtures/xcos-acceptance-set.json] [--out report.json] [--limit 10]
 *
 * 对标注集中的每条样本执行与插件完全相同的流程：本地初筛 → 构造提示词 → 调用 API → Schema 校验 → 本地约束。
 * 统计「推荐行动与人工标注一致」的比例（命中 label.action 或 label.acceptable 都算一致），并逐条列出不一致的样本。
 * 不一致样本必须保留并分析原因，不要通过修改统计口径掩盖问题。API Key 只从环境变量读取，不写入报告或日志。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const ST = require('../src/core/strategy.js');
const CJ = require('../src/core/content-judge.js');
const AB = require('../src/core/ai-brain.js');

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
}

async function main() {
  const fixturePath = path.resolve(arg('--fixture', path.join(__dirname, '..', 'tests', 'fixtures', 'xcos-acceptance-set.json')));
  const outPath = arg('--out', '');
  const limit = Number(arg('--limit', '0')) || 0;
  const baseUrl = String(process.env.XCOS_BASE_URL || '').replace(/\/+$/, '');
  const model = String(process.env.XCOS_MODEL || '');
  const apiKey = String(process.env.XCOS_API_KEY || '');
  const fx = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
  const samples = limit ? fx.samples.slice(0, limit) : fx.samples;

  if (!baseUrl || !model) {
    console.error('请设置环境变量 XCOS_BASE_URL 与 XCOS_MODEL（XCOS_API_KEY 视服务商而定）。');
    process.exit(2);
  }
  if (!process.argv.includes('--confirm-send')) {
    console.error(`将向 ${new URL(baseUrl).host} 发送 ${samples.length} 条样本的正文、公开指标与账号战略摘要（预计 ${samples.length} 次以上请求）。`);
    console.error('确认后请加 --confirm-send 重新运行。');
    process.exit(2);
  }
  if (fx.labelStatus && /DRAFT/i.test(fx.labelStatus) && !fx.reviewedBy) {
    console.warn('注意：标注集仍是草稿（未人工复核），一致率只能作为参考，不能作为验收结论。\n');
  }

  const now = Date.now();
  const strategy = ST.strategyFromPreset(fx.preset || 'archasset', fx.account, now).value;
  const limiter = AB.createLimiter(2);
  const results = [];

  await Promise.all(samples.map((s) => limiter.run(async () => {
    const facts = Object.assign({}, s.facts, {
      createdAt: Number.isFinite(s.facts.ageHours) ? now - s.facts.ageHours * 3600000 : null,
      url: `https://x.com/${s.facts.authorHandle}/status/${s.facts.id}`,
    });
    const screen = CJ.localScreen(facts, strategy, { now });
    const { messages } = CJ.buildEvaluationMessages(facts, strategy, screen, { now });
    const row = { id: s.id, categories: s.categories, expected: s.label.action, acceptable: s.label.acceptable || [], localLevel: screen.level };
    try {
      const out = await AB.runChatCompletion({ baseUrl, apiKey, model, messages, temperature: 0.2, jsonMode: true, timeoutMs: 60000, maxRetries: 1, maxTokens: 1800 });
      const parsed = CJ.parseAiOutput(out.text);
      if (!parsed.ok) {
        Object.assign(row, { status: 'invalid_output', errors: parsed.errors });
      } else {
        const ev = CJ.finalizeEvaluation(parsed.value, { facts, strategy, screen, now, model: out.model || model });
        const ok = ev.recommendedAction === s.label.action || (s.label.acceptable || []).includes(ev.recommendedAction);
        Object.assign(row, {
          status: ok ? 'agree' : 'disagree',
          action: ev.recommendedAction,
          aiAction: ev.aiRecommendedAction,
          score: ev.overallScore,
          tier: ev.tier,
          relevance: ev.dimensionScores.relevance.score,
          confidence: ev.confidence,
          needsHumanJudgment: ev.needsHumanJudgment,
          reasons: ev.reasons,
          adjustments: ev.adjustments,
        });
      }
    } catch (e) {
      Object.assign(row, { status: 'request_failed', error: (e && e.message) || String(e), code: e && e.code });
    }
    results.push(row);
    process.stdout.write(`${row.id} ${row.status}${row.action ? ` ${row.action} (期望 ${row.expected})` : ''}\n`);
  })));

  results.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  const evaluated = results.filter((r) => r.status === 'agree' || r.status === 'disagree');
  const agree = evaluated.filter((r) => r.status === 'agree').length;
  const summary = {
    fixture: path.basename(fixturePath),
    labelStatus: fx.reviewedBy ? `reviewed by ${fx.reviewedBy}` : 'DRAFT（未人工复核）',
    model,
    total: results.length,
    evaluated: evaluated.length,
    agree,
    agreement: evaluated.length ? agree / evaluated.length : null,
    invalidOutput: results.filter((r) => r.status === 'invalid_output').length,
    requestFailed: results.filter((r) => r.status === 'request_failed').length,
    target: 0.8,
  };
  console.log('\n', JSON.stringify(summary, null, 2));
  const mismatches = results.filter((r) => r.status !== 'agree');
  if (mismatches.length) {
    console.log('\n不一致或失败的样本（保留，逐条分析原因）：');
    for (const r of mismatches) console.log(`- ${r.id} [${r.categories.join('/')}] 期望 ${r.expected} → ${r.action || r.status}${r.score != null ? `（${r.score} 分，相关性 ${r.relevance}）` : ''}${r.errors ? ` ${r.errors.join('；')}` : ''}${r.error ? ` ${r.error}` : ''}`);
  }
  if (outPath) {
    fs.writeFileSync(path.resolve(outPath), JSON.stringify({ summary, results }, null, 2));
    console.log(`\n报告已写入 ${outPath}`);
  }
}

main().catch((e) => {
  console.error((e && e.message) || e);
  process.exit(1);
});
