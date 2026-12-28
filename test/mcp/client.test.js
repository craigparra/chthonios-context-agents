import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client, ChthoniosError } from '../../src/mcp/client.js';
import { startFake } from './fake-server.js';

const ref = (ns, kind, name) => ({ namespace: ns, apiVersion: 'owl.chthonios.org/v1', kind, name });
const stmt = (i, ns = 'n') => ({
  apiVersion: 'context.chthonios.org/v1', kind: 'Statement', metadata: { namespace: ns, name: `s${i}` },
  spec: { subject: ref('org', 'Class', 'Org'), predicate: ref('org', 'ObjectProperty', 'headOf'), object: { value: `v${i}` } },
});
const profile = (baseUrl, headers = {}) => ({ name: 't', baseUrl, headers, referenceNamespaces: [] });

test('sends profile headers on every request', async () => {
  const fake = await startFake({ statements: [stmt(1)] });
  try {
    const c = new Client(profile(fake.baseUrl, { authorization: 'Bearer t' }), { timeoutMs: 5000 });
    await c.get('/kinds/Statement', { apiVersion: 'context.chthonios.org/v1' });
    await c.list('/kinds/Statement', { apiVersion: 'context.chthonios.org/v1' });
    assert.ok(fake.requests.length >= 2);
    for (const r of fake.requests) assert.equal(r.headers.authorization, 'Bearer t');
  } finally { await fake.close(); }
});

test('url encodes repeated w=', () => {
  const c = new Client(profile('http://x/iac'), {});
  assert.equal(c.url('/kinds/Statement', { w: ['a = 1', 'b = 2'], limit: 5 }),
    'http://x/iac/kinds/Statement?w=a%20%3D%201&w=b%20%3D%202&limit=5');
});

test('w filters by subject and name like', async () => {
  const fake = await startFake({ statements: [stmt(1), stmt(2)] });
  try {
    const c = new Client(profile(fake.baseUrl), {});
    const r = await c.list('/kinds/Statement', { apiVersion: 'context.chthonios.org/v1',
      w: ['subject = owl.chthonios.org/v1/org/Class/Org', 'name like S%2', 'bounded = false'] });
    assert.equal(r.count, 1);
    assert.equal(r.items[0].metadata.name, 's2');
    await assert.rejects(c.list('/kinds/Statement', {}), (e) => e instanceof ChthoniosError && e.status === 400);
  } finally { await fake.close(); }
});

test('listAll pages until short page and reports truncated at maxItems', async () => {
  const statements = Array.from({ length: 2500 }, (_, i) => stmt(i));
  const fake = await startFake({ statements });
  try {
    const c = new Client(profile(fake.baseUrl), {});
    const r = await c.listAll('/kinds/Statement', { apiVersion: 'context.chthonios.org/v1' }, 2000);
    assert.equal(r.items.length, 2000);
    assert.equal(r.truncated, true);
    assert.equal(r.count, 2500);
    const all = await c.listAll('/kinds/Statement', { apiVersion: 'context.chthonios.org/v1' }, 10000);
    assert.equal(all.items.length, 2500);
    assert.equal(all.truncated, false);
  } finally { await fake.close(); }
});

test('non-JSON error body', async () => {
  const fake = await startFake({ statements: [], htmlErrorFor: () => 504 });
  try {
    const c = new Client(profile(fake.baseUrl), {});
    await assert.rejects(c.get('/kinds/Statement', { apiVersion: 'context.chthonios.org/v1' }), (e) => {
      assert.ok(e instanceof ChthoniosError);
      assert.equal(e.status, 504);
      assert.match(e.message, /GET .*\/kinds\/Statement.* -> 504/);
      return true;
    });
  } finally { await fake.close(); }
});

test('non-JSON success body is a ChthoniosError', async () => {
  const fake = await startFake({ documents: { 'n/a.md': '# hi' } });
  try {
    const c = new Client(profile(fake.baseUrl), {});
    await assert.rejects(c.get('/documents/n/a.md'), (e) => e instanceof ChthoniosError);
    assert.equal(await c.getText('/documents/n/a.md'), '# hi');
  } finally { await fake.close(); }
});

test('applyYaml batches and re-applies missing', async () => {
  const docs = Array.from({ length: 300 }, (_, i) => ({
    apiVersion: 'owl.chthonios.org/v1', kind: 'Class', metadata: { namespace: 'org', name: `C${i}` }, spec: {},
  }));
  const fake = await startFake({ failAfter: 200 });
  try {
    const c = new Client(profile(fake.baseUrl), { applyBatch: 150 });
    const r = await c.applyYaml(docs);
    assert.equal(r.batches.length, 2);
    assert.deepEqual(r.batches.map((b) => b.size), [150, 150]);
    assert.equal(r.reapplied, 100);
    assert.equal(r.missing.length, 0);
    assert.equal(r.applied, 300);
  } finally { await fake.close(); }
});

test('upload posts multipart and confirms; del removes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'up-'));
  const file = path.join(dir, 'index.md');
  fs.writeFileSync(file, '# Title\n');
  const fake = await startFake({});
  try {
    const c = new Client(profile(fake.baseUrl), {});
    const r = await c.upload('foo', file, 'text/markdown');
    assert.equal(r.status, 200);
    assert.match(r.url, /\/documents\/foo\/index\.md$/);
    assert.equal(await c.getText('/documents/foo/index.md'), '# Title\n');
    const d = await c.del('/namespaces/foo/Class/x', { apiVersion: 'owl.chthonios.org/v1' }).catch((e) => e);
    assert.ok(d instanceof ChthoniosError && d.status === 404);
  } finally { await fake.close(); }
});

test('applyYaml: a 403 apply batch carries the server message', async () => {
  const docs = [{ apiVersion: 'owl.chthonios.org/v1', kind: 'Class', metadata: { namespace: 'org', name: 'X' }, spec: {} }];
  const fake = await startFake({ applyStatus: 403 });
  try {
    const c = new Client(profile(fake.baseUrl), {});
    const r = await c.applyYaml(docs);
    assert.equal(r.batches[0].status, 403);
    assert.match(r.batches[0].error, /forbidden/);
    assert.equal(r.reapplyBatches[0].status, 403);
    assert.match(r.reapplyBatches[0].error, /forbidden/);
    assert.equal(r.missing.length, 1);
    assert.ok(!JSON.stringify(r).includes('Authorization'));
  } finally { await fake.close(); }
});

test('listAll pages on when the server caps page size below the requested limit', async () => {
  const fake = await startFake({ statements: Array.from({ length: 1200 }, (_, i) => stmt(i)), maxPage: 500 });
  try {
    const c = new Client(profile(fake.baseUrl), {});
    const r = await c.listAll('/kinds/Statement', { apiVersion: 'context.chthonios.org/v1' });
    assert.equal(r.count, 1200);
    assert.equal(r.items.length, 1200);
    assert.equal(new Set(r.items.map((x) => x.metadata.name)).size, 1200);
    assert.equal(r.truncated, false);
  } finally { await fake.close(); }
});

test('getBytes returns the bytes as stored; getText still drops a byte order mark', async (t) => {
  const marked = Buffer.from([0xef, 0xbb, 0xbf, 0x68, 0x69]);
  const binary = Buffer.from([0x00, 0xff, 0xfe, 0x0d, 0x0a]);
  const fake = await startFake({ documents: { 'n/bom.md': marked, 'n/x.bin': binary } });
  t.after(() => fake.close());
  const c = new Client(profile(fake.baseUrl), {});
  const got = await c.getBytes('/documents/n/bom.md');
  assert.ok(Buffer.isBuffer(got));
  assert.deepEqual(got, marked);
  assert.deepEqual(await c.getBytes('/documents/n/x.bin'), binary);
  assert.equal(await c.getText('/documents/n/bom.md'), 'hi');
});

test('getBytes fails as getText does', async (t) => {
  const fake = await startFake({});
  t.after(() => fake.close());
  const c = new Client(profile(fake.baseUrl), {});
  await assert.rejects(c.getBytes('/documents/n/none'), (e) => e instanceof ChthoniosError && e.status === 404 && /document not found/.test(e.message));
});

test('an object that is used twice is written out twice, because the server reads no alias', async (t) => {
  const label = { value: 'Views of Jo Smith', language: 'en' };
  const doc = { apiVersion: 'prov.chthonios.org/v1', kind: 'Entity', metadata: { namespace: 'org', name: 'g-jo' }, spec: { rdfs: { label }, dcterms: { title: label } } };
  const fake = await startFake({});
  t.after(() => fake.close());
  await new Client(profile(fake.baseUrl), {}).applyYaml([doc]);
  const { body } = fake.requests.find((r) => r.method === 'POST');
  assert.doesNotMatch(body, /[&*]a1/);
  assert.equal(body.match(/Views of Jo Smith/g).length, 2);
});

test('applyYaml: what the server refused is not counted as applied, though something has its name', async (t) => {
  const doc = (n, more) => ({ apiVersion: 'owl.chthonios.org/v1', kind: 'Class', metadata: { namespace: 'org', name: n, ...more }, spec: {} });
  const fake = await startFake({ revisions: true, resources: [doc('a', { annotations: { 'iac.chthonios.org/revision': 2 } })] });
  t.after(() => fake.close());
  const c = new Client(profile(fake.baseUrl), { applyBatch: 1 });
  const r = await c.applyYaml([doc('a', { annotations: { 'iac.chthonios.org/revision': 1 } }), doc('b')]);
  assert.deepEqual(r.batches.map((b) => b.status), [409, 200]);
  assert.deepEqual([r.applied, r.missing, r.refused.map((x) => x.name)], [1, [], ['a']]);
});
