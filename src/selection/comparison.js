import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { classify } from '../evaluation/coverage.js';
import { observationTrial, timeKey } from '../review/corpus.js';
import { methodDigests } from '../scorecard/finding.js';
import { verifyPrefix } from '../trial/history.js';
import { authority, identityKey } from './policy.js';
import { commonFields, digest, identitySchema, instant, text } from './protocol.js';

const reference = z.strictObject({ id: text, digest });
const comparisonSchema = z.strictObject({
  format: z.literal('chthonios-selection-comparison/1'), ...commonFields,
  policy: text, study: reference, audit: reference, incumbent: identitySchema, challenger: identitySchema,
  explored: z.array(z.strictObject({ alternative: text, studies: z.array(text), reason: text })),
  nomination: text, hypothesis: text, counterexample: text,
  attestations: z.array(z.strictObject({ family: text, reason: text })).min(1),
  scenarios: z.array(z.strictObject({ id: text, circumstance: text, reason: text })).min(1),
  representativeness: text, limitations: text, uncovered: z.array(text),
  qualifiesAt: instant, trialClosesAt: instant, reviewAt: instant,
});

// Every issued finding ends in LF. A byte prefix one byte shorter can still
// parse to the same position, but it omits part of the issued record.
function includesFinding(snapshot, prefix, pos) {
  return prefix.pos > pos || (prefix.pos === pos && snapshot.bytes[prefix.length - 1] === 10);
}

function checkChain(view, policy, request, study, audit) {
  const { snapshot, events } = view;
  const { byId, entries } = snapshot.history;
  const { key, terms, ...declaration } = policy;
  const issued = events.get(policy.id);
  if (request.policy !== policy.id || issued?.record.action !== 'define' || issued.record.scope !== key ||
      !isDeepStrictEqual(issued.record.request, declaration)) throw new Error('Expected the verified panel policy');
  if (!isDeepStrictEqual(request.prefix, snapshot.prefix)) throw new Error('Expected the exact comparison prefix');
  let latest;
  for (const entry of entries) {
    if (entry.kind !== 'finding') continue;
    const match = /^selection\/1\/([^/]+)\/([0-9a-f]{64})\/([0-9a-f]{64})$/.exec(entry.method);
    if (!match || match[2] !== key) continue;
    latest = events.get(entry.id);
    if (latest?.record.digest !== match[3]) throw new Error('Missing earlier selection event');
    if (latest.record.action === 'define' && entry.pos > issued.finding.pos) throw new Error('Superseded policy');
  }
  if (!latest || latest.record.digest !== request.previous) throw new Error('Stale selection predecessor');
  const decision = authority(snapshot, policy, { ...request, action: 'register' });
  if (decision.status !== 'within') throw new Error('Registration outside mandate: ' + decision.reasons.join(', '));

  if (study?.digest !== request.study.digest || audit?.registration.digest !== request.audit.digest ||
      audit.materials.study.digest !== study.digest || study.design.goal !== policy.scope.goal ||
      study.design.corpus !== policy.scope.corpus) throw new Error('Expected matching study and audit');
  verifyPrefix(snapshot, study.prefix);
  verifyPrefix(snapshot, audit.registration.prefix);
  const benchmark = byId.get(request.study.id);
  if (!includesFinding(snapshot, study.prefix, issued.finding.pos) ||
      !includesFinding(snapshot, audit.registration.prefix, benchmark.pos) ||
      !includesFinding(snapshot, request.prefix, audit.finding.pos)) {
    throw new Error('Expected policy, study, audit and comparison in order');
  }
  const closes = timeKey(audit.materials.design.closesAt);
  const qualifies = timeKey(request.qualifiesAt);
  const trial = timeKey(request.trialClosesAt);
  const review = timeKey(request.reviewAt);
  if (timeKey(request.at) >= closes || closes > qualifies || qualifies >= trial || trial >= review ||
      review > timeKey(policy.reviewAt)) throw new Error('Comparison outside collection or review window');
}

function reservations(study, audit) {
  const ids = study.slots.map(slot => slot.request.trial);
  for (const assignment of audit.assignments) {
    ids.push(assignment.id);
    for (const response of assignment.responses) ids.push(response.id);
  }
  return ids;
}

// Include scheduled records even though they have no entry in the review yet.
function reserve(view, request, study, audit) {
  const { header, byId, participants } = view.snapshot.history;
  const used = new Set([header.corpus, ...participants.keys(), ...header.sources.map(item => item.id), ...byId.keys()]);
  for (const other of view.studies.values()) {
    if (other !== study) for (const { request } of other.slots) used.add(request.trial);
  }
  for (const other of view.audits.values()) {
    if (other === audit) continue;
    for (const assignment of other.assignments) {
      used.add(assignment.id);
      for (const response of assignment.responses) used.add(response.id);
    }
  }
  for (const { record } of view.events.values()) {
    if (record.action === 'register' &&
        (record.request.study.id === request.study.id || record.request.audit.id === request.audit.id)) {
      throw new Error('Comparison requires a newly registered study and audit');
    }
  }
  const ids = reservations(study, audit);
  for (const id of [request.id, ...ids]) {
    if (used.has(id)) throw new Error('Reserved selection ID already in use');
    used.add(id);
  }
  return ids;
}

// Run again on extended histories. A newly attached receipt can expose a
// preparation that preceded registration despite a later start.
export function registrationIssues({ snapshot, studies, audits, batch }, round) {
  const study = studies.get(round.studyId);
  const audit = audits.get(round.auditId);
  const { entries, byId } = snapshot.history;
  const issues = new Set();
  const trials = new Set(study.slots.map(slot => slot.request.trial));
  const commissions = new Set(study.design.cases.map(item => item.commission));
  const assignments = new Set();
  const controlled = new Set();
  const readings = new Set();
  for (const { id, trial, actor, responses } of audit.assignments) {
    assignments.add(id);
    controlled.add(trial);
    if (byId.has(id)) issues.add('reserved-assignment-id');
    for (const response of responses) {
      readings.add(JSON.stringify([trial, actor, response.measure, response.unit]));
      const entry = byId.get(response.id);
      if (entry && entry.pos <= round.registeredPos) issues.add('early-response');
      if (entry && entry.kind !== 'observation') issues.add('reserved-response-id');
    }
  }
  for (const id of trials) {
    const start = byId.get(id);
    if (start && start.kind !== 'start') issues.add('reserved-trial-id');
    const receipt = batch.runs.get(id)?.execution.receipt;
    if (receipt && !includesFinding(snapshot, receipt.prefix, round.registeredPos)) issues.add('early-preparation');
  }
  for (const entry of entries) {
    if (entry.pos > round.registeredPos) break;
    if (entry.kind === 'start' && (trials.has(entry.id) || commissions.has(entry.commission))) issues.add('early-start');
    if (entry.kind === 'finding' && (trials.has(entry.target) || controlled.has(entry.target)) &&
        methodDigests(entry.method)) issues.add('early-assessment');
    if (entry.kind === 'observation') {
      const trial = observationTrial(entry, byId);
      if (readings.has(JSON.stringify([trial, entry.actor, entry.measure, entry.unit])) ||
          (entry.circumstances.startsWith('evaluation/1/') && assignments.has(entry.circumstances.split('/')[2]))) {
        issues.add('early-response');
      }
    }
  }
  return [...issues];
}

function workComparison(policy, study, incumbent, challenger) {
  const { design, conditions, card } = study;
  if (design.candidates.length !== 1 || card.digest !== policy.cardDigest ||
      !isDeepStrictEqual(card.definition.expectation, policy.expectation)) throw new Error('Expected two configurations and fixed card');
  let differences;
  for (const condition of conditions) {
    const baseline = condition.configuration === design.baseline.id;
    const inputs = condition.inputs.filter(input => input.scope === 'shared')
      .map(({ ref, path, sha256 }) => ({ ref, path, sha256 }));
    const identity = {
      role: 'work', inputs, instructions: condition.instructions, settings: condition.settings,
      runtimeSeeds: design.runtimeSeeds ?? null,
    };
    if (!isDeepStrictEqual(identity, baseline ? incumbent : challenger)) throw new Error('Work identity mismatch');
    if (baseline) continue;
    if (differences && !isDeepStrictEqual(differences, condition.differences)) {
      throw new Error('Expected the same reusable change on every case');
    }
    differences = condition.differences;
  }
  const shared = new Set(incumbent.inputs.map(input => input.path));
  if (design.candidates[0].replacements?.some(input => !shared.has(input.path))) {
    throw new Error('Cannot change a case-specific input');
  }
  if (differences.some(row => !policy.changes.includes(row.field)) ||
      (!isDeepStrictEqual(incumbent.inputs, challenger.inputs) && !policy.changes.includes('inputs'))) {
    throw new Error('Change outside policy');
  }
  return differences;
}

function resolveComparison(policy, current, request, study, audit) {
  const { incumbent, challenger } = request;
  const { role, rubricDigest } = policy.scope;
  const expected = typeof current === 'string' ? current : identityKey(current);
  if (incumbent.role !== role || challenger.role !== role || identityKey(incumbent) !== expected ||
      identityKey(challenger) === expected) throw new Error('Expected the incumbent and a distinct challenger');
  if (role === 'work') return workComparison(policy, study, incumbent, challenger);
  if (role === 'card') {
    const cards = new Set(audit.materials.cards.map(card => card.digest));
    if (!cards.has(incumbent.digest) || !cards.has(challenger.digest)) throw new Error('Expected registered cards');
  } else {
    const rubric = audit.materials.design.rubrics.find(item => item.measure === 'judgement/' + rubricDigest);
    for (const judge of [incumbent, challenger]) {
      if (!rubric || judge.rubricDigest !== rubricDigest || judge.unit !== rubric.unit ||
          !rubric.judges.some(item => item.actor === judge.actor && (item.persona ?? null) === judge.persona)) {
        throw new Error('Expected both assigned judges on the registered rubric');
      }
    }
  }
  return [{ field: role, baseline: incumbent, candidate: challenger }];
}

function sample(snapshot, audit, request, scope) {
  const { materials, sets } = audit;
  const { cases, encounters } = classify(snapshot, materials);
  const expected = new Set(materials.design.scenarios.map(row => row.id));
  const mapping = new Map();
  for (const { id, circumstance } of request.scenarios) {
    if (!expected.delete(id)) throw new Error('Unknown or repeated audit scenario');
    mapping.set(id, circumstance);
  }
  if (expected.size) throw new Error('Missing scenario mapping');
  const families = new Map();
  function assign(row) {
    const { family, partition, scenario } = row;
    const circumstance = mapping.get(scenario) ?? null;
    if (partition === 'held-out' && !circumstance) throw new Error('Unclassified reserved material');
    const prior = families.get(family);
    if (prior && (prior.partition !== partition || prior.circumstance !== circumstance) &&
        [prior.circumstance, circumstance].includes(scope.circumstance)) {
      throw new Error('Relevant family split across circumstances or partitions');
    }
    families.set(family, { partition, circumstance });
    return { ...row, circumstance };
  }
  const relevant = row => row.partition === 'held-out' && row.circumstance === scope.circumstance;
  const classified = cases.map(assign);
  const controls = sets.map(({ id, family, partition, scenario, defect, commission, unseenReason }) =>
    assign({ id, family, partition, scenario, defect, commission, unseenReason: unseenReason ?? null }));
  const selectedCases = classified.filter(relevant);
  const selectedControls = controls.filter(relevant);
  if (!selectedControls.length || (scope.role === 'work' && !selectedCases.length)) {
    throw new Error('Missing reserved sample for the circumstance');
  }
  const required = new Set([...selectedCases, ...selectedControls].map(item => item.family));
  for (const item of request.attestations) {
    if (!required.delete(item.family)) throw new Error('Unknown or repeated family attestation');
  }
  if (required.size) throw new Error('Missing family attestation');
  const other = {
    cases: classified.filter(row => !relevant(row)), controls: controls.filter(row => !relevant(row)),
    encounters: encounters.map(row => ({ ...row, circumstance: mapping.get(row.scenario) ?? null })),
  };
  return { cases: selectedCases, controls: selectedControls, other };
}

export function registerRound(view, policy, incumbent, declaration) {
  const request = comparisonSchema.parse(declaration);
  const study = view.studies.get(request.study.id);
  const audit = view.audits.get(request.audit.id);
  checkChain(view, policy, request, study, audit);
  const differences = resolveComparison(policy, incumbent, request, study, audit);
  const reservations = reserve(view, request, study, audit);
  const round = {
    ...request, studyId: request.study.id, auditId: request.audit.id, differences,
    ...sample(view.snapshot, audit, request, policy.scope),
    commissions: [...study.design.cases, ...audit.sets].map(item => item.commission),
    reservations, starts: policy.scope.role === 'work' ? study.slots.map(slot => slot.request.trial) : [],
    registeredPos: request.prefix.pos + 1,
  };
  const reasons = registrationIssues(view, round);
  if (reasons.length) throw new Error('Comparison follows results: ' + reasons.join(', '));
  return round;
}
