import { readFileSync, writeFileSync } from 'node:fs';
import { loadQasper } from '../corpus.js';
import { bootstrapMean, pairedDiff } from '../stats.js';

// A second retrieval metric that does not depend on paragraph boundaries.
//
// QASPER marks evidence as whole paragraphs, so "evidence coverage" may favour
// chunkers whose chunks are paragraphs. For extractive questions there is a
// check that ignores paragraphs: does the retrieved text contain an
// annotator's answer span, word for word (case and whitespace aside)?
//
//   npm run span-check -- [--budgets 2000,5000]

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1]! : fallback;
};
const budgets = arg('budgets', '2000,5000').split(',').map(Number);
const strategies = JSON.parse(readFileSync('results/retrieval.json', 'utf8')).summary
  .map((r: { strategy: string }) => r.strategy)
  .filter((s: string, i: number, a: string[]) => a.indexOf(s) === i) as string[];

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const { questions } = loadQasper('data/download/qasper-dev-v0.3.json');
// Spans of a single character or a citation marker ("BIBREF19") match too
// easily to mean anything, so they are left out.
const spansOf = new Map(
  questions.map((q) => [
    q.id,
    q.answers
      .filter((a) => a.type === 'extractive')
      .map((a) => norm(a.text))
      .filter((s) => s.length >= 3 && !/^(bibref|tabref|figref)\d+$/.test(s)),
  ])
);
const extractive = questions.filter((q) => spansOf.get(q.id)!.length > 0).map((q) => q.id);

const rows: Record<string, unknown>[] = [];
for (const b of budgets) {
  const hits: Record<string, number[]> = {};
  for (const s of strategies) {
    const ctx = new Map(
      readFileSync(`results/contexts/${s}-${b}.jsonl`, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as { id: string; contexts: string[] })
        .map((x) => [x.id, norm(x.contexts.join(' '))])
    );
    // A span counts if any annotator's span appears in the retrieved text.
    hits[s] = extractive.map((id) => (spansOf.get(id)!.some((span) => ctx.get(id)!.includes(span)) ? 1 : 0));
  }
  for (const s of strategies) {
    const ci = bootstrapMean(hits[s]!);
    const d = s === 'recursive' ? null : pairedDiff(hits[s]!, hits.recursive!);
    rows.push({
      budget: b,
      strategy: s,
      'answer span retrieved': `${(ci.mean * 100).toFixed(1)}% [${(ci.lo * 100).toFixed(1)}, ${(ci.hi * 100).toFixed(1)}]`,
      'vs recursive (pts, paired)': d
        ? `${d.mean >= 0 ? '+' : ''}${(d.mean * 100).toFixed(1)} [${(d.lo * 100).toFixed(1)}, ${(d.hi * 100).toFixed(1)}]`
        : 'baseline',
    });
  }
}
console.log(`Answer span found in the retrieved text, ${extractive.length} extractive questions. 95% bootstrap intervals.`);
console.table(rows);
writeFileSync('results/span-check.json', JSON.stringify({ questions: extractive.length, rows }, null, 2));
