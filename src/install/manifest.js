import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { checkPath } from './paths.js';

// Manifest: { version, scope, harnesses: string[], profile?: string, manifestDirs?: string[], entries: Entry[] }
// Entry: { type: 'skill-dir', path, harnesses, hash }
//      | { type: 'mcp-entry', harness, file?: string, via?: 'cli', server?: { command, args }, key: 'chthonios-context' }
//      | { type: 'hook-file', harness, file, hash, created? }
//      | { type: 'hook-groups', harness, file, groups, created? }

export function readManifest(file) {
  const stat = checkPath(file);
  if (stat && !stat.isFile()) throw new Error(`expected a manifest file: ${file}`);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${file}: not valid JSON: ${err.message}`);
  }
}

export function writeManifest(file, m) {
  checkPath(file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(m, null, 2)}\n`);
}

// sha256 over the sorted relative paths and their contents, CRLF read as LF.
function hashEntries(entries) {
  const h = crypto.createHash('sha256');
  for (const [rel, buf] of [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    h.update(`${rel}\0`);
    h.update(buf.toString('latin1').replaceAll('\r\n', '\n'), 'latin1');
    h.update('\0');
  }
  return h.digest('hex');
}

// The installer writes regular files only. Include links as edits, never following
// their targets. The NUL prefix cannot occur in a real path.
function linkEntry(rel, file) {
  return [`\0link\0${rel}`, fs.readlinkSync(file, { encoding: 'buffer' })];
}

function walk(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(dir, r));
    else if (e.isSymbolicLink()) out.push(linkEntry(r, path.join(dir, r)));
    else if (e.isFile()) out.push([r, fs.readFileSync(path.join(dir, r))]);
  }
  return out;
}

export function hashDir(dir) {
  return hashEntries(fs.lstatSync(dir).isSymbolicLink() ? [linkEntry('', dir)] : walk(dir));
}

// The same hash over rendered files (Map<relPath, string>), before they are written.
export function hashFiles(files) {
  return hashEntries([...files].map(([rel, text]) => [rel, Buffer.from(text, 'utf8')]));
}

// MCP entries move between config files. Hooks have two independent assets
// per harness, so both the entry type and file are part of their identity.
export function entryKey(e) {
  if (e.type === 'skill-dir') return `skill-dir\0${e.path}`;
  if (e.type === 'mcp-entry') return `mcp-entry\0${e.harness}`;
  return `${e.type}\0${e.harness}\0${e.file}`;
}
