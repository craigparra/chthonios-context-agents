import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { prepare } from '../../src/benchmark/prepare.js';
import { budget } from '../../src/selection/budget.js';
import { registerRound, registrationIssues } from '../../src/selection/comparison.js';
import { makeEvent } from '../../src/selection/event.js';
import { loadView } from '../../src/selection/evidence.js';
import { identityKey } from '../../src/selection/policy.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes } from '../../src/trial/storage.js';
import { inProcess } from '../benchmark/example.js';
import { captureAttempt } from '../benchmark/fixtures.js';
import { boundary, extend, observations } from '../evaluation/returns.js';
import { at } from './fixtures.js';
import { issueRound, prospective } from './study.js';

function attempt(commission, id, actor = 'analyst') {
  return { kind: 'start', id, commission, actor, inputs: [], reason: 'Attempt the commissioned task.' };
}

function argumentsFor({ view, policy, request }, snapshot = view.snapshot, changes = {}) {
  return [{ ...view, snapshot }, policy, policy.starting, { ...request, prefix: snapshot.prefix, ...changes }];
}

test('decisions must precede results and retaining a baseline refunds no work', async t => {
  const setup = await prospective(t);
  const { view, policy, study, registration, request } = setup;
  const round = registerRound(...argumentsFor(setup));
  assert.equal(round.cases.length, 2);
  const before = budget(view.snapshot, policy, [], round);
  assert.equal(before.planned, 12);
  assert.equal(before.used, 3);
  const commission = study.design.cases[0].commission;
  const attempted = await extend(view.snapshot, study.slots.map(({ request }) =>
    attempt(request.commission, request.trial)));
  const closed = [{ ...round, closed: 'retain' }];
  const afterRetain = budget(attempted, policy, closed, null);
  assert.equal(afterRetain.used, 15);
  assert.equal(afterRetain.remaining, 25);
  assert.equal(afterRetain.comparisons, 1);
  const extra = await extend(attempted, [
    { ...attempt(commission, 'extra', 'architect'), at: at('19:00') },
    { kind: 'finish', id: 'failed', actor: 'architect', trial: 'extra', result: 'failure',
      outputs: [], reason: 'The additional attempt failed.' },
  ]);
  assert.equal(extra.trials.get('extra').status, 'outside');
  const afterFailedExtra = budget(extra, policy, closed, null);
  assert.equal(afterFailedExtra.used, 16);
  const short = budget(extra, policy, closed, { commissions: ['new'], starts: Array(25).fill('pending') });
  assert.ok(short.reasons.includes('attempt-limit'));

  const oldExample = argumentsFor(await prospective(t, { completed: true }));
  const earlyStart = argumentsFor(setup, await extend(view.snapshot, [attempt(commission, 'premature')]));
  const vote = observations(registration).find(item => item.actor === 'judge-A');
  const earlyVote = argumentsFor(setup, await extend(view.snapshot, [vote]));
  const lateRegistration = argumentsFor(setup, await extend(view.snapshot, [boundary(registration)]),
    { at: registration.design.closesAt });
  const changedKitAndModel = argumentsFor(await prospective(t, { changeBenchmark({ design }) {
    design.candidates[0].settings.model = 'another-model';
  } }));
  const revisedCase = argumentsFor(await prospective(t, { changeBenchmark(data) {
    const { design, bytes } = data;
    const { id, inputs, commission } = design.cases[0];
    const records = bytes.toString().trimEnd().split('\n').map(line => JSON.parse(line));
    records.find(record => record.id === commission).permitted.push({ source: 'pilot-1' });
    data.bytes = Buffer.concat(records.map(jsonBytes));
    design.candidates[0].replacements = [{ caseId: id, path: inputs[0].path,
      ref: { source: 'pilot-1' }, sha256: 'a'.repeat(64) }];
  } }));
  for (const invalid of [oldExample, earlyStart, earlyVote, lateRegistration, changedKitAndModel, revisedCase]) {
    assert.throws(() => registerRound(...invalid));
  }
  assert.throws(() => registerRound(...oldExample), /in order/);
  assert.throws(() => registerRound(...earlyStart), /early-start/);
  assert.throws(() => registerRound(...changedKitAndModel), /outside policy/);
  assert.equal(round.registeredPos, request.prefix.pos + 1);
});

test('registration freezes all scheduled records, exact authority, timing and identities', async t => {
  const setup = await prospective(t, { changeBenchmark({ design }) { design.runtimeSeeds = [17, 31]; } });
  const { study, view, policy, request, registration } = setup;
  const round = registerRound(view, policy, identityKey(policy.starting), request);
  assert.deepEqual(JSON.parse(jsonBytes(round)), round);
  assert.deepEqual(round.challenger.runtimeSeeds, [17, 31]);
  assert.deepEqual(round.differences.map(row => row.field), ['settings.kit']);
  assert.deepEqual(round.cases.map(row => row.caseId), ['indirect', 'uncertain']);
  assert.deepEqual(round.controls.map(row => row.id), ['renewal-readers']);
  assert.deepEqual(round.other.cases.map(row => row.caseId), ['billing']);
  assert.deepEqual(round.other.encounters.map(row => row.incident), ['split-1', 'split-2']);
  assert.deepEqual(round.reservations, [
    ...study.slots.map(slot => slot.request.trial),
    ...registration.assignments.flatMap(job => [job.id, ...job.responses.map(response => response.id)]),
  ]);
  const { challenger, attestations, scenarios } = request;
  const zeroes = '0'.repeat(64);
  const stamp = '2026-12-15T03:59:59.99999Z';
  assert.equal(registerRound(...argumentsFor(setup, view.snapshot, { at: stamp, qualifiesAt: at('04:00') })).at, stamp);
  assert.throws(() => registerRound(view, policy, challenger, request), /incumbent/);
  const attemptRegistration = changes => registerRound(...argumentsFor(setup, view.snapshot, changes));
  for (const id of ['board', 'impact', 'pilot-1', 'P26', 'control-1', 'B26', 'E26', ...round.reservations]) {
    assert.throws(() => attemptRegistration({ id }), /already in use/);
  }
  for (const changes of [
    { actor: 'coordinator' }, { previous: null }, { previous: zeroes }, { policy: 'wrong' },
    { prefix: { ...request.prefix, sha256: zeroes } }, { at: at('02:59') }, { at: at('04:00') },
    { study: { ...request.study, digest: zeroes } }, { audit: { ...request.audit, digest: zeroes } },
    { qualifiesAt: stamp }, { trialClosesAt: at('05:00') }, { reviewAt: at('10:00') }, { reviewAt: at('18:01') },
    { format: 'chthonios-selection-comparison/2' }, { unknown: 1 }, { limitations: '' },
    { challenger: request.incumbent }, { challenger: { ...challenger, inputs: [] } },
    { challenger: { ...challenger, runtimeSeeds: [31, 17] } },
    { scenarios: scenarios.slice(1) }, { scenarios: [...scenarios, scenarios[0]] },
    { attestations: attestations.slice(1) }, { attestations: [...attestations, attestations[0]] },
  ]) assert.throws(() => attemptRegistration(changes));
});

test('the immediately preceding selection event is required even at equal instants', async t => {
  const setup = await prospective(t);
  const { view, request, policy } = setup;
  const prior = await makeEvent(view.snapshot, {
    scope: policy.key, target: policy.id, action: 'retire', bindings: view.bindings, result: {},
    request: { ...request, id: 'prior', format: 'chthonios-selection-decision/1', action: 'retire' },
  });
  const current = { ...view, snapshot: prior.next };
  const updated = { ...request, prefix: prior.next.prefix };
  const register = () => registerRound(current, policy, policy.starting, updated);
  assert.throws(register, /Missing earlier/);
  current.events = new Map([...view.events, [prior.finding.id, prior]]);
  assert.throws(register, /predecessor/);
  updated.previous = prior.record.digest;
  assert.equal(register().registeredPos, prior.finding.pos + 1);
});

test('the study must bind the entire policy successor including its final line feed', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'comparison-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const invoke = inProcess(root);
  const setup = await prospective(t, { root, invoke(args) {
    if (args[0] === 'benchmark' && args[1] === 'define') {
      const original = fs.readFileSync(path.join(root, args[2]));
      args[2] = 'shorter.jsonl';
      fs.writeFileSync(path.join(root, args[2]), original.subarray(0, -1));
    }
    return invoke(args);
  } });
  assert.throws(() => registerRound(...argumentsFor(setup)), /in order/);
});

test('reject unclassified reserved cases and a relevant family split across circumstances or partitions', async t => {
  const unknown = await prospective(t, { changeAudit(design) { design.cases[2].scenario = null; } });
  assert.throws(() => registerRound(...argumentsFor(unknown)), /Unclassified/);
  const split = await prospective(t, {
    changeBenchmark({ design }) { design.cases[2].family = design.cases[1].family; },
    changeAudit(design) { design.cases[2].scenario = 'direct'; },
  });
  assert.throws(() => registerRound(...argumentsFor(split)), /split/);
  const partition = await prospective(t, { changeAudit(design) { design.sets[0].family = 'billing'; } });
  assert.throws(() => registerRound(...argumentsFor(partition)), /split/);
});

test('early observations, assessments and preparations remain visible without the original attachments', async t => {
  const setup = await prospective(t);
  const { view, file, registration, review, study } = setup;
  const vote = observations(registration).find(row => row.actor === 'judge-A');
  const extra = await extend(view.snapshot, [{ ...vote, id: 'outside-reservation' }]);
  assert.throws(() => registerRound(...argumentsFor(setup, extra)), /early-response/);
  const assessment = await extend(view.snapshot, [{
    ...boundary(registration), at: registration.design.at, target: vote.trial,
    method: 'scorecard/1/' + study.card.digest + '/' + 'a'.repeat(64),
  }]);
  assert.throws(() => registerRound(...argumentsFor(setup, assessment)), /early-assessment/);
  const options = {
    review, study: file('study'), number: 1, at: at('03:02'), files: file(study.slots[0].caseId), out: file('premature'),
  };
  const receipt = await prepare(options);
  const issued = await issueRound(setup);
  assert.deepEqual(registrationIssues(issued.view, issued.round), []);
  const recorded = await captureAttempt(setup, { ...options, review: issued.review }, receipt);
  const snapshot = await historyOf(fs.readFileSync(recorded.review));
  const index = file('extended-index.json');
  fs.writeFileSync(index, jsonBytes({ ...issued.index, runs: ['run-' + receipt.request.trial] }));
  const extended = await loadView(snapshot, index);
  assert.deepEqual(registrationIssues(extended, issued.round), ['early-preparation']);
  const tooSoon = await extend(view.snapshot, [vote]);
  assert.ok(registrationIssues({ ...view, snapshot: tooSoon }, issued.round).includes('early-response'));
});

test('evaluator comparisons pin both cards or judges and charge only actual parent starts', async t => {
  for (const role of ['card', 'judge']) {
    const setup = await prospective(t, { role });
    const { policy, study, request: { challenger }, registration } = setup;
    const { round, snapshot } = await issueRound(setup);
    assert.deepEqual(round.starts, []);
    const before = budget(snapshot, policy, [], round);
    assert.equal(before.planned, 0);
    assert.equal(before.used, 3);
    const vote = observations(registration).find(row => row.actor === 'judge-A');
    const responded = await extend(snapshot, [{ ...vote, at: at('03:01') }]);
    assert.equal(budget(responded, policy, [round]).used, 3);
    const started = await extend(responded, [attempt(study.design.cases[0].commission, 'optional')]);
    assert.equal(budget(started, policy, [round]).used, 4);
    const wrong = role === 'card' ? [{ digest: 'a'.repeat(64) }] :
      [{ actor: 'architect' }, { persona: 'new' }, { unit: 'count' }, { rubricDigest: 'f'.repeat(64) }];
    for (const fields of wrong) {
      assert.throws(() => registerRound(...argumentsFor(setup, setup.snapshot,
        { challenger: { ...challenger, ...fields } })), /registered|assigned/);
    }
  }
});

test('capacity covers each new allocation, rejects reuse and resets only at a new policy', async t => {
  const { round, snapshot, policy } = await issueRound(await prospective(t));
  const [first, second, third, construction] = round.commissions;
  const pilot = { commissions: [third], starts: Array.from({ length: 16 }, (_, i) => 'pilot-' + i) };
  const previous = { ...round, commissions: [first, second, construction] };
  const attempted = await extend(snapshot, round.starts.map(id => attempt(first, id)));
  const proposed = budget(attempted, policy, [previous], pilot);
  assert.equal(proposed.used + proposed.planned, 31);
  assert.deepEqual(proposed.reasons, []);
  const closed = { ...previous, pilot, closed: 'retain' };
  const used = await extend(attempted, Array.from({ length: 25 }, (_, i) => attempt(third, 'later-' + i)));
  assert.deepEqual(budget(used, policy, [closed]), { used: 40, remaining: 0, planned: 0, comparisons: 1, reasons: [] });
  const later = { ...round, id: 'R27', commissions: ['new-commission'] };
  assert.deepEqual(budget(used, policy, [closed], later).reasons, ['attempt-limit']);
  const overrun = await extend(used, [attempt(construction, 'overrun')]);
  assert.deepEqual(budget(overrun, policy, [closed]).reasons, ['attempt-limit']);
  const secondRound = { ...later, id: 'R28', commissions: ['other'] };
  assert.deepEqual(budget(snapshot, policy, [closed, later], secondRound).reasons, ['comparison-limit']);
  assert.deepEqual(budget(overrun, { ...policy, id: 'P27' }, [closed, later]),
    { used: 0, remaining: 40, comparisons: 0, planned: 0, reasons: [] });
  assert.throws(() => budget(snapshot, policy, [closed], pilot), /already dedicated/);
  assert.throws(() => budget(snapshot, policy, [closed], round), /already dedicated/);
});
