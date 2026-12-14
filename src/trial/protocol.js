import { z } from 'zod';
import { compareText, versionItem } from '../kit/version.js';
import { timeKey } from '../review/corpus.js';
import { refKey } from './bindings.js';

const text = z.string().refine(value => value.trim().length > 0 && value.isWellFormed(), 'expected nonblank text');
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const ref = z.union([z.strictObject({ source: text }), z.strictObject({ trial: text, output: text })]);
const path = text.refine(value => !/[\\\0]/.test(value) &&
  value.split('/').every(part => part && part !== '.' && part !== '..'), 'expected a relative file path');

function uniqueBy(key) {
  return items => new Set(items.map(key)).size === items.length;
}

const versioned = z.array(z.strictObject({ name: text, version: text }))
  .refine(uniqueBy(item => item.name), 'duplicate name')
  .transform(items => items.sort((a, b) => compareText(a.name, b.name)));
const kit = z.array(text.refine(versionItem, 'expected an exact kit version'))
  .refine(uniqueBy(name => name), 'duplicate kit version')
  .transform(items => items.sort(compareText));

// JSON serializes -0 as 0. Compare numeric settings in their stored form.
const normalizeZero = value => value === 0 ? 0 : value;

// z.record drops a parameter named "__proto__". Validate entries and preserve every name.
const sampling = z.custom(value => value !== null && typeof value === 'object' && !Array.isArray(value))
  .transform(Object.entries)
  .pipe(z.array(z.tuple([text, z.number().transform(normalizeZero)])))
  .transform(entries => Object.fromEntries(entries.sort(([a], [b]) => compareText(a, b))));

const setting = schema => z.union([schema, z.strictObject({ applicable: z.literal(false) })]).nullish();
export const seedSchema = z.union([z.int().transform(normalizeZero), text]);

export const settingsSchema = z.strictObject({
  agent: setting(text),
  agentVersion: setting(text),
  provider: setting(text),
  model: setting(text),
  modelRevision: setting(text),
  reasoningLevel: setting(text),
  persona: setting(text),
  seed: setting(seedSchema),
  sampling: setting(sampling),
  kit: setting(kit),
  tools: setting(versioned),
  environment: setting(versioned),
});

export const inputSchema = z.strictObject({ ref, path, sha256 });
const selected = z.array(inputSchema)
  .refine(uniqueBy(item => refKey(item.ref)), 'duplicate input reference')
  .refine(uniqueBy(item => item.path), 'duplicate input path');

export const requestSchema = z.strictObject({
  format: z.literal('chthonios-trial-request/1'),
  corpus: text,
  trial: text,
  commission: text,
  actor: text,
  at: z.iso.datetime(),
  reason: text,
  intent: z.enum(['initial', 'repeat', 'variant']),
  inputs: selected.optional(),
  instructions: z.array(text).optional(),
  settings: settingsSchema.optional(),
}).superRefine((request, context) => {
  if (request.intent !== 'initial') return;
  for (const field of ['inputs', 'instructions', 'settings']) {
    if (request[field] === undefined) {
      context.addIssue({ code: 'custom', path: [field], message: 'required for an initial request' });
    }
  }
});

const measurement = z.strictObject({
  measure: text, value: z.number().nonnegative(), unit: text, source: text,
}).refine(item => item.measure !== 'cost' || /^[A-Z]{3}$/.test(item.unit),
  { path: ['unit'], message: 'cost requires a three-letter uppercase currency code' });

export const resultSchema = z.strictObject({
  format: z.literal('chthonios-trial-result/1'),
  trial: text,
  actor: text,
  startedAt: z.iso.datetime(),
  startReason: text,
  finish: text,
  finishedAt: z.iso.datetime(),
  finishReason: text,
  result: z.enum(['success', 'failure']),
  reporter: text,
  taskSha256: sha256.nullable(),
  inputs: z.array(z.strictObject({
    ref: ref.nullable(), sha256: sha256.nullable(), reporter: text.optional(),
  })).nullable(),
  settings: settingsSchema,
  outputs: z.array(z.strictObject({ name: text, path }))
    .refine(uniqueBy(item => item.name), 'duplicate output name')
    .refine(uniqueBy(item => item.path), 'duplicate output path'),
  measurements: z.array(measurement).optional(),
}).refine(result => timeKey(result.startedAt) <= timeKey(result.finishedAt),
  { path: ['finishedAt'], message: 'finish precedes start' });

export const indexSchema = z.array(z.strictObject({
  ref, sha256, origin: z.strictObject({ kind: z.enum(['coordinator', 'recorder']), trial: text }),
})).refine(uniqueBy(item => refKey(item.ref)), 'duplicate binding');
