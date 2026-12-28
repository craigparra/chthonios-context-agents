import assert from 'node:assert/strict';
import { test } from 'node:test';
import { UNANSWERED } from '../../src/checks/summary.js';
import { planAgain } from '../../src/update/again.js';
import { stoodBefore } from '../../src/update/waits.js';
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
