import fs from 'node:fs';
import path from 'node:path';
import { configFile } from '../mcp/config.js';

export const DEFAULT_BASE = 'http://localhost:8080/iac';

// The MCP server's profile config, found as the server finds it ($CHTHONIOS_MCP_CONFIG, else
// ~/.config/chthonios-mcp/config.json): src/mcp/config.js configFile.
export const profileConfigPath = (env, processEnv = process.env) => configFile({ env: processEnv, homedir: env.home }).file;

// Offers to create the profile config when it is missing. Never overwrites one; creates it only
// when the user agrees. Non-interactive (or --yes): prints a one-line hint instead.
export async function ensureProfileConfig({ env, processEnv = process.env, interactive, prompts, out }) {
  const file = profileConfigPath(env, processEnv);
  if (fs.existsSync(file)) return;
  if (!interactive) {
    out(`hint: no MCP profile config at ${file}; the MCP server uses ${DEFAULT_BASE} (run install interactively to create one)\n`);
    return;
  }
  if (!(await prompts.confirm(`Create ${file} with a "local" profile?`))) return;
  const url = await prompts.text({ message: 'chthonios base URL', defaultValue: DEFAULT_BASE });
  if (url === null) return;
  const config = { profile: 'local', profiles: { local: { baseUrl: url.trim() || DEFAULT_BASE, headers: {} } } };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // wx: never overwrite a file that appeared in the meantime.
  try {
    fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, { flag: 'wx' });
  } catch (err) {
    if (err.code === 'EEXIST') return;
    throw err;
  }
  out(`wrote ${file}\n`);
}
