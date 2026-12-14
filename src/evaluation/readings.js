import { evaluate } from '../scorecard/criteria.js';

// Keep the local decision, its evidential validity and the availability of the
// reference separate. Judges can agree even while their reference is disputed.
function compare(decision, reference, reasons, context, exclusions = []) {
  const { ledger, disputes, trialDisputes } = context;
  const referenceDisputes = disputes.affecting([reference.id]);
  if (trialDisputes.length) reasons.push('Controlled trial is disputed');
  const valid = !reasons.length;
  if (referenceDisputes.length) reasons.push('Reference or supporting evidence is disputed');
  const eligible = !reasons.length;
  if (ledger.registrationDisputes.length) exclusions.push('Registration is disputed');
  if (ledger.state !== 'closed') exclusions.push('Collection is provisional');
  const independentReasons = [...reasons, ...exclusions];
  return {
    decision, valid, reference, referenceDisputes, eligible, reasons, correct: eligible ? decision === reference.value : null,
    independentEvidence: valid && !exclusions.length, independent: !independentReasons.length, independentReasons,
  };
}

function cardReading({ digest, definition }, context, responses, reference) {
  const assigned = new Map(definition.criteria.map(({ key }) => [key, []]));
  for (const row of responses) {
    for (const { card, key } of row.response.criteria) {
      if (card === digest) assigned.get(key).push(row);
    }
  }
  const result = evaluate(definition.criteria, {
    ...context,
    // Disputes suspend a comparison without changing what the card read.
    observationsFor: key => assigned.get(key)
      .filter(row => row.status === 'received' || row.status === 'disputed')
      .map(row => row.observation).sort((a, b) => a.pos - b.pos),
  });
  const reasons = [];
  for (const criterion of result.criteria) {
    const { key, required, rows } = criterion;
    criterion.responses = assigned.get(key).map(({ id, status, reasons, disputes }) => ({ id, status, reasons, disputes }));
    if (!required) continue;
    const gaps = criterion.responses.flatMap(row => row.reasons);
    if (!rows.length && !gaps.length) gaps.push('No measurement for the criterion');
    for (const { decision, reason } of rows) {
      if (decision === 'gap' || decision === 'excluded') gaps.push(reason);
    }
    for (const gap of gaps) reasons.push(key + ': ' + gap);
  }
  const decision = result.summary === 'met' ? true : result.summary === 'missed' ? false : null;
  if (decision === null) reasons.push('Card summary is ' + result.summary);
  return {
    evaluator: { card: digest }, author: definition.author, applyingAgent: context.assessor, ...result,
    ...compare(decision, reference, reasons, context),
  };
}

function citations(observation, facts) {
  const cited = new Set([...(observation?.supports ?? []), ...(observation?.refutes ?? [])]);
  const pinned = new Map(facts.map(fact => [fact.id, fact]));
  for (const id of cited) {
    const fact = pinned.get(id);
    for (const source of fact?.supports ?? []) cited.add(source);
    for (const source of fact?.refutes ?? []) cited.add(source);
  }
  return facts.filter(fact => cited.has(fact.id)).sort((a, b) => a.pos - b.pos);
}

function judgement(row, context, references, cards) {
  const { assignment, response, observation, disputes, status } = row;
  const { actor, persona } = assignment;
  const evaluator = { actor, persona, rubric: response.measure.slice('judgement/'.length) };
  const reference = references.rubrics.find(item => item.measure === response.measure).observation;
  const authored = cards.filter(card => card.definition.author === actor).map(card => card.digest);
  const selfAuthored = response.criteria.some(item => authored.includes(item.card));
  const exclusions = selfAuthored ? ['Judge authored the rubric'] : [];
  const decision = typeof observation?.value === 'boolean' ? observation.value : null;
  return {
    evaluator, authored, selfAuthored, priorParticipation: context.prior.get(actor) ?? [],
    assignment: assignment.id, response: response.id, status, observation,
    conditions: observation?.circumstances.split('\n').slice(1).join('\n') ?? null,
    citations: citations(observation, references.facts), disputes,
    ...compare(decision, reference, [...row.reasons], context, exclusions),
  };
}

export function readings(snapshot, audit, ledger, disputes) {
  const { design, controls, cards: definitions } = audit.materials;
  const cards = [], votes = [];
  const { entries } = snapshot.history;
  const before = ledger.closingRecord?.pos ?? Infinity;
  const cutoff = { through: entries.findLast(entry => entry.pos < before).pos, closesAt: ledger.closesAt, state: ledger.state };
  const prior = new Map();
  for (const { actor, pos, id } of entries) {
    if (pos >= audit.finding.pos) break;
    if (!prior.has(actor)) prior.set(actor, []);
    prior.get(actor).push(id);
  }
  for (const { id: set, partition, scenario, defect, family, answers } of audit.sets) {
    for (const { trial, variant, references, output, runDigest } of answers) {
      const { result, finish } = controls.runs.get(trial).execution;
      const trialDisputes = disputes.affecting([trial, finish.id]);
      const base = { set, partition, scenario, defect, family, trial, variant, output, runDigest, trialDisputes, cutoff };
      const responses = ledger.responses.filter(row => row.assignment.trial === trial);
      const context = {
        snapshot, trial, assessor: design.applyingAgent, exclude: new Set(), ledger, disputes, trialDisputes, prior,
        measurementsFor: (measure, unit) => (result.measurements ?? [])
          .filter(record => record.measure === measure && record.unit === unit),
      };
      for (const card of definitions) {
        cards.push({ ...base, ...cardReading(card, context, responses, references.overall) });
      }
      for (const row of responses) {
        if (row.assignment.role === 'judge') votes.push({ ...base, ...judgement(row, context, references, definitions) });
      }
    }
  }
  return { cards, votes };
}
