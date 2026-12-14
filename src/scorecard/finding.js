import { isDeepStrictEqual } from 'node:util';
import { historyOf } from '../trial/history.js';
import { jsonBytes } from '../trial/storage.js';

const methodPrefix = 'scorecard/1/';
const methodPattern = /^scorecard\/1\/([a-f0-9]{64})\/([a-f0-9]{64})$/;

export function methodDigests(method) {
  const match = typeof method === 'string' && methodPattern.exec(method);
  return match && match[0] === method ? { card: match[1], assessment: match[2] } : null;
}

function describe({ key, status }) {
  return JSON.stringify(key) + ' was ' + status;
}

export function findingFor(assessment) {
  const { card, digest, request, issue, summary, prediction, supports, refutes } = assessment;
  const { actor, at, id, reason, proposal, trial } = request;
  const required = assessment.criteria.filter(criterion => criterion.required);
  const unresolved = required.filter(({ status }) => status === 'contested' || status === 'unknown');
  let interpretation = 'Required criteria were ' + summary + '. ' + required.map(describe).join(', ') + '.';
  if (prediction.status === 'issued') {
    interpretation += ' Issued an expectation for subsequent use. ' + jsonBytes(prediction.expectation).toString().trimEnd();
  }
  let uncertainty = request.uncertainty;
  if (unresolved.length) uncertainty += '\nThe unresolved checks were ' + unresolved.map(describe).join(', ') + '.';
  return {
    kind: 'finding', pos: issue.pos + 1, id, actor, at, reason, target: trial,
    method: methodPrefix + card.digest + '/' + digest, interpretation, uncertainty, proposal, supports, refutes,
  };
}

export async function successor(issue, assessment) {
  if (!isDeepStrictEqual(issue.prefix, assessment.issue)) throw new Error('Assessment issue prefix mismatch');
  const separator = issue.bytes.at(-1) === 10 ? [] : [Buffer.from('\n')];
  return historyOf(Buffer.concat([issue.bytes, ...separator, jsonBytes(findingFor(assessment))]));
}
