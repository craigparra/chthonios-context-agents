import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { prepare } from '../../src/benchmark/prepare.js';
import { historyOf } from '../../src/trial/history.js';
import { prepare as prepareTrial } from '../../src/trial/prepare.js';
import { openRun } from '../../src/trial/run.js';
import { jsonBytes } from '../../src/trial/storage.js';
import { captureAttempt, caseFiles, registered } from './fixtures.js';

const at = '2026-12-15T01:00:01Z';
const withdrawal = { kind: 'withdraw', id: 'pause', actor: 'board', target: 'G1' };

function optionsFor(benchmark, number = 1, changes = {}) {
  const { paths, file, review, study } = benchmark;
  return {
    review, study: paths.out, number, at,
    files: caseFiles(benchmark, study.slots[number - 1].caseId),
    out: file('prep-' + number), ...changes,
  };
}

function assigned({ request }, changes = {}) {
  const { trial, actor, commission, inputs } = request;
  return { kind: 'start', id: trial, actor, commission, inputs: inputs.map(input => input.ref), ...changes };
}

function completed(start) {
  return [start, { kind: 'finish', id: 'end-' + start.id, trial: start.id, actor: start.actor, result: 'failure', outputs: [] }];
}

async function extended(benchmark, name, ...records) {
  const { bytes, prefix } = await historyOf(fs.readFileSync(benchmark.review));
  const review = benchmark.file(name + '.jsonl');
  fs.writeFileSync(review, Buffer.concat([bytes, ...records.map((entry, index) =>
    jsonBytes({ pos: prefix.pos + index + 1, at, reason: 'Record actual study work.', ...entry }),
  )]));
  return review;
}

test('repreparing before capture consumes nothing', async t => {
  const benchmark = await registered(t, {
    changeDesign: design => design.cases.forEach(item => item.inputs.pop()),
  });
  const { file, study, snapshot } = benchmark;
  const options = optionsFor(benchmark);
  fs.writeFileSync(path.join(options.files, 'checker-key.json'), 'Private answers.');
  const first = await prepare(options);
  const secondDir = file('rebuilt');
  assert.deepEqual(await prepare({ ...options, out: secondDir }), first);
  assert.deepEqual(fs.readFileSync(options.review), snapshot.bytes);
  assert.equal(first.request.intent, 'initial');
  assert.deepEqual(first.request, { ...study.slots[0].request, at: options.at });
  assert.equal(first.baseline, null);

  const work = path.join(options.out, 'work');
  const task = JSON.parse(fs.readFileSync(path.join(work, 'task.json')));
  const tree = fs.readdirSync(work, { recursive: true }).sort();
  const workFiles = tree.filter(entry => !fs.lstatSync(path.join(work, entry)).isDirectory());
  assert.deepEqual(Object.keys(task).sort(), ['instructions', 'requested', 'task']);
  assert.deepEqual(task, {
    instructions: study.slots[0].request.instructions,
    requested: 'answer', task: 'Identify consumers affected by changing orderNumber.',
  });
  assert.deepEqual(tree, ['inputs', 'inputs/graph.json', 'task.json']);
  assert.deepEqual(workFiles, ['inputs/graph.json', 'task.json']);
  assert.deepEqual(fs.readFileSync(path.join(work, 'inputs/graph.json')), benchmark.files.get('billing').get('graph.json'));
});

test('only the next permissible start is offered', async t => {
  const benchmark = await registered(t);
  const { file, study, paths } = benchmark;
  const [first] = study.slots;
  const options = optionsFor(benchmark);
  const extra = index => assigned(first, { id: 'extra-' + index });
  const wrongFiles = file('wrong');
  fs.mkdirSync(wrongFiles);
  fs.writeFileSync(path.join(wrongFiles, 'graph.json'), '{}');
  const firstCompleted = completed(assigned(first));
  const [skip, earlyTime, openExtra, alreadyStarted, heldOutTooSoon,
    withdrawn, exhausted, finishedStudy, wrongBytes, nestedDestination] = [
    optionsFor(benchmark, 2),
    { ...options, review: await extended(benchmark, 'later-review', {
      kind: 'correction', id: 'later-note', actor: 'board', target: 'I1', note: 'Record a later entry.',
      at: '2026-12-15T01:00:02Z',
    }) },
    { ...options, review: await extended(benchmark, 'extra-open', extra(0)) },
    { ...options, review: await extended(benchmark, 'started', ...firstCompleted) },
    optionsFor(benchmark, 5, { review: await extended(benchmark, 'development-open',
      ...study.slots.slice(0, 3).flatMap(slot => completed(assigned(slot))), assigned(study.slots[3])) }),
    { ...options, review: await extended(benchmark, 'withdrawn', withdrawal) },
    { ...options, review: await extended(benchmark, 'exhausted', ...[1, 2, 3, 4].flatMap(index => completed(extra(index)))) },
    { ...options, review: await extended(benchmark, 'finished', ...study.slots.flatMap(slot => completed(assigned(slot)))) },
    { ...options, files: wrongFiles },
    { ...options, out: path.join(options.files, 'prep') },
  ];
  for (const [bad, reason] of [
    [skip, /slot 1/], [earlyTime, /precedes/], [openExtra, /outstanding/i], [alreadyStarted, /slot 2/],
    [heldOutTooSoon, /development/], [withdrawn, /withdrawn/], [exhausted, /exhausted/], [finishedStudy, /all.*started/i],
    [wrongBytes, /SHA-256/], [nestedDestination, /overlaps/],
    [{ ...options, out: path.join(paths.out, 'prep') }, /overlaps/],
    [{ ...options, at: '2026-12-16T00:00:00Z' }, /expired|window/i],
    [{ ...options, review: await extended(benchmark, 'reserved-id', {
      kind: 'correction', id: first.request.trial, actor: 'board', target: 'I1', note: 'Reserved identity reused.',
    }) }, /reserved trial ID/i],
  ]) {
    await assert.rejects(prepare(bad), reason);
    assert.equal(fs.existsSync(bad.out), false);
  }
});

test('an ordinary captured failure consumes the slot and the next preparation protects the run', async t => {
  const benchmark = await registered(t);
  const options = optionsFor(benchmark);
  const receipt = await prepare(options);
  const failed = await captureAttempt(benchmark, options, receipt, { result: 'failure', outputs: [] });
  assert.equal(failed.execution.authority.status, 'within');
  assert.equal((await openRun(failed.out)).execution.finish.result, 'failure');
  const next = optionsFor(benchmark, 2, { review: failed.review });
  await assert.rejects(prepare({ ...next, out: path.join(failed.out, 'next') }), /overlaps/);
  assert.equal((await prepare(next)).request.trial, benchmark.study.slots[1].request.trial);
});

test('ordinary capture rechecks a withdrawal after preparation', async t => {
  const benchmark = await registered(t);
  const options = optionsFor(benchmark);
  const receipt = await prepare(options);
  const review = await extended(benchmark, 'paused-before-capture', withdrawal);
  const captured = await captureAttempt(benchmark, { ...options, review }, receipt);
  assert.equal(captured.execution.receipt.check.status, 'within');
  assert.equal(captured.execution.authority.status, 'outside');
  assert.match(captured.execution.authority.reasons.join(', '), /withdrawn/);
});

test('after completing slots 1, 3 and 2, slot 4 uses only its frozen request', async t => {
  const benchmark = await registered(t);
  const { file, study } = benchmark;
  const first = optionsFor(benchmark);
  const one = await captureAttempt(benchmark, first, await prepare(first));

  const third = optionsFor(benchmark, 3, { review: one.review });
  const declaration = file('third-request.json');
  fs.writeFileSync(declaration, jsonBytes({ ...study.slots[2].request, at }));
  const three = await captureAttempt(benchmark, third, await prepareTrial({ ...third, request: declaration }));

  const second = optionsFor(benchmark, 2, { review: three.review });
  const two = await captureAttempt(benchmark, second, await prepare(second), {
    settings: { model: 'drifted', modelRevision: 'unregistered-model', kit: [] },
  });
  const fourth = optionsFor(benchmark, 4, { review: two.review });
  const next = await prepare(fourth);
  assert.deepEqual(next.request, { ...study.slots[3].request, at });
  assert.equal(next.request.intent, 'initial');
  assert.equal(next.baseline, null);
});
