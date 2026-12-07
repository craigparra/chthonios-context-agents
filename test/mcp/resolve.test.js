import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFake } from './fake-server.js';
import { Client } from '../../src/mcp/client.js';
import { CatalogueCache } from '../../src/mcp/cache.js';
import { Resolver, ResolveError } from '../../src/mcp/resolve.js';

const read = (f) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8'));
const statements = read('statements.json');
const crd = read('crd-foaf-person.json');
const ctxRes = read('context-status.json');
const orgRes = {
  apiVersion: 'owl.chthonios.org/v1', kind: 'ObjectProperty',
  metadata: { name: 'organization-2', namespace: 'org', annotations: { 'rdf.chthonios.org/curie': 'org:organization' } }, spec: {},
};
const person = (name) => ({ namespace: 'acme', apiVersion: 'foaf.chthonios.org/v1', kind: 'Person', name });
const stmt = (name, subject, predicate, object) => ({
  apiVersion: 'context.chthonios.org/v1', kind: 'Statement', metadata: { namespace: 'acme', name }, spec: { subject, predicate, object },
});
const knows = { namespace: 'foaf', apiVersion: 'rdf.chthonios.org/v1', kind: 'Property', name: 'knows' };
const acme = [
  stmt('s1', person('alice'), knows, person('bob')),
  stmt('s2', person('carol'), knows, person('Dave')),
  stmt('s3', person('dup'), knows, person('bob')),
  stmt('s4', { ...person('dup'), kind: 'Agent', apiVersion: 'foaf.chthonios.org/v1' }, knows, person('bob')),
  stmt('s5', person('eve'), knows, person('bob')),
  stmt('s6', person('alice'), knows, { ...person('eve'), kind: 'Organization', apiVersion: 'org.chthonios.org/v1' }),
];

async function setup(t) {
  const fake = await startFake({ statements: [...statements, ...acme], resources: [orgRes, ...ctxRes], crds: [crd] });
  t.after(() => fake.close());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chres-'));
  const profile = { name: 'p', baseUrl: fake.baseUrl, headers: {}, referenceNamespaces: ['foaf', 'org', 'context'] };
  const client = new Client(profile);
  const cache = new CatalogueCache(client, profile, { cacheDir: dir, cacheTtlHours: 1 });
  return { fake, r: new Resolver(cache, client) };
}

test('CURIE from catalogue', async (t) => {
  const { r } = await setup(t);
  const ref = await r.ref('org:headOf');
  assert.equal(ref.namespace, 'org');
  assert.equal(ref.name, 'headOf');
});

test('renamed CURIE resolves by real CURIE and by renamed name', async (t) => {
  const { r } = await setup(t);
  assert.equal((await r.ref('org:organization')).name, 'organization-2');
  assert.equal((await r.ref('org:organization-2')).name, 'organization-2');
});

test('key and ref passthrough', async (t) => {
  const { r } = await setup(t);
  const key = 'foaf.chthonios.org/v1/acme/Person/alice';
  assert.deepEqual(await r.ref(key), person('alice'));
  assert.deepEqual(await r.ref(person('x')), person('x'));
  assert.equal(await r.indexValue(key), key);
});

test('kind and apiVersion given: no lookup', async (t) => {
  const { r, fake } = await setup(t);
  await r.ref('org:headOf'); // warm the catalogue
  const n = fake.requests.length;
  const ref = await r.ref('acme:zed', { kind: 'Person', apiVersion: 'foaf.chthonios.org/v1' });
  assert.deepEqual(ref, person('zed'));
  assert.equal(fake.requests.length, n);
});

test('corpus CURIE found via Statements (subject, then object)', async (t) => {
  const { r } = await setup(t);
  assert.deepEqual(await r.ref('acme:alice'), person('alice'));
  assert.deepEqual(await r.ref('acme:bob'), person('bob'));
  assert.deepEqual(await r.ref('acme:dave'), person('Dave'));
  assert.equal(await r.indexValue('acme:alice'), 'foaf.chthonios.org/v1/acme/Person/alice');
});

test('ambiguous corpus CURIE lists all candidates', async (t) => {
  const { r } = await setup(t);
  await assert.rejects(r.ref('acme:dup'), (e) => e instanceof ResolveError && /acme:dup/.test(e.message) &&
    /ambiguous/.test(e.message) && e.candidates.length === 2);
});

test('unknown CURIE throws ResolveError with candidates', async (t) => {
  const { r } = await setup(t);
  await assert.rejects(r.ref('foaf:Persn'), (e) => e instanceof ResolveError && /foaf:Persn/.test(e.message) &&
    /not found/.test(e.message) && Array.isArray(e.candidates));
  await assert.rejects(r.ref('acme:nobody'), (e) => e instanceof ResolveError && /not found/.test(e.message));
});

test('unknown namespace 404 becomes ResolveError', async (t) => {
  const fake = await startFake({ statements, resources: [orgRes, ...ctxRes], crds: [crd], htmlErrorFor: (m, p) => (p.startsWith('/namespaces/ghost/') ? 404 : undefined) });
  t.after(() => fake.close());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chres-'));
  const profile = { name: 'p', baseUrl: fake.baseUrl, headers: {}, referenceNamespaces: ['foaf', 'org', 'context'] };
  const client = new Client(profile);
  const r = new Resolver(new CatalogueCache(client, profile, { cacheDir: dir, cacheTtlHours: 1 }), client);
  await assert.rejects(r.ref('ghost:x'), (e) => e instanceof ResolveError && /unknown namespace ghost/.test(e.message));
});

test('"Acme Ltd" is a literal', async (t) => {
  const { r } = await setup(t);
  assert.equal(await r.indexValue('Acme Ltd'), 'Acme Ltd');
  assert.equal(await r.indexValue({ literal: 'x'.repeat(600) }), 'x'.repeat(512));
  assert.equal(await r.indexValue({ literal: 'org:headOf' }), 'org:headOf');
});

test('indexValue of a CURIE propagates errors', async (t) => {
  const { r } = await setup(t);
  await assert.rejects(r.indexValue('acme:nobody'), ResolveError);
});

test("CURIE with kind+apiVersion makes no requests and doesn't load catalogue", async (t) => {
  const { r, fake } = await setup(t);
  let gets = 0;
  const orig = r.cache.get.bind(r.cache);
  r.cache.get = (...a) => { gets += 1; return orig(...a); };
  const ref = await r.ref('acme:zed', { kind: 'Statement', apiVersion: 'context.chthonios.org/v1' });
  assert.deepEqual(ref, { namespace: 'acme', apiVersion: 'context.chthonios.org/v1', kind: 'Statement', name: 'zed' });
  assert.equal(fake.requests.length, 0);
  assert.equal(gets, 0);
});

test('same-named corpus resources, one only as an object, are ambiguous', async (t) => {
  const { r } = await setup(t);
  await assert.rejects(r.ref('acme:eve'), (e) => e instanceof ResolveError && /ambiguous/.test(e.message) &&
    e.candidates.length === 2 && e.candidates.some((c) => c.ref.kind === 'Organization'));
});

test('a CURIE-shaped literal in an unknown namespace suggests {"literal": ...}', async (t) => {
  const fake = await startFake({ statements, resources: [orgRes, ...ctxRes], crds: [crd], htmlErrorFor: (m, p) => (p.startsWith('/namespaces/10/') ? 404 : undefined) });
  t.after(() => fake.close());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chres-'));
  const profile = { name: 'p', baseUrl: fake.baseUrl, headers: {}, referenceNamespaces: ['foaf', 'org', 'context'] };
  const client = new Client(profile);
  const r = new Resolver(new CatalogueCache(client, profile, { cacheDir: dir, cacheTtlHours: 1 }), client);
  await assert.rejects(r.indexValue('10:30'), (e) => e instanceof ResolveError && /unknown namespace 10/.test(e.message) &&
    e.message.includes('{"literal": "10:30"}'));
});
