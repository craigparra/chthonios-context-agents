---
name: chth-ctx-research
description: Use when answering a question from a chthonios context graph rather than writing to it, such as what the graph says about a person, organisation, requirement or term, who holds a relation, how many, where a claim came from, whether it has been reviewed, how two things are connected, or what changed between corpus revisions. Also use before any query_statements, describe or list_by_status call, and when an earlier answer guessed CURIEs, mixed up apiVersions, or reported unreviewed Statements as fact.
---

# Research a context graph

## Overview

Answer questions from the `context.chthonios.org/v1` Statements on a chthonios service, and say how far each answer can be trusted.

**Core principle: report what the graph asserts, with its status and its evidence, and nothing more.** A Statement is a claim someone extracted from a source. Its status says whether a person or the eval service accepted it. Its evidence annotation quotes the passage it came from. An answer without those is a guess.

This skill only reads. To add or correct knowledge, use chth-ctx-ingest. To compare a new snapshot with an accepted baseline, use chth-ctx-reconcile.

## Requirements

- The `chthonios-context` MCP server, connected. Every tool takes an optional `profile`. `config_info` shows which server and profile you're using. Without the MCP server, use `{{CLI}} terms --base "$BASE" search|get|props` for terms and curl for queries, with the URLs the MCP tools would show.
- Read [navigation.md](navigation.md) before your first query. It covers finding terms, references and CURIEs, the apiVersion collisions, statements about statements, traversal and paging.

## The method

1. **Find the corpora.** Call `discover` for what the server holds, unless the user has named the namespace. Pick every corpus whose title, `covers` line or graph titles could bear on the question, and read its `index.md` with `get_document`: it lists the graphs and the questions the corpus can answer. Follow parents and sub-namespaces. In the answer, say which corpora you searched. A corpus in `notFound` may be restricted from this user: if it looks relevant, say it exists and that you couldn't read it. An `unindexed` corpus has only its graph titles to go on, so look inside before ruling it out. Leave out `benchmarks` (`context-bench-*`), which are repeated test ingests, unless the user asks about them. That includes queries across every namespace: drop rows from those namespaces.
2. **Restate the question as triples.** Name the things involved (subjects and objects) and the relations between them (predicates). For "who heads the Acme board?", that's `? org:headOf <the board>`.
3. **Resolve terms and entities on the service.** Find predicates with `search_terms`, then call `get_term` for the exact reference, domain and range. Find entities with `query_statements` on labels, or `list_resources` with the kind and apiVersion. Never type a reference from memory. When a lookup returns several candidates, pick one and give your reason, or ask.
4. **Pick the scope.** The corpora from step 1, a named graph (`context`) or every namespace you can read. Some older corpora are split into topic graphs, so query the corpus's namespace to cover them all. Answers from different scopes aren't comparable.
5. **Query, then read the status and evidence.** `query_statements` rows carry the evidence and claim annotations. Look up the status of each Statement you'll rely on: use `describe` on it, or `list_by_status` for a whole graph.
6. **Follow links only as far as the question needs.** Use `describe` for one resource. Use `expand` and `depth` on `query_statements` for neighbourhoods. Check each connecting triple before you report a path.
7. **Answer with trust levels and citations** (below).

## Status means trust

| Status | How to report it |
|---|---|
| `context:published`, `context:accepted`, or a gate whose `skos:broader` chain reaches one of them (such as `eval:auto-accepted`) | What the graph says |
| `context:draft` | Reviewed but changed, and due for another look. Say so |
| `context:candidate`, `eval:escalated`, `eval:insufficient` | Not accepted: unreviewed, or held back by a check. Leave it out, or list it separately as "proposed, not accepted" |
| No status Statement | Unknown provenance. Say so, and don't rely on it alone |

Find an unfamiliar gate concept with `get_term`, then follow `skos:broader` to a core status. When accepted and unreviewed Statements disagree, report the accepted one and mention the disagreement.

## Citing an answer

For each fact you report, give:

- the Statement as `subject predicate object` in CURIEs, and its name
- its status
- the verbatim evidence (`context.chthonios.org/evidence`) and the named graph it belongs to. The row's `source` gives the document part. Where it's missing, the graph's `dcterms:source` does
- the query URL the tool returned, so the user can run it again

Keep evidence quotes as they are. Don't paraphrase a quote and present it as evidence.

## When the graph has no answer

Say which of these it is. Each one calls for a different next step.

| Finding | What it looks like | Next step |
|---|---|---|
| Wrong place | Another corpus in `discover` covers the subject | Search it before reporting that there's no answer |
| Not stated | The terms exist, the query is right, and no Statement matches | Report "the graph doesn't say", along with the scope you searched |
| No term for it | `search_terms` finds no property or class for the concept | A vocabulary gap. Report it, and don't substitute a near miss without saying so |
| Stated loosely | Free-text predicates (`boundedPredicate: false`) or literals carry it | Report the text as an unmodelled claim, with its evidence |
| Unreviewed only | Only candidate or escalated Statements match | Report them as proposed, not established |

## Across namespaces and revisions

- One thing can appear in several namespaces. Treat two resources as the same only when an `owl:sameAs` (or, for concepts, `skos:exactMatch`) Statement links them. A matching name isn't enough.
- When corpora conflict, report both claims, each with its namespace and status. Don't pick the one you prefer.
- A corpus tracked over time may have revision relationships (successor, deprecation, contradiction, a passage that disappeared) from chth-ctx-reconcile. Before you report an obligation as current, check for Statements about it that point to a successor.
- A graph's history (ingests, review rounds, revisions) is in `graph_activity`.

## Handing off

| Need | Use |
|---|---|
| Showing or handing over a large result | `save_statements`, which writes it to a JSON file |
| The answer means adding or correcting knowledge | chth-ctx-ingest |
| A changed source needs comparing with the accepted baseline | chth-ctx-reconcile |

## Red flags

- You're about to type a CURIE you didn't get from a tool. Look it up first.
- You queried `Statement` without `apiVersion: context.chthonios.org/v1`.
- You're reporting a fact without checking its status.
- You're paging through thousands of rows to answer a "how many": the `count` is the answer.
- You're reporting a path you didn't check triple by triple.
- "The graph says nothing about X" without the scope you searched.
