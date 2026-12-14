import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { reviewGoal } from '../../src/review/report.js';
import { assess, buildAssessment } from '../../src/scorecard/assess.js';
import { define } from '../../src/scorecard/card.js';
import { findingFor, methodDigests, successor } from '../../src/scorecard/finding.js';
import { through } from '../../src/scorecard/history.js';
import { historyOf } from '../../src/trial/history.js';
import { record } from '../../src/trial/record.js';
import { openRun } from '../../src/trial/run.js';
import { jsonBytes, readJson, seal, unseal } from '../../src/trial/storage.js';
import { observe, preparedA } from '../trial/fixtures.js';
import {
  appendReview, assessmentPair, impactDefinition, impactObservation, impactRequest, setupScorecard,
} from './fixtures.js';

const historyAt = file => historyOf(fs.readFileSync(file));

test('a new rule and a new observation are distinguishable', async t => {
  const pair = await assessmentPair(t);
  const { card1, card2, first: { assessment: first }, second: { assessment: second, review }, b } = pair;
  const issueBytes = fs.readFileSync(review);
  const laterReview = pair.file('later-review.jsonl');
  fs.writeFileSync(laterReview, appendReview(issueBytes, impactObservation('missed-B1')));
  const later = await historyAt(laterReview);
  const runB = await openRun(b);
  const current = impactRequest({ through: 36, id: 'third-impact-finding', at: '2026-12-14T01:00:37Z' });
  const { assessment: third } = await pair.assessAt(laterReview, pair.card2Dir, current, 'third', b);
  const oldCutoff = { ...current, through: 33 };
  assert.deepEqual([first.summary, second.summary, third.summary], ['met', 'unknown', 'met']);
  assert.deepEqual(first.evidence, second.evidence);
  assert.equal(first.retrospective, false);
  assert.equal(second.retrospective, true);
  assert.equal(third.retrospective, false);
  assert.equal(second.card.prefix.pos, 34);
  assert.equal(second.evidence.pos, 33);
  assert.equal(second.issue.pos, 34);
  assert.notDeepEqual(second.evidence, third.evidence);
  assert.equal((await buildAssessment(later, card2, oldCutoff, runB)).summary, 'unknown');
  assert.deepEqual(third.supports, ['obs-B1', 'missed-B1']);
  assert.deepEqual(findingFor(first).supports, ['obs-B1']);

  const runA = await openRun(pair.a);
  const otherTrial = { ...current, trial: 'A1', through: 30 };
  const [aFirst, aSecond] = await Promise.all([
    buildAssessment(later, card1, otherTrial, runA), buildAssessment(later, card2, otherTrial, runA),
  ]);
  assert.deepEqual([aFirst.summary, aSecond.summary], ['missed', 'missed']);
  assert.deepEqual(aSecond.refutes, ['obs-A1']);
  assert.deepEqual(aSecond.criteria.map(criterion => criterion.status), ['missed', 'unknown']);

  const challenge = {
    kind: 'challenge', id: 'challenge-first', at: current.at, pos: 37, target: first.request.id, actor: 'checker',
    reason: 'The rule missed an omission.', grounds: 'Precision does not measure completeness.',
    requested: 'Test missed readers.', example: 'An empty answer has zero false positives.',
  };
  const disputed = await historyOf(appendReview(later.bytes, challenge));
  const report = reviewGoal(disputed.history, 'I1');
  assert.equal(report.openQuestions.some(q => q.target === first.request.id), true);
  assert.equal(report.openQuestions.find(q => q.target === first.request.id).reviewer, 'reviewer');
  const resolution = {
    kind: 'resolution', id: 'resolve-first', pos: 38, at: current.at, actor: 'reviewer',
    reason: 'The challenge identifies an omission in the rule.', challenge: challenge.id, verdict: 'uphold',
  };
  const resolved = await historyOf(appendReview(disputed.bytes, resolution));
  assert.equal(reviewGoal(resolved.history, 'I1').disputes.find(q => q.id === challenge.id).status, 'upheld');
});

test('a separate empty answer passes the precision-only rule and misses the completeness rule', async t => {
  const args = await preparedA(t);
  fs.writeFileSync(args.files + '/answer.json', '[]\n');
  await record(args);
  observe(args.out, 'A1', 30, 0);
  const review = args.out + '/review.jsonl';
  const omitted = impactObservation('omitted-billing', {
    trial: 'A1', subject: 'A1', source: { trial: 'A1', output: 'answer' },
    pos: 31, at: '2026-12-14T01:00:31Z', value: 1,
  });
  fs.writeFileSync(review, appendReview(fs.readFileSync(review), omitted));
  const issue = await historyAt(review);
  const run = await openRun(args.out);
  const paths = setupScorecard(t, { bytes: issue.bytes, definition: impactDefinition() });
  const card1 = await define(paths);
  fs.writeFileSync(paths.definition, JSON.stringify(impactDefinition({}, true)));
  const card2 = await define({ ...paths, from: paths.out, out: paths.file('card-2') });
  const request = impactRequest({ trial: 'A1', through: 31 });
  const [emptyFirst, emptySecond] = await Promise.all([
    buildAssessment(issue, card1, request, run), buildAssessment(issue, card2, request, run),
  ]);
  assert.equal(fs.readFileSync(run.dir + '/outputs/answer.json', 'utf8'), '[]\n');
  assert.deepEqual([emptyFirst.summary, emptySecond.summary], ['met', 'missed']);
  assert.deepEqual(emptySecond.supports, ['obs-A1']);
  assert.deepEqual(emptySecond.refutes, ['omitted-billing']);
});

test('publishes together with a seal, preserves bytes and derives a strict finding method', async t => {
  const { first, second, original, card1, card2Dir } = await assessmentPair(t);
  const issue = await historyAt(original);
  const published = readJson(first.dir + '/assessment.json');
  assert.deepEqual(published, first.assessment);
  assert.deepEqual(fs.readdirSync(first.dir).sort(), ['assessment.json', 'review.jsonl']);
  assert.equal(unseal(published, 'chthonios-assessment/1').summary, 'met');
  const finding = findingFor(published);
  assert.equal(finding.method, 'scorecard/1/' + card1.digest + '/' + published.digest);
  assert.deepEqual(methodDigests(finding.method), { card: card1.digest, assessment: published.digest });
  for (const invalid of [null, finding.method + '\n', ' ' + finding.method, finding.method.toUpperCase(),
    finding.method.slice(0, -1), finding.method + '/extra', finding.method.replace('/1/', '/2/')]) {
    assert.equal(methodDigests(invalid), null);
  }
  const firstSuccessor = await historyAt(first.review);
  assert.deepEqual(firstSuccessor.history.entries.at(-1), finding);
  assert.deepEqual(firstSuccessor.bytes.subarray(0, issue.bytes.length), issue.bytes);
  assert.deepEqual((await successor(issue, published)).bytes, firstSuccessor.bytes);
  await assert.rejects(successor(firstSuccessor, published), /issue prefix/i);

  const secondFinding = (await historyAt(second.review)).history.entries.at(-1);
  assert.match(secondFinding.interpretation, /false-positives.*met/);
  assert.match(secondFinding.uncertainty, /missed-readers.*unknown/);
  assert.match(secondFinding.proposal, /Check actual readers independently/);
  const out = first.dir + '/nested';
  const request = second.dir + '-request.json';
  await assert.rejects(assess({ review: first.review, card: card2Dir, request, out }), /overlaps/i);
  assert.equal(fs.existsSync(out), false);
});

test('assesses review records without inferring runtime settings and discloses actor overlaps', async t => {
  const pair = await assessmentPair(t);
  const { card1, original } = pair;
  const bytes = fs.readFileSync(original);
  const ownObservation = impactObservation('assessor-count', {
    actor: 'analyst-b', measure: 'false-positives', denominator: 2,
  });
  const otherTrial = impactObservation('different-trial', {
    pos: 37, actor: 'analyst-b', trial: 'A1', subject: 'A1', source: { trial: 'A1', output: 'answer' },
  });
  const extended = pair.file('overlaps.jsonl');
  fs.writeFileSync(extended, appendReview(bytes, ownObservation, otherTrial));
  const observerRequest = impactRequest({ through: 37, at: ownObservation.at, id: 'observer-finding' });
  const { assessment: withoutRun } = await pair.assessAt(extended, pair.card1Dir, observerRequest, 'review-only');
  assert.equal(withoutRun.execution, null);
  assert.deepEqual(withoutRun.overlaps, { author: false, observations: ['assessor-count'] });
  assert.deepEqual(withoutRun.supports, ['obs-B1', 'assessor-count']);

  const issue = await historyAt(original);
  const authorRequest = impactRequest({ actor: 'integration', id: 'author-finding' });
  const author = await buildAssessment(issue, card1, authorRequest, null);
  assert.deepEqual(author.overlaps, { author: true, observations: [] });
  assert.deepEqual(author.trial, {
    id: 'B1', commission: 'PAIR', goal: 'I1', actor: 'analyst-a', status: 'within', reasons: [],
    inputs: [{ trial: 'TB', output: 'graph' }], outputs: ['answer'], result: 'success',
  });
});

test('protects a record addressed by an uppercase review path without a supplied run', async t => {
  const { b, first, second, card1Dir, card2Dir } = await assessmentPair(t);
  for (const [dir, card, request] of [
    [b, card1Dir, first.dir + '-request.json'], [first.dir, card2Dir, second.dir + '-request.json'],
  ]) {
    const review = dir + '/review.jsonl';
    const alias = dir + '/REVIEW.JSONL';
    if (!fs.existsSync(alias)) fs.renameSync(review, alias);
    const out = dir + '/nested';
    await assert.rejects(assess({ review: alias, card, request, out }), /overlaps/);
    assert.equal(fs.existsSync(out), false);
  }
});

test('assess validates the card definition before reading a supplied run', async t => {
  const { card1Dir, first, original, file } = await assessmentPair(t);
  const declaration = card1Dir + '/card.json';
  const card = unseal(readJson(declaration), 'chthonios-scorecard/1');
  Object.assign(card.definition.criteria[0].test, { op: 'max', target: 'zero' });
  fs.writeFileSync(declaration, jsonBytes(seal(card)));
  const run = file('missing-execution');
  fs.mkdirSync(run);
  const request = first.dir + '-request.json';
  const out = file('invalid-assessment');

  await assert.rejects(assess({ review: original, card: card1Dir, request, run, out }), /numeric bound requires a number/);
  assert.equal(fs.existsSync(out), false);
});

test('retains failed execution, separate recorded authority and verified measurement provenance', async t => {
  const measurements = [{ measure: 'cost', value: 0, unit: 'USD', source: 'meter' }];
  const args = await preparedA(t, {
    inputs: [{ ref: { source: 'order-intake' }, sha256: null }, { ref: null, sha256: null }],
    result: 'failure', outputs: [], measurements,
  });
  await record(args);
  // A valid sealed run can use the other JSON spelling of zero.
  const executionFile = args.out + '/execution.json';
  const executionBytes = fs.readFileSync(executionFile, 'utf8');
  fs.writeFileSync(executionFile, executionBytes.replace('"value":0', '"value":-0'));
  const review = args.out + '/review.jsonl';
  const definition = impactDefinition();
  definition.criteria.push({
    key: 'budget', question: 'Was the reported cost within the limit?', guidance: 'Control spending.',
    reason: 'Retain known zero cost.', required: false,
    test: { kind: 'resource', measure: 'cost', unit: 'USD', op: 'max', target: 0 },
  });
  const paths = setupScorecard(t, { bytes: fs.readFileSync(review), definition });
  const card = await define(paths);
  const request = impactRequest({ trial: 'A1', through: 29 });
  const run = await openRun(args.out);
  const assessment = await buildAssessment(await historyAt(review), card, request, run);
  assert.equal(run.execution.result.measurements[0].value, -0);
  assert.equal(assessment.summary, 'unknown');
  assert.equal(assessment.trial.result, 'failure');
  assert.equal(assessment.trial.status, 'indeterminate');
  assert.equal(assessment.execution.authority.status, 'outside');
  assert.deepEqual(assessment.execution, {
    digest: run.digest, authority: run.execution.authority, outputs: [], use: run.execution.use,
    gaps: run.execution.gaps, settings: { model: 'example' }, reporter: 'harness', measurements,
  });
  assert.deepEqual(assessment.criteria[1], {
    key: 'budget', required: false, status: 'met',
    rows: [{ record: measurements[0], decision: 'pass', reason: 'Value satisfies the test' }],
  });
});

test('prediction status follows declared expectation, required checks and named output presence', async t => {
  const expectation = {
    output: 'answer', goal: 'I1',
    test: { kind: 'value', measure: 'missed-readers', unit: 'consumers', op: 'eq', target: 0, exposure: true },
  };
  const pair = await assessmentPair(t, { definitions: { first: { expectation }, second: { expectation } } });
  const first = pair.first.assessment;
  const second = pair.second.assessment;
  assert.deepEqual(first.prediction, { status: 'issued', expectation });
  assert.deepEqual(second.prediction, { status: 'requirements-unmet', expectation });
  assert.match(findingFor(first).interpretation, /answer/);
  assert.equal(first.execution.measurements, null);
  const noOutput = { ...expectation, output: 'absent' };
  const request = { ...first.request, id: 'missing-output-finding' };
  const issue = await historyAt(pair.original);
  const { card } = await pair.defineAt(pair.original, impactDefinition({ expectation: noOutput }), 'missing-output');
  assert.deepEqual((await buildAssessment(issue, card, request, null)).prediction,
    { status: 'output-missing', expectation: noOutput });
  const noExpectation = await pair.defineAt(pair.original, impactDefinition(), 'no-expectation');
  assert.deepEqual((await buildAssessment(issue, noExpectation.card, request, null)).prediction,
    { status: 'none', expectation: null });
});

test('rejects inappropriate trial selection, actor, finding identity, times and positions', async t => {
  const { card1, original, first, defineAt } = await assessmentPair(t);
  const issue = await historyAt(original);
  const request = impactRequest();
  for (const [change, error] of [
    [{ through: 32, trial: 'missing' }, /finished trial/i],
    [{ through: 31 }, /finished trial/i],
    [{ through: 99 }, /position/i],
    [{ trial: 'TB' }, /goal/i],
    [{ actor: 'analyst-a' }, /performer/i],
    [{ actor: 'board-reviewer' }, /agent/i],
    [{ actor: 'undeclared' }, /agent/i],
    [{ id: 'orders' }, /fresh/i],
    [{ id: 'order-intake' }, /fresh/i],
    [{ id: 'integration' }, /fresh/i],
    [{ id: 'obs-B1' }, /fresh/i],
    [{ at: '2026-12-14T01:00:32.9999Z' }, /time/i],
    [{ summary: 'met' }, /unrecognized/i],
  ]) {
    await assert.rejects(buildAssessment(issue, card1, { ...request, ...change }, null), error);
  }
  await assert.rejects(buildAssessment(await historyAt(first.review), card1, request, null), /fresh/i);

  const late = await defineAt(original, impactDefinition({ at: '2026-12-14T01:00:34.0001Z' }), 'late-definition');
  await assert.rejects(buildAssessment(issue, late.card, request, null), /time/i);
  const last = await historyOf(appendReview(issue.bytes, impactObservation('at-limit', {
    pos: Number.MAX_SAFE_INTEGER, at: request.at,
  })));
  await assert.rejects(buildAssessment(last, card1, request, null), /safe review position/i);
});

test('rejects a bad finish or a run whose complete review differs from the issue history', async t => {
  const pair = await assessmentPair(t);
  const { card1, card1Dir, original, file } = pair;
  const request = impactRequest();
  const [issue, runA, runB] = await Promise.all([historyAt(original), openRun(pair.a), openRun(pair.b)]);
  await assert.rejects(buildAssessment(issue, card1, request, runA), /run.*trial/i);

  const shorter = await historyOf(issue.bytes.subarray(0, runB.execution.prefix.length));
  const oldDefinition = impactDefinition({ at: '2026-12-14T01:00:32Z' });
  const paths = setupScorecard(t, { bytes: shorter.bytes, definition: oldDefinition });
  const oldCard = await define(paths);
  await assert.rejects(buildAssessment(shorter, oldCard, { ...request, through: 32 }, runB), /prefix/i);
  const changed = issue.bytes.toString().trimEnd().split('\n');
  const observation = JSON.parse(changed.at(-1));
  changed[changed.length - 1] = JSON.stringify({ ...observation, reason: 'Recheck the impact assessment.' });
  const altered = await historyOf(Buffer.from(changed.join('\n') + '\n'));
  assert.notDeepEqual(altered.bytes, issue.bytes);
  await assert.rejects(buildAssessment(altered, oldCard, request, runB), /prefix/i);

  const badReview = file('bad-finish.jsonl');
  const records = issue.bytes.toString().trimEnd().split('\n').map(line => JSON.parse(line));
  const finish = records.find(entry => entry.id === 'FB1-run');
  finish.reason = 'The recorded account of the finish differs.';
  const changedFinish = await historyOf(Buffer.from(records.map(entry => JSON.stringify(entry)).join('\n') + '\n'));
  const early = setupScorecard(t, { bytes: (await through(issue, 31)).bytes, definition: oldDefinition });
  await assert.rejects(buildAssessment(changedFinish, await define(early), request, runB), /run.*finish/i);
  finish.actor = 'analyst-b';
  fs.writeFileSync(badReview, records.map(entry => JSON.stringify(entry)).join('\n') + '\n');
  const requestFile = file('bad-review-request.json');
  const out = file('bad-review-result');
  fs.writeFileSync(requestFile, JSON.stringify(request));
  await assert.rejects(assess({ review: badReview, card: card1Dir, request: requestFile, out }), /performer/i);
  assert.equal(fs.existsSync(out), false);
});

test('preserves the exact unterminated issue boundary and treats signed zero as zero', async t => {
  const pair = await assessmentPair(t);
  const records = fs.readFileSync(pair.original, 'utf8').trimEnd().split('\n');
  records[records.length - 1] = records.at(-1)
    .replace('"value":0', '"value":-0')
    .replace('Review the impact assessment.', 'Réviser the impact assessment.');
  const bytes = Buffer.from(records.join('\n'));
  const review = pair.file('unterminated.jsonl');
  fs.writeFileSync(review, bytes);
  const { cardDir } = await pair.defineAt(review, impactDefinition(), 'unterminated-card');
  const { assessment, review: nextReview } = await pair.assessAt(review, cardDir, impactRequest(), 'unterminated-assessment');
  const next = fs.readFileSync(nextReview);
  assert.equal(assessment.issue.length, bytes.length);
  assert.deepEqual(assessment.evidence, assessment.issue);
  assert.equal(assessment.criteria[0].rows[0].record.value, 0);
  assert.deepEqual(next.subarray(0, bytes.length), bytes);
  assert.equal(next[bytes.length], 10);
  assert.equal((await historyOf(next)).history.entries.at(-1).kind, 'finding');
});
