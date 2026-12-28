import { UNANSWERED } from '../checks/summary.js';
import { segments } from './align.js';
import { notesIn, wordsIn } from './assemble.js';
import { citedBefore, stillWaits } from './waits.js';

const unanswered = (u) => u.state === 'gap' && !!u.reason?.startsWith(UNANSWERED);

// The units of a member that no model has answered for, because their part failed.
export const unansweredIn = (m) => m.ledger.units.filter(unanswered).map((u) => u.id);

// The plan that asks about those units again, in the form that planUpdate gives. The source is the same, so nothing goes
// and every Verdict stays. words has what a person said, where the gap holds it.
export function planAgain({ snapshot, member }) {
  const { ledger } = snapshot.members.find((x) => x.ref.name === member);
  const { units } = ledger;
  const asked = new Set(units.filter(unanswered).map((u) => u.id));
  const reasonOf = new Map(units.map((u) => [u.id, u.reason]));
  const others = units.filter((u) => !asked.has(u.id));
  const alignment = { same: new Map(others.map((u) => [u.id, u.id])), changed: [...asked], gone: [], alike: new Map(units.map((u) => [u.id, u.id])) };
  return {
    alignment,
    segments: segments(alignment, units).map((g) => ({
      ...g, cited: citedBefore(ledger, g, (id) => [id], true), words: g.units.flatMap((unit) => notesIn(reasonOf.get(unit)).map(wordsIn).filter((w) => w !== undefined).map((words) => ({ unit, was: unit, words }))),
    })),
    units: units.map((u) => {
      const { reason, waits: _w, links: _l, lost: _o, stays, ...rest } = u; // an earlier toolkit wrote lost
      const waits = stillWaits(u);
      return { ...rest, ...(asked.has(u.id) ? { state: 'unexamined' } : reason !== undefined && { reason }), ...(waits && { waits }), ...(stays && !asked.has(u.id) && { stays }) };
    }),
    store: [], remove: [], gone: [],
  };
}
