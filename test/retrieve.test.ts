import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DocCoverage, fillBudget } from '../src/retrieve.js';

const doc = '# T\n\n## A\n\nAlpha beta gamma.\n\nDelta   epsilon\nzeta.\n';

test('coverage is 1 when the evidence paragraph is retrieved, whitespace aside', () => {
  const d = new DocCoverage(doc);
  assert.equal(d.coverage(['Delta epsilon zeta.'], ['Delta epsilon zeta.']).coverage, 1);
});

test('coverage counts partial overlap by characters', () => {
  const d = new DocCoverage(doc);
  const { coverage } = d.coverage(['Delta epsilon zeta.'], ['Delta']);
  assert.equal(coverage, 'Delta'.length / 'Deltaepsilonzeta.'.length);
});

test('text that is not in the paper is reported as unlocated', () => {
  const d = new DocCoverage(doc);
  assert.deepEqual(d.coverage(['Alpha beta gamma.'], ['not in the paper']), { coverage: 0, unlocated: 1 });
});

test('fillBudget cuts the last unit to fit and skips repeated contexts', () => {
  const units = [
    { match: 'a', context: 'xxxx' },
    { match: 'b', context: 'xxxx' },
    { match: 'c', context: 'yyyyyy' },
  ];
  assert.deepEqual(fillBudget(units, 7), ['xxxx', 'yyy']);
});

import { answerF1, tokenF1 } from '../src/score.js';

test('answer F1 ignores case, punctuation and articles, and keeps the best reference', () => {
  assert.equal(tokenF1('The BLEU score.', 'bleu score'), 1);
  assert.equal(answerF1('No', ['Yes', 'No']), 1);
  assert.ok(Math.abs(tokenF1('multilingual NMT', 'pivoting and multilingual NMT') - 2 * (1 * 0.5) / 1.5) < 1e-9);
});
