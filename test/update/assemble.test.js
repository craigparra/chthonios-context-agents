import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assemble, heldOnly, linksOf, notesIn, placeKept, placer, readParts, shortReason, thingsOf, wordsAtRisk } from '../../src/update/assemble.js';
import { splitUnits } from '../../src/ledger/units.js';
import { UNANSWERED } from '../../src/checks/summary.js';
import { planAgain } from '../../src/update/again.js';
import { planUpdate } from '../../src/update/plan.js';
import { earlierIn } from '../../src/update/stays.js';
import { verdictName } from '../../src/checks/work.js';
import { changed, essay as signed } from './essay.js';
import { allVerdicts, corpusOf, member, ns, sha } from './helpers.js';

const THING = { apiVersion: 'owl.chthonios.org/v1', kind: 'Thing', namespace: ns };
const said = { apiVersion: 'owl.chthonios.org/v1', kind: 'DatatypeProperty', namespace: ns, name: 'says' };
const graph = { apiVersion: 'prov.chthonios.org/v1', kind: 'Entity', namespace: ns, name: 'g' };
const none = { claims: [], skipped: [], gaps: [], things: [], problems: [] };

// Assembles an update of a corpus. reply(units) gives readAnswer's result for each segment, from the units' texts.
function build(s, source, reply = () => none, { misses = [], verdicts = [], kept = [], stored = new Map(), madeBy, models = [], graphOf = () => graph, more = [], entities = [] } = {}) {
  const bytes = Buffer.from(source);
  if (madeBy) s.members[0].ledger.madeBy = madeBy;
  s.members[0].ledger.format = 'chthonios-ledger/1';
  const plan = planUpdate({ snapshot: s, member, bytes, misses, verdicts });
  const text = new Map(splitUnits(source).map((u) => [u.id, u.text]));
  const read = plan.segments.map((g) => ({ ...none, ...reply(g.units.map((id) => ({ id, text: text.get(id) }))) }));
  const raw = s.statements.map((x) => ({ metadata: { name: x.name, namespace: ns, annotations: { 'context.chthonios.org/source': `bibo.chthonios.org/v1/${ns}/DocumentPart/${x.claim}-part` } }, spec: { context: graphOf(x.claim) } }));
  const out = assemble({ old: heldOnly(s), member, bytes, file: 'essay.new.md', sha256: sha(bytes), plan, read, candidates: thingsOf({ old: s, terms: [], read }), stored, raw: [...raw, ...more], entities, verdicts, kept, models });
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
  assert.match(notesIn(other.at('Except on Monday.').reason)[0], /It says when\./);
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
  assert.equal(wordsAtRisk(v, [], []), true);
  assert.equal(wordsAtRisk(v, [{ unit: 'u1', claim: 'a', words: 'Wrong.' }], []), false);
  // The same words about something else, or that only begin as others do, are other words.
  assert.equal(wordsAtRisk(v, [{ unit: 'u1', claim: 'b', words: 'Wrong.' }, { unit: 'u2', words: 'Wrong.' }], [], ['u1']), true);
  assert.equal(wordsAtRisk(v, [{ unit: 'u1', words: 'Wrong.' }], [], ['u1']), false);
  const gap = (words) => [{ id: 'u1', state: 'gap', reason: `unclear; For a person: a person said of the earlier version: ${words}` }];
  assert.deepEqual(['Wrong.', 'Wrong. It is 2023.'].map((w) => wordsAtRisk(v, [], gap(w))), [false, true]);
  assert.equal(wordsAtRisk({ spec: { ...v.spec, eval: { ...v.spec.eval, answer: 'entailed' } } }, [], []), false);
});

const corpusGraph = { ...graph, name: 'g-essay' };
const jo = { ...THING, name: 'jo-smith' };
const creator = { namespace: 'dcterms', apiVersion: 'rdf.chthonios.org/v1', kind: 'Property', name: 'creator' };
const joGraph = { ...graph, name: 'g-jo-smith' };
const statementOf = (x, text) => x.statements.find((d) => d.metadata.annotations['context.chthonios.org/evidence'] === text);
const byClaim = (map) => (c) => map[c] ?? corpusGraph;
const theirs = { metadata: { name: 'attributed', namespace: ns, annotations: {} }, spec: { subject: joGraph, predicate: creator, object: jo, context: corpusGraph } };

test("a new claim takes the graph of the claim it replaces, or else the corpus's own, and never somebody's", () => {
  const s = corpusOf('Alpha runs.\n\nJo says no.\n\nGamma ends.\n\nEta stays.\n', { a: ['Alpha runs.'], b: ['Jo says no.'], c: ['Gamma ends.'], e: ['Eta stays.'] });
  const annex = { ...graph, name: 'g-annex' };
  const x = build(s, 'Alpha walks.\n\nJo says yes.\n\nGamma ends.\n\nEta stays.\n\nDelta starts.\n', all, { graphOf: byClaim({ a: annex, b: joGraph }), more: [theirs] });
  assert.deepEqual(statementOf(x, 'Delta starts.').spec.context, corpusGraph);
  assert.notDeepEqual(statementOf(x, 'Jo says yes.').spec.context, joGraph, 'a fact is never stored as a view');
  const y = build(s, 'Alpha walks.\n\nJo says no.\n\nGamma ends.\n\nEta stays.\n', all, { graphOf: byClaim({ a: annex, b: joGraph }), more: [theirs] });
  assert.deepEqual(statementOf(y, 'Alpha walks.').spec.context, annex);
  assert.deepEqual(y.statuses[0].spec.context, annex);
  // The graph's own resource can say whose it is, too.
  const entity = { apiVersion: graph.apiVersion, kind: 'Entity', metadata: { namespace: ns, name: 'g-jo-smith' }, spec: { prov: { wasAttributedTo: jo } } };
  const z = build(s, 'Alpha runs.\n\nJo says yes.\n\nGamma ends.\n\nEta stays.\n', all, { graphOf: byClaim({ b: joGraph }), entities: [entity] });
  assert.deepEqual(z.statements[0].spec.context, corpusGraph);
});

const view = (u, context = []) => ({ ...claim(u, 'alpha', context), holder: jo });

test("a view goes in its holder's graph, which is made and attributed when there is none", () => {
  const s = corpusOf('By Jo Smith.\n\nGamma ends.\n', { a: ['By Jo Smith.'], c: ['Gamma ends.'] });
  const x = build(s, 'By Jo Smith.\n\nGamma ends.\n\nIt will fail.\n', (us) => ({ claims: us.map((u) => view(u, [idOf('By Jo Smith.\n\nGamma ends.\n\nIt will fail.\n', 'By Jo Smith.')])) }), { graphOf: () => corpusGraph });
  assert.deepEqual(statementOf(x, 'It will fail.').spec.context, { namespace: ns, apiVersion: graph.apiVersion, kind: 'Entity', name: 'g-jo-smith' });
  const [made] = x.things;
  assert.deepEqual([made.kind, made.metadata.name, made.spec.dcterms.isPartOf, !!made.spec.rdfs.label], ['Entity', 'g-jo-smith', corpusGraph, true]);
  // Its attribution is a claim of its own, in the corpus's graph, with the unit that names the holder as evidence.
  const by = statementOf(x, 'By Jo Smith.');
  assert.deepEqual([by.spec.subject.name, by.spec.predicate, by.spec.object.name, by.spec.context], ['g-jo-smith', creator, 'jo-smith', corpusGraph]);
  assert.ok(x.at('By Jo Smith.').claims.includes(by.metadata.annotations['context.chthonios.org/claim']));
  assert.equal(x.evidence.length, 2);

  const y = build(s, 'By Jo Smith.\n\nGamma ends.\n\nIt will fail.\n', (us) => ({ claims: us.map((u) => view(u)) }), { more: [theirs], entities: x.things, graphOf: () => corpusGraph });
  assert.deepEqual([statementOf(y, 'It will fail.').spec.context.name, y.things.length, y.statements.length], ['g-jo-smith', 0, 1]);

  // Another thing has the graph's name.
  const other = { apiVersion: graph.apiVersion, kind: 'Entity', metadata: { namespace: ns, name: 'g-jo-smith' }, spec: { rdfs: { label: { value: 'Something else' } } } };
  const z = build(s, 'By Jo Smith.\n\nGamma ends.\n\nIt will fail.\n', (us) => ({ claims: us.map((u) => view(u)) }), { entities: [other], graphOf: () => corpusGraph });
  assert.match(z.things[0].metadata.name, /^g-jo-smith-[0-9a-f]{8}$/);
});

test("a new thing has rdfs:label beside the corpus's own label", () => {
  const s = corpusOf('Alpha runs.\n', { a: ['Alpha runs.'] });
  Object.assign(s.statements[0], { subject: { ...THING, name: 'alpha' }, predicate: said });
  const terms = [{ apiVersion: THING.apiVersion, kind: 'Thing', metadata: { namespace: ns, name: 'alpha' }, spec: { skos: { prefLabel: { value: 'Alpha', language: 'en' } } } }];
  const read = [{ ...none, things: [{ ...THING, name: 'beta', label: 'Beta' }] }];
  const label = { value: 'Beta', language: 'en' };
  assert.deepEqual(thingsOf({ old: s, terms, read })[0].get('beta')[0].spec, { rdfs: { label }, skos: { prefLabel: label } });
});

test('a link says in its name what it links, unless that is too long', () => {
  const at = (name) => ({ metadata: { name, namespace: ns }, spec: {} });
  assert.deepEqual(linksOf('c-0123456789ab', [at('c-0123456789ab-1'), at('x'.repeat(117))]).map((l) => l.metadata.name),
    ['c-0123456789ab-ev-1-supports-c-0123456789ab-1', 'c-0123456789ab-ev-1-supports-2']);
});

test('what a person said of a unit that a new answer cites is kept, when the source is the same', () => {
  const s = corpusOf('All suppliers:\n\n- pay\n- report\n', { a: ['pay', ['All suppliers:']] }, { states: { report: { state: 'gap', reason: `${UNANSWERED}timeout` } } });
  const verdicts = allVerdicts(s).filter((v) => v.spec.eval.unit).map((v) => ({ ...v, spec: { ...v.spec, rdfs: { comment: { value: 'It names no date.' } }, eval: { ...v.spec.eval, answer: 'incomplete', judgedBy: 'person' } } }));
  const { bytes, sha256 } = s.members[0];
  const run = (given) => {
    const plan = planAgain({ snapshot: s, member });
    assert.deepEqual(plan.segments.map((g) => g.units.length), [1]);
    const [unit] = plan.segments[0].units;
    const [cited] = plan.segments[0].context;
    const read = [{ ...none, claims: [{ unit, context: [cited], evidence: 'report', statements: [{ subject: { ...THING, name: 'x' }, predicate: said, object: { value: 'y' } }] }] }];
    return assemble({ old: s, member, bytes, file: 'essay.md', sha256, plan, read, candidates: thingsOf({ old: s, terms: [], read }), stored: new Map(), raw: [], verdicts: given, kept: [], models: [] });
  };
  const lead = verdicts.filter((v) => v.spec.eval.unit === s.members[0].ledger.units[0].id);
  assert.equal(lead.length, 1);
  const told = (out) => [...out.ledger.units.map((u) => u.reason), ...out.unplaced.map((u) => u.words)].filter((r) => r?.includes('It names no date.'));
  assert.equal(told(run(lead)).length, 1);
  assert.equal(told(run([])).length, 0);
});

test('a strength is a second Statement about the first, of the same claim', () => {
  const s = corpusOf('Alpha runs.\n', { a: ['Alpha runs.'] });
  const must = { apiVersion: 'bcp14.chthonios.org/v1', namespace: 'bcp14', kind: 'Keyword', name: 'MUST' };
  const x = build(s, 'Alpha runs.\n\nBeta runs.\n', ([u]) => { const c = claim(u); return { claims: [{ ...c, statements: [{ ...c.statements[0], strength: must }, ...claim(u, 'beta').statements] }] }; });
  const names = x.statements.map((d) => d.metadata.name);
  assert.equal(new Set(names).size, 3);
  const strong = x.statements.filter((d) => d.spec.predicate.name === 'type');
  assert.equal(strong.length, 1);
  assert.deepEqual(strong[0].spec, {
    subject: { namespace: ns, apiVersion: 'context.chthonios.org/v1', kind: 'Statement', name: x.statements.find((d) => d.spec.subject.name === 'alpha').metadata.name },
    predicate: { apiVersion: 'rdf.chthonios.org/v1', namespace: 'dcterms', kind: 'Property', name: 'type' }, object: must, context: graph });
  assert.ok(x.statements.every((d) => !('strength' in d.spec)));
  assert.equal(new Set(x.statements.map((d) => d.metadata.annotations['context.chthonios.org/claim'])).size, 1);
  assert.deepEqual(x.statuses.map((d) => d.metadata.name), names.map((n) => `${n}-status`));
  const plain = build(s, 'Alpha runs.\n\nBeta runs.\n', all);
  assert.notDeepEqual(plain.at('Beta runs.').claims, x.at('Beta runs.').claims, 'another strength is another claim');
});

test('a holder that is new, and whose name is taken, has its new name everywhere', () => {
  const s = corpusOf('Alpha runs.\n', { a: ['Alpha runs.'] });
  const source = 'Alpha runs.\n\nJo Smith says it will fail.\n';
  const taken = { apiVersion: THING.apiVersion, kind: 'Thing', metadata: { namespace: ns, name: 'jo-smith' }, spec: { rdfs: { label: { value: 'Another Jo' } } } };
  const x = build(s, source, ([u]) => ({ claims: [{ ...claim(u, 'jo-smith'), holder: jo }], things: [{ ...THING, name: 'jo-smith', label: 'Jo Smith' }] }),
    { stored: new Map([[`${THING.apiVersion}/${ns}/thing/jo-smith`.toLowerCase(), taken]]) });
  const { name } = x.things.find((d) => d.kind === 'Thing').metadata;
  assert.match(name, /^jo-smith-[0-9a-f]{8}$/);
  const views = x.things.find((d) => d.kind === 'Entity');
  assert.equal(views.metadata.name, `g-${name}`);
  assert.equal(views.spec.rdfs.label.value, 'Views of Jo Smith');
  const by = x.statements.find((d) => d.spec.predicate.name === 'creator');
  assert.deepEqual([by.spec.subject.name, by.spec.object.name], [`g-${name}`, name]);
  assert.deepEqual(x.statements.filter((d) => d !== by).map((d) => [d.spec.subject.name, d.spec.context.name]), [[name, `g-${name}`]]);
});

test('a claim can cite the title and the first unit, which no segment has', () => {
  const s = corpusOf('# On Alpha\n\nBy Jo.\n\nAlpha runs.\n', { a: ['Alpha runs.'] });
  const source = '# On Alpha\n\nBy Jo.\n\nAlpha runs.\n\nBeta runs.\n';
  const x = build(s, source, ([u]) => ({ claims: [claim(u, 'alpha', [idOf(source, 'On Alpha'), idOf(source, 'By Jo.')])] }));
  const [c] = x.at('Beta runs.').claims;
  assert.deepEqual([x.at('On Alpha').state, x.at('On Alpha').citedBy], ['structure', [c]]);
  assert.deepEqual([x.at('By Jo.').state, x.at('By Jo.').citedBy], ['skipped', [c]]);
  assert.equal(x.evidence.length, 1);
});

const SRC = 'By Jo Smith.\n\nGamma ends.\n\nIt will fail.\n';
const jos = () => corpusOf('By Jo Smith.\n\nGamma ends.\n', { a: ['By Jo Smith.'], c: ['Gamma ends.'] });
const essay = { apiVersion: 'bibo.chthonios.org/v1', kind: 'Article', namespace: ns, name: 'essay' };
const node = { ...THING, name: 'view-jo-smith-alpha' };
const by = (subject, claimId = 'a', context = corpusGraph) => ({ metadata: { name: `by-${subject.name}`, namespace: ns, annotations: { 'context.chthonios.org/claim': claimId } }, spec: { subject, predicate: creator, object: jo, context } });
const viewsOf = (more, options = {}) => [more, [...more].reverse()].map((order) => build(jos(), SRC, (us) => ({ claims: us.map((u) => ({
  ...view(u, [idOf(SRC, 'By Jo Smith.')]), statements: [{ subject: node, predicate: creator, object: jo }, ...claim(u).statements] })) }), { graphOf: () => corpusGraph, more: order, ...options }));
const graphIn = (x) => [...new Set(x.statements.filter((d) => d.metadata.annotations['context.chthonios.org/evidence'] === 'It will fail.').map((d) => `${d.spec.context.kind}/${d.spec.context.name}`))];

test("only a graph is taken for a holder's graph, in whatever order the Statements are read", () => {
  // What Jo wrote, and the node of an earlier view of theirs, have Jo as creator too.
  for (const x of [...viewsOf([by(essay), by({ ...essay, name: 'other' })]), ...viewsOf([by({ ...THING, name: 'view-jo-smith-x' }), by(essay)])]) {
    assert.deepEqual(graphIn(x), ['Entity/g-jo-smith']);
    assert.deepEqual(x.things.map((d) => d.metadata.name), ['g-jo-smith']);
  }
  // A prov Entity that isn't a graph: nothing has it as its context, and it is no part of the corpus's.
  const paper = { ...graph, name: 'paper' };
  for (const x of viewsOf([by(essay), by(paper)])) assert.deepEqual(graphIn(x), ['Entity/g-jo-smith']);

  // The right one, beside the document: by its use, and by what its resource is part of.
  const own = { ...graph, name: 'g-views-of-jo' };
  const used = { metadata: { name: 'earlier', namespace: ns, annotations: {} }, spec: { subject: node, predicate: said, object: { value: 'x' }, context: own } };
  const part = { apiVersion: graph.apiVersion, kind: 'Entity', metadata: { namespace: ns, name: own.name }, spec: { dcterms: { isPartOf: corpusGraph } } };
  for (const x of [...viewsOf([by(essay), by(own), used]), ...viewsOf([by(essay), by(own)], { entities: [part] })]) {
    assert.deepEqual([graphIn(x), x.things], [['Entity/g-views-of-jo'], []]);
  }
});

test('a holder new to the corpus has the same graph and claims in the next round', () => {
  const [one] = viewsOf([]);
  for (const two of viewsOf(one.statements, { entities: one.things })) {
    assert.deepEqual(graphIn(two), ['Entity/g-jo-smith']);
    assert.deepEqual(two.statements, one.statements);
    assert.deepEqual(two.ledger, one.ledger);
  }
});

test("a holder's graph is attributed again when the claim that did it goes", () => {
  const own = { ...graph, name: 'g-jo-smith' };
  const used = { metadata: { name: 'earlier', namespace: ns, annotations: {} }, spec: { subject: node, predicate: said, object: { value: 'x' }, context: own } };
  const attributions = (x) => x.statements.filter((d) => d.spec.subject.name === own.name).length;
  for (const x of viewsOf([by(own, 'gone'), used])) assert.deepEqual([graphIn(x), attributions(x)], [['Entity/g-jo-smith'], 1]);
  for (const x of viewsOf([by(own, 'a'), used])) assert.equal(attributions(x), 0);
});

test("an attribution goes with the view when the unit that names the holder is a gap", () => {
  const s = corpusOf('Gamma ends.\n', { c: ['Gamma ends.'] });
  const source = 'By Jo Smith.\n\nGamma ends.\n\nIt will fail.\n';
  const x = build(s, source, (us) => (us[0].text === 'By Jo Smith.' ? { gaps: [{ unit: us[0].id, reason: 'unclear' }] } : { claims: us.map((u) => view(u, [idOf(source, 'By Jo Smith.')])) }), { graphOf: () => corpusGraph });
  assert.deepEqual([x.at('By Jo Smith.').state, x.at('By Jo Smith.').claims], ['gap', undefined]);
  assert.equal(x.at('It will fail.').claims.length, 2);
});

test('a new claim takes the graph and the document part of what waited for its passage', () => {
  const s = corpusOf('Alpha runs. Beta runs.\n', { a: ['Alpha runs.'], b: ['Beta runs.'] });
  const u = s.members[0].ledger.units.find((y) => y.claims?.includes('b'));
  delete u.claims;
  Object.assign(u, { state: 'gap', reason: `${UNANSWERED}model`, waits: [{ unit: 'u2-0000', text: 'Beta ran.', claims: [{ id: 'b', cites: [] }] }] });
  const other = { ...graph, name: 'other' };
  const x = build(s, 'Alpha runs. Beta stops.\n', all, { graphOf: (c) => (c === 'b' ? other : graph) });
  assert.deepEqual(x.statements.map((d) => [d.spec.context.name, d.metadata.annotations['context.chthonios.org/source'].split('/').at(-1)]), [['other', 'b-part']]);
  assert.equal(x.at('Beta stops.').waits, undefined);
});

// A view whose passage names its holder in words that no label has, as "the founders of our country" does. A change to the
// passage that it cites has it asked again.
test('a judge that passed a view of a holder on a passage has accepted how it names them', () => {
  const s = signed({ labels: { 'jo-smith': ['Joanna Smithers'] }, cites: 'The industry sold 40 books.' });
  const { source, byText } = changed(s, 'The industry sold 50 books.', 'The industry sold 40 books.');
  const at = byText('The law hurts readers.');
  const made = [{ subject: 'v', predicate: 'rdf:type', object: 'rdf:Statement' }, { subject: 'v', predicate: 'rdf:subject', object: 'law' }, { subject: 'v', predicate: 'rdf:predicate', object: 'hurts' },
    { subject: 'v', predicate: 'rdf:object', object: 'shops' }, { subject: 'v', predicate: 'dcterms:creator', object: 'jo-smith' }];
  const answer = JSON.stringify({ claims: [{ unit: at, evidence: 'The law hurts readers', context: [], statements: made }], things: [{ id: 'v', kind: 'owl.chthonios.org/v1/Thing', label: 'the law hurts shops' }] });
  const passes = allVerdicts(s);
  const refused = passes.map((v) => (v.spec.eval.claim === 'view' ? { ...v, spec: { ...v.spec, eval: { ...v.spec.eval, answer: 'overstated' } } } : v));
  const byPerson = [...passes, { ...passes.find((v) => v.spec.eval.unit), metadata: { name: verdictName('complete', 'essay', at) } }];
  Object.assign(byPerson.at(-1), { spec: { ...byPerson.at(-1).spec, eval: { ...byPerson.at(-1).spec.eval, unit: at, answer: 'incomplete', judgedBy: 'person' } } });
  for (const [verdicts, kept] of [[passes, true], [refused, false], [[], false], [byPerson, false]]) {
    const plan = planUpdate({ snapshot: s, member: 'essay', bytes: source, verdicts: verdicts === byPerson ? passes : verdicts });
    const i = plan.segments.findIndex((g) => g.units.includes(at));
    assert.ok(i >= 0);
    const old = heldOnly(s);
    const earlier = earlierIn({ old, member: 'essay', plan, bytes: source, verdicts });
    const got = readParts({ old, plan, bytes: source, parts: plan.segments.map((_, n) => (n === i ? { answer } : { failure: 'model' })), terms: [], earlier })[i];
    assert.deepEqual([got.claims.filter((c) => c.unit === at).length, got.gaps.some((g) => g.unit === at && /no passage that it cites names them/.test(g.reason))], [kept ? 1 : 0, !kept]);
  }
});

test('a claim of two passages stays only when it stays on both, and one whose lead-in is gone goes', () => {
  const [A, B, C] = ['Alpha runs.', 'Beta runs.', 'Gamma stops.'];
  const two = corpusOf(`${A}\n\n${B}\n\n${C}\n`, { ab: [A, [C]], c: [C] });
  two.members[0].ledger.units.find((u, i) => i === 1).claims = ['ab'];
  Object.assign(two.members[0].ledger.units[1], { state: 'claimed' });
  delete two.members[0].ledger.units[1].reason;
  const next = `${A}\n\n${B}\n\nGamma stops soon.\n`;
  const answered = (texts) => (us) => ({ gaps: us.filter((u) => texts.includes(u.text)).map((u) => ({ unit: u.id, reason: 'no term' })), claims: us.filter((u) => !texts.includes(u.text)).map((u) => claim(u)) });
  const both = build(two, next, answered([A, B]), { verdicts: allVerdicts(two) });
  assert.deepEqual([both.at(A).claims, both.at(B).claims, both.at(A).stays], [['ab'], ['ab'], { claims: ['ab'], passed: ['ab'], reason: 'no term' }]);
  const one = build(two, next, answered([A]), { verdicts: allVerdicts(two) });
  assert.deepEqual([one.at(A).state, one.at(A).claims], ['gap', undefined]);

  const list = '- keep a contact';
  const led = corpusOf(`Suppliers should:\n\n${list}\n\nIt ends.\n`, { k: ['keep a contact', ['Suppliers should:', 'It ends.']] });
  const gap = answered(['keep a contact']);
  const under = build(led, `Vendors ought always to:\n\n${list}\n\nIt ends.\n`, gap, { verdicts: allVerdicts(led) });
  assert.deepEqual(under.at('keep a contact').claims, ['k']);
  assert.deepEqual(under.at('Vendors ought always to:').citedBy, ['k'], 'the lead-in that it is under now');
  const bare = build(led, `Something else now.\n\n${list}\n\nIt ends.\n`, gap, { verdicts: allVerdicts(led) });
  assert.deepEqual([bare.at('keep a contact').state, bare.at('keep a contact').claims], ['gap', undefined]);
});

test('a claim that stays cites a lead-in that is new above it, and one that a gap held back does not stay', () => {
  const [ITEM, END] = ['keep a contact', 'It ends.'];
  const next = `Vendors ought always to:\n\n- ${ITEM}\n\nIt ends soon.\n`;
  const gaps = (us) => ({ gaps: us.map((u) => ({ unit: u.id, reason: 'no term' })) });
  const of = (states) => corpusOf(`- ${ITEM}\n\n${END}\n`, { k: [ITEM, [END]] }, { states });
  const s = of({});
  const x = build(s, next, gaps, { verdicts: allVerdicts(s) });
  assert.deepEqual([x.at(ITEM).claims, x.at('Vendors ought always to:').citedBy], [['k'], ['k']]);
  const held = of({ [ITEM]: { state: 'gap', reason: 'two readings' } });
  assert.deepEqual([held.members[0].ledger.units[0].claims, build(held, next, gaps, { verdicts: allVerdicts(held) }).at(ITEM).claims], [['k'], undefined]);
});

test("one of the corpus's things with a new label never takes the name that it has", () => {
  const s = corpusOf('Alpha runs.\n', { a: ['Alpha runs.'] });
  Object.assign(s.statements[0], { subject: { ...THING, name: 'alpha' }, predicate: said });
  const [byId] = thingsOf({ old: s, terms: [], read: [{ things: ['alpha', 'beta'].map((name) => ({ ...THING, name, label: 'By post' })) }] });
  const names = (id) => byId.get(id).map((r) => r.metadata.name);
  assert.equal(names('alpha').length, 1);
  assert.match(names('alpha')[0], /^alpha-[0-9a-f]{8}$/);
  assert.deepEqual(names('beta')[0], 'beta');
});
