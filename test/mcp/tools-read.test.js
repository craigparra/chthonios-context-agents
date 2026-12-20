import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { startFake } from './fake-server.js';
import { createServer } from '../../src/mcp/server.js';

const read = (f) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8'));
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CTX = 'context.chthonios.org/v1';

const ref = (namespace, apiVersion, kind, name) => ({ namespace, apiVersion, kind, name });
const alice = ref('acme', 'foaf.chthonios.org/v1', 'Person', 'alice');
const bob = ref('acme', 'foaf.chthonios.org/v1', 'Person', 'bob');
const acmeLtd = ref('acme', 'org.chthonios.org/v1', 'Organization', 'acme-ltd');
const headOf = ref('org', 'owl.chthonios.org/v1', 'ObjectProperty', 'headOf');
const knows = ref('foaf', 'owl.chthonios.org/v1', 'ObjectProperty', 'knows');
const title = ref('dcterms', 'rdf.chthonios.org/v1', 'Property', 'title');
const source = ref('dcterms', 'rdf.chthonios.org/v1', 'Property', 'source');
const status = ref('context', 'owl.chthonios.org/v1', 'ObjectProperty', 'status');
const concept = (name) => ref('context', 'skos.chthonios.org/v1', 'Concept', name);
const graph = ref('acme', 'prov.chthonios.org/v1', 'Entity', 'g1');
const stRef = (name) => ref('acme', CTX, 'Statement', name);
const stmt = (name, spec, annotations) => ({
  apiVersion: CTX, kind: 'Statement', metadata: { namespace: 'acme', name, ...(annotations ? { annotations } : {}) }, spec,
});

const acme = [
  stmt('alice-org-headOf-acme-ltd', { subject: alice, predicate: headOf, object: acmeLtd, context: graph },
    { 'context.chthonios.org/evidence': 'Alice heads Acme.', 'context.chthonios.org/claim': 'c1',
      'context.chthonios.org/source': 'bibo.chthonios.org/v1/acme/DocumentPart/s01' }),
  stmt('alice-org-headOf-acme-ltd-status', { subject: stRef('alice-org-headOf-acme-ltd'), predicate: status, object: concept('candidate'), context: graph }),
  stmt('alice-org-headOf-acme-ltd-source', { subject: stRef('alice-org-headOf-acme-ltd'), predicate: source, object: 'annual report' }),
  stmt('bob-foaf-knows-alice', { subject: bob, predicate: knows, object: alice, context: graph }),
  stmt('bob-foaf-knows-alice-gate', { subject: stRef('bob-foaf-knows-alice'), predicate: status, object: ref('acme', 'skos.chthonios.org/v1', 'Concept', 'legal-approved') }),
  stmt('bob-foaf-knows-alice-status', { subject: stRef('bob-foaf-knows-alice'), predicate: status, object: concept('accepted'), context: graph }),
];
const bulk = Array.from({ length: 500 }, (_, i) =>
  stmt(`bulk-${i}`, { subject: ref('acme', 'rdfs.chthonios.org/v1', 'Resource', `thing-${i}`), predicate: title, object: `Thing ${i}` }));
const gateRes = { apiVersion: 'skos.chthonios.org/v1', kind: 'Concept', metadata: { namespace: 'acme', name: 'legal-approved' }, spec: {} };
const orgClassRes = { apiVersion: 'owl.chthonios.org/v1', kind: 'Class', metadata: { namespace: 'org', name: 'Organization' }, spec: {} };
const orgPropRes = {
  apiVersion: 'owl.chthonios.org/v1', kind: 'ObjectProperty',
  metadata: { namespace: 'org', name: 'organization-2', annotations: { 'rdf.chthonios.org/curie': 'org:organization' } }, spec: {},
};
const aliceRes = { apiVersion: alice.apiVersion, kind: 'Person', metadata: { namespace: 'acme', name: 'alice' }, spec: { foaf: { name: 'Alice' } } };

async function setup(t, extra = [], { kit, htmlErrorFor } = {}) {
  const fake = await startFake({
    statements: [...read('statements.json'), ...acme, ...bulk],
    resources: [...read('context-status.json'), aliceRes, gateRes, orgClassRes, orgPropRes, ...extra],
    crds: [read('crd-foaf-person.json')],
    documents: { 'context/index.md': '# Context\n\nStatements are context.chthonios.org/v1.\n' },
    htmlErrorFor: htmlErrorFor ?? ((m, p) => (p.startsWith('/namespaces/ghost/') ? 404 : undefined)),
  });
  t.after(() => fake.close());
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chtools-'));
  const config = {
    profile: 'p',
    profiles: {
      p: {
        baseUrl: fake.baseUrl, headers: { Authorization: 'Bearer ${TOKEN}' },
        referenceNamespaces: ['foaf', 'org', 'dcterms', 'rdfs', 'context', 'ghost'], ...(kit ? { kit } : {}),
      },
    },
    cacheDir, timeoutMs: 10000, applyBatch: 150, cacheTtlHours: 1, env: { TOKEN: 's3cret-value' },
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
  return { fake, client, call, cacheDir };
}

const wOf = (req) => new URL(req.url, 'http://x').searchParams.getAll('w');

test('tools/list contains the 12 read and cache tools', async (t) => {
  const { client } = await setup(t);
  const names = (await client.listTools()).tools.map((x) => x.name);
  for (const n of ['config_info', 'search_terms', 'get_term', 'kind_properties', 'refresh_cache', 'query_statements',
    'describe', 'list_by_status', 'save_statements', 'get_resource', 'list_resources', 'get_document']) {
    assert.ok(names.includes(n), `missing ${n}`);
  }
});

test('query_statements predicate org:headOf sends w=predicate = owl.chthonios.org/v1/org/ObjectProperty/headOf and apiVersion=context.chthonios.org/v1', async (t) => {
  const { call, fake } = await setup(t);
  const r = await call('query_statements', { predicate: 'org:headOf' });
  assert.equal(r.isError, false, r.text);
  const req = fake.requests.find((x) => x.url.startsWith('/kinds/Statement?'));
  assert.ok(req, 'no /kinds/Statement request');
  const q = new URL(req.url, 'http://x').searchParams;
  assert.equal(q.get('apiVersion'), CTX);
  assert.deepEqual(q.getAll('w'), ['predicate = owl.chthonios.org/v1/org/ObjectProperty/headOf']);
  assert.equal(r.json.count, 1);
  assert.match(r.json.url, /\/kinds\/Statement\?apiVersion=context\.chthonios\.org%2Fv1/);
  const row = r.json.rows[0];
  assert.equal(row.s, 'acme:alice');
  assert.equal(row.p, 'org:headOf');
  assert.equal(row.o, 'acme:acme-ltd');
  assert.equal(row.c, 'acme:g1');
  assert.equal(row.evidence, 'Alice heads Acme.');
  assert.equal(row.claim, 'c1');
  assert.equal(row.source, 'bibo.chthonios.org/v1/acme/DocumentPart/s01');
});

test('Statement queries forward expansion options and validate depth', async (t) => {
  const { call } = await setup(t);
  for (const depth of [undefined, 0, 3]) {
    const r = await call('query_statements', { namespace: 'acme', expand: 'incoming', depth });
    assert.equal(r.isError, false, r.text);
    const params = new URL(r.json.url).searchParams;
    assert.equal(params.get('expand'), 'incoming');
    assert.equal(params.get('depth'), depth === undefined ? null : String(depth));
  }
  for (const args of [{ depth: 1 }, { expand: 'incoming', depth: 4 }, { expand: 'outgoing', depth: 1.5 }]) {
    assert.equal((await call('query_statements', { namespace: 'acme', ...args })).isError, true);
  }
});

test('query_statements unknown CURIE returns isError with candidates', async (t) => {
  const { call } = await setup(t);
  const r = await call('query_statements', { predicate: 'org:head' });
  assert.equal(r.isError, true);
  assert.ok(r.json.candidates.some((c) => c.curie === 'org:headOf'), r.text);
});

test('query_statements with no filter and no namespace is an error', async (t) => {
  const { call } = await setup(t);
  const r = await call('query_statements', {});
  assert.equal(r.isError, true);
  assert.match(r.text, /filter|namespace/);
});

test('query_statements caps rows at 200 with total and url', async (t) => {
  const { call } = await setup(t);
  const r = await call('query_statements', { namespace: 'acme', predicate: 'dcterms:title', all: true });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.json.count, 500);
  assert.equal(r.json.rows.length, 200);
  assert.equal(r.json.truncated, true);
  assert.match(r.json.url, /\/namespaces\/acme\/Statement\?/);
  assert.match(r.json.note, /save_statements/);
  const tooBig = await call('query_statements', { namespace: 'acme', predicate: 'dcterms:title', limit: 500 });
  assert.equal(tooBig.isError, true);
  const p1 = await call('query_statements', { namespace: 'acme', predicate: 'dcterms:title', limit: 200 });
  const p2 = await call('query_statements', { namespace: 'acme', predicate: 'dcterms:title', limit: 200, offset: 200 });
  assert.equal(p1.json.rows.length, 200);
  assert.equal(p2.json.rows.length, 200);
  assert.equal(p1.json.truncated, true);
  const seen = new Set([...p1.json.rows, ...p2.json.rows].map((x) => x.name));
  assert.equal(seen.size, 400, 'paging with limit/offset skips no rows');
});

test('list_by_status candidate returns the candidate Statements', async (t) => {
  const { call, fake } = await setup(t);
  const r = await call('list_by_status', { namespace: 'acme', status: 'context:candidate' });
  assert.equal(r.isError, false, r.text);
  const req = fake.requests.find((x) => x.url.startsWith('/namespaces/acme/Statement?') &&
    wOf(x).includes('object = skos.chthonios.org/v1/context/Concept/candidate'));
  assert.ok(req);
  assert.ok(wOf(req).includes('predicate = owl.chthonios.org/v1/context/ObjectProperty/status'));
  assert.equal(r.json.count, 1);
  assert.equal(r.json.rows.length, 1);
  assert.equal(r.json.rows[0].name, 'alice-org-headOf-acme-ltd');
  assert.equal(r.json.rows[0].p, 'org:headOf');
  assert.equal(r.json.rows[0].status, 'context:candidate');
});

test('list_by_status context:candidat is isError with context:candidate among candidates', async (t) => {
  const { call } = await setup(t);
  const r = await call('list_by_status', { namespace: 'acme', status: 'context:candidat' });
  assert.equal(r.isError, true);
  assert.ok(r.json.candidates.some((c) => c.curie === 'context:candidate'), r.text);
});

test('list_by_status gate concept in a corpus namespace: found when it exists, isError when not', async (t) => {
  const { call } = await setup(t);
  const ok = await call('list_by_status', { namespace: 'acme', status: 'acme:legal-approved' });
  assert.equal(ok.isError, false, ok.text);
  assert.equal(ok.json.statusKey, 'skos.chthonios.org/v1/acme/Concept/legal-approved');
  assert.equal(ok.json.rows[0].name, 'bob-foaf-knows-alice');
  const bad = await call('list_by_status', { namespace: 'acme', status: 'acme:legal-aproved' });
  assert.equal(bad.isError, true);
  assert.match(bad.text, /legal-aproved/);
});

test('describe with only one of kind/apiVersion is isError', async (t) => {
  const { call } = await setup(t);
  const r = await call('describe', { resource: 'acme:alice', kind: 'Person' });
  assert.equal(r.isError, true);
  assert.match(r.text, /both/);
});

test('describe skips statements-about for Statements in reference namespaces', async (t) => {
  const { call, fake } = await setup(t);
  const r = await call('describe', { resource: 'org:headOf' });
  assert.equal(r.isError, false, r.text);
  const rows = Object.values(r.json.out.byPredicate).flat();
  assert.ok(rows.length > 0);
  assert.ok(rows.every((x) => x.about === undefined));
  assert.ok(!fake.requests.some((x) => wOf(x).some((w) => /^subject = context\.chthonios\.org\/v1\/org\/Statement\//.test(w))));
});

test('describe returns out, in and statements-about grouped by predicate', async (t) => {
  const { call } = await setup(t);
  const r = await call('describe', { resource: 'acme:alice' });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.json.key, 'foaf.chthonios.org/v1/acme/Person/alice');
  assert.deepEqual(r.json.resource.spec, aliceRes.spec);
  const out = r.json.out.byPredicate['org:headOf'];
  assert.equal(out.length, 1);
  assert.equal(out[0].o, 'acme:acme-ltd');
  assert.deepEqual(out[0].about['context:status'], ['context:candidate']);
  assert.deepEqual(out[0].about['dcterms:source'], ['"annual report"']);
  const inn = r.json.in.byPredicate['foaf:knows'];
  assert.equal(inn[0].s, 'acme:bob');
  assert.deepEqual(inn[0].about['context:status'].sort(), ['acme:legal-approved', 'context:accepted']);
  assert.equal(r.json.out.total, 1);
  assert.equal(r.json.in.total, 1);
});

test('get_term returns the term and its sub-terms, with cache info', async (t) => {
  const { call } = await setup(t);
  const r = await call('get_term', { term: 'org:headOf' });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.json.term.key, 'owl.chthonios.org/v1/org/ObjectProperty/headOf');
  assert.ok(Array.isArray(r.json.term.subTerms));
  assert.equal(r.json.term.subTermsTotal, r.json.term.subTerms.length);
  assert.ok(r.json.cache.builtAt);
  const live = await call('search_terms', { query: 'alice', includeNamespaces: ['acme'] });
  assert.ok(live.json.terms.some((x) => x.curie === 'acme:alice'), live.text);
});

test('save_statements writes a ResourceList of every page', async (t) => {
  const { call } = await setup(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chsave-'));
  const file = path.join(dir, 'acme.json');
  const r = await call('save_statements', { namespace: 'acme', path: file, expand: 'outgoing', depth: 2 });
  assert.equal(new URL(r.json.url).searchParams.get('expand'), 'outgoing');
  assert.equal(new URL(r.json.url).searchParams.get('depth'), '2');
  assert.equal(r.isError, false, r.text);
  assert.equal(r.json.path, file);
  assert.equal(r.json.count, acme.length + bulk.length);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved.apiVersion, 'iac.chthonios.org/v1');
  assert.equal(saved.kind, 'ResourceList');
  assert.equal(saved.metadata.count, acme.length + bulk.length);
  assert.equal(saved.spec.items.length, acme.length + bulk.length);
});

test('config_info shows header names, not values', async (t) => {
  const { call } = await setup(t);
  const r = await call('config_info');
  assert.equal(r.isError, false, r.text);
  assert.ok(r.text.includes('Authorization'));
  assert.ok(!r.text.includes('s3cret-value'));
  assert.ok(!r.text.includes('Bearer'));
});

test('get_prompt query-guide mentions apiVersion and search_terms', async (t) => {
  const { client } = await setup(t);
  const p = await client.getPrompt({ name: 'query-guide' });
  const text = p.messages.map((m) => m.content.text).join('\n');
  assert.match(text, /apiVersion/);
  assert.match(text, /search_terms/);
});

test('the server sends navigation instructions, and the prompt serves the research guide', async (t) => {
  const { client } = await setup(t);
  const text = client.getInstructions();
  assert.match(text, /search_terms/);
  assert.match(text, /apiVersion/);
  assert.match(text, /context:status/);
  const { renderSkills } = await import('../../src/install/skills.js');
  const installed = renderSkills({ cli: 'x' }).get('chth-ctx-research').get('navigation.md');
  const p = await client.getPrompt({ name: 'query-guide' });
  assert.equal(p.messages[0].content.text, installed);
});

test('a missing guide file degrades the prompt, not the server', async () => {
  const { queryGuide, SERVER_INSTRUCTIONS } = await import('../../src/mcp/prompts.js');
  const text = queryGuide('/nonexistent/navigation.md');
  assert.match(text, /missing from this install \(ENOENT\)/);
  assert.ok(text.endsWith(SERVER_INSTRUCTIONS));
});

test('resource chthonios://context/index.md reads the served overview', async (t) => {
  const { client } = await setup(t);
  const r = await client.readResource({ uri: 'chthonios://context/index.md' });
  assert.equal(r.contents[0].mimeType, 'text/markdown');
  assert.match(r.contents[0].text, /# Context/);
});

test('resources: get_resource, list_resources, get_document, kind_properties', async (t) => {
  const { call } = await setup(t);
  const g = await call('get_resource', { apiVersion: 'foaf.chthonios.org/v1', kind: 'Person', namespace: 'acme', name: 'alice' });
  assert.deepEqual(g.json.resource.spec, aliceRes.spec);
  const l = await call('list_resources', { apiVersion: 'skos.chthonios.org/v1', kind: 'Concept', namespace: 'context' });
  assert.equal(l.json.count, 4);
  const d = await call('get_document', { namespace: 'context', file: 'index.md' });
  assert.match(d.json.text, /# Context/);
  assert.equal(d.json.truncated, false);
  const k = await call('kind_properties', { apiVersion: 'foaf.chthonios.org/v1', kind: 'Person' });
  assert.equal(k.isError, false, k.text);
  assert.ok(k.json.groups.foaf);
  const missing = await call('kind_properties', { apiVersion: 'foaf.chthonios.org/v1', kind: 'Nope' });
  assert.equal(missing.isError, true);
  const nf = await call('get_resource', { apiVersion: 'foaf.chthonios.org/v1', kind: 'Person', namespace: 'acme', name: 'zed' });
  assert.equal(nf.isError, true);
  assert.equal(nf.json.status, 404);
  assert.equal(nf.json.method, 'GET');
});

test('query_statements resolves case-different CURIEs org:Organization and org:organization to different terms', async (t) => {
  const { call, fake } = await setup(t);
  const a = await call('query_statements', { object: 'org:Organization' });
  assert.equal(a.isError, false, a.text);
  const b = await call('query_statements', { predicate: 'org:organization' });
  assert.equal(b.isError, false, b.text);
  const ws = fake.requests.filter((x) => x.url.startsWith('/kinds/Statement?')).map(wOf);
  assert.ok(ws.some((w) => w[0] === 'object = owl.chthonios.org/v1/org/Class/Organization'), JSON.stringify(ws));
  assert.ok(ws.some((w) => w[0] === 'predicate = owl.chthonios.org/v1/org/ObjectProperty/organization-2'), JSON.stringify(ws));
});

test('config_info lists reference namespaces missing on the server', async (t) => {
  const { call } = await setup(t);
  assert.equal((await call('refresh_cache')).isError, false);
  const r = await call('config_info');
  assert.deepEqual(r.json.cache.missingNamespaces, ['ghost']);
  assert.ok(r.json.cache.serverCounts.acme === undefined && r.json.cache.serverCounts.foaf.statements > 0, r.text);
});

test('read tools reject path segments like ".." without sending a request', async (t) => {
  const { call, fake } = await setup(t);
  const n = fake.requests.length;
  const a = await call('get_resource', { apiVersion: 'foaf.chthonios.org/v1', kind: 'Person', namespace: 'acme', name: '..' });
  assert.equal(a.isError, true);
  const b = await call('get_document', { namespace: 'context', file: '../x' });
  assert.equal(b.isError, true);
  const c = await call('describe', { resource: { namespace: '..', apiVersion: 'foaf.chthonios.org/v1', kind: 'Person', name: 'x' } });
  assert.equal(c.isError, true);
  assert.equal(fake.requests.length, n);
});

test('config_info reports the kit setting, and warns only when releases are unprotected', async (t) => {
  const { call } = await setup(t);
  const r = await call('config_info');
  assert.equal(r.json.profile.kit, 'full');
  assert.equal(r.json.kit.setting, 'full');
  assert.equal(r.json.kit.releaseProtected, false);
  assert.deepEqual(r.json.kit.hooks, { enabled: false, reason: 'open' });
  assert.match(r.json.kit.warning, /No role binding protects kit releases on this server, so anyone who can write to it can change what agents load\. See "Kit access" in docs\/mcp\.md\./);
});

test('config_info gives no warning when releases are protected', async (t) => {
  const RBAC = 'rbac.chthonios.org/v1';
  const { call } = await setup(t, [
    { apiVersion: RBAC, kind: 'Role', metadata: { namespace: 'context-kit', name: 'r' }, spec: { rules: [{ apiGroups: ['kit.chthonios.org'], resources: ['Release'], verbs: ['create', 'update'] }] } },
    { apiVersion: RBAC, kind: 'RoleBinding', metadata: { namespace: 'context-kit', name: 'b' }, spec: { roleRef: { kind: 'Role', name: 'r', apiGroup: RBAC }, subjects: [] } },
  ]);
  const r = await call('config_info');
  assert.equal(r.json.kit.releaseProtected, true);
  assert.equal(r.json.kit.rolesProtected, false);
  assert.match(r.json.kit.warning, /^Anyone who can write to this server can change the roles that protect kit releases\. See "Kit access" in docs\/mcp\.md\.$/);
});

test('config_info gives no warning when releases and the roles are protected', async (t) => {
  const RBAC = 'rbac.chthonios.org/v1';
  const { call } = await setup(t, [
    { apiVersion: RBAC, kind: 'Role', metadata: { namespace: 'context-kit', name: 'r' }, spec: { rules: [{ apiGroups: ['kit.chthonios.org'], resources: ['Release'], verbs: ['create', 'update'] }] } },
    { apiVersion: RBAC, kind: 'RoleBinding', metadata: { namespace: 'context-kit', name: 'b' }, spec: { roleRef: { kind: 'Role', name: 'r', apiGroup: RBAC }, subjects: [] } },
    { apiVersion: RBAC, kind: 'Role', metadata: { namespace: 'default', name: 'ra' }, spec: { rules: [{ apiGroups: ['rbac.chthonios.org'], resources: ['Role', 'RoleBinding'], verbs: ['create', 'update', 'delete'] }] } },
    { apiVersion: RBAC, kind: 'RoleBinding', metadata: { namespace: 'default', name: 'ba' }, spec: { roleRef: { kind: 'Role', name: 'ra', apiGroup: RBAC }, subjects: [] } },
  ]);
  const r = await call('config_info');
  assert.deepEqual(r.json.kit, { setting: 'full', releaseProtected: true, rolesProtected: true, hooks: { enabled: true, reason: 'protected' } });
});

test('config_info still works when the access rules cannot be read', async (t) => {
  const { call } = await setup(t, [], { htmlErrorFor: (m, p) => (p.startsWith('/kinds/Role') ? 403 : p.startsWith('/namespaces/ghost/') ? 404 : undefined) });
  const r = await call('config_info');
  assert.equal(r.isError, false, r.text);
  assert.equal(r.json.kit.releaseProtected, null);
  assert.ok('rolesProtected' in r.json.kit && r.json.kit.rolesProtected === null);
  assert.match(r.json.kit.note, /403/);
  assert.doesNotMatch(r.text, /Gateway Time-out|<html>/);
  assert.deepEqual(r.json.kit.hooks, { enabled: false, reason: 'unknown' });
  assert.equal(r.json.kit.warning, undefined);
});

test('config_info with kit off does not ask about protection', async (t) => {
  const { call, fake } = await setup(t, [], { kit: 'off' });
  const n = fake.requests.length;
  const r = await call('config_info');
  assert.deepEqual(r.json.kit, { setting: 'off', hooks: { enabled: false, reason: 'off' } });
  assert.ok(!fake.requests.slice(n).some((q) => q.url.startsWith('/kinds/Role')));
});

// A config_info call against a base URL of its own, with the kit check's limit shortened.
async function infoAt(t, baseUrl, kitCheckMs) {
  const config = {
    profile: 'p', profiles: { p: { baseUrl, headers: {}, referenceNamespaces: ['foaf'] } },
    cacheDir: fs.mkdtempSync(path.join(os.tmpdir(), 'chtools-')), timeoutMs: 10000, applyBatch: 150, cacheTtlHours: 1, env: {}, kitCheckMs,
  };
  const server = createServer({ config });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(st), client.connect(ct)]);
  t.after(() => client.close());
  const started = Date.now();
  const r = await client.callTool({ name: 'config_info', arguments: {} });
  return { r, json: JSON.parse(r.content[0].text), ms: Date.now() - started };
}

test('config_info still answers when the server is down', async (t) => {
  const s = http.createServer();
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const { port } = s.address();
  await new Promise((ok) => s.close(ok));
  const { r, json } = await infoAt(t, `http://127.0.0.1:${port}/iac`, 300);
  assert.equal(r.isError, undefined);
  assert.equal(json.kit.releaseProtected, null);
  assert.ok('rolesProtected' in json.kit && json.kit.rolesProtected === null);
  assert.ok(json.kit.note);
  assert.equal(json.kit.warning, undefined);
});

test('config_info gives up on a slow server within the kit check limit', async (t) => {
  const s = http.createServer(() => {}); // never answers
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  t.after(() => { s.closeAllConnections(); s.close(); });
  const { json, ms } = await infoAt(t, `http://127.0.0.1:${s.address().port}/iac`, 200);
  assert.equal(json.kit.releaseProtected, null);
  assert.ok('rolesProtected' in json.kit && json.kit.rolesProtected === null);
  assert.ok(json.kit.note);
  assert.ok(ms < 1500, `took ${ms} ms`);
});
