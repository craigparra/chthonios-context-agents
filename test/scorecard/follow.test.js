import assert from 'node:assert/strict';
import test from 'node:test';
import { follow } from '../../src/scorecard/follow.js';
import { graphExpectation, predictionHistory } from './fixtures.js';

test('only eligible future use tests a prediction', async t => {
  const { latest, application, assessment } = await predictionHistory(t);
  const report = follow(latest, application);
  const use = id => report.uses.find(row => row.trial === id);

  assert.equal(report.status, 'issued');
  assert.equal(use('early').timing, 'prior');
  assert.equal(use('early').completed, true);
  assert.equal(use('early').outcome.status, 'met');
  assert.equal(use('early').verdict, 'unresolved');
  assert.ok(latest.history.byId.get('finish-early').pos > application.finding.pos);
  assert.equal(latest.history.byId.get('later-A').at, application.finding.at);
  assert.equal(use('later-A').timing, 'subsequent');
  assert.equal(use('later-A').verdict, 'contradicts');
  assert.equal(use('later-B').verdict, 'supports');
  assert.equal(use('partial').timing, 'subsequent');
  assert.equal(use('partial').completed, false);
  assert.equal(use('partial').outcome.status, 'met');
  assert.equal(use('partial').verdict, 'unresolved');
  assert.equal(use('zero-exposure').outcome.status, 'unknown');
  assert.equal(use('zero-exposure').outcome.rows[0].decision, 'gap');
  assert.equal(use('zero-exposure').verdict, 'unresolved');
  assert.equal(use('disputed-outcome').outcome.status, 'contested');
  assert.equal(use('disputed-outcome').verdict, 'unresolved');
  assert.deepEqual(report.uses.map(row => row.trial), [
    'early', 'later-A', 'later-B', 'unchecked', 'wrong-scope', 'disputed-condition', 'disputed-outcome',
    'zero-exposure', 'diamond', 'partial',
  ]);
  assert.deepEqual(application.assessment, assessment);
});

test('retains independent condition and outcome records and discloses exclusions', async t => {
  const { latest, application } = await predictionHistory(t);
  const { uses } = follow(latest, application);
  const use = id => uses.find(row => row.trial === id);

  assert.equal(use('unchecked').condition.status, 'unknown');
  assert.deepEqual(use('unchecked').condition.rows, []);
  assert.equal(use('unchecked').verdict, 'unresolved');
  assert.equal(use('wrong-scope').condition.status, 'missed');
  assert.equal(use('wrong-scope').outcome.status, 'missed');
  assert.equal(use('wrong-scope').verdict, 'outside');
  assert.equal(use('disputed-condition').condition.status, 'contested');
  assert.equal(use('disputed-condition').verdict, 'unresolved');
  for (const check of [use('later-B').condition, use('later-B').outcome]) {
    assert.equal(check.status, 'met');
    assert.equal(check.rows[0].record.actor, 'checker');
    assert.equal(check.rows[0].decision, 'pass');
    assert.deepEqual(check.rows.slice(1).map(row => [row.record.actor, row.decision]), [
      ['integration', 'excluded'], ['analyst-a', 'excluded'], ['analyst-b', 'excluded'],
      ['reviewer', 'excluded'], ['board', 'excluded'],
    ]);
  }
});

test('attributes exact consumed outputs and discloses unresolved paths', async t => {
  const { latest, application } = await predictionHistory(t);
  const { uses, unknownInputs } = follow(latest, application);
  const use = id => uses.find(row => row.trial === id);

  assert.equal(uses.filter(row => row.trial === 'diamond').length, 1);
  assert.deepEqual(use('diamond').inputs, [
    { trial: 'left', output: 'answer' }, { trial: 'right', output: 'answer' },
    { trial: 'unknown-parent', output: 'answer' }, { trial: 'old-unknown', output: 'answer' },
  ]);
  assert.deepEqual(use('diamond').producers, [
    { trial: 'left', output: 'answer' }, { trial: 'TA', output: 'graph' },
    { trial: 'right', output: 'answer' }, { trial: 'unknown-parent', output: 'answer' },
    { trial: 'old-unknown', output: 'answer' },
  ]);
  assert.deepEqual(use('diamond').unknown, ['unknown-parent', 'old-unknown']);
  assert.equal(use('diamond').goal, 'I1');
  assert.equal(use('diamond').verdict, 'supports');
  for (const id of ['unrelated', 'different-output', 'permission-only', 'left', 'null-inputs', 'unknown-ancestor']) {
    assert.equal(use(id), undefined);
  }
  const position = id => latest.history.byId.get(id).pos;
  assert.ok(position('old-unknown') < position('FA'));
  assert.ok(position('FA') < position('finish-old-unknown'));
  assert.ok(position('finish-old-unknown') < position('old-ancestor'));
  assert.ok(position('old-candidate') < position('FA'));
  assert.deepEqual(unknownInputs, [
    { trial: 'null-inputs', goal: 'I1', inputs: null, unknown: ['null-inputs'] },
    { trial: 'unknown-ancestor', goal: 'I1', inputs: [{ trial: 'unknown-parent', output: 'answer' }],
      unknown: ['unknown-parent'] },
  ]);
});

test('reports unresolved input candidates when an issued output is unused', async t => {
  const { latest, application } = await predictionHistory(t, { ...graphExpectation, output: 'unused' });
  const report = follow(latest, application);
  assert.equal(report.status, 'issued');
  assert.deepEqual(report.uses, []);
  assert.deepEqual(report.unknownInputs.map(row => row.trial), ['diamond', 'null-inputs', 'unknown-ancestor']);
});

test('checks outcomes without an optional condition', async t => {
  const { when, ...unconditional } = graphExpectation;
  const { latest, application } = await predictionHistory(t, unconditional);
  const unchecked = follow(latest, application).uses.find(row => row.trial === 'unchecked');
  assert.equal(unchecked.condition, null);
  assert.equal(unchecked.verdict, 'supports');
});

test('leaves later consumers untested when the assessment issues no prediction', async t => {
  for (const [expectation, status] of [[null, 'none'], [{ ...graphExpectation, output: 'missing' }, 'output-missing']]) {
    const { latest, application } = await predictionHistory(t, expectation);
    assert.deepEqual(follow(latest, application), { status, uses: [], unknownInputs: [] });
  }
});
