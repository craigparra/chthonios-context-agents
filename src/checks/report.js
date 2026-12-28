import { lostReason, stillLeftOut, stillLost } from '../update/waits.js';
import { strings } from './snapshot.js';
import { corpusItems } from './work.js';
import { gapReason, isUnanswered, itemName, writtenLists } from './summary.js';
import { missCounts } from './cases.js';

// The report on a corpus: eval's figures, what the checks found, what they hold back, and what changed since the last
// kept report. The figures are eval's own, from its CorpusAssessment. Where the Verdicts and ledgers now give another
// count, the notes say so and the figure stays. Code writes it, and the same input always gives the same report.

const HELD = 'Held back by the checks: ';
const NO_FIGURES = 'No figures: ';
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

const ITEM_KEYS = ['question', 'member', 'claim', 'unit', 'answer', 'reason', 'judged', 'judgedBy', 'corrected', 'correction', 'omissions'];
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

// A note for each count of eval's that the Verdicts, the ledgers or the Assessments no longer give.
function disagreements(assessment, units, summary, assessments) {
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
    ['statementsAccepted', 'Statements accepted', assessments.filter((a) => gateOf(a) === 'auto-accepted').length],
    ['gatesHeldBack', 'Statements held back', assessments.filter(isHeld).length],
  ];
  const notes = now.filter(([name, , n]) => isCount(e[name]) && e[name] !== n)
    .map(([name, what, n]) => `Eval's count of ${what} is ${e[name]}. What is stored now gives ${n}.`);
  if (notes.length) notes.push('Where the counts differ, eval may not have rescored since a change. Eval and the toolkit also count a few items differently, such as a text over 8 KB, and a rescore leaves that difference.');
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
const sentence = (text) => (/[.!?]$/.test(text) ? text : `${text}.`);

// The lead is at most a page: the figures, what changed and what needs a person, as counts. The lists follow in full.
function written(report, { previous, unassessed, claimed, statuses }) {
  const { namespace, corpus, notes, faults, unsure, unchecked, gaps, heldBack, escalated, sample, misses, changes } = report;
  const out = [`The report on ${corpus} in ${namespace}.`, '', 'Figures, as eval gives them:', ...figureLines(report, unassessed, claimed)];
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

  const undecided = heldBack.filter((h) => !decidedAs(statuses, h.statement));
  const needs = [
    [escalated, 'Statement escalated', 'Statements escalated', 'the evidence is inconclusive, so accept or reject each one'],
    [faults.filter((f) => f.corrected), 'fault that a person has since corrected', 'faults that a person has since corrected', 'overrule_verdict clears it'],
    [faults.filter((f) => !f.corrected), 'fault', 'faults', 'repair the claims, or overrule the check if it is wrong'],
    [unsure, 'unsure item', 'unsure items', 'read the passage and decide'],
    [gaps.filter(isUnanswered), 'passage not answered yet', 'passages not answered yet', 'give the file of its source again'],
    [gaps.filter((g) => !isUnanswered(g)), 'gap', 'gaps', 'say what the source means, or accept that it is missing'],
    [report.lost ?? [], 'passage that may have lost a condition', 'passages that may have lost a condition', 'read it beside the one it cited, and correct or clear it in a repair'],
    [report.leftOut ?? [], 'passage whose brief left something out', 'passages whose briefs left something out', 'read what was left out beside its claims, and correct or clear it in a repair'],
    [undecided, 'Statement held back', 'Statements held back', 'each waits for its claim to pass a check, or for a person to accept it'],
    [unchecked, 'item not checked', 'items not checked', 'request a check, or read why it could not run'],
  ].filter(([list]) => list.length);
  const asks = needs.map(([list, one, many, what]) => `- ${plural(list.length, one, many)}: ${what}.`);
  if (sample?.left) asks.push(`- ${plural(sample.left, 'passage')} to check: read each one of the sample and say what is missing, if anything.`);
  for (const o of sample?.open ?? []) {
    asks.push(`- ${itemName(o)} is ${o.state === 'wrong-skip' ? 'skipped' : 'recorded as captured'}, and a person found something missing: ${sentence(o.reason ?? 'no reason is recorded')} Repair it.`);
  }
  if (asks.length) out.push('', 'Needs a person:', ...asks);
  else out.push('', 'Needs a person: nothing.');

  if (items.length) {
    const line = (c) => `- ${c.fault ?? c.gap} ${c.fault ? 'fault' : 'gap'}, ${itemName(c)}: ${c.now ? `${sentence(c.reason ?? 'no reason is recorded')} ${NOW[c.now][1]}` : (c.gap === 'new' ? gapReason(c) : c.reason) ?? 'no reason is recorded'}`;
    out.push('', 'New and closed:', ...items.map(line));
  }
  if (escalated.length) out.push('', 'Escalated:', ...escalated.map((x) => `- ${x.statement}${x.reason ? `: ${x.reason}` : ''}`));
  if (heldBack.length) {
    const line = ({ statement, reason }) => {
      const status = decidedAs(statuses, statement);
      return `- ${statement}: ${status ? `${sentence(reason)} Decided by a person: ${status}.` : reason}`;
    };
    out.push('', 'Held back by the checks:', ...heldBack.map(line));
  }
  if (report.lost) out.push('', 'May have lost a condition:', ...report.lost.map((x) => `- ${itemName(x)}: ${x.reason}.`));
  if (report.leftOut) out.push('', 'Left out of a brief for want of room:', ...report.leftOut.map((x) => `- ${itemName(x)}: ${x.reason}.`));
  if (sample?.notShown.length) out.push('', "Passages that can't be shown:", ...sample.notShown.map((n) => `- ${itemName(n)}: ${n.reason}`));
  out.push(...writtenLists({ faults, unsure, unchecked, gaps }));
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
    .map((u) => ({ question: 'complete', member: u.member, unit: u.id, reason: 'the ledger says that nothing accounts for it yet' }));
  const lost = s.members.flatMap((m) => stillLost(m.ledger.units).map((x) => ({ member: m.ref.name, unit: x.unit, cites: x.cites, reason: lostReason(x) }))).sort(byItem);
  const leftOut = s.members.flatMap((m) => stillLeftOut(m.ledger.units).map((x) => ({ member: m.ref.name, ...x }))).sort(byItem);
  const report = {
    namespace: s.namespace, corpus: s.corpus, figures: figuresOf(assessment, unknown),
    notes: unknown ? [`No figure is given: ${unknown}.`] : disagreements(assessment, units, summary, assessments),
    faults: inOrder(summary.faults), unsure: inOrder(summary.unsure), unchecked: inOrder([...summary.unchecked, ...unexamined]), gaps: inOrder(summary.gaps),
    heldBack: heldBackOf(assessments), escalated: escalatedOf(assessments, s.statuses),
    ...(lost.length && { lost }),
    ...(leftOut.length && { leftOut }),
    ...(sample && { sample: { size: sample.size, clean: sample.clean, answered: sample.answered, left: sample.left, misses: sample.misses, open, notShown: sample.notShown } }),
    ...(spotChecks && { misses: missCounts(spotChecks, s.namespace) }),
  };
  if (unsettled) report.notes.push(unsettled);
  const last = usable(previous) ? previous : undefined;
  if (previous !== undefined && !last) report.notes.push("The last kept report can't be used, so nothing is compared with it.");
  report.changes = last ? changesOf(last, report, s) : [];
  const assessed = new Set(assessments.map((a) => lc(statementOf(a))));
  const unassessed = s.statements.filter((x) => !assessed.has(lc(x.name))).length;
  return { ...report, text: written(report, { previous: last, unassessed, claimed: s.statements.length, statuses: s.statuses }) };
}
