# chthonios-context MCP server

An MCP server (stdio) that lets an agent work with a chthonios knowledge-graph service: find vocabulary terms, query and describe Statements, and apply, set status on, delete and upload. It is one of three parts of the working set: the skills (such as `chth-ctx-ingest` and `chth-ctx-research`) say how to work, this server gives the agent the tools, and the service holds the data. It adds no write guard of its own; the server's RBAC decides what's allowed.

## Register

`npx @chthonios/context-agents@next install` registers it for you (see the README). By hand, register the command `npx -y @chthonios/context-agents@<version> mcp` under the server key `chthonios-context`. In a project's `.mcp.json`:

```json
{"mcpServers": {"chthonios-context": {"command": "npx", "args": ["-y", "@chthonios/context-agents@0.1.2", "mcp"]}}}
```

Add `"--profile", "<name>"` to `args` to pin a profile. Node 20 or later. In this repository, the checked-in `.mcp.json` runs `node bin/cli.js mcp`.

## Config

Lookup order: `--config <file>`, then `$CHTHONIOS_MCP_CONFIG`, then `~/.config/chthonios-mcp/config.json`. With none, one implicit profile uses `http://localhost:8080/iac` and no headers.

```json
{
  "profile": "local",
  "profiles": {
    "local": { "baseUrl": "http://localhost:8080/iac", "headers": {} },
    "shared": {
      "baseUrl": "https://chthonios.example.org/iac",
      "headers": { "Authorization": "Bearer ${CHTHONIOS_TOKEN}" },
      "kit": "text",
      "referenceNamespaces": ["rdfs", "rdf", "..."]
    }
  },
  "cacheDir": "~/.cache/chthonios-mcp",
  "timeoutMs": 120000,
  "applyBatch": 150,
  "cacheTtlHours": 168
}
```

- `${VAR}` in `baseUrl` and header values is read from the environment. An unset variable stops the server at startup with a message naming it.
- The active profile is `--profile`, then `$CHTHONIOS_PROFILE`, then `profile`. Every tool also takes an optional `profile` argument, so one session can compare servers.
- `referenceNamespaces` defaults to `context` plus the pack’s reference namespaces, including `sdlc`, `eai`, `togaf`, `babok`, `pmbok` and `kit`.
- `kit` sets how far this profile trusts the kit on the server: `full`, `text` or `off`. See "The kit".
- Header values are never printed; `config_info` shows header names only. The server logs to stderr only.
- Put secrets (tokens, API keys) in `headers`, never in `baseUrl`: the base URL is not redacted. It appears in every error message, in each result's `url`, and in `config_info`.

## Tools

| Tool | Does |
|---|---|
| `discover` | What the server holds: its map (`context/DISCOVER.md`), every corpus with its graphs and parent, which corpora aren't indexed, and any benchmark runs |
| `index_corpus` | Writes a corpus's `index.md` and its row in the map. `dryRun` returns both and writes nothing |
| `config_info` | Active profile, base URL, header names, cache status and the current automatic hook decision in `kit.hooks` |
| `search_terms` | Find classes, properties and individuals by words; `includeNamespaces` also reads a corpus namespace live |
| `get_term` | One term in full: exact reference, types, label, comment, domain, range, super- and sub-terms |
| `kind_properties` | The spec properties a kind accepts, with their value types |
| `query_statements` | Query context Statements by subject, predicate, object, context (CURIEs, references, keys or literals). With `expand: "outgoing"` follow reference objects to matching subjects, or with `"incoming"` follow subjects to referencing objects. Optional `depth` is 0–3 (default 1 with expansion). Filters select seeds and namespace scopes every hop. Count and paging cover the distinct union including seeds. `limit` at most 200; `all: true` gives the exact count and the first 200 rows. Returns the URL queried |
| `describe` | One resource: spec, Statements out and in, and the Statements about them (not for reference namespaces) |
| `list_by_status` | The status Statements for a status in a namespace, and what they're about |
| `get_resource` | One resource of any kind, by `apiVersion`, `kind`, `namespace`, `name` |
| `list_resources` | Resources of a kind in a namespace, with `w=` filters; `limit` at most 200 |
| `get_document` | A served document, `/documents/<ns>/<file>`, as text |
| `save_statements` | Runs a Statement query with the same filters, expansion and depth, across pages, and writes a `ResourceList` JSON file |
| `apply` | Applies YAML text or files in batches, re-applies what's missing, reports RBAC denials with the server's message |
| `graph_children` | Lists direct children of a full graph reference. Supply the child's kind and apiVersion, and page with offset and limit. |
| `session_actor` | Resolves the selected profile through the sibling IAM service and creates or reuses a vCard Individual. An explicit orgGraph stores the card under that graph. |
| `save_session_transcript` | Uploads visible turns as a text/plain Document child and writes a graph-context hasPart Statement. Passing the actor card also records the contributor. |
| `record_graph_event` | Writes a native Event child and a graph-context hasPart Statement for one ingest, review round or revision outcome. |
| `graph_activity` | Returns chronological event summaries with time, session, reason, note and actor when recorded. |
| `set_status` | Writes or replaces a Statement's `-status` Statement |
| `delete` | Deletes a resource; for a context Statement it also deletes `<name>-status` by default |
| `upload_document` | Uploads a document to a namespace and confirms it with a GET |
| `refresh_cache` | Rebuilds the term catalogue for the profile |
| `similar_evidence` | Existing evidence that may bear on a Statement: the Statement verb `similar`, answered by the site's eval service through chthonios |
| `rescore` | Rescores a namespace's Statements with evidence: the Statement verb `rescore`, through chthonios |
| `find_skills` | Lists the skills, hook handlers and personas the server has released, filtered by words and type. Returns name, type, description and version |
| `load_skill` | Loads an item's released version, or a named one: its main text, its folder, its files and its version name. `editDir` writes the original files to a new folder for editing |
| `publish_skill` | Publishes a local folder as a new version, with the version it revises and a note on what changed. `dryRun` shows the differences. It releases nothing |
| `release_skill` | Points items' `Release` at versions, with a reason, or retires them. Rolling back is the same call with an older version |

The server sends short navigation instructions to every client when it connects. There is also a `query-guide` prompt, the full guide, read from `skills/research/navigation.md` so the skill and the prompt stay the same, and the resources `chthonios://context/index.md` and `chthonios://context/DISCOVER.md`.

## Discovery and access

`context/DISCOVER.md` is the server's map: one row per corpus, with its title, one sentence on what it covers, and its parent. Each corpus namespace has an `index.md` with its graphs, documents and sub-namespaces. The `ingest` and `reconcile` skills keep both current with `index_corpus`. It writes only between its own `<!-- chth-ctx:... -->` markers, so you can add to either document.

Corpus namespaces are named as a tree, `context-<topic>-<subtopic>`, and linked with the `iac.chthonios.org/parent-resource` annotation. Role bindings apply to everything linked below their namespace. Top-level topics aren't linked to `context`, so that write access to `context` doesn't reach every corpus.

`context-bench-<corpus>-<run id>` is reserved for benchmark runs, linked to `context-bench`. `discover` lists them apart, `index_corpus` refuses them, and the `research` skill ignores them unless asked.

A server is meant to be read widely and written narrowly, with very sensitive data on a server of its own. Server RBAC leaves a verb open until a binding covers it, so bind only the write verbs:
- On each topic, `create`, `update` and `delete` for the people who maintain it.
- In `context`, for whoever ingests, `create` and `update` on `Document` with `resourceNames: [DISCOVER.md]`. That leaves `context/index.md` out of their reach.

## The kit

The kit is the skills, hook handlers and personas that agents load from the server instead of from a copy installed on each machine. It lives in the namespace `context-kit`, in the API `kit.chthonios.org/v1`. An item (kind `Skill`, `HookHandler` or `PersonaProfile`) has versions (kind `Version`). A version is written once and never changed. Its files are Documents in the same namespace. A `Release` says which version of an item agents load by default. Nothing in `context-kit` is ever deleted.

The server's `kit` setting, in each profile, says how far to trust it:

| Value | Effect | Default for |
|---|---|---|
| `full` | Skills, scripts and handlers. [Automatic execution](#session-hooks) has additional checks | A server on this machine |
| `text` | Skills load without their scripts, and handlers are ignored | Any other server |
| `off` | Only packaged skills for `find_skills` and `load_skill`, with no server request | |

Interactive `install` asks once for a remote profile with no `kit` setting, even when the installation is up to date. It starts with `text` selected. Choose `full` only if you trust the server's scripts to run with your access. The choice is saved in your profile config. Cancel to leave it unchanged. You can edit `kit` there later.

The installer uses `--profile` or the name pinned in the manifest, then `$CHTHONIOS_PROFILE`, then the config's default. If the file is missing, it offers to create it with the selected name or `local`. Unattended installs, `--yes`, `--dry-run`, `update` and `uninstall` leave the profile config alone.

`off` controls discovery and loading. Explicit `publish_skill` and `release_skill` calls still write to the server when the caller has permission.

`text` writes only `.md`, `.txt`, `.json`, `.yaml`, `.yml`, `.ttl` and `.csv` files, and refuses a skill whose main file is a script. `config_info` shows the setting and, if no role binding protects `Release` or the roles that do, a warning (see "Kit access").

### Finding and loading

Claude Code, Codex and OpenCode get one bootstrap skill, `chth-ctx-skills`. It uses `find_skills` with `{"type":"Skill"}` to match the task, then `load_skill` with a name such as `chth-ctx-reconcile`. Follow the returned `text` and resolve relative paths from `dir`. For example, load `chth-ctx-ingest` separately to read its `baseline.md` when comparing corpus revisions. Record each version used in `execution.kit` for [graph sessions](#graph-sessions).

For an older installation, `chth-ctx update --dry-run` previews the migration. Run `chth-ctx update` to replace unchanged copies of the four skills with the bootstrap. Edited folders and their manifest entries stay unless you confirm deletion. OpenCode shares Claude Code's or Codex's skills folder when installed alongside either.

- `find_skills` lists what is released. An item's `source` is `server`, or `packaged` for the copy that came with this install.
- `load_skill` reads the `Release`, then the version, then its documents, and checks every hash. A file that differs is an error: nothing is written and no other copy is used. It then writes the files to the cache and returns the main file's text with `{{CLI}}` replaced by this machine's command.
- Run a script with your own shell (`node scripts/x.js`) from the returned `dir`. No tool runs scripts. Never edit `dir`: it is restored on every load.
- `requires` names the items the text needs. They aren't loaded for you. `warnings` names programs the version needs that this machine lacks.
- Files that this profile's `text` setting leaves out are listed in `omitted`.

### Pins

For each profile, the MCP server keeps the first version it loads for each item, including a packaged copy loaded during an outage. If a different release appears, `newer` names it and `source` still identifies the pinned copy. Give an explicit `version` to switch. Loading with `editDir` never sets or moves a pin.

A retired item (`release_skill` with `retire: true`) stops loading by name at once, pinned or not. It still loads when its version is given. Releasing a version brings it back.

### Improving a skill

1. Call `load_skill` with `editDir` pointing to a new or empty folder. The original files keep their `{{CLI}}` placeholders. If `omitted` lists any files, stop. Publishing this incomplete export would remove those files. For a trusted server, use a profile with `kit: "full"` to export a complete copy.
2. Edit the originals. Call `publish_skill` with that folder, a change note and `dryRun: true` to check the differences. For a server version, set `revises` to the version you loaded.
   - If the source is packaged, try the packaged version as `revises` in the dry run. If the server says the item has no versions, omit `revises` for the first publish and pass the returned `requires` list so dependencies carry over.
   - If the packaged version is absent but the item has history, choose a real server version. The error names the newest. Give that `version` to `load_skill` with a fresh `editDir` and check that `source` is `server`. Reapply your edits to its originals and use that version as `revises`.
3. Repeat the successful dry run without `dryRun` to publish. Publishing refuses the cache folder and files containing this machine's rendered command.
4. A person releases it with `release_skill`. Until then other agents don't load it by default, and the result's `released` is false. Any agent can still load it by giving its version name.

Publishing uploads and reads back the documents, then writes the version. Content that already exists returns its version with `existing: true`. Two agents who revise one version at once get two versions, and neither overwrites the other. Hidden files, `node_modules` and links are never uploaded, and the result's `ignored` lists them. Everyone who can read the server can read the files, so publish no secrets.

### CLI kit management

The CLI and MCP tools share the kit store and version checks. Every command accepts `--profile NAME` and `--base URL`. Target selection follows `--base`, then `CHTHONIOS_BASE`, then the selected profile. The CLI withholds profile headers when the target differs. Check [Kit access](#kit-access) before writing.

| Command | Effect |
|---|---|
| `chth-ctx kit list [QUERY] [--type TYPE]` | Find released items and labelled packaged fallbacks. Quote a multi-word query. |
| `chth-ctx kit pull NAME DIR [--version VERSION]` | Export originals, including `{{CLI}}` placeholders, to a new or empty folder. Specify a version to inspect a draft. |
| `chth-ctx kit publish DIR --dry-run` | Preview a single item, its version, path changes and ignored files without writing to the service. |
| `chth-ctx kit publish DIR --change NOTE` | Publish one immutable version. The folder name supplies the item name unless you give `--name`. |
| `chth-ctx kit release VERSION --reason TEXT` | Verify and select a version for all readers of this server. An earlier version rolls back the release. |
| `chth-ctx kit retire NAME --reason TEXT` | Retire the named item. An explicit version remains readable. |

Use names such as `review-api` with lowercase letters, digits and single hyphens, up to 60 characters. The upload limit is 200 files and 5 MiB. Check each preview and keep sensitive files out of the folder. A pull that would omit files under the `text` policy fails before writing. Only use `full` for a server you trust. Check the source before editing a packaged fallback.

To update an existing item, pull the server originals and replace the example base version below with the one printed by pull. Edit the copy before previewing. Use the same profile for all commands.

```sh
chth-ctx kit pull review-api ./review-api --profile shared
chth-ctx kit publish ./review-api --revises review-api-0123456789ab --profile shared --dry-run
chth-ctx kit publish ./review-api --revises review-api-0123456789ab --profile shared --change "Check deprecated operations"
```

Preview and pull show the effective description, main file, dependencies and any hook settings. Review these along with the files before releasing the version. Repeat `--revises` to merge multiple versions.

Repeat `--requires` for dependencies such as `ingest` or `PersonaProfile/reviewer`, and `--runtime` for programs your scripts need. Each supplied list replaces the inherited list. Use `--clear-requires` or `--clear-runtime` to remove a list entirely, or `--matcher ""` to clear a hook matcher. Omitted metadata follows the same inheritance rules as `publish_skill`.

The default type for new items is `Skill` with `SKILL.md`. A `PersonaProfile` defaults to `PERSONA.md`. A new `HookHandler` needs `--main`, `--event` and a description. Tool events also accept `--matcher`. Releasing a handler can run code with local user access on eligible clients at their next session start. Review [session hooks](#session-hooks) before release.

```sh
chth-ctx kit publish ./reviewer --type PersonaProfile --profile shared --dry-run
chth-ctx kit publish ./baseline-hint --type HookHandler --main hint.cjs --event SessionStart \
  --description "Remind the agent to check the corpus baseline" --profile shared --dry-run
```

### Seeding and upgrading the kit

A person runs `chth-ctx kit publish` to seed the four packaged skills. Installation, update and starting an MCP session never seed the service. With the kit vocabulary loaded, use a profile that can read the kit, contribute skills and documents, and create and update releases. If the namespace is missing, the first writer also needs permission to create it or an administrator must create it first. See [Kit access](#kit-access).

```sh
chth-ctx kit publish --profile shared --dry-run
chth-ctx kit publish --profile shared
```

Check the target and the current and proposed versions in the preview. It reads the service without writing. The base URL comes from `--base URL`, then `CHTHONIOS_BASE`, then the selected profile. A different base withholds the profile's headers. Keep credentials in profile headers.

- **seed** publishes and releases an item for the first time. **unchanged** keeps an identical release and its history.
- **advance** upgrades a verified seed from a strictly earlier package. The release reason must match the package marker and the current version's full content hash. This marker records intent. The service enforces permissions.
- **diverged** publishes the package as a candidate while preserving a manual release, rollback, unrelated draft or uncertain upgrade. Compare the versions with `load_skill`, merge any edits with `publish_skill` and have a person choose the release with `release_skill`. **retired** keeps the item retired.
- **failed** leaves the other items free to finish. Fix the reported problem and repeat the command. Verified uploads and versions are reused, so a refused release can be retried without republishing the files.

The exit code is 0 for a completed run including intentional skips, 1 for an operational failure and 2 for incorrect usage. Avoid simultaneous release writers. The command checks the release again after verifying the documents, but another writer can still change it between that check and the write. The service cannot make those two operations atomic.

### Packaged copies

The four skills in this package (`ingest`, `ingest-api`, `reconcile`, `research`) stand in for an item that the server doesn't have, one item at a time. They are used when the server can't be read, when it has no `Release` for that item, and when `kit` is `off`. A retired item has no stand-in. A packaged copy loads in full, and its result says `source: "packaged"` and why. The bootstrap stays local and is excluded from the packaged kit.

## Session hooks

Hooks require installer 0.1.10 or later. For an existing 0.1.9 installation, follow the [upgrade steps](../README.md#update-uninstall-status). A manual MCP registration alone installs no hooks.

### Before enabling handlers

**A handler runs with your local account's access.** It can see sensitive prompts and tool data, read or change files and use the network. Filtering the response provides no sandbox. Review the server, who can change releases and roles, and the code they release.

Startup uses the installed `--profile`, then `CHTHONIOS_PROFILE`, then the MCP config default. It ignores `CHTHONIOS_BASE`. Check `config_info` on that profile for the current policy in `kit.hooks.enabled` and `kit.hooks.reason`. Execution also depends on the host's trust settings and a successful startup.

| Effective profile | Startup discovery | Automatic handlers |
|---|---|---|
| `off` | No kit service requests | Disabled |
| `text` (remote default) | Released skills | Disabled |
| `full` with implicit localhost fallback | Released skills when available | Disabled |
| `full` with explicit profile and `baseUrl` | Released skills | Enabled when [both protection checks](#what-config_info-says) are true |

If either check is unknown, unreadable or times out, handlers stay disabled.

**Local development only.** When both checks complete and either reports open access, anyone able to release a handler can run code locally if you opt in. Startup warns once in the model context. The exception defaults to false. It requires all of the following.

- Boolean `"allowUnprotectedHooks": true` in the selected profile in `~/.config/chthonios-mcp/config.json`.
- Effective `full` and an explicit HTTP(S) URL with literal host `localhost`, `127.0.0.1` or `[::1]`. Alternate files, environment substitutions, redirects and project manifests cannot enable the exception.

To disable handlers, set `"kit": "text"` or `"kit": "off"` in the selected profile. Restart the harness and open a fresh session. A profile change or a retirement leaves an existing snapshot in effect until refresh.

### Installation and host support

Each selected directory below gets `hooks/chth-ctx.cjs` and a registration relative to that directory.

| Host | Project | Global | Registration |
|---|---|---|---|
| Claude Code | `.claude` | `~/.claude` | `settings.json` command groups |
| Codex | `.codex` | `${CODEX_HOME:-~/.codex}` | `hooks.json` command groups |
| OpenCode 2 | `.opencode` | `${XDG_CONFIG_HOME:-~/.config}/opencode` | `plugins/chth-ctx.js` |

Claude project commands use `CLAUDE_PROJECT_DIR`. Codex project commands require a Git root. Review the project and hook commands in Codex. The installer never approves them. With both scopes installed, a managed project registration takes precedence at startup. The global dispatcher checks files and cannot see whether the host approved the project hook.

In isolated tests with a simulated model and service, Claude Code 2.1.346 and OpenCode 2.3.2 delivered all five events on allowed calls. A denied call skipped execution and its post event. Codex 0.175.0 listed five untrusted global hooks and none in an untrusted project. Codex event execution and denial were tested only with adapter fixtures. The OpenCode plugin targets the 2.x API. OpenCode 1.x is unsupported.

Use `chth-ctx status` to check installed files and groups. Preview removal with `chth-ctx uninstall --scope project --dry-run` and repeat without `--dry-run` to apply. Substitute `global` for a user install. The installer checks for conflicting edits and attempts to roll back applied changes on failure. Resolve edited or ambiguous command groups first. Unattended removal keeps edited scripts and their manifest entries. Check retained plugins, which the host can still load.

### Session lifetime and outages

At `SessionStart`, the installed dispatcher gives the pinned `npx` helper up to five seconds to discover releases. Only the profile selection goes to the helper. It lists released server skills by name and description, with whole rows and a truncation notice when needed. It verifies eligible handlers, caches their rendered files under the per-server kit cache and records a private snapshot per harness, installation and session in `${XDG_STATE_HOME:-~/.local/state}/chthonios-context/hooks`.

- [Manual MCP pins](#pins) belong to the server process. Explicitly loading or publishing a draft never schedules it.
- A hook snapshot lasts until the next start for that session, including resume or compaction when the host signals a new start. OpenCode also starts on the first prompt or context if needed and refreshes after compaction. Snapshots expire after seven days of inactivity.
- `Stop` ends a turn. Later prompts and tool events use the same local snapshot without package lookup or service traffic from the dispatcher.

During an outage, an active snapshot can still run. A failed refresh leaves no usable previous snapshot. Missing state, altered files, unsupported entry points or missing prerequisites skip execution. Invalid output, nonzero exits and timeouts permit the host to proceed under its own policy. Treat denials as best effort. The local `failures.log` records failure codes, event, duration and handler name when available.

### Handler contract

Node runs `.js`, `.cjs` and `.mjs` entry points. `/bin/sh` runs `.sh`. The working directory is the event's `cwd`. The dispatcher passes through only `HOME`, `PATH`, `LANG` and `TMPDIR`. Read one JSON object from stdin (up to 1 MiB) with `hook_event_name`, `session_id`, absolute `cwd` and the fields below when supplied.

| Event | Additional input |
|---|---|
| `SessionStart` | None |
| `UserPromptSubmit` | `prompt` |
| `PreToolUse` | `tool_name` (required), `tool_input` |
| `PostToolUse` | `tool_name` (required), `tool_input`, `tool_response` |
| `Stop` | `last_assistant_message` |

Tool handlers may specify a regular expression `matcher` on the host's tool name, such as `^shell$` for OpenCode. Allow up to 500 ms per handler and 1.5 seconds total per event, including matching. Exit zero and write one UTF-8 JSON object to stdout (at most 32 KiB).

- Return `{}` or `{"additionalContext":"Check the corpus baseline."}`. The combined context, including any startup listing, is capped at 8,000 characters. OpenCode queues it for the next model context within the turn.
- Only `PreToolUse` can deny. Return `{"permissionDecision":"deny","permissionDecisionReason":"This operation needs review."}` with a nonblank reason. The dispatcher limits it to 1,000 characters. Only the optional nonempty `additionalContext` string may accompany these fields. A denial takes precedence over context.
- No response can approve a tool, rewrite its arguments, launch a command or continue a stopped turn. The dispatcher discards `Stop` output.

### Example handler

Select a test profile. Save this file in a new folder as `hint.cjs`.

```js
console.log(JSON.stringify({ additionalContext: 'Check the corpus baseline.' }))
```

Preview with the MCP tool `publish_skill`, substituting the absolute path to that folder.

```json
{
  "type": "HookHandler", "name": "baseline-hint", "event": "SessionStart",
  "dir": "/absolute/path/to/baseline-hint", "main": "hint.cjs",
  "description": "Remind the agent to check the corpus baseline",
  "change": "Add the startup reminder", "dryRun": true
}
```

Review the file list. Repeat without `dryRun` to publish a draft. Only on explicit request, call `release_skill` separately on the same profile, replacing the example version with the exact value returned by publication. This reaches every eligible client on that server at its next startup.

```json
{"releases":[{"name":"baseline-hint","version":"baseline-hint-0123456789ab"}],"reason":"Use the reviewed reminder"}
```

## Kit access

The tools create no role and no binding. A person does. Before you start, read "How authorisation is evaluated" in the server's RBAC documentation. Its main rule: a verb on a kind is open to everyone until a role binding covers it. Binding a verb closes it for everybody the bindings don't name.

The server matches exactly. Write kinds, verbs and names as shown: `Release`, not `releases` or `release`; `create`, not `CREATE`. The server refuses some mistakes but not all, and one it misses leaves the verb open without an error. After you apply the roles, check with `config_info`. The kit vocabulary must be loaded before you apply a Role, because the server refuses a Role that names an unknown kind.

| Who | Needs |
|---|---|
| Anyone who improves the kit | `create` on `Document`, `Version` and the item kinds (`Skill`, `HookHandler`, `PersonaProfile`) |
| Whoever releases | The same, and `create` and `update` on `Release` |
| Administrators | `update` and `delete` on `Document`, `Version` and the item kinds, `delete` on `Release`, and the same `create` as improvers |
| Everyone who loads | `get` and `list` on the same kinds, if you bind reading at all |

Rules to follow:
- The kit kinds are in the group `kit.chthonios.org`. `Document` is in `iac.chthonios.org`. `Role` and `RoleBinding` are in `rbac.chthonios.org`.
- Role and RoleBinding are in `rbac.chthonios.org/v1`. The kit's go in the namespace `context-kit`; the one in "The roles themselves" goes in `default`.
- Subjects of kind `User` or `Group` use the `apiGroup` `rbac.chthonios.org`; a `Cryptograph` uses `iac.chthonios.org`.
- People who release also publish, and administrators repair documents by publishing. Bind them to the improvers' role too, or their publishes are refused.
- A subject `Group` named `system:unauthenticated` opens the verb to everyone. `system:authenticated` opens it to anyone who signs in.
- Binding `create` alone leaves `update` and `delete` open. The administrators' role closes them.
- `delete` on `Release` is for administrators only. Deleting the `Release` of a retired item makes its packaged copy load again, which undoes the retirement.
- A RoleBinding can't be updated: applying changed YAML again fails with 400. To change one, add the new binding, then delete the old one, so that the verb is never open in between.
- The server refuses a new binding whose role doesn't exist. A role deleted later leaves its bindings in place and silent, and the verbs they covered open again if nothing else covers them.

### Improvers

```yaml
apiVersion: rbac.chthonios.org/v1
kind: Role
metadata: {name: kit-contributor, namespace: context-kit}
spec:
  rules:
    - apiGroups: [kit.chthonios.org]
      resources: [Version, Skill, HookHandler, PersonaProfile]
      verbs: [create]
    - apiGroups: [iac.chthonios.org]
      resources: [Document]
      verbs: [create]
---
apiVersion: rbac.chthonios.org/v1
kind: RoleBinding
metadata: {name: kit-contributors, namespace: context-kit}
spec:
  subjects:
    - {kind: Group, name: kit-contributors, apiGroup: rbac.chthonios.org}
  roleRef: {kind: Role, name: kit-contributor, apiGroup: rbac.chthonios.org}
```

### Releasers

The second binding gives them the improvers' grant as well.

```yaml
apiVersion: rbac.chthonios.org/v1
kind: Role
metadata: {name: kit-releaser, namespace: context-kit}
spec:
  rules:
    - apiGroups: [kit.chthonios.org]
      resources: [Release]
      verbs: [create, update]
---
apiVersion: rbac.chthonios.org/v1
kind: RoleBinding
metadata: {name: kit-releasers, namespace: context-kit}
spec:
  subjects:
    - {kind: Group, name: kit-releasers, apiGroup: rbac.chthonios.org}
  roleRef: {kind: Role, name: kit-releaser, apiGroup: rbac.chthonios.org}
---
apiVersion: rbac.chthonios.org/v1
kind: RoleBinding
metadata: {name: kit-releasers-contribute, namespace: context-kit}
spec:
  subjects:
    - {kind: Group, name: kit-releasers, apiGroup: rbac.chthonios.org}
  roleRef: {kind: Role, name: kit-contributor, apiGroup: rbac.chthonios.org}
```

### Administrators

They close `update` and `delete` on what exists, and `delete` on `Release`, for everybody else. Uploading over an existing document is an `update` on the server, so only an administrator can repair a damaged document, by publishing the same files again. The second binding gives them `create` for a missing one.

```yaml
apiVersion: rbac.chthonios.org/v1
kind: Role
metadata: {name: kit-admin, namespace: context-kit}
spec:
  rules:
    - apiGroups: [kit.chthonios.org]
      resources: [Version, Skill, HookHandler, PersonaProfile]
      verbs: [update, delete]
    - apiGroups: [kit.chthonios.org]
      resources: [Release]
      verbs: [delete]
    - apiGroups: [iac.chthonios.org]
      resources: [Document]
      verbs: [update, delete]
---
apiVersion: rbac.chthonios.org/v1
kind: RoleBinding
metadata: {name: kit-admins, namespace: context-kit}
spec:
  subjects:
    - {kind: Group, name: kit-administrators, apiGroup: rbac.chthonios.org}
  roleRef: {kind: Role, name: kit-admin, apiGroup: rbac.chthonios.org}
---
apiVersion: rbac.chthonios.org/v1
kind: RoleBinding
metadata: {name: kit-admins-contribute, namespace: context-kit}
spec:
  subjects:
    - {kind: Group, name: kit-administrators, apiGroup: rbac.chthonios.org}
  roleRef: {kind: Role, name: kit-contributor, apiGroup: rbac.chthonios.org}
```

### The roles themselves

The bindings above don't protect themselves. `Role` and `RoleBinding` are kinds too, and stay open until a binding covers them. On a server with no other bindings, anyone could delete `kit-releasers`, rewrite `kit-releaser` or add a binding for themselves. A binding in `context-kit` alone is not enough: a binding in `default` applies in every namespace, and grants add up. So bind the kinds in `default`:

```yaml
apiVersion: rbac.chthonios.org/v1
kind: Role
metadata: {name: kit-rbac-admin, namespace: default}
spec:
  rules:
    - apiGroups: [rbac.chthonios.org]
      resources: [Role, RoleBinding]
      verbs: [create, update, delete]
---
apiVersion: rbac.chthonios.org/v1
kind: RoleBinding
metadata: {name: kit-rbac-admins, namespace: default}
spec:
  subjects:
    - {kind: Group, name: kit-administrators, apiGroup: rbac.chthonios.org}
  roleRef: {kind: Role, name: kit-rbac-admin, apiGroup: rbac.chthonios.org}
```

This affects the whole server, not only the kit: from then on only this group can change any role or binding. A server may already have such a binding, for example its `super` role. Check with `list_resources` before you add one. Apply it last, as someone who is in that group (or as the bootstrap user, which the server's own `super` role covers), or you lock yourself out.

### Reading

Reading stays open only while no binding covers `get` and `list`. A role such as `super` (`*` on `*`) covers them, and everyone else then gets 403: agents can't read the kit, and fall back to the packaged copies. If that is so on your server, add a reader grant. It covers everyone who loads, including those who publish, since publishing reads versions first:

```yaml
apiVersion: rbac.chthonios.org/v1
kind: Role
metadata: {name: kit-reader, namespace: context-kit}
spec:
  rules:
    - apiGroups: [kit.chthonios.org]
      resources: [Version, Release, Skill, HookHandler, PersonaProfile]
      verbs: [get, list]
    - apiGroups: [iac.chthonios.org]
      resources: [Document]
      verbs: [get, list]
---
apiVersion: rbac.chthonios.org/v1
kind: RoleBinding
metadata: {name: kit-readers, namespace: context-kit}
spec:
  subjects:
    - {kind: Group, name: system:authenticated, apiGroup: rbac.chthonios.org}
  roleRef: {kind: Role, name: kit-reader, apiGroup: rbac.chthonios.org}
```

`Namespace` needs no reading grant: publishing treats a refused `list` of it as present.

### The namespace

The first `publish_skill` or `kit publish` creates the namespace `context-kit` when it is missing. That is a `create` on `Namespace` (group `iac.chthonios.org`). If `Namespace` is bound on your server, have an administrator create `context-kit` first, or the first publish fails.

### What config_info says

- `releaseProtected` is true only when `create` and `update` on `Release` are each covered by a binding in `context-kit` or `default`, and no binding for `system:unauthenticated` grants them. Otherwise it is false, with a warning. It doesn't check `delete`.
- `rolesProtected` is true only when bindings in `default` (or in no namespace) cover `create`, `update` and `delete` on `Role` and `create` and `delete` on `RoleBinding`, in `rbac.chthonios.org`, and no binding for `system:unauthenticated`, in `context-kit` or `default`, grants any of them. When `releaseProtected` is true and `rolesProtected` is false, it warns that anyone who can write to the server can change the roles that protect releases.
- When the rules can't be read (403, a server that is down, a slow one), both are null with a `note`, and there is no warning.
- It doesn't check reading, nor the `update` and `delete` grants on documents and versions.

## Graph sessions

Use the full graph reference throughout a session. For example, to read its history:

```json
{"graph":{"namespace":"acme","apiVersion":"prov.chthonios.org/v1","kind":"Entity","name":"g-annual-report"},"limit":20}
```

Pass this input to `graph_activity`. For a Statement inventory use `graph_children` with the same graph plus `kind: "Statement"` and `apiVersion: "context.chthonios.org/v1"`. The apply and set_status tools derive the service parent annotation from each Statement's reference-valued context. To include pre-existing unparented Statements, query by context.

Use one session ID per conversation. Record one completed or failed outcome for each graph-level ingest, review round or revision attempt. Assign the workflow a stable ID, record the outcome time in epoch milliseconds and summarize what changed in one note. For example, “Reviewed 38 claims from the annual report. Accepted 32, deferred 6 pending source confirmation.” Reuse the ID and time when retrying a partial write. A new workflow attempt gets its own ID. Routine questions and transcript checkpoints are silent. Save the accumulated transcript with the same session ID at each checkpoint. A session spanning multiple graphs should record the relevant turns against each graph.

Both session write tools accept an optional `execution` object, for example `{"agent":"Codex","model":"example-model","reasoningLevel":"high"}`. Supply available settings from the host. The transcript Document carries the latest supplied snapshot as JSON in its `context.chthonios.org/session-execution` annotation, readable with `get_resource`. Workflow Events retain their own snapshot in `spec.context.execution`, which `graph_activity` returns. Changing settings at a checkpoint produces no extra Event.

`execution` also takes `kit`, a list of the version names that `load_skill` returned, such as `["reconcile-acb7b910852d"]`. Pass the versions the run followed, so a graph's history shows which skill versions produced it. Each must be a plain item name of at most 60 characters followed by `-` and 12 lower-case hex characters. Tools accept one optional `chth-ctx-` prefix on item inputs. Leave it off version names.

IAM identifies the credential holder. A per-user profile supports personal attribution. With shared automation credentials, identify the service account as such and omit personal attribution. If IAM cannot identify the session, continue without an actor and report the gap.

## Cache

One directory per server under `cacheDir` (default `~/.cache/chthonios-mcp/<host>_<port><path>_<hash>/`, where `<hash>` is 8 hex characters of the profile's sorted reference namespaces, so profiles on one server with different `referenceNamespaces` don't share a catalogue). It holds `catalogue.json` (every reference-namespace term: reference, CURIE, types, label, comment, domain, range, super-terms; with `builtAt` and `baseUrl`) and the kind schemas fetched on demand. It builds on first use (about 9,100 Statements) and is rebuilt in the background when older than `cacheTtlHours` (default 168). Call `refresh_cache` after loading new vocabularies. Writes are atomic; a corrupt file is rebuilt.

Loaded kit versions are under `kit/<item>/<version hash>-<render>/` in the same directory. The `<render>` part covers the command and kit setting the files were rendered for. A folder is replaced whole on every load, so nothing in it is kept.

The commands `terms` and `check` use the same `cacheDir`, so the tools and the server share one catalogue per server.

## Testing

```sh
npm test
```

`node --test` against an in-process fake server; no running service needed.
