import { isRef, refToKey, keyToRef, refCurie, compactTerm } from './refs.js';

const lc = (s) => String(s ?? '').toLowerCase();
const SKIP_KINDS = new Set(['statement', 'namespace']);

// predicate (ns:name) -> Term field. Matched on namespace and name; the predicate's Kind varies.
const LIST_FIELDS = {
  'rdf:type': 'types', 'rdfs:domain': 'domain', 'rdfs:range': 'range', 'rdfs:subclassof': 'subClassOf',
  'rdfs:subpropertyof': 'subPropertyOf', 'owl:inverseof': 'inverseOf', 'skos:broader': 'broader', 'skos:inscheme': 'inScheme',
};
const TEXT_FIELDS = {
  'rdfs:label': ['label', 2], 'skos:preflabel': ['label', 1], 'rdfs:comment': ['comment', 1], 'skos:definition': ['definition', 0],
};

export function category(kind) {
  if (kind === 'Class' || kind === 'Datatype') return 'class';
  return String(kind).includes('Property') ? 'property' : 'individual';
}

function textOf(o) {
  if (o !== null && typeof o === 'object' && 'value' in o) return { text: String(o.value), lang: o.language ?? '' };
  if (typeof o === 'string') return { text: o, lang: '' };
  return null;
}

function termValue(o) { return isRef(o) ? refToKey(o) : compactTerm(o); }

const CURIE_ANNOTATION = 'rdf.chthonios.org/curie';
const RESOURCE_FIELDS = [
  ['rdfs', 'label', 'label'], ['skos', 'prefLabel', 'label'], ['rdfs', 'comment', 'comment'], ['skos', 'definition', 'definition'],
  ['rdfs', 'domain', 'domain'], ['rdfs', 'range', 'range'], ['rdfs', 'subClassOf', 'subClassOf'],
  ['rdfs', 'subPropertyOf', 'subPropertyOf'], ['skos', 'broader', 'broader'], ['skos', 'inScheme', 'inScheme'],
];

function newTerm(ref, annotations) {
  const key = refToKey(ref);
  return {
    key, ref, curie: refCurie(ref, annotations), category: category(ref.kind), types: [], label: '', altLabels: [], comment: '', definition: '',
    domain: [], range: [], subClassOf: [], subPropertyOf: [], inverseOf: [], broader: [], inScheme: [], deprecated: false,
  };
}

function bestText(v) {
  const xs = (Array.isArray(v) ? v : [v]).map(textOf).filter(Boolean);
  const pick = xs.find((x) => x.lang === 'en') ?? xs.find((x) => x.lang === '') ?? xs[0];
  return pick ? pick.text : '';
}

export function buildCatalogue(statements, { baseUrl, builtAt, resources = [] } = {}) {
  const terms = {};
  const rank = {};
  for (const st of statements) {
    const spec = st?.spec;
    if (!spec || !isRef(spec.subject) || !isRef(spec.predicate)) continue;
    const s = spec.subject;
    if (SKIP_KINDS.has(lc(s.kind))) continue;
    const key = refToKey(s);
    let t = terms[key];
    if (!t) {
      t = terms[key] = newTerm(s);
      rank[key] = {};
    }
    const p = `${lc(spec.predicate.namespace)}:${lc(spec.predicate.name)}`;
    if (LIST_FIELDS[p]) {
      const v = termValue(spec.object);
      if (!t[LIST_FIELDS[p]].includes(v)) t[LIST_FIELDS[p]].push(v);
    } else if (p === 'skos:altlabel') {
      const label = textOf(spec.object)?.text;
      if (label && !t.altLabels.includes(label)) t.altLabels.push(label);
    } else if (TEXT_FIELDS[p]) {
      const x = textOf(spec.object);
      if (!x) continue;
      const [field, base] = TEXT_FIELDS[p];
      const score = base + (x.lang === 'en' ? 2 : x.lang === '' ? 1 : 0) * 10;
      if (score > (rank[key][field] ?? -1)) { rank[key][field] = score; t[field] = x.text; }
    } else if (p === 'owl:deprecated') {
      const x = textOf(spec.object);
      t.deprecated = x ? lc(x.text) === 'true' : spec.object === true;
    }
  }
  // Term resources: add terms that have no Statements; their spec only fills fields Statements left empty.
  for (const r of resources) {
    const m = r?.metadata;
    if (!m?.name || !m.namespace || !r.apiVersion || !r.kind || SKIP_KINDS.has(lc(r.kind))) continue;
    const ref = { namespace: m.namespace, apiVersion: r.apiVersion, kind: r.kind, name: m.name };
    const key = refToKey(ref);
    const t = terms[key] ??= newTerm(ref);
    const ann = m.annotations?.[CURIE_ANNOTATION];
    if (typeof ann === 'string' && ann) t.curie = ann;
    const aliases = r.spec?.skos?.altLabel;
    if (aliases && !t.altLabels.length) {
      t.altLabels = [...new Set([aliases].flat().map(textOf).filter(Boolean).map((x) => x.text))];
    }
    for (const [grp, prop, field] of RESOURCE_FIELDS) {
      const v = r.spec?.[grp]?.[prop];
      if (v === undefined || v === null) continue;
      if (typeof t[field] === 'string') {
        if (!t[field]) t[field] = bestText(v);
      } else if (t[field].length === 0) {
        t[field] = (Array.isArray(v) ? v : [v]).map(termValue);
      }
    }
  }
  const byCurie = {};
  const add = (c, key) => {
    const k = lc(c);
    (byCurie[k] ??= []);
    if (!byCurie[k].includes(key)) byCurie[k].push(key);
  };
  for (const t of Object.values(terms)) {
    add(t.curie, t.key);
    add(`${t.ref.namespace}:${t.ref.name}`, t.key);
  }
  return { baseUrl, builtAt, terms, byCurie };
}

export function searchTerms(cat, words, { category: cat_, namespaces, limit = 20 } = {}) {
  const ws = words.map(lc).filter(Boolean);
  const ns = namespaces?.length ? new Set(namespaces.map(lc)) : null;
  const query = ws.join(' ');
  const hits = [];
  for (const t of Object.values(cat.terms)) {
    if (cat_ && t.category !== cat_) continue;
    if (ns && !ns.has(lc(t.ref.namespace))) continue;
    const local = t.curie.includes(':') ? t.curie.slice(t.curie.indexOf(':') + 1) : t.curie;
    const name = lc(`${t.ref.name} ${local}`);
    const label = lc([t.label, ...(t.altLabels ?? [])].join(' '));
    const rest = lc(`${t.comment} ${t.definition}`);
    let score = 0;
    let ok = true;
    for (const w of ws) {
      const n = name.includes(w), l = label.includes(w), r = rest.includes(w);
      if (!n && !l && !r) { ok = false; break; }
      score += (n ? 3 : 0) + (l ? 2 : 0) + (r ? 1 : 0);
    }
    if (ok) hits.push({ score, t, exactAlias: (t.altLabels ?? []).some((a) => lc(a) === query) });
  }
  hits.sort((a, b) => Number(b.exactAlias) - Number(a.exactAlias) || b.score - a.score || (a.t.curie < b.t.curie ? -1 : a.t.curie > b.t.curie ? 1 : 0));
  return hits.slice(0, limit).map((h) => h.t);
}

export function getTerm(cat, curieOrKey) {
  const q = String(curieOrKey ?? '').trim();
  if (keyToRef(q)) {
    if (cat.terms[q]) return { term: cat.terms[q] };
    const ci = Object.keys(cat.terms).filter((k) => lc(k) === lc(q));
    if (ci.length === 1) return { term: cat.terms[ci[0]] };
    if (ci.length > 1) return { candidates: ci.map((k) => cat.terms[k]) };
  }
  const keys = cat.byCurie[lc(q)] ?? [];
  if (keys.length === 1) return { term: cat.terms[keys[0]] };
  if (keys.length > 1) {
    // byCurie is case-insensitive; an exact-case match on the CURIE or ns:name picks one (org:Organization vs org:organization).
    const exact = keys.filter((k) => {
      const t = cat.terms[k];
      return t.curie === q || `${t.ref.namespace}:${t.ref.name}` === q;
    });
    if (exact.length === 1) return { term: cat.terms[exact[0]] };
    return { candidates: keys.map((k) => cat.terms[k]) };
  }
  const local = q.includes(':') ? q.slice(q.indexOf(':') + 1) : q;
  return { candidates: local ? searchTerms(cat, [local], { limit: 5 }) : [] };
}

export function subTerms(cat, key) {
  return Object.values(cat.terms)
    .filter((t) => t.subClassOf.includes(key) || t.subPropertyOf.includes(key))
    .map((t) => t.key);
}
