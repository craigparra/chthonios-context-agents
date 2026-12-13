import { z } from 'zod';
import { redact } from '../config.js';
import { Client } from '../client.js';
import { releaseProtection } from '../../kit/protection.js';
import { isRef, refToKey } from '../refs.js';
import { buildCatalogue, searchTerms, getTerm, subTerms } from '../catalogue.js';
import { TERM_KINDS } from '../cache.js';
import { ResolveError } from '../resolve.js';
import { tool, cap, cacheInfo, termInput, enc, segment, CONTEXT_API } from './util.js';

const LIVE_MAX = 20000;
// config_info answers from one short look at the server: a down or slow one must not hold it for the full timeout
const PROTECTION_MS = 5000;

async function kitInfo(profile, ms = PROTECTION_MS) {
  if (profile.kit === 'off') return { setting: 'off' };
  let timer;
  const limit = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ protected: null, note: `the server did not answer within ${ms} ms` }), ms);
  });
  try {
    const r = await Promise.race([releaseProtection(new Client(profile, { timeoutMs: ms })), limit]);
    return {
      setting: profile.kit,
      releaseProtected: r.protected,
      ...(r.rolesProtected === null ? {} : { rolesProtected: r.rolesProtected }),
      ...(r.note ? { note: r.note } : {}),
      ...(r.protected === false ? { warning: 'No role binding protects kit releases on this server, so anyone who can write to it can change what agents load. See "Kit access" in docs/mcp.md.' }
        : r.protected && r.rolesProtected === false ? { warning: 'Anyone who can write to this server can change the roles that protect kit releases. See "Kit access" in docs/mcp.md.' } : {}),
    };
  } finally {
    clearTimeout(timer);
  }
}

const IDS = 'Inputs accept a CURIE (org:headOf), a full reference {namespace, apiVersion, kind, name} or an index key (owl.chthonios.org/v1/org/ObjectProperty/headOf).';

function brief(t) {
  return { curie: t.curie, key: t.key, kind: t.ref.kind, category: t.category, label: t.label,
    comment: (t.comment || t.definition).slice(0, 240), deprecated: t.deprecated || undefined };
}

// The cached catalogue, merged for this call only with the live terms of includeNamespaces.
async function catalogueFor({ cache, client }, includeNamespaces) {
  const cat = await cache.get();
  if (!includeNamespaces?.length) return cat;
  const statements = [];
  const resources = [];
  for (const ns of includeNamespaces) {
    statements.push(...(await client.listAll(`/namespaces/${enc(ns)}/Statement`, { apiVersion: CONTEXT_API }, LIVE_MAX)).items);
    for (const [apiVersion, kinds] of TERM_KINDS) {
      for (const kind of kinds) {
        try {
          resources.push(...(await client.listAll(`/namespaces/${enc(ns)}/${kind}`, { apiVersion }, LIVE_MAX)).items);
        } catch (e) {
          if (e.status !== 404) throw e;
        }
      }
    }
  }
  const live = buildCatalogue(statements, { baseUrl: cat.baseUrl, builtAt: Date.now(), resources });
  const byCurie = { ...cat.byCurie };
  for (const [c, keys] of Object.entries(live.byCurie)) byCurie[c] = [...new Set([...(byCurie[c] ?? []), ...keys])];
  return { ...cat, terms: { ...cat.terms, ...live.terms }, byCurie };
}

const includeInput = z.array(segment).optional()
  .describe('Namespaces (e.g. a corpus namespace "acme") to read live, uncached, and search alongside the reference vocabularies');

export function register(server, ctxFor) {
  tool(server, 'config_info',
    'Show the active chthonios profile: base URL, header NAMES (never values), reference namespaces, and the term cache status (built at, term count, namespaces). Use it to check which server you are talking to.',
    {},
    async ({ profile }) => {
      const { profile: p, cache, kitCheckMs } = ctxFor(profile);
      const cat = cache.peek();
      const namespaces = {};
      for (const t of Object.values(cat?.terms ?? {})) namespaces[t.ref.namespace] = (namespaces[t.ref.namespace] ?? 0) + 1;
      return {
        profile: redact(p),
        kit: await kitInfo(p, kitCheckMs),
        cache: cat
          ? { ...cacheInfo(cat), dir: cache.dir(), terms: Object.keys(cat.terms).length, namespaces, missingNamespaces: cat.missingNamespaces ?? [], serverCounts: cat.serverCounts ?? {} }
          : { built: false, dir: cache.dir(), note: 'built on first term lookup, or with refresh_cache' },
      };
    });

  tool(server, 'search_terms',
    'Find vocabulary terms (classes, properties, individuals) in the cached reference vocabularies by words. Every word must match the term name, label, comment or definition; name matches rank above label, above comment. Use this FIRST to find the exact term before querying Statements, then get_term for detail. Returns CURIEs and exact index keys (apiVersion/namespace/Kind/name).',
    {
      query: z.string().describe('Words to match, e.g. "head organization"'),
      category: z.enum(['class', 'property', 'individual']).optional(),
      namespaces: z.array(z.string()).optional().describe('Only terms in these namespaces, e.g. ["foaf","org"]'),
      includeNamespaces: includeInput,
      limit: z.number().int().positive().max(200).optional().describe('Default 20'),
    },
    async ({ profile, query, category, namespaces, includeNamespaces, limit }) => {
      const cat = await catalogueFor(ctxFor(profile), includeNamespaces);
      const hits = searchTerms(cat, query.split(/\s+/), { category, namespaces, limit: limit ?? 20 });
      return { cache: cacheInfo(cat), count: hits.length, terms: hits.map(brief) };
    });

  tool(server, 'get_term',
    `One vocabulary term in full: exact reference and index key, types, label, comment, definition, domain, range, super-terms (subClassOf, subPropertyOf, broader) and sub-terms (at most 200, with subTermsTotal). ${IDS} Unknown or ambiguous inputs return an error listing candidates; nothing is guessed.`,
    { term: termInput.describe('CURIE, reference or index key'), includeNamespaces: includeInput },
    async ({ profile, term, includeNamespaces }) => {
      const cat = await catalogueFor(ctxFor(profile), includeNamespaces);
      const q = isRef(term) ? refToKey(term) : term;
      const hit = getTerm(cat, q);
      if (!hit.term) {
        const n = hit.candidates?.length ?? 0;
        throw new ResolveError(`"${q}" ${n > 1 && hit.candidates.some((t) => t.curie.toLowerCase() === String(q).toLowerCase()) ? 'is ambiguous' : 'not found'}`,
          (hit.candidates ?? []).map((t) => ({ curie: t.curie, ref: t.ref })));
      }
      const subs = subTerms(cat, hit.term.key);
      return { cache: cacheInfo(cat), term: { ...hit.term, subTerms: cap(subs).rows.map((k) => ({ curie: cat.terms[k].curie, key: k })), subTermsTotal: subs.length } };
    });

  tool(server, 'kind_properties',
    'The properties a kind accepts in its spec, grouped by vocabulary prefix (e.g. spec.foaf.name), with each value type (Literals, <X>Refs, ...). apiVersion is required because kind names collide across groups (Person is foaf and prov). E.g. apiVersion "foaf.chthonios.org/v1", kind "Person".',
    { apiVersion: z.string().describe('e.g. foaf.chthonios.org/v1'), kind: z.string().describe('e.g. Person') },
    async ({ profile, apiVersion, kind }) => {
      const schema = await ctxFor(profile).cache.kindSchema(apiVersion, kind);
      if (!schema) throw new Error(`no kind ${apiVersion} ${kind}`);
      return { apiVersion, kind, groups: schema.groups };
    });

  tool(server, 'refresh_cache',
    'Rebuild the term catalogue from the server for this profile (and drop cached kind schemas). Use after vocabulary terms were applied or changed.',
    {},
    async ({ profile }) => {
      const cat = await ctxFor(profile).cache.refresh();
      return { cache: cacheInfo(cat), terms: Object.keys(cat.terms).length };
    });
}
