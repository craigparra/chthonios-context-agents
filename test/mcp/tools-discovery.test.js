import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { startFake } from './fake-server.js';
import { createServer } from '../../src/mcp/server.js';
import { getBlock, parseRows, upsertRow } from '../../src/mcp/discovery.js';

const CORE = 'iac.chthonios.org/v1';
const PROV = 'prov.chthonios.org/v1';
const AT = '2026-01-01T00:00:00Z';
const ns = (name, parent) => ({
  apiVersion: CORE, kind: 'Namespace',
  metadata: { name, ...(parent ? { annotations: { 'iac.chthonios.org/parent-resource': `${CORE}/default/Namespace/${parent}` } } : {}) },
});
const graph = (namespace, name, title, source) => ({
  apiVersion: PROV, kind: 'Entity', metadata: { namespace, name }, spec: { dcterms: { title: { value: title, language: 'en' }, ...(source ? { source } : {}) } },
});
const book = { namespace: 'context-pay', apiVersion: 'bibo.chthonios.org/v1', kind: 'Book', name: 'rules' };
const st = (namespace, name, g) => ({
  apiVersion: 'context.chthonios.org/v1', kind: 'Statement', metadata: { namespace, name },
  spec: { subject: 'a', predicate: 'b', object: 'c', context: { namespace, apiVersion: PROV, kind: 'Entity', name: g } },
});
const resources = [
  ns('context'), ns('foaf'), ns('context-pay'), ns('context-pay-cards', 'context-pay'), ns('old-corpus-x1'),
  graph('context-pay', 'g-fees', 'Fees', book), graph('context-pay-cards', 'g-cards', 'Cards'), graph('old-corpus-x1', 'g-old', 'Old book'),
  { apiVersion: book.apiVersion, kind: 'Book', metadata: { namespace: book.namespace, name: book.name }, spec: { dcterms: { title: 'The fee rules' }, bibo: { uri: { value: '/iac/documents/context-pay/rules.md' } } } },
];
const PAY = { namespace: 'context-pay', title: 'Payments', covers: 'Payment rules.' };
const seedMap = [{ ...PAY }, { namespace: 'gone', title: 'Gone', covers: 'Was here.' }].reduce((t, r) => upsertRow(t, r, AT), null);

async function setup(t, opts = {}) {
  const fake = await startFake({ resources, statements: [st('context-pay', 's1', 'g-fees'), st('context-pay', 's2', 'g-fees')], ...opts });
  t.after(() => fake.close());
  const config = {
    profile: 'p', profiles: { p: { baseUrl: fake.baseUrl, headers: {}, referenceNamespaces: ['foaf', 'context'] } },
    cacheDir: fs.mkdtempSync(path.join(os.tmpdir(), 'chdisc-')), timeoutMs: 10000, applyBatch: 150, cacheTtlHours: 1, env: {},
  };
  const server = createServer({ config });
  const [ct, srv] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(srv), client.connect(ct)]);
  t.after(() => client.close());
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { isError: !!r.isError, text: r.content[0].text, json: JSON.parse(r.content[0].text) };
  };
  const doc = (p) => fake.docs.get(p)?.body.toString('utf8');
  return { fake, call, doc, client };
}
const uploads = (fake) => fake.requests.filter((r) => r.method === 'POST').map((r) => r.url);

test('discover finds corpora with no DISCOVER.md, and says they are not indexed', async (t) => {
  const { call } = await setup(t);
  const { json } = await call('discover');
  assert.equal(json.map, null);
  assert.deepEqual(json.corpora.map((c) => c.namespace), ['context-pay', 'context-pay-cards', 'old-corpus-x1']);
  assert.equal(json.corpora[1].parent, 'context-pay');
  assert.deepEqual(json.corpora[0].graphs, [{ name: 'g-fees', title: 'Fees' }]);
  assert.deepEqual(json.unindexed, ['context-pay', 'context-pay-cards', 'old-corpus-x1']);
});

test('discover joins the map with the server and reports rows it cannot find', async (t) => {
  const { call } = await setup(t, { documents: { 'context/DISCOVER.md': seedMap, 'context-pay/index.md': 'x' } });
  const { json } = await call('discover');
  assert.deepEqual(json.corpora[0], { ...PAY, graphs: [{ name: 'g-fees', title: 'Fees' }], hasIndex: true, listed: true });
  assert.deepEqual(json.unindexed, ['context-pay-cards', 'old-corpus-x1']);
  assert.deepEqual(json.notFound, ['gone']);
});

test('discover still returns the map to a user who may not list namespaces', async (t) => {
  const { call } = await setup(t, { documents: { 'context/DISCOVER.md': seedMap }, htmlErrorFor: (m, p) => (p.startsWith('/kinds/') ? 403 : undefined) });
  const { json, isError } = await call('discover');
  assert.equal(isError, false);
  assert.deepEqual(json.corpora.map((c) => c.namespace), ['context-pay', 'gone']);
  assert.match(json.note, /403/);
});

test('index_corpus writes the index, the map and the parent\'s list', async (t) => {
  const { call, doc } = await setup(t);
  const a = await call('index_corpus', { ...PAY, summary: 'S.', questions: ['Q?'], tags: ['pay'] });
  assert.equal(a.isError, false, a.text);
  assert.deepEqual(a.json.warnings, []);
  const index = doc('context-pay/index.md');
  assert.match(index, /The fee rules/);
  assert.match(index, /\[2\]\(\.\.\/\.\.\/namespaces\/context-pay\/Statement/);
  assert.match(index, /knowledge map\]\(\.\.\/context\/DISCOVER\.md\)/);
  assert.match(index, /context-pay-cards/);
  assert.match(index, /resource: \/iac\/documents\/context-pay\/rules\.md/);
  const b = await call('index_corpus', { namespace: 'context-pay-cards', title: 'Card payments', covers: 'Cards.' });
  assert.equal(b.isError, false, b.text);
  assert.match(doc('context-pay-cards/index.md'), /\[Payments\]\(\.\.\/context-pay\/index\.md\)/);
  assert.match(getBlock(doc('context-pay/index.md'), 'sub-namespaces'), /\[Card payments\]/);
  assert.deepEqual(parseRows(doc('context/DISCOVER.md')), [PAY, { namespace: 'context-pay-cards', title: 'Card payments', covers: 'Cards.', parent: 'context-pay' }]);
});

test('index_corpus dryRun returns both documents and uploads nothing', async (t) => {
  const { call, fake } = await setup(t);
  const { json } = await call('index_corpus', { ...PAY, dryRun: true });
  assert.match(json.index, /g-fees/);
  assert.match(json.discover, /context-pay/);
  assert.deepEqual(uploads(fake), []);
});

test('index_corpus keeps other rows, and a refresh without prose keeps the prose', async (t) => {
  const { call, doc } = await setup(t, { documents: { 'context/DISCOVER.md': seedMap } });
  await call('index_corpus', { ...PAY, summary: 'S.', questions: ['Q?'] });
  const r = await call('index_corpus', { namespace: 'context-pay' });
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(parseRows(doc('context/DISCOVER.md')).map((x) => [x.namespace, x.covers]), [['context-pay', 'Payment rules.'], ['gone', 'Was here.']]);
  assert.equal(getBlock(doc('context-pay/index.md'), 'summary'), 'S.');
  assert.equal(getBlock(doc('context-pay/index.md'), 'questions'), '- Q?');
});

test('index_corpus needs a title and covers the first time', async (t) => {
  const { call, fake } = await setup(t);
  const r = await call('index_corpus', { namespace: 'context-pay' });
  assert.equal(r.isError, true);
  assert.match(r.text, /title and covers/);
  assert.deepEqual(uploads(fake), []);
});

test('index_corpus refuses reference and system namespaces, and ones that do not exist', async (t) => {
  const { call, fake } = await setup(t);
  for (const namespace of ['foaf', 'FOAF', 'context', 'default', 'iac-system', 'nope']) {
    const r = await call('index_corpus', { namespace, title: 'T', covers: 'C' });
    assert.equal(r.isError, true, namespace);
  }
  assert.deepEqual(uploads(fake), []);
});

test('index_corpus adds its row again when another writer drops it', async (t) => {
  let writes = 0;
  let fake;
  const opts = {
    htmlErrorFor: (m, p) => {
      if (m === 'POST' && p === '/documents/context') writes += 1;
      // Another writer's version lands just after our first upload's own read-back.
      if (m === 'GET' && p === '/documents/context/DISCOVER.md' && writes === 1) {
        writes += 1;
        fake.docs.set('context/DISCOVER.md', { contentType: 'text/markdown', body: Buffer.from(upsertRow(null, { namespace: 'rival', title: 'R', covers: 'R.' }, AT)) });
      }
      return undefined;
    },
  };
  const s = await setup(t, opts);
  fake = s.fake;
  const r = await s.call('index_corpus', PAY);
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(parseRows(s.doc('context/DISCOVER.md')).map((x) => x.namespace), ['context-pay', 'rival']);
});

test('index_corpus without write access to context still writes the index, and says so', async (t) => {
  const { call, doc } = await setup(t, { htmlErrorFor: (m, p) => (m === 'POST' && p === '/documents/context' ? 403 : undefined) });
  const r = await call('index_corpus', PAY);
  assert.equal(r.isError, false, r.text);
  assert.ok(doc('context-pay/index.md'));
  assert.equal(r.json.discover, null);
  assert.match(r.json.warnings.join(), /DISCOVER\.md.*403/);
});

test('benchmark runs are listed apart, never need an index and cannot be indexed', async (t) => {
  const bench = ['context-bench', 'context-bench-pay-x1', 'Context-Bench-pay-x2'];
  const { call, fake } = await setup(t, { resources: [
    ...resources, ns(bench[0]), ns(bench[1], bench[0]), ns(bench[2], bench[0]), ns('context-benchmarking'),
    graph(bench[1], 'g-fees', 'Fees'), graph(bench[2], 'g-fees', 'Fees'), graph('context-benchmarking', 'g-kpi', 'KPIs'),
  ] });
  const { json } = await call('discover');
  assert.deepEqual(json.benchmarks, ['context-bench-pay-x1', 'Context-Bench-pay-x2']);
  assert.deepEqual(json.corpora.map((c) => c.namespace), ['context-benchmarking', 'context-pay', 'context-pay-cards', 'old-corpus-x1']);
  assert.deepEqual(json.unindexed, json.corpora.map((c) => c.namespace));
  for (const namespace of bench) {
    const r = await call('index_corpus', { namespace, title: 'T', covers: 'C' });
    assert.equal(r.isError, true, namespace);
    assert.match(r.text, /benchmark/);
  }
  assert.deepEqual(uploads(fake), []);
});

test('the DISCOVER.md resource reads the served map', async (t) => {
  const { client } = await setup(t, { documents: { 'context/DISCOVER.md': seedMap } });
  const r = await client.readResource({ uri: 'chthonios://context/DISCOVER.md' });
  assert.equal(r.contents[0].text, seedMap);
});

test('discover leaves out context-kit, and index_corpus refuses it before any write', async (t) => {
  const { call, fake } = await setup(t, { resources: [...resources, ns('context-kit'), graph('context-kit', 'g-kit', 'Kit')] });
  const { json } = await call('discover');
  assert.ok(!json.corpora.some((c) => c.namespace === 'context-kit'), JSON.stringify(json.corpora));
  assert.ok(!json.unindexed.includes('context-kit'));
  for (const namespace of ['context-kit', 'Context-Kit']) {
    const r = await call('index_corpus', { namespace, title: 'Kit', covers: 'Skills.' });
    assert.equal(r.isError, true, namespace);
    assert.match(r.text, /reference or system namespace/);
  }
  assert.deepEqual(uploads(fake), []);
});
