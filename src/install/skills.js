import fs from 'node:fs';
import path from 'node:path';

export const SKILLS = ['corpus-to-statements', 'graph-view', 'neo4j-export', 'extract-contract', 'reconcile-corpus', 'research-graph'];
export const PREFIX = 'chth-ctx-';

const ROOT = path.resolve(import.meta.dirname, '../..');
const NAMES = /(?<![\w/.-])(corpus-to-statements|graph-view|neo4j-export|extract-contract|reconcile-corpus|research-graph)(?![\w-])/g;

function walk(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(dir, r));
    else out.push(r);
  }
  return out;
}

// Rewrites bare skill names to their installed (prefixed) names.
export const prefixSkillNames = (text) => text.replace(NAMES, (n) => PREFIX + n);

// Pure: reads skills/ from the package, writes nothing.
export function renderSkills({ cli, profile }) {
  const command = profile ? `CHTHONIOS_PROFILE=${profile} ${cli}` : cli;
  const out = new Map();
  for (const skill of SKILLS) {
    const dir = path.join(ROOT, 'skills', skill);
    const files = new Map();
    for (const rel of walk(dir)) {
      let text = fs.readFileSync(path.join(dir, rel), 'utf8');
      if (rel.endsWith('.md')) {
        if (rel === 'SKILL.md') text = text.replace(/^name: (.+)$/m, (_, n) => `name: ${PREFIX}${n.trim()}`);
        text = prefixSkillNames(text);
      }
      files.set(rel, text.replaceAll('{{CLI}}', () => command));
    }
    out.set(PREFIX + skill, files);
  }
  return out;
}
