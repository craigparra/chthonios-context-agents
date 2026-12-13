import fs from 'node:fs';
import path from 'node:path';
import { missingRuntime, placeFiles, render } from '../kit/files.js';
import { Kit } from '../kit/kit.js';
import { releaseProtection } from '../kit/protection.js';
import { KitStore } from '../kit/store.js';
import { sha256 } from '../kit/version.js';
import { Client } from '../mcp/client.js';
import { mapLimit } from '../mcp/tools/util.js';

export const PROTECTION_MS = 2500;

// Check spelling as well as the parsed URL. URL normalizes e.g. 127.1 to 127.0.0.1.
function localDevelopment(profile) {
  const { baseUrl, allowUnprotectedHooks } = profile;
  return allowUnprotectedHooks === true && typeof baseUrl === 'string' && URL.canParse(baseUrl)
    && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/[^?#\\\s]*)?$/i.test(baseUrl);
}

export function hookPolicy(profile, protection) {
  if (profile.kit !== 'full') return { enabled: false, reason: profile.kit === 'text' ? 'text' : 'off' };
  if (profile.fallbackBase || !profile.baseUrl) return { enabled: false, reason: 'fallback' };
  if (typeof protection?.protected !== 'boolean' || typeof protection.rolesProtected !== 'boolean') {
    return { enabled: false, reason: 'unknown' };
  }
  if (protection.protected && protection.rolesProtected) return { enabled: true, reason: 'protected' };
  if (localDevelopment(profile)) return { enabled: true, reason: 'development' };
  return { enabled: false, reason: 'open' };
}

// Always make a fresh client and store. Manual MCP loads may have cached or pinned an unreleased version.
class StartupClient extends Client {
  constructor(profile, ms) {
    super(profile, {
      budget: { requests: 512, bytes: 16 * 1024 * 1024, signal: AbortSignal.timeout(ms) },
      followRedirects: !localDevelopment(profile), strictLists: true,
    });
  }

  async get(resourcePath, params) {
    const r = await super.get(resourcePath, params);
    if (r?.apiVersion !== params.apiVersion || r.metadata?.name !== resourcePath.split('/').at(-1)) {
      throw new Error('unexpected kit resource');
    }
    return r;
  }
}

// An invalid response isn't proof that a server is open. Allow the same scalar and repeated
// rule fields as releaseProtection, which makes the actual access decision.
function validAccessRule(r, kind, apiVersion) {
  if (r?.apiVersion !== apiVersion || r.kind !== kind || typeof r.metadata?.name !== 'string' || !r.metadata.name) return false;
  if (kind === 'RoleBinding') return typeof r.spec?.roleRef?.name === 'string' && !!r.spec.roleRef.name;
  const list = value => Array.isArray(value) ? value : [value];
  return list(r.spec?.rules).every(rule => ['apiGroups', 'resources', 'verbs'].every(key =>
    list(rule?.[key]).every(value => typeof value === 'string')));
}

// Keep this check independent from discovery. A slow or inaccessible RBAC list must not hide skills.
// The protection helper includes errors in its note, so give it only safe diagnostics.
export function checkHookProtection(profile, ms = PROTECTION_MS) {
  const client = new StartupClient(profile, ms);
  return releaseProtection({
    async listAll(route, params) {
      try {
        const page = await client.listAll(route, params);
        const kind = route.split('/').at(-1);
        // A repeated page can hide a grant to unauthenticated users even when the total matches.
        const seen = new Set();
        for (const r of page.items) {
          if (!validAccessRule(r, kind, params.apiVersion)) throw new Error();
          const namespace = (r.metadata.namespace || 'default').toLowerCase();
          const key = JSON.stringify([namespace, r.metadata.name.toLowerCase()]);
          if (seen.has(key)) throw new Error();
          seen.add(key);
        }
        return page;
      } catch (e) {
        throw new Error(e.status ? 'HTTP ' + e.status : 'request failed');
      }
    },
  });
}

async function pin(store, kit, item, available) {
  try {
    const { name, version } = item;
    const v = await store.version(version);
    const { main, event, matcher, runtime, requires } = v.def;
    if (!/\.(?:[cm]?js|sh)$/.test(main) || v.files.length > 200 || missingRuntime(runtime ?? []).length
        || requires?.some(ref => !available.has(ref))) return null;
    // Verify the originals, then check the current pointer. An explicit Kit.load(version) also
    // accepts drafts and retired versions, and a name-only load could silently switch versions.
    const originals = await store.files(v);
    const release = await store.release(name);
    if (!release || release.name !== name || release.retired || release.version !== version) return null;
    const rendered = originals.map(f => ({ path: f.path, bytes: render(f.bytes, kit.command) }));
    const files = rendered.map(f => ({ path: f.path, sha256: sha256(f.bytes) }));
    // Use Kit's full-mode cache layout. Never derive the expected hashes from a cached file.
    const key = sha256(JSON.stringify([kit.command, 'full'])).slice(0, 8);
    const parent = path.join(kit.dir, name);
    for (const part of [store.cacheDir, path.dirname(kit.dir), kit.dir, parent]) {
      if (fs.lstatSync(part, { throwIfNoEntry: false })?.isSymbolicLink()) return null;
    }
    const dir = placeFiles(path.join(parent, `${v.hash.slice(0, 12)}-${key}`), rendered);
    return { name, version, event, ...(matcher !== undefined && { matcher }), dir, main, files };
  } catch {
    return null; // an unavailable or corrupt handler must not prevent another from loading
  }
}

export async function startHooks({ profile, client, kitStore, kit, kitCheckMs }) {
  const empty = { skills: [], handlers: [] };
  if (profile.kit === 'off') return { ...empty, reason: 'off' };
  const ms = Math.min(client.timeoutMs, 4000);
  const startup = new StartupClient(profile, ms);
  const store = new KitStore(startup, { cacheDir: kitStore.cacheDir, command: kitStore.command });
  const lookup = new Kit({ store, profile, dir: kit.dir, command: kit.command });
  const [protection, found] = await Promise.all([
    profile.kit === 'full' ? checkHookProtection(profile, Math.min(ms, kitCheckMs ?? PROTECTION_MS)) : null,
    lookup.find().catch(() => null),
  ]);
  if (!found || found.note) return { ...empty, reason: 'unavailable' };
  const { enabled, reason } = hookPolicy(profile, protection);
  const items = found.items.filter(i => i.source === 'server');
  const skills = items.filter(i => i.type === 'Skill').map(({ name, description, version }) => ({ name, description, version }));
  if (!enabled) return { skills, handlers: [], reason };
  const available = new Set(items.map(i => i.type + '/' + i.name));
  const handlers = await mapLimit(items.filter(i => i.type === 'HookHandler'), 3, item => pin(store, lookup, item, available));
  return { skills, handlers: handlers.filter(Boolean), reason };
}
