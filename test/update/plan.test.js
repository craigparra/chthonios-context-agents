import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openMisses } from '../../src/checks/sample.js';
import { corpusItems, isCurrent } from '../../src/checks/work.js';
import { writeClaim, writeUnit } from '../../src/checks/write.js';
import { splitUnits } from '../../src/ledger/units.js';
import { alignUnits } from '../../src/update/align.js';
import { carryVerdicts } from '../../src/update/carry.js';
import { planUpdate } from '../../src/update/plan.js';
import { allVerdicts, corpusOf, member, ns, verdictOn } from './helpers.js';

const plan = (s, source, more = {}) => {
  const p = planUpdate({ snapshot: s, member, bytes: Buffer.from(source), ...more });
  const [olds, news] = [s.members[0].source, source].map((t) => new Map(splitUnits(t).map((u) => [u.id, u.text])));
  return { ...p, asked: p.alignment.changed.map((id) => news.get(id)), went: p.gone.map((g) => olds.get(g.unit)), of: (text) => p.units.find((u) => news.get(u.id) === text), text: (id) => news.get(id) ?? olds.get(id) };
};
const idOf = (s, text) => splitUnits(s.members[0].source).find((u) => u.text === text).id;
const item = (s, id) => corpusItems(s).find((i) => (i.claim ?? i.unit) === id);
const PERSON = { judgedBy: 'person' };

test('the plan of an insertion at the top holds all of it, and asks about nothing else', () => {
  const s = corpusOf('# T\n\nAlpha supplies water. It is open daily.\n', { a: ['Alpha supplies water.'], b: ['It is open daily.', ['Alpha supplies water.']] });
  const p = plan(s, '# T\n\nRead this.\n\nAlpha supplies water. It is open daily.\n', { verdicts: allVerdicts(s) });
  assert.deepEqual(p.asked, ['Read this.']);
  assert.deepEqual(p.segments, [{ units: p.alignment.changed, context: [p.units[0].id], replaces: [], cited: [], words: [] }]);
  assert.deepEqual(p.gone, []);
  assert.equal(p.store.length, 4);
  assert.equal(p.remove.length, 2);
  assert.deepEqual(p.units.map((u) => u.state), ['structure', 'unexamined', 'claimed', 'claimed']);
});

test('the same bytes give an empty plan, whatever is open', () => {
  const s = corpusOf('Alpha runs. See below.\n', { a: ['Alpha runs.'] }, { states: { 'See below.': { state: 'unexamined' } } });
  const p = plan(s, s.members[0].source, { verdicts: allVerdicts(s), misses: [{ member, unit: idOf(s, 'Alpha runs.'), reason: 'x' }] });
  assert.deepEqual([p.asked, p.segments, p.gone, p.store, p.remove], [[], [], [], [], []]);
  assert.deepEqual(p.units, s.members[0].ledger.units);
});

test('a unit with an open miss is asked about again with the words of the person', () => {
  const s = corpusOf('Alpha runs. Except on Sunday. Closed in May.\n', { a: ['Alpha runs.'] }, { states: { 'Closed in May.': { state: 'captured' } } });
  const spot = (text, unitState, words) => {
    const unit = idOf(s, text);
    const written = writeUnit(s, member, unit);
    return { kind: 'SpotCheck', metadata: { namespace: ns, name: `spot-${unit}` }, spec: { rdfs: { comment: { value: words } }, eval: { unit, inSource: s.members[0].ref, answer: 'missing', unitState, sourceDigest: written.sourceDigest, revisions: '[]', judgedText: written.text }, prov: { generatedAtTime: '2026-12-28T00:00:00.000Z' } } };
  };
  const misses = openMisses(s, [spot('Except on Sunday.', 'skipped', 'It says when Alpha stops.'), spot('Closed in May.', 'captured', 'May is missing.')]);
  assert.equal(misses.length, 2);
  const p = plan(s, 'First. Alpha runs. Except on Sunday. Closed in May.\n', { misses });
  assert.deepEqual(p.asked, ['First.', 'Except on Sunday.', 'Closed in May.']);
  assert.deepEqual(p.segments.map((g) => g.words), [[], [
    { unit: p.alignment.changed[1], was: idOf(s, 'Except on Sunday.'), words: 'It says when Alpha stops.' },
    { unit: p.alignment.changed[2], was: idOf(s, 'Closed in May.'), words: 'May is missing.' }]]);
  assert.deepEqual(planUpdate({ snapshot: s, member, bytes: Buffer.from('First. Alpha runs. Except on Sunday. Closed in May.\n'), misses: misses.map((m) => ({ ...m, member: 'other' })) }).segments.length, 1, "another member's miss is not this one's");
});

test('the words of a person go with the passage that replaces theirs, or with what went', () => {
  const s = corpusOf('Alpha runs. Except on Sunday. Beta runs.\n', { a: ['Alpha runs.'], b: ['Beta runs.'] });
  const misses = [{ member, unit: idOf(s, 'Except on Sunday.'), state: 'wrong-skip', reason: 'It says when.' }];
  const edited = plan(s, 'Alpha runs. Except on Monday. Beta runs.\n', { misses });
  assert.deepEqual(edited.segments[0].words, [{ was: misses[0].unit, words: 'It says when.' }]);
  const removed = plan(s, 'Alpha runs. Beta runs.\n', { misses });
  assert.deepEqual(removed.segments, []);
  assert.deepEqual(removed.gone, [{ unit: misses[0].unit, claims: [], words: ['It says when.'] }]);
});

test("a person's failing verdict that can't be carried reopens its unit, and one that can be is carried", () => {
  const s = corpusOf('# One\n\nAlpha runs daily.\n\n# Two\n\nBeta runs.\n', { a: ['Alpha runs daily.'], b: ['Beta runs.'] });
  const [alpha, beta] = [idOf(s, 'Alpha runs daily.'), idOf(s, 'Beta runs.')];
  for (const verdict of [verdictOn(item(s, alpha), { ...PERSON, answer: 'incomplete' }, 'Daily is missing.'), verdictOn(item(s, 'a'), { ...PERSON, answer: 'overstated' }, 'Daily is missing.')]) {
    const p = plan(s, '# Won\n\nAlpha runs daily.\n\n# Two\n\nBeta runs.\n', { verdicts: [verdict, verdictOn(item(s, beta), { ...PERSON, answer: 'incomplete' }, 'Of Beta.')] });
    assert.deepEqual(p.asked, ['Alpha runs daily.']);
    assert.deepEqual(p.segments[0].words, [{ unit: p.alignment.changed[0], was: alpha, ...(verdict.spec.eval.claim && { claim: 'a' }), words: 'Daily is missing.' }]);
    assert.deepEqual(p.gone.slice(1), [{ unit: alpha, claims: ['a'], words: ['Daily is missing.'] }]);
    assert.deepEqual(p.store.map((v) => v.spec.rdfs.comment.value), ['Of Beta.']);
  }
  const passing = plan(s, '# Won\n\nAlpha runs daily.\n\n# Two\n\nBeta runs.\n', { verdicts: [verdictOn(item(s, alpha), PERSON)] });
  assert.deepEqual(passing.asked, []);
});

test('reopening a unit for its verdict reopens what then loses its ground', () => {
  // Alpha loses its section, so its claim goes. Beta's failing verdict judged that claim too, as it cites Beta.
  const s = corpusOf('Beta runs.\n\n# One\n\nAlpha runs.\n', { a: ['Alpha runs.', ['Beta runs.']], b: ['Beta runs.'] });
  const verdicts = ['Alpha runs.', 'Beta runs.'].map((t) => verdictOn(item(s, idOf(s, t)), { ...PERSON, answer: 'incomplete' }, `Of ${t}`));
  const p = plan(s, 'Beta runs.\n\n# Won\n\nAlpha runs.\n', { verdicts });
  assert.deepEqual(p.asked, ['Beta runs.', 'Alpha runs.']);
  assert.deepEqual(p.segments.flatMap((g) => g.words.map((w) => w.words)), ['Of Beta runs.', 'Of Alpha runs.']);
  assert.deepEqual(p.store, []);
});

test("a person's failing verdict that the answers stop is reported, not lost", () => {
  const s = corpusOf('Alpha runs.\n', { a: ['Alpha runs.'] });
  const verdict = verdictOn(item(s, idOf(s, 'Alpha runs.')), { ...PERSON, answer: 'incomplete' }, 'More.');
  const source = 'Alpha runs. It is new.\n';
  const p = plan(s, source, { verdicts: [verdict] });
  assert.equal(p.store.length, 1);
  // The new passage's claim cites Alpha, so the verdict no longer covers all that is judged with it.
  const units = p.units.map((u, i) => ({ ...u, state: 'claimed', ...(i ? { claims: ['n'] } : { citedBy: ['n'] }) }));
  const next = corpusOf(source, {});
  next.members[0].ledger.units = units;
  next.statements = [...s.statements, { ...s.statements[0], name: 'n-st', claim: 'n' }];
  const { store, open } = carryVerdicts(s, next, [verdict], p.alignment);
  assert.deepEqual([store, open], [[], [{ unit: idOf(s, 'Alpha runs.'), words: 'More.' }]]);
});

test('a changed heading is asked about when the old one had a claim, or was a gap or skipped', () => {
  const [old, now] = ['# Guide of 2024\n\nAlpha runs.\n', '# Guide of 2025\n\nAlpha runs.\n'];
  const claims = { a: ['Alpha runs.'] };
  const held = corpusOf(old, { ...claims, t: ['Guide of 2024'] });
  const p = plan(held, now);
  assert.deepEqual(p.asked, ['Guide of 2025']);
  assert.deepEqual(p.gone, [{ unit: idOf(held, 'Guide of 2024'), claims: ['t'] }]);
  assert.deepEqual(p.segments.map((g) => [g.units, g.replaces]), [[p.alignment.changed, [p.gone[0].unit]]]);
  assert.equal(p.units[0].state, 'unexamined');
  for (const state of ['gap', 'skipped']) assert.deepEqual(plan(corpusOf(old, claims, { states: { 'Guide of 2024': { state, reason: 'r' } } }), now).asked, ['Guide of 2025'], state);
  const plain = plan(corpusOf(old, claims), now);
  assert.deepEqual([plain.asked, plain.units[0].state], [[], 'structure']);
});

test('a matched heading that loses its claim through a citation is asked about', () => {
  const s = corpusOf('# Guide\n\nAlpha is Acme.\n', { t: ['Guide', ['Alpha is Acme.']], a: ['Alpha is Acme.'] });
  assert.deepEqual(plan(s, '# Guide\n\nAlpha is Zenith.\n').asked, ['Guide', 'Alpha is Zenith.']);
});

test('a heading that is asked about begins its own segment, and is context for the next', () => {
  const lines = Array.from({ length: 6 }, (_, i) => `Fact ${i} is old.`);
  const s = corpusOf(`# T\n\nIntro old.\n\n# Guide of 2024\n\n${lines.join('\n\n')}\n`, { t: ['Guide of 2024'] });
  const p = plan(s, `# T\n\nIntro new.\n\n# Guide of 2025\n\n${lines.join('\n\n').replaceAll('old', 'new')}\n`);
  assert.deepEqual(p.segments.map((g) => [g.units.length, g.context.map(p.text)]), [[1, ['T']], [4, ['T']], [3, ['Guide of 2025']]]);
});

test('a skipped unit is asked about again when its heading changed, and a claimed one is not', () => {
  const s = corpusOf('# Old rules\n\nPay weekly. Alpha runs.\n\n# Rest\n\nSee above.\n', { a: ['Alpha runs.'] });
  assert.deepEqual(plan(s, '# Rules in force\n\nPay weekly. Alpha runs.\n\n# Rest\n\nSee above.\n').asked, ['Pay weekly.']);
  assert.deepEqual(plan(s, '# Old rules\n\nPay weekly. Alpha runs.\n\n# Rest\n\n## In force\n\nSee above.\n').asked, ['See above.']);
  assert.deepEqual(plan(s, 'Pay weekly. Alpha runs.\n\n# Rest\n\nSee above.\n').asked, ['Pay weekly.']);
  const bare = corpusOf('They pay weekly. Alpha runs.\n', { a: ['Alpha runs.'] });
  assert.deepEqual(plan(bare, '# Obligations\n\nThey pay weekly. Alpha runs.\n').asked, ['They pay weekly.'], 'a first heading above it');
  assert.deepEqual(plan(bare, 'They pay weekly. Alpha runs. Beta runs.\n').asked, ['Beta runs.'], 'no heading before or after');
});

test('a skipped or gap unit is asked about again when its reason names a claim or a unit that went', () => {
  const source = 'Beta pays 5. Alpha runs. So Beta pays. It may pay. Beta again.\n';
  const beta = splitUnits(source)[0].id;
  const claims = { 's1-c1': ['Beta pays 5.'], 's1-c10': ['Alpha runs.'] };
  const states = (reason) => ({ states: { 'So Beta pays.': { state: 'skipped', reason: reason[0] }, 'It may pay.': { state: 'gap', reason: reason[1] }, 'Beta again.': { reason: reason[2] } } });
  const named = corpusOf(source, claims, states(['a repeat of claim s1-c1.', `see (${beta})`, 'as claim s1-c10 says']));
  assert.deepEqual(plan(named, source.replace('5', '6')).asked, ['Beta pays 6.', 'So Beta pays.', 'It may pay.']);
  // It passes on: a reason can name a unit that is itself asked about again.
  const chain = corpusOf(source, claims, states(['a repeat of s1-c1', `as ${splitUnits(source)[2].id}`, 'nothing']));
  assert.deepEqual(plan(chain, source.replace('5', '6')).asked, ['Beta pays 6.', 'So Beta pays.', 'It may pay.']);
});

test('a carried reason names a unit by its new ID, so that the next update finds it', () => {
  const source = 'Beta pays 5. So Beta pays.\n';
  const s = corpusOf(source, { b: ['Beta pays 5.'] }, { states: { 'So Beta pays.': { reason: `repeats ${splitUnits(source)[0].id}` } } });
  const p = plan(s, `First. ${source}`);
  assert.equal(p.of('So Beta pays.').reason, `repeats ${p.of('Beta pays 5.').id}`);
});

test('a claim is asked about again when something new falls between it and what it cites', () => {
  const s = corpusOf('# T\n\nAlpha supplies water. It is open daily. Gamma rests.\n', { a: ['Alpha supplies water.'], b: ['It is open daily.', ['Alpha supplies water.']], g: ['Gamma rests.'] });
  const asked = (source) => plan(s, source).asked;
  assert.deepEqual(asked('# T\n\nAlpha supplies water. Beta supplies power. It is open daily. Gamma rests.\n'), ['Beta supplies power.', 'It is open daily.']);
  assert.deepEqual(asked('# T\n\nAlpha supplies water. It is open daily. Beta supplies power. Gamma rests.\n'), ['Beta supplies power.']);
  assert.deepEqual(asked('# T\n\nBeta supplies power. Alpha supplies water. It is open daily. Gamma rests.\n'), ['Beta supplies power.']);
  assert.deepEqual(asked('# T\n\nAlpha supplies water.\n\n## Beta\n\nIt is open daily. Gamma rests.\n'), ['It is open daily.'], 'a new heading between them');
});

test('an edited row or a new item is asked about alone, though the others cite the header or lead-in across it', () => {
  const table = '| Who | When |\n|---|---|\n| Alpha | May |\n| Beta | June |\n| Gamma | July |\n';
  const [header, ...rows] = splitUnits(table).map((u) => u.text);
  const t = corpusOf(table, Object.fromEntries(rows.map((r, i) => [`r${i}`, [r, [header]]])));
  assert.deepEqual(plan(t, table.replace('May', 'March')).asked, [rows[0].replace('May', 'March')]);
  // Each item cites every lead-in above it, so a nested one cites two.
  const [top, inner] = ['Suppliers must:', 'hold cover for:'];
  const list = `${top}\n\n- pay\n- ${inner}\n  - fire\n  - flood\n- report\n`;
  const l = corpusOf(list, { p: ['pay', [top]], f: ['fire', [top, inner]], w: ['flood', [top, inner]], r: ['report', [top]] });
  assert.deepEqual(plan(l, list.replace('- pay', '- sign\n- pay')).asked, ['sign']);
  assert.deepEqual(plan(l, list.replace('  - fire', '  - theft\n  - fire')).asked, ['theft']);
  assert.deepEqual(plan(l, list.replace('must', 'should')).asked.length, 6, 'a changed lead-in still changes its items');
});

test('an item or a row that also cites another unit across something new is asked about', () => {
  const list = 'Alpha is a supplier.\n\nIt must:\n\n- pay\n- report\n';
  const s = corpusOf(list, { a: ['Alpha is a supplier.'], p: ['pay', ['It must:']], r: ['report', ['It must:', 'Alpha is a supplier.']] });
  assert.deepEqual(plan(s, list.replace('- pay', '- sign\n- pay')).asked, ['sign', 'report']);
  const beside = corpusOf(list, { a: ['Alpha is a supplier.'], p: ['pay', ['It must:']], r: ['report', ['It must:', 'pay']] });
  assert.deepEqual(plan(beside, list.replace('- report', '- sign\n- report')).asked, ['sign', 'report'], 'another item is not its lead-in');
  // A sentence that cites a lead-in it isn't under.
  const after = corpusOf(`${list}\nThat list is final.\n`, { p: ['pay', ['It must:']], r: ['report', ['It must:']], z: ['That list is final.', ['It must:']] });
  assert.deepEqual(plan(after, `${list.replace('- pay', '- sign\n- pay')}\nThat list is final.\n`).asked, ['sign', 'That list is final.']);
});

test('a citation of a later unit counts too, and one of another section does not', () => {
  const s = corpusOf('# T\n\nIt is open daily. Alpha supplies water.\n\n# U\n\nThey rest.\n', { b: ['It is open daily.', ['Alpha supplies water.']], a: ['Alpha supplies water.'], r: ['They rest.', ['Alpha supplies water.']] });
  assert.deepEqual(plan(s, '# T\n\nIt is open daily. Beta supplies power. Alpha supplies water.\n\n# U\n\nThey rest.\n').asked, ['It is open daily.', 'Beta supplies power.']);
  assert.deepEqual(plan(s, '# T\n\nIt is open daily. Alpha supplies water.\n\n# U\n\nBeta supplies power. They rest.\n').asked, ['Beta supplies power.']);
});

test('a verdict is carried when new labels make its written text too long', () => {
  const name = 'Alpha';
  const s = corpusOf(`${name} runs.\n`, { a: [`${name} runs.`] });
  const about = { apiVersion: 'v1', kind: 'Thing', name: 'alpha' };
  s.statements[0].subject = about;
  const alt = Array.from({ length: 12 }, (_, i) => `Label ${i} ${'x'.repeat(3000)}`);
  s.resources.set(`v1/${ns}/Thing/alpha`, { kind: 'Thing', labels: [name], alt });
  const verdicts = allVerdicts(s);
  const source = `Alpha runs.\n\n${alt.join('\n\n')}\n`;
  const p = plan(s, source, { verdicts });
  assert.equal(p.store.length, 2);
  const next = { ...s, members: [{ ...s.members[0], source, sha256: p.store[0].spec.eval.sourceDigest, ledger: { units: p.units } }] };
  assert.deepEqual(writeClaim(next, member, 'a'), { unchecked: 'over 32 KB' });
  // The update after that keeps it too.
  next.members[0].bytes = Buffer.from(source);
  assert.equal(plan(next, `First.\n\n${source}`, { verdicts: p.store }).store.length, 2);
});

test('a unit that nobody examined yet is asked about', () => {
  const s = corpusOf('Alpha runs. Beta runs.\n', { a: ['Alpha runs.'] }, { states: { 'Beta runs.': { state: 'unexamined', reason: undefined } } });
  assert.deepEqual(plan(s, 'First. Alpha runs. Beta runs.\n').asked, ['First.', 'Beta runs.']);
});

test('a lead-in with no live claim that nothing cites any more becomes a gap, as in the ledger', () => {
  const s = corpusOf('Suppliers must:\n\n- pay\n', { p: ['pay', ['Suppliers must:']], x: ['Suppliers must:'] }, { bare: ['x'] });
  const u = plan(s, 'Suppliers must:\n\n- pay twice\n').of('Suppliers must:');
  assert.deepEqual([u.state, u.reason, u.claims], ['gap', 'rejected: x', ['x']]);
  const live = corpusOf('Suppliers must:\n\n- pay\n', { p: ['pay', ['Suppliers must:']], x: ['Suppliers must:'] });
  assert.equal(plan(live, 'Suppliers must:\n\n- pay twice\n').of('Suppliers must:').state, 'claimed');
});

test('what went is listed with its claims, also when nothing replaces it', () => {
  const s = corpusOf('Alpha runs. Beta runs. Gamma runs.\n', { a: ['Alpha runs.'], b1: ['Beta runs.'], b2: ['Beta runs.'], g: ['Gamma runs.'] });
  const p = plan(s, 'Alpha runs. Gamma runs.\n');
  assert.deepEqual([p.segments, p.gone], [[], [{ unit: idOf(s, 'Beta runs.'), claims: ['b1', 'b2'] }]]);
});

test('a unit asked about again is in the segment that replaces it', () => {
  // 13 items keep their words under a new lead-in, after 3 new ones.
  const items = Array.from({ length: 13 }, (_, i) => `- item ${i}`).join('\n');
  const s = corpusOf(`Suppliers must:\n\n${items}\n`, {});
  const p = plan(s, `Suppliers should:\n\n- new a\n- new b\n- new c\n${items}\n`);
  for (const g of p.segments) for (const id of g.units) if (p.text(id).startsWith('item')) assert.ok(g.replaces.map(p.text).includes(p.text(id)), p.text(id));
  assert.deepEqual(p.segments.flatMap((g) => g.replaces).length, 14);
});

test('a source too long to compare is refused with its size', () => {
  const units = Array.from({ length: 20_000 }, (_, i) => ({ id: `u${i + 1}-0000`, kind: 'sentence', text: `t${i}`, parent: null }));
  assert.throws(() => alignUnits(units, units), /20000 units.*20000.*too long/s);
});

test('the open misses of 2,000 skipped units take under 3 seconds, with an answer on one or on each', () => {
  const s = corpusOf(`${Array.from({ length: 2000 }, (_, i) => `Supplier ${i} rests.`).join('\n\n')}\n`, {});
  const { ref, sha256, ledger } = s.members[0];
  const answers = ledger.units.map((u, i) => ({ metadata: { namespace: ns, name: `spot-${i}` }, spec: { rdfs: { comment: { value: 'It rests.' } },
    eval: { unit: u.id, inSource: ref, answer: 'missing', unitState: 'skipped', sourceDigest: sha256, revisions: '[]' }, prov: { generatedAtTime: '2026-12-28T00:00:00.000Z' } } }));
  for (const some of [answers.slice(0, 1), answers]) {
    const from = Date.now();
    assert.equal(openMisses(s, some).length, some.length);
    const took = Date.now() - from;
    assert.ok(took < 3000, `${took} ms`);
  }
});

test('2,000 units with a verdict on each take under 3 seconds', () => {
  const lines = Array.from({ length: 2000 }, (_, i) => `Supplier ${i} supplies part ${i % 90}.`);
  const s = corpusOf(`# T\n\n${lines.join('\n\n')}\n`, {});
  s.members[0].ledger.units.forEach((u, i) => { if (i) Object.assign(u, { state: 'claimed', claims: [`c${i}`], reason: undefined }); });
  s.statements = lines.map((_, i) => ({ name: `s${i + 1}`, claim: `c${i + 1}`, member, revision: '1', subject: { value: 'x' }, predicate: { name: 'p' }, object: { value: 'y' } }));
  const { units } = s.members[0].ledger;
  // Written by hand, because writing each out from the snapshot is what takes long.
  const text = (label, i) => `Section: T\nUnit ${units[i].id}, lines ${units[i].lines[0]}-${units[i].lines[1]}: ${lines[i - 1]}\nClaim c${i}:\n- x | p | y\n`;
  const verdicts = lines.map((_, k) => k + 1).map((i) => verdictOn({ question: 'complete', member, unit: units[i].id, written: { text: text('Unit', i), sourceDigest: s.members[0].sha256, statements: [{ name: `s${i}`, revision: '1' }] } }));
  assert.ok(isCurrent(verdicts[7], writeUnit(s, member, units[8].id)));
  const from = Date.now();
  const p = plan(s, `# T\n\nFirst.\n\n${lines.join('\n\n')}\n`, { verdicts });
  const took = Date.now() - from;
  assert.equal(p.store.length, 2000);
  assert.ok(took < 3000, `${took} ms`);
});
