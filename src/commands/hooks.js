import { startHooks } from '../hooks/start.js';
import { loadConfig } from '../mcp/config.js';
import { makeCtxFor } from '../mcp/server.js';

// Internal SessionStart helper. Never parse event input, accept a base override or echo diagnostics.
export async function run([action, ...argv]) {
  if (action !== 'start' || (argv.length && !(argv.length === 2 && argv[0] === '--profile' && argv[1]
      && !argv[1].startsWith('-')))) return 2;
  let snapshot;
  try {
    process.umask(0o077);
    snapshot = await startHooks(makeCtxFor(loadConfig({ argv }))());
  } catch {
    snapshot = { skills: [], handlers: [], reason: 'unavailable' };
  }
  await new Promise(resolve => process.stdout.write(JSON.stringify(snapshot) + '\n', resolve));
  return 0;
}
