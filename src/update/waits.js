import { refs } from '../checks/snapshot.js';
import { isUnanswered } from '../checks/summary.js';
import { STRUCTURE } from '../ledger/ledger.js';

// What waits for a passage. When no model answers for a changed passage, its unit in the new ledger is a gap, and what stood
// there before stays stored until it has an answer. The gap says what that is, in waits:
//
//   [{ unit, text, idle, claims: [{ id, cites, links, passed, scored }] }]
//
// unit is the earlier unit's ID in its own version, text is its words, and claims are those it held, if any. cites is the units
// that a claim cites, by their IDs in the ledger that this is in. links, if any, are the links from a person's evidence to the
// claim's Statements, each as { name, spec }: they are removed while it waits, because eval would accept it by them. passed is
// true when a judge had passed the claim, and scored has all the links that its Statements had then. An answer that can't take
// the place of such a claim gives it back, as stays.js says. idle is true for a unit that held none, and that claims cited. No claim in
// waits is one that the ledger holds, so no check judges it and eval doesn't count it. Nothing here reads or writes.

const entriesIn = (u) => (u.waits ?? []).flatMap((w) => w.claims ?? []);
const claimsIn = (u) => entriesIn(u).map((c) => c.id);
export const waitingIn = (units) => new Set(units.flatMap(claimsIn));
// Each claim that waits, with the unit it waits for and the names of a person's evidence that was linked to it.
export const waitingAt = (units) => units.flatMap((u) => entriesIn(u).map(({ id: claim, links = [] }) => ({ claim, unit: u.id,
  ...(links.length && { evidence: [...new Set(links.flatMap((l) => refs(l.spec.subject)).map((e) => e.name))] }) })));
// The links that each waiting claim has a record of, by claim.
export const linksIn = (units) => new Map(units.flatMap(entriesIn).filter((c) => c.links).map((c) => [c.id, c.links]));
// Adds links to the record of a waiting claim.
export function recordLinks(units, claim, links) {
  for (const c of units.flatMap(entriesIn)) if (c.id === claim) c.links = [...(c.links ?? []).filter((l) => !links.some((x) => x.name === l.name)), ...links];
}
// What still waits for a unit. A person or a repair can give its gap a reason of its own, and then nothing does.
export const stillWaits = (u) => (isUnanswered(u) ? u.waits : undefined);

// What stood where a segment is: what already waited for each unit it replaces, then that unit itself. When the source is the
// same, it is what waits for the segment's own units. at is the unit of this ledger that each comes from. textOf gives a
// unit's words. A unit with no claims whose words are there already is left out, and so is one that no model answered for and
// whose words are still there. now: the new version's units by ID, with their text.
export function stoodBefore(ledger, textOf, { units, replaces = [] }, same, now) {
  const byId = new Map(ledger.units.map((u) => [u.id, u]));
  const cites = (claim) => ledger.units.filter((u) => u.citedBy?.includes(claim)).map((u) => u.id);
  const own = (id) => {
    const claims = (byId.get(id)?.claims ?? []).map((claim) => ({ id: claim, cites: cites(claim) }));
    return { unit: id, text: textOf(id), ...(claims.length && { claims }) };
  };
  const isStill = (at) => !!now && isUnanswered(byId.get(at) ?? {}) && units.some((id) => now.get(id).text === textOf(at));
  const seen = new Set();
  return (same ? units : replaces).flatMap((at) => [...(stillWaits(byId.get(at) ?? {}) ?? []), ...(same || isStill(at) ? [] : [own(at)])].flatMap((w) => {
    if (!w.claims && seen.has(w.text)) return [];
    seen.add(w.text);
    return [{ at, ...w }];
  }));
}

const LIKE = 0.6; // how much of their words two passages share when one is taken for the other, changed

// Follows an old unit into the new version. after gives the units that have its words or took its place, or none when it is
// gone. like gives only the one that is nearly the same, if any. before and now: each version's units by ID, with their text.
export function follow({ alignment, segments }, before, now) {
  const newOf = new Map([...alignment.alike].map(([n, o]) => [o, n]));
  const changed = segments.map((g) => g.units.filter((id) => !alignment.alike.has(id)));
  const byText = new Map(changed.flat().reverse().map((id) => [now.get(id).text, id]));
  const placeOf = new Map(segments.flatMap((g, i) => g.replaces.map((id) => [id, i])));
  const bags = new Map();
  const bagOf = (text) => bags.get(text) ?? bags.set(text, new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu))).get(text);
  const alike = (a, b) => { const [x, y] = [bagOf(a), bagOf(b)]; return (2 * [...x].filter((w) => y.has(w)).length) / (x.size + y.size || 1); };
  const found = new Map();
  const search = (was) => {
    const { text } = before.get(was) ?? {};
    if (text === undefined) return undefined;
    if (byText.has(text)) return byText.get(text);
    const i = placeOf.get(was);
    if (i === undefined) return undefined;
    // A place can be cut into several segments, so what took its place can be in the next one.
    const [best] = [i, i - 1, i + 1].flatMap((j) => changed[j] ?? []).map((id) => ({ id, n: alike(text, now.get(id).text) })).sort((a, b) => b.n - a.n);
    return best?.n >= LIKE ? best.id : undefined;
  };
  const like = (was) => {
    if (newOf.has(was)) return newOf.get(was);
    if (!found.has(was)) found.set(was, search(was));
    return found.get(was);
  };
  return { like, after: (was) => { const one = like(was); return one ? [one] : changed[placeOf.get(was)] ?? []; } };
}

// The passages that the earlier claims on a segment cited, as the new version has them: [{ was, units }]. One that is gone
// isn't here. after: follow's.
export const citedBefore = (ledger, segment, after, same) => [...new Set(stoodBefore(ledger, () => '', segment, same)
  .flatMap((w) => (w.claims ?? []).flatMap((c) => c.cites)))].map((was) => ({ was, units: after(was) })).filter((x) => x.units.length);

// The citations that code gives to the new claims on each passage: Map<new unit, Set<new unit>>. A judge sees only what a claim
// cites, so a claim that leaves an exception out would pass if it didn't cite it. A passage with the words of an earlier one
// gets the citations of its claims. The other new ones of a segment get those of all the earlier ones there that have no
// match, because their order doesn't say which took whose place. stood: stoodBefore's, for each segment.
export function passedOn({ segments }, stood, { like, after }, before, now) {
  const out = new Map();
  segments.forEach((g, i) => {
    const textOf = (id) => now.get(id).text;
    const known = new Set(stood[i].map((w) => w.text));
    const others = g.units.filter((id) => !known.has(textOf(id)));
    for (const w of stood[i]) {
      const cites = (w.claims ?? []).flatMap((c) => c.cites).flatMap((was) => {
        // A claim has its own lead-ins, so another passage at the place of one that went isn't one.
        const { kind } = before.get(was) ?? {};
        return STRUCTURE.has(kind) || kind === 'lead-in' ? [like(was)].filter(Boolean) : after(was);
      });
      const own = g.units.filter((id) => textOf(id) === w.text);
      const near = w.unit === w.at ? like(w.at) : undefined;
      const to = own.length ? own : near && textOf(near) === w.text ? [near] : [...others, ...(near ? [near] : [])];
      for (const id of to) out.set(id, new Set([...(out.get(id) ?? []), ...cites]));
    }
  });
  for (const [id, cites] of out) if (!cites.size) out.delete(id);
  return out;
}

// What the brief that a unit's claims come from left out for want of room, in the unit's leftOut: the IDs of those passages.
export const stillLeftOut = (units) => units.filter((u) => u.leftOut?.length && u.claims?.length).map((u) => ({ unit: u.id, reason: leftOutReason(u.leftOut) }));
const leftOutReason = (ids) => `the model wasn't shown ${ids.length} ${ids.length === 1 ? 'passage' : 'passages'} that may limit what it says here, for want of room: ${runsOf(ids).join(', ')}. Read them beside the claims. If one limits what the claims say, correct them`;

// Units in runs, as a source has them: "u3-1f2e to u9-77aa".
const placeIn = (id) => Number(/^u(\d+)-/.exec(id)[1]);
export function runsOf(ids) {
  const runs = [];
  for (const id of [...ids].sort((a, b) => placeIn(a) - placeIn(b))) {
    if (runs.length && placeIn(runs.at(-1).at(-1)) === placeIn(id) - 1) runs.at(-1).push(id); else runs.push([id]);
  }
  return runs.map((r) => (r.length > 1 ? `${r[0]} to ${r.at(-1)}` : r[0]));
}

// The same, as the ledger of the next version has it. after: follow's.
export const movedTo = (ids, after) => [...new Set(ids.flatMap(after))];
export const moved = (waits, after) => waits.map(({ unit, text, idle, claims }) => ({ unit, text, ...(idle && { idle }),
  ...(claims && { claims: claims.map(({ cites, ...c }) => ({ ...c, cites: movedTo(cites, after) })) }) }));
