# Install

How to install the skills, the MCP server and the session hooks, and how to update or remove them.

- [Install](#install)
- [Options](#options)
- [What a project install writes](#what-a-project-install-writes)
- [What a global install writes](#what-a-global-install-writes)
- [Join a project that is already set up](#join-a-project-that-is-already-set-up)
- [Check an install](#check-an-install)
- [Update](#update)
- [Uninstall](#uninstall)

You need Node.js 20 or later on macOS or Linux. On Windows, use WSL. The [offline commands](offline.md) need no install.

## Install

Run the installer from the project root.

```sh
npx @chthonios/context-agents@next
```

1. Choose Claude Code, Codex, OpenCode or any mix of them.
2. Choose `project` to share the setup through Git, or `global` to set up your own account.
3. Review the plan and confirm it.
4. If you have no [profile config](configure.md), accept the offer to create one and give the service's URL. For a
   remote service, the installer also asks how far you [trust its kit](kit.md#trust).
5. For a project install, commit every file it wrote.
6. Start a fresh agent session.

> **Review the profile before you install.** Session hooks can run code from a service you trust fully.
> [Session hooks](hooks.md#before-you-enable-handlers) lists the conditions and how to turn handlers off.

To install without prompts, name the agents and the scope.

```sh
npx @chthonios/context-agents@next install --harness claude,codex --scope project --yes
```

## Options

| Option | Meaning |
|---|---|
| `--harness a,b` | `claude`, `codex` and `opencode`, separated by commas |
| `--scope` | `project` or `global`. The prompt suggests `project` if the current directory contains `.git`, otherwise `global` |
| `--profile <name>` | Pins the MCP server, the skills' commands and the hooks to one [profile](configure.md#profiles) |
| `--yes`, `-y` | Asks nothing |
| `--adopt` | Overwrites skill folders, entries and hook files that exist but are not in the manifest, and records them |
| `--dry-run` | Prints the plan and changes nothing |

From a subfolder of a repository the suggested scope is `global`. Run from the repository root, or give `--scope project`.

With `--yes`, or without a terminal, you must give `--harness` and `--scope` unless the project already has a manifest.

## What a project install writes

| Path | Holds |
|---|---|
| `.claude/skills/chth-ctx-skills` | The skill for Claude Code |
| `.agents/skills/chth-ctx-skills` | The skill for Codex |
| `.opencode/skills/chth-ctx-skills` | The skill for OpenCode, only when it is installed alone. Otherwise OpenCode reads one of the folders above |
| `.mcp.json` | The MCP server entry for Claude Code |
| `.codex/config.toml` | The entry for Codex, in a managed block |
| `opencode.json` or `opencode.jsonc` | The entry for OpenCode |
| `hooks/chth-ctx.cjs` under each agent's folder | The hook dispatcher, with its [registration](hooks.md#where-hooks-are-installed) |
| `.chthonios-context.json` | The manifest: what was installed, for which agents and at which version |

The entry is named `chthonios-context`. It runs `npx -y @chthonios/context-agents@<version> mcp`, plus `--profile <name>`
if you gave one. That version must stay available to `npx`, because the server and the hooks start from it.

The installer leaves your other config entries alone and adds nothing to `.gitignore`.

Codex runs project hooks only in a trusted project with a Git root. Review the project and its hook commands in Codex.
The installer never approves them for you.

If you install for all three agents, OpenCode may list the skill twice, because it reads both skill folders.

## What a global install writes

| Part | Path |
|---|---|
| Skill | `~/.claude/skills`, `~/.agents/skills`, or `${XDG_CONFIG_HOME:-~/.config}/opencode/skills` for OpenCode alone |
| MCP server | Each agent's user config. Claude Code is set up with `claude mcp add --scope user`. If `claude` is not on your `PATH`, the installer prints the command for you to run |
| Hooks | Each agent's [user folder](hooks.md#where-hooks-are-installed) |
| Manifest | `${XDG_CONFIG_HOME:-~/.config}/chthonios-context/manifest.json` |

If you install in both scopes, the agent sees the skill twice. A managed project hook takes precedence over the global one.

## Join a project that is already set up

When a project has a committed `.chthonios-context.json`, the installer follows it.

```sh
npx @chthonios/context-agents@next install --yes
```

This uses the manifest's agents, profile and exact package version, so everyone on the project gets the same setup. To
move the project to a newer version, use [`update`](#update).

A global install uses the version you run. An interactive install with no options also follows the global manifest, if
there is one and `global` is the suggested scope.

## Check an install

```sh
npx @chthonios/context-agents@next status
```

`status` covers every installed scope. It reports each entry as `ok`, `modified` or `missing`.

## Update

1. Preview the changes from the project root.

   ```sh
   npx @chthonios/context-agents@next update --scope project --dry-run
   ```

2. Apply them.

   ```sh
   npx @chthonios/context-agents@next update --scope project
   ```

3. Run `status`.
4. Commit the whole project install, including removed files and the manifest.
5. Start a fresh session.

Use `--scope global` for your own account. Without `--scope`, `update` covers every installed scope.

If you edited a managed script, or a hook registration is ambiguous, resolve it before you update. Use `--adopt` only to
overwrite and record a skill, server entry or hook file that the manifest does not list.

### From a version before 0.1.10

Earlier versions copied each skill into the project. `update` replaces the unchanged copies with the single skill
`chth-ctx-skills`, which loads the others when a task needs them.

- If you edited an old folder, the installer asks before it removes it. Decline, or run with `--yes`, to keep it. An
  agent can still load a folder you keep, and `status` lists it.
- The graph view and Neo4j export skills from 0.1.8 have no replacement.

## Uninstall

```sh
npx @chthonios/context-agents@next uninstall --scope project --dry-run
npx @chthonios/context-agents@next uninstall --scope project
```

`uninstall` removes what the manifest lists and leaves other config alone. It keeps skill folders and scripts you edited
unless you approve their removal. An agent can still load a hook plugin that is kept.
