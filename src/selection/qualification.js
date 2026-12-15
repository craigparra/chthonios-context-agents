import { disputes } from '../evaluation/disputes.js';
import { buildReport } from '../evaluation/review.js';
import { timeKey } from '../review/corpus.js';
import { check } from '../scorecard/criteria.js';
import { measureOf } from '../scorecard/protocol.js';
import { registrationIssues } from './comparison.js';
import { dependencies } from './dependencies.js';
import { restrictBatch } from './evidence.js';
import { familyGate } from './families.js';
import { freshness } from './freshness.js';

const unique = values => [...new Set(values)];

function boundary({ entries }, instant) {
  const deadline = timeKey(instant);
  const closing = entries.find(entry => timeKey(entry.at) >= deadline);
  if (!closing) return null;
  const { id, at, pos } = closing;
  return { id, at, pos };
}

// Keep the accepted history for current disputes and later discoveries, but
// never let a late execution, finding or its bindings complete a comparison.
// The evaluation ledger applies its own (possibly earlier) closing position.
function cohort(view, study, audit, before) {
  const { runs, applications } = view.batch;
  const batch = restrictBatch({
    runs: new Map([...runs].filter(([, run]) => run.execution.finish.pos < before)),
    applications: applications.filter(({ finding }) => finding.pos < before),
  }, new Set(study.slots.map(slot => slot.request.trial)));
  return buildReport(view.snapshot, audit, study, batch);
}

function resultFor(left, right) {
  if (right) return left ? 'tie' : 'win';
  return left ? 'loss' : 'both-missed';
}

function compare(snapshot, identity, left, right, reasons, ids) {
  const evidence = dependencies(snapshot, ids);
  if (evidence.disputes.length) reasons.push('disputed-evidence');
  const result = reasons.length ? 'unresolved' : resultFor(left, right);
  return {
    ...identity, result, reasons: unique(reasons), dependencies: evidence.ids, disputes: evidence.disputes,
  };
}

function checkSlot(slot, { policy, round, before, judges }) {
  const { trial, start, finish, controls, primary } = slot;
  const reasons = [];
  const ids = [trial];
  const receipt = controls.prepared;
  if (!slot.eligible) reasons.push('ineligible-slot');
  if (receipt && (receipt.prefix.pos < round.registeredPos || receipt.prefix.pos >= before ||
      timeKey(receipt.at) < timeKey(round.at) || timeKey(receipt.at) >= timeKey(round.qualifiesAt))) {
    reasons.push('preparation-outside-window');
  }
  if (start && (start.pos <= round.registeredPos || start.pos >= before)) reasons.push('start-outside-window');
  if (finish) {
    ids.push(finish.id);
    if (!start || finish.pos <= start.pos || finish.pos >= before) reasons.push('finish-outside-window');
    if (!finish.outputs.includes(policy.expectation.output)) reasons.push('missing-output');
  }
  if (primary) {
    ids.push(primary.id);
    if (primary.pos >= before || !finish || primary.pos <= finish.pos) reasons.push('finding-outside-window');
    if (primary.evidence && (primary.evidence.pos < finish?.pos || primary.evidence.pos >= before ||
        primary.issue.pos >= primary.pos)) reasons.push('evidence-outside-window');
  }
  for (const criterion of primary?.criteria ?? []) {
    if (!criterion.required) continue;
    if (!['met', 'missed'].includes(criterion.status)) reasons.push('unresolved-criterion');
    for (const { record, decision } of criterion.rows) {
      if (decision === 'gap') reasons.push('incomplete-criterion');
      if (decision === 'excluded' || record.kind !== 'observation') continue;
      ids.push(record.id);
      if (record.pos <= round.registeredPos || record.pos >= before) reasons.push('evidence-outside-window');
      if (record.measure.startsWith('judgement/') && !judges.some(judge =>
        judge.actor === record.actor && judge.persona === (record.persona ?? null) &&
        judge.unit === record.unit && 'judgement/' + judge.rubricDigest === record.measure)) {
        reasons.push('uncontrolled-judge');
      }
    }
  }
  for (const { measure, unit, source, maximum } of policy.ceilings) {
    const samples = (slot.measurements ?? []).filter(row =>
      row.measure === measure && row.unit === unit && row.source === source);
    if (samples.length !== 1) reasons.push('unverified-ceiling');
    else if (samples[0].value > maximum) reasons.push('ceiling-exceeded');
  }
  return { ids, reasons };
}

function workPairs({ snapshot, report, round, ...rest }) {
  const { pairs, slots } = report.benchmark;
  const selected = new Set(round.cases.map(row => row.caseId));
  return pairs.filter(pair => selected.has(pair.caseId)).map(pair => {
    const { family, caseId, repetition, baselineSlot, candidateSlot } = pair;
    const left = slots[baselineSlot - 1], right = slots[candidateSlot - 1];
    const checks = [left, right].map(slot => checkSlot(slot, { round, ...rest }));
    const reasons = checks.flatMap(item => item.reasons);
    if (pair.result === 'unresolved') reasons.push('unresolved-pair');
    if (pair.gaps.length) reasons.push('incomplete-conditions');
    const identity = { family, caseId, repetition, baselineSlot, candidateSlot, pair };
    return compare(snapshot, identity, pair.baselineStatus === 'met', pair.candidateStatus === 'met',
      reasons, checks.flatMap(item => item.ids));
  });
}

function workJudges(study, audit) {
  const required = new Set(study.card.definition.criteria
    .filter(item => item.required && item.test.kind === 'judgement').map(item => measureOf(item.test)));
  return audit.materials.design.rubrics.filter(item => required.has(item.measure))
    .flatMap(({ measure, unit, judges }) => judges.map(({ actor, persona }) => ({
      role: 'judge', actor, persona: persona ?? null, unit, rubricDigest: measure.slice('judgement/'.length),
    })));
}

function key({ set, variant, trial }, { card, actor, persona, rubric }) {
  return JSON.stringify([set, variant, trial, card ?? null, actor ?? null, persona ?? null, rubric ?? null]);
}

// A card's Phase 2.5 decision includes diagnostic responses for display.
// Only its required criteria (and their citations) determine reliance.
function decisionIndex({ contrasts, readings, ledger }) {
  const responses = new Map(ledger.responses.map(row => [row.id, row]));
  const decisions = new Map(contrasts.decisions.map(row => [key(row, row.evaluator), row]));
  const cards = new Map(readings.cards.map(row => [key(row, row.evaluator), row]));
  return function reading(set, answer, identity) {
    const { trial, references } = answer;
    const { digest: card, actor, persona, rubricDigest: rubric, unit } = identity;
    const id = key({ set, trial, variant: answer.variant }, { card, actor, persona, rubric });
    const reference = card ? references.overall :
      references.rubrics.find(row => row.measure === 'judgement/' + rubric)?.observation;
    const row = decisions.get(id);
    if (!row || !reference || row.reference.id !== reference.id) {
      return { decision: null, evidence: [], reasons: ['missing-control'] };
    }
    const required = cards.get(id)?.criteria.filter(item => item.required);
    const evidence = required ? required.flatMap(item => item.responses.map(record => record.id)) : row.evidence;
    const reasons = [];
    if (!row.independent || !row.eligible || row.correct === null) reasons.push('unresolved-control');
    if (required?.some(item => !['met', 'missed'].includes(item.status))) reasons.push('unresolved-control-criterion');
    if (!card) {
      const vote = responses.get(evidence[0])?.observation;
      if (vote?.unit !== unit || (vote.persona ?? null) !== persona) reasons.push('wrong-vote');
    }
    return { decision: row, evidence: [reference.id, ...evidence], reasons };
  };
}

function controlsFor({ snapshot, policy, round, audit, report, judges }) {
  const role = policy.scope.role;
  const work = role === 'work';
  const identities = work ? [{ role: 'card', digest: policy.cardDigest }, ...judges] :
    [round.incumbent, round.challenger];
  const reading = decisionIndex(report);
  const selected = new Set(round.controls.map(item => item.id));
  const rows = [];
  const truth = new Set();
  for (const set of audit.sets) {
    if (!selected.has(set.id)) continue;
    for (const answer of set.answers) {
      const { trial, variant } = answer;
      const { finish } = audit.materials.controls.runs.get(trial).execution;
      const checks = identities.map(identity => reading(set.id, answer, identity));
      const decisions = checks.map(item => item.decision);
      const reasons = checks.flatMap(item => item.reasons);
      if (set.gaps.some(gap => gap.trial === trial && policy.protected.includes(gap.field))) {
        reasons.push('incomplete-control-conditions');
      }
      if (work && decisions.some(row => row?.correct === false)) reasons.push('incorrect-control');
      const identity = { set: set.id, family: set.family, defect: set.defect, trial, variant, decisions };
      const ids = [trial, finish.id, ...checks.flatMap(item => item.evidence)];
      const row = compare(snapshot, identity, decisions[0]?.correct, decisions.at(-1)?.correct, reasons, ids);
      if (role === 'judge' && row.result !== 'unresolved') truth.add(decisions[0].reference.value);
      rows.push(row);
    }
  }

  const reasons = unique(rows.flatMap(item => item.reasons));
  if (role === 'judge' && truth.size !== 2) reasons.push('missing-reference-value');
  const defects = policy.defects.map(({ id }) => {
    const sample = rows.filter(item => item.defect === id);
    const scheduled = unique(sample.map(row => row.family));
    const independent = scheduled.filter(family => !sample.some(row => row.family === family && row.result === 'unresolved'));
    return { id, scheduled, independent, minimum: policy.minimum.controls };
  });
  if (defects.some(item => item.independent.length < item.minimum)) reasons.push('insufficient-controls');
  return { rows, defects, reasons, ledger: report.ledger, decisions: report.contrasts.decisions };
}

// A favourable forecast cannot erase an adverse operational reading. Preserve
// the original evaluation alongside the independent policy tests on those uses.
function protectedOutcomes({ snapshot, policy, report, round }) {
  const challenges = disputes(snapshot);
  const candidate = new Set(report.benchmark.pairs
    .filter(pair => round.cases.some(item => item.caseId === pair.caseId)).map(pair => pair.candidateSlot));
  const rows = [];
  for (const prediction of report.outcomes.predictions) {
    if (!candidate.has(prediction.slot)) continue;
    for (const use of prediction.uses) {
      const operational = use.typeEvidence.some(({ record, reasons }) =>
        record.value === 'operational' && reasons.every(reason => reason === 'disputed-provenance'));
      if (!operational || !use.attributed || !use.completed || use.timing !== 'subsequent' ||
          use.authority.status !== 'within') continue;
      const context = { snapshot, trial: use.trial, exclude: new Set(use.exclusions) };
      const condition = policy.when ? check({ ...policy.when, kind: 'value', op: 'eq', target: true }, context) : null;
      const tests = [policy.outcome, ...policy.safeguards].map(test => check(test, context));
      const possible = condition => !condition || condition.rows.some(row => row.decision === 'pass');
      const failed = test => test.rows.some(row => row.decision === 'fail');
      const adverse = (possible(use.condition) && failed(use.outcome)) || (possible(condition) && tests.some(failed));
      // Only unchallenged observations can establish a breach, but removing a
      // disputed observation must never turn a conflict into a favourable use.
      const supported = (test, decision) => test.rows.some(row =>
        row.decision === decision && !challenges.affecting([row.record.id]).length);
      const applies = !condition || (condition.status === 'met' && supported(condition, 'pass'));
      const confirmed = applies && tests.some(test => test.status === 'missed' && supported(test, 'fail'));
      const breach = use.type === 'operational' && !challenges.affecting([use.trial, use.finish.id]).length &&
        (use.verdict === 'contradicts' || confirmed);
      rows.push({ trial: use.trial, producer: prediction.producer, condition, tests, breach, adverse });
    }
  }
  return rows;
}

export function qualify(view, policy, round) {
  const { snapshot } = view;
  const study = view.studies.get(round.studyId);
  const audit = view.audits.get(round.auditId);
  const closing = boundary(snapshot.history, round.qualifiesAt);
  const before = closing?.pos ?? Infinity;
  const report = cohort(view, study, audit, before);
  const work = policy.scope.role === 'work';
  const judges = work ? workJudges(study, audit) : [];
  const context = { snapshot, policy, round, study, audit, report, before, judges };
  const controls = controlsFor(context);
  const rows = work ? workPairs(context) : controls.rows;
  const fresh = freshness(view, round);
  const reasons = [...registrationIssues(view, round), ...fresh.reasons, ...controls.reasons];
  const protectedUses = work ? protectedOutcomes(context) : [];
  if (protectedUses.some(row => row.breach)) reasons.push('protected-breach');
  if (protectedUses.some(row => row.adverse && !row.breach)) reasons.push('unresolved-adverse-outcome');

  const decisive = dependencies(snapshot, [...rows, ...controls.rows].flatMap(row => row.dependencies));
  const required = dependencies(snapshot, [policy.id, round.studyId, round.auditId, round.id, ...decisive.ids]);
  if (required.disputes.length) reasons.push('disputed-dependency');
  const actors = new Set(decisive.actors);
  if (policy.scope.role !== 'judge') {
    actors.add(audit.materials.design.applyingAgent);
    const cards = work ? [policy.cardDigest] : [round.incumbent.digest, round.challenger.digest];
    for (const card of audit.materials.cards) if (cards.includes(card.digest)) actors.add(card.definition.author);
  }
  const { families, wins } = policy.minimum;
  const gate = familyGate(rows, { minimum: families, wins, closed: !!closing, reasons });
  const { benchmark, coverage, outcomes: forecasts, preferences } = report;
  return {
    ...gate, boundary: closing, dependencies: required.ids, actors: [...actors], disputes: report.disputes,
    coverage: { ...coverage, uncovered: round.uncovered, other: round.other },
    benchmark: {
      slots: benchmark.slots, pairs: benchmark.pairs, extra: benchmark.extra, exposure: benchmark.exposure,
    },
    freshness: fresh, controls, forecasts, preferences, protectedUses,
  };
}
