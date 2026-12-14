import { producers } from '../review/work.js';
import { check } from './criteria.js';

function verdictFor({ timing, completed, condition, outcome }) {
  if (timing === 'prior' || !completed) return 'unresolved';
  if (condition?.status === 'missed') return 'outside';
  if (condition && condition.status !== 'met') return 'unresolved';
  if (outcome.status === 'met') return 'supports';
  if (outcome.status === 'missed') return 'contradicts';
  return 'unresolved';
}

export function follow(snapshot, application) {
  const { status, expectation } = application.assessment.prediction;
  if (status !== 'issued') return { status, uses: [], unknownInputs: [] };
  return { status, ...traceUses(snapshot, application, expectation, [], () => true) };
}

export function traceUses(snapshot, { assessment, finding }, expectation, exclusions, observations) {
  const { card, request, trial } = assessment;
  const report = { uses: [], unknownInputs: [] };
  const { trials, history } = snapshot;
  const { entries, byId } = history;
  const { goal, output, test, when } = expectation;
  const availableAt = entries.find(entry => entry.kind === 'finish' && entry.trial === trial.id).pos;
  const conditionTest = when ? { ...when, kind: 'value', op: 'eq', target: true } : null;
  const assessor = request.actor;
  // The criterion checker excludes the panel and the consuming performer.
  const exclude = new Set([trial.actor, card.definition.author, assessor, ...exclusions]);
  const evidence = entries.filter(entry => entry.kind === 'observation' && observations(entry));

  for (const consumer of trials.values()) {
    const { id, inputs, result } = consumer;
    if (id === trial.id || consumer.goal !== goal) continue;
    const { outputs, unknown } = producers(trials, id);
    const candidate = { trial: id, goal, inputs, unknown };
    if (!outputs.some(ref => ref.trial === trial.id && ref.output === output)) {
      // A missing input can only name outputs available when that trial started.
      if (unknown.some(origin => byId.get(origin).pos > availableAt)) report.unknownInputs.push(candidate);
      continue;
    }

    const context = { snapshot, trial: id, assessor, measurements: null, exclude, observationsFor: () => evidence };
    const use = {
      ...candidate, producers: outputs,
      timing: byId.get(id).pos > finding.pos ? 'subsequent' : 'prior',
      completed: result !== null,
      condition: conditionTest ? check(conditionTest, context) : null,
      outcome: check(test, context),
    };
    report.uses.push({ ...use, verdict: verdictFor(use) });
  }
  return report;
}
