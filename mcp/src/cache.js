import fs from 'node:fs';
import path from 'node:path';
import { buildCatalogue } from './catalogue.js';
import { isRef, refToKey } from './refs.js';

const CURIE_ANNOTATION = 'rdf.chthonios.org/curie';
const CONTEXT_API = 'context.chthonios.org/v1';
const lc = (s) => String(s ?? '').toLowerCase();

function valueType(s) {
  if (!s || typeof s !== 'object') return 'any';
  if (typeof s.$ref === 'string') return s.$ref.split('#')[0].split('/').pop();
  if (Array.isArray(s.type)) return s.type.join('|');
  if (s.type) return String(s.type);
  if (s.oneOf || s.anyOf) return 'union';
  return 'any';
}

export class CatalogueCache {
  constructor(client, profile, { cacheDir, cacheTtlHours = 168, now = () => Date.now() } = {}) {
    this.client = client;
    this.profile = profile;
    this.cacheDir = cacheDir;
    this.ttlMs = cacheTtlHours * 3600 * 1000;
    this.now = now;
    this.inflight = null;
    this.rebuilding = null;
  }

  dir() {
    const u = new URL(this.profile.baseUrl);
    const p = u.pathname.replace(/\/+$/, '').replace(/\//g, '_');
    return path.join(this.cacheDir, `${u.hostname}_${u.port || (u.protocol === 'https:' ? '443' : '80')}${p}`);
  }

  #read() {
    try {
      const c = JSON.parse(fs.readFileSync(path.join(this.dir(), 'catalogue.json'), 'utf8'));
      if (c && typeof c === 'object' && c.terms && typeof c.terms === 'object' && c.byCurie && typeof c.builtAt === 'number') return c;
    } catch { /* missing or corrupt: rebuild */ }
    return null;
  }

  async get() {
    const c = this.#read();
    if (!c) return this.refresh();
    if (this.now() - c.builtAt > this.ttlMs && !this.inflight) {
      this.rebuilding = this.refresh().catch(() => null);
    }
    return c;
  }

  refresh() {
    if (!this.inflight) {
      this.inflight = this.#build().finally(() => { this.inflight = null; });
    }
    return this.inflight;
  }

  async #build() {
    const statements = [];
    for (const ns of this.profile.referenceNamespaces) {
      const r = await this.client.listAll(`/namespaces/${encodeURIComponent(ns)}/Statement`, { apiVersion: CONTEXT_API });
      statements.push(...r.items);
    }
    const curies = await this.#renamedCuries(statements);
    const cat = buildCatalogue(statements, { baseUrl: this.profile.baseUrl, builtAt: this.now(), curies });
    const dir = this.dir();
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'catalogue.json');
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(cat));
    fs.renameSync(`${file}.tmp`, file);
    fs.rmSync(path.join(dir, 'kinds'), { recursive: true, force: true });
    return cat;
  }

  // Statements carry no annotations; a renamed term (name ends in -N) keeps its real CURIE on the term resource.
  async #renamedCuries(statements) {
    const subjects = new Map();
    for (const st of statements) {
      const s = st?.spec?.subject;
      if (isRef(s) && /-\d+$/.test(s.name) && !['statement', 'namespace'].includes(lc(s.kind))) subjects.set(refToKey(s), s);
    }
    const out = {};
    for (const [key, s] of subjects) {
      try {
        const r = await this.client.get(`/namespaces/${encodeURIComponent(s.namespace)}/${encodeURIComponent(s.kind)}/${encodeURIComponent(s.name)}`, { apiVersion: s.apiVersion });
        const c = r?.metadata?.annotations?.[CURIE_ANNOTATION];
        if (typeof c === 'string' && c) out[key] = c;
      } catch { /* not renamed or unreadable: fall back to ns:name */ }
    }
    return out;
  }

  async kindSchema(apiVersion, kind) {
    const slug = apiVersion.replace(/\//g, '-');
    const file = path.join(this.dir(), 'kinds', `${slug}.json`);
    let byKind;
    try { byKind = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { byKind = null; }
    if (!byKind) {
      const dashed = apiVersion.replace(/[./]/g, '-');
      const r = await this.client.listAll('/kinds/CustomResourceDefinition',
        { apiVersion: 'iac.chthonios.org/v1', w: `name like ${dashed}-%` });
      byKind = {};
      for (const crd of r.items) {
        if (crd?.spec?.apiVersion !== apiVersion || !crd.spec.kind) continue;
        const groups = {};
        const props = crd.spec.schema?.schema?.properties?.spec?.properties ?? {};
        for (const [g, gs] of Object.entries(props)) {
          groups[g] = {};
          for (const [p, ps] of Object.entries(gs?.properties ?? {})) groups[g][p] = valueType(ps);
        }
        byKind[crd.spec.kind] = { groups };
      }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(byKind));
      fs.renameSync(`${file}.tmp`, file);
    }
    const k = Object.keys(byKind).find((x) => lc(x) === lc(kind));
    return k ? byKind[k] : null;
  }
}
