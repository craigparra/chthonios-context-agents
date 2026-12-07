import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig, getProfile } from '../mcp/config.js';
import { Client } from '../mcp/client.js';
import { CatalogueCache } from '../mcp/cache.js';

const DEFAULT_BASE = 'http://localhost:8080/iac';

// The service a tool talks to. Base: base, CHTHONIOS_BASE, the profile's baseUrl, the default.
// Headers and reference namespaces come from the selected profile.
export function openTarget({ base, profile: profileName, env = process.env, configPath, homedir = os.homedir() } = {}) {
  const argv = profileName ? ['--profile', profileName] : [];
  const config = loadConfig({ configPath, env, argv, homedir });
  const ttl = env.CHTHONIOS_CACHE_TTL_HOURS;
  if (ttl !== undefined && ttl !== '' && !Number.isFinite(Number(ttl))) throw new Error(`CHTHONIOS_CACHE_TTL_HOURS is not a number: ${ttl}`);
  const sel = getProfile(config);
  const override = base ?? env.CHTHONIOS_BASE;
  const profile = { ...sel, baseUrl: (override || sel.baseUrl || DEFAULT_BASE).replace(/\/+$/, '') };
  const ns = env.CHTHONIOS_REFERENCE_NAMESPACES;
  if (ns) profile.referenceNamespaces = ns.split(',').map((s) => s.trim()).filter(Boolean);
  const client = new Client(profile, { timeoutMs: config.timeoutMs, applyBatch: config.applyBatch });
  const cache = new CatalogueCache(client, profile, {
    cacheDir: path.join(env.XDG_CACHE_HOME || path.join(homedir, '.cache'), 'chthonios-context-agents'),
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
