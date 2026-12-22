import { install, list, remove, status } from '../praxis/praxis.js';
import { openTarget, parseToolArgs } from '../tools/runtime.js';

const USAGE = `usage: chth-ctx praxis [--base URL] [--profile NAME] install DIR [--dry-run]
       chth-ctx praxis [--base URL] [--profile NAME] list
       chth-ctx praxis [--base URL] [--profile NAME] status NAME
       chth-ctx praxis [--base URL] [--profile NAME] remove NAME
A praxis is one area of agent work. install applies its routes and rules from a folder, then the Praxis, and refuses
while a kit item it uses is unreleased or a route of the same name belongs to something else. It never publishes or
releases a kit item. remove deletes its routes, rules and Praxis, and leaves the kit.
`;

const ARITY = { install: 1, list: 0, status: 1, remove: 1 };

export async function run(argv) {
  if (argv[0] === '--help' || argv[0] === '-h') {
    process.stdout.write(USAGE);
    return 0;
  }
  let parsed;
  try {
    parsed = parseToolArgs(argv, { allowPositionals: true, options: { 'dry-run': { type: 'boolean', default: false } } });
  } catch (e) {
    process.stderr.write(`praxis: ${e.message}\n${USAGE}`);
    return 2;
  }
  const { values, positionals: [sub, ...rest] } = parsed;
  if (!(sub in ARITY) || rest.length !== ARITY[sub] || (values['dry-run'] && sub !== 'install')) {
    process.stderr.write(USAGE);
    return 2;
  }
  const out = (o) => process.stdout.write(JSON.stringify(o, null, 1) + '\n');
  try {
    const { client } = openTarget({ base: values.base, profile: values.profile });
    if (sub === 'list') {
      out(await list(client));
      return 0;
    }
    if (sub === 'status') {
      const s = await status(client, rest[0]);
      out(s);
      return s.installed && s.uses.every((u) => u.released) ? 0 : 1;
    }
    const r = sub === 'install' ? await install(client, rest[0], { dryRun: values['dry-run'] }) : await remove(client, rest[0]);
    if (!r.ok) {
      process.stderr.write(`praxis: ${r.message}\n`);
      return 1;
    }
    if (sub === 'install') {
      const { plan } = r;
      out({ praxis: plan.name, ...(r.dryRun && { dryRun: true }),
        apply: plan.apply.map((d) => `${d.kind} ${d.metadata.namespace}/${d.metadata.name}`),
        remove: plan.remove.map((d) => `${d.kind} ${d.name}`) });
    } else out({ removed: r.removed.map((d) => `${d.kind} ${d.name}`) });
    return 0;
  } catch (e) {
    process.stderr.write(`praxis: ${e.message}\n`);
    return 1;
  }
}
