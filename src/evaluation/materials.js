import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { timeKey } from '../review/corpus.js';
import { reviewGoal } from '../review/report.js';
import { verifyCard } from '../scorecard/card.js';
import { bound } from '../scorecard/history.js';
import { replayBatch } from '../scorecard/replay.js';
import { checkedInputs, mergeIndex, refKey } from '../trial/bindings.js';
import { verifyPrefix } from '../trial/history.js';
import { inputSchema } from '../trial/protocol.js';
import { checkDirectory, checkNames, readJson, unseal } from '../trial/storage.js';
import { constructionTrials, designSchema, materialsSchema, registrationSchema } from './protocol.js';

function checkRegistration({ history }, design) {
  if (design.corpus !== history.header.corpus) throw new Error('Review corpus mismatch');
  for (const actor of [design.coordinator, design.applyingAgent]) {
    if (history.participants.get(actor)?.type !== 'agent') throw new Error('Expected a declared agent');
  }
  if (timeKey(design.at) < timeKey(history.cutoff.at)) throw new Error('Registration precedes the review cutoff');
  const { goal, ancestors } = reviewGoal(history, design.goal);
  return { goal, ancestors, directive: ancestors[0] ?? goal };
}

function checkStudy(snapshot, design, study) {
  const { history } = snapshot;
  if (history.participants.has(design.id) || history.header.corpus === design.id ||
      history.header.sources.some(source => source.id === design.id) || history.byId.has(design.id)) {
    throw new Error('Evaluation ID is already in use');
  }
  if (study.digest !== design.studyDigest) throw new Error('Benchmark digest mismatch');
  if (study.design.goal !== design.goal || study.design.corpus !== design.corpus) throw new Error('Benchmark goal mismatch');
  unseal(study, 'chthonios-benchmark/1');
  verifyPrefix(snapshot, study.prefix);
  const finding = history.byId.get(study.design.id);
  if (finding?.kind !== 'finding' || finding.target !== design.goal || finding.method !== 'benchmark/1/' + study.digest) {
    throw new Error('Expected the benchmark registration finding');
  }
  if (timeKey(design.at) < timeKey(study.design.at)) throw new Error('Registration precedes the benchmark');
}

async function cardsFor(snapshot, design, study, dirs) {
  const wanted = new Set(design.alternativeDigests);
  if (wanted.has(study.card.digest)) throw new Error('Duplicate study card');
  const cards = new Map([[study.card.digest, study.card]]);
  for (const dir of dirs) {
    const card = await verifyCard(readJson(dir + '/card.json'), snapshot);
    if (!wanted.delete(card.digest)) throw new Error('Unexpected or duplicate alternative card');
    cards.set(card.digest, card);
  }
  if (wanted.size) throw new Error('Missing alternative card');
  for (const { definition } of cards.values()) {
    if (definition.goal !== design.goal || definition.corpus !== design.corpus) throw new Error('Card goal mismatch');
    if (timeKey(design.at) < timeKey(definition.at)) throw new Error('Registration precedes a card definition');
  }
  return [study.card, ...design.alternativeDigests.map(digest => cards.get(digest))];
}

async function runsFor(snapshot, design, study, dirs) {
  const trials = new Set(constructionTrials(design.sets));
  const controls = await replayBatch(snapshot, [], dirs, trials);
  if (controls.runs.size !== trials.size) throw new Error('Missing construction run');
  const runs = [...controls.runs.values()];
  const bindings = mergeIndex(study.conditions.flatMap(row => row.inputs), runs.flatMap(run => run.execution.index));
  const hashes = new Map(bindings.map(({ ref, sha256 }) => [refKey(ref), sha256]));
  for (const { execution } of runs) checkedInputs(execution, hashes);
  return controls;
}

function checkPriorSets({ history, trials }, design, sets) {
  if (sets.length !== design.sets.length) throw new Error('Missing prior sample');
  const digest = inputSchema.shape.sha256;
  for (const [i, set] of design.sets.entries()) {
    const { inputs, answers } = sets[i];
    const commission = history.byId.get(set.commission);
    if (commission?.kind !== 'commission' || commission.goal !== design.goal) throw new Error('Invalid prior commission');
    if (!Array.isArray(inputs) || inputs.length !== set.inputs.length || set.inputs.some(({ ref, scope }, index) =>
      !isDeepStrictEqual(inputs[index].ref, ref) || inputs[index].scope !== scope ||
      !digest.safeParse(inputs[index].sha256).success)) throw new Error('Invalid prior input bindings');
    const declared = set.inputs.map(({ ref }) => ref);
    const variants = [set.original, set.damaged, set.equivalent];
    if (!Array.isArray(answers) || answers.length !== variants.length) throw new Error('Missing prior answers');
    for (const [index, { trial }] of variants.entries()) {
      const record = trials.get(trial);
      if (record?.commission !== set.commission || record.status !== 'within' || record.result !== 'success' ||
          !record.outputs.includes(commission.requested)) throw new Error('Invalid prior trial');
      if (!isDeepStrictEqual(record.inputs, declared)) throw new Error('Prior trial inputs differ from declaration');
      const answer = answers[index];
      const ref = { trial, output: commission.requested };
      if (answer.trial !== trial || !isDeepStrictEqual(answer.output?.ref, ref) ||
          !digest.safeParse(answer.output.sha256).success) throw new Error('Invalid prior output binding');
    }
  }
}

// Only the sealed declaration is needed for exposure checks. Never follow its attachments.
async function earlier(snapshot, dir) {
  const document = readJson(dir + '/evaluation.json');
  const { prefix, design, studyDigest, sets } = registrationSchema.parse(unseal(document, 'chthonios-evaluation/1'));
  const original = await bound(snapshot, prefix);
  const { byId, entries } = snapshot.history;
  const finding = entries.find(entry => entry.pos > prefix.pos);
  const benchmark = byId.get(finding?.target);
  if (finding?.kind !== 'finding' || finding.pos !== prefix.pos + 1 || finding.id !== design.id ||
      finding.actor !== design.coordinator || finding.at !== design.at || finding.method !== 'evaluation/1/' + document.digest ||
      benchmark?.kind !== 'finding' || benchmark.target !== design.goal || benchmark.method !== 'benchmark/1/' + design.studyDigest) {
    throw new Error('Prior evaluation finding mismatch');
  }
  if (studyDigest !== design.studyDigest) throw new Error('Invalid prior evaluation declaration');
  checkRegistration(original, design);
  checkPriorSets(original, design, sets);
  return document;
}

export async function loadMaterials(snapshot, study, declaration, indexPath) {
  return loadIndex(snapshot, study, declaration, path.dirname(indexPath), readJson(indexPath));
}

export async function loadIndex(snapshot, study, declaration, root, document) {
  const design = designSchema.parse(declaration);
  const terms = checkRegistration(snapshot, design);
  checkStudy(snapshot, design, study);
  const index = materialsSchema.parse(document);
  checkNames([...index.cards, ...index.runs, ...index.priors]);
  const paths = [];
  const directory = name => {
    const dir = root + '/' + name;
    checkDirectory(dir);
    paths.push(dir);
    return dir;
  };
  const cards = await cardsFor(snapshot, design, study, index.cards.map(directory));
  const controls = await runsFor(snapshot, design, study, index.runs.map(directory));
  const priors = [];
  for (const dir of index.priors.map(directory)) priors.push(await earlier(snapshot, dir));
  priors.sort((a, b) => a.prefix.pos - b.prefix.pos);
  if (new Set(priors.map(prior => prior.digest)).size !== priors.length) throw new Error('Duplicate prior evaluation');
  return { design, study, cards, controls, priors, terms, paths };
}
