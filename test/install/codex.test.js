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
  const { actions } = await install(env, 'project', '0.1.0');
  await apply(actions);
  const manifest = manifestFrom({ version: '0.1.0', scope: 'project', harnesses: ['codex'], actions });
  await apply((await planUpdate({ manifest, env, version: '0.2.0', adapters })).actions);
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

const server = { command: 'npx', args: ['-y', '@chthonios/context-agents@0.1.0', 'mcp'] };

test('uninstall removes our block from a file that is not valid TOML', async () => {
  const env = makeEnv();
  const file = path.join(env.cwd, '.codex', 'config.toml');
  fs.mkdirSync(path.dirname(file));
  const original = 'model = "x"\na = [\n';
  fs.writeFileSync(file, `${original}\n${BLOCK('0.1.0')}`);
  const entry = { type: 'mcp-entry', harness: 'codex', file: '.codex/config.toml', key: KEY };
  const [a] = codex.mcpActions('project', env, null, entry);
  await apply([a]);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
});

test('exists and inspect see our block without parsing, and say when the file is not valid TOML', () => {
  const env = makeEnv();
  const file = path.join(env.cwd, '.codex', 'config.toml');
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, `a = [\n\n${BLOCK('0.1.0')}`);
  const [a] = codex.mcpActions('project', env, server);
  assert.equal(a.exists(), true);
  const r = codex.inspect('project', env);
  assert.equal(r.ours.length, 1);
  assert.ok(r.foreign.some((f) => f.startsWith('.codex/config.toml: not valid TOML (')));
});

test('CRLF round trip is byte-identical and the block uses CRLF', async () => {
  const env = makeEnv();
  const file = path.join(env.cwd, '.codex', 'config.toml');
  fs.mkdirSync(path.dirname(file));
  const original = 'model = "x"\r\n\r\n[mcp_servers.other]\r\ncommand = "y"\r\n';
  fs.writeFileSync(file, original);
  const { actions } = await install(env, 'project');
  await apply(actions);
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(!/[^\r]\n/.test(text), 'no bare LF');
  const manifest = manifestFrom({ version: '0.1.0', scope: 'project', harnesses: ['codex'], actions });
  await apply((await planUninstall({ manifest, env, adapters, yes: true })).actions);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
});

test('a block in the middle of the file is removed cleanly', () => {
  const env = makeEnv();
  const file = path.join(env.cwd, 'c.toml');
  fs.writeFileSync(file, `model = "x"\n\n${BLOCK('0.1.0')}\n[other]\nk = 1\n`);
  editTomlBlock(file, KEY, undefined);
  assert.equal(fs.readFileSync(file, 'utf8'), 'model = "x"\n\n[other]\nk = 1\n');
});

test('an opening marker without a closing one is reported, never duplicated', () => {
  const env = makeEnv();
  const file = path.join(env.cwd, '.codex', 'config.toml');
  fs.mkdirSync(path.dirname(file));
  const broken = '# >>> chthonios-context (managed by @chthonios/context-agents; edits are overwritten)\n[mcp_servers.chthonios-context]\ncommand = "npx"\n';
  fs.writeFileSync(file, broken);
  assert.throws(() => editTomlBlock(file, KEY, 'x = 1'), /without "# <<< chthonios-context"/);
  assert.throws(() => editTomlBlock(file, KEY, undefined), /without/);
  assert.equal(fs.readFileSync(file, 'utf8'), broken);
  const r = codex.inspect('project', env);
  assert.ok(r.foreign.some((f) => f.includes('without its closing')));
  assert.equal(codex.mcpActions('project', env, server)[0].exists(), true);
});

// A hand-written, unmarked table for our key, with a sub-table, between other content.
const HAND = '# mine\nmodel = "x"\n\n[mcp_servers.chthonios-context]\ncommand = "old"\nargs = ["a"]\n\n[mcp_servers.chthonios-context.env]\nTOKEN = "t"\n\n# the other one\n[mcp_servers.other]\ncommand = "y"\n';

test('adopting a hand-written table replaces it (and its sub-tables) with our block; uninstall removes only our block', async () => {
  const env = makeEnv();
  const file = path.join(env.cwd, '.codex', 'config.toml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, HAND);
  const { actions } = await install(env, 'project');
  const { warnings } = await apply(actions);
  assert.deepEqual(warnings, []);
  const text = fs.readFileSync(file, 'utf8');
  const toml = parse(text);
  assert.deepEqual({ ...toml.mcp_servers[KEY] }, { command: 'npx', args: ['-y', '@chthonios/context-agents@0.1.0', 'mcp'] });
  assert.deepEqual({ ...toml.mcp_servers.other }, { command: 'y' });
  assert.equal(toml.model, 'x');
  assert.equal(text, `# mine\nmodel = "x"\n\n${BLOCK('0.1.0')}\n# the other one\n[mcp_servers.other]\ncommand = "y"\n`);
  assert.ok(!fs.existsSync(file + '.chth-ctx.bak'));
  const manifest = manifestFrom({ version: '0.1.0', scope: 'project', harnesses: ['codex'], actions });
  const un = await planUninstall({ manifest, env, adapters, yes: true });
  await apply(un.actions);
  const left = fs.readFileSync(file, 'utf8');
  assert.equal(left, '# mine\nmodel = "x"\n\n# the other one\n[mcp_servers.other]\ncommand = "y"\n');
  assert.equal(parse(left).mcp_servers[KEY], undefined);
});

test('a failed run after adopting a hand-written table restores it byte for byte', async () => {
  const env = makeEnv();
  const file = path.join(env.cwd, '.codex', 'config.toml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, HAND);
  const { actions } = await install(env, 'project');
  await assert.rejects(apply([...actions, { kind: 'run', describe: 'boom', do: async () => { throw new Error('boom'); } }]), /boom/);
  assert.equal(fs.readFileSync(file, 'utf8'), HAND);
  assert.ok(!fs.existsSync(file + '.chth-ctx.bak'));
});

test('editTomlBlock adopts a table at the end of a file without a final newline, and drops a sub-table found elsewhere', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chth-ctx-codex-'));
  const file = path.join(dir, 'config.toml');
  fs.writeFileSync(file, `[mcp_servers."${KEY}".env]\nA = "1"\n\n[mcp_servers.other]\ncommand = "y"\n\n[mcp_servers.${KEY}]\ncommand = "old"`);
  editTomlBlock(file, KEY, `[mcp_servers.${KEY}]\ncommand = "npx"`);
  const text = fs.readFileSync(file, 'utf8');
  assert.equal(text, `[mcp_servers.other]\ncommand = "y"\n\n# >>> ${KEY} (managed by @chthonios/context-agents; edits are overwritten)\n[mcp_servers.${KEY}]\ncommand = "npx"\n# <<< ${KEY}`);
  assert.deepEqual({ ...parse(text).mcp_servers[KEY] }, { command: 'npx' });
});
