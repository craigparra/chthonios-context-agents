import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSnapshot } from '../../src/checks/snapshot.js';
import { writeClaim } from '../../src/checks/write.js';
import { verdictName } from '../../src/checks/work.js';
import { corpusSummary } from '../../src/checks/summary.js';
import { corpusRepairs } from '../../src/checks/repair.js';
import { handbookReader, member, ns } from './handbook.js';

const FAULT = 's02-c04';
const UNSURE = 's02-c05';

async function checked(answers, prov) {
  const s = await readSnapshot(handbookReader(), ns);
  const verdicts = Object.entries(answers).map(([claim, answer]) => {
    const written = writeClaim(s, member, claim);
    return { metadata: { name: verdictName('faithful', member, claim) },
      spec: { eval: { question: 'faithful', claim, sourceDigest: written.sourceDigest, revisions: JSON.stringify(written.statements), answer }, ...(prov && { prov }) } };
  });
  return { s, summary: corpusSummary(s, verdicts) };
}

function recordGap(s, claim) {
  for (const u of s.members[0].ledger.units) if (u.claims?.includes(claim)) u.state = 'gap';
}

// One earlier check per entry, oldest first, listing those claims, each with the Verdict judged at that time.
const listing = (claims, judged) => claims.map((claim) => ({ member, claim, ...(judged !== undefined && { judged }) }));
const checks = (...entries) => entries.map(([claims, judged], i) => (
  { check: `request-${i}`, finished: 1797724800000 + i, listed: listing(claims, judged), unchecked: [] }));
// Every check lists Verdicts of its own, as when a repair came before each.
const history = (...entries) => checks(...entries.map((claims, i) => [claims, at(i)]));
const at = (i) => `2026-12-2${i}T00:00:00.000Z`;

test('a fault no check has listed is on its first pass', async () => {
  const { s, summary } = await checked({ [FAULT]: 'overstated' });
  const r = corpusRepairs(s, summary, []);
  assert.equal(r.namespace, ns);
  assert.deepEqual(r.repair, [{ ...summary.faults[0], state: 'fault', pass: 1, of: 3 }]);
  assert.deepEqual(r.gaps, []);
  assert.equal(r.unchecked, summary.claims.unchecked + summary.units.unchecked);
  assert.ok(r.unchecked > 0);
});

test('a fault gets three repairs', async () => {
  const { s, summary } = await checked({ [FAULT]: 'overstated' });
  for (const n of [1, 2, 3]) {
    const r = corpusRepairs(s, summary, history(...Array(n).fill([FAULT])));
    assert.equal(r.repair[0].pass, n);
    assert.deepEqual(r.gaps, []);
  }
  const r = corpusRepairs(s, summary, history(...Array(4).fill([FAULT])));
  assert.deepEqual(r.repair, []);
  assert.deepEqual(r.gaps, [{ ...summary.faults[0], state: 'fault', reason: 'the check still finds a fault after 3 repairs', recorded: false }]);
});

test('an unsure item gets three too', async () => {
  const { s, summary } = await checked({ [UNSURE]: 'unsure' });
  for (const n of [1, 2, 3]) {
    const r = corpusRepairs(s, summary, history(...Array(n).fill([UNSURE])));
    assert.deepEqual(r.repair, [{ ...summary.unsure[0], state: 'unsure', pass: n, of: 3 }]);
    assert.deepEqual(r.gaps, []);
  }
  const r = corpusRepairs(s, summary, history(...Array(4).fill([UNSURE])));
  assert.deepEqual(r.repair, []);
  assert.deepEqual(r.gaps, [{ ...summary.unsure[0], state: 'unsure', reason: 'the check is still unsure after 3 repairs', recorded: false }]);
});

test('a pass in between starts the count again', async () => {
  const { s, summary } = await checked({ [FAULT]: 'overstated' });
  assert.equal(corpusRepairs(s, summary, history([FAULT], [], [FAULT])).repair[0].pass, 1);
});

test('a gap the ledger already has is recorded', async () => {
  const { s, summary } = await checked({ [FAULT]: 'overstated' });
  recordGap(s, FAULT);
  const [gap] = corpusRepairs(s, summary, history(...Array(4).fill([FAULT]))).gaps;
  assert.equal(gap.recorded, true);
  assert.equal(gap.reason, 'the check still finds a fault after 3 repairs');
});

test('a recorded gap takes an item out of repair on any pass', async () => {
  const { s, summary } = await checked({ [FAULT]: 'overstated' });
  recordGap(s, FAULT);
  const r = corpusRepairs(s, summary, []);
  assert.deepEqual(r.repair, []);
  assert.deepEqual(r.gaps, [{ ...summary.faults[0], state: 'fault', reason: 'the ledger records a gap', recorded: true }]);
});

test('asking twice isn\'t a repair', async () => {
  const { s, summary } = await checked({ [FAULT]: 'overstated' }, { generatedAtTime: at(0) });
  assert.equal(corpusRepairs(s, summary, checks([[FAULT], at(0)], [[FAULT], at(0)])).repair[0].pass, 1);
});

test('each new Verdict is a pass', async () => {
  const { s, summary } = await checked({ [FAULT]: 'overstated' }, { generatedAtTime: at(2) });
  assert.equal(corpusRepairs(s, summary, history([FAULT], [FAULT], [FAULT])).repair[0].pass, 3);
  const { s: later, summary: fourth } = await checked({ [FAULT]: 'overstated' }, { generatedAtTime: at(3) });
  const r = corpusRepairs(later, fourth, history([FAULT], [FAULT], [FAULT], [FAULT]));
  assert.deepEqual(r.repair, []);
  assert.equal(r.gaps.length, 1);
});

test('older results count once', async () => {
  const { s, summary } = await checked({ [FAULT]: 'overstated' });
  assert.equal(corpusRepairs(s, summary, checks([[FAULT]], [[FAULT]], [[FAULT]])).repair[0].pass, 1);
});

test('a Verdict judged after the latest check is counted once', async () => {
  const { s, summary } = await checked({ [FAULT]: 'overstated' }, { generatedAtTime: at(1) });
  assert.equal(corpusRepairs(s, summary, history([FAULT])).repair[0].pass, 2);
  assert.equal(corpusRepairs(s, summary, checks([[FAULT], at(1)])).repair[0].pass, 1);
});

test('older results add nothing to a dated Verdict', async () => {
  const { s, summary } = await checked({ [FAULT]: 'overstated' }, { generatedAtTime: at(0) });
  assert.equal(corpusRepairs(s, summary, checks([[FAULT]], [[FAULT]])).repair[0].pass, 1);
});

// A check that couldn't judge those claims, put after the first n of the checks.
const withUnchecked = (list, n, claims) => list.toSpliced(n, 0, { check: 'request-unchecked', finished: 0, listed: [], unchecked: listing(claims) });

test("a check that couldn't judge the item neither counts nor starts the count again", async () => {
  const { s, summary } = await checked({ [FAULT]: 'overstated' }, { generatedAtTime: at(2) });
  const three = history([FAULT], [FAULT], [FAULT]);
  for (const n of [1, 2, 3]) assert.equal(corpusRepairs(s, summary, withUnchecked(three, n, [FAULT])).repair[0].pass, 3);
  // Another item's trouble says nothing of this one, which the check passed.
  assert.equal(corpusRepairs(s, summary, withUnchecked(three, 2, [UNSURE])).repair[0].pass, 1);
});

test("a fault found four times is out of passes, whatever a check between couldn't judge", async () => {
  const { s, summary } = await checked({ [FAULT]: 'overstated' }, { generatedAtTime: at(3) });
  const r = corpusRepairs(s, summary, withUnchecked(history([FAULT], [FAULT], [FAULT], [FAULT]), 2, [FAULT]));
  assert.deepEqual(r.repair, []);
  assert.equal(r.gaps[0].reason, 'the check still finds a fault after 3 repairs');
});
