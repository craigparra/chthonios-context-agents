import fs from 'node:fs';
import path from 'node:path';
import jsonc from 'jsonc-parser';
import { configFile, getProfile, loadConfig } from '../mcp/config.js';
import { editJsonc } from './edit.js';

export const DEFAULT_BASE = 'http://localhost:8080/iac';

// The MCP server's profile config, found as the server finds it ($CHTHONIOS_MCP_CONFIG, else
// ~/.config/chthonios-mcp/config.json): src/mcp/config.js configFile.
export const profileConfigPath = (env, processEnv = process.env) => configFile({ env: processEnv, homedir: env.home }).file;

// Resolve just the URL. Trust doesn't require credentials, and only the literal config goes to disk.
async function chooseKit(name, baseUrl, env, prompts, out) {
  let resolved;
  try {
    resolved = getProfile({ profiles: { [name]: { baseUrl } }, env }, name);
  } catch {
    out(`could not resolve the base URL for profile "${name}", skipping kit setup\n`);
    return null;
  }
  if (resolved.kit === 'full') return undefined; // Local default.
  const host = URL.canParse(resolved.baseUrl) ? new URL(resolved.baseUrl).host : undefined;
  return prompts.kit(name, host);
}

// JSON.parse selects the last duplicate property, but editJsonc edits the first.
function duplicateProfilePath(text, name) {
  let node = jsonc.parseTree(text);
  for (const key of ['profiles', name]) {
    if (node?.type !== 'object') return false;
    const matches = node.children.filter((p) => p.children[0].value === key);
    if (matches.length > 1) return true;
    node = matches[0]?.children[1];
  }
  return false;
}

export async function ensureProfileConfig({ env, processEnv = process.env, profile, interactive, prompts, out }) {
  const file = profileConfigPath(env, processEnv);
  if (fs.existsSync(file)) {
    if (!interactive) return;
    let before, config;
    try {
      before = fs.readFileSync(file, 'utf8');
      config = loadConfig({ env: processEnv, homedir: env.home, argv: [] });
    } catch {
      // JSON parse errors can quote nearby header values.
      out(`could not load ${file}, skipping kit setup\n`);
      return;
    }
    const name = profile ?? config.profile;
    if (duplicateProfilePath(before, name)) {
      out(`duplicate profile keys in ${file}, skipping kit setup\n`);
      return;
    }
    if (!Object.hasOwn(config.profiles, name)) return;
    const entry = config.profiles[name];
    if (!entry || entry.kit !== undefined) return;
    const kit = await chooseKit(name, entry.baseUrl, processEnv, prompts, out);
    if (!kit) return;
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== before) {
      out(`${file} changed during setup, kit choice not saved\n`);
      return;
    }
    editJsonc(file, ['profiles', name, 'kit'], kit);
    out(`wrote ${file}\n`);
    return;
  }
  if (!interactive) {
    out(`hint: no MCP profile config at ${file}; the MCP server uses ${DEFAULT_BASE} (run install interactively to create one)\n`);
    return;
  }
  const name = profile ?? processEnv.CHTHONIOS_PROFILE ?? 'local';
  if (!(await prompts.confirm(`Create ${file} with a "${name}" profile?`))) return;
  const url = await prompts.text({ message: 'chthonios base URL', defaultValue: DEFAULT_BASE });
  if (url === null) return;
  const baseUrl = url.trim() || DEFAULT_BASE;
  const kit = await chooseKit(name, baseUrl, processEnv, prompts, out);
  if (kit === null) return;
  const config = { profile: name, profiles: { [name]: { baseUrl, headers: {}, kit } } };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // wx: never overwrite a file that appeared in the meantime.
  try {
    fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  } catch (err) {
    if (err.code === 'EEXIST') return;
    throw err;
  }
  out(`wrote ${file}\n`);
}
