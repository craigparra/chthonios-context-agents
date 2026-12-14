import test from 'node:test';
import assert from 'node:assert/strict';
import { historyOf } from '../../src/trial/history.js';
import { check, evaluate } from '../../src/scorecard/criteria.js';
import { measureOf } from '../../src/scorecard/protocol.js';
import { exampleObservation as observation, reviewWithObservations } from './fixtures.js';

const count = {
  kind: 'value', measure: 'missed-subscribers', unit: 'subscriptions', op: 'max', target: 0, exposure: true,
};
const cost = { kind: 'resource', measure: 'cost', unit: 'AUD', op: 'max', target: 0 };
const judgement = { kind: 'judgement', rubric: 'Trace each citation to its source. ', unit: 'verdict', target: true };

async function context(observations = [], changes = {}) {
  return {
    snapshot: await historyOf(reviewWithObservations(...observations)),
    trial: 'TA', assessor: 'reviewer', measurements: null, exclude: new Set(), ...changes,
  };
}

test('selects direct start, finish and explicit trial evidence in history order', async () => {
  const result = await context([
    observation('start'),
    observation('source-only', { subject: 'C1', source: { trial: 'TA', output: 'graph' }, value: 9 }),
    observation('finish', { subject: 'FA' }),
    observation('explicit', { subject: 'C1', trial: 'TA' }),
    observation('sibling', {
      goal: 'S2', subject: 'TB', source: { trial: 'TB', output: 'graph' }, value: 9,
    }),
  ]);
  const verdict = check(count, result);
  assert.equal(verdict.status, 'met');
  assert.deepEqual(verdict.rows.map(row => row.record.id), ['start', 'finish', 'explicit']);
  for (const row of verdict.rows) {
    assert.deepEqual(row.record, result.snapshot.history.byId.get(row.record.id));
    assert.equal(row.decision, 'pass');
    assert.ok(row.reason);
  }

  const sameGoal = await context([
    observation('direct-analyst', { goal: 'I1', subject: 'TA1' }),
    observation('sibling-analyst', { goal: 'I1', subject: 'TB1', value: 9 }),
  ], { trial: 'TA1' });
  assert.deepEqual(check(count, sameGoal).rows.map(row => row.record.id), ['direct-analyst']);
});

test('uses exact typed equality and inclusive numeric bounds', async () => {
  const cases = [
    { op: 'eq', target: 'Billing ', value: 'Billing ', status: 'met' },
    { op: 'eq', target: 'Billing ', value: 'Billing', status: 'missed' },
    { op: 'eq', target: '0', value: 0, status: 'unknown' },
    { op: 'eq', target: false, value: false, status: 'met' },
    { op: 'eq', target: true, value: false, status: 'missed' },
    { op: 'eq', target: false, value: 0, status: 'unknown' },
    { op: 'eq', target: 0, value: 0, status: 'met' },
    { op: 'min', target: 3, value: 3, status: 'met' },
    { op: 'max', target: 3, value: 3, status: 'met' },
  ];
  for (const { op, target, value, status } of cases) {
    const result = await context([observation('sample', { value, denominator: undefined })]);
    assert.equal(check({ ...count, op, target, exposure: false }, result).status, status);
  }
});

test('admissible unit and exposure gaps prevent a passing result', async () => {
  for (const bad of [
    { unit: 'consumers' }, { denominator: 0 }, { denominator: undefined },
  ]) {
    const result = await context([observation('pass'), observation('gap', bad)]);
    const verdict = check(count, result);
    assert.equal(verdict.status, 'unknown');
    assert.deepEqual(verdict.rows.map(row => row.decision), ['pass', 'gap']);
    assert.notEqual(verdict.rows[0].reason, verdict.rows[1].reason);
  }
});

test('excludes panel, performer and additional participants before testing values', async () => {
  const result = await context([
    observation('pass'),
    observation('performer-miss', { actor: 'integration', value: 1 }),
    observation('panel-miss', { actor: 'board', unit: 'another unit', value: 1 }),
    observation('additional-miss', { actor: 'analyst-a', denominator: 0, value: 1 }),
  ], { exclude: new Set(['analyst-a']) });
  const verdict = check(count, result);
  assert.equal(verdict.status, 'met');
  assert.deepEqual(verdict.rows.map(row => row.decision), ['pass', 'excluded', 'excluded', 'excluded']);
  assert.equal(new Set(verdict.rows.slice(1).map(row => row.reason)).size, 3);
});

test('preserves duplicates and opposing evidence without pooling', async () => {
  const passing = observation('pass');
  const duplicate = { ...passing, id: 'duplicate-pass' };
  const missing = observation('missing', { value: 1 });
  const gap = observation('gap', { denominator: 0 });
  const contested = check(count, await context([passing, duplicate, missing, gap]));
  assert.equal(contested.status, 'contested');
  assert.deepEqual(contested.rows.map(row => row.decision), ['pass', 'pass', 'fail', 'gap']);
  assert.equal(check(count, await context([missing, gap])).status, 'missed');
  assert.equal(check(count, await context()).status, 'unknown');
});

test('validates each proportion before applying its bound', async () => {
  const proportion = { kind: 'proportion', measure: count.measure, unit: count.unit, op: 'min', target: 0.5 };
  const cases = [
    { value: 1, denominator: 2, status: 'met' },
    { value: 0, denominator: 2, status: 'missed' },
    { value: 2, denominator: 0, status: 'unknown' },
    { value: 2, denominator: undefined, status: 'unknown' },
    { value: 3, denominator: 2, status: 'unknown' },
    { value: -1, denominator: 2, status: 'unknown' },
    { value: '1', denominator: 2, status: 'unknown' },
  ];
  for (const { value, denominator, status } of cases) {
    const result = await context([observation('ratio', { value, denominator })]);
    assert.equal(check(proportion, result).status, status);
  }
  const opposing = await context([
    observation('full', { value: 2, denominator: 2 }),
    observation('empty', { value: 0, denominator: 9 }),
  ]);
  assert.equal(check(proportion, opposing).status, 'contested');
});

function verdict(id, changes = {}) {
  return observation(id, { measure: measureOf(judgement), value: true, unit: 'verdict', ...changes });
}

test('judgement requires an agent distinct from the assessor and the current rubric', async () => {
  const result = await context([
    verdict('assessor', { actor: 'reviewer', value: false, supports: ['OA'] }),
    verdict('person', { actor: 'board-reviewer', value: false, supports: ['OA'] }),
    verdict('obsolete', {
      measure: measureOf({ ...judgement, rubric: judgement.rubric.trimEnd() }), value: false, supports: ['OA'],
    }),
    verdict('independent', { supports: ['OA'] }),
  ]);
  const selected = check(judgement, result);
  assert.equal(selected.status, 'met');
  assert.deepEqual(selected.rows.map(row => [row.record.id, row.decision]), [
    ['assessor', 'excluded'], ['person', 'excluded'], ['independent', 'pass'],
  ]);
  const oldRubric = check({ ...judgement, rubric: judgement.rubric + '\n' }, result);
  assert.deepEqual(oldRubric, { status: 'unknown', rows: [] });
});

test('judgement needs earlier citations direct to the assessed trial', async () => {
  const noCitation = await context([verdict('unsupported')]);
  assert.equal(check(judgement, noCitation).status, 'unknown');
  const result = await context([
    observation('source-only', { subject: 'C1', source: { trial: 'TA', output: 'graph' } }),
    verdict('source-link', { supports: ['source-only'] }),
    verdict('mixed-trials', { supports: ['OA'], refutes: ['OB'] }),
    verdict('counterexample', { value: false, refutes: ['OA'] }),
  ]);
  const selected = check(judgement, result);
  assert.equal(selected.status, 'missed');
  assert.deepEqual(selected.rows.map(row => row.decision), ['gap', 'gap', 'fail']);
  assert.deepEqual(selected.rows[2].record.refutes, ['OA']);
});

test('uses reported resources and keeps zero separate from absence', async () => {
  const zero = { measure: 'cost', unit: 'AUD', value: 0, source: 'Execution invoice' };
  const observationOnly = await context([observation('purported-cost', { measure: 'cost', unit: 'AUD' })]);
  assert.deepEqual(check(cost, observationOnly), { status: 'unknown', rows: [] });
  assert.deepEqual(check(cost, { ...observationOnly, measurements: [] }), { status: 'unknown', rows: [] });
  const zeroCost = { ...observationOnly, measurements: [zero] };
  const selected = check(cost, zeroCost);
  assert.equal(selected.status, 'met');
  assert.deepEqual(selected.rows[0].record, zero);
  const wrongUnit = { ...zeroCost, measurements: [zero, { ...zero, unit: 'USD' }] };
  assert.equal(check(cost, wrongUnit).status, 'unknown');
});

test('required criteria alone determine the summary and evidence is distinct in history order', async () => {
  const requirements = [
    { key: 'precision', required: true, test: { ...count, measure: 'false-positives' } },
    { key: 'recall', required: true, test: count },
    { key: 'recall-confirmation', required: true, test: count },
    { key: 'cost', required: false, test: cost },
    { key: 'diagnostic', required: false, test: { ...count, measure: 'links-found' } },
  ];
  const cheapButWrong = await context([
    observation('recall-pass'),
    observation('precision-pass', { measure: 'false-positives' }),
    observation('diagnostic-pass', { measure: 'links-found' }),
    observation('recall-fail', { value: 2 }),
    observation('precision-fail', { measure: 'false-positives', value: 2 }),
  ], { measurements: [{ measure: 'cost', unit: 'AUD', value: 0, source: 'Execution invoice' }] });
  const considered = evaluate(requirements, cheapButWrong);
  assert.equal(considered.summary, 'contested');
  assert.deepEqual(considered.criteria.map(({ key, required, status }) => [key, required, status]), [
    ['precision', true, 'contested'], ['recall', true, 'contested'], ['recall-confirmation', true, 'contested'],
    ['cost', false, 'met'], ['diagnostic', false, 'met'],
  ]);
  assert.deepEqual(considered.supports, ['recall-pass', 'precision-pass']);
  assert.deepEqual(considered.refutes, ['recall-fail', 'precision-fail']);
  const absent = { key: 'absent', required: true, test: { ...count, measure: 'unobserved' } };
  assert.equal(evaluate([absent, ...requirements], cheapButWrong).summary, 'contested');
  const stricter = { key: 'stricter', required: true, test: { ...count, op: 'min', target: 3 } };
  assert.equal(evaluate([absent, ...requirements, stricter], cheapButWrong).summary, 'missed');
  const resource = { key: 'budget', required: true, test: cost };
  assert.deepEqual(evaluate([resource], cheapButWrong).supports, []);
  assert.equal(evaluate([resource, absent], cheapButWrong).summary, 'unknown');
  assert.equal(evaluate([resource], cheapButWrong).summary, 'met');
});
