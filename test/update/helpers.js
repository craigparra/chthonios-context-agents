import { createHash } from 'node:crypto';
import { corpusItems, verdictName } from '../../src/checks/work.js';
import { splitUnits } from '../../src/ledger/units.js';

export const ns = 'update-test';
export const member = 'essay';
export const sha = (data) => createHash('sha256').update(data).digest('hex');
const DOC = { apiVersion: 'bibo.chthonios.org/v1', kind: 'Document', namespace: ns, name: member };

// A corpus of one source. claims: { id: [the unit's text, the texts it cites] }. states: { text: fields of the ledger's unit }.
// A unit that no claim holds or cites is skipped. Each claim has one Statement, except those in bare.
export function corpusOf(source, claims, { states = {}, bare = [] } = {}) {
  const units = splitUnits(source).map(({ text, ...u }) => {
    const own = Object.keys(claims).filter((c) => claims[c][0] === text);
    const citedBy = Object.keys(claims).filter((c) => (claims[c][1] ?? []).includes(text));
    const structure = ['heading', 'header'].includes(u.kind);
    const state = structure ? 'structure' : own.length || citedBy.length ? 'claimed' : 'skipped';
    return { ...u, state, ...(own.length && { claims: own }), ...(citedBy.length && { citedBy }), ...(state === 'skipped' && { reason: 'says nothing' }), ...states[text] };
  });
  const statements = Object.keys(claims).filter((c) => !bare.includes(c)).map((claim) => (
    { name: `${claim}-st`, claim, member, revision: '3', subject: { value: claim }, predicate: { name: 'says' }, object: { value: 'x' } }));
  const bytes = Buffer.from(source);
  return { namespace: ns, corpus: 'c', members: [{ ref: DOC, source, bytes, sha256: sha(bytes), ledger: { splitter: 'units/1', units } }], statements, resources: new Map(), predicates: new Map() };
}

const PASS = { faithful: 'entailed', complete: 'complete' };
export const verdictOn = (i, extra = {}, comment = 'Because.') => ({
  apiVersion: 'eval.chthonios.org/v1', kind: 'Verdict',
  metadata: { namespace: ns, name: verdictName(i.question, i.member, i.claim ?? i.unit) },
  spec: { rdfs: { comment: { value: comment, language: 'en' } }, eval: {
    question: i.question, ...(i.claim !== undefined ? { claim: i.claim } : { unit: i.unit }), sourceDigest: i.written.sourceDigest,
    revisions: JSON.stringify(i.written.statements), judgedText: i.written.text, answer: PASS[i.question], judgedBy: 'agents-server', ...extra } },
});
export const allVerdicts = (s) => corpusItems(s).map((i) => verdictOn(i));
