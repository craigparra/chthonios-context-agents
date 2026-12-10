import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { isRef, refToKey, keyToRef, parseCurie, compactTerm } from '../refs.js';
import { getTerm } from '../catalogue.js';
import { ResolveError } from '../resolve.js';
import { ChthoniosError } from '../client.js';
import { tool, cap, statementRow, enc, mapLimit, termInput, valueInput, segment, assertSegment, CONTEXT_API, ROW_CAP } from './util.js';

export const STATUS_KEY = 'owl.chthonios.org/v1/context/ObjectProperty/status';
const SKOS_API = 'skos.chthonios.org/v1';
const ABOUT_LIMIT = 50;
const lc = (s) => String(s ?? '').toLowerCase();

const VALUE_HELP = 'a CURIE (org:headOf), a full reference {namespace, apiVersion, kind, name}, an index key (owl.chthonios.org/v1/org/ObjectProperty/headOf), plain text for a literal, or {literal: ...} for a literal that looks like a CURIE';

const filterShape = {
  expand: z.string().trim().min(1).optional().describe('Statement index policy relation. outgoing follows reference objects to Statements with that subject. incoming follows subjects to Statements referencing them as objects. Filters select seeds.'),
  depth: z.number().int().min(0).max(3).optional().describe('Steps from the seed Statements when expand is supplied. Default 1. Zero returns the seeds. Count and paging cover all distinct reached Statements including seeds.'),
  subject: valueInput.optional().describe(`Subject: ${VALUE_HELP}`),
  predicate: valueInput.optional().describe(`Predicate: ${VALUE_HELP}`),
  object: valueInput.optional().describe(`Object: ${VALUE_HELP}`),
  context: valueInput.optional().describe(`Context (the named graph the Statement is in): ${VALUE_HELP}`),
  bounded: z.boolean().optional().describe('true: predicate, object (and context if any) are all references; false: some are free text or literals'),
  boundedPredicate: z.boolean().optional().describe('false finds free-text predicates'),
  namespace: segment.optional().describe('Only Statements stored in this namespace; omit to search all namespaces'),
  where: z.array(z.string()).optional()
    .describe('Extra raw w= clauses, each "<column> = <value>" or "<column> like <pattern>" (% wildcard); columns: name, subject, predicate, object, context, bounded, boundedPredicate. Each clause is ANDed; never write "and" inside one'),
};

async function buildQuery({ resolver }, args) {
  if (args.depth !== undefined && !args.expand) throw new Error('depth requires expand');
  const w = [];
  for (const col of ['subject', 'predicate', 'object', 'context']) {
    if (args[col] !== undefined && args[col] !== null) w.push(`${col} = ${await resolver.indexValue(args[col])}`);
  }
  if (typeof args.bounded === 'boolean') w.push(`bounded = ${args.bounded}`);
  if (typeof args.boundedPredicate === 'boolean') w.push(`boundedPredicate = ${args.boundedPredicate}`);
  for (const x of args.where ?? []) w.push(x);
  if (!w.length && !args.namespace) {
    throw new Error('give at least one filter (subject, predicate, object, context, bounded, boundedPredicate, where) or a namespace; an unfiltered query would list every Statement on the server');
  }
  const p = args.namespace ? `/namespaces/${enc(args.namespace)}/Statement` : '/kinds/Statement';
  return { path: p, params: { apiVersion: CONTEXT_API, w, expand: args.expand, depth: args.depth } };
}

function truncNote(shown, offset, count) {
  return `showing ${shown} of ${count} from offset ${offset}; page on with offset (limit at most 200), narrow the filters, or use save_statements to write them all to a file`;
}

export async function statusRefOf({ cache, client, profile }, status) {
  if (isRef(status)) return status;
  const s = String(status ?? '').trim();
  const k = keyToRef(s);
  if (k) return k;
  const c = parseCurie(s);
  if (!c) throw new ResolveError(`cannot resolve status "${s}": not a CURIE, reference or key`);
  const hit = getTerm(await cache.get(), s);
  if (hit.term) return hit.term.ref;
  if (hit.candidates?.length > 1 && hit.candidates.some((t) => lc(t.curie) === lc(s))) {
    throw new ResolveError(`"${s}" is ambiguous`, hit.candidates.map((t) => ({ curie: t.curie, ref: t.ref })));
  }
  const cands = (hit.candidates ?? []).map((t) => ({ curie: t.curie, ref: t.ref }));
  if (profile.referenceNamespaces.some((ns) => lc(ns) === lc(c.prefix))) {
    throw new ResolveError(`status "${s}" not found`, cands);
  }
  // A gate concept in a corpus namespace: a skos:Concept there, which must exist.
  const ref = { namespace: c.prefix, apiVersion: SKOS_API, kind: 'Concept', name: c.local };
  assertSegment(ref.namespace, 'status namespace');
  assertSegment(ref.name, 'status name');
  try {
    await client.get(`/namespaces/${enc(ref.namespace)}/Concept/${enc(ref.name)}`, { apiVersion: SKOS_API });
  } catch (e) {
    if (e instanceof ChthoniosError && e.status === 404) {
      throw new ResolveError(`status "${s}" not found: no ${SKOS_API} Concept ${ref.name} in namespace ${ref.namespace}`, cands);
    }
    throw e;
  }
  return ref;
}

async function statementsAbout(client, st) {
  const key = `${CONTEXT_API}/${st.metadata.namespace}/Statement/${st.metadata.name}`;
  const { items } = await client.list('/kinds/Statement', { apiVersion: CONTEXT_API, w: `subject = ${key}`, limit: ABOUT_LIMIT });
  const about = {};
  for (const a of items) (about[compactTerm(a.spec?.predicate)] ??= []).push(compactTerm(a.spec?.object));
  return about;
}

export function register(server, ctxFor) {
  // The Statement kind's extended verbs, answered by the site's eval service through chthonios (never called directly).
  const statementVerb = async (ctx, namespace, statement, verb) => {
    for (const [f, v] of [['namespace', namespace], ['statement', statement]]) assertSegment(v, f);
    try {
      return await ctx.client.post(`/namespaces/${enc(namespace)}/Statement/${enc(statement)}/${verb}`, { apiVersion: CONTEXT_API });
    } catch (e) {
      if (e instanceof ChthoniosError && /No consumers available|eval-statement-verbs/.test(String(e.body ?? e.message))) {
        throw new Error(`the server has no eval deployment (the Statement ${verb} verb has no route): ${e.message}`);
      }
      throw e;
    }
  };

  tool(server, 'similar_evidence',
    'Existing evidence that may bear on one context Statement, from the site\'s eval service through chthonios (the Statement verb similar): same-claim (the same triple elsewhere), same-entity (through owl:sameAs or skos:exactMatch) and pattern candidates, each with its statement, evidence, link kind, basis, comment, source key and suggested strength. Read-only: you decide what to link. Fails clearly on a server without the eval deployment.',
    {
      namespace: z.string().describe('The Statement\'s namespace'),
      statement: z.string().describe('The Statement\'s name'),
    },
    async ({ profile, namespace, statement }) => statementVerb(ctxFor(profile), namespace, statement, 'similar'));

  tool(server, 'rescore',
    'Rescore every Statement with evidence in a namespace, through chthonios (the Statement verb rescore): after re-applying a corpus (its -status Statements reset the gates to candidate) or deleting Evidence without its links. Give a Statement in the namespace, or none and one is picked. Returns {namespace, rescored}. Fails clearly on a server without the eval deployment.',
    {
      namespace: z.string().describe('The namespace to rescore'),
      statement: z.string().optional().describe('A Statement in it (any one; default: the first listed)'),
    },
    async ({ profile, namespace, statement }) => {
      const ctx = ctxFor(profile);
      let name = statement;
      if (!name) {
        assertSegment(namespace, 'namespace');
        const { items } = await ctx.client.list(`/namespaces/${enc(namespace)}/Statement`, { apiVersion: CONTEXT_API, limit: 1 });
        if (!items.length) throw new Error(`no Statements in ${namespace}: nothing to rescore`);
        name = items[0].metadata.name;
      }
      return statementVerb(ctx, namespace, name, 'rescore');
    });

  tool(server, 'query_statements',
    'Query context Statements (kind Statement, apiVersion context.chthonios.org/v1: the asserted edges of the knowledge graph) by subject, predicate, object and context. Each filter accepts a CURIE (org:headOf), a reference object or an apiVersion/namespace/Kind/name index key, or a literal; CURIEs are resolved to exact references, never guessed (unknown or ambiguous ones return candidates). Find terms with search_terms first. Returns the server count, compact rows (s, p, o, c as CURIEs or quoted literals, plus evidence and claim annotations), and the exact URL queried: show it to the user. Rows come one page at a time (limit at most 200, then offset); all: true gives the exact count with the first 200 rows; save_statements writes every row to a file.',
    {
      ...filterShape,
      limit: z.number().int().positive().max(200).optional().describe('Page size, default 100, at most 200; page on with offset'),
      offset: z.number().int().min(0).optional(),
      all: z.boolean().optional().describe('Return the exact total count and the first 200 rows (ignores limit/offset); use save_statements to get every row'),
    },
    async (args) => {
      const ctx = ctxFor(args.profile);
      const { path: p, params } = await buildQuery(ctx, args);
      const offset = args.all ? 0 : args.offset ?? 0;
      const limit = args.all ? ROW_CAP : args.limit ?? 100;
      const { items, count, url } = await ctx.client.list(p, { ...params, limit, offset });
      const rows = cap(items.map(statementRow)).rows;
      const truncated = count > offset + items.length;
      return { url, count, offset, returned: rows.length, rows, truncated, ...(truncated ? { note: truncNote(rows.length, offset, count) } : {}) };
    });

  tool(server, 'describe',
    'Everything about one resource: its spec, the context Statements (context.chthonios.org/v1) with it as subject (out) and as object (in), across all namespaces, each grouped by predicate CURIE, and for each of those Statements outside the reference vocabularies the Statements about it (curation status, source, ...) grouped by predicate CURIE. The resource is a CURIE (acme:alice, foaf:Person), a reference or an index key; give kind and apiVersion with a CURIE in a namespace that is not a reference vocabulary if lookup is ambiguous. At most 200 Statements per direction, with totals.',
    {
      resource: termInput.describe('CURIE, reference or index key'),
      kind: z.string().optional().describe('With apiVersion: build the reference directly from a CURIE, without lookup'),
      apiVersion: z.string().optional(),
    },
    async ({ profile, resource, kind, apiVersion }) => {
      if (!kind !== !apiVersion) throw new Error('give both kind and apiVersion, or neither');
      const { client, resolver, profile: prof } = ctxFor(profile);
      const refNs = new Set(prof.referenceNamespaces.map(lc));
      const ref = await resolver.ref(resource, kind && apiVersion ? { kind, apiVersion } : {});
      for (const f of ['namespace', 'kind', 'name']) assertSegment(ref[f], `resource ${f}`);
      const key = refToKey(ref);
      let res = null;
      try {
        res = await client.get(`/namespaces/${enc(ref.namespace)}/${enc(ref.kind)}/${enc(ref.name)}`, { apiVersion: ref.apiVersion });
      } catch (e) {
        if (!(e instanceof ChthoniosError && e.status === 404)) throw e;
      }
      const side = async (col) => {
        const { items, count, url } = await client.list('/kinds/Statement', { apiVersion: CONTEXT_API, w: `${col} = ${key}`, limit: ROW_CAP });
        // Statements about vocabulary Statements aren't fetched: hubs like rdfs:label have thousands.
        const rows = await mapLimit(items, 8, async (st) => (refNs.has(lc(st.metadata?.namespace))
          ? statementRow(st)
          : { ...statementRow(st), about: await statementsAbout(client, st) }));
        const byPredicate = {};
        for (const r of rows) (byPredicate[r.p] ??= []).push(r);
        return { url, total: count, truncated: count > items.length, byPredicate };
      };
      const out = await side('subject');
      const inn = await side('object');
      return {
        ref, key, curie: compactTerm(ref),
        resource: res ? { metadata: res.metadata, spec: res.spec } : null,
        ...(res ? {} : { note: 'no resource stored under this reference (it may exist only as a Statement end)' }),
        out, in: inn,
      };
    });

  tool(server, 'list_by_status',
    'List Statements by curation status. Status is a context:status Statement about another Statement; this finds the status Statements (predicate context:status, object the status concept) and fetches the Statements they are about. status is a CURIE: a core status (context:candidate, context:draft, context:accepted, context:published) or an approval-gate skos:Concept in a corpus namespace (acme:legal-approved). Returns rows (at most 200) with their status, the count and the URL queried.',
    {
      status: termInput.describe('Status concept CURIE, e.g. context:candidate'),
      namespace: segment.optional().describe('Namespace of the Statements, e.g. acme; omit for all namespaces'),
      context: valueInput.optional().describe('Only status Statements in this named graph (CURIE, reference or key)'),
    },
    async ({ profile, status, namespace, context }) => {
      const ctx = ctxFor(profile);
      const sref = await statusRefOf(ctx, status);
      const w = [`predicate = ${STATUS_KEY}`, `object = ${refToKey(sref)}`];
      if (context !== undefined && context !== null) w.push(`context = ${await ctx.resolver.indexValue(context)}`);
      const p = namespace ? `/namespaces/${enc(namespace)}/Statement` : '/kinds/Statement';
      const { items, count, url } = await ctx.client.listAll(p, { apiVersion: CONTEXT_API, w }, 2000);
      const shown = items.slice(0, ROW_CAP);
      const statusCurie = compactTerm(sref);
      const rows = await mapLimit(shown, 8, async (st) => {
        const subj = st.spec?.subject;
        const extra = { status: statusCurie, statusStatement: st.metadata?.name };
        if (!isRef(subj)) return { s: compactTerm(subj), ...extra, missing: true };
        try {
          const got = await ctx.client.get(`/namespaces/${enc(subj.namespace)}/${enc(subj.kind)}/${enc(subj.name)}`, { apiVersion: subj.apiVersion });
          return { ...statementRow(got), ...extra };
        } catch (e) {
          if (e instanceof ChthoniosError && e.status === 404) return { name: subj.name, namespace: subj.namespace, ...extra, missing: true };
          throw e;
        }
      });
      const truncated = count > rows.length;
      return { url, status: statusCurie, statusKey: refToKey(sref), count, rows, truncated, ...(truncated ? { note: truncNote(rows.length, 0, count) } : {}) };
    });

  tool(server, 'save_statements',
    'Run a query_statements query over all pages and write the Statements, in full, as a ResourceList JSON file for the graph-view renderer (npx -y @chthonios/context-agents render <file> --title TITLE --out OUT.html, the graph-view skill\'s view command). Same filters as query_statements (at least one filter or a namespace). path is resolved against the MCP server\'s working directory; the absolute path is returned.',
    {
      ...filterShape,
      path: z.string().describe('File to write, e.g. acme-statements.json'),
      maxItems: z.number().int().positive().optional().describe('Stop after this many Statements, default 50000'),
    },
    async (args) => {
      const ctx = ctxFor(args.profile);
      const { path: p, params } = await buildQuery(ctx, args);
      const { items, count, truncated, url } = await ctx.client.listAll(p, params, args.maxItems ?? 50000);
      const file = path.resolve(process.cwd(), args.path);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({
        apiVersion: 'iac.chthonios.org/v1', kind: 'ResourceList', metadata: { count: items.length }, spec: { items },
      }, null, 1));
      return { path: file, count: items.length, total: count, truncated, url };
    });
}
