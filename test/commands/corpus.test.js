import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startFake } from '../mcp/fake-server.js';
import { handbookServed, member, ns } from '../corpus/handbook.js';

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'cli.js');

function run(args) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-home-'));
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, 'corpus', ...args], { env: { PATH: process.env.PATH, HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; });
    p.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

async function served(t) {
  const fake = await startFake(handbookServed());
  t.after(() => fake.close());
  return fake.baseUrl;
}

test('corpus work prints the work as JSON', async (t) => {
  const base = await served(t);
  const r = await run(['--base', base, 'work', ns]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).items.length, 45);
});

test('corpus write-claim prints the text, and an unchecked claim its reason with exit 1', async (t) => {
  const base = await served(t);
  const ok = await run(['--base', base, 'write-claim', ns, member, 's02-c01']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /^Claim s02-c01:$/m);
  const bad = await run(['--base', base, 'write-claim', ns, member, 's01-c03']);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /types only/);
});

test('corpus summary prints the summary as JSON', async (t) => {
  const base = await served(t);
  const r = await run(['--base', base, 'summary', ns]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).claims.unchecked, 24);
});

test('an unknown subcommand or missing arguments exit 2', async () => {
  assert.equal((await run(['frobnicate'])).status, 2);
  assert.equal((await run(['write-claim', ns])).status, 2);
});
