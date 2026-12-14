import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { loadMaterials } from '../../src/evaluation/materials.js';
import { designSchema, materialsSchema } from '../../src/evaluation/protocol.js';
import { define as defineCard } from '../../src/scorecard/card.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes, seal } from '../../src/trial/storage.js';
import { scenario } from './fixtures.js';

function loader({ snapshot, study, design, paths, index }) {
  return (changes = {}, material = {}, accepted = snapshot) => {
    fs.writeFileSync(paths.materials, jsonBytes({ ...index, ...material }));
    return loadMaterials(accepted, study, { ...design, ...changes }, paths.materials);
  };
}

test('the material index has no authority to change the study, goal or order of cards', async t => {
  const fixture = await scenario(t);
  const { study, design, index, file, snapshot } = fixture;
  const load = loader(fixture);
  const loaded = await load();
  assert.equal(loaded.study.digest, loaded.design.studyDigest);
  assert.equal(loaded.cards[0].digest, study.card.digest);
  assert.deepEqual(loaded.cards.slice(1).map(card => card.digest), design.alternativeDigests);
  assert.equal(loaded.controls.runs.size, 3);
  assert.equal(loaded.terms.goal.id, 'I1');
  assert.equal(loaded.terms.directive.id, 'D1');
  const shuffled = await load({}, { cards: [...index.cards].reverse(), runs: [...index.runs].reverse() });
  assert.deepEqual(shuffled.cards, loaded.cards);

  for (const changes of [
    { goal: 'D1' }, { goal: 'missing' }, { corpus: 'other' }, { studyDigest: '0'.repeat(64) },
    { coordinator: 'reviewer' }, { applyingAgent: 'board' }, { id: 'B24' },
    { at: '2026-12-15T01:00:00Z' }, { alternativeDigests: [study.card.digest] },
  ]) await assert.rejects(load(changes));
  fs.cpSync(file(index.runs[0]), file('duplicate'), { recursive: true });
  fs.symlinkSync(file(index.runs[0]), file('link'));
  for (const material of [
    { cards: ['card', index.cards[1]] }, { cards: index.cards.slice(1) },
    { runs: index.runs.slice(1) }, { runs: [...index.runs, 'run-1'] },
    { runs: [...index.runs, 'duplicate'] }, { runs: [...index.runs, index.runs[0].toUpperCase()] },
    { runs: ['../outside'] }, { runs: ['link', ...index.runs.slice(1)] },
  ]) await assert.rejects(load({}, material));

  const ineffective = await historyOf(Buffer.concat([snapshot.bytes, jsonBytes({
    ...snapshot.history.byId.get('I1'), pos: snapshot.prefix.pos + 1, id: 'I2', at: design.at,
  })]));
  await assert.rejects(load({ goal: 'I2' }, {}, ineffective), /effective goal/);
  const divergent = Buffer.concat([Buffer.from(' '), snapshot.bytes]);
  await assert.rejects(load({}, {}, await historyOf(divergent)), /prefix/i);
  const definition = file('alternative.json');
  for (const [dir, override] of [
    ['wrong-goal', { goal: 'D1' }], ['late', { at: '2026-12-15T03:00:00.00000001Z' }],
  ]) {
    fs.writeFileSync(definition, jsonBytes({ ...loaded.cards[1].definition, ...override }));
    const card = await defineCard({ review: fixture.paths.review, definition, out: file(dir) });
    await assert.rejects(load({ alternativeDigests: [card.digest] }, { cards: [dir] }), /goal|precedes/i);
  }
});

test('a controlled run cannot bind shared benchmark material to different bytes', async t => {
  const fixture = await scenario(t, { context: Buffer.from('Different shared context') });
  await assert.rejects(loader(fixture)(), /conflicting SHA-256/i);
});

test('earlier declarations require the exact seal, prefix and immediately succeeding registration finding', async t => {
  const fixture = await scenario(t, { historical: true });
  const { design, snapshot, study, file } = fixture;
  const load = loader(fixture);
  const historical = await load();
  assert.equal(historical.controls.runs.size, 0);
  const prior = seal({
    format: 'chthonios-evaluation/1', design: { ...design, id: 'previous' }, prefix: snapshot.prefix,
    studyDigest: study.digest, sets: [], cards: [study.card.digest], assignments: [], bindings: [], priors: [],
  });
  fs.mkdirSync(file('previous'));
  const material = { priors: ['previous'] };
  const save = value => fs.writeFileSync(file('previous/evaluation.json'), jsonBytes(value));
  save(prior);
  await assert.rejects(load({}, material), /finding/i);
  const finding = {
    kind: 'finding', id: 'previous', actor: design.coordinator, at: design.at, target: study.design.id,
    method: 'evaluation/1/' + prior.digest, interpretation: design.question, reason: design.beneficiary,
    uncertainty: design.limitations, proposal: 'Compare.', supports: [], refutes: [],
  };
  async function append(...entries) {
    return historyOf(Buffer.concat([snapshot.bytes, ...entries.map((entry, i) =>
      jsonBytes({ ...entry, pos: snapshot.prefix.pos + i + 1 }))]));
  }
  const accepted = await append(finding);
  assert.deepEqual((await load({}, material, accepted)).priors, [prior]);
  for (const override of [{ target: 'I1' }, { id: 'other' }, { actor: 'assessor' }, { method: 'other' }]) {
    await assert.rejects(load({}, material, await append({ ...finding, ...override })), /finding/i);
  }
  await assert.rejects(load({}, material, await append({ ...finding, id: 'other' }, finding)), /finding/i);
  save({ ...prior, sets: [{}] });
  await assert.rejects(load({}, material, accepted), /digest/i);
  const { digest, ...body } = prior;
  for (const key of ['cards', 'bindings', 'assignments', 'priors', 'unknown']) {
    const invalid = { ...body };
    if (key === 'unknown') invalid.unknown = [];
    else delete invalid[key];
    const malformed = seal(invalid);
    save(malformed);
    const linked = await append({ ...finding, method: 'evaluation/1/' + malformed.digest });
    await assert.rejects(load({}, material, linked), { name: 'ZodError' });
  }
  const changed = seal({ ...body, prefix: { ...prior.prefix, sha256: 'a'.repeat(64) } });
  save(changed);
  await assert.rejects(load({}, material, await append({ ...finding, method: 'evaluation/1/' + changed.digest })), /prefix/i);
});

test('the collection window has positive duration and declaration rows have unambiguous identities', async t => {
  const { design, index } = await scenario(t);
  const [set] = design.sets;
  const [checker] = design.checkers;
  assert.ok(designSchema.safeParse(design).success);
  assert.ok(designSchema.safeParse({ ...design, closesAt: '2026-12-15T03:00:00.00001Z' }).success);
  for (const override of [
    { closesAt: design.at }, { closesAt: '2026-12-15T03:00:00.000Z' }, { extra: true },
    { question: ' ' }, { limitations: '\ud800' }, { studyDigest: 'A'.repeat(64) },
    { alternativeDigests: [...design.alternativeDigests, design.alternativeDigests[0]] },
    { sets: [{ ...set, damaged: set.original }] },
    { sets: [{ ...set, unseenReason: undefined }] }, { sets: [{ ...set, original: { ...set.original, extra: true } }] },
    { checkers: [{ ...checker, measurements: [...checker.measurements, checker.measurements[0]] }] },
    { encounters: [...design.encounters, design.encounters[0]] }, { cases: [...design.cases, design.cases[0]] },
  ]) assert.equal(designSchema.safeParse({ ...design, ...override }).success, false);
  assert.equal(materialsSchema.safeParse({ ...index, extra: true }).success, false);
});

test('a prior sample binds the exact scoped inputs and ordered answer identities without further attachments', async t => {
  const fixture = await scenario(t);
  const { design, snapshot, study, file } = fixture;
  const load = loader(fixture);
  const { controls } = await load();
  const [set] = design.sets;
  const { receipt } = controls.runs.get(set.original.trial).execution;
  const inputs = set.inputs.map((input, i) => ({ ...input, sha256: receipt.request.inputs[i].sha256 }));
  const answers = [set.original, set.damaged, set.equivalent].map(({ trial }) => ({
    trial, output: controls.runs.get(trial).execution.outputs[0],
  }));
  fs.mkdirSync(file('prior'));
  async function include(resolved, changes = {}) {
    const prior = seal({
      format: 'chthonios-evaluation/1', design: { ...design, id: 'earlier', ...changes }, prefix: snapshot.prefix,
      studyDigest: study.digest, sets: [resolved], cards: [study.card.digest, ...design.alternativeDigests],
      assignments: [], bindings: [], priors: [],
    });
    fs.writeFileSync(file('prior/evaluation.json'), jsonBytes(prior));
    const accepted = await historyOf(Buffer.concat([snapshot.bytes, jsonBytes({
      kind: 'finding', id: 'earlier', pos: snapshot.prefix.pos + 1, actor: design.coordinator, at: design.at,
      target: study.design.id, method: 'evaluation/1/' + prior.digest, interpretation: design.question,
      reason: design.beneficiary, uncertainty: design.limitations, proposal: 'Check for reuse.', supports: [], refutes: [],
    })]));
    return load({}, { priors: ['prior'] }, accepted);
  }
  assert.deepEqual((await include({ inputs, answers })).priors[0].sets[0].answers, answers);
  await assert.rejects(include({ inputs, answers }, { applyingAgent: 'reviewer' }), /declared agent/);
  for (const index of [0, 1]) {
    const changed = structuredClone(inputs);
    changed[index].sha256 = '0'.repeat(64);
    await assert.rejects(include({ inputs: changed, answers }), /Conflicting SHA-256 bindings/);
  }
  const conflicting = structuredClone(answers);
  conflicting[0].output.sha256 = '0'.repeat(64);
  await assert.rejects(include({ inputs, answers: conflicting }), /Conflicting SHA-256 bindings/);
  for (const substituted of [
    [{ ...inputs[0], ref: { source: 'never-used' } }, inputs[1]], [...inputs].reverse(),
  ]) {
    const declared = substituted.map(({ ref, scope }) => ({ ref, scope }));
    const changes = { sets: [{ ...set, inputs: declared }] };
    await assert.rejects(include({ inputs: substituted, answers }, changes), /prior trial input/i);
  }
  const replacement = { ...set, original: { ...set.original, trial: 'change-plan' } };
  const altered = structuredClone(answers);
  altered[0].trial = altered[0].output.ref.trial = 'change-plan';
  await assert.rejects(include({ inputs, answers: altered }, { sets: [replacement] }), /prior trial/);
  for (const resolved of [
    { inputs: set.inputs, answers }, { inputs: [...inputs].reverse(), answers },
    { inputs, answers: [...answers].reverse() }, { inputs, answers: answers.slice(1) },
    { inputs, answers: [{ ...answers[0], output: { ...answers[0].output, sha256: 'abc' } }, ...answers.slice(1)] },
  ]) await assert.rejects(include(resolved));
});
