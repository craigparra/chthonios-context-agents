import fs from 'node:fs';
import path from 'node:path';
import { renderBootstrap, BOOTSTRAP, SKILLS, PREFIX } from './skills.js';
import { hookAssets } from './hook-config.js';
import { hookProblem, installHook, removeHook } from './hooks.js';
import { entryKey, hashDir, hashFiles } from './manifest.js';
import { editJsonc, jsoncCleanup } from './edit.js';
import {
  HARNESSES, SCOPES, PROFILE, checkPath, resolveEnv, scopeRoot, skillTargets, fromRoot, toRoot, knownSkillDirs, mcpConfigFiles, mcpViaCli,
  mcpJsonPath, mcpOwnKeys, manifestParents,
} from './paths.js';
import { PACKAGE } from '../version.js';

// The adapter contract every harness implements (Tasks 9-11):
//
//   { id: 'claude'|'codex'|'opencode',
//     detect(env) → boolean,
//     mcpActions(scope, env, server: { command, args } | null, entry?: Entry) → Action[],
//         // server null plans the removal; entry is then the manifest's entry (pass entry.created to editFileAction's cleanup)
//     inspect(scope, env) → { ours: Entry[], foreign: string[] } }
//
// An Action is
//   { kind: 'write-dir'|'remove-dir'|'edit-file'|'run',
//     describe: string,                 // one line for the plan and for InstallError.step
//     do(): Promise<undo>,              // undo: a function, or { undo(), commit() }; commit runs once the whole run succeeded.
//                                       // A do() that fails must undo its own partial work first.
//     entry?: Entry,                    // what the manifest records once this action has succeeded (installs only)
//     target?: string,                  // how a conflict on this action is named (default: the entry's path or file#key)
//     exists?(): boolean,               // whether our item is already there (used by conflicts())
//     same?(): boolean }                // whether what is there is exactly what this action writes: then it is no conflict
//
// Entries (see manifest.js) may carry created: { dirs?: string[], file?: boolean, objects?: string[][], keys?: string[] }:
// the folders the install made, whether it made the config file, the parent JSON objects it made, and other top-level
// keys it owns (e.g. OpenCode's $schema). Uninstall removes what it created once nothing else is left in it.
// Paths are relative to the scope root (project: cwd; global: home), so a committed project manifest works anywhere.
// An adapter must write its MCP entry to one of paths.mcpConfigFiles(harness, scope, env), or through the CLI
// where paths.mcpViaCli(harness, scope); manifests naming anything else are rejected.
//
// API (Task 12):
//   planInstall({ harnesses, scope, env, version, profile, manifest, adapters, yes, confirm }) → Promise<{ actions, kept }>
//   planUpdate({ manifest, env, version, adapters, yes, confirm })                            → Promise<{ actions, kept }>
//   planUninstall({ manifest, env, adapters, yes, confirm })                                  → Promise<{ actions, kept, entries }>
//   apply(actions) → Promise<{ warnings: string[] }>        throws InstallError(step, cause) after rolling back
//   conflicts(actions, manifest) → string[]
//   manifestFrom({ version, scope, harnesses, profile, actions }) → Manifest
//   validateManifest(manifest, env)                          throws naming the first invalid entry
// A skill folder about to be removed whose hash no longer matches the manifest is kept (listed in `kept`) under yes,
// and otherwise removed only if `await confirm(path)` is true.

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
  for (let d = dir; d === created || d.startsWith(created + path.sep); d = path.dirname(d)) {
    try {
      fs.rmdirSync(d);
    } catch {
      return;
    }
  }
}

// The folders mkdir -p made for `dir`, given its return value, deepest first.
function chain(dir, created) {
  const out = [];
  if (!created) return out;
  for (let d = dir; d === created || d.startsWith(created + path.sep); d = path.dirname(d)) out.push(d);
  return out;
}

function union(a = [], b = []) {
  const seen = new Map();
  for (const x of [...a, ...b]) seen.set(JSON.stringify(x), x);
  return [...seen.values()];
}

function mergeCreated(a = {}, b = {}) {
  const out = {};
  const dirs = union(a.dirs, b.dirs);
  const objects = union(a.objects, b.objects);
  const keys = union(a.keys, b.keys);
  if (dirs.length) out.dirs = dirs;
  if (a.file || b.file) out.file = true;
  if (objects.length) out.objects = objects;
  if (keys.length) out.keys = keys;
  return Object.keys(out).length ? out : undefined;
}

function setCreated(entry, created) {
  if (!entry) return;
  const merged = mergeCreated(entry.created, created);
  if (merged) entry.created = merged;
  else delete entry.created;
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
//
// Installing: pass `entry` and `root` (the scope root); entry.created then records the folders and the
// file this action made, the objects edit() reports as createdObjects (editJsonc does), and `ownKeys`.
// Removing: pass `cleanup` (the manifest entry's created) and `jsonPath` (paths.mcpJsonPath(harness)).
// What to clean up is decided on the text before the edit (edit.jsoncCleanup): a created parent object
// goes only if it held nothing but our chain and no comments; a created file goes only if it has no
// comments and nothing but our keys. Non-JSON files pass `decide(text, created) → { removeObjects, deleteFile }`.
// Folders are removed by the planner, after the backups are gone.
export function editFileAction({ describe, file, edit, entry, target, exists, root, ownKeys, cleanup, jsonPath, decide }) {
  return {
    kind: 'edit-file',
    describe,
    entry,
    target,
    exists,
    async do() {
      checkPath(file);
      const bak = file + BAK;
      if (checkPath(bak)) throw new Error(`backup already exists: ${bak}`);
      let before = null;
      let created;
      const undo = () => {
        if (before !== null) {
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, before);
          fs.rmSync(bak, { force: true });
        } else {
          fs.rmSync(file, { force: true });
          pruneEmpty(path.dirname(file), created);
        }
      };
      try {
        before = fs.existsSync(file) ? fs.readFileSync(file) : null;
        if (before !== null) fs.copyFileSync(file, bak);
        created = fs.mkdirSync(path.dirname(file), { recursive: true });
        const decider = decide ?? (jsonPath ? (text, created) => jsoncCleanup(text, jsonPath, created) : null);
        const plan = cleanup && before !== null && decider ? decider(before.toString('utf8'), cleanup) : null;
        const result = await edit();
        if (plan?.deleteFile) fs.rmSync(file, { force: true });
        else for (const o of plan?.removeObjects ?? []) editJsonc(file, o, undefined);
        if (entry) {
          setCreated(entry, {
            dirs: root ? chain(path.dirname(file), created).map((d) => toRoot(root, d)) : [],
            file: before === null,
            objects: result?.createdObjects ?? [],
            keys: ownKeys ?? [],
          });
        }
      } catch (err) {
        undo();
        throw err;
      }
      return { undo, commit: () => fs.rmSync(bak, { force: true }) };
    },
  };
}

function writeDirAction({ root, rel, files, harnesses, created }) {
  const abs = fromRoot(root, rel);
  checkPath(abs);
  const entry = { type: 'skill-dir', path: rel, harnesses, hash: hashFiles(files) };
  setCreated(entry, created);
  return {
    kind: 'write-dir',
    describe: `write ${rel}`,
    entry,
    target: rel,
    exists: () => !!fs.lstatSync(abs, { throwIfNoEntry: false }),
    async do() {
      checkPath(abs);
      const bak = abs + BAK;
      if (checkPath(bak)) throw new Error(`backup already exists: ${bak}`);
      let had = false;
      let moved = false;
      let made;
      const undo = () => {
        if (moved || !had) fs.rmSync(abs, { recursive: true, force: true });
        if (moved) fs.renameSync(bak, abs);
        else if (!had) pruneEmpty(path.dirname(abs), made);
      };
      try {
        had = !!fs.lstatSync(abs, { throwIfNoEntry: false });
        if (had) {
          fs.renameSync(abs, bak);
          moved = true;
        }
        made = fs.mkdirSync(path.dirname(abs), { recursive: true });
        writeFiles(abs, files);
        setCreated(entry, { dirs: chain(path.dirname(abs), made).map((d) => toRoot(root, d)) });
      } catch (err) {
        undo();
        throw err;
      }
      return { undo, commit: () => fs.rmSync(bak, { recursive: true, force: true }) };
    },
  };
}

function removeDirAction({ root, rel, plannedHash }) {
  const abs = fromRoot(root, rel);
  return {
    kind: 'remove-dir',
    describe: `remove ${rel}`,
    async do() {
      if (!fs.lstatSync(abs, { throwIfNoEntry: false })) return undefined;
      checkPath(abs);
      const bak = abs + BAK;
      if (checkPath(bak)) throw new Error(`backup already exists: ${bak}`);
      fs.renameSync(abs, bak);
      const undo = () => fs.renameSync(bak, abs);
      try {
        if (hashDir(bak) !== plannedHash) throw new Error('skill folder changed since planning, please retry');
      } catch (err) {
        undo();
        throw err;
      }
      return { undo, commit: () => fs.rmSync(bak, { recursive: true, force: true }) };
    },
  };
}

// Runs last: once every backup is gone, removes the folders installs created that are now empty.
function pruneDirsAction({ root, dirs }) {
  const sorted = [...dirs].sort((a, b) => b.split('/').length - a.split('/').length);
  return {
    kind: 'remove-dir',
    describe: `remove empty folders the install created: ${sorted.join(', ')}`,
    async do() {
      return {
        commit: () => {
          for (const d of sorted) {
            try {
              checkPath(fromRoot(root, d));
              fs.rmdirSync(fromRoot(root, d));
            } catch (err) {
              if (!['ENOTEMPTY', 'EEXIST', 'ENOENT'].includes(err.code)) throw err;
            }
          }
        },
      };
    },
  };
}

function adapterFor(adapters, id) {
  const a = Array.isArray(adapters) ? adapters.find((x) => x.id === id) : adapters?.[id];
  if (!a) throw new Error(`no adapter for harness: ${id}`);
  return a;
}

function entryLabel(e) {
  return e.type === 'skill-dir' ? e.path : `${e.file ?? e.harness}#${e.key}`;
}

export function mcpServer(version, profile) {
  return { command: 'npx', args: ['-y', `${PACKAGE}@${version}`, 'mcp', ...(profile ? ['--profile', profile] : [])] };
}

const isStrings = (x) => Array.isArray(x) && x.every((s) => typeof s === 'string');

// created.dirs must be folders above the entry's own path, inside the scope root (or inside the
// XDG config / Codex home when those are outside it).
function allowedParents(under, env) {
  const allowed = new Set();
  for (let d = path.posix.dirname(under); d !== '.' && d !== '/'; d = path.posix.dirname(d)) {
    if (!path.isAbsolute(d) || [env.xdgConfig, env.codexHome].some(b => d === b || d.startsWith(b + '/'))) allowed.add(d);
  }
  return allowed;
}

function checkCreated(created, under, env, harness, hook) {
  if (created === undefined) return null;
  if (!created || typeof created !== 'object' || Array.isArray(created)) return 'created is not an object';
  if (created.dirs !== undefined) {
    if (!isStrings(created.dirs)) return 'created.dirs is not a list of paths';
    const allowed = allowedParents(under, env);
    const bad = created.dirs.find((d) => !allowed.has(d));
    if (bad !== undefined) return `created.dirs names a folder outside the entry's own: ${bad}`;
  }
  if (created.file !== undefined && typeof created.file !== 'boolean') return 'created.file is not a boolean';
  if (hook) {
    const paths = hook.type === 'hook-groups' ? [['hooks'], ...Object.keys(hook.groups).map(event => ['hooks', event])] : [];
    if (created.keys !== undefined || (created.objects !== undefined && (!Array.isArray(created.objects)
        || !created.objects.every(obj => paths.some(p => JSON.stringify(obj) === JSON.stringify(p)))))) {
      return 'invalid created objects for hook';
    }
    return null;
  }
  const json = harness ? mcpJsonPath(harness) ?? [] : [];
  const prefixes = json.slice(1).map((_, i) => JSON.stringify(json.slice(0, i + 1)));
  if (created.objects !== undefined && !(Array.isArray(created.objects) && created.objects.every((o) => isStrings(o) && prefixes.includes(JSON.stringify(o))))) {
    return `created.objects may only name parents of our entry (${prefixes.join(', ') || 'none'})`;
  }
  const own = harness ? mcpOwnKeys(harness) : [];
  if (created.keys !== undefined && !(isStrings(created.keys) && created.keys.every((k) => own.includes(k)))) {
    return `created.keys may only name ${own.join(', ') || 'nothing'}`;
  }
  if (!harness && created.file !== undefined) return 'created.file given for a skill folder';
  return null;
}

// The server definition a CLI entry records: exactly what mcpServer() writes.
function serverProblem(server) {
  const a = server?.args;
  const spec = typeof a?.[1] === 'string' ? a[1] : '';
  const owner = [PACKAGE, '@chthonios/contex-agents'].find((name) => spec.startsWith(name + '@'));
  const ok = server && typeof server === 'object' && server.command === 'npx' && Array.isArray(a)
    && (a.length === 3 || (a.length === 5 && a[3] === '--profile' && typeof a[4] === 'string' && a[4] !== ''))
    && a[0] === '-y' && a[2] === 'mcp'
    && owner && /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.test(spec.slice(owner.length + 1));
  return ok ? null : `server is not npx -y ${PACKAGE}@<version> mcp [--profile <name>]`;
}

// Edited folders from 0.1.8 can remain in a newer manifest after migration.
const LEGACY_SKILLS = [
  'corpus-to-statements', 'graph-view', 'neo4j-export', 'extract-contract', 'reconcile-corpus', 'research-graph',
];

function entryProblem(e, manifest, env) {
  const { scope } = manifest;
  if (!e || typeof e !== 'object') return 'not an object';
  if (e.type === 'skill-dir') {
    const names = [BOOTSTRAP, ...SKILLS, ...LEGACY_SKILLS];
    const allowed = knownSkillDirs(scope, env).flatMap((d) => names.map((s) => `${d}/${PREFIX}${s}`));
    if (typeof e.path !== 'string' || !allowed.includes(e.path)) {
      return `path is not one of the ${scope} skill folders (${knownSkillDirs(scope, env).join(', ')})/${PREFIX}<skill>`;
    }
    if (!isStrings(e.harnesses) || !e.harnesses.every((h) => HARNESSES.includes(h))) return 'harnesses are not known harnesses';
    if (typeof e.hash !== 'string') return 'hash is missing';
    return checkCreated(e.created, e.path, env);
  }
  if (e.type === 'mcp-entry') {
    if (!HARNESSES.includes(e.harness)) return `unknown harness: ${e.harness}`;
    if (e.key !== KEY) return `key is not ${KEY}`;
    if (e.file !== undefined) {
      const files = mcpConfigFiles(e.harness, scope, env);
      if (!files.includes(e.file)) return `file is not a ${e.harness} ${scope} config file (${files.join(', ') || 'none'})`;
      return checkCreated(e.created, e.file, env, e.harness);
    }
    if (e.via === 'cli' && mcpViaCli(e.harness, scope)) {
      if (e.created !== undefined) return 'created given for a CLI entry';
      return e.server === undefined ? null : serverProblem(e.server);
    }
    return `no file, and ${e.harness} ${scope} is not installed through the CLI`;
  }
  if (e.type === 'hook-file' || e.type === 'hook-groups') {
    if (!HARNESSES.includes(e.harness)) return 'unknown hook harness';
    return hookProblem(e, manifest, env) ?? checkCreated(e.created, e.file, env, e.harness, e);
  }
  return `unknown type: ${e.type}`;
}

// Throws on the first thing in the manifest that isn't something this installer writes.
export function validateManifest(manifest, env) {
  env = resolveEnv(env);
  if (!manifest || typeof manifest !== 'object') throw new Error('invalid manifest: not an object');
  if (!SCOPES.includes(manifest.scope)) throw new Error(`invalid manifest: unknown scope: ${manifest.scope}`);
  if (!isStrings(manifest.harnesses) || !manifest.harnesses.every((h) => HARNESSES.includes(h))) {
    throw new Error(`invalid manifest: unknown harnesses: ${JSON.stringify(manifest.harnesses)}`);
  }
  if (manifest.profile !== undefined && !(typeof manifest.profile === 'string' && PROFILE.test(manifest.profile))) {
    throw new Error(`invalid manifest: profile is not a profile name (letters, digits, _ . -): ${JSON.stringify(manifest.profile)}`);
  }
  if (!Array.isArray(manifest.entries)) throw new Error('invalid manifest: entries is not a list');
  const parents = manifestParents(manifest.scope, env);
  if (manifest.manifestDirs !== undefined && (!isStrings(manifest.manifestDirs) || !manifest.manifestDirs.every(d => parents.includes(d)))) {
    throw new Error('invalid manifest: unexpected manifest directories');
  }
  if (new Set(manifest.harnesses).size !== manifest.harnesses.length) throw new Error('invalid manifest: duplicate harness');
  const seen = new Set();
  for (const e of manifest.entries) {
    const problem = entryProblem(e, manifest, env);
    if (problem) throw new Error(`invalid manifest entry ${JSON.stringify(e)}: ${problem}`);
    if (seen.has(entryKey(e))) throw new Error('invalid manifest: duplicate entry');
    seen.add(entryKey(e));
  }
}

// Removal actions for manifest entries, with the keep/confirm rule for modified skill folders.
// MCP entries are removed once per harness; created folders are pruned at the end.
async function removals(entries, scope, env, adapters, { yes, confirm }) {
  const root = scopeRoot(scope, env);
  const actions = [];
  const kept = [];
  const dirs = [];
  const harnesses = new Set();
  // A registration (including an OpenCode plugin) must go before its dispatcher.
  const last = e => e.type === 'hook-file' && e.file.endsWith('.cjs') ? 1 : 0;
  for (const e of [...entries].sort((a, b) => last(a) - last(b))) {
    if (e.type === 'skill-dir') {
      const abs = fromRoot(root, e.path);
      if (checkPath(abs)) {
        const plannedHash = hashDir(abs);
        if (plannedHash !== e.hash && (yes || !confirm || !(await confirm(e.path)))) {
          kept.push(e.path);
          continue;
        }
        actions.push(removeDirAction({ root, rel: e.path, plannedHash }));
      }
    } else if (e.type === 'hook-file' || e.type === 'hook-groups') {
      const action = await removeHook(root, e, { yes, confirm });
      if (!action) {
        kept.push(e.file);
        continue;
      }
      actions.push(action);
    } else if (e.type === 'mcp-entry' && !harnesses.has(e.harness)) {
      harnesses.add(e.harness);
      actions.push(...adapterFor(adapters, e.harness).mcpActions(scope, env, null, e));
    }
    dirs.push(...(e.created?.dirs ?? []));
  }
  if (dirs.length) actions.push(pruneDirsAction({ root, dirs: union(dirs) }));
  return { actions, kept };
}

// The first legacy skill in this folder recorded the parents the installer made.
// Keep that ownership with its replacement, or with edits retained by uninstall.
function skillParents(entries, dir) {
  return entries.filter((e) => e.type === 'skill-dir' && path.dirname(e.path) === dir)
    .flatMap((e) => e.created?.dirs ?? []);
}

// Skill folders for every target, then each harness's MCP entry. With a manifest of the same scope,
// entries it lists that this plan no longer writes are removed at the end, and what earlier installs
// created stays recorded.
export async function planInstall({ harnesses, scope, env, version, profile, manifest, adapters, yes, confirm }) {
  env = resolveEnv(env);
  const root = scopeRoot(scope, env);
  const prior = manifest && manifest.scope === scope ? manifest : null;
  if (prior) validateManifest(prior, env);
  const before = new Map((prior?.entries ?? []).map((e) => [entryKey(e), e]));
  const rendered = renderBootstrap({ cli: `npx -y ${PACKAGE}@${version}`, profile });
  const actions = [];
  for (const t of skillTargets(harnesses, scope, env)) {
    for (const [name, files] of rendered) {
      const rel = `${t.dir}/${name}`;
      const dirs = skillParents(prior?.entries ?? [], t.dir);
      actions.push(writeDirAction({ root, rel, files, harnesses: t.harnesses, created: { dirs } }));
    }
  }
  const server = mcpServer(version, profile);
  const moved = []; // prior MCP entries whose harness now writes to another file (e.g. a new opencode.jsonc)
  for (const h of harnesses) {
    for (const a of adapterFor(adapters, h).mcpActions(scope, env, server)) {
      const old = a.entry && before.get(entryKey(a.entry));
      if (old?.created && old.file === a.entry.file) setCreated(a.entry, structuredClone(old.created));
      if (old && old.file !== a.entry.file) moved.push(old);
      actions.push(a);
    }
  }
  for (const harness of harnesses) {
    for (const asset of hookAssets(harness, scope, env, { version, profile })) {
      const type = asset.groups ? 'hook-groups' : 'hook-file';
      const previous = before.get(entryKey({ type, harness, file: asset.file }));
      actions.push(installHook(root, harness, asset, previous));
    }
  }
  for (const a of actions) {
    a.scope = scope;
    const target = a.entry?.path ?? a.entry?.file;
    if (target) a.allowedParents = allowedParents(target, env);
  }
  let kept = [];
  if (prior) {
    const planned = new Set(actions.filter((a) => a.entry).map((a) => entryKey(a.entry)));
    const gone = [...prior.entries.filter((e) => !planned.has(entryKey(e))), ...moved];
    const stale = await removals(gone, scope, env, adapters, { yes, confirm });
    actions.push(...stale.actions);
    kept = stale.kept;
  }
  return { actions, kept };
}

// A retained file may become the last occupant of a shared parent when we
// drop a target or move its config. Transfer ownership to a surviving entry.
export function retainEntries(prior, entries, kept) {
  if (!prior) return entries;
  for (const e of prior.entries) {
    if (kept.includes(e.path ?? e.file)) entries.push(structuredClone(e));
  }
  for (const dir of new Set(prior.entries.flatMap(e => e.created?.dirs ?? []))) {
    if (entries.some(e => e.created?.dirs?.includes(dir))) continue;
    const owner = entries.find(e => (e.path ?? e.file)?.startsWith(dir + '/'));
    if (owner) setCreated(owner, { dirs: [dir] });
  }
  return entries;
}

// The manifest's harnesses, scope and profile at the running version.
export async function planUpdate({ manifest, env, version, adapters, yes, confirm }) {
  validateManifest(manifest, env);
  return planInstall({
    harnesses: manifest.harnesses, scope: manifest.scope, env, version, profile: manifest.profile, manifest, adapters, yes, confirm,
  });
}

// Everything the manifest lists. Folders already gone are skipped.
export async function planUninstall({ manifest, env, yes, confirm, adapters }) {
  env = resolveEnv(env);
  validateManifest(manifest, env);
  const { actions, kept } = await removals(manifest.entries, manifest.scope, env, adapters, { yes, confirm });
  const entries = retainEntries(manifest, [], kept);
  return { actions, kept, entries };
}

// Runs the actions in order. On the first failure, undoes what was done in reverse order and throws
// InstallError(step, cause). Backups are deleted only once every action has succeeded; a commit that
// fails is reported in warnings, never thrown.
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
    done.push({ describe: action.describe, ...(typeof result === 'function' ? { undo: result } : (result ?? {})) });
  }
  const warnings = [];
  for (const d of done) {
    try {
      await d.commit?.();
    } catch (err) {
      warnings.push(`${d.describe}: ${err.message}`);
    }
  }
  return { warnings };
}

// Items the plan would write that already exist, differ from what it writes, and a manifest of the same scope doesn't list.
export function conflicts(actions, manifest) {
  return actions
    .filter((a) => a.entry && a.exists?.() && !a.same?.())
    .filter((a) => !(manifest && manifest.scope === a.scope && (manifest.entries ?? []).some((e) => entryKey(e) === entryKey(a.entry))))
    .map((a) => a.target ?? entryLabel(a.entry));
}

// The manifest to write after a successful apply: the entries of the actions that installed something.
export function manifestFrom({ version, scope, harnesses, profile, actions }) {
  const entries = new Map();
  for (const { entry, allowedParents } of actions) {
    if (!entry) continue;
    // mkdir -p can create ancestors outside CODEX_HOME or XDG_CONFIG_HOME.
    // Only this run's undo may remove those ancestors.
    const record = structuredClone(entry);
    if (allowedParents && record.created?.dirs) {
      record.created.dirs = record.created.dirs.filter(d => allowedParents.has(d));
    }
    entries.set(entryKey(entry), record);
  }
  return { version, scope, harnesses: [...harnesses], ...(profile ? { profile } : {}), entries: [...entries.values()] };
}
