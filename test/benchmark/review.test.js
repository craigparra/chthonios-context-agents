import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { prepare } from '../../src/benchmark/prepare.js';
import { review } from '../../src/benchmark/review.js';
import { jsonBytes } from '../../src/trial/storage.js';
import { example, inProcess } from './example.js';
import {
  assessAttempt, captureAttempt, caseFiles, extendReview, observeAttempt, registered, writeEvidence,
} from './fixtures.js';

let root, reports;
before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'benchmark-'));
  reports = await example(root, inProcess(root));
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

test('development success does not erase a held-out loss', () => {
  const result = reports.downstream;
  assert.equal(result.slots.length, 12);
  assert.equal(result.pairs.length, 6);
  const [dev, held] = result.partitions;
  assert.deepEqual(dev.counts, { bothMet: 0, baselineOnly: 0, candidateOnly: 2, bothMissed: 0, unresolved: 0 });
  assert.deepEqual(held.counts, { bothMet: 1, baselineOnly: 1, candidateOnly: 1, bothMissed: 0, unresolved: 1 });
  assert.deepEqual([held.families.length, held.planned, held.resolved], [2, 4, 3]);
  assert.equal(result.executions.find(e => e.configuration === 'new').failures, 1);
  assert.equal(result.consumers[0].uses[0].verdict, 'contradicts');
});

test('a second candidate shares six baseline runs', async t => {
  const benchmark = await registered(t, {
    changeReview(records) {
      for (const entry of records) if (entry.kind === 'commission') entry.maxTrials = 6;
    },
    changeDesign({ candidates }) {
      candidates.push({ id: 'other', settings: { seed: 321 }, instructions: ['Return a reader list.'] });
    },
  });
  const multiple = await review({
    review: benchmark.review, study: benchmark.paths.out, evidence: writeEvidence(benchmark, 'empty'),
  });
  assert.equal(multiple.pairs.find(pair => pair.candidate === 'other').combination, true);
  assert.equal(multiple.slots.length, 18);
  assert.equal(multiple.pairs.length, 12);
  assert.equal(multiple.executions.find(e => e.configuration === 'base').planned, 6);
});

test('partial work retains every denominator and separates missing, failed and assessed attempts', () => {
  const { initial, afterOne, afterFailure, complete } = reports;
  assert.equal(initial.format, 'chthonios-benchmark-report/1');
  assert.equal(initial.registration.id, 'B24');
  assert.equal(initial.terms.goal.id, 'I1');
  assert.equal(initial.pairs.filter(pair => pair.result === 'unresolved').length, 6);
  assert.equal(initial.partitions[1].representedFamilies, 0);
  assert.ok(initial.pairs[0].gaps.includes('run'));
  assert.equal(initial.pairs[0].combination, false);
  assert.equal(afterOne.slots.filter(slot => slot.state === 'unstarted').length, 11);
  assert.equal(afterOne.executions[0].unstarted, 5);
  assert.equal(afterOne.executions[0].assessed, 1);
  assert.equal(afterOne.executions[1].missingRuns, 6);
  assert.equal(afterFailure.slots[8].state, 'failed');
  assert.deepEqual(afterFailure.slots[8].outputs, []);
  assert.equal(afterFailure.slots[8].primary, null);
  const failed = complete.pairs.find(pair => pair.candidateSlot === 9);
  assert.equal(failed.baselineSlot, 10);
  assert.equal(failed.result, 'unresolved');
  assert.ok(failed.reasons.includes('failed'));
  assert.deepEqual(failed.plannedDifferences.map(row => row.field), ['settings.kit']);
  for (const result of Object.values(reports)) {
    assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
    for (const group of result.partitions) {
      for (const level of [group, ...group.families, ...group.families.flatMap(family => family.cases)]) {
        assert.equal(Object.values(level.counts).reduce((a, b) => a + b), level.planned);
        assert.equal(level.planned - level.counts.unresolved, level.resolved);
      }
    }
  }
});

test('per-case results distinguish missed readers from false positives, unknown and missing assessments', () => {
  const { complete } = reports;
  const [development, held] = complete.partitions;
  const [billing] = development.families[0].cases;
  const [baseline, candidate] = billing.criteria;
  assert.equal(baseline.configuration, 'base');
  assert.equal(candidate.configuration, 'new');
  assert.deepEqual(baseline.required.map(row => [row.key, row.counts.met, row.counts.missed]),
    [['false-positives', 1, 1], ['missed-readers', 1, 1]]);
  assert.equal(candidate.required[1].counts.met, 2);
  assert.deepEqual([held.representedFamilies, held.representedCases], [2, 2]);
  const [indirect, uncertain] = held.families;
  assert.deepEqual(indirect.cases[0].repetitions.map(row => row.result), ['candidateOnly', 'bothMet']);
  assert.deepEqual(uncertain.cases[0].criteria[1].required[0].counts,
    { met: 0, missed: 1, unknown: 0, contested: 0, missing: 1 });
  const empty = complete.slots[3];
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'run-4/outputs/answer.json'))).readers, []);
  assert.deepEqual(empty.primary.criteria.map(row => row.status), ['met', 'missed']);
});

test('consumer evidence contradicts an issued prediction without changing the comparison', () => {
  const { complete, downstream } = reports;
  assert.deepEqual(complete.consumers, []);
  assert.deepEqual(complete.pairs, downstream.pairs);
  const producer = downstream.slots[4];
  assert.equal(producer.primary.summary, 'met');
  assert.equal(producer.primary.prediction.expectation.test.target, 0);
  assert.deepEqual(complete.slots[4].followUp, { status: 'issued', uses: [], unknownInputs: [] });
  const [consumer] = downstream.consumers;
  assert.equal(consumer.shared, false);
  assert.equal(consumer.trial, 'change-plan');
  assert.equal(consumer.uses[0].finding, producer.primary.id);
  assert.equal(consumer.uses[0].timing, 'subsequent');
  assert.equal(consumer.uses[0].outcome.rows[0].record.value, 1);
  assert.equal(consumer.uses[0].outcome.rows[0].record.actor, 'checker');
  assert.deepEqual(downstream.exposure.events, []);
});

test('a shared consumer links both findings even when a missing baseline leaves one unresolved', async () => {
  const file = name => path.join(root, name);
  const { slots } = reports.complete;
  const inputs = [slots[4].outputs[0].ref, slots[11].outputs[0].ref];
  const earlier = fs.readFileSync(file('assessment-12/review.jsonl'));
  const later = fs.readFileSync(file('downstream.jsonl')).subarray(earlier.length);
  const records = later.toString().trimEnd().split('\n').map(line => JSON.parse(line));
  records.find(row => row.id === 'commission-architect').permitted = inputs;
  records.find(row => row.id === 'change-plan').inputs = inputs;
  const shared = file('shared.jsonl');
  fs.writeFileSync(shared, Buffer.concat([earlier, ...records.map(jsonBytes)]));
  const index = JSON.parse(fs.readFileSync(file('evidence.json')));
  index.runs = index.runs.filter(run => run !== 'run-6');
  index.assessments = index.assessments.filter(item => item !== 'assessment-6');
  fs.writeFileSync(file('partial.json'), jsonBytes(index));
  const result = await review({ review: shared, study: file('study'), evidence: file('partial.json') });
  assert.equal(result.pairs.find(pair => pair.baselineSlot === 6).result, 'unresolved');
  assert.equal(result.consumers.length, 1);
  assert.equal(result.consumers[0].shared, true);
  assert.deepEqual(result.consumers[0].uses.map(row => row.finding), ['assessment-5', 'assessment-12']);
});

test('review bytes survive relocation and evidence permutation', async () => {
  const copy = name => path.join(root, 'copy', name);
  const tmp = path.join(root, 'copy');
  fs.mkdirSync(tmp);
  const index = JSON.parse(fs.readFileSync(path.join(root, 'evidence.json')));
  for (const name of [...index.runs.reverse(), ...index.assessments.reverse(), 'study', 'downstream.jsonl']) {
    fs.cpSync(path.join(root, name), copy(name), { recursive: true });
  }
  fs.writeFileSync(copy('index.json'), jsonBytes(index));
  const result = await review({ review: copy('downstream.jsonl'), study: copy('study'), evidence: copy('index.json') });
  const output = JSON.stringify(result);
  assert.equal(output.includes(root), false);
  assert.equal(result.slots[0].request.inputs[0].path, 'graph.json');
  assert.equal(output, JSON.stringify(reports.downstream));
});

test('only the incompatible candidate loses its comparison, while a missing baseline affects both', async t => {
  const benchmark = await registered(t, {
    changeReview(records) {
      for (const entry of records) if (entry.kind === 'commission') entry.maxTrials = 6;
    },
    changeDesign({ baseline, candidates }) {
      delete baseline.settings.persona;
      delete baseline.settings.tools;
      candidates.push({ id: 'other', settings: { seed: 321 } });
    },
    changeDefinition({ criteria }) {
      criteria.push({ ...criteria[0], key: 'diagnostic', required: false,
        test: { kind: 'resource', measure: 'duration', unit: 'ms', op: 'max', target: 1 } });
    },
  });
  const { file, study, design } = benchmark;
  const runs = [], assessments = [];
  let history = benchmark.review;
  for (const slot of study.slots.slice(0, 6)) {
    const { number, request: { trial, settings }, configuration } = slot;
    const prep = { review: history, study: benchmark.paths.out, out: file('prep-' + number),
      files: caseFiles(benchmark, slot.caseId), at: design.at, number };
    const measurements = [
      { measure: 'duration', value: 2, unit: 'ms', source: 'clock' },
      { measure: 'duration', value: 3, unit: 'ms', source: 'harness' },
    ];
    if (configuration === 'base') {
      measurements.push({ measure: 'cost', value: 0, unit: 'AUD', source: 'bill' });
      if (slot.repetition === 1) {
        measurements.push({ measure: 'cost', value: 1, unit: 'USD', source: 'bill' });
        measurements.push({ measure: 'cost', value: 3, unit: 'USD', source: 'bill' });
      }
    }
    const run = await captureAttempt(benchmark, prep, await prepare(prep), {
      settings: { ...settings, persona: configuration === 'other' ? 'reader' : { applicable: false } }, measurements,
    });
    const checked = await observeAttempt(benchmark, run, slot.repetition === 1 ? [1, 0] : [0, 0]);
    const assessment = await assessAttempt(benchmark, checked, trial, { run: run.out });
    history = assessment.review;
    runs.push(run.out);
    assessments.push(assessment.dir);
  }
  const paths = {
    review: history, study: benchmark.paths.out, evidence: writeEvidence(benchmark, 'complete', runs, assessments),
  };
  const result = await review(paths);
  const [valid, changed] = result.partitions;
  assert.deepEqual([valid.candidate, valid.counts.bothMissed, valid.counts.bothMet], ['new', 1, 1]);
  assert.deepEqual([changed.candidate, changed.counts.unresolved], ['other', 2]);
  assert.ok(result.pairs.find(pair => pair.candidate === 'other').reasons.includes('unplanned-persona'));
  assert.deepEqual(result.pairs.find(pair => pair.candidate === 'new').gaps, ['tools']);
  assert.equal(result.slots[0].followUp.status, 'none');
  const { required, diagnostics } = valid.families[0].cases[0].criteria[0];
  assert.equal(required.length, 2);
  assert.equal(diagnostics[0].counts.missed, 2);

  const [base, candidate] = result.executions;
  assert.equal(base.runs, 2);
  assert.deepEqual(base.resources.map(row => [row.measure, row.unit, row.source, row.total, row.coverage]), [
    ['duration', 'ms', 'clock', 4, 2], ['duration', 'ms', 'harness', 6, 2],
    ['cost', 'AUD', 'bill', 0, 2], ['cost', 'USD', 'bill', 4, 1],
  ]);
  assert.ok(candidate.resources.every(row => row.measure !== 'cost'));
  assert.equal(candidate.measurements.length, 4);

  const keep = (_, i) => study.slots[i].configuration !== 'base';
  const repeat = await extendReview(benchmark, history, 'repeat', [
    { kind: 'start', id: 'repeat', commission: 'commission-billing', actor: 'analyst',
      inputs: study.slots[0].request.inputs.map(input => input.ref) },
    { kind: 'finish', id: 'repeated', trial: 'repeat', actor: 'analyst', result: 'success', outputs: ['answer'] },
  ]);
  const complete = await review({ ...paths, review: repeat });
  assert.deepEqual(complete.extra.map(row => row.trial), ['repeat']);
  assert.deepEqual(complete.pairs, result.pairs);

  const missing = await review({ ...paths, review: repeat,
    evidence: writeEvidence(benchmark, 'missing', runs.filter(keep), assessments.filter(keep)) });
  assert.deepEqual(missing.extra.map(row => row.trial), ['repeat']);
  assert.equal(missing.pairs.filter(pair => pair.result === 'unresolved').length, 12);
  assert.equal(missing.executions[0].planned, 6);
});
