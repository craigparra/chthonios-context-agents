import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { sha256 } from '../../src/kit/version.js';
import { reviewGoal } from '../../src/review/report.js';
import { prepare } from '../../src/trial/prepare.js';
import { record } from '../../src/trial/record.js';
import { openRun } from '../../src/trial/run.js';
import { observe, pairHistory, preparedA, setupTrial } from './fixtures.js';

test('capture preserves opaque bytes, reported conditions, reasons and zero cost', async t => {
  const args = await preparedA(t, {
    actor: 'analyst-b', settings: { model: 'other', persona: 'analyst' },
    measurements: [{ measure: 'cost', value: 0, unit: 'AUD', source: 'harness' }],
  });
  const answer = Buffer.from([0, 255, 10]);
  fs.writeFileSync(args.files + '/answer.json', answer);
  fs.writeFileSync(args.files + '/unlisted', 'private');
  const execution = await record(args);
  assert.equal(execution.format, 'chthonios-trial-execution/1');
  assert.deepEqual(execution.result, args.actual);
  assert.deepEqual(execution.receipt, args.receipt);
  assert.equal(execution.start.pos, 28);
  assert.equal(execution.start.reason, 'Read the graph.');
  assert.equal(execution.finish.pos, 29);
  assert.equal(execution.finish.reason, 'Returned the impact assessment.');
  assert.equal(execution.authority.status, 'outside');
  assert.match(execution.authority.reasons.join(), /recipient/);
  for (const field of ['actor', 'settings.model', 'settings.modelRevision']) {
    assert.ok(execution.gaps.some(gap => gap.field === field));
  }
  const output = { ref: { trial: 'A1', output: 'answer' }, sha256: sha256(answer) };
  assert.deepEqual(execution.outputs, [output]);
  assert.deepEqual(execution.index, [...args.receipt.index, { ...output, origin: { kind: 'recorder', trial: 'A1' } }]);
  assert.deepEqual(fs.readdirSync(args.out + '/outputs'), ['answer.json']);
  assert.deepEqual(fs.readFileSync(args.out + '/outputs/answer.json'), answer);
  assert.equal(fs.existsSync(args.out + '/work'), false);
  assert.deepEqual(fs.readFileSync(args.review), pairHistory());
  assert.deepEqual((await openRun(args.out)).execution, execution);
});

test('a mismatched digest preserves the claim without assigning producer exposure', async t => {
  const edited = sha256('edited');
  const args = await preparedA(t, {
    taskSha256: edited, inputs: [{ ref: { trial: 'TA', output: 'graph' }, sha256: edited, reporter: 'performer' }],
  });
  fs.writeFileSync(args.preparation + '/work/inputs/graph.json', 'edited');
  const execution = await record(args);
  assert.equal(execution.use.claims[0].check, 'mismatch');
  assert.equal(execution.use.claims[0].reporter, 'performer');
  assert.equal(execution.use.task.check, 'mismatch');
  assert.equal(execution.start.inputs, null);
  assert.equal(execution.index[0].sha256, sha256('graph A'));
  observe(args.out, 'A1', 30, 1);
  const { snapshot } = await openRun(args.out);
  assert.equal(snapshot.trials.get('A1').status, 'indeterminate');
  assert.ok(!reviewGoal(snapshot.history, 'S1').downstream.some(o => o.trial === 'A1'));
  assert.deepEqual(reviewGoal(snapshot.history, 'I1').direct.at(-1).unknown, ['A1']);
});

test('unoffered input is assessed against the commission without binding unverified bytes', async t => {
  const ref = { source: 'order-intake' };
  const args = await preparedA(t, { inputs: [{ ref, sha256: sha256('claim') }] });
  const execution = await record(args);
  assert.deepEqual(execution.start.inputs, [ref]);
  assert.equal(execution.authority.status, 'outside');
  assert.match(execution.authority.reasons.join(), /not permitted/);
  assert.ok(!execution.index.some(item => item.ref.source));
  assert.ok(execution.gaps.some(gap => gap.reason === 'unoffered'));
  assert.ok(execution.gaps.some(gap => gap.reason === 'unused'));
});

test('partial input reports preserve known violations and uncertainty at the original start', async t => {
  const args = await preparedA(t, {
    inputs: [{ ref: { source: 'order-intake' }, sha256: null }, { ref: null, sha256: null }],
  });
  const start = {
    pos: 28, at: args.actual.startedAt, id: 'A1', actor: 'analyst-a', kind: 'start',
    reason: args.actual.startReason, commission: 'PAIR', inputs: null,
  };
  const withdraw = {
    pos: 29, at: args.actual.finishedAt, id: 'W', actor: 'board', kind: 'withdraw', reason: 'Pause.', target: 'G1',
  };
  fs.appendFileSync(args.review, JSON.stringify(start) + '\n' + JSON.stringify(withdraw));
  const execution = await record(args);
  assert.deepEqual(execution.start, start);
  assert.equal(execution.authority.status, 'outside');
  assert.match(execution.authority.reasons.join(), /order-intake.*not permitted.*PAIR/);
  assert.match(execution.authority.reasons.join(), /inputs are unknown/);
  assert.doesNotMatch(execution.authority.reasons.join(), /withdrawn/);
  const reopened = await openRun(args.out);
  assert.deepEqual(reopened.execution, execution);
  assert.equal(reopened.snapshot.trials.get('A1').status, 'indeterminate');
});

test('conflicting digests alone cannot establish use of a prohibited source', async t => {
  const ref = { source: 'order-intake' };
  const args = await preparedA(t, { inputs: ['one', 'two'].map(value => ({ ref, sha256: sha256(value) })) });
  const execution = await record(args);
  assert.equal(execution.authority.status, 'indeterminate');
  assert.deepEqual((await openRun(args.out)).execution, execution);
});

test('reported negative zero in sampling and numeric seed survives capture and replay as zero', async t => {
  const paths = setupTrial(t);
  const settings = { sampling: { temperature: 0 }, seed: 0 };
  fs.writeFileSync(paths.request, JSON.stringify({ ...paths.a, settings }));
  await prepare(paths);
  const declaration = JSON.stringify({ ...paths.actual, settings })
    .replace('"temperature":0', '"temperature":-0.0').replace('"seed":0', '"seed":-0');
  fs.writeFileSync(paths.result, declaration);
  const out = paths.root + '/run';
  const execution = await record({ ...paths, preparation: paths.out, files: paths.returned, out });
  assert.deepEqual((await openRun(out)).execution, execution);
  assert.deepEqual(execution.result.settings, settings);
  assert.ok(!execution.gaps.some(gap => gap.reason === 'changed'));
});

test('a reported change of input order is visible even when every digest matches', async t => {
  const paths = setupTrial(t);
  const inputs = [...paths.a.inputs, { ...paths.b.inputs[0], path: 'other.json' }];
  fs.writeFileSync(paths.files + '/other.json', 'graph B');
  fs.writeFileSync(paths.request, JSON.stringify({ ...paths.a, inputs }));
  await prepare(paths);
  const actual = {
    ...paths.actual, startedAt: '2026-12-14T01:00:28.000Z',
    inputs: inputs.map(({ ref, sha256 }) => ({ ref, sha256 })).reverse(),
  };
  fs.writeFileSync(paths.result, JSON.stringify(actual));
  const execution = await record({ ...paths, preparation: paths.out, files: paths.returned, out: paths.root + '/run' });
  assert.deepEqual(execution.start.inputs.map(ref => ref.trial), ['TB', 'TA']);
  assert.ok(execution.gaps.some(gap => gap.field === 'inputs' && gap.reason === 'changed'));
  assert.ok(!execution.gaps.some(gap => gap.field === 'startedAt'));
});

test('unknown use stays unknown and a failed trial with no files consumes one attempt', async t => {
  const args = await preparedA(t, { inputs: null, outputs: [], result: 'failure', finishReason: 'Timed out.' });
  const execution = await record(args);
  assert.equal(execution.start.inputs, null);
  assert.equal(execution.authority.status, 'indeterminate');
  assert.equal(execution.finish.result, 'failure');
  assert.deepEqual(execution.outputs, []);
  assert.equal(execution.result.measurements, undefined);
  const { snapshot } = await openRun(args.out);
  const review = args.out + '/review.jsonl';
  fs.appendFileSync(review, JSON.stringify({ ...execution.start, pos: 30, at: execution.finish.at, id: 'next' }) + '\n');
  const { paths } = args;
  fs.writeFileSync(paths.request, JSON.stringify({ ...paths.a, trial: 'extra', at: execution.finish.at }));
  await assert.rejects(prepare({ ...paths, review, out: paths.root + '/extra' }), /exhausted/);
  assert.equal(snapshot.trials.get('A1').result, 'failure');
});

test('an existing exact start before withdrawal counts once and cannot be captured twice', async t => {
  const args = await preparedA(t);
  const start = {
    pos: 28, at: args.actual.startedAt, id: 'A1', actor: 'analyst-a', kind: 'start',
    reason: args.actual.startReason, commission: 'PAIR', inputs: [args.actual.inputs[0].ref],
  };
  const withdraw = {
    pos: 29, at: args.actual.finishedAt, id: 'W', actor: 'board', kind: 'withdraw', reason: 'Pause.', target: 'G1',
  };
  fs.appendFileSync(args.review, JSON.stringify(start) + '\n' + JSON.stringify(withdraw));
  const execution = await record(args);
  assert.deepEqual(execution.start, start);
  assert.equal(execution.finish.pos, 30);
  assert.equal(execution.authority.status, 'within');
  assert.deepEqual((await openRun(args.out)).execution, execution);
  const again = { ...args, review: args.out + '/review.jsonl', out: args.out + '-again' };
  await assert.rejects(record(again), /duplicate ID|completion/);
  assert.equal(fs.existsSync(again.out), false);
});

test('capture refuses changed receipts, unavailable outputs and nested destinations', async t => {
  const args = await preparedA(t);
  const out = args.out;
  const receipt = args.preparation + '/receipt.json';
  const saved = fs.readFileSync(receipt);
  fs.writeFileSync(receipt, JSON.stringify({ ...JSON.parse(saved), gaps: [] }));
  await assert.rejects(record(args), /digest/);
  fs.writeFileSync(receipt, saved);
  fs.writeFileSync(args.paths.root + '/execution.json', 'marker');
  await assert.rejects(record(args), /overlap/);
  fs.unlinkSync(args.paths.root + '/execution.json');
  fs.unlinkSync(args.files + '/answer.json');
  await assert.rejects(record(args), /answer/);
  assert.equal(fs.existsSync(out), false);
});
