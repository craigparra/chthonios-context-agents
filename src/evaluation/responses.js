import { observationTrial, timeKey } from '../review/corpus.js';
import { refKey } from '../trial/bindings.js';

function verify(record, assignment, response, goal, byId) {
  const reasons = [];
  const { actor, trial, persona, role, aliases, id, digest } = assignment;
  if (record.actor !== actor) reasons.push('Wrong actor');
  if (observationTrial(record, byId) !== trial) reasons.push('Wrong trial');
  if (record.goal !== goal) reasons.push('Wrong goal');
  if (refKey(record.source) !== refKey(aliases.sources.answer)) reasons.push('Wrong answer source');
  if (record.measure !== response.measure) reasons.push('Wrong measure');
  if (record.unit !== response.unit) reasons.push('Wrong unit');
  if (persona !== null && record.persona !== persona) reasons.push('Wrong persona');

  const { circumstances } = record;
  const [receipt] = circumstances.split('\n', 1);
  const prefix = 'evaluation/1/' + id + '/';
  if (!receipt.startsWith(prefix)) reasons.push('Missing receipt or wrong assignment');
  else if (receipt !== prefix + digest) reasons.push('Wrong packet digest');
  if (!circumstances.slice(receipt.length + 1).trim()) reasons.push('Missing session account');

  if (role === 'judge') {
    if (typeof record.value !== 'boolean') reasons.push('Expected a boolean judgement');
    const citations = [...(record.supports ?? []), ...(record.refutes ?? [])];
    const facts = new Set(Object.values(aliases.citations));
    if (!citations.length || citations.some(id => !facts.has(id))) {
      reasons.push('Expected citations only to pinned facts for this answer');
    }
  }
  return reasons;
}

export function collect({ history }, audit, disputes) {
  const { assignments, finding, registration: { design } } = audit;
  const { byId, entries } = history;
  const { goal, closesAt } = design;
  const historical = !design.sets.length;
  const deadline = timeKey(closesAt);
  const closingRecord = historical ? null :
    entries.find(record => record.pos > finding.pos && timeKey(record.at) >= deadline) ?? null;
  const state = historical ? 'historical' : closingRecord ? 'closed' : 'provisional';
  const late = record => closingRecord !== null && record.pos >= closingRecord.pos;
  const registrationDisputes = disputes.affecting([finding.id, finding.target]);

  function returned(assignment, response) {
    // Review IDs are unique. Never search for a replacement by measure or receipt.
    const { id } = response;
    const record = byId.get(id);
    const observation = record?.kind === 'observation' ? record : null;
    const row = { id, assignment, response, observation, disputes: [], reasons: [] };
    if (!record) {
      row.reasons.push('No return under the reserved ID');
      return { ...row, status: 'missing' };
    }

    row.disputes = disputes.affecting([id]);
    if (observation) row.reasons = verify(observation, assignment, response, goal, byId);
    else {
      row.substitute = record;
      row.reasons.push('Reserved ID used for a different record kind');
    }
    if (record.pos <= finding.pos) row.reasons.push('Return precedes registration');
    if (late(record)) {
      row.reasons.push('Return at or after collection closed');
      return { ...row, status: 'late' };
    }
    if (row.reasons.length) return { ...row, status: 'invalid' };
    if (row.disputes.length) {
      row.reasons.push('Response or cited evidence is disputed');
      return { ...row, status: 'disputed' };
    }
    return { ...row, status: 'received' };
  }

  const responses = assignments.flatMap(assignment =>
    assignment.responses.map(response => returned(assignment, response)));
  const outstanding = responses.filter(row => row.status === 'missing').map(row => row.id);
  const reserved = new Set(responses.map(row => row.id));
  const trials = new Set(assignments.map(assignment => assignment.trial));
  const extra = [];
  for (const record of entries) {
    if (historical || record.pos <= finding.pos || reserved.has(record.id) || record.kind !== 'observation') continue;
    if (trials.has(observationTrial(record, byId)) || record.circumstances.startsWith('evaluation/1/')) {
      extra.push({ ...record, late: late(record) });
    }
  }
  return { state, closesAt, closingRecord, registrationDisputes, responses, outstanding, extra };
}
