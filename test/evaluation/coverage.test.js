import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { evidence } from '../../src/benchmark/evidence.js';
import { report } from '../../src/benchmark/report.js';
import { inventory } from '../../src/benchmark/slots.js';
import { define, openAudit } from '../../src/evaluation/audit.js';
import { classify, coverage } from '../../src/evaluation/coverage.js';
import { disputes } from '../../src/evaluation/disputes.js';
import { checkPartitions, freshness } from '../../src/evaluation/freshness.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes, readJson } from '../../src/trial/storage.js';
import { inProcess } from '../benchmark/example.js';
import { scenario } from './fixtures.js';
import { extend } from './returns.js';

async function register({ paths, file, study }) {
  await define(paths);
  const snapshot = await historyOf(fs.readFileSync(paths.out + '/review.jsonl'));
  const audit = await openAudit(snapshot, paths.out);
  const batch = await evidence(snapshot, study, paths.evidence);
  const benchmark = report(snapshot, study, batch, inventory(snapshot, study, batch));
  const counts = (accepted = snapshot, results = benchmark) => coverage(accepted, audit, results, disputes(accepted));
  const check = (accepted = snapshot, records = batch) => freshness(accepted, audit, records).get('renewal-readers');
  const index = readJson(paths.evidence);
  fs.writeFileSync(file('partial.json'), jsonBytes({
    ...index, runs: index.runs.slice(1), assessments: index.assessments.slice(1),
  }));
  const partial = await evidence(snapshot, study, file('partial.json'));
  return { audit, snapshot, benchmark, batch, partial, counts, check };
}

test('repetition cannot create independent coverage', async t => {
  const fixture = await scenario(t);
  const { benchmark, snapshot, counts, audit } = await register(fixture);
  const classified = classify(fixture.snapshot, audit.materials);
  assert.deepEqual(classified.cases.map(row => row.caseId), fixture.design.cases.map(row => row.caseId));
  assert.equal(classified.encounters.length, 2);
  const { scenarios, encounters } = counts();
  const [direct, indirect, , split] = scenarios;
  assert.deepEqual(split.operational, { incidents: 2, families: 1 });
  assert.equal(split.absent, true);
  assert.equal(direct.developmentOnly, true);
  assert.equal(indirect.developmentOnly, false);
  assert.equal(indirect.untested, false);
  const held = indirect.partitions.find(row => row.partition === 'held-out');
  assert.deepEqual(held, {
    partition: 'held-out', candidate: 'new', plannedCases: 1, plannedFamilies: 1, resolvedFamilies: 1,
  });
  assert.equal(benchmark.pairs.filter(row => row.caseId === 'indirect').length, 2);
  const unstarted = counts(snapshot, { ...benchmark, pairs: benchmark.pairs.map(row => ({ ...row, result: 'unresolved' })) });
  assert.equal(unstarted.scenarios[1].untested, true);
  assert.equal(unstarted.scenarios[3].untested, false);
  const [first] = encounters;
  const record = snapshot.history.byId.get(first.observation);
  for (const key of ['actor', 'at', 'source', 'circumstances']) assert.deepEqual(first[key], record[key]);
  assert.equal(first.observationReason, record.reason);
  assert.equal(first.reason, fixture.design.encounters[0].reason);
  assert.equal(first.provenance, 'operational');
  assert.equal(first.independent, true);
});

test('registration requires exact case coverage and earlier observations by agents on this goal', async t => {
  const { design, paths, snapshot } = await scenario(t, { historical: true });
  const [first, second] = design.encounters;
  const original = snapshot.history.byId.get(first.observation);
  const changed = await extend(snapshot, [
    { ...original, id: 'wrong-goal', goal: 'D1', subject: 'D1' },
    { ...original, id: 'human', actor: 'reviewer' },
  ]);
  fs.writeFileSync(paths.review, changed.bytes);
  for (const change of [
    { cases: design.cases.slice(1) },
    { cases: [{ ...design.cases[0], caseId: 'absent' }, ...design.cases.slice(1)] },
    { encounters: [first, { ...second, incident: first.incident }] },
    { encounters: [first, { ...second, observation: first.observation }] },
    ...['wrong-goal', 'human', 'I1', 'absent'].map(observation => ({ encounters: [{ ...first, observation }] })),
  ]) {
    fs.writeFileSync(paths.design, jsonBytes({ ...design, ...change }));
    await assert.rejects(define(paths), /case|incident|observation/i);
    assert.equal(fs.existsSync(paths.out), false);
  }
});

test('unknown classifications, simulations and overlap keep their evidence but supply no operational sample', async t => {
  const fixture = await scenario(t);
  const { design, paths, snapshot, study } = fixture;
  const [first] = design.encounters;
  const original = snapshot.history.byId.get(first.observation);
  const actors = ['coordinator', 'analyst', 'assessor', 'checker', 'evaluation-coordinator', 'judge-A',
    'curator', 'performer', 'reference-agent', 'evidence-agent', 'applier', 'control-checker'];
  const additions = [
    { value: 'simulated' }, { unit: 'other' }, { measure: 'other' }, { value: 'hypothetical' },
    ...actors.map(actor => ({ actor })),
  ].map((change, i) => ({ ...original, ...change, id: 'example-' + i }));
  fs.writeFileSync(paths.review, (await extend(snapshot, additions)).bytes);
  design.cases[0].scenario = null;
  first.scenario = null;
  design.encounters[1].family = study.design.cases[0].family;
  for (const { id } of additions) {
    design.encounters.push({ ...first, incident: id + '-incident', observation: id, scenario: 'split' });
  }
  fs.writeFileSync(paths.design, jsonBytes(design));
  const { counts } = await register(fixture);
  const { scenarios, unknown, encounters, representativeness } = counts();
  assert.equal(representativeness, 'unknown');
  assert.deepEqual(scenarios[3].operational, { incidents: 0, families: 0 });
  assert.equal(scenarios[3].absent, false);
  assert.equal(unknown.cases[0].caseId, 'billing');
  assert.equal(unknown.encounters[0].incident, first.incident);
  assert.deepEqual(encounters.slice(2, 6).map(row => row.provenance), ['simulated', 'unknown', 'unknown', 'unknown']);
  assert.ok(encounters[1].overlaps.length);
  for (const row of encounters.slice(6)) assert.ok(row.overlaps.length, row.actor);
  assert.ok(encounters.every(row => !row.independent));
});

test('later disputes and assessment participation change only the independent encounter counts', async t => {
  const { snapshot, counts, benchmark } = await register(await scenario(t, { historical: true }));
  const question = target => ({
    kind: 'challenge', id: 'challenge-' + target, target, actor: 'applier', reason: 'Check the source.',
    grounds: 'This may be a simulation.', example: 'A drill used the same data.', requested: 'Verify provenance.',
  });
  const one = counts(await extend(snapshot, [question('observed-split-1')]));
  assert.equal(one.scenarios[3].operational.incidents, 1);
  assert.deepEqual(one.encounters[0].disputes, ['challenge-observed-split-1']);
  for (const id of ['B24', 'E25']) {
    const suspended = counts(await extend(snapshot, [question(id)]));
    assert.equal(suspended.representativeness, 'unknown');
    assert.equal(suspended.scenarios[3].operational.incidents, 0);
  }
  const later = await extend(snapshot, [{
    ...snapshot.history.byId.get(benchmark.slots[0].primary.id), id: 'later-reading', actor: 'incident-observer',
    at: snapshot.history.cutoff.at,
  }]);
  assert.equal(counts(later).representativeness, 'unknown');
});

test('partition checks cover family, scope, input and answer aliases', () => {
  const input = (source, digest, scope = 'case') => ({ ref: { source }, sha256: digest.repeat(64), scope });
  const answer = (trial, digest) => ({ output: { ref: { trial, output: 'answer' }, sha256: digest.repeat(64) } });
  const shared = input('common', 'b', 'shared');
  const left = { family: 'a', partition: 'development', inputs: [input('one', 'a'), shared], answers: [answer('x', 'c')] };
  const right = { family: 'b', partition: 'held-out', inputs: [input('two', 'd'), shared], answers: [answer('y', 'e')] };
  checkPartitions([left, right]);
  for (const change of [
    { family: left.family }, { inputs: [input('one', 'd')] }, { inputs: [input('two', 'a')] },
    { answers: [answer('y', 'c')] }, { answers: [answer('x', 'e')] }, { answers: [answer('y', 'a')] },
    { inputs: [input('two', 'c')] }, { inputs: [input('two', 'b')] }, { inputs: [input('one', 'd', 'shared')] },
    { inputs: [input('two', 'a', 'shared')], partition: 'development' },
  ]) assert.throws(() => checkPartitions([left, { ...right, ...change }]));
  const samePartition = { ...left, partition: right.partition };
  checkPartitions([samePartition, right]);
  checkPartitions([samePartition, { ...samePartition }]);
  for (const change of [
    { inputs: [input('one', 'd')] }, { inputs: [input('two', 'a')] },
    { answers: [answer('x', 'e')] }, { answers: [answer('y', 'c')] },
    { inputs: [input('two', 'c')] }, { answers: [answer('y', 'a')] },
  ]) assert.throws(() => checkPartitions([samePartition, { ...right, ...change }]), /families/);
});

async function withHarness(t, before, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evaluation-reuse-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = inProcess(root);
  return scenario(t, {
    ...options, root, invoke(args) {
      before(args, name => path.join(root, name));
      return run(args);
    },
  });
}

test('one answer cannot count for two held-out families under different trial names', async t => {
  const { paths, design } = await withHarness(t, (args, file) => {
    if (args[4] === 'result-control-1-2.json') {
      fs.copyFileSync(file('returned-control-1/answer.json'), file('returned-control-1-2/answer.json'));
    }
  }, { count: 2 });
  design.sets[1].family = 'separate-contract';
  fs.writeFileSync(paths.design, jsonBytes(design));
  await assert.rejects(define(paths), /families/);
  assert.equal(fs.existsSync(paths.out), false);
});

test('a late attachment reveals an earlier benchmark answer under a different reference', async t => {
  const fixture = await withHarness(t, (args, file) => {
    if (args[0] === 'trial' && args[1] === 'record' && args[4] === 'result-1.json') {
      fs.writeFileSync(file('returned-1/answer.json'), jsonBytes({ readers: ['Broker'] }));
    }
  });
  const { check, partial, snapshot, benchmark } = await register(fixture);
  assert.equal(check(snapshot, partial).status, 'unknown');
  const complete = check();
  assert.equal(complete.status, 'reused');
  assert.ok(complete.related.some(row => row.caseId === benchmark.slots[0].caseId && row.timing === 'prior'));
});

function start(id, inputs) {
  return { kind: 'start', id, commission: 'commission-renewals', actor: 'performer', inputs, reason: 'Read inputs.' };
}

test('only the registered construction is exempt and later use at a tied time stays separate', async t => {
  const fixture = await scenario(t);
  const { snapshot, audit, check, partial } = await register(fixture);
  const [set] = audit.sets;
  assert.equal(check().status, 'fresh');
  assert.equal(check(snapshot, partial).status, 'unknown');
  const later = await extend(snapshot, [
    start('after', [set.inputs[0].ref]), start('later-answer', [set.answers[1].output.ref]), start('unknown', null),
  ]);
  const current = check(later);
  assert.equal(current.status, 'fresh');
  assert.ok(current.related.some(row => row.trial === 'after' && row.timing === 'later'));
  assert.ok(current.related.some(row => row.trial === 'later-answer' && row.timing === 'later'));
  const before = await extend(fixture.snapshot, [
    start('parent', [set.inputs[0].ref]),
    { kind: 'finish', id: 'made', trial: 'parent', actor: 'performer', result: 'success', outputs: ['copy'], reason: 'Copy.' },
    start('child', [{ trial: 'parent', output: 'copy' }]),
  ]);
  fs.writeFileSync(fixture.paths.review, before.bytes);
  fixture.paths.out = fixture.file('again');
  const other = await register(fixture);
  const reused = other.check(other.snapshot, other.partial);
  assert.equal(reused.status, 'reused');
  assert.ok(reused.related.some(row => row.trial === 'child' && row.origin === 'parent'));
});

test('shared context, unknown inputs and missing prior registrations have distinct effects', async t => {
  const fixture = await scenario(t);
  const { snapshot, paths, design, index, file } = fixture;
  const [set] = design.sets;
  const withHistory = async (name, entries) => {
    paths.out = file(name);
    fs.writeFileSync(paths.review, (await extend(snapshot, entries)).bytes);
    return register(fixture);
  };
  const shared = await withHistory('shared', [start('shared-use', [set.inputs[1].ref])]);
  assert.equal(shared.check().status, 'fresh');
  assert.equal((await withHistory('unattributed', [start('unattributed', null)])).check().status, 'unknown');
  paths.review = file('shared/review.jsonl');
  paths.out = file('missing');
  fs.writeFileSync(paths.design, jsonBytes({ ...design, id: 'next' }));
  assert.equal((await register(fixture)).check().status, 'unknown');
  paths.out = file('verified');
  fs.writeFileSync(paths.materials, jsonBytes({ ...index, priors: ['shared'] }));
  const previous = (await register(fixture)).check();
  assert.equal(previous.status, 'reused');
  assert.ok(previous.related.some(row => row.evaluation === design.id));
});

test('freshness checks every declared configuration and requires an attestation', async t => {
  const { snapshot, audit, batch } = await register(await scenario(t));
  const [set] = audit.sets;
  const evaluate = (study, sample = set) => freshness(snapshot, {
    ...audit, sets: [sample], materials: { ...audit.materials, study },
  }, batch).get(set.id);
  const { study } = audit.materials;
  assert.equal(evaluate(study, { ...set, partition: 'development', unseenReason: undefined }).status, 'unknown');
  assert.equal(evaluate(study, { ...set, family: 'billing' }).status, 'reused');
  // Only the candidate reserves these bytes, under a different identity.
  const variant = structuredClone(study);
  const candidate = variant.conditions.find(row => row.configuration === 'new');
  candidate.inputs = [{ ref: { source: 'split-1-report' }, sha256: set.inputs[0].sha256, scope: 'case' }];
  const result = evaluate(variant);
  assert.equal(result.status, 'reused');
  assert.ok(result.related.some(row => row.configuration === 'new' && row.caseId === candidate.caseId));
});

test('a run finishing after registration can bind an earlier input without backdating its answer', async t => {
  const fixture = await scenario(t);
  const alias = { source: 'split-1-report' };
  const trial = 'under-way';
  fs.writeFileSync(fixture.paths.review, (await extend(fixture.snapshot, [start(trial, [alias])])).bytes);
  const { snapshot, audit, batch } = await register(fixture);
  const [set] = audit.sets;
  const later = await extend(snapshot, [{
    kind: 'finish', id: 'finished', trial, actor: 'performer', result: 'success', outputs: ['answer'], reason: 'Report.',
  }]);
  // Isolate the timing rule by adding one scheduled slot across the cutoff.
  const { study } = audit.materials;
  const slots = [...study.slots, { caseId: 'billing', request: { trial } }];
  const sample = { ...audit, materials: { ...audit.materials, study: { ...study, slots } } };
  const check = runs => freshness(later, sample, { ...batch, runs }).get(set.id);
  assert.equal(check(batch.runs).status, 'unknown');
  const output = { ref: { trial, output: 'answer' }, sha256: set.answers[0].output.sha256 };
  function reveal(sha256) {
    const input = { ref: alias, sha256 };
    const execution = { result: { inputs: [input] }, use: { claims: [input], gaps: [] }, index: [input, output] };
    return check(new Map(batch.runs).set(trial, { execution }));
  }
  const clean = reveal('f'.repeat(64));
  assert.equal(clean.status, 'fresh');
  assert.ok(clean.related.some(row => row.trial === trial && row.timing === 'later'));
  const reused = reveal(set.inputs[0].sha256);
  assert.equal(reused.status, 'reused');
  assert.ok(reused.related.some(row => row.trial === trial && row.timing === 'prior'));
});

test('an unbound source leaves both its consumer and descendants through verified outputs uncertain', async t => {
  const ref = { source: 'split-1-report' };
  const fixture = await withHarness(t, (args, file) => {
    if (args[0] !== 'trial' || args[1] !== 'record' || args[4] !== 'result-1.json') return;
    const name = file(args[4]);
    const result = readJson(name);
    result.inputs.push({ ref, sha256: 'a'.repeat(64) });
    fs.writeFileSync(name, jsonBytes(result));
  });
  const trial = fixture.study.slots[0].request.trial;
  const via = { trial, output: 'answer' };
  const before = await extend(fixture.snapshot, [start('consumer', [via])]);
  fs.writeFileSync(fixture.paths.review, before.bytes);
  const { check, batch, audit, snapshot } = await register(fixture);
  const run = batch.runs.get(trial);
  assert.deepEqual(run.execution.outputs[0].ref, via);
  assert.ok(run.execution.use.gaps.some(gap => gap.reason === 'unverified' && gap.ref.source === ref.source));
  const match = structuredClone(run.execution);
  match.use.claims.at(-1).sha256 = audit.sets[0].inputs[0].sha256;
  const runs = new Map(batch.runs).set(trial, { execution: match });
  assert.equal(check(snapshot, { ...batch, runs }).status, 'reused');
  const current = check();
  assert.equal(current.status, 'unknown');
  const ancestry = current.related.filter(row => row.trial === 'consumer');
  assert.equal(ancestry.length, 1);
  assert.equal(ancestry[0].reason, 'Incomplete input ancestry');
  assert.equal(ancestry[0].origin, trial);
  assert.deepEqual(ancestry[0].ref, ref);
  assert.deepEqual(ancestry[0].via, via);
});

test('omitting an assessment cannot make its diagnostic or exposure-gap observers independent', async t => {
  function observers(name, gap) {
    const lines = fs.readFileSync(name, 'utf8').trimEnd().split('\n');
    const [first, second] = lines.splice(-2).map(line => JSON.parse(line));
    first.actor = 'incident-observer';
    second.actor = 'downstream-observer';
    if (gap) delete second.denominator;
    fs.writeFileSync(name, [...lines, JSON.stringify(first), JSON.stringify(second), ''].join('\n'));
  }
  const fixture = await withHarness(t, (args, file) => {
    if (args[0] !== 'scorecard' || args[1] !== 'assess' || args[2] !== 'checked-1.jsonl') return;
    observers(file(args[2]), true);
  }, {
    historical: true, changeBenchmark(data) { data.definition.criteria[0].required = false; },
  });
  const { paths, study } = fixture;
  observers(paths.review, false);
  const { counts, snapshot, benchmark, batch } = await register(fixture);
  const { primary } = benchmark.slots[0];
  assert.deepEqual([...primary.supports, ...primary.refutes], []);
  assert.equal(primary.criteria[0].required, false);
  assert.equal(primary.criteria[1].rows[0].decision, 'gap');
  const full = counts();
  assert.equal(full.scenarios[3].operational.incidents, 0);
  const partial = { ...batch, applications: batch.applications.slice(1) };
  const missing = report(snapshot, study, partial, inventory(snapshot, study, partial));
  assert.equal(missing.slots[0].primary.verified, false);
  assert.deepEqual(counts(snapshot, missing).encounters, full.encounters);
});
