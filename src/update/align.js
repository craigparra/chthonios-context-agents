import { STRUCTURE } from '../ledger/ledger.js';

// Matches the units of a new version of a source to the old version's. An ID holds the unit's place, so an insertion
// renumbers every unit after it. A unit is matched by its kind, its text and its order instead. Both lists of units come
// from splitUnits, because a ledger holds no text.

// Units in a segment. A model call that fails makes a gap of each one, so a few cost little. In the live trials, an answer
// took 34 seconds in the median, and one on 4 units took 220 seconds and 26,909 tokens. The agent server limits both.
const SEGMENT = 4;
const MATCH = 2 ** 26;
const LARGEST = 10 ** 8; // pairs of units compared, at one byte each: 10,000 units against 10,000
const [DOWN, RIGHT, TAKE] = [0, 1, 2];
const ALSO_NEXT = 4;

// The pairs [old index, new index] of a longest common subsequence. Of those equally long, it takes one with the most
// pairs that follow straight on from another, so that a repeated passage goes with what stands beside it.
function commonPairs(a, b) {
  const wide = b.length + 1;
  const step = new Uint8Array(a.length * wide);
  let [best, taken] = [new Float64Array(wide), new Float64Array(wide).fill(-Infinity)]; // for the row below
  for (let i = a.length - 1; i >= 0; i--) {
    const [rowBest, rowTaken] = [new Float64Array(wide), new Float64Array(wide).fill(-Infinity)];
    for (let j = b.length - 1; j >= 0; j--) {
      let at = best[j] >= rowBest[j + 1] ? DOWN : RIGHT;
      rowBest[j] = Math.max(best[j], rowBest[j + 1]);
      if (a[i] === b[j]) {
        const next = taken[j + 1] + 1 >= best[j + 1];
        rowTaken[j] = MATCH + Math.max(taken[j + 1] + 1, best[j + 1]);
        if (rowTaken[j] >= rowBest[j]) { at = TAKE; rowBest[j] = rowTaken[j]; }
        if (next) at |= ALSO_NEXT;
      }
      step[i * wide + j] = at;
    }
    [best, taken] = [rowBest, rowTaken];
  }
  const pairs = [];
  let follow = false;
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    const at = step[i * wide + j];
    if (follow || (at & 3) === TAKE) {
      pairs.push([i++, j++]);
      follow = !!(at & ALSO_NEXT);
    } else if ((at & 3) === DOWN) i++;
    else j++;
  }
  return pairs;
}

// { same: Map<new ID, old ID>, changed: new IDs, gone: old IDs, alike: Map<new ID, old ID> }, each in the order of its
// source. alike has every pair with the same words, and same has those of them that count as unchanged. A unit whose
// parent isn't matched to its old parent has changed, because its lead-in or table header is part of what it says. A
// structure unit is matched too. One that isn't is not in changed: settle adds those that somebody must be asked about.
export function alignUnits(oldUnits, newUnits) {
  if (oldUnits.length * newUnits.length > LARGEST) {
    throw new Error(`the old version has ${oldUnits.length} units and the new one ${newUnits.length}: they are too long to compare. Split the source into smaller ones`);
  }
  const keyOf = (u) => `${u.kind}\0${u.text}`;
  const [same, alike] = [new Map(), new Map()];
  for (const [i, j] of commonPairs(oldUnits.map(keyOf), newUnits.map(keyOf))) {
    const [o, n] = [oldUnits[i], newUnits[j]];
    alike.set(n.id, o.id);
    if (n.parent ? same.get(n.parent) === o.parent : !o.parent) same.set(n.id, o.id);
  }
  return alignment(same, alike, oldUnits, newUnits);
}

// asked: the new structure units that are in changed.
export function alignment(same, alike, oldUnits, newUnits, asked = new Set()) {
  const kept = new Set(same.values());
  return {
    same,
    changed: newUnits.filter((u) => !same.has(u.id) && (!STRUCTURE.has(u.kind) || asked.has(u.id))).map((u) => u.id),
    gone: oldUnits.filter((u) => !kept.has(u.id)).map((u) => u.id),
    alike,
  };
}

const placeOf = (id) => Number(/^u(\d+)-/.exec(id)[1]);

// Gives each old unit that went from one place to a segment there. changed: the changed units of the place, in order, as
// { segment, was }, where was is the old unit with the same words, if any.
function replace(old, changed) {
  const kept = changed.flatMap((c, i) => (c.was ? [i] : []));
  const groups = new Map(); // the others, by how many units with the same words come before them
  for (const id of old) {
    const own = changed.find((c) => c.was === id);
    if (own) own.segment.replaces.push(id);
    else {
      const n = kept.filter((i) => placeOf(changed[i].was) < placeOf(id)).length;
      groups.set(n, [...(groups.get(n) ?? []), id]);
    }
  }
  for (const [n, ids] of groups) {
    const between = changed.slice(n ? kept[n - 1] + 1 : 0, kept[n] ?? changed.length);
    const to = between.length ? between : [changed[kept[n - 1] ?? kept[n]]];
    ids.forEach((id, k) => to[Math.floor((k * to.length) / ids.length)].segment.replaces.push(id));
  }
}

// Each run of changed units, cut into segments of at most 4: [{ units, context, replaces }]. A heading begins its own.
// context is the lead-ins and table headers above its units and the heading before them, without its own units. replaces
// is the old units that went from the same place, between the same two matched units. When several segments share a
// place, an old unit goes with the unit that has its words, and the others are divided in order. Each goes to one segment.
export function segments({ same, changed, gone, alike }, newUnits) {
  const isChanged = new Set(changed);
  const byId = new Map(newUnits.map((u) => [u.id, u]));
  const out = [];
  let place = [];
  let next = 0; // in gone
  const close = (to) => {
    const from = next;
    while (next < gone.length && placeOf(gone[next]) < to) next++;
    if (place.length) replace(gone.slice(from, next), place);
    place = [];
  };
  let open;
  let heading;
  for (const u of newUnits) {
    if (isChanged.has(u.id)) {
      if (!open || open.units.length === SEGMENT || u.kind === 'heading') {
        open = { units: [], context: new Set(heading ? [heading] : []), replaces: [] };
        out.push(open);
      }
      open.units.push(u.id);
      for (let up = byId.get(u.parent); up; up = byId.get(up.parent)) open.context.add(up.id);
      place.push({ segment: open, was: alike.get(u.id) });
    } else open = undefined;
    if (u.kind === 'heading') heading = u.id;
    if (same.has(u.id)) close(placeOf(same.get(u.id)));
  }
  close(Infinity);
  const byPlace = (a, b) => placeOf(a) - placeOf(b);
  return out.map(({ units, context, replaces }) => ({
    units, context: [...context].filter((id) => !units.includes(id)).sort(byPlace), replaces: replaces.sort(byPlace),
  }));
}
