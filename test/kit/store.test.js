import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '../../src/mcp/client.js';
import { KitStore } from '../../src/kit/store.js';
import { packagedKit } from '../../src/kit/packaged.js';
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
  assert.equal(b.released, false);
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

// releases

const releaseDocs = (fake) => [...fake.store.values()].filter((d) => d.kind === 'Release');
const releasePosts = (fake) => fake.requests.filter((q) => q.method === 'POST' && q.url === '/resources' && /kind: Release|"kind":"Release"/.test(q.body));

async function twoVersions(setupResult) {
  const { publish } = setupResult;
  const a = await publish({ dir: skill() });
  const b = await publish({ dir: skill({ 'x.md': 'x' }), revises: a.version });
  return [a.version, b.version];
}

test('releasing writes a Release named after the item, and a second one sets previous', async (t) => {
  const s = await setup(t);
  const [a, b] = await twoVersions(s);
  assert.equal(await s.store.release('reconcile'), null);
  assert.deepEqual(await s.store.setReleases([{ name: 'chth-ctx-reconcile', version: a }], 'First.'),
    [{ name: 'reconcile', before: null, after: a, retired: false }]);
  const [doc] = releaseDocs(s.fake);
  assert.equal(doc.metadata.namespace, 'context-kit');
  assert.deepEqual(doc.spec.kit.releases, { namespace: 'context-kit', apiVersion: 'kit.chthonios.org/v1', kind: 'Version', name: a });
  assert.equal(doc.spec.kit.reason, 'First.');
  assert.ok(!('previous' in doc.spec.kit));
  await s.store.setReleases([{ name: 'reconcile', version: b }], 'Second.');
  assert.deepEqual(await s.fresh().release('reconcile'), { name: 'reconcile', version: b, previous: a, reason: 'Second.', retired: false });
  await s.store.setReleases([{ name: 'reconcile', version: a }], 'Rollback.');
  assert.deepEqual(await s.store.release('reconcile'), { name: 'reconcile', version: a, previous: b, reason: 'Rollback.', retired: false });
  assert.equal((await s.store.releases()).length, 1);
});

test('releasing what is released sends no write', async (t) => {
  const s = await setup(t);
  const [a] = await twoVersions(s);
  await s.store.setReleases([{ name: 'reconcile', version: a }], 'First.');
  const n = releasePosts(s.fake).length;
  assert.deepEqual(await s.store.setReleases([{ name: 'reconcile', version: a }], 'Again.'),
    [{ name: 'reconcile', before: a, after: a, retired: false, unchanged: true }]);
  assert.equal(releasePosts(s.fake).length, n);
  assert.equal((await s.store.release('reconcile')).reason, 'First.');
});

test('two items in one call write both, or neither when one version is missing', async (t) => {
  const s = await setup(t);
  const [a] = await twoVersions(s);
  const o = await s.publish({ name: 'other', dir: skill() });
  const res = await s.store.setReleases([{ name: 'reconcile', version: a }, { name: 'other', version: o.version }], 'Both.');
  assert.deepEqual(res.map((r) => r.after), [a, o.version]);
  const s2 = await setup(t);
  const [a2] = await twoVersions(s2);
  await assert.rejects(s2.store.setReleases([{ name: 'reconcile', version: a2 }, { name: 'other', version: 'other-0123456789ab' }], 'x'), /other-0123456789ab/);
  assert.equal(releasePosts(s2.fake).length, 0);
});

test('a release is refused before any write for a wrong version, a bad document, a duplicate or no reason', async (t) => {
  const s = await setup(t);
  const [a, b] = await twoVersions(s);
  const o = await s.publish({ name: 'other', dir: skill() });
  const rejects = async (changes, reason, re) => {
    await assert.rejects(s.store.setReleases(changes, reason), re);
    assert.equal(releasePosts(s.fake).length, 0);
  };
  await rejects([{ name: 'reconcile', version: o.version }], 'x', /belongs to other/);
  await rejects([{ name: 'reconcile', version: a }, { name: 'reconcile', version: b }], 'x', /twice/);
  await rejects([{ name: 'reconcile', version: a }], '  ', /reason/);
  await rejects([], 'x', /at least one/);
  await rejects([{ name: 'reconcile' }], 'x', /version or retire/);
  await rejects([{ name: 'reconcile', retire: true }], 'x', /no Release/);
  s.fake.docs.delete(`context-kit/${a}--scripts--diff.js`);
  await rejects([{ name: 'other', version: o.version }, { name: 'reconcile', version: a }], 'x', /missing on the server/);
  s.fake.docs.set(`context-kit/${b}--x.md`, { contentType: 'text/plain', body: Buffer.from('changed') });
  await rejects([{ name: 'reconcile', version: b }], 'x', /differs from what was published/);
});

test('retire keeps releases, and releasing again clears it', async (t) => {
  const s = await setup(t);
  const [a, b] = await twoVersions(s);
  await s.store.setReleases([{ name: 'reconcile', version: a }], 'First.');
  assert.deepEqual(await s.store.setReleases([{ name: 'reconcile', retire: true }], 'Harmful.'),
    [{ name: 'reconcile', before: a, after: a, retired: true }]);
  assert.equal(releaseDocs(s.fake)[0].spec.owl.deprecated, true);
  assert.deepEqual(await s.store.release('reconcile'), { name: 'reconcile', version: a, reason: 'Harmful.', retired: true });
  // the same version of a retired item is a change; previous stays what was released before
  const again = await s.store.setReleases([{ name: 'reconcile', version: a }], 'Back.');
  assert.ok(!again[0].unchanged);
  assert.equal((await s.store.release('reconcile')).retired, false);
  await s.store.setReleases([{ name: 'reconcile', retire: true }], 'Again.');
  await s.store.setReleases([{ name: 'reconcile', version: b }], 'Newer.');
  const r = await s.store.release('reconcile');
  assert.deepEqual([r.version, r.previous, r.retired], [b, a, false]);
  assert.ok(!('deprecated' in (releaseDocs(s.fake)[0].spec.owl ?? {})));
});

test('deprecated is read as true, "true" or {value: true}', async (t) => {
  const s = await setup(t);
  const [a] = await twoVersions(s);
  const ref = { namespace: 'context-kit', apiVersion: 'kit.chthonios.org/v1', kind: 'Version', name: a };
  for (const [i, d] of [true, 'true', { value: true }, 'false', false, undefined].entries()) {
    const spec = { kit: { releases: ref }, ...(d === undefined ? {} : { owl: { deprecated: d } }) };
    await s.store.client.post('/resources', {}, { apiVersion: 'kit.chthonios.org/v1', kind: 'Release', metadata: { name: `r${i}`, namespace: 'context-kit' }, spec });
  }
  const all = Object.fromEntries((await s.store.releases()).map((r) => [r.name, r.retired]));
  assert.deepEqual(all, { r0: true, r1: true, r2: true, r3: false, r4: false, r5: false });
});

test('a Release that cannot be read is listed with a problem, and may be overwritten', async (t) => {
  const s = await setup(t);
  const [a] = await twoVersions(s);
  const rel = (name, kit) => s.store.client.post('/resources', {}, { apiVersion: 'kit.chthonios.org/v1', kind: 'Release', metadata: { name, namespace: 'context-kit' }, spec: { kit } });
  await rel('reconcile', {});
  await rel('outside', { releases: { namespace: 'elsewhere', apiVersion: 'kit.chthonios.org/v1', kind: 'Version', name: 'outside-0123456789ab' } });
  await rel('wrong', { releases: { namespace: 'context-kit', apiVersion: 'kit.chthonios.org/v1', kind: 'Skill', name: 'wrong' } });
  await rel('fine', { releases: { namespace: 'context-kit', apiVersion: 'kit.chthonios.org/v1', kind: 'Version', name: 'fine-0123456789ab' } });
  const list = await s.store.releases();
  assert.equal(list.length, 4);
  for (const n of ['reconcile', 'outside', 'wrong']) {
    const r = list.find((x) => x.name === n);
    assert.equal(r.version, null);
    assert.equal(typeof r.problem, 'string');
  }
  assert.equal(list.find((x) => x.name === 'fine').version, 'fine-0123456789ab');
  assert.equal((await s.store.release('reconcile')).version, null);
  await s.store.setReleases([{ name: 'reconcile', version: a }], 'Fix.');
  assert.equal((await s.store.release('reconcile')).version, a);
  assert.ok(!('previous' in (await s.store.release('reconcile'))));
});

test('releases are never cached', async (t) => {
  const s = await setup(t);
  const [a, b] = await twoVersions(s);
  await s.store.setReleases([{ name: 'reconcile', version: a }], 'x');
  assert.equal((await s.store.release('reconcile')).version, a);
  await s.fresh().setReleases([{ name: 'reconcile', version: b }], 'y');
  assert.equal((await s.store.release('reconcile')).version, b);
});

test('a refusal on the second write quotes the server and reports the first as released', async (t) => {
  const s = await setup(t, { refuse: (m, p, d) => d.kind === 'Release' && d.metadata.name === 'other' });
  const [a] = await twoVersions(s);
  const o = await s.publish({ name: 'other', dir: skill() });
  await assert.rejects(s.store.setReleases([{ name: 'reconcile', version: a }, { name: 'other', version: o.version }], 'x'),
    (e) => e.status === 403 && /Release other refused by fake/.test(e.message) && e.report.released.length === 1 && e.report.released[0].name === 'reconcile');
  assert.equal((await s.store.release('reconcile')).version, a);
});

test('publish reports whether an existing version is released, and leaves it out when the Release cannot be read', async (t) => {
  const s = await setup(t);
  const dir = skill();
  const a = await s.publish({ dir });
  assert.equal(a.released, false);
  assert.equal((await s.publish({ dir })).released, false);
  await s.store.setReleases([{ name: 'reconcile', version: a.version }], 'x');
  assert.equal((await s.publish({ dir })).released, true);
  await s.store.setReleases([{ name: 'reconcile', retire: true }], 'x');
  assert.equal((await s.publish({ dir })).released, false);
  const t2 = await setup(t, { htmlErrorFor: (m, p) => (p.includes('/Release/') ? 403 : undefined) });
  const dir2 = skill();
  await t2.publish({ dir: dir2 });
  const again = await t2.publish({ dir: dir2 });
  assert.equal(again.existing, true);
  assert.ok(!('released' in again));
});

test('a refusal names only what was written, not unchanged entries', async (t) => {
  const s = await setup(t, { refuse: (m, p, d) => d.kind === 'Release' && d.metadata.name === 'other' });
  const [a] = await twoVersions(s);
  const o = await s.publish({ name: 'other', dir: skill() });
  await s.store.setReleases([{ name: 'reconcile', version: a }], 'First.');
  await assert.rejects(s.store.setReleases([{ name: 'reconcile', version: a }, { name: 'other', version: o.version }], 'x'),
    (e) => e.status === 403 && /Nothing was written: /.test(e.message) && !/Written before/.test(e.message) && !/Released before/.test(e.message)
      && Array.isArray(e.report.released) && e.report.released.length === 0);
});

test('publishPackaged checks the supplied identity, bytes and item kind before writing', async (t) => {
  const { store, posts, publish } = await setup(t);
  const copy = packagedKit().get('reconcile');
  const { version, files } = copy;
  for (const invalid of [
    { version: { ...version, name: 'reconcile-000000000000' }, files },
    { version: { ...version, hash: '0'.repeat(64) }, files },
    { version: { ...version, kind: 'PersonaProfile' }, files },
    { version, files: files.slice(1) },
    { version, files: [...files, files[0]] },
    { version, files: files.map((f) => ({ ...f, bytes: Buffer.from('changed') })) },
  ]) await assert.rejects(store.publishPackaged(invalid));
  assert.equal(posts().length, 0);
  await publish({ kind: 'PersonaProfile', dir: folder({ 'PERSONA.md': SKILL }) });
  const n = posts().length;
  await assert.rejects(store.publishPackaged(copy), /PersonaProfile/);
  assert.equal(posts().length, n);
});

test('package revisions use only package metadata and unrelated parents are refused', async (t) => {
  const { store, publish, posts } = await setup(t);
  const copy = packagedKit().get('reconcile');
  const other = await publish({ name: 'other', dir: skill() });
  const a = await publish({ dir: skill(), runtime: ['custom'] });
  const n = posts().length;
  await assert.rejects(store.publishPackaged(copy, { parent: await store.version(other.version) }));
  assert.equal(posts().length, n);
  await store.publishPackaged(copy, { parent: await store.version(a.version) });
  const saved = await store.version(copy.version.name);
  assert.deepEqual(saved.def, copy.version.def);
  assert.deepEqual(saved.revises, [a.version]);
});
