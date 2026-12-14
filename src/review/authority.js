import { timeKey } from './corpus.js';

const actions = ['manage-goals', 'commission'];
const decisionKinds = ['directive', 'goal', 'retire', 'grant', 'withdraw', 'commission'];

export function authority({ header, entries, byId, cutoff }) {
  const decisions = new Map();
  const goals = new Map();
  const latest = new Map();
  const ended = new Map();
  const withdrawn = new Map();
  const positions = new Map(entries.map(entry => [entry.pos, entry]));

  // An exact revision never reopens. Closing an ancestor also closes the branch
  // for use, without changing what a check at an earlier position will see.
  function state(id, pos) {
    if (!goals.has(id) || byId.get(id).pos > pos) return 'ineffective';
    if (ended.get(id)?.pos <= pos) return ended.get(id).state;
    for (let parent = byId.get(id).parent; parent; parent = byId.get(parent).parent) {
      if (ended.get(parent)?.pos <= pos) return 'reconsider';
    }
    return 'current';
  }

  function covers(root, id) {
    for (let cursor = id; cursor; cursor = byId.get(cursor).parent) {
      if (cursor === root) return true;
    }
    return false;
  }

  // Only a fresh mandate can renew a stranded descendant. Follow explicit
  // revisions of its former ancestors solely to check the old side of a move.
  function coversPrevious(root, previous, pos) {
    if (state(previous.id, pos) === 'current') return covers(root, previous.parent);
    for (let cursor = root; cursor; cursor = byId.get(cursor).revises) {
      if (covers(cursor, previous.parent)) return true;
    }
    return false;
  }

  function checkGoal(id, point, reasons) {
    const status = state(id, point.pos);
    if (status !== 'current') reasons.push(`Goal ${id} is ${status}`);
  }

  function checkGrant(id, point, reasons) {
    const grant = byId.get(id);
    if (decisions.get(id).atDecision !== 'within') reasons.push(`Grant ${id} was ineffective`);
    if (withdrawn.get(id) <= point.pos) reasons.push(`Grant ${id} was withdrawn`);
    if (timeKey(point.at) < timeKey(grant.from)) reasons.push(`Grant ${id} has not started`);
    if (timeKey(point.at) >= timeKey(grant.until)) reasons.push(`Grant ${id} expired`);
    checkGoal(grant.goal, point, reasons);
  }

  function checkMandate(entry, chain, point) {
    const reasons = [];
    for (const id of chain) checkGrant(id, point, reasons);
    if (entry.kind === 'commission') {
      checkGoal(entry.goal, point, reasons);
      if (timeKey(point.at) >= timeKey(entry.until)) reasons.push(`Commission ${entry.id} expired`);
    }
    if (entry.kind === 'goal') checkGoal(entry.parent, point, reasons);
    return reasons;
  }

  function checkDelegation(entry, grant, reasons) {
    if (entry.actor !== grant.recipient) reasons.push(`Actor is not the recipient of ${grant.id}`);
    if (entry.kind === 'grant' || entry.kind === 'commission') {
      if (entry.maxTrials > grant.maxTrials) reasons.push(`Trial limit exceeds ${grant.id}`);
      if (timeKey(entry.until) > timeKey(grant.until)) reasons.push(`Until exceeds ${grant.id}`);
    }
    if (entry.kind === 'grant') {
      if (!grant.mayDelegate) reasons.push(`Further delegation forbidden by ${grant.id}`);
      if (timeKey(entry.from) < timeKey(grant.from)) reasons.push(`Start precedes ${grant.id}`);
      for (const action of entry.actions) {
        if (!grant.actions.includes(action)) reasons.push(`Action ${action} exceeds ${grant.id}`);
      }
    } else {
      const action = entry.kind === 'commission' ? 'commission' : 'manage-goals';
      if (!grant.actions.includes(action)) reasons.push(`Grant ${grant.id} lacks ${action}`);
    }
    const scope = entry.kind === 'retire' ? byId.get(entry.target).parent : entry.parent ?? entry.goal;
    if (!covers(grant.goal, scope)) reasons.push(`Target outside scope of ${grant.id}`);
    if (entry.revises && !coversPrevious(grant.goal, byId.get(entry.revises), entry.pos)) {
      reasons.push(`Prior branch outside scope of ${grant.id}`);
    }
  }

  function assess(entry) {
    const { id, kind, actor, target, key, revises } = entry;
    const panel = actor === header.panel;
    const grant = byId.get(entry.grant);
    const chain = grant && kind !== 'withdraw' ? [...decisions.get(grant.id).chain, grant.id] : [];
    const reasons = checkMandate(entry, chain, entry);
    const missing = [];
    if (kind === 'directive' || kind === 'goal') {
      if (revises && byId.get(revises).key !== key) reasons.push('Revision changes the goal key');
      if (latest.get(key) !== revises || (revises && !goals.has(revises))) {
        reasons.push('Revision must name the latest effective predecessor');
      }
      if (revises && ended.has(revises)) reasons.push(`Goal ${revises} has already ended`);
    }
    if (kind === 'grant') {
      checkGoal(entry.goal, entry, reasons);
      if (!entry.actions.length) missing.push('No permitted actions stated');
      for (const action of entry.actions) {
        if (!actions.includes(action)) reasons.push(`Unknown action ${action}`);
      }
    }
    if (kind === 'retire') checkGoal(target, entry, reasons);

    if (kind === 'withdraw') {
      if (!panel && actor !== byId.get(target).actor) reasons.push('Only the grantor or panel can withdraw');
      if (decisions.get(target).atDecision !== 'within') reasons.push(`Grant ${target} was ineffective`);
      if (withdrawn.has(target)) reasons.push(`Grant ${target} was already withdrawn`);
    } else if (kind === 'directive' || (kind === 'retire' && byId.get(target).kind === 'directive')) {
      if (!panel) reasons.push('Only the panel can change a directive');
    } else if (grant) {
      checkDelegation(entry, grant, reasons);
    } else if (!panel || kind !== 'grant') {
      missing.push('No grant cited');
    }
    const atDecision = reasons.length ? 'outside' : missing.length ? 'indeterminate' : 'within';
    return { id, atDecision, atCutoff: atDecision, chain, reasons: [...new Set([...reasons, ...missing])] };
  }

  for (const entry of entries) {
    if (!decisionKinds.includes(entry.kind)) continue;
    const decision = assess(entry);
    decisions.set(entry.id, decision);
    if (decision.atDecision !== 'within') continue;
    const { kind, id, pos, target, revises } = entry;
    if (kind === 'directive' || kind === 'goal') {
      goals.set(id, { id });
      latest.set(entry.key, id);
      if (revises) ended.set(revises, { pos, state: 'superseded' });
    }
    if (kind === 'retire') ended.set(target, { pos, state: 'retired' });
    if (kind === 'withdraw') withdrawn.set(target, pos);
  }

  for (const goal of goals.values()) goal.state = state(goal.id, cutoff.pos);
  for (const decision of decisions.values()) {
    if (decision.atDecision !== 'within') continue;
    const entry = byId.get(decision.id);
    const reasons = checkMandate(entry, decision.chain, cutoff);
    if (entry.kind === 'grant') checkGrant(entry.id, cutoff, reasons);
    if (reasons.length) {
      decision.atCutoff = 'outside';
      decision.reasons = [...new Set(reasons)].map(reason => `At cutoff: ${reason}`);
    }
  }

  function checkCommission(id, pos) {
    const point = positions.get(pos);
    const entry = byId.get(id);
    if (!point || entry?.kind !== 'commission' || pos < entry.pos) {
      return { status: 'indeterminate', chain: [], reasons: ['No commission or position available'] };
    }
    const { atDecision, chain, reasons } = decisions.get(id);
    if (atDecision !== 'within') return { status: atDecision, chain, reasons };
    const failures = checkMandate(entry, chain, point);
    return { status: failures.length ? 'outside' : 'within', chain, reasons: [...new Set(failures)] };
  }

  return { decisions, goals, checkCommission };
}
