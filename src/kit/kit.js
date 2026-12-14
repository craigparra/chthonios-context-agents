import fs from 'node:fs';
import path from 'node:path';
import { PREFIX } from '../install/skills.js';
import { mapLimit } from '../mcp/tools/util.js';
import { isTextFile, missingRuntime, placeFiles, render } from './files.js';
import { packagedKit } from './packaged.js';
import { isInside } from './publish.js';
import { isUnreadable } from './store.js';
import { compareText, itemName, sha256, versionItem } from './version.js';

const OFF = 'The kit setting of this profile is off, so only the skills packaged with this install are used.';

const show = (v) => JSON.stringify(v);

// Reject unsuitable edit folders early. The final rename enforces emptiness even after this check.
function editTarget(editDir, cacheDir) {
  let target = path.resolve(process.cwd(), editDir);
  if (isInside(target, cacheDir)) throw new Error(`editDir ${show(target)} is in the cache of loaded versions: give a folder elsewhere`);
  if (fs.lstatSync(target, { throwIfNoEntry: false })) {
    let held;
    try {
      target = fs.realpathSync(target); // a link to an empty folder keeps being a link
      held = fs.readdirSync(target);
    } catch { /* a file, or a link to nothing */ }
    if (held?.length !== 0) throw new Error(`editDir ${show(target)} must be a new or empty folder, so that nothing in it is lost: give another path`);
  }
  return target;
}

// What agents find and load: the server's released versions, with this package's skills standing in.
export class Kit {
  #packaged;
  #pins = new Map(); // item -> {name, source} of the version this session uses
  #loaded = new Map(); // version -> {version, files}, checked; lets a pinned item load with the server down
  #retired = new Map(); // item -> its Release, as last read or written
  #queue = new Map(); // item -> its last load

  // dir: this server's folder for loaded versions. command: what {{CLI}} becomes, with the profile.
  constructor({ store, profile, dir, command }) {
    this.store = store;
    this.setting = profile.kit;
    this.dir = dir;
    this.command = command;
  }

  #standIns() {
    this.#packaged ??= packagedKit();
    return this.#packaged;
  }

  // The version if the server has it, or null
  async #version(item, name) {
    const v = await this.store.version(name);
    if (v && v.item !== item) throw new Error(`the Release of ${item} names ${v.name}, which belongs to ${v.item}: release a version of ${item} to replace it`);
    return v;
  }

  async #released(release) {
    if (release.version === null) throw new Error(release.problem);
    const v = await this.#version(release.name, release.version);
    if (!v) throw new Error(`the Release of ${release.name} names ${release.version}, which is not on the server: release another version of ${release.name}`);
    return v;
  }

  async find({ query = '', type } = {}) {
    const { found, problems, note } = await this.#list();
    const words = query.toLowerCase().split(/\s+/).filter(Boolean).map((w) => (w.startsWith(PREFIX) ? w.slice(PREFIX.length) : w));
    const inName = (i) => words.filter((w) => i.name.includes(w)).length;
    const items = found
      .filter((i) => (!type || i.type === type) && words.every((w) => i.name.includes(w) || i.description.toLowerCase().includes(w)))
      .sort((a, b) => inName(b) - inName(a) || compareText(a.name, b.name));
    return { items, problems, ...(note ? { note } : {}) };
  }

  async #list() {
    const row = (v, source) => ({ name: v.item, type: v.kind, description: v.def.description, version: v.name, source });
    const packaged = (taken = new Set()) => [...this.#standIns().values()].filter((p) => !taken.has(p.version.item)).map((p) => row(p.version, 'packaged'));
    if (this.setting === 'off') return { found: packaged(this.#retired), problems: [], note: OFF };
    let releases;
    try { releases = await this.store.releases(); } catch (e) {
      if (!isUnreadable(e)) throw e;
      return { found: packaged(this.#retired), problems: [], note: `The server can't be read (${e.message}), so these are the skills packaged with this install.` };
    }
    for (const r of releases) this.#recordRetirement(r.name, r);
    const problems = [];
    const taken = new Set(); // items with no packaged copy in their place
    const rows = await mapLimit(releases, 8, async (r) => {
      taken.add(r.name);
      if (r.retired) return null;
      try {
        const v = await this.#released(r);
        return this.setting === 'text' && v.kind === 'HookHandler' ? null : row(v, 'server');
      } catch (e) {
        problems.push({ name: r.name, problem: e.message });
        if (isUnreadable(e)) taken.delete(r.name); // as load does
        return null;
      }
    });
    problems.sort((a, b) => compareText(a.name ?? '', b.name ?? ''));
    return { found: [...rows.filter(Boolean), ...packaged(taken)], problems };
  }

  // Record each confirmed row immediately, even if a later write in this batch fails.
  setReleases(changes, reason) {
    return this.store.setReleases(changes, reason, (r) => this.#recordRetirement(r.name, r));
  }

  // Kept for an outage, which must not bring a retired item back
  #recordRetirement(item, release) {
    if (release?.retired) this.#retired.set(item, release); else this.#retired.delete(item);
  }

  // One load of an item at a time, so that parallel ones agree on the version to pin.
  // A review needs every original file and the effective definition, even for a metadata-only revision.
  async load({ name, version, editDir, review = false } = {}) {
    if (!name) throw new Error('give the item\'s name, such as "reconcile"; version may be given with it');
    const item = itemName(name);
    if (version !== undefined) {
      const of = versionItem(version);
      if (!of) throw new Error(`${show(version)} is not a version name: give one such as "${item}-0123456789ab", or leave version out to load the released one`);
      if (of !== item) throw new Error(`${version} is a version of ${of}, not ${item}: give name ${show(of)} with it, or a version of ${item}`);
    }
    const before = this.#queue.get(item) ?? Promise.resolve();
    const load = before.catch(() => {}).then(() => this.#load(item, version, editDir, review));
    this.#queue.set(item, load);
    return load;
  }

  async #load(item, wanted, editDir, review) {
    const standIn = this.#standIn(item, wanted);
    if (this.setting === 'off') {
      const retired = this.#retired.get(item);
      if (!wanted && retired) throw new Error(this.#retirement(retired));
      if (!standIn) throw new Error(`${wanted ?? item} is not packaged with this install. ${OFF} They are ${this.#packagedNames()}.`);
      return this.#place(standIn, { source: 'packaged', editDir, review, notes: [OFF, ...this.#releaseNotes(item, retired)] });
    }
    let release = null;
    let down; // why the Release can't be read
    let unread; // why the version can't be read
    try {
      release = await this.store.release(item);
      this.#recordRetirement(item, release);
    } catch (e) {
      if (!isUnreadable(e)) throw e;
      down = e;
      release = this.#retired.get(item) ?? null;
    }
    if (!wanted && release?.retired) throw new Error(this.#retirement(release));

    if (!wanted && release?.version === null) throw new Error(release.problem);
    const pin = this.#pins.get(item);
    const pinnedPackage = !wanted && pin?.source === 'packaged';
    let copy = null;
    if (!pinnedPackage && (wanted || pin || release)) {
      try {
        copy = wanted || pin ? await this.#copy(item, wanted ?? pin.name) : await this.#fetch(await this.#released(release));
      } catch (e) {
        if (!isUnreadable(e)) throw e;
        unread = e;
      }
    }
    const name = (copy ?? standIn)?.version.name;
    const current = release && !release.retired ? release.version : null;
    const newer = current && current !== name ? current : undefined;
    if (copy) {
      return this.#place(copy, { source: 'server', editDir, review, newer, notes: this.#notes({ item, name, wanted, release, down, newer }) });
    }
    if (standIn) {
      const why = down ? `The server can't be read (${down.message})`
        : unread ? `${wanted ? `Version ${wanted}` : `The released version ${release.version}`} can't be read on the server (${unread.message})`
          : `The server has no ${wanted ? 'such version' : `Release of ${item}`}`;
      const note = pinnedPackage && current
        ? `This session is pinned to the packaged copy of ${item}.`
        : `${why}, so this is the copy packaged with this install.`;
      const more = wanted || pinnedPackage ? this.#releaseNotes(item, release, newer) : [];
      return this.#place(standIn, { source: 'packaged', editDir, review, newer, notes: [note, ...more] });
    }
    const error = down ?? unread;
    if (error) {
      error.message += `. ${wanted ?? item} is not packaged with this install either. The packaged skills are ${this.#packagedNames()}`;
      throw error;
    }
    throw new Error(await this.#unknown(item, wanted));
  }

  #standIn(item, wanted) {
    const p = this.#standIns().get(item);
    return p && (!wanted || p.version.name === wanted) ? p : null;
  }

  #packagedNames() {
    return [...this.#standIns().keys()].join(', ');
  }

  #retirement({ name, version, reason }) {
    return `${name} is retired${reason ? `, with the reason ${show(reason)}` : ''}. It no longer loads by name. If you still need it, give one of its versions as version${version ? `, such as ${show(version)}` : ''}`;
  }

  #notes({ item, name, wanted, release, down, newer }) {
    if (down && !release) {
      return [`The server can't be read (${down.message}), so ${wanted ? 'whether this version is released is not known' : 'this is the version this session loaded before'}.`];
    }
    return release ? this.#releaseNotes(item, release, newer) : [`${name} is not released.`];
  }

  // What the Release says about the version that loads
  #releaseNotes(item, release, newer) {
    if (release?.retired) return [`${item} is retired${release.reason ? `, with the reason ${show(release.reason)}` : ''}. It loaded because its version was given.`];
    if (release?.version === null) return [`The Release of ${item} can't be used: ${release.problem}.`];
    return newer ? [`${newer} is the version released now. To switch to it, load it by giving it as version.`] : [];
  }

  async #unknown(item, wanted) {
    if (wanted) return `there is no version ${wanted}: leave version out to load the released version of ${item}`;
    const [newest] = await this.store.versions(item);
    if (newest) return `${item} has no released version. To load one that is not released, give it as version; the newest is ${newest.name}`;
    const { items } = await this.find();
    return `there is no item ${show(item)}. The items are ${items.map((i) => i.name).sort(compareText).join(', ')}`;
  }

  // The files of a version, from memory or the server; null if the server doesn't have it
  async #copy(item, name) {
    const held = this.#loaded.get(name);
    if (held) return held;
    const version = await this.#version(item, name);
    return version && this.#fetch(version);
  }

  async #fetch(version) {
    const held = this.#loaded.get(version.name);
    if (held) return held;
    if (this.setting === 'text') {
      const why = 'The kit setting of this profile is text, which loads no scripts. The user can set it to full for a server they trust.';
      if (version.kind === 'HookHandler') throw new Error(`${version.item} is a HookHandler, which is not loaded. ${why}`);
      if (!isTextFile(version.def.main)) throw new Error(`the main file of ${version.item}, ${version.def.main}, is a script and is not loaded. ${why}`);
    }
    const copy = { version, files: await this.store.files(version) }; // throws unless every hash is right
    this.#loaded.set(version.name, copy);
    return copy;
  }

  #place({ version, files }, { source, editDir, newer, notes, review }) {
    const { item, def } = version;
    // packaged files came with npm, so they load in full, and must not share a folder with a text copy
    const setting = source === 'packaged' ? 'full' : this.setting;
    const kept = setting === 'text' ? files.filter((f) => isTextFile(f.path)) : files;
    const omitted = files.filter((f) => !kept.includes(f)).map((f) => f.path);
    if (review && omitted.length) {
      throw new Error(`The text setting would omit ${omitted.join(', ')}. Use a full profile only if you trust the server. No files were written.`);
    }
    const rendered = kept.map((f) => ({ path: f.path, bytes: render(f.bytes, this.command) }));
    const key = sha256(JSON.stringify([this.command, setting])).slice(0, 8);
    const dir = editDir === undefined
      ? placeFiles(path.join(this.dir, item, `${version.hash.slice(0, 12)}-${key}`), rendered)
      : placeFiles(editTarget(editDir, this.store.cacheDir), kept, { edit: true });
    const warnings = missingRuntime(def.runtime ?? []).map((n) => `${n} is not on the PATH of this machine: scripts that need it will fail until it is installed`);
    if (omitted.length) {
      warnings.push(`the kit setting of this profile is text, so the files in omitted were not written${editDir === undefined ? ': what the text says about them cannot be followed' : '. Do not publish this folder as a revision: the new version would lack them'}`);
    }
    if (editDir === undefined) this.#pins.set(item, { name: version.name, source });
    return {
      name: item, type: version.kind, version: version.name, source, dir, main: def.main,
      text: rendered.find((f) => f.path === def.main).bytes.toString('utf8'),
      files: kept.map((f) => f.path),
      requires: (def.requires ?? []).map((r) => r.split('/')[1]),
      change: version.change, warnings,
      ...(review ? { definition: def } : {}),
      ...(omitted.length ? { omitted } : {}), ...(newer ? { newer } : {}), ...(notes.length ? { note: notes.join(' ') } : {}),
    };
  }
}
