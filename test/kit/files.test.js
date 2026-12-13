import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { VERSION } from '../../src/version.js';
import { readFolder, cliCommand, render, isTextFile, placeFiles, missingRuntime } from '../../src/kit/files.js';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kit-files-')));
const put = (dir, rel, data = 'x') => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), data);
};
const refuses = (fn, text) => assert.throws(fn, (e) => e instanceof Error && e.message.includes(text), `expected a refusal mentioning ${text}`);

test('readFolder reads files sorted and lists what it skipped', () => {
  const d = tmp();
  put(d, 'SKILL.md', '# s');
  put(d, 'scripts/diff.js', 'js');
  put(d, '.DS_Store');
  put(d, '.env');
  put(d, 'node_modules/x/index.js');
  fs.symlinkSync('SKILL.md', path.join(d, 'link.md'));
  const r = readFolder(d);
  assert.deepEqual(r.files.map((f) => f.path), ['SKILL.md', 'scripts/diff.js']);
  assert.equal(r.files[0].sha256.length, 64);
  assert.deepEqual(r.ignored, ['.DS_Store', '.env', 'link.md', 'node_modules']);
});

test('readFolder lists only the topmost skipped path, in code point order', () => {
  const d = tmp();
  put(d, 'a.md');
  put(d, 'sub/ok.md');
  put(d, 'sub/.git/config');
  put(d, 'sub/node_modules/y.js');
  assert.deepEqual(readFolder(d).ignored, ['sub/.git', 'sub/node_modules']);
});

test('readFolder follows a link in the folder the user names, not links inside', () => {
  const d = tmp();
  put(d, 'real/SKILL.md');
  put(d, 'real/sub/other.md');
  fs.symlinkSync(path.join(d, 'real/sub'), path.join(d, 'real/dirlink'));
  fs.symlinkSync(path.join(d, 'real'), path.join(d, 'start'));
  const r = readFolder(path.join(d, 'start'));
  assert.deepEqual(r.files.map((f) => f.path), ['SKILL.md', 'sub/other.md']);
  assert.deepEqual(r.ignored, ['dirlink']);
});

test('readFolder refuses what it cannot publish', () => {
  const d = tmp();
  refuses(() => readFolder(d), 'empty');
  put(d, 'f.md');
  refuses(() => readFolder(path.join(d, 'f.md')), 'folder');
  refuses(() => readFolder(path.join(d, 'nope')), 'nope');
  const names = tmp();
  for (const bad of ['a b.md', 'é.md', 'sub/-x.md', 'x:y.md']) {
    const n = tmp();
    put(n, bad);
    refuses(() => readFolder(n), path.basename(bad));
  }
  put(names, 'ok.md');
  assert.equal(readFolder(names).files.length, 1);
});

test('readFolder stops at 200 files and at 5 MB', () => {
  const many = tmp();
  for (let i = 0; i < 201; i++) put(many, `f${i}.md`);
  refuses(() => readFolder(many), '200');
  const ok = tmp();
  for (let i = 0; i < 200; i++) put(ok, `f${i}.md`);
  assert.equal(readFolder(ok).files.length, 200);
  const big = tmp();
  put(big, 'a.bin', Buffer.alloc(3 * 1024 * 1024));
  put(big, 'b.bin', Buffer.alloc(3 * 1024 * 1024));
  refuses(() => readFolder(big), '5 MB');
});

test('readFolder returns the exact bytes', () => {
  const d = tmp();
  const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('hi')]);
  const bin = Buffer.from([0x00, 0xff, 0xfe, 0x41]);
  put(d, 'bom.md', bom);
  put(d, 'bin.dat', bin);
  const r = Object.fromEntries(readFolder(d).files.map((f) => [f.path, f.bytes]));
  assert.ok(r['bom.md'].equals(bom));
  assert.ok(r['bin.dat'].equals(bin));
});

test('cliCommand', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  assert.equal(cliCommand({ root, profile: 'a', defaultProfile: 'a' }), `node ${root}/bin/cli.js`);
  const pkg = '/x/node_modules/@chthonios/context-agents';
  assert.equal(cliCommand({ root: pkg, profile: 'a', defaultProfile: 'a' }), `npx -y @chthonios/context-agents@${VERSION}`);
  assert.equal(cliCommand({ root: pkg, profile: 'my $& one', defaultProfile: 'a' }), `CHTHONIOS_PROFILE='my $& one' npx -y @chthonios/context-agents@${VERSION}`);
  assert.equal(cliCommand({ root: pkg, profile: "it's", defaultProfile: 'a' }), `CHTHONIOS_PROFILE='it'\\''s' npx -y @chthonios/context-agents@${VERSION}`);
  assert.equal(cliCommand({ root: '/my dir/x', profile: 'a', defaultProfile: 'a' }), "node '/my dir/x/bin/cli.js'");
});

test('render replaces {{CLI}} literally and leaves other bytes alone', () => {
  const out = render(Buffer.from('run {{CLI}} x {{CLI}}'), "P='my $& one' y");
  assert.equal(out.toString(), "run P='my $& one' y x P='my $& one' y");
  const bad = Buffer.from([0xff, 0x7b, 0x7b, 0x43, 0x4c, 0x49, 0x7d, 0x7d]);
  assert.ok(render(bad, 'c').equals(bad));
  const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{{CLI}}')]);
  assert.ok(render(bom, 'c').equals(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('c')])));
});

test('isTextFile', () => {
  for (const p of ['a.md', 'b.TXT', 'c.json', 'd.yaml', 'e.yml', 'f.ttl', 'g.csv', 'x/y.md']) assert.equal(isTextFile(p), true, p);
  for (const p of ['a.js', 'b.png', 'md', 'c.md.bak']) assert.equal(isTextFile(p), false, p);
});

const files = [
  { path: 'SKILL.md', bytes: Buffer.from('# skill') },
  { path: 'scripts/diff.js', bytes: Buffer.from([0xff, 0x00, 0x01]) },
];
const snapshot = (dir) => files.every((f) => fs.readFileSync(path.join(dir, f.path)).equals(f.bytes));
const listAll = (dir, base = '') => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? listAll(path.join(dir, e.name), `${base}${e.name}/`) : [`${base}${e.name}`]).sort();

test('placeFiles writes the files, and leaves a matching folder alone', () => {
  const parent = tmp();
  const dir = path.join(parent, 'deep/er/skill-1');
  assert.equal(placeFiles(dir, files), dir);
  assert.ok(snapshot(dir));
  const ino = fs.statSync(dir).ino;
  const fino = fs.statSync(path.join(dir, 'SKILL.md')).ino;
  placeFiles(dir, files);
  assert.equal(fs.statSync(dir).ino, ino);
  assert.equal(fs.statSync(path.join(dir, 'SKILL.md')).ino, fino);
  assert.deepEqual(fs.readdirSync(path.dirname(dir)), ['skill-1']);
});

test('placeFiles restores the given files after a hand edit, removal or addition', () => {
  const dir = path.join(tmp(), 'v');
  for (const damage of [
    () => fs.writeFileSync(path.join(dir, 'SKILL.md'), 'edited'),
    () => fs.rmSync(path.join(dir, 'scripts/diff.js')),
    () => fs.writeFileSync(path.join(dir, 'extra.md'), 'x'),
    () => fs.mkdirSync(path.join(dir, 'emptydir')),
    () => fs.symlinkSync('SKILL.md', path.join(dir, 'link')),
    () => { fs.rmSync(path.join(dir, 'SKILL.md')); fs.symlinkSync('scripts/diff.js', path.join(dir, 'SKILL.md')); },
  ]) {
    placeFiles(dir, files);
    damage();
    placeFiles(dir, files);
    assert.deepEqual(listAll(dir), ['SKILL.md', 'scripts/diff.js']);
    assert.ok(snapshot(dir));
    assert.ok(!fs.lstatSync(path.join(dir, 'SKILL.md')).isSymbolicLink());
    assert.deepEqual(fs.readdirSync(path.dirname(dir)), ['v']);
  }
});

test('placeFiles replaces something that is not a folder, and works through a linked parent', () => {
  const real = tmp();
  const parent = path.join(tmp(), 'via');
  fs.symlinkSync(real, parent);
  const dir = path.join(parent, 'v');
  fs.writeFileSync(dir, 'a file');
  placeFiles(dir, files);
  assert.ok(snapshot(dir));
  assert.deepEqual(fs.readdirSync(real), ['v']);
});

test('placeFiles refuses unsafe paths and leaves nothing behind', () => {
  const parent = tmp();
  for (const bad of ['../x', '/abs', 'a/../b', 'A.md']) {
    refuses(() => placeFiles(path.join(parent, 'v'), [...(bad === 'A.md' ? [{ path: 'a.md', bytes: Buffer.from('') }] : []), { path: bad, bytes: Buffer.from('') }]), bad);
  }
  assert.deepEqual(fs.readdirSync(parent), []);
});

test('placeFiles leaves no temporary folder when a write fails', (t) => {
  const real = fs.writeFileSync;
  let calls = 0;
  t.mock.method(fs, 'writeFileSync', (...args) => {
    if (++calls === 2) throw new Error('disk full');
    return real(...args);
  });
  const parent = tmp();
  const dir = path.join(parent, 'v');
  assert.throws(() => placeFiles(dir, files), /disk full/);
  assert.equal(calls, 2); // the failure came after the temporary folder was made and one file written
  assert.deepEqual(fs.readdirSync(parent), []);

  put(dir, 'other.md', 'mine'); // an existing folder with other content stays as it was
  calls = 0;
  assert.throws(() => placeFiles(dir, files), /disk full/);
  assert.deepEqual(fs.readdirSync(parent), ['v']);
  assert.deepEqual(listAll(dir), ['other.md']);
  assert.equal(fs.readFileSync(path.join(dir, 'other.md'), 'utf8'), 'mine');
});

for (const [label, wrong] of [['an empty place', false], ['a wrong folder', true]]) {
  test(`ten processes placing one folder at once into ${label}`, async () => {
    const parent = tmp();
    const dir = path.join(parent, 'sub/v');
    if (wrong) put(dir, 'SKILL.md', 'old');
    const many = Array.from({ length: 30 }, (_, i) => ({ path: `d${i % 3}/f${i}.md`, bytes: Buffer.from(`content ${i}`) }));
    const start = Date.now() + 1500; // every process waits for this moment, so they really overlap
    const script = `
      const { placeFiles } = await import(${JSON.stringify(new URL('../../src/kit/files.js', import.meta.url).href)});
      const files = ${JSON.stringify(many.map((f) => ({ path: f.path, text: f.bytes.toString() })))}.map((f) => ({ path: f.path, bytes: Buffer.from(f.text) }));
      while (Date.now() < ${start}) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1);
      placeFiles(${JSON.stringify(dir)}, files);`;
    const runs = Array.from({ length: 10 }, () => new Promise((resolve) => {
      const p = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '';
      p.stderr.on('data', (c) => { err += c; });
      p.on('close', (code) => resolve({ code, err }));
    }));
    const results = await Promise.all(runs);
    for (const r of results) assert.equal(r.code, 0, r.err);
    assert.deepEqual(listAll(dir), many.map((f) => f.path).sort());
    for (const f of many) assert.ok(fs.readFileSync(path.join(dir, f.path)).equals(f.bytes));
    assert.deepEqual(fs.readdirSync(path.dirname(dir)), ['v']);
  });
}

test('missingRuntime looks on PATH without starting anything', () => {
  assert.deepEqual(missingRuntime(['node-nope-x', 'sh']), ['node-nope-x']);
  const d = tmp();
  fs.writeFileSync(path.join(d, 'tool-a'), '#!/bin/sh\n', { mode: 0o755 });
  fs.writeFileSync(path.join(d, 'tool-b'), 'x', { mode: 0o644 });
  fs.mkdirSync(path.join(d, 'tool-c'));
  assert.deepEqual(missingRuntime(['tool-a', 'tool-b', 'tool-c'], { PATH: `${d}:/nonexistent` }), ['tool-b', 'tool-c']);
  assert.deepEqual(missingRuntime(['tool-a'], {}), ['tool-a']);
});
