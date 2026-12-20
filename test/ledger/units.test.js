import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { splitUnits } from '../../src/ledger/units.js';

const shape = (text) => {
  const units = splitUnits(text);
  const n = new Map(units.map((u, i) => [u.id, i]));
  return units.map((u) => [u.kind, u.text, u.parent === null ? null : n.get(u.parent)]);
};
const texts = (text) => splitUnits(text).map((u) => u.text);

const SUPPLIER = 'Except in emergencies, suppliers must: notify the Trust within 2 days; retain records for 7 years; and not subcontract without consent.';

test('a semicolon list becomes a lead-in and its parts', () => {
  assert.deepEqual(shape(SUPPLIER), [
    ['lead-in', 'Except in emergencies, suppliers must:', null],
    ['clause', 'notify the Trust within 2 days', 0],
    ['clause', 'retain records for 7 years', 0],
    ['clause', 'and not subcontract without consent.', 0],
  ]);
});

test('the same list in Markdown has the same shape', () => {
  for (const gap of ['\n', '\n\n']) {
    assert.deepEqual(shape(`Except in emergencies, suppliers must:${gap}- notify the Trust within 2 days;\n- retain records\n  for 7 years\n\n- not subcontract. Consent is needed.\n\nOther text.`), [
      ['lead-in', 'Except in emergencies, suppliers must:', null],
      ['item', 'notify the Trust within 2 days', 0],
      ['item', 'retain records for 7 years', 0],
      ['item', 'not subcontract.', 0],
      ['item', 'Consent is needed.', 0],
      ['sentence', 'Other text.', null],
    ]);
  }
});

test('a joining word at the end of a list item stays with the item', () => {
  assert.deepEqual(shape('The supplier must:\n\n- keep records; and\n- keep backups; or\n- report breaches.'), [
    ['lead-in', 'The supplier must:', null],
    ['item', 'keep records; and', 0],
    ['item', 'keep backups; or', 0],
    ['item', 'report breaches.', 0],
  ]);
  assert.deepEqual(shape('Keep records; report breaches; and/or').map(([kind, text]) => [kind, text]), [
    ['clause', 'Keep records'],
    ['clause', 'report breaches; and/or'],
  ]);
});

test('semicolons without a lead-in still split', () => {
  assert.deepEqual(shape('Alice chairs the board; Bob chairs the audit committee.'), [
    ['clause', 'Alice chairs the board', null],
    ['clause', 'Bob chairs the audit committee.', null],
  ]);
});

test('an item with a nested list is the lead-in of that list', () => {
  assert.deepEqual(shape('Suppliers must\n1. keep records\n   a) of sales\n   b) of returns\n2. report them\n'), [
    ['lead-in', 'Suppliers must', null],
    ['lead-in', 'keep records', 0],
    ['item', 'of sales', 1],
    ['item', 'of returns', 1],
    ['item', 'report them', 0],
  ]);
});

test('a finished sentence before a list is not a lead-in', () => {
  assert.deepEqual(shape('The board met.\n\n- Alice resigned.')[1], ['item', 'Alice resigned.', null]);
});

test('headings and table headers give structure, rows point to their header', () => {
  assert.deepEqual(shape('# Fees\n\nOld title\n=====\n\n| Band | Fee |\n|---|---:|\n| A | 10 |\n| B | 20 |\n\n## Fees are never refunded.\n'), [
    ['heading', 'Fees', null],
    ['heading', 'Old title', null],
    ['header', '| Band | Fee |', null],
    ['row', '| A | 10 |', 2],
    ['row', '| B | 20 |', 2],
    ['sentence', 'Fees are never refunded.', null], // a full sentence is counted, whatever its style
  ]);
});

test('sentences end at punctuation, not at abbreviations or initials', () => {
  assert.deepEqual(texts('Dr. Smith met Philip K. Dick. See No. 5, e.g. Annex A. It ended at 5.30 p.m. in York! Acme Ltd. The end?'), [
    'Dr. Smith met Philip K. Dick.', 'See No. 5, e.g. Annex A.', 'It ended at 5.30 p.m. in York!', 'Acme Ltd.', 'The end?']);
  assert.deepEqual(texts('He said "Stop. Go." Then he left. (See above.) Done.'), ['He said "Stop. Go."', 'Then he left.', '(See above.)', 'Done.']);
});

test('brackets, quotations, code and URLs protect what is inside them', () => {
  assert.deepEqual(texts('Keep (a; b) and “c; d” and "e; f" and `g; h` and http://x.test/a;b here; then stop.'), [
    'Keep (a; b) and “c; d” and "e; f" and `g; h` and http://x.test/a;b here', 'then stop.']);
});

test('an unmatched bracket or quotation mark hides nothing after it', () => {
  assert.equal(splitUnits('A 5" pipe (new; fit it; test it. Then sign “off; now.').length, 5);
});

test('images and embeds are unreadable, and the text around them is kept', () => {
  assert.deepEqual(shape('See ![org chart](a.png) for roles.\n\n<iframe src="x"></iframe>').map(([k]) => k), ['sentence', 'unreadable', 'unreadable']);
});

test('fenced code is one unit; an unclosed fence does not swallow the rest', () => {
  assert.deepEqual(shape('```js\na; b\n\nc\n```\nAfter.').map(([k, t]) => [k, t]), [['code', 'a; b c'], ['sentence', 'After.']]);
  assert.deepEqual(texts('```\nOne. Two.'), ['One.', 'Two.']);
});

test('quotes, hard breaks, comments and front matter', () => {
  assert.deepEqual(texts('---\ntitle: X\nowner: Alice\n---\n> Quoted text\n> goes on. And on.\n\nName: A  \nRole: B<br>Start: C\n<!-- hidden -->'), [
    'title: X', 'owner: Alice', 'Quoted text goes on.', 'And on.', 'Name: A', 'Role: B', 'Start: C']);
});

test('ranges count code points and lines survive Windows endings', () => {
  const text = '\uFEFF# 😀 Title\r\n\r\nFirst 😀 one.\r\nSecond one.\r\n';
  const points = [...text];
  for (const u of splitUnits(text)) assert.equal(points.slice(...u.range).join('').replace(/\s+/g, ' '), u.text);
  assert.deepEqual(splitUnits(text).map((u) => u.lines), [[1, 1], [3, 3], [4, 4]]);
});

test('every letter and digit is in a unit or a known marker', () => {
  const text = fs.readFileSync(new URL('../../docs/evaluation.md', import.meta.url), 'utf8') + '\nFinal (a; b.\n\n\tindented text\n\n7) seven\n\n    * deep; deeper\n';
  assert.ok(splitUnits(text).length > 100); // throws if anything is left out
});

test('IDs are stable, unique and change with the text', () => {
  const a = splitUnits('One. Two. Two.');
  assert.deepEqual(a, splitUnits('One. Two. Two.'));
  assert.match(a[0].id, /^u1-[0-9a-f]{4}$/);
  assert.equal(new Set(a.map((u) => u.id)).size, 3);
  assert.notEqual(a[0].id, splitUnits('Won. Two. Two.')[0].id);
});

test('units prints one line for each unit', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'units-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.md'), SUPPLIER);
    const cli = new URL('../../bin/cli.js', import.meta.url).pathname;
    const r = spawnSync(process.execPath, [cli, 'units', 'a.md'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const [u1, u2] = splitUnits(SUPPLIER);
    assert.ok(r.stdout.includes(`${u1.id}\tlead-in\t1\t-\t${u1.text}\n${u2.id}\tclause\t1\t${u1.id}\t${u2.text}\n`), r.stdout);
    assert.equal(spawnSync(process.execPath, [cli, 'units'], { cwd: dir }).status, 2);
    assert.equal(spawnSync(process.execPath, [cli, 'units', 'none.md'], { cwd: dir }).status, 1);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});
