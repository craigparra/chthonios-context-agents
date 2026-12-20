import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOOK = path.resolve(import.meta.dirname, '../../examples/secretary-hook/arrival.cjs');

test('the arrival hook opens briefly in a project install and stays quiet under a home install', (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arrival-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const install = (dir) => {
    fs.mkdirSync(path.join(dir, '.claude/hooks'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.claude/hooks/chth-ctx.cjs'), '');
  };
  install(home);
  install(path.join(home, 'project'));
  for (const dir of ['project/src', 'other']) fs.mkdirSync(path.join(home, dir), { recursive: true });
  const run = (dir) => {
    const cwd = path.join(home, dir);
    const out = JSON.parse(execFileSync(process.execPath, [HOOK], {
      cwd, env: { HOME: home, PATH: process.env.PATH },
      input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's', cwd }),
    }));
    assert.deepEqual(Object.keys(out), ['additionalContext']);
    assert.match(out.additionalContext, /chth-ctx-secretary.*open_work/);
    return out.additionalContext;
  };
  assert.match(run('project'), /takes your leave/);
  assert.match(run('project/src'), /takes your leave/);
  assert.match(run('other'), /Otherwise add nothing/);
});
