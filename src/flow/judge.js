// Judges a package whose bodies are written: runs the commands its manifest gives, and says what they found. It knows
// no language and reads nothing of the flow language. The commands run in a copy, in the manifest's image or on the
// machine, by argument list. Nothing is written into the folder, and only the files its manifest lists are copied. What can't be run or read is an error, never a pass
// and never a refusal.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { safePath } from './emit.js';

const MINUTE = 60000;
const LIMITS = { install: 20 * MINUTE, tests: 20 * MINUTE, examples: 20 * MINUTE, mutation: 60 * MINUTE };
// How long a container may live, in seconds, when nothing is left to remove it.
const LIFE = '7200';
// What a command on the machine is given of the environment. A body is code nobody has read, so no more than its
// tools need: never a remote, a key or a token.
const PASSED_ON = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TMPDIR', 'JAVA_HOME', 'MAVEN_HOME', 'CARGO_HOME', 'RUSTUP_HOME'];

class JudgeError extends Error {}

// The commands that are running, each with every process it started.
const running = new Set();
const end = (child) => {
  try { process.kill(-child.pid, 'SIGKILL'); } catch { /* it has ended */ }
};
const MOST = 64 * 1024 * 1024;

// Runs a command in a process group of its own, so that what it started is stopped with it.
export function runCommand(file, args, { cwd, env, timeout }) {
  return new Promise((resolve) => {
    const child = spawn(file, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = { stdout: [], stderr: [] };
    let size = 0;
    let error;
    const stop = (why) => { error ??= why; end(child); };
    const timer = setTimeout(() => stop('it took too long'), timeout);
    for (const k of ['stdout', 'stderr']) {
      child[k].on('data', (bytes) => {
        size += bytes.length;
        if (size > MOST) stop('it printed too much');
        else out[k].push(bytes);
      });
    }
    running.add(child);
    child.on('error', (e) => { error ??= `it could not be run (${e.code})`; });
    // What it left running would hold its output open.
    child.on('exit', () => end(child));
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      running.delete(child);
      const said = { stdout: Buffer.concat(out.stdout).toString('utf8'), stderr: Buffer.concat(out.stderr).toString('utf8') };
      if (!error && signal) error = `it was stopped (${signal})`;
      resolve(error ? { code: null, ...said, error } : { code, ...said });
    });
  });
}

const isCommand = (c) => Array.isArray(c) && c.length > 0 && c.every((a) => typeof a === 'string') && c[0] !== '' && !c[0].startsWith('-');

// The folder's manifest, once everything the judge relies on in it is seen to hold.
function readPackage(dir) {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(dir, 'flow-manifest.json'), 'utf8'));
  } catch {
    throw new JudgeError('the folder has no flow-manifest.json that can be read, so it is no emitted package');
  }
  const tests = manifest?.tests;
  if (!tests || typeof tests !== 'object') throw new JudgeError("flow-manifest.json doesn't say how the package is tested: emit it again");
  if (typeof tests.image !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._/:@-]*$/.test(tests.image)) throw new JudgeError("flow-manifest.json: tests: image isn't an image's name");
  if (!isCommand(tests.tests)) throw new JudgeError('flow-manifest.json: tests: tests must be a command, as a list of its arguments');
  for (const k of ['install', 'examples', 'mutation']) {
    if (tests[k] !== undefined && !isCommand(tests[k])) throw new JudgeError(`flow-manifest.json: tests: ${k} must be a command, as a list of its arguments`);
  }
  const bodies = new Map();
  for (const b of Array.isArray(manifest.bodies) ? manifest.bodies : []) {
    if (!safePath(b?.path)) throw new JudgeError(`flow-manifest.json: a body is outside the folder: ${JSON.stringify(b?.path)}`);
    if (typeof b.stub !== 'string') throw new JudgeError(`flow-manifest.json doesn't hold ${b.path} as it was before it was written: emit it again`);
    bodies.set(b.path, { node: `${b.flow}/${b.node}`, stub: b.stub });
  }
  const allowed = new Map(Object.entries(tests.survivors ?? {}));
  if ([...allowed.values()].some((n) => !Number.isInteger(n) || n < 0)) throw new JudgeError('flow-manifest.json: tests: survivors must be whole numbers');
  if (allowed.size && !tests.mutation) {
    throw new JudgeError("the examples limit the survivors, and the binding's profile has no mutation direction to count them with");
  }
  // The tests are the package's own, so a body is judged only beside the files that were emitted. What is read here is
  // what is judged: nothing else of the folder is, such as what an earlier build left.
  const files = new Map([['flow-manifest.json', fs.readFileSync(path.join(dir, 'flow-manifest.json'))]]);
  const read = (at) => {
    try {
      const full = path.join(dir, at);
      if (fs.lstatSync(full).isFile()) return fs.readFileSync(full);
    } catch { /* said below */ }
    return undefined;
  };
  for (const f of Array.isArray(manifest.files) ? manifest.files : []) {
    if (!safePath(f?.path)) throw new JudgeError(`flow-manifest.json: a file is outside the folder: ${JSON.stringify(f?.path)}`);
    if (f.path === 'flow-manifest.json') continue;
    const bytes = read(f.path);
    if (!bytes) throw new JudgeError(`${f.path} is not there as a file: emit the package again`);
    if (f.once !== true && crypto.createHash('sha256').update(bytes).digest('hex') !== f.sha256) {
      throw new JudgeError(`${f.path} isn't as it was emitted: only a body may be changed`);
    }
    files.set(f.path, bytes);
  }
  for (const at of bodies.keys()) if (!files.has(at)) throw new JudgeError(`flow-manifest.json: ${at} is a body and none of the package's files`);
  // How many examples each node has. A node of the bound flow is named alone, and another's after its flow.
  const cases = new Map(Object.entries(manifest.bound?.judgedBy ?? {}).map(([key, e]) =>
    [(key.includes('/') ? key : `${manifest.flow}/${key}`).toLowerCase(), Array.isArray(e?.cases) ? e.cases.length : 0]));
  return { tests, bodies, allowed, files, cases };
}

// The last line of what a command printed, as JSON, or undefined.
function lastLine(stdout) {
  try {
    return JSON.parse(stdout.trimEnd().split('\n').at(-1));
  } catch {
    return undefined;
  }
}

// A step's exit. One that couldn't be run, or whose tool or shell says so, is an error.
function exitOf(step, done) {
  if (done.error || typeof done.code !== 'number') throw new JudgeError(`${step}: ${done.error ?? 'it was stopped'}`);
  if (done.code >= 125 || done.code < 0) throw new JudgeError(`${step}: the command could not be run, or crashed: it exited ${done.code}`);
  return done.code;
}

const count = (n) => Number.isInteger(n) && n >= 0;

const names = (xs) => Array.isArray(xs) && xs.every((n) => typeof n === 'string');

function readExamples(done, say, named) {
  const code = exitOf('examples', done);
  const said = lastLine(done.stdout);
  // An example no body may satisfy is the examples' fault.
  if (code !== 0 && typeof said?.error === 'string') throw new JudgeError(`examples: ${said.error}`);
  if (!count(said?.passed) || !count(said.of) || !names(said.failed) || !names(said.contract) || !names(said.notes)) {
    throw new JudgeError(`examples: the command printed no result, and exited ${code}. A body that ends the process leaves none. Run the command yourself to see what it prints`);
  }
  const { passed, of, failed, contract, notes } = said;
  if (of === 0 || passed + failed.length !== of) throw new JudgeError('examples: the counts of the result do not add up');
  if (of !== named) throw new JudgeError(`examples: the command ran ${of} examples, and flow-manifest.json names ${named}`);
  if ((code === 0) !== (failed.length + contract.length === 0)) {
    throw new JudgeError(`examples: the result says ${failed.length + contract.length} failed, and the command exited ${code}`);
  }
  if (notes.length) say(notes.join('\n'));
  return { passed, of, failed, contract };
}

function readMutation(done, bodies, allowed) {
  const code = exitOf('mutation', done);
  const said = lastLine(done.stdout);
  if (code !== 0 || !count(said?.breaks) || !Array.isArray(said.survivors)) throw new JudgeError(`mutation: the command printed no result, or failed: it exited ${code}. Run the command yourself to see what it prints`);
  if (said.survivors.length > said.breaks) throw new JudgeError('mutation: the counts of the result do not add up');
  const by = new Map();
  const survivors = said.survivors.map((s) => {
    if (!bodies.has(s?.file)) throw new JudgeError(`mutation: ${JSON.stringify(s?.file)} is no body of the package, and nothing else may be broken`);
    const { node } = bodies.get(s.file);
    by.set(node, (by.get(node) ?? 0) + 1);
    return { file: s.file, line: s.line, change: s.change };
  });
  const within = allowed.size ? [...allowed].every(([node, most]) => (by.get(node) ?? 0) <= most) : null;
  return { breaks: said.breaks, survived: survivors.length, survivors, within };
}

// Somewhere to run the package's commands: a copy of its files, in the image or on the machine.
async function place(files, image, local, run) {
  const env = Object.fromEntries(PASSED_ON.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-judge-'));
  const cwd = path.join(top, 'package');
  const write = (at, content) => {
    fs.mkdirSync(path.dirname(path.join(cwd, at)), { recursive: true });
    fs.writeFileSync(path.join(cwd, at), content);
  };
  const clear = () => fs.rmSync(top, { recursive: true, force: true });
  let id;
  // Docker's own settings say which engine it uses.
  const own = { ...env, ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('DOCKER_'))) };
  const docker = (args, timeout) => run('docker', args, { env: own, timeout });
  const close = async () => {
    try {
      if (id) await docker(['rm', '-f', id], MINUTE);
    } finally {
      clear();
    }
  };
  try {
    for (const [at, content] of files) write(at, content);
    if (local) return { exec: ([file, ...args], timeout, more = {}) => run(file, args, { cwd, env: { ...env, ...more }, timeout }), rewrite: async (at, content) => write(at, content), close };
    const started = await docker(['run', '-d', '--rm', '--init', '--entrypoint', 'sleep', image, LIFE], LIMITS.tests);
    const said = (started.stdout ?? '').trim().split('\n').at(-1);
    if (started.error || started.code !== 0 || !/^[0-9a-f]+$/.test(said)) {
      throw new JudgeError(`the image ${image} could not be started: ${started.error ?? `docker exited ${started.code}`}`);
    }
    id = said;
    const copy = async (from, to) => {
      const copied = await docker(['cp', from, `${id}:${to}`], 5 * MINUTE);
      if (copied.error || copied.code !== 0) throw new JudgeError('the package could not be copied into the container');
    };
    await copy(`${cwd}/.`, '/work');
    return {
      exec: (command, timeout, more = {}) => docker(['exec', '-w', '/work', ...Object.entries(more).flatMap(([k, v]) => ['-e', `${k}=${v}`]), id, ...command], timeout),
      rewrite: async (at, content) => {
        write(at, content);
        await copy(path.join(cwd, at), `/work/${at}`);
      },
      close,
    };
  } catch (e) {
    await close();
    throw e;
  }
}

// What the package's own commands find of its bodies. `run` is how a command is run. `say` is given what an install or
// a gate that didn't pass printed, and the examples' own notes: what a body prints beside its examples may hold a hidden
// one, and is shown to nobody. `only`, a body's node as <flow>/<node>, judges that body alone, so that another nobody has
// written yet doesn't count against it. `limit` is how long the whole judgement may take, in milliseconds.
export async function judge(folder, { local = false, run = runCommand, say = () => {}, only, limit = Infinity } = {}) {
  const until = Date.now() + limit;
  const result = { gate: null, examples: null, mutation: null, verdict: 'error' };
  let at;
  let stopped = false;
  const stop = () => {
    stopped = true;
    for (const child of running) end(child);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    let dir;
    try { dir = fs.realpathSync(folder); } catch { throw new JudgeError('the folder is not there'); }
    const { tests, bodies, allowed, files, cases } = readPackage(dir);
    const one = [...bodies].filter(([, b]) => b.node === only);
    if (only !== undefined && one.length !== 1) throw new JudgeError(`the package has no body for ${only}`);
    // A machine may say which images' tools it has: a body judged by another version's is not judged as the package says.
    const has = process.env.FLOW_JUDGE_IMAGES?.split(/\s+/).filter(Boolean);
    if (local && has && !has.includes(tests.image)) throw new JudgeError(`this machine has no tools for ${tests.image}`);
    at = await place(files, tests.image, local, run);
    const step = async (name) => {
      if (stopped) throw new JudgeError('it was stopped');
      const left = until - Date.now();
      if (left <= 0) throw new JudgeError(`${name}: it took too long`);
      const named = only !== undefined && (name === 'examples' || name === 'mutation') ? { FLOW_JUDGE_ONLY: only } : {};
      const done = await at.exec(tests[name], Math.min(LIMITS[name], left), named);
      return done;
    };
    const told = (done) => {
      const text = [done.stderr, done.stdout].filter(Boolean).join('\n');
      if ((done.error || done.code !== 0) && text) say(text);
      return done;
    };
    // A tool or a library that isn't there would fail the tests of a body that is right.
    if (tests.install) {
      const code = exitOf('install', told(await step('install')));
      if (code !== 0) throw new JudgeError(`install: what the package needs could not be installed: the command exited ${code}`);
    }
    result.gate = 'error';
    if (exitOf('tests', told(await step('tests'))) !== 0) {
      // The body is at fault only where the same tests pass without it. A wrong version of a tool, or too little memory,
      // fails them either way.
      for (const [file, { stub }] of only === undefined ? bodies : one) await at.rewrite(file, stub);
      let failing = exitOf('tests', await step('tests')) !== 0;
      if (failing && only !== undefined) {
        for (const [file, { stub }] of bodies) await at.rewrite(file, stub);
        failing = exitOf('tests', await step('tests')) !== 0;
        if (!failing) throw new JudgeError('tests: another body of the package fails its tests, so they say nothing of this one');
      }
      if (failing) throw new JudgeError('tests: they fail with no body written too, so they say nothing of the body');
      return { ...result, gate: 'failed', verdict: 'refused' };
    }
    result.gate = 'passed';
    if (tests.examples) {
      result.examples = readExamples(await step('examples'), say, only === undefined ? [...cases.values()].reduce((a, n) => a + n, 0) : cases.get(only.toLowerCase()) ?? 0);
      if (result.examples.failed.length + result.examples.contract.length) return { ...result, verdict: 'refused' };
      if (tests.mutation) result.mutation = readMutation(await step('mutation'), bodies, allowed);
    }
    return { ...result, verdict: result.mutation?.within === false ? 'refused' : 'accepted' };
  } catch (e) {
    if (!(e instanceof JudgeError)) throw e;
    return { ...result, reason: e.message };
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    await at?.close();
  }
}
