import { test } from 'node:test';
import assert from 'node:assert/strict';
import YAML from 'yaml';
import { getBlock, parseRows, renderIndex, setBlock, setFrontMatter, upsertRow } from '../../src/mcp/discovery.js';

const AT = '2026-12-13T00:00:00Z';
const front = (text) => YAML.parse(/^---\n([\s\S]*?)\n---\n/.exec(text)[1]);
const row = (namespace, over = {}) => ({ namespace, title: `T ${namespace}`, covers: `About ${namespace}.`, ...over });

test('setBlock replaces its own block and nothing else', () => {
  const text = '# Mine\n\nkeep\n\n<!-- chth-ctx:graphs -->\nold\n<!-- /chth-ctx:graphs -->\n\ntail\n';
  assert.equal(setBlock(text, 'graphs', 'Graphs', 'new $& $1'), text.replace('old', () => 'new $& $1'));
  assert.equal(getBlock(text, 'graphs'), 'old');
  assert.equal(getBlock(text, 'documents'), null);
});

test('setBlock appends a headed block when there is none', () => {
  const out = setBlock('# Mine\n\nkeep\n', 'graphs', 'Graphs', 'body');
  assert.equal(out, '# Mine\n\nkeep\n\n# Graphs\n\n<!-- chth-ctx:graphs -->\nbody\n<!-- /chth-ctx:graphs -->\n');
});

test('upsertRow creates DISCOVER.md, pointing at the vocabularies', () => {
  const text = upsertRow(null, row('context-pay'), AT);
  const fm = front(text);
  assert.equal(fm.okf_version, '0.3');
  assert.equal(fm.type, 'Index');
  assert.equal(fm.generated.at, AT);
  assert.match(text, /\]\(index\.md\)/);
  assert.deepEqual(parseRows(text), [row('context-pay')]);
});

test('upsertRow keeps rows sorted, with a subtopic after its topic, and replaces only its own', () => {
  let text = null;
  for (const r of [row('zeta'), row('context-pay-cards', { parent: 'context-pay' }), row('context-pay')]) text = upsertRow(text, r, AT);
  assert.deepEqual(parseRows(text).map((r) => r.namespace), ['context-pay', 'context-pay-cards', 'zeta']);
  assert.equal(parseRows(text)[1].parent, 'context-pay');
  const next = upsertRow(text, row('Context-Pay', { title: 'New' }), AT);
  assert.deepEqual(parseRows(next).map((r) => r.title), ['New', 'T context-pay-cards', 'T zeta']);
});

test('a pipe, a backslash or a newline in a cell survives the round trip on one line', () => {
  const r = row('a', { title: 'A | B \\ C', covers: 'one\ntwo | three' });
  const text = upsertRow(upsertRow(null, r, AT), row('b'), AT);
  assert.deepEqual(parseRows(text), [{ ...r, covers: 'one two | three' }, row('b')]);
});

test('hand-written lines and text around the table are kept', () => {
  const text = upsertRow(null, row('b'), AT).replace('<!-- /chth-ctx:corpora -->', 'Ask Priya about b.\n<!-- /chth-ctx:corpora -->') + '\n# House rules\n\nBe kind.\n';
  const out = upsertRow(text, row('a'), AT);
  assert.deepEqual(parseRows(out).map((r) => r.namespace), ['a', 'b']);
  assert.match(out, /Ask Priya about b\./);
  assert.match(out, /# House rules\n\nBe kind\.\n$/);
});

test('setFrontMatter changes only what it is given, and adds front matter when there is none', () => {
  const text = '---\ntype: Reference # mine\ntitle: Old\nowner: Sam\n---\n\nBody\n';
  const out = setFrontMatter(text, { title: 'New: one' }, AT);
  assert.deepEqual(front(out), { type: 'Reference', title: 'New: one', owner: 'Sam', generated: { at: AT } });
  assert.match(out, /# mine/);
  assert.match(out, /\n---\n\nBody\n$/);
  const added = setFrontMatter('Body\n', { title: 'T' }, AT);
  assert.equal(front(added).type, 'Index');
  assert.match(added, /\n---\n\nBody\n$/);
});

const facts = {
  namespace: 'context-pay', place: 'Part of the [knowledge map](../context/DISCOVER.md).',
  graphs: [{ name: 'g-fees', title: 'Fees | charges', sources: ['Fee rules'], statements: 1234 }],
  documents: ['rules.md'], children: [{ namespace: 'context-pay-cards', title: 'Cards' }], sources: [],
};

test('renderIndex writes the prose, the graphs with their queries, the documents and the sub-namespaces', () => {
  const text = renderIndex({ prose: { title: 'Payments', covers: 'Payment rules.', summary: 'Rules for payments.', questions: ['Who pays?'], tags: ['pay'] }, facts, at: AT });
  assert.equal(front(text).title, 'Payments');
  assert.equal(front(text).description, 'Payment rules.');
  assert.deepEqual(front(text).tags, ['pay']);
  for (const want of ['Rules for payments.', '- Who pays?', 'Fees \\| charges', 'Fee rules', '[rules.md](rules.md)', '[Cards](../context-pay-cards/index.md)', facts.place]) {
    assert.ok(text.includes(want), want);
  }
  assert.ok(text.includes('[1,234](../../namespaces/context-pay/Statement?apiVersion=context.chthonios.org/v1&w=context%20%3D%20prov.chthonios.org%2Fv1%2Fcontext-pay%2FEntity%2Fg-fees&offset=0&limit=25)'));
});

test('renderIndex without prose keeps the prose that is there and refreshes the facts', () => {
  const first = renderIndex({ prose: { title: 'Payments', covers: 'C.', summary: 'S.', questions: ['Q?'] }, facts, at: AT });
  const next = renderIndex({ existing: first, prose: {}, facts: { ...facts, documents: ['new.md'], children: [] }, at: AT });
  assert.equal(getBlock(next, 'summary'), 'S.');
  assert.equal(getBlock(next, 'questions'), '- Q?');
  assert.equal(front(next).title, 'Payments');
  assert.match(next, /new\.md/);
  assert.doesNotMatch(next, /rules\.md|context-pay-cards/);
});

test('renderIndex adds to a hand-written index without changing its text', () => {
  const mine = '---\ntype: Index\ntitle: Mine\n---\n\n# Mine\n\nMy words.\n';
  const out = renderIndex({ existing: mine, prose: {}, facts, at: AT });
  assert.ok(out.includes('\n# Mine\n\nMy words.\n'));
  assert.ok(out.indexOf('My words.') < out.indexOf('g-fees'));
});
