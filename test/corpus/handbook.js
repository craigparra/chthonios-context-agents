import { readFileSync } from 'node:fs';

export const ns = 'context-bench-supplier-handbook-r4';
export const member = 'supplier-handbook';
export const load = (name) => JSON.parse(readFileSync(new URL('fixtures/handbook/' + name, import.meta.url), 'utf8'));

// A reader over the handbook as the demo stack held it on 21 December 2026.
export function handbookReader(change = () => {}) {
  const records = load('records.json');
  const lists = load('lists.json');
  const files = Object.fromEntries(Object.entries(load('files.json')).map(([k, v]) => [k, Buffer.from(v, 'base64')]));
  change(files);
  return {
    async read(api, at, kind, name) { return records[[api, at, kind, name].join('/')]; },
    async list(api, at, kind) { return lists[[api, at, kind].join('/')] ?? []; },
    async file(at, name) { return at === ns ? files[name] : undefined; },
  };
}
