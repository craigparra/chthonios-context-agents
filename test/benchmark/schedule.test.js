import assert from 'node:assert/strict';
import test from 'node:test';
import { designSchema } from '../../src/benchmark/protocol.js';
import { schedule } from '../../src/benchmark/schedule.js';
import { sha256 } from '../../src/kit/version.js';
import { historyOf } from '../../src/trial/history.js';
import { requestSchema } from '../../src/trial/protocol.js';
import { fixture } from './fixtures.js';

const { bytes, design } = fixture();
const { history } = await historyOf(bytes);
const plan = (value, review = history) => schedule(designSchema.parse(value), review);

test('two balanced repetitions, development first', () => {
  const { slots } = schedule(designSchema.parse(design), history);
  assert.deepEqual(slots.map(s => [s.caseId, s.configuration].join('/')), [
    'billing/base', 'billing/new', 'billing/new', 'billing/base',
    'indirect/new', 'indirect/base', 'uncertain/base', 'uncertain/new',
    'uncertain/new', 'uncertain/base', 'indirect/base', 'indirect/new',
  ]);
  assert.equal(slots[0].request.trial, 'benchmark-5ef4394a621154dc1a4a807181f4654ccd16d759df2c8a7dccfd6d4ddd11944a');
  assert.deepEqual(slots.map(s => s.number), Array.from({ length: 12 }, (_, i) => i + 1));
  assert.deepEqual(slots.map(s => s.repetition), [1, 1, 2, 2, 1, 1, 1, 1, 2, 2, 2, 2]);
  for (const { request } of slots) {
    assert.equal(request.actor, 'analyst');
    assert.equal(request.reason, design.hypothesis);
    assert.equal(request.intent, 'initial');
    assert.equal(Object.hasOwn(request, 'at'), false);
    assert.ok(requestSchema.safeParse({ ...request, at: design.at }).success);
  }
});

const change = edit => {
  const edited = structuredClone(design);
  edit(edited);
  return edited;
};
const graphReplacement = (item, changes = {}) => ({
  caseId: item.id, path: 'graph.json', ref: { source: item.id + '-graph-alternate' },
  sha256: sha256('new bytes for ' + item.id), ...changes,
});

test('reject ambiguous or ineffective designs', () => {
  const oneRepeat = change(d => { d.repetitions = 1; });
  const splitFamily = change(d => { d.cases[1].family = 'billing'; });
  const noHoldout = change(d => { d.cases.forEach(c => { c.partition = 'development'; }); });
  const sharedAlias = change(d => {
    d.cases[1].inputs.push({ ...d.cases[0].inputs[0], path: 'alias.json', scope: 'shared' });
  });
  assert.throws(() => plan(sharedAlias), /mix shared and case-specific scope/);
  const copiedBytes = change(d => { d.cases[1].inputs[0].sha256 = d.cases[0].inputs[0].sha256; });
  const duplicateCommission = change(d => { d.cases[1].commission = d.cases[0].commission; });
  const conflictingRef = change(d => { d.cases[1].inputs[1].sha256 = sha256('different context'); });
  const replacementLeak = change(d => {
    d.candidates[0].replacements = [graphReplacement(d.cases[1], {
      ref: d.cases[0].inputs[0].ref, sha256: d.cases[0].inputs[0].sha256,
    })];
  });
  const noOpOnOneCase = change(d => {
    delete d.candidates[0].settings;
    d.candidates[0].replacements = [
      graphReplacement(d.cases[0], { sha256: d.cases[0].inputs[0].sha256 }),
      ...d.cases.slice(1).map(c => graphReplacement(c)),
    ];
  });
  const unknownChange = change(d => { d.candidates[0].settings.modelRevision = null; });
  const missingPath = change(d => { d.candidates[0].replacements = [graphReplacement(d.cases[0], { path: 'missing' })]; });
  const competingSeeds = change(d => { d.runtimeSeeds = [5, 6]; d.candidates[0].settings.seed = 5; });
  const wrongSeedCount = change(d => { d.runtimeSeeds = [5]; });
  const collidingNames = change(d => { d.cases[0].inputs[0].path = 'CONTEXT.md'; });
  for (const [name, bad] of Object.entries({
    oneRepeat, splitFamily, noHoldout, copiedBytes, duplicateCommission, conflictingRef,
    replacementLeak, noOpOnOneCase, unknownChange, missingPath, competingSeeds, wrongSeedCount, collidingNames,
  })) {
    assert.throws(() => schedule(designSchema.parse(bad), history), name);
  }
});

test('reject duplicate identities and replacement targets or invalid controls and counts', () => {
  for (const edit of [
    d => { d.id = d.goal; },
    d => { d.id = d.author; },
    d => { d.id = d.cases[0].inputs[0].ref.source; },
    d => { d.id = d.corpus; },
    d => { d.cases[1].id = d.cases[0].id; },
    d => { d.candidates[0].id = d.baseline.id; },
    d => { d.baseline.settings.model = null; },
    d => { delete d.baseline.settings.modelRevision; d.candidates[0].settings.modelRevision = 'new-model'; },
    d => { d.cases[0].inputs[0].scope = 'shared'; },
    d => { d.cases[0].inputs[0].path = '../graph.json'; },
    d => { d.candidates[0].replacements = [graphReplacement(d.cases[0]), graphReplacement(d.cases[0])]; },
    d => { d.candidates[0].replacements = [graphReplacement({ id: 'undeclared-case' })]; },
    d => { d.runtimeSeeds = [5, { applicable: false }]; },
    d => { d.scheduleSeed = '\ud800'; },
    d => { d.repetitions = Number.MAX_SAFE_INTEGER; },
  ]) {
    assert.throws(() => plan(change(edit)));
  }
  const chosen = schedule(designSchema.parse(design), history).slots[0].request.trial;
  assert.throws(() => plan(design, { ...history, byId: new Map([...history.byId, [chosen, {}]]) }), /collision/i);
});

test('replace graph bindings in place and report byte differences', () => {
  const replacementDesign = change(d => {
    d.candidates[0] = { id: 'new', replacements: d.cases.map(c => graphReplacement(c)) };
  });
  const { conditions, slots } = plan(replacementDesign);
  const variant = conditions.find(c => c.caseId === 'billing' && c.configuration === 'new');
  assert.deepEqual(variant.inputs.map(({ path, scope }) => [path, scope]), [
    ['graph.json', 'case'], ['context.md', 'shared'],
  ]);
  assert.deepEqual(variant.inputs[0], {
    ref: { source: 'billing-graph-alternate' }, path: 'graph.json',
    sha256: sha256('new bytes for billing'), scope: 'case',
  });
  assert.deepEqual(variant.differences, [{
    field: 'inputs', path: 'graph.json',
    baseline: { ref: { source: 'billing-graph' }, sha256: design.cases[0].inputs[0].sha256 },
    candidate: { ref: { source: 'billing-graph-alternate' }, sha256: sha256('new bytes for billing') },
  }]);
  const { request } = slots[1];
  assert.deepEqual(request.inputs[0], {
    ref: { source: 'billing-graph-alternate' }, path: 'graph.json', sha256: sha256('new bytes for billing'),
  });
});

test('a commission recipient must also satisfy the trial request text rules', async () => {
  const invalidActor = bytes.toString().replaceAll('"analyst"', '"\\ud800"');
  const altered = await historyOf(Buffer.from(invalidActor));
  assert.throws(() => plan(design, altered.history), /nonblank text/);
});

test('resolve combined changes, exact empty settings and runtime seed parity', () => {
  const { conditions, slots } = plan(change(d => {
    d.candidates[0].instructions = [];
    d.candidates[0].settings.kit = [];
    d.candidates[0].settings.sampling = {};
    d.candidates[0].replacements = [graphReplacement(d.cases[0])];
    d.runtimeSeeds = [7, 'second-round'];
  }));
  const baseline = conditions[0];
  const candidate = conditions[1];
  assert.deepEqual([baseline.caseId, baseline.configuration, baseline.differences], ['billing', 'base', []]);
  assert.deepEqual(candidate.instructions, []);
  assert.deepEqual(candidate.settings.kit, []);
  assert.deepEqual(candidate.settings.sampling, {});
  assert.deepEqual(candidate.settings.tools, []);
  assert.equal(candidate.settings.modelRevision, 'test-model-2026-12-15');
  assert.equal(candidate.settings.seed, 44);
  assert.deepEqual(candidate.differences.map(({ field }) => field), [
    'instructions', 'settings.sampling', 'settings.kit', 'inputs',
  ]);
  for (const { repetition, request } of slots) {
    assert.equal(request.settings.seed, repetition === 1 ? 7 : 'second-round');
  }
});
