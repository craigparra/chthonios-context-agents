import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, getProfile, redact, defaultKit } from '../../src/mcp/config.js';

function tmpFile(obj, name = 'config.json') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chmcp-'));
  const p = path.join(dir, name);
  fs.writeFileSync(p, JSON.stringify(obj));
  return p;
}

test('no config file gives implicit local profile', () => {
  const c = loadConfig({ configPath: '/nonexistent.json', env: {} });
  const p = getProfile(c);
  assert.equal(p.baseUrl, 'http://localhost:8080/iac');
  assert.deepEqual(p.headers, {});
  assert.deepEqual(p.referenceNamespaces.slice(-4), ['togaf', 'babok', 'pmbok', 'kit']);
  assert.equal(c.timeoutMs, 120000);
  assert.equal(c.applyBatch, 150);
  assert.equal(c.cacheTtlHours, 168);
  assert.equal(c.cacheDir, path.join(os.homedir(), '.cache', 'chthonios-mcp'));
});

test('interpolates ${VAR} in baseUrl and headers', () => {
  const f = tmpFile({ profile: 'a', profiles: { a: { baseUrl: 'https://${H}/iac', headers: { Authorization: 'Bearer ${T}' } } } });
  const p = getProfile(loadConfig({ configPath: f, env: { T: 'abc', H: 'x.org' } }));
  assert.equal(p.headers.Authorization, 'Bearer abc');
  assert.equal(p.baseUrl, 'https://x.org/iac');
});

test('unset ${VAR} throws naming the variable, only for the used profile', () => {
  const f = tmpFile({ profile: 'a', profiles: {
    a: { baseUrl: 'http://a', headers: { Authorization: 'Bearer ${CHTHONIOS_TOKEN}' } },
    b: { baseUrl: 'http://b', headers: { X: '${OTHER_UNSET}' } } } });
  const c = loadConfig({ configPath: f, env: {} });
  assert.throws(() => getProfile(c), /CHTHONIOS_TOKEN/);
  assert.equal(getProfile(loadConfig({ configPath: f, env: { CHTHONIOS_TOKEN: 't' } })).name, 'a');
});

test('profile precedence: argv --profile > env CHTHONIOS_PROFILE > file', () => {
  const f = tmpFile({ profile: 'a', profiles: { a: { baseUrl: 'http://a' }, b: { baseUrl: 'http://b' }, c: { baseUrl: 'http://c' } } });
  assert.equal(getProfile(loadConfig({ configPath: f, env: {} })).baseUrl, 'http://a');
  assert.equal(getProfile(loadConfig({ configPath: f, env: { CHTHONIOS_PROFILE: 'b' } })).baseUrl, 'http://b');
  assert.equal(getProfile(loadConfig({ configPath: f, env: { CHTHONIOS_PROFILE: 'b' }, argv: ['--profile', 'c'] })).baseUrl, 'http://c');
});

test('config path precedence: argv --config > env CHTHONIOS_MCP_CONFIG > ~/.config/...', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'chmcp-home-'));
  fs.mkdirSync(path.join(home, '.config', 'chthonios-mcp'), { recursive: true });
  fs.writeFileSync(path.join(home, '.config', 'chthonios-mcp', 'config.json'), JSON.stringify({ profiles: { default: { baseUrl: 'http://home' } }, profile: 'default' }));
  const envF = tmpFile({ profiles: { default: { baseUrl: 'http://env' } }, profile: 'default' });
  const argF = tmpFile({ profiles: { default: { baseUrl: 'http://arg' } }, profile: 'default' });
  const url = (o) => getProfile(loadConfig({ homedir: home, ...o })).baseUrl;
  assert.equal(url({ env: {} }), 'http://home');
  assert.equal(url({ env: { CHTHONIOS_MCP_CONFIG: envF } }), 'http://env');
  assert.equal(url({ env: { CHTHONIOS_MCP_CONFIG: envF }, argv: ['--config', argF] }), 'http://arg');
});

test('redact shows header names only', () => {
  const r = redact({ name: 'x', baseUrl: 'u', headers: { Authorization: 'secret' }, referenceNamespaces: [] });
  assert.deepEqual(r.headerNames, ['Authorization']);
  assert.ok(!JSON.stringify(r).includes('secret'));
});

test('trailing slash stripped from baseUrl; ~ expanded in cacheDir', () => {
  const f = tmpFile({ cacheDir: '~/cc', profiles: { default: { baseUrl: 'http://a/iac//' } } });
  const c = loadConfig({ configPath: f, env: {}, homedir: '/h' });
  assert.equal(c.cacheDir, path.join('/h', 'cc'));
  assert.equal(getProfile(c, 'default').baseUrl, 'http://a/iac');
});

test('unknown profile name throws listing known profiles', () => {
  const f = tmpFile({ profiles: { alpha: { baseUrl: 'http://a' }, beta: { baseUrl: 'http://b' } }, profile: 'alpha' });
  const c = loadConfig({ configPath: f, env: {} });
  assert.throws(() => getProfile(c, 'nope'), /nope.*alpha.*beta/s);
});

test('explicitly requested config file that is missing throws; malformed file throws', () => {
  assert.throws(() => loadConfig({ env: {}, argv: ['--config', '/nonexistent.json'] }), /nonexistent/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chmcp-'));
  const p = path.join(dir, 'bad.json');
  fs.writeFileSync(p, '{nope');
  assert.throws(() => loadConfig({ configPath: p, env: {} }), /bad\.json/);
});

test('defaultProfile is the file\'s choice, whatever --profile and CHTHONIOS_PROFILE say', () => {
  const profiles = { a: { baseUrl: 'http://a' }, b: { baseUrl: 'http://b' }, c: { baseUrl: 'http://c' } };
  const named = loadConfig({ configPath: tmpFile({ profile: 'b', profiles }), env: { CHTHONIOS_PROFILE: 'a' }, argv: ['--profile', 'c'] });
  assert.equal(named.profile, 'c');
  assert.equal(named.defaultProfile, 'b');
  assert.equal(loadConfig({ configPath: tmpFile({ profiles }), env: { CHTHONIOS_PROFILE: 'b' }, argv: [] }).defaultProfile, 'a');
  assert.equal(loadConfig({ configPath: '/nonexistent.json', env: {}, argv: [] }).defaultProfile, 'default');
});

const kitOf = (baseUrl, extra = {}) => getProfile(loadConfig({ configPath: tmpFile({ profile: 'a', profiles: { a: { baseUrl, ...extra } } }), env: {} })).kit;

test('kit defaults to full for a local host and text for any other', () => {
  for (const u of ['http://localhost:8080/iac', 'http://127.0.0.1/iac', 'http://[::1]:8080/iac', 'http://LOCALHOST:8080']) assert.equal(kitOf(u), 'full', u);
  for (const u of ['https://chthonios.example.org/iac', 'http://localhost.example.org/iac', 'http://localhost@evil.example', 'not a url']) assert.equal(kitOf(u), 'text', u);
  assert.equal(defaultKit('http://localhost.example.org'), 'text');
});

test('a profile\'s own kit wins, and redact keeps it', () => {
  assert.equal(kitOf('http://localhost:8080/iac', { kit: 'off' }), 'off');
  assert.equal(kitOf('https://x.org/iac', { kit: 'full' }), 'full');
  const c = loadConfig({ configPath: tmpFile({ profile: 'a', profiles: { a: { baseUrl: 'http://x', kit: 'text' } } }), env: {} });
  assert.equal(redact(getProfile(c)).kit, 'text');
});

test('a bad kit stops getProfile for that profile only', () => {
  const f = tmpFile({ profile: 'a', profiles: { a: { baseUrl: 'http://x' }, odd: { baseUrl: 'http://y', kit: 'on' } } });
  const c = loadConfig({ configPath: f, env: {} });
  assert.throws(() => getProfile(c, 'odd'), /profile "odd".*"on".*full, text, off/);
  assert.equal(getProfile(c).kit, 'text');
});

test('prototype names are only selectable when explicitly configured', () => {
  for (const key of ['constructor', 'toString', '__proto__']) {
    const config = loadConfig({ configPath: tmpFile({ profiles: { team: {} } }), env: {}, argv: ['--profile', key] });
    assert.throws(() => getProfile(config), /unknown profile/);
    const configPath = tmpFile({ profiles: { [key]: { baseUrl: 'https://team' } } });
    assert.equal(getProfile(loadConfig({ configPath, env: {}, argv: [] })).baseUrl, 'https://team');
  }
});

test('only a literal personal profile can opt in to unprotected hooks', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'chmcp-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const file = path.join(home, '.config', 'chthonios-mcp', 'config.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const local = { baseUrl: 'http://localhost:8080/iac', allowUnprotectedHooks: true };
  const profiles = {
    local,
    fallback: { allowUnprotectedHooks: true },
    expanded: { ...local, baseUrl: 'http://${HOST}/iac' },
    string: { ...local, allowUnprotectedHooks: 'true' },
    omitted: { baseUrl: local.baseUrl },
  };
  const env = { HOST: 'localhost', CHTHONIOS_ALLOW_UNPROTECTED_HOOKS: 'true' };
  const load = (opts) => loadConfig({ homedir: home, env, argv: [], ...opts });
  assert.equal(getProfile(load()).allowUnprotectedHooks, false);
  fs.writeFileSync(file, JSON.stringify({ profiles }));
  assert.equal(getProfile(load()).allowUnprotectedHooks, true);
  for (const name of ['fallback', 'expanded', 'string', 'omitted']) {
    assert.equal(getProfile(load(), name).allowUnprotectedHooks, false, name);
  }
  const project = tmpFile({ profiles });
  for (const opts of [{ configPath: project }, { argv: ['--config', project] }, { env: { CHTHONIOS_MCP_CONFIG: project } }]) {
    assert.equal(getProfile(load(opts)).allowUnprotectedHooks, false);
  }
});
