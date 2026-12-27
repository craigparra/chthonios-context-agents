// Judges a package whose bodies are written: runs the commands its manifest gives, and says what they found. It knows
// no language and reads nothing of the flow language. The commands run in a copy, in the manifest's image or on the
// machine, by argument list. Nothing is written into the folder. What can't be run or read is an error, never a pass
// and never a refusal.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { safePath } from './emit.js';

const MINUTE = 60000;
const LIMITS = { install: 20 * MINUTE, tests: 20 * MINUTE, examples: 20 * MINUTE, mutation: 60 * MINUTE };
// How long a container may live, in seconds, when nothing is left to remove it.
const LIFE = '7200';
// What a command on the machine is given of the environment. A body is code nobody has read, so no more than its
// tools need: never a remote, a key or a token.
const PASSED_ON = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TMPDIR', 'JAVA_HOME', 'MAVEN_HOME', 'CARGO_HOME', 'RUSTUP_HOME'];

class JudgeError extends Error {}

function runCommand(file, args, { cwd, env, timeout }) {
  return new Promise((resolve) => {
    execFile(file, args, { cwd, env, timeout, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (!err) return resolve({ code: 0, stdout, stderr });
      if (typeof err.code === 'number') return resolve({ code: err.code, stdout, stderr });
      return resolve({ code: null, stdout, stderr, error: err.killed ? 'it took too long' : `it could not be run (${err.code ?? err.signal})` });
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
    bodies.set(b.path, `${b.flow}/${b.node}`);
  }
  const allowed = new Map(Object.entries(tests.survivors ?? {}));
  if ([...allowed.values()].some((n) => !Number.isInteger(n) || n < 0)) throw new JudgeError('flow-manifest.json: tests: survivors must be whole numbers');
  if (allowed.size && !tests.mutation) {
    throw new JudgeError("the examples limit the survivors, and the binding's profile has no mutation direction to count them with");
  }
  // The tests are the package's own, so a body is judged only beside the files that were emitted.
  for (const f of Array.isArray(manifest.files) ? manifest.files : []) {
    if (!safePath(f?.path)) throw new JudgeError(`flow-manifest.json: a file is outside the folder: ${JSON.stringify(f?.path)}`);
    if (f.once === true || f.path === 'flow-manifest.json' || typeof f.sha256 !== 'string') continue;
    let bytes;
    try { bytes = fs.readFileSync(path.join(dir, f.path)); } catch { throw new JudgeError(`${f.path} is not there: emit the package again`); }
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== f.sha256) throw new JudgeError(`${f.path} isn't as it was emitted: only a body may be changed`);
  }
  return { tests, bodies, allowed };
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

function readExamples(done) {
  const code = exitOf('examples', done);
  const said = lastLine(done.stdout);
  if (!count(said?.passed) || !count(said.of) || !Array.isArray(said.failed) || said.failed.some((n) => typeof n !== 'string')) {
    throw new JudgeError(`examples: the command printed no result, and exited ${code}`);
  }
  const { passed, of, failed } = said;
  if (of === 0 || passed + failed.length !== of) throw new JudgeError('examples: the counts of the result do not add up');
  if ((code === 0) !== (failed.length === 0)) throw new JudgeError(`examples: the result says ${failed.length} failed, and the command exited ${code}`);
  return { passed, of, failed };
}

function readMutation(done, bodies, allowed) {
  const code = exitOf('mutation', done);
  const said = lastLine(done.stdout);
  if (code !== 0 || !count(said?.breaks) || !Array.isArray(said.survivors)) throw new JudgeError(`mutation: the command printed no result, or failed: it exited ${code}`);
  if (said.survivors.length > said.breaks) throw new JudgeError('mutation: the counts of the result do not add up');
  const by = new Map();
  const survivors = said.survivors.map((s) => {
    if (!bodies.has(s?.file)) throw new JudgeError(`mutation: ${JSON.stringify(s?.file)} is no body of the package, and nothing else may be broken`);
    by.set(bodies.get(s.file), (by.get(bodies.get(s.file)) ?? 0) + 1);
    return { file: s.file, line: s.line, change: s.change };
  });
  const within = allowed.size ? [...allowed].every(([node, most]) => (by.get(node) ?? 0) <= most) : null;
  return { breaks: said.breaks, survived: survivors.length, survivors, within };
}

// Somewhere to run the package's commands: a copy of the folder, in the image or on the machine.
async function place(dir, image, local, run) {
  const env = Object.fromEntries(PASSED_ON.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
  if (local) {
    const top = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-judge-'));
    const cwd = path.join(top, 'package');
    const close = async () => fs.rmSync(top, { recursive: true, force: true });
    try {
      fs.cpSync(dir, cwd, { recursive: true, verbatimSymlinks: true });
    } catch (e) {
      await close();
      throw e;
    }
    return { exec: ([file, ...args], timeout) => run(file, args, { cwd, env, timeout }), close };
  }
  if (/[,"\n]/.test(dir)) throw new JudgeError("the folder's path holds a comma, a quote or a new line, which Docker can't mount");
  // Docker's own settings say which engine it uses.
  const own = { ...env, ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('DOCKER_'))) };
  const docker = (args, timeout) => run('docker', args, { env: own, timeout });
  const started = await docker(['run', '-d', '--rm', '--init', '--mount', `type=bind,source=${dir},target=/package,readonly`,
    '--entrypoint', 'sleep', image, LIFE], LIMITS.tests);
  const id = (started.stdout ?? '').trim().split('\n').at(-1);
  if (started.error || started.code !== 0 || !/^[0-9a-f]+$/.test(id)) {
    throw new JudgeError(`the image ${image} could not be started: ${started.error ?? `docker exited ${started.code}`}`);
  }
  const close = async () => { await docker(['rm', '-f', id], MINUTE); };
  const copied = await docker(['exec', id, 'cp', '-R', '/package', '/work'], 5 * MINUTE);
  if (copied.error || copied.code !== 0) {
    await close();
    throw new JudgeError('the package could not be copied into the container');
  }
  return { exec: (command, timeout) => docker(['exec', '-w', '/work', id, ...command], timeout), close };
}

// What the package's own commands find of its bodies. `run` is how a command is run, and `say` is given what a step
// that didn't pass printed for a reader.
export async function judge(folder, { local = false, run = runCommand, say = () => {} } = {}) {
  const result = { gate: null, examples: null, mutation: null, verdict: 'error' };
  let at;
  try {
    let dir;
    try { dir = fs.realpathSync(folder); } catch { throw new JudgeError('the folder is not there'); }
    const { tests, bodies, allowed } = readPackage(dir);
    at = await place(dir, tests.image, local, run);
    const step = async (name) => {
      const done = await at.exec(tests[name], LIMITS[name]);
      if (done.error || done.code !== 0) say([done.stderr, name === 'tests' ? done.stdout : ''].filter(Boolean).join('\n'));
      return done;
    };
    // A tool or a library that isn't there would fail the tests of a body that is right.
    if (tests.install) {
      const code = exitOf('install', await step('install'));
      if (code !== 0) throw new JudgeError(`install: what the package needs could not be installed: the command exited ${code}`);
    }
    result.gate = 'error';
    result.gate = exitOf('tests', await step('tests')) === 0 ? 'passed' : 'failed';
    if (result.gate === 'failed') return { ...result, verdict: 'refused' };
    if (tests.examples) {
      result.examples = readExamples(await step('examples'));
      if (result.examples.failed.length) return { ...result, verdict: 'refused' };
      if (tests.mutation) result.mutation = readMutation(await step('mutation'), bodies, allowed);
    }
    return { ...result, verdict: result.mutation?.within === false ? 'refused' : 'accepted' };
  } catch (e) {
    if (!(e instanceof JudgeError)) throw e;
    return { ...result, reason: e.message };
  } finally {
    await at?.close();
  }
}
