# chthonios-mcp

An MCP server (stdio, plain JavaScript) that lets an agent work with a chthonios knowledge-graph service: find vocabulary terms, query and describe Statements, and apply, set status on, delete and upload. It is one of three parts of the working set: the skills (`corpus-to-statements`, `graph-view`) say how to work, this server gives the agent the tools, and the service holds the data. It adds no write guard of its own; the server's RBAC decides what's allowed.

## Install

```sh
cd mcp && npm install
```

Node 20 or later.

## Register

In this repo the checked-in `.mcp.json` already does it:

```json
{"mcpServers": {"chthonios": {"command": "node", "args": ["mcp/bin/chthonios-mcp.js"]}}}
```

In another repo, add the same entry to its `.mcp.json` with an absolute path:

```json
{"mcpServers": {"chthonios": {"command": "node", "args": ["/path/to/chthonios-context-agents/mcp/bin/chthonios-mcp.js"]}}}
```

## Config

Lookup order: `--config <file>`, then `$CHTHONIOS_MCP_CONFIG`, then `~/.config/chthonios-mcp/config.json`. With none, one implicit profile uses `http://localhost:8080/iac` and no headers.

```json
{
  "profile": "local",
  "profiles": {
    "local": { "baseUrl": "http://localhost:8080/iac", "headers": {} },
    "shared": {
      "baseUrl": "https://chthonios.example.org/iac",
      "headers": { "Authorization": "Bearer ${CHTHONIOS_TOKEN}" },
      "referenceNamespaces": ["rdfs", "rdf", "..."]
    }
  },
  "cacheDir": "~/.cache/chthonios-mcp",
  "timeoutMs": 120000,
  "applyBatch": 150,
  "cacheTtlHours": 168
}
```

- `${VAR}` in `baseUrl` and header values is read from the environment. An unset variable stops the server at startup with a message naming it.
- The active profile is `--profile`, then `$CHTHONIOS_PROFILE`, then `profile`. Every tool also takes an optional `profile` argument, so one session can compare servers.
- `referenceNamespaces` defaults to `context` plus the 20 vocabularies this repo loads.
- Header values are never printed; `config_info` shows header names only. The server logs to stderr only.
- Put secrets (tokens, API keys) in `headers`, never in `baseUrl`: the base URL is not redacted. It appears in every error message, in each result's `url`, and in `config_info`.

## Tools

| Tool | Does |
|---|---|
| `config_info` | Active profile, base URL, header names, cache status |
| `search_terms` | Find classes, properties and individuals by words; `includeNamespaces` also reads a corpus namespace live |
| `get_term` | One term in full: exact reference, types, label, comment, domain, range, super- and sub-terms |
| `kind_properties` | The spec properties a kind accepts, with their value types |
| `query_statements` | Query context Statements by subject, predicate, object, context (CURIEs, references, keys or literals). `limit` at most 200; `all: true` gives the exact count and the first 200 rows. Returns the URL queried |
| `describe` | One resource: spec, Statements out and in, and the Statements about them (not for reference namespaces) |
| `list_by_status` | The status Statements for a status in a namespace, and what they're about |
| `get_resource` | One resource of any kind, by `apiVersion`, `kind`, `namespace`, `name` |
| `list_resources` | Resources of a kind in a namespace, with `w=` filters; `limit` at most 200 |
| `get_document` | A served document, `/documents/<ns>/<file>`, as text |
| `save_statements` | Runs a Statement query, all pages, and writes a `ResourceList` JSON file (for `render.py`) |
| `apply` | Applies YAML text or files in batches, re-applies what's missing, reports RBAC denials with the server's message |
| `set_status` | Writes or replaces a Statement's `-status` Statement |
| `delete` | Deletes a resource; for a context Statement it also deletes `<name>-status` by default |
| `upload_document` | Uploads a document to a namespace and confirms it with a GET |
| `refresh_cache` | Rebuilds the term catalogue for the profile |
| `similar_evidence` | Existing evidence that may bear on a Statement: the Statement verb `similar`, answered by the site's eval service through chthonios |
| `rescore` | Rescores a namespace's Statements with evidence: the Statement verb `rescore`, through chthonios |

There is also a `query-guide` prompt and the resource `chthonios://context/index.md`.

## Cache

One directory per server under `cacheDir` (default `~/.cache/chthonios-mcp/<host>_<port><path>_<hash>/`, where `<hash>` is 8 hex characters of the profile's sorted reference namespaces, so profiles on one server with different `referenceNamespaces` don't share a catalogue). It holds `catalogue.json` (every reference-namespace term: reference, CURIE, types, label, comment, domain, range, super-terms; with `builtAt` and `baseUrl`) and the kind schemas fetched on demand. It builds on first use (about 9,100 Statements) and is rebuilt in the background when older than `cacheTtlHours` (default 168). Call `refresh_cache` after loading new vocabularies. Writes are atomic; a corrupt file is rebuilt.

## Testing

```sh
cd mcp && npm test
```

`node --test` against an in-process fake server; no running service needed.
