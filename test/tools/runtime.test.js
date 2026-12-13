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
  const warn = () => {};
  assert.equal(openTarget({ base: 'http://flag/iac', env: { CHTHONIOS_BASE: 'http://env/iac' }, homedir, warn }).profile.baseUrl, 'http://flag/iac');
  assert.equal(openTarget({ env: { CHTHONIOS_BASE: 'http://env/iac' }, homedir, warn }).profile.baseUrl, 'http://env/iac');
  assert.equal(openTarget({ env: {}, homedir }).profile.baseUrl, 'http://a.test/iac');
  assert.equal(openTarget({ env: {}, homedir: home() }).profile.baseUrl, 'http://localhost:8080/iac');
});

test('reference namespaces kept when --base overrides; the client and cache share the profile', () => {
  const t = openTarget({ base: 'http://flag/iac/', env: {}, homedir: home(cfg), warn: () => {} });
  assert.equal(t.profile.baseUrl, 'http://flag/iac');
  assert.deepEqual(t.profile.referenceNamespaces, ['foaf']);
  assert.equal(t.client.profile, t.profile);
  assert.equal(t.cache.profile, t.profile);
});

// Credentials go only to the profile's own server.
const tokenCfg = { profile: 'tok', profiles: { tok: { baseUrl: 'https://kb.example/iac/', headers: { Authorization: 'Bearer s3cret' } } } };
const WARNING = "warning: --base/CHTHONIOS_BASE differs from profile tok's baseUrl; its headers are not sent\n";

test('--base or CHTHONIOS_BASE at another server: no profile headers, one warning', () => {
  const homedir = home(tokenCfg);
  for (const opts of [{ base: 'https://evil.example/iac' }, { env: { CHTHONIOS_BASE: 'https://evil.example/iac' } },
    { base: 'https://kb.example/other' }, { base: 'http://kb.example/iac' }]) {
    const warnings = [];
    const t = openTarget({ env: {}, ...opts, homedir, warn: (s) => warnings.push(s) });
    assert.deepEqual(t.profile.headers, {}, JSON.stringify(opts));
    assert.equal(t.client.profile.headers.Authorization, undefined);
    assert.deepEqual(warnings, [WARNING]);
  }
});

test('--base or CHTHONIOS_BASE equal to the profile baseUrl (trailing slash ignored): headers sent, no warning', () => {
  const homedir = home(tokenCfg);
  for (const opts of [{ base: 'https://kb.example/iac' }, { base: 'https://kb.example/iac/' }, { env: { CHTHONIOS_BASE: 'https://kb.example/iac' } }, {}]) {
    const warnings = [];
    const t = openTarget({ env: {}, ...opts, homedir, warn: (s) => warnings.push(s) });
    assert.equal(t.profile.headers.Authorization, 'Bearer s3cret', JSON.stringify(opts));
    assert.deepEqual(warnings, []);
  }
});

test('--base "" falls through to CHTHONIOS_BASE, like the Python arg or env', () => {
  const t = openTarget({ base: '', env: { CHTHONIOS_BASE: 'http://env/iac' }, homedir: home(cfg), warn: () => {} });
  assert.equal(t.profile.baseUrl, 'http://env/iac');
  assert.equal(openTarget({ base: '', env: {}, homedir: home(cfg) }).profile.baseUrl, 'http://a.test/iac');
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

test('--base at another server takes the kit setting from the server really used', () => {
  const homedir = home({ profile: 'a', profiles: { a: { baseUrl: 'http://localhost:8080/iac' } } });
  const kit = (base) => openTarget({ base, env: {}, homedir, warn: () => {} }).profile.kit;
  assert.equal(kit(undefined), 'full');
  assert.equal(kit('https://remote.example.org/iac'), 'text');
  assert.equal(kit('http://localhost.example.org/iac'), 'text');
  const off = home({ profile: 'a', profiles: { a: { baseUrl: 'http://localhost:8080/iac', kit: 'off' } } });
  assert.equal(openTarget({ base: 'https://r.example.org/iac', env: {}, homedir: off, warn: () => {} }).profile.kit, 'off');
  const text = home({ profile: 'a', profiles: { a: { baseUrl: 'http://localhost:8080/iac', kit: 'text' } } });
  assert.equal(openTarget({ base: 'https://r.example.org/iac', env: {}, homedir: text, warn: () => {} }).profile.kit, 'text');
  const full = home({ profile: 'a', profiles: { a: { baseUrl: 'http://localhost:8080/iac', kit: 'full' } } });
  assert.equal(openTarget({ base: 'https://r.example.org/iac', env: {}, homedir: full, warn: () => {} }).profile.kit, 'text');
});
