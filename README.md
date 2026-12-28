# @chthonios/context-agents

Skills, an MCP server and a command line for coding agents that work with [Chthonios](https://github.com/craigparra/chthonios)
context graphs. A context graph holds facts taken from documents and contracts. Each fact carries the passage it came
from and a review status.

The package does two separate jobs.

- **Build and query context graphs** from Claude Code, Codex or OpenCode. This needs a Chthonios service with the
  `chthonios-context` pack loaded.
- **Measure agent work offline** with the `chth-ctx` command. This needs only local files.

You need Node.js 20 or later on macOS or Linux. On Windows, use WSL.

## Start

### With a context graph

Run the installer from the root of your project.

```sh
npx @chthonios/context-agents@next
```

Choose your agents, the scope and the service, then confirm the plan. Start a fresh agent session and ask it something.

> Which corpora does the Chthonios server hold, and what does each one cover?

[Work with a context graph](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/context-graph.md)
continues from here.

> **Released hook handlers run with your user account's access.** The installer registers session hooks. They run code
> from the service only when your profile trusts it. Read
> [Session hooks](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/hooks.md) before you connect
> to a shared server.

### Without a service

Save this history as `review.jsonl`. A board sets a target, then a checker questions how it is measured.

```json
{"format":"chthonios-review/1","corpus":"delivery","panel":"board","participants":[{"id":"board","type":"organisation","name":"Board","reviewer":null},{"id":"checker","type":"agent","name":"Checker","reviewer":null}],"sources":[]}
{"pos":1,"at":"2026-12-14T09:00:00Z","id":"D1","actor":"board","kind":"directive","reason":"Avoid missed orders","key":"delivery-time","effect":"Shorten delivery times","beneficiary":"Customers","scope":"Orders","priorities":["Urgent orders first"],"constraints":[],"budget":"One day","guidance":"Measure hours to delivery"}
{"pos":2,"at":"2026-12-14T09:05:00Z","id":"H1","actor":"checker","kind":"challenge","reason":"Set a consistent baseline","target":"D1","grounds":"Start time is unclear","requested":"Define the start","example":"An order arrives before payment clears"}
```

Replay it before and after the challenge.

```sh
npx @chthonios/context-agents@next review-goal review.jsonl D1 --through 1
npx @chthonios/context-agents@next review-goal review.jsonl D1
```

The first report has an empty `openQuestions` list. The second lists the challenge `H1`.

[Measure agent work offline](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/offline.md)
explains the six workflows and which to use.

## What you get

| Part | Does |
|------|------|
| Skills | Tell an agent how to ingest documents, map API contracts, compare revisions and answer questions with evidence |
| MCP server | Gives the agent [tools](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/mcp.md#tools) to find terms, query Statements and write them |
| Kit | Keeps versioned [skills, hook handlers and personas](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/kit.md) on the service, so every agent loads the released one |
| Session hooks | List the released skills when a session starts, and run released handlers if you allow it |
| Command line | [Installs, checks, publishes and measures](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/cli.md) |

`chth-ctx` and `chthonios-context-agents` are the same command. Without an install, put `npx @chthonios/context-agents@next`
in its place.

## Documentation

| Section | Start with | Then |
|---------|------------|------|
| Set up | [Install](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/install.md) | [Configure the service](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/configure.md) |
| Context graphs | [Work with a context graph](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/context-graph.md) | [MCP server](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/mcp.md), [improve how corpora are made](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/improve.md) |
| Background work | [The secretary](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/secretary.md) | [Praxes](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/praxis.md) |
| Flows | [Emit a flow as software](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/flow.md), and [deliver it to a git repository](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/flow.md#deliver-a-flow) | |
| Kit | [The kit](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/kit.md) | [Kit access](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/kit-access.md), [session hooks](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/hooks.md) |
| Offline measurement | [Measure agent work offline](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/offline.md) | [Goals](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/review-goal.md), [trials](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/trial.md), [scorecards](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/scorecard.md), [benchmarks](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/benchmark.md), [evaluation](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/evaluation.md), [selection](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/selection.md) |
| Command line | [Commands](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/cli.md) | |
| Direction | [The Chthonios vision](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/chthonios-vision.md) | |
| This repository | [Develop and release](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/develop.md) | [Agent guide](https://github.com/craigparra/chthonios-context-agents/blob/main/AGENTS.md) |

The [0.1.15 release notes](https://github.com/craigparra/chthonios-context-agents/blob/main/docs/releases/0.1.15.md)
list what changed. npm's `next` and `latest` tags both point at the current release.

## License

MIT
