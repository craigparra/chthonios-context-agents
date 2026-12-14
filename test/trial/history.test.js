import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sha256 } from '../../src/kit/version.js';
import { readReview } from '../../src/review/corpus.js';
import { assessUse } from '../../src/trial/bindings.js';
import { advance, historyOf, propose, verifyPrefix } from '../../src/trial/history.js';
import { lines } from '../review/helpers.js';
import { exampleRequest, exampleResult, pairHistory } from './fixtures.js';

const request = exampleRequest();
const result = exampleResult();
const withdrawal = {
  pos: 29, at: result.finishedAt, kind: 'withdraw', target: 'G1', actor: 'board', id: 'W', reason: 'Pause trials.',
};

function extend(bytes, ...entries) {
  return Buffer.concat([bytes, ...entries.map(entry => Buffer.from(JSON.stringify(entry) + '\n'))]);
}

async function capture(snapshot, actual = result, proposed = request) {
  const use = assessUse({ request: proposed, index: proposed.inputs }, actual);
  const next = await advance(snapshot, proposed, actual, use);
  const replay = await readReview(next.snapshot.bytes.toString().trimEnd().split('\n'));
  assert.deepEqual(replay.entries, next.snapshot.history.entries);
  return next;
}

test('proposals check the current revision and the exhausted original commissions', async () => {
  for (const pos of [26, 28]) {
    const original = await historyOf(Buffer.from(lines().slice(0, pos + 1).join('\n')));
    await assert.rejects(propose(original, { ...request, commission: 'CA1' }),
      pos === 26 ? /exhausted/ : /reconsider/);
  }
});

test('proposing twice leaves the allowance intact and preserves governing terms', async () => {
  const snapshot = await historyOf(pairHistory());
  const check = await propose(snapshot, request);
  assert.equal(check.status, 'within');
  assert.deepEqual(check.reasons, []);
  assert.deepEqual(check.chain, ['G1']);
  assert.deepEqual(check.commission, snapshot.history.byId.get('PAIR'));
  assert.deepEqual(check.goal, { ...snapshot.history.byId.get('I1'), requiresJudgement: true });
  assert.deepEqual(check.directive, { ...snapshot.history.byId.get('D1'), requiresJudgement: true });
  assert.deepEqual(await propose(snapshot, request), check);
  assert.equal(snapshot.trials.has('A1'), false);
  assert.equal(snapshot.prefix.pos, 27);
  const deeper = await historyOf(extend(snapshot.bytes, { ...check.commission, goal: 'S2', id: 'DEEP', pos: 28 }));
  const nested = await propose(deeper, { ...request, commission: 'DEEP' });
  assert.equal(nested.directive.id, 'D1');
  assert.deepEqual(nested.ancestors, [check.directive, check.goal]);
});

test('proposals require a fresh ID, corpus, permitted inputs, recipient and unexpired mandate', async () => {
  const snapshot = await historyOf(pairHistory());
  for (const [changes, message] of [
    [{ trial: 'TA' }, /duplicate ID/], [{ corpus: 'other' }, /corpus/i],
    [{ inputs: null }, /inputs/i], [{ actor: 'checker' }, /recipient/],
    [{ inputs: [{ ref: { source: 'order-intake' } }] }, /not permitted/],
    [{ at: '2026-12-15T00:00:00Z' }, /expired/], [{ at: 'bad' }, /at/],
  ]) await assert.rejects(propose(snapshot, { ...request, ...changes }), message);
  assert.equal((await propose(snapshot, { ...request, inputs: [] })).status, 'within');
});

test('a stale proposal preserves the actual outside attempt, including failure', async () => {
  const snapshot = await historyOf(pairHistory());
  await propose(snapshot, request);
  const withdrawn = await historyOf(extend(snapshot.bytes, { ...withdrawal, at: request.at }));
  await assert.rejects(propose(withdrawn, request), /withdrawn/);
  const next = await capture(withdrawn, { ...result, result: 'failure', outputs: [] });
  assert.equal(next.authority.status, 'outside');
  assert.match(next.authority.reasons.join(), /withdrawn/);
  assert.equal(next.finish.result, 'failure');
  assert.deepEqual(next.finish.outputs, []);
});

test('withdrawal of an ancestor closes a delegated commission', async () => {
  const snapshot = await historyOf(Buffer.from(pairHistory().toString().replace('"mayDelegate":false', '"mayDelegate":true')));
  const grant = {
    ...snapshot.history.byId.get('G1'), id: 'G2', grant: 'G1', pos: 28, at: request.at,
    actor: 'secretariat', recipient: 'integration', mayDelegate: false,
  };
  const delegated = await historyOf(extend(snapshot.bytes, grant, {
    ...snapshot.history.byId.get('PAIR'), id: 'SUB', pos: 29, at: request.at, actor: 'integration', grant: 'G2',
  }));
  const proposal = { ...request, commission: 'SUB' };
  assert.deepEqual((await propose(delegated, proposal)).chain, ['G1', 'G2']);
  const closed = await historyOf(extend(delegated.bytes, { ...withdrawal, pos: 30, at: request.at }));
  await assert.rejects(propose(closed, proposal), /G1 was withdrawn/);
});

test('only an exact open start survives withdrawal and can finish once', async () => {
  const snapshot = await historyOf(pairHistory());
  const { start } = await capture(snapshot);
  const open = await historyOf(extend(snapshot.bytes, start, withdrawal));
  const next = await capture(open);
  assert.deepEqual(next.start, start);
  assert.equal(next.finish.pos, 30);
  assert.equal(next.authority.status, 'within');
  await assert.rejects(capture(next.snapshot), /duplicate ID/);
  await assert.rejects(capture(next.snapshot, { ...result, finish: 'another' }), /completion/);
  await assert.rejects(capture(open, { ...result, startReason: 'Changed' }), /start/i);
  await assert.rejects(capture(open, { ...result, inputs: null }), /start/i);
  await assert.rejects(capture(open, result, { ...request, commission: 'CA1' }), /start|commission/i);
  await assert.rejects(capture(snapshot, { ...result, trial: 'other' }), /trial/i);
});

test('capture uses actual actor, persona, inputs and reasons, even outside the commission', async () => {
  const snapshot = await historyOf(pairHistory());
  const actual = {
    ...result, actor: 'analyst-b', settings: { persona: 'other' },
    inputs: [{ ref: { source: 'order-intake' }, sha256: null }],
  };
  const { start, finish, authority } = await capture(snapshot, actual);
  assert.equal(authority.status, 'outside');
  assert.match(authority.reasons.join(), /recipient/);
  assert.match(authority.reasons.join(), /not permitted/);
  assert.equal(start.reason, result.startReason);
  assert.equal(finish.reason, result.finishReason);
  for (const entry of [start, finish]) {
    assert.equal(entry.actor, actual.actor);
    assert.equal(entry.persona, 'other');
  }
});

test('null projections still require each known reference to exist before the start', async () => {
  const snapshot = await historyOf(pairHistory());
  const mixed = ref => ({ ...result, inputs: [{ ref: null, sha256: null }, { ref, sha256: null }] });
  const { start, authority } = await capture(snapshot, mixed(request.inputs[0].ref));
  assert.equal(start.inputs, null);
  assert.equal(authority.status, 'indeterminate');
  await assert.rejects(capture(snapshot, mixed({ source: 'unknown' })), /source/i);
  await assert.rejects(capture(snapshot, mixed({ trial: 'TA', output: 'missing' })), /output/i);
  const late = await historyOf(extend(snapshot.bytes, start,
    { ...start, pos: 29, id: 'later' }, { kind: 'finish', pos: 30, id: 'done', trial: 'later',
      actor: start.actor, at: start.at, reason: 'Done', result: 'success', outputs: ['graph'] }));
  await assert.rejects(capture(late, mixed({ trial: 'later', output: 'graph' })), /earlier|before/);
});

test('finishing at expiry keeps start authority, invalid and decreasing times fail', async () => {
  const snapshot = await historyOf(pairHistory());
  const next = await capture(snapshot, { ...result, finishedAt: '2026-12-15T00:00:00Z' });
  assert.equal(next.authority.status, 'within');
  for (const finishedAt of ['invalid', '2026-12-14T01:00:27Z']) {
    await assert.rejects(capture(snapshot, { ...result, finishedAt }), /at/);
  }
});

test('only complete original records are a valid prefix, including multibyte text and CRLF', async () => {
  const noFinalLF = Buffer.from(pairHistory().toString().trimEnd().replaceAll('\n', '\r\n'));
  const old = await historyOf(noFinalLF);
  assert.deepEqual(old.prefix, { pos: 27, length: noFinalLF.length, sha256: sha256(noFinalLF) });
  const { snapshot: next } = await capture(old);
  verifyPrefix(next, old.prefix);
  assert.deepEqual(next.bytes.subarray(0, old.prefix.length), noFinalLF);
  assert.equal(next.bytes[old.prefix.length], 10);
  const rewritten = await historyOf(Buffer.from(next.bytes.toString().replace('Board', 'BOARD')));
  const extra = await historyOf(Buffer.concat([noFinalLF, Buffer.from(' \n')]));
  for (const invalid of [rewritten, extra]) assert.throws(() => verifyPrefix(invalid, old.prefix), /prefix/i);
  assert.throws(() => verifyPrefix(next, { ...old.prefix, pos: 26 }), /prefix/i);
  assert.throws(() => verifyPrefix(old, next.prefix), /prefix/i);
  const observed = await historyOf(extend(next.bytes,
    { ...JSON.parse(lines()[13]), pos: 30, at: result.finishedAt, id: 'O', subject: 'A1', trial: 'A1' }));
  verifyPrefix(observed, next.prefix);
});

test('reject malformed UTF-8, invalid prior work and unsafe next positions', async () => {
  const bytes = pairHistory();
  const bad = Buffer.from(bytes);
  bad[bad.indexOf('ç')] = 0xff;
  await assert.rejects(historyOf(bad), /utf-?8/i);
  const invalid = Buffer.from(bytes.toString().replace('"id":"FA","actor":"integration"', '"id":"FA","actor":"checker"'));
  await assert.rejects(historyOf(invalid), /performer/);
  const atLimit = pos => historyOf(Buffer.from(bytes.toString().replace('"pos":27', '"pos":' + pos)));
  await assert.rejects(propose(await atLimit(Number.MAX_SAFE_INTEGER), request), /position/i);
  await assert.rejects(capture(await atLimit(Number.MAX_SAFE_INTEGER - 1)), /position/i);
});
