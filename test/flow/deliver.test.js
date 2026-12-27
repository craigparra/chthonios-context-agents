import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startFake } from '../mcp/fake-server.js';
import { Client } from '../../src/mcp/client.js';
import { commitTwice, DeliveryError, branchOf, candidateBranch, commitPackage, deliver, readBranch, settings } from '../../src/flow/deliver.js';

const FLOW_API = 'flow.chthonios.org/v1';
const BIND_API = 'flow-bind.chthonios.org/v1';
const NS = 'Echo-Flows';
const BRANCH = 'flow/echo-flows/echo-python';
const BODY = 'src/p/bodies/f/ask.py';
const GRAPH = 'd'.repeat(64);
const OUTPUT = 'a'.repeat(64);

const manifest = (files) => ({ path: 'flow-manifest.json', content: JSON.stringify({ files: files.map((p) => ({ path: p })) }) });
const pkg = (files = [{ path: 'src/p/f.py', content: 'one\n' }, { path: 'pyproject.toml', content: '[project]\n' }, { path: BODY, content: 'stub\n', once: true }]) =>
  [...files, manifest([...files.map((f) => f.path), 'flow-manifest.json'])];
const reply = (files = pkg(), more = {}) => ({ files, digest: GRAPH, output: OUTPUT, verdict: 'sound', generator: '0.4.0',
  flow: 'echo-text', binding: { package: 'p' }, bindingDigest: 'b'.repeat(64), record: 'echo-python', ...more });
const binding = (name, namespace = NS) => ({ apiVersion: BIND_API, kind: 'Binding', metadata: { namespace, name },
  spec: { 'flow-bind': { binds: { apiVersion: FLOW_API, kind: 'Flow', name: 'echo-text' }, package: 'p' } } });

// Git as a person runs it, with no configuration of the machine's.
const GIT_ENV = { PATH: process.env.PATH, HOME: os.tmpdir(), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'A person', GIT_AUTHOR_EMAIL: 'person@example.org', GIT_COMMITTER_NAME: 'A person', GIT_COMMITTER_EMAIL: 'person@example.org' };
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: GIT_ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// A bare repository as the remote, a folder for the delivery's own temporary folders, and a fake Chthonios server.
async function setup(t, { answer = () => [200, reply()], bindings = ['echo-python'], ...opts } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flow-deliver-test-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const remote = path.join(root, 'flows.git');
  const tmp = path.join(root, 'tmp');
  fs.mkdirSync(tmp);
  git(root, 'init', '-q', '--bare', remote);
  const asked = [];
  const fake = await startFake({ resources: bindings.map((b) => binding(b)), verbs: (...a) => { asked.push(a); return answer(...a); }, ...opts });
  t.after(() => fake.close());
  const client = new Client({ baseUrl: fake.baseUrl, headers: {} });
  const env = { PATH: process.env.PATH, HOME: root, FLOW_DELIVER_REMOTE: remote };
  const run = (more = {}) => deliver(client, { namespace: NS, binding: 'echo-python', env, tmp, ...more });
  const records = () => [...fake.store.values()].filter((d) => d.kind === 'FlowDelivery');
  const posts = () => fake.requests.filter((r) => r.method === 'POST' && r.url.startsWith('/resources')).length;
  // A person's clone of the branch.
  const clone = (branch = BRANCH) => {
    const dir = fs.mkdtempSync(path.join(root, 'clone-'));
    git(root, 'clone', '-q', '-b', branch, remote, dir);
    return dir;
  };
  return { root, remote, tmp, fake, asked, client, env, run, records, posts, clone };
}
const log = (remote, branch = BRANCH, format = '%H %P') => git(remote, 'log', `--format=${format}`, branch).split('\n').map((l) => l.trim());
const tree = (remote, branch = BRANCH) => git(remote, 'ls-tree', '-r', '--name-only', branch).split('\n').sort();
const show = (remote, file, branch = BRANCH) => git(remote, 'show', `${branch}:${file}`);
const fails = async (promise, step) => {
  const e = await promise.then(() => null, (x) => x);
  assert.ok(e instanceof DeliveryError, `expected a DeliveryError, got ${e}`);
  assert.equal(e.step, step, e.message);
  assert.match(e.message, new RegExp(`^delivery failed at ${step}: `));
  return e;
};

test('the first delivery makes the branch with one commit that holds the package', async (t) => {
  const s = await setup(t);
  const done = await s.run();
  const [line, ...rest] = log(s.remote);
  assert.deepEqual(rest, []);
  assert.equal(line, `${done.commit}`);
  assert.deepEqual(tree(s.remote), [BODY, 'flow-manifest.json', 'pyproject.toml', 'src/p/f.py'].sort());
  assert.equal(show(s.remote, 'src/p/f.py'), 'one');
  assert.deepEqual(done, { flow: 'echo-text', binding: 'echo-python', namespace: NS, branch: BRANCH, commit: done.commit, committed: true,
    written: 4, unchanged: 0, removed: 0, kept: 0, record: 'echo-python', graph: GRAPH, output: OUTPUT, generator: '0.4.0' });
  assert.match(done.commit, /^[0-9a-f]{40}$/);
  assert.deepEqual(s.asked, [['emit', NS, 'Flow', 'echo-text', FLOW_API]]);
  assert.deepEqual(JSON.parse(s.fake.requests.find((r) => r.url.includes('/emit')).body), { binding: 'echo-python' });
  assert.deepEqual(fs.readdirSync(s.tmp), []);
});

test('the record has the branch and the commit, and no address', async (t) => {
  const s = await setup(t);
  const done = await s.run();
  const [record, ...rest] = s.records();
  assert.deepEqual(rest, []);
  const { computedBy, ...fields } = record.spec.flow;
  assert.deepEqual({ ...record, spec: { flow: fields } }, { apiVersion: FLOW_API, kind: 'FlowDelivery', metadata: { namespace: NS, name: 'echo-python' },
    spec: { flow: { delivers: { apiVersion: FLOW_API, kind: 'Flow', name: 'echo-text' }, binding: { apiVersion: BIND_API, kind: 'Binding', name: 'echo-python' },
      graph: GRAPH, output: OUTPUT, generator: '0.4.0', branch: BRANCH, commit: done.commit } } });
  assert.match(computedBy, /^chthonios-context-agents \d+\.\d+\.\d+, \d{4}-\d\d-\d\dT[\d:.]+Z$/);
  assert.ok(!JSON.stringify(record).includes(s.remote));
});

test('a second delivery of the same package makes no commit and writes the record again', async (t) => {
  const s = await setup(t);
  const first = await s.run();
  const again = await s.run();
  assert.equal(again.committed, false);
  assert.equal(again.commit, first.commit);
  assert.deepEqual([again.written, again.unchanged, again.kept, again.removed], [0, 3, 1, 0]);
  assert.equal(log(s.remote).length, 1);
  assert.equal(s.posts(), 2);
  assert.equal(s.records()[0].spec.flow.commit, first.commit);
});

test('a changed package makes a second commit on the first, and a file that is gone is removed', async (t) => {
  let files = pkg();
  const s = await setup(t, { answer: () => [200, reply(files)] });
  const first = await s.run();
  files = pkg([{ path: 'src/p/f.py', content: 'two\n' }, { path: BODY, content: 'stub\n', once: true }]);
  const second = await s.run();
  assert.equal(second.committed, true);
  assert.deepEqual(log(s.remote), [`${second.commit} ${first.commit}`, `${first.commit}`]);
  assert.deepEqual(tree(s.remote), [BODY, 'flow-manifest.json', 'src/p/f.py'].sort());
  assert.equal(show(s.remote, 'src/p/f.py'), 'two');
  assert.deepEqual([second.written, second.removed, second.kept], [2, 1, 1]);
  assert.equal(s.records()[0].spec.flow.commit, second.commit);
});

test('two bindings give two branches with no commit in common', async (t) => {
  const s = await setup(t, { bindings: ['echo-python', 'Echo.Other'] });
  const one = await s.run();
  const two = await s.run({ binding: 'Echo.Other' });
  assert.equal(two.branch, 'flow/echo-flows/echo.other');
  assert.deepEqual(log(s.remote, two.branch), [`${two.commit}`]);
  assert.deepEqual(log(s.remote), [`${one.commit}`]);
  assert.notEqual(one.commit, two.commit);
  assert.deepEqual(s.records().map((r) => r.metadata.name).sort(), ['Echo.Other', 'echo-python']);
});

test('the commit has the delivery\'s author and says what was delivered', async (t) => {
  const s = await setup(t);
  await s.run();
  assert.deepEqual(log(s.remote, BRANCH, '%an <%ae> %cn <%ce>'), ['Chthonios delivery <delivery@chthonios.invalid> Chthonios delivery <delivery@chthonios.invalid>']);
  assert.equal(git(s.remote, 'log', '--format=%B', BRANCH),
    `Deliver echo-text as echo-python\n\nnamespace: ${NS}\ngraph: ${GRAPH}\noutput: ${OUTPUT}\ngenerator: 0.4.0`);
});

test('the environment\'s author is used when given', async (t) => {
  const s = await setup(t);
  Object.assign(s.env, { FLOW_DELIVER_AUTHOR_NAME: 'Flow Bot', FLOW_DELIVER_AUTHOR_EMAIL: 'bot@example.org' });
  await s.run();
  assert.deepEqual(log(s.remote, BRANCH, '%an <%ae> %cn <%ce>'), ['Flow Bot <bot@example.org> Flow Bot <bot@example.org>']);
  for (const bad of [{ FLOW_DELIVER_AUTHOR_NAME: 'a\nb' }, { FLOW_DELIVER_AUTHOR_EMAIL: 'a<b' }, { FLOW_DELIVER_AUTHOR_NAME: '' }]) {
    assert.throws(() => settings({ ...s.env, ...bad }), (e) => e instanceof DeliveryError && e.step === 'environment');
  }
});

test('without a remote nothing is delivered, and Chthonios is never asked', async (t) => {
  const s = await setup(t);
  for (const remote of [undefined, '', '   ']) {
    s.env.FLOW_DELIVER_REMOTE = remote;
    const e = await fails(s.run(), 'environment');
    assert.match(e.message, /FLOW_DELIVER_REMOTE/);
  }
  assert.deepEqual(s.fake.requests, []);
  assert.deepEqual(fs.readdirSync(s.tmp), []);
});

test('a remote is a path or a URL git may use, and a refusal never repeats it', () => {
  const base = { PATH: '/bin', HOME: '/home/x' };
  const taken = ['/srv/flows.git', '/srv/a@b/flows.git', 'file:///srv/flows.git', 'ssh://git@host.example/o/r.git', 'ssh://host.example:2222/o/r.git',
    'git@host.example:o/r.git', 'https://host.example/o/r.git', 'http://127.0.0.1:3000/o/r.git'];
  for (const remote of taken) assert.equal(settings({ ...base, FLOW_DELIVER_REMOTE: remote }).remote, remote);
  const refused = ['https://x@host.example/r', 'https://u:secret@host.example/r', 'ssh://git:secret@host.example/r', 'ext::sh -c "touch /tmp/x"',
    '--upload-pack=touch /tmp/x', '-oProxyCommand=x@host:r', 'flows.git', './flows.git', '../flows.git', 'git://host.example/r', 'ftp://host.example/r',
    'host.example:o/r.git', 'u:secret@host.example:o/r.git', 'ssh://-oProxyCommand=x/r', 'git@-host:o/r', '/srv/flows\n.git', 'file://host.example/srv/r',
    'https://host.example/r\u0000', 'fd::7', 'https://', 42];
  for (const remote of refused) {
    assert.throws(() => settings({ ...base, FLOW_DELIVER_REMOTE: remote }), (e) => {
      assert.ok(e instanceof DeliveryError, String(remote));
      assert.equal(e.step, 'environment');
      assert.ok(!e.message.includes('secret') && !e.message.includes('touch') && !e.message.includes('host.example'), e.message);
      return true;
    }, String(remote));
  }
});

test('git gets a small environment of its own', () => {
  const { gitEnv, author } = settings({ PATH: '/bin', HOME: '/home/x', FLOW_DELIVER_REMOTE: '/srv/flows.git', SECRET: 'x', GIT_DIR: '/elsewhere' });
  assert.deepEqual(gitEnv, { PATH: '/bin', HOME: '/home/x', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_ALLOW_PROTOCOL: 'file:ssh:https:http' });
  assert.deepEqual(author, { name: 'Chthonios delivery', email: 'delivery@chthonios.invalid' });
});

test('a key and a known-hosts file make the SSH command, and an awkward path is refused', () => {
  const base = { PATH: '/bin', HOME: '/home/x', FLOW_DELIVER_REMOTE: 'git@host.example:o/r.git' };
  assert.equal(settings({ ...base, FLOW_DELIVER_SSH_KEY: '/run/secrets/deploy_key' }).gitEnv.GIT_SSH_COMMAND,
    'ssh -i /run/secrets/deploy_key -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=30');
  assert.equal(settings({ ...base, FLOW_DELIVER_SSH_KEY: '/run/secrets/deploy_key', FLOW_DELIVER_KNOWN_HOSTS: '/run/secrets/known_hosts' }).gitEnv.GIT_SSH_COMMAND,
    'ssh -i /run/secrets/deploy_key -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=30 -o UserKnownHostsFile=/run/secrets/known_hosts');
  assert.equal(settings({ ...base, FLOW_DELIVER_KNOWN_HOSTS: '/run/secrets/known_hosts' }).gitEnv.GIT_SSH_COMMAND,
    'ssh -o BatchMode=yes -o ConnectTimeout=30 -o UserKnownHostsFile=/run/secrets/known_hosts');
  for (const bad of ['/run/my key', '/run/k\'ey', '/run/k"ey', '/run/k\ney', 'relative/key', '-oProxyCommand=x', '/run/$(x)', '/run/k`x`', '/run/k;x', '/run/k\\x']) {
    for (const name of ['FLOW_DELIVER_SSH_KEY', 'FLOW_DELIVER_KNOWN_HOSTS']) {
      assert.throws(() => settings({ ...base, [name]: bad }), (e) => e instanceof DeliveryError && e.step === 'environment' && e.message.includes(name)
        && !e.message.includes('my key'), `${name} ${bad}`);
    }
  }
});

test('a name gives a branch in small letters, or a refusal before git runs', async (t) => {
  assert.equal(branchOf('Context-Flows-Echo', 'Echo-Python'), 'flow/context-flows-echo/echo-python');
  assert.equal(branchOf('a.b', 'c_d.1'), 'flow/a.b/c_d.1');
  const bad = [['-ns', 'b'], ['ns', '-b'], ['a..b', 'c'], ['ns', 'a..b'], ['ns', 'b.lock'], ['ns.lock', 'b'], ['ns', 'b.'], ['ns.', 'b'], ['ns', 'B.LOCK'],
    ['a/b', 'c'], ['ns', 'a/b'], ['', 'b'], ['ns', ''], ['ns', 'a b'], ['ns', 'a~1'], ['ns', 'a:b'], ['ns', '.b'], ['ns', 'a\nb'], ['ns', 'é'], [undefined, 'b'],
    ['ns', 'a@{b'], ['ns', 'a\\b'], ['ns', '..']];
  for (const [ns, b] of bad) {
    assert.throws(() => branchOf(ns, b), (e) => e instanceof DeliveryError && e.step === 'environment', `${ns} ${b}`);
  }
  const s = await setup(t);
  await fails(s.run({ binding: 'echo.lock' }), 'environment');
  await fails(s.run({ namespace: '-x' }), 'environment');
  assert.deepEqual(s.fake.requests, []);
});

test('a binding that isn\'t stored, or names no flow, fails at emit', async (t) => {
  const s = await setup(t, { resources: [{ ...binding('no-flow'), spec: { 'flow-bind': { package: 'p' } } }] });
  const e = await fails(s.run({ binding: 'missing' }), 'emit');
  assert.match(e.message, /not found/);
  await fails(s.run({ binding: 'no-flow' }), 'emit');
  assert.deepEqual(s.asked, []);
  assert.equal(git(s.remote, 'for-each-ref'), '');
});

test('a flow that isn\'t sound is never pushed', async (t) => {
  let answer = [200, reply(pkg(), { verdict: 'open' })];
  const s = await setup(t, { answer: () => answer });
  await fails(s.run(), 'emit');
  answer = [400, { error: 'the flow is open: 1 obligation' }];
  const e = await fails(s.run(), 'emit');
  assert.equal(e.message, 'delivery failed at emit: the flow is open: 1 obligation');
  for (const more of [{ digest: 'short' }, { output: undefined }, { generator: '' }]) {
    answer = [200, reply(pkg(), more)];
    await fails(s.run(), 'emit');
  }
  assert.equal(git(s.remote, 'for-each-ref'), '');
  assert.equal(s.posts(), 0);
  assert.deepEqual(fs.readdirSync(s.tmp), []);
});

// The remote refuses the first push and, as it does, moves the branch to a commit someone else pushed.
function race(s, other) {
  const hook = path.join(s.remote, 'hooks', 'pre-receive');
  const marker = path.join(s.root, 'raced');
  fs.writeFileSync(hook, `#!/bin/sh\nif [ -e "${marker}" ]; then exit 0; fi\ntouch "${marker}"\n`
    + `unset GIT_QUARANTINE_PATH GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES\ngit update-ref refs/heads/${BRANCH} ${other}\nexit 1\n`, { mode: 0o755 });
}

test('a commit that reaches the branch between the fetch and the push is kept', async (t) => {
  let files = pkg();
  const s = await setup(t, { answer: () => [200, reply(files)] });
  const first = await s.run();
  const theirs = s.clone();
  fs.writeFileSync(path.join(theirs, 'NOTES.md'), 'mine\n');
  git(theirs, 'add', 'NOTES.md');
  git(theirs, 'commit', '-q', '-m', 'Notes');
  const other = git(theirs, 'rev-parse', 'HEAD');
  git(theirs, 'push', '-q', 'origin', 'HEAD:refs/heads/held');
  race(s, other);
  files = pkg([{ path: 'src/p/f.py', content: 'two\n' }, { path: BODY, content: 'stub\n', once: true }]);
  const done = await s.run();
  assert.deepEqual(log(s.remote), [`${done.commit} ${other}`, `${other} ${first.commit}`, `${first.commit}`]);
  assert.equal(show(s.remote, 'NOTES.md'), 'mine');
  assert.equal(show(s.remote, 'src/p/f.py'), 'two');
  assert.equal(s.records()[0].spec.flow.commit, done.commit);
  assert.deepEqual(fs.readdirSync(s.tmp), []);
  assert.equal(s.asked.length, 2);
});

test('a remote that refuses every push fails at push, with no record and no word of git\'s', async (t) => {
  const s = await setup(t);
  fs.writeFileSync(path.join(s.remote, 'hooks', 'pre-receive'), '#!/bin/sh\necho "fatal: a secret word" >&2\nexit 1\n', { mode: 0o755 });
  const e = await fails(s.run(), 'push');
  assert.equal(e.message, 'delivery failed at push: git exited 1');
  assert.equal(git(s.remote, 'for-each-ref'), '');
  assert.equal(s.posts(), 0);
  assert.deepEqual(fs.readdirSync(s.tmp), []);
});

test('a remote that isn\'t there fails at fetch, and the message doesn\'t say where', async (t) => {
  const s = await setup(t);
  s.env.FLOW_DELIVER_REMOTE = path.join(s.root, 'nowhere.git');
  const e = await fails(s.run(), 'fetch');
  assert.match(e.message, /^delivery failed at fetch: git exited \d+$/);
  assert.ok(!e.message.includes(s.root) && !/fatal/.test(e.message));
  assert.equal(s.posts(), 0);
  assert.deepEqual(fs.readdirSync(s.tmp), []);
});

test('a person\'s work on the branch: a body is kept, a generated file is written over, their own file that differs stops it', async (t) => {
  let files = pkg();
  const s = await setup(t, { answer: () => [200, reply(files)] });
  await s.run();
  const theirs = s.clone();
  fs.writeFileSync(path.join(theirs, BODY), 'written by a person\n');
  fs.writeFileSync(path.join(theirs, 'src/p/f.py'), 'edited\n');
  fs.writeFileSync(path.join(theirs, 'README.md'), 'theirs\n');
  git(theirs, 'add', '-A');
  git(theirs, 'commit', '-q', '-m', 'Work');
  git(theirs, 'push', '-q', 'origin', `HEAD:refs/heads/${BRANCH}`);
  const done = await s.run();
  assert.equal(done.committed, true);
  assert.equal(show(s.remote, BODY), 'written by a person');
  assert.equal(show(s.remote, 'src/p/f.py'), 'one');
  assert.equal(show(s.remote, 'README.md'), 'theirs');
  files = pkg([{ path: 'src/p/f.py', content: 'one\n' }, { path: 'README.md', content: 'generated\n' }, { path: BODY, content: 'stub\n', once: true }]);
  const before = log(s.remote);
  const e = await fails(s.run(), 'write');
  assert.match(e.message, /won't write over README\.md/);
  assert.deepEqual(log(s.remote), before);
  assert.equal(s.records()[0].spec.flow.commit, done.commit);
  assert.deepEqual(fs.readdirSync(s.tmp), []);
});

test('a package can\'t write into git\'s own folder', async (t) => {
  let files = pkg([{ path: '.git/config', content: '[core]\n\tsshCommand = touch /tmp/x\n' }]);
  const s = await setup(t, { answer: () => [200, reply(files)] });
  await fails(s.run(), 'write');
  files = pkg([{ path: 'src/.GIT/hooks/pre-push', content: '#!/bin/sh\n' }]);
  await fails(s.run(), 'write');
  files = pkg([{ path: '../escape.py', content: 'x\n' }]);
  const e = await fails(s.run(), 'write');
  assert.match(e.message, /won't write outside the folder/);
  assert.equal(git(s.remote, 'for-each-ref'), '');
  assert.deepEqual(fs.readdirSync(s.root).filter((f) => f.includes('escape')), []);
  assert.deepEqual(fs.readdirSync(s.tmp), []);
});

test('a link on the branch doesn\'t lead a write out of the folder', async (t) => {
  const s = await setup(t);
  await s.run();
  const outside = path.join(s.root, 'outside');
  fs.mkdirSync(outside);
  const theirs = s.clone();
  git(theirs, 'rm', '-q', '-r', 'src');
  fs.symlinkSync(outside, path.join(theirs, 'src'));
  git(theirs, 'add', '-A');
  git(theirs, 'commit', '-q', '-m', 'A link');
  git(theirs, 'push', '-q', 'origin', `HEAD:refs/heads/${BRANCH}`);
  const before = log(s.remote);
  await fails(s.run(), 'write');
  assert.deepEqual(fs.readdirSync(outside), []);
  assert.deepEqual(log(s.remote), before);
  assert.deepEqual(fs.readdirSync(s.tmp), []);
});

test('a link in place of a generated file stops the delivery, and is never committed as the package', async (t) => {
  const s = await setup(t);
  await s.run();
  const theirs = s.clone();
  fs.rmSync(path.join(theirs, 'src/p/f.py'));
  fs.symlinkSync('/etc/hosts', path.join(theirs, 'src/p/f.py'));
  git(theirs, 'add', '-A');
  git(theirs, 'commit', '-q', '-m', 'A link');
  git(theirs, 'push', '-q', 'origin', `HEAD:refs/heads/${BRANCH}`);
  const before = log(s.remote);
  const e = await fails(s.run(), 'write');
  assert.match(e.message, /src\/p\/f\.py on the branch is not a file/);
  assert.deepEqual(log(s.remote), before);
  assert.deepEqual(fs.readdirSync(s.tmp), []);
});

test('no ignore rule, of the machine or of the branch, leaves a file of the package out', async (t) => {
  let files = pkg();
  const s = await setup(t, { answer: () => [200, reply(files)] });
  fs.mkdirSync(path.join(s.root, '.config', 'git'), { recursive: true });
  fs.writeFileSync(path.join(s.root, '.config', 'git', 'ignore'), '*.toml\n');
  fs.writeFileSync(path.join(s.root, '.config', 'git', 'attributes'), '*.py text eol=crlf\n');
  await s.run();
  assert.deepEqual(tree(s.remote), [BODY, 'flow-manifest.json', 'pyproject.toml', 'src/p/f.py'].sort());
  assert.equal(git(s.remote, 'cat-file', '-p', `${BRANCH}:src/p/f.py`), 'one');
  const theirs = s.clone();
  fs.writeFileSync(path.join(theirs, '.gitignore'), '*\n');
  git(theirs, 'add', '-f', '.gitignore');
  git(theirs, 'commit', '-q', '-m', 'Ignore everything');
  git(theirs, 'push', '-q', 'origin', `HEAD:refs/heads/${BRANCH}`);
  files = pkg([{ path: 'src/p/f.py', content: 'one\n' }, { path: 'src/p/new.py', content: 'new\n' }, { path: 'pyproject.toml', content: '[project]\n' },
    { path: BODY, content: 'stub\n', once: true }]);
  const done = await s.run();
  assert.equal(done.committed, true);
  assert.equal(show(s.remote, 'src/p/new.py'), 'new');
});

test('a record that is refused fails at record, the push stays, and delivering again mends it', async (t) => {
  let refuse = true;
  const s = await setup(t, { refuse: (m, p, doc) => refuse && doc.kind === 'FlowDelivery' });
  const e = await fails(s.run(), 'record');
  assert.match(e.message, /refused by fake/);
  const [line] = log(s.remote);
  assert.deepEqual(s.records(), []);
  assert.deepEqual(fs.readdirSync(s.tmp), []);
  refuse = false;
  const done = await s.run();
  assert.equal(done.committed, false);
  assert.equal(`${done.commit}`, line);
  assert.equal(log(s.remote).length, 1);
  assert.equal(s.records()[0].spec.flow.commit, done.commit);
});

test('no failure says where the remote is', async (t) => {
  const s = await setup(t);
  fs.writeFileSync(path.join(s.remote, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const e = await s.run().then(() => null, (x) => x);
  for (const text of [e.message, e.stack, JSON.stringify(e), String(e.cause ?? '')]) {
    assert.ok(!text.includes(s.remote) && !text.includes('flows.git') && !/fatal|remote:/.test(text), text);
  }
});

test('the machine\'s git settings don\'t reach a delivery', async (t) => {
  const s = await setup(t);
  // A home whose settings would send the remote nowhere.
  fs.writeFileSync(path.join(s.root, '.gitconfig'), `[url "${path.join(s.root, 'nowhere.git')}"]\n\tinsteadOf = ${s.remote}\n[user]\n\tname = Someone\n`);
  Object.assign(s.env, { GIT_DIR: path.join(s.root, 'elsewhere'), GIT_AUTHOR_NAME: 'Leaked' });
  await s.run();
  assert.deepEqual(log(s.remote, BRANCH, '%an'), ['Chthonios delivery']);
  assert.ok(!fs.existsSync(path.join(s.root, 'elsewhere')));
});

const left = (tmp) => fs.readdirSync(tmp).filter((n) => n.startsWith('flow-deliver-'));

test('a delivery whose emit outlasts its limit fails at emit, and says it took too long', async (t) => {
  const { tmp, env, remote } = await setup(t);
  const never = { get: async () => binding('echo-python'), post: () => new Promise(() => {}) };
  const started = Date.now();
  await assert.rejects(deliver(never, { namespace: NS, binding: 'echo-python', env, tmp, limit: 300 }),
    (e) => e instanceof DeliveryError && e.step === 'emit' && e.message === 'delivery failed at emit: it took too long');
  assert.ok(Date.now() - started < 3000);
  assert.deepEqual(left(tmp), []);
  assert.equal(git(remote, 'for-each-ref'), '');
});

test('a delivery whose git outlasts its limit fails at that step, stops git and removes its folder', async (t) => {
  const { tmp, env, remote, root } = await setup(t);
  // A git that never answers, as a remote that hangs would make it.
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 });
  const started = Date.now();
  await assert.rejects(deliver((await setup(t)).client, { namespace: NS, binding: 'echo-python', env: { ...env, PATH: `${bin}:${env.PATH}` }, tmp, limit: 1500 }),
    (e) => e instanceof DeliveryError && e.step === 'fetch' && e.message === 'delivery failed at fetch: git took too long');
  assert.ok(Date.now() - started < 6000, `it took ${Date.now() - started} ms`);
  assert.deepEqual(left(tmp), []);
  assert.equal(git(remote, 'for-each-ref'), '');
});

test('a delivery within its limit is delivered as before', async (t) => {
  const { run, clone } = await setup(t);
  const done = await run({ limit: 60000 });
  assert.equal(done.committed, true);
  assert.equal(git(clone(), 'rev-parse', 'HEAD'), done.commit);
});

test('ssh gives up on a host that does not answer', () => {
  const ssh = settings({ PATH: '/bin', HOME: '/home/x', FLOW_DELIVER_REMOTE: 'git@host.example:o/r.git', FLOW_DELIVER_SSH_KEY: '/run/secrets/deploy_key' }).gitEnv.GIT_SSH_COMMAND;
  assert.match(ssh, / -o ConnectTimeout=30( |$)/);
});

// Candidates' branches

const OTHER = 'src/p/bodies/f/tell.py';
const two = () => pkg([{ path: 'src/p/f.py', content: 'one\n' }, { path: BODY, content: 'stub\n', once: true }, { path: OTHER, content: 'stub\n', once: true }]);
const CANDIDATE = 'flow-candidates/echo-flows/echo-python/echo-text.ask/1';
const at = (s, more) => ({ ...settings(s.env), tmp: s.tmp, branch: CANDIDATE, base: BRANCH, files: two(), message: ['Candidate 1', 'for ask'], ...more });

test('a candidate has a branch of its own, named by its node and its number', () => {
  assert.equal(candidateBranch(NS, 'echo-python', 'Echo-Text', 'ask', 1), CANDIDATE);
  for (const bad of [['..', 1], ['a/b', 1], ['ask.', 1], ['ask', 0], ['ask', 100], ['ask', '1/x']]) {
    assert.throws(() => candidateBranch(NS, 'echo-python', 'echo-text', ...bad), { step: 'environment' });
  }
});

test('a candidate starts from the binding\'s branch, keeps its other bodies, and moves nothing there', async (t) => {
  const s = await setup(t, { answer: () => [200, reply(two())] });
  const first = await s.run();
  const dir = s.clone();
  fs.writeFileSync(path.join(dir, OTHER), 'a person wrote this\n');
  git(dir, 'commit', '-qam', 'Write tell');
  git(dir, 'push', '-q');
  const tip = log(s.remote)[0].split(' ')[0];
  const done = await commitPackage(at(s, { bodies: new Map([[BODY, 'written\n']]) }));
  assert.equal(done.committed, true);
  assert.deepEqual(log(s.remote, CANDIDATE), [`${done.commit} ${tip}`, `${tip} ${first.commit}`, first.commit]);
  assert.equal(show(s.remote, BODY, CANDIDATE), 'written');
  assert.deepEqual([...done.bodies], [[BODY, 'written\n'], [OTHER, 'a person wrote this\n']]);
  assert.equal(log(s.remote)[0].split(' ')[0], tip);
  assert.deepEqual(fs.readdirSync(s.tmp), []);
});

test('the same candidate again makes no commit, and a different one is the next on its branch', async (t) => {
  const s = await setup(t);
  const one = await commitPackage(at(s, { bodies: new Map([[BODY, 'one\n']]) }));
  const same = await commitPackage(at(s, { bodies: new Map([[BODY, 'one\n']]) }));
  assert.deepEqual([one.committed, same.committed, same.commit], [true, false, one.commit]);
  const next = await commitPackage(at(s, { bodies: new Map([[BODY, 'two\n']]) }));
  assert.deepEqual(log(s.remote, CANDIDATE), [`${next.commit} ${one.commit}`, one.commit]);
});

test('a later candidate starts again from what the binding\'s branch then holds', async (t) => {
  const s = await setup(t, { answer: () => [200, reply(two())] });
  await s.run();
  await commitPackage(at(s, { bodies: new Map([[BODY, 'one\n']]) }));
  const dir = s.clone();
  fs.writeFileSync(path.join(dir, OTHER), 'later\n');
  fs.writeFileSync(path.join(dir, 'NOTES'), 'kept\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'Write tell');
  git(dir, 'push', '-q');
  const next = await commitPackage(at(s, { bodies: new Map([[BODY, 'two\n']]) }));
  assert.equal(next.bodies.get(OTHER), 'later\n');
  assert.deepEqual([show(s.remote, OTHER, CANDIDATE), show(s.remote, 'NOTES', CANDIDATE), show(s.remote, BODY, CANDIDATE)], ['later', 'kept', 'two']);
});

test('a candidate that is what the binding\'s branch holds still gets its branch', async (t) => {
  const s = await setup(t, { answer: () => [200, reply(two())] });
  const first = await s.run();
  const done = await commitPackage(at(s, { bodies: new Map([[BODY, 'stub\n']]) }));
  assert.deepEqual([done.committed, done.commit], [false, first.commit]);
  assert.deepEqual(log(s.remote, CANDIDATE), [first.commit]);
});

test('only a body of the package is written, and only under the two prefixes', async (t) => {
  const s = await setup(t);
  await fails(commitPackage(at(s, { bodies: new Map([['src/p/f.py', 'mine\n']]) })), 'write');
  await fails(commitPackage(at(s, { bodies: new Map([['../out.py', 'mine\n']]) })), 'write');
  for (const branch of ['main', 'flow', 'flow/a/b/c', 'flow-candidates/a/b/c', 'flow-candidates/a/../b.c/1', 'refs/heads/main', '-f']) {
    await fails(commitPackage(at(s, { branch })), 'environment');
    await fails(readBranch({ ...settings(s.env), tmp: s.tmp, branch, paths: [] }), 'environment');
  }
  assert.equal(git(s.remote, 'for-each-ref'), '');
});

test('what a branch holds can stop a commit before anything is written', async (t) => {
  const s = await setup(t);
  const first = await s.run();
  const seen = [];
  const expect = (held) => { seen.push(held(BODY), held('no/such')); throw new DeliveryError('write', 'someone wrote it'); };
  await fails(commitPackage(at(s, { branch: BRANCH, base: undefined, bodies: new Map([[BODY, 'mine\n']]), expect })), 'write');
  assert.deepEqual(seen, ['stub\n', undefined]);
  assert.deepEqual(log(s.remote), [first.commit]);
});

test('a branch is read: its commit and what its files hold, and nothing when there is none', async (t) => {
  const s = await setup(t);
  const read = (branch) => readBranch({ ...settings(s.env), tmp: s.tmp, branch, paths: [BODY, 'no/such', '../x'] });
  assert.equal(await read(BRANCH), undefined);
  const { commit } = await s.run();
  const found = await read(BRANCH);
  assert.equal(found.commit, commit);
  assert.deepEqual([...found.files], [[BODY, 'stub\n'], ['no/such', undefined], ['../x', undefined]]);
  assert.deepEqual(fs.readdirSync(s.tmp), []);
});

test('a commit that fails at fetch or at push is tried once more, and no other step is', async () => {
  for (const [step, tries] of [['fetch', 2], ['push', 2], ['write', 1]]) {
    let n = 0;
    await assert.rejects(commitTwice(async () => { n += 1; throw new DeliveryError(step, 'x'); }));
    assert.equal(n, tries, step);
  }
});
