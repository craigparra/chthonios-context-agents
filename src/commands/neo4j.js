import readline from 'node:readline/promises';
import { runNeo4j } from '../tools/neo4j/load.js';

// Asks on the terminal. Not interactive: no answer, so --wipe without --yes refuses.
async function prompt(question) {
  if (!process.stdin.isTTY) return '';
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}

export async function run(argv) {
  return runNeo4j(argv, { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s), prompt });
}
