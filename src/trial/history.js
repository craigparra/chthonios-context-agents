import { isDeepStrictEqual } from 'node:util';
import { sha256 } from '../kit/version.js';
import { authority } from '../review/authority.js';
import { readReview } from '../review/corpus.js';
import { work } from '../review/work.js';
import { reportedInputs } from './bindings.js';

export async function historyOf(bytes) {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const lines = decoder.decode(bytes).split('\n');
  if (lines.at(-1) === '') lines.pop();
  const history = await readReview(lines);
  const mandates = authority(history);
  const trials = work(history, mandates);
  const prefix = { pos: history.cutoff.pos, length: bytes.length, sha256: sha256(bytes) };
  return { bytes, history, mandates, trials, prefix };
}

const LF = 10;

export function verifyPrefix({ bytes }, { pos, length, sha256: digest }) {
  if (!Number.isSafeInteger(length) || length <= 0 || length > bytes.length ||
      sha256(bytes.subarray(0, length)) !== digest) {
    throw new Error('Review prefix length or SHA-256 mismatch');
  }
  // A final line without LF may only be extended by a record separator.
  const terminated = bytes[length - 1] === LF;
  if (!terminated && length < bytes.length && bytes[length] !== LF) {
    throw new Error('Review prefix must end at a record boundary');
  }
  const end = terminated ? length - 1 : length;
  const begin = bytes.lastIndexOf(LF, end - 1) + 1;
  if (JSON.parse(bytes.toString('utf8', begin, end)).pos !== pos || !Number.isSafeInteger(pos)) {
    throw new Error('Review prefix position mismatch');
  }
}

function nextPosition(pos) {
  if (!Number.isSafeInteger(pos + 1)) throw new Error('No safe review position available');
  return pos + 1;
}

function append({ bytes }, ...entries) {
  const separator = bytes.at(-1) === LF ? '' : '\n';
  const suffix = entries.map(entry => JSON.stringify(entry) + '\n').join('');
  return historyOf(Buffer.concat([bytes, Buffer.from(separator + suffix)]));
}

function checkCorpus(snapshot, request) {
  if (snapshot.history.header.corpus !== request.corpus) throw new Error('Review corpus mismatch');
}

function performer({ actor, settings }) {
  return typeof settings.persona === 'string' ? { actor, persona: settings.persona } : { actor };
}

function terms(entry) {
  return { ...entry, requiresJudgement: Boolean(entry.budget || entry.constraints.length) };
}

export async function propose(snapshot, request) {
  checkCorpus(snapshot, request);
  if (!Array.isArray(request.inputs)) throw new Error('Proposed inputs must be known');
  const { trial, commission, at, reason, inputs } = request;
  const next = await append(snapshot, {
    kind: 'start', pos: nextPosition(snapshot.prefix.pos), id: trial, commission, at, reason,
    ...performer(request), inputs: inputs.map(item => item.ref),
  });
  const { status, reasons, goal } = next.trials.get(trial);
  if (status !== 'within') throw new Error('Proposed start ' + status + ': ' + reasons.join(', '));

  const { byId } = next.history;
  const selected = terms(byId.get(goal));
  const ancestors = [];
  for (let id = selected.parent; id; id = byId.get(id).parent) ancestors.push(terms(byId.get(id)));
  ancestors.reverse();
  return {
    status, reasons, goal: selected, directive: ancestors[0] ?? selected, ancestors,
    commission: byId.get(commission), chain: next.mandates.decisions.get(commission).chain,
  };
}

// A null projection hides even the identifiable claims from the normal reader.
// Check those references at the original start position, excluding later finishes.
async function checkClaims({ header, entries }, start, use) {
  const inputs = use.claims.map(claim => claim.ref).filter(ref => ref !== null);
  if (!inputs.length) return;
  const earlier = entries.filter(entry => entry.pos < start.pos);
  const history = await readReview([header, ...earlier, { ...start, inputs }].map(entry => JSON.stringify(entry)));
  // Validate every reference above. Only identifiable uses count for permission.
  const known = reportedInputs(use).map(claim => claim.ref).filter(ref => ref !== null);
  if (!known.length) return;
  history.byId.get(start.id).inputs = known;
  return work(history, authority(history)).get(start.id);
}

export async function advance(snapshot, request, result, use) {
  checkCorpus(snapshot, request);
  if (request.trial !== result.trial) throw new Error('Result trial differs from request');
  const { trial, commission } = request;
  const existing = snapshot.history.byId.get(trial);
  const start = {
    kind: 'start', pos: existing?.pos ?? nextPosition(snapshot.prefix.pos), id: trial, commission,
    ...performer(result), at: result.startedAt, reason: result.startReason, inputs: use.inputs,
  };
  if (existing && !isDeepStrictEqual(existing, start)) throw new Error('Conflicting review start for ' + trial);
  const partial = use.inputs === null && await checkClaims(snapshot.history, start, use);
  const finish = {
    kind: 'finish', pos: nextPosition(existing ? snapshot.prefix.pos : start.pos), id: result.finish, trial,
    ...performer(result), at: result.finishedAt, reason: result.finishReason, result: result.result,
    outputs: result.outputs.map(output => output.name),
  };
  const next = existing ? await append(snapshot, finish) : await append(snapshot, start, finish);
  const { status, reasons } = next.trials.get(trial);
  if (partial?.status === 'outside') {
    const combined = [...new Set([...partial.reasons, ...reasons])];
    return { snapshot: next, start, finish, authority: { status: 'outside', reasons: combined } };
  }
  return { snapshot: next, start, finish, authority: { status, reasons } };
}
