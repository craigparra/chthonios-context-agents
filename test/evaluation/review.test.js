import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { review as benchmarkReview } from '../../src/benchmark/review.js';
import { define } from '../../src/evaluation/audit.js';
import { issueFinding } from '../../src/evaluation/issue.js';
import { buildReport, review } from '../../src/evaluation/review.js';
import { historyOf } from '../../src/trial/history.js';
import { record as capture } from '../../src/trial/record.js';
import { jsonBytes, readJson, seal, unseal } from '../../src/trial/storage.js';
import { inProcess } from '../benchmark/example.js';
import { downstream, registered } from './consumers.js';
import { scenario } from './fixtures.js';
import { boundary, extend, observations } from './returns.js';

function write(file, value) {
  fs.writeFileSync(file, Buffer.isBuffer(value) ? value : jsonBytes(value));
  return file;
}

function request(changes) {
  return {
    format: 'chthonios-evaluation-finding/1', id: 'F25', actor: 'applier', at: '2026-12-15T04:00:00.00001Z',
    subject: { kind: 'handover', id: 'change-plan' }, interpretation: 'Ledger was missing in the migration plan.',
    reason: 'The original answer named Ledger.', uncertainty: 'Only one use was observed.',
    proposal: 'Repeat with a fresh migration plan.', supports: ['missed-readers-change-plan'], refutes: [],
    ...changes,
  };
}

function challenge(target) {
  return {
    kind: 'challenge', id: 'challenge-' + target, actor: 'judge-B', target, reason: 'Check the evidence.',
    grounds: 'The mapping may be incomplete.', requested: 'Repeat the check.', example: 'A forwarded copy.',
  };
}

function pathsFor({ paths, file }) {
  const { study, evidence, out: audit } = paths;
  return { study, evidence, audit, review: file('audit/review.jsonl') };
}

async function close({ snapshot, audit }) {
  return extend(snapshot, [...observations(audit.registration), boundary(audit.registration)]);
}

test('a registration cannot occupy a scheduled benchmark trial before the first start', async t => {
  const { paths, study, design, file } = await scenario(t, { historical: true });
  const id = study.slots[0].request.trial;
  write(paths.design, { ...design, encounters: [], id });
  await assert.rejects(define({ ...paths, review: file('study/review.jsonl') }), /scheduled benchmark trial/);
  assert.equal(fs.existsSync(paths.out), false);
});

test('an issued finding cannot occupy an unstarted benchmark trial', async t => {
  const fixture = await scenario(t, { historical: true });
  const { paths, study, design, file } = fixture;
  write(paths.design, { ...design, encounters: [] });
  await define({ ...paths, review: file('study/review.jsonl') });
  write(paths.evidence, { format: 'chthonios-benchmark-evidence/1', runs: [], assessments: [] });
  const out = file('result');
  const issue = write(file('finding.json'), request({
    id: study.slots.at(-1).request.trial, subject: { kind: 'benchmark', id: study.design.id }, supports: [],
  }));
  await assert.rejects(review({ ...pathsFor(fixture), issue, out }), /scheduled benchmark trial/);
  assert.equal(fs.existsSync(out), false);
});

test('a partial review preserves the complete benchmark and all scheduled decisions', async t => {
  const fixture = await registered(t);
  const { root, file, benchmark, snapshot, study, audit, batch } = fixture;
  const args = pathsFor(fixture);
  const before = fs.readdirSync(root);
  const provisional = await review(args);
  assert.deepEqual(fs.readdirSync(root), before);
  assert.equal(provisional.format, 'chthonios-evaluation-report/1');
  assert.equal(provisional.ledger.state, 'provisional');
  assert.equal(provisional.ledger.outstanding.length, 12);
  assert.equal(provisional.contrasts.decisions.length, 15);
  assert.deepEqual(provisional.benchmark, benchmark);
  const closed = await close(fixture);
  const report = buildReport(closed, audit, study, batch);
  const accepted = write(file('closed.jsonl'), closed.bytes);
  assert.deepEqual(report.benchmark, await benchmarkReview({ ...args, review: accepted }));
  assert.deepEqual(report.benchmark.slots.map(row => row.primary), benchmark.slots.map(row => row.primary));
  assert.equal(report.ledger.state, 'closed');
  assert.equal(report.freshness[0].status, 'fresh');
  assert.equal(report.readings.votes.length, 6);
  assert.equal(report.outcomes.predictions.length, 7);
  assert.equal(report.preferences.length, 6);
  assert.ok(report.investigations.some(row => row.subject.kind === 'handover' && row.subject.id === 'change-plan'));
  assert.ok(report.investigations.some(row => row.subject.kind === 'judge' && row.trial === 'control-2'));
  assert.ok(report.investigations.some(row => row.scenario === 'split'));
  const encoded = jsonBytes(report);
  assert.deepEqual(JSON.parse(encoded), report);
  assert.ok(!encoded.includes(root));
  assert.ok(!encoded.includes('manifest'));
  assert.deepEqual(report.cutoff, { ...closed.prefix, at: closed.history.cutoff.at });
  assert.equal(snapshot.prefix.pos, provisional.cutoff.pos);
});

test('a post-issue registration dispute suspends independent conclusions until dismissal', async t => {
  const fixture = await registered(t);
  const { file } = fixture;
  const args = pathsFor(fixture);
  const closed = await extend(await close(fixture), [downstream('change-plan', 1)]);
  const out = file('result');
  const original = await review({
    ...args, review: write(file('closed.jsonl'), closed.bytes), issue: write(file('finding.json'), request()), out,
  });
  const after = await historyOf(fs.readFileSync(file('result/review.jsonl')));
  const follow = snapshot => review({ ...args, review: write(file('latest.jsonl'), snapshot.bytes), from: out });
  const verdict = report => report.outcomes.predictions.flatMap(row => row.uses)[0].verdict;
  assert.equal(verdict(original), 'contradicts');
  assert.ok(original.contrasts.decisions.some(row => row.independent));
  for (const target of ['E25', 'B24']) {
    const disputed = await extend(after, [challenge(target)]);
    const { issued, current: suspended } = await follow(disputed);
    assert.deepEqual(issued, original);
    assert.equal(suspended.coverage.representativeness, 'unknown');
    assert.ok(suspended.contrasts.decisions.every(row => !row.independent));
    assert.equal(verdict(suspended), 'unresolved');
    assert.deepEqual(suspended.readings.votes.map(row => row.decision), original.readings.votes.map(row => row.decision));
    const restored = await follow(await extend(disputed, [{
      kind: 'resolution', id: 'dismissed', actor: 'reviewer', challenge: 'challenge-' + target,
      verdict: 'dismiss', reason: 'The registered evidence verifies the mapping.',
    }]));
    assert.deepEqual(restored.issued, original);
    assert.deepEqual(restored.current.contrasts.decisions, original.contrasts.decisions);
    assert.equal(verdict(restored.current), 'contradicts');
  }
});

test('later disclosures and challenges explain changes without rewriting the issue', async t => {
  const fixture = await registered(t);
  const { file, paths } = fixture;
  const index = readJson(paths.evidence);
  const reduced = {
    ...index, runs: index.runs.filter(id => id !== 'run-5'),
    assessments: index.assessments.filter(id => id !== 'assessment-5'),
  };
  const closed = await extend(await close(fixture), [challenge('overall-control-2')]);
  const accepted = write(file('closed.jsonl'), closed.bytes.subarray(0, -1));
  const args = {
    ...pathsFor(fixture), review: accepted, evidence: write(file('reduced.json'), reduced),
    issue: write(file('finding.json'), request()), out: file('result'),
  };
  const original = await review(args);
  const record = readJson(file('result/evaluation-result.json'));
  assert.deepEqual(record.report, original);
  assert.deepEqual(record.prefix, (await historyOf(fs.readFileSync(accepted))).prefix);
  assert.ok(!jsonBytes(record).includes(file('')));
  const successor = await historyOf(fs.readFileSync(file('result/review.jsonl')));
  const finding = successor.history.byId.get('F25');
  assert.equal(finding.method, 'evaluation-result/1/' + record.digest);
  assert.equal(finding.target, 'E25');
  assert.match(finding.interpretation, /handover.*change-plan|change-plan.*handover/);
  assert.equal(finding.at, request().at);
  assert.ok(!successor.bytes.includes('chthonios-evaluation-finding'));
  const later = await extend(successor, [
    downstream('change-plan', 1), challenge('F25'), {
      kind: 'resolution', id: 'dismissal', actor: 'reviewer', verdict: 'dismiss',
      challenge: 'challenge-overall-control-2', reason: 'The reference cites the mapping.',
    },
  ]);
  const currentArgs = { ...pathsFor(fixture), review: write(file('later.jsonl'), later.bytes) };
  const from = { ...currentArgs, from: file('result') };
  const replayed = await review(from);
  assert.deepEqual(replayed.issued, original);
  assert.deepEqual(replayed.current, await review(currentArgs));
  assert.equal(replayed.issued.benchmark.slots[4].primary.verified, false);
  assert.equal(replayed.current.benchmark.slots[4].primary.verified, true);
  assert.equal(replayed.issued.freshness[0].status, 'unknown');
  assert.equal(replayed.current.freshness[0].status, 'fresh');
  assert.equal(replayed.current.outcomes.predictions.flatMap(row => row.uses)[0].verdict, 'contradicts');
  assert.ok(replayed.current.findings.some(row => row.id === 'F25'));
  assert.ok(replayed.changes.some(row => row.id === 'assessment-5' && row.old === null && row.new.digest));
  assert.ok(replayed.changes.some(row => row.id === 'challenge-F25'));
  assert.ok(replayed.changes.some(row => row.id === 'downstream-change-plan' && row.old === null));
  assert.ok(replayed.changes.some(row => row.id === 'dismissal'));
  assert.ok(replayed.changes.some(row => row.id === 'challenge-overall-control-2' && row.new.status === 'dismissed'));
  assert.ok(replayed.changes.some(row => row.section === 'outcomes.predictions' && row.new.result === 'contradictionOnly'));
  assert.deepEqual(replayed.current.ledger.responses, original.ledger.responses);
  assert.deepEqual(replayed, JSON.parse(jsonBytes(replayed)));

  // Accept an extended run history while reusing only the old execution prefix.
  write(file('run-1/review.jsonl'), later.bytes);
  fs.renameSync(file('run-1'), file('relocated'));
  const relocated = await review({ ...from, evidence: write(file('shuffled.json'), {
    ...index, runs: ['relocated', ...index.runs.slice(1)].reverse(), assessments: [...index.assessments].reverse(),
  }) });
  assert.deepEqual(relocated, replayed);
  assert.deepEqual(jsonBytes(relocated), jsonBytes(replayed));
  const failed = original.benchmark.slots.find(slot => slot.state === 'failed').number;
  for (const [key, missing] of [['assessments', 'assessment-1'], ['runs', 'run-' + failed]]) {
    const limited = { ...index, runs: ['relocated', ...index.runs.slice(1)] };
    limited[key] = limited[key].filter(name => name !== missing);
    const evidence = write(file('missing.json'), limited);
    await assert.rejects(review({ ...from, evidence }), /Missing or changed issued/);
  }
  // A different, verified execution can share its start and finish records.
  const preparation = file('prep-' + failed);
  const { prefix } = readJson(preparation + '/receipt.json');
  const declaration = readJson(file('result-' + failed + '.json'));
  await capture({
    review: write(file('previous.jsonl'), later.bytes.subarray(0, prefix.length)), preparation,
    result: write(file('replacement.json'), { ...declaration, reporter: 'another-reporter' }),
    files: file('returned-' + failed), out: file('replacement'),
  });
  const changed = readJson(file('shuffled.json'));
  changed.runs[changed.runs.indexOf('run-' + failed)] = 'replacement';
  const evidence = write(file('changed.json'), changed);
  assert.ok(await review({ ...currentArgs, evidence }));
  await assert.rejects(review({ ...from, evidence }), /Missing or changed issued run/);
  assert.deepEqual(await review({ ...currentArgs, evidence: file('shuffled.json') }), replayed.current);
});

test('the result must reconstruct from the exact registration, bindings, cutoff and both successors', async t => {
  const fixture = await registered(t, { historical: true });
  const { file } = fixture;
  const args = pathsFor(fixture);
  const out = file('issued');
  const issue = write(file('finding.json'), request({ at: fixture.design.at }));
  const original = await review({ ...args, issue, out });
  assert.equal(original.ledger.state, 'historical');
  assert.equal(original.contrasts.decisions.length, 0);
  assert.ok(original.gaps.some(gap => /controlled sample/i.test(gap)));
  const attachment = file('issued/review.jsonl');
  const result = file('issued/evaluation-result.json');
  const accepted = write(file('accepted.jsonl'), fs.readFileSync(attachment));
  const from = { ...args, review: accepted, from: out };
  assert.deepEqual((await review(from)).issued, original);
  const record = readJson(result);
  for (const change of [
    body => { body.report.ledger.state = 'closed'; },
    body => { body.bindings.runs[0].digest = '0'.repeat(64); },
    body => { body.request.reason = 'Different interpretation.'; },
    body => { body.prefix.length--; },
    body => { body.extra = true; },
  ]) {
    const body = unseal(structuredClone(record), 'chthonios-evaluation-result/1');
    change(body);
    write(result, seal(body));
    await assert.rejects(review(from));
  }
  // Even a newly sealed result cannot use a pre-issue cutoff that drops the
  // last byte of the required registration successor.
  const short = await historyOf(fixture.snapshot.bytes.subarray(0, -1));
  const truncated = unseal(structuredClone(record), record.format);
  truncated.prefix = short.prefix;
  truncated.report = buildReport(short, fixture.audit, fixture.study, fixture.batch);
  const forged = seal(truncated);
  write(result, forged);
  const real = fs.readFileSync(accepted);
  const altered = Buffer.from(real.toString().replace(record.digest, forged.digest));
  write(attachment, altered);
  await assert.rejects(review({ ...from, review: write(file('short.jsonl'), altered) }));
  write(attachment, real);
  write(result, record);
  await assert.rejects(review({ ...from, review: args.review }));
  await assert.rejects(review({ ...from, study: args.audit }));
  const divergent = fs.readFileSync(accepted, 'utf8').replace('Only one use was observed.', 'Different finding.');
  await assert.rejects(review({ ...from, review: write(file('divergent.jsonl'), Buffer.from(divergent)) }));
  fs.writeFileSync(attachment, divergent);
  await assert.rejects(review(from));
  fs.unlinkSync(attachment);
  await assert.rejects(review(from));
  fs.unlinkSync(result);
  assert.ok((await review({ ...args, review: accepted })).findings.some(row => row.id === 'F25'));
});

test('issue requires closure, an exact subject, an agent, a fresh ID, valid citations and disjoint output', async t => {
  const fixture = await registered(t);
  const { file, study, audit, batch } = fixture;
  const args = { ...pathsFor(fixture), issue: write(file('finding.json'), request()), out: file('result') };
  await assert.rejects(review(args), /closed|provisional/);
  const snapshot = await close(fixture);
  const context = { snapshot, study, audit, batch };
  const report = buildReport(snapshot, audit, study, batch);
  const digest = study.card.digest, key = study.card.definition.criteria[0].key;
  const rubric = report.readings.votes[0].evaluator.rubric;
  for (const subject of [
    { kind: 'benchmark', id: 'B24' }, { kind: 'evaluation', id: 'E25' }, { kind: 'card', digest },
    { kind: 'criterion', digest, key }, { kind: 'judge', id: 'judge-B', rubric }, { kind: 'goal', id: 'I1' },
    { kind: 'panel-instruction', id: 'D1' }, { kind: 'secretariat-decision', id: 'commission-architect' },
  ]) {
    const { next } = await issueFinding(context, request({ subject }), report);
    assert.ok(next.history.byId.get('F25').interpretation.includes(subject.kind));
  }
  for (const changes of [
    { id: 'B24' }, { id: 'board' }, { actor: 'board' }, { actor: 'reviewer' }, { at: '2026-12-15T03:59:59.999999Z' },
    { supports: ['B24'] }, { refutes: ['missing'] }, { extra: true }, { reason: ' ' }, { at: 'invalid' },
    { subject: { kind: 'criterion', digest, key: 'absent' } }, { subject: { kind: 'card', digest: '1'.repeat(64) } },
    { subject: { kind: 'judge', id: 'control-checker', rubric } }, { subject: { kind: 'judge', id: 'judge-A', rubric: digest } },
    { subject: { kind: 'handover', id: 'control-1' } }, { subject: { kind: 'goal', id: 'D1' } },
    { subject: { kind: 'panel-instruction', id: 'I1' } }, { subject: { kind: 'secretariat-decision', id: 'change-plan' } },
    { subject: { kind: 'evaluation', id: 'B24' } }, { subject: { kind: 'benchmark', id: 'E25' } },
  ]) await assert.rejects(issueFinding(context, request(changes), report));
  args.review = write(file('ready.jsonl'), snapshot.bytes);
  for (const out of ['run-1', 'assessment-1', 'audit', 'study']) {
    await assert.rejects(review({ ...args, out: file(out + '/nested') }), /overlap/);
  }
  await assert.rejects(review({ ...args, out: undefined }));
  await assert.rejects(review({ ...args, issue: undefined }));
  await assert.rejects(review({ ...args, from: file('audit') }));
  assert.ok(!fs.existsSync(args.out));
});

test('a failed scheduled run cannot contradict a controlled input binding', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evaluation-review-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = inProcess(root);
  const invoke = async args => {
    if (args[0] === 'benchmark' && args[1] === 'define') {
      const design = readJson(path.join(root, args[4]));
      write(path.join(root, 'other.json'), { ...design, id: 'other-study' });
      await run(['benchmark', 'define', args[2], args[3], 'other.json', '--out', 'other']);
      return run([...args.slice(0, 2), 'other/review.jsonl', ...args.slice(3)]);
    }
    if (args[0] === 'trial' && args[1] === 'record') {
      const result = path.join(root, args[4]);
      const declaration = readJson(result);
      if (declaration.result === 'failure') {
        declaration.inputs.push({ ref: { source: 'renewals-graph' }, sha256: '1'.repeat(64) });
        write(result, declaration);
      }
    }
    return run(args);
  };
  const fixture = await registered(t, { root, invoke });
  await assert.rejects(review(pathsFor(fixture)), /Reported SHA-256 mismatch/);
  const empty = { format: 'chthonios-benchmark-evidence/1', runs: [], assessments: [] };
  await assert.rejects(review({
    ...pathsFor(fixture), study: fixture.file('other'), evidence: write(fixture.file('empty.json'), empty),
  }), /Benchmark differs from evaluation registration/);
});
