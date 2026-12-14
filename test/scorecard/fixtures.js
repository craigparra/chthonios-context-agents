import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lines } from '../review/helpers.js';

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
