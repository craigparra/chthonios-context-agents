import { readFileSync } from 'node:fs';
import { readReview } from '../../src/review/corpus.js';

export function lines() {
  return readFileSync(new URL('./fixtures/orders.jsonl', import.meta.url), 'utf8').trimEnd().split('\n');
}

export function orders(through, edit) {
  const [header, ...records] = lines();
  const entries = records.map(line => JSON.parse(line));
  edit?.(entries);
  return readReview([header, ...entries.map(entry => JSON.stringify(entry))], { through });
}
