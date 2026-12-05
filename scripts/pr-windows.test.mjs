import assert from 'node:assert/strict';
import { test } from 'node:test';
import { identityFor, pullNumber, requireZeroCer, verifyReport } from './pr-windows.mjs';

const repository = 'example/meetily';
const base = 'a'.repeat(40);
const head = 'b'.repeat(40);
const merge = { sha: 'c'.repeat(40), parents: [{ sha: base }, { sha: head }] };
const pull = { number: 7, state: 'open', mergeable: true, base: { ref: 'main', sha: base, repo: { full_name: repository } },
  head: { sha: head }, merge_commit_sha: merge.sha };

test('PR input is an exact positive integer', () => {
  assert.equal(pullNumber('7'), 7);
  for (const value of ['', '0', '-1', '7.5', '1/merge', '1e2', '9007199254740992']) {
    assert.throws(() => pullNumber(value));
  }
});

test('only the two-parent merge of a live main-targeted PR is eligible', () => {
  const result = identityFor(pull, base, merge, 7, repository);
  assert.deepEqual(result, { number: 7, base, head, merge: merge.sha });
  for (const patch of [{ state: 'closed' }, { mergeable: null }, { number: 8 }, { base: { ...pull.base, ref: 'other' } }]) {
    assert.throws(() => identityFor({ ...pull, ...patch }, base, merge, 7, repository));
  }
  for (const parents of [[], [base], [head, base], [base, head, head]]) {
    assert.throws(() => identityFor(pull, base, { ...merge, parents: parents.map(sha => ({ sha })) }, 7, repository));
  }
  assert.throws(() => identityFor(pull, head, merge, 7, repository));
  for (const key of ['base', 'head', 'merge']) {
    assert.throws(() => verifyReport(result, { ...result, [key]: 'd'.repeat(40) }), /moved/);
  }
});

test('manual PR speech evidence proves zero edits on each pinned reference', () => {
  const samples = [['1648', 22], ['1574', 56], ['1559', 37]].map(([sample, referenceCharacters]) =>
    ({ sample, referenceCharacters, edits: 0 }));
  const valid = { samples, maxCerPercent: 0, corpusCerPercent: 0 };
  requireZeroCer(valid);
  for (const patch of [{ samples: [] }, { samples: [samples[0], samples[0], samples[2]] },
    { maxCerPercent: 10 }, { corpusCerPercent: 1 },
    { samples: [{ ...samples[0], edits: 1 }, ...samples.slice(1)] },
    { samples: [{ ...samples[0], referenceCharacters: 1 }, ...samples.slice(1)] }]) {
    assert.throws(() => requireZeroCer({ ...valid, ...patch }));
  }
});
