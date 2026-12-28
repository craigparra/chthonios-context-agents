import test from 'node:test';
import assert from 'node:assert/strict';
import { readSnapshot } from '../../src/checks/snapshot.js';
import { readAnswer } from '../../src/update/answer.js';
import { termsToRead } from '../../src/update/brief.js';
import { planUpdate } from '../../src/update/plan.js';
import { damaged, random } from './damage.js';
import * as essay from './essay.js';
import { handbookReader, load, member, ns } from '../corpus/handbook.js';

const s = await readSnapshot(handbookReader(), ns);
const source = Buffer.from(s.members[0].source.replace('notify the Trust within 2 days; retain records for 7 years;', 'notify the Trust within 3 days; retain records for 8 years;'));
const [segment] = planUpdate({ snapshot: s, member, bytes: source }).segments;
const [A, B] = segment.units;
const records = load('records.json');
const terms = termsToRead(s).map((r) => records[[r.apiVersion, r.namespace, r.kind, r.name].join('/')]).filter(Boolean);
const LEAD = 'u5-fe1a';
const own = (kind, name, group = 'skos') => ({ apiVersion: `${group}.chthonios.org/v1`, namespace: ns, kind, name });

const st = (subject, predicate, object) => ({ subject, predicate, object });
const claimA = (over = {}) => ({ unit: A, context: [LEAD], evidence: 'notify the Trust within 3 days', statements: [
  st('provision-notify-trust', 'bearer', 'supplier'),
  st('provision-notify-trust', 'timeLimit', { value: 'P3D', datatype: 'xsd:duration' })], ...over });
const skipB = { unit: B, reason: 'says nothing new' };
const answer = (over = {}) => ({ claims: [claimA()], things: [], skipped: [skipB], gaps: [], ...over });
const read = (a) => readAnswer(typeof a === 'string' ? a : JSON.stringify(a), { snapshot: s, source, terms, ...segment });
// One claim with a fault: nothing of it is kept, and its unit is a gap that says why.
function refused(claim, why, more = {}) {
  const r = read(answer({ claims: [claim], ...more }));
  assert.deepEqual(r.claims, []);
  assert.deepEqual(r.things, []);
  assert.deepEqual(r.gaps.map((g) => g.unit), [A]);
  assert.match(r.gaps[0].reason, why);
  assert.ok(r.problems.some((p) => p.unit === A && why.test(p.reason)));
  assert.ok(!('unreadable' in r)); // only an answer that can't be read at all has that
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
  refused(claimA({ evidence: 'notify the Trust within 2 days' }), /evidence .*isn't in the unit/);
  refused(claimA({ evidence: 'Notify the Trust' }), /evidence .*isn't in the unit/);
  refused(claimA({ evidence: 'notify the Tru' }), /evidence .*isn't in the unit/); // a part of a word
  refused(claimA({ evidence: 'otify the Trust' }), /evidence .*isn't in the unit/);
  refused(claimA({ evidence: '  ' }), /evidence .*isn't in the unit/);
  refused(claimA({ evidence: undefined }), /evidence .*isn't in the unit/);
  refused(claimA({ evidence: 'retain records for 8 years' }), /evidence .*isn't in the unit/); // another unit's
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
  const r = read(answer({ things: [{ id: 7, kind, label: 'one' }, { kind, label: 'two' }] }));
  assert.equal(r.problems.length, 2);
  for (const p of r.problems) assert.match(p.reason, /ID.*isn't text/);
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
  const turned = claimA({ statements: [...claimA().statements].reverse() });
  assert.equal(read(answer({ claims: [claimA(), turned] })).claims.length, 1);
});

test('a claim of thousands of Statements is read quickly', () => {
  const statements = Array.from({ length: 8000 }, (_, i) => st('provision-notify-trust', 'timeLimit', { value: `P${i % 7999}D`, datatype: 'xsd:duration' }));
  const from = performance.now();
  assert.equal(read(answer({ claims: [claimA({ statements })] })).claims[0].statements.length, 7999);
  assert.ok(performance.now() - from < 2000);
});

test('a denial names the predicate it denies', () => {
  const things = [{ id: 'trust-not-covers', kind: 'owl.chthonios.org/v1/NegativePropertyAssertion', label: 'the Trust does not cover it' }];
  const r = read(answer({ claims: [withStatement('trust-not-covers', 'owl:assertionProperty', 'covers')], things }));
  assert.deepEqual(r.claims[0].statements[2].object, own('ObjectProperty', 'covers', 'owl'));
  refused(withStatement('provision-notify-trust', 'bearer', 'covers'), /thing "covers"/);
});

// An answer with one claim on the one passage of a source of its own.
function quoting(text, evidence) {
  const next = Buffer.from(s.members[0].source.replace('notify the Trust within 2 days', () => text));
  const [g] = planUpdate({ snapshot: s, member, bytes: next }).segments;
  const a = { claims: [{ unit: g.units[0], evidence, statements: claimA().statements }] };
  return readAnswer(JSON.stringify(a), { snapshot: s, source: next, ...g }).claims.length === 1;
}

test('evidence doesn\'t cut a number or a letter', () => {
  for (const [text, part, whole] of [
    ['pay £1,000 at once', 'pay £1', 'pay £1,000'], ['pay £1,000 at once', 'pay £1,', 'at once'], ['pay £1,000 at once', '000 at once', '£1,000 at once'],
    ['reply in 3.5 days', '3', '3.5'], ['reply in 3.5 days', '5 days', '3.5 days'], ['be in at 10:30 daily', 'at 10', 'at 10:30'],
    ['use form 7/12 only', 'form 7', 'form 7/12'], ['reply in 3-5 days', '5 days', '3-5 days'], ['keep it at -3 degrees', '3 degrees', '-3 degrees'],
    ['keep it at \u22123 degrees', '3 degrees', '\u22123 degrees'], ['go to the cafe\u0301 daily', 'the cafe', 'the cafe\u0301'],
  ]) {
    assert.equal(quoting(text, part), false, `${part} of ${text}`);
    assert.equal(quoting(text, whole), true, `${whole} of ${text}`);
  }
  assert.equal(quoting('pay it in 2024, or in 2025', 'in 2024'), true);
  // After a letter a hyphen joins words, and is no sign.
  assert.equal(quoting('pay it from the mid-2024 budget', '2024 budget'), true);
  assert.equal(quoting('keep it at (-3) degrees', '3) degrees'), false);
});

test('evidence that is refused is quoted, cut short', () => {
  const { gaps } = refused(claimA({ evidence: `notify nobody ${'x'.repeat(500)}` }), /evidence "notify nobody x+\.\.\."/);
  assert.ok(gaps[0].reason.length < 150);
});

test('a denial never names a thing that only shares a predicate\'s name', () => {
  const x = { ...s, statements: s.statements.map((y) => (y.object.name === 'waiver' ? { ...y, object: { ...y.object, name: 'covers' } } : y)) };
  const things = [{ id: 'no-cover', kind: 'owl.chthonios.org/v1/NegativePropertyAssertion', label: 'no cover' }];
  const deny = (object) => readAnswer(JSON.stringify(answer({ claims: [withStatement('no-cover', 'owl:assertionProperty', object)], things })), { snapshot: x, source, ...segment });
  assert.deepEqual(deny('ObjectProperty/covers').claims[0].statements[2].object, own('ObjectProperty', 'covers', 'owl'));
  for (const id of ['covers', 'Concept/covers', 'supplier', 'no-cover']) {
    assert.deepEqual(deny(id).claims, [], id);
    assert.match(deny(id).gaps[0].reason, /takes a predicate/);
  }
});

test('a kind that a predicate was never used with is a problem, unless its definition allows it', () => {
  const kept = (claim, more) => { const r = read(answer({ claims: [claim], ...more })); assert.equal(r.claims.length, 1); assert.deepEqual(r.gaps, []); return r.problems; };
  // The domain of bearer is Provision, which a Membership isn't.
  const [p, ...rest] = kept(withStatement('membership-osei-audit-chair', 'bearer', 'supplier'));
  assert.deepEqual([p.unit, rest], [A, []]);
  assert.match(p.reason, /bearer.*Membership/);
  assert.match(kept(withStatement('provision-notify-trust', 'covers', 'tom-reed'))[0].reason, /covers.*Thing/);
  // bearer has no range, so its definition allows any object.
  assert.deepEqual(kept(withStatement('provision-notify-trust', 'bearer', 'membership-osei-audit-chair')), []);
  // A new thing is what the answer says it is.
  const things = [{ id: 'rule', kind: 'prov.chthonios.org/v1/Activity', label: 'a rule' }];
  assert.deepEqual(kept(claimA({ statements: [st('rule', 'rdf:type', 'Provision'), st('rule', 'bearer', 'supplier')] }), { things }), []);
  // Without the definition nothing allows it.
  const r = readAnswer(JSON.stringify(answer({ claims: [withStatement('provision-notify-trust', 'bearer', 'membership-osei-audit-chair')] })), { snapshot: s, source, ...segment });
  assert.match(r.problems[0].reason, /bearer.*Membership/);
});

test('a plain literal is trimmed', () => {
  assert.deepEqual(read(answer({ claims: [withStatement('supplier-handbook-2023', 'bibo:edition', { value: ' 2023 ' })] })).claims[0].statements[2].object, { value: '2023' });
});

test('an xsd datatype is checked, or refused when nothing here can check it', () => {
  const typed = (datatype, value) => {
    const x = { ...s, statements: s.statements.map((y) => (y.name === 'supplier-handbook-2023-bibo-edition' ? { ...y, object: { value: 'x', datatype } } : y)) };
    const r = readAnswer(JSON.stringify(answer({ claims: [withStatement('supplier-handbook-2023', 'bibo:edition', { value, datatype })] })), { snapshot: x, source, ...segment });
    assert.ok(r.claims.length || !value || /xsd:|XMLSchema#/.test(r.gaps[0].reason));
    return r.claims.length === 1;
  };
  for (const [type, good, bad] of [
    ['xsd:int', '-2147483648', '2147483648'], ['xsd:short', '32767', '32768'], ['xsd:byte', '-128', '-129'], ['xsd:long', '9223372036854775807', '9223372036854775808'],
    ['xsd:unsignedByte', '255', '256'], ['xsd:unsignedShort', '0', '-1'], ['xsd:unsignedInt', '4294967295', '4294967296'], ['xsd:unsignedLong', '18446744073709551615', '18446744073709551616'],
    ['xsd:nonNegativeInteger', '0', '-1'], ['xsd:positiveInteger', '1', '0'], ['xsd:nonPositiveInteger', '-1', '1'], ['xsd:negativeInteger', '-1', '0'],
    ['xsd:string', 'any thing', ''], ['xsd:token', 'a b', 'a  b'], ['xsd:language', 'en-GB', 'e n'], ['xsd:hexBinary', '0aFF', '0a1'],
    ['xsd:dateTimeStamp', '2024-01-02T03:04:05Z', '2024-01-02T03:04:05'], ['xsd:date', '2024-02-29', '2023-02-29'], ['xsd:boolean', 'true', 'yes'],
    ['xsd:yearMonthDuration', 'P1Y', 'P1D'], ['xsd:dayTimeDuration', 'P1D', 'P1Y'], ['xsd:Name', 'a:b', '1a'], ['xsd:NCName', 'ab', 'a:b'], ['xsd:NMTOKEN', '1a', 'a b'],
    ['xsd:gMonthDay', '--02-29', '--02-30'], ['xsd:gMonthDay', '--04-30Z', '--04-31Z'],
    ['http://www.w3.org/2001/XMLSchema#int', '7', 'seven'],
  ]) {
    assert.equal(typed(type, good), true, `${type} ${good}`);
    assert.equal(typed(type, bad), false, `${type} ${bad}`);
  }
  assert.equal(typed('xsd:pattern', 'x'), false);
  assert.equal(typed('other:thing', 'x'), true);
});

test('context is among the units shown, and holds the unit\'s own lead-ins', () => {
  refused(claimA({ context: ['u3-0994'] }), /context/);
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
    [text.replace('"things"', '"claims":[],"things"'), /repeats/], [text.replace('"predicate"', '"obj\\u0065ct":"x","predicate"'), /repeats/],
    [`{"claims": ${'['.repeat(8000)}${']'.repeat(8000)}}`, /nested/], [`{"claims": [${'{"a":'.repeat(8000)}1${'}'.repeat(8000)}]}`, /nested/],
    [`${text}${' '.repeat(2 ** 20)}`, /too long/],
    [text.slice(0, -5), /cut off/], [text.replace(':', ' '), /no JSON/], ['{"claims": [,]}', /can't be read/],
    [`${text}\n${JSON.stringify(answer({ claims: [] }))}`, /several/]]) {
    const r = readAnswer(a, { snapshot: s, source, ...segment });
    assert.deepEqual([r.claims, r.skipped, r.things], [[], [], []], String(a));
    assert.deepEqual(r.gaps.map((g) => g.unit), segment.units);
    for (const g of r.gaps) assert.match(g.reason, why);
    assert.equal(r.problems.length, 1);
    assert.equal(r.unreadable, true, String(a).slice(0, 80));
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

// The answer to a change of the essay's last sentence: one claim on it, with a node of its own.
const st3 = (subject, predicate, object) => ({ subject, predicate, object });
const KIND = 'owl.chthonios.org/v1/Thing';
function viewed(statements, { to = 'Shops could hurt readers.', cite = ['By Jo Smith.'], from = essay.essay(), things = [], context } = {}) {
  const { source: next, segment: g, byText } = essay.changed(from, to);
  const a = { claims: [{ unit: g.units[0], evidence: to.replace(/\.$/, ''), context: context ?? cite.map(byText), statements }], things: [{ id: 'node', kind: KIND, label: 'it' }, ...things] };
  return { ...readAnswer(JSON.stringify(a), { snapshot: from, source: next, ...g }), byText };
}
const said = [st3('node', 'rdf:type', 'rdf:Statement'), st3('node', 'rdf:subject', 'shops'), st3('node', 'rdf:predicate', 'hurts'), st3('node', 'rdf:object', 'readers')];
const byJo = st3('node', 'dcterms:creator', 'jo-smith');
const denied = [st3('node', 'rdf:type', 'owl:NegativePropertyAssertion'), st3('node', 'owl:sourceIndividual', 'shops'), st3('node', 'owl:assertionProperty', 'hurts'), st3('node', 'owl:targetIndividual', 'readers')];
const why = (r) => { assert.deepEqual(r.claims, []); return r.gaps[0].reason; };

test('a view has its holder, and a fact, a denied fact or a rule has none', () => {
  const r = viewed([...said, byJo]);
  assert.deepEqual([r.gaps, r.problems], [[], []]);
  assert.deepEqual(r.claims[0].holder, essay.ref('jo-smith'));
  assert.deepEqual(r.claims[0].context, [r.byText('By Jo Smith.')]);
  assert.deepEqual(r.claims[0].statements.map((x) => `${x.predicate.namespace}:${x.predicate.name}`), ['rdf:type', 'rdf:subject', 'rdf:predicate', 'rdf:object', 'dcterms:creator']);
  assert.deepEqual(viewed([...denied, byJo]).claims[0].holder, essay.ref('jo-smith'));
  for (const own of [denied, [...said, st3('node', 'dcterms:type', 'bcp14:SHOULD_NOT')], [st3('shops', 'hurts', 'readers')], [st3('law', 'dcterms:creator', 'jo-smith')]]) {
    const { claims, gaps } = viewed(own, { cite: [] });
    assert.deepEqual(gaps, []);
    assert.ok(!('holder' in claims[0]));
  }
  const fresh = viewed([...said, st3('node', 'dcterms:creator', 'ann-lee')], { to: 'Ann Lee said shops hurt readers.', cite: [], things: [{ id: 'ann-lee', kind: KIND, label: 'Ann Lee' }] });
  assert.deepEqual(fresh.claims[0].holder, essay.ref('ann-lee'));
});

test('a view cites the unit that names its holder, unless its own does', () => {
  assert.match(why(viewed([...said, byJo], { cite: [] })), /the view of "jo-smith", and no passage that it cites names them/);
  assert.match(why(viewed([...said, byJo], { cite: ['Who pays for books'] })), /no passage that it cites names them/);
  assert.equal(viewed([...said, byJo], { cite: [], to: 'Jo Smith says shops hurt readers.' }).claims.length, 1);
  // The title names an author who is known by nothing else.
  const author = [{ id: 'author-of-essay', kind: KIND, label: 'the author of Who pays for books' }];
  const by = st3('node', 'dcterms:creator', 'author-of-essay');
  assert.equal(viewed([...said, by], { cite: ['Who pays for books'], things: author }).claims.length, 1);
  assert.match(why(viewed([...said, by], { cite: ['The trade'], things: author })), /isn't a unit it was shown|no passage that it cites names them/);
  // What an earlier view of a holder cites names them, though not by the label.
  const from = essay.essay();
  for (const x of from.statements) if (x.object.name === 'jo-smith') x.object = essay.ref('the-writer');
  assert.equal(viewed([...said, st3('node', 'dcterms:creator', 'the-writer')], { from }).claims.length, 1);
  // Only the title does that for "the author of".
  assert.match(why(viewed([...said, st3('node', 'dcterms:creator', 'trader')], { cite: ['The trade'], things: [{ id: 'trader', kind: KIND, label: 'the trade author' }] })), /no passage that it cites names them/);
});

test('the title, the first unit and a holder\'s unit can be cited, and no other', () => {
  assert.equal(viewed([st3('shops', 'hurts', 'readers')], { cite: ['Who pays for books', 'By Jo Smith.', 'The trade'] }).claims.length, 1);
  assert.match(why(viewed([st3('shops', 'hurts', 'readers')], { cite: ['Far away.'], from: essay.essay({ source: `${essay.SOURCE}\n## Elsewhere\n\nFar away.\n` }) })), /isn't a unit it was shown/);
});

test('a view or a rule with "not" that the answer itself gives as a bare triple', () => {
  assert.match(why(viewed([...said, byJo, st3('shops', 'hurts', 'readers')])), /plain/);
  assert.match(why(viewed([...denied, st3('shops', 'hurts', 'readers')])), /plain/);
  // A strength with "not" on a Statement, which would leave the Statement saying the opposite.
  const from = essay.essay({ more: [[essay.ref('fact-0', 'context.chthonios.org/v1/Statement'), essay.ref('dcterms:type'), essay.ref('bcp14:MUST')]] });
  for (const strength of ['MUST_NOT', 'SHOULD_NOT', 'SHOULD', 'MAY']) assert.match(why(viewed([st3('fact-0', 'dcterms:type', `bcp14:${strength}`)], { from })), /plain Statement.*use a node/);
  // One without goes on the claim's own Statement, not on one of the earlier version.
  assert.match(why(viewed([st3('fact-0', 'dcterms:type', 'bcp14:MUST')], { from })), /earlier Statement.*"strength"/);
  // The handbook's own rules are nodes of another form, and stay as they are.
  assert.equal(read(answer({ claims: [withStatement('provision-no-subcontracting', 'dcterms:type', 'bcp14:MUST_NOT')] })).claims.length, 1);
});

const plain = { ...st3('shops', 'hurts', 'readers') };
const strong = (strength, options) => viewed([{ ...plain, strength }], { cite: [], ...options });
const withNotRequired = () => essay.essay({ more: [[essay.ref('view-jo-smith-law-hurts-readers'), essay.ref('dcterms:type'), essay.ref('exempt', essay.CONCEPT)]], labels: { 'jo-smith': ['Jo Smith'], exempt: ['not required'] } });

test('a Statement has a strength, as a whole reference', () => {
  for (const [id, name] of [['bcp14:MUST', 'MUST'], ['BCP14:must', 'MUST']]) {
    const r = strong(id);
    assert.deepEqual(r.gaps, []);
    assert.deepEqual(r.claims[0].statements, [{ subject: essay.ref('shops', essay.CONCEPT), predicate: essay.property('hurts'), object: essay.ref('readers', essay.CONCEPT), strength: essay.ref(`bcp14:${name}`) }]);
  }
  assert.ok(!('strength' in viewed([plain], { cite: [] }).claims[0].statements[0]));
});

test('any strength but MUST needs a node', () => {
  for (const id of ['bcp14:MUST_NOT', 'bcp14:SHOULD_NOT']) assert.match(why(strong(id)), /"bcp14:\w+_NOT".*use a node/);
  for (const id of ['bcp14:SHOULD', 'bcp14:MAY', 'bcp14:may']) assert.match(why(strong(id)), /"bcp14:\w+".*only MUST.*use a node/);
  assert.match(why(strong('exempt', { from: withNotRequired() })), /"exempt".*use a node/);
});

test('any other strength is refused', () => {
  for (const id of ['MUST', 'must', 'bcp14:SHALL', 'readers', 'exempt', 'rdf:Statement', '', null, 5, ['bcp14:MUST'], { value: 'bcp14:MUST' }]) assert.match(why(strong(id)), /isn't a strength/, JSON.stringify(id));
  assert.match(why(strong('node')), /isn't a strength/);
});

test('a node has its strength in a Statement of its own', () => {
  const [type, ...others] = said;
  assert.match(why(viewed([{ ...type, strength: 'bcp14:MUST' }, ...others, byJo])), /node.*dcterms:type/);
  assert.match(why(viewed([...said, { ...byJo, strength: 'bcp14:MUST' }])), /node.*dcterms:type/);
  assert.match(why(viewed([...said, byJo, { ...plain, strength: 'bcp14:MUST' }])), /plain/);
});

test('one Statement can\'t have two strengths, or have one and not', () => {
  const must = { ...plain, strength: 'bcp14:MUST' };
  assert.match(why(viewed([must, plain])), /twice.*strength/);
  assert.match(why(viewed([must, { ...plain, strength: 'bcp14:MAY' }])), /use a node/);
  assert.equal(viewed([must, must]).claims[0].statements.length, 1);
});

test('a node with no holder and no strength is refused, and so is a view of two holders', () => {
  assert.match(why(viewed(said)), /neither a holder nor a strength/);
  assert.match(why(viewed([...said, byJo, st3('node', 'dcterms:creator', 'shops')])), /several holders/);
});

test('what a node says is what its predicate takes', () => {
  const sold = (object, what = 'rdf:object') => [st3('node', 'rdf:type', 'rdf:Statement'), st3('node', 'rdf:subject', 'shops'), st3('node', 'rdf:predicate', 'sold'), st3('node', what, object), byJo];
  assert.deepEqual(viewed(sold({ value: '50', datatype: 'xsd:integer' })).claims[0].statements[3].object, { value: '50', datatype: 'xsd:integer' });
  assert.match(why(viewed(sold({ value: 'many' }))), /literal/);
  assert.match(why(viewed(sold('readers'))), /takes a literal/);
  assert.match(why(viewed([...said.slice(0, 3), st3('node', 'rdf:object', { value: '5', datatype: 'xsd:integer' }), byJo])), /takes no literal/);
  assert.match(why(viewed([...said.slice(0, 2), st3('node', 'rdf:predicate', 'readers'), byJo])), /takes a predicate/);
  assert.match(why(viewed([...denied.slice(0, 3), st3('node', 'owl:targetValue', 'readers')])), /owl:targetValue takes a literal/);
  assert.match(why(viewed([denied[0], denied[1], st3('node', 'owl:assertionProperty', 'sold'), st3('node', 'owl:targetIndividual', { value: '50', datatype: 'xsd:integer' })])), /owl:targetIndividual takes no literal/);
  // Each node goes by its own predicate.
  const other = [st3('other', 'rdf:type', 'rdf:Statement'), st3('other', 'rdf:subject', 'shops'), st3('other', 'rdf:predicate', 'sold'), st3('other', 'rdf:object', { value: '5', datatype: 'xsd:integer' }), st3('other', 'dcterms:creator', 'jo-smith')];
  assert.equal(viewed([...other, ...said, byJo], { things: [{ id: 'other', kind: KIND, label: 'that' }] }).claims.length, 1);
  const kind = (object) => viewed([said[0], said[1], st3('node', 'rdf:predicate', 'rdf:type'), st3('node', 'rdf:object', object), byJo]);
  assert.match(why(kind('readers')), /class/);
  assert.equal(kind('rdf:Statement').claims.length, 1);
  // A judgement: the predicate is a type, and the object a concept in the passage's words.
  const wrong = viewed([said[0], said[1], st3('node', 'rdf:predicate', 'dcterms:type'), st3('node', 'rdf:object', 'wrong'), byJo], { things: [{ id: 'wrong', kind: essay.CONCEPT, label: 'wrong' }] });
  assert.deepEqual([wrong.claims.length, wrong.problems], [1, []]);
});

test('no damage to an answer makes it throw, or loses a unit', () => {
  const things = [{ id: 'auditor', kind: 'skos.chthonios.org/v1/Concept', label: 'the auditor' }];
  const good = [answer(), answer({ claims: [withStatement('provision-notify-trust', 'addressee', 'auditor'), { ...claimA(), unit: B, evidence: 'retain records' }], things, skipped: [] }),
    answer({ claims: [], gaps: [{ unit: A, reason: 'needs a term' }] })];
  const signed = essay.essay();
  const { source: after, segment: g, byText } = essay.changed(signed, 'Shops could hurt readers. Shops close.');
  const view = { unit: g.units[0], evidence: 'Shops could hurt readers', context: [byText('By Jo Smith.')], statements: [...said, byJo] };
  const node = { id: 'node', kind: KIND, label: 'it' };
  const views = [{ claims: [view], things: [node], skipped: [{ unit: g.units[1], reason: 'x' }], gaps: [] }, { claims: [{ ...view, statements: [...denied, byJo] }], things: [node], skipped: [], gaps: [{ unit: g.units[1], reason: 'y' }] }];
  const next = random(7);
  const cases = [...good.map((a) => [a, segment, { snapshot: s, source, terms, ...segment }]), ...views.map((a) => [a, g, { snapshot: signed, source: after, ...g }])];
  const kept = { claims: 0, gaps: 0, skipped: 0 };
  for (let i = 0; i < Number(process.env.FUZZ ?? 300); i++) {
    const [whole, { units }, from] = cases[i % cases.length];
    const text = damaged(whole, next);
    let r;
    try { r = readAnswer(text, from); } catch (e) { assert.fail(`round ${i} threw ${e.stack}\n${text.slice(0, 2000)}`); }
    const [claimed, gaps, skipped] = [r.claims, r.gaps, r.skipped].map((xs) => xs.map((x) => x.unit));
    for (const u of units) assert.ok([...claimed, ...gaps, ...skipped].includes(u), `round ${i} lost ${u}\n${text}`);
    assert.ok([...claimed, ...gaps, ...skipped].every((u) => units.includes(u)));
    assert.ok(skipped.every((u) => !gaps.includes(u) && !claimed.includes(u)));
    assert.ok([...r.gaps, ...r.skipped, ...r.problems].every((x) => typeof x.reason === 'string' && x.reason));
    for (const k of Object.keys(kept)) kept[k] += r[k].length;
  }
  assert.ok(Object.values(kept).every((n) => n > 10), JSON.stringify(kept)); // the damage leaves some answers whole
});

test('a fact, a plain "must", a ban and an opinion, each stored as the brief says', () => {
  const { from, source: next, segment: g, good } = essay.rules();
  const r = readAnswer(JSON.stringify(good), { snapshot: from, source: next, ...g });
  assert.deepEqual([r.gaps, r.problems, r.skipped], [[], [], []]);
  assert.deepEqual(r.claims.map((c) => [c.statements.length, c.holder?.name]), [[1, undefined], [1, undefined], [5, undefined], [5, 'jo-smith']]);
  assert.deepEqual(r.claims.map((c) => c.statements.map((x) => x.strength?.name).filter(Boolean)), [[], ['MUST'], [], []]);
});

test('a passage of the same section, and one that an earlier claim cited, can be cited', () => {
  const source = `${essay.SOURCE}\n## Elsewhere\n\nFar away.\n`;
  const cite = (more) => {
    const from = essay.essay({ source });
    const { source: after, segment, byText } = essay.changed(from, 'Shops could hurt readers.');
    const a = { claims: [{ unit: segment.units[0], evidence: 'Shops could hurt readers', context: [byText('By Jo Smith.'), byText(more)], statements: [...said, byJo] }], things: [{ id: 'node', kind: KIND, label: 'it' }], skipped: [], gaps: [] };
    return (cited) => readAnswer(JSON.stringify(a), { snapshot: from, source: after, ...segment, cited: cited.map((t) => ({ units: [byText(t)] })) }).claims.length;
  };
  assert.equal(cite('The industry sold 40 books.')([]), 1);
  assert.equal(cite('Far away.')([]), 0);
  assert.equal(cite('Far away.')(['Far away.']), 1);
});
