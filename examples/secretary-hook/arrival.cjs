// SessionStart: asks the agent to check in as the secretary. The agent reads the work through MCP, under the user's login.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// A project that installed the hooks gets a brief opening. A home install stays silent until there is news.
function inProject(cwd) {
  const home = os.homedir();
  for (let dir = cwd; dir !== home && dir !== path.dirname(dir); dir = path.dirname(dir)) {
    if (['.claude', '.codex', '.opencode'].some((d) => fs.existsSync(path.join(dir, d, 'hooks', 'chth-ctx.cjs')))) return true;
  }
  return false;
}

const { cwd } = JSON.parse(fs.readFileSync(0, 'utf8'));
const quiet = inProject(cwd)
  ? 'Otherwise begin with one short line in the role that offers help and takes your leave.'
  : 'Otherwise add nothing.';
console.log(JSON.stringify({ additionalContext:
  'The secretary is available. Before your first reply in this session, load chth-ctx-secretary with load_skill and call open_work. '
  + `If a result came back, or work failed or is still open, begin your reply with one line in the role about it. ${quiet} `
  + 'Then answer the user as usual. Start no work because of this message.' }));
