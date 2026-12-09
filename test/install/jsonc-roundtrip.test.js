import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'jsonc-parser';
import { planInstall, planUninstall, apply, manifestFrom, validateManifest } from '../../src/install/engine.js';
import { claude } from '../../src/install/adapters/claude.js';
import { opencode } from '../../src/install/adapters/opencode.js';

// Install, then uninstall, through the real adapter paths, for every shape of config file we know of.
// Install may only insert one contiguous run of text (holding our key); every other byte stays.
// Uninstall must give back the original bytes, also when the install created the parent objects.

const KEY = 'chthonios-context';

function makeEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chth-ctx-roundtrip-'));
  const home = path.join(root, 'home');
  const cwd = path.join(root, 'project');
  fs.mkdirSync(home);
  fs.mkdirSync(cwd);
  return { home, cwd, xdgConfig: path.join(home, '.config'), codexHome: path.join(home, '.codex') };
}

// The text install added, if `after` is `before` with one contiguous run inserted; else null.
function inserted(before, after) {
  let p = 0;
  while (p < before.length && before[p] === after[p]) p++;
  const tail = before.length - p;
  if (after.slice(after.length - tail) !== before.slice(p)) return null;
  return after.slice(p, after.length - tail);
}

// Each shape, written for the parent object `outer` (mcpServers, or mcp with servers inside for OpenCode).
const crlf = (s) => s.replaceAll('\n', '\r\n');
function shapes(outer) {
  const other = '"other": { "command": "x" }';
  const nest = (s) => (outer === 'mcp' ? `{ "servers": ${s} }` : s);
  return {
    'two spaces': `{\n  "theme": "dark",\n  "${outer}": ${outer === 'mcp' ? '{\n    "servers": {\n      ' + other + '\n    }\n  }' : '{\n    ' + other + '\n  }'}\n}\n`,
    'four spaces': `{\n    "${outer}": ${outer === 'mcp' ? '{\n        "servers": {\n            "other": {\n                "command": "x"\n            }\n        }\n    }' : '{\n        "other": {\n            "command": "x"\n        }\n    }'}\n}\n`,
    tabs: `{\n\t"${outer}": ${outer === 'mcp' ? '{\n\t\t"servers": {\n\t\t\t' + other + '\n\t\t}\n\t}' : '{\n\t\t' + other + '\n\t}'}\n}\n`,
    'no final newline': `{\n  "${outer}": ${nest(`{\n    ${other}\n  }`)}\n}`,
    crlf: crlf(`{\n  "theme": "dark",\n  "${outer}": ${nest(`{\n    ${other}\n  }`)}\n}\n`),
    'crlf, empty object': crlf(`{\n  "${outer}": {}\n}\n`),
    'empty file object': '{}',
    'empty file object with newline': '{}\n',
    'empty parent': `{"${outer}": {}}`,
    'empty parent, multi-line file': `{\n  "theme": "dark",\n  "${outer}": {}\n}\n`,
    minified: outer === 'mcp' ? '{"mcp":{"servers":{"other":{"command":"x"}}}}' : '{"mcpServers":{"other":{"command":"x"}}}',
    inline: `{ "${outer}": ${nest(`{ ${other} }`)} }`,
    'inline object in a multi-line file': `{\n  "theme": "dark",\n  "${outer}": ${nest(`{ ${other} }`)}\n}\n`,
    'no parent': '{\n  "theme": "dark"\n}\n',
    'no parent, minified': '{"theme":"dark"}',
    comments: `{\n  // mine\n  "${outer}": ${nest(`{\n    /* a */ ${other} // b\n  }`)} /* c */\n}\n`,
    'trailing commas': `{\n  "${outer}": ${nest(`{\n    ${other},\n  }`)},\n  "theme": "dark",\n}\n`,
    'trailing commas, minified': `{"${outer}":${nest(`{"other":{"command":"x"},}`)},}`,
    'comment as the only content of the parent': `{\n  "${outer}": ${nest('{\n    // none yet\n  }')}\n}\n`,
  };
}

async function roundTrip({ harness, adapter, file, env, original, name }) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, original);
  const adapters = { [harness]: adapter };
  const { actions } = await planInstall({ harnesses: [harness], scope: 'project', env, version: '0.1.0', manifest: null, adapters });
  await apply(actions.filter((a) => a.entry?.type === 'mcp-entry'));
  const after = fs.readFileSync(file, 'utf8');
  const errors = [];
  const tree = parse(after, errors, { allowTrailingComma: true });
  assert.deepEqual(errors, [], `${name}: install made invalid JSON:\n${after}`);
  const servers = harness === 'claude' ? tree.mcpServers : tree.mcp.servers;
  assert.ok(servers[KEY], `${name}: our key is there`);
  const added = inserted(original, after);
  assert.notEqual(added, null, `${name}: install changed bytes outside our key:\n--- before\n${original}\n--- after\n${after}`);
  assert.ok(added.includes(KEY), `${name}: the inserted text holds our key: ${JSON.stringify(added)}`);
  if (original.includes('\r\n')) assert.ok(!/(^|[^\r])\n/.test(after), `${name}: only CRLF line ends:\n${JSON.stringify(after)}`);
  if (!original.includes('\n')) assert.ok(!after.includes('\n'), `${name}: a single-line file stays on one line: ${after}`);
  const manifest = manifestFrom({ version: '0.1.0', scope: 'project', harnesses: [harness], actions: actions.filter((a) => a.entry?.type === 'mcp-entry') });
  validateManifest(manifest, env);
  const un = await planUninstall({ manifest, env, adapters, yes: true });
  await apply(un.actions);
  assert.equal(fs.readFileSync(file, 'utf8'), original, `${name}: install then uninstall is byte-identical`);
  assert.ok(!fs.existsSync(file + '.chth-ctx.bak'));
}

test('.mcp.json: install inserts only our key, uninstall restores the original bytes, for every shape', async () => {
  for (const [name, original] of Object.entries(shapes('mcpServers'))) {
    const env = makeEnv();
    await roundTrip({ harness: 'claude', adapter: claude, file: path.join(env.cwd, '.mcp.json'), env, original, name });
  }
});

test('opencode.json and opencode.jsonc: the same, through the OpenCode adapter', async () => {
  for (const base of ['opencode.json', 'opencode.jsonc']) {
    for (const [name, original] of Object.entries(shapes('mcp'))) {
      const env = makeEnv();
      await roundTrip({ harness: 'opencode', adapter: opencode, file: path.join(env.cwd, base), env, original, name: `${base}, ${name}` });
    }
  }
});

test('an inserted entry follows the file: compact on one line, indented with its unit elsewhere', async () => {
  const env = makeEnv();
  const file = path.join(env.cwd, '.mcp.json');
  await roundTrip({ harness: 'claude', adapter: claude, file, env, original: '{"mcpServers":{"other":{"command":"x"}}}', name: 'minified' });
  fs.writeFileSync(file, '{"mcpServers":{"other":{"command":"x"}}}');
  const adapters = { claude };
  const { actions } = await planInstall({ harnesses: ['claude'], scope: 'project', env, version: '0.1.0', manifest: null, adapters });
  await apply(actions.filter((a) => a.entry?.type === 'mcp-entry'));
  assert.equal(fs.readFileSync(file, 'utf8'),
    `{"mcpServers":{"other":{"command":"x"},"${KEY}":{"command":"npx","args":["-y","@chthonios/context-agents@0.1.0","mcp"]}}}`);
  fs.writeFileSync(file, '{\n\t"mcpServers": {\n\t\t"other": {}\n\t}\n}\n');
  const again = await planInstall({ harnesses: ['claude'], scope: 'project', env, version: '0.1.0', manifest: null, adapters });
  await apply(again.actions.filter((a) => a.entry?.type === 'mcp-entry'));
  assert.equal(fs.readFileSync(file, 'utf8'),
    `{\n\t"mcpServers": {\n\t\t"other": {},\n\t\t"${KEY}": {\n\t\t\t"command": "npx",\n\t\t\t"args": [\n\t\t\t\t"-y",\n\t\t\t\t"@chthonios/context-agents@0.1.0",\n\t\t\t\t"mcp"\n\t\t\t]\n\t\t}\n\t}\n}\n`);
});

test('an empty object in a multi-line file gets an indented entry; commas at line ends say nothing about inline spacing', async () => {
  const env = makeEnv();
  const file = path.join(env.cwd, 'opencode.json');
  fs.writeFileSync(file, '{\n  "theme": "dark",\n  "mcp": {}\n}\n');
  const { actions } = await planInstall({ harnesses: ['opencode'], scope: 'project', env, version: '0.1.0', manifest: null, adapters: { opencode } });
  await apply(actions.filter((a) => a.entry?.type === 'mcp-entry'));
  assert.equal(fs.readFileSync(file, 'utf8'), `{\n  "theme": "dark",\n  "mcp": {\n    "servers": {\n      "${KEY}": {\n        "type": "local",\n        "command": [\n          "npx",\n          "-y",\n          "@chthonios/context-agents@0.1.0",\n          "mcp"\n        ]\n      }\n    }\n  }\n}\n`);
  const mcp = path.join(env.cwd, '.mcp.json');
  fs.writeFileSync(mcp, '{\n  "a": 1,\n  "mcpServers": { "other": { "command": "x", "args": [] } }\n}\n');
  const c = await planInstall({ harnesses: ['claude'], scope: 'project', env, version: '0.1.0', manifest: null, adapters: { claude } });
  await apply(c.actions.filter((a) => a.entry?.type === 'mcp-entry'));
  assert.equal(fs.readFileSync(mcp, 'utf8'), `{\n  "a": 1,\n  "mcpServers": { "other": { "command": "x", "args": [] }, "${KEY}": {"command": "npx", "args": ["-y", "@chthonios/context-agents@0.1.0", "mcp"]} }\n}\n`);
});
