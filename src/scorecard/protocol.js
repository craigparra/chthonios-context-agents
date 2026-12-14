import { z } from 'zod';
import { sha256 } from '../kit/version.js';

const text = z.string().refine(value => value.trim().length > 0 && value.isWellFormed(), 'expected nonblank text');
const normalizeZero = value => value === 0 ? 0 : value;
const number = z.number().transform(normalizeZero);
const judgementPrefix = 'judgement/';
const measure = text.refine(value => !value.startsWith(judgementPrefix), 'reserved judgement measure');
const observed = { measure, unit: text };
const bound = z.enum(['min', 'max']);

const valueTest = z.strictObject({
  kind: z.literal('value'), ...observed, op: z.enum(['min', 'max', 'eq']),
  target: z.union([number, z.boolean(), text]), exposure: z.boolean().optional(),
}).refine(test => test.op === 'eq' || typeof test.target === 'number',
  { path: ['target'], message: 'a numeric bound requires a number' })
  .refine(test => test.exposure === undefined || typeof test.target === 'number',
    { path: ['exposure'], message: 'exposure requires a numeric target' });

const proportionTest = z.strictObject({
  kind: z.literal('proportion'), ...observed, op: bound,
  target: z.number().min(0).max(1).transform(normalizeZero),
});

const judgementTest = z.strictObject({
  kind: z.literal('judgement'), rubric: text, unit: text, target: z.boolean(),
});

const resourceTest = z.strictObject({
  kind: z.literal('resource'), ...observed, op: bound, target: number,
});

const criterion = z.strictObject({
  key: text, question: text, guidance: text, reason: text, required: z.boolean(),
  test: z.discriminatedUnion('kind', [valueTest, proportionTest, judgementTest, resourceTest]),
});

export function measureOf(test) {
  return test.kind === 'judgement' ? judgementPrefix + sha256(Buffer.from(test.rubric)) : test.measure;
}

const expectation = z.strictObject({
  output: text, goal: text, test: z.discriminatedUnion('kind', [valueTest, proportionTest]),
  when: z.strictObject(observed).optional(),
}).refine(item => item.when?.measure !== measureOf(item.test),
  { path: ['when', 'measure'], message: 'condition and outcome require different measures' });

export const definitionSchema = z.strictObject({
  format: z.literal('chthonios-scorecard-definition/1'), family: text, corpus: text, goal: text,
  author: text, at: z.iso.datetime(), reason: text, expectation: expectation.optional(),
  criteria: z.array(criterion)
    .refine(items => items.some(item => item.required), 'expected at least one required criterion')
    .refine(items => new Set(items.map(item => item.key)).size === items.length, 'duplicate criterion key'),
});

export const requestSchema = z.strictObject({
  format: z.literal('chthonios-scorecard-request/1'), trial: text, through: z.int().positive(),
  id: text, actor: text, at: z.iso.datetime(), reason: text, uncertainty: text, proposal: text,
});
