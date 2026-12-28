import { corpusItems, currentVerdicts } from './work.js';
import { numbered } from './write.js';

// The summary of a corpus's check, from every current Verdict of the corpus, not only one check's. Code counts; no
// model does. failures: [{ member, claim | unit, failure }], the reasons items failed to be judged. A unit the ledger
// records as a gap isn't an item, so it is in no count: gaps lists each one, so that the report still says what is
// missing.

const NOT_JUDGED = 'not judged';
const PASSING = new Set(['entailed', 'complete']);

const counts = () => ({ checked: 0, passed: 0, failed: 0, unsure: 0, unchecked: 0 });

function parsed(text) {
  try { return JSON.parse(text); } catch { return text; }
}

export const itemName = (i) => `${i.member}, ${i.claim !== undefined ? `claim ${i.claim}` : `unit ${i.unit}`}`;

// The first words of a gap that an update leaves where a model gave no answer. Only such a gap is asked about again.
export const UNANSWERED = 'nothing turned the passage into claims: ';
export const isUnanswered = (gap) => !!gap.reason?.startsWith(UNANSWERED);
// A gap's reason as a person reads it. What a person said of the passage stands apart from why no model answered.
export function gapReason(gap) {
  if (!isUnanswered(gap)) return gap.reason;
  const [why, ...said] = gap.reason.slice(UNANSWERED.length).split(/; (?=For a person: )/);
  return `not answered yet: give the file again (${why})${said.length ? `. ${said.join('; ')}` : ''}`;
}

// The numbers that a reason has for things that the judge was given no name of, each with the thing's name.
function namesIn(s, item, reason) {
  const said = new Set(reason?.match(/[A-Z][A-Za-z]* \d+/g));
  const names = said.size ? [...numbered(s, item.member, item)].filter(([n]) => said.has(n)) : [];
  return names.length && { names: Object.fromEntries(names) };
}
const namesLines = ({ names = {} }) => Object.entries(names).map(([n, name]) => `  ${n} is ${name}.`);

// The lines that list each fault, each unsure item, what wasn't checked and each recorded gap, and where to repair.
export function writtenLists({ faults, unsure, unchecked, gaps }) {
  const out = [];
  if (faults.length) out.push('', 'Faults:');
  for (const f of faults) {
    const said = f.judgedBy !== 'person' ? '' : f.claim !== undefined ? 'a person found it wrong: ' : 'a person found something missing: ';
    out.push(`- ${itemName(f)}: ${said}${f.reason ?? f.answer}${f.corrected ? ` ${f.corrected}` : ''}`, ...namesLines(f));
    if (f.correction !== undefined && !f.reason?.includes(f.correction)) out.push(`  Correction: ${f.correction}`);
    if (Array.isArray(f.omissions)) {
      for (const o of f.omissions) if (!f.reason?.includes(o.words)) out.push(`  Left out: "${o.words}". ${o.add}`);
    } else if (f.omissions !== undefined) out.push(`  Left out: ${f.omissions}`);
  }
  if (unsure.length) out.push('', 'Unsure:', ...unsure.flatMap((u) => [`- ${itemName(u)}: ${u.reason ?? 'unsure'}`, ...namesLines(u)]));
  if (unchecked.length) out.push('', 'Not checked:', ...unchecked.map((u) => `- ${itemName(u)}: ${u.reason}`));
  if (gaps.length) out.push('', 'Gaps:', ...gaps.map((g) => `- ${itemName(g)}: ${gapReason(g)}`));
  if (faults.length || unsure.length) out.push('', 'To repair them, use chth-ctx-ingest: "Repair after a check".');
  return out;
}

// What to say first when a check left items unjudged: how many, and why, the commonest reason first.
function unjudged(unchecked, checked) {
  const why = new Map();
  for (const { reason } of unchecked) why.set(reason, (why.get(reason) ?? 0) + 1);
  const reasons = [...why].sort(([a, m], [b, n]) => n - m || (a < b ? -1 : 1)).map(([r, n]) => `${r === NOT_JUDGED ? 'no attempt recorded' : r}: ${n}`);
  const known = why.size > 1 || !why.has(NOT_JUDGED);
  return `${checked ? " isn't complete" : ' judged nothing'}: ${unchecked.length} of ${checked + unchecked.length} items were not judged${known ? ` (${reasons.join(', ')})` : ''}.`;
}

// The summary as a person reads it: what was left unjudged, how much passed, the counts, then the lists.
function written({ namespace, claims, units, byPerson, gaps, ...lists }) {
  const line = (what, c) => `${what}: ${c.passed} passed, ${c.failed} failed, ${c.unsure} unsure, ${c.unchecked} unchecked.`;
  const passed = (c) => `${c.passed} of ${c.checked + c.unchecked}`;
  const left = lists.unchecked.length ? unjudged(lists.unchecked, claims.checked + units.checked) : ':';
  const lead = `The check of ${namespace}${left} ${passed(claims)} claims say what their passages say, and ${passed(units)} units leave nothing out.`
    + (gaps.length ? ` ${gaps.length === 1 ? '1 unit is recorded as a gap' : `${gaps.length} units are recorded as gaps`}.` : '');
  const out = [lead, '', line('Claims', claims), line('Units', units)];
  if (byPerson > 0) out.push(`Passed on a person's word: ${byPerson}.`);
  return [...out, ...writtenLists({ ...lists, gaps })].join('\n') + '\n';
}

export function corpusSummary(s, verdicts, failures = []) {
  const current = currentVerdicts(s, verdicts);
  const failed = new Map(failures.map((f) => [`${f.member}\0${f.claim ?? ''}\0${f.unit ?? ''}`, f.failure]));
  const out = { namespace: s.namespace, claims: counts(), units: counts(), faults: [], unsure: [], byPerson: 0, unchecked: [],
    gaps: s.members.flatMap((m) => m.ledger.units.filter((u) => u.state === 'gap').map((u) => ({ member: m.ref.name, unit: u.id, reason: u.reason }))) };
  for (const item of corpusItems(s)) {
    const tally = item.claim !== undefined ? out.claims : out.units;
    const head = { question: item.question, member: item.member, ...(item.claim !== undefined ? { claim: item.claim } : { unit: item.unit }) };
    const v = !item.written.unchecked && current(item);
    if (!v) {
      tally.unchecked++;
      const reason = item.written.unchecked ?? failed.get(`${item.member}\0${item.claim ?? ''}\0${item.unit ?? ''}`) ?? NOT_JUDGED;
      out.unchecked.push({ ...head, reason });
      continue;
    }
    const e = v.spec.eval;
    const reason = v.spec?.rdfs?.comment?.value;
    // Tells one judgement from another, so that asking twice about the same Verdict isn't counted as a repair.
    const at = v.spec.prov?.generatedAtTime;
    const judged = at !== undefined && { judged: at };
    tally.checked++;
    if (PASSING.has(e.answer)) {
      tally.passed++;
      if (e.judgedBy === 'person') out.byPerson++;
    } else if (e.answer === 'unsure') {
      tally.unsure++;
      out.unsure.push({ ...head, reason, ...namesIn(s, item, reason), ...judged });
    } else {
      tally.failed++;
      out.faults.push({
        ...head, answer: e.answer, reason, ...namesIn(s, item, reason), ...judged,
        ...(e.judgedBy === 'person' && { judgedBy: 'person' }),
        ...(e.correction !== undefined && { correction: e.correction }),
        ...(e.omissions !== undefined && { omissions: parsed(e.omissions) }),
      });
    }
  }
  return { ...out, text: written(out) };
}
