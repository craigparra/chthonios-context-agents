import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { prepare } from '../../src/evaluation/audit.js';
import { compareText, sha256 } from '../../src/kit/version.js';
import { loadView } from '../../src/selection/evidence.js';
import { decide, define, register, review } from '../../src/selection/review.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes, readJson, readUnder, unseal } from '../../src/trial/storage.js';
import { inProcess } from '../benchmark/example.js';
import { extend } from '../evaluation/returns.js';
import { at } from './fixtures.js';
import { benefitSample, pilotRequest } from './pilot.js';
import { prospective, sample } from './study.js';

export function query({ review, indexPath, policy }, from) {
  return { review, index: indexPath, policy: policy.id, ...(from && { from }) };
}

function relative(root, ...files) {
  return files.map(file => path.relative(root, file));
}

export function inspect(setup, from) {
  const { root, installed } = setup;
  const options = query(setup, from);
  return installed ? installed(['selection', 'review', ...relative(root, options.review, options.index),
    options.policy, ...(from ? ['--from', from] : [])]) : review(options);
}

function publish(invoke, operation, { review, input, index, out }) {
  if (invoke) {
    const root = path.dirname(out);
    return invoke(['selection', operation, ...relative(root, review, index, input), '--out', path.basename(out)]);
  }
  const write = operation === 'define' ? define : operation === 'register' ? register : decide;
  return write({ review, index, input, out });
}

// Explicitly advance both the accepted history and the private index. Keep
// each earlier index intact so a caller can review the original cutoff too.
export async function act(setup, name, request, operation = 'decide') {
  const { file, indexPath: prior, installed } = setup;
  const input = file(name + '.json');
  fs.writeFileSync(input, jsonBytes(request));
  const receipt = await publish(installed, operation, { review: setup.review, index: prior, input, out: file(name) });
  const review = file(name + '/review.jsonl');
  const index = { ...setup.index, events: [...setup.index.events, name] };
  const indexPath = file(name + '-index.json');
  fs.writeFileSync(indexPath, jsonBytes(index));
  const snapshot = await historyOf(fs.readFileSync(review));
  const view = await loadView(snapshot, indexPath);
  const event = view.events.get(request.id);
  const additions = operation === 'define' ? { policy: event.record.result } :
    operation === 'register' ? { round: event.record.result } :
    request.action === 'trial' ? { pilot: event.record.result.pilot, trialRequest: request } :
    request.action === 'adopt' ? { adoption: event } : {};
  return { ...setup, ...additions, event, receipt, review, index, indexPath, snapshot, view };
}

export function decision(setup, action, id, fields = {}) {
  const { snapshot, policy, view } = setup;
  const latest = [...view.events.values()].filter(row => row.record.scope === policy.key).at(-1);
  return {
    format: 'chthonios-selection-decision/1', action, id, actor: 'selector', at: snapshot.history.cutoff.at,
    policy: policy.id, prefix: snapshot.prefix, previous: latest.record.digest,
    reason: 'Follow the rule for this comparison.', uncertainty: 'Critical migrations were excluded.',
    alternative: 'Request a new comparison.', proposal: 'Check the handover.', supports: [], refutes: [],
    ...fields,
  };
}

export function adoptionRequest(setup) {
  return decision(setup, 'adopt', 'A26', {
    round: setup.round.id, at: at('10:01'), constraints: setup.trialRequest.constraints,
    reason: 'The challenger improved two families and met the requirements in all four.',
    monitoring: { observer: 'incident-observer', instructions: 'Trace later plans.', reviewAt: at('18:00') },
  });
}

// Supply invoke(argv) for every installed command, or use the application
// functions in process. Both paths read back the real published records.
export async function workflow(t, options = {}) {
  const { invoke, stop } = options;
  const prepared = await prospective(t, {
    ...options, invoke: invoke ?? (options.root && verified(options.root, inProcess(options.root))),
    publish: args => publish(invoke, 'define', args),
    defineAudit: invoke && (({ review, study, design, materials, out }) => invoke([
      'evaluation', 'define', ...relative(path.dirname(out), review, study, design, materials), '--out', 'audit',
    ])),
  });
  const setup = { ...prepared, installed: invoke };
  if (stop === 'prospective') return setup;
  const registered = await act(setup, 'round', setup.request, 'register');
  if (stop === 'round') return registered;
  for (const [i] of registered.registration.assignments.entries()) {
    const out = 'packet-' + (i + 1);
    if (invoke) await invoke(['evaluation', 'prepare', 'round/review.jsonl', 'audit', String(i + 1), '--out', out]);
    else await prepare({ review: registered.review, audit: setup.file('audit'), number: i + 1, out: setup.file(out) });
  }
  const checked = await sample(t, { ...options.qualification, setup: registered });
  if (stop === 'checked') return checked;
  const trial = await act(checked, 'pilot', pilotRequest(checked));
  if (stop === 'pilot') return trial;
  const observed = await benefitSample(t, { ...options, setup: trial });
  if (stop === 'observed') return observed;
  return act(observed, 'choice', adoptionRequest(observed));
}

// Commission a separate session on the retained answer after adoption. None
// of the new starts or observations is part of the closed operational pair.
export async function later(setup, trial, options = {}) {
  const { pilot, policy, file, invoke, snapshot, index } = setup;
  const item = pilot.cases[0];
  const side = options.side ?? 'challenger';
  const slot = item.consumers.find(row => row.side === side);
  const { instructions, settings, actor, output } = slot;
  const now = options.time ?? at('11:00');
  const write = (name, value) => fs.writeFileSync(file(name), jsonBytes(value));
  const input = slot.inputs[0];
  const producer = input.ref.trial;
  const bytes = fs.readFileSync(file('run-' + producer + '/outputs/answer.json'));
  const files = trial + '-files', prep = trial + '-prep', run = trial + '-run';
  fs.mkdirSync(file(files));
  fs.writeFileSync(file(files + '/' + input.path), bytes);
  const inputs = [{ ...input, ref: options.alias ?? input.ref, sha256: sha256(bytes) }];
  if (slot.advice) {
    const label = options.label ?? (side === 'challenger' ? 'investigate' : 'accept');
    fs.writeFileSync(file(files + '/advice.txt'), label + '\n');
    inputs.push(slot.advice[label]);
  }
  const commission = {
    ...slot.terms, id: trial + '-commission', maxTrials: 1, at: now, until: at('17:00'),
    permitted: inputs.map(row => row.ref), ...options.terms,
  };
  const before = await extend(snapshot, [commission]);
  const history = trial + '.jsonl';
  fs.writeFileSync(file(history), before.bytes);
  write(trial + '.json', {
    format: 'chthonios-trial-request/1', corpus: 'impact', trial, actor, commission: commission.id, at: now,
    reason: 'Plan another change.', intent: 'initial', instructions, settings, inputs,
  });
  await invoke(['trial', 'prepare', history, trial + '.json', '--files', files, '--out', prep]);
  const result = {
    format: 'chthonios-trial-result/1', trial, actor, settings, reporter: 'synthetic-harness',
    startedAt: now, finishedAt: now, startReason: 'Read the answer.', finishReason: 'Submit the plan.',
    result: 'success', finish: 'finish-' + trial, outputs: [output],
    inputs: inputs.map(({ ref, sha256 }) => ({ ref, sha256 })),
    taskSha256: sha256(fs.readFileSync(file(prep + '/work/task.json'))),
  };
  options.result?.(result);
  write(trial + '-result.json', result);
  write(files + '/' + output.path, { readers: options.success ? ['Dispatch', 'Courier'] : ['Dispatch'] });
  await invoke(['trial', 'record', history, prep, trial + '-result.json', '--files', files, '--out', run]);
  const updated = { ...index, runs: [...index.runs, run] };
  const indexPath = file(trial + '-index.json');
  fs.writeFileSync(indexPath, jsonBytes(updated));
  const after = await historyOf(fs.readFileSync(file(run + '/review.jsonl')));
  const view = await loadView(after, indexPath);
  const observation = {
    kind: 'observation', actor: 'downstream-observer', trial, subject: trial, goal: policy.consumer.goal,
    source: { trial, output: output.name }, reason: 'Check the retained plan.', circumstances: 'Synthetic mapping.',
  };
  const outcome = { ...observation, id: trial + '-outcome', measure: 'missed-readers', value: options.success ? 0 : 1,
    unit: 'consumers', denominator: 2 };
  const provenance = { ...observation, id: trial + '-type', measure: 'evaluation/1/provenance', value: 'operational',
    unit: 'use', reason: 'Test fixture representing reported provenance.' };
  const decision = slot.advice ? item.decisions.find(row => row.side === side).id : null;
  const link = { producer, decision, circumstance: policy.scope.circumstance };
  const report = {
    ...observation, actor: 'incident-observer', subject: 'A26', id: trial + '-report',
    measure: 'selection/1/incident', value: 'adverse', unit: 'use', supports: [outcome.id],
    circumstances: 'selection/1/' + JSON.stringify(link) + '\nChecked the synthetic plan against the answer.',
  };
  return { ...setup, view, snapshot: after, review: file(run + '/review.jsonl'), index: updated, indexPath, outcome, provenance, report, link };
}

export async function append(setup, name, entries) {
  const review = setup.file(name + '.jsonl');
  const snapshot = await extend(setup.snapshot, entries);
  fs.writeFileSync(review, snapshot.bytes);
  return { ...setup, review, snapshot, view: await loadView(snapshot, setup.indexPath) };
}

export async function incident(setup, options = {}) {
  const use = await later(setup, 'later', options);
  return append(use, 'incident', [use.outcome, use.provenance, use.report]);
}

export async function rollback(setup) {
  return act(setup, 'rollback', decision(setup, 'rollback', 'K26', {
    target: 'A26', reason: 'A later plan missed a required reader.', refutes: [setup.report.id],
    proposal: 'Investigate the omission and retain the previous research kit.',
  }));
}

// Use the installed binary outside the checkout. The caller owns the temporary
// home and can measure a single process, including output capture, before parsing.
export function session(home, name, cli, measure) {
  const root = path.join(home, name);
  fs.mkdirSync(root);
  const config = path.join(home, '.config/chthonios-mcp/config.json');
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, '{PRIVATE');
  const env = { HOME: home, CHTHONIOS_MCP_CONFIG: config, PATH: process.env.PATH };
  function invoke(args) {
    const start = performance.now();
    const bytes = execFileSync(cli, args, { cwd: root, env, stdio: 'pipe', maxBuffer: 128 * 1024 * 1024 });
    measure?.(args, start, performance.now(), bytes.length);
    return JSON.parse(bytes);
  }
  return { root, invoke };
}

// Check each isolated handoff before allowing the harness to write a return.
// An evaluation assignment has its own registered manifest. Benchmark and
// ordinary trial work share the trial receipt's exact task and input hashes.
function verified(root, invoke) {
  return async args => {
    const result = await invoke(args);
    if (args[1] !== 'prepare') return result;
    const dir = path.join(root, args.at(-1));
    const work = path.join(dir, 'work');
    const names = fs.readdirSync(work, { recursive: true }).filter(name => !fs.lstatSync(path.join(work, name)).isDirectory());
    const actual = names.sort(compareText).map(name => [name, sha256(readUnder(work, name))]);
    const receipt = readJson(path.join(dir, 'receipt.json'));
    if (args[0] === 'evaluation') {
      const audit = readJson(path.join(root, args[3], 'evaluation.json'));
      const { number, id, digest, manifest, aliases, responses } = audit.assignments[Number(args[4]) - 1];
      assert.deepEqual(result, { number, id, digest });
      assert.deepEqual(receipt, { number, id, digest, manifest, aliases, responses });
      assert.deepEqual(actual, manifest);
      assert.equal(sha256(jsonBytes(actual)), digest);
    } else {
      const { request, taskSha256 } = unseal(receipt, 'chthonios-trial-preparation/1');
      const expected = request.inputs.map(({ path, sha256 }) => ['inputs/' + path, sha256]);
      expected.push(['task.json', taskSha256]);
      assert.deepEqual(actual, expected.sort(([a], [b]) => compareText(a, b)));
    }
    return result;
  };
}

// Synthetic evidence throughout, including the fixture for reported operational
// use. The simulated control changes only the provenance of those same plans.
export async function selectionExample(root, invoke, { provenance = 'operational' } = {}) {
  const simulated = provenance === 'simulated';
  const setup = await workflow(null, {
    root, invoke: verified(root, invoke), provenance, stop: simulated ? 'observed' : undefined,
  });
  const current = await inspect(setup);
  const [{ qualification, benefit: trial }] = current.rounds;
  if (simulated) {
    assert.equal(trial.status, 'blocked');
    assert.ok(trial.reasons.includes('simulated-provenance'));
    assert.deepEqual(current.adoptions, []);
    const original = fs.readFileSync(setup.review);
    await assert.rejects(act(setup, 'choice', adoptionRequest(setup)), error =>
      error.status === 1 && error.stdout.length === 0 && /selection authority or eligibility denied/.test(error.stderr));
    assert.deepEqual(fs.readFileSync(setup.review), original);
    assert.equal(fs.existsSync(setup.file('choice')), false);
    return { qualification, trial, adopted: null, held: null, comparison: null, rollback: null };
  }
  const use = await incident(setup);
  const held = await inspect(use);
  const comparison = await inspect(use, 'A26');
  const restored = await inspect(await rollback(use));
  return { qualification, trial, adopted: current, held, comparison, rollback: restored };
}

// Scale the unstarted benchmark only. The three control constructions are real
// fixture records and still count against the synthetic policy's start budget.
export function plannedExample(root) {
  return workflow(null, {
    root, stop: 'round',
    changeBenchmark(data) {
      data.design.repetitions = 200;
      const entries = data.bytes.toString().trimEnd().split('\n').map(line => JSON.parse(line));
      for (const entry of entries) {
        if (entry.kind === 'commission' || entry.id === 'G1') entry.maxTrials = 400;
      }
      data.bytes = Buffer.concat(entries.map(jsonBytes));
    },
    changePolicy(policy) {
      policy.maximum.attempts = 1240;
    },
  });
}
