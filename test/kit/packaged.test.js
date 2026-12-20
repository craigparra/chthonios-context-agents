import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { packagedKit } from '../../src/kit/packaged.js';
import { buildVersion, sha256 } from '../../src/kit/version.js';
import { frontMatter } from '../../src/mcp/discovery.js';

const SKILLS = path.resolve(import.meta.dirname, '../../skills');

test('the packaged kit has the five skills, as versions', () => {
  const kit = packagedKit();
  assert.deepEqual([...kit.keys()].sort(), ['ingest', 'ingest-api', 'reconcile', 'research', 'secretary']);
  for (const [item, { version }] of kit) {
    const { name, kind, sequence, revises, change, def } = version;
    const text = fs.readFileSync(path.join(SKILLS, item, 'SKILL.md'), 'utf8');
    assert.equal(def.description, frontMatter(text).description);
    assert.deepEqual([version.item, kind, sequence, def.main], [item, 'Skill', 1, 'SKILL.md']);
    assert.equal(buildVersion({ kind, item, def, sequence, revises, change }).name, name);
  }
});

test('the packaged files are the sources byte for byte, and match the manifest', () => {
  for (const [item, { version, files }] of packagedKit()) {
    assert.deepEqual(files.map((f) => f.path), version.files.map((f) => f.path));
    files.forEach((f, i) => {
      assert.ok(f.bytes.equals(fs.readFileSync(path.join(SKILLS, item, f.path))), f.path);
      assert.equal(sha256(f.bytes), version.files[i].sha256);
    });
  }
});

test('ingest-api and reconcile require ingest', () => {
  const requires = Object.fromEntries([...packagedKit()].map(([item, { version }]) => [item, version.def.requires]));
  assert.deepEqual(requires, { ingest: undefined, 'ingest-api': ['Skill/ingest'], reconcile: ['Skill/ingest'], research: undefined, secretary: undefined });
});

test('ingest includes the source reviewer as a companion', () => {
  const ingest = packagedKit().get('ingest');
  assert.ok(ingest.files.some((f) => f.path === 'reviewer.md' && f.bytes.length > 0));
});
