import { isDeepStrictEqual } from 'node:util';
import { historyOf, verifyPrefix } from './history.js';
import { verifyReceipt } from './prepare.js';
import { capture, executionFormat } from './record.js';
import { readJson, readUnder, unseal } from './storage.js';

export async function openRun(dir) {
  const document = readJson(dir + '/execution.json');
  const execution = unseal(document, executionFormat);
  const snapshot = await historyOf(readUnder(dir, 'review.jsonl'));
  verifyPrefix(snapshot, execution.prefix);

  // The recorder always appends a finish with a final LF. Replay from the
  // preceding boundary so the real start and any intervening records survive.
  const bound = snapshot.bytes.subarray(0, execution.prefix.length);
  const before = await historyOf(bound.subarray(0, bound.lastIndexOf(10, bound.length - 2) + 1));
  await verifyReceipt(execution.receipt, dir, before);
  const replay = await capture(before, execution.receipt, execution.result, dir, 'outputs/');
  const expected = replay.execution;
  for (const [i, output] of expected.outputs.entries()) {
    if (!isDeepStrictEqual(output, execution.outputs?.[i])) {
      throw new Error('Output SHA-256 binding mismatch for ' + JSON.stringify(output.ref));
    }
  }
  if (!isDeepStrictEqual(expected, execution)) throw new Error('Execution differs from verified capture');
  return { dir, execution, snapshot, digest: document.digest };
}
