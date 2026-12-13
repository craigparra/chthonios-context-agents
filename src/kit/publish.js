import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { frontMatter } from '../mcp/discovery.js';
import { PACKAGE } from '../version.js';
import { readFolder } from './files.js';
import { compareText, itemName } from './version.js';

const MAIN = { Skill: 'SKILL.md', PersonaProfile: 'PERSONA.md' };
const MAX_DIFF = 20000;
// what {{CLI}} becomes in an npm install, of any version of the package
const NPX_RE = new RegExp(`npx -y ${PACKAGE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}@[0-9A-Za-z][0-9A-Za-z.+-]*`);

const show = (v) => JSON.stringify(v);

// Also of a path that doesn't exist yet: through its nearest parent that does
function realPath(p) {
  try { return fs.realpathSync.native(p); } catch {
    const parent = path.dirname(p);
    return parent === p ? p : path.join(realPath(parent), path.basename(p));
  }
}

export function isInside(dir, parent) {
  const rel = path.relative(realPath(path.resolve(parent)), realPath(path.resolve(dir)));
  return rel !== '..' && !rel.startsWith(`..${path.sep}`);
}

// Text with no NUL, or null: what diff can show
function asText(bytes) {
  if (bytes.includes(0)) return null;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return null; }
}

// A unified diff, or undefined when this machine has no diff
async function unifiedDiff(file, before, after) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chth-kit-diff-'));
  try {
    const [a, b] = [path.join(dir, 'a'), path.join(dir, 'b')];
    fs.writeFileSync(a, before);
    fs.writeFileSync(b, after);
    return await new Promise((resolve) => {
      execFile('diff', ['-u', '-L', `a/${file}`, '-L', `b/${file}`, a, b], { maxBuffer: 64 * 1024 * 1024 },
        (e, out) => resolve(!e || e.code === 1 ? out : undefined)); // 1: the files differ
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function describe(main, files) {
  const file = files.find((f) => f.path === main);
  const text = file && asText(file.bytes);
  if (!text) return undefined;
  try { return frontMatter(text).description ?? undefined; } catch (e) {
    throw new Error(`${main} has front matter that is not valid YAML: ${e.message}`);
  }
}

function requirement(r) {
  const i = r.indexOf('/');
  return i < 0 ? `Skill/${itemName(r)}` : `${r.slice(0, i)}/${itemName(r.slice(i + 1))}`;
}

// The files of a folder to publish, refusing the cache of loaded versions and anything holding a rendered command.
export function readSource(dir, { cacheDir, command }) {
  if (isInside(dir, cacheDir)) {
    throw new Error(`${show(dir)} is in the cache of loaded versions, which holds rendered copies: get the original files with load_skill and editDir, and publish that folder`);
  }
  const source = readFolder(dir);
  for (const f of source.files) {
    const found = f.bytes.includes(command) ? command : NPX_RE.exec(f.bytes.toString('latin1'))?.[0];
    if (found) throw new Error(`${f.path} contains a rendered command, ${show(found)}: write {{CLI}} in its place, so that it works for every agent`);
  }
  return source;
}

// What is left out comes from the revised version; an empty list or matcher clears it.
export function define(kind, files, given, base = {}) {
  const main = given.main ?? base.main ?? MAIN[kind];
  if (!main) throw new Error(`a ${kind} needs main: name the file to run`);
  const description = given.description ?? describe(main, files) ?? base.description;
  if (description === undefined) throw new Error(`there is no description: give a description, or put one in the front matter of ${main}`);
  const def = { description, main, files: files.map((f) => ({ path: f.path, sha256: f.sha256 })) };
  const requires = given.requires?.map(requirement) ?? base.requires;
  if (requires?.length) def.requires = requires;
  const runtime = given.runtime ?? base.runtime;
  if (runtime?.length) def.runtime = runtime;
  const event = given.event ?? base.event;
  if (event !== undefined) def.event = event;
  const matcher = given.matcher ?? base.matcher;
  if (matcher) def.matcher = matcher;
  return def;
}

// What changes from the base version to the files; readFile(path) gives the base's bytes.
export async function diffFiles(base, files, readFile) {
  const before = new Map((base?.files ?? []).map((f) => [f.path, f]));
  const after = new Map(files.map((f) => [f.path, f]));
  const changes = [];
  let left = MAX_DIFF;
  let truncated = false;
  for (const p of [...new Set([...before.keys(), ...after.keys()])].sort(compareText)) {
    const [a, b] = [before.get(p), after.get(p)];
    const change = !a ? 'added' : !b ? 'removed' : a.sha256 === b.sha256 ? 'same' : 'changed';
    const row = { path: p, change };
    changes.push(row);
    if (change !== 'changed' || asText(b.bytes) === null) continue;
    const bytes = await readFile(a);
    const diff = asText(bytes) === null ? undefined : await unifiedDiff(p, bytes, b.bytes);
    if (diff === undefined) continue;
    if (left) row.diff = diff.slice(0, left);
    truncated ||= diff.length > left;
    left -= Math.min(left, diff.length);
  }
  return { changes, ...(truncated ? { truncated } : {}) };
}
