import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

test('the package ships its code, skill sources and assets, and no tests or docs', () => {
  const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8' });
  const files = JSON.parse(out)[0].files.map((f) => f.path);
  for (const want of ['bin/cli.js', 'skills/corpus-to-statements/SKILL.md', 'assets/graph-view/template.html', 'src/install/engine.js', 'README.md']) {
    assert.ok(files.includes(want), `missing ${want}`);
  }
  const stray = files.filter((f) => f.startsWith('test/') || f.startsWith('docs/') || f.startsWith('.superpowers/') || f.startsWith('scripts/'));
  assert.deepEqual(stray, []);
});
