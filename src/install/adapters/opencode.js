import fs from 'node:fs';
import path from 'node:path';
import { parse as parseJsonc } from 'jsonc-parser';
import { editJsonc } from '../edit.js';
import { editFileAction, KEY } from '../engine.js';
import { mcpConfigFiles, mcpJsonPath, mcpOwnKeys, fromRoot, scopeRoot } from '../paths.js';

export const OPENCODE_MCP_PATH = ['mcp', 'servers'];
export const SCHEMA = 'https://opencode.ai/config.json';

const jsonPath = mcpJsonPath('opencode');

function onPath(cmd, pathVar = process.env.PATH ?? '') {
  return pathVar.split(path.delimiter).filter(Boolean).some((d) => {
    try {
      fs.accessSync(path.join(d, cmd), fs.constants.X_OK);
      return fs.statSync(path.join(d, cmd)).isFile();
    } catch {
      return false;
    }
  });
}

// The candidates are in lookup order; the first that exists wins, else the .json at the project root
// (or in the OpenCode config folder) is created, chosen by name so the list's order cannot change it.
function pickFile(scope, env) {
  const files = mcpConfigFiles('opencode', scope, env);
  const root = scopeRoot(scope, env);
  const found = files.find((f) => fs.existsSync(fromRoot(root, f)));
  if (found) return found;
  return files.find((f) => path.basename(f) === 'opencode.json' && (scope === 'project' ? !f.includes('/') : true));
}

const servers = (file) => {
  try {
    return parseJsonc(fs.readFileSync(file, 'utf8'), [], { allowTrailingComma: true })?.mcp?.servers ?? {};
  } catch {
    return {};
  }
};

export const opencode = {
  id: 'opencode',
  detect: (env) => onPath('opencode') || fs.existsSync(path.join(env.xdgConfig, 'opencode')),
  mcpActions(scope, env, server, entry) {
    const root = scopeRoot(scope, env);
    const rel = (!server && entry?.file) || pickFile(scope, env);
    const file = fromRoot(root, rel);
    return [editFileAction({
      describe: `${server ? 'add' : 'remove'} ${KEY} ${server ? 'to' : 'from'} ${rel}`,
      file,
      root,
      jsonPath,
      ownKeys: mcpOwnKeys('opencode'),
      cleanup: server ? undefined : entry?.created,
      edit: () => {
        if (server && !fs.existsSync(file)) editJsonc(file, ['$schema'], SCHEMA);
        return editJsonc(file, OPENCODE_MCP_PATH.concat(KEY), server ? { type: 'local', command: [server.command, ...server.args] } : undefined);
      },
      entry: server ? { type: 'mcp-entry', harness: 'opencode', file: rel, key: KEY } : undefined,
      target: `${rel}#${KEY}`,
      exists: () => KEY in servers(file),
    })];
  },
  inspect(scope, env) {
    const root = scopeRoot(scope, env);
    const ours = [];
    const foreign = [];
    for (const rel of mcpConfigFiles('opencode', scope, env)) {
      const s = servers(fromRoot(root, rel));
      if (KEY in s) ours.push({ type: 'mcp-entry', harness: 'opencode', file: rel, key: KEY });
      foreign.push(...Object.keys(s).filter((k) => k !== KEY));
    }
    return { ours, foreign };
  },
};
