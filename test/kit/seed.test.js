import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packagedKit } from '../../src/kit/packaged.js';
import { seedKit } from '../../src/kit/seed.js';
import { KitStore } from '../../src/kit/store.js';
import { buildVersion, readVersion, sha256 } from '../../src/kit/version.js';
import { Client } from '../../src/mcp/client.js';
import { PACKAGE, VERSION } from '../../src/version.js';
import { startFake } from '../mcp/fake-server.js';

const name = 'research';
function fixture(text) {
  const files = [{ path: 'SKILL.md', bytes: Buffer.from(text) }];
  const def = { description: text, main: 'SKILL.md', files: [{ path: 'SKILL.md', sha256: sha256(files[0].bytes) }] };
  const { resource } = buildVersion({ kind: 'Skill', item: name, def, sequence: 1, revises: [], change: 'Packaged.' });
  return { version: readVersion(resource), files };
}
const old = fixture('Old');
const next = fixture('Next');
const reason = (v, hash = old.version.hash) => `Seeded by ${PACKAGE}@${v} sha256=${hash}`;

async function setup(t, options) {
  const fake = await startFake(options);
  t.after(() => fake.close());
  const fresh = () => new KitStore(new Client({ baseUrl: fake.baseUrl, headers: {} }), {});
  const store = fresh();
  const posts = () => fake.requests.filter((q) => q.method === 'POST');
  const resource = (kind) => [...fake.store.values()].find((r) => r.kind === kind);
  const seed = async (copy = old, packageVersion = '1.0.9', dryRun = false) =>
    (await seedKit(fresh(), { copies: new Map([[name, copy]]), packageVersion, dryRun }))[0];
  const upgrade = (dryRun) => seed(next, '1.0.10', dryRun);
  return { fake, store, posts, resource, seed, upgrade };
}

test('seed the packaged skills in dependency order, retaining definitions and raw bytes, then retry without writes', async (t) => {
  const { store, posts } = await setup(t);
  const originals = packagedKit();
  const preview = await seedKit(store, { dryRun: true, copies: new Map([...originals].reverse()) });
  assert.equal(preview[0].name, 'ingest');
  assert.equal(posts().length, 0);
  const first = await seedKit(store);
  assert.deepEqual(first.map((r) => r.name), ['ingest', 'ingest-api', 'reconcile', 'research', 'secretary']);
  assert.deepEqual(first.map((r) => r.action), Array(5).fill('seed'));
  const n = posts().length;
  for (const row of first) {
    const copy = originals.get(row.name);
    const version = await store.version(row.version);
    assert.deepEqual(version, copy.version);
    assert.deepEqual(version.def.requires, ['ingest-api', 'reconcile'].includes(row.name) ? ['Skill/ingest'] : undefined);
    assert.deepEqual(await store.files(version), copy.files);
    assert.deepEqual(await store.release(row.name), {
      name: row.name, version: version.name, reason: reason(VERSION, version.hash), retired: false,
    });
  }
  assert.ok(originals.get('ingest').files.some((f) => f.bytes.includes('{{CLI}}')));
  assert.deepEqual((await seedKit(store)).map((r) => r.action), Array(5).fill('unchanged'));
  assert.equal(posts().length, n);
});

test('only a newer package with different content advances a seed and records both histories', async (t) => {
  const { seed, upgrade, store, posts } = await setup(t);
  await seed();
  const n = posts().length;
  assert.equal((await seed(old, '1.0.10')).action, 'unchanged');
  assert.equal((await store.release(name)).reason, reason('1.0.9'));
  const preview = await upgrade(true);
  assert.equal(posts().length, n);
  assert.deepEqual(await upgrade(), preview);
  assert.deepEqual(preview, { name, action: 'advance', before: old.version.name, version: next.version.name });
  const candidate = await store.version(next.version.name);
  assert.deepEqual(candidate.revises, [old.version.name]);
  assert.equal(candidate.sequence, 2);
  assert.deepEqual(await store.release(name), {
    name, previous: old.version.name, version: next.version.name, reason: reason('1.0.10', next.version.hash), retired: false,
  });
});

test('ambiguous ownership or ordering leaves a separate candidate and preserves the current release', async (t) => {
  for (const marker of [undefined, 'Manual.', reason('1.0.9') + ' ', reason('1.0.9', old.version.hash.slice(0, 12)),
    reason('1.0.9', old.version.hash.slice(0, 12) + '0'.repeat(52)), reason('1.0.8-beta.1'), reason('1.00.8'),
    reason('1.0.10'), reason('1.0.11'), reason('1.1.0'), reason('2.0.0')]) {
    const { seed, upgrade, resource, store, posts } = await setup(t);
    await seed();
    resource('Release').spec.kit.reason = marker;
    const humanRelease = await store.release(name);
    const row = await upgrade();
    assert.equal(row.action, 'diverged', marker);
    assert.equal(row.before, old.version.name);
    assert.equal(row.version, next.version.name);
    const candidate = await store.version(row.version);
    assert.equal(candidate.hash, next.version.hash);
    assert.deepEqual(candidate.revises, []);
    const n = posts().length;
    assert.deepEqual(await upgrade(), row);
    assert.equal(posts().length, n);
    assert.deepEqual(await store.release(name), humanRelease);
  }
});

test('a manual rollback to a prior seed and retirement survive even with the candidate already published', async (t) => {
  const { seed, upgrade, store, posts } = await setup(t);
  await seed();
  await upgrade();
  await store.setReleases([{ name, version: old.version.name }], 'Rollback.');
  const humanRelease = await store.release(name);
  const n = posts().length;
  assert.equal((await upgrade()).action, 'diverged');
  assert.deepEqual(await store.release(name), humanRelease);
  assert.equal(posts().length, n);
  await store.setReleases([{ name, retire: true }], 'Retired.');
  const retired = await store.release(name);
  assert.equal((await seed()).action, 'retired');
  assert.equal((await upgrade()).action, 'retired');
  assert.deepEqual(await store.release(name), retired);
  assert.equal(posts().length, n + 1);
});

test('without a release, an unrelated draft prevents seeding even on retry', async (t) => {
  const { upgrade, store, posts } = await setup(t);
  await store.publishPackaged(old);
  const row = await upgrade();
  assert.equal(row.action, 'diverged');
  assert.equal(row.before, null);
  assert.ok(row.detail.includes(old.version.name));
  assert.deepEqual((await store.version(next.version.name)).revises, []);
  const n = posts().length;
  assert.deepEqual(await upgrade(), row);
  assert.equal(await store.release(name), null);
  assert.equal(posts().length, n);
});

test('retry after a refused release only writes the release', async (t) => {
  let refuse = true;
  const { seed, store, posts } = await setup(t, { refuse: (m, p, d) => refuse && d.kind === 'Release' });
  const failed = await seed();
  assert.equal(failed.action, 'failed');
  assert.match(failed.detail, /refused/);
  assert.doesNotMatch(failed.detail, /nothing was written/i);
  assert.equal(await store.release(name), null);
  assert.equal((await store.version(failed.version)).hash, old.version.hash);
  const n = posts().length;
  refuse = false;
  assert.equal((await seed()).action, 'seed');
  assert.deepEqual(posts().slice(n).map((q) => JSON.parse(q.body).kind), ['Release']);
});

test('after a refused advance retry keeps the verified candidate and the original revision history', async (t) => {
  let refuse = false;
  const { seed, upgrade, store, posts } = await setup(t, { refuse: (m, p, d) => refuse && d.kind === 'Release' });
  await seed();
  refuse = true;
  assert.equal((await upgrade()).action, 'failed');
  assert.equal((await store.release(name)).version, old.version.name);
  const n = posts().length;
  refuse = false;
  assert.equal((await upgrade()).action, 'advance');
  assert.deepEqual(posts().slice(n).map((q) => JSON.parse(q.body).kind), ['Release']);
  assert.deepEqual((await store.version(next.version.name)).revises, [old.version.name]);
});

test('a release changed during final document verification is left alone', async (t) => {
  let armed = false;
  const { seed, upgrade, resource, store, posts } = await setup(t, {
    htmlErrorFor(m, p) {
      if (armed && p.endsWith(next.version.files[0].document) && resource('Release')) {
        resource('Release').spec.kit.reason = 'Changed by a person.';
      }
    },
    refuse(m, p, d) { if (d.kind === 'Version' && d.metadata.name === next.version.name) armed = true; },
  });
  await seed();
  const row = await upgrade();
  assert.equal(row.action, 'diverged');
  assert.equal(row.version, next.version.name);
  assert.equal((await store.release(name)).reason, 'Changed by a person.');
  assert.equal(posts().filter((q) => q.url === '/resources' && JSON.parse(q.body).kind === 'Release').length, 1);
});

test('a conflict pointing to a missing version clears the previously verified current version', async (t) => {
  const { seed, upgrade, resource, posts } = await setup(t);
  await seed();
  const release = resource('Release');
  const original = structuredClone(release);
  release.spec.kit.releases.name = 'research-deadbeef1234';
  let reads = 0;
  release.toJSON = () => ++reads === 1 ? original : release;
  const row = await upgrade();
  assert.equal(row.before, null);
  assert.equal(row.action, 'failed');
  assert.doesNotMatch(row.detail, /deadbeef1234/);
  assert.equal(posts().filter((q) => q.url === '/resources' && JSON.parse(q.body).kind === 'Release').length, 1);
});

test('unreadable releases fail per item without blocking later copies', async (t) => {
  const { store, posts } = await setup(t, { htmlErrorFor: (m, p) => p.endsWith('/Release/ingest') ? 403 : undefined });
  const rows = await seedKit(store, { copies: new Map([['ingest', packagedKit().get('ingest')], [name, old]]) });
  assert.deepEqual(rows.map((r) => r.action), ['failed', 'seed']);
  assert.match(rows[0].detail, /403/);
  assert.ok(!posts().some((q) => q.body.includes('ingest')));
});

test('invalid release references, wrong kinds and failed integrity checks stop before any write', async (t) => {
  for (const corrupt of [
    (s) => { delete s.resource('Release').spec.kit.releases; },
    (s) => { s.resource('Release').spec.kit.releases.name = 'research-000000000000'; },
    (s) => { s.resource('Version').spec.dcterms.isVersionOf.kind = 'PersonaProfile'; },
    (s) => { s.resource('Version').spec.kit.contentHash = '0'.repeat(64); },
    (s) => { s.fake.docs.clear(); },
  ]) {
    const s = await setup(t);
    await s.seed();
    corrupt(s);
    const n = s.posts().length;
    assert.equal((await s.upgrade()).action, 'failed');
    assert.equal((await s.seed()).action, 'failed');
    assert.equal(s.posts().length, n);
  }
});

test('a successful response that did not store the Release is a failed row', async (t) => {
  const { seed, store } = await setup(t, { failAfter: 3 });
  assert.equal((await seed()).action, 'failed');
  assert.equal(await store.release(name), null);
});

test('a damaged candidate cannot replace a release on retry', async (t) => {
  const { seed, upgrade, store, posts, fake } = await setup(t);
  await seed();
  assert.equal((await seed(next, '1.0.10-rc.1')).action, 'diverged');
  fake.docs.delete(`context-kit/${next.version.files[0].document}`);
  const n = posts().length;
  assert.equal((await upgrade(true)).action, 'failed');
  assert.equal((await upgrade()).action, 'failed');
  assert.equal(posts().length, n);
  assert.equal((await store.release(name)).version, old.version.name);
});

test('multiple kinds with the same name leave the release and versions untouched', async (t) => {
  const { seed, upgrade, store, posts, resource } = await setup(t);
  await seed();
  await store.client.post('/resources', {}, { ...resource('Skill'), kind: 'PersonaProfile' });
  const n = posts().length;
  assert.equal((await upgrade()).action, 'failed');
  assert.equal(posts().length, n);
});

test('a successful null or false response is not a missing Release', async (t) => {
  for (const value of [null, false]) {
    const resource = { apiVersion: 'kit.chthonios.org/v1', kind: 'Release', metadata: { namespace: 'context-kit', name }, toJSON: () => value };
    const { seed, posts } = await setup(t, { resources: [resource] });
    assert.equal((await seed()).action, 'failed');
    assert.equal(posts().length, 0);
  }
});

test('a bad Release envelope or ambiguous retirement fails before publication', async (t) => {
  const { seed, resource, posts, upgrade } = await setup(t);
  await seed();
  const release = resource('Release');
  const valid = { ...release };
  const n = posts().length;
  for (const patch of [
    { kind: 'Skill' }, { apiVersion: 'other/v1' },
    { metadata: { ...release.metadata, namespace: 'other' } },
    { metadata: { ...release.metadata, name: 'other' } },
    { spec: { ...release.spec, owl: [{ deprecated: true }] } },
    ...[[true, false], [], null, 'maybe', 0, { value: 'unknown' }].map((deprecated) => ({ spec: { ...release.spec, owl: { deprecated } } })),
  ]) {
    release.toJSON = () => ({ ...valid, ...patch });
    assert.equal((await upgrade()).action, 'failed', JSON.stringify(patch));
    assert.equal(posts().length, n);
  }
});

test('seeding checks every Release read through the pre-write guard', async (t) => {
  for (const badRead of [2, 3]) {
    const { seed, resource, posts, upgrade } = await setup(t);
    await seed();
    const release = resource('Release');
    const valid = { ...release };
    const invalid = { ...valid, spec: { ...valid.spec, owl: { deprecated: [true, false] } } };
    let reads = 0;
    release.toJSON = () => ++reads === badRead ? invalid : valid;
    const n = posts().length;
    assert.equal((await upgrade()).action, 'failed');
    assert.ok(!posts().slice(n).some((q) => q.url === '/resources' && JSON.parse(q.body).kind === 'Release'));
  }
});

test('single retirement flags still distinguish retired and active seeds', async (t) => {
  const { seed, resource, upgrade } = await setup(t);
  await seed();
  for (const [deprecated, action] of [[[true], 'retired'], [{ value: 'true' }, 'retired'], [[{ value: 'false' }], 'advance'], [false, 'advance']]) {
    resource('Release').spec.owl = { deprecated };
    assert.equal((await upgrade(true)).action, action);
  }
});
