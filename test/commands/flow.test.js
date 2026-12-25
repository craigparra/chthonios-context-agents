import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startFake } from '../mcp/fake-server.js';
import { bareRemote, binding, emitted, git } from '../flow/remote.js';

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'cli.js');
// The command as a person runs it, with a home of its own so that no profile of the machine's is read.
function run(args, env = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-home-'));
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, 'flow', ...args], { env: { PATH: process.env.PATH, HOME: home, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; });
    p.on('close', (status) => { fs.rmSync(home, { recursive: true, force: true }); resolve({ status, stdout, stderr }); });
  });
}

async function server(t, answer = () => [200, emitted]) {
  const fake = await startFake({ resources: [binding], verbs: answer });
  t.after(() => fake.close());
  return fake;
}

test('flow deliver pushes the binding\'s branch and prints the branch and the commit', async (t) => {
  const fake = await server(t);
  const { remote } = bareRemote(t);
  const r = await run(['deliver', '--base', fake.baseUrl, '--namespace', 'ns', '--binding', 'f-python'], { FLOW_DELIVER_REMOTE: remote });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.branch, 'flow/ns/f-python');
  assert.equal(out.commit, git(remote, 'rev-parse', 'flow/ns/f-python'));
  assert.equal(out.committed, true);
  assert.equal(out.flow, 'f');
  assert.equal(r.stderr, '');
  const again = await run(['--base', fake.baseUrl, 'deliver', '--binding', 'f-python', '--namespace', 'ns'], { FLOW_DELIVER_REMOTE: remote });
  assert.equal(again.status, 0, again.stderr);
  assert.equal(JSON.parse(again.stdout).committed, false);
});

test('flow deliver without a remote exits 1, names the variable and asks nothing', async (t) => {
  const fake = await server(t);
  const r = await run(['deliver', '--base', fake.baseUrl, '--namespace', 'ns', '--binding', 'f-python']);
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /^flow: delivery failed at environment: FLOW_DELIVER_REMOTE is not set/);
  assert.deepEqual(fake.requests, []);
});

test('flow deliver prints the step and the server\'s reason when the emit is refused', async (t) => {
  const fake = await server(t, () => [400, { error: 'the flow is open: 1 obligation' }]);
  const { remote } = bareRemote(t);
  const r = await run(['deliver', '--base', fake.baseUrl, '--namespace', 'ns', '--binding', 'f-python'], { FLOW_DELIVER_REMOTE: remote });
  assert.equal(r.status, 1);
  assert.equal(r.stderr, 'flow: delivery failed at emit: the flow is open: 1 obligation\n');
  assert.equal(git(remote, 'for-each-ref'), '');
});

test('flow deliver with a wrong command line exits 2 with the usage', async () => {
  for (const args of [['deliver', '--namespace', 'ns'], ['deliver', '--binding', 'b'], ['deliver', 'f', '--namespace', 'ns', '--binding', 'b'],
    ['deliver', '--namespace', 'ns', '--binding', 'b', '--out', 'x'], ['deliver', '--namespace', 'ns', '--binding', 'b', '--allow-open'],
    ['deliver', '--namespace', 'ns', '--binding', 'b', '--force'], ['deliver', '--namespace', 'ns', '--binding', 'b', '--remote', '/x']]) {
    const r = await run(args, { FLOW_DELIVER_REMOTE: '/nowhere.git' });
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /usage: chth-ctx flow/);
    assert.match(r.stderr, /deliver --namespace NS --binding NAME/);
  }
});

test('flow emit is as it was: it needs a flow and a folder', async () => {
  const r = await run(['emit', '--namespace', 'ns', '--binding', 'b']);
  assert.equal(r.status, 2);
  const h = await run(['--help']);
  assert.equal(h.status, 0);
  assert.match(h.stdout, /emit FLOW --namespace NS --binding NAME --out DIR/);
  assert.match(h.stdout, /FLOW_DELIVER_REMOTE/);
});
