import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startFake } from '../mcp/fake-server.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer, makeCtxFor } from '../../src/mcp/server.js';
import { readSnapshot } from '../../src/checks/snapshot.js';
import { writeClaim } from '../../src/checks/write.js';
import { verdictName } from '../../src/checks/work.js';
import { handbookReader, handbookServed, member, ns } from '../corpus/handbook.js';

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

async function toolResult(t, baseUrl, name, args) {
  const config = { profile: 'p', profiles: { p: { baseUrl, headers: {}, kit: 'off' } }, env: {},
    cacheDir: fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-')), timeoutMs: 10000, applyBatch: 150, cacheTtlHours: 1 };
  const server = createServer({ config, ctxFor: makeCtxFor(config) });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(st), client.connect(ct)]);
  t.after(() => client.close());
  return JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
}

// One faulting Verdict, and one completed check that lists it.
async function faulted() {
  const written = writeClaim(await readSnapshot(handbookReader(), ns), member, 's02-c04');
  const verdict = { apiVersion: 'eval.chthonios.org/v1', kind: 'Verdict', metadata: { namespace: ns, name: verdictName('faithful', member, 's02-c04') },
    spec: { eval: { question: 'faithful', claim: 's02-c04', sourceDigest: written.sourceDigest, revisions: JSON.stringify(written.statements), answer: 'overstated' } } };
  const event = (name, spec) => ({ apiVersion: 'iac.chthonios.org/v1', kind: 'Event', metadata: { namespace: 'context-requests', name }, spec });
  const corpus = { apiVersion: 'eval.chthonios.org/v1', kind: 'Corpus', namespace: ns, name: 'handbook' };
  return [verdict,
    event('request-a', { reason: 'TaskRequested', context: { task: 'check-corpus', refs: [corpus] } }),
    event('result-request-a-final', { reason: 'TaskCompleted', time: 1797724800000, context: { output: { faults: [{ member, claim: 's02-c04' }] } } })];
}

test('corpus repairs prints the same as the tool', async (t) => {
  const fixture = handbookServed();
  const fake = await startFake({ ...fixture, resources: [...fixture.resources, ...await faulted()] });
  t.after(() => fake.close());
  const base = fake.baseUrl;
  const r = await run(['--base', base, 'repairs', ns]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), await toolResult(t, base, 'corpus_repairs', { namespace: ns }));
  assert.deepEqual(JSON.parse(r.stdout).repair.map((x) => [x.claim, x.pass, x.of]), [['s02-c04', 1, 3]]);
});

test('corpus repairs exits 1 when the stored ledger doesn\'t match the source', async (t) => {
  const fixture = handbookServed();
  const name = Object.keys(fixture.documents).find((n) => n.endsWith('.ledger.json'));
  const ledger = JSON.parse(fixture.documents[name]);
  ledger.source.sha256 = 'another';
  fixture.documents[name] = JSON.stringify(ledger);
  const fake = await startFake(fixture);
  t.after(() => fake.close());
  const r = await run(['--base', fake.baseUrl, 'repairs', ns]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /supplier-handbook has a ledger that can't be used/);
});

test('an unknown subcommand or missing arguments exit 2', async () => {
  assert.equal((await run(['frobnicate'])).status, 2);
  assert.equal((await run(['write-claim', ns])).status, 2);
});
