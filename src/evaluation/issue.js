import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { compareText } from '../kit/version.js';
import { timeKey } from '../review/corpus.js';
import { bound } from '../scorecard/history.js';
import { checkedInputs, mergeIndex, refKey } from '../trial/bindings.js';
import { historyOf, verifyPrefix } from '../trial/history.js';
import { inputSchema } from '../trial/protocol.js';
import { checkDirectory, jsonBytes, readJson, readUnder, seal, unseal } from '../trial/storage.js';
import { checkFindingId } from './protocol.js';

const format = 'chthonios-evaluation-result/1';
const text = z.string().refine(value => value.trim().length > 0 && value.isWellFormed(), 'expected nonblank text');
const digest = inputSchema.shape.sha256;
const requestSchema = z.strictObject({
  format: z.literal('chthonios-evaluation-finding/1'), id: text, actor: text, at: z.iso.datetime(),
  subject: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('card'), digest }),
    z.strictObject({ kind: z.literal('criterion'), digest, key: text }),
    z.strictObject({ kind: z.literal('judge'), id: text, rubric: digest }),
    z.strictObject({
      kind: z.enum(['benchmark', 'evaluation', 'handover', 'secretariat-decision', 'goal', 'panel-instruction']), id: text,
    }),
  ]),
  interpretation: text, reason: text, uncertainty: text, proposal: text, supports: z.array(text), refutes: z.array(text),
});

const binding = z.strictObject({ id: text, digest });
const bindingsSchema = z.strictObject({
  study: binding, audit: binding, controls: z.array(binding), runs: z.array(binding), assessments: z.array(binding),
});

function knownSubject({ snapshot, study, audit }, { kind, id, digest, key, rubric }, report) {
  const { history, mandates } = snapshot;
  const entry = history.byId.get(id);
  const card = audit.materials.cards.find(item => item.digest === digest);
  switch (kind) {
    case 'benchmark': return id === study.design.id;
    case 'evaluation': return id === audit.finding.id;
    case 'card': return !!card;
    case 'criterion': return card?.definition.criteria.some(item => item.key === key);
    case 'judge': return report.readings.votes.some(({ evaluator }) => evaluator.actor === id && evaluator.rubric === rubric);
    case 'handover': return report.outcomes.consumers.some(row => row.trial === id && row.links.length);
    case 'goal': return entry?.kind === 'goal';
    case 'secretariat-decision': return (mandates.decisions.has(id) || entry?.kind === 'finding') &&
      history.participants.get(entry.actor).type === 'agent';
    case 'panel-instruction': return mandates.decisions.has(id) && entry.actor === history.header.panel;
  }
}

export function evidenceBindings({ audit, study, batch }) {
  const byId = (a, b) => compareText(a.id, b.id);
  const runs = records => [...records].map(([id, { digest }]) => ({ id, digest })).sort(byId);
  return {
    study: { id: study.design.id, digest: study.digest },
    audit: { id: audit.finding.id, digest: audit.registration.digest },
    controls: runs(audit.materials.controls.runs), runs: runs(batch.runs),
    assessments: batch.applications.map(({ finding, assessment }) =>
      ({ id: finding.id, digest: assessment.digest })).sort(byId),
  };
}

export async function issueFinding(context, declaration, report) {
  const { snapshot, audit } = context;
  const { history, prefix, bytes } = snapshot;
  const request = requestSchema.parse(declaration);
  const { id, actor, at, subject, interpretation, reason, uncertainty, proposal, supports, refutes } = request;
  if (!['closed', 'historical'].includes(report.ledger.state)) throw new Error('Collection is still provisional');
  if (history.participants.get(actor)?.type !== 'agent') throw new Error('Finding requires a declared agent');
  if (timeKey(at) < timeKey(history.cutoff.at)) throw new Error('Finding precedes the review cutoff');
  if (!knownSubject(context, subject, report)) throw new Error('Unknown evaluation finding subject');
  checkFindingId(context.study, id);
  if (audit.assignments.some(row => row.id === id || row.responses.some(response => response.id === id))) {
    throw new Error('Finding ID is reserved for an assignment or response');
  }

  const record = seal({ format, prefix, request, bindings: evidenceBindings(context), report });
  const finding = {
    kind: 'finding', pos: prefix.pos + 1, id, actor, at, target: audit.finding.id,
    method: 'evaluation-result/1/' + record.digest,
    interpretation: jsonBytes(subject).toString() + interpretation, reason, uncertainty, proposal, supports, refutes,
  };
  // The ordinary reader enforces position, fresh ID and earlier observation citations.
  const separator = bytes.at(-1) === 10 ? [] : [Buffer.from('\n')];
  const next = await historyOf(Buffer.concat([bytes, ...separator, jsonBytes(finding)]));
  return { record, next };
}

// Check the successor boundary as bytes too. A separator inserted by the
// later issue cannot supply a missing final LF for an earlier registration.
function verifyFinding(snapshot, prefix, finding) {
  verifyPrefix(snapshot, prefix);
  const start = prefix.length + (snapshot.bytes[prefix.length - 1] === 10 ? 0 : 1);
  const expected = jsonBytes(finding);
  if (finding.pos !== prefix.pos + 1 || !expected.equals(snapshot.bytes.subarray(start, start + expected.length))) {
    throw new Error('Finding outside issued history');
  }
}

// Select from the already verified current batch. A run directory may carry a
// longer accepted history today. Only its sealed execution must fit the cutoff.
function earlierBatch(snapshot, batch, bindings) {
  const runs = new Map();
  for (const { id, digest } of bindings.runs) {
    const run = batch.runs.get(id);
    if (!run || run.digest !== digest) throw new Error('Missing or changed issued run');
    verifyPrefix(snapshot, run.execution.prefix);
    runs.set(id, run);
  }
  const supplied = new Map(batch.applications.map(item => [item.finding.id, item]));
  const applications = bindings.assessments.map(({ id, digest }) => {
    const application = supplied.get(id);
    if (!application || application.assessment.digest !== digest) throw new Error('Missing or changed issued assessment');
    const { assessment, finding } = application;
    verifyFinding(snapshot, assessment.issue, finding);
    if (assessment.execution && runs.get(assessment.request.trial)?.digest !== assessment.execution.digest) {
      throw new Error('Missing issued assessment execution');
    }
    return application;
  }).sort((a, b) => a.finding.pos - b.finding.pos);
  const index = mergeIndex([], [...runs.values()].flatMap(run => run.execution.index));
  const hashes = new Map(index.map(({ ref, sha256 }) => [refKey(ref), sha256]));
  for (const { execution } of runs.values()) checkedInputs(execution, hashes);
  return { runs, applications, hashes };
}

export async function replayIssue(context, dir, buildReport) {
  checkDirectory(dir);
  const document = readJson(dir + '/evaluation-result.json');
  const { prefix, bindings, request } = unseal(document, format);
  const { audit, study } = context;
  const snapshot = await bound(context.snapshot, prefix);
  verifyFinding(snapshot, audit.registration.prefix, audit.finding);
  const batch = earlierBatch(snapshot, context.batch, bindingsSchema.parse(bindings));
  const original = { snapshot, audit, study, batch };
  if (!isDeepStrictEqual(evidenceBindings(original), bindings)) throw new Error('Issued evidence bindings differ');
  const report = buildReport(snapshot, audit, study, batch);
  const { record, next } = await issueFinding(original, request, report);
  if (!jsonBytes(record).equals(jsonBytes(document))) throw new Error('Evaluation result differs from reconstruction');
  for (const bytes of [context.snapshot.bytes, readUnder(dir, 'review.jsonl')]) {
    if (!next.bytes.equals(bytes.subarray(0, next.prefix.length))) throw new Error('Evaluation finding successor mismatch');
  }
  return report;
}
