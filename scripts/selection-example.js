import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { identityKey } from '../src/selection/policy.js';
import { plannedExample, selectionExample, session } from '../test/selection/workflow.js';

if (process.argv.length !== 3) {
  process.stderr.write('usage: node scripts/selection-example.js PATH_TO_INSTALLED_CLI\n');
  process.exit(2);
}

const cli = path.resolve(process.argv[2]);
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'selection-example-'));

function measure(name) {
  let timing;
  const { root, invoke } = session(home, name, cli, ([command, action], start, end, bytes) => {
    if (command === 'selection' && action === 'review' && !timing) {
      timing = { generationMs: Math.round(start - began), reviewMs: Math.round(end - start), bytes };
    }
  });
  const began = performance.now();
  function report(qualification, trial, budget, outcome) {
    const { slots, pairs } = qualification.benchmark;
    assert.ok(timing);
    console.log(JSON.stringify({
      platform: process.platform, arch: process.arch, node: process.version, synthetic: true, sample: name, ...timing,
      attempts: budget.used, benchmarkSlots: slots.length, benchmarkReturns: slots.filter(slot => slot.finish).length,
      benchmarkPairs: pairs.length, qualification: qualification.status, heldOut: qualification.counts,
      trial: trial?.status ?? null, operational: trial?.counts ?? null, outcome,
    }));
  }
  return { root, invoke, report };
}

async function completed() {
  const { root, invoke, report } = measure('reported-operational');
  const { qualification, trial, adopted, held, comparison, rollback } = await selectionExample(root, invoke);
  const { incumbent, challenger } = adopted.rounds[0].comparison;
  assert.equal(adopted.budget.used, 31);
  assert.equal(qualification.counts.wins, 1);
  assert.deepEqual([trial.counts.families, trial.counts.wins, trial.counts.ties], [4, 2, 2]);
  assert.ok(trial.rows.every(({ contributions: pair }) => pair.incumbent.summary === 'met' && pair.challenger.summary === 'met'));
  assert.equal(adopted.reliance.preferred, identityKey(challenger));
  assert.equal(held.reliance.preferred, null);
  assert.equal(comparison.issued.finding.id, 'A26');
  assert.deepEqual(comparison.current, held);
  assert.equal(rollback.reliance.preferred, identityKey(incumbent));
  report(qualification, trial, adopted.budget, 'adopted, held after an adverse incident, rolled back');
}

async function simulated() {
  const { root, invoke, report } = measure('simulated');
  const { qualification, trial } = await selectionExample(root, invoke, { provenance: 'simulated' });
  report(qualification, trial, trial.budget, 'adoption denied');
}

async function pending() {
  const { root, invoke, report } = measure('pending');
  await plannedExample(root);
  const current = invoke(['selection', 'review', 'round/review.jsonl', 'round-index.json', 'P26']);
  const [{ qualification, benefit }] = current.rounds;
  const { slots, pairs } = qualification.benchmark;
  assert.equal(qualification.status, 'pending');
  assert.equal(current.budget.used, 3);
  assert.equal(slots.length, 1200);
  assert.ok(slots.every(slot => !slot.start && !slot.finish));
  assert.equal(pairs.length, 600);
  assert.ok(pairs.every(pair => pair.result === 'unresolved'));
  report(qualification, benefit, current.budget, 'planned only, no benchmark returns');
}

try {
  await completed();
  await simulated();
  await pending();
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
