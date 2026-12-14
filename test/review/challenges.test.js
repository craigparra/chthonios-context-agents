import assert from 'node:assert/strict';
import test from 'node:test';
import { authority } from '../../src/review/authority.js';
import { challenges } from '../../src/review/challenges.js';
import { readReview } from '../../src/review/corpus.js';
import { work } from '../../src/review/work.js';
import { lines, orders } from './helpers.js';

function replay(history) {
  const mandates = authority(history);
  return challenges(history, mandates, work(history, mandates));
}

function dispute(id, target, actor = 'checker') {
  return { id, target, actor, kind: 'challenge', grounds: 'Inconsistent evidence.',
    requested: 'Review the evidence.', example: 'The mapping is inconclusive.' };
}

function resolve(id, actor, challenge, verdict = 'uphold', persona) {
  return { id, actor, challenge, kind: 'resolution', verdict, persona };
}

async function amended(through, extra, { reviewers = {}, edit } = {}) {
  const [first, ...rest] = lines();
  const header = JSON.parse(first);
  for (const participant of header.participants) {
    if (Object.hasOwn(reviewers, participant.id)) participant.reviewer = reviewers[participant.id];
  }
  const records = rest.slice(0, through).map(line => JSON.parse(line));
  edit?.(records);
  for (const record of extra) {
    const pos = records.length + 1;
    records.push({ pos, at: records.at(-1).at, reason: 'Consider the cited record.', ...record });
  }
  return readReview([header, ...records].map(record => JSON.stringify(record)));
}

test('a response, a finding and a remedy are distinct', async () => {
  const ds = replay(await orders(28));
  assert.equal(ds.get('H1').resolution, 'R1');
  assert.deepEqual(ds.get('H1').remedies, ['S2']);
  assert.deepEqual(ds.get('H2').responses, ['P2']);
  assert.equal(ds.get('H2').status, 'open');
  assert.equal(ds.get('H2').accountable, 'board');
  assert.equal(ds.get('H2').reviewer, 'board-reviewer');
  assert.deepEqual(ds.get('H2').remedies, []);
});

test('goal and commission challenges go to the author while delivery goes to the performer', async () => {
  const ds = replay(await amended(8, [dispute('HG', 'S1'), dispute('HC', 'CA'),
    dispute('HT', 'TA'), dispute('HF', 'FA')], { reviewers: { secretariat: 'board-reviewer' } }));
  assert.deepEqual([...ds.keys()], ['HG', 'HC', 'HT', 'HF']);
  for (const id of ['HG', 'HC']) {
    assert.equal(ds.get(id).accountable, 'secretariat');
    assert.equal(ds.get(id).reviewer, 'board-reviewer');
  }
  for (const id of ['HT', 'HF']) {
    assert.equal(ds.get(id).accountable, 'integration');
    assert.equal(ds.get(id).reviewer, 'reviewer');
  }
});

test('a challenged grant remains effective and routes to the grantor', async () => {
  const history = await amended(2, [dispute('HG', 'G1', 'integration')]);
  const mandates = authority(history);
  const ds = challenges(history, mandates, work(history, mandates));
  assert.equal(ds.get('HG').accountable, 'board');
  assert.equal(ds.get('HG').reviewer, 'board-reviewer');
  assert.equal(ds.get('HG').status, 'open');
  assert.equal(mandates.decisions.get('G1').atCutoff, 'within');
});

test('a challenger, an accountable actor under another persona and a missing appointment cannot resolve', async () => {
  const cases = [
    { reviewer: 'checker', actor: 'checker', reason: /challenger/i },
    { reviewer: 'secretariat', actor: 'secretariat', reason: /accountable/i },
    { reviewer: null, actor: 'reviewer', reason: /appoint/i },
  ];
  for (const { reviewer, actor, reason } of cases) {
    const ds = replay(await amended(15, [resolve('RX', actor, 'H1', 'dismiss', 'reviewer/v2')], {
      reviewers: { secretariat: reviewer },
      edit: records => { records.find(entry => entry.id === 'C1').persona = 'author/v1'; },
    }));
    assert.equal(ds.get('H1').status, 'open');
    assert.equal(ds.get('H1').reviewer, reviewer);
    assert.equal(ds.get('H1').resolution, null);
    assert.deepEqual(ds.get('H1').responses, ['P1']);
    assert.deepEqual(ds.get('H1').conflicts.map(({ id }) => id), ['H1', 'RX']);
    for (const conflict of ds.get('H1').conflicts) assert.match(conflict.reasons.join(' '), reason);
  }
});

test('a goal owner cannot settle a challenge to the decision assigning that goal', async () => {
  const ds = replay(await amended(4, [dispute('HG', 'S1'), resolve('RX', 'integration', 'HG')], {
    reviewers: { secretariat: 'integration' },
  }));
  assert.equal(ds.get('HG').accountable, 'secretariat');
  assert.equal(ds.get('HG').status, 'open');
  assert.match(ds.get('HG').conflicts[0].reasons.join(' '), /assigned/i);
});

test('a delivery attempt excludes both its actual and its assigned performer', async () => {
  for (const reviewer of ['integration', 'analyst-a']) {
    const ds = replay(await amended(8, [dispute('HF', 'FA'), resolve('RX', reviewer, 'HF')], {
      reviewers: { 'analyst-a': reviewer },
      edit: records => {
        for (const record of records.slice(-2)) record.actor = 'analyst-a';
      },
    }));
    assert.equal(ds.get('HF').status, 'open');
    assert.equal(ds.get('HF').accountable, 'analyst-a');
    assert.equal(ds.get('HF').reviewer, reviewer);
    assert.deepEqual(ds.get('HF').conflicts.map(({ id }) => id), ['HF', 'RX']);
  }
});

test('an independent participant without the appointment cannot settle a dispute', async () => {
  const ds = replay(await amended(15, [resolve('RX', 'board-reviewer', 'H1')]));
  const challenge = ds.get('H1');
  assert.equal(challenge.reviewer, 'reviewer');
  assert.equal(challenge.status, 'open');
  assert.equal(challenge.resolution, null);
  assert.deepEqual(challenge.conflicts.map(({ id }) => id), ['RX']);
  assert.match(challenge.conflicts[0].reasons.join(' '), /appoint/i);
});

test('the first independent resolution settles the dispute and has its own review route', async () => {
  const ds = replay(await amended(15, [resolve('R0', 'secretariat', 'H1'),
    resolve('R1', 'reviewer', 'H1', 'dismiss'), resolve('R2', 'reviewer', 'H1'),
    dispute('HR', 'R1'), resolve('RR', 'board-reviewer', 'HR')], { reviewers: { reviewer: 'board-reviewer' } }));
  assert.equal(ds.get('H1').status, 'dismissed');
  assert.equal(ds.get('H1').resolution, 'R1');
  assert.deepEqual(ds.get('H1').conflicts.map(({ id }) => id), ['R0', 'R2']);
  assert.equal(ds.get('HR').accountable, 'reviewer');
  assert.equal(ds.get('HR').resolution, 'RR');
  assert.equal(ds.get('HR').status, 'upheld');
});

test('remedies must cite the effective resolution and themselves be authorised', async () => {
  const history = await amended(17, [resolve('RX', 'checker', 'H1'),
    { kind: 'withdraw', id: 'WX', actor: 'board', target: 'separate-grant', remedies: 'RX' },
    { kind: 'retire', id: 'TX', actor: 'integration', target: 'S2', grant: 'G1', remedies: 'R1' },
    { kind: 'withdraw', id: 'W1', actor: 'board', target: 'G1', remedies: 'R1' },
    { kind: 'correction', id: 'K', actor: 'board', target: 'W1', remedies: 'R1', note: 'Add context.' }], {
    // The withdrawal citing RX must not invalidate W1. Use a separate grant for that attempt.
    edit: records => {
      const first = records.find(entry => entry.id === 'G1');
      records.push({ ...first, id: 'separate-grant', pos: 18, at: records.at(-1).at });
    },
  });
  assert.deepEqual(replay(history).get('H1').remedies, ['S2', 'W1']);
});
