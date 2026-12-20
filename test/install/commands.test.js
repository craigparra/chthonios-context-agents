import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runInstall, runUpdate, runUninstall, runStatus } from '../../src/install/commands.js';
import { fakeBin, withPath } from './fake-bin.js';
import { VERSION, PACKAGE } from '../../src/version.js';
import { PREFIX, renderSkills, SKILLS } from '../../src/install/skills.js';
import { hashDir, writeManifest } from '../../src/install/manifest.js';
import { TRUST_NOTE } from '../../src/install/adapters/codex.js';
import { ADAPTERS } from '../../src/install/commands.js';
import { createPrompts } from '../../src/install/prompts.js';

const KEY = 'chthonios-context';
const MANIFEST = '.chthonios-context.json';

// A temp home, a project holding .git/, and fake claude/codex/opencode on PATH.
function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chth-ctx-cmd-'));
  const home = path.join(root, 'home');
  const cwd = path.join(root, 'project');
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(cwd, '.git'), { recursive: true });
  const env = { home, cwd, xdgConfig: path.join(home, '.config'), codexHome: path.join(home, '.codex') };
  const bins = [fakeBin('claude', { stateful: true }), fakeBin('codex'), fakeBin('opencode')];
  return { root, home, cwd, env, bins: bins.map((b) => b.dir) };
}

// Runs a command function in-process with captured output, non-interactive unless prompts are given.
async function run(ctx, fn, argv, deps = {}) {
  let out = '';
  let err = '';
  const code = await withPath(ctx.bins, () => fn(argv, {
    out: (s) => { out += s; },
    err: (s) => { err += s; },
    env: ctx.env,
    interactive: false,
    processEnv: {},
    exec: async () => { throw new Error('exec must not be called'); },
    ...deps,
  }));
  return { code, out, err };
}

const ALL = ['--harness', 'claude,codex,opencode', '--scope', 'project', '--yes'];
function simulateOlderVersion(ctx, manifest) {
  const root = manifest.scope === 'global' ? ctx.home : ctx.cwd;
  manifest.version = '0.0.9';
  for (const entry of manifest.entries.filter(e => e.type === 'hook-groups')) {
    const file = path.join(root, entry.file);
    const change = text => text.replaceAll('--version ' + VERSION, '--version ' + manifest.version);
    entry.groups = JSON.parse(change(JSON.stringify(entry.groups)));
    fs.writeFileSync(file, change(fs.readFileSync(file, 'utf8')));
  }
}

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

function ourFolders(cwd) {
  const out = [];
  for (const d of ['.claude/skills', '.agents/skills', '.opencode/skills']) {
    const abs = path.join(cwd, d);
    if (fs.existsSync(abs)) out.push(...fs.readdirSync(abs).filter((n) => n.startsWith(PREFIX)).map((n) => `${d}/${n}`));
  }
  return out.sort();
}

function mtimes(dir) {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.name === '.git') continue;
      if (e.isDirectory()) walk(p);
      else out[p] = fs.statSync(p).mtimeMs;
    }
  };
  walk(dir);
  return out;
}

test('install all three in project scope writes the expected files and manifest', async () => {
  const ctx = setup();
  const r = await run(ctx, runInstall, ALL);
  assert.equal(r.code, 0, r.err + r.out);
  const expected = ['.agents/skills/chth-ctx-skills', '.claude/skills/chth-ctx-skills'];
  assert.deepEqual(ourFolders(ctx.cwd), expected);
  assert.ok(KEY in readJson(path.join(ctx.cwd, '.mcp.json')).mcpServers);
  assert.match(fs.readFileSync(path.join(ctx.cwd, '.codex/config.toml'), 'utf8'), /\[mcp_servers\.chthonios-context\]/);
  assert.ok(KEY in readJson(path.join(ctx.cwd, 'opencode.json')).mcp.servers);
  const m = readJson(path.join(ctx.cwd, MANIFEST));
  assert.equal(m.version, VERSION);
  assert.equal(m.scope, 'project');
  assert.deepEqual(m.harnesses, ['claude', 'codex', 'opencode']);
  assert.deepEqual(m.entries.filter((e) => e.type === 'skill-dir').map((e) => e.harnesses), [['claude', 'opencode'], ['codex']]);
  assert.deepEqual(m.entries.filter((e) => e.type === 'mcp-entry').map((e) => e.harness).sort(), ['claude', 'codex', 'opencode']);
  assert.ok(r.out.includes(TRUST_NOTE), 'prints the Codex trust note');
  assert.match(r.out + r.err, /OpenCode may list each skill twice/);
  assert.match(r.out, /write \.claude\/skills\/chth-ctx-skills/, 'prints every action');
});

test('second install prints up to date and writes nothing', async () => {
  const ctx = setup();
  assert.equal((await run(ctx, runInstall, ALL)).code, 0);
  const before = mtimes(ctx.cwd);
  await new Promise((r) => setTimeout(r, 20));
  const r = await run(ctx, runInstall, ALL);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /up to date/);
  assert.deepEqual(mtimes(ctx.cwd), before);
});

test('update rewrites the version', async () => {
  const ctx = setup();
  assert.equal((await run(ctx, runInstall, ALL)).code, 0);
  const mf = path.join(ctx.cwd, MANIFEST);
  const m = readJson(mf);
  simulateOlderVersion(ctx, m);
  fs.writeFileSync(mf, JSON.stringify(m));
  const old = `${PACKAGE}@0.0.9`;
  const mcp = path.join(ctx.cwd, '.mcp.json');
  fs.writeFileSync(mcp, fs.readFileSync(mcp, 'utf8').replaceAll(`${PACKAGE}@${VERSION}`, old));
  const r = await run(ctx, runUpdate, ['--yes'], { processEnv: { CHTH_CTX_NO_REEXEC: '1' } });
  assert.equal(r.code, 0, r.err + r.out);
  assert.equal(readJson(mf).version, VERSION);
  assert.deepEqual(readJson(mcp).mcpServers[KEY].args, ['-y', `${PACKAGE}@${VERSION}`, 'mcp']);
});

test('update without a manifest exits 1', async () => {
  const ctx = setup();
  const r = await run(ctx, runUpdate, ['--scope', 'project', '--yes']);
  assert.equal(r.code, 1);
  assert.match(r.err, /nothing installed in project scope/);
});

test('uninstall leaves nothing of ours', async () => {
  const ctx = setup();
  const files = {
    '.mcp.json': '{\n  "mcpServers": {\n    "other": { "command": "x" }\n  }\n}\n',
    '.codex/config.toml': '# mine\n[mcp_servers.other]\ncommand = "x"\n',
    'opencode.json': '{\n  // keep\n  "theme": "dark"\n}\n',
  };
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(ctx.cwd, rel)), { recursive: true });
    fs.writeFileSync(path.join(ctx.cwd, rel), text);
  }
  assert.equal((await run(ctx, runInstall, ALL)).code, 0);
  const r = await run(ctx, runUninstall, ['--scope', 'project', '--yes']);
  assert.equal(r.code, 0, r.err + r.out);
  assert.deepEqual(ourFolders(ctx.cwd), []);
  assert.equal(fs.existsSync(path.join(ctx.cwd, MANIFEST)), false);
  for (const [rel, text] of Object.entries(files)) assert.equal(fs.readFileSync(path.join(ctx.cwd, rel), 'utf8'), text, rel);
  assert.equal(fs.existsSync(path.join(ctx.cwd, '.claude')), false);
  assert.equal(fs.existsSync(path.join(ctx.cwd, '.agents')), false);
  assert.ok(!r.out.includes(TRUST_NOTE), 'the trust note is for installs only');
});

test('uninstall keeps a modified folder and rewrites the manifest to list it', async () => {
  const ctx = setup();
  assert.equal((await run(ctx, runInstall, ALL)).code, 0);
  const rel = `.claude/skills/${PREFIX}skills`;
  fs.appendFileSync(path.join(ctx.cwd, rel, 'SKILL.md'), '\nmine\n');
  const r = await run(ctx, runUninstall, ['--scope', 'project', '--yes']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(ourFolders(ctx.cwd), [rel]);
  assert.ok(r.out.includes(rel));
  const m = readJson(path.join(ctx.cwd, MANIFEST));
  assert.deepEqual(m.entries.map((e) => e.path), [rel]);
});

test('install with differing manifest version re-execs', async () => {
  const ctx = setup();
  assert.equal((await run(ctx, runInstall, ALL)).code, 0);
  const mf = path.join(ctx.cwd, MANIFEST);
  const m = readJson(mf);
  simulateOlderVersion(ctx, m);
  fs.writeFileSync(mf, JSON.stringify(m));
  const calls = [];
  const r = await run(ctx, runInstall, ALL, {
    exec: async (cmd, args, opts) => { calls.push({ cmd, args, opts }); return 7; },
  });
  assert.equal(r.code, 7);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, 'npx');
  assert.deepEqual(calls[0].args, ['-y', `${PACKAGE}@0.0.9`, 'install', ...ALL]);
  assert.equal(calls[0].opts.env.CHTH_CTX_NO_REEXEC, '1');
});

test('non-interactive without flags exits 2', async () => {
  const ctx = setup();
  const r = await run(ctx, runInstall, []);
  assert.equal(r.code, 2);
  assert.match(r.err, /--harness and --scope are required when not running interactively/);
  assert.equal(fs.existsSync(path.join(ctx.cwd, MANIFEST)), false);
});

test('status reports modified', async () => {
  const ctx = setup();
  assert.equal((await run(ctx, runInstall, ALL)).code, 0);
  fs.appendFileSync(path.join(ctx.cwd, `.agents/skills/${PREFIX}skills/SKILL.md`), '\nedit\n');
  fs.rmSync(path.join(ctx.cwd, `.claude/skills/${PREFIX}skills`), { recursive: true });
  const r = await run(ctx, runStatus, []);
  assert.equal(r.code, 0);
  assert.match(r.out, /modified\s+\.agents\/skills\/chth-ctx-skills/);
  assert.match(r.out, /missing\s+\.claude\/skills\/chth-ctx-skills/);
  assert.match(r.out, new RegExp(`ok\\s+\\.mcp\\.json#${KEY}`));
  assert.ok(r.out.includes(VERSION));
  assert.match(r.out, /OpenCode may list each skill twice/);
});

test('conflicts abort without --adopt and are adopted with it', async () => {
  const ctx = setup();
  const rel = `.claude/skills/${PREFIX}skills`;
  fs.mkdirSync(path.join(ctx.cwd, rel), { recursive: true });
  fs.writeFileSync(path.join(ctx.cwd, rel, 'SKILL.md'), 'not ours\n');
  const r = await run(ctx, runInstall, ALL);
  assert.equal(r.code, 1);
  assert.ok(r.err.includes(rel));
  assert.match(r.err, /--adopt/);
  assert.equal(fs.existsSync(path.join(ctx.cwd, MANIFEST)), false);
  const r2 = await run(ctx, runInstall, [...ALL, '--adopt']);
  assert.equal(r2.code, 0, r2.err);
  assert.notEqual(fs.readFileSync(path.join(ctx.cwd, rel, 'SKILL.md'), 'utf8'), 'not ours\n');
});

test('dry run prints the plan and writes nothing', async () => {
  const ctx = setup();
  const r = await run(ctx, runInstall, [...ALL, '--dry-run']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /add chthonios-context to \.mcp\.json/);
  assert.deepEqual(ourFolders(ctx.cwd), []);
  assert.equal(fs.existsSync(path.join(ctx.cwd, MANIFEST)), false);
});

test('install warns when the other scope is installed too', async () => {
  const ctx = setup();
  assert.equal((await run(ctx, runInstall, ['--harness', 'codex', '--scope', 'global', '--yes'])).code, 0);
  const r = await run(ctx, runInstall, ['--harness', 'codex', '--scope', 'project', '--yes']);
  assert.equal(r.code, 0, r.err);
  const g = path.join(ctx.env.xdgConfig, 'chthonios-context', 'manifest.json');
  assert.ok((r.out + r.err).includes(`also installed globally (${g}): harnesses will see each skill twice`));
});

test('claude global without its CLI prints the command to run', async () => {
  const ctx = setup();
  ctx.bins = [];
  const r = await run(ctx, runInstall, ['--harness', 'claude', '--scope', 'global', '--yes']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /claude CLI not found; run this yourself: claude mcp add --scope user chthonios-context -- npx/);
});

test('--yes without a profile config prints a hint and writes none', async () => {
  const ctx = setup();
  const r = await run(ctx, runInstall, ALL);
  assert.equal(r.code, 0);
  assert.match(r.out, /chthonios-mcp\/config\.json/);
  assert.equal(fs.existsSync(path.join(ctx.home, '.config/chthonios-mcp/config.json')), false);
});

test('interactive install asks, then creates the profile config on consent', async () => {
  const ctx = setup();
  const asked = [];
  const prompts = {
    ask: async (o) => { asked.push(o); return { scope: 'project', harnesses: ['codex'] }; },
    confirm: async () => true,
    text: async ({ defaultValue }) => defaultValue,
  };
  const r = await run(ctx, runInstall, [], { interactive: true, prompts });
  assert.equal(r.code, 0, r.err + r.out);
  assert.equal(asked[0].defaultScope, 'project');
  assert.deepEqual(asked[0].detected, ['claude', 'codex', 'opencode']);
  assert.deepEqual(readJson(path.join(ctx.home, '.config/chthonios-mcp/config.json')), {
    profile: 'local', profiles: { local: { baseUrl: 'http://localhost:8080/iac', headers: {} } },
  });
  assert.deepEqual(readJson(path.join(ctx.cwd, MANIFEST)).harnesses, ['codex']);
});

test('interactive install that is declined writes nothing', async () => {
  const ctx = setup();
  const prompts = { ask: async () => ({ scope: 'project', harnesses: ['codex'] }), confirm: async () => false, text: async () => null };
  const r = await run(ctx, runInstall, [], { interactive: true, prompts });
  assert.equal(r.code, 1);
  assert.equal(fs.existsSync(path.join(ctx.cwd, MANIFEST)), false);
  assert.equal(fs.existsSync(path.join(ctx.cwd, '.agents')), false);
});

test('status with nothing installed', async () => {
  const ctx = setup();
  const r = await run(ctx, runStatus, []);
  assert.equal(r.code, 0);
  assert.match(r.out, /nothing installed/);
});

// Round 1 review fixes.

test('foreign entries are listed with the plan and in status', async () => {
  const ctx = setup();
  fs.writeFileSync(path.join(ctx.cwd, '.mcp.json'), '{\n  "mcpServers": {\n    "someone-else": { "command": "x" }\n  }\n}\n');
  const r = await run(ctx, runInstall, ALL);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /claude: someone-else/);
  const s = await run(ctx, runStatus, []);
  assert.match(s.out, /claude: someone-else/);
});

test('invalid TOML in the Codex config is reported as-is', async () => {
  const ctx = setup();
  fs.mkdirSync(path.join(ctx.cwd, '.codex'));
  fs.writeFileSync(path.join(ctx.cwd, '.codex/config.toml'), '[[[ not toml\n');
  const r = await run(ctx, runInstall, ['--harness', 'codex', '--scope', 'project', '--yes', '--dry-run']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /codex: \.codex\/config\.toml: not valid TOML \(/);
});

test('interactive install with a manifest keeps its harnesses without asking', async () => {
  const ctx = setup();
  assert.equal((await run(ctx, runInstall, ALL)).code, 0);
  const adapters = { ...ADAPTERS, opencode: { ...ADAPTERS.opencode, detect: () => false } };
  const prompts = { ask: async () => { throw new Error('must not ask'); }, confirm: async () => true, text: async () => null };
  const r = await run(ctx, runInstall, [], { interactive: true, prompts, adapters });
  assert.equal(r.code, 0, r.err + r.out);
  assert.deepEqual(readJson(path.join(ctx.cwd, MANIFEST)).harnesses, ['claude', 'codex', 'opencode']);
  assert.ok(KEY in readJson(path.join(ctx.cwd, 'opencode.json')).mcp.servers);
});

test('interactive install with --scope asks only for the harnesses', async () => {
  const ctx = setup();
  const asked = [];
  const prompts = {
    ask: async (o) => { asked.push(o); return { scope: 'project', harnesses: ['codex'] }; },
    confirm: async () => true,
    text: async () => null,
  };
  const r = await run(ctx, runInstall, ['--scope', 'global'], { interactive: true, prompts });
  assert.equal(r.code, 0, r.err + r.out);
  assert.equal(asked[0].scope, 'global');
  assert.ok(fs.existsSync(path.join(ctx.env.xdgConfig, 'chthonios-context/manifest.json')));
  assert.equal(fs.existsSync(path.join(ctx.cwd, MANIFEST)), false);
});

test('prompts.ask skips the scope prompt when the scope is given', async () => {
  const calls = [];
  const lib = {
    isCancel: () => false,
    select: async () => { calls.push('select'); return 'project'; },
    multiselect: async (o) => { calls.push('multiselect'); return o.initialValues; },
  };
  const { ask } = createPrompts(lib);
  assert.deepEqual(await ask({ detected: ['codex'], defaultScope: 'project', scope: 'global' }), { scope: 'global', harnesses: ['codex'] });
  assert.deepEqual(calls, ['multiselect']);
});

test('non-interactive install with no flags uses the project manifest', async () => {
  const ctx = setup();
  assert.equal((await run(ctx, runInstall, ALL)).code, 0);
  const r = await run(ctx, runInstall, []);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /up to date/);
});

test('a manifest that cannot be written rolls back the install', async () => {
  const ctx = setup();
  const dir = path.join(ctx.env.xdgConfig, 'chthonios-context');
  fs.mkdirSync(dir, { recursive: true });
  fs.chmodSync(dir, 0o555);
  try {
    const r = await run(ctx, runInstall, ['--harness', 'codex', '--scope', 'global', '--yes']);
    assert.equal(r.code, 1);
    assert.ok(r.err.includes(path.join(dir, 'manifest.json')), r.err);
    assert.match(r.err, /rolled back/);
    assert.deepEqual(mtimes(ctx.home), {});
  } finally {
    fs.chmodSync(dir, 0o755);
  }
});

test('status reports unknown when an adapter throws, and exits 0', async () => {
  const ctx = setup();
  assert.equal((await run(ctx, runInstall, ALL)).code, 0);
  const adapters = { ...ADAPTERS, codex: { ...ADAPTERS.codex, inspect: () => { throw new Error('boom'); } } };
  const r = await run(ctx, runStatus, [], { adapters });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /unknown \(boom\)\s+\.codex\/config\.toml#chthonios-context/);
});

test('a manifest whose profile is not a profile name is rejected before anything is planned or rendered', async () => {
  const ctx = setup();
  const bad = 'x;id>/dev/null;echo';
  const manifest = { version: VERSION, scope: 'project', harnesses: ['claude'], profile: bad, entries: [] };
  fs.writeFileSync(path.join(ctx.cwd, MANIFEST), JSON.stringify(manifest));
  const before = mtimes(ctx.cwd);
  for (const [fn, argv] of [[runInstall, ['--yes']], [runUpdate, ['--yes']], [runInstall, ['--scope', 'project', '--harness', 'claude', '--yes']]]) {
    const r = await run(ctx, fn, argv);
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /invalid manifest: profile is not a profile name/);
    assert.doesNotMatch(r.out, /plan/);
  }
  assert.deepEqual(mtimes(ctx.cwd), before);
  assert.deepEqual(ourFolders(ctx.cwd), []);
});

test('update moves the OpenCode entry when a preferred config file appears, and restores the old file', async () => {
  const ctx = setup();
  const json = path.join(ctx.cwd, 'opencode.json');
  const jsonc = path.join(ctx.cwd, 'opencode.jsonc');
  const original = '{\n  "theme": "dark"\n}\n';
  fs.writeFileSync(json, original);
  assert.equal((await run(ctx, runInstall, ['--harness', 'opencode', '--scope', 'project', '--yes'])).code, 0);
  assert.match(fs.readFileSync(json, 'utf8'), new RegExp(KEY));
  fs.writeFileSync(jsonc, '{\n  // mine\n}\n');
  const r = await run(ctx, runUpdate, ['--scope', 'project', '--yes']);
  assert.equal(r.code, 0, r.err);
  assert.equal(fs.readFileSync(json, 'utf8'), original);
  assert.match(fs.readFileSync(jsonc, 'utf8'), new RegExp(KEY));
  const entries = readJson(path.join(ctx.cwd, MANIFEST)).entries.filter((e) => e.type === 'mcp-entry');
  assert.deepEqual(entries.map((e) => e.file), ['opencode.jsonc']);
  assert.equal((await run(ctx, runUninstall, ['--scope', 'project', '--yes'])).code, 0);
  assert.equal(fs.readFileSync(json, 'utf8'), original);
  assert.equal(fs.readFileSync(jsonc, 'utf8'), '{\n  // mine\n}\n');
});

test('a claude mcp add run by hand, exactly as printed, is taken as ours by the next update and removed by uninstall', async () => {
  const ctx = setup();
  const [claudeBin, ...others] = ctx.bins;
  const noClaude = { ...ctx, bins: others };
  const r = await run(noClaude, runInstall, ['--harness', 'claude', '--scope', 'global', '--yes']);
  assert.equal(r.code, 0, r.err);
  const printed = r.out.match(/>>> claude CLI not found; run this yourself: (claude .*)\n/)[1];
  assert.equal(readJson(path.join(ctx.env.xdgConfig, 'chthonios-context', 'manifest.json')).entries.some((e) => e.type === 'mcp-entry' && e.harness === 'claude'), false);
  // The user runs the printed command (the fake claude keeps the registration in its state file).
  const { execFileSync } = await import('node:child_process');
  await withPath([claudeBin], async () => execFileSync('claude', printed.split(' ').slice(1)));
  const up = await run(ctx, runUpdate, ['--scope', 'global', '--yes']);
  assert.equal(up.code, 0, up.err);
  assert.doesNotMatch(up.err, /already exist/);
  const entry = readJson(path.join(ctx.env.xdgConfig, 'chthonios-context', 'manifest.json')).entries.find((e) => e.harness === 'claude');
  assert.deepEqual(entry, { type: 'mcp-entry', harness: 'claude', via: 'cli', key: KEY, server: { command: 'npx', args: ['-y', `${PACKAGE}@${VERSION}`, 'mcp'] } });
  const un = await run(ctx, runUninstall, ['--scope', 'global', '--yes']);
  assert.equal(un.code, 0, un.err);
  const log = fs.readFileSync(path.join(claudeBin, 'claude.log'), 'utf8');
  assert.match(log, /mcp remove --scope user chthonios-context/);
  assert.equal(fs.existsSync(path.join(claudeBin, 'claude.state')), false);
});

test('a hand-registered claude entry that differs from ours is still a conflict', async () => {
  const ctx = setup();
  const { execFileSync } = await import('node:child_process');
  await withPath(ctx.bins, async () => execFileSync('claude', ['mcp', 'add', '--scope', 'user', KEY, '--', 'npx', '-y', `${PACKAGE}@0.0.1`, 'mcp']));
  const r = await run(ctx, runInstall, ['--harness', 'claude', '--scope', 'global', '--yes']);
  assert.equal(r.code, 1);
  assert.match(r.err, /claude mcp chthonios-context/);
});

test('a second global claude install is up to date', async () => {
  const ctx = setup();
  const argv = ['--harness', 'claude', '--scope', 'global', '--yes'];
  assert.equal((await run(ctx, runInstall, argv)).code, 0);
  const r = await run(ctx, runInstall, argv);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /up to date/);
});

test('the profile config path honours CHTHONIOS_MCP_CONFIG, as the MCP server does', async () => {
  const ctx = setup();
  const custom = path.join(ctx.root, 'elsewhere', 'mcp.json');
  const r = await run(ctx, runInstall, ALL, { processEnv: { CHTHONIOS_MCP_CONFIG: custom } });
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.includes(`no MCP profile config at ${custom}`), r.out);
  fs.mkdirSync(path.dirname(custom), { recursive: true });
  fs.writeFileSync(custom, '{}\n');
  const ctx2 = setup();
  const r2 = await run(ctx2, runInstall, ALL, { processEnv: { CHTHONIOS_MCP_CONFIG: custom } });
  assert.doesNotMatch(r2.out, /no MCP profile config/);
  const prompts = { ask: async () => ({ scope: 'project', harnesses: ['codex'] }), confirm: async () => true, text: async ({ defaultValue }) => defaultValue };
  const ctx3 = setup();
  const custom3 = path.join(ctx3.root, 'cfg', 'c.json');
  const r3 = await run(ctx3, runInstall, [], { interactive: true, prompts, processEnv: { CHTHONIOS_MCP_CONFIG: custom3 } });
  assert.equal(r3.code, 0, r3.err);
  assert.equal(readJson(custom3).profile, 'local');
  assert.equal(fs.existsSync(path.join(ctx3.home, '.config/chthonios-mcp/config.json')), false);
});

test('a global manifest at another version does not re-exec; install runs at this version', async () => {
  const ctx = setup();
  const argv = ['--harness', 'codex', '--scope', 'global', '--yes'];
  assert.equal((await run(ctx, runInstall, argv)).code, 0);
  const mf = path.join(ctx.env.xdgConfig, 'chthonios-context', 'manifest.json');
  const m = readJson(mf);
  simulateOlderVersion(ctx, m);
  fs.writeFileSync(mf, JSON.stringify(m));
  const r = await run(ctx, runInstall, argv); // exec throws if called
  assert.equal(r.code, 0, r.err);
  assert.doesNotMatch(r.err, /running that version/);
  assert.equal(readJson(mf).version, VERSION);
});

test('a global install for OpenCode alone writes just the bootstrap and removes it on uninstall', async () => {
  const ctx = setup();
  const dir = path.join(ctx.env.xdgConfig, 'opencode/skills');
  const scope = ['--scope', 'global', '--yes'];
  const r = await run(ctx, runInstall, ['--harness', 'opencode', ...scope]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(fs.readdirSync(dir), ['chth-ctx-skills']);
  assert.equal((await run(ctx, runUninstall, scope)).code, 0);
  assert.equal(fs.existsSync(dir), false);
});

// The old installer recorded the directories it created on the first skill only.
function legacyProject(ctx) {
  const harnesses = ['claude', 'opencode'];
  const profile = 'team';
  const version = '0.0.9';
  const entries = [];
  const rendered = renderSkills({ cli: `npx -y ${PACKAGE}@${version}`, profile });
  for (const name of SKILLS.map((s) => PREFIX + s)) {
    const files = rendered.get(name);
    const rel = `.claude/skills/${name}`;
    const dir = path.join(ctx.cwd, rel);
    for (const [file, text] of files) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), text);
    }
    entries.push({ type: 'skill-dir', path: rel, harnesses, hash: hashDir(dir) });
  }
  entries[0].created = { dirs: ['.claude/skills', '.claude'] };
  writeManifest(path.join(ctx.cwd, MANIFEST), { scope: 'project', version, profile, harnesses, entries });
  return entries;
}

test('update migrates the six skill folders shipped in 0.1.8 and keeps local edits', async () => {
  const ctx = setup();
  const harnesses = ['claude'];
  const entries = ['corpus-to-statements', 'graph-view', 'neo4j-export', 'extract-contract', 'reconcile-corpus', 'research-graph'].map((name) => {
    const rel = `.claude/skills/chth-ctx-${name}`;
    const dir = path.join(ctx.cwd, rel);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), name);
    return { type: 'skill-dir', path: rel, harnesses, hash: hashDir(dir) };
  });
  writeManifest(path.join(ctx.cwd, MANIFEST), { scope: 'project', version: '0.1.8', harnesses, entries });
  const edited = '.claude/skills/chth-ctx-research-graph';
  const file = path.join(ctx.cwd, edited, 'SKILL.md');
  fs.writeFileSync(file, 'my notes');
  const result = await run(ctx, runUpdate, ['--yes']);
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(ourFolders(ctx.cwd), [edited, '.claude/skills/chth-ctx-skills']);
  assert.equal(fs.readFileSync(file, 'utf8'), 'my notes');
  assert.equal(readJson(path.join(ctx.cwd, '.claude/settings.json')).hooks.Stop.length, 1);
  assert.equal((await run(ctx, runUpdate, ['--yes'])).code, 0);
});

test('update migrates a shared install once, preserves edited originals and tracks them through uninstall', async () => {
  const ctx = setup();
  const [edited] = legacyProject(ctx);
  const file = path.join(ctx.cwd, edited.path, 'SKILL.md');
  fs.writeFileSync(file, 'my edits\n');
  const before = mtimes(ctx.cwd);
  const preview = await run(ctx, runUpdate, ['--yes', '--dry-run']);
  assert.equal(preview.code, 0, preview.err);
  assert.match(preview.out, /remove \.claude\/skills\/chth-ctx-research/);
  assert.ok(preview.out.includes(`keep ${edited.path}`));
  assert.deepEqual(mtimes(ctx.cwd), before);
  const r = await run(ctx, runUpdate, ['--yes']);
  assert.equal(r.code, 0, r.err);
  const bootstrap = '.claude/skills/chth-ctx-skills';
  assert.deepEqual(ourFolders(ctx.cwd), [edited.path, bootstrap]);
  assert.equal(fs.readFileSync(file, 'utf8'), 'my edits\n');
  const installed = readJson(path.join(ctx.cwd, MANIFEST));
  assert.deepEqual(installed.entries.find((e) => e.path === edited.path), edited);
  assert.deepEqual(installed.entries.find((e) => e.path === bootstrap).harnesses, edited.harnesses);
  assert.ok(fs.readFileSync(path.join(ctx.cwd, bootstrap, 'SKILL.md'), 'utf8').includes(`CHTHONIOS_PROFILE=team npx -y ${PACKAGE}@${VERSION}`));
  assert.deepEqual(readJson(path.join(ctx.cwd, '.mcp.json')).mcpServers[KEY].args.slice(-2), ['--profile', 'team']);
  const status = await run(ctx, runStatus, []);
  assert.match(status.out, /modified\s+\.claude\/skills\/chth-ctx-ingest/);
  assert.match(status.out, /ok\s+\.claude\/skills\/chth-ctx-skills/);
  const migrated = mtimes(ctx.cwd);
  assert.match((await run(ctx, runUpdate, ['--yes'])).out, /up to date/);
  assert.deepEqual(mtimes(ctx.cwd), migrated);
  assert.equal((await run(ctx, runUninstall, ['--yes'])).code, 0);
  assert.deepEqual(readJson(path.join(ctx.cwd, MANIFEST)).entries, [edited]);
  assert.equal(fs.readFileSync(file, 'utf8'), 'my edits\n');
});

for (const allow of [false, true]) {
  test(`interactive migration asks before deleting an edited skill (answer ${allow})`, async () => {
    const ctx = setup();
    const edited = legacyProject(ctx).at(-1);
    const file = path.join(ctx.cwd, edited.path, 'navigation.md');
    fs.appendFileSync(file, 'my edits\n');
    const asked = [];
    const prompts = { confirm: async (question) => {
      asked.push(question);
      return question.includes(edited.path) ? allow : true;
    } };
    const r = await run(ctx, runUpdate, [], { interactive: true, prompts });
    assert.equal(r.code, 0, r.err);
    assert.equal(asked.filter((s) => s.includes(edited.path)).length, 1);
    assert.equal(fs.existsSync(file), !allow);
    assert.equal(readJson(path.join(ctx.cwd, MANIFEST)).entries.some((e) => e.path === edited.path), !allow);
    assert.equal((await run(ctx, runUninstall, [], { interactive: true, prompts: { confirm: async () => true } })).code, 0);
    assert.equal(fs.existsSync(path.join(ctx.cwd, '.claude')), false);
  });
}

test('migration preserves a user-added symlink and its manifest entry', async () => {
  const ctx = setup();
  const edited = legacyProject(ctx).at(-1);
  const link = path.join(ctx.cwd, edited.path, 'notes');
  fs.symlinkSync('missing', link);
  const r = await run(ctx, runUpdate, ['--yes']);
  assert.equal(r.code, 0, r.err);
  assert.equal(fs.readlinkSync(link), 'missing');
  assert.deepEqual(readJson(path.join(ctx.cwd, MANIFEST)).entries.find((e) => e.path === edited.path), edited);
});

test('cleanup ownership follows the last retained legacy skill until final removal', async () => {
  const ctx = setup();
  const edited = legacyProject(ctx).at(-1);
  fs.appendFileSync(path.join(ctx.cwd, edited.path, 'navigation.md'), 'my edits\n');
  assert.equal((await run(ctx, runUpdate, ['--yes'])).code, 0);
  assert.equal((await run(ctx, runUninstall, ['--yes'])).code, 0);
  assert.deepEqual(ourFolders(ctx.cwd), [edited.path]);
  const r = await run(ctx, runUninstall, [], { interactive: true, prompts: { confirm: async () => true } });
  assert.equal(r.code, 0, r.err);
  assert.equal(fs.existsSync(path.join(ctx.cwd, '.claude')), false);
});

test('a missing retained skill is dropped from the manifest on the next update', async () => {
  const ctx = setup();
  const edited = legacyProject(ctx).at(-1);
  const dir = path.join(ctx.cwd, edited.path);
  fs.appendFileSync(path.join(dir, 'SKILL.md'), 'my edits\n');
  assert.equal((await run(ctx, runUpdate, ['--yes'])).code, 0);
  fs.rmSync(dir, { recursive: true });
  assert.equal((await run(ctx, runUpdate, ['--yes'])).code, 0);
  assert.ok(!readJson(path.join(ctx.cwd, MANIFEST)).entries.some((e) => e.path === edited.path));
});

test('install offers kit trust once for the pinned profile even when up to date', async () => {
  const ctx = setup();
  const file = path.join(ctx.home, 'profiles.json');
  const remote = { baseUrl: 'https://team.example/iac' };
  const config = { profile: 'other', profiles: { other: remote, team: remote } };
  fs.writeFileSync(file, JSON.stringify(config));
  let count = 0;
  const deps = {
    interactive: true, processEnv: { CHTHONIOS_MCP_CONFIG: file, CHTHONIOS_PROFILE: 'other' },
    prompts: { kit: async () => { count++; return 'text'; } },
  };
  const argv = ['--harness', 'codex', '--scope', 'project', '--profile', 'team'];
  for (const flags of [[...argv, '--dry-run'], [...argv, '--yes'], ['--dry-run']]) {
    const r = await run(ctx, runInstall, flags, deps);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(readJson(file), config);
  }
  assert.equal(count, 0);
  const before = mtimes(ctx.cwd);
  for (let i = 0; i < 2; i++) {
    const r = await run(ctx, runInstall, [], deps);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /up to date/);
  }
  assert.equal(count, 1);
  assert.deepEqual(mtimes(ctx.cwd), before);
  assert.deepEqual(readJson(file).profiles, { other: remote, team: { ...remote, kit: 'text' } });
});

test('unattended install, update and uninstall leave the profile config alone', async () => {
  const ctx = setup();
  const file = path.join(ctx.home, 'config.json');
  const before = '{"profiles":{"remote":{"baseUrl":"https://team.example/iac"}}}';
  fs.writeFileSync(file, before);
  for (const fn of [runInstall, runUpdate, runUninstall]) {
    const args = fn === runInstall ? ['--scope', 'project', '--harness', 'codex'] : [];
    const r = await run(ctx, fn, args, {
      interactive: fn !== runInstall, processEnv: { CHTHONIOS_MCP_CONFIG: file },
      prompts: { confirm: async () => true, kit: () => assert.fail('unexpected prompt') },
    });
    assert.equal(r.code, 0, r.err);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
  }
});
