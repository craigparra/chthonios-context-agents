import { isDeepStrictEqual } from 'node:util';
import { sha256 } from '../kit/version.js';
import { timeKey } from '../review/corpus.js';
import { compareUse, prepared, reported } from '../trial/compare.js';
import { settingsSchema } from '../trial/protocol.js';
import { jsonBytes } from '../trial/storage.js';

const settings = new Set(Object.keys(settingsSchema.shape));

export function controls({ request }, { task, requested }, run, hashes) {
  const taskSha256 = sha256(jsonBytes({ task, requested, instructions: request.instructions }));
  const expected = prepared({ receipt: { request, taskSha256 } });
  if (!run) {
    return { expected, prepared: null, reported: null, differences: [], gaps: ['run'], reasons: ['missing-run'] };
  }

  const { execution } = run;
  const { receipt, result } = execution;
  const { at, ...actualRequest } = receipt.request;
  const proposed = { ...prepared(execution), request: actualRequest, at, prefix: receipt.prefix };
  const actual = { ...reported(execution, hashes), startedAt: result.startedAt, claims: execution.use.claims };
  const differences = [];
  const reasons = [];
  const gaps = [];
  if (!isDeepStrictEqual(request, actualRequest)) {
    reasons.push('preparation-differs-from-plan');
    for (const [field, left] of Object.entries(request)) {
      const right = actualRequest[field];
      if (!isDeepStrictEqual(left, right)) {
        differences.push({ field: 'request.' + field, left, right, status: 'changed' });
      }
    }
  }

  // The proposed time is not fixed by the study. Authority is checked at the actual start.
  if (timeKey(at) !== timeKey(result.startedAt)) {
    differences.push({ field: 'startedAt', left: at, right: result.startedAt, status: 'changed' });
  }
  for (const row of compareUse(proposed, actual)) {
    if (row.status === 'equal') continue;
    if (settings.has(row.field) && !Object.hasOwn(request.settings, row.field)) {
      if (row.right === null) gaps.push(row.field);
      continue;
    }
    if (row.status === 'changed') differences.push(row);
    else gaps.push(row.field);
    reasons.push(row.status + '-' + row.field);
  }
  return { expected, prepared: proposed, reported: actual, differences, gaps, reasons };
}

export function compareSettings(left, right) {
  const differences = [];
  const gaps = [];
  // Fixed and deliberately varied settings are checked against each slot's own request.
  const optional = field => settings.has(field) &&
    !Object.hasOwn(left.request.settings, field) && !Object.hasOwn(right.request.settings, field);
  const unknown = { settings: {} };
  for (const row of compareUse(left.controls.reported ?? unknown, right.controls.reported ?? unknown)) {
    if (!optional(row.field)) continue;
    if (row.status === 'changed') differences.push(row);
    if (row.status === 'unknown') gaps.push(row.field);
  }
  return { differences, gaps, reasons: differences.map(row => 'unplanned-' + row.field) };
}
