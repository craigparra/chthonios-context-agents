import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { startFake } from './fake-server.js';
import { createServer, makeCtxFor } from '../../src/mcp/server.js';

const CORE = 'iac.chthonios.org/v1';
const note = 'Check which field Ledger reads, please.';
const statement = { namespace: 'ledger', name: 'ledger-mapping' };
const mapping = { apiVersion: 'context.chthonios.org/v1', kind: 'Statement',
  metadata: { ...statement, annotations: { 'context.chthonios.org/evidence': 'const ledgerId = order.orderNumber' } }, spec: {} };
const ask = { task: 'ledger-field', statement, note };

async function setup(t, opts = {}) {
  const fake = await startFake({ resources: [mapping, { ...mapping, metadata: { ...mapping.metadata, name: 'second' } }, { ...mapping, metadata: { ...statement, name: 'bare' } }], me: 'craig', ...opts });
  t.after(() => fake.close());
  const config = { profile: 'p', profiles: { p: { baseUrl: fake.baseUrl, headers: {}, kit: 'full' } }, env: {},
    cacheDir: fs.mkdtempSync(path.join(os.tmpdir(), 'requests-')), timeoutMs: 10000, applyBatch: 150, cacheTtlHours: 1 };
  const server = createServer({ config, ctxFor: makeCtxFor(config) });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(st), client.connect(ct)]);
  t.after(() => client.close());
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { isError: !!r.isError, json: JSON.parse(r.content[0].text) };
  };
  const release = async (name, description) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-'));
    fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\ndescription: ${description}\n---\nDo it.\n`);
    const { json } = await call('publish_skill', { name, dir, change: 'First.' });
    await call('release_skill', { releases: [{ name, version: json.version }], reason: 'Test.' });
  };
  await release('task-ledger-field', 'Check the field Ledger reads.');
  await release('other', 'Mentions task- only here.');
  const events = () => [...fake.store.values()].filter((d) => d.kind === 'Event');
  const put = (doc) => fake.store.set(JSON.stringify(doc.metadata), { apiVersion: CORE, kind: 'Event', ...doc });
  return { fake, call, release, events, put };
}
const result = (name, reason, context, time = 5) => ({ metadata: { namespace: 'context-requests', name: `result-${name}` },
  spec: { reason, time, context } });

test('a request is one Event that names the task, the Statement and the person', async (t) => {
  const { call, events } = await setup(t);
  const r = await call('request_task', ask);
  assert.equal(r.isError, false, JSON.stringify(r.json));
  assert.equal(r.json.state, 'open');
  const [event, ...rest] = events();
  assert.equal(rest.length, 0);
  assert.deepEqual(r.json.request, { namespace: 'context-requests', name: event.metadata.name });
  assert.match(event.metadata.name, /^request-[0-9a-f-]{36}$/);
  assert.deepEqual(event.metadata.annotations, {
    'context.chthonios.org/protocol': '1', 'context.chthonios.org/process': 'task',
    'context.chthonios.org/transition': 'requested', 'context.chthonios.org/participants': ['craig'],
  });
  const { time, ...spec } = event.spec;
  assert.ok(Number.isInteger(time));
  assert.deepEqual(spec, { type: 'Normal', reason: 'TaskRequested', note, context: { task: 'ledger-field', statement } });
});

test('nothing is written for an unknown task, a missing Statement or one without evidence', async (t) => {
  const { call, events } = await setup(t);
  const unknown = await call('request_task', { ...ask, task: 'make-tea' });
  assert.match(unknown.json.error, /no released task "make-tea".*ledger-field/);
  assert.equal((await call('request_task', { ...ask, statement: { ...statement, name: 'absent' } })).json.status, 404);
  assert.match((await call('request_task', { ...ask, statement: { ...statement, name: 'bare' } })).json.error, /no evidence annotation/);
  assert.equal(events().length, 0);
});

test('a retry with the same id stores one request, and an id cannot be reused for other work', async (t) => {
  const { fake, call, events } = await setup(t);
  const { id } = (await call('request_task', ask)).json;
  const before = fake.requests.filter((q) => q.method === 'POST').length;
  assert.equal((await call('request_task', { ...ask, id })).json.id, id);
  assert.equal(fake.requests.filter((q) => q.method === 'POST').length, before);
  assert.match((await call('request_task', { ...ask, id, statement: { ...statement, name: 'second' } })).json.error, /already used/);
  assert.equal(events().length, 1);
});

test('a refused write reports the id to retry with', async (t) => {
  const { call } = await setup(t, { refuse: (m, p, doc) => doc.kind === 'Event' });
  const r = await call('request_task', ask);
  assert.equal(r.json.status, 403);
  assert.match(r.json.error, /Retry with id [0-9a-f-]{36}/);
});

test('open_work gives the caller their own work, its outcome and the released tasks', async (t) => {
  const { call, put, release } = await setup(t);
  const names = [];
  for (let i = 0; i < 3; i++) names.push((await call('request_task', ask)).json.request.name);
  const evidence = [{ name: 'ledger-mapping', revision: '1' }];
  put(result(names[0], 'TaskCompleted', { answer: 'orderNumber', evidence }, 5));
  put(result(names[1], 'TaskFailed', { failure: 'daily limit' }, 9));
  const theirs = (reason, name, more = {}) => put({ metadata: { namespace: 'context-requests', name, annotations: {
    'context.chthonios.org/participants': ['editor', ...(more.with ?? [])], 'context.chthonios.org/intent': more.intent } },
  spec: { reason, time: 1, note: name, context: {} } });
  theirs('TaskRequested', 'request-theirs');
  theirs('IntentOpened', 'open-private', { intent: 'private' });
  theirs('IntentOpened', 'open-release', { intent: 'release', with: ['craig'] });
  theirs('IntentOpened', 'open-done', { intent: 'done', with: ['craig'] });
  theirs('IntentClosed', 'closed-done', { intent: 'done' });
  await release('task-newcomer', 'A second task.');
  const { json } = await call('open_work');
  assert.deepEqual([json.identified, json.person], [true, 'craig']);
  assert.deepEqual(json.tasks, [{ task: 'ledger-field', description: 'Check the field Ledger reads.' }, { task: 'newcomer', description: 'A second task.' }]);
  assert.deepEqual(json.open.map((r) => [r.request, r.task, r.note]), [[names[2], 'ledger-field', note]]);
  assert.deepEqual(json.finished.map((r) => [r.request, r.state, r.answer ?? r.failure]),
    [[names[1], 'failed', 'daily limit'], [names[0], 'completed', 'orderNumber']]);
  assert.deepEqual(json.finished[1].evidence, evidence);
  assert.deepEqual(json.intents.map((i) => i.title), ['open-release']);
});

test('an unidentified caller is told so, and an empty server has no work', async (t) => {
  const { call, events } = await setup(t, { me: null });
  const empty = (await call('open_work')).json;
  assert.deepEqual([empty.identified, empty.open, empty.finished, empty.intents], [false, [], [], []]);
  await call('request_task', ask);
  assert.equal('context.chthonios.org/participants' in events()[0].metadata.annotations, false);
  assert.equal((await call('open_work')).json.open.length, 1);
});
