import { fixedSizeChunk } from './chunkers/fixed-size.js';
import { hierarchicalChunk } from './chunkers/hierarchical.js';
import { recursiveChunk } from './chunkers/recursive.js';
import { semanticChunk } from './chunkers/semantic.js';

// Every strategy turns a paper into retrieval units:
//   match    the text that is embedded and compared with the question
//   context  the text that goes into the prompt if this unit is retrieved
// For most strategies they are the same chunk. Parent-section retrieval
// matches on a paragraph but hands the model the whole section around it.
//
// The chunkers are the book's Chapter 10 code, copied unchanged, run with the
// book's defaults.

export type Unit = { match: string; context: string };

export const STRATEGIES = [
  'fixed',
  'recursive',
  'semantic',
  'semantic-0.6',
  'hier-paragraph',
  'hier-section',
  'hier-parent',
] as const;
export type Strategy = (typeof STRATEGIES)[number];

export const DESCRIPTIONS: Record<Strategy, string> = {
  fixed: 'fixed size, 1,000 chars, 200 overlap',
  recursive: 'recursive, 1,000 chars, 200 overlap',
  semantic: 'semantic, threshold 0.7, max 1,500 chars',
  // 0.6 is the 20th percentile of adjacent-sentence similarity with
  // nomic-embed-text (measured on 60 of the papers), so about one sentence
  // boundary in five becomes a chunk boundary.
  'semantic-0.6': 'semantic, threshold 0.6 (tuned for nomic-embed-text)',
  'hier-paragraph': 'hierarchical, paragraph chunks',
  'hier-section': 'hierarchical, section chunks',
  'hier-parent': 'hierarchical, match paragraph, return its section',
};

export async function buildUnits(strategy: Strategy, markdown: string): Promise<Unit[]> {
  switch (strategy) {
    case 'fixed':
      return fixedSizeChunk(markdown, { chunkSize: 1000, overlap: 200 }).map((c) => same(c.content));
    case 'recursive':
      return recursiveChunk(markdown, { chunkSize: 1000, overlap: 200 }).map((c) => same(c.content));
    case 'semantic':
      return (await semanticChunk(markdown)).map((c) => same(c.content));
    case 'semantic-0.6':
      return (await semanticChunk(markdown, { breakpointThreshold: 0.6 })).map((c) => same(c.content));
    case 'hier-paragraph':
      return hierarchicalChunk(markdown)
        .filter((c) => c.level === 'paragraph')
        .map((c) => same(c.content));
    case 'hier-section':
      return hierarchicalChunk(markdown)
        .filter((c) => c.level === 'section')
        .map((c) => same(c.content));
    case 'hier-parent': {
      const chunks = hierarchicalChunk(markdown);
      const byIndex = new Map(chunks.map((c) => [c.index, c]));
      return chunks
        .filter((c) => c.level === 'paragraph')
        .map((c) => ({ match: c.content, context: byIndex.get(c.parentIndex!)!.content }));
    }
  }
}

const same = (text: string): Unit => ({ match: text, context: text });
