import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { loadQasper } from '../corpus.js';
import { answerF1 } from '../score.js';
import { bootstrapMean, pairedDiff } from '../stats.js';

// End-to-end check on a fixed sample of questions: give the model the text
// each strategy retrieved, ask for a short answer, score it with QASPER's
// answer F1. This step spends money; retrieval does not.
//
//   npm run answer -- --strategies fixed,recursive --budget 5000 --sample 100
//
// Needs LLM_API_KEY (and optionally LLM_BASE_URL, LLM_MODEL) in .env. Answers
// are cached in results/answers/, so a rerun only pays for what is missing.

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1]! : fallback;
};
const strategies = arg('strategies', 'fixed,recursive,semantic,hier-paragraph').split(',');
const budget = Number(arg('budget', '5000'));
const sampleSize = Number(arg('sample', '100'));
const baseUrl = (process.env.LLM_BASE_URL ?? 'https://api.deepseek.com').replace(/\/+$/, '');
const apiKey = process.env.LLM_API_KEY;
const model = process.env.LLM_MODEL ?? 'deepseek-flash';
if (!apiKey) throw new Error('Set LLM_API_KEY in .env');

const { questions } = loadQasper('data/download/qasper-dev-v0.3.json');

// Fixed sample: every k-th question, so it spreads across papers and is the
// same on every run.
const step = questions.length / sampleSize;
const sample = Array.from({ length: sampleSize }, (_, i) => questions[Math.floor(i * step)]!);

const SYSTEM =
  'You answer questions about a research paper using only the excerpts provided. ' +
  'Reply with the answer only, as short as possible: a phrase copied from the excerpts when one fits, ' +
  'or "Yes" or "No" for yes/no questions. If the excerpts do not contain the answer, reply "Unanswerable".';

async function ask(question: string, contexts: string[]) {
  const user =
    contexts.map((c, i) => `Excerpt ${i + 1}:\n${c}`).join('\n\n') + `\n\nQuestion: ${question}\nAnswer:`;
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 100,
        ...(baseUrl.includes('deepseek') ? { thinking: { type: 'disabled' } } : {}),
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: user },
        ],
      }),
    });
    if (res.ok) {
      const body = (await res.json()) as {
        choices: { message: { content: string } }[];
        usage: { prompt_tokens: number; completion_tokens: number };
      };
      return { answer: body.choices[0]!.message.content.trim(), usage: body.usage };
    }
    if (attempt >= 4 || res.status < 500) throw new Error(`LLM HTTP ${res.status}: ${await res.text()}`);
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
}

type Row = { id: string; answer: string; f1: number; promptTokens: number; completionTokens: number };
const scores: Record<string, number[]> = {};
const summary: Record<string, unknown>[] = [];

for (const strategy of strategies) {
  const ctxFile = `results/contexts/${strategy}-${budget}.jsonl`;
  const contexts = new Map(
    readFileSync(ctxFile, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { id: string; contexts: string[] })
      .map((x) => [x.id, x.contexts])
  );
  const outFile = `results/answers/${strategy}-${budget}-${sampleSize}.json`;
  const done = new Map<string, Row>(
    existsSync(outFile) ? (JSON.parse(readFileSync(outFile, 'utf8')) as Row[]).map((r) => [r.id, r]) : []
  );

  const todo = sample.filter((q) => !done.has(q.id));
  // four requests at a time
  for (let i = 0; i < todo.length; i += 4) {
    await Promise.all(
      todo.slice(i, i + 4).map(async (q) => {
        const { answer, usage } = await ask(q.question, contexts.get(q.id)!);
        done.set(q.id, {
          id: q.id,
          answer,
          f1: answerF1(answer, q.answers.map((a) => a.text)),
          promptTokens: usage.prompt_tokens,
          completionTokens: usage.completion_tokens,
        });
      })
    );
    writeFileSync(outFile, JSON.stringify([...done.values()], null, 2));
  }

  const rows = sample.map((q) => done.get(q.id)!);
  scores[strategy] = rows.map((r) => r.f1);
  const ci = bootstrapMean(scores[strategy]!);
  summary.push({
    strategy,
    'answer F1': `${ci.mean.toFixed(3)} [${ci.lo.toFixed(3)}, ${ci.hi.toFixed(3)}]`,
    'prompt tokens': rows.reduce((n, r) => n + r.promptTokens, 0),
    'completion tokens': rows.reduce((n, r) => n + r.completionTokens, 0),
  });
  console.log(`[${strategy}] answered ${rows.length} (${todo.length} new)`);
}

const base = strategies.includes('recursive') ? 'recursive' : strategies[0]!;
for (const row of summary) {
  const s = row.strategy as string;
  if (s === base) {
    row[`F1 vs ${base} (paired)`] = 'baseline';
    continue;
  }
  const d = pairedDiff(scores[s]!, scores[base]!);
  row[`F1 vs ${base} (paired)`] = `${d.mean >= 0 ? '+' : ''}${d.mean.toFixed(3)} [${d.lo.toFixed(3)}, ${d.hi.toFixed(3)}]`;
}
console.log(`\nAnswer F1 on ${sampleSize} questions, budget ${budget} chars, model ${model}. 95% bootstrap intervals.`);
console.table(summary);
writeFileSync(`results/answers-${budget}-${sampleSize}.json`, JSON.stringify({ model, budget, sampleSize, summary }, null, 2));
