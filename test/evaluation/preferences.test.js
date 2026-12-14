import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { disputes } from '../../src/evaluation/disputes.js';
import { outcomes } from '../../src/evaluation/outcomes.js';
import { preferences, useType } from '../../src/evaluation/preferences.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes, readJson } from '../../src/trial/storage.js';
import { inProcess } from '../benchmark/example.js';
import { answer, commission, consume, downstream, registered } from './consumers.js';
import { extend } from './returns.js';

const context = { source: 'common-context' };

function provenance(trial, value = 'operational', changes) {
  return downstream(trial, value, {
    actor: 'incident-observer', id: 'type-' + trial, measure: 'evaluation/1/provenance', unit: 'use',
    reason: 'The migration log identifies where this plan was used.', ...changes,
  });
}

function challenge(target) {
  return {
    kind: 'challenge', id: 'challenge-' + target, actor: 'judge-A', target,
    grounds: 'Verify the migration log.', requested: 'Check use.', reason: 'Check the source.', example: 'It may record a rehearsal.',
  };
}

function compare({ audit, batch, replay }, latest) {
  const benchmark = replay(latest);
  const result = outcomes(latest, audit, benchmark, batch, disputes(latest));
  return { ...result, pairs: preferences(latest, benchmark, result) };
}

function answers({ benchmark }, index = 0) {
  const { baselineSlot, candidateSlot } = benchmark.pairs[index];
  return [baselineSlot, candidateSlot].map(slot => answer(benchmark.slots[slot - 1].trial));
}

function matched([left, right], {
  baseline = [context, left], candidate = [context, right], misses = [0, 1],
  types = ['operational', 'operational'], separate = false,
} = {}) {
  return [
    commission('planning', [...baseline, ...candidate]),
    ...consume('left', baseline, { under: 'planning', missed: misses[0] }),
    ...consume('right', candidate, { under: separate ? undefined : 'planning', missed: misses[1] }),
    ...types.flatMap((type, i) => type ? [provenance(i ? 'right' : 'left', type)] : []),
  ];
}

test('matched outcomes can contradict a local preference in either direction while every pair stays visible', async t => {
  const fixture = await registered(t);
  const { snapshot } = fixture;
  const check = async (options, index = 0) =>
    compare(fixture, await extend(snapshot, matched(answers(fixture, index), options)));
  const result = await check();
  const [reversed, absent, , , failed, bothMet] = result.pairs;
  assert.deepEqual(result.pairs.map(p => [p.baselineSlot, p.candidateSlot]),
    [[1, 2], [4, 3], [6, 5], [7, 8], [10, 9], [11, 12]]);
  assert.equal(reversed.localResult, 'candidateOnly');
  assert.equal(reversed.favouredSlot, 2);
  assert.equal(reversed.result, 'less-useful');
  assert.equal(reversed.descriptive, true);
  assert.equal(reversed.type, 'operational');
  assert.deepEqual(reversed.reasons, []);
  assert.equal(reversed.baselineUses[0].trial, 'left');
  assert.equal(reversed.baselineUses[0].retrospective, true);
  assert.equal(reversed.candidateUses[0].finding, 'assessment-2');
  assert.equal(absent.result, 'unresolved');
  assert.equal(failed.result, 'unresolved');
  assert.equal(bothMet.result, 'no-preference');
  assert.equal(bothMet.favouredSlot, null);
  assert.deepEqual(JSON.parse(JSON.stringify(result.pairs)), result.pairs);
  const aligned = (await check({ misses: [1, 0] })).pairs[0];
  assert.equal(aligned.result, 'more-useful');
  const favouredBaseline = (await check({}, 3)).pairs[3];
  assert.equal(favouredBaseline.favouredSlot, 7);
  assert.equal(favouredBaseline.result, 'more-useful');
  assert.equal((await check({ misses: [0, 0] })).pairs[0].result, 'tie');
  assert.equal((await check({ misses: [1, 1] })).pairs[0].result, 'tie');
});

test('use types stay separate and missing provenance never erases independent forecasts', async t => {
  const fixture = await registered(t);
  const { snapshot } = fixture;
  const refs = answers(fixture);
  const simulated = compare(fixture, await extend(snapshot, matched(refs, { types: ['simulated', 'simulated'] })));
  assert.equal(simulated.pairs[0].type, 'simulated');
  assert.equal(simulated.pairs[0].result, 'less-useful');
  const group = simulated.groups.find(row => row.configuration === 'new' && row.family === 'billing');
  assert.equal(group.uses.byType.simulated.contradicts, 1);
  assert.equal(group.uses.byType.operational.contradicts, 0);
  const later = await extend(snapshot, [
    ...matched(refs, { types: ['operational', null] }), downstream('change-plan', 1),
  ]);
  const result = compare(fixture, later);
  const use = result.predictions.find(row => row.slot === 2).uses[0];
  assert.equal(use.type, 'unknown');
  assert.ok(use.typeReasons.length);
  assert.equal(use.verdict, 'contradicts');
  assert.equal(result.pairs[0].result, 'unresolved');
  assert.equal(result.groups.reduce((n, row) => n + row.uses.byType.unknown.contradicts, 0), 2);
  assert.equal(result.groups.reduce((n, row) => n + row.retrospective.byType.operational.supports, 0), 1);
  const [rejected] = result.retrospective[0].uses;
  assert.equal(rejected.typeEvidence[0].record.id, 'type-left');
  assert.equal(rejected.typeBeforeRegistration, false);
});

test('only a separate direct independent provenance observation can establish a use type', async t => {
  const fixture = await registered(t);
  const { snapshot } = fixture;
  const refs = answers(fixture);
  const base = await extend(snapshot, matched(refs, { types: [null, 'operational'] }));
  for (const actor of ['architect', 'analyst', 'assessor', 'checker', 'board', 'reviewer']) {
    const latest = await extend(base, [provenance('left', 'operational', { actor })]);
    const result = compare(fixture, latest);
    const [use] = result.retrospective[0].uses;
    assert.equal(use.type, 'unknown', actor);
    assert.ok(use.typeEvidence[0].reasons.length, actor);
    assert.equal(result.pairs[0].result, 'unresolved', actor);
  }
  const finish = provenance('left', 'operational', { subject: 'finish-left' });
  delete finish.trial;
  const valid = await extend(base, [finish]);
  const classify = latest => useType(latest, 'left', new Set(), disputes(latest));
  assert.equal(classify(valid).type, 'operational');
  const disputed = await extend(valid, [challenge('type-left')]);
  assert.equal(classify(disputed).type, 'unknown');
  assert.deepEqual(classify(disputed).evidence[0].disputes, ['challenge-type-left']);
  assert.equal(compare(fixture, disputed).pairs[0].result, 'unresolved');
  const corroboration = provenance('left', 'operational', { id: 'second', actor: 'downstream-observer' });
  assert.equal(classify(await extend(disputed, [corroboration])).type, 'operational');
  const conflict = await extend(disputed, [{ ...corroboration, value: 'simulated' }]);
  assert.equal(classify(conflict).type, 'unknown');
  assert.equal(classify(conflict).evidence.length, 2);
  assert.equal(classify(await extend(base, [{ ...finish, subject: 'I1' }])).type, 'unknown');
  for (const changes of [{ unit: 'trial' }, { value: 'unspecified' }, { measure: 'provenance' }]) {
    assert.equal(classify(await extend(base, [provenance('left', 'operational', changes)])).type, 'unknown');
  }
});

test('incomplete attribution, different circumstances and additional applicable uses prevent a comparison', async t => {
  const fixture = await registered(t);
  const { snapshot } = fixture;
  const refs = answers(fixture);
  const [left, right] = refs;
  const complete = matched(refs);
  const cases = {
    mixedTypes: matched(refs, { types: ['simulated', 'operational'] }),
    conflictingTypes: [...complete, provenance('left', 'simulated', { id: 'other' })],
    extraApplicable: [...complete, ...consume('extra', [left])],
    extraUnobserved: [...complete, ...consume('extra', [right], { missed: null })],
    differentCommission: matched(refs, { separate: true }),
    reordered: matched(refs, { candidate: [right, context] }),
    changed: matched(refs, { candidate: [{ source: 'split-1-report' }, right] }),
    missing: matched(refs, { candidate: [right] }),
    repeated: matched(refs, { baseline: [left, left], candidate: [right, right] }),
    shared: [...consume('both', [left, right]), provenance('both')],
    incomplete: [...consume('unknown', null), ...matched(refs, {
      baseline: [answer('unknown'), left], candidate: [answer('unknown'), right],
    })],
    possibleUse: [...complete, ...consume('unknown', null)],
    mixedResults: [...complete, ...consume('opposite', [left], { missed: 1 })],
    contested: [...complete, downstream('left', 1, { actor: 'curator', id: 'opposite' })],
    indirect: [
      commission('relay', [left], { goal: 'D1' }), ...consume('bridge', [left], { under: 'relay', missed: null }),
      ...matched(refs, { baseline: [context, answer('bridge')] }),
    ],
  };
  for (const [name, entries] of Object.entries(cases)) {
    const result = compare(fixture, await extend(snapshot, entries));
    const [pair] = result.pairs;
    assert.equal(pair.result, 'unresolved', name);
    assert.ok(pair.reasons.length, name);
    if (name === 'indirect') {
      const [use] = result.retrospective[0].uses;
      assert.equal(use.direct, false);
      assert.equal(use.verdict, 'supports');
    }
    if (name === 'shared') assert.equal(pair.baselineUses[0].trial, pair.candidateUses[0].trial);
  }
});

async function varying(t, before) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'early-use-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = inProcess(root);
  const file = name => path.join(root, name);
  return registered(t, { root, async invoke(args) {
    await before(args, file);
    return run(args);
  } });
}

test('a provenance measurement cannot double as the outcome establishing usefulness', async t => {
  const fixture = await varying(t, (args, file) => {
    if (args[3] !== 'definition.json') return;
    const definition = readJson(file(args[3]));
    definition.expectation.test = {
      kind: 'value', measure: 'evaluation/1/provenance', unit: 'use', op: 'eq', target: 'operational',
    };
    fs.writeFileSync(file(args[3]), jsonBytes(definition));
  });
  const result = compare(fixture, await extend(fixture.snapshot, matched(answers(fixture))));
  const [use] = result.retrospective[0].uses;
  assert.equal(use.verdict, 'supports');
  assert.equal(use.type, 'unknown');
  assert.ok(use.typeReasons.includes('overlapping-provenance'));
  assert.equal(result.pairs[0].result, 'unresolved');
});

test('an extra use outside the applicability condition leaves the matched pair intact', async t => {
  const fixture = await varying(t, (args, file) => {
    if (args[3] !== 'definition.json') return;
    const definition = readJson(file(args[3]));
    definition.expectation.when = { measure: 'migration', unit: 'boolean' };
    fs.writeFileSync(file(args[3]), jsonBytes(definition));
  });
  const refs = answers(fixture);
  const migration = (trial, value, changes) => downstream(trial, value, {
    id: 'condition-' + trial, measure: 'migration', unit: 'boolean', ...changes,
  });
  const pending = await extend(fixture.snapshot, [
    ...matched(refs), ...consume('unrelated', [refs[0]]), ...consume('shared', refs),
    migration('left', true), migration('right', true), migration('unrelated', false),
  ]);
  const outside = await extend(pending, [migration('shared', false)]);
  const result = compare(fixture, outside);
  const [pair] = result.pairs;
  assert.equal(pair.result, 'less-useful');
  assert.equal(pair.baselineUses[1].verdict, 'outside');
  assert.equal(pair.baselineUses[2].trial, 'shared');
  assert.equal(pair.candidateUses[1].trial, 'shared');
  const shared = result.consumers.find(consumer => consumer.trial === 'shared');
  assert.equal(shared.shared, true);
  assert.ok(shared.links.every(link => link.verdict === 'unresolved' && link.reasons.includes('shared-use')));

  const disputed = await extend(outside, [challenge('condition-shared')]);
  const conflict = await extend(outside, [
    migration('shared', true, { id: 'opposite', actor: 'curator' }), challenge('opposite'),
  ]);
  for (const latest of [pending, disputed, conflict]) {
    const [uncertain] = compare(fixture, latest).pairs;
    assert.equal(uncertain.result, 'unresolved');
    assert.ok(uncertain.reasons.includes('extra-applicable-use'));
  }
});

test('the first use must follow both findings even if it qualifies on its own', async t => {
  const fixture = await varying(t, async (args, file) => {
    if (args[4] === 'request-2.json') {
      const request = readJson(file(args[4]));
      const before = await historyOf(fs.readFileSync(file(args[2])));
      const left = answer(readJson(file('request-1.json')).trial);
      const early = await extend(before, [
        commission('planning', [left, answer(request.trial)]),
        ...consume('left', [left], { under: 'planning' }), provenance('left'),
      ]);
      fs.writeFileSync(file(args[2]), early.bytes);
      fs.writeFileSync(file(args[4]), jsonBytes({ ...request, through: early.prefix.pos }));
    }
  });
  const latest = await extend(fixture.snapshot, [
    ...consume('right', [answers(fixture)[1]], { under: 'planning' }), provenance('right'),
  ]);
  const result = compare(fixture, latest);
  const [early] = result.retrospective[0].uses;
  assert.equal(early.eligible, true);
  assert.equal(early.typeBeforeRegistration, true);
  assert.equal(result.pairs[0].result, 'unresolved');
  assert.ok(result.pairs[0].reasons.includes('before-both-findings'));
});
