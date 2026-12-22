import { corpusItems, currentVerdicts } from './work.js';

// The summary of a corpus's check, from every current Verdict of the corpus, not only one check's. Code counts; no
// model does. failures: [{ member, claim | unit, failure }], the reasons items failed to be judged.

const PASSING = new Set(['entailed', 'complete']);

const counts = () => ({ checked: 0, passed: 0, failed: 0, unsure: 0, unchecked: 0 });

function parsed(text) {
  try { return JSON.parse(text); } catch { return text; }
}

// The summary as a person reads it: the counts, then each fault, then what wasn't checked.
function written({ namespace, claims, units, faults, unchecked }) {
  const line = (what, c) => `${what}: ${c.passed} passed, ${c.failed} failed, ${c.unsure} unsure, ${c.unchecked} unchecked.`;
  const where = (f) => `${f.member}, ${f.claim !== undefined ? `claim ${f.claim}` : `unit ${f.unit}`}`;
  const out = [`The check of ${namespace}.`, '', line('Claims', claims), line('Units', units)];
  if (faults.length) out.push('', 'Faults:');
  for (const f of faults) {
    out.push(`- ${where(f)}: ${f.reason ?? f.answer}`);
    if (f.correction !== undefined && !f.reason?.includes(f.correction)) out.push(`  Correction: ${f.correction}`);
    if (Array.isArray(f.omissions)) {
      for (const o of f.omissions) if (!f.reason?.includes(o.words)) out.push(`  Left out: "${o.words}". ${o.add}`);
    } else if (f.omissions !== undefined) out.push(`  Left out: ${f.omissions}`);
  }
  if (unchecked.length) out.push('', 'Not checked:', ...unchecked.map((u) => `- ${where(u)}: ${u.reason}`));
  return out.join('\n') + '\n';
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
  return { ...out, text: written(out) };
}
