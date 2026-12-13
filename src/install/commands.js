import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { parseArgs, isDeepStrictEqual } from 'node:util';
import { MAX_INPUT } from '../hooks/dispatcher.cjs';
import { planInstall, planUpdate, planUninstall, apply, conflicts, manifestFrom, retainEntries, validateManifest, InstallError, KEY } from './engine.js';
import { HARNESSES, SCOPES, PROFILE, resolveEnv, manifestPath, manifestParents, scopeRoot, fromRoot, checkPath } from './paths.js';
import { hookState, replaceAction } from './hooks.js';
import { readManifest, entryKey, hashDir } from './manifest.js';
import { claude } from './adapters/claude.js';
import { codex } from './adapters/codex.js';
import { opencode } from './adapters/opencode.js';
import { ensureProfileConfig } from './profile-config.js';
import { VERSION, PACKAGE } from '../version.js';

// install, update, uninstall and status. Each run* takes argv and injected deps:
//   { out, err, env (resolveEnv overrides), interactive, prompts, exec(cmd, args, { env }) → code,
//     processEnv, adapters }
// and returns the exit code. Interactive defaults to stdin and stdout being TTYs; --yes turns prompts off.

export const ADAPTERS = { claude, codex, opencode };
export const DUPLICATE_NOTE = 'OpenCode may list each skill twice (it reads both .claude/skills and .agents/skills)';
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

class UsageError extends Error {}

function defaultExec(cmd, args, { env }) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: 'inherit', env });
    child.on('error', (e) => {
      process.stderr.write(`${cmd}: ${e.message}\n`);
      resolve(1);
    });
    child.on('close', (code) => resolve(code ?? 1));
  });
}

function context(deps) {
  const interactive = deps.interactive ?? !!(process.stdin.isTTY && process.stdout.isTTY);
  return {
    out: deps.out ?? ((s) => process.stdout.write(s)),
    err: deps.err ?? ((s) => process.stderr.write(s)),
    env: resolveEnv(deps.env),
    interactive,
    prompts: deps.prompts,
    exec: deps.exec ?? defaultExec,
    processEnv: deps.processEnv ?? process.env,
    adapters: deps.adapters ?? ADAPTERS,
  };
}

async function loadPrompts(ctx) {
  ctx.prompts ??= (await import('./prompts.js')).prompts;
  return ctx.prompts;
}

const OPTIONS = {
  harness: { type: 'string' },
  scope: { type: 'string' },
  profile: { type: 'string' },
  yes: { type: 'boolean', short: 'y' },
  adopt: { type: 'boolean' },
  'dry-run': { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

const FLAG_HELP = {
  harness: '--harness <list>   claude, codex and/or opencode, comma-separated',
  scope: '--scope <scope>    project (this repository) or global (your home)',
  profile: '--profile <name>   pin the MCP server and the skills\' commands to a profile of the profile config',
  yes: '--yes, -y          no prompts',
  adopt: '--adopt            overwrite items that exist but are not in the manifest, and record them',
  'dry-run': '--dry-run          print the plan and change nothing',
};

const HELP = {
  install: ['install [options]', 'Installs chth-ctx-skills, the chthonios-context MCP server and kit hooks.', ['harness', 'scope', 'profile', 'yes', 'adopt', 'dry-run']],
  update: ['update [options]', 'Updates each install or the selected scope. Replaces the four old skills with chth-ctx-skills. Edited old folders stay unless you confirm removal.', ['scope', 'yes', 'adopt', 'dry-run']],
  uninstall: ['uninstall [options]', 'Removes what the manifest lists. Keeps edited skill folders and hook files unless you confirm.', ['scope', 'yes', 'dry-run']],
  status: ['status', 'Lists every installed scope and the state of each entry. Takes no options.', []],
};

function help(command) {
  const [usage, what, names] = HELP[command];
  const lines = names.map((n) => `  ${FLAG_HELP[n]}`).concat('  --help, -h         show this help');
  return `usage: chthonios-context-agents ${usage}\n\n${what}\n\noptions:\n${lines.join('\n')}\n`;
}

function flags(argv, allowed) {
  const options = Object.fromEntries([...allowed, 'help'].map((k) => [k, OPTIONS[k]]));
  let values;
  try {
    ({ values } = parseArgs({ args: argv, options, strict: true, allowPositionals: false }));
  } catch (e) {
    throw new UsageError(e.message);
  }
  if (values.scope !== undefined && !SCOPES.includes(values.scope)) {
    throw new UsageError(`--scope must be one of: ${SCOPES.join(', ')}`);
  }
  if (values.harness !== undefined) {
    const list = values.harness.split(',').map((s) => s.trim()).filter(Boolean);
    const bad = list.filter((h) => !HARNESSES.includes(h));
    if (bad.length || !list.length) throw new UsageError(`--harness takes a comma-separated list of: ${HARNESSES.join(', ')}`);
    values.harnesses = HARNESSES.filter((h) => list.includes(h));
  }
  if (values.profile !== undefined && !PROFILE.test(values.profile)) {
    throw new UsageError('--profile must be a profile name (letters, digits, _ . -)');
  }
  return values;
}

const defaultScope = (env) => (fs.existsSync(path.join(env.cwd, '.git')) ? 'project' : 'global');
const otherScope = (scope) => (scope === 'project' ? 'global' : 'project');
const where = (scope) => (scope === 'global' ? 'globally' : 'in this project');
const sameList = (a = [], b = []) => a.length === b.length && a.every((x) => b.includes(x));
const allThree = (harnesses) => HARNESSES.every((h) => harnesses.includes(h));

function entryLabel(e) {
  if (e.type === 'skill-dir') return e.path;
  if (e.type.startsWith('hook-')) return e.file;
  return e.via === 'cli' ? `${e.harness} mcp (user scope)#${e.key}` : `${e.file}#${e.key}`;
}

function printPlan(ctx, scope, actions, kept) {
  ctx.out(`plan (${scope} scope):\n`);
  for (const a of actions) ctx.out(`  - ${a.describe}\n`);
  for (const k of kept) ctx.out(`  - keep ${k} (changed since it was installed)\n`);
}

// What the harnesses' configs hold that isn't ours (other servers, or why a file can't be read),
// as "<harness>: <entry>" lines. An adapter that fails to inspect is reported the same way.
function foreignLines(ctx, scope, harnesses) {
  const lines = [];
  for (const h of harnesses) {
    try {
      for (const f of ctx.adapters[h].inspect(scope, ctx.env).foreign) lines.push(`${h}: ${f}`);
    } catch (e) {
      lines.push(`${h}: could not inspect its config (${e.message})`);
    }
  }
  return lines;
}

function printForeign(ctx, lines, indent = '') {
  if (!lines.length) return;
  ctx.out(`${indent}left as they are (not ours):\n`);
  for (const l of lines) ctx.out(`${indent}  ${l}\n`);
}

// Whether the plan would change nothing: same version, harnesses and profile, no removals, and every
// planned item already recorded in the manifest and present (skill folders with matching hashes).
function upToDate(actions, manifest, { scope, harnesses, profile, root, kept }) {
  if (!manifest || manifest.version !== VERSION || manifest.scope !== scope) return false;
  if (!sameList(manifest.harnesses, harnesses) || (manifest.profile ?? null) !== (profile ?? null)) return false;
  const recorded = new Map(manifest.entries.map((e) => [entryKey(e), e]));
  if (recorded.size !== actions.filter(a => a.entry).length + kept.length) return false;
  for (const a of actions) {
    if (a.kind === 'skip') continue;
    if (!a.entry) return false;
    const e = recorded.get(entryKey(a.entry));
    if (!e) return false;
    if (a.entry.type === 'skill-dir') {
      const abs = fromRoot(root, e.path);
      if (e.hash !== a.entry.hash || !fs.existsSync(abs) || hashDir(abs) !== e.hash) return false;
    } else {
      if (e.type.startsWith('hook-')) {
        if (e.hash !== a.entry.hash || !a.same()) return false;
        continue;
      }
      if (e.file !== a.entry.file || e.via !== a.entry.via) return false;
      if (a.entry.server && JSON.stringify(e.server) !== JSON.stringify(a.entry.server)) return false;
      if (!a.exists?.()) return false;
    }
  }
  return true;
}

// Refuses (false) on items we would overwrite that the manifest doesn't list, unless adopted.
async function checkConflicts(ctx, actions, manifest, { adopt, prompting }) {
  const found = conflicts(actions, manifest);
  if (!found.length || adopt) return true;
  const list = found.map((f) => `  ${f}\n`).join('');
  if (prompting) {
    ctx.out(`these already exist and are not in the manifest:\n${list}`);
    if (await ctx.prompts.confirm('Adopt them (overwrite them and record them in the manifest)?')) return true;
    ctx.err('aborted\n');
    return false;
  }
  ctx.err(`these already exist and are not in the manifest:\n${list}rerun with --adopt to overwrite them and record them in the manifest\n`);
  return false;
}

// Applies; on failure prints the step and cause and returns null.
async function applyPlan(ctx, actions, verb) {
  try {
    const { warnings } = await apply(actions);
    for (const w of warnings) ctx.err(`warning: ${w}\n`);
    return true;
  } catch (e) {
    if (!(e instanceof InstallError)) throw e;
    ctx.err(`${verb} failed at: ${e.step}\n  ${e.cause?.message ?? e.cause}\nchanges were rolled back\n`);
    for (const r of e.rollbackErrors ?? []) ctx.err(`  rollback also failed: ${r.message}\n`);
    return false;
  }
}

// Skipped steps (the command to run by hand), then, for installs, the actions' notes (Codex trust).
function printAfter(ctx, actions, kept, { notes = true } = {}) {
  for (const a of actions.filter((x) => x.kind === 'skip')) ctx.out(`\n>>> ${a.describe}\n\n`);
  if (notes) for (const n of new Set(actions.map((a) => a.note).filter(Boolean))) ctx.out(`note: ${n}\n`);
  for (const k of kept) ctx.out(`kept ${k}: it was changed since it was installed\n`);
}

// Record the plan's entries and any edited skills or hooks we kept.
function nextManifest({ scope, harnesses, profile, actions, prior, kept }) {
  const m = manifestFrom({ version: VERSION, scope, harnesses, profile, actions });
  retainEntries(prior, m.entries, kept);
  return m;
}

function warnOtherScope(ctx, scope) {
  const file = manifestPath(otherScope(scope), ctx.env);
  if (fs.existsSync(file)) ctx.err(`warning: also installed ${where(otherScope(scope))} (${file}): harnesses will see each skill twice\n`);
}

async function guarded(deps, fn) {
  const ctx = context(deps);
  try {
    return await fn(ctx);
  } catch (e) {
    if (e instanceof UsageError) {
      ctx.err(`${e.message}\n`);
      return 2;
    }
    ctx.err(`error: ${e.message}\n`);
    return 1;
  }
}

// Older global manifests owned their dedicated directory implicitly. Record
// explicit ownership from now on so pre-existing directories survive.
function ownedParents(scope, env, prior) {
  const parents = manifestParents(scope, env);
  return parents.filter((d, index) => !checkPath(fromRoot(env.home, d))
    || prior?.manifestDirs?.includes(d)
    || (prior && !prior.manifestDirs && (!index || prior.entries.some(e => e.created?.dirs?.includes(d)))));
}

// Save last, before committing any other action. A failed save must not
// leave active hooks without an ownership record.
function manifestAction(ctx, scope, prior, next) {
  const root = scopeRoot(scope, ctx.env);
  const file = manifestPath(scope, ctx.env);
  if (!isDeepStrictEqual(prior, readManifest(file))) throw new Error(`${file} changed since planning, please retry`);
  const before = prior ? fs.readFileSync(file) : null;
  const owned = ownedParents(scope, ctx.env, prior);
  return replaceAction({
    root, file, before, describe: `save manifest ${file}`,
    after: () => {
      if (!next) return null;
      const manifest = next();
      if (scope === 'global') manifest.manifestDirs = owned;
      validateManifest(manifest, ctx.env);
      const content = JSON.stringify(manifest, null, 2) + '\n';
      if (Buffer.byteLength(content) > MAX_INPUT) throw new Error(`${file} would exceed the hook manifest limit of 1 MiB`);
      return content;
    },
  });
}

// The plan / conflicts / up-to-date / dry-run / confirm / apply / manifest sequence shared by
// install and update. Returns the exit code, or null when it applied the plan.
async function carryOut(ctx, { verb, scope, harnesses, profile, prior, plan, f, prompting }) {
  const root = scopeRoot(scope, ctx.env);
  const { actions, kept } = plan;
  if (!(await checkConflicts(ctx, actions, prior, { adopt: f.adopt, prompting }))) return 1;
  printForeign(ctx, foreignLines(ctx, scope, harnesses));
  if (upToDate(actions, prior, { scope, harnesses, profile, root, kept })) {
    ctx.out(`up to date (${PACKAGE}@${VERSION}, ${scope} scope)\n`);
    printAfter(ctx, actions, kept, { notes: false });
    return 0;
  }
  printPlan(ctx, scope, actions, kept);
  if (f['dry-run']) return 0;
  const save = manifestAction(ctx, scope, prior, () => nextManifest({ scope, harnesses, profile, actions, prior, kept }));
  if (prompting && !(await ctx.prompts.confirm('Apply this plan?'))) {
    ctx.err('aborted\n');
    return 1;
  }
  if (!(await applyPlan(ctx, [...actions, save], verb))) return 1;
  const file = manifestPath(scope, ctx.env);
  ctx.out(`${verb === 'update' ? 'updated' : 'installed'} ${PACKAGE}@${VERSION} ${where(scope)} for ${harnesses.join(', ')} (manifest: ${file})\n`);
  printAfter(ctx, actions, kept);
  return null;
}

const confirmRemoval = (ctx, prompting) => (prompting
  ? (p) => ctx.prompts.confirm(`${p} was changed since it was installed. Delete it anyway?`)
  : undefined);

export function runInstall(argv, deps = {}) {
  return guarded(deps, async (ctx) => {
    const f = flags(argv, ['harness', 'scope', 'profile', 'yes', 'adopt', 'dry-run']);
    if (f.help) {
      ctx.out(help('install'));
      return 0;
    }
    const prompting = ctx.interactive && !f.yes;
    let { scope, harnesses } = f;
    const reexecArgs = [...argv];

    // Without --harness, an existing manifest decides: --scope's, else the project's (the teammate
    // flow), else, when interactive and global is the default, the global one. Its harnesses and
    // profile are used and nothing is asked.
    if (!harnesses) {
      const candidates = scope ? [scope] : ['project', ...(prompting && defaultScope(ctx.env) === 'global' ? ['global'] : [])];
      const found = candidates.find((s) => readManifest(manifestPath(s, ctx.env)));
      if (found) {
        scope = found;
        harnesses = readManifest(manifestPath(found, ctx.env)).harnesses;
        if (!f.scope) reexecArgs.push('--scope', scope);
      }
    }
    if (!scope || !harnesses) {
      if (!prompting) throw new UsageError('--harness and --scope are required when not running interactively');
      const prompts = await loadPrompts(ctx);
      const detected = HARNESSES.filter((h) => ctx.adapters[h].detect(ctx.env));
      const answer = await prompts.ask({ detected, defaultScope: scope ?? defaultScope(ctx.env), scope, harnesses });
      if (!answer) {
        ctx.err('cancelled\n');
        return 1;
      }
      scope ??= answer.scope;
      harnesses ??= HARNESSES.filter((h) => answer.harnesses.includes(h));
      if (!harnesses.length) throw new UsageError('no harness selected');
      if (!f.scope) reexecArgs.push('--scope', scope);
      if (!f.harness) reexecArgs.push('--harness', harnesses.join(','));
    }
    if (prompting) await loadPrompts(ctx);

    // 1-2. A project manifest from another version (committed, so teammates get the same one): run that
    // version instead. A global install just moves to this version.
    const prior = readManifest(manifestPath(scope, ctx.env));
    if (prior && prior.scope !== scope) throw new Error('invalid manifest: scope mismatch');
    if (scope === 'project' && prior && prior.version !== VERSION && !ctx.processEnv.CHTH_CTX_NO_REEXEC) {
      if (typeof prior.version !== 'string' || !SEMVER.test(prior.version)) {
        throw new Error(`${manifestPath(scope, ctx.env)}: invalid version: ${JSON.stringify(prior.version)}`);
      }
      ctx.err(`${manifestPath(scope, ctx.env)} was written by ${PACKAGE}@${prior.version}; running that version (use update to move to ${VERSION})\n`);
      return ctx.exec('npx', ['-y', `${PACKAGE}@${prior.version}`, 'install', ...reexecArgs], {
        env: { ...ctx.processEnv, CHTH_CTX_NO_REEXEC: '1' },
      });
    }

    const profile = f.profile ?? (prior?.scope === scope ? prior.profile : undefined);
    if (allThree(harnesses)) ctx.err(`warning: ${DUPLICATE_NOTE}\n`);
    // 3. Plan.
    const plan = await planInstall({
      harnesses, scope, env: ctx.env, version: VERSION, profile, manifest: prior, adapters: ctx.adapters,
      yes: !prompting, confirm: confirmRemoval(ctx, prompting),
    });
    // 4-7.
    const code = await carryOut(ctx, { verb: 'install', scope, harnesses, profile, prior, plan, f, prompting });
    if (code || f['dry-run']) return code;
    // The installation may be current even if this user's profile still needs a trust choice.
    if (code === null || prompting) {
      await ensureProfileConfig({ ...ctx, profile, interactive: prompting });
    }
    if (code === null) warnOtherScope(ctx, scope);
    return 0;
  });
}

// The scopes to act on: --scope, else every scope with a manifest.
function installedScopes(ctx, scope) {
  return (scope ? [scope] : SCOPES).filter((s) => fs.existsSync(manifestPath(s, ctx.env)));
}

export function runUpdate(argv, deps = {}) {
  return guarded(deps, async (ctx) => {
    const f = flags(argv, ['scope', 'yes', 'adopt', 'dry-run']);
    if (f.help) {
      ctx.out(help('update'));
      return 0;
    }
    const prompting = ctx.interactive && !f.yes;
    if (prompting) await loadPrompts(ctx);
    const scopes = installedScopes(ctx, f.scope);
    if (!scopes.length) {
      ctx.err(`nothing installed in ${f.scope ?? defaultScope(ctx.env)} scope\n`);
      return 1;
    }
    let worst = 0;
    for (const scope of scopes) {
      const prior = readManifest(manifestPath(scope, ctx.env));
      if (prior.scope !== scope) throw new Error('invalid manifest: scope mismatch');
      if (allThree(prior.harnesses ?? [])) ctx.err(`warning: ${DUPLICATE_NOTE}\n`);
      const plan = await planUpdate({
        manifest: prior, env: ctx.env, version: VERSION, adapters: ctx.adapters,
        yes: !prompting, confirm: confirmRemoval(ctx, prompting),
      });
      const code = await carryOut(ctx, {
        verb: 'update', scope, harnesses: prior.harnesses, profile: prior.profile, prior, plan, f, prompting,
      });
      worst = Math.max(worst, code ?? 0);
    }
    return worst;
  });
}

export function runUninstall(argv, deps = {}) {
  return guarded(deps, async (ctx) => {
    const f = flags(argv, ['scope', 'yes', 'dry-run']);
    if (f.help) {
      ctx.out(help('uninstall'));
      return 0;
    }
    const prompting = ctx.interactive && !f.yes;
    if (prompting) await loadPrompts(ctx);
    const scopes = installedScopes(ctx, f.scope);
    if (!scopes.length) {
      ctx.err(`nothing installed in ${f.scope ?? defaultScope(ctx.env)} scope\n`);
      return 1;
    }
    if (scopes.length > 1) throw new UsageError('installed in both scopes: give --scope global or --scope project');
    const [scope] = scopes;
    const file = manifestPath(scope, ctx.env);
    const manifest = readManifest(file);
    if (manifest.scope !== scope) throw new Error('invalid manifest: scope mismatch');
    const { actions, kept, entries } = await planUninstall({
      manifest, env: ctx.env, adapters: ctx.adapters, yes: !prompting, confirm: confirmRemoval(ctx, prompting),
    });
    ctx.out(`plan (${scope} scope):\n`);
    for (const a of actions) ctx.out(`  - ${a.describe}\n`);
    ctx.out(`  - ${kept.length ? 'rewrite' : 'remove'} ${file}\n`);
    for (const k of kept) ctx.out(`  - keep ${k} (changed since it was installed)\n`);
    if (f['dry-run']) return 0;
    const save = manifestAction(ctx, scope, manifest, kept.length ? () => ({ ...manifest, entries }) : null);
    if (prompting && !(await ctx.prompts.confirm('Apply this plan?'))) {
      ctx.err('aborted\n');
      return 1;
    }
    if (!(await applyPlan(ctx, [...actions, save], 'uninstall'))) return 1;
    if (kept.length) {
      ctx.out(`uninstalled ${where(scope)}, except the items below; ${file} now lists only them, so a later uninstall can remove them\n`);
    } else {
      if (scope === 'global') {
        for (const rel of ownedParents(scope, ctx.env, manifest)) {
          const dir = fromRoot(ctx.env.home, rel);
          checkPath(dir);
          try { fs.rmdirSync(dir); } catch { /* not empty, or gone */ }
        }
      }
      ctx.out(`uninstalled ${where(scope)}\n`);
    }
    printAfter(ctx, actions, kept, { notes: false });
    return 0;
  });
}

// ok, modified or missing; unknown (<why>) when checking it failed.
function entryState(ctx, scope, e, inspected) {
  try {
    if (e.type === 'skill-dir') {
      const abs = fromRoot(scopeRoot(scope, ctx.env), e.path);
      if (!fs.lstatSync(abs, { throwIfNoEntry: false })) return 'missing';
      return hashDir(abs) === e.hash ? 'ok' : 'modified';
    }
    if (e.type.startsWith('hook-')) return hookState(scopeRoot(scope, ctx.env), e);
    inspected[e.harness] ??= ctx.adapters[e.harness].inspect(scope, ctx.env);
    const found = inspected[e.harness].ours.some((o) => o.key === KEY && o.file === e.file && o.via === e.via);
    return found ? 'ok' : 'missing';
  } catch (err) {
    return `unknown (${err.message})`;
  }
}

function printScopeStatus(ctx, scope) {
  const file = manifestPath(scope, ctx.env);
  ctx.out(`${scope} (${file})\n`);
  let m;
  try {
    m = readManifest(file);
    if (m.scope !== scope) throw new Error('invalid manifest: scope mismatch');
    validateManifest(m, ctx.env);
  } catch (e) {
    ctx.out(`  unreadable: ${e.message}\n`);
    return;
  }
  const harnesses = Array.isArray(m?.harnesses) ? m.harnesses.filter((h) => HARNESSES.includes(h)) : [];
  ctx.out(`  version   ${m?.version}\n  harnesses ${harnesses.join(', ')}\n  profile   ${m?.profile ?? '(the config default)'}\n`);
  const inspected = {};
  for (const e of Array.isArray(m?.entries) ? m.entries : []) {
    if (!e || typeof e !== 'object') {
      ctx.out(`  unknown (not an entry) ${JSON.stringify(e)}\n`);
      continue;
    }
    ctx.out(`  ${entryState(ctx, scope, e, inspected).padEnd(9)} ${entryLabel(e)}\n`);
  }
  printForeign(ctx, foreignLines(ctx, scope, harnesses), '  ');
  if (allThree(harnesses)) ctx.out(`  note: ${DUPLICATE_NOTE}\n`);
}

export function runStatus(argv, deps = {}) {
  return guarded(deps, async (ctx) => {
    if (flags(argv, []).help) {
      ctx.out(help('status'));
      return 0;
    }
    const scopes = installedScopes(ctx);
    if (!scopes.length) {
      ctx.out('nothing installed\n');
      return 0;
    }
    for (const scope of scopes) printScopeStatus(ctx, scope);
    if (scopes.length > 1) ctx.out('warning: installed globally and in this project: harnesses will see each skill twice\n');
    return 0;
  });
}
