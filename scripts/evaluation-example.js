import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { define } from '../src/evaluation/audit.js';
import { historyOf } from '../src/trial/history.js';
import { evaluationExample } from '../test/evaluation/example.js';
import { scenario } from '../test/evaluation/fixtures.js';
import { boundary, extend, observations } from '../test/evaluation/returns.js';

if (process.argv.length !== 3) {
  process.stderr.write('usage: node scripts/evaluation-example.js PATH_TO_INSTALLED_CLI\n');
  process.exit(2);
}

const cli = path.resolve(process.argv[2]);

// Synthesize the large ledger in process. This measures a single review, not
// the cost of preparing hundreds of individual sessions or issuing a finding.
async function large(root, invoke) {
  const { paths, file } = await scenario(null, { root, count: 100 });
  const registration = await define(paths);
  const snapshot = await historyOf(fs.readFileSync(file('audit/review.jsonl')));
  const checked = await extend(snapshot, [...observations(registration), boundary(registration)]);
  fs.writeFileSync(file('checked.jsonl'), checked.bytes);
  return invoke(['evaluation', 'review', 'checked.jsonl', 'study', 'audit', 'evidence.json']);
}

async function measure(count) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'evaluation-example-'));
  try {
    const cwd = path.join(home, 'corpus');
    fs.mkdirSync(cwd);
    const config = path.join(home, 'broken.json');
    fs.writeFileSync(config, '{PRIVATE');
    const env = { HOME: home, PATH: process.env.PATH, CHTHONIOS_MCP_CONFIG: config };
    const start = performance.now();
    let timing;
    function invoke(args) {
      const before = performance.now();
      const bytes = execFileSync(cli, args, { cwd, env, maxBuffer: 128 * 1024 * 1024 });
      const after = performance.now();
      if (args[0] === 'evaluation' && args[1] === 'review' && !timing) {
        timing = { generationMs: Math.round(before - start), reviewMs: Math.round(after - before), bytes: bytes.length };
      }
      return JSON.parse(bytes);
    }
    let report;
    if (count === 1) {
      const { initial, later, comparison } = await evaluationExample(cwd, invoke);
      assert.deepEqual(comparison.issued, initial);
      assert.deepEqual(comparison.current, later);
      const uses = review => review.outcomes.predictions.flatMap(row => row.uses);
      const votes = ['judge-A', 'judge-B'].map(actor =>
        initial.readings.votes.filter(row => row.evaluator.actor === actor).map(row => row.decision));
      const cards = initial.registration.cards.map(({ digest }) =>
        initial.readings.cards.filter(row => row.evaluator.card === digest).map(row => row.summary));
      assert.deepEqual(votes, [[true, true, true], [true, true, false]]);
      assert.deepEqual(cards, [['met', 'missed', 'met'], ['met', 'met', 'met'], ['met', 'met', 'contested']]);
      console.log(JSON.stringify({
        votes, cards,
        attempts: initial.benchmark.slots.length,
        verified: initial.benchmark.slots.filter(row => row.primary?.verified).length,
        predictions: initial.outcomes.predictions.length,
        unused: initial.outcomes.predictions.filter(row => row.noObservedUse).length,
        original: uses(initial).map(row => row.originalVerdict), independent: uses(initial).map(row => row.verdict),
        later: uses(later).map(row => row.verdict), agreement: initial.contrasts.agreement[0].counts,
      }));
      report = initial;
    } else {
      report = await large(cwd, invoke);
    }
    const { responses, state } = report.ledger;
    const sets = report.registration.sets.length;
    const presentations = new Set(responses.map(row => row.assignment.id)).size;
    const responseIds = new Set(responses.map(row => row.id)).size;
    assert.equal(state, 'closed');
    assert.ok(responses.every(row => row.status === 'received'));
    assert.deepEqual([sets, presentations, responseIds], [count, 9 * count, 12 * count]);
    console.log(JSON.stringify({
      platform: process.platform, arch: process.arch, node: process.version, sets, presentations, responseIds, ...timing,
    }));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

await measure(1);
await measure(100);
