import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderSkills, SKILLS, PREFIX } from '../../src/install/skills.js';

const CLI = 'npx -y @chthonios/context-agents@1.2.3';

test('names are prefixed', () => {
  const out = renderSkills({ cli: CLI });
  assert.deepEqual([...out.keys()], SKILLS.map((s) => PREFIX + s));
  for (const files of out.values()) {
    assert.match(files.get('SKILL.md'), /^---\nname: chth-ctx-/);
  }
});

test('no placeholders or python remain', () => {
  for (const files of renderSkills({ cli: CLI }).values()) {
    for (const [rel, text] of files) {
      for (const bad of ['{{', '.venv', 'python', 'Python', 'scripts/']) {
        assert.ok(!text.includes(bad), `${rel} contains ${bad}`);
      }
    }
  }
});

test('cross-references rewritten', () => {
  const text = renderSkills({ cli: CLI }).get('chth-ctx-graph-view').get('SKILL.md');
  assert.match(text, /chth-ctx-corpus-to-statements/);
  assert.doesNotMatch(text, /(?<![\w/.-])corpus-to-statements(?![\w-])/);
});

test('profile prefixes the CLI', () => {
  const text = renderSkills({ cli: CLI, profile: 'shared' }).get('chth-ctx-neo4j-export').get('SKILL.md');
  assert.ok(text.includes('CHTHONIOS_PROFILE=shared npx -y @chthonios/context-agents@1.2.3 neo4j'));
  assert.ok(!renderSkills({ cli: CLI }).get('chth-ctx-neo4j-export').get('SKILL.md').includes('CHTHONIOS_PROFILE'));
});

test('research-graph ships the shared navigation guide and its cross-references are prefixed', () => {
  const files = renderSkills({ cli: CLI }).get('chth-ctx-research-graph');
  assert.ok(files.has('navigation.md'));
  const skill = files.get('SKILL.md');
  assert.match(skill, /\(navigation\.md\)/);
  for (const other of ['corpus-to-statements', 'reconcile-corpus', 'neo4j-export', 'graph-view']) {
    assert.match(skill, new RegExp(`chth-ctx-${other}`));
  }
});
