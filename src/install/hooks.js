import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { MAX_INPUT } from '../hooks/dispatcher.cjs';
import { checkPath, fromRoot, toRoot } from './paths.js';
import { editHookGroups, hookAssets } from './hook-config.js';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export function hookProblem(entry, manifest, env) {
  const { type, file, harness } = entry;
  let asset;
  try {
    asset = hookAssets(harness, manifest.scope, env, manifest).find(a => a.file === file);
  } catch { return 'invalid hook configuration'; }
  if (!asset || type !== (asset.groups ? 'hook-groups' : 'hook-file')) return 'unexpected hook path or type';
  if (asset.groups) {
    if (!isDeepStrictEqual(entry.groups, asset.groups)) return 'unexpected managed hook groups';
  } else if (typeof entry.hash !== 'string' || !/^[a-f0-9]{64}$/.test(entry.hash)) return 'invalid hook hash';
}

function read(file) {
  const stat = checkPath(file);
  if (!stat) return null;
  if (!stat.isFile() || stat.nlink !== 1) throw new Error(`expected a regular file: ${file}`);
  return fs.readFileSync(file);
}

// Replace whole files atomically. Keep the original bytes in memory for undo
// so backup files never appear in a harness's plugin or hook search paths.
function replace(file, data, mode) {
  checkPath(file);
  if (data === null) return fs.unlinkSync(file);
  const temp = file + '.' + randomUUID();
  try {
    fs.writeFileSync(temp, data, { flag: 'wx', mode });
    if (mode !== undefined) fs.chmodSync(temp, mode);
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

// Also used for the manifest, written last with final directory ownership.
export function replaceAction({ root, file, describe, before, after, entry }) {
  const abs = fromRoot(root, file);
  return {
    kind: 'edit-file', describe, entry, target: file,
    exists: () => before !== null,
    same: () => before !== null && before.equals(Buffer.from(after())),
    do() {
      if (!isDeepStrictEqual(read(abs), before)) throw new Error(`${file} changed since planning, please retry`);
      const content = after();
      if (content === null ? before === null : before?.equals(Buffer.from(content))) return;
      const mode = before ? fs.statSync(abs).mode & 0o777 : undefined;
      const dir = path.dirname(abs);
      const first = fs.mkdirSync(dir, { recursive: true });
      const dirs = [];
      if (first) {
        for (let d = dir; ; d = path.dirname(d)) {
          dirs.push(d);
          if (d === first) break;
        }
      }
      const prune = () => {
        for (const d of dirs) fs.rmdirSync(d);
      };
      try {
        replace(abs, content, mode);
        if (entry && dirs.length) {
          entry.created ??= {};
          entry.created.dirs = [...new Set([...(entry.created.dirs ?? []), ...dirs.map(d => toRoot(root, d))])];
        }
      } catch (error) {
        prune();
        throw error;
      }
      return () => {
        const applied = content === null ? null : Buffer.from(content);
        if (!isDeepStrictEqual(read(abs), applied)) throw new Error(`${file} changed after apply, cannot roll back`);
        replace(abs, before, mode);
        prune();
      };
    },
  };
}

function edit(before, previous, desired) {
  try {
    const text = before && new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(before);
    return editHookGroups(text, previous, desired);
  } catch (error) {
    throw new Error(`${desired?.file ?? previous.file}: ${error.message}`);
  }
}

export function hookState(root, entry) {
  const before = read(fromRoot(root, entry.file));
  if (!before) return 'missing';
  if (entry.type === 'hook-file') return hash(before) === entry.hash ? 'ok' : 'modified';
  try {
    return edit(before, entry, entry).text === before.toString('utf8') ? 'ok' : 'modified';
  } catch { return 'modified'; }
}

export function installHook(root, harness, asset, previous) {
  const { file } = asset;
  const before = read(fromRoot(root, file));
  const entry = { type: asset.groups ? 'hook-groups' : 'hook-file', harness, file };
  if (previous?.created) entry.created = structuredClone(previous.created);
  let content = asset.content;
  if (asset.groups) {
    const preview = edit(before, previous, asset);
    content = preview.text;
    if (Buffer.byteLength(content) > MAX_INPUT) throw new Error(`${file} would exceed the hook settings limit of 1 MiB`);
    entry.groups = preview.groups;
    entry.created = { ...entry.created, ...preview.created };
  } else {
    entry.hash = hash(content);
    if (previous && before && hash(before) !== previous.hash && hash(before) !== entry.hash) {
      throw new Error(`${file} changed since installation, refusing to replace it`);
    }
  }
  const action = replaceAction({ root, file, describe: `install ${harness} hooks in ${file}`, before, after: () => content, entry });
  // Shared files may contain foreign settings. The editor checks ownership
  // of each group, including ambiguous cases, even with --adopt.
  if (asset.groups) action.exists = () => false;
  else if (!previous) action.same = () => false; // An identical file can still belong to someone else.
  return action;
}

export async function removeHook(root, previous, { yes, confirm }) {
  const { file, harness } = previous;
  const before = read(fromRoot(root, file));
  let content = null;
  if (previous.type === 'hook-groups') content = edit(before, previous, null).text;
  else if (before && hash(before) !== previous.hash && (yes || !confirm || !(await confirm(file)))) return null;
  return replaceAction({ root, file, describe: `remove ${harness} hooks from ${file}`, before, after: () => content });
}
