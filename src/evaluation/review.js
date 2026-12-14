import { evidenceDirectories } from '../benchmark/evidence.js';
import { report as benchmarkReport } from '../benchmark/report.js';
import { inventory } from '../benchmark/slots.js';
import { openStudy } from '../benchmark/study.js';
import { publish } from '../scorecard/history.js';
import { replayBatch } from '../scorecard/replay.js';
import { historyOf } from '../trial/history.js';
import { jsonBytes, readFile, readJson } from '../trial/storage.js';
import { openAudit } from './audit.js';
import { changes } from './changes.js';
import { contrasts } from './contrasts.js';
import { coverage } from './coverage.js';
import { disputes } from './disputes.js';
import { freshness } from './freshness.js';
import { evidenceBindings, issueFinding, replayIssue } from './issue.js';
import { outcomes } from './outcomes.js';
import { preferences } from './preferences.js';
import { readings } from './readings.js';
import { collect } from './responses.js';

function registration({ registration, materials, finding, sets }) {
  const { digest, prefix, design, priors } = registration;
  return {
    id: finding.id, digest, prefix, finding, design, priors,
    cards: materials.cards.map(({ digest, definition }) => ({ digest, definition })),
    sets: sets.map(({ id, inputs, gaps, answers }) => ({ id, inputs, gaps, answers })),
  };
}

function publicLedger(ledger) {
  const responses = ledger.responses.map(({ assignment, ...row }) => {
    const { id, number, actor, role, persona, trial, digest } = assignment;
    return { ...row, assignment: { id, number, actor, role, persona, trial, digest } };
  });
  return { ...ledger, responses };
}

function gapsFor(ledger, benchmark, coverage) {
  const gaps = [];
  if (ledger.state === 'historical') gaps.push('No controlled sample tests detection or equivalence.');
  if (ledger.state === 'provisional') gaps.push('Collection remains open. Controlled results are provisional.');
  if (ledger.outstanding.length) gaps.push('Some reserved responses are missing.');
  if (ledger.registrationDisputes.length) gaps.push('A registration dispute suspends independent conclusions.');
  if (!benchmark.registration.card.definition.expectation) gaps.push('The original card has no expectation.');
  if (benchmark.slots.some(row => row.finish && !row.availability.run)) gaps.push('Some execution records are missing.');
  if (benchmark.slots.some(row => row.primary && !row.primary.verified)) gaps.push('Some primary assessments are unverified.');
  if (coverage.representativeness === 'unknown') gaps.push('No independent operational sample establishes coverage.');
  return gaps;
}

function investigations(benchmark, coverage, contrasts, outcomes) {
  const targets = [];
  for (const row of coverage.scenarios) {
    const reasons = ['absent', 'developmentOnly', 'untested'].filter(key => row[key]);
    if (!reasons.length) continue;
    targets.push({
      subject: { kind: 'benchmark', id: benchmark.registration.id }, scenario: row.id, reasons,
      cases: row.cases.map(item => item.caseId),
      observations: coverage.encounters.filter(item => item.scenario === row.id && item.independent)
        .map(item => item.observation),
    });
  }
  for (const row of contrasts.decisions) {
    if (row.correct !== false) continue;
    const { evaluator, set, trial, result, evidence, reference } = row;
    const subject = evaluator.card ? { kind: 'card', digest: evaluator.card }
      : { kind: 'judge', id: evaluator.actor, rubric: evaluator.rubric };
    targets.push({ subject, set, trial, result, evidence, reference: reference.id, independent: row.independent });
  }
  for (const { finding, producer, uses } of [...outcomes.predictions, ...outcomes.retrospective]) {
    for (const { trial, originalVerdict, verdict, retrospective } of uses) {
      if (originalVerdict !== 'contradicts' && verdict !== (retrospective ? 'supports' : 'contradicts')) continue;
      targets.push({
        subject: { kind: 'handover', id: trial }, finding, producer, originalVerdict, verdict, retrospective,
      });
    }
  }
  return targets;
}

export function buildReport(snapshot, audit, study, batch) {
  if (study.digest !== audit.registration.studyDigest) throw new Error('Benchmark differs from evaluation registration');
  // Freshness merges and checks the binding indexes and actual input claims of
  // every run, including failures. The benchmark keeps its own evidence index.
  const fresh = freshness(snapshot, audit, batch);
  const benchmark = benchmarkReport(snapshot, study, batch, inventory(snapshot, study, batch));
  const challenges = disputes(snapshot);
  const ledger = collect(snapshot, audit, challenges);
  const covered = coverage(snapshot, audit, benchmark, challenges);
  const results = readings(snapshot, audit, ledger, challenges);
  const comparisons = contrasts(results, fresh);
  const followed = outcomes(snapshot, audit, benchmark, batch, challenges, fresh);
  const observations = snapshot.history.entries.filter(entry => entry.kind === 'observation').map(({ id, pos }) => ({ id, pos }));
  const findings = snapshot.history.entries.filter(entry => entry.kind === 'finding' && entry.target === audit.finding.id);
  return {
    format: 'chthonios-evaluation-report/1', corpus: study.design.corpus, registration: registration(audit),
    cutoff: { ...snapshot.prefix, at: snapshot.history.cutoff.at },
    evidence: { ...evidenceBindings({ audit, study, batch }), observations },
    benchmark, disputes: challenges.records, ledger: publicLedger(ledger), coverage: covered,
    freshness: [...fresh].map(([set, row]) => ({ set, ...row })), readings: results, contrasts: comparisons,
    outcomes: followed, preferences: preferences(snapshot, benchmark, followed), findings,
    gaps: gapsFor(ledger, benchmark, covered), investigations: investigations(benchmark, covered, comparisons, followed),
  };
}

export async function review({ review, study: directory, audit: registration, evidence, issue, out, from }) {
  if ((issue === undefined) !== (out === undefined) || (issue !== undefined && from !== undefined)) {
    throw new Error('Use --issue and --out together, separately from --from');
  }
  const snapshot = await historyOf(readFile(review));
  const study = await openStudy(snapshot, directory);
  const audit = await openAudit(snapshot, registration);
  const { runDirs, assessmentDirs } = evidenceDirectories(evidence);
  const allowed = new Set(study.slots.map(({ request }) => request.trial));
  const batch = await replayBatch(snapshot, assessmentDirs, runDirs, allowed);
  const context = { snapshot, audit, study, batch };
  const current = buildReport(snapshot, audit, study, batch);
  if (from !== undefined) {
    const issued = await replayIssue(context, from, buildReport);
    return { issued, current, changes: changes(issued, current) };
  }
  if (issue !== undefined) {
    const { record, next } = await issueFinding(context, readJson(issue), current);
    publish(out, review, [directory, registration, evidence, issue, ...runDirs, ...assessmentDirs], new Map([
      ['evaluation-result.json', jsonBytes(record)], ['review.jsonl', next.bytes],
    ]));
  }
  return current;
}
