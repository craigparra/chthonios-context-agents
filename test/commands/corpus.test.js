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
import { writeClaim, writeUnit } from '../../src/checks/write.js';
import { verdictName } from '../../src/checks/work.js';
import { answerSample } from '../../src/checks/sample.js';
import { corpusAssessment, handbookReader, handbookServed, member, ns, statusOf } from '../corpus/handbook.js';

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

test('corpus report prints the same as the tool, and writes one document only with --keep', async (t) => {
  const fixture = handbookServed();
  const fake = await startFake({ ...fixture, resources: [...fixture.resources, corpusAssessment()] });
  t.after(() => fake.close());
  const writes = () => fake.requests.filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.url}`);
  const r = await run(['--base', fake.baseUrl, 'report', ns]);
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout);
  assert.deepEqual(report, await toolResult(t, fake.baseUrl, 'corpus_report', { namespace: ns }));
  assert.deepEqual(writes(), []);
  const kept = await run(['--base', fake.baseUrl, 'report', ns, '--keep']);
  assert.equal(kept.status, 0, kept.stderr);
  assert.deepEqual(JSON.parse(kept.stdout), { ...report, kept: 'corpus-supplier-handbook.report.json' });
  assert.deepEqual(writes(), [`POST /documents/${ns}`]);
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

test('corpus sample prints the same as the tool, and refuses a count that is no number', async (t) => {
  const s = await readSnapshot(handbookReader(), ns);
  const passed = ['u2-cfa2', 'u3-0994'].map((unit) => {
    const written = writeUnit(s, member, unit);
    return { apiVersion: 'eval.chthonios.org/v1', kind: 'Verdict', metadata: { namespace: ns, name: verdictName('complete', member, unit) },
      spec: { eval: { question: 'complete', unit, sourceDigest: written.sourceDigest, revisions: JSON.stringify(written.statements), answer: 'complete' } } };
  });
  const fixture = handbookServed();
  const fake = await startFake({ ...fixture, resources: [...fixture.resources, ...passed] });
  t.after(() => fake.close());
  const r = await run(['--base', fake.baseUrl, 'sample', ns, '--count', '1']);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual([out.left, out.items.length], [2, 1]);
  assert.deepEqual(out, await toolResult(t, fake.baseUrl, 'corpus_sample', { namespace: ns, count: 1 }));
  for (const count of ['0', 'x', '1.5']) assert.equal((await run(['--base', fake.baseUrl, 'sample', ns, '--count', count])).status, 2, count);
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

const temporary = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-workspace-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('corpus workspace refuses a folder that holds files', async (t) => {
  const base = await served(t);
  const dir = temporary(t);
  fs.writeFileSync(path.join(dir, 'mine.txt'), 'mine');
  const refused = await run(['--base', base, 'workspace', ns, dir]);
  assert.equal(refused.status, 1);
  assert.ok(refused.stderr.includes(dir), refused.stderr);
  assert.deepEqual(fs.readdirSync(dir), ['mine.txt']);
  assert.equal(fs.readFileSync(path.join(dir, 'mine.txt'), 'utf8'), 'mine');

  const names = ['source/handbook.md', 'ledger/handbook.md.3218befe.ledger.json', ...['s01', 's02', 's03', 's04', 's05'].map((p) => `claims/${member}.${p}.yaml`), 'statements.yaml', 'resources.yaml'];
  for (const folder of [temporary(t), path.join(temporary(t), 'new', 'folder')]) {
    const r = await run(['--base', base, 'workspace', ns, folder]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.stdout.trim().split('\n').sort(), names.map((n) => path.join(folder, n)).sort());
    for (const n of names) assert.ok(fs.statSync(path.join(folder, n)).size > 0, n);
  }
});

test('corpus workspace names each Statement that it leaves out', async (t) => {
  const fixture = handbookServed();
  const one = fixture.resources.find((r) => r.kind === 'Statement' && r.metadata.annotations?.['context.chthonios.org/claim'] === 's01-c04');
  const annotations = { ...one.metadata.annotations, 'context.chthonios.org/claim': 'c-gone' };
  fixture.resources.push({ ...one, metadata: { ...one.metadata, name: 'kept-one', annotations } }, statusOf('kept-one', 'context:accepted'));
  const fake = await startFake(fixture);
  t.after(() => fake.close());
  const dir = temporary(t);
  const r = await run(['--base', fake.baseUrl, 'workspace', ns, dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /the Statement kept-one is left out, because no ledger lists its claim c-gone of supplier-handbook\. Its status is context:accepted/);
  assert.ok(!fs.readFileSync(path.join(dir, 'statements.yaml'), 'utf8').includes('kept-one'));
});

test('corpus workspace writes nothing when the stored ledger doesn\'t match the source', async (t) => {
  const fixture = handbookServed();
  const name = Object.keys(fixture.documents).find((n) => n.endsWith('.ledger.json'));
  const ledger = JSON.parse(fixture.documents[name]);
  ledger.source.sha256 = 'another';
  fixture.documents[name] = JSON.stringify(ledger);
  const fake = await startFake(fixture);
  t.after(() => fake.close());
  const dir = path.join(temporary(t), 'new');
  const r = await run(['--base', fake.baseUrl, 'workspace', ns, dir]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /supplier-handbook has a ledger that can't be used/);
  assert.equal(fs.existsSync(dir), false);
});

test('corpus workspace writes nothing when the parts interleave', async (t) => {
  const fixture = handbookServed();
  for (const { metadata: { annotations: a } } of fixture.resources) {
    if (a?.['context.chthonios.org/claim'] === 's02-c01') a['context.chthonios.org/source'] = `bibo.chthonios.org/v1/${ns}/DocumentPart/s03`;
  }
  const fake = await startFake(fixture);
  t.after(() => fake.close());
  const dir = path.join(temporary(t), 'new');
  const r = await run(['--base', fake.baseUrl, 'workspace', ns, dir]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /DocumentPart\/s02/);
  assert.match(r.stderr, /DocumentPart\/s03/);
  assert.equal(fs.existsSync(dir), false);
});

test('corpus cases writes the misses of one namespace, the same on a second run, and nothing to the Chthonios server', async (t) => {
  const s = await readSnapshot(handbookReader(), ns);
  const miss = (unit, namespace = ns) => {
    const written = writeUnit(s, member, unit);
    const source = { ...written.source, namespace };
    return answerSample({ item: { member, unit, unitState: 'captured' }, written: { ...written, source }, member: source, seed: 'x', process: 'p', genre: 'manual', missing: 'The date.' }, new Date('2026-12-28T00:00:00Z')).resources[0];
  };
  // The corpus itself isn't read, so a ledger that can't be used doesn't matter.
  const fake = await startFake({ resources: [miss('u2-cfa2'), miss('u3-0994', 'elsewhere')] });
  t.after(() => fake.close());
  const dir = path.join(temporary(t), 'cases');
  const read = () => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath ?? e.path, e.name)).sort().map((f) => [path.relative(dir, f), fs.readFileSync(f, 'utf8')]);
  const args = ['--base', fake.baseUrl, 'cases', ns, '--out', dir, '--developing', member];
  const first = await run(args);
  assert.equal(first.status, 0, first.stderr);
  const files = read();
  assert.equal(files.length, 4);
  assert.deepEqual(first.stdout.trim().split('\n').sort(), files.map(([f]) => path.join(dir, f)));
  assert.deepEqual(JSON.parse(files.find(([f]) => f === 'benchmark-cases.json')[1]).cases.map((c) => c.partition), ['development']);
  for (const [f, text] of files) assert.ok(!text.includes(fake.baseUrl) && !text.includes('127.0.0.1'), f);
  assert.equal((await run(args)).status, 0);
  assert.deepEqual(read(), files);
  assert.deepEqual(fake.requests.filter((r) => r.method !== 'GET'), []);

  const other = temporary(t);
  fs.writeFileSync(path.join(other, 'mine.txt'), 'mine');
  const refused = await run(['--base', fake.baseUrl, 'cases', ns, '--out', other]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /mine\.txt/);
  const none = path.join(temporary(t), 'none');
  const empty = await run(['--base', fake.baseUrl, 'cases', 'quiet', '--out', none]);
  assert.equal(empty.status, 0, empty.stderr);
  assert.match(empty.stdout, /no confirmed miss/);
  assert.equal(fs.existsSync(none), false);
  assert.equal((await run(['cases', ns])).status, 2, 'the person names the folder');
});

test('an unknown subcommand or missing arguments exit 2', async () => {
  assert.equal((await run(['frobnicate'])).status, 2);
  assert.equal((await run(['write-claim', ns])).status, 2);
});

test('corpus update uploads a new version beside the old one and requests the update, and does neither for the same bytes', async (t) => {
  const h = handbookServed();
  const route = { apiVersion: 'agent.chthonios.org/v1', kind: 'AgentRoute', metadata: { namespace: 'context-requests', name: 'update-corpus' },
    spec: { dcterms: { description: { value: 'Update a corpus.', language: 'en' } }, agent: { task: 'update-corpus', takes: ['refs'], input: { from: 'refs', count: 1, part: true } } } };
  const fake = await startFake({ ...h, resources: [...h.resources, route], me: 'craig' });
  t.after(() => fake.close());
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-update-'));
  const file = path.join(folder, 'anything.md');
  const old = h.documents[`${ns}/handbook.md`];
  fs.writeFileSync(file, old);
  const same = await run(['--base', fake.baseUrl, 'update', ns, member, file]);
  assert.equal(same.status, 0, same.stderr);
  assert.match(same.stdout, /handbook\.md: supplier-handbook already has this version, so nothing is requested/);
  assert.deepEqual(fake.requests.filter((r) => r.method === 'POST'), []);

  fs.writeFileSync(file, `${old}\nOne more thing.\n`);
  const next = await run(['--base', fake.baseUrl, 'update', ns, member, file]);
  assert.equal(next.status, 0, next.stderr);
  const [, name, request] = /^(handbook\.[0-9a-f]{8}\.md): requested (request-\S+)/.exec(next.stdout);
  assert.equal(fake.docs.get(`${ns}/${name}`).body.toString(), `${old}\nOne more thing.\n`);
  const event = [...fake.store.values()].find((d) => d.kind === 'Event' && d.metadata.name === request);
  assert.deepEqual(event.spec.context, { task: 'update-corpus', refs: [{ apiVersion: 'bibo.chthonios.org/v1', kind: 'Manual', namespace: ns, name: member, part: name }] });
  assert.match((await run(['--base', fake.baseUrl, 'update', ns, member, file])).stdout, /is already updating.* or give --restart to request the update anew/);
  assert.match((await run(['--base', fake.baseUrl, 'update', ns, member, file, '--restart'])).stdout, /: requested request-/);
  assert.equal((await run(['--base', fake.baseUrl, 'update', ns, member, file, '--again'])).status, 2, 'that is an option of work');
  assert.equal((await run(['--base', fake.baseUrl, 'work', ns, '--restart'])).status, 2);
  assert.equal((await run(['--base', fake.baseUrl, 'update', ns, member])).status, 2);
});
