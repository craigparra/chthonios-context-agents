import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { ADAPTERS, runInstall, runUpdate, runStatus, runUninstall } from '../../src/install/commands.js';
import { apply, planInstall, planUninstall, validateManifest } from '../../src/install/engine.js';
import { HARNESSES, manifestPath } from '../../src/install/paths.js';
import { readManifest, writeManifest } from '../../src/install/manifest.js';
import { EVENTS } from '../../src/kit/version.js';
import { VERSION } from '../../src/version.js';
import { fakeBin, withPath } from './fake-bin.js';

const read = file => fs.readFileSync(file, 'utf8');
const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
function snapshot(root) {
  return fs.readdirSync(root, { recursive: true }).sort().map(rel => {
    const file = path.join(root, rel);
    return [rel, fs.statSync(file).isDirectory() ? null : read(file)];
  });
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chth-install-'));
  const home = path.join(root, 'home');
  const cwd = path.join(root, "project's root");
  const env = { cwd, home, codexHome: path.join(home, 'custom codex'), xdgConfig: path.join(home, '.config') };
  for (const dir of [home, cwd]) fs.mkdirSync(dir);
  const bins = HARNESSES.map(h => fakeBin(h, { stateful: h === 'claude' }).dir);
  t.after(() => {
    for (const dir of [...bins, root]) fs.rmSync(dir, { recursive: true, force: true });
  });
  const run = (fn, argv, prompts) => withPath([home, ...bins], async () => {
    let output = '';
    const print = s => { output += s; };
    const code = await fn(argv, { env, processEnv: {}, out: print, err: print, interactive: !!prompts, prompts });
    return { code, output };
  });
  const ok = async (...args) => {
    const { code, output } = await run(...args);
    assert.equal(code, 0, output);
    return output;
  };
  const install = (scope, names = HARNESSES.join(','), ...extra) =>
    ok(runInstall, ['--scope', scope, '--harness', names, ...extra]);
  const manifest = (scope = 'project') => readManifest(manifestPath(scope, env));
  return { root, home, cwd, env, run, ok, install, manifest };
}

const script = '.claude/hooks/chth-ctx.cjs';
const settings = '.claude/settings.json';
const plugin = '.opencode/plugins/chth-ctx.js';
const foreign = '{"hooks":[{"type":"command","command":"echo foreign"}]}';
const original = '{"permissions":{},"hooks":{"Stop":[' + foreign + ']}}\n';

for (const scope of ['project', 'global']) {
  test(scope + ' hook lifecycle, preserving foreign groups, shared directories and config', async t => {
    const { cwd, home, env, install, ok, run, manifest } = fixture(t);
    const root = scope === 'project' ? cwd : home;
    const file = path.join(root, settings);
    put(file, original);
    const before = snapshot(root);
    const args = ['--scope', scope];
    await install(scope, undefined, '--dry-run');
    const cancelled = await run(runInstall, [...args, '--harness', 'claude'], { confirm: () => false });
    assert.equal(cancelled.code, 1);
    assert.deepEqual(snapshot(root), before);
    await install(scope);
    const first = snapshot(root);
    assert.equal(manifest(scope).entries.filter(e => e.type === 'hook-file').length, 4);
    assert.equal(manifest(scope).entries.filter(e => e.type === 'hook-groups').length, 2);
    assert.match(await install(scope), /up to date/);
    assert.deepEqual(snapshot(root), first);
    await install(scope, undefined, '--profile', 'second');
    for (const event of EVENTS) {
      const groups = JSON.parse(read(file)).hooks[event];
      assert.equal(groups.length, event === 'Stop' ? 2 : 1);
      assert.match(groups.at(-1).hooks[0].command, /--profile second/);
    }
    assert.match(await ok(runStatus, []), /ok\s+.*hooks\/chth-ctx\.cjs/);
    await install(scope, 'opencode');
    assert.equal(read(file), original);
    assert.ok(!fs.existsSync(path.join(root, script)));
    assert.ok(fs.existsSync(path.join(scope === 'project' ? cwd : env.xdgConfig, scope === 'project' ? plugin : 'opencode/plugins/chth-ctx.js')));
    await ok(runUninstall, args);
    assert.deepEqual(snapshot(root), before);
  });
}

test('same-version pre-hooks manifest upgrades in place, restores missing groups and travels with a clone', async t => {
  const { env, cwd, root, install, ok, manifest } = fixture(t);
  await install('project');
  const old = manifest();
  for (const e of old.entries.filter(e => e.type.startsWith('hook-'))) fs.unlinkSync(path.join(cwd, e.file));
  for (const dir of ['.claude/hooks', '.codex/hooks', '.opencode/plugins', '.opencode/hooks', '.opencode']) {
    fs.rmdirSync(path.join(cwd, dir));
  }
  old.entries = old.entries.filter(e => !e.type.startsWith('hook-'));
  writeManifest(manifestPath('project', env), old);
  assert.doesNotMatch(await ok(runUpdate, []), /up to date/);
  const file = path.join(cwd, settings);
  const groups = JSON.parse(read(file));
  delete groups.hooks.Stop;
  put(file, JSON.stringify(groups));
  assert.match(await ok(runStatus, []), /modified\s+\.claude\/settings/);
  await ok(runUpdate, []);
  assert.equal(JSON.parse(read(file)).hooks.Stop.length, 1);
  env.cwd = path.join(root, 'clone');
  fs.cpSync(cwd, env.cwd, { recursive: true });
  assert.match(await ok(runInstall, []), /up to date/);
  await ok(runUninstall, []);
  assert.deepEqual(snapshot(env.cwd), []);
});

test('edited hook files survive updates, unattended removal and declined deletion with ownership intact', async t => {
  const { cwd, install, ok, run, manifest } = fixture(t);
  await install('project');
  for (const rel of [script, plugin]) put(path.join(cwd, rel), '// user');
  const before = snapshot(cwd);
  const update = await run(runUpdate, ['--yes']);
  assert.equal(update.code, 1);
  assert.ok(update.output.includes(script));
  assert.deepEqual(snapshot(cwd), before);
  assert.match(await ok(runStatus, []), /modified\s+\.claude\/hooks/);
  const result = await ok(runUninstall, ['--yes']);
  for (const rel of [script, plugin]) {
    assert.ok(result.includes(rel));
    assert.equal(read(path.join(cwd, rel)), '// user');
  }
  assert.ok(!fs.existsSync(path.join(cwd, settings)));
  assert.deepEqual(manifest().entries.map(e => e.file).sort(), [script, plugin]);
  await ok(runUninstall, [], { confirm: s => s.startsWith('Apply') });
  assert.equal(read(path.join(cwd, script)), '// user');
  await ok(runUninstall, [], { confirm: () => true });
  assert.deepEqual(snapshot(cwd), []);
});

test('unmanaged files, ambiguous registrations and tampered manifests fail before changes', async t => {
  const { cwd, env, run, install, manifest } = fixture(t);
  const file = path.join(cwd, script);
  put(file, 'mine');
  const args = ['--scope', 'project', '--harness', 'claude'];
  assert.equal((await run(runInstall, args)).code, 1);
  assert.equal(read(file), 'mine');
  fs.unlinkSync(file);
  await install('project', 'claude');
  for (const change of [
    m => { m.entries.find(e => e.type === 'hook-file').file = '../victim'; },
    m => { m.entries.find(e => e.type === 'hook-groups').groups.Stop.hooks[0].command = 'echo foreign'; },
    m => { m.entries.find(e => e.type === 'hook-groups').created.objects = [['permissions']]; },
    m => { m.entries.push(m.entries.at(-1)); },
    m => { m.profile = 'stolen'; },
  ]) {
    const m = manifest();
    change(m);
    assert.throws(() => validateManifest(m, env), /invalid manifest/);
  }
  const config = path.join(cwd, settings);
  const json = JSON.parse(read(config));
  json.hooks.Stop.push(json.hooks.Stop[0]);
  put(config, JSON.stringify(json));
  const before = snapshot(cwd);
  for (const command of [runUninstall, runUpdate]) {
    const result = await run(command, ['--yes']);
    assert.equal(result.code, 1);
    assert.ok(result.output.includes(settings));
    assert.deepEqual(snapshot(cwd), before);
  }
});

test('hook, ancestor, backup and manifest symlinks cannot redirect writes', async t => {
  for (const rel of [script, '.claude', '.claude/hooks', settings, '.mcp.json.chth-ctx.bak', '.chthonios-context.json']) {
    const { cwd, root, run } = fixture(t);
    const file = path.join(cwd, rel);
    const victim = path.join(root, 'elsewhere');
    if (rel.endsWith('hooks') || rel === '.claude') fs.mkdirSync(victim);
    else put(victim, '{}');
    const before = fs.statSync(victim).isDirectory() ? [] : '{}';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.symlinkSync(victim, file);
    const result = await run(runInstall, ['--harness', 'claude', '--scope', 'project', '--adopt']);
    assert.equal(result.code, 1, rel);
    assert.deepEqual(typeof before === 'string' ? read(victim) : snapshot(victim), before);
    assert.equal(fs.readlinkSync(file), victim);
  }
});

test('rollback restores original files, including edits between preview and apply', async t => {
  const { cwd, env, install, manifest } = fixture(t);
  const config = path.join(cwd, settings);
  put(config, original);
  const options = { scope: 'project', harnesses: HARNESSES, version: VERSION, env, adapters: ADAPTERS };
  const failure = { describe: 'late failure', do() { throw new Error('boom'); } };
  let before = snapshot(cwd);
  await assert.rejects(apply([...(await planInstall(options)).actions, failure]), /late failure/);
  assert.deepEqual(snapshot(cwd), before);
  await install('project');
  const remove = () => planUninstall({ ...options, manifest: manifest() });
  before = snapshot(cwd);
  await assert.rejects(apply([...(await remove()).actions, failure]), /late failure/);
  assert.deepEqual(snapshot(cwd), before);
  const plan = await remove();
  fs.appendFileSync(config, '\n');
  before = snapshot(cwd);
  await assert.rejects(apply(plan.actions), /changed/);
  assert.deepEqual(snapshot(cwd), before);
});

test('only a registered project wins at nested startup, with legacy hyphen profile pinned', async t => {
  const { cwd, home, install, env } = fixture(t);
  const nested = path.join(cwd, 'nested');
  fs.mkdirSync(nested);
  fs.mkdirSync(path.join(cwd, '.git'));
  put(path.join(home, 'npx'), '#!/bin/sh\necho "$@" >> "$HOME/calls"\necho \'{"skills":[],"handlers":[]}\'\n');
  fs.chmodSync(path.join(home, 'npx'), 0o700);
  await install('global', undefined, '--profile', 'global');
  await install('project', undefined, '--profile=-legacy');
  assert.ok(!fs.existsSync(path.join(home, 'calls')));
  const start = (h, scope, dir, claudeRoot = dir === nested ? cwd : dir) => {
    const global = scope === 'global';
    const folder = !global ? path.join(cwd, '.' + h) : h === 'claude' ? path.join(home, '.claude')
      : h === 'codex' ? env.codexHome : path.join(env.xdgConfig, 'opencode');
    const args = h === 'opencode' ? JSON.parse(read(path.join(folder, 'plugins/chth-ctx.js')).match(/const args = (\[.*\]);/)[1])
      : JSON.parse(read(path.join(folder, h === 'claude' ? 'settings.json' : 'hooks.json'))).hooks.SessionStart[0]
          .hooks[0].command.match(/--harness .*?(?= 2>)/)[0].split(' ');
    execFileSync(process.execPath, [path.join(folder, 'hooks/chth-ctx.cjs'), ...args], {
      cwd: dir, env: { HOME: home, PATH: home + ':/usr/bin:/bin', CLAUDE_PROJECT_DIR: claudeRoot },
      input: JSON.stringify({ cwd: dir, hook_event_name: 'SessionStart', session_id: h }),
    });
  };
  for (const h of HARNESSES) {
    const asset = h === 'opencode' ? plugin : '.' + h + '/hooks/chth-ctx.cjs';
    fs.appendFileSync(path.join(cwd, asset), '\n// local note\n');
    start(h, 'global', nested);
    start(h, 'project', nested);
    start(h, 'global', home);
  }
  const calls = () => read(path.join(home, 'calls')).trim().split('\n').map(line => line.split(' ').at(-1));
  assert.deepEqual(calls(), HARNESSES.flatMap(() => ['--profile=-legacy', 'global']));
  fs.appendFileSync(path.join(cwd, settings), ' '.repeat(1024 * 1024));
  start('claude', 'global', nested);
  start('claude', 'project', nested);
  assert.deepEqual(calls().slice(6), ['--profile=-legacy']);
  start('claude', 'global', nested, '');
  fs.rmdirSync(path.join(cwd, '.git'));
  start('codex', 'global', nested);
  assert.deepEqual(calls().slice(7), ['global', 'global']);
  fs.unlinkSync(path.join(cwd, settings));
  start('claude', 'global', nested);
  put(path.join(cwd, settings), '{}');
  fs.unlinkSync(path.join(cwd, plugin));
  for (const h of ['claude', 'opencode']) start(h, 'global', nested);
  assert.deepEqual(calls().slice(9), ['global', 'global', 'global']);
});

test('helper accepts explicit leading hyphen names but rejects ambiguous flags', t => {
  const { home } = fixture(t);
  const config = path.join(home, 'profiles.json');
  put(config, JSON.stringify({ profiles: { '-legacy': { kit: 'off' } } }));
  const run = (...args) => spawnSync(process.execPath, ['bin/cli.js', 'hooks', 'start', ...args], {
    env: { HOME: home, CHTHONIOS_MCP_CONFIG: config }, encoding: 'utf8',
  });
  assert.equal(run('--profile', '--config').status, 2);
  assert.equal(JSON.parse(run('--profile=-legacy').stdout).reason, 'off');
});

test('a manifest edit during approval rolls back the update and preserves the new bytes', async t => {
  const { cwd, env, install, run } = fixture(t);
  await install('project');
  const file = manifestPath('project', env);
  const before = snapshot(cwd);
  const edited = read(file) + '\n';
  const result = await run(runInstall, ['--scope', 'project', '--profile', 'other'], {
    confirm: () => { put(file, edited); return true; },
  });
  assert.equal(result.code, 1);
  assert.match(result.output, /changed since planning/);
  assert.equal(read(file), edited);
  assert.deepEqual(snapshot(cwd), before.map(([rel, content]) => [rel, rel === '.chthonios-context.json' ? edited : content]));
});

test('an existing identical untracked dispatcher still requires explicit adoption', async t => {
  const { cwd, run } = fixture(t);
  const file = path.join(cwd, script);
  put(file, read(new URL('../../src/hooks/dispatcher.cjs', import.meta.url)));
  const before = snapshot(cwd);
  const result = await run(runInstall, ['--scope', 'project', '--harness', 'claude']);
  assert.equal(result.code, 1);
  assert.ok(result.output.includes(script));
  assert.deepEqual(snapshot(cwd), before);
});

test('global cleanup respects pre-existing directories and checks owned paths', async t => {
  const { env, home, install, ok, manifest } = fixture(t);
  fs.mkdirSync(env.xdgConfig);
  await install('global', 'codex');
  const m = manifest('global');
  assert.throws(() => validateManifest({ ...m, manifestDirs: ['../elsewhere'] }, env), /invalid manifest/);
  await ok(runUninstall, []);
  assert.deepEqual(snapshot(home), [['.config', null]]);
});

test('Codex-only uninstall prunes newly created ancestors of a nested config root inside home', async t => {
  const { env, home, install, ok } = fixture(t);
  fs.mkdirSync(path.join(home, 'existing'));
  env.xdgConfig = path.join(home, 'existing', 'new', 'nested', 'config');
  const before = snapshot(home);
  await install('global', 'codex');
  await ok(runUpdate, []);
  await ok(runUninstall, []);
  assert.deepEqual(snapshot(home), before);
});

test('dropping a target transfers parent ownership to retained hook edits', async t => {
  const { install, manifest, ok, cwd } = fixture(t);
  await install('project', 'opencode');
  put(path.join(cwd, plugin), '// edited');
  await install('project', 'claude');
  assert.ok(manifest().entries.find(e => e.file === plugin).created.dirs.includes('.opencode'));
  assert.match(await ok(runUpdate, []), /up to date/);
  await ok(runUninstall, [], { confirm: () => true });
  assert.deepEqual(snapshot(cwd), []);
});

test('oversized settings preview rejects both new and updated registrations without partial changes', async t => {
  const { cwd, run, ok, install } = fixture(t);
  const file = path.join(cwd, settings);
  const args = ['--scope', 'project', '--harness', 'claude'];
  // The file fits before the installer adds its groups. Measure UTF-8 bytes.
  const existing = JSON.stringify({ text: 'é'.repeat(524200) });
  put(file, existing);
  const check = async (command, argv) => {
    const before = snapshot(cwd);
    const result = await run(command, argv);
    assert.equal(result.code, 1);
    assert.match(result.output, /settings\.json.*1 MiB/);
    assert.deepEqual(snapshot(cwd), before);
  };
  await check(runInstall, args);
  put(file, '{}');
  await install('project', 'claude');
  fs.appendFileSync(file, ' '.repeat(1024 * 1024));
  await check(runUpdate, []);
  await ok(runUninstall, []);
  assert.deepEqual(JSON.parse(read(file)), {});
});

test('external config roots own only allowed parents but roll back all new directories', async t => {
  const { env, root, install, manifest, ok } = fixture(t);
  env.codexHome = path.join(root, 'newparent', 'codex');
  env.xdgConfig = path.join(root, 'otherparent', 'config');
  const before = snapshot(root);
  const { actions } = await planInstall({
    env, scope: 'global', harnesses: ['codex', 'opencode'], version: VERSION, adapters: ADAPTERS,
  });
  await assert.rejects(apply([...actions, { describe: 'late failure', do() { throw new Error('boom'); } }]), /late failure/);
  assert.deepEqual(snapshot(root), before);
  await install('global', 'codex,opencode');
  validateManifest(manifest('global'), env);
  assert.match(await ok(runUpdate, []), /up to date/);
  await ok(runUninstall, []);
  assert.deepEqual(fs.readdirSync(path.dirname(env.codexHome)), []);
  assert.deepEqual(fs.readdirSync(path.dirname(env.xdgConfig)), []);
});

test('rollback reports concurrent edits to new and shared hook files and undoes all other actions', async t => {
  for (const existing of [false, true]) {
    const { env, cwd } = fixture(t);
    const file = path.join(cwd, settings);
    if (existing) put(file, original);
    const { actions } = await planInstall({
      env, scope: 'project', harnesses: ['claude'], version: VERSION, adapters: ADAPTERS,
    });
    const edited = '{"permissions":{"keep":true}}';
    actions.push({ describe: 'late failure', do() { put(file, edited); throw new Error('boom'); } });
    await assert.rejects(apply(actions), err => {
      assert.match(err.message, /late failure/);
      assert.match(err.rollbackErrors?.[0]?.message ?? '', /settings\.json.*changed/);
      return true;
    });
    assert.deepEqual(snapshot(cwd), [['.claude', null], [settings, edited]]);
  }
});
