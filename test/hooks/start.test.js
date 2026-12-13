import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { startFake } from '../mcp/fake-server.js';
import { buildVersion, sha256 } from '../../src/kit/version.js';
import { buildRelease } from '../../src/kit/release.js';
import { loadConfig } from '../../src/mcp/config.js';
import { createServer, makeCtxFor } from '../../src/mcp/server.js';
import { hookPolicy, startHooks } from '../../src/hooks/start.js';

const local = { kit: 'full', baseUrl: 'http://localhost:8080/iac' };
const dev = { ...local, allowUnprotectedHooks: true };
const open = { protected: false, rolesProtected: false };
const secured = { protected: true, rolesProtected: true };

test('automatic hooks need full, two known checks and protection or a literal local opt-in', () => {
  for (const kit of ['off', 'text']) {
    assert.deepEqual(hookPolicy({ ...dev, kit }, secured), { enabled: false, reason: kit });
  }
  for (const value of [false, undefined, 'true', 1]) {
    assert.equal(hookPolicy({ ...local, allowUnprotectedHooks: value }, open).enabled, false);
  }
  for (const partial of [{ protected: true }, { ...open, protected: null }, { ...secured, rolesProtected: null }, { ...open, rolesProtected: 'false' }]) {
    assert.deepEqual(hookPolicy(dev, partial), { enabled: false, reason: 'unknown' });
  }
  for (const protection of [open, { ...open, protected: true }, { ...open, rolesProtected: true }]) {
    assert.deepEqual(hookPolicy(local, protection), { enabled: false, reason: 'open' });
    for (const baseUrl of ['http://localhost', 'https://127.0.0.1:443/iac', 'http://[::1]/iac']) {
      assert.deepEqual(hookPolicy({ ...dev, baseUrl }, protection), { enabled: true, reason: 'development' });
    }
  }
  for (const baseUrl of [undefined, 'http://127.1', 'http://2130706433', 'http://127.0.0.1.example', 'http://localhost.example',
    'http://localhost@evil.example', 'https://x@localhost', 'http://192.168.1.1', 'ftp://localhost', 'http://%6cocalhost']) {
    assert.equal(hookPolicy({ ...dev, baseUrl }, open).enabled, false, baseUrl);
  }
  assert.deepEqual(hookPolicy({ ...local, baseUrl: 'https://remote.example' }, secured), { enabled: true, reason: 'protected' });
});

const rbac = { apiVersion: 'rbac.chthonios.org/v1', metadata: { namespace: 'default', name: 'owner' } };
const protection = [
  { ...rbac, kind: 'Role', spec: { rules: [{ apiGroups: ['*'], resources: ['*'], verbs: ['*'] }] } },
  { ...rbac, kind: 'RoleBinding', spec: { roleRef: { kind: 'Role', name: 'owner', apiGroup: rbac.apiVersion }, subjects: [] } },
];

function fixture() {
  const resources = [];
  const documents = {};
  function add(item, { skill, draft, retired, corrupt, ...options } = {}) {
    const files = skill ? { 'SKILL.md': 'example' } : { 'bin/main.js': '// {{CLI}}\n', 'helper.js': '42' };
    const def = {
      description: 'Released ' + item, main: Object.keys(files)[0],
      files: Object.entries(files).map(([path, bytes]) => ({ path, sha256: sha256(bytes) })),
      ...(!skill && { event: 'PreToolUse', matcher: '^Edit$' }), ...options,
    };
    const v = buildVersion({ kind: skill ? 'Skill' : 'HookHandler', item, def, sequence: 1, revises: [], change: 'private change' });
    resources.push(v.resource);
    if (!draft) resources.push(buildRelease({ name: item, version: v.name, retired, reason: 'private reason' }));
    for (const f of v.files) documents['context-kit/' + f.document] = corrupt && f.path === 'helper.js' ? 'altered' : files[f.path];
    return v.name;
  }
  const version = add('check');
  const skill = add('read', { skill: true });
  const draft = add('check', { draft: true, description: 'Unreleased draft' });
  add('read', { skill: true, draft: true, description: 'Unreleased description' });
  add('retired', { retired: true });
  add('broken', { corrupt: true });
  add('other', { skill: true });
  add('missing-runtime', { runtime: ['chth-runtime-does-not-exist'] });
  add('missing-item', { requires: ['Skill/missing'] });
  return { resources, documents, version, skill, draft };
}

async function setup(t, { protectedServer, htmlErrorFor } = {}) {
  const data = fixture();
  if (protectedServer) data.resources.push(...protection);
  const fake = await startFake({ ...data, htmlErrorFor });
  t.after(() => fake.close());
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const file = path.join(home, '.config', 'chthonios-mcp', 'config.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const p = { baseUrl: fake.baseUrl, headers: { Authorization: 'Bearer private-token' } };
  const profiles = { off: { ...p, kit: 'off' }, text: { ...p, kit: 'text' }, full: p, dev: { ...p, allowUnprotectedHooks: true } };
  fs.writeFileSync(file, JSON.stringify({ profiles }));
  const ctx = makeCtxFor(loadConfig({ homedir: home, env: {}, argv: [] }));
  return { ...data, fake, home, ctx };
}

test('off sends nothing, text and open full list only server skills and retrieve no documents', async (t) => {
  const { ctx, fake, skill } = await setup(t);
  assert.deepEqual(await startHooks(ctx('off')), { skills: [], handlers: [], reason: 'off' });
  assert.equal(fake.requests.length, 0);
  for (const name of ['text', 'full']) {
    const result = await startHooks(ctx(name));
    assert.deepEqual(result.skills.map(s => s.name), ['other', 'read']);
    assert.deepEqual(result.skills[1], { name: 'read', description: 'Released read', version: skill });
    assert.deepEqual(result.handlers, []);
    assert.equal(result.reason, name === 'text' ? 'text' : 'open');
  }
  assert.ok(fake.requests.every(r => r.method === 'GET' && !r.url.startsWith('/documents/')));
});

test('startup verifies and renders every file of the exact release, excluding broken and unavailable handlers', async (t) => {
  const { ctx, fake, version } = await setup(t, { protectedServer: true });
  const c = ctx('full');
  const snapshot = await startHooks(c);
  assert.equal(snapshot.reason, 'protected');
  assert.equal(snapshot.handlers.length, 1);
  const [{ dir }] = snapshot.handlers;
  const expected = '// ' + c.command + '\n';
  assert.deepEqual(snapshot.handlers[0], {
    name: 'check', version, event: 'PreToolUse', matcher: '^Edit$', dir, main: 'bin/main.js',
    files: [{ path: 'bin/main.js', sha256: sha256(expected) }, { path: 'helper.js', sha256: sha256('42') }],
  });
  assert.equal(fs.readFileSync(path.join(dir, 'bin/main.js'), 'utf8'), expected);
  assert.equal(fake.requests.filter(r => r.url.startsWith('/namespaces/context-kit/Release?')).length, 1);
  assert.ok(fake.requests.every(r => r.method === 'GET' && !r.body && (r.url.startsWith('/documents/') || r.url.includes('apiVersion='))));
  assert.doesNotMatch(JSON.stringify(snapshot), /private/);
  fs.writeFileSync(path.join(dir, 'helper.js'), 'tampering');
  assert.deepEqual((await startHooks(c)).handlers, snapshot.handlers);
  assert.equal(fs.readFileSync(path.join(dir, 'helper.js'), 'utf8'), '42');
  fake.docs.get('context-kit/' + version + '--helper.js').body = Buffer.from('tampering');
  assert.deepEqual((await startHooks(c)).handlers, []);
});

test('a changed or retired release after listing cannot pin the original or replacement', async (t) => {
  for (const retire of [true, false]) {
    const { resources, ctx, draft } = await setup(t, { htmlErrorFor: (_, url) => {
      if (url.startsWith('/namespaces/context-kit/Version/check-')) {
        const r = resources.find(r => r.kind === 'Release' && r.metadata.name === 'check');
        if (retire) r.spec.owl = { deprecated: true };
        else r.spec.kit.releases.name = draft;
      }
    } });
    const result = await startHooks(ctx('dev'));
    assert.equal(result.reason, 'development');
    assert.deepEqual(result.handlers, []);
  }
});

test('unreadable role checks still allow discovery but disable even development hooks', async (t) => {
  const { fake, ctx } = await setup(t, { htmlErrorFor: (_, url) => url === '/kinds/Role' ? 403 : undefined });
  const result = await startHooks(ctx('dev'));
  assert.equal(result.reason, 'unknown');
  assert.equal(result.skills.length, 2);
  assert.deepEqual(result.handlers, []);
  assert.ok(!fake.requests.some(r => r.url.startsWith('/documents/')));
});

test('redirects, incomplete lists and malformed responses do not count as known open access', async (t) => {
  let mode;
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/kinds/Role?')) {
      if (mode === 'redirect') return res.writeHead(302, { location: '/elsewhere' }).end();
      if (mode === 'timeout') return;
      if (mode === 'invalid-role') return res.end(JSON.stringify({ metadata: { count: 1 }, spec: { items: [{ ...rbac, kind: 'Role', spec: {} }] } }));
      if (mode === 'malformed') return res.end('{}');
      if (mode === 'incomplete') return res.end(JSON.stringify({ metadata: { count: 1 }, spec: { items: [] } }));
    }
    res.end(JSON.stringify({ metadata: { count: 0 }, spec: { items: [] } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const { ctx } = await setup(t);
  const c = ctx('dev');
  c.profile.baseUrl = 'http://127.0.0.1:' + server.address().port;
  c.kitCheckMs = 200;
  for (mode of ['redirect', 'malformed', 'incomplete', 'timeout', 'invalid-role']) assert.equal((await startHooks(c)).reason, 'unknown', mode);
});

test('internal CLI selects only the pinned MCP profile and emits one private-data-free snapshot', async (t) => {
  const { fake, home, version } = await setup(t);
  const cli = fileURLToPath(new URL('../../bin/cli.js', import.meta.url));
  const env = { HOME: home, PATH: process.env.PATH, CHTHONIOS_BASE: 'http://127.0.0.1:1', CHTHONIOS_PROFILE: 'off' };
  const run = (...args) => promisify(execFile)(process.execPath, [cli, 'hooks', 'start', ...args], { cwd: home, env, timeout: 5000 });
  const { stdout, stderr } = await run('--profile', 'dev');
  assert.equal(JSON.parse(stdout).handlers[0].version, version);
  assert.equal(JSON.parse(stdout).reason, 'development');
  assert.doesNotMatch(stdout + stderr, /private|Gateway Time-out/);
  assert.ok(fake.requests.every(r => r.headers.authorization === 'Bearer private-token'));
  assert.equal(JSON.parse((await run()).stdout).reason, 'off');
  await assert.rejects(run('--base', fake.baseUrl), { code: 2 });
  const failed = await run('--profile', 'private-profile');
  assert.equal(JSON.parse(failed.stdout).reason, 'unavailable');
  assert.doesNotMatch(failed.stdout + failed.stderr, /private/);
});

test('a symlink cannot redirect a handler cache write', async (t) => {
  const { ctx, home } = await setup(t);
  const c = ctx('dev');
  fs.mkdirSync(c.kit.dir, { recursive: true });
  const unrelated = fs.mkdtempSync(path.join(home, 'elsewhere-'));
  fs.symlinkSync(unrelated, path.join(c.kit.dir, 'check'));
  assert.deepEqual((await startHooks(c)).handlers, []);
  assert.deepEqual(fs.readdirSync(unrelated), []);
});

test('a service failure cannot leak its body through the startup CLI', async (t) => {
  const { home } = await setup(t, { htmlErrorFor: () => 503 });
  const cli = fileURLToPath(new URL('../../bin/cli.js', import.meta.url));
  const { stdout, stderr } = await promisify(execFile)(process.execPath, [cli, 'hooks', 'start', '--profile', 'dev'], {
    cwd: home, env: { HOME: home, PATH: process.env.PATH }, timeout: 5000,
  });
  assert.deepEqual(JSON.parse(stdout), { skills: [], handlers: [], reason: 'unavailable' });
  assert.equal(stderr, '');
});

test('startup request and byte budgets cover multiple reads without affecting ordinary kit clients', async (t) => {
  const { Client } = await import('../../src/mcp/client.js');
  const fake = await startFake({ documents: { 'context-kit/x': 'abc' } });
  t.after(() => fake.close());
  const profile = { baseUrl: fake.baseUrl };
  const file = '/documents/context-kit/x';
  const reads = new Client(profile, { budget: { requests: 1, bytes: 10 } });
  assert.equal((await reads.getBytes(file)).toString(), 'abc');
  await assert.rejects(reads.getBytes(file), /request budget/);
  assert.equal(fake.requests.length, 1);
  const bytes = new Client(profile, { budget: { requests: 5, bytes: 5 } });
  await bytes.getBytes(file);
  await assert.rejects(bytes.getBytes(file), /response budget/);
  assert.equal((await new Client(profile).getBytes(file)).toString(), 'abc');
});

for (const mode of ['missing config', 'omitted baseUrl']) {
  test(`${mode} permits discovery but never trusts a protected fallback in startup or config_info`, async (t) => {
    const { fake, home } = await setup(t, { protectedServer: true });
    const file = path.join(home, '.config', 'chthonios-mcp', 'config.json');
    if (mode === 'missing config') fs.unlinkSync(file);
    else fs.writeFileSync(file, JSON.stringify({ profiles: { local: { kit: 'full', allowUnprotectedHooks: true } } }));
    const config = loadConfig({ homedir: home, env: {}, argv: [] });
    const ctxFor = makeCtxFor(config);
    const ctx = ctxFor();
    assert.equal(ctx.profile.baseUrl, 'http://localhost:8080/iac');
    // Route all calls to the temporary service without touching the real fallback.
    const fetch = globalThis.fetch;
    t.mock.method(globalThis, 'fetch', (url, options) => fetch(fake.baseUrl + url.slice(ctx.profile.baseUrl.length), options));
    const snapshot = await startHooks(ctx);
    assert.equal(snapshot.skills.length, 2);
    assert.equal(snapshot.reason, 'fallback');
    assert.deepEqual(snapshot.handlers, []);
    assert.ok(!fake.requests.some(r => r.url.startsWith('/documents/')));

    const server = createServer({ config, ctxFor });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new McpClient({ name: 'test', version: '0' });
    await Promise.all([server.connect(st), client.connect(ct)]);
    t.after(() => client.close());
    const info = await client.callTool({ name: 'config_info', arguments: {} });
    const { kit } = JSON.parse(info.content[0].text);
    assert.equal(kit.releaseProtected, true);
    assert.equal(kit.rolesProtected, true);
    assert.deepEqual(kit.hooks, { enabled: false, reason: 'fallback' });
  });
}

for (const mode of ['repeated binding', 'repeated role', 'changing total', 'complete']) {
  test(`development access check with paged rules and ${mode}`, async (t) => {
    const { ctx, fake } = await setup(t, { protectedServer: true });
    const row = protection[mode === 'repeated role' ? 0 : 1];
    const fetch = globalThis.fetch;
    t.mock.method(globalThis, 'fetch', (url, options) => {
      const { pathname, searchParams } = new URL(url);
      if (pathname !== '/kinds/' + row.kind) return fetch(url, options);
      const first = searchParams.get('offset') === '0';
      const item = first || mode.startsWith('repeated') ? row : { ...row, metadata: { ...row.metadata, name: 'another' } };
      const count = first && mode === 'changing total' ? 3 : 2;
      return Response.json({ metadata: { count }, spec: { items: [item] } });
    });
    const snapshot = await startHooks(ctx('dev'));
    assert.equal(snapshot.skills.length, 2);
    if (mode === 'complete') {
      assert.equal(snapshot.reason, 'protected');
      assert.equal(snapshot.handlers.length, 1);
    } else {
      assert.equal(snapshot.reason, 'unknown');
      assert.deepEqual(snapshot.handlers, []);
      assert.ok(!fake.requests.some(r => r.url.startsWith('/documents/')));
    }
  });
}
