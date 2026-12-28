// In-process fake of the chthonios service's REST surface, for tests.
//
// startFake({statements, resources, documents, crds, failAfter, htmlErrorFor})
//   statements, resources: arrays of full documents (apiVersion, kind, metadata.namespace/name, spec)
//   documents: {'<ns>/<file>': text}
//   crds: array returned by GET /kinds/CustomResourceDefinition
//   failAfter: N. While armed, the fake keeps only the first N documents received across all
//     POST /resources requests and silently drops the rest (a simulated partial 504). It disarms itself
//     on the first list request after at least one document was dropped; later applies store everything.
//   applyStatus: a status (e.g. 403) that every POST /resources answers with a JSON {message} body, storing nothing.
//   refuse(method, path, doc): true answers 403 with a JSON {message} body, storing nothing. Asked for each document
//     of a POST /resources, and for a POST /documents/<ns> with the file name as doc.
//   revisions: true keeps the revision annotation as the server does. A change raises it, a write that changes nothing
//     doesn't, annotations are merged, and a document with an older revision is refused with 409.
//   htmlErrorFor(method, path): returns a status to answer with a text/html body, or undefined.
//   maxPage: a server-side page size cap; a list returns at most this many items whatever limit asks.
// Returns {baseUrl, requests: [{method, url, headers, body}], store, docs, close()}; docs maps '<ns>/<file>' to {contentType, body}.
import { isDeepStrictEqual } from 'node:util';
import http from 'node:http';
import path from 'node:path';
import YAML from 'yaml';
import { indexValue, isRef } from '../../src/mcp/refs.js';

const REVISION = 'iac.chthonios.org/revision';
const lc = (s) => String(s ?? '').toLowerCase();
const skey = (ns, api, kind, name) => [lc(ns), lc(api), lc(kind), lc(name)].join('|');

function column(doc, col) {
  const spec = doc.spec ?? {};
  switch (col) {
    case 'parent': return doc.metadata?.annotations?.['iac.chthonios.org/parent-resource'];
    case 'reason': return doc.spec?.reason;
    case 'name': return doc.metadata?.name ?? '';
    case 'subject': case 'predicate': case 'object': case 'context':
      return spec[col] === undefined ? '' : indexValue(spec[col]);
    case 'bounded':
      return String(isRef(spec.predicate) && isRef(spec.object) && (spec.context === undefined || isRef(spec.context)));
    case 'boundedPredicate': return String(isRef(spec.predicate));
    default: return undefined;
  }
}

function matcher(expr) {
  const m = /^\s*(\w+)\s+(=|like)\s+([\s\S]*)$/.exec(expr);
  if (!m) return () => false;
  const [, col, op, val] = m;
  if (op === '=') return (d) => column(d, col) === val;
  const re = new RegExp(`^${val.split('%').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'is');
  return (d) => { const v = column(d, col); return v !== undefined && re.test(v); };
}

//   verbs: (verb, namespace, kind, name, apiVersion) => [status, body] answers POST /namespaces/<ns>/<Kind>/<name>/<verb>
//     (an extended verb, such as the Statement kind's similar and rescore); without it, those get a 404.
export async function startFake({ statements = [], resources = [], documents = {}, crds = [], failAfter, htmlErrorFor, applyStatus, refuse, maxPage, verbs, subject, me, revisions = false } = {}) {
  const store = new Map();
  const put = (d) => {
    const k = skey(d.metadata?.namespace, d.apiVersion, d.kind, d.metadata?.name);
    const old = store.get(k);
    if (!revisions) return store.set(k, d);
    const annotations = { ...old?.metadata.annotations, ...d.metadata.annotations };
    const next = { ...d, metadata: { ...d.metadata, annotations: { ...annotations, [REVISION]: String(old?.metadata.annotations[REVISION] ?? annotations[REVISION] ?? 1) } } };
    if (old && isDeepStrictEqual(next, old)) return undefined;
    if (old) next.metadata.annotations[REVISION] = String(Number(old.metadata.annotations[REVISION]) + 1);
    return store.set(k, next);
  };
  const stale = (d) => {
    const old = store.get(skey(d.metadata?.namespace, d.apiVersion, d.kind, d.metadata?.name));
    const [given, has] = [d, old].map((x) => Number(x?.metadata?.annotations?.[REVISION]));
    return revisions && given < has;
  };
  [...statements, ...resources].forEach(put);
  for (const k of Object.keys(documents)) {
    const [namespace, name] = k.split('/');
    put({ apiVersion: 'iac.chthonios.org/v1', kind: 'Document', metadata: { namespace, name }, spec: {} });
  }
  const docs = new Map(Object.entries(documents).map(([k, v]) => [k, { contentType: 'text/plain', body: Buffer.from(v) }]));
  const requests = [];
  let armed = typeof failAfter === 'number';
  let received = 0;
  let dropped = 0;

  const send = (res, status, obj) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(obj));
  };

  function listResponse(res, url, items) {
    for (const w of url.searchParams.getAll('w')) items = items.filter(matcher(w));
    const offset = Number(url.searchParams.get('offset') ?? 0);
    const limit = Math.min(Number(url.searchParams.get('limit') ?? 25), maxPage ?? Infinity);
    send(res, 200, {
      apiVersion: 'iac.chthonios.org/v1', kind: 'ResourceList',
      metadata: { count: items.length }, spec: { items: items.slice(offset, offset + limit) },
    });
  }

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    const url = new URL(req.url, 'http://fake');
    requests.push({ method: req.method, url: req.url, headers: { ...req.headers }, body: raw.toString('latin1') });
    const p = url.pathname.replace(/\/+$/, '');
    const err = htmlErrorFor?.(req.method, p);
    if (err?.message) return send(res, err.status, err.body ?? { message: err.message });
    if (err) {
      res.writeHead(err, { 'content-type': 'text/html' });
      return res.end(`<html><body><h1>${err} Gateway Time-out</h1></body></html>`);
    }
    const seg = p.split('/').filter(Boolean).map(decodeURIComponent);
    const api = url.searchParams.get('apiVersion');
    try {
      if (p === '/iam/realms/default/groups' && me !== undefined) return send(res, me ? 200 : 401, me ? { subject: me, groups: [] } : { error: 'invalid_token' });
      if (p === '/iam/auth/details') return send(res, subject ? 200 : 401, { subject });
      if (req.method === 'GET' && seg[0] === 'kinds' && seg[1] === 'CustomResourceDefinition') {
        if (armed && dropped) armed = false;
        return listResponse(res, url, crds);
      }
      if (req.method === 'GET' && seg[0] === 'kinds' && seg.length === 2) {
        if (!api) return send(res, 400, { message: 'apiVersion is required' });
        if (armed && dropped) armed = false;
        return listResponse(res, url, [...store.values()].filter((d) => lc(d.kind) === lc(seg[1]) && lc(d.apiVersion) === lc(api)));
      }
      if (seg[0] === 'namespaces' && seg.length >= 3 && ['GET', 'DELETE'].includes(req.method)) {
        if (!api) return send(res, 400, { message: 'apiVersion is required' });
        const [, ns, kind, name] = seg;
        if (seg.length === 3 && req.method === 'GET') {
          if (armed && dropped) armed = false;
          return listResponse(res, url, [...store.values()].filter((d) =>
            lc(d.metadata?.namespace) === lc(ns) && lc(d.kind) === lc(kind) && lc(d.apiVersion) === lc(api)));
        }
        const k = skey(ns, api, kind, name);
        if (!store.has(k)) return send(res, 404, { message: `${kind} ${name} not found` });
        if (req.method === 'GET') return send(res, 200, store.get(k));
        store.delete(k);
        return send(res, 200, { message: 'deleted' });
      }
      if (req.method === 'POST' && seg[0] === 'namespaces' && seg[4] === '-' && seg[5] === 'annotations') {
        const resource = store.get(skey(seg[1], api, seg[2], seg[3]));
        if (!resource) return send(res, 404, { message: 'missing resource' });
        resource.metadata.annotations = { ...resource.metadata.annotations, ...JSON.parse(raw.toString()) };
        return send(res, 200, resource);
      }
      if (req.method === 'POST' && seg[0] === 'namespaces' && seg.length === 5 && verbs) {
        const [status, body] = verbs(seg[4], seg[1], seg[2], seg[3], url.searchParams.get('apiVersion'));
        return send(res, status, body);
      }
      if (req.method === 'POST' && p === '/resources') {
        if (applyStatus) return send(res, applyStatus, { message: `${applyStatus === 403 ? 'forbidden' : 'error'}: apply denied by fake` });
        const parsed = YAML.parseAllDocuments(raw.toString('utf8')).map((d) => d.toJS()).filter((d) => d && d.kind);
        const refused = parsed.find((d) => refuse?.(req.method, p, d));
        if (refused) return send(res, 403, { message: `forbidden: ${refused.kind} ${refused.metadata?.name} refused by fake` });
        const old = parsed.find(stale);
        if (old) return send(res, 409, { message: `conflict: ${old.kind} ${old.metadata.name} has a newer revision` });
        let kept = 0;
        for (const d of parsed) {
          if (armed) {
            received += 1;
            if (received > failAfter) { dropped += 1; continue; }
          }
          put(d);
          kept += 1;
        }
        return send(res, 200, { applied: kept });
      }
      if (req.method === 'POST' && seg[0] === 'documents' && seg.length === 2) {
        const ct = req.headers['content-type'] ?? '';
        const boundary = /boundary=(.+)$/.exec(ct)?.[1];
        if (!boundary) return send(res, 400, { message: 'multipart required' });
        const text = raw.toString('latin1');
        const part = text.split(`--${boundary}`).find((s) => /name="document"/.test(s));
        if (!part) return send(res, 400, { message: 'document field required' });
        const headEnd = part.indexOf('\r\n\r\n');
        const head = part.slice(0, headEnd);
        const filename = /filename="([^"]+)"/.exec(head)?.[1];
        if (refuse?.(req.method, p, filename)) return send(res, 403, { message: `forbidden: ${filename} refused by fake` });
        const partType = /content-type:\s*([^\r\n]+)/i.exec(head)?.[1] ?? 'application/octet-stream';
        const body = part.slice(headEnd + 4).replace(/\r\n$/, '');
        put({
          apiVersion: 'iac.chthonios.org/v1', kind: 'Document',
          metadata: { name: filename, namespace: seg[1] }, spec: { contentType: partType },
        });
        docs.set(`${seg[1]}/${path.basename(filename)}`, { contentType: partType, body: Buffer.from(body, 'latin1') });
        return send(res, 200, { message: 'stored' });
      }
      if (req.method === 'GET' && seg[0] === 'documents' && seg.length === 3) {
        const d = docs.get(`${seg[1]}/${seg[2]}`);
        if (!d) return send(res, 404, { message: 'document not found' });
        res.writeHead(200, { 'content-type': d.contentType });
        return res.end(d.body);
      }
      return send(res, 404, { message: `no route ${req.method} ${p}` });
    } catch (e) {
      return send(res, 500, { message: String(e.message) });
    }
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    requests, store, docs,
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
  };
}
