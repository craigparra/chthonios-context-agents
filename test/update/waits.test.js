import assert from 'node:assert/strict';
import { test } from 'node:test';
import { UNANSWERED } from '../../src/checks/summary.js';
import { planAgain } from '../../src/update/again.js';
import { splitUnits } from '../../src/ledger/units.js';
import { alignUnits, segments } from '../../src/update/align.js';
import { carryLedger } from '../../src/update/carry.js';
import { follow, moved, runsOf, stoodBefore } from '../../src/update/waits.js';
import { corpusOf, member } from './helpers.js';

const waits = [{ unit: 'u9-0000', text: 'Beta ran.', claims: [{ id: 'b', cites: [] }] }];
// Alpha is claimed, and the ledger has a gap for each of the others: one that no model answered for, and one that a repair gave a reason.
function corpus() {
  const s = corpusOf('Alpha runs. Beta runs. Gamma runs.\n', { a: ['Alpha runs.'] });
  const [alpha, beta, gamma] = s.members[0].ledger.units;
  alpha.links = [{ name: 'l', spec: {} }];
  Object.assign(beta, { state: 'gap', reason: `${UNANSWERED}model`, waits });
  Object.assign(gamma, { state: 'gap', reason: 'it is not clear', waits });
  return { s, ledger: s.members[0].ledger, alpha, beta, gamma };
}

test('asking again keeps what waits for an answer, and nothing for a gap with a reason of its own', () => {
  const { s, alpha, beta, gamma } = corpus();
  const { units } = planAgain({ snapshot: s, member });
  assert.deepEqual(units.map((u) => [u.id, u.state, u.reason, u.waits, u.links]), [
    [alpha.id, 'claimed', undefined, undefined, undefined], [beta.id, 'unexamined', undefined, waits, undefined], [gamma.id, 'gap', 'it is not clear', undefined, undefined]]);
});

test('what stood before is what still waits, and the unit itself', () => {
  const { ledger, beta, gamma } = corpus();
  const stood = (u) => stoodBefore(ledger, () => 'its words', { units: [], replaces: [u.id] }, false).map((w) => w.text);
  assert.deepEqual([stood(beta), stood(gamma)], [['Beta ran.', 'its words'], ['its words']]);
});

// Follows a sentence of one text into another. Gives the words it is found under.
function followed(before, after, words) {
  const [old, now] = [before, after].map((x) => splitUnits(`${x.join('\n\n')}\n`));
  const alignment = alignUnits(old, now);
  const [was, is] = [old, now].map((xs) => new Map(xs.map((u) => [u.id, u])));
  const f = follow({ alignment, segments: segments(alignment, now) }, was, is);
  return f.after(old.find((u) => u.text === words).id).map((id) => is.get(id).text);
}

test('a passage is followed to its own words, to what is nearly the same, or else to all that took its place', () => {
  const RULE = 'Keep a named contact.';
  const EXCEPT = 'Nothing above applies to a supplier paid less than one pound.';
  const NEARLY = 'Nothing above applies to a supplier paid less than two pounds.';
  const NOTE = 'Ask the office for help.';
  const last = 'The end.';
  assert.deepEqual(followed([RULE, EXCEPT, last], [RULE, EXCEPT, last], EXCEPT), [EXCEPT]);
  // The passage after it went, so by order alone it would be the rule's.
  assert.deepEqual(followed([RULE, EXCEPT, NOTE, last], ['Keep two contacts, by name.', NEARLY, last], EXCEPT), [NEARLY]);
  // New passages stand between, in another segment.
  const more = ['One is new.', 'Two is new.', 'Three is new.', 'Four is new.'];
  assert.deepEqual(followed([RULE, EXCEPT, last], ['Keep two contacts, by name.', ...more, NEARLY, last], EXCEPT), [NEARLY]);
  assert.deepEqual(followed([EXCEPT, last, RULE], [last, RULE, EXCEPT], EXCEPT), [EXCEPT], 'moved');
  assert.deepEqual(followed([EXCEPT, last], ['Small firms are exempt.', 'So are charities.', last], EXCEPT), ['Small firms are exempt.', 'So are charities.']);
  assert.deepEqual(followed([RULE, EXCEPT, last], [RULE, last], EXCEPT), [], 'gone');
});

test('what waits and what was lost follow a passage that changed, each once', () => {
  const after = (id) => ({ a: ['x', 'y'], b: ['y'] })[id] ?? [];
  assert.deepEqual(moved([{ unit: 'u', text: 't', cited: ['a', 'b', 'c'], claims: [{ id: 'k', cites: ['b', 'a'] }] }, { unit: 'v', text: 'w', cited: ['c'] }], after),
    [{ unit: 'u', text: 't', cited: ['x', 'y'], claims: [{ id: 'k', cites: ['y', 'x'] }] }, { unit: 'v', text: 'w' }]);
  assert.deepEqual(runsOf(['u10-a', 'u2-b', 'u3-c', 'u4-d', 'u9-e', 'u20-f']), ['u2-b to u4-d', 'u9-e to u10-a', 'u20-f']);
  const s = corpusOf('Alpha runs. Beta runs. Gamma runs.\n', { a: ['Alpha runs.'] });
  const { ledger } = s.members[0];
  const [alpha, beta, gamma] = ledger.units;
  alpha.lost = [{ unit: beta.id, text: 'b' }, { unit: gamma.id, text: 'c' }];
  const now = splitUnits('Alpha runs. Delta runs.\n');
  const [first] = carryLedger(ledger, alignUnits(splitUnits('Alpha runs. Beta runs. Gamma runs.\n'), now), now, { after: () => [now[1].id] });
  assert.deepEqual(first.lost, [{ unit: now[1].id, text: 'c' }]);
  // A gap that stays as it is waits with what the changed passage is called now.
  delete alpha.claims;
  Object.assign(alpha, { state: 'gap', reason: `${UNANSWERED}model`, waits: [{ unit: 'u9-0000', text: 'It ran.', claims: [{ id: 'k', cites: [beta.id] }] }] });
  const [gap] = carryLedger(ledger, alignUnits(splitUnits('Alpha runs. Beta runs. Gamma runs.\n'), now), now, { after: () => [now[1].id] });
  assert.deepEqual(gap.waits[0].claims, [{ id: 'k', cites: [now[1].id] }]);
});

test('a passage without claims keeps what its lost named, though its words are there already', () => {
  const { ledger, gamma } = corpus();
  gamma.reason = `${UNANSWERED}model`;
  gamma.waits = [{ unit: 'u8-0000', text: 'its words' }];
  gamma.lost = [{ unit: 'u1-0000', text: 'x' }];
  assert.deepEqual(stoodBefore(ledger, () => 'its words', { units: [], replaces: [gamma.id] }, false).map((w) => w.cited), [undefined, ['u1-0000']]);
});
