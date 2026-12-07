import { runInstall } from '../install/commands.js';

export async function run(argv) {
  return runInstall(argv);
}
