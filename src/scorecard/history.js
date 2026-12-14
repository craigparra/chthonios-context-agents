import fs from 'node:fs';
import path from 'node:path';
import { historyOf, verifyPrefix } from '../trial/history.js';
import { writeFresh } from '../trial/storage.js';

const LF = 10;

export async function through(snapshot, pos) {
  const { bytes, history } = snapshot;
  const entry = history.entries.findIndex(entry => entry.pos === pos);
  if (entry === -1) throw new Error('Missing review position ' + pos);

  // The declaration is the first line. Positions need not follow line numbers.
  let length = 0;
  for (let line = 0; line < entry + 2; line++) {
    const lf = bytes.indexOf(LF, length);
    if (lf === -1) {
      length = bytes.length;
      break;
    }
    length = lf + 1;
  }
  return historyOf(bytes.subarray(0, length));
}

export async function bound(snapshot, prefix) {
  verifyPrefix(snapshot, prefix);
  return historyOf(snapshot.bytes.subarray(0, prefix.length));
}

export function publish(out, review, inputs, files) {
  // A review handed off by a run or assessment also protects its containing record.
  const parent = path.dirname(review);
  const containing = path.basename(review) === 'review.jsonl' &&
    ['execution.json', 'assessment.json'].some(name =>
      fs.lstatSync(parent + '/' + name, { throwIfNoEntry: false }));
  writeFresh(out, [review, ...inputs, containing ? parent : null], files);
}
