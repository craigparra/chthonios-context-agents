import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { prepare } from '../../src/benchmark/prepare.js';
import { review } from '../../src/benchmark/review.js';
import { define } from '../../src/benchmark/study.js';
import { sha256 } from '../../src/kit/version.js';
import { assess } from '../../src/scorecard/assess.js';
import { define as defineCard } from '../../src/scorecard/card.js';
import { prepare as prepareTrial } from '../../src/trial/prepare.js';
import { record } from '../../src/trial/record.js';
import { jsonBytes } from '../../src/trial/storage.js';
import { impactRequest } from '../scorecard/fixtures.js';
import { fixture } from './fixtures.js';

// Exercise the same sequence without starting a process per operation in unit tests.
export function inProcess(root) {
  const resolve = name => name && path.join(root, name);
  return async ([command, action, history, second, ...args]) => {
    const string = { type: 'string' };
    const { values, positionals: [third] } = parseArgs({
      args, allowPositionals: true, options: { out: string, files: string, run: string, at: string },
    });
    const options = { review: resolve(history), out: resolve(values.out), files: resolve(values.files) };
    const target = resolve(second);
    if (command === 'scorecard') {
      if (action === 'define') return defineCard({ ...options, definition: target });
      return assess({ ...options, card: target, request: resolve(third), run: resolve(values.run) });
    }
    if (command === 'trial') {
      if (action === 'prepare') return prepareTrial({ ...options, request: target });
      return record({ ...options, preparation: target, result: resolve(third) });
    }
    if (action === 'define') return define({ ...options, card: target, design: resolve(third) });
    if (action === 'prepare') return prepare({ ...options, study: target, number: Number(third), at: values.at });
    return review({ ...options, study: target, evidence: resolve(third) });
  };
}

// Synthetic harness responses, including a false positive, an empty list and a timeout.
function response({ configuration, caseId, repetition }) {
  if (caseId === 'billing') {
    if (configuration === 'new') return ['Billing'];
    return repetition === 1 ? ['Billing', 'Volume Metrics'] : [];
  }
  if (caseId === 'indirect') {
    if (configuration === 'base' && repetition === 1) return ['Distributor'];
    return ['Distributor', 'Ledger'];
  }
  if (configuration === 'base') return ['Search'];
  return repetition === 1 ? ['Archive', 'Search'] : null;
}

// Private checker observations come from the retained output, never from the desired pair result.
function check(caseId, trial, { readers }) {
  const expected = { billing: ['Billing'], indirect: ['Distributor', 'Ledger'], uncertain: ['Search'] }[caseId];
  const counts = [
    ['false-positives', readers.filter(reader => !expected.includes(reader)).length],
    ['missed-readers', expected.filter(reader => !readers.includes(reader)).length],
  ];
  return counts.map(([measure, value]) => ({
    id: measure + '-' + trial, kind: 'observation', subject: trial, trial, actor: 'checker', goal: 'I1',
    source: { trial, output: 'answer' }, reason: 'Compare the reported readers with the synthetic mapping.',
    circumstances: 'Check both consumers of the ' + caseId + ' mapping.', measure, value, unit: 'consumers', denominator: 2,
  }));
}

export async function example(root, invoke, fixtureData = fixture()) {
  const file = name => path.join(root, name);
  const read = name => fs.readFileSync(file(name));
  const write = (name, value) => fs.writeFileSync(file(name), jsonBytes(value));
  const { bytes, design, definition, files } = fixtureData;
  definition.expectation = { goal: 'I1', output: 'answer', test: definition.criteria[1].test };
  fs.writeFileSync(file('review.jsonl'), bytes);
  write('definition.json', definition);
  write('design.json', design);
  for (const [id, material] of files) {
    fs.mkdirSync(file(id));
    for (const [name, data] of material) fs.writeFileSync(file(id + '/' + name), data);
  }
  await invoke(['scorecard', 'define', 'review.jsonl', 'definition.json', '--out', 'card']);
  await invoke(['benchmark', 'define', 'review.jsonl', 'card', 'design.json', '--out', 'study']);

  const index = { format: 'chthonios-benchmark-evidence/1', runs: [], assessments: [] };
  let history = 'study/review.jsonl';
  let at = design.at;
  function append(name, entries) {
    const current = read(history);
    let { pos } = JSON.parse(current.toString().trimEnd().split('\n').at(-1));
    const records = entries.map(entry => jsonBytes({ pos: ++pos, at, ...entry }));
    fs.writeFileSync(file(name), Buffer.concat([current, ...records]));
    history = name;
    return pos;
  }
  function currentReport() {
    write('evidence.json', index);
    return invoke(['benchmark', 'review', history, 'study', 'evidence.json']);
  }

  async function capture(label, request, readers) {
    const { trial, actor, settings } = request;
    const prep = 'prep-' + label;
    const returned = 'returned-' + label;
    const declaration = 'result-' + label + '.json';
    const run = 'run-' + label;
    const work = name => read(prep + '/work/' + name);
    fs.mkdirSync(file(returned));
    if (readers) write(returned + '/answer.json', { readers });
    write(declaration, {
      format: 'chthonios-trial-result/1', trial, actor, startedAt: at, startReason: 'Check field dependencies.',
      finish: 'finish-' + trial, finishedAt: at, finishReason: readers ? 'Return the readers.' : 'Timed out.',
      result: readers ? 'success' : 'failure', reporter: 'synthetic-harness', settings,
      taskSha256: sha256(work('task.json')),
      inputs: request.inputs.map(({ ref, path }) => ({ ref, sha256: sha256(work('inputs/' + path)) })),
      outputs: readers ? [{ name: 'answer', path: 'answer.json' }] : [],
    });
    await invoke(['trial', 'record', history, prep, declaration, '--files', returned, '--out', run]);
    history = run + '/review.jsonl';
    return run;
  }

  const initial = await currentReport();
  let afterOne, afterFailure;
  for (const slot of initial.slots) {
    const { number, request, caseId, trial } = slot;
    at = '2026-12-15T01:' + String(number).padStart(2, '0') + ':00Z';
    await invoke(['benchmark', 'prepare', history, 'study', String(number), '--at', at,
      '--files', caseId, '--out', 'prep-' + number]);
    const readers = response(slot);
    const run = await capture(number, request, readers);
    index.runs.push(run);
    if (readers === null) {
      afterFailure = await currentReport();
      continue;
    }
    const answer = JSON.parse(read(run + '/outputs/answer.json'));
    const through = append('checked-' + number + '.jsonl', check(caseId, trial, answer));
    const assessment = 'assessment-' + number;
    const declaration = 'request-' + number + '.json';
    write(declaration, impactRequest({ trial, through, at, actor: design.assessor, id: assessment }));
    await invoke(['scorecard', 'assess', history, 'card', declaration, '--run', run, '--out', assessment]);
    index.assessments.push(assessment);
    history = assessment + '/review.jsonl';
    if (number === 1) afterOne = await currentReport();
  }
  const complete = await currentReport();

  // The architect uses the passing indirect analysis but omits Ledger from the change plan.
  const producer = complete.slots.find(slot => slot.caseId === 'indirect' && slot.primary?.summary === 'met');
  const [{ ref, sha256: digest }] = producer.outputs;
  at = '2026-12-15T02:00:00Z';
  const commission = 'commission-architect';
  const trial = 'change-plan';
  append('commissioned.jsonl', [{
    kind: 'commission', id: commission, actor: 'coordinator', recipient: 'architect', goal: 'I1', grant: 'G1',
    reason: 'Plan the consumer change.', task: 'Identify all readers to migrate.', permitted: [ref],
    requested: 'answer', maxTrials: 1, until: '2026-12-16T00:00:00Z',
  }]);
  const request = {
    format: 'chthonios-trial-request/1', corpus: design.corpus, trial, commission, actor: 'architect', at,
    reason: 'Use the supplied assessment.', intent: 'initial', inputs: [{ ref, sha256: digest, path: 'answer.json' }],
    instructions: ['Name the readers in the change plan.'], settings: { agent: 'architect-harness' },
  };
  write('architect.json', request);
  await invoke(['trial', 'prepare', history, 'architect.json', '--files', 'run-' + producer.number + '/outputs',
    '--out', 'prep-architect']);
  const run = await capture('architect', request, ['Distributor']);
  const answer = JSON.parse(read(run + '/outputs/answer.json'));
  append('downstream.jsonl', check('indirect', trial, answer));
  const downstream = await currentReport();
  return { initial, afterOne, afterFailure, complete, downstream };
}
