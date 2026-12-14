import { parseArgs } from 'node:util';
import { ZodError } from 'zod';
import { assess } from '../scorecard/assess.js';
import { define } from '../scorecard/card.js';
import { review } from '../scorecard/review.js';

const usage = `usage: chth-ctx scorecard define REVIEW DEFINITION --out CARD [--from CARD]
       chth-ctx scorecard assess REVIEW CARD REQUEST --out ASSESSMENT [--run RUN]
       chth-ctx scorecard review REVIEW ASSESSMENT... [--run RUN]...

Use explicit local paths and fresh output directories outside the supplied records.
`;

function parse(args) {
  const path = { type: 'string', multiple: true };
  const { values, positionals } = parseArgs({
    args, allowPositionals: true,
    options: { help: { type: 'boolean', short: 'h' }, out: path, from: path, run: path },
  });
  if (values.help) return { help: true };

  const [command, review, ...paths] = positionals;
  if (args[0] !== command || ![review, ...paths].every(name => name?.trim())) return;
  const { out, from, run } = values;
  const single = items => items?.length === 1 && items[0].trim();
  if (command === 'define' && paths.length === 1 && single(out) && (!from || single(from)) && !run) {
    return { command, args: { review, definition: paths[0], out: out[0], from: from?.[0] } };
  }
  if (command === 'assess' && paths.length === 2 && single(out) && (!run || single(run)) && !from) {
    return { command, args: { review, card: paths[0], request: paths[1], out: out[0], run: run?.[0] } };
  }
  if (command === 'review' && paths.length && !out && !from && (!run || run.every(name => name.trim()))) {
    return { command, args: { review, assessments: paths, runs: run } };
  }
}

async function execute({ command, args }) {
  if (command === 'define') {
    const { definition, revision, digest, rubrics } = await define(args);
    return { family: definition.family, revision, digest, rubrics };
  }
  if (command === 'assess') {
    const { request, digest, summary, prediction } = await assess(args);
    return { trial: request.trial, id: request.id, digest, summary, prediction };
  }
  return review(args);
}

// Record text and local paths can be private. Emit only fixed diagnoses and safe locations.
function diagnostic(error) {
  if (error instanceof ZodError) return 'invalid declaration or unexpected fields';
  const { code, message } = error;
  if (/^E[A-Z]+$/.test(code)) return 'file access failed (' + code + ')';
  const location = message.match(/^Review (?:line|position) \d+/);
  if (location) return location[0] + ' is invalid';
  if (message.startsWith('Destination already exists')) return 'destination already exists';
  if (message.startsWith('Output overlaps input')) return 'destination overlaps a supplied record';
  if (message.startsWith('Symbolic link')) return 'symbolic links are not accepted';
  if (/^(?:Missing|Unexpected|Duplicate) supplied run /.test(message)) return 'supply one run per execution binding';
  if (message.includes('SHA-256') || message.startsWith('Document digest mismatch')) return 'record digest mismatch';
  if (/^(?:Review prefix|Assessment successor prefix)/.test(message)) return 'review prefix mismatch';
  return 'invalid scorecard data or inaccessible files';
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
    process.stderr.write('scorecard: ' + diagnostic(error) + '\n');
    return 1;
  }
}
