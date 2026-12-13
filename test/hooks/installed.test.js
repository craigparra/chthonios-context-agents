import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { startFake } from '../mcp/fake-server.js';

const root = path.resolve(import.meta.dirname, '../..');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const run = promisify(execFile);
const rbac = { apiVersion: 'rbac.chthonios.org/v1', metadata: { namespace: 'default', name: 'owner' } };

function install(t, baseUrl) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'packed-hooks-'));
  t.after(() => fs.rmSync(tmp, { force: true, recursive: true }));
  const home = path.join(tmp, 'home'), cwd = path.join(tmp, 'project');
  fs.mkdirSync(cwd);
  fs.mkdirSync(path.join(home, '.config/chthonios-mcp'), { recursive: true });
  const [{ filename, version }] = JSON.parse(execFileSync('npm', [
    'pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', tmp,
  ], { cwd: root }));
  execFileSync('tar', ['-xf', filename], { cwd: tmp });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(tmp, 'package/node_modules'));
  const cli = path.join(tmp, 'package/bin/cli.js');
  const env = { HOME: home, PATH: home + ':/usr/bin:/bin', CLAUDE_PROJECT_DIR: cwd, CHTHONIOS_PROFILE: 'off' };
  fs.symlinkSync(process.execPath, home + '/runtime');
  fs.writeFileSync(home + '/node', `#!/bin/sh
    echo "$1" >> "$HOME/scripts"
    exec "$HOME/runtime" "$@"
  `, { mode: 0o755 });
  // Accept only the installed package pin. Simulate a remote origin without DNS or external requests.
  fs.writeFileSync(home + '/npx', `#!/usr/bin/env node
    require('node:fs').appendFileSync(process.env.HOME + '/starts', 'x');
    require('node:assert/strict').equal(process.cwd(), require('node:fs').realpathSync(process.env.HOME));
    require('node:assert/strict').deepEqual(process.argv.slice(2),
      ['-y', '@chthonios/context-agents@${version}', 'hooks', 'start', '--profile', 'fixture']);
    const local = ${JSON.stringify(baseUrl)};
    const fetchLocal = global.fetch;
    global.fetch = (url, options) => {
      const u = new URL(url);
      if (![local, 'https://remote.test'].includes(u.origin)) throw Error('unexpected target');
      return fetchLocal(local + u.pathname + u.search, options);
    };
    process.argv.splice(1, 3, ${JSON.stringify(cli)});
    import(require('node:url').pathToFileURL(process.argv[1]));
  `, { mode: 0o755 });
  const configure = (options, dir = home) => fs.writeFileSync(dir + '/.config/chthonios-mcp/config.json',
    JSON.stringify({ profiles: { fixture: { baseUrl, ...options }, off: { baseUrl, kit: 'off' } } }));
  configure({ kit: 'full' });
  fs.writeFileSync(cwd + '/package.json', '{"type":"module"}');
  execFileSync('git', ['init', '-q'], { cwd, env });
  const command = (action, ...args) => execFileSync(process.execPath,
    [cli, action, '--scope', 'project', '--yes', ...args], { cwd, env, timeout: 10000, stdio: 'pipe' });
  command('install', '--harness', 'claude,codex,opencode', '--profile', 'fixture');
  const { entries } = read(cwd + '/.chthonios-context.json');
  assert.equal(entries.filter(e => e.type === 'hook-file').length, 4);
  const send = harness => {
    const file = entries.find(e => e.harness === harness && e.type === 'hook-groups').file;
    const { hooks } = read(path.join(cwd, file));
    return async (session_id, hook_event_name, fields = {}) => {
      const input = JSON.stringify({ session_id, hook_event_name, cwd, ...fields });
      const job = run('/bin/sh', ['-c', hooks[hook_event_name][0].hooks[0].command], { cwd, env, timeout: 10000 });
      job.child.stdin.end(input);
      const { stdout } = await job;
      return JSON.parse(stdout).hookSpecificOutput;
    };
  };
  return { tmp, home, cwd, cli, env, command, configure, claude: send('claude'), codex: send('codex') };
}

async function publisher(t, { cli, cwd, env, tmp }) {
  const client = new Client({ name: 'fixture', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp', '--profile', 'fixture'], cwd, env }));
  t.after(() => client.close());
  const call = async (name, args) => {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  async function publish(name, text, event, revises) {
    const dir = path.join(tmp, name), main = event ? 'main.cjs' : 'SKILL.md';
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, main), text);
    const args = { dir, name, description: 'Fixture', main, change: 'Test', revises,
      ...(event && { type: 'HookHandler', event }), ...(event === 'PreToolUse' && { matcher: '^(Read|shell)$' }) };
    const { version, released } = await call('publish_skill', args);
    assert.equal(released, false);
    return { name, version };
  }
  return { publish, release: (...releases) => call('release_skill', { releases, reason: 'Test' }) };
}

async function openCode({ cwd, env }, counts) {
  const original = process.env;
  process.env = env;
  try {
    const plugin = (await import(pathToFileURL(cwd + '/.opencode/plugins/chth-ctx.js'))).default;
    const callbacks = {};
    const hook = async (event, fn) => { callbacks[event] = fn; return { dispose() {} }; };
    let stop;
    const end = new Promise(resolve => { stop = resolve; });
    const cleanup = await plugin.setup({ location: { directory: cwd }, session: { hook }, tool: { hook },
      event: { async *subscribe() { yield await end; } } });
    const system = [], sessionID = 'open';
    await callbacks.prompt({ sessionID, prompt: { text: 'hello' } });
    const started = counts();
    await callbacks.context({ sessionID, system });
    assert.match(system[0].text, /chth-ctx-example.*\nv2/);
    await assert.rejects(callbacks['execute.before']({ sessionID, tool: 'shell', input: {} }), /fixture denial/);
    stop({ type: 'session.execution.succeeded', data: { sessionID } });
    await setImmediate();
    await cleanup();
    assert.deepEqual(counts(), started);
  } finally {
    process.env = original;
  }
}

test('packed install runs only released handlers through installed adapters until uninstall', async t => {
  let unknown = false;
  const fake = await startFake({ resources: [
    { ...rbac, kind: 'Role', spec: { rules: [{ apiGroups: ['*'], resources: ['*'], verbs: ['*'] }] } },
    { ...rbac, kind: 'RoleBinding', spec: { roleRef: { kind: 'Role', name: 'owner', apiGroup: rbac.apiVersion }, subjects: [] } },
  ], htmlErrorFor: (_, url) => unknown && url === '/kinds/Role' ? 403 : undefined });
  t.after(() => fake.close());
  const fixture = install(t, fake.baseUrl);
  const { home, cwd, command, claude, codex, configure } = fixture;
  assert.equal(fake.requests.length, 0);
  const { publish, release } = await publisher(t, fixture);
  const skill = await publish('example', 'Example');
  const context = (value, revises) => publish('hint', `
    require('node:fs').appendFileSync(process.env.HOME + '/ran', '${value}');
    console.log(JSON.stringify({additionalContext: '${value}'}))`, 'UserPromptSubmit', revises);
  const v1 = await context('v1');
  const deny = await publish('block', `console.log(JSON.stringify({
    permissionDecision: 'deny', permissionDecisionReason: 'fixture denial'}))`, 'PreToolUse');
  const prompt = (send, id) => send(id, 'UserPromptSubmit', { prompt: 'hello' });
  const tool = { tool_name: 'Read', tool_input: {} };
  await claude('draft', 'SessionStart');
  assert.equal(await prompt(claude, 'draft'), undefined);
  assert.equal(fs.existsSync(home + '/ran'), false);
  const stop = await publish('finish', `
    require('node:fs').appendFileSync(process.env.HOME + '/stops', 'x');
    console.log('{}')`, 'Stop');
  await release(skill, v1, deny, stop);
  assert.match((await claude('first', 'SessionStart')).additionalContext, /chth-ctx-example/);
  await release(await context('v2', v1.version));
  const counts = () => [fake.requests.length, fs.statSync(home + '/starts').size];
  const first = counts();
  assert.equal((await prompt(claude, 'first')).additionalContext, 'v1');
  const allowed = { tool_name: 'List', tool_input: {} };
  assert.equal(await claude('first', 'PreToolUse', allowed), undefined);
  assert.equal(await claude('first', 'PostToolUse', { ...allowed, tool_response: [] }), undefined);
  assert.equal((await claude('first', 'PreToolUse', tool)).permissionDecision, 'deny');
  assert.equal(await claude('first', 'Stop'), undefined);
  assert.equal((await prompt(claude, 'first')).additionalContext, 'v1');
  assert.deepEqual(counts(), first);
  await claude('second', 'SessionStart');
  assert.equal((await prompt(claude, 'second')).additionalContext, 'v2');
  await codex('second', 'SessionStart');
  const second = counts();
  assert.equal((await prompt(codex, 'second')).additionalContext, 'v2');
  assert.equal((await codex('second', 'PreToolUse', tool)).permissionDecisionReason, 'fixture denial');
  await codex('second', 'Stop');
  assert.deepEqual(counts(), second);
  await openCode(fixture, counts);
  assert.equal(fs.readFileSync(home + '/stops', 'utf8'), 'xxx');
  const scripts = fs.readFileSync(home + '/scripts', 'utf8').trim().split('\n').map(file => fs.realpathSync(file));
  for (const h of ['claude', 'codex', 'opencode']) {
    assert.ok(scripts.includes(fs.realpathSync(cwd + '/.' + h + '/hooks/chth-ctx.cjs')), h);
  }

  // Relative overrides belong to the dispatcher's working directory. Both
  // the helper's home and the supplied event cwd would select protected full.
  fs.mkdirSync(cwd + '/.config/chthonios-mcp', { recursive: true });
  configure({ kit: 'off' }, cwd);
  fixture.env.CHTHONIOS_MCP_CONFIG = '.config/chthonios-mcp/config.json';
  const reads = fake.requests.length;
  assert.equal(await claude('relative', 'SessionStart', { cwd: home }), undefined);
  assert.equal(await prompt(claude, 'relative'), undefined);
  assert.equal(fake.requests.length, reads);

  // With protection intact, only an explicit full setting can run remote handlers.
  configure({ baseUrl: 'https://remote.test', kit: 'full' }, cwd);
  await claude('remote', 'SessionStart');
  assert.equal((await prompt(claude, 'remote')).additionalContext, 'v2');
  configure({ baseUrl: 'https://remote.test' }, cwd);
  assert.match((await claude('remote', 'SessionStart')).additionalContext, /chth-ctx-example/);
  assert.equal(await prompt(claude, 'remote'), undefined);
  delete fixture.env.CHTHONIOS_MCP_CONFIG;
  fs.rmSync(cwd + '/.config', { recursive: true });

  for (const [key, row] of fake.store) if (row.kind === 'RoleBinding') fake.store.delete(key);
  configure({ kit: 'full', allowUnprotectedHooks: true });
  assert.match((await claude('dev', 'SessionStart')).additionalContext, /Warning:.*run code locally/);
  assert.equal((await prompt(claude, 'dev')).additionalContext, 'v2');
  unknown = true;
  assert.match((await claude('dev', 'SessionStart')).additionalContext, /chth-ctx-example/);
  assert.equal(await prompt(claude, 'dev'), undefined);
  unknown = false;
  configure({ kit: 'off' });
  const before = fake.requests.length;
  assert.equal(await claude('dev', 'SessionStart'), undefined);
  assert.equal(await prompt(claude, 'dev'), undefined);
  assert.equal(fake.requests.length, before);
  configure({ kit: 'full', allowUnprotectedHooks: true });
  await fake.close();
  assert.equal((await prompt(claude, 'second')).additionalContext, 'v2');
  assert.equal(await claude('second', 'SessionStart'), undefined);
  assert.equal(await prompt(claude, 'second'), undefined);
  assert.equal(counts()[1], 12); // exactly one local npx invocation per SessionStart
  command('uninstall');
  assert.deepEqual(fs.readdirSync(cwd).sort(), ['.git', 'package.json']);
});
