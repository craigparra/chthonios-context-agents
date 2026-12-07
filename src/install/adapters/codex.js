import fs from 'node:fs';
import path from 'node:path';
import { parse as parseToml } from 'smol-toml';
import { editTomlBlock, removeTomlBlock } from '../edit.js';
import { editFileAction, KEY } from '../engine.js';
import { mcpConfigFiles, mcpOwnKeys, fromRoot, scopeRoot } from '../paths.js';

export const TRUST_NOTE = 'Codex loads .codex/config.toml only for trusted projects: trust this project in Codex.';

const tomlString = (s) => JSON.stringify(s); // JSON strings are valid TOML basic strings

function bodyFor(server) {
  return [
    `[mcp_servers.${KEY}]`,
    `command = ${tomlString(server.command)}`,
    `args = [${server.args.map(tomlString).join(', ')}]`,
  ].join('\n');
}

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

const readText = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

// What a file holds: our block (found by its markers, so without parsing), the other mcp_servers
// tables, and why the file could not be parsed, if so.
function servers(file) {
  const text = readText(file);
  if (text === null) return { ours: false, others: {}, hasKey: false };
  const { text: outside, found, unclosed } = removeTomlBlock(text, KEY);
  let others = {};
  let error = unclosed ? `has "# >>> ${KEY}" without its closing "# <<< ${KEY}"` : null;
  try {
    others = parseToml(outside).mcp_servers ?? {};
  } catch (err) {
    error ??= err.message.split('\n')[0];
  }
  return { ours: found, others, hasKey: found || unclosed || KEY in others, error };
}

export const codex = {
  id: 'codex',
  detect: (env) => onPath('codex') || fs.existsSync(env.codexHome),
  mcpActions(scope, env, server, entry) {
    const root = scopeRoot(scope, env);
    const [rel] = mcpConfigFiles('codex', scope, env);
    const file = fromRoot(root, rel);
    const action = editFileAction({
      describe: `${server ? 'add' : 'remove'} ${KEY} ${server ? 'to' : 'from'} ${rel}`,
      file,
      root,
      ownKeys: mcpOwnKeys('codex'),
      cleanup: server ? undefined : entry?.created,
      // The file goes only if we made it and nothing but our block is in it.
      decide: (text, created) => ({ removeObjects: [], deleteFile: !!created.file && removeTomlBlock(text, KEY).text.trim() === '' }),
      edit: () => editTomlBlock(file, KEY, server ? bodyFor(server) : undefined),
      entry: server ? { type: 'mcp-entry', harness: 'codex', file: rel, key: KEY } : undefined,
      target: `${rel}#${KEY}`,
      exists: () => servers(file).hasKey,
    });
    if (scope === 'project') action.note = TRUST_NOTE;
    return [action];
  },
  inspect(scope, env) {
    const root = scopeRoot(scope, env);
    const [rel] = mcpConfigFiles('codex', scope, env);
    const { ours, others, error } = servers(fromRoot(root, rel));
    return {
      ours: ours ? [{ type: 'mcp-entry', harness: 'codex', file: rel, key: KEY }] : [],
      foreign: [...Object.keys(others), ...(error ? [`${rel}: not valid TOML (${error})`] : [])],
    };
  },
};
