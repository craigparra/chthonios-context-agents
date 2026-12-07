import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { LABEL, REL_TYPE, STATEMENT_GROUP, buildRows, curie, dedupe, isRef, literalText, statementRef, uid } from '../../src/tools/neo4j/mapping.js';
import { readYamlDocs } from '../../src/tools/yaml.js';
import { statementsIn } from '../../src/tools/load.js';

// Port of skills/neo4j-export/scripts/test_mapping.py.
const FIXTURES = path.resolve(import.meta.dirname, '../fixtures/neo4j'); // three vocabularies' generated Statements (vann, dcam, bcp14)
const SG = 'context.chthonios.org/v1';
const NOW = '2026-12-04T00:00:00Z';

const ref = (namespace, apiVersion, kind, name) => ({ namespace, apiVersion, kind, name });
const FOAF_PERSON = ref('foaf', 'owl.chthonios.org/v1', 'Class', 'Person');
const OWL_CLASS = ref('owl', 'rdfs.chthonios.org/v1', 'Class', 'Class');
const RDF_TYPE = ref('rdf', 'rdf.chthonios.org/v1', 'Property', 'type');
const RDFS_LABEL = ref('rdfs', 'rdf.chthonios.org/v1', 'Property', 'label');

function st(name, s, p, o, ns = 'foaf', context = undefined) {
  const spec = { subject: s, predicate: p, object: o };
  if (context !== undefined) spec.context = context;
  return { apiVersion: SG, kind: 'Statement', metadata: { name, namespace: ns }, spec };
}
const suid = (ns, name) => `${SG}/${ns}/Statement/${name}`;

test('constants', () => {
  assert.equal(STATEMENT_GROUP, SG);
  assert.ok(REL_TYPE.test('rdf:type'));
  assert.ok(!REL_TYPE.test('bad name'));
  assert.deepEqual(statementRef(st('a', FOAF_PERSON, RDF_TYPE, OWL_CLASS)), ref('foaf', SG, 'Statement', 'a'));
  assert.ok(isRef(OWL_CLASS) && !isRef('x') && !isRef(null) && !isRef({ value: 'x' }) && !isRef([]));
  assert.equal(literalText(false), 'false');
});

test('uid and curie', () => {
  const r = ref('owl', 'rdfs.chthonios.org/v1', 'Class', 'Ontology');
  assert.equal(uid(r), 'rdfs.chthonios.org/v1/owl/Class/Ontology');
  assert.equal(curie(r), 'owl:Ontology');
});

test('ref object makes rel', () => {
  const rows = buildRows([st('a', FOAF_PERSON, RDF_TYPE, OWL_CLASS)], NOW);
  assert.deepEqual(rows.rels['rdf:type'], [{
    start: uid(FOAF_PERSON), end: uid(OWL_CLASS), statement: suid('foaf', 'a'), namespace: 'foaf', context: null }]);
  const s = rows.statements[0];
  assert.equal(s.object_kind, 'ref');
  assert.equal(s.object_uid, uid(OWL_CLASS));
  assert.equal(s.subject_uid, uid(FOAF_PERSON));
  assert.equal(s.predicate_uid, uid(RDF_TYPE));
  assert.equal(s.predicate, 'rdf:type');
  assert.equal(s.loaded_at, NOW);
  assert.equal(rows.nodes, rows.resources);
});

test('literal object', () => {
  let rows = buildRows([st('a', FOAF_PERSON, RDFS_LABEL, { value: 'x', language: 'en' })], NOW);
  assert.deepEqual(rows.rels, {});
  assert.deepEqual(rows.literals['rdfs:label'], [{ uid: uid(FOAF_PERSON), value: 'x' }]);
  let s = rows.statements[0];
  assert.deepEqual([s.object_kind, s.value, s.language, s.datatype], ['literal', 'x', 'en', null]);
  for (const [v, text] of [['plain', 'plain'], [true, 'true'], [3, '3']]) {
    rows = buildRows([st('b', FOAF_PERSON, RDFS_LABEL, v)], NOW);
    assert.equal(rows.statements[0].object_kind, 'literal');
    assert.equal(rows.literals['rdfs:label'][0].value, text);
  }
});

test('blank object', () => {
  const obj = { owl: { unionOf: { '@list': ['rdf:List'] } } };
  const rows = buildRows([st('a', FOAF_PERSON, RDF_TYPE, obj)], NOW);
  const s = rows.statements[0];
  assert.equal(s.object_kind, 'blank');
  assert.deepEqual(JSON.parse(s.object_json), obj);
  assert.deepEqual(rows.rels, {});
  assert.deepEqual(rows.literals, {});
});

test('blank object json is sorted, compact and ASCII, as json.dumps writes it', () => {
  const rows = buildRows([st('a', FOAF_PERSON, RDF_TYPE, { b: ['é', 1], a: null })], NOW);
  assert.equal(rows.statements[0].object_json, '{"a":null,"b":["\\u00e9",1]}');
});

test('statement reference is the statement uid', () => {
  const a = st('a', FOAF_PERSON, RDF_TYPE, OWL_CLASS);
  const b = st('b', ref('foaf', SG, 'Statement', 'a'), RDFS_LABEL, 'about a');
  const rows = buildRows([a, b], NOW);
  const sb = rows.statements.find((s) => s.uid === suid('foaf', 'b'));
  assert.equal(sb.subject_uid, suid('foaf', 'a'));
  assert.equal(Object.keys(rows.resources).filter((u) => u === suid('foaf', 'a')).length, 1);
  // resources: Person, Class, type, label, statement a, statement b
  assert.equal(Object.keys(rows.resources).length, 6);
});

test('same name in a different group is distinct', () => {
  const rdfsClass = ref('rdfs', 'rdfs.chthonios.org/v1', 'Class', 'Class');
  const owlClass = ref('rdfs', 'owl.chthonios.org/v1', 'Class', 'Class');
  const rows = buildRows([st('a', FOAF_PERSON, RDF_TYPE, rdfsClass), st('b', FOAF_PERSON, RDF_TYPE, owlClass)], NOW);
  assert.ok(uid(rdfsClass) in rows.resources);
  assert.ok(uid(owlClass) in rows.resources);
  assert.notEqual(uid(rdfsClass), uid(owlClass));
});

test('context ref and text', () => {
  const g = ref('acme', 'owl.chthonios.org/v1', 'Graph', 'g1');
  let rows = buildRows([st('a', FOAF_PERSON, RDF_TYPE, OWL_CLASS, 'foaf', g)], NOW);
  assert.equal(rows.statements[0].context_uid, uid(g));
  assert.equal(rows.statements[0].context_text, null);
  assert.equal(rows.rels['rdf:type'][0].context, uid(g));
  assert.ok(uid(g) in rows.resources);
  rows = buildRows([st('a', FOAF_PERSON, RDF_TYPE, OWL_CLASS, 'foaf', 'a note')], NOW);
  assert.equal(rows.statements[0].context_text, 'a note');
  assert.equal(rows.statements[0].context_uid, null);
  assert.equal(rows.rels['rdf:type'][0].context, 'a note');
});

test('bad predicate is skipped', () => {
  const bad = ref('foaf', 'rdf.chthonios.org/v1', 'Property', 'bad name');
  const rows = buildRows([st('a', FOAF_PERSON, bad, OWL_CLASS), st('b', FOAF_PERSON, bad, 'lit')], NOW);
  assert.deepEqual(rows.rels, {});
  assert.deepEqual(rows.literals, {});
  assert.deepEqual(rows.skipped.map(([u]) => u), [suid('foaf', 'a'), suid('foaf', 'b')]);
  assert.equal(rows.statements.length, 2);
});

test('free-text predicate', () => {
  const rows = buildRows([
    st('a', FOAF_PERSON, 'vs:term_status', 'stable'),
    st('b', FOAF_PERSON, 'schema:rangeIncludes', OWL_CLASS),
    st('c', FOAF_PERSON, 'is related to', OWL_CLASS)], NOW);
  const [a, , c] = rows.statements;
  assert.deepEqual([a.predicate, a.predicate_uid], ['vs:term_status', null]);
  assert.deepEqual(rows.literals['vs:term_status'], [{ uid: uid(FOAF_PERSON), value: 'stable' }]);
  assert.equal(rows.rels['schema:rangeIncludes'][0].statement, suid('foaf', 'b'));
  assert.deepEqual(rows.skipped.map(([u]) => u), [suid('foaf', 'c')]);
  assert.equal(c.predicate, 'is related to');
  // no resource node for a free-text predicate
  assert.equal(Object.keys(rows.resources).length, 5);
});

test('reference without apiVersion', () => {
  // The reference schema requires only kind and name.
  const r = { namespace: 'context', kind: 'Resource', name: 'craig-parra' };
  assert.equal(uid(r), '/context/Resource/craig-parra');
  assert.equal(uid({ kind: 'Resource', name: 'x' }), '//Resource/x');
  const rows = buildRows([st('a', r, 'is married to', { kind: 'Resource', name: 'x' }, 'context')], NOW);
  const s = rows.statements[0];
  assert.deepEqual([s.subject_uid, s.object_uid, s.object_kind], ['/context/Resource/craig-parra', '//Resource/x', 'ref']);
  assert.equal(rows.resources['/context/Resource/craig-parra'].apiVersion, '');
});

test('date literal', () => {
  // A YAML reader may hand over Date objects; a date at midnight UTC is a date, otherwise a date-time.
  const rows = buildRows([
    st('a', FOAF_PERSON, RDFS_LABEL, new Date('2004-01-01T00:00:00Z')),
    st('b', FOAF_PERSON, RDFS_LABEL, { value: new Date('2004-01-01T12:00:00Z') })], NOW);
  assert.deepEqual(rows.statements.map((s) => s.object_kind), ['literal', 'literal']);
  assert.deepEqual(rows.statements.map((s) => s.value), ['2004-01-01', '2004-01-01T12:00:00']);
});

test('kind label is validated', () => {
  assert.ok(LABEL.test('Class'));
  assert.ok(!LABEL.test('Bad-Kind'));
  assert.ok(!LABEL.test('X`) DETACH DELETE n //'));
});

test('literal values are deduplicated', () => {
  const rows = buildRows([
    st('a', FOAF_PERSON, RDFS_LABEL, 'Person'),
    st('b', FOAF_PERSON, RDFS_LABEL, { value: 'Person', language: 'en' })], NOW);
  assert.deepEqual(rows.literals['rdfs:label'], [{ uid: uid(FOAF_PERSON), value: 'Person' }]);
});

test('dedupe by namespace and name', () => {
  const first = st('a', FOAF_PERSON, RDF_TYPE, OWL_CLASS);
  const second = st('a', FOAF_PERSON, RDFS_LABEL, 'other');
  const otherNs = st('a', FOAF_PERSON, RDF_TYPE, OWL_CLASS, 'acme');
  assert.deepEqual(dedupe([first, second, otherNs]), [first, otherNs]);
});

test('real files parse', () => {
  const files = fs.readdirSync(FIXTURES).sort().map((d) => path.join(FIXTURES, d, 'statements.yaml')).filter((f) => fs.existsSync(f));
  assert.equal(files.length, 3);
  const expected = files.reduce((n, f) => n + (fs.readFileSync(f, 'utf8').match(/^kind: Statement$/gm) ?? []).length, 0);
  const statements = files.flatMap((f) => readYamlDocs(f).flatMap(statementsIn));
  const rows = buildRows(dedupe(statements), NOW);
  assert.equal(rows.statements.length, expected);
  assert.deepEqual(rows.skipped, []);
});

test('numbers: integer-valued floats have no .0 (documented deviation from load.py); null is None', () => {
  assert.equal(literalText(1.0), '1');
  assert.equal(literalText(2.5), '2.5');
  assert.equal(literalText(null), 'None');
  const lit = buildRows([st('a', FOAF_PERSON, RDFS_LABEL, { value: 1.0 })], NOW).statements[0];
  assert.deepEqual([lit.object_kind, lit.value, lit.object_json], ['literal', '1', null]);
  const blank = buildRows([st('b', FOAF_PERSON, RDF_TYPE, { a: 1.0, b: 2.5 })], NOW).statements[0];
  assert.equal(blank.object_json, '{"a":1,"b":2.5}');
});
