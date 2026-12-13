import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { setTimeout as pause } from 'node:timers/promises';
import { setup } from './fixtures/local.js';

const start = 'SessionStart', pre = 'PreToolUse', post = 'PostToolUse', prompt = 'UserPromptSubmit';
const tool = { tool_name: 'Write', tool_input: { path: '/x' } };
const say = additionalContext => `console.log(JSON.stringify({additionalContext:${JSON.stringify(additionalContext)}}))`;
const skill = (name, description) => ({ name, description, version: name + '-123456789abc' });
const deny = { permissionDecision: 'deny', permissionDecisionReason: 'protected file' };
const emit = object => `console.log(${JSON.stringify(JSON.stringify(object))})`;

test('copied dispatcher lists skills, runs all five events and keeps turns local after service removal', async t => {
  const { run, reply, pin, home, root, runner, input } = setup(t);
  let requests = 0;
  const server = http.createServer((req, res) => { requests++; res.end('fixture'); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const record = `const fs=require('fs');fs.appendFileSync(process.env.HOME+'/events',fs.readFileSync(0)+'\\n');`;
  reply([
    pin('welcome', start, record + say('after skills')),
    pin('ask', prompt, record + `console.log(JSON.stringify({additionalContext:require('./helper.js')}))`, undefined, 'nested/i.js', {
      'nested/helper.js': `module.exports = process.env.TOKEN || process.env.CLAUDE_ENV_FILE || process.env.CHTHONIOS_PROFILE || 'private'`,
    }),
    pin('check', pre, record + emit(deny), '^Write$'),
    pin('after', post, record + emit({ ...deny, additionalContext: 'completed' })),
    pin('stop', 'Stop', record + emit({ continue: true, additionalContext: 'no' })),
  ], { url: 'http://127.0.0.1:' + server.address().port, skills: [skill('zed', 'last'), skill('abc', 'first')] });
  assert.deepEqual(await run(pre, tool), {});
  const { additionalContext } = await run(start, { prompt: 'never send', profile: 'ignored', version: 'latest' });
  assert.match(additionalContext, /abc.*first[\s\S]+zed.*last[\s\S]+after skills/);
  await new Promise(resolve => server.close(resolve));
  fs.writeFileSync(runner, '#!/bin/sh\necho sentinel >> "$HOME/calls"\nexit 2\n');
  const before = performance.now();
  assert.deepEqual(await run(pre, { tool_name: 'Read', tool_input: { name: 'Write' } }), {});
  const mid = performance.now();
  assert.deepEqual(await run(pre, { ...tool, prompt: 'no' }), { denyReason: 'protected file' });
  t.diagnostic(`subprocess with unmatched tool ${Math.round(mid - before)} ms, matched ${Math.round(performance.now() - mid)} ms`);
  assert.deepEqual(await run(post, { ...tool, tool_response: 'result' }), { additionalContext: 'completed' });
  assert.deepEqual(await run('Stop', { last_assistant_message: 'end' }), {});
  assert.deepEqual(await run(prompt, { prompt: 'another turn', transcript_path: 'never send' }), { additionalContext: 'private' });
  assert.equal(requests, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(home + '/calls')), [['-y', '@chthonios/context-agents@0.1.9', 'hooks', 'start', '--profile', 'test'], '']);
  const events = fs.readFileSync(home + '/events', 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const expected = (hook_event_name, fields = {}) => ({ ...input, hook_event_name, ...fields });
  assert.deepEqual(events, [expected(start), expected(pre, tool), expected(post, { ...tool, tool_response: 'result' }),
    expected('Stop', { last_assistant_message: 'end' }), expected(prompt, { prompt: 'another turn' })]);
  assert.equal(fs.readdirSync(root).length, 1);
});

test('only valid generated arguments launch the pinned helper, with bounded stdin', async t => {
  const { run, reply, pin, dispatcher, home } = setup(t);
  const args = [dispatcher, '--harness', 'opencode', '--scope', 'project', '--version', '0.1.9'];
  reply([pin('literal', pre, `printf '%s' '{"additionalContext":"ok"}'`, undefined, 'sub/entry.sh')]);
  for (const invalid of [[...args, '--profile', '--config'], [...args, '--version', '1.2.3'],
    [...args, '--allowUnprotectedHooks'], [...args.slice(0, -1), 'latest']]) {
    assert.deepEqual(await run(start, {}, {}, invalid), {});
  }
  assert.deepEqual(await run(start, { prompt: 'x'.repeat(1024 * 1024) }, {}, args), {});
  assert.equal(fs.existsSync(home + '/calls'), false);
  await run(start, {}, {}, args);
  assert.deepEqual(await run(pre, tool, {}, args), { additionalContext: 'ok' });
  assert.deepEqual(JSON.parse(fs.readFileSync(home + '/calls'))[0].slice(-2), ['--profile', 'env-provided']);
});

test('separate sessions, harnesses, workspaces, profiles and package versions cannot reuse state', async t => {
  const { run, reply, pin, home, dispatcher, state } = setup(t);
  const other = home + '/elsewhere';
  fs.mkdirSync(other);
  fs.copyFileSync(dispatcher, other + '/copy.cjs');
  reply([pin('initial', pre, say('initial'))]);
  await Promise.all([run(start), run(start, { session_id: 'second' })]);
  for (const settings of [{ profile: 'other' }, { harness: 'codex' }, { version: '0.1.10' }, { root: other, dispatcher: other + '/copy.cjs' }]) {
    assert.deepEqual(await run(pre, tool, settings), {});
  }
  assert.deepEqual(await run(pre, { ...tool, session_id: 'missing' }), {});
  for (const file of fs.readdirSync(state)) {
    const filename = path.join(state, file);
    assert.equal(fs.statSync(filename).mode & 0o077, 0);
    assert.doesNotMatch(fs.readFileSync(filename, 'utf8'), /🧪|sensitive|tool_input/);
  }
  assert.equal(fs.statSync(state).mode & 0o077, 0);
  reply([pin('updated', pre, say('updated'))]);
  await run(start);
  assert.deepEqual(await run(pre, tool), { additionalContext: 'updated' });
  assert.deepEqual(await run(pre, { ...tool, session_id: 'second' }), { additionalContext: 'initial' });
  assert.equal(fs.readFileSync(home + '/calls', 'utf8').trim().split('\n').length, 3);
});

test('refresh invalidates immediately, including failures and out-of-order completions', async t => {
  const { run, reply, pin, runner, home } = setup(t);
  const old = pin('previous', pre, say('stale'));
  reply([old]);
  await run(start);
  reply([old], { delay: 800 });
  const slow = run(start);
  for (let i = 0; i < 150 && !fs.existsSync(home + '/started'); i++) await pause(10);
  assert.ok(fs.existsSync(home + '/started'));
  assert.deepEqual(await run(pre, tool), {});
  reply([pin('next', pre, say('next'))]);
  await run(start);
  assert.deepEqual(await slow, {});
  assert.deepEqual(await run(pre, tool), { additionalContext: 'next' });
  fs.writeFileSync(runner, '#!/bin/sh\necho broken\nexit 1\n');
  assert.deepEqual(await run(start), {});
  assert.deepEqual(await run(pre, tool), {});
});

test('read-only state blocks local execution and failed refresh stays invalid after access returns', async t => {
  const { run, reply, pin, state, home } = setup(t);
  reply([pin('pinned', pre, say('old'))]);
  await run(start);
  assert.deepEqual(await run(pre, tool), { additionalContext: 'old' });
  fs.chmodSync(state, 0o500);
  let blocked;
  try {
    blocked = await run(pre, tool);
    assert.deepEqual(await run(start), {});
  } finally {
    fs.chmodSync(state, 0o700);
  }
  assert.deepEqual([blocked, await run(pre, tool)], [{}, {}]);
  assert.equal(fs.readFileSync(home + '/calls', 'utf8').trim().split('\n').length, 1);
  await run(start);
  assert.deepEqual(await run(pre, tool), { additionalContext: 'old' });
});

for (const cli of [false, true]) {
  test(`oversized identifiable start invalidates only its previous generation via ${cli ? 'CLI' : 'API'}`, async t => {
    const { run, reply, pin, home, dispatcher } = setup(t);
    const args = cli && [dispatcher, '--harness', 'opencode', '--scope', 'project', '--version', '0.1.9'];
    const send = (event, extra) => run(event, extra, {}, args);
    const other = { session_id: 'another' };
    reply([pin('pinned', pre, say('old'))]);
    await send(start);
    await send(start, other);
    const oversized = { nested: { hook_event_name: start, ...other }, transcript: 'x'.repeat(2 * 1024 * 1024) };
    assert.deepEqual(await send(pre, { ...tool, ...oversized }), {});
    assert.deepEqual(await send(pre, tool), { additionalContext: 'old' });
    assert.deepEqual(await send(start, oversized), {});
    assert.deepEqual(await send(pre, tool), {});
    assert.deepEqual(await send(pre, { ...tool, ...other }), { additionalContext: 'old' });
    assert.equal(fs.readFileSync(home + '/calls', 'utf8').trim().split('\n').length, 2);
  });
}

test('missing, unsafe, malformed and expired state fail closed. Reaping preserves unrelated files', async t => {
  const { run, reply, pin, home, state } = setup(t);
  reply([pin('pinned', pre, say('safe'))]);
  await run(start);
  const snapshot = fs.readdirSync(state).map(f => path.join(state, f)).find(f => fs.readFileSync(f, 'utf8').includes('pinned'));
  const saved = fs.readFileSync(snapshot);
  fs.writeFileSync(snapshot, '{broken');
  assert.deepEqual(await run(pre, tool), {});
  fs.writeFileSync(snapshot, JSON.stringify({ ...JSON.parse(saved), context: 'forged' }));
  assert.deepEqual(await run(post, tool), {});
  fs.writeFileSync(snapshot, saved);
  fs.chmodSync(snapshot, 0o644);
  assert.deepEqual(await run(pre, tool), {});
  fs.chmodSync(snapshot, 0o600);
  fs.renameSync(snapshot, home + '/moved');
  fs.symlinkSync(home + '/moved', snapshot);
  assert.deepEqual(await run(pre, tool), {});
  fs.unlinkSync(snapshot);
  fs.renameSync(home + '/moved', snapshot);
  const foreign = state + '/' + 'f'.repeat(64) + '.json';
  fs.writeFileSync(foreign, 'preserve', { mode: 0o600 });
  for (const f of fs.readdirSync(state)) fs.utimesSync(path.join(state, f), 1, 1);
  assert.deepEqual(await run(pre, tool), {});
  await run(start, { session_id: 'another' });
  assert.equal(fs.existsSync(snapshot), false);
  assert.equal(fs.readFileSync(foreign, 'utf8'), 'preserve');
});

test('cache allows only exact pinned bytes, directories, safe paths and regular files', async t => {
  const { run, reply, pin, home } = setup(t);
  const h = pin('integrity', pre, say('ok'), undefined, 'main.cjs', { 'lib/dep.js': 'module.exports=42' });
  const main = h.dir + '/main.cjs', dep = h.dir + '/lib/dep.js';
  reply([h]);
  await run(start);
  assert.deepEqual(await run(pre, tool), { additionalContext: 'ok' });
  for (const file of [main, dep]) {
    fs.renameSync(file, home + '/tmp');
    fs.writeFileSync(file, say('changed'));
    assert.deepEqual(await run(pre, tool), {});
    fs.unlinkSync(file);
    fs.symlinkSync(home + '/tmp', file);
    assert.deepEqual(await run(pre, tool), {});
    fs.unlinkSync(file);
    fs.linkSync(home + '/tmp', file);
    assert.deepEqual(await run(pre, tool), {});
    fs.unlinkSync(file);
    fs.renameSync(home + '/tmp', file);
  }
  fs.writeFileSync(h.dir + '/extra', 'extra');
  assert.deepEqual(await run(pre, tool), {});
  fs.unlinkSync(h.dir + '/extra');
  fs.renameSync(home + '/cache', home + '/moved');
  fs.symlinkSync(home + '/moved', home + '/cache');
  assert.deepEqual(await run(pre, tool), {});
  fs.unlinkSync(home + '/cache');
  fs.renameSync(home + '/moved', home + '/cache');
  for (const invalid of [{ version: 'integrity-ffffffffffff' }, { main: '../main.cjs' }, { files: h.files.slice(0, 1) }]) {
    reply([{ ...h, ...invalid }]);
    await run(start);
    assert.deepEqual(await run(pre, tool), {});
  }
});

test('only first well-formed explicit denial blocks. Invalid, extra, duplicate and failing output cannot grant or block', async t => {
  const { run, reply, pin } = setup(t);
  const invalid = [emit({ permissionDecision: 'allow', updatedInput: tool }), emit({ ...deny, approval: true }),
    emit({ ...deny, permissionDecisionReason: '  ' }), emit({ ...deny, permissionDecisionReason: 42 }),
    `console.log('{"permissionDecision":"allow","permissionDecision":"deny","permissionDecisionReason":"bad"}')`,
    `console.log('bad')`, emit(deny) + ';process.exitCode=1', emit(deny) + ';console.log(" ".repeat(32768))'];
  const handlers = invalid.map((code, i) => pin('unsafe-' + i, pre, code));
  reply(handlers);
  await run(start);
  assert.deepEqual(await run(pre, tool), {});
  reply([...handlers, pin('correct', pre, emit(deny)), pin('later', pre, emit({ ...deny, permissionDecisionReason: 'later' }))]);
  await run(start);
  assert.deepEqual(await run(pre, tool), { denyReason: 'protected file' });
});

test('context is bounded, well-formed, stable and skill truncation never splits a row', async t => {
  const { run, reply, pin } = setup(t);
  const h = pin('summary', pre, emit({ permissionDecision: 'allow', additionalContext: 'a' + '🥳'.repeat(5000), updatedInput: {} }));
  reply([h], { reason: 'development', skills: [skill('a', 'first'), skill('b', 'overflow'.repeat(2000))] });
  const { additionalContext } = await run(start);
  assert.match(additionalContext, /first/);
  assert.match(additionalContext, /truncat/i);
  assert.match(additionalContext, /anyone.*release.*run code locally/i);
  assert.doesNotMatch(additionalContext, /overflow/);
  const result = await run(pre, tool);
  assert.equal(result.additionalContext.length, 7999);
  assert.ok(result.additionalContext.isWellFormed());
  reply([h], { reason: 'unknown', skills: [skill('a', 'discovery')] });
  assert.match((await run(start)).additionalContext, /discovery/);
  assert.deepEqual(await run(pre, tool), {});
});

test('runaway regex, child timeout and inherited pipes leave time for subsequent handlers and leak no raw data', async t => {
  const { run, reply, pin, state } = setup(t);
  const stuck = pin('stuck', pre, `console.error('sensitive');setInterval(()=>{}, 1000)`);
  const pipe = pin('pipe', pre, 'sleep 20 &\nexit 0', undefined, 'pipe.sh');
  reply([pin('regex', pre, say('unreachable'), '^(x+)+$'), stuck, pipe, pin('last', pre, say('finished'))]);
  await run(start);
  const before = performance.now();
  assert.deepEqual(await run(pre, { tool_name: 'x'.repeat(5000) + '!' }), { additionalContext: 'finished' });
  assert.ok(performance.now() - before < 2500);
  const log = fs.readFileSync(state + '/failures.log', 'utf8');
  assert.match(log, /timeout/);
  assert.doesNotMatch(log, /sensitive|x{10}|🧪/);
});

test('startup timeout kills the helper, logs a fixed code and leaves no usable prior snapshot', async t => {
  const { run, reply, pin, state } = setup(t);
  const initial = pin('initial', pre, say('old'));
  reply([initial]);
  await run(start);
  reply([initial], { delay: 20000 });
  const now = performance.now();
  assert.deepEqual(await run(start), {});
  assert.ok(performance.now() - now < 6500);
  assert.deepEqual(await run(pre, tool), {});
  assert.match(fs.readFileSync(state + '/failures.log', 'utf8'), /SessionStart.*timeout/);
});
