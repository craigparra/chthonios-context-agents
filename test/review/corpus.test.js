import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { readReview } from '../../src/review/corpus.js';
import { lines, orders } from './helpers.js';

test('a complete prefix stands alone', async () => {
  const h = await readReview([...lines().slice(0, 14), '{broken'], { through: 13 });
  assert.equal(h.byId.get('OA1').value, 1);
  assert.equal(h.byId.has('H1'), false);
  assert.equal(h.cutoff.pos, 13);
  await assert.rejects(orders(29), /cutoff/i);
  await assert.rejects(orders(28, entries => { entries[1].id = 'D1'; }), /2.*duplicate/i);
});

test('an async reader does not request a line beyond the cutoff', async () => {
  const prefix = lines().slice(0, 14);
  async function* input() {
    yield* prefix;
    assert.fail('requested a line past the cutoff');
  }
  assert.equal((await readReview(input(), { through: 13 })).entries.length, 13);
});

test('a completed cutoff does not wait for pending iterator cleanup', async () => {
  const prefix = lines().slice(0, 14);
  let release;
  const cleanup = new Promise(resolve => { release = resolve; });
  let closing = false;
  async function* input() {
    try {
      yield* prefix;
      assert.fail('requested a line past the cutoff');
    } finally {
      closing = true;
      await cleanup;
    }
  }
  const review = readReview(input(), { through: 13 });
  try {
    const stalled = Symbol('cutoff stalled');
    const result = await Promise.race([review, setImmediate(stalled)]);
    assert.notEqual(result, stalled);
    assert.equal(result.cutoff.pos, 13);
    await setImmediate();
    assert.equal(closing, true);
  } finally {
    release();
    await review;
  }
});

test('rejected iterator cleanup does not replace a completed cutoff', async () => {
  let closing = false;
  async function* input() {
    try {
      yield* lines().slice(0, 14);
      assert.fail('requested a line past the cutoff');
    } finally {
      closing = true;
      throw new Error('cleanup rejected');
    }
  }
  assert.equal((await readReview(input(), { through: 13 })).cutoff.pos, 13);
  await setImmediate();
  assert.equal(closing, true);
});

test('the complete records retain their own identities, links and cutoff', async () => {
  const history = await orders();
  assert.equal(history.header.format, 'chthonios-review/1');
  assert.equal(history.participants.get(history.header.panel).type, 'organisation');
  assert.equal(history.entries.length, 28);
  assert.equal(history.byId.get('S2').remedies, 'R1');
  assert.deepEqual(history.byId.get('TA1').inputs, [{ trial: 'TA', output: 'graph' }]);
  assert.deepEqual(history.byId.get('TB1').inputs, [{ trial: 'TB', output: 'graph' }]);
  assert.equal(history.byId.get('OB1').value, 0);
  assert.deepEqual(history.cutoff, { pos: 28, at: history.byId.get('D2').at });
});

test('positions order entries with identical times and need not be consecutive', async () => {
  const history = await orders(3, entries => {
    entries[1].at = entries[0].at;
    entries[1].pos = 3;
    entries[2].pos = 4;
  });
  assert.deepEqual(history.entries.map(entry => entry.pos), [1, 3]);
  await assert.rejects(orders(2, entries => { entries[1].pos = 3; }), /cutoff.*2/i);
});

test('rejects malformed lines, empty histories and invalid cutoffs', async () => {
  await assert.rejects(readReview([]), /line 1.*header/i);
  await assert.rejects(readReview(lines().slice(0, 1)), /line 2.*history/i);
  await assert.rejects(readReview([...lines().slice(0, 2), '{secret']), error => {
    assert.match(error.message, /line 3.*json/i);
    assert.doesNotMatch(error.message, /secret/);
    return true;
  });
  await assert.rejects(orders(0), /cutoff.*through/i);
});

test('checks declared identities and actors across record types', async () => {
  const [header, first] = lines();
  const duplicate = JSON.parse(header);
  duplicate.sources[0].id = duplicate.participants[0].id;
  await assert.rejects(readReview([JSON.stringify(duplicate), first]), /line 1.*sources.*id.*duplicate/i);
  await assert.rejects(orders(2, entries => { entries[1].id = 'board'; }), /2.*duplicate/i);
  await assert.rejects(orders(2, entries => { entries[1].actor = 'outsider'; }), /2.*actor/i);
});

test('validates calendar dates, order and windows', async () => {
  await assert.rejects(orders(2, entries => { entries[1].at = '2026-02-30T10:00:01Z'; }), /2.*at/i);
  await assert.rejects(orders(2, entries => { entries[1].at = '2026-02-28T10:00:01Z'; }), /2.*at/i);
  await assert.rejects(orders(2, entries => { entries[1].pos = 1; }), /line 3.*pos/i);
  await assert.rejects(orders(2, entries => { entries[1].until = entries[1].from; }), /2.*until/i);
  await assert.rejects(orders(9, entries => {
    entries[8].period = { from: '2026-02-29T12:00:00Z', until: '2026-03-01T13:00:00Z' };
  }), /9.*period.*from/i);
});

test('compares UTC instants without losing submillisecond precision', async () => {
  await assert.rejects(orders(2, entries => {
    entries[0].at = '2026-12-14T01:00:00.000002Z';
    entries[1].at = '2026-12-14T01:00:00.000001Z';
  }), /2.*at/i);
  const history = await orders(2, entries => {
    entries[0].at = '2026-12-14T01:00:00Z';
    entries[1].at = '2026-12-14T01:00:00.000000Z';
  });
  assert.equal(history.entries.length, 2);
});

test('observations accept text and boolean values and reject nonfinite measurements', async () => {
  const history = await orders(13, entries => {
    entries[8].value = '';
    entries[12].value = false;
  });
  assert.equal(history.byId.get('OA').value, '');
  assert.equal(history.byId.get('OA1').value, false);
  const records = lines().slice(0, 10);
  records[9] = records[9].replace('"value":2', '"value":1e309');
  await assert.rejects(readReview(records), /9.*value/i);
});

test('checks that references resolve to earlier records of the correct kind', async () => {
  await assert.rejects(orders(4, entries => { entries[3].parent = 'S2'; }), /4.*parent.*earlier/i);
  await assert.rejects(orders(4, entries => { entries[3].parent = 'G1'; }), /4.*parent.*kind/i);
  await assert.rejects(orders(11, entries => { entries[10].inputs[0].output = 'missing'; }), /11.*inputs.*output/i);
  await assert.rejects(orders(15, entries => { entries[14].challenge = 'C1'; }), /15.*challenge.*kind/i);
  await assert.rejects(orders(13, entries => { entries[12].goal = 'S1'; }), /13.*goal.*commission/i);
});

for (const subject of ['TB1', 'FB1']) {
  test(`observation of ${subject} cannot name a different trial with the same goal`, async () => {
    await assert.rejects(orders(25, entries => {
      Object.assign(entries[24], { subject, trial: 'TA1' });
    }), /25.*trial.*subject/i);
  });

  test(`observation of ${subject} still requires its commission goal when trial is omitted`, async () => {
    await assert.rejects(orders(25, entries => {
      Object.assign(entries[24], { subject, trial: undefined, goal: 'D1' });
    }), /25.*goal.*commission/i);
  });
}

test('output names must be unique within a finish and can recur across trials', async () => {
  await assert.rejects(orders(8, entries => { entries[7].outputs.push('graph'); }), /8.*outputs.*duplicate/i);
  const history = await orders(20);
  assert.deepEqual(history.byId.get('FA').outputs, ['graph']);
  assert.deepEqual(history.byId.get('FB').outputs, ['graph']);
});

test('a goal cannot be revised under one of its descendants', async () => {
  await assert.rejects(orders(17, entries => {
    entries[16].key = entries[2].key;
    entries[16].revises = 'I1';
    entries[16].parent = 'S1';
  }), /17.*parent.*cycle/i);
});

test('valid attempts, unknown inputs and null reviewer appointments are retained', async () => {
  const [header, ...records] = lines();
  const declaration = JSON.parse(header);
  declaration.participants[0].reviewer = null;
  const entries = records.map(line => JSON.parse(line));
  entries[2].actor = 'integration';
  entries[6].inputs = null;
  const h = await readReview([declaration, ...entries].map(entry => JSON.stringify(entry)));
  assert.equal(h.participants.get('board').reviewer, null);
  assert.equal(h.byId.get('I1').actor, 'integration');
  assert.equal(h.byId.get('I1').grant, 'G1');
  assert.equal(h.byId.get('TA').inputs, null);
});

test('entry and nested schemas reject unrecognised fields', async () => {
  await assert.rejects(orders(2, entries => { entries[1].authority = 'allowed'; }), /2.*authority/i);
  await assert.rejects(orders(11, entries => {
    entries[10].inputs[0].path = 'anywhere';
  }), /11.*inputs.*path/i);
});
