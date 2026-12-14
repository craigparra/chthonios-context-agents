import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { sha256 } from '../kit/version.js';
import { timeKey } from '../review/corpus.js';
import { assessUse, mergeIndex } from './bindings.js';
import { advance, historyOf } from './history.js';
import { verifyPreparation } from './prepare.js';
import { resultSchema, settingsSchema } from './protocol.js';
import { checkDirectory, checkNames, jsonBytes, readFile, readJson, readUnder, seal, writeFresh } from './storage.js';

export const executionFormat = 'chthonios-trial-execution/1';

function gapsFor(request, result, use) {
  const gaps = [...use.gaps];
  if (request.actor !== result.actor) gaps.push({ field: 'actor', reason: 'changed' });
  if (timeKey(request.at) !== timeKey(result.startedAt)) gaps.push({ field: 'startedAt', reason: 'changed' });
  if (use.inputs !== null && !isDeepStrictEqual(request.inputs.map(input => input.ref), use.inputs)) {
    gaps.push({ field: 'inputs', reason: 'changed' });
  }
  for (const key of Object.keys(settingsSchema.shape)) {
    const field = 'settings.' + key;
    const actual = result.settings[key];
    const requested = request.settings[key];
    if (actual == null) gaps.push({ field, reason: 'unknown' });
    else if (requested != null && !isDeepStrictEqual(actual, requested)) gaps.push({ field, reason: 'changed' });
  }
  return gaps;
}

// Replay and capture derive every field outside the receipt and result the same way.
export async function capture(current, receipt, declaration, files, prefix = '') {
  const result = resultSchema.parse(declaration);
  const use = assessUse(receipt, result);
  const { snapshot, start, finish, authority } = await advance(current, receipt.request, result, use);
  checkNames(result.outputs.map(output => output.path));
  const retained = new Map();
  const outputs = result.outputs.map(({ name, path }) => {
    const ref = { trial: result.trial, output: name };
    try {
      const bytes = readUnder(files, prefix + path);
      retained.set('outputs/' + path, bytes);
      return { ref, sha256: sha256(bytes) };
    } catch (error) {
      throw new Error('Output ' + JSON.stringify(ref) + ': ' + error.message, { cause: error });
    }
  });
  const origin = { kind: 'recorder', trial: result.trial };
  const index = mergeIndex(receipt.index, outputs.map(output => ({ ...output, origin })));
  const execution = {
    format: executionFormat, receipt, result, start, finish, prefix: snapshot.prefix, authority,
    use, outputs, index, gaps: gapsFor(receipt.request, result, use),
  };
  return { snapshot, execution, retained };
}

export async function record({ review, preparation, result, files, out }) {
  checkDirectory(files);
  const current = await historyOf(readFile(review));
  const { receipt, retained } = await verifyPreparation(preparation, current);
  const captured = await capture(current, receipt, readJson(result), files);
  for (const [name, bytes] of captured.retained) retained.set(name, bytes);
  retained.set('execution.json', jsonBytes(seal(captured.execution)));
  retained.set('review.jsonl', captured.snapshot.bytes);

  // Protect the containing run when the coordinator passes its review directly.
  const parent = path.dirname(review);
  const previous = fs.lstatSync(parent + '/execution.json', { throwIfNoEntry: false }) ? parent : null;
  writeFresh(out, [review, previous, preparation, result, files], retained);
  return captured.execution;
}
