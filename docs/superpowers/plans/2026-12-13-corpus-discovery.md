# Corpus Discovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Built inline by the session that wrote it.

**Goal:** Agents can find the corpora on a server, and every ingest keeps the map current.

**Architecture:** A pure module edits the two Markdown documents. A tool module reads the facts from the service and calls it. The skills call the tools.

**Tech Stack:** Node 20, `yaml`, `zod`, `node --test`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-13-corpus-discovery-design.md`

## Global Constraints

- Namespace names: `context-<topic>[-<subtopic>...]`, lower case, at most 63 characters.
- Parent link: `iac.chthonios.org/parent-resource: iac.chthonios.org/v1/default/Namespace/<parent>`. A top-level topic has none.
- The tools write only between `<!-- chth-ctx:<id> -->` and `<!-- /chth-ctx:<id> -->`, plus the front matter.
- The tools never remove another corpus's row and never touch a reference namespace, `context`, `default` or `iac-system`.
- Links are relative to `/documents/<ns>/`, as in `context/index.md`.

## Review Focus

- A `|` or a newline in a title or `covers` line: the table stays well formed (Task 1).
- A hand-edited row or note between the markers: kept (Task 1).
- `index_corpus` on a vocabulary namespace: refused before any write (Task 2).
- A user who may read only part of the server: `discover` still returns the map (Task 2).
- A refresh that gives no prose: title, `covers`, summary and questions stay as they were (Task 2).

### Task 1: Document editing

**Files:** Create `src/mcp/discovery.js`, `test/mcp/discovery.test.js`.

**Produces:**
- `setBlock(text, id, heading, body) -> string`: replaces the block, or appends `# heading` and the block. Other text is unchanged.
- `getBlock(text, id) -> string | null`
- `parseRows(discoverText) -> [{namespace, title, covers, parent}]`
- `upsertRow(discoverText | null, row, at) -> string`: null gives a new document.
- `setFrontMatter(text, {title, description, tags, sources}, at) -> string`: changes only the given keys and `generated.at`; adds front matter when there is none.
- `renderIndex({existing, prose, facts, at}) -> string`

- [ ] Write tests for each, with the first two Review Focus lines. See them fail.
- [ ] Implement. See them pass.

### Task 2: `discover` and `index_corpus`

**Files:** Create `src/mcp/tools/discovery.js`, `test/mcp/tools-discovery.test.js`. Modify `src/mcp/server.js` (tool group, `chthonios://context/DISCOVER.md` resource), `test/mcp/fake-server.js` (seeded documents are listed as `Document` resources; expose `docs`).

**Consumes:** Task 1.

**Produces:**
- `discover({})` -> `{url, map, corpora: [{namespace, parent?, title?, covers?, graphs, hasIndex, listed}], unindexed, notFound, note?}`
- `index_corpus({namespace, title?, covers?, summary?, questions?, tags?, dryRun?})` -> `{index, discover}` as text with `dryRun`, else `{index: url, discover: url | null, warnings}`

- [ ] Write tests for the cases in the spec's Tests section and the last three Review Focus lines. See them fail.
- [ ] Implement. See them pass.

### Task 3: Skills and docs

**Files:** Modify `skills/ingest/SKILL.md`, `skills/reconcile/SKILL.md`, `skills/research/SKILL.md`, `skills/research/navigation.md`, `src/mcp/prompts.js`, `docs/mcp.md`, `AGENTS.md`, `test/install/skills.test.js`.

- [ ] Write a test that the rendered `ingest`, `reconcile` and `research` skills name `discover` or `index_corpus`, and that both are registered tools. See it fail.
- [ ] Update the skills as the spec's Skills section says, and the docs with the tools and the Access section. See it pass.
- [ ] `npm test` and `npm run dev:skills`.

### Task 4: Live check

- [ ] `discover` and `index_corpus` with `dryRun` against the local server, writing nothing.
- [ ] Publish the two existing corpora only when the owner agrees to the text.
