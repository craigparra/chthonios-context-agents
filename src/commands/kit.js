import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { cliCommand } from '../kit/files.js';
import { seedKit } from '../kit/seed.js';
import { KitStore } from '../kit/store.js';
import { openTarget } from '../tools/runtime.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const USAGE = `usage: chthonios-context-agents kit publish [--dry-run] [--profile NAME] [--base URL]

Publish the packaged skills and release new items or upgrades of earlier seeds.
  --dry-run       Preview without writing to the service
  --profile NAME  Select a configured server profile
  --base URL      Override CHTHONIOS_BASE and the profile's server
  --help, -h      Show this help
`;

function usage() {
  process.stderr.write(USAGE);
  return 2;
}

// HTTP errors can contain reflected credentials in the URL, body or fetch diagnostic.
function failure(detail) {
  const http = /^(GET|POST) .*? -> (\d{3})?/.exec(detail);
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
  return text.replace(/[\r\n]+/g, ' ');
}

function report({ name, action, before, version, detail }, headers) {
  const current = before ?? (action === 'failed' ? 'unknown' : 'none');
  let line = `${name} ${action}  current=${current}  proposed=${version}`;
  if (detail) line += '  ' + (action === 'failed' ? failure(detail) : detail);
  if (action === 'diverged') line += '  Review and merge the candidate before using release_skill.';
  process.stdout.write(redact(line, headers) + '\n');
}

export async function run(argv) {
  const publish = argv[0] === 'publish';
  let values;
  try {
    ({ values } = parseArgs({
      args: publish ? argv.slice(1) : argv,
      options: {
        help: { type: 'boolean', short: 'h' },
        'dry-run': { type: 'boolean' },
        profile: { type: 'string' },
        base: { type: 'string' },
      },
    }));
  } catch {
    return usage();
  }
  if (values.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (!publish || values.profile === '' || values.base === '') return usage();

  let target;
  try {
    target = openTarget({ base: values.base, profile: values.profile });
  } catch (error) {
    // The JSON parser may quote fragments of the config, including secrets.
    const message = error.message.replace(/is not valid JSON:[\s\S]*/, 'is not valid JSON');
    process.stderr.write(`Check the MCP profile configuration. ${message}\n`);
    return 1;
  }
  const { profile, client, cache } = target;
  const url = URL.canParse(profile.baseUrl) && new URL(profile.baseUrl);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    process.stderr.write('Use an HTTP(S) base URL without credentials, query or fragment.\n');
    return values.base ? 2 : 1;
  }

  const dryRun = values['dry-run'] ?? false;
  process.stdout.write(`${dryRun ? 'Dry run' : 'Publishing'} ${redact(profile.baseUrl, profile.headers)}\n`);
  const store = new KitStore(client, { cacheDir: cache.cacheDir, command: cliCommand({ root: ROOT }) });
  let rows;
  try {
    rows = await seedKit(store, { dryRun });
  } catch (error) {
    process.stderr.write(`Cannot publish the packaged skills. ${redact(error.message, profile.headers)}\n`);
    return 1;
  }
  for (const row of rows) report(row, profile.headers);
  return rows.some((row) => row.action === 'failed') ? 1 : 0;
}
