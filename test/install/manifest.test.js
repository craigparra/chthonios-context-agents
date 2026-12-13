import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { entryKey, hashDir, hashFiles, readManifest, writeManifest } from '../../src/install/manifest.js';

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'chth-ctx-manifest-'));
}

function put(dir, rel, text) {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
}

test('hash ignores line endings', () => {
  const a = tmp();
  const b = tmp();
  put(a, 'SKILL.md', '---\nname: x\n---\nbody\n');
  put(a, 'references/eval.md', 'one\ntwo\n');
  put(b, 'SKILL.md', '---\r\nname: x\r\n---\r\nbody\r\n');
  put(b, 'references/eval.md', 'one\r\ntwo\r\n');
  assert.equal(hashDir(a), hashDir(b));
  assert.match(hashDir(a), /^[0-9a-f]{64}$/);
});

test('hash changes with content and with paths', () => {
  const a = tmp();
  put(a, 'SKILL.md', 'x\n');
  const h = hashDir(a);
  put(a, 'SKILL.md', 'y\n');
  assert.notEqual(hashDir(a), h);
  const b = tmp();
  put(b, 'OTHER.md', 'x\n');
  assert.notEqual(hashDir(b), h);
});

test('hashFiles over rendered content equals hashDir over the written folder', () => {
  const files = new Map([['SKILL.md', 'a\nb\n'], ['references/patterns.md', 'p\n']]);
  const d = tmp();
  for (const [rel, text] of files) put(d, rel, text);
  assert.equal(hashFiles(files), hashDir(d));
});

test('manifest round trip: 2-space JSON with a trailing newline; missing is null', () => {
  const d = tmp();
  const file = path.join(d, 'nested', 'manifest.json');
  assert.equal(readManifest(file), null);
  const m = {
    version: '1.2.3',
    scope: 'project',
    harnesses: ['claude'],
    entries: [
      { type: 'skill-dir', path: '.claude/skills/chth-ctx-ingest-api', harnesses: ['claude'], hash: 'ab' },
      { type: 'mcp-entry', harness: 'claude', file: '.mcp.json', key: 'chthonios-context' },
    ],
  };
  writeManifest(file, m);
  assert.equal(fs.readFileSync(file, 'utf8'), `${JSON.stringify(m, null, 2)}\n`);
  assert.deepEqual(readManifest(file), m);
});

test('a symlink counts as an edit without reading the linked files', () => {
  const d = tmp();
  const target = tmp();
  put(d, 'SKILL.md', 'x');
  const original = hashDir(d);
  fs.symlinkSync(target, path.join(d, 'notes'));
  const edited = hashDir(d);
  assert.notEqual(edited, original);
  put(target, 'notes.md', 'private');
  assert.equal(hashDir(d), edited);
  const linked = path.join(target, 'linked');
  fs.symlinkSync(d, linked);
  assert.notEqual(hashDir(linked), hashDir(d));
});

test('hook ownership is per type, harness and path, independent of content', () => {
  const entry = { type: 'hook-file', harness: 'opencode', file: '.opencode/hooks/chth-ctx.cjs' };
  assert.equal(entryKey(entry), entryKey({ ...entry, hash: 'new' }));
  for (const change of [{ type: 'hook-groups' }, { harness: 'claude' }, { file: '.opencode/plugins/chth-ctx.js' }]) {
    assert.notEqual(entryKey(entry), entryKey({ ...entry, ...change }));
  }
});
