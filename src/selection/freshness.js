import { sequence } from '../benchmark/sequence.js';
import { timeKey } from '../review/corpus.js';
import { checkedInputs, refKey } from '../trial/bindings.js';

function controlled(set) {
  return [...set.inputs, ...set.answers.map(({ output }) => ({ ...output, scope: 'case' }))];
}

// Each earlier registration matters, including an abandoned round or a study
// outside the selected scope. Never infer the inventory from the index alone.
function inventory({ snapshot, studies, audits, events }, round) {
  const prior = new Map();
  for (const { materials } of audits.values()) {
    for (const item of materials.priors) prior.set(item.design.id, item);
  }
  const declarations = [], benchmarks = new Set(), pilots = [];
  const cited = new Set(round.explored.flatMap(item => item.studies));
  for (const { kind, method, id: origin, pos } of snapshot.history.entries) {
    if (kind !== 'finding') continue;
    const add = (family, inputs = []) => declarations.push({ origin, pos, family, inputs });
    const missing = () => declarations.push({ origin, pos, missing: true });
    if (/^benchmark\/1\/[a-f0-9]{64}$/.test(method)) {
      if (pos < round.registeredPos) cited.delete(origin);
      const study = studies.get(origin);
      if (!study) {
        missing();
        continue;
      }
      const families = new Map(study.design.cases.map(item => [item.id, item.family]));
      for (const { caseId, inputs } of study.conditions) add(families.get(caseId), inputs);
      for (const slot of study.slots) benchmarks.add(slot.request.trial);
    } else if (/^evaluation\/1\/[a-f0-9]{64}$/.test(method)) {
      // A verified audit can retain the exact earlier declaration without
      // retaining that earlier audit's full private tree.
      const audit = audits.get(origin)?.registration ?? prior.get(origin);
      if (!audit) {
        missing();
        continue;
      }
      for (const [i, set] of audit.sets.entries()) add(audit.design.sets[i].family, controlled(set));
      // An encounter named by this same audit can predate its control.
      for (const { observation, family } of audit.design.encounters) {
        const entry = snapshot.history.byId.get(observation);
        if (entry?.kind !== 'observation' || entry.pos >= pos) missing();
        else declarations.push({ origin: observation, pos: entry.pos, family, inputs: [] });
      }
    } else if (/^selection\/1\/(define|register|trial)\/[a-f0-9]{64}\/[a-f0-9]{64}$/.test(method)) {
      const record = events.get(origin)?.record;
      if (!record) {
        missing();
        continue;
      }
      if (record.action === 'register') {
        for (const item of record.request.attestations) add(item.family);
      } else if (record.action === 'trial') {
        const pilot = record.result.pilot;
        if (!pilot) {
          missing();
          continue;
        }
        pilots.push(pilot);
        for (const item of pilot.cases) add(item.family, item.inputs);
      } else if (record.request.starting.role === 'work') {
        add(null, record.request.starting.inputs.map(input => ({ ...input, scope: 'shared' })));
      }
    }
  }
  declarations.sort((a, b) => a.pos - b.pos);
  return { declarations, benchmarks, pilots, cited };
}

// Apply bindings from the entire verified view to *reported* uses at their
// original starts. A later attachment can identify a previously unknown alias.
function actualInputs({ snapshot, batch, audits }, pilots) {
  const hashes = new Map(batch.hashes);
  for (const pilot of pilots) {
    for (const { inputs } of pilot.cases) {
      for (const { ref, sha256 } of inputs) {
        const key = refKey(ref);
        if (hashes.has(key) && hashes.get(key) !== sha256) throw new Error('Conflicting operational input binding');
        hashes.set(key, sha256);
      }
    }
  }
  const runs = new Map(batch.runs);
  for (const { materials } of audits.values()) {
    for (const [id, run] of materials.controls.runs) runs.set(id, run);
  }
  const claims = new Map();
  for (const entry of snapshot.history.entries) {
    if (entry.kind !== 'start') continue;
    const run = runs.get(entry.id);
    claims.set(entry.id, run ? checkedInputs(run.execution, hashes) : entry.inputs?.map(ref => ({ ref })) ?? null);
  }
  return { hashes, claims, runs };
}

function reserve(inputs) {
  const refs = new Map(), hashes = new Map();
  for (const { ref, sha256, scope } of inputs) {
    if (hashes.has(sha256) && hashes.get(sha256) !== scope) throw new Error('Mixed shared and case-specific bytes');
    refs.set(refKey(ref), scope);
    hashes.set(sha256, scope);
  }
  return ({ ref, sha256, scope }) => {
    // Actual use of common context is fine. A declaration that turns
    // case-specific bytes into shared context (or vice versa) is not.
    const conflict = other => other === 'case' || (other === 'shared' && scope === 'case');
    if (ref && conflict(refs.get(refKey(ref)))) return 'reference';
    if (conflict(hashes.get(sha256))) return 'digest';
  };
}

function reservations(snapshot, study, round, audit, pilot) {
  const { byId } = snapshot.history;
  const attested = new Set(round.attestations.filter(item => item.reason.trim()).map(item => item.family));
  const { byNumber } = sequence(snapshot, study.slots);
  const answers = new Map(), plans = new Map();
  for (const { request, family, number } of study.slots) {
    const state = byNumber.get(number);
    if (!state.start || state.premature || state.blocked || state.start.pos <= round.registeredPos) continue;
    answers.set(request.trial, byId.get(request.commission).requested);
    if (!plans.has(family)) plans.set(family, new Map());
    plans.get(family).set(request.trial, request.inputs);
  }

  const samples = [];
  function sample(phase, registration, id, family, inputs, attestation, planned, pos, closesAt) {
    // An intervening exposure can compromise later attempts in the family.
    // A genuinely subsequent use cannot change the earlier decision.
    let through = pos;
    for (const trial of planned.keys()) {
      const start = byId.get(trial);
      if (start?.kind === 'start' && timeKey(start.at) < timeKey(closesAt)) through = Math.max(through, start.pos);
    }
    samples.push({
      phase, registration, id, family, inputs, attestation, planned, pos, through,
      answers: phase === 'benchmark' ? answers : null,
    });
  }
  for (const { caseId, family } of round.cases) {
    const inputs = study.conditions.filter(condition => condition.caseId === caseId).flatMap(row => row.inputs);
    sample('benchmark', round.studyId, caseId, family, inputs, attested.has(family), plans.get(family) ?? new Map(),
      round.registeredPos, round.qualifiesAt);
  }
  for (const { id, family } of round.controls) {
    const set = audit.sets.find(item => item.id === id);
    const construction = new Map(set.answers.map(answer => [answer.trial, set.inputs]));
    sample('control', round.auditId, id, family, controlled(set), attested.has(family) && set.unseenReason?.trim(),
      construction, round.registeredPos, round.qualifiesAt);
  }
  for (const { id, family, inputs, starts, attestation } of pilot?.cases ?? []) {
    const planned = new Map();
    for (const trial of starts) {
      const start = byId.get(trial);
      if (start?.kind === 'start' && start.pos > pilot.pos) planned.set(trial, inputs);
    }
    sample('operational', pilot.id, id, family, inputs, attestation?.trim(), planned, pilot.pos, round.trialClosesAt);
  }
  return samples;
}

function declarationsFor(sample, index, pilot, match, record) {
  for (const origin of index.cited) record({ origin, pos: null }, 'missing-registration', 'unknown');
  function check({ origin, pos, family, inputs, missing }) {
    if (missing) {
      record({ origin, pos }, 'missing-registration', 'unknown');
      return;
    }
    if (family === sample.family) record({ origin, pos, match: 'family' }, 'reused-family');
    for (const input of inputs) {
      const by = match(input);
      if (by) record({ origin, pos, ref: input.ref, sha256: input.sha256, match: by }, 'reused-' + by);
    }
  }
  for (const item of index.declarations) {
    if (item.pos >= sample.pos) break;
    if (item.origin !== sample.registration) check(item);
  }
  if (sample.phase === 'operational') {
    for (const item of pilot.cases) {
      if (item.id !== sample.id) check({ ...item, origin: item.id, pos: pilot.pos });
    }
  }
}

// Walk actual input ancestry once per producer per start. Keep the root
// consumer's path, but date the match at the ancestor that read the bytes.
function trace(start, sample, { byId, hashes, claims }, match, record) {
  const visited = new Set();
  const pending = [{ entry: start, parent: null }];
  while (pending.length) {
    const { entry, parent } = pending.pop();
    const { id: origin, pos } = entry;
    if (visited.has(origin)) continue;
    visited.add(origin);
    const inputs = claims.get(origin);
    const planned = parent === null ? sample.planned.get(origin) : null;
    function report(reason, status, details = {}) {
      const path = [];
      if (details.ref) path.push(details.ref);
      for (let cursor = parent; cursor; cursor = cursor.parent) path.push(cursor.ref);
      record({ trial: start.id, origin, pos, path: path.reverse(), ...details }, reason, status);
    }
    if (!inputs) report('unknown-inputs', 'unknown');
    for (const input of inputs ?? []) {
      const { ref } = input;
      if (ref?.trial && sample.answers?.get(ref.trial) === ref.output) continue;
      const key = ref && refKey(ref);
      const verified = key && hashes.get(key);
      const sha256 = verified ?? input.sha256 ?? null;
      const assigned = key && planned?.some(item => refKey(item.ref) === key && item.sha256 === sha256);
      const by = match({ ref, sha256 });
      if (!assigned && by) report('reused-' + by, 'reused', { ref, sha256, match: by });
      else if (!verified) report('unknown-input-binding', 'unknown', { ref, sha256 });
      if (!ref?.trial) continue;
      const producer = byId.get(ref.trial);
      // Only the direct handover within the scheduled pair crosses this
      // boundary. An extra reader still traces back to the original inputs.
      if (sample.phase === 'operational' && planned && sample.planned.has(producer.id) &&
          byId.get(producer.commission).requested === ref.output) continue;
      pending.push({ entry: producer, parent: { ref, parent } });
    }
  }
}

function checkSample(sample, index, pilot) {
  const { phase, family, id, registration, pos } = sample;
  const related = [];
  const match = reserve(sample.inputs);
  function record(evidence, reason, status = 'reused') {
    related.push({ ...evidence, reason, status });
  }
  if (!sample.attestation) record({ origin: registration, pos }, 'missing-attestation', 'unknown');
  declarationsFor(sample, index, pilot, match, record);
  for (const entry of index.entries) {
    if (entry.pos >= sample.through) break;
    if (entry.kind === 'start') trace(entry, sample, index, match, record);
    if (entry.kind !== 'finish' || entry.pos >= pos || sample.planned.has(entry.trial)) continue;
    if (entry.outputs.length && index.benchmarks.has(entry.trial) && !index.runs.has(entry.trial)) {
      record({ origin: entry.trial, pos: entry.pos }, 'missing-benchmark-run', 'unknown');
    }
    for (const output of entry.outputs) {
      const ref = { trial: entry.trial, output };
      const sha256 = index.hashes.get(refKey(ref)) ?? null;
      const row = { origin: entry.trial, pos: entry.pos, ref, sha256 };
      const by = match({ ref, sha256, scope: 'case' });
      if (by) record({ ...row, match: by }, 'reused-' + by);
    }
  }
  related.sort((a, b) => a.pos - b.pos || (b.path?.length ?? 0) - (a.path?.length ?? 0));
  const strongest = related.find(row => row.status === 'reused') ?? related[0];
  return {
    phase, partition: phase === 'operational' ? 'operational' : 'held-out', id, family,
    status: 'fresh', origin: null, pos: null, match: null, path: [], ref: null, sha256: null, reason: null,
    ...strongest, related,
  };
}

export function freshness(view, round, pilot = null) {
  const { snapshot, audits, studies } = view;
  const index = inventory(view, round);
  const actual = actualInputs(view, pilot ? [...index.pilots, pilot] : index.pilots);
  const context = { ...index, ...actual, entries: snapshot.history.entries, byId: snapshot.history.byId };
  const samples = reservations(snapshot, studies.get(round.studyId), round, audits.get(round.auditId), pilot);
  const rows = samples.map(sample => checkSample(sample, context, pilot));
  const reasons = [...new Set(rows.flatMap(row => row.related.map(item => item.reason)))];
  return { rows, reasons };
}
