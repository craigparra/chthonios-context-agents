import { z } from 'zod';
import { timeKey } from '../review/corpus.js';
import { refKey } from '../trial/bindings.js';
import { inputSchema } from '../trial/protocol.js';

const text = z.string().refine(value => value.trim().length > 0 && value.isWellFormed(), 'expected nonblank text');
const { ref, sha256, path } = inputSchema.shape;
const instant = z.iso.datetime();

function distinct(key) {
  return rows => new Set(rows.map(key)).size === rows.length;
}

const byMeasure = distinct(row => row.measure);
const byActor = distinct(row => row.actor);
const byId = distinct(row => row.id);
const unique = distinct(value => value);
const classification = { scenario: text.nullable(), reason: text };
const encounter = z.strictObject({ incident: text, family: text, observation: text, ...classification });

const answer = z.strictObject({
  trial: text, evidenceAgent: text, referenceAgent: text, reference: text,
  rubricReferences: z.array(z.strictObject({ measure: text, observation: text }))
    .refine(byMeasure, 'duplicate rubric reference')
    .refine(distinct(row => row.observation), 'duplicate reference observation'),
  facts: z.array(text).min(1).refine(unique, 'duplicate fact'),
});

const sample = z.strictObject({
  id: text, family: text, partition: z.enum(['development', 'held-out']), scenario: text,
  defect: text, change: text, consequence: text, equivalence: text, curator: text, commission: text,
  inputs: z.array(z.strictObject({ ref, scope: z.enum(['case', 'shared']) }))
    .refine(distinct(input => refKey(input.ref)), 'duplicate input')
    .refine(inputs => inputs.some(input => input.scope === 'case'), 'expected a case-specific input'),
  original: answer, damaged: answer, equivalent: answer, unseenReason: text.optional(),
}).refine(set => set.partition !== 'held-out' || set.unseenReason !== undefined,
  { path: ['unseenReason'], message: 'held-out sets require an attestation' });

const checker = z.strictObject({
  actor: text, instructions: text,
  measurements: z.array(z.strictObject({ measure: text, unit: text })).min(1)
    .refine(distinct(row => JSON.stringify([row.measure, row.unit])), 'duplicate measurement'),
});
const rubric = z.strictObject({
  measure: text, unit: text,
  judges: z.array(z.strictObject({ actor: text, persona: text.optional() })).min(1).refine(byActor, 'duplicate judge'),
});

export function constructionTrials(sets) {
  return sets.flatMap(({ original, damaged, equivalent }) => [original.trial, damaged.trial, equivalent.trial]);
}

export function checkFindingId(study, id) {
  if (study.slots.some(slot => slot.request.trial === id)) throw new Error('ID reserved for a scheduled benchmark trial');
}

export const designSchema = z.strictObject({
  format: z.literal('chthonios-evaluation-design/1'),
  id: text, corpus: text, goal: text, coordinator: text, applyingAgent: text, at: instant, closesAt: instant,
  question: text, beneficiary: text, circumstances: text, contraryResult: text, limitations: text,
  studyDigest: sha256, alternativeDigests: z.array(sha256).refine(unique, 'duplicate card digest'), seed: text,
  scenarios: z.array(z.strictObject({ id: text, reason: text })).min(1).refine(byId, 'duplicate scenario'),
  cases: z.array(z.strictObject({ caseId: text, ...classification })).refine(distinct(row => row.caseId), 'duplicate case'),
  encounters: z.array(encounter).refine(distinct(row => row.incident), 'duplicate incident')
    .refine(distinct(row => row.observation), 'duplicate encounter observation'),
  sets: z.array(sample).refine(byId, 'duplicate set')
    .refine(distinct(row => row.commission), 'duplicate commission')
    .refine(sets => unique(constructionTrials(sets)), 'repeated construction trial'),
  checkers: z.array(checker).refine(byActor, 'duplicate checker'),
  rubrics: z.array(rubric).refine(byMeasure, 'duplicate rubric'),
}).refine(design => timeKey(design.at) < timeKey(design.closesAt),
  { path: ['closesAt'], message: 'collection must close after registration' })
  .refine(design => {
    const ids = new Set(design.scenarios.map(row => row.id));
    return [...design.cases, ...design.encounters, ...design.sets].every(row => row.scenario === null || ids.has(row.scenario));
  }, { path: ['scenarios'], message: 'unknown scenario' });

export const materialsSchema = z.strictObject({
  format: z.literal('chthonios-evaluation-materials/1'),
  cards: z.array(path), runs: z.array(path), priors: z.array(path),
});

// The seal covers the complete registration. Prior exposure checks need only the
// envelope and the inputs and answers of each set, without private attachments.
const positive = z.int().positive();
const rows = z.array(z.looseObject({}));
export const registrationSchema = z.strictObject({
  format: z.literal('chthonios-evaluation/1'), design: designSchema,
  prefix: z.strictObject({ pos: positive, length: positive, sha256 }),
  studyDigest: sha256, cards: z.array(sha256).min(1).refine(unique, 'duplicate card digest'),
  sets: rows, priors: z.array(sha256).refine(unique, 'duplicate prior digest'), assignments: rows, bindings: rows,
}).refine(({ design, cards }) => {
  return cards.length === design.alternativeDigests.length + 1 &&
    design.alternativeDigests.every((digest, i) => cards[i + 1] === digest);
}, { path: ['cards'], message: 'alternative card digests differ from declaration' });
