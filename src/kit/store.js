import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ChthoniosError } from '../mcp/client.js';
import { frontMatter } from '../mcp/discovery.js';
import { CORE } from '../mcp/graph.js';
import { enc, mapLimit } from '../mcp/tools/util.js';
import { PACKAGE } from '../version.js';
import { readFolder } from './files.js';
import { buildVersion, compareText, ITEM_KINDS, itemName, KIT_API, KIT_NAMESPACE, kitRef, readVersion, sha256 } from './version.js';

const MAIN = { Skill: 'SKILL.md', PersonaProfile: 'PERSONA.md' };
const VERSION_RE = /^([a-z0-9]+(?:-[a-z0-9]+)*)-[0-9a-f]{12}$/;
const MAX_DIFF = 20000;
// what {{CLI}} becomes in an npm install, of any version of the package
const NPX_RE = new RegExp(`npx -y ${PACKAGE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}@[0-9A-Za-z][0-9A-Za-z.+-]*`);

const show = (v) => JSON.stringify(v);
const english = (value) => ({ value, language: 'en' });
const documentPath = (f) => `/documents/${KIT_NAMESPACE}/${enc(f.document)}`;
// anything else goes up as plain bytes, so that nothing on the way treats it as text
const contentType = (p) => ({ '.md': 'text/markdown', '.json': 'application/json' })[path.extname(p).toLowerCase()] ?? 'application/octet-stream';

// A 404 means "nothing there": the kit, the namespace or the vocabulary may not exist yet.
async function orNull(promise) {
  try { return await promise; } catch (e) {
    if (e instanceof ChthoniosError && e.status === 404) return null;
    throw e;
  }
}

function realPath(p) {
  try { return fs.realpathSync.native(p); } catch { return null; }
}

function isInside(dir, parent) {
  const [d, p] = [realPath(dir), realPath(parent)];
  if (!d || !p) return false;
  const rel = path.relative(p, d);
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

// The kit on one server: items, versions and their documents in context-kit.
export class KitStore {
  #versions = new Map(); // name -> version; a version never changes

  // command: what {{CLI}} becomes on this machine, without a profile, so that it is part of every profile's command
  constructor(client, { cacheDir, command }) {
    this.client = client;
    this.cacheDir = cacheDir;
    this.command = command;
  }

  #get(kind, name) {
    return orNull(this.client.get(`/namespaces/${KIT_NAMESPACE}/${kind}/${enc(name)}`, { apiVersion: KIT_API }));
  }

  #remember(resource) {
    const v = readVersion(resource);
    this.#versions.set(v.name, v);
    return v;
  }

  async item(name) {
    const bare = itemName(name);
    const found = await Promise.all(ITEM_KINDS.map((kind) => this.#get(kind, bare)));
    const i = found.findIndex(Boolean);
    return i < 0 ? null : { kind: ITEM_KINDS[i], name: bare };
  }

  async version(name) {
    if (!VERSION_RE.test(name)) return null;
    if (this.#versions.has(name)) return this.#versions.get(name);
    const resource = await this.#get('Version', name);
    return resource && this.#remember(resource);
  }

  async versions(item) {
    const bare = itemName(item);
    const page = await orNull(this.client.listAll(`/namespaces/${KIT_NAMESPACE}/Version`, { apiVersion: KIT_API, w: `name like ${bare}-%` }));
    // the filter also matches longer item names: ingest-% finds ingest-api-…
    const own = (page?.items ?? []).filter((r) => VERSION_RE.exec(r.metadata?.name)?.[1] === bare);
    const byName = new Map(own.map((r) => [r.metadata.name, r]));
    return [...byName.values()].map((r) => this.#versions.get(r.metadata.name) ?? this.#remember(r))
      .sort((a, b) => b.sequence - a.sequence || compareText(a.name, b.name));
  }

  async #file(version, f) {
    const bytes = await orNull(this.client.getBytes(documentPath(f)));
    const restore = 'publish the same files again to restore it';
    if (!bytes) throw new Error(`${version.name}: the document of ${f.path} is missing on the server: ${restore}`);
    if (sha256(bytes) !== f.sha256) throw new Error(`${version.name}: the document of ${f.path} differs from what was published: ${restore}`);
    return { path: f.path, bytes };
  }

  files(version) {
    return mapLimit(version.files, 8, (f) => this.#file(version, f));
  }

  // Checks everything first, then writes. The Version goes last, so a failed publish leaves no version.
  async publish({ name, kind: wanted, dir, change, dryRun, revises, ...given }) {
    const item = itemName(name);
    const { files, ignored } = this.#readSource(dir);
    const existing = await this.item(item);
    if (existing && wanted && wanted !== existing.kind) {
      throw new Error(`${item} is already a ${existing.kind}: publish this ${wanted} under another name`);
    }
    const kind = wanted ?? existing?.kind ?? 'Skill';
    const revised = await this.#revised(item, revises);
    const def = this.#define(kind, files, given, revised[0]?.def);
    const sequence = Math.max(0, ...revised.map((v) => v.sequence)) + 1;
    const built = buildVersion({ kind, item, def, sequence, revises: revised.map((v) => v.name), change });

    const same = await this.#published(built);
    if (!same && !revised.length) {
      const [newest] = await this.versions(item);
      if (newest) throw new Error(`${item} already has versions, the newest is ${newest.name}: start from that one (load_skill with editDir) and give it as revises`);
    }
    const result = (v) => ({
      name: item, type: kind, version: built.name, sequence: v?.sequence ?? sequence, existing: !!v,
      ...(v ? {} : { released: false }), ignored,
    });
    if (dryRun) return { ...result(same), dryRun: true, ...(await this.#changes(revised[0] ?? same, files)) };
    try {
      if (!same) await this.#writeItem(kind, item, def, existing);
      const sent = await this.#writeFiles(built, files);
      if (same) return { ...result(same), ...(sent.length ? { restored: sent } : {}) };
      // a version is written once: another agent may have published the same content meanwhile
      const meanwhile = await this.#published(built);
      if (!meanwhile) await this.client.post('/resources', {}, built.resource);
      return result(meanwhile);
    } catch (e) {
      if (e instanceof ChthoniosError) e.message += '. The publish did not finish: fix this, then publish again. Documents already uploaded are reused.';
      throw e;
    }
  }

  #readSource(dir) {
    if (isInside(dir, this.cacheDir)) {
      throw new Error(`${show(dir)} is in the cache of loaded versions, which holds rendered copies: get the original files with load_skill and editDir, and publish that folder`);
    }
    const source = readFolder(dir);
    for (const f of source.files) {
      const found = f.bytes.includes(this.command) ? this.command : NPX_RE.exec(f.bytes.toString('latin1'))?.[0];
      if (found) throw new Error(`${f.path} contains a rendered command, ${show(found)}: write {{CLI}} in its place, so that it works for every agent`);
    }
    return source;
  }

  async #revised(item, revises) {
    const found = [];
    for (const name of new Set([revises ?? []].flat())) {
      const v = await this.version(name);
      if (!v) {
        const [newest] = await this.versions(item);
        throw new Error(`revises: there is no version ${show(name)}${newest ? `: the newest of ${item} is ${newest.name}` : `, and ${item} has none yet: leave revises out`}`);
      }
      if (v.item !== item) throw new Error(`revises: ${name} belongs to ${v.item}, not ${item}: name a version of ${item}`);
      found.push(v);
    }
    return found;
  }

  // What is left out comes from the revised version; an empty list or matcher clears it.
  #define(kind, files, given, base = {}) {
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

  async #published(built) {
    const v = await this.version(built.name);
    if (v && v.hash !== built.hash) throw new Error(`${built.name} exists with other content (the names share 12 characters of the hash): change the description or a file, then publish again`);
    return v;
  }

  async #changes(base, files) {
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
      const { bytes } = await this.#file(base, a);
      const diff = asText(bytes) === null ? undefined : await unifiedDiff(p, bytes, b.bytes);
      if (diff === undefined) continue;
      if (left) row.diff = diff.slice(0, left);
      truncated ||= diff.length > left;
      left -= Math.min(left, diff.length);
    }
    return { changes, ...(truncated ? { truncated } : {}) };
  }

  async #hasNamespace() {
    try {
      const page = await orNull(this.client.list('/kinds/Namespace', { apiVersion: CORE, w: `name = ${KIT_NAMESPACE}` }));
      return !!page?.items.length;
    } catch (e) {
      // a user who may not list can still publish; if it is missing, the next write says so
      if (e instanceof ChthoniosError && [401, 403].includes(e.status)) return true;
      throw e;
    }
  }

  async #writeItem(kind, item, def, existing) {
    if (!(await this.#hasNamespace())) {
      await this.client.post('/resources', {}, { apiVersion: CORE, kind: 'Namespace', metadata: { name: KIT_NAMESPACE }, spec: {} });
    }
    if (existing) return;
    const { apiVersion, namespace } = kitRef(kind, item);
    await this.client.post('/resources', {}, {
      apiVersion, kind, metadata: { name: item, namespace },
      spec: { dcterms: { title: english(item), description: english(def.description) } },
    });
  }

  // Uploads the documents that aren't there yet and returns their paths. Each one is read back and checked.
  async #writeFiles(built, files) {
    const bytes = new Map(files.map((f) => [f.path, f.bytes]));
    const there = await mapLimit(built.files, 8, async (f) => {
      const stored = await orNull(this.client.getBytes(documentPath(f)));
      return !!stored && sha256(stored) === f.sha256;
    });
    const missing = built.files.filter((_, i) => !there[i]);
    for (const f of missing) {
      await this.client.uploadBytes(KIT_NAMESPACE, f.document, bytes.get(f.path), contentType(f.path));
      const stored = await orNull(this.client.getBytes(documentPath(f)));
      if (!stored || sha256(stored) !== f.sha256) {
        throw new Error(`${f.path}: the server's copy differs from the file just uploaded, so no version was written: publish again, and if it happens again check the server's document store`);
      }
    }
    return missing.map((f) => f.path);
  }
}
