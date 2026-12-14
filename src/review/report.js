import { authority } from './authority.js';
import { challenges } from './challenges.js';
import { observationTrial } from './corpus.js';
import { producers, work } from './work.js';

// Only exact parent links extend responsibility. A revision can replace a
// member of the branch without bringing its new branch into this review.
function select({ entries, byId }, goals, trials, revision) {
  const branch = new Set([revision]);
  const latest = new Map();
  const ids = new Set([revision]);
  const claims = [];
  const consumers = new Set();
  for (const entry of entries) {
    const { id, kind, goal, increment, parent } = entry;
    if (branch.has(parent)) branch.add(id);
    // An ineffective replacement can omit revises. Show the attempt against
    // the then-effective revision without adding its work to the branch.
    if (goals.has(id)) latest.set(entry.key, id);
    else if (entry.key && branch.has(latest.get(entry.key))) ids.add(id);
    if (branch.has(id) || branch.has(goal) || branch.has(increment)) {
      ids.add(id);
      if (kind === 'claim') claims.push(entry);
    }
    if (kind === 'start') {
      // An input always refers to an earlier trial. Only actual use can
      // carry exposure forward, including through intermediate trials.
      const trial = trials.get(id);
      if (trial.goal === revision || trial.inputs?.some(input => consumers.has(input.trial))) {
        consumers.add(id);
      }
      if (branch.has(trial.goal) || consumers.has(id)) ids.add(id);
    }
    if (kind === 'observation' && consumers.has(observationTrial(entry, byId))) ids.add(id);
  }
  return { ids, claims, consumers };
}

// Trace the reasons behind each selected record, including later annotations
// and changes of authority. Following a reference does not select every other
// trial, observation or claim about the referenced goal.
function trace({ entries, byId, header, participants }, ids, decisions) {
  const related = new Map();
  const lastAttempt = new Map();
  function link(from, to) {
    if (!from || !to) return;
    if (!related.has(from)) related.set(from, []);
    related.get(from).push(to);
  }

  for (const entry of entries) {
    const { id, target, challenge, revises, remedies } = entry;
    for (const ref of [entry.goal, entry.increment, entry.parent, entry.grant, entry.commission,
      entry.trial, entry.subject, target, challenge, revises, remedies,
      ...(entry.supports ?? []), ...(entry.refutes ?? [])]) link(id, ref);
    for (const input of entry.inputs ?? entry.permitted ?? []) link(id, input.trial ?? input.source);
    if (entry.source) link(id, entry.source.trial ?? entry.source.source);

    link(target, id);
    link(challenge, id);
    link(revises, id);
    if (decisions.has(id)) link(remedies, id);
    if (entry.kind === 'finish') link(entry.trial, id);
    // Earlier attempts by the recipient account for the remaining allowance.
    if (entry.kind === 'start' && byId.get(entry.commission).recipient === entry.actor) {
      link(id, lastAttempt.get(entry.commission));
      lastAttempt.set(entry.commission, id);
    }
  }

  const people = new Set([header.panel]);
  // Set iteration visits newly added dependencies once, even in cycles.
  for (const id of ids) {
    for (const ref of related.get(id) ?? []) ids.add(ref);
    const entry = byId.get(id);
    if (!entry) continue; // A declaration in the source list.
    people.add(entry.actor);
    if (entry.recipient) people.add(entry.recipient);
    if (entry.owner) people.add(entry.owner);
  }
  for (const id of people) {
    const { reviewer } = participants.get(id);
    if (reviewer) people.add(reviewer);
  }
  return people;
}

function observation(entry, trial, trials) {
  const projected = { ...entry };
  if (entry.denominator === 0) projected.rate = null;
  if (trial) {
    projected.trial = trial;
    const { outputs, unknown } = producers(trials, trial);
    projected.producers = outputs.map(input => ({ ...input, goal: trials.get(input.trial).goal }));
    projected.unknown = unknown;
  }
  return projected;
}

export function reviewGoal(history, revision) {
  const { header, entries, byId, cutoff } = history;
  const mandates = authority(history);
  const trials = work(history, mandates);
  const challengesById = challenges(history, mandates, trials);
  if (!mandates.goals.has(revision)) throw new Error('Expected an effective goal revision at the cutoff');

  const { ids, claims, consumers } = select(history, mandates.goals, trials, revision);
  const people = trace(history, ids, mandates.decisions);
  const included = entry => ids.has(entry.id);
  const records = entries.filter(included);

  function state(entry) {
    return {
      state: mandates.goals.get(entry.id)?.state ?? 'ineffective',
      requiresJudgement: Boolean(entry.budget || entry.constraints.length),
    };
  }
  const goal = byId.get(revision);
  const ancestors = [];
  for (let parent = byId.get(goal.parent); parent; parent = byId.get(parent.parent)) {
    ancestors.push({ ...parent, ...state(parent) });
  }

  const decisions = [];
  const direct = [];
  const downstream = [];
  const findings = [];
  const disputes = [];
  for (const entry of records) {
    const decision = mandates.decisions.get(entry.id);
    if (decision) {
      decisions.push(entry.kind === 'directive' || entry.kind === 'goal'
        ? { ...decision, ...state(entry) } : decision);
    }
    if (entry.kind === 'observation') {
      const trial = observationTrial(entry, byId);
      if (entry.goal === revision) direct.push(observation(entry, trial, trials));
      else if (consumers.has(trial)) downstream.push(observation(entry, trial, trials));
    }
    if (entry.kind === 'finding') findings.push(entry);
    if (entry.kind === 'challenge') disputes.push({ ...entry, ...challengesById.get(entry.id) });
  }

  return {
    corpus: header.corpus, cutoff, goal: { ...goal, ...state(goal) }, ancestors: ancestors.reverse(),
    participants: header.participants.filter(person => people.has(person.id)),
    decisions, claims, trials: [...trials.values()].filter(included), direct, downstream, findings, disputes,
    openQuestions: disputes.filter(dispute => dispute.status === 'open'),
    records: [...header.sources.filter(included), ...records],
  };
}
