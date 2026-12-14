import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { evidence } from '../../src/benchmark/evidence.js';
import { prepare } from '../../src/benchmark/prepare.js';
import { sha256 } from '../../src/kit/version.js';
import { define as defineCard } from '../../src/scorecard/card.js';
import { replay } from '../../src/scorecard/replay.js';
import { refKey } from '../../src/trial/bindings.js';
import { historyOf } from '../../src/trial/history.js';
import { prepare as prepareTrial } from '../../src/trial/prepare.js';
import { record } from '../../src/trial/record.js';
import { jsonBytes, readJson } from '../../src/trial/storage.js';
import { assessAttempt, captureAttempt, caseFiles, registered, writeEvidence } from './fixtures.js';

const at = '2026-12-15T01:00:01Z';
const historyAt = file => historyOf(fs.readFileSync(file));

function optionsFor(benchmark, number = 1, review = benchmark.review) {
  const { paths, file, study } = benchmark;
  return {
    review, study: paths.out, number, at,
    files: caseFiles(benchmark, study.slots[number - 1].caseId),
    out: file('prep-' + number),
  };
}

async function firstAttempt(benchmark) {
  const options = optionsFor(benchmark);
  const run = await captureAttempt(benchmark, options, await prepare(options));
  return { ...run, options, trial: run.execution.start.id };
}

test('a failed unassessed run is still verified', async t => {
  const benchmark = await registered(t);
  const { study } = benchmark;
  const first = await firstAttempt(benchmark);
  const issued = await assessAttempt(benchmark, first.review, first.trial, { run: first.out });
  const options = optionsFor(benchmark, 2, issued.review);
  const receipt = await prepare(options);
  const output = { trial: first.trial, output: 'answer' };
  const failed = await captureAttempt(benchmark, options, receipt, {
    result: 'failure', outputs: [],
    inputs: [
      { ref: null, sha256: null },
      { ref: output, sha256: sha256('A different answer.') },
    ],
  });
  const failedDir = failed.out;
  const accepted = await historyAt(failed.review);
  const failedOnly = writeEvidence(benchmark, 'failure-only', [failedDir]);
  const conflictAcrossRuns = writeEvidence(benchmark, 'cross-run-conflict', [first.out, failedDir], [issued.dir]);

  const batch = await evidence(accepted, study, failedOnly);
  assert.equal(batch.runs.size, 1);
  assert.equal(batch.runs.get(receipt.request.trial).execution.finish.result, 'failure');
  assert.deepEqual(batch.applications, []);
  assert.equal(batch.hashes.get(refKey({ source: 'common-context' })), sha256(benchmark.files.get('billing').get('context.md')));
  assert.equal(batch.hashes.has(refKey(output)), false);
  const assessedOnly = writeEvidence(benchmark, 'assessed-only', [first.out], [issued.dir]);
  assert.equal((await evidence(accepted, study, assessedOnly)).hashes.get(refKey(output)),
    sha256(jsonBytes({ analysis: 'Synthetic answer.' })));
  await assert.rejects(evidence(accepted, study, conflictAcrossRuns), /Reported SHA-256.*answer/);
  await assert.rejects(replay(accepted, [], [failedDir]), /Unexpected supplied run/);
});

test('empty is valid, a broken reference is an error', async t => {
  const benchmark = await registered(t);
  const { file, study } = benchmark;
  const first = await firstAttempt(benchmark);
  const issued = await assessAttempt(benchmark, first.review, first.trial, { run: first.out });
  const accepted = await historyAt(issued.review);
  const empty = writeEvidence(benchmark, 'empty');
  assert.equal((await evidence(accepted, study, empty)).runs.size, 0);
  assert.deepEqual((await evidence(accepted, study, empty)).applications, []);

  async function rejectsIndex(name, index, expected) {
    const input = file(name + '.json');
    fs.writeFileSync(input, jsonBytes({ format: 'chthonios-benchmark-evidence/1', runs: [], assessments: [], ...index }));
    await assert.rejects(evidence(accepted, study, input), expected);
  }

  const alias = file('symlink-run');
  fs.symlinkSync(first.out, alias, 'dir');
  const duplicateRun = file('duplicate-run');
  fs.cpSync(first.out, duplicateRun, { recursive: true });
  const duplicateAssessment = file('duplicate-assessment');
  fs.cpSync(issued.dir, duplicateAssessment, { recursive: true });
  const conflict = file('conflicting-run');
  const result = file('conflicting-result.json');
  fs.writeFileSync(result, jsonBytes({
    ...readJson(file('result-' + first.trial + '.json')), reporter: 'analyst',
  }));
  await record({
    review: first.options.review, preparation: first.options.out, result,
    files: file('returned-' + first.trial), out: conflict,
  });
  const corrupt = file('corrupt-run');
  fs.cpSync(first.out, corrupt, { recursive: true });
  fs.appendFileSync(path.join(corrupt, 'outputs/answer.json'), 'changed');
  const changed = file('changed-finding');
  fs.cpSync(issued.dir, changed, { recursive: true });
  const changedReview = path.join(changed, 'review.jsonl');
  fs.writeFileSync(changedReview, fs.readFileSync(changedReview, 'utf8')
    .replace('Assess the answer against the impact requirements.', 'Assess the answer against other requirements.'));

  const [run, assessment, link] = [first.out, issued.dir, alias].map(dir => path.basename(dir));
  await rejectsIndex('absent-dir', { runs: ['absent'] }, /ENOENT/);
  await rejectsIndex('traversal', { runs: ['sub/../' + run] }, /Unsafe relative/);
  await rejectsIndex('absolute', { runs: [first.out] }, /Unsafe relative/);
  await rejectsIndex('symlink', { runs: [link] }, /Symbolic link/);
  await rejectsIndex('duplicate', { runs: [run], assessments: [run] }, /collision/);
  await rejectsIndex('case-collision', { runs: [run], assessments: [run.toUpperCase()] }, /collision/);
  await rejectsIndex('duplicate-digest', { runs: [run, path.basename(duplicateRun)] }, /Duplicate supplied run/);
  await rejectsIndex('duplicate-finding', { runs: [run], assessments: [assessment, path.basename(duplicateAssessment)] },
    /Duplicate assessment finding/);
  await rejectsIndex('conflicting-executions', { runs: [run, path.basename(conflict)] }, /Conflicting execution digests/);
  await rejectsIndex('missing-linked-run', { assessments: [assessment] }, /Missing supplied run/);
  await rejectsIndex('wrong-linked-run', { runs: [path.basename(conflict)], assessments: [assessment] }, /Missing supplied run/);
  await rejectsIndex('corrupt-output', { runs: [path.basename(corrupt)] }, /SHA-256.*answer/);
  await rejectsIndex('changed-finding', { runs: [run], assessments: [path.basename(changed)] }, /successor prefix mismatch/);
  await rejectsIndex('unknown-field', { extra: [] }, /Unrecognized key/);
  await rejectsIndex('wrong-version', { format: 'chthonios-benchmark-evidence/2' }, /chthonios-benchmark-evidence\/1/);
  await rejectsIndex('wrong-type', { assessments: [42] }, /expected string/);
});

test('a supplied run or assessment must target a scheduled trial', async t => {
  const benchmark = await registered(t);
  const { file, study } = benchmark;
  const trial = 'foreign-trial';
  const options = optionsFor(benchmark);
  const request = file('foreign-request.json');
  fs.writeFileSync(request, jsonBytes({ ...study.slots[0].request, at, trial }));
  const foreign = await captureAttempt(benchmark, options, await prepareTrial({ ...options, request }));
  const issued = await assessAttempt(benchmark, foreign.review, trial, { run: foreign.out });
  const reviewOnly = await assessAttempt(benchmark, issued.review, trial, { id: 'foreign-review-only' });
  const accepted = await historyAt(reviewOnly.review);

  for (const index of [
    writeEvidence(benchmark, 'foreign-run-only', [foreign.out]),
    writeEvidence(benchmark, 'foreign-run-backed', [foreign.out], [issued.dir]),
    writeEvidence(benchmark, 'foreign-review-only', [], [reviewOnly.dir]),
  ]) await assert.rejects(evidence(accepted, study, index), /foreign-trial/);
});

test('keeps later assessments with alternate cards in finding order after reordering paths', async t => {
  const benchmark = await registered(t);
  const { file, paths, study, definition } = benchmark;
  const first = await firstAttempt(benchmark);
  const one = await assessAttempt(benchmark, first.review, first.trial, { run: first.out, id: 'first' });
  const declaration = file('alternate-definition.json');
  fs.writeFileSync(declaration, jsonBytes({ ...definition, at, reason: 'Recheck the expected criteria.' }));
  const card = file('alternate-card');
  const alternate = await defineCard({ review: one.review, definition: declaration, from: paths.card, out: card });
  const two = await assessAttempt(benchmark, one.review, first.trial, { run: first.out, id: 'second', card });
  const accepted = await historyAt(two.review);
  const indexDir = file('copied');
  const records = path.join(indexDir, 'records');
  fs.mkdirSync(records, { recursive: true });
  for (const dir of [first.out, one.dir, two.dir]) {
    fs.cpSync(dir, path.join(records, path.basename(dir)), { recursive: true });
  }
  const index = path.join(indexDir, 'index.json');
  const relative = dir => 'records/' + path.basename(dir);
  const [original, reordered] = await Promise.all([
    evidence(accepted, study, writeEvidence(benchmark, 'in-order', [first.out], [one.dir, two.dir])),
    (async () => {
      fs.writeFileSync(index, jsonBytes({
        format: 'chthonios-benchmark-evidence/1', runs: [relative(first.out)], assessments: [relative(two.dir), relative(one.dir)],
      }));
      return evidence(accepted, study, index);
    })(),
  ]);
  assert.deepEqual(reordered.applications, original.applications);
  assert.deepEqual(reordered.applications.map(({ finding }) => finding.id), ['first', 'second']);
  assert.deepEqual(reordered.applications.map(({ assessment }) => assessment.card.digest),
    [benchmark.card.digest, alternate.digest]);
  assert.deepEqual(reordered.hashes, original.hashes);
});
