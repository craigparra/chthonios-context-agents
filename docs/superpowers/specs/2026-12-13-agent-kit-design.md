# The agent kit on the server: design

Status: approved 2026-12-13.

## Intent

`chthonios-context` is a knowledge graph for agents first: a trusted, shared brain that learns. People set its goals and look in from above. Its first use is producing corporate software.

Today the skills that use the brain sit outside it. They are copied into each harness by npm and change only when a person releases a package. This design moves them in. An agent can find a skill on the server, load it mid-session, run its scripts, and publish a better version for every other agent.

## The programme

This is the first of four projects. Each gets its own design.

| | Project | Delivers |
|---|---|---|
| **1** | **The kit on the server (this design)** | Skills, scripts, hook handlers and personas as versioned graph resources, found and loaded on demand |
| 2 | Measurement | Whether one version does better than another: benchmark runs, evidence from real use, and the promotion rule |
| 3 | The agent server | Personas running beside chthonios with their own credentials, woken by events and schedules: reconciling, cross-checking, improving terms, removing duplicates |
| 4 | The improvement loop | Ingesting or using a skill produces evidence, evidence produces revisions, and revisions are promoted, archived or pruned |

Separate and small: make eval mode the default in `ingest`, with ontologist review as the other mode and a second persona checking the first one's work.

## Decisions by the owner

- The brain serves agents first. People get a view into it.
- Scripts are part of a skill. They give agents repeatable behaviour that doesn't have to be worked out again each time.
- Hook handlers load through one generalised hook in each harness.
- The whole kit improves itself, personas included, not only skills.
- **The boundary is the deployed service.** Changes to services go through people. Anything inside the brain is free to learn.
- Anything that touches eval needs a person.
- Skills load on demand (Approaches, option B).
- The document store must be reliable at the scale a self-improving kit could reach, so fixing it is part of this project.

### Where the boundary falls

The owner's decisions, applied to each kind of change:

| Free to learn | Needs a person |
|---|---|
| Kit versions: skills, scripts, handlers, personas | chthonios, the eval service, the agent server and the npm package |
| Corpora, Statements, evidence and corpus vocabulary terms | `Route`, `CustomResourceDefinition`, `Role` and `RoleBinding` resources: they're stored in the server, but they change what it runs and who may act |
| Heuristics in an organisation's own namespace | The `eval` namespace: methods, gates and shared heuristics |
| | The promotion rule (project 2) |

Role bindings enforce this, not instructions in a skill.

## Goals

- An agent finds and loads a skill without a restart or an install.
- Scripts, reference files and relative links work exactly as they do in a local skill.
- A published version never changes, and a session keeps the version it started with.
- Any version can be traced to the one it revised, and rolled back to in one call.
- The same kit works in Claude Code, Codex and OpenCode.

## Non-goals

- Measuring versions, or promoting them automatically (project 2).
- Running personas (project 3). Here they can only be published and loaded.
- Pruning old versions (project 4). Nothing is deleted.
- Running scripts on the server.
- A user interface. The kit is ordinary resources and documents, so the existing one can show it.

**Anti-goals.** It fails if loading a skill needs a round of confirmations, if an unmeasured change quietly reaches every agent, or if a hook slows down each tool call.

## Approaches

| Option | Trade-off |
|---|---|
| A. Sync server skills into each harness's skill folder | Native triggering, but leaves static copies in three formats |
| **B. Load on demand into a local cache (chosen)** | Scripts and links work because real files are on disk, and it works mid-session. Triggering depends on our bootstrap skill and hook |
| C. Run scripts on the server as Routes | Nothing runs locally, but scripts can't see the workspace and must suit the JVM |

## Vocabulary

A new reference vocabulary, `kit` (`kit.chthonios.org/v1`), in the context pack. `Skill`, `HookHandler` and `PersonaProfile` share the parent class `kit:Item`. A general agent ontology isn't needed: PROV, `eval` and `sdlc` already cover plans, sessions and personas.

| Kind | Is a | Holds |
|---|---|---|
| `Skill` | `prov:Plan` | Name, and the description used to decide when it applies |
| `HookHandler` | `prov:Plan` | Its name and description |
| `PersonaProfile` | `prov:Plan` | Instructions for acting as a persona. `kit:persona` refers to an `sdlc:Persona` |
| `Version` | `prov:Plan` | One immutable version: `dcterms:isVersionOf` its item, `prov:wasRevisionOf` the version it changed, a sequence number, the description at that version, its main file, what it requires, and its manifest. A hook handler's version also holds its event and optional tool matcher, so that changing them takes a release |
| `Release` | `prov:Entity` | Named after its item. `kit:releases` refers to the current version. Also holds the reason and the previous version |

`Release` is a separate kind because chthonios grants access by kind and name. Publishing and releasing can then be different permissions.

The manifest is JSON in a string property, as `eval:parameters` is:

```json
{"files": [
  {"path": "SKILL.md", "document": "reconcile-4f1c09ab77de--SKILL.md", "sha256": "…"},
  {"path": "scripts/diff.js", "document": "reconcile-4f1c09ab77de--scripts--diff.js", "sha256": "…"}
]}
```

## On the server

- Everything is in one reserved namespace, `context-kit`, with no parent link, so a write grant on `context` doesn't reach it. `discover` leaves it out of the corpora, and `index_corpus` refuses it.
- A version's content hash is the SHA-256 of what defines it: its description, main file, required items, runtime, event and matcher, and each file's path and SHA-256. It is taken over compact JSON (UTF-8 without `\u` escapes for non-ASCII text, no spaces, keys sorted by code point at every level, absent keys left out): `description` (the text of the version's own `dcterms:description`, without its language), `event`, `files` (objects with `path` and `sha256`, sorted by path), `main`, `matcher`, `requires` (always a list, even of one: `<Kind>/<name>`, sorted) and `runtime`. It leaves out document names, which contain the hash, and also the sequence, the change note and the revised version. Publishing identical content therefore gives the version that already exists.
- `files` and `requires` are sorted by code point too. `requires` and `runtime` are always lists in the hash. `description`, `event`, `main` and `matcher` hold exactly one value each, and publishing refuses more.
- In the hash, text is taken as it is, without trimming or normalising. SHA-256 values are lower-case hex. Paths are relative, use `/`, and have no `.` or `..` segments. `requires` and `runtime` hold no duplicates.
- An item's name is unique in `context-kit` across skills, hook handlers and persona profiles, ignoring case, because releases and versions are named after the item alone. Publishing refuses a name that an item of another kind has.
- Agents find an item by the description of its released version. The item's own description is only a first summary.
- An item is retired by setting `owl:deprecated` to true on its `Release`. Finding and loading skip it.
- A version that merges others has a `wasRevisionOf` for each of them, and a sequence one more than the highest it revises.
- A version is named `<item>-<first 12 characters of its content hash>`. Two agents revising the same version at once get two names, so neither overwrites the other. Branches are allowed, and `wasRevisionOf` shows them.
- Document names are the version name, then the path with `/` written as `--`. The manifest is the authority on paths. Publishing refuses two paths that give the same document name, ignoring case.
- Publishing uploads the documents, reads them back, then writes the `Version`. A failed publish leaves stray documents but no version. A retry reuses a stray document whose SHA-256 matches. Scripts are run through their interpreter, because the manifest holds no file mode.

## Finding and loading

Four MCP tools:

| Tool | Does |
|---|---|
| `find_skills` | Lists released items, filtered by words and by type. Returns name, description and version |
| `load_skill` | Loads an item's released version, or a named one. Returns the main file's text, its folder, the file list and the version reference |
| `publish_skill` | Publishes a local folder as a new version, with the version it revises and a note on what changed. `dryRun` shows the differences |
| `release_skill` | Points an item's `Release` at a version, with a reason. Rolling back is the same call with an older version |

`load_skill` reads the `Release`, then the `Version`, then the documents, checks every hash, and writes the files to a temporary folder that it renames into place:

```
~/.cache/chthonios-mcp/<server>/kit/reconcile/4f1c09ab77de-<render>/
  SKILL.md
  scripts/diff.js
```

- **Integrity.** If a hash differs, nothing is written and the load fails, naming the file. A manifest path that is absolute, contains `..`, or matches another when case is ignored is refused.
- **Rendering.** `{{CLI}}` is replaced after the hash check. The `<render>` part of the folder name covers the CLI version and profile.
- **Pinning.** The MCP server remembers which version of each item it loaded, for as long as it runs. A release made mid-session applies to the next session, unless the agent asks for that version by name.
- **Scripts** run through the harness's own shell, under its usual permission prompts. There is no tool that runs them. Node 20 is always available. A version that needs anything else says so, and `load_skill` warns when it's missing.
- **Requirements.** `load_skill` names the items a version requires. It doesn't load them.

### Tracing use

`load_skill` returns the version reference, and the session tools' `execution` object gains an optional `kit` list. Graph events and transcripts then record which versions produced a result. Project 2 depends on this.

## Bootstrap

The installer puts one skill in each harness, `chth-ctx-skills`, beside the MCP server entry. It explains how to find, load, improve and publish.

`ingest`, `ingest-api`, `reconcile` and `research` stop being installed as static copies. They stay in the npm package for two uses:
- As the first published versions. `chth-ctx kit publish` seeds a server with them, and a person runs it.
- As the fallback. If the server is unreachable or has no kit, `find_skills` and `load_skill` serve the packaged copies and say so.

**Package upgrades never override the brain.** After an upgrade, `kit publish` adds the packaged skills as new versions. It moves a `Release` only when that release still points at an earlier packaged version. Otherwise it reports that the two have diverged, so an agent can merge them.

`update` removes the four installed folders the way it removes any folder it wrote: if one was edited, it asks first.

## Hooks

`install` registers one dispatcher for `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse` and `Stop`.

- **At session start** it reads the released handlers from the server, loads them, and records the list under the session's ID. It also gives the agent a short list of released skills, at most 8,000 characters, so it knows what it could load.
- **On other events** it reads only that local list, with no network access, and exits at once if nothing matches. It's a small file with no dependencies, because starting the full CLI on every tool call is too slow.
- **Failures never block the agent.** A handler that fails or passes its time limit is logged and skipped.
- **A handler can't widen permissions.** It may add context or deny a tool call. The dispatcher removes any decision that approves one.

Claude Code and Codex both use command hooks that take JSON on standard input and share these event names. Codex records a hash of each hook it trusts. A fixed dispatcher therefore needs trusting once, which also means that Codex won't ask again when the handlers behind it change. The kit setting below is the control for that.

OpenCode uses a JavaScript plugin in `.opencode/plugins/`, which would call the same dispatcher. Its event names still need checking.

## Trust

A loaded skill is instructions that agents follow, and its scripts run with the user's access. chthonios leaves a kind open until a role binding covers it. The local server has no bindings today, so anyone who can reach it can write to it.

**Grants**, documented in `docs/mcp.md`. As with corpora, the tools create none:

| Who | In `context-kit` |
|---|---|
| Anyone who improves the kit | `create` on `Document`, `Version` and the item kinds. No `update` or `delete` |
| Whoever releases | Also `create` and `update` on `Release` |

**The kit setting**, in each profile:

| Value | Effect | Default for |
|---|---|---|
| `full` | Skills, scripts and handlers | A server on this machine |
| `text` | Skills load without their scripts, and handlers are ignored | Any other server |
| `off` | Packaged skills only | |

`install` asks once for a server that isn't local. `config_info` shows the setting, and warns when no binding protects `Release`.

**Who releases, for now.** Agents publish versions freely from the first day. Until project 2 can measure a version, a person releases it, and can release several in one call. After that, a measured win releases it. This follows the rule already agreed, that a version goes live by winning.

## Work in each repository

| Repository | Change |
|---|---|
| `chthonios-context-agents` | The four tools, the cache, `chth-ctx kit`, the bootstrap skill, the dispatcher and installer support for it, the kit setting, and the `execution` field |
| `chthonios-context` | The `kit` vocabulary through the usual pipeline, its `index.md`, and `context-kit` listed as reserved in `context/index.md` |
| `chthonios` | Reliable document writes (below) |

### Reliable document writes

Today `DocumentsApi.create` writes the bytes under the document's own name, then authorises the write, and deletes the bytes if that fails. On a file or MinIO store, a refused upload therefore destroys the existing document. The owner knew of this and accepted it at the time. `FileStore.writeFile` also ignores the result of Camel's `send`, which reports a failure on the exchange instead of throwing it, so a failed disk write can look like a success.

The new order of a write:

1. Write the bytes to a new key that no other upload uses: the document's path and name plus an upload ID. Compute their SHA-256 on the way.
2. Save the `Document` resource, which authorises the write. Its spec records the storage key and the hash. Saving it is the moment the new content becomes visible.
3. If step 2 fails, delete only the new key. The existing document is untouched.
4. If it succeeds, delete the key it replaced after a delay (60 seconds by default), and only if the resource still doesn't point to it. If that fails, or the server restarts first, an unused file remains and nothing is lost. The delay is needed because chthonios saves a resource twice per write: without it, two overlapping uploads could leave the resource pointing at deleted bytes.

- **Why the key isn't the hash:** two uploads of the same content would share a key, so one failing could delete the other's bytes. The hash is for checking content.
- **No rename:** S3-style stores have no atomic rename, and the resource already says where the bytes are.
- **Existing documents** have no recorded key, and are read and deleted at their old location. Nothing is migrated.
- **Re-applying a document's YAML** without the new fields, or with older ones, keeps the content the server has.
- **Failed writes** throw on every store.
- **A read during a replacement** may find the old key just deleted. It reads the resource again and retries once.
- **Stores that keep the bytes in the resource** already change both together. They gain only the hash.

Clearing up unused files left by a crash between steps 1 and 2 is left for later.

**Order of work:**
1. The vocabulary, and reliable document writes.
2. Publish, release, find and load.
3. The bootstrap skill, seeding, and the installer change.
4. Hooks.

Each step is useful without the next. The corpus discovery work has to be committed first, because this builds on it.

## Tests

Against the existing fake server:
- Publish, release and load a skill that has a script in a subfolder, then run the script from the cache.
- Refuse a changed document, an unsafe path, and paths that differ only in case.
- Keep the pinned version when a release changes mid-session.
- Two revisions of one version published at the same time both survive.
- Fall back to the packaged skills when the server is down or has no kit.
- A package upgrade leaves a release made on the server alone.
- The dispatcher: no network access after session start, a failing handler, a slow handler, and an approval that gets removed.
- `text` and `off` behave as described.
- Installing, updating and uninstalling leave no hook entries or folders behind.

In `chthonios`, for the file and MinIO stores:
- A refused upload leaves the existing document readable and unchanged, and leaves no new file.
- A replacement is readable, has the right hash, and removes the old file.
- A failed write is reported as a failure.
- A document stored before this change can still be read, replaced and deleted.

Then one live check, with the owner's agreement: seed the local server, improve `research` in one session, release it, and load it in a session in another harness.

## Left to the builder

Module layout, tool wording, the search ranking in `find_skills`, handler time limits, property names in `kit` beyond those above, and where each harness keeps its hook configuration.
