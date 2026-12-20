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
  assert.doesNotMatch(invalid.stderr + invalid.stdout, /secret(?!ary)/);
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
    assert.doesNotMatch(preview.stderr + preview.stdout, /secret(?!ary)/);
  }
  assert.ok(fake.requests.length > 0);
  assert.equal(posts().length, 0);
  assert.ok(fake.requests.every((r) => !r.headers.authorization && r.url.startsWith('/namespaces/')));
});

test('kit publish seeds all five skills from outside the repo, then repeats without writes', async (t) => {
  const { run, fake, posts } = await setup(t);
  const first = await run(['publish']);
  assert.equal(first.code, 0, first.stderr);
  assert.ok(first.stdout.includes(fake.baseUrl));
  assert.doesNotMatch(first.stdout + first.stderr, /dry.run|secret(?!ary)/i);
  assert.ok(fake.requests.every((r) => r.headers.authorization === 'Bearer main-secret'));
  assert.equal([...fake.store.values()].filter((d) => d.kind === 'Release').length, 5);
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
  assert.doesNotMatch(partial.stdout + partial.stderr, /secret(?!ary)/);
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
  assert.doesNotMatch(bad.stdout + bad.stderr, /secret(?!ary)/);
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
  assert.doesNotMatch(stdout + stderr, /secret(?!ary)/);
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

function folder(home, name, files) {
  const dir = path.join(home, name);
  for (const [file, data] of Object.entries(files)) {
    const target = path.join(dir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  }
  return dir;
}

const skill = '---\nname: review-api\ndescription: Review API contracts.\n---\nRun {{CLI}} check.\n';

async function ok(run, ...args) {
  const result = await run(args);
  assert.equal(result.code, 0, JSON.stringify({ args, ...result }));
  return result.stdout;
}

function versionIn(out, name) {
  const match = out.match(new RegExp('\\b' + name + '-[a-f0-9]{12}\\b'));
  assert.ok(match, out);
  return match[0];
}

test('custom publish previews only the chosen folder and leaves the version unreleased', async t => {
  const { run, home, fake, posts } = await setup(t);
  folder(home, 'review-api', { 'SKILL.md': skill, 'references/a.md': 'Example', '.env': 'private' });
  const args = ['publish', './review-api', '--profile', 'writer'];
  const preview = await ok(run, ...args, '--dry-run');
  const version = versionIn(preview, 'review-api');
  assert.match(preview, /dry run/i);
  assert.match(preview, /added.*SKILL.md/);
  assert.match(preview, /added.*references\/a.md/);
  assert.match(preview, /ignored.*\.env/);
  assert.doesNotMatch(preview, /private|secret|ingest|reconcile/);
  assert.equal(posts().length, 0);
  const published = await ok(run, ...args, '--change', 'Initial review');
  assert.equal(versionIn(published, 'review-api'), version);
  assert.match(published, /draft/i);
  assert.ok(fake.requests.every(r => r.headers.authorization === 'Bearer writer-secret'));
  assert.equal([...fake.store.values()].filter(r => r.kind === 'Release').length, 0);
  assert.equal([...fake.store.values()].filter(r => r.kind === 'Version').length, 1);
  const count = posts().length;
  assert.match(await ok(run, ...args, '--change', 'Retry'), /existing/i);
  assert.equal(posts().length, count);
});

test('a piped preview includes the final file even after a large description', async t => {
  const { run, home } = await setup(t);
  folder(home, 'large', { 'SKILL.md': `---\ndescription: ${'x'.repeat(512 * 1024)}\n---\n`, 'z.md': 'last' });
  const output = await ok(run, 'publish', 'large', '--dry-run');
  assert.ok(output.endsWith('added  z.md\n'), `Only ${output.length} bytes received`);
});

test('custom versions can be reviewed, released, revised, rolled back and retired', async t => {
  const { run, home, fake, posts } = await setup(t);
  folder(home, 'review-api', { 'SKILL.md': skill, 'scripts/check.js': 'original' });
  const draft = versionIn(await ok(run, 'publish', './review-api', '--change', 'First'), 'review-api');
  assert.doesNotMatch(await ok(run, 'list'), /review-api/);
  assert.match(await ok(run, 'list'), /packaged/);
  const readDraft = await ok(run, 'pull', 'review-api', 'scratch', '--version', draft);
  assert.ok(readDraft.includes(draft));
  assert.equal(fs.readFileSync(path.join(home, 'scratch/SKILL.md'), 'utf8'), skill);
  const release = ['release', draft, '--reason', 'Approved by owner'];
  assert.match(await ok(run, ...release), /released/i);
  const list = await ok(run, 'list', 'contracts', '--type', 'Skill');
  assert.match(list, /server/);
  assert.match(list, /Review API contracts/);
  assert.ok(list.includes(draft));
  assert.doesNotMatch(list, /reconcile/);
  const before = posts().length;
  assert.match(await ok(run, ...release), /unchanged/i);
  assert.ok((await ok(run, 'pull', 'review-api', './working copy')).includes(draft));
  const local = path.join(home, 'working copy/scripts/check.js');
  fs.writeFileSync(local, 'changed');
  assert.equal((await run(['pull', 'review-api', './working copy'])).code, 1);
  assert.equal(fs.readFileSync(local, 'utf8'), 'changed');
  const publish = ['publish', './working copy', '--name', 'review-api'];
  const missing = await run([...publish, '--change', 'No parent']);
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /revises/);
  const revision = [...publish, '--revises', draft];
  assert.match(await ok(run, ...revision, '--dry-run'), /changed.*scripts\/check.js/);
  assert.equal(posts().length, before);
  const next = versionIn(await ok(run, ...revision, '--change', 'Revise script'), 'review-api');
  assert.notEqual(draft, next);
  assert.ok((await ok(run, 'list')).includes(draft));
  await ok(run, 'release', next, '--reason', 'Revised');
  assert.ok((await ok(run, 'list')).includes(next));
  await ok(run, ...release);
  assert.ok((await ok(run, 'list')).includes(draft));
  assert.match(await ok(run, 'retire', 'review-api', '--reason', 'Superseded'), /retired/i);
  assert.doesNotMatch(await ok(run, 'list'), /review-api/);
  assert.equal((await run(['pull', 'review-api', 'retired'])).code, 1);
  assert.equal([...fake.store.values()].filter(r => r.kind === 'Version').length, 2);
});

test('release and pull reject a different valid version returned for the requested name', async t => {
  const { run, home, fake, posts } = await setup(t);
  folder(home, 'review-api', { 'SKILL.md': skill });
  const first = versionIn(await ok(run, 'publish', 'review-api', '--change', 'First'), 'review-api');
  folder(home, 'review-api', { 'SKILL.md': skill + 'Extra instructions.' });
  const second = versionIn(await ok(run, 'publish', 'review-api', '--revises', first, '--change', 'Next'), 'review-api');
  const versions = [...fake.store.values()].filter(r => r.kind === 'Version');
  versions.find(r => r.metadata.name === first).toJSON = () => versions.find(r => r.metadata.name === second);
  const before = posts().length;
  for (const args of [['release', first, '--reason', 'Reviewed'], ['pull', 'review-api', 'out', '--version', first]]) {
    const result = await run(args);
    assert.equal(result.code, 1, result.stdout);
    assert.match(result.stderr, /different Version/);
  }
  assert.equal(posts().length, before);
  assert.equal(fs.existsSync(path.join(home, 'out')), false);
});

test('retirement does not print an unverified release reference', async t => {
  const { run, fake, config } = await setup(t);
  const data = JSON.parse(fs.readFileSync(config));
  data.profiles.main.headers['X-Key'] = 'deadbeef1234';
  fs.writeFileSync(config, JSON.stringify(data));
  await ok(run, 'publish');
  const release = [...fake.store.values()].find(r => r.kind === 'Release' && r.metadata.name === 'ingest');
  release.spec.kit.releases.name = 'ingest-deadbeef1234';
  const result = await run(['retire', 'ingest', '--reason', 'Broken release']);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /ingest retired/);
  assert.doesNotMatch(result.stdout + result.stderr, /deadbeef1234/);
});

test('custom kit commands reject ambiguous or incomplete arguments before writing', async t => {
  const { run, fake } = await setup(t);
  for (const args of [
    ['publish', '--change', 'missing folder'], ['publish', '--name', 'example', '--dry-run'],
    ['publish', '', '--dry-run'], ['publish', '.', '--change', '  '], ['publish', 'a', 'b', '--dry-run'],
    ['publish', '.', '--type', 'Other', '--dry-run'], ['publish', '.', '--name', 'a', '--name', 'b', '--dry-run'],
    ['publish', '.', '--requires', 'ingest', '--clear-requires', '--dry-run'],
    ['publish', '.', '--runtime', 'node', '--clear-runtime', '--dry-run'],
    ['release', 'review-api', '--reason', 'no version'], ['release', 'review-api-0123456789ab'],
    ['retire', 'review-api', '--reason', ' '], ['pull', 'a'], ['list', '--change', 'unexpected'],
  ]) {
    const bad = await run(args);
    assert.equal(bad.code, 2, JSON.stringify({ args, ...bad }));
  }
  for (const cmd of ['list', 'pull', 'release', 'retire']) {
    assert.match(await ok(run, cmd, '--help'), new RegExp('kit ' + cmd));
  }
  assert.equal(fake.requests.length, 0);
});

test('hook handlers and personas use the same item definitions and explicit releases as MCP', async t => {
  const { run, home, fake, posts } = await setup(t);
  const root = folder(home, 'guard', { 'scripts/main.js': 'throw Error("never run at publish")' });
  folder(home, 'reviewer', { 'PERSONA.md': '---\ndescription: Independent reviewer.\n---\n# Reviewer\n' });
  const handler = ['publish', root, '--type', 'HookHandler', '--description', 'Check writes.',
    '--main', 'scripts/main.js', '--event', 'PreToolUse', '--matcher', '^Write$',
    '--runtime', 'node', '--requires', 'ingest', '--requires', 'PersonaProfile/reviewer', '--change', 'Initial'];
  const preview = versionIn(await ok(run, ...handler, '--dry-run'), 'guard');
  assert.equal(posts().length, 0);
  assert.ok((await ok(run, ...handler)).includes(preview));
  const persona = versionIn(await ok(run, 'publish', 'reviewer', '--type', 'PersonaProfile', '--change', 'Initial'), 'reviewer');
  const store = new KitStore(new Client({ baseUrl: fake.baseUrl, headers: {} }), { cacheDir: home, command: 'test' });
  const { def } = await store.version(preview);
  assert.equal(def.main, 'scripts/main.js');
  assert.equal(def.event, 'PreToolUse');
  assert.equal(def.matcher, '^Write$');
  assert.deepEqual(def.runtime, ['node']);
  assert.deepEqual(new Set(def.requires), new Set(['Skill/ingest', 'PersonaProfile/reviewer']));
  for (const v of [preview, persona]) await ok(run, 'release', v, '--reason', 'Approved');
  const hooks = await ok(run, 'list', '--type', 'HookHandler');
  assert.ok(hooks.includes(preview));
  assert.ok(!hooks.includes(persona));
  assert.ok((await ok(run, 'pull', 'reviewer', 'out')).includes(persona));
  assert.ok(fs.existsSync(path.join(home, 'out/PERSONA.md')));
});

async function publishGuard(run, home) {
  folder(home, 'guard', { 'guard.cjs': '// Do nothing' });
  return versionIn(await ok(run, 'publish', 'guard', '--type', 'HookHandler', '--description', 'Review writes',
    '--main', 'guard.cjs', '--event', 'PreToolUse', '--matcher', '^Write$', '--runtime', 'node',
    '--requires', 'ingest', '--change', 'Initial'), 'guard');
}

test('preview and pull expose effective metadata even for a change with no file edits', async t => {
  const { run, home, posts } = await setup(t);
  const first = await publishGuard(run, home);
  const before = posts().length;
  const pulled = await ok(run, 'pull', 'guard', 'copy', '--version', first);
  const preview = await ok(run, 'publish', 'guard', '--revises', first, '--event', 'PostToolUse', '--dry-run');
  assert.match(pulled, /event=PreToolUse/);
  assert.match(preview, /event=PostToolUse/);
  for (const text of [pulled, preview]) {
    for (const field of ['main=guard.cjs', 'matcher=^Write$', 'requires=Skill/ingest', 'runtime=node']) {
      assert.ok(text.includes(field), text);
    }
  }
  assert.match(preview, /same.*guard.cjs/);
  assert.equal(posts().length, before);
});

test('revisions can clear the last inherited items, runtime programs and matcher', async t => {
  const { run, home, fake } = await setup(t);
  const first = await publishGuard(run, home);
  const revised = versionIn(await ok(run, 'publish', 'guard', '--revises', first, '--clear-requires',
    '--clear-runtime', '--matcher', '', '--change', 'Standalone'), 'guard');
  const store = new KitStore(new Client({ baseUrl: fake.baseUrl }), { cacheDir: home, command: 'test' });
  assert.notEqual(first, revised);
  const { def } = await store.version(revised);
  assert.equal(def.requires, undefined);
  assert.equal(def.runtime, undefined);
  assert.equal(def.matcher, undefined);
  assert.equal(def.event, 'PreToolUse');
});

test('pull refuses an incomplete text export and all item commands respect base and the profile', async t => {
  const { run, home, config, fake } = await setup(t);
  const data = JSON.parse(fs.readFileSync(config));
  data.profiles.other.kit = 'text';
  fs.writeFileSync(config, JSON.stringify(data));
  folder(home, 'review-api', { 'SKILL.md': skill, 'scripts/example.js': 'original' });
  const flags = ['--profile', 'other', '--base', fake.baseUrl];
  const v = versionIn(await ok(run, 'publish', 'review-api', '--change', 'New', ...flags), 'review-api');
  await ok(run, 'release', v, '--reason', 'Approved', ...flags);
  assert.ok((await ok(run, 'list', ...flags)).includes(v));
  const pull = await run(['pull', 'review-api', './incomplete', ...flags]);
  assert.equal(pull.code, 1);
  assert.match(pull.stderr, /text.*full/i);
  assert.equal(fs.existsSync(path.join(home, 'incomplete')), false);
  await ok(run, 'retire', 'review-api', '--reason', 'Done', ...flags);
  assert.ok(fake.requests.every(r => !r.headers.authorization));
});

test('failed custom operations report the failed request without reflected secrets', async t => {
  const { run, home, posts } = await setup(t, { htmlErrorFor: () => 403 });
  folder(home, 'review-api', { 'SKILL.md': skill });
  for (const args of [['publish', 'review-api', '--change', 'First'], ['release', 'review-api-0123456789ab', '--reason', 'First'],
    ['pull', 'review-api', 'work'], ['retire', 'review-api', '--reason', 'Inactive']]) {
    const r = await run(args);
    assert.equal(r.code, 1, r.stderr);
    assert.match(r.stderr, /403/);
    assert.doesNotMatch(r.stderr + r.stdout, /secret(?!ary)|<html|request failed:.*at /i);
  }
  assert.equal(posts().length, 0);
});

test('list and pull identify packaged fallback without leaking a failed service response', async t => {
  const { run, home } = await setup(t, { htmlErrorFor: () => 403 });
  for (const args of [['list'], ['pull', 'ingest', 'fallback']]) {
    const result = await run(args);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /packaged/);
    assert.match(result.stderr, /403/);
    assert.doesNotMatch(result.stderr + result.stdout, /<html|secret(?!ary)/);
  }
  assert.match(fs.readFileSync(path.join(home, 'fallback/SKILL.md'), 'utf8'), /{{CLI}}/);
});
