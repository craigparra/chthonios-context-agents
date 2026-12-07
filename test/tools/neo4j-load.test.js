import { test, describe, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import { runNeo4j } from '../../src/tools/neo4j/load.js';
import { startFake } from '../mcp/fake-server.js';

// Port of skills/neo4j-export/scripts/test_load.py. The Neo4j tests run only with NEO4J_TEST_URI and
// NEO4J_TEST_PASSWORD set, and write only to namespaces starting zz-test-, which they delete.
const SG = 'context.chthonios.org/v1';
const TEST_URI = process.env.NEO4J_TEST_URI;
const TEST_PASSWORD = process.env.NEO4J_TEST_PASSWORD;
const FIXTURE = path.resolve(import.meta.dirname, '../fixtures/statements.yaml');

const ref = (namespace, kind, name, apiVersion = 'foaf.chthonios.org/v1') => ({ namespace, apiVersion, kind, name });
const LABEL = ref('rdfs', 'Property', 'label', 'rdf.chthonios.org/v1');
const COMMENT = ref('rdfs', 'Property', 'comment', 'rdf.chthonios.org/v1');
const KNOWS = ref('foaf', 'ObjectProperty', 'knows', 'owl.chthonios.org/v1');
const st = (ns, name, s, p, o) => ({ apiVersion: SG, kind: 'Statement', metadata: { name, namespace: ns }, spec: { subject: s, predicate: p, object: o } });

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'neo4j-'));

async function quiet(argv, { env = {}, answer = '', driverFactory } = {}) {
  let text = '';
  const add = (s) => { text += s; };
  const code = await runNeo4j(argv, { out: add, err: add, prompt: async () => answer }, { env: { HOME: tmp(), ...env }, driverFactory });
  return { code, text };
}

describe('arguments', () => {
  test('--replace refuses a w= query', async () => {
    const r = await quiet(['--replace', '--dry-run', 'http://localhost:8080/iac/kinds/Statement?apiVersion=x&w=predicate = y']);
    assert.equal(r.code, 2);
    assert.match(r.text, /--replace/);
  });

  test('needs an input or --all', async () => {
    const r = await quiet(['--dry-run']);
    assert.equal(r.code, 2);
    assert.match(r.text, /give at least one INPUT, or --all/);
  });

  test('--batch must be a positive integer', async () => {
    for (const b of ['0', '-3', 'x']) {
      const r = await quiet(['--dry-run', '--batch', b, FIXTURE]);
      assert.equal(r.code, 2, b);
      assert.match(r.text, /--batch/);
    }
  });

  test('--dry-run counts without connecting or a password', async () => {
    const r = await quiet(['--dry-run', FIXTURE], { env: { NEO4J_URI: 'bolt://127.0.0.1:1' } });
    assert.equal(r.code, 0, r.text);
    assert.match(r.text, /^statements \d+$/m);
    assert.match(r.text, /^resources  \d+$/m);
    assert.match(r.text, /^rels       \d+ in \d+ types$/m);
    assert.match(r.text, /^literals   \d+ in \d+ properties$/m);
    assert.match(r.text, /^node only  0 \(predicate not a CURIE\)$/m);
    assert.match(r.text, /^namespaces demo/m);
    assert.match(r.text, /^elapsed    \d+\.\ds$/m);
  });

  test('--dry-run lists statements that load as nodes only', async () => {
    const f = path.join(tmp(), 's.yaml');
    fs.writeFileSync(f, YAML.stringify(st('zz-test-a', 's1', ref('zz-test-a', 'Person', 'x'), 'is related to', ref('zz-test-a', 'Person', 'y'))));
    const r = await quiet(['--dry-run', f]);
    assert.equal(r.code, 0, r.text);
    assert.match(r.text, /node only  1/);
    assert.match(r.text, /no direct relationship for context\.chthonios\.org\/v1\/zz-test-a\/Statement\/s1: predicate 'is related to' is not a valid relationship type/);
  });

  test('a real load needs NEO4J_PASSWORD', async () => {
    const r = await quiet([FIXTURE]);
    assert.equal(r.code, 2);
    assert.match(r.text, /set NEO4J_PASSWORD/);
  });

  test('an unreachable Neo4j exits 2', async () => {
    const r = await quiet(['--uri', 'bolt://127.0.0.1:1', FIXTURE], { env: { NEO4J_PASSWORD: 'x' } });
    assert.equal(r.code, 2, r.text);
    assert.match(r.text, /can't reach Neo4j at bolt:\/\/127\.0\.0\.1:1: ServiceUnavailable/);
  });

  test('--all reads every Statement on the service', async () => {
    const fake = await startFake();
    try {
      const r = await quiet(['--all', '--dry-run', '--base', fake.baseUrl]);
      assert.equal(r.code, 0, r.text);
      assert.match(r.text, /^statements /m);
      const urls = fake.requests.map((q) => q.url);
      assert.ok(urls.some((u) => /\/kinds\/Statement\?/.test(u) && /apiVersion=context\.chthonios\.org(%2F|\/)v1/.test(u)), JSON.stringify(urls));
    } finally {
      await fake.close();
    }
  });
});

// A driver that records what it is asked, for the paths that need no database.
function fakeDriver() {
  const queries = [];
  const result = { summary: { counters: { updates: () => ({}) } }, records: [] };
  const run = async (q) => { queries.push(q); return result; };
  const session = { run, executeWrite: async (fn) => fn({ run }), close: async () => {} };
  return { queries, verifyConnectivity: async () => {}, session: () => session, close: async () => {} };
}

describe('--wipe', () => {
  const run = async (flags, answer) => {
    const driver = fakeDriver();
    let text = ''; const prompts = [];
    const code = await runNeo4j([...flags, '--wipe', FIXTURE], {
      out: (s) => { text += s; }, err: (s) => { text += s; }, prompt: async (q) => { prompts.push(q); return answer; },
    }, { env: { HOME: tmp(), NEO4J_PASSWORD: 'x' }, driverFactory: () => driver });
    return { code, text, prompts, queries: driver.queries };
  };
  const wiped = (r) => r.queries.some((q) => q.startsWith('MATCH (n) CALL { WITH n DETACH DELETE n }'));

  test('without --yes, a non-interactive run refuses and deletes nothing', async () => {
    const r = await run([], '');
    assert.equal(r.code, 2);
    assert.match(r.text, /not wiped/);
    assert.deepEqual(r.prompts, ['Delete everything in neo4j? [y/N] ']);
    assert.ok(!wiped(r));
  });

  test('answering yes wipes, then loads', async () => {
    const r = await run([], ' Yes ');
    assert.equal(r.code, 0, r.text);
    assert.ok(wiped(r));
    assert.match(r.text, /^statements /m);
  });

  test('--yes does not ask', async () => {
    const r = await run(['--yes'], '');
    assert.equal(r.code, 0, r.text);
    assert.deepEqual(r.prompts, []);
    assert.ok(wiped(r));
  });
});

describe('Neo4j', { skip: !(TEST_URI && TEST_PASSWORD) && 'set NEO4J_TEST_URI and NEO4J_TEST_PASSWORD' }, () => {
  const NS = ['zz-test-a', 'zz-test-b'];
  let driver; let dir; let n = 0;
  const env = { NEO4J_URI: TEST_URI, NEO4J_PASSWORD: TEST_PASSWORD };

  const cypher = async (q, params = {}) => {
    const s = driver.session();
    try { return (await s.run(q, params)).records.map((r) => r.toObject()); } finally { await s.close(); }
  };
  const clean = () => cypher('MATCH (n:Resource) WHERE n.namespace IN $ns DETACH DELETE n', { ns: NS });
  const load = async (statements, ...flags) => {
    n += 1;
    const f = path.join(dir, `in${n}.yaml`);
    fs.writeFileSync(f, statements.map((s) => YAML.stringify(s)).join('---\n'));
    const r = await quiet([...flags, f], { env });
    assert.equal(r.code, 0, r.text);
    return r;
  };
  const prop = async (ns, name, p) => {
    const rows = await cypher(`MATCH (n:Resource {namespace: $ns, name: $name}) RETURN n.\`${p}\` AS v`, { ns, name });
    const v = rows.length ? rows[0].v : null; // an orphaned node is deleted
    return v === null || v === undefined ? null : [...v].sort();
  };

  before(async () => {
    const neo4j = (await import('neo4j-driver')).default;
    driver = neo4j.driver(TEST_URI, neo4j.auth.basic('neo4j', TEST_PASSWORD));
  });
  after(async () => { await driver.close(); });
  beforeEach(async () => { dir = tmp(); n = 0; await clean(); });
  afterEach(clean);

  test('changed literal replaced', async () => {
    const x = ref(NS[0], 'Person', 'x');
    await load([st(NS[0], 's1', x, LABEL, 'Old')]);
    await load([st(NS[0], 's1', x, LABEL, 'New')]);
    assert.deepEqual(await prop(NS[0], 'x', 'rdfs:label'), ['New']);
  });

  test('replace removes a deleted literal', async () => {
    const a = NS[0]; const x = ref(a, 'Person', 'x');
    await load([st(a, 's1', x, LABEL, 'L'), st(a, 's2', x, COMMENT, 'C')]);
    await load([st(a, 's1', x, LABEL, 'L')], '--replace');
    assert.deepEqual(await prop(a, 'x', 'rdfs:label'), ['L']);
    assert.equal(await prop(a, 'x', 'rdfs:comment'), null);
  });

  test('replace keeps the other namespace literal', async () => {
    const [a, b] = NS; const x = ref(a, 'Person', 'x');
    await load([st(a, 's1', x, LABEL, 'A'), st(b, 's1', x, LABEL, 'B')]);
    await load([st(a, 's1', x, LABEL, 'C')], '--replace');
    assert.deepEqual(await prop(a, 'x', 'rdfs:label'), ['B', 'C']);
  });

  test('literal moves with a changed subject', async () => {
    const a = NS[0];
    await load([st(a, 's1', ref(a, 'Person', 'x'), LABEL, 'L')]);
    await load([st(a, 's1', ref(a, 'Person', 'y'), LABEL, 'L')]);
    assert.equal(await prop(a, 'x', 'rdfs:label'), null);
    assert.deepEqual(await prop(a, 'y', 'rdfs:label'), ['L']);
  });

  test('replace removes orphans', async () => {
    const a = NS[0]; const [x, y, z] = ['x', 'y', 'z'].map((m) => ref(a, 'Person', m));
    await load([st(a, 's1', x, KNOWS, y)]);
    await load([st(a, 's1', x, KNOWS, z)], '--replace');
    const names = (await cypher("MATCH (n:Resource {namespace: $ns}) WHERE n.kind = 'Person' RETURN n.name AS n ORDER BY n", { ns: a })).map((r) => r.n);
    assert.deepEqual(names, ['x', 'z']);
  });
});
