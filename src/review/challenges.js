function responsibility(target, byId, trials) {
  if (target.kind === 'start' || target.kind === 'finish') {
    const trial = trials.get(target.kind === 'start' ? target.id : target.trial);
    return { accountable: trial.actor, assigned: byId.get(trial.commission).recipient };
  }
  const assigned = target.kind === 'goal' ? target.owner :
    target.kind === 'commission' ? target.recipient : undefined;
  return { accountable: target.actor, assigned };
}

function disqualifications(actor, challenger, { accountable, assigned }) {
  const reasons = [];
  if (actor === challenger) reasons.push('Reviewer is the challenger');
  if (actor === accountable) reasons.push('Reviewer is the accountable actor');
  if (actor === assigned) reasons.push('Reviewer is assigned to the disputed work or goal');
  return reasons;
}

export function challenges({ entries, byId, participants }, { decisions }, trials) {
  const disputes = new Map();
  const settled = new Map();

  for (const entry of entries) {
    const { id, actor, kind, target, challenge, remedies } = entry;

    if (remedies && decisions.get(id)?.atDecision === 'within') {
      settled.get(remedies)?.remedies.push(id);
    }

    if (kind === 'challenge') {
      const roles = responsibility(byId.get(target), byId, trials);
      const { accountable } = roles;
      const reviewer = participants.get(accountable).reviewer;
      const reasons = reviewer === null ? ['No reviewer appointed'] : disqualifications(reviewer, actor, roles);
      disputes.set(id, {
        id, target, accountable, reviewer, responses: [], status: 'open', resolution: null,
        conflicts: reasons.length ? [{ id, reasons }] : [], remedies: [],
      });
    }

    if (kind === 'response') disputes.get(challenge).responses.push(id);

    if (kind === 'resolution') {
      const dispute = disputes.get(challenge);
      const { reviewer } = dispute;
      const roles = responsibility(byId.get(dispute.target), byId, trials);
      const challenger = byId.get(challenge).actor;
      const reasons = disqualifications(actor, challenger, roles);
      if (reviewer === null) reasons.push('No reviewer appointed');
      else if (actor !== reviewer) reasons.push(`Reviewer is not the appointed participant ${reviewer}`);
      if (dispute.resolution !== null) reasons.push(`Dispute already settled by ${dispute.resolution}`);
      if (reasons.length) {
        dispute.conflicts.push({ id, reasons });
        continue;
      }
      dispute.status = entry.verdict === 'uphold' ? 'upheld' : 'dismissed';
      dispute.resolution = id;
      settled.set(id, dispute);
    }
  }

  return disputes;
}
