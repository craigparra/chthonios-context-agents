import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { startFake } from './fake-server.js';
import { createServer, makeCtxFor } from '../../src/mcp/server.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kit-tools-'));

function folder(files) {
  const dir = tmp();
  for (const [rel, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), data);
  }
  return dir;
}
const SKILL = '---\nname: reconcile\ndescription: Compare snapshots.\n---\n# Reconcile\n';
const dir = folder({ 'SKILL.md': SKILL, 'scripts/diff.js': 'console.log(1);\n' });

async function setup(t, fakeOpts = {}) {
  const fake = await startFake(fakeOpts);
  t.after(() => fake.close());
  const p = { baseUrl: fake.baseUrl, headers: {} };
  const config = {
    profile: 'p', defaultProfile: 'p', profiles: { p, 'my other': p },
    cacheDir: tmp(), timeoutMs: 10000, applyBatch: 150, cacheTtlHours: 1, env: {},
  };
  const ctxFor = makeCtxFor(config);
  const server = createServer({ config, ctxFor });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(st), client.connect(ct)]);
  t.after(() => client.close());
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { isError: !!r.isError, text: r.content[0].text, json: (() => { try { return JSON.parse(r.content[0].text); } catch { return null; } })() };
  };
  return { fake, call, config, ctxFor };
}

test('publish writes the documents, then the version', async (t) => {
  const { fake, call } = await setup(t);
  const r = await call('publish_skill', { name: 'reconcile', dir, change: 'First version.' });
  assert.equal(r.isError, false, r.text);
  assert.match(r.json.version, /^reconcile-[0-9a-f]{12}$/);
  assert.equal(r.json.sequence, 1);
  assert.equal(r.json.released, false);
  assert.deepEqual([...fake.docs.keys()].sort(), [`context-kit/${r.json.version}--SKILL.md`, `context-kit/${r.json.version}--scripts--diff.js`]);
  const writes = fake.requests.filter((q) => q.method === 'POST').map((q) => (q.url.startsWith('/documents') ? 'document' : JSON.parse(q.body).kind));
  assert.deepEqual(writes, ['Namespace', 'Skill', 'document', 'document', 'Version']);
});

test('publish_skill takes type and one or more revises, and reports a refusal', async (t) => {
  const { call } = await setup(t);
  const persona = folder({ 'PERSONA.md': SKILL });
  const a = await call('publish_skill', { name: 'reviewer', type: 'PersonaProfile', dir: persona, change: 'First.' });
  assert.equal(a.json.type, 'PersonaProfile', a.text);
  fs.writeFileSync(path.join(persona, 'more.md'), 'more');
  const b = await call('publish_skill', { name: 'reviewer', dir: persona, change: 'More.', revises: [a.json.version] });
  assert.deepEqual([b.json.type, b.json.sequence], ['PersonaProfile', 2], b.text);
  const c = await call('publish_skill', { name: 'reviewer', type: 'Skill', dir, change: 'x' });
  assert.equal(c.isError, true);
  assert.match(c.json.error, /already a PersonaProfile/);
});

test('a refused write is an error with the server\'s message and status', async (t) => {
  const { call } = await setup(t, { refuse: (m, p, doc) => doc.kind === 'Version' });
  const r = await call('publish_skill', { name: 'reconcile', dir, change: 'x' });
  assert.equal(r.isError, true);
  assert.equal(r.json.status, 403);
  assert.match(r.json.error, /refused by fake/);
});

test('this server\'s own rendered command and cache folder are refused', async (t) => {
  const { call, config, ctxFor } = await setup(t);
  const { command } = ctxFor();
  assert.match(command, /^node .*bin\/cli\.js$/);
  assert.equal(ctxFor('my other').command, `CHTHONIOS_PROFILE='my other' ${command}`);
  const r = await call('publish_skill', { name: 'x', dir: folder({ 'SKILL.md': `${SKILL}${command} check\n` }), change: 'x' });
  assert.match(r.json.error, /SKILL\.md.*\{\{CLI\}\}/);
  fs.writeFileSync(path.join(config.cacheDir, 'SKILL.md'), SKILL);
  assert.match((await call('publish_skill', { name: 'x', dir: config.cacheDir, change: 'x' })).json.error, /editDir/);
});

test('a copy rendered for the default profile is refused through another profile', async (t) => {
  const { fake, call, ctxFor } = await setup(t);
  const copy = folder({ 'SKILL.md': `${SKILL}${ctxFor().command} check\n` });
  const r = await call('publish_skill', { name: 'x', dir: copy, change: 'x', profile: 'my other' });
  assert.equal(r.isError, true, r.text);
  assert.match(r.json.error, /SKILL\.md.*\{\{CLI\}\}/);
  assert.ok(!fake.requests.some((q) => q.method === 'POST'));
});

test('release_skill releases, retires and reports', async (t) => {
  const { fake, call } = await setup(t);
  const a = (await call('publish_skill', { name: 'reconcile', dir, change: 'First.' })).json.version;
  const r = await call('release_skill', { releases: [{ name: 'chth-ctx-reconcile', version: a }], reason: 'Ready.' });
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(r.json.releases, [{ name: 'reconcile', before: null, after: a, retired: false }]);
  assert.equal((await call('publish_skill', { name: 'reconcile', dir, change: 'x' })).json.released, true);
  const u = await call('release_skill', { releases: [{ name: 'reconcile', version: a }], reason: 'Again.' });
  assert.equal(u.json.releases[0].unchanged, true);
  const x = await call('release_skill', { releases: [{ name: 'reconcile', retire: true }], reason: 'Harmful.' });
  assert.equal(x.json.releases[0].retired, true);
  assert.equal([...fake.store.values()].find((d) => d.kind === 'Release').spec.owl.deprecated, true);
  const bad = await call('release_skill', { releases: [{ name: 'reconcile', version: 'reconcile-0123456789ab' }], reason: 'x' });
  assert.equal(bad.isError, true);
  assert.match(bad.json.error, /no version/);
  assert.equal((await call('release_skill', { releases: [], reason: 'x' })).isError, true);
});

test('release_skill names what was released when a later write is refused', async (t) => {
  const { call } = await setup(t, { refuse: (m, p, d) => d.kind === 'Release' && d.metadata.name === 'second' });
  const one = (await call('publish_skill', { name: 'first', dir, change: 'x' })).json.version;
  const two = (await call('publish_skill', { name: 'second', dir, change: 'x' })).json.version;
  const r = await call('release_skill', { releases: [{ name: 'first', version: one }, { name: 'second', version: two }], reason: 'x' });
  assert.equal(r.json.status, 403);
  assert.match(r.json.error, /refused by fake/);
  assert.equal(r.json.released[0].name, 'first');
});
