import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { define, openAudit } from '../../src/evaluation/audit.js';
import { contrasts } from '../../src/evaluation/contrasts.js';
import { disputes } from '../../src/evaluation/disputes.js';
import { readings } from '../../src/evaluation/readings.js';
import { collect } from '../../src/evaluation/responses.js';
import { define as defineCard } from '../../src/scorecard/card.js';
import { measureOf } from '../../src/scorecard/protocol.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes, readJson } from '../../src/trial/storage.js';
import { inProcess } from '../benchmark/example.js';
import { scenario } from './fixtures.js';
import { boundary, extend, observations } from './returns.js';

async function sample(t, configure = () => {}, options = {}) {
  const fixture = await scenario(t, options);
  const { paths, design, file, index } = fixture;
  await configure(fixture);
  fs.writeFileSync(paths.design, jsonBytes(design));
  fs.writeFileSync(paths.materials, jsonBytes(index));
  const registration = await define(paths);
  const original = await historyOf(fs.readFileSync(file('audit/review.jsonl')));
  const audit = await openAudit(original, paths.out);
  const entries = observations(registration);
  const close = boundary(registration);
  async function read(records = entries, later = []) {
    const snapshot = await extend(original, [...records, close, ...later]);
    const index = disputes(snapshot);
    return readings(snapshot, audit, collect(snapshot, audit, index), index);
  }
  return { entries, read, ids: registration.cards, close };
}

test('cards read the same counts and preserve opposing votes', async t => {
  const { read, ids } = await sample(t);
  const result = await read();
  const [full, narrow, judged] = ids.map(id => result.cards.filter(row => row.evaluator.card === id));
  assert.deepEqual(full.map(row => row.summary), ['met', 'missed', 'met']);
  assert.deepEqual(narrow.map(row => row.summary), ['met', 'met', 'met']);
  assert.deepEqual(judged.map(row => row.summary), ['met', 'met', 'contested']);
  assert.deepEqual(full.map(row => row.criteria[0]), narrow.map(row => row.criteria[0]));
  assert.equal(narrow[1].criteria[0].rows[0].record.denominator, 2);
  assert.deepEqual(judged[2].criteria[0].rows.map(row => row.decision), ['pass', 'fail']);
  assert.equal(judged[2].eligible, false);
  assert.equal(judged[2].decision, null);
  assert.equal(narrow[1].correct, false);
  assert.equal(result.votes.length, 6);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
});

function question(target) {
  return {
    kind: 'challenge', id: 'question-' + target, actor: 'applier', target, reason: 'Check the observation.',
    grounds: 'A reader may be indirect.', example: 'A copy could be consumed.', requested: 'Check field use.',
  };
}

async function addCard({ paths, file, design, index }, declaration) {
  const name = declaration.family;
  const definition = file(name + '.json');
  fs.writeFileSync(definition, jsonBytes(declaration));
  const card = await defineCard({ review: paths.review, definition, out: file(name) });
  index.cards.push(name);
  design.alternativeDigests.push(card.digest);
}

async function opposite(fixture) {
  const card = readJson(fixture.file('completeness.json'));
  card.family = 'opposite';
  card.criteria[0].test.target = false;
  await addCard(fixture, card);
}

test('shared votes follow the exact rubric while each card applies its own target', async t => {
  const { read, entries, ids } = await sample(t, async fixture => {
    fixture.design.rubrics[0].judges[0].persona = 'counter/2';
    await opposite(fixture);
  });
  const { cards, votes } = await read();
  const original = row => row.variant === 'original';
  const pair = cards.filter(row => original(row) && ids.slice(2).includes(row.evaluator.card));
  assert.deepEqual(pair.map(row => row.summary), ['met', 'missed']);
  const [vote] = votes.filter(original);
  assert.deepEqual(vote.evaluator, { actor: 'judge-A', persona: 'counter/2', rubric: vote.observation.measure.split('/')[1] });
  assert.equal(vote.correct, true);
  assert.deepEqual(vote.citations.map(record => record.id), vote.observation.supports);
  assert.match(vote.conditions, /Synthetic session/);
  assert.equal(vote.independent, true);
  const target = vote.observation.supports[1];
  const challenged = await read(entries, [question(target)]);
  const affected = challenged.cards.filter(row => original(row) && ids.slice(2).includes(row.evaluator.card));
  assert.deepEqual(affected.map(row => row.eligible), [false, false]);
  assert.deepEqual(affected.map(row => row.summary), ['met', 'missed']);
  assert.ok(affected.every(row => row.reasons.some(reason => /disputed/.test(reason))));
  const uncited = await read(entries.map(entry =>
    entry.supports ? { ...entry, supports: entry.supports.slice(0, 1) } : entry), [question(target)]);
  const untouched = uncited.cards.find(row => original(row) && row.evaluator.card === ids[2]);
  assert.equal(untouched.summary, 'met');
  assert.equal(untouched.valid, true);
  assert.equal(untouched.eligible, false); // The overall label still cites the challenged fact.
});

test('one missing, substituted, late or disputed vote blocks a decision despite another pass', async t => {
  const { read, entries, ids, close } = await sample(t);
  const vote = entries.find(entry => entry.actor === 'judge-B' && entry.trial === 'control-3');
  const others = entries.filter(entry => entry !== vote);
  for (const [records, later, reason] of [
    [others, [], /reserved ID/],
    [[...others, { ...vote, actor: 'analyst' }], [], /actor/],
    [others, [{ ...vote, at: close.at }], /closed/],
    [entries, [question(vote.id)], /disputed/],
  ]) {
    const result = await read(records, later);
    const row = result.cards.find(row => row.trial === vote.trial && row.evaluator.card === ids[2]);
    assert.equal(row.eligible, false);
    assert.match(row.reasons.join(' '), reason);
    assert.equal(row.correct, null);
    const affected = result.votes.find(row => row.trial === vote.trial && row.evaluator.actor === vote.actor);
    assert.equal(affected.eligible, false);
    assert.equal(affected.correct, null);
    if (later[0]?.kind === 'challenge') {
      assert.equal(row.summary, 'contested');
      assert.equal(affected.decision, false);
      assert.deepEqual(affected.disputes, [later[0].id]);
    }
  }
});

test('a challenged diagnostic in a second unit cannot affect the required count', async t => {
  const { read, entries, ids } = await sample(t, async fixture => {
    const card = readJson(fixture.file('false-positives-only.json'));
    const [required] = card.criteria;
    card.family = 'diagnostic';
    card.criteria.push({ ...required, key: 'optional', required: false, test: { ...required.test, unit: 'messages' } });
    fixture.design.checkers[0].measurements.push({ measure: 'false-positives', unit: 'messages' });
    await addCard(fixture, card);
  });
  const optional = entries.find(entry => entry.unit === 'messages' && entry.trial === 'control-1');
  optional.value = 1;
  const { cards } = await read(entries, [question(optional.id)]);
  const diagnostic = cards.find(row => row.evaluator.card === ids.at(-1));
  assert.equal(diagnostic.summary, 'met');
  assert.equal(diagnostic.eligible, true);
  const [needed, extra] = diagnostic.criteria;
  assert.deepEqual(needed.rows.map(row => row.record.unit), ['consumers']);
  assert.deepEqual(extra.rows.map(row => row.record.unit), ['messages']);
  assert.equal(extra.status, 'missed');
  assert.equal(extra.responses[0].status, 'disputed');
  const missing = await read(entries.map(entry => entry.unit === 'consumers' && entry.measure === 'false-positives'
    ? { ...entry, denominator: 0 } : entry));
  const failed = missing.cards.find(row => row.evaluator.card === ids[0] && row.variant === 'damaged');
  assert.equal(failed.summary, 'missed');
  assert.equal(failed.eligible, false);
  assert.match(failed.reasons.join(' '), /Positive exposure/);
});

test('judges disclose prior participation and self-authorship, and registration challenges suspend independence', async t => {
  const { read, entries, ids, close } = await sample(t, fixture => {
    fixture.design.rubrics[0].judges[0].actor = 'assessor';
  });
  const { votes, cards } = await read();
  const self = votes.find(vote => vote.evaluator.actor === 'assessor');
  assert.ok(self.authored.includes(ids[2]));
  assert.ok(self.priorParticipation.length > 0);
  assert.equal(self.eligible, true);
  assert.equal(self.independent, false);
  assert.match(self.independentReasons.join(' '), /authored/);
  assert.ok(cards.every(row => row.cutoff === self.cutoff));
  assert.equal(self.cutoff.through, Math.max(...votes.map(row => row.observation.pos)));
  assert.equal(report({ cards, votes }).agreement[0].independent.denominator, 0);
  const suspended = await read(entries, [question(close.target)]);
  assert.ok([...suspended.cards, ...suspended.votes].every(row => !row.independent));
  assert.equal(suspended.cards[0].eligible, true);
  assert.match(suspended.cards[0].independentReasons.join(' '), /Registration/);
});

function report(result, status = 'fresh') {
  const reasons = status === 'fresh' ? [] : ['Prior exposure is possible'];
  return contrasts(result, new Map([['renewal-readers', { status, reasons, related: [] }]]));
}

test('only the complete card detects damage and accepts both valid answers', async t => {
  const { read, ids } = await sample(t, async fixture => {
    const card = readJson(fixture.file('false-positives-only.json'));
    card.family = 'always-reject';
    card.criteria[0].test.target = 1;
    await addCard(fixture, card);
  });
  const result = report(await read());
  const [full, narrow, judged, reject] = ids.map(id => result.groups.find(group => group.evaluator.card === id));
  assert.deepEqual(full.decisions.counts, {
    correctAcceptance: 2, falseAcceptance: 0, correctRejection: 1, falseRejection: 0, unresolved: 0,
  });
  assert.equal(narrow.decisions.counts.falseAcceptance, 1);
  assert.equal(judged.decisions.counts.unresolved, 1);
  assert.equal(reject.decisions.counts.falseRejection, 2);
  assert.equal(full.decisions.scheduled, 3);
  assert.equal(full.decisions.denominator, 3);
  assert.equal(full.decisions.numerator, 3);
  assert.equal(full.decisions.rate, 1);
  assert.equal(full.decisions.families, 1);
  assert.equal(full.decisions.independent.denominator, 3);
  assert.equal(full.contrasts.discrimination.scheduled, 1);
  assert.equal(full.contrasts.equivalence.numerator, 1);
  const [complete, incomplete, conflict, alwaysReject] = ids.map(id =>
    result.sets.find(set => set.evaluator.card === id));
  assert.equal(complete.discrimination, true);
  assert.equal(complete.equivalence, true);
  assert.equal(incomplete.discrimination, false);
  assert.equal(conflict.equivalence, null);
  assert.equal(alwaysReject.discrimination, false);
  assert.equal(alwaysReject.equivalence, false);
  const judgeA = result.sets.find(set => set.evaluator.actor === 'judge-A');
  assert.equal(judgeA.contrasts[0].kind, 'discrimination');
  assert.equal(judgeA.contrasts[0].bothCorrect, false);
  assert.equal(judgeA.contrasts[1].consistent, true);
  assert.equal(judgeA.contrasts[1].bothCorrect, true);
  const judgeB = result.sets.find(set => set.evaluator.actor === 'judge-B');
  assert.equal(judgeB.contrasts[1].consistent, false);
  assert.equal(judgeB.contrasts[1].bothCorrect, false);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
});

test('a disputed label suspends accuracy but preserves observed agreement', async t => {
  const { read, entries, ids } = await sample(t);
  const complete = await read();
  const [pair] = report(complete).agreement;
  assert.deepEqual(pair.counts, { bothRight: 1, bothWrong: 1, unavailable: 0, disagree: 1, unresolved: 0 });
  assert.equal(pair.rate, 2 / 3);
  const challenged = report(await read(entries, [question('completeness-control-1')]));
  assert.equal(challenged.agreement[0].counts.unavailable, 1);
  assert.equal(challenged.agreement[0].rate, pair.rate);
  assert.equal(challenged.agreement[0].independent.counts.unavailable, 1);
  const judged = challenged.groups.find(group => group.evaluator.actor === 'judge-A');
  assert.equal(judged.decisions.denominator, 2);
  assert.equal(judged.contrasts.discrimination.denominator, 0);
  assert.equal(judged.contrasts.consistency.rate, null);
  assert.equal(challenged.groups.find(group => group.evaluator.card === ids[2]).decisions.denominator, 2);
  const disputedFact = report(await read(entries, [question('mapping-control-1')]));
  assert.equal(disputedFact.agreement[0].counts.unresolved, 1);
  assert.equal(disputedFact.agreement[0].denominator, 2);
  assert.equal(disputedFact.agreement[0].scheduled, 3);
  const challengedCard = report(await read(entries, [question('overall-control-1')]));
  assert.deepEqual(challengedCard.agreement[0].counts, pair.counts);
  assert.equal(challengedCard.groups.find(group => group.evaluator.card === ids[0]).decisions.denominator, 2);
});

test('paired card changes keep improvements, regressions and one-sided resolution', async t => {
  const { read, ids, entries } = await sample(t, async fixture => {
    const card = readJson(fixture.file('false-positives-only.json'));
    card.family = 'revised';
    card.criteria = fixture.study.card.definition.criteria;
    await addCard(fixture, card);
  });
  const { changes } = report(await read());
  assert.equal(changes.length, 6);
  const pair = (left, right) => changes.find(row => row.left.card === ids[left] && row.right.card === ids[right]);
  assert.equal(pair(0, 1).counts.regressed, 1);
  assert.equal(pair(1, 3).counts.improved, 1);
  assert.equal(pair(0, 2).counts.leftOnly, 1);
  assert.equal(pair(0, 2).denominator, 2);
  assert.equal(pair(2, 3).counts.rightOnly, 1);
  assert.equal(pair(2, 3).scheduled, 3);
  assert.equal(pair(2, 3).rows.length, 3);
  const partial = report(await read(entries.filter(entry => entry.measure !== 'missed-readers')));
  assert.equal(partial.changes[0].counts.rightOnly, 3);
  assert.equal(partial.changes[0].denominator, 0);
  assert.equal(partial.changes[0].rate, null);
});

test('every partition retains its decisions, contrasts and distinct families under uncertainty', async t => {
  const { read, ids } = await sample(t);
  const all = await read();
  const missing = report(await read([]));
  const empty = missing.groups.find(group => group.evaluator.card === ids[0]).decisions;
  assert.equal(empty.rate, null);
  assert.equal(empty.denominator, 0);
  assert.equal(empty.scheduled, 3);
  assert.equal(empty.counts.unresolved, 3);
  assert.ok(empty.reasons.length);
  const unknown = report(all, 'unknown').groups[0];
  assert.equal(unknown.decisions.denominator, 3);
  assert.equal(unknown.decisions.independent.scheduled, 3);
  assert.equal(unknown.decisions.independent.denominator, 0);
  assert.equal(unknown.contrasts.discrimination.independent.rate, null);
  assert.equal(unknown.contrasts.equivalence.independent.families, 1);
  assert.equal(unknown.contrasts.equivalence.independent.resolvedFamilies, 0);
  assert.equal(unknown.decisions.scope, 'exploratory');
  assert.ok(unknown.decisions.independent.reasons.some(row => /Prior exposure/.test(row.reason)));

  // Exercise the aggregation boundary with additional schedules in the same
  // family, another family and a separate development partition.
  const combined = { cards: [], votes: [] };
  const freshness = new Map();
  for (const [set, family, partition] of [
    ['A', 'renewals', 'held-out'], ['B', 'renewals', 'held-out'],
    ['C', 'adjustments', 'held-out'], ['D', 'returns', 'development'],
  ]) {
    freshness.set(set, { status: set === 'C' ? 'reused' : 'fresh', reasons: [], related: [] });
    for (const key of ['cards', 'votes']) {
      for (const row of all[key]) combined[key].push({ ...row, set, family, partition, trial: set + row.trial });
    }
  }
  const result = contrasts(combined, freshness);
  const [held, development] = result.groups.filter(group => group.evaluator.card === ids[0]);
  assert.equal(held.decisions.scheduled, 9);
  assert.equal(held.decisions.families, 2);
  assert.equal(held.decisions.independent.resolvedFamilies, 1);
  assert.equal(held.contrasts.discrimination.scheduled, 3);
  assert.equal(held.contrasts.discrimination.independent.denominator, 2);
  assert.equal(development.decisions.scheduled, 3);
  assert.equal(development.decisions.independent.denominator, 0);
  assert.deepEqual(held.breakdown.map(row => [row.scenario, row.defect, row.family, row.decisions.scheduled]), [
    ['indirect', 'Omitted indirect reader', 'renewals', 6],
    ['indirect', 'Omitted indirect reader', 'adjustments', 3],
  ]);
  assert.deepEqual(result.agreement[0].breakdown.map(row => row.scheduled), [6, 3]);
  assert.deepEqual(result.changes[0].breakdown.map(row => row.scheduled), [6, 3]);
});

test('rubrics keep their own judges, consistency and joint correctness', async t => {
  const { read } = await sample(t, async fixture => {
    const { file, design, snapshot, paths } = fixture;
    const card = readJson(file('completeness.json'));
    card.family = 'order';
    const { test } = card.criteria[0];
    test.rubric = 'Is the list ordered alphabetically?';
    const measure = measureOf(test);
    await addCard(fixture, card);
    const judges = [{ actor: 'judge-A' }, { actor: 'judge-B' }, { actor: 'incident-observer' }];
    design.rubrics.push({ measure, unit: 'decision', judges });
    const extra = [];
    for (const variant of ['original', 'damaged', 'equivalent']) {
      const answer = design.sets[0][variant];
      const ref = snapshot.history.byId.get(answer.rubricReferences[0].observation);
      const id = 'order-' + answer.trial;
      extra.push({ ...ref, id, measure: 'evaluation/1/reference/' + measure.split('/')[1],
        value: variant === 'equivalent', reason: 'Check the first name on the list.' });
      answer.rubricReferences.push({ measure, observation: id });
    }
    fs.writeFileSync(paths.review, (await extend(snapshot, extra)).bytes);
  });
  const result = report(await read());
  assert.equal(result.agreement.length, 4);
  assert.ok(result.agreement.every(pair => pair.left.rubric === pair.right.rubric && pair.scheduled === 3));
  const groups = result.groups.filter(group => group.evaluator.actor === 'judge-A');
  assert.equal(groups.length, 2);
  const order = groups.find(group => group.contrasts.jointCorrectness.rate === 0);
  assert.equal(order.contrasts.consistency.rate, 1);
  assert.equal(order.contrasts.discrimination.rate, 0);
  const contrasts = result.sets.find(set => set.evaluator.rubric === order.evaluator.rubric &&
    set.evaluator.actor === 'judge-A').contrasts;
  assert.equal(contrasts[0].consistent, true);
  assert.equal(contrasts[0].bothCorrect, false);
});

test('verified resources are replayed and pinned facts cannot fill missing assignments', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'control-resources-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = inProcess(root);
  const measurement = { measure: 'latency', value: 5, unit: 'ms', source: 'synthetic timer' };
  const aud = { measure: 'cost', value: 3, unit: 'AUD', source: 'local invoice' };
  const usd = { measure: 'cost', value: 6, unit: 'USD', source: 'overseas invoice' };
  function invoke(command) {
    if (command[1] === 'record' && command[4].startsWith('result-control-')) {
      const result = path.join(root, command[4]);
      fs.writeFileSync(result, jsonBytes({ ...readJson(result), measurements: [measurement, aud, usd] }));
    }
    return run(command);
  }
  const { read, entries, ids } = await sample(t, async fixture => {
    const card = readJson(fixture.file('false-positives-only.json'));
    const [criterion] = card.criteria;
    const count = { measure: 'submitted-readers', unit: 'names' };
    const cost = { kind: 'resource', measure: 'cost', op: 'max', target: 4 };
    card.family = 'resources';
    card.criteria = [
      { ...criterion, key: 'time', test: { kind: 'resource', measure: 'latency', unit: 'ms', op: 'max', target: 8 } },
      { ...criterion, key: 'list', test: { kind: 'value', ...count, op: 'eq', target: 'Broker, Archive' } },
      { ...criterion, key: 'local', test: { ...cost, unit: 'AUD' } },
      { ...criterion, key: 'overseas', required: false, test: { ...cost, unit: 'USD' } },
    ];
    fixture.design.checkers[0].measurements.push(count);
    await addCard(fixture, card);
  }, { root, invoke });
  const complete = await read(entries.map(entry => entry.measure === 'submitted-readers'
    ? { ...entry, value: 'Broker, Archive' } : entry));
  const original = complete.cards.find(row => row.evaluator.card === ids.at(-1));
  assert.equal(original.summary, 'met');
  assert.equal(original.eligible, true);
  const [, , local, overseas] = original.criteria;
  assert.deepEqual(local.rows.map(row => row.record), [aud]);
  assert.deepEqual(overseas.rows.map(row => row.record), [usd]);
  assert.equal(local.status, 'met');
  assert.equal(overseas.status, 'missed');

  const records = entries.filter(entry => entry.measure !== 'submitted-readers');
  const { cards } = await read([...records, { ...entries[0], id: 'unsolicited', measure: 'latency', unit: 'ms', value: 9 }]);
  const resource = cards.find(row => row.evaluator.card === ids.at(-1));
  assert.deepEqual(resource.criteria[0].rows.map(row => row.record), [measurement]);
  assert.equal(resource.criteria[0].status, 'met');
  assert.deepEqual(resource.criteria[1].rows, []);
  assert.equal(resource.summary, 'unknown');
  assert.equal(resource.eligible, false);
  const decision = report({ cards, votes: [] }).decisions.find(row => row.evaluator.card === ids.at(-1));
  assert.equal(decision.runDigest, resource.runDigest);
});
