import fs from 'node:fs';
import path from 'node:path';
import { define } from '../../src/benchmark/study.js';
import { sha256 } from '../../src/kit/version.js';
import { assess } from '../../src/scorecard/assess.js';
import { define as defineCard } from '../../src/scorecard/card.js';
import { historyOf } from '../../src/trial/history.js';
import { record } from '../../src/trial/record.js';
import { jsonBytes } from '../../src/trial/storage.js';
import { impactDefinition, impactRequest, setupScorecard } from '../scorecard/fixtures.js';

export function fixture() {
  const graphs = new Map([
    ['billing', { Billing: 'reads orderNumber', 'Volume Metrics': 'subscribes without reading orderNumber' }],
    ['indirect', { Distributor: 'copies orderNumber into invoiceKey', Ledger: 'reads invoiceKey' }],
    ['uncertain', { Archive: 'orderNumber mapping unavailable', Search: 'reads orderNumber' }],
  ]);
  const context = Buffer.from('The proposed change affects orderNumber. Cite the supplied mapping.\n');
  const sources = [{ id: 'common-context', revision: '1', description: 'Shared change context.' }];
  const files = new Map();
  const cases = [...graphs].map(([id, graph]) => {
    const graphBytes = jsonBytes(graph);
    const source = id + '-graph';
    sources.push({ id: source, revision: '1', description: 'Synthetic dependency graph for ' + id + '.' });
    files.set(id, new Map([['graph.json', graphBytes], ['context.md', context]]));
    return {
      id, family: id, partition: id === 'billing' ? 'development' : 'held-out',
      reason: 'Represent the ' + id + ' mapping scenario.',
      commission: 'commission-' + id,
      inputs: [
        { ref: { source }, path: 'graph.json', sha256: sha256(graphBytes), scope: 'case' },
        { ref: { source: 'common-context' }, path: 'context.md', sha256: sha256(context), scope: 'shared' },
      ],
    };
  });
  const header = {
    format: 'chthonios-review/1', corpus: 'impact', panel: 'board',
    participants: [
      { id: 'board', type: 'organisation', name: 'Architecture Board', reviewer: 'reviewer' },
      { id: 'reviewer', type: 'person', name: 'Board Reviewer', reviewer: null },
      ...['coordinator', 'analyst', 'assessor', 'checker', 'architect'].map(id => ({
        id, type: 'agent', name: id, reviewer: 'reviewer',
      })),
    ],
    sources,
  };
  const from = '2026-12-15T00:00:00Z';
  const until = '2026-12-16T00:00:00Z';
  const goal = {
    key: 'impact', effect: 'Identify consumers affected by changing orderNumber.',
    beneficiary: 'Architects', scope: 'Synthetic order façade mappings',
    constraints: ['Cite evidence from the supplied mapping.'],
  };
  const records = [
    {
      id: 'D1', kind: 'directive', actor: 'board', reason: 'Set the intended architecture outcome.',
      ...goal, key: 'change-failures', priorities: ['Avoid integration failures.'],
      budget: 'One review window', guidance: 'Distinguish field use from subscription.',
    },
    {
      id: 'G1', kind: 'grant', actor: 'board', reason: 'Delegate commissioning and goal management.',
      goal: 'D1', recipient: 'coordinator', actions: ['manage-goals', 'commission'],
      maxTrials: 12, mayDelegate: false, from, until,
    },
    {
      id: 'I1', kind: 'goal', actor: 'coordinator', reason: 'Set the consumer impact goal.', ...goal,
      parent: 'D1', owner: 'coordinator', grant: 'G1',
      signal: 'An analyst identifies affected and unaffected consumers and explains uncertainty.',
    },
    ...cases.map(item => ({
      id: item.commission, kind: 'commission', actor: 'coordinator', goal: 'I1', grant: 'G1',
      reason: item.reason, recipient: 'analyst', requested: 'answer', maxTrials: 4, until,
      task: 'Identify consumers affected by changing orderNumber.',
      permitted: item.inputs.map(input => input.ref),
    })),
  ];
  const at = '2026-12-15T01:00:00Z';
  const bytes = Buffer.concat([
    jsonBytes(header), ...records.map((record, index) => jsonBytes({ pos: index + 1, at, ...record })),
  ]);
  const design = {
    format: 'chthonios-benchmark-design/1', id: 'B24', corpus: 'impact', goal: 'I1',
    author: 'coordinator', at, hypothesis: 'The revised skill improves consumer impact analysis.',
    beneficiary: 'Architects', circumstances: 'An analyst uses a supplied dependency graph.',
    counterexample: 'The revised skill misses readers the baseline finds.', assessor: 'assessor', cases,
    baseline: {
      id: 'base', instructions: ['Report affected consumers and unresolved dependencies.'],
      settings: {
        agent: 'analyst-harness', agentVersion: '1', provider: 'synthetic', model: 'test-model',
        modelRevision: 'test-model-2026-12-15', reasoningLevel: 'medium', persona: { applicable: false },
        seed: 44, sampling: { temperature: 0 }, kit: ['research-0123456789ab'], tools: [], environment: [],
      },
    },
    candidates: [{ id: 'new', settings: { kit: ['research-abcdef012345'] } }],
    repetitions: 2, scheduleSeed: 'dec-15',
  };
  const definition = impactDefinition({ corpus: 'impact', author: 'assessor', at }, true);
  return { bytes, design, definition, files };
}

export async function unregistered(t, {
  changeReview, finalLF = true, changeDesign, changeDefinition,
} = {}) {
  const { bytes: original, design, definition, files } = fixture();
  const records = original.toString('utf8').trimEnd().split('\n').map(line => JSON.parse(line));
  changeReview?.(records);
  changeDesign?.(design);
  changeDefinition?.(definition);
  const normalized = Buffer.concat(records.map(jsonBytes));
  const bytes = finalLF ? normalized : normalized.subarray(0, -1);
  const setup = setupScorecard(t, { bytes, definition });
  const card = await defineCard({ review: setup.review, definition: setup.definition, out: setup.out });
  const paths = {
    review: setup.review, card: setup.out,
    design: setup.file('design.json'), out: setup.file('study'),
  };
  fs.writeFileSync(paths.design, jsonBytes(design));
  return { bytes, design, definition, files, root: setup.root, file: setup.file, paths, card };
}

export async function registered(t, changes = {}) {
  const prepared = await unregistered(t, changes);
  const study = await define(prepared.paths);
  const review = path.join(prepared.paths.out, 'review.jsonl');
  const snapshot = await historyOf(fs.readFileSync(review));
  return { ...prepared, study, review, snapshot };
}

export function caseFiles(benchmark, caseId) {
  const dir = benchmark.file('material-' + caseId);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, bytes] of benchmark.files.get(caseId)) fs.writeFileSync(path.join(dir, name), bytes);
  return dir;
}

export async function captureAttempt(benchmark, options, receipt, changes = {}) {
  const { request, taskSha256 } = receipt;
  const { trial, actor, settings, inputs } = request;
  const { file } = benchmark;
  const returned = file('returned-' + trial);
  const declaration = file('result-' + trial + '.json');
  const out = file('run-' + trial);
  fs.mkdirSync(returned);
  fs.writeFileSync(path.join(returned, 'answer.json'), jsonBytes({ analysis: 'Synthetic answer.' }));
  fs.writeFileSync(declaration, jsonBytes({
    format: 'chthonios-trial-result/1', trial, actor, startedAt: request.at, startReason: 'Read the assigned mapping.',
    finish: 'finish-' + trial, finishedAt: request.at, finishReason: 'Return the attempted analysis.',
    result: 'success', reporter: 'synthetic-harness', taskSha256, settings,
    inputs: inputs.map(({ ref, sha256 }) => ({ ref, sha256 })),
    outputs: [{ name: 'answer', path: 'answer.json' }], ...changes,
  }));
  const execution = await record({
    review: options.review, preparation: options.out, result: declaration, files: returned, out,
  });
  return { out, execution, review: path.join(out, 'review.jsonl') };
}

export async function assessAttempt(benchmark, review, trial, {
  card = benchmark.paths.card, run, id = 'assessment-' + trial, ...changes
} = {}) {
  const { history, prefix } = await historyOf(fs.readFileSync(review));
  const request = benchmark.file(id + '-request.json');
  const dir = benchmark.file(id);
  fs.writeFileSync(request, jsonBytes(impactRequest({
    trial, id, actor: benchmark.design.assessor, at: history.cutoff.at, through: prefix.pos, ...changes,
  })));
  const assessment = await assess({ review, card, request, run, out: dir });
  return { dir, assessment, review: path.join(dir, 'review.jsonl') };
}

export function writeEvidence(benchmark, name, runs = [], assessments = []) {
  const file = benchmark.file(name + '.json');
  const relative = dir => path.relative(path.dirname(file), dir);
  fs.writeFileSync(file, jsonBytes({
    format: 'chthonios-benchmark-evidence/1', runs: runs.map(relative), assessments: assessments.map(relative),
  }));
  return file;
}

export async function extendReview(benchmark, review, name, entries) {
  const { bytes, history } = await historyOf(fs.readFileSync(review));
  const { at, pos } = history.cutoff;
  const successor = benchmark.file(name + '.jsonl');
  fs.writeFileSync(successor, Buffer.concat([bytes, ...entries.map((entry, index) =>
    jsonBytes({ at, pos: pos + index + 1, reason: 'Record synthetic benchmark evidence.', ...entry }))]));
  return successor;
}

export function observeAttempt(benchmark, run, values = [0, 0]) {
  const trial = run.execution.start.id;
  return extendReview(benchmark, run.review, 'checked-' + trial, values.map((value, index) => {
    const measure = ['false-positives', 'missed-readers'][index];
    return {
      kind: 'observation', id: measure + '-' + trial, actor: 'checker', goal: 'I1', subject: trial,
      source: { trial, output: 'answer' }, circumstances: 'Check the named readers against the mapping.',
      measure, value, unit: 'consumers', denominator: 1,
    };
  }));
}
