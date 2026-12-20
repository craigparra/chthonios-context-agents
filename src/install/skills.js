import fs from 'node:fs';
import path from 'node:path';

export const SKILLS = ['ingest', 'ingest-api', 'reconcile', 'research'];
// What the package carries for the kit. SKILLS alone were ever installed as folders.
export const KIT_SKILLS = [...SKILLS, 'secretary'];
export const BOOTSTRAP = 'skills';
export const PREFIX = 'chth-ctx-';

const ROOT = path.resolve(import.meta.dirname, '../..');

function walk(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(dir, r));
    else out.push(r);
  }
  return out;
}

// The sources name each skill in full (chth-ctx-<skill>), because the short names are ordinary words.
// Pure: reads skills/ from the package, writes nothing.
export const renderSkills = (options) => render(KIT_SKILLS, options);
export const renderBootstrap = (options) => render([BOOTSTRAP], options);

function render(skills, { cli, profile }) {
  const command = profile ? `CHTHONIOS_PROFILE=${profile} ${cli}` : cli;
  const out = new Map();
  for (const skill of skills) {
    const dir = path.join(ROOT, 'skills', skill);
    const files = new Map();
    for (const rel of walk(dir)) {
      const text = fs.readFileSync(path.join(dir, rel), 'utf8');
      files.set(rel, text.replaceAll('{{CLI}}', () => command));
    }
    out.set(PREFIX + skill, files);
  }
  return out;
}
