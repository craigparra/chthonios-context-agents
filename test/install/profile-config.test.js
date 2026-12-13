import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureProfileConfig } from '../../src/install/profile-config.js';
import { createPrompts } from '../../src/install/prompts.js';

function setup(t, config) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'chth-profile-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const file = path.join(home, 'custom.json');
  const processEnv = { CHTHONIOS_MCP_CONFIG: file, HOST: 'localhost.example.org', TOKEN: 'test-secret' };
  if (config) fs.writeFileSync(file, JSON.stringify(config), { mode: 0o600 });
  const output = [];
  const run = (kit, options) => ensureProfileConfig({
    env: { home }, processEnv, interactive: true, out: (s) => output.push(s),
    prompts: { confirm: async () => true, text: async () => 'https://${HOST}/iac', kit }, ...options,
  });
  return { file, run, processEnv, output, read: () => fs.readFileSync(file, 'utf8') };
}

const remote = { baseUrl: 'https://${HOST}/iac', headers: { Authorization: 'Bearer ${TOKEN}' } };

test('kit prompt explains access, starts at text and respects cancellation', async () => {
  const cancel = Symbol();
  const { kit } = createPrompts({
    isCancel: (v) => v === cancel,
    select: async ({ initialValue, options }) => {
      assert.equal(initialValue, 'text');
      const labels = Object.fromEntries(options.map((o) => [o.value, o.label]));
      assert.match(labels.text, /without scripts|omit.*scripts/i);
      assert.match(labels.full, /your access|your permissions/i);
      assert.match(labels.off, /packaged/i);
      return cancel;
    },
  });
  assert.equal(await kit(), null);
});

test('creating a remote profile uses the selected name and keeps the literal base URL', async (t) => {
  const { run, read } = setup(t);
  await run(async () => 'off', { profile: 'team' });
  assert.deepEqual(JSON.parse(read()), {
    profile: 'team', profiles: { team: { baseUrl: remote.baseUrl, headers: {}, kit: 'off' } },
  });
});

test('only the selected remote profile gains a preference, without expanding credentials', async (t) => {
  const previous = { profile: 'other', cacheDir: '~/mine', profiles: { other: { baseUrl: 'https://other' }, remote } };
  const { file, run, read, processEnv, output } = setup(t, previous);
  processEnv.CHTHONIOS_PROFILE = 'remote';
  await run(async () => 'full');
  assert.deepEqual(JSON.parse(read()), { ...previous, profiles: { ...previous.profiles, remote: { ...remote, kit: 'full' } } });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.doesNotMatch(output.join(''), /test-secret/);
});

test('local defaults and explicit choices are left alone', async (t) => {
  for (const p of [{ baseUrl: 'http://[::1]/iac' }, ...['text', 'full', 'off'].map((kit) => ({ ...remote, kit }))]) {
    const { run, read } = setup(t, { profiles: { selected: p } });
    const before = read();
    await run(() => assert.fail('unexpected prompt'));
    assert.equal(read(), before);
  }
});

test('cancelling the trust choice neither changes nor creates a profile config', async (t) => {
  const { run, read } = setup(t, { profiles: { remote } });
  const before = read();
  await run(async () => null);
  assert.equal(read(), before);
  const fresh = setup(t);
  await fresh.run(async () => null);
  assert.equal(fs.existsSync(fresh.file), false);
});

test('a config changed or created during the prompt wins', async (t) => {
  for (const config of [undefined, { profiles: { remote } }]) {
    const { run, file, read } = setup(t, config);
    await run(async () => {
      fs.writeFileSync(file, '{"profiles":{"remote":{"kit":"off"}}}');
      return 'full';
    });
    assert.equal(read(), '{"profiles":{"remote":{"kit":"off"}}}');
  }
});

test('an unresolved URL or malformed config leaves credentials and file contents alone', async (t) => {
  const { run, file, processEnv, read, output } = setup(t, { profiles: { remote } });
  delete processEnv.HOST;
  const before = read();
  await run(() => assert.fail('no resolved URL'));
  assert.equal(read(), before);
  const malformed = '{"headers":{"token":"test-secret" oops}}';
  fs.writeFileSync(file, malformed);
  await run(() => assert.fail('no valid config'));
  assert.equal(read(), malformed);
  assert.doesNotMatch(output.join(''), /test-secret/);
});

test('duplicate profile paths are reported and skipped before asking about trust', async (t) => {
  const explicit = JSON.stringify({ ...remote, kit: 'off' });
  const selected = JSON.stringify(remote);
  for (const before of [
    `{ "profiles": {"remote":${explicit}}, "profiles": {"remote":${selected}} }\n`,
    `{ "profiles": {"remote":${explicit}, "remot\\u0065":${selected}} }\n`,
    `{ "profiles": {"remote":${selected}, "remote":${explicit}} }\n`,
  ]) {
    const { file, run, output, read } = setup(t, {});
    fs.writeFileSync(file, before);
    await run(() => assert.fail('ambiguous profile'));
    assert.equal(read(), before);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.match(output.join(''), /duplicate|ambiguous/i);
    assert.doesNotMatch(output.join(''), /TOKEN|test-secret/);
  }
});

test('a prototype name only receives a trust choice when explicitly configured', async (t) => {
  const { run, read } = setup(t, { profiles: { constructor: remote } });
  const before = read();
  await run(() => assert.fail('missing profile'), { profile: 'toString' });
  assert.equal(read(), before);
  await run(async () => 'text', { profile: 'constructor' });
  assert.deepEqual(JSON.parse(read()).profiles.constructor, { ...remote, kit: 'text' });
});
