import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { sha256 } from '../kit/version.js';
import { authority as mandates } from '../review/authority.js';
import { timeKey } from '../review/corpus.js';
import { refKey } from '../trial/bindings.js';
import { inputSchema, settingsSchema } from '../trial/protocol.js';
import { checkNames } from '../trial/storage.js';
import { budget } from './budget.js';
import { cardAuthors, contributionExclusions } from './dependencies.js';
import { freshness } from './freshness.js';
import { authority } from './policy.js';
import { commonFields, identitySchema, instant, text } from './protocol.js';

const commission = z.strictObject({ id: text, actor: text, grant: text, recipient: text, reason: text });
const source = inputSchema.extend({ ref: z.strictObject({ source: text }) });
const attempt = z.strictObject({ trial: text, finish: text });
const producer = attempt.extend({ facts: z.array(text).min(1) });
const side = z.strictObject({
  producer: producer.optional(), assessment: text.optional(), vote: text.optional(),
  consumer: attempt.extend({
    outcome: text, provenance: text, applicability: text.optional(), safeguards: z.array(text),
  }),
});
const caseSchema = z.strictObject({
  id: text, family: text, rationale: text, circumstance: text, attestation: text,
  inputs: z.array(source).min(1), checker: text, assessor: text.optional(), observer: text,
  producer: commission.extend({ task: text, requested: text }), consumer: commission,
  common: producer.optional(), incumbent: side, challenger: side,
});
export const pilotSchema = z.strictObject({
  first: z.enum(['incumbent', 'challenger']), closesAt: instant, cases: z.array(caseSchema).min(1),
  consumer: z.strictObject({
    instructions: z.array(text), settings: settingsSchema, answerPath: text, outputPath: text,
  }),
  producerPath: text, advice: z.strictObject({ accept: source, investigate: source }).optional(),
});

// The decision reader owns the rest of the action-specific rationale.
const trial = z.object({
  ...commonFields, format: z.literal('chthonios-selection-decision/1'), policy: text, round: text,
  action: z.literal('trial'), pilot: pilotSchema,
});

function previousRounds(view) {
  const rounds = new Map();
  for (const { record } of view.events.values()) {
    if (record.action === 'register') rounds.set(record.request.id, { ...record.result });
    if (record.action === 'trial') {
      const prior = rounds.get(record.request.round);
      if (!prior || prior.pilot) throw new Error('Unexpected earlier trial');
      prior.pilot = record.result.pilot;
    }
  }
  return [...rounds.values()];
}

function checkReservations(view, rounds, id, reservations) {
  const { header, participants, byId } = view.snapshot.history;
  const used = new Set([header.corpus, ...participants.keys(), ...header.sources.map(item => item.id),
    ...byId.keys(), ...view.events.keys()]);
  for (const study of view.studies.values()) {
    for (const slot of study.slots) used.add(slot.request.trial);
  }
  for (const audit of view.audits.values()) {
    for (const assignment of audit.assignments) {
      used.add(assignment.id);
      for (const response of assignment.responses) used.add(response.id);
    }
  }
  for (const round of rounds) {
    for (const name of round.pilot?.reservations ?? []) used.add(name);
  }
  for (const name of [id, ...reservations]) {
    if (used.has(name)) throw new Error('Reserved pilot ID already in use');
    used.add(name);
  }
}

function adviceFor(role, advice) {
  if (role === 'work') {
    if (advice) throw new Error('Unexpected advice for work');
    return [];
  }
  if (!advice || advice.accept.ref.source === advice.investigate.ref.source) throw new Error('Expected two advice sources');
  return ['accept', 'investigate'].map(label => {
    const input = advice[label];
    if (input.path !== 'advice.txt' || input.sha256 !== sha256(Buffer.from(label + '\n'))) {
      throw new Error('Expected neutral advice binding');
    }
    return input;
  });
}

function checkCase({ history }, policy, request, item, round, authors) {
  const { role, circumstance } = policy.scope;
  if (item.circumstance !== circumstance || Boolean(item.common) !== (role !== 'work') ||
      Boolean(item.assessor) !== (role !== 'judge') ||
      (role === 'work' && item.producer.requested !== policy.expectation.output)) {
    throw new Error('Case does not match the policy');
  }
  for (const slot of [item.incumbent, item.challenger]) {
    if (Boolean(slot.producer) !== (role === 'work') || Boolean(slot.vote) !== (role === 'judge') ||
        Boolean(slot.assessment) !== (role !== 'judge') ||
        Boolean(slot.consumer.applicability) !== Boolean(policy.when) ||
        slot.consumer.safeguards.length !== policy.safeguards.length) throw new Error('Incomplete pair reservations');
  }
  const { panel } = history.header;
  const excluded = contributionExclusions(panel, item.producer.recipient, item.consumer.recipient, item.checker, authors);
  const evaluators = role === 'judge' ? [round.incumbent.actor, round.challenger.actor] : [item.assessor];
  const excludedObservers = [panel, round.actor, ...excluded.decision, ...evaluators];
  if (excluded.checker.includes(item.checker) || evaluators.some(actor => excluded.decision.includes(actor)) ||
      excludedObservers.includes(item.observer)) throw new Error('Expected independent trial assignments');
  const actors = [item.producer.recipient, item.consumer.recipient, item.checker, item.observer];
  if (item.assessor) actors.push(item.assessor);
  for (const id of actors) {
    if (!history.participants.has(id) || id === request.actor) throw new Error('Expected independent declared participants');
  }
  if (history.participants.get(item.observer).type !== 'agent' ||
      (item.assessor && history.participants.get(item.assessor).type !== 'agent')) {
    throw new Error('Expected declared agent observer and assessor');
  }
}

function terms(declaration, goal, until, slots, refs) {
  const permitted = new Map(refs.map(ref => [refKey(ref), ref]));
  return { ...declaration, kind: 'commission', goal, until, maxTrials: slots.length, permitted: [...permitted.values()] };
}

// Project the ordinary grant checks at opening. Only real commissions on the
// accepted history can authorise work, and actual starts are checked again.
function checkGrants({ history }, at, planned) {
  const byId = new Map(history.byId);
  const entries = [...history.entries];
  for (const terms of planned) {
    if (byId.get(terms.grant)?.kind !== 'grant') throw new Error('Unknown commissioning grant');
    const entry = { ...terms, pos: entries.at(-1).pos + 1, at };
    entries.push(entry);
    byId.set(entry.id, entry);
  }
  const { decisions } = mandates({ ...history, entries, byId, cutoff: entries.at(-1) });
  if (planned.some(({ id }) => decisions.get(id).atDecision !== 'within')) {
    throw new Error('Pilot outside commissioning authority');
  }
}

function assign(slots, terms) {
  const attempts = slots.map(slot => slot.trial);
  return slots.map((slot, index) => ({
    ...slot, order: index + 1, attempts, commission: terms.id, terms, actor: terms.recipient,
  }));
}

function commonWork(study) {
  const { instructions, settings } = study.design.baseline;
  const inputs = study.conditions[0].inputs.filter(input => input.scope === 'shared')
    .map(({ ref, path, sha256 }) => ({ ref, path, sha256 }));
  return identitySchema.parse({ role: 'work', instructions, settings, inputs, runtimeSeeds: study.design.runtimeSeeds ?? null });
}

function scheduleCase(item, index, context) {
  const { request, policy, round, common, advice } = context;
  const { first, consumer, producerPath, closesAt } = request.pilot;
  const { role, goal } = policy.scope;
  const order = ['incumbent', 'challenger'];
  if ((first === 'challenger') !== (index % 2 === 1)) order.reverse();
  const inputs = item.inputs.map(input => ({ ...input, scope: 'case' }));
  const reservations = [item.id, item.producer.id, item.consumer.id];
  const work = (common ? ['common'] : order).map(side => {
    const attempt = common ? item.common : item[side].producer;
    const { instructions, settings, runtimeSeeds, inputs: shared } = common ?? round[side];
    const selected = [...item.inputs, ...shared];
    checkNames(selected.map(input => input.path));
    if (new Set(selected.map(input => refKey(input.ref))).size !== selected.length) {
      throw new Error('Duplicate pilot input reference');
    }
    inputs.push(...shared.map(input => ({ ...input, scope: 'shared' })));
    reservations.push(attempt.trial, attempt.finish, ...attempt.facts);
    return {
      ...attempt, kind: 'producer', side, inputs: selected, instructions,
      settings: runtimeSeeds ? { ...settings, seed: runtimeSeeds[index % runtimeSeeds.length] } : settings,
      output: { name: item.producer.requested, path: producerPath },
    };
  });
  const sources = work.flatMap(slot => slot.inputs.map(input => input.ref));
  const producers = assign(work, terms(item.producer, goal, closesAt, work, sources));
  const answers = producers.map(slot => ({ trial: slot.trial, output: slot.output.name }));
  const decisions = order.map((side, i) => {
    const id = item[side].assessment ?? item[side].vote;
    reservations.push(id);
    return {
      side, id, trial: answers[common ? 0 : i].trial,
      kind: role === 'judge' ? 'vote' : 'assessment',
      actor: role === 'judge' ? round[side].actor : item.assessor,
    };
  });
  const uses = order.map((side, i) => {
    const slot = item[side].consumer;
    reservations.push(slot.trial, slot.finish, slot.outcome, slot.provenance, ...slot.safeguards);
    if (slot.applicability) reservations.push(slot.applicability);
    return {
      ...slot, kind: 'consumer', side, observer: item.observer,
      inputs: [{ ref: answers[common ? 0 : i], path: consumer.answerPath }],
      ...(common && { advice: request.pilot.advice }),
      instructions: consumer.instructions, settings: consumer.settings,
      output: { name: policy.consumer.requested, path: consumer.outputPath },
    };
  });
  const permitted = [...answers, ...advice.map(input => input.ref)];
  const consumers = assign(uses, terms({ ...item.consumer, ...policy.consumer }, policy.consumer.goal, closesAt, uses, permitted));
  if (advice.some(file => inputs.some(input =>
    file.ref.source === input.ref.source || file.sha256 === input.sha256))) {
    throw new Error('Advice must be separate from the producer inputs');
  }
  inputs.push(...advice.map(input => ({ ...input, scope: 'shared' })));
  const { id, family, rationale, circumstance, attestation, checker } = item;
  return {
    id, family, rationale, circumstance, attestation, checker, first: order[0],
    inputs: [...new Map(inputs.map(input => [refKey(input.ref), input])).values()],
    producers, decisions, consumers, starts: [...producers, ...consumers].map(slot => slot.trial), reservations,
  };
}

export function schedulePilot(view, policy, round, declaration) {
  const request = trial.parse(declaration);
  const { snapshot } = view;
  const { id, at, prefix, pilot: plan } = request;
  const rounds = previousRounds(view);
  const registered = rounds.find(item => item.id === round.id);
  // An unrelated retirement may follow registration without closing this
  // round. Bind the latest verified event in this scope, even in that case.
  let latest;
  for (const { record } of view.events.values()) if (record.scope === policy.key) latest = record.digest;
  if (!registered || registered.pilot || !isDeepStrictEqual(registered, round) ||
      view.events.get(round.id).record.scope !== policy.key || request.previous !== latest ||
      request.round !== round.id || request.policy !== policy.id || round.policy !== policy.id ||
      !isDeepStrictEqual(prefix, snapshot.prefix) || authority(snapshot, policy, request).status !== 'within') {
    throw new Error('Expected an authorised trial on the registered comparison');
  }
  const { closesAt, consumer } = plan;
  if (timeKey(snapshot.history.cutoff.at) < timeKey(round.qualifiesAt) ||
      timeKey(at) >= timeKey(closesAt) || timeKey(closesAt) !== timeKey(round.trialClosesAt)) {
    throw new Error('Trial outside the registered window');
  }
  if (plan.cases.length < policy.minimum.operationalFamilies || plan.cases.length > policy.maximum.operationalFamilies) {
    throw new Error('Trial outside operational family limits');
  }
  const advice = adviceFor(policy.scope.role, plan.advice);
  const common = advice.length ? commonWork(view.studies.get(round.studyId)) : null;
  checkNames([consumer.answerPath, ...(common ? ['advice.txt'] : [])]);
  checkNames([consumer.outputPath]);
  checkNames([plan.producerPath]);
  if (Object.keys(settingsSchema.shape).some(name => consumer.settings[name] == null)) {
    throw new Error('Expected complete recipient settings');
  }
  const sources = new Set(snapshot.history.header.sources.map(row => row.id));
  const authors = cardAuthors(view.audits.get(round.auditId), policy, round);
  const cases = plan.cases.map((item, index) => {
    checkCase(snapshot, policy, request, item, round, authors);
    const pair = scheduleCase(item, index, { request, policy, round, common, advice });
    for (const { ref } of pair.inputs) {
      if (ref.source && !sources.has(ref.source)) throw new Error('Expected declared pilot sources');
    }
    return pair;
  });
  const planned = cases.flatMap(item => [item.producers[0].terms, item.consumers[0].terms]);
  const pilot = {
    id, pos: prefix.pos + 1, closesAt, cases, commissions: planned.map(item => item.id),
    reservations: cases.flatMap(item => item.reservations), starts: cases.flatMap(item => item.starts),
  };
  checkReservations(view, rounds, id, pilot.reservations);
  checkGrants(snapshot, at, planned);
  const issues = [...budget(snapshot, policy, rounds, pilot).reasons, ...freshness(view, round, pilot).reasons];
  if (issues.length) throw new Error('Cannot open trial: ' + issues.join(', '));
  return pilot;
}
