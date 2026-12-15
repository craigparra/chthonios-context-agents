import { z } from 'zod';
import { sha256 } from '../kit/version.js';
import { timeKey } from '../review/corpus.js';
import { definitionSchema } from '../scorecard/protocol.js';
import { refKey } from '../trial/bindings.js';
import { inputSchema, seedSchema, settingsSchema } from '../trial/protocol.js';

export const text = z.string().refine(value => value.trim().length > 0 && value.isWellFormed(), 'expected nonblank text');
export const digest = inputSchema.shape.sha256;
export const instant = z.iso.datetime();
const positive = z.int().positive();
const expectation = definitionSchema.shape.expectation.unwrap();
const { test, when } = expectation.shape;

function distinct(key) {
  return items => new Set(items.map(key)).size === items.length;
}

const unique = distinct(value => value);
const byId = distinct(item => item.id);
const settingNames = Object.keys(settingsSchema.shape);
const workFields = ['instructions', 'inputs', 'runtimeSeeds', ...settingNames.map(name => 'settings.' + name)];

export const commonFields = {
  id: text.refine(id => !id.startsWith('-') && !id.includes('\0'), 'expected a CLI-addressable selection ID'),
  actor: text, at: instant, reason: text,
  prefix: z.strictObject({ pos: positive, length: positive, sha256: digest }),
  previous: digest.nullable(),
};

const scope = { corpus: text, goal: text, circumstance: text };
export const scopeSchema = z.discriminatedUnion('role', [
  z.strictObject({ ...scope, role: z.literal('work') }),
  z.strictObject({ ...scope, role: z.literal('card') }),
  z.strictObject({ ...scope, role: z.literal('judge'), rubricDigest: digest }),
]);

export const identitySchema = z.discriminatedUnion('role', [
  z.strictObject({
    role: z.literal('work'), instructions: z.array(text),
    settings: settingsSchema.refine(settings => settingNames.every(name => settings[name] != null),
      'all settings must be known or explicitly inapplicable'),
    inputs: z.array(inputSchema)
      .refine(distinct(item => refKey(item.ref)), 'duplicate input reference')
      .refine(distinct(item => item.path), 'duplicate input path'),
    runtimeSeeds: z.array(seedSchema).min(2).nullable(),
  }),
  z.strictObject({ role: z.literal('card'), digest }),
  z.strictObject({ role: z.literal('judge'), actor: text, persona: text.nullable(), rubricDigest: digest, unit: text }),
]);

const appointment = z.strictObject({
  actor: text,
  actions: z.array(z.enum(['register', 'trial', 'adopt', 'close', 'rollback', 'retire'])).min(1)
    .refine(unique, 'duplicate permission'),
  from: instant, until: instant,
});
const ceiling = z.strictObject({ measure: text, unit: text, source: text, maximum: z.number().nonnegative() })
  .refine(item => item.measure !== 'cost' || /^[A-Z]{3}$/.test(item.unit), 'expected a currency code');

export const policySchema = z.strictObject({
  format: z.literal('chthonios-selection-policy/1'), ...commonFields,
  approval: z.union([z.strictObject({ directive: text }), z.strictObject({ source: text, revision: text })]),
  replaces: z.strictObject({ policy: text, state: z.enum(['withdrawn', 'expired']), reason: text }).optional(),
  scope: scopeSchema, starting: identitySchema, rationale: text,
  circumstances: z.strictObject({
    definition: text, inclusions: z.array(text).min(1).refine(unique), exclusions: z.array(text).refine(unique),
  }),
  beneficiary: text,
  consumer: z.strictObject({ goal: text, task: text, requested: text }),
  outcome: test, when, safeguards: z.array(test).refine(distinct(item => item.measure), 'duplicate safeguard'),
  changes: z.array(z.enum([...workFields, 'card', 'judge'])).min(1).refine(unique, 'duplicate change'),
  protected: z.array(z.enum(settingNames)).refine(unique, 'duplicate protected setting'),
  cardDigest: digest.optional(), expectation: expectation.optional(), question: text.optional(), target: z.boolean().optional(),
  defects: z.array(z.strictObject({ id: text, consequence: text })).min(1).refine(byId, 'duplicate defect class'),
  safety: text, stop: text,
  ceilings: z.array(ceiling).refine(distinct(item => JSON.stringify([item.measure, item.unit, item.source])),
    'duplicate ceiling'),
  constraints: z.array(z.strictObject({ id: text, text })).refine(byId, 'duplicate constraint'),
  appointments: z.array(appointment).min(1).refine(distinct(item => item.actor), 'duplicate appointment'),
  minimum: z.strictObject({
    families: positive, wins: positive, controls: positive, operationalFamilies: positive, operationalWins: positive,
  }),
  maximum: z.strictObject({ comparisons: positive, operationalFamilies: positive, attempts: positive }),
  from: instant, until: instant, reviewAt: instant,
}).superRefine((policy, context) => {
  function issue(field, message) {
    context.addIssue({ code: 'custom', path: [field], message });
  }

  const { scope, starting, minimum, maximum, changes, circumstances } = policy;
  const work = scope.role === 'work';
  if (starting.role !== scope.role) issue('starting', 'identity must match role');
  if (work !== (policy.cardDigest !== undefined) || work !== (policy.expectation !== undefined) ||
      work !== (policy.question === undefined)) {
    issue('scope', 'expected a fixed card and expectation for work or a question for evaluators');
  }
  if ((scope.role === 'judge') !== (policy.target !== undefined)) issue('target', 'only judges require a target');
  if (scope.role === 'judge' && (scope.rubricDigest !== starting.rubricDigest ||
      !policy.question || sha256(Buffer.from(policy.question)) !== scope.rubricDigest)) {
    issue('question', 'judge and question must match the rubric');
  }
  if (changes.some(field => work ? !workFields.includes(field) : field !== scope.role)) {
    issue('changes', 'changes must match the selected role');
  }
  if (policy.protected.some(name => changes.includes('settings.' + name))) {
    issue('protected', 'a protected setting cannot change');
  }
  if (circumstances.inclusions.some(item => circumstances.exclusions.includes(item))) {
    issue('circumstances', 'a circumstance cannot be both included and excluded');
  }
  const measures = [policy.outcome.measure, ...policy.safeguards.map(item => item.measure)];
  if (!unique(measures) || measures.includes(policy.when?.measure)) {
    issue('outcome', 'condition, outcome and safeguards require different measures');
  }
  if (minimum.wins > minimum.families || minimum.operationalWins > minimum.operationalFamilies ||
      minimum.operationalFamilies > maximum.operationalFamilies) {
    issue('minimum', 'inconsistent family limits');
  }
  // Each control family needs three construction starts. Evaluators qualify
  // on those same controls, and share one producer in each operational pair.
  const defectSets = minimum.controls * policy.defects.length;
  const controls = work ? defectSets : Math.max(defectSets, minimum.families);
  const operational = minimum.operationalFamilies * (work ? 4 : 3);
  // Work also needs a development family alongside the held-out families,
  // with both configurations run at least twice or once per pinned seed.
  const repetitions = starting.runtimeSeeds?.length ?? 2;
  const benchmark = work ? 2 * repetitions * (1 + minimum.families) : 0;
  if (3 * controls + benchmark + operational > maximum.attempts) {
    issue('maximum', 'attempt limit cannot fit the minimum comparison and operational sample');
  }
  const from = timeKey(policy.from);
  const until = timeKey(policy.until);
  if (timeKey(policy.at) > from || from >= timeKey(policy.reviewAt) || timeKey(policy.reviewAt) > until) {
    issue('reviewAt', 'expected issuance, validity and review deadline in order');
  }
  for (const item of policy.appointments) {
    if (timeKey(item.from) < from || timeKey(item.from) >= timeKey(item.until) || timeKey(item.until) > until) {
      issue('appointments', 'appointment must fit within the policy window');
    }
  }
});
