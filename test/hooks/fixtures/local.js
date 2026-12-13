import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';

// Only called by the temporary package runner. Never run a package or use real credentials.
export async function helper() {
  const home = process.env.HOME;
  const args = process.argv.slice(2);
  fs.appendFileSync(home + '/calls', JSON.stringify([args, fs.readFileSync(0, 'utf8')]) + '\n');
  const options = JSON.parse(fs.readFileSync(home + '/reply'));
  if (options.url) await (await fetch(options.url)).text();
  if (options.delay) {
    fs.writeFileSync(home + '/started', '');
    await new Promise(resolve => setTimeout(resolve, options.delay));
  }
  console.error('sensitive helper diagnostic');
  console.log(JSON.stringify(options.result));
}

export function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kit hooks-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const root = path.join(home, "project 'one'");
  const dispatcher = path.join(root, '.claude/hooks/chth-ctx.cjs');
  fs.mkdirSync(path.dirname(dispatcher), { recursive: true });
  fs.copyFileSync(new URL('../../../src/hooks/dispatcher.cjs', import.meta.url), dispatcher);
  const runner = path.join(home, 'npx');
  fs.writeFileSync(runner, `#!/bin/sh
exec node --input-type=module -e 'import { helper } from "${import.meta.url}"; await helper()' -- run "$@"
`, { mode: 0o700 });
  const env = {
    HOME: home, XDG_STATE_HOME: home + '/state', PATH: [home, path.dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
    TOKEN: 'sensitive token', CLAUDE_ENV_FILE: 'sensitive file', CHTHONIOS_PROFILE: 'env-provided',
  };
  const install = { harness: 'claude', root, dispatcher, scope: 'project', version: '0.1.9', profile: 'test' };
  const input = { session_id: '../../private/🧪', cwd: root };

  async function run(hook_event_name, extra = {}, settings = {}, cli = false) {
    const fn = 'const { dispatch } = require(process.argv[1]); dispatch(JSON.parse(require("fs").readFileSync(0)), '
      + 'JSON.parse(process.argv[2])).then(x => console.log(JSON.stringify(x)))';
    const args = cli || ['-e', fn, dispatcher, JSON.stringify({ ...install, ...settings })];
    const p = execFile(process.execPath, args, { env, cwd: root, timeout: 9500 });
    p.stdin.on('error', () => {}).end(JSON.stringify({ ...input, hook_event_name, ...extra }));
    let out = '', err = '';
    p.stdout.on('data', chunk => out += chunk);
    p.stderr.on('data', chunk => err += chunk);
    const [status] = await once(p, 'close');
    assert.equal(status, 0, err);
    assert.equal(err, '');
    return JSON.parse(out);
  }

  function reply(handlers, { skills = [], reason = 'protected', ...options } = {}) {
    fs.writeFileSync(home + '/reply', JSON.stringify({ result: { skills, handlers, reason }, ...options }));
  }

  function pin(name, event, code, matcher, main = 'src/main.cjs', extra = {}) {
    const dir = path.join(home, 'cache/server/kit', name, '123456789abc-98765432');
    const files = Object.entries({ [main]: code, ...extra }).map(([file, content]) => {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(dir, file), content, { mode: 0o600 });
      return { path: file, sha256: createHash('sha256').update(content).digest('hex') };
    });
    return { name, version: name + '-123456789abc', event, matcher, dir, main, files };
  }

  const state = path.join(env.XDG_STATE_HOME, 'chthonios-context/hooks');
  return { home, root, env, state, dispatcher, runner, install, input, run, reply, pin };
}
