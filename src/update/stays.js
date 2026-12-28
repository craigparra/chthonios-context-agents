import { isType, key, refs } from '../checks/snapshot.js';
import { ACCEPT } from '../checks/verdict.js';
import { verdictName } from '../checks/work.js';
import { STRUCTURE } from '../ledger/ledger.js';
import { above, unitsIn } from './brief.js';
import { insertedBetween, lastJudged } from './carry.js';
import { nodesOf } from './views.js';
import { follow, stoodBefore, waitingIn } from './waits.js';

// What an answer can't take away. A passage can be asked about though its own words are the same, because something that it
// depends on changed. When its claims had passed, and the answer has a gap, a skip or a refused claim there, the earlier
// claims stay, and none of the answer's are taken. They cite what they cited, as it is now, and a judge reads them again.
// Nothing here reads or writes.

const isLink = (p) => p?.namespace === 'eval' && (p.name === 'supports' || p.name === 'refutes');

// The passages asked about whose words are the same, each with the claims that stood on it, when one of them passed when
// it was last judged and neither a gap nor refuting evidence held them back. raw: the namespace's Statements as the
// Chthonios server has them.
// Returns, by the new unit's ID, { at, was, claims, holders, said, idle }:
// - at is the unit of the present ledger that they come from, and was the one that held them, by its ID in its own version;
// - claims: [{ id, cites, links, scored, passed, waited, on }]. cites has IDs of the present version. links are a person's, as waits.js
//   has them, and scored all that the claim's Statements had when it last stood. on is how many passages hold it;
// - holders: the keys of those whose views the passed claims are;
// - said: whether a person said that something is wrong there;
// - idle: whether it holds no claim, and is there for those that cite it, as a lead-in is.
export function earlierIn({ old, member, plan, bytes, verdicts = [], raw = [] }) {
  const m = old.members.find((x) => x.ref.name === member);
  const same = Buffer.compare(Buffer.from(bytes), Buffer.from(m.bytes)) === 0;
  const [before, now] = [unitsIn(m.bytes), unitsIn(bytes)];
  const { like } = follow(plan, before, now);
  const judged = lastJudged(old, member, verdicts);
  const byId = new Map(m.ledger.units.map((u) => [u.id, u]));
  const waited = waitingIn(m.ledger.units);
  const statements = new Map();
  for (const x of old.statements) if (x.member === member) statements.set(x.claim, [...(statements.get(x.claim) ?? []), x]);
  const linksTo = new Map();
  for (const { metadata: { name }, spec } of raw) if (isLink(spec?.predicate)) for (const t of refs(spec.object)) linksTo.set(t.name, [...(linksTo.get(t.name) ?? []), { name, spec }]);
  const faults = verdicts.filter((v) => {
    const e = v?.spec?.eval;
    return e?.judgedBy === 'person' && e.answer !== ACCEPT[e.question] && e.sourceDigest === m.sha256 && v.metadata.name === verdictName(e.question, member, e.claim ?? e.unit);
  }).map((v) => v.spec.eval);

  const out = new Map();
  const on = new Map();
  for (const g of plan.segments) {
    for (const w of stoodBefore(m.ledger, (id) => before.get(id).text, g, same, now)) {
      const claims = (w.claims ?? []).map((c) => {
        const own = statements.get(c.id) ?? [];
        if (waited.has(c.id)) return { ...c, own, waited: true };
        const recorded = byId.get(w.at).stays?.passed?.includes(c.id);
        return { ...c, own, scored: own.flatMap((x) => linksTo.get(x.name) ?? []), passed: own.length > 0 && (judged.get(c.id) ?? (recorded || own.every((x) => isType(x.predicate)))) };
      });
      for (const c of claims) on.set(c.id, (on.get(c.id) ?? 0) + 1);
      const units = g.units.filter((id) => now.get(id).text === w.text);
      const to = units.find((id) => id === like(w.at)) ?? units[0];
      const { state } = byId.get(w.at);
      const idle = !claims.length && (state === 'claimed' || !!w.idle);
      const held = state === 'gap' && !claims.every((c) => waited.has(c.id));
      if (to === undefined || out.has(to) || held || !(idle || claims.some((c) => c.passed))) continue;
      if (claims.some((c) => [...(c.links ?? []), ...(c.scored ?? [])].some((l) => l.spec.predicate.name === 'refutes'))) continue;
      out.set(to, {
        at: w.at, was: w.unit, idle, claims: claims.map(({ own: _o, ...c }) => c),
        holders: new Set(claims.filter((c) => c.passed).flatMap((c) => nodesOf(c.own, old.namespace)).flatMap((n) => [...n.holders.keys()])),
        said: g.words.some((x) => x.unit === to || x.was === w.at) || faults.some((e) => (e.claim === undefined ? e.unit === w.at : claims.some((c) => c.id === e.claim))),
      });
    }
  }
  for (const e of out.values()) for (const c of e.claims) c.on = on.get(c.id);
  return out;
}

// Whether the claims that passed on a passage were the view of a holder. A judge has then accepted how it names them.
export const holderAccepted = (earlier, namespace) => (unit, holder) => {
  const e = earlier.get(unit);
  return !!e && !e.said && e.holders.has(key(holder, namespace).toLowerCase());
};

// Which claims stay in spite of the answers. read: readParts' result. Returns { read, stays }. read has none of what the answers say of
// those passages. stays has, by unit, { claims: [{ id, cites, links, waited }], reason }. cites is in the new version's IDs, and
// links are those to put back if the claim waited. A claim goes when something it cites is gone, or when it is of
// another passage too that doesn't stay.
export function staying({ old, member, plan, bytes, earlier, read }) {
  const m = old.members.find((x) => x.ref.name === member);
  const [before, now] = [unitsIn(m.bytes), unitsIn(bytes)];
  const { like, after } = follow(plan, before, now);
  const between = insertedBetween(m.ledger, plan.alignment.alike, [...now.values()]);
  const asked = new Map(); // what the answer said, by unit
  plan.segments.forEach((g, i) => {
    if (read[i].unanswered) return;
    for (const [what, list] of [['', read[i].gaps], ['skipped: ', read[i].skipped]]) {
      for (const { unit, reason } of list) if (earlier.has(unit) && !earlier.get(unit).said && !asked.has(unit)) asked.set(unit, what + reason);
    }
  });
  // A lead-in or a header is only what is above the passage, whatever stands in its place.
  const cited = (was, unit, at) => {
    const u = before.get(was);
    if (!STRUCTURE.has(u?.kind) && u?.kind !== 'lead-in') return after(was);
    const one = like(was);
    if (one) return [one];
    return before.has(at) && above(before, before.get(at)).some((x) => x.id === was) ? above(now, now.get(unit)).map((x) => x.id) : [];
  };
  const stays = new Map();
  for (const [unit, reason] of asked) {
    const e = earlier.get(unit);
    if (e.idle) continue;
    const claims = e.claims.flatMap((c) => {
      const each = c.cites.map((was) => cited(was, unit, e.at));
      if (each.some((x) => !x.length)) return [];
      const cites = new Set([...each.flat(), ...above(now, now.get(unit)).map((x) => x.id), ...(between.get(e.at) ?? [])]);
      cites.delete(unit);
      return [{ ...c, cites: [...cites], links: [...new Map([...(c.links ?? []), ...(c.scored ?? [])].map((l) => [l.name, l])).values()] }];
    });
    stays.set(unit, { claims, reason });
  }
  for (let size = -1; size !== stays.size;) {
    size = stays.size;
    const on = new Map();
    for (const { claims } of stays.values()) for (const c of claims) on.set(c.id, (on.get(c.id) ?? 0) + 1);
    for (const [unit, e] of stays) {
      e.claims = e.claims.filter((c) => on.get(c.id) === c.on);
      if (!e.claims.some((c) => c.passed)) stays.delete(unit);
    }
  }
  const needed = new Set([...stays.values()].flatMap((e) => e.claims.flatMap((c) => c.cites)));
  for (const [unit, reason] of asked) if (earlier.get(unit).idle && needed.has(unit)) stays.set(unit, { claims: [], reason });
  return {
    stays,
    read: read.map((r) => {
      const rest = (xs) => xs.filter((x) => !stays.has(x.unit));
      const claims = rest(r.claims);
      if (claims.length === r.claims.length && !r.gaps.some((x) => stays.has(x.unit)) && !r.skipped.some((x) => stays.has(x.unit))) return r;
      const used = new Set(claims.flatMap((c) => c.statements.flatMap((x) => [x.subject, x.object])).filter((t) => t?.name && t.namespace === old.namespace).map((t) => t.name));
      return { ...r, claims, gaps: rest(r.gaps), skipped: rest(r.skipped), things: r.things.filter((t) => used.has(t.name)) };
    }),
  };
}
