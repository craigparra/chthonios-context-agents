import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splitUnits } from '../../src/ledger/units.js';
import { alignUnits, segments } from '../../src/update/align.js';

const align = (before, after) => {
  const [o, n] = [splitUnits(before), splitUnits(after)];
  const a = alignUnits(o, n);
  const text = (units) => (id) => units.find((u) => u.id === id).text;
  return { ...a, o, n, news: a.changed.map(text(n)), olds: a.gone.map(text(o)), segs: segments(a, n), oldText: text(o), newText: text(n) };
};
const para = (...p) => p.join('\n\n') + '\n';

test('no change gives nothing changed, nothing gone and no segments', () => {
  const doc = para('# One', 'Same here. Same here.', 'Suppliers must:', '- pay\n- report', '| A | B |\n|---|---|\n| 1 | 2 |');
  const a = align(doc, doc);
  assert.deepEqual([...a.same], a.n.map((u) => [u.id, u.id]));
  assert.deepEqual([a.changed, a.gone, a.segs], [[], [], []]);
});

test('a paragraph inserted at the top shifts every ID and changes only itself', () => {
  const a = align(para('# One', 'Alpha runs. Beta runs.', 'Gamma runs.'), para('# One', 'New words here.', 'Alpha runs. Beta runs.', 'Gamma runs.'));
  assert.deepEqual(a.news, ['New words here.']);
  assert.deepEqual(a.gone, []);
  assert.equal(a.same.size, a.o.length);
  for (const [n, o] of a.same) assert.equal(a.newText(n), a.oldText(o));
  assert.ok([...a.same].filter(([n, o]) => n !== o).length === 3);
});

test('one changed word changes one unit, which replaces the old one', () => {
  const a = align(para('# One', 'Alpha runs. Beta runs. Gamma runs.'), para('# One', 'Alpha runs. Beta walks. Gamma runs.'));
  assert.deepEqual([a.news, a.olds], [['Beta walks.'], ['Beta runs.']]);
  assert.deepEqual(a.segs, [{ units: a.changed, context: [a.n[0].id], replaces: a.gone }]);
});

test('of a sentence that is there twice, the one that was removed is gone', () => {
  const both = para('Alpha runs. Pay now. Beta runs. Pay now. Gamma runs.');
  const first = align(both, para('Alpha runs. Beta runs. Pay now. Gamma runs.'));
  assert.deepEqual([first.changed, first.gone], [[], [first.o[1].id]]);
  const second = align(both, para('Alpha runs. Pay now. Beta runs. Gamma runs.'));
  assert.deepEqual([second.changed, second.gone], [[], [second.o[3].id]]);
});

test('a repeated passage is matched to the one beside what it stands beside', () => {
  const lists = ['Suppliers must:', '- pay', 'Suppliers must:', '- report'];
  const a = align(para(...lists), para(...lists.slice(2)));
  assert.deepEqual([a.changed, a.olds], [[], ['Suppliers must:', 'pay']]);
  assert.deepEqual([...a.same.values()], a.o.slice(2).map((u) => u.id));
});

test('a changed lead-in changes the items under it, at every depth', () => {
  const list = '- pay\n- hold cover:\n  1. public\n  2. private';
  const a = align(para('Suppliers must:', list, 'Alpha runs.'), para('Suppliers should:', list, 'Alpha runs.'));
  assert.deepEqual(a.news, ['Suppliers should:', 'pay', 'hold cover:', 'public', 'private']);
  assert.equal(a.gone.length, 5);
});

test('a changed table header changes its rows, and is not changed itself', () => {
  const a = align('| A | B |\n|---|---|\n| 1 | 2 |\n', '| A | C |\n|---|---|\n| 1 | 2 |\n');
  assert.deepEqual(a.changed, [a.n[1].id]);
  assert.deepEqual(a.segs, [{ units: [a.n[1].id], context: [a.n[0].id], replaces: a.gone }]);
});

test('a structure unit is never in changed, and a renamed heading leaves the passages under it the same', () => {
  const a = align(para('# One', 'Alpha runs.'), para('# Two', 'Alpha runs.'));
  assert.deepEqual([a.changed, a.olds, a.segs], [[], ['One'], []]);
  assert.ok(!a.same.has(a.n[0].id));
});

test('the same words as another kind of unit are not the same passage', () => {
  const a = align(para('Alpha runs', 'Beta runs.'), para('- Alpha runs', 'Beta runs.'));
  assert.deepEqual(a.news, ['Alpha runs']);
});

test('a segment holds at most 12 units, and each has its lead-in and heading as context', () => {
  const items = (word) => Array.from({ length: 30 }, (_, i) => `- ${word} ${i}`).join('\n');
  const a = align(para('# Top', 'Suppliers must:', items('old')), para('# Top', 'Suppliers must:', items('new')));
  assert.deepEqual(a.segs.map((s) => s.units.length), [12, 12, 6]);
  assert.deepEqual(a.segs.flatMap((s) => s.units), a.changed);
  assert.deepEqual(a.segs.flatMap((s) => s.replaces), a.gone);
  for (const s of a.segs) {
    assert.deepEqual(s.context, [a.n[0].id, a.n[1].id]);
    assert.deepEqual(s.replaces.map((id) => a.oldText(id).replace('old', 'new')), s.units.map(a.newText));
  }
});

test('a changed lead-in in an earlier segment is still context for the later one', () => {
  const items = Array.from({ length: 14 }, (_, i) => `- item ${i}`).join('\n');
  const a = align(para('Suppliers must:', items), para('Suppliers should:', items));
  assert.deepEqual(a.segs.map((s) => [s.units.length, s.context]), [[12, []], [3, [a.n[0].id]]]);
});

test('a segment replaces only what went from its own place', () => {
  const a = align(para('# T', 'Alpha one. Keep this. Beta one. Keep that. Gamma one.'), para('# T', 'Alpha two. Keep this. Keep that. Gamma two.'));
  assert.deepEqual(a.segs.map((s) => s.replaces.map(a.oldText)), [['Alpha one.'], ['Gamma one.']]);
  assert.deepEqual(a.olds, ['Alpha one.', 'Beta one.', 'Gamma one.']);
});

test('a new heading ends a run', () => {
  const a = align(para('# T', 'Old words.'), para('# T', 'New words.', '## More', 'Other words.'));
  assert.deepEqual(a.segs.map((s) => [s.units.map(a.newText), s.context.map(a.newText)]), [[['New words.'], ['T']], [['Other words.'], ['More']]]);
});

test('an emptied source, and one that was empty, align', () => {
  assert.equal(align('Alpha runs.\n', '\n').gone.length, 1);
  assert.equal(align('\n', 'Alpha runs.\n').segs.length, 1);
});
