import { parseArgs } from 'node:util';
import { ZodError } from 'zod';
import { decide, define, register, review } from '../selection/review.js';

const usage = `usage: chth-ctx selection define REVIEW INDEX POLICY --out DIR
       chth-ctx selection register REVIEW INDEX COMPARISON --out DIR
       chth-ctx selection decide REVIEW INDEX REQUEST --out DIR
       chth-ctx selection review REVIEW INDEX POLICY_ID
       chth-ctx selection review REVIEW INDEX POLICY_ID --from DECISION_ID

Use explicit local paths and fresh private output directories. After each write,
add the directory to the index and carry its review.jsonl forward.
`;

const operations = new Map([['define', define], ['register', register], ['decide', decide], ['review', review]]);

function parse(args) {
  if (['--help', '-h'].includes(args.at(-1)) &&
      (args.length === 1 || (args.length === 2 && operations.has(args[0])))) return { help: true };

  const { positionals, values, tokens } = parseArgs({
    args, tokens: true, allowPositionals: true,
    options: { out: { type: 'string' }, from: { type: 'string' } },
  });
  if (positionals.length !== 4 || tokens.slice(0, 4).some(token => token.kind !== 'positional')) return;
  if ([...positionals, ...Object.values(values)].some(value => !value.trim() || value.startsWith('-'))) return;
  const [command, history, index, input] = positionals;
  const operation = operations.get(command);
  if (!operation) return;
  const flags = tokens.slice(4);
  if (operation === review) {
    if (flags.length && (flags.length !== 1 || flags[0].name !== 'from')) return;
    return { operation, args: { review: history, index, policy: input, ...values } };
  }
  if (flags.length !== 1 || flags[0].name !== 'out') return;
  return { operation, args: { review: history, index, input, ...values } };
}

// Never echo file names, reasons, Zod issue details or option values.
function diagnostic(error) {
  if (error instanceof ZodError) return 'invalid selection data or unexpected fields';
  if (['ENOENT', 'EACCES', 'EPERM', 'ENOTDIR', 'EISDIR'].includes(error.code)) return 'file access failed';
  const { message } = error;
  if (message === 'Expected a policy event ID') return 'expected a policy event ID';
  if (message === 'Expected a decision for the selected policy') return 'expected a decision for the selected policy';
  if (message.startsWith('Selection authority or eligibility denied')) return 'selection authority or eligibility denied';
  if (message.startsWith('Destination already exists')) return 'destination already exists';
  if (message.startsWith('Output overlaps input')) return 'destination overlaps a supplied record';
  if (message.startsWith('Symbolic link')) return 'symbolic links are not accepted';
  if (message.startsWith('Stale selection')) return 'stale selection request';
  return 'invalid selection data or inaccessible files';
}

async function writeOutput(text) {
  try {
    await new Promise((resolve, reject) => {
      process.stdout.once('error', reject);
      process.stdout.write(text, error => {
        // A broken pipe can emit its error event after the failed callback.
        if (error) return reject(error);
        process.stdout.off('error', reject);
        resolve();
      });
    });
    return 0;
  } catch {
    process.stderr.write('selection: could not write output\n');
    return 1;
  }
}

export async function run(argv) {
  let options;
  try {
    options = parse(argv);
  } catch {
    // Parser errors may include private arguments.
  }
  if (!options) {
    process.stderr.write(usage);
    return 2;
  }
  if (options.help) return writeOutput(usage);
  try {
    const result = await options.operation(options.args);
    return writeOutput(JSON.stringify(result) + '\n');
  } catch (error) {
    process.stderr.write('selection: ' + diagnostic(error) + '\n');
    return 1;
  }
}
