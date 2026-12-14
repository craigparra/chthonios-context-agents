import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { sha256 } from '../../src/kit/version.js';
import { reviewGoal } from '../../src/review/report.js';
import { prepare } from '../../src/trial/prepare.js';
import { record } from '../../src/trial/record.js';
import { openRun } from '../../src/trial/run.js';
import { seal } from '../../src/trial/storage.js';
import { completedPair, completedRepeat, observe, preparedA, setupTrial } from './fixtures.js';

test('a moved run retains all files and verifies without original directories', async t => {
  const args = await preparedA(t);
  const execution = await record(args);
  const dir = setupTrial(t).root + '/moved';
  fs.renameSync(args.out, dir);
  fs.rmSync(args.paths.root, { recursive: true });
  const run = await openRun(dir);
  assert.equal(run.dir, dir);
  assert.deepEqual(run.execution, execution);
  assert.equal(run.digest, seal(execution).digest);
  assert.ok(!JSON.stringify(execution).includes(args.paths.root));
  assert.deepEqual(run.snapshot.prefix, execution.prefix);
  for (const [file, reason] of [
    ['task.json', /task/], ['inputs/graph.json', /TA/], ['outputs/answer.json', /A1.*answer/],
  ]) {
    const path = dir + '/' + file;
    const bytes = fs.readFileSync(path);
    fs.appendFileSync(path, '!');
    await assert.rejects(openRun(dir), reason);
    fs.writeFileSync(path, bytes);
  }
});

test('verification checks both prefixes, preserves assessor additions and rejects invalid suffixes', async t => {
  const args = await preparedA(t);
  const execution = await record(args);
  const review = args.out + '/review.jsonl';
  const bytes = fs.readFileSync(review);
  fs.writeFileSync(review, bytes.toString().replace('Read the graph.', 'Read the graphs.'));
  await assert.rejects(openRun(args.out), /prefix/i);
  fs.writeFileSync(review, bytes);
  observe(args.out, 'A1', 30, 1);
  fs.appendFileSync(review, JSON.stringify({
    pos: 31, at: '2026-12-14T01:00:31Z', id: 'W', actor: 'board', kind: 'withdraw', reason: 'Pause.', target: 'G1',
  }) + '\n');
  const run = await openRun(args.out);
  assert.deepEqual(run.execution, execution);
  assert.equal(run.snapshot.prefix.pos, 31);
  assert.equal(run.execution.prefix.pos, 29);
  assert.equal(run.execution.authority.status, 'within');
  fs.appendFileSync(review, '{"pos":32}\n');
  await assert.rejects(openRun(args.out), /kind/);
});

test('even a resealed execution must agree with its declarations, retained files and bound history', async t => {
  const args = await preparedA(t);
  const actual = await record(args);
  const file = args.out + '/execution.json';
  fs.writeFileSync(file, JSON.stringify({ ...seal(actual), outputs: [] }));
  await assert.rejects(openRun(args.out), /digest/);
  for (const mutate of [
    body => { body.extra = true; },
    body => { body.result.extra = true; },
    body => { body.receipt.extra = true; },
    body => { body.receipt.prefix.sha256 = sha256('other'); },
    body => { body.start.inputs = []; },
    body => { body.finish.reason = 'Other'; },
    body => { body.authority.status = 'outside'; },
    body => { body.index[0].origin.kind = 'recorder'; },
    body => { body.outputs[0].sha256 = sha256('other'); },
    body => { body.use.claims = []; },
    body => { body.result.startReason = 'Other'; },
    body => { body.gaps = []; },
  ]) {
    const body = structuredClone(actual);
    mutate(body);
    fs.writeFileSync(file, JSON.stringify(seal(body)));
    await assert.rejects(openRun(args.out), undefined, String(mutate));
  }
});

test('paired observations retain direct and downstream evidence without parent credit', async t => {
  const { b } = await completedPair(t);
  const { snapshot: { history } } = await openRun(b);
  const direct = reviewGoal(history, 'I1').direct.slice(-2);
  assert.deepEqual(direct.map(o => [o.trial, o.value]), [['A1', 1], ['B1', 0]]);
  for (const [goal, producer, observed] of [['S1', 'TA', 'obs-A1'], ['S2', 'TB', 'obs-B1']]) {
    const { downstream } = reviewGoal(history, goal);
    assert.deepEqual(downstream.filter(o => o.id.startsWith('obs-')).map(o => o.id), [observed]);
    assert.deepEqual(downstream.at(-1).producers, [{ goal, trial: producer, output: 'graph' }]);
  }
  assert.deepEqual(reviewGoal(history, 'D1').direct, []);
});

test('a repeat keeps first bindings even after losing earlier runs and skipping graph A', async t => {
  const pair = await completedPair(t);
  const { a, b, paths } = pair;
  const first = await openRun(a);
  fs.rmSync(a, { recursive: true });
  const repeat = await completedRepeat(pair);
  const second = await openRun(b);
  fs.rmSync(b, { recursive: true });
  const baseline = await openRun(repeat);
  const { execution } = baseline;
  assert.equal(execution.receipt.baseline.digest, second.digest);
  assert.deepEqual(execution.receipt.request.inputs, paths.b.inputs);
  assert.equal(execution.receipt.taskSha256, first.execution.receipt.taskSha256);
  assert.notEqual(execution.outputs[0].sha256, second.execution.outputs[0].sha256);
  assert.deepEqual(execution.index.slice(0, 2), first.execution.index);
  assert.deepEqual(execution.index.map(item => item.origin.trial), ['A1', 'A1', 'B1', 'B1', 'B2']);
  const changed = { ...paths.a.inputs[0], sha256: sha256('graph B') };
  const variant = {
    ...paths.b, trial: 'again-A', commission: 'AGAIN', at: '2026-12-14T01:00:37Z', inputs: [changed],
  };
  fs.writeFileSync(paths.request, JSON.stringify(variant));
  const next = { ...paths, review: repeat + '/review.jsonl', baseline, files: paths.filesB, out: paths.root + '/again' };
  await assert.rejects(prepare(next), /Conflicting.*TA/);
  fs.writeFileSync(paths.request, JSON.stringify({ ...variant, inputs: paths.a.inputs }));
  assert.deepEqual((await prepare({ ...next, files: paths.files })).index, execution.index);
});
