import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { disputes } from '../../src/evaluation/disputes.js';
import { sha256 } from '../../src/kit/version.js';
import { makeEvent } from '../../src/selection/event.js';
import { loadView } from '../../src/selection/evidence.js';
import { freshness } from '../../src/selection/freshness.js';
import { dependencies, independence } from '../../src/selection/dependencies.js';
import { historyOf } from '../../src/trial/history.js';
import { jsonBytes } from '../../src/trial/storage.js';
import { inProcess } from '../benchmark/example.js';
import { extend } from '../evaluation/returns.js';
import { at } from './fixtures.js';
import { issueRound, prospective } from './study.js';

const mapping = jsonBytes({ Reader: 'uses the forwarded order identifier' });
const fresh = { ref: { source: 'pilot-1' }, scope: 'case', sha256: sha256(mapping) };

function pilot(snapshot, changes = {}) {
  return {
    id: 'T26', pos: snapshot.prefix.pos + 1, cases: [{
      id: 'example', family: 'new-mapping', inputs: [fresh], starts: ['first', 'second'],
      attestation: 'Only this comparison has access to these mappings.', ...changes,
    }],
  };
}

function start(id, inputs) {
  return { kind: 'start', id, commission: 'commission-billing', actor: 'analyst', inputs, reason: 'Check the mapping.' };
}

function operational(view, round, schedule = pilot(view.snapshot)) {
  return freshness(view, round, schedule).rows.find(row => row.phase === 'operational');
}

// The caller can omit the actual run at first and supply it later on the same history.
async function earlierRun({ root, file, snapshot, study, index }) {
  const invoke = inProcess(root);
  const trial = 'earlier-reader';
  const alias = { source: 'pilot-2' };
  const commission = { ...snapshot.history.byId.get('commission-billing'), id: 'exploration', permitted: [alias] };
  const prior = await extend(snapshot, [{ ...commission, at: at('03:02') }]);
  fs.writeFileSync(file('explore.jsonl'), prior.bytes);
  const { settings, instructions } = study.design.baseline;
  const actor = 'analyst';
  const input = { ref: alias, sha256: fresh.sha256 };
  fs.mkdirSync(file('mapping'));
  fs.writeFileSync(file('mapping/other.json'), mapping);
  fs.writeFileSync(file('exploration.json'), jsonBytes({
    format: 'chthonios-trial-request/1', corpus: 'impact', trial, actor, at: at('03:02'),
    commission: commission.id, intent: 'initial', reason: 'Read this mapping.', settings, instructions,
    inputs: [{ ...input, path: 'other.json' }],
  }));
  await invoke(['trial', 'prepare', 'explore.jsonl', 'exploration.json', '--files', 'mapping', '--out', 'earlier']);
  fs.mkdirSync(file('return'));
  fs.writeFileSync(file('return/result.txt'), 'Reader\n');
  fs.writeFileSync(file('earlier-result.json'), jsonBytes({
    format: 'chthonios-trial-result/1', trial, actor, settings, startedAt: at('03:02'), startReason: 'Read.',
    finish: 'finish-exploration', finishedAt: at('03:02'), finishReason: 'Report.', result: 'success',
    reporter: 'synthetic', taskSha256: sha256(fs.readFileSync(file('earlier/work/task.json'))),
    inputs: [input], outputs: [{ name: 'answer', path: 'result.txt' }],
  }));
  await invoke(['trial', 'record', 'explore.jsonl', 'earlier', 'earlier-result.json', '--files', 'return', '--out', 'old']);
  const previous = await historyOf(fs.readFileSync(file('old/review.jsonl')));
  const extended = await extend(previous, [start('intermediate', [{ trial, output: 'answer' }])]);
  fs.writeFileSync(file('revealed.json'), jsonBytes({ ...index, runs: ['old'] }));
  return loadView(extended, file('revealed.json'));
}

test('a renamed earlier input reached through an intermediate is still exposed', async t => {
  const setup = await issueRound(await prospective(t));
  const { round, view } = setup;
  const attached = await earlierRun(setup);
  const before = operational({ ...view, snapshot: attached.snapshot }, round);
  assert.equal(before.status, 'unknown');
  const renamed = operational(attached, round);
  assert.equal(renamed.status, 'reused');
  assert.equal(renamed.origin, 'earlier-reader');
  assert.equal(renamed.pos, attached.snapshot.history.byId.get('earlier-reader').pos);
  assert.equal(renamed.path.length, 2);
  assert.deepEqual(renamed.path, [{ trial: 'earlier-reader', output: 'answer' }, { source: 'pilot-2' }]);
  assert.equal(renamed.sha256, fresh.sha256);
  assert.equal(renamed.match, 'digest');
  const schedule = pilot(view.snapshot);
  const laterOnly = operational(attached, round, schedule);
  assert.equal(laterOnly.status, 'fresh');
});

test('absent registrations block confirmation even without a recorded start', async t => {
  const { view, round, snapshot } = await issueRound(await prospective(t));
  for (const id of ['B26', 'E26', 'R26']) {
    const original = snapshot.history.byId.get(id);
    const extended = await extend(snapshot, [{ ...original, id: 'omitted', at: snapshot.history.cutoff.at }]);
    const changed = { ...view, snapshot: extended };
    const absentDeclaration = operational(changed, round);
    assert.equal(absentDeclaration.status, 'unknown');
    assert.equal(absentDeclaration.origin, 'omitted');
    assert.deepEqual(freshness(changed, round).reasons, []);
  }
});

test('a closed round still reserves its families across alternative and round IDs', async t => {
  const { view, round, snapshot, policy } = await issueRound(await prospective(t));
  const request = {
    format: 'chthonios-selection-decision/1', id: 'retain', action: 'retain', actor: 'selector', at: at('03:02'),
    reason: 'Keep the incumbent.', prefix: snapshot.prefix, previous: view.events.get(round.id).record.digest,
  };
  const closed = await makeEvent(snapshot, {
    scope: policy.scope, action: 'retain', target: round.id, request, bindings: view.bindings, result: {},
  });
  const current = { ...view, snapshot: closed.next, events: new Map(view.events).set(request.id, closed) };
  const next = { ...round, id: 'R27', registeredPos: closed.next.prefix.pos + 1 };
  const [repeated] = freshness(current, next).rows;
  assert.equal(repeated.status, 'reused');
  assert.equal(repeated.origin, 'R26');
  assert.equal(repeated.match, 'family');
  const development = operational(current, round, pilot(closed.next, { family: 'billing' }));
  assert.equal(development.status, 'reused');
  assert.equal(development.origin, 'B26');
});

test('control construction and shared context are exempt, relabelled cases and answers are not', async t => {
  const { view, snapshot, round } = await issueRound(await prospective(t));
  const { rows, reasons } = freshness(view, round);
  assert.deepEqual(reasons, []);
  assert.deepEqual(rows.map(row => [row.id, row.partition, row.status]), [
    ['indirect', 'held-out', 'fresh'], ['uncertain', 'held-out', 'fresh'], ['renewal-readers', 'held-out', 'fresh'],
  ]);
  const [control] = view.audits.get(round.auditId).sets;
  const [specific, shared] = control.inputs;
  const check = inputs => operational(view, round, pilot(snapshot, { inputs }));
  const sharedContext = check([fresh, shared]);
  assert.equal(sharedContext.status, 'fresh');
  for (const item of [specific, shared, control.answers[0].output]) {
    const alias = { ...fresh, sha256: item.sha256 };
    assert.equal(check([alias]).status, 'reused');
  }
  assert.equal(check([fresh, { ...specific, scope: 'shared' }]).match, 'reference');
  assert.equal(operational(view, round, pilot(snapshot, { attestation: '' })).status, 'unknown');
  assert.ok(freshness(view, { ...round, attestations: [] }).rows.every(row => row.status === 'unknown'));
  const uncertain = await extend(snapshot, [start('unknown', null)]);
  assert.equal(operational({ ...view, snapshot: uncertain }, round).status, 'unknown');
});

test('planned starts do not expose a case to its own pair, but an extra earlier start does', async t => {
  const { view, snapshot, round } = await issueRound(await prospective(t));
  const schedule = pilot(snapshot);
  const entry = { ...snapshot.history.byId.get('R26'), id: 'boundary', method: 'Trial boundary' };
  const begin = await extend(snapshot, [entry, start('first', [fresh.ref])]);
  const use = id => start(id, [fresh.ref]);
  const check = async entries => operational({ ...view, snapshot: await extend(begin, entries) }, round, schedule);
  assert.equal((await check([use('second'), use('extra')])).status, 'fresh');
  const leak = await check([use('extra'), use('second')]);
  assert.equal(leak.status, 'reused');
  assert.equal(leak.origin, 'extra');
});

function challenge(target) {
  return {
    kind: 'challenge', id: 'question-' + target, target, actor: 'judge-A', reason: 'Check the cited evidence.',
    grounds: 'This fact may be from another mapping.', requested: 'Check the source.', example: 'Another contract.',
  };
}

test('cited facts and both sides affect independence across personas, unrelated diagnostics do not', async t => {
  const { snapshot } = await issueRound(await prospective(t));
  const disputed = await extend(snapshot, [
    {
      ...snapshot.history.byId.get('observed-split-1'), id: 'decision-evidence', actor: 'observer', persona: 'second',
      at: at('03:02'), supports: ['overall-control-1'], refutes: ['mapping-control-2'],
    },
    challenge('observed-split-2'), challenge('mapping-control-2'), challenge('list-control-1'),
  ]);
  const ids = ['decision-evidence', 'overall-control-1'];
  const related = dependencies(disputed, ids);
  assert.deepEqual(related.ids, [
    'mapping-control-1', 'list-control-1', 'overall-control-1', 'mapping-control-2', 'decision-evidence',
  ]);
  assert.deepEqual(related.actors, ['evidence-agent', 'reference-agent', 'observer']);
  assert.deepEqual(related.disputes, ['question-mapping-control-2', 'question-list-control-1']);
  const excluded = new Set(['judge-A', 'judge-B']);
  for (const actor of [...related.actors, ...excluded]) {
    const conflict = independence(disputed, actor, excluded, ids);
    assert.ok(conflict.includes('dependent-actor'));
  }
  assert.deepEqual(independence(disputed, 'selector', excluded, ids), []);
});

test('only an independent dismissal can settle a challenge and only authority can withdraw a grant', async t => {
  const { snapshot } = await issueRound(await prospective(t));
  const ids = ['overall-control-1', 'G1'];
  const resolution = {
    kind: 'resolution', id: 'own', actor: 'judge-A', challenge: 'question-list-control-1',
    verdict: 'dismiss', reason: 'The source is correct.',
  };
  const challenged = await extend(snapshot, [challenge('list-control-1'), challenge('G1'), resolution]);
  assert.deepEqual(dependencies(challenged, ids).disputes, ['question-list-control-1']);
  assert.equal(disputes(challenged).records.find(item => item.target === 'G1').status, 'open');
  assert.equal(challenged.mandates.decisions.get('G1').atCutoff, 'within');
  const dismissed = await extend(challenged, [{ ...resolution, actor: 'reviewer', id: 'independent' }]);
  const afterDismissal = dependencies(dismissed, ids);
  assert.deepEqual(afterDismissal.disputes, []);
  const withdrawn = await extend(dismissed, [
    { kind: 'withdraw', id: 'end', actor: 'board', target: 'G1', reason: 'End commissioning.' },
  ]);
  assert.equal(withdrawn.mandates.decisions.get('G1').atCutoff, 'outside');
  assert.deepEqual(dependencies(withdrawn, ids).disputes, []);
});

test('a cited but unavailable exploration cannot establish a fresh family', async t => {
  const { view, round } = await issueRound(await prospective(t));
  const explored = [{ alternative: 'earlier alternative', studies: ['unavailable'], reason: 'Prior development.' }];
  const result = freshness(view, { ...round, explored });
  assert.ok(result.rows.every(row => row.status === 'unknown' && row.origin === 'unavailable'));
  assert.deepEqual(result.reasons, ['missing-registration']);
});

test('a reserved operational handover keeps its own ancestry, an outside reader does not', async t => {
  const { view, snapshot, round } = await issueRound(await prospective(t));
  const schedule = pilot(snapshot, { starts: ['first', 'consumer', 'second'] });
  const ref = { trial: 'first', output: 'answer' };
  const hashes = new Map(view.batch.hashes).set(JSON.stringify(['first', 'answer']), 'b'.repeat(64));
  const entry = { ...snapshot.history.byId.get('R26'), id: 'boundary', method: 'Trial boundary' };
  const begin = await extend(snapshot, [
    entry, start('first', [fresh.ref]),
    { kind: 'finish', id: 'done', trial: 'first', actor: 'analyst', result: 'success', outputs: ['answer'], reason: 'Done.' },
  ]);
  const check = async id => operational({
    ...view, batch: { ...view.batch, hashes }, snapshot: await extend(begin, [start(id, [ref]), start('second', [fresh.ref])]),
  }, round, schedule);
  assert.equal((await check('consumer')).status, 'fresh');
  const outside = await check('extra');
  assert.equal(outside.status, 'reused');
  assert.equal(outside.origin, 'first');
  assert.equal(outside.trial, 'extra');
  assert.equal(outside.path.length, 2);
});

test('a reserved trial ID cannot exempt a start before pilot approval', async t => {
  const { view, snapshot, round } = await issueRound(await prospective(t));
  const earlier = await extend(snapshot, [start('first', [fresh.ref])]);
  assert.equal(operational({ ...view, snapshot: earlier }, round).status, 'reused');
});

test('an earlier pilot reserves both the family and the bytes even without starts', async t => {
  const { view, snapshot, round, policy } = await issueRound(await prospective(t));
  const earlier = pilot(snapshot);
  const event = await makeEvent(snapshot, {
    scope: policy.scope, action: 'trial', target: round.id, bindings: view.bindings, result: { pilot: earlier },
    request: {
      format: 'chthonios-selection-decision/1', id: earlier.id, action: 'trial', actor: 'selector', at: at('05:01'),
      prefix: snapshot.prefix, previous: view.events.get(round.id).record.digest, reason: 'Open a trial.',
    },
  });
  const current = { ...view, snapshot: event.next, events: new Map(view.events).set(earlier.id, event) };
  const check = changes => operational(current, round, { ...pilot(event.next, changes), id: 'T27' });
  const other = { ...fresh, ref: { source: 'pilot-2' } };
  assert.equal(check({ inputs: [{ ...other, sha256: 'e'.repeat(64) }] }).match, 'family');
  const renamed = check({ inputs: [other], family: 'renamed' });
  assert.equal(renamed.status, 'reused');
  assert.equal(renamed.match, 'digest');
  assert.equal(renamed.origin, earlier.id);
  assert.throws(() => check({ inputs: [{ ...fresh, sha256: 'e'.repeat(64) }] }), /Conflicting/);
});

test('a control family already seen as an operational incident is not fresh', async t => {
  const { view, round } = await issueRound(await prospective(t, {
    changeAudit(design) { design.encounters[0].family = design.sets[0].family; },
  }));
  const check = freshness(view, round).rows.find(row => row.phase === 'control');
  assert.equal(check.status, 'reused');
  assert.equal(check.origin, 'observed-split-1');
  assert.equal(check.match, 'family');
});

test('a second name for the same bytes cannot erase case scope within an operational case', async t => {
  const { view, round, snapshot } = await issueRound(await prospective(t));
  const shared = { ...fresh, ref: { source: 'pilot-2' }, scope: 'shared' };
  for (const inputs of [[fresh, shared], [shared, fresh]]) {
    assert.throws(() => operational(view, round, pilot(snapshot, { inputs })), /shared and case/);
  }
});
