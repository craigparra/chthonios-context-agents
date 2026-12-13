import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { KitStore } from '../../src/kit/store.js';
import { packagedKit } from '../../src/kit/packaged.js';
import { Client } from '../../src/mcp/client.js';
import { startFake } from '../mcp/fake-server.js';

const CLI = fileURLToPath(new URL('../../bin/cli.js', import.meta.url));

async function setup(t, options) {
  const fake = await startFake(options);
  t.after(() => fake.close());
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-cli-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const config = path.join(home, 'profiles.json');
  const { baseUrl } = fake;
  fs.writeFileSync(config, JSON.stringify({
    profile: 'main',
    profiles: {
      other: { baseUrl: baseUrl + '/elsewhere', headers: { Authorization: 'Bearer other-secret' } },
      main: { baseUrl, headers: { Authorization: 'Bearer main-secret' } },
      writer: { baseUrl, headers: { Authorization: 'Bearer writer-secret' } },
    },
  }));
  const run = (args, extra) => new Promise((resolve, reject) => {
    const env = { HOME: home, CHTHONIOS_MCP_CONFIG: config, ...extra };
    execFile(process.execPath, [CLI, 'kit', ...args], { cwd: home, env }, (err, stdout, stderr) => {
      if (err && !Number.isInteger(err.code)) return reject(err);
      resolve({ code: err?.code ?? 0, stdout, stderr });
    });
  });
  const posts = () => fake.requests.filter((r) => r.method === 'POST');
  return { run, fake, home, config, posts };
}

test('kit and kit publish help bypass config and require an explicit publish to run', async (t) => {
  const { run, fake, config } = await setup(t);
  fs.writeFileSync(config, 'broken-secret');
  for (const args of [['--help'], ['publish', '-h']]) {
    const help = await run(args);
    assert.equal(help.code, 0, help.stderr);
    assert.match(help.stdout, /kit publish.*--dry-run.*--profile.*--base/);
  }
  for (const args of [[], ['release'], ['publish', '--force'], ['publish', '--profile'], ['publish', 'extra']]) {
    const bad = await run(args);
    assert.equal(bad.code, 2);
    assert.match(bad.stderr, /usage: .*kit publish/);
  }
  const invalid = await run(['publish']);
  assert.equal(invalid.code, 1);
  assert.doesNotMatch(invalid.stderr + invalid.stdout, /secret/);
  assert.equal(fake.requests.length, 0);
});

test('preview honours --base over CHTHONIOS_BASE over profile and withholds credentials', async (t) => {
  const { run, fake, posts } = await setup(t);
  for (const flag of [true, false]) {
    const args = ['publish', '--dry-run', '--profile', 'other'];
    if (flag) args.push('--base', fake.baseUrl);
    const preview = await run(args, { CHTHONIOS_BASE: flag ? fake.baseUrl + '/wrong' : fake.baseUrl });
    assert.equal(preview.code, 0, preview.stderr);
    assert.match(preview.stdout, /dry.run/i);
    assert.ok(preview.stdout.includes(fake.baseUrl));
    assert.match(preview.stdout, /research.*seed/);
    assert.match(preview.stderr, /headers are not sent/);
    assert.doesNotMatch(preview.stderr + preview.stdout, /secret/);
  }
  assert.ok(fake.requests.length > 0);
  assert.equal(posts().length, 0);
  assert.ok(fake.requests.every((r) => !r.headers.authorization && r.url.startsWith('/namespaces/')));
});

test('kit publish seeds all four skills from outside the repo, then repeats without writes', async (t) => {
  const { run, fake, posts } = await setup(t);
  const first = await run(['publish']);
  assert.equal(first.code, 0, first.stderr);
  assert.ok(first.stdout.includes(fake.baseUrl));
  assert.doesNotMatch(first.stdout + first.stderr, /dry.run|secret/i);
  assert.ok(fake.requests.every((r) => r.headers.authorization === 'Bearer main-secret'));
  assert.equal([...fake.store.values()].filter((d) => d.kind === 'Release').length, 4);
  const n = posts().length;
  const repeat = await run(['publish']);
  assert.equal(repeat.code, 0);
  assert.equal(posts().length, n);
  for (const [name, { version }] of packagedKit()) {
    assert.match(first.stdout, new RegExp(`^${name} .*seed.*none.*${version.name}`, 'm'));
    assert.match(repeat.stdout, new RegExp(`^${name} .*unchanged.*${version.name}.*${version.name}`, 'm'));
  }
});

test('a partial refusal reports the failure without echoed credentials, then retries only that release', async (t) => {
  let refuse = true;
  const { run, fake, posts } = await setup(t, {
    refuse(method, url, doc) {
      if (refuse && doc.kind === 'Release' && doc.metadata.name === 'ingest') {
        doc.metadata.name = 'Bearer writer-secret'; // simulate an error body echoing credentials
        return true;
      }
    },
  });
  const args = ['publish', '--profile', 'writer'];
  const partial = await run(args);
  assert.equal(partial.code, 1);
  assert.match(partial.stdout, /ingest .*failed.*403/);
  assert.match(partial.stdout, /research .*seed/);
  assert.doesNotMatch(partial.stdout + partial.stderr, /secret/);
  assert.ok(fake.requests.every((r) => r.headers.authorization === 'Bearer writer-secret'));
  refuse = false;
  const n = posts().length;
  assert.equal((await run(args)).code, 0);
  assert.deepEqual(posts().slice(n).map((r) => JSON.parse(r.body).kind), ['Release']);
});

test('divergence reports the current and proposed versions and leaves the human release in place', async (t) => {
  const { run, fake, home } = await setup(t);
  const store = new KitStore(new Client({ baseUrl: fake.baseUrl }), { cacheDir: path.join(home, 'cache'), command: 'chth-ctx' });
  const dir = fs.mkdtempSync(path.join(home, 'edited-'));
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: research\ndescription: Edited.\n---\n# Research\n');
  const { version } = await store.publish({ name: 'research', dir, change: 'Human edit.' });
  await store.setReleases([{ name: 'research', version }], 'Keep the edit.');
  const conflict = await run(['publish']);
  assert.equal(conflict.code, 0);
  const proposed = packagedKit().get('research').version.name;
  assert.match(conflict.stdout, new RegExp(`research.*diverged.*${version}.*${proposed}.*merge`, 'i'));
  assert.equal((await store.release('research')).version, version);
  assert.ok(await store.version(proposed));
});

test('rejects a credential-bearing target without printing it', async (t) => {
  const { run, fake } = await setup(t);
  const bad = await run(['publish', '--base', fake.baseUrl.replace('//', '//user:url-secret@')]);
  assert.notEqual(bad.code, 0);
  assert.doesNotMatch(bad.stdout + bad.stderr, /secret/);
  assert.equal(fake.requests.length, 0);
});

test('bare query and fragment delimiters are rejected before preview or publish', async (t) => {
  const { run, fake } = await setup(t);
  for (const suffix of ['?', '#']) {
    for (const flags of [[], ['--dry-run']]) {
      const bad = await run(['publish', ...flags, '--base', fake.baseUrl + suffix]);
      assert.equal(bad.code, 2);
      assert.match(bad.stderr, /query or fragment/);
      assert.equal(fake.requests.length, 0);
    }
  }
});

test('short header values do not obscure the target or version names', async (t) => {
  const { run, fake, config } = await setup(t);
  const data = JSON.parse(fs.readFileSync(config));
  data.profiles.main.headers['X-Tenant'] = '1';
  fs.writeFileSync(config, JSON.stringify(data));
  assert.equal((await run(['publish'])).code, 0);
  const { stdout, stderr, code } = await run(['publish', '--dry-run']);
  assert.equal(code, 0, stderr);
  assert.ok(stdout.includes(fake.baseUrl), stdout);
  for (const { version } of packagedKit().values()) {
    assert.ok(stdout.includes(`current=${version.name}  proposed=${version.name}`), stdout);
  }
  assert.doesNotMatch(stdout + stderr, /secret/);
});

test('a missing profile with a prototype name cannot publish to a base override', async (t) => {
  const { run, fake } = await setup(t);
  const bad = await run(['publish', '--profile', 'constructor', '--base', fake.baseUrl]);
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /unknown profile/);
  assert.equal(fake.requests.length, 0);
});

test('unverified references cannot reflect header values as the current version', async (t) => {
  const { run, fake, config } = await setup(t);
  const data = JSON.parse(fs.readFileSync(config));
  data.profiles.main.headers['X-Token'] = 'writer-secret';
  data.profiles.main.headers['X-Key'] = 'deadbeef1234';
  fs.writeFileSync(config, JSON.stringify(data));
  assert.equal((await run(['publish'])).code, 0);
  const release = [...fake.store.values()].find((d) => d.kind === 'Release');
  for (const ref of ['writer-secret-0123456789ab', `${release.metadata.name}-deadbeef1234`]) {
    release.spec.kit.releases.name = ref;
    const { stdout, stderr, code } = await run(['publish', '--dry-run']);
    assert.equal(code, 1);
    assert.doesNotMatch(stdout + stderr, /writer-secret|deadbeef1234/);
    assert.match(stdout, /failed +current=unknown/);
  }
});
