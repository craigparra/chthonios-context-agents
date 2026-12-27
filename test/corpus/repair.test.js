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

async function checked(answers) {
  const s = await readSnapshot(handbookReader(), ns);
  const verdicts = Object.entries(answers).map(([claim, answer]) => {
    const written = writeClaim(s, member, claim);
    return { metadata: { name: verdictName('faithful', member, claim) },
      spec: { eval: { question: 'faithful', claim, sourceDigest: written.sourceDigest, revisions: JSON.stringify(written.statements), answer } } };
  });
  return { s, summary: corpusSummary(s, verdicts) };
}

// One earlier check per entry, oldest first, listing those claims.
const history = (...checks) => checks.map((claims, i) => (
  { check: `request-${i}`, finished: `2026-12-2${i}T00:00:00Z`, listed: claims.map((claim) => ({ member, claim })) }));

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

test('an unsure item gets one', async () => {
  const { s, summary } = await checked({ [UNSURE]: 'unsure' });
  const first = corpusRepairs(s, summary, history([UNSURE]));
  assert.deepEqual(first.repair, [{ ...summary.unsure[0], state: 'unsure', pass: 1, of: 1 }]);
  const second = corpusRepairs(s, summary, history([UNSURE], [UNSURE]));
  assert.deepEqual(second.repair, []);
  assert.deepEqual(second.gaps, [{ ...summary.unsure[0], state: 'unsure', reason: 'the check is still unsure after 1 repair', recorded: false }]);
});

test('a pass in between starts the count again', async () => {
  const { s, summary } = await checked({ [FAULT]: 'overstated' });
  assert.equal(corpusRepairs(s, summary, history([FAULT], [], [FAULT])).repair[0].pass, 1);
});

test('a gap the ledger already has is recorded', async () => {
  const { s, summary } = await checked({ [FAULT]: 'overstated' });
  for (const u of s.members[0].ledger.units) if (u.claims?.includes(FAULT)) u.state = 'gap';
  assert.equal(corpusRepairs(s, summary, history(...Array(4).fill([FAULT]))).gaps[0].recorded, true);
});
