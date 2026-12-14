import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendReview, impactDefinition, impactObservation, impactRequest } from '../scorecard/fixtures.js';
import { completedPair } from '../trial/fixtures.js';

const root = path.resolve(import.meta.dirname, '../..');
const cli = path.join(root, 'bin/cli.js');

function session(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'scorecard CLI-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const config = path.join(home, '.config/chthonios-mcp');
  fs.mkdirSync(config, { recursive: true });
  fs.writeFileSync(path.join(config, 'config.json'), '{PRIVATE');
  const cwd = path.join(home, 'données privées');
  fs.mkdirSync(cwd);
  const env = { HOME: home, CHTHONIOS_MCP_CONFIG: path.join(config, 'config.json') };
  function invoke(args, entry = cli, dir = cwd) {
    return spawnSync(process.execPath, [entry, ...args], { cwd: dir, env, encoding: 'utf8', timeout: 10000 });
  }
  const file = name => path.join(cwd, name);
  const write = (name, value) => fs.writeFileSync(file(name), JSON.stringify(value));
  return { home, cwd, file, write, invoke, scorecard: (...args) => invoke(['scorecard', ...args]) };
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
  assert.match(result.stderr, status === 2 ? /^usage:/ : /^scorecard: .+\n$/);
  assert.ok(result.stderr.length < 800);
  assert.doesNotMatch(result.stderr, /PRIVATE/);
}

const define = ['define', 'review.jsonl', 'definition.json', '--out', 'carte 1'];
const assess = ['assess', 'review.jsonl', 'carte 1', 'request.json', '--out', 'première lecture'];

test('help needs no files and invalid arguments have a bounded usage diagnostic', t => {
  const { scorecard } = session(t);
  for (const args of [['-h'], ['define', '--help'], ['assess', 'missing', '-h'], ['review', '--help']]) {
    const result = scorecard(...args);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.match(result.stdout, /scorecard define REVIEW DEFINITION --out CARD \[--from CARD\]/);
    assert.match(result.stdout, /scorecard assess REVIEW CARD REQUEST --out ASSESSMENT \[--run RUN\]/);
    assert.match(result.stdout, /scorecard review REVIEW ASSESSMENT\.\.\. \[--run RUN\]\.\.\./);
  }
  for (const args of [
    [], ['PRIVATE'], ['review', 'one'], ['review', '', 'assessment'],
    ['review', 'review', 'assessment', '', '--run=run'], ['review', 'review', 'assessment', '--run='],
    ['review', 'review', 'assessment', '--out=extra'], ['review', 'review', 'assessment', '--from=extra'],
    [...define, '--profile', 'PRIVATE'], [...define, '--run=run'], [...define, '--from', ''],
    [...define, '--from=one', '--from=two'], ['--out=misplaced', ...define.slice(0, 3)],
    [...assess, '--from=previous'], [...assess, '--run=one', '--run=two'], [...assess, '--run='],
    ...[define, assess].flatMap(args => [
      args.slice(0, -2), args.slice(0, -1), [...args.slice(0, -1), ''], [...args, '--out=extra'],
      [...args, 'extra'], [args[0], '', ...args.slice(2)],
    ]),
  ]) rejected(scorecard(...args), 2);
});

test('invalid private records, links, and overlapping destinations leave inputs intact', async t => {
  const { b } = await completedPair(t);
  const { file, write, scorecard } = session(t);
  const original = fs.readFileSync(path.join(b, 'review.jsonl'));
  fs.writeFileSync(file('review.jsonl'), original);
  fs.writeFileSync(file('definition.json'), '{PRIVATE');
  rejected(scorecard(...define));
  assert.ok(!fs.existsSync(file('carte 1')));
  write('definition.json', { ...impactDefinition(), PRIVATE: true });
  rejected(scorecard(...define));
  fs.renameSync(file('definition.json'), file('PRIVATE declaration'));
  fs.symlinkSync('PRIVATE declaration', file('definition.json'));
  rejected(scorecard(...define));
  fs.unlinkSync(file('definition.json'));
  write('definition.json', impactDefinition());
  success(scorecard(...define));
  const cardPath = file('carte 1/card.json');
  const card = fs.readFileSync(cardPath);
  rejected(scorecard(...define));
  assert.deepEqual(fs.readFileSync(cardPath), card);

  write('request.json', impactRequest({ actor: 'PRIVATE' }));
  rejected(scorecard(...assess));
  assert.ok(!fs.existsSync(file('première lecture')));
  write('request.json', impactRequest());
  fs.symlinkSync('carte 1', file('PRIVATE card link'));
  rejected(scorecard('assess', 'review.jsonl', 'PRIVATE card link', 'request.json', '--out', 'assessment'));
  const alteredCard = JSON.parse(card);
  alteredCard.definition.reason = 'PRIVATE';
  write('carte 1/card.json', alteredCard);
  rejected(scorecard(...assess));
  fs.writeFileSync(cardPath, card);

  for (const [review, run] of [
    ['review.jsonl', ['--run', b]],
    [path.join(b, 'review.jsonl'), []],
  ]) {
    const nested = path.join(b, 'PRIVATE output');
    rejected(scorecard('assess', review, 'carte 1', 'request.json', ...run, '--out', nested));
    assert.ok(!fs.existsSync(nested));
  }
  success(scorecard(...assess));
  const successor = file('première lecture/review.jsonl');
  const successorBytes = fs.readFileSync(successor);
  const nested = file('première lecture/PRIVATE output');
  write('definition.json', impactDefinition({ at: '2026-12-14T01:00:34Z' }));
  rejected(scorecard('define', successor, 'definition.json', '--out', nested));
  assert.ok(!fs.existsSync(nested));
  assert.deepEqual(fs.readFileSync(successor), successorBytes);
  assert.deepEqual(fs.readFileSync(file('review.jsonl')), original);
  assert.deepEqual(fs.readFileSync(path.join(b, 'review.jsonl')), original);

  const alteredAssessment = JSON.parse(fs.readFileSync(file('première lecture/assessment.json')));
  alteredAssessment.request.reason = 'PRIVATE';
  write('première lecture/assessment.json', alteredAssessment);
  rejected(scorecard('review', successor, 'première lecture'));
});

test('an installed coordinator can reassess without rerunning an agent', async t => {
  const { b } = await completedPair(t);
  const { home, cwd, file, write, invoke } = session(t);
  const [{ filename }] = JSON.parse(execFileSync('npm', [
    'pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', home,
  ], { cwd: root }));
  execFileSync('tar', ['-xf', filename], { cwd: home });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(home, 'package/node_modules'));
  const packedCli = path.join(home, 'package/bin/cli.js');
  const packed = (...args) => invoke(['scorecard', ...args], packedCli);
  fs.cpSync(b, file('exécution B'), { recursive: true });
  const original = 'exécution B/review.jsonl';
  const earlier = invoke(['review-goal', original, 'I1', '--through', '33'], packedCli);
  success(earlier);
  write('definition.json', impactDefinition());
  const defined = packed('define', original, 'definition.json', '--out', 'carte 1');
  assert.equal(defined.status, 0, defined.stderr);
  const card = JSON.parse(fs.readFileSync(file('carte 1/card.json')));
  assert.deepEqual(success(defined), {
    family: 'consumer-impact', revision: 1, digest: card.digest, rubrics: [],
  });
  write('request.json', impactRequest());
  const first = packed('assess', original, 'carte 1', 'request.json', '--out', 'première lecture', '--run', 'exécution B');
  assert.deepEqual(success(first), {
    trial: 'B1', id: 'first-impact-finding', digest: JSON.parse(fs.readFileSync(
      file('première lecture/assessment.json'),
    )).digest, summary: 'met', prediction: { status: 'none', expectation: null },
  });

  const firstReview = 'première lecture/review.jsonl';
  write('definition.json', impactDefinition({ at: '2026-12-14T01:00:34Z' }, true));
  assert.equal(success(packed('define', firstReview, 'definition.json', '--from', 'carte 1', '--out', 'carte 2')).revision, 2);
  write('request.json', impactRequest({ id: 'second-impact-finding', at: '2026-12-14T01:00:35Z' }));
  const second = packed('assess', firstReview, 'carte 2', 'request.json', '--out', 'deuxième lecture', '--run', 'exécution B');
  assert.equal(success(second).summary, 'unknown');

  const secondReview = file('deuxième lecture/review.jsonl');
  const challenge = {
    pos: 36, at: '2026-12-14T01:00:36Z', id: 'empty-answer', kind: 'challenge', actor: 'checker',
    target: 'first-impact-finding', reason: 'Check whether the answer identifies actual readers.',
    grounds: 'An empty answer can have zero false positives.', requested: 'Count missed readers.',
    example: 'An empty answer would miss Billing.',
  };
  fs.writeFileSync(file('accepted.jsonl'), appendReview(fs.readFileSync(secondReview), challenge, impactObservation('reader-count', {
    pos: 37, at: '2026-12-14T01:00:37Z',
  })));
  const challenged = success(invoke(['review-goal', 'accepted.jsonl', 'I1'], packedCli));
  assert.ok(challenged.openQuestions.some(question => question.id === challenge.id));
  write('request.json', impactRequest({ through: 37, id: 'third-impact-finding', at: '2026-12-14T01:00:38Z' }));
  assert.equal(success(packed(
    'assess', 'accepted.jsonl', 'carte 2', 'request.json', '--out', 'third', '--run', 'exécution B',
  )).summary, 'met');

  const args = ['scorecard', 'review', 'third/review.jsonl', 'third', 'deuxième lecture', 'première lecture', '--run', 'exécution B'];
  const packedReview = invoke(args, packedCli);
  const report = success(packedReview);
  assert.deepEqual(report.applications.map(({ assessment }) => assessment.summary), ['met', 'unknown', 'met']);
  assert.equal(report.applications[0].disputes[0].id, challenge.id);
  assert.equal(report.changes[0].sameEvidence, true);
  assert.equal(report.changes[1].sameEvidence, false);
  assert.equal(invoke(['review-goal', 'third/review.jsonl', 'I1', '--through', '33'], packedCli).stdout, earlier.stdout);
  const moved = path.join(home, 'déplacé ailleurs');
  fs.renameSync(cwd, moved);
  const relocatedReview = invoke(args, packedCli, moved);
  assert.equal(packedReview.stdout, relocatedReview.stdout);
  rejected(invoke([...args, '--run', 'exécution B'], packedCli, moved));
  rejected(invoke(args.slice(0, -2), packedCli, moved));
  fs.appendFileSync(path.join(moved, 'exécution B/outputs/answer.json'), 'PRIVATE');
  rejected(invoke(args, packedCli, moved));
});

test('a missed requirement remains a successful command and long JSON reaches the pipe', async t => {
  const { a, b } = await completedPair(t);
  const { scorecard, write } = session(t);
  const original = path.join(b, 'review.jsonl');
  const definition = impactDefinition();
  definition.criteria[0].question = 'Is the answer accurate? '.repeat(4000);
  write('definition.json', definition);
  success(scorecard('define', original, 'definition.json', '--out', 'carte 1'));
  write('request.json', impactRequest({ trial: 'A1', through: 30 }));
  const result = success(scorecard('assess', original, 'carte 1', 'request.json', '--out', 'first', '--run', a));
  assert.equal(result.summary, 'missed');
  write('request.json', impactRequest({ id: 'second-impact-finding', at: '2026-12-14T01:00:35Z' }));
  success(scorecard('assess', 'first/review.jsonl', 'carte 1', 'request.json', '--out', 'second', '--run', b));
  const output = scorecard('review', 'second/review.jsonl', 'first', 'second', '--run', a, '--run', b);
  const report = success(output);
  assert.ok(output.stdout.length > 65536);
  assert.equal(report.view, 'card');
  assert.deepEqual(report.applications.map(({ assessment }) => assessment.trial.id), ['A1', 'B1']);
  assert.equal(report.applications[0].assessment.card.definition.criteria[0].question, definition.criteria[0].question);
});
