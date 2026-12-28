# MCP server

The MCP server `chthonios-context` gives an agent tools to read and write a Chthonios context graph. It runs on your
machine over stdio and calls the service with your [profile's](configure.md#profiles) credentials. It adds no write
protection of its own. The service's roles decide what you can do.

- [Register it by hand](#register-it-by-hand)
- [Tools](#tools)
- [Prompt and resources](#prompt-and-resources)
- [Discovery and access](#discovery-and-access)
- [Graph sessions](#graph-sessions)
- [The kit](#the-kit)
- [Session hooks](#session-hooks)

## Register it by hand

The [installer](install.md) registers the server for you. To do it yourself, add this to a project's `.mcp.json`.

```json
{
  "mcpServers": {
    "chthonios-context": {
      "command": "npx",
      "args": ["-y", "@chthonios/context-agents@0.1.15", "mcp"]
    }
  }
}
```

To pin a profile, add `"--profile", "<name>"` to `args`. Registering by hand installs no skill and no session hooks.

## Tools

Every tool takes an optional `profile`, so one session can use several servers. Always give `apiVersion` where a tool
asks for it. Kind names such as `Statement` and `Resource` exist in more than one API group.

### Find out what is there

| Tool | Does |
|---|---|
| `discover` | Lists the corpora on the server with their graphs and parents, the corpora that are not indexed, and any benchmark runs |
| `config_info` | Shows the active profile, base URL, header names, cache status, kit setting and whether hook handlers can run |
| `search_terms` | Finds classes, properties and individuals by words. `includeNamespaces` also reads a corpus namespace live |
| `get_term` | Returns one term in full: reference, types, label, comment, domain, range, and the terms above and below it |
| `kind_properties` | Lists the spec properties a kind accepts and their value types |
| `refresh_cache` | Rebuilds the [term cache](configure.md#cache) |

### Read

| Tool | Does |
|---|---|
| `query_statements` | Finds Statements by subject, predicate, object and context. See [Query and expand](#query-and-expand) |
| `save_statements` | Runs the same query across all pages and writes the result to a `ResourceList` JSON file |
| `describe` | Returns one resource with the Statements out of it, into it and about them |
| `list_by_status` | Lists the Statements in a namespace that have a given status |
| `get_resource` | Returns one resource by `apiVersion`, `kind`, `namespace` and `name` |
| `list_resources` | Lists resources of a kind, with filters. `limit` is at most 200 |
| `get_document` | Returns a served document as text |
| `similar_evidence` | Finds existing evidence that may bear on a Statement. The service's scoring answers it |

### Write

| Tool | Does |
|---|---|
| `apply` | Applies YAML text or files in batches, sends again what is missing, and reports refusals with the service's message |
| `set_status` | Writes or replaces a Statement's status, which is a Statement named `<name>-status`. Takes one Statement: `<namespace>/<name>`, or a bare name with `namespace` |
| `delete` | Deletes a resource. For a context Statement, it also deletes the status unless you say otherwise |
| `upload_document` | Uploads a document and reads it back |
| `index_corpus` | Writes a corpus's `index.md` and its row in the server's map. `dryRun` shows both and writes nothing |
| `rescore` | Scores a namespace's Statements again from their evidence |

### Record a session

| Tool | Does |
|---|---|
| `session_actor` | Asks IAM who the profile belongs to, and creates or reuses a card for them |
| `save_session_transcript` | Saves the visible turns as a document under a graph. Pass the actor's card to record the contributor |
| `record_graph_event` | Records one outcome of an ingest, a review round or a revision |
| `graph_children` | Lists a graph's direct children of one kind, in pages |
| `graph_activity` | Lists a graph's recorded events, earliest first |

### Check a corpus

These store nothing, except `keep_report`, and `corpus_report` with `keep`. A check of a corpus and a repair after it use them, and so can you.

| Tool | Does |
|---|---|
| `write_claim` | Writes one claim out as a judge sees it: its Statements by label, and the passage cut from the source |
| `write_unit` | Writes one unit out with every claim the ledger links to it. `seen` is the digest of the text, for `answer_sample` |
| `write_statement` | Writes one Statement out with its evidence, as JSON, as a judge of one Statement reads it |
| `corpus_work` | Lists each claim and claimed unit that has no current `Verdict`, with the `check-claim` or `check-unit` request for each |
| `record_verdict` | Turns a judge's answer on a claim or unit into the `Verdict` to store. It stores nothing |
| `corpus_summary` | Counts the corpus's current `Verdict`s, with each fault and its correction, as data and as text. It also lists what is unsure, counts what a person passed, and lists each unit that the ledger records as a gap |
| `overrule_verdict` | Makes the `Verdict` that passes a claim or unit that a check faulted or was unsure of, on a person's word and with their reason. It stores nothing: `apply` stores it. A later check leaves it alone until the source, the Statements or the passages the judge sees change |
| `corpus_report` | Reports [how far a corpus can be trusted](cli.md#corpus): eval's figures with their counts, the faults, gaps and unchecked items, what the checks hold back, what is escalated to a person, how much of the sample is answered, and what changed since the last kept report. Its `text` is shortened and starts with what needs a person. The data has each held-back Statement's name in `heldBack`, and each whole reason. With `keep`, it uploads the report as `<corpus>.report.json`, for the next one to be compared with. |
| `keep_report` | Waits up to 5 minutes for eval to assess the corpus with all of its `Verdict`s, or one minute when the two only count the checked claims or the complete units differently, then reports as `corpus_report` does and keeps the report. It takes only the `namespace` |
| `corpus_sample` | Gives the next passages for [a person to check](cli.md#the-sample-a-person-checks), 5 unless `count` says otherwise, with how many are answered and left, the current answers, and the passages too long to show |
| `answer_sample` | Makes the `SpotCheck` that records a person's answer on one passage of the sample, only on their explicit word and in their own words. A miss on a unit that isn't skipped also gives the `Verdict` that fails it. It stores nothing: `apply` stores them. It takes the `seen` value of the text the person saw, and refuses when the text has changed or the unit isn't in the current sample. Call it again on a passage to correct an answer: the newest one counts, and every one stays. A corrected miss still starts the count of clean answers again |
| `explain_miss` | Makes the `SpotCheck` that says [why something was missing](cli.md#name-the-cause-of-a-miss), from one of six causes and a reason. It stores nothing: `apply` stores it once the person confirms the cause. It refuses another word, an answer that nothing is missing, a miss that a later answer on the same passage replaced, and `missed-by-checker` on a skipped passage |
| `corpus_repairs` | Lists what a check found that may still be repaired, and what is out of passes. A fault and an unsure item each get 3 repairs, counted by new `Verdict`s since the item last passed a check. A check that couldn't judge the item neither counts nor starts the count again. A check requested with `again` gives new ones, and uses up a pass. A gap that the ledger records takes an item out of `repair`. A skipped unit in which a person found something missing is listed as a `wrong-skip`, and one that the ledger says is captured as `missed`. A fault that a person found has `judgedBy` `person` and their words, and `corrected` once they have said that nothing is missing: `overrule_verdict` clears it |

### Give a source a new version

[`chth-ctx corpus update`](cli.md#give-a-source-a-new-version) uploads the new file and starts the work. The agent server
calls these.

| Tool | Does |
|---|---|
| `update_work` | Lists the changed passages, with the `ingest-passages` request for each, and the two versions it compared. When the member has the version already, it lists only the passages that got no answer. It first finishes an update that stopped after the member took its present version, and names it in `output.finished`. Otherwise it stores nothing |
| `passage_brief` | Writes out one of those passages for the model that turns it into claims. Returns `text` and `revision`, or `unchecked` with the reason. In a corpus whose claims are all gone, no term is left to say anything in, and the source must be ingested again. A passage of an update that a newer one has replaced is `unchecked` too. It stores nothing |
| `finish_update` | Stores the new version when each passage has a result, points the member at the new file, carries over the `Verdict`s that still hold, removes what only the old version had, and requests one check. It first finishes an earlier update, as `update_work` does. It can run again after a failure. It tries a write again when the Chthonios server fails for a moment. Returns `counts`, `gaps`, `problems` with the answers, the passages whose earlier claims `stayed` because the answer gave nothing in their place, the claims that `went`, those `waiting` for a passage's answer with a person's `evidence` for them, the Statements that a person's status `kept`, what is in `keptWithoutGap`, what a person has stored `aboutWhatWent`, `staleLabels` and the `check`'s name. `staleLabels` lists each thing that a new claim uses again though the words of its label have left the source |

### Deliver a flow

| Tool | Does |
|---|---|
| `deliver_flow` | [Delivers a stored `Binding`](flow.md#deliver-a-flow): the flow is emitted, and the package is committed on the binding's own branch and pushed. The repository comes from the MCP server's environment, never from the call. It may take minutes |
| `body_requests` | [Lists the requests that have a node's body written](flow.md#have-a-model-write-a-body), one for each candidate |
| `body_brief` | Writes out what the writer of one candidate is told. No hidden example is in it |
| `choose_body` | Commits each candidate on its own branch, judges it on this machine, and moves the binding's branch to the best. It runs the bodies |

### Ask for background work

An agent on the service's side does the work. See [The secretary](secretary.md).

| Tool | Does |
|---|---|
| `request_task` | Asks for one named task, with the `text` and `refs` it takes. Returns at once. The work can incur a model charge |
| `open_work` | Lists the tasks the `AgentRoute`s offer, your open requests and running checks, their latest results and your open intents. A failed request has its `failure`, and the `detail` that the agent server recorded, cut to 500 characters |

### Use the kit

| Tool | Does |
|---|---|
| `find_skills` | Lists released skills, hook handlers and personas, filtered by words and type |
| `load_skill` | Loads the released version, or one you name. `editDir` exports the original files for editing |
| `publish_skill` | Publishes a folder as a new version. `dryRun` shows the differences. It releases nothing |
| `release_skill` | Makes a version the one agents load, or retires an item. To roll back, release an earlier version |

### Query and expand

`query_statements` takes CURIEs, full references, keys or literals.

- `expand: "outgoing"` follows objects to the Statements about them. `expand: "incoming"` follows subjects to the
  Statements that point at them.
- `depth` is from 0 to 3. With `expand` it defaults to 1.
- The filters choose where to start. A namespace filter also limits every step.
- Counts and pages cover each Statement once, including the ones you started from.
- `limit` is at most 200. `all: true` gives the exact count and the first 200 rows.

The result includes the URL that was queried, so you can cite it.

## Prompt and resources

When a client connects, the server sends it short instructions. The `query-guide` prompt holds the full guide to
querying, which is also the `navigation.md` file of the skill `chth-ctx-research`.

| Resource | Holds |
|---|---|
| `chthonios://context/index.md` | An overview of kinds, references, Statements and status |
| `chthonios://context/DISCOVER.md` | The server's map of corpora |

## Discovery and access

The document `context/DISCOVER.md` is the server's map. It has one row per corpus, with its title, what it covers and
its parent. Each corpus namespace has an `index.md` that lists its graphs, documents and sub-namespaces.

The ingest and reconcile skills keep both current with `index_corpus`. It writes only between its
`<!-- chth-ctx:... -->` markers, so you can add your own text outside them.

### Name a corpus

Name corpus namespaces as a tree, `context-<topic>-<subtopic>`, and link each to its parent with the annotation
`iac.chthonios.org/parent-resource`. A role binding on a namespace applies to everything linked below it. Do not link a
top-level topic to `context`, or write access to `context` would reach every corpus.

`context-bench-<corpus>-<run id>` is reserved for benchmark runs. `discover` lists these apart, `index_corpus` refuses
them, and the research skill ignores them unless you ask.

### Limit who can write

A server is meant to be read by many and written by few. Put very sensitive data on a server of its own.

A verb is open to everyone until a role binding covers it. Bind only the write verbs.

- On each topic, give `create`, `update` and `delete` to the people who maintain it.
- In `context`, give people who ingest `create` and `update` on `Document`, with `resourceNames: [DISCOVER.md]`. They
  can then update the map and not `context/index.md`.

## Graph sessions

A graph can keep the history of the work done on it: who did it, with which agent, and what came out. The skills record
this for you. This section describes what they write.

Give the graph's full reference every time. This reads its history with `graph_activity`.

```json
{"graph":{"namespace":"acme","apiVersion":"prov.chthonios.org/v1","kind":"Entity","name":"g-annual-report"},"limit":20}
```

To list its Statements, call `graph_children` with the same `graph`, `kind: "Statement"` and
`apiVersion: "context.chthonios.org/v1"`. `apply` and `set_status` link each Statement to its graph as they write it.
Older Statements may have no link. Query by `context` to include them.

### What to record

- Use one session ID for the whole conversation.
- Record one event for each ingest, review round or revision, whether it completed or failed. Summarise it in one note,
  such as "Reviewed 38 claims from the annual report. Accepted 32, deferred 6 pending source confirmation."
- Give each attempt its own workflow ID and a time in epoch milliseconds. Reuse both when you retry a partial write.
- Save the transcript so far, under the same session ID, at each checkpoint.
- If a session touches several graphs, record the relevant turns against each.
- Do not record events for questions or transcript saves.

### How the agent was set up

Both write tools take an optional `execution` object.

```json
{"agent": "Codex", "model": "example-model", "reasoningLevel": "high", "kit": ["reconcile-acb7b910852d"]}
```

`kit` lists the exact versions that `load_skill` returned, without the `chth-ctx-` prefix. It shows later which skills
produced the graph. Leave out any setting you do not know.

The transcript keeps the latest settings in its `context.chthonios.org/session-execution` annotation. Each event keeps
its own, which `graph_activity` returns.

### Who did it

IAM identifies whoever holds the profile's credentials. Use a profile per person if you want work attributed to people.
With a shared credential, name the service account and no person. If IAM cannot identify the session, carry on without an
actor and say so.

## The kit

The kit is the set of skills, hook handlers and personas that agents load from the service. It has its own pages.

| Topic | Page |
|---|---|
| What it is, trust, loading and pins | [The kit](kit.md) |
| Improving a skill | [Improve a skill](kit.md#improve-a-skill) |
| Roles that protect it | [Kit access](kit-access.md) |

### CLI kit management

See [Manage the kit from the command line](kit.md#manage-the-kit-from-the-command-line).

### Seeding and upgrading the kit

See [Seed or upgrade a server](kit.md#seed-or-upgrade-a-server).

### Kit access

If `config_info` warns that kit releases or roles are not protected, follow [Kit access](kit-access.md).

## Session hooks

See [Session hooks](hooks.md) for what runs when a session starts, and how to turn it off.
