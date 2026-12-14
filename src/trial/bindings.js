export function refKey(ref) {
  return JSON.stringify(ref.source === undefined ? [ref.trial, ref.output] : [ref.source]);
}

export function mergeIndex(prior, additions) {
  const bindings = new Map();
  for (const binding of [...prior, ...additions]) {
    const key = refKey(binding.ref);
    const existing = bindings.get(key);
    if (!existing) bindings.set(key, binding);
    else if (existing.sha256 !== binding.sha256) {
      throw new Error(`Conflicting SHA-256 bindings for ${JSON.stringify(binding.ref)}`);
    }
  }
  return [...bindings.values()];
}

function digestCheck(expected, reported) {
  if (reported === null || expected === undefined) return 'unknown';
  return expected === reported ? 'match' : 'mismatch';
}

// Keep the order and reported bytes even when a claim cannot identify a producer.
export function reportedInputs({ claims, gaps }) {
  const conflicts = new Set(gaps.filter(gap => gap.reason === 'conflict').map(gap => refKey(gap.ref)));
  return claims.map(({ ref, sha256, check }) => ({
    ref: check === 'mismatch' || (ref && conflicts.has(refKey(ref))) ? null : ref, sha256,
  }));
}

export function checkedInputs({ use, result }, hashes) {
  const inputs = result.inputs === null ? null : reportedInputs(use);
  // An independent chain can supply a binding unavailable at capture.
  for (const { ref, sha256 } of inputs ?? []) {
    if (ref === null || sha256 === null) continue;
    const expected = hashes.get(refKey(ref));
    if (expected !== undefined && expected !== sha256) {
      throw new Error('Reported SHA-256 mismatch for ' + JSON.stringify(ref));
    }
  }
  return inputs;
}

export function assessUse(receipt, result) {
  const gaps = [];
  const task = {
    sha256: result.taskSha256,
    reporter: result.reporter,
    check: digestCheck(receipt.taskSha256, result.taskSha256),
  };
  if (task.check !== 'match') gaps.push({ field: 'taskSha256', reason: task.check });
  if (result.inputs === null) {
    gaps.push({ field: 'inputs', reason: 'unknown' });
    return { inputs: null, claims: [], task, gaps };
  }

  const hashes = new Map(receipt.index.map(item => [refKey(item.ref), item.sha256]));
  const offers = new Map(receipt.request.inputs.map(({ ref }) => [refKey(ref), ref]));
  const reports = new Map();
  const claims = result.inputs.map(({ ref, sha256, reporter = result.reporter }) => {
    if (ref === null) {
      gaps.push({ field: 'inputs', ref, reason: 'unidentified' });
      return { ref, sha256, reporter, offered: null, check: 'unknown' };
    }
    const key = refKey(ref);
    if (!reports.has(key)) reports.set(key, { ref, digests: new Set() });
    if (sha256 !== null) reports.get(key).digests.add(sha256);
    const offered = offers.has(key);
    const check = digestCheck(hashes.get(key), sha256);
    if (!offered) gaps.push({ field: 'inputs', ref, reason: 'unoffered' });
    if (check !== 'match') {
      gaps.push({ field: 'inputs', ref, reason: sha256 !== null && check === 'unknown' ? 'unverified' : check });
    }
    return { ref, sha256, reporter, offered, check };
  });

  // A report cannot establish a binding, but two reports can contradict one another.
  let conflict = false;
  for (const { ref, digests } of reports.values()) {
    if (digests.size > 1) {
      conflict = true;
      gaps.push({ field: 'inputs', ref, reason: 'conflict' });
    }
  }

  // A partial list cannot rule out use of any remaining offer.
  const identified = claims.every(claim => claim.ref !== null);
  if (identified) {
    for (const [key, ref] of offers) {
      if (!reports.has(key)) gaps.push({ field: 'inputs', ref, reason: 'unused' });
    }
  }
  const inputs = identified && !conflict && claims.every(claim => claim.check !== 'mismatch')
    ? claims.map(claim => claim.ref) : null;
  return { inputs, claims, task, gaps };
}
