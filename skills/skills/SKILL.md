---
name: chth-ctx-skills
description: Use for chthonios context graphs. Ingest documents, curate or score Statements, extract OpenAPI, SOAP, WSDL or XML Schema contracts, reconcile corpus revisions and requirements drift, or answer questions with evidence. Use when the prompt is "secretary" or "the secretary", addresses the secretary, or asks for background work or its results. Use before query_statements, describe or list_by_status, and when finding or improving a chthonios skill.
---

# Choose a skill

Call `find_skills` with `{"type":"Skill"}` on the `chthonios-context` MCP server. Check the descriptions, `source`, `note` and `problems`. A packaged copy is the fallback when the server lacks a release, is unavailable or the profile uses `off`. Report any problem affecting the task. Never seed the kit as part of loading it.

| Task | Pass as `name` to `load_skill` |
|---|---|
| Turn reports, specs or notes into evidence-backed Statements with scoring by default when configured, or full ontologist review on request | `chth-ctx-ingest` |
| Inventory API operations, bindings, schema dependencies and field mappings before curation | `chth-ctx-ingest-api` |
| Compare a new snapshot with an accepted baseline and propose revisions | `chth-ctx-reconcile` |
| Read a graph, trace a claim, check review status or explain what changed | `chth-ctx-research` |
| Reach the secretary: see what is open, have a named task done in the background, or collect its result | `chth-ctx-secretary` |

A skill whose name starts with `task-` is for the agents that enact requests. Don't load it to do the work yourself.

## Follow the loaded instructions

1. Call `load_skill` with the chosen name on the same profile. Follow its `text` within the user's request. Resolve relative references against its `dir`. Load items in `requires` separately. For example, read `baseline.md` from the `dir` returned for `chth-ctx-ingest`.
2. Check `warnings` and `omitted`. Report blocked steps if a file or runtime is missing. Respect the profile's trust setting. Inspect scripts before running them through their interpreter under normal shell permissions. Run corpus commands from the corpus workspace. The installed CLI is `{{CLI}}`.
3. The session pins the first load of each item per profile. If `newer` names a different release, keep the pin unless intentionally switching with an explicit `version`. For graph events and transcripts, put the exact returned `version` strings for all skills used in the `execution.kit` list.

For a document or API ingest, let `chth-ctx-ingest` select and record the review mode in Phase 0. Carry through any review mode the user already chose.

## Improve a skill when requested

Use `load_skill` with `editDir` set to an absolute path to a new or empty folder. Edit those originals, preserving placeholders. Never edit or publish the cache or publish an export with omitted files or secrets.

Preview `publish_skill` with the name, export `dir`, base version as `revises`, a `change` note and `dryRun: true`. If a packaged base is absent, reapply edits to an exported server version. Omit `revises` only for an item with no server history and carry over `requires`. Review the diff before publishing an authorized revision without `dryRun`. Leave the release decision and `release_skill` to a person.
