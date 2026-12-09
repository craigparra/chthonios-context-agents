# @chthonios/context-agents

Skills and an MCP server for agents that turn a corpus into curated, scored chthonios context Statements, or read a context graph back. They need a chthonios service with the context pack (`chthonios-context`) loaded, and for scoring, its eval deployment.

The package installs four skills (`chth-ctx-extract-contract`, `chth-ctx-corpus-to-statements`, `chth-ctx-graph-view`, `chth-ctx-neo4j-export`) and registers the MCP server `chthonios-context` for Claude Code, Codex and OpenCode. The skills call the package's own commands (`extract`, `terms`, `check`, `render`, `neo4j`), so Node 20 or later is all they need. macOS and Linux only; on Windows, use WSL.

## Install

```sh
npx @chthonios/context-agents@next
```

It asks which harnesses (`claude`, `codex`, `opencode`) and which scope, shows the plan, and applies it after you confirm. The same without prompts:

```sh
npx @chthonios/context-agents@next install --harness claude,codex --scope project --yes
```

| Flag | Meaning |
|---|---|
| `--harness a,b` | `claude`, `codex`, `opencode`, comma separated |
| `--scope` | `project` or `global`. Default: `project` when the current directory itself contains `.git`, else `global`. From a subfolder of a repository the default is `global`: run from the repository root or give `--scope project` |
| `--profile <name>` | Pins the MCP server (and the skills' commands) to a profile of the profile config |
| `--yes`, `-y` | No prompts |
| `--adopt` | Overwrite skill folders or entries that exist but are not in the manifest, and record them |
| `--dry-run` | Print the plan and change nothing |

Non-interactively (or with `--yes`), `--harness` and `--scope` are required, unless the project's `.chthonios-context.json` is committed: then `install` uses its harnesses and profile (an interactive install with no flags, run where the default scope is global, also follows the global manifest if one exists), so a teammate who clones the repository runs `npx @chthonios/context-agents@next install --yes`. If that manifest was written by another version, `install` runs that version (`npx -y @chthonios/context-agents@<version>`); use `update` to move to the current one. A global install has no such pin: it installs the running version.

### Project scope

A project install writes, in the project, and you commit all of it:

- `.claude/skills/chth-ctx-*` for Claude (also read by OpenCode), `.agents/skills/chth-ctx-*` for Codex (also read by OpenCode); OpenCode alone gets `.opencode/skills/`
- `.mcp.json` (Claude), `.codex/config.toml` (Codex; a managed block), `opencode.json` or `opencode.jsonc` (OpenCode), each with the entry `chthonios-context` (`npx -y @chthonios/context-agents@<version> mcp`, plus `--profile <name>` if given)
- `.chthonios-context.json`, the manifest of what was installed, with a hash of each skill folder

Nothing is added to `.gitignore`. Other entries in those config files are left as they are.

Codex loads `.codex/config.toml` only for trusted projects: trust the project in Codex. If all three harnesses are chosen, OpenCode may list each skill twice, because it reads both skill folders.

### Global scope

Skills go to the harnesses' user folders (`~/.claude/skills`, `~/.agents/skills`, or `~/.config/opencode/skills` for OpenCode alone) and the server to their user configs (Claude through `claude mcp add --scope user`; if the `claude` command is not on the PATH, the installer prints the command to run). The manifest is `${XDG_CONFIG_HOME:-~/.config}/chthonios-context/manifest.json`. Installing in both scopes makes a harness see each skill twice; the installer warns.

## Update, uninstall, status

```sh
npx @chthonios/context-agents@next update      # re-render the skills and entries at the running version
npx @chthonios/context-agents@next uninstall          # remove what the manifest lists
npx @chthonios/context-agents@next status             # per entry: ok, modified or missing
```

`update` and `uninstall` take `--scope`, `--yes` and `--dry-run`; `update` also takes `--adopt`. `status` takes no options (other than `--help`, as each of these commands does) and lists every installed scope. A skill folder you edited is kept, not deleted, unless you confirm. Uninstall removes only our entries and leaves the rest of each config file untouched.

## The service and profiles

The MCP server and the commands read their servers (base URL, auth headers) from the profile config `~/.config/chthonios-mcp/config.json` (or `$CHTHONIOS_MCP_CONFIG`), described in [`docs/mcp.md`](docs/mcp.md). Install never overwrites it; interactively it offers to create one with a `local` profile. Without one, the base URL is `http://localhost:8080/iac`. The commands also take `--base` or `CHTHONIOS_BASE`; a profile's headers are sent only when that base is the profile's own `baseUrl`, so credentials never go to another server.

## Developing here

`npm install && npm test`; `npm run dev:skills` renders the skills into `.claude/skills/`. See [`AGENTS.md`](AGENTS.md).

## Publishing patches

Publish the initial version from an authenticated terminal with `npm publish --access public --tag next`. In the npm package settings for `@chthonios/context-agents`, add a GitHub Actions trusted publisher for owner `craigparra`, repository `chthonios-context-agents`, and workflow `npm-patch.yml`. Leave the environment blank and enable direct publishing. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)

Each push to `main` queues a patch release under `next`. The workflow adds its run number to the patch in `package.json`, runs the tests, and publishes the resulting tarball. Rerunning an older release preserves a newer `next` tag.

### Integration contract extraction

Use the installed `chth-ctx-extract-contract` skill for OpenAPI 3.0/3.1 and WSDL 1.1 contracts. From the corpus root, `chth-ctx extract source/orders.wsdl` prints a JSON inventory with source locations and local schema dependencies. The skill uses the existing MCP vocabulary and curation tools to turn the inventory and integration evidence into Statements.
