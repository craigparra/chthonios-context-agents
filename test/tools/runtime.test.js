import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openTarget, parseToolArgs } from '../../src/tools/runtime.js';

function home(config) {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'chrt-'));
  if (config) {
    fs.mkdirSync(path.join(h, '.config', 'chthonios-mcp'), { recursive: true });
    fs.writeFileSync(path.join(h, '.config', 'chthonios-mcp', 'config.json'), JSON.stringify(config));
  }
  return h;
}
const cfg = { profile: 'a', profiles: { a: { baseUrl: 'http://a.test/iac/', headers: { 'X-K': 'secret' }, referenceNamespaces: ['foaf'] } } };

test('base precedence: --base, CHTHONIOS_BASE, profile baseUrl, default', () => {
  const homedir = home(cfg);
  assert.equal(openTarget({ base: 'http://flag/iac', env: { CHTHONIOS_BASE: 'http://env/iac' }, homedir }).profile.baseUrl, 'http://flag/iac');
  assert.equal(openTarget({ env: { CHTHONIOS_BASE: 'http://env/iac' }, homedir }).profile.baseUrl, 'http://env/iac');
  assert.equal(openTarget({ env: {}, homedir }).profile.baseUrl, 'http://a.test/iac');
  assert.equal(openTarget({ env: {}, homedir: home() }).profile.baseUrl, 'http://localhost:8080/iac');
});

test('profile headers kept when --base overrides', () => {
  const t = openTarget({ base: 'http://flag/iac/', env: {}, homedir: home(cfg) });
  assert.equal(t.profile.baseUrl, 'http://flag/iac');
  assert.deepEqual(t.profile.headers, { 'X-K': 'secret' });
  assert.deepEqual(t.profile.referenceNamespaces, ['foaf']);
  assert.equal(t.client.profile, t.profile);
  assert.equal(t.cache.profile, t.profile);
});

test('profile selection: --profile, then CHTHONIOS_PROFILE; env overrides namespaces and ttl; cache dir is the MCP one', () => {
  const two = { profile: 'a', profiles: { ...cfg.profiles, b: { baseUrl: 'http://b.test/iac' } }, cacheTtlHours: 5 };
  const homedir = home(two);
  assert.equal(openTarget({ profile: 'b', env: { CHTHONIOS_PROFILE: 'a' }, homedir }).profile.name, 'b');
  assert.equal(openTarget({ env: { CHTHONIOS_PROFILE: 'b' }, homedir }).profile.name, 'b');
  const t = openTarget({ env: { CHTHONIOS_REFERENCE_NAMESPACES: 'x, y', CHTHONIOS_CACHE_TTL_HOURS: '2' }, homedir });
  assert.deepEqual(t.profile.referenceNamespaces, ['x', 'y']);
  assert.equal(t.cache.ttlMs, 2 * 3600 * 1000);
  assert.equal(openTarget({ env: {}, homedir }).cache.ttlMs, 5 * 3600 * 1000);
  const h2 = home();
  assert.equal(openTarget({ env: {}, homedir: h2 }).cache.cacheDir, path.join(h2, '.cache', 'chthonios-mcp'));
  assert.equal(openTarget({ env: {}, homedir: home({ ...cfg, cacheDir: '/custom/dir' }) }).cache.cacheDir, '/custom/dir');
});

test('parseToolArgs adds --base, --profile and --refresh', () => {
  const r = parseToolArgs(['--base', 'http://x/iac', '--profile=p', '--refresh', '--ns', 'n', 'pos'],
    { options: { ns: { type: 'string' } }, allowPositionals: true });
  assert.equal(r.values.base, 'http://x/iac');
  assert.equal(r.values.profile, 'p');
  assert.equal(r.values.refresh, true);
  assert.equal(r.values.ns, 'n');
  assert.deepEqual(r.positionals, ['pos']);
});
