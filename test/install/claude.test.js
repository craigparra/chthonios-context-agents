import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { planInstall, planUpdate, planUninstall, apply, manifestFrom, validateManifest } from '../../src/install/engine.js';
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
  const bin = fakeBin('claude', { stateful: true });
  await withPath([bin.dir], async () => {
    const { actions } = await install(env, 'global');
    const mcp = actions.filter((a) => a.entry?.type === 'mcp-entry');
    assert.equal(mcp.length, 1);
    assert.deepEqual(mcp[0].entry, { type: 'mcp-entry', harness: 'claude', via: 'cli', key: KEY, server: { command: 'npx', args: ['-y', '@chthonios/context-agents@0.1.0', 'mcp'] } });
    await apply(actions);
    assert.deepEqual(bin.log().filter((l) => l.startsWith('mcp add')), ['mcp add --scope user chthonios-context -- npx -y @chthonios/context-agents@0.1.0 mcp']);
    const manifest = manifestFrom({ version: '0.1.0', scope: 'global', harnesses: ['claude'], actions });
    const un = await planUninstall({ manifest, env, adapters, yes: true });
    await apply(un.actions);
    assert.ok(bin.log().includes('mcp remove --scope user chthonios-context'));
    assert.equal(bin.state(), null);
    assert.deepEqual(claude.inspect('global', env), { ours: [], foreign: [] });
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
  const present = fakeBin('claude', { stateful: true });
  await withPath([present.dir], async () => {
    const { actions } = await install(env, 'global');
    await apply(actions);
    assert.equal(claude.inspect('global', env).ours.length, 1);
  });
});

test('profile appends --profile', async () => {
  const env = makeEnv();
  const bin = fakeBin('claude', { stateful: true });
  await withPath([bin.dir], async () => {
    const { actions } = await install(env, 'global', { profile: 'work' });
    await apply(actions);
    assert.ok(bin.log().includes('mcp add --scope user chthonios-context -- npx -y @chthonios/context-agents@0.1.0 mcp --profile work'));
    assert.deepEqual(bin.state(), { command: 'npx', args: '-y @chthonios/context-agents@0.1.0 mcp --profile work' });
  });
  const penv = makeEnv();
  const { actions } = await install(penv, 'project', { profile: 'work' });
  await apply(actions);
  const written = JSON.parse(fs.readFileSync(path.join(penv.cwd, '.mcp.json'), 'utf8')).mcpServers[KEY];
  assert.deepEqual(written.args, ['-y', '@chthonios/context-agents@0.1.0', 'mcp', '--profile', 'work']);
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

const gInstall = async (env, version, manifest = null) => {
  const { actions } = await planInstall({ harnesses: ['claude'], scope: 'global', env, version, manifest, adapters });
  return actions;
};
const mcpOnly = (actions) => actions.filter((a) => a.entry?.type === 'mcp-entry');

test('global update from 0.1.0 to 0.2.0 replaces the entry', async () => {
  const env = makeEnv();
  const bin = fakeBin('claude', { stateful: true });
  await withPath([bin.dir], async () => {
    const first = await gInstall(env, '0.1.0');
    await apply(first);
    const manifest = manifestFrom({ version: '0.1.0', scope: 'global', harnesses: ['claude'], actions: first });
    const { actions } = await planUpdate({ manifest, env, version: '0.2.0', adapters });
    await apply(actions);
    assert.deepEqual(bin.state(), { command: 'npx', args: '-y @chthonios/context-agents@0.2.0 mcp' });
    const next = manifestFrom({ version: '0.2.0', scope: 'global', harnesses: ['claude'], actions });
    assert.deepEqual(next.entries.find((e) => e.type === 'mcp-entry').server.args[1], '@chthonios/context-agents@0.2.0');
  });
});

test('a rolled-back update restores the previous definition', async () => {
  const env = makeEnv();
  const bin = fakeBin('claude', { stateful: true });
  await withPath([bin.dir], async () => {
    const first = await gInstall(env, '0.1.0');
    await apply(first);
    const manifest = manifestFrom({ version: '0.1.0', scope: 'global', harnesses: ['claude'], actions: first });
    const actions = [...mcpOnly(await gInstall(env, '0.2.0', manifest)), { kind: 'run', describe: 'later', do: async () => { throw new Error('boom'); } }];
    await assert.rejects(apply(actions), /boom/);
    assert.deepEqual(bin.state(), { command: 'npx', args: '-y @chthonios/context-agents@0.1.0 mcp' });
  });
});

test('re-install with an identical entry makes no add call', async () => {
  const env = makeEnv();
  const bin = fakeBin('claude', { stateful: true });
  await withPath([bin.dir], async () => {
    const first = await gInstall(env, '0.1.0');
    await apply(first);
    const manifest = manifestFrom({ version: '0.1.0', scope: 'global', harnesses: ['claude'], actions: first });
    const before = bin.log().filter((l) => l.startsWith('mcp add') || l.startsWith('mcp remove')).length;
    await apply(await gInstall(env, '0.1.0', manifest));
    assert.equal(bin.log().filter((l) => l.startsWith('mcp add') || l.startsWith('mcp remove')).length, before);
  });
});

test('a later failure during a global uninstall re-adds the entry with its original args', async () => {
  const env = makeEnv();
  const bin = fakeBin('claude', { stateful: true });
  await withPath([bin.dir], async () => {
    const first = await gInstall(env, '0.1.0');
    await apply(first);
    const manifest = manifestFrom({ version: '0.1.0', scope: 'global', harnesses: ['claude'], actions: first });
    const un = await planUninstall({ manifest, env, adapters, yes: true });
    const actions = [...un.actions, { kind: 'run', describe: 'later', do: async () => { throw new Error('boom'); } }];
    await assert.rejects(apply(actions), /boom/);
    assert.deepEqual(bin.state(), { command: 'npx', args: '-y @chthonios/context-agents@0.1.0 mcp' });
  });
});

test('uninstall with the entry already gone succeeds', async () => {
  const env = makeEnv();
  const bin = fakeBin('claude', { stateful: true });
  await withPath([bin.dir], async () => {
    const first = await gInstall(env, '0.1.0');
    await apply(first);
    const manifest = manifestFrom({ version: '0.1.0', scope: 'global', harnesses: ['claude'], actions: first });
    execFileSync('claude', ['mcp', 'remove', '--scope', 'user', KEY]);
    const un = await planUninstall({ manifest, env, adapters, yes: true });
    await apply(un.actions);
    assert.equal(bin.state(), null);
  });
});

test('a failed add leaves no manifest entry and no registration', async () => {
  const env = makeEnv();
  const bin = fakeBin('claude', { stateful: true, exits: { 'mcp add': 3 } });
  await withPath([bin.dir], async () => {
    const actions = await gInstall(env, '0.1.0');
    await assert.rejects(apply(actions), /exited 3/);
    assert.equal(bin.state(), null);
  });
});

test('validateManifest holds a CLI entry to the server we write', () => {
  const env = makeEnv();
  const m = (server) => ({ version: '1', scope: 'global', harnesses: ['claude'], entries: [{ type: 'mcp-entry', harness: 'claude', via: 'cli', key: KEY, server }] });
  const good = { command: 'npx', args: ['-y', '@chthonios/context-agents@0.1.0', 'mcp', '--profile', 'work'] };
  validateManifest(m(good), env);
  validateManifest(m({ command: 'npx', args: ['-y', '@chthonios/context-agents@1.2.3-rc.1', 'mcp'] }), env);
  for (const bad of [
    { command: 'sh', args: good.args },
    { command: 'npx', args: ['-y', '@other/pkg@0.1.0', 'mcp'] },
    { command: 'npx', args: ['-y', '@chthonios/context-agents@latest', 'mcp'] },
    { command: 'npx', args: ['-y', '@chthonios/context-agents@0.1.0', 'mcp', '--profile'] },
    { command: 'npx', args: ['-y', '@chthonios/context-agents@0.1.0', 'mcp', 'x'] },
  ]) assert.throws(() => validateManifest(m(bad), env), /server is not npx/);
});
