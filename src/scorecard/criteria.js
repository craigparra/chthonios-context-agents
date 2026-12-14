import { observationTrial } from '../review/corpus.js';
import { measureOf } from './protocol.js';

function compare(test, record) {
  if (record.unit !== test.unit) return { record, decision: 'gap', reason: 'Unit does not match the test' };

  let { value } = record;
  if (typeof value !== typeof test.target || (typeof value === 'number' && !Number.isFinite(value))) {
    return { record, decision: 'gap', reason: 'Value does not match the test type' };
  }

  const { denominator } = record;
  if ((test.exposure || test.kind === 'proportion') && !(denominator > 0)) {
    return { record, decision: 'gap', reason: 'Positive exposure is required' };
  }
  if (test.kind === 'proportion') {
    if (value < 0 || value > denominator) {
      return { record, decision: 'gap', reason: 'Numerator is outside the exposure range' };
    }
    value /= denominator;
  }

  let passes = value === test.target;
  if (test.op === 'min') passes = value >= test.target;
  if (test.op === 'max') passes = value <= test.target;
  return passes
    ? { record, decision: 'pass', reason: 'Value satisfies the test' }
    : { record, decision: 'fail', reason: 'Value does not satisfy the test' };
}

function exclusion(record, test, context) {
  const { actor } = record;
  if (actor === context.snapshot.history.header.panel) return 'Observer is the panel';
  if (actor === context.snapshot.trials.get(context.trial).actor) return 'Observer performed the trial';
  if (context.exclude.has(actor)) return 'Observer is excluded from this assessment';
  if (test.kind === 'judgement') {
    if (actor === context.assessor) return 'Observer is the assessor';
    if (context.snapshot.history.participants.get(actor)?.type !== 'agent') return 'Observer is not a declared agent';
  }
}

function observations(test, context, measure, key) {
  const { snapshot, trial } = context;
  const { entries, byId } = snapshot.history;
  const { goal } = snapshot.trials.get(trial);
  const direct = entry => entry?.kind === 'observation' &&
    entry.goal === goal && observationTrial(entry, byId) === trial;
  const rows = [];
  for (const record of context.observationsFor?.(key) ?? entries) {
    if (record.measure !== measure || !direct(record)) continue;
    const reason = exclusion(record, test, context);
    if (reason) {
      rows.push({ record, decision: 'excluded', reason });
      continue;
    }
    if (test.kind === 'judgement') {
      const citations = [...(record.supports ?? []), ...(record.refutes ?? [])];
      if (!citations.length) {
        rows.push({ record, decision: 'gap', reason: 'Judgement cites no earlier observation' });
        continue;
      }
      if (!citations.every(id => {
        const citation = byId.get(id);
        return direct(citation) && citation.pos < record.pos;
      })) {
        rows.push({ record, decision: 'gap', reason: 'Judgement citation is not direct earlier evidence for this trial' });
        continue;
      }
    }
    rows.push(compare(test, record));
  }
  return rows;
}

function statusOf(rows) {
  const decisions = new Set(rows.map(row => row.decision));
  const pass = decisions.has('pass');
  if (decisions.has('fail')) return pass ? 'contested' : 'missed';
  return pass && !decisions.has('gap') ? 'met' : 'unknown';
}

function resources(test, context) {
  const selected = context.measurementsFor?.(test.measure, test.unit) ??
    (context.measurements ?? []).filter(record => record.measure === test.measure);
  return selected.map(record => compare(test, record));
}

export function check(test, context, key) {
  const rows = test.kind === 'resource'
    ? resources(test, context)
    : observations(test, context, measureOf(test), key);
  return { status: statusOf(rows), rows };
}

export function evaluate(criteria, context) {
  const results = criteria.map(({ key, required, test }) => ({ key, required, ...check(test, context, key) }));
  const required = results.filter(criterion => criterion.required);
  const statuses = new Set(required.map(criterion => criterion.status));
  const summary = ['missed', 'contested', 'unknown', 'met'].find(status => statuses.has(status));
  const passing = new Set();
  const failing = new Set();
  for (const { rows } of required) {
    for (const { record, decision } of rows) {
      if (record.kind !== 'observation') continue;
      if (decision === 'pass') passing.add(record.id);
      if (decision === 'fail') failing.add(record.id);
    }
  }
  const supports = [];
  const refutes = [];
  for (const { id } of context.snapshot.history.entries) {
    if (passing.has(id)) supports.push(id);
    if (failing.has(id)) refutes.push(id);
  }
  return { criteria: results, summary, supports, refutes };
}
