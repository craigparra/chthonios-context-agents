import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Writes a fake CLI into a temp folder to put first on PATH. It appends its argv (one line per call)
// to a log file and exits with `exits[<first two args joined by a space>]`, else `exit`.
export function fakeBin(name = 'claude', { exit = 0, exits = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chth-ctx-bin-'));
  const logFile = path.join(dir, `${name}.log`);
  const cases = Object.entries(exits).map(([k, v]) => `  "${k}") exit ${v};;`).join('\n');
  const script = `#!/bin/sh
echo "$@" >> '${logFile}'
case "$1 $2" in
${cases}
esac
exit ${exit}
`;
  fs.writeFileSync(path.join(dir, name), script, { mode: 0o755 });
  return { dir, log: () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean) : []) };
}

// Runs fn with PATH set to the given folders only (plus /usr/bin:/bin for sh), restoring it after.
export async function withPath(dirs, fn) {
  const saved = process.env.PATH;
  process.env.PATH = [...dirs, '/usr/bin', '/bin'].join(path.delimiter);
  try {
    return await fn();
  } finally {
    process.env.PATH = saved;
  }
}
