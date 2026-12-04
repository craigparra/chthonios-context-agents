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

export function buildCatalogue(statements, { baseUrl, builtAt, curies = {} } = {}) {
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
      t = terms[key] = {
        key, ref: s, curie: refCurie(s, curies[key] ? { 'rdf.chthonios.org/curie': curies[key] } : undefined),
        category: category(s.kind), types: [], label: '', comment: '', definition: '',
        domain: [], range: [], subClassOf: [], subPropertyOf: [], inverseOf: [], broader: [], inScheme: [], deprecated: false,
      };
      rank[key] = {};
    }
    const p = `${lc(spec.predicate.namespace)}:${lc(spec.predicate.name)}`;
    if (LIST_FIELDS[p]) {
      const v = termValue(spec.object);
      if (!t[LIST_FIELDS[p]].includes(v)) t[LIST_FIELDS[p]].push(v);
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
  const hits = [];
  for (const t of Object.values(cat.terms)) {
    if (cat_ && t.category !== cat_) continue;
    if (ns && !ns.has(lc(t.ref.namespace))) continue;
    const name = lc(`${t.ref.name} ${t.curie}`);
    const label = lc(t.label);
    const rest = lc(`${t.comment} ${t.definition}`);
    let score = 0;
    let ok = true;
    for (const w of ws) {
      const n = name.includes(w), l = label.includes(w), r = rest.includes(w);
      if (!n && !l && !r) { ok = false; break; }
      score += (n ? 3 : 0) + (l ? 2 : 0) + (r ? 1 : 0);
    }
    if (ok) hits.push({ score, t });
  }
  hits.sort((a, b) => b.score - a.score || (a.t.curie < b.t.curie ? -1 : a.t.curie > b.t.curie ? 1 : 0));
  return hits.slice(0, limit).map((h) => h.t);
}

export function getTerm(cat, curieOrKey) {
  const q = String(curieOrKey ?? '').trim();
  if (keyToRef(q) && cat.terms[q]) return { term: cat.terms[q] };
  const keys = cat.byCurie[lc(q)] ?? [];
  if (keys.length === 1) return { term: cat.terms[keys[0]] };
  if (keys.length > 1) return { candidates: keys.map((k) => cat.terms[k]) };
  const local = q.includes(':') ? q.slice(q.indexOf(':') + 1) : q;
  return { candidates: local ? searchTerms(cat, [local], { limit: 5 }) : [] };
}

export function subTerms(cat, key) {
  return Object.values(cat.terms)
    .filter((t) => t.subClassOf.includes(key) || t.subPropertyOf.includes(key))
    .map((t) => t.key);
}
