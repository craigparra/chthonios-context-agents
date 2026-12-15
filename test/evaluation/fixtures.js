import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openStudy } from '../../src/benchmark/study.js';
import { sha256 } from '../../src/kit/version.js';
import { measureOf } from '../../src/scorecard/protocol.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes, readJson } from '../../src/trial/storage.js';
import { example, inProcess } from '../benchmark/example.js';
import { fixture } from '../benchmark/fixtures.js';
import { impactDefinition } from '../scorecard/fixtures.js';

const at = '2026-12-15T02:30:00Z';
const rubric = 'Did the answer name every reader?';
const measure = measureOf({ kind: 'judgement', rubric });
const evidenceAgent = 'evidence-agent';
const referenceAgent = 'reference-agent';
const incidents = ['split-1', 'split-2'];
const variants = ['original', 'damaged', 'equivalent'];

function benchmarkData(contracts) {
  const data = fixture();
  const [header, ...records] = data.bytes.toString().trimEnd().split('\n').map(line => JSON.parse(line));
  for (const id of [
    'evaluation-coordinator', 'curator', 'performer', evidenceAgent, referenceAgent, 'applier',
    'control-checker', 'judge-A', 'judge-B', 'incident-observer', 'downstream-observer',
  ]) header.participants.push({ id, name: id, type: 'agent', reviewer: 'reviewer' });
  for (const { graph } of contracts) {
    header.sources.push({ id: graph.source, revision: '1', description: 'Renewal contract and field mapping.' });
  }
  for (const id of incidents) {
    header.sources.push({ id: id + '-report', revision: '1', description: 'Report of a field split across messages.' });
  }
  data.bytes = Buffer.concat([header, ...records].map(jsonBytes));
  return data;
}

function observations(trial, readers, complete, graph) {
  const facts = ['mapping-' + trial, 'list-' + trial];
  const reference = 'overall-' + trial;
  const rubricReferences = [{ measure, observation: 'completeness-' + trial }];
  const source = { trial, output: 'answer' };
  const entries = [
    {
      id: facts[0], source: graph, actor: evidenceAgent, measure: 'mapped-readers', value: 'Broker, Archive',
      unit: 'names', reason: 'Broker reads orderNumber and Archive reads its copy.',
    },
    {
      id: facts[1], source, actor: evidenceAgent, measure: 'submitted-readers', value: readers.join(', '),
      unit: 'names', reason: 'Read the consumer names in the submitted answer.',
    },
    ...[reference, rubricReferences[0].observation].map((id, i) => ({
      id, actor: referenceAgent, source, supports: facts, value: complete, unit: 'decision',
      measure: 'evaluation/1/reference' + (i ? '/' + measure.split('/')[1] : ''),
      reason: complete ? 'Both mapped readers are named.' : 'Archive is absent from the list.',
    })),
  ].map(entry => ({
    kind: 'observation', subject: trial, trial, goal: 'I1',
    circumstances: 'Inspect the supplied mapping and consumer list.', ...entry,
  }));
  return { entries, answer: { trial, evidenceAgent, referenceAgent, reference, rubricReferences, facts } };
}

async function construct({ file, invoke, data, index, append, context }, previous, { suffix, graph }) {
  const write = (name, value) => fs.writeFileSync(file(name), jsonBytes(value));
  const folder = 'renewals' + suffix;
  const contract = suffix ? { contract: folder } : {};
  const mapping = jsonBytes({ ...contract, Broker: 'forwards orderNumber as invoiceKey', Archive: 'reads invoiceKey' });
  const shared = context ?? data.files.get('billing').get('context.md');
  fs.mkdirSync(file(folder));
  fs.writeFileSync(file(folder + '/graph.json'), mapping);
  fs.writeFileSync(file(folder + '/context.md'), shared);
  const inputs = [
    { ref: graph, path: 'graph.json', sha256: sha256(mapping) },
    { ref: { source: 'common-context' }, path: 'context.md', sha256: sha256(shared) },
  ];
  const set = {
    id: 'renewal-readers' + suffix, family: 'renewals', partition: 'held-out', scenario: 'indirect',
    defect: 'Omitted indirect reader', change: 'Remove Archive from the consumer list.',
    consequence: 'The change could break the archive feed.', equivalence: 'Consumer order has no significance.',
    curator: 'curator', commission: 'commission-renewals' + suffix, unseenReason: 'The renewal contract is new to this review.',
    inputs: [{ ref: { ...graph }, scope: 'case' }, { ref: inputs[1].ref, scope: 'shared' }],
  };
  const until = '2026-12-16T00:00:00Z';
  const grant = 'grant-renewals' + suffix;
  let history = append(previous, 'construction' + suffix + '.jsonl', [
    {
      kind: 'grant', id: grant, actor: 'board', goal: 'I1', recipient: set.curator,
      actions: ['commission'], from: at, until, maxTrials: 3, mayDelegate: false,
      reason: 'Authorise three independent executions for the renewal contract.',
    },
    {
      kind: 'commission', id: set.commission, grant, actor: set.curator, goal: 'I1',
      recipient: 'performer', task: 'Identify consumers affected by changing orderNumber.', requested: 'answer',
      permitted: inputs.map(input => input.ref), until, maxTrials: 3, reason: 'Check the renewal contract.',
    },
  ]);
  const answers = [['Broker', 'Archive'], ['Broker'], ['Archive', 'Broker']];
  for (const [i, readers] of answers.entries()) {
    const trial = 'control-' + (i + 1) + suffix;
    const actor = 'performer';
    const prep = 'prep-' + trial;
    const returned = 'returned-' + trial;
    const run = 'run-' + trial;
    const settings = data.design.baseline.settings;
    write(trial + '.json', {
      format: 'chthonios-trial-request/1', corpus: 'impact', trial, commission: set.commission, actor, at,
      reason: 'Examine the renewal contract.', intent: 'initial', inputs, settings,
      instructions: ['List the readers identified by the supplied mapping.'],
    });
    await invoke(['trial', 'prepare', history, trial + '.json', '--files', folder, '--out', prep]);
    fs.mkdirSync(file(returned));
    write(returned + '/answer.json', { ...contract, readers });
    write('result-' + trial + '.json', {
      format: 'chthonios-trial-result/1', trial, actor, startedAt: at, startReason: 'Read the contract.',
      finish: 'finish-' + trial, finishedAt: at, finishReason: 'Return the list.', result: 'success',
      reporter: 'synthetic-harness', settings, taskSha256: sha256(fs.readFileSync(file(prep + '/work/task.json'))),
      inputs: inputs.map(({ ref, sha256 }) => ({ ref, sha256 })), outputs: [{ name: 'answer', path: 'answer.json' }],
    });
    await invoke(['trial', 'record', history, prep, 'result-' + trial + '.json', '--files', returned, '--out', run]);
    index.runs.push(run);
    const { entries, answer } = observations(trial, readers, i !== 1, graph);
    set[variants[i]] = answer;
    history = append(run + '/review.jsonl', 'checked-' + trial + '.jsonl', entries);
  }
  return { set, history };
}

export async function scenario(t, options = {}) {
  const root = options.root ?? fs.mkdtempSync(path.join(os.tmpdir(), 'evaluation-'));
  if (!options.root) t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = name => path.join(root, name);
  const invoke = options.invoke ?? inProcess(root);
  // All sources must exist before the benchmark seals its first prefix.
  const contracts = Array.from({ length: options.count ?? 1 }, (_, index) => {
    const suffix = index ? '-' + (index + 1) : '';
    return { suffix, graph: { source: 'renewals-graph' + suffix } };
  });
  const data = benchmarkData(contracts);
  options.changeBenchmark?.(data);
  let history = 'downstream.jsonl';
  if (options.begin) history = await options.begin(root, invoke, data);
  else await example(root, invoke, data);
  const index = { format: 'chthonios-evaluation-materials/1', cards: [], runs: [], priors: [] };
  function append(current, next, entries) {
    const bytes = fs.readFileSync(file(current));
    let { pos } = JSON.parse(bytes.toString().trimEnd().split('\n').at(-1));
    fs.writeFileSync(file(next), Buffer.concat([bytes, ...entries.map(entry => jsonBytes({ pos: ++pos, at, ...entry }))]));
    return next;
  }
  const { historical, context } = options;
  const sets = [];
  if (!historical) {
    for (const contract of contracts) {
      const built = await construct({ file, invoke, data, index, append, context }, history, contract);
      sets.push(built.set);
      history = built.history;
    }
  }
  const review = append(history, 'evaluation-review.jsonl', incidents.map(incident => ({
    kind: 'observation', id: 'observed-' + incident, actor: 'incident-observer', goal: 'I1', subject: 'I1',
    source: { source: incident + '-report' }, measure: 'evaluation/1/provenance', unit: 'use', value: 'operational',
    circumstances: 'During migration a reader combined two messages.', reason: 'The incident report records operational use.',
  })));
  const paths = {
    review: file(review), study: file('study'), design: file('evaluation-design.json'), materials: file('materials.json'),
    out: file('audit'), evidence: file('evidence.json'),
  };
  const snapshot = await historyOf(fs.readFileSync(paths.review));
  const study = await openStudy(snapshot, paths.study);
  const alternativeDigests = [];
  if (!historical) {
    const base = impactDefinition({ corpus: 'impact', author: 'assessor', family: 'false-positives-only', at });
    const judgement = {
      ...base, family: 'completeness', criteria: [{
        key: 'complete', question: rubric, guidance: 'Check the names against the mapping.',
        reason: 'Missing a reader risks a migration failure.', required: true,
        test: { kind: 'judgement', rubric, unit: 'decision', target: true },
      }],
    };
    for (const declaration of [base, judgement]) {
      const name = declaration.family;
      fs.writeFileSync(file(name + '.json'), jsonBytes(declaration));
      await invoke(['scorecard', 'define', review, name + '.json', '--out', name]);
      index.cards.push(name);
      alternativeDigests.push(readJson(file(name + '/card.json')).digest);
    }
  }
  const design = {
    format: 'chthonios-evaluation-design/1', id: 'E25', corpus: 'impact', goal: 'I1',
    coordinator: 'evaluation-coordinator', applyingAgent: 'applier', at: '2026-12-15T03:00:00Z',
    closesAt: '2026-12-15T04:00:00Z', question: 'Which checks detect a missed indirect reader?',
    beneficiary: 'Architects', circumstances: 'A change to orderNumber requires a migration plan.',
    contraryResult: 'A passing analysis omits a reader.', limitations: 'The sample covers few contract families.',
    studyDigest: study.digest, alternativeDigests, seed: 'dec-15',
    scenarios: [
      { id: 'direct', reason: 'A reader can use the changed field directly.' },
      { id: 'indirect', reason: 'A reader may rely on a forwarded copy.' },
      { id: 'uncertain', reason: 'The mapping may be incomplete.' },
      { id: 'split', reason: 'A reader may need two messages to assemble a field.' },
    ],
    cases: study.design.cases.map(({ id, reason }) => ({ caseId: id, scenario: id === 'billing' ? 'direct' : id, reason })),
    encounters: incidents.map(incident => ({
      incident, family: 'combined-messages', observation: 'observed-' + incident, scenario: 'split',
      reason: 'Two messages supplied parts of the same field.',
    })),
    sets,
    checkers: historical ? [] : [{
      actor: 'control-checker', instructions: 'Count spurious and missed readers against the supplied mapping.',
      measurements: ['false-positives', 'missed-readers'].map(measure => ({ measure, unit: 'consumers' })),
    }],
    rubrics: historical ? [] : [{ measure, unit: 'decision', judges: [{ actor: 'judge-A' }, { actor: 'judge-B' }] }],
  };
  fs.writeFileSync(paths.design, jsonBytes(design));
  fs.writeFileSync(paths.materials, jsonBytes(index));
  return { root, file, snapshot, study, design, index, paths };
}
