import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { sha256 } from '../../src/kit/version.js';
import { benefit } from '../../src/selection/benefit.js';
import { loadView } from '../../src/selection/evidence.js';
import { observeUse } from '../../src/selection/uses.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes } from '../../src/trial/storage.js';
import { extend } from '../evaluation/returns.js';
import { at } from './fixtures.js';
import { benefitSample } from './pilot.js';

function measure({ view, policy, round, pilot }) {
  const result = benefit(view, policy, round, pilot);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
  return result;
}

function reuse(pilot, time, input = pilot.cases[0].consumers[0].inputs[0].ref) {
  const { terms } = pilot.cases[0].consumers[0];
  return [
    { ...terms, at: time, id: 'repeat', until: at('17:00'), permitted: [input] },
    { kind: 'start', id: 'repeat-plan', actor: terms.recipient, commission: 'repeat', inputs: [input],
      at: time, reason: 'Try the same work again.' },
  ];
}

test('four independent uses per side yield two improvements and two ties', async t => {
  const result = measure(await benefitSample(t));
  assert.equal(result.status, 'passed');
  assert.deepEqual(result.rows.map(r => r.result), ['win', 'win', 'tie', 'tie']);
  assert.equal(result.counts.families, 4);
  assert.equal(result.counts.wins, 2);
  assert.ok(result.rows.every(row => ['incumbent', 'challenger'].every(side =>
    row.contributions[side].summary === 'met' && row[side].type === 'operational')));

  const sameBytes = measure(await benefitSample(t, {
    answer(slot, content) { if (slot.trial.startsWith('op-4-')) content.evidence = 'Same evidence.'; },
    plan(slot, plan) { if (slot.trial === 'op-4-incumbent-plan') plan.readers.pop(); },
  }));
  assert.equal(sameBytes.counts.wins, 2);
  assert.equal(sameBytes.rows[3].result, 'unresolved');
  assert.equal(sameBytes.status, 'blocked');

  const lateDiscovery = measure(await benefitSample(t, {
    more: pilot => [...reuse(pilot, at('09:59')), {
      kind: 'finish', id: 'repeat-finish', actor: 'architect', trial: 'repeat-plan',
      outputs: [], result: 'failure', at: at('10:00'), reason: 'Stopped.',
    }],
  }));
  const laterReuse = measure(await benefitSample(t, { more: pilot => reuse(pilot, at('10:00')) }));
  assert.equal(lateDiscovery.status, 'blocked');
  assert.equal(laterReuse.status, 'passed');
  assert.equal(laterReuse.laterUses.length, 1);

  const simulated = measure(await benefitSample(t, { provenance: 'simulated' }));
  const contested = measure(await benefitSample(t, {
    readings(slot, rows) { rows.push({ ...rows[0], id: 'opposed-' + slot.trial, value: 1 - rows[0].value }); },
  }));
  const allTies = measure(await benefitSample(t, { plan(slot, plan, expected) { plan.readers = expected; } }));
  const unknownType = measure(await benefitSample(t, { provenance: 'unknown' }));
  const extraUse = measure(await benefitSample(t, { more: pilot => reuse(pilot, at('09:00')) }));
  const regression = measure(await benefitSample(t, {
    plan(slot, plan) { if (slot.trial === 'op-4-challenger-plan') plan.readers.pop(); },
  }));
  assert.equal(regression.counts.losses, 1);
  assert.equal(allTies.counts.ties, 4);
  const failedSafeguard = measure(await benefitSample(t, {
    changePolicy(policy) { policy.safeguards = [{ kind: 'value', measure: 'safe', unit: 'plan', op: 'eq', target: true }]; },
    readings(slot, rows) { if (slot.side === 'incumbent') rows.at(-1).value = false; },
  }));
  for (const bad of [simulated, contested, allTies, unknownType, extraUse, regression, failedSafeguard]) {
    assert.equal(bad.status, 'blocked');
  }
});

test('both advice comparisons require benefit from actual recommendations on the common work', async t => {
  for (const role of ['card', 'judge']) {
    const result = measure(await benefitSample(t, {
      role, more: pilot => reuse(pilot, at('09:59'), { source: 'advice-accept' }),
    }));
    assert.equal(result.status, 'passed');
    assert.deepEqual(result.rows.map(row => row.result), ['win', 'win', 'tie', 'tie']);
    assert.ok(result.rows.every(row => row.extra.length === 0));
    const allTies = measure(await benefitSample(t, { role, plan(slot, plan, expected) { plan.readers = expected; } }));
    assert.equal(allTies.status, 'blocked');
    assert.deepEqual(allTies.reasons, ['insufficient-wins']);
    const variable = measure(await benefitSample(t, {
      role, plan(slot, plan) { if (slot.trial === 'op-4-incumbent-plan') plan.readers.pop(); },
    }));
    assert.equal(variable.counts.wins, 2);
    assert.ok(variable.rows[3].reasons.includes('different-results-on-identical-bytes'));
    assert.equal(variable.status, 'blocked');
  }
});

test('each recipient must receive and use exactly the scheduled work under matching conditions', async t => {
  const result = measure(await benefitSample(t, {
    role: 'card',
    prepare(slot, request) {
      if (slot.trial === 'op-1-challenger-plan') request.instructions.push('Try a different approach.');
      if (slot.trial === 'op-2-incumbent-plan') request.inputs.reverse();
    },
    result(slot, report) {
      if (slot.trial === 'op-3-challenger-plan') report.inputs.pop();
      if (slot.trial === 'op-4-incumbent-plan') report.settings.modelRevision = 'new';
    },
  }));
  assert.equal(result.status, 'blocked');
  assert.equal(result.counts.unresolved, 4);
  assert.ok(result.rows[0].reasons.includes('preparation-differs-from-plan'));
  assert.ok(result.rows[1].reasons.includes('wrong-handover'));
  assert.ok(result.rows[2].reasons.includes('wrong-handover'));
  assert.ok(result.rows[3].reasons.includes('reported-use-differs-from-plan'));
});

test('all scheduled pairs stay visible in an open or incomplete collection', async t => {
  const missing = measure(await benefitSample(t, { limit: 0 }));
  assert.equal(missing.status, 'blocked');
  assert.equal(missing.counts.scheduled, 4);
  assert.equal(missing.counts.unresolved, 4);
  assert.ok(missing.rows.every(row => row.incumbent.outcome.status === 'unknown'));
  const opened = await benefitSample(t, { close: false });
  assert.equal(measure(opened).status, 'pending');
  const after = await extend(opened.snapshot, [{
    kind: 'finding', actor: 'coordinator', id: 'close', target: opened.pilot.id, at: at('10:00'),
    method: 'Cutoff', reason: 'Mark closing.', uncertainty: 'Missing outcomes.', proposal: 'Check.',
    interpretation: 'Closed.', supports: [], refutes: [],
  }]);
  const closed = measure({ ...opened, view: { ...opened.view, snapshot: after } });
  assert.equal(closed.status, 'passed');
  assert.equal(closed.boundary.id, 'close');
  const late = measure(await benefitSample(t, {
    readings(slot, rows) {
      if (slot.trial === 'op-4-incumbent-plan') rows.push({ ...rows.shift(), at: at('10:00') });
    },
  }));
  assert.equal(late.status, 'blocked');
  assert.equal(late.rows[3].incumbent.outcome.status, 'unknown');
  assert.ok(late.rows[3].incumbent.evidence.some(record => record.at === at('10:00')));
});

function dispute(target) {
  return {
    kind: 'challenge', actor: 'independent-reviewer', id: 'question-' + target, target,
    example: 'A plan may omit a reader.', grounds: 'The observation may be incomplete.', requested: 'Recheck the mapping.', reason: 'Verify the cited fact.',
  };
}

async function extendGate(setup, ...entries) {
  const snapshot = await extend(setup.snapshot, entries);
  return measure({ ...setup, view: { ...setup.view, snapshot } });
}

test('a challenge can leave independent corroboration but cannot remove contrary evidence', async t => {
  const setup = await benefitSample(t, {
    readings(slot, rows) {
      if (slot.trial === 'op-1-challenger-plan') {
        const [outcome, provenance] = rows;
        rows.push({ ...outcome, id: 'same', actor: 'downstream-observer' },
          { ...provenance, id: 'confirmed', actor: 'downstream-observer' });
      }
      if (slot.trial === 'op-3-challenger-plan') {
        rows.unshift({ ...rows[0], id: 'cited', measure: 'reader-count', value: 2 });
        rows[1].supports = ['cited'];
      }
    },
  });
  const agreed = await extendGate(setup, dispute('outcome-op-1-challenger-plan'), dispute('provenance-op-1-challenger-plan'));
  assert.equal(agreed.status, 'passed');
  assert.equal(agreed.rows[0].challenger.disputes.length, 2);
  assert.ok(agreed.dependencies.includes('same'));
  assert.ok(agreed.dependencies.includes('confirmed'));
  assert.equal(agreed.counts.wins, 2);
  const indirect = await extendGate(setup, dispute('cited'));
  assert.equal(indirect.status, 'blocked');
  assert.ok(indirect.reasons.includes('disputed-outcome'));
  assert.equal(indirect.rows[2].challenger.outcome.undisputed, 'unknown');
  assert.ok(indirect.rows[2].challenger.citations.some(record => record.id === 'cited'));

  const conflict = measure(await benefitSample(t, {
    readings(slot, rows) {
      if (slot.trial !== 'op-1-challenger-plan') return;
      rows.push({ ...rows[0], id: 'opposed', value: 1, actor: 'downstream-observer' },
        { ...rows[1], id: 'simulated', value: 'simulated', actor: 'downstream-observer' });
    },
    more: () => [dispute('opposed'), dispute('simulated')],
  }));
  assert.equal(conflict.status, 'blocked');
  const { challenger } = conflict.rows[0];
  assert.equal(challenger.outcome.status, 'contested');
  assert.equal(challenger.outcome.undisputed, 'met');
  assert.ok(challenger.reasons.includes('conflicting-provenance'));
});

test('reserved returns require the assigned observer, correct source, unit and exposure', async t => {
  const invalid = measure(await benefitSample(t, {
    changePolicy(policy) { policy.when = { measure: 'routine', unit: 'use' }; },
    readings(slot, rows) {
      const [outcome, provenance] = rows;
      switch (slot.trial) {
        case 'op-1-incumbent-plan': outcome.denominator = 0; break;
        case 'op-1-challenger-plan': outcome.unit = 'people'; break;
        case 'op-2-incumbent-plan': outcome.source = slot.inputs[0].ref; break;
        case 'op-2-challenger-plan': rows.pop(); break;
        case 'op-3-incumbent-plan': outcome.actor = 'selector'; break;
        case 'op-3-challenger-plan': provenance.actor = 'assessor'; break;
        case 'op-4-incumbent-plan': outcome.actor = 'downstream-observer'; break;
        case 'op-4-challenger-plan': rows.unshift({ ...outcome, id: 'earlier' }); break;
      }
    },
  }));
  assert.equal(invalid.status, 'blocked');
  for (const row of invalid.rows) {
    for (const side of [row.incumbent, row.challenger]) assert.ok(side.reasons.length);
  }
  assert.equal(invalid.rows[1].challenger.applicability.status, 'unknown');
  assert.equal(invalid.rows[2].incumbent.outcome.rows[0].decision, 'excluded');
  assert.equal(invalid.rows[2].challenger.type, 'unknown');
  assert.equal(invalid.rows[3].incumbent.outcome.status, 'met');
  assert.ok(invalid.rows[3].incumbent.reasons.includes('invalid-reserved-outcome'));
});

test('unreserved observations can monitor later use but cannot serve as their own provenance', async t => {
  const { view, policy, pilot } = await benefitSample(t, { limit: 1 });
  const { trial } = pilot.cases[0].consumers[1];
  const later = observeUse(view, policy, { trial }, [], { afterPos: pilot.pos });
  assert.deepEqual(later.reasons, []);
  assert.equal(later.type, 'operational');
  assert.equal(later.outcome.status, 'met');
  assert.equal(observeUse(view, policy, { trial }, ['observer']).type, 'unknown');
  const overlap = observeUse(view, { ...policy, outcome: {
    kind: 'value', measure: 'evaluation/1/provenance', unit: 'use', op: 'eq', target: 'operational',
  } }, { trial });
  assert.ok(overlap.reasons.includes('overlapping-provenance'));
  assert.equal(overlap.type, 'unknown');
  assert.ok(observeUse(view, policy, { trial }, [], { afterPos: view.snapshot.prefix.pos })
    .reasons.includes('start-outside-window'));
});

async function bindingAfterClose(t, path) {
  const setup = await benefitSample(t, { close: false });
  const { file, invoke, index, pilot } = setup;
  const { actor, settings, instructions } = pilot.cases[0].consumers[0];
  const ref = { source: 'split-1-report' };
  const [commission, start] = reuse(pilot, at('09:59'), ref);
  const prepared = await extend(setup.snapshot, [commission]);
  const write = (name, value) => fs.writeFileSync(file(name), jsonBytes(value));
  fs.writeFileSync(file('before.jsonl'), prepared.bytes);
  const input = fs.readFileSync(file(path));
  fs.mkdirSync(file('alias-files'));
  fs.writeFileSync(file('alias-files/same.json'), input);
  write('alias.json', {
    format: 'chthonios-trial-request/1', corpus: 'impact', trial: start.id, actor,
    commission: commission.id, at: start.at, intent: 'initial', reason: start.reason, settings, instructions,
    inputs: [{ ref, path: 'same.json', sha256: sha256(input) }],
  });
  await invoke(['trial', 'prepare', 'before.jsonl', 'alias.json', '--files', 'alias-files', '--out', 'alias-prep']);
  const closed = await extend(prepared, [start, {
    kind: 'correction', target: pilot.id, actor: 'coordinator', id: 'close', at: pilot.closesAt,
    note: 'The trial interval has closed.', reason: 'Report the cutoff.',
  }]);
  const unbound = measure({ ...setup, view: { ...setup.view, snapshot: closed } });
  assert.ok(unbound.reasons.includes('unknown-inputs'));
  fs.writeFileSync(file('closed.jsonl'), closed.bytes);
  write('alias-result.json', {
    format: 'chthonios-trial-result/1', trial: start.id, actor, settings,
    startedAt: start.at, startReason: start.reason, finish: 'repeat-finish', finishedAt: at('10:01'),
    finishReason: 'Decline the duplicate assignment.', result: 'failure', reporter: 'synthetic-harness',
    taskSha256: sha256(fs.readFileSync(file('alias-prep/work/task.json'))),
    inputs: [{ ref, sha256: sha256(input) }], outputs: [],
  });
  await invoke(['trial', 'record', 'closed.jsonl', 'alias-prep', 'alias-result.json',
    '--files', 'alias-files', '--out', 'alias-run']);
  write('alias-index.json', { ...index, runs: [...index.runs, 'alias-run'] });
  const snapshot = await historyOf(fs.readFileSync(file('alias-run/review.jsonl')));
  return measure({ ...setup, view: await loadView(snapshot, file('alias-index.json')) });
}

test('a later binding reveals a failed second use under an alias at its original start', async t => {
  const revealed = await bindingAfterClose(t, 'run-op-1-incumbent-answer/outputs/answer.json');
  assert.equal(revealed.status, 'blocked');
  assert.equal(revealed.laterUses.length, 0);
  assert.ok(revealed.rows[0].reasons.includes('extra-applicable-use'));
  assert.deepEqual(revealed.rows[0].extra[0].sides, ['incumbent']);
  assert.equal(revealed.rows[0].extra[0].at, at('09:59'));
  assert.ok(revealed.rows[0].extra[0].use.reasons.includes('unfinished-use'));
  const indirect = await bindingAfterClose(t, 'run-op-1-incumbent-plan/outputs/plan.json');
  assert.equal(indirect.status, 'blocked');
  assert.deepEqual(indirect.rows[0].extra[0].sides, ['incumbent']);
});

test('prior use, untraceable inputs and transitive use count even without attachments', async t => {
  const prior = measure(await benefitSample(t, {
    beforeDecision(decision) {
      if (decision.id !== 'op-1-incumbent-decision') return;
      return [{
        kind: 'start', id: 'early', actor: 'architect', commission: 'op-1-research',
        reason: 'Read the first answer before assessment.', inputs: [{ trial: decision.trial, output: 'answer' }],
      }];
    },
  }));
  assert.ok(prior.rows[0].reasons.includes('prior-use'));
  assert.equal(prior.rows[0].extra[0].trial, 'early');

  const unresolved = measure(await benefitSample(t, {
    more(pilot) {
      const [commission, start] = reuse(pilot, at('09:30'));
      return [commission, { ...start, inputs: null }];
    },
  }));
  assert.ok(unresolved.reasons.includes('unknown-inputs'));
  assert.equal(unresolved.status, 'blocked');

  const transitive = measure(await benefitSample(t, {
    more: pilot => reuse(pilot, at('09:30'), { trial: 'op-1-challenger-plan', output: 'plan' }),
  }));
  assert.equal(transitive.status, 'blocked');
  assert.deepEqual(transitive.rows[0].extra[0].sides, ['challenger']);
  assert.ok(transitive.reasons.includes('extra-applicable-use'));
});

test('an uncontrolled answer in the ancestry and controlled material both prevent attribution', async t => {
  const setup = await benefitSample(t, {
    result(slot, result) {
      if (slot.trial === 'op-2-incumbent-answer') {
        result.inputs.push({ ref: { trial: 'op-1-challenger-plan', output: 'plan' }, sha256: null });
      }
      if (slot.trial === 'op-3-incumbent-answer') {
        result.inputs.push({ ref: { source: 'renewals-graph' }, sha256: null });
      }
    },
  });
  const result = measure(setup);
  assert.equal(result.status, 'blocked');
  assert.ok(result.rows[1].reasons.includes('shared-answer'));
  assert.ok(result.rows[2].reasons.includes('controlled-material'));
});

test('the attempt budget counts extra starts even on a closed commission, and each ceiling holds', async t => {
  const setup = await benefitSample(t, {
    changePolicy(policy) { policy.ceilings.push({ measure: 'cost', unit: 'AUD', source: 'meter', maximum: 2 }); },
    result(slot, report) { report.measurements = [{ measure: 'cost', unit: 'AUD', source: 'meter', value: 2 }]; },
  });
  const result = measure(setup);
  assert.equal(result.status, 'passed');
  assert.equal(result.budget.used, 31);
  const { actor, commission } = setup.pilot.cases[0].consumers[0];
  const starts = Array.from({ length: 10 }, (_, i) => ({
    kind: 'start', id: 'extra-' + i, actor, commission, at: at('10:01'), inputs: [], reason: 'Extra attempt.',
  }));
  const over = await extendGate(setup, ...starts);
  assert.equal(over.status, 'blocked');
  assert.equal(over.budget.used, 41);
  assert.ok(over.reasons.includes('attempt-limit'));
  const costly = measure(await benefitSample(t, {
    changePolicy(policy) { policy.ceilings.push({ measure: 'cost', unit: 'AUD', source: 'meter', maximum: 2 }); },
    result(slot, report) {
      report.measurements = [{ measure: 'cost', unit: 'AUD', source: 'meter',
        value: slot.trial === 'op-4-incumbent-plan' ? 3 : 1 }];
    },
  }));
  assert.equal(costly.status, 'blocked');
  assert.ok(costly.rows[3].incumbent.reasons.includes('ceiling-exceeded'));
});

test('shared success ties, shared misses fail, and an out-of-scope pair cannot be dropped', async t => {
  const gate = measure(await benefitSample(t, {
    changePolicy(policy) { policy.when = { measure: 'routine', unit: 'use' }; },
    answer(slot, answer) { answer.evidence = 'Same response.'; },
    plan(slot, plan) { if (slot.trial === 'op-1-challenger-plan') plan.readers.pop(); },
    readings(slot, rows) { if (slot.trial === 'op-2-incumbent-plan') rows.at(-1).value = false; },
  }));
  assert.equal(gate.status, 'blocked');
  assert.deepEqual(gate.rows.map(row => row.result), ['both-missed', 'unresolved', 'tie', 'tie']);
  assert.ok(gate.rows[1].reasons.includes('outside-condition'));
  assert.equal(gate.counts.bothMissed, 1);
  assert.equal(gate.counts.families, 4);
});
