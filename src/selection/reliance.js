import { timeKey } from '../review/corpus.js';
import { dependencies } from './dependencies.js';
import { identityKey } from './policy.js';

// A requested instant can close a right to act, never the sample itself.
// Only accepted entries establish the two collection boundaries.
export function gateChecks(snapshot, round, checks, adoption, decision = null) {
  const reasons = [];
  const { qualification, benefit } = checks ?? {};
  const cutoff = timeKey(snapshot.history.cutoff.at);
  function evaluate(stage, gate, deadline) {
    if (!gate?.boundary || cutoff < timeKey(deadline)) reasons.push(stage + '-open');
    if (gate?.status !== 'passed') reasons.push(stage + '-incomplete', ...(gate?.reasons ?? []));
  }
  evaluate('qualification', qualification, round.qualifiesAt);
  if (adoption) evaluate('benefit', benefit, round.trialClosesAt);
  const ids = [round.id, ...(qualification?.dependencies ?? [])];
  const actors = new Set(qualification?.actors);
  if (adoption && round.pilot) {
    ids.push(round.pilot.id, ...(benefit?.dependencies ?? []));
    for (const actor of benefit?.actors ?? []) actors.add(actor);
  }
  if (decision) ids.push(decision);
  // Include the cited facts behind earlier selection findings. Authorship of
  // the registration or trial itself is not a disqualifying evidence role.
  const evidence = dependencies(snapshot, ids);
  for (const id of evidence.ids) {
    const record = snapshot.history.byId.get(id);
    if (record.kind === 'observation') actors.add(record.actor);
  }
  if (evidence.disputes.length) reasons.push('disputed-dependency');
  return { reasons: [...new Set(reasons)], disputes: evidence.disputes, actors: [...actors] };
}

export function reliance({ snapshot }, state, checks, at = snapshot.history.cutoff.at) {
  const { policy, withdrawal, adoptions, retirements, incumbent } = state;
  const holds = [];
  const point = timeKey(at);
  const reasons = [];
  if (withdrawal) reasons.push('withdrawn');
  if (point < timeKey(policy.from) || point >= timeKey(policy.until)) reasons.push('policy-inactive');
  if (snapshot.mandates.goals.get(policy.scope.goal)?.state !== 'current') reasons.push('producer-goal-not-current');
  if (snapshot.mandates.goals.get(policy.consumer.goal)?.state !== 'current') reasons.push('consumer-goal-not-current');
  if (!incumbent) reasons.push('no-incumbent');

  function check(id, reasons) {
    const { disputes } = dependencies(snapshot, [id]);
    if (disputes.length) reasons.push('disputed-dependency');
    if (reasons.length) holds.push({ id, reasons: [...new Set(reasons)], disputes });
  }
  check(policy.id, reasons);

  // Check from the assumption forward. A later hold cannot erase an earlier
  // eligible fallback. A retirement forbids restoration of that identity,
  // while preserving the evidence for comparisons made against it.
  let fallback = null;
  let reviewAt = null;
  function consider(depth, identity) {
    for (const act of state.restorations) if (act.depth === depth) check(act.id, []);
    if (depth < adoptions.length && !holds.length && !retirements.some(row => row.incumbent === identity)) {
      fallback = identity;
    }
  }
  consider(0, identityKey(policy.starting));
  for (const [index, choice] of adoptions.entries()) {
    const { id, monitoring } = choice;
    const round = state.rounds.find(row => row.id === choice.round);
    const result = checks.rounds.get(round.id);
    const { reasons: issues, disputes } = gateChecks(snapshot, round, result, true, id);
    if (point >= timeKey(monitoring.reviewAt)) issues.push('review-due');
    if (!reviewAt || timeKey(monitoring.reviewAt) < timeKey(reviewAt)) reviewAt = monitoring.reviewAt;
    if (!result?.incidents) issues.push('missing-monitoring');
    if (issues.length) holds.push({ id, reasons: issues, disputes });
    // An incident's audit trail also names excluded or discredited reports.
    // The monitor has already reconciled their challenges and attribution.
    for (const hold of result?.incidents?.holds ?? []) holds.push({ id, ...hold });
    consider(index + 1, choice.incumbent);
  }
  return { recorded: incumbent, preferred: holds.length ? null : incumbent, fallback, holds, reviewAt };
}
