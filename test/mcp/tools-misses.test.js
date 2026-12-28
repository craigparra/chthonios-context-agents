import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startFake } from './fake-server.js';
import { Client as ChthoniosClient } from '../../src/mcp/client.js';
import { register } from '../../src/mcp/tools/misses.js';
import { TOOL_GROUPS } from '../../src/mcp/server.js';

const EVAL = 'eval.chthonios.org/v1';
const NS = 'essays';
const REVISION = 'iac.chthonios.org/revision';

const check = (name, { time = '2026-12-28T00:00:00.000Z', ...more } = {}) => ({ apiVersion: EVAL, kind: 'SpotCheck',
  metadata: { namespace: NS, name, annotations: { [REVISION]: '4', 'iac.chthonios.org/created-by': 'craig' } },
  spec: { rdfs: { comment: { value: 'The date.', language: 'en' } },
    eval: { unit: 'u1', inSource: { apiVersion: 'bibo.chthonios.org/v1', kind: 'Manual', namespace: NS, name: 'essay' }, sourceDigest: 'a'.repeat(64), revisions: '[]',
      judgedText: 'Section: A\nUnit u1, lines 1-1: One.\n', unitState: 'captured', answer: 'missing', seed: 's', process: 'p', documentGenre: 'essay', ...more },
    prov: { generatedAtTime: time } } });

async function setup(t, resources) {
  const fake = await startFake({ resources, revisions: true });
  t.after(() => fake.close());
  const client = new ChthoniosClient({ baseUrl: fake.baseUrl, headers: {} }, { timeoutMs: 10000, applyBatch: 150 });
  let handler;
  register({ registerTool: (name, _, run) => { assert.equal(name, 'explain_miss'); handler = run; } }, () => ({ client }));
  const explain = async (args) => {
    const r = await handler({ namespace: NS, cause: 'lost-in-extraction', reason: 'No claim took it.', ...args });
    return { isError: !!r.isError, json: JSON.parse(r.content[0].text) };
  };
  return { fake, client, explain };
}

test('explain_miss is one of the server\'s tools', () => {
  const names = [];
  for (const g of TOOL_GROUPS) g.register({ registerTool: (name) => names.push(name) }, () => {});
  assert.ok(names.includes('explain_miss'));
});

test('explain_miss gives the SpotCheck with its cause and stores nothing, and applying it changes only the cause', async (t) => {
  const { fake, client, explain } = await setup(t, [check('spot-a')]);
  const r = await explain({ name: 'spot-a' });
  assert.equal(r.isError, false, JSON.stringify(r.json));
  assert.match(r.json.text, /The date\./);
  assert.match(r.json.text, /lost-in-extraction.*No claim took it\./s);
  assert.deepEqual(fake.requests.filter((x) => x.method !== 'GET'), []);
  const { missing } = await client.applyYaml(r.json.resources);
  assert.deepEqual(missing, []);
  const want = check('spot-a', { cause: 'lost-in-extraction' });
  want.metadata.annotations[REVISION] = '5';
  assert.deepEqual([...fake.store.values()], [want]);

  const again = await explain({ name: 'spot-a', cause: 'lost-context' });
  assert.match(again.json.text, /in place of lost-in-extraction/);
});

test('a SpotCheck written since it was read is not overwritten', async (t) => {
  const { fake, client, explain } = await setup(t, [check('spot-a')]);
  const old = (await explain({ name: 'spot-a' })).json.resources;
  await client.applyYaml((await explain({ name: 'spot-a', cause: 'not-split' })).json.resources);
  const { batches } = await client.applyYaml(old);
  assert.equal(batches[0].status, 409);
  assert.equal([...fake.store.values()][0].spec.eval.cause, 'not-split');
});

test('explain_miss refuses, each with its own message', async (t) => {
  const later = { time: '2026-12-28T00:01:00.000Z' };
  const { explain } = await setup(t, [check('spot-a'), check('spot-clean', { ...later, unit: 'u2', answer: 'nothing-missing' }),
    check('spot-skipped', { unit: 'u3', unitState: 'skipped' }),
    check('spot-wrong', { unit: 'u4' }), check('spot-right', { ...later, unit: 'u4', answer: 'nothing-missing' })]);
  for (const [args, why] of [
    [{ name: 'spot-a', cause: 'forgotten' }, /isn't a cause/],
    [{ name: 'spot-clean' }, /nothing is missing/],
    [{ name: 'spot-skipped', cause: 'missed-by-checker' }, /skipped/],
    [{ name: 'spot-wrong' }, /later answer.*replaced/],
    [{ name: 'spot-a', reason: ' ' }, /reason/],
    [{ name: 'spot-none' }, /no SpotCheck spot-none in essays/],
  ]) {
    const r = await explain(args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.match(r.json.error, why);
  }
});
