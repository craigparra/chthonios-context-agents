import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { makeEvent } from '../../src/selection/event.js';
import { identityKey } from '../../src/selection/policy.js';
import { decide, review } from '../../src/selection/review.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes, readJson } from '../../src/trial/storage.js';
import { at } from './fixtures.js';
import { benefitSample, pilotRequest } from './pilot.js';
import { act, adoptionRequest, append, decision, incident, inspect, later, query, rollback, workflow } from './workflow.js';

function indexed(setup, name, changes) {
  const index = setup.file(name + '.json');
  fs.writeFileSync(index, jsonBytes({ ...setup.index, ...changes }));
  return { ...query(setup), index };
}

async function forge(setup, name, change) {
  const { record } = setup.event;
  const prefix = await historyOf(setup.snapshot.bytes.subarray(0, record.prefix.length));
  const body = structuredClone(record);
  change(body);
  const event = await makeEvent(prefix, body);
  fs.mkdirSync(setup.file(name));
  const review = setup.file(name + '/review.jsonl');
  fs.writeFileSync(setup.file(name + '/selection.json'), jsonBytes(event.record));
  fs.writeFileSync(review, event.next.bytes);
  const events = [...setup.index.events.slice(0, -1), name];
  return { ...indexed(setup, name, { events }), review };
}

test('only the original bindings determine the decision as issued', async t => {
  const adopted = await workflow(t);
  const originalDecision = {
    record: readJson(adopted.file('choice/selection.json')),
    finding: adopted.snapshot.history.byId.get('A26'),
  };
  const before = await inspect(adopted, 'A26');
  const b = identityKey(adopted.round.challenger);
  assert.deepEqual(before.changes, []);
  assert.deepEqual(adopted.receipt, { id: 'A26', policy: 'P26', action: 'adopt', digest: originalDecision.record.digest });
  assert.equal(before.current.reliance.preferred, b);
  assert.equal(before.current.budget.used, 31);
  const held = await incident(adopted);
  const latest = await review(query(held));
  const comparison = await review(query(held, 'A26'));
  assert.deepEqual(comparison.issued, originalDecision);
  assert.deepEqual(comparison.current, latest);
  assert.equal(latest.reliance.recorded, b);
  assert.equal(latest.reliance.preferred, null);
  assert.ok(comparison.changes.some(row => row.id === held.report.id && row.new && row.old === null));
  assert.ok(comparison.changes.some(row => row.id === 'later' && row.section === 'binding'));
  assert.equal(latest.rounds[0].benefit.status, 'passed');
  assert.equal(latest.rounds[0].benefit.laterUses.length, 1);
  assert.deepEqual(latest.rounds[0].incidents.holds[0].reports, [held.report.id]);
  assert.deepEqual(JSON.parse(JSON.stringify(comparison)), comparison);

  const moved = fs.mkdtempSync(path.join(os.tmpdir(), 'moved-selection-'));
  t.after(() => fs.rmSync(moved, { recursive: true, force: true }));
  fs.cpSync(held.root, moved, { recursive: true });
  const shuffled = structuredClone(held.index);
  for (const key of ['events', 'assessments', 'runs']) shuffled[key].reverse();
  fs.writeFileSync(path.join(moved, 'index.json'), jsonBytes(shuffled));
  fs.writeFileSync(path.join(moved, 'run-1/review.jsonl'), held.snapshot.bytes);
  const relocated = await review({
    review: path.join(moved, 'incident.jsonl'), index: path.join(moved, 'index.json'), policy: 'P26', from: 'A26',
  });
  assert.deepEqual(relocated, comparison);
  assert.ok(jsonBytes(relocated.issued.record).equals(fs.readFileSync(held.file('choice/selection.json'))));

  const missed = held.view.batch.applications.find(row => row.assessment.summary === 'missed').finding.id;
  const omittedLoss = indexed(held, 'loss', { assessments: held.index.assessments.filter(id => id !== missed) });
  const noBoundEvent = indexed(held, 'absent', { events: held.index.events.slice(0, -1) });
  const staleFork = await forge(adopted, 'fork', row => { row.request.previous = adopted.view.events.get('R26').record.digest; });
  const forgedSeal = await forge(adopted, 'false', row => { row.result.checks.rounds[0].benefit.counts.wins++; });
  const wrongScope = await forge(adopted, 'other', row => { row.scope = '1'.repeat(64); });
  const wrongTarget = await forge(adopted, 'target', row => { row.target = 'P26'; });
  const tampered = { ...query(held), review: held.file('whitespace.jsonl') };
  fs.writeFileSync(tampered.review, Buffer.concat([Buffer.from(' '), held.snapshot.bytes]));
  for (const input of [omittedLoss, staleFork, tampered, forgedSeal, noBoundEvent, wrongScope, wrongTarget]) {
    await assert.rejects(review(input));
  }
});

test('all three roles issue a real trial and adoption after two independently passing stages', async t => {
  for (const role of ['card', 'judge']) {
    const setup = await workflow(t, { role });
    const report = await inspect(setup);
    assert.deepEqual(report.history.map(row => row.id), ['P26', 'R26', 'T26', 'A26']);
    assert.equal(report.format, 'chthonios-selection-report/1');
    assert.equal(report.scope.role, role);
    assert.equal(report.budget.used, 15);
    assert.equal(report.rounds[0].qualification.counts.wins, 1);
    assert.equal(report.rounds[0].benefit.counts.wins, 2);
    assert.equal(report.rounds[0].benefit.counts.ties, 2);
    assert.equal(report.reliance.preferred, identityKey(setup.round.challenger));
    assert.equal(report.reliance.fallback, identityKey(setup.policy.starting));
    assert.deepEqual(report.history.at(-1).authority.then, { status: 'within', reasons: [] });
  }
});

test('rollback, retirement and explicit replacement leave the ended policy and its evidence visible', async t => {
  const held = await incident(await workflow(t));
  const rolled = await rollback(held);
  const restored = await inspect(rolled);
  assert.equal(restored.reliance.preferred, identityKey(held.policy.starting));
  assert.equal(restored.rounds[0].incidents.holds.length, 1);
  const retired = await act(rolled, 'retired', decision(rolled, 'retire', 'X26', { target: 'A26' }));
  const withdrawn = await act(retired, 'withdrawn', decision(retired, 'withdraw', 'W26', { actor: 'board', target: 'P26' }));
  const declaration = readJson(held.file('policy.json'));
  const from = at('11:01');
  const replacement = await act(withdrawn, 'replacement', {
    ...declaration, id: 'P27', previous: withdrawn.receipt.digest, prefix: withdrawn.snapshot.prefix,
    from, at: from, appointments: [{ ...declaration.appointments[0], from }],
    replaces: { policy: 'P26', state: 'withdrawn', reason: 'Investigate under a new mandate.' },
  }, 'define');
  const current = await inspect(replacement);
  assert.equal(current.budget.used, 0);
  assert.deepEqual(current.history.map(row => row.id), ['P27']);
  assert.deepEqual(current.rounds, []);
  const old = await review({ ...query(replacement), policy: 'P26' });
  assert.equal(old.status, 'ended');
  assert.equal(old.replacement, 'P27');
  assert.equal(old.reliance.preferred, null);
  assert.equal(old.budget.used, 31);
  assert.equal(old.retirements[0].target, 'A26');
  assert.equal(old.history.at(-1).id, 'W26');
  assert.equal(old.history.find(row => row.id === 'A26').authority.now.status, 'outside');
  await assert.rejects(inspect(replacement, 'A26'));
});

test('only the independent resolution can lift a suspension, without changing the issued decision', async t => {
  const setup = await workflow(t, { role: 'judge' });
  const question = {
    kind: 'challenge', target: 'A26', actor: 'independent-reviewer', id: 'question',
    at: at('12:00'), example: 'Shared plan.', grounds: 'Possible leakage.', reason: 'Check the decision.', requested: 'Investigate.',
  };
  const resolution = {
    kind: 'resolution', challenge: question.id, actor: 'selector', id: 'self', verdict: 'dismiss',
    reason: 'The synthetic evidence supports the decision.',
  };
  const blocked = await append(setup, 'challenged', [question, resolution]);
  const conflict = await inspect(blocked, 'A26');
  assert.equal(conflict.current.reliance.preferred, null);
  assert.equal(conflict.current.disputes[0].status, 'open');
  assert.equal(conflict.current.disputes[0].conflicts[0].id, 'self');
  const dismissed = await append(blocked, 'dismissed', [{ ...resolution, actor: 'reviewer', id: 'independent' }]);
  const restored = await inspect(dismissed, 'A26');
  assert.equal(restored.current.reliance.preferred, identityKey(setup.round.challenger));
  assert.deepEqual(restored.issued, conflict.issued);
  assert.ok(restored.changes.some(row => row.id === 'independent'));
});

test('a new binding can reveal earlier consumption without changing the original gap', async t => {
  const observed = await workflow(t, { stop: 'observed', close: false });
  const extra = await later(observed, 'extra', { time: at('09:59'), alias: { source: 'split-1-report' } });
  const closed = await append({ ...extra, index: observed.index, indexPath: observed.indexPath }, 'closed', [{
    kind: 'correction', target: 'T26', actor: 'coordinator', id: 'close', at: at('10:00'),
    note: 'The trial interval has closed.', reason: 'Report the cutoff.',
  }]);
  const retained = await act(closed, 'retained', decision(closed, 'retain', 'Keep', { round: 'R26' }));
  const expanded = indexed(retained, 'expanded', { runs: extra.index.runs });
  const { issued, current, changes } = await review({ ...expanded, from: 'Keep' });
  const earlier = issued.record.result.checks.rounds[0].benefit;
  assert.ok(earlier.reasons.includes('unknown-inputs'));
  assert.ok(!earlier.reasons.includes('extra-applicable-use'));
  const now = current.rounds[0].benefit;
  assert.ok(now.reasons.includes('extra-applicable-use'));
  assert.equal(now.rows[0].extra[0].trial, 'extra');
  assert.equal(now.rows[0].extra[0].at, at('09:59'));
  assert.ok(changes.some(row => row.id === 'extra' && row.section === 'binding'));
  assert.ok(changes.some(row => row.section === 'benefit' && row.family === now.rows[0].family &&
    row.old && row.new && row.reasons.includes('extra-applicable-use')));
});

test('an uncollected slot remains in the report and neither an invented count nor a bare pointer opens a trial', async t => {
  const setup = await workflow(t, { stop: 'round' });
  const pending = await inspect(setup);
  const qualification = pending.rounds[0].qualification;
  assert.equal(qualification.status, 'pending');
  assert.equal(qualification.counts.scheduled, 4);
  assert.equal(qualification.counts.resolved, 0);
  assert.equal(qualification.benchmark.slots.length, 12);
  assert.equal(pending.budget.used, 3);
  assert.equal(pending.open, 'R26');
  assert.deepEqual(pending.history.map(row => row.action), ['define', 'register']);
  assert.ok(pending.gaps.length);
  const trial = pilotRequest(setup);
  await assert.rejects(act(setup, 'invented', { ...trial, counts: { wins: 9 } }));
  await assert.rejects(act(setup, 'too-early', trial), /qualification-open/);
  const unverified = await makeEvent(setup.snapshot, {
    scope: setup.policy.scope, action: 'trial', target: setup.round.id,
    request: trial, result: { passed: true }, bindings: setup.view.bindings,
  });
  const bare = setup.file('bare.jsonl');
  fs.writeFileSync(bare, unverified.next.bytes);
  await assert.rejects(review({ ...query(setup), review: bare }), /Missing selection event/);
  await assert.rejects(act({ ...setup, review: bare }, 'skip', trial), /Missing selection event/);
  for (const name of ['invented', 'too-early', 'skip']) assert.ok(!fs.existsSync(setup.file(name)));
});

test('every scope retains its own head but must bind all preceding selection records', async t => {
  const setup = await workflow(t, { stop: 'round' });
  const declaration = readJson(setup.file('policy.json'));
  const from = at('03:02');
  const second = {
    ...declaration, id: 'another', at: from, from, prefix: setup.snapshot.prefix,
    scope: { ...declaration.scope, circumstance: 'outside' },
    appointments: [{ ...declaration.appointments[0], from }],
  };
  const other = await act(setup, 'second', second, 'define');
  const independent = await inspect(other);
  assert.deepEqual(independent.history.map(row => row.id), ['another']);
  assert.equal(independent.budget.used, 0);
  const original = await review({ ...query(other), policy: 'P26' });
  assert.equal(original.head, setup.receipt.digest);
  assert.equal(original.open, 'R26');
  const skipped = await forge(other, 'missing-prior', row => { row.bindings = []; });
  await assert.rejects(review(skipped), /Missing selection predecessor/);
  for (const id of [setup.study.slots[0].request.trial, setup.registration.assignments[0].responses[0].id]) {
    await assert.rejects(act(setup, 'collision', { ...second, id }, 'define'), /Reserved selection ID/);
  }
  const keep = decision({ ...other, policy: setup.policy }, 'retain', 'closed', { round: 'R26' });
  const closed = await act({ ...other, policy: setup.policy }, 'keep', keep);
  const first = await inspect(closed);
  assert.equal(first.open, null);
  assert.equal(first.budget.comparisons, 1);
  assert.equal(first.budget.used, 3);
  await assert.rejects(review({ ...query(closed), policy: 'another', from: 'closed' }));
});

test('trial and adoption both enforce personal independence, including cited facts and prospective roles', async t => {
  const actors = ['reference-agent', 'control-checker', 'card-author', 'architect', 'observer'];
  const checked = await workflow(t, {
    stop: 'checked',
    changePolicy(policy) {
      for (const actor of actors) policy.appointments.push({ ...policy.appointments[0], actor });
    },
  });
  const fact = checked.snapshot.history.byId.get('observed-split-1');
  const cited = await append(checked, 'evidence', [
    { ...fact, id: 'claim-source', at: at('05:00'), actor: 'selector' },
    { ...fact, id: 'claim-copy', at: at('05:00'), supports: ['claim-source'] },
  ]);
  const trial = pilotRequest(cited);
  for (const actor of actors) await assert.rejects(act(cited, 'dependent', { ...trial, actor }), /independent|dependent-actor/);
  await assert.rejects(act(cited, 'cited', { ...trial, refutes: ['claim-copy'] }), /dependent evidence/);
  const pilot = await act(cited, 'approved', trial);
  const reserved = pilot.pilot.cases[0].decisions[0].id;
  const keep = decision(pilot, 'retain', reserved, { round: 'R26' });
  await assert.rejects(act(pilot, 'collision', keep), /Reserved selection ID/);
  const observed = await benefitSample(t, { setup: pilot });
  const adopt = adoptionRequest(observed);
  for (const actor of ['architect', 'observer']) {
    await assert.rejects(act(observed, 'self', { ...adopt, actor }), /dependent-actor/);
  }
  await assert.rejects(act(observed, 'stale', { ...adopt, previous: checked.round.previous }), /Stale/);
  await assert.rejects(act(observed, 'wrong', { ...adopt, round: 'another' }), /open comparison/);
  const input = observed.file('adopt.json');
  fs.writeFileSync(input, jsonBytes(adopt));
  const out = observed.file('audit/private');
  await assert.rejects(decide({ ...query(observed), input, out }), /overlaps/);
  assert.ok(!fs.existsSync(out));
  assert.ok(!fs.existsSync(observed.file('self')));
});

test('the author of the selected rubric cannot open a judge trial', async t => {
  const checked = await workflow(t, {
    role: 'judge', stop: 'checked',
    changePolicy(policy) {
      policy.appointments.push({ ...policy.appointments[0], actor: 'assessor' });
    },
  });
  const report = await inspect(checked);
  const { actions } = report.actions.find(row => row.actor === 'assessor');
  assert.ok(actions.find(row => row.action === 'trial').reasons.includes('dependent-actor'));
  await assert.rejects(act(checked, 'self', { ...pilotRequest(checked), actor: 'assessor' }), /dependent-actor/);
  assert.ok(!fs.existsSync(checked.file('self')));
});

test('another delegate cannot adopt on an operational fact supplied by the trial opener', async t => {
  const observed = await workflow(t, {
    stop: 'observed',
    changePolicy(policy) {
      policy.appointments.push({ ...policy.appointments[0], actor: 'curator' });
    },
    readings(slot, rows) {
      if (slot.trial !== 'op-1-challenger-plan') return;
      rows.push({ ...rows[0], id: 'independent-outcome', actor: 'downstream-observer' });
      rows.unshift({ ...rows[0], id: 'opener-fact', measure: 'reader-count', actor: 'selector', value: 2 });
      rows[1].supports = ['opener-fact'];
    },
  });
  const report = await inspect(observed);
  const [{ benefit }] = report.rounds;
  assert.ok(benefit.dependencies.includes('opener-fact'));
  assert.equal(benefit.status, 'blocked');
  const { actions } = report.actions.find(row => row.actor === 'curator');
  assert.ok(actions.find(row => row.action === 'adopt').reasons.includes('dependent-actor'));
  await assert.rejects(act(observed, 'choice', { ...adoptionRequest(observed), actor: 'curator' }), /dependent-actor/);
  assert.ok(!fs.existsSync(observed.file('choice')));

  // If the cited fact is disputed, the independent observation still
  // corroborates the same verdict without relying on the opener.
  const disputed = await append(observed, 'disputed', [{
    kind: 'challenge', actor: 'independent-reviewer', id: 'question-count', target: 'opener-fact',
    reason: 'Check the count.', example: 'Another reader.', grounds: 'Unverified list.', requested: 'Recount.',
  }]);
  const [{ benefit: corroborated }] = (await inspect(disputed)).rounds;
  assert.equal(corroborated.status, 'passed');
  assert.ok(corroborated.dependencies.includes('independent-outcome'));
  assert.ok(!corroborated.actors.includes('selector'));
});

test('the completed historical benchmark cannot support a retrospective registration', async t => {
  const setup = await workflow(t, { completed: true, stop: 'prospective' });
  await assert.rejects(act(setup, 'round', setup.request, 'register'), /policy, study, audit and comparison in order/);
  assert.ok(!fs.existsSync(setup.file('round')));
});

test('an expiry replacement ends all earlier actions, including panel withdrawal of that policy', async t => {
  const setup = await workflow(t, { stop: 'round' });
  const declaration = readJson(setup.file('policy.json'));
  const from = at('20:01'), until = at('23:00');
  const replacement = await act(setup, 'successor', {
    ...declaration, id: 'P27', previous: setup.receipt.digest, prefix: setup.snapshot.prefix,
    from, at: from, until, reviewAt: at('22:00'), appointments: [{ ...declaration.appointments[0], from, until }],
    replaces: { policy: 'P26', state: 'expired', reason: 'Use a new mandate.' },
  }, 'define');
  const old = await review({ ...query(replacement), policy: 'P26' });
  assert.equal(old.status, 'ended');
  assert.equal(old.reliance.preferred, null);
  assert.ok(old.actions.every(row => row.actions.every(action => !action.eligible)));
  assert.equal(old.open, null);
  assert.equal(old.rounds.length, 1);
});

test('a later contradiction traces the benchmark forecast, protected use and its observations', async t => {
  const adopted = await workflow(t, {
    changePolicy(policy) {
      policy.when = { measure: 'routine', unit: 'use' };
      policy.safeguards = [{ kind: 'value', measure: 'safe', unit: 'plan', op: 'eq', target: true }];
    },
  });
  const { qualification } = adopted.adoption.record.result.checks.rounds[0];
  const win = qualification.rows.find(row => row.result === 'win');
  const prediction = qualification.forecasts.predictions.find(row => row.slot === win.candidateSlot);
  const input = { trial: prediction.producer, output: 'answer' };
  const trial = 'observed-plan', commission = 'subsequent-plan';
  const { terms } = adopted.pilot.cases[0].consumers[0];
  const observation = {
    kind: 'observation', subject: trial, trial, goal: 'I1', actor: 'observer', source: { trial, output: 'plan' },
    reason: 'Check the later plan.', circumstances: 'The architect used the benchmark answer.',
  };
  const later = await append(adopted, 'contradiction', [
    { ...terms, id: commission, permitted: [input], at: at('11:00'), until: at('18:00'), maxTrials: 1 },
    { kind: 'start', id: trial, actor: 'architect', commission, inputs: [input], reason: 'Read the answer.' },
    { kind: 'finish', id: 'plan-finished', trial, actor: 'architect', result: 'success', outputs: ['plan'],
      reason: 'Return a plan.' },
    { ...observation, id: 'plan-assessment', measure: 'missed-readers', value: 1, unit: 'consumers', denominator: 2 },
    { ...observation, id: 'plan-type', measure: 'evaluation/1/provenance', unit: 'use', value: 'operational' },
    { ...observation, id: 'routine-plan', measure: 'routine', unit: 'use', value: true },
    { ...observation, id: 'safe-plan', measure: 'safe', unit: 'plan', value: false },
  ]);
  const { current, changes } = await inspect(later, 'A26');
  assert.equal(current.reliance.preferred, null);
  assert.ok(current.rounds[0].qualification.reasons.includes('protected-breach'));
  for (const id of [trial, 'plan-finished', 'plan-assessment', 'plan-type', 'routine-plan', 'safe-plan']) {
    assert.ok(current.dependencies.includes(id), 'missing dependency ' + id);
    assert.ok(changes.some(row => row.section === 'evidence' && row.id === id && row.new.id === id));
  }
  const forecast = changes.find(row => row.section === 'forecast' && row.id === prediction.finding);
  assert.deepEqual(forecast.old, prediction);
  assert.equal(forecast.new.result, 'contradictionOnly');
  assert.ok(forecast.reasons.includes('contradicts'));
  const protectedUse = changes.find(row => row.section === 'protected-use' && row.id === trial);
  assert.equal(protectedUse.old, null);
  assert.equal(protectedUse.new.breach, true);
  assert.equal(protectedUse.new.producer, prediction.producer);
  assert.ok(protectedUse.reasons.includes('protected-breach'));
});
