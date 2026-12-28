import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import { startFake } from '../mcp/fake-server.js';
import { runCheck } from '../../src/tools/check.js';
import { splitUnits, SPLITTER } from '../../src/ledger/units.js';

const CTX = 'context.chthonios.org/v1';
const FOAF = 'foaf.chthonios.org/v1';
const ref = (namespace, apiVersion, kind, name) => ({ namespace, apiVersion, kind, name });
const stmt = (name, ns, subject, predicate, object) => ({ apiVersion: CTX, kind: 'Statement', metadata: { name, namespace: ns }, spec: { subject, predicate, object } });
const RDF_TYPE = ref('rdf', 'rdf.chthonios.org/v1', 'Property', 'type');
const LABEL = ref('rdfs', 'owl.chthonios.org/v1', 'AnnotationProperty', 'label');
const DOMAIN = ref('rdfs', 'rdf.chthonios.org/v1', 'Property', 'domain');
const RANGE = ref('rdfs', 'rdf.chthonios.org/v1', 'Property', 'range');
const OWL_CLASS = ref('owl', 'rdfs.chthonios.org/v1', 'Class', 'Class');
const OBJ_PROP = ref('owl', 'rdfs.chthonios.org/v1', 'Class', 'ObjectProperty');
const AGENT = ref('foaf', 'owl.chthonios.org/v1', 'Class', 'Agent');
const PERSON = ref('foaf', 'owl.chthonios.org/v1', 'Class', 'Person');
const KNOWS = ref('foaf', 'owl.chthonios.org/v1', 'ObjectProperty', 'knows');
const EN = (value) => ({ value, language: 'en' });

const statements = [
  stmt('a', 'foaf', AGENT, RDF_TYPE, OWL_CLASS), stmt('b', 'foaf', AGENT, LABEL, EN('Agent')),
  stmt('c', 'foaf', PERSON, RDF_TYPE, OWL_CLASS), stmt('d', 'foaf', PERSON, LABEL, EN('Person')),
  stmt('e', 'foaf', KNOWS, RDF_TYPE, OBJ_PROP), stmt('f', 'foaf', KNOWS, LABEL, EN('knows')),
  stmt('h', 'foaf', KNOWS, DOMAIN, PERSON), stmt('i', 'foaf', KNOWS, RANGE, PERSON),
];
const personCrd = {
  apiVersion: 'iac.chthonios.org/v1', kind: 'CustomResourceDefinition', metadata: { name: 'foaf-chthonios-org-v1-Person' },
  spec: { apiVersion: FOAF, kind: 'Person', schema: { schema: {
    $id: 'https://iac.chthonios.org/json-schemas/foaf-chthonios-org-v1-Person',
    type: 'object', additionalProperties: false,
    properties: {
      apiVersion: { const: FOAF }, kind: { const: 'Person' }, metadata: { type: 'object' },
      spec: { type: 'object', additionalProperties: false, properties: {
        foaf: { type: 'object', additionalProperties: false, properties: { name: { type: 'string' }, knows: { type: 'object' } } },
        dcterms: { type: 'object', additionalProperties: false, properties: { title: { $ref: 'https://iac.chthonios.org/json-schemas/short-title' }, alt: { anyOf: [{ type: 'string' }, { type: 'integer' }] } } },
      } },
    },
  } } },
};
const statementCrd = {
  apiVersion: 'iac.chthonios.org/v1', kind: 'CustomResourceDefinition', metadata: { name: 'context-chthonios-org-v1-Statement' },
  spec: { apiVersion: CTX, kind: 'Statement', schema: { schema: {
    $id: 'https://iac.chthonios.org/json-schemas/context-chthonios-org-v1-Statement',
    type: 'object',
    properties: {
      apiVersion: { const: CTX }, kind: { const: 'Statement' }, metadata: { type: 'object' },
      spec: { type: 'object', required: ['subject', 'predicate', 'object'], additionalProperties: false,
        properties: { subject: { type: 'object' }, predicate: { type: 'object' }, object: {}, context: { type: 'object' } } },
    },
  } } },
};
const shortTitle = {
  apiVersion: 'iac.chthonios.org/v1', kind: 'ResourceSchema', metadata: { name: 'short-title', namespace: 'iac' },
  spec: { schema: { $id: 'https://iac.chthonios.org/json-schemas/short-title', type: 'string', maxLength: 5 } },
};

const person = (name, spec) => ({ apiVersion: FOAF, kind: 'Person', metadata: { name, namespace: 'acme' }, spec: spec ?? { foaf: { name: name.toUpperCase() } } });
const knows = (obj) => stmt(`alice-knows-${obj.name}`, 'acme', ref('acme', FOAF, 'Person', 'alice'), KNOWS, obj);
const bob = ref('acme', FOAF, 'Person', 'bob');

const link = (name, predicate = 'supports', target = 's1') => stmt(name, 'acme', ref('acme', 'eval.chthonios.org/v1', 'Evidence', 'c1-ev-1'),
  ref('eval', 'owl.chthonios.org/v1', 'ObjectProperty', predicate), ref('acme', CTX, 'Statement', target));

let fake;
let saved;
let work;
before(async () => {
  fake = await startFake({ statements: [...statements, link('c1-ev-1-supports-7', 'supports', 's9')], resources: [shortTitle], crds: [personCrd, statementCrd] });
  saved = { cwd: process.cwd(), HOME: process.env.HOME, XDG: process.env.XDG_CACHE_HOME, ns: process.env.CHTHONIOS_REFERENCE_NAMESPACES, base: process.env.CHTHONIOS_BASE };
  process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'check-home-'));
  delete process.env.XDG_CACHE_HOME;
  process.env.CHTHONIOS_REFERENCE_NAMESPACES = 'foaf';
  delete process.env.CHTHONIOS_BASE;
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'check-cwd-'));
  process.chdir(work);
});
after(async () => {
  process.chdir(saved.cwd);
  process.env.HOME = saved.HOME;
  for (const [k, v] of [['XDG_CACHE_HOME', saved.XDG], ['CHTHONIOS_REFERENCE_NAMESPACES', saved.ns], ['CHTHONIOS_BASE', saved.base]]) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  await fake.close();
});

async function runCheckOn(docs, extra = [], files = {}) {
  fs.writeFileSync('draft.yaml', docs.map((d) => YAML.stringify(d)).join('---\n'));
  for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); }
  let out = '';
  let err = '';
  const code = await runCheck(['draft.yaml', '--base', `${fake.baseUrl}`, ...extra], { out: (s) => { out += s; }, err: (s) => { err += s; } });
  return { code, out, err, errors: out.split('\n').filter((l) => l.startsWith('ERROR')) };
}

const FRAGMENTS = ['schema', 'resolves', 'range', 'domain', 'no kind'];

test('a valid statement passes', async () => {
  const r = await runCheckOn([person('alice'), person('bob'), knows(bob)]);
  assert.deepEqual(r.errors.filter((e) => FRAGMENTS.some((k) => e.includes(k))), []);
});

test('an unknown property fails the kind schema', async () => {
  const r = await runCheckOn([person('alice', { foaf: { nmae: 'Alice' } })]);
  assert.ok(r.errors.some((e) => e.includes('schema') && e.includes('nmae')), r.out);
});

test('a $ref to a ResourceSchema is resolved by its $id', async () => {
  const bad = await runCheckOn([person('alice', { dcterms: { title: 'far too long' } })]);
  assert.ok(bad.errors.some((e) => e.includes('schema')), bad.out);
  const ok = await runCheckOn([person('alice', { dcterms: { title: 'ok' } })]);
  assert.deepEqual(ok.errors.filter((e) => e.includes('schema')), []);
});

test('a dangling reference is reported', async () => {
  const r = await runCheckOn([person('alice'), knows(ref('acme', FOAF, 'Person', 'carol'))]);
  assert.ok(r.errors.some((e) => e.includes('resolves to nothing') && e.includes('carol')), r.out);
  assert.ok(r.out.includes("{'namespace': 'acme', 'apiVersion': 'foaf.chthonios.org/v1', 'kind': 'Person', 'name': 'carol'}"), r.out);
});

test('the range is checked from the service', async () => {
  const r = await runCheckOn([person('alice'), knows(AGENT)]);
  assert.ok(r.errors.some((e) => e.includes('range: foaf:knows expects foaf:Person')), r.out);
});

test('the domain is checked from the service', async () => {
  const s = stmt('x-knows-bob', 'acme', ref('acme', FOAF, 'Agent', 'x'), KNOWS, bob);
  const r = await runCheckOn([{ apiVersion: FOAF, kind: 'Agent', metadata: { name: 'x', namespace: 'acme' }, spec: {} }, person('bob'), s]);
  assert.ok(r.errors.some((e) => e.includes('domain: foaf:knows expects foaf:Person')), r.out);
});

test('a kind the service does not have is reported', async () => {
  const r = await runCheckOn([{ apiVersion: FOAF, kind: 'Gadget', metadata: { name: 'g', namespace: 'acme' }, spec: {} }]);
  assert.ok(r.errors.some((e) => e.includes('no kind Gadget in foaf.chthonios.org/v1')), r.out);
});

test('exit code is 1 when errors are found, 0 when clean', async () => {
  const bad = await runCheckOn([person('alice', { foaf: { nmae: 'Alice' } })]);
  assert.equal(bad.code, 1);
  assert.match(bad.out, /1 error\(s\), 0 warning\(s\)/);
  const clean = await runCheckOn([person('alice')]);
  assert.equal(clean.code, 0, clean.out);
  assert.match(clean.out, /1 documents, 0 Statements \(0 asserted, 0 status, 0 evidence links\)\nby status: - \| unbounded predicates: 0\nby graph: -\n0 error\(s\), 0 warning\(s\)\n$/);
});

test('names that differ only in case, and names over 128 characters, are errors', async () => {
  const r = await runCheckOn([person('alice'), person('Alice'), person('a'.repeat(129))]);
  assert.ok(r.errors.some((e) => e.includes('differs only in case from alice (the service merges them)')), r.out);
  assert.ok(r.errors.some((e) => e.includes('name is 129 characters (max 128)')), r.out);
});

const GRAPH = ref('acme', CTX, 'Statement', 'g1');
const STATUS = ref('context', CTX, 'ObjectProperty', 'status');
const draftConcept = ref('context', 'skos.chthonios.org/v1', 'Concept', 'draft');
function asserted(name, annotations, spec = {}) {
  const s = knows(bob);
  s.metadata = { name, namespace: 'acme', annotations };
  s.spec = { ...s.spec, context: GRAPH, ...spec };
  return s;
}
const statusOf = (name) => ({ ...stmt(`${name}-status`, 'acme', ref('acme', CTX, 'Statement', name), STATUS, draftConcept), spec: {
  subject: ref('acme', CTX, 'Statement', name), predicate: STATUS, object: draftConcept, context: GRAPH } });
const EV = 'context.chthonios.org/evidence';
const CLAIM = 'context.chthonios.org/claim';

test('evidence must be verbatim in the source; claims are cross-checked', async () => {
  const docs = [person('alice'), person('bob'),
    asserted('s1', { [EV]: 'Alice   KNOWS bob', [CLAIM]: 'c1' }), statusOf('s1'),
    asserted('s2', { [EV]: 'Alice hates bob', [CLAIM]: 'c9' })];
  const files = {
    'source/doc.txt': 'Intro. alice knows\nbob. Outro.',
    'claims/a.yaml': 'claims:\n  - {id: c1, status: draft, statements: [s1, ghost]}\n  - {id: c2, status: accepted}\n',
  };
  const r = await runCheckOn(docs, ['--source', 'source/doc.txt', '--claims', 'claims'], files);
  assert.ok(r.errors.some((e) => e.includes("Statement acme/s2: evidence isn't verbatim in the source: 'Alice hates bob'")), r.out);
  assert.ok(!r.errors.some((e) => e.includes('s1: evidence')), r.out);
  assert.ok(r.errors.some((e) => e.includes('s2: 0 status Statements (needs exactly one, named s2-status)')), r.out);
  assert.ok(r.errors.some((e) => e.includes("claim c9 (on s2) isn't in claims")), r.out);
  assert.ok(r.errors.some((e) => e.includes("claim c1 lists Statement ghost, which doesn't exist")), r.out);
  assert.match(r.out, /WARN {2}claim c2 is accepted but has no Statements/);
  assert.match(r.out, /claims by status: \{'draft': 1, 'accepted': 1\}/);
  assert.match(r.out, /by status: \{'draft': 1\} \| unbounded predicates: 0/);
});

test("a Statement's name leaves room for the name of its Assessment", async () => {
  const [ok, long] = ['s'.repeat(117), 't'.repeat(118)];
  const ann = { [EV]: 'x', [CLAIM]: 'c1' };
  const r = await runCheckOn([person('alice'), person('bob'), ...[ok, long].flatMap((n) => [asserted(n, ann), statusOf(n)])]);
  const named = r.errors.filter((e) => e.includes('characters'));
  assert.equal(named.length, 1, r.out);
  assert.match(named[0], /Statement acme\/t{40}\.\.\.: name is 118 characters \(max 117, because eval adds "-assessment"\)/);
});

test("an evidence link's name is refused only when it is too long or another link has it", async () => {
  const run = async (...links) => {
    const { out } = await runCheckOn([person('alice'), person('bob'), ...links.map((d) => ({ ...d, spec: { ...d.spec, context: ref('acme', 'prov.chthonios.org/v1', 'Entity', 'g') } }))]);
    return out.split('\n').filter((l) => /evidence link|is another link|characters \(max|defined twice/.test(l) && !/^\d+ documents/.test(l));
  };
  assert.deepEqual(await run(link('c1-ev-1-supports-s1'), link('C1-ev-1-refutes-S1', 'refutes'), link('c1-ev-1-supports-12')), []);
  // The Chthonios server has this number for another target.
  assert.deepEqual(await run(link('c1-ev-1-supports-7')), ['ERROR Statement acme/c1-ev-1-supports-7: this name is another link\'s on the Chthonios server, to acme:s9']);
  assert.deepEqual(await run(link('c1-ev-1-supports-7', 'supports', 's9')), []);
  // Another form is allowed, and said once.
  assert.deepEqual(await run(link('c1-ev-1-supports-9f3a'), link('c1-ev-1-supports-9f3b', 'supports', 's2')),
    ["WARN  2 evidence links are named neither <evidence>-supports-<target> nor <evidence>-supports-<n> (such as c1-ev-1-supports-9f3a)"]);
  assert.match((await run(link(`c1-ev-1-supports-${'s'.repeat(117)}`, 'supports', 's'.repeat(117))))[0], /^ERROR .*name is 134 characters \(max 128\)/);
  assert.match((await run(link('c1-ev-1-supports-1'), link('c1-ev-1-supports-1', 'supports', 's2')))[0], /defined twice/);
});

test('a claim whose Statement has no spec lists its errors', async () => {
  const [u] = splitUnits('Alice knows Bob.');
  const bare = { apiVersion: CTX, kind: 'Statement', metadata: { name: 'bare', namespace: 'acme', annotations: { [EV]: 'Alice knows Bob.', [CLAIM]: 'c1' } } };
  const r = await runCheckOn([bare], ['--source', 'source/bare.md', '--claims', 'bare', '--ledger', 'bare-ledger'], { 'source/bare.md': 'Alice knows Bob.',
    'bare/s01.yaml': YAML.stringify({ units: [u.id, u.id], claims: [{ id: 'c1', unit: u.id, evidence: 'Alice knows Bob.', status: 'draft', statements: ['bare'] }] }) });
  assert.equal(r.code, 1, r.out);
  assert.ok(r.errors.some((e) => e.includes('acme/bare: no spec.context')), r.out);
});

test('a subject that a judge would see without its name is a warning', async () => {
  const source = 'Fair use is a defence. Alice knows Bob. Alice met Bob in Leeds.\n';
  const units = splitUnits(source);
  const RDFS = (value) => ({ rdfs: { label: EN(value) } });
  const concept = (name, spec) => ({ apiVersion: 'skos.chthonios.org/v1', kind: 'Concept', metadata: { name, namespace: 'acme' }, spec });
  const at = (doc) => ref('acme', doc.apiVersion, doc.kind, doc.metadata.name);
  const things = [person('alice', RDFS('alice')), person('bob', { foaf: { name: 'Bob' } }), concept('fair-use', { skos: { prefLabel: EN('Fair use') } }),
    concept('defence', RDFS('Defences')), person('meeting', RDFS('Alice and Bob meet'))];
  const [alice, bobby, fair, defence, meeting] = things.map(at);
  const rows = [['c1', 0, fair, 'a'], ['c1', 0, defence, 'b'], ['c2', 1, alice, 'c'], ['c2', 1, bobby, 'd'], ['c3', 2, meeting, 'e'], ['c3', 2, meeting, 'f'], ['c4', 2, bobby, 'g']];
  const docs = [...things, ...rows.flatMap(([c, , subject, n]) => [asserted(n, { [EV]: 'x', [CLAIM]: c }, { subject }), statusOf(n)])];
  const claims = ['c1', 'c2', 'c3', 'c4'].map((id) => ({ id, unit: units[rows.find((r) => r[0] === id)[1]].id, evidence: 'x', status: 'draft', statements: rows.filter((r) => r[0] === id).map((r) => r[3]) }));
  const run = (list) => runCheckOn(docs, ['--source', 'source/seen.md', '--claims', 'seen', '--ledger', 'seen-ledger'],
    { 'source/seen.md': source, 'seen/s01.yaml': YAML.stringify({ units: [units[0].id, units.at(-1).id], claims: list }) });
  const seen = (r) => r.out.split('\n').filter((l) => l.includes('a judge sees'));
  const masked = seen(await run(claims));
  assert.deepEqual(masked, [
    'WARN  a judge sees acme:fair-use without its name in claim c1: it has no rdfs.label',
    'WARN  a judge sees acme:defence without its name in claim c1: its rdfs.label \'Defences\' isn\'t word for word in one unit of seen.md',
    'WARN  a judge sees acme:bob without its name in claims c2, c4: it has no rdfs.label',
  ]);
  const listed = seen(await run(claims.map((c) => (c.id === 'c3' ? { ...c, entities: ['meeting'] } : c))));
  assert.ok(listed.some((l) => l.includes('acme:meeting')), 'a node told by its parts needs no name, unless the claim lists it as an entity');
  // A check judges no claim made only of types, but its unit's text shows it.
  const type = { predicate: ref('rdf', 'rdf.chthonios.org/v1', 'Property', 'type'), object: ref('foaf', 'owl.chthonios.org/v1', 'Class', 'Person') };
  const typed = await runCheckOn([person('bob'), asserted('t', { [EV]: 'x', [CLAIM]: 'c5' }, { subject: bobby, ...type }), statusOf('t')],
    ['--source', 'source/seen.md', '--claims', 'typed', '--ledger', 'typed-ledger'], { 'source/seen.md': source,
      'typed/s01.yaml': YAML.stringify({ units: [units[0].id, units.at(-1).id], claims: [{ id: 'c5', unit: units[1].id, evidence: 'x', status: 'draft', statements: ['t'] }] }) });
  assert.deepEqual(seen(typed), ['WARN  a judge sees acme:bob without its name in claim c5 (only types, so seen only in its unit): it has no rdfs.label']);
});

const SOURCE = 'context.chthonios.org/source';
const BIBO = 'bibo.chthonios.org/v1';
const part = (name) => ({ apiVersion: BIBO, kind: 'DocumentPart', metadata: { name, namespace: 'acme' }, spec: {} });
const partKey = (name) => `${BIBO}/acme/DocumentPart/${name}`;

test('a Statement names the section it comes from, the same one throughout a segment', async () => {
  const placed = (name, source) => [asserted(name, { [EV]: 'x', [CLAIM]: 'c1', ...(source && { [SOURCE]: source }) }), statusOf(name)];
  const run = (list, statements) => runCheckOn([person('alice'), person('bob'), part('s01'), part('s02'), ...list], ['--claims', 'parts'],
    { 'parts/s01.yaml': YAML.stringify({ claims: [{ id: 'c1', status: 'draft', statements }] }) });
  const bySource = (r) => r.errors.filter((e) => e.includes(SOURCE) || e.includes('document parts'));

  const good = await run([...placed('s1', partKey('s01')), ...placed('s2', partKey('s01'))], ['s1', 's2']);
  assert.deepEqual(bySource(good), []);
  assert.doesNotMatch(good.out, /nothing says which part/);

  const none = await run([...placed('s1'), ...placed('s2')], ['s1', 's2']);
  assert.deepEqual(bySource(none), []);
  assert.match(none.out, /WARN {2}2 Statements have no context\.chthonios\.org\/source annotation/);

  assert.match(bySource(await run(placed('s1', 's01'), ['s1']))[0], /isn't a full key/);
  assert.match(bySource(await run(placed('s1', partKey('s99')), ['s1']))[0], /resolves to nothing/);
  assert.match(bySource(await run([...placed('s1', partKey('s01')), ...placed('s2', partKey('s02'))], ['s1', 's2']))[0],
    /s01\.yaml: one segment, but its Statements name 2 document parts/);
});

test('a second graph is questioned, unless it holds what someone is reported to say', async () => {
  const graph = (name) => ref('acme', 'prov.chthonios.org/v1', 'Entity', name);
  const inGraph = (name, g) => {
    const status = statusOf(name);
    return [asserted(name, { [EV]: 'x', [CLAIM]: 'c1' }, { context: graph(g) }), { ...status, spec: { ...status.spec, context: graph(g) } }];
  };
  const attribution = asserted('who', { [EV]: 'x', [CLAIM]: 'c1' }, { context: graph('g-acme'), subject: graph('g-quoted'),
    predicate: ref('prov', 'owl.chthonios.org/v1', 'ObjectProperty', 'wasAttributedTo') });
  const run = (docs) => runCheckOn([person('alice'), person('bob'), ...docs]);
  const question = /WARN {2}the corpus's own claims are in 2 graphs \(g-acme, g-quoted\)/;
  assert.match((await run([...inGraph('s1', 'g-acme'), ...inGraph('s2', 'g-quoted')])).out, question);
  assert.doesNotMatch((await run([...inGraph('s1', 'g-acme'), ...inGraph('s2', 'g-quoted'), attribution])).out, /own claims are in/);
  assert.doesNotMatch((await run(inGraph('s1', 'g-acme'))).out, /own claims are in/);
});

test('literals that do not parse, and long ones, are reported', async () => {
  const lit = (name, value, datatype) => asserted(name, { [EV]: 'x', [CLAIM]: 'c' }, { object: { value, datatype } });
  const r = await runCheckOn([person('alice'), lit('l1', '2020-13-45', 'xsd:date'), lit('l2', 'abc', 'xsd:integer'),
    lit('l3', '2020-02-29', 'xsd:date'), lit('l4', 'x'.repeat(161), 'xsd:string')]);
  assert.ok(r.errors.some((e) => e.includes("literal '2020-13-45' isn't a valid xsd:date")), r.out);
  assert.ok(r.errors.some((e) => e.includes("literal 'abc' isn't a valid xsd:integer")), r.out);
  assert.ok(!r.errors.some((e) => e.includes('2020-02-29')), r.out);
  assert.match(r.out, /WARN {2}Statement acme\/l4: 161-character literal object/);
});

test('--offline needs a cached catalogue and does not look references up', async () => {
  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'check-cache-'));
  const home = process.env.HOME;
  process.env.HOME = fresh;
  try {
    const none = await runCheckOn([person('alice')], ['--offline']);
    assert.equal(none.code, 1);
    assert.match(none.err, /--offline needs a cached catalogue for http:\/\/127\.0\.0\.1:\d+: run once without --offline/);
    await runCheckOn([person('alice')]);
    const n = fake.requests.length;
    const r = await runCheckOn([person('alice'), knows(ref('acme', FOAF, 'Person', 'carol'))], ['--offline']);
    assert.ok(r.errors.some((e) => e.includes('unresolved (offline)')), r.out);
    assert.equal(fake.requests.length, n);
  } finally {
    process.env.HOME = home;
  }
});

test('usage errors exit 2', async () => {
  let err = '';
  assert.equal(await runCheck([], { out() {}, err: (s) => { err += s; } }), 2);
  assert.match(err, /usage: check/);
});

test('schema messages are worded as jsonschema words them', async () => {
  const long = await runCheckOn([person('alice', { dcterms: { title: 'far too long' } })]);
  assert.ok(long.errors.some((e) => e.endsWith("schema: 'far too long' is too long at spec/dcterms/title")), long.out);
  const any = await runCheckOn([person('alice', { dcterms: { alt: 1.5 } })]);
  const hits = any.errors.filter((e) => e.includes('schema:'));
  assert.deepEqual(hits.map((e) => e.replace(/^.*schema: /, '')), ['1.5 is not valid under any of the given schemas at spec/dcterms/alt']);
  const extra = await runCheckOn([person('alice', { foaf: { a: 1, b: 2 } })]);
  assert.ok(extra.errors.some((e) => e.includes("Additional properties are not allowed ('a', 'b' were unexpected) at spec/foaf")), extra.out);
  assert.equal(extra.errors.filter((e) => e.includes('schema:')).length, 1, extra.out);
});

test('malformed YAML exits 1 and names the file', async () => {
  fs.writeFileSync('bad.yaml', 'a: 1\nb: [1,\nc: 2\n');
  let err = '';
  const code = await runCheck(['bad.yaml', '--base', fake.baseUrl], { out() {}, err: (s) => { err += s; } });
  assert.equal(code, 1);
  assert.match(err, /^bad\.yaml:\d+: /);
});

test('--ledger fails on every part of the source that is dropped', async () => {
  const source = 'Except in emergencies, suppliers must: notify the Trust within 2 days; retain records for 7 years; and not subcontract without consent.\n';
  const [lead, ...parts] = splitUnits(source);
  const quotes = ['notify the Trust within 2 days', 'retain records for 7 years', 'not subcontract without consent'];
  const claims = quotes.map((evidence, i) => ({ id: `c${i}`, unit: parts[i].id, context: [lead.id], evidence, status: 'draft', statements: [`d${i}`] }));
  const docs = [person('alice'), person('bob'), ...quotes.flatMap((q, i) => [asserted(`d${i}`, { [EV]: q, [CLAIM]: `c${i}` }), statusOf(`d${i}`)])];
  const args = ['--source', 'source/rules.md', '--claims', 'rules', '--ledger', 'ledger', '--complete'];
  const run = (list) => runCheckOn(docs, args, { 'source/rules.md': source, 'rules/s01.yaml': YAML.stringify({ units: [lead.id, parts[2].id], claims: list }) });
  const ledgerErrors = (r) => r.errors.filter((e) => e.includes('rules.md u') || e.includes('s01.yaml'));

  const ok = await run(claims);
  assert.deepEqual(ledgerErrors(ok), [], ok.out);
  assert.match(ok.out, /ledger rules\.md: 4 units: 4 claimed, 0 skipped, 0 gap, 0 unexamined/);
  const [file] = fs.readdirSync('ledger');
  assert.match(file, /^rules\.md\.[0-9a-f]{8}\.ledger\.json$/);
  assert.equal(JSON.parse(fs.readFileSync(path.join('ledger', file), 'utf8')).counts.claimed, 4);

  for (let i = 0; i < 3; i++) {
    const dropped = await run(claims.filter((_, n) => n !== i));
    assert.ok(ledgerErrors(dropped).some((e) => e.includes(parts[i].id)), dropped.out);
    const noException = await run(claims.map((c, n) => (n === i ? { ...c, context: [] } : c)));
    assert.ok(ledgerErrors(noException).some((e) => e.includes(`c${i} doesn't cite its lead-in`)), noException.out);
  }
});

test('--made-by is stored in the ledger, and without it the ledger is byte for byte as before', async () => {
  const [u] = splitUnits('Alice knows Bob.');
  const files = { 'source/m.md': 'Alice knows Bob.', 'made/s01.yaml': YAML.stringify({ units: [u.id], claims: [], skipped: [{ units: [u.id], reason: 'known' }] }) };
  const ledger = async (...more) => {
    fs.rmSync('made-ledger', { recursive: true, force: true });
    const r = await runCheckOn([person('alice')], ['--source', 'source/m.md', '--claims', 'made', '--ledger', 'made-ledger', ...more], files);
    assert.notEqual(r.code, 2, r.out);
    return fs.readFileSync(path.join('made-ledger', fs.readdirSync('made-ledger')[0]), 'utf8');
  };
  const sha256 = createHash('sha256').update(files['source/m.md']).digest('hex');
  const plain = { format: 'chthonios-ledger/1', splitter: SPLITTER, source: { name: 'm.md', sha256 },
    counts: { structure: 0, claimed: 0, skipped: 1, gap: 0, unexamined: 0 },
    units: [{ id: u.id, kind: u.kind, range: u.range, lines: u.lines, parent: u.parent, state: 'skipped', reason: 'known' }] };
  assert.equal(await ledger(), `${JSON.stringify(plain, null, 1)}\n`);
  assert.equal(JSON.parse(await ledger('--made-by', 'a-model; chth-ctx-ingest 1')).madeBy, 'a-model; chth-ctx-ingest 1');
  assert.equal((await runCheckOn([person('alice')], ['--made-by', 'x'])).code, 2);
  assert.equal((await runCheckOn([person('alice')], ['--source', 'source/m.md', '--claims', 'made', '--ledger', 'made-ledger', '--made-by', ' '], files)).code, 2);
});

test('--ledger needs a source and claims, and its absence is pointed out', async () => {
  assert.equal((await runCheckOn([person('alice')], ['--ledger', 'ledger'])).code, 2);
  assert.equal((await runCheckOn([person('alice')], ['--complete'])).code, 2);
  const r = await runCheckOn([person('alice')], ['--source', 'source/doc.txt', '--claims', 'none'], { 'source/doc.txt': 'x' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /WARN {2}the source is not accounted for: pass --ledger DIR/);
});

test('a negated claim may not assert what it denies', async () => {
  const OWL = 'owl.chthonios.org/v1';
  const node = ref('acme', OWL, 'NegativePropertyAssertion', 'not-alice-knows-bob');
  const owl = (name) => ref('owl', 'rdf.chthonios.org/v1', 'Property', name);
  const part = (name, predicate, object) => ({ ...stmt(name, 'acme', node, predicate, object), metadata: { name, namespace: 'acme', annotations: { [CLAIM]: 'c1', [EV]: 'x' } } });
  const alice = ref('acme', FOAF, 'Person', 'alice');
  const bob = ref('acme', FOAF, 'Person', 'bob');
  const parts = [part('n1', owl('sourceIndividual'), alice), part('n2', owl('assertionProperty'), KNOWS), part('n3', owl('targetIndividual'), bob)];
  const plain = { ...part('p1', KNOWS, bob) };
  plain.spec.subject = alice;
  const run = (docs) => runCheckOn([person('alice'), person('bob'), ...docs], ['--claims', 'neg'],
    { 'neg/s01.yaml': YAML.stringify({ claims: [{ id: 'c1', modality: 'negated', status: 'draft', statements: docs.map((d) => d.metadata.name) }] }) });
  assert.doesNotMatch((await run(parts)).out, /is negated/);
  const both = await run([...parts, plain]);
  assert.equal(both.code, 1);
  assert.match(both.out, /claim c1 is negated, but Statement p1 asserts what it denies/);
  assert.match((await run([plain])).out, /claim c1 is negated, but no owl:NegativePropertyAssertion/);
  assert.match((await run(parts.slice(0, 2))).out, /no owl:NegativePropertyAssertion/);
});
