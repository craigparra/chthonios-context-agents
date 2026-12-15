import assert from 'node:assert/strict';
import test from 'node:test';
import { timeKey } from '../../src/review/corpus.js';
import { benefit } from '../../src/selection/benefit.js';
import { budget } from '../../src/selection/budget.js';
import { registerRound } from '../../src/selection/comparison.js';
import { makeEvent } from '../../src/selection/event.js';
import { identityKey, policyFor } from '../../src/selection/policy.js';
import { qualify } from '../../src/selection/qualification.js';
import { reliance } from '../../src/selection/reliance.js';
import { schedulePilot } from '../../src/selection/schedule.js';
import { allowed, checkPolicy, checkRegistration, stateOf, transition } from '../../src/selection/state.js';
import { extend } from '../evaluation/returns.js';
import { at, setup } from './fixtures.js';
import { benefitSample, pilotRequest } from './pilot.js';
import { prospective, sample } from './study.js';

const monitoring = { observer: 'incident-observer', instructions: 'Trace later plans.', reviewAt: at('18:00') };

function current(view, key) {
  const state = stateOf(view.events, key);
  const checks = { budget: budget(view.snapshot, state.policy, state.rounds), rounds: new Map() };
  // The state tests isolate the transition rules. Use completed gates for
  // these short histories, then exercise real comparisons separately.
  for (const round of state.rounds) {
    const gate = close => ({
      status: 'passed', reasons: [], rows: [], counts: {}, actors: ['performer'], dependencies: [round.id],
      boundary: view.snapshot.history.entries.find(entry => timeKey(entry.at) >= timeKey(close)) ?? null,
    });
    checks.rounds.set(round.id, {
      qualification: gate(round.qualifiesAt), benefit: round.pilot ? gate(round.trialClosesAt) : null,
      incidents: { uses: [], holds: [], dependencies: [] },
    });
  }
  return { view, state, checks, policy: state.policy };
}

async function append(view, scope, action, target, request, result) {
  const event = await makeEvent(view.snapshot, { scope, action, target, request, bindings: [], result });
  return current({ ...view, snapshot: event.next, events: new Map(view.events).set(request.id, event) }, scope);
}

async function start(t, change = () => {}) {
  const { snapshot, declaration } = await setup(t);
  change(declaration);
  const policy = policyFor(snapshot, declaration);
  return append({ snapshot, events: new Map() }, policy.key, 'define', 'I1', declaration, policy);
}

async function extendView({ view, policy }, ...entries) {
  return current({ ...view, snapshot: await extend(view.snapshot, entries) }, policy.key);
}

function challenge(target) {
  return { kind: 'challenge', id: 'dispute', target, actor: 'independent-reviewer',
    reason: 'Check the comparison.', grounds: 'Possible earlier exposure.', requested: 'Inspect the evidence.',
    example: 'A reader might have appeared twice.' };
}

function resolution(actor = 'reviewer', verdict = 'dismiss') {
  return { kind: 'resolution', id: actor + '-reply', actor, verdict, challenge: 'dispute', reason: 'Checked the record.' };
}

function request({ view, state, policy }, action, id, fields = {}) {
  return {
    format: 'chthonios-selection-decision/1', actor: 'selector', id, action, at: view.snapshot.history.cutoff.at,
    previous: state.head, prefix: view.snapshot.prefix, policy: policy.id,
    reason: 'Apply the rule for indirect readers.', uncertainty: 'The sample covers routine changes.',
    alternative: 'Ask the panel for a new policy.', proposal: 'Check the handover.', supports: [], refutes: [],
    ...fields,
  };
}

function args({ view, state, checks }, input) {
  return [view, state, checks, input];
}

async function decide(data, input) {
  const result = transition(...args(data, input));
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
  return append(data.view, data.policy.key, input.action, result.target, input, result);
}

async function registered(data, id, kit) {
  const { view, state, policy } = data;
  const challenger = structuredClone(state.descriptor);
  challenger.settings.kit = [kit];
  const round = {
    format: 'chthonios-selection-comparison/1', id, actor: 'selector', at: at(id !== 'R27' ? '03:01' : '11:00'),
    previous: state.head, prefix: view.snapshot.prefix, policy: policy.id, reason: 'Test the kit.',
    incumbent: state.descriptor, challenger, commissions: [], starts: [], reservations: [],
    attestations: [], study: { id: 'older-study' }, audit: { id: 'older-audit' },
    qualifiesAt: at(id === 'R26' ? '05:00' : '12:00'), trialClosesAt: at(id === 'R26' ? '10:00' : '14:00'),
    reviewAt: at('18:00'),
  };
  checkRegistration(...args(data, round));
  return append(view, policy.key, 'register', policy.id, round, round);
}

async function opened(data, id, changes = {}) {
  const { view, state: { open }, policy } = data;
  const input = request(data, 'trial', id, { round: open.id, at: open.qualifiesAt, ...changes });
  const pilot = { id, closesAt: open.trialClosesAt, cases: [], commissions: [], starts: [], reservations: [] };
  return append(view, policy.key, 'trial', open.id, input, { pilot });
}

async function closed(data) {
  const { open } = data.state;
  return extendView(data, { kind: 'correction', target: open.id, actor: 'reviewer', at: open.trialClosesAt,
    reason: 'Mark the end of observation.', note: 'Review the trial.', id: 'close-' + open.id });
}

function adoption(data, id = 'A26') {
  const round = data.state.open.id;
  return request(data, 'adopt', id, {
    round, at: at(round === 'R26' ? '10:01' : '14:01'), monitoring,
    constraints: [{ id: 'isolation', reason: 'Both sessions were isolated.' }],
  });
}

function read(data) {
  return reliance(data.view, data.state, data.checks);
}

test('a disputed predecessor suspends its successors and dismissal cannot undo a reversal', async t => {
  const initial = await start(t);
  const a = initial.state.incumbent;
  const first = await registered(initial, 'R26', 'research-abcdef012345');
  const b = identityKey(first.state.open.challenger);
  const trial = await opened(first, 'T26');
  const duringTrial = read(trial);
  const sample = await closed(trial);
  const commissionOnly = args(sample, { ...adoption(sample), actor: 'coordinator' });
  const one = await decide(sample, adoption(sample));
  const adopted = read(one);
  const second = await registered(one, 'R27', 'research-111111111111');
  const c = identityKey(second.state.open.challenger);
  const other = await closed(await opened(second, 'T27'));
  const two = await decide(other, adoption(other, 'A27'));
  const nextAdoption = read(two);
  const disputed = await extendView(two, challenge('A26'));
  const disputedAncestor = read(disputed);
  const reversed = await decide(disputed, request(disputed, 'rollback', 'back', { target: 'A27' }));
  const afterRollbackAndDismissal = read(await extendView(reversed, resolution()));
  const noFallback = read(await extendView(two, challenge('P26')));
  const atReviewDeadline = reliance(two.view, two.state, two.checks, at('18:00'));

  assert.equal(duringTrial.preferred, a);
  assert.equal(adopted.preferred, b);
  assert.equal(nextAdoption.preferred, c);
  assert.equal(disputedAncestor.preferred, null);
  assert.equal(disputedAncestor.recorded, c);
  assert.equal(afterRollbackAndDismissal.preferred, b);
  assert.equal(noFallback.preferred, null);
  assert.equal(atReviewDeadline.preferred, null);
  assert.throws(() => transition(...commissionOnly), /authority/);
  assert.equal(adopted.fallback, a);
  assert.equal(nextAdoption.fallback, b);
  assert.equal(disputedAncestor.fallback, a);
  assert.equal(read(reversed).preferred, null);
  assert.equal(noFallback.fallback, null);
});

test('retiring an unrelated contender leaves a later trial available at the new predecessor only', async t => {
  const setup = await prospective(t);
  const initial = current(setup.view, setup.policy.key);
  const old = await registered(initial, 'R25', 'research-111111111111');
  const kept = await decide(old, request(old, 'retain', 'K25', { round: 'R25' }));
  const comparison = { ...setup.request, prefix: kept.view.snapshot.prefix, previous: kept.state.head };
  const round = registerRound(kept.view, kept.policy, kept.state.incumbent, comparison);
  checkRegistration(...args(kept, round));
  const next = await append(kept.view, kept.policy.key, 'register', 'P26', comparison, round);
  const retired = await decide(next, request(next, 'retire', 'retired', { target: 'R25', at: at('05:00') }));
  const input = pilotRequest({ ...setup, view: retired.view, round });
  assert.equal(retired.state.open.id, 'R26');
  assert.throws(() => schedulePilot(retired.view, kept.policy, round, input), /authorised/);
  assert.throws(() => transition(...args(retired, input)), /predecessor/);
  const actual = transition(...args(retired, { ...input, previous: retired.state.head }));
  assert.equal(actual.pilot.id, 'T26');
});

function actions({ view, state, checks }, actor = 'selector', when) {
  return new Map(allowed(view, state, checks, actor, when).map(row => [row.action, row]));
}

test('a delegate may decline or investigate a qualifying change but cannot open a trial twice', async t => {
  const setup = await sample(t);
  const { view, round, policy } = setup;
  const data = current(view, policy.key);
  data.checks.rounds.get(round.id).qualification = qualify(view, policy, round);
  const input = pilotRequest(setup);
  const result = transition(...args(data, input));
  assert.equal(result.pilot.starts.length, 16);
  assert.equal(result.after.challenger, identityKey(round.challenger));
  assert.deepEqual(result.after.challengerDescriptor, round.challenger);
  assert.equal(result.before.incumbent, result.after.incumbent);
  assert.equal(result.checks.rounds[0].qualification.status, 'passed');
  assert.equal(result.checks.rounds[0].qualification.counts.wins, 1);
  assert.equal(actions(data).get('trial').eligible, true);
  assert.equal(actions(data).get('register').eligible, false);
  assert.equal(actions(data).get('adopt').eligible, false);
  for (const action of ['retain', 'revise']) {
    const declined = await decide(data, request(data, action, 'decision', { round: round.id }));
    assert.equal(declined.state.open, null);
    assert.equal(read(declined).preferred, data.state.incumbent);
    assert.equal(declined.checks.budget.comparisons, 1);
    assert.equal(declined.checks.budget.used, data.checks.budget.used);
  }
  const trial = await decide(data, input);
  const duplicate = { ...input, previous: trial.state.head, prefix: trial.view.snapshot.prefix, id: 'T27' };
  assert.throws(() => transition(...args(trial, duplicate)), /trial-open/);
  assert.equal(actions(trial).get('trial').eligible, false);
  assert.equal(actions(trial).get('retain').eligible, true);
  const later = await decide(trial, request(trial, 'retain', 'retained', { round: 'R26' }));
  assert.equal(later.state.open, null);
  assert.equal(later.state.rounds[0].pilot.id, 'T26');
  for (const change of [
    { at: at('04:59') }, { at: at('10:00') }, { actor: 'coordinator' }, { id: 'P26' }, { id: 'selector' },
    { policy: 'P27' }, { round: 'R27' }, { prefix: { ...input.prefix, pos: 1 } }, { previous: '0'.repeat(64) },
    { constraints: [] }, { constraints: [...input.constraints, ...input.constraints] },
    { reason: '  ' }, { uncertainty: '' }, { alternative: '' }, { proposal: '' }, { supports: ['R26'] },
    { resolution: 'R26' }, { monitoring }, { action: 'retain' }, { delegate: 'selector' }, { actor: 'board' },
  ]) assert.throws(() => transition(...args(data, { ...input, ...change })));
});

test('adoption binds the exact pilot and an independent monitor and rechecks both stages and decisive roles', async t => {
  const setup = await benefitSample(t, {
    changePolicy(policy) {
      const grant = policy.appointments[0];
      for (const actor of ['analyst', 'architect', 'assessor', 'checker', 'card-author', 'observer']) {
        policy.appointments.push({ ...grant, actor });
      }
    },
  });
  const { view, round, policy, pilot } = setup;
  const data = current(view, policy.key);
  const result = data.checks.rounds.get(round.id);
  result.qualification = qualify(view, policy, round);
  result.benefit = benefit(view, policy, round, pilot);
  const input = adoption(data);
  const issued = transition(...args(data, input));
  assert.equal(issued.pilot, pilot.id);
  assert.equal(issued.authority.status, 'within');
  assert.deepEqual(issued.monitoring, monitoring);
  assert.deepEqual(issued.after.descriptor, round.challenger);
  assert.equal(issued.after.fallback, identityKey(round.incumbent));
  assert.equal(issued.checks.rounds[0].benefit.counts.wins, 2);
  assert.equal(issued.checks.rounds[0].benefit.counts.ties, 2);
  assert.equal(actions(data).get('adopt').eligible, true);
  const adopted = await decide(data, input);
  assert.equal(read(adopted).preferred, identityKey(round.challenger));
  for (const { actor } of policy.appointments.slice(1)) {
    assert.deepEqual(actions(data, actor).get('adopt').reasons, ['dependent-actor'], actor);
    assert.throws(() => transition(...args(data, { ...input, actor })), /dependent-actor/);
  }
  for (const observer of ['unregistered', 'board', 'selector', 'checker', 'card-author', 'analyst', 'observer']) {
    assert.throws(() => transition(...args(data, { ...input, monitoring: { ...monitoring, observer } })), /monitoring/);
  }
  for (const change of [
    { monitoring: undefined }, { monitoring: { ...monitoring, instructions: '' } },
    { monitoring: { ...monitoring, reviewAt: at('18:01') } }, { monitoring: { ...monitoring, reviewAt: input.at } },
    { pilot }, { at: at('18:00') }, { constraints: [] }, { action: 'retain' }, { round: 'other' },
  ]) assert.throws(() => transition(...args(data, { ...input, ...change })));
  for (const name of ['qualification', 'benefit']) {
    result[name].status = 'blocked';
    assert.equal(actions(data).get('adopt').eligible, false);
    assert.throws(() => transition(...args(data, input)), new RegExp(name + '-incomplete'));
    result[name].status = 'passed';
  }
  const declined = await decide(data, request(data, 'retain', 'decline', { round: 'R26' }));
  assert.equal(read(declined).preferred, data.state.incumbent);
});

async function firstAdoption(t, change) {
  const first = await registered(await start(t, change), 'R26', 'research-abcdef012345');
  const data = await closed(await opened(first, 'T26'));
  return decide(data, adoption(data));
}

test('rights and both goal branches are checked at the decision instant without backdating review', async t => {
  const data = await firstAdoption(t, policy => {
    policy.appointments[0].until = at('11:00');
    policy.appointments.push({ ...policy.appointments[0], actor: 'curator', actions: ['close'] });
  });
  const reverse = request(data, 'rollback', 'back', { target: 'A26', at: at('11:00') });
  assert.throws(() => transition(...args(data, reverse)), /appointment-inactive/);
  assert.equal(actions(data, 'selector', at('11:00')).get('rollback').eligible, false);
  assert.equal(actions(data, 'curator').get('rollback').eligible, false);
  assert.equal(actions(data, 'coordinator').get('register').eligible, false);
  const disputed = await extendView(data, challenge('G1'));
  assert.equal(disputed.view.snapshot.mandates.decisions.get('G1').atCutoff, 'within');
  assert.equal(read(disputed).preferred, data.state.incumbent);
  const lapsed = await extendView(data, { ...challenge('G1'), at: at('11:01') });
  assert.equal(read(lapsed).preferred, data.state.incumbent);
  assert.equal(lapsed.view.events.get('A26').record.result.authority.status, 'within');
  assert.equal(actions(lapsed).get('rollback').eligible, false);
  const revised = await extendView(data, {
    ...data.view.snapshot.history.byId.get('D1'), id: 'D2', revises: 'D1', at: at('10:05'),
  });
  assert.equal(read(revised).preferred, null);
  assert.deepEqual(read(revised).holds[0].reasons, ['producer-goal-not-current', 'consumer-goal-not-current']);
  assert.equal(actions(revised).get('rollback').eligible, false);
  assert.equal(actions(revised, 'board').get('withdraw').eligible, true);
  assert.equal(reliance(data.view, data.state, data.checks, at('20:00')).fallback, null);
});

test('opening and adoption require the accepted close even with a later requested instant', async t => {
  const initial = await start(t);
  const first = await registered(initial, 'R26', 'research-abcdef012345');
  assert.ok(actions(first, 'selector', at('05:01')).get('trial').reasons.includes('qualification-open'));
  const trial = await opened(first, 'T26');
  assert.throws(() => transition(...args(trial, adoption(trial))), /benefit-open/);
  const completed = await closed(trial);
  assert.equal(actions(completed).get('adopt').eligible, true);
  assert.equal(actions(completed, 'selector', at('18:00')).get('adopt').eligible, false);
  const disputed = await extendView(completed, challenge('T26'));
  assert.equal(actions(disputed).get('adopt').eligible, false);
  assert.equal(read(disputed).preferred, initial.state.incumbent);
  await assert.rejects(registered(first, 'R27', 'research-111111111111'), /comparison-open/);
});

test('ordinary disputes follow decisive citations and require independent resolution', async t => {
  const initial = await start(t, declaration => {
    declaration.appointments.push({ ...declaration.appointments[0], actor: 'curator' });
  });
  const observation = {
    kind: 'observation', actor: 'checker', subject: 'P26', goal: 'I1', source: { source: 'common-context' },
    reason: 'Verify isolation.', circumstances: 'Synthetic sessions.', measure: 'isolation', unit: 'test', value: true,
  };
  const evidence = await extendView(initial, { ...observation, id: 'fact' },
    { ...observation, id: 'additional', supports: ['fact'] }, { ...observation, id: 'diagnostic' },
    { ...observation, id: 'self', actor: 'selector' });
  const first = await registered(evidence, 'R26', 'research-abcdef012345');
  const cited = await closed(await opened(first, 'T26', { actor: 'curator', supports: ['self'] }));
  assert.throws(() => transition(...args(cited, adoption(cited))), /dependent-actor/);
  assert.equal(actions(cited).get('adopt').eligible, false);
  const trial = await opened(first, 'T26');
  const sample = await closed(trial);
  const input = { ...adoption(sample), supports: ['additional'] };
  assert.throws(() => transition(...args(sample, { ...input, supports: ['self'] })), /dependent/);
  const data = await decide(sample, input);
  assert.equal(read(await extendView(data, challenge('diagnostic'))).preferred, data.state.incumbent);
  for (const id of ['fact', 'R26', 'T26', 'A26']) {
    const held = await extendView(data, challenge(id));
    assert.equal(read(held).preferred, null);
    assert.deepEqual(read(held).holds[0].disputes, ['dispute']);
    assert.equal(actions(held).get('register').eligible, false);
    assert.equal(actions(held).get('rollback').eligible, true);
    const self = await extendView(held, resolution('selector'));
    assert.equal(read(self).preferred, null);
    const invalid = request(self, 'rollback', 'back', { target: 'A26', resolution: 'selector-reply' });
    assert.throws(() => transition(...args(self, invalid)), /independent resolution/);
    const dismissed = await extendView(self, resolution());
    assert.equal(read(dismissed).preferred, data.state.incumbent);
    const upheld = await extendView(held, resolution('reviewer', 'uphold'));
    assert.equal(read(upheld).preferred, null);
    const rollback = request(upheld, 'rollback', 'back', { target: 'A26', resolution: 'reviewer-reply' });
    assert.equal(read(await decide(upheld, rollback)).preferred, initial.state.incumbent);
  }
  const invalidated = await extendView(sample, challenge('fact'));
  assert.throws(() => transition(...args(invalidated, { ...input, prefix: invalidated.view.snapshot.prefix })), /Disputed/);
});

test('incidents and earlier gate failures suspend reliance without preventing protection', async t => {
  const data = await firstAdoption(t);
  const contested = await extendView(data, challenge('G1'));
  const check = contested.checks.rounds.get('R26');
  check.incidents = { dependencies: ['G1', 'dispute'], holds: [], uses: [] };
  assert.equal(read(contested).preferred, data.state.incumbent);
  check.incidents.holds.push({ trial: 'later', reports: ['account'], reasons: ['missed-outcome'] });
  assert.equal(read(contested).preferred, null);
  assert.deepEqual(read(contested).holds[0].reports, ['account']);
  assert.equal(actions(contested).get('register').eligible, false);
  assert.equal(actions(contested).get('rollback').eligible, true);
  const second = await registered(data, 'R27', 'research-111111111111');
  const upstream = second.checks.rounds.get('R26');
  upstream.qualification.status = 'blocked';
  upstream.qualification.reasons.push('reused-digest');
  second.checks.budget.reasons.push('attempt-limit');
  second.checks.budget.remaining = 0;
  assert.equal(read(second).preferred, null);
  assert.equal(actions(second).get('trial').eligible, false);
  assert.equal(actions(second).get('rollback').eligible, true);
  assert.equal(actions(second).get('retain').eligible, true);
  const reverted = await decide(second, request(second, 'rollback', 'back', { target: 'A26' }));
  assert.equal(reverted.state.open, null);
  assert.equal(reverted.state.rounds.length, 2);
  assert.equal(read(reverted).preferred, identityKey(second.policy.starting));
  const challenged = await extendView(reverted, challenge('back'));
  assert.equal(read(challenged).preferred, null);
  assert.equal(read(await extendView(challenged, resolution())).preferred, read(reverted).preferred);
});

test('retirement closes affected work, prevents revival and requires an explicit stop for the incumbent', async t => {
  const initial = await start(t);
  const first = await registered(initial, 'R26', 'research-abcdef012345');
  const stop = request(first, 'retire', 'stop', { target: 'P26' });
  assert.throws(() => transition(...args(first, stop)), /stop/);
  const ended = await decide(first, { ...stop, stop: true });
  assert.equal(read(ended).preferred, null);
  assert.equal(ended.state.open, null);
  const retired = await decide(first, request(first, 'retire', 'remove', { target: 'R26' }));
  assert.equal(retired.state.open, null);
  assert.equal(read(retired).preferred, first.state.incumbent);
  await assert.rejects(registered(retired, 'R27', 'research-abcdef012345'), /available challenger/);
  const sample = await closed(await opened(first, 'T26'));
  const adopted = await decide(sample, adoption(sample));
  assert.throws(() => transition(...args(adopted, request(adopted, 'retire', 'stop', { target: 'A26' }))), /stop/);
  const removed = await decide(adopted, request(adopted, 'retire', 'remove', { target: 'P26' }));
  assert.equal(read(removed).preferred, adopted.state.incumbent);
  assert.equal(read(removed).fallback, null);
  const rolled = await decide(removed, request(removed, 'rollback', 'back', { target: 'A26' }));
  assert.equal(read(rolled).preferred, null);
  assert.equal(actions(rolled).get('register').eligible, false);
  assert.equal(actions(rolled).get('rollback').eligible, false);
});

test('only an explicit successor to a withdrawn or expired policy can reset the assumption and budget', async t => {
  const data = await firstAdoption(t);
  const latest = await registered(data, 'R27', 'research-111111111111');
  const withdraw = request(latest, 'withdraw', 'withdrawn', { target: 'P26' });
  assert.throws(() => transition(...args(latest, withdraw)), /panel-only/);
  const ended = await decide(latest, { ...withdraw, actor: 'board' });
  assert.equal(ended.state.open, null);
  assert.equal(ended.checks.budget.comparisons, 2);
  assert.equal(read(ended).preferred, null);
  assert.ok([...actions(ended).values()].every(row => !row.eligible));
  assert.throws(() => transition(...args(ended, request(ended, 'rollback', 'back', { target: 'A26' }))), /withdrawn/);

  function successor({ view, state }, time, closing) {
    const old = view.events.get('P26').record.request;
    const from = at(time), until = at('23:00');
    return {
      ...old, id: 'P27', previous: state.head, prefix: view.snapshot.prefix, at: from, from, until,
      reviewAt: at('22:00'), replaces: { policy: 'P26', state: closing, reason: 'Recheck the assumption.' },
      appointments: old.appointments.map(row => ({ ...row, from, until })),
    };
  }
  const early = successor(latest, '12:00', 'withdrawn');
  assert.throws(() => checkPolicy(latest.state, policyFor(latest.view.snapshot, early)), /ended policy/);
  for (const [prior, time, closing] of [[ended, '12:00', 'withdrawn'], [latest, '20:00', 'expired']]) {
    const input = successor(prior, time, closing);
    const { view, state } = prior;
    const policy = policyFor(view.snapshot, input);
    checkPolicy(state, policy);
    for (const change of [{ previous: null }, { replaces: undefined },
      { replaces: { ...input.replaces, policy: 'P25' } }, { replaces: { ...input.replaces, reason: '' } },
      { replaces: { ...input.replaces, state: closing === 'expired' ? 'withdrawn' : 'expired' } }]) {
      assert.throws(() => checkPolicy(state, policyFor(view.snapshot, { ...input, ...change })));
    }
    const fresh = await append(view, policy.key, 'define', 'I1', input, policy);
    assert.equal(fresh.state.head, fresh.view.events.get('P27').record.digest);
    assert.equal(fresh.state.adoptions.length, 0);
    assert.equal(fresh.state.open, null);
    assert.equal(fresh.checks.budget.comparisons, 0);
    assert.equal(read(fresh).preferred, identityKey(policy.starting));
  }
});

test('a second circumstance does not change the incumbent, head or rights of the first', async t => {
  const data = await firstAdoption(t);
  const { view, state } = data;
  const old = view.events.get('P26').record.request;
  const from = at('11:00');
  const input = {
    ...old, id: 'elsewhere', prefix: view.snapshot.prefix, scope: { ...old.scope, circumstance: 'other' },
    at: from, from, appointments: old.appointments.map(item => ({ ...item, from, actor: 'curator' })),
  };
  const policy = policyFor(view.snapshot, input);
  const elsewhere = await append(view, policy.key, 'define', 'I1', input, policy);
  const disputed = await extendView(elsewhere, challenge('elsewhere'));
  const original = current(disputed.view, state.key);
  assert.equal(read(disputed).preferred, null);
  assert.equal(read(original).preferred, state.incumbent);
  assert.equal(original.state.head, state.head);
  assert.equal(actions(original).get('rollback').eligible, true);
  assert.equal(actions(original, 'curator').get('rollback').eligible, false);
});
