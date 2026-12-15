import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { sha256 } from '../../src/kit/version.js';
import { benefit } from '../../src/selection/benefit.js';
import { makeEvent } from '../../src/selection/event.js';
import { loadView } from '../../src/selection/evidence.js';
import { incidents } from '../../src/selection/incidents.js';
import { identityKey } from '../../src/selection/policy.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes } from '../../src/trial/storage.js';
import { extend } from '../evaluation/returns.js';
import { at } from './fixtures.js';
import { benefitSample } from './pilot.js';

async function adopted(t, options) {
  const setup = await benefitSample(t, options);
  const { view, snapshot, policy, pilot, round } = setup;
  const monitoring = { observer: 'incident-observer', instructions: 'Trace later plans.', reviewAt: at('18:00') };
  const request = {
    format: 'chthonios-selection-decision/1', action: 'adopt', id: 'A26', actor: 'selector', at: at('10:01'),
    reason: 'Prefer the challenger for the stated scope.', policy: policy.id, round: round.id, monitoring,
    prefix: snapshot.prefix, previous: view.events.get(pilot.id).record.digest,
  };
  const after = { incumbent: identityKey(round.challenger), descriptor: round.challenger };
  const adoption = await makeEvent(snapshot, {
    scope: policy.scope, action: 'adopt', target: round.id, request, bindings: view.bindings,
    result: { after, monitoring, pilot: pilot.id },
  });
  return { ...setup, adoption, snapshot: adoption.next };
}

// Commission a separate session on the retained answer after adoption. None
// of the new starts or observations is part of the closed operational pair.
async function later(setup, trial, options = {}) {
  const { pilot, policy, file, invoke, snapshot, index } = setup;
  const item = pilot.cases[0];
  const side = options.side ?? 'challenger';
  const slot = item.consumers.find(row => row.side === side);
  const { instructions, settings, actor, output } = slot;
  const now = at('11:00');
  const write = (name, value) => fs.writeFileSync(file(name), jsonBytes(value));
  const input = slot.inputs[0];
  const producer = input.ref.trial;
  const bytes = fs.readFileSync(file('run-' + producer + '/outputs/answer.json'));
  const files = trial + '-files', prep = trial + '-prep', run = trial + '-run';
  fs.mkdirSync(file(files));
  fs.writeFileSync(file(files + '/' + input.path), bytes);
  const inputs = [{ ...input, sha256: sha256(bytes) }];
  if (slot.advice) {
    const label = options.label ?? (side === 'challenger' ? 'investigate' : 'accept');
    fs.writeFileSync(file(files + '/advice.txt'), label + '\n');
    inputs.push(slot.advice[label]);
  }
  const commission = {
    ...slot.terms, id: trial + '-commission', maxTrials: 1, at: now, until: at('17:00'),
    permitted: inputs.map(row => row.ref), ...options.terms,
  };
  const before = await extend(snapshot, [commission]);
  const history = trial + '.jsonl';
  fs.writeFileSync(file(history), before.bytes);
  write(trial + '.json', {
    format: 'chthonios-trial-request/1', corpus: 'impact', trial, actor, commission: commission.id, at: now,
    reason: 'Plan another change.', intent: 'initial', instructions, settings, inputs,
  });
  await invoke(['trial', 'prepare', history, trial + '.json', '--files', files, '--out', prep]);
  const result = {
    format: 'chthonios-trial-result/1', trial, actor, settings, reporter: 'synthetic-harness',
    startedAt: now, finishedAt: now, startReason: 'Read the answer.', finishReason: 'Submit the plan.',
    result: 'success', finish: 'finish-' + trial, outputs: [output],
    inputs: inputs.map(({ ref, sha256 }) => ({ ref, sha256 })),
    taskSha256: sha256(fs.readFileSync(file(prep + '/work/task.json'))),
  };
  options.result?.(result);
  write(trial + '-result.json', result);
  write(files + '/' + output.path, { readers: options.success ? ['Dispatch', 'Courier'] : ['Dispatch'] });
  await invoke(['trial', 'record', history, prep, trial + '-result.json', '--files', files, '--out', run]);
  const updated = { ...index, runs: [...index.runs, run] };
  const indexPath = file(trial + '-index.json');
  fs.writeFileSync(indexPath, jsonBytes(updated));
  const after = await historyOf(fs.readFileSync(file(run + '/review.jsonl')));
  const view = await loadView(after, indexPath);
  const observation = {
    kind: 'observation', actor: 'downstream-observer', trial, subject: trial, goal: policy.consumer.goal,
    source: { trial, output: output.name }, reason: 'Check the retained plan.', circumstances: 'Synthetic mapping.',
  };
  const outcome = { ...observation, id: trial + '-outcome', measure: 'missed-readers', value: options.success ? 0 : 1,
    unit: 'consumers', denominator: 2 };
  const provenance = { ...observation, id: trial + '-type', measure: 'evaluation/1/provenance', value: 'operational',
    unit: 'use', reason: 'Test fixture representing reported provenance.' };
  const decision = slot.advice ? item.decisions.find(row => row.side === side).id : null;
  const link = { producer, decision, circumstance: policy.scope.circumstance };
  const report = {
    ...observation, actor: 'incident-observer', subject: 'A26', id: trial + '-report',
    measure: 'selection/1/incident', value: 'adverse', unit: 'use', supports: [outcome.id],
    circumstances: 'selection/1/' + JSON.stringify(link) + '\nChecked the plan against the answer.',
  };
  return { ...setup, view, snapshot: after, index: updated, outcome, provenance, report, link };
}

function challenge(report) {
  return { kind: 'challenge', actor: 'independent-reviewer', target: report.id, id: 'question',
    example: 'Another kit revision.', grounds: 'The version may differ.', reason: 'Recheck.', requested: 'Check the input.' };
}

function resolve(verdict) {
  return { kind: 'resolution', actor: 'reviewer', id: 'reviewed', challenge: 'question', verdict, reason: 'Checked.' };
}

async function check(setup, ...entries) {
  const { view, policy, adoption } = setup;
  const snapshot = await extend(view.snapshot, entries);
  const result = incidents({ ...view, snapshot }, policy, adoption);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
  return result;
}

test('disproving one attribution cannot erase another established breach', async t => {
  const setup = await adopted(t);
  const { policy, pilot, round } = setup;
  const first = await later(setup, 'first');
  const old = await later(first, 'old', { side: 'incumbent' });
  const last = await later(old, 'last', { success: true });
  const { report, outcome, provenance } = first;
  const absent = { ...report, supports: [] };
  const unknown = await check(first, absent);
  const dismissedChallenge = await check(first, absent, challenge(report), resolve('dismiss'));
  const wrongVersion = await check(old, old.outcome, old.provenance, old.report);
  const corroborated = await check(first, outcome, provenance, report, {
    ...report, id: 'second-report', actor: 'observer',
  }, challenge(report), resolve('uphold'));
  const favourable = { ...report, value: 'favourable' };
  const labelledFavourable = await check(first, outcome, provenance, favourable);
  const conflictingPass = await check(first, outcome, provenance, favourable,
    { ...outcome, id: 'same-use-pass', actor: 'observer', value: 0 });
  const challengedFailure = await check(first, outcome, provenance, favourable, challenge(outcome));
  const differentLaterSuccess = await check(last, outcome, provenance, report,
    last.outcome, last.provenance, { ...last.report, value: 'favourable' });
  assert.equal(unknown.holds.length, 1);
  assert.equal(dismissedChallenge.holds.length, 1);
  assert.equal(wrongVersion.holds.length, 0);
  assert.equal(corroborated.uses.length, 1);
  assert.equal(corroborated.holds.length, 1);
  assert.equal(labelledFavourable.holds.length, 1);
  assert.equal(conflictingPass.uses[0].outcome.status, 'contested');
  assert.equal(conflictingPass.holds.length, 1);
  assert.equal(challengedFailure.uses[0].outcome.undisputed, 'unknown');
  assert.equal(challengedFailure.holds.length, 1);
  for (const target of [provenance, { id: first.link.producer }]) {
    const disputed = await check(first, outcome, provenance, favourable, challenge(target));
    assert.equal(disputed.holds.length, 1);
  }
  assert.equal(differentLaterSuccess.holds.length, 1);
  assert.equal(differentLaterSuccess.holds[0].trial, 'first');
  assert.equal(corroborated.uses[0].reports.length, 2);
  assert.equal(corroborated.uses[0].outcome.status, 'missed');
  assert.ok(corroborated.dependencies.includes(outcome.id));
  assert.deepEqual(benefit(last.view, policy, round, pilot).counts, benefit(setup.view, policy, round, pilot).counts);
});

test('only independent resolution can discredit an unsupported attribution', async t => {
  const setup = await later(await adopted(t), 'unconfirmed');
  const { outcome, provenance, report } = setup;
  const absent = { ...report, supports: [] };
  const question = challenge(report);
  const reply = { kind: 'response', id: 'reply', actor: report.actor, challenge: question.id,
    answer: 'The attribution may have been mistaken.', reason: 'Respond.' };
  const annotation = { kind: 'correction', actor: report.actor, id: 'note', target: report.id,
    note: 'Another kit may have been used.', reason: 'Annotate.' };
  const open = await check(setup, absent, question, reply, annotation);
  assert.equal(open.holds.length, 1);
  assert.equal(open.uses[0].challenges[0].status, 'open');
  assert.ok(open.uses[0].accounts[0].reasons.includes('missing-outcome-link'));
  const conflict = await check(setup, absent, question, { ...resolve('uphold'), actor: report.actor });
  assert.equal(conflict.holds.length, 1);
  assert.equal(conflict.uses[0].challenges[0].conflicts.length, 1);
  const upheld = await check(setup, absent, question, resolve('uphold'));
  assert.equal(upheld.holds.length, 0);
  assert.equal(upheld.uses[0].accounts[0].discredited, true);
  assert.equal(upheld.uses[0].challenges[0].status, 'upheld');
  const remaining = await check(setup, absent, { ...absent, id: 'another', actor: 'observer' }, question, resolve('uphold'));
  assert.deepEqual(remaining.holds[0].reports, ['another']);
  const proved = await check(setup, outcome, provenance, report, question, resolve('uphold'));
  assert.deepEqual(proved.holds[0].reasons, ['missed-outcome']);
  assert.ok(proved.dependencies.includes('reviewed'));
});

test('malformed and excluded reports stay visible with no weight', async t => {
  const setup = await later(await adopted(t), 'excluded');
  const { outcome, provenance, report, link } = setup;
  const claims = [
    { actor: 'selector' }, { actor: 'architect' }, { actor: 'analyst' }, { actor: 'assessor' }, { actor: 'checker' },
    { actor: 'board' }, { actor: 'card-author' }, { unit: 'trial' }, { value: 'success' },
    { source: { trial: link.producer, output: 'answer' } }, { circumstances: 'selection/1/{\ninvalid' },
    { circumstances: 'selection/1/' + JSON.stringify(link) + '\n   ' },
    { circumstances: 'selection/1/' + JSON.stringify({ ...link, extra: true }) + '\nOther.' },
    { circumstances: 'selection/1/' + JSON.stringify({ ...link, decision: 'unsupported' }) + '\nOther.' },
    { circumstances: 'selection/1/' + JSON.stringify({ ...link, circumstance: 'direct' }) + '\nOther.' },
  ].map((changes, i) => ({ ...report, id: 'excluded-' + i, ...changes }));
  const { trial, ...noTrial } = report;
  const early = { ...report, trial: 'op-1-challenger-plan', id: 'early',
    source: { trial: 'op-1-challenger-plan', output: 'plan' } };
  const result = await check(setup, outcome, provenance, ...claims, noTrial, early);
  assert.equal(result.holds.length, 0);
  assert.deepEqual(result.uses.map(row => row.trial), [trial, null, early.trial]);
  assert.deepEqual(result.uses[0].reports, claims.map(row => row.id));
  assert.ok(result.uses.every(row => row.accounts.every(item => !item.eligible && item.reasons.length)));
  assert.equal((await check(setup, outcome, provenance)).uses.length, 0);
});

test('only uncontested compliance on the same use or verified inapplicability clears an adverse report', async t => {
  const setup = await later(await adopted(t, {
    changePolicy(policy) {
      policy.when = { measure: 'routine', unit: 'use' };
      policy.safeguards = [{ kind: 'value', measure: 'safe', unit: 'plan', op: 'eq', target: true }];
    },
  }), 'questioned', { success: true });
  const { outcome, provenance, report } = setup;
  const applicable = { ...outcome, id: 'routine', measure: 'routine', unit: 'use', value: true };
  const safe = { ...outcome, id: 'safe', measure: 'safe', unit: 'plan', value: true };
  const records = [outcome, provenance, applicable, safe, report];
  const cleared = await check(setup, ...records);
  assert.equal(cleared.holds.length, 0);
  assert.ok(cleared.uses[0].reasons.includes('compliant'));
  const contrary = { ...outcome, id: 'contrary', actor: 'observer', value: 1 };
  const conflict = await check(setup, ...records, contrary, challenge(contrary));
  assert.equal(conflict.holds.length, 1);
  assert.equal(conflict.uses[0].outcome.status, 'contested');
  assert.equal((await check(setup, ...records, challenge(outcome))).holds.length, 1);
  const outside = await check(setup, outcome, provenance, { ...applicable, value: false }, report);
  assert.equal(outside.holds.length, 0);
  assert.ok(outside.uses[0].reasons.includes('outside-condition'));
  const failed = await check(setup, outcome, provenance, applicable, { ...safe, value: false },
    { ...report, value: 'favourable' });
  assert.ok(failed.holds[0].reasons.includes('failed-safeguard'));
  const disputedSafety = await check(setup, outcome, provenance, applicable, { ...safe, value: false },
    { ...report, value: 'favourable' }, { ...safe, actor: 'observer', id: 'safer' }, challenge(safe));
  assert.equal(disputedSafety.uses[0].safeguards[0].status, 'contested');
  assert.equal(disputedSafety.holds.length, 1);
  const disputedScope = await check(setup, outcome, provenance, applicable, { ...safe, value: false },
    { ...report, value: 'favourable' }, challenge(applicable));
  assert.equal(disputedScope.holds.length, 1);
  for (const change of [{ unit: 'people' }, { denominator: 0 }, { actor: 'selector' }]) {
    const gap = await check(setup, { ...outcome, ...change }, provenance, applicable, safe, report);
    assert.equal(gap.holds.length, 1);
  }
  const unknown = await check(setup, outcome, { ...provenance, value: 'unknown' }, applicable, safe, report);
  assert.equal(unknown.holds.length, 1);
  const simulated = await check(setup, outcome, { ...provenance, value: 'simulated' }, applicable, safe, report);
  assert.equal(simulated.holds.length, 1);
});

test('resource limits apply to both executions and require matching units and source', async t => {
  const cost = { measure: 'cost', source: 'meter', unit: 'AUD', value: 2 };
  const setup = await adopted(t, {
    changePolicy(policy) { policy.ceilings = [{ measure: 'cost', source: 'meter', unit: 'AUD', maximum: 2 }]; },
    result(slot, result) { result.measurements = [cost]; },
  });
  for (const [name, reading] of [['over', { value: 3 }], ['source', { source: 'estimate' }], ['unit', { unit: 'USD' }]]) {
    const use = await later(setup, name, { success: true, result(row) { row.measurements = [{ ...cost, ...reading }]; } });
    const report = name === 'over' ? { ...use.report, value: 'favourable' } : use.report;
    const result = await check(use, use.outcome, use.provenance, report);
    assert.ok(result.holds[0].reasons.includes(name === 'over' ? 'ceiling-exceeded' : 'unverified-ceiling'));
    assert.equal(result.uses[0].accounts[0].attribution.ceilings[0].status, 'within');
  }
});

test('later advice requires the verified earlier finding or vote and the correct neutral handover', async t => {
  for (const role of ['card', 'judge']) {
    const setup = await adopted(t, { role });
    const use = await later(setup, role);
    const { report, outcome, provenance } = use;
    const breached = await check(use, outcome, provenance, { ...report, value: 'favourable' });
    assert.equal(breached.holds.length, 1);
    const { attribution } = breached.uses[0].accounts[0];
    assert.equal(attribution.status, 'matched');
    assert.equal(attribution.recommendation, 'investigate');
    const old = await later(setup, role + '-old', { side: 'incumbent' });
    const wrong = await check(old, old.outcome, old.provenance, old.report);
    assert.equal(wrong.holds.length, 0);
    assert.ok(wrong.uses[0].reasons.includes('different-method'));
    const other = await later(setup, role + '-other', { label: 'accept', success: true });
    const mismatch = await check(other, other.outcome, other.provenance, other.report);
    assert.equal(mismatch.holds.length, 1);
    assert.ok(mismatch.holds[0].reasons.includes('wrong-recommendation'));
    const missing = await check(use, outcome, provenance, { ...report,
      circumstances: 'selection/1/' + JSON.stringify({ ...use.link, decision: 'absent' }) + '\nMissing.' });
    assert.ok(missing.holds[0].reasons.includes('missing-prior-decision'));
  }
});

test('the verified recipient binding distinguishes a wrong attribution from absent proof', async t => {
  const setup = await adopted(t);
  const first = await later(setup, 'submitted', { success: true });
  const { report, outcome, provenance } = first;
  const missing = await check({ ...first, view: { ...first.view, batch: setup.view.batch } }, outcome, provenance, report);
  assert.ok(missing.holds[0].reasons.includes('missing-execution'));
  const noUse = await later(setup, 'unreported', { success: true, result(row) { row.inputs = null; } });
  const gap = await check(noUse, noUse.outcome, noUse.provenance, noUse.report);
  assert.ok(gap.holds[0].reasons.includes('unverified-handover'));
  const different = await later(setup, 'different', { terms: { task: 'Check the plan for a different purpose.' } });
  const wrongTask = await check(different, different.outcome, different.provenance, different.report);
  assert.equal(wrongTask.holds.length, 0);
  assert.ok(wrongTask.uses[0].reasons.includes('outside-scope'));
  const old = await later(setup, 'other-version', { side: 'incumbent' });
  const misattributed = await check(old, old.outcome, old.provenance, {
    ...old.report, circumstances: report.circumstances,
  });
  assert.equal(misattributed.holds.length, 0);
  const account = misattributed.uses[0].accounts[0];
  assert.equal(account.link.producer, first.link.producer);
  assert.equal(account.attribution.producer, old.link.producer);
  assert.equal(account.attribution.status, 'different');
});

test('an unrelated later diagnostic cannot make an existing incident disappear', async t => {
  const setup = await later(await adopted(t), 'diagnosed');
  const { outcome, provenance, report, link } = setup;
  const diagnostic = {
    ...outcome, actor: report.actor, id: 'diagnostic', subject: link.producer, trial: link.producer,
    source: { trial: link.producer, output: 'answer' }, measure: 'judgement/unrelated', unit: 'answer', value: true,
  };
  const result = await check(setup, outcome, provenance, report, diagnostic);
  assert.equal(result.holds.length, 1);
  assert.equal(result.uses[0].accounts[0].eligible, true);
  assert.ok(!result.dependencies.includes(diagnostic.id));
});
