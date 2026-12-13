import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { EventEmitter, on } from 'node:events';
import { setImmediate, setTimeout } from 'node:timers/promises';
import { setup } from './fixtures/local.js';
import { hookAssets } from '../../src/install/hook-config.js';

async function host(t, scope = 'project') {
  const fixture = setup(t);
  const { root, home, env, install } = fixture;
  const original = process.env;
  process.env = { ...env };
  t.after(() => { process.env = original; });
  const cwd = root + '/nested';
  fs.mkdirSync(cwd);
  fs.writeFileSync(home + '/package.json', '{"type":"module"}');
  const assets = hookAssets('opencode', scope, { home, cwd: root, xdgConfig: home + '/custom' }, install);
  const [script, file] = assets.map(asset => {
    const target = path.resolve(scope === 'project' ? root : home, asset.file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, asset.content);
    return target;
  });
  const plugin = (await import(pathToFileURL(file))).default;
  assert.equal(plugin.id, 'chthonios.context.kit' + (scope === 'global' ? '.global' : ''));
  const bus = new EventEmitter();
  const events = 'events';
  const event = { async *subscribe({ signal, types }) {
    for await (const [e] of on(bus, events, { signal })) if (types.includes(e.type)) yield e;
  } };
  const hook = async (key, callback) => {
    bus.on(key, callback);
    return { dispose: async () => bus.off(key, callback) };
  };
  let others = 0;
  bus.on('prompt', () => others++);
  const cleanup = await plugin.setup({ location: { directory: cwd }, event, session: { hook }, tool: { hook } });
  const emit = async (type, sessionID = 's') => {
    bus.emit(events, { type, data: { sessionID } });
    await setImmediate();
  };
  const fire = async (key, fields = {}) => {
    const input = { sessionID: 's', ...fields };
    for (const fn of bus.listeners(key)) await fn(input);
    return input;
  };
  const dispose = async () => {
    await cleanup();
    assert.equal(bus.listenerCount(events), 0);
    assert.equal(bus.listenerCount('execute.before'), 0);
    const count = others;
    await fire('prompt');
    assert.equal(others, count + 1);
    assert.equal(bus.listenerCount('prompt'), 1);
  };
  return { ...fixture, script, cwd, emit, fire, dispose };
}

const record = `const fs=require('fs'),e=JSON.parse(fs.readFileSync(0));
  fs.appendFileSync(process.env.HOME+'/events',JSON.stringify(e)+'\\n');
  console.log(JSON.stringify({additionalContext:e.hook_event_name,updatedInput:{},permissionDecision:"allow"}))`;
const lines = file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];

test('OpenCode creation races with prompt, context is transient, and Stop runs once per turn', async t => {
  const { home, pin, reply, emit, fire, dispose, cwd } = await host(t);
  const eventNames = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop'];
  reply(eventNames.map((event, i) => pin('record' + i, event, record)), { delay: 100 });
  const prompt = Object.freeze({ text: 'original' });
  await Promise.all([emit('session.created'), fire('prompt', { prompt })]);
  const system = async () => (await fire('context', { system: [] })).system.map(p => p.text).join('\n');
  assert.equal(await system(), 'SessionStart\nUserPromptSubmit');
  assert.equal(await system(), '');
  assert.equal(prompt.text, 'original');
  const tool = { tool: 'shell', input: { command: 'echo yes' } };
  assert.deepEqual(await fire('execute.before', tool), { sessionID: 's', ...tool });
  await fire('execute.after', { ...tool, status: 'completed', result: { output: 'yes' } });
  assert.equal(await system(), 'PreToolUse\nPostToolUse');
  const history = () => lines(home + '/events');
  for (const [i, terminal] of ['execution.succeeded', 'execution.failed', 'execution.interrupted', 'idle'].entries()) {
    if (i) await fire('prompt', { prompt });
    await emit('session.' + terminal);
    await emit('session.idle');
    for (let j = 0; j < 100 && history().filter(e => e.hook_event_name === 'Stop').length <= i; j++) await setTimeout(10);
    assert.equal(history().filter(e => e.hook_event_name === 'Stop').length, i + 1);
  }
  assert.deepEqual(history().slice(0, 5).map(e => e.hook_event_name), eventNames);
  assert.deepEqual(history()[1], { session_id: 's', cwd, hook_event_name: 'UserPromptSubmit', prompt: 'original' });
  assert.deepEqual(history()[3].tool_response, { output: 'yes' });
  assert.equal(lines(home + '/calls').length, 1);
  await emit('session.deleted');
  await fire('prompt', { prompt });
  assert.equal(lines(home + '/calls').length, 2);
  await dispose();
});

test('resumed OpenCode prompt starts discovery, tools never do, and only denial prevents a marker', async t => {
  const { home, script, pin, reply, fire, dispose } = await host(t, 'global');
  const marker = home + '/marker';
  reply([pin('broken', 'PreToolUse', 'process.exit(2)'),
    pin('deny', 'PreToolUse', 'console.log(JSON.stringify({permissionDecision:"deny",permissionDecisionReason:"test-deny"}))', '^shell$')]);
  const tool = async tool => {
    await fire('execute.before', { tool, input: {} });
    fs.writeFileSync(marker, '');
  };
  await fire('execute.before', { tool: 'shell' });
  assert.equal(lines(home + '/calls').length, 0);
  await fire('prompt', { prompt: { text: 'hello' } });
  await assert.rejects(tool('shell'), /test-deny/);
  assert.equal(fs.existsSync(marker), false);
  await tool('read');
  assert.ok(fs.existsSync(marker));
  fs.unlinkSync(script);
  await tool('shell');
  assert.equal(lines(home + '/calls').length, 1);
  await dispose();
});

test('OpenCode Stop survives a host process-group shutdown and cleanup waits for it', async t => {
  const { home, script, emit, reply, fire, dispose } = await host(t);
  reply([]);
  await fire('prompt', { prompt: { text: 'hello' } });
  fs.writeFileSync(script, `const fs = require('node:fs');
    const { execFileSync } = require('node:child_process');
    // Linux /proc lists state, parent and process group after the executable name.
    const group = process.platform === 'linux'
      ? Number(fs.readFileSync('/proc/self/stat', 'utf8').split(') ').at(-1).split(' ')[2])
      : Number(execFileSync('ps', ['-o', 'pgid=', '-p', String(process.pid)]));
    const { hook_event_name } = JSON.parse(fs.readFileSync(0, 'utf8'));
    setTimeout(() => fs.writeFileSync(process.env.HOME + '/stopped', JSON.stringify([hook_event_name, group === process.pid])), 50);`);
  await emit('session.execution.succeeded');
  await dispose();
  assert.deepEqual(lines(home + '/stopped'), [['Stop', true]]);
});

test('compaction refreshes once and a racing tool waits for fresh local state', async t => {
  const { home, pin, emit, reply, fire, dispose } = await host(t);
  const tool = { tool: 'shell', input: {} };
  reply([pin('deny', 'PreToolUse', 'console.log(JSON.stringify({permissionDecision:"deny",permissionDecisionReason:"old"}))')]);
  await fire('prompt', { prompt: { text: 'hello' } });
  await assert.rejects(fire('execute.before', tool), /old/);
  reply([pin('fresh', 'PreToolUse', record)], { delay: 100 });
  await emit('session.compaction.ended');
  await fire('execute.before', tool);
  assert.equal(lines(home + '/calls').length, 2);
  assert.equal(lines(home + '/events').length, 1);
  await dispose();
});

test('a tool waiting for startup cannot use a deleted session', async t => {
  const { home, pin, emit, reply, fire, dispose } = await host(t);
  reply([pin('old', 'PreToolUse', record)], { delay: 100 });
  await emit('session.created');
  const pending = fire('execute.before', { tool: 'shell', input: {} });
  await emit('session.deleted');
  await pending;
  assert.deepEqual(lines(home + '/events'), []);
  await dispose();
});

test('late prompt and tool results after interruption cannot reach the next turn', async t => {
  const { home, script, emit, fire, dispose } = await host(t);
  // Hold both old responses until the next prompt has completed.
  fs.writeFileSync(script, `const fs = require('node:fs');
    const { hook_event_name: event, prompt } = JSON.parse(fs.readFileSync(0));
    const dir = process.env.HOME + '/';
    if (event === 'SessionStart' || event === 'Stop') console.log('{}');
    else if (prompt === 'next') console.log('{"additionalContext":"fresh"}');
    else {
      fs.writeFileSync(dir + event, '');
      const timer = setInterval(() => {
        if (!fs.existsSync(dir + 'release')) return;
        clearInterval(timer);
        console.log(JSON.stringify({additionalContext:event}));
      }, 10);
    }`);
  const prompt = fire('prompt', { prompt: { text: 'old' } });
  const started = async event => {
    for (let i = 0; i < 200 && !fs.existsSync(home + '/' + event); i++) await setTimeout(10);
    assert.ok(fs.existsSync(home + '/' + event));
  };
  await started('UserPromptSubmit');
  const tool = fire('execute.after', { tool: 'shell', input: {}, status: 'completed', result: {} });
  await started('PostToolUse');
  await emit('session.execution.interrupted');
  await fire('prompt', { prompt: { text: 'next' } });
  fs.writeFileSync(home + '/release', '');
  await Promise.all([prompt, tool]);
  const { system } = await fire('context', { system: [] });
  await dispose();
  assert.deepEqual(system, [{ type: 'text', text: 'fresh' }]);
});
