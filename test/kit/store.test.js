import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '../../src/mcp/client.js';
import { KitStore } from '../../src/kit/store.js';
import { PACKAGE } from '../../src/version.js';
import { startFake } from '../mcp/fake-server.js';

const COMMAND = 'node /opt/kit/bin/cli.js';
const SKILL = '---\nname: reconcile\ndescription: Compare snapshots.\n---\n# Reconcile\n';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kit-store-'));

function folder(files, dir = tmp()) {
  for (const [rel, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), data);
  }
  return dir;
}
const skill = (extra = {}) => folder({ 'SKILL.md': SKILL, 'scripts/diff.js': 'one\ntwo\n', ...extra });

async function setup(t, fakeOpts = {}) {
  const fake = await startFake(fakeOpts);
  t.after(() => fake.close());
  const cacheDir = path.join(tmp(), 'cache');
  const fresh = () => new KitStore(new Client({ baseUrl: fake.baseUrl, headers: {} }, { timeoutMs: 5000 }), { cacheDir, command: COMMAND });
  const store = fresh();
  const publish = (o) => store.publish({ name: 'reconcile', change: 'A change.', ...o });
  const posts = () => fake.requests.filter((q) => q.method === 'POST')
    .map((q) => (q.url.startsWith('/documents') ? /filename="[^"]*?--([^"]+)"/.exec(q.body)[1] : JSON.parse(q.body).kind));
  return { fake, store, fresh, publish, posts, cacheDir };
}

test('a store with nothing in it', async (t) => {
  const { store } = await setup(t);
  assert.equal(await store.item('reconcile'), null);
  assert.equal(await store.version('reconcile-0123456789ab'), null);
  assert.equal(await store.version('..'), null);
  assert.deepEqual(await store.versions('reconcile'), []);
});

test('a 404 for the whole namespace means nothing is there', async (t) => {
  const { store } = await setup(t, { htmlErrorFor: (m, p) => (p.startsWith('/namespaces/context-kit') ? 404 : undefined) });
  assert.equal(await store.item('reconcile'), null);
  assert.deepEqual(await store.versions('reconcile'), []);
});

test('the item and the namespace are written once, with title and description', async (t) => {
  const { fake, store, publish } = await setup(t);
  const a = await publish({ dir: skill() });
  await publish({ dir: skill({ 'x.md': 'x' }), revises: a.version });
  const kinds = (k) => [...fake.store.values()].filter((d) => d.kind === k);
  assert.deepEqual(kinds('Namespace').map((d) => d.metadata), [{ name: 'context-kit' }]);
  assert.deepEqual(kinds('Skill').map((d) => d.spec), [{ dcterms: {
    title: { value: 'reconcile', language: 'en' }, description: { value: 'Compare snapshots.', language: 'en' } } }]);
  assert.deepEqual(await store.item('chth-ctx-reconcile'), { kind: 'Skill', name: 'reconcile' });
});

test('a user who may not list namespaces can still publish', async (t) => {
  for (const status of [401, 403]) {
    const { publish, posts } = await setup(t, { htmlErrorFor: (m, p) => (p === '/kinds/Namespace' ? status : undefined) });
    await publish({ dir: skill() });
    assert.deepEqual(posts(), ['Skill', 'SKILL.md', 'scripts--diff.js', 'Version']);
  }
});

test('the same folder again gives the version that exists and writes nothing', async (t) => {
  const { publish, posts } = await setup(t);
  const dir = skill();
  const a = await publish({ dir });
  const n = posts().length;
  const b = await publish({ dir, change: 'Another note.' });
  assert.equal(b.version, a.version);
  assert.equal(b.existing, true);
  assert.equal(b.sequence, 1);
  assert.ok(!('released' in b));
  assert.equal(posts().length, n);
});

test('publishing an existing version again restores a document it lost', async (t) => {
  const { fake, fresh, publish, posts } = await setup(t);
  const dir = skill();
  const a = await publish({ dir });
  fake.docs.delete(`context-kit/${a.version}--scripts--diff.js`);
  const n = posts().length;
  const b = await publish({ dir });
  assert.deepEqual([b.existing, b.restored], [true, ['scripts/diff.js']]);
  assert.deepEqual(posts().slice(n), ['scripts--diff.js']);
  const s = fresh();
  assert.equal((await s.files(await s.version(a.version))).length, 2);
});

test('a revision gets the next sequence and links what it revises', async (t) => {
  const { fake, store, publish } = await setup(t);
  const a = await publish({ dir: skill() });
  const b = await publish({ dir: skill({ 'x.md': 'x' }), revises: a.version });
  assert.deepEqual([b.sequence, b.existing, b.released], [2, false, false]);
  const saved = [...fake.store.values()].find((d) => d.metadata.name === b.version);
  assert.equal(saved.spec.prov.wasRevisionOf.name, a.version);
  assert.deepEqual((await store.versions('reconcile')).map((v) => v.name), [b.version, a.version]);
});

test('a change without a usable revises is refused before any write', async (t) => {
  const { publish, posts } = await setup(t);
  const a = await publish({ dir: skill() });
  const b = await publish({ dir: skill({ 'x.md': 'x' }), revises: a.version });
  const other = await publish({ name: 'reconcile-more', dir: skill() });
  const n = posts().length;
  const dir = skill({ 'y.md': 'y' });
  await assert.rejects(publish({ dir }), (e) => e.message.includes(b.version) && /revises/.test(e.message));
  await assert.rejects(publish({ dir, revises: [] }), (e) => e.message.includes(b.version));
  await assert.rejects(publish({ dir, revises: other.version }), /belongs to reconcile-more/);
  await assert.rejects(publish({ dir, revises: 'reconcile-0123456789ab' }), (e) => /no version "reconcile-0123456789ab"/.test(e.message) && e.message.includes(b.version));
  assert.equal(posts().length, n);
});

test('two revisions of one version both survive, and a merge follows the highest', async (t) => {
  const { store, publish } = await setup(t);
  const a = await publish({ dir: skill() });
  const [b, c] = await Promise.all([
    publish({ dir: skill({ 'b.md': 'b' }), revises: a.version }), publish({ dir: skill({ 'c.md': 'c' }), revises: a.version }),
  ]);
  assert.deepEqual([b.sequence, c.sequence], [2, 2]);
  for (const x of [b, c]) assert.equal((await store.files(await store.version(x.version))).length, 3);
  const d = await publish({ dir: skill({ 'd.md': 'd' }), revises: c.version });
  const m = await publish({ dir: skill({ 'm.md': 'm' }), revises: [b.version, d.version] });
  assert.equal(m.sequence, 4);
  assert.deepEqual((await store.version(m.version)).revises, [b.version, d.version]);
});

test('a revision inherits what is left out, and an empty value clears it', async (t) => {
  const { store, publish } = await setup(t);
  const def = async (r) => (await store.version(r.version)).def;
  const hook = (text) => folder({ 'run.js': text });
  const a = await publish({ name: 'guard', kind: 'HookHandler', dir: hook('1'), main: 'run.js', description: 'Guards.',
    requires: ['chth-ctx-ingest', 'PersonaProfile/reviewer'], runtime: ['python3'], event: 'PreToolUse', matcher: 'Bash' });
  const first = await def(a);
  assert.deepEqual([...first.requires].sort(), ['PersonaProfile/reviewer', 'Skill/ingest']);
  const { files: _, ...kept } = first;
  const b = await publish({ name: 'guard', dir: hook('2'), revises: a.version });
  assert.equal(b.type, 'HookHandler');
  const { files: __, ...inherited } = await def(b);
  assert.deepEqual(inherited, kept);
  const c = await publish({ name: 'guard', dir: hook('3'), revises: b.version, requires: [], runtime: [], matcher: '', event: 'Stop' });
  const { files: ___, ...cleared } = await def(c);
  assert.deepEqual(cleared, { description: 'Guards.', main: 'run.js', event: 'Stop' });
});

test('the description: argument, then front matter, then the revised version', async (t) => {
  const { store, publish } = await setup(t);
  const text = async (r) => (await store.version(r.version)).def.description;
  const a = await publish({ dir: skill(), description: 'Given.' });
  assert.equal(await text(a), 'Given.');
  const b = await publish({ dir: skill(), revises: a.version });
  assert.equal(await text(b), 'Compare snapshots.');
  const c = await publish({ dir: skill({ 'SKILL.md': '# No front matter\n' }), revises: a.version });
  assert.equal(await text(c), 'Given.');
  await assert.rejects(publish({ name: 'bare', dir: skill({ 'SKILL.md': '# None\n' }) }), /give a description/);
  await assert.rejects(publish({ name: 'bad', dir: skill({ 'SKILL.md': '---\na: [\n---\n' }) }), /SKILL\.md.*front matter/);
});

test('main defaults by kind, and a HookHandler must name it', async (t) => {
  const { store, publish } = await setup(t);
  const p = await publish({ name: 'reviewer', kind: 'PersonaProfile', dir: folder({ 'PERSONA.md': SKILL }) });
  assert.equal((await store.version(p.version)).def.main, 'PERSONA.md');
  await assert.rejects(publish({ name: 'h', kind: 'HookHandler', dir: folder({ 'h.js': '' }), description: 'd', event: 'Stop' }), /HookHandler needs main/);
});

test('dryRun writes nothing and shows the changes', async (t) => {
  const { publish, posts } = await setup(t);
  const gone = { 'gone.md': 'g', 'data.bin': Buffer.from([0, 255]) };
  const a = await publish({ dir: skill(gone) });
  const n = posts().length;
  const dir = skill({ 'scripts/diff.js': 'one\n2\n', 'new.md': 'n', 'data.bin': Buffer.from([1, 255]), '.env': 'x' });
  const r = await publish({ dir, revises: a.version, dryRun: true });
  assert.equal(posts().length, n);
  assert.deepEqual([r.dryRun, r.sequence, r.existing, r.released, r.ignored], [true, 2, false, false, ['.env']]);
  assert.deepEqual(r.changes.map((c) => [c.path, c.change]), [
    ['SKILL.md', 'same'], ['data.bin', 'changed'], ['gone.md', 'removed'], ['new.md', 'added'], ['scripts/diff.js', 'changed']]);
  assert.match(r.changes[4].diff, /^--- a\/scripts\/diff\.js\n\+\+\+ b\/scripts\/diff\.js\n@@.*\n one\n-two\n\+2\n/);
  assert.deepEqual(r.changes.filter((c) => 'diff' in c).length, 1);
  assert.equal((await publish({ dir, revises: a.version })).version, r.version);
});

test('dryRun of a first version, and diffs cut at 20,000 characters in all', async (t) => {
  const { publish, posts } = await setup(t);
  const first = await publish({ dir: skill(), dryRun: true });
  assert.deepEqual(first.changes.map((c) => c.change), ['added', 'added']);
  assert.deepEqual(posts(), []);
  const big = (x) => skill({ 'a.txt': `${x}\n`.repeat(9000), 'b.txt': `${x}\n`.repeat(9000) });
  const a = await publish({ dir: big('x') });
  const r = await publish({ dir: big('y'), revises: a.version, dryRun: true });
  assert.equal(r.changes.reduce((n, c) => n + (c.diff?.length ?? 0), 0), 20000);
  assert.equal(r.truncated, true);
});

test('without diff on the path the changes come without one', async (t) => {
  const { publish } = await setup(t);
  const a = await publish({ dir: skill() });
  const old = process.env.PATH;
  process.env.PATH = tmp();
  t.after(() => { process.env.PATH = old; });
  const r = await publish({ dir: skill({ 'scripts/diff.js': 'other' }), revises: a.version, dryRun: true });
  assert.deepEqual(r.changes[1], { path: 'scripts/diff.js', change: 'changed' });
});

test('a name another kind has is refused before any write', async (t) => {
  const { publish, posts } = await setup(t);
  await publish({ dir: skill() });
  const n = posts().length;
  await assert.rejects(publish({ kind: 'PersonaProfile', dir: folder({ 'PERSONA.md': SKILL }) }), /reconcile is already a Skill/);
  assert.equal(posts().length, n);
});

test('a refused document leaves no version, and a retry sends only what is missing', async (t) => {
  let refusing = true;
  const { fake, publish, posts } = await setup(t, { refuse: (m, p, doc) => refusing && String(doc).endsWith('diff.js') });
  const dir = skill();
  await assert.rejects(publish({ dir }), /refused by fake.*publish again/is);
  assert.ok(![...fake.store.values()].some((d) => d.kind === 'Version'));
  assert.deepEqual([...fake.docs.keys()].map((k) => k.split('--')[1]), ['SKILL.md']);
  refusing = false;
  const n = posts().length;
  await publish({ dir });
  assert.deepEqual(posts().slice(n), ['scripts--diff.js', 'Version']);
});

test('a refused Version quotes the server', async (t) => {
  const { store, publish } = await setup(t, { refuse: (m, p, doc) => doc.kind === 'Version' });
  await assert.rejects(publish({ dir: skill() }), (e) => e.status === 403 && /forbidden: Version reconcile-\w+ refused by fake/.test(e.message));
  assert.deepEqual(await store.versions('reconcile'), []);
});

test('a stray document with other content is replaced', async (t) => {
  const { fake, store, publish } = await setup(t);
  const dir = skill();
  const { version } = await publish({ dir, dryRun: true });
  fake.docs.set(`context-kit/${version}--SKILL.md`, { contentType: 'text/markdown', body: Buffer.from('stray') });
  await publish({ dir });
  const files = await store.files(await store.version(version));
  assert.equal(files[0].bytes.toString(), SKILL);
});

test('a server that stores other bytes gets no version', async (t) => {
  const { fake, publish, posts } = await setup(t);
  const set = fake.docs.set.bind(fake.docs);
  fake.docs.set = (k, v) => set(k, { ...v, body: Buffer.concat([v.body, Buffer.from('\n')]) });
  await assert.rejects(publish({ dir: skill() }), /SKILL\.md.*differs/);
  assert.ok(!posts().includes('Version'));
});

test('a version with the same name and another hash is never overwritten', async (t) => {
  const { fake, fresh, publish, posts } = await setup(t);
  const dir = skill();
  const a = await publish({ dir });
  const saved = [...fake.store.values()].find((d) => d.metadata.name === a.version);
  saved.spec.kit.contentHash = saved.spec.kit.contentHash.slice(0, 12) + '0'.repeat(52);
  const n = posts().length;
  await assert.rejects(fresh().publish({ name: 'reconcile', dir, change: 'x' }), /contentHash/);
  assert.equal(posts().length, n);
});

test('files refuses a missing or changed document, naming the path', async (t) => {
  const { fake, store, publish } = await setup(t);
  const a = await publish({ dir: skill() });
  const v = await store.version(a.version);
  const key = `context-kit/${a.version}--scripts--diff.js`;
  fake.docs.set(key, { contentType: 'text/plain', body: Buffer.from('edited') });
  await assert.rejects(store.files(v), /scripts\/diff\.js.*differs/);
  fake.docs.delete(key);
  await assert.rejects(store.files(v), /scripts\/diff\.js.*missing/);
});

test('bytes survive: a byte order mark and bytes that are not UTF-8', async (t) => {
  const { store, publish } = await setup(t);
  const main = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(SKILL)]);
  const bin = Buffer.from([0xff, 0x00, 0x0d, 0x0a]);
  const a = await publish({ dir: skill({ 'SKILL.md': main, 'x.bin': bin }) });
  const files = await store.files(await store.version(a.version));
  assert.deepEqual(files.filter((f) => f.path !== 'scripts/diff.js'), [{ path: 'SKILL.md', bytes: main }, { path: 'x.bin', bytes: bin }]);
});

test('the cache folder is refused, through a link too', async (t) => {
  const { publish, posts, cacheDir } = await setup(t);
  const inside = folder({ 'SKILL.md': SKILL }, path.join(cacheDir, 'srv/kit/reconcile/x'));
  const link = path.join(tmp(), 'link');
  fs.symlinkSync(inside, link);
  for (const dir of [inside, link, cacheDir]) await assert.rejects(publish({ dir }), /editDir/);
  const beside = folder({ 'SKILL.md': SKILL }, `${cacheDir}-mine`);
  await publish({ dir: beside, dryRun: true });
  assert.deepEqual(posts(), []);
});

test('a file holding the rendered command is refused', async (t) => {
  const { publish, posts } = await setup(t);
  await assert.rejects(publish({ dir: skill({ 'ref/use.md': `Run \`${COMMAND} check\`` }) }),
    (e) => e.message.includes('ref/use.md') && e.message.includes('{{CLI}}'));
  assert.deepEqual(posts(), []);
});

test('a command rendered by an npm install is refused, whatever its version', async (t) => {
  const { publish, posts } = await setup(t);
  for (const v of ['0.1.2', '99.0.0-beta.1']) {
    await assert.rejects(publish({ dir: skill({ 'ref/use.md': `Run npx -y ${PACKAGE}@${v} check x\n` }) }),
      (e) => e.message.includes('ref/use.md') && e.message.includes('{{CLI}}') && e.message.includes(`npx -y ${PACKAGE}@${v}`));
  }
  assert.deepEqual(posts(), []);
});

test('a file that only mentions the package is accepted', async (t) => {
  const { publish } = await setup(t);
  const r = await publish({ dir: skill({ 'ref/use.md': `${PACKAGE} is the toolkit.\nnpm install ${PACKAGE}\n` }) });
  assert.equal(r.existing, false);
});
