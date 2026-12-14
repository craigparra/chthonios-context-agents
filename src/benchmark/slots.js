import { challenges } from '../review/challenges.js';
import { methodDigests } from '../scorecard/finding.js';
import { controls } from './controls.js';
import { exposure } from './exposure.js';
import { sequence } from './sequence.js';

function append(index, key, value) {
  if (!index.has(key)) index.set(key, []);
  index.get(key).push(value);
}

function findingReport(entry, assessment) {
  const ids = methodDigests(entry.method);
  const verified = ids !== null && assessment?.digest === ids.assessment && assessment.card.digest === ids.card;
  const record = verified ? assessment : null;
  return {
    ...entry, card: ids?.card ?? null, digest: ids?.assessment ?? null, verified,
    execution: record?.execution?.digest ?? null, issue: record?.issue ?? null, evidence: record?.evidence ?? null,
    retrospective: record?.retrospective ?? null, overlaps: record?.overlaps ?? null, criteria: record?.criteria ?? null,
    summary: record?.summary ?? null, prediction: record?.prediction ?? null,
  };
}

function reviewIndex({ history, mandates, trials }, study, order, { applications, runs }) {
  const assessments = new Map(applications.map(({ finding, assessment }) => [finding.id, assessment]));
  const scheduled = new Set(study.slots.map(slot => slot.request.trial));
  const extra = new Set(order.extra);
  const extraOpenAt = new Map();
  for (const { execution } of runs.values()) extraOpenAt.set(execution.receipt.prefix.pos, false);
  let openExtras = 0;
  const findings = new Map();
  const finishes = new Map();
  const required = new Map();
  const consumed = new Map();
  const withdrawals = [];
  let latestScheduledFinish = 0;
  for (const entry of history.entries) {
    if (entry.kind === 'start') {
      const { commission } = entry;
      if (entry.actor === history.byId.get(commission).recipient) {
        consumed.set(commission, (consumed.get(commission) ?? 0) + 1);
      }
      if (scheduled.has(entry.id)) required.set(entry.id, latestScheduledFinish);
      if (extra.has(entry.id)) openExtras += 1;
    } else if (entry.kind === 'finish' && (scheduled.has(entry.trial) || extra.has(entry.trial))) {
      finishes.set(entry.trial, entry);
      if (scheduled.has(entry.trial)) latestScheduledFinish = entry.pos;
      else openExtras -= 1;
    } else if (entry.kind === 'withdraw') {
      withdrawals.push({ ...entry, decision: mandates.decisions.get(entry.id) });
    } else if (entry.kind === 'finding' && scheduled.has(entry.target)) {
      append(findings, entry.target, findingReport(entry, assessments.get(entry.id)));
    }
    // A prefix includes its last entry. Only extra work still open there blocks preparation.
    if (openExtras && extraOpenAt.has(entry.pos)) extraOpenAt.set(entry.pos, true);
  }

  const current = new Map();
  for (const { commission } of study.design.cases) {
    const mandate = mandates.checkCommission(commission, history.cutoff.pos);
    const limit = history.byId.get(commission).maxTrials;
    const count = consumed.get(commission) ?? 0;
    current.set(commission, {
      current: mandate, limit, consumed: count, remaining: Math.max(0, limit - count),
      withdrawals: withdrawals.filter(entry => mandate.chain.includes(entry.target)),
    });
  }
  const disputes = [];
  const byTarget = new Map();
  for (const dispute of challenges(history, mandates, trials).values()) {
    const item = {
      ...history.byId.get(dispute.id), ...dispute, targetKind: history.byId.get(dispute.target).kind,
    };
    disputes.push(item);
    append(byTarget, dispute.target, item);
  }
  return { current, findings, finishes, required, extraOpenAt, disputes, byTarget };
}

function executionState(start, finish) {
  if (!start) return 'unstarted';
  if (!finish) return 'unfinished';
  return finish.result === 'failure' ? 'failed' : 'completed';
}

function actualAuthority(trial, run) {
  if (run) return run.execution.authority;
  return trial ? { status: trial.status, reasons: trial.reasons } : null;
}

function assessmentReasons(primary, assessor, execution, disputes) {
  if (!primary) return ['missing-primary'];
  const reasons = [];
  if (!primary.verified) reasons.push('unverified-primary');
  if (primary.actor !== assessor) reasons.push('wrong-assessor');
  if (primary.retrospective) reasons.push('retrospective-assessment');
  if (primary.verified) {
    if (!primary.execution) reasons.push('missing-assessment-execution');
    else if (primary.execution !== execution) reasons.push('different-assessment-execution');
    if (!['met', 'missed'].includes(primary.summary)) reasons.push('assessment-' + primary.summary);
  }
  if (disputes.some(item => item.status !== 'dismissed')) reasons.push('disputed-primary');
  return reasons;
}

export function inventory(accepted, study, batch) {
  const { history, trials } = accepted;
  const { design, card } = study;
  const order = sequence(accepted, study.slots);
  const material = exposure(accepted, study, order, batch.runs);
  const index = reviewIndex(accepted, study, order, batch);
  const registration = history.byId.get(design.id);
  const extra = order.extra.map(trial => {
    const start = history.byId.get(trial);
    const finish = index.finishes.get(trial) ?? null;
    return {
      trial, start, finish, state: executionState(start, finish), commission: start.commission,
      authority: actualAuthority(trials.get(trial)), prior: start.pos < registration.pos,
    };
  });

  const slots = study.slots.map(slot => {
    const { trial, commission } = slot.request;
    const { start, finish, reasons: sequenceReasons } = order.byNumber.get(slot.number);
    const state = executionState(start, finish);
    const run = batch.runs.get(trial);
    const execution = run?.digest ?? null;
    const authority = { ...index.current.get(commission), actual: actualAuthority(trials.get(trial), run) };
    const control = controls(slot, history.byId.get(commission), run, batch.hashes);
    const findings = start ? index.findings.get(trial) ?? [] : [];
    const primary = findings.find(item => item.card === card.digest) ?? null;
    const disputes = index.byTarget.get(primary?.id) ?? [];
    const reasons = [...sequenceReasons, ...control.reasons];
    if (state !== 'completed') reasons.push(state);
    if (authority.actual && authority.actual.status !== 'within') reasons.push('invalid-start-authority');
    if (material.compromised.has(slot.number)) reasons.push('compromised-family');
    if (run) {
      // Replay already verified the receipt's exact bytes. Check its place in the
      // accepted sequence independently of the start.
      const { pos } = run.execution.receipt.prefix;
      if (pos < registration.pos) reasons.push('preparation-before-registration');
      if (pos >= start.pos) reasons.push('preparation-after-start');
      if (pos < index.required.get(trial) || index.extraOpenAt.get(pos)) {
        reasons.push('preparation-before-required-finish');
      }
    }
    reasons.push(...assessmentReasons(primary, design.assessor, execution, disputes));
    return {
      ...slot, trial, commission, card: card.digest, start, finish, state, authority,
      availability: { run: !!run, primary: primary?.verified ?? false },
      controls: control, execution, outputs: run?.execution.outputs ?? null,
      measurements: run?.execution.result.measurements ?? null, primary,
      otherFindings: findings.filter(item => item !== primary), challenges: disputes,
      eligible: reasons.length === 0, reasons,
    };
  });
  return {
    slots, extra, exposure: { ...material, compromised: [...material.compromised] }, challenges: index.disputes,
  };
}
