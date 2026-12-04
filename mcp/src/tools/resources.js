import { z } from 'zod';
import { tool, cap, enc } from './util.js';

const DOC_CAP = 200000;

export function register(server, ctxFor) {
  tool(server, 'get_resource',
    'Get one resource of any kind by apiVersion, kind, namespace and name. apiVersion is required because kind names collide across API groups (Statement is context.chthonios.org/v1 and rdf.chthonios.org/v1; Person is foaf and prov). E.g. a term: apiVersion owl.chthonios.org/v1, kind Class, namespace foaf, name Person.',
    {
      apiVersion: z.string().describe('e.g. owl.chthonios.org/v1, context.chthonios.org/v1'),
      kind: z.string(), namespace: z.string(), name: z.string(),
    },
    async ({ profile, apiVersion, kind, namespace, name }) => {
      const { client } = ctxFor(profile);
      const p = `/namespaces/${enc(namespace)}/${enc(kind)}/${enc(name)}`;
      return { url: client.url(p, { apiVersion }), resource: await client.get(p, { apiVersion }) };
    });

  tool(server, 'list_resources',
    'List resources of one kind, in a namespace or (namespace omitted) across all namespaces. apiVersion is required (kind names collide across API groups). For context Statements prefer query_statements, which resolves CURIEs. Returns the count, at most 200 full resources, and the URL queried.',
    {
      apiVersion: z.string().describe('e.g. skos.chthonios.org/v1'),
      kind: z.string().describe('e.g. Concept'),
      namespace: z.string().optional().describe('Omit to list across all namespaces'),
      where: z.array(z.string()).optional().describe('Raw w= clauses, e.g. "name like alice%"; each is ANDed, never write "and" inside one'),
      limit: z.number().int().positive().max(200).optional().describe('Page size, default 100, at most 200; page on with offset'),
      offset: z.number().int().min(0).optional(),
    },
    async ({ profile, apiVersion, kind, namespace, where, limit, offset }) => {
      const { client } = ctxFor(profile);
      const p = namespace ? `/namespaces/${enc(namespace)}/${enc(kind)}` : `/kinds/${enc(kind)}`;
      const off = offset ?? 0;
      const { items, count, url } = await client.list(p, { apiVersion, w: where ?? [], limit: limit ?? 100, offset: off });
      const c = cap(items);
      return { url, count, returned: items.length, items: c.rows, truncated: c.truncated || count > off + items.length };
    });

  tool(server, 'get_document',
    'Read a document served at /documents/<namespace>/<file> as text, e.g. namespace "foaf", file "index.md" (a vocabulary\'s overview) or "index.ttl". Capped at 200,000 characters (truncated is then true).',
    { namespace: z.string(), file: z.string().describe('e.g. index.md') },
    async ({ profile, namespace, file }) => {
      const { client } = ctxFor(profile);
      const p = `/documents/${enc(namespace)}/${enc(file)}`;
      const text = await client.getText(p);
      return { url: client.url(p), length: text.length, truncated: text.length > DOC_CAP, text: text.slice(0, DOC_CAP) };
    });
}
