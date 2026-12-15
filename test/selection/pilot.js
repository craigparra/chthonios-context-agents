import fs from 'node:fs';
import path from 'node:path';
import { sha256 } from '../../src/kit/version.js';
import { timeKey } from '../../src/review/corpus.js';
import { makeEvent, publishEvent } from '../../src/selection/event.js';
import { loadView } from '../../src/selection/evidence.js';
import { schedulePilot } from '../../src/selection/schedule.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes, readJson } from '../../src/trial/storage.js';
import { impactRequest } from '../scorecard/fixtures.js';
import { at } from './fixtures.js';
import { sample } from './study.js';

const mappings = [
  ['Dispatch', 'Courier', 'dispatchId'], ['Invoices', 'Tax', 'invoiceId'],
  ['Returns', 'Refunds', 'returnId'], ['Transfers', 'Warehouse', 'transferId'],
];

function graph([forwarder, reader, field]) {
  return jsonBytes({ [forwarder]: 'copies orderNumber into ' + field, [reader]: 'reads ' + field });
}

function plannedCase(policy, mapping, index) {
  const { role, circumstance } = policy.scope;
  const key = 'op-' + (index + 1);
  const issuer = { actor: 'coordinator', grant: 'G1' };
  function attempt(kind) {
    const trial = key + '-' + kind;
    return { trial, finish: 'finish-' + trial };
  }
  function producer(name) {
    const work = attempt(name);
    return { ...work, facts: ['false-positives-', 'missed-readers-'].map(measure => measure + work.trial) };
  }
  function side(name) {
    const use = attempt(name + '-plan');
    const decision = key + '-' + name + '-decision';
    return {
      ...(role === 'work' && { producer: producer(name + '-answer') }),
      ...(role === 'judge' ? { vote: decision } : { assessment: decision }),
      consumer: {
        ...use, outcome: 'outcome-' + use.trial, provenance: 'provenance-' + use.trial,
        ...(policy.when && { applicability: 'applicable-' + use.trial }),
        safeguards: policy.safeguards.map((_, i) => 'safeguard-' + i + '-' + use.trial),
      },
    };
  }
  return {
    id: key, family: mapping[2], circumstance, rationale: mapping[1] + ' reads the forwarded identifier.',
    attestation: 'This synthetic mapping was reserved for this pair alone.',
    inputs: [{ ref: { source: 'pilot-' + (index + 1) }, path: 'graph.json', sha256: sha256(graph(mapping)) }],
    checker: 'checker', observer: 'observer', ...(role !== 'judge' && { assessor: 'assessor' }),
    producer: {
      ...issuer, id: key + '-research', recipient: 'analyst', requested: 'answer',
      task: 'Identify consumers affected by changing orderNumber.', reason: 'Identify indirect readers.',
    },
    consumer: { ...issuer, id: key + '-planning', recipient: 'architect', reason: 'Plan the change in isolation.' },
    ...(role !== 'work' && { common: producer('common-answer') }),
    incumbent: side('incumbent'), challenger: side('challenger'),
  };
}

export function pilotRequest({ view, round, policy, study }) {
  const advice = label => ({
    ref: { source: 'advice-' + label }, path: 'advice.txt', sha256: sha256(Buffer.from(label + '\n')),
  });
  return {
    format: 'chthonios-selection-decision/1', action: 'trial', id: 'T26', actor: 'selector', at: at('05:01'),
    policy: policy.id, round: round.id, prefix: view.snapshot.prefix, previous: view.events.get(round.id).record.digest,
    reason: 'The reserved comparison qualified for a limited operational trial.',
    alternative: 'Retain the incumbent without another comparison.',
    uncertainty: 'A controlled improvement may not help the architect.',
    proposal: 'Stop if either side would be unsafe to use.', supports: [], refutes: [],
    constraints: [{ id: 'isolation', reason: 'Give each isolated session only its own prepared work tree.' }],
    pilot: {
      closesAt: round.trialClosesAt, first: 'incumbent', producerPath: 'answer.json',
      consumer: {
        instructions: ['Plan the change independently. Decline unsafe use and report uncertainty.'],
        settings: { ...study.design.baseline.settings, agent: 'architect-harness', kit: [] },
        answerPath: 'answer.json', outputPath: 'plan.json',
      },
      ...(policy.scope.role !== 'work' && { advice: { accept: advice('accept'), investigate: advice('investigate') } }),
      cases: mappings.map((mapping, i) => plannedCase(policy, mapping, i)),
    },
  };
}

export async function openPilot(setup, request = pilotRequest(setup)) {
  const { view, policy, round, file } = setup;
  const pilot = schedulePilot(view, policy, round, request);
  const event = await makeEvent(view.snapshot, {
    scope: policy.scope, action: 'trial', target: round.id, request, bindings: view.bindings, result: { pilot },
  });
  const input = file('trial.json');
  fs.writeFileSync(input, jsonBytes(request));
  publishEvent(event, { review: setup.review, input, index: setup.indexPath, paths: view.paths, out: file('pilot') });
  const index = { ...setup.index, events: [...setup.index.events, 'pilot'] };
  const indexPath = file('pilot-index.json');
  fs.writeFileSync(indexPath, jsonBytes(index));
  const snapshot = event.next;
  return { ...setup, pilot, trialRequest: request, snapshot, review: file('pilot/review.jsonl'),
    index, indexPath, view: await loadView(snapshot, indexPath) };
}

function observations(item, producer, answer, expected) {
  const { trial, facts, output } = producer;
  const counts = [
    ['false-positives', answer.readers.filter(name => !expected.includes(name)).length],
    ['missed-readers', expected.filter(name => !answer.readers.includes(name)).length],
  ];
  return counts.map(([measure, value], index) => ({
    kind: 'observation', id: facts[index], actor: item.checker, goal: 'I1', trial, subject: trial,
    source: { trial, output: output.name }, measure, value, unit: 'consumers', denominator: expected.length,
    reason: 'Compare the submitted names to the private synthetic mapping.',
    circumstances: 'Check the direct and forwarded fields independently of the producer.',
  }));
}

// This is a synthetic harness. Keep the schedule, recommendations, checks and
// response files private. A participant receives only one preparation's work/.
export async function pilotSample(t, options = {}) {
  const checked = options.setup ?? await sample(t, {
    root: options.root, invoke: options.invoke, role: options.role, changePolicy: options.changePolicy,
  });
  const setup = checked.pilot ? checked : await openPilot(checked, options.request);
  const { file, root, pilot, policy, round } = setup;
  const invoke = options.invoke ?? setup.invoke;
  const index = structuredClone(setup.index);
  const read = name => fs.readFileSync(file(name));
  const write = (name, value) => fs.writeFileSync(file(name), jsonBytes(value));
  let history = path.relative(root, setup.review);
  let now = at('05:10');
  function append(name, entries) {
    const prior = read(history);
    let { pos } = JSON.parse(prior.toString().trimEnd().split('\n').at(-1));
    history = name + '.jsonl';
    fs.writeFileSync(file(history), Buffer.concat([prior, ...entries.map(entry => jsonBytes({ at: now, ...entry, pos: ++pos }))]));
    return pos;
  }
  const sources = new Map([['common-context', read('billing/context.md')],
    ...mappings.map((row, i) => ['pilot-' + (i + 1), graph(row)]),
    ...['accept', 'investigate'].map(label => ['advice-' + label, Buffer.from(label + '\n')])]);
  const returned = new Map();

  function commission(slot) {
    const record = structuredClone(slot.terms);
    options.commission?.(slot, record);
    append(record.id, [record]);
  }

  async function execute(slot, content, recommendation) {
    const { trial, actor, settings, instructions, output } = slot;
    if (options.decline?.(slot)) return;
    const prep = 'prep-' + trial, run = 'run-' + trial;
    const files = 'files-' + trial, results = 'results-' + trial;
    fs.mkdirSync(file(files));
    fs.mkdirSync(file(results));
    const material = [...slot.inputs];
    if (slot.advice) {
      const selected = options.adviceInputs?.(slot, recommendation) ?? [slot.advice[recommendation]];
      material.push(...selected);
    }
    const inputs = material.map(({ ref, path }) => {
      const bytes = ref.source ? sources.get(ref.source) : returned.get(ref.trial);
      fs.writeFileSync(file(files + '/' + path), bytes);
      return { ref, path, sha256: sha256(bytes) };
    });
    const request = {
      format: 'chthonios-trial-request/1', corpus: policy.scope.corpus, trial, actor,
      commission: slot.commission, at: now, intent: 'initial', reason: 'Attempt one isolated assignment.',
      instructions, settings, inputs,
    };
    options.prepare?.(slot, request);
    write(trial + '.json', request);
    await invoke(['trial', 'prepare', history, trial + '.json', '--files', files, '--out', prep]);
    const report = {
      format: 'chthonios-trial-result/1', trial, actor, settings: structuredClone(request.settings),
      startedAt: now, startReason: 'Read the prepared work.', finish: slot.finish, finishedAt: now,
      finishReason: 'Submit the synthetic response.', result: 'success', reporter: 'synthetic-harness',
      taskSha256: sha256(read(prep + '/work/task.json')),
      inputs: request.inputs.map(({ ref, sha256 }) => ({ ref, sha256 })), outputs: [{ ...output }],
    };
    options.result?.(slot, report);
    write('result-' + trial + '.json', report);
    for (const { path } of report.outputs) write(results + '/' + path, content);
    await invoke(['trial', 'record', history, prep, 'result-' + trial + '.json', '--files', results, '--out', run]);
    index.runs.push(run);
    history = run + '/review.jsonl';
    now = report.finishedAt;
    if (report.result !== 'success' || !report.outputs.length) return;
    const bytes = read(run + '/outputs/' + report.outputs[0].path);
    returned.set(trial, bytes);
    return JSON.parse(bytes);
  }

  async function evaluate(item, slot, answer, expected) {
    const facts = observations(item, slot, answer, expected);
    options.facts?.(slot, facts);
    const through = append('facts-' + slot.trial, facts);
    const advice = new Map();
    for (const decision of item.decisions.filter(row => row.trial === slot.trial)) {
      const { trial, actor, side, id } = decision;
      if (options.omitDecision?.(decision)) continue;
      const additional = options.beforeDecision?.(decision, facts);
      if (additional?.length) append('before-' + id, additional);
      if (decision.kind === 'vote') {
        const judge = round[side];
        const vote = {
          kind: 'observation', id, actor, goal: policy.scope.goal, subject: trial, trial,
          source: { trial, output: slot.output.name }, measure: 'judgement/' + judge.rubricDigest, unit: judge.unit,
          ...(judge.persona && { persona: judge.persona }), supports: slot.facts,
          circumstances: 'Independent synthetic session ' + id + ' with only the assigned answer and facts.',
          value: side === 'incumbent' || facts[1].value === 0, reason: 'Check the list for missing readers.',
        };
        options.vote?.(decision, vote);
        append(id, [vote]);
        advice.set(side, vote.value === policy.target ? 'accept' : 'investigate');
      } else {
        const card = policy.scope.role === 'card' && side === 'incumbent' ? 'initial' : 'card';
        const request = impactRequest({ trial, id, actor, through, at: now });
        options.assess?.(decision, request);
        write(id + '.json', request);
        const execution = options.withoutRun?.(decision) ? [] : ['--run', 'run-' + trial];
        await invoke(['scorecard', 'assess', history, card, id + '.json', ...execution, '--out', id]);
        index.assessments.push(id);
        history = id + '/review.jsonl';
        const { summary } = readJson(file(id + '/assessment.json'));
        advice.set(side, summary === 'met' ? 'accept' : 'investigate');
      }
    }
    return advice;
  }

  for (const [i, item] of pilot.cases.slice(0, options.limit).entries()) {
    const expected = mappings[i].slice(0, 2);
    const advice = new Map();
    commission(item.producers[0]);
    const producers = [...item.producers];
    options.order?.(producers);
    for (const slot of producers) {
      const readers = slot.side === 'common' && i < 2 ? expected.slice(0, 1) : [...expected];
      const response = { readers, evidence: slot.side === 'challenger' ? mappings[i][2] : 'See mapping.' };
      options.answer?.(slot, response);
      const answer = await execute(slot, response);
      if (answer) {
        for (const [side, label] of await evaluate(item, slot, answer, expected)) advice.set(side, label);
      }
    }
    if (advice.size !== 2 || options.producersOnly) continue;
    commission(item.consumers[0]);
    for (const slot of item.consumers) {
      const readers = slot.side === 'incumbent' && i < 2 ? expected.slice(0, 1) : [...expected];
      const response = { readers };
      options.plan?.(slot, response, expected);
      const plan = await execute(slot, response, advice.get(slot.side));
      if (plan && options.observe) append('observed-' + slot.trial, options.observe(slot, plan, expected, policy));
    }
  }
  if (options.more) append('later-pilot', options.more(pilot));
  const review = file(history);
  const indexPath = file('operational-index.json');
  write('operational-index.json', index);
  const snapshot = await historyOf(read(history));
  return { ...setup, snapshot, review, index, indexPath, view: await loadView(snapshot, indexPath) };
}

// Synthetic provenance exercises the operational branch of the selection
// rule. These fixtures make no claim about use outside this example.
export function benefitSample(t, options = {}) {
  return pilotSample(t, {
    ...options,
    observe(slot, plan, expected, policy) {
      const { trial, observer, output } = slot;
      const observation = {
        kind: 'observation', actor: observer, goal: policy.consumer.goal, trial, subject: trial,
        source: { trial, output: output.name }, circumstances: 'Synthetic account for one isolated planning session.',
        reason: 'Check the retained plan against the synthetic mapping.',
      };
      const rows = [
        { ...observation, id: slot.outcome, measure: 'missed-readers', unit: 'consumers',
          value: expected.filter(name => !plan.readers.includes(name)).length, denominator: expected.length },
        { ...observation, id: slot.provenance, measure: 'evaluation/1/provenance', unit: 'use',
          value: options.provenance ?? 'operational', reason: 'Test fixture representing reported provenance.' },
      ];
      if (policy.when) rows.push({ ...observation, ...policy.when, id: slot.applicability, value: true });
      for (const [i, { measure, unit, target }] of policy.safeguards.entries()) {
        rows.push({ ...observation, id: slot.safeguards[i], measure, unit, value: target, denominator: expected.length });
      }
      options.readings?.(slot, rows);
      return rows;
    },
    more(pilot) {
      const entries = options.more?.(pilot) ?? [];
      if (options.close !== false) {
        const index = entries.findIndex(row => row.at && timeKey(row.at) >= timeKey(pilot.closesAt));
        entries.splice(index < 0 ? entries.length : index, 0, {
          kind: 'finding', id: 'operational-close', actor: 'coordinator', target: pilot.id, at: pilot.closesAt,
          method: 'Review cutoff', interpretation: 'The operational interval has ended.',
          reason: 'Close the comparison as scheduled.', uncertainty: 'Some sessions may not have returned.',
          proposal: 'Review all reserved outcomes.', supports: [], refutes: [],
        });
      }
      return entries;
    },
  });
}
