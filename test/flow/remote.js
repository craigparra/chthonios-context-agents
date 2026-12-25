// What a delivery test needs: a bare repository as the remote, and a stored Binding that names its flow.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const GIT_ENV = { PATH: process.env.PATH, HOME: os.tmpdir(), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
export const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: GIT_ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

export function bareRemote(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flow-remote-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const remote = path.join(root, 'flows.git');
  git(root, 'init', '-q', '--bare', remote);
  return { root, remote };
}

export const binding = { apiVersion: 'flow-bind.chthonios.org/v1', kind: 'Binding', metadata: { namespace: 'ns', name: 'f-python' },
  spec: { 'flow-bind': { binds: { apiVersion: 'flow.chthonios.org/v1', kind: 'Flow', name: 'f' }, package: 'p' } } };

const files = [{ path: 'src/p/f.py', content: 'one\n' }];
export const emitted = { files: [...files, { path: 'flow-manifest.json', content: JSON.stringify({ files: [{ path: 'src/p/f.py' }, { path: 'flow-manifest.json' }] }) }],
  digest: 'd'.repeat(64), output: 'a'.repeat(64), verdict: 'sound', generator: '0.4.0', flow: 'f', binding: { package: 'p' },
  bindingDigest: 'b'.repeat(64), record: 'f-python' };
