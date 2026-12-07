import { runRender } from '../tools/render.js';

export async function run(argv) {
  return runRender(argv, { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) });
}
