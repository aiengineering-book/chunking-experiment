import { cosineSimilarity } from './similarity.js';
import type { Unit } from './strategies.js';

// Retrieval under a fixed budget, and how much of the evidence it covered.
//
// Budget: units are taken in order of similarity, and their context text is
// added until the budget (in characters) is used up. The unit that crosses the
// limit is cut to fit. Every strategy therefore hands the model the same amount
// of text, so large chunks cannot win by carrying more of the paper. Overlap
// between retrieved chunks counts against the budget, as it would in a prompt.
//
// Coverage: positions are compared on the paper's text with all whitespace
// removed. Chunkers trim and re-join text differently (the semantic chunker
// joins sentences with single spaces), and removing whitespace lets one
// coordinate system serve all of them.

export function rank(units: Unit[], vectors: number[][], query: number[]): Unit[] {
  return units
    .map((u, i) => ({ u, s: cosineSimilarity(vectors[i]!, query) }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.u);
}

export function fillBudget(ranked: Unit[], budget: number): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  let used = 0;
  for (const u of ranked) {
    if (used >= budget) break;
    if (seen.has(u.context)) continue; // several paragraphs can share a parent section
    seen.add(u.context);
    const text = u.context.slice(0, budget - used);
    out.push(text);
    used += text.length;
  }
  return out;
}

const squeeze = (s: string) => s.replace(/\s+/g, '');

export class DocCoverage {
  private readonly s: string;
  constructor(markdown: string) {
    this.s = squeeze(markdown);
  }

  /** [start, end) of `text` in the squeezed paper, or null if it is not a substring. */
  locate(text: string): [number, number] | null {
    const t = squeeze(text);
    if (!t) return null;
    const at = this.s.indexOf(t);
    return at < 0 ? null : [at, at + t.length];
  }

  /**
   * Share of the evidence characters that fall inside the retrieved texts.
   * `unlocated` counts retrieved texts that could not be placed in the paper.
   */
  coverage(evidence: string[], retrieved: string[]): { coverage: number; unlocated: number } {
    const covered = new Uint8Array(this.s.length);
    let unlocated = 0;
    for (const r of retrieved) {
      const span = this.locate(r);
      if (!span) {
        unlocated++;
        continue;
      }
      covered.fill(1, span[0], span[1]);
    }
    let total = 0;
    let hit = 0;
    for (const e of evidence) {
      const span = this.locate(e);
      if (!span) continue;
      total += span[1] - span[0];
      for (let i = span[0]; i < span[1]; i++) hit += covered[i]!;
    }
    return { coverage: total ? hit / total : 0, unlocated };
  }
}
