import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hierarchicalChunk } from '../src/chunkers/hierarchical.js';
import { recursiveChunk } from '../src/chunkers/recursive.js';

// Behaviour of the book's Chapter 10 chunkers that the experiment works around.
// The experiment never uses startChar/endChar: it locates each chunk's text in
// the paper instead. These tests record why.

const md = '# Title\n\n## One\n\nFirst paragraph here.\n\nSecond paragraph here.\n\n## Two\n\nThird paragraph.\n';

test('hierarchical chunks all report startChar 0', () => {
  const chunks = hierarchicalChunk(md);
  assert.ok(chunks.length > 2);
  assert.ok(chunks.every((c) => c.startChar === 0));
});

test('recursive chunk offsets do not always point at the chunk text', () => {
  const text = Array.from({ length: 40 }, (_, i) => `Sentence number ${i} is here.`).join('\n\n');
  const chunks = recursiveChunk(text, { chunkSize: 200, overlap: 50 });
  const mismatched = chunks.filter((c) => text.slice(c.startChar, c.endChar).trim() !== c.content);
  assert.ok(mismatched.length > 0, 'expected at least one chunk whose offsets miss its content');
});
