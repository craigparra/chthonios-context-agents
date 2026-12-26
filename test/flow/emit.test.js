import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFake } from '../mcp/fake-server.js';
import { Client } from '../../src/mcp/client.js';
import { emit, writeOut } from '../../src/flow/emit.js';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'cli.js');
// The command as a person runs it, with a home of its own so that no profile of the machine's is read.
function run(args) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-home-'));
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, 'flow', ...args], { env: { PATH: process.env.PATH, HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; });
    p.on('close', (status) => { fs.rmSync(home, { recursive: true, force: true }); resolve({ status, stdout, stderr }); });
  });
}

const BODY = 'src/p/bodies/f/ask.py';
const manifest = (files) => ({ path: 'flow-manifest.json', content: JSON.stringify({ files: files.map((p) => ({ path: p })) }) });
const pkg = (extra = []) => {
  const files = [{ path: 'src/p/f.py', content: 'one\n' }, { path: BODY, content: 'stub\n', once: true }, ...extra];
  return [...files, manifest([...files.map((f) => f.path), 'flow-manifest.json'])];
};
const reply = (files) => ({ files, digest: 'd'.repeat(64), output: 'o'.repeat(64), verdict: 'sound', generator: '0.3.0',
  flow: 'f', binding: { language: 'python', component: 'library', package: 'p' }, bindingDigest: 'b'.repeat(64), record: 'f-python' });
const SUMMARY = { flow: 'f', binding: 'f-python', record: 'f-python', package: 'p', verdict: 'sound', digest: 'd'.repeat(64),
  bindingDigest: 'b'.repeat(64), output: 'o'.repeat(64), generator: '0.3.0', written: 3, unchanged: 0, removed: 0, kept: 0 };
const tmp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-emit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const read = (dir, p) => fs.readFileSync(path.join(dir, p), 'utf8');

async function setup(t, answer) {
  const asked = [];
  const fake = await startFake({ verbs: (...a) => { asked.push(a); return answer(...a); } });
  t.after(() => fake.close());
  return { fake, asked, client: new Client({ baseUrl: fake.baseUrl, headers: {} }) };
}

test('a first write, then a second that writes nothing', () => {
  const dir = tmp({ after() {} });
  try {
    assert.deepEqual(writeOut(dir, pkg()), { written: 3, unchanged: 0, removed: 0, kept: 0 });
    assert.equal(read(dir, 'src/p/f.py'), 'one\n');
    assert.deepEqual(writeOut(dir, pkg()), { written: 0, unchanged: 2, removed: 0, kept: 1 });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a file the last manifest listed and this package lacks is removed, and nothing else', (t) => {
  const dir = tmp(t);
  writeOut(dir, pkg([{ path: 'src/p/old.py', content: 'old\n' }]));
  fs.writeFileSync(path.join(dir, 'mine.txt'), 'mine');
  assert.deepEqual(writeOut(dir, pkg()), { written: 1, unchanged: 1, removed: 1, kept: 1 });
  assert.equal(fs.existsSync(path.join(dir, 'src/p/old.py')), false);
  assert.equal(read(dir, 'mine.txt'), 'mine');
});

test('a written body is kept, and kept again when its node leaves the flow', (t) => {
  const dir = tmp(t);
  writeOut(dir, pkg());
  fs.writeFileSync(path.join(dir, BODY), 'written by a person\n');
  assert.equal(writeOut(dir, pkg()).kept, 1);
  assert.equal(read(dir, BODY), 'written by a person\n');
  const without = [{ path: 'src/p/f.py', content: 'one\n' }];
  assert.deepEqual(writeOut(dir, [...without, manifest(['src/p/f.py', 'flow-manifest.json'])]), { written: 1, unchanged: 1, removed: 0, kept: 1 });
  assert.equal(read(dir, BODY), 'written by a person\n');
});

test('a body of another language, which the manifest marks as made once, is kept when its node leaves the flow', (t) => {
  const dir = tmp(t);
  const body = 'src/main/java/flows/p/bodies/Ask.java';
  const listing = (files) => ({ path: 'flow-manifest.json', content: JSON.stringify({ files: files.map((f) => ({ path: f.path, ...(f.once && { once: true }) })) }) });
  const lib = { path: 'pom.xml', content: 'one\n' };
  const withBody = [lib, { path: body, content: 'stub\n', once: true }];
  writeOut(dir, [...withBody, listing(withBody)]);
  fs.writeFileSync(path.join(dir, body), 'written by a person\n');
  assert.deepEqual(writeOut(dir, [lib, listing([lib])]), { written: 1, unchanged: 1, removed: 0, kept: 1 });
  assert.equal(read(dir, body), 'written by a person\n');
});

test('a path that leaves the folder is refused, and nothing is written', (t) => {
  for (const bad of ['../x', '/etc/x', 'a/../../x', 'a//b', 'a\\b', '', './x']) {
    const dir = tmp(t);
    assert.throws(() => writeOut(dir, [{ path: 'ok.py', content: 'x' }, { path: bad, content: 'x' }]), /outside the folder/, bad);
    assert.deepEqual(fs.readdirSync(dir), [], bad);
  }
});

test('a reply that is not a package is refused', (t) => {
  const dir = tmp(t);
  for (const bad of [undefined, 'x', [{ path: 'a' }], [{ path: 'a', content: 1 }], [{ content: 'x' }]]) {
    assert.throws(() => writeOut(dir, bad), /not a package/);
  }
});

test('a folder whose manifest lists a path outside it loses nothing', (t) => {
  const dir = tmp(t);
  const outside = path.join(path.dirname(dir), `outside-${path.basename(dir)}`);
  fs.writeFileSync(outside, 'keep');
  t.after(() => fs.rmSync(outside, { force: true }));
  fs.writeFileSync(path.join(dir, 'flow-manifest.json'), JSON.stringify({ files: [{ path: `../${path.basename(outside)}` }, { path: 7 }] }));
  writeOut(dir, pkg());
  assert.equal(fs.readFileSync(outside, 'utf8'), 'keep');
});

test('a file that is there and that the last emit did not write is not written over', (t) => {
  // An empty folder, a folder of someone's own, and a package with a file of someone's own beside it.
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, 'pyproject.toml'), 'mine\n');
  const withProject = pkg([{ path: 'pyproject.toml', content: 'generated\n' }]);
  assert.throws(() => writeOut(dir, withProject), /won't write over pyproject.toml/);
  assert.deepEqual(fs.readdirSync(dir), ['pyproject.toml']);
  assert.equal(read(dir, 'pyproject.toml'), 'mine\n');
  fs.rmSync(path.join(dir, 'pyproject.toml'));
  writeOut(dir, pkg());
  fs.writeFileSync(path.join(dir, 'pyproject.toml'), 'mine\n');
  assert.throws(() => writeOut(dir, withProject), /won't write over pyproject.toml/);
  assert.equal(read(dir, 'pyproject.toml'), 'mine\n');
  // The same bytes are no one's loss.
  fs.writeFileSync(path.join(dir, 'pyproject.toml'), 'generated\n');
  assert.equal(writeOut(dir, withProject).written, 1);
});

test('emit asks the Flow for its emit verb, with the name of the binding', async (t) => {
  const { fake, asked, client } = await setup(t, () => [200, reply(pkg())]);
  const dir = tmp(t);
  const r = await emit(client, { namespace: 'ns', flow: 'f', binding: 'f-python', allowOpen: true, out: dir });
  assert.deepEqual(asked, [['emit', 'ns', 'Flow', 'f', 'flow.chthonios.org/v1']]);
  assert.deepEqual(JSON.parse(fake.requests.at(-1).body), { binding: 'f-python', allowOpen: true });
  assert.deepEqual(r, SUMMARY);
  assert.equal(read(dir, 'src/p/f.py'), 'one\n');
});

test('the command writes the folder and prints what it did', async (t) => {
  const { fake } = await setup(t, () => [200, reply(pkg())]);
  const dir = tmp(t);
  const r = await run(['emit', 'f', '--base', fake.baseUrl, '--namespace', 'ns', '--binding', 'f-python', '--out', dir]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), SUMMARY);
  assert.deepEqual(JSON.parse(fake.requests.at(-1).body), { binding: 'f-python' });
  assert.equal(read(dir, 'src/p/f.py'), 'one\n');
});

test('a refusal is shown as the service gave it, with exit code 1 and nothing written', async (t) => {
  const { fake } = await setup(t, () => [400, { error: "the flow f is open, so it isn't emitted" }]);
  const dir = tmp(t);
  const r = await run(['emit', 'f', '--base', fake.baseUrl, '--namespace', 'ns', '--binding', 'f-python', '--out', dir]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^flow: the flow f is open, so it isn't emitted\n$/);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('the command needs a flow, a namespace, a folder and a binding', async () => {
  for (const argv of [['emit'], ['emit', 'f', '--namespace', 'ns', '--out', '/tmp/x'], ['emit', 'f', '--binding', 'b', '--out', '/tmp/x'],
    ['emit', 'f', '--namespace', 'ns', '--binding', 'b'], ['other']]) {
    const r = await run(argv);
    assert.equal(r.status, 2, argv.join(' '));
    assert.match(r.stderr, /usage: chth-ctx flow/);
  }
});

test('--package is gone: the binding names the package', async () => {
  const r = await run(['emit', 'f', '--namespace', 'ns', '--package', 'p', '--binding', 'b', '--out', '/tmp/x']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /package/);
});

test('a binding is a name, never a file: a path to a file that is there is sent as it is written', async (t) => {
  const { fake } = await setup(t, () => [404, { error: 'no Binding is called that' }]);
  const dir = tmp(t);
  const file = path.join(dir, 'binding.json');
  fs.writeFileSync(file, JSON.stringify({ package: 'p' }));
  const r = await run(['emit', 'f', '--base', fake.baseUrl, '--namespace', 'ns', '--binding', file, '--out', path.join(dir, 'out')]);
  assert.equal(r.status, 1);
  assert.deepEqual(JSON.parse(fake.requests.at(-1).body), { binding: file });
  assert.match(r.stderr, /no Binding is called that/);
});
