import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { judge, runCommand } from '../../src/flow/judge.js';

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'cli.js');
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
const BODY = 'src/p/bodies/f/n.py';
const LIFE = '7200';
const TESTS = { image: 'python:3.12-slim', tests: ['py', 'gate'], examples: ['py', 'examples'], mutation: ['py', 'mutation'] };

// A package's folder: a generated file, a body and a manifest.
function folder(t, tests = TESTS, change = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-judge-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, path.dirname(BODY)), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src/p/f.py'), 'one\n');
  fs.writeFileSync(path.join(dir, BODY), 'written\n');
  const manifest = {
    tests, bodies: [{ path: BODY, flow: 'f', node: 'n', stub: 'stub\n' }],
    files: [{ path: 'src/p/f.py', sha256: sha256('one\n') }, { path: BODY, sha256: sha256('stub\n'), once: true }],
    flow: 'f', bound: { judgedBy: { n: { cases: [{ name: 'x' }, { name: 'y' }, { name: 'z' }] } } }, ...change,
  };
  fs.writeFileSync(path.join(dir, 'flow-manifest.json'), JSON.stringify(manifest));
  return dir;
}

const GOOD = {
  install: { code: 0, stdout: '' },
  gate: { code: 0, stdout: 'OK\n' },
  examples: { code: 0, stdout: 'noise\n{"passed": 3, "of": 3, "failed": [], "contract": [], "notes": []}\n' },
  mutation: { code: 0, stdout: '{"breaks": 5, "survivors": []}\n' },
};
// Answers each command by its last argument, and keeps what was asked.
function fake(answers = {}) {
  const calls = [];
  const run = async (file, args, options) => {
    calls.push({ file, args, options });
    const answer = { ...GOOD, ...answers }[args.at(-1)] ?? { code: 0, stdout: '' };
    return typeof answer === 'function' ? answer(options) : answer;
  };
  return { run, calls, steps: () => calls.map((c) => c.args.at(-1)).filter((s) => s in GOOD) };
}
const survivor = { file: BODY, line: 12, change: '< to >=' };
const survived = (n) => ({ mutation: { code: 0, stdout: JSON.stringify({ breaks: 5, survivors: Array(n).fill(survivor) }) } });

test('a body that passes everything is accepted', async (t) => {
  const f = fake();
  assert.deepEqual(await judge(folder(t), { local: true, run: f.run }), {
    gate: 'passed', examples: { passed: 3, of: 3, failed: [], contract: [] },
    mutation: { breaks: 5, survived: 0, survivors: [], within: null }, verdict: 'accepted' });
  assert.deepEqual(f.steps(), ['gate', 'examples', 'mutation']);
});

// A gate that fails on what is written, and passes on the stub, as the tests do when the fault is the body's.
const byTheBody = ({ cwd }) => ({ code: fs.readFileSync(path.join(cwd, BODY), 'utf8') === 'stub\n' ? 0 : 1, stdout: '' });

test('a gate that fails on the body and passes on its stub refuses the body, and nothing after it runs', async (t) => {
  const f = fake({ gate: byTheBody });
  assert.deepEqual(await judge(folder(t), { local: true, run: f.run }), { gate: 'failed', examples: null, mutation: null, verdict: 'refused' });
  assert.deepEqual(f.steps(), ['gate', 'gate']);
});

// A package with a second body, which nobody has written.
const OTHER = 'src/p/bodies/f/m.py';
function two(t, other = 'stub m\n') {
  const dir = folder(t, TESTS, {
    bodies: [{ path: BODY, flow: 'f', node: 'n', stub: 'stub\n' }, { path: OTHER, flow: 'f', node: 'm', stub: 'stub m\n' }],
    files: [{ path: BODY, sha256: sha256('stub\n'), once: true }, { path: OTHER, sha256: sha256('stub m\n'), once: true }],
    bound: { judgedBy: { n: { cases: [{ name: 'x' }, { name: 'y' }, { name: 'z' }] }, 'f/m': { cases: [{ name: 'x' }] } } },
  });
  fs.writeFileSync(path.join(dir, OTHER), other);
  return dir;
}

test('one node is judged alone: the examples and the breaks are told which, and the gate is not', async (t) => {
  const f = fake();
  assert.equal((await judge(two(t), { local: true, only: 'f/n', run: f.run })).verdict, 'accepted');
  assert.deepEqual(f.calls.map((c) => [c.args.at(-1), c.options.env.FLOW_JUDGE_ONLY]), [['gate', undefined], ['examples', 'f/n'], ['mutation', 'f/n']]);
  const all = await judge(two(t), { local: true, run: fake().run });
  assert.match(all.reason, /3 examples, and flow-manifest.json names 4/);
});

test('in a container the node is told to the command there', async (t) => {
  const f = fake({ [LIFE]: { code: 0, stdout: 'abc123\n' } });
  assert.equal((await judge(two(t), { only: 'f/n', run: f.run })).verdict, 'accepted');
  const execs = f.calls.filter((c) => c.args[0] === 'exec').map((c) => c.args.join(' '));
  assert.deepEqual(execs, ['exec -w /work abc123 py gate', 'exec -w /work -e FLOW_JUDGE_ONLY=f/n abc123 py examples', 'exec -w /work -e FLOW_JUDGE_ONLY=f/n abc123 py mutation']);
});

test('a node the package has no body for is an error, and nothing runs', async (t) => {
  const f = fake();
  const r = await judge(two(t), { local: true, only: 'f/no-such', run: f.run });
  assert.equal(r.verdict, 'error');
  assert.match(r.reason, /no body for f\/no-such/);
  assert.deepEqual(f.calls, []);
});

test('judging one node, a gate another body fails is an error that says so', async (t) => {
  const gate = ({ cwd }) => ({ code: fs.readFileSync(path.join(cwd, OTHER), 'utf8') === 'stub m\n' ? 0 : 1, stdout: '' });
  const r = await judge(two(t, 'old\n'), { local: true, only: 'f/n', run: fake({ gate }).run });
  assert.deepEqual([r.gate, r.verdict], ['error', 'error']);
  assert.match(r.reason, /another body of the package fails its tests/);
  const own = await judge(two(t), { local: true, only: 'f/n', run: fake({ gate: byTheBody }).run });
  assert.deepEqual([own.gate, own.verdict], ['failed', 'refused']);
  const machine = await judge(two(t), { local: true, only: 'f/n', run: fake({ gate: { code: 1, stdout: '' } }).run });
  assert.match(machine.reason, /no body written/);
});

test('the whole judgement keeps to its limit', async (t) => {
  const slow = async () => { await new Promise((r) => setTimeout(r, 60)); return { code: 0, stdout: '' }; };
  const f = fake({ gate: slow });
  const r = await judge(folder(t), { local: true, limit: 50, run: f.run });
  assert.equal(r.verdict, 'error');
  assert.match(r.reason, /it took too long/);
  assert.deepEqual(f.steps(), ['gate']);
  assert.ok(f.calls[0].options.timeout <= 50);
});

test('a machine that says whose tools it has judges no other image\'s package on them', async (t) => {
  t.after(() => delete process.env.FLOW_JUDGE_IMAGES);
  process.env.FLOW_JUDGE_IMAGES = 'node:22.24.0-slim rust:1.100.1-slim';
  const f = fake();
  const r = await judge(folder(t), { local: true, run: f.run });
  assert.equal(r.verdict, 'error');
  assert.match(r.reason, /no tools for python:3\.12-slim/);
  assert.deepEqual(f.calls, []);
  process.env.FLOW_JUDGE_IMAGES = 'node:22.24.0-slim python:3.12-slim';
  assert.equal((await judge(folder(t), { local: true, run: fake().run })).verdict, 'accepted');
});

test('a gate that fails with nothing written says nothing of the body', async (t) => {
  const r = await judge(folder(t), { local: true, run: fake({ gate: { code: 1, stdout: '' } }).run });
  assert.deepEqual([r.gate, r.verdict], ['error', 'error']);
  assert.match(r.reason, /no body written/);
});

test('a body that breaks its contract on an input that is no example is refused, and nothing is broken', async (t) => {
  const line = { passed: 3, of: 3, failed: [], contract: ['f/n/case 2'], notes: ['f/n/case 2: NotImplementedError: later'] };
  const f = fake({ examples: { code: 1, stdout: JSON.stringify(line) } });
  const said = [];
  const r = await judge(folder(t), { local: true, run: f.run, say: (text) => said.push(text) });
  assert.deepEqual([r.examples, r.mutation, r.verdict], [{ passed: 3, of: 3, failed: [], contract: ['f/n/case 2'] }, null, 'refused']);
  assert.match(said.join('\n'), /case 2: NotImplementedError/);
});

test('an example no body may satisfy is an error that names it', async (t) => {
  const f = fake({ examples: { code: 2, stdout: '{"error": "the example f/n/bad breaks what n ensures"}' } });
  const r = await judge(folder(t), { local: true, run: f.run });
  assert.equal(r.verdict, 'error');
  assert.match(r.reason, /f\/n\/bad/);
});

test('what a body prints beside its examples is never shown', async (t) => {
  const said = [];
  const say = (text) => said.push(text);
  const line = '{"passed": 2, "of": 3, "failed": ["f/n/x"], "contract": [], "notes": ["f/n/x: failed"]}';
  await judge(folder(t), { local: true, say, run: fake({ examples: { code: 1, stdout: `hidden-in\n${line}`, stderr: 'hidden-in' } }).run });
  await judge(folder(t), { local: true, say, run: fake({ examples: { code: 1, stdout: 'hidden-in', stderr: 'hidden-in' } }).run });
  await judge(folder(t), { local: true, say, run: fake({ mutation: { code: 2, stdout: 'hidden-in', stderr: 'hidden-in' } }).run });
  assert.deepEqual(said, ['f/n/x: failed']);
});

test('only the files the manifest lists are judged, never what an earlier build left', async (t) => {
  const dir = folder(t);
  fs.mkdirSync(path.join(dir, 'target'));
  fs.writeFileSync(path.join(dir, 'target', 'old.class'), 'stale');
  let had;
  const gate = ({ cwd }) => { had = fs.readdirSync(cwd).sort(); return { code: 0, stdout: '' }; };
  assert.equal((await judge(dir, { local: true, run: fake({ gate }).run })).verdict, 'accepted');
  assert.deepEqual(had, ['flow-manifest.json', 'src']);
});

test('a body that is not there, or is a link, is an error', async (t) => {
  const gone = folder(t);
  fs.rmSync(path.join(gone, BODY));
  assert.equal((await judge(gone, { local: true, run: fake().run })).verdict, 'error');
  fs.symlinkSync('/etc/hosts', path.join(gone, BODY));
  const f = fake();
  assert.equal((await judge(gone, { local: true, run: f.run })).verdict, 'error');
  assert.deepEqual(f.calls, []);
});

test('a command that takes too long is stopped, with everything it started', async (t) => {
  const pidFile = path.join(folder(t), 'pid');
  const child = `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000)`;
  const parent = `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(child)}], { stdio: 'inherit' }); setInterval(() => {}, 1000)`;
  const done = await runCommand(process.execPath, ['-e', parent], { env: process.env, timeout: 1500 });
  assert.match(done.error, /too long/);
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  await new Promise((r) => setTimeout(r, 200));
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});

test('what a package needs is installed first, and an install that fails says nothing of the body', async (t) => {
  const tests = { ...TESTS, install: ['py', 'install'] };
  const f = fake();
  assert.equal((await judge(folder(t, tests), { local: true, run: f.run })).verdict, 'accepted');
  assert.deepEqual(f.steps(), ['install', 'gate', 'examples', 'mutation']);
  const bad = fake({ install: { code: 1, stdout: '' } });
  const r = await judge(folder(t, tests), { local: true, run: bad.run });
  assert.deepEqual([r.gate, r.verdict], [null, 'error']);
  assert.match(r.reason, /install/);
  assert.deepEqual(bad.steps(), ['install']);
});

test('a failed example refuses the body, and nothing is broken', async (t) => {
  const f = fake({ examples: { code: 1, stdout: '{"passed": 2, "of": 3, "failed": ["f/n/empty"], "contract": [], "notes": []}\n' } });
  assert.deepEqual(await judge(folder(t), { local: true, run: f.run }),
    { gate: 'passed', examples: { passed: 2, of: 3, failed: ['f/n/empty'], contract: [] }, mutation: null, verdict: 'refused' });
  assert.deepEqual(f.steps(), ['gate', 'examples']);
});

test('survivors are reported, and refuse the body only over the threshold its examples set', async (t) => {
  const at = async (tests, n) => {
    const r = await judge(folder(t, { ...TESTS, ...tests }), { local: true, run: fake(survived(n)).run });
    return [r.mutation.survived, r.mutation.within, r.verdict];
  };
  assert.deepEqual(await at({}, 2), [2, null, 'accepted']);
  assert.deepEqual(await at({ survivors: { 'f/n': 2 } }, 2), [2, true, 'accepted']);
  assert.deepEqual(await at({ survivors: { 'f/n': 1 } }, 2), [2, false, 'refused']);
  assert.deepEqual(await at({ survivors: { 'f/n': 0 } }, 0), [0, true, 'accepted']);
});

test('a threshold that nothing measures is an error, and not taken as kept', async (t) => {
  const r = await judge(folder(t, { ...TESTS, mutation: undefined, survivors: { 'f/n': 1 } }), { local: true, run: fake().run });
  assert.equal(r.verdict, 'error');
  assert.match(r.reason, /survivors/);
});

test('a package with no mutation command, or no examples, is judged by what it has', async (t) => {
  const none = await judge(folder(t, { ...TESTS, mutation: undefined }), { local: true, run: fake().run });
  assert.deepEqual([none.mutation, none.verdict], [null, 'accepted']);
  const gate = await judge(folder(t, { image: TESTS.image, tests: TESTS.tests }), { local: true, run: fake().run });
  assert.deepEqual(gate, { gate: 'passed', examples: null, mutation: null, verdict: 'accepted' });
});

for (const [name, answers, word] of [
  ['a gate that can not be run', { gate: { code: null, stdout: '', error: 'ENOENT' } }, /tests/],
  ['a gate that takes too long', { gate: { code: null, stdout: '', error: 'too long' } }, /too long/],
  ['a gate whose tool is missing', { gate: { code: 127, stdout: '' } }, /127/],
  ['examples that crash', { examples: { code: 139, stdout: '' } }, /examples/],
  ['examples that print no last line', { examples: { code: 0, stdout: 'fine\n' } }, /examples/],
  ['examples that pass by their line and fail by their exit', { examples: { code: 1, stdout: '{"passed": 3, "of": 3, "failed": [], "contract": [], "notes": []}' } }, /examples/],
  ['examples that fail by their line and pass by their exit', { examples: { code: 0, stdout: '{"passed": 2, "of": 3, "failed": ["a"], "contract": [], "notes": []}' } }, /examples/],
  ['examples whose counts do not add up', { examples: { code: 0, stdout: '{"passed": 3, "of": 4, "failed": [], "contract": [], "notes": []}' } }, /examples/],
  ['examples that ran none', { examples: { code: 0, stdout: '{"passed": 0, "of": 0, "failed": [], "contract": [], "notes": []}' } }, /examples/],
  ['examples that say nothing of the contract', { examples: { code: 0, stdout: '{"passed": 3, "of": 3, "failed": []}' } }, /examples/],
  ['a body that ends the process early', { examples: { code: 0, stdout: '' } }, /examples/],
  ['a mutation run that crashes', { mutation: { code: 2, stdout: '' } }, /mutation/],
  ['a mutation run that prints no result', { mutation: { code: 0, stdout: 'done' } }, /mutation/],
  ['a mutation run with more survivors than breaks', { mutation: { code: 0, stdout: JSON.stringify({ breaks: 0, survivors: [survivor] }) } }, /mutation/],
  ['a survivor in a file that is no body', { mutation: { code: 0, stdout: JSON.stringify({ breaks: 2, survivors: [{ ...survivor, file: 'src/p/f.py' }] }) } }, /src\/p\/f\.py/],
]) {
  test(`${name} is an error, never accepted and never refused`, async (t) => {
    const r = await judge(folder(t), { local: true, run: fake(answers).run });
    assert.equal(r.verdict, 'error');
    assert.match(r.reason, word);
  });
}

for (const [name, tests, change, word] of [
  ['a manifest that does not say how the package is tested', null, {}, /how the package is tested/],
  ['a command that is text', { ...TESTS, tests: 'py gate' }, {}, /tests/],
  ['an image that would be an option', { ...TESTS, image: '--privileged' }, {}, /image/],
  ['a body outside the folder', TESTS, { bodies: [{ path: '../n.py', flow: 'f', node: 'n', stub: '' }] }, /\.\.\/n\.py/],
  ['a body whose stub the manifest does not hold', TESTS, { bodies: [{ path: BODY, flow: 'f', node: 'n' }] }, /emit it again/],
  ['a generated file that was changed', TESTS, { files: [{ path: 'src/p/f.py', sha256: sha256('two\n') }] }, /src\/p\/f\.py/],
  ['a generated file that is gone', TESTS, { files: [{ path: 'src/p/g.py', sha256: sha256('one\n') }] }, /src\/p\/g\.py/],
]) {
  test(`${name} is an error, and nothing runs`, async (t) => {
    const f = fake();
    const r = await judge(folder(t, tests, change), { local: true, run: f.run });
    assert.equal(r.verdict, 'error');
    assert.match(r.reason, word);
    assert.deepEqual(f.calls, []);
  });
}

test('a folder that is no package is an error', async () => {
  assert.equal((await judge('/nowhere/at/all', { local: true, run: fake().run })).verdict, 'error');
});

test('on the machine, each command runs in one copy, which is gone afterwards, with no secret of the environment', async (t) => {
  const dir = folder(t);
  const before = fs.readFileSync(path.join(dir, BODY), 'utf8');
  process.env.FLOW_DELIVER_REMOTE = 'secret-remote';
  t.after(() => { delete process.env.FLOW_DELIVER_REMOTE; });
  const f = fake();
  const run = async (file, args, options) => {
    fs.writeFileSync(path.join(options.cwd, BODY), 'changed\n');
    return f.run(file, args, options);
  };
  await judge(dir, { local: true, run });
  const where = new Set(f.calls.map((c) => c.options.cwd));
  assert.equal(where.size, 1);
  assert.ok(![...where][0].startsWith(dir) && !fs.existsSync([...where][0]));
  assert.ok(!JSON.stringify(f.calls).includes('secret-remote'));
  assert.equal(fs.readFileSync(path.join(dir, BODY), 'utf8'), before);
});

test('in the image, the folder is never given to Docker, no shell reads a command, and the container is removed', async (t) => {
  const dir = folder(t);
  const f = fake({ '7200': { code: 0, stdout: 'abc123\n' } });
  const r = await judge(dir, { run: f.run });
  assert.equal(r.verdict, 'accepted');
  assert.ok(f.calls.every((c) => c.file === 'docker'));
  assert.ok(!JSON.stringify(f.calls).includes(fs.realpathSync(dir)) && !f.calls[0].args.some((a) => /mount|volume|^-v$/.test(a)));
  assert.ok(f.calls[0].args.includes('python:3.12-slim'));
  assert.ok(!f.calls.some((c) => c.args.includes('sh') || c.args.includes('-c')));
  assert.deepEqual(f.calls.at(-1).args.slice(0, 2), ['rm', '-f']);
});

test('an image that can not be started is an error, and one that fails midway still has its container removed', async (t) => {
  const none = await judge(folder(t), { run: fake({ '7200': { code: 125, stdout: '' } }).run });
  assert.equal(none.verdict, 'error');
  const f = fake({ '7200': { code: 0, stdout: 'abc123\n' }, gate: { code: null, stdout: '', error: 'too long' } });
  assert.equal((await judge(folder(t), { run: f.run })).verdict, 'error');
  assert.deepEqual(f.calls.at(-1).args.slice(0, 2), ['rm', '-f']);
});

test('the command prints the result, and its exit says the verdict', (t) => {
  const js = (code, line) => [process.execPath, '-e', `${line ? `console.log(${JSON.stringify(JSON.stringify(line))});` : ''}process.exit(${code})`];
  const at = (tests) => {
    const p = spawnSync(process.execPath, [CLI, 'flow', 'judge', folder(t, { image: 'x', ...tests }, { bound: { judgedBy: { n: { cases: [{ name: 'x' }] } } } }), '--local', '--node', 'f/n'], { encoding: 'utf8' });
    return [p.status, JSON.parse(p.stdout).verdict];
  };
  const examples = js(0, { passed: 1, of: 1, failed: [], contract: [], notes: [] });
  assert.deepEqual(at({ tests: js(0), examples }), [0, 'accepted']);
  assert.deepEqual(at({ tests: [process.execPath, '-e', `process.exit(require('node:fs').readFileSync(${JSON.stringify(BODY)}, 'utf8') === 'stub\\n' ? 0 : 1)`], examples }), [1, 'refused']);
  assert.deepEqual(at({ tests: ['no-such-tool-here'], examples }), [2, 'error']);
  assert.equal(spawnSync(process.execPath, [CLI, 'flow', 'judge'], { encoding: 'utf8' }).status, 2);
});
