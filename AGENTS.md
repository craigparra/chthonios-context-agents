# chthonios-context-agents: agent guide

The agent toolkit for chthonios context graphs: skills and the `chthonios-context` MCP server that **use** a chthonios service with the context pack loaded. They read a corpus and write curated, scored Statements, or read the graph back. Building the pack (vocabularies, kinds, the eval deployment) is the separate repository `chthonios-context`; corpora and benchmarks are `chthonios-context-bench`.

## Working rules

- **The service is the only source of vocabulary.** No script reads the pack's files. Terms, kinds and schemas come from the service's API, directly or through the MCP server, and are cached per server in one directory shared by the tools and the MCP server (the MCP config's `cacheDir`, default `~/.cache/chthonios-mcp`).
- **The server:** `--base`, then the environment variable `CHTHONIOS_BASE`, then the selected profile's `baseUrl`, then `http://localhost:8080/iac`. The MCP server reads its profiles (servers, auth headers) from `~/.config/chthonios-mcp/config.json` (`docs/mcp.md`).
- **Run from anywhere.** A corpus run happens in its own workspace holding only the corpus. The installed bootstrap loads skills through MCP.
- **Eval only through chthonios.** Evidence is scored by the site's eval service, which agents never call directly: the Statement verbs `similar` and `rescore` (`POST <base>/namespaces/<ns>/Statement/<name>/similar?apiVersion=context.chthonios.org/v1`), or the MCP tools `similar_evidence` and `rescore`.
- **Always give `apiVersion`**: kind names collide across groups (`Statement`, `Resource`, `Class`).

## Layout

- `bin/cli.js` provides `chthonios-context-agents` and `chth-ctx`. Subcommands are `mcp`, `kit publish`, `extract`, `terms`, `check`, `install`, `update`, `uninstall` and `status`. With no command it runs `install`.
- `src/mcp/`: the MCP server. `src/kit/`: the kit on the server (publish, release, find, load; `docs/mcp.md`, The kit). `src/tools/`: the commands the skills call (`extract`, `terms`, `check`). `src/install/`: the installer (engine, manifest, adapters for Claude, Codex and OpenCode). `src/commands/`: one thin module per subcommand.
- `skills/` holds sources with `{{CLI}}` placeholders. Render the bootstrap on install and the four kit skills on load.
- `test/`: mirrors `src/`; `test/pack.test.js` checks what `npm pack` ships.

macOS and Linux only (Windows users: WSL); no Windows code paths. A project install is committed whole: nothing goes into `.gitignore`.

## Skills

Install only `chth-ctx-skills` from `skills/skills/` for Claude Code, Codex and OpenCode. It uses `find_skills` and `load_skill`. Keep the four originals below in npm for fallback and seeding. Only a person running `chth-ctx kit publish` seeds the service. Keep both generations in the manifest allowlist so `update` can migrate unchanged folders and track edited ones until removal is confirmed.

For development, `npm run dev:skills` renders all five into `.claude/skills/` (gitignored). In skill text always write the full name, such as `chth-ctx-ingest`.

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
