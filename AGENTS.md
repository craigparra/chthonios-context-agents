# chthonios-context-agents: agent guide

The agent toolkit for chthonios context graphs: skills and the `chthonios-context` MCP server that **use** a chthonios service with the context pack loaded. They read a corpus and write curated, scored Statements, or read the graph back. Building the pack (vocabularies, kinds, the eval deployment) is the separate repository `chthonios-context`; corpora and benchmarks are `chthonios-context-bench`.

## Working rules

- **The service is the only source of vocabulary.** No script reads the pack's files. Terms, kinds and schemas come from the service's API, directly or through the MCP server, and are cached per server in one directory shared by the tools and the MCP server (the MCP config's `cacheDir`, default `~/.cache/chthonios-mcp`).
- **The server:** `--base`, then the environment variable `CHTHONIOS_BASE`, then the selected profile's `baseUrl`, then `http://localhost:8080/iac`. The MCP server reads its profiles (servers, auth headers) from `~/.config/chthonios-mcp/config.json` (`docs/mcp.md`).
- **Run from anywhere.** A corpus run happens in its own workspace holding only the corpus; the skills are installed, not run from this repository.
- **Eval only through chthonios.** Evidence is scored by the site's eval service, which agents never call directly: the Statement verbs `similar` and `rescore` (`POST <base>/namespaces/<ns>/Statement/<name>/similar?apiVersion=context.chthonios.org/v1`), or the MCP tools `similar_evidence` and `rescore`.
- **Always give `apiVersion`**: kind names collide across groups (`Statement`, `Resource`, `Class`).

## Layout

- `bin/cli.js`: the one entry (`chthonios-context-agents`, `chth-ctx`); subcommands `mcp`, `extract`, `terms`, `check`, `install`, `update`, `uninstall`, `status`; no command runs `install`.
- `src/mcp/`: the MCP server. `src/kit/`: the kit on the server (publish, release, find, load; `docs/mcp.md`, The kit). `src/tools/`: the commands the skills call (`extract`, `terms`, `check`). `src/install/`: the installer (engine, manifest, adapters for Claude, Codex and OpenCode). `src/commands/`: one thin module per subcommand.
- `skills/`: skill sources with `{{CLI}}` placeholders, rendered at install time.
- `test/`: mirrors `src/`; `test/pack.test.js` checks what `npm pack` ships.

macOS and Linux only (Windows users: WSL); no Windows code paths. A project install is committed whole: nothing goes into `.gitignore`.

## Skills

In `skills/`, with `{{CLI}}` placeholders. `npm run dev:skills` renders them (folder `ingest` becomes `chth-ctx-ingest`; in skill text, always write the full name) into `.claude/skills/` (gitignored) for Claude Code while developing here:

| Skill | Use it when |
|---|---|
| `ingest` | Turning a document or other text into curated Statements, in a namespace placed by what the server already holds (`discover`), and indexing it so others find it (`index_corpus`): claims with verbatim evidence, entities, vocabulary terms (`terms search/get/props` finds them on the service), named graphs, a `context:status` on each Statement, and review rounds with an ontologist, or eval mode. `check` checks the result against the service's schemas |
| `reconcile` | Compare a new snapshot with a graph’s accepted corpus baseline and propose evidence-backed revision relationships |
| `research` | Answering questions from a graph (read only): finds the corpora with `discover`, finds terms on the service, queries Statements, and reports each fact with its status, verbatim evidence and query URL. Its `navigation.md` is also served as the MCP `query-guide` prompt |
| `ingest-api` | Inventory local OpenAPI or WSDL contracts and their schema dependencies, then curate the supported integration claims with `ingest` |

## MCP server

`src/mcp/` (Node 20: `npm install && npm test`; entry `bin/cli.js mcp`): terms, queries, apply, status, documents and the eval verbs as tools. `.mcp.json` registers it for this repository. The kit tools (`find_skills`, `load_skill`, `publish_skill`, `release_skill`) are in `src/mcp/tools/kit.js`. Nothing in `context-kit` is deleted; no tool runs a script.

## Discovery

`src/mcp/discovery.js` edits the two documents that make corpora findable (pure text), and `src/mcp/tools/discovery.js` reads the facts from the service (`discover`, `index_corpus`). Write only inside the marked blocks, and never drop another corpus's row: a restricted corpus looks the same as a deleted one. See `docs/mcp.md`, Discovery and access.

## Tests

Node 20; no Python.

```zsh
npm test
```
