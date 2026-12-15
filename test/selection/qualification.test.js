import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { measureOf } from '../../src/scorecard/protocol.js';
import { familyGate } from '../../src/selection/families.js';
import { qualify } from '../../src/selection/qualification.js';
import { loadView } from '../../src/selection/evidence.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes } from '../../src/trial/storage.js';
import { boundary, extend } from '../evaluation/returns.js';
import { impactRequest } from '../scorecard/fixtures.js';
import { at } from './fixtures.js';
import { issueRound, prospective, sample } from './study.js';

const gateOf = ({ view, policy, round }) => qualify(view, policy, round);

test('only complete fresh families under a trustworthy instrument qualify', async t => {
  const setup = await issueRound(await prospective(t));
  const open = gateOf(setup);
  const work = gateOf(await sample(t, { setup }));
  const fullCard = gateOf(await sample(t, { role: 'card' }));
  const betterJudge = gateOf(await sample(t, { role: 'judge' }));
  assert.equal(open.status, 'pending');
  assert.deepEqual([work.counts.scheduled, work.counts.families, work.counts.wins], [4, 2, 1]);
  assert.equal(work.status, 'passed');
  assert.equal(fullCard.status, 'passed');
  assert.equal(betterJudge.status, 'passed');
  const repeated = familyGate(Array(100).fill(work.rows.find(row => row.result === 'win')),
    { minimum: 2, wins: 1, closed: true, reasons: [] });
  const timeout = gateOf(await sample(t, { answer: () => null }));
  const falseAcceptance = gateOf(await sample(t, { responses: rows => {
    for (const row of rows) if (row.measure === 'missed-readers') row.value = 0;
  } }));
  const conflictingReference = gateOf(await sample(t, { dispute: 'overall-control-2' }));
  const regression = gateOf(await sample(t, { answer: (slot, readers) =>
    slot.configuration === 'new' && slot.caseId === 'uncertain' ? [] : readers }));
  const wrongVote = gateOf(await sample(t, { role: 'judge', responses: rows => {
    for (const row of rows) if (row.actor === 'judge-B') row.value = true;
  } }));
  const badCost = gateOf(await sample(t, { changePolicy: request => {
    request.ceilings = [{ measure: 'cost', unit: 'USD', source: 'harness', maximum: 2 }];
  } }));
  assert.equal(repeated.counts.wins, 1);
  for (const gate of [repeated, timeout, falseAcceptance, conflictingReference, regression, wrongVote, badCost]) {
    assert.equal(gate.status, 'blocked');
  }
});

test('uncertainty, regressions and missing minima each survive family aggregation', () => {
  const compare = (family, result) => ({ family, result, reasons: [], dependencies: ['id-' + family] });
  const rule = { minimum: 2, wins: 2, closed: true };
  const rows = [compare('a', 'win'), compare('b', 'tie')];
  const first = familyGate(rows, rule);
  assert.deepEqual(first.reasons, ['insufficient-wins']);
  rows.push(compare('c', 'win'), compare('d', 'win'), compare('c', 'loss'), compare('e', 'unresolved'),
    compare('f', 'both-missed'));
  const mixed = familyGate(rows, rule);
  assert.equal(mixed.counts.wins, 2);
  assert.equal(mixed.counts.mixed, 1);
  assert.equal(mixed.counts.bothMissed, 1);
  assert.equal(mixed.counts.unresolved, 1);
  assert.equal(mixed.counts.ties, 1);
  assert.equal(mixed.rows.length, rows.length);
  assert.equal(mixed.status, 'blocked');
  const empty = familyGate([], rule);
  assert.equal(empty.status, 'blocked');
  assert.equal(empty.counts.resolved, 0);
  assert.equal(empty.counts.rate, undefined);
});

test('a closed audit with a partial or complete benchmark remains pending until qualification closes', async t => {
  const partial = gateOf(await sample(t, { close: false, limit: 11 }));
  assert.equal(partial.boundary, null);
  assert.equal(partial.controls.ledger.state, 'closed');
  assert.equal(partial.status, 'pending');
  assert.equal(partial.counts.scheduled, 4);
  assert.equal(partial.counts.resolved, 3);
  assert.equal(partial.counts.wins, 0);
  assert.ok(partial.rows.some(row => row.result === 'win'));
  const complete = gateOf(await sample(t, { close: false }));
  assert.equal(complete.status, 'pending');
  assert.equal(complete.counts.resolved, 4);
  assert.ok(complete.preferences.some(row => row.result === 'no-preference'));
  assert.equal(complete.forecasts.predictions.length, 11);
  assert.equal(complete.coverage.uncovered.length, 1);
  assert.equal(complete.coverage.other.cases[0].caseId, 'billing');
  assert.deepEqual(complete, JSON.parse(jsonBytes(complete)));
});

test('the first record at either deadline closes its own sample, with position breaking earlier ties', async t => {
  const audit = gateOf(await sample(t, { role: 'judge', responses(rows) {
    for (const row of rows) row.at = at('03:01');
    rows.at(-1).at = at('04:00');
  } }));
  const late = audit.controls.ledger.responses.at(-1);
  assert.equal(late.status, 'late');
  assert.equal(late.id, audit.controls.ledger.closingRecord.id);
  assert.equal(audit.status, 'blocked');
  assert.equal(audit.counts.resolved, 2);
  const onTime = gateOf(await sample(t, { time: '2026-12-15T04:59:59.999999Z' }));
  assert.equal(onTime.status, 'passed');
  const after = gateOf(await sample(t, { time: at('05:00') }));
  assert.equal(after.boundary.id, after.benchmark.slots[0].trial);
  assert.equal(after.counts.resolved, 0);
  assert.equal(after.forecasts.predictions.length, 0);
  assert.ok(after.reasons.includes('finding-outside-window'));
  assert.equal(after.status, 'blocked');
});

test('a first unresolved application remains primary after another valid assessment', async t => {
  let missing;
  const setup = await sample(t, { close: false, check(slot, rows) {
    if (slot.number === 12) missing = rows.pop();
  } });
  const { snapshot, file, index, indexPath, invoke } = setup;
  const updated = await extend(snapshot, [missing]);
  fs.writeFileSync(file('corrected.jsonl'), updated.bytes);
  const id = 'second-reading';
  fs.writeFileSync(file('second.json'), jsonBytes(impactRequest({
    id, trial: missing.trial, actor: 'assessor', through: updated.prefix.pos, at: at('04:01'),
  })));
  await invoke(['scorecard', 'assess', 'corrected.jsonl', 'card', 'second.json', '--run', 'run-12', '--out', id]);
  const closed = await extend(await historyOf(fs.readFileSync(file(id + '/review.jsonl'))), [
    { ...boundary(setup), id: 'end', at: at('05:00') },
  ]);
  index.assessments.push(id);
  fs.writeFileSync(indexPath, jsonBytes(index));
  const gate = gateOf({ ...setup, view: await loadView(closed, indexPath) });
  const last = gate.benchmark.slots.at(-1);
  assert.equal(last.primary.summary, 'unknown');
  assert.equal(last.otherFindings[0].summary, 'met');
  assert.equal(gate.status, 'blocked');
});

test('a miss cannot hide another required criterion with missing exposure', async t => {
  const partial = gateOf(await sample(t, { check(slot, checked) {
    if (checked[1].value === 1) checked[0].denominator = 0;
  } }));
  const pair = partial.rows.find(row => row.pair.baselineStatus === 'missed');
  assert.equal(pair.result, 'unresolved');
  assert.ok(pair.reasons.includes('unresolved-criterion'));
  assert.equal(partial.status, 'blocked');
});

test('actual authority, preparations and reported versions are independent checks', async t => {
  const expired = gateOf(await sample(t, {
    changeBenchmark(data) {
      const entries = data.bytes.toString().trimEnd().split('\n').map(line => JSON.parse(line));
      for (const row of entries) if (row.kind === 'commission') row.until = at('03:11');
      data.bytes = Buffer.concat(entries.map(jsonBytes));
    },
    report(slot, result) {
      if (slot.number === 12) result.startedAt = result.finishedAt = at('03:11');
    },
  }));
  assert.equal(expired.status, 'blocked');
  assert.ok(expired.benchmark.slots.at(-1).reasons.includes('invalid-start-authority'));

  const setup = await issueRound(await prospective(t));
  const early = gateOf(await sample(t, { setup, invoke(argv) {
    if (argv[0] === 'benchmark' && argv[1] === 'prepare' && argv[4] === '1') argv[2] = 'audit/review.jsonl';
    return setup.invoke(argv);
  } }));
  assert.ok(early.reasons.includes('early-preparation'));
  assert.equal(early.status, 'blocked');

  const unknown = gateOf(await sample(t, { report(slot, result) {
    if (slot.number === 12) result.settings = { ...result.settings, modelRevision: null };
  } }));
  assert.ok(unknown.reasons.includes('incomplete-conditions'));
  assert.equal(unknown.status, 'blocked');
});

test('each ceiling needs one measurement with the exact unit and source on both sides', async t => {
  const ceiling = { measure: 'cost', unit: 'USD', source: 'harness', maximum: 2 };
  const measured = { measure: 'cost', unit: 'USD', source: 'harness', value: 2 };
  const setup = await sample(t, {
    changePolicy(request) { request.ceilings = [ceiling]; },
    report(slot, result) {
      result.measurements = [measured];
      if (slot.number === 5) result.measurements = [{ ...measured, unit: 'AUD' }];
      if (slot.number === 7) result.measurements = [{ ...measured, source: 'other' }];
      if (slot.number === 9) result.measurements = [measured, measured];
      if (slot.number === 11) result.measurements = [{ ...measured, value: 3 }];
    },
  });
  const gate = gateOf(setup);
  assert.equal(gate.status, 'blocked');
  assert.equal(gate.rows.filter(row => row.reasons.includes('unverified-ceiling')).length, 3);
  assert.equal(gate.rows.filter(row => row.reasons.includes('ceiling-exceeded')).length, 1);
});

function challenge(target) {
  return {
    kind: 'challenge', id: 'disputed-' + target, target, actor: 'independent-reviewer', reason: 'Check the mapping.',
    grounds: 'There may be another reader.', requested: 'Recheck.', example: 'Search.',
  };
}

async function extended(setup, records) {
  const snapshot = await extend(setup.snapshot, records);
  return { ...setup, snapshot, view: { ...setup.view, snapshot } };
}

test('registration, required observations and references carry disputes independently of diagnostics', async t => {
  const setup = await sample(t, {
    changeBenchmark({ definition }) {
      definition.criteria.push({
        ...definition.criteria[0], key: 'optional', required: false, test: { ...definition.criteria[0].test, measure: 'notes' },
      });
    },
    changeAudit(design) { design.checkers[0].measurements.push({ measure: 'notes', unit: 'consumers' }); },
    check(slot, checked) {
      checked.push({ ...checked[0], measure: 'notes', id: 'notes-' + slot.number });
    },
  });
  const clean = gateOf(setup);
  const { responses } = clean.controls.ledger;
  const diagnostic = responses.find(row => row.response.measure === 'notes');
  const required = responses.find(row => row.response.measure === 'missed-readers');
  const checked = clean.benchmark.slots.at(-1);
  const diagnosticOnly = gateOf(await extended(setup, [challenge('notes-12'), challenge(diagnostic.id)]));
  assert.equal(diagnosticOnly.status, 'passed');
  assert.equal(diagnosticOnly.disputes.length, 2);
  for (const id of ['B26', 'E26', 'R26', 'mapping-control-1', checked.primary.supports[0], required.id]) {
    const disputed = await extended(setup, [challenge(id)]);
    const gate = gateOf(disputed);
    assert.equal(gate.status, 'blocked', id);
    assert.ok(gate.dependencies.includes(id), id);
    const settled = await extended(disputed, [{
      kind: 'resolution', id: 'reviewed', actor: 'reviewer', challenge: 'disputed-' + id,
      verdict: 'dismiss', reason: 'The original mapping is accurate.',
    }]);
    assert.equal(gateOf(settled).status, 'passed');
  }
  for (const actor of ['checker', 'assessor', 'analyst', 'card-author', 'evidence-agent', 'reference-agent']) {
    assert.ok(clean.actors.includes(actor));
  }
  assert.ok(!clean.actors.includes('selector'));
});

test('a required judgement on work needs a controlled judge and correct individual control votes', async t => {
  const rubric = 'Did the answer name every reader?';
  const judgement = { kind: 'judgement', rubric, unit: 'decision', target: true };
  const options = {
    changeBenchmark({ definition }) {
      definition.criteria.push({ ...definition.criteria[0], key: 'complete', question: rubric, test: judgement, required: true });
    },
    responses(rows) {
      for (const row of rows) if (row.measure === measureOf(judgement)) row.value = row.trial !== 'control-2';
    },
    check(slot, rows) {
      const { denominator, ...observation } = rows[1];
      rows.push({ ...observation, id: 'vote-' + slot.number, actor: 'judge-A',
        measure: measureOf(judgement), value: observation.value === 0, unit: 'decision', supports: [observation.id] });
    },
  };
  const correct = gateOf(await sample(t, options));
  assert.equal(correct.status, 'passed');
  assert.ok(correct.actors.includes('judge-B'));
  const uncontrolled = gateOf(await sample(t, { ...options, check(slot, rows) {
    options.check(slot, rows);
    if (slot.number === 12) rows.at(-1).actor = 'observer';
  } }));
  assert.equal(uncontrolled.status, 'blocked');
  assert.ok(uncontrolled.reasons.includes('uncontrolled-judge'));
  const inaccurate = gateOf(await sample(t, { ...options, responses(rows) {
    options.responses(rows);
    rows.find(row => row.actor === 'judge-B' && row.trial === 'control-2').value = true;
  } }));
  assert.equal(inaccurate.status, 'blocked');
  assert.ok(inaccurate.reasons.includes('incorrect-control'));
});

test('a judge comparison checks raw answers, exact identities and independent families per defect', async t => {
  const target = gateOf(await sample(t, { role: 'judge', changePolicy(request) { request.target = false; } }));
  assert.equal(target.status, 'passed');
  assert.deepEqual(target.rows.map(row => row.result), ['tie', 'win', 'tie']);
  assert.deepEqual(target.rows[1].decisions.map(row => row.decision), [true, false]);
  assert.equal(target.counts.scheduled, 3);
  assert.ok(target.benchmark.pairs.every(pair => pair.result === 'unresolved'));
  const wrongPersona = gateOf(await sample(t, { role: 'judge', responses(rows) {
    rows.find(row => row.actor === 'judge-B').persona = 'substitute';
  } }));
  assert.equal(wrongPersona.status, 'blocked');
  assert.ok(wrongPersona.reasons.includes('wrong-vote'));
  const short = gateOf(await sample(t, {
    role: 'card', count: 2, changePolicy(request) { request.minimum.controls = 2; },
  }));
  assert.equal(short.counts.scheduled, 6);
  assert.equal(short.counts.wins, 1);
  assert.deepEqual(short.controls.defects[0].independent, ['renewals']);
  assert.equal(short.status, 'blocked');
  assert.ok(short.reasons.includes('insufficient-controls'));
});

function useOf(producer, type) {
  const commission = 'subsequent-plan';
  const trial = 'observed-plan';
  const input = { trial: producer, output: 'answer' };
  const observation = {
    kind: 'observation', subject: trial, trial, goal: 'I1', actor: 'observer', source: { trial, output: 'plan' },
    reason: 'Check the follow-up plan.', circumstances: 'The architect used the proposed set of readers.',
  };
  return [
    {
      id: commission, kind: 'commission', grant: 'G1', goal: 'I1', actor: 'coordinator', recipient: 'architect',
      task: 'Plan the order change for all affected readers.', requested: 'plan', permitted: [input],
      until: at('18:00'), maxTrials: 1, reason: 'Prepare a change plan.',
    },
    { kind: 'start', id: trial, commission, actor: 'architect', inputs: [input], reason: 'Read the answer.' },
    {
      kind: 'finish', id: 'plan-finished', trial, actor: 'architect', result: 'success', outputs: ['plan'],
      reason: 'Return a plan.',
    },
    { ...observation, id: 'plan-assessment', measure: 'missed-readers', value: 1, unit: 'consumers', denominator: 2 },
    { ...observation, id: 'plan-type', measure: 'evaluation/1/provenance', unit: 'use', value: type },
  ];
}

test('a later independent operational contradiction is visible and a dispute cannot turn it into a pass', async t => {
  const setup = await sample(t);
  const pair = gateOf(setup).rows.find(row => row.result === 'win');
  const trial = setup.study.slots[pair.candidateSlot - 1].request.trial;
  const simulated = gateOf(await extended(setup, useOf(trial, 'simulated')));
  assert.equal(simulated.status, 'passed');
  const operational = await extended(setup, useOf(trial, 'operational'));
  const contradicted = gateOf(operational);
  assert.equal(contradicted.status, 'blocked');
  assert.ok(contradicted.reasons.includes('protected-breach'));
  const prediction = contradicted.forecasts.predictions.find(row => row.producer === trial);
  assert.equal(prediction.result, 'contradictionOnly');
  for (const id of ['plan-type', 'plan-assessment']) {
    const disputed = gateOf(await extended(operational, [challenge(id)]));
    assert.equal(disputed.status, 'blocked');
    assert.ok(disputed.reasons.includes('unresolved-adverse-outcome'));
  }
});
