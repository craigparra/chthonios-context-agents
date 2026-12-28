import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFake } from '../mcp/fake-server.js';
import { Client } from '../../src/mcp/client.js';
import { planInstall, install, list, status, remove } from '../../src/praxis/praxis.js';

const DEMO = fileURLToPath(new URL('fixtures/demo', import.meta.url));
const KIT = 'kit.chthonios.org/v1';
const AGENT = 'agent.chthonios.org/v1';
const released = (kind, name) => [
  { apiVersion: KIT, kind, metadata: { namespace: 'context-kit', name }, spec: {} },
  { apiVersion: KIT, kind: 'Release', metadata: { namespace: 'context-kit', name }, spec: {} },
];
const kit = [...released('PersonaProfile', 'analyst'), ...released('Skill', 'task-demo')];

async function setup(t, resources = kit) {
  const fake = await startFake({ resources });
  t.after(() => fake.close());
  const client = new Client({ baseUrl: fake.baseUrl, headers: {} });
  const of = (kind, ns) => [...fake.store.values()].filter((d) => d.kind === kind && d.metadata.namespace === ns);
  const posts = () => fake.requests.filter((r) => r.method === 'POST' || r.method === 'DELETE').length;
  return { fake, client, of, posts };
}
// A copy of the demo folder that a test may change.
function copy(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'praxis-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const f of fs.readdirSync(DEMO)) fs.copyFileSync(path.join(DEMO, f), path.join(dir, f));
  return dir;
}

test('install applies the routes and rules with the praxis label, then the Praxis', async (t) => {
  const { client, of } = await setup(t);
  const r = await install(client, DEMO);
  assert.equal(r.ok, true, JSON.stringify(r));
  const routes = of('AgentRoute', 'context-requests');
  assert.deepEqual(routes.map((d) => [d.metadata.name, d.metadata.labels]),
    [['demo-draft', { praxis: 'demo' }], ['demo-review', { praxis: 'demo' }]]);
  const [rule] = of('RuleSet', 'agent');
  assert.deepEqual(rule.metadata.labels, { praxis: 'demo', 'agent-rules': 'active' });
  const [praxis] = of('Praxis', 'context-requests');
  assert.deepEqual(praxis.metadata.labels, { praxis: 'demo' });
  assert.deepEqual(praxis.spec.agent, { version: '0.1.0', uses: ['PersonaProfile/analyst', 'Skill/task-demo'],
    routes: ['demo-draft', 'demo-review'], rules: ['demo-follow-up'] });
});

test('an item that is not released stops the install, and says how to publish and release it', async (t) => {
  const { client, posts } = await setup(t, released('PersonaProfile', 'analyst'));
  const r = await install(client, DEMO);
  assert.equal(r.ok, false);
  assert.deepEqual(r.plan.missing, ['Skill/task-demo']);
  assert.match(r.message, /chth-ctx kit publish .* --name task-demo/);
  assert.match(r.message, /chth-ctx kit release /);
  assert.equal(posts(), 0);
});

test('a praxis it needs must be installed first', async (t) => {
  const { client, posts } = await setup(t);
  const dir = copy(t);
  fs.appendFileSync(path.join(dir, 'praxis.yaml'), '    needs: [craft]\n');
  const r = await install(client, dir);
  assert.equal(r.ok, false);
  assert.deepEqual(r.plan.missing, ['Praxis/craft']);
  assert.equal(posts(), 0);
});

test('a route of the same name that another praxis, or nobody, owns is a conflict', async (t) => {
  const owned = (labels) => ({ apiVersion: AGENT, kind: 'AgentRoute',
    metadata: { namespace: 'context-requests', name: 'demo-draft', ...(labels && { labels }) }, spec: { agent: { task: 'x', emit: 'result' } } });
  for (const labels of [{ praxis: 'other' }, undefined]) {
    const { client, posts } = await setup(t, [...kit, owned(labels)]);
    const r = await install(client, DEMO);
    assert.equal(r.ok, false);
    assert.match(r.plan.conflicts.join('\n'), /demo-draft/);
    assert.equal(posts(), 0);
  }
});

test('a route of another name that matches one of its tasks is a conflict', async (t) => {
  const other = { apiVersion: AGENT, kind: 'AgentRoute', metadata: { namespace: 'context-requests', name: 'older' },
    spec: { agent: { task: 'demo-review', emit: 'result', tool: 'x' } } };
  const { client } = await setup(t, [...kit, other]);
  const r = await install(client, DEMO);
  assert.equal(r.ok, false);
  assert.match(r.plan.conflicts.join('\n'), /older.*demo-review/);
});

test('installing again removes a route that the folder no longer has', async (t) => {
  const { client, of } = await setup(t);
  assert.equal((await install(client, DEMO)).ok, true);
  const dir = copy(t);
  fs.writeFileSync(path.join(dir, 'routes.yaml'), fs.readFileSync(path.join(DEMO, 'routes.yaml'), 'utf8').split('---\n')[0]);
  const plan = await planInstall(client, dir);
  assert.deepEqual(plan.remove, [{ kind: 'AgentRoute', name: 'demo-review' }]);
  assert.equal((await install(client, dir)).ok, true);
  assert.deepEqual(of('AgentRoute', 'context-requests').map((d) => d.metadata.name), ['demo-draft']);
  assert.deepEqual(of('Praxis', 'context-requests')[0].spec.agent.routes, ['demo-draft']);
});

test('a dry run writes nothing and returns the plan', async (t) => {
  const { client, posts } = await setup(t);
  const r = await install(client, DEMO, { dryRun: true });
  assert.equal(r.ok, true);
  assert.deepEqual(r.plan.apply.map((d) => d.kind), ['AgentRoute', 'AgentRoute', 'RuleSet', 'Praxis']);
  assert.equal(posts(), 0);
});

test('remove deletes what the praxis owns and leaves the kit, unless another praxis needs it', async (t) => {
  const { client, of } = await setup(t);
  await install(client, DEMO);
  const needing = { apiVersion: AGENT, kind: 'Praxis', metadata: { namespace: 'context-requests', name: 'later', labels: { praxis: 'later' } },
    spec: { agent: { needs: ['demo'] } } };
  await client.applyYaml([needing]);
  const refused = await remove(client, 'demo');
  assert.equal(refused.ok, false);
  assert.match(refused.message, /later needs demo/);
  await client.del('/namespaces/context-requests/Praxis/later', { apiVersion: AGENT });
  const r = await remove(client, 'demo');
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(of('AgentRoute', 'context-requests').length, 0);
  assert.equal(of('RuleSet', 'agent').length, 0);
  assert.equal(of('Praxis', 'context-requests').length, 0);
  assert.equal(of('Release', 'context-kit').length, 2);
});

test('list gives each praxis with its version and description, and status what it uses', async (t) => {
  const { client } = await setup(t, released('PersonaProfile', 'analyst'));
  await client.applyYaml([{ apiVersion: AGENT, kind: 'Praxis', metadata: { namespace: 'context-requests', name: 'demo', labels: { praxis: 'demo' } },
    spec: { dcterms: { description: { value: 'A demonstration praxis.', language: 'en' } }, agent: { version: '0.1.0', uses: ['PersonaProfile/analyst', 'Skill/task-demo'] } } }]);
  assert.deepEqual(await list(client), [{ name: 'demo', version: '0.1.0', description: 'A demonstration praxis.', released: false, unreleased: ['Skill/task-demo'] }]);
  const s = await status(client, 'demo');
  assert.deepEqual(s.uses, [{ item: 'PersonaProfile/analyst', released: true }, { item: 'Skill/task-demo', released: false }]);
  assert.equal((await status(client, 'absent')).installed, false);
});

test('the publish hint for a persona names its type', async (t) => {
  const { client } = await setup(t, released('Skill', 'task-demo'));
  const r = await install(client, DEMO);
  assert.match(r.message, /--name analyst --type PersonaProfile/);
});

test('an install that the server refuses says what was refused, and removes nothing', async (t) => {
  let refusing = false;
  const fake = await startFake({ resources: kit, refuse: (_m, _p, doc) => refusing && doc.kind === 'Praxis' });
  t.after(() => fake.close());
  const client = new Client({ baseUrl: fake.baseUrl, headers: {} });
  assert.equal((await install(client, DEMO)).ok, true);
  const dir = copy(t);
  fs.writeFileSync(path.join(dir, 'routes.yaml'), fs.readFileSync(path.join(DEMO, 'routes.yaml'), 'utf8').split('---\n')[0]);
  refusing = true;
  const r = await install(client, dir);
  assert.equal(r.ok, false);
  assert.match(r.message, /refused .*Praxis demo/);
  assert.match(r.message, /403: forbidden: Praxis demo refused by fake/);
  assert.match(r.message, /Nothing was removed/);
  assert.ok([...fake.store.values()].some((d) => d.kind === 'AgentRoute' && d.metadata.name === 'demo-review'));
  assert.equal(fake.requests.filter((x) => x.method === 'DELETE').length, 0);
});
