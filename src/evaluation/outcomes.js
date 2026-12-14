import { producers } from '../review/work.js';
import { traceUses } from '../scorecard/follow.js';
import { refKey } from '../trial/bindings.js';
import { freshness } from './freshness.js';
import { useType } from './preferences.js';

// Use the same reference, digest and ancestry checks as the exposure report.
// Later use matters here even when it does not change the original freshness.
function reservedUses(snapshot, audit, batch) {
  const reserved = new Map();
  if (!audit.sets.length) return reserved;
  for (const [set, { related }] of freshness(snapshot, audit, batch)) {
    for (const row of related) {
      if (!row.origin || row.status !== 'reused') continue;
      if (!reserved.has(row.trial)) reserved.set(row.trial, []);
      reserved.get(row.trial).push({ set, ...row });
    }
  }
  return reserved;
}

// An omitted attachment cannot make another answer solely responsible for a
// shared use. Look up scheduled identities before consulting assessments.
function consumerIndex(snapshot, audit, benchmark, batch) {
  const { history, trials } = snapshot;
  const { byId } = history;
  const reserved = reservedUses(snapshot, audit, batch);
  const controlledTrials = new Set(audit.sets.flatMap(set => set.answers.map(answer => answer.trial)));
  const answers = new Map();
  const { expectation } = benchmark.registration.card.definition;
  for (const slot of benchmark.slots) {
    const requested = byId.get(slot.commission).requested;
    for (const output of new Set([requested, expectation?.output])) {
      if (output !== undefined) answers.set(refKey({ trial: slot.trial, output }), slot);
    }
  }
  const finishes = new Map();
  for (const entry of history.entries) if (entry.kind === 'finish') finishes.set(entry.trial, entry);
  const consumers = new Map();
  for (const { id, inputs, goal, status, reasons } of trials.values()) {
    const { outputs, unknown } = producers(trials, id);
    const exposure = reserved.get(id) ?? [];
    const start = byId.get(id), finish = finishes.get(id) ?? null;
    const links = [];
    const direct = new Set(inputs?.map(refKey));
    for (const ref of outputs) {
      const slot = answers.get(refKey(ref));
      if (!slot) continue;
      const { primary } = slot;
      const timing = primary ? (start.pos > primary.pos ? 'subsequent' : 'prior') : null;
      // The follow-up tracer only visits the named output under the exact goal.
      const linkReasons = [...slot.reasons];
      if (!expectation) linkReasons.push('no-expectation');
      else {
        if (goal !== expectation.goal) linkReasons.push('goal-mismatch');
        if (ref.output !== expectation.output) linkReasons.push('output-mismatch');
      }
      links.push({
        slot: slot.number, producer: slot.trial, output: ref.output, direct: direct.has(refKey(ref)),
        finding: primary?.id ?? null, verified: !!primary?.verified, status: primary?.prediction?.status ?? null,
        issuedAt: primary?.at ?? null, timing, eligible: false, reasons: linkReasons,
      });
    }
    if (!links.length && !exposure.length) continue;
    const shared = new Set(links.map(link => link.slot)).size > 1;
    const controlled = controlledTrials.has(id) || exposure.length > 0;
    const attributed = !!links.length && !shared && !controlled && !unknown.length;
    const dependencies = new Set([id]);
    if (finish) dependencies.add(finish.id);
    for (const ref of outputs) {
      dependencies.add(ref.trial);
      dependencies.add(finishes.get(ref.trial).id);
    }
    consumers.set(id, {
      trial: id, goal, start, finish, inputs, producers: outputs, unknown, authority: { status, reasons },
      beforeRegistration: start.pos < audit.finding.pos, shared, controlled, exposure, attributed, links,
      dependencies: [...dependencies],
    });
  }
  return consumers;
}

function localEvidence({ history }, { assessment }) {
  const { card, trial, request, criteria } = assessment;
  const roles = new Map();
  function exclude(actor, role) {
    if (!roles.has(actor)) roles.set(actor, new Set());
    roles.get(actor).add(role);
  }
  exclude(history.header.panel, 'Panel');
  exclude(trial.actor, 'Producer');
  exclude(card.definition.author, 'Card author');
  exclude(request.actor, 'Assessor');
  const required = new Set(), observations = new Set();
  for (const criterion of criteria) {
    for (const { record, decision } of criterion.rows) {
      if (record.kind !== 'observation' || decision === 'excluded') continue;
      if (criterion.required) required.add(record.id);
      observations.add(record.id);
    }
  }
  // Include the contributors of evidence cited by local judgements.
  for (const id of observations) {
    const record = history.byId.get(id);
    exclude(record.actor, record.measure.startsWith('judgement/') ? 'Local judgement' : 'Local measurement');
    for (const fact of [...(record.supports ?? []), ...(record.refutes ?? [])]) observations.add(fact);
  }
  return { roles, required };
}

function independent(use, remaining, context) {
  const { snapshot, row, consumer, roles, disputes, registration, originalVerdict } = context;
  const { start, finish, beforeRegistration, authority, controlled, shared, attributed } = consumer;
  const link = consumer.links.find(item => item.slot === row.slot && item.output === row.expectation.output);
  const exclusions = [...new Set([...roles.keys(), start.actor])];
  const overlaps = [];
  const evidence = [...(use.condition?.rows ?? []), ...use.outcome.rows];
  for (const { record, decision } of evidence) {
    const { actor, id } = record;
    if (decision !== 'excluded') continue;
    const reasons = [...(roles.get(actor) ?? [])];
    if (actor === start.actor) reasons.push('Consumer');
    overlaps.push({ actor, observation: id, reasons });
  }

  const reasons = [...row.reasons];
  if (disputes.affecting(consumer.dependencies).length) reasons.push('disputed-use');
  if (shared) reasons.push('shared-use');
  if (controlled) reasons.push('controlled-material');
  if (use.unknown.length) reasons.push('unknown-inputs');
  if (authority.status !== 'within') reasons.push('invalid-use-authority');
  if (use.timing === 'prior') reasons.push('prior-use');
  if (!use.completed) reasons.push('unfinished-use');

  // A dispute may leave the same conclusion independently corroborated.
  // It cannot resolve a conflict or supply missing proof of applicability.
  const { condition, outcome } = remaining;
  if (condition?.status !== use.condition?.status) reasons.push('disputed-condition');
  else if (condition && !['met', 'missed'].includes(condition.status)) reasons.push('unresolved-condition');
  if (condition?.status !== 'missed') {
    if (outcome.status !== use.outcome.status) reasons.push('disputed-outcome');
    else if (!['met', 'missed'].includes(outcome.status)) reasons.push('unresolved-outcome');
  }
  const verdict = reasons.length ? 'unresolved' : remaining.verdict;
  if (verdict === 'outside') reasons.push('outside-condition');
  const records = [...(condition?.rows ?? []), ...outcome.rows].filter(item => item.decision !== 'excluded');
  const evidenceBeforeRegistration = !!records.length && records.every(item => item.record.pos < registration.pos);
  const provenance = useType(snapshot, use.trial, exclusions, disputes);
  // A condition or outcome cannot serve as its own provenance observation.
  const measured = new Set(evidence.map(item => item.record.id));
  if (provenance.evidence.some(item => measured.has(item.record.id))) {
    provenance.type = 'unknown';
    provenance.reasons.push('overlapping-provenance');
  }
  const typeBeforeRegistration = provenance.type !== 'unknown' && provenance.evidence
    .filter(item => !item.reasons.length).every(item => item.record.pos < registration.pos);
  const affected = disputes.affecting([...row.dependencies, ...consumer.dependencies, ...evidence.map(item => item.record.id)]);
  const eligible = verdict === 'supports' || verdict === 'contradicts';
  Object.assign(link, { verdict, eligible, type: provenance.type, reasons, retrospective: row.retrospective });
  return {
    ...use, slot: row.slot, finding: row.finding, producer: row.producer, retrospective: row.retrospective,
    start, finish, beforeRegistration, evidenceBeforeRegistration, direct: link.direct, shared, controlled,
    type: provenance.type, typeEvidence: provenance.evidence, typeReasons: provenance.reasons, typeBeforeRegistration,
    attributed, authority, exclusions, overlaps, disputes: affected, reasons, originalVerdict, eligible,
    undisputed: { condition, outcome }, verdict,
  };
}

function trace(snapshot, audit, slot, application, consumers, disputes, undisputed) {
  const { assessment, finding } = application;
  const { status, expectation } = assessment.prediction;
  const { roles, required } = localEvidence(snapshot, application);
  const dependencies = [audit.finding.id, audit.finding.target, slot.trial, slot.finish.id, finding.id, ...required];
  const challenges = disputes.affecting(dependencies);
  const reasons = [...slot.reasons];
  if (challenges.length) reasons.push('disputed-assessment-evidence');
  const row = {
    slot: slot.number, producer: slot.trial, finding: finding.id, issuedAt: finding.at, position: finding.pos,
    issue: assessment.issue, evidence: assessment.evidence, beforeRegistration: finding.pos < audit.finding.pos,
    status, expectation, retrospective: status !== 'issued', eligible: !reasons.length,
    reasons, disputes: challenges, dependencies,
  };
  const all = traceUses(snapshot, application, expectation, roles.keys(), () => true);
  const clean = disputes.records.length
    ? traceUses(snapshot, application, expectation, roles.keys(), undisputed) : all;
  const original = new Map(slot.followUp.uses.map(use => [use.trial, use.verdict]));
  const uses = all.uses.map((use, i) => independent(use, clean.uses[i], {
    snapshot, row, consumer: consumers.get(use.trial), roles, disputes, registration: audit.finding,
    originalVerdict: original.get(use.trial) ?? null,
  }));
  const supported = uses.some(use => use.verdict === 'supports');
  const contradicted = uses.some(use => use.verdict === 'contradicts');
  const result = supported ? (contradicted ? 'mixed' : 'supportOnly')
    : (contradicted ? 'contradictionOnly' : 'noQualifyingResult');
  return { ...row, uses, unknownInputs: all.unknownInputs, result, noObservedUse: !uses.length };
}

function useCounts() {
  const counts = () => ({ supports: 0, contradicts: 0, outside: 0, unresolved: 0 });
  return { ...counts(), byType: { operational: counts(), simulated: counts(), unknown: counts() } };
}

function groupFor(groups, slot, scenario) {
  const { partition, configuration, family } = slot;
  const key = JSON.stringify([partition, scenario, configuration, family]);
  if (!groups.has(key)) groups.set(key, {
    partition, scenario, configuration, family, slots: [],
    predictions: { issued: 0, noQualifyingResult: 0, noObservedUse: 0, supportOnly: 0, contradictionOnly: 0, mixed: 0 },
    uses: useCounts(), retrospective: useCounts(),
  });
  return groups.get(key);
}

export function outcomes(snapshot, audit, benchmark, batch, disputes) {
  const consumers = consumerIndex(snapshot, audit, benchmark, batch);
  const applications = new Map(batch.applications.map(item => [item.finding.id, item]));
  const scenarios = new Map(audit.materials.design.cases.map(item => [item.caseId, item.scenario]));
  const predictions = [], retrospective = [], groups = new Map();
  const suspended = new Set();
  if (disputes.records.length) {
    for (const entry of snapshot.history.entries) {
      if (entry.kind === 'observation' && disputes.affecting([entry.id]).length) suspended.add(entry.id);
    }
  }
  const undisputed = record => !suspended.has(record.id);
  for (const slot of benchmark.slots) {
    const group = groupFor(groups, slot, scenarios.get(slot.caseId));
    const { primary } = slot;
    const status = primary?.prediction?.status ?? (primary ? 'unverified' : 'unassessed');
    group.slots.push({ slot: slot.number, finding: primary?.id ?? null, status });
    if (!primary?.verified) continue;
    const application = applications.get(primary.id);
    const { expectation } = primary.prediction;
    if (status !== 'issued' && !(slot.eligible && primary.summary === 'missed' && expectation &&
      application.assessment.trial.outputs.includes(expectation.output))) continue;
    const row = trace(snapshot, audit, slot, application, consumers, disputes, undisputed);
    if (row.retrospective) {
      if (row.uses.length || row.unknownInputs.length) retrospective.push(row);
    } else {
      predictions.push(row);
      group.predictions.issued++;
      group.predictions[row.result]++;
      if (row.noObservedUse) group.predictions.noObservedUse++;
    }
    // Shared and uncertain uses remain visible once in the consumer index.
    const counts = row.retrospective ? group.retrospective : group.uses;
    for (const use of row.uses) {
      if (!use.attributed) continue;
      counts[use.verdict]++;
      counts.byType[use.type][use.verdict]++;
    }
  }
  return { predictions, consumers: [...consumers.values()], retrospective, groups: [...groups.values()] };
}
