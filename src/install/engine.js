import fs from 'node:fs';
import path from 'node:path';
import { renderSkills } from './skills.js';
import { hashDir, hashFiles } from './manifest.js';
import { resolveEnv, scopeRoot, skillTargets, fromRoot } from './paths.js';
import { PACKAGE } from '../version.js';

// The adapter contract every harness implements (Tasks 9-11):
//
//   { id: 'claude'|'codex'|'opencode',
//     detect(env) → boolean,
//     mcpActions(scope, env, server: { command, args } | null) → Action[],   // null plans the removal
//     inspect(scope, env) → { ours: Entry[], foreign: string[] } }
//
// An Action is
//   { kind: 'write-dir'|'remove-dir'|'edit-file'|'run',
//     describe: string,                 // one line for the plan and for InstallError.step
//     do(): Promise<undo>,              // undo: a function, or { undo(), commit() }; commit runs once the whole run succeeded
//     entry?: Entry,                    // what the manifest records once this action has succeeded (installs only)
//     target?: string,                  // how a conflict on this action is named (default: the entry's path or file#key)
//     exists?(): boolean }              // whether our item is already there (used by conflicts())
//
// Paths in entries are relative to the scope root (project: cwd; global: home), so a committed
// project manifest works on every machine. editFileAction gives adapters backups and rollback.

export const KEY = 'chthonios-context';
export const BAK = '.chth-ctx.bak';

export class InstallError extends Error {
  constructor(step, cause) {
    super(`${step}: ${cause?.message ?? cause}`, { cause });
    this.name = 'InstallError';
    this.step = step;
  }
}

// Removes the directories from `dir` up to and including `created` (what mkdir -p made), while empty.
function pruneEmpty(dir, created) {
  if (!created) return;
  for (let d = dir; d.length >= created.length && d.startsWith(created); d = path.dirname(d)) {
    try {
      fs.rmdirSync(d);
    } catch {
      return;
    }
  }
}

function writeFiles(dir, files) {
  for (const [rel, text] of files) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  }
}

// An edit to one config file. The file is copied to <file>.chth-ctx.bak first; undo restores it,
// commit deletes the copy. A file the edit created is deleted on undo, with the folders made for it.
export function editFileAction({ describe, file, edit, entry, target, exists }) {
  return {
    kind: 'edit-file',
    describe,
    entry,
    target,
    exists,
    async do() {
      const bak = file + BAK;
      const before = fs.existsSync(file) ? fs.readFileSync(file) : null;
      if (before !== null) fs.copyFileSync(file, bak);
      const created = fs.mkdirSync(path.dirname(file), { recursive: true });
      const undo = () => {
        if (before !== null) {
          fs.writeFileSync(file, before);
          fs.rmSync(bak, { force: true });
        } else {
          fs.rmSync(file, { force: true });
          pruneEmpty(path.dirname(file), created);
        }
      };
      try {
        await edit();
      } catch (err) {
        undo();
        throw err;
      }
      return { undo, commit: () => fs.rmSync(bak, { force: true }) };
    },
  };
}

function writeDirAction({ root, rel, files, harnesses }) {
  const abs = fromRoot(root, rel);
  return {
    kind: 'write-dir',
    describe: `write ${rel}`,
    entry: { type: 'skill-dir', path: rel, harnesses, hash: hashFiles(files) },
    target: rel,
    exists: () => fs.existsSync(abs),
    async do() {
      const bak = abs + BAK;
      const had = fs.existsSync(abs);
      if (had) {
        fs.rmSync(bak, { recursive: true, force: true });
        fs.renameSync(abs, bak);
      }
      const created = fs.mkdirSync(path.dirname(abs), { recursive: true });
      const undo = () => {
        fs.rmSync(abs, { recursive: true, force: true });
        if (had) fs.renameSync(bak, abs);
        else pruneEmpty(path.dirname(abs), created);
      };
      try {
        writeFiles(abs, files);
      } catch (err) {
        undo();
        throw err;
      }
      return { undo, commit: () => fs.rmSync(bak, { recursive: true, force: true }) };
    },
  };
}

function removeDirAction({ root, rel }) {
  const abs = fromRoot(root, rel);
  return {
    kind: 'remove-dir',
    describe: `remove ${rel}`,
    async do() {
      if (!fs.existsSync(abs)) return undefined;
      const bak = abs + BAK;
      fs.rmSync(bak, { recursive: true, force: true });
      fs.renameSync(abs, bak);
      return { undo: () => fs.renameSync(bak, abs), commit: () => fs.rmSync(bak, { recursive: true, force: true }) };
    },
  };
}

function adapterFor(adapters, id) {
  const a = Array.isArray(adapters) ? adapters.find((x) => x.id === id) : adapters?.[id];
  if (!a) throw new Error(`no adapter for harness: ${id}`);
  return a;
}

// Identity of an entry across plans: a skill folder by its path, an MCP entry by its harness.
function entryKey(e) {
  return e.type === 'skill-dir' ? `skill-dir\0${e.path}` : `mcp-entry\0${e.harness}`;
}

function entryLabel(e) {
  return e.type === 'skill-dir' ? e.path : `${e.file ?? e.harness}#${e.key}`;
}

export function mcpServer(version, profile) {
  return { command: 'npx', args: ['-y', `${PACKAGE}@${version}`, 'mcp', ...(profile ? ['--profile', profile] : [])] };
}

// Removal actions for manifest entries, MCP entries removed once per harness.
function removals(entries, scope, env, adapters) {
  const root = scopeRoot(scope, env);
  const actions = [];
  const harnesses = new Set();
  for (const e of entries) {
    if (e.type === 'skill-dir') actions.push(removeDirAction({ root, rel: e.path }));
    else if (e.type === 'mcp-entry' && !harnesses.has(e.harness)) {
      harnesses.add(e.harness);
      actions.push(...adapterFor(adapters, e.harness).mcpActions(scope, env, null));
    }
  }
  return actions;
}

// Skill folders for every target, then each harness's MCP entry. With a manifest of the same
// scope, entries it lists that this plan no longer writes are removed at the end.
export function planInstall({ harnesses, scope, env, version, profile, manifest, adapters }) {
  env = resolveEnv(env);
  const root = scopeRoot(scope, env);
  const rendered = renderSkills({ cli: `npx -y ${PACKAGE}@${version}`, profile });
  const actions = [];
  for (const t of skillTargets(harnesses, scope, env)) {
    for (const [name, files] of rendered) {
      actions.push(writeDirAction({ root, rel: `${t.dir}/${name}`, files, harnesses: t.harnesses }));
    }
  }
  const server = mcpServer(version, profile);
  for (const h of harnesses) actions.push(...adapterFor(adapters, h).mcpActions(scope, env, server));
  if (manifest && manifest.scope === scope) {
    const planned = new Set(actions.filter((a) => a.entry).map((a) => entryKey(a.entry)));
    actions.push(...removals(manifest.entries.filter((e) => !planned.has(entryKey(e))), scope, env, adapters));
  }
  return actions;
}

// The manifest's harnesses, scope and profile at the running version.
export function planUpdate({ manifest, env, version, adapters }) {
  return planInstall({
    harnesses: manifest.harnesses, scope: manifest.scope, env, version, profile: manifest.profile, manifest, adapters,
  });
}

// Everything the manifest lists. A skill folder whose hash no longer matches is kept under --yes,
// and otherwise removed only if confirm(path) resolves true. Folders already gone are skipped.
export async function planUninstall({ manifest, env, yes, confirm, adapters }) {
  env = resolveEnv(env);
  const root = scopeRoot(manifest.scope, env);
  const kept = [];
  const remove = [];
  for (const e of manifest.entries) {
    if (e.type === 'skill-dir') {
      const abs = fromRoot(root, e.path);
      if (!fs.existsSync(abs)) continue;
      if (hashDir(abs) !== e.hash && (yes || !confirm || !(await confirm(e.path)))) {
        kept.push(e.path);
        continue;
      }
    }
    remove.push(e);
  }
  return { actions: removals(remove, manifest.scope, env, adapters), kept };
}

// Runs the actions in order. On the first failure, undoes what was done in reverse order and
// throws InstallError(step, cause). Backups are deleted only once every action has succeeded.
export async function apply(actions) {
  const done = [];
  for (const action of actions) {
    let result;
    try {
      result = await action.do();
    } catch (cause) {
      const err = new InstallError(action.describe, cause);
      const failures = [];
      for (const d of done.reverse()) {
        try {
          await d.undo?.();
        } catch (e) {
          failures.push(e);
        }
      }
      if (failures.length) err.rollbackErrors = failures;
      throw err;
    }
    done.push(typeof result === 'function' ? { undo: result } : (result ?? {}));
  }
  for (const d of done) {
    try {
      await d.commit?.();
    } catch {
      // A backup that can't be deleted doesn't undo a finished install.
    }
  }
}

// Items the plan would write that already exist but the manifest doesn't list.
export function conflicts(actions, manifest) {
  const listed = new Set((manifest?.entries ?? []).map(entryKey));
  return actions
    .filter((a) => a.entry && a.exists?.() && !listed.has(entryKey(a.entry)))
    .map((a) => a.target ?? entryLabel(a.entry));
}

// The manifest to write after a successful apply: the entries of the actions that installed something.
export function manifestFrom({ version, scope, harnesses, profile, actions }) {
  const entries = new Map();
  for (const a of actions) if (a.entry) entries.set(entryKey(a.entry), a.entry);
  return { version, scope, harnesses: [...harnesses], ...(profile ? { profile } : {}), entries: [...entries.values()] };
}
