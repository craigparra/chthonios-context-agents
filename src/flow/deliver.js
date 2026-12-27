// Delivers a stored binding: emits it, commits the package on the binding's own branch with local git, pushes to the
// remote the environment names, and writes a FlowDelivery. It reads nothing of the flow language, and a binding only
// for its flow's name. Git runs with an argument list, in a temporary folder, with no setting of the machine's. No
// push is forced, and none goes anywhere but the binding's branch and the branches of its bodies' candidates. Nothing git prints reaches a message.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { ask, FLOW_API, safePath, writeOut } from './emit.js';
import { VERSION } from '../version.js';

export const BIND_API = 'flow-bind.chthonios.org/v1';
export const STEPS = ['environment', 'emit', 'fetch', 'write', 'commit', 'push', 'record'];

export class DeliveryError extends Error {
  constructor(step, reason) {
    super(`delivery failed at ${step}: ${reason}`);
    this.name = 'DeliveryError';
    this.step = step;
  }
}

const BRANCH = /^flow\/[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/;

// The binding's own branch: flow/<namespace>/<binding>, in small letters.
export function branchOf(namespace, binding) {
  const parts = [namespace, binding].map((p) => (typeof p === 'string' ? p.toLowerCase() : ''));
  const branch = `flow/${parts.join('/')}`;
  if (!BRANCH.test(branch) || branch.includes('..') || parts.some((p) => p.endsWith('.') || p.endsWith('.lock'))) {
    throw new DeliveryError('environment', 'the namespace and the binding must each make a part of a branch\'s name: letters, digits, '
      + '".", "_" and "-", starting with a letter or a digit, with no ".." and not ending in "." or ".lock"');
  }
  return branch;
}

const CANDIDATE = /^flow-candidates(\/[a-z0-9][a-z0-9._-]*){3}\/[1-9][0-9]?$/;

// The branch of one candidate for a node's body: flow-candidates/<namespace>/<binding>/<flow>.<node>/<n>.
export function candidateBranch(namespace, binding, flow, node, n) {
  const [, space, name] = branchOf(namespace, binding).split('/');
  const of = `${flow}.${node}`.toLowerCase();
  const branch = `flow-candidates/${space}/${name}/${of}/${n}`;
  if (!CANDIDATE.test(branch) || branch.includes('..') || of.endsWith('.') || of.endsWith('.lock')) {
    throw new DeliveryError('environment', 'the flow, the node and the candidate\'s number must make a part of a branch\'s name');
  }
  return branch;
}

// Nothing but a binding's branch and its candidates' is read or written, whoever asks.
function mayWrite(branch) {
  if (typeof branch !== 'string' || branch.includes('..') || !(BRANCH.test(branch) || CANDIDATE.test(branch))) {
    throw new DeliveryError('environment', 'only a branch under flow/ or flow-candidates/ is written');
  }
}

const CONTROL = /[\u0000-\u0020\u007f]/;
const BAD_REMOTE = 'FLOW_DELIVER_REMOTE must be an absolute path, a file, ssh, https or http URL with no password, or user@host:path, with no space';

// The remote, when git may be given it. A refusal never repeats it: it may hold a credential.
function remoteOf(value) {
  if (value === undefined || (typeof value === 'string' && value.trim() === '')) {
    throw new DeliveryError('environment', 'FLOW_DELIVER_REMOTE is not set, so nothing is delivered');
  }
  const bad = () => new DeliveryError('environment', BAD_REMOTE);
  if (typeof value !== 'string' || CONTROL.test(value) || value.startsWith('-')) throw bad();
  if (value.startsWith('/')) return value;
  if (/^(file|ssh|https?):\/\//.test(value)) {
    let url;
    try { url = new URL(value); } catch { throw bad(); }
    if (url.password !== '' || url.hostname.startsWith('-')) throw bad();
    if (url.protocol === 'file:' ? url.host !== '' || url.username !== '' : url.hostname === '') throw bad();
    if (url.protocol !== 'ssh:' && url.username !== '') throw bad();
    if (!/^[A-Za-z0-9._-]*$/.test(url.username)) throw bad();
    return value;
  }
  if (/^[A-Za-z0-9_][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*:[^:-][^:]*$/.test(value)) return value;
  throw bad();
}

// A file's path that can stand in a command line as it is.
function fileOf(env, name) {
  const value = env[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^\/[A-Za-z0-9._/@%+=:,-]+$/.test(value)) {
    throw new DeliveryError('environment', `${name} must be an absolute path with no space, quote or other mark a shell reads`);
  }
  return value;
}

function authorPart(env, name, fallback, pattern) {
  const value = env[name];
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !pattern.test(value)) throw new DeliveryError('environment', `${name} can't be a commit's author`);
  return value;
}

// What a delivery reads from the environment: the remote, git's own environment and the commits' author.
export function settings(env) {
  const remote = remoteOf(env.FLOW_DELIVER_REMOTE);
  const key = fileOf(env, 'FLOW_DELIVER_SSH_KEY');
  const hosts = fileOf(env, 'FLOW_DELIVER_KNOWN_HOSTS');
  const gitEnv = { ...(env.PATH !== undefined && { PATH: env.PATH }), ...(env.HOME !== undefined && { HOME: env.HOME }),
    GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ALLOW_PROTOCOL: 'file:ssh:https:http' };
  if (key || hosts) {
    gitEnv.GIT_SSH_COMMAND = ['ssh', ...(key ? ['-i', key, '-o', 'IdentitiesOnly=yes'] : []), '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=30',
      ...(hosts ? ['-o', `UserKnownHostsFile=${hosts}`] : [])].join(' ');
  }
  const author = {
    name: authorPart(env, 'FLOW_DELIVER_AUTHOR_NAME', 'Chthonios delivery', /^[^\u0000-\u001f\u007f<>]*[^\u0000-\u0020\u007f<>][^\u0000-\u001f\u007f<>]*$/),
    email: authorPart(env, 'FLOW_DELIVER_AUTHOR_EMAIL', 'delivery@chthonios.invalid', /^[^\u0000-\u0020\u007f<>]+$/),
  };
  return { remote, gitEnv, author };
}

// One git command may take two minutes, and a whole delivery six and a half: less than the seven the delivery route
// gives its tool, so a delivery that takes too long ends itself, says at which step and removes its folder.
const GIT_LIMIT = 120000;
export const LIMIT = 390000;

// Runs git and gives what it printed. A failure says only how git ended. `left` says how long the delivery still has.
function git(step, args, env, { also = [], left = () => GIT_LIMIT } = {}) {
  return new Promise((resolve, reject) => {
    const timeout = Math.min(GIT_LIMIT, left());
    if (timeout <= 0) return reject(new DeliveryError(step, 'git took too long'));
    return execFile('git', args, { env, timeout, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (err, stdout) => {
      if (!err) return resolve({ code: 0, stdout });
      if (also.includes(err.code)) return resolve({ code: err.code, stdout: '' });
      const how = typeof err.code === 'number' ? `git exited ${err.code}` : err.killed ? 'git took too long' : 'git could not be run';
      return reject(new DeliveryError(step, how));
    });
  });
}

// The server's own reason, when the reply carries one.
function reasonOf(e) {
  try {
    const body = JSON.parse(e.body);
    return String(body.error ?? body.message ?? e.message);
  } catch {
    return String(e?.message ?? e);
  }
}

// Refuses a package that would write into git's folder, or through anything on the branch that isn't a folder.
function guard(work, files, links = new Set()) {
  if (!Array.isArray(files)) return;
  for (const f of files) {
    if (typeof f?.path !== 'string') continue;
    const parts = f.path.split('/');
    if (f.path.startsWith('/') || parts.includes('..')) continue; // writeOut refuses these itself
    if (parts.some((p) => p.toLowerCase() === '.git')) throw new Error(`won't write into git's own folder: ${JSON.stringify(f.path)}`);
    if (links.has(f.path)) throw new Error(`won't write ${f.path}: ${f.path} on the branch is not a file`);
    let at = work;
    parts.forEach((part, i) => {
      at = path.join(at, part);
      const stat = fs.lstatSync(at, { throwIfNoEntry: false });
      if (!stat) return;
      const last = i === parts.length - 1;
      if (stat.isSymbolicLink() || (last ? !stat.isFile() : !stat.isDirectory())) {
        throw new Error(`won't write ${f.path}: ${parts.slice(0, i + 1).join('/')} on the branch is not ${last ? 'a file' : 'a folder'}`);
      }
    });
  }
}

// A new folder with git's own beside it, set to read no setting, hook or ignore rule of the machine's, for `use`.
async function withWork({ remote, gitEnv, tmp, left }, use) {
  const folder = fs.mkdtempSync(path.join(tmp, 'flow-deliver-'));
  try {
    const work = path.join(folder, 'work');
    fs.mkdirSync(work);
    // Git's folder is beside the work, so no file of the package or the branch can be in it.
    const env = { ...gitEnv, GIT_DIR: path.join(folder, 'git'), GIT_WORK_TREE: work };
    const run = (step, args, opts) => git(step, args, env, { ...opts, left });
    await run('fetch', ['init', '-q']);
    // A link on the branch is checked out as a plain file, no hook or signing runs, and no ignore rule of the machine's is read.
    for (const [k, v] of [['core.symlinks', 'false'], ['core.hooksPath', '/dev/null'], ['commit.gpgsign', 'false'], ['gc.auto', '0'],
      ['core.excludesFile', '/dev/null'], ['core.attributesFile', '/dev/null']]) {
      await run('fetch', ['config', k, v]);
    }
    await run('fetch', ['remote', 'add', '--', 'origin', remote]);
    // Brings a branch here as `name`, and says whether the remote has it.
    const bring = async (branch, name) => {
      const ref = `refs/heads/${branch}`;
      if ((await run('fetch', ['ls-remote', '--exit-code', 'origin', ref], { also: [2] })).code === 2) return false;
      await run('fetch', ['fetch', '-q', '--depth', '1', '--no-tags', 'origin', `${ref}:refs/heads/${name}`]);
      return true;
    };
    // What is checked out that isn't a plain file: a link, which is checked out looking like one.
    const linked = async () => new Set((await run('fetch', ['ls-files', '-s', '-z'])).stdout.split('\0').filter((l) => l !== '' && !/^100(644|755) /.test(l))
      .map((l) => l.slice(l.indexOf('\t') + 1)));
    return await use({ folder, work, env, run, bring, linked });
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

// A plain file of the folder as text, or undefined.
function textOf(work, at, links) {
  if (!safePath(at) || links.has(at)) return undefined;
  const full = path.join(work, at);
  return fs.lstatSync(full, { throwIfNoEntry: false })?.isFile() ? fs.readFileSync(full, 'utf8') : undefined;
}

// The commit a branch is at and what each of `paths` holds there, as text, or undefined when there is no such branch.
// A path that is no plain file there has no text.
export async function readBranch({ branch, paths, tmp = os.tmpdir(), left, ...set }) {
  mayWrite(branch);
  return withWork({ ...set, tmp, left }, async ({ work, run, bring, linked }) => {
    if (!await bring(branch, 'delivery')) return undefined;
    await run('fetch', ['checkout', '-q', 'delivery']);
    const links = await linked();
    return { commit: (await run('fetch', ['rev-parse', '--verify', 'HEAD'])).stdout.trim(),
      files: new Map(paths.map((p) => [p, textOf(work, p, links)])) };
  });
}

// One try: what the branch holds into a new folder, the package over it, a commit when something changed, and the push.
// With `base`, another branch, the files start as that one's, and the commit is still the next one of `branch`. `bodies`
// is what to write in body files of the package, by path, over what is there. `expect` is given what a path holds before
// anything is written, and throws when nothing may be. The reply's `bodies` is what each body file then holds.
export async function commitPackage({ author, branch, base, files, bodies = new Map(), expect = () => {}, message, tmp = os.tmpdir(), left, ...set }) {
  mayWrite(branch);
  return withWork({ ...set, tmp, left }, async ({ folder, work, env, run, bring, linked }) => {
    const there = await bring(branch, 'delivery');
    const based = base !== undefined && await bring(base, 'base');
    if (there) await run('fetch', ['checkout', '-q', 'delivery']);
    else if (based) await run('fetch', ['checkout', '-q', '-b', 'delivery', 'base']);
    else await run('fetch', ['symbolic-ref', 'HEAD', 'refs/heads/delivery']);
    if (there && based) await run('fetch', ['read-tree', '-u', '--reset', 'base']);
    const links = await linked();
    expect((at) => textOf(work, at, links));
    let count;
    try {
      guard(work, files, links);
      count = writeOut(work, files);
      const once = new Set(files.filter((f) => f.once === true).map((f) => f.path));
      for (const [at, content] of bodies) {
        if (!once.has(at)) throw new Error(`won't write ${at}, which is no body of the package`);
        fs.writeFileSync(path.join(work, at), content);
      }
      count.bodies = new Map([...once].map((at) => [at, textOf(work, at, links)]));
    } catch (e) {
      throw new DeliveryError('write', String(e.message).split(folder).join('the folder'));
    }
    // Forced, so that no ignore rule on the branch leaves a file of the package out.
    await run('commit', ['add', '-A', '-f']);
    const committed = (await run('commit', ['status', '--porcelain'])).stdout.trim() !== '';
    if (committed) {
      await git('commit', ['commit', '-q', '-m', message[0], '-m', message[1]], { ...env, GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email,
        GIT_COMMITTER_NAME: author.name, GIT_COMMITTER_EMAIL: author.email });
    }
    const commit = (await run('commit', ['rev-parse', '--verify', 'HEAD'])).stdout.trim();
    if (committed || !there) await run('push', ['push', '-q', 'origin', `HEAD:refs/heads/${branch}`]);
    return { commit, committed, ...count };
  });
}

// A commit, tried once more on what the branch then holds when the remote refuses the push, or when the fetch fails: git
// now and then misreads a repository in a shared folder.
export const commitTwice = (one) => one().catch((e) => {
  if (e instanceof DeliveryError && ['push', 'fetch'].includes(e.step)) return one();
  throw e;
});

// How long a piece of work has left. What the Chthonios server is asked may not outlast it either: the request itself has
// the client's limit.
export function clock(limit) {
  const until = Date.now() + limit;
  const left = () => until - Date.now();
  const within = (step, work) => {
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new DeliveryError(step, 'it took too long')), Math.max(0, left())); });
    return Promise.race([work, late]).finally(() => clearTimeout(timer));
  };
  return { left, within };
}

// Emits the stored Binding called `binding`: the binding as it is stored, its flow's name and the emit verb's reply.
// Only a sound flow goes any further.
export async function emitBinding(client, { namespace, binding, within }) {
  let stored;
  let flow;
  let reply;
  try {
    stored = await within('emit', client.get(`/namespaces/${encodeURIComponent(namespace)}/Binding/${encodeURIComponent(binding)}`, { apiVersion: BIND_API }));
    flow = stored?.spec?.['flow-bind']?.binds?.name;
    if (typeof flow !== 'string' || !/^[^\s/\\]+$/.test(flow)) throw new Error('the binding names no flow');
    reply = await within('emit', ask(client, { namespace, flow, binding }));
  } catch (e) {
    if (e instanceof DeliveryError) throw e;
    throw new DeliveryError('emit', reasonOf(e));
  }
  const { digest: graph, output, generator, verdict, files } = reply ?? {};
  if (verdict !== 'sound') throw new DeliveryError('emit', `the flow is ${typeof verdict === 'string' ? verdict : 'not checked'}, and only a sound flow is delivered`);
  if (![graph, output].every((d) => typeof d === 'string' && /^[0-9a-f]{64}$/.test(d)) || typeof generator !== 'string' || generator === ''
    || CONTROL.test(generator)) {
    throw new DeliveryError('emit', 'the reply is not an emit: it needs the digests of the graph and the package, and the generator');
  }
  return { stored, flow, graph, output, generator, files };
}

// What a commit of a package says of where it came from.
export const origin = ({ namespace, graph, output, generator }) => `namespace: ${namespace}\ngraph: ${graph}\noutput: ${output}\ngenerator: ${generator}`;

// Writes the FlowDelivery: what was emitted, and the branch and the commit that hold it.
export async function recordDelivery(client, { namespace, binding, flow, graph, output, generator, branch, commit, within }) {
  const record = { apiVersion: FLOW_API, kind: 'FlowDelivery', metadata: { namespace, name: binding },
    spec: { flow: { delivers: { apiVersion: FLOW_API, kind: 'Flow', name: flow }, binding: { apiVersion: BIND_API, kind: 'Binding', name: binding },
      graph, output, generator, branch, commit, computedBy: `chthonios-context-agents ${VERSION}, ${new Date().toISOString()}` } } };
  try {
    await within('record', client.post('/resources', {}, record));
  } catch (e) {
    if (e instanceof DeliveryError) throw e;
    throw new DeliveryError('record', reasonOf(e));
  }
}

// Delivers the stored Binding called `binding`. The same package delivered again makes no commit, and the record is
// written again. A push the remote refuses is tried once more on what the branch then holds.
export async function deliver(client, { namespace, binding, env = process.env, tmp = os.tmpdir(), limit = LIMIT }) {
  const branch = branchOf(namespace, binding);
  const set = settings(env);
  const { left, within } = clock(limit);
  const { flow, graph, output, generator, files } = await emitBinding(client, { namespace, binding, within });
  const message = [`Deliver ${flow} as ${binding}`, origin({ namespace, graph, output, generator })];
  const done = await commitTwice(() => commitPackage({ ...set, branch, files, message, tmp, left }));
  await recordDelivery(client, { namespace, binding, flow, graph, output, generator, branch, commit: done.commit, within });
  const { commit, committed, written, unchanged, removed, kept } = done;
  return { flow, binding, namespace, branch, commit, committed, written, unchanged, removed, kept, record: binding, graph, output, generator };
}
