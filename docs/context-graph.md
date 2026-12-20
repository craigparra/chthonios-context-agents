# Work with a context graph

How to ask an agent to read, build and revise a context graph. First [install](install.md) the integration and
[configure the service](configure.md).

- [Ideas to know](#ideas-to-know)
- [Check the connection](#check-the-connection)
- [Ask a question](#ask-a-question)
- [Ingest a document](#ingest-a-document)
- [Map an API contract](#map-an-api-contract)
- [Review a new revision](#review-a-new-revision)
- [If something goes wrong](#if-something-goes-wrong)

## Ideas to know

- A **corpus** is a set of source text and the graphs made from it. Each one has its own namespace.
- A **Statement** is one fact: a subject, a predicate and an object, all named with terms the service holds.
- **Evidence** is the passage a Statement came from, quoted word for word.
- A Statement's **status** says whether it has been reviewed. A new Statement starts as `candidate`. Treat it as a
  proposal until it is accepted.
- A **skill** is the set of instructions an agent follows. The install adds one, `chth-ctx-skills`. It finds and loads
  the skill each task needs from the [kit](kit.md).

| Task | Skill |
|---|---|
| Answer a question from a graph | `chth-ctx-research` |
| Turn documents into Statements | `chth-ctx-ingest` |
| Map OpenAPI and WSDL contracts | `chth-ctx-ingest-api` |
| Compare a new revision with the accepted one | `chth-ctx-reconcile` |
| Have a named task done in the background | [`chth-ctx-secretary`](secretary.md) |

You can describe the task in your own words. Name the skill if the agent does not pick it up.

## Check the connection

Start a fresh session after installing, then ask this.

> Show the Chthonios profile you are using, and list the corpora on that server.

The agent calls `config_info` and `discover`. Check that the base URL is the one you expect. A new server has no corpora.

## Ask a question

> What does the graph say about who approves a change to the orders service? Cite the evidence.

The agent looks for corpora that could hold the answer, finds the right terms, and queries the Statements. It should give
each fact with its status, its quoted evidence and the URL of the query. This skill only reads.

## Ingest a document

Work in a folder that holds the corpus and nothing else. Put the text under `source/`.

> Ingest `source/annual-report.md` into a new corpus.

The agent plans the graphs, finds existing terms and entities, and writes candidate Statements with evidence. It checks
them against the service before it applies them. Its working files stay in the folder, so you can stop and resume.

Choose who decides what is accepted.

| Mode | Who decides | Use it when |
|---|---|---|
| Evidence scoring | The service scores each Statement. You settle the ones it escalates | Scoring is configured. This is then the default |
| Full review | A person decides on every Statement | You ask for "full ontologist review". It needs no scoring credentials |

The mode is saved in `plan.yaml`, and a resumed run keeps it. If the agent cannot confirm that scoring works, it says so
and offers full review or a pause.

To track the corpus over time, ask the agent to record a baseline at the end of the first ingest.

## Map an API contract

> Use `chth-ctx-ingest-api` to map `source/orders.wsdl` and show which fields feed the orders event.

The skill reads OpenAPI 3.0 and 3.1, and WSDL 1.1. It first makes an inventory of the contract and its schemas. You can
make the same inventory yourself, from the corpus root.

```sh
chth-ctx extract source/orders.wsdl > wsdl-inventory.json
```

The inventory is JSON, with the source location of each item. If a dependency is missing, the command still prints
what it found, lists the problem under `diagnostics` and exits with 1.

## Review a new revision

> Load `chth-ctx-reconcile`. Compare `source/policy-v2.md` with the accepted baseline of this graph.

The agent reports what is new, replaced, withdrawn or only moved, with evidence from both revisions. Its proposals are
candidates. The accepted baseline stays in place until you approve a new one.

## If something goes wrong

**The agent does not use the tools.** Run `chth-ctx status`, then start a fresh session. Agents read their MCP config and
skills only when they start.

**The server stops and names an environment variable.** The profile uses `${NAME}` and it is not set. Set it in the
environment that starts the agent.

**A skill reports `source: "packaged"`.** The service was unreachable, has no release of that skill, or the profile sets
`kit` to `off`. The agent is using the copy from this package, and the result says why.

**A term you just loaded is not found.** Ask the agent to call `refresh_cache`.

**A write is refused.** The service's roles decide who can write. The error carries the service's own message.

## Next

- [MCP server](mcp.md) lists the tools.
- [Commands](cli.md#work-with-the-service) covers `terms`, `check` and `extract`.
- [The kit](kit.md#improve-a-skill) explains how to improve a skill for everyone on the server.
