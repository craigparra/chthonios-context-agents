import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { identityKey } from '../../src/selection/policy.js';
import { selectionExample, session } from './workflow.js';

test('a portable corpus retains its decision and evidence through a later reversal', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'selection-installed-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const [{ filename }] = JSON.parse(execFileSync('npm', [
    'pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', home,
  ], { cwd: path.resolve(import.meta.dirname, '../..') }));
  const install = path.join(home, 'install');
  execFileSync('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund',
    '--prefix', install, path.join(home, filename)]);
  const cli = path.join(install, 'node_modules/.bin/chth-ctx');
  const { root, invoke } = session(home, 'synthetic', cli);
  const example = await selectionExample(root, invoke);
  const { incumbent, challenger } = example.adopted.rounds[0].comparison;
  const a = identityKey(incumbent), b = identityKey(challenger);
  assert.deepEqual(incumbent.settings.kit, ['research-0123456789ab']);
  assert.deepEqual(challenger.settings.kit, ['research-abcdef012345']);
  assert.equal(example.qualification.counts.wins, 1);
  assert.equal(example.trial.counts.wins, 2);
  assert.equal(example.trial.counts.ties, 2);
  assert.equal(example.adopted.budget.used, 31);
  assert.equal(example.adopted.reliance.preferred, b);
  assert.equal(example.held.reliance.recorded, b);
  assert.equal(example.held.reliance.preferred, null);
  assert.equal(example.comparison.issued.finding.id, 'A26');
  assert.deepEqual(example.comparison.current, example.held);
  assert.ok(example.comparison.changes.some(row => row.id === 'later-report'));
  assert.equal(example.rollback.reliance.preferred, a);

  const control = session(home, 'simulated', cli);
  const simulated = await selectionExample(control.root, control.invoke, { provenance: 'simulated' });
  assert.equal(simulated.qualification.status, 'passed');
  assert.equal(simulated.trial.status, 'blocked');
  assert.equal(simulated.adopted, null);
  const outcomes = trial => trial.rows.map(row => [row.incumbent.outcome.status, row.challenger.outcome.status]);
  assert.deepEqual(outcomes(simulated.trial), outcomes(example.trial));

  // A private file added during handoff must stop even the synthetic performer.
  const damaged = session(home, 'damaged', cli);
  await assert.rejects(selectionExample(damaged.root, args => {
    const result = damaged.invoke(args);
    if (args[1] === 'prepare') fs.writeFileSync(path.join(damaged.root, args.at(-1), 'work/extra'), 'private');
    return result;
  }), { code: 'ERR_ASSERTION' });
  assert.equal(fs.existsSync(path.join(damaged.root, 'returned-control-1')), false);
});
