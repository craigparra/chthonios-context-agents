import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSnapshot } from '../../src/checks/snapshot.js';
import { corpusItems, verdictName } from '../../src/checks/work.js';
import { UNANSWERED, corpusSummary } from '../../src/checks/summary.js';
import { corpusReport } from '../../src/checks/report.js';
import { assessmentOf, assessmentsWith, corpusAssessment, handbookReader, member, ns, statusOf } from './handbook.js';

// The handbook's snapshot, with these status Statements too.
const snap = (statuses = []) => {
  const reader = handbookReader();
  return readSnapshot({ ...reader, async list(api, at, kind) { return [...await reader.list(api, at, kind), ...(kind === 'Statement' ? statuses : [])]; } }, ns);
};
const CORPUS = 'corpus-supplier-handbook';
const FIGURES = ['completeness', 'fidelity', 'skipRate', 'accountedFor'];

// A passing Verdict for each item, except those given: {'s02-c04': 'overstated'}. An item given undefined has none.
function verdicts(s, answers = {}) {
  return corpusItems(s).flatMap((i) => {
    const id = i.claim ?? i.unit;
    const answer = id in answers ? answers[id] : i.claim !== undefined ? 'entailed' : 'complete';
    if (answer === undefined) return [];
    return [{ metadata: { name: verdictName(i.question, i.member, id) }, spec: {
      rdfs: { comment: { value: `Because of ${id}.`, language: 'en' } },
      eval: { question: i.question, answer, sourceDigest: i.written.sourceDigest, revisions: JSON.stringify(i.written.statements), judgedText: i.written.text },
    } }];
  });
}

// The handbook with one claim at fault and one unit unchecked, as eval counts it.
const PARTIAL = { 's02-c04': 'overstated', 'u9-33de': undefined };
const COUNTS = { unitsCaptured: 20, unitsClaimed: 1, completeness: 0.869565, accountedFor: 0.913043, claimsFaithful: 23, agentChecks: 'partial' };

async function partial(change = {}) {
  const snapshot = await snap();
  return { snapshot, summary: corpusSummary(snapshot, verdicts(snapshot, PARTIAL)), assessment: corpusAssessment(COUNTS), assessments: assessmentsWith(), ...change };
}

const line = (text, start) => text.split('\n').find((l) => l.startsWith(`- ${start}`));

test("every figure is the assessment's, with its counts and what is unchecked beside it", async () => {
  const r = corpusReport(await partial());
  assert.equal(r.namespace, ns);
  assert.equal(r.corpus, CORPUS);
  assert.deepEqual(r.figures, {
    completeness: { value: 0.869565, of: 23, count: 20 },
    fidelity: { value: 0.958333, of: 24, count: 23 },
    skipRate: { value: 0, of: 23, count: 0 },
    accountedFor: { value: 0.913043, of: 23, count: 21 },
    statements: { assessed: 113, accepted: 90, heldBack: 0 },
  });
  assert.deepEqual(r.notes, []);
  assert.match(line(r.text, 'Completeness'), /87% \(20 of 23 .*Not checked: 1 unit\./);
  assert.match(line(r.text, 'Fidelity'), /95\.8% \(23 of 24 .*Not checked: none\./);
  assert.match(line(r.text, 'Accounted for'), /91\.3% \(21 of 23 .*Not checked: 1 unit\./);
  assert.match(line(r.text, 'Skipped'), /0% \(0 of 23 .*No check judges a skipped unit\./);
  assert.match(line(r.text, 'Statements'), /90 of 113 .*Not assessed: none of the \d+ Statements that have a claim\./);
});

test("a figure is quoted as eval gives it, and isn't worked out again", async () => {
  const r = corpusReport(await partial({ assessment: corpusAssessment({ ...COUNTS, completeness: 0.5 }) }));
  assert.equal(r.figures.completeness.value, 0.5);
});

test('a share just short of all, or just over nothing, is not rounded to it', async () => {
  const r = corpusReport(await partial({ assessment: corpusAssessment({ ...COUNTS, completeness: 0.9998, skipRate: 0.0002 }) }));
  assert.match(line(r.text, 'Completeness'), /over 99\.9%/);
  assert.match(line(r.text, 'Skipped'), /under 0\.1%/);
});

test('with no current assessment each figure is unknown with the reason, and nothing says 0', async () => {
  const other = corpusAssessment(COUNTS);
  other.spec.eval.againstCorpus = { ...other.spec.eval.againstCorpus, name: 'handbook-v1' };
  const unsaid = corpusAssessment(COUNTS);
  delete unsaid.spec.eval.againstCorpus;
  for (const [assessment, reason] of [[undefined, /hasn't assessed/], [other, /handbook-v1/], [unsaid, /doesn't say which corpus/]]) {
    const r = corpusReport(await partial({ assessment }));
    for (const f of [...FIGURES, 'statements']) {
      assert.deepEqual(Object.keys(r.figures[f]), ['unknown'], f);
      assert.match(r.figures[f].unknown, reason);
    }
    assert.equal(r.notes.length, 1);
    assert.doesNotMatch(r.text, /\b0\b/);
    assert.equal(r.text.match(/: unknown\. /g).length, 5);
    assert.equal(r.faults.length, 1, 'the faults come from the Verdicts, so they stay');
  }
});

test('a figure that the assessment leaves out is unknown, never 0', async () => {
  const notRun = corpusAssessment({ ...COUNTS, unitsCaptured: 0, unitsClaimed: 21, completeness: undefined, claimsChecked: 0, claimsFaithful: 0, agentChecks: 'not-run' },
    'Completeness is unknown: the independent checks have not run');
  const s = await snap();
  const r = corpusReport({ snapshot: s, summary: corpusSummary(s, []), assessment: notRun, assessments: [] });
  assert.match(r.figures.completeness.unknown, /the independent checks have not run/);
  assert.match(r.figures.fidelity.unknown, /no claim/);
  assert.equal(r.figures.accountedFor.count, 21);

  const why = 'No figures: supplier-handbook has no ledger for its current version';
  const none = corpusAssessment(Object.fromEntries(['unitsCaptured', 'unitsClaimed', 'unitsSkipped', 'unitsGap', 'unitsUnexamined', 'completeness', 'accountedFor',
    'skipRate', 'claimsChecked', 'claimsFaithful', 'gatesHeldBack'].map((k) => [k, undefined])), why);
  const bare = corpusReport(await partial({ assessment: none }));
  for (const f of FIGURES) assert.match(bare.figures[f].unknown, /has no ledger for its current version/, f);
  assert.equal(bare.figures.statements.assessed, 113);
  assert.match(bare.figures.statements.heldBack.unknown, /no ledger/);
  assert.doesNotMatch(bare.text, /\b0\b/);
});

test("where eval and the Verdicts disagree, the report quotes eval and says so", async () => {
  const r = corpusReport(await partial({ assessment: corpusAssessment({ ...COUNTS, claimsFaithful: 24 }) }));
  assert.equal(r.figures.fidelity.count, 24);
  assert.equal(r.notes.length, 2);
  assert.match(r.notes[0], /24.*23/);
  assert.match(r.notes[1], /rescored.*count a few items differently/);
  for (const n of r.notes) assert.ok(r.text.includes(n));
});

test("eval's counts of the Statements are compared with the Assessments", async () => {
  const r = corpusReport(await partial({ assessment: corpusAssessment({ ...COUNTS, statementsAssessed: 114, statementsAccepted: 91 }) }));
  assert.match(r.notes[0], /Statements assessed is 114.* 113\./);
  assert.match(r.notes[1], /Statements accepted is 91.* 90\./);
  assert.equal(r.notes.length, 3);
  assert.deepEqual([r.figures.statements.assessed, r.figures.statements.accepted], [114, 91]);
});

test('a Statement with no Assessment is counted among those that have a claim', async () => {
  const input = await partial();
  const [{ name }] = input.snapshot.statements;
  const r = corpusReport({ ...input, assessments: input.assessments.filter((a) => a.spec.eval.assesses.name !== name) });
  assert.match(line(r.text, 'Statements'), new RegExp(`Not assessed: 1 of the ${input.snapshot.statements.length} Statements that have a claim\\.`));
});

test('each held-back Statement is listed once with its reason', async () => {
  const held = [
    assessmentOf('b-two', { evidenceGate: true }, 'Entailed by x through rdfs:subClassOf. Held back by the checks: claim s02-c04 was found overstated'),
    assessmentOf('a-one', { evidenceGate: true }, 'Held back by the checks: claim s02-c01 has not been checked'),
    assessmentOf('c-three', { evidenceGate: true }),
    assessmentOf('free', {}, 'Held back with the rest of its claim, because these are not accepted: x'),
  ];
  const r = corpusReport(await partial({ assessments: [...assessmentsWith(held), held[0]], assessment: corpusAssessment({ ...COUNTS, gatesHeldBack: 3 }) }));
  assert.deepEqual(r.heldBack, [
    { statement: 'a-one', reason: 'claim s02-c01 has not been checked' },
    { statement: 'b-two', reason: 'claim s02-c04 was found overstated' },
    { statement: 'c-three', reason: 'no reason is recorded' },
  ]);
  assert.deepEqual(r.notes, []);
});

const flip = (v) => (Array.isArray(v) ? v.map(flip).reverse()
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, flip(x)])) : v);

test("the same input gives the same report, whatever the input's order", async () => {
  const input = await partial({ assessments: [assessmentOf('b', { evidenceGate: true }), assessmentOf('a', { evidenceGate: true })] });
  const s = input.snapshot;
  input.summary = corpusSummary(s, verdicts(s, { 's02-c04': 'overstated', 's02-c01': 'unsupported', 's02-c05': 'unsure', 'u9-33de': undefined, 'u6-de25': undefined }));
  input.previous = corpusReport({ ...input, summary: corpusSummary(s, []), assessment: undefined });
  const turned = { ...Object.fromEntries(['summary', 'assessment', 'assessments', 'previous'].map((k) => [k, flip(input[k])])),
    snapshot: { ...s, statements: [...s.statements].reverse(), members: s.members.map((m) => ({ ...m, ledger: { ...m.ledger, units: [...m.ledger.units].reverse() } })) } };
  assert.equal(JSON.stringify(corpusReport(turned)), JSON.stringify(corpusReport(input)));
  const { unchecked } = corpusReport(input);
  assert.deepEqual(unchecked.map((u) => u.unit), ['u6-de25', 'u9-33de'], 'u6 comes before u9');
});

test('against the previous report, a changed figure, a new fault and a closed gap are each listed', async () => {
  const before = await partial();
  const previous = JSON.parse(JSON.stringify(corpusReport(before)));
  assert.deepEqual(previous.changes, []);
  assert.deepEqual(corpusReport({ ...before, previous }).changes, []);

  const snapshot = await snap();
  snapshot.members[0].ledger.units.find((u) => u.id === 'u20-998e').state = 'skipped';
  const r = corpusReport({
    snapshot, previous, assessments: [],
    summary: corpusSummary(snapshot, verdicts(snapshot, { 's02-c04': undefined, 's02-c01': 'unsupported' })),
    assessment: corpusAssessment({ ...COUNTS, unitsCaptured: 21, unitsClaimed: 0, unitsGap: 1, unitsSkipped: 1, completeness: 0.954545, accountedFor: 0.954545, skipRate: 0.043478,
      claimsChecked: 23, claimsFaithful: 22, statementsAccepted: 91 }),
  });
  assert.deepEqual(r.changes.find((c) => c.figure === 'completeness'),
    { figure: 'completeness', from: { value: 0.869565, of: 23, count: 20 }, to: { value: 0.954545, of: 22, count: 21 } });
  assert.deepEqual(r.changes.find((c) => c.figure === 'statements.accepted'), { figure: 'statements.accepted', from: 90, to: 91 });
  assert.deepEqual(r.changes.filter((c) => c.fault), [
    { fault: 'new', member, claim: 's02-c01', reason: 'Because of s02-c01.' },
    { fault: 'closed', member, claim: 's02-c04', reason: 'Because of s02-c04.', now: 'unchecked' },
  ]);
  assert.deepEqual(r.changes.filter((c) => c.gap).map((c) => [c.gap, c.unit, c.now]), [['closed', 'u20-998e', 'skipped']]);
  assert.match(r.text, /Completeness: 87% \(20 of 23\) to 95\.5% \(21 of 22\)/);
  assert.match(r.text, /New faults: 1\. Closed faults: 1 \(1 now unchecked\)\. Closed gaps: 1 \(1 now skipped\)\./);
  assert.match(r.text, /claim s02-c04.*: .*now unchecked/);
});

test('a figure that becomes known is a change, and a different reason for not knowing is not', async () => {
  const unknown = corpusReport(await partial({ assessment: undefined }));
  const known = corpusReport(await partial({ previous: unknown }));
  assert.match(known.changes.find((c) => c.figure === 'fidelity').from.unknown, /hasn't assessed/);
  const other = corpusAssessment(COUNTS);
  other.spec.eval.againstCorpus.name = 'handbook-v1';
  assert.deepEqual(corpusReport(await partial({ assessment: other, previous: unknown })).changes, []);
});

test('a kept report that can\'t be used is noted, and nothing is compared with it', async () => {
  for (const previous of ['not JSON', null, {}]) {
    const r = corpusReport(await partial({ previous }));
    assert.deepEqual(r.changes, []);
    assert.match(r.notes.join(' '), /last kept report can't be used/);
  }
});

test('an unexamined unit is listed as unchecked, as eval counts it', async () => {
  const snapshot = await snap();
  snapshot.members[0].ledger.units.find((u) => u.id === 'u9-33de').state = 'unexamined';
  const r = corpusReport({ snapshot, summary: corpusSummary(snapshot, verdicts(snapshot)), assessments: assessmentsWith(),
    assessment: corpusAssessment({ ...COUNTS, unitsClaimed: 0, unitsUnexamined: 1, accountedFor: 0.869565, claimsFaithful: 24 }) });
  assert.deepEqual(r.unchecked.map((u) => [u.unit, u.reason]), [['u9-33de', 'the ledger says that nothing accounts for it yet']]);
  assert.match(line(r.text, 'Completeness'), /Not checked: 1 unit\./);
  assert.deepEqual(r.notes, []);
});

test('the lead says what needs a person, then every list follows in full', async () => {
  const input = await partial();
  const { text } = corpusReport(input);
  const order = ['Needs a person:', '\nFigures, ', '\nFaults:', '\nNot checked:', '\nGaps:'].map((x) => text.indexOf(x));
  assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])), text);
  assert.ok(text.slice(0, order[2]).split('\n').length < 40);
  const s = input.snapshot;
  for (const u of s.members[0].ledger.units) if (u.state === 'gap') u.state = 'skipped';
  const clean = corpusReport({ ...input, summary: corpusSummary(s, verdicts(s)) });
  assert.match(clean.text, /Needs a person: nothing\./);
});

test('a closed fault says when its claim is gone, or its unit is now a gap or skipped', async () => {
  const s = await snap();
  const previous = corpusReport(await partial({ summary: corpusSummary(s, verdicts(s, {
    's02-c04': 'overstated', 's02-c01': 'unsupported', 'u9-33de': 'incomplete', 'u6-de25': 'incomplete', 'u20-998e': 'incomplete' })) }));
  const snapshot = await snap();
  const { ledger } = snapshot.members[0];
  snapshot.statements = snapshot.statements.filter((x) => x.claim !== 's02-c04');
  ledger.units.find((u) => u.id === 'u9-33de').state = 'gap';
  ledger.units.find((u) => u.id === 'u6-de25').state = 'skipped';
  ledger.units = ledger.units.filter((u) => u.id !== 'u25-55e0');
  const r = corpusReport({ snapshot, summary: corpusSummary(snapshot, verdicts(snapshot)), assessments: [], previous });
  assert.deepEqual(r.changes.filter((c) => c.fault).map((c) => [c.fault, c.claim ?? c.unit, c.now]),
    [['closed', 's02-c01', undefined], ['closed', 's02-c04', 'removed'], ['closed', 'u6-de25', 'skipped'], ['closed', 'u9-33de', 'gap']]);
  assert.deepEqual(r.changes.filter((c) => c.gap).map((c) => [c.gap, c.unit, c.now]), [['new', 'u9-33de', undefined], ['closed', 'u25-55e0', 'removed']]);
  assert.match(r.text, /Closed faults: 4 \(1 now a gap, 1 now skipped, 1 removed\)\./);
});

// A corpus whose checks all passed and that has no gap, so that only its Statements can need a person.
async function settledBut(assessments, statuses) {
  const snapshot = await snap(statuses);
  for (const u of snapshot.members[0].ledger.units) if (u.state === 'gap') u.state = 'skipped';
  return corpusReport({ snapshot, summary: corpusSummary(snapshot, verdicts(snapshot)), assessment: corpusAssessment(), assessments });
}
const needs = (text) => text.slice(text.indexOf('Needs a person')).split('\n\n')[0];

test('an escalated Statement needs a person until a person has decided it', async () => {
  const asked = assessmentOf('asked', { gate: 'escalated' }, 'Entailed by x through rdfs:subClassOf');
  const bare = assessmentOf('also-asked', { gate: 'escalated' });
  const open = await settledBut([asked, bare], [statusOf('asked', 'eval:escalated'), statusOf('also-asked', 'eval:escalated')]);
  assert.deepEqual(open.escalated, [{ statement: 'also-asked' }, { statement: 'asked', reason: 'Entailed by x through rdfs:subClassOf' }]);
  assert.match(needs(open.text), /2 Statements escalated: /);
  assert.match(open.text, /\nEscalated:\n- also-asked\n- asked: Entailed by x/);
  for (const statuses of [[], [statusOf('asked', 'context:candidate')], [statusOf('asked', 'eval:insufficient')], [statusOf('asked', 'context:draft')]]) {
    const undecided = await settledBut([asked], statuses);
    assert.deepEqual(undecided.escalated.map((x) => x.statement), ['asked'], JSON.stringify(statuses));
    assert.match(needs(undecided.text), /1 Statement escalated: /);
  }
  for (const status of ['context:accepted', 'context:published']) {
    const settled = await settledBut([asked], [statusOf('asked', status)]);
    assert.deepEqual(settled.escalated, [], status);
    assert.match(settled.text, /Needs a person: nothing\./);
  }
});

test('a held-back Statement needs a person only while nobody has decided it, and stays in heldBack', async () => {
  const held = assessmentOf('held', { evidenceGate: true }, 'Held back by the checks: claim s02-c04 was found overstated');
  const heldBack = [{ statement: 'held', reason: 'claim s02-c04 was found overstated' }];
  for (const statuses of [[], [statusOf('held', 'context:candidate')], [statusOf('held', 'eval:insufficient')], [statusOf('held', 'context:draft')]]) {
    const r = await settledBut([held], statuses);
    assert.deepEqual(r.heldBack, heldBack);
    assert.match(needs(r.text), /1 Statement held back: /);
  }
  for (const status of ['context:accepted', 'context:published']) {
    const r = await settledBut([held], [statusOf('held', status)]);
    assert.deepEqual(r.heldBack, heldBack);
    assert.match(r.text, /Needs a person: nothing\./);
    assert.ok(r.text.includes(`- in no passage: 1 Statement. Claim s02-c04 was found overstated. Decided by a person: ${status}.`), r.text);
  }
});

test("a status that can't be read decides nothing", async () => {
  for (const object of [{}, undefined, { value: '' }]) {
    const status = statusOf('waits', 'context:accepted');
    status.spec.object = object;
    const held = await settledBut([assessmentOf('waits', { evidenceGate: true }, 'Held back by the checks: x')], [status]);
    assert.match(needs(held.text), /1 Statement held back: /);
    assert.doesNotMatch(held.text, /Decided by a person/);
    const asked = await settledBut([assessmentOf('waits', { gate: 'escalated' })], [status]);
    assert.deepEqual(asked.escalated, [{ statement: 'waits' }]);
  }
});

test('a closed fault whose claim has only types left says that no check judges it', async () => {
  const s = await snap();
  const previous = corpusReport(await partial({ summary: corpusSummary(s, verdicts(s, { 's02-c04': 'overstated' })) }));
  const snapshot = await snap();
  for (const x of snapshot.statements) if (x.claim === 's02-c04') x.predicate = { namespace: 'rdf', name: 'type' };
  const r = corpusReport({ snapshot, summary: corpusSummary(snapshot, verdicts(snapshot)), assessments: [], previous });
  assert.equal(r.changes.find((c) => c.claim === 's02-c04').now, 'removed');
  assert.match(r.text, /claim s02-c04.*: Because of s02-c04\. No check judges it any more, or it is gone\./);
  assert.doesNotMatch(r.text, /no longer in the corpus/);
});

test("a Statement's status is the one that eval reads, when there are several", async () => {
  const one = statusOf('held', 'eval:insufficient');
  const other = statusOf('held', 'context:accepted', 'another');
  for (const list of [[one, other], [other, one]]) assert.equal((await snap(list)).statuses.get('held'), 'eval:insufficient');
  assert.equal((await snap([other])).statuses.get('held'), 'context:accepted');
  const elsewhere = statusOf('held', 'context:accepted', 'elsewhere');
  elsewhere.spec.subject.namespace = 'another';
  assert.equal((await snap([elsewhere])).statuses.get('held'), undefined);
});

test('a gap that no model answered needs its file again, not a person to say what the source means', async () => {
  const base = await partial();
  const before = corpusReport(base);
  const reason = `${UNANSWERED}daily-limit; For a person: a person said of the earlier version: It leaves out the owner.`;
  const gaps = [{ member, unit: 'u2-cfa2', reason }, { member, unit: 'u3-0994', reason: 'The source is unclear.' }];
  const r = corpusReport({ ...base, summary: { ...base.summary, gaps }, previous: before });
  assert.match(r.text, /- 1 gap: say what the source means, or accept that it is missing\./);
  assert.match(r.text, /- 1 passage not answered yet: give the file of its source again\./);
  const said = 'not answered yet: give the file again \\(daily-limit\\)\\. For a person: a person said of the earlier version: It leaves out the owner\\.';
  assert.match(r.text, /^- New gaps, listed below: unit u2-cfa2, unit u3-0994\.$/m);
  assert.match(r.text, new RegExp(`Gaps:\n- unit u2-cfa2, ".*": ${said}`));
  assert.equal(r.gaps[0].reason, reason);

  // One that has been answered since asks for nothing.
  const closed = corpusReport({ ...base, previous: r });
  const line = closed.text.split('\n').find((l) => l.startsWith('- closed gap') && l.includes('u2-cfa2'));
  assert.ok(line && !/give the file/.test(line), line);
});

test('a fault or a gap whose passage only moved is neither new nor closed', async () => {
  const now = corpusReport(await partial());
  const [{ member: m }] = now.faults;
  const units = (await partial()).snapshot.members[0].ledger.units;
  const [moved, went] = units.filter((u) => u.state === 'claimed').slice(0, 2);
  const as = (u, by) => { const [, n, tail] = /^u(\d+)-(.+)$/.exec(u.id); return `u${Number(n) + by}-${tail}`; };
  const fault = (unit) => ({ question: 'complete', member: m, unit, answer: 'incomplete', reason: 'It leaves out the year.' });
  const changes = async (before, faults) => {
    const input = await partial();
    input.summary = { ...input.summary, faults };
    return corpusReport({ ...input, previous: { ...now, faults: before } }).changes.filter((c) => c.fault);
  };
  assert.deepEqual(await changes([fault(as(moved, 70))], [fault(moved.id)]), []);
  // One that moved and passed is closed, and hasn't gone.
  const [closed, ...others] = await changes([fault(as(moved, 70))], []);
  assert.deepEqual([closed.fault, closed.unit, others], ['closed', as(moved, 70), []]);
  assert.notEqual(closed.now, 'removed');
  // Another passage, or a second one with the same words, is its own.
  assert.deepEqual((await changes([fault('u99-0000')], [fault(went.id)])).map((c) => c.fault).sort(), ['closed', 'new']);
  assert.deepEqual((await changes([fault(moved.id), fault(as(moved, 70))], [fault(moved.id)])).map((c) => [c.fault, c.unit]), [['closed', as(moved, 70)]]);
});

const listOf = (text, head) => (text.split(`\n${head}\n`)[1] ?? '').split('\n\n')[0].split('\n').filter(Boolean);

test('what is held back is listed by passage and reason, with a count and the first words, and no name', async () => {
  const s = await snap();
  const of = (claim) => s.statements.filter((x) => x.claim === claim).map((x) => x.name);
  const held = (names, why) => names.map((n) => assessmentOf(n, { evidenceGate: true }, `Held back by the checks: ${why}`));
  const [first, ...others] = of('s02-c01');
  const assessments = [...held(others, 'unit u6-de25 was found incomplete'), ...held([first], 'claim s02-c01 was found overstated'), ...held(['by-hand', 'by-hand-too'], 'claim x has not been checked')];
  const r = corpusReport({ snapshot: s, summary: corpusSummary(s, verdicts(s)), assessment: corpusAssessment(), assessments });
  assert.deepEqual(listOf(r.text, 'Held back by the checks, by passage:'), [
    '- unit u6-de25, "notify the Trust within 2 days": 1 Statement. Claim s02-c01 was found overstated.',
    `- unit u6-de25, "notify the Trust within 2 days": ${others.length} Statements. It was found incomplete.`,
    '- in no passage: 2 Statements. Claim x has not been checked.',
  ]);
  for (const n of [first, ...others]) assert.ok(!r.text.includes(n), n);
  assert.equal(r.heldBack.length, assessments.length, 'every name is still in the data');
  assert.match(r.text, /name of each Statement.* `heldBack`/);
});

test('no check is asked for where none can judge, and a person is told what to do instead', async () => {
  const s = await snap();
  const [own] = s.statements.filter((x) => x.claim === 's02-c01' && x.object.name);
  s.statements.push({ ...own, name: 'zz-long', object: { value: 'x'.repeat(33_000) } });
  const long = corpusSummary(s, verdicts(s));
  assert.ok(long.unchecked.length && long.unchecked.every((u) => u.reason === 'over 32 KB'));
  const assessments = [assessmentOf(own.name, { evidenceGate: true }, 'Held back by the checks: unit u6-de25 has changed since its check'),
    assessmentOf(s.statements.find((x) => x.claim === 's02-c04').name, { evidenceGate: true }, 'Held back by the checks: claim s02-c04 has not been checked')];
  const { text } = corpusReport({ snapshot: s, summary: long, assessment: corpusAssessment(), assessments });
  const asks = needs(text);
  assert.doesNotMatch(text, /request a check|has changed since its check/);
  assert.match(asks, /too long for a check: read .*accept/);
  assert.match(asks, /1 Statement held back whose passage or claim is too long for a check: only a person can accept or reject it\./);
  assert.match(asks, /1 Statement held back: /);
  assert.match(text, /^- unit u6-de25, ".*": 1 Statement\. It is too long for a check\.$/m);
  // With one that a check can judge, both are said.
  const input = await partial();
  assert.match(needs(corpusReport(input).text), /1 item not checked: request a check/);
});

test('a fault or an unsure item says what to put right, and its whole reason is in the data', async () => {
  const input = await partial();
  const long = `overstated: ${'The passage says one thing, and the claim another. '.repeat(20)}`;
  const either = 'unsure: 2 of 3 runs said complete, 1 said incomplete. complete: All of it. / incomplete: It omits who. See line 7.\n- party | "we" | The claim should say who.\n- modality | "can" | It is only possible.';
  const said = 'unsure: 2 of 3 runs said entailed, 1 said overstated. entailed: Yes. / overstated: No.\nCorrection: He said, "It is so." / entailed: Yes again.';
  const faults = [
    { question: 'faithful', member, claim: 's02-c04', answer: 'overstated', reason: `overstated: Entity 1 is not named.\nCorrection: The Trust pays.`, correction: 'The Trust pays.', names: { 'Entity 1': 'g-x' } },
    { question: 'complete', member, unit: 'u6-de25', answer: 'incomplete', reason: 'incomplete: It omits a year.\n- date | "2 days" | It is 2 days.', omissions: [{ kind: 'date', words: '2 days', add: 'It is 2 days.' }] },
    { question: 'faithful', member, claim: 's02-c01', answer: 'overstated', reason: long },
    { question: 'complete', member, unit: 'u9-33de', answer: 'incomplete', judgedBy: 'person', reason: 'My own words. '.repeat(40).trim() },
  ];
  const unsure = [{ question: 'complete', member, unit: 'u2-cfa2', reason: either }, { question: 'faithful', member, claim: 's02-c05', reason: said }];
  const r = corpusReport({ ...input, summary: { ...input.summary, faults, unsure } });
  const [cut, trust, u6, person] = listOf(r.text, 'Faults:');
  assert.match(cut, /^- claim s02-c01 in unit u6-de25, "notify the Trust within 2 days": overstated\. The passage says .*\.\.\.$/);
  assert.ok(cut.length < 450);
  assert.match(trust, /: overstated\. It should say: The Trust pays\.$/);
  assert.match(u6, /: incomplete\. Left out: "2 days"\. It is 2 days\.$/);
  assert.ok(person.endsWith(faults[3].reason), "a person's words are never cut");
  assert.deepEqual(listOf(r.text, 'Unsure, because the runs of the check differ:').map((l) => l.replace(/, ".*?":/, ':')), [
    '- claim s02-c05 in unit u11-6e75: 2 said supported, 1 said overstated. Perhaps it should say: He said, "It is so."',
    '- unit u2-cfa2: 2 said complete, 1 said incomplete. Perhaps left out: "we". The claim should say who. "can". It is only possible.',
  ]);
  assert.equal(r.faults.find((f) => f.claim === 's02-c01').reason, long);
});

// The report's lines for these faults and unsure items of the handbook.
async function linesOf(faults, unsure = []) {
  const input = await partial();
  const { text } = corpusReport({ ...input, summary: { ...input.summary, faults, unsure } });
  return [...listOf(text, 'Faults:'), ...listOf(text, 'Unsure, because the runs of the check differ:')];
}
const claimFault = (x) => ({ question: 'faithful', member, claim: 's02-c04', answer: 'overstated', ...x });
const unsureClaim = (reason) => ({ question: 'faithful', member, claim: 's02-c05', reason });

test('a correction keeps its own slashes, and ends only where another run begins', async () => {
  const fee = 'Pay the fee of 5 / month: always in advance.';
  const [stored] = await linesOf([claimFault({ correction: fee, reason: `overstated: No.\nCorrection: ${fee}` })]);
  assert.ok(stored.endsWith(`It should say: ${fee}`), stored);
  const verdict = 'Write it / complete: then send it.';
  const [own] = await linesOf([claimFault({ correction: verdict, reason: `overstated: No.\nCorrection: ${verdict}` })]);
  assert.ok(own.endsWith(`It should say: ${verdict}`), own);
  for (const next of ['entailed: Yes.', '**Entailed:** Yes.', 'Entailed. Yes.']) {
    const [line] = await linesOf([], [unsureClaim(`unsure: 2 of 3 runs said overstated, 1 said entailed. overstated: No.\nCorrection: ${fee} / ${next}`)]);
    assert.ok(line.endsWith(`Perhaps it should say: ${fee}`), line);
  }
  const [long] = await linesOf([], [unsureClaim(`unsure: 2 of 3 runs said overstated, 1 said entailed. overstated: No.\nCorrection: ${'It is so. '.repeat(40)} / entailed: Yes.`)]);
  assert.match(long, /It is so\.\.\. \(shortened\)$/);
});

test('an unsure item says when another run gives another correction, and none is no correction', async () => {
  const of = (a, b) => unsureClaim(`unsure: 1 of 3 runs said entailed, 1 said overstated, 1 said unsupported. entailed: Yes. / overstated: No.\nCorrection: ${a} / unsupported: Not said.\nCorrection: ${b}`);
  assert.match((await linesOf([], [of('It is red.', 'It is blue.')]))[0], /Perhaps it should say: It is red\. Another run gives another correction\.$/);
  for (const other of ['it is  red', 'none', 'None.']) assert.match((await linesOf([], [of('It is red.', other)]))[0], /should say: It is red\.$/);
  assert.match((await linesOf([], [of('none', 'It is blue.')]))[0], /should say: It is blue\.$/);
  const [line] = await linesOf([claimFault({ answer: 'unsupported', correction: 'none', reason: 'unsupported: Nothing says so.\nCorrection: none' })]);
  assert.match(line, /: unsupported\. Nothing says so\./);
  assert.doesNotMatch(line, /should say/);
});

test('a line explains only the names it has', async () => {
  const names = { 'Entity 1': 'g-one', 'Entity 10': 'g-ten' };
  const [line] = await linesOf([claimFault({ correction: 'Entity 10 pays.', reason: 'overstated: No.\nCorrection: Entity 10 pays.', names })]);
  assert.ok(line.endsWith('It should say: Entity 10 pays. Entity 10 is g-ten.'), line);
});

test("a judge's rejection of an item that has since grown too long stays in the reason", async () => {
  const s = await snap();
  const [own] = s.statements.filter((x) => x.claim === 's02-c01' && x.object.name);
  s.statements.push({ ...own, name: 'zz-long', object: { value: 'x'.repeat(33_000) } });
  const said = async (why) => {
    const r = corpusReport({ snapshot: s, summary: corpusSummary(s, verdicts(s)), assessment: corpusAssessment(), assessments: [assessmentOf(own.name, { evidenceGate: true }, `Held back by the checks: ${why}`)] });
    return listOf(r.text, 'Held back by the checks, by passage:')[0].split('1 Statement. ')[1];
  };
  assert.equal(await said('claim s02-c01 was found overstated'), 'Claim s02-c01 was found overstated, and is now too long for a check.');
  assert.equal(await said('claim s02-c01 was found unsure and unit u6-de25 has not been checked'), 'The check is unsure of claim s02-c01, which is now too long for a check. The passage is too long for a check.');
  assert.equal(await said('claim s02-c01 has changed since its check'), 'Claim s02-c01 is too long for a check.');
});

const KEPT = "Passages that kept their earlier claims, because the new answer couldn't be used. After their check, only a fault needs you:";

test('a passage that kept its claims is shown with the reason until they pass', async () => {
  const s = await snap();
  const units = s.members[0].ledger.units;
  const at = units.find((u) => u.id === 'u6-de25');
  const report = (answers) => corpusReport({ snapshot: s, summary: corpusSummary(s, verdicts(s, answers)), assessment: corpusAssessment(), assessments: [] });
  assert.equal(report({}).stayed, undefined);
  at.stays = { claims: at.claims, reason: 'no term says\nwhat this is' };
  const other = units.find((u) => u.id === 'u11-6e75');
  other.stays = { claims: other.claims, reason: 'skipped: only an example' };
  const [claim] = at.claims;
  // Not judged yet, unsure or faulted: it is shown. So it is while only the passage waits.
  for (const answers of [{ [claim]: undefined }, { [claim]: 'unsure' }, { [claim]: 'overstated' }, { 'u6-de25': undefined }]) {
    const r = report(answers);
    assert.deepEqual(r.stayed, [{ member, unit: 'u6-de25', claims: at.claims, reason: at.stays.reason }]);
    assert.deepEqual(listOf(r.text, KEPT), ['- unit u6-de25, "notify the Trust within 2 days": no term says what this is.']);
    assert.ok(!needs(r.text).includes('kept their earlier claims'));
  }
  const passed = report({});
  assert.equal(passed.stayed, undefined);
  assert.ok(!passed.text.includes(KEPT));
  at.stays.reason = 'Long words. '.repeat(40);
  const long = report({ [claim]: undefined });
  assert.ok(listOf(long.text, KEPT)[0].length < 220);
  assert.equal(long.stayed[0].reason, at.stays.reason);
  assert.match(long.text, /each whole reason in .*`stayed`/);
});

test('a Statement that an update took the status from is not counted as accepted, whatever its Assessment still says', async () => {
  const s = await snap();
  const at = s.members[0].ledger.units.find((u) => u.id === 'u6-de25');
  at.stays = { claims: at.claims, passed: at.claims, reason: 'no term' };
  const own = s.statements.filter((x) => x.member === member && at.claims.includes(x.claim));
  const checked = own.filter((x) => !(x.predicate.namespace === 'rdf' && x.predicate.name === 'type'));
  assert.ok(checked.length && checked.length < own.length);
  const assessments = own.map((x) => assessmentOf(x.name, { gate: 'auto-accepted' }));
  const notes = () => corpusReport({ snapshot: s, summary: corpusSummary(s, verdicts(s)), assessments,
    assessment: corpusAssessment({ statementsAssessed: own.length, statementsAccepted: own.length }) }).notes.filter((n) => n.includes('Statements accepted'));
  assert.deepEqual(notes(), [`Eval's count of Statements accepted is ${own.length}. What is stored now gives ${own.length - checked.length}.`]);
  for (const x of checked) s.statuses.set(x.name.toLowerCase(), 'eval:auto-accepted');
  assert.deepEqual(notes(), []);
});
