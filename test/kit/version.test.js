import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAllDocuments } from 'yaml';
import {
  KIT_NAMESPACE, KIT_API, ITEM_KINDS, EVENTS, sha256, compareText, itemName, kitRef, checkPaths,
  contentHash, versionName, documentName, buildVersion, readVersion,
} from '../../src/kit/version.js';

const docs = parseAllDocuments(readFileSync(new URL('./fixtures/example.yaml', import.meta.url), 'utf8')).map((d) => d.toJS());

// a refusal that names the offending value, so the caller knows what to fix
function refuses(fn, value) {
  assert.throws(fn, (e) => e instanceof Error && e.message.includes(typeof value === 'string' ? JSON.stringify(value).slice(1, -1) : String(value)), `expected a refusal naming ${JSON.stringify(value)}`);
}

const F = (path) => ({ path, sha256: 'a'.repeat(64) });
const def = { description: 'd', main: 'SKILL.md', files: [F('SKILL.md')] };

test('constants', () => {
  assert.equal(KIT_NAMESPACE, 'context-kit');
  assert.equal(KIT_API, 'kit.chthonios.org/v1');
  assert.deepEqual(ITEM_KINDS, ['Skill', 'HookHandler', 'PersonaProfile']);
  assert.deepEqual(EVENTS, ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop']);
});

test('the published example versions read back, and their hashes agree', () => {
  const versions = docs.filter((d) => d?.kind === 'Version').map(readVersion);
  assert.deepEqual(versions.map((v) => v.name), ['reconcile-acb7b910852d', 'reconcile-e446cf65dd3a', 'note-tool-failures-0ecf871e2885']);
  assert.deepEqual(versions[1].revises, ['reconcile-acb7b910852d']);
  assert.deepEqual(versions[0].def.requires, ['Skill/ingest']);
  assert.equal(versions[2].kind, 'HookHandler');
  assert.equal(versions[2].def.event, 'PostToolUse');
  assert.equal(versions[2].def.matcher, 'Bash');
  assert.equal(versions[1].sequence, 2);
  assert.equal(versions[0].item, 'reconcile');
});

test('sha256 takes text or bytes', () => {
  assert.equal(sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(sha256(Buffer.from('abc')), sha256('abc'));
});

test('order and empty lists do not change the hash; text does', () => {
  const two = { ...def, files: [F('a.md'), F('SKILL.md')], requires: ['Skill/b', 'Skill/a'], runtime: [] };
  const same = { ...def, files: [F('SKILL.md'), F('a.md')], requires: ['Skill/a', 'Skill/b'] };
  assert.equal(contentHash(two), contentHash(same));
  assert.notEqual(contentHash(def), contentHash({ ...def, description: 'd ' }));
});

test('sorting is by code point, not UTF-16 unit', () => {
  assert.ok(compareText('\u{FF5E}', '\u{1F600}') < 0); // the default sort gives the opposite
  assert.equal(compareText('a', 'a'), 0);
});

test('versionName and documentName', () => {
  assert.equal(versionName('x', 'abcdef0123456789'), 'x-abcdef012345');
  assert.equal(documentName('x-abcdef012345', 'scripts/diff.js'), 'x-abcdef012345--scripts--diff.js');
});

test('kitRef', () => {
  assert.deepEqual(kitRef('Skill', 'ingest'), { namespace: 'context-kit', apiVersion: 'kit.chthonios.org/v1', kind: 'Skill', name: 'ingest' });
});

test('itemName', () => {
  assert.equal(itemName('chth-ctx-ingest'), 'ingest');
  assert.equal(itemName('ingest-api'), 'ingest-api');
  for (const bad of ['chth-ctx-chth-ctx-demo', 'Ingest', 'a--b', 'a_b', '../x', 'a'.repeat(61)]) refuses(() => itemName(bad), bad);
  assert.throws(() => itemName(''), /item name/);
  assert.throws(() => itemName('chth-ctx-'), /item name/);
  assert.equal(itemName('a'.repeat(60)), 'a'.repeat(60));
});

test('checkPaths accepts plain relative paths', () => {
  checkPaths(['SKILL.md', 'scripts/diff.js', 'a.b/c-d_e.md']);
});

test('checkPaths refuses each bad path', () => {
  for (const bad of ['/a', 'a/../b', './a', 'a//b', 'a\\b', 'a\0b']) refuses(() => checkPaths([bad]), bad);
  assert.throws(() => checkPaths(['']), /empty/);
  assert.throws(() => checkPaths(['a\uD800b']), /surrogate/);
});

test('checkPaths refuses paths that collide', () => {
  refuses(() => checkPaths(['A.md', 'a.md']), 'a.md');
  refuses(() => checkPaths(['a/b.md', 'a--b.md']), 'a--b.md');
  refuses(() => checkPaths(['a/b.md', 'A--B.md']), 'A--B.md');
  refuses(() => checkPaths(['A/b.md', 'a--B.md']), 'a--B.md');
  checkPaths(['a/b.md', 'a-b.md']);
  refuses(() => checkPaths(['a', 'a/b']), 'a/b');
  refuses(() => checkPaths(['a', 'a']), 'a');
});

test('contentHash refusals', () => {
  refuses(() => contentHash({ ...def, main: 'other.md' }), 'other.md');
  refuses(() => contentHash({ ...def, event: 'OnFire' }), 'OnFire');
  refuses(() => contentHash({ ...def, requires: ['Skill/a', 'Skill/a'] }), 'Skill/a');
  refuses(() => contentHash({ ...def, runtime: ['python3', 'python3'] }), 'python3');
  for (const bad of ['Skill/chth-ctx-demo', 'a', 'Skill/', 'Tool/a', 'Skill/A', 'Skill/a/b']) refuses(() => contentHash({ ...def, requires: [bad] }), bad);
  for (const bad of ['py thon', 'a/b', '']) assert.throws(() => contentHash({ ...def, runtime: [bad] }), /runtime/);
  assert.throws(() => contentHash({ ...def, description: 'x\uD800y' }), /surrogate/);
  assert.throws(() => contentHash({ ...def, matcher: 'x\uDC00' }), /surrogate/);
  assert.throws(() => contentHash({ ...def, description: '' }), /description/);
  assert.throws(() => contentHash({ ...def, files: [{ path: 'SKILL.md', sha256: 'XYZ' }] }), /sha256/);
});

test('contentHash is the SHA-256 of sorted compact JSON, with no escapes for non-ASCII', () => {
  const d = { description: 'café', main: 'a.md', files: [F('a.md')], runtime: ['python3'] };
  const want = sha256(`{"description":"café","files":[{"path":"a.md","sha256":"${'a'.repeat(64)}"}],"main":"a.md","runtime":["python3"]}`);
  assert.equal(contentHash(d), want);
});

const hook = { ...def, main: 'h.js', files: [F('h.js')], event: 'PostToolUse', matcher: 'Bash' };
test('buildVersion and readVersion agree', () => {
  const b = buildVersion({ kind: 'Skill', item: 'x', def: { ...def, runtime: ['python3'] }, sequence: 1, revises: [], change: 'First.' });
  assert.equal(b.name, `x-${b.hash.slice(0, 12)}`);
  assert.equal(b.files[0].document, `${b.name}--SKILL.md`);
  const { def: back, ...rest } = readVersion(b.resource);
  assert.deepEqual(back.runtime, ['python3']);
  assert.equal(rest.hash, b.hash);
  assert.equal(rest.change, 'First.');
  assert.deepEqual(rest.revises, []);
});

test('buildVersion writes the shapes the example uses', () => {
  const one = buildVersion({ kind: 'Skill', item: 'x', def: { ...def, requires: ['Skill/a'], runtime: ['python3'] }, sequence: 2, revises: ['x-aaaaaaaaaaaa'], change: 'c' });
  const s = one.resource.spec;
  assert.equal(one.resource.kind, 'Version');
  assert.equal(one.resource.metadata.namespace, 'context-kit');
  assert.deepEqual(s.dcterms.description, { value: 'd', language: 'en' });
  assert.deepEqual(s.dcterms.isVersionOf, kitRef('Skill', 'x'));
  assert.deepEqual(s.prov.wasRevisionOf, kitRef('Version', 'x-aaaaaaaaaaaa'));
  assert.deepEqual(s.kit.requires, kitRef('Skill', 'a'));
  const many = buildVersion({ kind: 'Skill', item: 'x', def: { ...def, requires: ['Skill/a', 'Skill/b'] }, sequence: 3, revises: ['x-aaaaaaaaaaaa', 'x-bbbbbbbbbbbb'], change: 'c' });
  assert.equal(many.resource.spec.prov.wasRevisionOf.length, 2);
  assert.equal(many.resource.spec.kit.requires.length, 2);
  assert.deepEqual(readVersion(many.resource).revises, ['x-aaaaaaaaaaaa', 'x-bbbbbbbbbbbb']);
  assert.equal(buildVersion({ kind: 'Skill', item: 'x', def, sequence: 1, revises: [], change: 'c' }).resource.spec.prov, undefined);
});

test('buildVersion keeps a hook handler event and matcher', () => {
  const b = buildVersion({ kind: 'HookHandler', item: 'h', def: hook, sequence: 1, revises: [], change: 'c' });
  const back = readVersion(b.resource);
  assert.equal(back.def.event, 'PostToolUse');
  assert.equal(back.def.matcher, 'Bash');
});

test('buildVersion refusals', () => {
  const build = (kind, d) => () => buildVersion({ kind, item: 'x', def: d, sequence: 1, revises: [], change: 'c' });
  assert.throws(build('Skill', { ...def, event: 'Stop' }), /Skill.*event|event.*Skill/);
  assert.throws(build('Skill', { ...def, matcher: 'Bash' }), /Skill.*matcher|matcher.*Skill/);
  assert.throws(build('HookHandler', def), /event/);
  refuses(build('HookHandler', { ...hook, event: 'Stop' }), 'Stop');
  refuses(build('HookHandler', { ...hook, matcher: '(' }), '(');
  refuses(build('Tool', def), 'Tool');
});

// one change from a good resource each time
const good = () => structuredClone(docs.filter((d) => d?.kind === 'Version')[1]);
const mutated = (fn) => () => { const r = good(); fn(r); return readVersion(r); };

test('readVersion accepts a good resource', () => {
  assert.equal(readVersion(good()).name, 'reconcile-e446cf65dd3a');
});

test('readVersion reads a plain scalar, a value object and a one-element list alike', () => {
  const r = good();
  r.spec.dcterms.description = [r.spec.dcterms.description.value];
  r.spec.kit.main = [{ value: 'SKILL.md', language: 'en' }];
  assert.equal(readVersion(r).def.main, 'SKILL.md');
});

test('readVersion refusals', () => {
  assert.throws(mutated((r) => { r.spec.kit.contentHash = 'f'.repeat(64); }), /ffffffffffff/);
  assert.throws(mutated((r) => { r.spec.dcterms.description.value += '!'; }), /contentHash/);
  refuses(mutated((r) => { r.metadata.name = 'reconcile-000000000000'; }), 'reconcile-000000000000');
  refuses(mutated((r) => { r.metadata.name = 'other-e446cf65dd3a'; }), 'other-e446cf65dd3a');
  assert.throws(mutated((r) => { r.spec.dcterms.isVersionOf.name = 'other'; }), /other/);
  assert.throws(mutated((r) => { r.spec.dcterms.description = [{ value: 'a' }, { value: 'b' }]; }), /description/);
  assert.throws(mutated((r) => { r.spec.kit.manifest = 'not json'; }), /manifest/);
  assert.throws(mutated((r) => {
    const m = JSON.parse(r.spec.kit.manifest);
    m.files[1].document = 'reconcile-e446cf65dd3a--elsewhere.js';
    r.spec.kit.manifest = JSON.stringify(m);
  }), /reconcile-e446cf65dd3a--elsewhere\.js/);
  assert.throws(mutated((r) => { r.spec.kit.requires.namespace = 'context'; }), /context/);
});

// everything else consistent: the hash, the name and the manifest document names follow the item
function withItem(item) {
  const r = good();
  const { def: d } = readVersion(good());
  const name = `${item}-${contentHash(d).slice(0, 12)}`;
  r.metadata.name = name;
  r.spec.dcterms.isVersionOf.name = item;
  r.spec.kit.contentHash = contentHash(d);
  r.spec.kit.manifest = JSON.stringify({ files: d.files.map((f) => ({ ...f, document: documentName(name, f.path) })) });
  return r;
}

test('readVersion refuses an item name that is not a plain item name', () => {
  assert.equal(readVersion(withItem('x')).item, 'x');
  for (const bad of ['../x', 'X', 'chth-ctx-x', 'a'.repeat(61)]) refuses(() => readVersion(withItem(bad)), bad);
});

test('readVersion refuses a missing or empty change', () => {
  assert.throws(mutated((r) => { delete r.spec.kit.change; }), /change/);
  assert.throws(mutated((r) => { r.spec.kit.change = ''; }), /change/);
});

test('version references use canonical item names', () => {
  const args = { kind: 'Skill', item: 'demo', def, sequence: 2, change: 'Revision.' };
  const bad = 'chth-ctx-demo-0123456789ab';
  refuses(() => buildVersion({ ...args, revises: [bad] }), bad);
  const { resource } = buildVersion({ ...args, revises: ['demo-0123456789ab'] });
  resource.spec.prov.wasRevisionOf.name = bad;
  refuses(() => readVersion(resource), bad);
});
