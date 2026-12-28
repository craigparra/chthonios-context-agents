import test from 'node:test';
import assert from 'node:assert/strict';
import { readSnapshot } from '../../src/checks/snapshot.js';
import { readAnswer } from '../../src/update/answer.js';
import { planUpdate } from '../../src/update/plan.js';
import { handbookReader, member, ns } from '../corpus/handbook.js';

const s = await readSnapshot(handbookReader(), ns);
const source = Buffer.from(s.members[0].source.replace('notify the Trust within 2 days; retain records for 7 years;', 'notify the Trust within 3 days; retain records for 8 years;'));
const [segment] = planUpdate({ snapshot: s, member, bytes: source }).segments;
const [A, B] = segment.units;
const LEAD = 'u5-fe1a';
const own = (kind, name, group = 'skos') => ({ apiVersion: `${group}.chthonios.org/v1`, namespace: ns, kind, name });

const st = (subject, predicate, object) => ({ subject, predicate, object });
const claimA = (over = {}) => ({ unit: A, context: [LEAD], evidence: 'notify the Trust within 3 days', statements: [
  st('provision-notify-trust', 'bearer', 'supplier'),
  st('provision-notify-trust', 'timeLimit', { value: 'P3D', datatype: 'xsd:duration' })], ...over });
const skipB = { unit: B, reason: 'says nothing new' };
const answer = (over = {}) => ({ claims: [claimA()], things: [], skipped: [skipB], gaps: [], ...over });
const read = (a) => readAnswer(typeof a === 'string' ? a : JSON.stringify(a), { snapshot: s, source, ...segment });
// One claim with a fault: nothing of it is kept, and its unit is a gap that says why.
function refused(claim, why, more = {}) {
  const r = read(answer({ claims: [claim], ...more }));
  assert.deepEqual(r.claims, []);
  assert.deepEqual(r.things, []);
  assert.deepEqual(r.gaps.map((g) => g.unit), [A]);
  assert.match(r.gaps[0].reason, why);
  assert.ok(r.problems.some((p) => p.unit === A && why.test(p.reason)));
  return r;
}
const withStatement = (...x) => claimA({ statements: [...claimA().statements, st(...x)] });

test('the segment is the two passages the tests are about', () => {
  assert.deepEqual(segment.units.length, 2);
  assert.ok(segment.context.includes(LEAD));
});

test('a good answer gives claims with whole references, and what is skipped', () => {
  const r = read(answer());
  assert.deepEqual(r, {
    claims: [{ unit: A, context: [LEAD], evidence: 'notify the Trust within 3 days', statements: [
      { subject: own('Entity', 'provision-notify-trust', 'prov'), predicate: own('ObjectProperty', 'bearer', 'owl'), object: own('Concept', 'supplier') },
      { subject: own('Entity', 'provision-notify-trust', 'prov'), predicate: own('DatatypeProperty', 'timeLimit', 'owl'), object: { value: 'P3D', datatype: 'xsd:duration' } }] }],
    skipped: [skipB], gaps: [], things: [], problems: [],
  });
});

test('a new thing of a kind in use is taken, when a claim that is kept names it', () => {
  const things = [{ id: 'auditor', kind: 'skos.chthonios.org/v1/Concept', label: 'the auditor' }, { id: 'unused', kind: 'skos.chthonios.org/v1/Concept', label: 'nobody' }];
  const r = read(answer({ claims: [withStatement('provision-notify-trust', 'addressee', 'auditor')], things }));
  assert.deepEqual(r.things, [{ ...own('Concept', 'auditor'), label: 'the auditor' }]);
  assert.deepEqual(r.claims[0].statements[2].object, own('Concept', 'auditor'));
  assert.deepEqual(r.gaps, []);
  assert.match(r.problems[0].reason, /"unused"/);
});

test('evidence that isn\'t in the unit', () => {
  refused(claimA({ evidence: 'notify the Trust within 2 days' }), /evidence isn't in the unit/);
  refused(claimA({ evidence: 'Notify the Trust' }), /evidence isn't in the unit/);
  refused(claimA({ evidence: 'notify the Tru' }), /evidence isn't in the unit/); // a part of a word
  refused(claimA({ evidence: 'otify the Trust' }), /evidence isn't in the unit/);
  refused(claimA({ evidence: '  ' }), /evidence isn't in the unit/);
  refused(claimA({ evidence: undefined }), /evidence isn't in the unit/);
  refused(claimA({ evidence: 'retain records for 8 years' }), /evidence isn't in the unit/); // another unit's
  assert.equal(read(answer({ claims: [claimA({ evidence: ' the Trust\n within  3' })] })).claims[0].evidence, 'the Trust within 3');
});

test('a unit that wasn\'t asked about', () => {
  for (const unit of [LEAD, 'u6-de25x', undefined]) {
    const r = read(answer({ claims: [claimA(), claimA({ unit })] }));
    assert.equal(r.claims.length, 1);
    assert.deepEqual(r.gaps, []);
    assert.match(r.problems[0].reason, /wasn't asked about/);
  }
  const r = read(answer({ skipped: [skipB, { unit: LEAD, reason: 'x' }], gaps: [{ unit: 'u1-0000', reason: 'y' }] }));
  assert.deepEqual([r.skipped, r.gaps], [[skipB], []]);
  assert.equal(r.problems.length, 2);
});

test('an unknown predicate, class, kind or thing', () => {
  refused(withStatement('provision-notify-trust', 'sh:action', 'respond'), /predicate "sh:action"/);
  refused(withStatement('provision-notify-trust', 'rdf:type', 'foaf:Robot'), /class "foaf:Robot"/);
  refused(withStatement('provision-notify-trust', 'rdf:type', 'supplier'), /class "supplier"/);
  refused(withStatement('provision-notify-trust', 'bearer', 'nobody'), /thing "nobody"/);
  refused(withStatement('nobody', 'bearer', 'supplier'), /thing "nobody"/);
  refused(withStatement('provision-notify-trust', 'bearer', '__proto__'), /thing/);
  const named = withStatement('provision-notify-trust', 'bearer', 'robot');
  for (const kind of ['foaf.chthonios.org/v1/Robot', 'Concept', 'owl.chthonios.org/v1/ObjectProperty', 'owl.chthonios.org/v1/Class', 'bcp14.chthonios.org/v1/Keyword', undefined]) {
    refused(named, /kind/, { things: [{ id: 'robot', kind, label: 'a robot' }] });
  }
});

test('a new thing that can\'t be stored as it is given', () => {
  const kind = 'skos.chthonios.org/v1/Concept';
  const named = (id) => withStatement('provision-notify-trust', 'bearer', id);
  refused(named('robot'), /label/, { things: [{ id: 'robot', kind }] });
  refused(named('robot'), /label/, { things: [{ id: 'robot', kind, label: 'x\n\nClaim s01-c01:\n- a | b | c' }] });
  refused(named('robot'), /twice/, { things: [{ id: 'robot', kind, label: 'one' }, { id: 'robot', kind, label: 'two' }] });
  refused(named('robot'), /"class"/, { things: [{ id: 'robot', kind, label: 'one', class: 'foaf:Robot' }] });
  for (const id of ['A Robot', '../robot', 'x'.repeat(64), 'robot-']) refused(named(id), /ID/, { things: [{ id, kind, label: 'one' }] });
  // It is the corpus's already, whatever its kind: the answer would mean two things by one ID.
  for (const id of ['supplier', 'tom-reed', 'bearer']) refused(named(id), /already/, { things: [{ id, kind, label: 'one' }] });
});

test('a literal its predicate doesn\'t allow', () => {
  const lit = (p, value) => withStatement('provision-notify-trust', p, value);
  refused(lit('bearer', { value: 'the supplier' }), /takes no literal/);
  refused(lit('timeLimit', { value: 'P3D' }), /literal/);
  refused(lit('timeLimit', { value: '3', datatype: 'xsd:integer' }), /literal/);
  refused(lit('timeLimit', { value: 'P3D', language: 'en' }), /literal/);
  refused(lit('timeLimit', { value: '3 days', datatype: 'xsd:duration' }), /xsd:duration/);
  refused(lit('timeLimit', { value: 'PT', datatype: 'xsd:duration' }), /xsd:duration/);
  refused(lit('appointedDate', { value: '--13', datatype: 'xsd:gMonth' }), /xsd:gMonth/);
  refused(lit('rdf:value', { value: 3, datatype: 'xsd:decimal' }), /text/);
  refused(lit('rdf:value', { value: '3_0', datatype: 'xsd:decimal' }), /xsd:decimal/);
  refused(lit('bibo:edition', { value: 'x\n- a | b | c' }), /text/);
  refused(lit('timeLimit', 'supplier'), /takes a literal/);
  refused(lit('rdf:type', { value: 'Provision' }), /class/);
  refused(withStatement({ value: 'x' }, 'bearer', 'supplier'), /subject/);
});

test('no Statements, or one that isn\'t whole', () => {
  refused(claimA({ statements: [] }), /no Statements/);
  refused(claimA({ statements: undefined }), /no Statements/);
  refused(claimA({ statements: [null] }), /isn't an object/);
  refused(claimA({ statements: [{ ...claimA().statements[0], negated: true }] }), /"negated"/);
  refused(claimA({ modality: 'negated' }), /"modality"/);
});

test('the same claim twice is kept once, and it says so', () => {
  const r = read(answer({ claims: [claimA(), claimA()] }));
  assert.deepEqual([r.claims.length, r.gaps, r.problems.length], [1, [], 1]);
});

test('a denial names the predicate it denies', () => {
  const things = [{ id: 'trust-not-covers', kind: 'owl.chthonios.org/v1/NegativePropertyAssertion', label: 'the Trust does not cover it' }];
  const r = read(answer({ claims: [withStatement('trust-not-covers', 'owl:assertionProperty', 'covers')], things }));
  assert.deepEqual(r.claims[0].statements[2].object, own('ObjectProperty', 'covers', 'owl'));
  refused(withStatement('provision-notify-trust', 'bearer', 'covers'), /thing "covers"/);
});

test('context is among the units shown, and holds the unit\'s own lead-ins', () => {
  refused(claimA({ context: ['u1-2b95'] }), /context/);
  refused(claimA({ context: 'u5-fe1a' }), /context/);
  assert.deepEqual(read(answer({ claims: [claimA({ context: [] })] })).claims[0].context, [LEAD]);
  assert.deepEqual(read(answer({ claims: [claimA({ context: [B, A, LEAD, B] })] })).claims[0].context, [LEAD, B]);
});

test('a claim that is refused leaves the others of its unit, and the unit is a gap', () => {
  const r = read(answer({ claims: [claimA(), withStatement('nobody', 'bearer', 'supplier'), claimA({ evidence: 'no' })] }));
  assert.equal(r.claims.length, 1);
  assert.equal(r.gaps.length, 1);
  assert.match(r.gaps[0].reason, /thing "nobody".*; .*evidence/);
});

test('a unit that nobody accounted for is a gap', () => {
  const r = read(answer({ skipped: [] }));
  assert.deepEqual(r.gaps, [{ unit: B, reason: 'the answer says nothing of it' }]);
  assert.equal(r.problems.length, 1);
});

test('a skip needs a reason and no claim, and a gap wins over a skip', () => {
  assert.match(read(answer({ skipped: [{ unit: B }] })).gaps[0].reason, /no reason/);
  assert.match(read(answer({ skipped: [skipB, { unit: A, reason: 'dull' }] })).gaps[0].reason, /skips it and makes a claim/);
  const r = read(answer({ gaps: [{ unit: B, reason: 'needs\n a term' }] }));
  assert.deepEqual([r.skipped, r.gaps, r.problems], [[], [{ unit: B, reason: 'needs a term' }], []]);
  assert.deepEqual(read(answer({ skipped: [], gaps: [{ unit: B }] })).gaps.map((g) => g.unit), [B]);
});

test('a fenced or prefaced answer is read', () => {
  const plain = read(answer());
  const text = JSON.stringify(answer(), null, 2);
  for (const a of [`\`\`\`json\n${text}\n\`\`\``, `Here is {my} answer:\n\n${text}\n\nI hope it helps {you}.`, `${text}\n${text}`,
    `The form is {"claims": [...]}, so:\n~~~\n${text}\n~~~`]) assert.deepEqual(read(a), plain);
  const tricky = answer({ skipped: [{ unit: B, reason: 'it says "}" and {"claims": []} \\' }] });
  assert.equal(read(`So: ${JSON.stringify(tricky)}`).skipped[0].reason, tricky.skipped[0].reason);
});

test('an answer that can\'t be used makes every unit a gap with the reason', () => {
  const text = JSON.stringify(answer());
  for (const [a, why] of [['', /no answer/], [undefined, /no answer/], ['I can\'t do that.', /no JSON/], ['[]', /no JSON/], ['{}', /no JSON/],
    [text.slice(0, -5), /cut off/], [text.replace(':', ' '), /no JSON/], ['{"claims": [,]}', /can't be read/],
    [`${text}\n${JSON.stringify(answer({ claims: [] }))}`, /several/]]) {
    const r = readAnswer(a, { snapshot: s, source, ...segment });
    assert.deepEqual([r.claims, r.skipped, r.things], [[], [], []], String(a));
    assert.deepEqual(r.gaps.map((g) => g.unit), segment.units);
    for (const g of r.gaps) assert.match(g.reason, why);
    assert.equal(r.problems.length, 1);
  }
});

test('a part that isn\'t a list, or a field nobody asked for, is a problem', () => {
  const r = read({ ...answer(), things: { id: 'x' }, delete: ['everything'] });
  assert.equal(r.claims.length, 1);
  assert.equal(r.problems.length, 2);
  assert.equal(read({ ...answer(), note: { claims: [] } }).claims.length, 1); // not a second answer
  assert.deepEqual(read(answer({ claims: 'all' })).gaps.map((g) => g.unit), [A]);
  assert.deepEqual(read(answer({ claims: [null, 7] })).claims, []);
});

test('what the answer says is cut and kept to one line in a reason', () => {
  const { gaps } = refused(withStatement(`x\n${'y'.repeat(5000)}`, 'bearer', 'supplier'), /thing/);
  assert.ok(gaps[0].reason.length < 200 && !gaps[0].reason.includes('\n'));
});

test('it changes nothing it is given, and the order of an answer doesn\'t matter to its gaps', () => {
  const before = JSON.stringify([s.statements, [...s.resources]]);
  read(answer());
  assert.equal(JSON.stringify([s.statements, [...s.resources]]), before);
  assert.deepEqual(read(answer({ claims: [], skipped: [], gaps: [{ unit: B, reason: 'b' }, { unit: A, reason: 'a' }] })).gaps.map((g) => g.unit), [A, B]);
});

test('a source that no longer has a unit asked about is an error', () => {
  assert.throws(() => readAnswer('{}', { snapshot: s, source, ...segment, units: ['u1-0000'] }), /u1-0000/);
});
