import { isDeepStrictEqual } from 'node:util';
import { openStudy } from '../benchmark/study.js';
import { sha256 } from '../kit/version.js';
import { bound, publish, through } from '../scorecard/history.js';
import { historyOf } from '../trial/history.js';
import { checkDirectory, jsonBytes, readFile, readJson, readUnder, seal, unseal } from '../trial/storage.js';
import { assign } from './assignments.js';
import { resolveSets } from './controls.js';
import { classify } from './coverage.js';
import { checkPartitions } from './freshness.js';
import { loadIndex, loadMaterials } from './materials.js';
import { packet } from './packet.js';
import { constructionTrials, registrationSchema } from './protocol.js';

const format = 'chthonios-evaluation/1';

// Recreate the private layout from declaration order, never from supplied paths.
// The benchmark already contains its original card, expectation and full schedule.
function privateIndex({ design, priors }) {
  const numbered = (kind, items) => items.map((_, i) => kind + '/' + (i + 1));
  return {
    format: 'chthonios-evaluation-materials/1',
    cards: numbered('cards', design.alternativeDigests),
    runs: numbered('runs', constructionTrials(design.sets)),
    priors: numbered('priors', priors),
  };
}

function retainRun(files, name, { dir, execution, digest, snapshot }) {
  const { receipt, result, outputs } = execution;
  const copy = (path, hash) => files.set(name + '/' + path, readUnder(dir, path, hash));
  files.set(name + '/execution.json', jsonBytes({ ...execution, digest }));
  files.set(name + '/review.jsonl', snapshot.bytes);
  copy('task.json', receipt.taskSha256);
  for (const input of receipt.request.inputs) copy('inputs/' + input.path, input.sha256);
  for (const [i, output] of result.outputs.entries()) copy('outputs/' + output.path, outputs[i].sha256);
}

async function retain(snapshot, materials) {
  const { study, design, cards, controls, priors } = materials;
  const index = privateIndex(materials);
  const successor = await through(snapshot, study.prefix.pos + 1);
  const files = new Map([
    ['study/benchmark.json', jsonBytes(study)], ['study/review.jsonl', successor.bytes],
  ]);
  for (const [i, name] of index.cards.entries()) files.set(name + '/card.json', jsonBytes(cards[i + 1]));
  for (const [i, name] of index.priors.entries()) files.set(name + '/evaluation.json', jsonBytes(priors[i]));
  const trials = constructionTrials(design.sets);
  for (const [i, name] of index.runs.entries()) retainRun(files, name, controls.runs.get(trials[i]));
  return files;
}

async function successor(snapshot, registration, target) {
  const { design, digest } = registration;
  const pos = snapshot.prefix.pos + 1;
  if (!Number.isSafeInteger(pos)) throw new Error('No safe review position available');
  const finding = {
    kind: 'finding', pos, id: design.id, actor: design.coordinator, at: design.at, target,
    method: 'evaluation/1/' + digest, interpretation: design.question,
    reason: design.beneficiary + '\n' + design.circumstances,
    uncertainty: design.limitations + '\n' + design.contraryResult,
    proposal: design.sets.length
      ? 'Review benchmark coverage, controlled decisions and independent evidence of subsequent use.'
      : 'Review historical coverage and subsequent use only. No controlled sample tests detection or equivalence.',
    supports: [], refutes: [],
  };
  const separator = snapshot.bytes.at(-1) === 10 ? [] : [Buffer.from('\n')];
  return historyOf(Buffer.concat([snapshot.bytes, ...separator, jsonBytes(finding)]));
}

async function build(snapshot, materials) {
  const { design, study, cards, priors } = materials;
  classify(snapshot, materials);
  const sets = resolveSets(snapshot, materials);
  checkPartitions(sets);
  const assignments = assign(snapshot, materials, sets);
  const files = await retain(snapshot, materials);
  const bindings = [...files].map(([path, bytes]) => ({ path, sha256: sha256(bytes) }));
  const registration = seal(registrationSchema.parse({
    format, design, prefix: snapshot.prefix, studyDigest: study.digest, cards: cards.map(card => card.digest),
    sets, priors: priors.map(prior => prior.digest), assignments, bindings,
  }));
  const next = await successor(snapshot, registration, study.design.id);
  return { registration, files, next };
}

export async function define({ review, study, design, materials, out }) {
  const snapshot = await historyOf(readFile(review));
  const benchmark = await openStudy(snapshot, study);
  const loaded = await loadMaterials(snapshot, benchmark, readJson(design), materials);
  const { registration, files, next } = await build(snapshot, loaded);
  files.set('evaluation.json', jsonBytes(registration));
  files.set('review.jsonl', next.bytes);
  publish(out, review, [study, design, materials, ...loaded.paths], files);
  return registration;
}

export async function openAudit(snapshot, dir) {
  checkDirectory(dir);
  const document = readJson(dir + '/evaluation.json');
  const body = registrationSchema.parse(unseal(document, format));
  const original = await bound(snapshot, body.prefix);
  const study = await openStudy(original, dir + '/study');
  const materials = await loadIndex(original, study, body.design, dir, privateIndex(body));
  const { registration, next } = await build(original, materials);
  if (!jsonBytes(registration).equals(jsonBytes(document))) {
    throw new Error('Evaluation differs from verified reconstruction');
  }
  // Compare the files themselves as well as the reconstructed objects. A
  // re-encoded document or an extended private run is a different attachment.
  for (const { path, sha256 } of registration.bindings) readUnder(dir, path, sha256);
  for (const bytes of [snapshot.bytes, readUnder(dir, 'review.jsonl')]) {
    if (!next.bytes.equals(bytes.subarray(0, next.prefix.length))) throw new Error('Evaluation successor prefix mismatch');
  }
  const finding = next.history.byId.get(registration.design.id);
  return { registration, materials, sets: registration.sets, assignments: registration.assignments, finding };
}

export async function prepare({ review, audit, number, out }) {
  if (!Number.isSafeInteger(number) || number < 1) throw new Error('Expected a positive assignment number');
  const { materials, sets, assignments } = await openAudit(await historyOf(readFile(review)), audit);
  const assignment = assignments[number - 1];
  if (!assignment) throw new Error('Unknown assignment number');
  const answer = sets.flatMap(set => set.answers).find(item => item.trial === assignment.trial);
  const { files, aliases, manifest, digest } = packet(materials, answer, assignment);
  if (digest !== assignment.digest || !isDeepStrictEqual(manifest, assignment.manifest)) {
    throw new Error('Packet differs from registered manifest');
  }
  const receipt = { number, id: assignment.id, aliases, responses: assignment.responses, manifest, digest };
  const retained = new Map([['receipt.json', jsonBytes(receipt)]]);
  for (const [name, bytes] of files) retained.set('work/' + name, bytes);
  publish(out, review, [audit], retained);
  return receipt;
}
