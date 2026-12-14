import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { define, openAudit } from '../../src/evaluation/audit.js';
import { disputes } from '../../src/evaluation/disputes.js';
import { collect } from '../../src/evaluation/responses.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes } from '../../src/trial/storage.js';
import { scenario } from './fixtures.js';
import { boundary, extend, observations } from './returns.js';

async function registered(t, options = {}) {
  const { paths, design, file } = await scenario(t, options);
  options.change?.(design);
  fs.writeFileSync(paths.design, jsonBytes(design));
  const registration = await define(paths);
  const original = await historyOf(fs.readFileSync(file('audit/review.jsonl')));
  const audit = await openAudit(original, paths.out);
  const read = snapshot => collect(snapshot, audit, disputes(snapshot));
  return { original, read, entries: observations(registration), close: boundary(registration) };
}

test('the first reserved ID occupies its place even on a bad return', async t => {
  const { original, read, entries, close } = await registered(t);
  const before = read(original);
  assert.equal(before.state, 'provisional');
  assert.equal(before.closingRecord, null);
  assert.equal(before.closesAt, close.at);
  assert.equal(before.outstanding.length, 12);
  assert.deepEqual(before.outstanding, entries.map(entry => entry.id));
  const [first, second, third, fourth, fifth] = entries;
  const wrong = { ...second, circumstances: second.circumstances.replace(/[a-f0-9]{64}\n/, '0'.repeat(64) + '\n') };
  const partial = await extend(original, [
    first, wrong, { ...second, id: 'correction' }, { ...fifth, actor: 'analyst' },
    { ...first, id: 'unsolicited', at: '2026-12-15T03:59:59.999999999Z' },
  ]);
  const provisional = read(partial);
  assert.equal(provisional.state, 'provisional');
  assert.ok(provisional.outstanding.includes(fourth.id));
  assert.ok(!provisional.outstanding.includes(first.id));
  const closed = read(await extend(partial, [close, { ...third, at: close.at }]));
  assert.equal(closed.state, 'closed');
  assert.equal(closed.closingRecord.id, 'boundary');
  assert.equal(closed.responses.length, 12);
  assert.deepEqual(closed.responses.slice(0, 4).map(row => row.status), ['received', 'invalid', 'late', 'missing']);
  assert.deepEqual(closed.extra.map(row => row.id), ['correction', 'unsolicited']);
  const [received, wrongDigest, late, missing, substitute] = closed.responses;
  assert.equal(received.observation.denominator, 2);
  assert.equal(received.observation.reason, first.reason);
  assert.equal(wrongDigest.status, 'invalid');
  assert.equal(wrongDigest.observation.circumstances, wrong.circumstances);
  assert.match(wrongDigest.reasons.join(' '), /digest/i);
  assert.equal(substitute.status, 'invalid');
  assert.match(substitute.reasons.join(' '), /actor/i);
  assert.equal(late.observation.at, close.at);
  assert.equal(missing.observation, null);
  assert.equal(missing.assignment.id, late.assignment.id);
  await assert.rejects(extend(original, [first, first]), /duplicate ID/);
});

test('a response at the exact closing instant closes collection and earns no credit', async t => {
  const { original, read, entries, close } = await registered(t, {
    change(design) { design.closesAt = '2026-12-15T04:00:00.00000020Z'; },
  });
  const [first, second, third] = entries;
  const early = '2026-12-15T04:00:00.000000199Z';
  const equal = '2026-12-15T04:00:00.0000002Z';
  const snapshot = await extend(original, [
    { ...first, at: early }, { ...second, at: equal }, close, { ...third, at: close.at },
    { ...first, at: close.at, id: 'repeat' },
  ]);
  const result = read(snapshot);
  assert.equal(result.closingRecord.id, second.id);
  assert.deepEqual(result.responses.slice(0, 3).map(row => row.status), ['received', 'late', 'late']);
  assert.deepEqual(result.extra.map(row => [row.id, row.late]), [['repeat', true]]);
});

test('receipt, identity and evidence mismatches stay attached to their reservations', async t => {
  const { original, read, entries, close } = await registered(t, {
    change(design) { design.rubrics[0].judges[0].persona = 'counter/2'; },
  });
  const [first, second, third, fourth, fifth, sixth, judge] = entries;
  const receipt = first.circumstances.split('\n')[0];
  const failed = { ...close, id: 'failed', reason: 'Session timed out.', at: first.at };
  const { trial, ...indirect } = fourth;
  const { persona, ...anonymous } = entries[7];
  const records = [
    { ...first, circumstances: receipt + '\n  \t' },
    { ...second, circumstances: 'Comment\n' + second.circumstances },
    { ...third, source: first.source },
    { ...indirect, subject: 'D1', goal: 'D1' },
    { ...fifth, measure: 'other', unit: 'other' },
    { ...sixth, circumstances: first.circumstances },
    { ...judge, persona: 'counter/1' },
    anonymous,
    { ...entries[8], supports: [] },
    { ...entries[9], refutes: ['overall-' + entries[9].trial] },
    { ...entries[10], supports: entries[9].supports },
    { ...entries[11], value: 'yes' },
    { ...first, id: 'ordinary', circumstances: 'No receipt.' },
    { ...first, trial: 'change-plan', subject: 'change-plan', id: 'other-return' },
    { ...first, trial: 'change-plan', subject: 'change-plan', id: 'other-use',
      circumstances: 'Subsequent migration referencing the control as its source.' },
    failed,
  ];
  const ledger = read(await extend(original, records));
  assert.equal(ledger.responses.length, 12);
  for (const [i, check] of [
    /account/i, /receipt/i, /source/i, /trial.*goal/i, /measure.*unit/i, /assignment/i, /persona/i, /persona/i,
    /citation/i, /citation/i, /citation/i, /boolean/i,
  ].entries()) {
    const row = ledger.responses[i];
    assert.equal(row.id, entries[i].id);
    assert.equal(row.status, 'invalid');
    assert.match(row.reasons.join(' '), check);
  }
  assert.deepEqual(ledger.extra.map(entry => entry.id), ['ordinary', 'other-return']);
  const substitute = read(await extend(original, [{ ...failed, id: first.id }])).responses[0];
  assert.equal(substitute.status, 'invalid');
  assert.equal(substitute.observation, null);
  assert.equal(substitute.substitute.reason, failed.reason);
  const incomplete = read(await extend(original, [failed, close]));
  assert.equal(incomplete.outstanding.length, 12);
  assert.ok(incomplete.responses.every(row => row.status === 'missing'));
  const full = read(await extend(original, entries));
  assert.equal(full.state, 'provisional');
  assert.ok(full.responses.every(row => row.status === 'received'));
  assert.deepEqual(full.outstanding, []);
  assert.equal(full.responses[6].observation.persona, 'counter/2');
});

function question(target) {
  return {
    kind: 'challenge', id: 'question-' + target, actor: 'applier', target, reason: 'Verify the observation.',
    grounds: 'A reader may be indirect.', example: 'An archive may need a copy.', requested: 'Check field use.',
  };
}

test('a challenge follows the cited evidence through resolution', async t => {
  const { original, read, entries, close } = await registered(t);
  const judge = entries.find(entry => entry.actor === 'judge-A');
  const vote = judge.id;
  const [fact, other] = judge.supports;
  const challenge = question(fact);
  const response = {
    kind: 'response', id: 'reply', actor: 'evidence-agent', challenge: challenge.id,
    reason: 'Explain the mapping.', answer: 'The read occurs on the copy.',
  };
  const resolution = {
    kind: 'resolution', id: 'verdict', actor: 'reviewer', challenge: challenge.id, verdict: 'uphold',
    reason: 'The dependency was indirect.',
  };
  const later = await extend(original, [...entries, close, challenge, response]);
  const open = disputes(later);
  assert.equal(open.affecting([vote]).length, 1);
  assert.deepEqual(open.affecting([vote, fact, vote]), [challenge.id]);
  assert.deepEqual(open.affecting([other]), []);
  assert.deepEqual(open.records[0].responses, [response.id]);
  const row = read(later).responses.find(row => row.id === vote);
  assert.equal(row.status, 'disputed');
  assert.match(row.reasons.join(' '), /disputed/i);
  assert.equal(row.observation.value, judge.value);
  assert.deepEqual(row.disputes, [challenge.id]);
  assert.deepEqual(read(later).outstanding, []);
  const upheld = disputes(await extend(later, [resolution, {
    kind: 'withdraw', id: 'remedy', target: 'grant-renewals', actor: 'board', remedies: resolution.id,
    reason: 'Review the commission before further use.',
  }]));
  assert.equal(upheld.affecting([vote]).length, 1);
  assert.equal(upheld.records[0].status, 'upheld');
  assert.equal(upheld.records[0].resolution, resolution.id);
  assert.deepEqual(upheld.records[0].remedies, ['remedy']);
  assert.deepEqual(upheld.records[0].events.map(item => item.id), ['reply', 'verdict', 'remedy']);
  const restored = await extend(later, [{ ...resolution, verdict: 'dismiss' }]);
  const dismissed = disputes(restored);
  assert.deepEqual(dismissed.affecting([vote]), []);
  assert.equal(dismissed.records[0].status, 'dismissed');
  assert.equal(read(restored).responses.find(row => row.id === vote).status, 'received');
  const conflictedReviewer = disputes(await extend(later, [{ ...resolution, actor: 'applier', verdict: 'dismiss' }]));
  assert.equal(conflictedReviewer.affecting([vote]).length, 1);
  assert.equal(conflictedReviewer.records[0].conflicts[0].id, resolution.id);
});

test('only cited observations propagate disputes and registration gates stay separate', async t => {
  const { original, read, entries, close } = await registered(t);
  const [a, b, c] = entries;
  const snapshot = await extend(original, [
    a, { ...b, refutes: [a.id] }, { ...c, supports: [b.id] }, close,
    ...[b.id, a.id, 'grant-renewals', 'E25', 'B24'].map(question),
  ]);
  const index = disputes(snapshot);
  assert.equal(index.records.length, 5);
  assert.deepEqual(index.affecting([c.id, b.id]), ['question-' + b.id, 'question-' + a.id]);
  assert.deepEqual(index.affecting(['grant-renewals']), []);
  const result = read(snapshot);
  assert.deepEqual(result.registrationDisputes, ['question-E25', 'question-B24']);
  assert.equal(result.responses[3].status, 'missing');
  assert.deepEqual(result.responses[3].disputes, []);
  assert.deepEqual(result.responses[0].disputes, ['question-' + a.id]);
});

test('historical evaluations have no collection interval', async t => {
  const { original, read, close } = await registered(t, { historical: true });
  const result = read(await extend(original, [close]));
  assert.equal(result.state, 'historical');
  assert.equal(result.closingRecord, null);
  assert.deepEqual(result.responses, []);
  assert.deepEqual(result.outstanding, []);
  assert.deepEqual(result.extra, []);
});
