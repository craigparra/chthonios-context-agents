import { refKey, reportedInputs } from '../trial/bindings.js';

function reserve({ design, conditions }) {
  const families = new Map(design.cases.filter(item => item.partition === 'held-out')
    .map(item => [item.id, item.family]));
  const byRef = new Map();
  const byHash = new Map();
  for (const condition of conditions) {
    const family = families.get(condition.caseId);
    if (family === undefined) continue;
    for (const input of condition.inputs) {
      if (input.scope !== 'case') continue;
      byRef.set(refKey(input.ref), family);
      byHash.set(input.sha256, family);
    }
  }
  return { byRef, byHash };
}

function useOf(start, runs) {
  const execution = runs.get(start.id)?.execution;
  if (execution) {
    return execution.result.inputs === null ? null : reportedInputs(execution.use);
  }
  return start.inputs?.map(ref => ({ ref, sha256: null })) ?? null;
}

function trace(start, planned, context) {
  const { history, answers, byRef, byHash, outputHashes, runs } = context;
  const families = new Map();
  const unknown = new Set();
  const visited = new Set();
  const seenEvidence = new Map();
  const pending = [];

  function follow(origin, parent) {
    if (visited.has(origin.id)) return;
    visited.add(origin.id);
    const claims = useOf(origin, runs);
    if (claims === null) {
      unknown.add(origin.id);
      return;
    }
    for (let index = claims.length - 1; index >= 0; index -= 1) {
      pending.push({ claim: claims[index], origin: origin.id, parent });
    }
  }

  follow(start, null);
  while (pending.length) {
    const step = pending.pop();
    const { claim, origin, parent } = step;
    const { ref } = claim;
    // Stop only this path. Another input can reach the same producer through
    // an output other than the assigned answer.
    if (ref?.trial !== undefined && answers.get(ref.trial) === ref.output) continue;
    if (ref === null) unknown.add(origin);
    const key = ref === null ? null : refKey(ref);
    const sha256 = outputHashes.get(key) ?? claim.sha256;
    const expected = planned.get(key);
    const assigned = parent === null && expected !== undefined && (sha256 === null || sha256 === expected);
    const matches = new Set([byRef.get(key), byHash.get(sha256)]);
    matches.delete(undefined);
    if (!assigned && matches.size) {
      if (!seenEvidence.has(origin)) seenEvidence.set(origin, new Set());
      const evidenceKey = JSON.stringify([key, sha256]);
      if (!seenEvidence.get(origin).has(evidenceKey)) {
        seenEvidence.get(origin).add(evidenceKey);
        const path = [];
        for (let cursor = step; cursor; cursor = cursor.parent) path.push(cursor.claim.ref);
        const evidence = { origin, ref, sha256, path: path.reverse() };
        for (const family of matches) {
          if (!families.has(family)) families.set(family, []);
          families.get(family).push(evidence);
        }
      }
    }
    if (ref?.trial !== undefined) follow(history.byId.get(ref.trial), step);
  }
  return { families, unknown };
}

export function exposure({ history }, plan, order, runs = new Map()) {
  const { design, slots } = plan;
  const registration = history.byId.get(design.id)?.pos ?? Infinity;
  const byTrial = new Map(slots.map(slot => [slot.request.trial, slot]));
  const answers = new Map(slots.map(({ request }) =>
    [request.trial, history.byId.get(request.commission).requested]));
  const outputHashes = new Map();
  for (const { execution } of runs.values()) {
    for (const { ref, sha256 } of execution.outputs) outputHashes.set(refKey(ref), sha256);
  }
  const context = { history, answers, ...reserve(plan), outputHashes, runs };
  const events = [];
  const unknown = [];
  const firstExposure = new Map();

  for (const start of history.entries) {
    if (start.kind !== 'start') continue;
    const slot = byTrial.get(start.id);
    const state = slot && order.byNumber.get(slot.number);
    const assigned = start.pos > registration && state && !state.premature && !state.blocked;
    const planned = new Map((assigned ? slot.request.inputs : []).map(input => [refKey(input.ref), input.sha256]));
    const used = trace(start, planned, context);
    for (const [family, evidence] of used.families) {
      events.push({ pos: start.pos, trial: start.id, family, evidence });
      if (!firstExposure.has(family)) firstExposure.set(family, start.pos);
    }
    for (const origin of used.unknown) unknown.push({ pos: start.pos, trial: start.id, origin });
  }

  const compromised = new Set();
  for (const slot of slots) {
    const affectedAfter = firstExposure.get(slot.family);
    if (affectedAfter !== undefined && order.byNumber.get(slot.number).start?.pos > affectedAfter) {
      compromised.add(slot.number);
    }
  }
  return { events, unknown, compromised };
}
