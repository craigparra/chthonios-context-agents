// Charge the recorded starts, not the number of supplied runs or successful
// finishes. A closed commission remains dedicated for the life of the policy.
export function budget(snapshot, policy, rounds, proposed = null) {
  const dedicated = new Set();
  const seen = new Set();
  function include(schedule, current) {
    for (const commission of schedule.commissions) {
      if (seen.has(commission)) throw new Error('Selection commission already dedicated');
      seen.add(commission);
      if (current) dedicated.add(commission);
    }
  }

  let comparisons = 0;
  for (const round of rounds) {
    const current = round.policy === policy.id;
    if (current) comparisons++;
    include(round, current);
    if (round.pilot) include(round.pilot, current);
  }
  const registering = proposed?.format === 'chthonios-selection-comparison/1';
  if (registering && proposed.policy !== policy.id) throw new Error('Comparison policy mismatch');
  if (proposed) include(proposed, true);

  // The review reader guarantees one unique ID per start, even without a
  // finish, an authorised performer or a matching execution attachment.
  let used = 0;
  for (const entry of snapshot.history.entries) {
    if (entry.kind === 'start' && dedicated.has(entry.commission)) used++;
  }
  const planned = proposed?.starts.length ?? 0;
  const { maximum } = policy;
  const reasons = [];
  if (used + planned > maximum.attempts) reasons.push('attempt-limit');
  if (comparisons + Number(registering) > maximum.comparisons) reasons.push('comparison-limit');
  return { used, remaining: Math.max(0, maximum.attempts - used), comparisons, planned, reasons };
}
