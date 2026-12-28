import { isType, strings } from '../checks/snapshot.js';
import { ACCEPT } from '../checks/verdict.js';
import { isCurrent, verdictName } from '../checks/work.js';
import { clean } from '../checks/workspace.js';
import { passagesIn } from '../checks/write.js';
import { STRUCTURE } from '../ledger/ledger.js';
import { alignment as alignmentOf } from './align.js';
import { movedTo, waitingIn } from './waits.js';

// Carries over what a new version of a source leaves unchanged: the ledger's units with their claims, and the Verdicts.
// It reads and writes nothing. planUpdate in plan.js calls these in the right order.

const PASSED_OVER = new Set(['skipped', 'gap']);
const CLAIMED = new Set(['claimed', 'captured']);
const UNIT_ID = /(?<![\p{L}\p{N}_-])u\d+-[0-9a-f]{4}(?![\p{L}\p{N}_-])/gu;

// Whether a text has an ID as a whole word: "s1-c1" isn't in "s1-c10".
function names(text, id) {
  const part = (c) => c !== undefined && /[\p{L}\p{N}_-]/u.test(c);
  for (let at = text.indexOf(id); id && at >= 0; at = text.indexOf(id, at + 1)) if (!part(text[at - 1]) && !part(text[at + id.length])) return true;
  return false;
}

// The place of the last heading before each unit, by the unit's ID. -1 is none.
function sectionsOf(units) {
  let last = -1;
  return new Map(units.map((u, i) => {
    const at = last;
    if (u.kind === 'heading') last = i;
    return [u.id, at];
  }));
}

// The old units that the new version's text alone reopens: a skipped one under another heading than before, because its
// reason was about that section, and one whose claim cites a unit with something new between the two, in one section of
// either version, because its "it" may now be something else. A unit's own lead-ins and table header don't count: it is
// under them whatever stands between.
// Each has the new units that stand between.
function movedGround(units, alike, newUnits) {
  const [before, after] = [sectionsOf(units), sectionsOf(newUnits)];
  const newOf = new Map([...alike].map(([n, o]) => [o, n]));
  const at = new Map(newUnits.map((u, i) => [u.id, i]));
  const holders = new Map();
  for (const u of units) for (const c of u.claims ?? []) holders.set(c, [...(holders.get(c) ?? []), u]);
  const byId = new Map(units.map((u) => [u.id, u]));
  const isUnder = (u, id) => { for (let up = u; up; up = byId.get(up.parent)) if (up.parent === id) return true; return false; };
  const out = new Map();
  for (const u of units) {
    const n = newOf.get(u.id);
    if (n === undefined) continue;
    const [was, now] = [units[before.get(u.id)]?.id, newUnits[after.get(n)]?.id];
    const moved = now === undefined ? was !== undefined : was === undefined || alike.get(now) !== was;
    if (u.state === 'skipped' && moved && !out.has(u.id)) out.set(u.id, new Set());
    for (const h of (u.citedBy ?? []).flatMap((c) => holders.get(c) ?? [])) {
      const m = newOf.get(h.id);
      if (m === undefined || isUnder(h, u.id) || (before.get(h.id) !== before.get(u.id) && after.get(m) !== after.get(n))) continue;
      const [from, to] = [at.get(n), at.get(m)].sort((a, b) => a - b);
      const added = newUnits.slice(from + 1, to).filter((x) => !alike.has(x.id));
      if (added.length) out.set(h.id, new Set([...(out.get(h.id) ?? []), ...added.map((x) => x.id)]));
    }
  }
  return out;
}

// By old unit, the new passages that stand between it and one that its claims cite, in one section.
export const insertedBetween = (ledger, alike, newUnits) => movedGround(ledger.units, alike, newUnits);

// The new headings and table headers with other words than before, where the old one in their place had something to lose.
function renamed(units, alike, newUnits, holds) {
  const out = [];
  const place = new Map(units.map((u, i) => [u.id, i]));
  let from = 0;
  let fresh = [];
  const close = (to) => {
    if (fresh.length && units.slice(from, to).some((u) => STRUCTURE.has(u.kind) && holds(u))) out.push(...fresh);
    fresh = [];
    from = to + 1;
  };
  for (const u of newUnits) {
    if (alike.has(u.id)) close(place.get(alike.get(u.id)) ?? from - 1);
    else if (STRUCTURE.has(u.kind)) fresh.push(u.id);
  }
  close(units.length);
  return out;
}

// What the ledger adds to an alignment. These matched units count as changed too, and all their claims go:
// - one that the ledger doesn't have, that nobody examined, or that is in reopen (old IDs);
// - one that movedGround finds;
// - one with a claim that cites a unit that isn't matched;
// - one that is claimed only because claims that went cite it, as a lead-in is;
// - a skipped or gap one whose reason names a claim that went or a unit that isn't matched.
// Each can cause another. A heading or table header is in changed only if it had a claim, was skipped or a gap, or is in
// reopen.
// What nothing records can't be found: a pronoun with no citation, or a reason that names neither a claim nor a unit.
//
// ask has the old IDs of units that wait for an answer. One that nothing above counts as changed is asked about, and that is
// all: its words are the same, so the claims that cite it stay. These are in the alignment's waits, as in same, and not in same.
function settled(oldLedger, { same: matching, changed, alike, waits: asking = new Map() }, newUnits, { reopen = [], ask = [] } = {}) {
  const { units } = oldLedger;
  const same = new Map([...matching, ...asking]);
  const waiting = new Set([...ask, ...asking.values()]);
  const again = new Set(reopen);
  const known = new Set(units.map((u) => u.id));
  const drop = new Set([...again, ...movedGround(units, alike, newUnits).keys(), ...units.filter((u) => u.state === 'unexamined').map((u) => u.id)]);
  const matched = new Set([...same.values()].filter((id) => known.has(id) && !drop.has(id)));
  const lost = new Set();
  const claimIds = [...new Set(units.flatMap((u) => u.claims ?? []))];
  const named = new Map(units.filter((u) => PASSED_OVER.has(u.state) && u.reason).map((u) => (
    [u.id, { claims: claimIds.filter((c) => names(u.reason, c)), units: (u.reason.match(UNIT_ID) ?? []).filter((id) => known.has(id)) }])));
  for (let before; before !== `${matched.size} ${lost.size}`;) {
    before = `${matched.size} ${lost.size}`;
    for (const u of units) {
      const { claims = [], citedBy = [] } = u;
      const idle = !claims.length && citedBy.length && citedBy.every((c) => lost.has(c)) && CLAIMED.has(u.state);
      const reason = named.get(u.id);
      if (idle || claims.some((c) => lost.has(c)) || reason?.claims.some((c) => lost.has(c)) || reason?.units.some((id) => !matched.has(id))) matched.delete(u.id);
      if (!matched.has(u.id)) for (const c of [...claims, ...citedBy]) lost.add(c);
    }
  }
  const waits = new Map([...same].filter(([, id]) => matched.has(id) && waiting.has(id)));
  for (const id of waits.values()) matched.delete(id);
  const byId = new Map(units.map((u) => [u.id, u]));
  const holds = (u) => !!u && (!!u.claims?.length || PASSED_OVER.has(u.state) || u.state === 'unexamined');
  const asked = new Set([...changed, ...renamed(units, alike, newUnits, holds), ...[...alike].filter(([, id]) => !matched.has(id) && (holds(byId.get(id)) || again.has(id))).map(([n]) => n)]);
  const alignment = alignmentOf(new Map([...same].filter(([, id]) => matched.has(id))), alike, units, newUnits, asked);
  return { alignment: { ...alignment, ...(waits.size && { waits }) }, lost };
}

// The alignment to plan the work from. alignUnits sees only the text, so this one can have more in changed. Settling it
// again changes nothing. reopen: the old IDs of other units to ask about again. ask: those of units that wait for an answer.
export const settle = (oldLedger, alignment, newUnits, options) => settled(oldLedger, alignment, newUnits, options).alignment;

// The new ledger's units. A matched one keeps its state, claims, citations and reason, without the citations of claims
// that went, and its reason names units by their new IDs. A changed one is unexamined until it has an answer, and so is one
// that waits, which keeps the citations.
// statements: those of the old version's claims. With them, a lead-in that was claimed by citations alone, beside claims
// that say nothing, becomes the gap that the ledger's own rules make of it. after: follow's. Without it, only a unit with the
// same words is followed.
export function carryLedger(oldLedger, alignment, newUnits, { statements, after } = {}) {
  const { alignment: { same, changed, waits = new Map() }, lost } = settled(oldLedger, alignment, newUnits);
  const byId = new Map(oldLedger.units.map((u) => [u.id, u]));
  const isChanged = new Set(changed);
  const newId = new Map([...same, ...waits].map(([n, o]) => [o, n]));
  const newOf = new Map([...alignment.alike].map(([n, o]) => [o, n]));
  const next = after ?? ((id) => (newOf.has(id) ? [newOf.get(id)] : []));
  const live = statements && new Set(statements.map((x) => x.claim));
  return newUnits.map(({ id, kind, range, lines, parent }) => {
    const old = byId.get(same.get(id));
    const citedBy = (old ?? byId.get(waits.get(id)))?.citedBy?.filter((c) => !lost.has(c));
    let state = old?.state ?? (STRUCTURE.has(kind) && !isChanged.has(id) ? 'structure' : 'unexamined');
    let reason = old?.reason?.replace(UNIT_ID, (u) => newId.get(u) ?? u);
    if (live && CLAIMED.has(state) && old.claims?.length && old.citedBy?.length && !citedBy.length && !old.claims.some((c) => live.has(c))) {
      state = 'gap';
      reason = `rejected: ${old.claims.join(', ')}`;
    }
    const leftOut = movedTo(old?.leftOut ?? [], next);
    // Claims that stayed in an earlier version are still to be judged, and those that had passed count as such until they are.
    const { stays } = old ?? {};
    return {
      id, kind, range, lines, parent, state,
      ...(old?.claims && { claims: [...old.claims] }),
      ...(citedBy?.length && { citedBy }),
      ...(reason && { reason }),
      ...(leftOut.length && { leftOut }),
      ...(stays && { stays: { ...stays, reason: stays.reason.replace(UNIT_ID, (u) => newId.get(u) ?? u), earlier: true } }),
    };
  });
}

// The one member whose source differs between the two snapshots, as each has it.
function updated(snapshot, nextSnapshot) {
  const pairs = snapshot.members.map((m) => [m, nextSnapshot.members.find((n) => n.ref.name === m.ref.name)]).filter(([m, n]) => n && n.sha256 !== m.sha256);
  if (pairs.length > 1) throw new Error('an update changes one member at a time');
  return pairs[0];
}

// What a Verdict on one claim or unit is compared with, for each version of the member.
function judgedIn(s, m) {
  const byClaim = new Map();
  for (const x of s.statements) if (x.member === m.ref.name) byClaim.set(x.claim, [...(byClaim.get(x.claim) ?? []), x]);
  const units = new Map(m.ledger.units.map((u) => [u.id, u]));
  const statements = ({ claim, unit }) => {
    const u = units.get(unit);
    const claims = claim !== undefined ? [claim] : [...new Set([...(u?.claims ?? []), ...(u?.citedBy ?? [])])];
    return claims.flatMap((c) => byClaim.get(c) ?? []);
  };
  // isCurrent wants the written text, but reads only its passages. So a text that is too long to judge is no reason to
  // drop the answer it had. Eval compares the passages exactly, so this does too.
  const holds = (v, item, seen) => {
    const { judgedText } = v.spec.eval;
    const own = statements(item);
    if (seen === undefined || (item.claim !== undefined && own.every((x) => isType(x.predicate)))) return false;
    return isCurrent(v, { text: seen, sourceDigest: m.sha256, statements: own }) && (!judgedText || judgedText === seen || judgedText.startsWith(`${seen}Claim `));
  };
  return { units, byClaim, holds, passages: passagesIn(s, m.ref.name) };
}

// How many claims have a Verdict that still holds, as eval counts them: a text that has grown too long to write out for a
// judge keeps the answer it had.
export function judgedClaims(s, verdicts) {
  const byName = new Map(verdicts.map((v) => [v?.metadata?.name, v]));
  return s.members.reduce((n, m) => {
    const { units, holds, passages } = judgedIn(s, m);
    const claims = new Set([...units.values()].flatMap((u) => u.claims ?? []));
    return n + [...claims].filter((claim) => {
      const v = byName.get(verdictName('faithful', m.ref.name, claim));
      return !!v?.spec?.eval && holds(v, { claim }, passages({ claim }));
    }).length;
  }, 0);
}

// Whether each claim of a member passed when it was last judged, by claim. A Verdict counts though something that the claim
// depends on has changed since, because no newer one says otherwise, but not when the claim's own Statements have. A claim
// without a Verdict isn't here.
export function lastJudged(s, member, verdicts) {
  const { byClaim } = judgedIn(s, s.members.find((x) => x.ref.name === member));
  return new Map(verdicts.flatMap((v) => {
    const { claim, answer, sourceDigest } = v?.spec?.eval ?? {};
    if (claim === undefined || v.metadata?.name !== verdictName('faithful', member, claim)) return [];
    const same = isCurrent({ spec: { eval: { ...v.spec.eval, judgedText: undefined } } }, { text: claim, sourceDigest, statements: byClaim.get(claim) ?? [] });
    return [[claim, same && answer === ACCEPT.faithful]];
  }));
}

// How many units eval counts as captured: those the ledger says are, and the claimed ones that passed a check that still holds.
export function capturedUnits(s, verdicts) {
  const byName = new Map(verdicts.map((v) => [v?.metadata?.name, v]));
  return s.members.reduce((n, m) => {
    const { units, holds, passages } = judgedIn(s, m);
    return n + [...units.values()].filter(({ id: unit, state }) => {
      const v = state === 'claimed' && byName.get(verdictName('complete', m.ref.name, unit));
      return state === 'captured' || (v?.spec?.eval?.answer === ACCEPT.complete && holds(v, { unit }, passages({ unit })));
    }).length;
  }, 0);
}

// The Verdicts to store for the new version, the names of those to remove, and what a person said that is in neither.
// alignment is of the member whose source changed. A Verdict is carried when it is current for the old version, and its
// Statements and the passages its judge saw are the same but for unit IDs and line numbers. As in isCurrent, a changed
// label or background doesn't stop it. Its judgedText takes the new passages, and keeps the lines about claims that its
// judge read. Store them in the order given: a Verdict comes before the one that takes its old name.
//
// A name is removed when the new version has no such claim or unit. The Verdict of a claim that waits is left as it is: when
// the claim is given back, eval must see that it was judged on another version, and not that nobody has checked it. Any other
// Verdict that isn't carried is stale, and the check replaces it. open lists a person's current failing Verdicts that aren't
// carried: [{ unit, claim, words }], with the old unit. Nothing else keeps those words.
//
// isWithdrawn says which Verdicts are a person's faults that they have since corrected. None is carried or in open.
// withdrawn has the names of those on what the new version still has, which are to be removed too: once the source is another,
// nothing tells that they were corrected.
export function carryVerdicts(snapshot, nextSnapshot, verdicts, alignment, { isWithdrawn = () => false } = {}) {
  const [old, next] = updated(snapshot, nextSnapshot) ?? [];
  if (!old) return { store: [], remove: [], withdrawn: [], open: [] };
  const member = old.ref.name;
  const newId = new Map([...alignment.same].map(([n, o]) => [o, n]));
  // A claim can cite a unit that waits. A Verdict on that unit itself isn't carried, so that a person's words on it are shown.
  const named = new Map([...newId, ...[...alignment.waits ?? []].map(([n, o]) => [o, n])]);
  const [was, now] = [judgedIn(snapshot, old), judgedIn(nextSnapshot, next)];
  // Names an old unit as the new version does.
  const place = (u) => {
    const n = now.units.get(named.get(u.id));
    return n ? `${n.id}, lines ${n.lines[0]}-${n.lines[1]}` : 'gone';
  };

  const carry = (v, at, seen) => {
    const { question, judgedText } = v.spec.eval;
    const to = at.claim !== undefined ? at : { unit: newId.get(at.unit) };
    const passages = now.passages(to);
    if (was.passages(at, place) !== passages) return undefined;
    const { metadata, ...rest } = clean(v);
    const carried = {
      ...rest,
      metadata: { ...metadata, name: verdictName(question, member, to.claim ?? to.unit) },
      spec: { ...v.spec, eval: { ...v.spec.eval, ...to, sourceDigest: next.sha256, ...(judgedText && { judgedText: passages + judgedText.slice(seen.length) }) } },
    };
    return now.holds(carried, to, passages) ? carried : undefined;
  };

  const carried = new Map(); // by the old name
  const [remove, withdrawn, open] = [[], [], []];
  const held = new Set(next.ledger.units.flatMap((u) => u.claims ?? []));
  const waiting = waitingIn(next.ledger.units);
  for (const v of verdicts) {
    const e = v?.spec?.eval;
    if (!e || v.metadata?.name !== verdictName(e.question, member, e.claim ?? e.unit)) continue;
    const at = e.claim !== undefined ? { claim: e.claim } : { unit: e.unit };
    if (!(e.claim !== undefined ? held.has(e.claim) || waiting.has(e.claim) || now.byClaim.has(e.claim) : now.units.has(e.unit))) remove.push(v.metadata.name);
    else if (isWithdrawn(v)) withdrawn.push(v.metadata.name);
    if (isWithdrawn(v)) continue;
    const seen = was.passages(at);
    if (!was.holds(v, at, seen)) continue;
    const c = carry(v, at, seen);
    if (c) carried.set(v.metadata.name, c);
    else if (e.judgedBy === 'person' && e.answer !== ACCEPT[e.question]) {
      const units = e.claim !== undefined ? old.ledger.units.filter((u) => u.claims?.includes(e.claim)).map((u) => u.id) : [e.unit];
      open.push(...units.map((unit) => ({ unit, ...(e.claim !== undefined && { claim: e.claim }), words: strings(v.spec.rdfs?.comment)[0] })));
    }
  }
  const store = new Set();
  for (const first of carried.values()) {
    const chain = [];
    for (let v = first; v && !store.has(v) && !chain.includes(v); v = carried.get(v.metadata.name)) chain.push(v);
    for (const v of chain.reverse()) store.add(v);
  }
  return { store: [...store], remove, withdrawn, open };
}
