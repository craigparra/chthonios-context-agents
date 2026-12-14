import { follow } from '../scorecard/follow.js';
import { compareSettings } from './controls.js';

function groupBy(rows, field) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row[field])) groups.set(row[field], []);
    groups.get(row[field]).push(row);
  }
  return groups;
}

function outcome(left, right) {
  if (left === 'met' && right === 'met') return 'bothMet';
  if (left === 'met' && right === 'missed') return 'baselineOnly';
  if (left === 'missed' && right === 'met') return 'candidateOnly';
  if (left === 'missed' && right === 'missed') return 'bothMissed';
  return 'unresolved';
}

function comparisons({ design, conditions }, slots) {
  const baseline = design.baseline.id;
  const byConfiguration = groupBy(slots, 'configuration');
  const references = new Map();
  for (const [caseId, attempts] of groupBy(byConfiguration.get(baseline), 'caseId')) {
    references.set(caseId, new Map(attempts.map(slot => [slot.repetition, slot])));
  }
  const planned = new Map();
  for (const [caseId, variants] of groupBy(conditions, 'caseId')) {
    planned.set(caseId, new Map(variants.map(item => [item.configuration, item.differences])));
  }
  return slots.filter(slot => slot.configuration !== baseline).map(right => {
    const { caseId, family, partition, repetition, configuration: candidate } = right;
    const left = references.get(caseId).get(repetition);
    const { differences, gaps, reasons } = compareSettings(left, right);
    const plannedDifferences = planned.get(caseId).get(candidate);
    const baselineStatus = left.primary?.summary ?? null;
    const candidateStatus = right.primary?.summary ?? null;
    const eligible = left.eligible && right.eligible && !reasons.length;
    return {
      caseId, family, partition, repetition, baseline, candidate,
      baselineSlot: left.number, candidateSlot: right.number, baselineStatus, candidateStatus,
      plannedDifferences, combination: plannedDifferences.length > 1, differences,
      gaps: [...new Set([...left.controls.gaps, ...right.controls.gaps, ...gaps])],
      reasons: [...new Set([...left.reasons, ...right.reasons, ...reasons])],
      result: eligible ? outcome(baselineStatus, candidateStatus) : 'unresolved',
    };
  });
}

// Local criterion coverage is independent of the other side's eligibility.
function distribution(definition, attempts) {
  const required = [], diagnostics = [];
  for (const [index, criterion] of definition.criteria.entries()) {
    const counts = { met: 0, missed: 0, unknown: 0, contested: 0, missing: 0 };
    for (const slot of attempts) {
      const status = slot.primary?.criteria?.[index].status ?? 'missing';
      counts[status]++;
    }
    const target = criterion.required ? required : diagnostics;
    target.push({ key: criterion.key, counts });
  }
  return { configuration: attempts[0].configuration, required, diagnostics };
}

function summary(pairs, slots, definition) {
  const counts = { bothMet: 0, baselineOnly: 0, candidateOnly: 0, bothMissed: 0, unresolved: 0 };
  const cases = new Set(), families = new Set();
  for (const pair of pairs) {
    counts[pair.result]++;
    if (pair.result !== 'unresolved') {
      cases.add(pair.caseId);
      families.add(pair.family);
    }
  }
  const criteria = ['baselineSlot', 'candidateSlot'].map(side =>
    distribution(definition, pairs.map(pair => slots[pair[side] - 1])));
  return {
    planned: pairs.length, resolved: pairs.length - counts.unresolved,
    representedCases: cases.size, representedFamilies: families.size, counts, criteria,
  };
}

function partitions({ design, card }, slots, pairs) {
  const results = [];
  const summarize = rows => summary(rows, slots, card.definition);
  const byPartition = groupBy(pairs, 'partition');
  for (const partition of ['development', 'held-out']) {
    const byCandidate = groupBy(byPartition.get(partition), 'candidate');
    const planned = groupBy(design.cases.filter(item => item.partition === partition), 'family');
    for (const { id: candidate } of design.candidates) {
      const group = byCandidate.get(candidate);
      const byFamily = groupBy(group, 'family');
      const families = [];
      for (const [family, members] of planned) {
        const related = byFamily.get(family);
        const byCase = groupBy(related, 'caseId');
        const cases = members.map(({ id: caseId }) => {
          const attempts = byCase.get(caseId);
          const repetitions = attempts.map(({ repetition, baselineSlot, candidateSlot, result }) =>
            ({ repetition, baselineSlot, candidateSlot, result }));
          return { caseId, ...summarize(attempts), repetitions };
        });
        families.push({ family, ...summarize(related), cases });
      }
      results.push({ partition, candidate, ...summarize(group), families });
    }
  }
  return results;
}

function resourcesFor(measurements) {
  const resources = [];
  for (const [measure, rows] of groupBy(measurements, 'measure')) {
    for (const [unit, measured] of groupBy(rows, 'unit')) {
      for (const [source, samples] of groupBy(measured, 'source')) {
        const trials = new Set(samples.map(row => row.trial));
        const total = samples.reduce((sum, row) => sum + row.value, 0);
        resources.push({ measure, unit, source, coverage: trials.size, total: Number.isFinite(total) ? total : null });
      }
    }
  }
  return resources;
}

function executions(design, slots) {
  const byConfiguration = groupBy(slots, 'configuration');
  return [design.baseline, ...design.candidates].map(({ id: configuration }) => {
    const attempts = byConfiguration.get(configuration);
    const count = predicate => attempts.filter(predicate).length;
    const measurements = attempts.flatMap(slot => (slot.measurements ?? []).map(measurement =>
      ({ slot: slot.number, trial: slot.trial, ...measurement })));
    const runs = count(slot => slot.availability.run);
    return {
      configuration, planned: attempts.length, unstarted: count(slot => slot.state === 'unstarted'),
      unfinished: count(slot => slot.state === 'unfinished'), failures: count(slot => slot.state === 'failed'),
      completed: count(slot => slot.state === 'completed'), runs, missingRuns: attempts.length - runs,
      assessed: count(slot => slot.availability.primary),
      unassessed: count(slot => slot.finish && !slot.primary),
      missingAssessments: count(slot => slot.primary && !slot.availability.primary),
      controlGaps: count(slot => slot.controls.gaps.length), deviations: count(slot => slot.controls.differences.length),
      eligible: count(slot => slot.eligible), measurements, resources: resourcesFor(measurements),
    };
  });
}

function downstream(accepted, applications, inventory) {
  const verified = new Map(applications.map(item => [item.finding.id, item]));
  const observed = new Map();
  const slots = inventory.slots.map(slot => {
    const followUp = slot.primary?.verified ? follow(accepted, verified.get(slot.primary.id)) : null;
    for (const use of followUp?.uses ?? []) {
      if (!observed.has(use.trial)) observed.set(use.trial, []);
      observed.get(use.trial).push({ finding: slot.primary.id, slot: slot.number, producer: slot.trial, ...use });
    }
    return { ...slot, followUp };
  });
  const consumers = [];
  for (const trial of accepted.trials.keys()) {
    const uses = observed.get(trial);
    if (uses) consumers.push({ trial, kind: 'observed-downstream-work', shared: uses.length > 1, uses });
  }
  return { slots, consumers };
}

export function report(accepted, study, batch, inventory) {
  const { design, card, prefix, digest } = study;
  const { history } = accepted;
  const { slots, consumers } = downstream(accepted, batch.applications, inventory);
  const pairs = comparisons(study, slots);
  return {
    format: 'chthonios-benchmark-report/1', corpus: design.corpus,
    registration: { id: design.id, digest, prefix, finding: history.byId.get(design.id), design, card },
    terms: card.terms, cutoff: history.cutoff,
    ...inventory, slots, pairs, partitions: partitions(study, slots, pairs),
    executions: executions(design, slots), consumers,
  };
}
