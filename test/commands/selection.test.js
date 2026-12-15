import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { jsonBytes, readJson } from '../../src/trial/storage.js';
import { act, adoptionRequest, decision, workflow } from '../selection/workflow.js';

const cli = path.resolve(import.meta.dirname, '../../bin/cli.js');

function session(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'PRIVATE selection-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cwd = path.join(home, 'données privées');
  fs.mkdirSync(cwd);
  const config = path.join(home, '.config/chthonios-mcp/config.json');
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, '{PRIVATE');
  const env = { HOME: home, CHTHONIOS_MCP_CONFIG: config, PATH: process.env.PATH };
  function run(args) {
    return spawnSync(cli, args, { cwd, env, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  }
  async function closedPipe(args) {
    const child = spawn(cli, ['selection', ...args], { cwd, env });
    const closed = once(child, 'close');
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.stdout.destroy();
    assert.deepEqual(await closed, [1, null]);
    assert.equal(stderr, 'selection: could not write output\n');
  }
  return { cwd, run, closedPipe };
}

function json(result) {
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /^\{.*\}\n$/);
  assert.doesNotMatch(result.stdout, /PRIVATE|node_modules/);
  return JSON.parse(result.stdout);
}

function rejected(result, status) {
  assert.equal(result.status, status, result.stderr);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, status === 2 ? /^usage:/ : /^selection: .+\n$/);
  assert.doesNotMatch(result.stderr, /PRIVATE|Error:|node_modules|\n    at /);
  assert.ok(result.stderr.length < 800);
}

test('selection reports data failures privately and waits for complete output', async t => {
  const { cwd, run, closedPipe } = session(t);
  const receipts = [];
  function invoke(args) {
    const result = json(run(args));
    if (args[0] === 'selection') receipts.push(result);
    return result;
  }
  const setup = await workflow(t, { root: cwd, stop: 'round', invoke });
  const { file } = setup;
  const review = ['selection', 'review', 'round/review.jsonl', 'round-index.json', 'P26'];
  const partial = json(run(review));
  assert.equal(partial.format, 'chthonios-selection-report/1');
  assert.equal(partial.rounds[0].qualification.status, 'pending');

  const request = decision(setup, 'retain', 'C26', { round: 'R26' });
  for (const id of ['-C26', 'C\0X']) {
    fs.writeFileSync(file('invalid-id.json'), jsonBytes({ ...request, id }));
    rejected(run(['selection', 'decide', review[2], review[3], 'invalid-id.json', '--out', 'invalid-id']), 1);
    assert.equal(fs.existsSync(file('invalid-id')), false);
  }
  fs.writeFileSync(file('PRIVATE.json'), jsonBytes({ ...request, actor: 'coordinator', reason: 'PRIVATE' }));
  const forbidden = ['selection', 'decide', review[2], review[3], 'PRIVATE.json', '--out', 'PRIVATE'];
  rejected(run(forbidden), 1);
  assert.equal(fs.existsSync(file('PRIVATE')), false);
  fs.writeFileSync(file('invalid.json'), '{"PRIVATE":1}');
  rejected(run(review.with(3, 'invalid.json')), 1);
  rejected(run(review.with(2, 'PRIVATE.jsonl')), 1);
  rejected(run([...review, '--from', 'R26']), 1);
  await closedPipe(['--help']);

  const closed = await act(setup, 'close', request);
  assert.deepEqual(receipts, [['P26', 'define'], ['R26', 'register'], ['C26', 'retain']].map(([id, action]) =>
    ({ id, action, policy: 'P26', digest: closed.view.events.get(id).record.digest })));
});

test('a decision survives a failed receipt and can be verified by ID on a large review', async t => {
  const { cwd, run, closedPipe } = session(t);
  const setup = await workflow(t, { root: cwd, stop: 'observed' });
  const { file, index, indexPath, review } = setup;
  const request = adoptionRequest(setup);
  fs.writeFileSync(file('choice.json'), jsonBytes(request));
  await closedPipe(['decide', review, indexPath, 'choice.json', '--out', 'choice']);
  fs.writeFileSync(file('latest.json'), jsonBytes({ ...index, events: [...index.events, 'choice'] }));
  const args = ['review', 'choice/review.jsonl', 'latest.json', 'P26', '--from', request.id];
  const result = run(['selection', ...args]);
  const { issued, current, changes } = json(result);
  assert.ok(Buffer.byteLength(result.stdout) > 64 * 1024);
  assert.deepEqual(issued.record, readJson(file('choice/selection.json')));
  assert.deepEqual(issued.record.request, request);
  assert.equal(current.history.at(-1).id, request.id);
  assert.deepEqual(changes, []);
  await closedPipe(args);
});

test('selection help is standalone and invalid option placement is a usage error', t => {
  const { run } = session(t);
  const invoke = args => run(['selection', ...args]);
  for (const flag of ['--help', '-h']) {
    for (const command of [[], ['define'], ['register'], ['decide'], ['review']]) {
      const result = invoke([...command, flag]);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stderr, '');
      assert.match(result.stdout, /selection define REVIEW INDEX POLICY --out DIR/);
      assert.match(result.stdout, /selection register REVIEW INDEX COMPARISON --out DIR/);
      assert.match(result.stdout, /selection decide REVIEW INDEX REQUEST --out DIR/);
      assert.match(result.stdout, /selection review REVIEW INDEX POLICY_ID\n/);
      assert.match(result.stdout, /selection review REVIEW INDEX POLICY_ID --from DECISION_ID/);
    }
  }
  const write = ['define', 'review', 'index', 'PRIVATE', '--out', 'output'];
  const review = ['review', 'review', 'index', 'PRIVATE'];
  for (const args of [
    [], ['PRIVATE'], ['unknown', '--help'], ['-h', '--help'], ['--help', 'decide'], [...review, '--help'],
    [...write, '--out=again'], write.slice(0, -2), write.with(4, '--from'), write.with(5, '--from'),
    write.with(5, ''), write.with(1, '--help'), write.with(2, '-p'), write.with(3, ' '),
    ['register', 'review', '--out', 'output', 'index', 'comparison'],
    ['decide', 'review', 'index', 'request', '--out=--help'], ['decide', ...write.slice(1), '--from', 'X'],
    review.slice(0, -1), [...review, '--out', 'dir'], [...review, '--from', ''], [...review, '--from', '--help'],
    [...review, '--from', 'X', '--from', 'Y'], [...review, '--profile=PRIVATE'], [...review, 'extra'],
  ]) rejected(invoke(args), 2);
});
