import { historyOf } from '../trial/history.js';
import { readFile } from '../trial/storage.js';
import { evidence } from './evidence.js';
import { report } from './report.js';
import { inventory } from './slots.js';
import { openStudy } from './study.js';

export async function review({ review, study: directory, evidence: index }) {
  const accepted = await historyOf(readFile(review));
  const study = await openStudy(accepted, directory);
  const batch = await evidence(accepted, study, index);
  return report(accepted, study, batch, inventory(accepted, study, batch));
}
