#!/usr/bin/env node
// Renders the skills into .claude/skills/ for Claude Code while developing here.
import fs from 'node:fs';
import path from 'node:path';
import { renderSkills } from '../src/install/skills.js';

const root = path.resolve(import.meta.dirname, '..');
const dest = path.join(root, '.claude/skills');
fs.rmSync(dest, { recursive: true, force: true }); // also removes the old symlink
const skills = renderSkills({ cli: `node ${path.join(root, 'bin/cli.js')}` });
for (const [name, files] of skills) {
  for (const [rel, text] of files) {
    const file = path.join(dest, name, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
}
process.stdout.write(`rendered ${skills.size} skills into ${dest}\n`);
