import fs from 'node:fs';
import path from 'node:path';
import { clientReader, readSnapshot } from '../checks/snapshot.js';
import { writeClaim, writeUnit } from '../checks/write.js';
import { corpusWork } from '../checks/work.js';
import { corpusSummary } from '../checks/summary.js';
import { corpusWorkspace, readStored } from '../checks/workspace.js';
import { caseFiles, spotChecksIn, writeCases } from '../checks/cases.js';
import { checkFailures, listSpotChecks, listVerdicts, repairs, report, sample } from '../mcp/tools/corpus.js';
import { startUpdate } from '../mcp/tools/update.js';
import { openTarget, parseToolArgs } from '../tools/runtime.js';

const USAGE = `usage: chth-ctx corpus [--base URL] [--profile NAME] write-claim <namespace> <member> <claim>
       chth-ctx corpus [--base URL] [--profile NAME] write-unit <namespace> <member> <unit>
       chth-ctx corpus [--base URL] [--profile NAME] work <namespace> [--again]
       chth-ctx corpus [--base URL] [--profile NAME] summary <namespace> [--check NAME]
       chth-ctx corpus [--base URL] [--profile NAME] report <namespace> [--keep]
       chth-ctx corpus [--base URL] [--profile NAME] sample <namespace> [--count N]
       chth-ctx corpus [--base URL] [--profile NAME] repairs <namespace>
       chth-ctx corpus [--base URL] [--profile NAME] cases <namespace> --out DIR [--developing MEMBER]...
       chth-ctx corpus [--base URL] [--profile NAME] workspace <namespace> <folder>
       chth-ctx corpus [--base URL] [--profile NAME] update <namespace> <member> <file> [--restart]
Reads a corpus on the Chthonios server. write-claim and write-unit print the text a judge sees. work, summary, report,
sample and repairs print JSON. sample gives the next passages for a person to check: 5, or N with --count. workspace
rebuilds the corpus's ingest workspace in a new or empty folder, with one claim file for each document part, and prints
each file it writes. It leaves out a Statement whose claim no ledger lists, and names it. cases writes what a person said
is missing as test cases, into a new or empty folder. They are private. --developing names a document that a fix is
written from: the others are held out.
Only two commands write to the Chthonios server. report --keep uploads the report as the document
<corpus>.report.json, and the next report is compared with it. update uploads a new version of a source beside the one in
use, and asks for the task update-corpus, which a model works on. It asks for nothing when the source is unchanged, or
when an update to it is under way. --restart asks even then, for one that has stopped. An update scores its new claims by
evidence, and eval can accept them.
`;

const ARITY = { 'write-claim': 3, 'write-unit': 3, work: 1, summary: 1, report: 1, sample: 1, repairs: 1, cases: 1, workspace: 2, update: 3 };

// Refuses a folder that holds anything. A missing one is made when the first file is written.
function checkEmpty(folder) {
  let held = [];
  try { held = fs.readdirSync(folder); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (held.length) throw new Error(`${folder} isn't empty: give a new or empty folder`);
}

function writeFiles(folder, files) {
  const root = path.resolve(folder);
  const targets = Object.entries(files).map(([name, data]) => [name, path.resolve(root, name), data]);
  for (const [name, file] of targets) if (!file.startsWith(root + path.sep)) throw new Error(`${name} is outside the folder`);
  for (const [name, file, data] of targets) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
    process.stdout.write(`${path.join(folder, name)}\n`);
  }
}

export async function run(argv) {
  if (argv[0] === '--help' || argv[0] === '-h') {
    process.stdout.write(USAGE);
    return 0;
  }
  let parsed;
  try {
    parsed = parseToolArgs(argv, { allowPositionals: true, options: { again: { type: 'boolean', default: false }, restart: { type: 'boolean', default: false }, check: { type: 'string' }, keep: { type: 'boolean', default: false }, count: { type: 'string' }, out: { type: 'string' }, developing: { type: 'string', multiple: true } } });
    if (parsed.values.count !== undefined && !/^[1-9]\d*$/.test(parsed.values.count)) throw new Error('--count must be a whole number from 1');
  } catch (e) {
    process.stderr.write(`corpus: ${e.message}\n${USAGE}`);
    return 2;
  }
  const { values, positionals: [sub, ...rest] } = parsed;
  if (!(sub in ARITY) || rest.length !== ARITY[sub] || (sub === 'cases' && !values.out) || (sub === 'update' ? values.again : values.restart)) {
    process.stderr.write(USAGE);
    return 2;
  }
  try {
    const { client } = openTarget({ base: values.base, profile: values.profile });
    const [ns, member, id] = rest;
    if (sub === 'update') {
      const { file, said } = await startUpdate(client, ns, member, fs.readFileSync(id), { restart: values.restart });
      process.stdout.write(`${file}: ${said}\n`);
      return 0;
    }
    if (sub === 'cases') {
      const { files, notes } = caseFiles(spotChecksIn(await listSpotChecks(client), ns), { developing: values.developing });
      const names = Object.keys(files);
      if (names.length) {
        writeCases(values.out, files);
        process.stdout.write(names.map((name) => `${path.join(values.out, name)}\n`).join(''));
      } else process.stdout.write(`${ns} has no confirmed miss${notes.length ? ' that can be a case' : ''}, so nothing is written\n`);
      for (const note of notes) process.stderr.write(`corpus: ${note}\n`);
      return !names.length && notes.length ? 1 : 0;
    }
    if (sub === 'workspace') checkEmpty(rest[1]);
    const reader = clientReader(client);
    const s = await readSnapshot(reader, ns);
    if (sub === 'workspace') {
      const { files, left } = corpusWorkspace(s, await readStored(reader, s));
      writeFiles(rest[1], files);
      for (const x of left) {
        process.stderr.write(`corpus: the Statement ${x.statement} is left out, because ${x.waits ? `its claim ${x.claim} of ${x.member} waits for a passage's answer` : `no ledger lists its claim ${x.claim} of ${x.member}`}. Its status is ${x.status ?? 'not set'}\n`);
      }
      return 0;
    }
    if (sub === 'write-claim' || sub === 'write-unit') {
      const w = (sub === 'write-claim' ? writeClaim : writeUnit)(s, member, id);
      if (w.unchecked) {
        process.stderr.write(`corpus: ${w.unchecked}\n`);
        return 1;
      }
      process.stdout.write(w.text);
      return 0;
    }
    if (sub === 'repairs' || sub === 'report' || sub === 'sample') {
      const out = sub === 'repairs' ? await repairs(client, s)
        : sub === 'report' ? await report(client, s, { keep: values.keep })
          : await sample(client, s, { count: values.count && Number(values.count) });
      process.stdout.write(JSON.stringify(out, null, 1) + '\n');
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
