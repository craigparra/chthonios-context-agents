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
import jsonc from 'jsonc-parser';

const jsoncParse = (t) => jsonc.parse(t, [], { allowTrailingComma: true });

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
function fakeClaude({ fail = false, ...extra } = {}) {
  return {
    id: 'claude',
    detect: () => true,
    mcpActions(scope, env, server, entry) {
      const file = path.join(env.cwd, '.mcp.json');
      const actions = [editFileAction({
        root: env.cwd,
        cleanup: server ? undefined : entry?.created,
        jsonPath: ['mcpServers', KEY],
        describe: `${server ? 'add' : 'remove'} ${KEY} in .mcp.json`,
        file,
        edit: () => editJsonc(file, ['mcpServers', KEY], server ?? undefined),
        entry: server ? { type: 'mcp-entry', harness: 'claude', file: '.mcp.json', key: KEY } : undefined,
        target: `.mcp.json#${KEY}`,
        exists: () => fs.existsSync(file) && KEY in (JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers ?? {}),
        ...extra,
      })];
      if (fail) {
        actions.push({ kind: 'run', describe: 'claude mcp add', do: async () => { throw new Error('boom'); } });
      }
      return actions;
    },
    inspect: () => ({ ours: [], foreign: [] }),
  };
}

// A fake OpenCode adapter: <cwd>/opencode.json, our server at mcp.servers.<key>, and a $schema it owns.
function fakeOpencode() {
  const jsonPath = ['mcp', 'servers', KEY];
  return {
    id: 'opencode',
    detect: () => true,
    mcpActions(scope, env, server, entry) {
      const file = path.join(env.cwd, 'opencode.json');
      return [editFileAction({
        describe: `${server ? 'add' : 'remove'} ${KEY} in opencode.json`,
        file,
        root: env.cwd,
        jsonPath,
        cleanup: server ? undefined : entry?.created,
        ownKeys: ['$schema'],
        edit: () => {
          if (server && !fs.existsSync(file)) editJsonc(file, ['$schema'], 'https://example.invalid/config.json');
          return editJsonc(file, jsonPath, server ?? undefined);
        },
        entry: server ? { type: 'mcp-entry', harness: 'opencode', file: 'opencode.json', key: KEY } : undefined,
      })];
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

const skillDirs = ['chth-ctx-skills'];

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

test('manifestFrom records the installed bootstrap, MCP entry and hook assets', async () => {
  const { env, root } = makeEnv();
  const adapters = { claude: fakeClaude() };
  const { actions } = await planInstall({ harnesses: ['claude'], scope: 'project', env, version: '1.2.3', profile: 'dev', manifest: null, adapters });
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
  assert.deepEqual(m.entries.map((e) => e.path ?? e.file), [...skillDirs.map((d) => `.claude/skills/${d}`), '.mcp.json', '.claude/hooks/chth-ctx.cjs', '.claude/settings.json']);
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
  const { actions } = await planInstall({ harnesses: ['claude'], scope: 'project', env, version: '1.2.3', manifest: null, adapters: { claude: fakeClaude({ fail: true }) } });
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
  const dir = path.join(env.cwd, '.claude/skills/chth-ctx-skills');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), 'theirs\n');
  const { actions } = await planInstall({ harnesses: ['claude'], scope: 'project', env, version: '1.2.3', manifest: null, adapters: { claude: fakeClaude({ fail: true }) } });
  await assert.rejects(apply(actions), InstallError);
  assert.deepEqual(fs.readdirSync(dir), ['SKILL.md']);
  assert.equal(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'), 'theirs\n');
  assert.ok(!fs.existsSync(path.join(env.cwd, '.mcp.json')));
  assert.deepEqual(walk(root).filter((p) => p.includes('.chth-ctx.bak')), []);
});

async function installed() {
  const { env, root } = makeEnv();
  const adapters = { claude: fakeClaude() };
  const { actions } = await planInstall({ harnesses: ['claude'], scope: 'project', env, version: '1.2.3', manifest: null, adapters });
  await apply(actions);
  const manifest = manifestFrom({ version: '1.2.3', scope: 'project', harnesses: ['claude'], actions });
  return { env, root, adapters, manifest };
}

test('modified skill kept under --yes', async () => {
  const { env, root, adapters, manifest } = await installed();
  const modified = path.join(env.cwd, '.claude/skills/chth-ctx-skills/SKILL.md');
  fs.appendFileSync(modified, '\nmy notes\n');
  const { actions, kept } = await planUninstall({ manifest, env, yes: true, adapters });
  assert.deepEqual(kept, ['.claude/skills/chth-ctx-skills']);
  await apply(actions);
  assert.ok(fs.existsSync(modified));
  assert.ok(!fs.existsSync(path.join(env.cwd, '.mcp.json')), 'the install created it and nothing else is in it');
  assert.deepEqual(walk(root).filter((p) => p.includes('.chth-ctx.bak')), []);
});

test('uninstall without --yes asks about a modified folder', async () => {
  const { env, adapters, manifest } = await installed();
  fs.appendFileSync(path.join(env.cwd, '.claude/skills/chth-ctx-skills/SKILL.md'), 'x');
  const asked = [];
  const no = await planUninstall({ manifest, env, yes: false, confirm: async (p) => { asked.push(p); return false; }, adapters });
  assert.deepEqual(asked, ['.claude/skills/chth-ctx-skills']);
  assert.deepEqual(no.kept, ['.claude/skills/chth-ctx-skills']);
  const yes = await planUninstall({ manifest, env, yes: false, confirm: async () => true, adapters });
  assert.deepEqual(yes.kept, []);
  await apply(yes.actions);
  assert.ok(!fs.existsSync(path.join(env.cwd, '.claude/skills/chth-ctx-skills')));
});

test('conflicts reported', async () => {
  const { env } = makeEnv();
  fs.mkdirSync(path.join(env.cwd, '.claude/skills/chth-ctx-skills'), { recursive: true });
  const adapters = { claude: fakeClaude() };
  const { actions } = await planInstall({ harnesses: ['claude'], scope: 'project', env, version: '1.2.3', manifest: null, adapters });
  assert.deepEqual(conflicts(actions, null), ['.claude/skills/chth-ctx-skills']);
  fs.writeFileSync(path.join(env.cwd, '.mcp.json'), JSON.stringify({ mcpServers: { [KEY]: {} } }));
  assert.deepEqual(conflicts(actions, null), ['.claude/skills/chth-ctx-skills', `.mcp.json#${KEY}`]);
  const manifest = manifestFrom({ version: '1.2.3', scope: 'project', harnesses: ['claude'], actions });
  assert.deepEqual(conflicts(actions, manifest), []);
});

test('update re-plans at the running version and removes entries no longer planned', async () => {
  const { env, adapters, manifest } = await installed();
  const stale = path.join(env.cwd, '.agents/skills/chth-ctx-ingest-api');
  fs.mkdirSync(stale, { recursive: true });
  fs.writeFileSync(path.join(stale, 'SKILL.md'), 'old\n');
  manifest.entries.push({ type: 'skill-dir', path: '.agents/skills/chth-ctx-ingest-api', harnesses: ['codex'], hash: hashDir(stale) });
  const { actions } = await planUpdate({ manifest, env, version: '2.0.0', adapters });
  await apply(actions);
  assert.ok(!fs.existsSync(stale));
  const skill = fs.readFileSync(path.join(env.cwd, '.claude/skills/chth-ctx-skills/SKILL.md'), 'utf8');
  assert.match(skill, /@chthonios\/context-agents@2\.0\.0/);
  const mcp = JSON.parse(fs.readFileSync(path.join(env.cwd, '.mcp.json'), 'utf8'));
  assert.equal(mcp.mcpServers[KEY].args[1], '@chthonios/context-agents@2.0.0');
  const next = manifestFrom({ version: '2.0.0', scope: manifest.scope, harnesses: manifest.harnesses, actions });
  assert.ok(!next.entries.some((e) => e.path?.startsWith('.agents')));
});

test('a failure after removing legacy skills rolls the migration back', async () => {
  const { env, adapters, manifest } = await installed();
  const entry = manifest.entries.find((e) => e.type === 'skill-dir');
  const original = path.join(env.cwd, entry.path);
  entry.path = '.claude/skills/chth-ctx-research';
  fs.renameSync(original, path.join(env.cwd, entry.path));
  const before = snapshot(env.cwd);
  const { actions } = await planUpdate({ manifest, env, version: '2.0.0', adapters });
  assert.deepEqual(conflicts(actions, manifest), []);
  actions.push({ describe: 'late failure', do() { throw new Error('boom'); } });
  await assert.rejects(apply(actions), /late failure/);
  assert.deepEqual(snapshot(env.cwd), before);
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

// --- fix round 1 ---

function snapshot(dir) {
  return walk(dir).sort().map((p) => {
    const st = fs.statSync(p);
    return [path.relative(dir, p), st.isDirectory() ? 'dir' : fs.readFileSync(p, 'utf8')];
  });
}

async function installInto(env, adapters = { claude: fakeClaude() }) {
  const { actions } = await planInstall({ harnesses: ['claude'], scope: 'project', env, version: '1.2.3', manifest: null, adapters });
  await apply(actions);
  return manifestFrom({ version: '1.2.3', scope: 'project', harnesses: ['claude'], actions });
}

test('install then uninstall into an empty project leaves it exactly as it was', async () => {
  const { env, root } = makeEnv();
  const adapters = { claude: fakeClaude() };
  const manifest = await installInto(env, adapters);
  assert.deepEqual(manifest.entries.find((e) => e.type === 'mcp-entry').created, { file: true, objects: [['mcpServers']] });
  assert.deepEqual(manifest.entries.find((e) => e.created?.dirs)?.created.dirs, ['.claude/skills', '.claude']);
  const { actions, kept } = await planUninstall({ manifest, env, yes: true, adapters });
  assert.deepEqual(kept, []);
  const { warnings } = await apply(actions);
  assert.deepEqual(warnings, []);
  assert.deepEqual(snapshot(env.cwd), []);
  assert.deepEqual(walk(root).filter((p) => p.includes('.chth-ctx.bak')), []);
});

test('uninstall leaves a pre-existing .mcp.json and .claude/ byte-identical', async () => {
  const { env } = makeEnv();
  const adapters = { claude: fakeClaude() };
  fs.writeFileSync(path.join(env.cwd, '.mcp.json'), '{\n  // theirs\n  "mcpServers": {\n    "other": { "command": "x" }\n  }\n}\n');
  fs.mkdirSync(path.join(env.cwd, '.claude'));
  fs.writeFileSync(path.join(env.cwd, '.claude', 'settings.json'), '{}\n');
  const before = snapshot(env.cwd);
  const manifest = await installInto(env, adapters);
  const { actions } = await planUninstall({ manifest, env, yes: true, adapters });
  await apply(actions);
  assert.deepEqual(snapshot(env.cwd), before);
});

test('a created file keeps living when someone else added to it', async () => {
  const { env } = makeEnv();
  const adapters = { claude: fakeClaude() };
  const manifest = await installInto(env, adapters);
  editJsonc(path.join(env.cwd, '.mcp.json'), ['mcpServers', 'theirs'], { command: 'y' });
  const { actions } = await planUninstall({ manifest, env, yes: true, adapters });
  await apply(actions);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(env.cwd, '.mcp.json'), 'utf8')), { mcpServers: { theirs: { command: 'y' } } });
});

test('a created file holding only keys recorded as ours is deleted', async () => {
  const { env } = makeEnv();
  const adapters = { opencode: fakeOpencode() };
  const { actions } = await planInstall({ harnesses: ['opencode'], scope: 'project', env, version: '1.2.3', manifest: null, adapters });
  await apply(actions);
  const manifest = manifestFrom({ version: '1.2.3', scope: 'project', harnesses: ['opencode'], actions });
  const created = manifest.entries.find((x) => x.type === 'mcp-entry').created;
  assert.deepEqual(created, { file: true, objects: [['mcp'], ['mcp', 'servers']], keys: ['$schema'] });
  const un = await planUninstall({ manifest, env, yes: true, adapters });
  await apply(un.actions);
  assert.deepEqual(snapshot(env.cwd), []);
});

test('reinstall keeps what the first install created', async () => {
  const { env } = makeEnv();
  const adapters = { claude: fakeClaude() };
  const first = await installInto(env, adapters);
  const { actions } = await planUpdate({ manifest: first, env, version: '2.0.0', adapters });
  await apply(actions);
  const second = manifestFrom({ version: '2.0.0', scope: 'project', harnesses: ['claude'], actions });
  assert.deepEqual(second.entries.map((e) => e.created), first.entries.map((e) => e.created));
  const un = await planUninstall({ manifest: second, env, yes: true, adapters });
  await apply(un.actions);
  assert.deepEqual(snapshot(env.cwd), []);
});

test('manifest entries outside the known targets are rejected and nothing changes', async () => {
  const { env, root } = makeEnv();
  const adapters = { claude: fakeClaude() };
  const manifest = await installInto(env, adapters);
  const victim = path.join(root, 'victim');
  fs.mkdirSync(victim);
  fs.writeFileSync(path.join(victim, 'keep.txt'), 'mine\n');
  const outside = path.join(env.cwd, 'docs', 'chth-ctx-ingest-api');
  fs.mkdirSync(outside, { recursive: true });
  const before = snapshot(root);
  const bad = [
    { type: 'skill-dir', path: '../victim', harnesses: ['claude'], hash: hashDir(victim) },
    { type: 'skill-dir', path: victim, harnesses: ['claude'], hash: hashDir(victim) },
    { type: 'skill-dir', path: '.claude/skills/chth-ctx-unknown', harnesses: ['claude'], hash: 'x' },
    { type: 'skill-dir', path: '.claude/skills/ingest-api', harnesses: ['claude'], hash: 'x' },
    { type: 'skill-dir', path: '.claude/skills/../../../victim', harnesses: ['claude'], hash: 'x' },
    { type: 'skill-dir', path: 'docs/chth-ctx-ingest-api', harnesses: ['claude'], hash: hashDir(outside) },
    { type: 'skill-dir', path: '.claude/skills/chth-ctx-skills', harnesses: ['claude'], hash: 'x', created: { dirs: ['..'] } },
    { type: 'mcp-entry', harness: 'claude', file: '../victim/keep.txt', key: KEY },
    { type: 'mcp-entry', harness: 'claude', file: '.mcp.json', key: 'other' },
    { type: 'mcp-entry', harness: 'claude', via: 'cli', key: KEY },
    { type: 'mcp-entry', harness: 'claude', file: '.mcp.json', key: KEY, created: { dirs: ['..'] } },
  ];
  for (const entry of bad) {
    const m = { ...manifest, entries: [...manifest.entries, entry] };
    const where = new RegExp(`invalid manifest entry .*${JSON.stringify(entry.path ?? entry.file ?? entry.via).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}`);
    await assert.rejects(planUpdate({ manifest: m, env, version: '2.0.0', adapters, yes: true }), where);
    await assert.rejects(planUninstall({ manifest: m, env, yes: true, adapters }), where);
    await assert.rejects(planInstall({ harnesses: ['claude'], scope: 'project', env, version: '2.0.0', manifest: m, adapters, yes: true }), where);
  }
  assert.deepEqual(snapshot(root), before);
});

test('a modified skill folder in a dropped target is kept under --yes', async () => {
  const { env } = makeEnv();
  const adapters = { claude: fakeClaude() };
  const manifest = await installInto(env, adapters);
  const stale = path.join(env.cwd, '.agents/skills/chth-ctx-ingest-api');
  fs.mkdirSync(stale, { recursive: true });
  fs.writeFileSync(path.join(stale, 'SKILL.md'), 'old\n');
  manifest.entries.push({ type: 'skill-dir', path: '.agents/skills/chth-ctx-ingest-api', harnesses: ['codex'], hash: hashDir(stale), created: { dirs: ['.agents/skills', '.agents'] } });
  fs.appendFileSync(path.join(stale, 'SKILL.md'), 'my edit\n');
  const { actions, kept } = await planUpdate({ manifest, env, version: '2.0.0', adapters, yes: true });
  assert.deepEqual(kept, ['.agents/skills/chth-ctx-ingest-api']);
  await apply(actions);
  assert.equal(fs.readFileSync(path.join(stale, 'SKILL.md'), 'utf8'), 'old\nmy edit\n');
  const asked = [];
  const updated = manifestFrom({ version: '2.0.0', scope: 'project', harnesses: ['claude'], actions });
  updated.entries.push(manifest.entries.at(-1));
  const r = await planInstall({ harnesses: ['claude'], scope: 'project', env, version: '2.0.0', manifest: updated, adapters, confirm: async (p) => { asked.push(p); return true; } });
  assert.deepEqual([asked, r.kept], [['.agents/skills/chth-ctx-ingest-api'], []]);
  await apply(r.actions);
  assert.ok(!fs.existsSync(path.join(env.cwd, '.agents')), 'the dropped target and the folders it created are gone');
});

test('apply reports a failed commit as a warning', async () => {
  const actions = [
    { kind: 'run', describe: 'one', do: async () => ({ commit: () => { throw new Error('cannot delete .bak'); } }) },
    { kind: 'run', describe: 'two', do: async () => () => {} },
  ];
  assert.deepEqual(await apply(actions), { warnings: ['one: cannot delete .bak'] });
});

test('a failing mkdir in a later action restores the earlier edit and leaves no backup', async () => {
  const { env, root } = makeEnv();
  // The second action's parent folder is a file, so its mkdir fails; the first action is restored.
  const mcpFile = path.join(env.cwd, '.mcp.json');
  const original = '{ "mcpServers": { "a": {} } }\n';
  fs.writeFileSync(mcpFile, original);
  const blocked = path.join(env.cwd, 'blocked');
  fs.writeFileSync(blocked, 'a file, not a folder\n');
  const actions = [
    editFileAction({ describe: 'edit .mcp.json', file: mcpFile, edit: () => editJsonc(mcpFile, ['mcpServers', KEY], { command: 'npx' }) }),
    editFileAction({ describe: 'edit blocked/x.json', file: path.join(blocked, 'x.json'), edit: () => {} }),
  ];
  await assert.rejects(apply(actions), (err) => err instanceof InstallError && err.step === 'edit blocked/x.json');
  assert.equal(fs.readFileSync(mcpFile, 'utf8'), original);
  assert.deepEqual(walk(root).filter((p) => p.includes('.chth-ctx.bak')), []);
});

test('conflicts are hidden only by a manifest of the same scope', async () => {
  const { env } = makeEnv();
  const adapters = { claude: fakeClaude() };
  const manifest = await installInto(env, adapters);
  const { actions } = await planInstall({ harnesses: ['claude'], scope: 'project', env, version: '1.2.3', manifest, adapters });
  assert.deepEqual(conflicts(actions, manifest), []);
  assert.equal(conflicts(actions, { ...manifest, scope: 'global' }).length, 2);
});

// --- fix round 2 ---

async function withTheirMcp() {
  const { env, root } = makeEnv();
  const adapters = { claude: fakeClaude() };
  const file = path.join(env.cwd, '.mcp.json');
  const theirs = '{\n  "mcpServers": {\n    "other": { "command": "x" }\n  },\n  "keepme": {}\n}\n';
  fs.writeFileSync(file, theirs);
  const manifest = await installInto(env, adapters);
  return { env, root, adapters, file, theirs, manifest };
}

for (const [name, created] of [
  ['created.keys naming the user\'s mcpServers', { file: true, keys: ['mcpServers'] }],
  ['created.objects naming the user\'s keepme', { objects: [['keepme']] }],
  ['created.keys $schema for Claude', { keys: ['$schema'] }],
  ['created.objects naming our own entry', { objects: [['mcpServers', KEY]] }],
]) {
  test(`a manifest with ${name} is rejected and the user's file is untouched`, async () => {
    const { env, root, adapters, file, theirs, manifest } = await withTheirMcp();
    const entry = manifest.entries.find((e) => e.type === 'mcp-entry');
    entry.created = created;
    const before = snapshot(root);
    await assert.rejects(planUninstall({ manifest, env, yes: true, adapters }), /invalid manifest entry .*\.mcp\.json.*created\.(keys|objects)/);
    await assert.rejects(planUpdate({ manifest, env, version: '2.0.0', adapters, yes: true }), /invalid manifest entry/);
    assert.deepEqual(snapshot(root), before);
    // and a plain uninstall gives the user's file back byte for byte
    delete entry.created;
    const un = await planUninstall({ manifest, env, yes: true, adapters });
    await apply(un.actions);
    assert.equal(fs.readFileSync(file, 'utf8'), theirs);
  });
}

for (const [where, addComment] of [
  ['at the top of the file', (t) => `// my note\n${t}`],
  ['inside mcpServers', (t) => t.replace('"mcpServers": {', '"mcpServers": {\n    // my note')],
  ['after our entry inside mcpServers', (t) => t.replace(/\n  \}\n\}\n$/, '\n    // my note\n  }\n}\n')],
]) {
  test(`a created file with a comment ${where} is kept, comment and all`, async () => {
    const { env } = makeEnv();
    const adapters = { claude: fakeClaude() };
    const manifest = await installInto(env, adapters);
    const file = path.join(env.cwd, '.mcp.json');
    const edited = addComment(fs.readFileSync(file, 'utf8'));
    assert.ok(edited.includes('// my note'));
    fs.writeFileSync(file, edited);
    const un = await planUninstall({ manifest, env, yes: true, adapters });
    await apply(un.actions);
    const after = fs.readFileSync(file, 'utf8');
    assert.ok(after.includes('// my note'), after);
    assert.ok(!after.includes(KEY), after);
    assert.ok(!fs.existsSync(path.join(env.cwd, '.claude')));
  });
}

test('editJsonc removal keeps a comment before the only property', () => {
  const { root } = makeEnv();
  const file = path.join(root, 'c.json');
  fs.writeFileSync(file, `{\n  "mcpServers": {\n    // my note\n    "${KEY}": {\n      "command": "npx"\n    }\n  }\n}\n`);
  editJsonc(file, ['mcpServers', KEY], undefined);
  assert.equal(fs.readFileSync(file, 'utf8'), '{\n  "mcpServers": {\n    // my note\n  }\n}\n');
  fs.writeFileSync(file, `{ "a": { // c\n "${KEY}": 1 } }`);
  editJsonc(file, ['a', KEY], undefined);
  assert.deepEqual(jsoncParse(fs.readFileSync(file, 'utf8')), { a: {} });
  assert.match(fs.readFileSync(file, 'utf8'), /\/\/ c\n/);
});

test('editJsonc: removing the only property of an object with a trailing comma stays valid', () => {
  const { root } = makeEnv();
  const file = path.join(root, 'tc.json');
  fs.writeFileSync(file, '{"mcpServers":{"chthonios-context":1,}}');
  const r = editJsonc(file, ['mcpServers', KEY], undefined);
  assert.equal(r.after, '{"mcpServers":{}}');
  assert.equal(fs.readFileSync(file, 'utf8'), '{"mcpServers":{}}');
  const withComment = path.join(root, 'tc2.jsonc');
  fs.writeFileSync(withComment, '{"mcpServers":{ /* keep */ "chthonios-context":1,}}');
  const r2 = editJsonc(withComment, ['mcpServers', KEY], undefined);
  assert.ok(r2.after.includes('/* keep */'));
  assert.deepEqual(jsoncParse(r2.after), { mcpServers: {} });
});

test('an edit after migration planning or during approval survives and rolls back the update', async () => {
  for (const duringApproval of [false, true]) {
    const { env, adapters, manifest } = await installed();
    const entry = manifest.entries.find((e) => e.type === 'skill-dir');
    const original = path.join(env.cwd, entry.path);
    entry.path = '.claude/skills/chth-ctx-research';
    fs.renameSync(original, path.join(env.cwd, entry.path));
    const file = path.join(env.cwd, entry.path, 'SKILL.md');
    if (duringApproval) fs.appendFileSync(file, 'earlier edit');
    const confirm = async () => {
      fs.appendFileSync(file, 'during approval');
      return true;
    };
    const { actions } = await planUpdate({ manifest, env, version: '2.0.0', adapters, confirm });
    if (!duringApproval) fs.appendFileSync(file, 'after planning');
    const before = snapshot(env.cwd);
    await assert.rejects(apply(actions), /chth-ctx-research.*changed/);
    assert.deepEqual(snapshot(env.cwd), before);
  }
});
