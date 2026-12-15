import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { openStudy } from '../benchmark/study.js';
import { openAudit } from '../evaluation/audit.js';
import { bound } from '../scorecard/history.js';
import { replayBatch } from '../scorecard/replay.js';
import { checkedInputs, mergeIndex, refKey } from '../trial/bindings.js';
import { checkDirectory, checkNames, jsonBytes, readJson } from '../trial/storage.js';
import { openEvent, sortedBindings } from './event.js';

const directories = z.array(z.string());
const indexSchema = z.strictObject({
  format: z.literal('chthonios-selection-index/1'),
  events: directories, studies: directories, audits: directories, runs: directories, assessments: directories,
});

async function records(snapshot, dirs, open, idOf) {
  const rows = new Map();
  for (const dir of dirs) {
    const row = await open(snapshot, dir);
    const id = idOf(row);
    if (rows.has(id)) throw new Error('Duplicate selection evidence ID');
    rows.set(id, row);
  }
  const position = id => snapshot.history.byId.get(id).pos;
  return new Map([...rows].sort(([a], [b]) => position(a) - position(b)));
}

function hashesFor(runs, declared = []) {
  const index = mergeIndex(declared, runs.flatMap(({ execution }) => execution.index));
  const hashes = new Map(index.map(({ ref, sha256 }) => [refKey(ref), sha256]));
  for (const { execution } of runs) checkedInputs(execution, hashes);
  return hashes;
}

// A benchmark reader sees exactly its own scheduled executions. In particular
// a later pilot cannot supply new bindings to the original benchmark report.
export function restrictBatch(batch, allowedTrials) {
  const runs = new Map([...batch.runs].filter(([id]) => allowedTrials.has(id)));
  const applications = batch.applications.filter(({ assessment }) => allowedTrials.has(assessment.request.trial));
  return { runs, applications, hashes: hashesFor([...runs.values()]) };
}

// All selected records have already been rebuilt against the same accepted
// bytes. Require the entire issued line, including its LF, even when the
// shortened history parses successfully without that LF.
function findingEnd(snapshot, prefix, finding) {
  const separator = snapshot.bytes[prefix.length - 1] === 10 ? 0 : 1;
  return prefix.length + separator + jsonBytes(finding).length;
}

function verifiedView(snapshot, events, studies, audits, runs, applications, paths) {
  const evidence = new Map();
  const declared = [], executions = [];
  function bind(kind, id, digest, end) {
    if (end > snapshot.prefix.length) throw new Error('Selection evidence outside requested prefix');
    if (evidence.has(id)) throw new Error('Duplicate selection evidence ID');
    evidence.set(id, { binding: { kind, id, digest }, end });
  }
  function execution(kind, id, run) {
    bind(kind, id, run.digest, run.execution.prefix.length);
    executions.push(run);
  }

  for (const [id, { record, next }] of events) {
    bind('event', id, record.digest, next.prefix.length);
    if (record.action === 'define' && record.request.starting.role === 'work') {
      declared.push(...record.request.starting.inputs);
    }
  }
  for (const [id, study] of studies) {
    const finding = snapshot.history.byId.get(id);
    if (!finding) throw new Error('Benchmark registration outside requested prefix');
    bind('study', id, study.digest, findingEnd(snapshot, study.prefix, finding));
    for (const condition of study.conditions) declared.push(...condition.inputs);
  }
  for (const [id, { registration, materials, finding }] of audits) {
    if (studies.get(materials.study.design.id)?.digest !== materials.study.digest) {
      throw new Error('Expected the registered study retained by the audit');
    }
    bind('audit', id, registration.digest, findingEnd(snapshot, registration.prefix, finding));
    for (const [trial, run] of materials.controls.runs) execution('control', trial, run);
    for (const prior of materials.priors) {
      for (const set of prior.sets) declared.push(...set.inputs, ...set.answers.map(answer => answer.output));
    }
  }
  for (const [id, run] of runs) execution('run', id, run);
  for (const { assessment, finding } of applications) {
    bind('assessment', finding.id, assessment.digest, findingEnd(snapshot, assessment.issue, finding));
    if (assessment.execution && runs.get(assessment.request.trial)?.digest !== assessment.execution.digest) {
      throw new Error('Missing original assessment execution');
    }
  }
  for (const { record } of events.values()) {
    for (const binding of record.bindings) {
      const item = evidence.get(binding.id);
      if (!item || !isDeepStrictEqual(item.binding, binding) || item.end > record.prefix.length) {
        throw new Error('Missing or changed evidence for selection event');
      }
    }
  }
  const bindings = sortedBindings([...evidence.values()].map(item => item.binding));
  const batch = { runs, applications, hashes: hashesFor(executions, declared) };
  return { snapshot, events, studies, audits, batch, bindings, paths };
}

export async function loadView(snapshot, indexPath) {
  const { events, studies, audits, runs, assessments } = indexSchema.parse(readJson(indexPath));
  checkNames([...events, ...studies, ...audits, ...runs, ...assessments]);
  const paths = [];
  function directory(name) {
    const dir = path.dirname(indexPath) + '/' + name;
    checkDirectory(dir);
    paths.push(dir);
    return dir;
  }
  const choices = await records(snapshot, events.map(directory), openEvent, event => event.finding.id);
  const benchmarks = await records(snapshot, studies.map(directory), openStudy, study => study.design.id);
  const evaluations = await records(snapshot, audits.map(directory), openAudit, audit => audit.finding.id);
  const allowed = new Set(snapshot.trials.keys());
  for (const study of benchmarks.values()) {
    for (const { request } of study.slots) allowed.add(request.trial);
  }
  const batch = await replayBatch(snapshot, assessments.map(directory), runs.map(directory), allowed);
  const ordered = new Map([...batch.runs].sort(([, a], [, b]) => a.execution.start.pos - b.execution.start.pos));
  return verifiedView(snapshot, choices, benchmarks, evaluations, ordered, batch.applications, paths);
}

export async function subset(view, prefix, bindings) {
  const snapshot = await bound(view.snapshot, prefix);
  const requested = sortedBindings(bindings);
  const ids = new Set(requested.map(item => item.id));
  const pick = map => new Map([...map].filter(([id]) => ids.has(id)));
  const earlier = verifiedView(snapshot, pick(view.events), pick(view.studies), pick(view.audits),
    pick(view.batch.runs), view.batch.applications.filter(item => ids.has(item.finding.id)), view.paths);
  if (!isDeepStrictEqual(earlier.bindings, requested)) throw new Error('Missing or changed selection bindings');
  return earlier;
}
