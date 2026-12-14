import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveSets } from '../../src/evaluation/controls.js';
import { loadMaterials } from '../../src/evaluation/materials.js';
import { refKey } from '../../src/trial/bindings.js';
import { scenario } from './fixtures.js';

// Vary one part of the verified sample at a time, retaining the real records and bindings.
async function sample(t, options) {
  const { snapshot, study, design, paths } = await scenario(t, options);
  const materials = await loadMaterials(snapshot, study, design, paths.materials);
  const runs = new Map([...materials.controls.runs].map(([id, { execution, digest }]) => [id, { execution, digest }]));
  return change => {
    const { history, trials } = snapshot;
    const copy = structuredClone({ ...materials, controls: { ...materials.controls, runs }, byId: history.byId, trials });
    const [set] = copy.design.sets;
    const execution = variant => copy.controls.runs.get(set[variant].trial).execution;
    change?.({ ...copy, set, execution });
    return resolveSets({ ...snapshot, history: { ...history, byId: copy.byId }, trials: copy.trials }, copy);
  };
}

test('the three answers preserve scoped inputs, every output and the independent observations', async t => {
  const resolve = await sample(t);
  const extra = { ref: { trial: 'control-1', output: 'notes' }, sha256: 'a'.repeat(64) };
  const [set] = resolve(({ execution }) => execution('original').outputs.unshift(extra));
  assert.equal(set.id, 'renewal-readers');
  assert.deepEqual(set.gaps, []);
  assert.deepEqual(set.inputs.map(input => input.scope), ['case', 'shared']);
  for (const { sha256 } of set.inputs) assert.match(sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(set.answers.map(answer => answer.variant), ['original', 'damaged', 'equivalent']);
  assert.deepEqual(set.answers.map(answer => answer.references.overall.value), [true, false, true]);
  assert.deepEqual(set.answers.map(answer => answer.references.rubrics[0].observation.value), [true, false, true]);
  assert.equal(new Set(set.answers.map(answer => answer.output.sha256)).size, 3);
  const [original] = set.answers;
  assert.deepEqual(original.outputs, [extra, original.output]);
  assert.deepEqual(original.output.ref, { trial: original.trial, output: 'answer' });
  assert.match(original.runDigest, /^[a-f0-9]{64}$/);
  assert.equal(original.actor, 'performer');
  assert.deepEqual(original.references.facts.map(fact => fact.source), [set.inputs[0].ref, original.output.ref]);
  assert.deepEqual(original.references.overall.supports, original.references.facts.map(fact => fact.id));
  assert.equal(original.references.overall.actor, 'reference-agent');
  assert.ok(original.references.overall.reason);
  assert.deepEqual((await sample(t, { historical: true }))(), []);
});

test('only successful authorised executions on a dedicated commission are comparable', async t => {
  const resolve = await sample(t);
  for (const change of [
    ({ execution }) => { execution('original').result.result = 'failure'; },
    ({ execution }) => { execution('damaged').authority.status = 'outside'; },
    ({ trials, set }) => { trials.get(set.equivalent.trial).goal = 'D1'; },
    ({ trials, set }) => { trials.get(set.original.trial).commission = 'commission-billing'; },
    ({ study, set }) => { study.slots[0].request.trial = set.original.trial; },
    ({ study, set }) => { study.design.cases[0].commission = set.commission; },
    ({ set }) => { set.equivalent = set.original; },
    ({ execution }) => { execution('equivalent').outputs = []; },
    ({ execution }) => { execution('damaged').outputs[0].sha256 = execution('original').outputs[0].sha256; },
    ({ execution }) => { execution('original').result.actor = 'judge-A'; },
    ({ execution }) => { execution('equivalent').result.taskSha256 = null; },
    ({ execution }) => { execution('equivalent').result.taskSha256 = 'b'.repeat(64); },
    ({ execution }) => { execution('original').receipt.request.instructions = ['Use a different method.']; },
    ({ execution }) => { execution('damaged').use.claims.reverse(); },
    ({ execution }) => { execution('equivalent').use.claims[0].sha256 = null; },
    ({ execution }) => { execution('damaged').use.claims[1].sha256 = 'b'.repeat(64); },
    ({ execution }) => { execution('damaged').result.inputs = null; },
    ({ controls }) => { controls.hashes.delete(refKey({ source: 'common-context' })); },
    ({ trials, set }) => { trials.get(set.damaged.trial).inputs = []; },
    ({ execution }) => { execution('damaged').receipt.check.commission.requested = 'other'; },
    ({ set }) => { set.inputs.reverse(); },
    ({ set }) => { set.inputs.pop(); },
  ]) assert.throws(() => resolve(change), Error, change.toString());
});

test('unknown settings are disclosed and never hide drift between known settings', async t => {
  const resolve = await sample(t);
  const [set] = resolve(({ execution }) => { execution('original').result.settings.model = null; });
  assert.deepEqual(set.gaps, [{ trial: 'control-1', stage: 'reported', field: 'model' }]);
  assert.throws(() => resolve(({ execution }) => { execution('damaged').result.settings.model = 'other'; }), /model/);
  assert.throws(() => resolve(({ execution }) => {
    for (const variant of ['original', 'damaged', 'equivalent']) {
      execution(variant).receipt.request.settings.model = null;
    }
    execution('original').result.settings.model = null;
    execution('equivalent').result.settings.model = 'other';
  }), /model/);
});

test('reference and evidence agents are independent across the entire controlled sample', async t => {
  const resolve = await sample(t);
  for (const change of [
    ({ design }) => { design.coordinator = 'performer'; },
    ({ design }) => { design.applyingAgent = 'performer'; },
    ({ design }) => { design.checkers[0].actor = 'reviewer'; },
    ({ design }) => { design.rubrics[0].judges[0].actor = 'unknown'; },
    ({ design }) => { design.rubrics[0].judges[0].actor = 'control-checker'; },
    ({ design }) => { design.rubrics[0].judges[0].actor = 'performer'; },
    ({ design }) => { design.checkers[0].actor = design.coordinator; },
    ({ design }) => { design.rubrics[0].judges[0].actor = design.applyingAgent; },
    ({ design }) => { design.checkers[0].actor = 'evidence-agent'; },
    ({ design }) => { design.rubrics[0].judges[0].actor = 'reference-agent'; },
    ({ set }) => { set.curator = 'board'; },
    ({ set }) => { set.curator = 'evidence-agent'; },
    ({ cards }) => { cards[0].definition.author = 'reference-agent'; },
    ({ cards }) => { cards[1].definition.author = 'evidence-agent'; },
    ({ set }) => { set.damaged.referenceAgent = set.original.evidenceAgent; },
  ]) assert.throws(() => resolve(change), /agent|role|independent/i, change.toString());
  assert.doesNotThrow(() => resolve(({ design, cards }) => {
    design.rubrics[0].judges[0].actor = cards[2].definition.author;
  }));
});

test('each reference cites earlier direct facts grounded in verified inputs for this answer', async t => {
  const resolve = await sample(t);
  for (const change of [
    ({ set }) => { set.original.facts[0] = set.damaged.facts[0]; },
    ({ set }) => { set.original.facts.pop(); },
    ({ byId }) => { byId.get('mapping-control-1').at = '2026-12-15T03:00:00.00001Z'; },
    ({ byId }) => { byId.get('mapping-control-1').source = { trial: 'control-2', output: 'answer' }; },
    ({ byId }) => { byId.get('mapping-control-1').source = { source: 'billing-graph' }; },
    ({ byId }) => { byId.get('mapping-control-1').actor = 'control-checker'; },
    ({ byId }) => { byId.get('list-control-1').measure = 'judgement/other'; },
    ({ byId }) => { byId.get('list-control-1').measure = 'evaluation/1/reference'; },
    ({ byId }) => { byId.get('list-control-1').measure = 'score'; },
    ({ byId }) => { byId.get('overall-control-1').source = { source: 'renewals-graph' }; },
    ({ byId }) => { byId.get('overall-control-1').actor = 'judge-A'; },
    ({ byId }) => { byId.get('overall-control-1').goal = 'D1'; },
    ({ byId }) => { byId.get('overall-control-1').unit = 'other'; },
    ({ byId }) => { byId.get('overall-control-1').value = 'true'; },
    ({ byId }) => { byId.get('overall-control-2').value = true; },
    ({ byId }) => { byId.get('overall-control-3').value = false; },
    ({ byId }) => { byId.get('overall-control-1').supports = ['list-control-1']; },
    ({ byId }) => { byId.get('overall-control-1').refutes = ['mapping-control-2']; },
    ({ byId }) => { byId.get('overall-control-1').pos = byId.get('mapping-control-1').pos; },
    ({ byId }) => { byId.get('completeness-control-1').measure = 'evaluation/1/reference'; },
    ({ byId }) => { byId.get('completeness-control-1').supports = []; },
    ({ set }) => { set.original.rubricReferences = []; },
    ({ cards }) => { cards[0].definition.criteria[0].test.measure = 'evaluation/1/reference'; },
  ]) assert.throws(() => resolve(change), Error, change.toString());
});

test('one raw reference per exact rubric survives opposite targets but conflicting units are invalid', async t => {
  const resolve = await sample(t);
  function opposite({ cards, byId }) {
    const criterion = structuredClone(cards[2].definition.criteria[0]);
    criterion.test.target = false;
    cards[1].definition.criteria.push(criterion);
    byId.get('completeness-control-2').value = true;
    return criterion.test;
  }
  const [{ answers }] = resolve(opposite);
  assert.equal(answers[1].references.overall.value, false);
  assert.equal(answers[1].references.rubrics.length, 1);
  assert.equal(answers[1].references.rubrics[0].observation.value, true);
  assert.throws(() => resolve(copy => { opposite(copy).unit = 'other'; }), /unit/i);
  assert.throws(() => resolve(({ design }) => { design.rubrics[0].unit = 'other'; }), /unit/i);
});
