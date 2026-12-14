import fs from 'node:fs';
import path from 'node:path';
import { timeKey } from '../review/corpus.js';
import { historyOf } from '../trial/history.js';
import { prepareRequest } from '../trial/prepare.js';
import { requestSchema } from '../trial/protocol.js';
import { checkDirectory, readFile } from '../trial/storage.js';
import { sequence } from './sequence.js';
import { openStudy } from './study.js';

export async function prepare({ review, study, number, at, files, out }) {
  const snapshot = await historyOf(readFile(review));
  const { slots } = await openStudy(snapshot, study);
  const { next, open, byNumber } = sequence(snapshot, slots);
  if (next === null) throw new Error('All benchmark slots have started');

  const slot = slots[number - 1];
  if (slot?.partition === 'held-out' &&
      slots.some(item => item.partition === 'development' && !byNumber.get(item.number).finish)) {
    throw new Error('All development slots must finish before held-out preparation');
  }
  if (number !== next) throw new Error('Next benchmark attempt is slot ' + next);
  if (open.length) throw new Error('Outstanding study starts must finish: ' + open.join(', '));
  const state = byNumber.get(number);
  if (state.blocked) throw new Error(state.reasons.join(', '));

  const declared = requestSchema.parse({ ...slot.request, at });
  if (timeKey(declared.at) < timeKey(snapshot.history.cutoff.at)) {
    throw new Error('Proposed start time precedes the latest review entry');
  }

  // A handed-off review also protects its containing record.
  const parent = path.dirname(review);
  const containing = ['execution.json', 'assessment.json', 'benchmark.json'].some(name =>
    fs.lstatSync(path.join(parent, name), { throwIfNoEntry: false }));
  checkDirectory(files);
  return prepareRequest({ snapshot, declared, files, out, protectedPaths: [review, study, containing ? parent : null] });
}
