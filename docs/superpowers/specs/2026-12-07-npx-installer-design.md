# `npx @chthonios/context-agents`: install the skills and MCP server into agent harnesses

Status: design, awaiting approval · 2026-12-07

## Intent

Today, using the chthonios context skills and the MCP server means cloning this repository, building a Python virtualenv by hand, pointing each harness at absolute paths, and doing it all again for each harness. The goal is one command that installs, updates and removes the whole toolkit in Claude Code, Codex and OpenCode, for the user (global) or for one project. Prior art: spec-kit, OpenSpec and superpowers, which manage a plugin's lifecycle in the target harness without the user editing config by hand.

## Goals

- `npx @chthonios/context-agents` installs the three skills (`corpus-to-statements`, `graph-view`, `neo4j-export`) and the MCP server into the harnesses the user picks.
- The installer detects which harnesses are present. The user picks from a checklist: detected ones are pre-ticked, missing ones are shown as "not detected". Flags skip the prompts.
- Two scopes: **global** (the user's account) and **project** (the current directory).
- Full lifecycle: `install`, `update`, `uninstall`, `status`.
- Everything is namespaced:
  - skills as `chth-ctx-<skill>`
  - the MCP server as `chthonios-context`, so its tools appear as e.g. `mcp__chthonios-context__apply`
- **Node 20 is the only prerequisite.** The Python scripts are ported to Node, so no Python and no virtualenv are needed.

## Non-goals

- Harness-native plugin channels (the Claude plugin marketplace, the OpenCode JS plugin API). The adapter layout leaves room to add a Claude-native plugin later.
- Harnesses beyond the three. Adding one means writing one adapter.
- Managing the chthonios service, the context pack, or Neo4j.
- Moving or renaming the existing MCP profile config (`~/.config/chthonios-mcp/config.json`).

## Anti-goals (failure even if it "works")

- Clobbering or reformatting a user's harness config. Every write must change only our own entry and leave everything else byte-for-byte as it was, including comments in TOML and JSONC.
- Leaving orphans: after `uninstall`, no skill folder, config entry or manifest of ours may remain.
- Different behaviour or naming between harnesses.
- A partially applied install that the user can't see or roll back.

## Constraints and facts found

- **MCP server** (`mcp/`): plain Node 20, ESM. Dependencies: `@modelcontextprotocol/sdk`, `yaml`, `zod`. It is currently registered under the key `chthonios` and configured by profiles in `~/.config/chthonios-mcp/config.json` (`mcp/README.md`).
- **Skill scripts**: about 1,480 lines of Python. Their command-line arguments are listed below.
  - `corpus-to-statements`: `terms.py` (`search`, `get`, `props`), `check.py`, `chthonios_api.py`
  - `graph-view`: `render.py`, plus `assets/template.html` and the vendored cytoscape JS
  - `neo4j-export`: `load.py`, `mapping.py`
  - Outside packages and their Node equivalents: `pyyaml` → `yaml`, `jsonschema` + `referencing` (Draft 2020-12) → `ajv/dist/2020`, `neo4j` → `neo4j-driver`.
  - `chthonios_api.py` duplicates `mcp/src/{client,cache,catalogue}.js`.
  - About 600 lines of Python tests, with a fake service in `tests/fake_server.py`. `mcp/test/fake-server.js` already exists.
- **Harness locations**, checked against current docs (2026-12). Verify against the installed versions during the build.

  | Harness | Skills (global / project) | MCP (global / project) |
  |---|---|---|
  | Claude Code | `~/.claude/skills/` / `.claude/skills/` | `claude mcp add --scope user` (in `~/.claude.json`) / `.mcp.json` |
  | Codex | `~/.agents/skills/` (`$CODEX_HOME/skills` is deprecated) / `.agents/skills/` | `[mcp_servers.<name>]` in `~/.codex/config.toml` (also `codex mcp add`) / `.codex/config.toml` (needs the project to be trusted) |
  | OpenCode | `~/.config/opencode/skills/` / `.opencode/skills/` | `mcp.servers.<name>` in `~/.config/opencode/opencode.json(c)` / `opencode.json(c)` or `.opencode/opencode.json(c)` |

- **Skill folders overlap between harnesses.** OpenCode also reads `~/.claude/skills`, `~/.agents/skills`, `.claude/skills` and `.agents/skills`. Codex and OpenCode share `.agents/skills`. Naive copying would show OpenCode the same skill twice.
- The repo's own `.mcp.json` and the `.claude/skills` link are for development here and stay as they are, apart from the server key rename below.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | One npm package. A per-harness adapter copies the skills into the harness's skills folder and edits its MCP config. A manifest records what was written, for `update` and `uninstall`. | Same behaviour and naming everywhere, and global and project scopes work the same way. Updates happen only when the user runs `update`. |
| B | A native plugin per harness (Claude marketplace, etc.), as superpowers does | The harness handles updates, but there are three distribution channels to maintain, project scope behaves differently in each, and the naming isn't consistent |
| C | A Claude-native plugin plus copying for Codex and OpenCode | `/plugin update` for Claude users, but two install paths to test and naming that differs between harnesses |

The user chose **A**. The deciding reasons: consistent namespacing, and global and project installs that work the same way in every harness.

## Decisions made in conversation

- Approach A.
- The user picks harnesses from a list of detected candidates. Flags allow scripted use.
- **Clean install.** Earlier hand-made setups (old server key, unprefixed skills) are not migrated or detected.
- **In a project install, everything is committed**: the skill folders, the harness config edits (`.mcp.json`, `.codex/config.toml`, `opencode.json(c)`) and `.chthonios-context.json`. Teammates get the tools when they pull. For them, `install` checks the files and does nothing when they match. The installer adds nothing to `.gitignore`. Content hashes are computed with LF line endings, so git's line-ending conversion doesn't show up as drift.
- **Running everything through `npx -y …@<version>` is acceptable.** The knowledge server needs the network anyway. There is no offline or local-path mode.
- **macOS and Linux only. Never Windows**: Windows users can use WSL. No `cmd /c` entries, no Windows paths, POSIX shell in the skill text.
- The Python scripts are ported to Node, which removes the Python prerequisite. (The fallback, detecting Python and refusing to install without it, is not needed.)
- Updates happen by re-running the command. A project install records its version in a committed manifest, so teammates who run `install` get the same version. *(Claude proposed this; the user accepted it.)*
- Namespace: `chthonios-context`, short form `chth-ctx`.

## Design

### Package

The repository becomes a single npm package, **`@chthonios/context-agents`**. `mcp/` is folded into it, so the MCP server, the skill tools and the installer share one client, one cache and one config.

```
package.json            name @chthonios/context-agents, bin: chthonios-context-agents, chth-ctx
bin/cli.js              subcommand dispatch
src/mcp/                the current mcp/src (server, client, cache, catalogue, config, tools)
src/tools/              terms, check, render, neo4j (ports of the Python scripts)
src/install/            detect, prompts, manifest, adapters/{claude,codex,opencode}.js
skills/<skill>/         SKILL.md and references (eval.md, patterns.md), no scripts
assets/graph-view/      template.html and the vendored JS
test/                   node --test, including the ported Python tests
```

Subcommands:

| Command | Does |
|---|---|
| `install` (the default with no subcommand) | Detect, prompt, write, record the manifest |
| `update` | Re-install the version that is running now over what the manifest lists, then rewrite the manifest |
| `uninstall` | Remove everything the manifest lists, then the manifest itself |
| `status` | Show what is installed where, the version, and any drift (files or entries changed or missing) |
| `mcp` | Run the MCP server (stdio); this is what the harnesses launch |
| `terms`, `check`, `render`, `neo4j` | The skill tools. Same arguments and output as the Python scripts |

Flags: `--harness claude,codex,opencode`, `--scope global|project`, `--yes` (accept the defaults without prompting), `--dry-run` (print the plan and write nothing). Without a TTY, `--harness` and `--scope` are required.

### The skill tools (ported from Python)

- Each tool keeps its Python counterpart's command-line arguments, defaults, exit codes and output, so the skill text barely changes. `--base` resolves as before: `--base`, then `CHTHONIOS_BASE`, then `http://localhost:8080/iac`.
- `chthonios_api.py` is replaced by the MCP server's `client`, `cache` and `catalogue` modules. There is one cache directory and one way of building the catalogue. The behaviour from the latest commit (b361e54) must survive: the cache expires, it is keyed by the reference namespaces, and an empty catalogue is never cached.
- The tools may also read a profile from `~/.config/chthonios-mcp/config.json` (`--profile`), so they work against servers that need auth headers.
- The Python tests are ported to `node --test` against `test/fake-server.js` (extended where needed). `test_load.py` still needs `NEO4J_TEST_URI`.
- The Python files and tests are deleted once the Node ports pass the ported tests.

### How the skills call the tools

The installed `SKILL.md` replaces the `.venv/bin/python …` shell functions with:

```sh
terms() { npx -y @chthonios/context-agents@<version> terms --base "$BASE" "$@"; }
```

The installer fills in `<version>` at install time, so the code matches the installed skill text. The skill sources in the repo carry a placeholder (`{{VERSION}}`). The MCP-or-script table in `corpus-to-statements` stays as it is.

### Naming

- Skill folder and frontmatter `name`: `chth-ctx-corpus-to-statements`, `chth-ctx-graph-view`, `chth-ctx-neo4j-export`. Cross-references between skills are rewritten to the prefixed names at install time.
- MCP server key: `chthonios-context`. The repo's own `.mcp.json` is renamed to match, and so are references to `chthonios` in the docs and skills (e.g. "if the `chthonios` MCP server is connected").

### Detection and prompts

- A harness counts as detected if its CLI is on `PATH` (`claude`, `codex`, `opencode`) or its home folder exists (`~/.claude`, `~/.codex` or `$CODEX_HOME`, `~/.config/opencode`).
- The prompts:
  1. Scope. The default is project when the current directory is a git repo, global otherwise.
  2. A checklist of harnesses.
  3. A summary of the files and entries that will be written.
  4. Confirm.
- If `~/.config/chthonios-mcp/config.json` does not exist, the installer offers to create it with one `local` profile and a base URL it asks for. It never overwrites an existing one.

### Adapters

Each adapter implements `detect()`, `plan(scope) → [actions]`, `apply(actions)`, `remove(entries)` and `verify(entries)`. There are two kinds of action:

- **skill-dir**: copy a rendered skill folder to a target path.
- **mcp-entry**: add or remove our server entry in one config file, or through the harness's CLI.

MCP entry, in each harness's own format:
`command: npx`, `args: ["-y", "@chthonios/context-agents@<version>", "mcp"]`.

Config edits:

- **Claude, global**: through `claude mcp add --scope user` / `claude mcp remove --scope user`. The installer never edits `~/.claude.json` directly. If the CLI is missing, it reports the global MCP step as skipped and prints the command for the user to run.
- **Claude, project**: `.mcp.json`. Parse, add or remove our key, keep every other key.
- **Codex**: a TOML edit that touches only the `[mcp_servers.chthonios-context]` table and preserves the rest of the file, comments included. For a project install, the installer says that Codex must trust the project before it loads `.codex/config.toml`.
- **OpenCode**: a JSONC edit (e.g. `jsonc-parser`'s `modify`), preserving comments. If both a `.json` and a `.jsonc` file exist, it writes to whichever one already exists, preferring `.jsonc`.

**Skill-folder overlap.** The installer computes the set of skill folders over all selected harnesses before writing:

- Claude → `.claude/skills`
- Codex → `.agents/skills`
- OpenCode → reuses a folder already selected for Claude or Codex, because it reads both. It writes `.opencode/skills` (or `~/.config/opencode/skills`) only when it is the only harness selected.
- If Claude and Codex are both selected, OpenCode can see the same skill in two folders. The builder checks how OpenCode handles same-name skills. If it doesn't de-duplicate cleanly, the installer warns and records it in `status`.

### Manifest

- Global: `${XDG_CONFIG_HOME:-~/.config}/chthonios-context/manifest.json`
- Project: `.chthonios-context.json` at the project root, meant to be committed.

Contents: `version`, `scope`, `harnesses`, and `entries`. Each entry records the harness, its type (`skill-dir` | `mcp-entry`), the path or config file and key, and a content hash for skill folders.

- **`update`** re-plans from the manifest's harnesses and scope with the running version, applies the plan, removes entries that are no longer planned, and rewrites the manifest.
- **`install`** in a project that already has a manifest uses the manifest's version (`npx @chthonios/context-agents@<that version>` re-execs if the running version differs) and its harnesses, unless flags override them.
- **`uninstall`** removes only what the manifest lists. If a skill folder's hash doesn't match, it asks before deleting, or keeps the folder under `--yes`.

### Safety

- Everything is planned first, then applied. With `--dry-run` it stops after printing the plan.
- Every config file is backed up before it is edited (`<file>.chth-ctx.bak`, deleted after a successful write). On failure, the installer restores the files it has already changed in this run and exits non-zero.
- The installer never writes outside the target harness folders, the manifest path and the MCP profile config. It needs no `sudo` and runs no `postinstall` scripts.

### Conflicts and legacy setups *(Claude's call)*

- **Unmanaged existing items.** If `plan()` finds a `chth-ctx-*` folder or a `chthonios-context` entry that the manifest doesn't list, it stops, lists the items, and offers **adopt** (overwrite and record them) or **abort**. Under `--yes` it aborts unless `--adopt` is also given.
- **Legacy names are out of scope.** The user decided to assume a clean install, so the old `chthonios` key and unprefixed skill folders are ignored. This repo's own `.mcp.json` is renamed by hand as part of this work.
- **Global and project both installed.** `install` and `status` warn that the harness will see each skill and server twice, and name the other scope's manifest. The installer does not block it.

### Server profile *(Claude's call)*

`install --profile <name>` (optional) adds `--profile <name>` to the MCP entry's args and to the skills' tool calls, and records it in the manifest. Without it, the profile config's own default applies, as it does today.

### Developing in this repo *(Claude's call)*

`npm run dev:skills` renders the skills into the repo's `.claude/skills` (replacing the current link, and gitignored) using the local `bin/cli.js` instead of `npx …@<version>`. `.mcp.json` points at `node bin/cli.js mcp`. AGENTS.md documents this.

## Left to the builder

- The prompt library (`@clack/prompts` or `@inquirer/prompts`) and the TOML edit strategy. Requirement: comments and formatting outside our table survive.
- How to fold `mcp/` in (move it, or set up npm workspaces), as long as one package is published.
- The exact format of the `status` output.
- Whether `neo4j-driver` is a regular or an optional dependency. If optional, the `neo4j` tool must give a clear error when the driver is missing.
- The order of the work. Suggested: port the tools and their tests; merge the package; build the installer core and manifest; then the Claude, Codex and OpenCode adapters; then the README and AGENTS.md.

## Open items for the user

- The npm scope `@chthonios` must exist and be publishable. CI publishing is out of scope for this design.
