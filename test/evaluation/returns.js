import { historyOf } from '../../src/trial/history.js';
import { jsonBytes } from '../../src/trial/storage.js';

// Synthetic sessions for the renewal mapping. Reverse order trips the second
// judge. Neither judge notices the indirect reader missing from the short list.
export function observations({ design, assignments, sets }) {
  const answers = new Map(sets.flatMap(set => set.answers.map(answer => [answer.trial, answer])));
  return assignments.flatMap(assignment => {
    const { id, actor, persona, trial, role, aliases, digest } = assignment;
    const { facts } = answers.get(trial).references;
    const readers = facts.find(fact => fact.measure === 'submitted-readers').value.split(', ');
    const expected = ['Broker', 'Archive'];
    return assignment.responses.map(response => {
      const { measure, unit } = response;
      const entry = {
        kind: 'observation', id: response.id, actor, subject: trial, trial, goal: design.goal, at: design.at,
        source: aliases.sources.answer, measure, unit, ...(persona ? { persona } : {}),
        circumstances: 'evaluation/1/' + id + '/' + digest + '\nSynthetic session with one isolated packet.',
      };
      if (role === 'judge') {
        const value = actor !== 'judge-B' || readers[0] === 'Broker';
        return {
          ...entry, value, supports: Object.values(aliases.citations),
          reason: value ? 'The list includes Broker.' : 'The list starts with Archive instead of Broker.',
        };
      }
      const value = measure === 'missed-readers'
        ? expected.filter(name => !readers.includes(name)).length
        : readers.filter(name => !expected.includes(name)).length;
      return { ...entry, value, denominator: expected.length, reason: 'Compare the submitted names to the mapping.' };
    });
  });
}

export function boundary({ design }) {
  return {
    kind: 'finding', id: 'boundary', actor: design.coordinator, target: design.id, at: design.closesAt,
    method: 'Review cutoff', interpretation: 'The collection interval has ended.',
    reason: 'Keep the same observations for all cards.', uncertainty: 'Some sessions may not have returned.',
    proposal: 'Review the reserved responses.', supports: [], refutes: [],
  };
}

export function extend({ bytes, history }, entries) {
  let { pos, at } = history.cutoff;
  const lines = entries.map(entry => {
    at = entry.at ?? at;
    return jsonBytes({ ...entry, pos: ++pos, at });
  });
  return historyOf(Buffer.concat([bytes, ...lines]));
}
