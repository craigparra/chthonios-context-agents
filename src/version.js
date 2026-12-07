import fs from 'node:fs';

export const PACKAGE = '@chthonios/context-agents';
export const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
