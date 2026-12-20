import path from 'node:path';
import { KIT_SKILLS } from '../install/skills.js';
import { VERSION } from '../version.js';
import { readFolder } from './files.js';
import { define } from './publish.js';
import { buildVersion, readVersion } from './version.js';

const ROOT = path.resolve(import.meta.dirname, '../../skills');
const REQUIRES = { 'ingest-api': ['ingest'], reconcile: ['ingest'] };

// The skills of this package in the shape the server's versions have, so that loading treats both alike.
export function packagedKit() {
  return new Map(KIT_SKILLS.map((item) => {
    const { files } = readFolder(path.join(ROOT, item));
    const def = define('Skill', files, { requires: REQUIRES[item] });
    const { resource } = buildVersion({ kind: 'Skill', item, def, sequence: 1, revises: [], change: `Packaged with version ${VERSION} of the toolkit.` });
    return [item, { version: readVersion(resource), files: files.map(({ path: p, bytes }) => ({ path: p, bytes })) }];
  }));
}
