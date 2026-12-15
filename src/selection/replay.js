import { isDeepStrictEqual } from 'node:util';
import { checkedInputs, refKey } from '../trial/bindings.js';
import { benefit } from './benefit.js';
import { budget } from './budget.js';
import { registerRound } from './comparison.js';
import { independence } from './dependencies.js';
import { makeEvent } from './event.js';
import { subset } from './evidence.js';
import { freshness } from './freshness.js';
import { incidents } from './incidents.js';
import { policyFor } from './policy.js';
import { qualify } from './qualification.js';
import { reliance } from './reliance.js';
import { checkPolicy, checkRegistration, stateOf, transition } from './state.js';

// Commission and ID reservations outlive a closed round and a replaced
// mandate. Only the counts, not the uniqueness checks, reset on replacement.
function allocations(events) {
  const rounds = new Map();
  for (const { record } of events.values()) {
    if (record.action === 'register') rounds.set(record.request.id, { ...record.result });
    if (record.action === 'trial') rounds.get(record.request.round).pilot = record.result.pilot;
  }
  return [...rounds.values()];
}

function inventory(view, rounds, proposed, inputs = []) {
  const reserved = new Set();
  function reserve(id) {
    if (reserved.has(id) || view.events.has(id) || view.studies.has(id) || view.audits.has(id) || proposed === id) {
      throw new Error('Reserved selection ID already in use');
    }
    reserved.add(id);
  }
  const assessed = new Set();
  for (const study of view.studies.values()) {
    for (const { request } of study.slots) {
      reserve(request.trial);
      assessed.add(request.trial);
    }
  }
  for (const audit of view.audits.values()) {
    for (const assignment of audit.assignments) {
      reserve(assignment.id);
      for (const response of assignment.responses) reserve(response.id);
    }
  }
  const hashes = new Map(view.batch.hashes);
  function bind({ ref, sha256 }) {
    const key = refKey(ref);
    if (hashes.has(key) && hashes.get(key) !== sha256) throw new Error('Conflicting selection input binding');
    hashes.set(key, sha256);
  }
  inputs.forEach(bind);
  for (const { pilot } of rounds) {
    if (!pilot) continue;
    pilot.reservations.forEach(reserve);
    for (const item of pilot.cases) {
      item.inputs.forEach(bind);
      for (const { trial } of item.producers) assessed.add(trial);
    }
  }
  // Every reported start can reveal prior exposure via its inputs or their
  // ancestry. Assessments concern benchmark answers, pilot work or subsequent
  // advice. A later incident can refer to work outside the comparison.
  for (const { execution } of view.batch.runs.values()) checkedInputs(execution, hashes);
  for (const { materials } of view.audits.values()) {
    for (const { execution } of materials.controls.runs.values()) checkedInputs(execution, hashes);
  }
  for (const { assessment } of view.batch.applications) {
    const { trial } = assessment.request;
    if (!assessed.has(trial) && !rounds.some(round => round.pilot &&
        view.snapshot.history.byId.get(trial)?.pos > round.pilot.pos &&
        view.snapshot.trials.get(trial)?.goal === view.events.get(round.policy).record.result.scope.goal)) {
      throw new Error('Unrelated selection assessment');
    }
  }
}

function checksFor(view, state, rounds, all) {
  const checks = { budget: budget(view.snapshot, state.policy, rounds), rounds: new Map() };
  const standing = new Set(state.adoptions.map(row => row.round));
  for (const round of state.rounds) {
    if (!all && round !== state.open && !standing.has(round.id)) continue;
    checks.rounds.set(round.id, {
      qualification: qualify(view, state.policy, round),
      benefit: round.pilot ? benefit(view, state.policy, round, round.pilot) : null,
      incidents: round.adoption ? incidents(view, state.policy, view.events.get(round.adoption)) : null,
    });
  }
  return checks;
}

// One evaluator for new and recorded actions. Only verified predecessors are
// visible. transition checks the decisive actors and their cited observations
// at both gates. The proposed schedule adds the prospective participants.
async function evaluate(view, action, request) {
  const { snapshot, events, bindings } = view;
  const rounds = allocations(events);
  const policy = action === 'define' ? policyFor(snapshot, request) : null;
  inventory(view, rounds, request.id, policy?.starting.inputs);
  const key = policy?.key ?? events.get(request.policy)?.record.scope;
  if (!key) throw new Error('Unknown selection policy');
  const state = stateOf(events, key);
  let result, target;
  if (policy) {
    checkPolicy(state, policy);
    result = policy;
    target = policy.scope.goal;
  } else {
    if (state.policy?.id !== request.policy) throw new Error('Expected the current policy for this scope');
    const checks = checksFor(view, state, rounds, false);
    if (action === 'register') {
      result = registerRound(view, state.policy, state.incumbent, request);
      checkRegistration(view, state, checks, result);
      const capacity = budget(snapshot, state.policy, rounds, result);
      const issues = [...capacity.reasons, ...freshness(view, result).reasons];
      if (issues.length) throw new Error('Cannot register comparison: ' + issues.join(', '));
      target = state.policy.id;
    } else {
      result = transition(view, state, checks, request);
      if (action === 'trial' || action === 'adopt') {
        const pilot = action === 'trial' ? result.pilot : state.open.pilot;
        const participants = pilot.cases.flatMap(item => [
          item.checker, ...item.producers.map(row => row.actor), ...item.decisions.map(row => row.actor),
          ...item.consumers.flatMap(row => [row.actor, row.observer]),
        ]);
        if (independence(snapshot, request.actor, participants, [...request.supports, ...request.refutes]).length) {
          throw new Error('Dependent selection actor');
        }
      }
      target = result.target;
    }
  }
  return makeEvent(snapshot, { scope: key, action, target, request, bindings, result });
}

// The structural reader has checked the private seal and successor bytes,
// but neither grants authority. Rebuild each result once, in history order.
// subset verifies every digest and exact boundary, including all prior events.
async function verified(view) {
  const events = new Map();
  for (const finding of view.snapshot.history.entries) {
    if (finding.kind !== 'finding' || !/^selection\/1\/[^/]+\/[a-f0-9]{64}\/[a-f0-9]{64}$/.test(finding.method)) continue;
    const original = view.events.get(finding.id);
    if (!original) throw new Error('Missing selection event');
    const { record } = original;
    const earlier = await subset(view, record.prefix, record.bindings);
    if (earlier.events.size !== events.size || [...events.keys()].some(id => !earlier.events.has(id))) {
      throw new Error('Missing selection predecessor');
    }
    const rebuilt = await evaluate({ ...earlier, events }, record.action, record.request);
    if (!isDeepStrictEqual(record, rebuilt.record) || !isDeepStrictEqual(finding, rebuilt.finding) ||
        !rebuilt.next.bytes.equals(original.next.bytes)) throw new Error('Selection event differs from replay');
    events.set(finding.id, rebuilt);
  }
  if (events.size !== view.events.size) throw new Error('Unlinked selection event');
  return { ...view, events };
}

export async function issue(view, operation, request) {
  if (operation === 'decide' && request.format !== 'chthonios-selection-decision/1') {
    throw new Error('Expected a selection decision');
  }
  return evaluate(await verified(view), operation === 'decide' ? request.action : operation, request);
}

// A historical policy retains the final position of its own chain. Continue
// to check the *latest* evidence and time without importing successor wins.
export function position(view, key, policy) {
  const { events } = view;
  const rounds = allocations(events);
  inventory(view, rounds);
  const chain = [];
  let selected = false;
  for (const event of events.values()) {
    if (event.record.scope !== key) continue;
    if (policy && event.record.action === 'define') {
      if (selected) break;
      selected = event.finding.id === policy;
    }
    chain.push(event);
  }
  const state = stateOf(chain, key);
  if (!state.policy || (policy && !selected)) throw new Error('Unknown selection policy');
  const checks = checksFor(view, state, rounds, true);
  const current = reliance(view, state, checks);
  return { events, state, checks, current };
}

export async function replay(view, key, policy) {
  return position(await verified(view), key, policy);
}
