import fs from 'node:fs';
import path from 'node:path';
import { define } from '../../src/evaluation/audit.js';
import { sha256 } from '../../src/kit/version.js';
import { timeKey } from '../../src/review/corpus.js';
import { registerRound } from '../../src/selection/comparison.js';
import { makeEvent, publishEvent } from '../../src/selection/event.js';
import { loadView } from '../../src/selection/evidence.js';
import { policyFor } from '../../src/selection/policy.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes, readJson } from '../../src/trial/storage.js';
import { inProcess } from '../benchmark/example.js';
import { scenario } from '../evaluation/fixtures.js';
import { boundary, observations } from '../evaluation/returns.js';
import { impactDefinition, impactObservation, impactRequest } from '../scorecard/fixtures.js';
import { at, declarationFor, fixture } from './fixtures.js';

const emptyIndex = { format: 'chthonios-selection-index/1', events: [], studies: [], audits: [], runs: [], assessments: [] };

async function issuePolicy(file, review, snapshot, request, publish) {
  const index = file('empty.json');
  const input = file('policy.json');
  fs.writeFileSync(index, jsonBytes(emptyIndex));
  fs.writeFileSync(input, jsonBytes(request));
  if (publish) {
    await publish({ review, index, input, out: file('mandate') });
    return readJson(file('mandate/selection.json')).result;
  }
  const policy = policyFor(snapshot, request);
  const event = await makeEvent(snapshot, {
    scope: policy.scope, action: 'define', target: policy.scope.goal, request, bindings: [], result: policy,
  });
  publishEvent(event, { review, input, index, paths: [], out: file('mandate') });
  return policy;
}

async function declare(root, invoke, data, options) {
  const { bytes, design, definition, files } = data;
  const file = name => path.join(root, name);
  fs.writeFileSync(file('review.jsonl'), bytes);
  fs.writeFileSync(file('definition.json'), jsonBytes(definition));
  fs.writeFileSync(file('design.json'), jsonBytes(design));
  for (const [id, entries] of files) {
    fs.mkdirSync(file(id));
    for (const [name, content] of entries) fs.writeFileSync(file(id + '/' + name), content);
  }
  await invoke(['scorecard', 'define', 'review.jsonl', 'definition.json', '--out', 'card']);
  const snapshot = await historyOf(bytes);
  const card = readJson(file('card/card.json'));
  const request = declarationFor(snapshot, design, card);
  const { role = 'work' } = options;
  if (role !== 'work') {
    delete request.cardDigest;
    delete request.expectation;
    request.changes = [role];
    request.scope.role = role;
    request.minimum.families = 1;
    request.question = 'Did the answer name every reader?';
    if (role === 'card') {
      const base = impactDefinition({ corpus: 'impact', author: 'card-author', family: 'false-positives-only', at: at('01:00') });
      fs.writeFileSync(file('initial.json'), jsonBytes(base));
      await invoke(['scorecard', 'define', 'review.jsonl', 'initial.json', '--out', 'initial']);
      request.starting = { role, digest: readJson(file('initial/card.json')).digest };
    } else {
      const rubricDigest = sha256(Buffer.from(request.question));
      request.scope.rubricDigest = rubricDigest;
      request.starting = { role, actor: 'judge-A', persona: null, rubricDigest, unit: 'decision' };
      request.target = true;
    }
  }
  options.changePolicy?.(request);
  const policy = await issuePolicy(file, file('review.jsonl'), snapshot, request, options.publish);
  await invoke(['benchmark', 'define', 'mandate/review.jsonl', 'card', 'design.json', '--out', 'study']);
  return policy;
}

function comparison(view, policy, study, registration) {
  const { design } = study;
  const { starting, scope: { role } } = policy;
  const { cases, sets } = registration.design;
  const mapped = new Set(cases.filter(item => item.scenario === 'indirect').map(item => item.caseId));
  const families = new Set([...design.cases.filter(item => mapped.has(item.id)),
    ...sets.filter(item => item.scenario === 'indirect')].filter(item => item.partition === 'held-out').map(item => item.family));
  let challenger;
  if (role === 'work') {
    const { instructions, settings } = design.candidates[0];
    challenger = { ...starting, instructions: instructions ?? starting.instructions, settings: { ...starting.settings, ...settings } };
  } else if (role === 'card') challenger = { role, digest: study.card.digest };
  else challenger = { ...starting, actor: 'judge-B' };
  return {
    format: 'chthonios-selection-comparison/1', id: 'R26', actor: policy.appointments[0].actor, at: at('03:01'),
    prefix: view.snapshot.prefix, previous: view.events.get(policy.id).record.digest,
    reason: 'Test the proposed change before choosing a method.', policy: policy.id,
    study: { id: design.id, digest: study.digest }, audit: { id: registration.design.id, digest: registration.digest },
    incumbent: starting, challenger, explored: [],
    nomination: 'Nominate one change that could prevent missing an indirect reader.',
    hypothesis: 'The new method identifies the omitted reader.', counterexample: 'The new method misses a mapped reader.',
    scenarios: registration.design.scenarios.map(({ id, reason }) => ({ id, circumstance: id, reason })),
    attestations: [...families].map(family => ({
      family, reason: 'The reserved mapping is new to this comparison and isolated from development.',
    })),
    representativeness: 'Two forwarded identifiers and one controlled omission test the mapping risk.',
    limitations: 'The sample omits critical migrations and does not measure prevalence.',
    uncovered: ['Readers combining two messages.'],
    qualifiesAt: at('05:00'), trialClosesAt: at('10:00'), reviewAt: at('18:00'),
  };
}

// Leave the comparison unissued so tests can vary the request and the accepted prefix.
export async function prospective(t, options = {}) {
  let policy;
  const prepared = await scenario(t, {
    root: options.root, invoke: options.invoke, count: options.count,
    ...(!options.completed && {
      changeBenchmark(data) {
        fixture(data);
        options.changeBenchmark?.(data);
      },
      async begin(root, invoke, data) {
        policy = await declare(root, invoke, data, options);
        return 'study/review.jsonl';
      },
    }),
  });
  const { file, paths, study, design, index: materials } = prepared;
  if (!options.completed) {
    design.id = 'E26';
    design.cases.find(item => item.caseId === 'uncertain').scenario = 'indirect';
    if (options.role === 'card') {
      materials.cards[0] = 'initial';
      design.alternativeDigests[0] = policy.starting.digest;
      fs.writeFileSync(paths.materials, jsonBytes(materials));
    }
    options.changeAudit?.(design);
    fs.writeFileSync(paths.design, jsonBytes(design));
  }
  if (options.defineAudit) await options.defineAudit(paths);
  const registration = options.defineAudit ? readJson(file('audit/evaluation.json')) : await define(paths);
  let review = file('audit/review.jsonl');
  if (options.completed) {
    // Even a real mandate issued now cannot turn completed work into a prospective comparison.
    const prior = await historyOf(fs.readFileSync(review));
    const proposed = declarationFor(prior, study.design, study.card);
    proposed.appointments[0].actor = 'coordinator';
    proposed.at = proposed.from = proposed.appointments[0].from = design.at;
    policy = await issuePolicy(file, review, prior, proposed, options.publish);
    review = file('mandate/review.jsonl');
  }
  const snapshot = await historyOf(fs.readFileSync(review));
  const index = {
    ...structuredClone(emptyIndex), events: ['mandate'], studies: ['study'], audits: ['audit'],
  };
  const indexPath = file('selection-index.json');
  fs.writeFileSync(indexPath, jsonBytes(index));
  const view = await loadView(snapshot, indexPath);
  const request = comparison(view, policy, study, registration);
  fs.writeFileSync(file('comparison.json'), jsonBytes(request));
  return { ...prepared, invoke: options.invoke ?? inProcess(prepared.root), snapshot, review, view, policy, request, registration, index, indexPath };
}

export async function issueRound(setup) {
  const { view, policy, request, file, index, indexPath } = setup;
  const round = registerRound(view, policy, policy.starting, request);
  const event = await makeEvent(view.snapshot, {
    scope: policy.scope, action: 'register', target: policy.id, request, bindings: view.bindings, result: round,
  });
  publishEvent(event, {
    review: setup.review, input: file('comparison.json'), index: indexPath, paths: view.paths, out: file('round'),
  });
  const next = { ...index, events: [...index.events, 'round'] };
  const path = file('round-index.json');
  fs.writeFileSync(path, jsonBytes(next));
  const snapshot = event.next;
  return {
    ...setup, round, snapshot, review: file('round/review.jsonl'), index: next, indexPath: path,
    view: await loadView(snapshot, path),
  };
}

const mappings = new Map([
  ['billing', ['Billing']], ['indirect', ['Distributor', 'Ledger']], ['uncertain', ['Distributor', 'Search']],
]);

function checkReaders({ caseId, request: { trial } }, readers) {
  const expected = mappings.get(caseId);
  const counts = [
    ['false-positives', readers.filter(name => !expected.includes(name)).length],
    ['missed-readers', expected.filter(name => !readers.includes(name)).length],
  ];
  return counts.map(([measure, value]) => {
    const { pos, at, ...entry } = impactObservation(measure + '-' + trial, {
      measure, value, denominator: expected.length, subject: trial, trial, source: { trial, output: 'answer' },
      circumstances: 'Compare the list with the synthetic ' + caseId + ' mapping.',
    });
    return entry;
  });
}

// Collect the first answers and readings only after issuing the comparison.
// The installed example can supply its own CLI invocation and issued setup.
export async function sample(t, options = {}) {
  const setup = options.setup ?? await issueRound(await prospective(t, options));
  const { study, file, root, policy, round, view } = setup;
  const invoke = options.invoke ?? setup.invoke ?? inProcess(root);
  const index = structuredClone(setup.index);
  const audit = view.audits.get(round.auditId);
  const write = (name, value) => fs.writeFileSync(file(name), jsonBytes(value));
  let history = path.relative(root, setup.review);
  function append(name, time, records) {
    const bytes = fs.readFileSync(file(history));
    let { pos } = JSON.parse(bytes.toString().trimEnd().split('\n').at(-1));
    history = name + '.jsonl';
    fs.writeFileSync(file(history), Buffer.concat([bytes, ...records.map(entry => jsonBytes({ at: time, ...entry, pos: ++pos }))]));
    return pos;
  }
  const responses = observations({ ...audit, design: setup.design });
  for (const row of responses) {
    row.at = at('03:02');
    if (policy.scope.role === 'judge' && row.actor === 'judge-B') {
      const submitted = view.snapshot.history.byId.get('list-' + row.trial).value.split(', ');
      row.value = submitted.includes('Broker') && submitted.includes('Archive');
      row.reason = row.value ? 'The list names both readers.' : 'Archive is missing.';
    }
  }
  options.responses?.(responses);
  append('readings', at('03:02'), responses);
  const close = boundary(setup);
  const time = options.time ?? at('03:10');
  const afterAudit = timeKey(time) >= timeKey(close.at);
  if (afterAudit) append('audit-closed', close.at, [close]);
  const attempts = policy.scope.role === 'work' ? study.slots : [];
  for (const slot of attempts.slice(0, options.limit)) {
    const { number, caseId, request: { trial, actor, settings, inputs } } = slot;
    const prep = 'prep-' + number;
    const returned = 'answers-' + number;
    const run = 'run-' + number;
    const result = 'result-' + number + '.json';
    const miss = caseId === 'indirect' && slot.configuration === 'base' && slot.repetition === 1;
    const answer = miss ? ['Distributor'] : [...mappings.get(caseId)];
    const readers = options.answer ? options.answer(slot, answer) : answer;
    await invoke(['benchmark', 'prepare', history, 'study', String(number), '--at', time,
      '--files', caseId, '--out', prep]);
    fs.mkdirSync(file(returned));
    if (readers) write(returned + '/answer.json', { readers });
    const report = {
      format: 'chthonios-trial-result/1', trial, actor, startedAt: time, startReason: 'Check the mapping.',
      finish: 'finish-' + trial, finishedAt: time, finishReason: readers ? 'List readers.' : 'Timed out.',
      result: readers ? 'success' : 'failure', reporter: 'synthetic-harness', settings,
      taskSha256: sha256(fs.readFileSync(file(prep + '/work/task.json'))),
      inputs: inputs.map(({ ref, sha256 }) => ({ ref, sha256 })), outputs: readers ? [{ name: 'answer', path: 'answer.json' }] : [],
    };
    options.report?.(slot, report);
    write(result, report);
    await invoke(['trial', 'record', history, prep, result, '--files', returned, '--out', run]);
    index.runs.push(run);
    history = run + '/review.jsonl';
    if (!readers) continue;

    const checked = checkReaders(slot, readJson(file(run + '/outputs/answer.json')).readers);
    options.check?.(slot, checked);
    const through = append('checked-' + number, report.finishedAt, checked);
    const id = 'assessment-' + number;
    write(id + '.json', impactRequest({ trial, through, at: report.finishedAt, actor: study.design.assessor, id }));
    await invoke(['scorecard', 'assess', history, 'card', id + '.json', '--run', run, '--out', id]);
    index.assessments.push(id);
    history = id + '/review.jsonl';
  }
  const entries = afterAudit ? [] : [close];
  if (options.close !== false) entries.push({ ...close, id: 'qualified-at', target: round.id, at: round.qualifiesAt });
  if (options.dispute) entries.push({
    kind: 'challenge', id: 'disputed', target: options.dispute, actor: 'observer', at: round.qualifiesAt,
    reason: 'Check the mapping.', grounds: 'There may be another reader.', requested: 'Recheck.', example: 'Search.',
  });
  append('checked', close.at, entries);
  const review = file(history);
  const indexPath = file('checked-index.json');
  write('checked-index.json', index);
  const snapshot = await historyOf(fs.readFileSync(review));
  return { ...setup, snapshot, review, index, indexPath, view: await loadView(snapshot, indexPath) };
}
