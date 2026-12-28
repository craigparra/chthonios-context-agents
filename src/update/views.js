import { key, strings, words } from '../checks/snapshot.js';

// Rules and views in an update: the pack's own terms that they are stored with, the nodes that a claim's Statements make,
// and the units that name who holds a view. "Rules and views" in skills/ingest/patterns.md says how an ingest stores
// them, and an update must store them the same way. It reads and writes nothing.

const property = (namespace, name) => ({ apiVersion: 'rdf.chthonios.org/v1', namespace, kind: 'Property', name });
const cls = (namespace, name) => ({ apiVersion: 'rdfs.chthonios.org/v1', namespace, kind: 'Class', name });
export const curie = (t) => `${t?.namespace}:${t?.name}`.toLowerCase();

// Every brief offers these, whether or not the corpus has used them. takes is what the object of a predicate is: any
// thing, a predicate, or, where follows is set, what the predicate that the same node names takes. only narrows that.
export const PACK = {
  predicates: [
    { ref: property('rdf', 'type'), type: true },
    { ref: property('rdf', 'subject'), takes: 'thing' },
    { ref: property('rdf', 'predicate'), takes: 'predicate' },
    { ref: property('rdf', 'object'), takes: 'object', follows: 'rdf:predicate' },
    { ref: property('owl', 'sourceIndividual'), takes: 'thing' },
    { ref: property('owl', 'assertionProperty'), takes: 'predicate' },
    { ref: property('owl', 'targetIndividual'), takes: 'object', follows: 'owl:assertionproperty', only: 'thing' },
    { ref: property('owl', 'targetValue'), takes: 'object', follows: 'owl:assertionproperty', only: 'literal' },
    { ref: property('dcterms', 'creator'), takes: 'thing' },
    { ref: property('dcterms', 'type'), takes: 'thing' },
  ],
  classes: [cls('rdf', 'Statement'), cls('owl', 'NegativePropertyAssertion')],
  strengths: ['MUST', 'MUST_NOT', 'SHOULD', 'SHOULD_NOT', 'MAY'].map((name) => ({ apiVersion: 'bcp14.chthonios.org/v1', namespace: 'bcp14', kind: 'Keyword', name })),
  kinds: ['owl.chthonios.org/v1/Thing', 'owl.chthonios.org/v1/NegativePropertyAssertion', 'skos.chthonios.org/v1/Concept'],
};

// Whether something is a strength that the pack has, and whether a plain Statement can have it. Only a plain "must" has no
// node: the triple of any other would read as a fact, or say what is forbidden.
export const isStrength = (ref) => PACK.strengths.some((s) => curie(s) === curie(ref));
export const isPlainStrength = (ref) => curie(ref) === 'bcp14:must';

const ROLES = {
  'rdf:subject': 'subject', 'rdf:predicate': 'predicate', 'rdf:object': 'object',
  'owl:sourceindividual': 'subject', 'owl:assertionproperty': 'predicate', 'owl:targetindividual': 'object', 'owl:targetvalue': 'object',
};
const NODES = new Set(['rdf:statement', 'owl:negativepropertyassertion']);

// The nodes among some Statements: [{ node, denies, subject, predicate, object, holders, strengths }]. subject, predicate and
// object are what the node says, and denies is for one that says it isn't so.
export function nodesOf(statements, ns) {
  const nodes = new Map();
  for (const x of statements) {
    if (!x.subject?.name) continue;
    const k = key(x.subject, ns).toLowerCase();
    const n = nodes.get(k) ?? { node: x.subject, holders: new Map(), strengths: [] };
    nodes.set(k, n);
    const p = curie(x.predicate);
    if (ROLES[p]) {
      n.is = true;
      n[ROLES[p]] = x.object;
      if (p.startsWith('owl:')) n.denies = true;
    } else if (p === 'rdf:type' && NODES.has(curie(x.object))) {
      n.is = true;
      if (curie(x.object).startsWith('owl:')) n.denies = true;
    } else if (p === 'dcterms:creator' && x.object?.name) n.holders.set(key(x.object, ns).toLowerCase(), x.object);
    else if (p === 'dcterms:type') n.strengths.push(x.object);
  }
  return [...nodes.values()].filter((n) => n.is);
}

// The words of some literals, with the English ones first, and then those of no language.
export function wordsOf(...values) {
  const all = values.flat().filter((v) => strings(v)[0]?.trim());
  const rank = (v) => (v.language === 'en' ? 0 : v.language ? 2 : 1);
  return all.sort((a, b) => rank(a) - rank(b)).flatMap(strings);
}

// Gives a function that tells what a thing is called: { own, alt }, from the snapshot and from its resource in terms.
export function namer({ namespace, resources }, terms) {
  const read = new Map(terms.filter((r) => r?.metadata).map((r) => [key({ ...r.metadata, apiVersion: r.apiVersion, kind: r.kind }, namespace).toLowerCase(), r]));
  const known = new Map([...resources].map(([k, v]) => [k.toLowerCase(), v]));
  return (ref) => {
    const k = key(ref, namespace).toLowerCase();
    const { labels = [], alt = [] } = known.get(k) ?? {};
    const { rdfs, skos, foaf, dcterms } = read.get(k)?.spec ?? {};
    const own = [...new Set([...labels, ...(labels.length ? [] : wordsOf(rdfs?.label)), ...wordsOf(skos?.prefLabel), ...wordsOf(foaf?.name)])];
    return { own: own.length ? own : wordsOf(dcterms?.title), alt };
  };
}

// The IDs of the corpus's own terms for what the pack has none for, found by name or label, or undefined. predicates and
// things are vocabularyOf's, and called is namer's. A brief puts them in its own text, so an ID is taken only if it is
// plainly one.
export function ownTerms({ predicates, things }, snapshot, called) {
  const labels = new Map([...snapshot.predicates].map(([k, v]) => [k.toLowerCase(), v]));
  const find = (xs, what, labelsOf) => xs.find(({ id, ref }) => /^[\w:./-]+$/.test(id) && [ref.name, ...labelsOf(ref)].some((l) => words(l).join(' ') === what))?.id;
  const label = (ref) => [labels.get(key(ref, snapshot.namespace).toLowerCase()) ?? ''];
  return { certainty: find(predicates, 'certainty', label), condition: find(predicates, 'condition', label), notRequired: find(things, 'not required', (ref) => called(ref).own) };
}

const run = (text) => ` ${words(text).join(' ')} `;
const has = (whole, part) => part.trim() !== '' && whole.includes(part);

const CITED = 3; // units shown for one holder: a claim needs one

// What a brief shows beside a segment's own context, so that a view can cite who holds it. statements: those that count,
// of the corpus. units: the new version's, by ID. splitOld gives a member's old units, by ID. Returns:
// - extra: the IDs of the title, of the first unit after it, and of the units that the corpus's views cite for their
//   holder, where the new version still has them;
// - holders: [{ ref, units }], those views' holders, with the units shown that name each;
// - names(ref, labels, unit): whether a unit names a holder. A title names "the author of" what it is the title of, and
//   so does a unit that an earlier view of that holder cites for them.
export function viewContext({ snapshot, statements, units, splitOld, called }) {
  const { namespace } = snapshot;
  const all = [...units.values()];
  const title = all.find((u) => u.kind === 'heading');
  const first = all.find((u) => u !== title);
  const byText = new Map();
  for (const u of all) if (!byText.has(`${u.kind}\0${u.text}`)) byText.set(`${u.kind}\0${u.text}`, u.id);

  const cited = new Map(); // the new units that name each holder, by its key
  const refs = new Map();
  const inText = (labels, text) => labels.some((l) => has(run(text), run(l)));
  const namesOf = (ref) => { const { own, alt } = called(ref); return [...own, ...alt, ref.name]; };
  const names = (k, labels, u) => inText(labels, u.text) || (u === (title ?? first) && labels.some((l) => has(run(l), run(u.text)))) || !!cited.get(k)?.has(u.id);

  for (const m of snapshot.members) {
    const claims = new Map();
    for (const x of statements) if (x.member === m.ref.name) claims.set(x.claim, [...(claims.get(x.claim) ?? []), x]);
    const views = new Map();
    for (const [claim, own] of claims) for (const n of nodesOf(own, namespace)) for (const [k, ref] of n.holders) { views.set(claim, [...(views.get(claim) ?? []), k]); refs.set(k, ref); }
    if (!views.size) continue;
    const old = splitOld(m);
    const parents = new Map(m.ledger.units.map((u) => [u.id, u.parent]));
    const [citing, holding] = [new Map(), new Map()];
    for (const u of m.ledger.units) {
      for (const c of u.citedBy ?? []) if (views.has(c)) citing.set(c, [...(citing.get(c) ?? []), u.id]);
      for (const c of u.claims ?? []) if (views.has(c)) holding.set(c, [...(holding.get(c) ?? []), u.id]);
      for (const { id, cites } of (u.waits ?? []).flatMap((w) => w.claims ?? [])) if (views.has(id)) {
        citing.set(id, cites);
        holding.set(id, [...(holding.get(id) ?? []), u.id]);
      }
    }
    for (const [claim, ks] of views) {
      const above = new Set((holding.get(claim) ?? []).flatMap((id) => { const out = []; for (let up = parents.get(id); up; up = parents.get(up)) out.push(up); return out; }));
      for (const k of ks) {
        const labels = namesOf(refs.get(k));
        const named = (id) => inText(labels, old.get(id)?.text ?? '');
        const from = (citing.get(claim) ?? []);
        const by = from.some(named) ? from.filter(named) : from.filter((id) => !above.has(id));
        for (const id of by.length ? by : (holding.get(claim) ?? []).filter(named)) {
          const u = old.get(id);
          const now = u && byText.get(`${u.kind}\0${u.text}`);
          if (now) cited.set(k, (cited.get(k) ?? new Set()).add(now));
        }
      }
    }
  }

  const always = [title, first].filter(Boolean);
  const holders = [...refs].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, ref]) => {
    const labels = namesOf(ref);
    const found = new Set([...always.filter((u) => names(k, labels, u)).map((u) => u.id), ...(cited.get(k) ?? [])]);
    return { ref, units: all.filter((u) => found.has(u.id)).map((u) => u.id).slice(0, CITED) };
  }).filter((h) => h.units.length);
  return {
    extra: [...new Set([...always.map((u) => u.id), ...holders.flatMap((h) => h.units)])],
    holders,
    names: (ref, labels, unit) => names(key(ref, namespace).toLowerCase(), labels ?? namesOf(ref), unit),
  };
}

// How to store what a passage says, for a model that reads nothing else. id gives the ID of one of the pack's terms, and
// own those of the corpus's terms for certainty, condition and notRequired, or undefined. It is the table of
// "Rules and views" in the ingest skill, in short. Change the two together.
export function rulesAndViews(id, own) {
  const q = (name) => `\`${id(name)}\``;
  const part = (term, what, how, among = 'predicate') => (term ? how(`\`${term}\``) : `the corpus has no term for ${what}. If a ${among} below plainly means it, use that. If none does, give a gap with this reason: no term for ${what}`);
  return `## How to store what a passage says

Take the first row whose meaning fits. The holder is who says it: whoever the passage quotes or reports, otherwise the
author.

| The passage gives | Store it as |
|---|---|
| A rule: it binds ("must", "is required to", a "will" that binds), forbids, permits or recommends, in a law, policy, contract or standard | A plain "must", with no "not", condition, deadline or other part: a plain Statement with the field "strength". Otherwise a node with a strength, and no holder |
| Advice: the same from anyone else | A node with a holder and a strength |
| A conditional: "would", "could", or a result that hangs on an "if" | A node with a holder, a certainty and a condition, as far as given |
| A possibility: "may", "might", "perhaps" | A node with a holder and a certainty |
| A prediction: "will", "is going to" | A node with a holder and a certainty |
| An opinion: a judgement or belief that no record could settle | A node with a holder |
| Reported words: "said", "according to" | A node with a holder |
| A fact: anything else | Plain Statements, with no node and no "strength". A fact that is denied: a denial, with no holder |

A plain "must" of a rule has no node. Its strength is a field of the Statement itself:
\`{"subject": "...", "predicate": "...", "object": "...", "strength": "${id('bcp14:MUST')}"}\`

A node is a new thing of the kind \`owl.chthonios.org/v1/Thing\`, with an ID such as
"view-<holder>-<subject>-<predicate>-<object>", or "rule-..." for a rule. Never give in plain Statements what a node says: they would read as a fact. Each part is a
Statement whose subject is the node:

- **What is said**: ${q('rdf:type')} ${q('rdf:Statement')}, then ${q('rdf:subject')}, ${q('rdf:predicate')} and ${q('rdf:object')}.
- **A denial** says that something isn't so: ${q('rdf:type')} ${q('owl:NegativePropertyAssertion')}, then ${q('owl:sourceIndividual')}, ${q('owl:assertionProperty')}
  and ${q('owl:targetIndividual')}, or ${q('owl:targetValue')} for a literal. A denied fact's node has the kind
  \`owl.chthonios.org/v1/NegativePropertyAssertion\`.
- **Holder**: ${q('dcterms:creator')}. The claim's "context" must have a unit that names the holder, such as the line "By ...",
  unless its own unit does. Name an unknown author "the author of <the title>", and cite the title.
- **Strength**: ${q('dcterms:type')}. "Must", "shall", "is required to", a "will" that binds: ${q('bcp14:MUST')}. "Must not", "may not" that forbids: ${q('bcp14:MUST_NOT')}.
  "Should": ${q('bcp14:SHOULD')}. "Should not": ${q('bcp14:SHOULD_NOT')}. A permission: ${q('bcp14:MAY')}. The strength holds the "not", so the
  node is no denial. Quote the words that give the strength. If a lead-in has them, cite it in "context".
- **A rule on an action, with no actor** ("smoking is prohibited"): the action is the ${q('rdf:subject')}, with no ${q('rdf:predicate')} or
  ${q('rdf:object')}.
- **What follows from breaking a rule** is a rule of its own. Never say that it happened. If no predicate below gives a rule its
  consequence, give a gap that says so.
- **"Need not", "don't have to"**: ${part(own.notRequired, 'not required', (t) => `${q('dcterms:type')} ${t}, and no denial`, 'thing')}.
- **Certainty**: ${part(own.certainty, 'certainty', (t) => `${t}, with all the passage's words for it, such as "would"`)}.
- **Condition**: ${part(own.condition, 'condition', (t) => `${t}, with the passage's words, such as "if it rains"`)}.
- **A judgement, or a verb with no object** ("is wrong"): what is said has the predicate ${q('dcterms:type')}, and as its object a
  \`skos.chthonios.org/v1/Concept\` in the passage's words.
- **More parties, times or amounts**: one more Statement each.`;
}
