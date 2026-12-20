import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { refusals, runQueryCheck } from '../../src/tools/query.js';

const sources = ['Suppliers must tell the Trust when the contact changes. 供应商必须通知信托。'];
const entities = [
  { name: 'harbour-water-trust', label: 'Harbour Water Trust', candidateTypes: ['org:Organization'], mentions: ['the Harbour Water Trust', 'the Trust'] },
  { name: 'amara-osei', label: 'Dr. Amara Osei', candidateTypes: ['foaf:Person'], mentions: ['Dr. Amara Osei', 'she'] },
  { name: 'iso-27001', label: 'ISO 27001', mentions: ['ISO 27001'] },
];
const why = (q, allow = [], e = entities) => refusals(q, { sources, entities: e, allow }).join('; ');

test('copied words, names, amounts and addresses are refused', () => {
  for (const [q, reason] of [
    ['when the CONTACT\n changes notice', /copies the source: "when the contact changes"/],
    ['supplier rules at Harbour-Water Trust', /names harbour-water-trust/],
    ['trust supplier policy', /names harbour-water-trust: "trust"/],
    ['Osei audit committee', /names amara-osei: "osei"/],
    ['penalty of £5,000 supplier', /amount/], ['cap 12.5m supplier', /amount/], ['USD 400 fee', /amount/], ['late fee 5% typical', /amount/],
    ['who is a.osei@example.org', /email/], ['call 020 7946 0958', /long number/],
    ['必须通知信托', /copies the source/],
    ['   ', /no words/],
  ]) assert.match(why(q), reason, q);
});

test('public terms pass, and so does a name a person cleared', () => {
  assert.equal(why('ISO 27001 supplier access control', [], entities.slice(0, 2)), '');
  assert.match(why('ISO 27001 supplier access control'), /names iso-27001/);
  assert.equal(why('ISO 27001 supplier access control', ['ISO 27001']), '');
  assert.equal(why('what is she sells sea shells about'), ''); // a pronoun isn't a name
  assert.match(why('ISO 27001 Harbour Water Trust', ['ISO 27001']), /harbour-water-trust/);
  assert.match(why('tell the trust when', ['contact']), /copies the source/);
});

test('every query is logged, and one that cannot be checked is not cleared', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'query-'));
  const f = (n) => path.join(dir, n);
  fs.writeFileSync(f('s.md'), sources[0]);
  fs.writeFileSync(f('e.yaml'), JSON.stringify(entities));
  fs.writeFileSync(f('empty.yaml'), '');
  fs.writeFileSync(f('odd.yaml'), 'people: [Amara]');
  let err = '';
  const run = (...a) => runQueryCheck(a, { out() {}, err: (s) => { err += s; } });
  const files = ['--source', f('s.md'), '--entities', f('e.yaml'), '--log', f('log.jsonl')];
  assert.equal(await run(...files, 'supplier access control'), 0);
  assert.equal(await run(...files, '--allow', 'ISO 27001', 'Amara Osei ISO 27001'), 1);
  const log = fs.readFileSync(f('log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(log.map((l) => [l.query, l.send, l.allow]), [['supplier access control', true, []], ['Amara Osei ISO 27001', false, ['ISO 27001']]]);
  assert.ok(log[1].reasons.length);
  for (const bad of ['empty.yaml', 'odd.yaml', 'missing.yaml']) assert.equal(await run('--source', f('s.md'), '--entities', f(bad), '--log', f('log.jsonl'), 'x'), 2, bad);
  assert.equal(await run('--source', f('s.md'), '--entities', f('e.yaml'), '--log', path.join(dir, 'no', 'log'), 'x'), 2);
  assert.equal(await run('--source', f('s.md'), '--entities', f('e.yaml'), 'x'), 2);
  assert.match(err, /Don't send the query/);
  fs.rmSync(dir, { recursive: true });
});
