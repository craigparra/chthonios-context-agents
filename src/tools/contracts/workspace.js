import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Inventory locations are relative to the corpus, so moving a corpus preserves its IDs.
export function workspace(root) {
  root = fs.realpathSync(root);
  const cache = new Map();
  const diagnostics = new Set();
  function local(file) {
    const real = fs.realpathSync(file);
    const rel = path.relative(root, real);
    if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
      throw new Error('reference outside the corpus: ' + file);
    }
    return rel;
  }
  function resolve(from, ref) {
    const url = new URL(ref, pathToFileURL(path.join(root, from)));
    if (url.protocol !== 'file:' || url.search) throw new Error('unsupported reference: ' + ref);
    return { file: local(fileURLToPath(url)), fragment: decodeURIComponent(url.hash.slice(1)) };
  }
  function read(file) {
    if (!cache.has(file)) cache.set(file, fs.readFileSync(path.join(root, file), 'utf8'));
    return cache.get(file);
  }
  return {
    local,
    resolve,
    read,
    diagnostics,
    warn: (location, reason) => diagnostics.add(location + ': ' + reason),
  };
}
