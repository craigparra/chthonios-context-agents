import { runCheck } from '../tools/check.js';

export async function run(argv) {
  return runCheck(argv, { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) });
}
