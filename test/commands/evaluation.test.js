import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { registered } from '../evaluation/consumers.js';
import { evaluationExample } from '../evaluation/example.js';

const root = path.resolve(import.meta.dirname, '../..');

function session(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'PRIVATE evaluation-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const config = path.join(home, '.config/chthonios-mcp/config.json');
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, '{PRIVATE');
  const cwd = path.join(home, 'données privées');
  fs.mkdirSync(cwd);
  const env = { HOME: home, CHTHONIOS_MCP_CONFIG: config, PATH: process.env.PATH };
  function run(args, cli = path.join(root, 'bin/cli.js')) {
    return spawnSync(cli, args, { cwd, env, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  }
  return { home, cwd, env, run };
}

function rejected(result, status) {
  assert.equal(result.status, status, result.stderr);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, status === 2 ? /^usage:/ : /^evaluation: .+\n$/);
  assert.doesNotMatch(result.stderr, /PRIVATE|Error:|node_modules/);
  assert.ok(result.stderr.length < 800);
}

test('evaluation help and usage errors are distinct from invalid data', t => {
  const { run } = session(t);
  const invoke = (...args) => run(['evaluation', ...args]);
  for (const flag of ['--help', '-h']) {
    for (const args of [[flag], ['define', flag], ['prepare', flag], ['review', flag]]) {
      const result = invoke(...args);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stderr, '');
      assert.match(result.stdout, /evaluation define REVIEW STUDY DESIGN MATERIALS --out AUDIT/);
      assert.match(result.stdout, /evaluation prepare REVIEW AUDIT NUMBER --out PACKET/);
      assert.match(result.stdout, /evaluation review REVIEW STUDY AUDIT EVIDENCE --issue FINDING --out RESULT/);
      assert.match(result.stdout, /evaluation review REVIEW STUDY AUDIT EVIDENCE --from RESULT/);
    }
  }
  const define = ['define', 'review', 'study', 'design', 'materials', '--out', 'audit'];
  const prepare = ['prepare', 'review', 'audit', '1', '--out', 'packet'];
  const review = ['review', 'review', 'study', 'audit', 'PRIVATE'];
  const issue = [...review, '--issue', 'finding', '--out', 'result'];
  for (const args of [
    [], ['PRIVATE'], ['-h', '--help'], ['-hh'], ['review', '-hh'], ['--help', 'review'],
    ['unknown', '--help'], [...review, '--help'],
    [...review, '--profile=PRIVATE'], [...review, 'extra'], review.slice(0, -1), review.with(3, ' '),
    [...review, '--issue', 'finding'], [...review, '--out', 'result'], [...issue, '--from', 'result'],
    [...review, '--from', 'result', '--from=result'], [...issue, '--issue=finding'], [...review, '--from', ' '],
    [...define, '--out=again'], define.slice(0, -2), define.with(6, ''), [...define, '--from', 'PRIVATE'],
    ['--out=audit', ...define.slice(0, 5)], ['review', '--from=result', ...review.slice(1)],
    [...prepare, '--issue=PRIVATE'], [...prepare, '--out=packet'], prepare.slice(0, -2),
    ...['0', '-1', '01', '+1', '1.5', '1e2', '9007199254740992'].map(value => prepare.with(3, value)),
  ]) rejected(invoke(...args), 2);
  rejected(invoke(...review), 1);
});

test('a closed stdout pipe reports an output failure without a stack trace', async t => {
  const { cwd, env } = session(t);
  await registered(t, { root: cwd });
  const cli = path.join(root, 'bin/cli.js');
  const review = ['review', 'audit/review.jsonl', 'study', 'audit', 'evidence.json'];
  for (const args of [review, ['--help']]) {
    const child = spawn(cli, ['evaluation', ...args], { cwd, env });
    const closed = once(child, 'close');
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.stdout.destroy();
    assert.deepEqual(await closed, [1, null]);
    assert.equal(stderr, 'evaluation: could not write output\n');
  }
});

test('the installed CLI works offline from a separate corpus directory', async t => {
  const { home, cwd, run } = session(t);
  const [{ filename }] = JSON.parse(execFileSync('npm', [
    'pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', home,
  ], { cwd: root }));
  execFileSync('tar', ['-xf', filename], { cwd: home });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(home, 'package/node_modules'));
  const cli = path.join(home, 'package/bin/cli.js');
  function invoke(args) {
    const result = run(args, cli);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.match(result.stdout, /^\{.*\}\n$/);
    assert.doesNotMatch(result.stdout, /PRIVATE|node_modules/);
    return JSON.parse(result.stdout);
  }
  const { initial, later, comparison } = await evaluationExample(cwd, invoke);
  const review = ['evaluation', 'review', 'audit/review.jsonl', 'study', 'audit', 'evidence.json'];
  const partial = invoke(review);
  assert.equal(partial.ledger.state, 'provisional');
  assert.equal(partial.ledger.outstanding.length, 12);
  fs.writeFileSync(path.join(cwd, 'invalid.json'), '{"PRIVATE":1}');
  rejected(run(review.with(5, 'invalid.json'), cli), 1);
  assert.equal(initial.ledger.state, 'closed');
  assert.equal(initial.benchmark.slots.length, 12);
  assert.equal(initial.benchmark.slots.filter(s => s.primary?.verified).length, 11);
  assert.equal(initial.outcomes.predictions.length, 7);
  assert.equal(initial.outcomes.predictions.filter(row => row.noObservedUse).length, 6);
  const uses = report => report.outcomes.predictions.flatMap(row => row.uses);
  assert.deepEqual(uses(initial).map(row => [row.originalVerdict, row.verdict]), [['contradicts', 'unresolved']]);
  assert.deepEqual(uses(later).map(row => row.verdict), ['contradicts']);
  for (const [actor, votes] of [['judge-A', [true, true, true]], ['judge-B', [true, true, false]]]) {
    assert.deepEqual(initial.readings.votes.filter(row => row.evaluator.actor === actor).map(row => row.decision), votes);
  }
  const cards = initial.registration.cards.map(row => row.digest);
  const summaries = cards.map(id => initial.readings.cards.filter(row => row.evaluator.card === id).map(row => row.summary));
  assert.deepEqual(summaries, [['met', 'missed', 'met'], ['met', 'met', 'met'], ['met', 'met', 'contested']]);
  assert.deepEqual(cards.map(id => {
    const row = initial.contrasts.sets.find(item => item.evaluator.card === id);
    return [row.discrimination, row.equivalence];
  }), [[true, true], [false, true], [false, null]]);
  assert.deepEqual(initial.contrasts.agreement[0].counts,
    { bothRight: 1, bothWrong: 1, unavailable: 0, disagree: 1, unresolved: 0 });
  assert.ok(initial.coverage.scenarios.some(row => row.id === 'split' && row.absent));
  assert.deepEqual(comparison.issued, initial);
  assert.deepEqual(comparison.current, later);
  assert.ok(comparison.changes.some(row => row.id === 'challenge-F25'));
  assert.ok(comparison.changes.some(row => row.id === 'downstream-change-plan'));
});
