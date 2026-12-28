import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { splitUnits } from '../../src/ledger/units.js';
import { account } from '../../src/ledger/ledger.js';

const SUPPLIER = 'Except in emergencies, suppliers must: notify the Trust within 2 days; retain records for 7 years; and not subcontract without consent.';
const TEXT = `# Duties\n\n${SUPPLIER}\n\nAlice chairs the board. ![chart](x.png)\n`;
const units = splitUnits(TEXT);
const id = (words) => units.find((u) => u.text.includes(words)).id;
const LEAD = id('Except');
const claim = (n, unit, evidence, more = {}) => ({ id: `s01-c0${n}`, unit, evidence, status: 'draft', statements: [`st${n}`], ...more });
const good = () => ({
  segment: 's01',
  units: [units[0].id, units.at(-1).id],
  claims: [
    claim(1, id('notify'), 'notify the Trust within 2 days', { context: [LEAD] }),
    claim(2, id('retain'), 'retain records for 7 years', { context: [LEAD] }),
    claim(3, id('subcontract'), 'not subcontract without consent', { context: [LEAD] }),
    claim(4, id('Alice'), 'Alice chairs the board'),
  ],
  gaps: [{ units: [id('chart')], reason: 'image not transcribed' }],
});
const run = (doc, { text = TEXT, complete = true, name = 'duties.md', more = [] } = {}) => account({
  sources: [{ name, bytes: Buffer.from(text) }, ...more], claimFiles: doc ? [{ file: 'claims/s01.yaml', doc }] : [], complete,
});
const state = (r, words) => r.ledgers[0].units.find((u) => u.id === id(words));

test('a complete segment passes, and the ledger holds no source text', () => {
  const r = run(good());
  assert.deepEqual([r.errors, r.warnings], [[], []]);
  const [l] = r.ledgers;
  assert.equal(l.format, 'chthonios-ledger/1');
  assert.deepEqual(l.source, { name: 'duties.md', sha256: createHash('sha256').update(TEXT).digest('hex') });
  assert.deepEqual(l.counts, { structure: 1, claimed: 5, skipped: 0, gap: 1, unexamined: 0 });
  assert.equal(state(r, 'Except').state, 'claimed');
  assert.deepEqual(state(r, 'notify').claims, ['s01-c01']);
  assert.equal(state(r, 'chart').reason, 'image not transcribed');
  assert.ok(!JSON.stringify(l).includes('notify'));
  assert.deepEqual(r.summary, ['ledger duties.md: 6 units: 5 claimed, 0 skipped, 1 gap, 0 unexamined']);
});

test('madeBy is stored in each ledger when it is given, and changes nothing else', () => {
  const plain = run(good()).ledgers[0];
  assert.equal('madeBy' in plain, false);
  const input = { sources: [{ name: 'duties.md', bytes: Buffer.from(TEXT) }], claimFiles: [{ file: 'claims/s01.yaml', doc: good() }], complete: true };
  assert.equal(JSON.stringify(account({ ...input, madeBy: undefined }).ledgers[0]), JSON.stringify(plain));
  const { madeBy, ...rest } = account({ ...input, madeBy: 'claude-opus-5-6; chth-ctx-ingest 0.1.15' }).ledgers[0];
  assert.equal(madeBy, 'claude-opus-5-6; chth-ctx-ingest 0.1.15');
  assert.equal(JSON.stringify(rest), JSON.stringify(plain));
});

test('removing any one claim or gap is an error', () => {
  for (let n = 0; n < 4; n++) {
    const doc = good();
    const [gone] = doc.claims.splice(n, 1);
    const r = run(doc);
    assert.ok(r.errors.some((e) => e.includes(gone.unit) && e.includes('has no claim')), `${gone.id}: ${r.errors}`);
  }
  assert.ok(run({ ...good(), gaps: [] }).errors.some((e) => e.includes('unreadable')));
});

test('a claim must cite every lead-in above its unit', () => {
  const doc = good();
  delete doc.claims[1].context;
  assert.deepEqual(run(doc).errors, [`claims/s01.yaml: claim s01-c02 doesn't cite its lead-in ${LEAD} in context: "Except in emergencies, suppliers must:"`]);
  const nested = 'Suppliers must:\n- keep records\n  - of sales\n';
  const [a, b, c] = splitUnits(nested);
  const doc2 = { units: [a.id, c.id], claims: [claim(1, c.id, 'of sales', { context: [b.id] })] };
  assert.ok(run(doc2, { text: nested }).errors.some((e) => e.includes(`lead-in ${a.id}`)));
});

test('evidence must be inside its unit, so one quote cannot cover several', () => {
  const doc = good();
  doc.claims[0].evidence = 'notify the Trust within 2 days; retain records for 7 years';
  assert.ok(run(doc).errors.some((e) => e.includes("s01-c01's evidence isn't in unit")));
  const ok = good();
  ok.claims[0].evidence = 'Notify  the trust\nwithin 2 days';
  assert.deepEqual(run(ok).errors, []);
  delete ok.claims[0].evidence;
  assert.ok(run(ok).errors.some((e) => e.includes('s01-c01 has no evidence')));
});

test('an edited source makes old unit IDs fail', () => {
  const r = run(good(), { text: TEXT.replace('2 days', '3 days') });
  assert.ok(r.errors.some((e) => e.includes(`no unit ${id('notify')}`)), r.errors.join('\n'));
});

test('bad references and reasons are errors', () => {
  const doc = good();
  doc.claims[3].unit = undefined;
  doc.claims[0].context = [LEAD, 'u99-beef'];
  doc.skipped = [{ lines: '1-2', reason: 'old form' }, { units: [LEAD] }];
  const e = run(doc).errors.join('\n');
  assert.match(e, /s01-c04 names no unit/);
  assert.match(e, /no unit u99-beef/);
  assert.match(e, /a skipped entry names no units/);
  assert.match(e, /skipped .* has no reason/);
});

test('a unit cannot be both claimed and skipped', () => {
  const doc = good();
  doc.skipped = [{ units: [id('Alice')], reason: 'out of scope' }];
  assert.ok(run(doc).errors.some((e) => e.includes('is skipped, but claim s01-c04 quotes it')));
});

test('claim status decides the state', () => {
  const alice = (more) => { const doc = good(); Object.assign(doc.claims[3], more); return run(doc); };
  assert.equal(state(alice({ status: 'merged', statements: [] }), 'Alice').state, 'claimed');
  assert.equal(state(alice({ status: 'deferred', statements: [] }), 'Alice').state, 'gap');
  assert.equal(state(alice({ status: 'rejected', statements: [] }), 'Alice').state, 'gap');
  assert.equal(state(alice({ status: 'skipped', statements: [], note: 'an opinion' }), 'Alice').state, 'skipped');
  assert.ok(alice({ status: 'skipped', statements: [] }).errors.some((e) => e.includes('s01-c04 is skipped with no note')));
  const none = alice({ statements: [] });
  assert.equal(state(none, 'Alice').state, 'unexamined');
  assert.ok(none.errors.some((e) => e.includes('has a claim but no Statement')));
  const doc = good(); doc.claims[3].statements = [];
  const partway = run(doc, { complete: false });
  assert.deepEqual(partway.errors, []);
  assert.ok(partway.warnings.some((w) => w.includes('has a claim but no Statement')));
});

test('units in no segment are a warning while working and an error at the end', () => {
  const doc = { ...good(), units: [units[0].id, id('subcontract')], gaps: [] };
  doc.claims.pop();
  const now = run(doc, { complete: false });
  assert.deepEqual(now.errors, []);
  assert.match(now.warnings.join('\n'), /duties\.md: 2 units are in no segment yet: /);
  assert.match(run(doc).errors.join('\n'), /2 units are in no segment/);
  assert.match(run(null).errors.join('\n'), /6 units are in no segment/);
});

test('segments must name their units, and must not overlap', () => {
  const doc = good(); delete doc.units;
  assert.ok(run(doc).errors.some((e) => e.includes('claims/s01.yaml: no units')));
  const r = account({ sources: [{ name: 'duties.md', bytes: Buffer.from(TEXT) }], claimFiles: [{ file: 'a.yaml', doc: good() }, { file: 'b.yaml', doc: { ...good(), claims: [] } }], complete: false });
  assert.ok(r.errors.some((e) => e.includes('b.yaml: unit') && e.includes('already in a.yaml')));
  assert.ok(run({ ...good(), units: [units.at(-1).id, units[0].id] }).errors.some((e) => e.includes('out of order')));
});

test('words that no claim quotes are pointed out', () => {
  const text = 'Alice chairs the board and she also runs the audit committee.';
  const [u] = splitUnits(text);
  const r = run({ units: [u.id], claims: [claim(1, u.id, 'Alice chairs the board')] }, { text });
  assert.deepEqual(r.warnings, [`duties.md ${u.id}: no claim quotes "and she also runs the audit committee"`]);
});

test('a quote that overlaps another one still counts', () => {
  const text = 'Tell the Trust when the contact changes, and confirm the new contact in writing.';
  const [u] = splitUnits(text);
  const short = claim(1, u.id, 'Tell the Trust when the contact changes');
  const long = claim(2, u.id, 'the contact changes, and confirm the new contact in writing');
  for (const claims of [[short, long], [long, short]]) assert.deepEqual(run({ units: [u.id], claims }, { text }).warnings, []);
});

test('an ordinary sentence that is only cited as context needs a claim or a reason', () => {
  const text = 'The Trust bought the works. It paid in March.';
  const [a, b] = splitUnits(text);
  const doc = { units: [a.id, b.id], claims: [claim(1, a.id, 'The Trust bought the works', { context: [b.id] })] };
  const r = run(doc, { text });
  assert.equal(r.ledgers[0].units[1].state, 'unexamined');
  assert.match(r.errors.join(), /only cited as context: "It paid in March\."/);
  const ok = run({ ...doc, skipped: [{ units: [b.id], reason: 'part of the purchase in claim s01-c01' }] }, { text });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.ledgers[0].units[1].state, 'skipped');
});

test('several sources are told apart by name', () => {
  const other = { name: 'b.md', bytes: Buffer.from('Bob sings.') };
  assert.ok(run(good(), { more: [other] }).errors.some((e) => e.includes('several sources, so it must name its source')));
  const r = run({ ...good(), source: 'source/duties.md' }, { more: [other], complete: false });
  assert.deepEqual(r.errors, []);
  assert.equal(r.ledgers.length, 2);
  assert.throws(() => run(good(), { more: [{ name: 'DUTIES.md', bytes: Buffer.from('x') }] }), /two sources are named/);
});

test('a source that is not UTF-8 text, or is empty, stops the check', () => {
  assert.throws(() => account({ sources: [{ name: 'a', bytes: Buffer.from([0xff, 0xfe, 0x41]) }], claimFiles: [], complete: false }), /a: not UTF-8/);
  assert.ok(account({ sources: [{ name: 'a', bytes: Buffer.from(' \n') }], claimFiles: [], complete: false }).errors.some((e) => e.includes('a: no text')));
});
