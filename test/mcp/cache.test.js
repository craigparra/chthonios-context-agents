import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFake } from './fake-server.js';
import { Client } from '../../src/mcp/client.js';
import { CatalogueCache } from '../../src/mcp/cache.js';

const read = (f) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8'));
const statements = read('statements.json');
const crd = read('crd-foaf-person.json');
const ctxRes = read('context-status.json');
const orgRes = {
  apiVersion: 'owl.chthonios.org/v1', kind: 'ObjectProperty',
  metadata: { name: 'organization-2', namespace: 'org', annotations: { 'rdf.chthonios.org/curie': 'org:organization' } }, spec: {},
};

async function setup(t, extra = {}) {
  const fake = await startFake({ statements, resources: [orgRes, ...ctxRes], crds: [crd], ...extra });
  t.after(() => fake.close());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chcache-'));
  const profile = { name: 'p', baseUrl: fake.baseUrl, headers: {}, referenceNamespaces: ['foaf', 'org', 'context'] };
  const client = new Client(profile);
  return { fake, dir, profile, client, mk: (o = {}) => new CatalogueCache(client, profile, { cacheDir: dir, cacheTtlHours: 1, ...o }) };
}

test('dir() is host_port_<hash of the reference namespaces>', async (t) => {
  const { fake, mk, dir, client, profile } = await setup(t);
  const u = new URL(fake.baseUrl);
  const d = mk().dir();
  assert.match(path.basename(d), new RegExp(`^${u.hostname.replace(/\./g, '\\.')}_${u.port}_[0-9a-f]{8}$`));
  assert.equal(path.dirname(d), dir);
  const same = new CatalogueCache(client, { ...profile, referenceNamespaces: ['context', 'org', 'foaf'] }, { cacheDir: dir });
  assert.equal(same.dir(), d, 'namespace order does not matter');
  const other = new CatalogueCache(client, { ...profile, referenceNamespaces: ['foaf'] }, { cacheDir: dir });
  assert.notEqual(other.dir(), d, 'different reference namespaces get their own cache dir');
});

test('refresh lists every reference namespace with apiVersion and writes catalogue.json', async (t) => {
  const { fake, mk } = await setup(t);
  const c = mk();
  const cat = await c.refresh();
  const lists = fake.requests.filter((r) => /\/namespaces\/[^/]+\/Statement\?/.test(r.url));
  assert.deepEqual(lists.map((r) => r.url.split('/')[2]).sort(), ['context', 'foaf', 'org']);
  assert.ok(lists.every((r) => r.url.includes('apiVersion=context.chthonios.org%2Fv1')));
  assert.ok(fs.existsSync(path.join(c.dir(), 'catalogue.json')));
  assert.ok(!fs.existsSync(path.join(c.dir(), 'catalogue.json.tmp')));
  assert.equal(cat.terms['owl.chthonios.org/v1/org/ObjectProperty/organization-2'].curie, 'org:organization');
});

test('refresh lists the term kinds with apiVersion', async (t) => {
  const { fake, mk } = await setup(t);
  const cat = await mk().refresh();
  const urls = fake.requests.map((r) => r.url);
  assert.ok(urls.some((u) => u.startsWith('/namespaces/context/ObjectProperty?apiVersion=owl.chthonios.org%2Fv1')));
  assert.ok(urls.some((u) => u.startsWith('/namespaces/foaf/Property?apiVersion=rdf.chthonios.org%2Fv1')));
  assert.ok(urls.some((u) => u.startsWith('/namespaces/org/ConceptScheme?apiVersion=skos.chthonios.org%2Fv1')));
  assert.equal(cat.terms['skos.chthonios.org/v1/context/Concept/candidate'].label, 'candidate');
});

test('get reuses the file without network', async (t) => {
  const { fake, mk } = await setup(t);
  await mk().refresh();
  const n = fake.requests.length;
  const cat = await mk().get();
  assert.ok(Object.keys(cat.terms).length > 0);
  assert.equal(fake.requests.length, n);
});

test('corrupt catalogue.json triggers a rebuild', async (t) => {
  const { fake, mk } = await setup(t);
  const c = mk();
  await c.refresh();
  fs.writeFileSync(path.join(c.dir(), 'catalogue.json'), '{"terms": {"a"');
  const n = fake.requests.length;
  const cat = await mk().get();
  assert.ok(fake.requests.length > n);
  assert.ok(Object.keys(cat.terms).length > 0);
});

test('stale cache returns old copy and rebuilds once in background', async (t) => {
  const { fake, mk } = await setup(t);
  let clock = 1_000_000;
  const c = mk({ now: () => clock });
  await c.refresh();
  clock += 2 * 3600 * 1000;
  const n = fake.requests.length;
  const [a, b] = await Promise.all([c.get(), c.get()]);
  assert.equal(a.builtAt, 1_000_000);
  assert.equal(b.builtAt, 1_000_000);
  await c.rebuilding;
  const lists = fake.requests.slice(n).filter((r) => /\/namespaces\/foaf\/Statement\?/.test(r.url));
  assert.equal(lists.length, 1);
  assert.equal((await c.get()).builtAt, clock);
});

test('kindSchema reads groups from fake CRD and caches per group', async (t) => {
  const { fake, mk, dir } = await setup(t);
  const c = mk();
  const s = await c.kindSchema('foaf.chthonios.org/v1', 'Person');
  assert.ok(s.groups.rdf);
  assert.equal(s.groups.rdf.type, 'rdfs-chthonios-org-v1-ClassRefs');
  assert.equal(await c.kindSchema('foaf.chthonios.org/v1', 'Nope'), null);
  const n = fake.requests.length;
  await mk().kindSchema('foaf.chthonios.org/v1', 'Person');
  assert.equal(fake.requests.length, n);
  assert.ok(fs.existsSync(path.join(c.dir(), 'kinds', 'foaf.chthonios.org-v1.json')));
  await mk().refresh();
  assert.ok(!fs.existsSync(path.join(c.dir(), 'kinds')));
});

test('stale rebuild failure keeps old catalogue, no crash', async (t) => {
  let fail = false;
  const { mk } = await setup(t, { htmlErrorFor: (m, p) => (fail && p.includes('/Statement') ? 504 : undefined) });
  let clock = 1_000_000;
  const c = mk({ now: () => clock });
  await c.refresh();
  clock += 2 * 3600 * 1000;
  fail = true;
  const lines = [];
  const orig = console.error;
  console.error = (...a) => lines.push(a.join(' '));
  try {
    const cat = await c.get();
    await c.rebuilding;
    assert.equal(cat.builtAt, 1_000_000);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^chthonios-mcp: catalogue rebuild failed: /);
    assert.equal((await c.get()).builtAt, 1_000_000);
  } finally {
    console.error = orig;
  }
});

test('peek returns null without building, then the catalogue once built', async (t) => {
  const { fake, mk } = await setup(t);
  const c = mk();
  assert.equal(c.peek(), null);
  assert.equal(fake.requests.length, 0);
  const built = await c.refresh();
  assert.equal(c.peek(), built);
  const fresh = mk();
  assert.equal(fresh.peek().builtAt, built.builtAt);
  fs.writeFileSync(path.join(fresh.dir(), 'catalogue.json'), '{"terms":');
  assert.equal(mk().peek(), null);
});

test('refresh skips a reference namespace that 404s and records serverCounts and missingNamespaces', async (t) => {
  const { mk } = await setup(t, { htmlErrorFor: (m, p) => (p.startsWith('/namespaces/org/') ? 404 : undefined) });
  const cat = await mk().refresh();
  assert.deepEqual(cat.missingNamespaces, ['org']);
  assert.ok(cat.terms['owl.chthonios.org/v1/foaf/Class/Person'] || Object.keys(cat.terms).some((k) => k.includes('/foaf/')));
  assert.equal(cat.serverCounts.org, undefined);
  assert.ok(cat.serverCounts.foaf.statements > 0);
  assert.equal(typeof cat.serverCounts.context.resources, 'number');
  assert.ok(cat.serverCounts.context.resources > 0);
});

test('after a failed background rebuild, no new rebuild starts for 5 minutes', async (t) => {
  let fail = false;
  const { fake, mk } = await setup(t, { htmlErrorFor: (m, p) => (fail && p.includes('/Statement') ? 504 : undefined) });
  let clock = 1_000_000;
  const c = mk({ now: () => clock });
  await c.refresh();
  clock += 2 * 3600 * 1000;
  fail = true;
  const orig = console.error;
  console.error = () => {};
  try {
    const attempts = () => fake.requests.filter((r) => /\/namespaces\/foaf\/Statement\?/.test(r.url)).length;
    const n0 = attempts();
    await c.get(); await c.rebuilding;
    assert.equal(attempts(), n0 + 1);
    clock += 60 * 1000;
    await c.get(); await c.rebuilding;
    assert.equal(attempts(), n0 + 1, 'retried within the backoff');
    clock += 5 * 60 * 1000;
    await c.get(); await c.rebuilding;
    assert.equal(attempts(), n0 + 2, 'no retry after the backoff');
  } finally {
    console.error = orig;
  }
});

test('empty catalogue is refused and not cached', async (t) => {
  const fake = await startFake({});
  t.after(() => fake.close());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chcache-'));
  const profile = { name: 'p', baseUrl: fake.baseUrl, headers: {}, referenceNamespaces: ['foaf'] };
  const c = new CatalogueCache(new Client(profile), profile, { cacheDir: dir });
  await assert.rejects(c.getFresh(), /no context pack at .*: 0 terms in the reference namespaces\. Check the base URL \(it ends in \/iac\)/);
  await assert.rejects(c.refresh(), /no context pack/);
  assert.equal(fs.existsSync(path.join(c.dir(), 'catalogue.json')), false);
});

test('stale catalogue is rebuilt by getFresh, synchronously', async (t) => {
  let clock = 1_000_000;
  const { fake, mk } = await setup(t);
  const c = mk({ now: () => clock });
  await c.getFresh();
  const file = path.join(c.dir(), 'catalogue.json');
  const cat = JSON.parse(fs.readFileSync(file, 'utf8'));
  cat.builtAt = clock - (3600_000 + 3600_000);
  fs.writeFileSync(file, JSON.stringify(cat));
  const c2 = mk({ now: () => clock });
  const n0 = fake.requests.length;
  const fresh = await c2.getFresh();
  assert.ok(fake.requests.length > n0, 'rebuilt');
  assert.equal(fresh.builtAt, clock);
  const n1 = fake.requests.length;
  await c2.getFresh();
  assert.equal(fake.requests.length, n1, 'fresh now: no further requests');
});

test('schemas lists CRDs and ResourceSchemas, caches them under the TTL, refresh deletes them', async (t) => {
  const { fake, mk } = await setup(t);
  const c = mk();
  const s = await c.schemas();
  assert.deepEqual(Object.keys(s).sort(), ['crds', 'schemas']);
  assert.equal(s.crds.length, 1);
  assert.ok(fake.requests.some((r) => r.url.startsWith('/kinds/ResourceSchema?apiVersion=iac.chthonios.org%2Fv1')));
  assert.ok(fake.requests.some((r) => r.url.startsWith('/kinds/CustomResourceDefinition?apiVersion=iac.chthonios.org%2Fv1')));
  const file = path.join(c.dir(), 'schemas.json');
  assert.ok(fs.existsSync(file));
  const n = fake.requests.length;
  await mk().schemas();
  assert.equal(fake.requests.length, n, 'served from the file');
  await c.refresh();
  assert.ok(!fs.existsSync(file), 'refresh deletes schemas.json');
});
