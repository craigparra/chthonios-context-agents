import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { editJsonc } from '../edit.js';
import { editFileAction, KEY } from '../engine.js';
import { mcpJsonPath, mcpConfigFiles, mcpOwnKeys, mcpViaCli } from '../paths.js';

const jsonPath = mcpJsonPath('claude');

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

const quote = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);

// The claude CLI runs with the installer's own home, never a different one.
const childEnv = (env) => ({ ...process.env, HOME: env.home });

function runClaude(env, args) {
  return new Promise((resolve, reject) => {
    const child = spawn('claude', args, { cwd: env.home, env: childEnv(env), stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.stdout.on('data', () => {});
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`claude ${args.join(' ')} exited ${code}${err.trim() ? `: ${err.trim()}` : ''}`))));
  });
}

function cliHas(env) {
  if (!onPath('claude')) return false;
  const r = spawnSync('claude', ['mcp', 'get', KEY], { cwd: env.home, env: childEnv(env), stdio: 'ignore' });
  return r.status === 0;
}

function globalActions(env, server) {
  const args = server
    ? ['mcp', 'add', '--scope', 'user', KEY, '--', server.command, ...server.args]
    : ['mcp', 'remove', '--scope', 'user', KEY];
  const cmd = `claude ${args.map(quote).join(' ')}`;
  const entry = server ? { type: 'mcp-entry', harness: 'claude', via: 'cli', key: KEY } : undefined;
  if (!onPath('claude')) {
    return [{
      kind: 'skip',
      describe: `claude CLI not found; run this yourself: ${cmd}`,
      do: async () => () => {},
    }];
  }
  return [{
    kind: 'run',
    describe: cmd,
    entry,
    target: `claude mcp ${KEY}`,
    exists: () => cliHas(env),
    async do() {
      await runClaude(env, args);
      return server ? () => runClaude(env, ['mcp', 'remove', '--scope', 'user', KEY]).catch(() => {}) : () => {};
    },
  }];
}

function projectActions(env, server, entry) {
  const file = path.join(env.cwd, '.mcp.json');
  const [rel] = mcpConfigFiles('claude', 'project', env);
  return [editFileAction({
    describe: `${server ? 'add' : 'remove'} ${KEY} ${server ? 'to' : 'from'} ${rel}`,
    file,
    root: env.cwd,
    jsonPath,
    ownKeys: mcpOwnKeys('claude'),
    cleanup: server ? undefined : entry?.created,
    edit: () => editJsonc(file, jsonPath, server ? { command: server.command, args: server.args } : undefined),
    entry: server ? { type: 'mcp-entry', harness: 'claude', file: rel, key: KEY } : undefined,
    target: `${rel}#${KEY}`,
    exists: () => {
      try {
        return KEY in (JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers ?? {});
      } catch {
        return false;
      }
    },
  })];
}

export const claude = {
  id: 'claude',
  detect: (env) => onPath('claude') || fs.existsSync(path.join(env.home, '.claude')),
  mcpActions(scope, env, server, entry) {
    return mcpViaCli('claude', scope) ? globalActions(env, server) : projectActions(env, server, entry);
  },
  inspect(scope, env) {
    if (mcpViaCli('claude', scope)) {
      return { ours: cliHas(env) ? [{ type: 'mcp-entry', harness: 'claude', via: 'cli', key: KEY }] : [], foreign: [] };
    }
    const [rel] = mcpConfigFiles('claude', 'project', env);
    let servers = {};
    try {
      servers = JSON.parse(fs.readFileSync(path.join(env.cwd, rel), 'utf8')).mcpServers ?? {};
    } catch { /* missing or not plain JSON */ }
    return {
      ours: KEY in servers ? [{ type: 'mcp-entry', harness: 'claude', file: rel, key: KEY }] : [],
      foreign: Object.keys(servers).filter((k) => k !== KEY),
    };
  },
};
