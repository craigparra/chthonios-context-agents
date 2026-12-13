import { createHash } from 'node:crypto';
import { isRef } from '../mcp/refs.js';

export const KIT_NAMESPACE = 'context-kit';
export const KIT_API = 'kit.chthonios.org/v1';
export const ITEM_KINDS = ['Skill', 'HookHandler', 'PersonaProfile'];
export const EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop'];

const TOOL_EVENTS = ['PreToolUse', 'PostToolUse'];
const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const RUNTIME_RE = /^[A-Za-z0-9._+-]+$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const PREFIX = 'chth-ctx-';

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

// UTF-8 byte order is code point order; the default sort compares UTF-16 units
export function compareText(a, b) {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

const show = (v) => JSON.stringify(v);

// a lone surrogate would hash as U+FFFD, so two different texts could share a hash
function wellFormed(text, what) {
  if (typeof text !== 'string') throw new Error(`${what} must be text, got ${show(text)}`);
  if (!text.isWellFormed()) throw new Error(`${what} ${show(text)} has a lone surrogate: remove it`);
  return text;
}

export function isItemName(name) {
  return typeof name === 'string' && name.length <= 60 && NAME_RE.test(name) && !name.startsWith(PREFIX);
}

// Stored version names must already be canonical, including the item part.
export function versionItem(name) {
  const item = typeof name === 'string' && /^(.+)-[0-9a-f]{12}$/.exec(name)?.[1];
  return isItemName(item) ? item : undefined;
}

export function itemName(name) {
  const bare = typeof name === 'string' && name.startsWith(PREFIX) ? name.slice(PREFIX.length) : name;
  if (!isItemName(bare)) {
    throw new Error(`item name ${show(name)} is not allowed: use lower-case words joined by single hyphens, at most 60 characters, such as "ingest-api", with at most one optional "chth-ctx-" prefix`);
  }
  return bare;
}

export function kitRef(kind, name) {
  return { namespace: KIT_NAMESPACE, apiVersion: KIT_API, kind, name };
}

export function versionName(item, hash) {
  return `${item}-${hash.slice(0, 12)}`;
}

export function documentName(version, path) {
  return `${version}--${path.replaceAll('/', '--')}`;
}

export function checkPaths(paths) {
  const seen = new Map(); // folded path -> path
  const docs = new Map(); // document suffix -> path
  for (const p of paths) {
    if (typeof p !== 'string' || p === '') throw new Error('a file path is empty: give each file a relative path');
    wellFormed(p, 'file path');
    if (p.includes('\0') || p.includes('\\') || p.startsWith('/') || p.split('/').some((s) => s === '' || s === '.' || s === '..')) {
      throw new Error(`file path ${show(p)} is not allowed: use a relative path of plain names joined by "/", with no "..", "." or empty parts, no backslash and no NUL`);
    }
    const key = p.toLowerCase();
    if (seen.has(key)) throw new Error(`file path ${show(p)} collides with ${show(seen.get(key))}, ignoring case: rename one`);
    seen.set(key, p);
    const doc = documentName('', p).toLowerCase(); // the server compares names ignoring case
    if (docs.has(doc)) throw new Error(`file path ${show(p)} gives the same document name as ${show(docs.get(doc))}: rename one`);
    docs.set(doc, p);
  }
  // a file and a folder of the same name cannot both exist on disk
  for (const [key, p] of seen) {
    for (let i = key.indexOf('/'); i >= 0; i = key.indexOf('/', i + 1)) {
      if (seen.has(key.slice(0, i))) throw new Error(`file path ${show(p)} is inside ${show(seen.get(key.slice(0, i)))}, which is a file: rename one`);
    }
  }
}

function sortedUnique(list, what, check) {
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw new Error(`${what} must be a list, got ${show(list)}`);
  for (const v of list) check(wellFormed(v, what));
  const sorted = [...list].sort(compareText);
  sorted.forEach((v, i) => {
    if (i && v === sorted[i - 1]) throw new Error(`${what} lists ${show(v)} twice: list each once`);
  });
  return sorted;
}

function checkRequire(v) {
  const [kind, name, ...rest] = v.split('/');
  if (!ITEM_KINDS.includes(kind) || rest.length || !isItemName(name)) {
    throw new Error(`requires entry ${show(v)} must be <kind>/<item name>, with a kind from ${ITEM_KINDS.join(', ')}, such as "Skill/ingest"`);
  }
}

function checkRuntime(v) {
  if (!RUNTIME_RE.test(v)) throw new Error(`runtime entry ${show(v)} must be a command name of letters, digits and . _ + -, such as "python3"`);
}

// the compact JSON of the keys in alphabetical order, with absent and empty keys left out
export function contentHash(def) {
  const description = wellFormed(def.description, 'description');
  if (description === '') throw new Error('description is empty: say what the version does');
  if (!Array.isArray(def.files) || def.files.length === 0) throw new Error('files is empty: a version needs at least its main file');
  const paths = def.files.map((f) => f.path);
  checkPaths(paths);
  for (const f of def.files) {
    if (typeof f.sha256 !== 'string' || !SHA_RE.test(f.sha256)) throw new Error(`file ${show(f.path)} has sha256 ${show(f.sha256)}: it must be 64 lower-case hex digits`);
  }
  if (!paths.includes(def.main)) throw new Error(`main ${show(def.main)} is not among the files: name one of ${paths.map(show).join(', ')}`);
  if (def.event !== undefined && !EVENTS.includes(def.event)) throw new Error(`event ${show(def.event)} is not one of ${EVENTS.join(', ')}`);
  if (def.matcher !== undefined) wellFormed(def.matcher, 'matcher');
  const requires = sortedUnique(def.requires, 'requires', checkRequire);
  const runtime = sortedUnique(def.runtime, 'runtime', checkRuntime);
  const o = { description };
  if (def.event !== undefined) o.event = def.event;
  o.files = [...def.files].sort((a, b) => compareText(a.path, b.path)).map((f) => ({ path: f.path, sha256: f.sha256 }));
  o.main = def.main;
  if (def.matcher !== undefined) o.matcher = def.matcher;
  if (requires.length) o.requires = requires;
  if (runtime.length) o.runtime = runtime;
  return sha256(JSON.stringify(o));
}

// what a kind may carry; also keeps a bad matcher out of every hook handler
function checkKind(kind, def) {
  if (!ITEM_KINDS.includes(kind)) throw new Error(`kind ${show(kind)} is not an item kind: use one of ${ITEM_KINDS.join(', ')}`);
  if (kind !== 'HookHandler') {
    for (const k of ['event', 'matcher']) {
      if (def[k] !== undefined) throw new Error(`a ${kind} cannot have ${k}: only a HookHandler does, so remove it`);
    }
    return;
  }
  if (def.event === undefined) throw new Error(`a HookHandler needs an event: one of ${EVENTS.join(', ')}`);
  if (def.matcher === undefined) return;
  if (!TOOL_EVENTS.includes(def.event)) throw new Error(`matcher ${show(def.matcher)} is not allowed on ${def.event}: a matcher applies to ${TOOL_EVENTS.join(' and ')} only`);
  try {
    new RegExp(def.matcher);
  } catch {
    throw new Error(`matcher ${show(def.matcher)} is not a valid regular expression: fix it`);
  }
}

const one = (list) => (list.length === 1 ? list[0] : list); // a single reference, or the list

export function buildVersion({ kind, item, def, sequence, revises, change }) {
  checkKind(kind, def);
  const name = itemName(item);
  if (!Number.isInteger(sequence) || sequence < 1) throw new Error(`sequence ${show(sequence)} must be a whole number from 1`);
  wellFormed(change, 'change');
  if (change === '') throw new Error('change is empty: say what changed');
  const hash = contentHash(def);
  const version = versionName(name, hash);
  const files = [...def.files]
    .sort((a, b) => compareText(a.path, b.path))
    .map((f) => ({ path: f.path, document: documentName(version, f.path), sha256: f.sha256 }));
  const requires = sortedUnique(def.requires, 'requires', checkRequire);
  const runtime = sortedUnique(def.runtime, 'runtime', checkRuntime);
  const kit = { sequence, main: def.main, contentHash: hash, change };
  if (requires.length) kit.requires = one(requires.map((r) => kitRef(...r.split('/'))));
  if (runtime.length) kit.runtime = one(runtime);
  kit.manifest = JSON.stringify({ files });
  if (def.event !== undefined) kit.event = def.event;
  if (def.matcher !== undefined) kit.matcher = def.matcher;
  const spec = {
    dcterms: { description: { value: def.description, language: 'en' }, isVersionOf: kitRef(kind, name) },
  };
  for (const v of revises) {
    if (!versionItem(v)) throw new Error(`revises: ${show(v)} is not a version name: use the name returned by load_skill`);
  }
  if (revises.length) spec.prov = { wasRevisionOf: one(revises.map((v) => kitRef('Version', v))) };
  spec.kit = kit;
  return {
    name: version,
    hash,
    files,
    resource: { apiVersion: KIT_API, kind: 'Version', metadata: { name: version, namespace: KIT_NAMESPACE }, spec },
  };
}

// the server holds a scalar, {value, language} or a one-element list: read all three
function scalar(v, what) {
  const x = Array.isArray(v) ? (v.length === 1 ? v[0] : undefined) : v;
  if (Array.isArray(v) && v.length !== 1) throw new Error(`${what} must have exactly one value, found ${v.length}`);
  return x !== null && typeof x === 'object' && 'value' in x ? x.value : x;
}

function list(v) {
  return v === undefined ? [] : Array.isArray(v) ? v : [v];
}

function itemRef(ref, kinds, what) {
  if (!isRef(ref) || ref.namespace !== KIT_NAMESPACE || ref.apiVersion !== KIT_API || !kinds.includes(ref.kind)) {
    throw new Error(`${what} ${show(ref)} must refer to a ${kinds.join(' or ')} in ${KIT_NAMESPACE} (${KIT_API})`);
  }
  if (ref.kind === 'Version' && !versionItem(ref.name)) throw new Error(`${what}: ${show(ref.name)} is not a version name: republish with a valid revision`);
  return ref.name;
}

export function readVersion(resource) {
  const name = resource?.metadata?.name;
  if (resource?.kind !== 'Version' || resource.metadata?.namespace !== KIT_NAMESPACE || typeof name !== 'string') {
    throw new Error(`${show(name)} is not a Version in ${KIT_NAMESPACE}: read a resource of kind Version`);
  }
  const spec = resource.spec ?? {};
  const k = spec.kit ?? {};
  const ofRef = scalar(spec.dcterms?.isVersionOf, `${name}: isVersionOf`);
  const kind = ofRef?.kind;
  const item = itemRef(ofRef, ITEM_KINDS, `${name}: isVersionOf`);
  // later code builds paths from the item, so a name itemName would change or refuse is refused here
  if (itemName(item) !== item) throw new Error(`${name}: item name ${show(item)} is not a plain item name (no "${PREFIX}" prefix): republish the version under a valid name`);
  const hash = scalar(k.contentHash, `${name}: contentHash`);
  if (typeof hash !== 'string' || !SHA_RE.test(hash)) throw new Error(`${name}: contentHash ${show(hash)} must be 64 lower-case hex digits`);
  if (!name.endsWith(`-${hash.slice(0, 12)}`)) throw new Error(`version name ${show(name)} does not end in its content hash ${hash.slice(0, 12)}: it was renamed or its hash changed`);
  if (name !== versionName(item, hash)) throw new Error(`version name ${show(name)} does not belong to the item ${show(item)} that isVersionOf names: it should be ${versionName(item, hash)}`);
  const sequence = scalar(k.sequence, `${name}: sequence`);
  if (!Number.isInteger(sequence) || sequence < 1) throw new Error(`${name}: sequence ${show(sequence)} must be a whole number from 1`);
  let manifest;
  try {
    manifest = JSON.parse(scalar(k.manifest, `${name}: manifest`));
  } catch (e) {
    if (/exactly one/.test(e.message)) throw e;
    throw new Error(`${name}: manifest is not JSON: republish the version`);
  }
  if (!Array.isArray(manifest?.files)) throw new Error(`${name}: manifest has no files list: republish the version`);
  const files = manifest.files.map((f) => {
    if (typeof f?.path !== 'string' || typeof f.document !== 'string' || typeof f.sha256 !== 'string') throw new Error(`${name}: manifest has a file without path, document and sha256`);
    if (f.document !== documentName(name, f.path)) throw new Error(`${name}: manifest names the document ${show(f.document)} for ${show(f.path)}, not ${documentName(name, f.path)}`);
    return { path: f.path, document: f.document, sha256: f.sha256 };
  });
  const def = {
    description: scalar(spec.dcterms?.description, `${name}: description`),
    main: scalar(k.main, `${name}: main`),
    files: files.map((f) => ({ path: f.path, sha256: f.sha256 })),
  };
  for (const key of ['event', 'matcher']) {
    if (k[key] !== undefined) def[key] = scalar(k[key], `${name}: ${key}`);
  }
  const requires = list(k.requires).map((r) => {
    const n = itemRef(scalar(r, `${name}: requires`), ITEM_KINDS, `${name}: requires`);
    return `${scalar(r, '').kind}/${n}`;
  });
  if (requires.length) def.requires = requires;
  const runtime = list(k.runtime).map((r) => scalar(r, `${name}: runtime`));
  if (runtime.length) def.runtime = runtime;
  checkKind(kind, def);
  if (contentHash(def) !== hash) throw new Error(`${name}: the content does not match its contentHash: the version was changed after publishing, so republish it`);
  const revises = list(spec.prov?.wasRevisionOf).map((r) => itemRef(scalar(r, `${name}: wasRevisionOf`), ['Version'], `${name}: wasRevisionOf`));
  const change = scalar(k.change, `${name}: change`);
  if (typeof change !== 'string' || change === '') throw new Error(`${name}: change is missing or empty: republish the version with a note of what changed`);
  wellFormed(change, `${name}: change`);
  return { name, kind, item, sequence, revises, change, hash, def, files };
}
