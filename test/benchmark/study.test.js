import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { define, openStudy } from '../../src/benchmark/study.js';
import { define as defineCard } from '../../src/scorecard/card.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes, seal } from '../../src/trial/storage.js';
import { registered, unregistered } from './fixtures.js';

test('a sparse UTF-8 review without a final LF can grow', async t => {
  const { bytes: original, paths } = await unregistered(t, {
    changeReview(records) {
      records.at(-1).pos = 42;
      records.at(-1).reason = 'Inspecter le champ façade 🔍.';
    },
    finalLF: false,
  });
  assert.notEqual(original.at(-1), 10);
  const study = await define(paths);
  assert.equal(study.prefix.length, original.length);
  assert.equal(study.prefix.pos, 42);
  assert.equal(study.slots.length, 12);

  const successor = fs.readFileSync(path.join(paths.out, 'review.jsonl'));
  assert.deepEqual(successor.subarray(0, original.length), original);
  assert.equal(successor[original.length], 10);
  const extended = await historyOf(Buffer.concat([successor, jsonBytes({
    kind: 'withdraw', id: 'withdraw-later', pos: 99, at: '2026-12-15T01:00:01Z',
    actor: 'board', reason: 'Close the synthetic review window.', target: 'G1',
  })]));
  const finding = extended.history.byId.get('B24');
  assert.equal(finding.pos, 43);
  assert.equal(finding.method, 'benchmark/1/' + study.digest);
  assert.equal(finding.target, 'I1');
  assert.equal(finding.interpretation, 'The revised skill improves consumer impact analysis.');
  assert.deepEqual([finding.supports, finding.refutes], [[], []]);
  assert.equal(extended.mandates.checkCommission('commission-billing', 99).status, 'outside');
  assert.deepEqual(await openStudy(extended, paths.out), study);
});

function appendRecord(records, record) {
  const { pos, at } = records.at(-1);
  records.push({ pos: pos + 1, at, reason: 'Record prior synthetic trial work.', ...record });
}

function priorAttempt(records, { commission = 'commission-billing', actor = 'analyst', inputs = [] } = {}) {
  appendRecord(records, { kind: 'start', id: 'older', commission, actor, inputs });
  appendRecord(records, { kind: 'finish', id: 'older-finish', trial: 'older', actor, result: 'failure', outputs: [] });
}

test('reject a registration with insufficient or expired authority', async t => {
  const invalid = [
    ['threeAttemptsLeft', {
      changeReview: records => priorAttempt(records),
    }, /Insufficient trial capacity/],
    ['oversizedSchedule', {
      changeDesign: design => { design.repetitions = 4_294_967_296; },
    }, /Insufficient trial capacity/],
    ['withdrawn', {
      changeReview: records => appendRecord(records, {
        kind: 'withdraw', id: 'withdraw-early', actor: 'board', target: 'G1',
      }),
    }, /was withdrawn/],
    ['expiredAtRegistration', {
      changeDesign: design => { design.at = '2026-12-16T00:00:00Z'; },
    }, /expired/],
    ['unpermittedVariant', {
      changeReview: ([header]) => header.sources.push({ id: 'variant', revision: '1', description: 'New graph.' }),
      changeDesign: design => {
        design.candidates[0].replacements = [{
          caseId: 'billing', ref: { source: 'variant' }, path: 'graph.json', sha256: '1'.repeat(64),
        }];
      },
    }, /not permitted/],
    ['wrongGoal', {
      changeDesign: design => { design.goal = 'D1'; },
    }, /Scorecard goal mismatch/],
    ['wrongCommissionGoal', {
      changeReview: records => { records.at(-1).goal = 'D1'; },
    }, /Commission goal mismatch/],
    ['wrongCorpus', {
      changeDesign: design => { design.corpus = 'other-corpus'; },
    }, /Review corpus mismatch/],
    ['priorUse', {
      changeReview: records => {
        appendRecord(records, {
          ...records.find(record => record.id === 'commission-indirect'),
          id: 'earlier-mandate', pos: records.at(-1).pos + 1,
        });
        priorAttempt(records, { commission: 'earlier-mandate', inputs: [{ source: 'indirect-graph' }] });
      },
    }, /prior recorded use/],
    ['panelAuthor', {
      changeDesign: design => { design.author = 'board'; },
    }, /author must be a declared agent/],
    ['personAssessor', {
      changeDesign: design => { design.assessor = 'reviewer'; },
    }, /assessor must be a declared agent/],
    ['performerAssessor', {
      changeDesign: design => { design.assessor = 'analyst'; },
    }, /assessor must be distinct/],
    ['earlyInstant', {
      changeDesign: design => { design.at = '2026-12-15T00:59:59.999Z'; },
    }, /time precedes the supplied review/],
    ['beforeDefinition', {
      changeDefinition: definition => { definition.at = '2026-12-15T01:00:00.000001Z'; },
    }, /time precedes the scorecard definition/],
  ];

  for (const [name, changes, error] of invalid) {
    await t.test(name, async t => {
      const { paths } = await unregistered(t, changes);
      await assert.rejects(define(paths), error);
      assert.equal(fs.existsSync(paths.out), false);
    });
  }
});

test('a prior start by someone other than the recipient does not consume capacity', async t => {
  const { study } = await registered(t, {
    changeReview: records => priorAttempt(records, { actor: 'architect' }),
  });
  assert.equal(study.slots.length, 12);
});

test('missing inputs in prior work leave exposure unknown', async t => {
  const { snapshot } = await registered(t, {
    changeReview: records => priorAttempt(records, { actor: 'architect', inputs: null }),
  });
  const finding = snapshot.history.byId.get('B24');
  assert.match(finding.uncertainty, /Prior use is unknown where actual inputs are missing/);
  assert.match(finding.uncertainty, /history alone cannot establish byte identity across unrelated references/i);
});

test('published records cannot be replaced by a resealed schedule or a different card', async t => {
  const { file, paths, study, snapshot, definition } = await registered(t);
  const record = path.join(paths.out, 'benchmark.json');
  const { digest, ...body } = study;
  fs.writeFileSync(record, jsonBytes(seal({ ...body, slots: [...study.slots].reverse() })));
  await assert.rejects(openStudy(snapshot, paths.out), /differs from verified reconstruction/);

  const declaration = file('alternate-definition.json');
  const out = file('alternate-card');
  fs.writeFileSync(declaration, jsonBytes({ ...definition, reason: 'Define a different valid card.' }));
  const card = await defineCard({ review: paths.review, definition: declaration, out });
  assert.notEqual(card.digest, study.card.digest);
  fs.writeFileSync(record, jsonBytes(seal({ ...body, card })));
  await assert.rejects(openStudy(snapshot, paths.out), /successor prefix mismatch/);
});

test('both copies of the registered successor must match exactly', async t => {
  const { paths, study, review, snapshot } = await registered(t);
  const original = snapshot.bytes.toString('utf8');
  const amendedPrefix = await historyOf(Buffer.from(original.replace('Board Reviewer', 'Board reviEwer')));
  await assert.rejects(openStudy(amendedPrefix, paths.out), /Review prefix length or SHA-256 mismatch/);

  const substituted = Buffer.from(original.replace(study.digest, '0'.repeat(64)));
  await assert.rejects(openStudy(await historyOf(substituted), paths.out), /successor prefix mismatch/);

  fs.writeFileSync(review, substituted);
  await assert.rejects(openStudy(snapshot, paths.out), /successor prefix mismatch/);
});

test('a study cannot be published inside the record containing its input review', async t => {
  const { file, paths, snapshot, design, review } = await registered(t);
  const second = file('second-design.json');
  fs.writeFileSync(second, jsonBytes({ ...design, id: 'B25' }));
  const out = path.join(paths.out, 'nested');
  await assert.rejects(define({ ...paths, review, design: second, out }), /Output overlaps input/);
  assert.equal(fs.existsSync(out), false);
  assert.deepEqual(fs.readFileSync(review), snapshot.bytes);
});

test('an empty study directory is rejected before opening a record', async t => {
  const { snapshot } = await registered(t);
  await assert.rejects(openStudy(snapshot, ''), /Expected a nonempty file path/);
});
