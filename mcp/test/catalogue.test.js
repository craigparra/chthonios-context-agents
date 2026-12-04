import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildCatalogue, category, searchTerms, getTerm, subTerms } from '../src/catalogue.js';

const statements = JSON.parse(fs.readFileSync(new URL('./fixtures/statements.json', import.meta.url), 'utf8'));
const opts = { baseUrl: 'http://x/iac', builtAt: 1, curies: { 'owl.chthonios.org/v1/org/ObjectProperty/organization-2': 'org:organization' } };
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

test('context:status and candidate', () => {
  assert.equal(getTerm(cat, 'context:status').term.category, 'property');
  assert.equal(getTerm(cat, 'context:candidate').term.label, 'candidate');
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
  assert.deepEqual(buildCatalogue(s, opts).terms, {});
});

test('subTerms', () => {
  const personKey = getTerm(cat, 'foaf:Person').term.key;
  const sup = getTerm(cat, 'foaf:Person').term.subClassOf[0];
  assert.ok(subTerms(cat, sup).includes(personKey));
});
