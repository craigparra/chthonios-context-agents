import os from 'node:os';
import { parseArgs } from 'node:util';
import { loadConfig, getProfile, defaultKit } from '../mcp/config.js';
import { Client } from '../mcp/client.js';
import { CatalogueCache } from '../mcp/cache.js';

const DEFAULT_BASE = 'http://localhost:8080/iac';

// A base URL as origin + path, without trailing slashes, for comparing two of them.
function sameBase(a, b) {
  const norm = (u) => {
    try {
      const x = new URL(u);
      return `${x.origin}${x.pathname.replace(/\/+$/, '')}`;
    } catch {
      return String(u).replace(/\/+$/, '');
    }
  };
  return norm(a) === norm(b);
}

// The service a tool talks to. Base: base, CHTHONIOS_BASE (an empty --base falls through, as Python's
// `arg or env` did), the profile's baseUrl, the default. Reference namespaces come from the selected
// profile; its headers only when the base is the profile's own baseUrl, so credentials never go to
// another server (one warning on `warn` when they are held back).
export function openTarget({
  base, profile: profileName, env = process.env, configPath, homedir = os.homedir(), warn = (s) => process.stderr.write(s),
} = {}) {
  const argv = profileName ? ['--profile', profileName] : [];
  const config = loadConfig({ configPath, env, argv, homedir });
  const ttl = env.CHTHONIOS_CACHE_TTL_HOURS;
  if (ttl !== undefined && ttl !== '' && !Number.isFinite(Number(ttl))) throw new Error(`CHTHONIOS_CACHE_TTL_HOURS is not a number: ${ttl}`);
  const sel = getProfile(config);
  const override = base || env.CHTHONIOS_BASE;
  const profile = { ...sel, baseUrl: (override || sel.baseUrl || DEFAULT_BASE).replace(/\/+$/, '') };
  if (override && !sameBase(override, sel.baseUrl)) {
    if (Object.keys(sel.headers ?? {}).length) warn(`warning: --base/CHTHONIOS_BASE differs from profile ${sel.name}'s baseUrl; its headers are not sent\n`);
    profile.headers = {};
    // `full` or a default was for the profile's server; work it out again for the one really used. A stricter `text` or `off` stays.
    if (profile.kit === 'full') profile.kit = defaultKit(profile.baseUrl);
  }
  const ns = env.CHTHONIOS_REFERENCE_NAMESPACES;
  if (ns) profile.referenceNamespaces = ns.split(',').map((s) => s.trim()).filter(Boolean);
  const client = new Client(profile, { timeoutMs: config.timeoutMs, applyBatch: config.applyBatch });
  const cache = new CatalogueCache(client, profile, {
    cacheDir: config.cacheDir,
    cacheTtlHours: ttl ? Number(ttl) : config.cacheTtlHours,
  });
  return { profile, client, cache };
}

// node:util.parseArgs plus the options every tool takes.
export function parseToolArgs(argv, { options = {}, ...rest } = {}) {
  return parseArgs({
    args: argv,
    ...rest,
    options: {
      base: { type: 'string' },
      profile: { type: 'string' },
      refresh: { type: 'boolean', default: false },
      ...options,
    },
  });
}
