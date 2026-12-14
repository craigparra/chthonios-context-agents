import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { sha256 } from '../../src/kit/version.js';
import { checkNames, jsonBytes, readFile, readJson, readUnder, seal, unseal, writeFresh } from '../../src/trial/storage.js';

const bytes = Buffer.from([0, 0xff, 13, 10]);
const files = new Map([['inputs/x', bytes], ['work/inputs/x', bytes]]);

function fixture(t) {
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'trial-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'source');
  fs.mkdirSync(root);
  const file = join(root, 'original');
  fs.writeFileSync(file, bytes);
  return { dir, root, file, out: join(dir, 'out') };
}

test('verify opaque bytes and name the changed file', t => {
  const { root, file } = fixture(t);
  assert.deepEqual(readUnder(root, 'original', sha256(bytes)), bytes);
  fs.writeFileSync(file, Buffer.from([1, ...bytes.subarray(1)]));
  assert.throws(() => readUnder(root, 'original', sha256(bytes)), /original/);
});

test('JSON requires valid UTF-8 and a JSON object', t => {
  const { file } = fixture(t);
  for (const invalid of [Buffer.from('{"x":"\xff"}', 'latin1'), 'null', '[]', '{']) {
    fs.writeFileSync(file, invalid);
    assert.throws(() => readJson(file));
  }
  fs.writeFileSync(file, '{"x":"é"}');
  assert.deepEqual(readJson(file), { x: 'é' });
});

test('sealing sorts all keys by UTF-8 including numeric keys and keeps array order', () => {
  const doc = { format: 'test/1', items: [{ '😀': 1, '\ue000': 2, 2: 3, 10: 4 }, 0] };
  const encoded = Buffer.from('{"format":"test/1","items":[{"10":4,"2":3,"\ue000":2,"😀":1},0]}\n');
  assert.deepEqual(jsonBytes(doc), encoded);
  const sealed = seal(doc);
  assert.equal(sealed.digest, sha256(encoded));
  assert.deepEqual(unseal(sealed, doc.format), doc);
  assert.throws(() => unseal(sealed, 'wrong'), /format/i);
  assert.throws(() => unseal({ ...sealed, trial: 'changed' }, doc.format), /digest/i);
  assert.throws(() => unseal(doc, doc.format), /digest/i);
});

test('reject special files, links at any depth and links hidden by parent traversal', t => {
  const { dir, root, file, out } = fixture(t);
  const alias = join(dir, 'alias');
  fs.symlinkSync(root, alias);
  fs.mkdirSync(join(root, 'nested'));
  fs.symlinkSync(root, join(root, 'nested', 'linked'));
  fs.symlinkSync(file, join(root, 'leaf'));
  assert.throws(() => readFile('/dev/null'));
  assert.throws(() => readFile(root));
  assert.throws(() => readFile(join(alias, 'original')));
  assert.throws(() => readFile(alias + '/../source/original'));
  assert.throws(() => readUnder(alias, 'original'));
  assert.throws(() => readUnder(root, 'nested/linked/original'));
  assert.throws(() => readUnder(root, 'leaf'));
  assert.throws(() => writeFresh(join(alias, 'out'), [], files));
  assert.throws(() => writeFresh(alias + '/../out', [], files));
  assert.throws(() => writeFresh(out, [alias], files));
  assert.deepEqual(fs.readdirSync(root).sort(), ['leaf', 'nested', 'original']);
});

test('logical paths cannot escape or collide even on a different filesystem', t => {
  const { dir, root, file, out } = fixture(t);
  for (const name of ['', '/', file, '../source/original', './original', 'a//b', 'a/', 'a\\b', 'a\0', '\ud800']) {
    assert.throws(() => checkNames([name]));
    assert.throws(() => readUnder(root, name));
    assert.throws(() => writeFresh(out, [], new Map([[name, bytes]])));
  }
  for (const pair of [['x', 'x'], ['A/report', 'a/REPORT'], ['A/x', 'a/y'], ['é', 'e\u0301'],
    ['x/y', 'x'], ['x', 'X/y'], ['Straße', 'STRASSE']]) {
    assert.throws(() => checkNames(pair));
  }
  checkNames(['folder/x', 'folder/y']);
  assert.deepEqual(fs.readdirSync(dir), ['source']);
});

test('capital sharp S collides with sharp S in files and shared directories', () => {
  assert.throws(() => checkNames(['ẞ', 'ß']), /collision/);
  assert.throws(() => checkNames(['ẞ/x', 'ß/x']), /collision/);
  assert.throws(() => checkNames(['ẞ/x', 'ß/y']), /collision/);
});

test('existing destinations and overlapping trees remain untouched', t => {
  const { dir, root, file, out } = fixture(t);
  fs.mkdirSync(out);
  fs.symlinkSync('missing', join(dir, 'dangling'));
  for (const dest of [file, out, root, join(root, 'new'), join(dir, 'dangling')]) {
    assert.throws(() => writeFresh(dest, [root], files));
  }
  assert.deepEqual(readFile(file), bytes);
  assert.deepEqual(fs.readdirSync(root), ['original']);
  assert.deepEqual(fs.readdirSync(out), []);
  assert.equal(fs.readlinkSync(join(dir, 'dangling')), 'missing');
});

test('an occupied publication lock survives and prevents publishing', t => {
  const { dir, out } = fixture(t);
  const lock = '.trial-lock-' + sha256('out');
  fs.mkdirSync(join(dir, lock));
  assert.throws(() => writeFresh(out, [], files), { code: 'EEXIST' });
  assert.deepEqual(fs.readdirSync(dir).sort(), [lock, 'source']);
});

test('case equivalent roots and an aliased output parent cannot hide overlap', t => {
  const { dir, root } = fixture(t);
  const upper = join(dir, 'SOURCE');
  if (!fs.existsSync(upper)) fs.mkdirSync(upper);
  assert.throws(() => writeFresh(join(upper, 'new'), [root], files), /overlap/i);
  assert.throws(() => writeFresh(root + '/../source/new', [root], files), /overlap/i);
  assert.deepEqual(fs.readdirSync(root), ['original']);
});

test('stage independent private files and clean up a failed write', t => {
  const { dir, root, out } = fixture(t);
  assert.throws(() => writeFresh(out, [root], new Map([...files, ['bad', 'text']])));
  assert.throws(() => writeFresh(out, [root], new Map([...files, ['a'.repeat(512), bytes]])));
  assert.deepEqual(fs.readdirSync(dir), ['source']);
  writeFresh(out, [root], files);
  fs.writeFileSync(join(out, 'work/inputs/x'), 'edit');
  assert.deepEqual(readUnder(out, 'inputs/x'), bytes);
  assert.equal(fs.statSync(out).mode & 0o077, 0);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['out', 'source']);
});

test('two writers publish one complete result and leave no staging directories', async t => {
  const { dir, out } = fixture(t);
  const module = new URL('../../src/trial/storage.js', import.meta.url);
  const script = 'import { writeFresh } from ' + JSON.stringify(module.href) + ';' +
    'const b = Buffer.from(process.argv[2]);' +
    'try { writeFresh(process.argv[1], [], new Map([["one", b], ["two", b]])) } catch { process.exitCode = 2 }';
  const codes = await Promise.all(['A', 'B'].map(async id => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, out, id]);
    return (await once(child, 'close'))[0];
  }));
  assert.deepEqual([...codes].sort(), [0, 2]);
  for (const name of ['one', 'two']) assert.equal(readUnder(out, name).toString(), ['A', 'B'][codes.indexOf(0)]);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['out', 'source']);
});
