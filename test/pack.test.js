import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

test('the package ships its code, skill sources, and no tests or docs', () => {
  const out = execFileSync('npm', ['pack', '--offline', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8' });
  const files = JSON.parse(out)[0].files.map((f) => f.path);
  for (const want of [
    'bin/cli.js', 'src/install/engine.js', 'src/commands/extract.js', 'src/commands/units.js', 'src/commands/query-check.js', 'src/tools/query.js', 'src/ledger/units.js', 'src/ledger/ledger.js', 'src/commands/kit.js', 'src/kit/kit.js', 'src/mcp/tools/kit.js',
    'src/hooks/dispatcher.cjs', 'src/commands/hooks.js', 'src/hooks/start.js', 'src/hooks/opencode.js',
    'skills/skills/SKILL.md', 'skills/ingest/SKILL.md', 'skills/ingest-api/SKILL.md', 'skills/reconcile/SKILL.md',
    'skills/research/SKILL.md', 'skills/research/navigation.md', 'skills/ingest/baseline.md', 'skills/ingest/reviewer.md', 'skills/ingest/repair.md', 'skills/ingest/improve.md',
    'skills/secretary/SKILL.md', 'skills/secretary/PERSONA.md', 'skills/secretary/corpus.md',
    'src/commands/trial.js', 'src/trial/protocol.js', 'src/trial/bindings.js', 'src/trial/storage.js',
    'src/trial/history.js', 'src/trial/prepare.js', 'src/trial/record.js', 'src/trial/run.js', 'src/trial/compare.js',
    'src/commands/scorecard.js', 'src/scorecard/protocol.js', 'src/scorecard/history.js', 'src/scorecard/card.js',
    'src/scorecard/criteria.js', 'src/scorecard/assess.js', 'src/scorecard/finding.js', 'src/scorecard/replay.js',
    'src/scorecard/follow.js', 'src/scorecard/review.js',
    'src/commands/benchmark.js', 'src/benchmark/protocol.js', 'src/benchmark/schedule.js', 'src/benchmark/sequence.js',
    'src/benchmark/exposure.js', 'src/benchmark/study.js', 'src/benchmark/prepare.js', 'src/benchmark/evidence.js',
    'src/benchmark/controls.js', 'src/benchmark/slots.js', 'src/benchmark/report.js', 'src/benchmark/review.js',
    'src/commands/evaluation.js', 'src/evaluation/assignments.js', 'src/evaluation/audit.js', 'src/evaluation/changes.js',
    'src/evaluation/contrasts.js', 'src/evaluation/controls.js', 'src/evaluation/coverage.js', 'src/evaluation/disputes.js',
    'src/evaluation/freshness.js', 'src/evaluation/issue.js', 'src/evaluation/materials.js', 'src/evaluation/outcomes.js',
    'src/evaluation/packet.js', 'src/evaluation/preferences.js', 'src/evaluation/protocol.js', 'src/evaluation/readings.js',
    'src/evaluation/references.js', 'src/evaluation/responses.js', 'src/evaluation/review.js',
    'src/commands/selection.js', 'src/selection/advice.js', 'src/selection/benefit.js', 'src/selection/budget.js',
    'src/selection/comparison.js', 'src/selection/contribution.js', 'src/selection/dependencies.js',
    'src/selection/event.js', 'src/selection/evidence.js', 'src/selection/execution.js', 'src/selection/families.js',
    'src/selection/freshness.js', 'src/selection/incidents.js', 'src/selection/policy.js', 'src/selection/protocol.js',
    'src/selection/qualification.js', 'src/selection/reliance.js', 'src/selection/replay.js', 'src/selection/review.js',
    'src/selection/schedule.js', 'src/selection/state.js', 'src/selection/uses.js',
    'README.md', 'LICENSE',
    'src/commands/review-goal.js', 'src/review/corpus.js', 'src/review/authority.js',
    'src/review/work.js', 'src/review/challenges.js', 'src/review/report.js',
    'src/commands/corpus.js', 'src/mcp/tools/corpus.js', 'src/checks/snapshot.js', 'src/checks/write.js',
    'src/checks/work.js', 'src/checks/summary.js', 'src/checks/statement.js',
    'src/commands/praxis.js', 'src/praxis/praxis.js',
    'src/commands/flow.js', 'src/flow/emit.js', 'src/flow/deliver.js', 'src/mcp/tools/flow.js',
  ]) {
    assert.ok(files.includes(want), `missing ${want}`);
  }
  const stray = files.filter((f) => f.startsWith('test/') || f.startsWith('docs/') || f.startsWith('.superpowers/') || f.startsWith('scripts/'));
  assert.deepEqual(stray, []);
  // All indexes and private documents, including selection.json and successor histories, stay local.
  assert.deepEqual(files.filter(f => f.endsWith('.json') || f.endsWith('.jsonl')), ['package.json']);
  assert.deepEqual(files.filter(f => f.includes('expected') || /(?:^|\/)(corpus|corpora)\//.test(f)), []);
});

test('package.json describes the package and names its repository, with an MIT license', async () => {
  const { readFileSync } = await import('node:fs');
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.match(pkg.description, /skills/);
  assert.match(pkg.description, /MCP server/);
  assert.match(pkg.description, /install/i);
  assert.deepEqual(pkg.repository, { type: 'git', url: 'git+https://github.com/craigparra/chthonios-context-agents.git' });
  assert.equal(pkg.license, 'MIT');
});
