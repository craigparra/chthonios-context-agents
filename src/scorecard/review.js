import { isDeepStrictEqual } from 'node:util';
import { challenges } from '../review/challenges.js';
import { historyOf } from '../trial/history.js';
import { readFile } from '../trial/storage.js';
import { methodDigests } from './finding.js';
import { follow } from './follow.js';
import { replay } from './replay.js';

const pair = (before, after) => ({ before, after });

function criteriaOf(assessment) {
  return new Map(assessment.criteria.map(({ key, status, rows }, index) => {
    const { test, question, guidance, reason, required } = assessment.card.definition.criteria[index];
    const requirement = { question, guidance, reason, required };
    const observations = rows.filter(({ record }) => record.kind === 'observation');
    const judges = test.kind === 'judgement'
      ? [...new Set(observations.filter(({ decision }) => decision === 'pass' || decision === 'fail')
        .map(({ record }) => record.actor))]
      : [];
    return [key, { status, test, requirement, observations: observations.map(({ record }) => record.id), judges }];
  }));
}

function compareApplications(left, right) {
  const before = left.assessment;
  const after = right.assessment;
  const leftCriteria = criteriaOf(before);
  const rightCriteria = criteriaOf(after);
  const keys = new Set([...leftCriteria.keys(), ...rightCriteria.keys()]);
  const criteria = [...keys].map(key => {
    const a = leftCriteria.get(key);
    const b = rightCriteria.get(key);
    return {
      key, before: a?.status ?? 'absent', after: b?.status ?? 'absent',
      test: pair(a?.test ?? null, b?.test ?? null),
      requirement: pair(a?.requirement ?? null, b?.requirement ?? null),
      observations: pair(a?.observations ?? [], b?.observations ?? []),
      judges: pair(a?.judges ?? [], b?.judges ?? []),
    };
  });
  const execution = pair(before.execution?.digest ?? null, after.execution?.digest ?? null);
  return {
    from: left.finding.id, to: right.finding.id,
    sameEvidence: isDeepStrictEqual(before.evidence, after.evidence) && execution.before === execution.after,
    card: pair(before.card.digest, after.card.digest),
    definition: pair(before.card.prefix, after.card.prefix),
    evidence: pair(before.evidence, after.evidence),
    issue: pair(before.issue, after.issue),
    execution,
    assessor: pair(before.request.actor, after.request.actor),
    summary: pair(before.summary, after.summary),
    criteria,
  };
}

function disputesByFinding({ history, mandates, trials }) {
  const grouped = new Map();
  const byChallenge = new Map();
  for (const dispute of challenges(history, mandates, trials).values()) {
    const { id, target } = dispute;
    if (history.byId.get(target).kind !== 'finding') continue;
    const records = [history.byId.get(id)];
    if (!grouped.has(target)) grouped.set(target, []);
    grouped.get(target).push({ ...dispute, records });
    byChallenge.set(id, records);
  }
  for (const entry of history.entries) {
    if (entry.kind === 'response' || entry.kind === 'resolution') {
      byChallenge.get(entry.challenge)?.push(entry);
    }
  }
  return grouped;
}

export async function review({ review, assessments, runs = [] }) {
  const accepted = await historyOf(readFile(review));
  if (!assessments.length) throw new Error('Supply at least one assessment');
  const verified = await replay(accepted, assessments, runs);

  const trials = new Set(verified.map(({ assessment }) => assessment.trial.id));
  const cards = new Set(verified.map(({ assessment }) => assessment.card.digest));
  if (trials.size !== 1 && cards.size !== 1) {
    throw new Error('Assessments must have a common trial or card digest');
  }
  const view = trials.size === 1 ? 'trial' : 'card';
  const { header, cutoff, entries } = accepted.history;
  const disputes = disputesByFinding(accepted);
  const applications = verified.map(application => ({
    ...application,
    disputes: disputes.get(application.finding.id) ?? [],
    followUp: follow(accepted, application),
  }));
  const changes = view === 'trial'
    ? verified.slice(1).map((application, index) => compareApplications(verified[index], application))
    : [];

  const verifiedIds = new Set(verified.map(({ finding }) => finding.id));
  const unverified = [];
  for (const { kind, id, pos, method } of entries) {
    if (kind !== 'finding' || verifiedIds.has(id)) continue;
    const digests = methodDigests(method);
    if (digests && cards.has(digests.card)) unverified.push({ id, pos, card: digests.card });
  }

  return { corpus: header.corpus, cutoff, view, applications, changes, unverified };
}
