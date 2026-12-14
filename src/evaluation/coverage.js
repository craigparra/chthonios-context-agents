import { observationTrial, timeKey } from '../review/corpus.js';
import { methodDigests } from '../scorecard/finding.js';
import { measureOf } from '../scorecard/protocol.js';

function provenance({ measure, unit, value }) {
  return measure === 'evaluation/1/provenance' && unit === 'use' && ['operational', 'simulated'].includes(value)
    ? value : 'unknown';
}

// The sealed design identifies each classification and its reason. Its bound
// history supplies the observation, independently of the coordinator's label.
export function classify({ history }, { design, study }) {
  const remaining = new Map(study.design.cases.map(item => [item.id, item]));
  const cases = design.cases.map(row => {
    const item = remaining.get(row.caseId);
    if (!remaining.delete(row.caseId)) throw new Error('Expected each benchmark case exactly once');
    return { ...row, family: item.family, partition: item.partition };
  });
  if (remaining.size) throw new Error('Missing benchmark case classification');

  const incidents = new Set(), observations = new Set();
  const encounters = design.encounters.map(row => {
    if (incidents.has(row.incident) || observations.has(row.observation)) {
      throw new Error('Repeated encounter incident or observation');
    }
    incidents.add(row.incident);
    observations.add(row.observation);
    const record = history.byId.get(row.observation);
    if (record?.kind !== 'observation' || record.goal !== design.goal ||
        history.participants.get(record.actor)?.type !== 'agent' || timeKey(record.at) > timeKey(design.at)) {
      throw new Error('Expected an earlier encounter observation by an agent for the exact goal');
    }
    const { pos, actor, at, source, circumstances, reason: observationReason } = record;
    return { ...row, pos, actor, at, source, circumstances, observationReason, provenance: provenance(record) };
  });
  return { cases, encounters };
}

// A later assessment can establish an observer's participation. Include cited
// evidence even when a finding's private assessment has not been supplied.
function roles({ history }, { materials, sets }, benchmark) {
  const { study, design, cards } = materials;
  const byActor = new Map();
  function add(actor, role) {
    if (!byActor.has(actor)) byActor.set(actor, new Set());
    byActor.get(actor).add(role);
  }
  add(history.header.panel, 'Panel');
  add(study.design.author, 'Benchmark author');
  add(study.design.assessor, 'Benchmark assessor');
  const commissions = new Set(study.design.cases.map(item => item.commission));
  for (const id of commissions) {
    const { actor, recipient } = history.byId.get(id);
    add(actor, 'Benchmark commissioner');
    add(recipient, 'Benchmark performer');
  }
  const scheduled = new Set(study.slots.map(slot => slot.request.trial));
  const cited = new Set();
  for (const entry of history.entries) {
    if (entry.kind === 'start' && (scheduled.has(entry.id) || commissions.has(entry.commission))) {
      add(entry.actor, 'Benchmark performer');
    }
    if (entry.kind === 'finding' && scheduled.has(entry.target) && methodDigests(entry.method)) {
      add(entry.actor, 'Benchmark assessor');
      for (const id of [...entry.supports, ...entry.refutes]) cited.add(id);
    }
  }
  const missing = new Map();
  for (const slot of benchmark.slots) {
    for (const finding of [slot.primary, ...slot.otherFindings]) {
      if (finding?.card === study.card.digest && !finding.verified) {
        missing.set(slot.trial, Math.max(finding.pos, missing.get(slot.trial) ?? 0));
      }
      for (const { rows } of finding?.criteria ?? []) {
        for (const { record } of rows) if (record.kind === 'observation') cited.add(record.id);
      }
    }
  }
  // Findings omit diagnostics and gaps. Without the private cutoff, any
  // direct observation matching the card before issue could have contributed.
  if (missing.size) {
    const measures = new Set(study.card.definition.criteria
      .filter(({ test }) => test.kind !== 'resource').map(({ test }) => measureOf(test)));
    for (const entry of history.entries) {
      if (entry.kind !== 'observation' || entry.goal !== study.design.goal || !measures.has(entry.measure)) continue;
      const trial = observationTrial(entry, history.byId);
      if (entry.pos < (missing.get(trial) ?? 0)) cited.add(entry.id);
    }
  }
  for (const id of cited) {
    const record = history.byId.get(id);
    add(record.actor, 'Assessment evidence');
    for (const fact of [...(record.supports ?? []), ...(record.refutes ?? [])]) cited.add(fact);
  }
  add(design.coordinator, 'Evaluation coordinator');
  add(design.applyingAgent, 'Applying agent');
  for (const card of cards) add(card.definition.author, 'Card author');
  for (const checker of design.checkers) add(checker.actor, 'Checker');
  for (const rubric of design.rubrics) for (const judge of rubric.judges) add(judge.actor, 'Judge');
  for (const set of sets) {
    add(set.curator, 'Curator');
    for (const answer of set.answers) {
      add(answer.actor, 'Controlled performer');
      add(set[answer.variant].referenceAgent, 'Reference agent');
      add(set[answer.variant].evidenceAgent, 'Evidence agent');
    }
  }
  return byActor;
}

const families = rows => new Set(rows.map(row => row.family)).size;

export function coverage(snapshot, audit, benchmark, disputes) {
  const { materials, finding } = audit;
  const classified = classify(snapshot, materials);
  const actors = roles(snapshot, audit, benchmark);
  const benchmarkFamilies = new Set(classified.cases.map(row => row.family));
  const encounters = classified.encounters.map(row => {
    const overlaps = [...(actors.get(row.actor) ?? [])];
    if (benchmarkFamilies.has(row.family)) overlaps.push('Benchmark family');
    const challenges = disputes.affecting([row.observation, finding.id, finding.target]);
    const independent = row.scenario !== null && row.provenance === 'operational' && !overlaps.length && !challenges.length;
    return { ...row, overlaps, disputes: challenges, independent };
  });
  const resolved = new Map(materials.study.design.candidates.map(({ id }) => [id, new Set()]));
  for (const pair of benchmark.pairs) {
    if (pair.result !== 'unresolved') resolved.get(pair.candidate).add(pair.caseId);
  }
  const scenarios = materials.design.scenarios.map(scenario => {
    const cases = classified.cases.filter(row => row.scenario === scenario.id);
    const incidents = encounters.filter(row => row.independent && row.scenario === scenario.id);
    const operational = { incidents: incidents.length, families: families(incidents) };
    const partitions = [];
    for (const partition of ['development', 'held-out']) {
      const planned = cases.filter(row => row.partition === partition);
      for (const [candidate, tested] of resolved) {
        partitions.push({
          partition, candidate, plannedCases: planned.length, plannedFamilies: families(planned),
          resolvedFamilies: families(planned.filter(row => tested.has(row.caseId))),
        });
      }
    }
    return {
      ...scenario, operational, cases, partitions, absent: !!incidents.length && !cases.length,
      developmentOnly: !!cases.length && cases.every(row => row.partition === 'development'),
      untested: !!cases.length && partitions.every(row => !row.resolvedFamilies),
    };
  });
  const unknown = {
    cases: classified.cases.filter(row => row.scenario === null), encounters: encounters.filter(row => row.scenario === null),
  };
  const representativeness = encounters.some(row => row.independent) ? 'selected incidents only' : 'unknown';
  return { scenarios, encounters, unknown, representativeness };
}
