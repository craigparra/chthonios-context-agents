import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assess } from '../../src/scorecard/assess.js';
import { define } from '../../src/scorecard/card.js';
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
