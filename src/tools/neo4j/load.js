import neo4j from 'neo4j-driver';
import { openTarget, parseToolArgs } from '../runtime.js';
import { loadInputs } from '../load.js';
import { LABEL, REL_TYPE, STATEMENT_GROUP, buildRows, dedupe } from './mapping.js';

// Port of skills/neo4j-export/scripts/load.py: load context.chthonios.org/v1 Statements into Neo4j (graph shape C).
// Exit 0 on success (Statements whose predicate isn't a CURIE load as nodes only, and are listed), 2 on usage or
// connection errors. The Cypher text is load.py's.

const USAGE = `usage: neo4j [INPUT ...] [--all] [--base URL] [--profile NAME] [--uri URI] [--user USER] [--database DB]
             [--replace] [--wipe] [--yes] [--batch N] [--dry-run]
`;
const HELP = `${USAGE}
Load chthonios context Statements into Neo4j.
Inputs: Statements YAML, a ResourceList JSON/YAML, an API list URL or a w= query URL.
--all        every Statement on the service
--base       chthonios API base (default http://localhost:8080/iac; then CHTHONIOS_BASE, then the profile's baseUrl)
--uri        default $NEO4J_URI, else bolt://localhost:7687
--user       default $NEO4J_USER, else neo4j
--database   default neo4j
--replace    make Neo4j match the input for the namespaces it covers
--wipe       delete everything in the database first
--yes        don't ask before --wipe
--batch      rows per transaction (default 1000)
--dry-run    parse and count; don't connect
The password comes from NEO4J_PASSWORD only.
`;
const STRUCTURAL = 'SUBJECT|PREDICATE|OBJECT|CONTEXT';
const STATEMENT_FIELDS = ['predicate', 'object_kind', 'value', 'datatype', 'language', 'object_json', 'context_text', 'loaded_at'];
const COUNTERS = [
  ['nodes_created', 'nodesCreated'], ['nodes_deleted', 'nodesDeleted'], ['relationships_created', 'relationshipsCreated'],
  ['relationships_deleted', 'relationshipsDeleted'], ['properties_set', 'propertiesSet'], ['labels_added', 'labelsAdded'],
];

export class Fail extends Error {
  constructor(message, code = 2) { super(message); this.code = code; }
}

function parse(argv, env) {
  const { values, positionals } = parseToolArgs(argv, {
    allowPositionals: true,
    options: {
      all: { type: 'boolean', default: false },
      uri: { type: 'string', default: env.NEO4J_URI ?? 'bolt://localhost:7687' },
      user: { type: 'string', default: env.NEO4J_USER ?? 'neo4j' },
      database: { type: 'string', default: 'neo4j' },
      replace: { type: 'boolean', default: false },
      wipe: { type: 'boolean', default: false },
      yes: { type: 'boolean', default: false },
      batch: { type: 'string', default: '1000' },
      'dry-run': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) return { help: true };
  if (!/^\s*[+-]?\d+\s*$/.test(values.batch)) throw new Error(`argument --batch: invalid int value: '${values.batch}'`);
  values.batch = Number(values.batch);
  const inputs = [...positionals];
  if (!inputs.length && !values.all) throw new Error('give at least one INPUT, or --all');
  if (values.batch < 1) throw new Error('--batch must be positive');
  if (values.replace && inputs.some((i) => queryOf(i).includes('w='))) {
    throw new Error('--replace with a w= query would delete the rest of every namespace the query touches; load the whole namespace instead');
  }
  return { values, inputs };
}

// urlsplit(i).query
const queryOf = (s) => {
  const noFragment = s.split('#')[0];
  const q = noFragment.indexOf('?');
  return q < 0 ? '' : noFragment.slice(q + 1);
};

function* chunks(items, n) {
  for (let i = 0; i < items.length; i += n) yield items.slice(i, i + n);
}

const namespacesOf = (statements) => [...new Set(statements.map((st) => st.metadata.namespace))].sort();

function reportCounts(io, rows, namespaces) {
  io.out(`statements ${rows.statements.length}\n`);
  io.out(`resources  ${Object.keys(rows.resources).length}\n`);
  const relCounts = Object.entries(rows.rels).map(([t, v]) => [t, v.length]);
  io.out(`rels       ${relCounts.reduce((n, [, c]) => n + c, 0)} in ${relCounts.length} types\n`);
  for (const [t, n] of [...relCounts].sort((a, b) => b[1] - a[1]).slice(0, 10)) io.out(`  ${t.padEnd(40)} ${n}\n`);
  io.out(`literals   ${Object.values(rows.literals).reduce((n, v) => n + v.length, 0)} in ${Object.keys(rows.literals).length} properties\n`);
  io.out(`node only  ${rows.skipped.length} (predicate not a CURIE)\n`);
  io.out(`namespaces ${namespaces.join(' ')}\n`);
}

class Writer {
  constructor(driver, database, batch) {
    this.driver = driver; this.database = database; this.batch = batch;
    this.counts = new Map();
  }

  // One auto-commit query, or one write transaction per batch of rows.
  async run(phase, query, rows = null, params = {}) {
    const session = this.driver.session({ database: this.database });
    try {
      if (rows === null) {
        this.count(phase, (await session.run(query, params)).summary.counters.updates());
        return;
      }
      for (const part of chunks(rows, this.batch)) {
        const counters = await session.executeWrite(async (tx) => (await tx.run(query, { rows: part, ...params })).summary.counters.updates());
        this.count(phase, counters);
      }
    } finally {
      await session.close();
    }
  }

  // The (subject uid, predicate) pairs a query returns, over batches of rows.
  async read(query, rows) {
    const out = new Map();
    const session = this.driver.session({ database: this.database });
    try {
      for (const part of chunks(rows, this.batch)) {
        for (const r of (await session.run(query, { rows: part })).records) {
          const pair = [r.get('subject'), r.get('predicate')];
          out.set(JSON.stringify(pair), pair);
        }
      }
    } finally {
      await session.close();
    }
    return out;
  }

  count(phase, c) {
    for (const [name, key] of COUNTERS) {
      const v = c?.[key] ?? 0;
      if (v) this.counts.set(`${phase}\0${name}`, (this.counts.get(`${phase}\0${name}`) ?? 0) + v);
    }
  }
}

async function schema(w) {
  await w.run('schema', 'CREATE CONSTRAINT resource_uid IF NOT EXISTS FOR (r:Resource) REQUIRE r.uid IS UNIQUE');
  await w.run('schema', 'CREATE INDEX resource_curie IF NOT EXISTS FOR (r:Resource) ON (r.curie)');
  await w.run('schema', 'CREATE INDEX resource_namespace IF NOT EXISTS FOR (r:Resource) ON (r.namespace)');
}

async function wipe(w, database, yes, io) {
  if (!yes) {
    const answer = await io.prompt(`Delete everything in ${database}? [y/N] `);
    if (!['y', 'yes'].includes(String(answer ?? '').trim().toLowerCase())) throw new Fail('not wiped');
  }
  await w.run('wipe', 'MATCH (n) CALL { WITH n DETACH DELETE n } IN TRANSACTIONS OF 10000 ROWS');
}

const OLD_LITERALS = `
    UNWIND $rows AS u MATCH (s:Resource {uid: u})-[:SUBJECT]->(n) WHERE s.object_kind = 'literal'
    RETURN n.uid AS subject, s.predicate AS predicate`;

// Delete the covered namespaces' Statements (and their direct relationships) that aren't in the input.
// Incoming links to Statements that stay in the input are kept. Returns the (subject, predicate) literal lists
// the deleted Statements contributed to, for recomputeLiterals.
async function replace(w, rows, namespaces) {
  const byNs = {};
  for (const r of rows.statements) (byNs[r.uid.split('/')[2]] ??= []).push(r.uid);
  const touched = new Map();
  for (const ns of namespaces) {
    const session = w.driver.session({ database: w.database });
    let stale;
    try {
      const res = await session.run(
        'MATCH (s:Statement:Resource {namespace: $ns, apiVersion: $group}) WHERE NOT s.uid IN $keep RETURN s.uid AS uid',
        { ns, group: STATEMENT_GROUP, keep: byNs[ns] ?? [] });
      stale = res.records.map((r) => r.get('uid'));
    } finally {
      await session.close();
    }
    for (const [k, v] of await w.read(OLD_LITERALS, stale)) touched.set(k, v);
    await w.run('replace', `
            UNWIND $rows AS u MATCH (s:Resource {uid: u})
            OPTIONAL MATCH (s)-[:SUBJECT]->()-[r]->() WHERE r.statement = u
            DELETE r
            WITH DISTINCT s
            DETACH DELETE s`, stale);
  }
  return touched;
}

// Clear the outgoing links and direct relationships of the Statements about to be loaded, so a changed
// subject, object or context doesn't leave its old edge behind. Returns the (subject, predicate) literal lists
// their previous versions contributed to, for recomputeLiterals.
async function refresh(w, rows) {
  const uids = rows.statements.map((r) => r.uid);
  const touched = await w.read(OLD_LITERALS, uids);
  await w.run('refresh', `
        UNWIND $rows AS u MATCH (s:Resource {uid: u})
        OPTIONAL MATCH (s)-[:SUBJECT]->()-[r]->() WHERE r.statement = u
        DELETE r`, uids);
  await w.run('refresh', `
        UNWIND $rows AS u MATCH (s:Resource {uid: u})-[l:${STRUCTURAL}]->() DELETE l`, uids);
  return touched;
}

// Literal list properties are derived data: rebuild each (subject, predicate) list from the literal
// Statement nodes now linked to the subject, from every namespace. An empty list removes the property.
async function recomputeLiterals(w, pairs) {
  const byPredicate = new Map();
  for (const [subject, predicate] of pairs.values()) {
    if (predicate && REL_TYPE.test(predicate)) {
      if (!byPredicate.has(predicate)) byPredicate.set(predicate, new Set());
      byPredicate.get(predicate).add(subject);
    }
  }
  for (const prop of [...byPredicate.keys()].sort()) {
    await w.run('literals', `
            UNWIND $rows AS u MATCH (n:Resource {uid: u})
            OPTIONAL MATCH (s:Statement)-[:SUBJECT]->(n) WHERE s.predicate = $p AND s.object_kind = 'literal'
            WITH n, reduce(acc = [], v IN collect(s.value) | CASE WHEN v IN acc THEN acc ELSE acc + v END) AS vs
            SET n.\`${prop}\` = CASE WHEN size(vs) = 0 THEN null ELSE vs END`, [...byPredicate.get(prop)].sort(), { p: prop });
  }
}

// A node with no relationships exists only because something once referenced it.
const removeOrphans = (w) => w.run('orphans', 'MATCH (n:Resource) WHERE NOT (n)--() DELETE n');

async function write(w, rows) {
  const resources = Object.values(rows.resources);
  await w.run('resources', `
        UNWIND $rows AS r MERGE (n:Resource {uid: r.uid})
        SET n.namespace = r.namespace, n.apiVersion = r.apiVersion, n.kind = r.kind, n.name = r.name,
            n.curie = r.curie`, resources);
  const byKind = {};
  for (const r of resources) if (LABEL.test(r.kind)) (byKind[r.kind] ??= []).push(r.uid);
  for (const kind of Object.keys(byKind).sort()) {
    await w.run('labels', `UNWIND $rows AS u MATCH (n:Resource {uid: u}) SET n:\`${kind}\``, byKind[kind]);
  }

  const sets = STATEMENT_FIELDS.map((f) => `s.${f} = r.${f}`).join(', ');
  await w.run('statements', `
        UNWIND $rows AS r MATCH (s:Resource {uid: r.uid}) SET ${sets}
        WITH s, r MATCH (subj:Resource {uid: r.subject_uid}) MERGE (s)-[:SUBJECT]->(subj)
        WITH s, r OPTIONAL MATCH (p:Resource {uid: r.predicate_uid})
        FOREACH (_ IN CASE WHEN p IS NULL THEN [] ELSE [1] END | MERGE (s)-[:PREDICATE]->(p))
        WITH s, r OPTIONAL MATCH (o:Resource {uid: r.object_uid})
        FOREACH (_ IN CASE WHEN o IS NULL THEN [] ELSE [1] END | MERGE (s)-[:OBJECT]->(o))
        WITH s, r OPTIONAL MATCH (c:Resource {uid: r.context_uid})
        FOREACH (_ IN CASE WHEN c IS NULL THEN [] ELSE [1] END | MERGE (s)-[:CONTEXT]->(c))`, rows.statements);

  for (const relType of Object.keys(rows.rels).sort()) {
    if (!REL_TYPE.test(relType)) throw new Error(`bad relationship type ${relType}`);
    await w.run('rels', `
            UNWIND $rows AS r MATCH (a:Resource {uid: r.start}), (b:Resource {uid: r.end})
            MERGE (a)-[x:\`${relType}\` {statement: r.statement}]->(b)
            SET x.namespace = r.namespace, x.context = r.context`, rows.rels[relType]);
  }
}

// ServiceUnavailable and AuthError, as the Python driver names them.
function connectionError(e) {
  if (e?.code === 'ServiceUnavailable' || e?.code === 'SessionExpired') return 'ServiceUnavailable';
  if (typeof e?.code === 'string' && e.code.startsWith('Neo.ClientError.Security.')) return 'AuthError';
  return null;
}

const defaultDriver = (uri, user, password) => neo4j.driver(uri, neo4j.auth.basic(user, password));

async function main(argv, io, { env, driverFactory }) {
  let parsed;
  try {
    parsed = parse(argv, env);
  } catch (e) {
    throw new Fail(`${USAGE}neo4j: error: ${e.message}`);
  }
  if (parsed.help) { io.out(HELP); return 0; }
  const { values: v, inputs } = parsed;
  const started = process.hrtime.bigint();
  const target = openTarget({ base: v.base, profile: v.profile, env, warn: io.err });
  if (v.all) inputs.push(`${target.profile.baseUrl.replace(/\/+$/, '')}/kinds/Statement?apiVersion=${STATEMENT_GROUP}`);
  const statements = dedupe(await loadInputs(inputs, { client: target.client }));
  const namespaces = namespacesOf(statements);
  const loadedAt = `${new Date().toISOString().slice(0, 19)}+00:00`;
  const rows = buildRows(statements, loadedAt);

  if (v['dry-run']) {
    reportCounts(io, rows, namespaces);
  } else {
    const password = env.NEO4J_PASSWORD;
    if (!password) throw new Fail('set NEO4J_PASSWORD');
    let w;
    const driver = driverFactory(v.uri, v.user, password);
    try {
      await driver.verifyConnectivity();
      w = new Writer(driver, v.database, v.batch);
      await schema(w);
      if (v.wipe) await wipe(w, v.database, v.yes, io);
      const touched = v.replace ? await replace(w, rows, namespaces) : new Map();
      for (const [k, p] of await refresh(w, rows)) touched.set(k, p);
      await write(w, rows);
      for (const [p, items] of Object.entries(rows.literals)) for (const i of items) touched.set(JSON.stringify([i.uid, p]), [i.uid, p]);
      await recomputeLiterals(w, touched);
      await removeOrphans(w);
    } catch (e) {
      const name = connectionError(e);
      if (name) throw new Fail(`can't reach Neo4j at ${v.uri}: ${name}`);
      throw e;
    } finally {
      await driver.close();
    }
    reportCounts(io, rows, namespaces);
    for (const [key, n] of [...w.counts].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const [phase, k] = key.split('\0');
      io.out(`  ${phase.padEnd(10)} ${k.padEnd(22)} ${n}\n`);
    }
  }

  for (const [stUid, reason] of rows.skipped) io.err(`no direct relationship for ${stUid}: ${reason}\n`);
  io.out(`elapsed    ${(Number(process.hrtime.bigint() - started) / 1e9).toFixed(1)}s\n`);
  return 0;
}

export async function runNeo4j(argv, io, { env = process.env, driverFactory = defaultDriver } = {}) {
  io = { prompt: async () => '', ...io }; // no prompt: not interactive, so --wipe needs --yes
  try {
    return await main(argv, io, { env, driverFactory });
  } catch (e) {
    if (e instanceof Fail) { io.err(`${e.message}\n`); return e.code; }
    io.err(`${e.message}\n`);
    return 1;
  }
}

export { HELP, USAGE };
