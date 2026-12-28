import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSnapshot } from '../../src/checks/snapshot.js';
import { corpusItems, verdictName } from '../../src/checks/work.js';
import { corpusSummary } from '../../src/checks/summary.js';
import { corpusReport } from '../../src/checks/report.js';
import { assessmentOf, corpusAssessment, handbookReader, member, ns } from './handbook.js';

const snap = () => readSnapshot(handbookReader(), ns);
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
  return { snapshot, summary: corpusSummary(snapshot, verdicts(snapshot, PARTIAL)), assessment: corpusAssessment(COUNTS), assessments: [], ...change };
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
  assert.match(line(r.text, 'Statements'), /90 of 113 .*Not assessed: \d+/);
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
  assert.equal(r.notes.length, 1);
  assert.match(r.notes[0], /24.*23/);
  assert.ok(r.text.includes(r.notes[0]));
});

test('each held-back Statement is listed once with its reason', async () => {
  const held = [
    assessmentOf('b-two', { evidenceGate: true }, 'Entailed by x through rdfs:subClassOf. Held back by the checks: claim s02-c04 was found overstated'),
    assessmentOf('a-one', { evidenceGate: true }, 'Held back by the checks: claim s02-c01 has not been checked'),
    assessmentOf('c-three', { evidenceGate: true }),
    assessmentOf('free', {}, 'Held back with the rest of its claim, because these are not accepted: x'),
  ];
  const r = corpusReport(await partial({ assessments: [...held, held[0]], assessment: corpusAssessment({ ...COUNTS, gatesHeldBack: 3 }) }));
  assert.deepEqual(r.heldBack, [
    { statement: 'a-one', reason: 'claim s02-c01 has not been checked' },
    { statement: 'b-two', reason: 'claim s02-c04 was found overstated' },
    { statement: 'c-three', reason: 'no reason is recorded' },
  ]);
  assert.equal(r.text.match(/b-two/g).length, 1);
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
  assert.deepEqual(r.changes.filter((c) => c.gap).map((c) => [c.gap, c.unit]), [['closed', 'u20-998e']]);
  assert.match(r.text, /Completeness: 87% \(20 of 23\) to 95\.5% \(21 of 22\)/);
  assert.match(r.text, /New faults: 1\. Closed faults: 1\. Closed gaps: 1\./);
  assert.match(r.text, /claim s02-c04: .*now unchecked/);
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
  const r = corpusReport({ snapshot, summary: corpusSummary(snapshot, verdicts(snapshot)), assessments: [],
    assessment: corpusAssessment({ ...COUNTS, unitsClaimed: 0, unitsUnexamined: 1, accountedFor: 0.869565, claimsFaithful: 24 }) });
  assert.deepEqual(r.unchecked.map((u) => [u.unit, u.reason]), [['u9-33de', 'the ledger says that nothing accounts for it yet']]);
  assert.match(line(r.text, 'Completeness'), /Not checked: 1 unit\./);
  assert.deepEqual(r.notes, []);
});

test('the lead says what needs a person, then every list follows in full', async () => {
  const input = await partial();
  const { text } = corpusReport(input);
  const order = ['Needs a person:', '\nFaults:', '\nNot checked:', '\nGaps:'].map((x) => text.indexOf(x));
  assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])), text);
  assert.ok(text.slice(0, order[1]).split('\n').length < 40);
  const s = input.snapshot;
  for (const u of s.members[0].ledger.units) if (u.state === 'gap') u.state = 'skipped';
  const clean = corpusReport({ ...input, summary: corpusSummary(s, verdicts(s)) });
  assert.match(clean.text, /Needs a person: nothing\./);
});
