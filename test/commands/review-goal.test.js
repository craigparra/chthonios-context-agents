import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const cli = path.join(root, 'bin/cli.js');
const corpusBytes = fs.readFileSync(path.join(root, 'test/review/fixtures/orders.jsonl'));
const prefix = corpusBytes.toString().split('\n').slice(0, 27).join('\n') + '\n';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'review-goal-'));
const env = { HOME: path.join(tmp, 'home') };
const firstDir = path.join(tmp, 'first');
const secondDir = path.join(tmp, 'second');
const renamedAbsolutePath = path.join(secondDir, 'orders review.jsonl');

before(() => {
  const config = path.join(env.HOME, '.config/chthonios-mcp');
  fs.mkdirSync(config, { recursive: true });
  fs.writeFileSync(path.join(config, 'config.json'), '{invalid');
  fs.mkdirSync(firstDir);
  fs.mkdirSync(secondDir);
  fs.writeFileSync(path.join(firstDir, 'review.jsonl'), corpusBytes);
  fs.writeFileSync(renamedAbsolutePath, corpusBytes);
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function invoke(cwd, args, input) {
  return spawnSync(process.execPath, [cli, ...args], { cwd, env, input, encoding: 'utf8', timeout: 5000 });
}

test('review-goal help needs no corpus or configuration', () => {
  for (const flag of ['--help', '-h']) {
    const result = invoke(firstDir, ['review-goal', flag]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.match(result.stdout, /review-goal CORPUS GOAL_REVISION \[--through N\]/);
    assert.match(result.stdout, /stdin/);
  }
});

test('usage rejects extra options and requires a single positive decimal cutoff when supplied', () => {
  for (const args of [
    [], ['-'], ['-', 'I1', 'extra'], ['-', 'I1', '--base', 'url'], ['-', 'I1', '--profile', 'x'],
    ['-', 'I1', '--through'], ['-', 'I1', '--through=26', '--through', '26'],
    ...['0', '-1', '1.2', '1e1', '0x10', '26x', ' 26', '9007199254740992'].map(n => ['-', 'I1', '--through=' + n]),
  ]) {
    const result = invoke(firstDir, ['review-goal', ...args]);
    assert.equal(result.status, 2, args.join(' '));
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /usage:/);
  }
});

test('input and revision errors emit a diagnostic without partial JSON', () => {
  for (const [args, input, diagnostic] of [
    [['missing', 'I1'], '', /ENOENT/],
    [['.', 'I1'], '', /EISDIR/],
    [['-', 'I1'], prefix + '{', /line 28/],
    [['-', 'I1', '--through', '2'], corpusBytes, /revision/],
    [['-', 'I1', '--through', '9007199254740991'], corpusBytes, /cutoff/],
  ]) {
    const result = invoke(firstDir, ['review-goal', ...args], input);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, diagnostic);
    assert.doesNotMatch(result.stderr, /\n +at /);
  }
});

test('review identity travels with the corpus', () => {
  const args = ['I1', '--through', '26'];
  const a = invoke(firstDir, ['review-goal', 'review.jsonl', ...args]);
  const b = invoke(secondDir, ['review-goal', renamedAbsolutePath, ...args]);
  const c = invoke(secondDir, ['review-goal', '-', ...args], corpusBytes);
  assert.deepEqual([a.status, b.status, c.status], [0, 0, 0]);
  assert.equal(a.stdout, b.stdout);
  assert.equal(a.stdout, c.stdout);
  assert.equal(JSON.parse(c.stdout).cutoff.pos, 26);
  assert.equal(c.stderr, '');
  assert.match(c.stdout, /^\{.*\}\n$/);
  const corrupt = invoke(firstDir, ['review-goal', '-', ...args], prefix + '{');
  assert.equal(corrupt.stdout, a.stdout);
});

test('UTF-8 errors matter only within the selected history', () => {
  const bytes = Buffer.concat([Buffer.from(prefix), Buffer.from([0xff])]);
  const args = ['review-goal', '-', 'I1'];
  const full = invoke(firstDir, args, bytes);
  assert.equal(full.status, 1);
  assert.match(full.stderr, /line 28.*UTF-8/);
  assert.equal(full.stdout, '');
  const partial = invoke(firstDir, [...args, '--through=26'], bytes);
  assert.equal(partial.status, 0, partial.stderr);
  assert.equal(JSON.parse(partial.stdout).openQuestions[0].id, 'H2');
});

test('a failed mandate check remains visible in a successful report', () => {
  const input = prefix.replace('"actions":["manage-goals","commission"]', '"actions":["manage-goals"]');
  const result = invoke(firstDir, ['review-goal', '-', 'I1'], input);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).decisions.find(d => d.id === 'CA').atDecision, 'outside');
});

test('a writer can keep stdin open past the cutoff', async t => {
  const child = spawn(process.execPath, [cli, 'review-goal', '-', 'I1', '--through', '26'],
    { cwd: firstDir, env, timeout: 5000 });
  t.after(() => child.kill());
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', data => { stdout += data; });
  child.stderr.setEncoding('utf8').on('data', data => { stderr += data; });
  child.stdin.write(prefix);
  const [code, signal] = await once(child, 'close');
  assert.equal(code, 0, signal ?? stderr);
  assert.equal(stdout, invoke(firstDir, ['review-goal', 'review.jsonl', 'I1', '--through', '26']).stdout);
});

test('offline packed CLI replays the complete history in a corpus-only workspace', () => {
  const [{ filename }] = JSON.parse(execFileSync('npm', [
    'pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', tmp,
  ], { cwd: root }));
  execFileSync('tar', ['-xf', filename], { cwd: tmp });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(tmp, 'package/node_modules'));
  const args = ['review-goal', path.basename(renamedAbsolutePath), 'I1'];
  const packed = execFileSync(process.execPath, [path.join(tmp, 'package/bin/cli.js'), ...args],
    { cwd: secondDir, env, encoding: 'utf8' });
  assert.equal(packed, invoke(secondDir, args).stdout);
  assert.equal(JSON.parse(packed).cutoff.pos, 28);
  assert.deepEqual(fs.readdirSync(secondDir), [args[1]]);
  assert.deepEqual(fs.readFileSync(renamedAbsolutePath), corpusBytes);
});
