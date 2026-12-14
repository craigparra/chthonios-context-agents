import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { sha256 } from '../../src/kit/version.js';
import { define, verifyCard } from '../../src/scorecard/card.js';
import { bound, through } from '../../src/scorecard/history.js';
import { definitionSchema, measureOf, requestSchema } from '../../src/scorecard/protocol.js';
import { historyOf } from '../../src/trial/history.js';
import { readJson, seal } from '../../src/trial/storage.js';
import { lines } from '../review/helpers.js';
import { exampleDefinition, exampleRequest, setupScorecard } from './fixtures.js';

test('a superseded goal keeps its original guidance across revisions, forks and relocation', async t => {
  const paths = setupScorecard(t);
  const bytes = fs.readFileSync(paths.review);
  const card = await define(paths);
  assert.equal(card.terms.directive.id, 'D1');
  assert.equal(card.terms.directive.guidance, JSON.parse(lines()[1]).guidance);
  assert.equal(card.terms.goal.id, 'S1');
  assert.equal(card.terms.goal.state, 'superseded');
  assert.equal(card.terms.goal.requiresJudgement, true);
  assert.deepEqual(card.terms.ancestors.map(term => term.id), ['D1', 'I1']);
  assert.deepEqual([card.revision, card.parent], [1, null]);
  assert.deepEqual(fs.readdirSync(paths.out), ['card.json']);

  const rubric = ' Trace the evidence to the café mapping.\n';
  const firstRubric = rubric.trim();
  const criterion = { ...card.definition.criteria[0], test: { kind: 'judgement', rubric: firstRubric, unit: 'verdict', target: true } };
  fs.writeFileSync(paths.definition, JSON.stringify(exampleDefinition({ criteria: [criterion] })));
  const fork = await define({ ...paths, from: paths.out, out: paths.file('fork') });
  criterion.test.rubric = rubric;
  fs.writeFileSync(paths.definition, JSON.stringify(exampleDefinition({ criteria: [criterion] })));
  const next = await define({ ...paths, from: paths.out, out: paths.file('next') });
  assert.deepEqual([next.revision, next.parent], [2, card.digest]);
  assert.deepEqual([fork.revision, fork.parent], [2, card.digest]);
  assert.notEqual(next.digest, fork.digest);
  assert.equal(next.rubrics[0].measure, 'judgement/' + sha256(Buffer.from(rubric)));
  assert.notEqual(next.rubrics[0].measure, fork.rubrics[0].measure);
  assert.equal(next.definition.criteria[0].test.rubric, rubric);

  fs.renameSync(paths.out, paths.file('old-location'));
  fs.rmSync(paths.file('old-location'), { recursive: true });
  fs.renameSync(paths.file('next'), paths.file('moved'));
  const moved = readJson(paths.file('moved/card.json'));
  assert.deepEqual(await verifyCard(moved, await historyOf(bytes)), next);
  assert.deepEqual(fs.readFileSync(paths.review), bytes);
});

test('selects a directive itself and resolves the exact consuming revision', async t => {
  const definition = exampleDefinition({
    goal: 'D1', expectation: {
      output: 'graph', goal: 'I1',
      test: { kind: 'value', measure: 'false-positives', unit: 'consumers', op: 'eq', target: 0 },
      when: { measure: 'full-mapping', unit: 'available' },
    },
  });
  const paths = setupScorecard(t, { definition });
  const card = await define(paths);
  assert.deepEqual(card.terms.goal, card.terms.directive);
  assert.equal(card.terms.goal.state, 'superseded');
  assert.deepEqual(card.terms.ancestors, []);
  assert.deepEqual(card.definition.expectation, definition.expectation);
});

test('binds original sparse UTF-8 bytes and protects an unterminated final record', async t => {
  const [header, ...entries] = lines();
  const sparse = entries.map((line, index) => {
    const record = JSON.parse(line);
    return JSON.stringify({ ...record, reason: record.reason + ' — café', pos: record.pos * 3 + index });
  });
  const bytes = Buffer.from([header, ...sparse.slice(0, -1)].join('\n'));
  const paths = setupScorecard(t, { bytes });
  const original = await historyOf(bytes);
  const card = await define(paths);
  const extended = await historyOf(Buffer.concat([bytes, Buffer.from('\n' + sparse.at(-1) + '\n')]));
  assert.deepEqual((await bound(extended, original.prefix)).bytes, original.bytes);
  assert.deepEqual((await through(extended, original.prefix.pos)).bytes, Buffer.concat([bytes, Buffer.from('\n')]));
  assert.deepEqual((await through(original, original.prefix.pos)).bytes, bytes);
  await assert.rejects(through(extended, original.prefix.pos - 1), /position/i);
  assert.equal(card.terms.directive.state, 'current');
  assert.deepEqual(await verifyCard(card, extended), card);

  const changed = await historyOf(Buffer.from(extended.bytes.toString().replace('café', 'cafè')));
  await assert.rejects(verifyCard(card, changed), /SHA-256/);
  const { digest, ...body } = card;
  const forgedTerms = seal({ ...body, terms: { ...body.terms, goal: { ...body.terms.goal, effect: 'Changed' } } });
  await assert.rejects(verifyCard(forgedTerms, extended));
  await assert.rejects(verifyCard(seal({ ...body, revision: 2 }), extended));
  await assert.rejects(verifyCard(seal({ ...body, parent: 'a'.repeat(64) }), extended));
  await assert.rejects(verifyCard(seal({ ...body, prefix: { ...body.prefix, pos: body.prefix.pos - 1 } }), extended));
  await assert.rejects(verifyCard(seal({ ...body, unknown: true }), extended));
  assert.deepEqual(fs.readFileSync(paths.review), bytes);
});

test('rejects ineffective revisions, mismatched identity, non-agents and backdated definitions', async t => {
  const records = lines();
  records.push(JSON.stringify({
    ...JSON.parse(records.at(-1)), id: 'ineffective', actor: 'checker', pos: 29,
    at: '2026-12-14T01:00:29Z', revises: 'D2',
  }));
  const paths = setupScorecard(t, {
    bytes: Buffer.from(records.join('\n') + '\n'), definition: exampleDefinition({ at: '2026-12-14T01:00:30.1000Z' }),
  });
  await define(paths);
  const out = paths.file('invalid');
  const from = paths.out;
  const changes = [
    [{ corpus: 'elsewhere' }, /corpus/i],
    [{ author: 'unknown' }, /agent/i],
    [{ author: 'board-reviewer' }, /agent/i],
    [{ author: 'board' }, /agent/i],
    [{ goal: 'ineffective' }, /effective goal/i],
    [{ expectation: { output: 'graph', goal: 'ineffective', test: {
      kind: 'value', measure: 'accepted', unit: 'answer', op: 'eq', target: true,
    } } }, /effective goal/i],
    [{ at: '2026-12-14T01:00:28.9999Z' }, /time/i],
  ];
  for (const [override, error] of changes) {
    fs.writeFileSync(paths.definition, JSON.stringify(exampleDefinition({ at: '2026-12-14T01:00:30.10Z', ...override })));
    await assert.rejects(define({ ...paths, out }), error);
  }
  for (const [override, error] of [
    [{ family: 'different' }, /family/i], [{ goal: 'S2' }, /goal/i],
    [{ at: '2026-12-14T01:00:30.0999Z' }, /time/i],
  ]) {
    fs.writeFileSync(paths.definition, JSON.stringify(exampleDefinition({ at: '2026-12-14T01:00:30.10Z', ...override })));
    await assert.rejects(define({ ...paths, from, out }), error);
  }
  fs.writeFileSync(paths.definition, JSON.stringify(exampleDefinition({ at: '2026-12-14T01:00:30.1Z' })));
  const sameTime = await define({ ...paths, from, out: paths.file('next-time') });
  assert.equal(sameTime.revision, 2);
  assert.equal(fs.existsSync(out), false);
});

test('validates every declaration shape before publishing', () => {
  const definition = exampleDefinition();
  const [criterion] = definition.criteria;
  const value = { kind: 'value', measure: 'errors', unit: 'consumers', op: 'max', target: 0, exposure: true };
  const expect = { output: 'graph', goal: 'I1', test: value };
  const withTest = test => ({ ...definition, criteria: [{ ...criterion, test }] });
  for (const invalid of [
    { ...definition, unexpected: 1 },
    { ...definition, author: ' \n' },
    { ...definition, at: '2026-12-14T01:00:28+00:00' },
    { ...definition, reason: '\ud800' },
    { ...definition, criteria: [] },
    { ...definition, criteria: [criterion, criterion] },
    { ...definition, criteria: [{ ...criterion, required: false }] },
    { ...definition, criteria: [{ ...criterion, extra: 1 }] },
    withTest({ ...value, op: 'ne' }),
    withTest({ ...value, op: 'max', target: '0' }),
    withTest({ ...value, op: 'eq', target: false }),
    withTest({ ...value, target: Infinity }),
    withTest({ ...value, measure: 'judgement/' + 'a'.repeat(64) }),
    withTest({ ...criterion.test, target: 1.01 }),
    withTest({ ...criterion.test, op: 'eq' }),
    withTest({ kind: 'resource', measure: 'cost', unit: 'USD', op: 'eq', target: 0 }),
    withTest({ kind: 'judgement', rubric: 'Look here.', unit: 'verdict', target: 'yes' }),
    withTest({ kind: 'judgement', rubric: 'Look here.', unit: 'verdict', target: true, measure: 'explicit' }),
    { ...definition, expectation: { ...expect, when: { measure: 'errors', unit: 'consumers' } } },
    { ...definition, expectation: { ...expect, when: { measure: 'judgement/prefix', unit: 'consumers' } } },
    { ...definition, expectation: { ...expect, when: { measure: 'mapped', unit: 'available', target: false } } },
    { ...definition, expectation: { ...expect, test: { ...value, kind: 'resource', exposure: undefined } } },
  ]) {
    assert.equal(definitionSchema.safeParse(invalid).success, false, JSON.stringify(invalid));
  }
  for (const target of [true, 'present', 0]) {
    assert.equal(definitionSchema.safeParse(withTest({
      kind: 'value', measure: 'result', unit: 'check', op: 'eq', target,
    })).success, true);
  }
  assert.equal(definitionSchema.parse(withTest({ ...value, target: -0 })).criteria[0].test.target, 0);
  assert.equal(measureOf(value), 'errors');
});

test('validates assessment requests without caller-supplied evidence and results', () => {
  const request = exampleRequest();
  assert.deepEqual(requestSchema.parse(request), request);
  for (const override of [
    { format: 'chthonios-scorecard-request/2' }, { through: 0 }, { through: 1.5 },
    { through: Number.MAX_SAFE_INTEGER + 1 }, { at: '2026-12-14' }, { id: '' },
    { actor: undefined }, { uncertainty: ' ' }, { reason: '\udc00' }, { proposal: false },
    { result: 'success' }, { evidence: [] }, { execution: null },
  ]) {
    assert.equal(requestSchema.safeParse({ ...request, ...override }).success, false, JSON.stringify(override));
  }
});

test('publishes only to fresh destinations disjoint from input files, cards and containing records', async t => {
  const paths = setupScorecard(t);
  await define(paths);
  await assert.rejects(define(paths), /already exists/);
  await assert.rejects(define({ ...paths, out: paths.definition }), /overlaps/);
  await assert.rejects(define({ ...paths, from: paths.out, out: paths.out + '/nested' }), /overlaps/);
  for (const manifest of ['execution.json', 'assessment.json']) {
    const directory = paths.file(manifest + '-directory');
    fs.mkdirSync(directory);
    const review = directory + '/review.jsonl';
    fs.copyFileSync(paths.review, review);
    fs.writeFileSync(directory + '/' + manifest, '{}');
    await assert.rejects(define({ ...paths, review, out: directory + '/nested' }), /overlaps/);
    assert.deepEqual(fs.readdirSync(directory).sort(), [manifest, 'review.jsonl'].sort());

    const alias = directory + '/REVIEW.JSONL';
    if (!fs.existsSync(alias)) fs.renameSync(review, alias);
    await assert.rejects(define({ ...paths, review: alias, out: directory + '/nested' }), /overlaps/);
    assert.equal(fs.existsSync(directory + '/nested'), false);
  }
});
