import fs from 'node:fs';
import { evidence } from '../../src/benchmark/evidence.js';
import { report } from '../../src/benchmark/report.js';
import { inventory } from '../../src/benchmark/slots.js';
import { define, openAudit } from '../../src/evaluation/audit.js';
import { historyOf } from '../../src/trial/history.js';
import { scenario } from './fixtures.js';

export async function registered(t, options) {
  const fixture = await scenario(t, options);
  const { paths, study } = fixture;
  await define(paths);
  const snapshot = await historyOf(fs.readFileSync(paths.out + '/review.jsonl'));
  const audit = await openAudit(snapshot, paths.out);
  const batch = await evidence(snapshot, study, paths.evidence);
  const replay = (latest, supplied = batch) => report(latest, study, supplied, inventory(latest, study, supplied));
  return { ...fixture, snapshot, audit, batch, replay, benchmark: replay(snapshot) };
}

export const answer = trial => ({ trial, output: 'answer' });

export function commission(id, permitted, changes) {
  return {
    kind: 'commission', id, actor: 'coordinator', goal: 'I1', grant: 'G1', recipient: 'architect',
    reason: 'Plan a migration.', task: 'Identify all readers to migrate.', requested: 'answer',
    permitted, maxTrials: 12, until: '2026-12-16T00:00:00Z', ...changes,
  };
}

export function downstream(trial, value, changes) {
  return {
    kind: 'observation', id: 'downstream-' + trial, trial, subject: trial, source: answer(trial),
    actor: 'downstream-observer', goal: 'I1', measure: 'missed-readers', unit: 'consumers', value, denominator: 2,
    circumstances: 'Review the migration plan.', reason: 'Compare readers with the contract.', ...changes,
  };
}

export function consume(trial, inputs, { under, actor = 'architect', missed = 0, completed = true } = {}) {
  const id = under ?? 'commission-' + trial;
  const records = under ? [] : [commission(id, inputs ?? [])];
  records.push({ kind: 'start', id: trial, actor, commission: id, inputs, reason: 'Read the supplied analysis.' });
  if (completed) {
    records.push({
      kind: 'finish', id: 'finish-' + trial, trial, actor, result: 'success', outputs: ['answer'],
      reason: 'Return the migration plan.',
    });
    if (missed !== null) records.push(downstream(trial, missed));
  }
  return records;
}
