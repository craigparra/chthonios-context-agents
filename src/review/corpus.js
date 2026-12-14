import { z } from 'zod';

const text = z.string().refine(value => value.trim().length > 0);
const texts = z.array(text);
const positive = z.number().int().positive();
const instant = z.iso.datetime();
const participant = z.strictObject({
  id: text,
  type: z.enum(['person', 'agent', 'organisation']),
  name: text,
  reviewer: text.nullable(),
});
const source = z.strictObject({ id: text, revision: text, description: text });
const declaration = z.strictObject({
  format: z.literal('chthonios-review/1'),
  corpus: text,
  panel: text,
  participants: z.array(participant),
  sources: z.array(source),
});

const input = z.strictObject({
  source: text.optional(),
  trial: text.optional(),
  output: text.optional(),
}).superRefine((ref, context) => {
  if (ref.source !== undefined) {
    for (const key of ['trial', 'output']) {
      if (ref[key] !== undefined) context.addIssue({ code: 'custom', path: [key] });
    }
  } else {
    for (const key of ['trial', 'output']) {
      if (ref[key] === undefined) context.addIssue({ code: 'custom', path: [key] });
    }
  }
});
const inputs = z.array(input);
const common = {
  pos: positive,
  at: instant,
  id: text,
  actor: text,
  reason: text,
  persona: text.optional(),
  supports: texts.optional(),
  refutes: texts.optional(),
  remedies: text.optional(),
};
const goalFields = {
  key: text,
  effect: text,
  beneficiary: text,
  scope: text,
  constraints: texts,
  revises: text.optional(),
};
const schemas = new Map(Object.entries({
  directive: {
    ...goalFields, priorities: texts, budget: text, guidance: text,
  },
  goal: {
    ...goalFields, parent: text, owner: text, signal: text, grant: text,
  },
  retire: { target: text, grant: text.optional() },
  withdraw: { target: text, grant: text.optional() },
  grant: {
    goal: text, recipient: text, actions: texts, from: instant, until: instant,
    maxTrials: positive, mayDelegate: z.boolean(), grant: text.optional(),
  },
  commission: {
    goal: text, grant: text, recipient: text, task: text, permitted: inputs,
    requested: text, maxTrials: positive, until: instant,
  },
  start: { commission: text, inputs: inputs.nullable() },
  finish: { trial: text, result: z.enum(['success', 'failure']), outputs: texts },
  claim: { increment: text, goal: text, circumstances: text, counterexample: text },
  observation: {
    goal: text, subject: text, trial: text.optional(), source: input,
    circumstances: text, measure: text, value: z.union([z.number(), z.string(), z.boolean()]),
    unit: text, denominator: z.number().nonnegative().optional(),
    period: z.strictObject({ from: instant, until: instant }).optional(),
  },
  finding: {
    target: text, interpretation: text, method: text, uncertainty: text, proposal: text,
    supports: texts, refutes: texts,
  },
  challenge: { target: text, grounds: text, requested: text, example: text.optional() },
  response: { challenge: text, answer: text },
  resolution: { challenge: text, verdict: z.enum(['uphold', 'dismiss']) },
  correction: { target: text, note: text },
}).map(([kind, fields]) => [kind, z.strictObject({ ...common, kind: z.literal(kind), ...fields })]));

function invalid(location, field, message) {
  throw new Error(`Review ${location}, ${field}: ${message}`);
}

function json(line, location) {
  if (typeof line !== 'string') invalid(location, 'JSON', 'expected a text line');
  try {
    return JSON.parse(line);
  } catch {
    invalid(location, 'JSON', 'malformed JSON');
  }
}

function checked(schema, value, location, root) {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const [issue] = result.error.issues;
  const path = [...issue.path];
  if (issue.code === 'unrecognized_keys') {
    const [key] = issue.keys;
    path.push(/^[a-zA-Z][a-zA-Z0-9_-]{0,40}$/.test(key) ? key : '(unknown field)');
  }
  invalid(location, path.join('.') || root,
    issue.code === 'unrecognized_keys' ? 'unrecognised field' : 'invalid value');
}

function readHeader(line) {
  const location = 'line 1';
  const header = checked(declaration, json(line, location), location, 'header');
  const ids = new Set([header.corpus]);
  for (const field of ['participants', 'sources']) {
    for (const [index, item] of header[field].entries()) {
      if (ids.has(item.id)) invalid(location, `${field}.${index}.id`, 'duplicate ID');
      ids.add(item.id);
    }
  }
  const participants = new Map(header.participants.map(item => [item.id, item]));
  const sources = new Set(header.sources.map(item => item.id));
  if (participants.get(header.panel)?.type !== 'organisation') {
    invalid(location, 'panel', 'expected a declared organisation');
  }
  for (const [index, item] of header.participants.entries()) {
    if (item.reviewer !== null && !participants.has(item.reviewer)) {
      invalid(location, `participants.${index}.reviewer`, 'expected a declared participant');
    }
  }
  return { header, participants, sources, ids };
}

// Valid instants can differ in precision. Normalise them without dropping fractional digits.
export function timeKey(value) {
  const [whole, fraction = ''] = value.slice(0, -1).split('.');
  return `${whole}.${fraction.replace(/0+$/, '')}`;
}

const goalKinds = ['directive', 'goal'];
const recordRefs = {
  directive: { revises: ['directive'] },
  goal: { parent: goalKinds, grant: ['grant'], revises: ['goal'] },
  retire: { target: goalKinds, grant: ['grant'] },
  withdraw: { target: ['grant'], grant: ['grant'] },
  grant: { goal: goalKinds, grant: ['grant'] },
  commission: { goal: goalKinds, grant: ['grant'] },
  start: { commission: ['commission'] },
  finish: { trial: ['start'] },
  claim: { increment: ['goal'], goal: goalKinds },
  observation: { goal: goalKinds, subject: null, trial: ['start'] },
  finding: { target: null },
  challenge: { target: null },
  response: { challenge: ['challenge'] },
  resolution: { challenge: ['challenge'] },
  correction: { target: null },
};

export function observationTrial(entry, byId) {
  const subject = byId.get(entry.subject);
  if (subject.kind === 'start') return subject.id;
  if (subject.kind === 'finish') return subject.trial;
  return entry.trial;
}

function validateReferences(entry, location, { participants, sources, byId, outputs }) {
  function record(id, field, kinds) {
    const target = byId.get(id);
    if (!target) invalid(location, field, 'expected an earlier record');
    if (kinds && !kinds.includes(target.kind)) invalid(location, field, 'wrong record kind');
  }

  function artefact(ref, field) {
    if (ref.source !== undefined) {
      if (!sources.has(ref.source)) invalid(location, `${field}.source`, 'expected a declared source');
      return;
    }
    record(ref.trial, `${field}.trial`, ['start']);
    if (!outputs.get(ref.trial)?.has(ref.output)) {
      invalid(location, `${field}.output`, 'expected an earlier finish naming this output');
    }
  }

  for (const field of ['actor', 'owner', 'recipient']) {
    if (entry[field] !== undefined && !participants.has(entry[field])) {
      invalid(location, field, 'expected a declared participant');
    }
  }
  for (const [field, kinds] of Object.entries(recordRefs[entry.kind])) {
    if (entry[field] !== undefined) record(entry[field], field, kinds);
  }
  for (const field of ['supports', 'refutes']) {
    entry[field]?.forEach((id, index) => record(id, `${field}.${index}`, ['observation']));
  }
  if (entry.remedies !== undefined) record(entry.remedies, 'remedies', ['resolution']);
  for (const field of ['permitted', 'inputs']) {
    entry[field]?.forEach((ref, index) => artefact(ref, `${field}.${index}`));
  }

  if (entry.kind === 'observation') {
    artefact(entry.source, 'source');
    const trial = byId.get(observationTrial(entry, byId));
    if (entry.trial !== undefined && entry.trial !== trial.id) {
      invalid(location, 'trial', 'must match the trial identified by the subject');
    }
    if (trial && entry.goal !== byId.get(trial.commission).goal) {
      invalid(location, 'goal', 'must match the trial commission goal');
    }
  }
  if (entry.kind === 'finish' && new Set(entry.outputs).size !== entry.outputs.length) {
    invalid(location, 'outputs', 'duplicate output name');
  }
  if (entry.kind === 'goal') {
    for (let parent = byId.get(entry.parent); parent; parent = byId.get(parent.parent)) {
      if (parent.key === entry.key || parent.id === entry.revises) {
        invalid(location, 'parent', 'cycle in goal ancestry');
      }
    }
  }
}

function closeWithoutWaiting(lines) {
  const iterator = lines[Symbol.asyncIterator]?.() ?? lines[Symbol.iterator]();
  return {
    [Symbol.asyncIterator]() {
      return this;
    },
    next() {
      return iterator.next();
    },
    return() {
      // Iterator cleanup cannot delay or replace the review result.
      void Promise.resolve().then(() => iterator.return?.()).catch(() => {});
      return { done: true };
    },
  };
}

export async function readReview(lines, { through } = {}) {
  if (through !== undefined && !positive.safeParse(through).success) {
    invalid('cutoff', 'through', 'expected a positive safe integer');
  }
  const entries = [];
  const byId = new Map();
  const outputs = new Map();
  let context;
  let number = 0;
  for await (const line of closeWithoutWaiting(lines)) {
    number += 1;
    if (number === 1) {
      context = readHeader(line);
      continue;
    }

    const lineLocation = `line ${number}`;
    const value = json(line, lineLocation);
    if (!positive.safeParse(value?.pos).success) invalid(lineLocation, 'pos', 'expected a positive safe integer');
    const previous = entries.at(-1);
    if (previous && value.pos <= previous.pos) invalid(lineLocation, 'pos', 'must increase');
    if (through !== undefined && value.pos > through) break;

    const location = `position ${value.pos} (line ${number})`;
    const schema = schemas.get(value.kind);
    if (!schema) invalid(location, 'kind', 'unknown entry kind');
    const entry = checked(schema, value, location, 'entry');
    if (context.ids.has(entry.id)) invalid(location, 'id', 'duplicate ID');
    if (previous && timeKey(entry.at) < timeKey(previous.at)) invalid(location, 'at', 'must not decrease');
    if (entry.kind === 'grant' && timeKey(entry.from) >= timeKey(entry.until)) {
      invalid(location, 'until', 'must follow from');
    }
    if (entry.period && timeKey(entry.period.from) >= timeKey(entry.period.until)) {
      invalid(location, 'period.until', 'must follow period.from');
    }
    if (entry.kind === 'challenge' && !entry.example && !entry.supports?.length && !entry.refutes?.length) {
      invalid(location, 'example', 'expected an example or evidence');
    }
    validateReferences(entry, location, { ...context, byId, outputs });
    context.ids.add(entry.id);
    entries.push(entry);
    byId.set(entry.id, entry);
    if (entry.kind === 'finish') {
      if (!outputs.has(entry.trial)) outputs.set(entry.trial, new Set());
      for (const name of entry.outputs) outputs.get(entry.trial).add(name);
    }
    if (entry.pos === through) break;
  }

  if (!context) invalid('line 1', 'header', 'missing declaration');
  const last = entries.at(-1);
  if (through !== undefined && last?.pos !== through) {
    invalid(`cutoff ${through}`, 'through', `missing position by line ${number + 1}`);
  }
  if (!last) invalid('line 2', 'history', 'expected at least one entry');
  return { header: context.header, entries, byId, participants: context.participants, cutoff: { pos: last.pos, at: last.at } };
}
