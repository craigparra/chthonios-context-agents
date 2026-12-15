import assert from 'node:assert/strict';
import test from 'node:test';
import { contributions } from '../../src/selection/contribution.js';
import { pilotRequest, pilotSample } from './pilot.js';
import { sample } from './study.js';

function pair({ view, policy, round, pilot }, index = 0) {
  const result = contributions(view, policy, round, pilot, pilot.cases[index]);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
  return result;
}

test('the second assessment can share the evidence prefix without rewriting its issue time', async t => {
  const cardPair = pair(await pilotSample(t, { role: 'card', limit: 1 }));
  const judgePair = pair(await pilotSample(t, { role: 'judge', limit: 1 }));
  const workPair = pair(await pilotSample(t, { role: 'work', limit: 1 }));
  for (const valid of [cardPair, judgePair, workPair]) assert.deepEqual(valid.reasons, []);
  assert.equal(cardPair.challenger.retrospective, true);
  assert.equal(cardPair.incumbent.recommendation, 'accept');
  assert.equal(cardPair.challenger.recommendation, 'investigate');
  assert.equal(judgePair.challenger.recommendation, 'investigate');
  assert.equal(workPair.incumbent.summary, 'met');

  const unrelatedFacts = pair(await pilotSample(t, { role: 'judge', limit: 1,
    vote(decision, vote) { vote.supports = ['list-control-1']; },
  }));
  const disputedVote = pair(await pilotSample(t, { role: 'judge', limit: 1,
    more: pilot => [{
      kind: 'challenge', actor: 'observer', id: 'dispute', target: pilot.cases[0].decisions[1].id,
      reason: 'Confirm independence.', grounds: 'The sessions may overlap.', requested: 'Recheck.', example: 'Both votes cite the same notes.',
    }],
  }));
  const selfMark = pair(await pilotSample(t, { role: 'card', limit: 1,
    facts(slot, facts) { facts[0].actor = 'assessor'; },
  }));
  const laterEvidence = pair(await pilotSample(t, { role: 'card', limit: 1,
    assess(decision, request) { if (decision.side === 'challenger') request.through++; },
  }));
  const localMiss = pair(await pilotSample(t, { role: 'work', limit: 1,
    answer(slot, answer) { if (slot.side === 'incumbent') answer.readers.pop(); },
  }));
  const substitute = pair(await pilotSample(t, { role: 'work', limit: 1,
    assess(decision, request) { request.id += '-substitute'; },
  }));
  for (const row of [unrelatedFacts, disputedVote, selfMark, laterEvidence, localMiss, substitute]) {
    assert.ok(row.reasons.length);
  }
});

test('work keeps exact answer bindings, scheduled facts and authors even when no recipient has started', async t => {
  const setup = await pilotSample(t, { role: 'work', limit: 1, producersOnly: true });
  const { pilot, view } = setup;
  const [item] = pilot.cases;
  const row = pair(setup);
  assert.deepEqual(row.reasons, []);
  for (const { trial, facts, side } of item.producers) {
    const [output] = view.batch.runs.get(trial).execution.outputs;
    assert.deepEqual(row[side].inputs, [{ ...output, path: 'answer.json' }]);
    assert.equal(row[side].sha256, output.sha256);
    assert.equal(row[side].trial, trial);
    assert.equal(row[side].prediction.status, 'issued');
    assert.deepEqual(row[side].evidence, row[side].issue);
    assert.ok(facts.every(id => row.dependencies.includes(id)));
  }
  for (const actor of ['analyst', 'checker', 'assessor', 'card-author']) assert.ok(row.actors.includes(actor));
  assert.notEqual(row.incumbent.sha256, row.challenger.sha256);
  const absent = pair(setup, 1);
  for (const side of [absent.incumbent, absent.challenger]) {
    assert.equal(side.pos, null);
    assert.equal(side.sha256, null);
    assert.deepEqual(side.inputs, []);
    assert.ok(side.reasons.includes('missing-run'));
  }
});

test('the first finding with the pinned card stands even if only a later assessment is attached', async t => {
  const study = await sample(t);
  const setup = await pilotSample(t, {
    setup: study, limit: 1, producersOnly: true,
    beforeDecision(decision, facts) {
      if (decision.side !== 'incumbent') return [];
      return [{
        kind: 'finding', actor: decision.actor, id: 'first-reading', target: decision.trial,
        reason: 'Read the local measurements.', interpretation: 'Unverified.', uncertainty: 'Check evidence.',
        proposal: 'Review this reading.', supports: [facts[0].id], refutes: [],
        method: 'scorecard/1/' + study.policy.cardDigest + '/' + 'a'.repeat(64),
      }];
    },
  });
  const row = pair(setup);
  assert.equal(row.incumbent.decision, 'first-reading');
  assert.equal(row.incumbent.summary, null);
  assert.ok(row.reasons.includes('unverified-assessment'));
  assert.ok(row.reasons.includes('wrong-decision'));
});

test('a card needs a verified execution and consecutive issues with an identical prefix', async t => {
  const gap = pair(await pilotSample(t, {
    role: 'card', limit: 1, withoutRun: decision => decision.side === 'challenger',
    beforeDecision(decision, facts) {
      return decision.side === 'challenger' ? [{ ...facts[0], id: 'extra-diagnostic', measure: 'diagnostic' }] : [];
    },
  }));
  assert.ok(gap.reasons.includes('different-card-evidence'));
  assert.ok(gap.reasons.includes('unbound-assessment'));
  const reversed = pair(await pilotSample(t, { role: 'card', limit: 2 }), 1);
  assert.deepEqual(reversed.reasons, []);
  assert.equal(reversed.challenger.retrospective, false);
  assert.equal(reversed.incumbent.retrospective, true);
  assert.deepEqual(reversed.challenger.evidence, reversed.incumbent.evidence);
  assert.equal(reversed.challenger.pos, reversed.incumbent.issue.pos);
});

test('recommendations follow the fixed boolean target, with exactly one neutral file after the answer', async t => {
  const row = pair(await pilotSample(t, {
    role: 'judge', limit: 1, changePolicy(policy) { policy.target = false; },
  }));
  assert.deepEqual(row.reasons, []);
  assert.deepEqual(row.incumbent.inputs[0], row.challenger.inputs[0]);
  for (const [side, recommendation] of [['incumbent', 'investigate'], ['challenger', 'accept']]) {
    const contribution = row[side];
    assert.equal(contribution.value, side === 'incumbent');
    assert.equal(contribution.recommendation, recommendation);
    assert.equal(contribution.inputs.length, 2);
    assert.deepEqual(contribution.inputs[1], {
      ref: { source: 'advice-' + recommendation }, path: 'advice.txt', sha256: contribution.sha256,
    });
  }
  assert.notEqual(row.incumbent.sha256, row.challenger.sha256);
  const swapped = pair(await pilotSample(t, {
    role: 'card', limit: 1, adviceInputs: ({ advice }, label) => [label === 'accept' ? advice.investigate : advice.accept],
  }));
  const both = pair(await pilotSample(t, {
    role: 'judge', limit: 1,
    adviceInputs: ({ advice }) => [advice.accept, { ...advice.investigate, path: 'another.txt' }],
  }));
  for (const bad of [swapped, both]) assert.ok(bad.reasons.includes('wrong-handover'));
});

test('an omitted decision cannot be replaced with another judge or a controlled response', async t => {
  for (const role of ['card', 'judge']) {
    const missing = pair(await pilotSample(t, { role, limit: 1, omitDecision: row => row.side === 'challenger' }));
    assert.equal(missing.challenger.pos, null);
    assert.equal(missing.challenger.recommendation, null);
    assert.equal(missing.challenger.sha256, null);
    assert.ok(missing.challenger.reasons.length);
  }
  const wrong = pair(await pilotSample(t, {
    role: 'judge', limit: 1,
    vote(decision, vote) {
      if (decision.side === 'incumbent') vote.persona = 'other';
      else vote.circumstances = 'evaluation/1/packet/seal\nRead the control.';
    },
  }));
  assert.ok(wrong.incumbent.reasons.includes('wrong-vote'));
  assert.ok(wrong.challenger.reasons.includes('invalid-judge-session'));
});

test('conflicting votes by a judge and reused session accounts stay visible', async t => {
  let first;
  const row = pair(await pilotSample(t, {
    role: 'judge', limit: 1,
    vote(decision, vote) {
      vote.circumstances = 'A single session.';
      first ??= vote;
    },
    more: () => [{ ...first, id: 'revised-vote', value: !first.value }],
  }));
  assert.ok(row.reasons.includes('conflicting-vote'));
  assert.ok(row.reasons.includes('invalid-judge-session'));
  assert.ok(row.dependencies.includes('revised-vote'));
  assert.equal(row.incumbent.value, true);
  assert.equal(row.challenger.value, false);
});

test('partial returns have explicit gaps and include the reserved decision ID', async t => {
  for (const role of ['work', 'card', 'judge']) {
    const setup = await pilotSample(t, { role, limit: 0 });
    const row = pair(setup);
    assert.equal(row.status, 'unresolved');
    for (const { id, side } of setup.pilot.cases[0].decisions) {
      assert.equal(row[side].reserved, id);
      assert.equal(row[side].decision, null);
      assert.equal(row[side].status, 'unresolved');
      assert.equal(row[side].sha256, null);
      assert.deepEqual(row[side].inputs, []);
    }
  }
});

test('a non-current work assessment and a change to the protected producer settings each block handover', async t => {
  const row = pair(await pilotSample(t, {
    limit: 1,
    beforeDecision(decision, facts) {
      return decision.side === 'incumbent' ? [{ ...facts[0], id: 'extra-check', measure: 'diagnostic' }] : [];
    },
    result(slot, report) {
      if (slot.kind === 'producer' && slot.side === 'challenger') report.settings.modelRevision = 'substitute';
    },
  }));
  assert.ok(row.incumbent.reasons.includes('retrospective-assessment'));
  assert.ok(row.challenger.reasons.includes('reported-use-differs-from-plan'));
});

test('a prior vote preempts a reserved return and a disputed fact affects both judgements', async t => {
  const study = await sample(t, { role: 'judge' });
  const rubric = study.round.incumbent.rubricDigest;
  const setup = await pilotSample(t, {
    setup: study, limit: 1,
    beforeDecision(decision, facts) {
      if (decision.side === 'challenger') return [];
      return [{
        ...facts[0], id: 'unreserved', actor: decision.actor, unit: 'decision', value: true,
        measure: 'judgement/' + rubric, supports: [facts[0].id],
      }];
    },
    more: pilot => [{
      kind: 'challenge', id: 'dispute', target: pilot.cases[0].producers[0].facts[0], actor: 'observer',
      reason: 'Confirm the list.', grounds: 'A reader may be missing.', requested: 'Recheck.', example: 'Courier.',
    }],
  });
  const row = pair(setup);
  assert.ok(row.incumbent.reasons.includes('not-first-vote'));
  assert.deepEqual(row.incumbent.disputes, ['dispute']);
  assert.deepEqual(row.challenger.disputes, ['dispute']);
  assert.ok(row.reasons.includes('disputed-contribution'));
});

test('comparative advice follows a missed summary even with a contested criterion', async t => {
  const study = await sample(t, { role: 'card' });
  const request = pilotRequest(study);
  const [first, second] = request.pilot.cases;
  for (const item of [first, second]) item.common.facts.push('additional-check-' + item.id);
  const setup = await pilotSample(t, {
    setup: study, request, limit: 2,
    answer(slot, answer) {
      if (slot.trial === first.common.trial) answer.readers.push('Unrelated');
    },
    facts(slot, facts) {
      facts.push({ ...facts[1], id: slot.facts[2], value: 0, reason: 'A second check found no missing reader.' });
    },
  });
  const missed = pair(setup);
  assert.deepEqual(missed.challenger.criteria, [
    { key: 'false-positives', status: 'missed' }, { key: 'missed-readers', status: 'contested' },
  ]);
  assert.equal(missed.challenger.summary, 'missed');
  assert.equal(missed.challenger.recommendation, 'investigate');
  assert.ok(first.common.facts.every(id => missed.dependencies.includes(id)));
  assert.deepEqual(missed.reasons, []);
  const contested = pair(setup, 1);
  assert.equal(contested.challenger.summary, 'contested');
  assert.equal(contested.challenger.recommendation, null);
  assert.ok(contested.challenger.reasons.includes('unresolved-summary'));
  assert.equal(contested.status, 'unresolved');
});
