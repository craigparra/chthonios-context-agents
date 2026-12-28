import assert from 'node:assert/strict';
import { writeStatement } from '../../src/checks/statement.js';
import fs from 'node:fs';
import { test } from 'node:test';
import { readSnapshot, clientReader } from '../../src/checks/snapshot.js';
import { casePassages, passagesIn, passagesOf, writeClaim, writeUnit } from '../../src/checks/write.js';
import { startFake } from '../mcp/fake-server.js';
import { Client } from '../../src/mcp/client.js';
import { handbookReader, member, ns } from './handbook.js';
import * as essay from '../update/essay.js';

const snapshot = () => readSnapshot(handbookReader(), ns);
const text = (w) => {
  assert.ok('text' in w, JSON.stringify(w));
  return w.text;
};

test('a claim is written out by code, beside the unit and the lead-in it depends on', async () => {
  const out = text(writeClaim(await snapshot(), member, 's02-c01'));
  assert.match(out, /^Section: Duties$/m);
  assert.match(out, /^Unit u6-de25, lines 7-7: notify the Trust within 2 days$/m);
  assert.match(out, /^Context u5-fe1a, lines 7-7: Except in emergencies, suppliers must:$/m);
  assert.match(out, /^Claim s02-c01:$/m);
  assert.match(out, /^- Entity 1 \| except when \| /m);
});

test("a subject's label that isn't one run of words in one unit isn't shown", async () => {
  const out = text(writeClaim(await snapshot(), member, 's02-c01'));
  assert.doesNotMatch(out, /Suppliers must notify the Trust within 2 days/i);
});

test('the result names each Statement judged, with its revision, and the source digest', async () => {
  const w = writeClaim(await snapshot(), member, 's02-c01');
  assert.ok('statements' in w);
  assert.equal(w.statements.length, 7);
  assert.ok(w.statements.every((s) => /^[1-9][0-9]*$/.test(s.revision)));
  assert.equal(w.sourceDigest, '3218befee5edd57335b4ca274d5961d176cba707f377fe96c47fcef1353b56a2');
  assert.match(w.context, /Except in emergencies, suppliers must:/);
});

test('a merged claim with no Statements is not judged', async () => {
  assert.deepEqual(writeClaim(await snapshot(), member, 's01-c02'), { unchecked: 'no statements' });
});

test('a claim made only of types is not judged', async () => {
  assert.deepEqual(writeClaim(await snapshot(), member, 's01-c03'), { unchecked: 'types only' });
});

test('an unknown claim or unit is reported, not judged', async () => {
  const s = await snapshot();
  assert.deepEqual(writeClaim(s, member, 's99-c01'), { unchecked: 'unknown claim' });
  assert.deepEqual(writeUnit(s, member, 'u999-0000'), { unchecked: 'unknown unit' });
});

test('unit text is cut by code points, so text after a £ sign is exact', async () => {
  const out = text(writeUnit(await snapshot(), member, 'u13-56e5'));
  assert.match(out, /^Unit u13-56e5, lines \d+-\d+: public liability, for at least £5m$/m);
});

test('a unit check shows every claim the ledger links to it', async () => {
  const out = text(writeUnit(await snapshot(), member, 'u9-33de'));
  for (const c of ['s02-c04', 's02-c05', 's02-c06', 's02-c07', 's02-c08', 's02-c09'])
    assert.match(out, new RegExp('^Claim ' + c + ':$', 'm'));
});

test('background Statements of other claims about an object appear one step away', async () => {
  const s = await snapshot();
  const w = writeClaim(s, member, 's02-c01');
  assert.ok('text' in w);
  const background = w.text.split('Background, about objects of this claim:\n')[1] ?? '';
  for (const line of background.split('\n').filter(Boolean)) assert.match(line, /^- .+ \| .+ \| .+$/);
});

test('a background subject is named as the claim names the same thing as an object', async () => {
  const out = text(writeClaim(await snapshot(), member, 's02-c05'));
  const background = out.split('Background, about objects of this claim:\n')[1];
  assert.match(out, /\| except when \| supplier-paid-under-1000-gbp$/m);
  assert.match(background, /^- supplier-paid-under-1000-gbp \| /m);
  assert.doesNotMatch(background, /^- Concept 1 /m);
});

test('a unit check also sees the units its claims cite as context', async () => {
  const out = text(writeUnit(await snapshot(), member, 'u11-6e75'));
  assert.match(out, /^Context u9-33de, /m);
  assert.match(out, /^Context u10-afc2, lines 11-11: keep a named contact$/m);
});

test('an input over 32 KB is unchecked, never cut short', async () => {
  const big = await readSnapshot(
    handbookReader(() => {}),
    ns
  );
  const m = big.members[0];
  const long = 'x '.repeat(17000);
  const unit = m.ledger.units.find((u) => u.id === 'u6-de25');
  const points = Array.from(m.source);
  m.source = points.slice(0, unit.range[0]).join('') + long + points.slice(unit.range[1]).join('');
  unit.range = [unit.range[0], unit.range[0] + long.length];
  assert.deepEqual(writeClaim(big, member, 's02-c01'), { unchecked: 'over 32 KB' });
  // One over the earlier limit of 8 KB is written whole.
  const more = await snapshot();
  const [own] = more.statements.filter((x) => x.claim === 's02-c01' && x.object.name);
  more.statements.push({ ...own, name: 'zz-long', claim: 's02-c02', subject: own.object, object: { value: 'x'.repeat(20_000) } });
  assert.match(text(writeClaim(more, member, 's02-c01')), /x{20000}\n$/);
});

test('the same snapshot always gives the same text', async () => {
  const s = await snapshot();
  assert.equal(text(writeClaim(s, member, 's02-c07')), text(writeClaim(s, member, 's02-c07')));
  assert.equal(text(writeUnit(s, member, 'u9-33de')), text(writeUnit(s, member, 'u9-33de')));
});

test('a namespace without a corpus or a ledger fails as eval words it', async () => {
  await assert.rejects(readSnapshot(handbookReader(), 'elsewhere'), /no corpus/);
  await assert.rejects(
    readSnapshot(handbookReader((f) => delete f['handbook.md.3218befe.ledger.json']), ns),
    /no ledger for supplier-handbook/
  );
});

test('every claim and unit is written byte for byte as the agent server wrote it', async () => {
  const golden = JSON.parse(fs.readFileSync(new URL('fixtures/handbook/written.json', import.meta.url), 'utf8'));
  const s = await readSnapshot(handbookReader(), ns);
  const bare = ({ source, ...rest }) => rest;
  for (const [id, w] of Object.entries(golden.claims)) assert.deepEqual(bare(writeClaim(s, member, id)), w, id);
  for (const [id, w] of Object.entries(golden.units)) assert.deepEqual(bare(writeUnit(s, member, id)), w, id);
});

test('a written claim or unit names the member it came from', async () => {
  const s = await readSnapshot(handbookReader(), ns);
  const ref = s.members.find((m) => m.ref.name === member).ref;
  assert.deepEqual(writeClaim(s, member, 's02-c01').source, ref);
  assert.deepEqual(writeUnit(s, member, 'u9-33de').source, ref);
});

test('clientReader reads records, lists and files, and gives undefined or [] for a 404', async (t) => {
  const doc = { apiVersion: 'eval.chthonios.org/v1', kind: 'Corpus', metadata: { namespace: 'a', name: 'c' }, spec: {} };
  const fake = await startFake({ resources: [doc], documents: { 'a/a.md': 'hello £' } });
  t.after(() => fake.close());
  const reader = clientReader(new Client({ name: 'p', baseUrl: fake.baseUrl, headers: {} }));
  assert.equal((await reader.read('eval.chthonios.org/v1', 'a', 'Corpus', 'c')).metadata.name, 'c');
  assert.equal(await reader.read('eval.chthonios.org/v1', 'a', 'Corpus', 'missing'), undefined);
  assert.deepEqual((await reader.list('eval.chthonios.org/v1', 'a', 'Corpus')).map((r) => r.metadata.name), ['c']);
  assert.deepEqual(await reader.list('eval.chthonios.org/v1', 'a', 'Verdict'), []);
  assert.equal(Buffer.from(await reader.file('a', 'a.md')).toString('utf8'), 'hello £');
  assert.equal(await reader.file('a', 'missing.md'), undefined);
});

test('the passages of a text with ordinary claim IDs are what they always were', async () => {
  const before = (t) => t.split(/^Claim \S+:\n- /m)[0];
  const s = await snapshot();
  const exact = passagesIn(s, member);
  let seen = 0;
  const [m] = s.members;
  const items = [...m.ledger.units.map((u) => ({ unit: u.id })), ...[...new Set(s.statements.map((x) => x.claim))].map((claim) => ({ claim }))];
  for (const item of items) {
    const w = item.unit ? writeUnit(s, member, item.unit) : writeClaim(s, member, item.claim);
    if (w.unchecked) continue;
    seen++;
    assert.equal(passagesOf(w.text), before(w.text));
    assert.equal(passagesOf(w.text), exact(item));
    assert.equal(casePassages(w.text, w.statements.length), exact(item));
  }
  assert.ok(seen > 40, String(seen));
  const claims = 'Claim s1:\n- A | b | C\n- (no Statements)\nClaim s2:\n- D | e | two\nlines\nBackground, about objects of this claim:\n- C | type | Thing\n';
  for (const passage of ['Text\n', 'Claim one:\n- the limit\n', 'Claim forms must be:\n- signed\n- dated\n', 'Claim forms are due.\nPay on:\n- Monday\n',
    'Claim forms for:\n- a | b | c\nContext u0, lines 0-0: x\n', '- a | b | c\n', 'Terms:\n- a | b | c\n', 'Claim\n', 'Claim forms:\n']) {
    for (const rest of [claims, 'Claim s1:\n- (no Statements)\n', '']) {
      const t = `Section: A\nUnit u1, lines 1-9: Intro\n${passage}${rest}`;
      assert.equal(passagesOf(t), before(t), t);
    }
  }
});

test('the passages end before a claim whose ID has spaces or is empty', () => {
  const passages = 'Section: A\nUnit u1, lines 1-1: One.\n';
  for (const ids of [['s 1'], [''], ['s 1', 's02'], ['s02', 's 1'], ['two\nlines'], ['two\nlines', '', 'x']]) {
    const claims = ids.map((id) => `Claim ${id}:\n- A | b | C\n`).join('');
    for (const tail of ['', 'Background, about objects of this claim:\n- C | type | Thing\n']) assert.equal(passagesOf(passages + claims + tail), passages, JSON.stringify(ids));
  }
});

// The essay with its view in the holder's own graph, and a claim that says whose graph it is.
function viewed({ type = 'rdf:Statement', graph = 'g-jo-smith', held = true, more = [] } = {}) {
  const PROV = 'prov.chthonios.org/v1/Entity';
  const s = essay.essay();
  const [corpus, own] = ['g-essay', graph].map((n) => essay.ref(n, PROV));
  for (const x of s.statements) {
    x.context = x.claim === 'view' && held ? own : corpus;
    if (x.object.name === 'Statement') x.object = { ...x.object, namespace: type.split(':')[0], name: type.split(':')[1] };
  }
  const byline = s.members[0].ledger.units.find((u) => u.citedBy?.includes('view'));
  byline.claims = ['whose'];
  s.statements.push({ name: 'whose-0', claim: 'whose', member: essay.member, revision: '1', subject: own, predicate: essay.ref('dcterms:creator'), object: essay.ref('jo-smith'), context: corpus }, ...more);
  s.predicates.set('rdf.chthonios.org/v1/dcterms/Property/creator', 'Creator');
  return s;
}

test('a graph of views says that somebody holds them, and so does the node of a view', () => {
  const s = viewed();
  assert.match(text(writeClaim(s, essay.member, 'whose')), /^- Some views in this source \| are held by \| Jo Smith$/m);
  for (const type of ['rdf:Statement', 'owl:NegativePropertyAssertion']) {
    assert.match(text(writeClaim(viewed({ type }), essay.member, 'view')), /^- Thing 1 \| is the view of \| Jo Smith$/m);
  }
  const unit = s.members[0].ledger.units.find((u) => u.claims?.includes('view'));
  assert.match(text(writeUnit(s, essay.member, unit.id)), /\| is the view of \| Jo Smith$/m);
  // The passages, which eval compares, are cut as they were.
  const w = text(writeClaim(s, essay.member, 'view'));
  assert.equal(passagesOf(w), passagesIn(s, essay.member)({ claim: 'view' }));
  assert.equal(casePassages(w, s.statements.filter((x) => x.claim === 'view').length), passagesOf(w));
});

test('any other creator is written as it was', () => {
  const creator = (s, claim) => text(writeClaim(s, essay.member, claim)).split('\n').find((l) => l.endsWith('| Jo Smith'));
  assert.equal(creator(viewed({ held: false }), 'whose'), '- Entity 1 | Creator | Jo Smith', 'a graph that holds nothing');
  assert.equal(creator(viewed({ type: 'owl:Thing' }), 'view'), '- Thing 1 | Creator | Jo Smith', 'a node that says nothing');
  // The corpus's own graph has what its author made in it.
  const s = viewed();
  s.statements.find((x) => x.claim === 'whose').subject = s.statements.find((x) => x.claim === 'whose').context;
  assert.equal(creator(s, 'whose'), '- Entity 1 | Creator | Jo Smith', "the corpus's graph");
});

test("a graph's creator is said to hold its views only when each of them is theirs", () => {
  const line = (s) => text(writeClaim(s, essay.member, 'whose')).split('\n').find((l) => l.startsWith('- '));
  const OLDER = '- Entity 1 | Creator | Jo Smith';
  const creators = (s) => s.statements.filter((x) => x.claim === 'view' && x.predicate.name === 'creator');
  assert.equal(line(viewed()), '- Some views in this source | are held by | Jo Smith');
  const other = viewed();
  for (const x of creators(other)) x.object = { ...x.object, name: 'somebody-else' };
  assert.equal(line(other), OLDER, "another's view");
  const none = viewed();
  none.statements = none.statements.filter((x) => !creators(none).includes(x));
  assert.equal(line(none), OLDER, 'a view of nobody');
  const both = viewed();
  both.statements.push({ ...creators(both)[0], name: 'view-9', object: { ...creators(both)[0].object, name: 'somebody-else' } });
  assert.equal(line(both), OLDER, 'a view of two');
  const facts = viewed();
  for (const x of facts.statements) if (x.claim !== 'whose') x.context = facts.statements.find((y) => y.claim === 'whose').subject;
  assert.equal(line(facts), OLDER, "the corpus's own graph, with its author's views");
});

test('one Statement written out has the same limit as a claim', () => {
  const of = (words) => ({ metadata: { name: 's', annotations: { 'iac.chthonios.org/revision': '1', 'context.chthonios.org/evidence': 'x'.repeat(words) } }, spec: {} });
  assert.match(writeStatement(of(20_000)).text, /x{20000}/);
  assert.throws(() => writeStatement(of(33_000)), /^Error: Statement s is over 32 KB written out$/);
});
