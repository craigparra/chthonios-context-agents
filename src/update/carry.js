import { isCurrent, verdictName } from '../checks/work.js';
import { clean } from '../checks/workspace.js';
import { writeClaim, writePassages, writeUnit } from '../checks/write.js';
import { STRUCTURE } from '../ledger/ledger.js';
import { alignment as alignmentOf } from './align.js';

// Carries over what a new version of a source leaves unchanged: the ledger's units with their claims, and the Verdicts.
// It reads and writes nothing.

// What the ledger's citations add to an alignment. A claim stands only while its unit and every unit it cites are
// matched. When one isn't, all the claims of its unit go, and the unit counts as changed. That passes on to the claims
// that cite it. A unit that is claimed only because such claims cite it, as a lead-in is, has then nothing that says
// what it says, so it counts as changed too. Returns the alignment, and the claims that go.
function settled(oldLedger, { same }, newUnits) {
  const { units } = oldLedger;
  const known = new Set(units.map((u) => u.id));
  const matched = new Set([...same.values()].filter((id) => known.has(id)));
  const lost = new Set();
  for (let before; before !== matched.size + lost.size * (units.length + 1);) {
    before = matched.size + lost.size * (units.length + 1);
    for (const u of units) {
      const { claims = [], citedBy = [] } = u;
      const idle = !claims.length && citedBy.length && citedBy.every((c) => lost.has(c)) && ['claimed', 'captured'].includes(u.state);
      if (claims.some((c) => lost.has(c)) || idle) matched.delete(u.id);
      if (!matched.has(u.id)) for (const c of [...claims, ...citedBy]) lost.add(c);
    }
  }
  return { alignment: alignmentOf(new Map([...same].filter(([, id]) => matched.has(id))), units, newUnits), lost };
}

// The alignment to plan the work from. alignUnits sees only the text, so this one can have more in changed. Settling it
// again changes nothing.
export const settle = (oldLedger, alignment, newUnits) => settled(oldLedger, alignment, newUnits).alignment;

// The new ledger's units. A matched one keeps its state, claims, citations and reason, without the citations of claims
// that went. A changed one is unexamined until it has an answer.
export function carryLedger(oldLedger, alignment, newUnits) {
  const { alignment: { same }, lost } = settled(oldLedger, alignment, newUnits);
  const byId = new Map(oldLedger.units.map((u) => [u.id, u]));
  return newUnits.map(({ id, kind, range, lines, parent }) => {
    const old = byId.get(same.get(id));
    const citedBy = old?.citedBy?.filter((c) => !lost.has(c));
    return {
      id, kind, range, lines, parent, state: old?.state ?? (STRUCTURE.has(kind) ? 'structure' : 'unexamined'),
      ...(old?.claims && { claims: [...old.claims] }),
      ...(citedBy?.length && { citedBy }),
      ...(old?.reason && { reason: old.reason }),
    };
  });
}

// The one member whose source differs between the two snapshots, as each has it.
function updated(snapshot, nextSnapshot) {
  const pairs = snapshot.members.map((m) => [m, nextSnapshot.members.find((n) => n.ref.name === m.ref.name)]).filter(([m, n]) => n && n.sha256 !== m.sha256);
  if (pairs.length > 1) throw new Error('an update changes one member at a time');
  return pairs[0];
}

// The Verdicts to store for the new version, and the names of those to remove. alignment is of the member whose source
// changed. A Verdict is carried when it is current for the old version, and its Statements and the passages its judge
// saw are the same but for unit IDs and line numbers. As in isCurrent, a changed label or background doesn't stop it.
// Store them in the order given: a Verdict comes before the one that takes its old name. A name is removed when the new
// version has no such claim or unit. Any other Verdict that isn't carried is stale, and the check replaces it.
export function carryVerdicts(snapshot, nextSnapshot, verdicts, alignment) {
  const [old, next] = updated(snapshot, nextSnapshot) ?? [];
  if (!old) return { store: [], remove: [] };
  const member = old.ref.name;
  const newId = new Map([...alignment.same].map(([n, o]) => [o, n]));
  const nextUnits = new Map(next.ledger.units.map((u) => [u.id, u]));
  // Names an old unit as the new version does.
  const place = (u) => {
    const now = nextUnits.get(newId.get(u.id));
    return now ? `${now.id}, lines ${now.lines[0]}-${now.lines[1]}` : 'gone';
  };
  const write = (s, { claim, unit }) => (claim !== undefined ? writeClaim(s, member, claim) : writeUnit(s, member, unit));

  const carry = (v) => {
    const { claim, unit, question, judgedText } = v.spec.eval;
    const at = claim !== undefined ? { claim } : { unit };
    const to = claim !== undefined ? { claim } : { unit: newId.get(unit) };
    const seen = writePassages(snapshot, member, at);
    if (!seen || !isCurrent(v, write(snapshot, at))) return undefined;
    // Eval's own test of the passages is stricter than isCurrent's.
    if (judgedText && judgedText !== seen && !judgedText.startsWith(`${seen}Claim `)) return undefined;
    if (writePassages(snapshot, member, at, place) !== writePassages(nextSnapshot, member, to)) return undefined;
    const written = write(nextSnapshot, to);
    const { metadata, ...rest } = clean(v);
    const carried = {
      ...rest,
      metadata: { ...metadata, name: verdictName(question, member, claim ?? to.unit) },
      spec: { ...v.spec, eval: { ...v.spec.eval, ...to, sourceDigest: next.sha256, ...(judgedText && { judgedText: written.text }) } },
    };
    return isCurrent(carried, written) ? carried : undefined;
  };

  const claims = new Set([...next.ledger.units.flatMap((u) => u.claims ?? []), ...nextSnapshot.statements.filter((x) => x.member === member).map((x) => x.claim)]);
  const own = verdicts.filter((v) => {
    const e = v?.spec?.eval;
    return e && v.metadata?.name === verdictName(e.question, member, e.claim ?? e.unit);
  });
  const carried = new Map(own.map((v) => [v.metadata.name, carry(v)]).filter(([, v]) => v)); // by the old name
  const store = new Set();
  const add = (v) => {
    const holder = carried.get(v.metadata.name);
    if (holder && holder !== v && !store.has(holder)) add(holder);
    store.add(v);
  };
  for (const v of carried.values()) add(v);
  const remove = own.filter(({ spec: { eval: e } }) => !(e.claim !== undefined ? claims.has(e.claim) : nextUnits.has(e.unit))).map((v) => v.metadata.name);
  return { store: [...store], remove };
}
