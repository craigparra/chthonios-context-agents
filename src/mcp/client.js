import fs from 'node:fs';
import path from 'node:path';
import { attachStatements, PARENT } from './graph.js';
import YAML from 'yaml';

export class ChthoniosError extends Error {
  constructor(message, { status, method, url, body } = {}) {
    super(message);
    this.name = 'ChthoniosError';
    this.status = status;
    this.method = method;
    this.url = url;
    this.body = body;
  }
}

const lc = (s) => String(s ?? '').toLowerCase();

// A caller can share a finite byte budget across paged and concurrent reads.
async function readBytes(res, budget) {
  if (!budget) return Buffer.from(await res.arrayBuffer());
  const chunks = [];
  for await (const chunk of res.body ?? []) {
    budget.bytes -= chunk.byteLength;
    if (budget.bytes < 0) throw new Error('response budget exceeded');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export class Client {
  constructor(profile, { timeoutMs = 120000, applyBatch = 150, budget, followRedirects = true, strictLists = false } = {}) {
    this.profile = profile;
    this.timeoutMs = timeoutMs;
    this.applyBatch = applyBatch;
    this.budget = budget;
    this.followRedirects = followRedirects;
    this.strictLists = strictLists;
  }

  url(path_, params = {}) {
    const parts = [];
    for (const [k, v] of Object.entries(params ?? {})) {
      for (const x of Array.isArray(v) ? v : [v]) {
        if (x === undefined || x === null) continue;
        parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(x))}`);
      }
    }
    return `${this.profile.baseUrl}${path_}${parts.length ? `?${parts.join('&')}` : ''}`;
  }

  #inBase(target) {
    const b = new URL(this.profile.baseUrl);
    const t = new URL(target);
    const bp = b.pathname.replace(/\/+$/, '');
    return t.origin === b.origin && (t.pathname === bp || t.pathname.startsWith(`${bp}/`));
  }

  async #request(method, url, { body, headers = {} } = {}) {
    let res;
    let bytes;
    try {
      // Redirects are followed here, not by fetch: custom auth headers must not leave the base.
      for (let hops = 0; ; hops++) {
        if (this.budget && --this.budget.requests < 0) throw new Error('request budget exceeded');
        res = await fetch(url, {
          method,
          headers: { ...this.profile.headers, ...headers },
          body,
          redirect: this.followRedirects ? 'manual' : 'error',
          signal: this.budget?.signal ?? AbortSignal.timeout(this.timeoutMs),
        });
        const loc = res.headers.get('location');
        if (![301, 302, 303, 307, 308].includes(res.status) || !loc) break;
        const target = new URL(loc, url).href;
        if (!this.#inBase(target)) {
          throw new ChthoniosError(`${method} ${url} -> ${res.status}: redirect to ${target} blocked (outside ${this.profile.baseUrl})`, { status: res.status, method, url });
        }
        if (hops >= 5) throw new ChthoniosError(`${method} ${url} -> too many redirects`, { status: res.status, method, url });
        if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) { method = 'GET'; body = undefined; }
        url = target;
      }
      bytes = await readBytes(res, this.budget);
    } catch (e) {
      if (e instanceof ChthoniosError) throw e;
      throw new ChthoniosError(`${method} ${url} -> request failed: ${e.name === 'TimeoutError' ? `timed out after ${this.timeoutMs} ms` : e.message}`,
        { status: 0, method, url });
    }
    const text = new TextDecoder().decode(bytes); // as Response.text() does: drops a byte order mark
    if (!res.ok) {
      let msg;
      try { const j = JSON.parse(text); msg = j.message ?? j.error; } catch { /* not JSON */ }
      throw new ChthoniosError(`${method} ${url} -> ${res.status}: ${msg ?? text.slice(0, 300)}`,
        { status: res.status, method, url, body: text });
    }
    return { status: res.status, text, bytes };
  }

  async #json(method, url, opts) {
    const { status, text } = await this.#request(method, url, opts);
    try {
      return JSON.parse(text);
    } catch {
      throw new ChthoniosError(`${method} ${url} -> ${status}: response is not JSON: ${text.slice(0, 300)}`,
        { status, method, url, body: text });
    }
  }

  get(path_, params) { return this.#json('GET', this.url(path_, params)); }

  post(path_, params, body = {}) {
    return this.#json('POST', this.url(path_, params), { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
  }

  async getText(path_) { return (await this.#request('GET', this.url(path_))).text; }

  async getBytes(path_) { return (await this.#request('GET', this.url(path_))).bytes; }

  async list(path_, params) {
    const url = this.url(path_, params);
    const j = await this.#json('GET', url);
    const items = j?.spec?.items ?? [];
    const counted = typeof j?.metadata?.count === 'number';
    if (this.strictLists && (!Array.isArray(j?.spec?.items) || !Number.isSafeInteger(j.metadata?.count)
        || j.metadata.count < (params?.offset ?? 0) + items.length)) throw new Error('invalid resource list');
    return { items, count: counted ? j.metadata.count : items.length, counted, url };
  }

  async listAll(path_, params = {}, maxItems = Infinity) {
    const limit = 1000;
    const items = [];
    let count = 0;
    let first;
    // Stop on the server's count, not the page size: the server may cap pages below `limit`.
    for (let offset = 0; ;) {
      const page = await this.list(path_, { ...params, offset, limit });
      if (this.strictLists && offset && count !== page.count) throw new Error('resource count changed during pagination');
      first ??= page.url;
      count = page.count;
      items.push(...page.items);
      offset += page.items.length;
      if (!page.items.length || items.length >= maxItems) break;
      if (page.counted ? items.length >= count : page.items.length < limit) break;
    }
    if (this.strictLists && count !== items.length) throw new Error('incomplete resource list');
    if (count < items.length) count = items.length;
    const truncated = items.length > maxItems || (items.length >= maxItems && count > maxItems);
    return { items: items.slice(0, maxItems), count, truncated, url: first };
  }

  async #post(docs) {
    // The Chthonios server stores an alias's name as text, so an object that is used twice is written twice.
    const body = docs.map((d) => YAML.stringify(d, { aliasDuplicateObjects: false })).join('---\n');
    try {
      const r = await this.#request('POST', this.url('/resources'), { body, headers: { 'content-type': 'application/yaml' } });
      return { status: r.status };
    } catch (e) {
      if (e instanceof ChthoniosError) { // 504 and timeouts: verification decides what is missing
        let error;
        try { const j = JSON.parse(e.body); error = j.message ?? j.error; } catch { /* not JSON */ }
        error ??= e.body ? e.body.slice(0, 300) : e.message;
        return { status: e.status, error: String(error).slice(0, 300) };
      }
      throw e;
    }
  }

  async #postBatches(docs) {
    const batches = [];
    for (let i = 0; i < docs.length; i += this.applyBatch) {
      const chunk = docs.slice(i, i + this.applyBatch);
      batches.push({ size: chunk.length, ...(await this.#post(chunk)) });
    }
    return batches;
  }

  async #findMissing(docs) {
    const groups = new Map();
    for (const d of docs) {
      const ns = d.metadata?.namespace;
      if (!ns) continue;
      const k = [ns, d.apiVersion, d.kind].join('\0');
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(d);
    }
    const missing = [];
    for (const group of groups.values()) {
      const { metadata: { namespace }, apiVersion, kind } = group[0];
      const { items } = await this.listAll(`/namespaces/${encodeURIComponent(namespace)}/${encodeURIComponent(kind)}`, { apiVersion });
      const have = new Map(items.map(i => [lc(i.metadata?.name), i]));
      for (const d of group) {
        const saved = have.get(lc(d.metadata.name));
        const parent = d.metadata.annotations?.[PARENT];
        if (!saved || (parent && saved.metadata.annotations?.[PARENT] !== parent)) missing.push(d);
      }
    }
    return missing;
  }

  // The documents of each batch that the server refused with a 4xx.
  #refusedIn(docs, batches) {
    return batches.flatMap((b, i) => (b.status >= 400 && b.status < 500 ? docs.slice(i * this.applyBatch, (i + 1) * this.applyBatch) : []));
  }

  // refused has the documents of a refused batch that weren't stored when sent again, though something has their name. A few of
  // them may be stored all the same, when the server refused another one of the batch.
  async applyYaml(docs) {
    docs = attachStatements(docs);
    const batches = await this.#postBatches(docs);
    let missingDocs = await this.#findMissing(docs);
    let reapplied = 0;
    let reapplyBatches = [];
    let refused = this.#refusedIn(docs, batches);
    if (missingDocs.length) {
      reapplied = missingDocs.length;
      reapplyBatches = await this.#postBatches(missingDocs);
      const again = new Set(missingDocs);
      refused = [...refused.filter((d) => !again.has(d)), ...this.#refusedIn(missingDocs, reapplyBatches)];
      missingDocs = await this.#findMissing(missingDocs);
    }
    const named = (d) => ({ namespace: d.metadata.namespace, apiVersion: d.apiVersion, kind: d.kind, name: d.metadata.name });
    const missing = missingDocs.map(named);
    refused = refused.filter((d) => !missingDocs.includes(d)).map(named);
    return { applied: docs.length - missing.length - refused.length, batches, reapplyBatches, missing, refused, reapplied };
  }

  async sessionSubject() {
    let details;
    try {
      const headers = new Headers(this.profile.headers);
      const bearer = /^Bearer (.+)$/i.exec(headers.get('authorization') ?? '');
      if (bearer && !headers.has('x-chth-iam-token')) headers.set('x-chth-iam-token', bearer[1]);
      const ask = (path_) => fetch(new URL(path_, this.profile.baseUrl + '/'), { headers, redirect: 'error', signal: AbortSignal.timeout(this.timeoutMs) });
      let response = await ask('../iam/realms/default/groups');
      if (response.status === 404) response = await ask('../iam/auth/details'); // a server older than realms
      if (!response.ok) throw new Error(String(response.status));
      details = await response.json();
    } catch {
      throw new Error('IAM could not identify the authenticated profile');
    }
    if (typeof details?.subject !== 'string' || !details.subject.trim()) throw new Error('IAM returned no subject');
    return details.subject;
  }

  async upload(namespace, filePath, contentType) {
    const name = path.basename(filePath);
    return this.uploadBytes(namespace, name, fs.readFileSync(filePath), contentType);
  }

  async uploadBytes(namespace, name, bytes, contentType) {
    const form = new FormData();
    form.append('document', new Blob([bytes], { type: contentType }), name);
    const collection = '/documents/' + encodeURIComponent(namespace);
    const { status } = await this.#request('POST', this.url(collection), { body: form });
    const url = this.url(`/documents/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`);
    await this.#request('GET', url);
    return { status, url };
  }

  async del(path_, params) {
    const { status } = await this.#request('DELETE', this.url(path_, params));
    return { status };
  }
}
