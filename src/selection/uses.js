import { isDeepStrictEqual } from 'node:util';
import { disputes } from '../evaluation/disputes.js';
import { useType } from '../evaluation/preferences.js';
import { observationTrial, timeKey } from '../review/corpus.js';
import { producers } from '../review/work.js';
import { check } from '../scorecard/criteria.js';
import { checkedInputs, refKey } from '../trial/bindings.js';
import { dependencies } from './dependencies.js';
import { executionFor } from './execution.js';

const unique = values => [...new Set(values)];
const provenanceMeasure = 'evaluation/1/provenance';

// Preserve all direct readings, but use only timely observations of the
// retained result. A replacement cannot fill an absent or invalid reservation.
export function observeUse({ snapshot, batch }, policy, consumer, excluded = [], window = {}) {
  const { byId, entries, header } = snapshot.history;
  const { trial, observer } = consumer;
  const start = byId.get(trial);
  const finish = entries.find(entry => entry.kind === 'finish' && entry.trial === trial);
  const run = batch.runs.get(trial);
  const { requested, goal } = policy.consumer;
  const before = window.closesAt ? timeKey(window.closesAt) : null;
  const timely = record => !before || timeKey(record.at) < before;
  const exclude = new Set([...excluded, header.panel]);
  if (start) exclude.add(start.actor);
  const reasons = [];
  const challenges = disputes(snapshot);
  const ids = [trial];
  if (finish) ids.push(finish.id);
  if (!start || start.kind !== 'start') reasons.push('unstarted');
  else {
    if (start.pos <= (window.afterPos ?? 0) || !timely(start)) reasons.push('start-outside-window');
    if (snapshot.trials.get(trial).goal !== goal) reasons.push('wrong-consumer-goal');
    if (snapshot.trials.get(trial).status !== 'within') reasons.push('invalid-use-authority');
  }
  if (!finish || finish.result !== 'success') reasons.push('unfinished-use');
  if (finish && !timely(finish)) reasons.push('finish-outside-window');
  const output = run?.execution.outputs.find(row => row.ref.output === requested);
  if (!output) reasons.push('missing-consumer-output');
  if (challenges.affecting(ids).length) reasons.push('disputed-use');

  const measures = new Set([policy.outcome.measure, ...policy.safeguards.map(test => test.measure)]);
  if (policy.when) measures.add(policy.when.measure);
  const evidence = entries.filter(record => record.kind === 'observation' && record.goal === goal &&
    observationTrial(record, byId) === trial && (record.measure === provenanceMeasure || measures.has(record.measure)));
  const readings = evidence.filter(record => finish && record.pos > finish.pos && timely(record) &&
    isDeepStrictEqual(record.source, output?.ref));
  function reserved(id, measure, label, valid) {
    if (!id) return;
    const first = evidence.find(record => record.actor === observer && record.measure === measure);
    if (first?.id !== id || !valid) reasons.push('invalid-reserved-' + label);
  }
  const clean = readings.filter(record => !challenges.affecting([record.id]).length);
  const contributors = new Set();
  function include(record) {
    contributors.add(record.id);
    if (!challenges.affecting([record.id]).length) ids.push(record.id);
  }
  function evaluate(test, label, id) {
    const compare = records => snapshot.trials.has(trial)
      ? check(test, { snapshot, trial, exclude, observationsFor: () => records })
      : { status: 'unknown', rows: [] };
    const { status, rows } = compare(readings);
    const undisputed = compare(clean).status;
    for (const row of rows) if (row.decision !== 'excluded') include(row.record);
    reserved(id, test.measure, label, rows.some(row => row.record.id === id && ['pass', 'fail'].includes(row.decision)));
    if (status !== undisputed) reasons.push('disputed-' + label);
    if (!['met', 'missed'].includes(status) || rows.some(row => row.decision === 'gap')) {
      reasons.push('unresolved-' + label);
    }
    return { test, status, rows, undisputed };
  }
  const applicability = policy.when ? evaluate({ ...policy.when, kind: 'value', op: 'eq', target: true },
    'applicability', consumer.applicability) : null;
  const outcome = evaluate(policy.outcome, 'outcome', consumer.outcome);
  const safeguards = policy.safeguards.map((test, i) => evaluate(test, 'safeguard', consumer.safeguards?.[i]));
  if (applicability?.status === 'missed') reasons.push('outside-condition');
  if (safeguards.some(row => row.status === 'missed')) reasons.push('failed-safeguard');

  const provenance = snapshot.trials.has(trial) ?
    useType({ ...snapshot, history: { ...snapshot.history, entries: readings } }, trial, exclude, challenges) :
    { type: 'unknown', evidence: [], reasons: ['missing-provenance'] };
  const eligible = provenance.evidence.filter(row => row.reasons.every(reason => reason === 'disputed-provenance'));
  for (const { record } of eligible) include(record);
  reserved(consumer.provenance, provenanceMeasure, 'provenance', eligible.some(row => row.record.id === consumer.provenance));
  if (measures.has(provenanceMeasure)) {
    provenance.type = 'unknown';
    provenance.reasons.push('overlapping-provenance');
  }
  if (provenance.type !== 'operational') reasons.push(provenance.type + '-provenance', ...provenance.reasons);
  const decisive = dependencies(snapshot, ids);
  const all = dependencies(snapshot, [...ids, ...contributors]);
  const citations = all.ids.map(id => byId.get(id))
    .filter(record => record.kind === 'observation' && !contributors.has(record.id));
  return {
    trial, execution: run?.digest ?? null, type: provenance.type, provenance, applicability, outcome, safeguards,
    measurements: run?.execution.result.measurements ?? [], actors: decisive.actors,
    evidence, citations, dependencies: decisive.ids, disputes: all.disputes, exclusions: [...exclude], reasons: unique(reasons),
  };
}

// Index the reported inputs of every start, even when a run is missing or
// failed. A binding supplied later can identify bytes behind an earlier alias.
function inventory({ snapshot, batch, audits }, item) {
  const { hashes } = batch;
  const { byId, entries } = snapshot.history;
  const runs = new Map(batch.runs);
  const controlled = new Map();
  for (const { sets, materials } of audits.values()) {
    for (const [id, run] of materials.controls.runs) runs.set(id, run);
    for (const set of [...sets, ...materials.priors.flatMap(item => item.sets)]) {
      const from = Math.min(...set.answers.map(answer => byId.get(answer.trial).pos));
      for (const input of [...set.inputs, ...set.answers.map(answer => answer.output)]) {
        if (input.scope === 'shared') continue;
        for (const key of [refKey(input.ref), input.sha256]) {
          controlled.set(key, Math.min(from, controlled.get(key) ?? Infinity));
        }
      }
    }
  }
  const advice = new Set(Object.values(item.consumers[0].advice ?? {}).map(input => input.sha256));
  const claims = new Map(), ancestry = new Map(), earlier = new Map();
  for (const entry of entries) {
    if (entry.kind === 'finish') {
      for (const output of entry.outputs) {
        const ref = { trial: entry.trial, output };
        const hash = hashes.get(refKey(ref));
        if (!hash) continue;
        if (!earlier.has(hash)) earlier.set(hash, []);
        earlier.get(hash).push(ref);
      }
    }
    if (entry.kind !== 'start') continue;
    const { id, inputs, pos } = entry;
    const run = runs.get(id);
    const reported = run ? checkedInputs(run.execution, hashes) : inputs?.map(ref => ({ ref }));
    const refs = [];
    claims.set(id, (reported ?? []).map(({ ref, sha256 }) => {
      const key = ref && refKey(ref);
      const verified = key && hashes.get(key);
      const digest = verified ?? sha256 ?? null;
      if (ref) refs.push(ref);
      // A newly named source may copy a plan derived from the answer.
      // Follow possible origins available at that start, never future outputs.
      if (ref?.source && !advice.has(digest)) refs.push(...(earlier.get(digest) ?? []));
      const exposure = controlled.get(key) <= pos || controlled.get(digest) <= pos;
      return { ref, sha256: digest, verified: !!verified, controlled: exposure };
    }));
    ancestry.set(id, { inputs: refs });
  }
  return { claims, ancestry, advice };
}

function trace(snapshot, { claims, ancestry }, id) {
  const { outputs } = producers(ancestry, id);
  const origins = unique([id, ...outputs.map(ref => ref.trial)]);
  const inputs = origins.flatMap(origin => (claims.get(origin) ?? []).map(input => ({ origin, ...input })));
  // Partial reports can reveal some identifiable uses while others remain unknown.
  const unknown = origins.filter(origin => snapshot.trials.get(origin)?.inputs === null);
  return {
    inputs, outputs, controlled: inputs.some(input => input.controlled),
    unknown: unique([...unknown, ...inputs.filter(row => !row.verified).map(row => row.origin)]),
  };
}

function protectedInputs({ snapshot }, index, slot, reasons) {
  const { outputs, inputs, controlled, unknown } = trace(snapshot, index, slot.trial);
  if (unknown.length) reasons.push('unknown-inputs');
  if (controlled) reasons.push('controlled-material');
  const [answer] = slot.inputs;
  const expected = refKey(answer.ref);
  if (outputs.some(ref => ref.output === answer.ref.output && refKey(ref) !== expected)) reasons.push('shared-answer');
  if (!inputs.some(row => row.origin === slot.trial && row.ref && refKey(row.ref) === expected)) {
    reasons.push('missing-direct-use');
  }
  return { outputs, inputs, unknown, controlled };
}

// The contribution is a named answer for work. For advice only the common
// answer identifies exposure. Neutral recommendations are reusable by design.
function otherUses(view, policy, pilot, item, index, afterPos, excluded) {
  const { snapshot, batch } = view;
  const { byId } = snapshot.history;
  const answers = item.producers.map(slot => {
    const key = refKey({ trial: slot.trial, output: slot.output.name });
    return { key, sha256: batch.hashes.get(key), side: slot.side, pos: byId.get(slot.finish)?.pos ?? Infinity };
  });
  const available = Math.min(...answers.map(row => row.pos));
  const reasons = [], extra = [], laterUses = [];
  for (const { id, goal } of snapshot.trials.values()) {
    const start = byId.get(id);
    const later = timeKey(start.at) >= timeKey(pilot.closesAt);
    if (!later && item.consumers.some(slot => slot.trial === id)) continue;
    const { inputs, unknown } = trace(snapshot, index, id);
    const sides = answers.filter(({ key, sha256 }) => inputs.some(input =>
      (input.ref && key === refKey(input.ref)) || (sha256 && !index.advice.has(sha256) && sha256 === input.sha256))).map(row => row.side);
    const possible = goal === policy.consumer.goal && unknown.some(origin => byId.get(origin).pos > available);
    if (!sides.length && (!possible || later)) continue;
    const row = { trial: id, goal, pos: start.pos, at: start.at, sides, inputs, unknown };
    if (later) {
      laterUses.push(row);
      continue;
    }
    const use = observeUse(view, policy, { trial: id }, excluded, { closesAt: pilot.closesAt });
    const outside = goal !== policy.consumer.goal || (use.applicability?.status === 'missed' &&
      use.applicability.undisputed === 'missed' && !use.reasons.includes('unresolved-applicability'));
    const prior = start.pos <= afterPos;
    if (possible) reasons.push('unknown-inputs');
    if (sides.length && !outside) reasons.push(prior ? 'prior-use' : 'extra-applicable-use');
    extra.push({ ...row, prior, outside, use });
  }
  return { reasons, extra, laterUses };
}

function paired(item, pair, role) {
  const [first, second] = item.consumers;
  const { incumbent, challenger } = pair;
  if (first.trial === second.trial || first.commission !== second.commission ||
      !isDeepStrictEqual(first.terms, second.terms) || !isDeepStrictEqual(first.instructions, second.instructions) ||
      !isDeepStrictEqual(first.settings, second.settings) || !isDeepStrictEqual(first.output, second.output)) return false;
  const [left, right] = [incumbent.inputs, challenger.inputs];
  if (left.length !== right.length || left.some((input, i) => input.path !== right[i].path)) return false;
  if (role === 'work') return left.length === 1 && incumbent.trial !== challenger.trial &&
    left[0].ref.trial === incumbent.trial && right[0].ref.trial === challenger.trial;
  return left.length === 2 && incumbent.trial === challenger.trial && isDeepStrictEqual(left[0], right[0]);
}

export function matchUses(view, policy, pilot, item, pair) {
  const { snapshot } = view;
  const afterPos = Math.max(pair.incumbent.pos ?? pilot.pos, pair.challenger.pos ?? pilot.pos);
  const window = { afterPos: pilot.pos, closesAt: pilot.closesAt };
  const index = inventory(view, item);
  const reasons = [], ids = [], actors = [];
  const excluded = new Set([...pair.actors, ...item.consumers.map(slot => slot.actor)]);
  const round = view.events.get(pilot.id)?.record.request.round;
  for (const { record } of view.events.values()) {
    if (record.request.id === round || (record.request.round === round && ['trial', 'adopt'].includes(record.action))) {
      excluded.add(record.request.actor);
    }
  }
  if (!paired(item, pair, policy.scope.role)) reasons.push('unmatched-inputs');
  const results = new Map();
  for (const slot of item.consumers) {
    const { recommendation } = pair[slot.side];
    const execution = executionFor(view, { ...slot, recommendation }, window, policy.ceilings);
    const use = observeUse(view, policy, slot, excluded, window);
    if (execution.start?.pos <= afterPos || execution.run?.execution.receipt.prefix.pos < afterPos) {
      use.reasons.push('before-both-findings');
    }
    const ancestry = protectedInputs(view, index, slot, use.reasons);
    use.reasons = unique([...execution.reasons, ...use.reasons]);
    reasons.push(...use.reasons);
    ids.push(...execution.dependencies, ...use.dependencies);
    actors.push(...use.actors);
    results.set(slot.side, { ...use, ancestry });
  }
  const others = otherUses(view, policy, pilot, item, index, afterPos, excluded);
  for (const row of others.extra) {
    if (row.goal !== policy.consumer.goal) continue;
    ids.push(...row.use.dependencies);
    if (row.outside) actors.push(...row.use.actors);
  }
  const evidence = dependencies(snapshot, ids);
  if (evidence.disputes.length) reasons.push('disputed-use');
  return {
    incumbent: results.get('incumbent'), challenger: results.get('challenger'),
    actors: unique(actors), dependencies: evidence.ids, disputes: evidence.disputes, extra: others.extra,
    laterUses: others.laterUses, reasons: unique([...reasons, ...others.reasons]),
  };
}
