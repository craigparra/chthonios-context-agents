import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Writes a fake CLI into a temp folder to put first on PATH. It appends its argv (one line per call)
// to a log file and exits with `exits[<first two args joined by a space>]`, else `exit`.
// With `stateful` (a fake `claude`), `mcp add/remove/get` share a state file: add fails if the name exists,
// remove and get fail if it doesn't, and get prints "Command:" and "Args:" lines like the real CLI.
export function fakeBin(name = 'claude', { exit = 0, exits = {}, stateful = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chth-ctx-bin-'));
  const logFile = path.join(dir, `${name}.log`);
  const stateFile = path.join(dir, `${name}.state`);
  const cases = Object.entries(exits).map(([k, v]) => `  "${k}") exit ${v};;`).join('\n');
  const state = stateful ? `  "mcp add") [ -f '${stateFile}' ] && { echo "already exists" >&2; exit 1; }
    cmd="\${7}"; shift 7; printf '%s\\n%s\\n' "$cmd" "$*" > '${stateFile}'; exit 0;;
  "mcp remove") [ -f '${stateFile}' ] || { echo "no such server" >&2; exit 1; }
    rm -f '${stateFile}'; exit 0;;
  "mcp get") [ -f '${stateFile}' ] || exit 1
    { read c; read a; } < '${stateFile}'; printf '%s:\\n  Command: %s\\n  Args: %s\\n' "$5" "$c" "$a"; exit 0;;` : '';
  const script = `#!/bin/sh
echo "$@" >> '${logFile}'
case "$1 $2" in
${cases}
${state}
esac
exit ${exit}
`;
  fs.writeFileSync(path.join(dir, name), script, { mode: 0o755 });
  const read = () => (fs.existsSync(stateFile) ? fs.readFileSync(stateFile, 'utf8').split('\n') : null);
  return {
    dir,
    log: () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean) : []),
    // The registered server as { command, args: string } or null.
    state: () => { const l = read(); return l ? { command: l[0], args: l[1] } : null; },
  };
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
