import { compareText, sha256 } from '../kit/version.js';
import { refKey } from '../trial/bindings.js';
import { checkNames, jsonBytes, readUnder } from '../trial/storage.js';

function manifestOf(files) {
  checkNames(files.keys());
  return [...files.keys()].sort(compareText).map(name => [name, sha256(files.get(name))]);
}

export function packetDigest(files) {
  return sha256(jsonBytes(manifestOf(files)));
}

function instructionsFor({ design, cards }, answer, assignment, aliases) {
  const { id, actor, role, responses } = assignment;
  if (role === 'checker') {
    const { instructions } = design.checkers.find(checker => checker.actor === actor);
    const measurements = responses.map(({ measure, unit }) => ({ measure, unit }));
    return { id, instructions, measurements };
  }
  const { card, key } = responses[0].criteria[0];
  const { definition } = cards.find(item => item.digest === card);
  const { rubric } = definition.criteria.find(criterion => criterion.key === key).test;
  const names = new Map(Object.entries(aliases.sources).map(([name, ref]) => [refKey(ref), name]));
  const facts = answer.references.facts.map((fact, index) => {
    const citation = 'fact-' + (index + 1);
    aliases.citations[citation] = fact.id;
    const source = names.get(refKey(fact.source));
    if (!source) throw new Error('Fact source is outside the packet');
    const { measure, value, unit, denominator, reason } = fact;
    return { citation, source, measure, value, unit, ...(denominator === undefined ? {} : { denominator }), reason };
  });
  return { id, rubric, facts };
}

// The harness must inspect free text and embedded content for clues and verify
// the work files against the private manifest before each isolated session.
export function packet(materials, answer, assignment) {
  if (assignment.trial !== answer.trial) throw new Error('Assignment is for a different answer');
  const { dir, execution } = materials.controls.runs.get(answer.trial);
  const { receipt, result } = execution;
  const { task, requested, instructions } = JSON.parse(readUnder(dir, 'task.json', receipt.taskSha256));
  const { ancestors, goal } = materials.terms;
  const constraints = [...new Set([...ancestors, goal].flatMap(term => term.constraints))];
  const files = new Map([['task.json', jsonBytes({ task, requested, instructions, constraints })]]);
  const aliases = { sources: {}, citations: {} };
  for (const [index, { ref, path, sha256 }] of receipt.request.inputs.entries()) {
    const name = 'inputs/' + (index + 1);
    files.set(name, readUnder(dir, 'inputs/' + path, sha256));
    aliases.sources[name] = ref;
  }
  const output = result.outputs.find(item => item.name === requested);
  files.set('answer', readUnder(dir, 'outputs/' + output.path, answer.output.sha256));
  aliases.sources.answer = answer.output.ref;
  files.set('instructions.json', jsonBytes(instructionsFor(materials, answer, assignment, aliases)));
  const manifest = manifestOf(files);
  return { files, manifest, digest: sha256(jsonBytes(manifest)), aliases };
}
