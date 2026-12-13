import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { setup } from './fixtures/local.js';
import { hookAssets } from '../../src/install/hook-config.js';
import { EVENTS } from '../../src/kit/version.js';

for (const harness of ['claude', 'codex']) {
  for (const scope of ['project', 'global']) {
    test(`${harness} ${scope} command from a nested directory translates only safe fields`, t => {
      const { root, home, env, pin, reply, install } = setup(t);
      const cwd = path.join(root, 'nested');
      fs.mkdirSync(cwd);
      const codexHome = path.join(home, "custom 'codex' $d");
      const [script, { groups }] = hookAssets(harness, scope, { home, cwd: root, codexHome }, install);
      const file = path.resolve(scope === 'global' ? home : root, script.file);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, script.content);
      env.CLAUDE_PROJECT_DIR = root;
      env.CODEX_HOME = codexHome;
      const tool = { tool_name: 'Bash', tool_input: { command: 'touch marker' } };
      const deny = { permissionDecision: 'deny', permissionDecisionReason: 'protected file' };
      const unsafe = { permissionDecision: 'allow', updatedInput: {}, continue: true, additionalContext: 'extra' };
      const send = (hook_event_name, fields = {}) => {
        const { command, timeout, type } = groups[hook_event_name].hooks[0];
        assert.equal(timeout, 10);
        assert.equal(type, 'command');
        const input = JSON.stringify({ hook_event_name, cwd, session_id: 'one', ...fields });
        return JSON.parse(execFileSync('/bin/sh', ['-c', command], { cwd, env, input, timeout: 10000 }));
      };
      reply([...EVENTS.map((event, i) => pin('h' + i, event, `console.log('${JSON.stringify(unsafe)}')`)),
        pin('deny', 'PreToolUse', `console.log('${JSON.stringify(deny)}')`, '^Bash$')]);
      if (scope === 'project') {
        assert.ok(!JSON.stringify(groups).includes(root));
        delete env.CLAUDE_PROJECT_DIR;
        assert.deepEqual(send('SessionStart', { ignored: 'x'.repeat(900 * 1024) }), {});
        assert.ok(!fs.existsSync(home + '/calls'));
        env.CLAUDE_PROJECT_DIR = root;
        execFileSync('git', ['init', '-q'], { cwd: root, env });
      }
      const extra = hookEventName => ({ hookSpecificOutput: { hookEventName, additionalContext: 'extra' } });
      assert.deepEqual(send('SessionStart'), extra('SessionStart'));
      assert.deepEqual(send('UserPromptSubmit', { prompt: 'test' }), extra('UserPromptSubmit'));
      assert.deepEqual(send('PreToolUse', { ...tool, tool_name: 'Read' }), extra('PreToolUse'));
      assert.deepEqual(send('PreToolUse', tool), { hookSpecificOutput: { hookEventName: 'PreToolUse', ...deny } });
      assert.deepEqual(send('PostToolUse', { ...tool, tool_response: 'ok' }), extra('PostToolUse'));
      assert.deepEqual(send('Stop', { last_assistant_message: 'done' }), {});
      assert.deepEqual(JSON.parse(fs.readFileSync(home + '/calls'))[0].slice(-2), ['--profile', 'test']);
    });
  }
}
