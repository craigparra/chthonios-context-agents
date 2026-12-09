import { openapi } from '../tools/contracts/openapi.js';
import { wsdl } from '../tools/contracts/wsdl.js';
import { workspace } from '../tools/contracts/workspace.js';

export async function run(args) {
  const usage = 'usage: chth-ctx extract <OpenAPI or WSDL file> (run from the corpus root)\n';
  if (args[0] === '--help') {
    process.stdout.write(usage);
    return 0;
  }
  if (args.length !== 1) {
    process.stderr.write(usage);
    return 2;
  }
  try {
    const ws = workspace(process.cwd());
    const file = ws.local(args[0]);
    const inventory = ws.read(file).trimStart().startsWith('<') ? wsdl(ws, file) : openapi(ws, file);
    inventory.diagnostics = [...ws.diagnostics];
    process.stdout.write(JSON.stringify(inventory, null, 2) + '\n');
    return inventory.diagnostics.length ? 1 : 0;
  } catch (e) {
    process.stderr.write('extract: ' + e.message + '\n');
    return 2;
  }
}
