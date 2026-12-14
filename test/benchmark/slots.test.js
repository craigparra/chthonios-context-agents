import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { inventory } from '../../src/benchmark/slots.js';
import { compareSettings } from '../../src/benchmark/controls.js';
import { evidence } from '../../src/benchmark/evidence.js';
import { define as defineCard } from '../../src/scorecard/card.js';
import { historyOf } from '../../src/trial/history.js';
import { prepare } from '../../src/trial/prepare.js';
import { jsonBytes } from '../../src/trial/storage.js';
import {
  assessAttempt, captureAttempt, caseFiles, extendReview, observeAttempt, registered, writeEvidence,
} from './fixtures.js';

const historyAt = file => historyOf(fs.readFileSync(file));

async function preparation(benchmark, number = 1, review = benchmark.review, changes = {}) {
  const { file, study, design } = benchmark;
  const slot = study.slots[number - 1];
  const request = file('request-' + number + '.json');
  fs.writeFileSync(request, jsonBytes({ ...slot.request, at: design.at, ...changes }));
  const options = { review, request, out: file('prep-' + number), files: caseFiles(benchmark, slot.caseId) };
  return { options, receipt: await prepare(options) };
}

async function attempt(benchmark, { changes, result, values, review } = {}) {
  const { options, receipt } = await preparation(benchmark, 1, review, changes);
  const run = await captureAttempt(benchmark, options, receipt, result);
  const checked = await observeAttempt(benchmark, run, values);
  return { run, checked, trial: receipt.request.trial };
}

async function report(benchmark, review, runs = [], issued = []) {
  const accepted = await historyAt(review);
  const file = writeEvidence(benchmark, 'evidence', runs.map(run => run.out), issued.map(item => item.dir));
  return inventory(accepted, benchmark.study, await evidence(accepted, benchmark.study, file));
}

test('a later assessment cannot replace the omitted primary', async t => {
  const benchmark = await registered(t);
  const { study } = benchmark;
  const { run, checked, trial } = await attempt(benchmark);
  const first = await assessAttempt(benchmark, checked, trial, { id: 'first', run: run.out });
  const second = await assessAttempt(benchmark, first.review, trial, { id: 'second', run: run.out });
  const accepted = await historyAt(second.review);
  const laterOnly = await evidence(accepted, study, writeEvidence(benchmark, 'later', [run.out], [second.dir]));
  const [slot] = inventory(accepted, study, laterOnly).slots;
  assert.equal(slot.primary.id, 'first');
  assert.equal(slot.primary.verified, false);
  assert.equal(slot.primary.digest, first.assessment.digest);
  assert.equal(slot.primary.summary, null);
  assert.equal(slot.otherFindings[0].id, 'second');
  assert.equal(slot.otherFindings[0].summary, 'met');
  assert.equal(slot.eligible, false);
});

test('correct start order cannot cure a premature preparation', async t => {
  const benchmark = await registered(t);
  const { study } = benchmark;
  const { options, receipt } = await preparation(benchmark, 2);
  const { run } = await attempt(benchmark);
  const next = await captureAttempt(benchmark, { ...options, review: run.review }, receipt);
  const checked = await observeAttempt(benchmark, next);
  const issued = await assessAttempt(benchmark, checked, receipt.request.trial, { run: next.out });
  const inOrder = await historyAt(issued.review);
  const staleReceipt = await evidence(inOrder, study, writeEvidence(benchmark, 'stale', [next.out], [issued.dir]));
  const slot = inventory(inOrder, study, staleReceipt).slots[1];
  assert.ok(slot.reasons.includes('preparation-before-required-finish'));
  assert.equal(slot.eligible, false);
});

test('unknown optional conditions remain visible', async t => {
  const benchmark = await registered(t, { changeDesign({ baseline }) {
    delete baseline.settings.persona;
    delete baseline.settings.tools;
  } });
  const [a, b] = benchmark.study.slots;
  const { run } = await attempt(benchmark, { result: { settings: { ...a.request.settings, persona: 'reader', tools: [] } } });
  const { options, receipt } = await preparation(benchmark, 2, run.review);
  const next = await captureAttempt(benchmark, options, receipt, { settings: { ...b.request.settings, tools: [] } });
  const { slots: [left, absentPersona] } = await report(benchmark, next.review, [run, next]);
  assert.deepEqual(left.controls.gaps, []);
  assert.deepEqual(absentPersona.controls.gaps, ['persona']);
  assert.deepEqual(compareSettings(left, absentPersona).gaps, ['persona']);
  assert.deepEqual(compareSettings(left, absentPersona).reasons, []);
  const namedPersona = left;
  const inapplicablePersona = structuredClone(absentPersona);
  inapplicablePersona.controls.reported.settings.persona = { applicable: false };
  assert.ok(compareSettings(inapplicablePersona, namedPersona).reasons.length);
  const absent = absentPersona.controls.reported.settings;
  absent.persona = null;
  assert.deepEqual(compareSettings(left, absentPersona).gaps, ['persona']);
  absent.persona = 'reader';
  assert.deepEqual(compareSettings(left, absentPersona), { differences: [], gaps: [], reasons: [] });
  absent.tools = [{ name: 'reader', version: '2' }];
  const changed = compareSettings(left, absentPersona);
  assert.deepEqual(changed.differences.map(row => row.field), ['tools']);
  assert.ok(changed.reasons.length);
});

async function assessed(benchmark, options) {
  const { run, checked, trial } = await attempt(benchmark, options);
  const issued = await assessAttempt(benchmark, checked, trial, { id: 'first', run: run.out });
  const [slot] = (await report(benchmark, issued.review, [run], [issued])).slots;
  return { slot, run, issued };
}

test('following a substituted request exactly cannot satisfy the frozen comparison', async t => {
  const benchmark = await registered(t);
  const settings = { ...benchmark.study.slots[0].request.settings, seed: 12 };
  const { slot } = await assessed(benchmark, { changes: { settings, instructions: ['Check a different field.'] } });
  const { expected, prepared, reported } = slot.controls;
  assert.equal(expected.settings.seed, 44);
  assert.equal(prepared.settings.seed, 12);
  assert.deepEqual(reported.settings, prepared.settings);
  assert.notEqual(expected.taskSha256, prepared.taskSha256);
  assert.equal(prepared.taskSha256, reported.taskSha256);
  assert.equal(slot.primary.summary, 'met');
  assert.equal(slot.eligible, false);
});

for (const [description, change, field] of [
  ['unused inputs', () => ({ inputs: [] }), 'inputRefs'],
  ['unknown use', () => ({ inputs: null }), 'inputRefs'],
  ['unknown bytes', inputs => ({ inputs: [{ ...inputs[0], sha256: null }, inputs[1]] }), 'inputSha256[0]'],
  ['different bytes', inputs => ({ inputs: [{ ...inputs[0], sha256: '0'.repeat(64) }, inputs[1]] }), 'inputSha256[0]'],
  ['reordered inputs', inputs => ({ inputs: inputs.reverse() }), 'inputRefs'],
  ['changed task', () => ({ taskSha256: '0'.repeat(64) }), 'taskSha256'],
  ['changed actor', () => ({ actor: 'architect' }), 'actor'],
  ['changed build', (_, settings) => ({ settings: { ...settings, modelRevision: '2' } }), 'modelRevision'],
  ['same alias with unknown build', (_, settings) => ({ settings: { ...settings, modelRevision: null } }), 'modelRevision'],
]) {
  test('reported ' + description + ' blocks an otherwise passing attempt', async t => {
    const benchmark = await registered(t);
    const { inputs, settings } = benchmark.study.slots[0].request;
    const result = change(inputs.map(({ ref, sha256 }) => ({ ref, sha256 })), settings);
    const { slot } = await assessed(benchmark, { result });
    assert.equal(slot.primary.summary, 'met');
    assert.equal(slot.eligible, false);
    assert.ok(slot.controls.differences.some(row => row.field === field) || slot.controls.gaps.includes(field));
    assert.ok(slot.controls.reasons.length);
  });
}

test('actual start authority and intervening withdrawals stay separate', async t => {
  const benchmark = await registered(t);
  const at = '2026-12-15T01:02:00Z';
  const measurements = [{ measure: 'cost', value: 0, unit: 'AUD', source: 'harness' }];
  const result = { startedAt: at, finishedAt: at, measurements };
  const { run, issued } = await assessed(benchmark, { result, values: [1, 0] });
  const review = await extendReview(benchmark, issued.review, 'paused', [
    { id: 'pause', kind: 'withdraw', actor: 'board', target: 'G1' },
  ]);
  const [slot, pending] = (await report(benchmark, review, [run], [issued])).slots;
  assert.equal(slot.eligible, true);
  assert.equal(slot.primary.summary, 'missed');
  assert.equal(slot.authority.actual.status, 'within');
  assert.equal(slot.authority.current.status, 'outside');
  assert.equal(slot.authority.withdrawals[0].id, 'pause');
  assert.equal(slot.controls.differences.find(row => row.field === 'startedAt').right, at);
  assert.deepEqual(slot.measurements, measurements);
  assert.deepEqual(slot.outputs, run.execution.outputs);
  assert.equal(pending.state, 'unstarted');
  assert.equal(pending.authority.actual, null);
  assert.equal(pending.controls.prepared, null);
  assert.equal(pending.controls.expected.actor, 'analyst');
  assert.ok(pending.controls.gaps.includes('run'));
  assert.equal(pending.primary, null);
});

test('an expired grant at capture prevents eligibility', async t => {
  const benchmark = await registered(t);
  const at = '2026-12-16T00:00:00Z';
  const { slot } = await assessed(benchmark, { result: { startedAt: at, finishedAt: at } });
  assert.equal(slot.authority.actual.status, 'outside');
  assert.ok(slot.authority.actual.reasons.includes('Grant G1 expired'));
  assert.equal(slot.eligible, false);
});

test('a direct preparation before registration cannot support comparison', async t => {
  const benchmark = await registered(t);
  const { options, receipt } = await preparation(benchmark, 1, benchmark.paths.review);
  const run = await captureAttempt(benchmark, { ...options, review: benchmark.review }, receipt);
  const checked = await observeAttempt(benchmark, run);
  const issued = await assessAttempt(benchmark, checked, receipt.request.trial, { run: run.out });
  const [slot] = (await report(benchmark, issued.review, [run], [issued])).slots;
  assert.ok(slot.reasons.includes('preparation-before-registration'));
  assert.equal(slot.eligible, false);
});

test('a favourable assessment does not cure execution failure', async t => {
  const benchmark = await registered(t);
  const { slot, issued } = await assessed(benchmark, { result: { result: 'failure' } });
  assert.equal(slot.state, 'failed');
  assert.equal(slot.primary.summary, 'met');
  assert.equal(slot.eligible, false);
  const [omitted] = (await report(benchmark, issued.review)).slots;
  assert.equal(omitted.state, 'failed');
  assert.equal(omitted.availability.run, false);
  assert.equal(omitted.execution, null);
  assert.equal(omitted.primary.id, 'first');
});

test('wrong commissions, overlapping extra attempts and prior exposure survive missing files', async t => {
  const benchmark = await registered(t);
  const [one, two, , , held] = benchmark.study.slots;
  const start = ({ request }) => ({
    kind: 'start', id: request.trial, actor: request.actor, commission: request.commission,
    inputs: request.inputs.map(input => input.ref),
  });
  const review = await extendReview(benchmark, benchmark.review, 'irregular', [
    { ...start(held), id: 'rehearsal' },
    { ...start(one), commission: held.request.commission },
    { kind: 'finish', actor: 'analyst', id: 'end', trial: one.request.trial, result: 'success', outputs: ['answer'] },
    start(two), start(held),
  ]);
  const { slots, extra, exposure } = await report(benchmark, review);
  assert.equal(extra[0].start.id, 'rehearsal');
  assert.equal(slots[0].state, 'completed');
  assert.equal(slots[0].start.commission, held.request.commission);
  assert.equal(slots[0].commission, one.request.commission);
  assert.ok(slots[0].reasons.some(reason => /different commission/.test(reason)));
  assert.equal(slots[1].state, 'unfinished');
  assert.ok(slots[1].reasons.some(reason => /overlaps/.test(reason)));
  assert.equal(slots[4].authority.consumed, 3);
  assert.equal(slots[4].authority.remaining, 1);
  assert.deepEqual(exposure.compromised, [5]);
  assert.ok(slots[4].reasons.includes('compromised-family'));
});

test('malformed methods and an earlier alternate revision never select the primary', async t => {
  const benchmark = await registered(t);
  const { file, paths, study } = benchmark;
  const { run, checked, trial } = await attempt(benchmark);
  const malformed = await extendReview(benchmark, checked, 'malformed', [{
    ...benchmark.snapshot.history.byId.get('B24'), pos: 12, id: 'bad', target: trial,
    method: 'scorecard/1/' + study.card.digest + '/' + 'a'.repeat(64) + '\n',
  }]);
  const card = file('revision');
  await defineCard({ review: malformed, definition: file('definition.json'), from: paths.card, out: card });
  const other = await assessAttempt(benchmark, malformed, trial, { id: 'alternate', card, run: run.out });
  const first = await assessAttempt(benchmark, other.review, trial, { id: 'first', run: run.out });
  const [slot] = (await report(benchmark, first.review, [run], [first, other])).slots;
  assert.equal(slot.primary.id, 'first');
  assert.equal(slot.eligible, true);
  assert.deepEqual(slot.otherFindings.map(item => item.id), ['bad', 'alternate']);
  assert.equal(slot.otherFindings[1].card, other.assessment.card.digest);
  assert.equal(slot.otherFindings[1].verified, true);
});

for (const [reason, changes] of [
  ['wrong-assessor', { actor: 'architect' }],
  ['retrospective-assessment', { through: 9 }],
  ['missing-assessment-execution', { run: undefined }],
]) {
  test(reason + ' stays unresolved after a favourable reassessment', async t => {
    const benchmark = await registered(t);
    const { run, checked, trial } = await attempt(benchmark);
    const first = await assessAttempt(benchmark, checked, trial, { id: 'first', run: run.out, ...changes });
    const second = await assessAttempt(benchmark, first.review, trial, { id: 'second', run: run.out });
    const [slot] = (await report(benchmark, second.review, [run], [first, second])).slots;
    assert.equal(slot.primary.id, 'first');
    assert.equal(slot.primary.verified, true);
    for (const key of ['issue', 'evidence', 'criteria', 'overlaps', 'prediction']) {
      assert.deepEqual(slot.primary[key], first.assessment[key]);
    }
    assert.equal(slot.otherFindings[0].summary, 'met');
    assert.equal(slot.eligible, false);
    assert.ok(slot.reasons.includes(reason));
  });
}

test('unknown and contested summaries are unresolved', async t => {
  const benchmark = await registered(t);
  const { run, checked, trial } = await attempt(benchmark, { values: [0] });
  const first = await assessAttempt(benchmark, checked, trial, { id: 'unknown', run: run.out });
  const [unknown] = (await report(benchmark, first.review, [run], [first])).slots;
  assert.equal(unknown.primary.summary, 'unknown');
  assert.equal(unknown.eligible, false);
  const conflict = await extendReview(benchmark, checked, 'conflict', [{
    kind: 'observation', id: 'disagree', actor: 'architect', goal: 'I1', subject: trial,
    source: { trial, output: 'answer' }, circumstances: 'Check again.',
    measure: 'false-positives', value: 1, unit: 'consumers', denominator: 2,
  }]);
  const other = await assessAttempt(benchmark, conflict, trial, { id: 'contested', run: run.out });
  const [contested] = (await report(benchmark, other.review, [run], [other])).slots;
  assert.equal(contested.primary.summary, 'contested');
  assert.equal(contested.eligible, false);
});

test('only independent dismissal of every direct dispute restores eligibility', async t => {
  const benchmark = await registered(t);
  const { run, issued } = await assessed(benchmark);
  const challenge = (id, target) => ({
    kind: 'challenge', id, actor: 'checker', target, grounds: 'Readers missing.',
    requested: 'Check the mapping.', example: 'Billing reads the field.',
  });
  const resolution = (id, challenge, actor = 'reviewer', verdict = 'dismiss') =>
    ({ kind: 'resolution', id, actor, challenge, verdict });
  const disputed = await extendReview(benchmark, issued.review, 'disputed', [
    challenge('one', 'first'), challenge('two', 'first'), resolution('invalid', 'one', 'assessor'),
    resolution('valid', 'two'), ...['B24', 'I1', 'G1', issued.assessment.supports[0]].map(target =>
      challenge('challenge-' + target, target)),
  ]);
  const open = await report(benchmark, disputed, [run], [issued]);
  assert.equal(open.challenges.length, 6);
  assert.equal(open.slots[0].eligible, false);
  assert.deepEqual(open.slots[0].challenges.map(item => item.status), ['open', 'dismissed']);
  assert.equal(open.slots[0].challenges[0].conflicts[0].id, 'invalid');
  for (const verdict of ['uphold', 'dismiss']) {
    const review = await extendReview(benchmark, disputed, verdict, [resolution('decide', 'one', 'reviewer', verdict)]);
    const [slot] = (await report(benchmark, review, [run], [issued])).slots;
    assert.equal(slot.eligible, verdict === 'dismiss');
    assert.equal(slot.primary.summary, 'met');
    assert.equal(slot.authority.current.status, 'within');
  }
});

for (const alreadyOpen of [false, true]) {
  test('a completed extra between preparation and start ' +
      (alreadyOpen ? 'cannot hide earlier open work' : 'leaves the slot eligible'), async t => {
    const benchmark = await registered(t);
    const start = id => ({ kind: 'start', actor: 'analyst', id, commission: 'commission-indirect', inputs: [] });
    const finish = trial => ({
      kind: 'finish', actor: 'analyst', trial, id: 'finish-' + trial, result: 'success', outputs: [],
    });
    const review = alreadyOpen
      ? await extendReview(benchmark, benchmark.review, 'open', [start('earlier')])
      : benchmark.review;
    const { options, receipt } = await preparation(benchmark, 1, review);
    const finished = await extendReview(benchmark, review, 'closed', [
      ...(alreadyOpen ? [finish('earlier')] : []), start('extra'), finish('extra'),
    ]);
    const run = await captureAttempt(benchmark, { ...options, review: finished }, receipt);
    const checked = await observeAttempt(benchmark, run);
    const issued = await assessAttempt(benchmark, checked, receipt.request.trial, { run: run.out });
    const { slots, extra } = await report(benchmark, issued.review, [run], [issued]);
    assert.equal(extra.at(-1).finish.id, 'finish-extra');
    assert.equal(slots[4].authority.consumed, alreadyOpen ? 2 : 1);
    assert.deepEqual(slots[0].reasons, alreadyOpen ? ['preparation-before-required-finish'] : []);
    assert.equal(slots[0].eligible, !alreadyOpen);
  });
}

test('an intervening extra finish must be in the preparation prefix', async t => {
  const benchmark = await registered(t);
  const review = await extendReview(benchmark, benchmark.review, 'open', [
    { kind: 'start', actor: 'analyst', id: 'extra', commission: 'commission-billing', inputs: [] },
  ]);
  const { options, receipt } = await preparation(benchmark, 1, review);
  const finished = await extendReview(benchmark, review, 'closed', [
    { kind: 'finish', actor: 'analyst', trial: 'extra', id: 'finish-extra', result: 'success', outputs: [] },
  ]);
  const run = await captureAttempt(benchmark, { ...options, review: finished }, receipt);
  const checked = await observeAttempt(benchmark, run);
  const issued = await assessAttempt(benchmark, checked, receipt.request.trial, { run: run.out });
  const { slots, extra } = await report(benchmark, issued.review, [run], [issued]);
  assert.equal(extra[0].finish.id, 'finish-extra');
  assert.equal(slots[0].eligible, false);
  assert.ok(slots[0].reasons.includes('preparation-before-required-finish'));
});
