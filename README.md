# @chthonios/context-agents

Skills and an MCP server for agents that turn a corpus into curated, scored chthonios context Statements, or read a context graph back. They need a chthonios service with the context pack (`chthonios-context`) loaded, and for scoring, its eval deployment.

The package installs one entry point, `chth-ctx-skills`, and registers the MCP server `chthonios-context` for Claude Code, Codex and OpenCode. The packaged skills use the commands `extract`, `terms` and `check`. They need Node 20 or later on macOS or Linux. On Windows, use WSL.

Ask the agent to ingest a document, map an API contract, compare a new snapshot with a baseline or answer a question from a graph. The entry point guides it through `find_skills` and `load_skill`. The package includes `chth-ctx-ingest`, `chth-ctx-ingest-api`, `chth-ctx-reconcile` and `chth-ctx-research` as fallbacks when the server is unavailable or has no release. Graph operations still need the service. See [The kit](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/mcp.md#the-kit) for trust settings and how to improve a skill.

Document and API ingestion default to evidence scoring when eval is configured. Ask for full ontologist review to have a person decide on every Statement. That mode needs no eval credentials. The corpus plan records the mode so a resumed run follows the same choice. If the agent cannot verify scoring, it reports the issue and offers full review or a pause.

## Install

**Session hooks and custom kit commands require 0.1.10 or later.** Check `npx @chthonios/context-agents@next --version` before upgrading. Each install pins that package version for startup, so the version must also be available to `npx`.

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
| `--profile <name>` | Pins the MCP server, skills' commands and hook discovery to a profile |
| `--yes`, `-y` | No prompts |
| `--adopt` | Overwrite skill folders or entries that exist but are not in the manifest, and record them |
| `--dry-run` | Print the plan and change nothing |

Non-interactively (or with `--yes`), `--harness` and `--scope` are required, unless the project's `.chthonios-context.json` is committed: then `install` uses its harnesses and profile (an interactive install with no flags, run where the default scope is global, also follows the global manifest if one exists), so a teammate who clones the repository runs `npx @chthonios/context-agents@next install --yes`. If that manifest was written by another version, `install` runs that version (`npx -y @chthonios/context-agents@<version>`); use `update` to move to the current one. A global install has no such pin: it installs the running version.

### Project scope

A project install writes, in the project, and you commit all of it:

- `.claude/skills/chth-ctx-skills` for Claude Code and `.agents/skills/chth-ctx-skills` for Codex. OpenCode shares the first available folder or gets `.opencode/skills/chth-ctx-skills` when installed alone.
- `.mcp.json` (Claude), `.codex/config.toml` (Codex; a managed block), `opencode.json` or `opencode.jsonc` (OpenCode), each with the entry `chthonios-context` (`npx -y @chthonios/context-agents@<version> mcp`, plus `--profile <name>` if given)
- A dispatcher under each selected harness's `hooks/` directory and its [hook registration](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/mcp.md#session-hooks)
- `.chthonios-context.json`, the manifest of installed folders, files and registrations

Nothing is added to `.gitignore`. Other entries in those config files are left as they are.

Codex requires project trust and a Git root for project hooks. Review the project and hook commands in Codex before enabling them. The installer leaves host trust decisions to you. If all three harnesses are chosen, OpenCode may list each skill twice, because it reads both skill folders.

### Global scope

The installer writes `chth-ctx-skills` under `~/.claude/skills`, `~/.agents/skills`, or `${XDG_CONFIG_HOME:-~/.config}/opencode/skills` for OpenCode alone. It registers the server in the harnesses' user configs. For Claude Code it uses `claude mcp add --scope user` or prints the command if `claude` is missing from PATH. The manifest is `${XDG_CONFIG_HOME:-~/.config}/chthonios-context/manifest.json`. Installing in both scopes makes a harness see the bootstrap twice.

### Session hooks

The installer registers hooks alongside MCP for Claude Code, Codex and OpenCode 2. A managed project hook takes precedence over its global counterpart. At session start the dispatcher lists released skills and checks whether it can run released handlers. For later events the dispatcher reads local files only. The package seeds no handlers.

**Handlers run with your local user access.** Review the selected MCP profile before installing or upgrading. A profile with an explicit `baseUrl`, effective `kit: "full"` (the loopback default) and verified release and role protection can run released code automatically. To disable handlers, set `kit` to `text` for discovery only or `off` for no kit service requests at startup. Restart the harness and begin a fresh session. See [Session hooks](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/mcp.md#session-hooks) for the development exception, host checks and a handler example.

## Update, uninstall, status

```sh
npx @chthonios/context-agents@next update             # update the bootstrap, MCP entries and hooks
npx @chthonios/context-agents@next uninstall          # remove what the manifest lists
npx @chthonios/context-agents@next status             # per entry: ok, modified or missing
```

**Upgrading from 0.1.9?** Preview `npx @chthonios/context-agents@next update --scope project --dry-run` from the project root, review the hook files and registrations, then repeat without `--dry-run`. Use `--scope global` for a user installation. A project `install` follows the old manifest pin. Use `update` to advance it. Check `status`, commit the entire project installation and start a fresh session.

For older installations, `update` also replaces unchanged folders listed in the manifest with `chth-ctx-skills`. This includes the six skills shipped in 0.1.8. The new kit covers ingestion, API contracts, reconciliation and research. Graph view and Neo4j export have no replacements in this release.

The installer asks before removing an edited old folder. Decline or run unattended to keep the edits and their manifest entries. Check `status` for retained folders, which a harness may still load directly. Commit the whole project installation, including removed files and the updated manifest.

`update` and `uninstall` take `--scope`, `--yes` and `--dry-run`. Use `update --adopt` only to overwrite and record an unmanaged bootstrap, server entry or hook file. Resolve edited managed scripts or ambiguous hook registrations before updating. Uninstall preserves unrelated config and keeps edited folders and scripts unless you approve removal. `status` lists all installed scopes.

## Review a goal offline

With `chth-ctx` on your path, replay a review corpus from any directory. These commands show goal revision `I1` through position 26, including the decisions, observations and open challenges at that point.

```sh
chth-ctx review-goal review.jsonl I1 --through 26
chth-ctx review-goal - I1 --through 26 < review.jsonl
```

Omit `--through` for the full history. The command prints one JSON report and needs no service, profile or repository. See the [review format and runnable example](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/review-goal.md).

## Coordinate agent trials offline

With a commissioned review, request and selected material, prepare a fresh workspace. Give only `prep/work/` to the performer in an isolated session. Collect a result declaration and returned files, then compare with an earlier run in the same history.

```sh
chth-ctx trial prepare previous/review.jsonl request.json --from previous --files material --out prep
chth-ctx trial record previous/review.jsonl prep result.json --files returned --out run
chth-ctx trial compare previous run
```

For an initial trial, use the original review and omit `--from`. The CLI never launches an agent. See the [complete example and file formats](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/trial.md).

## Reassess completed work offline

Define an agent-authored scorecard against a specific goal revision, apply it to evidence from a finished trial and review its finding alongside other applications.

```sh
chth-ctx scorecard define run/review.jsonl definition.json --out card
chth-ctx scorecard assess run/review.jsonl card request.json --run run --out assessment
chth-ctx scorecard review assessment/review.jsonl assessment --run run
```

The commands use local files and preserve the evidence for each finding. A revised card can test the same trial and cutoff without rerunning the agent. See the [scorecard formats and runnable example](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/scorecard.md).

## Compare repeated trials offline

Register cases, configurations and a scorecard before the first attempt. Review any partial or complete schedule to see how often each alternative met the requirements and what happened when another agent used an answer.

```sh
chth-ctx benchmark define review.jsonl card design.json --out study
chth-ctx benchmark review study/review.jsonl study evidence.json
chth-ctx benchmark prepare study/review.jsonl study 1 --at 2026-12-15T01:01:00Z --files billing --out prep-1
```

See the [benchmark guide and runnable example](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/benchmark.md) for the evidence index, session isolation and separate development and held-out results.

## Evaluate benchmarks, scorecards and judges offline

Check which situations a benchmark covers and how cards and judges respond to a known defect and an equivalent answer. Follow the original forecasts separately to see what happened when someone used the work.

```sh
chth-ctx evaluation define evaluation-review.jsonl study evaluation-design.json materials.json --out audit
chth-ctx evaluation prepare audit/review.jsonl audit 1 --out packet-1
chth-ctx evaluation review checked.jsonl study audit evidence.json
```

Keep the audit, receipts and reports private. Give each isolated session only its verified `work/` tree. See the [evaluation guide and installed example](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/evaluation.md) for the response format, independent evidence, challenges and replay of issued findings.

## Choose a method for a specific goal offline

A panel can authorise agents to compare work configurations, scorecards or judges. Register one challenger before collecting results. A qualifying comparison can earn a bounded trial. Adoption also needs evidence that the next agent benefited in fresh cases.

```sh
chth-ctx selection define review.jsonl index.json policy.json --out mandate
# Carry the successor forward, register a study and audit, and update the index.
chth-ctx selection register audit/review.jsonl index.json comparison.json --out round
# Collect and index the reserved evidence before opening a trial.
chth-ctx selection review checked.jsonl index.json P26
chth-ctx selection decide checked.jsonl index.json pilot.json --out pilot
# After a later adoption A26, compare it with the latest evidence.
chth-ctx selection review incident.jsonl index.json P26 --from A26
```

Keep one accepted history and a private index. Add each new event directory and continue from its `review.jsonl`. Check `reliance.preferred` at the reported cutoff before using a preference. Commissioning, deployment and kit release still need their own authority. See the [selection guide and installed example](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/selection.md) for approvals, deadlines, incidents and rollback.

## The service and profiles

The MCP server and service commands read base URLs and auth headers from `~/.config/chthonios-mcp/config.json` (or `$CHTHONIOS_MCP_CONFIG`). Interactive install offers to create a missing config and asks once about [kit trust](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/mcp.md#the-kit) for a remote profile with no saved choice. Without a config, the base URL is `http://localhost:8080/iac`. The commands also take `--base` or `CHTHONIOS_BASE`. They send a profile's headers only to its own `baseUrl`.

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

Set the next available package version with `npm version patch --no-git-tag-version`. Run `npm test` and `npm pack`, then publish the resulting tarball with `npm publish ./chthonios-context-agents-<version>.tgz --access public --tag next`.

### Integration contract extraction

For a corpus tracked across revisions, record a baseline during initial ingestion. Ask the agent to load `chth-ctx-reconcile` with the graph reference and a later snapshot to review requirements drift against that baseline.

Load `chth-ctx-ingest-api` for OpenAPI 3.0/3.1 and WSDL 1.1 contracts. From the corpus root, `chth-ctx extract source/orders.wsdl` prints a JSON inventory with source locations and local schema dependencies. The skill uses the existing MCP vocabulary and curation tools to turn the inventory and integration evidence into Statements.
