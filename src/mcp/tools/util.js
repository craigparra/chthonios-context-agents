import { z } from 'zod';
import { compactTerm } from '../refs.js';
import { ChthoniosError } from '../client.js';
import { ResolveError } from '../resolve.js';

export const CONTEXT_API = 'context.chthonios.org/v1';
export const ROW_CAP = 200;

export function result(obj) {
  return { content: [{ type: 'text', text: JSON.stringify(obj, null, 1) }] };
}

export function error(e) {
  const out = { error: e?.message ?? String(e) };
  if (e instanceof ResolveError) out.candidates = e.candidates;
  if (e instanceof ChthoniosError) Object.assign(out, { status: e.status, method: e.method, url: e.url });
  if (e?.report && typeof e.report === 'object') Object.assign(out, e.report); // partial outcome, e.g. what delete removed
  return { isError: true, content: [{ type: 'text', text: JSON.stringify(out, null, 1) }] };
}

export function cap(rows, n = ROW_CAP) {
  return { rows: rows.slice(0, n), truncated: rows.length > n, total: rows.length };
}

export function cacheInfo(cat) {
  return { builtAt: new Date(cat.builtAt).toISOString(), baseUrl: cat.baseUrl };
}

export const enc = encodeURIComponent;

export function statementRow(st) {
  const spec = st?.spec ?? {};
  const ann = st?.metadata?.annotations ?? {};
  const row = {
    name: st?.metadata?.name, namespace: st?.metadata?.namespace,
    s: compactTerm(spec.subject), p: compactTerm(spec.predicate), o: compactTerm(spec.object),
  };
  if (spec.context !== undefined && spec.context !== null) row.c = compactTerm(spec.context);
  if (ann['context.chthonios.org/evidence'] !== undefined) row.evidence = ann['context.chthonios.org/evidence'];
  if (ann['context.chthonios.org/claim'] !== undefined) row.claim = ann['context.chthonios.org/claim'];
  if (ann['context.chthonios.org/source'] !== undefined) row.source = ann['context.chthonios.org/source'];
  return row;
}

// Shared input schemas.
export const refSchema = z.object({
  namespace: z.string(), apiVersion: z.string(), kind: z.string(), name: z.string(),
}).describe('A full reference {namespace, apiVersion, kind, name}');

// One URL path segment: non-empty, not . or .., no slash or backslash (fetch would collapse them).
const SEGMENT_RE = /^(?!\.{1,2}$)[^/\\]+$/;
export const segment = z.string().regex(SEGMENT_RE, 'must be one non-empty path segment: not "." or "..", no "/" or "\\"');
export function assertSegment(value, what = 'value') {
  if (typeof value !== 'string' || !SEGMENT_RE.test(value)) throw new Error(`${what} ${JSON.stringify(value)} must be one non-empty path segment: not "." or "..", no "/" or "\\"`);
  return value;
}

export const termInput = z.union([z.string(), refSchema]);

export const valueInput = z.union([
  z.string(),
  refSchema,
  z.object({
    literal: z.union([z.string(), z.number(), z.boolean(),
      z.object({ value: z.union([z.string(), z.number(), z.boolean()]), language: z.string().optional(), datatype: z.string().optional() })]),
  }).describe('A literal, matched on its value cut to 512 characters'),
]);

export const profileInput = z.string().optional()
  .describe('Config profile to use (a named server); omit for the active profile');

// Registers a tool whose handler errors become isError results. Every tool takes `profile`.
export function tool(server, name, description, shape, handler) {
  server.registerTool(name, { description, inputSchema: { ...shape, profile: profileInput } }, async (args) => {
    try {
      return result(await handler(args ?? {}));
    } catch (e) {
      return error(e);
    }
  });
}

// Runs fn over items, at most n at a time, keeping order.
export async function mapLimit(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  const worker = async () => {
    while (i < items.length) {
      const j = i++;
      out[j] = await fn(items[j], j);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}
