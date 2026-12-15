import { timeKey } from '../review/corpus.js';
import { budget } from './budget.js';
import { contributions } from './contribution.js';
import { dependencies } from './dependencies.js';
import { familyGate } from './families.js';
import { matchUses } from './uses.js';

function attempts(view, policy) {
  const rounds = new Map();
  for (const { record } of view.events.values()) {
    if (record.action === 'register') rounds.set(record.request.id, { ...record.result });
    if (record.action === 'trial') rounds.get(record.request.round).pilot = record.result.pilot;
  }
  return budget(view.snapshot, policy, rounds.values());
}

function compare(pair, uses, reasons) {
  if (reasons.size) return 'unresolved';
  const left = uses.incumbent.outcome.status === 'met';
  const right = uses.challenger.outcome.status === 'met';
  if (left === right) return left ? 'tie' : 'both-missed';
  if (pair.incumbent.sha256 === pair.challenger.sha256) {
    reasons.add('different-results-on-identical-bytes');
    return 'unresolved';
  }
  return right ? 'win' : 'loss';
}

export function benefit(view, policy, round, pilot) {
  const { snapshot } = view;
  const close = timeKey(pilot.closesAt);
  const closing = snapshot.history.entries.find(entry => timeKey(entry.at) >= close);
  const boundary = closing ? { id: closing.id, pos: closing.pos, at: closing.at } : null;
  const actors = new Set(), later = new Map();
  const rows = pilot.cases.map(item => {
    const pair = contributions(view, policy, round, pilot, item);
    const uses = matchUses(view, policy, pilot, item, pair);
    const evidence = dependencies(snapshot, [...pair.dependencies, ...uses.dependencies]);
    const reasons = new Set([...pair.reasons, ...uses.reasons]);
    const result = compare(pair, uses, reasons);
    for (const actor of [...pair.actors, ...uses.actors]) actors.add(actor);
    for (const use of uses.laterUses) {
      const { sides, ...session } = use;
      if (!later.has(use.trial)) later.set(use.trial, { ...session, links: [] });
      later.get(use.trial).links.push({ family: item.family, sides });
    }
    return {
      caseId: item.id, family: item.family, result, contributions: pair,
      incumbent: uses.incumbent, challenger: uses.challenger, extra: uses.extra,
      reasons: [...reasons], dependencies: evidence.ids, disputes: evidence.disputes,
    };
  });
  const capacity = attempts(view, policy);
  const required = dependencies(snapshot, [policy.id, round.id, pilot.id, ...rows.flatMap(row => row.dependencies)]);
  const reasons = [...capacity.reasons];
  // A different delegate cannot adopt on decisive measurements or cited
  // facts supplied by the opener after the trial was authorised.
  const opener = view.events.get(pilot.id).record.request.actor;
  if (actors.has(opener)) reasons.push('dependent-actor');
  if (required.disputes.length) reasons.push('disputed-dependency');
  if (new Set(rows.map(row => row.family)).size !== rows.length) reasons.push('repeated-operational-family');
  const { operationalFamilies: minimum, operationalWins: wins } = policy.minimum;
  const gate = familyGate(rows, { minimum, wins, closed: !!boundary, reasons });
  const laterUses = [...later.values()].sort((a, b) => a.pos - b.pos);
  return {
    ...gate, actors: [...actors], dependencies: required.ids, disputes: required.disputes,
    boundary, budget: capacity, laterUses,
  };
}
