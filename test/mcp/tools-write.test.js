import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import Ajv2020 from 'ajv/dist/2020.js';
import { startFake } from './fake-server.js';
import { createServer } from '../../src/mcp/server.js';

const read = (f) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8'));
const CTX = 'context.chthonios.org/v1';
const ref = (namespace, apiVersion, kind, name) => ({ namespace, apiVersion, kind, name });
const alice = ref('acme', 'foaf.chthonios.org/v1', 'Person', 'alice');
const knows = ref('foaf', 'owl.chthonios.org/v1', 'ObjectProperty', 'knows');
const status = ref('context', 'owl.chthonios.org/v1', 'ObjectProperty', 'status');
const concept = (name) => ref('context', 'skos.chthonios.org/v1', 'Concept', name);
const graph = ref('acme', 'prov.chthonios.org/v1', 'Entity', 'g1');
const graph2 = ref('acme', 'prov.chthonios.org/v1', 'Entity', 'g2');
const stRef = (name) => ref('acme', CTX, 'Statement', name);
const stmt = (name, spec) => ({ apiVersion: CTX, kind: 'Statement', metadata: { namespace: 'acme', name }, spec });
const gateRes = { apiVersion: 'skos.chthonios.org/v1', kind: 'Concept', metadata: { namespace: 'acme', name: 'legal-approved' }, spec: {} };

const seed = [
  stmt('s1', { subject: alice, predicate: knows, object: alice, context: graph }),
  stmt('s1-status', { subject: stRef('s1'), predicate: status, object: concept('candidate'), context: graph2 }),
  stmt('s2', { subject: alice, predicate: knows, object: alice, context: graph }),
  stmt('s3', { subject: alice, predicate: knows, object: alice }),
  stmt('s4', { subject: alice, predicate: knows, object: alice, context: graph }),
  stmt('s4-status', { subject: stRef('s4'), predicate: status, object: concept('candidate'), context: graph }),
  stmt('s5', { subject: alice, predicate: knows, object: alice }),
  stmt('orphan-status', { subject: stRef('orphan'), predicate: status, object: concept('candidate') }),
];

async function setup(t, fakeOpts = {}) {
  const fake = await startFake({
    statements: seed, resources: [...read('context-status.json'), gateRes],
    crds: [read('crd-foaf-person.json')], ...fakeOpts,
  });
  t.after(() => fake.close());
  const config = {
    profile: 'p',
    profiles: { p: { baseUrl: fake.baseUrl, headers: {}, referenceNamespaces: ['foaf', 'org', 'dcterms', 'rdfs', 'context'] } },
    cacheDir: fs.mkdtempSync(path.join(os.tmpdir(), 'chwrite-')), timeoutMs: 10000, applyBatch: 150, cacheTtlHours: 1, env: {},
  };
  const server = createServer({ config });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(st), client.connect(ct)]);
  t.after(() => client.close());
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { isError: !!r.isError, text: r.content[0].text, json: (() => { try { return JSON.parse(r.content[0].text); } catch { return null; } })() };
  };
  return { fake, call };
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'chw-files-'));
const yamlFor = (names) => names.map((n) => `apiVersion: foaf.chthonios.org/v1\nkind: Person\nmetadata:\n  name: ${n}\n  namespace: acme\nspec: {}\n`).join('---\n');
const get = (fake, name, kind = 'Statement', api = CTX) =>
  fake.store.get(['acme', api, kind, name].map((x) => x.toLowerCase()).join('|'));

test('apply from files reports counts', async (t) => {
  const { call, fake } = await setup(t);
  const d = tmp();
  fs.writeFileSync(path.join(d, 'a.yaml'), `---\n${yamlFor(['p1', 'p2'])}---\n`);
  fs.writeFileSync(path.join(d, 'b.yaml'), yamlFor(['p3']).replace('foaf.chthonios.org/v1\nkind: Person', 'org.chthonios.org/v1\nkind: Organization'));
  const r = await call('apply', { files: [path.join(d, 'a.yaml'), path.join(d, 'b.yaml')] });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.json.applied, 3);
  assert.deepEqual(r.json.perKind, { 'foaf.chthonios.org/v1 Person': 2, 'org.chthonios.org/v1 Organization': 1 });
  assert.deepEqual(r.json.missing, []);
  assert.ok(get(fake, 'p2', 'Person', 'foaf.chthonios.org/v1'));
});

test('apply from yaml text; both or neither of yaml/files is an error', async (t) => {
  const { call } = await setup(t);
  assert.equal((await call('apply', { yaml: yamlFor(['y1']) })).json.applied, 1);
  assert.equal((await call('apply', {})).isError, true);
  assert.equal((await call('apply', { yaml: 'a: 1', files: ['x'] })).isError, true);
});

test('apply re-applies after partial 504', async (t) => {
  const { call } = await setup(t, { failAfter: 2 });
  const r = await call('apply', { yaml: yamlFor(['q1', 'q2', 'q3', 'q4']) });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.json.applied, 4);
  assert.equal(r.json.reapplied, 2);
  assert.deepEqual(r.json.missing, []);
  assert.equal(r.json.reapplyBatches.length, 1);
});

test('apply 403 comes back legible', async (t) => {
  const { call } = await setup(t, { applyStatus: 403 });
  const r = await call('apply', { yaml: yamlFor(['z1']) });
  assert.equal(r.isError, true);
  assert.match(r.text, /403: forbidden/);
  assert.match(r.text, /acme:z1/);
});

test('set_status creates -status with candidate→accepted, keeping context', async (t) => {
  const { call, fake } = await setup(t);
  const r = await call('set_status', { statement: 'acme:s1', status: 'context:accepted' });
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(r.json, { statement: 'acme:s1', before: 'context:candidate', after: 'context:accepted', name: 's1-status' });
  const doc = get(fake, 's1-status');
  assert.equal(doc.spec.object.name, 'accepted');
  assert.deepEqual(doc.spec.subject, stRef('s1'));
  assert.deepEqual(doc.spec.predicate, status);
  assert.deepEqual(doc.spec.context, graph2); // existing status context wins over the statement's
  // no existing status: takes the statement's context; given context beats both
  const r2 = await call('set_status', { statement: 'acme:s2', status: 'context:candidate' });
  assert.equal(r2.json.before, null);
  assert.deepEqual(get(fake, 's2-status').spec.context, graph);
  await call('set_status', { statement: 'acme:s2', status: 'context:accepted', context: graph2 });
  assert.deepEqual(get(fake, 's2-status').spec.context, graph2);
  // no context anywhere: omitted
  await call('set_status', { statement: 'acme:s3', status: 'context:draft' });
  assert.equal('context' in get(fake, 's3-status').spec, false);
});

test('set_status takes a bare name with namespace', async (t) => {
  const { fake, call } = await setup(t);
  const r = await call('set_status', { namespace: 'acme', statement: 's1', status: 'context:accepted' });
  assert.equal(r.isError, false, r.text);
  assert.deepEqual([r.json.statement, r.json.name], ['acme:s1', 's1-status']);
  assert.deepEqual(get(fake, 's1-status').spec.subject, stRef('s1'));
  assert.equal((await call('set_status', { namespace: 'acme', statement: 'acme:s2', status: 'context:draft' })).isError, false);
  const other = await call('set_status', { namespace: 'elsewhere', statement: 'acme:s2', status: 'context:draft' });
  assert.equal(other.isError, true);
  assert.match(other.text, /acme:s2 isn't in elsewhere/);
  const bare = await call('set_status', { statement: 's1', status: 'context:accepted' });
  assert.match(bare.text, /give namespace with a bare name/);
});

test('set_status to a gate concept in the corpus namespace', async (t) => {
  const { call, fake } = await setup(t);
  const r = await call('set_status', { statement: stRef('s4'), status: 'acme:legal-approved' });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.json.after, 'acme:legal-approved');
  assert.equal(r.json.before, 'context:candidate');
  assert.equal(get(fake, 's4-status').spec.object.apiVersion, 'skos.chthonios.org/v1');
});

test('set_status on a missing Statement is an error and writes nothing', async (t) => {
  const { call, fake } = await setup(t);
  const r = await call('set_status', { statement: 'acme:nope', status: 'context:accepted' });
  assert.equal(r.isError, true);
  assert.match(r.text, /no Statement acme:nope/);
  assert.ok(!fake.requests.some((x) => x.method === 'POST' && x.url.startsWith('/resources')));
});

test('delete Statement also deletes -status', async (t) => {
  const { call, fake } = await setup(t);
  const r = await call('delete', { apiVersion: CTX, kind: 'Statement', namespace: 'acme', name: 's4' });
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(r.json, { deleted: ['acme:s4', 'acme:s4-status'], notFound: [] });
  assert.equal(get(fake, 's4'), undefined);
  assert.equal(get(fake, 's4-status'), undefined);
  // no -status companion: goes to notFound; deleteStatusToo false skips it
  const r2 = await call('delete', { apiVersion: CTX, kind: 'Statement', namespace: 'acme', name: 's5' });
  assert.deepEqual(r2.json, { deleted: ['acme:s5'], notFound: ['acme:s5-status'] });
  const r3 = await call('delete', { apiVersion: CTX, kind: 'Statement', namespace: 'acme', name: 's1', deleteStatusToo: false });
  assert.deepEqual(r3.json, { deleted: ['acme:s1'], notFound: [] });
  assert.ok(get(fake, 's1-status'));
  // 404 on the main resource is an error
  assert.equal((await call('delete', { apiVersion: CTX, kind: 'Statement', namespace: 'acme', name: 'gone' })).isError, true);
});

test('upload_document infers text/markdown', async (t) => {
  const { call, fake } = await setup(t);
  const d = tmp();
  fs.writeFileSync(path.join(d, 'index.md'), '# Hello\n');
  const r = await call('upload_document', { namespace: 'acme', path: path.join(d, 'index.md') });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.json.status, 200);
  assert.equal(r.json.path, '/documents/acme/index.md');
  assert.match(r.json.url, /\/documents\/acme\/index\.md$/);
  const up = fake.requests.find((x) => x.method === 'POST' && x.url.startsWith('/documents/acme'));
  assert.match(up.body, /content-type: text\/markdown/i);
  assert.equal((await call('upload_document', { namespace: 'acme', path: path.join(d, 'missing.md') })).isError, true);
});

test('delete and upload_document reject unsafe path segments and send no DELETE', async (t) => {
  const { call, fake } = await setup(t);
  for (const bad of [{ name: '..' }, { name: '' }, { name: '.' }, { name: 'a\\b' }, { namespace: 'a/b' }, { kind: '..' }]) {
    const r = await call('delete', { apiVersion: CTX, kind: 'Statement', namespace: 'acme', name: 's5', ...bad });
    assert.equal(r.isError, true, JSON.stringify(bad));
  }
  assert.ok(!fake.requests.some((x) => x.method === 'DELETE'));
  const d = tmp();
  fs.writeFileSync(path.join(d, 'a.md'), 'x');
  assert.equal((await call('upload_document', { namespace: '..', path: path.join(d, 'a.md') })).isError, true);
  assert.ok(!fake.requests.some((x) => x.method === 'POST' && x.url.startsWith('/documents')));
});

test('delete: a missing Statement still has its -status companion deleted, then reports the error', async (t) => {
  const { call, fake } = await setup(t);
  const r = await call('delete', { apiVersion: CTX, kind: 'Statement', namespace: 'acme', name: 'orphan' });
  assert.equal(r.isError, true);
  assert.equal(get(fake, 'orphan-status'), undefined, 'companion deleted');
  assert.equal(r.json.status, 404);
  assert.match(r.json.error, /acme:orphan\b/);
  assert.deepEqual(r.json.deleted, ['acme:orphan-status']);
  assert.deepEqual(r.json.notFound, ['acme:orphan']);
});

const verbReply = (verb, ns, kind, name, api) => (kind === 'Statement' && api === CTX
  ? [200, verb === 'similar' ? { statement: stRef(name), candidates: [{ evidence: 'e1' }] } : { namespace: ns, rescored: 3 }]
  : [400, { message: 'not a Statement' }]);

test('similar_evidence posts the similar verb', async (t) => {
  const { fake, call } = await setup(t, { verbs: verbReply });
  const r = await call('similar_evidence', { namespace: 'acme', statement: 's1' });
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(r.json.candidates, [{ evidence: 'e1' }]);
  const req = fake.requests.find((q) => q.method === 'POST' && q.url.includes('/similar'));
  assert.ok(req.url.startsWith('/namespaces/acme/Statement/s1/similar?apiVersion=context.chthonios.org%2Fv1'), req.url);
});

test('rescore posts the rescore verb', async (t) => {
  const { fake, call } = await setup(t, { verbs: verbReply });
  const r = await call('rescore', { namespace: 'acme', statement: 's2' });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.json.rescored, 3);
  assert.ok(fake.requests.some((q) => q.method === 'POST' && q.url.startsWith('/namespaces/acme/Statement/s2/rescore')));
});

test('rescore with no statement picks one in the namespace', async (t) => {
  const { fake, call } = await setup(t, { verbs: verbReply });
  const r = await call('rescore', { namespace: 'acme' });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.json.namespace, 'acme');
  assert.ok(fake.requests.some((q) => q.method === 'POST' && /\/namespaces\/acme\/Statement\/[^/]+\/rescore/.test(q.url)));
});

test('the verbs without an eval deployment are a legible error', async (t) => {
  const { call } = await setup(t, { verbs: () => [500, { message: 'No consumers available on endpoint: direct://eval-statement-verbs?block=false.' }] });
  const r = await call('similar_evidence', { namespace: 'acme', statement: 's1' });
  assert.equal(r.isError, true);
  assert.match(r.text, /eval/);
});

test('graph session writes linked children and reports occurrences in time order across pages', async t => {
  const resource = r => ({ kind: r.kind, apiVersion: r.apiVersion, metadata: { name: r.name, namespace: r.namespace }, spec: {} });
  const property = name => resource(ref('dcterms', 'owl.chthonios.org/v1', 'ObjectProperty', name));
  const vcard = { spec: { apiVersion: 'vcard.chthonios.org/v1', kind: 'Individual',
    schema: { schema: { properties: { spec: { properties: { vcard: { properties: { fn: { type: 'string' } } } } } } } } },
    metadata: { name: 'vcard-chthonios-org-v1-Individual' } };
  const { call, fake } = await setup(t, { resources: [resource(graph), property('hasPart'), property('contributor')], subject: 'alice', crds: [vcard], maxPage: 1 });
  const actorResult = await call('session_actor', { namespace: 'acme', orgGraph: graph });
  assert.equal(actorResult.isError, false, actorResult.text);
  const actor = actorResult.json.card;
  assert.equal(get(fake, actor.name, actor.kind, actor.apiVersion).spec.vcard.fn, 'alice');
  const session = 'conversation-1';
  const execution = { agent: 'Codex', model: 'test-model', reasoningLevel: 'high' };
  const args = { graph, session, actor, execution };
  const transcript = await call('save_session_transcript', { ...args, text: 'User: What changed?\nAssistant: Two claims.' });
  assert.equal(transcript.isError, false, transcript.text);
  const doc = transcript.json.document;
  assert.match(doc.name, /^session-[a-f0-9]{32}$/);
  assert.equal(fake.docs.get(`acme/${doc.name}`).contentType, 'text/plain');
  const statementName = /^[a-zA-Z0-9]([-_a-zA-Z0-9]*[a-zA-Z0-9])?$/;
  assert.match(transcript.json.statement.name, statementName);
  assert.deepEqual(get(fake, transcript.json.statement.name).spec.object, doc);
  const attribution = [...fake.store.values()].find(r => r.spec.predicate?.name === 'contributor');
  assert.match(attribution.metadata.name, statementName);
  assert.deepEqual(attribution.spec.subject, doc);
  assert.deepEqual(attribution.spec.object, actor);
  const retry = await call('save_session_transcript', { graph, session, text: 'User: What changed?\nAssistant: Two claims.' });
  assert.equal(retry.isError, false, retry.text);
  assert.deepEqual(retry.json.statement, transcript.json.statement);
  assert.deepEqual(JSON.parse(get(fake, doc.name, doc.kind, doc.apiVersion).metadata.annotations['context.chthonios.org/session-execution']), execution);
  assert.equal((await call('get_document', { namespace: doc.namespace, file: doc.name })).json.text, 'User: What changed?\nAssistant: Two claims.');
  assert.equal((await call('record_graph_event', { ...args, workflow: 'ingest', reason: 'StatementsApplied', note: 'batch', time: 500 })).isError, true);
  for (const [workflow, reason, time] of [['review-1', 'ReviewCompleted', 2000], ['ingest', 'IngestCompleted', 1000], ['review-1', 'ReviewCompleted', 2000]]) {
    const event = await call('record_graph_event', { ...args, workflow, reason, note: reason, time });
    assert.equal(event.isError, false, event.text);
    assert.deepEqual(get(fake, event.json.statement.name).spec.object, event.json.event);
  }
  // The Chthonios server's own schemas for a Statement, whose references allow no dot in a name.
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const [statement, ...parts] = read('statement-schemas.json');
  for (const p of parts) ajv.addSchema(p);
  const valid = ajv.compile(statement);
  const written = [...fake.store.values()].filter((r) => r.apiVersion === CTX && r.metadata.annotations && r.spec.subject);
  assert.equal(written.length, 4);
  for (const s of written) assert.ok(valid(s), `${s.metadata.name}: ${ajv.errorsText(valid.errors)}`);
  const activity = await call('graph_activity', { graph, limit: 1 });
  assert.equal(activity.json.count, 2);
  assert.deepEqual(activity.json.events[0].execution, execution);
  assert.equal(activity.json.events[0].time, 1000);
  assert.deepEqual(activity.json.events[0].actor, actor);
  assert.equal((await call('graph_activity', { graph: graph2 })).json.count, 0);
  assert.equal((await call('graph_children', { graph, apiVersion: CTX, kind: 'Statement' })).json.count, 4);
});

test('execution.kit records the kit versions, and only version names', async t => {
  const resource = r => ({ kind: r.kind, apiVersion: r.apiVersion, metadata: { name: r.name, namespace: r.namespace }, spec: {} });
  const hasPart = resource(ref('dcterms', 'owl.chthonios.org/v1', 'ObjectProperty', 'hasPart'));
  const { call, fake } = await setup(t, { resources: [resource(graph), hasPart] });
  const execution = { model: 'm', kit: ['reconcile-acb7b910852d', 'ingest-api-0123456789ab'] };
  const args = { graph, session: 'kit-session', execution };
  const event = await call('record_graph_event', { ...args, workflow: 'ingest', reason: 'IngestCompleted', note: 'n', time: 1 });
  assert.equal(event.isError, false, event.text);
  assert.deepEqual(get(fake, event.json.event.name, 'Event', event.json.event.apiVersion).spec.context.execution, execution);
  assert.deepEqual((await call('graph_activity', { graph })).json.events[0].execution, execution);
  const transcript = await call('save_session_transcript', { ...args, text: 'User: hi' });
  assert.equal(transcript.isError, false, transcript.text);
  const doc = transcript.json.document;
  assert.deepEqual(JSON.parse(get(fake, doc.name, doc.kind, doc.apiVersion).metadata.annotations['context.chthonios.org/session-execution']), execution);
  for (const bad of ['chth-ctx-demo-acb7b910852d', 'a'.repeat(61) + '-acb7b910852d', 'Not A Version', 'reconcile', 'reconcile-ACB7B910852D', 'reconcile-acb7b910852', 'reconcile-acb7b910852d0']) {
    const r = await call('record_graph_event', { ...args, execution: { kit: [bad] }, workflow: 'w2', reason: 'IngestCompleted', note: 'n', time: 2 });
    assert.equal(r.isError, true, bad);
  }
});

test('apply derives the parent only for graph-context Statements', async t => {
  const { call, fake } = await setup(t);
  const docs = [stmt('quad', { context: graph }), stmt('triple', {}), { ...stmt('term', { context: graph }), kind: 'Person', apiVersion: alice.apiVersion }];
  const result = await call('apply', { yaml: docs.map(d => JSON.stringify(d)).join('\n---\n') });
  assert.equal(result.isError, false, result.text);
  assert.equal(get(fake, 'quad').metadata.annotations['iac.chthonios.org/parent-resource'], 'prov.chthonios.org/v1/acme/Entity/g1');
  assert.equal(get(fake, 'triple').metadata.annotations, undefined);
  assert.equal(get(fake, 'term', 'Person', alice.apiVersion).metadata.annotations, undefined);
});

test('apply returns a refusal of a stale revision as an error, though the resource is there', async (t) => {
  const { call } = await setup(t, { revisions: true });
  const at = (revision, label) => yamlFor(['r1']).replace('  namespace: acme\n', `  namespace: acme\n  annotations: { iac.chthonios.org/revision: ${revision}, note: ${label} }\n`);
  for (const [revision, label] of [[1, 'one'], [1, 'two']]) assert.equal((await call('apply', { yaml: at(revision, label) })).isError, false);
  const r = await call('apply', { yaml: at(1, 'three') });
  assert.equal(r.isError, true);
  assert.match(r.text, /409: conflict/);
  assert.match(r.text, /applied\\*":0/);
  assert.match(r.text, /acme:r1/);
});

test('set_status is an error when the server refuses the new status, though an old one is there', async (t) => {
  let refusing = false;
  const { call, fake } = await setup(t, { refuse: (_m, _p, doc) => refusing && doc.metadata?.name === 's1-status' });
  assert.equal((await call('set_status', { statement: 'acme:s1', status: 'context:candidate' })).isError, false);
  refusing = true;
  const r = await call('set_status', { statement: 'acme:s1', status: 'context:accepted' });
  assert.equal(r.isError, true);
  assert.match(r.text, /403: forbidden/);
  assert.equal(get(fake, 's1-status').spec.object.name, 'candidate');
});
