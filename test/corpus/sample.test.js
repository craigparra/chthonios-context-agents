import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readSnapshot } from '../../src/checks/snapshot.js';
import { corpusItems, isCurrent, verdictName } from '../../src/checks/work.js';
import { writeUnit } from '../../src/checks/write.js';
import { corpusSummary, writtenLists } from '../../src/checks/summary.js';
import { corpusRepairs } from '../../src/checks/repair.js';
import { corpusReport } from '../../src/checks/report.js';
import { answerSample, correctedFaults, drawSample, openMisses, processOf, sampleSize, seenOf } from '../../src/checks/sample.js';
import { corpusAssessment, handbookReader, member, ns } from './handbook.js';

const sha = (text) => createHash('sha256').update(text).digest('hex');
const T0 = Date.parse('2026-12-28T00:00:00.000Z');
const at = (i) => new Date(T0 + i * 1000);
const GENRE = 'unknown';
const REASON = 'only a greeting';
const MAKER = 'a-model; chth-ctx-ingest 1';

const unitOf = (s, id, m = 0) => s.members[m].ledger.units.find((u) => u.id === id);
const skip = (s, id) => Object.assign(unitOf(s, id), { state: 'skipped', reason: REASON });

// The handbook's snapshot, with a ledger that says what wrote it. Its member can be given a genre, as its record has it.
async function snap(genre, madeBy = MAKER) {
  const reader = handbookReader();
  const s = await readSnapshot({ ...reader, async read(api, where, kind, name) {
    const r = await reader.read(api, where, kind, name);
    if (genre === undefined || name !== member) return r;
    return { ...r, spec: { ...r.spec, eval: { genre: { namespace: 'eval', apiVersion: 'skos.chthonios.org/v1', kind: 'Concept', name: genre } } } };
  } }, ns);
  if (madeBy) s.members[0].ledger.madeBy = madeBy;
  return s;
}

// The handbook twice over, as two members with sources of their own.
async function pair(genres) {
  const s = await snap();
  const [one] = s.members;
  const other = structuredClone({ ...one, ref: { ...one.ref, name: 'second' } });
  s.members = [{ ...one, genre: genres[0] }, { ...other, genre: genres[1] }];
  s.statements = [...s.statements, ...s.statements.map((x) => ({ ...x, member: 'second' }))];
  return s;
}

// A passing complete Verdict for each claimed unit, except those given another answer. undefined gives none.
function verdicts(s, answers = {}) {
  return s.members.flatMap((m) => m.ledger.units.filter((u) => u.state === 'claimed').flatMap((u) => {
    const answer = u.id in answers ? answers[u.id] : 'complete';
    if (!answer) return [];
    const w = writeUnit(s, m.ref.name, u.id);
    return [{ metadata: { namespace: ns, name: verdictName('complete', m.ref.name, u.id) }, spec: { eval: { question: 'complete', unit: u.id, answer,
      sourceDigest: w.sourceDigest, revisions: JSON.stringify(w.statements), judgedText: w.text, judgedBy: 'agents-server', judgeModel: 'glm-5', skillVersion: '3' } } }];
  }));
}

const input = (s, change = {}) => ({ snapshot: s, verdicts: verdicts(s), spotChecks: [], assessment: undefined, ...change });
const processFor = (s, v = verdicts(s), name = member) => processOf(s, name, v, undefined);

// Clean or missing answers of another corpus with the same genre and process.
const earlier = (n, { answer = 'nothing-missing', from = 0, genre = GENRE, process = 'p' } = {}) => Array.from({ length: n }, (_, i) => ({
  apiVersion: 'eval.chthonios.org/v1', kind: 'SpotCheck', metadata: { namespace: 'elsewhere', name: `spot-other-u${i}-${from + i}` },
  spec: { eval: { unit: `u${i}`, inSource: { namespace: 'elsewhere', apiVersion: 'bibo.chthonios.org/v1', kind: 'Manual', name: 'other' }, answer, process, documentGenre: genre },
    prov: { generatedAtTime: at(from + i).toISOString() } } }));

// A person's answer on one unit of the snapshot.
function answered(s, id, { missing, when = 5000, name = member, ...more } = {}) {
  const u = s.members.find((m) => m.ref.name === name).ledger.units.find((x) => x.id === id);
  const item = { member: name, unit: id, unitState: u.state === 'skipped' ? 'skipped' : 'captured' };
  const written = writeUnit(s, name, id);
  return answerSample({ item, written, member: written.source, seed: 'x', process: processFor(s, undefined, name), genre: GENRE, missing, ...more }, at(when)).resources;
}

test('the size falls as clean answers add up, and a miss puts it back', () => {
  const size = (checks, of = { genre: GENRE, process: 'p' }) => sampleSize(checks, of).size;
  for (const [n, want] of [[0, 30], [99, 30], [100, 10], [299, 10], [300, 5], [400, 5]]) {
    assert.deepEqual(sampleSize(earlier(n), { genre: GENRE, process: 'p' }), { size: want, clean: n, lastMiss: undefined });
  }
  const missed = [...earlier(300), ...earlier(1, { answer: 'missing', from: 300 })];
  assert.deepEqual(sampleSize(missed, { genre: GENRE, process: 'p' }), { size: 30, clean: 0, lastMiss: at(300).toISOString() });
  assert.equal(size(earlier(300), { genre: 'ticket', process: 'p' }), 30);
  assert.equal(size(earlier(300), { genre: GENRE, process: 'q' }), 30);
  const mixed = [...missed, ...earlier(100, { from: 301 }), ...earlier(5, { answer: 'missing', from: 500, genre: 'ticket' })];
  assert.equal(size(mixed), 10, 'a miss of another genre says nothing of this one');
  assert.deepEqual(sampleSize([...mixed].reverse(), { genre: GENRE, process: 'p' }), sampleSize(mixed, { genre: GENRE, process: 'p' }));
});

test('a miss at the same moment as a clean answer comes last, and an answer with no time never lowers the size', () => {
  const pairOf = { genre: GENRE, process: 'p' };
  assert.equal(sampleSize([...earlier(1, { answer: 'missing' }), ...earlier(1)], pairOf).clean, 0);
  const undated = (list) => list.map((c) => ({ ...c, spec: { eval: c.spec.eval } }));
  assert.equal(sampleSize(undated(earlier(100)), pairOf).size, 30);
  assert.equal(sampleSize([...earlier(100), ...undated(earlier(1, { answer: 'missing' }))], pairOf).size, 30);
  const typed = earlier(100).map((c) => ({ ...c, spec: { ...c.spec, prov: { generatedAtTime: { value: c.spec.prov.generatedAtTime, datatype: 'xsd:dateTime' } } } }));
  assert.equal(sampleSize(typed, pairOf).size, 10);
});

test('a miss that is repaired and then answered clean still starts the count', async () => {
  const s = await snap();
  const process = processFor(s);
  const old = earlier(300, { process });
  const [miss] = answered(s, 'u2-cfa2', { missing: 'the date', when: 1000 });
  s.statements.find((x) => unitOf(s, 'u2-cfa2').claims.includes(x.claim)).revision = 'later';
  const [clean] = answered(s, 'u2-cfa2', { when: 2000 });
  const r = drawSample(input(s, { spotChecks: [...old, miss, clean] }));
  assert.deepEqual([r.size, r.clean, r.answered, r.misses], [30, 1, 1, 0]);
});

test('the same records give the same items in the same order, and another ledger gives another', async () => {
  const s = await snap();
  const a = drawSample(input(s));
  assert.equal(a.seed, sha([s.corpus, sha(s.members[0].ledgerBytes)].join(' ')));
  const ranked = [...a.items].map((i) => i.unit).sort((x, y) => (sha(`${a.seed} ${member} ${x}`) < sha(`${a.seed} ${member} ${y}`) ? -1 : 1));
  assert.deepEqual(a.items.map((i) => i.unit), ranked);
  const turned = await snap();
  turned.members[0].ledger.units.reverse();
  turned.statements.reverse();
  assert.deepEqual(drawSample({ ...input(await snap()), verdicts: verdicts(s).reverse() }), a);
  assert.deepEqual(drawSample(input(turned)).items.map((i) => i.unit), ranked);
  const other = await snap();
  other.members[0].ledgerBytes = Buffer.concat([Buffer.from(other.members[0].ledgerBytes), Buffer.from('\n')]);
  const b = drawSample(input(other));
  assert.notEqual(b.seed, a.seed);
  assert.notDeepEqual(b.items.map((i) => i.unit), ranked);
});

test('only captured, passed and skipped units are drawn, and a skipped one with its reason', async () => {
  const s = await snap();
  skip(s, 'u2-cfa2');
  unitOf(s, 'u3-0994').state = 'captured';
  unitOf(s, 'u5-fe1a').state = 'unexamined';
  const v = verdicts(s, { 'u6-de25': 'incomplete', 'u7-84f2': 'unsure', 'u8-fe7e': undefined });
  v.find((x) => x.spec.eval.unit === 'u9-33de').spec.eval.sourceDigest = 'earlier';
  const { items } = drawSample(input(s, { verdicts: v }));
  const kept = s.members[0].ledger.units.filter((u) => !['structure', 'gap', 'unexamined'].includes(u.state) && !['u6-de25', 'u7-84f2', 'u8-fe7e', 'u9-33de'].includes(u.id));
  assert.deepEqual(items.map((i) => i.unit).sort(), kept.map((u) => u.id).sort());
  for (const i of items) {
    assert.equal(i.text, writeUnit(s, member, i.unit).text);
    assert.equal(i.unitState, i.unit === 'u2-cfa2' ? 'skipped' : 'captured');
    assert.equal(i.reason, i.unit === 'u2-cfa2' ? REASON : undefined);
  }
});

test('writeUnit gives a skipped unit its reason, beside the text and not in it', async () => {
  const s = await snap();
  assert.equal('reason' in writeUnit(s, member, 'u2-cfa2'), false);
  const before = writeUnit(s, member, 'u2-cfa2').text;
  skip(s, 'u2-cfa2');
  const w = writeUnit(s, member, 'u2-cfa2');
  assert.deepEqual([w.reason, w.text], [REASON, before]);
});

test('a corpus with fewer passages than the size is drawn whole, and left reaches 0', async () => {
  const s = await snap();
  const first = drawSample(input(s));
  assert.deepEqual([first.size, first.clean, first.answered, first.left, first.items.length], [30, 0, 0, 21, 21]);
  const spotChecks = first.items.flatMap((i, n) => answered(s, i.unit, { when: 5000 + n }));
  const some = drawSample(input(s, { spotChecks: spotChecks.slice(0, 5) }));
  assert.deepEqual([some.answered, some.left, some.clean], [5, 16, 5]);
  assert.deepEqual(some.items, first.items.slice(5));
  const all = drawSample(input(s, { spotChecks }));
  assert.deepEqual([all.answered, all.left, all.items], [21, 0, []]);
  assert.equal(drawSample(input(s, { verdicts: [] })).left, 0);
});

test('answers with the same genre and process anywhere on the Chthonios server make the sample smaller', async () => {
  const s = await snap();
  const r = drawSample(input(s, { spotChecks: earlier(300, { process: processFor(s) }) }));
  assert.deepEqual([r.size, r.clean, r.answered, r.left, r.items.length], [5, 300, 0, 5, 5]);
});

test('an answered unit is asked again only when its Statements, passage or source change, and its old answer still counts', async () => {
  const id = 'u2-cfa2';
  const s = await snap();
  const spotChecks = answered(s, id);
  assert.equal(unitOf(s, id).state, 'claimed');
  const asks = (x) => { const r = drawSample(input(x, { spotChecks })); return [r.items.some((i) => i.unit === id), r.answered, r.clean]; };
  assert.deepEqual(asks(s), [false, 1, 1]);
  const statement = await snap();
  statement.statements.find((x) => unitOf(statement, id).claims.includes(x.claim)).revision = 'later';
  assert.deepEqual(asks(statement), [true, 0, 1]);
  const source = await snap();
  source.members[0].sha256 = 'later';
  assert.deepEqual(asks(source), [true, 0, 1]);
  const passage = await snap();
  unitOf(passage, 'u3-0994').citedBy = [...unitOf(passage, id).claims];
  assert.deepEqual(asks(passage), [true, 0, 1]);
});

test('an answer of another corpus on a member of the same name answers nothing here', async () => {
  const s = await snap();
  const [c] = answered(s, 'u2-cfa2');
  c.metadata.namespace = 'elsewhere';
  c.spec.eval.inSource = { ...c.spec.eval.inSource, namespace: 'elsewhere' };
  assert.deepEqual([drawSample(input(s, { spotChecks: [c] })).answered, drawSample(input(s, { spotChecks: [c] })).clean], [0, 1]);
});

test('with members of two genres, the larger size is used', async () => {
  const s = await pair(['document', 'ticket']);
  const v = verdicts(s);
  const clean = (genre, n, name) => earlier(n, { genre, process: processFor(s, v, name) });
  const size = (...spotChecks) => { const r = drawSample(input(s, { verdicts: v, spotChecks: spotChecks.flat() })); return [r.size, r.clean, r.left]; };
  assert.deepEqual(size(clean('document', 300, member)), [30, 0, 30]);
  assert.deepEqual(size(clean('document', 300, member), clean('ticket', 100, 'second')), [10, 100, 10]);
  assert.deepEqual(size(clean('document', 300, member), clean('ticket', 301, 'second')), [5, 300, 5]);
});

test("a member's genre is its concept's name, or unknown", async () => {
  assert.equal((await snap()).members[0].genre, 'unknown');
  assert.equal((await snap('meeting-notes')).members[0].genre, 'meeting-notes');
});

test('the process names what made the corpus, what judged it and the method', async () => {
  const s = await snap();
  assert.equal(processOf(await snap(undefined, null), member, [], undefined), 'unknown; units/1; unknown');
  s.members[0].ledger.madeBy = 'claude-opus-5-6; chth-ctx-ingest 0.1.15';
  const v = verdicts(s);
  v[0].spec.eval.judgeModel = 'a-model';
  v[1].spec.eval.skillVersion = '2';
  Object.assign(v[2].spec.eval, { judgedBy: 'person', judgeModel: 'nobody' });
  v.push({ metadata: { name: 'complete-another-u1' }, spec: { eval: { question: 'complete', unit: 'u1', judgeModel: 'elsewhere' } } });
  const assessment = corpusAssessment();
  assessment.spec.eval.computedBy = { namespace: 'eval', apiVersion: 'eval.chthonios.org/v1', kind: 'Method', name: 'method-3.0.0' };
  const want = 'claude-opus-5-6; chth-ctx-ingest 0.1.15; units/1; a-model; glm-5; 2; 3; method-3.0.0';
  assert.equal(processOf(s, member, v, assessment), want);
  assert.equal(processOf(s, member, [...v].reverse(), assessment), want);
});

test('a clean answer is one SpotCheck, and a miss on a captured unit also makes a failing Verdict', async () => {
  const s = await snap();
  const written = writeUnit(s, member, 'u2-cfa2');
  const args = { item: { member, unit: 'u2-cfa2', unitState: 'captured' }, written, member: written.source, seed: 'the-seed', process: 'p', genre: 'document' };
  const now = new Date('2026-12-28T09:05:07.123Z');
  const { resources: [clean, ...none] } = answerSample(args, now);
  assert.deepEqual(none, []);
  assert.deepEqual(clean, { apiVersion: 'eval.chthonios.org/v1', kind: 'SpotCheck', metadata: { namespace: ns, name: `spot-${member}-u2-cfa2-20261228090507` }, spec: {
    eval: { unit: 'u2-cfa2', inSource: written.source, sourceDigest: written.sourceDigest, revisions: JSON.stringify(written.statements), judgedText: written.text,
      unitState: 'captured', answer: 'nothing-missing', seed: 'the-seed', process: 'p', documentGenre: 'document' },
    prov: { generatedAtTime: '2026-12-28T09:05:07.123Z' } } });

  const { resources: [miss, verdict] } = answerSample({ ...args, missing: 'The date is missing.' }, now);
  assert.equal(miss.spec.eval.answer, 'missing');
  assert.equal(miss.spec.rdfs.comment.value, 'The date is missing.');
  assert.equal(verdict.kind, 'Verdict');
  assert.equal(verdict.metadata.name, `complete-${member}-u2-cfa2`);
  assert.deepEqual([verdict.spec.eval.answer, verdict.spec.eval.judgedBy, verdict.spec.rdfs.comment.value], ['incomplete', 'person', 'The date is missing.']);
  assert.ok(isCurrent(verdict, written));
  assert.throws(() => answerSample({ ...args, missing: '  ' }, now), /what is missing/i);
});

test('a miss on a captured unit is a fault of the summary, may be repaired, and counts as answered', async () => {
  const s = await snap();
  const [check, verdict] = answered(s, 'u2-cfa2', { missing: 'The date is missing.' });
  const v = [...verdicts(s, { 'u2-cfa2': undefined }), verdict];
  const summary = corpusSummary(s, v);
  assert.deepEqual(summary.faults.map((f) => [f.unit, f.answer, f.reason]), [['u2-cfa2', 'incomplete', 'The date is missing.']]);
  assert.deepEqual(corpusRepairs(s, summary, [], [check]).repair.map((r) => [r.unit, r.state]), [['u2-cfa2', 'fault']]);
  const r = drawSample(input(s, { verdicts: v, spotChecks: [check] }));
  assert.deepEqual([r.answered, r.left, r.misses, r.clean], [1, 20, 1, 0]);
  assert.ok(!r.items.some((i) => i.unit === 'u2-cfa2'));
});

test('a miss on a skipped unit gives the SpotCheck alone, and may be repaired until the unit is no longer skipped', async () => {
  const s = await snap();
  skip(s, 'u2-cfa2');
  const resources = answered(s, 'u2-cfa2', { missing: 'It names the owner.' });
  assert.deepEqual(resources.map((r) => [r.kind, r.spec.eval.unitState]), [['SpotCheck', 'skipped']]);
  const summary = corpusSummary(s, verdicts(s));
  assert.deepEqual(summary.faults, []);
  const repair = (x, checks) => corpusRepairs(x, corpusSummary(x, verdicts(x)), [], checks).repair;
  assert.deepEqual(repair(s, resources), [{ member, unit: 'u2-cfa2', state: 'wrong-skip', reason: 'It names the owner.', pass: 1, of: 3 }]);
  assert.deepEqual(corpusRepairs(s, summary, []).repair, []);
  const clean = answered(s, 'u2-cfa2', { when: 6000 });
  assert.deepEqual(repair(s, [...clean, ...resources]), [], 'the newest answer counts');
  const stale = structuredClone(resources);
  stale[0].spec.eval.sourceDigest = 'earlier';
  assert.deepEqual(repair(s, stale), []);
  unitOf(s, 'u2-cfa2').state = 'claimed';
  assert.deepEqual(repair(s, resources), []);
});

test('the report says how many of the sample are answered and how many are misses', async () => {
  const s = await snap();
  const base = { snapshot: s, summary: corpusSummary(s, verdicts(s)), assessment: corpusAssessment(), assessments: [] };
  assert.equal('sample' in corpusReport(base), false);
  const report = (spotChecks) => corpusReport({ ...base, sample: drawSample(input(s, { spotChecks })) });
  const lines = (r) => r.text.split('\n').filter((l) => /^Sample/.test(l));
  const none = report([]);
  assert.deepEqual(none.sample, { size: 30, clean: 0, answered: 0, left: 21, misses: 0, open: [], notShown: [] });
  assert.deepEqual(lines(none), ['Sample that a person checks: 0 of 21 passages answered, no misses.']);
  assert.match(none.text, /Needs a person:[^]*- 21 passages to check: /);
  assert.deepEqual(lines(report(answered(s, 'u2-cfa2', { missing: 'x' }).slice(0, 1))), ['Sample that a person checks: 1 of 21 passages answered, 1 miss.']);
  const all = s.members[0].ledger.units.filter((u) => u.state === 'claimed').flatMap((u) => answered(s, u.id));
  assert.doesNotMatch(report(all).text, /passages? to check/);
});

test('a miss starts the count again for its genre, whatever the process', async () => {
  const s = await snap();
  const v = verdicts(s);
  const old = earlier(300, { process: processFor(s, v) });
  // One unit was judged again by a newer version of the skill, so the process is another one.
  const rechecked = v.map((x) => (x.spec.eval.unit === 'u2-cfa2' ? { ...x, spec: { eval: { ...x.spec.eval, skillVersion: '4' } } } : x));
  assert.equal(drawSample(input(s, { verdicts: rechecked, spotChecks: old })).size, 30);
  const [check, verdict] = answered(s, 'u2-cfa2', { missing: 'the date', process: processFor(s, rechecked) });
  // The person's Verdict takes the place of the only one by that version, so the process is the old one again.
  const after = [...v.filter((x) => x.spec.eval.unit !== 'u2-cfa2'), verdict];
  assert.equal(processFor(s, after), processFor(s, v));
  const r = drawSample(input(s, { verdicts: after, spotChecks: [...old, check] }));
  assert.deepEqual([r.size, r.clean], [30, 0]);
  const later = earlier(100, { process: processFor(s, v), from: 6000 });
  assert.equal(drawSample(input(s, { verdicts: after, spotChecks: [...old, check, ...later] })).size, 10);
});

test('clean answers on the same unit, source and Statements count once', () => {
  const [one] = earlier(1);
  one.spec.eval = { ...one.spec.eval, sourceDigest: 'd', revisions: '[]' };
  const again = (change, when) => ({ ...one, spec: { eval: { ...one.spec.eval, ...change }, prov: { generatedAtTime: at(when).toISOString() } } });
  const clean = (...list) => sampleSize(list, { genre: GENRE, process: 'p' }).clean;
  assert.equal(clean(one, again({}, 5)), 1);
  assert.equal(clean(one, again({ revisions: '[1]' }, 5), again({ sourceDigest: 'e' }, 6), again({ unit: 'u9' }, 7)), 4);
});

test('the size stays 30 while nothing says what wrote the ledger', async () => {
  const s = await snap(undefined, null);
  const r = drawSample(input(s, { spotChecks: earlier(300, { process: processFor(s) }) }));
  assert.deepEqual([r.size, r.clean], [30, 300]);
});

test('each drawn passage has the digest of its text', async () => {
  const s = await snap();
  for (const i of drawSample(input(s)).items) {
    assert.equal(i.seen, seenOf(i.text));
    assert.match(i.seen, /^[0-9a-f]{12}$/);
  }
});

test('"nothing missing" can be corrected to a miss, and both answers stay', async () => {
  const s = await snap();
  const [clean] = answered(s, 'u2-cfa2');
  const [miss, verdict] = answered(s, 'u2-cfa2', { missing: 'The date.', previous: clean });
  assert.notEqual(miss.metadata.name, clean.metadata.name, 'an answer in the same second has a name of its own');
  assert.ok(miss.spec.prov.generatedAtTime > clean.spec.prov.generatedAtTime);
  assert.equal(verdict.spec.eval.answer, 'incomplete');
  const v = [...verdicts(s, { 'u2-cfa2': undefined }), verdict];
  const r = drawSample(input(s, { verdicts: v, spotChecks: [miss, clean] }));
  assert.deepEqual([r.answered, r.misses, r.clean], [1, 1, 0]);
  assert.deepEqual(r.answers, [{ member, unit: 'u2-cfa2', unitState: 'captured', answer: 'missing', missing: 'The date.' }]);
});

test('a miss on a skipped unit can be corrected, which ends its wrong skip and still resets the count', async () => {
  const s = await snap();
  skip(s, 'u2-cfa2');
  const [miss] = answered(s, 'u2-cfa2', { missing: 'It names the owner.' });
  const [clean] = answered(s, 'u2-cfa2', { previous: miss });
  assert.equal(openMisses(s, [miss]).length, 1);
  assert.deepEqual(openMisses(s, [miss, clean]), []);
  const r = drawSample(input(s, { spotChecks: [...earlier(300, { process: processFor(s) }), miss, clean] }));
  assert.deepEqual([r.size, r.clean, r.answered, r.misses], [30, 1, 1, 0]);
  assert.deepEqual(r.answers, [{ member, unit: 'u2-cfa2', unitState: 'skipped', answer: 'nothing-missing' }]);
});

test("a corrected miss on a claimed unit says that the person's failing Verdict is still there", async () => {
  const s = await snap();
  const written = writeUnit(s, member, 'u2-cfa2');
  const args = { item: { member, unit: 'u2-cfa2', unitState: 'captured' }, written, member: written.source, seed: 'x', process: 'p', genre: GENRE };
  const [, verdict] = answerSample({ ...args, missing: 'x' }, at(1)).resources;
  assert.match(answerSample({ ...args, verdict }, at(2)).text, /failing Verdict is still there.*overrule_verdict/);
  assert.doesNotMatch(answerSample({ ...args, verdict: verdicts(s)[0] }, at(2)).text, /overrule_verdict/);
  assert.doesNotMatch(answerSample({ ...args, verdict, missing: 'y' }, at(2)).text, /overrule_verdict/);
});

test("a fault that a person made says so, and says when their later answer corrected it", async () => {
  const s = await snap();
  const [miss, verdict] = answered(s, 'u2-cfa2', { missing: 'The date is missing.' });
  const read = (spotChecks, v = verdict) => {
    const summary = corpusSummary(s, [...verdicts(s, { 'u2-cfa2': undefined }), v]);
    const { text, faults } = corpusReport({ snapshot: s, summary: { ...summary, faults: correctedFaults(s, summary.faults, spotChecks) } });
    const { repair, gaps } = corpusRepairs(s, summary, [], spotChecks);
    return { summary, text, fault: faults[0], repair, gaps };
  };
  const wrong = { member, claim: 's02-c01', judgedBy: 'person', reason: 'It is 3 days.' };
  assert.ok(writtenLists({ faults: [wrong], unsure: [], unchecked: [], gaps: [] }).includes('- supplier-handbook, claim s02-c01: a person found it wrong: It is 3 days.'));
  const said = '- supplier-handbook, unit u2-cfa2: a person found something missing: The date is missing.';
  const clears = 'The person has since said that nothing is missing. overrule_verdict clears it.';

  const open = read([miss]);
  assert.ok(open.summary.text.includes(`${said}\n`), open.summary.text);
  const shown = /^- unit u2-cfa2, ".+": a person found something missing: The date is missing\./m;
  assert.match(open.text, shown);
  assert.match(open.text, /\n- 1 fault: repair the claims/);
  for (const f of [open.fault, open.repair[0]]) assert.deepEqual([f.judgedBy, f.reason, f.corrected], ['person', 'The date is missing.', undefined]);

  const [clean] = answered(s, 'u2-cfa2', { when: 6000 });
  const later = read([miss, clean]);
  assert.match(later.text, shown);
  assert.ok(later.text.includes(` The date is missing. ${clears}\n`), later.text);
  assert.match(later.text, /\n- 1 fault that a person has since corrected: overrule_verdict clears it\./);
  assert.doesNotMatch(later.text, /repair the claims/);
  for (const f of [later.fault, later.repair[0]]) assert.deepEqual([f.judgedBy, f.reason, f.corrected], ['person', 'The date is missing.', clears]);

  // An answer from before the miss, or on other Statements, corrects nothing.
  const [before] = answered(s, 'u2-cfa2', { when: 4000 });
  const other = structuredClone(clean);
  other.spec.eval.revisions = '[]';
  for (const c of [before, other]) assert.equal(read([miss, c]).fault.corrected, undefined);
  // A judge's fault is the judge's, whatever a person answered.
  const [judged] = verdicts(s, { 'u2-cfa2': 'incomplete' }).filter((v) => v.metadata.name === verdict.metadata.name);
  const byJudge = read([miss, clean], judged);
  assert.deepEqual([byJudge.fault.judgedBy, byJudge.fault.corrected], [undefined, undefined]);
  assert.doesNotMatch(byJudge.text, /a person found/);
});

test('a fault that a person has corrected is never out of passes, so nobody records a gap for it', async () => {
  const s = await snap();
  const [miss, verdict] = answered(s, 'u2-cfa2', { missing: 'The date is missing.' });
  const summary = corpusSummary(s, [verdict]);
  const history = [1, 2, 3].map((n) => ({ check: `c${n}`, finished: n, listed: [{ member, unit: 'u2-cfa2', judged: `t${n}` }], unchecked: [] }));
  assert.equal(corpusRepairs(s, summary, history, [miss]).gaps.length, 1);
  const { repair, gaps } = corpusRepairs(s, summary, history, [miss, ...answered(s, 'u2-cfa2', { when: 6000 })]);
  assert.deepEqual([gaps.length, repair.length, repair[0].pass, repair[0].of], [0, 1, 3, 3]);
});

test("a wrong skip stays while the unit is skipped, whatever becomes of its Statements", async () => {
  const s = await snap();
  skip(s, 'u2-cfa2');
  const miss = answered(s, 'u2-cfa2', { missing: 'It names the owner.' });
  s.statements.find((x) => unitOf(s, 'u2-cfa2').claims.includes(x.claim)).revision = 'later';
  assert.equal(corpusRepairs(s, corpusSummary(s, verdicts(s)), [], miss).repair[0].state, 'wrong-skip');
  const r = drawSample(input(s, { spotChecks: miss }));
  assert.deepEqual([r.answered, r.misses], [1, 1]);
  s.members[0].sha256 = 'later';
  assert.deepEqual(openMisses(s, miss), []);
});

test('a unit that is skipped after it was answered is not cleared by the old answer, and an old miss still holds', async () => {
  const s = await snap();
  const clean = answered(s, 'u2-cfa2');
  const miss = answered(s, 'u2-cfa2', { missing: 'The date.' });
  const { claims } = unitOf(s, 'u2-cfa2');
  s.statements = s.statements.filter((x) => !claims.includes(x.claim));
  skip(s, 'u2-cfa2');
  assert.ok(drawSample(input(s, { spotChecks: clean })).items.some((i) => i.unit === 'u2-cfa2'));
  assert.deepEqual(openMisses(s, miss.slice(0, 1)).map((x) => x.state), ['wrong-skip']);
});

test('a miss on a unit that the ledger says is captured may be repaired', async () => {
  const s = await snap();
  unitOf(s, 'u2-cfa2').state = 'captured';
  const miss = answered(s, 'u2-cfa2', { missing: 'The date.' });
  assert.deepEqual(corpusSummary(s, [miss[1]]).faults, []);
  assert.deepEqual(corpusRepairs(s, corpusSummary(s, []), [], miss.slice(0, 1)).repair, [{ member, unit: 'u2-cfa2', state: 'missed', reason: 'The date.', pass: 1, of: 3 }]);
});

// Makes one unit's written text too long, through a claim that is linked to it.
function lengthen(s, id) {
  const x = s.statements.find((y) => unitOf(s, id).claims.includes(y.claim));
  s.statements.push({ ...x, name: 'zz-long', object: { value: 'x'.repeat(33_000) } });
}

test('a passage too long to show is listed, and an open miss on it is kept', async () => {
  const s = await snap();
  skip(s, 'u2-cfa2');
  const miss = answered(s, 'u2-cfa2', { missing: 'It names the owner.' });
  lengthen(s, 'u2-cfa2');
  const r = drawSample(input(s));
  assert.deepEqual(r.notShown, [{ member, unit: 'u2-cfa2', unitState: 'skipped', reason: 'over 32 KB' }]);
  assert.ok(!r.items.some((i) => i.unit === 'u2-cfa2'));
  assert.equal(openMisses(s, miss).length, 1);
  const { text, sample } = corpusReport({ snapshot: s, summary: corpusSummary(s, verdicts(s)), sample: r });
  assert.match(text, /Sample that a person checks: 0 of 20 passages answered, no misses\. 1 more can't be shown\./);
  assert.match(text, /\nPassages that can't be shown:\n- supplier-handbook, unit u2-cfa2: over 32 KB/);
  assert.deepEqual(sample.notShown, r.notShown);
});

test('the report names each open wrong skip among what needs a person', async () => {
  const s = await snap();
  for (const u of s.members[0].ledger.units) if (u.state === 'gap') u.state = 'structure';
  skip(s, 'u2-cfa2');
  const spotChecks = s.members[0].ledger.units.filter((u) => u.state === 'claimed').flatMap((u) => answered(s, u.id));
  spotChecks.push(...answered(s, 'u2-cfa2', { missing: 'It names the owner.' }));
  const items = corpusItems(s).map((i) => ({ metadata: { name: verdictName(i.question, i.member, i.claim ?? i.unit) }, spec: { eval: { answer: i.claim ? 'entailed' : 'complete',
    sourceDigest: i.written.sourceDigest, revisions: JSON.stringify(i.written.statements) } } }));
  const r = corpusReport({ snapshot: s, summary: corpusSummary(s, items), sample: drawSample(input(s, { spotChecks })), open: openMisses(s, spotChecks) });
  const needs = r.text.slice(r.text.indexOf('Needs a person')).split('\n\n')[0];
  assert.equal(needs.trim(), 'Needs a person:\n- supplier-handbook, unit u2-cfa2 is skipped, and a person found something missing: It names the owner. Repair it.');
  assert.deepEqual(r.sample.open, [{ member, unit: 'u2-cfa2', state: 'wrong-skip', reason: 'It names the owner.' }]);
});

test('a miss on a skipped unit holds when a claim that cites it cites another unit too', async () => {
  const s = await snap();
  skip(s, 'u5-fe1a');
  const miss = answered(s, 'u5-fe1a', { missing: 'The exception.' });
  const before = writeUnit(s, member, 'u5-fe1a').text;
  unitOf(s, 'u2-cfa2').citedBy = [unitOf(s, 'u5-fe1a').citedBy[0]];
  assert.notEqual(writeUnit(s, member, 'u5-fe1a').text, before);
  const open = [{ member, unit: 'u5-fe1a', state: 'wrong-skip', reason: 'The exception.' }];
  assert.deepEqual(openMisses(s, miss), open);
  assert.deepEqual(corpusRepairs(s, corpusSummary(s, verdicts(s)), [], miss).repair, [{ ...open[0], pass: 1, of: 3 }]);
  assert.equal(drawSample(input(s, { spotChecks: miss })).misses, 1);
  const clean = answered(s, 'u5-fe1a', { previous: miss[0] });
  delete unitOf(s, 'u2-cfa2').citedBy;
  const r = drawSample(input(s, { spotChecks: [...miss, ...clean] }));
  assert.deepEqual([r.misses, r.items.some((i) => i.unit === 'u5-fe1a')], [0, true], 'the clean answer goes stale, and the miss that it corrected stays corrected');
  assert.deepEqual(openMisses(s, [...miss, ...clean]), []);
});

test('a corrected miss does not come back when the unit is skipped later', async () => {
  const s = await snap();
  const [miss] = answered(s, 'u2-cfa2', { missing: 'The date.' });
  const [clean] = answered(s, 'u2-cfa2', { previous: miss });
  const [again] = answered(s, 'u2-cfa2', { missing: 'The owner.', previous: clean });
  const { claims } = unitOf(s, 'u2-cfa2');
  s.statements = s.statements.filter((x) => !claims.includes(x.claim));
  skip(s, 'u2-cfa2');
  assert.deepEqual(openMisses(s, [miss, clean]), []);
  assert.ok(drawSample(input(s, { spotChecks: [clean, miss] })).items.some((i) => i.unit === 'u2-cfa2'));
  assert.deepEqual(openMisses(s, [miss, clean, again]).map((x) => x.reason), ['The owner.'], 'a miss after the correction holds');
  const elsewhere = { ...clean, spec: { ...clean.spec, eval: { ...clean.spec.eval, sourceDigest: 'another' } } };
  assert.equal(openMisses(s, [miss, elsewhere]).length, 1, 'an answer on another source corrects nothing');
});

test('a clean answer after a repair corrects no miss, so the miss is open when the unit is skipped again', async () => {
  const s = await snap();
  const { claims } = unitOf(s, 'u2-cfa2');
  const own = s.statements.filter((x) => claims.includes(x.claim));
  s.statements = s.statements.filter((x) => !own.includes(x));
  skip(s, 'u2-cfa2');
  const [miss] = answered(s, 'u2-cfa2', { missing: 'It names the owner.', when: 1000 });
  const without = s.statements;
  s.statements = [...without, ...own].sort((x, y) => (x.name < y.name ? -1 : 1));
  unitOf(s, 'u2-cfa2').state = 'claimed';
  const [clean] = answered(s, 'u2-cfa2', { when: 2000 });
  assert.deepEqual(openMisses(s, [miss, clean]), []);
  s.statements = without;
  skip(s, 'u2-cfa2');
  assert.deepEqual(openMisses(s, [miss, clean]).map((x) => [x.state, x.reason]), [['wrong-skip', 'It names the owner.']]);
});
