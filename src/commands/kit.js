import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { cliCommand } from '../kit/files.js';
import { Kit } from '../kit/kit.js';
import { seedKit } from '../kit/seed.js';
import { KitStore } from '../kit/store.js';
import { EVENTS, ITEM_KINDS, versionItem } from '../kit/version.js';
import { openTarget } from '../tools/runtime.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const USAGE = `usage: chthonios-context-agents kit publish [--dry-run] [--profile NAME] [--base URL]
       chthonios-context-agents kit publish DIR [--dry-run] [--change NOTE] [item options]
       chthonios-context-agents kit release VERSION --reason TEXT
       chthonios-context-agents kit list [QUERY] [--type TYPE]
       chthonios-context-agents kit pull NAME DIR [--version VERSION]
       chthonios-context-agents kit retire NAME --reason TEXT

Bare publish seeds the four packaged skills, releasing new items and eligible upgrades.
With DIR, publish one draft. A write requires --change. Preview with --dry-run.
Release selects the exact printed version. Retire stops loading by name.
List includes labelled packaged fallbacks. Pull exports originals to a new or empty DIR.

Item options for publish DIR:
  --name NAME           Default: directory name
  --type TYPE           ${ITEM_KINDS.join(', ')} (new items default to Skill)
  --description TEXT    Default: main file's YAML description or previous description
  --main FILE           Default: SKILL.md or PERSONA.md. Required for a new handler
  --event EVENT         For handlers: ${EVENTS.join(', ')}
  --matcher REGEX       Match tool names on PreToolUse or PostToolUse. "" clears it
  --revises VERSION     Base version for edits. Repeat for merges
  --requires ITEM       Required skill name or Kind/name. Repeat for more
  --runtime PROGRAM     Required program. Repeat for more
  --clear-requires      Remove all inherited item dependencies
  --clear-runtime       Remove all inherited program requirements

All commands:
  --profile NAME  Select a configured server profile
  --base URL      Override CHTHONIOS_BASE and the profile's server
  --help, -h      Show this help
`;

function usage(message) {
  if (message) process.stderr.write(message + '\n');
  process.stderr.write(USAGE);
  return 2;
}

const string = { type: 'string' };
const repeated = { type: 'string', multiple: true };
const itemOptions = {
  name: string, type: string, main: string, description: string, event: string, matcher: string,
  requires: repeated, runtime: repeated, revises: repeated, change: string,
  'clear-requires': { type: 'boolean' }, 'clear-runtime': { type: 'boolean' },
};
const options = {
  publish: { ...itemOptions, 'dry-run': { type: 'boolean' } },
  list: { type: string },
  pull: { version: string },
  release: { reason: string },
  retire: { reason: string },
};

function validate(action, args, flags) {
  if (args.some(x => !x.trim()) || flags.profile === '' || flags.base === '') return 'An argument is empty.';
  if (flags.type !== undefined && !ITEM_KINDS.includes(flags.type)) return 'Unknown item type.';
  switch (action) {
    case 'publish':
      if (args.length > 1) return 'Publish takes one folder at a time.';
      if (!args.length && Object.keys(itemOptions).some(k => k in flags)) return 'Item options require a folder.';
      for (const key of ['requires', 'runtime']) {
        if (flags[key] && flags[`clear-${key}`]) return `Choose --${key} or --clear-${key}.`;
      }
      if (args.length && (!flags['dry-run'] || flags.change !== undefined) && !flags.change?.trim()) {
        return 'Give --change for a new version, or preview with --dry-run.';
      }
      break;
    case 'list':
      if (args.length > 1) return 'Quote a multi-word query.';
      break;
    case 'pull':
      if (args.length !== 2) return 'Give an item name and an output folder.';
      break;
    case 'release':
    case 'retire':
      if (args.length !== 1 || !flags.reason?.trim()) return 'Give one item or version and a --reason.';
      if (action === 'release' && !versionItem(args[0])) return 'Give the exact version printed by publish.';
      break;
  }
}

// HTTP errors can contain reflected credentials in the URL, body or fetch diagnostic.
function failure(detail) {
  // Fallback notes embed the same diagnostic in parentheses.
  const http = /(?:^|\()(GET|POST) .*? -> (\d{3})?/.exec(detail);
  if (!http) return detail;
  const status = http[2] ? `HTTP ${http[2]}` : 'request failed';
  const advice = detail.endsWith('is published. Retry to check the Release.')
    ? 'Candidate published. Retry to check the Release.'
    : 'Check the service and permissions, then retry.';
  return `${http[1]} ${status}. ${advice}`;
}

function redact(text, headers) {
  for (const value of Object.values(headers)) {
    if (value) text = text.replaceAll(value, '[redacted]');
  }
  return text.replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ');
}

function report({ name, action, before, version, detail }, headers) {
  const current = before ?? (action === 'failed' ? 'unknown' : 'none');
  let line = `${name} ${action}  current=${current}  proposed=${version}`;
  if (detail) line += '  ' + redact(action === 'failed' ? failure(detail) : detail, headers);
  if (action === 'diverged') line += '  Review and merge the candidate before using release_skill.';
  process.stdout.write(line + '\n');
}

function showDefinition({ main, description, event, matcher, requires, runtime }, headers) {
  const fields = { main, ...(event ? { event, matcher: matcher ?? '' } : {}),
    requires: requires?.join(', '), runtime: runtime?.join(', '), description };
  for (const [key, value] of Object.entries(fields)) {
    process.stdout.write(`  ${key}=${value ? redact(value, headers) : '(none)'}\n`);
  }
}

async function publish(store, dir, flags, dryRun, headers) {
  const { name, type, description, main, change, event, matcher, revises } = flags;
  const result = await store.publish({
    name: name ?? path.basename(path.resolve(dir)), kind: type, dir,
    change: change ?? 'Preview', dryRun, review: true, main, description, event, matcher, revises,
    requires: flags['clear-requires'] ? [] : flags.requires,
    runtime: flags['clear-runtime'] ? [] : flags.runtime,
  });
  const state = result.released ? 'released' : result.released === false ? 'draft' : 'release unknown';
  process.stdout.write(`${result.type} ${result.name}  version=${result.version}  ${result.existing ? 'existing ' : ''}${state}\n`);
  if (dryRun) showDefinition(result.definition, headers);
  for (const file of result.changes ?? []) process.stdout.write(`  ${file.change}  ${redact(file.path, headers)}\n`);
  for (const file of result.ignored) process.stdout.write(`  ignored  ${redact(file, headers)}\n`);
}

async function manage(action, args, flags, { profile, client, cache }) {
  const command = cliCommand({ root: ROOT });
  const store = new KitStore(client, { cacheDir: cache.cacheDir, command });
  const warn = message => process.stderr.write(redact(failure(message), profile.headers) + '\n');
  const [first, dir] = args;
  if (action === 'publish') {
    const dryRun = flags['dry-run'] ?? false;
    process.stdout.write(`${dryRun ? 'Dry run' : 'Publishing'} ${profile.baseUrl}\n`);
    if (first !== undefined) {
      await publish(store, first, flags, dryRun, profile.headers);
      return 0;
    }
    const rows = await seedKit(store, { dryRun });
    for (const row of rows) report(row, profile.headers);
    return rows.some(row => row.action === 'failed') ? 1 : 0;
  }

  if (action === 'release' || action === 'retire') {
    const change = action === 'release' ? { name: versionItem(first), version: first } : { name: first, retire: true };
    process.stdout.write(`${action === 'release' ? 'Releasing on' : 'Retiring on'} ${profile.baseUrl}\n`);
    const [row] = await store.setReleases([change], flags.reason);
    const state = row.retired ? 'retired' : `released  version=${row.after}`;
    process.stdout.write(`${row.name} ${state}${row.unchanged ? '  unchanged' : ''}\n`);
    return 0;
  }

  const kit = new Kit({ store, command, profile, dir: path.join(cache.dir(), 'kit') });
  if (action === 'list') {
    const { items, note, problems } = await kit.find({ query: first, type: flags.type });
    for (const { name, type, source, version, description } of items) {
      process.stdout.write(`${name}  ${type}  ${source}  ${version}  ${redact(description, profile.headers)}\n`);
    }
    if (note) warn(note);
    for (const { name, problem } of problems) warn(`${name}: ${failure(problem)}`);
    return problems.length ? 1 : 0;
  }

  const result = await kit.load({ name: first, version: flags.version, editDir: dir, review: true });
  process.stdout.write(`${result.type} ${result.name}  ${result.source}  version=${result.version}  dir=${result.dir}\n`);
  showDefinition(result.definition, profile.headers);
  if (result.note) warn(result.note);
  for (const warning of result.warnings) warn(warning);
  return 0;
}

export async function run(argv) {
  const action = argv[0];
  if (action === '--help' || action === '-h') {
    process.stdout.write(USAGE);
    return 0;
  }
  if (!Object.hasOwn(options, action)) return usage();
  const spec = { ...options[action], profile: string, base: string, help: { type: 'boolean', short: 'h' } };
  let parsed;
  try {
    parsed = parseArgs({ args: argv.slice(1), options: spec, allowPositionals: true, tokens: true });
  } catch {
    return usage();
  }
  const { values, positionals, tokens } = parsed;
  if (values.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  const seen = new Set();
  for (const token of tokens) {
    if (token.kind !== 'option' || spec[token.name].multiple) continue;
    if (seen.has(token.name)) return usage(`Give --${token.name} only once.`);
    seen.add(token.name);
  }
  const problem = validate(action, positionals, values);
  if (problem) return usage(problem);

  let target;
  try {
    target = openTarget({ base: values.base, profile: values.profile });
  } catch (error) {
    // The JSON parser may quote fragments of the config, including secrets.
    const message = error.message.replace(/is not valid JSON:[\s\S]*/, 'is not valid JSON');
    process.stderr.write(`Check the MCP profile configuration. ${message}\n`);
    return 1;
  }
  const { profile } = target;
  const url = URL.canParse(profile.baseUrl) && new URL(profile.baseUrl);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || /[?#\r\n]/.test(profile.baseUrl)) {
    process.stderr.write('Use an HTTP(S) base URL without credentials, query or fragment.\n');
    return values.base ? 2 : 1;
  }

  try {
    return await manage(action, positionals, values, target);
  } catch (error) {
    process.stderr.write(`Cannot ${action}. ${redact(failure(error.message), profile.headers)}\n`);
    return 1;
  }
}
