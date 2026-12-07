import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import YAML from 'yaml';
import { startFake } from '../mcp/fake-server.js';
import { runRender } from '../../src/tools/render.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const FIXTURE = path.join(ROOT, 'test/fixtures/statements.yaml');
const CREATED = '2026-01-01T00:00:00Z';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'render-'));

async function render(args, env = {}) {
  let out = ''; let err = '';
  const code = await runRender(args, { out: (s) => { out += s; }, err: (s) => { err += s; } }, { env: { HOME: tmp(), ...env } });
  return { code, out, err };
}
const dataBlock = (html) => {
  const m = /const DATA = (\{.*\});?$/m.exec(html) ?? /(\{"view":.*?\})\s*;?\s*$/m.exec(html);
  return m?.[1];
};

test('renders a self-contained page', async () => {
  const d = tmp(); const out = path.join(d, 'v.html');
  const r = await render([FIXTURE, '--title', 'My <Title>', '--out', out, '--created', CREATED]);
  assert.equal(r.code, 0, r.err);
  const html = fs.readFileSync(out, 'utf8');
  assert.doesNotMatch(html, /<script[^>]*\ssrc=["']?https?:/i);
  assert.match(html, /My &lt;Title&gt;/);
  assert.ok(html.includes('"name":"alice"'));
  assert.ok(html.includes('"name":"bob"'));
  assert.ok(html.includes('"name":"demo-onto"'));
  assert.ok(!html.includes('__VIEW_TITLE__') && !html.includes('/*__DATA__*/') && !html.includes('/*__VENDOR__*/'));
  assert.ok(html.includes('Alice Müller <\\/script>'));
  assert.match(r.err, /statements\.yaml: 3 statements/);
});

test('emits the view\'s own Statements', async () => {
  const d = tmp(); const emit = path.join(d, 'out.yaml');
  const r = await render([FIXTURE, '--title', 'T', '--out', path.join(d, 'v.html'), '--emit', emit, '--created', CREATED, '--name', 'v1']);
  assert.equal(r.code, 0, r.err);
  const docs = YAML.parseAllDocuments(fs.readFileSync(emit, 'utf8')).map((x) => x.toJS());
  const res = docs[0];
  assert.equal(res.kind, 'Document');
  assert.equal(res.apiVersion, 'bibo.chthonios.org/v1');
  assert.equal(res.spec.dcterms.created.value, CREATED);
  const byName = Object.fromEntries(docs.slice(1).map((s) => [s.metadata.name, s]));
  assert.equal(byName['v1-a-dcmitype-InteractiveResource'].spec.object.name, 'InteractiveResource');
  assert.equal(byName['v1-dcterms-created'].spec.object.value, CREATED);
  assert.equal(byName['v1-dcterms-subject'].spec.object.name, 'demo-onto');
  assert.equal(byName['v1-dcterms-references'].spec.object.name, 'report');
  assert.equal(byName['v1-dcterms-extent'].spec.object, '3 statements, 4 resources');
  assert.equal(res.metadata.namespace, 'demo');
});

test('--no-self leaves the view out of the graph', async () => {
  const d = tmp();
  const run = async (extra) => {
    const out = path.join(d, `v${extra.length}.html`);
    await render([FIXTURE, '--title', 'T', '--out', out, '--created', CREATED, '--name', 'v1', ...extra]);
    return fs.readFileSync(out, 'utf8');
  };
  assert.ok((await run([])).includes('"n":"v1-dcterms-title"'));
  const bare = await run(['--no-self']);
  assert.ok(!bare.includes('"n":"v1-dcterms-title"'));
  assert.ok(bare.includes('"self":false'));
});

test('URL inputs fetch every page', async () => {
  const mk = (i) => ({ apiVersion: 'context.chthonios.org/v1', kind: 'Statement', metadata: { namespace: 'demo', name: `s${i}` },
    spec: { subject: { namespace: 'demo', apiVersion: 'x/v1', kind: 'K', name: `n${i}` }, predicate: { namespace: 'p', apiVersion: 'x/v1', kind: 'P', name: 'p' }, object: 'o' } });
  const fake = await startFake({ statements: [1, 2, 3, 4, 5].map(mk), maxPage: 2 });
  try {
    const d = tmp(); const out = path.join(d, 'v.html');
    const r = await render([`${fake.baseUrl}/namespaces/demo/Statement?apiVersion=context.chthonios.org/v1`, '--title', 'T', '--out', out, '--created', CREATED, '--base', fake.baseUrl]);
    assert.equal(r.code, 0, r.err);
    const html = fs.readFileSync(out, 'utf8');
    for (let i = 1; i <= 5; i++) assert.ok(html.includes(`"n":"s${i}"`), `s${i}`);
    assert.match(r.err, /: 5 statements/);
  } finally { await fake.close(); }
});

test('no statements is an error; a missing required option is a usage error', async () => {
  const d = tmp(); const empty = path.join(d, 'e.yaml'); fs.writeFileSync(empty, 'a: 1\n');
  const r = await render([empty, '--title', 'T', '--out', path.join(d, 'v.html')]);
  assert.equal(r.code, 1);
  assert.match(r.err, /no context\.chthonios\.org\/v1 Statements found in the inputs/);
  assert.equal((await render([FIXTURE])).code, 2);
});

const PY = path.join(ROOT, '.venv/bin/python');
test('parity with render.py', { skip: !fs.existsSync(PY) }, async () => {
  const d = tmp();
  fs.mkdirSync(path.join(d, 'scripts'));
  fs.copyFileSync(path.join(ROOT, 'skills/graph-view/scripts/render.py'), path.join(d, 'scripts/render.py'));
  fs.cpSync(path.join(ROOT, 'assets/graph-view'), path.join(d, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(d, 'py')); fs.mkdirSync(path.join(d, 'js'));
  const common = [FIXTURE, '--title', 'Parity Ünï', '--created', CREATED, '--name', 'pv', '--description', 'desc', '--home', 'index.md'];
  const py = spawnSync(PY, ['-I', path.join(d, 'scripts/render.py'), ...common, '--out', path.join(d, 'py/view.html'), '--emit', path.join(d, 'py/e.yaml')], { encoding: 'utf8' });
  assert.equal(py.status, 0, py.stderr);
  const r = await render([...common, '--out', path.join(d, 'js/view.html'), '--emit', path.join(d, 'js/e.yaml')]);
  assert.equal(r.code, 0, r.err);
  assert.equal(fs.readFileSync(path.join(d, 'js/e.yaml'), 'utf8'), fs.readFileSync(path.join(d, 'py/e.yaml'), 'utf8'));
  const a = fs.readFileSync(path.join(d, 'js/view.html'), 'utf8');
  const b = fs.readFileSync(path.join(d, 'py/view.html'), 'utf8');
  assert.equal(a, b);
});
