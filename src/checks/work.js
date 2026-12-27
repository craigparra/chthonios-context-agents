import { passagesOf, writeClaim, writeUnit } from './write.js';

// What a check of a corpus has to judge: one faithful question for each claim with Statements, and one complete
// question for each unit in the state "claimed". An item with a current Verdict needs no new judgement.

export const verdictName = (question, member, id) => `${question}-${member}-${id}`;

// Every item of the corpus, with its written text. Members in snapshot order, claims (sorted) before units (in
// ledger order). A claim made only of types isn't judged, so it isn't an item.
export function corpusItems(s) {
  const items = [];
  for (const m of s.members) {
    const member = m.ref.name;
    const claims = [...new Set(s.statements.filter((x) => x.member === member).map((x) => x.claim))].sort();
    for (const claim of claims) {
      const written = writeClaim(s, member, claim);
      if (written.unchecked !== 'types only') items.push({ question: 'faithful', member, claim, written });
    }
    for (const u of m.ledger.units.filter((u) => u.state === 'claimed')) {
      items.push({ question: 'complete', member, unit: u.id, written: writeUnit(s, member, u.id) });
    }
  }
  return items;
}

const revisionKey = (r) => `${r?.name}\0${r?.revision}`;

// A Verdict is current while the source and the Statements it judged, with their revisions, are unchanged, and so are
// the passages its judge saw: a claim's context can change with neither. The rest of the judged text, such as labels
// and background, isn't compared, so that a new fact about a shared thing doesn't stale every claim about it. A Verdict
// with no judgedText is judged by the source and the Statements alone.
export function isCurrent(verdict, written) {
  const e = verdict?.spec?.eval;
  if (!e || !written?.text || e.sourceDigest !== written.sourceDigest) return false;
  if (e.judgedText && passagesOf(e.judgedText) !== passagesOf(written.text)) return false;
  let judged;
  try { judged = JSON.parse(e.revisions); } catch { return false; }
  if (!Array.isArray(judged) || judged.length !== written.statements.length) return false;
  const want = new Set(written.statements.map(revisionKey));
  const have = new Set(judged.map(revisionKey));
  return have.size === want.size && [...want].every((k) => have.has(k));
}

const idOf = (item) => (item.claim !== undefined ? { claim: item.claim } : { unit: item.unit });

export function currentVerdicts(s, verdicts) {
  const byName = new Map(verdicts.map((v) => [v?.metadata?.name, v]));
  return (item) => {
    const v = byName.get(verdictName(item.question, item.member, item.claim ?? item.unit));
    return v && isCurrent(v, item.written) ? v : undefined;
  };
}

export function corpusWork(s, verdicts, { again = false } = {}) {
  const current = currentVerdicts(s, verdicts);
  const out = { namespace: s.namespace, corpus: s.corpus, items: [], current: 0, unchecked: [] };
  const refs = new Map(s.members.map((m) => [m.ref.name, m.ref]));
  for (const item of corpusItems(s)) {
    const head = { question: item.question, member: item.member, ...idOf(item) };
    if (item.written.unchecked) out.unchecked.push({ ...head, reason: item.written.unchecked });
    else {
      // A person's Verdict stands while it is current, even when everything is judged again.
      const v = current(item);
      if (v && (!again || v.spec.eval.judgedBy === 'person')) out.current++;
      else out.items.push(head);
    }
  }
  // Each request links the member, with the claim or unit as its part.
  out.requests = out.items.map((i) => {
    const { apiVersion, kind, namespace, name } = refs.get(i.member);
    return { task: i.claim !== undefined ? 'check-claim' : 'check-unit', refs: [{ apiVersion, kind, namespace, name, part: i.claim ?? i.unit }] };
  });
  return out;
}
