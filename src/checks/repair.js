// Which faults of a check may still be repaired, and which are out of passes. Code counts, from the results of earlier
// checks, so that repairing and checking again comes to an end.
//
// history: [{ check, finished, listed: [{ member, claim | unit }] }], oldest first.

const RULES = {
  fault: { limit: 3, reason: 'the check still finds a fault after 3 repairs' },
  unsure: { limit: 1, reason: 'the check is still unsure after 1 repair' },
};

const same = (a, b) => a.member === b.member && a.claim === b.claim && a.unit === b.unit;

// How many checks in a row, counting back from the latest, list the item.
function failedInARow(item, history) {
  let n = 0;
  while (n < history.length && history[history.length - 1 - n].listed.some((l) => same(l, item))) n++;
  return n;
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
    // The latest check that lists the item found it. Each one before it in the row followed a repair.
    const repaired = Math.max(0, failedInARow(item, history) - 1);
    if (repaired < limit) out.repair.push({ ...item, pass: repaired + 1, of: limit });
    else out.gaps.push({ ...item, reason, recorded: recorded(s, item) });
  }
  return out;
}
