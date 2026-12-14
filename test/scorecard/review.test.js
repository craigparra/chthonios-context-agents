import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { findingFor } from '../../src/scorecard/finding.js';
import { measureOf } from '../../src/scorecard/protocol.js';
import { review } from '../../src/scorecard/review.js';
import { appendReview, assessmentPair, impactDefinition, impactObservation, impactRequest } from './fixtures.js';

function extend(file, accepted, ...entries) {
  fs.writeFileSync(file, appendReview(fs.readFileSync(accepted), ...entries));
  return file;
}

const expectation = {
  output: 'answer', goal: 'I1',
  test: { kind: 'value', measure: 'missed-readers', unit: 'consumers', op: 'eq', target: 0, exposure: true },
};

test('changing the rule differs from learning a fact', async t => {
  const { a, b, file, original, card1Dir, card2Dir, first, second, assessAt } = await assessmentPair(t, {
    definitions: { first: { expectation }, second: { expectation } },
  });
  const observation = impactObservation('missed-B1');
  const later = extend(file('new-evidence.jsonl'), second.review, observation);
  const third = await assessAt(later, card2Dir, impactRequest({
    through: 36, id: 'third-impact-finding', at: '2026-12-14T01:00:37Z',
  }), 'third', b);
  const forA = await assessAt(third.review, card1Dir, impactRequest({
    trial: 'A1', through: 30, id: 'a-impact-finding', at: '2026-12-14T01:00:38Z',
  }), 'a-assessment', a);
  const withheld = await assessAt(forA.review, card2Dir, impactRequest({
    through: 36, id: 'withheld', at: '2026-12-14T01:00:39Z',
  }), 'withheld', b);
  const at = '2026-12-14T01:00:40Z';
  const target = first.assessment.request.id;
  const challenge = {
    kind: 'challenge', pos: 40, at, id: 'challenge-first', actor: 'checker', target,
    reason: 'The results cover only precision.', grounds: 'An empty answer also gives zero false positives.',
    requested: 'Check for any missed readers.', example: 'The answer never mentions Billing.',
  };
  const response = {
    kind: 'response', pos: 41, at, id: 'respond-first', actor: 'analyst-b', challenge: challenge.id,
    reason: 'Clarify the scope.', answer: 'The card can add a check for missed readers.',
  };
  const resolution = {
    kind: 'resolution', pos: 42, at, id: 'resolve-first', actor: 'reviewer', challenge: challenge.id,
    reason: 'The challenge identifies a gap.', verdict: 'uphold',
  };
  const unrelatedFinding = {
    ...findingFor(first.assessment), pos: 43, at, id: 'unrelated',
    method: 'Manual record citing ' + findingFor(first.assessment).method,
  };
  const consumed = { trial: 'B1', output: 'answer' };
  const commission = {
    kind: 'commission', pos: 44, at, id: 'use-answer', actor: 'secretariat', goal: 'I1', grant: 'G1',
    recipient: 'integration', task: 'Check the answer on a later mapping.', reason: 'Test later use.',
    permitted: [consumed], requested: 'graph', maxTrials: 1, until: '2026-12-15T00:00:00Z',
  };
  const start = {
    kind: 'start', pos: 45, at, id: 'consumer', actor: 'integration', reason: 'Use the answer.',
    commission: commission.id, inputs: [consumed],
  };
  const finish = {
    kind: 'finish', pos: 46, at, id: 'finish-consumer', actor: 'integration', reason: 'Return the graph.',
    trial: start.id, result: 'success', outputs: ['graph'],
  };
  const outcome = impactObservation('consumer-outcome', {
    pos: 47, at, trial: start.id, subject: start.id, source: consumed, value: 1,
  });
  const latest = extend(file('latest.jsonl'), withheld.review, challenge, response, resolution,
    unrelatedFinding, commission, start, finish, outcome);

  const sameTrial = { review: latest, assessments: [third.dir, first.dir, second.dir], runs: [b] };
  const r = await review(sameTrial);
  assert.equal(r.corpus, 'orders');
  assert.deepEqual(r.cutoff, { pos: 47, at });
  assert.equal(r.view, 'trial');
  assert.deepEqual(r.changes.map(change => change.sameEvidence), [true, false]);
  const added = r.changes[0].criteria.find(criterion => criterion.key === 'missed-readers');
  assert.equal(added.before, 'absent');
  assert.equal(added.after, 'unknown');
  assert.deepEqual(added.test, { before: null, after: expectation.test });
  assert.equal(added.requirement.after.required, true);
  const measured = r.changes[1].criteria.find(criterion => criterion.key === 'missed-readers');
  assert.deepEqual(measured.observations, { before: [], after: [observation.id] });
  assert.deepEqual([measured.before, measured.after], ['unknown', 'met']);
  assert.deepEqual(r.changes[1].evidence, { before: second.assessment.evidence, after: third.assessment.evidence });

  assert.deepEqual(r.applications.map(application => application.finding.id),
    [first, second, third].map(application => application.assessment.request.id));
  assert.deepEqual(r.applications[0].finding, findingFor(first.assessment));
  assert.equal(r.applications[0].disputes[0].status, 'upheld');
  assert.deepEqual(r.applications[0].disputes[0].records, [challenge, response, resolution]);
  assert.deepEqual(r.applications.map(application => application.followUp.status),
    ['issued', 'requirements-unmet', 'issued']);
  assert.deepEqual(r.applications[0].followUp.uses.map(({ trial, verdict }) => [trial, verdict]),
    [['consumer', 'contradicts']]);
  assert.deepEqual(r.unverified.map(({ id }) => id), ['a-impact-finding', 'withheld']);

  const acrossTrials = { review: latest, assessments: [forA.dir, first.dir], runs: [a, b] };
  const byCard = await review(acrossTrials);
  assert.equal(byCard.view, 'card');
  assert.deepEqual(byCard.changes, []);
  assert.deepEqual(byCard.unverified, []);
  assert.deepEqual(await review({ ...acrossTrials, assessments: [first.dir, forA.dir], runs: [b, a] }), byCard);

  const partial = { review: latest, assessments: [second.dir, third.dir], runs: [b] };
  assert.deepEqual((await review(partial)).unverified, [
    { id: 'withheld', pos: 39, card: withheld.assessment.card.digest },
  ]);

  const incompatible = { ...acrossTrials, assessments: [forA.dir, second.dir] };
  await assert.rejects(review(incompatible), /common trial or card/i);
  const unrelated = extend(file('unrelated.jsonl'), original, { ...unrelatedFinding, pos: 34 });
  await assert.rejects(review({ review: unrelated, assessments: [first.dir], runs: [b] }), /prefix|successor/i);
  await assert.rejects(review({ review: latest, assessments: [] }), /assessment/i);
});

test('reports the difference between a review-only assessment and a verified run', async t => {
  const { b, first, second, card2Dir, assessAt } = await assessmentPair(t);
  const withoutRun = await assessAt(second.review, card2Dir, impactRequest({
    id: 'without-run', at: '2026-12-14T01:00:36Z',
  }), 'without-run');
  const r = await review({ review: withoutRun.review, assessments: [first.dir, withoutRun.dir], runs: [b] });
  const [comparison] = r.changes;
  assert.deepEqual(comparison.evidence.before, comparison.evidence.after);
  assert.equal(comparison.sameEvidence, false);
  assert.deepEqual(comparison.execution, { before: first.assessment.execution.digest, after: null });
  assert.deepEqual(r.unverified.map(({ id }) => id), [second.assessment.request.id]);
});

test('retains judge changes without an evidence or review-only execution change', async t => {
  const { second, file, defineAt, assessAt } = await assessmentPair(t);
  const judgement = { kind: 'judgement', rubric: 'Did each cited consumer read the field?', unit: 'verdict', target: true };
  const definition = impactDefinition({ at: '2026-12-14T01:00:37Z' });
  definition.criteria[0].test = judgement;
  const record = (id, actor, pos) => impactObservation(id, {
    actor, pos, measure: measureOf(judgement), value: true, unit: 'verdict', denominator: undefined, supports: ['obs-B1'],
  });
  const evidence = extend(file('judgements.jsonl'), second.review,
    record('judge-checker', 'checker', 36), record('judge-analyst-b', 'analyst-b', 37));
  const { cardDir } = await defineAt(evidence, definition, 'judgement-card');
  const x = await assessAt(evidence, cardDir, impactRequest({
    through: 37, id: 'judged-by-checker', at: definition.at,
  }), 'first-judgement');
  const y = await assessAt(x.review, cardDir, impactRequest({
    through: 37, id: 'judged-by-analyst-b', at: definition.at, actor: 'checker',
  }), 'second-judgement');
  const r = await review({ review: y.review, assessments: [y.dir, x.dir] });
  const [change] = r.changes;
  assert.equal(change.sameEvidence, true);
  assert.deepEqual(change.execution, { before: null, after: null });
  assert.deepEqual(change.assessor, { before: 'analyst-b', after: 'checker' });
  const [criterion] = change.criteria;
  assert.deepEqual(criterion.judges, { before: ['checker'], after: ['analyst-b'] });
  assert.deepEqual([criterion.before, criterion.after], ['met', 'met']);
});

test('compares equal-numbered forks by digest and preserves each requirement', async t => {
  const { b, first, second, card1Dir, defineAt, assessAt } = await assessmentPair(t);
  const definition = impactDefinition({ at: '2026-12-14T01:00:35Z' }, true);
  definition.criteria[0].required = false;
  definition.criteria[0].test.target = 1;
  const fork = await defineAt(first.review, definition, 'fork', card1Dir);
  const x = await assessAt(second.review, fork.cardDir, impactRequest({
    id: 'fork-finding', at: '2026-12-14T01:00:36Z',
  }), 'fork-assessment', b);
  const r = await review({ review: x.review, assessments: [x.dir, second.dir], runs: [b] });
  assert.deepEqual(r.applications.map(application => application.assessment.card.revision), [2, 2]);
  const [change] = r.changes;
  assert.deepEqual(change.card, { before: second.assessment.card.digest, after: fork.card.digest });
  const criterion = change.criteria.find(({ key }) => key === 'false-positives');
  assert.deepEqual([criterion.requirement.before.required, criterion.requirement.after.required], [true, false]);
  assert.deepEqual([criterion.test.before.target, criterion.test.after.target], [0, 1]);
  assert.equal((await review({ review: x.review, assessments: [x.dir], runs: [b] })).view, 'trial');
});

test('matching evidence positions can bind different original bytes', async t => {
  const { file, original, defineAt, assessAt } = await assessmentPair(t);
  const withoutSeparator = file('without-separator.jsonl');
  fs.writeFileSync(withoutSeparator, fs.readFileSync(original).subarray(0, -1));
  const { cardDir } = await defineAt(withoutSeparator, impactDefinition(), 'separator-card');
  const first = await assessAt(withoutSeparator, cardDir, impactRequest(), 'before-separator');
  const second = await assessAt(first.review, cardDir, impactRequest({
    id: 'after-separator', at: '2026-12-14T01:00:35Z',
  }), 'after-separator');

  const r = await review({ review: second.review, assessments: [first.dir, second.dir] });
  const [change] = r.changes;
  assert.equal(change.evidence.before.pos, change.evidence.after.pos);
  assert.equal(change.evidence.before.length + 1, change.evidence.after.length);
  assert.equal(change.sameEvidence, false);
});
