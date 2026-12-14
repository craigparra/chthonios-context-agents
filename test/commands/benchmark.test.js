import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { example } from '../benchmark/example.js';

const root = path.resolve(import.meta.dirname, '../..');

function session(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'PRIVATE benchmark-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const config = path.join(home, '.config/chthonios-mcp/config.json');
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, '{PRIVATE');
  const cwd = path.join(home, 'données privées');
  fs.mkdirSync(cwd);
  const env = { HOME: home, CHTHONIOS_MCP_CONFIG: config, PATH: process.env.PATH };
  function invoke(args, cli = path.join(root, 'bin/cli.js'), dir = cwd) {
    return spawnSync(cli, args, { cwd: dir, env, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  }
  return { home, cwd, invoke };
}

function success(result) {
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /^\{.*\}\n$/);
  return JSON.parse(result.stdout);
}

function rejected(result, status) {
  assert.equal(result.status, status, result.stderr);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, status === 2 ? /^usage:/ : /^benchmark: .+\n$/);
  assert.doesNotMatch(result.stderr, /PRIVATE|Error:|node_modules/);
  assert.ok(result.stderr.length < 800);
}

test('invalid evidence and usage are distinct', t => {
  const { invoke } = session(t);
  const run = (...args) => invoke(['benchmark', ...args]);
  for (const args of ['--help', '-h'].flatMap(flag => [
    [flag], ['define', flag], ['prepare', flag], ['review', flag],
  ])) {
    const help = run(...args);
    assert.equal(help.status, 0, help.stderr);
    assert.equal(help.stderr, '');
    assert.match(help.stdout, /benchmark define REVIEW CARD DESIGN --out STUDY/);
    assert.match(help.stdout, /benchmark prepare REVIEW STUDY NUMBER --at UTC --files ROOT --out PREPARATION/);
    assert.match(help.stdout, /benchmark review REVIEW STUDY EVIDENCE/);
  }
  const define = ['define', 'review', 'card', 'design', '--out', 'study'];
  const prepare = ['prepare', 'review', 'study', '1', '--at', '2026-12-15T01:00:00Z', '--files', '.', '--out', 'prep'];
  const review = ['review', 'review', 'study', 'PRIVATE'];
  for (const args of [
    ['review', '--out', 'extra', '--help'], ['unknown', '--help'], ['--help', 'review'], ['prepare', 'PRIVATE', '-h'],
    [], ['PRIVATE'], ['-h', '--help'], [...review, '--profile', 'PRIVATE'], [...review, '--out', 'study'], review.slice(0, -1),
    [...review, 'extra'], ['review', 'review', '', 'index'], [...define, '--files', 'PRIVATE'],
    [...define, '--out=again'], define.slice(0, -2), [...define.slice(0, -1), ' '],
    ['--out=study', ...define.slice(0, 4)], ['define', '--out=study', ...define.slice(1, 4)],
    ...['0', '-1', '1.5', '1e2', '9007199254740992'].map(value => prepare.with(3, value)),
    ...['--at', '--files', '--out'].flatMap(flag => [
      [...prepare, flag + '=again'], prepare.toSpliced(prepare.indexOf(flag), 2),
    ]),
  ]) rejected(run(...args), 2);
  rejected(run(...review), 1);
});

test('portable package runs the entire example', async t => {
  const { home, cwd, invoke } = session(t);
  const [{ filename }] = JSON.parse(execFileSync('npm', [
    'pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', home,
  ], { cwd: root }));
  execFileSync('tar', ['-xf', filename], { cwd: home });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(home, 'package/node_modules'));
  const cli = path.join(home, 'package/bin/cli.js');
  const { initial, afterOne, afterFailure, complete, downstream } = await example(cwd, async args => {
    const result = success(invoke(args, cli));
    if (args[0] === 'benchmark' && args[1] === 'define') {
      const { digest } = JSON.parse(fs.readFileSync(path.join(cwd, 'study/benchmark.json')));
      assert.deepEqual(result, { id: 'B24', digest, slots: 12 });
    }
    if (args[0] === 'benchmark' && args[1] === 'prepare') {
      const { request } = JSON.parse(fs.readFileSync(path.join(cwd, 'prep-' + args[4], 'receipt.json')));
      assert.deepEqual(result, { number: Number(args[4]), trial: request.trial });
    }
    return result;
  });
  assert.equal(initial.slots.filter(s => !s.start).length, 12);
  assert.deepEqual(initial.slots.map(s => s.caseId + '/' + s.configuration), [
    'billing/base', 'billing/new', 'billing/new', 'billing/base',
    'indirect/new', 'indirect/base', 'uncertain/base', 'uncertain/new',
    'uncertain/new', 'uncertain/base', 'indirect/base', 'indirect/new',
  ]);
  assert.equal(afterOne.slots.filter(s => !s.start).length, 11);
  assert.equal(afterFailure.slots[8].state, 'failed');
  assert.deepEqual(complete.partitions.map(p => p.counts), [
    { bothMet: 0, baselineOnly: 0, candidateOnly: 2, bothMissed: 0, unresolved: 0 },
    { bothMet: 1, baselineOnly: 1, candidateOnly: 1, bothMissed: 0, unresolved: 1 },
  ]);
  assert.equal(downstream.consumers[0].uses[0].verdict, 'contradicts');

  const review = ['benchmark', 'review', 'downstream.jsonl', 'study', 'evidence.json'];
  const original = invoke(review, cli);
  success(original);
  assert.doesNotMatch(original.stdout, /PRIVATE|node_modules/);
  const moved = path.join(home, 'déplacé');
  fs.renameSync(cwd, moved);
  const file = name => path.join(moved, name);
  const index = JSON.parse(fs.readFileSync(file('evidence.json')));
  index.runs.reverse();
  index.assessments.reverse();
  fs.writeFileSync(file('evidence.json'), JSON.stringify(index));
  const relocated = invoke(review, cli, moved);
  success(relocated);
  assert.equal(relocated.stdout, original.stdout);
  for (const [name, word] of [['downstream.jsonl', 'Architecture Board'], ['run-1/outputs/answer.json', 'Billing']]) {
    const bytes = fs.readFileSync(file(name));
    const changed = Buffer.from(bytes);
    const offset = bytes.indexOf(word);
    assert.ok(offset >= 0);
    changed[offset] += 32;
    fs.writeFileSync(file(name), changed);
    rejected(invoke(review, cli, moved), 1);
    fs.writeFileSync(file(name), bytes);
  }
});
