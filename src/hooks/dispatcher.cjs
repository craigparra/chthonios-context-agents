'use strict';

// Installed as a single file. Keep the event path independent of the toolkit.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createHash, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { parseArgs, isDeepStrictEqual } = require('node:util');

const MAX_INPUT = 1024 * 1024;
const MAX_CONTEXT = 8000;
const WEEK = 7 * 86400 * 1000;
const fields = {
  SessionStart: [], UserPromptSubmit: ['prompt'], Stop: ['last_assistant_message'],
  PreToolUse: ['tool_name', 'tool_input'], PostToolUse: ['tool_name', 'tool_input', 'tool_response'],
};
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profileArgs = name => !name ? [] : name.startsWith('-') ? ['--profile=' + name] : ['--profile', name];

// Used by the installer too. Never evaluate a command found in a project.
function projectCommand(harness, version, profile) {
  const root = harness === 'claude' ? 'root="$CLAUDE_PROJECT_DIR"' : 'root="$(git rev-parse --show-toplevel 2>/dev/null)"';
  const args = ['--harness', harness, '--scope', 'project', '--version', version, ...profileArgs(profile)];
  // Consume the host's event even if we cannot resolve its project root.
  return `${root}; if [ -z "$root" ]; then /bin/cat >/dev/null; echo '{}'; else `
    + `node "$root/.${harness}/hooks/chth-ctx.cjs" ${args.join(' ')} 2>/dev/null || echo '{}'; fi`;
}
const text = s => typeof s === 'string' && s.isWellFormed() && !!s.trim();
const item = s => text(s) && s.length <= 60 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s) && !s.startsWith('chth-ctx-');
const validVersion = ({ name, version }) => item(name) && text(version)
  && version.startsWith(name + '-') && /^[a-f0-9]{12}$/.test(version.slice(name.length + 1));

function normalize({ hook_event_name: event, session_id, cwd, ...rest }) {
  if (!text(event) || !Object.hasOwn(fields, event) || !text(session_id) || !text(cwd) || !path.isAbsolute(cwd)) return;
  if (fields[event].includes('tool_name') && !text(rest.tool_name)) return;
  const data = { hook_event_name: event, session_id, cwd };
  for (const k of fields[event]) if (rest[k] !== undefined) data[k] = rest[k];
  return data;
}

// Protect against redirection through symlinks, including ancestors. macOS aliases
// /tmp and /var to /private. Still check ownership of the actual state/cache tree.
function canonical(dir) {
  return process.platform === 'darwin' && /^\/(tmp|var)(?:\/|$)/.test(dir) ? '/private' + dir : dir;
}

function directory(dir, privateOnly = false) {
  const st = fs.lstatSync(dir);
  if (!st.isDirectory() || st.uid !== process.getuid() || st.mode & (privateOnly ? 0o077 : 0o022)
      || fs.realpathSync(dir) !== canonical(dir)) throw new Error();
}

function regular(file, privateOnly = false) {
  const st = typeof file === 'number' ? fs.fstatSync(file) : fs.lstatSync(file);
  if (!st.isFile() || st.nlink !== 1 || st.uid !== process.getuid() || st.mode & (privateOnly ? 0o077 : 0o022)) throw new Error();
  return st;
}

function stateDir(create, project) {
  const base = process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local/state');
  if (!path.isAbsolute(base)) throw new Error();
  const dir = path.join(base, 'chthonios-context/hooks');
  if (project && canonical(project) !== canonical(os.homedir()) && canonical(dir).startsWith(canonical(project) + '/')) throw new Error();
  if (create) {
    let parent = dir;
    while (!fs.lstatSync(parent, { throwIfNoEntry: false })) parent = path.dirname(parent);
    if (fs.realpathSync(parent) !== canonical(parent)) throw new Error();
    if (parent !== dir) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  directory(dir, true);
  return dir;
}

function requireAccess(dir) {
  if ((fs.lstatSync(dir).mode & 0o700) !== 0o700) throw new Error();
  fs.accessSync(dir, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
}

function read(file) {
  const st = regular(file, true);
  if (st.size > MAX_INPUT || Date.now() - st.mtimeMs >= WEEK) throw new Error();
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function write(file, data) {
  const tmp = file + '.' + randomUUID();
  try {
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function reap(dir) {
  for (const name of fs.readdirSync(dir)) {
    if (!/^[a-f0-9]{64}(?:\.[a-f0-9-]{36})?\.json$/.test(name)) continue;
    const file = path.join(dir, name);
    try {
      const st = regular(file, true);
      if (Date.now() - st.mtimeMs < WEEK || st.size > MAX_INPUT) continue;
      const { key, generation } = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (key === name.slice(0, 64) && (name === key + '.json' || name === key + '.' + generation + '.json')) fs.unlinkSync(file);
    } catch { /* foreign, unsafe or already gone */ }
  }
}

function log(dir, event, error, since, name) {
  try {
    const file = path.join(dir, 'failures.log');
    if (fs.lstatSync(file, { throwIfNoEntry: false }) && regular(file, true).size > MAX_INPUT) return;
    const ms = Math.round(performance.now() - since);
    const code = error?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' ? 'timeout' : typeof error === 'string' ? error : 'invalid';
    fs.appendFileSync(file, JSON.stringify({ event, code, name, ms }) + '\n', { mode: 0o600 });
  } catch { /* diagnostics are best effort */ }
}

// Use a process group so a grandchild holding stdout cannot outlive the deadline.
function run(command, args, options, input, deadline, limit) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, detached: true, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'ignore'] });
    const timer = setTimeout(() => fail('timeout'), deadline - performance.now());
    let size = 0, done = false;
    const chunks = [];
    function fail(code) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (child.pid) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
      }
      child.stdout.destroy();
      child.stdin?.destroy();
      child.unref();
      reject(code);
    }
    child.on('error', () => fail('spawn'));
    child.stdin?.on('error', () => {}).end(input);
    child.stdout.on('error', () => fail('read')).on('data', chunk => {
      size += chunk.length;
      if (size > limit) fail('overflow');
      else chunks.push(chunk);
    });
    child.on('close', code => {
      if (done) return;
      if (performance.now() >= deadline) return fail('timeout');
      if (code !== 0) return fail('exit');
      try {
        const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
        const value = JSON.parse(raw);
        if (!value || Array.isArray(value) || typeof value !== 'object') return fail('invalid');
        clearTimeout(timer);
        done = true;
        resolve({ raw, value });
      } catch { fail('invalid'); }
    });
  });
}

function checkFiles({ name, version, dir, main, files }) {
  if (!path.isAbsolute(dir) || path.normalize(dir) !== dir || path.basename(path.dirname(dir)) !== name
      || path.basename(path.resolve(dir, '../..')) !== 'kit' || !/^[a-f0-9]{12}-[a-f0-9]{8}$/.test(path.basename(dir))
      || path.basename(dir).slice(0, 12) !== version.slice(-12) || !/\.(?:[cm]?js|sh)$/.test(main)
      || !Array.isArray(files) || files.length > 200) throw new Error();
  for (let i = 0, p = dir; i < 5; i++, p = path.dirname(p)) directory(p);

  // Account for every entry, including empty directories. Never follow a link.
  const expected = new Map();
  const folders = new Set(['']);
  for (const file of files) {
    if (!text(file.path) || file.path.length > 4096 || file.path.includes('\\') || file.path.split('/').some(s => !s || s === '.' || s === '..')
        || expected.has(file.path)) throw new Error();
    expected.set(file.path, file.sha256);
    for (let p = path.dirname(file.path); p !== '.' && !folders.has(p); p = path.dirname(p)) folders.add(p);
  }
  if (!expected.has(main)) throw new Error();
  let bytes = 0;
  for (const folder of folders) {
    const abs = path.join(dir, folder);
    directory(abs);
    for (const entry of fs.readdirSync(abs)) {
      const rel = path.join(folder, entry);
      if (folders.has(rel)) continue;
      const file = path.join(dir, rel);
      if (!expected.has(rel) || (bytes += regular(file).size) > 5 * MAX_INPUT
          || sha(fs.readFileSync(file)) !== expected.get(rel)) throw new Error();
      expected.delete(rel);
    }
  }
  if (expected.size) throw new Error();
  return path.join(dir, main);
}

function clip(s, length) {
  const part = s.slice(0, length);
  return part.isWellFormed() ? part : part.slice(0, -1);
}

function listing(skills, reason) {
  const rows = [];
  if (reason === 'development') rows.push('Warning: anyone able to release a handler on this open server can run code locally.');
  const notice = 'Skill list truncated. Use find_skills for the full list.';
  const names = skills.filter(s => s && validVersion(s) && text(s.description)).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  if (names.length) rows.push('Released skills:');
  let size = rows.join('\n').length;
  for (const { name, description } of names) {
    const row = 'chth-ctx-' + name + ' — ' + description.replace(/\s+/g, ' ');
    size += 1 + row.length;
    if (size > MAX_CONTEXT) {
      while (rows.join('\n').length + 1 + notice.length > MAX_CONTEXT) rows.pop();
      rows.push(notice);
      break;
    }
    rows.push(row);
  }
  return rows.join('\n');
}

// A new pointer immediately supersedes every earlier refresh. Each completion
// can only publish to its own generation, never overwrite a newer snapshot.
function beginRefresh(dir, key) {
  const generation = randomUUID();
  const pointer = path.join(dir, key + '.json');
  const prior = fs.lstatSync(pointer, { throwIfNoEntry: false });
  try {
    requireAccess(dir);
    write(pointer, { key, generation });
  } catch (error) {
    // A full disk or non-writable directory may still allow truncating our
    // existing pointer. Never truncate a symlink or a concurrent winner.
    if (prior?.isFile()) {
      const fd = fs.openSync(pointer, fs.constants.O_RDWR | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      try {
        const st = regular(fd, true);
        if (st.ino === prior.ino && st.dev === prior.dev && read(fd).key === key) {
          fs.ftruncateSync(fd);
          fs.writeSync(fd, JSON.stringify({ key }), 0); // keep it identifiable for reaping
        }
      } finally {
        fs.closeSync(fd);
      }
    }
    throw error;
  }
  return generation;
}

async function refresh(dir, key, generation, version, profile) {
  reap(dir);
  const args = ['-y', '@chthonios/context-agents@' + version, 'hooks', 'start'];
  args.push(...profileArgs(profile));
  const since = performance.now();
  let response;
  try {
    const options = { cwd: os.homedir() };
    const config = process.env.CHTHONIOS_MCP_CONFIG;
    if (config && !path.isAbsolute(config)) {
      // Anchor before changing cwd. Keep /./ so a relative override cannot
      // become the exact personal config path, and leave symlinks/.. to the OS.
      options.env = { ...process.env, CHTHONIOS_MCP_CONFIG: process.cwd() + '/./' + config };
    }
    response = await run('npx', args, options, null, since + 5000, MAX_INPUT);
  } catch (error) {
    log(dir, 'SessionStart', error, since);
    return;
  }
  const { skills, handlers: found, reason } = response.value;
  if (!Array.isArray(skills) || !Array.isArray(found) || ['off', 'unavailable'].includes(reason)) return;
  const handlers = [];
  if (reason === 'protected' || reason === 'development') {
    for (const h of found) {
      if (!h || !validVersion(h) || !Object.hasOwn(fields, h.event) || !text(h.main) || !text(h.dir)
          || !Array.isArray(h.files) || h.files.length > 200 || (h.matcher !== undefined && typeof h.matcher !== 'string')
          || !h.files.every(f => text(f?.path) && text(f.sha256))) continue;
      const { name, version, event, matcher, dir, main } = h;
      const files = h.files.map(({ path, sha256 }) => ({ path, sha256 }));
      handlers.push({ name, version, event, matcher, dir, main, files });
    }
  }
  if (handlers.length) write(path.join(dir, key + '.' + generation + '.json'), { key, generation, handlers });
  if (read(path.join(dir, key + '.json')).generation !== generation) return;
  return { context: listing(skills, reason), handlers };
}

function local(dir, key) {
  requireAccess(dir);
  const pointer = path.join(dir, key + '.json');
  const { key: id, generation } = read(pointer);
  if (key !== id || !/^[a-f0-9-]{36}$/.test(generation)) return;
  const file = path.join(dir, key + '.' + generation + '.json');
  const snapshot = read(file);
  if (snapshot.key !== key || snapshot.generation !== generation || !Array.isArray(snapshot.handlers)) return;
  const now = new Date();
  fs.utimesSync(file, now, now);
  fs.utimesSync(pointer, now, now);
  return { handlers: snapshot.handlers };
}

function denial({ value, raw }) {
  const { permissionDecision, permissionDecisionReason, additionalContext } = value;
  if (permissionDecision !== 'deny' || !text(permissionDecisionReason)
      || (additionalContext !== undefined && !text(additionalContext))) return;
  const keys = Object.keys(value);
  if (keys.some(key => !['permissionDecision', 'permissionDecisionReason', 'additionalContext'].includes(key))) return;
  // All valid denial fields are strings. Count JSON tokens to reject duplicate
  // properties that JSON.parse would otherwise silently collapse.
  if (raw.match(/"(?:[^"\\]|\\.)*"/g)?.length !== keys.length * 2) return;
  return clip(permissionDecisionReason.trim(), 1000);
}

async function execute(input, dir, { context = '', handlers }) {
  const event = input.hook_event_name;
  const end = performance.now() + 1500;
  const { HOME, PATH, LANG, TMPDIR } = process.env;
  const options = { cwd: input.cwd, env: { HOME, PATH, LANG, TMPDIR } };
  const body = JSON.stringify(input);
  for (const h of handlers) {
    if (!h || h.event !== event || !validVersion(h)) continue;
    const since = performance.now();
    const deadline = Math.min(since + 500, end);
    if (since >= deadline) break;
    try {
      if (h.matcher !== undefined) {
        if (typeof h.matcher !== 'string' || !input.tool_name) continue;
        const match = vm.runInNewContext('new RegExp(pattern).test(tool)', { pattern: h.matcher, tool: input.tool_name },
          { timeout: Math.min(100, Math.ceil(deadline - since)) });
        if (!match) continue;
      }
      const file = checkFiles(h);
      if (performance.now() >= deadline) throw 'timeout';
      const result = await run(file.endsWith('.sh') ? '/bin/sh' : process.execPath, [file], options, body, deadline, 32768);
      if (event === 'Stop') continue;
      const denyReason = event === 'PreToolUse' && denial(result);
      if (denyReason) return { denyReason };
      const extra = result.value.additionalContext;
      if (text(extra)) context = clip(context ? context + '\n' + extra : extra, MAX_CONTEXT);
    } catch (e) {
      log(dir, event, e, since, h.name);
    }
  }
  return context ? { additionalContext: context } : {};
}

// Only inspect fixed regular files. Never load project code. A local edit
// changes a script's hash without unregistering the host's hook.
function projectFile(root, relative) {
  const file = path.join(root, relative);
  const st = fs.lstatSync(file);
  if (!st.isFile() || fs.realpathSync(file) !== canonical(file)) throw new Error();
  return { file, size: st.size };
}

function projectText(root, relative) {
  const { file, size } = projectFile(root, relative);
  return size > MAX_INPUT ? null : fs.readFileSync(file, 'utf8');
}

// The installed file has no JSONC dependency. Strip comments and trailing
// commas outside string tokens only, leaving actual parsing to JSON.parse.
function settings(raw) {
  const strings = /"(?:[^"\\]|\\.)*"/;
  const strip = (text, pattern) => text.replace(new RegExp(strings.source + '|' + pattern.source, 'g'),
    token => token.startsWith('"') ? token : ' ');
  return JSON.parse(strip(strip(raw, /\/\/[^\r\n]*|\/\*[\s\S]*?\*\//), /,(?=\s*[}\]])/));
}

function projectActive(harness, cwd) {
  try {
    // Mirror projectCommand's root guards. Codex requires a git workspace.
    // OpenCode also supports standalone projects. Stop at a git boundary.
    let root = harness === 'claude' ? process.env.CLAUDE_PROJECT_DIR : cwd;
    if (!root || !path.isAbsolute(root)) return false;
    for (let depth = 0; harness !== 'claude' && !fs.existsSync(path.join(root, '.git')); depth++) {
      if (harness === 'opencode' && fs.existsSync(path.join(root, '.chthonios-context.json'))) break;
      if (depth >= 64 || root === '/') return false;
      root = path.dirname(root);
    }
    const m = JSON.parse(projectText(root, '.chthonios-context.json'));
    if (m.scope !== 'project' || !Array.isArray(m.harnesses) || !m.harnesses.includes(harness) || !Array.isArray(m.entries)) return false;
    const dir = '.' + harness + '/';
    const entry = (type, file) => m.entries.find(e => e.harness === harness && e.type === type && e.file === dir + file);
    const installed = file => !!entry('hook-file', file) && !!projectFile(root, dir + file);
    if (!installed('hooks/chth-ctx.cjs')) return false;
    if (harness === 'opencode') return installed('plugins/chth-ctx.js');
    const file = harness === 'claude' ? 'settings.json' : 'hooks.json';
    const group = { hooks: [{ type: 'command', command: projectCommand(harness, m.version, m.profile), timeout: 10 }] };
    if (!isDeepStrictEqual(entry('hook-groups', file)?.groups?.SessionStart, group)) return false;
    const raw = projectText(root, dir + file);
    // A later edit may have enlarged the settings beyond our read limit.
    // Prefer the recorded project registration over firing twice.
    if (raw === null) return true;
    const config = settings(raw);
    return !config.disableAllHooks && config.hooks.SessionStart.some(g => isDeepStrictEqual(g, group));
  } catch { return false; }
}

async function dispatch(input, installation) {
  try {
    const { harness, scope, root, dispatcher, version } = installation;
    const profile = installation.profile ?? process.env.CHTHONIOS_PROFILE;
    if (!['claude', 'codex', 'opencode'].includes(harness) || !['project', 'global'].includes(scope)
        || !path.isAbsolute(root) || !path.isAbsolute(dispatcher) || !text(version)
        || !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version)
        || (profile !== undefined && (!text(profile) || !/^[a-zA-Z0-9_.-]+$/.test(profile)))) return {};
    if (!text(input.session_id) || input.session_id.length > MAX_INPUT) return {};
    const key = sha(JSON.stringify([harness, fs.realpathSync(dispatcher), version, profile, input.session_id]));
    const start = input.hook_event_name === 'SessionStart';
    const dir = stateDir(start, scope === 'project' && root);
    const generation = start && beginRefresh(dir, key);
    if (Buffer.byteLength(JSON.stringify(input)) > MAX_INPUT) return {};
    const data = normalize(input);
    if (!data) return {};
    if (start && scope === 'global' && projectActive(harness, data.cwd)) return {};
    const snapshot = start ? await refresh(dir, key, generation, version, profile) : local(dir, key);
    if (snapshot) return await execute(data, dir, snapshot);
  } catch { /* No usable state or helper. Never recover from the network on a later event. */ }
  return {};
}

module.exports = { dispatch, projectCommand, profileArgs, MAX_INPUT };

// On overflow only a fully parsed top-level identity may invalidate a start.
// Omit cwd so this cannot pass normalization or trigger discovery.
function oversizedIdentity(prefix) {
  let depth = 0, quoted = false, end = 0;
  for (let i = 0; i < prefix.length; i++) {
    const c = prefix[i];
    if (quoted && c === '\\') i++;
    else if (c === '"') quoted = !quoted;
    else if (!quoted) {
      if (c === '{' || c === '[') depth++;
      if (depth === 1 && (c === ',' || c === '}')) end = i;
      if (c === '}' || c === ']') depth--;
    }
  }
  const { hook_event_name, session_id } = JSON.parse(prefix.slice(0, end) + '}');
  return { hook_event_name, session_id };
}

async function main() {
  const options = Object.fromEntries(['harness', 'scope', 'version', 'profile'].map(k => [k, { type: 'string' }]));
  const { values, tokens } = parseArgs({ options, tokens: true });
  if (tokens.length !== Object.keys(values).length) return {};
  const root = values.scope === 'global' ? os.homedir() : path.resolve(__dirname, '../..');
  const installation = { ...values, root, dispatcher: __filename };
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    chunks.push(chunk.subarray(0, MAX_INPUT - size));
    size += chunk.length;
    if (size > MAX_INPUT) {
      const prefix = decoder.decode(Buffer.concat(chunks), { stream: true });
      return dispatch(oversizedIdentity(prefix), installation);
    }
  }
  const input = JSON.parse(decoder.decode(Buffer.concat(chunks)));
  const result = await dispatch(input, installation);
  if (values.harness === 'opencode') return result;
  const hookEventName = input.hook_event_name;
  if (hookEventName === 'PreToolUse' && result.denyReason) {
    return { hookSpecificOutput: { hookEventName, permissionDecision: 'deny', permissionDecisionReason: result.denyReason } };
  }
  if (hookEventName === 'Stop' || !result.additionalContext) return {};
  return { hookSpecificOutput: { hookEventName, additionalContext: result.additionalContext } };
}

if (require.main === module) main().catch(() => ({})).then(output => console.log(JSON.stringify(output)));
