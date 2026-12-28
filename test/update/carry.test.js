import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { readSnapshot } from '../../src/checks/snapshot.js';
import { corpusItems, corpusWork, isCurrent, verdictName } from '../../src/checks/work.js';
import { writeClaim, writeUnit } from '../../src/checks/write.js';
import { splitUnits } from '../../src/ledger/units.js';
import { alignUnits, segments } from '../../src/update/align.js';
import { carryLedger, carryVerdicts, settle } from '../../src/update/carry.js';
import { planUpdate } from '../../src/update/plan.js';
import { handbookReader, member, ns } from '../corpus/handbook.js';

const snap = () => readSnapshot(handbookReader(), ns);
const sha = (text) => createHash('sha256').update(text).digest('hex');
const JUDGED = '2026-12-21T10:00:00.000Z';

function verdictFor(s, question, id, answer, extra = {}, of = member) {
  const written = question === 'faithful' ? writeClaim(s, of, id) : writeUnit(s, of, id);
  return {
    apiVersion: 'eval.chthonios.org/v1', kind: 'Verdict',
    metadata: { namespace: ns, name: verdictName(question, of, id), annotations: { 'iac.chthonios.org/revision': '4', note: 'kept' } },
    spec: {
      rdfs: { comment: { value: 'Because.', language: 'en' } },
      eval: { question, [question === 'faithful' ? 'claim' : 'unit']: id, inSource: written.source, sourceDigest: written.sourceDigest,
        revisions: JSON.stringify(written.statements), judgedText: written.text, answer, judgedBy: 'agents-server', judgeModel: 'm', ...extra },
      prov: { generatedAtTime: JUDGED },
    },
  };
}
const verdictsOf = (s) => corpusItems(s).map((i) => verdictFor(s, i.question, i.claim ?? i.unit, i.question === 'faithful' ? 'entailed' : 'complete', {}, i.member));

// The new version of a source, as an update builds it before any passage is ingested again.
function update(s, change, at = 0) {
  const m = s.members[at];
  const source = change(m.source);
  assert.ok(source !== m.source || change('') === '', 'the change must apply');
  const units = splitUnits(source);
  const raw = alignUnits(splitUnits(m.source), units);
  const alignment = settle(m.ledger, raw, units);
  const carried = carryLedger(m.ledger, raw, units);
  const kept = new Set(carried.flatMap((u) => u.claims ?? []));
  const members = s.members.map((x, i) => (i === at ? { ...m, source, sha256: sha(source), ledger: { ...m.ledger, units: carried } } : x));
  const next = { ...s, members, statements: s.statements.filter((x) => x.member !== m.ref.name || kept.has(x.claim)) };
  return { next, raw, alignment, units, carried, kept, was: (id) => m.ledger.units.find((u) => u.id === alignment.same.get(id)), text: (id) => units.find((u) => u.id === id).text };
}
const swap = (a, b) => (text) => text.replace(a, b);
const same = (text) => text;

// Eval's own rule, from services/eval/eval_service/checks.py in chthonios-context: what a judge is shown before the first claim.
function evalCurrent(v, s, statements) {
  const m = s.members.find((x) => x.ref.name === v.spec.eval.inSource.name);
  const { claim, unit, judgedText, sourceDigest, revisions } = v.spec.eval;
  const { units } = m.ledger;
  const focus = units.filter((u) => (claim ? (u.claims ?? []).includes(claim) : u.id === unit));
  const claims = new Set(claim ? [claim] : focus.flatMap((u) => [...(u.claims ?? []), ...(u.citedBy ?? [])]));
  const text = Array.from(m.source);
  const cut = (u) => text.slice(...u.range).join('');
  const [ids, parents] = [focus.map((u) => u.id), focus.map((u) => u.parent).filter(Boolean)];
  const context = units.filter((u) => !ids.includes(u.id) && (parents.includes(u.id) || (u.citedBy ?? []).some((c) => claims.has(c))));
  const heading = units.filter((u) => u.kind === 'heading' && u.range[0] < focus[0].range[0]).at(-1);
  const line = (label) => (u) => `${label} ${u.id}, lines ${u.lines[0]}-${u.lines[1]}: ${cut(u)}`;
  const shown = [`Section: ${heading ? cut(heading).replace(/^#+\s*/, '') : '(none)'}`, ...focus.map(line('Unit')), ...context.map(line('Context'))].join('\n') + '\n';
  const list = (x) => JSON.stringify(x.map((r) => `${r.name} ${r.revision}`).sort());
  return sourceDigest === m.sha256 && (!judgedText || judgedText === shown || judgedText.startsWith(shown + 'Claim ')) &&
    list(JSON.parse(revisions)) === list(statements);
}
function assertCurrent(v, s) {
  const { claim, unit, inSource } = v.spec.eval;
  const written = claim ? writeClaim(s, inSource.name, claim) : writeUnit(s, inSource.name, unit);
  assert.ok(isCurrent(v, written), `${v.metadata.name} is current`);
  assert.ok(evalCurrent(v, s, written.statements), `${v.metadata.name} is current for eval`);
}
const namesOf = (items) => items.map((v) => v.metadata.name).sort();
// The names of the items that the check has to judge once the carried Verdicts are stored and the others removed.
function left(s, u, verdicts) {
  const { store, remove } = carryVerdicts(s, u.next, verdicts, u.alignment);
  const held = new Map(verdicts.map((v) => [v.metadata.name, v]));
  for (const v of store) held.set(v.metadata.name, v);
  for (const n of remove) held.delete(n);
  return corpusWork(u.next, [...held.values()]).items.map((i) => i.claim ?? i.unit);
}

const HANDBOOK_TOP = '# Supplier handbook\n';
const insertTop = swap(HANDBOOK_TOP, `${HANDBOOK_TOP}\nRead this page first.\n`);

test('no change gives an empty changed, the same ledger and no Verdicts', async () => {
  const s = await snap();
  const u = update(s, same);
  assert.deepEqual([u.alignment.changed, u.alignment.gone], [[], []]);
  assert.deepEqual(u.carried, s.members[0].ledger.units);
  assert.deepEqual(carryVerdicts(s, u.next, verdictsOf(s), u.alignment), { store: [], remove: [], open: [] });
});

test('a paragraph at the top moves every unit, and only the new passage is asked about or judged', async () => {
  const s = await snap();
  const verdicts = verdictsOf(s);
  const u = update(s, insertTop);
  assert.deepEqual(u.alignment.changed.map(u.text), ['Read this page first.']);
  assert.deepEqual(u.alignment.gone, []);
  const { store, remove } = carryVerdicts(s, u.next, verdicts, u.alignment);
  assert.equal(store.length, verdicts.length);
  for (const v of store) assertCurrent(v, u.next);
  assert.deepEqual([...remove].sort(), namesOf(verdicts.filter((v) => v.spec.eval.unit)));
  assert.deepEqual(left(s, u, verdicts), []);
  for (const unit of u.carried.filter((x) => x.id !== u.alignment.changed[0])) {
    const { state, claims, citedBy, reason } = u.was(unit.id);
    assert.deepEqual([unit.state, unit.claims, unit.citedBy, unit.reason], [state, claims, citedBy, reason]);
  }
});

test('a carried unit verdict takes the new names, digest and text, and keeps its answer, judge and time', async () => {
  const s = await snap();
  const v = verdictFor(s, 'complete', 'u6-de25', 'incomplete', { omissions: '[]' });
  const before = structuredClone(v);
  const u = update(s, insertTop);
  const { store: [c], remove } = carryVerdicts(s, u.next, [v], u.alignment);
  assert.equal(c.metadata.name, `complete-${member}-u7-de25`);
  assert.deepEqual(remove, [`complete-${member}-u6-de25`]);
  assert.deepEqual(c.metadata, { namespace: ns, name: c.metadata.name, annotations: { note: 'kept' } });
  assert.deepEqual(c.spec, { ...v.spec, eval: { ...v.spec.eval, unit: 'u7-de25', sourceDigest: u.next.members[0].sha256, judgedText: writeUnit(u.next, member, 'u7-de25').text } });
  assert.match(c.spec.eval.judgedText, /^Unit u7-de25, lines 9-9: /m);
  assert.deepEqual(v, before, 'the Verdict given is not changed');
});

test("a person's verdict is carried in the same way", async () => {
  const s = await snap();
  const u = update(s, insertTop);
  const { store: [c] } = carryVerdicts(s, u.next, [verdictFor(s, 'faithful', 's02-c01', 'entailed', { judgedBy: 'person' })], u.alignment);
  assert.equal(c.spec.eval.judgedBy, 'person');
  assert.equal(c.spec.prov.generatedAtTime, JUDGED);
  assertCurrent(c, u.next);
});

// A source of plain sentences, with its claims: { claim: [the unit's text, the texts it cites] }.
function small(source, claims, { states = {}, name = member } = {}) {
  const split = splitUnits(source);
  const units = split.map(({ text, ...u }) => {
    const own = Object.keys(claims).filter((c) => claims[c][0] === text);
    const citedBy = Object.keys(claims).filter((c) => (claims[c][1] ?? []).includes(text));
    const state = u.kind === 'heading' ? 'structure' : own.length || citedBy.length ? 'claimed' : 'skipped';
    return { ...u, state, ...(own.length && { claims: own }), ...(citedBy.length && { citedBy }), ...(state === 'skipped' && { reason: 'says nothing' }), ...states[text] };
  });
  const ref = { apiVersion: 'bibo.chthonios.org/v1', kind: 'Document', namespace: ns, name };
  const statements = Object.keys(claims).map((claim) => ({ name: `${name}-${claim}-st`, claim, member: name, revision: '3', subject: { value: claim }, predicate: { name: 'says' }, object: { value: 'x' } }));
  return { namespace: ns, corpus: 'c', members: [{ ref, source, sha256: sha(source), ledger: { splitter: 'units/1', units } }], statements, resources: new Map(), predicates: new Map() };
}
const stateOf = (u) => Object.fromEntries(u.carried.map((x) => [u.text(x.id), [x.state, x.claims ?? [], x.citedBy ?? []]]));

test('one word changed in a sentence that three claims quote replaces those claims, and no other verdict goes stale', () => {
  const s = small('# T\n\nAlpha runs. Beta pays, files and signs. Gamma runs.\n',
    { a: ['Alpha runs.'], b1: ['Beta pays, files and signs.'], b2: ['Beta pays, files and signs.'], b3: ['Beta pays, files and signs.'], g: ['Gamma runs.'] });
  const u = update(s, swap('signs', 'seals'));
  assert.deepEqual(u.alignment.changed.map(u.text), ['Beta pays, files and seals.']);
  assert.deepEqual([...u.kept].sort(), ['a', 'g']);
  assert.deepEqual(stateOf(u)['Beta pays, files and seals.'], ['unexamined', [], []]);
  const { store, remove } = carryVerdicts(s, u.next, verdictsOf(s), u.alignment);
  assert.deepEqual(namesOf(store), namesOf(verdictsOf(u.next)));
  for (const v of store) assertCurrent(v, u.next);
  assert.deepEqual(remove.map((n) => n.replace(`-${member}`, '')).sort(), ['complete-' + s.members[0].ledger.units[2].id, 'faithful-b1', 'faithful-b2', 'faithful-b3']);
});

test("a Statement's label or background that changed with the source doesn't stop a verdict", async () => {
  const s = await snap();
  // Unit u2 is where the Trust's full name is, and holds what the graph says of it.
  const u = update(s, swap('This handbook applies to every supplier of the Harbour Water Trust (the Trust).', 'This guide applies to all suppliers.'));
  const said = (at) => writeClaim(at, member, 's02-c01').text.split('Claim s02-c01:')[1];
  assert.notEqual(said(s), said(u.next));
  const v = verdictFor(s, 'faithful', 's02-c01', 'entailed');
  const { store } = carryVerdicts(s, u.next, [v], u.alignment);
  assert.equal(store.length, 1);
  assertCurrent(store[0], u.next);
  // What the judge read of the claim stays, under the new version's passages.
  const after = (text) => text.slice(text.indexOf('Claim s02-c01:'));
  assert.equal(after(store[0].spec.eval.judgedText), after(v.spec.eval.judgedText));
});

test('of a sentence that is there twice, the removed one loses its claim and the other keeps its own', () => {
  const twice = 'Alpha runs. Pay now. Beta runs. Pay now. Gamma runs.\n';
  const s = small(twice, { a: ['Alpha runs.'], b: ['Beta runs.'], g: ['Gamma runs.'] });
  const { units } = s.members[0].ledger;
  for (const [i, claim] of [[1, 'p1'], [3, 'p2']]) {
    units[i] = { ...units[i], state: 'claimed', claims: [claim], reason: undefined };
    s.statements.push({ ...s.statements[0], name: `${claim}-st`, claim });
  }
  for (const [text, kept, went] of [['Alpha runs. Beta runs. Pay now. Gamma runs.\n', 'p2', 'p1'], ['Alpha runs. Pay now. Beta runs. Gamma runs.\n', 'p1', 'p2']]) {
    const u = update(s, () => text);
    assert.deepEqual([u.alignment.changed, u.alignment.gone.length], [[], 1]);
    assert.ok(u.kept.has(kept) && !u.kept.has(went));
    const { store, remove } = carryVerdicts(s, u.next, verdictsOf(s), u.alignment);
    assert.ok(remove.includes(`faithful-${member}-${went}`));
    assert.equal(store.length, 8);
    for (const v of store) assertCurrent(v, u.next);
    assert.deepEqual(left(s, u, verdictsOf(s)), []);
  }
});

test('a verdict is stored before another takes its name', () => {
  // The second "Pay now." gets the first one's place: its new name is the first one's old name, and so on.
  const s = small('Pay now. Pay now. Pay now.\n', { p: ['Pay now.'] });
  s.members[0].ledger.units.forEach((x, i) => { x.claims = [`p${i}`]; });
  s.statements = [0, 1, 2].map((i) => ({ ...s.statements[0], name: `p${i}-st`, claim: `p${i}` }));
  const verdicts = verdictsOf(s);
  const down = update(s, (t) => `Read this first. ${t}`);
  const up = update(down.next, () => 'Pay now. Pay now. Pay now.\n');
  for (const [from, u, held] of [[s, down, verdicts], [down.next, up, verdictsOf(down.next)]]) {
    const old = new Map(held.filter((v) => v.spec.eval.unit).map((v) => [v.spec.eval.revisions, v.metadata.name]));
    const { store, remove } = carryVerdicts(from, u.next, held, u.alignment);
    const units = store.filter((v) => v.spec.eval.unit);
    assert.equal(units.length, 3);
    units.forEach((v, i) => {
      const taken = units.findIndex((w) => old.get(w.spec.eval.revisions) === v.metadata.name);
      assert.ok(taken < i || taken === i, `${v.metadata.name} overwrites a Verdict that isn't stored yet`);
    });
    assert.ok(!remove.some((n) => namesOf(store).includes(n)), 'a name in use is not removed');
  }
});

test('a claim goes when a unit it cites changed, and its whole unit is asked about again', () => {
  const s = small('Alpha is Acme. Beta must pay. Gamma runs.\n',
    { a: ['Alpha is Acme.'], b1: ['Beta must pay.', ['Alpha is Acme.', 'Gamma runs.']], b2: ['Beta must pay.'], g: ['Gamma runs.'] });
  const u = update(s, swap('Acme', 'Zenith'));
  assert.deepEqual(u.raw.changed.map(u.text), ['Alpha is Zenith.']);
  assert.deepEqual(u.alignment.changed.map(u.text), ['Alpha is Zenith.', 'Beta must pay.']);
  assert.equal(u.alignment.gone.length, 2);
  // Gamma keeps its own claim, and no longer names the claim that went.
  assert.deepEqual(stateOf(u), { 'Alpha is Zenith.': ['unexamined', [], []], 'Beta must pay.': ['unexamined', [], []], 'Gamma runs.': ['claimed', ['g'], []] });
  // Its complete verdict judged that claim too, so it is judged again. Its own claim's is not.
  assert.deepEqual(left(s, u, verdictsOf(s)), [u.units[2].id]);
  assert.equal(segments(u.alignment, u.units).length, 1);
});

test('the change passes along a chain of citations', () => {
  const s = small('Alpha is Acme. It must pay. It pays monthly. Gamma runs.\n',
    { a: ['Alpha is Acme.'], b: ['It must pay.', ['Alpha is Acme.']], c: ['It pays monthly.', ['It must pay.']], g: ['Gamma runs.'] });
  const u = update(s, swap('Acme', 'Zenith'));
  assert.deepEqual(u.alignment.changed.map(u.text), ['Alpha is Zenith.', 'It must pay.', 'It pays monthly.']);
  assert.deepEqual([...u.kept], ['g']);
});

test('a lead-in stays while a claim still cites it, and is asked about again when none does', () => {
  const doc = 'Suppliers must:\n\n- pay\n- report\n';
  const s = small(doc, { p: ['pay', ['Suppliers must:']], r: ['report', ['Suppliers must:']] });
  const one = update(s, swap('- report', '- report twice'));
  assert.deepEqual(one.alignment.changed.map(one.text), ['report twice']);
  assert.deepEqual(stateOf(one)['Suppliers must:'], ['claimed', [], ['p']]);
  // A changed first item is between the lead-in and the next item, whose claim cites it. So no claim is left to cite it.
  assert.equal(update(s, swap('- pay', '- pay twice')).alignment.changed.length, 3);
  const both = update(s, () => 'Suppliers must:\n\n- pay twice\n- report twice\n');
  assert.deepEqual(both.alignment.changed.map(both.text), ['Suppliers must:', 'pay twice', 'report twice']);
  assert.deepEqual(stateOf(both)['Suppliers must:'], ['unexamined', [], []]);
});

test('a skipped unit that a lost claim cited keeps its state and reason', () => {
  const s = small('See below. Beta must pay.\n', { b: ['Beta must pay.', ['See below.']] }, { states: { 'See below.': { state: 'skipped', reason: 'a pointer' } } });
  const u = update(s, swap('must', 'may'));
  assert.deepEqual(u.alignment.changed.map(u.text), ['Beta may pay.']);
  assert.deepEqual(stateOf(u)['See below.'], ['skipped', [], []]);
  assert.equal(u.carried[0].reason, 'a pointer');
  assert.ok(!('citedBy' in u.carried[0]));
});

test('a claim that cites a heading goes when the heading changed', () => {
  const s = small('# Suppliers\n\nThey pay.\n', { p: ['They pay.', ['Suppliers']] });
  const u = update(s, swap('Suppliers', 'Buyers'));
  assert.deepEqual(u.alignment.changed.map(u.text), ['They pay.']);
  assert.equal(u.carried[0].state, 'structure');
});

test('a changed lead-in changes the items under it, whatever their state', async () => {
  const s = await snap();
  const u = update(s, swap('Except in emergencies, suppliers must:', 'Suppliers must:'));
  assert.deepEqual(u.alignment.changed.map(u.text), ['Suppliers must:', 'notify the Trust within 2 days', 'retain records for 7 years', 'and not subcontract without consent.']);
  for (const c of ['s02-c01', 's02-c02', 's02-c03']) assert.ok(!u.kept.has(c));
  assert.deepEqual(left(s, u, verdictsOf(s)), []);
  assert.deepEqual(segments(u.alignment, u.units).map((x) => x.units.length), [4]);
});

test('a verdict whose judge saw another heading or line breaks is not carried', () => {
  const s = small('# One\n\nAlpha runs and\nwalks.\n\n# Two\n\nBeta runs.\n', { a: ['Alpha runs and walks.'], b: ['Beta runs.'] });
  const names = (u) => namesOf(carryVerdicts(s, u.next, verdictsOf(s), u.alignment).store).map((n) => n.replace(`-${member}`, ''));
  for (const change of [swap('# One', '# Won'), swap('and\n', 'and ')]) {
    const u = update(s, change);
    assert.deepEqual(u.alignment.changed, []);
    assert.deepEqual([...u.kept], ['a', 'b']);
    assert.deepEqual(names(u), [`complete-${u.units[3].id}`, 'faithful-b']);
  }
});

test('a verdict whose claim gained a context unit is not carried', () => {
  const s = small('Alpha runs. Beta runs.\n', { a: ['Alpha runs.'], b: ['Beta runs.'] });
  const u = update(s, (t) => `${t}More.\n`);
  u.next.members[0].ledger.units[1].citedBy = ['a'];
  const { store } = carryVerdicts(s, u.next, [verdictFor(s, 'faithful', 'a', 'entailed'), verdictFor(s, 'faithful', 'b', 'entailed')], u.alignment);
  assert.deepEqual(namesOf(store), [`faithful-${member}-b`]);
});

test('a verdict that was already stale, or whose Statement has a new revision, is not carried', async () => {
  const s = await snap();
  const u = update(s, insertTop);
  const stale = verdictFor(s, 'faithful', 's02-c01', 'entailed', { sourceDigest: '0'.repeat(64) });
  const text = verdictFor(s, 'faithful', 's02-c02', 'entailed');
  text.spec.eval.judgedText = text.spec.eval.judgedText.replace('retain', 'keep');
  const broken = verdictFor(s, 'faithful', 's02-c04', 'entailed', { revisions: 'not json' });
  const moved = verdictFor(s, 'faithful', 's02-c03', 'entailed');
  u.next.statements = u.next.statements.map((x) => (x.claim === 's02-c03' ? { ...x, revision: '9' } : x));
  // The claims are still there, so the check replaces these Verdicts under the same names.
  assert.deepEqual(carryVerdicts(s, u.next, [stale, text, broken, moved], u.alignment), { store: [], remove: [], open: [] });
});

test('a verdict with no judgedText is carried without one', async () => {
  const s = await snap();
  const v = verdictFor(s, 'faithful', 's02-c01', 'entailed');
  delete v.spec.eval.judgedText;
  const u = update(s, insertTop);
  const { store: [c] } = carryVerdicts(s, u.next, [v], u.alignment);
  assert.ok(!('judgedText' in c.spec.eval));
  assertCurrent(c, u.next);
});

test('a passage that looks like the start of a claim hides no change after it', () => {
  // The toolkit's own test of the passages stops at the first claim-like line. Eval's doesn't.
  const s = small('```\nsay\nClaim x:\n- y\n```\n\nAlpha runs and\nwalks.\n\nBeta runs.\n', { b: ['say Claim x: - y', ['Alpha runs and walks.']], z: ['Beta runs.'] });
  const u = update(s, swap('and\n', 'and '));
  assert.deepEqual(u.alignment.changed, []);
  assert.deepEqual(carryVerdicts(s, u.next, [verdictFor(s, 'faithful', 'b', 'entailed')], u.alignment), { store: [], remove: [], open: [] });
});

test('a verdict that only the toolkit finds current is not carried, because the new text would make it current for eval', () => {
  const s = small('```\nsay\nClaim x:\n- y\n```\n\nAlpha runs.\n', { b: ['say Claim x: - y', ['Alpha runs.']] });
  const v = verdictFor(s, 'faithful', 'b', 'entailed');
  v.spec.eval.judgedText = v.spec.eval.judgedText.replace('Alpha runs.', 'Alpha walks.');
  const written = writeClaim(s, member, 'b');
  assert.ok(isCurrent(v, written) && !evalCurrent(v, s, written.statements));
  const u = update(s, (t) => `First.\n\n${t}`);
  assert.deepEqual(carryVerdicts(s, u.next, [v], u.alignment).store, []);
});

test('running it again after some Verdicts were stored loses none', async () => {
  const s = await snap();
  const verdicts = verdictsOf(s);
  const u = update(s, insertTop);
  const first = carryVerdicts(s, u.next, verdicts, u.alignment);
  for (const n of [1, 20, first.store.length]) {
    const held = new Map(verdicts.map((v) => [v.metadata.name, v]));
    for (const v of first.store.slice(0, n)) held.set(v.metadata.name, v);
    const again = carryVerdicts(s, u.next, [...held.values()], u.alignment);
    for (const v of again.store) held.set(v.metadata.name, v);
    for (const name of again.remove) held.delete(name);
    assert.deepEqual([...held.values()].sort((a, b) => (a.metadata.name < b.metadata.name ? -1 : 1)), [...first.store].sort((a, b) => (a.metadata.name < b.metadata.name ? -1 : 1)));
  }
});

test("another member's verdicts are left alone, and one update changes one member", () => {
  const [one, two] = [small('Alpha runs.\n', { a: ['Alpha runs.'] }), small('Alpha runs.\n', { x: ['Alpha runs.'] }, { name: `${member}-two` })];
  const s = { ...one, members: [...one.members, ...two.members], statements: [...one.statements, ...two.statements] };
  const u = update(s, (t) => `First. ${t}`);
  const { store, remove } = carryVerdicts(s, u.next, verdictsOf(s), u.alignment);
  assert.deepEqual([store.length, remove.length], [2, 1]);
  assert.ok(store.every((v) => v.spec.eval.inSource.name === member));
  assert.deepEqual(left(s, u, verdictsOf(s)), []);
  const both = update(u.next, (t) => `First. ${t}`, 1);
  assert.throws(() => carryVerdicts(s, both.next, [], both.alignment), /one member/);
});

test('settling twice gives the same alignment, and the ledger comes out the same from either', async () => {
  const s = await snap();
  const u = update(s, swap('less than £1,000', 'less than £2,000'));
  const { ledger } = s.members[0];
  assert.deepEqual(settle(ledger, u.alignment, u.units), u.alignment);
  assert.deepEqual(carryLedger(ledger, u.alignment, u.units), u.carried);
  const kept = new Set(u.alignment.same.values());
  // Every claim is with all that it cites, or gone from all of it.
  const all = u.carried.flatMap((x) => x.citedBy ?? []);
  assert.ok(all.every((c) => u.kept.has(c)));
  for (const x of ledger.units) if (!kept.has(x.id)) for (const c of [...(x.claims ?? []), ...(x.citedBy ?? [])]) assert.ok(!u.kept.has(c), c);
  assert.deepEqual(u.carried.filter((x) => x.state === 'unexamined').map((x) => x.id), u.alignment.changed);
});
