import assert from 'node:assert/strict';
import test from 'node:test';
import { indexSchema, requestSchema, resultSchema, settingsSchema } from '../../src/trial/protocol.js';

const at = '2026-12-14T00:00:00Z';
const ref = { trial: 'TA', output: 'graph' };
const sha256 = 'a'.repeat(64);
const input = { ref, path: 'data/graph.json', sha256 };
const request = {
  format: 'chthonios-trial-request/1', corpus: 'orders', trial: 'A1', commission: 'PAIR',
  actor: 'analyst-a', at, reason: 'Compare graphs', intent: 'initial',
  inputs: [input], instructions: [], settings: {},
};
const result = {
  format: 'chthonios-trial-result/1', trial: 'A1', actor: 'analyst-a', startedAt: at,
  startReason: 'Analyse', finish: 'F1', finishedAt: at, finishReason: 'Timed out',
  result: 'failure', reporter: 'runner', taskSha256: null, inputs: null, settings: {}, outputs: [],
};

test('settings keep omitted, null, inapplicable and known empty values distinct', () => {
  const settings = { model: 'alias', tools: [], environment: null, seed: { applicable: false } };
  assert.deepEqual(settingsSchema.parse(settings), settings);
  const tools = [{ name: 'a', version: '1' }, { name: 'z', version: '2' }];
  const kit = ['analyse-123456789abc', 'review-0123456789af'];
  assert.deepEqual(settingsSchema.parse({
    tools: [...tools].reverse(), environment: tools, kit: [...kit].reverse(), sampling: { temperature: 0 },
  }), { tools, environment: tools, kit, sampling: { temperature: 0 } });
  for (const invalid of [
    { kit: ['latest'] }, { tools: [tools[0], tools[0]] }, { seed: 0.5 },
    { sampling: { temperature: Infinity } }, { model: { applicable: false, extra: true } },
    { environment: [{ ...tools[0], secret: 'no' }] }, { settings: {} },
  ]) assert.equal(settingsSchema.safeParse(invalid).success, false);
});

test('sampling parameters keep reserved names in stable order', () => {
  const sampling = JSON.parse('{"temperature":0,"__proto__":1}');
  const parsed = settingsSchema.parse({ sampling });
  assert.deepEqual(parsed.sampling, sampling);
  assert.deepEqual(Object.keys(parsed.sampling), ['__proto__', 'temperature']);
});

test('initial requests require explicit selections and strict declarations', () => {
  assert.deepEqual(requestSchema.parse(request), request);
  for (const field of ['inputs', 'instructions', 'settings']) {
    const partial = { ...request };
    delete partial[field];
    assert.throws(() => requestSchema.parse(partial));
    requestSchema.parse({ ...partial, intent: 'repeat' });
  }
  for (const patch of [
    { corpus: ' ' }, { at: '2026-02-30T00:00:00Z' }, { at: '2026-12-14T00:00:00' },
    { inputs: null }, { inputs: [input, { ...input, path: 'other' }] },
    { inputs: [{ ...input, ref: { ...ref, source: 's' } }] },
    { inputs: [{ ...input, sha256: sha256.toUpperCase() }] }, { task: 'override' },
  ]) assert.throws(() => requestSchema.parse({ ...request, ...patch }));
});

test('paths reject traversal candidates before file access and outputs require distinct names', () => {
  for (const path of ['/abs', '../x', 'a/../x', 'a//b', './a', 'a\\b', 'a\0b']) {
    assert.throws(() => requestSchema.parse({ ...request, inputs: [{ ...input, path }] }));
    assert.throws(() => resultSchema.parse({ ...result, outputs: [{ name: 'answer', path }] }));
  }
  const outputs = [{ name: 'answer', path: 'a' }, { name: 'answer', path: 'b' }];
  assert.throws(() => resultSchema.parse({ ...result, outputs }));
});

test('failures can have no files and no measurements, zero cost requires currency', () => {
  assert.deepEqual(resultSchema.parse(result), result);
  const cost = { measure: 'cost', value: 0, unit: 'AUD', source: 'runner' };
  const complete = { ...result, measurements: [cost], inputs: [{ ref: null, sha256 }] };
  assert.deepEqual(resultSchema.parse(complete), complete);
  for (const patch of [{ unit: undefined }, { unit: 'usd' }, { value: -1 }, { value: Infinity }]) {
    assert.throws(() => resultSchema.parse({ ...result, measurements: [{ ...cost, ...patch }] }));
  }
  assert.throws(() => resultSchema.parse({ ...result, inputs: [{ ref, sha256, path: 'a' }] }));
  assert.throws(() => resultSchema.parse({ ...result, startedAt: '2026-12-14T00:00:00.0001Z' }));
});

test('indexes require unique references and an identified binding origin', () => {
  const binding = { ref, sha256, origin: { kind: 'coordinator', trial: 'A1' } };
  assert.deepEqual(indexSchema.parse([binding]), [binding]);
  assert.throws(() => indexSchema.parse([binding, binding]));
  assert.throws(() => indexSchema.parse([{ ...binding, origin: { kind: 'reporter', trial: 'A1' } }]));
});
