import { parseArgs } from 'node:util';
import { ZodError } from 'zod';
import { compare } from '../trial/compare.js';
import { prepare } from '../trial/prepare.js';
import { record } from '../trial/record.js';
import { openRun } from '../trial/run.js';
import { seal } from '../trial/storage.js';

const usage = `usage: chth-ctx trial prepare REVIEW REQUEST --files DIR --out PREP [--from RUN]
       chth-ctx trial record REVIEW PREP RESULT --files DIR --out RUN
       chth-ctx trial compare RUN_A RUN_B

Supply a local JSON Lines review, JSON declarations and existing file roots.
Choose fresh output directories. Give only PREP/work to the performer.
`;

function parse(args) {
  const path = { type: 'string', multiple: true };
  const { values, positionals } = parseArgs({
    args, allowPositionals: true,
    options: { help: { type: 'boolean', short: 'h' }, files: path, out: path, from: path },
  });
  if (values.help) return { help: true };
  const [command, ...paths] = positionals;
  if (!['prepare', 'record', 'compare'].includes(command) ||
      paths.length !== (command === 'record' ? 3 : 2) || paths.some(name => !name.trim())) return;
  if (command === 'compare') return Object.keys(values).length ? undefined : { command, paths };
  const { files, out, from } = values;
  const single = items => items?.length === 1 && items[0].trim();
  if (!single(files) || !single(out) || (from && (command !== 'prepare' || !single(from)))) return;
  return { command, paths, files: files[0], out: out[0], from: from?.[0] };
}

async function execute({ command, paths, files, out, from }) {
  if (command === 'compare') return compare(...paths);
  const [review, second, result] = paths;
  if (command === 'prepare') {
    const baseline = from && await openRun(from);
    const receipt = await prepare({ review, request: second, files, out, baseline });
    const { corpus, trial } = receipt.request;
    return { corpus, trial, status: receipt.check.status, digest: seal(receipt).digest, gaps: receipt.gaps };
  }
  const execution = await record({ review, preparation: second, result, files, out });
  const { corpus, trial } = execution.receipt.request;
  return {
    corpus, trial, status: execution.authority.status, result: execution.result.result,
    digest: seal(execution).digest, gaps: execution.gaps,
  };
}

// Parser, schema and filesystem errors can quote private text or paths.
// Keep only the location or affected reference and a bounded diagnosis.
function diagnostic(error) {
  if (error instanceof ZodError) {
    const field = error.issues[0]?.path[0];
    return field ? 'invalid declaration field ' + field : 'invalid declaration or unexpected fields';
  }
  const { message, code } = error;
  if (/^E[A-Z]+$/.test(code)) return 'file access failed (' + code + ')';
  const location = message.match(/^Review (?:line|position) \d+/);
  if (location) return location[0] + ' is invalid';
  const binding = message.match(/^(?:(?:Input|Output) (\{.*?\}): SHA-256 digest mismatch|(?:Output SHA-256 binding mismatch|Conflicting SHA-256 bindings|Reported SHA-256 mismatch) for (\{.*\})$)/);
  if (binding) return 'SHA-256 mismatch for ' + (binding[1] ?? binding[2]);
  if (message.startsWith('Proposed start ')) return 'proposed start outside mandate or indeterminate';
  if (message.startsWith('Explicit inputs required')) return 'supply explicit inputs for this baseline';
  if (message.startsWith('Explicit instructions required')) return 'supply explicit instructions for this baseline';
  if (message.startsWith('Input ') || message.startsWith('Output ')) return 'check file roots, selected files and destination';
  if (message.startsWith('Destination already exists')) return 'destination already exists';
  if (message.startsWith('Review prefix')) return 'review prefix mismatch';
  return 'invalid trial data or inaccessible files';
}

export async function run(argv) {
  let options;
  try {
    options = parse(argv);
  } catch {
    // Invalid options use the same usage diagnostic as invalid positional arguments.
  }
  if (!options) {
    process.stderr.write(usage);
    return 2;
  }
  if (options.help) {
    process.stdout.write(usage);
    return 0;
  }
  try {
    const report = await execute(options);
    process.stdout.write(JSON.stringify(report) + '\n');
    return 0;
  } catch (error) {
    process.stderr.write('trial: ' + diagnostic(error) + '\n');
    return 1;
  }
}
