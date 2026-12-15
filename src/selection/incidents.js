import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { disputes } from '../evaluation/disputes.js';
import { observationTrial } from '../review/corpus.js';
import { methodDigests } from '../scorecard/finding.js';
import { checkedInputs } from '../trial/bindings.js';
import { dependencies } from './dependencies.js';
import { text } from './protocol.js';
import { observeUse } from './uses.js';

const prefix = 'selection/1/';
const linkSchema = z.strictObject({ producer: text, decision: text.nullable(), circumstance: text });
const citations = record => [...(record.supports ?? []), ...(record.refutes ?? [])];

function linkFor(account) {
  const end = account.indexOf('\n');
  if (!account.startsWith(prefix) || end < 0 || !account.slice(end + 1).trim()) return null;
  const first = account.slice(prefix.length, end);
  try {
    const raw = JSON.parse(first);
    const parsed = linkSchema.safeParse(raw);
    return parsed.success && JSON.stringify(raw) === first ? parsed.data : null;
  } catch {
    return null;
  }
}

function reportFor({ history }, policy, adoption, record, use, challenges) {
  const { goal, requested } = policy.consumer;
  const { trial, circumstances, actor, unit, value, source } = record;
  const link = linkFor(circumstances);
  const reasons = [];
  if (!link || (link.decision === null) !== (policy.scope.role === 'work')) reasons.push('invalid-account');
  else if (link.circumstance !== policy.scope.circumstance) reasons.push('outside-circumstance');
  if (!trial || history.byId.get(trial).pos <= adoption.finding.pos) reasons.push('outside-monitoring');
  if (record.goal !== goal || !isDeepStrictEqual(source, { trial, output: requested })) reasons.push('wrong-source');
  if (unit !== 'use' || !['adverse', 'favourable'].includes(value)) reasons.push('invalid-incident');
  if (history.participants.get(actor).type !== 'agent' || use.exclusions.includes(actor)) reasons.push('excluded-observer');
  const applicable = !reasons.length;
  const evidence = citations(record).filter(id => use.outcome.rows.some(row =>
    row.record.id === id && ['pass', 'fail'].includes(row.decision)));
  if (!evidence.length) reasons.push('missing-outcome-link');
  const disputes = challenges.filter(row => row.target === record.id);
  const discredited = disputes.some(row => row.status === 'upheld');
  if (discredited) reasons.push('discredited-attribution');
  return {
    record, link, applicable, eligible: !reasons.length, appointed: actor === adoption.record.result.monitoring.observer,
    evidence, challenges: disputes.map(row => row.id), discredited, reasons,
  };
}

// Compare the actual reported configuration and ordered shared bindings. The
// preceding case files can vary on subsequent commissions.
function workMethod(execution, identity) {
  const { request } = execution.receipt;
  const { instructions, settings, runtimeSeeds, inputs } = identity;
  const seed = execution.result.settings.seed;
  const expected = runtimeSeeds ? { ...settings, seed } : settings;
  return (!runtimeSeeds || runtimeSeeds.includes(seed)) &&
    isDeepStrictEqual(execution.result.settings, expected) &&
    isDeepStrictEqual(request.instructions, instructions) &&
    isDeepStrictEqual(request.inputs.slice(request.inputs.length - inputs.length), inputs);
}

// A recommendation must be derived from the actual earlier decision. Merely
// finding the same reusable advice bytes among the inputs proves nothing.
function adviceMethod(view, policy, identity, producer, decision, output, use, reasons) {
  const { byId, entries } = view.snapshot.history;
  const { trial } = output.ref;
  const record = byId.get(decision);
  if (!record || record.pos <= producer.finish.pos || record.pos > use.receipt.prefix.pos) {
    reasons.push('missing-prior-decision');
    return null;
  }
  let matches, accept;
  if (identity.role === 'card') {
    const assessment = view.batch.applications.find(row => row.finding.id === decision)?.assessment;
    const digest = assessment?.card.digest;
    const first = entries.find(row => row.kind === 'finding' && row.target === trial &&
      methodDigests(row.method)?.card === digest);
    if (!assessment || first?.id !== decision || assessment.execution?.digest !== view.batch.runs.get(trial).digest ||
        !['met', 'missed'].includes(assessment.summary) || assessment.overlaps.author) {
      reasons.push('unverified-assessment');
      return null;
    }
    matches = identity.digest === digest;
    accept = assessment.summary === 'met';
  } else {
    const votes = entries.filter(row => row.pos <= use.receipt.prefix.pos &&
      row.kind === 'observation' && row.actor === record.actor &&
      row.measure === 'judgement/' + identity.rubricDigest && observationTrial(row, byId) === trial);
    const facts = citations(record).map(id => byId.get(id));
    const sources = [output, ...producer.receipt.request.inputs];
    const excluded = [view.snapshot.history.header.panel, producer.start.actor, use.start.actor];
    if (votes[0]?.id !== decision || record.unit !== identity.unit || typeof record.value !== 'boolean' ||
        record.goal !== policy.scope.goal || !isDeepStrictEqual(record.source, output.ref) ||
        record.circumstances.startsWith('evaluation/1/') || votes.some(row => row.value !== record.value) || !facts.length ||
        facts.some(fact => observationTrial(fact, byId) !== trial || fact.pos <= producer.finish.pos ||
          excluded.includes(fact.actor) || fact.measure.startsWith('judgement/') ||
          !sources.some(input => isDeepStrictEqual(input.ref, fact.source)))) {
      reasons.push('unverified-vote');
      return null;
    }
    matches = record.actor === identity.actor && (record.persona ?? null) === identity.persona;
    accept = record.value === policy.target;
  }
  if ([producer.start.actor, use.start.actor, view.snapshot.history.header.panel].includes(record.actor) ||
      dependencies(view.snapshot, citations(record)).actors.includes(record.actor) ||
      view.snapshot.history.participants.get(record.actor).type !== 'agent') {
    reasons.push('dependent-decision');
    return null;
  }
  return { matches, recommendation: accept ? 'accept' : 'investigate' };
}

function limits(policy, executions, reasons) {
  const rows = [];
  for (const { result } of executions) {
    for (const ceiling of policy.ceilings) {
      const { measure, unit, source, maximum } = ceiling;
      const matches = (result.measurements ?? []).filter(row =>
        row.measure === measure && row.unit === unit && row.source === source);
      const status = matches.length !== 1 ? 'unknown' : matches[0].value > maximum ? 'exceeded' : 'within';
      if (status !== 'within') reasons.push(status === 'unknown' ? 'unverified-ceiling' : 'ceiling-exceeded');
      rows.push({ trial: result.trial, ceiling, matches, status });
    }
  }
  return rows;
}

function attribution(view, policy, adoption, trial, link) {
  const { snapshot, batch } = view;
  const { after: { descriptor }, pilot } = adoption.record.result;
  const use = batch.runs.get(trial)?.execution;
  const inputs = use && checkedInputs(use, batch.hashes);
  // A mistaken account might name the challenger even though the retained
  // input came from its predecessor. Keep both IDs and check the actual work.
  const origin = inputs?.[0]?.ref?.trial ?? link.producer;
  const run = batch.runs.get(origin);
  const producer = run?.execution;
  const reasons = [];
  const ids = [origin, trial];
  if (link.decision) ids.push(link.decision);
  for (const execution of [producer, use]) {
    if (!execution) {
      reasons.push('missing-execution');
      continue;
    }
    ids.push(execution.start.commission, execution.finish.id);
    if (execution.gaps.length || execution.authority.status !== 'within' || execution.finish.result !== 'success') {
      reasons.push('unverified-execution');
    }
  }
  const evidence = dependencies(snapshot, ids);
  if (evidence.disputes.length) reasons.push('disputed-attribution');
  const result = {
    ...link, producer: origin, status: 'unresolved', recommendation: null, ceilings: [], reasons,
    execution: run?.digest ?? null, dependencies: evidence.ids,
  };
  if (!use || !producer) return result;
  const work = descriptor.role === 'work';
  const terms = use.receipt.check.commission;
  const outputName = work ? policy.expectation.output : producer.receipt.check.commission.requested;
  const output = producer.outputs.find(row => row.ref.output === outputName);
  if (!output || !isDeepStrictEqual(inputs?.[0], output) || inputs.length !== (work ? 1 : 2)) {
    reasons.push('unverified-handover');
    return result;
  }
  let matches;
  if (work) matches = workMethod(producer, descriptor);
  else {
    const decision = adviceMethod(view, policy, descriptor, producer, link.decision, output, use, reasons);
    if (!decision) return result;
    const fixed = view.events.get(pilot).record.result.pilot.cases[0].consumers[0].advice;
    result.recommendation = decision.recommendation;
    if (!isDeepStrictEqual(use.receipt.request.inputs[1], fixed[decision.recommendation])) {
      reasons.push('wrong-recommendation');
    }
    matches = decision.matches;
  }
  if (reasons.every(reason => reason === 'disputed-attribution')) {
    if (producer.receipt.check.commission.goal !== policy.scope.goal ||
        terms.task !== policy.consumer.task || terms.requested !== policy.consumer.requested) {
      if (!reasons.length) result.status = 'outside';
      reasons.push('outside-scope');
    } else if (!matches) {
      if (!reasons.length) result.status = 'different';
      reasons.push('different-method');
    } else result.status = reasons.length ? 'disputed' : 'matched';
  }
  result.ceilings = limits(policy, [producer, use], reasons);
  return result;
}

function exclusions(view, adoption, trial) {
  const { snapshot: { history, trials }, batch, events } = view;
  const event = events.get(adoption.record.result.pilot);
  const actors = new Set([history.header.panel, adoption.finding.actor,
    event.finding.actor, events.get(event.record.request.round).finding.actor]);
  const start = history.byId.get(trial);
  if (!start) return actors;
  actors.add(start.actor);
  const producers = new Set(trials.get(trial)?.inputs?.map(ref => ref.trial).filter(Boolean));
  for (const producer of producers) actors.add(trials.get(producer).actor);
  const decisions = [];
  for (const { assessment, finding } of batch.applications) {
    if (finding.pos >= start.pos || !producers.has(finding.target)) continue;
    actors.add(assessment.card.definition.author);
    decisions.push(finding.id);
  }
  const { rubricDigest } = adoption.record.result.after.descriptor;
  if (rubricDigest) {
    for (const row of history.entries) {
      if (row.pos >= start.pos) break;
      if (row.kind === 'observation' && row.measure === 'judgement/' + rubricDigest &&
          producers.has(observationTrial(row, history.byId))) decisions.push(row.id);
    }
  }
  for (const actor of dependencies(view.snapshot, decisions).actors) actors.add(actor);
  return actors;
}

// A later challenge or contrary reading can make a previously established
// breach uncertain. Retain the hold while that evidence is unresolved.
function unresolvedBreach(use, link) {
  if (!['matched', 'disputed'].includes(link.status)) return false;
  if (use.applicability && !use.applicability.rows.some(row => row.decision === 'pass')) return false;
  const operational = use.provenance.evidence.some(row => row.record.value === 'operational' &&
    row.reasons.every(reason => reason === 'disputed-provenance'));
  const failed = reading => reading.rows.some(row => row.decision === 'fail');
  return operational && (failed(use.outcome) || use.safeguards.some(failed) ||
    link.ceilings.some(row => row.status === 'exceeded'));
}

function investigate(view, policy, adoption, trial, records, challenges) {
  const { snapshot } = view;
  const excluded = exclusions(view, adoption, trial);
  const use = observeUse(view, policy, { trial }, excluded, { afterPos: adoption.finding.pos });
  const accounts = records.map(row => reportFor(snapshot, policy, adoption, row, use, challenges));
  const reports = accounts.map(row => row.record.id);
  const reasons = new Set(use.reasons);
  const scope = !use.applicability || use.applicability.status === 'met' && use.applicability.undisputed === 'met';
  const outside = use.applicability?.status === 'missed' && use.applicability.undisputed === 'missed' &&
    !use.reasons.includes('unresolved-applicability');
  const breaches = [];
  if (use.outcome.undisputed === 'missed') breaches.push('missed-outcome');
  if (use.safeguards.some(row => row.undisputed === 'missed')) breaches.push('failed-safeguard');
  const held = [];
  for (const account of accounts) {
    if (!account.applicable) continue;
    const link = attribution(view, policy, adoption, trial, account.link);
    account.attribution = link;
    if (link.producer !== account.link.producer) {
      account.reasons.push('different-producer');
      account.eligible = false;
    }
    for (const reason of link.reasons) reasons.add(reason);
    if (outside || ['outside', 'different'].includes(link.status)) continue;
    // The report and the underlying readings are separate evidence. Even a
    // successful challenge to the reporter cannot annul a verified failure.
    if (link.status === 'matched' && scope && use.type === 'operational') {
      const violations = [...breaches];
      if (link.ceilings.some(row => row.status === 'exceeded')) violations.push('ceiling-exceeded');
      if (violations.length) {
        for (const reason of violations) reasons.add(reason);
        held.push(account.record.id);
        continue;
      }
      if (!use.reasons.length && !link.reasons.length && use.outcome.status === 'met') {
        reasons.add('compliant');
        continue;
      }
    }
    if (unresolvedBreach(use, link)) {
      held.push(account.record.id);
      reasons.add('unresolved-breach');
    } else if (!account.discredited && account.record.value === 'adverse') {
      held.push(account.record.id);
      reasons.add('unresolved-adverse');
    }
  }
  const ids = [...use.dependencies, ...reports, ...accounts.flatMap(row => row.attribution?.dependencies ?? [])];
  const evidence = dependencies(snapshot, ids);
  const relevant = challenges.filter(row => evidence.ids.includes(row.target) || use.disputes.includes(row.id));
  const dependenciesForUse = dependencies(snapshot, [...ids, ...relevant.flatMap(row =>
    [row.id, ...row.events.map(event => event.id)])]);
  return {
    ...use, reports, accounts, challenges: relevant, held, dependencies: dependenciesForUse.ids, reasons: [...reasons],
  };
}

export function incidents(view, policy, adoption) {
  const { snapshot } = view;
  const groups = new Map();
  for (const record of snapshot.history.entries) {
    if (record.kind !== 'observation' || record.subject !== adoption.finding.id ||
        record.measure !== 'selection/1/incident') continue;
    const key = record.trial ?? null;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }
  const challenges = disputes(snapshot).records;
  const uses = [...groups].map(([trial, records]) => investigate(view, policy, adoption, trial, records, challenges));
  const holds = uses.filter(row => row.held.length).map(({ trial, reasons, held }) => ({ trial, reasons, reports: held }));
  const evidence = dependencies(snapshot, uses.flatMap(row => row.dependencies));
  return { uses, holds, dependencies: evidence.ids };
}
