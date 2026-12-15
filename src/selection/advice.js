import { isDeepStrictEqual } from 'node:util';
import { sha256 } from '../kit/version.js';
import { observationTrial, timeKey } from '../review/corpus.js';
import { methodDigests } from '../scorecard/finding.js';
import { measureOf } from '../scorecard/protocol.js';
import { checkedInputs } from '../trial/bindings.js';
import { jsonBytes } from '../trial/storage.js';
import { dependencies, independence } from './dependencies.js';

const citations = record => [...(record.supports ?? []), ...(record.refutes ?? [])];
const beforeClose = (record, pilot) => timeKey(record.at) < timeKey(pilot.closesAt);

function firstCard({ snapshot, batch }, trial, digest) {
  // Choose from the accepted history first. An omitted attachment cannot
  // promote a second assessment of the same answer to the primary reading.
  const finding = snapshot.history.entries.find(entry => entry.kind === 'finding' &&
    entry.target === trial && methodDigests(entry.method)?.card === digest);
  const assessment = finding && batch.applications.find(row => row.finding.id === finding.id)?.assessment;
  return { finding, assessment };
}

function checkPrefix(view, item, common, side, assessment, reasons) {
  const { evidence, issue } = assessment;
  if (common.slot.side !== 'common' || side === item.first) {
    if (!isDeepStrictEqual(evidence, issue)) reasons.push('retrospective-assessment');
    return;
  }
  const { finding, assessment: first } = firstCard(view, common.slot.trial, common.round[item.first].digest);
  if (!first || !isDeepStrictEqual(first.evidence, evidence) || !assessment.retrospective ||
      issue.pos !== finding.pos || issue.length !== first.issue.length + jsonBytes(finding).length) {
    reasons.push('different-card-evidence');
  }
}

function cardReading(view, policy, item, common, decision, reasons) {
  const { slot, execution, round } = common;
  const { side } = decision;
  const digest = policy.cardDigest ?? round[side].digest;
  const { finding, assessment } = firstCard(view, slot.trial, digest);
  if (!assessment) reasons.push(finding ? 'unverified-assessment' : 'missing-assessment');
  const required = assessment?.criteria.filter(criterion => criterion.required) ?? [];
  if (assessment) {
    if (!execution.run || assessment.execution?.digest !== execution.run.digest) reasons.push('unbound-assessment');
    checkPrefix(view, item, common, side, assessment, reasons);
    if (assessment.overlaps.author) reasons.push('assessor-authored-card');
    // A comparative card recommends investigation on a verified miss even
    // when another requirement is contested. Work must pass every check.
    const work = policy.scope.role === 'work';
    if (!work && !['met', 'missed'].includes(assessment.summary)) reasons.push('unresolved-summary');
    for (const criterion of required) {
      if (work && !['met', 'missed'].includes(criterion.status)) reasons.push('unresolved-criterion');
      for (const { record, decision } of criterion.rows) {
        if (decision === 'gap') reasons.push('incomplete-criterion');
        if (record.kind === 'observation' && decision !== 'excluded' && !slot.facts.includes(record.id)) {
          reasons.push('unscheduled-evidence');
        }
      }
    }
  }
  const summary = assessment?.summary ?? null;
  return {
    record: finding, author: assessment?.card.definition.author, cutoff: assessment?.evidence.pos,
    accept: summary === 'met' ? true : summary === 'missed' ? false : null,
    details: {
      card: digest, summary, issue: assessment?.issue ?? null, evidence: assessment?.evidence ?? null,
      retrospective: assessment?.retrospective ?? null, prediction: assessment?.prediction ?? null,
      criteria: required.map(({ key, status }) => ({ key, status })),
    },
  };
}

function judgeReading({ snapshot }, policy, item, common, decision, reasons) {
  const { byId, entries } = snapshot.history;
  const { slot, round, pilot } = common;
  const judge = round[decision.side];
  const measure = 'judgement/' + judge.rubricDigest;
  const returns = entries.filter(entry => entry.kind === 'observation' && entry.actor === judge.actor &&
    entry.measure === measure && observationTrial(entry, byId) === slot.trial && beforeClose(entry, pilot));
  const record = byId.get(decision.id);
  const vote = record?.kind === 'observation' ? record : null;
  const value = typeof vote?.value === 'boolean' ? vote.value : null;
  if (!vote) reasons.push('missing-vote');
  else {
    if (vote.actor !== judge.actor || (vote.persona ?? null) !== judge.persona ||
        vote.unit !== judge.unit || vote.measure !== measure || value === null ||
        observationTrial(vote, byId) !== slot.trial || vote.goal !== policy.scope.goal ||
        !isDeepStrictEqual(vote.source, { trial: slot.trial, output: slot.output.name })) reasons.push('wrong-vote');
    if (returns[0]?.id !== vote.id) reasons.push('not-first-vote');
    if (returns.some(other => other.value !== value)) reasons.push('conflicting-vote');
    const peer = item.decisions.find(row => row.side !== decision.side);
    const account = vote.circumstances.trim();
    if (peer.actor === vote.actor || account.startsWith('evaluation/1/') ||
        account === byId.get(peer.id)?.circumstances?.trim()) reasons.push('invalid-judge-session');
    if (!citations(vote).length || citations(vote).some(id => !slot.facts.includes(id))) reasons.push('wrong-citation');
  }
  return {
    record, cutoff: vote ? vote.pos - 1 : null, accept: value === null ? null : value === policy.target,
    details: { value, target: policy.target, votes: returns.map(row => row.id) },
  };
}

function checkFacts(view, policy, item, common, cutoff, authors, reasons) {
  const { slot, execution, round, pilot } = common;
  const { byId, header } = view.snapshot.history;
  const rubrics = view.audits.get(round.auditId).materials.design.rubrics;
  const sources = [...slot.inputs.map(row => row.ref), ...execution.outputs.map(row => row.ref)];
  for (const id of slot.facts) {
    const fact = byId.get(id);
    if (fact?.kind !== 'observation') {
      reasons.push('missing-fact');
      continue;
    }
    if (!execution.finish || fact.pos <= execution.finish.pos || fact.pos > cutoff || !beforeClose(fact, pilot)) {
      reasons.push('fact-outside-window');
    }
    if (fact.goal !== policy.scope.goal || observationTrial(fact, byId) !== slot.trial ||
        !sources.some(ref => isDeepStrictEqual(ref, fact.source)) || fact.circumstances.startsWith('evaluation/1/')) {
      reasons.push('wrong-fact');
    }
    const cited = citations(fact);
    if (cited.some(id => !slot.facts.includes(id) || byId.get(id).measure?.startsWith('judgement/'))) {
      reasons.push('wrong-citation');
    }
    if (fact.measure.startsWith('judgement/')) {
      const rubric = rubrics.find(row => row.measure === fact.measure && row.unit === fact.unit);
      if (policy.scope.role === 'judge' || !cited.length || authors.includes(fact.actor) ||
          !rubric?.judges.some(row => row.actor === fact.actor && row.persona === fact.persona)) {
        reasons.push('uncontrolled-judge');
      }
    } else if (fact.actor !== item.checker || [header.panel, slot.actor].includes(fact.actor) ||
        /^(evaluation\/1\/reference|(evaluation\/1\/)?score)(\/|$)/.test(fact.measure)) {
      reasons.push('invalid-fact');
    }
  }
}

// Retain the promised bindings even before the recipient has attempted the
// work. A supplied execution also discloses extra offers and actual use.
function handover({ batch }, consumer, execution, recommendation, reasons) {
  const [answer] = consumer.inputs;
  const output = execution.outputs.find(row => isDeepStrictEqual(row.ref, answer.ref));
  const inputs = output ? [{ ...answer, sha256: output.sha256 }] : [];
  if (!output) reasons.push('missing-answer');
  const advice = recommendation && consumer.advice[recommendation];
  if (advice) {
    if (advice.path !== 'advice.txt' || advice.sha256 !== sha256(Buffer.from(recommendation + '\n'))) {
      reasons.push('invalid-advice-binding');
    }
    inputs.push(advice);
  }
  const run = batch.runs.get(consumer.trial)?.execution;
  if (run && (!isDeepStrictEqual(run.receipt.request.inputs, inputs) ||
      !isDeepStrictEqual(checkedInputs(run, batch.hashes), inputs.map(({ ref, sha256 }) => ({ ref, sha256 }))))) {
    reasons.push('wrong-handover');
  }
  return { inputs, sha256: consumer.advice ? advice?.sha256 ?? null : output?.sha256 ?? null };
}

export function adviceFor(view, policy, item, common, side) {
  const { slot, execution, pilot, round } = common;
  const { snapshot } = view;
  const decision = item.decisions.find(row => row.side === side);
  const consumer = item.consumers.find(row => row.side === side);
  const reasons = [...execution.reasons];
  const judge = policy.scope.role === 'judge';
  const read = judge ? judgeReading : cardReading;
  const { record, details, cutoff, accept, author } = read(view, policy, item, common, decision, reasons);
  if (record) {
    if (decision.id !== record.id || record.actor !== decision.actor) reasons.push('wrong-decision');
    if (!execution.finish || record.pos <= execution.finish.pos || !beforeClose(record, pilot)) {
      reasons.push('decision-outside-window');
    }
  }
  const { cards } = view.audits.get(round.auditId).materials;
  const authors = cards.filter(card => {
    if (judge) {
      const measure = 'judgement/' + policy.scope.rubricDigest;
      return card.definition.criteria.some(({ test }) => measureOf(test) === measure);
    }
    return [policy.cardDigest, round.incumbent.digest, round.challenger.digest].includes(card.digest);
  }).map(card => card.definition.author);
  if (author) authors.push(author);
  checkFacts(view, policy, item, common, cutoff, authors, reasons);
  const excluded = [slot.actor, consumer.actor, item.checker, ...authors];
  reasons.push(...independence(snapshot, decision.actor, excluded, slot.facts));
  const ids = [...execution.dependencies, ...slot.facts, decision.id, ...(details.votes ?? [])];
  if (record) ids.push(record.id);
  const evidence = dependencies(snapshot, ids);
  if (evidence.disputes.length) reasons.push('disputed-contribution');
  const recommendation = policy.scope.role === 'work' || accept === null ? null : accept ? 'accept' : 'investigate';
  const bindings = handover(view, consumer, execution, recommendation, reasons);
  // The commissioning actor is not automatically a performer or evaluator.
  const contributors = evidence.ids.filter(id => id !== slot.commission).map(id => snapshot.history.byId.get(id).actor);
  return {
    trial: slot.trial, execution: execution.run?.digest ?? null, measurements: execution.measurements,
    reserved: decision.id, decision: record?.id ?? null, pos: record?.pos ?? null, ...details, recommendation,
    ...bindings, status: reasons.length ? 'unresolved' : 'resolved',
    actors: [...new Set([slot.actor, item.checker, decision.actor, ...authors, ...contributors])],
    dependencies: evidence.ids, disputes: evidence.disputes, reasons: [...new Set(reasons)],
  };
}
