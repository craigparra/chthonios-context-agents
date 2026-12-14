import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { sha256 } from '../../src/kit/version.js';
import { compare } from '../../src/trial/compare.js';
import { prepare } from '../../src/trial/prepare.js';
import { record } from '../../src/trial/record.js';
import { openRun } from '../../src/trial/run.js';
import { seal } from '../../src/trial/storage.js';
import { completedPair, completedRepeat, preparedA, setupTrial } from './fixtures.js';

const row = (rows, field) => rows.find(item => item.field === field);

test('the same alias cannot establish equality of unknown builds', async t => {
  const { a, b, paths } = await completedPair(t);
  const report = await compare(a, b);
  const status = key => row(report.conditions, key).status;
  assert.equal(report.corpus, 'orders');
  assert.equal(report.cutoff.pos, 33);
  assert.equal(status('modelRevision'), 'unknown');
  assert.equal(status('model'), 'equal');
  assert.equal(status('inputRefs'), 'changed');
  assert.equal(status('inputSha256[0]'), 'changed');
  assert.equal(status('actor'), 'equal');
  assert.equal(row(report.conditions, 'goal').left, 'I1');
  assert.equal(row(report.conditions, 'directive').right, 'D1');
  assert.equal(status('guidance'), 'equal');
  assert.equal(status('preparedTaskSha256'), 'equal');
  assert.equal(status('taskSha256'), 'equal');
  assert.deepEqual(row(report.conditions, 'preparedInputs').left, paths.a.inputs);
  assert.deepEqual(report.left.direct.map(o => o.value), [1]);
  assert.deepEqual(report.right.direct.map(o => o.value), [0]);
  assert.deepEqual(report.left.downstream, []);
  assert.deepEqual(report.right.downstream, []);
  assert.ok(!JSON.stringify(report).includes(paths.root));
  const moved = setupTrial(t).root + '/moved';
  fs.renameSync(b, moved);
  assert.deepEqual(await compare(a, moved), report);
  fs.appendFileSync(moved + '/outputs/answer.json', 'x');
  await assert.rejects(compare(a, moved), /B1.*answer/);
});

test('a fresh reference can have identical bytes', async t => {
  const first = await preparedA(t);
  await record(first);
  const { paths, actual, out: a } = first;
  const inputs = [{ ...paths.b.inputs[0], sha256: actual.inputs[0].sha256 }];
  fs.writeFileSync(paths.request, JSON.stringify({ ...paths.b, inputs }));
  const review = a + '/review.jsonl';
  const preparation = paths.root + '/second';
  await prepare({ ...paths, review, baseline: await openRun(a), out: preparation });
  fs.writeFileSync(paths.result, JSON.stringify({
    ...actual, trial: 'B1', finish: 'FB1-run', startedAt: paths.b.at, finishedAt: paths.b.at,
    inputs: [{ ref: inputs[0].ref, sha256: inputs[0].sha256 }],
  }));
  const b = paths.root + '/run-b';
  await record({ review, preparation, result: paths.result, files: paths.returned, out: b });
  const { conditions } = await compare(a, b);
  assert.equal(row(conditions, 'inputRefs').status, 'changed');
  assert.equal(row(conditions, 'inputSha256[0]').status, 'equal');
});

test('an intended repeat can change analyst, delivered task and settings and fail', async t => {
  const settings = { model: 'alias', modelRevision: 'v1', tools: [], seed: { applicable: false } };
  const pair = await completedPair(t, { b: { settings } });
  const measurements = [{ measure: 'cost', value: 0, unit: 'USD', source: 'meter' }];
  const repeat = await completedRepeat(pair, {
    actor: 'analyst-b', settings: { ...settings, modelRevision: 'v2', tools: null },
    taskSha256: sha256('edited'), result: 'failure', outputs: [], measurements,
  });
  const { conditions, left, right } = await compare(pair.b, repeat);
  assert.equal(right.intent, 'repeat');
  assert.equal(right.commission, 'AGAIN');
  assert.equal(right.authority.status, 'outside');
  assert.equal(right.finish.result, 'failure');
  assert.deepEqual(right.outputs, []);
  assert.deepEqual(right.measurements, measurements);
  assert.equal(left.measurements, null);
  for (const rows of [conditions, right.deviations]) {
    for (const field of ['actor', 'taskSha256', 'modelRevision']) assert.equal(row(rows, field).status, 'changed');
    for (const field of ['model', 'seed', 'inputRefs']) assert.equal(row(rows, field).status, 'equal');
    assert.equal(row(rows, 'tools').status, 'unknown');
    assert.deepEqual(row(rows, 'tools').left, []);
  }
  assert.equal(row(conditions, 'preparedTaskSha256').status, 'equal');
  assert.equal(row(conditions, 'recipient').right, 'analyst-a');
  for (const field of ['trial', 'commission', 'startedAt', 'result', 'measurements']) assert.ok(!row(conditions, field));
});

test('missing hashes leave individual comparisons unknown without obscuring other reports', async t => {
  const first = { ref: { trial: 'TA', output: 'graph' }, sha256: null, reporter: 'participant' };
  const second = { ref: { trial: 'TB', output: 'graph' }, sha256: sha256('graph B') };
  const { a, b } = await completedPair(t, {
    a: { inputs: [first, second] },
    b: { inputs: [first, second, { ref: null, sha256: null }], taskSha256: null },
  });
  const { conditions, right } = await compare(a, b);
  assert.equal(row(conditions, 'inputRefs').status, 'unknown');
  assert.equal(row(conditions, 'inputRefs[0]').status, 'equal');
  assert.equal(row(conditions, 'inputSha256[0]').status, 'unknown');
  assert.equal(row(conditions, 'inputSha256[1]').status, 'equal');
  assert.equal(row(conditions, 'inputRefs[2]').status, 'unknown');
  assert.equal(row(right.deviations, 'inputSha256[1]').status, 'unknown');
  assert.equal(row(conditions, 'taskSha256').status, 'unknown');
  assert.equal(right.use.claims[0].reporter, 'participant');
  assert.equal(right.start.inputs, null);
});

test('unknown actual inputs and contradicted claims cannot establish input identity', async t => {
  const pair = await completedPair(t, {
    a: { inputs: null },
    b: { inputs: [{ ref: { trial: 'TB', output: 'graph' }, sha256: sha256('edited') }] },
  });
  const { conditions, left, right } = await compare(pair.a, pair.b);
  assert.equal(row(conditions, 'inputRefs').status, 'unknown');
  assert.equal(row(conditions, 'inputSha256[0]').status, 'unknown');
  assert.equal(row(left.deviations, 'inputRefs').status, 'unknown');
  assert.equal(row(right.deviations, 'inputRefs[0]').status, 'unknown');
  assert.equal(row(right.deviations, 'inputSha256[0]').status, 'changed');
  assert.ok(right.gaps.some(gap => gap.reason === 'mismatch'));
});

test('a later binding can contradict one identifiable claim in a partial report', async t => {
  const { a, b } = await completedPair(t, { a: { inputs: [
    { ref: null, sha256: null }, { ref: { trial: 'TB', output: 'graph' }, sha256: sha256('edited') },
  ] } });
  await assert.rejects(compare(a, b), /SHA-256.*graph/);
});

test('later observations follow exact consumers in source order even with the longer history first', async t => {
  const { a, b } = await completedPair(t);
  const { execution } = await openRun(b);
  let pos = 33;
  function append(entry) {
    pos++;
    fs.appendFileSync(b + '/review.jsonl', JSON.stringify({ ...entry, pos, at: '2026-12-14T01:00:' + pos + 'Z' }) + '\n');
  }
  const answer = trial => ({ trial, output: 'answer' });
  const observation = JSON.parse(fs.readFileSync(b + '/review.jsonl', 'utf8').trim().split('\n').at(-1));
  for (const trial of ['A1', 'B1']) append({
    ...observation, id: 'late-' + trial, trial: undefined, subject: 'F' + trial + '-run', source: answer(trial),
  });
  append({ ...execution.receipt.check.commission, id: 'FOLLOW', permitted: ['A1', 'B1'].map(answer) });
  for (const [trial, producer] of [['C', 'A1'], ['D', 'C'], ['E', null]]) {
    append({ ...execution.start, id: trial, commission: 'FOLLOW', inputs: producer && [answer(producer)] });
    append({ ...execution.finish, id: 'finish-' + trial, trial });
    append({ ...observation, id: 'obs-' + trial, trial, subject: trial, source: answer(trial) });
  }
  const { left, right, cutoff } = await compare(b, a);
  assert.equal(cutoff.pos, pos);
  assert.deepEqual(left.direct.map(o => o.id), ['obs-B1', 'late-B1']);
  assert.deepEqual(right.direct.map(o => o.id), ['obs-A1', 'late-A1']);
  assert.deepEqual(left.downstream, []);
  assert.deepEqual(right.downstream.map(o => o.trial), ['C', 'D']);
  assert.deepEqual(right.downstream[1].producers.map(link => link.trial), ['C', 'A1', 'TA']);
  assert.equal(right.downstream[1].goal, 'I1');
});

test('two verified runs from different corpora cannot be compared', async t => {
  const first = await preparedA(t);
  await record(first);
  const other = setupTrial(t);
  fs.writeFileSync(other.review, fs.readFileSync(other.review, 'utf8').replace('"orders"', '"other"'));
  fs.writeFileSync(other.request, JSON.stringify({ ...other.a, corpus: 'other' }));
  await prepare(other);
  const out = other.root + '/run';
  await record({ ...other, files: other.returned, preparation: other.out, out });
  await assert.rejects(compare(first.out, out), /corpus/);
});

test('divergent suffixes and conflicting inherited bindings on unused inputs are rejected', async t => {
  const { a, b } = await completedPair(t);
  const { execution } = await openRun(b);
  const file = b + '/execution.json';
  const original = fs.readFileSync(file);
  for (const index of [execution.index, execution.receipt.index]) index[0].sha256 = sha256('other A');
  fs.writeFileSync(file, JSON.stringify(seal(execution)));
  await assert.rejects(compare(a, b), /Conflicting.*TA/);
  fs.writeFileSync(file, original);
  const review = a + '/review.jsonl';
  fs.writeFileSync(review, fs.readFileSync(review, 'utf8').replace('obs-A1', 'obs-A2'));
  await assert.rejects(compare(a, b), /prefix/);
});
