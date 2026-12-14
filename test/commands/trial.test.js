import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setupTrial, observe } from '../trial/fixtures.js';

const root = path.resolve(import.meta.dirname, '../..');
const cli = path.join(root, 'bin/cli.js');

function session(t) {
  const paths = setupTrial(t);
  const cwd = paths.root;
  const config = path.join(cwd, '.config/chthonios-mcp');
  fs.mkdirSync(config, { recursive: true });
  fs.writeFileSync(path.join(config, 'config.json'), '{invalid');
  const env = { HOME: cwd };
  function invoke(args, entry = cli) {
    return spawnSync(process.execPath, [entry, ...args], { cwd, env, encoding: 'utf8', timeout: 10000 });
  }
  function trial(...args) {
    return invoke(['trial', ...args]);
  }
  return { ...paths, cwd, env, invoke, trial };
}

function success(result) {
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /^\{.*\}\n$/);
  return JSON.parse(result.stdout);
}

function rejected(result, status = 1) {
  assert.equal(result.status, status, result.stderr);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, status === 2 ? /usage:/ : /^trial: .+\n$/);
  assert.doesNotMatch(result.stderr, /PRIVATE/);
}

const prep = ['prepare', 'review.jsonl', 'request.json', '--files', 'material-a', '--out', 'préparation A'];
const capture = ['record', 'review.jsonl', 'préparation A', 'result.json', '--files', 'returned', '--out', 'run A'];

test('help and unambiguous path arguments precede file access', t => {
  const { trial } = session(t);
  for (const args of [['-h'], ['prepare', '--help'], ['record', '-h'], ['compare', '--help']]) {
    const result = trial(...args);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /trial prepare REVIEW REQUEST --files DIR --out PREP \[--from RUN\]/);
    assert.match(result.stdout, /trial record REVIEW PREP RESULT --files DIR --out RUN/);
    assert.match(result.stdout, /trial compare RUN_A RUN_B/);
  }
  for (const args of [
    [], ['run'], ['compare', 'one'], ['compare', 'a', 'b', '--files=x'], ['compare', 'a', 'b', 'c'],
    [...prep, '--profile', 'PRIVATE'], [...prep, '--from=a', '--from', 'a'], [...capture, '--from=a'],
    ...[prep, capture].flatMap(args => [
      args.slice(0, -2), [...args.slice(0, -4), '--out=X'], [...args, '--out=X'], [...args, '--files=X'],
      [...args.slice(0, -1), ''], [...args, 'extra'],
    ]),
  ]) rejected(trial(...args), 2);
});

test('refused proposals and invalid captures leave no destination or source fragments', t => {
  const { trial, request, a, result, actual, cwd, review } = session(t);
  const write = value => fs.writeFileSync(request, JSON.stringify(value));
  for (const changes of [
    { actor: 'analyst-b' }, { settings: { PRIVATE: true } }, { inputs: [{ ...a.inputs[0], path: 'PRIVATE' }] },
  ]) {
    write({ ...a, ...changes });
    rejected(trial(...prep));
    assert.ok(!fs.existsSync(cwd + '/préparation A'));
  }
  write(a);
  const summary = success(trial(...prep));
  const receipt = JSON.parse(fs.readFileSync(cwd + '/préparation A/receipt.json'));
  assert.equal(summary.digest, receipt.digest);
  assert.equal(summary.status, 'within');
  assert.equal(summary.trial, 'A1');
  assert.deepEqual(summary.gaps, receipt.gaps);
  fs.writeFileSync(result, JSON.stringify({ ...actual, outputs: [{ name: 'answer', path: 'PRIVATE' }] }));
  rejected(trial(...capture));
  assert.ok(!fs.existsSync(cwd + '/run A'));
  fs.writeFileSync(result, JSON.stringify({ ...actual, result: 'failure', outputs: [] }));
  const recorded = success(trial(...capture));
  assert.equal(recorded.result, 'failure');
  assert.equal(recorded.status, 'within');
  assert.equal(recorded.digest, JSON.parse(fs.readFileSync(cwd + '/run A/execution.json')).digest);
  fs.appendFileSync(review, '{PRIVATE');
  rejected(trial(...prep.slice(0, -1), 'new'));
  rejected(trial('compare', 'run A', 'missing'));
});

test('--files requires a directory even with empty selections, no outputs or inherited inputs', t => {
  const { trial, request, result, a, b, actual, cwd } = session(t);
  function invalidRoot(args) {
    const invalid = [...args];
    invalid[args.indexOf('--files') + 1] = 'request.json';
    rejected(trial(...invalid));
    assert.ok(!fs.existsSync(cwd + '/' + args.at(-1)));
  }
  fs.writeFileSync(request, JSON.stringify({ ...a, inputs: [] }));
  invalidRoot(prep);
  fs.writeFileSync(request, JSON.stringify(a));
  success(trial(...prep));
  const { taskSha256 } = JSON.parse(fs.readFileSync(cwd + '/préparation A/receipt.json'));
  fs.writeFileSync(result, JSON.stringify({ ...actual, taskSha256, outputs: [] }));
  invalidRoot(capture);
  success(trial(...capture));
  fs.writeFileSync(request, JSON.stringify({ ...b, inputs: undefined }));
  invalidRoot(['prepare', 'run A/review.jsonl', request, '--from', 'run A', '--files', 'material-b', '--out', 'prep-b']);
});

test('a newly contradicted producer link blocks comparison through later consumers in either order', t => {
  const { trial, cwd, request, a, b, result, actual } = session(t);
  success(trial(...prep));
  success(trial(...capture));
  const review = 'run A/review.jsonl';
  fs.writeFileSync(request, JSON.stringify({ ...a, ...b, intent: 'initial' }));
  success(trial('prepare', review, request, '--files', 'material-b', '--out', 'prep-b'));
  fs.writeFileSync(result, JSON.stringify({
    ...actual, trial: 'B1', finish: 'FB1-run', startedAt: b.at, finishedAt: b.at,
    inputs: [{ ref: { trial: 'A1', output: 'answer' }, sha256: '0'.repeat(64) }],
  }));
  success(trial('record', review, 'prep-b', result, '--files', 'returned', '--out', 'run B'));
  const dir = cwd + '/run B';
  observe(dir, 'B1', 32, 0);
  const { start, finish } = JSON.parse(fs.readFileSync(dir + '/execution.json'));
  const at = '2026-12-14T01:00:33Z';
  const consumer = { ...start, at, pos: 33, id: 'C', inputs: [{ trial: 'B1', output: 'answer' }] };
  const done = { ...finish, at, pos: 34, trial: 'C', id: 'FC' };
  fs.appendFileSync(dir + '/review.jsonl', JSON.stringify(consumer) + '\n' + JSON.stringify(done) + '\n');
  observe(dir, 'C', 35, 1);
  const history = fs.readFileSync(dir + '/review.jsonl');
  for (const pair of [['run A', 'run B'], ['run B', 'run A']]) {
    const comparison = trial('compare', ...pair);
    rejected(comparison);
    assert.match(comparison.stderr, /SHA-256/);
    assert.deepEqual(JSON.parse(comparison.stderr.slice(comparison.stderr.indexOf('{'))), { trial: 'A1', output: 'answer' });
  }
  assert.deepEqual(fs.readFileSync(dir + '/review.jsonl'), history);
});

test('a corpus and the packed CLI suffice for variants, observation and a fresh commission', t => {
  const { cwd, invoke, actual, b, request, result, filesB } = session(t);
  const [{ filename }] = JSON.parse(execFileSync('npm', [
    'pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', cwd,
  ], { cwd: root }));
  execFileSync('tar', ['-xf', filename], { cwd });
  fs.symlinkSync(path.join(root, 'node_modules'), cwd + '/package/node_modules');
  const packed = (...args) => invoke(['trial', ...args], cwd + '/package/bin/cli.js');
  const earlier = file => invoke(['review-goal', file, 'I1', '--through', '26']);
  const initial = earlier('review.jsonl');
  success(initial);
  success(packed(...prep));
  const taskSha256 = JSON.parse(fs.readFileSync(cwd + '/préparation A/receipt.json')).taskSha256;
  fs.writeFileSync(result, JSON.stringify({ ...actual, taskSha256 }));
  success(packed(...capture));
  observe(cwd + '/run A', 'A1', 30, 1);

  function follow(previous, next, second) {
    fs.writeFileSync(request, JSON.stringify(next));
    const review = previous + '/review.jsonl';
    const dir = 'prep-' + next.trial;
    success(packed('prepare', review, request, '--from', previous, '--files', filesB, '--out', dir));
    const receipt = JSON.parse(fs.readFileSync(cwd + '/' + dir + '/receipt.json'));
    fs.writeFileSync(result, JSON.stringify({
      ...actual, trial: next.trial, startedAt: next.at, finish: 'F' + next.trial + '-run',
      finishedAt: '2026-12-14T01:00:' + second + 'Z', taskSha256: receipt.taskSha256,
      inputs: b.inputs.map(({ ref, sha256 }) => ({ ref, sha256 })),
    }));
    success(packed('record', review, dir, result, '--files', 'returned', '--out', next.trial));
    return receipt;
  }

  const receipt = follow('run A', { ...b, at: '2026-12-14T01:00:31Z' }, 32);
  observe(cwd + '/B1', 'B1', 33, 0);
  const comparePacked = packed('compare', 'run A', 'B1');
  const pair = success(comparePacked);
  assert.equal(pair.left.trial, 'A1');
  assert.equal(pair.right.trial, 'B1');
  assert.equal(pair.conditions.find(row => row.field === 'taskSha256').status, 'equal');
  assert.deepEqual([pair.left.direct[0].value, pair.right.direct[0].value], [1, 0]);
  fs.renameSync(cwd + '/run A', cwd + '/déplacé');
  fs.renameSync(cwd + '/B1', cwd + '/moved');
  const compareSource = invoke(['trial', 'compare', 'déplacé', 'moved']);
  assert.equal(comparePacked.stdout, compareSource.stdout);
  const commission = { ...receipt.check.commission, id: 'AGAIN', pos: 34, at: '2026-12-14T01:00:34Z' };
  fs.appendFileSync(cwd + '/moved/review.jsonl', JSON.stringify(commission) + '\n');
  fs.unlinkSync(filesB + '/graph.json');
  follow('moved', { ...b, inputs: undefined, trial: 'B2', intent: 'repeat', commission: 'AGAIN',
    at: '2026-12-14T01:00:35Z' }, 36);
  assert.equal(success(packed('compare', 'moved', 'B2')).right.commission, 'AGAIN');
  assert.equal(earlier('B2/review.jsonl').stdout, initial.stdout);
  fs.appendFileSync(cwd + '/moved/inputs/graph.json', 'PRIVATE');
  const changed = packed('compare', 'moved', 'B2');
  rejected(changed);
  assert.match(changed.stderr, /SHA-256.*TB.*graph/);
});
