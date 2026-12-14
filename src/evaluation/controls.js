import { isDeepStrictEqual } from 'node:util';
import { refKey } from '../trial/bindings.js';
import { compareUse, prepared, reported } from '../trial/compare.js';
import { settingsSchema } from '../trial/protocol.js';
import { referenceMeasures, references } from './references.js';

const variants = ['original', 'damaged', 'equivalent'];
const settings = new Set(Object.keys(settingsSchema.shape));

function checkRoles({ history, trials }, { design, cards }) {
  const coordinators = [design.coordinator, design.applyingAgent];
  const curators = design.sets.map(set => set.curator);
  const answers = design.sets.flatMap(set => variants.map(variant => set[variant]));
  const performers = answers.map(answer => trials.get(answer.trial)?.actor);
  const checkers = design.checkers.map(checker => checker.actor);
  const judges = design.rubrics.flatMap(rubric => rubric.judges.map(judge => judge.actor));
  const evidence = answers.map(answer => answer.evidenceAgent);
  const authors = cards.map(card => card.definition.author);
  const referenceAgents = answers.map(answer => answer.referenceAgent);
  const excluded = new Set([history.header.panel]);
  function independent(actors, role) {
    for (const actor of actors) {
      if (history.participants.get(actor)?.type !== 'agent') throw new Error(role + ' must be a declared agent');
      if (excluded.has(actor)) throw new Error(role + ' must be independent');
    }
    for (const actor of actors) excluded.add(actor);
  }
  independent(coordinators, 'Coordinator and applying agent');
  independent(performers, 'Controlled performer');
  independent(checkers, 'Checker');
  independent(judges, 'Judge');
  // Authorship and prior participation are disclosed, and need not exclude a judge.
  for (const actor of [...curators, ...authors]) {
    if (history.participants.get(actor)?.type !== 'agent') throw new Error('Expected a declared agent');
    excluded.add(actor);
  }
  independent(evidence, 'Evidence agent');
  independent(referenceAgents, 'Reference agent');
}

// Check every known value, even when the original preparation has an unknown setting.
function compareConditions(uses) {
  const gaps = [];
  for (const [i, { trial, stage, use }] of uses.entries()) {
    for (const field of settings) {
      if (use.settings[field] == null) gaps.push({ trial, stage, field });
    }
    for (let j = 0; j < i; j++) {
      for (const { field, status } of compareUse(uses[j].use, use)) {
        if (status === 'changed' || (status === 'unknown' && !settings.has(field))) {
          throw new Error('Controlled trial condition is ' + status + ': ' + field);
        }
      }
    }
  }
  return gaps;
}

function resolveSet(snapshot, materials, set, measures) {
  const { design, controls } = materials;
  const commission = snapshot.history.byId.get(set.commission);
  if (commission?.kind !== 'commission' || commission.goal !== design.goal) {
    throw new Error('Expected a construction commission for the exact goal');
  }
  const inputs = set.inputs.map(({ ref, scope }) => {
    const sha256 = controls.hashes.get(refKey(ref));
    if (!sha256) throw new Error('Missing verified binding for a controlled input');
    return { ref, scope, sha256 };
  });
  const refs = inputs.map(input => input.ref);
  const instructions = controls.runs.get(set.original.trial)?.execution.receipt.request.instructions;
  const uses = [];
  const answers = variants.map(variant => {
    const answer = set[variant];
    const { trial } = answer;
    const record = snapshot.trials.get(trial);
    const run = controls.runs.get(trial);
    if (!run || record?.commission !== set.commission || record.goal !== design.goal ||
        record.status !== 'within' || record.result !== 'success') {
      throw new Error('Expected a successful authorised trial on the construction commission');
    }
    const { execution, digest } = run;
    const { receipt, authority, result, outputs } = execution;
    if (authority.status !== 'within' || result.result !== 'success') {
      throw new Error('Expected a successful authorised construction run');
    }
    const proposal = prepared(execution);
    if (!isDeepStrictEqual(proposal.refs, refs) || !isDeepStrictEqual(record.inputs, refs)) {
      throw new Error('Controlled inputs differ from the ordered declaration');
    }
    const { task, requested } = receipt.check.commission;
    if (task !== commission.task || requested !== commission.requested ||
        !isDeepStrictEqual(receipt.request.instructions, instructions)) {
      throw new Error('Controlled task, requested output or instructions differ');
    }
    uses.push({ trial, stage: 'prepared', use: proposal },
      { trial, stage: 'reported', use: reported(execution, controls.hashes) });
    const output = outputs.find(item => item.ref.output === commission.requested);
    if (!output) throw new Error('Missing requested controlled answer');
    const labels = references(snapshot, materials, answer, run, measures);
    if (labels.overall.value !== (variant !== 'damaged')) throw new Error('Contradictory overall reference');
    return { variant, trial, actor: record.actor, runDigest: digest, output, outputs, references: labels };
  });
  if (new Set(answers.map(answer => answer.output.sha256)).size !== answers.length) {
    throw new Error('Controlled answers must have distinct digests');
  }
  const gaps = compareConditions(uses);
  return { ...set, inputs, gaps, answers };
}

export function resolveSets(snapshot, materials) {
  const { design, study } = materials;
  const trials = new Set(study.slots.map(slot => slot.request.trial));
  const commissions = new Set(study.design.cases.map(item => item.commission));
  for (const set of design.sets) {
    if (commissions.has(set.commission)) throw new Error('Expected a dedicated construction commission');
    commissions.add(set.commission);
    for (const variant of variants) {
      const { trial } = set[variant];
      if (trials.has(trial)) throw new Error('Repeated or scheduled construction trial');
      trials.add(trial);
    }
  }
  checkRoles(snapshot, materials);
  const measures = referenceMeasures(materials);
  return design.sets.map(set => resolveSet(snapshot, materials, set, measures));
}
