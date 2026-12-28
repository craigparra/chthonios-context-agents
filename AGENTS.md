# chthonios-context-agents: agent guide

The agent toolkit for chthonios context graphs: skills and the `chthonios-context` MCP server that **use** a chthonios service with the context pack loaded. They read a corpus and write curated, scored Statements, or read the graph back. Building the pack (vocabularies, kinds, the eval deployment) is the separate repository `chthonios-context`. Review corpora can live anywhere.

## Working rules

- **The service is the only source of vocabulary.** No script reads the pack's files. Terms, kinds and schemas come from the service's API, directly or through the MCP server, and are cached per server in one directory shared by the tools and the MCP server (the MCP config's `cacheDir`, default `~/.cache/chthonios-mcp`).
- **The server:** `--base`, then the environment variable `CHTHONIOS_BASE`, then the selected profile's `baseUrl`, then `http://localhost:8080/iac`. The MCP server reads its profiles (servers, auth headers) from `~/.config/chthonios-mcp/config.json` (`docs/configure.md`).
- **Review, trial, scorecard, benchmark, evaluation and selection workflows are offline.** `chth-ctx review-goal CORPUS GOAL_REVISION [--through N]` reads only the supplied file or stdin (`-`). `chth-ctx trial`, `chth-ctx scorecard`, `chth-ctx benchmark`, `chth-ctx evaluation` and `chth-ctx selection` use explicit local paths. Never discover or require the optional staging repository `chthonios-context-bench`, read expected answers, fetch references, run supplied content or consult a profile or service. Historical findings, scorecards, registrations and proposed starts grant no permissions. Give each participant only the prepared `work/` tree. See [the shared rules](docs/offline.md), [the review format](docs/review-goal.md), [trial workflow](docs/trial.md), [scorecard workflow](docs/scorecard.md), [benchmark workflow](docs/benchmark.md), [evaluation workflow](docs/evaluation.md) and [selection workflow](docs/selection.md).
- **Run from anywhere.** A corpus run happens in its own workspace holding only the corpus. The installed bootstrap loads skills through MCP.
- **Eval only through chthonios.** Evidence is scored by the site's eval service, which agents never call directly: the Statement verbs `similar` and `rescore` (`POST <base>/namespaces/<ns>/Statement/<name>/similar?apiVersion=context.chthonios.org/v1`), or the MCP tools `similar_evidence` and `rescore`.
- **Always give `apiVersion`**: kind names collide across groups (`Statement`, `Resource`, `Class`).

## Layout

- `bin/cli.js` provides `chthonios-context-agents` and `chth-ctx`. Subcommands are `mcp`, `kit`, `extract`, `review-goal`, `trial`, `scorecard`, `benchmark`, `evaluation`, `selection`, `terms`, `units`, `corpus`, `flow`, `check`, `install`, `update`, `uninstall` and `status`. With no command it runs `install`.
- `src/checks/` writes a corpus's claims and units out for a judge, lists what a check has to judge, summarises its verdicts, reports on the corpus with eval's figures, draws the passages a person checks and makes their answers, lists what may still be repaired, rebuilds an ingest workspace and makes the `Verdict` a person overrules with. `src/commands/corpus.js` and `src/mcp/tools/corpus.js` wrap it. The same snapshot must always give the same text: `test/corpus/fixtures/handbook/written.json` pins it. `report.js` quotes eval's figures and never works out its own version of one. Fidelity is the exception: eval stores only its two counts, so `report.js` divides them. `sample.js` draws and counts, and no model does. Only a person answers a sample, and a `SpotCheck` is never replaced. Pass the time in, so that tests are steady. It only reads the Chthonios server, except that `corpus report --keep` and `corpus_report` with `keep` and `keep_report` upload the report as `<corpus>.report.json`.
- `src/update/` works out a new version of a corpus's source: `align.js`, `carry.js` and `plan.js` compare the versions, `brief.js` and `answer.js` write a passage out for a model and read its answer, `assemble.js` builds the claims and the ledger, and `again.js` plans the passages that got no answer. They read and write nothing. `src/mcp/tools/update.js` does the reads and writes, and `chth-ctx corpus update` starts it. The member's `bibo.uri` switches last, with the revision it was read with, so that a write in between is refused. Before the switch, store only what no reader takes for the old version: links to new evidence come after it. Nothing waits for eval, so eval must read the ledger again before it accepts anything new. Remove nothing before the switch. Right after it, remove the links and eval's statuses of what went. Delete the Statements last, because a rerun needs them. The next update first finishes one that stopped after its switch. Never replace a `Verdict` on the new version, and read each one again just before it is replaced or deleted. A gap whose reason begins with `UNANSWERED` is asked again: nothing else may begin so. Names come from content, so a rerun ends the same: `test/mcp/tools-update.test.js` fails each step's writes in turn. A model's answer is data. Never drop what a person said or decided, never make a unit with claims a gap for it, and never change a `SpotCheck`.
- `src/ledger/` implements `units` and `check --ledger`. The same bytes must always give the same units, so change `SPLITTER` whenever a rule in `units.js` changes a result. Fail on text the splitter can't place. Code never reports a claim as complete.
- `src/flow/` implements `flow emit`: it calls the `Flow` kind's `emit` verb with the name of a stored `Binding` and writes the reply's files to a folder, as the flow service's own `flow emit --out` does. Never parse, check or evaluate the flow language here: only the flow service's Lean program does. Check every path before the first write, keep a body file that is there, and remove only what the folder's last manifest lists. `src/flow/deliver.js` implements `flow deliver` and the tool `deliver_flow`: emit, then commit on the branch `flow/<namespace>/<binding>` and push, with local git in a temporary folder. It reads a binding only for its flow's name. The remote, the key and the author come only from the environment (`FLOW_DELIVER_*`): never from an argument, a resource or a profile, and without `FLOW_DELIVER_REMOTE` nothing is delivered. Never force a push, push outside `flow/` and the candidates' `flow-candidates/`, run git through a shell, let git read the machine's settings, or copy the remote or anything git prints into a message, a result or a record. Keep git's folder outside the folder the package is written into. `src/flow/judge.js` implements `flow judge`: it runs the commands a package's manifest gives, in a copy, and reads their last lines. It knows no language. What it can't run or read is `error`, never `accepted` or `refused`. Give a command no more of the environment than its tools need. `src/flow/candidates.js` holds the three steps that have a model write a body: `body_requests`, `body_brief` and `choose_body`. It calls no model, and only the judge's result ranks a candidate. A brief never holds a hidden example, its name, or a word of the judge. A body that a person wrote is never replaced unless the request said so.
- `src/trial/` implements `trial prepare`, `trial record` and `trial compare`. Preserve exact review prefixes and private copies, verify supplied records and keep reported use separate from prepared files.
- `src/scorecard/` implements `scorecard define`, `scorecard assess` and `scorecard review`. Preserve definition, evidence and issue prefixes. Rebuild assessments before following later use.
- `src/benchmark/` implements `benchmark define`, `benchmark prepare` and `benchmark review`. Keep one accepted history, a fresh session per attempt and every scheduled pair in its partition. Verify the first finding with the registered card and report later use separately.
- `src/evaluation/` implements `evaluation define`, `evaluation prepare` and `evaluation review`. Keep the audit, receipts, references, reports and results private. Verify each work manifest before handoff. Preserve every reserved response, the original benchmark and its forecasts. Report controlled decisions and independent downstream outcomes separately. Rebuild issued results from the original prefix and exact evidence subset.
- `src/selection/` implements `selection define`, `selection register`, `selection decide` and `selection review`. Only a verified panel policy delegates selection. Register before collecting results. Keep qualification and operational families separate, charge every dedicated start, preserve counterevidence and replay every decision from its exact prefix and bindings. Check holds through the whole adoption chain. A preference grants no commissioning, access, deployment, evaluator change or kit release rights.
- `kit publish` without a folder seeds the five packaged skills. `kit publish DIR` publishes one candidate. Preview with `--dry-run` and use `--revises VERSION` for edits. `kit list` and `kit pull` respect profile trust. Leave `kit release` and `kit retire` to explicit user decisions.
- `src/mcp/`: the MCP server. `src/kit/`: the kit on the server (publish, release, find, load; `docs/kit.md`). `src/tools/`: the commands the skills call (`extract`, `terms`, `check`). `src/install/`: the installer (engine, manifest, adapters for Claude, Codex and OpenCode). `src/commands/`: one thin module per subcommand.
- `skills/` holds sources with `{{CLI}}` placeholders. Render the bootstrap on install and the five kit skills on load.
- `docs/`: one subject per page, indexed from `README.md`. `docs/develop.md` covers tests, documentation style and releases. `docs/superpowers/` holds design records and is not kept current.
- `test/`: mirrors `src/`; `test/pack.test.js` checks what `npm pack` ships.

macOS and Linux only (Windows users: WSL); no Windows code paths. A project install is committed whole: nothing goes into `.gitignore`.

## Skills

Install only `chth-ctx-skills` from `skills/skills/` for Claude Code, Codex and OpenCode. It uses `find_skills` and `load_skill`. Keep the five skills below in npm for fallback and seeding. Only a person running `chth-ctx kit publish` seeds the service. Keep both generations in the manifest allowlist so `update` can migrate unchanged folders and track edited ones until removal is confirmed.

For development, `npm run dev:skills` renders all six into `.claude/skills/` (gitignored). In skill text always write the full name, such as `chth-ctx-ingest`.

| Skill | Use it when |
|---|---|
| `ingest` | Curate text as Statements with verbatim evidence, service vocabulary, named graphs and a `context:status` on each Statement. Use `discover` to place the corpus, `check` to validate it and `index_corpus` to index it. Default to evidence scoring when eval is configured. Honour a request for full ontologist review and retain the selected mode on resume. Repair what a check of the corpus found (`repair.md`) |
| `reconcile` | Compare a new snapshot with a graph’s accepted corpus baseline and propose evidence-backed revision relationships |
| `research` | Answering questions from a graph (read only): finds the corpora with `discover`, finds terms on the service, queries Statements, and reports each fact with its status, verbatim evidence and query URL. Its `navigation.md` is also served as the MCP `query-guide` prompt |
| `ingest-api` | Inventory local OpenAPI or WSDL contracts and their schema dependencies, then curate supported integration claims using the same review-mode selection as `chth-ctx-ingest` |
| `secretary` | Speaking as the secretary: report open work, take a request for a named task and bring back its result, all through `request_task` and `open_work`. Its persona is `PERSONA.md` in the same folder |

A task is a released Skill named `task-<name>` that requires the one PersonaProfile enacting it. Requests and results are Events in `context-requests`, shared with `chthonios-context-agents-server`. Clients never connect to that server.

## MCP server

`src/mcp/` (Node 20: `npm install && npm test`; entry `bin/cli.js mcp`): terms, queries, apply, status, documents and the eval verbs as tools. `.mcp.json` registers it for this repository. The kit tools (`find_skills`, `load_skill`, `publish_skill`, `release_skill`) are in `src/mcp/tools/kit.js`. Nothing in `context-kit` is deleted; no tool runs a script. `deliver_flow` in `src/mcp/tools/flow.js` runs git, and only as `src/flow/deliver.js` does.

## Session hooks

Keep `src/hooks/dispatcher.cjs` self-contained and install it through `src/install/hook-config.js`. Only `SessionStart` launches the pinned internal `hooks start` helper. Use the selected MCP profile and ignore CLI base overrides. Automatic execution requires a configured profile with an explicit base URL, effective `full` and verified protection or the [personal loopback exception](docs/hooks.md#local-development). Never enable that exception during install or change host trust.

Pin released handlers independently of MCP loads. Later events use local state only. Only an explicit valid pre-tool denial can block a call. `Stop` ends a turn and keeps the snapshot. Use temporary homes, fake services and the packed fixture in `test/hooks/installed.test.js`. Keep example handlers out of the shipped kit.

## Discovery

`src/mcp/discovery.js` edits the two documents that make corpora findable (pure text), and `src/mcp/tools/discovery.js` reads the facts from the service (`discover`, `index_corpus`). Write only inside the marked blocks, and never drop another corpus's row: a restricted corpus looks the same as a deleted one. See `docs/mcp.md`, Discovery and access.

## Tests

Node 20; no Python.

```zsh
npm test
```
