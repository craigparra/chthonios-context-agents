import { runStatus } from '../install/commands.js';

export async function run(argv) {
  return runStatus(argv);
}
