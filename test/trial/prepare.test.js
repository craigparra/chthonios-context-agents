import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { sha256 } from '../../src/kit/version.js';
import { assessUse } from '../../src/trial/bindings.js';
import { advance, historyOf } from '../../src/trial/history.js';
import { prepare, verifyPreparation, verifyReceipt } from '../../src/trial/prepare.js';
import { jsonBytes, readFile, seal } from '../../src/trial/storage.js';
import { exampleRequest, pairHistory, setupTrial } from './fixtures.js';

function writeRequest(paths, request) {
  fs.writeFileSync(paths.request, jsonBytes(request));
}

test('two private preparations can describe the same public task', async t => {
  const a = setupTrial(t);
  const b = setupTrial(t);
  fs.writeFileSync(a.files + '/unlisted', 'hidden');
  const receipt = await prepare(a);
  assert.equal(receipt.check.status, 'within');
  assert.equal(receipt.baseline, null);
  assert.deepEqual(receipt.index, [{
    ref: a.a.inputs[0].ref, sha256: sha256('graph A'), origin: { kind: 'coordinator', trial: 'A1' },
  }]);
  assert.ok(receipt.gaps.some(gap => gap.field === 'settings.modelRevision'));
  assert.deepEqual(readFile(a.review), pairHistory());
  assert.deepEqual(await prepare(b), receipt);
  assert.deepEqual(readFile(a.out + '/receipt.json'), readFile(b.out + '/receipt.json'));
  const task = readFile(a.out + '/work/task.json');
  assert.deepEqual(task, readFile(b.out + '/work/task.json'));
  assert.deepEqual(JSON.parse(task), {
    task: receipt.check.commission.task, requested: 'answer', instructions: a.a.instructions,
  });
  assert.doesNotMatch(task.toString(), /Volume Metrics|Billing|A1|OA1|baseline|PAIR/);
  assert.deepEqual(fs.readdirSync(a.out + '/work').sort(), ['inputs', 'task.json']);
  assert.deepEqual(fs.readdirSync(a.out + '/work/inputs'), ['graph.json']);
  assert.equal(readFile(a.out + '/work/inputs/graph.json').toString(), 'graph A');
  fs.writeFileSync(a.out + '/work/inputs/graph.json', 'changed');
  fs.rmSync(a.out + '/work', { recursive: true });
  const snapshot = await historyOf(readFile(a.review));
  const verified = await verifyPreparation(a.out, snapshot);
  assert.deepEqual(verified.receipt, receipt);
  assert.deepEqual(verified.retained, new Map([['task.json', task], ['inputs/graph.json', Buffer.from('graph A')]]));
  fs.writeFileSync(a.out + '/inputs/graph.json', 'changed');
  await assert.rejects(verifyPreparation(a.out, snapshot), /TA/);
});

test('empty selection is valid and copies no material', async t => {
  const paths = setupTrial(t);
  writeRequest(paths, { ...paths.a, inputs: [] });
  assert.deepEqual((await prepare(paths)).index, []);
  assert.deepEqual(fs.readdirSync(paths.out + '/work'), ['task.json']);
});

test('the files root is checked before reading the review or request', async t => {
  const paths = setupTrial(t);
  const invalid = { ...paths, files: paths.request };
  writeRequest(paths, {});
  await assert.rejects(prepare(invalid), /Expected a directory/);
  fs.writeFileSync(paths.review, 'invalid review');
  await assert.rejects(prepare(invalid), /Expected a directory/);
  assert.equal(fs.existsSync(paths.out), false);
});

test('invalid proposals and unverifiable inputs leave no destination', async t => {
  const paths = setupTrial(t);
  for (const [change, error] of [
    [{ actor: 'checker' }, /recipient/], [{ intent: 'repeat' }, /baseline/],
    [{ inputs: [{ ...paths.a.inputs[0], sha256: sha256('changed') }] }, /TA/],
    [{ inputs: [{ ...paths.a.inputs[0], path: 'missing' }] }, /TA/],
  ]) {
    writeRequest(paths, { ...paths.a, ...change });
    await assert.rejects(prepare(paths), error);
    assert.equal(fs.existsSync(paths.out), false);
  }
});

async function next(t, changes = {}) {
  const paths = setupTrial(t);
  const receipt = await prepare(paths);
  const result = {
    ...paths.actual, taskSha256: receipt.taskSha256, settings: { provider: 'local', model: 'reported' }, ...changes,
  };
  const use = assessUse(receipt, result);
  const { snapshot } = await advance(await historyOf(pairHistory()), paths.a, result, use);
  fs.writeFileSync(paths.review, snapshot.bytes);
  const execution = { receipt, result, use, prefix: snapshot.prefix, index: receipt.index, gaps: use.gaps };
  const baseline = { dir: paths.out, execution, snapshot, digest: seal(execution).digest };
  const repeat = { ...paths.b, intent: 'repeat' };
  delete repeat.inputs;
  writeRequest(paths, repeat);
  return { ...paths, out: paths.root + '/prep-b', files: paths.filesB, baseline, repeat };
}

test('inherit actual inputs from retained bytes and override individual reported settings', async t => {
  const paths = await next(t);
  writeRequest(paths, { ...paths.repeat, settings: { provider: null } });
  const receipt = await prepare(paths);
  assert.deepEqual(receipt.request.settings, { provider: null, model: 'reported' });
  assert.deepEqual(receipt.request.inputs, paths.a.inputs);
  assert.deepEqual(receipt.index, paths.baseline.execution.index);
  assert.deepEqual(receipt.baseline, { trial: 'A1', digest: paths.baseline.digest, gaps: [], reselected: [] });
  assert.deepEqual(readFile(paths.out + '/work/task.json'), readFile(paths.baseline.dir + '/task.json'));
  assert.equal(readFile(paths.out + '/work/inputs/graph.json').toString(), 'graph A');
});

test('an empty actual selection supersedes the offer without losing its binding', async t => {
  const paths = await next(t, { inputs: [] });
  const receipt = await prepare(paths);
  assert.deepEqual(receipt.request.inputs, []);
  assert.deepEqual(receipt.index, paths.baseline.execution.index);
});

test('a variant keeps the original check verifiable after history advances', async t => {
  const paths = await next(t);
  const { dir, execution, snapshot } = paths.baseline;
  await verifyReceipt(execution.receipt, dir, snapshot);
  writeRequest(paths, paths.b);
  const receipt = await prepare(paths);
  assert.deepEqual(receipt.index.map(item => item.ref.trial), ['TA', 'TB']);
  assert.deepEqual(readFile(paths.out + '/work/task.json'), readFile(dir + '/task.json'));
  assert.deepEqual((await verifyPreparation(paths.out, snapshot)).receipt, receipt);
});

test('a baseline requires repeat or variant, a matching prefix and consistent prior bindings', async t => {
  const paths = await next(t);
  writeRequest(paths, paths.a);
  await assert.rejects(prepare(paths), /initial/);
  writeRequest(paths, { ...paths.b, inputs: [{ ...paths.b.inputs[0], ref: paths.a.inputs[0].ref }] });
  await assert.rejects(prepare(paths), /Conflicting.*TA/);
  fs.writeFileSync(paths.review, paths.baseline.snapshot.bytes.toString().replace('Billing', 'Other'));
  await assert.rejects(prepare(paths), /prefix/);
});

test('unknown or changed use requires explicit replacements and discloses intended reselections', async t => {
  const { ref, sha256: hash } = exampleRequest().inputs[0];
  const mixed = [{ ref, sha256: hash }, { ref: { trial: 'TB', output: 'graph' }, sha256: sha256('graph B') }];
  for (const inputs of [null, mixed, [{ ref, sha256: null }], [{ ref, sha256: sha256('changed') }]]) {
    const paths = await next(t, { inputs });
    await assert.rejects(prepare(paths), /inputs/);
    writeRequest(paths, { ...paths.repeat, inputs: paths.a.inputs });
    const receipt = await prepare({ ...paths, files: paths.root + '/material-a' });
    assert.deepEqual(receipt.baseline.gaps, paths.baseline.execution.gaps);
    assert.ok(receipt.baseline.reselected.some(item => item.field === 'inputs'));
  }
  for (const taskSha256 of [null, sha256('changed')]) {
    const paths = await next(t, { taskSha256 });
    await assert.rejects(prepare(paths), /instructions/);
    writeRequest(paths, { ...paths.repeat, instructions: paths.a.instructions });
    const receipt = await prepare(paths);
    assert.ok(receipt.baseline.reselected.some(item => item.field === 'instructions'));
  }
});

test('inherited bytes must still agree with the verified baseline at staging', async t => {
  const paths = await next(t);
  fs.writeFileSync(paths.baseline.dir + '/inputs/graph.json', 'changed');
  await assert.rejects(prepare(paths), /TA/);
  assert.equal(fs.existsSync(paths.out), false);
});

test('verify seals, recomputed terms, index and retained task independently', async t => {
  const paths = setupTrial(t);
  const receipt = await prepare(paths);
  const snapshot = await historyOf(pairHistory());
  fs.writeFileSync(paths.out + '/receipt.json', jsonBytes({ ...seal(receipt), gaps: [] }));
  await assert.rejects(verifyPreparation(paths.out, snapshot), /digest/);
  for (const change of [
    { check: {} }, { taskSha256: sha256('changed') }, { index: [] }, { gaps: [] },
    { request: { ...receipt.request, extra: true } }, { extra: true },
  ]) {
    await assert.rejects(verifyReceipt({ ...receipt, ...change }, paths.out, snapshot));
  }
  fs.writeFileSync(paths.out + '/task.json', 'changed');
  await assert.rejects(verifyReceipt(receipt, paths.out, snapshot), /task/);
});
