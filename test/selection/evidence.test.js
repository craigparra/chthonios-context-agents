import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { prepare } from '../../src/benchmark/prepare.js';
import { define as defineStudy } from '../../src/benchmark/study.js';
import { define as defineAudit } from '../../src/evaluation/audit.js';
import { define as defineCard } from '../../src/scorecard/card.js';
import { loadView, restrictBatch, subset } from '../../src/selection/evidence.js';
import { makeEvent, publishEvent } from '../../src/selection/event.js';
import { policyFor } from '../../src/selection/policy.js';
import { refKey } from '../../src/trial/bindings.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes } from '../../src/trial/storage.js';
import { assessAttempt, captureAttempt, caseFiles, observeAttempt } from '../benchmark/fixtures.js';
import { scenario } from '../evaluation/fixtures.js';
import { setupScorecard } from '../scorecard/fixtures.js';
import { at, declarationFor, fixture } from './fixtures.js';

function writeIndex(file, name, values = {}) {
  const index = file(name + '.json');
  fs.writeFileSync(index, jsonBytes({
    format: 'chthonios-selection-index/1', events: [], studies: [], audits: [], runs: [], assessments: [], ...values,
  }));
  return index;
}

async function policyRecord(t) {
  const { bytes, definition, design } = fixture();
  const lines = bytes.toString().trimEnd().split('\n').map(line => JSON.parse(line));
  lines.at(-1).pos = 37;
  const bytesWithoutLF = Buffer.concat(lines.map(jsonBytes)).subarray(0, -1);
  const files = setupScorecard(t, { bytes: bytesWithoutLF, definition });
  const { file, review, out: cardDir } = files;
  const snapshot = await historyOf(bytesWithoutLF);
  const request = declarationFor(snapshot, design, await defineCard(files));
  const policy = policyFor(snapshot, request);
  const policyEvent = await makeEvent(snapshot, {
    scope: policy.key, action: 'define', target: policy.scope.goal, request, bindings: [], result: policy,
  });
  const input = file('request.json');
  fs.writeFileSync(input, jsonBytes(request));
  const options = { review, input, index: writeIndex(file, 'empty'), out: file('policy'), paths: [] };
  publishEvent(policyEvent, options);
  return { file, policyEvent, bytesWithoutLF, design, cardDir, options };
}

test('one exact successor and one evidence identity survive relocation', async t => {
  const { file, policyEvent, bytesWithoutLF, design, cardDir } = await policyRecord(t);
  const originalLength = bytesWithoutLF.length;
  const snapshot = policyEvent.next;
  const index = writeIndex(file, 'index', { events: ['policy'] });
  const original = await loadView(snapshot, index);
  fs.cpSync(file('policy'), file('moved/elsewhere'), { recursive: true });
  const moved = await loadView(snapshot, writeIndex(file, 'moved/index', { events: ['elsewhere'] }));
  assert.deepEqual(moved.bindings, original.bindings);
  assert.deepEqual(moved.events.get('P26').record, policyEvent.record);
  assert.deepEqual(policyEvent.next.bytes.subarray(0, originalLength), bytesWithoutLF);
  assert.equal(policyEvent.finding.pos, 38);
  assert.deepEqual(policyEvent.next.bytes.subarray(originalLength), Buffer.concat([Buffer.from('\n'), jsonBytes(policyEvent.finding)]));

  const events = (name, ...events) => ({ snapshot, index: writeIndex(file, name, { events }) });
  const alias = events('alias', 'policy', 'Policy');
  const duplicate = events('duplicate', 'policy', 'moved/elsewhere');
  const missingPath = events('missing', 'absent');
  const alteredPrefix = { index, snapshot: await historyOf(Buffer.concat([Buffer.from(' '), snapshot.bytes])) };
  const forged = { ...policyEvent.finding, reason: 'A different reason.' };
  const forgedFinding = { index, snapshot: await historyOf(Buffer.concat([bytesWithoutLF, Buffer.from('\n'), jsonBytes(forged)])) };
  fs.symlinkSync(file('policy'), file('link'));
  const symlink = events('symlink', 'link');
  const studies = ['study', 'another'];
  let review = file('policy/review.jsonl');
  for (const dir of studies) {
    fs.writeFileSync(file('design.json'), jsonBytes(design));
    await defineStudy({ review, design: file('design.json'), card: cardDir, out: file(dir) });
    review = file(dir + '/review.jsonl');
    design.id = 'B27';
    design.cases[0].inputs[0].sha256 = 'a'.repeat(64);
  }
  const conflictingRef = {
    snapshot: await historyOf(fs.readFileSync(review)), index: writeIndex(file, 'conflict', { studies, events: ['policy'] }),
  };
  for (const bad of [alias, duplicate, missingPath, alteredPrefix, forgedFinding, symlink, conflictingRef]) {
    await assert.rejects(loadView(bad.snapshot, bad.index));
  }
});

test('event records and their exact successors are canonical and protected', async t => {
  const { file, policyEvent, options } = await policyRecord(t);
  const { next, record } = policyEvent;
  const index = writeIndex(file, 'index', { events: ['policy'] });
  const review = file('policy/review.jsonl');
  const recordPath = file('policy/selection.json');
  assert.throws(() => publishEvent(policyEvent, options), /already exists/);
  const nested = { ...options, review, out: file('policy/nested') };
  const { paths } = await loadView(next, index);
  assert.throws(() => publishEvent(policyEvent, nested), /overlaps/);
  assert.throws(() => publishEvent(policyEvent, {
    ...options, out: nested.out, paths,
  }), /overlaps/);
  assert.equal(fs.existsSync(nested.out), false);

  for (const changed of [
    next.bytes.subarray(0, -1), Buffer.concat([next.bytes, Buffer.from('\n')]),
  ]) {
    fs.writeFileSync(review, changed);
    await assert.rejects(loadView(next, index), /successor/);
  }
  fs.writeFileSync(review, next.bytes);
  await assert.rejects(loadView(await historyOf(next.bytes.subarray(0, -1)), index), /successor/);
  fs.writeFileSync(recordPath, JSON.stringify(record, null, 2));
  await assert.rejects(loadView(next, index), /canonical/);
  fs.writeFileSync(recordPath, jsonBytes({ ...record, result: { altered: true } }));
  await assert.rejects(loadView(next, index), /digest mismatch/);
  fs.writeFileSync(recordPath, jsonBytes(record));
  for (const override of [{ extra: true }, { events: ['../policy'] }, { events: ['/absolute'] },
    { events: ['policy', 'policy/child'] }, { events: ['policy'], runs: ['policy'] }]) {
    await assert.rejects(loadView(next, writeIndex(file, 'invalid', override)));
  }
});

test('an older view selects only its bound records, complete findings and execution bytes', async t => {
  const { file, design, policyEvent, cardDir } = await policyRecord(t);
  const original = { events: ['policy'], studies: ['study'] };
  fs.writeFileSync(file('design.json'), jsonBytes(design));
  const study = await defineStudy({
    review: file('policy/review.jsonl'), card: cardDir, design: file('design.json'), out: file('study'),
  });
  const review = file('study/review.jsonl');
  const registered = await historyOf(fs.readFileSync(review));
  const before = await loadView(registered, writeIndex(file, 'original', original));
  const benchmark = { file, design, files: fixture().files, paths: { card: cardDir } };
  const options = {
    review, study: file('study'), number: 1, at: at('03:02'), files: caseFiles(benchmark, 'billing'), out: file('prep'),
  };
  const receipt = await prepare(options);
  const run = await captureAttempt(benchmark, options, receipt);
  const trial = run.execution.start.id;
  const observed = await observeAttempt(benchmark, run);
  const application = await assessAttempt(benchmark, observed, trial, { run: run.out });
  const assessed = await historyOf(fs.readFileSync(application.review));
  fs.writeFileSync(run.review, assessed.bytes);
  const index = writeIndex(file, 'assessed', {
    ...original, runs: [path.basename(run.out)], assessments: [path.basename(application.dir)],
  });
  const current = await loadView(assessed, index);
  assert.deepEqual(current.batch.runs.get(trial).snapshot.prefix, run.execution.prefix);
  const older = await subset(current, registered.prefix, before.bindings);
  assert.deepEqual(older.bindings, before.bindings);
  assert.deepEqual(older.batch, before.batch);
  const output = refKey({ trial, output: 'answer' });
  assert.equal(older.batch.hashes.has(output), false);
  assert.equal(current.batch.hashes.get(output), run.execution.outputs[0].sha256);
  const onlyRun = current.bindings.filter(item => item.kind === 'run');
  const completed = await subset(current, run.execution.prefix, onlyRun);
  assert.deepEqual(completed.batch.runs, current.batch.runs);
  assert.equal(completed.batch.applications.length, 0);
  assert.deepEqual(restrictBatch(current.batch, new Set()), { runs: new Map(), applications: [], hashes: new Map() });
  assert.deepEqual(restrictBatch(current.batch, new Set([trial])).runs, current.batch.runs);
  assert.equal(older.studies.get('B26').digest, study.digest);
  const withoutFinalLF = async ({ bytes }) => (await historyOf(bytes.subarray(0, -1))).prefix;
  for (const [prefix, bindings] of [
    [assessed.prefix, [{ ...onlyRun[0], digest: 'b'.repeat(64) }]],
    [assessed.prefix, current.bindings.filter(item => item.kind !== 'run')],
    [await withoutFinalLF(assessed), current.bindings],
    [await withoutFinalLF(registered), older.bindings],
    [await withoutFinalLF(policyEvent.next), older.bindings.filter(item => item.kind === 'event')],
    [registered.prefix, onlyRun],
    [assessed.prefix, [...onlyRun, ...onlyRun]],
  ]) await assert.rejects(subset(current, prefix, bindings));
});

test('the audit binds its named study and every retained construction run', async t => {
  // A historical benchmark and its controls remain readable as evidence even
  // though they cannot support a new prospective registration.
  const { file, paths } = await scenario(t);
  const registration = await defineAudit(paths);
  const snapshot = await historyOf(fs.readFileSync(file('audit/review.jsonl')));
  const index = { studies: ['study'], audits: ['audit'] };
  const view = await loadView(snapshot, writeIndex(file, 'index', index));
  const audit = view.audits.get(registration.design.id);
  assert.equal(audit.registration.digest, registration.digest);
  assert.equal(view.batch.runs.size, 0);
  assert.equal(view.bindings.filter(item => item.kind === 'control').length, 3);
  for (const { execution } of audit.materials.controls.runs.values()) {
    const [output] = execution.outputs;
    assert.equal(view.batch.hashes.get(refKey(output.ref)), output.sha256);
  }
  await assert.rejects(subset(view, registration.prefix, view.bindings), /outside/);
  await assert.rejects(subset(view, snapshot.prefix, view.bindings.filter(item => item.kind !== 'control')), /bindings/);
  await assert.rejects(loadView(snapshot, writeIndex(file, 'missing', { audits: ['audit'] })), /study/);
  await assert.rejects(loadView(snapshot, writeIndex(file, 'duplicate', {
    ...index, runs: ['run-control-1'],
  })), /Duplicate/);
  fs.appendFileSync(file('audit/runs/1/outputs/answer.json'), ' ');
  await assert.rejects(loadView(snapshot, file('index.json')), /mismatch/);
});

test('an event retains its complete earlier evidence and keeps the private result out of the finding', async t => {
  const { file, policyEvent, options } = await policyRecord(t);
  const { next, record } = policyEvent;
  const index = writeIndex(file, 'index', { events: ['policy'] });
  const { paths, bindings } = await loadView(next, index);
  const request = {
    format: 'chthonios-selection-decision/1', id: 'withdrawal', at: at('01:30'), actor: 'board', action: 'withdraw',
    policy: 'P26', prefix: next.prefix, previous: record.digest, reason: 'Revise the mandate.',
    uncertainty: 'The scope may be incomplete.', proposal: 'Check the protected goal.', supports: [], refutes: [],
  };
  const args = {
    scope: record.scope, action: request.action, target: request.policy, request, bindings,
    result: { private: 'A private assignment.' },
  };
  const withdrawal = await makeEvent(next, args);
  assert.equal(withdrawal.finding.method, 'selection/1/withdraw/' + record.scope + '/' + withdrawal.record.digest);
  assert.equal(withdrawal.finding.uncertainty, request.uncertainty);
  assert.equal(withdrawal.finding.proposal, request.proposal);
  assert.equal(withdrawal.next.bytes.includes(args.result.private), false);
  fs.writeFileSync(options.input, jsonBytes(request));
  publishEvent(withdrawal, { ...options, review: file('policy/review.jsonl'), index, paths, out: file('withdrawal') });
  const current = await loadView(withdrawal.next, writeIndex(file, 'both', { events: ['withdrawal', 'policy'] }));
  assert.deepEqual([...current.events.keys()], ['P26', 'withdrawal']);
  const previous = await subset(current, withdrawal.record.prefix, withdrawal.record.bindings);
  assert.deepEqual(previous.bindings, bindings);
  await assert.rejects(loadView(withdrawal.next, writeIndex(file, 'incomplete', { events: ['withdrawal'] })), /evidence/);
  await assert.rejects(makeEvent(next, { ...args, request: { ...request, prefix: record.prefix } }), /prefix/);
  await assert.rejects(makeEvent(next, { ...args, request: { ...request, supports: ['P26'] } }), /wrong record kind/);
  await assert.rejects(makeEvent(next, { ...args, result: { hidden: new Map() } }), /JSON/);
});
