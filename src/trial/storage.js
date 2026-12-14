import fs from 'node:fs';
import path from 'node:path';
import { compareText, sha256 } from '../kit/version.js';

function checkPath(name) {
  if (typeof name !== 'string' || !name.trim() || !name.isWellFormed() || name.includes('\0')) {
    throw new Error('Expected a nonempty file path without NUL');
  }
}

function fold(name) {
  // Lowercase first so both ẞ and ß expand to SS.
  return name.normalize('NFC').toLowerCase().toUpperCase().toLowerCase().normalize('NFC');
}

// Also check shared directories. A/x and a/y describe different trees on Linux and macOS.
export function checkNames(paths) {
  const seen = new Map();
  for (const name of paths) {
    checkPath(name);
    const parts = name.split('/');
    if (name.includes('\\') || parts.some(part => !part || part === '.' || part === '..')) {
      throw new Error('Unsafe relative file path ' + JSON.stringify(name));
    }
    let prefix = '';
    for (const part of parts) {
      prefix = prefix ? prefix + '/' + part : part;
      const key = fold(prefix);
      const previous = seen.get(key);
      if (previous && (previous.prefix !== prefix || previous.file || prefix === name)) {
        throw new Error('File path collision between ' + previous.prefix + ' and ' + name);
      }
      seen.set(key, { prefix, file: prefix === name });
    }
  }
}

// Walk before normalizing ".." so a link cannot disappear from a supplied path.
// macOS exposes temporary directories through these two system aliases.
function inspect(name) {
  checkPath(name);
  let current = path.isAbsolute(name) ? '/' : process.cwd();
  let stat = fs.lstatSync(current, { bigint: true });
  for (const part of name.split('/')) {
    if (!stat.isDirectory()) throw new Error('Expected a directory at ' + current);
    if (!part || part === '.') continue;
    current = path.join(current, part);
    stat = fs.lstatSync(current, { bigint: true });
    if (stat.isSymbolicLink()) {
      if (process.platform !== 'darwin' || !['/tmp', '/var'].includes(current) ||
          fs.readlinkSync(current) !== 'private' + current) {
        throw new Error('Symbolic link in path ' + current);
      }
      current = '/private' + current;
      stat = fs.lstatSync(current, { bigint: true });
      if (!stat.isDirectory()) throw new Error('Expected a directory at ' + current);
    }
  }
  return { current, stat };
}

export function checkDirectory(dir) {
  if (!inspect(dir).stat.isDirectory()) throw new Error('Expected a directory at ' + dir);
}

export function readFile(file) {
  const { current, stat } = inspect(file);
  if (!stat.isFile()) throw new Error('Expected a regular file at ' + file);
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  const fd = fs.openSync(current, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    if (!opened.isFile() || opened.ino !== stat.ino || opened.dev !== stat.dev) {
      throw new Error('File changed while opening ' + file);
    }
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

export function readUnder(root, relative, expectedHash) {
  checkPath(root);
  checkNames([relative]);
  const bytes = readFile(root + '/' + relative);
  if (expectedHash !== undefined && sha256(bytes) !== expectedHash) {
    throw new Error('SHA-256 digest mismatch for ' + relative);
  }
  return bytes;
}

export function readJson(file) {
  const bytes = readFile(file);
  try {
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new Error('Expected a UTF-8 JSON object in ' + file);
  }
}

// Construct object text directly so integer-like keys keep UTF-8 order.
function encode(value) {
  if (Array.isArray(value)) return '[' + value.map(encode).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort(compareText)
      .map(key => JSON.stringify(key) + ':' + encode(value[key])).join(',') + '}';
  }
  const encoded = JSON.stringify(value);
  if (encoded === undefined || (typeof value === 'number' && !Number.isFinite(value))) {
    throw new Error('Expected a JSON value');
  }
  return encoded;
}

export function jsonBytes(value) {
  return Buffer.from(encode(value) + '\n');
}

export function seal(document) {
  if (Object.hasOwn(document, 'digest')) throw new Error('Document already has a digest');
  return { ...document, digest: sha256(jsonBytes(document)) };
}

export function unseal(document, format) {
  if (document.format !== format) throw new Error('Expected document format ' + format);
  const { digest, ...body } = document;
  if (digest !== sha256(jsonBytes(body))) throw new Error('Document digest mismatch for ' + format);
  return body;
}

function destination(out, inputPaths) {
  checkPath(out);
  const base = path.basename(out);
  checkNames([base]);
  const { current, stat } = inspect(path.dirname(out));
  if (!stat.isDirectory()) throw new Error('Expected an output parent directory');
  const target = path.join(fs.realpathSync.native(current), base);
  const folded = fold(target) + '/';
  for (const input of inputPaths) {
    if (input == null) continue;
    const source = inspect(input);
    if (!source.stat.isFile() && !source.stat.isDirectory()) throw new Error('Invalid input ' + input);
    const canonical = fold(fs.realpathSync.native(source.current)) + '/';
    if (canonical === '//' || folded.startsWith(canonical) || canonical.startsWith(folded)) {
      throw new Error('Output overlaps input ' + input);
    }
  }
  return target;
}

function requireFresh(target) {
  if (fs.lstatSync(target, { throwIfNoEntry: false })) throw new Error('Destination already exists ' + target);
}

export function writeFresh(out, inputPaths, files) {
  const target = destination(out, inputPaths);
  requireFresh(target);
  checkNames(files.keys());
  for (const [name, bytes] of files) {
    if (!Buffer.isBuffer(bytes)) throw new Error('Expected file bytes for ' + name);
  }

  const parent = path.dirname(target);
  const stage = fs.mkdtempSync(path.join(parent, '.trial-'));
  let published = false;
  try {
    for (const [name, bytes] of files) {
      const file = path.join(stage, name);
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      fs.writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 });
    }
    // Node's rename can replace an empty directory. Serialize cooperating publishers
    // around the final check and rename. The coordinator controls the parent directory.
    const lock = path.join(parent, '.trial-lock-' + sha256(fold(path.basename(target))));
    fs.mkdirSync(lock, { mode: 0o700 });
    try {
      requireFresh(target);
      fs.renameSync(stage, target);
      published = true;
    } finally {
      fs.rmdirSync(lock);
    }
  } finally {
    if (!published) fs.rmSync(stage, { recursive: true, force: true });
  }
}
