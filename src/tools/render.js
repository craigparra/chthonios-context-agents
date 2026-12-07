import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { openTarget, parseToolArgs } from './runtime.js';
import { readYamlDocs } from './yaml.js';
import { loadInputs, isUrl, isStatement, STATEMENT_GROUP } from './load.js';

// Port of skills/graph-view/scripts/render.py: one self-contained HTML page for a set of Statements,
// and the Statements by which the page describes itself.

const USAGE = `usage: render INPUT [INPUT ...] --title TITLE --out OUT [--namespace NS] [--name VIEW-NAME]
              [--base http://localhost:8080/iac] [--profile NAME] [--link-base PREFIX] [--home URL]
              [--home-label LABEL] [--document-path PATH] [--emit FILE] [--description TEXT]
              [--subject PREFIX:NAME] [--created ISO8601] [--glossary ROOT] [--no-self]
`;
const HELP = `${USAGE}
Render a set of chthonios context Statements as one self-contained, navigable HTML page.
Inputs: Statement files (YAML/JSON, or a ResourceList) or API list URLs (every page is fetched).
--base defaults to http://localhost:8080/iac (then CHTHONIOS_BASE, then the profile's baseUrl).
--home-label defaults to "About this namespace"; --created to now, UTC.
`;
const ASSETS = new URL('../../assets/graph-view/', import.meta.url);
const VENDOR = ['cytoscape.min.js', 'layout-base.js', 'cose-base.js', 'cytoscape-fcose.js'];
const KEEP_ANNOTATION_PREFIXES = ['context.chthonios.org/', 'rdf.chthonios.org/'];
const LABEL_PREDICATES = ['rdfs:label', 'skos:prefLabel', 'dcterms:title', 'foaf:name'];
const DESC_PREDICATES = ['skos:definition', 'rdfs:comment', 'dcterms:description'];

class Fail extends Error {
  constructor(message, code = 1) { super(message); this.code = code; }
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isEnd = (e) => isObj(e) && 'kind' in e && 'name' in e;
const ref = (namespace, apiVersion, kind, name) => ({ namespace, apiVersion, kind, name });

const RDF_TYPE = ref('rdf', 'rdf.chthonios.org/v1', 'Property', 'type');
const INTERACTIVE = ref('dcmitype', 'rdfs.chthonios.org/v1', 'Class', 'InteractiveResource');
const BIBO_URI = ref('bibo', 'owl.chthonios.org/v1', 'DatatypeProperty', 'uri');
const dcterms = (name) => ref('dcterms', 'rdf.chthonios.org/v1', 'Property', name);

export function compact(st) {
  const md = st.metadata ?? {};
  const spec = st.spec ?? {};
  const ann = Object.fromEntries(Object.entries(md.annotations ?? {}).filter(([k]) => KEEP_ANNOTATION_PREFIXES.some((p) => k.startsWith(p))));
  const row = { n: md.name ?? null, ns: md.namespace ?? null, s: spec.subject ?? null, p: spec.predicate ?? null, o: spec.object ?? null };
  if (spec.context != null) row.c = spec.context;
  if (Object.keys(ann).length) row.a = ann;
  return row;
}

const pyStr = (v) => (v === true ? 'True' : v === false ? 'False' : String(v));

function literalText(o) {
  if (isObj(o)) {
    if ('value' in o && ([undefined, null, 'en'].includes(o.language) || 'datatype' in o)) return pyStr(o.value);
    return null;
  }
  return o == null || Array.isArray(o) ? null : pyStr(o);
}

// Labels and definitions for the view's resources, from the vocabularies' statements.yaml under root.
function glossary(root, rows) {
  const rid = (r) => `${r.apiVersion ?? ''}/${r.namespace ?? ''}/${r.kind}/${r.name}`;
  const wanted = new Set();
  for (const r of rows) for (const e of [r.s, r.o]) if (isEnd(e)) wanted.add(rid(e));
  const out = {};
  const dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  for (const dir of dirs) {
    const f = path.join(root, dir, 'statements.yaml');
    if (!fs.existsSync(f)) continue;
    for (const doc of readYamlDocs(f)) {
      if (!isStatement(doc)) continue;
      const { subject: s, predicate: p, object } = doc.spec;
      if (!isObj(s) || !isObj(p) || !wanted.has(rid(s))) continue;
      const pk = `${p.namespace}:${p.name}`;
      const text = literalText(object);
      if (!text) continue;
      const g = (out[rid(s)] ??= {});
      for (const [field, prefs] of [['label', LABEL_PREDICATES], ['desc', DESC_PREDICATES]]) {
        const rank = prefs.indexOf(pk);
        if (rank >= 0 && rank < (g[`${field}_rank`] ?? 99)) { g[field] = text; g[`${field}_rank`] = rank; }
      }
    }
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, Object.fromEntries(['label', 'desc'].filter((f) => f in v).map((f) => [f, v[f]]))]));
}

const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/^-+|-+$/g, '') || 'graph';
const unquote = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

// Where the data came from, as stored in dcterms:source: server-relative for API URLs.
function sourceValue(src, base) {
  if (isUrl(src)) {
    const b = base?.replace(/\/+$/, '');
    if (b && src.startsWith(b)) {
      return { value: unquote(new URL(b).pathname.replace(/\/+$/, '') + src.slice(b.length)), datatype: 'xsd:anyURI' };
    }
    return { value: unquote(src), datatype: 'xsd:anyURI' };
  }
  return String(src);
}

// What the view is about: the resources named with --subject (prefix:name), or else the ontology headers in the set.
function topics(rows, wanted) {
  const refs = new Map();
  for (const r of rows) for (const end of [r.s, r.o]) if (isEnd(end)) { const k = `${end.namespace}:${end.name}`; if (!refs.has(k)) refs.set(k, end); }
  if (wanted.length) {
    const missing = wanted.filter((w) => !refs.has(w));
    if (missing.length) throw new Fail(`--subject not found among the statements' resources: ${missing.join(', ')}`);
    return wanted.map((w) => refs.get(w));
  }
  const out = [];
  for (const { s, p, o } of rows) {
    if (isObj(p) && p.namespace === 'rdf' && p.name === 'type' && isObj(o) && o.namespace === 'owl' && o.name === 'Ontology'
      && !out.some((x) => JSON.stringify(x) === JSON.stringify(s))) out.push(s);
  }
  return out;
}

function selfStatements(view, args, created, sources, rows) {
  const subj = ref(args.namespace, 'bibo.chthonios.org/v1', 'Document', view);
  const contexts = new Map();
  for (const r of rows) {
    const c = r.c;
    if (isObj(c) && 'name' in c) contexts.set(JSON.stringify([c.apiVersion, c.namespace, c.kind, c.name]), c);
  }
  const resources = new Set();
  for (const r of rows) for (const e of [r.s, r.o]) if (isEnd(e)) resources.add(JSON.stringify([e.apiVersion, e.namespace, e.kind, e.name]));
  const extent = `${rows.length} statements, ${resources.size} resources`;
  const subjects = topics(rows, args.subject);

  const lang = (value) => ({ value, language: 'en' });
  const facts = [
    ['a-dcmitype-InteractiveResource', RDF_TYPE, INTERACTIVE],
    ['dcterms-title', dcterms('title'), lang(args.title)],
    ['dcterms-created', dcterms('created'), { value: created, datatype: 'xsd:dateTime' }],
    ['dcterms-format', dcterms('format'), 'text/html'],
    ['dcterms-extent', dcterms('extent'), extent],
    ['bibo-uri', BIBO_URI, { value: args.documentPath, datatype: 'xsd:anyURI' }],
  ];
  if (args.description) facts.push(['dcterms-description', dcterms('description'), lang(args.description)]);
  const numbered = (stem, pred, items) => items.forEach((x, i) => facts.push([stem + (i ? `-${i + 1}` : ''), pred, x]));
  numbered('dcterms-source', dcterms('source'), sources);
  numbered('dcterms-subject', dcterms('subject'), subjects);
  numbered('dcterms-references', dcterms('references'), [...contexts.values()]);

  const docs = facts.map(([suffix, predicate, object]) => ({
    apiVersion: STATEMENT_GROUP, kind: 'Statement',
    metadata: { name: `${view}-${suffix}`, namespace: args.namespace },
    spec: { subject: subj, predicate, object },
  }));
  const resource = {
    apiVersion: 'bibo.chthonios.org/v1', kind: 'Document',
    metadata: { name: view, namespace: args.namespace },
    spec: {
      dcterms: { title: args.title, created: { value: created, datatype: 'xsd:dateTime' }, format: 'text/html' },
      bibo: { uri: { value: args.documentPath, datatype: 'xsd:anyURI' } },
    },
  };
  return { subj, resource, docs };
}

// PyYAML quotes strings that YAML 1.1 would read as another type (timestamps, yes/no, 0x1f, ...); the yaml package reads 1.2.
const YAML11 = /^(?:[-+]?(?:0|[1-9][0-9_,]*)|[-+]?0b[01_]+|[-+]?0[0-7_]+|[-+]?0x[0-9a-fA-F_]+|[-+]?(?:[0-9][0-9_]*)?\.[0-9.]*(?:[eE][-+][0-9]+)?|[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+(?:\.[0-9_]*)?|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN)|y|Y|yes|Yes|YES|n|N|no|No|NO|true|True|TRUE|false|False|FALSE|on|On|ON|off|Off|OFF|null|Null|NULL|~|=|<<|[0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}(?:[Tt]|[ \t]+)[0-9]{1,2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]*)?(?:[ \t]*(?:Z|[-+][0-9]{1,2}(?::[0-9]{2})?))?)$/;
function dumpYaml(d) {
  const doc = new YAML.Document(d);
  YAML.visit(doc, { Scalar(_k, n) { if (typeof n.value === 'string' && YAML11.test(n.value)) n.type = 'QUOTE_SINGLE'; } });
  return doc.toString({ lineWidth: 0 });
}

const htmlEscape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');

function parse(argv) {
  const { values, positionals } = parseToolArgs(argv, {
    allowPositionals: true,
    options: {
      title: { type: 'string' }, out: { type: 'string' }, namespace: { type: 'string' }, name: { type: 'string' },
      'link-base': { type: 'string' }, home: { type: 'string' }, 'home-label': { type: 'string', default: 'About this namespace' },
      'document-path': { type: 'string' }, emit: { type: 'string' }, description: { type: 'string' },
      subject: { type: 'string', multiple: true, default: [] }, created: { type: 'string' }, glossary: { type: 'string' },
      'no-self': { type: 'boolean', default: false }, help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) return { help: true };
  const missing = [];
  if (!positionals.length) missing.push('inputs');
  if (values.title === undefined) missing.push('--title');
  if (values.out === undefined) missing.push('--out');
  if (missing.length) throw new Error(`the following arguments are required: ${missing.join(', ')}`);
  return { values, inputs: positionals };
}

async function render(v, inputs, io, env) {
  const target = openTarget({ base: v.base, profile: v.profile, env, warn: io.err });
  const base = target.profile.baseUrl;
  const sources = [];
  const rows = [];
  const statements = await loadInputs(inputs, {
    client: target.client,
    onLoaded: (src, n) => { io.err(`${src}: ${n} statements\n`); sources.push(sourceValue(src, base)); },
  });
  for (const st of statements) rows.push(compact(st));
  let rowsNow = rows;
  if (!rowsNow.length) throw new Fail('no context.chthonios.org/v1 Statements found in the inputs');

  const created = v.created ?? new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const counts = new Map();
  for (const r of rowsNow) counts.set(r.ns, (counts.get(r.ns) ?? 0) + 1);
  const args = {
    title: v.title, subject: v.subject, description: v.description,
    namespace: v.namespace ?? [...counts.entries()].reduce((best, e) => (e[1] > best[1] ? e : best))[0],
  };
  const stamp = created.replace(/[^0-9]/g, '').slice(0, 12);
  const view = v.name ?? `view-${slug(v.title)}-${stamp.slice(0, 8)}-${stamp.slice(8, 12)}`;
  const out = v.out;
  args.documentPath = v['document-path'] ?? `/iac/documents/${args.namespace}/${path.basename(out)}`;

  // A view regenerated from a namespace that already holds it: its earlier Statements (and any about them) are replaced.
  const isOwn = (e) => isObj(e) && e.namespace === args.namespace && e.kind === 'Document' && e.name === view;
  const old = new Set(rowsNow.filter((r) => isOwn(r.s)).map((r) => JSON.stringify([r.ns, r.n])));
  if (old.size) {
    const aboutOld = (r) => isObj(r.s) && r.s.kind === 'Statement' && old.has(JSON.stringify([r.s.namespace, r.s.name]));
    rowsNow = rowsNow.filter((r) => !old.has(JSON.stringify([r.ns, r.n])) && !aboutOld(r));
    io.err(`replacing ${old.size} statements of the earlier ${view}\n`);
  }

  const { subj, resource, docs } = selfStatements(view, args, created, sources, rowsNow);
  const selfRows = v['no-self'] ? [] : docs.map(compact);
  const linkBase = (v['link-base'] ?? new URL(base).pathname ?? '').replace(/\/+$/, '') || null;
  const data = {
    view: {
      ref: subj, title: args.title, created, description: args.description ?? null,
      sources: sources.map((s) => (isObj(s) ? s.value : s)),
      documentPath: args.documentPath, base: linkBase,
      home: v.home ? { href: v.home, label: v['home-label'] } : null,
      self: !v['no-self'],
    },
    statements: [...rowsNow, ...selfRows],
  };
  if (v.glossary) {
    data.glossary = glossary(v.glossary, rowsNow);
    io.err(`glossary: ${Object.keys(data.glossary).length} resources described\n`);
  }

  const payload = JSON.stringify(data).replaceAll('</', '<\\/');
  const vendor = VENDOR.map((f) => fs.readFileSync(new URL(`vendor/${f}`, ASSETS), 'utf8').replaceAll('</script', '<\\/script')).join('\n');
  const page = fs.readFileSync(new URL('template.html', ASSETS), 'utf8')
    .replaceAll('__VIEW_TITLE__', () => htmlEscape(args.title))
    .replaceAll('/*__VENDOR__*/', () => vendor)
    .replaceAll('/*__DATA__*/null', () => payload);
  fs.writeFileSync(out, page);
  io.err(`wrote ${out} (${Math.floor(fs.statSync(out).size / 1024)} KB): ${rowsNow.length} statements + ${selfRows.length} about the view\n`);

  if (v.emit) {
    const head = `# The view's own resource and Statements. Apply them, and upload the page to\n# ${args.documentPath}, so the view is part of the graph it shows.\n`;
    const body = [resource, ...docs].map((d) => `---\n${dumpYaml(d)}`).join('');
    fs.writeFileSync(v.emit, head + body);
    io.err(`wrote ${v.emit}\n`);
  }
  return 0;
}

export async function runRender(argv, io, { env = process.env } = {}) {
  let parsed;
  try {
    parsed = parse(argv);
  } catch (e) {
    io.err(`${USAGE}render: error: ${e.message}\n`);
    return 2;
  }
  if (parsed.help) { io.out(HELP); return 0; }
  try {
    return await render(parsed.values, parsed.inputs, io, env);
  } catch (e) {
    io.err(`${e.message}\n`);
    return e.code === 2 ? 2 : 1;
  }
}
