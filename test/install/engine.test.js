import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  planInstall, planUpdate, planUninstall, apply, conflicts, manifestFrom, editFileAction, InstallError,
} from '../../src/install/engine.js';
import { skillTargets, manifestPath } from '../../src/install/paths.js';
import { editJsonc } from '../../src/install/edit.js';
import { hashDir } from '../../src/install/manifest.js';
import { SKILLS, PREFIX } from '../../src/install/skills.js';

const KEY = 'chthonios-context';

function makeEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chth-ctx-engine-'));
  const home = path.join(root, 'home');
  const cwd = path.join(root, 'project');
  fs.mkdirSync(home);
  fs.mkdirSync(cwd);
  return { root, env: { home, cwd, xdgConfig: path.join(home, '.config'), codexHome: path.join(home, '.codex') } };
}

// A fake Claude adapter: edits <cwd>/.mcp.json, then optionally runs a step that fails.
function fakeClaude({ fail = false } = {}) {
  return {
    id: 'claude',
    detect: () => true,
    mcpActions(scope, env, server) {
      const file = path.join(env.cwd, '.mcp.json');
      const actions = [editFileAction({
        describe: `${server ? 'add' : 'remove'} ${KEY} in .mcp.json`,
        file,
        edit: () => editJsonc(file, ['mcpServers', KEY], server ?? undefined),
        entry: server ? { type: 'mcp-entry', harness: 'claude', file: '.mcp.json', key: KEY } : undefined,
        target: `.mcp.json#${KEY}`,
        exists: () => fs.existsSync(file) && KEY in (JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers ?? {}),
      })];
      if (fail) {
        actions.push({ kind: 'run', describe: 'claude mcp add', do: async () => { throw new Error('boom'); } });
      }
      return actions;
    },
    inspect: () => ({ ours: [], foreign: [] }),
  };
}

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    out.push(p);
    if (e.isDirectory()) out.push(...walk(p));
  }
  return out;
}

const skillDirs = SKILLS.map((s) => PREFIX + s);

test('skillTargets overlap', () => {
  const { env } = makeEnv();
  assert.deepEqual(skillTargets(['claude', 'opencode'], 'project', env), [{ dir: '.claude/skills', harnesses: ['claude', 'opencode'] }]);
  assert.deepEqual(skillTargets(['codex', 'opencode'], 'project', env), [{ dir: '.agents/skills', harnesses: ['codex', 'opencode'] }]);
  assert.deepEqual(skillTargets(['opencode'], 'project', env), [{ dir: '.opencode/skills', harnesses: ['opencode'] }]);
  assert.deepEqual(skillTargets(['opencode', 'codex', 'claude'], 'project', env), [
    { dir: '.claude/skills', harnesses: ['claude', 'opencode'] },
    { dir: '.agents/skills', harnesses: ['codex'] },
  ]);
  // global: relative to home; OpenCode alone uses ${xdgConfig}/opencode/skills
  assert.deepEqual(skillTargets(['opencode'], 'global', env), [{ dir: '.config/opencode/skills', harnesses: ['opencode'] }]);
  assert.deepEqual(skillTargets(['claude'], 'global', env), [{ dir: '.claude/skills', harnesses: ['claude'] }]);
  assert.throws(() => skillTargets(['vim'], 'project', env), /unknown harness/);
});

test('manifestPath per scope', () => {
  const { env } = makeEnv();
  assert.equal(manifestPath('project', env), path.join(env.cwd, '.chthonios-context.json'));
  assert.equal(manifestPath('global', env), path.join(env.xdgConfig, 'chthonios-context', 'manifest.json'));
});

test('install writes skills and the MCP entry; manifestFrom records them', async () => {
  const { env, root } = makeEnv();
  const adapters = { claude: fakeClaude() };
  const actions = planInstall({ harnesses: ['claude'], scope: 'project', env, version: '1.2.3', profile: 'dev', manifest: null, adapters });
  assert.deepEqual(conflicts(actions, null), []);
  await apply(actions);
  for (const d of skillDirs) {
    const skill = fs.readFileSync(path.join(env.cwd, '.claude/skills', d, 'SKILL.md'), 'utf8');
    assert.match(skill, new RegExp(`name: ${d}`));
  }
  const mcp = JSON.parse(fs.readFileSync(path.join(env.cwd, '.mcp.json'), 'utf8'));
  assert.deepEqual(mcp.mcpServers[KEY], { command: 'npx', args: ['-y', '@chthonios/context-agents@1.2.3', 'mcp', '--profile', 'dev'] });
  const m = manifestFrom({ version: '1.2.3', scope: 'project', harnesses: ['claude'], profile: 'dev', actions });
  assert.equal(m.version, '1.2.3');
  assert.equal(m.profile, 'dev');
  assert.deepEqual(m.entries.map((e) => e.path ?? e.file), [...skillDirs.map((d) => `.claude/skills/${d}`), '.mcp.json']);
  for (const e of m.entries.filter((x) => x.type === 'skill-dir')) {
    assert.deepEqual(e.harnesses, ['claude']);
    assert.equal(e.hash, hashDir(path.join(env.cwd, e.path)));
  }
  assert.ok(!walk(root).some((p) => p.endsWith('.chth-ctx.bak')));
});

test('rollback restores everything on failure', async () => {
  const { env, root } = makeEnv();
  const mcpFile = path.join(env.cwd, '.mcp.json');
  const original = '{\n  // mine\n  "mcpServers": {\n    "other": { "command": "x" },\n  },\n}\n';
  fs.writeFileSync(mcpFile, original);
  const actions = planInstall({ harnesses: ['claude'], scope: 'project', env, version: '1.2.3', manifest: null, adapters: { claude: fakeClaude({ fail: true }) } });
  await assert.rejects(apply(actions), (err) => {
    assert.ok(err instanceof InstallError);
    assert.equal(err.step, 'claude mcp add');
    assert.equal(err.cause.message, 'boom');
    return true;
  });
  for (const d of skillDirs) assert.ok(!fs.existsSync(path.join(env.cwd, '.claude/skills', d)));
  assert.ok(!fs.existsSync(path.join(env.cwd, '.claude')), 'directories the run created are removed');
  assert.equal(fs.readFileSync(mcpFile, 'utf8'), original);
  assert.deepEqual(walk(root).filter((p) => p.includes('.chth-ctx.bak')), []);
});

test('rollback restores a skill folder that existed before the run', async () => {
  const { env, root } = makeEnv();
  const dir = path.join(env.cwd, '.claude/skills/chth-ctx-graph-view');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), 'theirs\n');
  const actions = planInstall({ harnesses: ['claude'], scope: 'project', env, version: '1.2.3', manifest: null, adapters: { claude: fakeClaude({ fail: true }) } });
  await assert.rejects(apply(actions), InstallError);
  assert.deepEqual(fs.readdirSync(dir), ['SKILL.md']);
  assert.equal(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'), 'theirs\n');
  assert.ok(!fs.existsSync(path.join(env.cwd, '.mcp.json')));
  assert.deepEqual(walk(root).filter((p) => p.includes('.chth-ctx.bak')), []);
});

async function installed() {
  const { env, root } = makeEnv();
  const adapters = { claude: fakeClaude() };
  const actions = planInstall({ harnesses: ['claude'], scope: 'project', env, version: '1.2.3', manifest: null, adapters });
  await apply(actions);
  const manifest = manifestFrom({ version: '1.2.3', scope: 'project', harnesses: ['claude'], actions });
  return { env, root, adapters, manifest };
}

test('modified skill kept under --yes', async () => {
  const { env, root, adapters, manifest } = await installed();
  const modified = path.join(env.cwd, '.claude/skills/chth-ctx-graph-view/SKILL.md');
  fs.appendFileSync(modified, '\nmy notes\n');
  const { actions, kept } = await planUninstall({ manifest, env, yes: true, adapters });
  assert.deepEqual(kept, ['.claude/skills/chth-ctx-graph-view']);
  await apply(actions);
  assert.ok(fs.existsSync(modified));
  assert.ok(!fs.existsSync(path.join(env.cwd, '.claude/skills/chth-ctx-neo4j-export')));
  assert.ok(!fs.existsSync(path.join(env.cwd, '.claude/skills/chth-ctx-corpus-to-statements')));
  const mcp = JSON.parse(fs.readFileSync(path.join(env.cwd, '.mcp.json'), 'utf8'));
  assert.ok(!(KEY in mcp.mcpServers));
  assert.deepEqual(walk(root).filter((p) => p.includes('.chth-ctx.bak')), []);
});

test('uninstall without --yes asks about a modified folder', async () => {
  const { env, adapters, manifest } = await installed();
  fs.appendFileSync(path.join(env.cwd, '.claude/skills/chth-ctx-graph-view/SKILL.md'), 'x');
  const asked = [];
  const no = await planUninstall({ manifest, env, yes: false, confirm: async (p) => { asked.push(p); return false; }, adapters });
  assert.deepEqual(asked, ['.claude/skills/chth-ctx-graph-view']);
  assert.deepEqual(no.kept, ['.claude/skills/chth-ctx-graph-view']);
  const yes = await planUninstall({ manifest, env, yes: false, confirm: async () => true, adapters });
  assert.deepEqual(yes.kept, []);
  await apply(yes.actions);
  assert.ok(!fs.existsSync(path.join(env.cwd, '.claude/skills/chth-ctx-graph-view')));
});

test('conflicts reported', () => {
  const { env } = makeEnv();
  fs.mkdirSync(path.join(env.cwd, '.claude/skills/chth-ctx-graph-view'), { recursive: true });
  const adapters = { claude: fakeClaude() };
  const actions = planInstall({ harnesses: ['claude'], scope: 'project', env, version: '1.2.3', manifest: null, adapters });
  assert.deepEqual(conflicts(actions, null), ['.claude/skills/chth-ctx-graph-view']);
  fs.writeFileSync(path.join(env.cwd, '.mcp.json'), JSON.stringify({ mcpServers: { [KEY]: {} } }));
  assert.deepEqual(conflicts(actions, null), ['.claude/skills/chth-ctx-graph-view', `.mcp.json#${KEY}`]);
  const manifest = manifestFrom({ version: '1.2.3', scope: 'project', harnesses: ['claude'], actions });
  assert.deepEqual(conflicts(actions, manifest), []);
});

test('update re-plans at the running version and removes entries no longer planned', async () => {
  const { env, adapters, manifest } = await installed();
  const stale = path.join(env.cwd, '.agents/skills/chth-ctx-graph-view');
  fs.mkdirSync(stale, { recursive: true });
  fs.writeFileSync(path.join(stale, 'SKILL.md'), 'old\n');
  manifest.entries.push({ type: 'skill-dir', path: '.agents/skills/chth-ctx-graph-view', harnesses: ['codex'], hash: hashDir(stale) });
  const actions = planUpdate({ manifest, env, version: '2.0.0', adapters });
  await apply(actions);
  assert.ok(!fs.existsSync(stale));
  const skill = fs.readFileSync(path.join(env.cwd, '.claude/skills/chth-ctx-graph-view/SKILL.md'), 'utf8');
  assert.match(skill, /@chthonios\/context-agents@2\.0\.0/);
  const mcp = JSON.parse(fs.readFileSync(path.join(env.cwd, '.mcp.json'), 'utf8'));
  assert.equal(mcp.mcpServers[KEY].args[1], '@chthonios/context-agents@2.0.0');
  const next = manifestFrom({ version: '2.0.0', scope: manifest.scope, harnesses: manifest.harnesses, actions });
  assert.ok(!next.entries.some((e) => e.path?.startsWith('.agents')));
});

test('editJsonc preserves comments', () => {
  const { root } = makeEnv();
  const file = path.join(root, 'opencode.jsonc');
  const original = '{\n  // my servers\n  "mcp": {\n    "other": { "command": "x", }, /* keep */\n  },\n  "theme": "dark", // trailing\n}\n';
  fs.writeFileSync(file, original);
  const added = editJsonc(file, ['mcp', KEY], { type: 'local', command: ['npx', '-y', 'pkg', 'mcp'] });
  assert.equal(added.before, original);
  assert.equal(fs.readFileSync(file, 'utf8'), added.after);
  assert.ok(added.after.includes('\n    "other": { "command": "x", },\n'), 'neighbours are not reformatted');
  assert.match(added.after, /\n {4}"chthonios-context": \{\n {6}"type": "local",/);
  editJsonc(file, ['mcp', KEY], undefined);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
});

test('editJsonc keeps the file indentation, creates a missing file, rejects broken JSON', () => {
  const { root } = makeEnv();
  const four = path.join(root, 'four.json');
  fs.writeFileSync(four, '{\n    "mcpServers": {\n        "a": {}\n    }\n}\n');
  editJsonc(four, ['mcpServers', KEY], { command: 'npx' });
  assert.match(fs.readFileSync(four, 'utf8'), /\n {8}"chthonios-context": \{\n {12}"command": "npx"\n {8}\}/);
  const missing = path.join(root, 'sub', 'new.json');
  const r = editJsonc(missing, ['mcpServers', KEY], { command: 'npx' });
  assert.equal(r.before, null);
  assert.deepEqual(JSON.parse(fs.readFileSync(missing, 'utf8')), { mcpServers: { [KEY]: { command: 'npx' } } });
  assert.ok(r.after.endsWith('}\n'));
  const broken = path.join(root, 'broken.json');
  fs.writeFileSync(broken, '{ "a": ');
  assert.throws(() => editJsonc(broken, ['a'], 1), /broken\.json/);
  assert.equal(fs.readFileSync(broken, 'utf8'), '{ "a": ');
});
