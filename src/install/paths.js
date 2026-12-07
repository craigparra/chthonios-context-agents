import os from 'node:os';
import path from 'node:path';

export const HARNESSES = ['claude', 'codex', 'opencode'];
export const SCOPES = ['global', 'project'];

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
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : abs;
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

// One target per skills folder: OpenCode reads .claude/skills and .agents/skills, so it joins
// Claude's folder, else Codex's, and gets its own folder only when neither is selected.
export function skillTargets(harnesses, scope, env) {
  for (const h of harnesses) if (!HARNESSES.includes(h)) throw new Error(`unknown harness: ${h}`);
  const root = scopeRoot(scope, env);
  const on = new Set(harnesses);
  const targets = [];
  if (on.has('claude')) targets.push({ dir: '.claude/skills', harnesses: ['claude'] });
  if (on.has('codex')) targets.push({ dir: '.agents/skills', harnesses: ['codex'] });
  if (on.has('opencode')) {
    if (targets.length) targets[0].harnesses.push('opencode');
    else {
      const dir = scope === 'project' ? '.opencode/skills' : toRoot(root, path.join(env.xdgConfig, 'opencode', 'skills'));
      targets.push({ dir, harnesses: ['opencode'] });
    }
  }
  return targets;
}
