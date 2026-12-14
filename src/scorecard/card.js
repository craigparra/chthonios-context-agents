import { z } from 'zod';
import { timeKey } from '../review/corpus.js';
import { reviewGoal } from '../review/report.js';
import { historyOf } from '../trial/history.js';
import { checkDirectory, jsonBytes, readFile, readJson, seal, unseal } from '../trial/storage.js';
import { bound, publish } from './history.js';
import { definitionSchema, measureOf } from './protocol.js';

const format = 'chthonios-scorecard/1';
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const positive = z.int().positive();
const cardBody = z.strictObject({
  format: z.literal(format), definition: definitionSchema, revision: positive, parent: digest.nullable(),
  prefix: z.strictObject({ pos: positive, length: positive, sha256: digest }),
  terms: z.unknown(), rubrics: z.unknown(),
}).refine(card => (card.revision === 1) === (card.parent === null),
  { path: ['parent'], message: 'only revision 1 has no parent' });

function makeCard(definition, snapshot, revision, parent) {
  const { history, prefix } = snapshot;
  if (history.header.corpus !== definition.corpus) throw new Error('Review corpus mismatch');
  if (history.participants.get(definition.author)?.type !== 'agent') {
    throw new Error('Card author must be a declared agent');
  }
  if (timeKey(definition.at) < timeKey(history.cutoff.at)) {
    throw new Error('Definition time precedes the supplied review');
  }

  const { goal, ancestors } = reviewGoal(history, definition.goal);
  if (definition.expectation && !snapshot.mandates.goals.has(definition.expectation.goal)) {
    throw new Error('Expected an effective goal revision for the downstream expectation');
  }
  const terms = { goal, ancestors, directive: ancestors[0] ?? goal };
  const rubrics = definition.criteria.filter(({ test }) => test.kind === 'judgement')
    .map(({ key, test }) => ({ key, measure: measureOf(test) }));
  return seal({ format, definition, revision, parent, prefix, terms, rubrics });
}

export async function verifyCard(card, snapshot) {
  const { definition, prefix, revision, parent } = cardBody.parse(unseal(card, format));
  const verified = makeCard(definition, await bound(snapshot, prefix), revision, parent);
  if (!jsonBytes(verified).equals(jsonBytes(card))) throw new Error('Card differs from its historical definition');
  return verified;
}

export async function define({ review, definition: declaration, from, out }) {
  const definition = definitionSchema.parse(readJson(declaration));
  const snapshot = await historyOf(readFile(review));
  let revision = 1;
  let parent = null;
  if (from !== undefined) {
    checkDirectory(from);
    const previous = await verifyCard(readJson(from + '/card.json'), snapshot);
    for (const field of ['family', 'corpus', 'goal']) {
      if (definition[field] !== previous.definition[field]) throw new Error('Card revision must keep its ' + field);
    }
    if (timeKey(definition.at) < timeKey(previous.definition.at)) {
      throw new Error('Definition time precedes the parent definition');
    }
    revision = previous.revision + 1;
    if (!Number.isSafeInteger(revision)) throw new Error('No safe card revision available');
    parent = previous.digest;
  }
  const card = makeCard(definition, snapshot, revision, parent);
  publish(out, review, [declaration, from], new Map([['card.json', jsonBytes(card)]]));
  return card;
}
