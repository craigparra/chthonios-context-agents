import { stillLeftOut } from '../update/waits.js';
import { isType, strings } from './snapshot.js';
import { corpusItems } from './work.js';
import { gapReason, isUnanswered, itemName } from './summary.js';
import { TOO_LONG } from './write.js';
import { missCounts } from './cases.js';

// The report on a corpus: eval's figures, what the checks found, what they hold back, and what changed since the last
// kept report. The figures are eval's own, from its CorpusAssessment. Where the Verdicts and ledgers now give another
// count, the notes say so and the figure stays. Code writes it, and the same input always gives the same report.

const HELD = 'Held back by the checks: ';
const NO_FIGURES = 'No figures: ';
const UNACCOUNTED = 'the ledger says that nothing accounts for it yet';
const NOT_COMPLETE = 'Completeness is unknown: ';

const lc = (s) => String(s ?? '').toLowerCase();
const isCount = (n) => Number.isInteger(n) && n >= 0;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const commentOf = (resource) => strings(resource?.spec?.rdfs?.comment)[0] ?? '';

// Numbers in an ID sort as numbers, so u6 comes before u20.
const collator = new Intl.Collator('en', { numeric: true });
const compare = (a = '', b = '') => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
const byItem = (a, b) => compare(a.member, b.member) || (a.claim === undefined) - (b.claim === undefined) || compare(a.claim ?? a.unit, b.claim ?? b.unit);

const byStatement = (a, b) => compare(a.statement, b.statement);

function sortedKeys(value) {
  if (Array.isArray(value)) return value.map(sortedKeys);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((k) => [k, sortedKeys(value[k])]));
}

const ITEM_KEYS = ['question', 'member', 'claim', 'unit', 'answer', 'reason', 'judged', 'judgedBy', 'corrected', 'correction', 'omissions', 'names'];
const inOrder = (items) => items
  .map((i) => Object.fromEntries(ITEM_KEYS.filter((k) => i[k] !== undefined).map((k) => [k, sortedKeys(i[k])])))
  .sort(byItem);

// Why no figure of the assessment can be used, or undefined when it is for the current corpus.
function unusable(assessment, { namespace, corpus }) {
  if (!assessment) return "eval hasn't assessed this corpus";
  const against = assessment.spec?.eval?.againstCorpus;
  if (!against?.name) return "the assessment doesn't say which corpus it is for";
  if (lc(against.name) !== lc(corpus) || lc(against.namespace ?? namespace) !== lc(namespace))
    return `the assessment is for ${against.name}, and the current corpus is ${corpus}`;
  return undefined;
}

function figuresOf(assessment, unknown) {
  if (unknown) return Object.fromEntries(['completeness', 'fidelity', 'skipRate', 'accountedFor', 'statements'].map((f) => [f, { unknown }]));
  const e = assessment.spec.eval;
  const said = commentOf(assessment);
  const left = (figure) => ({ unknown: said.startsWith(NO_FIGURES) ? said.slice(NO_FIGURES.length)
    : figure === 'completeness' && said.startsWith(NOT_COMPLETE) ? said.slice(NOT_COMPLETE.length) : 'the assessment leaves it out' });
  const sum = (names) => names.reduce((n, name) => n + e[name], 0);
  const share = (figure, counted, rest) => {
    const all = [...counted, ...rest];
    if (typeof e[figure] !== 'number' || !all.every((name) => isCount(e[name]))) return left(figure);
    return { value: e[figure], of: sum(all), count: sum(counted) };
  };
  const count = (name) => (isCount(e[name]) ? e[name] : left(name));
  // Eval gives fidelity as two counts, and no share.
  const fidelity = !isCount(e.claimsChecked) || !isCount(e.claimsFaithful) ? left('fidelity')
    : e.claimsChecked === 0 ? { unknown: 'no claim has a current Verdict' }
      : { value: Number((e.claimsFaithful / e.claimsChecked).toFixed(6)), of: e.claimsChecked, count: e.claimsFaithful };
  return {
    completeness: share('completeness', ['unitsCaptured'], ['unitsClaimed', 'unitsGap', 'unitsUnexamined']),
    fidelity,
    skipRate: share('skipRate', ['unitsSkipped'], ['unitsCaptured', 'unitsClaimed', 'unitsGap', 'unitsUnexamined']),
    accountedFor: share('accountedFor', ['unitsCaptured', 'unitsClaimed'], ['unitsGap', 'unitsUnexamined']),
    statements: { assessed: count('statementsAssessed'), accepted: count('statementsAccepted'), heldBack: count('gatesHeldBack') },
  };
}

const statementOf = (a) => a.spec?.eval?.assesses?.name ?? String(a.metadata?.name).replace(/-assessment$/, '');
const gateOf = (a) => lc(a.spec?.eval?.gate?.name);
const isHeld = (a) => !!a.spec?.eval?.evidenceGate;

// The Statements of claims that stayed which have no status, because the update took it away until their check. Their
// Assessments say what eval gave before, until it scores them again.
function suspendedIn(s) {
  const claims = new Set(s.members.flatMap((m) => m.ledger.units.flatMap((u) => (u.stays?.claims ?? []).map((c) => `${m.ref.name}\0${c}`))));
  return new Set(s.statements.filter((x) => claims.has(`${x.member}\0${x.claim}`) && !isType(x.predicate)).map((x) => lc(x.name)).filter((n) => !s.statuses.has(n)));
}

// A note for each count of eval's that the Verdicts, the ledgers or the Assessments no longer give.
function disagreements(assessment, units, summary, assessments, suspended) {
  const e = assessment.spec.eval;
  const state = (name) => units.filter((u) => u.state === name).length;
  const now = [
    ['claimsChecked', 'claims checked', summary.claims.checked],
    ['claimsFaithful', 'claims that say what their passages say', summary.claims.passed],
    ['unitsCaptured', 'units with nothing left out', state('captured') + summary.units.passed],
    ['unitsClaimed', 'units claimed and not found complete', state('claimed') - summary.units.passed],
    ['unitsSkipped', 'units skipped', state('skipped')],
    ['unitsGap', 'units with a gap', state('gap')],
    ['unitsUnexamined', 'units unexamined', state('unexamined')],
    ['statementsAssessed', 'Statements assessed', assessments.length],
    ['statementsAccepted', 'Statements accepted', assessments.filter((a) => gateOf(a) === 'auto-accepted' && !suspended.has(lc(statementOf(a)))).length],
    ['gatesHeldBack', 'Statements held back', assessments.filter(isHeld).length],
  ];
  const notes = now.filter(([name, , n]) => isCount(e[name]) && e[name] !== n)
    .map(([name, what, n]) => `Eval's count of ${what} is ${e[name]}. What is stored now gives ${n}.`);
  if (notes.length) notes.push(`Where the counts differ, eval may not have rescored since a change. Eval and the toolkit also count a few items differently, such as a text ${TOO_LONG}, and a rescore leaves that difference.`);
  return notes;
}

function heldBackOf(assessments) {
  return assessments.filter(isHeld).map((a) => {
    const said = commentOf(a);
    const at = said.lastIndexOf(HELD);
    return { statement: statementOf(a), reason: at < 0 ? 'no reason is recorded' : said.slice(at + HELD.length) };
  }).sort(byStatement);
}

// The status by which a person decided a Statement, or undefined. Only these two do, as eval has it: a draft waits for a
// person, and a status that isn't context's own means nothing here.
const DECIDED = new Set(['context:accepted', 'context:published']);
export function decidedAs(statuses, statement) {
  const status = statuses.get(lc(statement));
  return DECIDED.has(lc(status)) ? status : undefined;
}

// The Statements that eval asks a person about, until a person has decided.
function escalatedOf(assessments, statuses) {
  return assessments.filter((a) => gateOf(a) === 'escalated' && !decidedAs(statuses, statementOf(a)))
    .map((a) => ({ statement: statementOf(a), ...(commentOf(a) && { reason: commentOf(a) }) })).sort(byStatement);
}

// The figures as a list, with each count of the Statements on its own.
function flat({ statements, ...shares }) {
  const each = ['assessed', 'accepted', 'heldBack'].map((k) => [`statements.${k}`, statements.unknown ? statements : statements[k]]);
  return [...Object.entries(shares), ...each];
}

const same = (a, b) => (a?.unknown && b?.unknown ? true : JSON.stringify(sortedKeys(a)) === JSON.stringify(sortedKeys(b)));
const usable = (r) => !!r?.figures?.statements && Array.isArray(r.faults) && Array.isArray(r.gaps);

function changesOf(previous, report, s) {
  const before = new Map(flat(previous.figures));
  const ordered = (f) => (f && typeof f === 'object' && !f.unknown ? { value: f.value, of: f.of, count: f.count } : f);
  const figures = flat(report.figures)
    .filter(([figure, to]) => before.get(figure) !== undefined && !same(before.get(figure), to))
    .map(([figure, to]) => ({ figure, from: ordered(before.get(figure)), to }));
  const id = (i) => JSON.stringify([i.member, i.claim ?? null, i.unit ?? null]);
  // A closed fault has not always passed, and a closed gap isn't always filled. This says what else became of the item.
  const waiting = new Map([...report.unchecked.map((i) => [id(i), 'unchecked']), ...report.unsure.map((i) => [id(i), 'unsure'])]);
  const claims = new Set(corpusItems(s).filter((i) => i.claim !== undefined).map(id));
  const became = (i) => {
    if (waiting.has(id(i))) return waiting.get(id(i));
    if (i.claim !== undefined) return claims.has(id(i)) ? undefined : 'removed';
    const unit = s.members.find((m) => m.ref.name === i.member)?.ledger.units.find((u) => u.id === i.unit);
    if (!unit) return 'removed';
    return unit.state === 'gap' || unit.state === 'skipped' ? unit.state : undefined;
  };
  // Where each item of the last report is now. A unit's ID is its place and a digest of its words, so one that only moved
  // still ends the same. Of several with the same words, it is the nearest that no other item is at.
  const placed = (was) => {
    const unitsOf = new Map(s.members.map((m) => [m.ref.name, m.ledger.units.map((u) => u.id)]));
    const split = (unit) => { const [, n, words] = /^u(\d+)-(.+)$/.exec(unit) ?? []; return { n: Number(n), words }; };
    const isHere = (i) => i.unit === undefined || !!unitsOf.get(i.member)?.includes(i.unit);
    const taken = new Set(was.filter(isHere).map(id));
    return new Map([...was].sort(byItem).map((i) => {
      if (isHere(i)) return [i, i];
      const { n, words } = split(i.unit);
      const [next] = (unitsOf.get(i.member) ?? []).filter((u) => words && split(u).words === words && !taken.has(id({ member: i.member, unit: u })))
        .sort((a, b) => Math.abs(split(a).n - n) - Math.abs(split(b).n - n));
      if (!next) return [i, i];
      taken.add(id({ member: i.member, unit: next }));
      return [i, { ...i, unit: next }];
    }));
  };
  const moved = (what, was, is) => {
    const now = placed(was);
    const old = new Set([...now.values()].map(id));
    const current = new Set(is.map(id));
    const entry = (how, i, now) => ({ [what]: how, member: i.member, ...(i.claim !== undefined ? { claim: i.claim } : { unit: i.unit }),
      ...(i.reason !== undefined && { reason: i.reason }), ...(now && { now }) });
    return [
      ...is.filter((i) => !old.has(id(i))).map((i) => entry('new', i)),
      ...[...was].sort(byItem).filter((i) => !current.has(id(now.get(i)))).map((i) => entry('closed', i, became(now.get(i)))),
    ];
  };
  return [...figures, ...moved('fault', previous.faults, report.faults), ...moved('gap', previous.gaps, report.gaps)];
}

// A share as a percentage. One that isn't quite all, or quite nothing, never reads as if it were.
function percent(value) {
  const p = Number((value * 100).toFixed(1));
  if (value < 1 && p >= 100) return 'over 99.9%';
  if (value > 0 && p === 0) return 'under 0.1%';
  return `${p}%`;
}

const NAMES = { completeness: 'Completeness', fidelity: 'Fidelity', skipRate: 'Skipped', accountedFor: 'Accounted for',
  'statements.assessed': 'Statements assessed', 'statements.accepted': 'Statements accepted', 'statements.heldBack': 'Statements held back' };

function figureLines({ figures: f, unchecked }, unassessed, claimed) {
  const none = (n, one) => (n ? plural(n, one) : 'none');
  const units = `Not checked: ${none(unchecked.filter((u) => u.unit !== undefined).length, 'unit')}.`;
  const claims = `Not checked: ${none(unchecked.filter((u) => u.claim !== undefined).length, 'claim')}.`;
  const line = (figure, what, beside) => {
    const { unknown, value, of, count } = f[figure];
    return `- ${NAMES[figure]}: ${unknown ? `unknown. Why: ${unknown}` : `${percent(value)} (${count} of ${of} ${what})`}. ${beside}`;
  };
  const s = f.statements;
  const number = (n) => (n.unknown ? `unknown (${n.unknown})` : n);
  const statements = s.unknown ? `unknown. Why: ${s.unknown}`
    : `${number(s.accepted)} of ${number(s.assessed)} assessed are accepted. Held back by the checks: ${number(s.heldBack)}`;
  return [
    line('completeness', 'units in scope have nothing left out', units),
    line('fidelity', 'checked claims say what their passages say', claims),
    line('accountedFor', 'units in scope are captured or claimed', units),
    line('skipRate', 'units are left out on purpose', 'No check judges a skipped unit.'),
    `- Statements: ${statements}. Not assessed: ${unassessed || 'none'} of the ${claimed} Statements that have a claim.`,
  ];
}

const shown = (f) => (typeof f === 'number' ? String(f) : f.unknown ? 'unknown' : `${percent(f.value)} (${f.count} of ${f.of})`);
const NOW = {
  unchecked: ['now unchecked', 'It is now unchecked.'],
  unsure: ['now unsure', 'The check is now unsure of it.'],
  gap: ['now a gap', 'It is now recorded as a gap.'],
  skipped: ['now skipped', 'It is now skipped.'],
  removed: ['removed', 'No check judges it any more, or it is gone.'],
};
const sentence = (text) => (/[.!?]["”’)]*$/.test(text) ? text : `${text}.`);

const FIRST = 30; // how much of a passage names it
const HINT = 180; // how much of a correction is shown that only some runs gave
const SHOWN = 300; // how much of a judge's reason is shown when it says nothing that can be put right
function cut(text, most) {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length <= most) return line;
  const part = line.slice(0, most);
  return `${part.slice(0, Math.max(part.lastIndexOf(' '), most / 2)).replace(/[\s,;:.]+$/, '')}...`;
}

// As cut, and says so, because a correction can end in dots of its own.
const shorten = (text, most) => (text.length > most ? `${cut(text, most)} (shortened)` : text);

// Names an item as a person can find it: by its passage's first words. The member is left out when there is only one.
function namer(s) {
  const members = new Map(s.members.map((m) => {
    const holders = new Map();
    for (const u of m.ledger.units) for (const c of u.claims ?? []) if (!holders.has(c)) holders.set(c, u);
    return [m.ref.name, { points: Array.from(m.source), units: new Map(m.ledger.units.map((u) => [u.id, u])), holders }];
  }));
  const holder = (member, claim) => members.get(member)?.holders.get(claim);
  const name = ({ member, claim, unit }) => {
    const m = members.get(member);
    const u = claim === undefined ? m?.units.get(unit) : holder(member, claim);
    const words = u?.range && cut(m.points.slice(...u.range).join(''), FIRST);
    return (members.size > 1 ? `${member}, ` : '') + (claim === undefined ? `unit ${unit}` : `claim ${claim}${u ? ` in unit ${u.id}` : ''}`) + (words ? `, "${words}"` : '');
  };
  return { name, holder };
}

// An unsure item's reason has one answer for each verdict, joined by " / ". Each opens with its verdict.
const NEXT_RUN = / \/ (?=[\s*]*(?:entailed|overstated|unsupported|contradicted|complete|incomplete)[\s*]*[:.,])/i;
const squash = (text) => text.toLowerCase().split(/[\s.*]+/).filter(Boolean).join(' ');

// What a judge would have put right: a correction, or the words left out. A fault has them stored. An unsure item has them only
// in the lines of its reason, and its runs can differ: another says so. A judge writes "none" when nothing can be put right.
function remedies({ answer, correction, omissions, reason = '' }) {
  const runs = answer === undefined ? reason.split(NEXT_RUN) : [reason];
  const found = correction !== undefined ? [correction] : runs.flatMap((r) => /^[\s*]*correction[\s*]*:[\s*]*(.+)$/im.exec(r)?.[1].trim() ?? []);
  const said = found.filter((c) => !['', 'none'].includes(squash(c)));
  const left = Array.isArray(omissions) ? omissions
    : runs.flatMap((r) => [...r.matchAll(/^\s*-\s*[a-z]+\s*\|\s*"([^"]+)"\s*\|\s*(.+)$/gim)]).map(([, words, add]) => ({ words, add: add.trim() }));
  return { correction: said[0], another: new Set(said.map(squash)).size > 1, left };
}

// One fault or unsure item on a line. A person's words are given whole. A judge's are what to put right, or else the start of
// its reason: the data has all of it.
function judged(i, name) {
  const reason = i.reason ?? i.answer ?? 'unsure';
  if (i.judgedBy === 'person') return `- ${name}: ${i.claim !== undefined ? 'a person found it wrong' : 'a person found something missing'}: ${reason}${i.corrected ? ` ${i.corrected}` : ''}`;
  const { correction, another, left } = remedies(i);
  const votes = /^unsure: (.*? runs said [^.]*\.)/.exec(reason)?.[1];
  const counts = votes?.replace(/ of \d+ runs/, '').replace(/\bentailed\b/g, 'supported');
  const [lead, perhaps] = i.answer === undefined ? [counts ?? 'the runs differ.', 'Perhaps '] : [`${i.answer}.`, ''];
  const says = (text) => (perhaps ? perhaps + text : text[0].toUpperCase() + text.slice(1));
  const what = correction ? says(`it should say: ${perhaps ? shorten(sentence(correction), HINT) : sentence(correction)}${another ? ' Another run gives another correction.' : ''}`)
    : left.length ? `${says('left out:')} ${left.map((o) => `"${o.words}". ${sentence(o.add)}`).join(' ')}`
      : cut(reason.replace(new RegExp(`^${i.answer ?? 'unsure'}: `), '').replace(votes ?? '', ''), SHOWN);
  const names = Object.entries(i.names ?? {}).filter(([n]) => what.split(n).slice(1).some((after) => !/^\d/.test(after))).map(([n, is]) => ` ${n} is ${is}.`).join('');
  return `- ${name}: ${lead}${what && what !== i.answer ? ` ${what}` : ''}${names}`;
}

// What is held back, one entry for each passage and reason, in the order of the source: { place, reason, status, count, long }.
// long says that no check can judge it, whatever eval gives as the reason.
function heldGroups(report, s, statuses, { name, holder }) {
  const of = new Map(s.statements.map((x) => [lc(x.name), x]));
  const long = new Set(report.unchecked.filter((u) => u.reason === TOO_LONG).map((u) => `${u.member}\0${u.claim ?? u.unit}`));
  const groups = new Map();
  for (const { statement, reason } of report.heldBack) {
    const { member, claim } = of.get(lc(statement)) ?? {};
    const unit = holder(member, claim)?.id;
    const status = decidedAs(statuses, statement);
    const isLong = [...reason.matchAll(/(?:claim|unit) (\S+)/g)].some(([, id]) => long.has(`${member}\0${id}`));
    const parts = reason.split(/ and (?=(?:claim|unit) )/)
      .map((p) => p.replace(/^((?:claim|unit) (\S+)).*$/s, (all, what, id) => {
        if (!long.has(`${member}\0${id}`)) return all;
        return / (?:has not been checked|has changed since its check)$/.test(all) ? `${what} is too long for a check` : `${all}, and is now too long for a check`;
      }))
      .map((p, n) => (unit && p.startsWith(`unit ${unit} `) ? `${n ? 'the passage' : 'it'} ${p.slice(unit.length + 6)}` : p))
      .map((p) => p.replace(/^(.+?) was found unsure/, 'the check is unsure of $1').replace(/^(the check is unsure of .*), and is now/, '$1, which is now'))
      .map((p) => sentence(p.charAt(0).toUpperCase() + p.slice(1))).join(' ');
    const k = JSON.stringify([member, unit, parts, status]);
    const g = groups.get(k) ?? { member, unit, place: unit ? name({ member, unit }) : 'in no passage', reason: parts, status, long: isLong, count: 0 };
    g.count += 1;
    groups.set(k, g);
  }
  return [...groups.values()].sort((a, b) => (a.unit === undefined) - (b.unit === undefined) || compare(a.member, b.member) || compare(a.unit, b.unit) || compare(a.reason, b.reason));
}

// The passages that kept their earlier claims because an update couldn't use the new answer, until those claims and the passage
// pass. One that is only too long for a check is listed as that.
function stayedIn(s, summary) {
  const open = new Set([...summary.faults, ...summary.unsure, ...summary.unchecked.filter((u) => u.reason !== TOO_LONG)].map((i) => `${i.member}\0${i.claim ?? i.unit}`));
  return s.members.flatMap((m) => m.ledger.units.filter((u) => u.stays && [u.id, ...u.stays.claims].some((id) => open.has(`${m.ref.name}\0${id}`)))
    .map((u) => ({ member: m.ref.name, unit: u.id, claims: u.stays.claims, reason: u.stays.reason }))).sort(byItem);
}

// The report as its owner reads it: what needs a person, the figures, what changed, then each list. The data beside it has
// each reason whole and each Statement's name.
function written(report, { snapshot: s, previous, unassessed, claimed, statuses }) {
  const { namespace, corpus, notes, faults, unsure, unchecked, gaps, heldBack, escalated, sample, misses, changes } = report;
  const names = namer(s);
  const { name } = names;
  const groups = heldGroups(report, s, statuses, names);
  const out = ['', 'Figures, as eval gives them:', ...figureLines(report, unassessed, claimed)];
  if (notes.length) out.push('', 'Notes:', ...notes.map((n) => `- ${n}`));

  if (sample) {
    const { answered, left, misses, notShown } = sample;
    out.push('', `Sample that a person checks: ${answered} of ${plural(answered + left, 'passage')} answered, ${misses ? plural(misses, 'miss', 'misses') : 'no misses'}.${notShown.length ? ` ${notShown.length} more can't be shown.` : ''}`);
  }

  if (misses?.total) {
    const by = [...Object.entries(misses.causes), ['none named', misses.unnamed]].filter(([, n]) => n).map((x) => x.join(' ')).join(', ');
    out.push('', `Misses that a person confirmed, repaired or not: ${misses.total}. By cause: ${by}.`);
  }

  const items = changes.filter((c) => !c.figure);
  if (!previous) out.push('', 'Changed: no earlier report to compare with.');
  else if (!changes.length) out.push('', 'Changed since the last kept report: nothing.');
  else {
    out.push('', 'Changed since the last kept report:');
    for (const c of changes) if (c.figure) out.push(`- ${NAMES[c.figure]}: ${shown(c.from)} to ${shown(c.to)}`);
    const tally = [['New faults', 'fault', 'new'], ['Closed faults', 'fault', 'closed'], ['New gaps', 'gap', 'new'], ['Closed gaps', 'gap', 'closed']]
      .map(([label, what, how]) => [label, items.filter((c) => c[what] === how)]).filter(([, list]) => list.length);
    const rest = (list) => Object.keys(NOW).map((k) => [list.filter((c) => c.now === k).length, NOW[k][0]]).filter(([n]) => n).map((x) => x.join(' ')).join(', ');
    if (tally.length) out.push(`- ${tally.map(([label, list]) => `${label}: ${list.length}${rest(list) && ` (${rest(list)})`}.`).join(' ')}`);
  }

  const waiting = (long) => ({ length: groups.filter((g) => !g.status && g.long === long).reduce((n, g) => n + g.count, 0) });
  const tooLong = unchecked.filter((u) => u.reason === TOO_LONG);
  const unread = unchecked.filter((u) => u.reason === UNACCOUNTED);
  const needs = [
    [escalated, 'Statement escalated', 'Statements escalated', 'the evidence is inconclusive, so accept or reject each one'],
    [faults.filter((f) => f.corrected), 'fault that a person has since corrected', 'faults that a person has since corrected', 'overrule_verdict clears it'],
    [faults.filter((f) => !f.corrected), 'fault', 'faults', 'repair the claims, or overrule the check if it is wrong'],
    [unsure, 'unsure item', 'unsure items', 'read the passage and decide'],
    [gaps.filter(isUnanswered), 'passage not answered yet', 'passages not answered yet', 'give the file of its source again'],
    [gaps.filter((g) => !isUnanswered(g)), 'gap', 'gaps', 'say what the source means, or accept that it is missing'],
    [report.leftOut ?? [], 'passage whose brief left something out', 'passages whose briefs left something out', 'read what was left out beside its claims, and correct or clear it in a repair'],
    [waiting(false), 'Statement held back', 'Statements held back', 'each waits until its claim and its passage pass a check, or a person accepts it'],
    [waiting(true), 'Statement held back whose passage or claim is too long for a check', 'Statements held back whose passages or claims are too long for a check', `only a person can accept or reject ${waiting(true).length === 1 ? 'it' : 'them'}`],
    [tooLong, 'item too long for a check', 'items too long for a check', 'read the passage beside its claims, and accept or reject the Statements'],
    [unread, 'passage that nothing accounts for yet', 'passages that nothing accounts for yet', 'have the source ingested to its end'],
    [unchecked.filter((u) => !tooLong.includes(u) && !unread.includes(u)), 'item not checked', 'items not checked', 'request a check, or read why it could not run'],
  ].filter(([list]) => list.length);
  const asks = needs.map(([list, one, many, what]) => `- ${plural(list.length, one, many)}: ${what}.`);
  if (sample?.left) asks.push(`- ${plural(sample.left, 'passage')} to check: read each one of the sample and say what is missing, if anything.`);
  for (const o of sample?.open ?? []) {
    asks.push(`- ${itemName(o)} is ${o.state === 'wrong-skip' ? 'skipped' : 'recorded as captured'}, and a person found something missing: ${sentence(o.reason ?? 'no reason is recorded')} Repair it.`);
  }
  out.unshift(`The report on ${corpus} in ${namespace}.`, '', ...(asks.length ? ['Needs a person:', ...asks] : ['Needs a person: nothing.']));

  if (items.length) {
    const id = (c) => `${s.members.length > 1 ? `${c.member}, ` : ''}${c.claim !== undefined ? `claim ${c.claim}` : `unit ${c.unit}`}`;
    const fresh = (what) => items.filter((c) => c[what] === 'new');
    out.push('', 'New and closed:');
    for (const what of ['fault', 'gap']) if (fresh(what).length) out.push(`- New ${what}s, listed below: ${fresh(what).map(id).join(', ')}.`);
    const line = (c) => `- closed ${c.fault ? 'fault' : 'gap'}, ${name(c)}: ${sentence(cut(c.reason ?? 'no reason is recorded', SHOWN / 2))}${c.now ? ` ${NOW[c.now][1]}` : ''}`;
    out.push(...items.filter((c) => (c.fault ?? c.gap) === 'closed').map(line));
  }
  if (escalated.length) out.push('', 'Escalated:', ...escalated.map((x) => `- ${x.statement}${x.reason ? `: ${x.reason}` : ''}`));
  if (faults.length) out.push('', 'Faults:', ...faults.map((f) => judged(f, name(f))));
  if (unsure.length) out.push('', 'Unsure, because the runs of the check differ:', ...unsure.map((u) => judged(u, name(u))));
  if (groups.length) {
    out.push('', 'Held back by the checks, by passage:', ...groups.map((g) => `- ${g.place}: ${plural(g.count, 'Statement')}. ${g.reason}${g.status ? ` Decided by a person: ${g.status}.` : ''}`));
  }
  if (report.leftOut) out.push('', 'Left out of a brief for want of room:', ...report.leftOut.map((x) => `- ${itemName(x)}: ${x.reason}.`));
  if (sample?.notShown.length) out.push('', "Passages that can't be shown:", ...sample.notShown.map((n) => `- ${itemName(n)}: ${n.reason}`));
  if (unchecked.length) out.push('', 'Not checked:', ...unchecked.map((u) => `- ${name(u)}: ${u.reason === TOO_LONG ? 'too long for a check' : u.reason}`));
  if (gaps.length) out.push('', 'Gaps:', ...gaps.map((g) => `- ${name(g)}: ${gapReason(g)}`));
  if (report.stayed) {
    out.push('', "Passages that kept their earlier claims, because the new answer couldn't be used. After their check, only a fault needs you:",
      ...report.stayed.map((x) => `- ${name(x)}: ${sentence(cut(x.reason, SHOWN / 2))}`));
  }
  if (faults.length || unsure.length) out.push('', 'To repair them, use chth-ctx-ingest: "Repair after a check".');
  if (faults.length || unsure.length || heldBack.length || report.stayed) {
    out.push('', `This text is shortened. The data of \`corpus report\`, or of \`corpus_report\`, has the name of each Statement held back in \`heldBack\`, and each whole reason in ${report.stayed ? '`faults`, `unsure` and `stayed`' : '`faults` and `unsure`'}.`);
  }
  return out.join('\n') + '\n';
}

// summary is corpusSummary's result, assessment the CorpusAssessment or undefined, assessments the namespace's
// Assessments, previous the last kept report or undefined, sample what drawSample returned, open what
// openMisses did, spotChecks every stored SpotCheck, to count the misses by cause, and unsettled a note that eval hasn't
// caught up with the Verdicts.
export function corpusReport({ snapshot: s, summary, assessment, assessments: given = [], previous, sample, open = [], spotChecks, unsettled }) {
  const unknown = unusable(assessment, s);
  const units = s.members.flatMap((m) => m.ledger.units.map((u) => ({ ...u, member: m.ref.name })));
  const assessments = [...new Map(given.map((a) => [lc(statementOf(a)), a])).values()];
  // A unit that nothing accounts for isn't an item of the check, so the summary doesn't list it. Eval counts it as unchecked.
  const unexamined = units.filter((u) => u.state === 'unexamined')
    .map((u) => ({ question: 'complete', member: u.member, unit: u.id, reason: UNACCOUNTED }));
  const leftOut = s.members.flatMap((m) => stillLeftOut(m.ledger.units).map((x) => ({ member: m.ref.name, ...x }))).sort(byItem);
  const stayed = stayedIn(s, summary);
  const report = {
    namespace: s.namespace, corpus: s.corpus, figures: figuresOf(assessment, unknown),
    notes: unknown ? [`No figure is given: ${unknown}.`] : disagreements(assessment, units, summary, assessments, suspendedIn(s)),
    faults: inOrder(summary.faults), unsure: inOrder(summary.unsure), unchecked: inOrder([...summary.unchecked, ...unexamined]), gaps: inOrder(summary.gaps),
    heldBack: heldBackOf(assessments), escalated: escalatedOf(assessments, s.statuses),
    ...(leftOut.length && { leftOut }),
    ...(stayed.length && { stayed }),
    ...(sample && { sample: { size: sample.size, clean: sample.clean, answered: sample.answered, left: sample.left, misses: sample.misses, open, notShown: sample.notShown } }),
    ...(spotChecks && { misses: missCounts(spotChecks, s.namespace) }),
  };
  if (unsettled) report.notes.push(unsettled);
  const last = usable(previous) ? previous : undefined;
  if (previous !== undefined && !last) report.notes.push("The last kept report can't be used, so nothing is compared with it.");
  report.changes = last ? changesOf(last, report, s) : [];
  const assessed = new Set(assessments.map((a) => lc(statementOf(a))));
  const unassessed = s.statements.filter((x) => !assessed.has(lc(x.name))).length;
  return { ...report, text: written(report, { snapshot: s, previous: last, unassessed, claimed: s.statements.length, statuses: s.statuses }) };
}
