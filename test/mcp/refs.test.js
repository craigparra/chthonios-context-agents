import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRef, refToKey, keyToRef, refCurie, parseCurie, literalKey, indexValue, compactTerm } from '../../src/mcp/refs.js';

const ref = { namespace: 'org', apiVersion: 'owl.chthonios.org/v1', kind: 'ObjectProperty', name: 'headOf' };
const key = 'owl.chthonios.org/v1/org/ObjectProperty/headOf';

test('isRef', () => {
  assert.equal(isRef(ref), true);
  assert.equal(isRef({ value: 'x' }), false);
  assert.equal(isRef('x'), false);
  assert.equal(isRef(null), false);
});

test('refToKey/keyToRef round trip', () => {
  assert.equal(refToKey(ref), key);
  assert.deepEqual(keyToRef(key), ref);
});

test('keyToRef rejects non-keys', () => {
  assert.equal(keyToRef('a/b'), null);
  assert.equal(keyToRef('a/b/c/d'), null);
  assert.equal(keyToRef('nodot/v1/org/Kind/name'), null);
  assert.equal(keyToRef(42), null);
});

test('refCurie uses annotation, else ns:name', () => {
  const r = { namespace: 'org', apiVersion: 'owl.chthonios.org/v1', kind: 'Class', name: 'organization-2' };
  assert.equal(refCurie(r, { 'rdf.chthonios.org/curie': 'org:organization' }), 'org:organization');
  assert.equal(refCurie(r), 'org:organization-2');
});

test('parseCurie', () => {
  assert.deepEqual(parseCurie('org:headOf'), { prefix: 'org', local: 'headOf' });
  assert.equal(parseCurie('http://x'), null);
  assert.equal(parseCurie('a/b:c'), null);
  assert.equal(parseCurie('a:b:c'), null);
  assert.equal(parseCurie('nocolon'), null);
  assert.equal(parseCurie('Acme Ltd:x'), null);
  assert.equal(parseCurie('Acme Ltd'), null);
});

test('literalKey and indexValue', () => {
  assert.equal(literalKey('x'.repeat(600)).length, 512);
  assert.equal(literalKey(5), '5');
  assert.equal(literalKey({ value: 7 }), '7');
  assert.equal(indexValue(ref), key);
  assert.equal(indexValue('abc'), 'abc');
});

test('compactTerm', () => {
  assert.equal(compactTerm({ value: 'Acme', language: 'en' }), '"Acme"@en');
  assert.equal(compactTerm({ value: '1', datatype: 'xsd:int' }), '"1"^^<xsd:int>');
  assert.equal(compactTerm(ref), 'org:headOf');
  assert.equal(compactTerm('s'), '"s"');
  assert.equal(compactTerm(3), '3');
});
