import { isDeepStrictEqual } from 'node:util';
import { compareText, sha256 } from '../kit/version.js';
import { refKey } from '../trial/bindings.js';
import { requestSchema, settingsSchema } from '../trial/protocol.js';
import { checkNames, jsonBytes } from '../trial/storage.js';

const hash = value => sha256(jsonBytes(value));
const withoutScope = ({ ref, path, sha256 }) => ({ ref, path, sha256 });

function replacementsFor(candidates, inputsByCase) {
  return candidates.map(candidate => {
    const byCase = new Map();
    for (const { caseId, path, ref, sha256 } of candidate.replacements ?? []) {
      if (!inputsByCase.get(caseId)?.has(path)) {
        throw new Error('Unknown replacement target ' + JSON.stringify([caseId, path]));
      }
      if (!byCase.has(caseId)) byCase.set(caseId, new Map());
      byCase.get(caseId).set(path, { ref, sha256 });
    }
    return byCase;
  });
}

function differencesBetween(baseline, candidate) {
  const differences = [];
  if (!isDeepStrictEqual(baseline.instructions, candidate.instructions)) {
    differences.push({ field: 'instructions', baseline: baseline.instructions, candidate: candidate.instructions });
  }
  for (const name of Object.keys(settingsSchema.shape)) {
    const left = baseline.settings[name];
    const right = candidate.settings[name];
    if (isDeepStrictEqual(left, right)) continue;
    if (left === undefined) throw new Error('Cannot change unknown baseline setting ' + name);
    differences.push({ field: 'settings.' + name, baseline: left, candidate: right });
  }
  for (const [index, left] of baseline.inputs.entries()) {
    const right = candidate.inputs[index];
    if (left.sha256 === right.sha256) continue;
    differences.push({
      field: 'inputs', path: left.path,
      baseline: { ref: left.ref, sha256: left.sha256 },
      candidate: { ref: right.ref, sha256: right.sha256 },
    });
  }
  return differences;
}

function resolveConditions(design) {
  const inputsByCase = new Map(design.cases.map(item => [item.id, new Set(item.inputs.map(input => input.path))]));
  const replacements = replacementsFor(design.candidates, inputsByCase);
  const byCase = new Map();
  const refs = new Map();
  const hashes = new Map();

  function checkInputs(item, inputs) {
    checkNames(inputs.map(input => input.path));
    for (const { ref, sha256, scope } of inputs) {
      const key = refKey(ref);
      if (refs.has(key) && refs.get(key) !== sha256) {
        throw new Error('Conflicting SHA-256 bindings for ' + JSON.stringify(ref));
      }
      refs.set(key, sha256);
      // A reference has just one digest. Checking the digest's scope also checks every alias of those bytes.
      const family = scope === 'shared' ? null : item.family;
      if (hashes.has(sha256) && hashes.get(sha256) !== family) {
        throw new Error('Input bytes cross case families or mix shared and case-specific scope: ' + sha256);
      }
      hashes.set(sha256, family);
    }
  }

  for (const item of design.cases) {
    const { inputs } = item;
    const { id, instructions, settings } = design.baseline;
    const baseline = { caseId: item.id, configuration: id, inputs, instructions, settings, differences: [] };
    checkInputs(item, inputs);
    const candidates = design.candidates.map((candidate, index) => {
      const byPath = replacements[index].get(item.id);
      const condition = {
        caseId: item.id, configuration: candidate.id,
        inputs: byPath ? inputs.map(input => ({ ...input, ...byPath.get(input.path) })) : inputs,
        instructions: candidate.instructions ?? instructions,
        settings: { ...settings, ...candidate.settings },
      };
      checkInputs(item, condition.inputs);
      const differences = differencesBetween(baseline, condition);
      if (!differences.length) {
        throw new Error('No effective change for candidate and case ' + JSON.stringify([candidate.id, item.id]));
      }
      return { ...condition, differences };
    });
    byCase.set(item.id, [baseline, ...candidates]);
  }
  return byCase;
}

function nextIdentity(ids, id) {
  if (ids.has(id)) throw new Error('Benchmark identity collision for ' + JSON.stringify(id));
  ids.add(id);
}

export function schedule(design, history) {
  const configurationCount = design.candidates.length + 1;
  const slotCount = design.cases.length * configurationCount * design.repetitions;
  if (!Number.isSafeInteger(slotCount) || slotCount > 0xffff_ffff) {
    throw new Error('Benchmark schedule has too many slots');
  }

  const { header, byId } = history;
  const ids = new Set([header.corpus, ...header.participants.map(item => item.id),
    ...header.sources.map(item => item.id), ...byId.keys()]);
  nextIdentity(ids, design.id);

  const conditions = resolveConditions(design);
  const cases = design.cases.map(item => {
    const commission = byId.get(item.commission);
    if (commission?.kind !== 'commission') throw new Error('Unknown case commission ' + JSON.stringify(item.commission));
    return {
      ...item, actor: commission.recipient,
      order: hash([design.scheduleSeed, 'case', item.id]),
      first: Number.parseInt(hash([design.scheduleSeed, 'start', item.id]).slice(0, 8), 16),
    };
  });
  const slots = [];
  for (const partition of ['development', 'held-out']) {
    const ordered = cases.filter(item => item.partition === partition)
      .sort((a, b) => compareText(a.order, b.order) || compareText(a.id, b.id));
    for (let round = 0; round < design.repetitions; round++) {
      for (let index = 0; index < ordered.length; index++) {
        const item = ordered[(index + round) % ordered.length];
        const related = conditions.get(item.id);
        for (let offset = 0; offset < configurationCount; offset++) {
          const condition = related[(item.first + round + offset) % configurationCount];
          const number = slots.length + 1;
          const trial = 'benchmark-' + hash([design.corpus, design.id, number]);
          nextIdentity(ids, trial);
          const { inputs, instructions, settings, configuration } = condition;
          const { at, ...request } = requestSchema.parse({
            format: 'chthonios-trial-request/1', corpus: design.corpus, trial,
            commission: item.commission, actor: item.actor, at: design.at,
            reason: design.hypothesis, intent: 'initial',
            inputs: inputs.map(withoutScope), instructions,
            settings: design.runtimeSeeds ? { ...settings, seed: design.runtimeSeeds[round] } : settings,
          });
          slots.push({
            number, caseId: item.id, family: item.family, partition, repetition: round + 1, configuration, request,
          });
        }
      }
    }
  }
  return { conditions: [...conditions.values()].flat(), slots };
}
