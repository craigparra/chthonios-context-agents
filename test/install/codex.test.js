import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'smol-toml';
import { planInstall, planUpdate, planUninstall, apply, manifestFrom, validateManifest } from '../../src/install/engine.js';
import { codex, TRUST_NOTE } from '../../src/install/adapters/codex.js';
import { editTomlBlock } from '../../src/install/edit.js';
import { fakeBin, withPath } from './fake-bin.js';

const KEY = 'chthonios-context';

function makeEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chth-ctx-codex-'));
  const home = path.join(root, 'home');
  const cwd = path.join(root, 'project');
  fs.mkdirSync(home);
  fs.mkdirSync(cwd);
  return { home, cwd, xdgConfig: path.join(home, '.config'), codexHome: path.join(home, '.codex') };
}

const adapters = { codex };
const install = (env, scope, version = '0.1.0') => planInstall({ harnesses: ['codex'], scope, env, version, manifest: null, adapters });
const BLOCK = (v) => `# >>> chthonios-context (managed by @chthonios/context-agents; edits are overwritten)
[mcp_servers.chthonios-context]
command = "npx"
args = ["-y", "@chthonios/context-agents@${v}", "mcp"]
# <<< chthonios-context
`;

test('block round-trip keeps comments and other servers byte-identical', async () => {
  for (const scope of ['project', 'global']) {
    const env = makeEnv();
    const file = scope === 'project' ? path.join(env.cwd, '.codex', 'config.toml') : path.join(env.codexHome, 'config.toml');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const original = '# my codex config\nmodel = "x"\n\n[mcp_servers.other]\ncommand = "y"   # keep\nargs = ["a"]\n';
    fs.writeFileSync(file, original);
    const { actions } = await install(env, scope);
    await apply(actions);
    const text = fs.readFileSync(file, 'utf8');
    assert.equal(text, `${original}\n${BLOCK('0.1.0')}`);
    const t = parse(text);
    assert.deepEqual(JSON.parse(JSON.stringify(t.mcp_servers[KEY])), { command: 'npx', args: ['-y', '@chthonios/context-agents@0.1.0', 'mcp'] });
    const manifest = manifestFrom({ version: '0.1.0', scope, harnesses: ['codex'], actions });
    validateManifest(manifest, env);
    const un = await planUninstall({ manifest, env, adapters, yes: true });
    await apply(un.actions);
    assert.equal(fs.readFileSync(file, 'utf8'), original);
    assert.ok(!fs.existsSync(file + '.chth-ctx.bak'));
  }
});

test('missing file and folder created, and removed again on uninstall', async () => {
  for (const scope of ['project', 'global']) {
    const env = makeEnv();
    const dir = scope === 'project' ? path.join(env.cwd, '.codex') : env.codexHome;
    const { actions } = await install(env, scope);
    await apply(actions);
    assert.equal(fs.readFileSync(path.join(dir, 'config.toml'), 'utf8'), BLOCK('0.1.0'));
    const manifest = manifestFrom({ version: '0.1.0', scope, harnesses: ['codex'], actions });
    assert.equal(manifest.entries.find((e) => e.type === 'mcp-entry').created.file, true);
    const un = await planUninstall({ manifest, env, adapters, yes: true });
    await apply(un.actions);
    assert.ok(!fs.existsSync(path.join(dir, 'config.toml')));
    assert.ok(!fs.existsSync(dir), 'the folder we created is gone');
    assert.deepEqual(codex.inspect(scope, env), { ours: [], foreign: [] });
  }
});

test('reinstall replaces the block, never duplicates', async () => {
  const env = makeEnv();
  const file = path.join(env.cwd, '.codex', 'config.toml');
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, 'model = "x"\n');
  await apply((await install(env, 'project', '0.1.0')).actions);
  await apply((await install(env, 'project', '0.2.0')).actions);
  const text = fs.readFileSync(file, 'utf8');
  assert.equal(text, `model = "x"\n\n${BLOCK('0.2.0')}`);
  assert.equal(text.split('>>> chthonios-context').length, 2);
});

test('foreign table reported as conflict', () => {
  const env = makeEnv();
  const file = path.join(env.cwd, '.codex', 'config.toml');
  fs.mkdirSync(path.dirname(file));
  for (const header of ['[mcp_servers.chthonios-context]', '[mcp_servers."chthonios-context"]']) {
    fs.writeFileSync(file, `model = "x"\n\n[mcp_servers.other]\ncommand = "o"\n\n${header}\ncommand = "mine"\n`);
    const r = codex.inspect('project', env);
    assert.deepEqual(r.ours, []);
    assert.ok(r.foreign.includes(KEY));
  }
  fs.writeFileSync(file, `${BLOCK('0.1.0')}`);
  assert.deepEqual(codex.inspect('project', env), { ours: [{ type: 'mcp-entry', harness: 'codex', file: '.codex/config.toml', key: KEY }], foreign: [] });
});

test('editTomlBlock throws and leaves the file unchanged when the result does not parse', () => {
  const env = makeEnv();
  const file = path.join(env.cwd, 'c.toml');
  const broken = 'a = [\n';
  fs.writeFileSync(file, broken);
  assert.throws(() => editTomlBlock(file, KEY, '[mcp_servers.x]\ncommand = "n"'));
  assert.equal(fs.readFileSync(file, 'utf8'), broken);
});

test('update rewrites the block; uninstall of a file with other content keeps it', async () => {
  const env = makeEnv();
  const file = path.join(env.cwd, '.codex', 'config.toml');
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, 'model = "x"');
  const { actions } = await install(env, 'project', '0.1.0');
  await apply(actions);
  const manifest = manifestFrom({ version: '0.1.0', scope: 'project', harnesses: ['codex'], actions });
  const up = await planUpdate({ manifest, env, version: '0.3.0', adapters });
  await apply(up.actions);
  assert.ok(fs.readFileSync(file, 'utf8').includes('@0.3.0'));
  const m2 = manifestFrom({ version: '0.3.0', scope: 'project', harnesses: ['codex'], actions: up.actions });
  await apply((await planUninstall({ manifest: m2, env, adapters, yes: true })).actions);
  assert.equal(fs.readFileSync(file, 'utf8'), 'model = "x"');
});

test('detect: codex on PATH or codex home exists; project install carries the trust note', async () => {
  const env = makeEnv();
  await withPath([], async () => assert.equal(codex.detect(env), false));
  fs.mkdirSync(env.codexHome);
  assert.equal(codex.detect(env), true);
  fs.rmSync(env.codexHome, { recursive: true });
  const bin = fakeBin('codex');
  await withPath([bin.dir], async () => assert.equal(codex.detect(env), true));
  assert.equal(TRUST_NOTE, 'Codex loads .codex/config.toml only for trusted projects: trust this project in Codex.');
  const [a] = codex.mcpActions('project', env, { command: 'npx', args: ['x'] });
  assert.equal(a.note, TRUST_NOTE);
  assert.equal(codex.mcpActions('global', env, { command: 'npx', args: ['x'] })[0].note, undefined);
});
