import { challenges } from '../review/challenges.js';

export function disputes({ history, mandates, trials }) {
  const { byId } = history;
  const records = [];
  const active = new Map();
  for (const dispute of challenges(history, mandates, trials).values()) {
    const { id, target, responses, conflicts, resolution, remedies, status } = dispute;
    const events = new Set([...responses, ...conflicts.map(conflict => conflict.id), resolution, ...remedies]);
    events.delete(id);
    events.delete(null);
    records.push({
      ...byId.get(id), ...dispute, targetKind: byId.get(target).kind,
      events: [...events].map(event => byId.get(event)).sort((a, b) => a.pos - b.pos),
    });
    // Only the authority engine can change the effect of a mandate.
    if (status === 'dismissed' || mandates.decisions.has(target)) continue;
    if (!active.has(target)) active.set(target, []);
    active.get(target).push(id);
  }

  function affecting(ids) {
    const found = [];
    // The history reader has verified these links as earlier observations.
    // Visiting a set also follows newly added citations, once per record.
    const dependencies = new Set(ids);
    for (const id of dependencies) {
      for (const challenge of active.get(id) ?? []) found.push(challenge);
      const record = byId.get(id);
      if (!record || mandates.decisions.has(id)) continue;
      for (const fact of record.supports ?? []) dependencies.add(fact);
      for (const fact of record.refutes ?? []) dependencies.add(fact);
    }
    return found.sort((a, b) => byId.get(a).pos - byId.get(b).pos);
  }
  return { records, affecting };
}
