import { createHash } from 'node:crypto';
import { splitUnits } from '../ledger/units.js';
import { isUnanswered } from '../checks/summary.js';
import { alignUnits, segments } from './align.js';
import { notesIn, wordsIn } from './assemble.js';
import { carryLedger, carryVerdicts, settle } from './carry.js';
import { citedBefore, follow } from './waits.js';

// As the ledger splits a source, and as readSnapshot decodes one: only the second leaves out a byte order mark.
const unitsOf = (bytes) => splitUnits(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
const textOf = (bytes) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);

// All that follows from a new version of one member's source, before any passage is ingested again. It reads and writes
// nothing, and the same input always gives the same plan.
//
// snapshot: what readSnapshot gives. bytes: the new source. verdicts: the namespace's. misses: what openMisses gives.
// isWithdrawn: as carryVerdicts takes it.
// Returns:
// - alignment: of the old units and the new ones, settled;
// - segments: [{ units, context, replaces, cited, words }], the passages to ask about. cited is citedBefore's. words has
//   what a person said was wrong there: [{ unit, was, claim, words }]. was is the old unit, and unit the new one, if its words are still there;
// - units: the new ledger's, where each unit in a segment is unexamined;
// - store, remove: the Verdicts to store, in this order, and the names of those to remove. An answer can add to what a
//   carried Verdict judged. So call carryVerdicts again with the finished new version and this alignment, use what it
//   gives, and keep the words in its open;
// - gone: [{ unit, claims, words }], the old units that aren't matched, each with the claims that went with it. One with
//   the same words as a unit in a segment is here too, because its claims go.
export function planUpdate({ snapshot, member, bytes, verdicts = [], misses = [], isWithdrawn }) {
  const m = snapshot.members.find((x) => x.ref.name === member);
  if (!m) throw new Error(`the corpus has no member ${member}`);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const newUnits = unitsOf(bytes);
  const oldUnits = unitsOf(m.bytes);
  const found = alignUnits(oldUnits, newUnits);
  if (sha256 === m.sha256) return { alignment: found, segments: [], units: m.ledger.units, store: [], remove: [], gone: [] };

  const source = textOf(bytes);
  const said = misses.filter((x) => x.member === member).map((x) => ({ unit: x.unit, words: x.reason }));
  // A passage that no model has answered for is asked about again, though it is as it was, with what its gap has of a person's
  // words. Those are no reason to ask about what cites it. A person's newer words are.
  const waiting = m.ledger.units.filter(isUnanswered);
  const noted = waiting.flatMap((u) => notesIn(u.reason).map(wordsIn).filter((w) => w !== undefined).map((words) => ({ unit: u.id, words })));
  const ask = waiting.map((u) => u.id);
  const heldBefore = new Set(m.ledger.units.flatMap((u) => u.claims ?? []));
  const [was, now] = [oldUnits, newUnits].map((xs) => new Map(xs.map((u) => [u.id, u])));
  const followed = (alignment, runs) => follow({ alignment, segments: runs }, was, now).after;
  const carryWith = (alignment, judged) => {
    const after = followed(alignment, segments(alignment, newUnits));
    const units = carryLedger(m.ledger, alignment, newUnits, { after, statements: snapshot.statements.filter((x) => x.member === member) });
    const held = new Set(units.flatMap((u) => u.claims ?? []));
    const next = {
      ...snapshot,
      members: snapshot.members.map((x) => (x === m ? { ...m, source, bytes, sha256, ledger: { ...m.ledger, units } } : x)),
      statements: snapshot.statements.filter((x) => x.member !== member || held.has(x.claim) || !heldBefore.has(x.claim)),
    };
    return { units, ...carryVerdicts(snapshot, next, judged, alignment, { isWithdrawn }) };
  };

  // A person's failing Verdict that can't be carried reopens its unit, which can stop another from being carried.
  const byPerson = verdicts.filter((v) => v?.spec?.eval?.judgedBy === 'person');
  const reopen = new Set(said.map((x) => x.unit));
  let alignment;
  for (let before = -1; before !== reopen.size;) {
    before = reopen.size;
    alignment = settle(m.ledger, found, newUnits, { reopen, ask });
    for (const { unit } of carryWith(alignment, byPerson).open) reopen.add(unit);
  }
  const { units, store, remove, open } = carryWith(alignment, verdicts);
  said.push(...noted, ...open);

  const newId = new Map([...alignment.alike].map(([n, o]) => [o, n]));
  const byId = new Map(m.ledger.units.map((u) => [u.id, u]));
  const runs = segments(alignment, newUnits);
  const after = followed(alignment, runs);
  return {
    alignment,
    segments: runs.map((g) => ({
      ...g,
      cited: citedBefore(m.ledger, g, after),
      words: g.replaces.flatMap((was) => said.filter((x) => x.unit === was).map(({ unit, ...rest }) => ({ ...(newId.has(unit) && { unit: newId.get(unit) }), was, ...rest }))),
    })),
    units, store, remove,
    gone: alignment.gone.map((unit) => {
      const words = said.filter((x) => x.unit === unit).map((x) => x.words);
      return { unit, claims: [...(byId.get(unit)?.claims ?? [])], ...(words.length && { words }) };
    }),
  };
}
