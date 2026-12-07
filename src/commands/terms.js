import { runTerms } from '../tools/terms.js';

export async function run(argv) {
  return runTerms(argv, { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) });
}
