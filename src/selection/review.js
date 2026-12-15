import { isDeepStrictEqual } from 'node:util';
import { disputes } from '../evaluation/disputes.js';
import { timeKey } from '../review/corpus.js';
import { historyOf } from '../trial/history.js';
import { readFile, readJson } from '../trial/storage.js';
import { dependencies } from './dependencies.js';
import { publishEvent } from './event.js';
import { loadView, subset } from './evidence.js';
import { authority } from './policy.js';
import { issue, position, replay } from './replay.js';
import { allowed } from './state.js';

async function open({ review, index }) {
  return loadView(await historyOf(readFile(review)), index);
}

async function write(operation, options) {
  const view = await open(options);
  const event = await issue(view, operation, readJson(options.input));
  publishEvent(event, { ...options, paths: view.paths });
  const { action, digest, request: { id, policy } } = event.record;
  return { id, action, digest, policy: policy ?? id };
}

export const define = options => write('define', options);
export const register = options => write('register', options);
export const decide = options => write('decide', options);

function choice(snapshot, state, { record, finding }) {
  const { action, digest, request, result, target } = record;
  const { id, actor, at } = request;
  const then = result.authority ?? { status: 'within', reasons: [] };
  const right = ['retain', 'revise'].includes(action) ? 'close' : action;
  const now = action === 'define' ? then :
    authority(snapshot, state.policy, { actor, action: right, at: snapshot.history.cutoff.at });
  if (state.withdrawal && action !== 'define') {
    now.status = 'outside';
    now.reasons.push('withdrawn');
  }
  return {
    id, actor, at, pos: finding.pos, action, target, digest, request, authority: { then, now },
    before: result.before ?? null, after: result.after ?? null,
  };
}

function investigations(rounds, current, budget) {
  const gaps = [], targets = [...current.holds];
  if (budget.reasons.length) targets.push({ stage: 'budget', reasons: budget.reasons });
  for (const { id, qualification, benefit } of rounds) {
    for (const [stage, gate] of [['qualification', qualification], ['benefit', benefit]]) {
      if (!gate) continue;
      if (gate.reasons.length) gaps.push({ id, stage, reasons: gate.reasons });
      for (const row of gate.rows) {
        if (!row.reasons.length && !['loss', 'both-missed', 'unresolved'].includes(row.result)) continue;
        targets.push({
          id, stage, family: row.family, result: row.result, reasons: row.reasons, dependencies: row.dependencies,
        });
      }
    }
  }
  return { gaps, investigations: targets };
}

// Keep the follow-up evidence visible without changing the closed qualification
// sample or treating every diagnostic observation as a veto on reliance.
function forecastEvidence({ forecasts, protectedUses }, ids) {
  function readings(rows) {
    for (const { record } of rows ?? []) ids.add(record.id);
  }
  for (const consumer of forecasts.consumers) {
    ids.add(consumer.start.commission);
    for (const id of consumer.dependencies) ids.add(id);
  }
  for (const forecast of [...forecasts.predictions, ...forecasts.retrospective]) {
    for (const id of forecast.dependencies) ids.add(id);
    for (const input of forecast.unknownInputs) ids.add(input.trial);
    for (const use of forecast.uses) {
      readings(use.typeEvidence);
      readings(use.condition?.rows);
      readings(use.outcome.rows);
    }
  }
  for (const use of protectedUses) {
    readings(use.condition?.rows);
    for (const test of use.tests) readings(test.rows);
  }
}

function report(view, { events, state, checks, current }) {
  const { snapshot } = view;
  const { policy, head, incumbent, descriptor, adoptions, retirements, withdrawal, open } = state;
  const { at, id } = snapshot.history.entries.at(-1);
  const history = [];
  let replacement = null;
  for (const event of events.values()) {
    const { scope, request } = event.record;
    if (scope !== policy.key) continue;
    if (request.replaces?.policy === policy.id) replacement = request.id;
    if (request.id === policy.id || request.policy === policy.id) history.push(choice(snapshot, state, event));
  }
  const status = withdrawal || replacement || timeKey(at) >= timeKey(policy.until) ? 'ended' :
    timeKey(at) < timeKey(policy.from) ? 'pending' : 'active';
  const ids = new Set(history.map(row => row.id));
  const rounds = state.rounds.map(comparison => {
    const { qualification, benefit, incidents } = checks.rounds.get(comparison.id);
    for (const stage of [qualification, benefit, incidents]) {
      for (const id of stage?.dependencies ?? []) ids.add(id);
    }
    forecastEvidence(qualification, ids);
    return { id: comparison.id, comparison, qualification, benefit, incidents };
  });
  const evidence = dependencies(snapshot, ids);
  const challenges = disputes(snapshot).records;
  const relevant = new Set(evidence.ids);
  const records = challenges.filter(row => relevant.has(row.target));
  const mandates = challenges.filter(row => snapshot.mandates.decisions.has(row.target));
  const delegates = [...policy.appointments.map(row => row.actor), snapshot.history.header.panel];
  const actions = delegates.map(actor => {
    const choices = allowed(view, state, checks, actor);
    // Once a successor exists, even the panel cannot append a withdrawal
    // against an earlier head. Keep the historical reasons alongside it.
    if (replacement) for (const choice of choices) {
      choice.eligible = false;
      choice.reasons.push('superseded-policy');
    }
    return { actor, actions: choices };
  });
  return {
    format: 'chthonios-selection-report/1', scope: policy.scope, policy, status, replacement,
    cutoff: { ...snapshot.prefix, id, at }, head, history, budget: checks.budget, open: status === 'ended' ? null : open?.id ?? null,
    incumbent, descriptor, adoptions, retirements, withdrawal, rounds, dependencies: evidence.ids,
    disputes: records, mandateDisputes: mandates, reliance: current, actions,
    ...investigations(rounds, current, checks.budget),
  };
}

// Keep stable addresses even if a new case, dispute or attachment changes
// report ordering. Group repeated pairs by family without discarding rows.
function rows(view, report) {
  const index = new Map();
  function add(section, id, value, family = null, reasons = null) {
    index.set(JSON.stringify([section, id, family]), { section, id, family, value, reasons });
  }
  for (const name of ['status', 'replacement', 'cutoff', 'head', 'budget', 'reliance', 'actions']) {
    add(name, report.policy.id, report[name]);
  }
  for (const row of report.history) add('event', row.id, row);
  for (const row of view.bindings) if (row.kind !== 'event') add('binding', row.id, row);
  for (const id of report.dependencies) add('evidence', id, view.snapshot.history.byId.get(id));
  for (const dispute of [...report.disputes, ...report.mandateDisputes]) {
    add('dispute', dispute.id, dispute);
    for (const event of dispute.events) add('dispute-event', event.id, event);
  }
  for (const { id, qualification, benefit, incidents } of report.rounds) {
    for (const [stage, gate] of [['qualification', qualification], ['benefit', benefit]]) {
      if (!gate) continue;
      const { status, reasons, counts, boundary, dependencies, actors } = gate;
      add(stage, id, { status, reasons, counts, boundary, dependencies, actors });
      const groups = new Map();
      for (const row of gate.rows) {
        if (!groups.has(row.family)) groups.set(row.family, []);
        groups.get(row.family).push(row);
      }
      for (const [family, group] of groups) add(stage, id, group, family);
    }
    add('controls', id, qualification.controls);
    add('freshness', id, qualification.freshness);
    const { forecasts, protectedUses, benchmark } = qualification;
    const families = new Map(benchmark.slots.map(row => [row.trial, row.family]));
    for (const row of [...forecasts.predictions, ...forecasts.retrospective]) {
      const reasons = row.uses.flatMap(use => [use.verdict, ...use.reasons, ...use.typeReasons]);
      add('forecast', row.finding, row, families.get(row.producer), [...row.reasons, ...reasons]);
    }
    for (const use of protectedUses) {
      const reasons = use.breach ? ['protected-breach'] : use.adverse ? ['unresolved-adverse-outcome'] : [];
      add('protected-use', use.trial, use, families.get(use.producer), reasons);
    }
    for (const use of benefit?.laterUses ?? []) add('later-use', use.trial, use);
    for (const use of incidents?.uses ?? []) {
      for (const report of use.reports) add('incident', report, use);
    }
  }
  return index;
}

function changes(before, after) {
  const changes = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const { section, id, family } = after.get(key) ?? before.get(key);
    const old = before.get(key)?.value ?? null, value = after.get(key)?.value ?? null;
    if (isDeepStrictEqual(old, value)) continue;
    const reasons = after.get(key)?.reasons ?? value?.reasons ?? value?.holds?.flatMap(row => row.reasons) ??
      (Array.isArray(value) ? value.flatMap(row => row.reasons ?? []) : []);
    changes.push({ section, id, family, old, new: value,
      reasons: reasons.length ? [...new Set(reasons)] : [old === null ? 'added' : 'changed'] });
  }
  return changes;
}

export async function review(options) {
  const { policy, from } = options;
  const view = await open(options);
  const selected = view.events.get(policy)?.record;
  if (selected?.action !== 'define') throw new Error('Expected a policy event ID');
  const latest = await replay(view, selected.scope, policy);
  const current = report(view, latest);
  if (from === undefined) return current;

  const event = latest.events.get(from);
  if (event?.record.request.policy !== policy || event.record.action === 'register') {
    throw new Error('Expected a decision for the selected policy');
  }
  const { record, finding, next } = event;
  // Compare against the state immediately after the issued decision. Both
  // sides already passed replay. No later binding enters the original view.
  const earlier = await subset({ ...view, events: latest.events }, next.prefix,
    [...record.bindings, { kind: 'event', id: from, digest: record.digest }]);
  const original = report(earlier, position(earlier, selected.scope, policy));
  return { issued: { record, finding }, current, changes: changes(rows(earlier, original), rows(view, current)) };
}
