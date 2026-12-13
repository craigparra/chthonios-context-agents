import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const HARNESSES = ['claude', 'codex', 'opencode'];
export const SCOPES = ['global', 'project'];
// A profile name, as --profile and a manifest's profile must be: it is written into commands and skills.
export const PROFILE = /^[A-Za-z0-9_.-]+$/;

// The locations the installer works with. Anything not given comes from process.env and os.homedir().
export function resolveEnv(given = {}) {
  const home = given.home ?? os.homedir();
  return {
    home,
    cwd: given.cwd ?? process.cwd(),
    xdgConfig: given.xdgConfig ?? (process.env.XDG_CONFIG_HOME || path.join(home, '.config')),
    codexHome: given.codexHome ?? (process.env.CODEX_HOME || path.join(home, '.codex')),
  };
}

function checkScope(scope) {
  if (!SCOPES.includes(scope)) throw new Error(`unknown scope: ${scope}`);
}

// Paths recorded in a manifest are relative to this root: the project, or home.
export function scopeRoot(scope, env) {
  checkScope(scope);
  return scope === 'project' ? env.cwd : env.home;
}

// Relative to root when inside it, else absolute; fromRoot undoes it.
export function toRoot(root, abs) {
  const rel = path.relative(root, abs);
  return rel && rel !== '..' && !rel.startsWith('../') && !path.isAbsolute(rel) ? rel : abs;
}

export function fromRoot(root, p) {
  return path.resolve(root, p);
}

export function manifestPath(scope, env) {
  checkScope(scope);
  return scope === 'project'
    ? path.join(env.cwd, '.chthonios-context.json')
    : path.join(env.xdgConfig, 'chthonios-context', 'manifest.json');
}

// Deepest first for cleanup. Only consider ancestors above the config
// folder when they are inside home.
export function manifestParents(scope, env) {
  if (scope !== 'global') return [];
  const config = toRoot(env.home, env.xdgConfig);
  const parents = [toRoot(env.home, path.dirname(manifestPath(scope, env))), config];
  if (path.isAbsolute(env.xdgConfig) && !path.isAbsolute(config)) {
    for (let dir = path.dirname(config); dir !== '.'; dir = path.dirname(dir)) parents.push(dir);
  }
  return parents;
}

// Every skills folder a harness can use in this scope, relative to the scope root where inside it.
export function knownSkillDirs(scope, env) {
  const root = scopeRoot(scope, env);
  const opencode = scope === 'project' ? '.opencode/skills' : toRoot(root, path.join(env.xdgConfig, 'opencode', 'skills'));
  return ['.claude/skills', '.agents/skills', opencode];
}

// The config files an adapter may hold our MCP entry in, relative to the scope root where inside it.
// Claude's global entry has no file: it goes through `claude mcp add --scope user` (via: 'cli').
export function mcpConfigFiles(harness, scope, env) {
  const root = scopeRoot(scope, env);
  const g = (...p) => toRoot(root, path.join(...p));
  const project = scope === 'project';
  switch (harness) {
    case 'claude': return project ? ['.mcp.json'] : [];
    case 'codex': return project ? ['.codex/config.toml'] : [g(env.codexHome, 'config.toml')];
    case 'opencode': return project
      ? ['opencode.jsonc', 'opencode.json', '.opencode/opencode.jsonc', '.opencode/opencode.json']
      : [g(env.xdgConfig, 'opencode', 'opencode.jsonc'), g(env.xdgConfig, 'opencode', 'opencode.json')];
    default: throw new Error(`unknown harness: ${harness}`);
  }
}

// Where our server sits inside a harness's JSON config (null: not JSON), and the other top-level keys
// an install may add and own. Adapters use these; validateManifest holds manifests to them.
const MCP_JSON_PATH = { claude: ['mcpServers', 'chthonios-context'], codex: null, opencode: ['mcp', 'servers', 'chthonios-context'] };
const MCP_OWN_KEYS = { claude: [], codex: [], opencode: ['$schema'] };

export function mcpJsonPath(harness) {
  if (!(harness in MCP_JSON_PATH)) throw new Error(`unknown harness: ${harness}`);
  return MCP_JSON_PATH[harness];
}

export function mcpOwnKeys(harness) {
  if (!(harness in MCP_OWN_KEYS)) throw new Error(`unknown harness: ${harness}`);
  return MCP_OWN_KEYS[harness];
}

export function mcpViaCli(harness, scope) {
  return harness === 'claude' && scope === 'global';
}

// One target per skills folder: OpenCode reads .claude/skills and .agents/skills, so it joins
// Claude's folder, else Codex's, and gets its own folder only when neither is selected.
export function skillTargets(harnesses, scope, env) {
  for (const h of harnesses) if (!HARNESSES.includes(h)) throw new Error(`unknown harness: ${h}`);
  checkScope(scope);
  const on = new Set(harnesses);
  const targets = [];
  if (on.has('claude')) targets.push({ dir: '.claude/skills', harnesses: ['claude'] });
  if (on.has('codex')) targets.push({ dir: '.agents/skills', harnesses: ['codex'] });
  if (on.has('opencode')) {
    if (targets.length) targets[0].harnesses.push('opencode');
    else targets.push({ dir: knownSkillDirs(scope, env)[2], harnesses: ['opencode'] });
  }
  return targets;
}

// Check the whole path before a preview and again before writing. A dangling
// link must never be mistaken for a missing file. macOS aliases /tmp and /var.
export function checkPath(file) {
  if (!path.isAbsolute(file)) throw new Error(`expected an absolute path: ${file}`);
  let current = '/';
  for (const part of file.split('/').filter(Boolean)) {
    current = path.join(current, part);
    const st = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!st) return;
    if (st.isSymbolicLink()) {
      if (process.platform === 'darwin' && ['/tmp', '/var'].includes(current) && fs.realpathSync(current) === '/private' + current) continue;
      throw new Error(`refusing symlink: ${current}`);
    }
    if (current === file) return st;
  }
}
