import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildCatalogue, category, searchTerms, getTerm, subTerms } from '../../src/mcp/catalogue.js';

const statements = JSON.parse(fs.readFileSync(new URL('./fixtures/statements.json', import.meta.url), 'utf8'));
const ctxRes = JSON.parse(fs.readFileSync(new URL('./fixtures/context-status.json', import.meta.url), 'utf8'));
const orgRes = {
  apiVersion: 'owl.chthonios.org/v1', kind: 'ObjectProperty',
  metadata: { name: 'organization-2', namespace: 'org', annotations: { 'rdf.chthonios.org/curie': 'org:organization' } }, spec: {},
};
const opts = { baseUrl: 'http://x/iac', builtAt: 1, resources: [orgRes, ...ctxRes] };
const cat = buildCatalogue(statements, opts);

test('category by kind', () => {
  assert.equal(category('Class'), 'class');
  assert.equal(category('Datatype'), 'class');
  assert.equal(category('ObjectProperty'), 'property');
  assert.equal(category('Concept'), 'individual');
});

test('foaf:Person is a class with label and subClassOf', () => {
  const r = getTerm(cat, 'foaf:Person');
  assert.ok(r.term, JSON.stringify(r));
  assert.equal(r.term.category, 'class');
  assert.equal(r.term.label, 'Person');
  assert.ok(r.term.subClassOf.length > 0);
  assert.ok(r.term.types.length > 0);
});

test('the renamed curie comes from the resource annotation', () => {
  assert.equal(getTerm(cat, 'org:organization').term.curie, 'org:organization');
  assert.equal(getTerm(buildCatalogue(statements, { baseUrl: 'x', builtAt: 1 }), 'org:organization').term, undefined);
});

test('org:organization resolves to name organization-2; org:organization-2 resolves too', () => {
  const a = getTerm(cat, 'org:organization');
  const b = getTerm(cat, 'org:organization-2');
  assert.equal(a.term.ref.name, 'organization-2');
  assert.equal(a.term.curie, 'org:organization');
  assert.equal(b.term.key, a.term.key);
});

test('headOf has domain and range as keys', () => {
  const t = getTerm(cat, 'org:headOf').term;
  assert.equal(t.category, 'property');
  assert.ok(t.domain.length > 0 && t.range.length > 0);
  assert.match(t.domain[0], /^[^/]+\.[^/]+\/v1\/[^/]+\/[^/]+\/[^/]+$/);
});

test('search "head" property finds org:headOf first', () => {
  const hits = searchTerms(cat, ['head'], { category: 'property' });
  assert.equal(hits[0].curie, 'org:headOf');
});

test('search requires every word, filters by namespace, limits', () => {
  assert.deepEqual(searchTerms(cat, ['head', 'zzzzzz']), []);
  assert.ok(searchTerms(cat, ['person'], { namespaces: ['foaf'] }).every((t) => t.key.includes('/foaf/')));
  assert.ok(searchTerms(cat, ['a'], { limit: 2 }).length <= 2);
});

test('context:candidate resolves from resources with no Statements', () => {
  assert.equal(getTerm(cat, 'context:status').term.category, 'property');
  const c = getTerm(cat, 'context:candidate').term;
  assert.equal(c.category, 'individual');
  assert.equal(c.label, 'candidate');
  assert.deepEqual(c.inScheme, ['skos.chthonios.org/v1/context/ConceptScheme/StatementStatus']);
  assert.deepEqual(getTerm(cat, 'context:status').term.range, ['owl.chthonios.org/v1/skos/Class/Concept']);
});

test('statement values win over resource values', () => {
  const pr = getTerm(cat, 'foaf:Person').term.ref;
  const r = { apiVersion: pr.apiVersion, kind: pr.kind, metadata: { name: 'Person', namespace: 'foaf' }, spec: { rdfs: { label: 'Other', comment: 'Resource comment' } } };
  const t = getTerm(buildCatalogue(statements, { ...opts, resources: [r] }), 'foaf:Person').term;
  assert.equal(t.label, 'Person');
  assert.equal(t.comment, 'A person.');
});

test('getTerm unknown returns candidates, never a term', () => {
  const r = getTerm(cat, 'foaf:Persn');
  assert.equal(r.term, undefined);
  assert.ok(Array.isArray(r.candidates));
  assert.equal(getTerm(cat, 'nonsense:zzzz').candidates.length, 0);
});

test('getTerm ambiguous returns all candidates', () => {
  const mk = (kind, api) => ({
    apiVersion: 'context.chthonios.org/v1', kind: 'Statement', metadata: { name: `dup-${kind}`, namespace: 'foaf' },
    spec: {
      subject: { namespace: 'foaf', apiVersion: api, kind, name: 'dup' },
      predicate: { namespace: 'rdfs', apiVersion: 'rdf.chthonios.org/v1', kind: 'Property', name: 'label' },
      object: 'Dup',
    },
  });
  const c = buildCatalogue([mk('Class', 'rdfs.chthonios.org/v1'), mk('ObjectProperty', 'owl.chthonios.org/v1')], opts);
  const r = getTerm(c, 'foaf:dup');
  assert.equal(r.term, undefined);
  assert.equal(r.candidates.length, 2);
});

test('getTerm accepts an index key', () => {
  const k = getTerm(cat, 'org:headOf').term.key;
  assert.equal(getTerm(cat, k).term.key, k);
});

test('statements about statements and non-ref subjects are not terms', () => {
  const s = [{
    apiVersion: 'context.chthonios.org/v1', kind: 'Statement', metadata: { name: 'x', namespace: 'foaf' },
    spec: {
      subject: { namespace: 'foaf', apiVersion: 'context.chthonios.org/v1', kind: 'Statement', name: 'y' },
      predicate: { namespace: 'rdfs', apiVersion: 'rdf.chthonios.org/v1', kind: 'Property', name: 'label' }, object: 'L',
    },
  }, { apiVersion: 'context.chthonios.org/v1', kind: 'Statement', metadata: { name: 'z', namespace: 'foaf' }, spec: { subject: 'str', predicate: 'p', object: 'o' } }];
  assert.deepEqual(buildCatalogue(s, { ...opts, resources: [] }).terms, {});
});

test('subTerms', () => {
  const personKey = getTerm(cat, 'foaf:Person').term.key;
  const sup = getTerm(cat, 'foaf:Person').term.subClassOf[0];
  assert.ok(subTerms(cat, sup).includes(personKey));
});

test('search does not match the curie prefix', () => {
  const r = { apiVersion: 'owl.chthonios.org/v1', kind: 'Class', metadata: { name: 'abc', namespace: 'zzz' }, spec: {} };
  const c = buildCatalogue([], { ...opts, resources: [r] });
  assert.deepEqual(searchTerms(c, ['zzz']), []);
  assert.equal(searchTerms(c, ['abc']).length, 1);
});

test('case-different CURIEs: an exact-case match wins, a case-only match is ambiguous', () => {
  const orgClass = { apiVersion: 'owl.chthonios.org/v1', kind: 'Class', metadata: { name: 'Organization', namespace: 'org' }, spec: {} };
  const c = buildCatalogue([], { ...opts, resources: [orgClass, orgRes] });
  assert.equal(getTerm(c, 'org:Organization').term?.ref.name, 'Organization');
  assert.equal(getTerm(c, 'org:organization').term?.ref.name, 'organization-2');
  assert.equal(getTerm(c, 'org:organization-2').term?.ref.name, 'organization-2');
  const amb = getTerm(c, 'ORG:ORGANIZATION');
  assert.equal(amb.term, undefined);
  assert.equal(amb.candidates.length, 2);
});

test('getTerm with a wrong-case index key resolves case-insensitively', () => {
  const k = getTerm(cat, 'org:headOf').term.key;
  assert.equal(getTerm(cat, k.toLowerCase()).term?.key, k);
});

test('alternative labels find the same concept through statements or a typed resource', () => {
  const ref = { namespace: 'pmbok', apiVersion: 'pmbok.chthonios.org/v1', kind: 'ProjectManagementTerm', name: 'work-breakdown-structure' };
  const alias = { value: 'WBS', language: 'en' };
  const statement = { spec: { subject: ref, predicate: { namespace: 'skos', apiVersion: 'owl.chthonios.org/v1', kind: 'AnnotationProperty', name: 'altLabel' }, object: alias } };
  const resource = { apiVersion: ref.apiVersion, kind: ref.kind, metadata: { namespace: ref.namespace, name: ref.name }, spec: { skos: { altLabel: [alias] } } };
  for (const c of [buildCatalogue([statement]), buildCatalogue([], { resources: [resource] })]) {
    assert.deepEqual(searchTerms(c, ['wbs']).map(t => t.curie), ['pmbok:work-breakdown-structure']);
  }
});
