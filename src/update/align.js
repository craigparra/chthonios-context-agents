import { STRUCTURE } from '../ledger/ledger.js';

// Matches the units of a new version of a source to the old version's. An ID holds the unit's place, so an insertion
// renumbers every unit after it. A unit is matched by its kind, its text and its order instead. Both lists of units come
// from splitUnits, because a ledger holds no text.

const SEGMENT = 12;
const MATCH = 2 ** 26;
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

// { same: Map<new ID, old ID>, changed: new IDs, gone: old IDs }, each in the order of its source. A unit whose parent isn't
// matched to its old parent has changed, because its lead-in or table header is part of what it says. A structure unit
// is matched too. One that isn't is never in changed, because nobody is asked about it, but its old one is in gone.
export function alignUnits(oldUnits, newUnits) {
  const keyOf = (u) => `${u.kind}\0${u.text}`;
  const same = new Map();
  for (const [i, j] of commonPairs(oldUnits.map(keyOf), newUnits.map(keyOf))) {
    const [o, n] = [oldUnits[i], newUnits[j]];
    if (n.parent ? same.get(n.parent) === o.parent : !o.parent) same.set(n.id, o.id);
  }
  return alignment(same, oldUnits, newUnits);
}

export function alignment(same, oldUnits, newUnits) {
  const kept = new Set(same.values());
  return {
    same,
    changed: newUnits.filter((u) => !same.has(u.id) && !STRUCTURE.has(u.kind)).map((u) => u.id),
    gone: oldUnits.filter((u) => !kept.has(u.id)).map((u) => u.id),
  };
}

const placeOf = (id) => Number(/^u(\d+)-/.exec(id)[1]);

// Each run of changed units, cut into segments of at most 12: [{ units, context, replaces }]. context is the lead-ins
// and table headers above its units and the heading before them, without its own units. replaces is the old units that
// went from the same place, between the same two matched units. When several segments share a place, each old unit is
// given to one of them, in order.
export function segments({ same, changed, gone }, newUnits) {
  const isChanged = new Set(changed);
  const byId = new Map(newUnits.map((u) => [u.id, u]));
  const out = [];
  let place = { units: [], from: 0 }; // the changed units between two matched ones, each with its segment
  const close = (to) => {
    const old = gone.filter((id) => placeOf(id) > place.from && placeOf(id) < to);
    if (place.units.length) old.forEach((id, k) => place.units[Math.floor((k * place.units.length) / old.length)].replaces.push(id));
  };
  let open;
  let heading;
  for (const u of newUnits) {
    if (isChanged.has(u.id)) {
      if (!open || open.units.length === SEGMENT) {
        open = { units: [], context: new Set(heading ? [heading] : []), replaces: [] };
        out.push(open);
      }
      open.units.push(u.id);
      for (let up = byId.get(u.parent); up; up = byId.get(up.parent)) open.context.add(up.id);
      place.units.push(open);
      continue;
    }
    open = undefined;
    if (u.kind === 'heading') heading = u.id;
    if (same.has(u.id)) {
      const at = placeOf(same.get(u.id));
      close(at);
      place = { units: [], from: at };
    }
  }
  close(Infinity);
  return out.map(({ units, context, replaces }) => ({
    units, context: [...context].filter((id) => !units.includes(id)).sort((a, b) => placeOf(a) - placeOf(b)), replaces,
  }));
}
