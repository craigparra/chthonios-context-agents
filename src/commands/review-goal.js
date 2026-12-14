import { createReadStream } from 'node:fs';
import { parseArgs } from 'node:util';
import { readReview } from '../review/corpus.js';
import { reviewGoal } from '../review/report.js';

const usage = `usage: chth-ctx review-goal CORPUS GOAL_REVISION [--through N]

Read a UTF-8 JSON Lines file or - for stdin. Select a directive or goal by
revision ID. Stop at position N (inclusive) or read the entire history.
`;

// Decode one line at a time so even invalid UTF-8 after the cutoff is irrelevant.
async function* lines(stream) {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let line = '';
  let number = 1;
  function decode(bytes, more) {
    try {
      return decoder.decode(bytes, { stream: more });
    } catch {
      throw new Error(`Review line ${number}: invalid UTF-8`);
    }
  }
  for await (const chunk of stream) {
    let start = 0;
    for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
      yield line + decode(chunk.subarray(start, end), false);
      number++;
      line = '';
      start = end + 1;
    }
    line += decode(chunk.subarray(start), true);
  }
  line += decode(undefined, false);
  if (line) yield line;
}

export async function run(args) {
  let file, revision, through;
  try {
    const { values, positionals } = parseArgs({
      args, allowPositionals: true,
      options: { help: { type: 'boolean', short: 'h' }, through: { type: 'string', multiple: true } },
    });
    if (values.help) {
      process.stdout.write(usage);
      return 0;
    }
    [file, revision] = positionals;
    if (positionals.length !== 2 || !file || !revision.trim()) throw new Error('Expected a corpus and revision');
    if (values.through) {
      const [value] = values.through;
      through = Number(value);
      if (values.through.length !== 1 || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(through)) {
        throw new Error('Supply --through once with a positive safe integer in decimal');
      }
    }
  } catch (e) {
    process.stderr.write(`review-goal: ${e.message}\n${usage}`);
    return 2;
  }

  const stream = file === '-' ? process.stdin : createReadStream(file);
  try {
    const report = reviewGoal(await readReview(lines(stream), { through }), revision);
    process.stdout.write(JSON.stringify(report) + '\n');
    return 0;
  } catch (e) {
    process.stderr.write(`review-goal: ${e.message}\n`);
    return 1;
  } finally {
    stream.destroy();
  }
}
