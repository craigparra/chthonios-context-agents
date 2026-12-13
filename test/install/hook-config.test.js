import test from 'node:test';
import assert from 'node:assert/strict';
import jsonc from 'jsonc-parser';
import { hookAssets, editHookGroups } from '../../src/install/hook-config.js';
import { EVENTS } from '../../src/kit/version.js';

const env = { home: '/home/me', cwd: '/app', xdgConfig: '/custom/config', codexHome: '/custom/codex' };
const options = { version: '0.1.9' };
const [, old] = hookAssets('claude', 'project', env, options);
const [, next] = hookAssets('claude', 'project', env, { version: '0.2.0', profile: 'primary' });

test('five command groups or a distinct plugin, in the selected config directory', () => {
  for (const [harness, scope, dir, name] of [
    ['codex', 'global', '/custom/codex', 'hooks.json'], ['codex', 'project', '.codex', 'hooks.json'],
    ['claude', 'global', '.claude', 'settings.json'], ['claude', 'project', '.claude', 'settings.json'],
    ['opencode', 'global', '/custom/config/opencode', 'plugins/chth-ctx.js'],
    ['opencode', 'project', '.opencode', 'plugins/chth-ctx.js'],
  ]) {
    const [script, registration] = hookAssets(harness, scope, env, options);
    assert.equal(script.file, dir + '/hooks/chth-ctx.cjs');
    assert.equal(registration.file, dir + '/' + name);
    if (harness === 'opencode') {
      assert.equal(registration.content.includes('chthonios.context.kit.global'), scope === 'global');
    } else {
      assert.deepEqual(Object.keys(registration.groups), EVENTS);
      for (const group of Object.values(registration.groups)) assert.equal(group.hooks.length, 1);
    }
  }
  for (const settings of [{ version: 'x;false' }, { ...options, profile: '$(false)' }]) {
    assert.throws(() => hookAssets('codex', 'project', env, settings));
  }
});

test('install, no-op, change and removal round-trip existing settings and comments', () => {
  const foreign = '{"hooks":[{"type":"command","command":"other"}]}';
  for (const text of [null, '{}', '{"hooks":{}}', '{"hooks":{"Stop":[]}}',
    `{\r\n  // test\r\n  "hooks": {"Stop":[${foreign}, /*after*/], "SessionStart": [/*before*/]},\r\n  "m":1,\r\n}\r\n`]) {
    const installed = editHookGroups(text, null, old);
    const hooks = jsonc.parse(installed.text).hooks;
    if (text?.includes('other')) assert.equal(JSON.stringify(hooks.Stop[0]), foreign);
    for (const event of EVENTS) assert.deepEqual(hooks[event].at(-1), old.groups[event]);
    assert.deepEqual(editHookGroups(installed.text, installed, old), installed);
    const updated = editHookGroups(installed.text, installed, next);
    assert.deepEqual(jsonc.parse(updated.text).hooks.Stop.at(-1), next.groups.Stop);
    assert.equal(editHookGroups(updated.text, updated, null).text, text);
  }
});

test('preserves later additions, user comments and foreign order when removing managed groups', () => {
  const owned = editHookGroups(null, null, old);
  const text = owned.text.replace('"Stop":', '/*keep*/ "Stop":').replace(/"Stop":\s*\[/, '$&{"hooks":[]},');
  const removed = editHookGroups(text, owned, null);
  assert.match(removed.text, /\/\*keep\*\//);
  assert.deepEqual(jsonc.parse(removed.text), { hooks: { Stop: [{ hooks: [] }] } });
});

test('rejects ambiguous ownership, invalid structure, duplicate keys and edited commands', () => {
  const group = JSON.stringify(old.groups.Stop);
  for (const text of ['{', '[]', '{"hooks":{},"hooks":{}}', '{"hooks":{"Stop":{} }}',
    '{"hooks":{"Stop":[],"Stop":[]}}', '{"hooks":{"Stop":[{"hooks":[],"hooks":[]}]}}',
    `{"hooks":{"Stop":[${group},${group}]}}`, `{"hooks":{"Stop":[${group.replace('0.1.9', '0.1.8')}]}}`]) {
    assert.throws(() => editHookGroups(text, old, next));
  }
  assert.throws(() => editHookGroups(editHookGroups(null, null, old).text, null, old));
});

for (const [key, replacement, hooks] of [
  ['Stop', '"Stop": /* keep */', { Stop: [] }],
  ['hooks', '"hooks" /* keep */ :', {}],
]) {
  test(`removal keeps an empty ${key} when its property contains a user comment`, () => {
    const owned = editHookGroups(null, null, old);
    const edited = owned.text.replace(`"${key}":`, replacement);
    const { text } = editHookGroups(edited, owned, null);
    assert.match(text, /\/\* keep \*\//);
    assert.deepEqual(jsonc.parse(text), { hooks });
  });
}
