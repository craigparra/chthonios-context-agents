import { runUpdate } from '../install/commands.js';

export async function run(argv) {
  return runUpdate(argv);
}
