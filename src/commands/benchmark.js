import { parseArgs } from 'node:util';
import { ZodError } from 'zod';
import { prepare } from '../benchmark/prepare.js';
import { review } from '../benchmark/review.js';
import { define } from '../benchmark/study.js';

const usage = `usage: chth-ctx benchmark define REVIEW CARD DESIGN --out STUDY
       chth-ctx benchmark prepare REVIEW STUDY NUMBER --at UTC --files ROOT --out PREPARATION
       chth-ctx benchmark review REVIEW STUDY EVIDENCE

Use explicit local paths and fresh output directories. Give the performer only work/.
`;

function parse(args) {
  const option = { type: 'string' };
  const { values, positionals, tokens } = parseArgs({
    args, tokens: true, allowPositionals: true,
    options: { help: { type: 'boolean', short: 'h' }, at: option, files: option, out: option },
  });
  const flags = tokens.filter(token => token.kind === 'option');
  if (new Set(flags.map(flag => flag.name)).size !== flags.length) return;
  if (values.help) {
    if (args.length === 1 || (args.length === 2 && ['define', 'prepare', 'review'].includes(args[0]))) {
      return { help: true };
    }
    return;
  }
  if (positionals.length !== 4 || !positionals.every(value => value.trim())) return;
  if (tokens.some((token, index) => token.kind !== (index < 4 ? 'positional' : 'option'))) return;
  const [command, review, second, third] = positionals;
  const { at, files, out } = values;
  if (!Object.values(values).every(value => value.trim())) return;
  if (command === 'define' && out && !at && !files) {
    return { command, args: { review, card: second, design: third, out } };
  }
  if (command === 'prepare' && at && files && out) {
    if (!/^[1-9]\d*$/.test(third) || !Number.isSafeInteger(Number(third))) return;
    return { command, args: { review, study: second, number: Number(third), at, files, out } };
  }
  if (command === 'review' && !out && !files && !at) {
    return { command, args: { review, study: second, evidence: third } };
  }
}

async function execute({ command, args }) {
  if (command === 'define') {
    const { design, digest, slots } = await define(args);
    return { id: design.id, digest, slots: slots.length };
  }
  if (command === 'prepare') {
    const { request } = await prepare(args);
    return { number: args.number, trial: request.trial };
  }
  return review(args);
}

// Raw errors can contain private references, file paths or entire declarations.
function diagnostic(error) {
  if (error instanceof ZodError) return 'invalid declaration or unexpected fields';
  if (/^E[A-Z]+$/.test(error.code)) return 'file access failed (' + error.code + ')';
  const { message } = error;
  if (/^Next benchmark attempt is slot \d+$/.test(message)) return message;
  if (message.startsWith('Outstanding study starts')) return 'finish outstanding study starts first';
  if (message.startsWith('All benchmark slots')) return 'all benchmark slots have started';
  if (message.startsWith('Destination already exists')) return 'destination already exists';
  if (message.startsWith('Output overlaps input')) return 'destination overlaps a supplied record';
  if (message.startsWith('Symbolic link')) return 'symbolic links are not accepted';
  if (message.includes('SHA-256') || message.startsWith('Document digest mismatch')) return 'record digest mismatch';
  if (message.includes('prefix mismatch')) return 'review prefix mismatch';
  return 'invalid benchmark data or inaccessible files';
}

export async function run(argv) {
  let options;
  try {
    options = parse(argv);
  } catch {
    // Keep option errors private too.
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
    const result = await execute(options);
    process.stdout.write(JSON.stringify(result) + '\n');
    return 0;
  } catch (error) {
    process.stderr.write('benchmark: ' + diagnostic(error) + '\n');
    return 1;
  }
}
