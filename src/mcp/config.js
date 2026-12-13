import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_REFERENCE_NAMESPACES = [
  'context', 'rdfs', 'rdf', 'dcam', 'dc', 'dcterms', 'dcmitype', 'xsd', 'owl', 'skos', 'skosxl',
  'foaf', 'vann', 'prov', 'time', 'vcard', 'org', 'dcat', 'rfc', 'bcp14', 'bibo', 'eval', 'oslc', 'oslc-rm', 'oslc-qm',
  'oslc-cm', 'oslc-config', 'sdlc', 'eai', 'togaf', 'babok', 'pmbok', 'kit',
];

export const KIT_SETTINGS = ['full', 'text', 'off'];

// Scripts from a server run on this machine, so only a server on this machine is trusted that far by default.
// The URL is parsed: a host that merely starts with "localhost" is not local.
export function defaultKit(baseUrl) {
  let host;
  try {
    host = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return 'text';
  }
  return ['localhost', '127.0.0.1', '[::1]'].includes(host) ? 'full' : 'text';
}

function checkKit(name, kit) {
  if (kit !== undefined && !KIT_SETTINGS.includes(kit)) {
    throw new Error(`profile "${name}" has kit ${JSON.stringify(kit)}: use one of ${KIT_SETTINGS.join(', ')}`);
  }
}

const DEFAULT_BASE_URL = 'http://localhost:8080/iac';

function argValue(argv, flag) {
  const i = argv.indexOf(flag);
  if (i >= 0 && i + 1 < argv.length) return argv[i + 1];
  const prefix = `${flag}=`;
  const eq = argv.find((a) => a.startsWith(prefix));
  return eq ? eq.slice(prefix.length) : undefined;
}

function expandHome(p, home) {
  if (p === '~') return home;
  if (p.startsWith('~/')) return path.join(home, p.slice(2));
  return p;
}

function readJson(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return undefined;
    throw new Error(`cannot read config ${file}: ${e.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`config ${file} is not valid JSON: ${e.message}`);
  }
}

// The profile config file: --config, then $CHTHONIOS_MCP_CONFIG, then configPath, then
// ~/.config/chthonios-mcp/config.json. `explicit` is the first two, which must exist. The installer uses it too.
export function configFile({ configPath, env = process.env, argv = [], homedir = os.homedir() } = {}) {
  const explicit = argValue(argv, '--config') ?? env.CHTHONIOS_MCP_CONFIG;
  return { file: explicit ?? configPath ?? path.join(homedir, '.config', 'chthonios-mcp', 'config.json'), explicit };
}

export function loadConfig({ configPath, env = process.env, argv = process.argv.slice(2), homedir = os.homedir() } = {}) {
  const { file, explicit } = configFile({ configPath, env, argv, homedir });
  const raw = readJson(file);
  if (raw === undefined && explicit) throw new Error(`config file not found: ${explicit}`);
  const data = raw ?? {};
  const profiles = data.profiles && Object.keys(data.profiles).length
    ? data.profiles
    : { default: {} }; // Leave the URL absent until resolution so a fallback never conveys trust.
  // what the CLI picks with no flag or variable
  const defaultProfile = data.profile ?? Object.keys(profiles)[0];
  const profile = argValue(argv, '--profile') ?? env.CHTHONIOS_PROFILE ?? defaultProfile;
  return {
    profile,
    defaultProfile,
    personalConfig: file === path.join(homedir, '.config', 'chthonios-mcp', 'config.json'),
    profiles,
    cacheDir: expandHome(data.cacheDir ?? '~/.cache/chthonios-mcp', homedir),
    timeoutMs: data.timeoutMs ?? 120000,
    applyBatch: data.applyBatch ?? 150,
    cacheTtlHours: data.cacheTtlHours ?? 168,
    env,
  };
}

function interpolate(value, env, where) {
  return String(value).replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name) => {
    if (env[name] === undefined) throw new Error(`environment variable ${name} is not set (used in ${where})`);
    return env[name];
  });
}

export function getProfile(config, name) {
  const key = name ?? config.profile;
  const p = Object.hasOwn(config.profiles, key) && config.profiles[key];
  if (!p) throw new Error(`unknown profile "${key}"; known profiles: ${Object.keys(config.profiles).join(', ')}`);
  const env = config.env ?? process.env;
  const headers = {};
  for (const [k, v] of Object.entries(p.headers ?? {})) headers[k] = interpolate(v, env, `profile ${key} header ${k}`);
  checkKit(key, p.kit);
  const baseUrl = interpolate(p.baseUrl ?? DEFAULT_BASE_URL, env, `profile ${key} baseUrl`).replace(/\/+$/, '');
  return {
    name: key,
    baseUrl,
    fallbackBase: typeof p.baseUrl !== 'string',
    headers,
    kit: p.kit ?? defaultKit(baseUrl),
    // A project or an environment expansion must not opt a server into running unprotected code.
    allowUnprotectedHooks: config.personalConfig === true && p.allowUnprotectedHooks === true
      && typeof p.baseUrl === 'string' && !p.baseUrl.includes('${'),
    referenceNamespaces: p.referenceNamespaces ?? [...DEFAULT_REFERENCE_NAMESPACES],
  };
}

export function redact(profile) {
  return {
    name: profile.name,
    baseUrl: profile.baseUrl,
    headerNames: Object.keys(profile.headers ?? {}),
    referenceNamespaces: profile.referenceNamespaces,
    kit: profile.kit,
  };
}
