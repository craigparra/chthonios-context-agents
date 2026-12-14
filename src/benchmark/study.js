import { timeKey } from '../review/corpus.js';
import { verifyCard } from '../scorecard/card.js';
import { bound, publish } from '../scorecard/history.js';
import { refKey } from '../trial/bindings.js';
import { historyOf } from '../trial/history.js';
import { checkDirectory, jsonBytes, readFile, readJson, readUnder, seal, unseal } from '../trial/storage.js';
import { exposure } from './exposure.js';
import { designSchema } from './protocol.js';
import { schedule } from './schedule.js';
import { sequence } from './sequence.js';

const format = 'chthonios-benchmark/1';

function checkTerms(history, design, card) {
  if (design.corpus !== history.header.corpus) throw new Error('Review corpus mismatch');
  if (design.goal !== card.definition.goal) throw new Error('Scorecard goal mismatch');
  if (history.participants.get(design.author)?.type !== 'agent') {
    throw new Error('Benchmark author must be a declared agent');
  }
  if (history.participants.get(design.assessor)?.type !== 'agent') {
    throw new Error('Benchmark assessor must be a declared agent');
  }
  if (timeKey(design.at) < timeKey(history.cutoff.at)) {
    throw new Error('Registration time precedes the supplied review');
  }
  if (timeKey(design.at) < timeKey(card.definition.at)) {
    throw new Error('Registration time precedes the scorecard definition');
  }
}

function commissionsFor({ byId, entries }, design) {
  const commissions = new Map();
  const attempts = new Map();
  for (const { id, commission } of design.cases) {
    const entry = byId.get(commission);
    if (entry?.kind !== 'commission') throw new Error('Unknown case commission ' + JSON.stringify(commission));
    if (entry.goal !== design.goal) throw new Error('Commission goal mismatch for ' + commission);
    if (entry.recipient === design.assessor) throw new Error('Benchmark assessor must be distinct from every performer');
    commissions.set(id, entry);
    attempts.set(commission, 0);
  }
  for (const entry of entries) {
    if (entry.kind === 'start' && attempts.has(entry.commission) && entry.actor === byId.get(entry.commission).recipient) {
      attempts.set(entry.commission, attempts.get(entry.commission) + 1);
    }
  }

  // Divide before allocating slots so a large repetition count cannot overflow or force a large allocation.
  const configurations = design.candidates.length + 1;
  for (const { id, maxTrials } of commissions.values()) {
    if (design.repetitions > Math.floor((maxTrials - attempts.get(id)) / configurations)) {
      throw new Error('Insufficient trial capacity for commission ' + id);
    }
  }
  return commissions;
}

function checkAuthority(snapshot, study, commissions) {
  const permissions = new Map();
  for (const [caseId, { id, permitted }] of commissions) {
    const { status, reasons } = snapshot.mandates.checkCommission(id, snapshot.prefix.pos);
    if (status !== 'within') throw new Error('Commission ' + id + ' is ' + status + ': ' + reasons.join(', '));
    permissions.set(caseId, new Set(permitted.map(refKey)));
  }
  for (const { caseId, inputs } of study.conditions) {
    for (const { ref } of inputs) {
      if (!permissions.get(caseId).has(refKey(ref))) {
        throw new Error('Input ' + JSON.stringify(ref) + ' is not permitted by commission ' + commissions.get(caseId).id);
      }
    }
  }
}

async function successor(snapshot, study) {
  const { id, author, at, goal, hypothesis, beneficiary, circumstances, counterexample } = study.design;
  const pos = snapshot.prefix.pos + 1;
  if (!Number.isSafeInteger(pos)) throw new Error('No safe review position available');

  const finding = {
    kind: 'finding', pos, id, actor: author, at, target: goal,
    method: 'benchmark/1/' + study.digest,
    interpretation: hypothesis,
    reason: beneficiary + '\n' + circumstances,
    uncertainty: counterexample + '\nPrior use is unknown where actual inputs are missing or the work was never recorded.' +
      ' History alone cannot establish byte identity across unrelated references.',
    proposal: 'Compare the baseline and each candidate on each case and repetition using the registered scorecard.',
    supports: [], refutes: [],
  };
  const separator = snapshot.bytes.at(-1) === 10 ? [] : [Buffer.from('\n')];
  return historyOf(Buffer.concat([snapshot.bytes, ...separator, jsonBytes(finding)]));
}

async function build(snapshot, declaration, declaredCard) {
  const design = designSchema.parse(declaration);
  const card = await verifyCard(declaredCard, snapshot);
  checkTerms(snapshot.history, design, card);
  const commissions = commissionsFor(snapshot.history, design);
  const plan = { design, ...schedule(design, snapshot.history) };
  const prior = exposure(snapshot, plan, sequence(snapshot, plan.slots));
  if (prior.events.length) throw new Error('Held-out material has prior recorded use');
  const study = seal({ format, ...plan, card, prefix: snapshot.prefix });
  const next = await successor(snapshot, study);
  checkAuthority(next, study, commissions);
  return { study, next };
}

export async function define({ review, card, design, out }) {
  checkDirectory(card);
  const snapshot = await historyOf(readFile(review));
  const { study, next } = await build(snapshot, readJson(design), readJson(card + '/card.json'));
  publish(out, review, [card, design], new Map([
    ['benchmark.json', jsonBytes(study)], ['review.jsonl', next.bytes],
  ]));
  return study;
}

export async function openStudy(snapshot, dir) {
  checkDirectory(dir);

  const document = readJson(dir + '/benchmark.json');
  const { design, card, prefix } = unseal(document, format);
  const { study, next } = await build(await bound(snapshot, prefix), design, card);
  if (!jsonBytes(study).equals(jsonBytes(document))) {
    throw new Error('Benchmark differs from verified reconstruction');
  }
  const attached = readUnder(dir, 'review.jsonl');
  for (const bytes of [snapshot.bytes, attached]) {
    if (!next.bytes.equals(bytes.subarray(0, next.prefix.length))) {
      throw new Error('Benchmark successor prefix mismatch');
    }
  }
  return study;
}
