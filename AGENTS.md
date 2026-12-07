# chthonios-context-agents: agent guide

The agent toolkit for chthonios context graphs: skills and the `chthonios` MCP server that **use** a chthonios service with the context pack loaded. They read a corpus and write curated, scored Statements, or read the graph back. Building the pack (vocabularies, kinds, the eval deployment) is the separate repository `chthonios-context`; corpora and benchmarks are `chthonios-context-bench`.

## Working rules

- **The service is the only source of vocabulary.** No script reads the pack's files. Terms, kinds and schemas come from the service's API, directly or through the MCP server, and are cached per server (`$XDG_CACHE_HOME/chthonios-context-agents/`).
- **The server:** `--base`, then the environment variable `CHTHONIOS_BASE`, then `http://localhost:8080/iac`. The MCP server reads its profiles (servers, auth headers) from `~/.config/chthonios-mcp/config.json` (`docs/mcp.md`).
- **Run from anywhere.** A corpus run happens in its own workspace holding only the corpus; the skills are installed, not run from this repository.
- **Eval only through chthonios.** Evidence is scored by the site's eval service, which agents never call directly: the Statement verbs `similar` and `rescore` (`POST <base>/namespaces/<ns>/Statement/<name>/similar?apiVersion=context.chthonios.org/v1`), or the MCP tools `similar_evidence` and `rescore`.
- **Always give `apiVersion`**: kind names collide across groups (`Statement`, `Resource`, `Class`).

## Skills

In `skills/` (also `.claude/skills/`, a link, for Claude Code while developing here):

| Skill | Use it when |
|---|---|
| `corpus-to-statements` | Turning a document or other text into curated Statements in a namespace of its own: claims with verbatim evidence, entities, vocabulary terms (`scripts/terms.py search/get/props` finds them on the service), named graphs, a `context:status` on each Statement, and review rounds with an ontologist, or eval mode. `scripts/check.py` checks the result against the service's schemas |
| `graph-view` | Making a navigable, self-contained HTML page of any set of Statements (files, a namespace, a query). The page describes itself with Statements, so it can be uploaded and applied as part of the graph |
| `neo4j-export` | Loading Statements (all, a namespace, a corpus, a query) into Neo4j to query them with Cypher: closures, paths, provenance, patterns across namespaces. A read-only projection, reloaded on demand |

## MCP server

`src/mcp/` (Node 20: `npm install && npm test`; entry `bin/cli.js mcp`): terms, queries, apply, status, documents and the eval verbs as tools. `.mcp.json` registers it for this repository.

## Tests

Python: `python3 -m venv .venv && .venv/bin/pip install pyyaml jsonschema referencing 'neo4j>=5,<6'`.

```zsh
npm test
.venv/bin/python -I -m unittest discover -s skills/corpus-to-statements/tests
.venv/bin/python -I -m unittest discover -s skills/neo4j-export/scripts -p 'test_mapping.py'   # test_load.py needs NEO4J_TEST_URI
```
