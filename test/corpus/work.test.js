import assert from 'node:assert/strict';
import { test } from 'node:test';
import { key, readSnapshot } from '../../src/checks/snapshot.js';
import { writeClaim, writeUnit } from '../../src/checks/write.js';
import { corpusItems, corpusWork, isCurrent, verdictName } from '../../src/checks/work.js';
import { personVerdict } from '../../src/checks/verdict.js';
import { corpusReport } from '../../src/checks/report.js';
import { corpusSummary } from '../../src/checks/summary.js';
import { corpusWorkspace, readStored } from '../../src/checks/workspace.js';
import { handbookReader, member, ns } from './handbook.js';

const snap = () => readSnapshot(handbookReader(), ns);

// A Verdict made from what the judge saw, so it is current by construction.
function verdictFor(s, question, id, answer, extra = {}) {
  const written = question === 'faithful' ? writeClaim(s, member, id) : writeUnit(s, member, id);
  return {
    apiVersion: 'eval.chthonios.org/v1', kind: 'Verdict',
    metadata: { namespace: ns, name: verdictName(question, member, id) },
    spec: {
      rdfs: { comment: { value: 'Because.', language: 'en' } },
      eval: {
        question, [question === 'faithful' ? 'claim' : 'unit']: id, sourceDigest: written.sourceDigest,
        revisions: JSON.stringify(written.statements), judgedText: written.text, answer, ...extra,
      },
    },
  };
}

test('with no verdicts, every claim with Statements and every claimed unit is listed', async () => {
  const w = corpusWork(await snap(), []);
  assert.equal(w.namespace, ns);
  assert.equal(w.items.filter((i) => i.claim).length, 24);
  assert.equal(w.items.filter((i) => i.unit).length, 21);
  assert.ok(w.items.every((i) => i.member === member && (i.claim ? i.question === 'faithful' : i.question === 'complete')));
  assert.equal(w.current, 0);
  assert.deepEqual(w.unchecked, []);
  assert.ok(!w.items.some((i) => i.claim === 's01-c03'), 'a claim of types only is not listed');
});

test('a current verdict removes its item, and again lists it once more', async () => {
  const s = await snap();
  const v = verdictFor(s, 'faithful', 's02-c01', 'entailed');
  const w = corpusWork(s, [v]);
  assert.ok(!w.items.some((i) => i.claim === 's02-c01'));
  assert.equal(w.current, 1);
  assert.ok(corpusWork(s, [v], { again: true }).items.some((i) => i.claim === 's02-c01'));
});

test("again leaves a person's current verdict alone", async () => {
  const s = await snap();
  const all = corpusWork(s, []).items.length;
  const w = corpusWork(s, [verdictFor(s, 'faithful', 's02-c01', 'entailed', { judgedBy: 'person' })], { again: true });
  assert.equal(w.items.length, all - 1);
  assert.equal(w.requests.length, all - 1);
  assert.ok(!w.items.some((i) => i.claim === 's02-c01'));
  assert.equal(w.current, 1);
});

test('a verdict on another revision or digest is not current', async () => {
  const s = await snap();
  const written = writeClaim(s, member, 's02-c01');
  const v = verdictFor(s, 'faithful', 's02-c01', 'entailed');
  assert.ok(isCurrent(v, written));
  const moved = structuredClone(v);
  moved.spec.eval.revisions = JSON.stringify(written.statements.map((x, i) => (i ? x : { ...x, revision: '99' })));
  assert.ok(!isCurrent(moved, written));
  const other = structuredClone(v);
  other.spec.eval.sourceDigest = '0'.repeat(64);
  assert.ok(!isCurrent(other, written));
});

test('a verdict with missing or broken revisions is not current, and nothing throws', async () => {
  const s = await snap();
  for (const revisions of [undefined, 'not json', '{}', '[1]']) {
    const v = verdictFor(s, 'faithful', 's02-c01', 'entailed');
    v.spec.eval.revisions = revisions;
    assert.ok(corpusWork(s, [v]).items.some((i) => i.claim === 's02-c01'), String(revisions));
  }
});

// What a repair does when it only adds a unit to a claim's context: the ledger cites it, and nothing else moves.
// The unit cited is one no claim holds, so it is no item of its own.
function cite(s, claim) {
  const unit = s.members[0].ledger.units.find((u) => u.state !== 'claimed' && u.kind !== 'heading' && !(u.citedBy ?? []).includes(claim));
  unit.citedBy = [...(unit.citedBy ?? []), claim];
}

// One more fact about an object of claim s02-c01, and one more name for it, as another claim's ingest would add them.
function addBackground(s) {
  const own = s.statements.find((x) => x.claim === 's02-c01' && x.object.name === 'harbour-water-trust');
  s.resources.get(key(own.object, s.namespace)).alt.push('the Water Trust');
  s.statements.push({ ...own, name: 'trust-founded', claim: 's09-c01', subject: own.object, predicate: { name: 'founded' }, object: { value: '1990' } });
}

// A Verdict for every item, as a check of this snapshot gives them.
const verdictsOf = (s) => corpusItems(s).map((i) => verdictFor(s, i.question, i.claim ?? i.unit, i.question === 'faithful' ? 'entailed' : 'complete'));
const idsOf = (items) => items.map((i) => i.claim ?? i.unit);

test("a verdict goes stale when the ledger cites another unit as the claim's context", async () => {
  const s = await snap();
  const verdicts = verdictsOf(s);
  const before = writeClaim(s, member, 's02-c01');
  cite(s, 's02-c01');
  const written = writeClaim(s, member, 's02-c01');
  assert.equal(written.sourceDigest, before.sourceDigest);
  assert.deepEqual(written.statements, before.statements);
  const w = corpusWork(s, verdicts);
  // The two units that show the claim's context gain the line too. Every other item shows the passages it showed before.
  assert.deepEqual(idsOf(w.items), ['s02-c01', 'u5-fe1a', 'u6-de25']);
  assert.equal(w.current, verdicts.length - 3);
});

test("a new background Statement and label leave a claim's verdict current", async () => {
  const s = await snap();
  const written = writeClaim(s, member, 's02-c01');
  const v = verdictFor(s, 'faithful', 's02-c01', 'entailed');
  addBackground(s);
  const now = writeClaim(s, member, 's02-c01');
  assert.match(now.text, /^- Entity 1 \| addressee \| Harbour Water Trust \(also: the Trust, the Water Trust\)$/m);
  assert.match(now.text, /^- Harbour Water Trust \(also: the Trust, the Water Trust\) \| founded \| 1990$/m);
  assert.deepEqual(now.statements, written.statements);
  assert.ok(isCurrent(v, now));
  assert.ok(!corpusWork(s, [v]).items.some((i) => i.claim === 's02-c01'));
});

test('a verdict with no judgedText is judged by the digest and revisions alone', async () => {
  const s = await snap();
  const v = verdictFor(s, 'faithful', 's02-c01', 'entailed');
  delete v.spec.eval.judgedText;
  cite(s, 's02-c01');
  assert.ok(isCurrent(v, writeClaim(s, member, 's02-c01')));
  assert.ok(!corpusWork(s, [v]).items.some((i) => i.claim === 's02-c01'));
});

test("a person's verdict follows the same rule", async () => {
  const s = await snap();
  const written = writeClaim(s, member, 's02-c01');
  const { resource } = personVerdict({ member: written.source, question: 'faithful', id: 's02-c01', written, reason: 'It does.' });
  addBackground(s);
  assert.ok(isCurrent(resource, writeClaim(s, member, 's02-c01')));
  cite(s, 's02-c01');
  assert.ok(!isCurrent(resource, writeClaim(s, member, 's02-c01')));
  for (const again of [false, true]) assert.ok(corpusWork(s, [resource], { again }).items.some((i) => i.claim === 's02-c01'));
});

test('an item whose write-out is unchecked is reported, not listed', async () => {
  const s = await snap();
  const m = s.members[0];
  const long = 'x '.repeat(17000);
  const unit = m.ledger.units.find((u) => u.id === 'u6-de25');
  const points = Array.from(m.source);
  m.source = points.slice(0, unit.range[0]).join('') + long + points.slice(unit.range[1]).join('');
  unit.range = [unit.range[0], unit.range[0] + long.length];
  const w = corpusWork(s, []);
  assert.ok(!w.items.some((i) => i.claim === 's02-c01'));
  assert.deepEqual(w.unchecked.find((u) => u.claim === 's02-c01'), { question: 'faithful', member, claim: 's02-c01', reason: 'over 32 KB' });
});

test('the summary counts current verdicts for the whole corpus, with each fault and its correction', async () => {
  const s = await snap();
  const omissions = [{ kind: 'exception', words: 'Except in emergencies', add: 'Not in emergencies.' }];
  const verdicts = [
    verdictFor(s, 'faithful', 's02-c01', 'entailed'),
    verdictFor(s, 'faithful', 's02-c04', 'overstated', { correction: 'Suppliers should keep records.' }),
    verdictFor(s, 'faithful', 's02-c05', 'unsure'),
    verdictFor(s, 'complete', 'u6-de25', 'complete'),
    verdictFor(s, 'complete', 'u9-33de', 'incomplete', { omissions: JSON.stringify(omissions) }),
  ];
  const sum = corpusSummary(s, verdicts);
  assert.equal(sum.namespace, ns);
  assert.deepEqual(sum.claims, { checked: 3, passed: 1, failed: 1, unsure: 1, unchecked: 21 });
  assert.deepEqual(sum.units, { checked: 2, passed: 1, failed: 1, unsure: 0, unchecked: 19 });
  assert.match(sum.text, /^Claims: 1 passed, 1 failed, 1 unsure, 21 unchecked\.\nUnits: 1 passed, 1 failed, 0 unsure, 19 unchecked\.$/m);
  assert.match(sum.text, /claim s02-c04: Because\.\n  Correction: Suppliers should keep records\./);
  assert.match(sum.text, /unit u9-33de: Because\.\n  Left out: "Except in emergencies"\. Not in emergencies\./);
  assert.deepEqual(sum.faults, [
    { question: 'faithful', member, claim: 's02-c04', answer: 'overstated', reason: 'Because.', correction: 'Suppliers should keep records.' },
    { question: 'complete', member, unit: 'u9-33de', answer: 'incomplete', reason: 'Because.', omissions },
  ]);
});

test('an item with no current verdict is unchecked, with its failure when there is one', async () => {
  const s = await snap();
  const sum = corpusSummary(s, [], [{ member, claim: 's02-c01', failure: 'model' }]);
  assert.deepEqual(sum.unchecked.find((u) => u.claim === 's02-c01'), { question: 'faithful', member, claim: 's02-c01', reason: 'model' });
  assert.equal(sum.unchecked.find((u) => u.claim === 's02-c04').reason, 'not judged');
  assert.equal(sum.unchecked.length, 45);
});

test('omissions that are not valid JSON are kept as they are', async () => {
  const s = await snap();
  const sum = corpusSummary(s, [verdictFor(s, 'complete', 'u9-33de', 'incomplete', { omissions: 'a list, sort of' })]);
  assert.equal(sum.faults[0].omissions, 'a list, sort of');
});

test('corpus work gives one request for each item', async () => {
  const s = await snap();
  const work = corpusWork(s, []);
  const { apiVersion, kind } = s.members[0].ref;
  const ref = { apiVersion, kind, namespace: ns, name: member };
  assert.equal(work.requests.length, work.items.length);
  assert.deepEqual(work.requests[0], { task: 'check-claim', refs: [{ ...ref, part: work.items[0].claim }] });
  const unit = work.items.findIndex((i) => i.unit !== undefined);
  assert.deepEqual(work.requests[unit], { task: 'check-unit', refs: [{ ...ref, part: work.items[unit].unit }] });
});

test('the summary lists each unsure item with its reason', async () => {
  const s = await snap();
  const sum = corpusSummary(s, [verdictFor(s, 'faithful', 's02-c01', 'unsure')]);
  assert.deepEqual(sum.unsure, [{ question: 'faithful', member, claim: 's02-c01', reason: 'Because.' }]);
  assert.equal(sum.claims.unsure, 1);
});

test('the summary counts passes a person gave', async () => {
  const s = await snap();
  const sum = corpusSummary(s, [verdictFor(s, 'faithful', 's02-c01', 'entailed', { judgedBy: 'person' })]);
  assert.equal(sum.byPerson, 1);
  assert.equal(sum.claims.passed, 1);
});

test('the report leads with how many passed and ends with where to repair', async () => {
  const s = await snap();
  const sum = corpusSummary(s, [
    verdictFor(s, 'faithful', 's02-c01', 'entailed'),
    verdictFor(s, 'faithful', 's02-c04', 'overstated'),
    verdictFor(s, 'faithful', 's02-c05', 'unsure'),
  ]);
  assert.ok(sum.text.startsWith(`The check of ${ns} isn't complete: 42 of 45 items were not judged. 1 of 24 claims say what their passages say, and 0 of 21 units leave nothing out. 2 units are recorded as gaps.\n`), sum.text);
  assert.match(sum.text, /\nUnsure:\n- supplier-handbook, claim s02-c05: Because\.\n/);
  assert.ok(sum.text.endsWith('\nTo repair them, use chth-ctx-ingest: "Repair after a check".\n'), sum.text);
});

test('a clean report names no repair', async () => {
  const s = await snap();
  const verdicts = corpusWork(s, []).items.map((i) => (i.claim !== undefined
    ? verdictFor(s, 'faithful', i.claim, 'entailed')
    : verdictFor(s, 'complete', i.unit, 'complete')));
  const { text } = corpusSummary(s, verdicts);
  assert.ok(text.startsWith(`The check of ${ns}: 24 of 24 claims say what their passages say, and 21 of 21 units leave nothing out. 2 units are recorded as gaps.\n`), text);
  assert.doesNotMatch(text, /To repair|Unsure:/);
});

test('the report says when a person passed something', async () => {
  const s = await snap();
  const by = (judgedBy) => corpusSummary(s, [verdictFor(s, 'faithful', 's02-c01', 'entailed', { judgedBy })]).text;
  assert.match(by('person'), /^Passed on a person's word: 1\.$/m);
  assert.doesNotMatch(by('agents-server'), /person's word/);
});

test('the summary gives when each fault and unsure item was judged', async () => {
  const s = await snap();
  const judged = '2026-12-27T10:00:00.000Z';
  const dated = (v) => ({ ...v, spec: { ...v.spec, prov: { generatedAtTime: judged } } });
  const sum = corpusSummary(s, [dated(verdictFor(s, 'faithful', 's02-c04', 'overstated')), dated(verdictFor(s, 'faithful', 's02-c05', 'unsure'))]);
  assert.equal(sum.faults[0].judged, judged);
  assert.equal(sum.unsure[0].judged, judged);
  const undated = corpusSummary(s, [verdictFor(s, 'faithful', 's02-c04', 'overstated')]);
  assert.ok(!('judged' in undated.faults[0]));
});

// The handbook's own gap units, in ledger order.
const GAPS = [
  { member, unit: 'u20-998e', reason: "'it' could mean the Trust or the contractor, so who missed the deadline is not recorded. The telling itself is claim s03-c10" },
  { member, unit: 'u25-55e0', reason: 'image escalation.png is not in the corpus and cannot be read' },
];
const unitOf = (s, id) => s.members[0].ledger.units.find((u) => u.id === id);

test("the summary lists the ledger's gaps, and a gap alone names no repair", async () => {
  const s = await snap();
  const sum = corpusSummary(s, verdictsOf(s));
  assert.deepEqual(sum.gaps, GAPS);
  assert.ok(sum.text.endsWith(`\n\nGaps:\n${GAPS.map((g) => `- ${member}, unit ${g.unit}: ${g.reason}`).join('\n')}\n`), sum.text);
  assert.doesNotMatch(sum.text, /To repair/);
});

test('a unit that becomes a gap leaves the counts and is listed with its reason', async () => {
  const s = await snap();
  Object.assign(unitOf(s, 'u9-33de'), { state: 'gap', reason: 'the check still finds a fault after 3 repairs' });
  const sum = corpusSummary(s, [verdictFor(s, 'faithful', 's02-c04', 'overstated')]);
  assert.deepEqual(sum.gaps, [{ member, unit: 'u9-33de', reason: 'the check still finds a fault after 3 repairs' }, ...GAPS]);
  assert.equal(sum.units.checked + sum.units.unchecked, 20);
  assert.match(sum.text, /^The check of .* 0 of 20 units leave nothing out\. 3 units are recorded as gaps\.$/m);
  assert.match(sum.text, /\nNot checked:\n[^]*\n\nGaps:\n- supplier-handbook, unit u9-33de: the check still finds a fault after 3 repairs\n[^]*\n\nTo repair them/);
});

test('the report counts one gap in the singular, and says nothing of gaps when there are none', async () => {
  const s = await snap();
  unitOf(s, 'u20-998e').state = 'skipped';
  assert.match(corpusSummary(s, []).text, /units leave nothing out\. 1 unit is recorded as a gap\.\n/);
  unitOf(s, 'u25-55e0').state = 'skipped';
  const none = corpusSummary(s, []);
  assert.deepEqual(none.gaps, []);
  assert.match(none.text, /units leave nothing out\.\n/);
  assert.doesNotMatch(none.text, /gap/i);
});

// A claim's status and evidence links, as a server that merges annotations holds them: with the claim and its source.
async function withSupport() {
  const reader = handbookReader();
  const context = 'context.chthonios.org/v1';
  const all = await reader.list(context, ns, 'Statement');
  const about = all.find((x) => x.metadata.annotations?.['context.chthonios.org/claim'] === 's02-c01');
  const statement = { apiVersion: context, namespace: ns, kind: 'Statement', name: about.metadata.name };
  const evidence = { apiVersion: 'eval.chthonios.org/v1', namespace: ns, kind: 'Evidence', name: 'ev-1' };
  const add = (name, at, predicate, spec) => ({
    ...about, metadata: { ...about.metadata, name, annotations: { ...about.metadata.annotations, 'iac.chthonios.org/revision': '7' } },
    spec: { ...spec, predicate: { apiVersion: 'owl.chthonios.org/v1', namespace: at, kind: 'ObjectProperty', name: predicate } },
  });
  const added = [
    add(`${statement.name}-status`, 'context', 'status', { subject: statement, object: { apiVersion: 'skos.chthonios.org/v1', namespace: 'eval', kind: 'Concept', name: 'insufficient' } }),
    add('ev-1-supports', 'eval', 'supports', { subject: evidence, object: statement }),
    add('ev-1-refutes', 'eval', 'refutes', { subject: evidence, object: statement }),
  ];
  return { status: added[0].metadata.name, reader: { ...reader, async list(api, at, kind) { return [...await reader.list(api, at, kind), ...(kind === 'Statement' ? added : [])]; } } };
}

test("a claim's status and evidence links are not its Statements, even with its annotations", async () => {
  const plain = await snap();
  const s = await readSnapshot((await withSupport()).reader, ns);
  // Each item with its text and its revisions.
  assert.deepEqual(corpusItems(s), corpusItems(plain));
  assert.deepEqual({ ...s, statuses: plain.statuses, stored: plain.stored }, plain);
  assert.deepEqual([...s.statuses.values()], ['eval:insufficient']);
  assert.deepEqual(corpusWork(s, verdictsOf(plain)).items, []);
});

test("a rebuilt claim file doesn't name its status and evidence links, and the status is kept", async () => {
  const { reader, status } = await withSupport();
  const claimsOf = (files) => Object.entries(files).filter(([f]) => f.startsWith('claims/'));
  const rebuilt = async (r) => { const s = await readSnapshot(r, ns); return corpusWorkspace(s, await readStored(r, s)).files; };
  const files = await rebuilt(reader);
  assert.deepEqual(claimsOf(files), claimsOf(await rebuilt(handbookReader())));
  assert.ok(files['statements.yaml'].includes(`name: ${status}\n`));
});

test('the first line says what was not judged, and why', async () => {
  const s = await snap();
  const failures = corpusWork(s, []).items.map(({ member: m, claim, unit }, i) => ({ member: m, ...(claim !== undefined ? { claim } : { unit }), failure: i ? 'daily limit' : 'model or citation' }));
  const lead = (verdicts, fails) => corpusSummary(s, verdicts, fails).text.split('\n')[0];
  assert.match(lead([], failures), /^The check of \S+ judged nothing: 45 of 45 items were not judged \(daily limit: 44, model or citation: 1\)\. /);
  assert.match(lead([], []), /^The check of \S+ judged nothing: 45 of 45 items were not judged\. /);
  assert.match(lead([verdictFor(s, 'faithful', 's02-c04', 'entailed')], failures.slice(0, 3)),
    /^The check of \S+ isn't complete: 44 of 45 items were not judged \(no attempt recorded: 41, daily limit: 2, model or citation: 1\)\. 1 of 24 /);
});

test('a reason that names a thing by its number says what the thing is', async () => {
  const s = await readSnapshot(handbookReader(), ns);
  const { text } = writeClaim(s, member, 's02-c04');
  const [, called] = /^- (\S+ 1) \| /m.exec(text);
  const { name } = s.statements.find((x) => x.claim === 's02-c04').subject;
  const why = (reason, answer = 'overstated') => { const v = verdictFor(s, 'faithful', 's02-c04', answer); v.spec.rdfs = { comment: { value: reason, language: 'en' } }; return corpusSummary(s, [v]); };
  const sum = why(`It never identifies ${called}, nor Thing 99.`);
  assert.deepEqual(sum.faults[0].names, { [called]: name });
  assert.ok(sum.text.includes(`\n  ${called} is ${name}.\n`), sum.text);
  assert.deepEqual(corpusReport({ snapshot: s, summary: sum }).faults[0].names, { [called]: name });
  assert.ok(why(`What is ${called}?`, 'unsure').text.includes(`\n  ${called} is ${name}.\n`));
  assert.equal(why(`It says ${called}0.`).faults[0].names, undefined);
});
