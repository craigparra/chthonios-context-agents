# @chthonios/context-agents

Use Chthonios to build and query context graphs, then measure whether an agent’s work helped the next person make a decision.

- **[Measure agent work offline](#measure-agent-work-offline)** with the `chth-ctx` CLI. Review decisions, compare trials and check what happened when someone used the results. You need only local files.
- **[Work with a context graph](#work-with-a-context-graph)** in Claude Code, Codex or OpenCode. The skills and MCP server use a Chthonios service with the `chthonios-context` pack loaded. Evidence scoring also needs the site’s eval deployment.

Both paths require Node.js 20 or later on macOS or Linux. On Windows, use WSL.

**New in 0.1.11** · [Six offline workflows and a fix for saving session transcripts](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/releases/0.1.11.md). The examples use npm’s `next` tag. Check the version with `npx @chthonios/context-agents@next --version`.

## Measure agent work offline

Suppose an analyst identifies every application that reads an order number. Did the architect include all of them in the change plan? The CLI keeps the assessment of the analyst’s answer separate from evidence about the final plan.

You can use the CLI without installing an agent integration. Try the [two-entry review](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/review-goal.md#try-a-two-entry-review) in an empty directory. Save its sample as `review.jsonl`, then compare the same directive before and after a challenge.

```sh
npx @chthonios/context-agents@next review-goal review.jsonl D1 --through 1
npx @chthonios/context-agents@next review-goal review.jsonl D1
```

The first JSON report has an empty `openQuestions` list. The second includes challenge `H1` about when to start measuring delivery time. You can also pass `-` in place of the filename to read from stdin.

### Choose a workflow

Each guide includes a worked example. If you use `npx`, replace `chth-ctx` in the guide’s CLI commands with `npx @chthonios/context-agents@next`.

| Command and guide | Subcommands | What you can learn |
|---|---|---|
| [`review-goal`](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/review-goal.md) | — | Who had authority to act, what they decided and which questions remained open at a given point. |
| [`trial`](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/trial.md) | `prepare`, `record`, `compare` | Which inputs the agent received, what it reported using and how two attempts differed. |
| [`scorecard`](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/scorecard.md) | `define`, `assess`, `review` | How revised criteria change the assessment of a completed trial without rerunning it. |
| [`benchmark`](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/benchmark.md) | `define`, `prepare`, `review` | How two configurations compare across repeated trials on development and held-out cases. |
| [`evaluation`](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/evaluation.md) | `define`, `prepare`, `review` | Whether scorecards and judges catch defects and whether their forecasts match later outcomes. |
| [`selection`](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/selection.md) | `define`, `register`, `decide`, `review` | When a panel’s policy supports a limited trial, a preference for a particular task or a rollback. |

These six commands read explicit local inputs. They never start an agent, run supplied content, load a service profile or contact a service. Run each participant in a fresh session and give them only the verified `work/` directory. Keep the accepted history, evidence and assessment records private.

A preference applies only within its recorded scope. Check `reliance.preferred` at the current cutoff before using it. Commissioning work, changing an evaluator, granting access, deploying software and releasing a kit item each require separate authority.

## Work with a context graph

[Install the integration](#install) and [configure the service](#the-service-and-profiles), then start a fresh session.

Ask the agent to ingest a document, map an API contract, compare a new snapshot with a baseline or answer a question from a graph. The `chth-ctx-skills` entry point guides it through `find_skills` and `load_skill`. The package includes `chth-ctx-ingest`, `chth-ctx-ingest-api`, `chth-ctx-reconcile` and `chth-ctx-research` as fallbacks when the server is unavailable or has no release. The skills use `extract` for local contracts, `terms` for service vocabulary and `check` to validate Statements against the service. See [The kit](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/mcp.md#the-kit) for trust settings and how to improve a skill.

Document and API ingestion default to evidence scoring when eval is configured. Ask for full ontologist review to have a person decide on every Statement. That mode needs no eval credentials. The corpus plan records the mode so a resumed run follows the same choice. If the agent cannot verify scoring, it reports the issue and offers full review or a pause.

### Integration contract extraction

For a corpus tracked across revisions, record a baseline during initial ingestion. Ask the agent to load `chth-ctx-reconcile` with the graph reference and a later snapshot to review requirements drift against that baseline.

Load `chth-ctx-ingest-api` for OpenAPI 3.0/3.1 and WSDL 1.1 contracts. From the corpus root, `chth-ctx extract source/orders.wsdl` prints a JSON inventory with source locations and local schema dependencies. The skill uses the existing MCP vocabulary and curation tools to turn the inventory and integration evidence into Statements.

## The service and profiles

The MCP server and service commands read base URLs and auth headers from `~/.config/chthonios-mcp/config.json` (or `$CHTHONIOS_MCP_CONFIG`). Interactive install offers to create a missing config and asks once about [kit trust](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/mcp.md#the-kit) for a remote profile with no saved choice. Without a config, the base URL is `http://localhost:8080/iac`. The commands also take `--base` or `CHTHONIOS_BASE`. They send a profile's headers only to its own `baseUrl`.

## Install

For a project installation, run the installer from the project root. It adds the `chth-ctx-skills` entry point and registers the `chthonios-context` MCP server and session hooks. Startup uses the installed package version, which must remain available to `npx`.

```sh
npx @chthonios/context-agents@next
```

Choose your harnesses and scope, then review and confirm the plan. To install for Claude Code and Codex without prompts, run the following command.

```sh
npx @chthonios/context-agents@next install --harness claude,codex --scope project --yes
```

| Flag | Meaning |
|---|---|
| `--harness a,b` | `claude`, `codex`, `opencode`, comma separated |
| `--scope` | `project` or `global`. Default: `project` when the current directory itself contains `.git`, else `global`. From a subfolder of a repository the default is `global`: run from the repository root or give `--scope project` |
| `--profile <name>` | Pins the MCP server, skills' commands and hook discovery to a profile |
| `--yes`, `-y` | No prompts |
| `--adopt` | Overwrite skill folders or entries that exist but are not in the manifest, and record them |
| `--dry-run` | Print the plan and change nothing |

For an unattended install, supply `--harness` and `--scope`. If the project includes a committed `.chthonios-context.json`, run `npx @chthonios/context-agents@next install --yes` to reuse its harnesses, profile and pinned package version. Use `update` to advance the pin.

An interactive install with no flags also follows the global manifest when the default scope is global and the manifest exists. A global install uses the running package version.

### Project scope

Commit all the files and registrations the installer writes to the project.

- `.claude/skills/chth-ctx-skills` for Claude Code and `.agents/skills/chth-ctx-skills` for Codex. OpenCode shares the first available folder or gets `.opencode/skills/chth-ctx-skills` when installed alone.
- `.mcp.json` (Claude), `.codex/config.toml` (Codex, managed block), `opencode.json` or `opencode.jsonc` (OpenCode), each with the entry `chthonios-context` (`npx -y @chthonios/context-agents@<version> mcp`, plus `--profile <name>` if given)
- A dispatcher under each selected harness's `hooks/` directory and its [hook registration](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/mcp.md#session-hooks)
- `.chthonios-context.json`, the manifest of installed folders, files and registrations

Nothing is added to `.gitignore`. Other entries in those config files are left as they are.

Codex requires project trust and a Git root for project hooks. Review the project and hook commands in Codex before enabling them. The installer leaves host trust decisions to you. If all three harnesses are chosen, OpenCode may list each skill twice, because it reads both skill folders.

### Global scope

The installer writes `chth-ctx-skills` under `~/.claude/skills`, `~/.agents/skills`, or `${XDG_CONFIG_HOME:-~/.config}/opencode/skills` for OpenCode alone. It registers the server in the harnesses' user configs. For Claude Code it uses `claude mcp add --scope user` or prints the command if `claude` is missing from PATH. The manifest is `${XDG_CONFIG_HOME:-~/.config}/chthonios-context/manifest.json`. Installing in both scopes makes a harness see the bootstrap twice.

### Session hooks

Session hooks and custom kit commands require 0.1.10 or later. The installer registers hooks alongside MCP for Claude Code, Codex and OpenCode 2. A managed project hook takes precedence over its global counterpart. At session start the dispatcher lists released skills and checks whether it can run released handlers. For later events the dispatcher reads local files only. The package seeds no handlers.

**Handlers run with your local user access.** Review the selected MCP profile before installing or upgrading. A profile with an explicit `baseUrl`, effective `kit: "full"` (the loopback default) and verified release and role protection can run released code automatically. To disable handlers, set `kit` to `text` for discovery only or `off` for no kit service requests at startup. Restart the harness and begin a fresh session. See [Session hooks](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/mcp.md#session-hooks) for the development exception, host checks and a handler example.

## Update, uninstall, status

```sh
npx @chthonios/context-agents@next update             # update the bootstrap, MCP entries and hooks
npx @chthonios/context-agents@next uninstall          # remove what the manifest lists
npx @chthonios/context-agents@next status             # per entry: ok, modified or missing
```

**Upgrading an existing installation?** Preview `npx @chthonios/context-agents@next update --scope project --dry-run` from the project root, review the files and registrations, then repeat without `--dry-run`. Use `--scope global` for a user installation. A project `install` follows the old manifest pin. Use `update` to advance it. Check `status`, commit the entire project installation and start a fresh session.

For installations predating 0.1.10, `update` also replaces unchanged folders listed in the manifest with `chth-ctx-skills`. This includes the six skills shipped in 0.1.8. The new kit covers ingestion, API contracts, reconciliation and research. Graph view and Neo4j export have no replacements in this release.

The installer asks before removing an edited old folder. Decline or run unattended to keep the edits and their manifest entries. Check `status` for retained folders, which a harness may still load directly. Commit the whole project installation, including removed files and the updated manifest.

`update` and `uninstall` take `--scope`, `--yes` and `--dry-run`. Use `update --adopt` only to overwrite and record an unmanaged bootstrap, server entry or hook file. Resolve edited managed scripts or ambiguous hook registrations before updating. Uninstall preserves unrelated config and keeps edited folders and scripts unless you approve removal. `status` lists all installed scopes.

## Publish your own skill

Point `kit publish` at the folder your skill builder produced. The item name defaults to the folder name. Use `--name` to override it. Put a description in the YAML front matter of `SKILL.md` or supply `--description`. Replace `shared` with a profile from your MCP config and check the target URL in the preview.

```sh
npx @chthonios/context-agents@next kit publish ./review-api --profile shared --dry-run
npx @chthonios/context-agents@next kit publish ./review-api --profile shared --change "Initial API review"
```

Review the file list for secrets before uploading. Eligible files under this folder are included even if Git ignores them. Hidden names, links and `node_modules` are skipped. Readers can inspect a draft by version. Publishing a folder leaves the default release unchanged.

Replace the example version below with the exact `version=` value printed by publish. Pull the originals into a new or empty folder for review before releasing the skill to other agents.

```sh
npx @chthonios/context-agents@next kit pull review-api ./inspect --version review-api-0123456789ab --profile shared
npx @chthonios/context-agents@next kit release review-api-0123456789ab --reason "Reviewed" --profile shared
npx @chthonios/context-agents@next kit list --profile shared
```

For edits, pull the released version and use its identifier with `--revises`. Release an earlier version to roll back. Retire by name to stop discovery while keeping the history. See [CLI kit management](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/mcp.md#cli-kit-management) or run `chth-ctx kit --help`.

## Publish the packaged skills

To seed a server or upgrade it after a package change, preview the four skills and check the target URL. Then run the second command with permission to publish and release in `context-kit`.

```sh
npx @chthonios/context-agents@next kit publish --profile shared --dry-run
npx @chthonios/context-agents@next kit publish --profile shared
```

Only `kit publish` **without a folder** seeds the server. Run it again after a partial failure to reuse verified uploads. A newer package advances earlier seeds and leaves independent releases and retirements in place. Avoid simultaneous release writers. See [Seeding and upgrading the kit](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/mcp.md#seeding-and-upgrading-the-kit) for permissions and how to handle divergence.

## Developing here

Run `npm install && npm test`. For development only, `npm run dev:skills` renders the bootstrap and all four originals into `.claude/skills/`. See [`AGENTS.md`](https://github.com/craigparra/chthonios-context-agents/blob/main/AGENTS.md).

## Publishing locally

Check `npm view @chthonios/context-agents dist-tags` and the version in `package.json`. If the patch version still needs advancing, run `npm version patch --no-git-tag-version` once. Update the release notes and README, run `npm test`, then build the tarball with `npm pack`.

Verify the tarball in a clean installation. Push the matching source and guides before publishing so the README links work. Publish the verified archive with `npm publish ./chthonios-context-agents-<version>.tgz --access public --tag next`. Check the published version with `npx @chthonios/context-agents@next --version`.
