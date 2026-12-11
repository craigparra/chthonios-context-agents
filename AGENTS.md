# chthonios-context-agents: agent guide

The agent toolkit for chthonios context graphs: skills and the `chthonios-context` MCP server that **use** a chthonios service with the context pack loaded. They read a corpus and write curated, scored Statements, or read the graph back. Building the pack (vocabularies, kinds, the eval deployment) is the separate repository `chthonios-context`; corpora and benchmarks are `chthonios-context-bench`.

## Working rules

- **The service is the only source of vocabulary.** No script reads the pack's files. Terms, kinds and schemas come from the service's API, directly or through the MCP server, and are cached per server in one directory shared by the tools and the MCP server (the MCP config's `cacheDir`, default `~/.cache/chthonios-mcp`).
- **The server:** `--base`, then the environment variable `CHTHONIOS_BASE`, then the selected profile's `baseUrl`, then `http://localhost:8080/iac`. The MCP server reads its profiles (servers, auth headers) from `~/.config/chthonios-mcp/config.json` (`docs/mcp.md`).
- **Run from anywhere.** A corpus run happens in its own workspace holding only the corpus; the skills are installed, not run from this repository.
- **Eval only through chthonios.** Evidence is scored by the site's eval service, which agents never call directly: the Statement verbs `similar` and `rescore` (`POST <base>/namespaces/<ns>/Statement/<name>/similar?apiVersion=context.chthonios.org/v1`), or the MCP tools `similar_evidence` and `rescore`.
- **Always give `apiVersion`**: kind names collide across groups (`Statement`, `Resource`, `Class`).

## Layout

- `bin/cli.js`: the one entry (`chthonios-context-agents`, `chth-ctx`); subcommands `mcp`, `extract`, `terms`, `check`, `render`, `neo4j`, `install`, `update`, `uninstall`, `status`; no command runs `install`.
- `src/mcp/`: the MCP server. `src/tools/`: the commands the skills call (`terms`, `check`, `render`, `neo4j`). `src/install/`: the installer (engine, manifest, adapters for Claude, Codex and OpenCode). `src/commands/`: one thin module per subcommand.
- `skills/`: skill sources with `{{CLI}}` placeholders, rendered at install time. `assets/graph-view/`: the page template.
- `test/`: mirrors `src/`; `test/pack.test.js` checks what `npm pack` ships.

macOS and Linux only (Windows users: WSL); no Windows code paths. A project install is committed whole: nothing goes into `.gitignore`.

## Skills

In `skills/`, with `{{CLI}}` placeholders. `npm run dev:skills` renders them (names prefixed `chth-ctx-`) into `.claude/skills/` (gitignored) for Claude Code while developing here:

| Skill | Use it when |
|---|---|
| `corpus-to-statements` | Turning a document or other text into curated Statements in a namespace of its own: claims with verbatim evidence, entities, vocabulary terms (`terms search/get/props` finds them on the service), named graphs, a `context:status` on each Statement, and review rounds with an ontologist, or eval mode. `check` checks the result against the service's schemas |
| `reconcile-corpus` | Compare a new snapshot with a graph’s accepted corpus baseline and propose evidence-backed revision relationships |
| `research-graph` | Answering questions from a graph (read only): finds terms on the service, queries Statements, and reports each fact with its status, verbatim evidence and query URL. Its `navigation.md` is also served as the MCP `query-guide` prompt |
| `extract-contract` | Inventory local OpenAPI or WSDL contracts and their schema dependencies, then curate the supported integration claims with corpus-to-statements |
| `graph-view` | Making a navigable, self-contained HTML page of any set of Statements (files, a namespace, a query). The page describes itself with Statements, so it can be uploaded and applied as part of the graph |
| `neo4j-export` | Loading Statements (all, a namespace, a corpus, a query) into Neo4j to query them with Cypher: closures, paths, provenance, patterns across namespaces. A read-only projection, reloaded on demand |

## MCP server

`src/mcp/` (Node 20: `npm install && npm test`; entry `bin/cli.js mcp`): terms, queries, apply, status, documents and the eval verbs as tools. `.mcp.json` registers it for this repository.

## Tests

Node 20; no Python.

```zsh
npm test
```

The Neo4j loader tests (`test/tools/neo4j-load.test.js`) run only with `NEO4J_TEST_URI` and `NEO4J_TEST_PASSWORD` set, and write only to `zz-test-*` namespaces.
