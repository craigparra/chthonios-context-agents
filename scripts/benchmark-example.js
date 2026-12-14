import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { example } from '../test/benchmark/example.js';
import { fixture } from '../test/benchmark/fixtures.js';
import { jsonBytes } from '../src/trial/storage.js';

if (process.argv.length !== 3) {
  process.stderr.write('usage: node scripts/benchmark-example.js PATH_TO_INSTALLED_CLI\n');
  process.exit(2);
}

const cli = path.resolve(process.argv[2]);
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'benchmark-'));

function session(name) {
  const cwd = path.join(home, name);
  fs.mkdirSync(cwd);
  const env = { HOME: home, PATH: process.env.PATH, CHTHONIOS_MCP_CONFIG: path.join(home, 'broken.json') };
  function invoke(args, label) {
    const start = performance.now();
    const bytes = execFileSync(cli, args, { cwd, env, maxBuffer: 32 * 1024 * 1024 });
    const elapsed = performance.now() - start;
    if (label) console.log(`${label}   ${elapsed.toFixed(1)} ms   ${bytes.length} bytes`);
    return JSON.parse(bytes);
  }
  return { cwd, invoke };
}

async function recorded() {
  const { cwd, invoke } = session('recorded');
  const { downstream } = await example(cwd, async args => invoke(args));
  const report = invoke(['benchmark', 'review', 'downstream.jsonl', 'study', 'evidence.json'], '12 recorded runs');
  assert.deepEqual(report, downstream);
  assert.equal(report.executions.reduce((n, item) => n + item.runs, 0), 12);
  assert.deepEqual(report.partitions.map(item => item.counts), [
    { bothMet: 0, baselineOnly: 0, candidateOnly: 2, bothMissed: 0, unresolved: 0 },
    { bothMet: 1, baselineOnly: 1, candidateOnly: 1, bothMissed: 0, unresolved: 1 },
  ]);
  for (const { partition, counts } of report.partitions) console.log(partition, JSON.stringify(counts));
  const [consumer] = report.consumers;
  assert.equal(consumer.uses[0].verdict, 'contradicts');
  console.log(consumer.trial, consumer.uses[0].verdict, consumer.uses[0].finding);
}

function planned() {
  const { cwd, invoke } = session('planned');
  const { bytes, design, definition } = fixture();
  design.repetitions = 200;
  const records = bytes.toString().trimEnd().split('\n').map(line => JSON.parse(line));
  for (const record of records) {
    if (record.kind === 'grant' || record.kind === 'commission') record.maxTrials = 400;
  }
  fs.writeFileSync(path.join(cwd, 'review.jsonl'), Buffer.concat(records.map(jsonBytes)));
  fs.writeFileSync(path.join(cwd, 'definition.json'), jsonBytes(definition));
  fs.writeFileSync(path.join(cwd, 'design.json'), jsonBytes(design));
  fs.writeFileSync(path.join(cwd, 'evidence.json'), jsonBytes({
    format: 'chthonios-benchmark-evidence/1', runs: [], assessments: [],
  }));
  invoke(['scorecard', 'define', 'review.jsonl', 'definition.json', '--out', 'card']);
  invoke(['benchmark', 'define', 'review.jsonl', 'card', 'design.json', '--out', 'study']);
  const report = invoke(['benchmark', 'review', 'study/review.jsonl', 'study', 'evidence.json'], '1,200 planned slots');
  assert.equal(report.slots.length, 1200);
  assert.equal(report.pairs.length, 600);
  assert.ok(report.pairs.every(pair => pair.result === 'unresolved'));
  console.log(report.pairs.length, 'unresolved pairs');
}

try {
  fs.writeFileSync(path.join(home, 'broken.json'), '{PRIVATE');
  console.log('Node', process.version, process.platform, process.arch);
  await recorded();
  planned();
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
