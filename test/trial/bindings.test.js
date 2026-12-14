import assert from 'node:assert/strict';
import test from 'node:test';
import { assessUse, mergeIndex, refKey } from '../../src/trial/bindings.js';

const x = { trial: 'TA', output: 'graph' };
const y = { source: '__proto__' };
const sha256 = 'a'.repeat(64);
const changed = 'b'.repeat(64);
const origin = { kind: 'coordinator', trial: 'A1' };
const index = [x, y].map(ref => ({ ref, sha256, origin }));
const receipt = { request: { inputs: [{ ref: x }, { ref: y }] }, index, taskSha256: sha256 };
const result = { reporter: 'runner', taskSha256: changed, inputs: [
  { ref: x, sha256, reporter: 'participant' }, { ref: y, sha256: changed },
] };

test('reference keys preserve structural identity and first bindings survive skipped inputs', () => {
  assert.equal(refKey(x), refKey({ output: 'graph', trial: 'TA' }));
  const refs = [{ source: 'a/b/c' }, { trial: 'a/b', output: 'c' }, { trial: 'a', output: 'b/c' }];
  assert.equal(new Set(refs.map(refKey)).size, 3);
  const inherited = mergeIndex([index[0]], [index[1]]);
  assert.deepEqual(mergeIndex(inherited, [{ ...index[0], origin: { ...origin, trial: 'A3' } }]), index);
  assert.throws(() => mergeIndex(inherited, [{ ...index[0], sha256: changed }]), /conflict/i);
});

test('changed bytes cannot credit the original producer, even with another known use', () => {
  const use = assessUse(receipt, result);
  assert.equal(use.inputs, null);
  assert.deepEqual(use.claims, [
    { ref: x, sha256, reporter: 'participant', offered: true, check: 'match' },
    { ref: y, sha256: changed, reporter: 'runner', offered: true, check: 'mismatch' },
  ]);
  assert.deepEqual(use.task, { sha256: changed, reporter: 'runner', check: 'mismatch' });
  assert.equal(index[1].sha256, sha256);
});

test('a missing digest keeps a known link and distinguishes an unused offer', () => {
  const use = assessUse(receipt, { ...result, inputs: [{ ref: x, sha256: null }] });
  assert.deepEqual(use.inputs, [x]);
  assert.equal(use.claims[0].check, 'unknown');
  assert.ok(use.gaps.some(gap => gap.reason === 'unused' && gap.ref.source === y.source));
  assert.ok(use.gaps.some(gap => gap.reason === 'unknown' && gap.ref.trial === x.trial));
});

test('null and unidentified use leave the projection and unused offers uncertain', () => {
  for (const inputs of [null, [result.inputs[0], { ref: null, sha256 }]]) {
    const use = assessUse(receipt, { ...result, inputs, taskSha256: null });
    assert.equal(use.inputs, null);
    assert.equal(use.task.check, 'unknown');
    assert.ok(use.gaps.some(gap => gap.field === 'inputs'));
    assert.ok(!use.gaps.some(gap => gap.reason === 'unused'));
  }
  assert.deepEqual(assessUse(receipt, { ...result, inputs: [] }).inputs, []);
});

test('unoffered references check inherited bindings without adding reported digests', () => {
  const prior = { ...receipt, request: { inputs: [] } };
  const inputs = [{ ref: { source: 'external' }, sha256 }, { ref: x, sha256 }];
  const use = assessUse(prior, { ...result, inputs, taskSha256: sha256 });
  assert.deepEqual(use.inputs, inputs.map(input => input.ref));
  assert.deepEqual(use.claims.map(({ offered, check }) => [offered, check]), [[false, 'unknown'], [false, 'match']]);
  assert.equal(use.task.check, 'match');
  assert.equal(prior.index.length, 2);
  assert.equal(assessUse(prior, result).inputs, null);
});

test('conflicting reports for one unbound reference withhold producer credit', () => {
  const prior = { ...receipt, request: { inputs: [] }, index: [] };
  const inputs = [{ ref: x, sha256 }, { ref: { ...x }, sha256: changed }];
  const use = assessUse(prior, { ...result, inputs });
  assert.equal(use.inputs, null);
  assert.deepEqual(use.claims, inputs.map(input => ({
    ...input, reporter: 'runner', offered: false, check: 'unknown',
  })));
  assert.ok(use.gaps.some(gap => gap.reason === 'conflict' && gap.ref.trial === x.trial));
  assert.deepEqual(prior.index, []);
  const consistent = [inputs[0], { ref: x, sha256: null }, inputs[0]];
  assert.deepEqual(assessUse(prior, { ...result, inputs: consistent }).inputs, [x, x, x]);
});
