import { z } from 'zod';
import { inputSchema, seedSchema, settingsSchema } from '../trial/protocol.js';

const text = z.string().refine(value => value.trim().length > 0 && value.isWellFormed(), 'expected nonblank text');
const instructions = z.array(text);
const settings = settingsSchema.refine(values => Object.values(values).every(value => value != null),
  'declared settings must have known values');

const caseSchema = z.strictObject({
  id: text,
  family: text,
  partition: z.enum(['development', 'held-out']),
  reason: text,
  commission: text,
  inputs: z.array(inputSchema.extend({ scope: z.enum(['case', 'shared']) }))
    .refine(inputs => inputs.some(input => input.scope === 'case'), 'expected a case-specific input'),
});

const baseline = z.strictObject({ id: text, instructions, settings });
const replacement = inputSchema.extend({ caseId: text });
const candidate = z.strictObject({
  id: text,
  instructions: instructions.optional(),
  settings: settings.optional(),
  replacements: z.array(replacement).optional()
    .refine(items => !items || new Set(items.map(({ caseId, path }) => JSON.stringify([caseId, path]))).size === items.length,
      'duplicate replacement target'),
});

function unique(items, key) {
  return new Set(items.map(item => item[key])).size === items.length;
}

export const designSchema = z.strictObject({
  format: z.literal('chthonios-benchmark-design/1'),
  id: text,
  corpus: text,
  goal: text,
  author: text,
  at: z.iso.datetime(),
  hypothesis: text,
  beneficiary: text,
  circumstances: text,
  counterexample: text,
  assessor: text,
  cases: z.array(caseSchema).refine(items => unique(items, 'id'), 'duplicate case ID')
    .refine(items => unique(items, 'commission'), 'duplicate case commission'),
  baseline,
  candidates: z.array(candidate).min(1),
  repetitions: z.int().min(2),
  scheduleSeed: text,
  runtimeSeeds: z.array(seedSchema).optional(),
}).superRefine((design, context) => {
  function issue(field, message) {
    context.addIssue({ code: 'custom', path: [field], message });
  }
  if (!unique([design.baseline, ...design.candidates], 'id')) issue('candidates', 'duplicate configuration ID');
  const partitions = new Map();
  for (const { family, partition } of design.cases) {
    if (partitions.has(family) && partitions.get(family) !== partition) {
      issue('cases', 'case family is split across partitions');
      break;
    }
    partitions.set(family, partition);
  }
  if (new Set(partitions.values()).size !== 2) issue('cases', 'expected at least one family in each partition');
  if (design.runtimeSeeds) {
    if (design.runtimeSeeds.length !== design.repetitions) issue('runtimeSeeds', 'expected a seed per repetition');
    if (design.candidates.some(item => item.settings?.seed !== undefined)) {
      issue('candidates', 'candidate seed conflicts with runtime seeds');
    }
  }
});
