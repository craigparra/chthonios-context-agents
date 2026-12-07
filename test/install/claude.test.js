import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { planInstall, planUninstall, apply, manifestFrom } from '../../src/install/engine.js';
import { claude } from '../../src/install/adapters/claude.js';
import { fakeBin, withPath } from './fake-bin.js';

const KEY = 'chthonios-context';

function makeEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chth-ctx-claude-'));
  const home = path.join(root, 'home');
  const cwd = path.join(root, 'project');
  fs.mkdirSync(home);
  fs.mkdirSync(cwd);
  return { home, cwd, xdgConfig: path.join(home, '.config'), codexHome: path.join(home, '.codex') };
}

const adapters = { claude };
const install = (env, scope, extra = {}) => planInstall({ harnesses: ['claude'], scope, env, version: '0.1.0', manifest: null, adapters, ...extra });

test('project entry added and removed, other servers untouched', async () => {
  const env = makeEnv();
  const file = path.join(env.cwd, '.mcp.json');
  const original = '{\n  // mine\n  "mcpServers": {\n    "other": { "command": "x", },\n  },\n}\n';
  fs.writeFileSync(file, original);
  const { actions } = await install(env, 'project');
  await apply(actions);
  const added = JSON.parse(fs.readFileSync(file, 'utf8').replace(/\/\/.*|,(\s*[}\]])/g, '$1'));
  assert.deepEqual(added.mcpServers[KEY], { command: 'npx', args: ['-y', '@chthonios/context-agents@0.1.0', 'mcp'] });
  assert.ok(fs.readFileSync(file, 'utf8').includes('"other": { "command": "x", },'));
  const manifest = manifestFrom({ version: '0.1.0', scope: 'project', harnesses: ['claude'], actions });
  const un = await planUninstall({ manifest, env, adapters, yes: true });
  await apply(un.actions);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  assert.ok(!fs.existsSync(file + '.chth-ctx.bak'));
});

test('project .mcp.json created when missing, and removed again on uninstall', async () => {
  const env = makeEnv();
  const file = path.join(env.cwd, '.mcp.json');
  const { actions } = await install(env, 'project');
  await apply(actions);
  assert.ok(fs.existsSync(file));
  const manifest = manifestFrom({ version: '0.1.0', scope: 'project', harnesses: ['claude'], actions });
  assert.equal(manifest.entries.find((e) => e.type === 'mcp-entry').created.file, true);
  const un = await planUninstall({ manifest, env, adapters, yes: true });
  await apply(un.actions);
  assert.ok(!fs.existsSync(file));
  assert.deepEqual(claude.inspect('project', env), { ours: [], foreign: [] });
});

test('global uses claude mcp add with pinned npx args', async () => {
  const env = makeEnv();
  const bin = fakeBin('claude');
  await withPath([bin.dir], async () => {
    const { actions } = await install(env, 'global');
    const mcp = actions.filter((a) => a.entry?.type === 'mcp-entry');
    assert.equal(mcp.length, 1);
    assert.deepEqual(mcp[0].entry, { type: 'mcp-entry', harness: 'claude', via: 'cli', key: KEY });
    await apply(actions);
    assert.deepEqual(bin.log().filter((l) => l.startsWith('mcp add')), ['mcp add --scope user chthonios-context -- npx -y @chthonios/context-agents@0.1.0 mcp']);
    const manifest = manifestFrom({ version: '0.1.0', scope: 'global', harnesses: ['claude'], actions });
    const un = await planUninstall({ manifest, env, adapters, yes: true });
    await apply(un.actions);
    assert.ok(bin.log().includes('mcp remove --scope user chthonios-context'));
    assert.deepEqual(claude.inspect('global', env).ours.length, 1); // fake `get` exits 0
  });
});

test('global without claude CLI is skipped with the command printed', async () => {
  const env = makeEnv();
  await withPath([], async () => {
    const { actions } = await install(env, 'global');
    const skip = actions.find((a) => a.kind === 'skip');
    assert.ok(skip);
    assert.match(skip.describe, /claude mcp add --scope user chthonios-context -- npx -y @chthonios\/context-agents@0\.1\.0 mcp/);
    assert.equal(skip.entry, undefined);
    await apply(actions);
  });
});

test('a failing claude CLI fails the step with its exit code', async () => {
  const env = makeEnv();
  const bin = fakeBin('claude', { exits: { 'mcp add': 3 } });
  await withPath([bin.dir], async () => {
    const { actions } = await install(env, 'global');
    await assert.rejects(apply(actions), /exited 3/);
  });
});

test('inspect global: absent when claude mcp get fails', async () => {
  const env = makeEnv();
  const bin = fakeBin('claude', { exits: { 'mcp get': 1 } });
  await withPath([bin.dir], async () => {
    assert.deepEqual(claude.inspect('global', env), { ours: [], foreign: [] });
  });
});

test('profile appends --profile', async () => {
  const env = makeEnv();
  const bin = fakeBin('claude');
  await withPath([bin.dir], async () => {
    const { actions } = await install(env, 'global', { profile: 'work' });
    await apply(actions);
    assert.ok(bin.log().includes('mcp add --scope user chthonios-context -- npx -y @chthonios/context-agents@0.1.0 mcp --profile work'));
  });
  const { actions } = await install(makeEnv(), 'project', { profile: 'work' });
  await apply(actions);
});

test('detect: claude on PATH, or ~/.claude', async () => {
  const env = makeEnv();
  await withPath([], async () => assert.equal(claude.detect(env), false));
  fs.mkdirSync(path.join(env.home, '.claude'));
  await withPath([], async () => assert.equal(claude.detect(env), true));
  const env2 = makeEnv();
  const bin = fakeBin('claude');
  await withPath([bin.dir], async () => assert.equal(claude.detect(env2), true));
});
