import { disputes } from '../evaluation/disputes.js';

// Follow both directions of evidence, never unrelated observations on the
// same subject. A participant's persona does not change who supplied a fact.
export function dependencies(snapshot, ids) {
  const { history, mandates } = snapshot;
  const visited = new Set(ids);
  const records = [];
  for (const id of visited) {
    const record = history.byId.get(id);
    if (!record) continue;
    records.push(record);
    for (const fact of record.supports ?? []) visited.add(fact);
    for (const fact of record.refutes ?? []) visited.add(fact);
  }
  records.sort((a, b) => a.pos - b.pos);
  // Retain the ordinary challenge engine's resolution and conflict checks.
  // Mandate disputes stay in its public ledger. Only authority can end a grant.
  const active = disputes(snapshot).records.filter(({ target, status }) =>
    visited.has(target) && !mandates.decisions.has(target) && status !== 'dismissed');
  return {
    ids: records.map(record => record.id),
    actors: [...new Set(records.map(record => record.actor))],
    disputes: active.map(record => record.id),
  };
}

export function independence(snapshot, actor, excluded, ids) {
  const participants = new Set(excluded);
  for (const contributor of dependencies(snapshot, ids).actors) participants.add(contributor);
  return participants.has(actor) ? ['dependent-actor'] : [];
}
