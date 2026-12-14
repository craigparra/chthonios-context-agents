import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { exposure } from '../../src/benchmark/exposure.js';
import { schedule } from '../../src/benchmark/schedule.js';
import { sequence } from '../../src/benchmark/sequence.js';
import { historyOf } from '../../src/trial/history.js';
import { prepare } from '../../src/trial/prepare.js';
import { record } from '../../src/trial/record.js';
import { openRun } from '../../src/trial/run.js';
import { jsonBytes } from '../../src/trial/storage.js';
import { fixture } from './fixtures.js';

const indirect = { source: 'indirect-graph' };
const uncertain = { source: 'uncertain-graph' };
const output = (trial, name = 'answer') => ({ trial, output: name });

async function example({ alias = false, replacement = false } = {}) {
  const { bytes, design } = fixture();
  const [header, ...entries] = bytes.toString('utf8').trimEnd().split('\n').map(line => JSON.parse(line));
  if (alias || replacement) {
    header.sources.push({ id: 'copy', revision: '1', description: 'Another name for a mapping.' });
  }
  if (replacement) {
    // A different candidate input, with distinct bytes and the inherited case scope.
    design.candidates[0].replacements = [{
      caseId: 'indirect', path: 'graph.json', ref: { source: 'copy' }, sha256: 'f'.repeat(64),
    }];
  }
  const original = await historyOf(Buffer.concat([jsonBytes(header), ...entries.map(jsonBytes)]));
  const plan = { design, ...schedule(design, original.history) };
  const { slots } = plan;

  // Sparse positions with tied times force comparisons to use review order.
  const read = (records, base = original) => historyOf(Buffer.concat([base.bytes, ...records.map((row, index) =>
    jsonBytes({ at: design.at, reason: 'Record the experiment history.', ...row, pos: base.prefix.pos + 4 + index * 2 }),
  )]));
  const finding = {
    kind: 'finding', id: design.id, actor: design.author, target: design.goal, interpretation: design.hypothesis,
    method: 'benchmark/1/' + '0'.repeat(64), uncertainty: 'Synthetic history.', proposal: 'Compare the approaches.',
    supports: [], refutes: [],
  };
  const assigned = (number, changes = {}) => {
    const { trial, commission, actor, inputs } = slots[number - 1].request;
    return { kind: 'start', id: trial, commission, actor, inputs: inputs.map(input => input.ref), ...changes };
  };
  const finish = (start, changes = {}) => ({
    kind: 'finish', id: 'end-' + start.id, actor: start.actor, trial: start.id,
    result: 'success', outputs: ['answer'], ...changes,
  });
  const completed = (number, startChanges, finishChanges) => {
    const start = assigned(number, startChanges);
    return [start, finish(start, finishChanges)];
  };
  const through = number => slots.slice(0, number).flatMap(slot => completed(slot.number));
  const commission = (permitted = []) => ({
    ...original.history.byId.get('commission-billing'), id: 'for-architect', actor: 'coordinator',
    recipient: 'architect', permitted, maxTrials: 12,
  });
  const outside = (id, inputs) => ({ kind: 'start', id, commission: 'for-architect', actor: 'architect', inputs });
  return { plan, slots, read, finding, assigned, finish, completed, through, commission, outside };
}

test('finish 3 before starting 2, then resume at 4', async () => {
  const { slots, read, finding, completed } = await example();
  const records = [finding, ...completed(1), ...completed(3)];
  const afterThree = await read(records);
  const order = sequence(afterThree, slots);
  assert.equal(order.next, 2);
  assert.equal(order.byNumber.get(3).premature, true);
  assert.equal(order.byNumber.get(2).displaced, true);
  const afterTwo = await read([...records, ...completed(2, {}, { result: 'failure', outputs: [] })]);
  const resumed = sequence(afterTwo, slots);
  assert.equal(resumed.next, 4);
  assert.deepEqual(resumed.open, []);
  assert.equal(resumed.byNumber.get(2).finish.result, 'failure');
  assert.equal(resumed.byNumber.get(2).blocked, false);
  assert.equal(resumed.byNumber.get(2).premature, false);
});

test('an early held-out start displaces all unfinished lower slots', async () => {
  const { slots, read, finding, assigned, completed, commission, outside } = await example();
  const open = assigned(2);
  const early = assigned(5);
  const snapshot = await read([finding, commission(), outside('unrelated', []), ...completed(1), open, early]);
  const order = sequence(snapshot, slots);
  assert.equal(order.next, 3);
  assert.deepEqual(order.open, [open.id, early.id]);
  assert.deepEqual(order.extra, []);
  assert.equal(order.byNumber.get(1).displaced, false);
  assert.equal(order.byNumber.get(5).premature, true);
  for (const number of [2, 3, 4]) assert.equal(order.byNumber.get(number).displaced, true);
  assert.equal(order.byNumber.get(5).blocked, true);
  assert.match(order.byNumber.get(5).reasons.join(' '), /overlap/i);
});

test('extra work fills no slot and a wrong commission cannot substitute for the assignment', async () => {
  const { slots, read, finding, assigned, finish, commission } = await example();
  const rehearsal = assigned(1, { id: 'rehearsal' });
  const wrong = assigned(1, { commission: 'for-architect', actor: 'architect', inputs: [] });
  const snapshot = await read([finding, commission(), rehearsal, wrong, finish(wrong)]);
  const order = sequence(snapshot, slots);
  assert.equal(order.next, 2);
  assert.deepEqual(order.open, ['rehearsal']);
  assert.deepEqual(order.extra, ['rehearsal']);
  assert.equal(order.byNumber.get(1).start.id, wrong.id);
  assert.equal(order.byNumber.get(1).finish.trial, wrong.id);
  assert.equal(order.byNumber.get(1).blocked, true);
  assert.match(order.byNumber.get(1).reasons.join(' '), /commission/i);
});

test('a reserved ID used by another entry kind leaves its slot blocked and unstarted', async () => {
  const { slots, read, finding, assigned } = await example();
  const reused = { ...finding, id: assigned(1).id };
  const order = sequence(await read([finding, reused]), slots);
  assert.equal(order.next, 1);
  assert.equal(order.byNumber.get(1).start, null);
  assert.equal(order.byNumber.get(1).finish, null);
  assert.equal(order.byNumber.get(1).blocked, true);
  assert.match(order.byNumber.get(1).reasons.join(' '), /reserved/i);
});

test('stop only on the assigned answer path', async () => {
  const { plan, slots, read, finding, completed, through, commission, outside } = await example();
  const fifth = slots[4].request.trial;
  const answer = output(fifth);
  const graph = output(fifth, 'graph');
  const afterFive = [finding, ...through(4), ...completed(5, {}, { outputs: ['answer', 'graph'] }),
    commission([answer, graph])];
  const remaining = slots.slice(5).flatMap(slot => completed(slot.number));
  const answerAlone = await read([...afterFive, outside('consumer', [answer]), ...remaining]);
  const orderA = sequence(answerAlone, slots);
  assert.deepEqual(exposure(answerAlone, plan, orderA).events, []);
  const answerAndGraph = await read([...afterFive, outside('consumer', [answer, graph, graph]), ...remaining]);
  const orderB = sequence(answerAndGraph, slots);
  const result = exposure(answerAndGraph, plan, orderB);
  assert.deepEqual([...result.compromised], [6, 11, 12]);
  assert.equal(result.events[0].family, 'indirect');
  assert.equal(result.events[0].trial, 'consumer');
  assert.equal(result.events[0].pos, answerAndGraph.history.byId.get('consumer').pos);
  assert.equal(result.events[0].evidence.length, 1);
  assert.deepEqual(result.events[0].evidence[0].path, [graph, indirect]);
});

test('prior use is recorded while permitted but unused material produces no event', async () => {
  const { plan, slots, read, finding, through, commission, outside } = await example();
  const prior = [commission([indirect]), outside('unknown-prior', null), outside('no-use', []),
    outside('prior-consumer', [indirect])];
  const snapshot = await read(prior);
  const report = exposure(snapshot, plan, sequence(snapshot, slots));
  assert.deepEqual(report.events.map(event => event.trial), ['prior-consumer']);
  assert.deepEqual(report.unknown.map(item => item.origin), ['unknown-prior']);

  const accepted = await read([...prior, finding, ...through(12)]);
  const later = exposure(accepted, plan, sequence(accepted, slots));
  assert.deepEqual([...later.compromised], [5, 6, 11, 12]);
});

test('only starts after an unexpected use are compromised', async () => {
  const { plan, slots, read, finding, assigned, finish, completed, through } = await example();
  const rehearsal = assigned(5, { id: 'rehearsal' });
  const early = await read([finding, ...through(5), rehearsal, finish(rehearsal),
    ...slots.slice(5).flatMap(slot => completed(slot.number))]);
  const report = exposure(early, plan, sequence(early, slots));
  assert.equal(report.events.find(event => event.trial === 'rehearsal').family, 'indirect');
  assert.deepEqual([...report.compromised], [6, 11, 12]);

  const late = await read([finding, ...through(12), rehearsal]);
  const afterStudy = exposure(late, plan, sequence(late, slots));
  assert.deepEqual(afterStudy.events.map(event => event.trial), ['rehearsal']);
  assert.deepEqual([...afterStudy.compromised], []);
});

test('a correctly scheduled failure is planned use', async () => {
  const { plan, slots, read, finding, through, completed } = await example();
  const snapshot = await read([finding, ...through(4), ...completed(5, {}, { result: 'failure', outputs: [] })]);
  const report = exposure(snapshot, plan, sequence(snapshot, slots));
  assert.deepEqual(report.events, []);
});

test('material from another held-out family is exposed even during the assigned turn', async () => {
  const { plan, slots, read, finding, through, completed } = await example();
  const snapshot = await read([finding, ...through(4), ...completed(5, { inputs: [indirect, uncertain] }),
    ...slots.slice(5).flatMap(slot => completed(slot.number))]);
  const report = exposure(snapshot, plan, sequence(snapshot, slots));
  assert.deepEqual(report.events.map(event => event.family), ['uncertain']);
  assert.deepEqual([...report.compromised], [7, 8, 9, 10]);
});

test('an early held-out attempt exposes its family but a later displaced attempt uses its turn', async () => {
  const { plan, slots, read, finding, completed } = await example();
  const snapshot = await read([finding, ...completed(5), ...completed(1), ...completed(2),
    ...completed(3), ...completed(4), ...completed(6)]);
  const report = exposure(snapshot, plan, sequence(snapshot, slots));
  assert.deepEqual(report.events.map(event => event.trial), [slots[4].request.trial]);
  assert.deepEqual([...report.compromised], [6]);

  const displaced = await read([finding, ...[1, 2, 3, 4, 7, 5, 6].flatMap(number => completed(number))]);
  const later = exposure(displaced, plan, sequence(displaced, slots));
  assert.deepEqual(later.events.map(event => event.family), ['uncertain']);
});

test('indexes candidate material and reports an unknown producer only once per consumer', async () => {
  const { plan, slots, read, finding, through, commission, outside, finish } = await example({ replacement: true });
  const source = { source: 'copy' };
  const produced = output('relay', 'graph');
  const relay = outside('relay', null);
  const snapshot = await read([finding, ...through(5), commission([source]), relay,
    finish(relay, { outputs: ['graph'] }), outside('consumer', [produced, produced, source])]);
  const report = exposure(snapshot, plan, sequence(snapshot, slots));
  assert.deepEqual(report.events.map(event => [event.trial, event.family]), [['consumer', 'indirect']]);
  assert.deepEqual(report.unknown.map(item => [item.trial, item.origin]), [['relay', 'relay'], ['consumer', 'relay']]);
});

test('verified reported bytes identify a held-out copy with another name and retain anonymous use', async t => {
  const { plan, slots, read, finding, commission } = await example({ alias: true });
  const ref = { source: 'copy' };
  const sha256 = plan.design.cases.find(item => item.id === 'indirect').inputs[0].sha256;
  const before = await read([finding, commission([ref])]);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'benchmark-history-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = name => path.join(root, name);
  const review = file('review.jsonl');
  const request = file('request.json');
  const result = file('result.json');
  const files = file('material');
  const prep = file('prep');
  const run = file('run');
  fs.mkdirSync(files);
  fs.writeFileSync(review, before.bytes);
  fs.writeFileSync(path.join(files, 'graph.json'), fixture().files.get('indirect').get('graph.json'));
  const at = plan.design.at;
  fs.writeFileSync(request, jsonBytes({
    format: 'chthonios-trial-request/1', corpus: plan.design.corpus, trial: 'alias-run', commission: 'for-architect',
    actor: 'architect', at, reason: 'Use a copied graph.', intent: 'initial', inputs: [{ ref, path: 'graph.json', sha256 }],
    instructions: [], settings: {},
  }));
  const receipt = await prepare({ review, request, files, out: prep });
  fs.writeFileSync(result, jsonBytes({
    format: 'chthonios-trial-result/1', trial: 'alias-run', actor: 'architect', startedAt: at, startReason: 'Read the copy.',
    finishedAt: at, finish: 'end-alias', finishReason: 'Stopped before an answer.', result: 'failure', reporter: 'harness',
    taskSha256: receipt.taskSha256, settings: {}, inputs: [{ ref, sha256 }, { ref: null, sha256: null }], outputs: [],
  }));
  await record({ review, preparation: prep, result, files, out: run });
  const verified = await openRun(run);
  const { snapshot } = verified;
  const order = sequence(snapshot, slots);
  assert.deepEqual(exposure(snapshot, plan, order).events, []);
  const report = exposure(snapshot, plan, order, new Map([['alias-run', verified]]));
  assert.deepEqual(report.events.map(event => [event.trial, event.family]), [['alias-run', 'indirect']]);
  assert.deepEqual(report.unknown.map(item => item.origin), ['alias-run']);
});

test('an overlapping rehearsal exposes later starts without changing an assigned read already under way', async () => {
  const { plan, slots, read, finding, assigned, finish, completed, through } = await example();
  const fifth = assigned(5);
  const rehearsal = assigned(5, { id: 'overlapping-rehearsal' });
  const pending = await read([finding, ...through(4), fifth, rehearsal]);
  assert.deepEqual(sequence(pending, slots).open, [fifth.id, rehearsal.id]);
  const snapshot = await read([finding, ...through(4), fifth, rehearsal, finish(rehearsal), finish(fifth),
    ...completed(6)]);
  const order = sequence(snapshot, slots);
  assert.deepEqual(order.extra, [rehearsal.id]);
  const report = exposure(snapshot, plan, order);
  assert.deepEqual(report.events.map(event => event.trial), [rehearsal.id]);
  assert.deepEqual([...report.compromised], [6]);
});

test('a reserved material read on the wrong commission is unplanned', async () => {
  const { plan, slots, read, finding, commission, completed, through } = await example();
  const snapshot = await read([finding, ...through(4), commission([indirect]),
    ...completed(5, { commission: 'for-architect', actor: 'architect', inputs: [indirect] }),
    ...completed(6)]);
  const order = sequence(snapshot, slots);
  assert.equal(order.byNumber.get(5).premature, false);
  assert.equal(order.byNumber.get(5).blocked, true);
  const report = exposure(snapshot, plan, order);
  assert.deepEqual(report.events.map(event => event.trial), [slots[4].request.trial]);
  assert.deepEqual([...report.compromised], [6]);
});

test('a history-only consumer exposes held-out bytes in a verified non-answer output', async t => {
  const { plan, slots, read, finding, through, commission, outside, completed } = await example();
  const before = await read([finding, ...through(4)]);
  const { request } = slots[4];
  const { trial, actor, inputs, settings } = request;
  const { at } = plan.design;
  const { files: graphs } = fixture();
  const reserved = graphs.get('uncertain').get('graph.json');
  const expectedHash = plan.design.cases.find(item => item.id === 'uncertain').inputs[0].sha256;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'benchmark-verified-output-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = name => path.join(root, name);
  const review = file('review.jsonl');
  const declaration = file('request.json');
  const result = file('result.json');
  const files = file('files');
  const prep = file('prep');
  const run = file('run');
  fs.mkdirSync(files);
  fs.writeFileSync(review, before.bytes);
  for (const [name, bytes] of graphs.get('indirect')) fs.writeFileSync(path.join(files, name), bytes);
  fs.writeFileSync(path.join(files, 'answer.txt'), reserved);
  fs.writeFileSync(path.join(files, 'filtered.json'), reserved);
  fs.writeFileSync(declaration, jsonBytes({ ...request, at }));
  const receipt = await prepare({ review, request: declaration, files, out: prep });
  fs.writeFileSync(result, jsonBytes({
    format: 'chthonios-trial-result/1', trial, actor, startedAt: at, startReason: 'Read the assigned mapping.',
    finishedAt: at, finish: 'end-fifth', finishReason: 'Return the analysis and a separate mapping.', result: 'success',
    reporter: 'harness', taskSha256: receipt.taskSha256, settings,
    inputs: inputs.map(({ ref, sha256 }) => ({ ref, sha256 })),
    outputs: [{ name: 'answer', path: 'answer.txt' }, { name: 'filtered', path: 'filtered.json' }],
  }));
  await record({ review, preparation: prep, result, files, out: run });
  const verified = await openRun(run);
  const runs = new Map([[trial, verified]]);
  const answer = output(trial);
  const filtered = output(trial, 'filtered');
  const remaining = slots.slice(5).flatMap(slot => completed(slot.number));
  const viaAnswer = await read([commission([answer, filtered]), outside('consumer', [answer]), ...remaining],
    verified.snapshot);
  assert.deepEqual(exposure(viaAnswer, plan, sequence(viaAnswer, slots), runs).events, []);

  const viaFilter = await read([commission([answer, filtered]), outside('consumer', [answer, filtered]), ...remaining],
    verified.snapshot);
  const order = sequence(viaFilter, slots);
  assert.deepEqual([...exposure(viaFilter, plan, order).compromised], [6, 11, 12]);
  const report = exposure(viaFilter, plan, order, runs);
  assert.deepEqual([...report.compromised], [6, 7, 8, 9, 10, 11, 12]);
  const unexpected = report.events.find(event => event.family === 'uncertain');
  assert.equal(unexpected.trial, 'consumer');
  assert.deepEqual(unexpected.evidence, [{
    origin: 'consumer', ref: filtered, sha256: expectedHash, path: [filtered],
  }]);
});
