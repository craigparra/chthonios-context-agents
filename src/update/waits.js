// What waits for a passage. When no model answers for a changed passage, its unit in the new ledger is a gap, and what stood
// there before stays stored until it has an answer. The gap says what that is, in waits:
//
//   [{ unit, text, claims: [{ id, cites }] }]
//
// unit is the earlier unit's ID in its own version, text is its words, and claims are those it held, if any. cites is the units
// that a claim cites, by their IDs in the ledger that this is in. No claim in waits is one that the ledger holds, so no check
// judges it and eval doesn't count it. Nothing here reads or writes.

const claimsIn = (u) => (u.waits ?? []).flatMap((w) => (w.claims ?? []).map((c) => c.id));
export const waitingIn = (units) => new Set(units.flatMap(claimsIn));
// Each claim that waits, with the unit it waits for.
export const waitingAt = (units) => units.flatMap((u) => claimsIn(u).map((claim) => ({ claim, unit: u.id })));

// What stood where a segment is: what already waited for each unit it replaces, then that unit itself. When the source is the
// same, it is what waits for the segment's own units. at is the unit of this ledger that each comes from. textOf gives a
// unit's words. A unit with no claims whose words are there already is left out.
export function stoodBefore(ledger, textOf, { units, replaces = [] }, same) {
  const byId = new Map(ledger.units.map((u) => [u.id, u]));
  const cites = (claim) => ledger.units.filter((u) => u.citedBy?.includes(claim)).map((u) => u.id);
  const own = (id) => {
    const claims = (byId.get(id)?.claims ?? []).map((claim) => ({ id: claim, cites: cites(claim) }));
    return { unit: id, text: textOf(id), ...(claims.length && { claims }) };
  };
  const seen = new Set();
  return (same ? units : replaces).flatMap((at) => [...(byId.get(at)?.waits ?? []), ...(same ? [] : [own(at)])].flatMap((w) => {
    if (!w.claims && seen.has(w.text)) return [];
    seen.add(w.text);
    return [{ at, ...w }];
  }));
}

// The same, as the ledger of the next version has it. newOf: the new ID of each unit with the same words.
export const moved = (waits, newOf) => waits.map(({ unit, text, claims }) => ({ unit, text,
  ...(claims && { claims: claims.map(({ id, cites }) => ({ id, cites: cites.flatMap((u) => newOf.get(u) ?? []) })) }) }));
