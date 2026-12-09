import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'jsonc-parser';
import { planInstall, planUninstall, apply, manifestFrom, validateManifest } from '../../src/install/engine.js';
import { opencode } from '../../src/install/adapters/opencode.js';

const KEY = 'chthonios-context';

function makeEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chth-ctx-opencode-'));
  const home = path.join(root, 'home');
  const cwd = path.join(root, 'project');
  fs.mkdirSync(home);
  fs.mkdirSync(cwd);
  return { home, cwd, xdgConfig: path.join(home, '.config'), codexHome: path.join(home, '.codex') };
}

const adapters = { opencode };
const install = (env, scope) => planInstall({ harnesses: ['opencode'], scope, env, version: '0.1.0', manifest: null, adapters });
const ENTRY = { type: 'local', command: ['npx', '-y', '@chthonios/context-agents@0.1.0', 'mcp'] };

async function roundTrip(env, scope, file, original) {
  const { actions } = await install(env, scope);
  await apply(actions);
  const text = fs.readFileSync(file, 'utf8');
  assert.deepEqual(parse(text, [], { allowTrailingComma: true }).mcp.servers[KEY], ENTRY);
  const manifest = manifestFrom({ version: '0.1.0', scope, harnesses: ['opencode'], actions });
  validateManifest(manifest, env);
  const un = await planUninstall({ manifest, env, adapters, yes: true });
  await apply(un.actions);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  assert.ok(!fs.existsSync(file + '.chth-ctx.bak'));
  return text;
}

test('jsonc with comments and trailing commas is byte-identical after install and uninstall', async () => {
  for (const scope of ['project', 'global']) {
    const env = makeEnv();
    const file = scope === 'project' ? path.join(env.cwd, 'opencode.jsonc') : path.join(env.xdgConfig, 'opencode', 'opencode.jsonc');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const original = '{\n  // my config\n  "theme": "dark", /* keep */\n  "mcp": {\n    "servers": {\n      "other": { "type": "local", "command": ["x"], },\n    },\n  },\n}\n';
    fs.writeFileSync(file, original);
    const text = await roundTrip(env, scope, file, original);
    assert.ok(text.includes('// my config') && text.includes('"other": { "type": "local", "command": ["x"], },'));
  }
});

test('prefers an existing .jsonc over creating .json', async () => {
  for (const scope of ['project', 'global']) {
    const env = makeEnv();
    const dir = scope === 'project' ? env.cwd : path.join(env.xdgConfig, 'opencode');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'opencode.jsonc'), '{\n  // c\n}\n');
    const { actions } = await install(env, scope);
    await apply(actions);
    assert.ok(!fs.existsSync(path.join(dir, 'opencode.json')));
    assert.deepEqual(parse(fs.readFileSync(path.join(dir, 'opencode.jsonc'), 'utf8')).mcp.servers[KEY], ENTRY);
  }
});

test('project lookup order: root files before .opencode/, .jsonc before .json', async () => {
  const env = makeEnv();
  fs.mkdirSync(path.join(env.cwd, '.opencode'));
  fs.writeFileSync(path.join(env.cwd, '.opencode', 'opencode.json'), '{}\n');
  const { actions } = await install(env, 'project');
  await apply(actions);
  assert.ok(parse(fs.readFileSync(path.join(env.cwd, '.opencode', 'opencode.json'), 'utf8')).mcp.servers[KEY]);
  assert.ok(!fs.existsSync(path.join(env.cwd, 'opencode.json')));
  fs.writeFileSync(path.join(env.cwd, 'opencode.json'), '{}\n');
  fs.writeFileSync(path.join(env.cwd, '.opencode', 'opencode.jsonc'), '{}\n');
  const again = await install(env, 'project');
  assert.match(again.actions.find((a) => a.entry?.type === 'mcp-entry').entry.file, /^opencode\.json$/);
});

test('creates opencode.json with $schema when none exists, and removes it on uninstall', async () => {
  for (const scope of ['project', 'global']) {
    const env = makeEnv();
    const file = scope === 'project' ? path.join(env.cwd, 'opencode.json') : path.join(env.xdgConfig, 'opencode', 'opencode.json');
    const { actions } = await install(env, scope);
    await apply(actions);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { $schema: 'https://opencode.ai/config.json', mcp: { servers: { [KEY]: ENTRY } } });
    const manifest = manifestFrom({ version: '0.1.0', scope, harnesses: ['opencode'], actions });
    validateManifest(manifest, env);
    const un = await planUninstall({ manifest, env, adapters, yes: true });
    await apply(un.actions);
    assert.ok(!fs.existsSync(file));
    assert.deepEqual(opencode.inspect(scope, env), { ours: [], foreign: [] });
  }
});

test('inspect reports ours and foreign servers; detect looks at the config folder', async () => {
  const env = makeEnv();
  fs.writeFileSync(path.join(env.cwd, 'opencode.jsonc'), `{ // c\n "mcp": { "servers": { "other": {}, "${KEY}": {}, }, }, }\n`);
  assert.deepEqual(opencode.inspect('project', env), { ours: [{ type: 'mcp-entry', harness: 'opencode', file: 'opencode.jsonc', key: KEY }], foreign: ['other'] });
  fs.mkdirSync(path.join(env.xdgConfig, 'opencode'), { recursive: true });
  assert.equal(opencode.detect(env), true);
});

test('with both opencode.jsonc and opencode.json, the .jsonc is edited and the .json untouched', async () => {
  for (const scope of ['project', 'global']) {
    const env = makeEnv();
    const dir = scope === 'project' ? env.cwd : path.join(env.xdgConfig, 'opencode');
    fs.mkdirSync(dir, { recursive: true });
    const jsonc = path.join(dir, 'opencode.jsonc');
    const json = path.join(dir, 'opencode.json');
    fs.writeFileSync(jsonc, '{\n  // c\n}\n');
    fs.writeFileSync(json, '{"theme":"x"}\n');
    const { actions } = await install(env, scope);
    await apply(actions);
    assert.ok(parse(fs.readFileSync(jsonc, 'utf8')).mcp.servers[KEY]);
    assert.equal(fs.readFileSync(json, 'utf8'), '{"theme":"x"}\n');
  }
});

test('plain opencode.json with no mcp key round-trips byte-identical', async () => {
  for (const scope of ['project', 'global']) {
    const env = makeEnv();
    const file = scope === 'project' ? path.join(env.cwd, 'opencode.json') : path.join(env.xdgConfig, 'opencode', 'opencode.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const original = '{\n  "theme": "dark"\n}\n';
    fs.writeFileSync(file, original);
    await roundTrip(env, scope, file, original);
  }
});

test('an existing config that is not valid JSON is left unchanged and the install fails clearly', async () => {
  const env = makeEnv();
  const file = path.join(env.cwd, 'opencode.json');
  const original = '{ "theme": ';
  fs.writeFileSync(file, original);
  const { actions } = await install(env, 'project');
  await assert.rejects(apply(actions), /not valid JSON/);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  assert.ok(!fs.existsSync(file + '.chth-ctx.bak'));
});

test('a failed install into a project without a config leaves nothing behind', async () => {
  for (const scope of ['project', 'global']) {
    const env = makeEnv();
    const { actions } = await install(env, scope);
    await assert.rejects(apply([...actions, { kind: 'run', describe: 'boom', do: async () => { throw new Error('boom'); } }]), /boom/);
    assert.deepEqual(fs.readdirSync(env.cwd), []);
    assert.deepEqual(fs.readdirSync(env.home), []);
  }
});
