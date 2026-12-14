import { isDeepStrictEqual } from 'node:util';
import { observationTrial, timeKey } from '../review/corpus.js';
import { historyOf, verifyPrefix } from '../trial/history.js';
import { openRun } from '../trial/run.js';
import { checkDirectory, jsonBytes, readFile, readJson, seal } from '../trial/storage.js';
import { verifyCard } from './card.js';
import { evaluate } from './criteria.js';
import { successor } from './finding.js';
import { publish, through } from './history.js';
import { definitionSchema, requestSchema } from './protocol.js';

export const assessmentFormat = 'chthonios-assessment/1';

function checkIssue(issue, card, request) {
  const { history: { byId, participants, header, cutoff } } = issue;
  const { actor, id, at } = request;
  if (id === header.corpus || byId.has(id) || participants.has(id) || header.sources.some(source => source.id === id)) {
    throw new Error('Assessment finding requires a fresh ID');
  }
  if (participants.get(actor)?.type !== 'agent') throw new Error('Assessor must be a declared agent');
  const time = timeKey(at);
  if (time < timeKey(cutoff.at) || time < timeKey(card.definition.at)) {
    throw new Error('Assessment time precedes the issue history or card definition');
  }
  if (!Number.isSafeInteger(cutoff.pos + 1)) throw new Error('No safe review position available');
}

function executionFor(issue, evidence, trial, run) {
  if (run === null) return null;
  const { execution, snapshot, digest } = run;
  const { start, finish, prefix, authority, outputs, use, gaps, result } = execution;
  if (snapshot.history.header.corpus !== evidence.history.header.corpus) throw new Error('Run corpus mismatch');
  if (start.id !== trial.id) throw new Error('Run trial mismatch');
  const { byId } = evidence.history;
  if (!isDeepStrictEqual(byId.get(start.id), start) || !isDeepStrictEqual(byId.get(finish.id), finish)) {
    throw new Error('Run start or finish differs from the evidence history');
  }
  verifyPrefix(evidence, prefix);
  verifyPrefix(issue, snapshot.prefix);
  const { settings, reporter } = result;
  const measurements = result.measurements?.map(measurement =>
    Object.is(measurement.value, -0) ? { ...measurement, value: 0 } : measurement) ?? null;
  return { digest, authority, outputs, use, gaps, settings, reporter, measurements };
}

function predictionFor(expectation, trial, summary) {
  if (!expectation) return { status: 'none', expectation: null };
  if (summary !== 'met') return { status: 'requirements-unmet', expectation };
  if (!trial.outputs.includes(expectation.output)) return { status: 'output-missing', expectation };
  return { status: 'issued', expectation };
}

function overlapsFor(card, request, evidence, trial) {
  const { actor } = request;
  const { byId, entries } = evidence.history;
  const observations = entries.filter(entry => entry.kind === 'observation' &&
    entry.actor === actor && entry.goal === trial.goal && observationTrial(entry, byId) === trial.id);
  return { author: actor === card.definition.author, observations: observations.map(({ id }) => id) };
}

function normalizeRow(row) {
  const { value, denominator } = row.record;
  if (!Object.is(value, -0) && !Object.is(denominator, -0)) return row;
  const record = { ...row.record };
  if (value === 0) record.value = 0;
  if (denominator === 0) record.denominator = 0;
  return { ...row, record };
}

export async function buildAssessment(issue, declaredCard, declaredRequest, run) {
  const request = requestSchema.parse(declaredRequest);
  const card = await verifyCard(declaredCard, issue);
  checkIssue(issue, card, request);

  const evidence = await through(issue, request.through);
  const trial = evidence.trials.get(request.trial);
  if (!trial || trial.result === null) throw new Error('Expected a finished trial by the evidence cutoff');
  if (trial.goal !== card.definition.goal) throw new Error('Trial goal differs from the card definition');
  if (trial.actor === request.actor) throw new Error('Assessor must be distinct from the trial performer');

  const execution = executionFor(issue, evidence, trial, run);
  const overlaps = overlapsFor(card, request, evidence, trial);
  const { criteria, summary, supports, refutes } = evaluate(card.definition.criteria, {
    snapshot: evidence, trial: trial.id, assessor: request.actor,
    measurements: execution?.measurements ?? null, exclude: new Set(),
  });
  return seal({
    format: assessmentFormat, card, request, evidence: evidence.prefix, issue: issue.prefix,
    retrospective: evidence.prefix.pos < issue.prefix.pos,
    trial, execution, overlaps, criteria: criteria.map(criterion => ({ ...criterion, rows: criterion.rows.map(normalizeRow) })),
    summary, supports, refutes, prediction: predictionFor(card.definition.expectation, trial, summary),
  });
}

export async function assess({ review, card, request, run, out }) {
  checkDirectory(card);
  const issue = await historyOf(readFile(review));
  const declaredCard = readJson(card + '/card.json');
  definitionSchema.parse(declaredCard.definition);
  if (run !== undefined) checkDirectory(run);
  const assessment = await buildAssessment(issue, declaredCard, readJson(request),
    run === undefined ? null : await openRun(run));
  const next = await successor(issue, assessment);
  publish(out, review, [card, request, run], new Map([
    ['assessment.json', jsonBytes(assessment)], ['review.jsonl', next.bytes],
  ]));
  return assessment;
}
