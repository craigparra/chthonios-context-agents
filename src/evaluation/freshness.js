import { checkedInputs, mergeIndex, refKey } from '../trial/bindings.js';

function bindings({ inputs, answers }) {
  return [...inputs, ...answers.map(({ output }) => ({ ref: output.ref, sha256: output.sha256, scope: 'case' }))];
}

export function checkPartitions(sets) {
  const families = new Map(), refs = new Map(), hashes = new Map();
  function check(index, key, scope, { partition, family }) {
    const other = index.get(key);
    if (other && other.scope !== scope) throw new Error('Mixed shared and case-specific material');
    if (other && scope === 'case' && other.partition !== partition) throw new Error('Material split across partitions');
    if (other && scope === 'case' && other.family !== family) throw new Error('Material split across families');
    index.set(key, { scope, partition, family });
  }
  for (const set of sets) {
    const { family, partition } = set;
    if (families.has(family) && families.get(family) !== partition) throw new Error('Family split across partitions');
    families.set(family, partition);
    for (const { ref, sha256, scope } of bindings(set)) {
      check(refs, refKey(ref), scope, set);
      check(hashes, sha256, scope, set);
    }
  }
}

function reserve(set) {
  const refs = new Map(), hashes = new Map();
  for (const { ref, sha256, scope } of bindings(set)) {
    refs.set(refKey(ref), scope);
    hashes.set(sha256, scope);
  }
  return ({ ref, sha256, scope }) => {
    // Common context is reusable. A case or answer cannot become common
    // context by relabelling it in a different declaration.
    const matches = other => other === 'case' || (other === 'shared' && scope === 'case');
    if (ref && matches(refs.get(refKey(ref)))) return 'reference';
    if (matches(hashes.get(sha256))) return 'digest';
  };
}

// A binding may arrive after the actual use. Resolve it once for all starts,
// using only recorded use for the edges, never a preparation's offered list.
export function materialIndex({ study, controls, priors }, scheduledRuns = []) {
  const declared = study.conditions.flatMap(condition => condition.inputs);
  const prior = priors.flatMap(item => item.sets.flatMap(bindings));
  const runs = new Map([...controls.runs, ...scheduledRuns]);
  const index = mergeIndex([...declared, ...prior], [...runs.values()].flatMap(run => run.execution.index));
  const hashes = new Map(index.map(({ ref, sha256 }) => [refKey(ref), sha256]));
  const claims = new Map();
  for (const [trial, { execution }] of runs) claims.set(trial, checkedInputs(execution, hashes));
  const slots = new Map(study.slots.map(slot => [slot.request.trial, slot.caseId]));
  return { hashes, claims, slots };
}

function declarations({ history }, { materials, finding }, set, match, record) {
  const { study, priors } = materials;
  const pos = history.byId.get(study.design.id).pos;
  const families = new Map(study.design.cases.map(({ id, family }) => [id, family]));
  for (const { caseId, configuration, inputs } of study.conditions) {
    const row = { pos, caseId, configuration };
    if (families.get(caseId) === set.family) record(row, 'Benchmark family');
    for (const input of inputs) {
      const by = match(input);
      if (by) record({ ...row, ref: input.ref, sha256: input.sha256 }, 'Benchmark input ' + by);
    }
  }

  const supplied = new Map(priors.map(prior => [prior.design.id, prior]));
  for (const entry of history.entries) {
    if (entry.pos >= finding.pos) break;
    if (entry.kind !== 'finding' || !/^evaluation\/1\/[a-f0-9]{64}$/.test(entry.method)) continue;
    const prior = supplied.get(entry.id);
    const registration = { pos: entry.pos, evaluation: entry.id };
    if (!prior) {
      record(registration, 'Missing earlier evaluation declaration', 'unknown');
      continue;
    }
    for (const [i, previous] of prior.design.sets.entries()) {
      const row = { ...registration, set: previous.id };
      if (previous.family === set.family) record(row, 'Earlier evaluation family');
      for (const item of bindings(prior.sets[i])) {
        const by = match(item);
        if (by) record({ ...row, ref: item.ref, sha256: item.sha256 }, 'Earlier evaluation material ' + by);
      }
    }
  }
}

function uses({ history }, { hashes, claims, slots }, batch, set, match, record) {
  const own = new Map(set.answers.map(answer => [answer.trial, answer.output]));
  // Earlier overlap can invalidate freshness without disqualifying a real
  // consumer. Activate inputs at construction start and each answer at finish.
  const activeRefs = new Set(), activeHashes = new Set();
  function activate({ ref, sha256 }) {
    activeRefs.add(refKey(ref));
    activeHashes.add(sha256);
  }
  const ancestry = new Map();
  for (const entry of history.entries) {
    if (entry.kind === 'finish' && own.has(entry.trial)) activate(own.get(entry.trial));
    if (entry.kind === 'finish' && slots.has(entry.trial)) {
      // Output availability follows the finish, even for a trial that was
      // already under way at registration.
      const { trial, pos } = entry;
      const row = { trial, pos, caseId: slots.get(trial) };
      if (entry.outputs.length && !batch.runs.has(trial)) record(row, 'Missing benchmark run', 'unknown');
      for (const output of entry.outputs) {
        const ref = { trial, output };
        const sha256 = hashes.get(refKey(ref)) ?? null;
        const by = match({ ref, sha256, scope: 'case' });
        if (by) record({ ...row, ref, sha256 }, 'Benchmark output ' + by);
      }
    }
    if (entry.kind !== 'start') continue;
    const { id: trial, pos } = entry;
    const row = { trial, pos, ...(slots.has(trial) ? { caseId: slots.get(trial) } : {}) };
    const exempt = own.has(trial) && entry.commission === set.commission;
    if (exempt) {
      for (const input of set.inputs) if (input.scope === 'case') activate(input);
    }
    const inputs = claims.has(trial) ? claims.get(trial) : entry.inputs?.map(ref => ({ ref }));
    // Carry the origin's classification through descendants. Prefer exposure
    // to constructed material over an earlier match, and either over a gap.
    function witness(evidence, reason, status = 'reused') {
      if (!exempt) record({ ...row, ...evidence }, reason, status);
      const prior = ancestry.get(trial);
      if (prior?.status !== 'reused' || (!prior.controlled && evidence.controlled)) {
        ancestry.set(trial, { ...evidence, status });
      }
    }
    if (!inputs) witness({ origin: trial }, 'Unknown trial inputs', 'unknown');
    for (const input of inputs ?? []) {
      const { ref } = input;
      // A reported digest can reveal a match. Only a verified binding
      // can rule out a match under an otherwise unrelated reference.
      const verified = ref && hashes.get(refKey(ref));
      const sha256 = verified ?? input.sha256 ?? null;
      const by = match({ ref, sha256 });
      const direct = { origin: trial, ref, sha256 };
      if (by) {
        const controlled = activeHashes.has(sha256) || (!!ref && activeRefs.has(refKey(ref)));
        witness({ ...direct, controlled }, 'Recorded input ' + by);
      } else if (!verified) witness(direct, 'Incomplete input attribution', 'unknown');
      const previous = ancestry.get(ref?.trial);
      if (previous) {
        const { status, ...origin } = previous;
        witness({ ...origin, via: ref }, status === 'reused' ? 'Recorded input ancestry' : 'Incomplete input ancestry', status);
      }
    }
  }
}

export function freshness(snapshot, audit, batch) {
  const index = materialIndex(audit.materials, batch.runs);
  const results = new Map();
  for (const set of audit.sets) {
    const match = reserve(set);
    const reasons = new Set(), related = [];
    let status = 'fresh';
    if (!set.unseenReason) {
      status = 'unknown';
      reasons.add('No attestation of freshness');
    }
    function record(row, reason, evidence = 'reused') {
      const timing = row.pos < audit.finding.pos ? 'prior' : 'later';
      related.push({ ...row, timing, reason, status: evidence });
      if (timing === 'later') return;
      if (status !== 'reused') status = evidence;
      reasons.add(reason);
    }
    declarations(snapshot, audit, set, match, record);
    uses(snapshot, index, batch, set, match, record);
    results.set(set.id, { status, reasons: [...reasons], related: related.sort((a, b) => a.pos - b.pos) });
  }
  return results;
}
