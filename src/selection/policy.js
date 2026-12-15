import { isDeepStrictEqual } from 'node:util';
import { sha256 } from '../kit/version.js';
import { timeKey } from '../review/corpus.js';
import { reviewGoal } from '../review/report.js';
import { checkNames, jsonBytes } from '../trial/storage.js';
import { identitySchema, instant, policySchema, scopeSchema } from './protocol.js';

export function scopeKey(scope) {
  const { corpus, goal, circumstance, role, rubricDigest } = scopeSchema.parse(scope);
  return sha256(jsonBytes([corpus, goal, circumstance, role, rubricDigest ?? null]));
}

export function identityKey(identity) {
  return sha256(jsonBytes(identitySchema.parse(identity)));
}

function checkApproval({ history, mandates }, approval) {
  const { header, byId } = history;
  if (approval.directive) {
    const entry = byId.get(approval.directive);
    if (entry?.kind !== 'directive' || entry.actor !== header.panel || !mandates.goals.has(entry.id)) {
      throw new Error('Expected an earlier effective panel directive');
    }
  } else if (!header.sources.some(item => item.id === approval.source && item.revision === approval.revision)) {
    throw new Error('Expected a declared approval source revision');
  }
}

function checkStarting({ header, participants, entries }, identity) {
  if (identity.role === 'judge' && participants.get(identity.actor)?.type !== 'agent') {
    throw new Error('Starting judge must be a declared agent');
  }
  if (identity.role !== 'work') return;
  checkNames(identity.inputs.map(item => item.path));
  for (const { ref } of identity.inputs) {
    const declared = ref.source ? header.sources.some(item => item.id === ref.source) :
      entries.some(item => item.kind === 'finish' && item.trial === ref.trial && item.outputs.includes(ref.output));
    if (!declared) throw new Error('Expected an earlier shared input');
  }
}

function branchReasons({ mandates }, { scope, consumer }) {
  const reasons = [];
  if (mandates.goals.get(scope.goal)?.state !== 'current') reasons.push('producer-goal-not-current');
  if (mandates.goals.get(consumer.goal)?.state !== 'current') reasons.push('consumer-goal-not-current');
  return reasons;
}

function termsFor(history, id) {
  const { goal, ancestors } = reviewGoal(history, id);
  return { goal, ancestors, directive: ancestors[0] ?? goal };
}

export function policyFor(snapshot, declaration) {
  const policy = policySchema.parse(declaration);
  const { history, prefix } = snapshot;
  const { header, participants, byId } = history;
  if (!isDeepStrictEqual(policy.prefix, prefix)) throw new Error('Policy requires the exact review prefix');
  if (timeKey(policy.at) < timeKey(history.cutoff.at)) throw new Error('Policy precedes the review cutoff');
  if (policy.scope.corpus !== header.corpus) throw new Error('Policy corpus mismatch');
  if (policy.actor !== header.panel) throw new Error('Only the panel can define a policy');
  if (policy.id === header.corpus || participants.has(policy.id) || byId.has(policy.id) ||
      header.sources.some(source => source.id === policy.id)) throw new Error('Policy ID already in use');
  checkApproval(snapshot, policy.approval);
  const reasons = branchReasons(snapshot, policy);
  if (reasons.length) throw new Error(reasons.join(', '));
  if (policy.expectation && policy.expectation.goal !== policy.consumer.goal) {
    throw new Error('Card expectation must match the consumer goal');
  }
  checkStarting(history, policy.starting);
  for (const { actor } of policy.appointments) {
    if (participants.get(actor)?.type !== 'agent') throw new Error('Appointment requires a declared agent');
  }

  const producer = termsFor(history, policy.scope.goal);
  const consumer = policy.consumer.goal === policy.scope.goal ? producer : termsFor(history, policy.consumer.goal);
  return { ...policy, key: scopeKey(policy.scope), terms: { producer, consumer } };
}

function active({ from, until }, point) {
  return timeKey(from) <= point && point < timeKey(until);
}

// Check a reconstructed mandate at the requested instant. Replay owns the
// succession and withdrawal state, and ordinary grants carry no rights here.
export function authority(snapshot, policy, { actor, action, at }) {
  if (!instant.safeParse(at).success) return { status: 'outside', reasons: ['invalid-time'] };
  const point = timeKey(at);
  const reasons = [];
  if (point < timeKey(snapshot.history.cutoff.at) || point < timeKey(policy.at)) reasons.push('stale-time');
  if (action === 'withdraw') {
    if (actor !== snapshot.history.header.panel) reasons.push('panel-only');
  } else {
    reasons.push(...branchReasons(snapshot, policy));
    if (!active(policy, point)) reasons.push('policy-inactive');
    const appointment = policy.appointments.find(item => item.actor === actor);
    if (!appointment?.actions.includes(action)) reasons.push('permission-missing');
    else if (!active(appointment, point)) reasons.push('appointment-inactive');
  }
  return { status: reasons.length ? 'outside' : 'within', reasons };
}
