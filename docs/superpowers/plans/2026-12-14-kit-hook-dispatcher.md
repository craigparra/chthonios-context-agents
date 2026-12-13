# Kit hook dispatcher implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal** — Install one dispatcher per selected harness. At session start, list released skills and pin eligible released handlers. Run subsequent events locally, with bounded cost, without widening a tool's permissions.

**Architecture** — A small dependency-free Node program handles JSON events. Only session startup can launch the version-pinned toolkit to read the server. Claude Code and Codex send command events. A thin OpenCode 2 plugin translates native events to the same contract. The installer manages these artefacts alongside its existing MCP and skill entries.

**Tech stack** — Node 20 on macOS and Linux, Node built-ins on the event path, existing JSONC editor, kit store, profile configuration and fake server.

**Spec** — [Approved agent kit design, step 4](../specs/2026-12-13-agent-kit-design.md#hooks), with the 14 December trust decision below. The [eval-first update](2026-12-14-eval-first-ingest.md) goes first and is independent of dispatch. The owner is running the distributed skills trial separately.

## Global constraints

- Use the kit service through existing clients, with an explicit API version. No new service endpoints, grants, kit writes, seeded handlers, eval changes or dependency on the agent server. Do not change the user's actual harnesses or trial server during tests.
- Use the five existing events in `src/kit/version.js`. Keep the skill list at or below 8,000 characters, using whole name/description rows, ordered by name, with a truncation notice. Use only released items. Never run an invocation merely because someone published or explicitly loaded a version.
- One start snapshot per harness, installation and session. Later events read local state only. A later release takes effect at the next session start. Failure, timeout or missing state produces a no-op. Only an intentional, well-formed pre-tool denial can block a call.
- The dispatcher never grants permission, changes arguments, executes arbitrary commands from a response or continues a stopped turn. A handler is trusted executable code running with local user access. Output filtering is not a sandbox. The dispatcher itself makes no network requests after startup. Do not promise that an arbitrary external program is prevented from using the network.
- Make changes on an isolated branch based on the tested release files. Preserve the outstanding release edits in both repositories. Use temporary homes and workspaces, offline fixtures and no real credentials.

## Trust decision

Use the selected MCP profile. A profile pinned at install takes precedence over the environment's profile name, then the configured default applies. Use the MCP target even when a separate CLI base override is present. Never change any profile to enable handlers during installation.

| Setting and server | Startup discovery | Automatic handlers |
|---|---|---|
| `off` | No service requests | Disabled |
| `text` | Released skills | Disabled |
| `full`, both release and role protection verified | Released skills | Enabled |
| `full`, protection known to be open | Released skills | Disabled except for the explicit loopback development setting |
| `full`, either check unknown, unreadable or timed out | Released skills when available | Disabled, including in development |

The development setting is **`allowUnprotectedHooks: true`** in an explicit personal profile for `localhost`, `127.0.0.1` or `[::1]` only. Default false. Require a real boolean, an explicit loopback URL and the effective full setting. A LAN address, redirect, hostname prefix, environment flag or project manifest cannot enable this exception. An open dev server lets anyone able to release a handler run code locally. Warn once at start when using the exception and show the effective decision in `config_info`. Leave manual `find_skills` and `load_skill` unchanged.

## Review focus

1. A handler must never run because a profile has fallen back to localhost, an old start succeeded, a check timed out or a project supplied the dev switch.
2. Mismatched versions, tampered cache files, malicious paths and session collisions must not select the wrong code.
3. A slow handler, runaway matcher, noisy child or child still holding stdout must not stall the harness.
4. An approval, rewritten input, nonzero exit or stop continuation must not escape the adapter. Check a real denial separately from a handler failure.
5. Existing hooks, edited files, user trust decisions and legacy manifests must survive repeated installs, scope changes, partial failure and uninstall.

## Interfaces and proposed defaults

- `src/hooks/dispatcher.cjs` is the installed executable. Use Node built-ins only. Start the pinned `npx -y @chthonios/context-agents@<version> hooks start` helper only for SessionStart. Send only the selected profile to the helper, never prompts, transcripts or tool payloads. Pin in installer-generated data, never from stdin. No package lookup for subsequent events.
- Normalised input uses `{hook_event_name, session_id, cwd, tool_name?, tool_input?, tool_response?, prompt?, last_assistant_message?}`. Accept only fields for that event. A handler receives JSON on stdin and returns one JSON object `{additionalContext?, permissionDecision?, permissionDecisionReason?}` on stdout. Limit input to 1 MiB, each output to 32 KiB and the combined visible context to 8,000 characters, discarding excess without splitting a Unicode character. Run JavaScript entry points (`.js`, `.cjs`, `.mjs`) via Node and `.sh` via `/bin/sh` with a literal file argument. Skip unsupported mains and missing prerequisites.
- Start helper returns `{skills:[{name,description,version}], handlers:[{name,version,event,matcher?,dir,main,files:[{path,sha256}]}], reason}`. These file hashes cover **rendered** bytes after the kit verifies the original version. No credentials, unrestricted shell strings or raw error bodies in state or logs.
- A private session file holds only the handler snapshot and local identity information. Use a SHA-256 key over a JSON array of the harness, canonical dispatcher path, package version, selected profile argument and session ID, never raw IDs as paths. Store the pointer under the user's state directory, outside the project. Keep executable files in the existing per-server kit cache. Use owner-only permissions, atomic replacement, no symlinks. Invalidate stale state before refresh, including on resume and compaction. A failed refresh must leave no usable prior list. Stop ends a turn, so keep the snapshot. Reap only owned session files on startup after seven days of inactivity. Do not reuse an expired snapshot.
- Proposed limits are 5 seconds for startup discovery, 500 ms per handler, 1.5 seconds total handler work per event and a 10-second outer harness timeout. Bound matcher evaluation too. Never spawn a handler process for a missing list or unmatched handler. Log only fixed failure codes, event, validated name and duration locally. Never log input, stderr, environment values or response text.

### Task 1 — Resolve policy and collect a verified startup snapshot

**Files** — Create `src/hooks/start.js`, `src/commands/hooks.js`, `test/hooks/start.test.js`. Modify `bin/cli.js`, `src/mcp/config.js`, `src/mcp/tools/terms.js`, `test/mcp/config.test.js` and `test/mcp/tools-read.test.js`. Reuse `makeCtxFor`, `releaseProtection`, `KitStore`, `Kit` and the existing hash and render helpers.

**Interface** — Export `hookPolicy(profile, protection)` returning `{enabled, reason}` and `startHooks(ctx)` returning the snapshot above. The internal CLI accepts only the optional profile argument and writes one JSON object. The runtime owns timeouts and session state. Share the pure policy with `config_info`. Keep profile headers private.

- [ ] **1. Test the matrix first.** Use a fake server with released, draft, retired, corrupt and packaged-only items. Assert zero requests for off, no handler file fetch for text or blocked, no prompts and no writes. Exercise active-profile precedence, explicit dev true, false, string values, remote and loopback lookalikes, roles open and a failed check. Verify the startup list uses the **released version's** description.

```js
assert.equal(hookPolicy(localFull, open).enabled, false);
assert.equal(hookPolicy({ ...localFull, allowUnprotectedHooks: true }, open).enabled, true);
assert.equal(hookPolicy(remoteFullWithDevFlag, open).enabled, false);
assert.equal(hookPolicy(localDev, { protected: true, rolesProtected: null }).enabled, false);
assert.deepEqual(blocked.handlers, []);
assert.deepEqual(snapshot.handlers.map(h => h.version), [releasedVersion]);
```

- [ ] **2. Run** `node --test test/hooks/start.test.js test/mcp/config.test.js test/mcp/tools-read.test.js`. Expect the missing policy/start interface to fail.
- [ ] **3. Implement.** Use one discovery pass, exclude packaged fallbacks, read version metadata for event and matcher, verify the current release still selects that exact non-retired version, check each original file and render through the existing kit path. Compute expected hashes from verified originals after rendering. Skip a broken handler individually. Keep output deterministic by item name. Bound reads and startup time. Use a literal profile from the user's normal configuration for the local exception. An implicit default, interpolated base URL or project-selected config file is ineligible for that exception. The parent enforces a hard deadline even if the CLI hangs.
- [ ] **4. Verify** the focused suite and a spawned CLI with an empty home, a fake service and an explicit profile. Assert that fixture secrets and raw diagnostic bodies are absent from stdout and stderr.
- [ ] **5. Commit** as `feat(hooks): resolve trusted releases at session start`.

### Task 2 — Dispatch locally and constrain handler results

**Files** — Create `src/hooks/dispatcher.cjs`, `test/hooks/dispatcher.test.js` and inert fixtures under `test/hooks/fixtures/`. Helper code executed by Node's test discovery must have no top-level side effects.

**Interface** — Export `dispatch(input, installation)` returning `{additionalContext?, denyReason?}`. Installation data contains harness, scope root, pinned package version, optional profile and dispatcher location. The standalone entry point takes validated generated arguments, reads stdin and encodes host output. A worker in this same file can isolate regex and handler deadlines without external packages.

- [ ] **1. Write subprocess tests** for all five events, nested main files and dependencies, repeated starts, separate workspaces, simultaneous sessions, unrelated profiles, malformed state, altered bytes and symlinks. Include timeout, output overflow, invalid JSON, approval, deny, deny mixed with approval and subsequent successful execution. Verify there is no package resolution or network after startup.

```js
assert.equal(requests.length, requestsAtStart);
assert.equal(helperStarts, 1);
assert.deepEqual(await dispatch(approveEvent, install), {});
assert.deepEqual(await dispatch(denyEvent, install), { denyReason: 'protected file' });
assert.deepEqual(await dispatch(stopEvent, install), {});
assert.ok(startContext.length <= 8000);
```

- [ ] **2. Run** `node --test test/hooks/dispatcher.test.js` and verify failure due to the missing local dispatcher.
- [ ] **3. Implement the lifecycle.** Write a fresh empty snapshot before starting discovery, replace it only with the winning generation, and keep old completions from restoring stale state. Check session ownership, containment, file type and hashes for matched handlers, including helper files. Reject extra files and links. Use literal interpreter arguments, no shell interpolation and a minimal child environment, excluding credentials and harness control files. Apply matchers only to tool names, isolate untrusted regex work under a deadline, and clean up timed-out child processes. An event with no match must never launch a handler.
- [ ] **4. Implement the output filter.** Build a fresh result from allowed fields. Preserve the first valid pre-tool deny with a bounded reason. Otherwise combine context in stable order. Ignore approvals, replacements, permission escalation, control fields, and all Stop output. Invalid results and failures do not block the agent. On startup list skills before handler context. Test a new turn after Stop.
- [ ] **5. Verify** the focused suite from a copied dispatcher with no dependencies. Remove the fake server and replace the package runner with a failing sentinel after startup. Record no-op timing separately from matched timing. Assert entry and helper tampering skip execution, missing state performs no network recovery and a hung child cannot prevent a later handler running within the total budget.
- [ ] **6. Commit** as `feat(hooks): dispatch pinned local handlers with bounded execution`.

### Task 3 — Translate harness events

**Files** — Extend `src/hooks/dispatcher.cjs`. Create `src/hooks/opencode.js`, `src/install/hook-config.js`, `test/hooks/hosts.test.js`, `test/hooks/opencode.test.js` and `test/install/hook-config.test.js`.

**Interfaces** — Export `hookAssets(harness, scope, env, {version, profile})` from the installer module. Return a list of `{file, content}` for dedicated files and optional `{file, groups}` for shared settings. Groups map each event to one matcher group containing one command. Export `editHookGroups(text, previous, desired)` returning the new text and ownership of created containers. Use a stable OpenCode plugin ID `chthonios.context.kit`.

- [ ] **1. Build host fixtures.** Exercise the installed versions (Claude Code 2.1.346, Codex 0.175.0 and OpenCode 2.3.2). Verify the five events, subdirectory launches, paths with spaces, home overrides and a foreign hook on the same event. Test that the OpenCode adapter cannot change a saved user message, that a failing handler is harmless and that an intentional denial actually prevents a harmless test tool from making a marker file.

```js
assert.equal(hostResult.hookSpecificOutput.permissionDecision, 'deny');
assert.equal(Object.hasOwn(hostResult.hookSpecificOutput, 'updatedInput'), false);
assert.deepEqual(stopResult, {});
assert.equal(prompt.text, originalPrompt);
assert.equal(existsSync(markerAfterDenial), false);
```

- [ ] **2. Run** `node --test test/hooks/hosts.test.js test/hooks/opencode.test.js test/install/hook-config.test.js`. Expect missing host adapters.
- [ ] **3. Implement command adapters.** Use [Claude Code settings](https://code.claude.com/docs/en/hooks) in `.claude/settings.json` or the user settings, and [Codex hooks](https://developers.openai.com/codex/hooks/) in `.codex/hooks.json` or `$CODEX_HOME/hooks.json`. Respect the installer's custom home paths. Install the dispatcher next to each harness config under `hooks/chth-ctx.cjs`. Use quoted portable project-root resolution (Claude project dir, Codex git root with a missing-root guard). Never embed an absolute developer checkout path in a project install. Emit only `hookSpecificOutput` with the real event name plus context or pre-tool denial fields. Use `{}` for Stop, unhandled cases and failures. Leave Codex trust approval to the user.
- [ ] **4. Merge settings without replacing arrays.** Edit only the owned event groups. Preserve other groups, comments, order and unrelated settings. Reject duplicate keys or ambiguous managed groups before writing, remove empty containers only when owned, and preserve the previous state byte-for-byte on no-op or rollback.
- [ ] **5. Implement [OpenCode 2 plugin discovery](https://opencode.ai/docs/plugins/) and [server hooks](https://opencode.ai/docs/build/plugins/server).** Place `chth-ctx.js` under `.opencode/plugins/` or the global OpenCode config's `plugins/`. Keep the dispatcher outside plugin discovery, in the sibling `hooks/` folder. Use a default export with `id` and `setup(ctx)`, matching the installed `@opencode/plugin@2.3.2` types. Subscribe to `session.created` and `session.idle` via `ctx.event.subscribe` and key by `event.data.sessionID`. Initialise once at first session use for resumed sessions with no creation event. Never initiate discovery on tool events. Use `ctx.session.hook("prompt")` for UserPromptSubmit, add pending context in `ctx.session.hook("context")` once per session/turn as applicable. Map `ctx.tool.hook("execute.before")` and `"execute.after"` to the tool events. Dispose subscriptions on reload and clear per-session memory on deletion. Catch failures separately from deliberate denials. Verify whether rejecting the before callback prevents execution in 2.3.2. If it cannot, use an enforced host interception point and report any coverage gap before claiming parity. A permission callback alone does not cover tools that never request permission.
- [ ] **6. Verify** the focused suite with real JSON examples and a disposable plugin-host test. Check additions exactly once, including when creation races with the first prompt. A handler returning an approval must never grant a permission. A second plugin's callback must survive removal.
- [ ] **7. Commit** as `feat(hooks): translate Claude Code, Codex and OpenCode events`.

### Task 4 — Make hook installation reversible

**Files** — Modify `src/install/{manifest,engine,commands,paths}.js` and `src/install/hook-config.js`. Create `src/install/hooks.js` and `test/install/hooks.test.js`. Update `test/install/{engine,commands,manifest}.test.js` and adapter tests with changed expected artefacts.

**Interface** — Add manifest entries `{type:"hook-file",harness,file,hash,created?}` and `{type:"hook-groups",harness,file,groups,created?}`. Use one reversible action per file, keyed by type, harness and path. Recompute allowed paths from scope and environment. Derive allowed historical groups from version and profile rather than accepting arbitrary instructions from a manifest. Make one entry-key implementation serve both planner and commands.

- [ ] **1. Test** project and global install, no-op, migration from 0.1.8 and 0.1.9, profile change, target removal, modified dispatcher, a moved config, tampered manifest, symlinks, cancellation, nested launch, both scopes, rollback after a late failure and uninstall. Use a fresh home with fake harness binaries.

```js
assert.deepEqual(snapshotAfterDryRun, before);
assert.equal(ownedGroupsPerEvent.every(count => count === 1), true);
assert.deepEqual(snapshotAfterSecondInstall, afterFirst);
assert.deepEqual(snapshotAfterInjectedFailure, before);
assert.deepEqual(foreignGroupsAfterUninstall, foreignGroupsBefore);
```

- [ ] **2. Run** `node --test test/install/*.test.js`. Confirm failure for missing actions before wiring the planner.
- [ ] **3. Implement lifecycle.** Include hooks in planning, ownership validation, conflict checks, up-to-date detection, status and removal. Write the dispatcher before registrations, and unregister before removing the file. Use existing rollback with changed-since-preview checks. Keep touched files when removal is declined or unattended and report their paths. Preserve clean legacy migrations. Reject path escapes and writes through symlinks. Never alter Codex trust, permissions or profile settings. A project and global install used together must not double-dispatch. Prefer an active managed project registration of the same harness, without suppressing global handling in unrelated projects. Determine precedence by installed configuration, never by running a registration from a different scope. Never run the hook helper, any handler or service discovery during installation. Retain the existing global Claude MCP adapter.
- [ ] **4. Verify** the install suite, including a project clone under another absolute root. Compare ownership after changing harness sets and removing the last shared entry. Keep local user edits intact and no stale managed registration, empty owned directory or backup after a clean uninstall.
- [ ] **5. Commit** as `feat(install): manage hook dispatchers and preserve existing hooks`.

### Task 5 — Prove the packed workflow and document rollout

**Files** — `test/pack.test.js`, `test/hooks/installed.test.js`, `README.md`, `docs/mcp.md`, `AGENTS.md`. Keep example handlers in test fixtures or fenced documentation only.

- [ ] **1. Add a package-level test, then run** `node --test test/pack.test.js test/hooks/installed.test.js`. Require the tarball to contain the dispatcher, startup helper and OpenCode adapter. Use the packed CLI from a temporary project against the fake server, with a local runner for the pinned package. Register one benign context handler and a pre-tool denial fixture through the existing publish and release APIs. A draft alone must not run. Demonstrate that changing the release affects only the next session.

```js
assert.equal(beforeRelease, 0);
assert.equal(firstSessionAfterNewRelease, 'v1');
assert.equal(secondSession, 'v2');
assert.equal(requestCountAfterToolAndStop, requestCountAfterStart);
assert.deepEqual(ownedFilesAfterUninstall, []);
```

- [ ] **2. Close any package integration gaps found by this test.** Keep changes scoped to the affected task. Demonstrate that all three adapters use the installed dispatcher rather than source files from this checkout. Verify the decision with protected, open-development, unknown, remote text, off and offline profiles.
- [ ] **3. Document** event input, bounded output, trusted execution, the local-only dev exception, configuration locations, startup warnings, session lifetime, Codex review, OpenCode version support, removal and behaviour during an outage. Include one harmless handler example with a dry-run publish and separate release. State the different lifetimes of kit pins, a hook snapshot and a turn. Explain how to disable automatic execution and start a fresh session.
- [ ] **4. Run** the full Node 20 `npm test`, `npm pack --dry-run --json` and `git diff --check`. Exercise the installed harnesses in isolated homes without changing actual user settings, using the available local non-interactive interfaces. Separate adapter fixtures from real host results and record unsupported events explicitly. No live kit or deployment writes.
- [ ] **5. Commit** as `test(hooks): verify packed dispatcher lifecycle and document rollout`. Review the complete branch against the approved design and the trust decision before integration.
