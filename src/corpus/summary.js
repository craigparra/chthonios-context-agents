import { corpusItems, currentVerdicts } from './work.js';

// The summary of a corpus's check, from every current Verdict of the corpus, not only one check's. Code counts; no
// model does. failures: [{ member, claim | unit, failure }], the reasons items failed to be judged.

const PASSING = new Set(['entailed', 'complete']);

const counts = () => ({ checked: 0, passed: 0, failed: 0, unsure: 0, unchecked: 0 });

function parsed(text) {
  try { return JSON.parse(text); } catch { return text; }
}

export function corpusSummary(s, verdicts, failures = []) {
  const current = currentVerdicts(s, verdicts);
  const failed = new Map(failures.map((f) => [`${f.member}\0${f.claim ?? ''}\0${f.unit ?? ''}`, f.failure]));
  const out = { namespace: s.namespace, claims: counts(), units: counts(), faults: [], unchecked: [] };
  for (const item of corpusItems(s)) {
    const tally = item.claim !== undefined ? out.claims : out.units;
    const head = { question: item.question, member: item.member, ...(item.claim !== undefined ? { claim: item.claim } : { unit: item.unit }) };
    const v = !item.written.unchecked && current(item);
    if (!v) {
      tally.unchecked++;
      const reason = item.written.unchecked ?? failed.get(`${item.member}\0${item.claim ?? ''}\0${item.unit ?? ''}`) ?? 'not judged';
      out.unchecked.push({ ...head, reason });
      continue;
    }
    const e = v.spec.eval;
    tally.checked++;
    if (PASSING.has(e.answer)) tally.passed++;
    else if (e.answer === 'unsure') tally.unsure++;
    else {
      tally.failed++;
      out.faults.push({
        ...head, answer: e.answer, reason: v.spec?.rdfs?.comment?.value,
        ...(e.correction !== undefined && { correction: e.correction }),
        ...(e.omissions !== undefined && { omissions: parsed(e.omissions) }),
      });
    }
  }
  return out;
}
