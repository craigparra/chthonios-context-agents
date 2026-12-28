import { correctedFaults, openMisses } from './sample.js';

// Which faults of a check may still be repaired, and which are out of passes. Code counts, from the results of earlier
// checks, so that repairing and checking again comes to an end. It counts the distinct Verdicts that found an item, not
// the checks: a check that judges nothing anew lists the same Verdicts and counts none. A check requested with again
// judges unchanged items anew, so it uses up a pass. A check that couldn't judge an item says nothing of it. An item
// whose gap the ledger records is not repaired. A skipped unit in which a person found something missing is a wrong skip,
// and one that the ledger says is captured is missed. No check judges either, so no pass is counted: each is listed until
// the unit's state changes, or the person corrects the answer.
//
// history: [{ check, finished, listed: [{ member, claim | unit, judged? }], unchecked: [{ member, claim | unit }] }],
// oldest first.

// Both get the same: a doubtful claim holds back its unit as a failed one does, so it isn't given up sooner.
const LIMIT = 3;
const REASONS = {
  fault: `the check still finds a fault after ${LIMIT} repairs`,
  unsure: `the check is still unsure after ${LIMIT} repairs`,
};

const same = (a, b) => a.member === b.member && a.claim === b.claim && a.unit === b.unit;

// How many Verdicts found the item: those listed by the checks since the last one it passed, and its current one. It
// passed a check that lists it as neither found nor unchecked. A listing without judged adds nothing: no repair came
// before judged was stored, so it can only be the first Verdict.
function findings(item, history) {
  const judged = new Set();
  for (let i = history.length - 1; i >= 0; i--) {
    const { listed, unchecked } = history[i];
    if (unchecked.some((u) => same(u, item))) continue;
    const listing = listed.find((l) => same(l, item));
    if (!listing) break;
    if (listing.judged !== undefined) judged.add(listing.judged);
  }
  if (item.judged !== undefined) judged.add(item.judged);
  return judged.size;
}

// Whether the ledger already gives the item's unit, or every unit that holds the claim, the state "gap".
function recorded(s, item) {
  const units = s.members.find((m) => m.ref.name === item.member).ledger.units
    .filter((u) => (item.claim !== undefined ? u.claims?.includes(item.claim) : u.id === item.unit));
  return units.length > 0 && units.every((u) => u.state === 'gap');
}

export function corpusRepairs(s, summary, history, spotChecks = []) {
  const out = { namespace: summary.namespace, repair: [], gaps: [], unchecked: summary.claims.unchecked + summary.units.unchecked };
  const items = [
    ...correctedFaults(s, summary.faults, spotChecks).map((f) => ({ ...f, state: 'fault' })),
    ...summary.unsure.map((u) => ({ ...u, state: 'unsure' })),
  ];
  for (const item of items) {
    // The first Verdict found the item. Each one after it followed a repair.
    const repaired = Math.max(0, findings(item, history) - 1);
    const gap = recorded(s, item);
    // A person's fault that they have corrected is listed until it is overruled, whatever its passes: it isn't a gap.
    if (item.corrected) out.repair.push({ ...item, pass: Math.min(repaired + 1, LIMIT), of: LIMIT });
    else if (repaired >= LIMIT) out.gaps.push({ ...item, reason: REASONS[item.state], recorded: gap });
    else if (gap) out.gaps.push({ ...item, reason: 'the ledger records a gap', recorded: true });
    else out.repair.push({ ...item, pass: repaired + 1, of: LIMIT });
  }
  for (const miss of openMisses(s, spotChecks)) out.repair.push({ ...miss, pass: 1, of: LIMIT });
  return out;
}
