import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import YAML from 'yaml';
import { isRef, refCurie, compactTerm } from '../refs.js';
import { ChthoniosError } from '../client.js';
import { tool, enc, termInput, segment, assertSegment, CONTEXT_API } from './util.js';
import { statusRefOf } from './statements.js';

const lc = (s) => String(s ?? '').toLowerCase();
const STATUS_PREDICATE = { namespace: 'context', apiVersion: 'owl.chthonios.org/v1', kind: 'ObjectProperty', name: 'status' };

const CONTENT_TYPES = {
  '.txt': 'text/plain', '.md': 'text/markdown', '.ttl': 'text/turtle', '.html': 'text/html', '.json': 'application/json',
  '.yaml': 'application/yaml', '.yml': 'application/yaml',
};

const notFound = (e) => e instanceof ChthoniosError && e.status === 404;

function parseDocs(text, label) {
  const out = [];
  for (const d of YAML.parseAllDocuments(text)) {
    if (d.errors.length) throw new Error(`${label}: invalid YAML: ${d.errors[0].message}`);
    const js = d.toJS();
    if (js === null || js === undefined) continue; // empty document
    if (typeof js !== 'object' || !js.apiVersion || !js.kind || !js.metadata?.name) {
      throw new Error(`${label}: every document needs apiVersion, kind and metadata.name (got ${JSON.stringify(js).slice(0, 120)})`);
    }
    out.push(js);
  }
  return out;
}

const docCurie = (d) => `${d.metadata?.namespace ?? d.namespace}:${d.metadata?.name ?? d.name}`;

// A failed batch's status and server message, e.g. "403: forbidden ...".
function failures(report) {
  const seen = new Set();
  for (const b of [...report.batches, ...report.reapplyBatches]) {
    if (b.error !== undefined || b.status >= 400 || b.status === 0) seen.add(`${b.status}: ${b.error ?? 'no message'}`);
  }
  return [...seen];
}

// Applies docs through the client and throws a legible error when some are still missing or were refused.
async function applyDocs(client, docs) {
  const report = await client.applyYaml(docs);
  const [missing, refused] = [report.missing, report.refused].map((list) => list.map((m) => ({ curie: docCurie(m), apiVersion: m.apiVersion, kind: m.kind })));
  const perKind = {};
  const gone = new Set([...report.missing, ...report.refused].map((m) => [m.namespace, m.apiVersion, m.kind, m.name].map(lc).join('|')));
  for (const d of docs) {
    if (gone.has([d.metadata?.namespace, d.apiVersion, d.kind, d.metadata.name].map(lc).join('|'))) continue;
    const k = `${d.apiVersion} ${d.kind}`;
    perKind[k] = (perKind[k] ?? 0) + 1;
  }
  return { applied: report.applied, perKind, missing, refused, reapplied: report.reapplied, batches: report.batches, reapplyBatches: report.reapplyBatches, failures: failures(report) };
}

function incomplete(out) {
  const shown = { ...out };
  for (const what of ['missing', 'refused']) if (out[what].length > 50) Object.assign(shown, { [what]: out[what].slice(0, 50), [`${what}Total`]: out[what].length });
  const why = out.failures.length ? out.failures.join('; ') : 'the server accepted the request but the documents are not listed afterwards';
  const e = new Error(`apply incomplete: ${out.missing.length + out.refused.length} document(s) not applied (${why}). Report: ${JSON.stringify(shown)}`);
  return e;
}

export function register(server, ctxFor) {
  tool(server, 'apply',
    'Apply resources and Statements (YAML) to the server: POST /resources in batches, then list what is on the server and re-apply what is missing (a large apply can time out with 504 part-way). Give exactly one of yaml (YAML text, several documents separated by ---) or files (paths, read in order; relative paths resolve against the server process\'s working directory). A contextual Statement is stored as a child of its spec.context graph. Resources go before the Statements that reference them: apply them in that order, in separate calls or in file order. Returns applied, perKind counts, missing (as CURIEs with kind), reapplied and the batch outcomes; a denial such as 403 forbidden, or a 409 for a resource that has changed since it was read, is returned as an error that quotes the server\'s message. The server\'s RBAC decides what is allowed.',
    {
      yaml: z.string().optional().describe('YAML text, one or more documents'),
      files: z.array(z.string()).optional().describe('YAML file paths, concatenated in order'),
    },
    async ({ profile, yaml, files }) => {
      if ((yaml === undefined) === (files === undefined)) throw new Error('give exactly one of yaml or files');
      const docs = [];
      if (yaml !== undefined) docs.push(...parseDocs(yaml, 'yaml'));
      else {
        for (const f of files) {
          const p = path.resolve(process.cwd(), f);
          let text;
          try { text = fs.readFileSync(p, 'utf8'); } catch (e) { throw new Error(`cannot read ${p}: ${e.message}`); }
          docs.push(...parseDocs(text, p));
        }
      }
      if (!docs.length) throw new Error('no documents to apply');
      const out = await applyDocs(ctxFor(profile).client, docs);
      if (out.missing.length || out.refused.length) throw incomplete(out);
      const { failures: _f, refused: _r, ...rest } = out;
      return rest;
    });

  tool(server, 'set_status',
    'Set the curation status of a Statement: writes (or replaces) its status Statement named <name>-status in the same namespace, with predicate context:status and the status concept as object. The statement is its name with namespace, a CURIE ns:name (a context.chthonios.org/v1 Statement), a reference or an index key, and must exist. One Statement a call. The status is a core status (context:candidate, context:draft, context:accepted, ...) or a gate concept in the corpus namespace (acme:legal-approved). The status Statement\'s context (graph) is the given context, else the existing status\'s, else the Statement\'s own, else none. Returns {statement, before, after, name}. A rejected Statement is not given a status: use delete.',
    {
      statement: termInput.describe('Statement name (with namespace), CURIE ns:name, reference or index key'),
      namespace: segment.optional().describe('The Statement\'s namespace, needed with a bare name'),
      status: termInput.describe('Status concept: CURIE (context:accepted, acme:legal-approved), reference or index key'),
      context: termInput.optional().describe('The graph for the status Statement (CURIE or reference); omit to keep the existing one'),
    },
    async ({ profile, statement, namespace, status, context }) => {
      const ctx = ctxFor(profile);
      const { client, resolver } = ctx;
      const bare = typeof statement === 'string' && !/[:/]/.test(statement);
      if (bare && namespace === undefined) throw new Error(`cannot resolve "${statement}": give namespace with a bare name`);
      const sref = bare ? { namespace, apiVersion: CONTEXT_API, kind: 'Statement', name: statement.trim() }
        : await resolver.ref(statement, { kind: 'Statement', apiVersion: CONTEXT_API });
      if (namespace !== undefined && lc(sref.namespace) !== lc(namespace)) throw new Error(`${compactTerm(sref)} isn't in ${namespace}`);
      if (lc(sref.kind) !== 'statement' || lc(sref.apiVersion) !== CONTEXT_API) {
        throw new Error(`${compactTerm(sref)} is a ${sref.apiVersion} ${sref.kind}; set_status needs a ${CONTEXT_API} Statement`);
      }
      assertSegment(sref.namespace, 'statement namespace');
      assertSegment(sref.name, 'statement name');
      const curie = `${sref.namespace}:${sref.name}`;
      const spath = (n) => `/namespaces/${enc(sref.namespace)}/Statement/${enc(n)}`;
      let st;
      try { st = await client.get(spath(sref.name), { apiVersion: CONTEXT_API }); } catch (e) {
        if (notFound(e)) throw new Error(`no Statement ${curie}`);
        throw e;
      }
      const name = `${sref.name}-status`;
      let existing = null;
      try { existing = await client.get(spath(name), { apiVersion: CONTEXT_API }); } catch (e) { if (!notFound(e)) throw e; }
      const sref2 = await statusRefOf(ctx, status);
      const graph = context !== undefined ? await resolver.ref(context) : existing?.spec?.context ?? st.spec?.context;
      const spec = {
        subject: { namespace: sref.namespace, apiVersion: CONTEXT_API, kind: 'Statement', name: sref.name },
        predicate: STATUS_PREDICATE,
        object: sref2,
        ...(graph !== undefined && graph !== null ? { context: graph } : {}),
      };
      const doc = { apiVersion: CONTEXT_API, kind: 'Statement', metadata: { name, namespace: sref.namespace }, spec };
      const out = await applyDocs(client, [doc]);
      if (out.missing.length || out.refused.length) throw incomplete(out);
      const obj = existing?.spec?.object;
      return {
        statement: curie,
        before: obj === undefined ? null : compactTerm(obj),
        after: compactTerm(sref2),
        name,
      };
    });

  tool(server, 'delete',
    'Delete one resource by apiVersion, kind, namespace and name. For a context.chthonios.org/v1 Statement the <name>-status Statement is deleted too unless deleteStatusToo is false (the way a rejected Statement is removed). Returns {deleted, notFound} as CURIEs; a 404 on the status companion is listed in notFound. A 404 on the resource itself is an error, reported after the status companion is still deleted, with the same deleted and notFound lists. The server\'s RBAC decides what is allowed.',
    {
      apiVersion: z.string().describe('e.g. context.chthonios.org/v1; kind names collide across groups, so it is required'),
      kind: segment,
      namespace: segment,
      name: segment,
      deleteStatusToo: z.boolean().optional().describe('Statements only; default true'),
    },
    async ({ profile, apiVersion, kind, namespace, name, deleteStatusToo }) => {
      const { client } = ctxFor(profile);
      const del = (n) => client.del(`/namespaces/${enc(namespace)}/${enc(kind)}/${enc(n)}`, { apiVersion });
      const out = { deleted: [], notFound: [] };
      let mainMissing = null;
      try {
        await del(name);
        out.deleted.push(`${namespace}:${name}`);
      } catch (e) {
        if (!notFound(e)) throw e;
        mainMissing = e; // still remove a -status companion left behind, then report the 404
        out.notFound.push(`${namespace}:${name}`);
      }
      if (lc(apiVersion) === CONTEXT_API && lc(kind) === 'statement' && deleteStatusToo !== false) {
        const companion = `${name}-status`;
        try {
          await del(companion);
          out.deleted.push(`${namespace}:${companion}`);
        } catch (e) {
          if (!notFound(e)) throw e;
          out.notFound.push(`${namespace}:${companion}`);
        }
      }
      if (mainMissing) {
        const e = new ChthoniosError(`no ${apiVersion} ${kind} ${namespace}:${name} (${mainMissing.message}); deleted: ${out.deleted.length ? out.deleted.join(', ') : 'nothing'}`,
          { status: mainMissing.status, method: mainMissing.method, url: mainMissing.url });
        e.report = out;
        throw e;
      }
      return out;
    });

  tool(server, 'upload_document',
    'Upload a local file as a document of a namespace (POST /documents/<namespace>), then read it back to confirm. The content type comes from the extension (.md text/markdown, .ttl text/turtle, .html text/html, .json application/json, .yaml/.yml application/yaml, else application/octet-stream) unless contentType is given. The stored file name is the file\'s base name; a relative path resolves against the server process\'s working directory. Returns {status, url, path} where path is the server path /documents/<namespace>/<file>.',
    {
      namespace: segment,
      path: z.string().describe('Local file path'),
      contentType: z.string().optional(),
    },
    async ({ profile, namespace, path: file, contentType }) => {
      const p = path.resolve(process.cwd(), file);
      if (!fs.existsSync(p) || !fs.statSync(p).isFile()) throw new Error(`no such file: ${p}`);
      const ct = contentType ?? CONTENT_TYPES[path.extname(p).toLowerCase()] ?? 'application/octet-stream';
      const { status, url } = await ctxFor(profile).client.upload(namespace, p, ct);
      return { status, url, path: `/documents/${namespace}/${path.basename(p)}` };
    });
}
