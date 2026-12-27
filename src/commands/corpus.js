import { clientReader, readSnapshot } from '../checks/snapshot.js';
import { writeClaim, writeUnit } from '../checks/write.js';
import { corpusWork } from '../checks/work.js';
import { corpusSummary } from '../checks/summary.js';
import { checkFailures, listVerdicts, repairs } from '../mcp/tools/corpus.js';
import { openTarget, parseToolArgs } from '../tools/runtime.js';

const USAGE = `usage: chth-ctx corpus [--base URL] [--profile NAME] write-claim <namespace> <member> <claim>
       chth-ctx corpus [--base URL] [--profile NAME] write-unit <namespace> <member> <unit>
       chth-ctx corpus [--base URL] [--profile NAME] work <namespace> [--again]
       chth-ctx corpus [--base URL] [--profile NAME] summary <namespace> [--check NAME]
       chth-ctx corpus [--base URL] [--profile NAME] repairs <namespace>
Reads a corpus on the Chthonios server. write-claim and write-unit print the text a judge sees. work, summary and repairs
print JSON. Nothing is written.
`;

const ARITY = { 'write-claim': 3, 'write-unit': 3, work: 1, summary: 1, repairs: 1 };

export async function run(argv) {
  if (argv[0] === '--help' || argv[0] === '-h') {
    process.stdout.write(USAGE);
    return 0;
  }
  let parsed;
  try {
    parsed = parseToolArgs(argv, { allowPositionals: true, options: { again: { type: 'boolean', default: false }, check: { type: 'string' } } });
  } catch (e) {
    process.stderr.write(`corpus: ${e.message}\n${USAGE}`);
    return 2;
  }
  const { values, positionals: [sub, ...rest] } = parsed;
  if (!(sub in ARITY) || rest.length !== ARITY[sub]) {
    process.stderr.write(USAGE);
    return 2;
  }
  try {
    const { client } = openTarget({ base: values.base, profile: values.profile });
    const [ns, member, id] = rest;
    const s = await readSnapshot(clientReader(client), ns);
    if (sub === 'write-claim' || sub === 'write-unit') {
      const w = (sub === 'write-claim' ? writeClaim : writeUnit)(s, member, id);
      if (w.unchecked) {
        process.stderr.write(`corpus: ${w.unchecked}\n`);
        return 1;
      }
      process.stdout.write(w.text);
      return 0;
    }
    if (sub === 'repairs') {
      process.stdout.write(JSON.stringify(await repairs(client, s), null, 1) + '\n');
      return 0;
    }
    const verdicts = await listVerdicts(client, ns);
    const out = sub === 'work'
      ? corpusWork(s, verdicts, { again: values.again })
      : corpusSummary(s, verdicts, values.check ? await checkFailures(client, values.check) : []);
    process.stdout.write(JSON.stringify(out, null, 1) + '\n');
    return 0;
  } catch (e) {
    process.stderr.write(`corpus: ${e.message}\n`);
    return 1;
  }
}
