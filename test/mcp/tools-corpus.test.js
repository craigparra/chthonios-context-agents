import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { startFake } from './fake-server.js';
import { createServer, makeCtxFor } from '../../src/mcp/server.js';
import { clientReader, readSnapshot } from '../../src/checks/snapshot.js';
import { writeClaim, writeUnit } from '../../src/checks/write.js';
import { verdictName } from '../../src/checks/work.js';
import { Client as ChthoniosClient } from '../../src/mcp/client.js';
import { checkHistory, settle } from '../../src/mcp/tools/corpus.js';
import { assessmentOf, corpusAssessment, handbookReader, handbookServed, member, ns } from '../corpus/handbook.js';

const CORE = 'iac.chthonios.org/v1';
const HELD = 'supplier-handbook-2023-bibo-edition'; // one of the handbook's Statements

async function setup(t, { resources = [], ...opts } = {}) {
  const served = handbookServed();
  const fake = await startFake({ ...served, resources: [...served.resources, ...resources], ...opts });
  t.after(() => fake.close());
  const config = { profile: 'p', profiles: { p: { baseUrl: fake.baseUrl, headers: {}, kit: 'off' } }, env: {},
    cacheDir: fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-')), timeoutMs: 10000, applyBatch: 150, cacheTtlHours: 1 };
  const server = createServer({ config, ctxFor: makeCtxFor(config) });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(st), client.connect(ct)]);
  t.after(() => client.close());
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { isError: !!r.isError, json: JSON.parse(r.content[0].text) };
  };
  return { fake, call };
}

async function currentVerdict(claim, answer) {
  const written = writeClaim(await readSnapshot(handbookReader(), ns), member, claim);
  return { apiVersion: 'eval.chthonios.org/v1', kind: 'Verdict', metadata: { namespace: ns, name: verdictName('faithful', member, claim) },
    spec: { eval: { question: 'faithful', claim, sourceDigest: written.sourceDigest, revisions: JSON.stringify(written.statements), answer } } };
}

test('write_claim and write_unit give the same result as the functions', async (t) => {
  const { call } = await setup(t);
  const s = await readSnapshot(handbookReader(), ns);
  const r = await call('write_claim', { namespace: ns, member, claim: 's02-c01' });
  assert.equal(r.isError, false);
  const written = writeClaim(s, member, 's02-c01');
  assert.deepEqual(r.json, { ...written, question: 'faithful', revision: written.sourceDigest });
  const u = await call('write_unit', { namespace: ns, member, unit: 'u9-33de' });
  assert.match(u.json.text, /^Claim s02-c04:$/m);
  assert.equal(u.json.question, 'complete');
});

test('corpus_work lists everything when the Verdict kind is missing', async (t) => {
  const { call } = await setup(t, { htmlErrorFor: (m, p) => (p.endsWith('/Verdict') ? 404 : 0) });
  const r = await call('corpus_work', { namespace: ns });
  assert.equal(r.isError, false, JSON.stringify(r.json));
  assert.equal(r.json.items.length, 45);
  assert.equal(r.json.current, 0);
});

test('corpus_work leaves out a claim with a current Verdict', async (t) => {
  const { call } = await setup(t, { resources: [await currentVerdict('s02-c01', 'entailed')] });
  const r = await call('corpus_work', { namespace: ns });
  assert.equal(r.json.current, 1);
  assert.ok(!r.json.items.some((i) => i.claim === 's02-c01'));
  assert.ok((await call('corpus_work', { namespace: ns, again: true })).json.items.some((i) => i.claim === 's02-c01'));
});

test('corpus_summary counts the Verdicts, and with check reads failures from the labelled item requests', async (t) => {
  const request = { apiVersion: CORE, kind: 'Event', metadata: { namespace: 'context-requests', name: 'request-a', labels: { 'part-of': 'request-x' } },
    spec: { reason: 'TaskRequested', context: { task: 'check-claim', refs: [{ apiVersion: 'bibo.chthonios.org/v1', kind: 'Manual', namespace: ns, name: member, part: 's02-c04' }] } } };
  const failed = { apiVersion: CORE, kind: 'Event', metadata: { namespace: 'context-requests', name: 'result-request-a', labels: { 'part-of': 'request-x' } },
    spec: { reason: 'TaskFailed', context: { failure: 'model' } } };
  const { call } = await setup(t, { resources: [await currentVerdict('s02-c01', 'entailed'), request, failed] });
  const plain = await call('corpus_summary', { namespace: ns });
  assert.equal(plain.json.claims.passed, 1);
  assert.equal(plain.json.unchecked.find((u) => u.claim === 's02-c04').reason, 'not judged');
  const checked = await call('corpus_summary', { namespace: ns, check: 'request-x' });
  assert.equal(checked.json.unchecked.find((u) => u.claim === 's02-c04').reason, 'model');
});

test('a namespace with no corpus is an error result naming "no corpus"', async (t) => {
  const { call } = await setup(t);
  for (const name of ['corpus_work', 'corpus_summary']) {
    const r = await call(name, { namespace: 'elsewhere' });
    assert.equal(r.isError, true);
    assert.match(r.json.error, /no corpus/);
  }
  assert.match((await call('write_claim', { namespace: 'elsewhere', member, claim: 's02-c01' })).json.error, /no corpus/);
});

test('overrule_verdict refuses what no check faulted', async (t) => {
  const { fake, call } = await setup(t, { resources: [await currentVerdict('s02-c01', 'entailed'), await currentVerdict('s02-c04', 'overstated'),
    await currentVerdict('s02-c05', 'unsure')] });
  const overrule = (args) => call('overrule_verdict', { namespace: ns, member, reason: 'The passage says so.', ...args });
  for (const [args, why] of [
    [{ unit: 'u9-33de' }, /no current Verdict/],
    [{ claim: 's02-c01' }, /passes/],
    [{ claim: 's99-c99' }, /unknown claim/],
    [{ unit: 'u99-0000' }, /unknown unit/],
    [{}, /claim or unit/],
    [{ claim: 's02-c04', unit: 'u9-33de' }, /claim or unit/],
    [{ claim: 's02-c04', reason: '  ' }, /reason/],
  ]) {
    const r = await overrule(args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.match(r.json.error, why);
  }
  for (const claim of ['s02-c04', 's02-c05']) {
    const r = await overrule({ claim });
    assert.equal(r.isError, false, JSON.stringify(r.json));
    assert.equal(r.json.resource.metadata.name, verdictName('faithful', member, claim));
    assert.equal(r.json.resource.spec.eval.answer, 'entailed');
    assert.equal(r.json.resource.spec.eval.judgedBy, 'person');
    assert.equal(r.json.resource.spec.rdfs.comment.value, 'The passage says so.');
  }
  assert.deepEqual(fake.requests.filter((r) => r.method !== 'GET'), []);
});

test('nothing is written to the Chthonios server by any corpus tool, unless a report is kept', async (t) => {
  const { fake, call } = await setup(t);
  await call('write_claim', { namespace: ns, member, claim: 's02-c01' });
  await call('write_unit', { namespace: ns, member, unit: 'u9-33de' });
  await call('corpus_work', { namespace: ns });
  await call('corpus_summary', { namespace: ns, check: 'request-x' });
  await call('corpus_report', { namespace: ns });
  await call('corpus_sample', { namespace: ns });
  const prepared = (await call('write_claim', { namespace: ns, member, claim: 's02-c01' })).json;
  const recorded = await call('record_verdict', { prepared, judgement: { verdict: 'entailed', votes: {}, answer: 'entailed: yes', model: 'm', provider: 'p' },
    request: { task: 'check-claim', refs: [{ apiVersion: 'bibo.chthonios.org/v1', kind: 'Manual', namespace: ns, name: member, part: 's02-c01' }] } });
  assert.equal(recorded.json.resource.metadata.name, verdictName('faithful', member, 's02-c01'));
  assert.deepEqual(fake.requests.filter((r) => r.method !== 'GET').map((r) => r.method + ' ' + r.url), []);
});

test('corpus_report quotes eval, and with keep uploads one document that the next one is compared with', async (t) => {
  const { fake, call } = await setup(t, { resources: [corpusAssessment({ claimsChecked: 1, claimsFaithful: 1 }), await currentVerdict('s02-c01', 'entailed'),
    assessmentOf(HELD, { evidenceGate: true }, 'Held back by the checks: claim s02-c04 has not been checked')] });
  const writes = () => fake.requests.filter((r) => r.method !== 'GET');
  const first = await call('corpus_report', { namespace: ns });
  assert.equal(first.isError, false, JSON.stringify(first.json));
  assert.deepEqual(first.json.figures.fidelity, { value: 1, of: 1, count: 1 });
  assert.deepEqual(first.json.heldBack, [{ statement: HELD, reason: 'claim s02-c04 has not been checked' }]);
  assert.deepEqual(writes(), []);

  const { kept, ...report } = (await call('corpus_report', { namespace: ns, keep: true })).json;
  assert.equal(kept, 'corpus-supplier-handbook.report.json');
  assert.deepEqual(writes().map((r) => r.url), [`/documents/${ns}`]);
  assert.deepEqual(JSON.parse(fake.docs.get(`${ns}/${kept}`).body.toString('utf8')), report);
  assert.deepEqual(report, first.json);

  const fault = await currentVerdict('s02-c04', 'overstated');
  fake.store.set([ns, 'eval.chthonios.org/v1', 'verdict', fault.metadata.name].join('|').toLowerCase(), fault);
  const next = (await call('corpus_report', { namespace: ns })).json;
  assert.deepEqual(next.changes.map((c) => [c.fault, c.claim]), [['new', 's02-c04']]);
  assert.equal(writes().length, 1);
});

test('corpus_report works where eval has written nothing', async (t) => {
  const { call } = await setup(t, { htmlErrorFor: (m, p) => (/\/(Verdict|Assessment|CorpusAssessment\/[^/]+)$/.test(p) ? 404 : 0) });
  const r = await call('corpus_report', { namespace: ns });
  assert.equal(r.isError, false, JSON.stringify(r.json));
  assert.match(r.json.figures.completeness.unknown, /hasn't assessed/);
});

const statement = (annotations) => ({ apiVersion: 'context.chthonios.org/v1', kind: 'Statement',
  metadata: { namespace: 'orders', name: 'ledger-mapping', annotations },
  spec: { subject: { namespace: 'orders', name: 'ledger' }, predicate: { name: 'reads' }, object: { value: 'orderNumber' } } });

test('write_statement gives the Statement and its evidence as the judge reads them', async (t) => {
  const { call } = await setup(t, { resources: [statement({ 'iac.chthonios.org/revision': 3, 'context.chthonios.org/evidence': 'const ledgerId = order.orderNumber' })] });
  const r = await call('write_statement', { namespace: 'orders', name: 'ledger-mapping' });
  assert.equal(r.isError, false, JSON.stringify(r.json));
  assert.equal(r.json.text, JSON.stringify({ claim: { subject: 'orders:ledger', predicate: 'reads', object: 'orderNumber' }, evidence: 'const ledgerId = order.orderNumber' }, null, 2));
  assert.deepEqual(r.json.statements, [{ name: 'ledger-mapping', revision: '3' }]);
  assert.equal(r.json.revision, '3');
});

test('write_statement refuses a Statement without evidence', async (t) => {
  const { call } = await setup(t, { resources: [statement({ 'iac.chthonios.org/revision': 3 })] });
  const r = await call('write_statement', { namespace: 'orders', name: 'ledger-mapping' });
  assert.equal(r.isError, true);
  assert.match(r.json.error, /evidence/);
});

test('corpus_work refuses a Corpus that is not the current one', async (t) => {
  const { call } = await setup(t);
  const { corpus } = (await call('corpus_work', { namespace: ns })).json;
  assert.equal(typeof corpus, 'string');
  assert.equal((await call('corpus_work', { namespace: ns, corpus })).isError, false);
  assert.match((await call('corpus_work', { namespace: ns, corpus: 'earlier' })).json.error, /earlier is not the current corpus.*Link /);
});

async function currentUnitVerdict(unit, answer) {
  const written = writeUnit(await readSnapshot(handbookReader(), ns), member, unit);
  return { apiVersion: 'eval.chthonios.org/v1', kind: 'Verdict', metadata: { namespace: ns, name: verdictName('complete', member, unit) },
    spec: { eval: { question: 'complete', unit, sourceDigest: written.sourceDigest, revisions: JSON.stringify(written.statements), answer } } };
}

test('overrule_verdict passes a unit found incomplete', async (t) => {
  const { call } = await setup(t, { resources: [await currentUnitVerdict('u9-33de', 'incomplete')] });
  const r = await call('overrule_verdict', { namespace: ns, member, unit: 'u9-33de', reason: 'Nothing is left out.' });
  assert.equal(r.isError, false, JSON.stringify(r.json));
  assert.equal(r.json.resource.metadata.name, verdictName('complete', member, 'u9-33de'));
  assert.equal(r.json.resource.spec.eval.answer, 'complete');
});

test('overrule_verdict refuses a faulting Verdict that is no longer current', async (t) => {
  const changedSource = await currentVerdict('s02-c04', 'overstated');
  changedSource.spec.eval.sourceDigest = 'earlier';
  const changedStatements = await currentVerdict('s02-c05', 'overstated');
  changedStatements.spec.eval.revisions = JSON.stringify([{ name: 'gone', revision: '1' }]);
  const { call } = await setup(t, { resources: [changedSource, changedStatements] });
  for (const claim of ['s02-c04', 's02-c05']) {
    const r = await call('overrule_verdict', { namespace: ns, member, claim, reason: 'The passage says so.' });
    assert.equal(r.isError, true, claim);
    assert.match(r.json.error, /no current Verdict/);
  }
});

// A check-corpus request and its final result. reason: the result's, or nothing for a check still running.
function check(name, target, reason, faults, time = 1797724800000) {
  const event = (eventName, spec) => ({ apiVersion: CORE, kind: 'Event', metadata: { namespace: 'context-requests', name: eventName }, spec });
  return [
    event(name, { reason: 'TaskRequested', context: { task: 'check-corpus', refs: [{ apiVersion: 'eval.chthonios.org/v1', kind: 'Corpus', namespace: target, name: 'handbook' }] } }),
    ...(reason ? [event(`result-${name}-final`, { reason, time, context: { output: { faults } } })] : []),
  ];
}

test('checks of another corpus, failed checks and running checks don\'t count', async (t) => {
  const listed = [{ member, claim: 's02-c04' }];
  const { fake, call } = await setup(t, { resources: [await currentVerdict('s02-c04', 'overstated'),
    ...check('request-done', ns, 'TaskCompleted', listed),
    ...check('request-other', 'elsewhere', 'TaskCompleted', listed),
    ...check('request-failed', ns, 'TaskFailed', listed),
    ...check('request-running', ns)] });
  const r = await call('corpus_repairs', { namespace: ns });
  assert.equal(r.isError, false, JSON.stringify(r.json));
  assert.equal(r.json.repair.length, 1);
  assert.equal(r.json.repair[0].pass, 1);
  assert.deepEqual(fake.requests.filter((x) => x.method !== 'GET'), []);
});

test('checkHistory gives the checks oldest first, with faults and unsure items together', async (t) => {
  const older = check('request-z', ns, 'TaskCompleted', [{ member, claim: 's02-c04', reason: 'x' }], 1797724800000);
  const newer = check('request-a', ns, 'TaskCompleted', [], 1797724800500);
  newer[1].spec.context.output.unsure = [{ member, unit: 'u9-33de', reason: 'y' }];
  newer[1].spec.context.output.unchecked = [{ question: 'faithful', member, claim: 's02-c04', reason: 'model' }, { question: 'complete', member, unit: 'u6-de25', reason: 'over 8 KB' }];
  const { fake } = await setup(t, { resources: [...newer, ...older] });
  assert.deepEqual(await checkHistory(new ChthoniosClient({ baseUrl: fake.baseUrl, headers: {} }), ns), [
    { check: 'request-z', finished: 1797724800000, listed: [{ member, claim: 's02-c04' }], unchecked: [] },
    { check: 'request-a', finished: 1797724800500, listed: [{ member, unit: 'u9-33de' }],
      unchecked: [{ member, claim: 's02-c04' }, { member, unit: 'u6-de25' }] },
  ]);
});

test('two checks of the same Verdict are no repair', async (t) => {
  const judged = '2026-12-27T10:00:00.000Z';
  const verdict = await currentVerdict('s02-c04', 'overstated');
  verdict.spec.prov = { generatedAtTime: judged };
  const listed = [{ member, claim: 's02-c04', judged }];
  const { call } = await setup(t, { resources: [verdict,
    ...check('request-first', ns, 'TaskCompleted', listed, 1797724800000),
    ...check('request-again', ns, 'TaskCompleted', listed, 1797724800500)] });
  const r = await call('corpus_repairs', { namespace: ns });
  assert.equal(r.isError, false, JSON.stringify(r.json));
  assert.deepEqual(r.json.repair.map((x) => [x.claim, x.pass]), [['s02-c04', 1]]);
});

test("corpus_repairs keeps an item's passes through a check that couldn't judge it", async (t) => {
  const day = (i) => `2026-12-2${i}T10:00:00.000Z`;
  const found = (i) => check(`request-${i}`, ns, 'TaskCompleted', [{ member, claim: 's02-c04', judged: day(i) }], 1797724800000 + i);
  const failed = check('request-2', ns, 'TaskCompleted', [], 1797724800002);
  failed[1].spec.context.output.unchecked = [{ question: 'faithful', member, claim: 's02-c04', reason: 'model' }];
  for (const [days, repair, gaps] of [[[1, 3, 4], [['s02-c04', 3]], []], [[0, 1, 3, 4], [], ['s02-c04']]]) {
    const verdict = await currentVerdict('s02-c04', 'overstated');
    verdict.spec.prov = { generatedAtTime: day(4) };
    const { call } = await setup(t, { resources: [verdict, ...days.flatMap(found), ...failed] });
    const r = await call('corpus_repairs', { namespace: ns });
    assert.equal(r.isError, false, JSON.stringify(r.json));
    assert.deepEqual(r.json.repair.map((x) => [x.claim, x.pass]), repair);
    assert.deepEqual(r.json.gaps.map((x) => x.claim), gaps);
  }
});

const passed = async (...units) => Promise.all(units.map((u) => currentUnitVerdict(u, 'complete')));
// Changes the ledger that the fake serves.
function editLedger(fake, change) {
  const doc = fake.docs.get([...fake.docs.keys()].find((k) => k.endsWith('.ledger.json')));
  const ledger = JSON.parse(doc.body);
  change(ledger);
  doc.body = Buffer.from(JSON.stringify(ledger));
}
// Answers one unit as an agent does: with the seen value that came with its text.
const answerer = (call) => async ({ seen, ...args }) => call('answer_sample', { namespace: ns, member, ...args,
  seen: seen ?? (await call('write_unit', { namespace: ns, member, unit: args.unit })).json.seen ?? 'none' });
const store = (fake, d) => fake.store.set([d.metadata.namespace, d.apiVersion, d.kind, d.metadata.name].join('|').toLowerCase(), d);

test('corpus_sample gives five passages unless count says otherwise, and counts answers from every namespace', async (t) => {
  const { fake, call } = await setup(t, { resources: await passed('u2-cfa2', 'u3-0994', 'u6-de25', 'u7-84f2', 'u8-fe7e', 'u10-afc2') });
  editLedger(fake, (l) => { l.madeBy = 'a-model; chth-ctx-ingest 1'; });
  const r = (await call('corpus_sample', { namespace: ns })).json;
  assert.deepEqual([r.size, r.clean, r.answered, r.left, r.items.length], [30, 0, 0, 6, 5]);
  assert.equal((await call('corpus_sample', { namespace: ns, count: 2 })).json.items.length, 2);
  const { resources: [mine] } = (await answerer(call)({ unit: r.items[0].unit, seen: r.items[0].seen })).json;
  for (let i = 0; i < 100; i++) {
    store(fake, { ...mine, metadata: { namespace: `other-${i}`, name: mine.metadata.name },
      spec: { ...mine.spec, eval: { ...mine.spec.eval, inSource: { ...mine.spec.eval.inSource, namespace: `other-${i}` } } } });
  }
  const after = (await call('corpus_sample', { namespace: ns })).json;
  assert.deepEqual([after.size, after.clean, after.answered, after.left], [10, 100, 0, 6]);
  assert.ok(fake.requests.some((x) => x.url.startsWith('/kinds/SpotCheck?apiVersion=eval.chthonios.org%2Fv1')));
});

test('a Chthonios server without the kind SpotCheck has no answers yet, and another failure is an error', async (t) => {
  const resources = await passed('u2-cfa2');
  // The Chthonios server's own words for a kind it doesn't have. They come as a JSON string.
  const absent = { status: 400, message: 'absent', body: 'eval.chthonios.org/v1/SpotCheck not supported.' };
  for (const error of [absent, { status: 400, message: 'limit must be a whole number' }, 400, 404, 403]) {
    const { call } = await setup(t, { resources, htmlErrorFor: (m, p) => (p === '/kinds/SpotCheck' ? error : 0) });
    for (const name of ['corpus_sample', 'corpus_report', 'corpus_repairs']) {
      const r = await call(name, { namespace: ns });
      assert.equal(r.isError, error !== absent, `${name} ${JSON.stringify(error)}`);
      if (name === 'corpus_sample' && error === absent) assert.equal(r.json.left, 1);
    }
  }
});

test('answer_sample stores nothing, and what it gives closes the passage and reaches the repair list', async (t) => {
  const { fake, call } = await setup(t, { resources: await passed('u2-cfa2', 'u3-0994') });
  const answer = answerer(call);
  const clean = await answer({ unit: 'u2-cfa2' });
  assert.equal(clean.isError, false, JSON.stringify(clean.json));
  assert.deepEqual(clean.json.resources.map((r) => [r.kind, r.spec.eval.answer]), [['SpotCheck', 'nothing-missing']]);
  const { seed } = (await call('corpus_sample', { namespace: ns })).json;
  assert.equal(clean.json.resources[0].spec.eval.seed, seed);
  const miss = await answer({ unit: 'u3-0994', missing: 'It leaves out the owner.' });
  assert.deepEqual(miss.json.resources.map((r) => [r.kind, r.spec.eval.answer]), [['SpotCheck', 'missing'], ['Verdict', 'incomplete']]);
  assert.deepEqual(fake.requests.filter((r) => r.method !== 'GET'), []);

  [...clean.json.resources, ...miss.json.resources].forEach((d) => store(fake, d));
  const after = (await call('corpus_sample', { namespace: ns })).json;
  assert.deepEqual([after.answered, after.left, after.misses], [2, 0, 1]);
  assert.deepEqual((await call('corpus_repairs', { namespace: ns })).json.repair.map((r) => [r.unit, r.reason]), [['u3-0994', 'It leaves out the owner.']]);
  const report = (await call('corpus_report', { namespace: ns })).json;
  assert.deepEqual([report.sample.answered, report.sample.misses], [2, 1]);
  assert.deepEqual([report.misses.total, report.misses.unnamed], [1, 1]);
  assert.match(report.text, /By cause: none named 1\./);

  for (const args of [{ unit: 'u9-33de' }, { unit: 'u20-998e' }, { unit: 'u99-0000' }, { unit: 'u2-cfa2', member: 'other', seen: 'x' }]) {
    const r = await answer(args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.match(r.json.error, /isn't in the current sample/);
  }
});

test("corpus_report and keep_report both count the misses, and mark a person's fault that they corrected", async (t) => {
  const { fake, call } = await setup(t, { resources: await passed('u2-cfa2', 'u3-0994') });
  const answer = answerer(call);
  const say = async (args) => { const r = await answer(args); assert.equal(r.isError, false, JSON.stringify(r.json)); r.json.resources.forEach((d) => store(fake, d)); };
  await say({ unit: 'u3-0994', missing: 'It leaves out the owner.' });
  await say({ unit: 'u2-cfa2', missing: 'It leaves out the year.' });
  await say({ unit: 'u2-cfa2' });
  const assessed = corpusAssessment({ claimsChecked: 0, claimsFaithful: 0, unitsCaptured: 0 });
  assessed.spec.prov = { generatedAtTime: { value: '2099-01-01T00:00:00Z', datatype: 'xsd:dateTime' } };
  store(fake, assessed);

  for (const name of ['corpus_report', 'keep_report']) {
    const { isError, json } = await call(name, { namespace: ns });
    assert.equal(isError, false, JSON.stringify(json));
    assert.deepEqual([json.misses.total, json.misses.unnamed], [1, 1], name);
    assert.match(json.text, /By cause: none named 1\./, name);
    assert.deepEqual(json.faults.map((f) => [f.unit, f.judgedBy, !!f.corrected]), [['u2-cfa2', 'person', true], ['u3-0994', 'person', false]], name);
    assert.match(json.text, /unit u2-cfa2.*: a person found something missing: It leaves out the year\. The person has since said/, name);
    if (name === 'keep_report') assert.deepEqual(JSON.parse(fake.docs.get(`${ns}/${json.kept}`).body).misses, json.misses);
  }
});

test('answer_sample refuses a blank miss, and takes a passage beyond the first five', async (t) => {
  const { call } = await setup(t, { resources: await passed('u2-cfa2', 'u3-0994', 'u6-de25', 'u7-84f2', 'u8-fe7e', 'u10-afc2') });
  const { items } = (await call('corpus_sample', { namespace: ns, count: 6 })).json;
  assert.equal((await answerer(call)({ unit: items[5].unit, seen: items[5].seen })).isError, false);
  const blank = await answerer(call)({ unit: items[0].unit, seen: items[0].seen, missing: ' ' });
  assert.equal(blank.isError, true);
  assert.match(blank.json.error, /what is missing/i);
});

test('a miss on a skipped passage reaches corpus_repairs', async (t) => {
  const { fake, call } = await setup(t);
  editLedger(fake, (l) => Object.assign(l.units.find((u) => u.id === 'u2-cfa2'), { state: 'skipped', reason: 'only a greeting' }));
  const { items } = (await call('corpus_sample', { namespace: ns })).json;
  assert.deepEqual(items.map((i) => [i.unit, i.unitState, i.reason]), [['u2-cfa2', 'skipped', 'only a greeting']]);
  const { resources } = (await answerer(call)({ unit: 'u2-cfa2', seen: items[0].seen, missing: 'It names the owner.' })).json;
  assert.equal(resources.length, 1);
  store(fake, resources[0]);
  assert.deepEqual((await call('corpus_repairs', { namespace: ns })).json.repair, [{ member, unit: 'u2-cfa2', state: 'wrong-skip', reason: 'It names the owner.', pass: 1, of: 3 }]);
  assert.match((await call('corpus_report', { namespace: ns })).json.text, /unit u2-cfa2 is skipped, and a person found something missing: It names the owner\./);

  const corrected = (await answerer(call)({ unit: 'u2-cfa2', seen: items[0].seen })).json;
  assert.deepEqual(corrected.resources.map((r) => [r.kind, r.spec.eval.answer]), [['SpotCheck', 'nothing-missing']]);
  store(fake, corrected.resources[0]);
  assert.deepEqual((await call('corpus_repairs', { namespace: ns })).json.repair, []);
  assert.equal([...fake.store.values()].filter((d) => d.kind === 'SpotCheck').length, 2, 'every answer stays');
});

test('answer_sample refuses a passage whose text is not the one the user saw', async (t) => {
  const { call } = await setup(t, { resources: await passed('u2-cfa2') });
  const answer = answerer(call);
  const stale = await answer({ unit: 'u2-cfa2', seen: 'aaaaaaaaaaaa' });
  assert.equal(stale.isError, true);
  assert.match(stale.json.error, /changed since.*corpus_sample/);
  const { items: [item] } = (await call('corpus_sample', { namespace: ns })).json;
  assert.equal((await call('write_unit', { namespace: ns, member, unit: 'u2-cfa2' })).json.seen, item.seen);
  assert.equal((await answer({ unit: 'u2-cfa2', seen: item.seen })).isError, false);
});

test("answer_sample corrects an answer, and says when a person's failing Verdict is left", async (t) => {
  const { fake, call } = await setup(t, { resources: await passed('u2-cfa2') });
  const answer = answerer(call);
  const spotChecks = () => [...fake.store.values()].filter((d) => d.kind === 'SpotCheck').length;
  for (const missing of [undefined, 'The date.']) {
    const r = await answer({ unit: 'u2-cfa2', missing });
    assert.equal(r.isError, false, JSON.stringify(r.json));
    r.json.resources.forEach((d) => store(fake, d));
  }
  assert.equal(spotChecks(), 2);
  assert.deepEqual((await call('corpus_repairs', { namespace: ns })).json.repair.map((r) => r.unit), ['u2-cfa2']);
  const back = (await answer({ unit: 'u2-cfa2' })).json;
  assert.match(back.text, /failing Verdict is still there.*overrule_verdict/);
  back.resources.forEach((d) => store(fake, d));
  const s = (await call('corpus_sample', { namespace: ns })).json;
  assert.deepEqual([spotChecks(), s.answered, s.misses, s.clean], [3, 1, 0, 1]);
  assert.equal((await call('overrule_verdict', { namespace: ns, member, unit: 'u2-cfa2', reason: 'I was wrong.' })).isError, false);
});

test('write_claim reads each kind of thing once, not each thing', async (t) => {
  const { fake, call } = await setup(t);
  const s = await readSnapshot(handbookReader(), ns);
  const r = await call('write_claim', { namespace: ns, member, claim: 's02-c04' });
  assert.equal(r.json.text, writeClaim(s, member, 's02-c04').text);
  const gets = fake.requests.map((q) => q.url);
  assert.equal(new Set(gets).size, gets.length, 'nothing is read twice');
  const kinds = new Set([...s.resources.keys(), ...s.predicates.keys()].map((k) => k.split('/').slice(0, 4).join('/')));
  assert.ok(gets.length <= kinds.size + 8, `${gets.length} requests for ${kinds.size} kinds`);
});

test('a thing that a list leaves out is read by itself', async () => {
  const reader = handbookReader();
  const whole = await readSnapshot(reader, ns);
  const [hidden] = [...whole.resources].find(([, r]) => r.labels.length);
  const at = hidden.split('/');
  const lists = [];
  const s = await readSnapshot({ ...reader, async list(api, where, kind) {
    if (kind === 'Statement' || kind === 'Corpus') return reader.list(api, where, kind);
    lists.push(kind);
    return [];
  } }, ns);
  assert.ok(lists.includes(at[3]));
  assert.deepEqual(s.resources, whole.resources);
  assert.deepEqual(s.predicates, whole.predicates);
});

test("settle waits until eval's assessment is newer than the newest Verdict and counts every checked claim, and says so when it never does", async (t) => {
  const at = (time) => ({ prov: { generatedAtTime: { value: time, datatype: 'xsd:dateTime' } } });
  const verdict = await currentVerdict('s02-c01', 'entailed');
  Object.assign(verdict.spec, at('2026-12-28T10:00:00.500Z'));
  const assessed = (time, claimsChecked) => { const a = corpusAssessment({ unitsCaptured: 0 }); Object.assign(a.spec, at(time)); a.spec.eval.claimsChecked = claimsChecked; return a; };
  const { fake, call } = await setup(t, { resources: [verdict, assessed('2026-12-28T10:00:00Z', 1)] });
  const client = new ChthoniosClient({ baseUrl: fake.baseUrl, headers: {} });
  const short = { waitMs: 30, everyMs: 10 };
  assert.match(await settle(client, ns, short), /hasn't assessed the corpus with all of its Verdicts/);
  // One that began before the last Verdict was stored, and ended after it.
  await client.post('/resources', {}, assessed('2026-12-28T10:00:01Z', 0));
  assert.match(await settle(client, ns, short), /all of its Verdicts/);
  const waiting = settle(client, ns, { waitMs: 5000, everyMs: 10 });
  await client.post('/resources', {}, assessed('2026-12-28T10:00:01Z', 1));
  assert.equal(await waiting, undefined);

  const kept = await call('keep_report', { namespace: ns });
  assert.equal(kept.isError, false, JSON.stringify(kept.json));
  assert.ok(!kept.json.notes.some((n) => /all of its Verdicts/.test(n)));
  const { kept: name, ...rest } = kept.json;
  assert.deepEqual(JSON.parse(fake.docs.get(`${ns}/${name}`).body), rest);
  const { json } = await call('corpus_report', { namespace: ns });
  assert.deepEqual([json.figures, json.kept], [rest.figures, undefined]);

  // A Verdict that an update carried over is old by its own time, and new by the server's.
  verdict.metadata.annotations = { 'iac.chthonios.org/modified-at': Date.parse('2026-12-28T11:00:00Z') };
  await client.post('/resources', {}, verdict);
  assert.match(await settle(client, ns, short), /all of its Verdicts/);
});

test('an Assessment whose Statement is gone is not in the report', async (t) => {
  const { call } = await setup(t, { resources: [corpusAssessment(), assessmentOf('no-such-statement', { gate: 'escalated' }), assessmentOf('supplier-handbook-2023-bibo-edition', { gate: 'escalated' })] });
  const { json } = await call('corpus_report', { namespace: ns });
  assert.deepEqual(json.escalated.map((e) => e.statement), ['supplier-handbook-2023-bibo-edition']);
});

test('settle does not wait for a count that eval and the toolkit can never share', async (t) => {
  const at = (time) => ({ prov: { generatedAtTime: { value: time, datatype: 'xsd:dateTime' } } });
  const assessed = (claimsChecked) => { const a = corpusAssessment({ unitsCaptured: 0 }); Object.assign(a.spec, at('2026-12-28T10:00:01Z')); a.spec.eval.claimsChecked = claimsChecked; return a; };
  const verdict = await currentVerdict('s02-c01', 'entailed');
  Object.assign(verdict.spec, at('2026-12-28T10:00:00Z'));
  const { fake } = await setup(t, { resources: [verdict, assessed(1)] });
  const client = new ChthoniosClient({ baseUrl: fake.baseUrl, headers: {} });
  // Another claim has since said something long about what this one names. The claim is over 32 KB with that as background, and
  // eval still counts its Verdict, which nothing has made stale.
  const [own] = [...fake.store.values()].filter((d) => d.kind === 'Statement' && d.metadata.annotations?.['context.chthonios.org/claim'] === 's02-c01');
  await client.post('/resources', {}, { ...own, metadata: { ...own.metadata, name: 'zz-long', annotations: { ...own.metadata.annotations, 'context.chthonios.org/claim': 's02-c02' } },
    spec: { ...own.spec, subject: own.spec.object, object: { value: 'x'.repeat(33_000) } } });
  assert.deepEqual(writeClaim(await readSnapshot(clientReader(client), ns), member, 's02-c01'), { unchecked: 'over 32 KB' });
  assert.equal(await settle(client, ns, { waitMs: 30, everyMs: 10 }), undefined);

  // Any other lasting difference ends the wait too, and eval isn't blamed.
  await client.post('/resources', {}, assessed(7));
  const from = Date.now();
  const said = await settle(client, ns, { waitMs: 60_000, everyMs: 10, stillMs: 50 });
  assert.ok(Date.now() - from < 10_000);
  assert.match(said, /counts 7 checked claims.*1/);
  assert.doesNotMatch(said, /hasn't assessed/);
});

test('settle waits for the last Verdict on a unit too, and counts only one that passed', async (t) => {
  const at = (time) => ({ prov: { generatedAtTime: { value: time, datatype: 'xsd:dateTime' } } });
  const assessed = (unitsCaptured) => { const a = corpusAssessment({ claimsChecked: 0, unitsCaptured }); Object.assign(a.spec, at('2026-12-28T10:00:01Z')); return a; };
  const verdicts = await passed('u2-cfa2', 'u3-0994');
  for (const v of verdicts) Object.assign(v.spec, at('2026-12-28T10:00:00Z'));
  const { fake } = await setup(t, { resources: [...verdicts, assessed(1)] });
  const client = new ChthoniosClient({ baseUrl: fake.baseUrl, headers: {} });
  const short = { waitMs: 30, everyMs: 10 };
  assert.match(await settle(client, ns, short), /all of its Verdicts/);
  await client.post('/resources', {}, assessed(2));
  assert.equal(await settle(client, ns, short), undefined);
  const v = [...fake.store.values()].find((d) => d.kind === 'Verdict');
  await client.post('/resources', {}, { ...v, spec: { ...v.spec, eval: { ...v.spec.eval, answer: 'incomplete' } } });
  assert.match(await settle(client, ns, short), /all of its Verdicts/);
  await client.post('/resources', {}, assessed(1));
  assert.equal(await settle(client, ns, short), undefined);
});
