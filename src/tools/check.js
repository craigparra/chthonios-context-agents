import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import Ajv2020 from 'ajv/dist/2020.js';
import { readYamlDocs } from './yaml.js';
import { openTarget, parseToolArgs } from './runtime.js';
import { fromCatalogue } from './terms.js';
import { account, ledgerFile } from '../ledger/ledger.js';
import { keyToRef } from '../mcp/refs.js';
import { isType, strings } from '../checks/snapshot.js';
import { labelFinder } from '../checks/write.js';

// Port of check.py: same checks, messages and exit codes.
// Validation uses ajv in place of jsonschema, so schema messages are worded as jsonschema words them where it matters.

const USAGE = 'usage: check [--source FILE]... [--claims DIR] [--ledger DIR [--complete] [--made-by TEXT]] [--base URL] [--profile NAME] [--offline] [--refresh] files...\n';
const CTX = 'context.chthonios.org/v1';
const CORE_STATUSES = new Set(['candidate', 'draft', 'accepted', 'published']);
const EVIDENCE = 'context.chthonios.org/evidence';
const CLAIM = 'context.chthonios.org/claim';
const SOURCE = 'context.chthonios.org/source'; // the key of the document part the claim comes from
const NAME_LIMIT = 128;
// Eval names a Statement's Assessment <statement>-assessment, which has the same limit.
const STATEMENT_LIMIT = NAME_LIMIT - '-assessment'.length;
const REF_KEYS = new Set(['namespace', 'apiVersion', 'kind', 'name']);
const TOP = new Set(['rdfs:Resource', 'owl:Thing']);
const LITERAL_TOPS = new Set(['rdfs:Literal', 'rdf:langString', 'rdf:PlainLiteral', 'rdf:HTML', 'rdf:XMLLiteral', 'rdf:JSON']);

class Fail extends Error {
  constructor(message, code = 1) { super(message); this.code = code; }
}

// ---- Python-flavoured helpers, so messages read as check.py's do ----

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Map);
const py = (v) => v ?? 'None'; // f"{None}"

// repr() of a parsed YAML value.
function pyRepr(v) {
  if (v === null || v === undefined) return 'None';
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string') {
    const q = v.includes("'") && !v.includes('"') ? '"' : "'";
    const body = v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t');
    return q + (q === "'" ? body.replace(/'/g, "\\'") : body) + q;
  }
  if (Array.isArray(v)) return `[${v.map(pyRepr).join(', ')}]`;
  const entries = v instanceof Map ? [...v] : Object.entries(v);
  return `{${entries.map(([k, x]) => `${pyRepr(k)}: ${pyRepr(x)}`).join(', ')}}`;
}

const chars = (s) => [...s];
const norm = (s) => String(s).replace(/\s+/g, ' ').trim().toLowerCase();

// ---- parsing of the typed literals (check.py: PARSERS) ----

function validDate(y, m, d) {
  const t = new Date(Date.UTC(y, m - 1, d));
  return y >= 1 && m >= 1 && m <= 12 && t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}
function parseDate(s) {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(s);
  if (!m || !validDate(+m[1], +m[2], +m[3])) throw new Error('bad date');
}
function parseDateTime(raw) {
  const s = raw.replace('Z', '+00:00');
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2})(?::(\d{2})(?::(\d{2})(?:[.,]\d{1,6})?)?)?(?:[+-](\d{2})(?::?(\d{2})(?::?(\d{2}))?)?)?)?$/.exec(s);
  if (!m || !validDate(+m[1], +m[2], +m[3])) throw new Error('bad dateTime');
  const [h, mi, se, oh, om] = [m[4], m[5], m[6], m[7], m[8]].map((x) => (x === undefined ? 0 : +x));
  if (h > 23 || mi > 59 || se > 59 || oh > 23 || om > 59) throw new Error('bad dateTime');
}
const INT = /^\s*[+-]?\d+(?:_\d+)*\s*$/;
const FLOAT = /^\s*(?:[+-]?(?:(?:\d+(?:_\d+)*(?:\.(?:\d+(?:_\d+)*)?)?|\.\d+(?:_\d+)*)(?:e[+-]?\d+(?:_\d+)*)?|inf(?:inity)?|nan))\s*$/i;
const PARSERS = {
  'xsd:date': (v) => parseDate(String(v)),
  'xsd:dateTime': (v) => parseDateTime(String(v)),
  'xsd:gYear': (v) => { if (!/^-?\d{4}$/.test(String(v))) throw new Error('bad gYear'); },
  'xsd:gYearMonth': (v) => {
    const m = /^(\d{4})-?(\d{2})$/.exec(String(v));
    if (!m || !validDate(+m[1], +m[2], 1)) throw new Error('bad gYearMonth');
  },
  'xsd:integer': (v) => { if (!(typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && INT.test(v)))) throw new Error('bad integer'); },
  'xsd:decimal': (v) => { if (!(typeof v === 'number' || (typeof v === 'string' && FLOAT.test(v)))) throw new Error('bad decimal'); },
};

// ---- references ----

export function isRef(v) {
  return isObj(v) && 'kind' in v && 'name' in v && Object.keys(v).every((k) => REF_KEYS.has(k));
}

export function* refsIn(v, p = '') {
  if (isRef(v)) yield [p, v];
  else if (isObj(v)) for (const [k, x] of Object.entries(v)) yield* refsIn(x, p ? `${p}.${k}` : k);
  else if (Array.isArray(v)) for (let i = 0; i < v.length; i++) yield* refsIn(v[i], `${p}[${i}]`);
}

const key = (ns, kind, name) => `${ns || ''}\0${kind}\0${String(name).toLowerCase()}`;
const rkey = (r) => key(r.namespace, r.kind, r.name);
const curieOf = (r) => (isRef(r) ? `${py(r.namespace)}:${r.name}` : null);

// Class CURIEs from a reference, a CURIE string, a list, or an embedded owl:unionOf.
function classesIn(v) {
  if (Array.isArray(v)) return v.flatMap(classesIn);
  if (isRef(v)) return [curieOf(v)];
  if (typeof v === 'string' && /^[a-z][\w-]*:[\w.-]+$/.test(v)) return [v];
  if (isObj(v)) {
    const union = v.owl?.unionOf?.['@list'];
    if (union) return classesIn(union);
  }
  return [];
}

export function literalProblem(obj) {
  if (!(isObj(obj) && 'value' in obj && obj.datatype)) return null;
  const dt = isRef(obj.datatype) ? curieOf(obj.datatype) : obj.datatype;
  const parse = PARSERS[dt];
  if (!parse) return null;
  try {
    parse(obj.value);
  } catch {
    return `literal ${pyRepr(obj.value)} isn't a valid ${dt}`;
  }
  return null;
}

// ---- the ontology ----

const setOf = (m, k) => { if (!m.has(k)) m.set(k, new Set()); return m.get(k); };
const addAll = (s, xs) => { for (const x of xs) s.add(x); };

export class Ontology {
  constructor(terms, extraDocs, statements) {
    this.supers = new Map();
    this.props = new Map();
    this.types = new Map();
    this.datatypes = new Set();
    for (const t of terms) { // the catalogue's terms (terms.js fromCatalogue): CURIE lists already
      const c = t.curie;
      const kind = t.ref.kind;
      if (kind === 'Class' || kind === 'Datatype') {
        addAll(setOf(this.supers, c), t.subClassOf);
        if (kind === 'Datatype') this.datatypes.add(c);
      }
      if (kind.includes('Property')) this.props.set(c.toLowerCase(), { domain: t.domain, range: t.range, super: t.subPropertyOf });
      addAll(setOf(this.types, c.toLowerCase()), t.types);
    }
    for (const d of extraDocs) {
      const m = d.metadata ?? {};
      const spec = d.spec ?? {};
      if (!('name' in m)) continue;
      const c = `${py(m.namespace)}:${m.name}`;
      const rdfs = spec.rdfs ?? {};
      if (d.kind === 'Class' || d.kind === 'Datatype') {
        addAll(setOf(this.supers, c), classesIn(rdfs.subClassOf));
        if (d.kind === 'Datatype') this.datatypes.add(c);
      }
      if (d.kind.includes('Property')) {
        this.props.set(c.toLowerCase(), { domain: classesIn(rdfs.domain), range: classesIn(rdfs.range), super: classesIn(rdfs.subPropertyOf) });
      }
      addAll(setOf(this.types, c.toLowerCase()), classesIn(spec.rdf?.type));
    }
    for (const s of statements) { // rdf:type Statements count as types too
      const p = s.spec?.predicate;
      const subj = s.spec?.subject;
      if (isRef(p) && p.namespace === 'rdf' && p.name === 'type' && isRef(subj)) {
        addAll(setOf(this.types, curieOf(subj).toLowerCase()), classesIn(s.spec.object));
      }
    }
  }

  ancestors(c) {
    const seen = new Set();
    const todo = [c];
    while (todo.length) {
      const x = todo.pop();
      if (x && !seen.has(x)) {
        seen.add(x);
        todo.push(...(this.supers.get(x) ?? []));
      }
    }
    return new Set([...seen, ...TOP]);
  }

  classesOf(r) {
    const group = (r.apiVersion ?? '').split('.')[0];
    const own = new Set(group && group !== 'iac' && group !== 'context' ? [`${group}:${r.kind}`] : []);
    addAll(own, this.types.get(curieOf(r).toLowerCase()) ?? []);
    if (!own.size) return null;
    const out = new Set();
    for (const c of own) addAll(out, this.ancestors(c));
    return out;
  }

  nearest(p, which) {
    const todo = [p];
    const seen = new Set();
    while (todo.length) {
      const q = todo.shift();
      if (!q || seen.has(q.toLowerCase()) || !this.props.has(q.toLowerCase())) continue;
      seen.add(q.toLowerCase());
      const t = this.props.get(q.toLowerCase());
      if (t[which].length) return t[which];
      todo.push(...t.super);
    }
    return [];
  }

  isLiteralClass(c) {
    const a = this.ancestors(c);
    return this.datatypes.has(c) || c.startsWith('xsd:') || [...a].some((x) => LITERAL_TOPS.has(x) || this.datatypes.has(x));
  }

  check(s) {
    const p = curieOf(s.predicate);
    if (!p || !this.props.has(p.toLowerCase())) return [];
    const out = [];
    const dom = this.nearest(p, 'domain').filter((c) => !TOP.has(c));
    const subj = this.classesOf(s.subject);
    if (dom.length && subj !== null && !dom.some((c) => subj.has(c))) {
      const ts = this.types.get(curieOf(s.subject).toLowerCase());
      out.push(`domain: ${p} expects ${dom.join(' or ')}; subject ${curieOf(s.subject)} is a ${s.subject.kind}${ts?.size ? ` (${[...ts].sort().join(', ')})` : ''}`);
    }
    const rng = this.nearest(p, 'range').filter((c) => !TOP.has(c));
    const obj = s.object;
    if (!rng.length) return out;
    const literalRange = rng.every((c) => this.isLiteralClass(c));
    if (isRef(obj)) {
      const oc = this.classesOf(obj);
      if (literalRange) out.push(`range: ${p} takes a literal (${rng.join(', ')}); object is a reference`);
      else if (oc !== null && !rng.some((c) => oc.has(c))) out.push(`range: ${p} expects ${rng.join(' or ')}; object ${curieOf(obj)} is a ${obj.kind}`);
    } else if (['string', 'number', 'boolean'].includes(typeof obj) || (isObj(obj) && 'value' in obj)) {
      if (!rng.some((c) => this.isLiteralClass(c))) out.push(`range: ${p} expects a resource (${rng.join(' or ')}); object is a literal`);
      const xsd = rng.filter((c) => c.startsWith('xsd:'));
      let dt = isObj(obj) ? obj.datatype : null;
      dt = isRef(dt) ? curieOf(dt) : dt;
      if (xsd.length === 1 && dt && dt !== xsd[0] && xsd[0] !== 'xsd:string') out.push(`datatype: ${p} takes ${xsd[0]}; object is ${dt}`);
    }
    return out;
  }
}

// ---- schemas ----

// Wording of jsonschema's messages for the cases a corpus author meets.
function schemaMessage(e) {
  const p = e.params ?? {};
  switch (e.keyword) {
    case 'additionalProperties': return `Additional properties are not allowed (${p.additionalProperty.map(pyRepr).join(', ')} ${p.additionalProperty.length > 1 ? 'were' : 'was'} unexpected)`;
    case 'required': return `${pyRepr(p.missingProperty)} is a required property`;
    case 'const': return `${pyRepr(p.allowedValue)} was expected`;
    case 'enum': return `${pyRepr(e.data)} is not one of ${pyRepr(p.allowedValues)}`;
    case 'maxLength': case 'maxItems': return `${pyRepr(e.data)} is too long`;
    case 'minLength': case 'minItems': return `${pyRepr(e.data)} is too short`;
    case 'pattern': return `${pyRepr(e.data)} does not match ${pyRepr(p.pattern)}`;
    case 'minimum': return `${pyRepr(e.data)} is less than the minimum of ${p.limit}`;
    case 'maximum': return `${pyRepr(e.data)} is greater than the maximum of ${p.limit}`;
    case 'anyOf': return `${pyRepr(e.data)} is not valid under any of the given schemas`;
    case 'oneOf': return p.passingSchemas ? (e.message ?? 'oneOf') : `${pyRepr(e.data)} is not valid under any of the given schemas`;
    case 'type': return `${pyRepr(e.data)} is not of type ${(Array.isArray(p.type) ? p.type : String(p.type).split(',')).map(pyRepr).join(', ')}`;
    default: return e.message ?? e.keyword;
  }
}

const segments = (e) => e.instancePath.split('/').slice(1).map((x) => x.replace(/~1/g, '/').replace(/~0/g, '~'));
function cmpPath(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] === b[i]) continue;
    const [x, y] = [Number(a[i]), Number(b[i])];
    if (/^\d+$/.test(a[i]) && /^\d+$/.test(b[i])) return x - y;
    return a[i] < b[i] ? -1 : 1;
  }
  return a.length - b.length;
}

// A validator per kind, from the service's CustomResourceDefinitions and value schemas (ResourceSchemas): every
// schema is added by its $id, as check.py's referencing.Registry does.
function buildValidators({ crds, schemas }) {
  const ajv = new Ajv2020({ strict: false, allErrors: true, verbose: true, validateFormats: false, validateSchema: false });
  const byKind = new Map();
  const ids = new Set();
  const add = (s) => { if (s.$id && !ids.has(s.$id)) { ids.add(s.$id); ajv.addSchema(s); } };
  for (const d of schemas) if (d?.spec?.schema && typeof d.spec.schema === 'object') add(d.spec.schema);
  for (const d of crds) {
    const s = d?.spec?.schema?.schema;
    if (!s) continue;
    add(s);
    byKind.set(`${d.spec.apiVersion}\0${d.spec.kind}`, s);
  }
  const compiled = new Map();
  return (apiVersion, kind) => {
    const k = `${apiVersion}\0${kind}`;
    if (!byKind.has(k)) return null;
    if (!compiled.has(k)) {
      const s = byKind.get(k);
      compiled.set(k, s.$id ? ajv.getSchema(s.$id) : ajv.compile(s));
    }
    return compiled.get(k);
  };
}

function schemaErrors(validate, d) {
  if (validate(d)) return [];
  let list = [...validate.errors];
  // an anyOf/oneOf is one error: the per-branch errors under it go
  const combinators = list.filter((e) => e.keyword === 'anyOf' || e.keyword === 'oneOf').map((e) => e.schemaPath);
  list = list.filter((e) => !combinators.some((c) => e.schemaPath.startsWith(`${c}/`)));
  // several additionalProperties at one place are one error
  const extras = new Map();
  list = list.filter((e) => {
    if (e.keyword !== 'additionalProperties') return true;
    const k = `${e.instancePath}\0${e.schemaPath}`;
    if (extras.has(k)) { extras.get(k).params.additionalProperty.push(e.params.additionalProperty); return false; }
    e.params = { additionalProperty: [e.params.additionalProperty] };
    extras.set(k, e);
    return true;
  });
  const errs = list.map((e) => ({ e, path: segments(e) }));
  errs.sort((a, b) => cmpPath(a.path, b.path));
  return errs.slice(0, 2).map(({ e, path: p }) => `schema: ${schemaMessage(e).slice(0, 160)} at ${p.join('/')}`);
}

// ---- the files ----

function docs(file) {
  return readYamlDocs(file);
}

// The resource a reference names, or null when the Chthonios server gives none.
async function onServer(client, r) {
  const ns = r.namespace;
  const p = ns ? `/namespaces/${ns}/${r.kind}/${r.name}` : `/kinds/${r.kind}/${r.name}`;
  try {
    return await client.get(p, r.apiVersion ? { apiVersion: r.apiVersion } : {});
  } catch {
    return null;
  }
}

const bump = (m, k) => m.set(k, (m.get(k) ?? 0) + 1);
const push = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
const countsRepr = (m) => (m.size ? pyRepr(m) : '-');

async function check(values, files, io) {
  const { cache, client, profile } = openTarget({ base: values.base, profile: values.profile, warn: io.err });
  let cat;
  let schemaSet;
  if (values.offline) {
    cat = cache.peek();
    schemaSet = cat && await cache.schemas({ offline: true });
    if (!cat || !schemaSet) throw new Fail(`--offline needs a cached catalogue for ${profile.baseUrl}: run once without --offline`);
  } else {
    if (values.refresh) await cache.refresh();
    cat = await cache.getFresh();
    schemaSet = await cache.schemas();
  }
  const terms = Object.values(cat.terms).map(fromCatalogue);

  const errors = [];
  const warnings = [];
  const mine = files.flatMap((p) => docs(p).map((d) => [p, d]));
  const known = new Map(terms.map((t) => [key(t.ref.namespace, t.ref.kind, t.ref.name), t.ref.apiVersion]));
  const seenNames = new Map();
  for (const [, d] of mine) {
    const m = d.metadata ?? {};
    const k = key(m.namespace, d.kind, m.name);
    if (seenNames.has(k) && seenNames.get(k) !== m.name) {
      errors.push(`${d.kind} ${py(m.namespace)}/${m.name}: differs only in case from ${seenNames.get(k)} (the service merges them)`);
    } else if (seenNames.has(k)) {
      errors.push(`${d.kind} ${py(m.namespace)}/${m.name}: defined twice`);
    }
    seenNames.set(k, m.name);
    if (chars(m.name).length > NAME_LIMIT) errors.push(`${d.kind} ${py(m.namespace)}/${chars(m.name).slice(0, 40).join('')}...: name is ${chars(m.name).length} characters (max ${NAME_LIMIT})`);
    known.set(k, d.apiVersion);
  }
  const source = values.source.length ? norm(values.source.map((s) => fs.readFileSync(s, 'utf8')).join(' ')) : null;

  // 1. schemas
  const validatorFor = buildValidators(schemaSet);
  const nameOf = (d) => `${d.kind} ${py(d.metadata.namespace)}/${d.metadata.name}`;
  for (const [, d] of mine) {
    let v;
    try {
      v = validatorFor(d.apiVersion, d.kind);
    } catch (e) {
      errors.push(`${nameOf(d)}: schema: cannot compile the kind's schema: ${e.message.slice(0, 160)}`);
      continue;
    }
    if (v === null) {
      if (d.kind !== 'Namespace') errors.push(`${nameOf(d)}: no kind ${d.kind} in ${d.apiVersion}`);
      continue;
    }
    for (const e of schemaErrors(v, d)) errors.push(`${nameOf(d)}: ${e}`);
  }

  // 2. references
  const looked = new Map();
  const resolves = async (r) => {
    const ck = `${rkey(r)}\0${r.apiVersion ?? ''}`;
    if (!looked.has(ck)) looked.set(ck, await onServer(client, r));
    return looked.get(ck);
  };
  for (const [, d] of mine) {
    const name = nameOf(d);
    for (const [p, r] of refsIn(d.spec ?? {})) {
      if (!r.apiVersion) errors.push(`${name}: ${p} has no apiVersion: ${pyRepr(r)}`);
      const k = rkey(r);
      if (known.has(k)) {
        if (r.apiVersion && known.get(k) !== r.apiVersion) errors.push(`${name}: ${p} ${pyRepr(r)} is ${known.get(k)}, not ${r.apiVersion}`);
        continue;
      }
      if (values.offline) {
        errors.push(`${name}: ${p} unresolved (offline): ${pyRepr(r)}`);
        continue;
      }
      if (!await resolves(r)) errors.push(`${name}: ${p} resolves to nothing: ${pyRepr(r)}`);
    }
  }

  // 3. statement rules
  const stmts = new Map(mine.filter(([, d]) => d.apiVersion === CTX && d.kind === 'Statement').map(([, d]) => [d.metadata.name.toLowerCase(), d]));
  const onto = new Ontology(terms, mine.map(([, d]) => d), [...stmts.values()]);

  const concepts = new Map(mine.filter(([, d]) => d.kind === 'Concept')
    .map(([, d]) => [curieOf({ namespace: d.metadata.namespace, kind: 'Concept', name: d.metadata.name }).toLowerCase(), d]));
  // the service's concepts (such as eval's gates): statuses whose broader chain may reach the core lifecycle
  for (const t of terms) {
    if (t.ref.kind === 'Concept' && t.broader.length && !concepts.has(t.curie.toLowerCase())) {
      const asRef = (c) => ({ namespace: c.split(':', 1)[0], kind: 'Concept', name: c.slice(c.indexOf(':') + 1) });
      concepts.set(t.curie.toLowerCase(), { spec: { skos: { broader: t.broader.map(asRef) } } });
    }
  }

  const isCoreStatus = (c, depth = 0) => {
    if (c.namespace === 'context' && CORE_STATUSES.has(c.name)) return true;
    const d = concepts.get(curieOf(c).toLowerCase());
    const broader = d?.spec?.skos?.broader;
    return depth < 10 && (Array.isArray(broader) ? broader : [broader]).some((b) => isRef(b) && isCoreStatus(b, depth + 1));
  };
  const isStatus = (s) => {
    const pr = s.predicate;
    return isRef(pr) && pr.namespace === 'context' && pr.kind === 'ObjectProperty' && pr.name === 'status';
  };
  const isEvalLink = (s) => { // evidence links (eval mode): process Statements, not claims of the corpus
    const pr = s.predicate;
    return isRef(pr) && pr.namespace === 'eval' && ['supports', 'refutes'].includes(pr.name);
  };

  const statusOf = new Map();
  for (const [n, d] of stmts) {
    const s = d.spec ?? {};
    const label = `Statement ${py(d.metadata.namespace)}/${d.metadata.name}`;
    if (!isStatus(s)) continue;
    const subj = s.subject || {};
    const obj = s.object;
    if (!(isRef(obj) && obj.apiVersion === 'skos.chthonios.org/v1' && obj.kind === 'Concept')) {
      errors.push(`${label}: status object ${pyRepr(obj)} isn't a skos Concept reference`);
    } else if (!isCoreStatus(obj)) {
      warnings.push(`${label}: status ${curieOf(obj)} isn't a core status, and has no skos:broader chain to one in the given files`);
    }
    if (subj.kind !== 'Statement') {
      errors.push(`${label}: a status Statement's subject must be a Statement`);
      continue;
    }
    const target = stmts.get(subj.name.toLowerCase());
    push(statusOf, subj.name.toLowerCase(), isObj(obj) ? obj.name : obj);
    if (n !== `${subj.name.toLowerCase()}-status`) errors.push(`${label}: should be named ${subj.name}-status`);
    if (target && !isDeepStrictEqual(target.spec?.context ?? null, s.context ?? null)) errors.push(`${label}: not in the same graph as ${subj.name}`);
  }

  const counts = new Map();
  const graphs = new Map();
  const claimIds = new Map();
  let unbounded = 0;
  let links = 0;
  const oddLinks = [];
  let unplaced = 0;
  for (const [n, d] of stmts) {
    const s = d.spec ?? {};
    const m = d.metadata;
    const label = `Statement ${py(m.namespace)}/${m.name}`;
    if (!s.context) errors.push(`${label}: no spec.context (every corpus Statement is bounded by a named graph)`);
    else bump(graphs, isObj(s.context) ? s.context.name : s.context);
    if (isStatus(s)) continue;
    if (isEvalLink(s)) {
      links++;
      // A name that says what it links can't be another link's. Any other might be, so see what the Chthonios server has.
      const stem = `${s.subject?.name}-${s.predicate.name}-`.toLowerCase();
      const name = m.name.toLowerCase();
      if (name === `${stem}${s.object?.name}`.toLowerCase()) continue;
      if (!name.startsWith(stem) || !/^[1-9]\d*$/.test(name.slice(stem.length))) oddLinks.push(m.name);
      const stored = values.offline ? null : (await onServer(client, { namespace: m.namespace, apiVersion: CTX, kind: 'Statement', name: m.name }))?.spec;
      if (stored && !['subject', 'predicate', 'object'].every((k) => isRef(stored[k]) && isRef(s[k]) && rkey(stored[k]) === rkey(s[k]))) {
        errors.push(`${label}: this name is another link's on the Chthonios server, to ${isRef(stored.object) ? curieOf(stored.object) : pyRepr(stored.object)}`);
      }
      continue;
    }
    const size = chars(m.name).length;
    if (size > STATEMENT_LIMIT && size <= NAME_LIMIT) errors.push(`Statement ${py(m.namespace)}/${chars(m.name).slice(0, 40).join('')}...: name is ${size} characters (max ${STATEMENT_LIMIT}, because eval adds "-assessment")`);
    const st = statusOf.get(n) ?? [];
    if (st.length !== 1) errors.push(`${label}: ${st.length} status Statements (needs exactly one, named ${m.name}-status)`);
    else bump(counts, st[0]);
    const ann = m.annotations ?? {};
    const ev = ann[EVIDENCE];
    if (!ev) errors.push(`${label}: no ${EVIDENCE} annotation`);
    else if (source !== null && !source.includes(norm(ev))) errors.push(`${label}: evidence isn't verbatim in the source: ${pyRepr(chars(String(ev)).slice(0, 100).join(''))}`);
    if (!ann[CLAIM]) errors.push(`${label}: no ${CLAIM} annotation`);
    else push(claimIds, ann[CLAIM], m.name);
    if (!ann[SOURCE]) unplaced++;
    else {
      const part = keyToRef(ann[SOURCE]);
      if (!part) errors.push(`${label}: ${SOURCE} isn't a full key (apiVersion/namespace/kind/name): ${pyRepr(ann[SOURCE])}`);
      else if (known.has(rkey(part)) ? known.get(rkey(part)) !== part.apiVersion : values.offline || !await resolves(part)) {
        errors.push(`${label}: ${SOURCE} resolves to nothing${values.offline ? ' (offline)' : ''}: ${ann[SOURCE]}`);
      }
    }
    if (isRef(s.subject)) errors.push(...onto.check(s).map((problem) => `${label}: ${problem}`));
    const pred = s.predicate;
    const obj = s.object;
    if (typeof pred === 'string') {
      unbounded++;
      warnings.push(`${label}: free-text predicate ${pyRepr(pred)}`);
    }
    const lp = literalProblem(obj);
    if (lp) errors.push(`${label}: ${lp}`);
    const lit = typeof obj === 'string' ? obj : isObj(obj) && 'value' in obj ? obj.value : null;
    if (typeof lit === 'string' && chars(lit).length > 160) warnings.push(`${label}: ${chars(lit).length}-character literal object; model it rather than store the sentence`);
    if (isRef(obj) && isRef(s.subject) && rkey(obj) === rkey(s.subject)) warnings.push(`${label}: subject and object are the same resource`);
  }

  if (oddLinks.length) warnings.push(`${oddLinks.length} evidence ${oddLinks.length === 1 ? 'link is' : 'links are'} named neither <evidence>-supports-<target> nor <evidence>-supports-<n> (such as ${oddLinks[0]})`);
  if (unplaced) warnings.push(`${unplaced} ${unplaced === 1 ? 'Statement has' : 'Statements have'} no ${SOURCE} annotation, so nothing says which part of the document ${unplaced === 1 ? 'it comes' : 'they come'} from`);

  // One graph holds what the corpus asserts. Only reported claims need a graph of their own, attributed to the speaker.
  const speakers = new Set(mine.filter(([, d]) => d.kind === 'Entity' && d.spec?.prov?.wasAttributedTo).map(([, d]) => d.metadata.name.toLowerCase()));
  for (const { spec: s = {} } of stmts.values()) {
    if (isRef(s.subject) && ['wasAttributedTo', 'creator'].includes(s.predicate?.name)) speakers.add(s.subject.name.toLowerCase());
  }
  const own = [...graphs.keys()].filter((g) => !speakers.has(String(g).toLowerCase())).sort();
  if (own.length > 1) warnings.push(`the corpus's own claims are in ${own.length} graphs (${own.slice(0, 5).join(', ')}${own.length > 5 ? ', ...' : ''}): use one, and another only for the views of someone, attributed to them`);

  // 4. claims
  // A negated claim is an owl:NegativePropertyAssertion, so it must not also assert what it denies.
  const same = (a, b) => (isRef(a) && isRef(b) ? rkey(a).toLowerCase() === rkey(b).toLowerCase() : isDeepStrictEqual(a?.value ?? a, b?.value ?? b));
  const negation = (cid, c) => {
    const owned = c.statements.map((n) => stmts.get(n.toLowerCase())).filter(Boolean);
    const nodes = new Map();
    for (const { spec = {} } of owned) {
      const p = spec.predicate;
      const part = isRef(p) && p.namespace === 'owl' && { sourceIndividual: 'subject', assertionProperty: 'predicate', targetIndividual: 'object', targetValue: 'object' }[p.name];
      if (part && isRef(spec.subject)) nodes.set(rkey(spec.subject), { ...nodes.get(rkey(spec.subject)), [part]: spec.object });
    }
    const denied = [...nodes.values()].filter((d) => d.subject !== undefined && d.predicate !== undefined && d.object !== undefined);
    if (!denied.length) warnings.push(`claim ${cid} is negated, but no owl:NegativePropertyAssertion gives its source, property and target`);
    for (const { metadata, spec = {} } of owned) {
      if (denied.some((d) => ['subject', 'predicate', 'object'].every((k) => same(d[k], spec[k])))) errors.push(`claim ${cid} is negated, but Statement ${metadata.name} asserts what it denies`);
    }
  };
  const claimStatus = new Map();
  const claimFiles = [];
  if (values.claims) {
    const claims = new Map();
    let names = [];
    try { names = fs.readdirSync(values.claims).filter((f) => f.endsWith('.yaml') && !f.startsWith('.')).sort(); } catch { /* none */ }
    for (const f of names) {
      const ds = docs(path.join(values.claims, f));
      claimFiles.push({ file: path.join(values.claims, f), doc: ds[0] });
      const placed = new Set();
      for (const c of (ds.length ? ds[0].claims : null) ?? []) {
        claims.set(c.id, c);
        for (const n of c.statements ?? []) {
          const part = stmts.get(n.toLowerCase())?.metadata.annotations?.[SOURCE];
          if (part) placed.add(part);
        }
      }
      if (placed.size > 1) errors.push(`${f}: one segment, but its Statements name ${placed.size} document parts: ${[...placed].sort().join(', ')}`);
    }
    for (const [cid, ns] of claimIds) {
      if (!claims.has(cid)) errors.push(`claim ${py(cid)} (on ${ns[0]}) isn't in ${values.claims}`);
    }
    for (const [cid, c] of claims) {
      bump(claimStatus, c.status ?? null);
      for (const sn of c.statements ?? []) {
        if (!stmts.has(sn.toLowerCase())) errors.push(`claim ${cid} lists Statement ${sn}, which doesn't exist`);
      }
      if ((c.status === 'draft' || c.status === 'accepted') && !(c.statements ?? []).length) { // merged/deferred/skipped have none
        warnings.push(`claim ${cid} is ${c.status} but has no Statements`);
      }
      if (c.modality === 'negated' && (c.statements ?? []).length) negation(cid, c);
    }
  }

  // The subjects a judge would see as "Concept 1", because no rdfs:label of theirs stands in the source. A relation node
  // is told by its parts instead: it needs none in a claim that gives two or more of them. Nor can a Statement or a graph
  // be named so.
  const unnamed = (ledgers) => {
    const inSource = new Map(ledgers.map((l) => {
      const file = values.source.find((f) => path.basename(f) === l.source.name);
      const points = Array.from(new TextDecoder('utf-8', { ignoreBOM: true }).decode(fs.readFileSync(file)));
      return [l.source.name, labelFinder(l.units.map((u) => points.slice(...u.range).join('')))];
    }));
    const docOf = new Map(mine.map(([, d]) => [key(d.metadata?.namespace, d.kind, d.metadata?.name), d]));
    const isGraph = new Set([...stmts.values()].map((d) => d.spec?.context).filter(isRef).map(rkey));
    const found = new Map();
    for (const { doc } of claimFiles) {
      const source = doc?.source ? path.basename(String(doc.source)) : ledgers[0]?.source.name;
      for (const c of doc?.claims ?? []) {
        const own = (claimIds.get(c.id) ?? []).map((n) => stmts.get(n.toLowerCase()).spec).filter((s) => isRef(s?.subject));
        const onlyTypes = own.every((s) => isRef(s.predicate) && isType(s.predicate));
        const listed = new Set((c.entities ?? []).map((n) => String(n).toLowerCase()));
        for (const { subject } of own) {
          const k = rkey(subject);
          if (subject.kind === 'Statement' || isGraph.has(k)) continue;
          const parts = own.filter((s) => rkey(s.subject) === k && !(isRef(s.predicate) && isType(s.predicate))).length;
          if (parts > 1 && subject.kind !== 'Concept' && !listed.has(subject.name.toLowerCase())) continue;
          const at = docOf.get(k) ?? looked.get(`${k}\0${subject.apiVersion ?? ''}`);
          if (!at) continue;
          const labels = strings(at.spec?.rdfs?.label);
          if (labels.some((l) => inSource.get(source)?.(l))) continue;
          const why = labels.length ? `its rdfs.label ${labels.map(pyRepr).join(', ')} isn't word for word in one unit of ${source}` : 'it has no rdfs.label';
          const entry = found.get(`${k}\0${source}`) ?? { name: curieOf(subject), why, claims: new Set() };
          found.set(`${k}\0${source}`, entry);
          entry.claims.add(onlyTypes ? `${c.id} (only types, so seen only in its unit)` : c.id);
        }
      }
    }
    for (const { name, why, claims } of found.values()) {
      const ids = [...claims];
      warnings.push(`a judge sees ${name} without its name in claim${ids.length > 1 ? 's' : ''} ${ids.slice(0, 5).join(', ')}${ids.length > 5 ? ', ...' : ''}: ${why}`);
    }
  };

  // 5. the ledger: every unit of the source is accounted for
  let ledger = [];
  if (values.ledger) {
    const r = account({ sources: values.source.map((f) => ({ name: f, bytes: fs.readFileSync(f) })), claimFiles, complete: values.complete, madeBy: values['made-by'] });
    errors.push(...r.errors);
    warnings.push(...r.warnings);
    unnamed(r.ledgers);
    ledger = r.summary;
    fs.mkdirSync(values.ledger, { recursive: true });
    for (const l of r.ledgers) fs.writeFileSync(path.join(values.ledger, ledgerFile(l)), `${JSON.stringify(l, null, 1)}\n`);
  } else if (values.source.length && values.claims) {
    warnings.push('the source is not accounted for: pass --ledger DIR to find text that no claim covers');
  }

  for (const w of warnings) io.out(`WARN  ${w}\n`);
  for (const e of errors) io.out(`ERROR ${e}\n`);
  const asserted = [...counts.values()].reduce((a, b) => a + b, 0);
  io.out(`\n${mine.length} documents, ${stmts.size} Statements (${asserted} asserted, ${stmts.size - asserted - links} status, ${links} evidence links)\n`);
  io.out(`by status: ${countsRepr(counts)} | unbounded predicates: ${unbounded}\n`);
  io.out(`by graph: ${countsRepr(graphs)}\n`);
  if (values.claims) io.out(`claims by status: ${countsRepr(claimStatus)}\n`);
  for (const l of ledger) io.out(`${l}\n`);
  io.out(`${errors.length} error(s), ${warnings.length} warning(s)\n`);
  return errors.length ? 1 : 0;
}

export async function runCheck(argv, io) {
  let parsed;
  try {
    parsed = parseToolArgs(argv, {
      allowPositionals: true,
      options: { source: { type: 'string', multiple: true, default: [] }, claims: { type: 'string' }, ledger: { type: 'string' }, complete: { type: 'boolean', default: false }, 'made-by': { type: 'string' }, offline: { type: 'boolean', default: false } },
    });
    if (!parsed.positionals.length) throw new Error('the following arguments are required: files');
    if (parsed.values.ledger && !(parsed.values.source.length && parsed.values.claims)) throw new Error('--ledger needs --source and --claims');
    if (parsed.values.complete && !parsed.values.ledger) throw new Error('--complete needs --ledger');
    if (parsed.values['made-by'] !== undefined && !parsed.values.ledger) throw new Error('--made-by needs --ledger');
    if (parsed.values['made-by']?.trim() === '') throw new Error('--made-by is blank: give the model and the skill version');
  } catch (e) {
    io.err(`${USAGE}check: error: ${e.message}\n`);
    return 2;
  }
  try {
    return await check(parsed.values, parsed.positionals, io);
  } catch (e) {
    io.err(`${e.message}\n`);
    return e.code === 2 ? 2 : 1;
  }
}
