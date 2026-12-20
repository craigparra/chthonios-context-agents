import fs from 'node:fs';
import { splitUnits } from '../ledger/units.js';

const USAGE = 'usage: chth-ctx units <source file>...\nPrints id, kind, lines, parent and text for each unit, separated by tabs.\n';

export async function run(args) {
  if (args[0] === '--help' || args[0] === '-h') {
    process.stdout.write(USAGE);
    return 0;
  }
  if (!args.length || args.some((a) => a.startsWith('-'))) {
    process.stderr.write(USAGE);
    return 2;
  }
  try {
    for (const file of args) {
      if (args.length > 1) process.stdout.write(`# ${file}\n`);
      for (const u of splitUnits(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(file)))) {
        const [a, b] = u.lines;
        process.stdout.write(`${[u.id, u.kind, a === b ? a : `${a}-${b}`, u.parent ?? '-', u.text].join('\t')}\n`);
      }
    }
    return 0;
  } catch (e) {
    process.stderr.write(`units: ${e.message}\n`);
    return 1;
  }
}
