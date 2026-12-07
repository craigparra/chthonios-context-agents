import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFake } from '../mcp/fake-server.js';
import { runTerms as run } from '../../src/tools/terms.js';

const CTX = 'context.chthonios.org/v1';
const ref = (namespace, apiVersion, kind, name) => ({ namespace, apiVersion, kind, name });
const stmt = (name, ns, subject, predicate, object) => ({ apiVersion: CTX, kind: 'Statement', metadata: { name, namespace: ns }, spec: { subject, predicate, object } });
const RDF_TYPE = ref('rdf', 'rdf.chthonios.org/v1', 'Property', 'type');
const LABEL = ref('rdfs', 'owl.chthonios.org/v1', 'AnnotationProperty', 'label');
const COMMENT = ref('rdfs', 'owl.chthonios.org/v1', 'AnnotationProperty', 'comment');
const DOMAIN = ref('rdfs', 'rdf.chthonios.org/v1', 'Property', 'domain');
const RANGE = ref('rdfs', 'rdf.chthonios.org/v1', 'Property', 'range');
const OWL_CLASS = ref('owl', 'rdfs.chthonios.org/v1', 'Class', 'Class');
const OBJ_PROP = ref('owl', 'rdfs.chthonios.org/v1', 'Class', 'ObjectProperty');
const AGENT = ref('foaf', 'owl.chthonios.org/v1', 'Class', 'Agent');
const PERSON = ref('foaf', 'owl.chthonios.org/v1', 'Class', 'Person');
const KNOWS = ref('foaf', 'owl.chthonios.org/v1', 'ObjectProperty', 'knows');
const TITLE = ref('dcterms', 'rdf.chthonios.org/v1', 'Property', 'title');
const EN = (value) => ({ value, language: 'en' });

const statements = [
  stmt('a', 'foaf', AGENT, RDF_TYPE, OWL_CLASS), stmt('b', 'foaf', AGENT, LABEL, EN('Agent')),
  stmt('c', 'foaf', PERSON, RDF_TYPE, OWL_CLASS), stmt('d', 'foaf', PERSON, LABEL, EN('Person')),
  stmt('e', 'foaf', KNOWS, RDF_TYPE, OBJ_PROP), stmt('f', 'foaf', KNOWS, LABEL, EN('knows')),
  stmt('g', 'foaf', KNOWS, COMMENT, EN('A person known by this person (indicating some level of reciprocated interaction).')),
  stmt('h', 'foaf', KNOWS, DOMAIN, PERSON), stmt('i', 'foaf', KNOWS, RANGE, PERSON),
  stmt('j', 'dcterms', TITLE, RDF_TYPE, ref('rdf', 'rdfs.chthonios.org/v1', 'Class', 'Property')),
  stmt('k', 'dcterms', TITLE, LABEL, EN('Title')), stmt('l', 'dcterms', TITLE, COMMENT, EN('A name given to the resource.')),
];
const crds = [{
  apiVersion: 'iac.chthonios.org/v1', kind: 'CustomResourceDefinition', metadata: { name: 'foaf-chthonios-org-v1-Person' },
  spec: { apiVersion: 'foaf.chthonios.org/v1', kind: 'Person', schema: { schema: { type: 'object', properties: { spec: { type: 'object', properties: {
    foaf: { type: 'object', properties: { name: { type: 'string' }, knows: { type: 'object' } } },
    dcterms: { type: 'object', properties: { title: { type: 'string' } } },
  } } } } } },
}];

let fake;
let saved;
before(async () => {
  fake = await startFake({ statements, crds });
  saved = { cwd: process.cwd(), HOME: process.env.HOME, ns: process.env.CHTHONIOS_REFERENCE_NAMESPACES, base: process.env.CHTHONIOS_BASE };
  process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'terms-home-'));
  process.env.CHTHONIOS_REFERENCE_NAMESPACES = 'foaf,dcterms';
  delete process.env.CHTHONIOS_BASE;
  process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), 'terms-cwd-'))); // an empty workspace: no pack files anywhere near
});
after(async () => {
  process.chdir(saved.cwd);
  process.env.HOME = saved.HOME;
  for (const [k, v] of [['CHTHONIOS_REFERENCE_NAMESPACES', saved.ns], ['CHTHONIOS_BASE', saved.base]]) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  await fake.close();
});

async function runTerms(...argv) {
  let out = '';
  let err = '';
  const code = await run(['--base', fake.baseUrl, ...argv], { out: (s) => { out += s; }, err: (s) => { err += s; } });
  return { out, err, code };
}

test('search finds a property', async () => {
  const r = await runTerms('search', 'known');
  assert.equal(r.code, 0);
  assert.match(r.out, /foaf:knows {2}\[property, kind ObjectProperty\]/);
  assert.match(r.err, /-- 1 match\(es\)/);
});

test('get prints the reference', async () => {
  const r = await runTerms('get', 'dcterms:title');
  assert.ok(r.out.includes('ref: { namespace: dcterms, apiVersion: rdf.chthonios.org/v1, kind: Property, name: title }'));
  assert.ok(r.out.includes('comment: A name given to the resource.'));
  assert.ok(r.out.includes('rdf:type: rdf:Property'));
});

test('get shows domain and range', async () => {
  const r = await runTerms('get', 'foaf:knows');
  assert.ok(r.out.includes('domain: foaf:Person'));
  assert.ok(r.out.includes('range: foaf:Person'));
});

test('get of an unknown term fails with the hint', async () => {
  const r = await runTerms('get', 'foaf:nope');
  assert.equal(r.code, 1);
  assert.match(r.err, /no term foaf:nope is loaded/);
});

test('props lists the domain properties', async () => {
  const r = await runTerms('props', 'foaf.chthonios.org/v1', 'Person');
  assert.ok(r.out.includes('foaf: knows, name'));
  assert.ok(r.out.includes('dcterms: title'));
  const g = await runTerms('props', 'foaf.chthonios.org/v1', 'Person', 'dcterms');
  assert.equal(g.out, 'dcterms: title\n');
  assert.equal((await runTerms('props', 'foaf.chthonios.org/v1', 'Nope')).code, 1);
});

test('--with adds terms from your own files', async () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'terms-with-')), 'r.yaml');
  fs.writeFileSync(f, 'apiVersion: owl.chthonios.org/v1\nkind: Class\nmetadata: {name: Widget, namespace: mine}\nspec:\n  rdfs: {label: {value: Widget, language: en}, comment: A thing.}\n');
  const r = await runTerms('search', 'widget', '--with', f);
  assert.ok(r.out.includes('mine:Widget  [class, kind Class]'));
  const g = await runTerms('get', 'mine:Widget', '--with', f);
  assert.ok(g.out.includes(`file: ${f}`));
});

test('usage errors exit 2', async () => {
  assert.equal((await runTerms()).code, 2);
  assert.equal((await runTerms('search', 'x', '--type', 'bogus')).code, 2);
});

test('the catalogue is cached, and --refresh rebuilds it', async () => {
  await runTerms('search', 'known');
  const n = fake.requests.length;
  await runTerms('search', 'person');
  assert.equal(fake.requests.length, n, 'the second run should read the cache');
  await runTerms('--refresh', 'search', 'person');
  assert.ok(fake.requests.length > n);
});

test('no pack files are read', async () => {
  const real = fs.readFileSync;
  const packFile = /(classes|properties|instances|status)\.yaml$|CustomResourceDefinitions\.yaml$/;
  fs.readFileSync = (p, ...a) => {
    if (packFile.test(String(p))) throw new Error(`read a pack file: ${p}`);
    return real(p, ...a);
  };
  try {
    assert.ok((await runTerms('search', 'title')).out.includes('dcterms:title'));
  } finally { fs.readFileSync = real; }
});

test('a malformed --with file fails naming the file', async () => {
  fs.writeFileSync('bad-with.yaml', 'a: 1\nb: [1,\nc: 2\n');
  const r = await runTerms('search', 'known', '--with', 'bad-with.yaml');
  assert.equal(r.code, 1);
  assert.match(r.err, /^bad-with\.yaml:\d+: /);
});
