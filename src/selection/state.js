import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { disputes } from '../evaluation/disputes.js';
import { timeKey } from '../review/corpus.js';
import { dependencies, independence } from './dependencies.js';
import { authority, identityKey } from './policy.js';
import { commonFields, instant, text } from './protocol.js';
import { gateChecks, reliance } from './reliance.js';
import { pilotSchema, schedulePilot } from './schedule.js';

const common = {
  ...commonFields, format: z.literal('chthonios-selection-decision/1'), policy: text,
  uncertainty: text, alternative: text, proposal: text, supports: z.array(text), refutes: z.array(text),
  resolution: text.optional(),
};
const advancement = { ...common, round: text, constraints: z.array(z.strictObject({ id: text, reason: text })) };
const decision = z.discriminatedUnion('action', [
  z.strictObject({ ...advancement, action: z.literal('trial'), pilot: pilotSchema }),
  z.strictObject({ ...advancement, action: z.literal('adopt'),
    monitoring: z.strictObject({ observer: text, instructions: text, reviewAt: instant }) }),
  z.strictObject({ ...common, action: z.enum(['retain', 'revise']), round: text }),
  z.strictObject({ ...common, action: z.enum(['rollback', 'withdraw']), target: text }),
  z.strictObject({ ...common, action: z.literal('retire'), target: text, stop: z.literal(true).optional() }),
]);

export function checkPolicy(state, policy) {
  if (state.key !== policy.key || state.head !== policy.previous) throw new Error('Stale policy predecessor');
  if (!state.policy) {
    if (policy.replaces) throw new Error('No predecessor policy to replace');
    return;
  }
  const expired = timeKey(policy.at) >= timeKey(state.policy.until);
  const closing = state.withdrawal ? 'withdrawn' : expired ? 'expired' : null;
  if (!closing || policy.replaces?.policy !== state.policy.id || policy.replaces.state !== closing) {
    throw new Error('Replacement requires the latest ended policy and its closing state');
  }
}

function initial(key, policy = null) {
  const descriptor = policy?.starting ?? null;
  return {
    key, policy, head: null, rounds: [], open: null, descriptor, incumbent: descriptor && identityKey(descriptor),
    adoptions: [], retirements: [], restorations: [], withdrawal: null,
  };
}

function retired(state, identity) {
  return state.retirements.some(row => row.incumbent === identity);
}

function alternative(state, target) {
  if (target === state.policy.id) return identityKey(state.policy.starting);
  const round = state.rounds.find(row => row.id === target || row.adoption === target);
  if (!round) throw new Error('Unknown retirement target');
  return identityKey(round.challenger);
}

function change(state, request, pilot) {
  const { id, action, target, monitoring } = request;
  const { open, incumbent } = state;
  const next = { ...state };
  function stop() {
    next.incumbent = next.descriptor = next.open = null;
    next.adoptions = [];
    next.restorations = [];
  }
  function updateRound(fields) {
    const updated = { ...open, ...fields };
    next.rounds = state.rounds.map(row => row.id === open.id ? updated : row);
    return updated;
  }

  if (request.round && request.round !== open?.id) throw new Error('Expected the open comparison');
  if (action === 'trial') {
    if (open.pilot) throw new Error('Trial already open');
    next.open = updateRound({ pilot });
  } else if (action === 'adopt') {
    if (!open.pilot || retired(state, identityKey(open.challenger))) throw new Error('Ineligible challenger');
    next.descriptor = open.challenger;
    next.incumbent = identityKey(next.descriptor);
    next.adoptions = [...state.adoptions, {
      id, round: open.id, incumbent: next.incumbent, descriptor: next.descriptor, fallback: incumbent, monitoring,
    }];
    updateRound({ adoption: id });
    next.open = null;
  } else if (action === 'retain' || action === 'revise') {
    next.open = null;
  } else if (action === 'rollback') {
    const latest = state.adoptions.at(-1);
    if (latest?.id !== target) throw new Error('Rollback requires the latest standing adoption');
    next.open = null;
    next.adoptions = state.adoptions.slice(0, -1);
    next.incumbent = latest.fallback;
    next.descriptor = next.adoptions.at(-1)?.descriptor ?? state.policy.starting;
    // Never jump over a retired predecessor to a different alternative.
    if (retired(state, latest.fallback)) stop();
    else {
      const depth = next.adoptions.length;
      next.restorations = [...state.restorations.filter(row => row.depth < depth), { id, depth }];
    }
  } else if (action === 'retire') {
    const identity = alternative(state, target);
    if (retired(state, identity)) throw new Error('Alternative already retired');
    if (Boolean(request.stop) !== (identity === incumbent)) throw new Error('Retiring the incumbent requires a stop');
    next.retirements = [...state.retirements, { id, target, incumbent: identity }];
    if (identity === incumbent) stop();
    else if (open && identityKey(open.challenger) === identity) next.open = null;
  } else if (action === 'withdraw') {
    if (target !== state.policy.id) throw new Error('Withdrawal must target the policy');
    next.open = null;
    next.withdrawal = id;
  }
  return next;
}

function register(state, round) {
  if (state.open || !state.incumbent || identityKey(round.incumbent) !== state.incumbent ||
      identityKey(round.challenger) === state.incumbent || retired(state, identityKey(round.challenger))) {
    throw new Error('Expected the current incumbent and an available challenger without an open comparison');
  }
  return { ...state, open: round, rounds: [...state.rounds, round] };
}

// Fold only verified events. Replay separately re-executes the authority
// and evidence checks on each event's own history prefix.
export function stateOf(events, key) {
  let state = initial(key);
  for (const { record } of events instanceof Map ? events.values() : events) {
    if (record.scope !== key) continue;
    const { request, action, result } = record;
    if (request.previous !== state.head) throw new Error('Stale selection predecessor');
    if (action === 'define') {
      checkPolicy(state, result);
      state = initial(key, result);
    } else {
      if (!state.policy || request.policy !== state.policy.id || state.withdrawal) throw new Error('Inactive policy');
      state = action === 'register' ? register(state, result) : change(state, request, result.pilot);
    }
    state.head = record.digest;
  }
  return state;
}

const actions = ['register', 'trial', 'retain', 'revise', 'adopt', 'rollback', 'retire', 'withdraw'];

function guard(view, state, checks, actor, at, action, current) {
  const { policy, open } = state;
  const right = ['retain', 'revise'].includes(action) ? 'close' : action;
  const permission = authority(view.snapshot, policy, { actor, action: right, at });
  const reasons = [...permission.reasons];
  let excluded = [];
  if (state.withdrawal) reasons.push('withdrawn');
  if (action === 'rollback' && !state.adoptions.length) reasons.push('no-adoption');
  if (action === 'retire' && [policy.starting, ...state.rounds.map(row => row.challenger)]
    .every(choice => retired(state, identityKey(choice)))) reasons.push('no-alternative');
  if (['retain', 'revise', 'trial', 'adopt'].includes(action) && !open) reasons.push('no-comparison');
  if (['register', 'trial', 'adopt'].includes(action)) {
    if (!current.preferred) reasons.push('no-preference', ...current.holds.flatMap(row => row.reasons));
    reasons.push(...checks.budget.reasons);
    if (action === 'register') {
      if (open) reasons.push('comparison-open');
      if (checks.budget.comparisons >= policy.maximum.comparisons) reasons.push('comparison-limit');
      if (!checks.budget.remaining) reasons.push('attempt-limit');
      if (timeKey(at) >= timeKey(policy.reviewAt)) reasons.push('review-due');
    } else if (open) {
      const adopting = action === 'adopt';
      if (adopting) {
        if (!open.pilot) reasons.push('no-trial');
        if (timeKey(at) >= timeKey(open.reviewAt)) reasons.push('review-due');
      } else {
        if (open.pilot) reasons.push('trial-open');
        if (timeKey(at) >= timeKey(open.trialClosesAt)) reasons.push('trial-deadline');
        const perCase = policy.scope.role === 'work' ? 4 : 3;
        if (checks.budget.remaining < policy.minimum.operationalFamilies * perCase) reasons.push('attempt-limit');
      }
      const result = gateChecks(view.snapshot, open, checks.rounds.get(open.id), adopting);
      excluded = result.actors;
      reasons.push(...result.reasons, ...independence(view.snapshot, actor, excluded, []));
    }
  }
  return { permission, excluded, reasons: [...new Set(reasons)] };
}

export function allowed(view, state, checks, actor, at = view.snapshot.history.cutoff.at) {
  const current = reliance(view, state, checks, at);
  return actions.map(action => {
    const { reasons } = guard(view, state, checks, actor, at, action, current);
    return { action, eligible: !reasons.length, reasons };
  });
}

function requireAction(view, state, checks, request, action) {
  const { id, actor, at, prefix, previous, policy } = request;
  const { history } = view.snapshot;
  if (!isDeepStrictEqual(prefix, view.snapshot.prefix) || previous !== state.head || policy !== state.policy.id) {
    throw new Error('Stale selection prefix, predecessor or policy');
  }
  if (history.byId.has(id) || history.participants.has(id) || history.header.corpus === id ||
      history.header.sources.some(row => row.id === id)) throw new Error('Selection ID already in use');
  const current = reliance(view, state, checks, at);
  const { permission, excluded, reasons } = guard(view, state, checks, actor, at, action, current);
  if (reasons.length) throw new Error('Selection authority or eligibility denied: ' + reasons.join(', '));
  return { permission, excluded, current };
}

export function checkRegistration(view, state, checks, round) {
  requireAction(view, state, checks, round, 'register');
  register(state, round);
}

function position(state) {
  const { incumbent, descriptor, open, adoptions, withdrawal } = state;
  const latest = adoptions.at(-1);
  return {
    incumbent, descriptor, open: open?.id ?? null, adoption: latest?.id ?? null,
    challenger: open ? identityKey(open.challenger) : null, challengerDescriptor: open?.challenger ?? null,
    fallback: latest?.fallback ?? null, retirements: state.retirements, withdrawal,
  };
}

function checkDecision(view, state, excluded, request) {
  const { snapshot } = view;
  const { actor, action, supports, refutes, constraints, monitoring, resolution } = request;
  const ids = [...supports, ...refutes];
  if (ids.some(id => snapshot.history.byId.get(id)?.kind !== 'observation') ||
      new Set(ids).size !== ids.length) throw new Error('Expected distinct earlier observations');
  if (resolution && !disputes(snapshot).records.some(row => row.resolution === resolution)) {
    throw new Error('Expected an effective independent resolution');
  }
  if (!constraints) return;
  const expected = new Set(state.policy.constraints.map(item => item.id));
  if (constraints.some(item => !expected.delete(item.id)) || expected.size) throw new Error('Address every constraint');
  const evidence = dependencies(snapshot, ids);
  if (evidence.disputes.length || evidence.actors.includes(actor)) throw new Error('Disputed or dependent evidence');
  const { open } = state;
  if (request.round !== open.id) throw new Error('Expected the open comparison');
  if (action === 'adopt') {
    const { observer, reviewAt } = monitoring;
    const opener = view.events.get(open.pilot.id).record.request.actor;
    const contributors = [actor, open.actor, opener, ...excluded, ...evidence.actors];
    if (snapshot.history.participants.get(observer)?.type !== 'agent' || contributors.includes(observer)) {
      throw new Error('Expected an independent monitoring agent');
    }
    if (timeKey(request.at) >= timeKey(reviewAt) || timeKey(reviewAt) > timeKey(open.reviewAt)) {
      throw new Error('Expected a future review deadline within the registered limit');
    }
  }
}

export function transition(view, state, checks, input) {
  const request = decision.parse(input);
  const { action, round, target, reason, uncertainty, alternative, proposal, supports, refutes,
    constraints, resolution, monitoring } = request;
  const { permission, excluded, current } = requireAction(view, state, checks, request, action);
  checkDecision(view, state, excluded, request);
  const pilot = action === 'trial' ? schedulePilot(view, state.policy, state.open, request) :
    action === 'adopt' ? state.open.pilot.id : null;
  const next = change(state, request, pilot);
  const rounds = state.rounds.filter(row => checks.rounds.has(row.id))
    .map(row => ({ id: row.id, ...checks.rounds.get(row.id) }));
  return {
    target: round ?? target, before: position(state), after: position(next), authority: permission,
    checks: { budget: checks.budget, rounds, reliance: current },
    rationale: { reason, uncertainty, alternative, proposal, supports, refutes,
      resolution: resolution ?? null, constraints: constraints ?? [] },
    monitoring: monitoring ?? null, pilot,
  };
}
