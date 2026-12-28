import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assemble, heldOnly, linksOf, placeKept, placer, readParts, shortReason, thingsOf, toldIn, wordsAtRisk } from '../../src/update/assemble.js';
import { splitUnits } from '../../src/ledger/units.js';
import { planUpdate } from '../../src/update/plan.js';
import { corpusOf, member, ns, sha } from './helpers.js';

const THING = { apiVersion: 'owl.chthonios.org/v1', kind: 'Thing', namespace: ns };
const said = { apiVersion: 'owl.chthonios.org/v1', kind: 'DatatypeProperty', namespace: ns, name: 'says' };
const graph = { apiVersion: 'prov.chthonios.org/v1', kind: 'Entity', namespace: ns, name: 'g' };
const none = { claims: [], skipped: [], gaps: [], things: [], problems: [] };

// Assembles an update of a corpus. reply(units) gives readAnswer's result for each segment, from the units' texts.
function build(s, source, reply = () => none, { misses = [], verdicts = [], kept = [], stored = new Map(), madeBy, models = [] } = {}) {
  const bytes = Buffer.from(source);
  if (madeBy) s.members[0].ledger.madeBy = madeBy;
  s.members[0].ledger.format = 'chthonios-ledger/1';
  const plan = planUpdate({ snapshot: s, member, bytes, misses, verdicts });
  const text = new Map(splitUnits(source).map((u) => [u.id, u.text]));
  const read = plan.segments.map((g) => ({ ...none, ...reply(g.units.map((id) => ({ id, text: text.get(id) }))) }));
  const raw = s.statements.map((x) => ({ metadata: { name: x.name, namespace: ns, annotations: { 'context.chthonios.org/source': `bibo.chthonios.org/v1/${ns}/DocumentPart/${x.claim}-part` } }, spec: { context: graph } }));
  const out = assemble({ old: heldOnly(s), member, bytes, file: 'essay.new.md', sha256: sha(bytes), plan, read, candidates: thingsOf({ old: s, terms: [], read }), stored, raw, verdicts, kept, models });
  return { ...out, plan, at: (t) => out.ledger.units.find((u) => text.get(u.id) === t) };
}
const claim = (u, name = 'alpha', context = []) => ({ unit: u.id, context, evidence: u.text, statements: [{ subject: { ...THING, name }, predicate: said, object: { value: u.text } }] });
const idOf = (source, text) => splitUnits(source).find((u) => u.text === text).id;
const all = (units) => ({ claims: units.map((u) => claim(u)) });

test('the same input gives the same names, and two claims with one triple have a Statement each', () => {
  const s = corpusOf('Alpha runs.\n', { a: ['Alpha runs.'] });
  const same = ([u]) => ({ claims: [claim(u), { ...claim(u), evidence: 'Beta' }] });
  const [x, y] = [0, 1].map(() => build(s, 'Alpha runs.\n\nBeta runs.\n', same));
  assert.deepEqual(x.statements, y.statements);
  assert.deepEqual(x.ledger, y.ledger);
  assert.equal(new Set(x.statements.map((d) => d.metadata.name)).size, 2);
  for (const d of x.statements) assert.ok(d.metadata.name.length <= 117);
  assert.deepEqual(x.at('Beta runs.').claims, x.statements.map((d) => d.metadata.annotations['context.chthonios.org/claim']));
  assert.match(x.statements[0].metadata.annotations['context.chthonios.org/source'], /DocumentPart\/a-part$/, 'the part of the nearest claim before it');
  assert.deepEqual(x.statements[0].spec.context, graph);
  assert.deepEqual(x.ledger.counts, { structure: 0, claimed: 2, skipped: 0, gap: 0, unexamined: 0 });
  assert.deepEqual(x.ledger.source, { name: 'essay.new.md', sha256: sha('Alpha runs.\n\nBeta runs.\n') });
  assert.equal(linksOf('c-1', x.statements).length, 2);
});

test('a cited unit has the claim that cites it', () => {
  const s = corpusOf('Alpha runs.\n', { a: ['Alpha runs.'] });
  const x = build(s, 'Alpha runs. Beta runs. It stops.\n', ([b, it]) => ({ claims: [claim(b), claim(it, 'beta', [b.id])] }));
  assert.deepEqual(x.at('Beta runs.').citedBy, x.at('It stops.').claims);
});

test('a reason in the ledger is cut, and says so', () => {
  const s = corpusOf('Alpha runs.\n', { a: ['Alpha runs.'] });
  const x = build(s, 'Alpha runs.\n\nBeta runs.\n', ([u]) => ({ gaps: [{ unit: u.id, reason: 'x'.repeat(5000) }] }));
  assert.ok(x.at('Beta runs.').reason.length < 600);
  assert.match(x.at('Beta runs.').reason, /cut here: it had 5000 characters/);
  assert.equal(shortReason('short'), 'short');
});

test('a unit that a person said was missing something is never left skipped by a model', () => {
  const s = corpusOf('Alpha runs. Except on Sunday.\n', { a: ['Alpha runs.'] });
  const misses = [{ member, unit: idOf('Alpha runs. Except on Sunday.\n', 'Except on Sunday.'), state: 'wrong-skip', reason: 'It says when.' }];
  const skip = (units) => ({ skipped: units.map((u) => ({ unit: u.id, reason: 'says nothing' })) });
  // The same words, with something else that is new.
  const same = build(s, 'Alpha runs. Except on Sunday.\n\nBeta runs.\n', skip, { misses });
  assert.equal(same.at('Except on Sunday.').state, 'gap');
  assert.match(same.at('Except on Sunday.').reason, /It says when\./);
  assert.equal(same.at('Beta runs.').state, 'skipped');
  // Other words in its place.
  const other = build(s, 'Alpha runs. Except on Monday.\n', skip, { misses });
  assert.equal(other.at('Except on Monday.').state, 'gap');
  assert.match(other.at('Except on Monday.').reason, /It says when\./);
  // A model that made a claim of it has answered the person, and the check judges that.
  assert.equal(build(s, 'Alpha runs. Except on Monday.\n', all, { misses }).at('Except on Monday.').state, 'claimed');
  // And the words pass on when that gap changes in turn.
  assert.match(toldIn(other.at('Except on Monday.').reason), /It says when\./);
});

test('what a person said of a passage that is gone goes to the heading above, and never to a unit with claims', () => {
  const words = 'It says when.';
  const run = (before, after) => build(corpusOf(before, { a: ['Alpha runs.'] }), after, () => none, { misses: [{ member, unit: idOf(before, 'Except on Sunday.'), state: 'wrong-skip', reason: words }] });
  const headed = run('# T\n\nAlpha runs. Except on Sunday.\n', '# T\n\nAlpha runs.\n');
  assert.equal(headed.at('T').state, 'gap');
  assert.match(headed.at('T').reason, /It says when\./);
  assert.deepEqual(headed.unplaced, []);
  const bare = run('Alpha runs. Except on Sunday. See below.\n', 'Alpha runs. See below.\n');
  assert.match(bare.at('See below.').reason, /It says when\./);
  assert.equal(bare.at('Alpha runs.').state, 'claimed');
  const full = run('Alpha runs. Except on Sunday.\n', 'Alpha runs.\n');
  assert.equal(full.at('Alpha runs.').state, 'claimed');
  assert.equal(full.unplaced.length, 1);
  assert.match(full.unplaced[0].words, /It says when\./);
});

test('a kept Statement is named once, and one that no gap can hold has no unit', () => {
  const before = '# T\n\nAlpha runs. Beta runs.\n';
  const s = corpusOf(before, { a: ['Alpha runs.'], b: ['Beta runs.'] });
  const kept = [{ statement: 'b-st', status: 'context:accepted', was: idOf(before, 'Beta runs.') }];
  const x = build(s, '# T\n\nAlpha runs.\n', undefined, { kept });
  assert.equal(x.at('T').state, 'gap');
  const units = structuredClone(x.ledger.units);
  const again = placeKept(units, kept, placer({ oldUnits: s.members[0].ledger.units, units, plan: x.plan }));
  assert.deepEqual(units, x.ledger.units);
  assert.deepEqual(again, x.kept);
  const flat = corpusOf('Alpha runs. Beta runs.\n', { a: ['Alpha runs.'], b: ['Beta runs.'] });
  const y = build(flat, 'Alpha runs.\n', undefined, { kept: [{ ...kept[0], was: idOf('Alpha runs. Beta runs.\n', 'Beta runs.') }] });
  assert.equal(y.kept[0].unit, undefined);
  assert.equal(y.at('Alpha runs.').state, 'claimed');
});

test('two segments that give one ID to different things get two things, and the same thing is made once', () => {
  const s = corpusOf('Alpha runs.\n', { a: ['Alpha runs.'] });
  const reply = (label) => ([u]) => ({ claims: [claim(u, 'gamma')], things: [{ ...THING, name: 'gamma', label: label(u) }] });
  const source = 'Beta runs.\n\nAlpha runs.\n\nDelta runs.\n';
  const two = build(s, source, reply((u) => u.text));
  assert.equal(two.things.length, 2);
  assert.notEqual(two.statements[0].spec.subject.name, two.statements[1].spec.subject.name);
  assert.equal(two.problems.length, 1);
  assert.equal(build(s, source, reply(() => 'Gamma')).things.length, 1);
});

test('the process is added to a ledger that names one, and left unknown in one that does not', () => {
  const s = () => corpusOf('Alpha runs.\n', { a: ['Alpha runs.'] });
  assert.equal(build(s(), 'Alpha runs. Beta runs.\n', all, { madeBy: 'm1', models: ['m2', 'm2'] }).ledger.madeBy, 'm1; m2');
  assert.equal('madeBy' in build(s(), 'Alpha runs. Beta runs.\n', all, { models: ['m2'] }).ledger, false);
});

test('a part that failed is a gap for each of its units', () => {
  const [r] = readParts({ plan: { segments: [{ units: ['u1', 'u2'] }] }, parts: [{ failure: 'timed out' }] });
  assert.deepEqual(r.gaps.map((g) => g.unit), ['u1', 'u2']);
  assert.match(r.gaps[0].reason, /timed out/);
});

test("a person's failing Verdict is at risk until its words are in a gap or were shown to a model", () => {
  const v = { spec: { rdfs: { comment: { value: 'Wrong.' } }, eval: { question: 'faithful', claim: 'a', answer: 'contradicted', judgedBy: 'person' } } };
  assert.equal(wordsAtRisk(v, { segments: [] }, []), true);
  assert.equal(wordsAtRisk(v, { segments: [{ words: [{ words: 'Wrong.' }] }] }, []), false);
  assert.equal(wordsAtRisk({ spec: { ...v.spec, eval: { ...v.spec.eval, answer: 'entailed' } } }, { segments: [] }, []), false);
});
