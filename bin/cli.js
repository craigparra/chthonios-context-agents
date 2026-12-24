#!/usr/bin/env node
import { VERSION } from '../src/version.js';

const SUMMARY = {
  install: 'install chth-ctx-skills and the MCP server for Claude Code, Codex and/or OpenCode (the default)',
  update: 'move an install to this version, with its harnesses, scope and profile',
  uninstall: 'remove what install wrote, as its manifest lists it',
  status: 'show what is installed, in each scope, and whether it was changed',
  mcp: 'run the chthonios MCP server on stdio',
  kit: 'list, pull, publish, release or retire skills, hook handlers and personas',
  extract: "inventory a local OpenAPI or WSDL contract and its schemas",
  'review-goal': 'replay a goal revision from a local review corpus or stdin',
  trial: 'prepare, record and compare offline agent trials',
  scorecard: 'define, apply and review offline scorecards',
  benchmark: 'register, prepare and review repeated offline trials',
  evaluation: 'check benchmark coverage, scorecards, judges and later outcomes offline',
  selection: 'define offline selection policies, register comparisons, decide and review',
  terms: 'search and look up vocabulary terms on the service',
  corpus: 'write a corpus\'s claims out, list what a check has to judge, and summarise its verdicts',
  praxis: 'install, list, check or remove a praxis: an area of agent work with its routes and rules',
  flow: 'emit a stored flow as a package of software, into a folder',
  units: 'split a source into the units an ingest must account for',
  'query-check': 'check that a web query reveals nothing from a guarded corpus',
  check: 'check Statement files against the service\'s schemas and vocabulary',
};
const COMMANDS = Object.keys(SUMMARY);

const USAGE = `usage: chthonios-context-agents [command] [options]

commands:
${COMMANDS.map((c) => `  ${c.padEnd(11)} ${SUMMARY[c]}`).join('\n')}

With no command, runs install. install, update, uninstall, status, kit, review-goal, trial, scorecard, benchmark, evaluation and selection take --help.
`;

const [first, ...rest] = process.argv.slice(2);

if (first === '--version') {
  process.stdout.write(`${VERSION}\n`);
  process.exit(0);
}
if (first === '--help') {
  process.stdout.write(USAGE);
  process.exit(0);
}

let name = first;
let args = rest;
if (first === undefined || first.startsWith('-')) {
  name = 'install';
  args = process.argv.slice(2);
}

if (!COMMANDS.includes(name) && name !== 'hooks') {
  process.stderr.write(`unknown command: ${name}\n${USAGE}`);
  process.exit(2);
}

let mod;
try {
  mod = await import(`../src/commands/${name}.js`);
} catch (e) {
  if (e.code === 'ERR_MODULE_NOT_FOUND' && e.message.includes(`commands/${name}.js`)) {
    process.stderr.write(`unknown command: ${name} (not implemented yet)\n`);
    process.exit(2);
  }
  throw e;
}
// Let Node finish writing piped output, including long kit previews and lists.
process.exitCode = await mod.run(args);
