function inputKey({ source, trial, output }) {
  return JSON.stringify(source === undefined ? [trial, output] : [source]);
}

export function work({ entries, byId }, { checkCommission }) {
  const trials = new Map();
  const attempts = new Map();

  for (const entry of entries) {
    if (entry.kind === 'start') {
      const { id, commission, actor, inputs, pos } = entry;
      const { goal, recipient, maxTrials, permitted } = byId.get(commission);
      const mandate = checkCommission(commission, pos);
      const reasons = [...mandate.reasons];
      const failures = [];

      if (actor === recipient) {
        const count = (attempts.get(commission) ?? 0) + 1;
        attempts.set(commission, count);
        if (count > maxTrials) failures.push(`Trial limit for commission ${commission} exhausted`);
      } else {
        failures.push(`Actor is not the recipient of commission ${commission}`);
      }

      // The reader verifies that each known input names a declared source or
      // an output in an earlier finish. A commission additionally limits use.
      if (inputs !== null) {
        const allowed = new Set(permitted.map(inputKey));
        for (const input of inputs) {
          if (!allowed.has(inputKey(input))) {
            const label = input.source === undefined
              ? `Output ${input.output} from trial ${input.trial}`
              : `Source ${input.source}`;
            failures.push(`${label} is not permitted by commission ${commission}`);
          }
        }
      }

      let status = mandate.status;
      if (failures.length) status = 'outside';
      reasons.push(...failures);
      if (inputs === null) {
        if (status === 'within') status = 'indeterminate';
        reasons.push('Actual inputs are unknown');
      }
      trials.set(id, {
        id, commission, goal, actor, status, reasons: [...new Set(reasons)], inputs, outputs: [], result: null,
      });
    }

    if (entry.kind === 'finish') {
      const trial = trials.get(entry.trial);
      if (entry.actor !== trial.actor) {
        const start = byId.get(entry.trial);
        throw new Error(`Review position ${entry.pos}, actor: expected the performer from start at position ${start.pos}`);
      }
      if (trial.result !== null) {
        const start = byId.get(entry.trial);
        throw new Error(`Review position ${entry.pos}, trial: start at position ${start.pos} already has a completion`);
      }
      trial.outputs = entry.outputs;
      trial.result = entry.result;
    }
  }

  return trials;
}

export function producers(trials, trialId) {
  const outputs = [];
  const unknown = [];
  const visitedOutputs = new Set();
  const visitedTrials = new Set();
  const pending = [];

  function follow(id) {
    if (visitedTrials.has(id)) return;
    visitedTrials.add(id);
    const inputs = trials.get(id)?.inputs;
    if (inputs === null) unknown.push(id);
    if (!inputs) return;
    for (let index = inputs.length - 1; index >= 0; index -= 1) {
      pending.push(inputs[index]);
    }
  }

  // Depth-first in recorded input order. The two visited sets let distinct
  // outputs of one trial appear while following that trial's inputs only once.
  follow(trialId);
  while (pending.length) {
    const input = pending.pop();
    if (input.source !== undefined) continue;
    const key = inputKey(input);
    if (visitedOutputs.has(key)) continue;
    visitedOutputs.add(key);
    outputs.push(input);
    follow(input.trial);
  }
  return { outputs, unknown };
}
