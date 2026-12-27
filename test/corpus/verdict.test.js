import assert from 'node:assert/strict';
import { test } from 'node:test';
import { personVerdict, recordVerdict } from '../../src/checks/verdict.js';
import { isCurrent, verdictName } from '../../src/checks/work.js';

const source = { namespace: 'h', apiVersion: 'bibo.chthonios.org/v1', kind: 'Manual', name: 'supplier-handbook' };
const prepared = (question, more = {}) => ({ question, text: 'Passage: five days.\nClaim: two days.', statements: [{ name: 's1', revision: '1' }],
  sourceDigest: 'abc', source, context: 'Except in emergencies, suppliers must: notify the Trust within 2 days', ...more });
const versions = { skill: 'task-evidence-check-1', persona: 'checker-1' };
const now = new Date('2026-12-21T10:00:00Z');
const request = (part) => ({ task: 'check', refs: [{ ...source, part }] });
const judged = (verdict, answer, more = {}) => ({ verdict, votes: { [verdict]: 3 }, answer, model: 'm', provider: 'p', ...more });
const record = (question, part, judgement, more) => recordVerdict({ request: request(part), prepared: prepared(question, more), judgement, versions }, now);

test("a claim's Verdict has the shape the vocabulary's example gives", () => {
  const { resource } = record('faithful', 's02-c01', judged('overstated', 'overstated: the passage gives five days\n**Correction:** Suppliers notify within five days.'));
  assert.deepEqual(resource, {
    apiVersion: 'eval.chthonios.org/v1',
    kind: 'Verdict',
    metadata: { namespace: 'h', name: 'faithful-supplier-handbook-s02-c01' },
    spec: {
      rdfs: { comment: { value: 'overstated: the passage gives five days\n**Correction:** Suppliers notify within five days.', language: 'en' } },
      eval: {
        question: 'faithful', claim: 's02-c01', inSource: source, sourceDigest: 'abc', revisions: '[{"name":"s1","revision":"1"}]',
        judgedText: prepared('faithful').text, answer: 'overstated', votes: '{"overstated":3}', correction: 'Suppliers notify within five days.',
        judgedBy: 'agents-server', judgeModel: 'm', judgeProvider: 'p', skillVersion: 'task-evidence-check-1', personaVersion: 'checker-1',
      },
      prov: { generatedAtTime: '2026-12-21T10:00:00.000Z' },
    },
  });
});

test("a unit's Verdict keeps the omissions whose words are in the unit, whatever their case and spacing", () => {
  const { resource } = record('complete', 'u2-cfa2', judged('incomplete',
    'incomplete: x.\n- exception | "except  in EMERGENCIES" | add the exception\n- date | "within 9 weeks" | invented\n- colour | "Trust" | no such kind'));
  assert.equal(resource.metadata.name, 'complete-supplier-handbook-u2-cfa2');
  assert.deepEqual([resource.spec.eval.question, resource.spec.eval.unit, resource.spec.eval.claim], ['complete', 'u2-cfa2', undefined]);
  assert.deepEqual(JSON.parse(resource.spec.eval.omissions), [{ kind: 'exception', words: 'except  in EMERGENCIES', add: 'add the exception' }]);
});

test('an incomplete answer with no real omission is refused', () => {
  assert.deepEqual(record('complete', 'u1', judged('incomplete', 'incomplete: x.\n- date | "within 9 weeks" | invented')), { refused: 'No omission found in the unit' });
});

test('an accepted or unsure verdict carries neither a correction nor omissions', () => {
  for (const verdict of ['entailed', 'unsure']) assert.equal(record('faithful', 'c1', judged(verdict, verdict + ': y.\nCorrection: x')).resource.spec.eval.correction, undefined);
  for (const verdict of ['complete', 'unsure']) assert.equal(record('complete', 'u1', judged(verdict, verdict + ': y.')).resource.spec.eval.omissions, undefined);
});

test('a request without a part, a judgement without a verdict, or an input nobody wrote out is an error', () => {
  assert.throws(() => record('faithful', undefined, judged('entailed', 'entailed: y')), /part/);
  assert.throws(() => record('faithful', 'c1', { answer: 'a', model: 'm', provider: 'p' }), /verdict/);
  assert.throws(() => record(undefined, 'c1', judged('entailed', 'a')), /write_claim or write_unit/);
});

test("a person's verdict passes the item as it is now", () => {
  const member = { ...source };
  for (const [question, id, answer] of [['faithful', 's02-c01', 'entailed'], ['complete', 'u2-cfa2', 'complete']]) {
    const written = prepared(question);
    const { resource } = personVerdict({ member, question, id, written, reason: 'The passage does say two days.' }, now);
    assert.deepEqual(resource, {
      apiVersion: 'eval.chthonios.org/v1',
      kind: 'Verdict',
      metadata: { namespace: 'h', name: verdictName(question, member.name, id) },
      spec: {
        rdfs: { comment: { value: 'The passage does say two days.', language: 'en' } },
        eval: {
          question, [question === 'faithful' ? 'claim' : 'unit']: id, inSource: source, sourceDigest: 'abc',
          revisions: '[{"name":"s1","revision":"1"}]', judgedText: written.text, answer, judgedBy: 'person',
        },
        prov: { generatedAtTime: '2026-12-21T10:00:00.000Z' },
      },
    });
    assert.ok(isCurrent(resource, written));
  }
});
