import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { startFake } from './fake-server.js';
import { createServer, makeCtxFor } from '../../src/mcp/server.js';
import { bareRemote, binding, emitted, git } from '../flow/remote.js';

async function setup(t, remote) {
  const fake = await startFake({ resources: [binding], verbs: () => [200, emitted] });
  t.after(() => fake.close());
  const config = { profile: 'p', profiles: { p: { baseUrl: fake.baseUrl, headers: {}, kit: 'off' } }, env: {},
    cacheDir: fs.mkdtempSync(path.join(os.tmpdir(), 'flow-tool-')), timeoutMs: 10000, applyBatch: 150, cacheTtlHours: 1 };
  t.after(() => fs.rmSync(config.cacheDir, { recursive: true, force: true }));
  const server = createServer({ config, ctxFor: makeCtxFor(config) });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(st), client.connect(ct)]);
  t.after(() => client.close());
  // The tool reads the process's environment, as the agent server's child does.
  const before = process.env.FLOW_DELIVER_REMOTE;
  if (remote === undefined) delete process.env.FLOW_DELIVER_REMOTE; else process.env.FLOW_DELIVER_REMOTE = remote;
  t.after(() => { if (before === undefined) delete process.env.FLOW_DELIVER_REMOTE; else process.env.FLOW_DELIVER_REMOTE = before; });
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    // An argument the schema refuses is answered in plain text.
    let json;
    try { json = JSON.parse(r.content[0].text); } catch { json = undefined; }
    return { isError: !!r.isError, json, text: r.content[0].text };
  };
  return { fake, call };
}

test('deliver_flow delivers, and says so in one sentence', async (t) => {
  const { remote } = bareRemote(t);
  const { call, fake } = await setup(t, remote);
  const r = await call('deliver_flow', { namespace: 'ns', binding: 'f-python' });
  assert.equal(r.isError, false, JSON.stringify(r.json));
  const commit = git(remote, 'rev-parse', 'flow/ns/f-python');
  const { text, ...rest } = r.json;
  assert.deepEqual(rest, { flow: 'f', binding: 'f-python', namespace: 'ns', branch: 'flow/ns/f-python', commit, committed: true, written: 2, unchanged: 0,
    removed: 0, kept: 0, record: 'f-python', graph: 'd'.repeat(64), output: 'a'.repeat(64), generator: '0.4.0' });
  assert.equal(text, `Delivered the flow f with the binding f-python to the branch flow/ns/f-python, at commit ${commit.slice(0, 12)}.`);
  assert.equal([...fake.store.values()].filter((d) => d.kind === 'FlowDelivery').length, 1);
  const again = await call('deliver_flow', { namespace: 'ns', binding: 'f-python' });
  assert.equal(again.json.committed, false);
  assert.equal(again.json.text, `The flow f with the binding f-python is already delivered on the branch flow/ns/f-python, at commit ${commit.slice(0, 12)}.`);
});

test('deliver_flow\'s failure is the tool\'s error, with the step', async (t) => {
  const { call, fake } = await setup(t, undefined);
  const r = await call('deliver_flow', { namespace: 'ns', binding: 'f-python' });
  assert.equal(r.isError, true);
  assert.equal(r.json.step, 'environment');
  assert.match(r.json.error, /^delivery failed at environment: FLOW_DELIVER_REMOTE is not set/);
  assert.deepEqual(fake.requests, []);
  const bad = await call('deliver_flow', { namespace: 'ns', binding: 'a/b' });
  assert.equal(bad.isError, true);
  assert.match(bad.text, /path segment/);
  const lock = await call('deliver_flow', { namespace: 'ns', binding: 'b.lock' });
  assert.equal(lock.json.step, 'environment');
  assert.deepEqual(fake.requests, []);
});

test('deliver_flow takes no remote, flow or folder', async (t) => {
  const { remote } = bareRemote(t);
  const { call } = await setup(t, remote);
  const r = await call('deliver_flow', { namespace: 'ns', binding: 'f-python', remote: '/elsewhere.git', out: '/tmp/x', allowOpen: true });
  // Whatever else is sent is ignored or refused: the delivery goes to the environment's remote or nowhere.
  assert.ok(!fs.existsSync('/elsewhere.git'));
  if (!r.isError) assert.equal(r.json.commit, git(remote, 'rev-parse', 'flow/ns/f-python'));
});

test('the three steps for a body are tools, each refusing with its reason', async (t) => {
  const { remote } = bareRemote(t);
  const { call } = await setup(t, remote);
  const given = { namespace: 'ns', binding: 'f-python', part: 'n' };
  for (const [name, more] of [['body_requests', {}], ['body_brief', { text: 'Say yes.' }], ['choose_body', { request: 'request-1', requests: 'context-requests' }]]) {
    const r = await call(name, { ...given, ...more });
    assert.equal(r.isError, true, name);
    assert.match(r.json.error, /no node of this package has a body to write/, name);
    const none = await call(name, { ...given, ...more, part: undefined });
    assert.match(none.json?.error ?? none.text, /must say which node, as its part: name a node as/, name);
  }
});

test('no step for a body takes the repository, the environment or a limit from a caller', async (t) => {
  const { call, fake } = await setup(t, undefined);
  for (const [name, more] of [['body_requests', {}], ['choose_body', { request: 'request-1', requests: 'context-requests' }]]) {
    const r = await call(name, { namespace: 'ns', binding: 'f-python', part: 'n', ...more, env: { FLOW_DELIVER_REMOTE: '/elsewhere.git' }, limit: 1, tmp: '/tmp/x' });
    assert.equal(r.json.step, 'environment', name);
  }
  assert.deepEqual(fake.requests, []);
});
