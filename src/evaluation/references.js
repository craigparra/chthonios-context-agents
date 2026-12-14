import { observationTrial, timeKey } from '../review/corpus.js';
import { measureOf } from '../scorecard/protocol.js';
import { checkedInputs, refKey } from '../trial/bindings.js';

const reference = 'evaluation/1/reference';

function reserved(measure) {
  return measure === reference || measure.startsWith(reference + '/');
}

export function referenceMeasures({ cards, design }) {
  const units = new Map();
  for (const { definition } of cards) {
    const { criteria, expectation } = definition;
    const tests = criteria.map(criterion => criterion.test);
    if (expectation) tests.push(expectation.test);
    if (expectation?.when) tests.push(expectation.when);
    for (const test of tests) {
      const measure = measureOf(test);
      if (reserved(measure)) throw new Error('Card measure collides with a reserved reference');
      if (test.kind !== 'judgement') continue;
      if (units.has(measure) && units.get(measure) !== test.unit) throw new Error('Conflicting rubric units');
      units.set(measure, test.unit);
    }
  }
  if (design.sets.length && (design.rubrics.length !== units.size ||
      design.rubrics.some(({ measure, unit }) => units.get(measure) !== unit))) {
    throw new Error('Rubric measures and units must match the registered cards');
  }
  return units;
}

function verifiedInputs({ execution }, hashes) {
  const permitted = new Set(execution.receipt.check.commission.permitted.map(refKey));
  const inputs = new Set();
  for (const { ref, sha256 } of checkedInputs(execution, hashes) ?? []) {
    if (ref && sha256 && permitted.has(refKey(ref)) && hashes.get(refKey(ref)) === sha256) inputs.add(refKey(ref));
  }
  return inputs;
}

export function references(snapshot, materials, answer, run, measures = referenceMeasures(materials)) {
  const { byId } = snapshot.history;
  const { design, controls } = materials;
  const { trial, evidenceAgent, referenceAgent } = answer;
  const { requested } = run.execution.receipt.check.commission;
  const output = refKey({ trial, output: requested });
  const inputs = verifiedInputs(run, controls.hashes);

  function direct(id, actor) {
    const record = byId.get(id);
    if (record?.kind !== 'observation' || record.actor !== actor || record.goal !== design.goal ||
        observationTrial(record, byId) !== trial || timeKey(record.at) > timeKey(design.at)) {
      throw new Error('Expected a prior direct observation by the designated agent for this trial');
    }
    return record;
  }

  const facts = answer.facts.map(id => {
    const fact = direct(id, evidenceAgent);
    const source = refKey(fact.source);
    if (source !== output && !inputs.has(source)) throw new Error('Fact lacks a verified input or answer source');
    if (reserved(fact.measure) || fact.measure.startsWith('judgement/') ||
        /^(evaluation\/1\/)?score(\/|$)/.test(fact.measure)) {
      throw new Error('Expected a fact without a reference, judgement or score');
    }
    return fact;
  });
  const pinned = new Map(facts.map(fact => [fact.id, fact]));
  function checkCitations(record) {
    for (const id of [...(record.supports ?? []), ...(record.refutes ?? [])]) {
      if (!pinned.has(id) || pinned.get(id).pos >= record.pos) throw new Error('Expected an earlier pinned fact');
    }
  }
  for (const fact of facts) checkCitations(fact);

  function label(id, measure) {
    const observation = direct(id, referenceAgent);
    if (observation.measure !== measure || observation.unit !== 'decision' || typeof observation.value !== 'boolean' ||
        refKey(observation.source) !== output) throw new Error('Invalid reference decision for the requested answer');
    checkCitations(observation);
    if (!observation.supports?.some(id => inputs.has(refKey(pinned.get(id).source)))) {
      throw new Error('Reference requires a supporting fact about an input used by this trial');
    }
    return observation;
  }
  const overall = label(answer.reference, reference);
  if (answer.rubricReferences.length !== measures.size) throw new Error('Expected one reference per rubric');
  const rubrics = answer.rubricReferences.map(({ measure, observation }) => {
    if (!measures.has(measure)) throw new Error('Unknown rubric reference');
    return { measure, observation: label(observation, reference + '/' + measure.slice('judgement/'.length)) };
  });
  return { overall, rubrics, facts };
}
