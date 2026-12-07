import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { buildCatalogue } from './catalogue.js';
import { ChthoniosError } from './client.js';

export const TERM_KINDS = [
  ['owl.chthonios.org/v1', ['Class', 'ObjectProperty', 'DatatypeProperty', 'AnnotationProperty']],
  ['rdf.chthonios.org/v1', ['Property']],
  ['rdfs.chthonios.org/v1', ['Class', 'Datatype']],
  ['skos.chthonios.org/v1', ['Concept', 'ConceptScheme']],
];
const CONTEXT_API = 'context.chthonios.org/v1';
const RETRY_BACKOFF_MS = 5 * 60 * 1000;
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
    this.memo = null;
    this.retryAfter = 0;
  }

  dir() {
    const u = new URL(this.profile.baseUrl);
    const p = u.pathname.replace(/\/+$/, '').replace(/\//g, '_');
    // Profiles on one server with different reference namespaces get different catalogues.
    const nsList = [...new Set((this.profile.referenceNamespaces ?? []).map(lc))].sort().join(',');
    const h = crypto.createHash('sha256').update(nsList).digest('hex').slice(0, 8);
    return path.join(this.cacheDir, `${u.hostname}_${u.port || (u.protocol === 'https:' ? '443' : '80')}${p}_${h}`);
  }

  // The memoised or validated on-disk catalogue, or null. Never builds.
  peek() { return this.#read(); }

  #read() {
    if (this.memo) return this.memo;
    try {
      const c = JSON.parse(fs.readFileSync(path.join(this.dir(), 'catalogue.json'), 'utf8'));
      if (c && typeof c === 'object' && c.terms && typeof c.terms === 'object' && c.byCurie && typeof c.builtAt === 'number') return (this.memo = c);
    } catch { /* missing or corrupt: rebuild */ }
    return null;
  }

  async get() {
    const c = this.#read();
    if (!c) return this.refresh();
    if (this.now() - c.builtAt > this.ttlMs && !this.inflight && this.now() >= this.retryAfter) {
      this.rebuilding = this.refresh().catch((e) => {
        this.retryAfter = this.now() + RETRY_BACKOFF_MS; // during an outage, don't retry on every call
        console.error(`chthonios-mcp: catalogue rebuild failed: ${e?.message ?? e}`);
        return null;
      });
    }
    return c;
  }

  // For one-shot CLIs: the catalogue, rebuilt synchronously (awaited) when missing or stale.
  async getFresh() {
    const c = this.#read();
    if (c && this.now() - c.builtAt <= this.ttlMs) return c;
    return this.refresh();
  }

  // The CRDs and ResourceSchemas of the service, cached as schemas.json under the same TTL.
  // offline: read what is cached, whatever its age, and never fetch (null when nothing is cached).
  async schemas({ offline = false } = {}) {
    const file = path.join(this.dir(), 'schemas.json');
    try {
      const c = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (c && Array.isArray(c.crds) && Array.isArray(c.schemas) && typeof c.builtAt === 'number' && (offline || this.now() - c.builtAt <= this.ttlMs)) {
        return { crds: c.crds, schemas: c.schemas };
      }
    } catch { /* missing or corrupt: fetch */ }
    if (offline) return null;
    const params = { apiVersion: 'iac.chthonios.org/v1' };
    const crds = (await this.client.listAll('/kinds/CustomResourceDefinition', params)).items;
    const schemas = (await this.client.listAll('/kinds/ResourceSchema', params)).items;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify({ builtAt: this.now(), crds, schemas }));
    fs.renameSync(`${file}.tmp`, file);
    return { crds, schemas };
  }

  refresh() {
    if (!this.inflight) {
      this.inflight = this.#build().finally(() => { this.inflight = null; });
    }
    return this.inflight;
  }

  async #build() {
    const statements = [];
    const resources = [];
    const serverCounts = {};
    const missingNamespaces = [];
    for (const ns of this.profile.referenceNamespaces) {
      let r;
      try {
        r = await this.client.listAll(`/namespaces/${encodeURIComponent(ns)}/Statement`, { apiVersion: CONTEXT_API });
      } catch (e) {
        if (e.status !== 404) throw e;
        missingNamespaces.push(ns);
        continue;
      }
      statements.push(...r.items);
      const counts = serverCounts[ns] = { statements: r.count, resources: 0 };
      for (const [apiVersion, kinds] of TERM_KINDS) {
        for (const kind of kinds) {
          try {
            const k = await this.client.listAll(`/namespaces/${encodeURIComponent(ns)}/${kind}`, { apiVersion });
            resources.push(...k.items);
            counts.resources += k.items.length;
          } catch (e) {
            if (e.status !== 404) throw e;
          }
        }
      }
    }
    const cat = { ...buildCatalogue(statements, { baseUrl: this.profile.baseUrl, builtAt: this.now(), resources }), serverCounts, missingNamespaces };
    const n = Object.keys(cat.terms).length;
    if (n === 0) {
      throw new ChthoniosError(`no context pack at ${this.profile.baseUrl}: ${n} terms in the reference namespaces. Check the base URL (it ends in /iac) and that the pack is loaded.`);
    }
    const dir = this.dir();
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'catalogue.json');
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(cat));
    fs.renameSync(`${file}.tmp`, file);
    this.memo = cat;
    fs.rmSync(path.join(dir, 'kinds'), { recursive: true, force: true });
    fs.rmSync(path.join(dir, 'schemas.json'), { force: true });
    return cat;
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
