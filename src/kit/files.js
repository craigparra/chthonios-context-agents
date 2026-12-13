import fs from 'node:fs';
import path from 'node:path';
import { sha256, checkPaths, compareText } from './version.js';
import { PACKAGE, VERSION } from '../version.js';

const MAX_FILES = 200;
const MAX_BYTES = 5 * 1024 * 1024;
const NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const TEXT_EXT = new Set(['.md', '.txt', '.json', '.yaml', '.yml', '.ttl', '.csv']);
const SAFE_SHELL = /^[A-Za-z0-9_/.:@=-]+$/;

const show = (v) => JSON.stringify(v);

// Reads a folder to publish. Hidden names, node_modules and anything that is not a
// plain file or folder (links above all) are skipped and listed, never read.
export function readFolder(dir) {
  let st;
  try { st = fs.statSync(dir); } catch { throw new Error(`${show(dir)} cannot be read: give the path of a folder`); }
  if (!st.isDirectory()) throw new Error(`${show(dir)} is not a folder: give the folder that holds the files`);
  const files = [];
  const ignored = [];
  let total = 0;
  const walk = (abs, rel) => {
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.name.startsWith('.') || e.name === 'node_modules' || !(e.isFile() || e.isDirectory())) {
        ignored.push(p);
        continue;
      }
      if (!NAME_RE.test(e.name)) {
        throw new Error(`file name ${show(p)} is not allowed: use letters, digits, "_", "." and "-" only, starting with a letter, digit or "_", so the name survives an upload`);
      }
      if (e.isDirectory()) { walk(path.join(abs, e.name), p); continue; }
      if (files.length >= MAX_FILES) throw new Error(`more than ${MAX_FILES} files in ${show(dir)}: publish fewer, or split the skill`);
      const size = fs.statSync(path.join(abs, e.name)).size;
      total += size;
      if (total > MAX_BYTES) throw new Error(`more than 5 MB of files in ${show(dir)}: remove the large files`);
      const bytes = fs.readFileSync(path.join(abs, e.name));
      files.push({ path: p, bytes, sha256: sha256(bytes) });
    }
  };
  walk(dir, '');
  if (files.length === 0) throw new Error(`${show(dir)} holds no files to publish: it is empty, or everything in it was skipped`);
  files.sort((a, b) => compareText(a.path, b.path));
  ignored.sort(compareText);
  checkPaths(files.map((f) => f.path));
  return { files, ignored };
}

const quote = (s) => (SAFE_SHELL.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);

// The command a skill runs for {{CLI}}: the checkout's own entry, or the pinned package
export function cliCommand({ root, profile, defaultProfile }) {
  const installed = root.split(path.sep).includes('node_modules');
  const run = installed ? `npx -y ${PACKAGE}@${VERSION}` : `node ${quote(path.join(root, 'bin/cli.js'))}`;
  return profile && profile !== defaultProfile ? `CHTHONIOS_PROFILE=${quote(profile)} ${run}` : run;
}

// Bytes that are not UTF-8 are binary: they come back as they were
export function render(bytes, command) {
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return bytes; }
  return Buffer.from(text.split('{{CLI}}').join(command));
}

export function isTextFile(file) {
  return TEXT_EXT.has(path.extname(file).toLowerCase());
}

// The folder's regular files by path, or null when anything else is in it
function readPlaced(dir) {
  const found = new Map();
  const walk = (abs, rel) => {
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!walk(path.join(abs, e.name), p)) return false; }
      else if (e.isFile()) found.set(p, fs.readFileSync(path.join(abs, e.name)));
      else return false;
    }
    return true;
  };
  return walk(dir, '') ? found : null;
}

function holds(dir, files) {
  try {
    if (!fs.lstatSync(dir).isDirectory()) return false;
    const found = readPlaced(dir);
    if (!found || found.size !== files.length) return false;
    if (!files.every((f) => found.get(f.path)?.equals(f.bytes))) return false;
    // an empty folder inside would still be a difference
    return countFolders(dir) === new Set(files.flatMap((f) => parents(f.path))).size;
  } catch {
    return false; // vanished or unreadable while we looked: not a match
  }
}

const parents = (p) => p.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'));

function countFolders(dir) {
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) n += 1 + countFolders(path.join(dir, e.name));
  }
  return n;
}

// Makes dir hold exactly these files. Safe for several processes at once: files are
// written to a temporary folder beside dir and renamed in whole, so nobody sees half.
export function placeFiles(dir, files, { edit = false } = {}) {
  checkPaths(files.map((f) => f.path));
  const target = path.resolve(dir);
  const list = files.map((f) => ({ path: f.path, bytes: Buffer.from(f.bytes) }));
  if (!edit && holds(target, list)) return target;
  const parent = path.dirname(target);
  fs.mkdirSync(parent, { recursive: true });
  const leftovers = [];
  try {
    const tmp = fs.mkdtempSync(path.join(parent, `.${path.basename(target)}-new-`));
    leftovers.push(tmp);
    for (const f of list) {
      fs.mkdirSync(path.dirname(path.join(tmp, f.path)), { recursive: true });
      fs.writeFileSync(path.join(tmp, f.path), f.bytes);
    }
    if (edit) {
      // POSIX rename checks emptiness atomically. Never move a user's folder aside for cache repair.
      try {
        fs.renameSync(tmp, target);
      } catch (e) {
        if (!['EEXIST', 'ENOTEMPTY', 'ENOTDIR', 'EISDIR'].includes(e.code)) throw e;
        throw new Error(`editDir ${show(target)} must be a new or empty folder: give another path`);
      }
      leftovers.pop();
      return target;
    }
    for (let attempt = 0; attempt < 10; attempt++) {
      if (holds(target, list)) return target;
      if (fs.existsSync(target) || isLink(target)) {
        // rename aside first: a half-removed folder must never sit at the name
        const aside = path.join(parent, `.${path.basename(target)}-old-${process.pid}-${attempt}-${Math.random().toString(36).slice(2)}`);
        try {
          fs.renameSync(target, aside);
          leftovers.push(aside);
        } catch (e) {
          if (e.code === 'ENOENT') continue; // another process moved it first
          throw e;
        }
        // we may have moved a good folder another process just placed: put it back
        if (holds(aside, list)) {
          try { fs.renameSync(aside, target); leftovers.pop(); return target; } catch { /* taken meanwhile */ }
        }
      }
      try {
        fs.renameSync(tmp, target);
        leftovers.shift();
        return target;
      } catch (e) {
        if (!['EEXIST', 'ENOTEMPTY', 'ENOTDIR', 'EISDIR'].includes(e.code)) throw e;
        // another process placed its copy first: accept it if it is right
      }
    }
    throw new Error(`could not place ${show(target)}: other processes keep replacing it; try again`);
  } finally {
    for (const p of leftovers) fs.rmSync(p, { recursive: true, force: true });
  }
}

function isLink(p) {
  try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; }
}

// Which of these programs are not on PATH. Looks only; starts nothing.
export function missingRuntime(names, env = process.env) {
  const dirs = (env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const found = (name) => dirs.some((d) => {
    try {
      const p = path.join(d, name);
      if (!fs.statSync(p).isFile()) return false;
      fs.accessSync(p, fs.constants.X_OK);
      return true;
    } catch { return false; }
  });
  return names.filter((n) => !found(n));
}
