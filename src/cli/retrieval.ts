import { mkdirSync, writeFileSync } from 'node:fs';
import { loadQasper, normalize, type Question } from '../corpus.js';
import { EMBED_MODEL, embedDocuments, embedQueries, embedStats } from '../embedding.js';
import { DocCoverage, fillBudget, rank } from '../retrieve.js';
import { bootstrapMean, pairedDiff } from '../stats.js';
import { DESCRIPTIONS, STRATEGIES, buildUnits, type Strategy } from '../strategies.js';

// Retrieval-only run: no LLM, no cost. For every strategy, chunk each paper,
// embed the chunks, retrieve for each of the paper's questions under each
// budget, and measure how much of the annotated evidence the retrieved text
// covers.
//
//   npm run retrieval -- [--papers N] [--budgets 2000,5000] [--strategies fixed,recursive]

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1]! : fallback;
};
const paperLimit = Number(arg('papers', '0'));
const budgets = arg('budgets', '2000,5000').split(',').map(Number);
const strategies = arg('strategies', STRATEGIES.join(',')).split(',') as Strategy[];
const FOUND = 0.8; // "evidence found" = at least 80% of its characters retrieved

const { papers: allPapers, questions: allQuestions, skipped } = loadQasper('data/download/qasper-dev-v0.3.json');
const papers = paperLimit ? allPapers.slice(0, paperLimit) : allPapers;
const paperIds = new Set(papers.map((p) => p.id));
const questions = allQuestions.filter((q) => paperIds.has(q.paperId));
const byPaper = new Map<string, Question[]>();
for (const q of questions) byPaper.set(q.paperId, [...(byPaper.get(q.paperId) ?? []), q]);

console.log(
  `[retrieval] ${papers.length} papers, ${questions.length} questions ` +
    `(skipped: ${skipped.unanswerable} unanswerable, ${skipped.noTextEvidence} with table/figure evidence only), ` +
    `model ${EMBED_MODEL}, budgets ${budgets.join('/')}`
);

const queryVectors = new Map<string, number[]>();
{
  const vs = await embedQueries(questions.map((q) => q.question));
  questions.forEach((q, i) => queryVectors.set(q.id, vs[i]!));
}

type PerQuestion = { id: string; coverage: number; unlocated: number };
const results: Record<string, Record<number, PerQuestion[]>> = {};
const chunkStats: Record<string, unknown> = {};
mkdirSync('results/contexts', { recursive: true });

for (const strategy of strategies) {
  const t0 = Date.now();
  const before = { ...embedStats };
  results[strategy] = Object.fromEntries(budgets.map((b) => [b, [] as PerQuestion[]]));
  const contexts: Record<number, string[]> = Object.fromEntries(budgets.map((b) => [b, [] as string[]]));
  const lengths: number[] = [];
  let altered = 0;
  let embedInputs = 0;

  for (const paper of papers) {
    const qs = byPaper.get(paper.id);
    if (!qs) continue;
    const beforePaper = embedStats.computed + embedStats.cached;
    const units = await buildUnits(strategy, paper.markdown);
    const vectors = await embedDocuments(units.map((u) => u.match));
    embedInputs += embedStats.computed + embedStats.cached - beforePaper;

    const doc = new DocCoverage(paper.markdown);
    const normDoc = normalize(paper.markdown);
    for (const u of new Set(units.map((x) => x.context))) {
      lengths.push(u.length);
      if (!normDoc.includes(normalize(u))) altered++;
    }

    for (const q of qs) {
      const ranked = rank(units, vectors, queryVectors.get(q.id)!);
      for (const b of budgets) {
        const retrieved = fillBudget(ranked, b);
        const { coverage, unlocated } = doc.coverage(q.evidence, retrieved);
        results[strategy]![b]!.push({ id: q.id, coverage, unlocated });
        contexts[b]!.push(JSON.stringify({ id: q.id, contexts: retrieved }));
      }
    }
  }

  for (const b of budgets) writeFileSync(`results/contexts/${strategy}-${b}.jsonl`, contexts[b]!.join('\n') + '\n');
  lengths.sort((a, c) => a - c);
  const pct = (p: number) => lengths[Math.min(lengths.length - 1, Math.floor(p * lengths.length))] ?? 0;
  chunkStats[strategy] = {
    description: DESCRIPTIONS[strategy],
    chunks: lengths.length,
    'median chars': pct(0.5),
    'p90 chars': pct(0.9),
    'max chars': lengths[lengths.length - 1] ?? 0,
    'chunks not verbatim in paper': altered,
    'embedding inputs': embedInputs,
    'newly computed': embedStats.computed - before.computed,
    seconds: Math.round((Date.now() - t0) / 1000),
  };
  console.log(`[${strategy}] done`, chunkStats[strategy]);
}

// ---- summary ----
const baseline: Strategy = strategies.includes('recursive') ? 'recursive' : strategies[0]!;
const summary: Record<string, unknown>[] = [];
for (const b of budgets) {
  const base = results[baseline]![b]!;
  for (const s of strategies) {
    const rows = results[s]![b]!;
    const cov = rows.map((r) => r.coverage);
    const found = rows.map((r) => (r.coverage >= FOUND ? 1 : 0));
    const covCi = bootstrapMean(cov);
    const foundCi = bootstrapMean(found);
    const diff = s === baseline ? null : pairedDiff(found, base.map((r) => (r.coverage >= FOUND ? 1 : 0)));
    summary.push({
      budget: b,
      strategy: s,
      'evidence coverage': `${(covCi.mean * 100).toFixed(1)}% [${(covCi.lo * 100).toFixed(1)}, ${(covCi.hi * 100).toFixed(1)}]`,
      'evidence found (>=80%)': `${(foundCi.mean * 100).toFixed(1)}% [${(foundCi.lo * 100).toFixed(1)}, ${(foundCi.hi * 100).toFixed(1)}]`,
      [`found vs ${baseline} (pts, paired)`]: diff
        ? `${diff.mean >= 0 ? '+' : ''}${(diff.mean * 100).toFixed(1)} [${(diff.lo * 100).toFixed(1)}, ${(diff.hi * 100).toFixed(1)}]`
        : 'baseline',
      unlocated: rows.reduce((n, r) => n + r.unlocated, 0),
    });
  }
}

console.log('\nChunks per strategy:');
console.table(chunkStats);
console.log(`\nRetrieval within each question's paper, ${questions.length} questions. 95% bootstrap intervals.`);
console.table(summary);

const tag = arg('tag', '') ? `-${arg('tag', '')}` : paperLimit ? `-${paperLimit}papers` : '';
writeFileSync(
  `results/retrieval${tag}.json`,
  JSON.stringify({ model: EMBED_MODEL, budgets, papers: papers.length, questions: questions.length, skipped, chunkStats, summary, results }, null, 2)
);
console.log(`\nwrote results/retrieval${tag}.json`);
