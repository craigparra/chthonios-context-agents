import { strings } from './snapshot.js';
import { itemName, writtenLists } from './summary.js';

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

function sortedKeys(value) {
  if (Array.isArray(value)) return value.map(sortedKeys);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((k) => [k, sortedKeys(value[k])]));
}

const ITEM_KEYS = ['question', 'member', 'claim', 'unit', 'answer', 'reason', 'judged', 'correction', 'omissions'];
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

// A note for each count of eval's that the Verdicts, the ledgers or the Assessments no longer give.
function disagreements(assessment, units, summary, heldBack) {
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
    ['gatesHeldBack', 'Statements held back', heldBack.length],
  ];
  return now.filter(([name, , n]) => isCount(e[name]) && e[name] !== n)
    .map(([name, what, n]) => `Eval's count of ${what} is ${e[name]}. What is stored now gives ${n}. Eval may not have rescored since a change.`);
}

const statementOf = (a) => a.spec?.eval?.assesses?.name ?? String(a.metadata?.name).replace(/-assessment$/, '');

function heldBackOf(assessments) {
  const held = new Map();
  for (const a of assessments) {
    if (!a.spec?.eval?.evidenceGate) continue;
    const said = commentOf(a);
    const at = said.lastIndexOf(HELD);
    held.set(statementOf(a), at < 0 ? 'no reason is recorded' : said.slice(at + HELD.length));
  }
  return [...held].map(([statement, reason]) => ({ statement, reason })).sort((a, b) => compare(a.statement, b.statement));
}

// The figures as a list, with each count of the Statements on its own.
function flat({ statements, ...shares }) {
  const each = ['assessed', 'accepted', 'heldBack'].map((k) => [`statements.${k}`, statements.unknown ? statements : statements[k]]);
  return [...Object.entries(shares), ...each];
}

const same = (a, b) => (a?.unknown && b?.unknown ? true : JSON.stringify(sortedKeys(a)) === JSON.stringify(sortedKeys(b)));
const usable = (r) => !!r?.figures?.statements && Array.isArray(r.faults) && Array.isArray(r.gaps);

function changesOf(previous, report) {
  const before = new Map(flat(previous.figures));
  const ordered = (f) => (f && typeof f === 'object' && !f.unknown ? { value: f.value, of: f.of, count: f.count } : f);
  const figures = flat(report.figures)
    .filter(([figure, to]) => before.get(figure) !== undefined && !same(before.get(figure), to))
    .map(([figure, to]) => ({ figure, from: ordered(before.get(figure)), to }));
  const id = (i) => JSON.stringify([i.member, i.claim ?? null, i.unit ?? null]);
  // A closed fault has not always passed: its claim can have changed since, and wait for a check.
  const state = new Map([...report.unchecked.map((i) => [id(i), 'unchecked']), ...report.unsure.map((i) => [id(i), 'unsure'])]);
  const moved = (what, was, is) => {
    const [old, current] = [was, is].map((list) => new Set(list.map(id)));
    const entry = (how, i, now) => ({ [what]: how, member: i.member, ...(i.claim !== undefined ? { claim: i.claim } : { unit: i.unit }),
      ...(i.reason !== undefined && { reason: i.reason }), ...(now && { now }) });
    return [
      ...is.filter((i) => !old.has(id(i))).map((i) => entry('new', i)),
      ...[...was].sort(byItem).filter((i) => !current.has(id(i))).map((i) => entry('closed', i, state.get(id(i)))),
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

function figureLines({ figures: f, unchecked }, unassessed) {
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
    `- Statements: ${statements}. Not assessed: ${unassessed || 'none'}.`,
  ];
}

const shown = (f) => (typeof f === 'number' ? String(f) : f.unknown ? 'unknown' : `${percent(f.value)} (${f.count} of ${f.of})`);
const NOW = { unchecked: ' It is now unchecked.', unsure: ' The check is now unsure of it.' };

// The lead is at most a page: the figures, what changed and what needs a person, as counts. The lists follow in full.
function written(report, { previous, unassessed }) {
  const { namespace, corpus, notes, faults, unsure, unchecked, gaps, heldBack, changes } = report;
  const out = [`The report on ${corpus} in ${namespace}.`, '', 'Figures, as eval gives them:', ...figureLines(report, unassessed)];
  if (notes.length) out.push('', 'Notes:', ...notes.map((n) => `- ${n}`));

  const items = changes.filter((c) => !c.figure);
  if (!previous) out.push('', 'Changed: no earlier report to compare with.');
  else if (!changes.length) out.push('', 'Changed since the last kept report: nothing.');
  else {
    out.push('', 'Changed since the last kept report:');
    for (const c of changes) if (c.figure) out.push(`- ${NAMES[c.figure]}: ${shown(c.from)} to ${shown(c.to)}`);
    const tally = [['New faults', 'fault', 'new'], ['Closed faults', 'fault', 'closed'], ['New gaps', 'gap', 'new'], ['Closed gaps', 'gap', 'closed']]
      .map(([label, what, how]) => [label, items.filter((c) => c[what] === how).length]).filter(([, n]) => n);
    if (tally.length) out.push(`- ${tally.map(([label, n]) => `${label}: ${n}.`).join(' ')}`);
  }

  const needs = [
    [faults, 'fault', 'faults', 'repair the claims, or overrule the check if it is wrong'],
    [unsure, 'unsure item', 'unsure items', 'read the passage and decide'],
    [gaps, 'gap', 'gaps', 'say what the source means, or accept that it is missing'],
    [heldBack, 'Statement held back', 'Statements held back', 'each waits for its claim to pass a check, or for a person to accept it'],
    [unchecked, 'item not checked', 'items not checked', 'request a check, or read why it could not run'],
  ].filter(([list]) => list.length);
  if (needs.length) out.push('', 'Needs a person:', ...needs.map(([list, one, many, what]) => `- ${plural(list.length, one, many)}: ${what}.`));
  else out.push('', 'Needs a person: nothing.');

  if (items.length) {
    const line = (c) => `- ${c.fault ?? c.gap} ${c.fault ? 'fault' : 'gap'}, ${itemName(c)}: ${c.reason ?? 'no reason is recorded'}${NOW[c.now] ?? ''}`;
    out.push('', 'New and closed:', ...items.map(line));
  }
  if (heldBack.length) out.push('', 'Held back by the checks:', ...heldBack.map((h) => `- ${h.statement}: ${h.reason}`));
  out.push(...writtenLists({ faults, unsure, unchecked, gaps }));
  return out.join('\n') + '\n';
}

// summary is corpusSummary's result, assessment the CorpusAssessment or undefined, assessments the namespace's
// Assessments, and previous the last kept report or undefined.
export function corpusReport({ snapshot: s, summary, assessment, assessments = [], previous }) {
  const unknown = unusable(assessment, s);
  const units = s.members.flatMap((m) => m.ledger.units.map((u) => ({ ...u, member: m.ref.name })));
  const heldBack = heldBackOf(assessments);
  // A unit that nothing accounts for isn't an item of the check, so the summary doesn't list it. Eval counts it as unchecked.
  const unexamined = units.filter((u) => u.state === 'unexamined')
    .map((u) => ({ question: 'complete', member: u.member, unit: u.id, reason: 'the ledger says that nothing accounts for it yet' }));
  const report = {
    namespace: s.namespace, corpus: s.corpus, figures: figuresOf(assessment, unknown),
    notes: unknown ? [`No figure is given: ${unknown}.`] : disagreements(assessment, units, summary, heldBack),
    faults: inOrder(summary.faults), unsure: inOrder(summary.unsure), unchecked: inOrder([...summary.unchecked, ...unexamined]), gaps: inOrder(summary.gaps),
    heldBack,
  };
  const last = usable(previous) ? previous : undefined;
  if (previous !== undefined && !last) report.notes.push("The last kept report can't be used, so nothing is compared with it.");
  report.changes = last ? changesOf(last, report) : [];
  const assessed = new Set(assessments.map((a) => lc(statementOf(a))));
  const unassessed = s.statements.filter((x) => !assessed.has(lc(x.name))).length;
  return { ...report, text: written(report, { previous: last, unassessed }) };
}
