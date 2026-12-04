import { isRef, refToKey, keyToRef, parseCurie, literalKey } from './refs.js';
import { getTerm, searchTerms } from './catalogue.js';
import { ChthoniosError } from './client.js';

const CONTEXT_API = 'context.chthonios.org/v1';
const CORPUS_LIMIT = 200;
const lc = (s) => String(s ?? '').toLowerCase();

export class ResolveError extends Error {
  constructor(message, candidates = []) {
    super(message);
    this.name = 'ResolveError';
    this.candidates = candidates;
  }
}

const cand = (t) => ({ curie: t.curie, ref: t.ref });
const refCand = (ref) => ({ curie: `${ref.namespace}:${ref.name}`, ref });

export class Resolver {
  constructor(cache, client) {
    this.cache = cache;
    this.client = client;
  }

  async ref(input, { kind, apiVersion } = {}) {
    if (isRef(input)) return input;
    const s = typeof input === 'string' ? input.trim() : '';
    if (!s) throw new ResolveError(`cannot resolve ${JSON.stringify(input)}: not a reference, key or CURIE`);
    const fromKey = keyToRef(s);
    if (fromKey) return fromKey;
    const c = parseCurie(s);
    if (!c) throw new ResolveError(`cannot resolve "${s}": not a reference, key or CURIE`);

    if (kind && apiVersion) return { namespace: c.prefix, apiVersion, kind, name: c.local };

    const hit = getTerm(await this.cache.get(), s);
    if (hit.term) return hit.term.ref;
    if (hit.candidates?.length > 1 && hit.candidates.some((t) => lc(t.curie) === lc(s) ||
      lc(`${t.ref.namespace}:${t.ref.name}`) === lc(s))) {
      throw new ResolveError(`"${s}" is ambiguous: ${hit.candidates.length} terms match`, hit.candidates.map(cand));
    }

    // Both sides, before deciding: a same-named resource of another kind may appear only as an object.
    const found = new Map();
    for (const col of ['subject', 'object']) {
      let items;
      try {
        ({ items } = await this.client.list(`/namespaces/${encodeURIComponent(c.prefix)}/Statement`,
          { apiVersion: CONTEXT_API, w: `${col} like %/${c.prefix}/%/${c.local}`, limit: CORPUS_LIMIT }));
      } catch (e) {
        if (e instanceof ChthoniosError && e.status === 404) {
          throw new ResolveError(`"${s}": unknown namespace ${c.prefix}; if this is a literal, give it as {"literal": ${JSON.stringify(s)}}`);
        }
        throw e;
      }
      for (const st of items) {
        const o = st?.spec?.[col];
        if (isRef(o) && lc(o.namespace) === lc(c.prefix) && lc(o.name) === lc(c.local)) found.set(refToKey(o), o);
      }
    }
    if (found.size === 1) return [...found.values()][0];
    if (found.size > 1) {
      throw new ResolveError(`"${s}" is ambiguous: ${found.size} resources match`, [...found.values()].map(refCand));
    }
    const near = searchTerms(await this.cache.get(), [c.local], { limit: 5 });
    throw new ResolveError(`"${s}" not found`, near.map(cand));
  }

  async indexValue(input) {
    if (input !== null && typeof input === 'object' && !isRef(input) && 'literal' in input) return literalKey(input.literal);
    if (typeof input === 'string' && !keyToRef(input.trim()) && !parseCurie(input.trim())) return literalKey(input);
    return refToKey(await this.ref(input));
  }
}
