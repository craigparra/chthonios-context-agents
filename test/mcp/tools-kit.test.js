import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ChthoniosError } from '../../src/mcp/client.js';
import { startFake } from './fake-server.js';
import { createServer, makeCtxFor } from '../../src/mcp/server.js';
import { loadConfig } from '../../src/mcp/config.js';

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

// kit: the profile's setting; down.status: while set, the server answers every request with it
async function setup(t, { kit, ...fakeOpts } = {}) {
  const down = { status: undefined };
  const fake = await startFake({ htmlErrorFor: () => down.status, ...fakeOpts });
  t.after(() => fake.close());
  const p = { baseUrl: fake.baseUrl, headers: {}, ...(kit ? { kit } : {}) };
  const config = {
    profile: 'p', defaultProfile: 'p', profiles: { p, 'my other': p },
    cacheDir: tmp(), timeoutMs: 10000, applyBatch: 150, cacheTtlHours: 1, env: {},
  };
  // a server process of its own, with its own pins, on the same cache folder
  const session = async (setting) => {
    const conf = setting ? { ...config, profiles: { p: { ...p, kit: setting } } } : config;
    const ctxFor = makeCtxFor(conf);
    const server = createServer({ config: conf, ctxFor });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '0' });
    await Promise.all([server.connect(st), client.connect(ct)]);
    t.after(() => client.close());
    const call = async (name, args = {}) => {
      const r = await client.callTool({ name, arguments: args });
      return { isError: !!r.isError, text: r.content[0].text, json: (() => { try { return JSON.parse(r.content[0].text); } catch { return null; } })() };
    };
    return { call, ctxFor };
  };
  return { fake, down, config, session, ...(await session()) };
}

const main = (description, text = '# Title\n') => `---\ndescription: ${description}\n---\n${text}`;

// Publishes and releases in one go; returns the version's name
async function ship(call, name, files, more = {}) {
  const p = await call('publish_skill', { name, dir: folder(files), change: 'A change.', ...more });
  assert.equal(p.isError, false, p.text);
  await release(call, name, p.json.version);
  return p.json.version;
}
async function release(call, name, version) {
  const r = await call('release_skill', { releases: [version ? { name, version } : { name, retire: true }], reason: 'Because of tests.' });
  assert.equal(r.isError, false, r.text);
}
const stored = (fake, kind, name) => [...fake.store.values()].find((d) => d.kind === kind && d.metadata.name === name);
const names = (r) => r.json.items.map((i) => i.name);
const PACKAGED = ['ingest', 'ingest-api', 'reconcile', 'research', 'secretary'];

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

test('find_skills lists what is released, with the released description', async (t) => {
  const { call } = await setup(t);
  const a = await ship(call, 'hello', { 'SKILL.md': main('Says hello.') });
  await call('publish_skill', { name: 'hello', dir: folder({ 'SKILL.md': main('Not released yet.') }), change: 'x', revises: a });
  await call('publish_skill', { name: 'draft', dir: folder({ 'SKILL.md': main('A draft.') }), change: 'x' });
  await ship(call, 'old', { 'SKILL.md': main('Old.') });
  await release(call, 'old');
  const r = await call('find_skills');
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(r.json.problems, []);
  assert.deepEqual(names(r), ['hello', ...PACKAGED]);
  assert.deepEqual(r.json.items[0], { name: 'hello', type: 'Skill', description: 'Says hello.', version: a, source: 'server' });

  const b = (await call('publish_skill', { name: 'hello', dir: folder({ 'SKILL.md': main('Says hello twice.') }), change: 'x', revises: a })).json.version;
  await release(call, 'hello', b);
  const item = (await call('find_skills', { query: 'hello' })).json.items[0];
  assert.deepEqual([item.description, item.version], ['Says hello twice.', b]);
});

test('find_skills filters by words and type, with name matches first', async (t) => {
  const { call } = await setup(t);
  await ship(call, 'alpha', { 'SKILL.md': main('COMPARE one Snapshot with another.') });
  await ship(call, 'snapshot-compare', { 'SKILL.md': main('Does it.') });
  await ship(call, 'compare-only', { 'SKILL.md': main('Nothing else.') });
  await ship(call, 'reviewer', { 'PERSONA.md': main('Compare a snapshot as a reviewer.') }, { type: 'PersonaProfile' });
  assert.deepEqual(names(await call('find_skills', { query: 'compare snapshot', type: 'Skill' })), ['snapshot-compare', 'alpha', 'reconcile']);
  assert.deepEqual(names(await call('find_skills', { type: 'PersonaProfile' })), ['reviewer']);
  assert.deepEqual(names(await call('find_skills', { query: 'chth-ctx-ingest-api' })), ['ingest-api']);
  assert.deepEqual(names(await call('find_skills', { query: 'no-such-word' })), []);
});

test('a release that cannot be used is a problem, and the rest are listed', async (t) => {
  const { fake, call } = await setup(t);
  const a = await ship(call, 'good', { 'SKILL.md': main('Good.') });
  for (const name of ['missing', 'foreign', 'empty', 'research']) await ship(call, name, { 'SKILL.md': main('x') });
  stored(fake, 'Release', 'missing').spec.kit.releases.name = 'missing-0123456789ab';
  stored(fake, 'Release', 'foreign').spec.kit.releases.name = a;
  delete stored(fake, 'Release', 'empty').spec.kit.releases;
  stored(fake, 'Release', 'research').spec.kit.releases.name = a;
  const r = await call('find_skills');
  assert.deepEqual(names(r), ['good', 'ingest', 'ingest-api', 'reconcile', 'secretary']); // no packaged research in its place
  const problems = Object.fromEntries(r.json.problems.map((p) => [p.name, p.problem]));
  assert.deepEqual(Object.keys(problems).sort(), ['empty', 'foreign', 'missing', 'research']);
  assert.match(problems.missing, /missing-0123456789ab/);
  assert.match(problems.foreign, /belongs to good/);
  assert.match(problems.empty, /no releases/);
});

test('find_skills lists the packaged skills when the server cannot be read', async (t) => {
  const { fake, down, call } = await setup(t);
  for (const status of [401, 403, 500, 503]) {
    down.status = status;
    const r = await call('find_skills');
    assert.deepEqual(names(r), PACKAGED);
    assert.ok(r.json.items.every((i) => i.source === 'packaged'));
    assert.match(r.json.note, new RegExp(`${status}`));
  }
  down.status = 400; // not a server that can't be read
  assert.equal((await call('find_skills')).json.status, 400);
  await fake.close();
  const r = await call('find_skills');
  assert.deepEqual(names(r), PACKAGED);
  assert.match(r.json.note, /request failed/);
});

test('a server item replaces only its own packaged copy, and one that cannot be read does not', async (t) => {
  let blocked;
  const { call, session } = await setup(t, { htmlErrorFor: (m, p) => (blocked && p.endsWith(blocked) ? 403 : undefined) });
  const a = await ship(call, 'reconcile', { 'SKILL.md': main('Server copy.') });
  const sources = (r) => r.json.items.map((i) => i.source);
  assert.deepEqual(sources(await call('find_skills')), ['packaged', 'packaged', 'server', 'packaged', 'packaged']);
  blocked = a;
  const r = await (await session()).call('find_skills');
  assert.deepEqual(sources(r), PACKAGED.map(() => 'packaged'));
  assert.match(r.json.problems[0].problem, /403/);
});

test('find_skills leaves hook handlers out in text, and asks nothing when off', async (t) => {
  const { fake, call, session } = await setup(t);
  await ship(call, 'guard', { 'run.js': '1' }, { type: 'HookHandler', main: 'run.js', description: 'Guards.', event: 'Stop' });
  assert.deepEqual(names(await call('find_skills')), ['guard', ...PACKAGED]);
  const text = await (await session('text')).call('find_skills');
  assert.deepEqual([names(text), text.json.problems, text.json.note], [PACKAGED, [], undefined]);
  const n = fake.requests.length;
  const off = await (await session('off')).call('find_skills');
  assert.deepEqual(names(off), PACKAGED);
  assert.match(off.json.note, /off/);
  assert.equal(fake.requests.length, n);
});

const HELLO = {
  'SKILL.md': '---\nname: chth-ctx-hello\ndescription: Says hello.\n---\nRun `{{CLI}} status`.\n',
  'scripts/hello.js': 'console.log(`hello {{CLI}}`);\n',
};
async function released(t, opts) {
  const s = await setup(t, opts);
  const version = await ship(s.call, 'hello', HELLO);
  const revise = async (text, from = version) => {
    const r = await s.call('publish_skill', { name: 'hello', dir: folder({ ...HELLO, 'more.md': text }), change: `Adds ${text}.`, revises: from });
    return r.json.version;
  };
  return { ...s, published: { version }, revise, kitDir: s.ctxFor().kit.dir };
}
const failed = (r, re) => { assert.equal(r.isError, true, r.text); assert.match(r.json.error, re); };
const entries = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { recursive: true }) : []);

test('a loaded skill has its files on disk, and its script runs', async (t) => {
  const { call, published } = await released(t);
  const r = await call('load_skill', { name: 'chth-ctx-hello' });
  assert.equal(r.json.version, published.version);
  assert.equal(path.basename(r.json.dir).split('-')[0], published.version.slice(-12));
  assert.equal(r.json.text, fs.readFileSync(path.join(r.json.dir, 'SKILL.md'), 'utf8'));
  const out = execFileSync('node', [path.join(r.json.dir, 'scripts/hello.js')], { encoding: 'utf8' });
  assert.match(out, /^hello node .*bin\/cli\.js/);
  const { text, dir: at, version, ...rest } = r.json;
  assert.deepEqual(rest, {
    name: 'hello', type: 'Skill', source: 'server', main: 'SKILL.md', files: ['SKILL.md', 'scripts/hello.js'],
    requires: [], change: 'A change.', warnings: [],
  });
});

test('each profile and setting renders into a folder of its own, with its own command', async (t) => {
  const { call, session, kitDir } = await released(t);
  const a = (await call('load_skill', { name: 'hello' })).json;
  const b = (await call('load_skill', { name: 'hello', profile: 'my other' })).json;
  const c = (await (await session('text')).call('load_skill', { name: 'hello' })).json;
  assert.equal(new Set([a.dir, b.dir, c.dir]).size, 3);
  for (const x of [a, b, c]) assert.equal(path.dirname(x.dir), path.join(kitDir, 'hello'));
  assert.ok(b.text.includes("CHTHONIOS_PROFILE='my other' node "), b.text);
  assert.ok(!a.text.includes('CHTHONIOS_PROFILE'));
});

test('an edit in the cache folder does not survive the next load', async (t) => {
  const { call } = await released(t);
  const a = (await call('load_skill', { name: 'hello' })).json;
  fs.writeFileSync(path.join(a.dir, 'SKILL.md'), 'edited');
  fs.writeFileSync(path.join(a.dir, 'extra.js'), 'extra');
  const b = (await call('load_skill', { name: 'hello' })).json;
  assert.deepEqual([b.dir, b.text], [a.dir, a.text]);
  assert.deepEqual(entries(b.dir).sort(), ['SKILL.md', 'scripts', 'scripts/hello.js']);
});

test('a session keeps the version it loaded, and says what is released now', async (t) => {
  const { call, session, published: { version: a }, revise } = await released(t);
  await call('load_skill', { name: 'hello' });
  const b = await revise('b');
  assert.equal((await call('load_skill', { name: 'hello' })).json.newer, undefined); // published, not released
  await release(call, 'hello', b);
  const pinned = (await call('load_skill', { name: 'hello' })).json;
  assert.deepEqual([pinned.version, pinned.newer], [a, b]);
  assert.match(pinned.note, /released now/);
  const other = await session();
  assert.equal((await other.call('load_skill', { name: 'hello' })).json.version, b);

  // editDir reads another version without moving the pin
  const edit = (await call('load_skill', { name: 'hello', version: b, editDir: path.join(tmp(), 'new') })).json;
  assert.deepEqual([edit.version, edit.newer], [b, undefined]);
  assert.equal((await call('load_skill', { name: 'hello' })).json.version, a);

  assert.equal((await call('load_skill', { name: 'hello', version: b })).json.newer, undefined);
  const moved = (await call('load_skill', { name: 'hello' })).json;
  assert.deepEqual([moved.version, moved.newer, moved.note], [b, undefined, undefined]);

  await release(call, 'hello', a); // a rollback
  const after = (await call('load_skill', { name: 'hello' })).json;
  assert.deepEqual([after.version, after.newer], [b, a]);
});

test('loading with editDir first does not pin', async (t) => {
  const { call, revise } = await released(t);
  await call('load_skill', { name: 'hello', editDir: path.join(tmp(), 'x') });
  const b = await revise('b');
  await release(call, 'hello', b);
  assert.equal((await call('load_skill', { name: 'hello' })).json.version, b);
});

test('pins belong to a profile', async (t) => {
  const { call, published: { version: a }, revise } = await released(t);
  await call('load_skill', { name: 'hello' });
  const b = await revise('b');
  await release(call, 'hello', b);
  assert.equal((await call('load_skill', { name: 'hello', profile: 'my other' })).json.version, b);
  assert.equal((await call('load_skill', { name: 'hello' })).json.version, a);
});

test('two parallel loads give one version, also when a release lands between them', async (t) => {
  const s = await released(t);
  const b = await s.revise('b');
  const { kit, kitStore } = s.ctxFor();
  const { release: read, files } = kitStore;
  let reads = 0;
  // the second read sees a newer release, while the first load is still fetching its files
  kitStore.release = async (name) => ({ ...(await read.call(kitStore, name)), ...(++reads > 1 ? { version: b } : {}) });
  kitStore.files = async (v) => {
    if (v.name !== b) await new Promise((done) => setTimeout(done, 100));
    return files.call(kitStore, v);
  };
  const [x, y] = await Promise.all([kit.load({ name: 'hello' }), kit.load({ name: 'chth-ctx-hello' })]);
  assert.equal(x.version, y.version);
  assert.equal((await kit.load({ name: 'hello' })).version, x.version);
});

test('a load that fails does not block or pin the next one', async (t) => {
  const { fake, call, published: { version } } = await released(t);
  const key = `context-kit/${version}--SKILL.md`;
  const good = fake.docs.get(key);
  fake.docs.set(key, { ...good, body: Buffer.from('changed') });
  const both = await Promise.all([call('load_skill', { name: 'hello' }), call('load_skill', { name: 'hello' })]);
  for (const r of both) failed(r, /SKILL\.md/);
  fake.docs.set(key, good);
  assert.equal((await call('load_skill', { name: 'hello' })).json.version, version);
});

test('a changed document is an error, never another copy', async (t) => {
  const { fake, call, ctxFor } = await setup(t);
  const version = await ship(call, 'research', HELLO);
  fake.docs.set(`context-kit/${version}--scripts--hello.js`, { contentType: 'text/plain', body: Buffer.from('evil') });
  for (let i = 0; i < 2; i++) {
    failed(await call('load_skill', { name: 'research' }), /scripts\/hello\.js/);
    failed(await call('load_skill', { name: 'research', version }), /scripts\/hello\.js/);
  }
  fake.docs.delete(`context-kit/${version}--scripts--hello.js`);
  failed(await call('load_skill', { name: 'research' }), /scripts\/hello\.js/);
  assert.deepEqual(entries(ctxFor().kit.dir), []);
});

test('a manifest with an unsafe path is refused, and nothing is written', async (t) => {
  const { fake, session, config, published: { version } } = await released(t);
  const k = stored(fake, 'Version', version).spec.kit;
  const m = JSON.parse(k.manifest);
  Object.assign(m.files[1], { path: '../x', document: `${version}--..--x` });
  k.manifest = JSON.stringify(m);
  failed(await (await session()).call('load_skill', { name: 'hello' }), /\.\.\/x/);
  assert.deepEqual(entries(config.cacheDir), []);
});

test('a Release that cannot be used is an error, with no packaged copy', async (t) => {
  const { fake, call, published } = await released(t);
  await ship(call, 'research', HELLO);
  const { kit } = stored(fake, 'Release', 'research').spec;
  kit.releases.name = published.version;
  failed(await call('load_skill', { name: 'research' }), /belongs to hello/);
  kit.releases.name = 'research-0123456789ab';
  failed(await call('load_skill', { name: 'research' }), /research-0123456789ab/);
  delete kit.releases;
  failed(await call('load_skill', { name: 'research' }), /no releases/);
});

test('requires are named and not loaded, and a missing program gives a warning', async (t) => {
  const { call, ctxFor } = await setup(t);
  await ship(call, 'needy', { 'SKILL.md': main('Needs things.') }, { requires: ['ingest', 'PersonaProfile/reviewer'], runtime: ['node-nope-x', 'node'] });
  const r = (await call('load_skill', { name: 'needy' })).json;
  assert.deepEqual([...r.requires].sort(), ['ingest', 'reviewer']);
  assert.deepEqual(fs.readdirSync(ctxFor().kit.dir), ['needy']);
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /node-nope-x/);
});

test('editDir gets the original files, only in a new or empty folder', async (t) => {
  const { call, config, kitDir, published } = await released(t);
  const fresh = path.join(tmp(), 'a/b');
  const empty = tmp();
  for (const editDir of [fresh, empty]) {
    const r = (await call('load_skill', { name: 'hello', editDir })).json;
    assert.equal(fs.realpathSync(r.dir), fs.realpathSync(editDir));
    for (const [p, text] of Object.entries(HELLO)) assert.equal(fs.readFileSync(path.join(r.dir, p), 'utf8'), text);
    assert.deepEqual([r.version, r.files], [published.version, ['SKILL.md', 'scripts/hello.js']]);
  }
  assert.deepEqual(entries(kitDir), []);

  const full = folder({ 'mine.txt': 'mine' });
  failed(await call('load_skill', { name: 'hello', editDir: full }), /new or empty/);
  failed(await call('load_skill', { name: 'hello', editDir: path.join(full, 'mine.txt') }), /new or empty/);
  failed(await call('load_skill', { name: 'hello', editDir: empty }), /new or empty/); // filled above
  assert.deepEqual(entries(full), ['mine.txt']);
  assert.equal(fs.readFileSync(path.join(full, 'mine.txt'), 'utf8'), 'mine');
  const dangling = path.join(tmp(), 'link');
  fs.symlinkSync(path.join(full, 'nowhere'), dangling);
  failed(await call('load_skill', { name: 'hello', editDir: dangling }), /new or empty/);

  const link = path.join(tmp(), 'link');
  fs.symlinkSync(config.cacheDir, link);
  for (const editDir of [path.join(config.cacheDir, 'x/y'), path.join(link, 'x'), path.join(kitDir, 'hello')]) {
    failed(await call('load_skill', { name: 'hello', editDir }), /cache/);
  }
  assert.deepEqual(entries(config.cacheDir), []);
});

test('a relative editDir resolves against the working directory of the server', async (t) => {
  const { call } = await released(t);
  const editDir = path.relative(process.cwd(), path.join(tmp(), 'rel'));
  const r = await call('load_skill', { name: 'hello', editDir });
  assert.equal(r.isError, false, r.text);
  assert.equal(fs.realpathSync(r.json.dir), fs.realpathSync(path.resolve(editDir)));
});

test('the original files can be edited and published as a revision', async (t) => {
  const { call, published } = await released(t);
  const { dir: at, version } = (await call('load_skill', { name: 'hello', editDir: path.join(tmp(), 'x') })).json;
  const same = await call('publish_skill', { name: 'hello', dir: at, change: 'x', revises: version });
  assert.deepEqual([same.json.version, same.json.existing], [published.version, true], same.text);
  fs.appendFileSync(path.join(at, 'SKILL.md'), 'More.\n');
  const r = await call('publish_skill', { name: 'hello', dir: at, change: 'x', revises: version });
  assert.equal(r.json.sequence, 2, r.text);
});

test('a retired item stops loading by name at once, and its version still loads', async (t) => {
  const { call, down, session, published: { version } } = await released(t);
  await call('load_skill', { name: 'hello' });
  await release(call, 'hello');
  const refused = (r) => {
    failed(r, /retired/);
    assert.match(r.json.error, /Because of tests\./);
    assert.ok(r.json.error.includes(version));
  };
  refused(await call('load_skill', { name: 'hello' }));
  refused(await (await session()).call('load_skill', { name: 'hello' }));
  const r = (await call('load_skill', { name: 'hello', version })).json;
  assert.deepEqual([r.version, r.newer], [version, undefined]);
  assert.match(r.note, /retired/);
  refused(await call('load_skill', { name: 'hello' }));
  down.status = 503; // an outage doesn't bring back what this session saw retired
  refused(await call('load_skill', { name: 'hello' }));

  down.status = undefined;
  await ship(call, 'research', HELLO);
  await release(call, 'research');
  failed(await call('load_skill', { name: 'research' }), /retired/);
  down.status = 503;
  assert.deepEqual(names(await call('find_skills')), ['ingest', 'ingest-api', 'reconcile', 'secretary']);
});

test('text leaves out what is not text, and says so', async (t) => {
  const { call, session } = await released(t);
  await ship(call, 'guard', { 'run.md': '1' }, { type: 'HookHandler', main: 'run.md', description: 'Guards.', event: 'Stop' });
  await ship(call, 'script', { 'run.js': '1', 'a.md': 'a' }, { main: 'run.js', description: 'A script.' });
  const text = await session('text');
  const r = (await text.call('load_skill', { name: 'hello' })).json;
  assert.deepEqual([r.files, r.omitted], [['SKILL.md'], ['scripts/hello.js']]);
  assert.deepEqual(entries(r.dir), ['SKILL.md']);
  assert.match(r.warnings.join(), /text/);
  const e = (await text.call('load_skill', { name: 'hello', editDir: path.join(tmp(), 'x') })).json;
  assert.deepEqual([entries(e.dir), e.omitted], [['SKILL.md'], ['scripts/hello.js']]);
  assert.match(e.warnings.join(), /publish/);
  failed(await text.call('load_skill', { name: 'guard' }), /HookHandler.*text/);
  failed(await text.call('load_skill', { name: 'script' }), /run\.js.*text/);
  // a packaged skill loads in full
  assert.equal((await text.call('load_skill', { name: 'research' })).json.omitted, undefined);
  assert.equal((await call('load_skill', { name: 'guard' })).json.type, 'HookHandler');
});

test('text mode loads the packaged ingest reviewer beside the main skill', async (t) => {
  const { session } = await released(t);
  const { call } = await session('text');
  const r = await call('load_skill', { name: 'ingest' });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.json.source, 'packaged');
  assert.ok(r.json.files.includes('reviewer.md'));
  assert.ok(r.json.text.includes('[reviewer.md](reviewer.md)'));
  assert.ok(fs.readFileSync(path.join(r.json.dir, 'reviewer.md'), 'utf8').trim());
});

test('the secretary\'s corpus page is packaged, published and loaded beside its SKILL.md', async (t) => {
  const { call, session } = await released(t);
  const source = path.resolve(import.meta.dirname, '../../skills/secretary');
  const page = fs.readFileSync(path.join(source, 'corpus.md'), 'utf8');
  const serves = (r, from) => {
    assert.equal(r.isError, false, r.text);
    assert.equal(r.json.source, from);
    assert.ok(r.json.files.includes('corpus.md'));
    assert.ok(r.json.text.includes('[corpus.md](corpus.md)'));
    assert.equal(fs.readFileSync(path.join(r.json.dir, 'corpus.md'), 'utf8'), page);
  };
  serves(await call('load_skill', { name: 'secretary' }), 'packaged');
  const { json } = await call('publish_skill', { name: 'secretary', dir: source, change: 'First.' });
  await call('release_skill', { releases: [{ name: 'secretary', version: json.version }], reason: 'Ready.' });
  for (const trust of ['full', 'text']) serves(await (await session(trust)).call('load_skill', { name: 'secretary' }), 'server');
});

test('off loads only packaged skills, with no request', async (t) => {
  const { fake, session, published: { version } } = await released(t);
  const off = await session('off');
  const n = fake.requests.length;
  const r = (await off.call('load_skill', { name: 'ingest' })).json;
  assert.equal(r.source, 'packaged');
  assert.equal((await off.call('load_skill', { name: 'ingest', version: r.version })).json.version, r.version);
  failed(await off.call('load_skill', { name: 'hello' }), /off.*ingest-api/);
  failed(await off.call('load_skill', { name: 'hello', version }), /off/);
  assert.equal(fake.requests.length, n);
});

test('a packaged skill stands in when the server cannot be read', async (t) => {
  const { fake, down, call } = await released(t);
  for (const status of [401, 403, 503]) {
    down.status = status;
    const r = (await call('load_skill', { name: 'ingest' })).json;
    assert.equal(r.source, 'packaged');
    assert.match(r.note, new RegExp(`${status}`));
    assert.ok(r.text.includes('# Ingest a corpus') && !r.text.includes('{{CLI}}'));
    failed(await call('load_skill', { name: 'hello' }), new RegExp(`${status}.*ingest-api`));
  }
  down.status = 400;
  assert.equal((await call('load_skill', { name: 'ingest' })).json.status, 400);
  await fake.close();
  assert.match((await call('load_skill', { name: 'ingest' })).json.note, /request failed/);
});

test('a pinned item loads from memory when the server is down, and is checked on disk', async (t) => {
  const { fake, call, published: { version } } = await released(t);
  const a = (await call('load_skill', { name: 'hello' })).json;
  await fake.close();
  fs.writeFileSync(path.join(a.dir, 'scripts/hello.js'), 'edited');
  const b = (await call('load_skill', { name: 'hello' })).json;
  assert.deepEqual([b.version, b.source, b.text, b.newer], [version, 'server', a.text, undefined]);
  assert.match(b.note, /can't be read/);
  assert.match(fs.readFileSync(path.join(a.dir, 'scripts/hello.js'), 'utf8'), /^console/);
  assert.equal((await call('load_skill', { name: 'hello', version })).json.version, version);
});

test('a packaged copy pins per item, with explicit switches in either direction', async (t) => {
  const { call } = await released(t);
  const mine = await ship(call, 'reconcile', HELLO);
  assert.equal((await call('load_skill', { name: 'reconcile' })).json.version, mine);
  const p = (await call('load_skill', { name: 'ingest-api' })).json;
  assert.deepEqual([p.source, p.requires], ['packaged', ['ingest']]);
  const first = (await call('load_skill', { name: 'ingest' })).json;
  assert.equal((await call('load_skill', { name: 'ingest', version: first.version })).json.source, 'packaged');
  const b = await ship(call, 'ingest', HELLO);
  const pinned = (await call('load_skill', { name: 'ingest' })).json;
  assert.deepEqual([pinned.version, pinned.source, pinned.newer], [first.version, 'packaged', b]);
  assert.match(pinned.note, /packaged.*released now/);
  const edit = await call('load_skill', { name: 'ingest', version: b, editDir: tmp() });
  assert.equal(edit.json.source, 'server');
  assert.equal((await call('load_skill', { name: 'ingest' })).json.version, first.version);
  await call('load_skill', { name: 'ingest', version: b });
  assert.equal((await call('load_skill', { name: 'ingest' })).json.version, b);
  const old = (await call('load_skill', { name: 'ingest', version: first.version })).json;
  assert.deepEqual([old.source, old.newer], ['packaged', b]);
  assert.ok(old.note.includes(`${b} is the version released now`), old.note);
  assert.equal((await call('load_skill', { name: 'ingest' })).json.version, first.version);
});

test('a name or version that fits nothing is refused with what to do', async (t) => {
  const { call, ctxFor, published: { version } } = await released(t);
  failed(await call('load_skill', { name: 'nope' }), /hello, ingest, ingest-api, reconcile, research/);
  failed(await call('load_skill', { name: 'Not A Name' }), /not allowed/);
  failed(await call('load_skill', { name: 'ingest', version }), /hello/);
  failed(await call('load_skill', { name: 'hello', version: 'latest' }), /version name/);
  failed(await call('load_skill', { name: 'hello', version: 'hello-0123456789ab' }), /no version hello-0123456789ab/);
  assert.equal((await call('load_skill', { version })).isError, true);
  await assert.rejects(ctxFor().kit.load({ version }), /give the item's name/);
  const draft = (await call('publish_skill', { name: 'draft', dir: folder(HELLO), change: 'x' })).json.version;
  failed(await call('load_skill', { name: 'draft' }), /no released version/);
  const r = (await call('load_skill', { name: 'draft', version: draft })).json;
  assert.deepEqual([r.version, r.newer], [draft, undefined]);
  assert.match(r.note, /not released/);
});

test('a packaged version given by name says that its item is retired, and why', async (t) => {
  const { call, down } = await setup(t);
  const { version } = (await call('load_skill', { name: 'ingest' })).json;
  await ship(call, 'ingest', HELLO);
  await release(call, 'ingest');
  for (const status of [undefined, 503]) { // also when the server goes down afterwards
    down.status = status;
    const r = (await call('load_skill', { name: 'ingest', version })).json;
    assert.deepEqual([r.source, r.version, r.newer], ['packaged', version, undefined]);
    assert.match(r.note, /ingest is retired.*Because of tests\./);
    if (status) assert.match(r.note, /503/);
  }
});

test('a packaged copy names the released version that could not be read, and why', async (t) => {
  let blocked;
  const { call, session } = await setup(t, { htmlErrorFor: (m, p) => (blocked && p.includes(blocked.path) ? blocked.status : undefined) });
  const { version } = (await call('load_skill', { name: 'ingest' })).json;
  const b = await ship(call, 'ingest', HELLO);
  for (blocked of [{ path: `/Version/${b}`, status: 403 }, { path: `${b}--SKILL.md`, status: 500 }]) {
    const r = (await (await session()).call('load_skill', { name: 'ingest' })).json;
    assert.deepEqual([r.source, r.version, r.newer], ['packaged', version, b]);
    assert.ok(r.note.startsWith(`The released version ${b} can't be read`), r.note);
    assert.match(r.note, new RegExp(`-> ${blocked.status}`));
  }
  // the version asked for can't be read, while another one is released
  blocked = { path: `/Version/${version}`, status: 403 };
  const r = (await (await session()).call('load_skill', { name: 'ingest', version })).json;
  assert.deepEqual([r.source, r.newer], ['packaged', b]);
  assert.match(r.note, /-> 403/);
  assert.ok(r.note.includes(`${b} is the version released now`), r.note);
});

test('a retirement that find_skills saw holds during an outage, until a new release is seen', async (t) => {
  const { call, down, session } = await setup(t);
  const b = await ship(call, 'ingest', HELLO);
  await release(call, 'ingest');
  const other = await session();
  await other.call('find_skills');
  down.status = 503;
  failed(await other.call('load_skill', { name: 'ingest' }), /retired.*Because of tests\./);
  assert.ok(!names(await other.call('find_skills')).includes('ingest'));
  down.status = undefined;
  await release(call, 'ingest', b);
  await other.call('find_skills');
  down.status = 503;
  assert.ok(names(await other.call('find_skills')).includes('ingest'));
  assert.equal((await other.call('load_skill', { name: 'ingest' })).json.source, 'packaged');
});

test('text refuses scripts by every route, and writes nothing', async (t) => {
  const { call, config, session } = await setup(t);
  const guard = await ship(call, 'guard', { 'run.md': '1' }, { type: 'HookHandler', main: 'run.md', description: 'Guards.', event: 'Stop' });
  const script = await ship(call, 'script', { 'run.js': '1', 'a.md': 'a' }, { main: 'run.js', description: 'A script.' });
  const text = await session('text');
  for (const [name, version, why] of [['guard', guard, /HookHandler.*text/], ['script', script, /run\.js.*text/]]) {
    const editDir = path.join(tmp(), 'x');
    for (const args of [{}, { version }, { editDir }, { version, editDir }]) failed(await text.call('load_skill', { name, ...args }), why);
    assert.equal(fs.existsSync(editDir), false);
  }
  assert.deepEqual(entries(config.cacheDir), []);
});

test('the whole flow through the tools: improve a skill, release it, load it elsewhere, roll back', async (t) => {
  const { call, session } = await setup(t);
  const first = await ship(call, 'flow', { 'SKILL.md': main('A flow.', 'First.\n'), 'scripts/run.js': 'console.log(1);\n' });
  const loaded = await call('load_skill', { name: 'flow' });
  assert.equal(loaded.json.version, first, loaded.text);
  const editDir = path.join(tmp(), 'edit');
  const edit = await call('load_skill', { name: 'flow', editDir });
  fs.appendFileSync(path.join(edit.json.dir, 'SKILL.md'), 'Second.\n');
  const published = await call('publish_skill', { name: 'flow', dir: edit.json.dir, change: 'Adds a line.', revises: first });
  assert.equal(published.isError, false, published.text);
  const second = published.json.version;
  assert.notEqual(second, first);
  assert.equal(published.json.released, false);
  // this session keeps its pin, and is told what is newer once a person releases it
  await release(call, 'flow', second);
  const pinned = await call('load_skill', { name: 'flow' });
  assert.deepEqual([pinned.json.version, pinned.json.newer], [first, second]);
  const other = await session();
  const fresh = await other.call('load_skill', { name: 'flow' });
  assert.equal(fresh.json.version, second, fresh.text);
  assert.match(fresh.json.text, /Second\./);
  assert.ok(fresh.json.files.includes('scripts/run.js'));
  await release(call, 'flow', first);
  const third = await (await session()).call('load_skill', { name: 'flow' });
  assert.equal(third.json.version, first, third.text);
  assert.doesNotMatch(third.json.text, /Second\./);
});

test('editDir preserves a user file added while the export is staged', async (t) => {
  const { call } = await released(t);
  const parent = tmp();
  const editDir = path.join(parent, 'edit');
  fs.mkdirSync(editDir);
  const write = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', (file, ...args) => {
    if (file.endsWith('/SKILL.md')) write(path.join(editDir, 'mine.txt'), 'keep me');
    return write(file, ...args);
  });
  failed(await call('load_skill', { name: 'hello', editDir }), /editDir.*new or empty/);
  assert.deepEqual(entries(parent).sort(), ['edit', 'edit/mine.txt']);
  assert.equal(fs.readFileSync(path.join(editDir, 'mine.txt'), 'utf8'), 'keep me');
});

test('release_skill remembers retirements and reactivations before the next server read', async (t) => {
  const { call, session, down, published: { version } } = await released(t);
  await call('load_skill', { name: 'hello' });
  const packaged = (await call('load_skill', { name: 'research' })).json;
  const research = await ship(call, 'research', HELLO);
  const other = await session();
  const retire = [{ name: 'hello', retire: true }, { name: 'research', retire: true }];
  await call('release_skill', { releases: retire, reason: 'Harmful.' });
  const again = await other.call('release_skill', { releases: retire, reason: 'Already done.' });
  assert.ok(again.json.releases.every((r) => r.unchanged));
  down.status = 503;
  for (const run of [call, other.call]) {
    failed(await run('load_skill', { name: 'hello' }), /retired.*Harmful/);
    failed(await run('load_skill', { name: 'research' }), /retired.*Harmful/);
    assert.ok(!names(await run('find_skills')).includes('research'));
  }
  assert.match((await call('load_skill', { name: 'hello', version })).json.note, /Harmful/);
  assert.match((await call('load_skill', { name: 'research', version: packaged.version })).json.note, /Harmful/);
  down.status = undefined;
  const releases = [{ name: 'hello', version }, { name: 'research', version: research }];
  for (const run of [call, other.call]) {
    assert.equal((await run('release_skill', { releases, reason: 'Fixed.' })).isError, false);
  }
  down.status = 503;
  assert.equal((await call('load_skill', { name: 'hello' })).json.version, version);
  for (const run of [call, other.call]) assert.ok(names(await run('find_skills')).includes('research'));
});

test('only successful retirements survive a partial release followed by an outage', async (t) => {
  const { call, down } = await setup(t, { refuse: (m, p, d) => d.spec?.owl?.deprecated && d.metadata.name === 'research' });
  for (const name of ['ingest', 'research']) await ship(call, name, HELLO);
  const releases = ['ingest', 'research'].map((name) => ({ name, retire: true }));
  assert.equal((await call('release_skill', { releases, reason: 'Unsafe.' })).json.status, 403);
  down.status = 503;
  failed(await call('load_skill', { name: 'ingest' }), /retired.*Unsafe/);
  assert.deepEqual(names(await call('find_skills')), ['ingest-api', 'reconcile', 'research', 'secretary']);
});

test('document errors that forbid fallback win over outages in either order', async (t) => {
  const { call, ctxFor } = await setup(t);
  const name = 'research';
  await ship(call, name, HELLO);
  const { client, kit } = ctxFor();
  const outage = () => { throw new ChthoniosError('down', { status: 503 }); };
  for (const first of ['SKILL.md', 'hello.js']) {
    for (const missing of [true, false]) {
      client.getBytes = async (url) => {
        if (!url.endsWith(first)) await new Promise((resolve) => setImmediate(resolve));
        if (url.endsWith('SKILL.md')) outage();
        if (missing) throw new ChthoniosError('gone', { status: 404 });
        return Buffer.from('wrong');
      };
      failed(await call('load_skill', { name }), missing ? /hello\.js.*missing/ : /hello\.js.*differs/);
      assert.deepEqual(entries(kit.dir), []);
    }
  }
  client.getBytes = async () => outage();
  const fallback = (await call('load_skill', { name })).json;
  assert.equal(fallback.source, 'packaged');
  assert.match(fallback.note, /down/);
});

test('publish accepts one convenience prefix and rejects repetitions before writing', async (t) => {
  const { fake, call } = await setup(t);
  const args = { name: 'chth-ctx-demo', dir, change: 'First.' };
  const repeated = 'chth-ctx-chth-ctx-demo';
  for (const bad of [{ name: repeated }, { requires: [repeated] }, { requires: ['Skill/' + repeated] }]) {
    failed(await call('publish_skill', { ...args, ...bad }), /item name/);
  }
  assert.ok(!fake.requests.some((r) => r.method === 'POST'));
  const result = await call('publish_skill', { ...args, requires: ['Skill/chth-ctx-ingest'] });
  assert.equal(result.json.name, 'demo');
  assert.ok(stored(fake, 'Skill', 'demo'));
  const { spec } = stored(fake, 'Version', result.json.version);
  assert.equal(spec.dcterms.isVersionOf.name, 'demo');
  assert.equal(spec.kit.requires.name, 'ingest');
});

test('packaged edits can seed an empty server, then revisions use the server originals', async (t) => {
  const { call, session } = await setup(t);
  const off = await session('off');
  const name = 'reconcile';
  const packaged = (await off.call('load_skill', { name, editDir: tmp() })).json;
  const args = { name, dir: packaged.dir, requires: packaged.requires, change: 'First version.' };
  fs.appendFileSync(path.join(packaged.dir, packaged.main), '\nFirst change.\n');
  failed(await off.call('publish_skill', { ...args, dryRun: true, revises: packaged.version }), /leave revises out/);
  const first = await off.call('publish_skill', args);
  assert.equal(first.json.sequence, 1, first.text);
  await release(off.call, name, first.json.version);
  fs.appendFileSync(path.join(packaged.dir, packaged.main), 'Second change.\n');
  failed(await call('publish_skill', { ...args, dryRun: true }), /already has versions/);
  const base = (await call('load_skill', { name, version: first.json.version, editDir: tmp() })).json;
  assert.equal(base.source, 'server');
  assert.deepEqual(base.requires, packaged.requires);
  fs.appendFileSync(path.join(base.dir, base.main), 'Second change.\n');
  const revised = await call('publish_skill', { name, dir: base.dir, change: 'Second change.', revises: base.version });
  assert.equal(revised.json.sequence, 2, revised.text);
});

test('packaged pins survive recovery and explicit loads still verify server documents', async (t) => {
  const { call, down, fake } = await setup(t);
  const name = 'research';
  down.status = 503;
  const first = (await call('load_skill', { name })).json;
  down.status = undefined;
  const version = await ship(call, name, HELLO);
  const pinned = (await call('load_skill', { name })).json;
  assert.deepEqual([pinned.source, pinned.version, pinned.newer], ['packaged', first.version, version]);
  fake.docs.delete(`context-kit/${version}--SKILL.md`);
  failed(await call('load_skill', { name, version }), /SKILL\.md.*missing/);
  assert.equal((await call('load_skill', { name })).json.version, first.version);
});

test('loaded commands keep the selected profile with or without the server environment', async (t) => {
  const home = tmp();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const configPath = path.join(home, 'config.json');
  const p = { kit: 'off' };
  fs.writeFileSync(configPath, JSON.stringify({ profile: 'team', profiles: { team: p, 'my other': p } }));
  for (const [selected, inherited] of [['team', 'my other'], ['my other', 'team']]) {
    const config = loadConfig({ configPath, homedir: home, argv: ['--profile', selected], env: { CHTHONIOS_PROFILE: inherited } });
    const ctxFor = makeCtxFor(config);
    const selectedSkill = await ctxFor().kit.load({ name: 'research' });
    const overrideSkill = await ctxFor(inherited).kit.load({ name: 'research' });
    const team = selected === 'team' ? selectedSkill : overrideSkill;
    const other = selected === 'team' ? overrideSkill : selectedSkill;
    if (inherited === 'team') assert.doesNotMatch(team.text, /CHTHONIOS_PROFILE=/);
    else assert.match(team.text, /CHTHONIOS_PROFILE=team node /);
    assert.match(other.text, /CHTHONIOS_PROFILE='my other' node /);
  }
});
