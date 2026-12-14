import path from 'node:path';
import { z } from 'zod';
import { replayBatch } from '../scorecard/replay.js';
import { checkDirectory, checkNames, readJson } from '../trial/storage.js';

const indexSchema = z.strictObject({
  format: z.literal('chthonios-benchmark-evidence/1'),
  runs: z.array(z.string()),
  assessments: z.array(z.string()),
});

export function evidenceDirectories(file) {
  const { runs, assessments } = indexSchema.parse(readJson(file));
  checkNames([...runs, ...assessments]);

  const parent = path.dirname(file);
  const directory = name => {
    const dir = parent + '/' + name;
    checkDirectory(dir);
    return dir;
  };
  return { runDirs: runs.map(directory), assessmentDirs: assessments.map(directory) };
}

export async function evidence(accepted, study, file) {
  const { runDirs, assessmentDirs } = evidenceDirectories(file);
  const allowedTrials = new Set(study.slots.map(({ request }) => request.trial));
  return replayBatch(accepted, assessmentDirs, runDirs, allowedTrials);
}
