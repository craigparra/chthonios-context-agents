import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { startFake } from './fake-server.js';
import { createServer, makeCtxFor } from '../../src/mcp/server.js';
import { Client as ChthoniosClient } from '../../src/mcp/client.js';
import { clientReader, readSnapshot } from '../../src/checks/snapshot.js';
import { splitUnits } from '../../src/ledger/units.js';
import { startUpdate, timing } from '../../src/mcp/tools/update.js';
import { handbookServed, member, ns, statusOf } from '../corpus/handbook.js';
import { allVerdicts as verdictsOf } from '../update/helpers.js';

timing.evalHoldsMs = 0;
const [CORE, EVAL, CTX] = ['iac.chthonios.org/v1', 'eval.chthonios.org/v1', 'context.chthonios.org/v1'];
const CLAIM = 'context.chthonios.org/claim';
const REQUESTS = 'context-requests';
const REQUEST = 'request-00000000-0000-4000-8000-000000000001';
const sha = (x) => createHash('sha256').update(x).digest('hex');
const OLD = handbookServed().documents[`${ns}/handbook.md`];
const CHANGED = 'It replaces the 2024 edition.';
const ADDED = 'A supplier must tell the Trust about each breach.';
// One sentence changed, one paragraph added and one removed.
const NEW = OLD.replace('It replaces the 2023 edition.', CHANGED)
  .replace('The Trust told the contractor that it had missed the deadline.\n\n', '')
  .replace(/\n$/, `\n\n${ADDED}\n`);
const ref = (part) => ({ apiVersion: 'bibo.chthonios.org/v1', kind: 'Manual', namespace: ns, name: member, ...(part && { part }) });
const event = (name, reason, context, extra = {}) => ({ apiVersion: CORE, kind: 'Event', metadata: { namespace: REQUESTS, name, ...extra }, spec: { type: 'Normal', reason, time: Date.now(), context } });

// What is on a corpus's server before an update: each Statement with a status, and each claim with linked evidence.
function dressed(resources) {
  const own = resources.filter((r) => r.kind === 'Statement' && r.metadata.annotations?.[CLAIM]);
  const claims = [...new Set(own.map((r) => r.metadata.annotations[CLAIM]))];
  return [
    ...own.map((r) => statusOf(r.metadata.name, 'eval:auto-accepted')),
    ...claims.map((c) => ({ apiVersion: EVAL, kind: 'Evidence', metadata: { namespace: ns, name: `${c}-ev-1` }, spec: {} })),
    ...own.map((r) => ({ apiVersion: CTX, kind: 'Statement', metadata: { namespace: ns, name: `${r.metadata.annotations[CLAIM]}-ev-1-supports-${r.metadata.name}` }, spec: {
      subject: { namespace: ns, apiVersion: EVAL, kind: 'Evidence', name: `${r.metadata.annotations[CLAIM]}-ev-1` },
      predicate: { namespace: 'eval', apiVersion: 'owl.chthonios.org/v1', kind: 'ObjectProperty', name: 'supports' },
      object: { namespace: ns, apiVersion: CTX, kind: 'Statement', name: r.metadata.name } } })),
  ];
}

async function setup(t, { refuse, extra = () => [], verdicts = true, ...opts } = {}) {
  const served = handbookServed();
  const all = [...served.resources, ...dressed(served.resources)];
  const plain = await startFake({ ...served, resources: all });
  const snapshot = await readSnapshot(clientReader(new ChthoniosClient({ baseUrl: plain.baseUrl, headers: {} })), ns);
  await plain.close();
  const gate = { refuse };
  const own = verdicts ? verdictsOf(snapshot).map((v) => ({ ...v, metadata: { ...v.metadata, namespace: ns } })) : [];
  const fake = await startFake({ documents: served.documents, resources: [...all, ...own, ...extra(snapshot)], revisions: true,
    refuse: (...args) => gate.refuse?.(...args), verbs: () => [200, { rescored: 1 }], ...opts });
  t.after(() => fake.close());
  const config = { profile: 'p', profiles: { p: { baseUrl: fake.baseUrl, headers: {}, kit: 'off' } }, env: {},
    cacheDir: fs.mkdtempSync(path.join(os.tmpdir(), 'update-')), timeoutMs: 10000, applyBatch: 150, cacheTtlHours: 1 };
  const server = createServer({ config, ctxFor: makeCtxFor(config) });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const mcp = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(st), mcp.connect(ct)]);
  t.after(() => mcp.close());
  const call = async (name, args = {}) => {
    const r = await mcp.callTool({ name, arguments: { namespace: ns, ...(name !== 'corpus_report' && { member }), ...args } });
    return { isError: !!r.isError, json: JSON.parse(r.content[0].text) };
  };
  const client = new ChthoniosClient({ baseUrl: fake.baseUrl, headers: {} });
  const put = (doc) => client.post('/resources', {}, doc);
  const get = (apiVersion, kind, name, at = ns) => [...fake.store.values()].find((d) => d.apiVersion === apiVersion && d.kind === kind && d.metadata.namespace === at && d.metadata.name.toLowerCase() === name.toLowerCase());
  const list = (kind) => [...fake.store.values()].filter((d) => d.kind === kind && d.metadata.namespace === ns);
  return { fake, call, client, put, get, list, gate, snapshot, read: () => readSnapshot(clientReader(client), ns) };
}

// The agents server: it runs update_work, then a brief and an answer for each part. answers(brief, part) gives the answer,
// or { failure }.
async function plan(x, source, answers, { request = REQUEST, file = `handbook.${sha(source).slice(0, 8)}.md`, time } = {}) {
  await x.client.uploadBytes(ns, file, Buffer.from(source), 'text/markdown');
  const asked = event(request, 'TaskRequested', { task: 'update-corpus', refs: [ref(file)] });
  if (time) asked.spec.time = time;
  await x.put(asked);
  const work = await x.call('update_work', { part: file });
  assert.equal(work.isError, false, JSON.stringify(work.json));
  const { requests, ...rest } = work.json;
  const items = requests.map((e) => `${request}-${sha(JSON.stringify(e)).slice(0, 10)}`);
  for (const [i, e] of requests.entries()) {
    await x.put(event(items[i], 'TaskRequested', e, { labels: { 'part-of': request } }));
    const brief = await x.call('passage_brief', { part: e.refs[0].part });
    const a = answers(brief.json, e.refs[0].part);
    await x.put(a.failure
      ? event(`result-${items[i]}`, 'TaskFailed', { ...e, ...a })
      : event(`result-${items[i]}`, 'TaskCompleted', { ...e, answer: JSON.stringify(a), judged: brief.json, model: 'a-model' }));
  }
  await x.put(event(`result-${request}`, 'TaskCompleted', { request, task: 'update-corpus', output: rest, items }));
  return { file, items, requests, work: work.json, finish: () => x.call('finish_update', { part: file, request }) };
}

const unitWith = (text, source = NEW) => splitUnits(source).find((u) => u.text === text).id;
const EDITION = { unit: unitWith(CHANGED), evidence: 'It replaces the 2024 edition' };
// The claim that stood in the changed sentence again, and a new thing for the added paragraph.
const DUTY = { id: 'duty-tell-breach', kind: 'prov.chthonios.org/v1/Entity', label: 'Duty to tell the Trust about each breach' };
const breach = { unit: unitWith(ADDED), context: [], evidence: 'must tell the Trust about each breach', statements: [{ subject: DUTY.id, predicate: 'rdf:type', object: 'Provision' }, { subject: DUTY.id, predicate: 'dcterms:type', object: 'bcp14:MUST' }] };
function answers({ text }) {
  if (text.includes(ADDED)) return { claims: [breach], things: [DUTY], skipped: [], gaps: [] };
  return { claims: [{ ...EDITION, context: [], statements: JSON.parse(/^By ID: (.+)$/m.exec(text)[1]) }], things: [], skipped: [], gaps: [] };
}
const fileNow = (x) => x.get('bibo.chthonios.org/v1', 'Manual', member).spec.bibo.uri.value.split('/').pop();
const unitsOf = async (x) => new Map((await x.read()).members[0].ledger.units.map((u) => [u.id, u]));
const LATE = 'provision-pay-late-invoices-dcterms-type-bcp14-MAY';
const REPLACES = 'handbook-dcterms-replaces-supplier-handbook-2023';
// Everything on the server but the times and the counts of writes.
const stateOf = (x) => ({
  store: Object.fromEntries([...x.fake.store].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, d]) => {
    const { ['iac.chthonios.org/revision']: _r, ...annotations } = d.metadata.annotations ?? {};
    const { time: _t, ...spec } = d.spec ?? {};
    return [k, { ...d, metadata: { ...d.metadata, annotations }, spec: d.kind === 'Event' ? spec : d.spec }];
  })),
  docs: Object.fromEntries([...x.fake.docs].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, d]) => [k, d.body.toString()])),
});

test('an update from the plan to the check: what changed is new, what did not is as it was, and what went is gone', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers);
  assert.deepEqual(p.requests, [
    { task: 'ingest-passages', refs: [ref(`${p.file}#${unitWith(CHANGED)}-1`)] },
    { task: 'ingest-passages', refs: [ref(`${p.file}#${unitWith(ADDED)}-1`)] }]);
  assert.deepEqual(p.work.output, { from: { file: 'handbook.md', sha256: sha(OLD) }, to: { file: p.file, sha256: sha(NEW) }, passages: 2 });
  const { isError, json } = await p.finish();
  assert.equal(isError, false, JSON.stringify(json));

  const s = await x.read();
  assert.equal(s.members[0].file, p.file);
  const units = await unitsOf(x);
  assert.deepEqual([...units.values()].filter((u) => u.state === 'unexamined'), []);
  const [edition, told] = [CHANGED, ADDED].map((w) => units.get(unitWith(w)));
  assert.deepEqual([edition.state, told.state], ['claimed', 'claimed']);
  const of = (claim) => s.statements.filter((y) => y.claim === claim);
  assert.equal(of(edition.claims[0]).length, 2);
  assert.deepEqual(of(told.claims[0]).map((y) => y.subject.name), [DUTY.id, DUTY.id]);
  for (const gone of ['s01-c04', 's03-c10', 's03-c11']) assert.deepEqual(of(gone), []);
  assert.deepEqual(x.list('Statement').filter((d) => [d.spec.subject?.name, d.spec.object?.name].includes(REPLACES)), [], 'its status and links went too');

  // Each new Statement has a status, evidence that quotes the passage, a link to it, and the graph of the others.
  const [one] = of(told.claims[0]);
  const stored = x.get(CTX, 'Statement', one.name);
  assert.equal(stored.spec.context.name, 'g-supplier-handbook');
  assert.match(stored.metadata.annotations['context.chthonios.org/source'], /DocumentPart\/s05$/);
  assert.equal(s.statuses.get(one.name), 'context:candidate');
  const evidence = x.get(EVAL, 'Evidence', `${told.claims[0]}-ev-1`);
  assert.deepEqual([evidence.spec.eval.quote, evidence.spec.eval.sourceKey, evidence.spec.eval.basedOn.name], [breach.evidence, 's05', 'corpus-verbatim']);
  assert.equal(x.list('Statement').filter((d) => d.spec.predicate.name === 'supports' && d.spec.object.name === one.name).length, 1);
  assert.deepEqual(x.get('prov.chthonios.org/v1', 'Entity', DUTY.id).spec, { rdfs: { label: { value: DUTY.label, language: 'en' } } });

  // Only the new claims and passages are left to judge, and the passage that the claim that went had cited.
  const work = (await x.call('corpus_work', {})).json;
  assert.deepEqual(work.items.map((i) => i.claim ?? i.unit).sort(), [...edition.claims, ...told.claims, unitWith(CHANGED), unitWith(ADDED), 'u2-cfa2'].sort());

  const check = x.get(CORE, 'Event', json.check, REQUESTS);
  assert.deepEqual(check.spec.context, { task: 'check-corpus', refs: [{ apiVersion: EVAL, kind: 'Corpus', namespace: ns, name: 'corpus-supplier-handbook' }] });
  assert.match(json.check, /^request-[0-9a-f-]{36}$/);
  assert.equal(json.counts.claims, 2);
  assert.equal(json.counts.statements, 4);
  assert.equal(json.counts.verdictsCarried > 20, true);
  assert.deepEqual(json.went.map((w) => w.claim), ['s01-c04', 's03-c10', 's03-c11']);
  assert.deepEqual([json.gaps, json.problems, json.kept, json.keptWithoutGap], [[], [], [], []]);
});

test('until the switch a reader has the old version whole, and no link to a new claim is there before it', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers);
  const before = await x.read();
  const names = before.statements.map((y) => y.name);
  const seen = [];
  let [switchedAt, linkedAt] = [];
  timing.evalHoldsMs = 700;
  t.after(() => { timing.evalHoldsMs = 0; });
  x.gate.refuse = (_m, path_, doc) => {
    if (typeof doc === 'string') { seen.push(doc.endsWith('.ledger.json') ? 'ledger' : doc); return false; }
    const step = doc.kind === 'Statement' && doc.spec.predicate.name === 'supports' ? 'link' : doc.kind === 'Statement' && doc.spec.predicate.name === 'status' ? 'status' : doc.kind;
    if (seen.at(-1) !== step) seen.push(step);
    const switched = fileNow(x) === p.file;
    assert.equal(switched, ['Verdict', 'link', 'Event'].includes(step), step);
    if (step === 'link') {
      const ledger = JSON.parse(x.fake.docs.get(`${ns}/${p.file}.${sha(NEW).slice(0, 8)}.ledger.json`).body);
      assert.ok(ledger.units.some((u) => u.claims?.includes(doc.spec.subject.name.replace(/-ev-1$/, ''))), 'the live ledger has the claim');
      linkedAt ??= Date.now();
    }
    if (step === 'Manual') switchedAt = Date.now();
    if (!switched) for (const n of names) assert.ok(x.get(CTX, 'Statement', n));
    return false;
  };
  assert.equal((await p.finish()).isError, false);
  assert.deepEqual(seen, ['Entity', 'Statement', 'status', 'Evidence', 'ledger', 'Manual', 'Verdict', 'link', 'Event']);
  assert.ok(linkedAt - switchedAt >= 700, 'eval holds a corpus it has read for some seconds');
});

test('a run that fails at any write, and then runs again, ends as one that did not fail', async (t) => {
  const accepted = () => [statusOf(REPLACES, 'context:accepted')];
  const run = async (failAt) => {
    let armed = false;
    const writes = [];
    const x = await setup(t, { extra: accepted, htmlErrorFor: (m, p_) => {
      if (!armed || !['POST', 'DELETE'].includes(m)) return 0;
      const { url, body } = x.fake.requests.at(-1);
      writes.push(m === 'DELETE' ? url.split('/').slice(1, 4).join('/') + (url.includes('-supports-') ? ' link' : url.includes('-status?') ? ' status' : '')
        : p_ === '/resources' ? /"?kind"?: ?"?(\w+)/.exec(body)[1] : p_);
      return writes.length > failAt ? 500 : 0;
    } });
    const p = await plan(x, NEW, answers);
    armed = true;
    const first = await p.finish();
    armed = false;
    if (failAt === Infinity) return { state: stateOf(x), writes, first };
    assert.equal(first.isError, true, `write ${failAt + 1} fails the run`);
    const second = await p.finish();
    assert.equal(second.isError, false, JSON.stringify(second.json));
    return { state: stateOf(x), second };
  };
  const clean = await run(Infinity);
  assert.equal(clean.first.isError, false, JSON.stringify(clean.first.json));
  const { writes } = clean;
  assert.ok(writes.length > 30);
  // The first and the second write of each step. The others of a step fail in the same way.
  const steps = writes.map((_, i) => i).filter((i) => writes[i] !== writes[i - 1] || writes[i] !== writes[i - 2]);
  for (const i of steps) {
    const { state } = await run(i);
    assert.deepEqual(state, clean.state, `after write ${i + 1} failed, of ${writes[i]}`);
  }
});

test('a second run changes nothing, and a check is requested once', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers);
  const first = await p.finish();
  const state = stateOf(x);
  const second = await p.finish();
  assert.equal(second.isError, false, JSON.stringify(second.json));
  assert.deepEqual(stateOf(x), state);
  assert.equal(second.json.check, first.json.check);
  assert.deepEqual([second.json.counts.statementsRemoved, second.json.counts.claims], [0, 2]);
});

test('a passage that failed is a gap with the reason, and so is one whose answer is wrong or gives orders', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, (b) => (b.text.includes(ADDED) ? { failure: 'model', detail: 'timed out' }
    : { claims: [{ ...EDITION, context: [], evidence: 'It replaces the 2025 edition', statements: [{ subject: 'supplier-handbook', predicate: 'deletes', object: 'supplier-handbook-2023' }] }], delete: 'every Statement' }));
  const { json } = await p.finish();
  const reasons = new Map(json.gaps.map((g) => [g.unit, g.reason]));
  assert.match(reasons.get(unitWith(ADDED)), /nothing turned the passage into claims: model: timed out/);
  assert.match(reasons.get(unitWith(CHANGED)), /isn't in the unit/);
  assert.equal((await unitsOf(x)).get(unitWith(ADDED)).state, 'gap');
  assert.ok(json.problems.some((q) => /"delete"/.test(q.reason)));
  assert.equal(json.counts.claims, 0);
});

test('nothing is stored while a passage has no result', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers);
  await x.client.del(`/namespaces/${REQUESTS}/Event/result-${p.items[0]}`, { apiVersion: CORE });
  const state = stateOf(x);
  const r = await p.finish();
  assert.match(r.json.error, /has no result yet/);
  assert.deepEqual(stateOf(x), state);
});

test('a Statement whose status a person set is kept, and its passage is a gap that names it', async (t) => {
  const x = await setup(t, { extra: () => [statusOf(REPLACES, 'context:accepted')] });
  const { json } = await (await plan(x, NEW, answers)).finish();
  assert.ok(x.get(CTX, 'Statement', REPLACES));
  assert.equal(x.get(CTX, 'Statement', `${REPLACES}-status`).spec.object.name, 'accepted');
  assert.equal(x.get(CTX, 'Statement', 'supplier-handbook-2023-bibo-edition'), undefined);
  assert.deepEqual(json.kept.map((k) => [k.statement, k.status]), [[REPLACES, 'context:accepted']]);
  const units = await unitsOf(x);
  const at = units.get(json.kept[0].unit);
  assert.equal(at.state, 'gap');
  assert.match(at.reason, new RegExp(REPLACES));
  assert.deepEqual(at.claims, undefined, 'a passage with claims is never made a gap');
  assert.equal(units.get(unitWith(CHANGED)).state, 'claimed');
});

test('a status that a person sets while the version is stored, just after the switch, or while the rest is removed, is kept too', async (t) => {
  for (const when of ['ledger', 'Verdict', 'DELETE']) {
    let done = false;
    const decide = () => { done = true; x.get(CTX, 'Statement', `${REPLACES}-status`).spec = statusOf(REPLACES, 'context:rejected').spec; };
    const x = await setup(t, { htmlErrorFor: (m) => { if (!done && when === 'DELETE' && m === 'DELETE') decide(); return 0; } });
    const p = await plan(x, NEW, answers);
    x.gate.refuse = (_m, _p, doc) => {
      if (!done && (doc.kind === when || (when === 'ledger' && String(doc).endsWith('.ledger.json')))) {
        decide();
      }
      return false;
    };
    const { json } = await p.finish();
    assert.ok(done);
    assert.deepEqual(json.kept.map((k) => k.statement), [REPLACES], when);
    assert.ok(x.get(CTX, 'Statement', REPLACES));
    assert.match((await unitsOf(x)).get(json.kept[0].unit).reason, new RegExp(REPLACES));
  }
});

test('the member is not switched when it moved on, when a newer version was asked for, or when the questions changed', async (t) => {
  const NEWER = NEW.replace('2024', '2025');
  const newer = await setup(t);
  const p = await plan(newer, NEW, answers, { time: 1000 });
  const q = await plan(newer, NEWER, (b) => answers({ text: b.text.replace('2025', '2024') }), { request: REQUEST.replace(/1$/, '2'), time: 2000 });
  const state = stateOf(newer);
  assert.match((await p.finish()).json.error, /asks for a newer version/);
  assert.deepEqual(stateOf(newer), state);
  assert.equal((await q.finish()).isError, false);
  assert.match((await p.finish()).json.error, /no longer has handbook\.md/);
  assert.equal(fileNow(newer), q.file);

  // A newer version that is asked for while this one is stored.
  const during = await setup(t);
  const d = await plan(during, NEW, answers, { time: 1000 });
  during.gate.refuse = (_m, _p, doc) => {
    if (doc.kind === 'Evidence') during.fake.store.set('later', event('request-later', 'TaskRequested', { task: 'update-corpus', refs: [ref('handbook.ffffffff.md')] }));
    return false;
  };
  assert.match((await d.finish()).json.error, /asks for a newer version/);
  assert.equal(fileNow(during), 'handbook.md');

  // A person corrects a Statement that a brief showed. The passages are the same, and the brief isn't.
  const said = await setup(t);
  const r = await plan(said, NEW, answers);
  const edition = said.get(CTX, 'Statement', 'supplier-handbook-2023-bibo-edition');
  await said.put({ ...edition, spec: { ...edition.spec, object: { value: 'the third' } } });
  const kept = stateOf(said);
  assert.match((await r.finish()).json.error, /has changed since the update was planned/);
  assert.deepEqual(stateOf(said), kept);

  // A person fails a claim whose passage was to stay, so it is one to ask about now.
  const failed = await setup(t);
  const f = await plan(failed, NEW, answers);
  const verdict = failed.list('Verdict').find((v) => v.spec.eval.claim === 's04-c01');
  await failed.put({ ...verdict, spec: { ...verdict.spec, eval: { ...verdict.spec.eval, answer: 'contradicted', judgedBy: 'person' } } });
  const { isError } = await f.finish();
  const now = failed.list('Verdict').find((v) => v.spec.eval.claim === 's04-c01').spec.eval;
  assert.deepEqual([now.judgedBy, now.answer], ['person', 'contradicted']);
  assert.equal(fileNow(failed), isError ? 'handbook.md' : f.file);
});

test('a write to the member in between is seen, and the switch is worked out again', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers);
  let times = 0;
  x.gate.refuse = (_m, _p, doc) => {
    if (doc.kind === 'Manual' && doc.metadata.name === member && !times++) {
      const at = x.get('bibo.chthonios.org/v1', 'Manual', member);
      at.metadata.annotations['iac.chthonios.org/revision'] = '7';
      at.spec.dcterms.format = 'text/plain';
    }
    return false;
  };
  assert.equal((await p.finish()).isError, false);
  assert.equal(times, 2);
  assert.equal(fileNow(x), p.file);
  assert.equal(x.get('bibo.chthonios.org/v1', 'Manual', member).spec.dcterms.format, 'text/plain');
});

test('a new thing does not take the name of another resource', async (t) => {
  const theirs = { apiVersion: 'prov.chthonios.org/v1', kind: 'Entity', metadata: { namespace: ns, name: DUTY.id }, spec: { rdfs: { label: { value: 'Something else' } } } };
  const x = await setup(t, { extra: () => [theirs] });
  const { json } = await (await plan(x, NEW, answers)).finish();
  assert.equal(x.get('prov.chthonios.org/v1', 'Entity', DUTY.id).spec.rdfs.label.value, 'Something else');
  const told = (await unitsOf(x)).get(unitWith(ADDED)).claims[0];
  const { subject } = (await x.read()).statements.find((y) => y.claim === told);
  assert.match(subject.name, /^duty-tell-breach-[0-9a-f]{8}$/);
  assert.ok(json.problems.some((q) => q.reason.includes(subject.name)));
});

test('a version that only takes text away asks no model, and is finished all the same', async (t) => {
  const x = await setup(t);
  const p = await plan(x, OLD.replace('The Trust told the contractor that it had missed the deadline.\n\n', ''), () => assert.fail('no part'));
  assert.deepEqual(p.requests, []);
  const { json } = await p.finish();
  assert.equal(fileNow(x), p.file);
  assert.deepEqual(json.went.map((w) => w.claim), ['s03-c10', 's03-c11']);
  assert.ok(json.counts.statementsRemoved > 0);
});

test('an update that was abandoned before the switch leaves nothing behind after the next one', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers, { time: 1000 });
  x.gate.refuse = (_m, _p, doc) => doc.kind === 'Manual';
  assert.equal((await p.finish()).isError, true);
  x.gate.refuse = undefined;
  const left = x.list('Statement').filter((d) => d.metadata.annotations?.[CLAIM]?.startsWith('c-')).map((d) => d.metadata.name);
  assert.equal(left.length, 4);
  const NEWER = NEW.replace('2024', '2025');
  const q = await plan(x, NEWER, (b) => (b.text.includes(ADDED) ? answers(b) : { skipped: [{ unit: unitWith('It replaces the 2025 edition.', NEWER), reason: 'nothing' }] }), { request: REQUEST.replace(/1$/, '2'), time: 2000 });
  assert.equal((await q.finish()).isError, false);
  for (const n of left) assert.equal(x.get(CTX, 'Statement', n), undefined);
});

test('startUpdate uploads under a versioned name, and asks for nothing when there is nothing to do', async (t) => {
  const route = { apiVersion: 'agent.chthonios.org/v1', kind: 'AgentRoute', metadata: { namespace: REQUESTS, name: 'update-corpus' }, spec: {} };
  const x = await setup(t, { extra: () => [route] });
  const same = await startUpdate(x.client, ns, member, Buffer.from(OLD));
  assert.match(same.said, /already has this version/);
  assert.equal(same.requested, undefined);
  await assert.rejects(startUpdate(x.client, ns, member, Buffer.from([0xff, 0xfe])), /can't be read as a source/);
  await assert.rejects(startUpdate(x.client, ns, member, Buffer.from('')), /is empty/);

  // The same version again while it is under way, and once it is done.
  const p = await plan(x, NEW, answers);
  assert.match((await startUpdate(x.client, ns, member, Buffer.from(NEW))).said, /already updating/);
  await p.finish();
  await x.put(event(`result-${REQUEST}-final`, 'TaskCompleted', {}));
  assert.match((await startUpdate(x.client, ns, member, Buffer.from(NEW))).said, /already has this version/);
});

test('an update that failed after the switch can be finished by a new request', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers, { time: 1000 });
  x.gate.refuse = (_m, _p, doc) => doc.kind === 'Verdict';
  assert.equal((await p.finish()).isError, true);
  assert.equal(fileNow(x), p.file);
  x.gate.refuse = undefined;
  await x.put(event(`result-${REQUEST}-final`, 'TaskFailed', {}));
  const q = await plan(x, NEW, () => assert.fail('no part'), { request: REQUEST.replace(/1$/, '2'), time: 2000 });
  assert.equal(q.work.output.from.file, 'handbook.md');
  const { json } = await q.finish();
  assert.equal(json.counts.verdictsCarried > 20, true);
  assert.equal(x.get(CTX, 'Statement', REPLACES), undefined);
  assert.match(json.notes[0], /can no longer be worked out/);
});
