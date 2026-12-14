import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sha256 } from '../../src/kit/version.js';
import { prepare } from '../../src/trial/prepare.js';
import { record } from '../../src/trial/record.js';
import { openRun } from '../../src/trial/run.js';
import { lines } from '../review/helpers.js';

export function pairHistory() {
  const records = lines().slice(0, 27);
  const commission = {
    ...JSON.parse(records[10]), pos: 27, at: '2026-12-14T01:00:27Z', id: 'PAIR',
    reason: 'Compare two graphs with the same analyst.', maxTrials: 2,
    permitted: [{ trial: 'TA', output: 'graph' }, { trial: 'TB', output: 'graph' }],
  };
  return Buffer.from([...records, JSON.stringify(commission), ''].join('\n'));
}

export function exampleRequest() {
  return {
    format: 'chthonios-trial-request/1', corpus: 'orders', trial: 'A1', commission: 'PAIR',
    actor: 'analyst-a', at: '2026-12-14T01:00:28Z', reason: 'Assess impact using graph A.', intent: 'initial',
    inputs: [{ ref: { trial: 'TA', output: 'graph' }, path: 'graph.json', sha256: sha256('graph A') }],
    instructions: ['Cite the evidence.'], settings: { model: 'example' },
  };
}

export function exampleResult() {
  const { trial, actor, at, inputs, settings } = exampleRequest();
  return {
    format: 'chthonios-trial-result/1', trial, actor, startedAt: at, startReason: 'Read the graph.',
    finish: 'FA1-run', finishedAt: '2026-12-14T01:00:29Z', finishReason: 'Returned the impact assessment.',
    result: 'success', reporter: 'harness', taskSha256: null, settings,
    inputs: inputs.map(({ ref, sha256 }) => ({ ref, sha256 })), outputs: [{ name: 'answer', path: 'answer.json' }],
  };
}

export function setupTrial(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trial-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = name => path.join(root, name);
  const review = file('review.jsonl');
  const request = file('request.json');
  const files = file('material-a');
  const filesB = file('material-b');
  const returned = file('returned');
  const result = file('result.json');
  const a = exampleRequest();
  const b = {
    format: a.format, corpus: a.corpus, commission: a.commission, actor: a.actor,
    trial: 'B1', at: '2026-12-14T01:00:30Z', reason: 'Assess impact using graph B.', intent: 'variant',
    inputs: [{ ref: { trial: 'TB', output: 'graph' }, path: 'graph.json', sha256: sha256('graph B') }],
  };
  const actual = exampleResult();
  fs.writeFileSync(review, pairHistory());
  fs.writeFileSync(request, JSON.stringify(a));
  fs.writeFileSync(result, JSON.stringify(actual));
  for (const dir of [files, filesB, returned]) fs.mkdirSync(dir);
  fs.writeFileSync(path.join(files, 'graph.json'), 'graph A');
  fs.writeFileSync(path.join(filesB, 'graph.json'), 'graph B');
  fs.writeFileSync(path.join(returned, 'answer.json'), 'synthetic answer');
  return { root, review, request, files, out: file('prep-a'), filesB, returned, result, a, b, actual };
}

export async function preparedA(t, changes = {}) {
  const paths = setupTrial(t);
  const receipt = await prepare(paths);
  const actual = { ...paths.actual, taskSha256: receipt.taskSha256, ...changes };
  fs.writeFileSync(paths.result, JSON.stringify(actual));
  return {
    paths, actual, receipt, review: paths.review, preparation: paths.out, result: paths.result,
    files: paths.returned, out: paths.root + '/run-a',
  };
}

const at = pos => '2026-12-14T01:00:' + pos + 'Z';

export function observe(dir, trial, pos, value) {
  const observation = {
    kind: 'observation', id: 'obs-' + trial, pos, at: at(pos), actor: 'checker', goal: 'I1', trial,
    subject: trial, source: { trial, output: 'answer' }, reason: 'Review the impact assessment.',
    circumstances: 'Compare the answer with the supplied mapping.', measure: 'false-positives',
    value, unit: 'consumers', denominator: 2,
  };
  fs.appendFileSync(dir + '/review.jsonl', JSON.stringify(observation) + '\n');
}

async function follow(paths, previous, request, pos, changes) {
  const { trial } = request;
  const baseline = await openRun(previous);
  const review = previous + '/review.jsonl';
  const preparation = paths.root + '/prep-' + trial;
  fs.writeFileSync(paths.request, JSON.stringify(request));
  const receipt = await prepare({ review, request: paths.request, baseline, files: paths.filesB, out: preparation });
  const actual = {
    ...paths.actual, trial, startedAt: request.at, finish: 'F' + trial + '-run', finishedAt: at(pos + 1),
    settings: receipt.request.settings, taskSha256: receipt.taskSha256,
    inputs: receipt.request.inputs.map(({ ref, sha256 }) => ({ ref, sha256 })), ...changes,
  };
  fs.writeFileSync(paths.result, JSON.stringify(actual));
  fs.writeFileSync(paths.returned + '/answer.json', 'synthetic answer ' + trial);
  const out = paths.root + '/run-' + trial;
  await record({ review, preparation, result: paths.result, files: paths.returned, out });
  return out;
}

export async function completedPair(t, changes = {}) {
  const first = await preparedA(t, changes.a);
  const { paths, out: a } = first;
  await record(first);
  observe(a, 'A1', 30, 1);
  const b = await follow(paths, a, { ...paths.b, at: at(31) }, 31, changes.b);
  observe(b, 'B1', 33, 0);
  return { paths, a, b };
}

export async function completedRepeat({ paths, b }, changes = {}) {
  const { execution } = await openRun(b);
  const commission = { ...execution.receipt.check.commission, id: 'AGAIN', pos: 34, at: at(34) };
  fs.appendFileSync(b + '/review.jsonl', JSON.stringify(commission) + '\n');
  const request = { ...paths.b, trial: 'B2', commission: 'AGAIN', at: at(35), intent: 'repeat' };
  delete request.inputs;
  return follow(paths, b, request, 35, changes);
}
