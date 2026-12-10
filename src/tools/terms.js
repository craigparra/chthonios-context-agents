import fs from 'node:fs';
import { readYamlDocs } from './yaml.js';
import { openTarget, parseToolArgs } from './runtime.js';
import { keyToRef } from '../mcp/refs.js';
import { category } from '../mcp/catalogue.js';

const USAGE = `usage: terms [--base URL] [--profile NAME] [--refresh] search <word>... [--type class|property|individual] [--with FILE]... [--limit N]
       terms [--base URL] [--profile NAME] [--refresh] get <prefix:name> [--with FILE]...
       terms [--base URL] [--profile NAME] [--refresh] props <apiVersion> <Kind> [<group>]
`;
const SKIP_KINDS = ['Namespace', 'Statement', 'Ontology'];
const LIST_KEYS = ['domain', 'range', 'subClassOf', 'subPropertyOf', 'broader', 'inScheme'];

class Fail extends Error {
  constructor(message, code = 1) { super(message); this.code = code; }
}

// A literal, a list of literals or a reference, as plain text (terms.py: text()).
function text(v) {
  if (v === undefined || v === null) return '';
  if (Array.isArray(v)) return v.map(text).join(' | ');
  if (typeof v === 'object') {
    if ('value' in v) return String(v.value);
    if ('name' in v) return `${v.namespace ?? '?'}:${v.name}`;
    return JSON.stringify(v);
  }
  return String(v);
}

// The catalogue keeps references as keys (apiVersion/ns/Kind/name); terms.py prints ns:name, and only references (no literals).
function plain(v) {
  const r = keyToRef(v);
  return r ? `${r.namespace}:${r.name}` : null;
}

export function fromCatalogue(t) {
  const out = {
    ref: t.ref, curie: t.curie, label: t.label ?? '', altLabels: t.altLabels ?? [], comment: t.comment ?? '', definition: t.definition ?? '',
    types: (t.types ?? []).map(plain).filter(Boolean),
  };
  for (const k of LIST_KEYS) out[k] = (t[k] ?? []).map(plain).filter(Boolean);
  return out;
}

// A term from one of your own resources (--with; terms.py: from_file).
function fromFile(d, file) {
  const m = d.metadata;
  const spec = d.spec ?? {};
  const rdfs = spec.rdfs ?? {};
  const skos = spec.skos ?? {};
  const lst = (v) => (v ? (Array.isArray(v) ? v : [v]).map(text) : []);
  return {
    ref: { namespace: m.namespace, apiVersion: d.apiVersion, kind: d.kind, name: m.name },
    curie: `${m.namespace}:${m.name}`, label: text(rdfs.label) || text(skos.prefLabel),
    comment: text(rdfs.comment), definition: text(skos.definition),
    altLabels: lst(skos.altLabel), types: lst(spec.rdf?.type), domain: lst(rdfs.domain), range: lst(rdfs.range), subClassOf: lst(rdfs.subClassOf),
    subPropertyOf: lst(rdfs.subPropertyOf), broader: lst(skos.broader), inScheme: lst(skos.inScheme), file,
  };
}

function fileTerms(files) {
  const out = [];
  for (const f of files) {
    for (const d of readYamlDocs(f)) {
      if (d.metadata && !SKIP_KINDS.includes(d.kind)) out.push(fromFile(d, f));
    }
  }
  return out;
}

async function loadTerms(cache, withFiles) {
  const cat = await cache.getFresh();
  const out = [...Object.values(cat.terms).map(fromCatalogue), ...fileTerms(withFiles)];
  for (const t of out) {
    t.category = category(t.ref.kind);
    t.name = t.ref.name;
  }
  return out;
}

function show(t, full, out) {
  const r = t.ref;
  out(`${t.curie}  [${t.category}, kind ${r.kind}]\n`);
  out(`  ref: { namespace: ${r.namespace}, apiVersion: ${r.apiVersion}, kind: ${r.kind}, name: ${r.name} }\n`);
  if (t.label.trim()) out(`  label: ${t.label.trim()}\n`);
  for (const k of LIST_KEYS) if (t[k]?.length) out(`  ${k}: ${t[k].join(', ')}\n`);
  if (full && t.types?.length) out(`  rdf:type: ${t.types.join(', ')}\n`);
  const c = `${t.comment} ${t.definition}`.trim();
  if (c) out(`  comment: ${full ? c : c.slice(0, 220) + (c.length > 220 ? '...' : '')}\n`);
  if (full && t.file) out(`  file: ${t.file}\n`);
}

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

async function cmdSearch(cache, v, pos, io) {
  if (!pos.length) throw new Fail('search needs at least one word', 2);
  if (v.type && !['class', 'property', 'individual'].includes(v.type)) throw new Fail(`invalid --type: ${v.type}`, 2);
  const limit = Number.parseInt(v.limit, 10);
  const words = pos.map((w) => w.toLowerCase());
  const query = words.join(' ');
  const hits = [];
  for (const t of await loadTerms(cache, v.with)) {
    if (v.type && t.category !== v.type) continue;
    const fields = [t.name.toLowerCase(), [t.label, ...t.altLabels].join(' ').toLowerCase(), `${t.comment} ${t.definition}`.toLowerCase()];
    if (!words.every((w) => fields.some((f) => f.includes(w)))) continue;
    const score = words.reduce((s, w) => s + (fields[0].includes(w) ? 3 : fields[1].includes(w) ? 2 : 1), 0);
    hits.push({ score, t, exactAlias: t.altLabels.some((a) => a.toLowerCase() === query) });
  }
  hits.sort((a, b) => Number(b.exactAlias) - Number(a.exactAlias) || b.score - a.score || a.t.name.length - b.t.name.length || cmp(a.t.curie, b.t.curie));
  for (const h of hits.slice(0, limit)) show(h.t, false, io.out);
  io.err(`-- ${hits.length} match(es)${hits.length > limit ? `, showing ${limit}` : ''}\n`);
}

async function cmdGet(cache, v, pos, io) {
  if (pos.length !== 1) throw new Fail('get takes exactly one <prefix:name>', 2);
  const curie = pos[0];
  const i = curie.indexOf(':');
  const prefix = i < 0 ? curie : curie.slice(0, i);
  const name = i < 0 ? '' : curie.slice(i + 1);
  const found = (await loadTerms(cache, v.with)).filter((t) => t.curie.toLowerCase() === curie.toLowerCase()
    || (t.ref.namespace === prefix && t.name.toLowerCase() === name.toLowerCase()));
  if (!found.length) throw new Fail(`no term ${curie} is loaded. Search for an alternative, or propose a new term in your namespace.`);
  for (const t of found) show(t, true, io.out);
}

async function cmdProps(cache, v, pos, io) {
  if (pos.length < 2 || pos.length > 3) throw new Fail('props takes <apiVersion> <Kind> [<group>]', 2);
  const [api, kind, group] = pos;
  const k = await cache.kindSchema(api, kind);
  if (!k) throw new Fail(`no kind ${kind} in ${api}. A context Statement takes no spec groups: use subject/predicate/object/context.`);
  for (const g of Object.keys(k.groups).sort()) {
    if (group && g !== group) continue;
    const props = Object.keys(k.groups[g]).sort();
    if (props.length) io.out(`${g}: ${props.join(', ')}\n`);
  }
}

const COMMANDS = { search: cmdSearch, get: cmdGet, props: cmdProps };

export async function runTerms(argv, io) {
  let parsed;
  try {
    parsed = parseToolArgs(argv, {
      allowPositionals: true,
      options: { type: { type: 'string' }, with: { type: 'string', multiple: true, default: [] }, limit: { type: 'string', default: '12' } },
    });
  } catch (e) {
    io.err(`${e.message}\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  const [cmd, ...pos] = positionals;
  if (!COMMANDS[cmd]) {
    io.err(`${cmd ? `unknown subcommand: ${cmd}\n` : ''}${USAGE}`);
    return 2;
  }
  if (!Number.isInteger(Number(values.limit))) {
    io.err(`--limit is not an integer: ${values.limit}\n`);
    return 2;
  }
  try {
    const { cache } = openTarget({ base: values.base, profile: values.profile, warn: io.err });
    if (values.refresh) await cache.refresh();
    await COMMANDS[cmd](cache, values, pos, io);
    return 0;
  } catch (e) {
    io.err(`${e.message}\n`);
    return e.code === 2 ? 2 : 1;
  }
}
