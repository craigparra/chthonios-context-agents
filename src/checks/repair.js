// Which faults of a check may still be repaired, and which are out of passes. Code counts, from the results of earlier
// checks, so that repairing and checking again comes to an end. It counts the distinct Verdicts that found an item, not
// the checks: a check that judges nothing anew lists the same Verdicts and counts none. A check requested with again
// judges unchanged items anew, so it uses up a pass. An item whose gap the ledger records is not repaired.
//
// history: [{ check, finished, listed: [{ member, claim | unit, judged? }] }], oldest first.

const RULES = {
  fault: { limit: 3, reason: 'the check still finds a fault after 3 repairs' },
  unsure: { limit: 1, reason: 'the check is still unsure after 1 repair' },
};

const same = (a, b) => a.member === b.member && a.claim === b.claim && a.unit === b.unit;

// How many Verdicts found the item: those listed by the checks in a row that list it, counting back from the latest,
// and its current one. A listing without judged adds nothing: no repair came before judged was stored, so it can only
// be the first Verdict.
function findings(item, history) {
  const judged = new Set();
  for (let i = history.length - 1; i >= 0; i--) {
    const listing = history[i].listed.find((l) => same(l, item));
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

export function corpusRepairs(s, summary, history) {
  const out = { namespace: summary.namespace, repair: [], gaps: [], unchecked: summary.claims.unchecked + summary.units.unchecked };
  const items = [
    ...summary.faults.map((f) => ({ ...f, state: 'fault' })),
    ...summary.unsure.map((u) => ({ ...u, state: 'unsure' })),
  ];
  for (const item of items) {
    const { limit, reason } = RULES[item.state];
    // The first Verdict found the item. Each one after it followed a repair.
    const repaired = Math.max(0, findings(item, history) - 1);
    const gap = recorded(s, item);
    if (repaired >= limit) out.gaps.push({ ...item, reason, recorded: gap });
    else if (gap) out.gaps.push({ ...item, reason: 'the ledger records a gap', recorded: true });
    else out.repair.push({ ...item, pass: repaired + 1, of: limit });
  }
  return out;
}
