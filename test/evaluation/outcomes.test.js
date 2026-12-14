import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { evidence } from '../../src/benchmark/evidence.js';
import { disputes } from '../../src/evaluation/disputes.js';
import { freshness } from '../../src/evaluation/freshness.js';
import { outcomes } from '../../src/evaluation/outcomes.js';
import { measureOf } from '../../src/scorecard/protocol.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes, readJson } from '../../src/trial/storage.js';
import { inProcess } from '../benchmark/example.js';
import { answer, commission, consume, downstream, registered } from './consumers.js';
import { extend } from './returns.js';

function check({ audit, replay, batch }, latest, supplied = batch) {
  return outcomes(latest, audit, replay(latest, supplied), supplied, disputes(latest));
}

function challenge(target) {
  return {
    kind: 'challenge', id: 'challenge-' + target, actor: 'judge-B', target,
    grounds: 'Check the migration evidence.', reason: 'Verify who used the answer.',
    requested: 'Repeat the check.', example: 'A reader could have been missed.',
  };
}

const uses = result => result.predictions.flatMap(row => row.uses);
const resolved = result => uses(result).filter(use => ['supports', 'contradicts'].includes(use.verdict));

test('the original contradiction survives the independence check as historical evidence', async t => {
  const fixture = await registered(t);
  const { benchmark, snapshot, audit, batch } = fixture;
  const originalFollowUps = structuredClone(benchmark.slots.map(slot => slot.followUp));
  const before = outcomes(snapshot, audit, benchmark, batch, disputes(snapshot));
  assert.deepEqual(benchmark.slots.map(slot => slot.followUp), originalFollowUps);
  assert.equal(before.predictions.length, 7);
  assert.equal(before.predictions.filter(p => p.noObservedUse).length, 6);
  assert.equal(resolved(before).length, 0);
  const [use] = uses(before);
  assert.equal(use.originalVerdict, 'contradicts');
  assert.equal(use.verdict, 'unresolved');
  assert.equal(use.outcome.rows[0].decision, 'excluded');
  assert.equal(use.overlaps[0].actor, 'checker');
  assert.equal(use.beforeRegistration, true);
  assert.equal(before.groups.reduce((n, group) => n + group.predictions.noQualifyingResult, 0), 7);
  const later = await extend(snapshot, [downstream('change-plan', 1)]);
  const after = check(fixture, later);
  assert.equal(resolved(after).length, 1);
  const [observed] = resolved(after);
  assert.equal(observed.verdict, 'contradicts');
  assert.equal(observed.beforeRegistration, true);
  assert.equal(observed.evidenceBeforeRegistration, false);
  assert.equal(observed.timing, 'subsequent');
  assert.equal(observed.start.at, '2026-12-15T02:00:00Z');
  assert.ok(observed.exclusions.includes('checker'));
  assert.equal(after.groups.reduce((n, group) => n + group.predictions.contradictionOnly, 0), 1);
  assert.deepEqual(JSON.parse(JSON.stringify(after)), after);
});

test('shared, transitive, ambiguous and controlled uses cannot distinguish answers', async t => {
  const fixture = await registered(t);
  const { benchmark, snapshot, study, paths, file } = fixture;
  const [first, second] = benchmark.slots.filter(slot => slot.primary?.prediction?.status === 'issued');
  const original = answer(first.trial), other = answer(second.trial);
  const extended = await extend(snapshot, [
    ...consume('intermediate', [other]), ...consume('shared', [original, answer('intermediate')]),
    ...consume('unknown', null), ...consume('uncertain-use', [original, answer('unknown')]),
    ...consume('reserved', [original, answer('control-1')]),
    ...consume('reserved-input', [original, { source: 'renewals-graph' }]),
    ...consume('sole', [original]), ...consume('indirect-use', [answer('sole')]),
    ...consume('outside', [original], { actor: 'analyst' }), ...consume('unfinished', [original], { completed: false }),
  ]);
  const index = readJson(paths.evidence);
  index.assessments = index.assessments.filter(id => id !== second.primary.id);
  fs.writeFileSync(file('partial.json'), jsonBytes(index));
  const partial = await evidence(extended, study, file('partial.json'));
  const result = check(fixture, extended, partial);
  const sharedConsumers = result.consumers.filter(row => row.shared);
  assert.equal(sharedConsumers.length, 1);
  assert.equal(sharedConsumers[0].trial, 'shared');
  assert.equal(sharedConsumers[0].attributed, false);
  assert.deepEqual(sharedConsumers[0].links.map(link => link.slot), [first.number, second.number]);
  assert.equal(sharedConsumers[0].links[1].verified, false);
  assert.equal(sharedConsumers[0].links[1].direct, false);
  assert.equal(sharedConsumers[0].links[1].timing, 'subsequent');
  assert.equal(sharedConsumers[0].links[0].eligible, false);
  const prediction = result.predictions.find(row => row.slot === first.number);
  assert.ok(prediction.unknownInputs.some(row => row.trial === 'unknown'));
  const use = trial => prediction.uses.find(row => row.trial === trial);
  for (const trial of ['shared', 'uncertain-use', 'reserved', 'reserved-input', 'outside', 'unfinished']) {
    assert.equal(use(trial).verdict, 'unresolved', trial);
    assert.ok(use(trial).reasons.length, trial);
  }
  assert.equal(use('reserved').controlled, true);
  assert.equal(use('uncertain-use').attributed, false);
  assert.equal(use('uncertain-use').unknown[0], 'unknown');
  assert.equal(use('outside').authority.status, 'outside');
  assert.equal(use('indirect-use').verdict, 'supports');
  assert.equal(use('indirect-use').direct, false);
  assert.equal(result.groups.reduce((n, group) => n + group.uses.supports, 0), 2);
});

test('a useful miss is retrospective and mixed outcomes count as one prediction', async t => {
  const fixture = await registered(t);
  const { benchmark, snapshot } = fixture;
  const miss = benchmark.slots.find(slot => slot.primary?.summary === 'missed');
  const hit = benchmark.slots.find(slot => slot.primary?.summary === 'met');
  const latest = await extend(snapshot, [
    ...consume('useful-miss', [answer(miss.trial)]), ...consume('migration', [answer(hit.trial)]),
    ...consume('another-migration', [answer(hit.trial)], { missed: 1 }),
  ]);
  const result = check(fixture, latest);
  const missedUseful = result.retrospective.find(row => row.slot === miss.number);
  assert.equal(missedUseful.retrospective, true);
  assert.equal(missedUseful.status, 'requirements-unmet');
  assert.equal(missedUseful.uses[0].verdict, 'supports');
  assert.equal(result.predictions.length, 7);
  assert.equal(result.groups.reduce((n, group) => n + group.predictions.mixed, 0), 1);
  assert.equal(result.groups.reduce((n, group) => n + group.uses.supports, 0), 1);
});

test('registration, primary, required local evidence, trial and completion disputes suspend independent results', async t => {
  const fixture = await registered(t);
  const { benchmark, snapshot } = fixture;
  const slot = benchmark.slots.find(slot => slot.followUp?.uses.length);
  const later = await extend(snapshot, [downstream('change-plan', 1)]);
  for (const target of ['B24', 'E25', slot.trial, slot.finish.id, slot.primary.id, slot.primary.supports[0],
    'change-plan', 'finish-change-plan']) {
    const latest = await extend(later, [challenge(target)]);
    const [use] = uses(check(fixture, latest));
    assert.equal(use.verdict, 'unresolved', target);
    assert.ok(use.disputes.includes('challenge-' + target), target);
  }
  const restored = await extend(later, [challenge(slot.primary.id), {
    kind: 'resolution', id: 'dismissed', actor: 'reviewer', challenge: 'challenge-' + slot.primary.id,
    verdict: 'dismiss', reason: 'The submitted answer names both known consumers.',
  }]);
  assert.equal(resolved(check(fixture, restored))[0].verdict, 'contradicts');
});

async function varying(t, before) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'conditional-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = inProcess(root);
  const file = name => path.join(root, name);
  return registered(t, { root, async invoke(args) {
    await before(args, file);
    return run(args);
  } });
}

test('a local judge and the author of a cited fact cannot independently verify the outcome', async t => {
  const judgement = { kind: 'judgement', rubric: 'Did the answer name every reader?', target: true, unit: 'decision' };
  const fixture = await varying(t, async (args, file) => {
    if (args[3] === 'definition.json') {
      const definition = readJson(file(args[3]));
      definition.criteria.push({
        ...definition.criteria[0], key: 'complete', question: judgement.rubric, required: false, test: judgement,
      });
      fs.writeFileSync(file(args[3]), jsonBytes(definition));
    }
    if (args[4] !== 'request-5.json') return;
    const request = readJson(file(args[4]));
    const before = await historyOf(fs.readFileSync(file(args[2])));
    const after = await extend(before, [
      downstream(request.trial, 'Ledger', { id: 'cited', actor: 'evidence-agent', measure: 'indirect-reader', unit: 'name' }),
      downstream(request.trial, true, { id: 'vote', actor: 'judge-A', measure: measureOf(judgement),
        unit: judgement.unit, supports: ['cited'] }),
    ]);
    fs.writeFileSync(file(args[2]), after.bytes);
    fs.writeFileSync(file(args[4]), jsonBytes({ ...request, through: after.prefix.pos }));
  });
  const later = await extend(fixture.snapshot, [
    downstream('change-plan', 1, { id: 'recheck-judge', actor: 'judge-A' }),
    downstream('change-plan', 1, { id: 'recheck-fact', actor: 'evidence-agent' }),
  ]);
  const [use] = uses(check(fixture, later));
  assert.equal(use.originalVerdict, 'contradicts');
  assert.equal(use.verdict, 'unresolved');
  assert.deepEqual(use.overlaps.slice(1), [
    { observation: 'recheck-judge', actor: 'judge-A', reasons: ['Local judgement'] },
    { observation: 'recheck-fact', actor: 'evidence-agent', reasons: ['Local measurement'] },
  ]);
});

test('a later control cannot disqualify earlier uses or their descendants by matching the same bytes', async t => {
  const graph = { source: 'renewals-graph' };
  const fixture = await varying(t, async (args, file) => {
    if (args[3] !== 'control-1.json' && args[4] !== 'result-control-1.json') return;
    const original = readJson(file('architect.json')).inputs[0].ref;
    const name = file(args[2]);
    const before = await historyOf(fs.readFileSync(name));
    if (args[1] === 'prepare') {
      fs.writeFileSync(name, (await extend(before, consume('early-input', [original, graph]))).bytes);
      return;
    }
    // All three consumers have the construction timestamp. Only the input is
    // already in use when the second and third consumers start.
    const result = readJson(file(args[4]));
    const during = await extend(before, [
      { kind: 'start', id: result.trial, commission: 'commission-renewals', actor: result.actor,
        reason: result.startReason, inputs: result.inputs.map(item => item.ref) },
      ...consume('early-answer', [original]), ...consume('reserved-input', [original, graph]),
    ]);
    fs.writeFileSync(name, during.bytes);
    fs.writeFileSync(file('returned-control-1/answer.json'), jsonBytes({ readers: ['Distributor', 'Ledger'] }));
  });
  const { snapshot, audit, batch } = fixture;
  const [original] = snapshot.trials.get('change-plan').inputs;
  const later = await extend(snapshot, [
    downstream('change-plan', 1), ...consume('earlier-origin', [answer('early-answer')]),
    ...consume('later-match', [original]), ...consume('later-origin', [answer('reserved-input')]),
  ]);
  const [set] = freshness(later, audit, batch).values();
  assert.equal(set.status, 'reused');
  assert.ok(set.related.some(row => row.trial === 'change-plan' && row.reason === 'Recorded input digest'));
  const result = check(fixture, later);
  const use = trial => uses(result).find(row => row.trial === trial);
  const prior = result.consumers.find(row => row.trial === 'earlier-origin').exposure;
  assert.ok(prior.some(row => row.origin === 'early-answer' && row.controlled === false));
  assert.equal(use('change-plan').verdict, 'contradicts');
  for (const trial of ['early-input', 'early-answer', 'earlier-origin']) {
    assert.equal(use(trial).verdict, 'supports', trial);
    assert.equal(use(trial).controlled, false, trial);
  }
  for (const trial of ['reserved-input', 'later-match', 'later-origin']) {
    assert.equal(use(trial).controlled, true, trial);
    assert.ok(use(trial).reasons.includes('controlled-material'), trial);
  }
});

test('a failed slot with a recorded answer makes a use shared even without a finding', async t => {
  const fixture = await varying(t, (args, file) => {
    if (args[4] !== 'result-9.json') return;
    const result = readJson(file(args[4]));
    fs.writeFileSync(file('returned-9/answer.json'), jsonBytes({ readers: ['Incomplete'] }));
    result.outputs.push({ name: 'answer', path: 'answer.json' });
    fs.writeFileSync(file(args[4]), jsonBytes(result));
  });
  const { benchmark, snapshot } = fixture;
  const inputs = [answer(benchmark.slots[4].trial), answer(benchmark.slots[8].trial)];
  const latest = await extend(snapshot, consume('partial', inputs));
  const result = check(fixture, latest);
  const consumer = result.consumers.find(row => row.trial === 'partial');
  assert.equal(consumer.shared, true);
  assert.equal(consumer.links[1].finding, null);
  assert.ok(consumer.links[1].reasons.includes('failed'));
  assert.equal(resolved(result).length, 0);
});

test('a consumer under another goal keeps the link without testing the forecast', async t => {
  const fixture = await registered(t);
  const { benchmark, snapshot } = fixture;
  const slot = benchmark.slots.find(row => row.followUp?.status === 'issued' && !row.followUp.uses.length);
  const inputs = [answer(slot.trial)];
  const under = 'commission-other-goal';
  const latest = await extend(snapshot, [
    commission(under, inputs, { goal: 'D1' }),
    ...consume('other-goal', inputs, { under, missed: null }), downstream('other-goal', 0, { goal: 'D1' }),
  ]);
  const result = check(fixture, latest);
  const consumer = result.consumers.find(row => row.trial === 'other-goal');
  assert.equal(consumer.authority.status, 'within');
  assert.equal(consumer.links[0].slot, slot.number);
  assert.equal(consumer.links[0].eligible, false);
  assert.deepEqual(consumer.links[0].reasons, ['goal-mismatch']);
  const prediction = result.predictions.find(row => row.slot === slot.number);
  assert.deepEqual(prediction.uses, []);
  assert.equal(prediction.result, 'noQualifyingResult');
});

test('missing outputs and absent expectations do not become forecasts', async t => {
  for (const status of ['none', 'output-missing']) {
    const fixture = await varying(t, (args, file) => {
      if (args[3] !== 'definition.json') return;
      const definition = readJson(file(args[3]));
      if (status === 'none') delete definition.expectation;
      else definition.expectation.output = 'missing';
      fs.writeFileSync(file(args[3]), jsonBytes(definition));
    });
    const result = check(fixture, fixture.snapshot);
    assert.deepEqual(result.predictions, []);
    assert.deepEqual(result.retrospective, []);
    assert.equal(result.groups.flatMap(group => group.slots).find(slot => slot.slot === 5).status, status);
    const [link] = result.consumers.find(row => row.trial === 'change-plan').links;
    assert.equal(link.eligible, false);
    assert.ok(link.reasons.includes(status === 'none' ? 'no-expectation' : 'output-mismatch'));
  }
});

test('rechecks disputed applicability and outcomes separately without manufacturing a decisive result', async t => {
  const fixture = await varying(t, async (args, file) => {
    if (args[0] === 'scorecard' && args[3] === 'definition.json') {
      const definition = readJson(file(args[3]));
      definition.expectation.when = { measure: 'migration', unit: 'boolean' };
      fs.writeFileSync(file(args[3]), jsonBytes(definition));
    }
    // Insert a real consumer before issue, retaining the exact assessment prefix.
    if (args[0] === 'scorecard' && args[4] === 'request-5.json') {
      const request = readJson(file(args[4]));
      const before = await historyOf(fs.readFileSync(file(args[2])));
      const early = await extend(before, consume('prior', [answer(request.trial)], { missed: null }));
      fs.writeFileSync(file(args[2]), early.bytes);
      fs.writeFileSync(file(args[4]), jsonBytes({ ...request, through: early.prefix.pos }));
    }
  });
  const { benchmark, snapshot } = fixture;
  const original = answer(benchmark.slots[4].trial);
  const condition = (trial, value = true) => downstream(trial, value, {
    id: 'condition-' + trial, measure: 'migration', unit: 'boolean',
  });
  const later = await extend(snapshot, [
    condition('prior'), downstream('prior', 1),
    ...consume('corroborated', [original], { missed: 1 }), condition('corroborated'),
    downstream('corroborated', 1, { actor: 'curator', id: 'corroboration' }), challenge('corroboration'),
    ...consume('conflict', [original]), condition('conflict'),
    downstream('conflict', 1, { actor: 'curator', id: 'opposite' }), challenge('opposite'),
    ...consume('scope', [original]), condition('scope'),
    { ...condition('scope', false), actor: 'curator', id: 'opposite-condition' }, challenge('opposite-condition'),
    ...consume('lost', [original]), condition('lost'), challenge('downstream-lost'),
    ...consume('lost-condition', [original]), condition('lost-condition'), challenge('condition-lost-condition'),
    ...consume('inapplicable', [original]), condition('inapplicable', false),
  ]);
  const rows = uses(check(fixture, later));
  const use = trial => rows.find(row => row.trial === trial);
  assert.equal(use('corroborated').verdict, 'contradicts');
  assert.deepEqual(use('corroborated').disputes, ['challenge-corroboration']);
  assert.equal(use('prior').timing, 'prior');
  assert.equal(use('conflict').outcome.status, 'contested');
  assert.equal(use('conflict').undisputed.outcome.status, 'met');
  assert.equal(use('scope').condition.status, 'contested');
  assert.equal(use('scope').undisputed.condition.status, 'met');
  assert.equal(use('inapplicable').verdict, 'outside');
  assert.ok(use('inapplicable').reasons.includes('outside-condition'));
  for (const trial of ['prior', 'conflict', 'scope', 'lost', 'lost-condition']) {
    assert.equal(use(trial).verdict, 'unresolved', trial);
  }
});
