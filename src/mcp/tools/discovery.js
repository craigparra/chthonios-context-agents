import { z } from 'zod';
import { ChthoniosError } from '../client.js';
import { CORE, PARENT } from '../graph.js';
import { KIT_NAMESPACE } from '../../kit/version.js';
import { isRef } from '../refs.js';
import { childList, frontMatter, getBlock, parseRows, renderIndex, setBlock, setFrontMatter, upsertRow } from '../discovery.js';
import { CONTEXT_API, enc, mapLimit, segment, tool } from './util.js';

const PROV = 'prov.chthonios.org/v1';
const SYSTEM = ['context', 'default', 'iac-system', KIT_NAMESPACE];
const DISCOVER_PATH = '/documents/context/DISCOVER.md';
const lc = (s) => String(s ?? '').toLowerCase();
// Benchmark runs live under context-bench: repeated ingests of test corpora, which aren't knowledge to find.
const isBench = (n) => /^context-bench(-|$)/i.test(n);
const byName = (a, b) => (lc(a) < lc(b) ? -1 : 1);
const denied = (e) => e instanceof ChthoniosError && [401, 403].includes(e.status);
const now = () => `${new Date().toISOString().slice(0, 19)}Z`;

const textOf = (v) => {
  const x = Array.isArray(v) ? v[0] : v;
  const t = x !== null && typeof x === 'object' ? x.value : x;
  return t === undefined || t === null ? undefined : String(t);
};
const titleOf = (r) => textOf(r.spec?.dcterms?.title) ?? r.metadata.name;
const parentOf = (n) => n.metadata?.annotations?.[PARENT]?.split('/').at(-1);

async function readDoc(client, p) {
  try { return await client.getText(p); } catch (e) {
    if (e instanceof ChthoniosError && e.status === 404) return null;
    throw e;
  }
}
const indexPath = (ns) => `/documents/${enc(ns)}/index.md`;
const upload = (client, ns, file, text) => client.uploadBytes(ns, file, Buffer.from(text, 'utf8'), 'text/markdown');

// A list across namespaces leaves out what the user may not read but still counts it, so a later page can repeat items.
async function listKind(client, kind, apiVersion, w = []) {
  const { items } = await client.listAll(`/kinds/${kind}`, { apiVersion, w });
  return [...new Map(items.map((r) => [lc(`${r.metadata.namespace}/${r.metadata.name}`), r])).values()];
}

// Named graphs are the prov:Entity resources named g-<topic>. Older corpora may not follow that: then, all of them.
function graphsOf(entities) {
  const named = entities.filter((e) => /^g-/i.test(e.metadata.name));
  return (named.length ? named : entities).sort((a, b) => byName(a.metadata.name, b.metadata.name));
}

async function serverCorpora(client, isReference) {
  const [namespaces, entities, indexes] = await Promise.all([
    listKind(client, 'Namespace', CORE), listKind(client, 'Entity', PROV), listKind(client, 'Document', CORE, ['name = index.md']),
  ]);
  const byNs = new Map();
  for (const e of entities) {
    const k = lc(e.metadata.namespace);
    byNs.set(k, [...(byNs.get(k) ?? []), e]);
  }
  const indexed = new Set(indexes.map((d) => lc(d.metadata.namespace)));
  return new Map(namespaces.filter((n) => !isReference(n.metadata.name)).map((n) => {
    const parent = parentOf(n);
    return [lc(n.metadata.name), {
      namespace: n.metadata.name, ...(parent ? { parent } : {}),
      graphs: graphsOf(byNs.get(lc(n.metadata.name)) ?? []).map((g) => ({ name: g.metadata.name, title: titleOf(g) })),
      hasIndex: indexed.has(lc(n.metadata.name)),
    }];
  }));
}

// The facts of one namespace, read from the service.
async function readFacts(client, namespace, rows) {
  const list = async (kind, apiVersion) => (await client.listAll(`/namespaces/${enc(namespace)}/${kind}`, { apiVersion })).items;
  const [entities, documents, namespaces] = await Promise.all([list('Entity', PROV), list('Document', CORE), listKind(client, 'Namespace', CORE)]);
  const self = namespaces.find((n) => lc(n.metadata.name) === lc(namespace));
  if (!self) throw new Error(`no namespace ${namespace}: create it before indexing it`);
  const ns = self.metadata.name;

  const sourcesOf = (g) => [g.spec?.dcterms?.source ?? []].flat();
  const graphs = graphsOf(entities);
  const refs = new Map(graphs.flatMap(sourcesOf).filter(isRef).map((r) => [JSON.stringify(r), r]));
  const found = new Map(await mapLimit([...refs], 8, async ([key, r]) => {
    const p = `/namespaces/${enc(r.namespace)}/${enc(r.kind)}/${enc(r.name)}`;
    let res = null;
    try { res = await client.get(p, { apiVersion: r.apiVersion }); } catch (e) { if (!(e instanceof ChthoniosError)) throw e; }
    const title = res ? titleOf(res) : r.name;
    const resource = textOf(res?.spec?.bibo?.uri) ?? `/iac${p}?apiVersion=${r.apiVersion}`;
    return [key, { id: r.name, resource, title, part: r.kind === 'DocumentPart' }];
  }));
  const label = (s) => (isRef(s) ? found.get(JSON.stringify(s)).title : textOf(s));
  const titleFor = (n) => rows.find((r) => lc(r.namespace) === lc(n))?.title;
  const parent = parentOf(self);
  return {
    namespace: ns, parent,
    place: parent
      ? `Part of [${titleFor(parent) ?? parent}](../${parent}/index.md), in the [knowledge map](../context/DISCOVER.md) of this server.`
      : 'Part of the [knowledge map](../context/DISCOVER.md) of this server.',
    graphs: await mapLimit(graphs, 8, async (g) => ({
      name: g.metadata.name, title: titleOf(g), sources: sourcesOf(g).map(label).filter(Boolean),
      statements: (await client.list(`/namespaces/${enc(ns)}/Statement`, {
        apiVersion: CONTEXT_API, w: [`context = ${PROV}/${ns}/Entity/${g.metadata.name}`], limit: 1,
      })).count,
    })),
    // Session transcripts and baselines are the process's records, not something to read for the subject.
    documents: documents.map((d) => d.metadata.name).filter((n) => !/^(index\.md|session-[0-9a-f]{32}(\.txt)?|baseline-.*\.json)$/.test(n)).sort(byName),
    childrenOf: (p, own = []) => namespaces.filter((n) => lc(parentOf(n)) === lc(p)).map((n) => n.metadata.name).sort(byName)
      .map((n) => ({ namespace: n, title: own.find((o) => lc(o.namespace) === lc(n))?.title ?? titleFor(n) })),
    sources: [...found.values()].filter((s) => !s.part).map(({ part, ...s }) => s),
  };
}

export function register(server, ctxFor) {
  const referenceTest = (profile) => {
    const names = new Set([...SYSTEM, ...profile.referenceNamespaces].map(lc));
    return (n) => names.has(lc(n));
  };

  tool(server, 'discover',
    'Start here: find out which corpora this server holds before querying one or ingesting another. Reads the server\'s map (context/DISCOVER.md) and compares it with the namespaces and named graphs the user can read. Returns map (the document\'s text, null if there is none yet), corpora (namespace, parent namespace, title, what it covers, its named graphs with titles, hasIndex, listed), unindexed (corpora missing an index.md or a row in the map) and notFound (rows whose namespace the user can\'t see: restricted, or deleted). For one corpus in detail, read its index.md with get_document. benchmarks names the benchmark runs (context-bench-*): test output, so don\'t answer from them unless asked to. The vocabularies aren\'t corpora: they are in context/index.md.',
    {},
    async ({ profile }) => {
      const ctx = ctxFor(profile);
      const map = await readDoc(ctx.client, DISCOVER_PATH);
      const rows = parseRows(map);
      const out = { url: ctx.client.url(DISCOVER_PATH), map };
      let found;
      try { found = await serverCorpora(ctx.client, referenceTest(ctx.profile)); } catch (e) {
        if (!denied(e)) throw e;
        return { ...out, corpora: rows, unindexed: [], notFound: [], benchmarks: [], note: `this user may not list the server's namespaces (${e.status}), so these are the map's rows only` };
      }
      const benchmarks = [...found.values()].filter((c) => isBench(c.namespace) && c.graphs.length).map((c) => c.namespace).sort(byName);
      const listed = new Map(rows.map((r) => [lc(r.namespace), r]));
      const corpora = [...found].filter(([k, c]) => !isBench(k) && (c.graphs.length || listed.has(k))).map(([k, c]) => {
        const r = listed.get(k);
        return { ...c, ...(r ? { title: r.title, covers: r.covers } : {}), listed: !!r };
      }).sort((a, b) => byName(a.namespace, b.namespace));
      return {
        ...out, corpora,
        unindexed: corpora.filter((c) => !c.hasIndex || !c.listed).map((c) => c.namespace),
        notFound: rows.filter((r) => !found.has(lc(r.namespace))).map((r) => r.namespace),
        benchmarks,
      };
    });

  tool(server, 'index_corpus',
    'Make a corpus discoverable: write its namespace\'s index.md (graphs, Statement counts, documents, parent and sub-namespaces, read from the server) and its row in the server\'s map, context/DISCOVER.md. Run it at the end of an ingest or an accepted revision. You supply the prose; what you omit keeps its existing text, but title and covers are needed the first time. title and covers can be read by anyone who can read the context namespace. Text outside the tool\'s marked blocks, and every other corpus\'s row, is kept. With dryRun it returns both documents and writes nothing: show them to the user first. Otherwise returns the two URLs and warnings; a user who may not write to context gets the index.md and a warning. Refuses vocabularies, system namespaces and benchmark runs (context-bench-*).',
    {
      namespace: segment.describe('The corpus namespace; it must exist'),
      title: z.string().min(1).optional().describe('Short human name, e.g. "Card payments"'),
      covers: z.string().min(1).optional().describe('One sentence for the map: what the corpus is about, so an agent can decide whether to look inside'),
      summary: z.string().optional().describe('Markdown: opening of index.md. What the sources are, what they cover and what they leave out'),
      questions: z.array(z.string()).optional().describe('The competency questions the corpus can answer'),
      tags: z.array(z.string()).optional(),
      dryRun: z.boolean().optional(),
    },
    async ({ profile, namespace, dryRun, ...prose }) => {
      const ctx = ctxFor(profile);
      const { client } = ctx;
      if (referenceTest(ctx.profile)(namespace)) throw new Error(`${namespace} is a reference or system namespace, not a corpus`);
      if (isBench(namespace)) throw new Error(`${namespace} is for benchmark runs, which aren't indexed`);
      const at = now();
      const map = await readDoc(client, DISCOVER_PATH);
      const rows = parseRows(map);
      const row = rows.find((r) => lc(r.namespace) === lc(namespace));
      const facts = await readFacts(client, namespace, rows);
      const ns = facts.namespace;
      const existing = await readDoc(client, indexPath(ns));
      const title = prose.title ?? row?.title ?? frontMatter(existing ?? '').title;
      const covers = prose.covers ?? row?.covers ?? frontMatter(existing ?? '').description;
      if (!title || !covers) throw new Error(`${ns} isn't in the map yet: give title and covers`);
      const own = { namespace: ns, title, covers, ...(facts.parent ? { parent: facts.parent } : {}) };
      const index = renderIndex({ existing: existing ?? undefined, prose: { ...prose, title, covers }, facts: { ...facts, children: facts.childrenOf(ns) }, at });
      if (dryRun) return { index, discover: upsertRow(map, own, at) };

      const warnings = [];
      const { url } = await upload(client, ns, 'index.md', index);

      if (facts.parent) {
        try {
          const text = await readDoc(client, indexPath(facts.parent));
          if (text !== null && getBlock(text, 'sub-namespaces') !== null) {
            await upload(client, facts.parent, 'index.md', setFrontMatter(
              setBlock(text, 'sub-namespaces', 'Sub-namespaces', childList(facts.childrenOf(facts.parent, [own]))), {}, at));
          } else warnings.push(`${facts.parent} has no index.md from this tool: run index_corpus on it`);
        } catch (e) {
          if (!denied(e)) throw e;
          warnings.push(`${facts.parent}/index.md doesn't list ${ns} yet: ${e.message}`);
        }
      }

      // Uploads replace the whole document with no version check. Read just before writing, then make sure the row
      // survived: another ingest may have written in between.
      let discover = null;
      try {
        for (let i = 0; i < 3 && !discover; i++) {
          const sent = await upload(client, 'context', 'DISCOVER.md', upsertRow(await readDoc(client, DISCOVER_PATH), own, at));
          const back = parseRows(await readDoc(client, DISCOVER_PATH)).find((r) => lc(r.namespace) === lc(ns));
          if (back) discover = sent.url;
        }
        if (!discover) warnings.push(`context/DISCOVER.md lost the row for ${ns} to other writers three times: run index_corpus again`);
      } catch (e) {
        if (!denied(e)) throw e;
        warnings.push(`context/DISCOVER.md has no up-to-date row for ${ns}: ${e.message}`);
      }
      return { index: url, discover, warnings };
    });
}
