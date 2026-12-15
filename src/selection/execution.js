import { isDeepStrictEqual } from 'node:util';
import { sha256 } from '../kit/version.js';
import { timeKey } from '../review/corpus.js';
import { compareUse, prepared, reported } from '../trial/compare.js';
import { jsonBytes } from '../trial/storage.js';

// Resolve only from retained outputs. A coordinator's input declaration or a
// digest learned from an unrelated use cannot stand in for a missing producer.
function resolveInputs({ runs }, slot, commission, reasons, ids) {
  const inputs = [];
  for (const ref of slot.terms.permitted) {
    if (!ref.trial) continue;
    const execution = runs.get(ref.trial)?.execution;
    const output = execution?.outputs.find(item => isDeepStrictEqual(item.ref, ref));
    if (!output || execution.finish.result !== 'success') {
      reasons.add('missing-producer-output');
      continue;
    }
    ids.add(ref.trial);
    ids.add(execution.finish.id);
    if (commission && execution.finish.pos >= commission.pos) reasons.add('commission-before-output');
  }
  for (const input of slot.inputs) {
    if (input.sha256) inputs.push(input);
    else {
      const execution = runs.get(input.ref.trial)?.execution;
      const output = execution?.outputs.find(item => isDeepStrictEqual(item.ref, input.ref));
      if (output) inputs.push({ ...input, sha256: output.sha256 });
    }
  }
  if (slot.advice) {
    if (['accept', 'investigate'].includes(slot.recommendation)) inputs.push(slot.advice[slot.recommendation]);
    else reasons.add('missing-recommendation');
  }
  return inputs;
}

function verifyConditions(execution, hashes, slot, inputs, reasons) {
  const { receipt, result, outputs } = execution;
  const { task, requested } = slot.terms;
  const { actor, settings, instructions } = slot;
  const expected = { actor, settings, inputs, refs: inputs.map(input => input.ref),
    taskSha256: sha256(jsonBytes({ task, requested, instructions })) };
  const proposed = prepared(execution);
  const actual = reported(execution, hashes);
  if (receipt.request.intent !== 'initial' || !isDeepStrictEqual(expected, proposed) ||
      !isDeepStrictEqual(instructions, receipt.request.instructions)) reasons.add('preparation-differs-from-plan');
  if (compareUse(expected, actual).some(row => row.status !== 'equal') || execution.use.gaps.length) {
    reasons.add('reported-use-differs-from-plan');
  }
  if (timeKey(receipt.request.at) !== timeKey(result.startedAt)) reasons.add('changed-start-time');
  if (!isDeepStrictEqual(result.outputs, [slot.output]) || outputs.length !== 1 ||
      !isDeepStrictEqual(outputs[0].ref, { trial: slot.trial, output: slot.output.name })) reasons.add('wrong-output');
}

export function executionFor({ snapshot, batch }, slot, { afterPos, closesAt }, ceilings) {
  const { history: { byId, entries }, trials } = snapshot;
  const before = timeKey(closesAt);
  const reasons = new Set(), ids = new Set();
  const reserved = byId.get(slot.trial);
  const commission = byId.get(slot.commission);
  const start = reserved?.kind === 'start' ? reserved : null;
  const finish = entries.find(entry => entry.kind === 'finish' && entry.trial === slot.trial) ?? null;
  const attempts = entries.filter(entry => entry.kind === 'start' &&
    entry.commission === slot.commission && timeKey(entry.at) < before);
  const verified = batch.runs.get(slot.trial);
  const execution = verified?.execution;
  const run = verified ? { digest: verified.digest, execution } : null;
  const outputs = execution?.outputs ?? [];
  const measurements = execution?.result.measurements ?? [];
  const inputs = resolveInputs(batch, slot, commission, reasons, ids);

  if (!commission) reasons.add('missing-commission');
  else {
    const { at, pos, ...terms } = commission;
    ids.add(commission.id);
    if (!isDeepStrictEqual(terms, slot.terms)) reasons.add('wrong-commission');
    if (pos <= afterPos || timeKey(at) >= before) reasons.add('commission-outside-window');
  }
  for (const [i, entry] of attempts.entries()) {
    if (!slot.attempts.includes(entry.id)) {
      reasons.add('extra-start');
      ids.add(entry.id);
    }
    if (slot.attempts[i] !== entry.id) reasons.add('wrong-start-order');
  }
  if (!start) reasons.add(reserved ? 'reserved-trial-id' : 'unstarted');
  else {
    ids.add(start.id);
    if (start.commission !== slot.commission || start.actor !== slot.actor) reasons.add('wrong-start');
    if (start.pos <= afterPos || timeKey(start.at) >= before) reasons.add('start-outside-window');
    if (trials.get(start.id).status !== 'within' || (execution && execution.authority.status !== 'within')) {
      reasons.add('invalid-start-authority');
    }
  }
  if (!finish) reasons.add('unfinished');
  else {
    ids.add(finish.id);
    if (finish.id !== slot.finish) reasons.add('wrong-finish');
    if (!start || finish.pos <= start.pos || timeKey(finish.at) >= before) reasons.add('finish-outside-window');
    if (finish.result !== 'success') reasons.add('failed');
  }
  if (!execution) reasons.add('missing-run');
  else {
    const { prefix, request } = execution.receipt;
    if (prefix.pos < afterPos || prefix.pos < commission?.pos || prefix.pos >= start?.pos ||
        timeKey(request.at) >= before) reasons.add('preparation-outside-window');
    if (slot.order > 1) {
      const prior = slot.attempts[slot.order - 2];
      const previous = entries.find(entry => entry.kind === 'finish' && entry.trial === prior);
      if (!previous || prefix.pos < previous.pos) reasons.add('preparation-before-required-finish');
    }
    verifyConditions(execution, batch.hashes, slot, inputs, reasons);
  }
  for (const { measure, unit, source, maximum } of ceilings) {
    const matching = measurements.filter(row => row.measure === measure && row.unit === unit && row.source === source);
    if (matching.length !== 1) reasons.add('unverified-ceiling');
    else if (matching[0].value > maximum) reasons.add('ceiling-exceeded');
  }
  const dependencies = entries.filter(entry => ids.has(entry.id)).map(entry => entry.id);
  return { run, start, finish, outputs, measurements, reasons: [...reasons], dependencies };
}
