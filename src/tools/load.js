import { Client } from '../mcp/client.js';
import { readYamlDocs } from './yaml.js';

// Port of render.py: is_statement, statements_in, fetch and load. Task 6 (neo4j) reuses loadInputs.

export const STATEMENT_GROUP = 'context.chthonios.org/v1';
const PAGE_LIMIT = 500;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const isUrl = (s) => /^https?:\/\//.test(s);

export function isStatement(doc) {
  return isObj(doc) && doc.kind === 'Statement' && doc.apiVersion === STATEMENT_GROUP;
}

export function statementsIn(doc) {
  if (isStatement(doc)) return [doc];
  if (isObj(doc) && doc.kind === 'ResourceList') return (doc.spec?.items ?? []).filter(isStatement);
  return [];
}

// Every page of an API list URL. Requests inside the client's base carry the profile's headers; others carry none.
export async function fetchAll(url, client) {
  const u = new URL(url);
  const base = client.profile.baseUrl.replace(/\/+$/, '');
  const inside = url === base || url.startsWith(`${base}/`) || url.startsWith(`${base}?`);
  const c = inside ? client : new Client({ baseUrl: u.origin, headers: {} }, { timeoutMs: client.timeoutMs });
  const path = inside ? u.pathname.slice(new URL(base).pathname.replace(/\/+$/, '').length) : u.pathname;
  const params = {};
  for (const [k, v] of u.searchParams) (params[k] ??= []).push(v);
  const last = (k) => params[k]?.at(-1);
  let offset = Number(last('offset') ?? 0);
  const limit = Math.max(Number(last('limit') ?? PAGE_LIMIT), PAGE_LIMIT);
  const out = [];
  for (;;) {
    const doc = await c.get(path, { ...params, offset: String(offset), limit: String(limit) });
    out.push(...statementsIn(doc));
    const meta = doc?.metadata ?? {};
    const size = meta.size || (doc?.spec?.items?.length ?? 0);
    offset += size;
    const more = meta.continue || (typeof meta.count === 'number' && offset < meta.count);
    if (!more || size === 0) return out;
  }
}

export async function loadOne(src, { client }) {
  if (isUrl(src)) return fetchAll(src, client);
  return readYamlDocs(src).flatMap(statementsIn);
}

// Statements from files (YAML or JSON: Statements or a ResourceList) and API list URLs, de-duplicated by namespace and name.
// onLoaded(src, count), if given, hears how many each input gave before de-duplication.
export async function loadInputs(inputs, { client, onLoaded } = {}) {
  const seen = new Set();
  const out = [];
  for (const src of inputs) {
    const got = await loadOne(src, { client });
    onLoaded?.(src, got.length);
    for (const st of got) {
      const key = JSON.stringify([st.metadata?.namespace ?? null, st.metadata?.name ?? null]);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(st);
    }
  }
  return out;
}
