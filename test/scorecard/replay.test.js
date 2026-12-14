import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { sha256 } from '../../src/kit/version.js';
import { successor } from '../../src/scorecard/finding.js';
import { replay, replayBatch } from '../../src/scorecard/replay.js';
import { refKey } from '../../src/trial/bindings.js';
import { historyOf } from '../../src/trial/history.js';
import { record } from '../../src/trial/record.js';
import { openRun } from '../../src/trial/run.js';
import { jsonBytes, readJson, seal, unseal } from '../../src/trial/storage.js';
import { appendReview, assessmentPair, impactDefinition, impactObservation, impactRequest } from './fixtures.js';

const historyAt = file => historyOf(fs.readFileSync(file));

function challenge(target, pos) {
  return {
    kind: 'challenge', id: 'challenge-assessment', pos, at: '2026-12-14T01:00:49Z', actor: 'checker', target,
    reason: 'The assessment might miss an omission.', grounds: 'Precision does not establish completeness.',
    requested: 'Check for missing readers.', example: 'An empty answer has zero false positives.',
  };
}

test('replays moved assessments in finding order after an observation and a challenge', async t => {
  const { file, b, first, second } = await assessmentPair(t);
  const later = impactObservation('reader-check', { pos: 38, at: '2026-12-14T01:00:38Z' });
  const latest = await historyOf(appendReview(fs.readFileSync(second.review), later, challenge(first.assessment.request.id, 40)));
  fs.writeFileSync(first.review, latest.bytes);
  fs.writeFileSync(b + '/review.jsonl', latest.bytes);
  const firstDir = file('moved-first');
  const secondDir = file('moved-second');
  fs.renameSync(first.dir, firstDir);
  fs.renameSync(second.dir, secondDir);

  const applications = await replay(latest, [secondDir, firstDir], [b]);
  assert.deepEqual(applications.map(x => x.assessment.summary), ['met', 'unknown']);
  assert.deepEqual(applications.map(x => x.finding.id), ['first-impact-finding', 'second-impact-finding']);
  assert.deepEqual(applications.map(x => x.assessment.digest), [first.assessment.digest, second.assessment.digest]);
});

test('replay accepts an incomplete record after the attached finding', async t => {
  const { b, first, second } = await assessmentPair(t);
  const latest = await historyAt(second.review);
  const original = await replay(latest, [first.dir], [b]);
  const incomplete = '{"kind":"observation"';
  fs.appendFileSync(first.review, incomplete);
  assert.deepEqual(await replay(latest, [first.dir], [b]), original);

  fs.appendFileSync(b + '/review.jsonl', incomplete);
  await assert.rejects(replay(latest, [first.dir], [b]), /JSON/);
});

test('recovers a sparse multibyte issue without its later separator and treats signed zero as zero', async t => {
  const { file, b, original, defineAt, assessAt } = await assessmentPair(t);
  const observation = impactObservation('sparse', { pos: 41, at: '2026-12-14T01:00:41Z', reason: 'Le résultat est contrôlé.' });
  const complete = appendReview(fs.readFileSync(original), observation);
  const bytes = complete.subarray(0, -1);
  const review = file('unterminated.jsonl');
  fs.writeFileSync(review, bytes);
  const { cardDir } = await defineAt(review, impactDefinition({ at: observation.at }), 'sparse-card');
  const issued = await assessAt(review, cardDir, impactRequest({ through: 41, at: observation.at }), 'sparse-assess', b);
  const latest = await historyOf(appendReview(fs.readFileSync(issued.review), challenge(issued.assessment.request.id, 45)));
  const declaration = issued.dir + '/assessment.json';
  const spelling = fs.readFileSync(declaration, 'utf8');
  assert.match(spelling, /"value":0/);
  fs.writeFileSync(declaration, spelling.replace('"value":0', '"value":-0'));

  const [{ assessment, finding }] = await replay(latest, [issued.dir], [b]);
  assert.equal(assessment.issue.length, bytes.length);
  assert.deepEqual(assessment.issue, assessment.card.prefix);
  assert.deepEqual(assessment.issue, assessment.evidence);
  assert.equal(finding.pos, 42);
  assert.equal(assessment.criteria[0].rows[0].record.value, 0);

  const edited = await historyOf(Buffer.from(latest.bytes.toString().replace('contrôlé', 'contrôlée')));
  await assert.rejects(replay(edited, [issued.dir], [b]), /prefix/);
  fs.writeFileSync(issued.review, fs.readFileSync(issued.review).subarray(0, -1));
  await assert.rejects(replay(latest, [issued.dir], [b]), /prefix|successor/);
});

test('rejects findings rewritten in either supplied history while keeping their method', async t => {
  const { b, first, second } = await assessmentPair(t);
  const latest = await historyAt(second.review);
  const rewrite = bytes => Buffer.from(bytes.toString().replace('Required criteria were met.', 'All requirements were met.'));
  const changedFinding = await historyOf(rewrite(latest.bytes));
  assert.equal(changedFinding.history.byId.get(first.assessment.request.id).method,
    latest.history.byId.get(first.assessment.request.id).method);
  await assert.rejects(replay(changedFinding, [first.dir], [b]), /prefix|successor/);
  fs.writeFileSync(first.review, rewrite(fs.readFileSync(first.review)));
  await assert.rejects(replay(latest, [first.dir], [b]), /prefix|successor/);
});

test('recomputes historical terms and scores even when an edited assessment is resealed', async t => {
  const { b, first, original } = await assessmentPair(t);
  const issue = await historyAt(original);
  const { digest, ...body } = first.assessment;
  const { digest: cardDigest, ...card } = body.card;
  const { goal } = card.terms;
  const term = { ...goal, effect: goal.effect + ' Edited.' };
  const forgedCard = seal({ ...card, terms: { ...card.terms, goal: term } });
  for (const [forged, expected] of [
    [seal({ ...body, card: forgedCard }), /historical definition/],
    [seal({ ...body, summary: 'missed' }), /assessment.*differs/i],
  ]) {
    const forgedHistory = await successor(issue, forged);
    fs.writeFileSync(first.review, forgedHistory.bytes);
    fs.writeFileSync(first.dir + '/assessment.json', jsonBytes(forged));
    await assert.rejects(replay(forgedHistory, [first.dir], [b]), expected);
  }
});

test('keeps a review-only assessment review-only beside an assessment with a run', async t => {
  const { assessAt, b, card1Dir, first } = await assessmentPair(t);
  const request = impactRequest({ id: 'review-only', at: '2026-12-14T01:00:35Z' });
  const other = await assessAt(first.review, card1Dir, request, 'without-run');
  const latest = await historyAt(other.review);

  const applications = await replay(latest, [other.dir, first.dir], [b]);
  assert.deepEqual(applications.map(x => x.assessment.execution?.digest ?? null), [first.assessment.execution.digest, null]);
  assert.deepEqual(await replay(latest, [other.dir], []), applications.slice(-1));
  await assert.rejects(replay(latest, [other.dir], [b]), /surplus|unexpected|extra/i);
});

test('replay validates every card definition before reading any supplied run', async t => {
  const { first, second, file } = await assessmentPair(t);
  const declaration = second.dir + '/assessment.json';
  const assessment = unseal(readJson(declaration), 'chthonios-assessment/1');
  const card = unseal(assessment.card, 'chthonios-scorecard/1');
  Object.assign(card.definition.criteria[0].test, { op: 'max', target: 'zero' });
  fs.writeFileSync(declaration, jsonBytes(seal({ ...assessment, card: seal(card) })));
  const latest = await historyAt(second.review);
  const run = file('missing-execution');
  fs.mkdirSync(run);

  await assert.rejects(replay(latest, [first.dir, second.dir], [run]), /numeric bound requires a number/);
});

test('replay checks the issued finding and every run binding', async t => {
  const { a, b, first, second } = await assessmentPair(t);
  const latest = await historyAt(second.review);
  await assert.rejects(replay(latest, [first.dir], []), /missing.*run/i);
  await assert.rejects(replay(latest, [first.dir], [a]), /run/i);
  await assert.rejects(replay(latest, [first.dir], [b, a]), /surplus|unexpected|extra/i);
  await assert.rejects(replay(latest, [first.dir], [b, b]), /duplicate|surplus|extra/i);
  await assert.rejects(replay(latest, [first.dir, first.dir], [b]), /duplicate.*finding/i);

  const review = b + '/review.jsonl';
  const original = fs.readFileSync(review, 'utf8');
  fs.writeFileSync(review, original.replace('obs-B1', 'obs-rewritten'));
  await assert.rejects(replay(latest, [first.dir], [b]), /prefix/);
  fs.writeFileSync(review, original);
  fs.appendFileSync(b + '/outputs/answer.json', 'changed');
  await assert.rejects(replay(latest, [first.dir], [b]), /SHA-256.*answer/);
});

test('rejects distinct verified executions for one trial with identical start and finish', async t => {
  const { a, b, paths, file, first, card1Dir, assessAt } = await assessmentPair(t);
  const result = file('alternate-result.json');
  fs.writeFileSync(result, jsonBytes({ ...readJson(paths.result), reporter: 'participant' }));
  const alternate = file('alternate-run');
  await record({ review: a + '/review.jsonl', preparation: file('prep-B1'), result, files: paths.returned, out: alternate });
  const normal = await openRun(b);
  const changed = await openRun(alternate);
  assert.deepEqual(changed.execution.start, normal.execution.start);
  assert.deepEqual(changed.execution.finish, normal.execution.finish);
  assert.notEqual(changed.digest, normal.digest);

  const latest = await historyAt(first.review);
  await assert.rejects(replay(latest, [first.dir], [alternate]), /run/i);
  const request = impactRequest({ id: 'alternate-execution', at: '2026-12-14T01:00:35Z' });
  const other = await assessAt(first.review, card1Dir, request, 'alternate-assessment', alternate);
  await assert.rejects(replay(await historyAt(other.review), [first.dir, other.dir], [b, alternate]), /conflicting.*B1/i);
});

async function earlierTrial(pair, review) {
  const request = impactRequest({ trial: 'A1', through: 30, id: 'earlier-trial', at: '2026-12-14T01:00:39Z' });
  return pair.assessAt(review, pair.card1Dir, request, 'a-assessment', pair.a);
}

test('rejects conflicting inherited bindings even for an unused input', async t => {
  const pair = await assessmentPair(t);
  const { a, b, file, original, card1Dir, assessAt } = pair;
  const alternate = file('conflicting-run');
  fs.cpSync(b, alternate, { recursive: true });
  const { execution } = await openRun(alternate);
  for (const index of [execution.index, execution.receipt.index]) index[0].sha256 = sha256('other A');
  fs.writeFileSync(alternate + '/execution.json', jsonBytes(seal(execution)));
  const other = await assessAt(original, card1Dir, impactRequest(), 'assessment-with-conflict', alternate);
  const earlier = await earlierTrial(pair, other.review);
  const accepted = await historyAt(earlier.review);

  assert.equal((await replay(accepted, [other.dir], [alternate])).length, 1);
  assert.equal((await replay(accepted, [earlier.dir], [a])).length, 1);
  await assert.rejects(replay(accepted, [other.dir, earlier.dir], [alternate, a]), /Conflicting.*TA/);
});

test('checks unbound reported digests against other runs even in a partial report', async t => {
  const pair = await assessmentPair(t, { executions: { a: { inputs: [
    { ref: null, sha256: null }, { ref: { trial: 'TB', output: 'graph' }, sha256: sha256('edited') },
  ] } } });
  const { a, b, first } = pair;
  const earlier = await earlierTrial(pair, first.review);
  const accepted = await historyAt(earlier.review);

  assert.equal((await replay(accepted, [first.dir], [b])).length, 1);
  assert.equal((await replay(accepted, [earlier.dir], [a])).length, 1);
  await assert.rejects(replay(accepted, [first.dir, earlier.dir], [a, b]), /Reported SHA-256.*graph.*TB/);
});

test('batch replay exposes runs by trial and hashes by reference', async t => {
  const { a, b, first, second } = await assessmentPair(t);
  const accepted = await historyAt(second.review);
  const batch = await replayBatch(accepted, [first.dir], [b, a], new Set(['A1', 'B1']));

  assert.deepEqual([...batch.runs.keys()].sort(), ['A1', 'B1']);
  assert.equal(batch.runs.get('B1').digest, first.assessment.execution.digest);
  assert.equal(batch.hashes.get(refKey({ trial: 'B1', output: 'answer' })), sha256(fs.readFileSync(b + '/outputs/answer.json')));
  assert.deepEqual(batch.applications, await replay(accepted, [first.dir], [b]));
  await assert.rejects(replayBatch(accepted, [first.dir], [b, a], null), /Unexpected supplied run/);
  await assert.rejects(replayBatch(accepted, [first.dir], [b, a], new Set(['B1'])), /Unexpected supplied run.*A1/);
  await assert.rejects(replayBatch(accepted, [first.dir], [b], new Set(['A1'])), /Unexpected assessment trial.*B1/);
});
