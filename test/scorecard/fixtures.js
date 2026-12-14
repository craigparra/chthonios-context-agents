import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assess } from '../../src/scorecard/assess.js';
import { define } from '../../src/scorecard/card.js';
import { replay } from '../../src/scorecard/replay.js';
import { historyOf } from '../../src/trial/history.js';
import { lines } from '../review/helpers.js';
import { completedPair } from '../trial/fixtures.js';

export function exampleDefinition(changes = {}) {
  return {
    format: 'chthonios-scorecard-definition/1',
    family: 'subscription-coverage', corpus: 'orders', goal: 'S1', author: 'reviewer',
    at: '2026-12-14T01:00:28Z', reason: 'Translate the coverage signal into a requirement.',
    criteria: [{
      key: 'coverage', question: 'Were all subscribers identified?',
      guidance: 'Every subscriber appears in the graph.', reason: 'Check the original signal.',
      required: true, test: { kind: 'proportion', measure: 'subscriptions-found', unit: 'subscriptions', op: 'min', target: 1 },
    }],
    ...changes,
  };
}

export function exampleRequest(changes = {}) {
  return {
    format: 'chthonios-scorecard-request/1', trial: 'TA', through: 9, id: 'coverage-finding',
    actor: 'reviewer', at: '2026-12-14T01:00:29Z', reason: 'Check the graph.',
    uncertainty: 'Only the supplied mapping was checked.', proposal: 'Check a second mapping.',
    ...changes,
  };
}

export function setupScorecard(t, {
  bytes = Buffer.from(lines().join('\n') + '\n'), definition = exampleDefinition(),
} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scorecard-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = name => path.join(root, name);
  const review = file('review.jsonl');
  const declaration = file('definition.json');
  fs.writeFileSync(review, bytes);
  fs.writeFileSync(declaration, JSON.stringify(definition));
  return { root, file, review, definition: declaration, out: file('card') };
}

export function exampleObservation(id, changes = {}) {
  return {
    id, kind: 'observation', actor: 'checker', reason: 'Check the graph against the supplied mapping.',
    goal: 'S1', subject: 'TA', source: { source: 'order-intake' }, measure: 'missed-subscribers',
    circumstances: 'The two order subscriptions were inspected.', value: 0, unit: 'subscriptions',
    denominator: 2, ...changes,
  };
}

export function reviewWithObservations(...observations) {
  const review = lines();
  const last = JSON.parse(review.at(-1));
  const entries = observations.map((observation, index) =>
    JSON.stringify({ pos: last.pos + index + 1, at: last.at, ...observation }));
  return Buffer.from([...review, ...entries].join('\n') + '\n');
}

export function impactDefinition(changes = {}, includeMissedReaders = false) {
  const criteria = [
    {
      key: 'false-positives', question: 'Does the answer flag consumers that ignore the field?',
      guidance: 'Identify the affected consumers.', reason: 'Avoid overstating the impact.',
      required: true, test: { kind: 'value', measure: 'false-positives', unit: 'consumers', op: 'eq', target: 0, exposure: true },
    },
  ];
  if (includeMissedReaders) {
    criteria.push({
      key: 'missed-readers', question: 'Does the answer miss any actual readers?',
      guidance: 'Identify the affected consumers.', reason: 'Check for omissions, including empty answers.',
      required: true, test: { kind: 'value', measure: 'missed-readers', unit: 'consumers', op: 'eq', target: 0, exposure: true },
    });
  }
  return exampleDefinition({
    family: 'consumer-impact', goal: 'I1', author: 'integration', at: '2026-12-14T01:00:33Z',
    reason: 'Check the impact assessment against the mapping.', criteria, ...changes,
  });
}

export function impactRequest(changes = {}) {
  return exampleRequest({
    trial: 'B1', through: 33, id: 'first-impact-finding', actor: 'analyst-b',
    at: '2026-12-14T01:00:34Z', reason: 'Assess the answer against the impact requirements.',
    uncertainty: 'The mapping covers two consumers.', proposal: 'Check actual readers independently.',
    ...changes,
  });
}

export function impactObservation(id, changes = {}) {
  return {
    kind: 'observation', id, pos: 36, at: '2026-12-14T01:00:36Z', actor: 'checker',
    goal: 'I1', trial: 'B1', subject: 'B1', source: { trial: 'B1', output: 'answer' },
    reason: 'Compare the named consumers to the mapping.', circumstances: 'Billing is the only reader.',
    measure: 'missed-readers', value: 0, unit: 'consumers', denominator: 1, ...changes,
  };
}

export function appendReview(bytes, ...entries) {
  const separator = bytes.at(-1) === 10 ? '' : '\n';
  const suffix = entries.map(entry => JSON.stringify(entry) + '\n').join('');
  return Buffer.concat([bytes, Buffer.from(separator + suffix)]);
}

export async function assessmentPair(t, { definitions = {}, executions } = {}) {
  const pair = await completedPair(t, executions);
  const file = name => path.join(pair.paths.root, name);
  async function defineAt(review, definition, name, from) {
    const declaration = file(name + '-definition.json');
    const out = file(name);
    fs.writeFileSync(declaration, JSON.stringify(definition));
    const card = await define({ review, definition: declaration, from, out });
    return { card, cardDir: out };
  }
  async function assessAt(review, card, request, name, run) {
    const declaration = file(name + '-request.json');
    const out = file(name);
    fs.writeFileSync(declaration, JSON.stringify(request));
    const assessment = await assess({ review, card, request: declaration, run, out });
    return { assessment, dir: out, review: path.join(out, 'review.jsonl') };
  }

  const original = path.join(pair.b, 'review.jsonl');
  const { card: card1, cardDir: card1Dir } = await defineAt(original, impactDefinition(definitions.first), 'card-1');
  const first = await assessAt(original, card1Dir, impactRequest(), 'first', pair.b);
  const secondDefinition = impactDefinition({
    at: '2026-12-14T01:00:34Z', reason: 'Check for missed readers as well as false positives.', ...definitions.second,
  }, true);
  const { card: card2, cardDir: card2Dir } = await defineAt(first.review, secondDefinition, 'card-2', card1Dir);
  const request2 = impactRequest({ id: 'second-impact-finding', at: '2026-12-14T01:00:35Z' });
  const second = await assessAt(first.review, card2Dir, request2, 'second', pair.b);
  return { ...pair, file, original, defineAt, assessAt, card1, card1Dir, card2, card2Dir, first, second };
}

export const graphExpectation = {
  output: 'graph', goal: 'I1', when: { measure: 'full-mapping', unit: 'boolean' },
  test: { kind: 'value', measure: 'false-positives', unit: 'consumers', op: 'eq', target: 0, exposure: true },
};

export async function predictionHistory(t, expectation = graphExpectation) {
  const records = lines().slice(0, 10).map(line => JSON.parse(line));
  const outputRecords = records.splice(-2);
  outputRecords[0].outputs.push('alternate', 'unused');
  let pos = records.at(-1).pos;
  let at = records.at(-1).at;
  let entries = [];
  const add = record => entries.push({ pos: ++pos, at, reason: 'Record the synthetic consumer trial.', ...record });
  const ref = (trial, output = 'answer') => ({ trial, output });
  const graph = ref('TA', 'graph');
  const start = (id, inputs, { goal = 'I1', permitted = inputs ?? [graph] } = {}) => {
    const commission = 'commission-' + id;
    add({ id: commission, kind: 'commission', actor: 'secretariat', goal, grant: 'G1',
      recipient: 'analyst-a', task: 'Check the order mapping.', permitted, requested: 'answer',
      maxTrials: 1, until: '2026-12-15T00:00:00Z' });
    add({ id, kind: 'start', actor: 'analyst-a', commission, inputs });
  };
  const finish = (trial, output = 'answer') => add({ id: 'finish-' + trial, kind: 'finish',
    actor: 'analyst-a', trial, result: 'success', outputs: [output] });
  const observe = (trial, value, changes) => add({ id: `outcome-${trial}`, kind: 'observation',
    actor: 'checker', goal: 'I1', trial, subject: trial, source: graph, circumstances: 'Check named consumers.',
    measure: 'false-positives', unit: 'consumers', value, denominator: 2, ...changes });
  const condition = (trial, value, changes) => add({ id: `condition-${trial}`, kind: 'observation',
    actor: 'checker', goal: 'I1', trial, subject: trial, source: graph, circumstances: 'Check access to the mapping.',
    measure: 'full-mapping', unit: 'boolean', value, ...changes });
  const completed = (id, inputs = [graph], options) => {
    start(id, inputs, options);
    finish(id);
  };

  start('old-unknown', null, { goal: 'S1', permitted: [] });
  start('old-candidate', null, { permitted: [] });
  for (const record of outputRecords) entries.push({ ...record, pos: ++pos });
  const through = pos;
  at = outputRecords.at(-1).at;
  start('early', [graph]);
  const bytes = Buffer.from([...records, ...entries].map(record => JSON.stringify(record)).join('\n') + '\n');
  const definition = exampleDefinition({ at, author: 'analyst-b', expectation: expectation ?? undefined });
  const setup = setupScorecard(t, { bytes, definition });
  await define({ review: setup.review, definition: setup.definition, out: setup.out });
  const request = setup.file('request.json');
  const out = setup.file('assessment');
  at = '2026-12-14T01:00:12Z';
  fs.writeFileSync(request, JSON.stringify(exampleRequest({ at, through })));
  const assessment = await assess({ review: setup.review, card: setup.out, request, out });
  const issued = await historyOf(fs.readFileSync(path.join(out, 'review.jsonl')));
  pos = issued.prefix.pos;
  entries = [];

  finish('early');
  condition('early', true);
  observe('early', 0);
  completed('later-A');
  condition('later-A', true);
  observe('later-A', 1);
  at = '2026-12-14T01:00:13Z';
  completed('later-B');
  condition('later-B', true);
  observe('later-B', 0);
  completed('unchecked');
  observe('unchecked', 0);
  completed('wrong-scope');
  condition('wrong-scope', false);
  observe('wrong-scope', 1);
  completed('disputed-condition');
  condition('disputed-condition', true);
  condition('disputed-condition', false, { id: 'condition-disagrees', actor: 'board-reviewer' });
  observe('disputed-condition', 0);
  completed('disputed-outcome');
  condition('disputed-outcome', true);
  observe('disputed-outcome', 0);
  observe('disputed-outcome', 1, { id: 'outcome-disagrees', actor: 'board-reviewer' });
  completed('zero-exposure');
  condition('zero-exposure', true);
  observe('zero-exposure', 0, { denominator: 0 });
  for (const actor of ['integration', 'analyst-a', 'analyst-b', 'reviewer', 'board']) {
    condition('later-B', false, { id: `condition-by-${actor}`, actor });
    observe('later-B', 1, { id: `outcome-by-${actor}`, actor });
  }

  completed('left', [graph], { goal: 'S1' });
  completed('right', [graph], { goal: 'S1' });
  completed('unknown-parent', null, { goal: 'S1' });
  finish('old-unknown');
  finish('old-candidate');
  completed('old-ancestor', [ref('old-unknown')]);
  completed('diamond', [ref('left'), ref('right'), ref('unknown-parent'), ref('old-unknown')]);
  condition('diamond', true);
  observe('diamond', 0);
  start('partial', [graph]);
  condition('partial', true);
  observe('partial', 0);
  completed('null-inputs', null);
  condition('null-inputs', true);
  observe('null-inputs', 0);
  completed('unknown-ancestor', [ref('unknown-parent')]);
  start('different-graph', [], { goal: 'S1' });
  finish('different-graph', 'graph');
  completed('unrelated', [ref('different-graph', 'graph')]);
  observe('unrelated', 0);
  completed('different-output', [ref('TA', 'alternate')]);
  observe('different-output', 0);
  completed('permission-only', [], { permitted: [graph, ref('TA', 'unused')] });

  const latest = await historyOf(appendReview(issued.bytes, ...entries));
  const [application] = await replay(latest, [out], []);
  return { latest, application, assessment };
}
