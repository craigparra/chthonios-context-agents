import path from 'node:path';
import { ChthoniosError } from '../mcp/client.js';
import { CORE } from '../mcp/graph.js';
import { enc, mapLimit } from '../mcp/tools/util.js';
import { define, diffFiles, readSource } from './publish.js';
import { buildRelease, readRelease } from './release.js';
import { buildVersion, compareText, contentHash, ITEM_KINDS, itemName, KIT_API, KIT_NAMESPACE, kitRef, readVersion, sha256, versionItem } from './version.js';

// Only these service failures allow a packaged copy to stand in.
export const isUnreadable = (e) => e instanceof ChthoniosError && ([0, 401, 403].includes(e.status) || e.status >= 500);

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

// The kit on one server: items, versions and their documents in context-kit.
export class KitStore {
  #versions = new Map(); // name -> version; a version never changes

  // command: what {{CLI}} becomes on this machine, without a profile, so that it is part of every profile's command
  constructor(client, { cacheDir, command }) {
    this.client = client;
    this.cacheDir = cacheDir;
    this.command = command;
  }

  #get(kind, name, decode) {
    // Decode successful bodies (even JSON null) before turning a 404 into absence.
    return orNull(this.client.get(`/namespaces/${KIT_NAMESPACE}/${kind}/${enc(name)}`, { apiVersion: KIT_API }).then(resource => {
      if (resource?.metadata?.name !== name) throw new Error(`The server returned a different ${kind} when asked for ${name}`);
      return decode ? decode(resource) : resource;
    }));
  }

  #remember(resource) {
    const v = readVersion(resource);
    this.#versions.set(v.name, v);
    return v;
  }

  async item(name, { unique = false } = {}) {
    const bare = itemName(name);
    const found = await Promise.all(ITEM_KINDS.map((kind) => this.#get(kind, bare)));
    if (unique && found.filter(Boolean).length > 1) throw new Error(`${bare} exists under multiple item kinds`);
    const i = found.findIndex(Boolean);
    return i < 0 ? null : { kind: ITEM_KINDS[i], name: bare };
  }

  async version(name) {
    if (!versionItem(name)) return null;
    if (this.#versions.has(name)) return this.#versions.get(name);
    const resource = await this.#get('Version', name);
    return resource && this.#remember(resource);
  }

  async versions(item) {
    const bare = itemName(item);
    const page = await orNull(this.client.listAll(`/namespaces/${KIT_NAMESPACE}/Version`, { apiVersion: KIT_API, w: `name like ${bare}-%` }));
    // the filter also matches longer item names: ingest-% finds ingest-api-…
    const own = (page?.items ?? []).filter((r) => versionItem(r.metadata?.name) === bare);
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

  async files(version) {
    // Defer outages until every document has had a chance to report an integrity error.
    let outage;
    const files = await mapLimit(version.files, 8, async (f) => {
      try { return await this.#file(version, f); } catch (e) {
        if (!isUnreadable(e)) throw e;
        outage ??= e;
      }
    });
    if (outage) throw outage;
    return files;
  }

  async #isReleased(item, version) {
    try {
      const r = await this.release(item);
      return r?.version === version && !r.retired;
    } catch (e) {
      if (e instanceof ChthoniosError) return undefined;
      throw e;
    }
  }

  // Never cached: a release changes what every agent loads, so each read asks the server.
  async release(name) {
    const bare = itemName(name);
    return this.#get('Release', bare, readRelease);
  }

  async releases() {
    const page = await orNull(this.client.listAll(`/namespaces/${KIT_NAMESPACE}/Release`, { apiVersion: KIT_API }));
    return (page?.items ?? []).map(readRelease);
  }

  // changes: [{name, version} | {name, retire: true}]. Checks all of them, then writes one Release at a time.
  async setReleases(changes, reason, onApplied, guard) {
    if (typeof reason !== 'string' || !reason.trim()) throw new Error('reason is empty: say why this is released');
    if (!Array.isArray(changes) || !changes.length) throw new Error('give at least one release');
    const names = new Set();
    const plan = [];
    for (const c of changes) {
      const name = itemName(c?.name);
      if (names.has(name)) throw new Error(`${name} is in this call twice: give each item once`);
      names.add(name);
      if (!!c.version === !!c.retire) throw new Error(`${name}: give either version or retire: true`);
      const current = await this.release(name);
      if (c.retire) {
        if (!current) throw new Error(`${name} has no Release to retire: release a version first`);
        if (current.version === null) throw new Error(`${name}: its Release can't be read (${current.problem}): release a version of ${name} to replace it`);
        plan.push({ name, current, retire: true });
        continue;
      }
      const v = await this.version(c.version);
      if (!v) throw new Error(`${name}: there is no version ${show(c.version)}: publish it first, or give one of ${name}'s versions`);
      if (v.item !== name) throw new Error(`${name}: ${v.name} belongs to ${v.item}, not ${name}: name a version of ${name}`);
      await this.files(v); // a version whose documents are missing or changed must not be released
      plan.push({ name, current, version: v.name });
    }
    const results = [];
    const written = [];
    for (const p of plan) {
      const { name } = p;
      // Seeding depends on the Release as originally read. Check again after document verification.
      const matches = !guard || guard(p.current);
      const current = guard && matches ? await this.release(name) : p.current;
      if (!matches || (guard && !guard(current))) {
        results.push({ name, before: current?.version ?? null, conflict: true });
        continue;
      }
      const before = current?.version ?? null;
      const row = { name, before, after: p.retire ? before : p.version, retired: !!p.retire };
      if (p.retire ? current.retired : before === p.version && !current.retired) {
        onApplied?.(current);
        results.push({ ...row, unchanged: true });
        continue;
      }
      // previous is what was released before this version, also after a retirement
      const previous = p.retire ? current.previous : before === p.version ? current.previous : before ?? undefined;
      try {
        await this.client.post('/resources', {}, buildRelease({ name, version: row.after, previous, reason, retired: p.retire }));
      } catch (e) {
        if (e instanceof ChthoniosError && guard) {
          e.message += `. Candidate ${row.after} is published. Retry to check the Release.`;
        } else if (e instanceof ChthoniosError) {
          const done = written.map((r) => `${r.name} (${r.retired ? 'retired' : 'released'})`).join(', ');
          e.message += written.length
            ? `. Written before this failed: ${done}. Nothing after it was written: fix this, then call again with the rest.`
            : '. Nothing was written: fix this, then call again.';
        }
        e.report = { released: written };
        throw e;
      }
      onApplied?.({ name, version: row.after, retired: row.retired, reason });
      results.push(row);
      written.push(row);
    }
    return results;
  }

  // Checks everything first, then writes. The Version goes last, so a failed publish leaves no version.
  async publish({ name, kind: wanted, dir, change, dryRun, revises, review = false, ...given }) {
    const item = itemName(name);
    const { files, ignored } = readSource(dir, this);
    const existing = await this.item(item);
    if (existing && wanted && wanted !== existing.kind) {
      throw new Error(`${item} is already a ${existing.kind}: publish this ${wanted} under another name`);
    }
    const kind = wanted ?? existing?.kind ?? 'Skill';
    const revised = await this.#revised(item, revises);
    const def = define(kind, files, given, revised[0]?.def);
    const sequence = Math.max(0, ...revised.map((v) => v.sequence)) + 1;
    const built = buildVersion({ kind, item, def, sequence, revises: revised.map((v) => v.name), change });

    const same = await this.#published(built);
    if (!same && !revised.length) {
      const [newest] = await this.versions(item);
      if (newest) throw new Error(`${item} already has versions, the newest is ${newest.name}: start from that one (load_skill with editDir) and give it as revises`);
    }
    // undefined when the Release can't be read: the publish doesn't depend on it
    const released = same ? await this.#isReleased(item, built.name) : false;
    const result = (v, isReleased = released) => ({
      name: item, type: kind, version: built.name, sequence: v?.sequence ?? sequence, existing: !!v,
      ...(isReleased === undefined ? {} : { released: isReleased }), ignored,
    });
    if (dryRun) {
      const base = revised[0] ?? same;
      const diff = await diffFiles(base, files, async (f) => (await this.#file(base, f)).bytes);
      return { ...result(same), dryRun: true, ...diff, ...(review ? { definition: def } : {}) };
    }
    const { meanwhile, sent } = await this.#writeVersion({ kind, item, def, built, files, existing, same });
    if (same) return { ...result(same), ...(sent.length ? { restored: sent } : {}) };
    return result(meanwhile, meanwhile ? await this.#isReleased(item, built.name) : false);
  }

  // A package can start its own history alongside unrelated versions. It never inherits their metadata.
  async publishPackaged({ version, files }, { parent, dryRun = false } = {}) {
    const { kind, item, def, change } = version;
    if (kind !== 'Skill' || itemName(item) !== item) throw new Error(`${item} is not a packaged Skill`);
    if (parent && (parent.item !== item || parent.kind !== kind)) throw new Error(`${parent.name} is not a version of Skill ${item}`);
    const built = buildVersion({ kind, item, def, change, sequence: parent ? parent.sequence + 1 : 1, revises: parent ? [parent.name] : [] });
    const hashes = files.map(({ path, bytes }) => ({ path, sha256: sha256(bytes) }));
    if (built.name !== version.name || built.hash !== version.hash || contentHash({ ...def, files: hashes }) !== built.hash) {
      throw new Error(`${item}: packaged files or metadata do not match ${version.name}`);
    }
    const existing = await this.item(item, { unique: true });
    if (existing && existing.kind !== kind) throw new Error(`${item} is already a ${existing.kind}`);
    const same = await this.#published(built);
    if ((same || parent) && !existing) throw new Error(`${item} has versions but no matching Skill`);
    if (same) {
      await this.files(same); // fail on damaged candidates, even in preview
    } else if (!dryRun) {
      await this.#writeVersion({ kind, item, def, built, files, existing });
      if (!await this.#published(built)) throw new Error(`${built.name} was not stored: publish again`);
    }
    return { name: item, version: built.name, existing: !!same };
  }

  async #writeVersion({ kind, item, def, built, files, existing, same }) {
    try {
      if (!same) await this.#writeItem(kind, item, def, existing);
      const sent = await this.#writeFiles(built, files);
      if (same) return { sent };
      // a version is written once: another agent may have published the same content meanwhile
      const meanwhile = await this.#published(built);
      if (!meanwhile) await this.client.post('/resources', {}, built.resource);
      return { meanwhile, sent };
    } catch (e) {
      if (e instanceof ChthoniosError) e.message += '. The publish did not finish: fix this, then publish again. Documents already uploaded are reused.';
      throw e;
    }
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

  async #published(built) {
    const v = await this.version(built.name);
    if (v && (v.name !== built.name || v.kind !== built.resource.spec.dcterms.isVersionOf.kind)) throw new Error(`${built.name} belongs to a different item or kind`);
    if (v && v.hash !== built.hash) throw new Error(`${built.name} exists with other content (the names share 12 characters of the hash): change the description or a file, then publish again`);
    return v;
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
