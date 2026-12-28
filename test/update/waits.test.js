import assert from 'node:assert/strict';
import { test } from 'node:test';
import { UNANSWERED } from '../../src/checks/summary.js';
import { planAgain } from '../../src/update/again.js';
import { splitUnits } from '../../src/ledger/units.js';
import { carryLedger, settle } from '../../src/update/carry.js';
import { alignment as align, alignUnits, segments } from '../../src/update/align.js';
import { follow, moved, passedOn, runsOf, stoodBefore } from '../../src/update/waits.js';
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

test('what waits follows a passage that changed, each once', () => {
  const after = (id) => ({ a: ['x', 'y'], b: ['y'] })[id] ?? [];
  assert.deepEqual(moved([{ unit: 'u', text: 't', claims: [{ id: 'k', cites: ['b', 'a', 'c'] }] }, { unit: 'v', text: 'w' }], after),
    [{ unit: 'u', text: 't', claims: [{ id: 'k', cites: ['y', 'x'] }] }, { unit: 'v', text: 'w' }]);
  assert.deepEqual(runsOf(['u10-a', 'u2-b', 'u3-c', 'u4-d', 'u9-e', 'u20-f']), ['u2-b to u4-d', 'u9-e to u10-a', 'u20-f']);
});

// The citations that go to each new passage, by their words. were: each earlier passage that claims, with what it cites.
// again: one that is asked about though its words are the same.
function passed(before, now, were, again) {
  const [old, is] = [before, now].map((x) => splitUnits(`${x.join('\n\n')}\n`));
  const found = alignUnits(old, is);
  const alignment = again ? align(new Map([...found.same].filter(([, id]) => old.find((u) => u.id === id).text !== again)), found.alike, old, is) : found;
  const [was, text] = [old, is].map((xs) => new Map(xs.map((u) => [u.id, u])));
  const idOf = (w) => old.find((u) => u.text === w).id;
  const ledger = { units: old.map((u) => ({ ...u, ...(were[u.text] && { claims: [`c-${u.id}`] }), citedBy: Object.keys(were).filter((w) => were[w].includes(u.text)).map((w) => `c-${idOf(w)}`) })) };
  const plan = { alignment, segments: segments(alignment, is) };
  const stood = plan.segments.map((g) => stoodBefore(ledger, (id) => was.get(id).text, g, false, text));
  return Object.fromEntries([...passedOn(plan, stood, follow(plan, was, text), was, text)].map(([id, to]) => [text.get(id).text, [...to].map((c) => text.get(c).text)]));
}

test('a passage with the words of an earlier one gets its citations, and the other new ones those of all that have no match', () => {
  const [X, Y, Z] = ['Xylophones are exempt.', 'Yaks are exempt.', 'Zebras are exempt.'];
  const [A, B, C] = ['Apples must be red and round.', 'Boats need paint.', 'Cats must sleep.'];
  // Three replaced by two: no place in the order says which is which.
  assert.deepEqual(passed([X, Y, A, B, C, 'End.'], [X, Y, 'New one.', 'New two.', 'End.'], { [A]: [X], [B]: [X], [C]: [Y] }), { 'New one.': [X, Y], 'New two.': [X, Y] });
  // One that is there still gets its own, and no other's.
  assert.deepEqual(passed([X, Y, A, B, 'End.'], [X, Y, A, 'New one.', 'End.'], { [A]: [X], [B]: [Y] }, A), { [A]: [X], 'New one.': [Y] });
  // A lead-in that went has no other in its place.
  assert.deepEqual(passed(['Shops must do this:', '- open early', 'End.'], ['Stores are good.', 'So it goes.', 'End.'], { 'open early': ['Shops must do this:'] }), {});
  // One that has a match elsewhere gives its citations only there.
  assert.deepEqual(passed([X, Y, A, 'Mid.', C, 'End.'], [X, Y, 'New one.', 'Mid.', 'End.', A], { [A]: [X], [C]: [Y] }), { [A]: [X] });
  // What is nearly the same, in the next segment, gets them too.
  const more = ['One is new.', 'Two is new.', 'Three is new.', 'Four is new.'];
  const far = passed([X, A, 'End.'], [X, ...more, 'Apples must be red and very round.', 'End.'], { [A]: [X] });
  assert.deepEqual([far['Apples must be red and very round.'], far['One is new.']], [[X], [X]]);
  assert.deepEqual(passed([X, Z, A, 'End.'], [X, 'New one.', 'End.'], { [A]: [Z] }), { 'New one.': ['New one.'] }, 'the exception went into it');
});

test('a gap that waits gets the citations of what waits for it, though its own words are the same', () => {
  const { s, ledger, alpha, beta } = corpus();
  const texts = new Map(splitUnits(s.members[0].source).map((u) => [u.id, u]));
  for (const same of [true, false]) for (const text of ['Beta ran.', 'Beta runs.']) {
    beta.waits = [{ unit: 'u9-0000', text, claims: [{ id: 'b', cites: [alpha.id] }] }];
    const plan = { alignment: { alike: new Map([...texts.keys()].map((id) => [id, id])) }, segments: [{ units: [beta.id], replaces: same ? [] : [beta.id] }] };
    const stood = [stoodBefore(ledger, (id) => texts.get(id).text, plan.segments[0], same, texts)];
    assert.deepEqual([...passedOn(plan, stood, follow(plan, texts, texts), texts, texts)].map(([k, v]) => [k, [...v]]), [[beta.id, [alpha.id]]], String(same));
  }
});

test('a unit that waits is asked about and keeps its citations, a reason still names it, and settling again changes nothing', () => {
  const words = 'Alpha runs. Beta runs. Gamma runs.\n';
  const { ledger, alpha, beta, gamma } = corpus();
  const claim = alpha.claims[0];
  beta.citedBy = [claim];
  Object.assign(gamma, { reason: `see ${beta.id}` });
  const [old, now] = [splitUnits(words), splitUnits(`New one. ${words}`)];
  const once = settle(ledger, alignUnits(old, now), now, { ask: [beta.id] });
  assert.deepEqual([once.changed, once.gone, [...once.waits]], [[now[0].id, now[2].id], [beta.id], [[now[2].id, beta.id]]]);
  assert.deepEqual(settle(ledger, once, now), once);
  assert.deepEqual(carryLedger(ledger, once, now).map((u) => [u.state, u.claims, u.citedBy, u.reason]), [
    ['unexamined', undefined, undefined, undefined], ['claimed', [claim], undefined, undefined], ['unexamined', undefined, [claim], undefined], ['gap', undefined, undefined, `see ${now[2].id}`]]);
});
