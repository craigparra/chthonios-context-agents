import assert from 'node:assert/strict';
import test from 'node:test';
import { authority } from '../../src/review/authority.js';
import { producers, work } from '../../src/review/work.js';
import { orders } from './helpers.js';

function append(entries, entry) {
  const pos = entries.length + 1;
  entries.push({ pos, at: entries.at(-1).at, reason: 'Synthetic work test.', ...entry });
}

test('graph names alone never identify the producer', async () => {
  const h = await orders(25);
  const trials = work(h, authority(h));
  assert.deepEqual(producers(trials, 'TA1'), { outputs: [{ trial: 'TA', output: 'graph' }], unknown: [] });
  assert.deepEqual(producers(trials, 'TB1').outputs, [{ trial: 'TB', output: 'graph' }]);
  assert.equal(trials.get('TA').goal, 'S1');
  assert.equal(trials.get('TB').goal, 'S2');
});

test('tracks each distinct output and follows transitive use through unknown inputs', async () => {
  const graphA = { trial: 'TA', output: 'graph' };
  const answerA = { trial: 'TA1', output: 'answer' };
  const graphB = { trial: 'TB', output: 'graph' };
  const notesB = { trial: 'TB', output: 'notes' };
  const h = await orders(23, entries => {
    entries[6].inputs = null;
    entries[19].outputs.push('notes');
    entries[22].inputs = [answerA, graphB, graphA, notesB];
    entries[21].permitted = entries[22].inputs;
  });
  const trials = work(h, authority(h));
  assert.equal(trials.get('TA').status, 'indeterminate');
  assert.equal(trials.get('TA').inputs, null);
  assert.equal(trials.get('TB1').status, 'within');
  assert.deepEqual(trials.get('TB1').inputs, [answerA, graphB, graphA, notesB]);
  assert.deepEqual(trials.get('TB1').outputs, []);
  assert.equal(trials.get('TB1').result, null);
  assert.deepEqual(producers(trials, 'TB1'), { outputs: [answerA, graphA, graphB, notesB], unknown: ['TA'] });
});

test('explicitly empty inputs differ from unknown inputs', async () => {
  const h = await orders(11, entries => {
    entries[6].inputs = [];
    entries[10].inputs = null;
  });
  const trials = work(h, authority(h));
  assert.equal(trials.get('TA').status, 'within');
  assert.deepEqual(trials.get('TA').inputs, []);
  assert.deepEqual(producers(trials, 'TA'), { outputs: [], unknown: [] });
  assert.equal(trials.get('TA1').status, 'indeterminate');
  assert.deepEqual(producers(trials, 'TA1'), { outputs: [], unknown: ['TA1'] });
});

test('rejects a reference to an undeclared output', async () => {
  await assert.rejects(orders(11, entries => {
    entries[10].inputs[0].output = 'missing';
  }), /position 11.*inputs\.0\.output/);
});

test('preserves unpermitted inputs and rejects substitution by output name', async () => {
  const h = await orders(25, entries => {
    entries[5].permitted = [];
    entries[22].inputs[0].trial = 'TA';
  });
  const trials = work(h, authority(h));
  assert.equal(trials.get('TA').status, 'outside');
  assert.match(trials.get('TA').reasons.join(' '), /order-intake/);
  assert.deepEqual(trials.get('TA').inputs, [{ source: 'order-intake' }]);
  assert.equal(trials.get('TA').result, 'success');
  assert.equal(trials.get('TB1').status, 'outside');
  assert.deepEqual(producers(trials, 'TB1').outputs, [{ trial: 'TA', output: 'graph' }]);
});

test('a wrong recipient with unknown inputs is outside and uses no allowance', async () => {
  const h = await orders(undefined, entries => {
    entries.length = 6;
    append(entries, { kind: 'start', id: 'wrong-start', actor: 'checker', commission: 'CA', inputs: null });
    append(entries, { kind: 'start', id: 'right-start', actor: 'integration', commission: 'CA', inputs: [] });
  });
  const trials = work(h, authority(h));
  assert.equal(trials.get('wrong-start').status, 'outside');
  assert.match(trials.get('wrong-start').reasons.join(' '), /recipient/);
  assert.equal(trials.get('right-start').status, 'within');
});

test('rejects a second completion and a completion reported by a different performer', async () => {
  const duplicate = await orders(undefined, entries => {
    entries.length = 8;
    append(entries, { kind: 'finish', id: 'second-finish', actor: 'integration', trial: 'TA', result: 'success', outputs: [] });
  });
  assert.throws(() => work(duplicate, authority(duplicate)), /position 9.*start at position 7 already/);

  const wrongActor = await orders(8, entries => { entries[7].actor = 'checker'; });
  assert.throws(() => work(wrongActor, authority(wrongActor)), /position 8.*actor.*start at position 7/);
});

test('a failed authorised trial exhausts a one-place commission', async () => {
  const h = await orders(undefined, entries => {
    entries.length = 8;
    entries[7].result = 'failure';
    entries[7].outputs = [];
    append(entries, { kind: 'start', id: 'retry', actor: 'integration', commission: 'CA', inputs: [] });
  });
  const trials = work(h, authority(h));
  assert.equal(trials.get('TA').status, 'within');
  assert.equal(trials.get('TA').result, 'failure');
  assert.equal(trials.get('retry').status, 'outside');
  assert.match(trials.get('retry').reasons.join(' '), /limit/);
});

test('an unpermitted attempt by the recipient also consumes a place', async () => {
  const h = await orders(undefined, entries => {
    entries.length = 7;
    entries[5].permitted = [];
    append(entries, { kind: 'start', id: 'retry', actor: 'integration', commission: 'CA', inputs: [] });
  });
  const trials = work(h, authority(h));
  assert.equal(trials.get('TA').status, 'outside');
  assert.equal(trials.get('retry').status, 'outside');
  assert.match(trials.get('retry').reasons.join(' '), /limit/);
});

test('withdrawal prevents further starts and allows the performer to complete earlier work', async () => {
  const h = await orders(undefined, entries => {
    entries.length = 8;
    entries[5].maxTrials = 2;
    const completion = entries.pop();
    append(entries, { kind: 'withdraw', id: 'withdrawal', actor: 'board', target: 'G1' });
    append(entries, { ...completion, pos: 9 });
    append(entries, { kind: 'start', id: 'retry', actor: 'integration', commission: 'CA', inputs: [] });
  });
  const trials = work(h, authority(h));
  assert.equal(trials.get('TA').status, 'within');
  assert.equal(trials.get('TA').result, 'success');
  assert.deepEqual(trials.get('TA').outputs, ['graph']);
  assert.equal(trials.get('retry').status, 'outside');
  assert.match(trials.get('retry').reasons.join(' '), /withdrawn/);
});
