import { splitUnits } from '../../src/ledger/units.js';
import { planUpdate } from '../../src/update/plan.js';
import { sha } from './helpers.js';

// An essay that somebody signed, as an ingest stores it: a fact, and a view of its author.
export const ns = 'essay-test';
export const member = 'essay';
export const SOURCE = `# Who pays for books

By Jo Smith.

## The trade

The industry sold 40 books.

The law hurts readers.

Shops close early.
`;
const KINDS = { rdf: 'rdf.chthonios.org/v1/Property', dcterms: 'rdf.chthonios.org/v1/Property', owl: 'rdf.chthonios.org/v1/Property', bcp14: 'bcp14.chthonios.org/v1/Keyword' };
export function ref(id, kind = 'owl.chthonios.org/v1/Thing') {
  const [namespace, name] = id.includes(':') ? id.split(':') : [ns, id];
  const [group, version, k] = (KINDS[namespace] ?? kind).split('/');
  return { apiVersion: `${group}/${version}`, namespace, kind: k, name };
}
export const CONCEPT = 'skos.chthonios.org/v1/Concept';
export const STATEMENT = ref('rdf:Statement');
Object.assign(STATEMENT, { apiVersion: 'rdfs.chthonios.org/v1', kind: 'Class' });
export const property = (id, kind = 'ObjectProperty') => ref(id, `owl.chthonios.org/v1/${kind}`);

const FACT = [[ref('industry', CONCEPT), property('sold', 'DatatypeProperty'), { value: '40', datatype: 'xsd:integer' }], [ref('law', CONCEPT), property('hurts'), ref('shops', CONCEPT)]];
const node = ref('view-jo-smith-law-hurts-readers');
const VIEW = [[node, ref('rdf:type'), STATEMENT], [node, ref('rdf:subject'), ref('law', CONCEPT)], [node, ref('rdf:predicate'), property('hurts')],
  [node, ref('rdf:object'), ref('readers', CONCEPT)], [node, ref('dcterms:creator'), ref('jo-smith')]];

// more: other Statements of the view's claim. labels: those that the snapshot has, by name.
export function essay({ more = [], labels = { 'jo-smith': ['Jo Smith'] }, source = SOURCE, view = 'The law hurts readers.', cites = 'By Jo Smith.', without = false } = {}) {
  const claims = { fact: [source.includes('sold 40') ? 'The industry sold 40 books.' : '', [], FACT], ...(!without && { view: [view, [cites].flat(), [...VIEW, ...more]] }) };
  const units = splitUnits(source).map(({ text, ...u }) => {
    const own = Object.keys(claims).filter((c) => claims[c][0] === text);
    const citedBy = Object.keys(claims).filter((c) => claims[c][1].includes(text));
    return { ...u, state: own.length || citedBy.length ? 'claimed' : u.kind === 'heading' ? 'structure' : 'skipped', ...(own.length && { claims: own }), ...(citedBy.length && { citedBy }),
      ...(!own.length && !citedBy.length && u.kind !== 'heading' && { reason: 'says nothing' }) };
  });
  const statements = Object.entries(claims).flatMap(([claim, [, , own]]) => own.map(([subject, predicate, object], i) => ({ name: `${claim}-${i}`, claim, member, revision: '1', subject, predicate, object })));
  const bytes = Buffer.from(source);
  const at = (name) => [ref(name), ref(name, CONCEPT)].map((r) => [r.apiVersion, r.namespace, r.kind, r.name].join('/'));
  return { namespace: ns, corpus: 'c', statements, predicates: new Map(),
    members: [{ ref: { apiVersion: 'bibo.chthonios.org/v1', kind: 'Document', namespace: ns, name: member }, source, bytes, sha256: sha(bytes), ledger: { splitter: 'units/1', units } }],
    resources: new Map(Object.entries(labels).flatMap(([name, xs]) => at(name).map((k) => [k, { kind: k.split('/')[3], labels: xs, alt: [] }]))) };
}

// The first segment of an update that changes the last sentence.
export function changed(s, to, from = 'Shops close early.') {
  const source = Buffer.from(s.members[0].source.replace(from, () => to));
  const [segment] = planUpdate({ snapshot: s, member, bytes: source }).segments;
  const byText = (text) => splitUnits(source.toString()).find((u) => u.text === text)?.id;
  return { source, segment, byText };
}

// An update of a document that sets rules, with a good answer to it: a fact, a plain "must", a ban and an opinion.
export function rules() {
  const from = essay({ cites: 'Issued by Jo Smith.', more: [[ref('law', CONCEPT), property('helps'), ref('shops', CONCEPT)]], source: SOURCE.replace('Who pays for books', 'Rules of the book fair').replace('By Jo', 'Issued by Jo') });
  const { source, segment, byText } = changed(from, 'The industry sold 60 books. The law must help readers. Shops must not hurt readers. Jo Smith thinks the law is fair.');
  const [fact, must, ban, opinion] = segment.units;
  const st = (subject, predicate, object) => ({ subject, predicate, object });
  const [rule, view] = ['rule-shops-hurt-readers', 'view-jo-smith-law-fair'];
  const said = (node, subject, predicate, object) => [st(node, 'rdf:type', 'rdf:Statement'), st(node, 'rdf:subject', subject), st(node, 'rdf:predicate', predicate), st(node, 'rdf:object', object)];
  const good = {
    claims: [
      { unit: fact, evidence: 'The industry sold 60 books', statements: [st('industry', 'sold', { value: '60', datatype: 'xsd:integer' })] },
      { unit: must, evidence: 'The law must help readers', statements: [{ ...st('law', 'helps', 'readers'), strength: 'bcp14:MUST' }] },
      { unit: ban, evidence: 'Shops must not hurt readers', context: [byText('Rules of the book fair')], statements: [...said(rule, 'shops', 'hurts', 'readers'), st(rule, 'dcterms:type', 'bcp14:MUST_NOT')] },
      { unit: opinion, evidence: 'Jo Smith thinks the law is fair', statements: [...said(view, 'law', 'dcterms:type', 'fair'), st(view, 'dcterms:creator', 'jo-smith')] },
    ],
    things: [{ id: rule, kind: 'owl.chthonios.org/v1/Thing', label: 'Shops must not hurt readers' }, { id: view, kind: 'owl.chthonios.org/v1/Thing', label: 'the law is fair' }, { id: 'fair', kind: CONCEPT, label: 'fair' }],
    skipped: [], gaps: [],
  };
  return { from, source, segment, good };
}
