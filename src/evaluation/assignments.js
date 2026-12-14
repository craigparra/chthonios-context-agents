import { compareText, sha256 } from '../kit/version.js';
import { measureOf } from '../scorecard/protocol.js';
import { jsonBytes } from '../trial/storage.js';
import { packet } from './packet.js';

const hash = parts => sha256(jsonBytes(parts));
const pair = (measure, unit) => JSON.stringify([measure, unit]);

// A criterion consumes the same raw response wherever the measure and unit
// recur. Targets, thresholds and required flags belong to the individual cards.
function jobsFor({ cards, design }) {
  const needs = new Map();
  for (const { digest, definition } of cards) {
    for (const { key, test } of definition.criteria) {
      if (test.kind === 'resource') continue;
      const id = pair(measureOf(test), test.unit);
      const role = test.kind === 'judgement' ? 'judge' : 'checker';
      if (!needs.has(id)) needs.set(id, { role, criteria: [], actors: new Set() });
      needs.get(id).criteria.push({ card: digest, key });
    }
  }
  function link(role, actor, { measure, unit }) {
    const need = needs.get(pair(measure, unit));
    if (need?.role !== role) throw new Error('Unknown ' + role + ' measurement or unit');
    if (need.actors.has(actor)) throw new Error('Duplicate ' + role + ' for a measurement');
    need.actors.add(actor);
    return { measure, unit, criteria: need.criteria };
  }

  const jobs = [];
  for (const { actor, measurements } of design.checkers) {
    const responses = measurements.map(item => link('checker', actor, item));
    jobs.push({ actor, role: 'checker', persona: null, measure: null, responses });
  }
  for (const rubric of design.rubrics) {
    for (const { actor, persona = null } of rubric.judges) {
      const responses = [link('judge', actor, rubric)];
      jobs.push({ actor, role: 'judge', persona, measure: rubric.measure, responses });
    }
  }
  for (const { role, actors } of needs.values()) {
    if (!actors.size) throw new Error('Missing ' + role + ' for a controlled criterion');
  }
  return jobs;
}

export function assign({ history }, materials, sets) {
  if (!sets.length) return [];
  const { design } = materials;
  const { header, byId } = history;
  const ids = new Set([design.id, header.corpus, ...header.participants.map(item => item.id),
    ...header.sources.map(item => item.id), ...byId.keys()]);
  function reserve(id) {
    if (ids.has(id)) throw new Error('Reserved ID already in use: ' + id);
    ids.add(id);
    return id;
  }

  const jobs = jobsFor(materials);
  const scheduled = [];
  for (const { answers } of sets) {
    for (const answer of answers) {
      const { trial } = answer;
      for (const { actor, role, persona, measure, responses } of jobs) {
        const identity = [design.id, design.seed, actor, trial, role, measure];
        const id = reserve(hash(['assignment/1', ...identity]));
        const order = hash(['order/1', ...identity]);
        const assignment = {
          id, trial, actor, role, persona,
          responses: responses.map(response => ({
            id: reserve(hash(['response/1', id, response.measure, response.unit])), ...response,
          })),
        };
        const { aliases, manifest, digest } = packet(materials, answer, assignment);
        scheduled.push({ order, ...assignment, aliases, manifest, digest });
      }
    }
  }
  scheduled.sort((a, b) => compareText(a.actor, b.actor) || compareText(a.order, b.order) || compareText(a.id, b.id));
  return scheduled.map(({ order, ...assignment }, index) => ({ number: index + 1, ...assignment }));
}
