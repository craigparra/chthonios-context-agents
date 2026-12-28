import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { startFake } from './fake-server.js';
import { createServer, makeCtxFor } from '../../src/mcp/server.js';
import { ChthoniosError, Client as ChthoniosClient } from '../../src/mcp/client.js';
import { clientReader, readSnapshot } from '../../src/checks/snapshot.js';
import { corpusWorkspace, readStored } from '../../src/checks/workspace.js';
import { verdictName } from '../../src/checks/work.js';
import { writeClaim, writeUnit } from '../../src/checks/write.js';
import { splitUnits } from '../../src/ledger/units.js';
import { RETRY, startUpdate } from '../../src/mcp/tools/update.js';
import { handbookServed, member, ns, statusOf } from '../corpus/handbook.js';
import YAML from 'yaml';
import { account } from '../../src/ledger/ledger.js';
import { PACK } from '../../src/update/views.js';
import { allVerdicts as verdictsOf } from '../update/helpers.js';

const [CORE, EVAL, CTX] = ['iac.chthonios.org/v1', 'eval.chthonios.org/v1', 'context.chthonios.org/v1'];
const CLAIM = 'context.chthonios.org/claim';
const REQUESTS = 'context-requests';
const REQUEST = 'request-00000000-0000-4000-8000-000000000001';
RETRY.waits.fill(0);
const sha = (x) => createHash('sha256').update(x).digest('hex');
const OLD = handbookServed().documents[`${ns}/handbook.md`];
const CHANGED = 'It replaces the 2024 edition.';
const ADDED = 'A supplier must tell the Trust about each breach.';
const FIRST = 'Read this first.';
const SCOPE = 'This handbook applies to every supplier of the Harbour Water Trust (the Trust).';
// One sentence changed, one paragraph removed, and two added: the one at the top moves every unit's ID.
const NEW = OLD.replace('\n\n', `\n\n${FIRST}\n\n`).replace('It replaces the 2023 edition.', CHANGED)
  .replace('The Trust told the contractor that it had missed the deadline.\n\n', '')
  .replace(/\n$/, `\n\n${ADDED}\n`);
const ref = (part) => ({ apiVersion: 'bibo.chthonios.org/v1', kind: 'Manual', namespace: ns, name: member, ...(part && { part }) });
const event = (name, reason, context, extra = {}) => ({ apiVersion: CORE, kind: 'Event', metadata: { namespace: REQUESTS, name, ...extra }, spec: { type: 'Normal', reason, time: Date.now(), context } });

// The handbook's server, with what else a corpus's namespace can hold: a second member whose claim has an ID that the
// handbook has too, and Statements that no ledger holds.
const OTHER = 'Another source says a thing.\n';
function served() {
  const h = handbookServed();
  const at = `${ns}/handbook.md.${sha(OLD).slice(0, 8)}.ledger.json`;
  const manual = h.resources.find((r) => r.kind === 'Manual' && r.metadata.name === member);
  const corpus = h.resources.find((r) => r.kind === 'Corpus');
  const statement = h.resources.find((r) => r.metadata.name === 'handbook-dcterms-replaces-supplier-handbook-2023');
  const like = (name, annotations) => ({ ...statement, metadata: { namespace: ns, name, annotations } });
  const source = 'context.chthonios.org/source';
  const units = splitUnits(OTHER).map(({ text: _t, ...u }) => ({ ...u, state: 'claimed', claims: ['s01-c04'] }));
  return {
    documents: { ...h.documents, [`${ns}/other.md`]: OTHER,
      [`${ns}/other.md.${sha(OTHER).slice(0, 8)}.ledger.json`]: JSON.stringify({ ...JSON.parse(h.documents[at]), source: { name: 'other.md', sha256: sha(OTHER) }, units }) },
    resources: [...h.resources.filter((r) => r !== corpus),
      { ...corpus, spec: { ...corpus.spec, dcterms: { ...corpus.spec.dcterms, hasPart: [corpus.spec.dcterms.hasPart, { ...corpus.spec.dcterms.hasPart, name: 'other' }] } } },
      { ...manual, metadata: { namespace: ns, name: 'other' }, spec: { ...manual.spec, bibo: { uri: { value: `/iac/documents/${ns}/other.md`, datatype: 'xsd:anyURI' } } } },
      like('other-says', { [CLAIM]: 's01-c04', [source]: `bibo.chthonios.org/v1/${ns}/Manual/other` }),
      like('of-no-claim', {}),
      like('of-no-ledger', { [CLAIM]: 'by-hand', [source]: `bibo.chthonios.org/v1/${ns}/Manual/${member}` })],
  };
}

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

async function setup(t, { refuse, extra = () => [], verdicts = true, base = served(), ...opts } = {}) {
  const all = [...base.resources, ...dressed(base.resources)];
  const plain = await startFake({ ...base, resources: all });
  const snapshot = await readSnapshot(clientReader(new ChthoniosClient({ baseUrl: plain.baseUrl, headers: {} })), ns);
  await plain.close();
  const gate = { refuse };
  const own = verdicts ? verdictsOf(snapshot).map((v) => ({ ...v, metadata: { ...v.metadata, namespace: ns } })) : [];
  const fake = await startFake({ documents: base.documents, resources: [...all, ...own, ...extra(snapshot)], revisions: true,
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
    const r = await mcp.callTool({ name, arguments: { namespace: ns, ...(!['corpus_report', 'keep_report'].includes(name) && { member }), ...args } });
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
const asks = (text, words) => text.split('\n').some((l) => l.startsWith('Unit ') && l.endsWith(`: ${words}`)); // and not as context
function answers({ text }) {
  if (asks(text, FIRST)) return { skipped: [{ unit: unitWith(FIRST), reason: 'says nothing' }] };
  if (asks(text, ADDED)) return { claims: [breach], things: [DUTY], skipped: [], gaps: [] };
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
    { task: 'ingest-passages', refs: [ref(`${p.file}#${unitWith(FIRST)}-1`)] },
    { task: 'ingest-passages', refs: [ref(`${p.file}#${unitWith(CHANGED)}-1`)] },
    { task: 'ingest-passages', refs: [ref(`${p.file}#${unitWith(ADDED)}-1`)] }]);
  assert.deepEqual(p.work.output, { from: { file: 'handbook.md', sha256: sha(OLD) }, to: { file: p.file, sha256: sha(NEW) }, passages: 3 });
  const { isError, json } = await p.finish();
  assert.equal(isError, false, JSON.stringify(json));

  const s = await x.read();
  assert.equal(s.members[0].file, p.file);
  const units = await unitsOf(x);
  assert.deepEqual([...units.values()].filter((u) => u.state === 'unexamined'), []);
  const [edition, told] = [CHANGED, ADDED].map((w) => units.get(unitWith(w)));
  assert.deepEqual([edition.state, told.state], ['claimed', 'claimed']);
  const of = (claim) => s.statements.filter((y) => y.claim === claim && y.member === member);
  assert.equal(of(edition.claims[0]).length, 2);
  assert.deepEqual(of(told.claims[0]).map((y) => y.subject.name), [DUTY.id, DUTY.id]);
  for (const gone of ['s01-c04', 's03-c10', 's03-c11']) assert.deepEqual(of(gone), []);
  assert.deepEqual(x.list('Statement').filter((d) => [d.spec.subject?.name, d.spec.object?.name].includes(REPLACES)), [], 'its status and links went too');

  // What isn't of this member's claims is as it was, even with the ID of one that went.
  for (const n of ['other-says', 'of-no-claim', 'of-no-ledger']) {
    assert.ok(x.get(CTX, 'Statement', n), n);
    if (n !== 'of-no-claim') assert.ok(x.get(CTX, 'Statement', `${n}-status`), n);
  }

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
  assert.deepEqual(work.items.filter((i) => i.member === member).map((i) => i.claim ?? i.unit).sort(), [...edition.claims, ...told.claims, unitWith(CHANGED), unitWith(ADDED), unitWith(SCOPE)].sort());

  const check = x.get(CORE, 'Event', json.check, REQUESTS);
  assert.deepEqual(check.spec.context, { task: 'check-corpus', refs: [{ apiVersion: EVAL, kind: 'Corpus', namespace: ns, name: 'corpus-supplier-handbook' }] });
  assert.match(json.check, /^request-[0-9a-f-]{36}$/);
  assert.equal(json.counts.claims, 2);
  assert.equal(json.counts.statements, 4);
  assert.equal(json.counts.verdictsCarried > 20, true);
  assert.deepEqual(json.went.map((w) => w.claim), ['s01-c04', 's03-c10', 's03-c11']);
  assert.deepEqual([json.gaps, json.problems, json.kept, json.keptWithoutGap], [[], [], [], []]);
  // The claim that went cited what "It" is, so code cites it for the new one, which doesn't.
  assert.equal(json.counts.citationsAdded, 1);
});

test('until the switch a reader has the old version whole, and no link to a new claim is there before it', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers);
  const before = await x.read();
  const names = before.statements.map((y) => y.name);
  const went = before.statements.filter((y) => y.member === member && ['s01-c04', 's03-c10', 's03-c11'].includes(y.claim)).map((y) => y.name);
  const seen = [];
  x.gate.refuse = (_m, path_, doc) => {
    if (typeof doc === 'string') { seen.push(doc.endsWith('.ledger.json') ? 'ledger' : doc); return false; }
    const step = doc.kind === 'Statement' && doc.spec.predicate.name === 'supports' ? 'link' : doc.kind === 'Statement' && doc.spec.predicate.name === 'status' ? 'status' : doc.kind;
    if (seen.at(-1) !== step) seen.push(step);
    const switched = fileNow(x) === p.file;
    assert.equal(switched, ['Verdict', 'link', 'Event'].includes(step), step);
    if (step === 'link') {
      const ledger = JSON.parse(x.fake.docs.get(`${ns}/${p.file}.${sha(NEW).slice(0, 8)}.ledger.json`).body);
      assert.ok(ledger.units.some((u) => u.claims?.includes(doc.spec.subject.name.replace(/-ev-1$/, ''))), 'the live ledger has the claim');
    }
    // Once it has switched, nothing of what went has a status or evidence, and it is still there itself.
    if (['Verdict', 'link'].includes(step)) {
      for (const n of went) assert.deepEqual([x.get(CTX, 'Statement', n) !== undefined, x.list('Statement').filter((d) => [d.spec.subject?.name, d.spec.object?.name].includes(n))], [true, []]);
    }
    if (!switched) for (const n of names) assert.ok(x.get(CTX, 'Statement', n));
    return false;
  };
  assert.equal((await p.finish()).isError, false);
  assert.deepEqual(seen, ['Entity', 'Statement', 'status', 'Evidence', 'ledger', 'Manual', 'Verdict', 'link', 'Event']);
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
  const p = await plan(x, NEW, (b) => (asks(b.text, ADDED) ? { failure: 'model', detail: 'timed out' }
    : asks(b.text, FIRST) ? answers(b) : { claims: [{ ...EDITION, context: [], evidence: 'It replaces the 2025 edition', statements: [{ subject: 'supplier-handbook', predicate: 'deletes', object: 'supplier-handbook-2023' }] }], delete: 'every Statement' }));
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
  assert.equal(x.list('Statement').filter((d) => isLink(d) && d.spec.object.name === REPLACES).length, 1, 'with its evidence');
  const units = await unitsOf(x);
  const at = units.get(json.kept[0].unit);
  assert.equal(at.state, 'gap');
  assert.match(at.reason, new RegExp(REPLACES));
  assert.deepEqual(at.claims, undefined, 'a passage with claims is never made a gap');
  assert.equal(units.get(unitWith(CHANGED)).state, 'claimed');
});

test('a status that a person sets while the version is stored, just after the switch, or while the rest is removed, is kept too', async (t) => {
  const deletes = { link: `-supports-${REPLACES}`, late: '/Verdict/' }; // while its links go, and just before the Statements do
  for (const when of ['ledger', 'Verdict', 'link', 'late']) {
    let done = false;
    const decide = () => { done = true; meanwhile(x, statusOf(REPLACES, 'context:rejected')); };
    const x = await setup(t, { htmlErrorFor: (m, at) => { if (!done && m === 'DELETE' && deletes[when] && at.includes(deletes[when])) decide(); return 0; } });
    const p = await plan(x, NEW, answers);
    x.gate.refuse = (_m, _p, doc) => {
      if (!done && (doc.kind === when || (when === 'ledger' && String(doc).endsWith('.ledger.json')))) {
        decide();
      }
      return false;
    };
    const { json } = await p.finish();
    assert.ok(done);
    assert.equal(json.error, undefined, when);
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
  const q = await plan(x, NEWER, (b) => (asks(b.text, ADDED) || asks(b.text, FIRST) ? answers(b) : { skipped: [{ unit: unitWith('It replaces the 2025 edition.', NEWER), reason: 'nothing' }] }), { request: REQUEST.replace(/1$/, '2'), time: 2000 });
  assert.equal((await q.finish()).isError, false);
  for (const n of left) assert.equal(x.get(CTX, 'Statement', n), undefined);
});

test('startUpdate uploads under a versioned name, and asks for nothing when there is nothing to do', async (t) => {
  const x = await setup(t, { extra: () => [route] });
  const same = await startUpdate(x.client, ns, member, Buffer.from(OLD));
  assert.match(same.said, /already has this version/);
  assert.equal(same.requested, undefined);
  await assert.rejects(startUpdate(x.client, ns, member, Buffer.from([0xff, 0xfe])), /can't be read as a source/);
  await assert.rejects(startUpdate(x.client, ns, member, Buffer.from('')), /is empty/);

  // The same version again while it is under way, and once it is done.
  const p = await plan(x, NEW, answers);
  assert.match((await startUpdate(x.client, ns, member, Buffer.from(NEW))).said, /finish_update/);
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

const SECOND = REQUEST.replace(/1$/, '2');
const LAST = 'The last line is new.';
const NEXT = NEW.replace(/\n$/, `\n\n${LAST}\n`);
const skipLast = () => ({ skipped: [{ unit: unitWith(LAST, NEXT), reason: 'says nothing' }] });
const byPerson = (v, answer, words) => ({ ...v, spec: { ...v.spec, rdfs: { comment: { value: words, language: 'en' } }, eval: { ...v.spec.eval, answer, judgedBy: 'person' } } });
const verdictOf = (x, k, id) => x.list('Verdict').find((v) => v.spec.eval[k] === id && v.metadata.name.includes(`-${member}-`));
// Writes as another client would, in between two of the tool's own writes.
const meanwhile = (x, doc) => {
  // One that has gone gets the key it had, as the fake makes it.
  const [other, { metadata: { name } }] = [...x.fake.store].find(([, d]) => d.kind === doc.kind && d.metadata.namespace === doc.metadata.namespace);
  const k = other.slice(0, other.length - name.length) + doc.metadata.name.toLowerCase();
  const old = x.fake.store.get(k);
  const at = 'iac.chthonios.org/revision';
  x.fake.store.set(k, { ...doc, metadata: { ...doc.metadata, annotations: { ...doc.metadata.annotations, [at]: String(Number(old?.metadata.annotations?.[at] ?? 0) + 1) } } });
};
// Acts within a round, once it has looked for newer requests and before it writes. ready: whether it is the round meant.
const withinRound = (ready, act) => {
  let looked = false;
  let left = 1;
  return { done: () => assert.equal(left, 0, 'it happened'), see: (m, at) => {
    if (!left || m !== 'GET' || !ready()) return 0;
    if (at.endsWith('/Event')) looked = true;
    if (looked && at.endsWith('/Evidence')) { left = 0; act(); }
    return 0;
  } };
};
const once = (x, when, act) => {
  let left = 1;
  x.gate.refuse = (_m, _p, doc) => { if (left && when(doc)) { left = 0; act(doc); } return false; };
  return () => assert.equal(left, 0, 'it happened');
};
const isLink = (doc) => doc.spec?.predicate?.name === 'supports';
const isVerdict = (doc) => doc.kind === 'Verdict';

test("a person's Verdict that is written while others are carried over is the one that stays", async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers);
  const did = once(x, isVerdict, () => meanwhile(x, byPerson(verdictOf(x, 'claim', 's04-c01'), 'contradicted', 'It is two hours.')));
  assert.equal((await p.finish()).isError, false);
  did();
  const { eval: e, rdfs } = verdictOf(x, 'claim', 's04-c01').spec;
  assert.deepEqual([e.judgedBy, e.answer, rdfs.comment.value, e.sourceDigest], ['person', 'contradicted', 'It is two hours.', sha(NEW)]);
  // And in the moment between the last look at it and the write.
  const y = await setup(t);
  const q = await plan(y, NEW, answers);
  const too = once(y, (doc) => isVerdict(doc) && doc.spec.eval.claim === 's04-c01', () => meanwhile(y, byPerson(verdictOf(y, 'claim', 's04-c01'), 'contradicted', 'It is two hours.')));
  assert.equal((await q.finish()).isError, false);
  too();
  assert.equal(verdictOf(y, 'claim', 's04-c01').spec.eval.judgedBy, 'person');
});

test("a person's Verdict on the new version is not replaced by a rerun", async (t) => {
  const unitsBefore = new Set(splitUnits(OLD).map((u) => u.id));
  const x = await setup(t);
  const p = await plan(x, NEW, answers);
  x.gate.refuse = (_m, _p, doc) => isVerdict(doc);
  assert.equal((await p.finish()).isError, true);
  x.gate.refuse = undefined;
  // A unit whose Verdict is to be carried, from under its old ID.
  const clean = await setup(t);
  await (await plan(clean, NEW, answers)).finish();
  const { unit } = clean.list('Verdict').map((v) => v.spec.eval).find((e) => e.unit && e.sourceDigest === sha(NEW) && !unitsBefore.has(e.unit));
  const w = (await x.call('write_unit', { unit })).json;
  const name = `complete-${member}-${unit}`;
  await x.put({ apiVersion: EVAL, kind: 'Verdict', metadata: { namespace: ns, name }, spec: { rdfs: { comment: { value: 'It lacks the date.' } }, eval: { question: 'complete', unit, sourceDigest: w.sourceDigest, revisions: JSON.stringify(w.statements), judgedText: w.text, answer: 'incomplete', judgedBy: 'person' } } });
  assert.equal((await p.finish()).isError, false);
  assert.deepEqual([x.get(EVAL, 'Verdict', name).spec.eval.judgedBy, x.get(EVAL, 'Verdict', name).spec.rdfs.comment.value], ['person', 'It lacks the date.']);
});

test("what a person says of a claim that goes is kept, even when they say it while the version is stored", async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers);
  const did = once(x, isLink, () => meanwhile(x, byPerson(verdictOf(x, 'claim', 's03-c10'), 'contradicted', 'The deadline was met.')));
  const { json } = await p.finish();
  did();
  const kept = [...json.gaps.map((g) => g.reason), ...json.keptWithoutGap.map((k) => k.words)];
  assert.ok(kept.some((w) => w.includes('The deadline was met.')), JSON.stringify(kept));
  assert.ok([...(await unitsOf(x)).values()].some((u) => u.reason?.includes('The deadline was met.')));
});

// Everything but the events, because an update that is finished by the next one asks for no check of its own.
const corpusIn = (x) => { const { store, docs } = stateOf(x); return { docs, store: Object.fromEntries(Object.entries(store).filter(([, d]) => d.kind !== 'Event')) }; };

test('an update that stops at any write after the switch is finished by the next one, which loses nothing', async (t) => {
  const people = (s) => [
    statusOf(REPLACES, 'context:accepted'),
    ...verdictsOf(s).filter((v) => ['s04-c01', 's02-c01'].includes(v.spec.eval.claim))
      .map((v) => byPerson({ ...v, metadata: { ...v.metadata, namespace: ns } }, v.spec.eval.claim === 's04-c01' ? 'entailed' : 'contradicted', `A person on ${v.spec.eval.claim}.`)),
  ];
  const run = async (failAt) => {
    const writes = [];
    let armed = false;
    const x = await setup(t, { extra: people, htmlErrorFor: (m) => {
      if (!armed || !['POST', 'DELETE'].includes(m)) return 0;
      const { url, body } = x.fake.requests.at(-1);
      writes.push(m === 'DELETE' ? `delete ${/Verdict/.test(url) ? 'Verdict' : /-supports-/.test(url) ? 'link' : /-status\?/.test(url) ? 'status' : 'Statement'}` : /"?kind"?: ?"?(\w+)/.exec(body)?.[1] ?? 'document');
      return writes.length > failAt ? 500 : 0;
    } });
    const p = await plan(x, NEW, (b) => (b.text.includes('A person on s02-c01.') ? { gaps: [{ unit: /^Unit (\S+),/m.exec(b.text)[1], reason: 'a person is right' }] } : answers(b)), { time: 1000 });
    armed = true;
    const first = await p.finish();
    armed = false;
    assert.equal(first.isError, failAt !== Infinity, JSON.stringify(first.json));
    if (fileNow(x) !== p.file) return { writes };
    await x.put(event(`result-${REQUEST}-final`, first.isError ? 'TaskFailed' : 'TaskCompleted', {}));
    const q = await plan(x, NEXT, skipLast, { request: SECOND, time: 2000 });
    assert.equal(q.requests.length, 1);
    const second = await q.finish();
    assert.equal(second.isError, false, JSON.stringify(second.json));
    return { writes, state: corpusIn(x), x };
  };
  const clean = await run(Infinity);
  const { writes } = clean;
  const at = writes.indexOf('Manual') + 1;
  const steps = writes.map((_, i) => i).filter((i) => i >= at && (writes[i] !== writes[i - 1] || writes[i] !== writes[i - 2]));
  assert.ok(steps.length >= 8, writes.join());
  for (const i of steps) assert.deepEqual((await run(i)).state, clean.state, `stopped at write ${i + 1}, ${writes[i]}`);
  for (const c of [...(await unitsOf(clean.x)).values()].flatMap((u) => u.claims ?? []).filter((c) => c.startsWith('c-'))) {
    assert.equal(clean.x.list('Statement').filter((d) => isLink(d) && d.spec.subject.name === `${c}-ev-1`).length, 2);
  }
});

test('an update that cannot be finished blocks the next one, which names it', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers, { time: 1000 });
  x.gate.refuse = (_m, _p, doc) => isVerdict(doc);
  await p.finish();
  await x.client.uploadBytes(ns, `handbook.${sha(NEXT).slice(0, 8)}.md`, Buffer.from(NEXT), 'text/markdown');
  const work = await x.call('update_work', { part: `handbook.${sha(NEXT).slice(0, 8)}.md` });
  assert.match(work.json.error, new RegExp(`${REQUEST}, which gave supplier-handbook its present version .* can't be: .*Verdict`));
  // One that was planned before the stop was seen.
  x.gate.refuse = undefined;
  const q = await plan(x, NEXT, skipLast, { request: SECOND, time: 2000 });
  delete x.get(CORE, 'Event', `result-${SECOND}`, REQUESTS).spec.context.output.output.finished;
  for (const v of x.list('Verdict')) if (v.spec.eval.sourceDigest === sha(NEW) && v.spec.eval.claim === 's04-c01') meanwhile(x, { ...v, spec: { ...v.spec, eval: { ...v.spec.eval, sourceDigest: sha(OLD) } } });
  for (const d of x.list('Statement').filter((y) => isLink(y) && /^c-/.test(y.spec.subject.name))) await x.client.del(`/namespaces/${ns}/Statement/${d.metadata.name}`, { apiVersion: CTX });
  assert.equal((await q.finish()).isError, false);
  assert.ok(x.list('Statement').some((d) => isLink(d) && /^c-/.test(d.spec.subject.name)), 'finish_update finishes it too');
  assert.equal(verdictOf(x, 'claim', 's04-c01').spec.eval.sourceDigest, sha(NEXT));
});

test('a member that is not in the corpus namespace is refused before anything is stored', async (t) => {
  const x = await setup(t);
  const m = x.get('bibo.chthonios.org/v1', 'Manual', member);
  await x.put({ ...m, metadata: { namespace: 'library', name: member }, spec: { ...m.spec, bibo: { uri: { ...m.spec.bibo.uri, value: '/iac/documents/library/handbook.md' } } } });
  for (const [k, d] of [...x.fake.docs]) x.fake.docs.set(k.replace(ns, 'library'), d);
  const corpus = x.list('Corpus')[0];
  await x.put({ ...corpus, spec: { ...corpus.spec, dcterms: { ...corpus.spec.dcterms, hasPart: { ...corpus.spec.dcterms.hasPart[0], namespace: 'library' } } } });
  const state = stateOf(x);
  await assert.rejects(startUpdate(x.client, ns, member, Buffer.from(NEW)), /is in the namespace library/);
  assert.deepEqual(stateOf(x), state);
  await x.client.uploadBytes(ns, 'new.md', Buffer.from(NEW), 'text/markdown');
  assert.match((await x.call('update_work', { part: 'new.md' })).json.error, /is in the namespace library/);
});

test('the member is not switched to a source or a ledger that cannot be read', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers);
  const ledger = `${ns}/${p.file}.${sha(NEW).slice(0, 8)}.ledger.json`;
  let reads = 0;
  const get = x.fake.docs.get.bind(x.fake.docs);
  // The last look at it, after the round that found it stored.
  x.fake.docs.get = (k) => (k === ledger && ++reads > 3 ? undefined : get(k));
  const r = await p.finish();
  x.fake.docs.get = get;
  assert.match(r.json.error, /or its ledger can't be read/);
  assert.equal(fileNow(x), 'handbook.md');
});

test('two runs at once both end well, and ask for one check', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers);
  const both = await Promise.all([p.finish(), p.finish()]);
  assert.deepEqual(both.map((r) => r.json.error), [undefined, undefined]);
  assert.equal(both[0].json.check, both[1].json.check);
  const y = await setup(t);
  await (await plan(y, NEW, answers)).finish();
  assert.deepEqual(corpusIn(x), corpusIn(y));
});

test('the run that loses the switch to another goes on to finish the version', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers);
  const did = once(x, (doc) => doc.kind === 'Manual', (doc) => meanwhile(x, doc));
  assert.equal((await p.finish()).isError, false);
  did();
  assert.equal(x.get(CTX, 'Statement', 'supplier-handbook-2023-bibo-edition'), undefined);
});

test("a claim that a repair added keeps the evidence it was given", async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers);
  await p.finish();
  const name = `${p.file}.${sha(NEW).slice(0, 8)}.ledger.json`;
  const ledger = JSON.parse(x.fake.docs.get(`${ns}/${name}`).body);
  const late = x.get(CTX, 'Statement', LATE);
  ledger.units.find((u) => u.claims?.includes(late.metadata.annotations[CLAIM])).claims.push('s09-c01');
  await x.put({ ...late, metadata: { namespace: ns, name: 'repaired', annotations: { ...late.metadata.annotations, [CLAIM]: 's09-c01' } } });
  await x.put({ apiVersion: EVAL, kind: 'Evidence', metadata: { namespace: ns, name: 's09-c01-ev-1' }, spec: {} });
  await x.client.uploadBytes(ns, name, Buffer.from(JSON.stringify(ledger)), 'application/json');
  const state = corpusIn(x);
  assert.equal((await p.finish()).isError, false);
  assert.deepEqual(corpusIn(x), state);
});

test("a person's own link and Statement about what went stay, and are reported", async (t) => {
  const about = { namespace: ns, apiVersion: CTX, kind: 'Statement', name: REPLACES };
  const evidence = { namespace: ns, apiVersion: EVAL, kind: 'Evidence', name: 'craig-1' };
  const x = await setup(t, { extra: () => [
    { apiVersion: CTX, kind: 'Statement', metadata: { namespace: ns, name: 'note-on-it' }, spec: { subject: about, predicate: { namespace: 'rdfs', apiVersion: 'owl.chthonios.org/v1', kind: 'AnnotationProperty', name: 'comment' }, object: { value: 'disputed' } } },
    { apiVersion: EVAL, kind: 'Evidence', metadata: { namespace: ns, name: 'craig-1' }, spec: { eval: { basedOn: { namespace: 'eval', apiVersion: EVAL, kind: 'Basis', name: 'human' } } } },
    { apiVersion: CTX, kind: 'Statement', metadata: { namespace: ns, name: 'craig-1-refutes' }, spec: { subject: evidence, predicate: { namespace: 'eval', apiVersion: 'owl.chthonios.org/v1', kind: 'ObjectProperty', name: 'refutes' }, object: about } }] });
  const { json } = await (await plan(x, NEW, answers)).finish();
  assert.equal(x.get(CTX, 'Statement', REPLACES), undefined);
  assert.ok(x.get(CTX, 'Statement', 'note-on-it') && x.get(CTX, 'Statement', 'craig-1-refutes'));
  assert.deepEqual(json.aboutWhatWent.map((a) => a.statement).sort(), ['craig-1-refutes', 'note-on-it']);
});

test('a version that arrives while the last one is being cleared up stops it from removing more', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers);
  const did = once(x, isLink, () => { const m = x.get('bibo.chthonios.org/v1', 'Manual', member); m.spec.bibo.uri = { value: `/iac/documents/${ns}/handbook.md` }; });
  assert.match((await p.finish()).json.error, /has another version now/);
  did();
  assert.ok(x.get(CTX, 'Statement', REPLACES));
});

const askNewer = (x) => x.fake.store.set('later', event('request-later', 'TaskRequested', { task: 'update-corpus', refs: [ref('handbook.ffffffff.md')] }));
test('a newer version that is asked for in the last round stops the switch, and keeps what it stored', async (t) => {
  const ledgers = () => [...x.fake.docs.keys()].filter((k) => k.endsWith('.ledger.json') && k.includes(sha(NEW).slice(0, 8)));
  const now = withinRound(() => ledgers().length, () => askNewer(x));
  const x = await setup(t, { htmlErrorFor: (...a) => (x ? now.see(...a) : 0) });
  const p = await plan(x, NEW, answers, { time: 1000 });
  assert.match((await p.finish()).json.error, /asks for a newer version/);
  now.done();
  assert.equal(fileNow(x), 'handbook.md');
});

test('a rerun leaves alone what a newer update has stored so far', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers, { time: 1000 });
  await p.finish();
  const NEWER = NEW.replace('2024', '2025');
  const q = await plan(x, NEWER, (b) => ({ claims: [{ unit: unitWith('It replaces the 2025 edition.', NEWER), context: [], evidence: 'It replaces the 2025 edition', statements: JSON.parse(/^By ID: (.+)$/m.exec(b.text)[1]) }] }), { request: SECOND, time: 2000 });
  x.gate.refuse = (_m, _p, doc) => doc.kind === 'Manual';
  assert.equal((await q.finish()).isError, true);
  x.gate.refuse = undefined;
  const state = corpusIn(x);
  assert.equal((await p.finish()).isError, false);
  assert.deepEqual(corpusIn(x), state);
});

test('finish_update takes only a request for this member and file', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers);
  const state = stateOf(x);
  for (const wrong of [{ member: 'other' }, { part: 'handbook.md' }, { request: p.items[0] }]) {
    assert.match((await x.call('finish_update', { part: p.file, request: REQUEST, ...wrong })).json.error, /doesn't ask for/);
  }
  assert.deepEqual(stateOf(x), state);
});

test('terms are read in lists', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers);
  const from = x.fake.requests.length;
  await x.call('passage_brief', { part: p.requests[0].refs[0].part });
  const single = x.fake.requests.slice(from).filter((r) => r.method === 'GET' && /^\/namespaces\/[^/]+\/[^/]+\/[^/?]+\?/.test(r.url)).length;
  assert.ok(single < 30, `${single} single reads`);
});

const THIRD = REQUEST.replace(/1$/, '3');
const failAdded = (b) => (asks(b.text, ADDED) ? { failure: 'daily-limit', detail: 'try tomorrow' } : answers(b));
const route = { apiVersion: 'agent.chthonios.org/v1', kind: 'AgentRoute', metadata: { namespace: REQUESTS, name: 'update-corpus' },
  spec: { dcterms: { description: { value: 'Update a corpus.', language: 'en' } }, agent: { task: 'update-corpus', takes: ['refs'], input: { from: 'refs', count: 1, part: true } } } };
const ended = (x, request) => x.put(event(`result-${request}-final`, 'TaskCompleted', {}));
const again = (x) => startUpdate(x.client, ns, member, Buffer.from(NEW));

test('a passage whose part failed is asked again when the same file is given, and only that one', async (t) => {
  const x = await setup(t, { extra: () => [route] });
  const p = await plan(x, NEW, failAdded, { time: 1000 });
  await p.finish();
  await ended(x, REQUEST);
  const at = unitWith(ADDED);
  assert.match((await x.call('corpus_report', {})).json.text, new RegExp(`unit ${at}.*: not answered yet: give the file again \\(daily-limit: try tomorrow\\)`));
  const before = await x.read();
  const { said, requested } = await again(x);
  assert.match(said, /to ask again about the passages that got no answer/);

  const q = await plan(x, NEW, answers, { request: requested, file: p.file });
  assert.deepEqual(q.requests.map((r) => r.refs[0].part), [`${p.file}#${at}-1`]);
  const { isError, json } = await q.finish();
  assert.equal(isError, false, JSON.stringify(json));
  assert.deepEqual([json.counts.claims, json.gaps, json.went], [1, [], []]);
  const unit = (await unitsOf(x)).get(at);
  assert.deepEqual([unit.state, unit.reason, unit.claims.length], ['claimed', undefined, 1]);
  const now = await x.read();
  assert.deepEqual(now.members[0].ledger.units.filter((u) => u.id !== at), before.members[0].ledger.units.filter((u) => u.id !== at));
  assert.deepEqual(before.statements.filter((s) => !now.statements.some((n) => n.name === s.name && n.revision === s.revision)), []);
  assert.equal(x.list('Statement').filter((d) => isLink(d) && d.spec.subject.name === `${unit.claims[0]}-ev-1`).length, 2);
  assert.ok(x.get(CORE, 'Event', json.check, REQUESTS), 'the new claims are checked');
  assert.equal(fileNow(x), p.file);

  const state = stateOf(x);
  assert.equal((await q.finish()).isError, false);
  assert.deepEqual(stateOf(x), state, 'a rerun changes nothing');
  await ended(x, requested);
  const third = await again(x);
  assert.deepEqual([third.requested, /already has this version/.test(third.said)], [undefined, true]);
  assert.deepEqual((await x.call('update_work', { part: p.file })).json.requests, []);
});

test('a passage that fails again can be asked again', async (t) => {
  const x = await setup(t, { extra: () => [route] });
  const p = await plan(x, NEW, (b) => (asks(b.text, CHANGED) || asks(b.text, ADDED) ? { failure: 'timeout' } : answers(b)), { time: 1000 });
  await p.finish();
  await ended(x, REQUEST);
  const q = await plan(x, NEW, (b) => (asks(b.text, CHANGED) ? { claims: [{ ...EDITION, context: [], statements: [{ subject: 'supplier-handbook', predicate: 'dcterms:replaces', object: 'supplier-handbook-2023' }] }] } : failAdded(b)), { request: SECOND, file: p.file, time: 2000 });
  assert.equal(q.requests.length, 2);
  const { json } = await q.finish();
  assert.deepEqual(json.gaps.map((g) => g.unit), [unitWith(ADDED)]);
  const state = corpusIn(x);
  assert.equal((await q.finish()).isError, false, 'one is applied already, and the other failed');
  assert.deepEqual(corpusIn(x), state);
  await ended(x, SECOND);
  const r = await plan(x, NEW, answers, { request: THIRD, file: p.file, time: 3000 });
  assert.deepEqual(r.requests.map((e) => e.refs[0].part), [`${p.file}#${unitWith(ADDED)}-1`]);
  assert.equal((await r.finish()).isError, false);
  assert.equal((await unitsOf(x)).get(unitWith(ADDED)).state, 'claimed');
});

test("a gap that the model gave, or that a person's words made, is not asked again", async (t) => {
  const x = await setup(t, { extra: () => [route, statusOf(REPLACES, 'context:accepted')] });
  // Words that would pass for the mark, if the model could write it.
  const p = await plan(x, NEW, (b) => (asks(b.text, ADDED) ? { gaps: [{ unit: unitWith(ADDED), reason: 'nothing turned the passage into claims: daily-limit' }] } : answers(b)), { time: 1000 });
  const { json } = await p.finish();
  await ended(x, REQUEST);
  assert.equal(json.gaps.length, 2);
  assert.match((await again(x)).said, /already has this version/);
  assert.deepEqual((await x.call('update_work', { part: p.file })).json.requests, []);
});

test("a person's words on a passage whose part failed are shown to the next model, and kept if it skips the passage", async (t) => {
  for (const claims of [true, false]) {
    const x = await setup(t, { extra: (s) => verdictsOf(s).filter((v) => v.spec.eval.claim === 's01-c04').map((v) => byPerson({ ...v, metadata: { ...v.metadata, namespace: ns } }, 'contradicted', 'It is ten days.')) });
    const theirs = (b) => /^About (earlier )?unit .*It is ten days\./m.test(b.text);
    const p = await plan(x, NEW, (b) => (theirs(b) ? { failure: 'timeout' } : answers(b)), { time: 1000 });
    await p.finish();
    const [at] = [...(await unitsOf(x)).values()].filter((u) => u.reason?.includes('timeout'));
    assert.match(at.reason, /For a person: .*It is ten days\./);
    await ended(x, REQUEST);
    const q = await plan(x, NEW, (b) => {
      assert.ok(theirs(b));
      const unit = at.id;
      const evidence = new RegExp(`^Unit ${unit}, .*?: (.*)$`, 'm').exec(b.text)[1];
      return claims ? { claims: [{ unit, context: [], evidence, statements: [{ subject: 'supplier-handbook', predicate: 'dcterms:replaces', object: 'supplier-handbook-2023' }] }] } : { skipped: [{ unit, reason: 'says nothing' }] };
    }, { request: SECOND, file: p.file, time: 2000 });
    const { json } = await q.finish();
    const unit = (await unitsOf(x)).get(at.id);
    if (claims) assert.deepEqual([unit.state, unit.reason], ['claimed', undefined], JSON.stringify(json));
    else assert.match(unit.reason, /It is ten days\./);
    const told = [...(await unitsOf(x)).values()].filter((u) => u.reason?.includes('It is ten days.'));
    assert.equal(told.length, claims ? 0 : 1);
  }
});

test('asking again that stops at any write, and then runs again, ends as one that did not', async (t) => {
  const run = async (failAt) => {
    let writes = 0;
    let armed = false;
    const x = await setup(t, { htmlErrorFor: (m) => (armed && ['POST', 'DELETE'].includes(m) && ++writes > failAt ? 500 : 0) });
    const p = await plan(x, NEW, failAdded, { time: 1000 });
    await p.finish();
    await ended(x, REQUEST);
    const q = await plan(x, NEW, answers, { request: SECOND, file: p.file, time: 2000 });
    armed = true;
    const first = await q.finish();
    assert.equal(first.isError, failAt !== Infinity);
    armed = false;
    // Until the ledger has a claim, nothing links its evidence.
    const held = new Set([...(await unitsOf(x)).values()].flatMap((u) => u.claims ?? []));
    for (const l of x.list('Statement').filter((d) => isLink(d) && d.spec.subject.name.startsWith('c-'))) assert.ok(held.has(l.spec.subject.name.replace(/-ev-1$/, '')), l.metadata.name);
    const done = await q.finish();
    assert.equal(done.isError, false, JSON.stringify(done.json));
    return { writes, state: stateOf(x) };
  };
  const clean = await run(Infinity);
  assert.ok(clean.writes >= 6, String(clean.writes));
  for (let i = 0; i < clean.writes; i++) assert.deepEqual((await run(i)).state, clean.state, `stopped at write ${i + 1}`);
});

test('asking again is refused when a newer version was asked for or taken, and a ledger that changed meanwhile is not lost', async (t) => {
  // What happens in the last round, once all but the ledger is stored: between the round's reading and its writing.
  const lastRound = async (act) => {
    let had;
    const now = withinRound(() => x.list('Evidence').length > had, () => act(x, p));
    const x = await setup(t, { htmlErrorFor: (...a) => (had ? now.see(...a) : 0) });
    const p = await plan(x, NEW, failAdded, { time: 1000 });
    await p.finish();
    await ended(x, REQUEST);
    const q = await plan(x, NEW, answers, { request: SECOND, file: p.file, time: 2000 });
    had = x.list('Evidence').length;
    const { json } = await q.finish();
    now.done();
    return { x, json };
  };
  const { x, json } = await lastRound((at, { file }) => {
    const doc = at.fake.docs.get(`${ns}/${file}.${sha(NEW).slice(0, 8)}.ledger.json`);
    const ledger = JSON.parse(doc.body);
    Object.assign(ledger.units.find((u) => u.id === unitWith(FIRST)), { state: 'gap', reason: 'a repair says why' });
    doc.body = Buffer.from(JSON.stringify(ledger));
  });
  assert.equal(json.error, undefined);
  const units = await unitsOf(x);
  assert.deepEqual([units.get(unitWith(FIRST)).reason, units.get(unitWith(ADDED)).state], ['a repair says why', 'claimed']);

  const refused = await lastRound(askNewer);
  assert.match(refused.json.error, /asks for a newer version/);
  assert.equal((await unitsOf(refused.x)).get(unitWith(ADDED)).state, 'gap');

  const y = await setup(t);
  const r = await plan(y, NEW, failAdded, { time: 1000 });
  await r.finish();
  await ended(y, REQUEST);
  const s = await plan(y, NEW, answers, { request: SECOND, file: r.file, time: 2000 });
  const next = await plan(y, NEXT, (b) => (asks(b.text, ADDED) ? { failure: 'model' } : skipLast(b)), { request: THIRD, time: 3000 });
  const state = stateOf(y);
  assert.match((await s.finish()).json.error, /asks for a newer version/);
  assert.deepEqual(stateOf(y), state);
  assert.equal((await next.finish()).isError, false);
  assert.match((await s.finish()).json.error, /no longer has/);
  // The next version asked about the passage too, and it can still be asked.
  assert.equal((await y.call('update_work', { part: next.file })).json.requests.length, 1);
});

test("a strength and a citation of the title are stored, linked and judged with their claim", async (t) => {
  const x = await setup(t);
  const [title] = splitUnits(NEW);
  assert.equal(title.kind, 'heading');
  const p = await plan(x, NEW, (b) => (asks(b.text, ADDED)
    ? { claims: [{ ...breach, context: [title.id], statements: [{ subject: 'supplier-handbook', predicate: 'dcterms:replaces', object: 'supplier-handbook-2023', strength: 'bcp14:MUST' }] }] } : answers(b)));
  const { json } = await p.finish();
  assert.deepEqual(json.gaps, []);
  assert.equal(json.aboutWhatWent, undefined);
  const units = await unitsOf(x);
  const [claim] = units.get(unitWith(ADDED)).claims;
  assert.ok(units.get(title.id).citedBy.includes(claim));
  const own = x.list('Statement').filter((d) => d.metadata.annotations?.[CLAIM] === claim);
  assert.deepEqual(own.map((d) => d.spec.predicate.name).sort(), ['replaces', 'type']);
  for (const d of own) {
    assert.ok(x.get(CTX, 'Statement', `${d.metadata.name}-status`));
    assert.equal(x.list('Statement').filter((l) => isLink(l) && l.spec.object.name === d.metadata.name).length, 1);
  }
  assert.match((await x.call('write_claim', { claim })).json.text, /MUST/);

  // When the claim goes, the strength goes with it, and isn't taken for something a person said about it.
  const LESS = NEW.replace(`\n\n${ADDED}`, '');
  const q = await plan(x, LESS, () => ({}), { request: SECOND });
  const gone = await q.finish();
  assert.equal(gone.isError, false, JSON.stringify(gone.json));
  assert.equal(gone.json.aboutWhatWent, undefined);
  for (const d of own) assert.equal(x.get(CTX, 'Statement', d.metadata.name), undefined);
});

test('a reply that cannot be read at all is asked again, as a part that failed is', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers, { time: 1000 });
  const name = `result-${p.items[p.requests.findIndex((r) => r.refs[0].part.includes(unitWith(ADDED)))]}`;
  const got = x.get(CORE, 'Event', name, REQUESTS);
  got.spec.context.answer = got.spec.context.answer.slice(0, -40);
  const { json } = await p.finish();
  assert.deepEqual(json.gaps.map((g) => g.unit), [unitWith(ADDED)]);
  assert.match(json.gaps[0].reason, /^nothing turned the passage into claims: .*cut off/);
  await ended(x, REQUEST);
  const q = await plan(x, NEW, answers, { request: SECOND, file: p.file, time: 2000 });
  assert.deepEqual(q.requests.map((r) => r.refs[0].part), [`${p.file}#${unitWith(ADDED)}-1`]);
  assert.equal((await q.finish()).isError, false);
  assert.equal((await unitsOf(x)).get(unitWith(ADDED)).state, 'claimed');
});

test('asking again that stops after its ledger is stored is finished by giving the file once more', async (t) => {
  const x = await setup(t, { extra: () => [route] });
  const p = await plan(x, NEW, failAdded, { time: 1000 });
  await p.finish();
  await ended(x, REQUEST);
  const q = await plan(x, NEW, answers, { request: SECOND, file: p.file, time: 2000 });
  x.gate.refuse = (_m, _p, doc) => isLink(doc);
  assert.equal((await q.finish()).isError, true);
  x.gate.refuse = undefined;
  const [claim] = (await unitsOf(x)).get(unitWith(ADDED)).claims;
  const links = () => x.list('Statement').filter((d) => isLink(d) && d.spec.subject.name === `${claim}-ev-1`).length;
  assert.equal(links(), 0);
  await x.put(event(`result-${SECOND}-final`, 'TaskFailed', {}));
  const { requested } = await again(x);
  const r = await plan(x, NEW, () => assert.fail('no part'), { request: requested, file: p.file });
  assert.equal((await r.finish()).isError, false);
  assert.equal(links(), 2);
});

const finalOf = (x, request, ok) => x.put(event(`result-${request}-final`, ok ? 'TaskCompleted' : 'TaskFailed', {}));
const WORDS = 'Craig says that this is wrong.';
const wherever = async (x, json) => ({
  told: [...(await unitsOf(x)).values()].some((u) => u.state === 'gap' && u.reason?.includes(WORDS)) || json.keptWithoutGap.some((k) => k.words?.includes(WORDS)),
  carried: x.list('Verdict').some((v) => v.spec.eval.sourceDigest === sha(NEW) && v.spec.rdfs?.comment?.value === WORDS) });

test('a failing Verdict that a person gives as the member switches is never taken as shown to a model', async (t) => {
  // On a claim whose passage a model was asked about, on one that went without a question, on one that stays, and on a unit
  // whose Verdict only becomes stale, so that the check replaces it.
  for (const [k, id] of [['claim', 's01-c04'], ['claim', 's03-c10'], ['claim', 's04-c01'], ['unit', 'u2-cfa2']]) {
    const x = await setup(t);
    const p = await plan(x, NEW, answers);
    const did = once(x, (doc) => doc.kind === 'Manual', () => meanwhile(x, byPerson(verdictOf(x, k, id), k === 'unit' ? 'incomplete' : 'contradicted', WORDS)));
    const { json } = await p.finish();
    did();
    assert.equal(json.error, undefined);
    const { told, carried } = await wherever(x, json);
    assert.ok(told || carried, `${id}: ${JSON.stringify([json.gaps, json.keptWithoutGap])}`);
  }
});

test('words that a brief showed, and that the model answered with a claim, make no gap', async (t) => {
  const x = await setup(t, { extra: (s) => verdictsOf(s).filter((v) => v.spec.eval.claim === 's01-c04').map((v) => byPerson({ ...v, metadata: { ...v.metadata, namespace: ns } }, 'contradicted', WORDS)) });
  const p = await plan(x, NEW, answers);
  const { json } = await p.finish();
  assert.deepEqual([json.gaps, json.keptWithoutGap], [[], []]);
  assert.equal((await wherever(x, json)).told, false);
});

test('when nobody knows what was shown, as when the next update finishes this one, the words are kept', async (t) => {
  const x = await setup(t, { extra: (s) => verdictsOf(s).filter((v) => v.spec.eval.claim === 's01-c04').map((v) => byPerson({ ...v, metadata: { ...v.metadata, namespace: ns } }, 'contradicted', WORDS)) });
  const p = await plan(x, NEW, answers, { time: 1000 });
  x.gate.refuse = (_m, _p, doc) => isLink(doc);
  assert.equal((await p.finish()).isError, true);
  x.gate.refuse = undefined;
  await finalOf(x, REQUEST, false);
  const q = await plan(x, NEXT, skipLast, { request: SECOND, time: 2000 });
  assert.equal(q.work.output.finished, REQUEST);
  assert.equal((await wherever(x, { keptWithoutGap: [] })).told, true);
});

// Closes a gap in the ledger, as a repair does.
const closeGap = async (x, id) => {
  const m = (await x.read()).members[0];
  const ledger = structuredClone(m.ledger);
  const u = ledger.units.find((y) => y.id === id);
  assert.equal(u.state, 'gap');
  Object.assign(u, u.kind === 'heading' ? { state: 'structure' } : { state: 'skipped' }, { reason: 'a person has settled this' });
  await x.client.uploadBytes(ns, `${m.file}.${m.sha256.slice(0, 8)}.ledger.json`, Buffer.from(JSON.stringify(ledger)), 'application/json');
};
const reasonAt = async (x, id) => (await unitsOf(x)).get(id).reason;

test('a gap that a person has closed is not opened again by a later update or a second delivery', async (t) => {
  // The update ended well, and no end was recorded.
  const x = await setup(t, { extra: () => [statusOf(REPLACES, 'context:accepted')] });
  const p = await plan(x, NEW, answers, { time: 1000 });
  const at = (await p.finish()).json.kept[0].unit;
  await closeGap(x, at);
  assert.equal((await p.finish()).isError, false);
  assert.equal(await reasonAt(x, at), 'a person has settled this', 'a second delivery');
  await x.client.uploadBytes(ns, `handbook.${sha(NEXT).slice(0, 8)}.md`, Buffer.from(NEXT), 'text/markdown');
  const work = await x.call('update_work', { part: `handbook.${sha(NEXT).slice(0, 8)}.md` });
  assert.deepEqual([work.isError, work.json.output.finished], [false, undefined]);
  assert.equal(await reasonAt(x, at), 'a person has settled this', 'the next update');

  // It stopped, and the plan of the next update finished it.
  const y = await setup(t, { extra: () => [statusOf(REPLACES, 'context:accepted')] });
  const r = await plan(y, NEW, answers, { time: 1000 });
  y.gate.refuse = (_m, _p, doc) => isVerdict(doc);
  assert.equal((await r.finish()).isError, true);
  y.gate.refuse = undefined;
  const q = await plan(y, NEXT, skipLast, { request: SECOND, time: 2000 });
  const [unit] = [...(await unitsOf(y)).values()].filter((u) => u.reason?.includes(REPLACES));
  await closeGap(y, unit.id);
  assert.equal((await q.finish()).isError, false);
  assert.ok(![...(await unitsOf(y)).values()].some((u) => u.reason?.includes(REPLACES)), 'finish_update');
});

test('an update that ended well is not finished again, though its check is gone', async (t) => {
  const x = await setup(t, { extra: () => [statusOf(REPLACES, 'context:accepted')] });
  const p = await plan(x, NEW, answers, { time: 1000 });
  const { json } = await p.finish();
  await ended(x, REQUEST);
  await x.client.del(`/namespaces/${REQUESTS}/Event/${json.check}`, { apiVersion: CORE });
  await closeGap(x, json.kept[0].unit);
  const state = corpusIn(x);
  assert.equal((await x.call('update_work', { part: 'handbook.md' })).isError, false);
  assert.deepEqual(corpusIn(x), state);
});

test('asking again can be delivered twice, run twice at once and rerun after a stop, though one reply is unreadable', async (t) => {
  const both = (b) => (asks(b.text, ADDED) || asks(b.text, CHANGED) ? { failure: 'model' } : answers(b));
  // A term that is new to the corpus's use changes every later brief.
  const typed = (b) => (asks(b.text, CHANGED) ? { claims: [{ ...EDITION, context: [], statements: [{ subject: 'supplier-handbook', predicate: 'rdf:type', object: 'Provision' }] }] } : answers(b));
  for (const mode of ['delivered twice', 'at once', 'stopped', 'only the unreadable one', 'a newer one is asked for']) {
    const x = await setup(t);
    const p = await plan(x, NEW, mode === 'only the unreadable one' ? failAdded : both, { time: 1000 });
    await p.finish();
    await ended(x, REQUEST);
    const q = await plan(x, NEW, typed, { request: SECOND, file: p.file, time: 2000 });
    const name = `result-${q.items[q.requests.findIndex((r) => r.refs[0].part.includes(unitWith(ADDED)))]}`;
    const got = x.get(CORE, 'Event', name, REQUESTS);
    got.spec.context.answer = got.spec.context.answer.slice(0, -40);
    if (mode === 'at once') assert.deepEqual((await Promise.all([q.finish(), q.finish()])).map((r) => r.json.error), [undefined, undefined], mode);
    else {
      if (mode === 'stopped' || mode.startsWith('a newer')) x.gate.refuse = (_m, _p, doc) => isLink(doc);
      const first = await q.finish();
      assert.equal(first.isError, !!x.gate.refuse, `${mode}: ${first.json.error}`);
      x.gate.refuse = undefined;
      if (mode.startsWith('a newer')) askNewer(x);
      assert.equal((await q.finish()).json.error, undefined, mode);
    }
    assert.match(await reasonAt(x, unitWith(ADDED)), /^nothing turned the passage into claims/);
    const [claim] = (await unitsOf(x)).get(unitWith(CHANGED)).claims ?? [];
    if (claim?.startsWith('c-') && mode !== 'only the unreadable one') assert.equal(x.list('Statement').filter((d) => isLink(d) && d.spec.subject.name === `${claim}-ev-1`).length, 1, mode);
  }
});

test('asking again first finishes the update that made the version', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, failAdded, { time: 1000 });
  x.gate.refuse = (_m, _p, doc) => isVerdict(doc);
  assert.equal((await p.finish()).isError, true);
  x.gate.refuse = undefined;
  const q = await plan(x, NEW, answers, { request: SECOND, file: p.file, time: 2000 });
  // As when update_work didn't record that it finished it, and a Verdict is still the old version's.
  delete x.get(CORE, 'Event', `result-${SECOND}`, REQUESTS).spec.context.output.output.finished;
  const v = verdictOf(x, 'claim', 's04-c01');
  meanwhile(x, { ...v, spec: { ...v.spec, eval: { ...v.spec.eval, sourceDigest: sha(OLD) } } });
  assert.equal((await q.finish()).isError, false);
  assert.equal(verdictOf(x, 'claim', 's04-c01').spec.eval.sourceDigest, sha(NEW));
});

test('a Verdict on the new version is never deleted, whatever its name', async (t) => {
  let done = false;
  const name = `faithful-${member}-s03-c10`;
  const x = await setup(t, { htmlErrorFor: (m, at) => {
    if (!done && m === 'DELETE' && at.includes('/Verdict/')) {
      done = true;
      const v = x.get(EVAL, 'Verdict', name);
      meanwhile(x, byPerson({ ...v, spec: { ...v.spec, eval: { ...v.spec.eval, sourceDigest: sha(NEW) } } }, 'entailed', WORDS));
    }
    return 0;
  } });
  assert.equal((await (await plan(x, NEW, answers)).finish()).isError, false);
  assert.ok(done);
  assert.equal(x.get(EVAL, 'Verdict', name)?.spec.rdfs.comment.value, WORDS);
});

test('an earlier update whose files are gone says what to put back', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers, { time: 1000 });
  x.gate.refuse = (_m, _p, doc) => isVerdict(doc);
  await p.finish();
  x.gate.refuse = undefined;
  const ledger = `handbook.md.${sha(OLD).slice(0, 8)}.ledger.json`;
  const doc = x.fake.docs.get(`${ns}/${ledger}`);
  x.fake.docs.delete(`${ns}/${ledger}`);
  const part = `handbook.${sha(NEXT).slice(0, 8)}.md`;
  await x.client.uploadBytes(ns, part, Buffer.from(NEXT), 'text/markdown');
  const { json } = await x.call('update_work', { part });
  assert.ok(json.error.includes(`Put handbook.md and ${ledger} back`), json.error);
  // When they are gone for good, an end that a person records lets the next update go on.
  await finalOf(x, REQUEST, true);
  assert.equal((await x.call('update_work', { part })).isError, false);
  await finalOf(x, REQUEST, false);
  assert.equal((await x.call('update_work', { part })).isError, true);
  x.fake.docs.set(`${ns}/${ledger}`, doc);
  assert.equal((await x.call('update_work', { part })).isError, false);
});

// A corpus with one fact, and no rule or view. The pack's terms are on the Chthonios server, with their labels.
const FACTS = '# Bread\n\nBy Jo Smith.\n\nThe shop sells bread.\n';
const [MUST, BAN, OPINION] = ['The shop must open the door.', 'The shop must not sell cakes.', 'Bread is wonderful.'];
const RULED = `${FACTS}\n${MUST}\n\n${BAN}\n\n${OPINION}\n`;
function facts() {
  const at = { namespace: ns };
  const concept = (name) => ({ apiVersion: 'skos.chthonios.org/v1', kind: 'Concept', ...at, name });
  const sells = { apiVersion: 'owl.chthonios.org/v1', kind: 'ObjectProperty', ...at, name: 'sells' };
  const manual = ref();
  const doc = ({ apiVersion, kind, namespace, name }, spec) => ({ apiVersion, kind, metadata: { namespace, name }, spec });
  // One has no label, and one has its label in two languages.
  const labels = { object: undefined, creator: [{ value: 'créateur', language: 'fr' }, { value: 'the creator', language: 'en' }] };
  const labelled = (x) => doc(x, { rdfs: { label: x.name in labels ? labels[x.name] : { value: `the ${x.name}`, language: 'en' } } });
  const units = splitUnits(FACTS).map(({ text, ...u }) => ({ ...u, ...(u.kind === 'heading' ? { state: 'structure' } : text.startsWith('The shop') ? { state: 'claimed', claims: ['a'] } : { state: 'skipped', reason: 'says who wrote it' }) }));
  return {
    documents: { [`${ns}/handbook.md`]: FACTS, [`${ns}/handbook.md.${sha(FACTS).slice(0, 8)}.ledger.json`]: JSON.stringify({ format: 'chthonios-ledger/1', splitter: 'units/1', source: { name: 'handbook.md', sha256: sha(FACTS) }, counts: {}, units }) },
    resources: [doc({ apiVersion: EVAL, kind: 'Corpus', ...at, name: 'facts' }, { dcterms: { hasPart: manual } }),
      doc(manual, { bibo: { uri: { value: `/iac/documents/${ns}/handbook.md`, datatype: 'xsd:anyURI' } } }),
      ...[concept('shop'), concept('bread'), sells, ...PACK.predicates.map((x) => x.ref), ...PACK.classes, ...PACK.strengths].map(labelled),
      { apiVersion: CTX, kind: 'Statement', metadata: { ...at, name: 'a-1', annotations: { [CLAIM]: 'a', 'context.chthonios.org/evidence': 'The shop sells bread', 'context.chthonios.org/source': `bibo.chthonios.org/v1/${ns}/Manual/${member}` } },
        spec: { subject: concept('shop'), predicate: sells, object: concept('bread'), context: { apiVersion: 'prov.chthonios.org/v1', kind: 'Entity', ...at, name: 'g-facts' } } }],
  };
}
function ruled({ text }) {
  const id = (words) => unitWith(words, RULED);
  const node = (name, more, [a, b, c]) => [['rdf:type', 'rdf:Statement'], ['rdf:subject', a], ['rdf:predicate', b], ['rdf:object', c], ...more].map(([predicate, object]) => ({ subject: name, predicate, object }));
  const [THING_, CONCEPT] = ['owl.chthonios.org/v1/Thing', 'skos.chthonios.org/v1/Concept'];
  const all = [
    [MUST, { evidence: 'The shop must open the door', statements: [{ subject: 'shop', predicate: 'sells', object: 'door', strength: 'bcp14:MUST' }] }, { id: 'door', kind: CONCEPT, label: 'door' }],
    [BAN, { evidence: 'The shop must not sell cakes', statements: node('rule-shop-cakes', [['dcterms:type', 'bcp14:MUST_NOT']], ['shop', 'sells', 'cakes']) }, { id: 'cakes', kind: CONCEPT, label: 'cakes' }, { id: 'rule-shop-cakes', kind: THING_, label: 'No cakes' }],
    [OPINION, { evidence: 'Bread is wonderful', context: [id('By Jo Smith.')], statements: node('view-jo-smith-bread', [['dcterms:creator', 'jo-smith']], ['bread', 'dcterms:type', 'wonderful']) },
      { id: 'wonderful', kind: CONCEPT, label: 'wonderful' }, { id: 'jo-smith', kind: THING_, label: 'Jo Smith' }, { id: 'view-jo-smith-bread', kind: THING_, label: 'Jo on bread' }],
  ].filter(([words]) => asks(text, words));
  return { claims: all.map(([words, c]) => ({ unit: id(words), context: [], ...c })), things: all.flatMap(([, , ...things]) => things) };
}

test("an update that brings a corpus its first rules and views isn't refused for what it stores itself, wherever it stops", async (t) => {
  for (const twice of [false, true]) {
    const run = async (failAt) => {
      let [armed, writes] = [false, 0];
      const x = await setup(t, { base: facts(), htmlErrorFor: (m) => (armed && ['POST', 'DELETE'].includes(m) && ++writes > failAt ? 500 : 0) });
      let p = await plan(x, RULED, twice ? () => ({ failure: 'model' }) : ruled, { time: 1000 });
      if (twice) {
        assert.equal((await p.finish()).isError, false);
        await ended(x, REQUEST);
        p = await plan(x, RULED, ruled, { request: SECOND, file: p.file, time: 2000 });
      }
      armed = true;
      const first = await p.finish();
      armed = false;
      if (failAt === Infinity) assert.deepEqual([first.json.error, first.json.gaps, first.json.problems], [undefined, [], []]);
      else {
        assert.equal(first.isError, true);
        assert.equal((await p.finish()).json.error, undefined, `after write ${failAt + 1}`);
      }
      return { state: stateOf(x), writes };
    };
    const clean = await run(Infinity);
    assert.ok(Object.values(clean.state.store).some((d) => d.metadata.name === 'g-jo-smith'));
    assert.ok(clean.writes > 5);
    for (let i = 0; i < clean.writes; i++) assert.deepEqual((await run(i)).state, clean.state, `write ${i + 1}`);
  }
});

test('a label that somebody else changes is still noticed, of a term that the corpus uses or only the pack has', async (t) => {
  for (const name of ['sells', 'creator', 'NegativePropertyAssertion']) {
    const x = await setup(t, { base: facts() });
    const p = await plan(x, RULED, ruled);
    const term = [...x.fake.store.values()].find((d) => d.metadata.name === name);
    meanwhile(x, { ...term, spec: { rdfs: { label: { value: 'something else', language: 'en' } } } });
    assert.match((await p.finish()).json.error ?? '', /the corpus has changed/, name);
  }
});

test('a passage of a corpus that has no terms left says that an ingest is needed', async (t) => {
  const x = await setup(t, { base: facts() });
  const next = FACTS.replace('sells bread', 'sells cakes');
  const p = await plan(x, next, ({ text }) => ({ gaps: [{ unit: /^Unit (\S+),/m.exec(text)[1], reason: 'unclear' }] }), { time: 1000 });
  assert.equal((await p.finish()).isError, false);
  await ended(x, REQUEST);
  const last = `handbook.${sha(FACTS.replace('sells bread', 'sells tea')).slice(0, 8)}.md`;
  await x.client.uploadBytes(ns, last, Buffer.from(FACTS.replace('sells bread', 'sells tea')), 'text/markdown');
  const { json } = await x.call('update_work', { part: last });
  assert.match((await x.call('passage_brief', { part: json.requests[0].refs[0].part })).json.unchecked, /can't be asked again this way: ingest the source with chth-ctx-ingest/);
});

test('answers are applied once, though they only skip, and what a person settled first is not taken for them', async (t) => {
  const fail = (b) => (asks(b.text, ADDED) || asks(b.text, CHANGED) ? { failure: 'model' } : answers(b));
  const skip = (b) => (asks(b.text, CHANGED) ? { skipped: [{ unit: unitWith(CHANGED), reason: 'says  nothing "new"' }] } : answers(b));
  const claims = (b) => (asks(b.text, CHANGED) ? { claims: [{ ...EDITION, context: [], statements: [{ subject: 'supplier-handbook', predicate: 'rdf:type', object: 'Provision' }] }] } : answers(b));
  for (const settledFirst of [false, true]) {
    const x = await setup(t);
    const p = await plan(x, NEW, fail, { time: 1000 });
    await p.finish();
    await ended(x, REQUEST);
    const q = await plan(x, NEW, settledFirst ? claims : skip, { request: SECOND, file: p.file, time: 2000 });
    if (settledFirst) {
      await closeGap(x, unitWith(ADDED));
      assert.equal((await q.finish()).json.error, undefined);
      assert.equal(await reasonAt(x, unitWith(ADDED)), 'a person has settled this');
      assert.equal((await unitsOf(x)).get(unitWith(CHANGED)).state, 'claimed', 'the other answer is taken');
      continue;
    }
    const got = x.get(CORE, 'Event', `result-${q.items[q.requests.findIndex((r) => r.refs[0].part.includes(unitWith(ADDED)))]}`, REQUESTS);
    got.spec.context.answer = got.spec.context.answer.slice(0, -40);
    assert.equal((await q.finish()).json.error, undefined);
    // Another update brings the corpus a new term, so the briefs aren't what they were.
    const term = [...x.fake.store.values()].find((d) => d.metadata.name === 'bearer');
    meanwhile(x, { ...term, spec: { ...term.spec, rdfs: { ...term.spec.rdfs, label: { value: 'something else', language: 'en' } } } });
    assert.equal((await q.finish()).json.error, undefined, 'delivered twice');
  }
});

test('what a person set on a leftover is reported by each update that asks again', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, failAdded, { time: 1000 });
  await p.finish();
  await ended(x, REQUEST);
  const q = await plan(x, NEW, failAdded, { request: SECOND, file: p.file, time: 2000 });
  await q.finish();
  await ended(x, SECOND);
  // An update that never finished left it.
  const like = x.get(CTX, 'Statement', 'of-no-ledger');
  await x.put({ ...like, metadata: { namespace: ns, name: 'c-aaaaaaaaaaaa-1', annotations: { ...like.metadata.annotations, [CLAIM]: 'c-aaaaaaaaaaaa' } } });
  await x.put(statusOf('c-aaaaaaaaaaaa-1', 'context:accepted'));
  const r = await plan(x, NEW, answers, { request: THIRD, file: p.file, time: 3000 });
  const { json } = await r.finish();
  assert.deepEqual(json.keptWithoutGap.map((k) => k.statement), ['c-aaaaaaaaaaaa-1']);
});

test('what a person says as the member switches is kept too when the check will replace their Verdict', async (t) => {
  // The unit keeps its ID, and a claim that cites it goes. So their Verdict on it isn't removed, and doesn't hold any more.
  const near = OLD.replace('It replaces the 2023 edition.', CHANGED);
  const x = await setup(t);
  const p = await plan(x, near, () => ({ skipped: [{ unit: unitWith(CHANGED, near), reason: 'says nothing' }] }));
  const did = once(x, (doc) => doc.kind === 'Manual', () => meanwhile(x, byPerson(verdictOf(x, 'unit', 'u2-cfa2'), 'incomplete', WORDS)));
  const { json } = await p.finish();
  did();
  assert.equal(json.error, undefined);
  assert.equal(verdictOf(x, 'unit', 'u2-cfa2').spec.eval.sourceDigest, sha(OLD), 'the check replaces it');
  assert.equal((await wherever(x, json)).told, true);
});

// A person's miss on a unit of the handbook, and their later answer that nothing is missing.
const OWNER = 'It leaves out the owner.';
const at0 = '2026-12-28T10:00:00.000Z';
const at1 = '2026-12-28T11:00:00.000Z';
const missOn = (s, unit, time = at0) => {
  const v = byPerson(verdictsOf(s).find((d) => d.spec.eval.unit === unit && d.metadata.name.includes(`-${member}-`)), 'incomplete', OWNER);
  return { ...v, metadata: { ...v.metadata, namespace: ns }, spec: { ...v.spec, prov: { generatedAtTime: time } } };
};
const cleanOn = (s, unit, { time = at1, ...change } = {}) => {
  const w = writeUnit(s, member, unit);
  return { apiVersion: EVAL, kind: 'SpotCheck', metadata: { namespace: ns, name: `spot-${unit}` }, spec: {
    eval: { unit, inSource: w.source, sourceDigest: w.sourceDigest, revisions: JSON.stringify(w.statements), judgedText: w.text, unitState: 'captured', answer: 'nothing-missing', documentGenre: 'x', process: 'y', ...change }, prov: { generatedAtTime: time } } };
};
const SAME = unitWith(SCOPE, OLD); // it stays, under another heading's first line
const EDITED = unitWith('It replaces the 2023 edition.', OLD);
const holdsWords = (x) => [...x.fake.docs.values()].some((d) => d.body.toString().includes(OWNER)) || x.list('Verdict').some((v) => JSON.stringify(v).includes(OWNER));

test("a person's fault that they have since corrected is not said, kept or carried by an update", async (t) => {
  for (const unit of [SAME, EDITED]) {
    const x = await setup(t, { extra: (s) => [missOn(s, unit), cleanOn(s, unit)] });
    const plain = await setup(t);
    const shown = [];
    const see = (b) => { shown.push(b.text); return answers(b); };
    const [p, q] = [await plan(x, NEW, see), await plan(plain, NEW, answers)];
    assert.deepEqual(p.requests, q.requests, 'it asks what it would ask without the fault');
    assert.ok(!shown.some((b) => b.includes(OWNER)));
    const { isError, json } = await p.finish();
    assert.equal(isError, false, JSON.stringify(json));
    assert.ok(!JSON.stringify(json).includes(OWNER));
    assert.ok(!holdsWords(x));
    assert.ok(x.list('SpotCheck').length === 1);
    const now = [...(await unitsOf(x)).values()].find((u) => u.id.slice(-4) === unit.slice(-4));
    if (unit === SAME) assert.ok(!(await x.call('corpus_report')).json.faults.some((f) => f.unit === now.id));
  }
});

test('a clean answer corrects nothing when it is older than the fault, or its Statements or passage changed', async (t) => {
  for (const change of [{ time: '2026-12-28T09:00:00.000Z' }, { revisions: '[]' }, { sourceDigest: 'x' }]) {
    const x = await setup(t, { extra: (s) => [missOn(s, EDITED), cleanOn(s, EDITED, change)] });
    const shown = [];
    await plan(x, NEW, (b) => { shown.push(b.text); return answers(b); });
    assert.ok(shown.some((b) => b.includes(OWNER)), JSON.stringify(change));
  }
});

test('an update with a corrected fault that stops at any write, and then runs again, ends as one that did not', async (t) => {
  // One fault on a unit whose ID stays, one on a unit whose ID goes.
  const source = OLD.replace(/\n$/, `\n\n${ADDED}\n`).replace('It replaces the 2023 edition.', CHANGED);
  const reply = ({ text }) => {
    if (text.includes(OWNER)) assert.fail('the words were shown');
    if (asks(text, ADDED)) return { skipped: [{ unit: unitWith(ADDED, source), reason: 'says nothing' }] };
    return { claims: [{ ...EDITION, unit: unitWith(CHANGED, source), context: [], statements: JSON.parse(/^By ID: (.+)$/m.exec(text)[1]) }] };
  };
  const run = async (failAt) => {
    const writes = [];
    let armed = false;
    const x = await setup(t, { extra: (s) => [EDITED, SAME].flatMap((u) => [missOn(s, u), cleanOn(s, u)]), htmlErrorFor: (m) => {
      if (!armed || !['POST', 'DELETE'].includes(m)) return 0;
      const { url, body } = x.fake.requests.at(-1);
      writes.push(m === 'DELETE' ? `delete ${/\/(Verdict|Statement)\//.exec(url)?.[1]}` : /"?kind"?: ?"?(\w+)/.exec(body)?.[1] ?? 'document');
      return writes.length > failAt ? 500 : 0;
    } });
    const p = await plan(x, source, reply);
    armed = true;
    const first = await p.finish();
    armed = false;
    if (failAt !== Infinity) {
      assert.equal(first.isError, true);
      const again = await p.finish();
      assert.equal(again.isError, false, JSON.stringify(again.json));
    } else assert.equal(first.isError, false, JSON.stringify(first.json));
    assert.ok(!holdsWords(x), `stopped at ${failAt}`);
    return { writes, state: stateOf(x) };
  };
  const whole = await run(Infinity);
  const { writes } = whole;
  assert.equal(writes.filter((w) => w === 'delete Verdict').length >= 2, true, writes.join());
  // Each write to a Verdict, and the first of each other run of writes. The last only asks eval to rescore.
  const steps = writes.map((_, i) => i).filter((i) => i < writes.length - 1 && (writes[i] === 'delete Verdict' || writes[i] !== writes[i - 1]));
  for (const i of steps) assert.deepEqual((await run(i)).state, whole.state, `stopped at write ${i + 1}, ${writes[i]}`);
});

test('the next update finishes one with a corrected fault that stopped, and the words do not come back', async (t) => {
  let armed = false;
  const x = await setup(t, { extra: (s) => [missOn(s, SAME), cleanOn(s, SAME)], htmlErrorFor: (m) => (armed && m === 'DELETE' ? 500 : 0) });
  const p = await plan(x, NEW, answers, { time: 1000 });
  armed = true;
  assert.equal((await p.finish()).isError, true);
  armed = false;
  assert.equal(fileNow(x), p.file);
  await x.put(event(`result-${REQUEST}-final`, 'TaskFailed', {}));
  const q = await plan(x, NEXT, (b) => { assert.ok(!b.text.includes(OWNER)); return skipLast(); }, { request: SECOND, time: 2000 });
  assert.equal((await q.finish()).isError, false);
  assert.ok(!holdsWords(x));
});

test('a fault that a person gives after correcting the last one is kept, even while the version is stored', async (t) => {
  const x = await setup(t, { extra: (s) => [missOn(s, EDITED), cleanOn(s, EDITED)] });
  const p = await plan(x, NEW, answers);
  const did = once(x, isLink, () => { const v = missOn(x.snapshot, EDITED, '2026-12-28T12:00:00.000Z'); v.spec.rdfs.comment.value = 'It leaves out the year.'; meanwhile(x, v); });
  const { json } = await p.finish();
  did();
  assert.ok(JSON.stringify([json.gaps, json.keptWithoutGap]).includes('It leaves out the year.'), JSON.stringify(json));
});

test('a judge may answer where a corrected fault stood', async (t) => {
  const x = await setup(t, { extra: (s) => [missOn(s, SAME), cleanOn(s, SAME)] });
  assert.equal((await (await plan(x, NEW, answers)).finish()).isError, false);
  const now = [...(await unitsOf(x)).values()].find((u) => u.id.slice(-4) === SAME.slice(-4));
  const work = (await x.call('corpus_work', { member: undefined })).json;
  assert.ok(work.items.some((i) => i.unit === now.id), JSON.stringify(now));
});

test('a new fault on a passage that stays, given after the correction while the rest is removed, is kept', async (t) => {
  const x = await setup(t, { extra: (s) => [missOn(s, SAME), cleanOn(s, SAME)] });
  // Only the end is new, so the passage keeps its ID.
  const source = OLD.replace(/\n$/, `\n\n${ADDED}\n`);
  const p = await plan(x, source, () => ({ claims: [{ ...breach, unit: unitWith(ADDED, source) }], things: [DUTY], skipped: [], gaps: [] }));
  let left = 1;
  // Once the Verdicts are carried over, as the links to the new evidence are stored.
  const did = once(x, (d) => isLink(d) && left, () => { left = 0; const v = missOn(x.snapshot, SAME, '2026-12-28T12:00:00.000Z'); v.spec.rdfs.comment.value = 'It leaves out the year.'; meanwhile(x, v); });
  const { isError, json } = await p.finish();
  did();
  assert.equal(isError, false, JSON.stringify(json));
  assert.ok(JSON.stringify([json.gaps, json.keptWithoutGap]).includes('It leaves out the year.'), JSON.stringify(json));
});

test('a correction that comes after an update stopped is taken into account by its next run', async (t) => {
  let armed = false;
  const x = await setup(t, { extra: (s) => [missOn(s, EDITED)], htmlErrorFor: (m) => (armed && m === 'DELETE' ? 500 : 0) });
  const p = await plan(x, NEW, answers);
  armed = true;
  assert.equal((await p.finish()).isError, true);
  armed = false;
  assert.equal(fileNow(x), p.file);
  await x.put(cleanOn(x.snapshot, EDITED));
  const { isError, json } = await p.finish();
  assert.equal(isError, false, JSON.stringify(json));
  assert.ok(!holdsWords(x));
});

test('nothing is uploaded when the task is not on offer', async (t) => {
  const x = await setup(t);
  const before = [...x.fake.docs.keys()];
  await assert.rejects(startUpdate(x.client, ns, member, Buffer.from(NEW)), /there is no task "update-corpus"/);
  assert.deepEqual([...x.fake.docs.keys()], before);
});

test('answers are applied though a person has given the reason of another gap meanwhile', async (t) => {
  for (const meddle of [false, true]) {
    const x = await setup(t);
    const both = (b) => (asks(b.text, ADDED) || asks(b.text, CHANGED) ? { failure: 'model' } : answers(b));
    const p = await plan(x, NEW, both, { time: 1000 });
    await p.finish();
    await ended(x, REQUEST);
    const q = await plan(x, NEW, (b) => (asks(b.text, CHANGED) ? { claims: [{ ...EDITION, context: [], statements: [{ subject: 'supplier-handbook', predicate: 'rdf:type', object: 'Provision' }] }] } : { gaps: [{ unit: unitWith(ADDED), reason: 'names no duty' }] }), { request: SECOND, file: p.file, time: 2000 });
    if (meddle) {
      const m = (await x.read()).members[0];
      const ledger = structuredClone(m.ledger);
      ledger.units.find((u) => u.id === unitWith(ADDED)).reason = 'the source is unclear here';
      await x.client.uploadBytes(ns, `${m.file}.${m.sha256.slice(0, 8)}.ledger.json`, Buffer.from(JSON.stringify(ledger)), 'application/json');
    }
    const { isError, json } = await q.finish();
    assert.equal(isError, false, JSON.stringify(json));
    const units = await unitsOf(x);
    assert.equal(units.get(unitWith(CHANGED)).state, 'claimed', `the other answer is stored, ${meddle}`);
    assert.equal(units.get(unitWith(ADDED)).reason, meddle ? 'the source is unclear here' : 'names no duty');
  }
});

test('an update that stopped is finished, though an earlier one between the same versions was', async (t) => {
  const x = await setup(t);
  const id = (n) => REQUEST.replace(/1$/, String(n));
  const stops = async (run) => { x.gate.refuse = (_m, _p, doc) => isVerdict(doc); assert.equal((await run.finish()).isError, true); x.gate.refuse = undefined; };
  const failed = (n) => x.put(event(`result-${id(n)}-final`, 'TaskFailed', {}));
  const first = await plan(x, NEW, answers, { time: 1000 });
  assert.equal((await first.finish()).isError, false);
  await ended(x, REQUEST);
  await stops(await plan(x, OLD, () => ({ claims: [] }), { request: id(2), time: 2000, file: 'handbook.v2.md' }));
  await failed(2);
  const third = await plan(x, NEW, () => ({ claims: [] }), { request: id(3), time: 3000, file: 'handbook.v3.md' });
  assert.equal(third.work.output.finished, id(2));
  await stops(third);
  await failed(3);
  const fourth = await plan(x, NEXT, skipLast, { request: id(4), time: 4000 });
  assert.equal(fourth.work.output.finished, id(3));
});

test('a Statement that an update kept is in no rebuilt folder, and is named', async (t) => {
  const x = await setup(t, { extra: () => [statusOf(REPLACES, 'context:accepted')] });
  const rebuilt = async () => { const s = await x.read(); return corpusWorkspace(s, await readStored(clientReader(x.client), s)); };
  const { left } = await rebuilt();
  assert.deepEqual(left.map((y) => y.statement), ['of-no-ledger']);
  const { json } = await (await plan(x, NEW, answers)).finish();
  assert.deepEqual(json.kept.map((k) => k.statement), [REPLACES]);
  const after = await rebuilt();
  const kept = after.left.find((y) => y.statement === REPLACES);
  assert.deepEqual([kept.claim, kept.member, kept.status], ['s01-c04', member, 'context:accepted']);
  const { files } = after;
  assert.ok(!files['statements.yaml'].includes(`name: ${REPLACES}\n`) && !files['statements.yaml'].includes(`name: ${REPLACES}-status`));

  // The check of the folder finds no fault that is about it.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'update-ws-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), data);
  }
  const source = Object.keys(files).find((n) => n.startsWith('source/') && n.includes('handbook'));
  const args = ['check', '--base', x.fake.baseUrl, '--source', source, '--claims', 'claims', '--ledger', 'ledger', '--made-by', 'm', '--complete', 'resources.yaml', 'statements.yaml'];
  const out = await new Promise((done) => {
    const c = spawn(process.execPath, [path.resolve('bin/cli.js'), ...args], { cwd: dir, env: { ...process.env, HOME: dir, XDG_CACHE_HOME: dir } });
    let text = '';
    for (const from of [c.stdout, c.stderr]) from.on('data', (d) => { text += d; });
    c.on('close', () => done(text));
  });
  assert.match(out, /ledger handbook/);
  assert.deepEqual(out.split('\n').filter((l) => l.startsWith('ERROR') && /s01-c04|replaces-supplier-handbook-2023/.test(l)), []);
});

test('an update keeps a decision of a person, and the status of an organisation, but no draft', async (t) => {
  for (const [status, stays] of [['context:published', true], [`${ns}:legal-approved`, true], ['context:draft', false]]) {
    const x = await setup(t, { extra: () => [statusOf(REPLACES, status)] });
    const { isError, json } = await (await plan(x, NEW, answers)).finish();
    assert.equal(isError, false, JSON.stringify(json));
    assert.equal(json.kept.some((k) => k.statement === REPLACES), stays, status);
    assert.equal(!!x.get(CTX, 'Statement', REPLACES), stays, status);
  }
});

// One sentence of the handbook changed, whose claim is the only one with these terms: s01-c04.
const NEAR = OLD.replace('It replaces the 2023 edition.', CHANGED);
const AT = unitWith(CHANGED, NEAR);
const OLDER = [REPLACES, 'supplier-handbook-2023-bibo-edition'];
const partsOf = (text, title) => {
  const lines = text.split('\n');
  const from = lines.findIndex((l) => l.startsWith(`## ${title}`));
  if (from < 0) return undefined;
  const open = lines.findIndex((l, i) => i > from && /^`{3,}$/.test(l));
  return lines.slice(open + 1, lines.indexOf(lines[open], open + 1));
};
const SHOWN = ['Predicates', 'Classes', 'Kinds', 'Things', 'What stood here before'];
const shownOf = (text) => Object.fromEntries(SHOWN.map((k) => [k, partsOf(text, k)]));
// A plan whose answer is as given, with the briefs it saw.
async function seen(x, source, answer, options) {
  const briefs = [];
  const p = await plan(x, source, (b) => { briefs.push(b.text); return answer(b); }, options);
  return { ...p, briefs };
}
const timeout = () => ({ failure: 'model', detail: 'Provider timeout' });
const sayAgain = (source) => ({ text }) => ({ claims: [{ unit: unitWith(CHANGED, source), evidence: EDITION.evidence, context: [], statements: JSON.parse(/^By ID: (.+)$/m.exec(text)[1]) }] });
const about = (x, name) => x.list('Statement').filter((d) => isLink(d) ? d.spec.object.name === name : d.spec.predicate.name === 'status' && d.spec.subject.name === name);

test('what stood where no model answered waits for the answer, and the next brief is the one it had', async (t) => {
  const x = await setup(t);
  const p = await seen(x, NEAR, timeout, { time: 1000 });
  const { json } = await p.finish();
  assert.equal(json.error, undefined);
  await ended(x, REQUEST);
  const u = (await unitsOf(x)).get(AT);
  assert.deepEqual([u.state, u.claims, u.waits.map((w) => [w.text, w.claims?.map((c) => c.id)])], ['gap', undefined, [['It replaces the 2023 edition.', ['s01-c04']]]]);
  assert.match(u.reason, /^nothing turned the passage into claims: model: Provider timeout; 2 earlier Statements wait for the answer$/);
  assert.deepEqual([json.waiting, json.went, json.counts.statementsRemoved], [[{ claim: 's01-c04', unit: AT }], [], 0]);
  // They are stored, and nothing says that they hold.
  for (const n of OLDER) assert.deepEqual([!!x.get(CTX, 'Statement', n), about(x, n)], [true, []], n);

  // Its Verdict stays while it waits, so that eval never takes it for a claim that nobody has checked.
  assert.equal(verdictOf(x, 'claim', 's01-c04').spec.eval.sourceDigest, sha(OLD));

  // No check, report or workspace has them as part of the corpus.
  const { text } = (await x.call('corpus_report', {})).json;
  assert.match(text, /not answered yet: give the file again \(model: Provider timeout; 2 earlier Statements wait for the answer\)/);
  assert.ok(!text.includes(`${member}, claim s01-c04`), text); // another member has a claim of that name
  assert.ok(!(await x.call('corpus_work', {})).json.items.some((i) => i.member === member && i.claim === 's01-c04'));
  const s = await x.read();
  const built = corpusWorkspace(s, await readStored(clientReader(x.client), s));
  assert.ok(!built.left.some((l) => OLDER.includes(l.statement)));
  // A repair makes the same gap of the rebuilt folder, with what waits.
  const claimFiles = Object.entries(built.files).filter(([n]) => n.startsWith('claims/supplier-handbook')).map(([file, doc]) => ({ file, doc: YAML.parse(doc) }));
  const { ledgers } = account({ sources: [{ name: s.members[0].file, bytes: s.members[0].bytes }], claimFiles });
  assert.deepEqual(ledgers[0].units.find((y) => y.id === AT), u);

  const q = await seen(x, NEAR, sayAgain(NEAR), { request: SECOND, file: p.file, time: 2000 });
  assert.deepEqual(shownOf(q.briefs[0]), shownOf(p.briefs[0]));
  assert.ok(shownOf(q.briefs[0])['What stood here before'].some((l) => l.startsWith('By ID: ')));
  const done = await q.finish();
  assert.deepEqual([done.json.error, done.json.gaps, done.json.waiting, done.json.went], [undefined, [], [], [{ claim: 's01-c04', unit: AT }]]);
  const after = (await unitsOf(x)).get(AT);
  assert.deepEqual([after.state, after.waits, after.claims.length], ['claimed', undefined, 1]);
  assert.equal(verdictOf(x, 'claim', 's01-c04'), undefined);
  for (const n of OLDER) assert.deepEqual([x.get(CTX, 'Statement', n), about(x, n)], [undefined, []], n);
});

test('a passage that waits comes to the same end wherever its first or its second ask stops', async (t) => {
  for (const second of [false, true]) {
    const run = async (failAt) => {
      let [armed, writes] = [false, 0];
      let x;
      const none = () => { if (x && fileNow(x) !== 'handbook.md') for (const d of x.list('Statement')) if (OLDER.includes(d.spec.subject?.name)) assert.doesNotMatch(d.spec.object.name, /accepted/); };
      x = await setup(t, { htmlErrorFor: (m) => (armed && ['POST', 'DELETE'].includes(m) && ++writes > failAt ? 500 : 0) });
      let p = await plan(x, NEAR, timeout, { time: 1000 });
      if (second) {
        assert.equal((await p.finish()).isError, false);
        await ended(x, REQUEST);
        p = await plan(x, NEAR, sayAgain(NEAR), { request: SECOND, file: p.file, time: 2000 });
      }
      armed = true;
      const first = await p.finish();
      armed = false;
      if (second) none();
      if (failAt === Infinity) assert.equal(first.json.error, undefined);
      else {
        assert.equal(first.isError, true);
        assert.equal((await p.finish()).json.error, undefined, `after write ${failAt + 1}`);
      }
      none();
      return { state: stateOf(x), writes };
    };
    const clean = await run(Infinity);
    // Each write of the second ask. The first has one for each Verdict that is carried, and those are alike.
    for (let i = 0; i < clean.writes; i += second || i < 8 || i > clean.writes - 14 ? 1 : 5) assert.deepEqual((await run(i)).state, clean.state, `write ${i + 1} of ${clean.writes}`);
  }
});

test('what waits stays through other changes, and through another failed ask of a passage that changed again', async (t) => {
  // Something else changes first, and moves every unit.
  const moved = NEAR.replace('\n\n', `\n\n${FIRST}\n\n`);
  const x = await setup(t);
  const p = await seen(x, NEAR, timeout, { time: 1000 });
  await p.finish();
  await ended(x, REQUEST);
  const skip = () => ({ skipped: [{ unit: unitWith(FIRST, moved), reason: 'says nothing' }] });
  const q = await plan(x, moved, (b) => (asks(b.text, FIRST) ? skip() : { failure: 'model' }), { request: SECOND, time: 2000 });
  assert.equal(q.requests.length, 2, 'what changed, and what waits though it did not change');
  const two = (await q.finish()).json;
  assert.deepEqual([two.error, two.waiting], [undefined, [{ claim: 's01-c04', unit: unitWith(CHANGED, moved) }]]);
  await ended(x, SECOND);
  // Its ask failed again. The unit that the claim cites has another ID now.
  assert.deepEqual((await unitsOf(x)).get(unitWith(CHANGED, moved)).waits[0].claims, [{ id: 's01-c04', cites: [unitWith(SCOPE, moved)] }]);

  // Then the passage itself, and that ask fails too.
  const last = moved.replace(CHANGED, 'It replaces the 2025 edition.');
  const again = { text: 'It replaces the 2025 edition.', unit: unitWith('It replaces the 2025 edition.', last) };
  const r = await seen(x, last, timeout, { request: THIRD, time: 3000 });
  assert.deepEqual(shownOf(r.briefs[0])['What stood here before'].slice(0, -1), shownOf(p.briefs[0])['What stood here before']);
  assert.match(shownOf(r.briefs[0])['What stood here before'].at(-1), /^Earlier unit \S+: It replaces the 2024 edition\.$/);
  for (const k of ['Predicates', 'Classes', 'Kinds']) assert.deepEqual(shownOf(r.briefs[0])[k], shownOf(p.briefs[0])[k], k);
  assert.deepEqual((await r.finish()).json.waiting, [{ claim: 's01-c04', unit: again.unit }]);
  await ended(x, THIRD);
  for (const n of OLDER) assert.deepEqual([!!x.get(CTX, 'Statement', n), about(x, n)], [true, []], n);
  const FOURTH = REQUEST.replace(/1$/, '4');
  const s = await seen(x, last, ({ text }) => ({ claims: [{ unit: again.unit, evidence: 'It replaces the 2025 edition', context: [], statements: JSON.parse(/^By ID: (.+)$/m.exec(text)[1]) }] }), { request: FOURTH, file: r.file, time: 4000 });
  assert.deepEqual(shownOf(s.briefs[0]), shownOf(r.briefs[0]));
  assert.deepEqual([(await s.finish()).json.error, OLDER.filter((n) => x.get(CTX, 'Statement', n))], [undefined, []]);
});

for (const history of ['kept', 'deleted']) test(`a passage that is taken out of the source lets go of what waits for it, with the earlier requests ${history}`, async (t) => {
  const x = await setup(t);
  await (await plan(x, NEAR, timeout, { time: 1000 })).finish();
  await ended(x, REQUEST);
  // Without them, only the ledger tells what waited.
  if (history === 'deleted') for (const [k, d] of [...x.fake.store]) if (d.kind === 'Event') x.fake.store.delete(k);
  const without = NEAR.replace(` ${CHANGED}`, '').replace(`${CHANGED} `, '').replace(`${CHANGED}\n\n`, '');
  assert.ok(!without.includes(CHANGED));
  const q = await plan(x, without, () => ({ failure: 'none' }), { request: SECOND, time: 2000 });
  assert.equal(q.requests.length, 0);
  const { json } = await q.finish();
  assert.deepEqual([json.error, json.waiting, json.counts.statementsRemoved], [undefined, [], 2]);
  for (const n of OLDER) assert.deepEqual([x.get(CTX, 'Statement', n), about(x, n)], [undefined, []], n);
});

test('a status that eval gives a waiting Statement goes, and one that a person gives stays with it', async (t) => {
  for (const status of ['eval:auto-accepted', 'context:accepted']) {
    const x = await setup(t);
    const p = await plan(x, NEAR, timeout, { time: 1000 });
    const did = once(x, isVerdict, () => meanwhile(x, statusOf(REPLACES, status)));
    const { json } = await p.finish();
    did();
    const persons = status.startsWith('context');
    assert.deepEqual([json.error, about(x, REPLACES).filter((d) => !isLink(d)).length], [undefined, persons ? 1 : 0], status);
    assert.deepEqual(json.kept.map((k) => [k.statement, k.unit]), persons ? [[REPLACES, AT]] : []);
    await ended(x, REQUEST);
    const q = await plan(x, NEAR, sayAgain(NEAR), { request: SECOND, file: p.file, time: 2000 });
    const done = await q.finish();
    assert.equal(done.json.error, undefined);
    assert.equal(!!x.get(CTX, 'Statement', REPLACES), persons, status);
    if (persons) assert.ok([...(await unitsOf(x)).values()].some((u) => u.state === 'gap' && u.reason.includes(REPLACES)));
  }
});

test('a passage of an update that has been replaced is not asked about', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers, { time: 1000 });
  const file = `handbook.${sha(NEXT).slice(0, 8)}.md`;
  const asked = event(SECOND, 'TaskRequested', { task: 'update-corpus', refs: [ref(file)] });
  asked.spec.time = 2000;
  await x.put(asked);
  const [{ refs: [{ part }] }] = p.requests;
  const { json, isError } = await x.call('passage_brief', { part });
  assert.deepEqual([isError, json], [false, { unchecked: `${SECOND} asks for a newer version (${file}) of ${member}, so ${p.file} isn't taken` }]);
  assert.equal((await p.finish()).json.error, json.unchecked);
  // One whose plan failed replaces nothing.
  await x.put(event(`result-${SECOND}`, 'TaskFailed', {}));
  assert.ok((await x.call('passage_brief', { part })).json.text);
});

test('a write that the Chthonios server refuses stops the update, though something has its name by then', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEW, answers);
  // Something else takes the name of a new Statement just before it is written.
  let taken;
  x.gate.refuse = (_m, _p, doc) => {
    if (taken || doc.kind !== 'Statement' || !/^c-/.test(doc.metadata.name)) return false;
    taken = doc.metadata.name;
    meanwhile(x, { ...doc, spec: { ...doc.spec, object: { value: 'something else' } } });
    return true;
  };
  const { json } = await p.finish();
  assert.ok(taken);
  assert.match(json.error ?? '', /^not all Statements were stored: .*Run finish_update again$/s);
  assert.equal(fileNow(x), 'handbook.md');
});

test('what stood where a reply could not be read waits too', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEAR, sayAgain(NEAR), { time: 1000 });
  const got = x.get(CORE, 'Event', `result-${p.items[0]}`, REQUESTS);
  got.spec.context.answer = got.spec.context.answer.slice(0, -40);
  assert.deepEqual((await p.finish()).json.waiting, [{ claim: 's01-c04', unit: AT }]);
  for (const n of OLDER) assert.ok(x.get(CTX, 'Statement', n), n);
});

const HUMAN = { apiVersion: EVAL, kind: 'Evidence', metadata: { namespace: ns, name: 'craig-1' }, spec: { eval: { basedOn: { namespace: 'eval', apiVersion: EVAL, kind: 'Basis', name: 'human' } } } };
const linkBy = (statement, how = 'supports') => ({ apiVersion: CTX, kind: 'Statement', metadata: { namespace: ns, name: `craig-1-${how}-it` }, spec: {
  subject: { namespace: ns, apiVersion: EVAL, kind: 'Evidence', name: 'craig-1' }, predicate: { namespace: 'eval', apiVersion: 'owl.chthonios.org/v1', kind: 'ObjectProperty', name: how }, object: { namespace: ns, apiVersion: CTX, kind: 'Statement', name: statement } } });
const plain = (d) => ({ name: d.metadata.name, spec: d.spec });

test("while a Statement waits, a person's evidence is not linked to it, and the ledger says what was", async (t) => {
  for (const late of [false, true]) {
    const link = linkBy(REPLACES);
    const x = await setup(t, { extra: () => (late ? [HUMAN] : [HUMAN, link]) });
    const p = await plan(x, NEAR, timeout, { time: 1000 });
    const did = late ? once(x, isVerdict, () => meanwhile(x, link)) : () => {};
    const { json } = await p.finish();
    did();
    assert.equal(json.error, undefined);
    assert.deepEqual(json.waiting, [{ claim: 's01-c04', unit: AT, evidence: ['craig-1'] }]);
    assert.deepEqual([x.get(CTX, 'Statement', link.metadata.name), !!x.get(EVAL, 'Evidence', 'craig-1')], [undefined, true]);
    const recorded = async (text) => (await unitsOf(x)).get(unitWith(CHANGED, text)).waits.flatMap((w) => w.claims ?? []).flatMap((c) => c.links ?? []);
    assert.deepEqual(await recorded(NEAR), [plain(link)]);
    // Another update keeps the record.
    await ended(x, REQUEST);
    const moved = NEAR.replace('\n\n', `\n\n${FIRST}\n\n`);
    const q = await plan(x, moved, (b) => (asks(b.text, FIRST) ? { skipped: [{ unit: unitWith(FIRST, moved), reason: 'says nothing' }] } : { failure: 'model' }), { request: SECOND, time: 2000 });
    assert.deepEqual((await q.finish()).json.waiting.map((w) => w.evidence), [['craig-1']]);
    assert.deepEqual(await recorded(moved), [plain(link)]);
    // When the Statement goes at last, the evidence is named.
    await ended(x, SECOND);
    const r = await plan(x, moved, sayAgain(moved), { request: THIRD, file: q.file, time: 3000 });
    const done = (await r.finish()).json;
    assert.deepEqual([done.error, done.aboutWhatWent], [undefined, [{ evidence: 'craig-1', about: REPLACES }]]);
    assert.ok(x.get(EVAL, 'Evidence', 'craig-1'));
  }
});

test("a Statement that is held again has its person's link again, wherever the update stops", async (t) => {
  const NEARER = (b) => sayAgain(NEAR)(b);
  const run = async (failAt) => {
    let [armed, writes] = [false, 0];
    const x = await setup(t, { extra: () => [HUMAN], htmlErrorFor: (m) => (armed && ['POST', 'DELETE'].includes(m) && ++writes > failAt ? 500 : 0) });
    const said = [];
    const p = await plan(x, NEAR, (b) => { said.push(NEARER(b)); return said[0]; }, { time: 1000 });
    assert.equal((await p.finish()).json.error, undefined);
    await ended(x, REQUEST);
    const [claim] = (await unitsOf(x)).get(AT).claims;
    const link = linkBy(`${claim}-1`);
    await x.put(link);
    // The old words come back, but no model answers. Then the new ones do.
    const back = await plan(x, OLD, timeout, { request: SECOND, time: 2000 });
    const went = await back.finish();
    assert.deepEqual([went.json.error, went.json.waiting.map((w) => [w.claim, w.evidence])], [undefined, [[claim, ['craig-1']]]]);
    assert.equal(x.get(CTX, 'Statement', link.metadata.name), undefined);
    await ended(x, SECOND);
    const again = await plan(x, NEAR, () => said[0], { request: THIRD, time: 3000 });
    armed = true;
    const first = await again.finish();
    armed = false;
    if (failAt !== Infinity) assert.equal(first.isError, true);
    const { json } = failAt === Infinity ? first : await again.finish();
    assert.equal(json.error, undefined);
    assert.deepEqual((await unitsOf(x)).get(AT).claims, [claim]);
    assert.deepEqual(plain(x.get(CTX, 'Statement', link.metadata.name)).spec, link.spec, `write ${failAt}`);
    // A person who takes it away again isn't overruled by a second delivery.
    const state = stateOf(x);
    await ended(x, THIRD);
    x.fake.store.delete([...x.fake.store].find(([, d]) => d.metadata.name === link.metadata.name)[0]);
    assert.equal((await again.finish()).json.error, undefined);
    assert.equal(x.get(CTX, 'Statement', link.metadata.name), undefined);
    return { writes, state };
  };
  const clean = await run(Infinity);
  for (let i = 0; i < clean.writes; i += i < 8 || i > clean.writes - 14 ? 1 : 5) assert.deepEqual((await run(i)).state, clean.state, `write ${i + 1} of ${clean.writes}`);
});

test('an answer lets go of what waited, though the earlier requests are gone', async (t) => {
  const x = await setup(t);
  const p = await plan(x, NEAR, timeout, { time: 1000 });
  await p.finish();
  for (const [k, d] of [...x.fake.store]) if (d.kind === 'Event') x.fake.store.delete(k);
  const q = await plan(x, NEAR, sayAgain(NEAR), { request: SECOND, file: p.file, time: 2000 });
  assert.equal((await q.finish()).json.error, undefined);
  for (const n of OLDER) assert.deepEqual([x.get(CTX, 'Statement', n), about(x, n)], [undefined, []], n);
});

test('a gap with a reason of its own lets go of what waits at the next update', async (t) => {
  const x = await setup(t);
  await (await plan(x, NEAR, timeout, { time: 1000 })).finish();
  await ended(x, REQUEST);
  const m = (await x.read()).members.find((y) => y.ref.name === member);
  const ledger = structuredClone(m.ledger);
  ledger.units.find((u) => u.id === AT).reason = 'the edition it replaces is not in the corpus';
  await x.client.uploadBytes(ns, `${m.file}.${m.sha256.slice(0, 8)}.ledger.json`, Buffer.from(JSON.stringify(ledger)), 'application/json');
  const moved = NEAR.replace('\n\n', `\n\n${FIRST}\n\n`);
  const q = await plan(x, moved, () => ({ skipped: [{ unit: unitWith(FIRST, moved), reason: 'says nothing' }] }), { request: SECOND, time: 2000 });
  const { json } = await q.finish();
  assert.deepEqual([json.error, json.waiting], [undefined, []]);
  const u = (await unitsOf(x)).get(unitWith(CHANGED, moved));
  assert.deepEqual([u.state, u.waits, u.reason], ['gap', undefined, 'the edition it replaces is not in the corpus']);
  for (const n of OLDER) assert.equal(x.get(CTX, 'Statement', n), undefined, n);
});

test('a rebuilt folder names the claims that wait as taken, and a waiting Statement that a person decided on', async (t) => {
  const x = await setup(t, { extra: () => [statusOf(REPLACES, 'context:accepted')] });
  await (await plan(x, NEAR, timeout, { time: 1000 })).finish();
  const s = await x.read();
  const { files, left } = corpusWorkspace(s, await readStored(clientReader(x.client), s));
  assert.deepEqual(left.filter((l) => OLDER.includes(l.statement)), [{ statement: REPLACES, member, claim: 's01-c04', status: 'context:accepted', waits: true }]);
  const claimFiles = Object.entries(files).filter(([n]) => n.startsWith('claims/supplier-handbook')).map(([file, doc]) => ({ file, doc: YAML.parse(doc) }));
  const at = claimFiles.find(({ doc }) => doc.taken);
  assert.deepEqual(at.doc.taken, ['s01-c04']);
  const check = () => account({ sources: [{ name: s.members[0].file, bytes: s.members[0].bytes }], claimFiles }).errors;
  assert.deepEqual(check(), []);
  // A repair that answers the passage by hand.
  at.doc.gaps = at.doc.gaps.filter((g) => !g.waits);
  at.doc.claims.push({ id: 's01-c04', unit: AT, context: [], evidence: EDITION.evidence, status: 'accepted', statements: ['new'] });
  assert.deepEqual(check(), [`${at.file}: claim s01-c04 is taken: a Statement that waits for a passage's answer has it. Give this claim another ID`]);
  at.doc.claims.at(-1).id = 's01-c99';
  assert.deepEqual(check(), []);
});

test('a refused answer to a passage that is asked about again is applied once, whatever it cited', async (t) => {
  const far = unitWith('The Trust may, but need not, pay late invoices.');
  for (const wasCited of [true, false]) {
    const x = await setup(t);
    const p = await plan(x, NEW, (b) => (asks(b.text, ADDED) || asks(b.text, CHANGED) ? { failure: 'model' } : answers(b)), { time: 1000 });
    await p.finish();
    await ended(x, REQUEST);
    if (wasCited) {
      const m = (await x.read()).members.find((y) => y.ref.name === member);
      const ledger = structuredClone(m.ledger);
      ledger.units.find((u) => u.id === unitWith(CHANGED)).waits.flatMap((w) => w.claims ?? [])[0].cites.push(far);
      await x.client.uploadBytes(ns, `${m.file}.${m.sha256.slice(0, 8)}.ledger.json`, Buffer.from(JSON.stringify(ledger)), 'application/json');
    }
    // One part has a claim that no term can say, and the other's answer is cut off.
    const q = await plan(x, NEW, (b) => (asks(b.text, CHANGED)
      ? { claims: [{ unit: unitWith(CHANGED), evidence: EDITION.evidence, context: [far], statements: [{ subject: 'supplier-handbook', predicate: 'no-such-term', object: 'supplier' }] }] } : answers(b)), { request: SECOND, file: p.file, time: 2000 });
    const got = x.get(CORE, 'Event', `result-${q.items[q.requests.findIndex((r) => r.refs[0].part.includes(unitWith(ADDED)))]}`, REQUESTS);
    got.spec.context.answer = got.spec.context.answer.slice(0, -40);
    const first = (await q.finish()).json;
    assert.equal(first.error, undefined);
    const reason = (await unitsOf(x)).get(unitWith(CHANGED)).reason;
    assert.match(reason, wasCited ? /no-such-term/ : /isn't a unit it was shown/);
    // Another update brings the corpus a new term, so the briefs aren't what they were.
    const term = [...x.fake.store.values()].find((d) => d.metadata.name === 'bearer');
    meanwhile(x, { ...term, spec: { ...term.spec, rdfs: { ...term.spec.rdfs, label: { value: 'something else', language: 'en' } } } });
    const state = stateOf(x);
    assert.equal((await q.finish()).json.error, undefined, String(wasCited));
    assert.deepEqual(stateOf(x), state);
  }
});

// The handbook's rules and the exception below them, which each earlier claim cites. Each answer says a rule as it was, and cites
// only what cite gives.
const RULE = 'keep a named contact';
const RULE2 = 'keep two named contacts';
const RULE3 = 'keep three named contacts';
// The rule on telling the Trust, by post now.
const byPost = (source) => source.replace('in writing', 'by post');
const POST = splitUnits(byPost(OLD)).find((u) => u.text.startsWith('tell the Trust when')).text;
const EXCEPT = 'Nothing in the list above applies to a supplier paid less than £1,000 a year.';
const EXCEPT2 = EXCEPT.replace('1,000', '2,000');
const handbook = (rule, except) => OLD.replace(RULE, rule).replace(EXCEPT, except);
const says = (source, { cite = () => false, fail = () => false } = {}) => ({ text }) => {
  if (fail(text)) return { failure: 'model' };
  const [claims, skipped] = [[], []];
  const except = splitUnits(source).find((u) => u.text.startsWith('Nothing in the list')).id;
  const [any] = [...text.matchAll(/^By ID: (.+)$/gm)].map((m) => JSON.parse(m[1]));
  for (const l of partsOf(text, 'The passages')) {
    const [, unit, , words] = /^Unit (\S+), (.*?), lines \S+: (.*)$/.exec(l);
    if (!/^(keep|review|tell) /.test(words) || !any) { skipped.push({ unit, reason: 'not said here' }); continue; }
    // Two claims of it, which say different things.
    for (const n of [0, 1]) claims.push({ unit, evidence: words, context: cite(words, n) ? [except] : [], statements: any.slice(n, n + 2) });
  }
  return { claims, skipped };
};
// Whether each claim on a passage cites another, by the claims' order.
async function citing(x, source, words, cited) {
  const units = await unitsOf(x);
  const by = units.get(unitWith(cited, source)).citedBy ?? [];
  return units.get(unitWith(words, source)).claims.map((c) => by.includes(c));
}

test('each new claim cites what the earlier claims in its place cited, so that a judge reads a rule with its exception', async (t) => {
  // As in the live trial: one rule changes, one is new, and one is as it was but is asked about again.
  const REVIEW = 'review their safety plan every year';
  const source = byPost(OLD).replace(`- ${RULE}`, `- ${RULE}\n- ${REVIEW}`);
  const x = await setup(t);
  // One claim of the changed rule cites the exception itself, which says nothing of the other.
  const { json } = await (await plan(x, source, says(source, { cite: (words, n) => words.startsWith('tell') && n === 0 }))).finish();
  assert.deepEqual([json.error, json.problems], [undefined, []]);
  for (const words of [RULE, POST, REVIEW]) assert.deepEqual(await citing(x, source, words, EXCEPT), [true, true], words);
  assert.ok(json.counts.citationsAdded >= 5);
  const by = (await unitsOf(x)).get(unitWith(EXCEPT, source)).citedBy;
  assert.equal(by.length, new Set(by).size, 'each once');
  // The judge's text has it.
  const s = await x.read();
  const [claim] = (await unitsOf(x)).get(unitWith(REVIEW, source)).claims;
  assert.match(writeClaim(s, member, claim).text, new RegExp(`^Context ${unitWith(EXCEPT, source)}, lines .*: Nothing in the list above`, 'm'));
  assert.equal((await x.call('corpus_report', {})).json.lost, undefined);
});

test('an exception that changed too, alone or with its rule, is cited for the claims that leave it out', async (t) => {
  for (const rule of [RULE, RULE2]) {
    const source = handbook(rule, EXCEPT2);
    const x = await setup(t);
    assert.equal((await (await plan(x, source, says(source))).finish()).json.error, undefined);
    assert.deepEqual(await citing(x, source, rule, EXCEPT2), [true, true], rule);
  }
});

test('what the earlier claims cited is cited after a part without an answer too, on each passage that took their place', async (t) => {
  const source = byPost(handbook(RULE2, EXCEPT2));
  const x = await setup(t);
  const p = await plan(x, source, () => ({ failure: 'model' }), { time: 1000 });
  assert.equal((await p.finish()).json.error, undefined);
  await ended(x, REQUEST);
  const q = await plan(x, source, says(source), { request: SECOND, file: p.file, time: 2000 });
  assert.equal((await q.finish()).json.error, undefined);
  for (const words of [RULE2, POST]) assert.deepEqual(await citing(x, source, words, EXCEPT2), [true, true], words);
  assert.deepEqual(await citing(x, source, RULE2, RULE2), [false, false], 'not itself');
  const state = stateOf(x);
  assert.equal((await q.finish()).json.error, undefined);
  assert.deepEqual(stateOf(x), state);
});

test('a citation that code gave stays when the rule changes again', async (t) => {
  const x = await setup(t);
  const two = handbook(RULE2, EXCEPT);
  await (await plan(x, two, says(two), { time: 1000 })).finish();
  await ended(x, REQUEST);
  const three = handbook(RULE3, EXCEPT2);
  assert.equal((await (await plan(x, three, says(three), { request: SECOND, time: 2000 })).finish()).json.error, undefined);
  assert.deepEqual(await citing(x, three, RULE3, EXCEPT2), [true, true]);
});

test('a ledger that has the lost of an earlier toolkit is read, and the next one has none', async (t) => {
  for (const again of [false, true]) {
    const x = await setup(t);
    const p = await plan(x, NEW, (b) => (asks(b.text, ADDED) ? { failure: 'model' } : answers(b)), { time: 1000 });
    await p.finish();
    await ended(x, REQUEST);
    const m = (await x.read()).members.find((y) => y.ref.name === member);
    const ledger = structuredClone(m.ledger);
    ledger.units.find((u) => u.claims).lost = [{ unit: ledger.units.at(-1).id, text: 'x' }];
    await x.client.uploadBytes(ns, `${m.file}.${m.sha256.slice(0, 8)}.ledger.json`, Buffer.from(JSON.stringify(ledger)), 'application/json');
    assert.equal((await x.call('corpus_report', {})).isError, false);
    const next = again ? NEW : NEW.replace('\n\n', '\n\nIt has a new line.\n\n');
    const q = await plan(x, next, (b) => (asks(b.text, 'It has a new line.') ? { skipped: [...b.text.matchAll(/^Unit (\S+),/gm)].map(([, unit]) => ({ unit, reason: 'says nothing' })) } : { failure: 'model' }), { request: SECOND, time: 2000, ...(again && { file: p.file }) });
    assert.equal((await q.finish()).json.error, undefined);
    assert.ok([...(await unitsOf(x)).values()].every((u) => !u.lost), String(again));
  }
});

test('what a brief had no room for is told to a person, until the passage is asked about again or a repair clears it', async (t) => {
  // 8 long passages, of 25 KB each, so that the ones that ask about them fit.
  const long = Array.from({ length: 8 }, (_, i) => `Line ${i} says ${'something '.repeat(2500)}at length.`);
  const source = handbook(RULE2, `${long.join('\n\n')}\n\n${EXCEPT}`);
  const x = await setup(t);
  const answer = says(source, { cite: () => true });
  const { json } = await (await plan(x, source, (b) => { assert.deepEqual(Object.keys(b), ['text', 'revision']); return answer(b); }, { time: 1000 })).finish();
  assert.equal(json.error, undefined);
  const at = unitWith(RULE2, source);
  const own = json.problems.filter((p) => p.unit === at);
  const [, count, last] = /^the model wasn't shown (\d+) passages? that may limit what it says here, for want of room: (?:\S+ to )?(\S+)\. Read them beside the claims\. If one limits what the claims say, correct them$/.exec(own[0].reason);
  assert.ok(own.length === 1 && Number(count) > 0 && Number(count) < 8);
  assert.equal(last, unitWith(long[7], source));
  const report = async () => (await x.call('corpus_report', {})).json;
  const first = await report();
  assert.deepEqual(first.leftOut, [{ member, unit: at, reason: own[0].reason }]);
  assert.match(first.text, /^- 1 passage whose brief left something out: /m);
  assert.ok(first.text.includes(`Left out of a brief for want of room:\n- ${member}, unit ${at}: ${own[0].reason}.\n`));

  // It moves with the passages, and a rebuilt folder has it.
  await ended(x, REQUEST);
  const moved = source.replace('\n\n', `\n\n${FIRST}\n\n`);
  const again = (await (await plan(x, moved, () => ({ skipped: [{ unit: unitWith(FIRST, moved), reason: 'says nothing' }] }), { request: SECOND, time: 2000 })).finish()).json;
  assert.deepEqual([again.error, again.problems], [undefined, []]);
  const [now] = (await report()).leftOut;
  assert.equal(now.unit, unitWith(RULE2, moved));
  assert.ok(now.reason.includes(unitWith(long[7], moved)));
  const s = await x.read();
  const m = s.members.find((y) => y.ref.name === member);
  const { files } = corpusWorkspace(s, await readStored(clientReader(x.client), s));
  const rebuilt = (change) => {
    const claimFiles = Object.entries(files).filter(([n]) => n.startsWith('claims/supplier-handbook')).map(([file, doc]) => ({ file, doc: YAML.parse(doc) }));
    change(claimFiles.find(({ doc }) => doc.leftOut).doc);
    return account({ sources: [{ name: m.file, bytes: m.bytes }], claimFiles }).ledgers[0].units;
  };
  assert.deepEqual(rebuilt(() => {}), m.ledger.units);
  assert.ok(rebuilt((doc) => { delete doc.leftOut; }).every((u) => !u.leftOut));

  // The next ask has room for all of it.
  await ended(x, SECOND);
  const short = handbook(RULE3, EXCEPT);
  assert.equal((await (await plan(x, short, says(short, { cite: () => true }), { request: THIRD, time: 3000 })).finish()).json.error, undefined);
  assert.equal((await report()).leftOut, undefined);
});

for (const told of [true, false]) test(`a passage that waits is asked about by any update of its source${told ? ', with what a person said' : ''}`, async (t) => {
  const moved = NEW.replace('\n\n', '\n\nIt has a new line.\n\n');
  const x = await setup(t);
  await (await plan(x, NEW, (b) => (asks(b.text, CHANGED) ? { failure: 'model' } : answers(b)), { time: 1000 })).finish();
  await ended(x, REQUEST);
  const m = (await x.read()).members.find((y) => y.ref.name === member);
  const ledger = structuredClone(m.ledger);
  if (told) ledger.units.find((u) => u.id === unitWith(CHANGED)).reason += '; For a person: a person said of the earlier version: It leaves out the year.';
  await x.client.uploadBytes(ns, `${m.file}.${m.sha256.slice(0, 8)}.ledger.json`, Buffer.from(JSON.stringify(ledger)), 'application/json');
  const briefs = [];
  const q = await plan(x, moved, (b) => {
    briefs.push(b.text);
    const units = [...b.text.matchAll(/^Unit (\S+), .*?: (.*)$/gm)].map(([, unit, words]) => ({ unit, words }));
    return { claims: units.filter((u) => u.words === CHANGED).map(({ unit }) => ({ unit, evidence: EDITION.evidence, context: [], statements: JSON.parse(/^By ID: (.+)$/m.exec(b.text)[1]) })),
      skipped: units.filter((u) => u.words !== CHANGED).map(({ unit }) => ({ unit, reason: 'says nothing' })) };
  }, { request: SECOND, time: 2000 });
  assert.ok(briefs.some((b) => asks(b, CHANGED) && b.includes('It leaves out the year.') === told));
  const { json } = await q.finish();
  assert.deepEqual([json.error, json.waiting], [undefined, []]);
  const u = (await unitsOf(x)).get(unitWith(CHANGED, moved));
  assert.deepEqual([u.state, u.waits], ['claimed', undefined]);
});

test('asking again about a waiting exception leaves the rules that cite it as they are, however often it fails', async (t) => {
  const id = (n) => REQUEST.replace(/1$/, String(n));
  const start = handbook(RULE2, EXCEPT2);
  const lines = ['One new line.', 'Another new line.', 'A third new line.'];
  const versions = lines.map((_, i) => start.replace('\n\n', `\n\n${lines.slice(0, i + 1).join('\n\n')}\n\n`));
  const x = await setup(t);
  // The rules are answered, and the exception isn't.
  await (await plan(x, start, says(start, { fail: (b) => asks(b, EXCEPT2) }), { time: 1000 })).finish();
  await ended(x, REQUEST);
  // What the rules, and what waits, look like in a version, without the units' IDs.
  const seenIn = async (source) => {
    const units = await unitsOf(x);
    const textOf = new Map(splitUnits(source).map((u) => [u.id, u.text]));
    const rule = units.get(unitWith(RULE2, source));
    const gap = units.get(unitWith(EXCEPT2, source));
    return { claims: rule.claims, cited: rule.claims.map((c) => gap.citedBy?.includes(c)), state: rule.state, gap: gap.state, reason: gap.reason,
      waits: [...units.values()].filter((u) => u.waits).map((u) => [textOf.get(u.id), u.waits.map((w) => [w.text, w.claims?.map((c) => [c.id, c.cites.map((y) => textOf.get(y))])])]) };
  };
  const first = await seenIn(start);
  assert.deepEqual([first.cited, first.gap], [[true, true], 'gap']);
  for (const v of verdictsOf(await x.read())) await x.put({ ...v, metadata: { ...v.metadata, namespace: ns } });
  const rows = (await x.read()).statements.length;

  for (const [i, source] of versions.entries()) {
    const answered = i === 2;
    const n = i + 2;
    const briefs = [];
    const q = await plan(x, source, (b) => {
      briefs.push(b.text);
      if (!asks(b.text, EXCEPT2)) return { skipped: [{ unit: unitWith(lines[i], source), reason: 'says nothing' }] };
      if (!answered) return { failure: 'model' };
      const statements = JSON.parse(/^By ID: (.+)$/m.exec(b.text)[1]).slice(0, 1);
      return { claims: [{ unit: unitWith(EXCEPT2, source), evidence: EXCEPT2, context: [], statements }],
        skipped: [...b.text.matchAll(/^Unit (\S+),/gm)].map(([, unit]) => ({ unit, reason: 'says nothing' })).filter((u) => u.unit !== unitWith(EXCEPT2, source)) };
    }, { request: id(n), time: n * 1000 });
    assert.equal(q.requests.length, 2, 'the new line, and what waits');
    assert.ok(!briefs.some((b) => asks(b, RULE2)));
    const { json } = await q.finish();
    assert.equal(json.error, undefined);
    const now = await seenIn(source);
    assert.deepEqual([now.claims, now.cited, now.state], [first.claims, [true, true], 'claimed'], `update ${n}`);
    assert.equal(verdictOf(x, 'claim', first.claims[0])?.spec.eval.sourceDigest, sha(source), 'its Verdict is carried');
    if (answered) assert.deepEqual([now.gap, now.waits, json.waiting], ['claimed', [], []]);
    else {
      assert.deepEqual([now.gap, now.reason, now.waits], ['gap', first.reason, first.waits], 'nothing grows');
      assert.equal((await x.read()).statements.length, rows);
    }
    await ended(x, id(n));
  }
});

test("a person's words on a waiting passage reopen what cites it, and those that its gap has already do not", async (t) => {
  const start = handbook(RULE2, EXCEPT2);
  const next = start.replace('\n\n', '\n\nOne new line.\n\n');
  for (const how of ['gap', 'Verdict']) {
    const x = await setup(t);
    await (await plan(x, start, says(start, { fail: (b) => asks(b, EXCEPT2) }), { time: 1000 })).finish();
    await ended(x, REQUEST);
    const at = unitWith(EXCEPT2, start);
    if (how === 'gap') {
      const m = (await x.read()).members.find((y) => y.ref.name === member);
      const ledger = structuredClone(m.ledger);
      ledger.units.find((u) => u.id === at).reason += '; For a person: a person said of the earlier version: It leaves out the year.';
      await x.client.uploadBytes(ns, `${m.file}.${m.sha256.slice(0, 8)}.ledger.json`, Buffer.from(JSON.stringify(ledger)), 'application/json');
    } else {
      const [v] = verdictsOf(await x.read()).filter((y) => y.spec.eval.unit);
      const written = writeUnit(await x.read(), member, at);
      await x.put({ ...v, metadata: { namespace: ns, name: verdictName('complete', member, at) }, spec: { ...v.spec, rdfs: { comment: { value: 'It leaves out the year.', language: 'en' } },
        eval: { ...v.spec.eval, unit: at, answer: 'incomplete', judgedBy: 'person', sourceDigest: written.sourceDigest, revisions: JSON.stringify(written.statements), judgedText: written.text } } });
    }
    const briefs = [];
    const q = await plan(x, next, (b) => { briefs.push(b.text); return { failure: 'model' }; }, { request: SECOND, time: 2000 });
    assert.ok(briefs.some((b) => asks(b, EXCEPT2) && b.includes('It leaves out the year.')), how);
    assert.equal(briefs.some((b) => asks(b, RULE2)), how === 'Verdict', how);
    const { json } = await q.finish();
    assert.equal(json.error, undefined);
    // The words stay in the passage's own gap, though a claim cites it.
    assert.match((await unitsOf(x)).get(unitWith(EXCEPT2, next)).reason, /It leaves out the year\./, how);
  }
});

test('what a person decided on a waiting passage is said in its own gap, though a claim cites it, each time that it fails', async (t) => {
  const start = handbook(RULE2, EXCEPT2);
  const x = await setup(t);
  await (await plan(x, start, says(start, { fail: (b) => asks(b, EXCEPT2) }), { time: 1000 })).finish();
  await ended(x, REQUEST);
  const [held] = (await unitsOf(x)).get(unitWith(EXCEPT2, start)).waits.flatMap((w) => w.claims ?? []).filter((c) => c.id === 's02-c09');
  const { metadata: { name } } = x.list('Statement').find((d) => d.metadata.annotations?.[CLAIM] === held.id);
  await x.put(statusOf(name, 'context:accepted'));
  for (const [i, line] of ['One new line.', 'Another new line.'].entries()) {
    const next = start.replace('\n\n', `\n\n${line}\n\n`);
    const request = REQUEST.replace(/1$/, String(i + 2));
    const { json } = await (await plan(x, next, () => ({ failure: 'model' }), { request, time: (i + 2) * 1000 })).finish();
    assert.equal(json.error, undefined);
    const at = unitWith(EXCEPT2, next);
    assert.deepEqual(json.kept.filter((k) => k.statement === name).map((k) => k.unit), [at], line);
    assert.equal((await unitsOf(x)).get(at).reason.split(`the Statement ${name},`).length, 2, 'said once');
    await ended(x, request);
  }
});

// The exception changes, and the rules that cite it don't. Every claim on them had passed. each(unit, words) gives what an answer
// says of a passage.
const LIMITED = handbook(RULE, EXCEPT2);
const RULES = ['s02-c04', 's02-c05', 's02-c06', 's02-c07', 's02-c08'];
const gapFor = (unit) => ({ gaps: [{ unit, reason: 'no term for a contact' }] });
const saying = (each) => ({ text }) => {
  const out = { claims: [], skipped: [], gaps: [], things: [] };
  for (const l of partsOf(text, 'The passages')) {
    const [, unit, , words] = /^Unit (\S+), (.*?), lines \S+: (.*)$/.exec(l);
    for (const [k, v] of Object.entries(each(unit, words, text))) out[k].push(...v);
  }
  return out;
};
const CONTACT = unitWith(RULE, LIMITED);
const TELL = splitUnits(LIMITED).find((u) => u.text.startsWith('tell the Trust when')).id;
const LEAD = unitWith('Suppliers should:', LIMITED);
const ofClaim = (x, claim) => x.list('Statement').filter((d) => d.metadata.annotations?.[CLAIM] === claim).map((d) => d.metadata.name);

test('claims that had passed stay when only what they depend on changed, and the answer can take the place of none', async (t) => {
  const x = await setup(t);
  const before = Object.fromEntries(RULES.map((c) => [c, ofClaim(x, c)]));
  // A gap, a skip, a refused claim beside a good one, and nothing at all.
  const good = (unit, words, name) => ({ unit, evidence: words, context: [], statements: [{ subject: name, predicate: 'rdf:type', object: 'Provision' }] });
  const p = await plan(x, LIMITED, saying((unit, words) => (unit === CONTACT ? gapFor(unit)
    : unit === TELL ? { claims: [good(unit, words, 'unused-thing'), { ...good(unit, words, 'unused-thing'), evidence: 'not there' }], things: [{ id: 'unused-thing', kind: 'prov.chthonios.org/v1/Entity', label: 'Unused' }] }
      : words.startsWith('public') ? { skipped: [{ unit, reason: 'not said here' }] }
        : words === EXCEPT2 ? { claims: [{ ...good(unit, words, 'supplier-handbook'), statements: [{ subject: 'supplier-handbook', predicate: 'dcterms:replaces', object: 'supplier-handbook-2023' }] }] } : {})));
  const { json } = await p.finish();
  assert.equal(json.error, undefined);
  assert.deepEqual(json.gaps, []);
  assert.deepEqual(json.stayed.map((s) => [s.claims, s.reason.split(':')[0]]), [
    [['s02-c04'], 'no term for a contact'], [['s02-c05', 's02-c06'], json.stayed[1].reason.split(':')[0]], [['s02-c07'], 'skipped'], [['s02-c08'], 'the answer says nothing of it']]);
  assert.match(json.stayed[1].reason, /isn't in the unit/);
  assert.deepEqual(json.went.map((w) => w.claim), ['s02-c09']);
  assert.equal(json.counts.claims, 1);

  const units = await unitsOf(x);
  assert.deepEqual([units.get(CONTACT).state, units.get(CONTACT).reason, units.get(CONTACT).claims], ['claimed', undefined, ['s02-c04']]);
  assert.deepEqual(units.get(TELL).claims, ['s02-c05', 's02-c06'], 'none of the answer\'s');
  assert.equal(units.get(LEAD).state, 'claimed', 'a lead-in stays for the claims that cite it');
  const by = units.get(unitWith(EXCEPT2, LIMITED)).citedBy;
  for (const c of RULES) {
    assert.ok(by.includes(c), c);
    assert.deepEqual(ofClaim(x, c), before[c]);
    for (const n of before[c]) assert.deepEqual(about(x, n).map(isLink), plainType(x.get(CTX, 'Statement', n)) ? [false, true] : [true], 'its link, and the status of a type');
  }
  assert.equal(x.get('prov.chthonios.org/v1', 'Entity', 'unused-thing'), undefined);
  // A judge reads each again, with the exception as it is now.
  const items = (await x.call('corpus_work', {})).json.items.filter((i) => i.member === member);
  for (const c of RULES) assert.ok(items.some((i) => i.claim === c), c);
  assert.ok(items.some((i) => i.unit === CONTACT));
  assert.match(writeClaim(await x.read(), member, 's02-c04').text, /2,000 a year/);
  // Again, nothing is different.
  const state = stateOf(x);
  const second = (await p.finish()).json;
  assert.deepEqual([second.stayed, second.error], [json.stayed, undefined]);
  assert.deepEqual(stateOf(x), state);
});

test('a claim goes with a gap when a person found a fault, when it had not passed or did not stand, or when what it cites is gone', async (t) => {
  const gone = OLD.replace(`${EXCEPT}\n\n`, '');
  assert.ok(gone !== OLD);
  const refutes = () => [linkBy(ofClaimIn('s02-c04'), 'refutes')];
  const ofClaimIn = (c) => handbookServed().resources.find((r) => r.metadata.annotations?.[CLAIM] === c).metadata.name;
  const of = (s, k, id) => ({ ...verdictsOf(s).find((v) => v.spec.eval[k] === id && v.metadata.name.includes(`-${member}-`)) });
  const at = (s, k, id, how) => { const v = how(of(s, k, id)); return { ...v, metadata: { ...v.metadata, namespace: ns } }; };
  const cases = {
    'a person said that the claim is wrong': [LIMITED, (s) => [at(s, 'claim', 's02-c04', (v) => byPerson(v, 'contradicted', 'Two contacts.'))]],
    'a person said that the passage is incomplete': [LIMITED, (s) => [at(s, 'unit', unitWith(RULE, OLD), (v) => byPerson(v, 'incomplete', 'It is named.'))]],
    'a judge had not passed it': [LIMITED, (s) => [at(s, 'claim', 's02-c04', (v) => ({ ...v, spec: { ...v.spec, eval: { ...v.spec.eval, answer: 'overstated' } } }))]],
    'evidence refutes it': [LIMITED, refutes],
    'what it cites is gone': [gone, () => []],
  };
  for (const [what, [source, extra]] of Object.entries(cases)) {
    const x = await setup(t, { extra });
    const { json } = await (await plan(x, source, saying((unit) => gapFor(unit)))).finish();
    assert.equal(json.error, undefined, what);
    const u = (await unitsOf(x)).get(unitWith(RULE, source));
    assert.deepEqual([u.state, u.claims], ['gap', undefined], what);
    assert.ok(json.went.some((w) => w.claim === 's02-c04'), what);
    assert.ok(!json.stayed.some((s) => s.claims.includes('s02-c04')), what);
  }
});

test('claims that had passed stay after a part without an answer too, wherever the update stops', async (t) => {
  const run = async (failAt) => {
    let [armed, writes] = [false, 0];
    const x = await setup(t, { extra: () => [HUMAN, linkBy(handbookServed().resources.find((r) => r.metadata.annotations?.[CLAIM] === 's02-c04').metadata.name)],
      htmlErrorFor: (m) => (armed && ['POST', 'DELETE'].includes(m) && ++writes > failAt ? 500 : 0) });
    const linksOn = (c) => ofClaim(x, c).flatMap((n) => about(x, n)).filter(isLink).map(plain).sort((a, b) => (a.name < b.name ? -1 : 1));
    const had = Object.fromEntries(RULES.map((c) => [c, linksOn(c)]));
    const p = await plan(x, LIMITED, timeout, { time: 1000 });
    assert.equal((await p.finish()).json.error, undefined);
    await ended(x, REQUEST);
    for (const n of ofClaim(x, 's02-c04')) assert.deepEqual(about(x, n), []);
    const q = await plan(x, LIMITED, saying((unit) => gapFor(unit)), { request: SECOND, file: p.file, time: 2000 });
    armed = true;
    const first = await q.finish();
    armed = false;
    const { json } = failAt === Infinity ? first : await q.finish();
    assert.equal(first.isError, failAt !== Infinity);
    assert.equal(json.error, undefined);
    assert.ok(json.stayed.some((s) => s.claims.includes('s02-c04')));
    assert.deepEqual([json.waiting, json.counts.claims, json.went.map((w) => w.claim)], [[], 0, failAt === Infinity ? ['s02-c09'] : json.went.map((w) => w.claim)]);
    const units = await unitsOf(x);
    assert.deepEqual([units.get(CONTACT).state, units.get(CONTACT).claims, units.get(CONTACT).waits], ['claimed', ['s02-c04'], undefined]);
    assert.equal(units.get(LEAD).state, 'claimed');
    for (const c of RULES) {
      assert.deepEqual(linksOn(c), had[c], c);
      for (const n of ofClaim(x, c)) assert.deepEqual(about(x, n).filter((d) => !isLink(d)).map((d) => d.spec.object.name), ['candidate'], n);
    }
    return { state: stateOf(x), writes };
  };
  const clean = await run(Infinity);
  for (let i = 0; i < clean.writes; i += i < 8 || i > clean.writes - 8 ? 1 : 4) assert.deepEqual((await run(i)).state, clean.state, `write ${i + 1} of ${clean.writes}`);
});

test('a claim that stays cites a new passage that now stands between it and what it cites', async (t) => {
  const NEWER = 'A small supplier is exempt from all of it.';
  const source = OLD.replace(`\n${EXCEPT}`, `\n${NEWER}\n\n${EXCEPT}`);
  const x = await setup(t);
  const { json } = await (await plan(x, source, saying((unit) => gapFor(unit)))).finish();
  assert.equal(json.error, undefined);
  assert.ok(json.stayed.some((s) => s.claims.includes('s02-c04')));
  assert.ok((await unitsOf(x)).get(unitWith(NEWER, source)).citedBy.includes('s02-c04'));
  assert.match(writeClaim(await x.read(), member, 's02-c04').text, /A small supplier is exempt/);
});

test('a write or a delete that fails for the moment is tried again, one that is refused is not, and a lasting failure says what to do', async (t) => {
  const run = async (failing) => {
    let [armed, writes, asked] = [false, 0, 0];
    const x = await setup(t, { htmlErrorFor: (m) => {
      if (!armed || !['POST', 'DELETE'].includes(m)) return 0;
      asked += 1;
      return failing(m, asked, () => { writes += 1; return writes; });
    } });
    const p = await plan(x, NEW, answers);
    armed = true;
    const first = await p.finish();
    armed = false;
    return { x, p, first, asked };
  };
  const clean = await run(() => 0);
  // Each delete fails twice, and then each write.
  for (const which of ['DELETE', 'POST']) {
    let left = 2;
    const { x, first } = await run((m) => { if (m !== which) return 0; if (left) { left -= 1; return 500; } left = 2; return 0; });
    assert.equal(first.json.error, undefined, which);
    assert.deepEqual(stateOf(x), stateOf(clean.x), which);
    assert.ok(first.json.check);
  }
  for (const [status, tries] of [[500, 4], [503, 4], [403, 1]]) {
    let n = 0;
    const { x, p, first } = await run((m) => { if (m !== 'DELETE') return 0; n += 1; return status; });
    assert.equal(first.isError, true);
    assert.equal(n, tries, String(status));
    assert.equal(/It was tried 4 times\. Give the same file again to finish the update/.test(first.json.error), tries > 1, first.json.error);
    assert.equal((await p.finish()).json.error, undefined);
    assert.deepEqual(stateOf(x), stateOf(clean.x));
  }
});

test('a write whose reply was lost is not done over what somebody else has stored since', async (t) => {
  // The Verdict of a person comes between the failure and the next try, under a name that nothing had.
  const x = await setup(t);
  const p = await plan(x, NEW, answers);
  const { post } = ChthoniosClient.prototype;
  t.after(() => { ChthoniosClient.prototype.post = post; });
  let name;
  let events = 0;
  ChthoniosClient.prototype.post = async function lost(...args) {
    const doc = args[2];
    if (doc?.kind === 'Verdict' && !name && !x.get(EVAL, 'Verdict', doc.metadata.name)) {
      ({ name } = doc.metadata);
      meanwhile(x, byPerson(doc, 'contradicted', 'Mine.'));
      throw new ChthoniosError('POST -> request failed: socket hang up', { status: 0 });
    }
    if (doc?.kind === 'Event') {
      events += 1;
      await post.apply(this, args);
      throw new ChthoniosError('POST -> request failed: socket hang up', { status: 0 });
    }
    return post.apply(this, args);
  };
  const { json } = await p.finish();
  assert.equal(json.error, undefined);
  assert.ok(name);
  assert.equal(x.get(EVAL, 'Verdict', name).spec.rdfs.comment.value, 'Mine.');
  assert.equal(events, 1, 'the check is requested once');
});

test('an answer gives a thing that only the replaced claims used a new label, and a judge reads that', async (t) => {
  const source = byPost(OLD);
  const at = unitWith(POST, source);
  const label = 'by post';
  const x = await setup(t);
  const thing = 'in-writing';
  const { kind, apiVersion } = x.snapshot.statements.find((s) => s.object.name === thing).object;
  const [had] = [x.get(apiVersion, kind, thing)];
  let brief;
  const p = await plan(x, source, saying((unit, words, text) => {
    if (unit !== at) return gapFor(unit);
    brief = text;
    return { claims: [{ unit, evidence: 'by post', context: [], statements: JSON.parse([...text.matchAll(/^By ID: (.+)$/gm)].map((m) => m[1]).find((l) => l.includes(`"${thing}"`))) }],
      things: [{ id: thing, kind: `${apiVersion}/${kind}`, label }] };
  }));
  assert.match(brief, new RegExp(`Only these claims use the things .*\`${thing}\``));
  const { json } = await p.finish();
  assert.equal(json.error, undefined);
  const [claim] = (await unitsOf(x)).get(at).claims;
  const text = writeClaim(await x.read(), member, claim).text;
  assert.match(text, /\| manner \| by post$/m);
  assert.doesNotMatch(text, /in.writing/);
  assert.deepEqual(x.get(apiVersion, kind, thing), had, 'the earlier thing is as it was');
  assert.deepEqual(x.list(kind).filter((d) => d.metadata.name.startsWith(`${thing}-`)).map((d) => d.spec.rdfs.label.value), [label]);
  assert.ok(!json.staleLabels.some((l) => JSON.stringify(l).includes(thing)));
  const state = stateOf(x);
  assert.equal((await p.finish()).json.error, undefined);
  assert.deepEqual(stateOf(x), state);
});

test('a new passage between a claim and what it cites is still cited when the first ask got no answer', async (t) => {
  const NEWER = 'A small supplier is exempt from all of it.';
  const source = OLD.replace(`\n${EXCEPT}`, `\n${NEWER}\n\n${EXCEPT}`);
  const x = await setup(t);
  const p = await plan(x, source, timeout, { time: 1000 });
  assert.equal((await p.finish()).json.error, undefined);
  await ended(x, REQUEST);
  const { json } = await (await plan(x, source, saying((unit) => gapFor(unit)), { request: SECOND, file: p.file, time: 2000 })).finish();
  assert.ok(json.stayed.some((s) => s.claims.includes('s02-c04')), JSON.stringify(json));
  assert.ok((await unitsOf(x)).get(unitWith(NEWER, source)).citedBy.includes('s02-c04'));
});

test('a Statement that a person accepted is no gap when its claim stays', async (t) => {
  const name = handbookServed().resources.find((r) => r.metadata.annotations?.[CLAIM] === 's02-c04').metadata.name;
  const x = await setup(t, { extra: () => [statusOf(name, 'context:accepted')] });
  const { json } = await (await plan(x, LIMITED, saying((unit, words) => (words === EXCEPT2 ? { skipped: [{ unit, reason: 'not said here' }] } : gapFor(unit))))).finish();
  assert.deepEqual([json.error, json.kept, json.keptWithoutGap, json.gaps], [undefined, [], [], []]);
  assert.equal((await x.read()).statuses.get(name.toLowerCase()), 'context:accepted');
});

const plainType = (d) => d.spec.predicate.namespace === 'rdf' && d.spec.predicate.name === 'type';

test('the Statements of a claim that stays are not accepted until its check passes, and then a rerun leaves them alone', async (t) => {
  const isOwn = (r) => r.metadata.annotations?.[CLAIM] === 's02-c04' && r.kind === 'Statement';
  const own = handbookServed().resources.filter(isOwn);
  const [draft, theirs, ...rest] = own.filter((r) => !plainType(r)).map((r) => r.metadata.name);
  const types = own.filter(plainType).map((r) => r.metadata.name);
  assert.ok(rest.length && types.length);
  for (const stop of [false, true]) {
    let armed = stop;
    let raced = false;
    let x;
    const accept = (n) => meanwhile(x, { ...statusOf(n, 'eval:auto-accepted'), metadata: { namespace: ns, name: `${n}-status` } });
    x = await setup(t, { extra: () => [{ ...statusOf(draft, 'context:draft'), metadata: { namespace: ns, name: `${draft}-status` } }, statusOf(theirs, 'context:legal-approved')], htmlErrorFor: (m, at) => {
      if (armed && m === 'DELETE') return 500;
      // Eval had begun before the switch, and accepts one again.
      if (!raced && m === 'DELETE' && at.includes('/Verdict/')) {
        raced = true;
        assert.ok(!about(x, rest[0]).some((d) => !isLink(d)), 'it goes first');
        accept(rest[0]);
      }
      return 0;
    } });
    const now = async () => { const { statuses } = await x.read(); return (n) => statuses.get(n.toLowerCase()); };
    const p = await plan(x, LIMITED, allGaps, { time: 1000 });
    if (stop) {
      assert.equal((await p.finish()).isError, true);
      armed = false;
    }
    assert.equal((await p.finish()).json.error, undefined);
    let is = await now();
    assert.ok(raced);
    assert.deepEqual(rest.map(is), rest.map(() => undefined), 'eval says nothing of it now');
    assert.equal(is(draft), 'context:draft', 'due for another look');
    assert.equal(is(theirs), 'context:legal-approved', 'a person did');
    assert.deepEqual(types.map(is), types.map(() => 'eval:auto-accepted'), 'no check judges a type');
    for (const { metadata: { name } } of own) assert.ok(about(x, name).some(isLink), 'it keeps its evidence');
    const report = (await x.call('corpus_report')).json;
    assert.ok(report.stayed.some((s) => s.claims.includes('s02-c04')));
    // The check passes, and eval accepts them.
    await judge(x);
    for (const n of rest) accept(n);
    assert.equal((await p.finish()).json.error, undefined);
    is = await now();
    assert.deepEqual(rest.map(is), rest.map(() => 'eval:auto-accepted'), 'a rerun leaves them alone');
    assert.equal(is(draft), 'context:draft', 'still, after a check that passed');
    // So does an update elsewhere, which carries their Verdicts over.
    await ended(x, REQUEST);
    await update(x, 2, LIMITED.replace('\n\n', `\n\n${FIRST}\n\n`), allGaps);
    is = await now();
    assert.deepEqual(rest.map(is), rest.map(() => 'eval:auto-accepted'), 'so does an update elsewhere');
  }
});

test('a claim that stayed is not asked for again when another part had no answer, and answers are applied once', async (t) => {
  const source = LIMITED.replace(/\n$/, `\n\n${ADDED}\n`);
  const added = unitWith(ADDED, source);
  const x = await setup(t);
  const p = await plan(x, source, saying((unit) => (unit === added ? { claims: [{ unit, evidence: ADDED, context: [], statements: [{ subject: 'supplier', predicate: 'rdf:type', object: 'Provision' }] }] } : gapFor(unit))), { time: 1000 });
  const got = x.get(CORE, 'Event', `result-${p.items[p.requests.findIndex((r) => r.refs[0].part.includes(added))]}`, REQUESTS);
  got.spec.context.answer = got.spec.context.answer.slice(0, -5);
  assert.equal((await p.finish()).json.error, undefined);
  await ended(x, REQUEST);
  const had = (await unitsOf(x)).get(CONTACT).stays;
  assert.deepEqual(had, { claims: ['s02-c04'], passed: ['s02-c04'], reason: 'no term for a contact' });
  const q = await plan(x, source, () => ({ skipped: [{ unit: added, reason: 'says nothing' }] }), { request: SECOND, file: p.file, time: 2000 });
  assert.equal(q.requests.length, 1);
  const { json } = await q.finish();
  assert.deepEqual([json.error, json.stayed], [undefined, []], 'only what this one asked about');
  assert.deepEqual((await unitsOf(x)).get(CONTACT).stays, had);
});

test('answers that leave claims in place are applied once, though another reply is unreadable and the briefs have changed since', async (t) => {
  const source = LIMITED.replace(/\n$/, `\n\n${ADDED}\n`);
  const added = unitWith(ADDED, source);
  const x = await setup(t);
  const p = await plan(x, source, timeout, { time: 1000 });
  assert.equal((await p.finish()).json.error, undefined);
  await ended(x, REQUEST);
  // Nothing but claims that stay: the exception itself gets no answer either.
  const isOpen = (text) => asks(text, ADDED) || asks(text, EXCEPT2);
  const q = await plan(x, source, (b) => (isOpen(b.text) ? { skipped: [] } : saying((unit) => gapFor(unit))(b)), { request: SECOND, file: p.file, time: 2000 });
  for (const [i, r] of q.requests.entries()) {
    const got = x.get(CORE, 'Event', `result-${q.items[i]}`, REQUESTS);
    if (r.refs[0].part.includes(added) || got.spec.context.answer === '{"skipped":[]}') got.spec.context.answer = '{"skipped": [';
  }
  const first = (await q.finish()).json;
  assert.equal(first.error, undefined);
  assert.ok(first.stayed.length > 0);
  const term = [...x.fake.store.values()].find((d) => d.metadata.name === 'bearer');
  meanwhile(x, { ...term, spec: { ...term.spec, rdfs: { ...term.spec.rdfs, label: { value: 'something else', language: 'en' } } } });
  const state = stateOf(x);
  assert.equal((await q.finish()).json.error, undefined);
  assert.deepEqual(stateOf(x), state);
});

test('a thing keeps its name when an answer gives it the label that it has, and one that other claims use gets no new label', async (t) => {
  const source = byPost(OLD);
  const at = unitWith(POST, source);
  for (const [thing, label, wanted] of [['in-writing', undefined, 'claimed'], ['supplier', 'a vendor', 'gap']]) {
    const base = served();
    const used = base.resources.map((r) => r.spec?.object).find((r) => r?.name === thing);
    const own = 'In writing';
    if (!label) base.resources.push({ apiVersion: used.apiVersion, kind: used.kind, metadata: { namespace: ns, name: thing }, spec: { rdfs: { label: { value: own, language: 'en' } } } });
    const x = await setup(t, { base });
    const p = await plan(x, source, saying((unit, _w, text) => (unit !== at ? gapFor(unit)
      : { claims: [{ unit, evidence: 'by post', context: [], statements: JSON.parse([...text.matchAll(/^By ID: (.+)$/gm)].map((m) => m[1]).find((l) => l.includes('"in-writing"'))) }],
        things: [{ id: thing, kind: `${used.apiVersion}/${used.kind}`, label: label ?? own }] })));
    const { json } = await p.finish();
    assert.equal(json.error, undefined);
    assert.equal((await unitsOf(x)).get(at).state, wanted, JSON.stringify([own, json.gaps]));
    assert.equal(json.counts.things, 0);
    if (wanted === 'gap') assert.match(json.gaps.find((g) => g.unit === at).reason, /has the name of one that the corpus has already/);
  }
});

test('a Verdict that a person gives between two tries of its delete is left', async (t) => {
  let target;
  const x = await setup(t, { htmlErrorFor: (m, at) => {
    if (m !== 'DELETE' || target || !at.includes('/Verdict/')) return 0;
    target = decodeURIComponent(at.split('/').pop());
    meanwhile(x, byPerson(x.get(EVAL, 'Verdict', target), 'contradicted', 'Mine.'));
    return 500;
  } });
  const p = await plan(x, NEW, answers);
  const { isError, json } = await p.finish();
  assert.ok(target);
  assert.equal(isError, true);
  assert.match(json.error, /changed while it was being deleted, so it is left\. Give the same file again/);
  assert.equal(x.get(EVAL, 'Verdict', target).spec.rdfs.comment.value, 'Mine.');
  assert.equal((await p.finish()).json.error, undefined);
});

// What a claim can be when an update comes, against what can come of it. The exception that it cites changes, and its own words don't.
const KEPT = 's02-c04';
const LATER = handbook(RULE, EXCEPT.replace('1,000', '3,000'));
const allGaps = saying((unit) => gapFor(unit));
const nth = (n) => REQUEST.replace(/1$/, String(n));
const store = (x, v) => x.put({ ...v, metadata: { ...v.metadata, namespace: ns } });
const judge = async (x, change = (v) => v) => { for (const v of verdictsOf(await x.read())) await store(x, v.spec.eval.claim === KEPT && v.metadata.name.includes(`-${member}-`) ? change(v) : v); };
const answered = (answer) => (v) => ({ ...v, spec: { ...v.spec, eval: { ...v.spec.eval, answer } } });
const unjudged = async (x) => { await x.client.del(`/namespaces/${ns}/Verdict/${verdictName('faithful', member, KEPT)}`, { apiVersion: EVAL }); };
async function update(x, n, source, answer) {
  const p = await plan(x, source, answer, { request: nth(n), time: n * 1000 });
  const { json } = await p.finish();
  assert.equal(json.error, undefined);
  await ended(x, nth(n));
  return json;
}
const STATES = {
  passed: async () => {},
  failed: (x) => judge(x, answered('overstated')),
  unchecked: unjudged,
  'passed, and then repaired': async (x) => { for (const n of ofClaim(x, KEPT)) { const d = structuredClone(x.get(CTX, 'Statement', n)); await x.put({ ...d, spec: { ...d.spec, rdfs: { comment: 'Repaired.' } } }); } },
  'passed by a person': (x) => judge(x, (v) => byPerson(v, 'entailed', 'It is right.')),
  'failed by a person': (x) => judge(x, (v) => byPerson(v, 'contradicted', 'Two contacts.')),
  waiting: (x) => update(x, 1, LIMITED, timeout),
  stayed: (x) => update(x, 1, LIMITED, allGaps),
  'stayed, then passed': async (x) => { await update(x, 1, LIMITED, allGaps); await judge(x); },
  'stayed, then failed': async (x) => { await update(x, 1, LIMITED, allGaps); await judge(x, answered('overstated')); },
  'stayed, then failed by a person': async (x) => { await update(x, 1, LIMITED, allGaps); await judge(x, (v) => byPerson(v, 'contradicted', 'Two contacts.')); },
  'stayed, then an update elsewhere': async (x) => { await update(x, 1, LIMITED, allGaps); await update(x, 2, LIMITED.replace('\n\n', `\n\n${FIRST}\n\n`), allGaps); },
  'stayed, and its Verdict is gone': async (x) => { await update(x, 1, LIMITED, allGaps); await unjudged(x); },
  'stayed, then an update elsewhere, and its Verdict is gone': async (x) => {
    await update(x, 1, LIMITED, allGaps);
    const { stayed } = await update(x, 2, LIMITED.replace('\n\n', `\n\n${FIRST}\n\n`), allGaps);
    assert.ok(!stayed.some((s) => s.claims.includes(KEPT)), 'it stayed in the version before, not in this one');
    const report = (await x.call('corpus_report', {})).json;
    assert.ok(report.stayed.some((s) => s.claims.includes(KEPT) && s.reason), 'no check has passed it yet');
    await unjudged(x);
  },
  'waiting, then stayed': async (x) => { await update(x, 1, LIMITED, timeout); await update(x, 2, LIMITED, allGaps); },
};
const GOES = new Set(['failed', 'unchecked', 'passed, and then repaired', 'failed by a person', 'stayed, then failed', 'stayed, then failed by a person']);

for (const [state, bring] of Object.entries(STATES)) test(`a claim that is ${state} meets an update: a gap, no answer, no answer and then a gap, each with and without a stop`, async (t) => {
  for (const [event, steps] of Object.entries({ gap: [allGaps], 'no answer': [timeout], 'no answer, then a gap': [timeout, allGaps] })) {
    for (const stop of [false, true]) {
      const what = `${event}${stop ? ', stopped' : ''}`;
      let [armed, watching] = [false, false];
      let x;
      const name = verdictName('faithful', member, KEPT);
      let had;
      const isHeld = () => {
        const at = x.fake.docs.get(`${ns}/${fileNow(x)}.${sha(x.fake.docs.get(`${ns}/${fileNow(x)}`).body).slice(0, 8)}.ledger.json`);
        return JSON.parse(at.body).units.some((u) => u.claims?.includes(KEPT));
      };
      // Whenever eval looks, however far behind it is, a claim that a judge has read isn't one that nobody has.
      const look = () => { if (watching && had && isHeld()) assert.ok(x.get(EVAL, 'Verdict', name), `${what}: its Verdict is there`); };
      x = await setup(t, { htmlErrorFor: (m) => { look(); return armed && m === 'DELETE' ? 500 : 0; } });
      await bring(x);
      had = !!x.get(EVAL, 'Verdict', name);
      watching = true;
      for (const [i, answer] of steps.entries()) {
        const p = await plan(x, LATER, answer, { request: nth(i + 5), time: (i + 5) * 1000 });
        armed = stop;
        const first = await p.finish();
        armed = false;
        const { json } = first.isError ? await p.finish() : first;
        assert.equal(json.error, undefined, what);
        await ended(x, nth(i + 5));
      }
      look();
      const u = (await unitsOf(x)).get(unitWith(RULE, LATER));
      const names = ofClaim(x, KEPT);
      const [links, statuses] = [true, false].map((yes) => names.flatMap((n) => about(x, n)).filter((d) => isLink(d) === yes));
      if (event === 'no answer') {
        assert.deepEqual([u.state, u.claims, u.waits.flatMap((w) => w.claims ?? []).map((c) => c.id)], ['gap', undefined, [KEPT]], what);
        assert.deepEqual([names.length > 0, links, statuses], [true, [], []], what);
        assert.equal(!!x.get(EVAL, 'Verdict', name), had, `${what}: its Verdict waits too`);
      } else if (GOES.has(state)) {
        assert.deepEqual([u.state, u.claims, names, x.get(EVAL, 'Verdict', name)], ['gap', undefined, [], undefined], what);
        if (state.endsWith('a person')) assert.match(u.reason, /Two contacts\./, what);
      } else {
        assert.deepEqual([u.state, u.claims, u.stays.claims, u.stays.passed], ['claimed', [KEPT], [KEPT], [KEPT]], what);
        const objects = statuses.map(({ metadata: { name: n }, spec: { subject, object } }) => [n, `${object.namespace}:${object.name}`, plainType(x.get(CTX, 'Statement', subject.name))]);
        assert.equal(links.length, names.length, what);
        if (state === 'waiting' && event === 'gap') assert.deepEqual(objects.map(([, is]) => is), names.map(() => 'context:candidate'), what);
        assert.ok(objects.every(([n]) => names.some((y) => n === `${y}-status`)), what);
        assert.deepEqual(objects.filter(([, is, type]) => !type && is !== 'context:candidate'), [], `${what}: nothing accepted before its check`);
        assert.ok((await x.call('corpus_work', {})).json.items.some((i) => i.member === member && i.claim === KEPT), `${what}: a judge reads it again`);
      }
      assert.ok(!(await x.call('corpus_repairs', {})).json.repair?.some((i) => i.claim === KEPT), what);
    }
  }
});

test('a rebuilt folder has the ledger of a corpus whose claims stayed, byte for byte', async (t) => {
  for (const waited of [false, true]) {
    const x = await setup(t);
    if (waited) await update(x, 1, LIMITED, timeout);
    await update(x, 2, LIMITED, allGaps);
    const s = await x.read();
    const m = s.members.find((y) => y.ref.name === member);
    assert.ok(m.ledger.units.some((u) => u.stays));
    const { files } = corpusWorkspace(s, await readStored(clientReader(x.client), s));
    const claimFiles = Object.entries(files).filter(([n]) => n.startsWith('claims/supplier-handbook')).map(([file, doc]) => ({ file, doc: YAML.parse(doc) }));
    const [ledger] = account({ sources: [{ name: m.file, bytes: m.bytes }], claimFiles, madeBy: m.ledger.madeBy }).ledgers;
    assert.equal(`${JSON.stringify(ledger, null, 1)}\n`, Buffer.from(m.ledgerBytes).toString());
    // A repair that takes a claim out of the passage ends what is said of it.
    const changed = claimFiles.map(({ file, doc }) => ({ file, doc: { ...doc, claims: doc.claims.map((c) => (c.id === KEPT ? { ...c, id: 'mine' } : c)) } }));
    assert.equal(account({ sources: [{ name: m.file, bytes: m.bytes }], claimFiles: changed }).ledgers[0].units.find((u) => u.claims?.includes('mine')).stays, undefined);
  }
});
