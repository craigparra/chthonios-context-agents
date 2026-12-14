import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewGoal } from '../../src/review/report.js';
import { orders } from './helpers.js';

const ids = records => records.map(record => record.id);
const named = (records, id) => records.find(record => record.id === id);

function append(entries, record) {
  entries.push({ actor: 'checker', reason: 'Check the outcome.', ...record,
    pos: entries.length + 1, at: entries.at(-1).at });
}

test('local success, downstream error and unknown parent effect coexist', async () => {
  const h = await orders(26)
  const a = reviewGoal(h, 'S1')
  assert.deepEqual(a.direct.map(o => o.id), ['OA'])
  assert.deepEqual(a.downstream.map(o => o.id), ['OA1'])
  assert.equal(a.downstream[0].value, 1)
  assert.deepEqual(reviewGoal(h, 'S2').downstream.map(o => o.value), [0])
  assert.deepEqual(reviewGoal(h, 'D1').direct, [])
  assert.ok(reviewGoal(h, 'I1').openQuestions.some(q => q.id === 'H2'))
  assert.throws(() => reviewGoal(h, 'D2'), /revision/i)
})

test('the impact review explains both analysts, governance and the open question in source order', async () => {
  const report = reviewGoal(await orders(26), 'I1');
  assert.equal(report.corpus, 'orders');
  assert.deepEqual(report.cutoff, { pos: 26, at: '2026-12-14T01:00:26Z' });
  assert.equal(report.goal.beneficiary, 'Architects');
  assert.equal(report.goal.state, 'current');
  assert.equal(report.goal.requiresJudgement, true);
  assert.equal(report.ancestors[0].budget, 'Use the agreed change window');
  assert.match(report.ancestors[0].guidance, /Flag likely/);
  assert.deepEqual(ids(report.participants), ['board', 'secretariat', 'integration', 'analyst-a',
    'analyst-b', 'checker', 'reviewer', 'board-reviewer']);
  assert.deepEqual(ids(report.trials), ['TA', 'TA1', 'TB', 'TB1']);
  assert.deepEqual(ids(report.direct), ['OA1', 'OB1']);
  assert.deepEqual(report.direct.map(o => o.producers), [
    [{ trial: 'TA', output: 'graph', goal: 'S1' }], [{ trial: 'TB', output: 'graph', goal: 'S2' }],
  ]);
  assert.deepEqual(ids(report.records.filter(r => r.kind === 'observation')), ['OA', 'OA1', 'OB', 'OB1']);
  assert.equal(named(report.records, 'order-intake').revision, 'order-intake/1');
  assert.match(named(report.records, 'FA1').reason, /Billing and Volume Metrics/);
  assert.match(named(report.records, 'FB1').reason, /Billing alone/);
  assert.deepEqual(ids(report.disputes), ['H1', 'H2']);
  assert.equal(report.disputes[0].resolution, 'R1');
  assert.deepEqual(report.disputes[0].remedies, ['S2']);
  assert.deepEqual(ids(report.openQuestions), ['H2']);
  assert.match(report.openQuestions[0].requested, /unconfirmed dependency/);
});

test('supersession preserves earlier instructions, amendments and reconsideration', async () => {
  const h = await orders();
  const a = reviewGoal(h, 'S1');
  assert.equal(a.goal.state, 'superseded');
  assert.deepEqual(ids(a.ancestors), ['D1', 'I1']);
  assert.deepEqual(a.ancestors.map(g => g.state), ['superseded', 'reconsider']);
  assert.match(a.ancestors[0].guidance, /Flag likely/);
  assert.equal(named(a.decisions, 'S2').state, 'reconsider');
  assert.equal(named(a.records, 'D2').revises, 'D1');
  assert.deepEqual(named(a.openQuestions, 'H2').responses, ['P2']);
  assert.ok(!named(a.records, 'TB'));
  assert.ok(!named(a.participants, 'analyst-b'));
  assert.deepEqual(reviewGoal(h, 'D2').direct, []);
  assert.throws(() => reviewGoal(h, 'subscriber-graph'), /revision/i);
  assert.throws(() => reviewGoal(h, 'G1'), /revision/i);
});

test('a second claim changes neither responsibility nor evidence of use', async () => {
  const h = await orders(undefined, entries => {
    entries.length = 9;
    append(entries, { ...entries[2], id: 'L1', key: 'lead-time', owner: 'checker' });
    append(entries, { ...entries[4], id: 'C2', goal: 'L1' });
    append(entries, { ...entries[8], id: 'OL', goal: 'L1', subject: 'L1', trial: undefined });
  });
  const a = reviewGoal(h, 'S1');
  assert.deepEqual(ids(a.claims), ['C1', 'C2']);
  assert.deepEqual(ids(a.ancestors), ['D1', 'I1']);
  assert.deepEqual(a.downstream, []);
  assert.ok(!named(a.records, 'OL'));
  assert.deepEqual(ids(reviewGoal(h, 'L1').claims), ['C2']);
  assert.deepEqual(ids(reviewGoal(h, 'I1').claims), ['C1', 'C2']);
});

for (const subject of ['TB1', 'FB1']) {
  test(`observation of ${subject} follows its trial even when the source cites a different trial`, async () => {
    const h = await orders(25, entries => {
      Object.assign(entries[24], { subject, trial: undefined, source: { trial: 'TA1', output: 'answer' } });
    });
    const direct = named(reviewGoal(h, 'I1').direct, 'OB1');
    assert.equal(direct.trial, 'TB1');
    assert.deepEqual(direct.producers, [{ trial: 'TB', output: 'graph', goal: 'S2' }]);
    const b = reviewGoal(h, 'S2');
    assert.deepEqual(b.downstream, [direct]);
    assert.ok(!Object.hasOwn(named(b.records, 'OB1'), 'trial'));
    assert.deepEqual(ids(reviewGoal(h, 'S1').downstream), ['OA1']);
  });
}

test('an observation of a directive can cite a trial output without describing the trial', async () => {
  const h = await orders(25, entries => {
    Object.assign(entries[24], { subject: 'D1', goal: 'D1', trial: undefined,
      source: { trial: 'TB1', output: 'answer' } });
  });
  assert.deepEqual(reviewGoal(h, 'D1').direct, [h.byId.get('OB1')]);
  assert.deepEqual(reviewGoal(h, 'S2').downstream, []);
});

test('unknown actual inputs remain unattributed despite permission and a claim', async () => {
  const h = await orders(undefined, entries => {
    entries.length = 26;
    append(entries, { ...entries[9], id: 'CU' });
    append(entries, { ...entries[10], id: 'TU', commission: 'CU', inputs: null });
    append(entries, { ...entries[12], id: 'OU', trial: 'TU', subject: 'TU' });
  });
  const impact = reviewGoal(h, 'I1');
  const o = named(impact.direct, 'OU');
  assert.deepEqual(o.unknown, ['TU']);
  assert.deepEqual(o.producers, []);
  assert.equal(named(impact.trials, 'TU').status, 'indeterminate');
  for (const revision of ['S1', 'S2']) {
    assert.ok(!named(reviewGoal(h, revision).records, 'OU'));
  }
});

test('the attempt that exhausted a downstream commission remains traceable without implying use', async () => {
  const h = await orders(undefined, entries => {
    entries.length = 13;
    entries[10].inputs = null;
    append(entries, { ...entries[10], id: 'retry', inputs: [{ trial: 'TA', output: 'graph' }] });
    append(entries, { ...entries[12], id: 'O-retry', trial: 'retry', subject: 'retry' });
  });
  const a = reviewGoal(h, 'S1');
  assert.deepEqual(ids(a.downstream), ['O-retry']);
  assert.match(named(a.trials, 'retry').reasons.join(' '), /exhausted/);
  assert.equal(named(a.records, 'TA1')?.commission, 'CA1');
  assert.ok(!named(a.records, 'OA1'));
});

test('late observations and transitive use keep every producer revision without reassigning graph A', async () => {
  const h = await orders(undefined, entries => {
    const answer = { trial: 'TA1', output: 'answer' };
    entries[21].permitted.push(answer);
    entries[22].inputs.push(answer);
    append(entries, { ...entries[12], id: 'OA-late' });
  });
  const a = reviewGoal(h, 'S1');
  assert.deepEqual(ids(a.downstream), ['OA1', 'OB1', 'OA-late']);
  assert.deepEqual(ids(reviewGoal(h, 'S2').downstream), ['OB1']);
  assert.deepEqual(a.downstream[1].producers, [
    { trial: 'TB', output: 'graph', goal: 'S2' },
    { trial: 'TA1', output: 'answer', goal: 'I1' },
    { trial: 'TA', output: 'graph', goal: 'S1' },
  ]);
  assert.equal(a.downstream[2].producers[0].trial, 'TA');
});

test('opposing methods, corrections and challenges retain original evidence and provenance', async () => {
  const h = await orders(undefined, entries => {
    const finding = { kind: 'finding', target: 'OA1', uncertainty: 'Single case', proposal: 'Repeat trial' };
    append(entries, { ...finding, id: 'F1', method: 'coverage/1', interpretation: 'Helpful',
      supports: ['OA'], refutes: ['OA1'] });
    append(entries, { ...finding, id: 'F2', method: 'coverage/2', interpretation: 'Misleading',
      supports: ['OA1'], refutes: ['OA'] });
    append(entries, { kind: 'correction', id: 'K1', target: 'OA1', note: 'Add context' });
    append(entries, { ...entries[13], id: 'H3', target: 'F1' });
    append(entries, { ...entries[15], id: 'R3', challenge: 'H3', actor: 'checker', persona: 'expert/2' });
  });
  const report = reviewGoal(h, 'S1');
  assert.deepEqual(report.findings.map(f => [f.method, f.interpretation, f.supports, f.refutes]), [
    ['coverage/1', 'Helpful', ['OA'], ['OA1']], ['coverage/2', 'Misleading', ['OA1'], ['OA']],
  ]);
  assert.deepEqual(named(report.records, 'OA1'), h.byId.get('OA1'));
  assert.equal(named(report.records, 'K1').note, 'Add context');
  assert.equal(named(report.records, 'R3').persona, 'expert/2');
  assert.equal(named(report.openQuestions, 'H3').conflicts[0].id, 'R3');
});

test('no exposure leaves a measured zero intact and its rate undefined', async () => {
  const h = await orders(undefined, entries => {
    const period = { from: entries[0].at, until: entries.at(-1).at };
    append(entries, { ...entries[24], id: 'O0', goal: 'D1', subject: 'D1', trial: undefined,
      measure: 'incidents', unit: 'incidents', denominator: 0, period });
  });
  const [o] = reviewGoal(h, 'D1').direct;
  assert.equal(o.value, 0);
  assert.equal(o.denominator, 0);
  assert.equal(o.rate, null);
  assert.equal(o.period.until, '2026-12-14T01:00:28Z');
});

test('withdrawal, invalid attempts and corrections remain explainable without granting authority', async () => {
  const h = await orders(undefined, entries => {
    entries.length = 9;
    append(entries, { kind: 'withdraw', id: 'W', target: 'G1', actor: 'board' });
    append(entries, { kind: 'correction', id: 'K', target: 'W', note: 'Review the withdrawal' });
    append(entries, { ...entries[3], id: 'bad', key: 'bad', parent: 'S1' });
    append(entries, { ...entries[5], id: 'retry' });
  });
  const report = reviewGoal(h, 'S1');
  assert.deepEqual(ids(report.decisions), ['D1', 'G1', 'I1', 'S1', 'CA', 'W', 'bad', 'retry']);
  const decision = named(report.decisions, 'CA');
  assert.equal(decision.atDecision, 'within');
  assert.equal(decision.atCutoff, 'outside');
  assert.deepEqual(decision.chain, ['G1']);
  assert.match(named(report.decisions, 'retry').reasons.join(' '), /withdrawn/);
  assert.equal(named(report.records, 'K').target, 'W');
  assert.throws(() => reviewGoal(h, 'bad'), /revision/i);
});

test('a replacement without revises appears only against the revision effective at that point', async () => {
  const h = await orders(undefined, entries => {
    entries.length = 4;
    const attempt = { ...entries[0], actor: 'secretariat' };
    append(entries, { ...attempt, id: 'early' });
    append(entries, { ...entries[0], id: 'D2', revises: 'D1' });
    append(entries, { ...attempt, id: 'late' });
    append(entries, { ...attempt, id: 'unrelated', key: 'other' });
    append(entries, { ...entries[1], id: 'invalid-grant', goal: 'late' });
  });
  const first = reviewGoal(h, 'D1');
  assert.deepEqual(ids(first.decisions), ['D1', 'G1', 'I1', 'S1', 'early', 'D2']);
  assert.equal(named(first.decisions, 'early').state, 'ineffective');
  assert.match(named(first.decisions, 'early').reasons.join(' '), /panel/i);
  const second = reviewGoal(h, 'D2');
  assert.deepEqual(ids(second.records), ['D1', 'D2', 'late']);
  assert.equal(second.goal.state, 'current');
  assert.equal(named(second.decisions, 'late').atDecision, 'outside');
  assert.throws(() => reviewGoal(h, 'late'), /revision/i);
});

test('a changed future cannot alter the earlier report', async () => {
  const original = reviewGoal(await orders(26), 'I1');
  const changed = reviewGoal(await orders(26, entries => {
    entries[26].answer = 'Use a different policy.';
    entries[27].guidance = 'Revised direction.';
  }), 'I1');
  assert.equal(JSON.stringify(changed), JSON.stringify(original));
});
