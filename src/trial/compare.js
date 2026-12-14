import { isDeepStrictEqual } from 'node:util';
import { observationTrial } from '../review/corpus.js';
import { producers } from '../review/work.js';
import { mergeIndex, refKey, reportedInputs } from './bindings.js';
import { verifyPrefix } from './history.js';
import { settingsSchema } from './protocol.js';
import { openRun } from './run.js';

function row(field, left = null, right = null) {
  const status = left === null || right === null ? 'unknown'
    : isDeepStrictEqual(left, right) ? 'equal' : 'changed';
  return { field, left, right, status };
}

function prepared({ receipt }) {
  const { request, taskSha256 } = receipt;
  return {
    actor: request.actor, settings: request.settings, taskSha256,
    refs: request.inputs.map(input => input.ref), inputs: request.inputs,
  };
}

function reported({ use, result }, hashes) {
  const inputs = result.inputs === null ? null : reportedInputs(use);
  // An independent chain can supply a binding unavailable at capture.
  for (const { ref, sha256 } of inputs ?? []) {
    if (ref === null || sha256 === null) continue;
    const expected = hashes.get(refKey(ref));
    if (expected !== undefined && expected !== sha256) {
      throw new Error('Reported SHA-256 mismatch for ' + JSON.stringify(ref));
    }
  }
  return { actor: result.actor, settings: result.settings, taskSha256: result.taskSha256, refs: use.inputs, inputs };
}

function compareUse(left, right) {
  const rows = [
    row('actor', left.actor, right.actor),
    row('taskSha256', left.taskSha256, right.taskSha256),
    row('inputRefs', left.refs, right.refs),
  ];
  const count = Math.max(left.inputs?.length ?? 0, right.inputs?.length ?? 0);
  for (let i = 0; i < count; i++) {
    rows.push(
      row(`inputRefs[${i}]`, left.inputs?.[i]?.ref, right.inputs?.[i]?.ref),
      row(`inputSha256[${i}]`, left.inputs?.[i]?.sha256, right.inputs?.[i]?.sha256),
    );
  }
  for (const key of Object.keys(settingsSchema.shape)) rows.push(row(key, left.settings[key], right.settings[key]));
  return rows;
}

function context({ receipt, result }, participants) {
  const { check, request, taskSha256 } = receipt;
  const { actor, recipient, task, requested } = check.commission;
  return {
    issuer: actor, recipient, participantType: participants.get(result.actor).type,
    goal: check.goal.id, directive: check.directive.id, guidance: check.directive.guidance,
    preparedTask: { task, requested, instructions: request.instructions },
    preparedTaskSha256: taskSha256, preparedInputs: request.inputs,
  };
}

function side(execution, actual) {
  const { receipt, result, authority, start, finish, outputs, gaps, use } = execution;
  const { trial, commission, intent, reason } = receipt.request;
  return {
    trial, commission, intent, reason, authority, start, finish, outputs, measurements: result.measurements ?? null,
    gaps, preparationGaps: receipt.gaps, baseline: receipt.baseline, use,
    deviations: compareUse(prepared(execution), actual), direct: [], downstream: [],
  };
}

function observations({ history, trials }, sides) {
  for (const entry of history.entries) {
    if (entry.kind !== 'observation') continue;
    const trial = observationTrial(entry, history.byId);
    if (!trial) continue;
    const { outputs, unknown } = producers(trials, trial);
    const links = outputs.map(ref => ({ ...ref, goal: trials.get(ref.trial).goal }));
    const observation = { ...entry, trial, producers: links, unknown };
    for (const side of sides) {
      if (trial === side.trial) side.direct.push(observation);
      else if (links.some(link => link.trial === side.trial)) side.downstream.push(observation);
    }
  }
}

export async function compare(leftDir, rightDir) {
  const a = await openRun(leftDir);
  const b = await openRun(rightDir);
  const { corpus } = a.snapshot.history.header;
  if (corpus !== b.snapshot.history.header.corpus) throw new Error('Review corpus mismatch');
  const [shorter, longer] = a.snapshot.bytes.length <= b.snapshot.bytes.length
    ? [a.snapshot, b.snapshot] : [b.snapshot, a.snapshot];
  verifyPrefix(longer, shorter.prefix);
  const index = mergeIndex(a.execution.index, b.execution.index);
  const hashes = new Map(index.map(item => [refKey(item.ref), item.sha256]));

  const { participants, cutoff } = longer.history;
  const leftContext = context(a.execution, participants);
  const rightContext = context(b.execution, participants);
  const leftUse = reported(a.execution, hashes);
  const rightUse = reported(b.execution, hashes);
  const conditions = Object.keys(leftContext).map(key => row(key, leftContext[key], rightContext[key]));
  conditions.push(...compareUse(leftUse, rightUse));
  const left = side(a.execution, leftUse);
  const right = side(b.execution, rightUse);
  observations(longer, [left, right]);
  return { corpus, cutoff, left, right, conditions };
}
