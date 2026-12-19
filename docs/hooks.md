# Session hooks

A session hook runs when something happens in an agent session, such as a start or a tool call. The installer adds one
small dispatcher to Claude Code, Codex and OpenCode 2. It tells the agent which skills are released. If you allow it, it
also runs the hook handlers released on the service.

- [Before you enable handlers](#before-you-enable-handlers)
- [Turn handlers off](#turn-handlers-off)
- [Where hooks are installed](#where-hooks-are-installed)
- [What happens in a session](#what-happens-in-a-session)
- [Write a handler](#write-a-handler)
- [Handler reference](#handler-reference)
- [If a handler does not run](#if-a-handler-does-not-run)

Hooks need version 0.1.10 or later. To add them to an older install, [update it](install.md#update). The package itself
comes with no handlers.

## Before you enable handlers

> **A handler runs with your user account's access.** It can see prompts and tool data, read and change files, and use
> the network. Nothing sandboxes it. Know who can release on the server and what they have released.

Handlers run automatically only when all of these are true.

- The [profile](configure.md#profiles) exists and has an explicit `baseUrl`.
- Its `kit` setting is `full`. This is the default for a server on your own machine.
- Both [protection checks](kit-access.md#check-the-result) are true, so only named people can change releases and roles.
- The agent itself trusts the hook.

| Profile | When a session starts | Handlers |
|---|---|---|
| `off` | Sends no kit request | Never run |
| `text`, the default for remote servers | Lists released skills | Never run |
| `full`, with no `baseUrl` in the profile | Lists released skills, if the local server is up | Never run |
| `full`, with a `baseUrl` | Lists released skills | Run if both protection checks are true |

If a check fails, cannot be read or takes too long, handlers stay off. `config_info` shows the current answer in
`kit.hooks.enabled` and the cause in `kit.hooks.reason`.

### Local development

You may want to test handlers on a local server that has no roles. Set `"allowUnprotectedHooks": true` in the profile.

> **Anyone who can write to that server can then run code on your machine.** The agent's context gets one warning at
> each start.

It works only in `~/.config/chthonios-mcp/config.json`, with `full` and a literal `baseUrl` on `localhost`, `127.0.0.1`
or `[::1]`. Other config files, environment variables in the URL, redirects and project manifests cannot turn it on. The
server must also answer both checks, even if the answer is that it is open.

## Turn handlers off

1. Set `"kit": "text"` in the profile. To stop the skill listing as well, use `"off"`.
2. Restart the agent.
3. Start a fresh session.

A session that is already running keeps its handlers until it starts again.

## Where hooks are installed

Each folder gets `hooks/chth-ctx.cjs` and a registration.

| Agent | Project folder | Global folder | Registration |
|---|---|---|---|
| Claude Code | `.claude` | `~/.claude` | `settings.json` |
| Codex | `.codex` | `${CODEX_HOME:-~/.codex}` | `hooks.json` |
| OpenCode 2 | `.opencode` | `${XDG_CONFIG_HOME:-~/.config}/opencode` | `plugins/chth-ctx.js` |

If you install in both scopes, the managed project hook runs and the global one stands aside. The global dispatcher looks
only at the files. It cannot tell whether the agent has approved the project hook.

Codex runs project hooks only in a trusted project with a Git root. Review them in Codex. The installer never approves
them.

### What has been tested

| Agent | Tested |
|---|---|
| Claude Code 2.1.346, OpenCode 2.3.2 | All five events, and a denied tool call, with a simulated model and service |
| Codex 0.175.0 | Hook listing and project trust. Events and denials only through test fixtures |
| OpenCode 1.x | Not supported |

## What happens in a session

1. **Start.** The dispatcher runs the installed package version through `npx` and allows it five seconds. It lists the
   released skills in the agent's context. If handlers are allowed, it checks and caches them, and saves a snapshot for
   this session.
2. **Prompts and tool calls.** The dispatcher runs the handlers in the snapshot. It reads local files only and never
   contacts the service.
3. **Stop.** This ends a turn. The snapshot stays.

The snapshot lasts until the session starts again, which includes a resume or a compaction if the agent reports one. It
expires after seven days without use. It holds released versions only. Loading or publishing a draft never schedules it.

The profile comes from the installed `--profile`, then `CHTHONIOS_PROFILE`, then the config's default. `CHTHONIOS_BASE`
is ignored.

If the service is down, a running session keeps its snapshot. If a start fails, the earlier snapshot is not used.

## Write a handler

This handler reminds the agent about the corpus baseline when a session starts. Use a test server.

1. Save this as `hint.cjs` in a new folder named `baseline-hint`.

   ```js
   console.log(JSON.stringify({ additionalContext: 'Check the corpus baseline.' }))
   ```

2. Preview it.

   ```sh
   chth-ctx kit publish ./baseline-hint --type HookHandler --main hint.cjs --event SessionStart \
     --description "Remind the agent to check the corpus baseline" --profile test --dry-run
   ```

3. Repeat with `--change "Add the startup reminder"` in place of `--dry-run`. This publishes a draft.
4. Release it, using the version that was printed. It reaches every eligible agent on that server at its next start.

   ```sh
   chth-ctx kit release baseline-hint-0123456789ab --reason "Use the reviewed reminder" --profile test
   ```

5. Start a fresh session. The reminder is in the agent's context.

To remove it, run `chth-ctx kit retire baseline-hint --reason "Finished testing" --profile test`.

The MCP tools `publish_skill` and `release_skill` do the same. `publish_skill` takes `type`, `event`, `main` and
`matcher` in place of the options.

## Handler reference

### Run

- `.js`, `.cjs` and `.mjs` files run with Node. `.sh` files run with `/bin/sh`.
- The working directory is the event's `cwd`.
- Only `HOME`, `PATH`, `LANG` and `TMPDIR` are passed through.
- Each handler has 500 ms. All handlers for one event have 1.5 seconds together.

### Events

The handler reads one JSON object from stdin, up to 1 MiB. It always has `hook_event_name`, `session_id` and an absolute
`cwd`.

| Event | Also has, when the agent supplies it |
|---|---|
| `SessionStart` | Nothing |
| `UserPromptSubmit` | `prompt` |
| `PreToolUse` | `tool_name` (always), `tool_input` |
| `PostToolUse` | `tool_name` (always), `tool_input`, `tool_response` |
| `Stop` | `last_assistant_message` |

A handler for a tool event can have a `matcher`, a regular expression on the agent's own tool name. For OpenCode's shell
tool, use `^shell$`.

### Response

Exit with 0 and write one JSON object to stdout, up to 32 KiB.

| To | Write |
|---|---|
| Do nothing | `{}` |
| Add context | `{"additionalContext":"Check the corpus baseline."}` |
| Deny a tool call | `{"permissionDecision":"deny","permissionDecisionReason":"This operation needs review."}` |

- Added context is limited to 8,000 characters per event, for all handlers and the skill listing together. OpenCode shows
  it at the next model call in the turn.
- Only `PreToolUse` can deny. It must give a reason, up to 1,000 characters. It may add `additionalContext` and nothing
  else. A denial wins over added context.
- A handler cannot approve a tool, change its input, start a command or keep a stopped turn going. Output from `Stop` is
  discarded.

> **Do not rely on a denial for security.** If a handler fails, times out or writes something invalid, the agent carries
> on under its own rules.

## If a handler does not run

1. Run `chth-ctx status` to check the installed files.
2. Call `config_info` and read `kit.hooks.reason`.

   | Reason | Means |
   |---|---|
   | `text`, `off` | The profile's `kit` setting does not allow handlers |
   | `fallback` | The profile has no `baseUrl` |
   | `unknown` | The server's roles could not be read |
   | `open` | Releases or roles on the server are not protected. See [Kit access](kit-access.md) |
   | `protected`, `development` | Handlers are allowed |

3. Check that the agent trusts the hook.
4. Read `failures.log` under `${XDG_STATE_HOME:-~/.local/state}/chthonios-context/hooks`. It gives a code, the event, the
   duration and the handler's name when known.
5. Start a fresh session. A release reaches a session only when it starts.
