import { checkedInputs, mergeIndex, refKey } from '../trial/bindings.js';
import { verifyPrefix } from '../trial/history.js';
import { openRun } from '../trial/run.js';
import { jsonBytes, readJson, readUnder, unseal } from '../trial/storage.js';
import { assessmentFormat, buildAssessment } from './assess.js';
import { successor } from './finding.js';
import { bound } from './history.js';
import { definitionSchema } from './protocol.js';

async function verifiedRuns(accepted, dirs, required, allowedTrials) {
  const runs = new Map();
  const byDigest = new Map();
  for (const dir of dirs) {
    const run = await openRun(dir);
    const { execution, digest } = run;
    const trial = execution.start.id;
    if (byDigest.has(digest)) throw new Error('Duplicate supplied run ' + digest);
    if (allowedTrials === null) {
      if (!required.has(digest)) throw new Error('Unexpected supplied run ' + digest);
    } else if (!allowedTrials.has(trial)) {
      throw new Error('Unexpected supplied run for trial ' + trial);
    }
    if (runs.has(trial)) throw new Error('Conflicting execution digests for trial ' + trial);
    verifyPrefix(accepted, run.snapshot.prefix);

    // A verified extension may include records issued after the assessment.
    const snapshot = await bound(run.snapshot, execution.prefix);
    const verified = { ...run, snapshot };
    runs.set(trial, verified);
    byDigest.set(digest, verified);
  }
  for (const digest of required) {
    if (!byDigest.has(digest)) throw new Error('Missing supplied run ' + digest);
  }
  const index = mergeIndex([], [...runs.values()].flatMap(({ execution }) => execution.index));
  const hashes = new Map(index.map(({ ref, sha256 }) => [refKey(ref), sha256]));
  for (const { execution } of runs.values()) checkedInputs(execution, hashes);
  return { runs, byDigest, hashes };
}

export async function replayBatch(accepted, assessmentDirs, runDirs, allowedTrials) {
  const findings = new Set();
  const required = new Set();
  const records = assessmentDirs.map(dir => {
    const document = readJson(dir + '/assessment.json');
    unseal(document, assessmentFormat);
    definitionSchema.parse(document.card?.definition);
    const id = document.request?.id;
    if (typeof id !== 'string') throw new Error('Expected an assessment finding ID');
    if (findings.has(id)) throw new Error('Duplicate assessment finding ID ' + id);
    findings.add(id);
    const trial = document.request?.trial;
    if (allowedTrials !== null && !allowedTrials.has(trial)) {
      throw new Error('Unexpected assessment trial ' + JSON.stringify(trial));
    }
    if (document.execution !== null) {
      const digest = document.execution?.digest;
      if (typeof digest !== 'string') throw new Error('Expected an assessment execution digest');
      required.add(digest);
    }
    return { dir, document };
  });

  const { runs, byDigest, hashes } = await verifiedRuns(accepted, runDirs, required, allowedTrials);
  const applications = [];
  for (const { dir, document } of records) {
    const issue = await bound(accepted, document.issue);
    const run = document.execution === null ? null : byDigest.get(document.execution.digest);
    const assessment = await buildAssessment(issue, document.card, document.request, run);
    if (!jsonBytes(assessment).equals(jsonBytes(document))) throw new Error('Assessment differs from verified reconstruction');
    const next = await successor(issue, assessment);
    const attached = readUnder(dir, 'review.jsonl');
    for (const bytes of [accepted.bytes, attached]) {
      if (!next.bytes.equals(bytes.subarray(0, next.prefix.length))) {
        throw new Error('Assessment successor prefix mismatch for finding ' + assessment.request.id);
      }
    }
    applications.push({ assessment, finding: next.history.byId.get(assessment.request.id) });
  }
  applications.sort((a, b) => a.finding.pos - b.finding.pos);
  return { runs, applications, hashes };
}

export async function replay(accepted, assessmentDirs, runDirs) {
  const { applications } = await replayBatch(accepted, assessmentDirs, runDirs, null);
  return applications;
}
