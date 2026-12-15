import assert from 'node:assert/strict';
import test from 'node:test';
import { budget } from '../../src/selection/budget.js';
import { executionFor } from '../../src/selection/execution.js';
import { schedulePilot } from '../../src/selection/schedule.js';
import { at } from './fixtures.js';
import { pilotRequest, pilotSample } from './pilot.js';
import { sample } from './study.js';

function schedule({ view, policy, round }, request) {
  return schedulePilot(view, policy, round, request);
}

test('planned capacity covers every producer and consumer, even before an output exists', async t => {
  const setup = await sample(t);
  const request = pilotRequest(setup);
  const work = schedule(setup, request);
  const other = await sample(t, { role: 'card' });
  const advice = schedule(other, pilotRequest(other));
  const total = budget(setup.snapshot, setup.policy, [setup.round], work);
  assert.equal(work.starts.length, 16);
  assert.equal(advice.starts.length, 12);
  assert.deepEqual(work.cases.map(c => c.first), ['incumbent', 'challenger', 'incumbent', 'challenger']);
  assert.equal(total.used + total.planned, 31);
  const duplicate = structuredClone(request);
  duplicate.pilot.cases[0].consumer.id = duplicate.pilot.cases[0].producer.id;
  assert.throws(() => schedule(setup, duplicate), /Reserved pilot ID/);
  for (const change of [
    ({ cases }) => { cases[0].family = cases[1].family; },
    ({ cases }) => { cases[0].family = 'billing'; },
    ({ cases }) => { cases[0].id = 'P26'; },
    ({ cases }) => { cases.push(cases[0]); },
    ({ cases }) => { cases.pop(); },
    pilot => { pilot.closesAt = at('10:01'); },
  ]) {
    const bad = structuredClone(request);
    change(bad.pilot);
    assert.throws(() => schedule(setup, bad));
  }
});

test('a fixed schedule rejects conflicts between contributors, evaluators and observers', async t => {
  const setup = await sample(t);
  for (const changes of [
    { observer: 'analyst' }, { observer: 'architect' }, { observer: 'assessor' }, { observer: 'checker' },
    { observer: 'card-author' }, { checker: 'analyst' }, { checker: 'board' },
    { assessor: 'checker' }, { assessor: 'architect' }, { assessor: 'analyst' }, { assessor: 'card-author' },
  ]) {
    const request = pilotRequest(setup);
    Object.assign(request.pilot.cases[0], changes);
    assert.throws(() => schedule(setup, request), /independent/, JSON.stringify(changes));
  }
  const allowed = pilotRequest(setup);
  allowed.pilot.cases[0].observer = 'coordinator';
  assert.equal(schedule(setup, allowed).cases[0].consumers[0].observer, 'coordinator');

  const judge = await sample(t, { role: 'judge' });
  for (const changes of [{ checker: 'judge-A' }, { observer: 'judge-B' }, { observer: 'assessor' }]) {
    const request = pilotRequest(judge);
    Object.assign(request.pilot.cases[0], changes);
    assert.throws(() => schedule(judge, request), /independent/, JSON.stringify(changes));
  }
});

function inspect({ view, pilot, policy }, slot, ceilings = policy.ceilings) {
  return executionFor(view, slot, { afterPos: pilot.pos, closesAt: pilot.closesAt }, ceilings);
}

test('execution checks the actual reported bytes and authority of each reserved attempt', async t => {
  const setup = await pilotSample(t, {
    limit: 1,
    result(slot, result) {
      if (slot.side !== 'incumbent') return;
      if (slot.kind === 'producer') result.inputs[0].sha256 = '0'.repeat(64);
      else result.actor = 'checker';
    },
  });
  const [item] = setup.pilot.cases;
  const wrongBytes = inspect(setup, item.producers[0]);
  const outsideAuthority = inspect(setup, item.consumers[0]);
  assert.ok(wrongBytes.reasons.length && outsideAuthority.reasons.length);
  assert.ok(outsideAuthority.reasons.includes('invalid-start-authority'));
});

test('only a fresh, complete and affordable schedule may open during the approved window', async t => {
  const setup = await sample(t, { role: 'judge' });
  const request = pilotRequest(setup);
  const assignment = setup.view.audits.get('E26').assignments[0];
  const reserved = [assignment.id, assignment.responses[0].id, 'selector', 'pilot-2', 'impact',
    setup.study.slots[0].request.trial, 'T26', request.pilot.cases[1].challenger.consumer.outcome];
  for (const id of reserved) {
    const bad = structuredClone(request);
    bad.pilot.cases[0].incumbent.vote = id;
    assert.throws(() => schedule(setup, bad), /Reserved pilot ID/);
  }
  for (const change of [
    plan => { plan.first = 'common'; },
    plan => { plan.extra = true; },
    plan => { plan.consumer.settings.modelRevision = null; },
    plan => { plan.consumer.answerPath = 'Advice.txt'; },
    plan => { plan.cases[0].producer.actor = 'selector'; },
    plan => { plan.cases[0].consumer.recipient = 'unregistered'; },
    plan => { plan.cases[0].inputs[0].ref.source = 'missing-source'; },
    plan => { plan.cases[0].inputs[0].sha256 = plan.cases[1].inputs[0].sha256; },
    plan => { plan.cases[0].inputs[0].ref.source = plan.advice.accept.ref.source; },
    plan => { plan.cases[0].circumstance = 'direct'; },
    plan => { plan.cases[0].attestation = '  '; },
    plan => { plan.cases[0].common.facts = []; },
    plan => { plan.cases[0].incumbent.assessment = 'wrong-kind'; },
    plan => { plan.cases[0].challenger.consumer.safeguards = ['extra']; },
    plan => { plan.advice.accept.sha256 = plan.advice.investigate.sha256; },
  ]) {
    const bad = structuredClone(request);
    change(bad.pilot);
    assert.throws(() => schedule(setup, bad), undefined, String(change));
  }
  assert.throws(() => schedule(setup, { ...request, at: at('10:00') }), /window/);
  assert.throws(() => schedule(setup, { ...request, actor: 'coordinator' }), /authorised/);
  const open = await sample(t, { role: 'judge', close: false });
  assert.throws(() => schedule(open, pilotRequest(open)), /window/);
  const limited = await sample(t, { changePolicy(policy) { policy.minimum.operationalFamilies = 3; policy.maximum.attempts = 30; } });
  assert.throws(() => schedule(limited, pilotRequest(limited)), /attempt-limit/);
});

test('work, cards and judges each bind exactly their own work and recommendations', async t => {
  for (const role of ['work', 'card', 'judge']) {
    const setup = await pilotSample(t, { role });
    const { pilot, policy, snapshot, round } = setup;
    const total = budget(snapshot, policy, [{ ...round, pilot }]);
    assert.equal(total.used, role === 'work' ? 31 : 15);
    assert.equal(new Set(pilot.commissions).size, 8);
    assert.equal(new Set(pilot.reservations).size, pilot.reservations.length);
    assert.deepEqual(JSON.parse(JSON.stringify(pilot)), pilot);
    for (const [i, item] of pilot.cases.entries()) {
      const { producers, decisions, consumers } = item;
      assert.equal(producers.length, role === 'work' ? 2 : 1);
      assert.equal(consumers.length, 2);
      assert.equal(decisions[0].side, item.first);
      assert.equal(consumers[0].side, item.first);
      assert.equal(producers[0].side, role === 'work' ? item.first : 'common');
      assert.equal(producers[0].terms.maxTrials, producers.length);
      assert.equal(consumers[0].terms.maxTrials, 2);
      assert.equal(consumers[0].terms.permitted.length, role === 'work' ? 2 : 3);
      for (const slot of [...producers, ...consumers]) {
        const recommendation = i < 2 && slot.side === 'challenger' ? 'investigate' : 'accept';
        const check = inspect(setup, { ...slot, recommendation });
        assert.deepEqual(check.reasons, [], slot.trial);
        assert.equal(check.outputs.length, 1);
        assert.equal(check.start.id, slot.trial);
        assert.equal(check.finish.id, slot.finish);
        assert.ok(check.dependencies.includes(slot.commission));
        if (slot.advice) {
          assert.ok(inspect(setup, slot).reasons.includes('missing-recommendation'));
          const opposite = recommendation === 'accept' ? 'investigate' : 'accept';
          assert.ok(inspect(setup, { ...slot, recommendation: opposite }).reasons.length);
        }
      }
    }
  }
});

test('the registered seed schedule rotates equally across the two sides', async t => {
  const setup = await sample(t, { changeBenchmark({ design }) { design.runtimeSeeds = [44, 58]; } });
  const request = pilotRequest(setup);
  request.pilot.first = 'challenger';
  const { cases } = schedule(setup, request);
  assert.deepEqual(cases.map(item => item.first), ['challenger', 'incumbent', 'challenger', 'incumbent']);
  assert.deepEqual(cases.map(item => item.producers.map(slot => slot.settings.seed)), [[44, 44], [58, 58], [44, 44], [58, 58]]);
});

test('declined work stays absent even when a separate attempt reports success', async t => {
  const setup = await pilotSample(t, {
    limit: 1, decline: slot => slot.kind === 'consumer' && slot.order === 2,
    more(pilot) {
      const { commission, actor, inputs } = pilot.cases[0].consumers[1];
      const retry = { actor, reason: 'Attempt an unreserved replacement.' };
      return [
        { ...retry, kind: 'start', id: 'retry', commission, inputs: inputs.map(item => item.ref) },
        { ...retry, kind: 'finish', id: 'finish-retry', trial: 'retry', outputs: ['plan'], result: 'success' },
      ];
    },
  });
  const [first, second] = setup.pilot.cases[0].consumers;
  const missing = inspect(setup, second);
  assert.equal(missing.run, null);
  assert.ok(missing.reasons.includes('unstarted'));
  assert.ok(missing.reasons.includes('extra-start'));
  assert.ok(inspect(setup, first).reasons.includes('extra-start'));
});

test('late returns, wrong output paths, bad preparation and missing dependencies remain gaps', async t => {
  const setup = await pilotSample(t, {
    limit: 1,
    prepare(slot, request) {
      if (slot.kind === 'producer' && slot.order === 1) request.instructions = ['Use a substitute task.'];
    },
    result(slot, result) {
      if (slot.kind === 'producer' && slot.order === 2) result.outputs[0].path = 'alternate.json';
      if (slot.kind === 'consumer' && slot.order === 2) result.finishedAt = at('10:00');
    },
  });
  const { producers, consumers } = setup.pilot.cases[0];
  assert.ok(inspect(setup, producers[0]).reasons.includes('preparation-differs-from-plan'));
  assert.ok(inspect(setup, producers[1]).reasons.includes('wrong-output'));
  assert.ok(inspect(setup, consumers[1]).reasons.includes('finish-outside-window'));
  const early = executionFor(setup.view, producers[0], {
    afterPos: inspect(setup, producers[0]).start.pos, closesAt: setup.pilot.closesAt,
  }, []);
  assert.ok(early.reasons.includes('preparation-outside-window'));
  setup.view.batch.runs.delete(producers[1].trial);
  assert.ok(inspect(setup, producers[1]).reasons.includes('missing-run'));
  assert.ok(inspect(setup, consumers[0]).reasons.includes('missing-producer-output'));
});

test('altered order, commission and actual conditions are checked against the plan', async t => {
  const setup = await pilotSample(t, {
    limit: 1, order: slots => slots.reverse(),
    commission(slot, terms) {
      if (slot.kind === 'consumer') terms.permitted.push({ source: 'common-context' });
    },
    result(slot, result) {
      if (slot.kind === 'consumer') result.settings.modelRevision = 'different-model';
      if (slot.kind === 'producer' && slot.order === 1) result.inputs.reverse();
    },
  });
  const { producers, consumers } = setup.pilot.cases[0];
  for (const slot of producers) assert.ok(inspect(setup, slot).reasons.includes('wrong-start-order'));
  assert.ok(inspect(setup, producers[1]).reasons.includes('preparation-before-required-finish'));
  assert.ok(inspect(setup, producers[0]).reasons.includes('reported-use-differs-from-plan'));
  for (const slot of consumers) {
    const { reasons } = inspect(setup, slot);
    assert.ok(reasons.includes('wrong-commission'));
    assert.ok(reasons.includes('reported-use-differs-from-plan'));
  }
});

test('a failed attempt, no reported use, and an extra start cannot be dropped', async t => {
  const setup = await pilotSample(t, {
    limit: 1,
    result(slot, result) {
      if (slot.kind !== 'consumer') return;
      if (slot.order === 1) result.inputs = null;
      else Object.assign(result, { result: 'failure', outputs: [] });
    },
    more(pilot) {
      const { commission, actor } = pilot.cases[0].consumers[1];
      return [{ kind: 'start', id: 'third', actor, commission, inputs: [], reason: 'Try again.' }];
    },
  });
  const [first, second] = setup.pilot.cases[0].consumers;
  assert.ok(inspect(setup, first).reasons.includes('reported-use-differs-from-plan'));
  assert.ok(inspect(setup, second).reasons.includes('failed'));
  assert.ok(inspect(setup, second).reasons.includes('extra-start'));
  assert.equal(setup.snapshot.trials.get('third').status, 'outside');
  assert.equal(budget(setup.snapshot, setup.policy, [{ ...setup.round, pilot: setup.pilot }]).used, 20);
});

test('each ceiling needs one exact reading including unit and source, even at the limit', async t => {
  const sample = { measure: 'cost', unit: 'AUD', source: 'meter', value: 2 };
  const ceiling = { measure: 'cost', unit: 'AUD', source: 'meter', maximum: 2 };
  const setup = await pilotSample(t, {
    limit: 1,
    result(slot, result) {
      if (slot.order === 1) result.measurements = slot.kind === 'producer' ? [sample] : [sample, sample];
      else if (slot.kind === 'consumer') result.measurements = [{ ...sample, value: 3 }];
    },
  });
  const { producers, consumers } = setup.pilot.cases[0];
  const reasons = (slot, changes = {}) => inspect(setup, slot, [{ ...ceiling, ...changes }]).reasons;
  assert.deepEqual(reasons(producers[0]), []);
  assert.deepEqual(reasons(producers[0], { unit: 'USD' }), ['unverified-ceiling']);
  assert.deepEqual(reasons(producers[0], { source: 'estimate' }), ['unverified-ceiling']);
  assert.deepEqual(reasons(producers[1]), ['unverified-ceiling']);
  assert.deepEqual(reasons(consumers[0]), ['unverified-ceiling']);
  assert.deepEqual(reasons(consumers[1]), ['ceiling-exceeded']);
});
