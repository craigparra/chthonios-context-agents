import { isDeepStrictEqual } from 'node:util';
import { observationTrial } from '../review/corpus.js';
import { refKey } from '../trial/bindings.js';

export function useType({ history, trials }, consumerId, excludedActors, disputes) {
  const consumer = trials.get(consumerId);
  const excluded = new Set([...excludedActors, history.header.panel, consumer.actor]);
  const evidence = [], types = new Set();
  let confirmed = false;
  // Direct observations already have a verified source reference and a reason.
  // Preserve opposing evidence even if one of the two claims is challenged.
  for (const record of history.entries) {
    if (record.kind !== 'observation' || record.measure !== 'evaluation/1/provenance' ||
        record.goal !== consumer.goal || observationTrial(record, history.byId) !== consumerId) continue;
    const reasons = [];
    if (history.participants.get(record.actor).type !== 'agent') reasons.push('not-agent');
    if (excluded.has(record.actor)) reasons.push('excluded-observer');
    if (record.unit !== 'use' || !['operational', 'simulated'].includes(record.value)) reasons.push('invalid-provenance');
    const challenges = disputes.affecting([record.id]);
    if (!reasons.length) {
      types.add(record.value);
      if (!challenges.length) confirmed = true;
    }
    if (challenges.length) reasons.push('disputed-provenance');
    evidence.push({ record, reasons, disputes: challenges });
  }
  const reasons = [];
  if (!evidence.length) reasons.push('missing-provenance');
  else if (!confirmed) reasons.push('unconfirmed-provenance');
  if (types.size > 1) reasons.push('conflicting-provenance');
  return { type: reasons.length ? 'unknown' : [...types][0], evidence, reasons };
}

function links(row) {
  return (row?.uses ?? []).map(use => ({
    slot: use.slot, producer: use.producer, output: row.expectation.output, finding: use.finding,
    trial: use.trial, commission: use.start.commission, direct: use.direct, retrospective: use.retrospective,
    type: use.type, verdict: use.verdict, eligible: use.eligible, timing: use.timing, beforeRegistration: use.beforeRegistration,
    evidenceBeforeRegistration: use.evidenceBeforeRegistration, typeBeforeRegistration: use.typeBeforeRegistration,
  }));
}

function select(row, history, reasons) {
  // Never select a favourable observation from several potentially applicable
  // uses. An unknown input can also hide another subsequent use of the answer.
  if (row?.unknownInputs.some(use => history.byId.get(use.trial).pos > row.position)) reasons.add('unknown-inputs');
  // A shared use can be outside the condition even though its outcome cannot
  // be attributed. Both readings must agree before excluding it from matching.
  const outside = use => use.condition?.status === 'missed' && use.undisputed.condition?.status === 'missed';
  const uses = row?.uses.filter(use => use.timing === 'subsequent' && !outside(use)) ?? [];
  if (uses.length !== 1) {
    reasons.add(uses.length ? 'extra-applicable-use' : 'missing-use');
    return null;
  }
  const [use] = uses;
  if (!use.eligible || !use.attributed) {
    reasons.add('ineligible-use');
    for (const reason of use.reasons) reasons.add(reason);
  }
  if (!use.direct) reasons.add('indirect-use');
  if (use.type === 'unknown') reasons.add('unknown-provenance');
  return use;
}

function matchedInputs(left, right, baseline, candidate) {
  if (!left.inputs || !right.inputs || left.inputs.length !== right.inputs.length) return false;
  const original = refKey({ trial: baseline.producer, output: baseline.expectation.output });
  const replacement = refKey({ trial: candidate.producer, output: candidate.expectation.output });
  let substitutions = 0;
  for (const [index, input] of left.inputs.entries()) {
    const a = refKey(input), b = refKey(right.inputs[index]);
    if (a === b) continue;
    if (a !== original || b !== replacement) return false;
    substitutions++;
  }
  return substitutions === 1;
}

function compare(history, baseline, candidate, favouredSlot) {
  const reasons = new Set();
  const left = select(baseline, history, reasons), right = select(candidate, history, reasons);
  let type = 'unknown', result = 'unresolved';
  if (left && right) {
    const after = Math.max(baseline.position, candidate.position);
    if (left.start.pos <= after || right.start.pos <= after) reasons.add('before-both-findings');
    if (left.trial === right.trial) reasons.add('same-consumer');
    // A commission ID fixes the recipient, task, requested output and goal revision.
    if (left.start.commission !== right.start.commission) reasons.add('different-commission');
    if (!isDeepStrictEqual(baseline.expectation, candidate.expectation)) reasons.add('different-expectation');
    if (!matchedInputs(left, right, baseline, candidate)) reasons.add('unmatched-inputs');
    if (left.type !== right.type) reasons.add('different-provenance');
    else type = left.type;
    if (!reasons.size) {
      const preferred = favouredSlot === left.slot ? left : right;
      result = left.verdict === right.verdict ? 'tie'
        : preferred.verdict === 'supports' ? 'more-useful' : 'less-useful';
    }
  }
  return { type, result, reasons: [...reasons] };
}

export function preferences({ history }, benchmark, outcomes) {
  const rows = new Map([...outcomes.predictions, ...outcomes.retrospective].map(row => [row.slot, row]));
  return benchmark.pairs.map(pair => {
    const { caseId, family, partition, repetition, baseline, candidate, baselineSlot, candidateSlot, result } = pair;
    const left = rows.get(baselineSlot), right = rows.get(candidateSlot);
    const favouredSlot = result === 'baselineOnly' ? baselineSlot : result === 'candidateOnly' ? candidateSlot : null;
    const identity = {
      caseId, family, partition, repetition, baseline, candidate, baselineSlot, candidateSlot,
      localResult: result, favouredSlot, descriptive: true, baselineUses: links(left), candidateUses: links(right),
    };
    if (result === 'unresolved') return { ...identity, type: 'unknown', result, reasons: pair.reasons };
    if (favouredSlot === null) return { ...identity, type: 'unknown', result: 'no-preference', reasons: [] };
    return { ...identity, ...compare(history, left, right, favouredSlot) };
  });
}
