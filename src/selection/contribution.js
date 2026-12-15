import { isDeepStrictEqual } from 'node:util';
import { adviceFor } from './advice.js';
import { dependencies } from './dependencies.js';
import { executionFor } from './execution.js';
import { freshness } from './freshness.js';

// Registration fixes the reusable differences. Bind each actual preparation
// to its own identity with the case material and the scheduled runtime seed.
function workConditions(policy, round, pilot, item) {
  const [left, right] = item.producers;
  const index = pilot.cases.findIndex(row => row.id === item.id);
  const reasons = [];
  if (left.trial === right.trial || left.commission !== right.commission ||
      !isDeepStrictEqual(left.terms, right.terms)) reasons.push('unpaired-work');
  const inputs = item.inputs.filter(row => row.scope === 'case').map(({ scope, ...input }) => input);
  for (const slot of item.producers) {
    const identity = round[slot.side];
    const { settings, runtimeSeeds } = identity;
    const expected = runtimeSeeds ? { ...settings, seed: runtimeSeeds[index % runtimeSeeds.length] } : settings;
    if (!isDeepStrictEqual(slot.inputs, [...inputs, ...identity.inputs]) ||
        !isDeepStrictEqual(slot.instructions, identity.instructions) || !isDeepStrictEqual(slot.settings, expected) ||
        slot.output.name !== policy.expectation.output) reasons.push('wrong-work-configuration');
  }
  if (policy.protected.some(name => !isDeepStrictEqual(left.settings[name], right.settings[name]))) {
    reasons.push('protected-setting-changed');
  }
  return reasons;
}

export function contributions(view, policy, round, pilot, item) {
  const window = { afterPos: pilot.pos, closesAt: pilot.closesAt };
  const role = policy.scope.role;
  const work = role === 'work';
  const reasons = work ? workConditions(policy, round, pilot, item) : [];
  const fresh = freshness(view, round, pilot).rows.find(row => row.phase === 'operational' && row.id === item.id);
  if (fresh.status !== 'fresh') reasons.push(...fresh.related.map(row => row.reason));

  const producers = new Map(item.producers.map(slot => {
    const execution = executionFor(view, slot, window, policy.ceilings);
    return [slot.side, { slot, execution, round, pilot }];
  }));
  const result = new Map();
  for (const { side } of item.decisions) {
    const common = producers.get(work ? side : 'common');
    const row = adviceFor(view, policy, item, common, side);
    if (work) {
      if (row.summary !== 'met') row.reasons.push('local-requirements-unmet');
      if (row.prediction?.status !== 'issued' ||
          !isDeepStrictEqual(row.prediction.expectation, policy.expectation)) row.reasons.push('missing-expectation');
    }
    if (row.reasons.length) row.status = 'unresolved';
    reasons.push(...row.reasons);
    result.set(side, row);
  }
  const [first, second] = result.values();
  if (first.pos !== null && second.pos !== null && first.pos >= second.pos) reasons.push('wrong-decision-order');
  const evidence = dependencies(view.snapshot, [...first.dependencies, ...second.dependencies]);
  return {
    family: item.family, status: reasons.length ? 'unresolved' : 'resolved',
    incumbent: result.get('incumbent'), challenger: result.get('challenger'),
    actors: [...new Set([...first.actors, ...second.actors])],
    dependencies: evidence.ids, disputes: evidence.disputes, freshness: fresh, reasons: [...new Set(reasons)],
  };
}
