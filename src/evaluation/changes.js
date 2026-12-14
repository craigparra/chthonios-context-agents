import { isDeepStrictEqual } from 'node:util';
import { jsonBytes } from '../trial/storage.js';

// Keep a changed response, pair or use at the same logical address even
// when new evidence inserts rows ahead of it in the current report.
function rows(report) {
  const index = new Map();
  function add(section, key, value) {
    const id = typeof key === 'string' ? key : jsonBytes(key).toString().trimEnd();
    index.set(JSON.stringify([section, id]), { section, id, value });
  }
  function list(section, entries, key = row => row.id) {
    for (const entry of entries) add(section, key(entry), entry);
  }

  const { benchmark, ledger, coverage, readings, contrasts, outcomes } = report;
  const pair = row => [row.baselineSlot, row.candidateSlot];
  const decision = row => [row.trial, row.evaluator];
  const byTrial = row => row.trial;
  add('report', 'cutoff', report.cutoff);
  add('report', 'gaps', report.gaps);
  list('evidence.observations', report.evidence.observations);
  list('evidence.runs', report.evidence.runs);
  list('evidence.assessments', report.evidence.assessments);
  list('benchmark.slots', benchmark.slots, byTrial);
  list('benchmark.extra', benchmark.extra, byTrial);
  list('benchmark.pairs', benchmark.pairs, pair);
  list('benchmark.partitions', benchmark.partitions, row => [row.partition, row.candidate]);
  list('benchmark.executions', benchmark.executions, row => row.configuration);
  list('benchmark.consumers', benchmark.consumers, byTrial);
  add('benchmark', 'exposure', benchmark.exposure);
  list('disputes', report.disputes);
  for (const dispute of report.disputes) list('disputes.events', dispute.events);
  list('findings', report.findings);
  list('ledger.responses', ledger.responses);
  list('ledger.extra', ledger.extra);
  add('ledger', 'outstanding', ledger.outstanding);
  add('ledger', 'registrationDisputes', ledger.registrationDisputes);
  list('coverage.scenarios', coverage.scenarios);
  list('coverage.encounters', coverage.encounters, row => row.observation);
  add('coverage', 'representativeness', coverage.representativeness);
  list('freshness', report.freshness, row => row.set);
  list('readings.cards', readings.cards, decision);
  list('readings.votes', readings.votes, row => row.response);
  list('contrasts.decisions', contrasts.decisions, decision);
  list('contrasts.sets', contrasts.sets, row => [row.set, row.evaluator]);
  for (const section of ['groups', 'changes', 'agreement']) {
    const name = 'contrasts.' + section;
    for (const { breakdown, rows, ...summary } of contrasts[section]) {
      const { partition, evaluator, left, right } = summary;
      const key = evaluator ? [partition, evaluator] : [partition, left, right];
      add(name, key, summary);
      list(name + '.breakdown', breakdown, row => [...key, row.scenario, row.defect, row.family]);
      if (rows) list(name + '.rows', rows, row => [...key, row.trial]);
    }
  }
  list('outcomes.predictions', outcomes.predictions, row => row.finding);
  list('outcomes.retrospective', outcomes.retrospective, row => row.finding);
  list('outcomes.consumers', outcomes.consumers, byTrial);
  list('outcomes.groups', outcomes.groups, row => [row.partition, row.scenario, row.configuration, row.family]);
  list('preferences', report.preferences, pair);
  list('investigations', report.investigations, row => [row.subject, row.scenario ?? row.trial ?? row.finding]);
  return index;
}

export function changes(issued, current) {
  const before = rows(issued), after = rows(current);
  const result = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const { section, id } = before.get(key) ?? after.get(key);
    const old = before.get(key)?.value ?? null, value = after.get(key)?.value ?? null;
    if (!isDeepStrictEqual(old, value)) result.push({ section, id, old, new: value });
  }
  return result;
}
