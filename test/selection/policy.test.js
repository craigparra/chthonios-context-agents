import assert from 'node:assert/strict';
import test from 'node:test';
import { sha256 } from '../../src/kit/version.js';
import { authority, identityKey, policyFor, scopeKey } from '../../src/selection/policy.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes } from '../../src/trial/storage.js';
import { at, setup } from './fixtures.js';

test('the panel appoints the selector for one role and time window', async t => {
  const { snapshot, declaration } = await setup(t);
  const policy = policyFor(snapshot, declaration);
  const right = (actor, action, time) => authority(snapshot, policy, { actor, action, at: at(time) });
  assert.equal(right('selector', 'adopt', '10:01').status, 'within');
  assert.equal(right('coordinator', 'adopt', '10:01').status, 'outside');
  assert.equal(right('selector', 'adopt', '20:00').status, 'outside');
  assert.equal(right('selector', 'withdraw', '10:01').status, 'outside');
  assert.equal(right('board', 'withdraw', '10:01').status, 'within');
  assert.equal(right('selector', 'commission', '10:01').status, 'outside');
  const work = policy.scope;
  const card = { ...work, role: 'card' };
  assert.equal(policy.key, sha256(jsonBytes(['impact', 'I1', 'indirect', 'work', null])));
  assert.notEqual(scopeKey(work), scopeKey(card));
  assert.notEqual(scopeKey(work), scopeKey({ ...work, goal: 'I2' }));
  assert.equal(policy.terms.producer.goal.id, 'I1');
  assert.equal(policy.terms.consumer.directive.id, 'D1');
  const appointment = declaration.appointments[0];
  const selfAppointment = { ...declaration, actor: 'selector' };
  const unknownPower = { ...declaration, appointments: [{ ...appointment, actions: ['commission'] }] };
  const onwardDelegation = { ...declaration, appointments: [{ ...appointment, mayDelegate: true }] };
  const zeroWins = { ...declaration, minimum: { ...declaration.minimum, wins: 0 } };
  const badWindow = { ...declaration, appointments: [{ ...appointment, until: at('20:01') }] };
  const impossibleLimit = { ...declaration, maximum: { ...declaration.maximum, operationalFamilies: 3 } };
  for (const bad of [selfAppointment, unknownPower, onwardDelegation, zeroWins, badWindow, impossibleLimit]) {
    assert.throws(() => policyFor(snapshot, bad));
  }
});

test('appointment boundaries retain all UTC digits and permission checks stay independent', async t => {
  const { snapshot, declaration } = await setup(t);
  const from = '2026-12-15T01:00:00.00001Z';
  const until = '2026-12-15T01:00:00.00002Z';
  const appointment = { actor: 'selector', actions: ['close'], from, until };
  const policy = policyFor(snapshot, { ...declaration, appointments: [appointment] });
  const right = (time, action = 'close') => authority(snapshot, policy, { actor: 'selector', action, at: time });
  assert.equal(right(at('01:00')).status, 'outside');
  assert.deepEqual(right(from), { status: 'within', reasons: [] });
  assert.equal(right(from, 'rollback').status, 'outside');
  assert.equal(right(until.replace('Z', '0Z')).status, 'outside');
  assert.equal(right('invalid').status, 'outside');
});

test('a mandate requires a fresh name, exact prefix and verified approval', async t => {
  const { snapshot, declaration } = await setup(t);
  const approval = { source: 'common-context', revision: '1' };
  assert.deepEqual(policyFor(snapshot, { ...declaration, approval }).approval, approval);
  const { prefix, appointments: [appointment], consumer, scope, maximum } = declaration;
  for (const changes of [
    { approval: { ...approval, revision: '2' } }, { approval: { directive: 'I1' } },
    { id: '-P26' }, { id: 'P\0X' }, { id: 'D1' }, { id: 'board' }, { id: 'common-context' }, { id: 'impact' },
    { prefix: { ...prefix, sha256: '0'.repeat(64) } }, { prefix: { ...prefix, pos: 2 } },
    { scope: { ...scope, corpus: 'other' } }, { consumer: { ...consumer, goal: 'missing' } },
    { appointments: [{ ...appointment, actor: 'reviewer' }] }, { appointments: [appointment, appointment] },
    { at: at('00:59') }, { reviewAt: at('21:00') }, { reason: '\uD800' }, { reason: '  ' },
    { maximum: { ...maximum, attempts: 18 } },
    { maximum: { ...maximum, attempts: Number.MAX_SAFE_INTEGER + 1 } }, { previous: 'ab' },
    { ceilings: [{ measure: 'cost', unit: 'USD', source: 'harness', maximum: Infinity }] },
    { safeguards: [{ kind: 'judgement', rubric: 'ok?', unit: 'decision', target: true }] },
  ]) assert.throws(() => policyFor(snapshot, { ...declaration, ...changes }));
});

test('a stranded ancestor ends delegated authority on either branch', async t => {
  const { snapshot, declaration } = await setup(t);
  const policy = policyFor(snapshot, declaration);
  const revision = { ...snapshot.history.byId.get('D1'), id: 'D2', revises: 'D1', pos: snapshot.prefix.pos + 1 };
  const revised = await historyOf(Buffer.concat([snapshot.bytes, jsonBytes(revision)]));
  const request = { actor: 'selector', action: 'adopt', at: at('10:01') };
  assert.equal(authority(revised, policy, request).status, 'outside');
  assert.equal(authority(snapshot, policy, request).status, 'within');
  assert.equal(authority(revised, policy, { ...request, actor: 'board', action: 'withdraw' }).status, 'within');
  const current = { ...declaration, prefix: revised.prefix, approval: { directive: 'D2' } };
  assert.throws(() => policyFor(revised, { ...current, scope: { ...current.scope, goal: 'D2' } }), /consumer/i);
  assert.throws(() => policyFor(revised, { ...current, consumer: { ...current.consumer, goal: 'D2' } }), /producer/i);
});

test('work identities pin known settings, shared inputs and the seed schedule', async t => {
  const { declaration: { starting } } = await setup(t);
  const { settings, inputs } = starting;
  const digest = identityKey(starting);
  assert.equal(digest, sha256(jsonBytes(starting)));
  assert.notEqual(digest, identityKey({ ...starting, runtimeSeeds: [17, 29] }));
  assert.notEqual(digest, identityKey({ ...starting, inputs: [] }));
  assert.notEqual(digest, identityKey({ ...starting, settings: { ...settings, kit: ['research-abcdef012345'] } }));
  for (const changes of [
    { id: 'renamed' }, { settings: { ...settings, seed: null } }, { settings: {} },
    { inputs: [inputs[0], inputs[0]] }, { inputs: [{ ...inputs[0], scope: 'case' }] },
  ]) assert.throws(() => identityKey({ ...starting, ...changes }));
});

test('the work allowance covers both benchmark partitions and all pinned repetitions', async t => {
  const { snapshot, declaration } = await setup(t);
  const define = (attempts, runtimeSeeds = null) => policyFor(snapshot, {
    ...declaration, maximum: { ...declaration.maximum, attempts }, starting: { ...declaration.starting, runtimeSeeds },
  });
  // 3 construction + 16 operational starts leave 12 for two configurations
  // on a development family and two held-out families, twice each.
  for (const attempts of [19, 30]) assert.throws(() => define(attempts), /attempt limit/);
  assert.equal(define(31).maximum.attempts, 31);
  assert.throws(() => define(36, [11, 12, 13]), /attempt limit/);
  assert.equal(define(37, [11, 12, 13]).maximum.attempts, 37);
});

test('the minimum construction budget covers each defect class before applying evaluator minima', async t => {
  const { snapshot, declaration } = await setup(t);
  const { cardDigest, expectation, ...base } = declaration;
  const card = { ...base, question: 'Which readers?', changes: ['card'], scope: { ...base.scope, role: 'card' },
    starting: { role: 'card', digest: cardDigest } };
  const defects = [...base.defects, { id: 'Invented reader', consequence: 'Unnecessary work.' }];
  const define = (policy, attempts, families) => policyFor(snapshot, {
    ...policy, defects, minimum: { ...policy.minimum, families }, maximum: { ...policy.maximum, attempts },
  });
  // Two triples of construction starts, plus 12 benchmark and 16 operational starts for work.
  assert.throws(() => define(declaration, 31, 2), /attempt limit/);
  assert.equal(define(declaration, 34, 2).maximum.attempts, 34);
  // Evaluators need 12 operational starts and the greater of the two construction requirements.
  assert.throws(() => define(card, 17, 1), /attempt limit/);
  assert.equal(define(card, 18, 1).maximum.attempts, 18);
  assert.throws(() => define(card, 20, 3), /attempt limit/);
  assert.equal(define(card, 21, 3).maximum.attempts, 21);
});

test('card and judge mandates pin the complete card or one exact rubric and judge', async t => {
  const { snapshot, declaration } = await setup(t);
  const { cardDigest, expectation, ...base } = declaration;
  const question = 'Did the answer name every reader?';
  const rubricDigest = sha256(Buffer.from(question));
  base.minimum = { ...base.minimum, families: 1 };
  // Evaluators qualify on the controls without running the parent benchmark.
  base.maximum = { ...base.maximum, attempts: 15 };
  const card = { ...base, question, changes: ['card'], scope: { ...base.scope, role: 'card' },
    starting: { role: 'card', digest: cardDigest } };
  const judge = { ...base, question, target: true, changes: ['judge'], scope: { ...base.scope, role: 'judge', rubricDigest },
    starting: { role: 'judge', actor: 'judge-A', persona: null, rubricDigest, unit: 'decision' } };
  assert.notEqual(policyFor(snapshot, card).key, policyFor(snapshot, judge).key);
  assert.notEqual(identityKey(judge.starting), identityKey({ ...judge.starting, persona: 'reader' }));
  assert.notEqual(scopeKey(judge.scope), scopeKey({ ...judge.scope, rubricDigest: 'a'.repeat(64) }));
  assert.throws(() => policyFor(snapshot, { ...card, starting: { role: 'card', digest: cardDigest.slice(0, 12) } }));
  assert.throws(() => policyFor(snapshot, { ...judge, starting: { ...judge.starting, actor: 'unknown' } }));
  assert.throws(() => policyFor(snapshot, { ...judge, starting: { ...judge.starting, rubricDigest: 'a'.repeat(64) } }));
  assert.throws(() => policyFor(snapshot, { ...judge, starting: declaration.starting }));
});
