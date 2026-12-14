import { parseArgs } from 'node:util';
import { ZodError } from 'zod';
import { define, prepare } from '../evaluation/audit.js';
import { review } from '../evaluation/review.js';

const usage = `usage: chth-ctx evaluation define REVIEW STUDY DESIGN MATERIALS --out AUDIT
       chth-ctx evaluation prepare REVIEW AUDIT NUMBER --out PACKET
       chth-ctx evaluation review REVIEW STUDY AUDIT EVIDENCE
       chth-ctx evaluation review REVIEW STUDY AUDIT EVIDENCE --issue FINDING --out RESULT
       chth-ctx evaluation review REVIEW STUDY AUDIT EVIDENCE --from RESULT

Use explicit local paths and fresh output directories. Give each participant only work/.
`;

function parse(args) {
  if (['--help', '-h'].includes(args.at(-1)) &&
      (args.length === 1 || (args.length === 2 && ['define', 'prepare', 'review'].includes(args[0])))) {
    return { help: true };
  }
  const option = { type: 'string' };
  const { positionals, values, tokens } = parseArgs({
    args, tokens: true, allowPositionals: true,
    options: { out: option, issue: option, from: option },
  });
  if (![...positionals, ...Object.values(values)].every(value => value.trim())) return;
  const [command, review, second, third, fourth] = positionals;
  const count = command === 'prepare' ? 4 : 5;
  if (positionals.length !== count ||
      tokens.some((token, i) => token.kind !== (i < count ? 'positional' : 'option'))) return;
  const flags = tokens.slice(count).map(token => token.name).join(' ');
  if (command === 'define' && flags === 'out') {
    return { command, args: { review, study: second, design: third, materials: fourth, ...values } };
  }
  if (command === 'prepare' && flags === 'out') {
    if (!/^[1-9]\d*$/.test(third) || !Number.isSafeInteger(Number(third))) return;
    return { command, args: { review, audit: second, number: Number(third), ...values } };
  }
  if (command === 'review' && ['', 'issue out', 'from'].includes(flags)) {
    return { command, args: { review, study: second, audit: third, evidence: fourth, ...values } };
  }
}

async function execute({ command, args }) {
  if (command === 'define') {
    const { design, digest, assignments } = await define(args);
    return { id: design.id, digest, assignments: assignments.length };
  }
  if (command === 'prepare') {
    const { number, id, digest } = await prepare(args);
    return { number, id, digest };
  }
  return review(args);
}

// Declarations, file names and evidence can appear in the underlying errors.
function diagnostic(error) {
  if (error instanceof ZodError) return 'invalid declaration or unexpected fields';
  if (/^E[A-Z]{1,16}$/.test(error.code)) return 'file access failed (' + error.code + ')';
  const { message } = error;
  if (message === 'Unknown assignment number') return 'unknown assignment number';
  if (message === 'Collection is still provisional') return 'collection is still provisional';
  if (message.startsWith('Destination already exists')) return 'destination already exists';
  if (message.startsWith('Output overlaps input')) return 'destination overlaps a supplied record';
  if (message.startsWith('Symbolic link')) return 'symbolic links are not accepted';
  if (message.includes('SHA-256') || message.includes('digest mismatch')) return 'record digest mismatch';
  if (message.includes('prefix mismatch')) return 'review prefix mismatch';
  return 'invalid evaluation data or inaccessible files';
}

async function writeOutput(text) {
  try {
    await new Promise((resolve, reject) => {
      process.stdout.once('error', reject);
      process.stdout.write(text, error => {
        // A failed write can emit 'error' after its callback. Keep the listener
        // for that event, even when the callback has already rejected.
        if (error) return reject(error);
        process.stdout.off('error', reject);
        resolve();
      });
    });
    return 0;
  } catch {
    process.stderr.write('evaluation: could not write output\n');
    return 1;
  }
}

export async function run(argv) {
  let options;
  try {
    options = parse(argv);
  } catch {
    // Option errors can contain private input too.
  }
  if (!options) {
    process.stderr.write(usage);
    return 2;
  }
  if (options.help) return writeOutput(usage);
  try {
    const result = await execute(options);
    return writeOutput(JSON.stringify(result) + '\n');
  } catch (error) {
    process.stderr.write('evaluation: ' + diagnostic(error) + '\n');
    return 1;
  }
}
