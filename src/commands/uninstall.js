import { runUninstall } from '../install/commands.js';

export async function run(argv) {
  return runUninstall(argv);
}
