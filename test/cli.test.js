import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'cli.js');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

test('cli --version prints the package version', () => {
  const r = spawnSync(process.execPath, [CLI, '--version'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, `${pkg.version}\n`);
});

test('cli unknown subcommand exits 2', () => {
  const r = spawnSync(process.execPath, [CLI, 'frobnicate'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown command: frobnicate/);
});

test('cli --help lists each command with one line', () => {
  const r = spawnSync(process.execPath, [CLI, '--help'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  for (const c of ['mcp', 'kit', 'terms', 'units', 'query-check', 'check', 'extract', 'review-goal', 'trial', 'scorecard', 'benchmark', 'evaluation', 'selection', 'install', 'update', 'uninstall', 'status']) {
    assert.match(r.stdout, new RegExp(`^  ${c} +\\S.*$`, 'm'), c);
  }
});

test('install, update, uninstall and status --help print their flags and exit 0', () => {
  const flags = {
    install: ['--harness', '--scope', '--profile', '--yes', '--adopt', '--dry-run'],
    update: ['--scope', '--yes', '--adopt', '--dry-run'],
    uninstall: ['--scope', '--yes', '--dry-run'],
    status: [],
  };
  for (const [cmd, names] of Object.entries(flags)) {
    for (const h of ['--help', '-h']) {
      const r = spawnSync(process.execPath, [CLI, cmd, h], { encoding: 'utf8', env: { ...process.env, HOME: '/nonexistent' } });
      assert.equal(r.status, 0, `${cmd} ${h}: ${r.stderr}`);
      assert.equal(r.stderr, '');
      assert.match(r.stdout, new RegExp(`^usage: chthonios-context-agents ${cmd}`), cmd);
      for (const n of names) assert.ok(r.stdout.includes(n), `${cmd} documents ${n}`);
    }
  }
});
