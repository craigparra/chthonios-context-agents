---
name: chth-ctx-ingest
description: Use when turning unstructured text (a document, report, specification, policy, notes, a set of pages) into chthonios context Statements, triples or a knowledge graph. Ingest with evidence scoring by default when eval is configured, or use full ontologist review on request. Also use when an earlier text-to-graph attempt produced free-text predicates, sentence-sized literals, duplicate entities, dangling references or facts the text doesn't support. Also use to repair what a check of the corpus found.
---

# Ingest a corpus

## Overview

Turn a text corpus into a curated set of `context.chthonios.org/v1` Statements that assert what the text means, in loaded vocabulary terms, bounded by named graphs, each traceable to a verbatim passage and carrying a curation status.

**Curate one claim at a time.** Each new Statement starts as `context:candidate`. In `eval` mode, the default when eval is configured, the agent gathers evidence for and against the Statement. The service scores it and sets a gate (`eval:auto-accepted`, `eval:escalated`, `eval:insufficient`). The ontologist resolves escalations and their answers become evidence. In `ontologist` mode, every Statement goes to the ontologist, who alone decides whether to accept it. Select and record the mode in Phase 0.

Direct text-to-triples fails in predictable ways: predicates invented or left as free text, whole sentences stored as literals, one person under three names, references to terms that don't exist, n-ary facts squashed into lossy triples, and facts the text never stated. Each phase below exists to block one of those, and the checker enforces them.

Read [patterns.md](patterns.md) before Phase 5 (modelling), and whenever a claim doesn't fit a single triple.

To repair what a check of the corpus found, follow [repair.md](repair.md).

## Requirements

- Work in the corpus's own workspace: a directory holding the corpus and what you make from it, nothing else. Paths below are relative to it.
- Use one service with the context pack loaded throughout the run. Shell commands resolve the first nonempty URL from `--base`, `$CHTHONIOS_BASE`, the selected profile's `baseUrl`, then `http://localhost:8080/iac`. Set `$BASE` to that URL. With MCP, verify the same profile and URL using `config_info` before running `check` or other shell commands. Keep credentials in profile headers. The service supplies all vocabularies, kinds and schemas. The scripts cache them per server (`--refresh` rebuilds the cache).
- `terms` and `check` below are shell functions. Define them in each shell (a string variable doesn't split into words in zsh):
  ```sh
  terms() { {{CLI}} terms --base "$BASE" "$@"; }
  check() { {{CLI}} check --base "$BASE" "$@"; }
  units() { {{CLI}} units "$@"; }
  ```
- If the `chthonios-context` MCP server is connected, use its tools; the shell functions are the fallback. Every tool takes an optional `profile` (a named server), so this also works against servers that need auth headers. `check` has no tool: run it as a command.

  | Shell function or curl | MCP tool |
  |---|---|
  | `terms search` (`--with <resources.yaml>`) | `search_terms` (`includeNamespaces: ["<ns>"]`) |
  | `terms get` | `get_term` |
  | `terms props` | `kind_properties` |
  | curl queries of Statements | `query_statements`, `list_by_status` (`describe` for one resource and the Statements about it) |
  | `curl -H 'Content-Type: application/yaml' --data-binary @<file> $BASE/resources` | `apply` (batches, then re-applies what's missing) |
  | flipping a status Statement | `set_status` |
  | `curl -X DELETE` | `delete` |
  | `curl -F document=@...` | `upload_document` |
  | (no shell equivalent) | `discover`, `index_corpus` |
  | `POST /namespaces/<ns>/Statement/<name>/similar?apiVersion=context.chthonios.org/v1` (eval mode) | `similar_evidence` |
  | `POST /namespaces/<ns>/Statement/<name>/rescore?apiVersion=context.chthonios.org/v1` (eval mode) | `rescore` |

## Workspace

One workspace per corpus (ask the ontologist where):

| File | Holds |
|---|---|
| `source/<file>` | The corpus text the evidence quotes. A PDF or DOCX is converted to Markdown first. The Markdown is the source of truth for quoting |
| `plan.yaml` | Review mode (`reviewMode: eval` or `reviewMode: ontologist`), namespace, its parent and why it goes there, competency questions, segments, the corpus graph |
| `entities.yaml` | The entity register: one entry per real-world thing, its name, kind, mentions, and the existing resource if one was found |
| `terms.yaml` | Every vocabulary decision: concept, candidates considered, chosen term reference, rationale; proposed new terms |
| `claims/<segment>.yaml` | Claims extracted from a segment, with the units they quote, evidence, shape, Statement names and review outcomes |
| `ledger/` | What became of every unit of each source. `check` writes it. Never edit it |
| `resources.yaml` | Namespace, corpus document, document parts, named graphs, new classes and properties, instances |
| `statements.yaml` | Asserted Statements and their status Statements |
| `review.md` | Evidence rounds or full review rounds, gates read from the service, the ontologist's decisions verbatim and what changed |

## Conventions

**Session record.** Capture the agent or harness name, model identifier and configured reasoning level from the active host or run configuration. Pass the known values as `execution` (`agent`, `model`, `reasoningLevel`) to transcript saves and workflow outcomes. Omit unavailable fields. Use the actual settings for each checkpoint or outcome and retain them on retries. Choose one session ID for the run. Once the corpus graph exists, call `session_actor` with the corpus namespace using the user's authenticated profile. Supply an employee orgGraph only when the user designates it. Use the returned card for attribution. If authentication is unavailable or shared, omit personal attribution and explain why.

Use record_graph_event once when the whole ingest, review round or revision finishes, against the graph that work concerned. Choose IngestCompleted, ReviewCompleted or RevisionCompleted after verification, or the matching Failed reason if the workflow stops in failure. Use a stable workflow ID for the attempt and the actual outcome time. Summarize the source scope, counts, decisions and outstanding questions in one note. Routine questions, source loads, batches, individual terms and Statements produce no workflow events. At checkpoints and close, call `save_session_transcript` with the same graph, session ID, actor and accumulated visible user and assistant turns as plain text. Exclude credentials and hidden instructions. If the host provides only part of the conversation, label the captured range. Preserve any user request for read-only work. Show the ontologist `graph_activity` in time order.

**Revision tracking.** For a corpus tracked over time, record the accepted graph and its retrievable sources using [the baseline contract](baseline.md) after review and verified apply. For subsequent snapshots, use chth-ctx-reconcile.

**Named graph.** One graph holds everything the corpus asserts. It is a `prov:Entity` (`prov.chthonios.org/v1`, kind `Entity`) named `g-<corpus>`, with `dcterms.title` and `dcterms.source` referencing the corpus's document or documents. Each Statement's `spec.context` references it. The only other graphs are for what someone is reported to say ([attributed](patterns.md#attributed-what-someone-says)). Don't split a corpus by topic or section: a question then has to find every piece. In the YAML, copy the full graph key (apiVersion/namespace/kind/name) to each contextual Statement’s metadata.annotations["iac.chthonios.org/parent-resource"], including status Statements. MCP apply also derives this automatically. Keep shared terms and entities independent of the corpus graph.

**Section.** Each Statement that carries evidence also names the document part it comes from, in the annotation `context.chthonios.org/source`, as a full key: `bibo.chthonios.org/v1/<ns>/DocumentPart/s02`. That is the segment of its claim. Status Statements and evidence links don't need it.

**Status.** Every asserted Statement has exactly one status Statement, named `<statement>-status`, in the same graph. Its predicate is `context:status` and its object is a status concept (`context/status.yaml`):

```yaml
apiVersion: context.chthonios.org/v1
kind: Statement
metadata: { name: alice-example-org-headOf-acme-ltd-status, namespace: acme }
spec:
  subject:   { namespace: acme, apiVersion: context.chthonios.org/v1, kind: Statement, name: alice-example-org-headOf-acme-ltd }
  predicate: { namespace: context, apiVersion: owl.chthonios.org/v1, kind: ObjectProperty, name: status }
  object:    { namespace: context, apiVersion: skos.chthonios.org/v1, kind: Concept, name: candidate }
  context:   { namespace: acme, apiVersion: prov.chthonios.org/v1, kind: Entity, name: g-acme }
```

The core lifecycle is the scheme `context:StatementStatus`:

| Status | Meaning | Set by |
|---|---|---|
| `context:candidate` | Proposed by the agent, not yet reviewed | Agent, on creation |
| `context:draft` | Reviewed and kept, but changed in review (and so due for another look) | Agent, after a **change** decision |
| `context:accepted` | The ontologist agreed it asserts what the text means | Ontologist's decision only |
| `context:published` | Accepted and released for consumers | Ontologist's decision only |

In full ontologist review, delete a rejected Statement because its presence asserts the triple. Keep the rejection in the claim file to avoid proposing it again. In eval mode, apply the person's refutation as evidence and read the gate the service sets.

**Organisation approval gates.** When an organisation's process needs more states (legal review, security sign-off), ask the ontologist for them in Phase 0. Each one is a `skos.chthonios.org/v1` `Concept` in the corpus namespace, or in the organisation's own namespace, in a `ConceptScheme` of its gates, with `skos.broader` the core status it refines (`acme:legal-approved` broader `context:accepted`). Then tools that know only the core lifecycle still read it correctly. `check` warns about a status concept with no broader chain to a core status. Only the ontologist or the gate owner moves a Statement into an organisation approval gate. The service sets eval gates.

**Evidence.** Every asserted Statement has the annotation `context.chthonios.org/evidence`: the shortest verbatim passage of `source/` that supports it. Also `context.chthonios.org/claim: <claim id>` and the [section](#conventions) in `context.chthonios.org/source`. A Statement whose evidence can't be quoted verbatim isn't stated in the text. Don't create it.

**Facts are Statements.** Which `spec` content goes where depends on what the resource is:
- **Resources the process creates to hold the corpus**: the document, its parts, the named graphs, and new terms. Their `spec` describes them in full (`dcterms.title`, `dcterms.source`, `dcterms.isPartOf`, `bibo.uri`; for terms `rdfs.subClassOf`, `domain`, `range`, `label`, `comment`). These aren't claims of the corpus, so they carry no evidence or status. New terms are reviewed in Phase 8.
- **Resources the corpus is about** (people, organisations, places, events, relation nodes): their `spec` holds only a label (`foaf.name`, `skos.prefLabel`, `rdfs.label`). Every relationship, attribute and type the text states, including a type beyond the kind (`rdf:type acme:Board`), is a Statement, so that it has evidence, a graph and a status. `check` counts `rdf:type` Statements as types when it checks domains and ranges.

**Names.** Lower-case slugs from the thing's natural name or key (`acme-ltd`, `alice-example`, `rfc-9110`), stable across rounds. chthonios matches names case-insensitively, so `Acme` and `acme` collide (`check` reports it). Statements: `<subject>-<prefix>-<predicate>-<object>` (`alice-example-org-headOf-acme-ltd`), or `<subject>-<prefix>-<predicate>` for a literal object. The predicate part is the reference's `name` as is (`org-organization-2`). When that would pass 128 characters, use `<claim id>-<prefix>-<predicate>` (`s02-c01-org-member`). Relation nodes: `<relation>-<participant>-<participant>[-<qualifier>]`, shortened to stay well under 60.

**References.** Copy term references from `terms get` output. Never type one from memory: kinds differ (`dcterms:title` is `Property` in `rdf.chthonios.org/v1`, `foaf:name` is `DatatypeProperty` in `owl.chthonios.org/v1`), and some names are renamed (`org:organization` is `organization-2`). Every reference has an `apiVersion`.

## The process

```dot
digraph process {
  rankdir=TB; node [shape=box];
  frame [label="0. Frame\nreview mode, namespace, competency questions"];
  load [label="1. Load the corpus\nupload or cite"];
  seg [label="2. Segment\nsections of the source"];
  claims [label="3. Extract claims\nper segment, verbatim evidence"];
  ent [label="4. Resolve entities\neval: score competing types first"];
  terms [label="5. Choose terms\nterms; propose new ones"];
  model [label="6. Model and generate\npatterns.md"];
  check [label="7. check\n0 errors"];
  eval [label="8. Eval round\ncandidates, ledger, evidence, gates, escalations"];
  review [label="8. Full review\nontologist decisions"];
  apply [label="9. Apply and verify\neval: pending changes and gate readback\nontologist: decisions"];
  done [label="10. Close\ncoverage, review outcomes, competency queries"];
  more [label="More segments?" shape=diamond];
  frame -> load -> seg -> claims -> ent -> terms -> model -> check;
  check -> model [label="errors"];
  check -> eval [label="eval"];
  check -> review [label="ontologist"];
  eval -> apply;
  review -> apply -> more;
  eval -> terms [label="term changes"];
  eval -> claims [label="missed / wrong claims"];
  review -> terms [label="term changes"];
  review -> claims [label="missed / wrong claims"];
  more -> claims [label="yes"];
  more -> done [label="no"];
}
```

Work one **batch** (a few segments) at a time through Phases 3–9. All batches go into the same graph. A whole corpus in one pass produces a review nobody can do.

### Phase 0. Frame (with the ontologist)

Agree, and record in `plan.yaml`:
- **Where it goes**: the namespace for the corpus's resources, new or existing. See [Placing the corpus](#placing-the-corpus).
- **Purpose and competency questions**: 3–10 questions the graph must answer ("Who chairs the board, and since when?", "Which obligations apply to the payments service?"). They decide what's worth modelling and are the acceptance test in Phase 10.
- **Review mode**: follow [Choosing the review mode](#choosing-the-review-mode) and record it as `reviewMode`.
- **Corpus and session** (eval mode): record the corpus as an `eval` `Corpus` with its members (genre, access) and this session as an `eval` `Session` with its driver and its connectors ([eval.md](eval.md), Corpus, session and access). Access is `open` unless the ontologist says a member is closed: ask only that.
- **Gates**: any approval states beyond the core lifecycle (see Gates above).
- **Scope**: sections to skip (boilerplate, tables of contents, legal footers), and whether hypotheticals, examples and opinions are in scope.

Ask the unresolved framing questions together in one message. Don't start Phase 3 without competency questions.

#### Choosing the review mode

Read `plan.yaml` and the existing review record before checking eval. Follow the user's explicit choice. When resuming without a new choice, use the recorded `reviewMode`. If that field is absent, carry forward any mode clearly established in the older plan or review record as `reviewMode: eval` or `reviewMode: ontologist`. Record the established mode before reading eval metadata. For a read-only request, show the proposed plan change.

- For full ontologist review, record `reviewMode: ontologist`. Skip eval metadata reads, eval evidence passes, scoring verbs and eval gate checks. No eval credentials are needed.
- For an explicit or resumed `eval` run, or a new run without a mode preference, check `eval/Method/default` (`eval.chthonios.org/v1`) and `eval/Route/evidence-topic`, `eval/Route/evidence-forward` and `eval/Route/statement-verbs` (all `iac.chthonios.org/v1`) where visible. Use `get_resource` with namespace `eval`, the given kind, name and `apiVersion`, or GET the equivalent `$BASE/namespaces/eval/<Kind>/<name>?apiVersion=<apiVersion>` on the same server. These are read-only checks. Eval can publish its Method as late as the first scoring, so when the Routes exist and only the Method is missing, carry on and verify a gate after the first evidence write. Default a new run to `reviewMode: eval` when the metadata confirms the configuration. Record an explicit `eval` choice even if the run must pause. Read [eval.md](eval.md) for the evidence workflow.

Report what you found. Configuration is a hint. Confirm scoring from gates after an authorised evidence write. A confirmed missing Method or Route means eval is unavailable. A denial, a response that could conceal a restricted resource, or an indeterminate metadata read means configuration is unreadable or unverified. If authorised evidence has been applied and readable results show missing or stale gates, follow the recovery in [eval.md](eval.md#reading-and-recovering-gates) and report scoring as stalled if the gates still fail to refresh. A denied gate read leaves the outcome unverified.

When eval is unavailable, unverified or stalled, explain the issue and offer full ontologist review or a pause. Switch only when the user chooses full review. Leave the new plan's mode unset if the choice is pending, and preserve any recorded mode while paused. Do not use scoring verbs or test writes to diagnose a read-only request. Use chthonios for every eval operation.

#### Placing the corpus

Call `discover` first. It returns the server's map (`context/DISCOVER.md`) and the corpora it holds. Read the `index.md` of any that look close (`get_document`). Then show the ontologist the options that fit, with your recommendation and its reason. They decide.

| The new text is | Put it in |
|---|---|
| A new version of a source already held | That corpus, through chth-ctx-reconcile |
| More on the subject of an existing corpus, with the same maintainers | That corpus's graph. Add the new document to the graph's `dcterms.source` |
| A narrower subject than an existing corpus, or one with different maintainers | A sub-namespace of it |
| A subject nothing covers | A new `context-<topic>` |
| A benchmark or test run | `context-bench-<corpus>-<run id>` (below) |

**Names** form a tree under `context`: `context-<topic>`, `context-<topic>-<subtopic>`, and so on, such as `context-payments-cards`. Use lower case and short slugs: the whole name is at most 63 characters. Name the subject, not the document or its date. Never rename an existing namespace to fit, because every reference to its contents includes the namespace.

**Links.** The server takes the tree from an annotation, not from the name, and whoever may write to a namespace may write to everything linked below it. So link each subtopic to its topic, and leave a top-level `context-<topic>` unlinked: linked to `context`, it would open to everyone who can write there. Create any missing level between, and index it too.

```yaml
apiVersion: iac.chthonios.org/v1
kind: Namespace
metadata:
  name: context-payments-cards
  annotations:
    iac.chthonios.org/parent-resource: iac.chthonios.org/v1/default/Namespace/context-payments
```

**Benchmark runs.** When the ontologist or the harness says the ingest is a benchmark or a test run, don't place it among the corpora:
- Name the namespace `context-bench-<corpus>-<run id>`, such as `context-bench-common-sense-vbvz0j`. Use a new lower-case run id each time, so that nothing from an earlier run mixes in. Link it to `context-bench`, and create that if it's missing.
- Don't read earlier runs of the same corpus: their answers would spoil the measurement.
- Skip the catch-up and `index_corpus` in Phase 10. Use the same review-mode selection and write permissions as for any corpus.

Never use `context-bench` for knowledge meant to be found. If you aren't told that it's a benchmark, it isn't one.

**Catch-up.** `discover` also returns `unindexed`: corpora missing from the map or without an `index.md`. For each, draft a title and a one-sentence `covers` from its graph titles, sources and any `index.md`. Show the ontologist all the drafts in one table, and run `index_corpus` for the ones they agree to. If a corpus can't be written to, say so and go on. This never holds up the ingest. Leave the rows in `notFound` alone, and mention them: their namespaces are either deleted or restricted from this user.

### Phase 1. Load the corpus

1. Unless the corpus goes in an existing namespace, create it (`apiVersion: iac.chthonios.org/v1`, `kind: Namespace`, `metadata.name: <ns>`, and the parent annotation for a subtopic) as the first document of `resources.yaml`.
2. Upload the source, size permitting:
   ```sh
   curl -s -w '%{http_code}\n' -F "document=@source/<file>;type=text/markdown" $BASE/documents/<ns>
   curl -s -o /dev/null -w '%{http_code}\n' $BASE/documents/<ns>/<file>     # expect 200
   ```
3. Describe it with the most specific `bibo` document kind that fits (`Report`, `Specification`, `Standard`, `Manual`, `Article`, `Webpage`, `Email`, `Note`, else `Document`), with `dcterms.title`, `dcterms.creator`/`publisher`/`issued` when the text states them, `dcterms.format`, and `bibo.uri` (`{value: /iac/documents/<ns>/<file>, datatype: xsd:anyURI}`).
   With the MCP: `upload_document` (it confirms with a GET).
4. If the upload is refused (too large, wrong type), don't retry. Set `bibo.uri` to the original location and `dcterms.source` to where it came from, and tell the ontologist the text isn't held on the server.

### Phase 2. Segment

List the source's **units** first. Units are the parts the ingest must account for: sentences, list items, table rows, and the parts of a sentence separated by semicolons.

```sh
units source/<file> > units.tsv     # id, kind, lines, parent, text
```

Code decides the units, so use its list and never make up an ID. Run it again if the source changes: an ID changes with its text.

Split the source into **segments**: the text under one heading, or a run of paragraphs on one topic when a section is long or has no headings. Every unit belongs to exactly one segment. Each segment gets an id (`s01`, `s02` ...), its heading path, its first and last unit, line range and a one-line topic. Each segment becomes a `bibo:DocumentPart` (`dcterms.isPartOf` the document, `dcterms.title` its heading, `bibo.section` its number).

Group the segments into **batches** small enough to review, and record both in `plan.yaml`. Show the ontologist the segments and batches before extracting. A batch only orders the work, so you can change it later.

An older corpus may be split into topic graphs that are `dcterms.isPartOf` a main graph. Leave them as they are, and put new claims in the main graph. If people may read only part of a source, put that part in its own namespace, because access is set there.

### Phase 3. Extract claims

For each segment in the current batch, write `claims/<segment>.yaml`. A **claim** is one fact, in plain words, as the text states it:

```yaml
segment: s02
source: report.md             # needed only when the corpus has several sources
units: [u10-3fa9, u24-81bc]   # the segment's first and last unit
claims:
  - id: s02-c01
    text: Alice Example chairs the Acme board, from March 2019.
    unit: u12-77de            # the unit that holds the evidence
    context: []               # other units the claim depends on, such as a list's lead-in
    evidence: "Alice Example has chaired the Acme board since March 2019."
    modality: asserted        # asserted | normative | attributed | hypothetical | negated | definition
    shape: time-indexed-role  # a shape from patterns.md
    entities: [alice-example, acme-board]
    status: draft             # draft | accepted | rejected | deferred | skipped | merged
    statements: []            # filled in Phase 6
skipped:
  - units: [u20-aa10]
    reason: worked example, out of scope (Phase 0)
gaps:                         # in scope, but not captured
  - units: [u21-bb20]
    reason: the pronoun could mean either party
```

- **Evidence is copied, never paraphrased.** It's the shortest verbatim span that supports the claim, and it lies inside one unit. When the claim also depends on other units (a lead-in, a table header, the sentence that names the subject), list them in `context`. That isn't inference. If the passages together still don't state the claim, it's inference: mark it `modality: hypothetical` and raise it in review.
- **One fact per claim.** "Alice, who joined in 2015, chairs the board and the audit committee" is three claims. A fact is one situation: an event or qualified relation with all its participants and qualifiers ("in March 2025 the Trust bought the works from Caledon for £12.5m") is **one** claim, modelled as one relation node with several Statements. A further fact about that situation ("financed by a loan from the Bank") is a second claim.
- **Split compounds.** Make a claim for each joined verb, subject or object, each list item and each pair that "respectively" matches. Don't split "A or B", "if X then Y", or one event with several participants.
- **Carry the context down.** A claim keeps every subject, modality, condition, exception, date and scope that governs it, even when the text states it once for a whole list. "Except in emergencies, suppliers must: notify the Trust within 2 days; retain records for 7 years; and not subcontract without consent" is three claims. Each has the exception, the supplier and the obligation in its `text` and its Statements, and cites the lead-in in `context`.
- **Look past the list.** A sentence after a list, or an exception elsewhere in the section, can qualify every item. Cite it in `context` too.
- **Every unit is accounted for, and so is every fact in it.** A unit needs a claim for each fact it states, or an entry in `skipped` or `gaps` with a reason. Citing a unit in `context` doesn't cover it, except a lead-in. One claim isn't enough for a unit that states three facts. Headings and table headers are only context. `check --ledger` finds a unit with nothing, and points out words that no claim quotes. It can't tell that a fact is missing from a claim.
- **Don't choose silently.** When a passage has two reasonable readings, or an image or attachment can't be read, record a gap.
- A claim that only says two names are the same thing ("Meridian Water Trust (the Trust)") is resolved in Phase 4: status `merged`, no Statements.
- Resolving a pronoun or a role mention ("the Chief Executive") to a particular entity is inference, unless the same segment names it. Record the resolution in the claim's `note` and raise it in review.
- Claims with modality `normative`, `attributed`, `hypothetical` or `negated` are never asserted as plain facts. A `negated` claim is stored as a negative assertion, not deferred. See patterns.md.

When delegation is supported and authorised, extraction for several segments can be handed to subagents in parallel (give each the segment text, this phase's rules and the claim format). Phases 4 onwards are done centrally, so entities and terms stay consistent.

### Phase 4. Resolve entities

In both modes, follow [reviewer.md](reviewer.md) for an independent source check before settling types and again before completing relations in Phase 8. Check proposed types and their alternatives while they are still drafts. If a second reader is unavailable, hand off the batch and keep its review pending.

Build `entities.yaml` from every claim's `entities`:

```yaml
- name: alice-example
  kind: { apiVersion: foaf.chthonios.org/v1, kind: Person }
  label: Alice Example
  mentions: [Alice Example, Ms Example, the chair, she]
  existing: null          # or the reference of a resource already on the server
```

- One entry per real-world thing. Merge mentions that refer to the same thing ("the Company", "Acme", "Acme Ltd") and record them all.
- Look for an existing resource before creating one: `GET $BASE/kinds/<Kind>?apiVersion=<group>&w=name like %<slug>%`, and in the corpus namespace. Reuse it by reference.
- Never merge two things because their names are similar. If unsure, keep them apart and raise it in review.
- **In ontologist mode**, propose the kind supported by the text, validate the reviewer's findings and bring uncertain kinds or identities to full review.
- **In eval mode, kinds come first.** Reuse existing entities by reference. For each new entity start with an `owl.chthonios.org/v1` `Thing` and candidate `rdf:type` Statements for the plausible types (`alice rdf:type foaf:Person`, `alice rdf:type vcard:Individual`). Gather evidence for and against the competing types. Run the type batch through Phase 7 and the [eval loop](eval.md#the-loop-per-batch) before choosing predicates that depend on those types. Read the gates and settle a kind only after one competing type is `eval:auto-accepted` and the conflict is resolved. Escalate unresolved conflicts and defer dependent relations until they are resolved.

### Phase 5. Choose terms

For every predicate and type the claims need, search, then inspect:

```sh
terms search <words> --type property     # or --type class / individual
terms get <prefix:name>                  # the exact reference, domain, range, super-terms
terms props <apiVersion> <Kind>          # what a kind's spec accepts
```

With the MCP: `search_terms` (`includeNamespaces: ["<ns>"]` finds the terms you've already proposed, replacing `--with`), `get_term`, and `kind_properties` (a kind's accepted properties; `get_term` doesn't list them).

Record each decision in `terms.yaml`: the concept, the candidates considered (at least two searches with different wording), the chosen reference copied from `terms get`, and why. Check the domain and range against the kinds from Phase 4. A domain or range that doesn't fit means the wrong term, or a missing relation node (patterns.md).

When no loaded term fits:
- **Propose a new term** in the corpus namespace: an `owl.chthonios.org/v1` `Class` with `rdfs.subClassOf`, or an `ObjectProperty`/`DatatypeProperty` with `rdfs.subPropertyOf`, `rdfs.domain` and `rdfs.range`, with `rdfs.label` and `rdfs.comment`. Anchor it to the nearest loaded term whose meaning it narrows. If no loaded term's meaning contains it, leave `subPropertyOf`/`subClassOf` out and say so in review. A loose anchor (`dcterms:relation` for everything) tells the ontologist nothing.
- **Don't add types to satisfy the checker.** If a term's domain or range rejects a resource that should fit (an `org:Organization` isn't a `prov:Agent` in the loaded vocabularies), choose or propose a term whose domain and range fit, and raise the mismatch in review. Use `terms search ... --with resources.yaml` to find terms you've already proposed.
- **Instances of a new class** use the nearest generated kind and add the class to `spec.rdf.type` (a new class has no kind until a CRD is generated for it).
- New terms are draft until the ontologist accepts them. Show them **before** the Statements that depend on them.
- A free-text predicate is a last resort: allowed only in a draft, recorded in `terms.yaml` as an open gap, and raised in review.

### Phase 6. Model and generate

For each claim, pick its pattern from patterns.md by its `shape` and `modality`, then write the resources and Statements:
- Resources (instances, relation nodes, new terms, document parts, graphs) go to `resources.yaml`.
- Each Statement gets `spec.context` (its graph) and the `evidence`, `claim` and `source` annotations. Each new Statement gets a `-status` Statement with `context:candidate`. Keep a complete local set in `statements.yaml` for `check`. In eval mode, use separate apply batches so later changes cannot overwrite service-set gates with local candidate statuses.
- Write the Statement names back into the claim's `statements` list.

Generate the YAML with a short script over the claim and term files, rather than by hand, when there are more than about 20 Statements. Hand-typed references drift.

### Phase 7. Check

```sh
check --source source/<file> --claims claims --ledger ledger resources.yaml statements.yaml
```

`--ledger` fails if a segment with a claim file has a unit that nothing accounts for, or a claim that leaves out its lead-in. Fix the claims. Never add a skip reason only to pass. Segments not started yet give a warning. Repeat `--source` for several sources.

Fix every error before applying a batch or presenting it for full review. Check for schema and reference errors, name collisions, missing graph, section, status, claim or evidence, non-verbatim evidence, invalid literals, and domain, range or datatype violations. `check` verifies that quoted evidence occurs in the source. Read the passage in context to decide whether it supports the Statement. Carry warnings into the evidence round or full review as open questions.

**Eval mode: the ledger goes up before the evidence.** Each time `check` passes, upload every file in `ledger/` before you apply evidence. Do this for every batch, and on a resumed run. Eval accepts a claim that no ledger has on its evidence alone, and the claim then keeps that acceptance without a check. See [the ledger goes up first](eval.md#the-ledger-goes-up-first).

### Phase 8. Review the batch

#### Eval mode

Follow [eval.md](eval.md) including independent review for the type batch in Phase 4 and for the relation batch here. Bring proposed terms to the ontologist before applying Statements that depend on them. With write authorisation, apply checked new candidates and their initial statuses, [upload the ledger](eval.md#the-ledger-goes-up-first), then apply evidence before its support or refutation links. Read the resulting gates. A relation whose Assessment has an `evidenceGate` waits for a check of the corpus: leave it pending, and go on to the next batch. For any other `eval:insufficient` or `eval:escalated`, run one targeted follow-up pass and re-read the gates. Bring remaining escalations and competing-type conflicts to the ontologist with the scores, evidence and dependent claims. Record the person's answers as `human` evidence and verify the resulting gates. Leave insufficient or unreadable outcomes pending.

#### Full ontologist review

Check the relation batch with [reviewer.md](reviewer.md). Present one batch at a time, in this order, in one message. Include independent findings, corrections and pending checks alongside the affected rows for the ontologist to resolve.

1. **New terms** proposed this round: CURIE, super-term, domain → range, one-line definition.
2. **The Statements**, as a table: `#`, claim id, the Statement in CURIE form (`acme:alice-example  org:headOf  acme:acme-ltd`), the pattern used, and the evidence (shortened). Relation nodes are shown as their group of Statements under one row number.
3. **Open questions**: entity merges you weren't sure of, competing terms, warnings from the checker, claims you skipped or deferred and why.
4. **How to answer**: `accept 1-12`, `reject 7: <reason>`, `change 9: <instruction>`, `defer 4`.

When a choice between terms is genuinely open, ask it as a question with the two or three candidates and your recommendation first.

Record the ontologist's decisions verbatim in `review.md` and in each claim's `decision`. Then:
- **accept** → claim `status: accepted`; status Statement object `context:accepted` (or the gate status the ontologist names).
- **reject** → claim `status: rejected` with the reason; delete the Statement and its status Statement from the files (and from the server, if applied). Don't propose it again.
- **change** → apply the instruction, set the status to `context:draft`, re-run `check`, and show the changed rows in the next round.
- **defer** → claim `status: deferred`; no Statement.

With the MCP: `list_by_status` lists a graph's Statements by status, `set_status` records a decision, and `delete` removes a rejected Statement (and its `-status` Statement by default).

Repeat until every claim in the batch is accepted, rejected or deferred. Don't mark anything accepted that the ontologist didn't accept by number or by explicit range.

### Phase 9. Apply and verify

Keep writes within the user's authorised scope. For a read-only task, report the proposed batches and any gates you could read. Leave new scores and decisions pending.

**Eval mode.** Phases 4 and 8 applied the batches needed for scoring. Apply any remaining checked changes in dependency order, with the ledger uploaded before any evidence. For Statements already on the server, omit stale local `-status` documents from the apply batch. If a retry may have partially succeeded, read back the Statements and their statuses and send only the missing or intended changes. After an intended reapply that resets gates, run the [namespace rescore recovery](eval.md#reading-and-recovering-gates) and verify the resulting gates. A timeout or successful apply response does not establish acceptance.

**Full ontologist review.** After `check` passes with 0 errors and the ontologist has seen the round, apply the resources, Statements and human decisions. Use `set_status` to record a human decision on a Statement already applied. Verify the resulting statuses. Delete rejected Statements and their statuses where they were applied.

Use MCP `apply` with the files or YAML for the intended batch. It batches requests, checks what's on the server, re-applies what's missing, and reports remaining gaps or RBAC denials. For a full ontologist batch containing both workspace files, the shell equivalent is:

```sh
for f in resources.yaml statements.yaml; do curl -s -o /dev/null -w "$f %{http_code}\n" -H 'Content-Type: application/yaml' --data-binary @$f $BASE/resources; done
```

About 1,000 documents or more in one request can outlast the service's 60-second reply (504, possibly partway). Split larger files and verify the counts afterwards. Resources go before Statements. In full ontologist review, candidate and draft Statements may be applied too unless the ontologist asks to apply only accepted ones.

With the MCP: `apply` (files or YAML text; it batches, re-applies what's missing and reports RBAC denials with the server's message), `delete`, `list_by_status`.

Delete a rejected Statement and its status Statement:

```sh
curl -s -X DELETE "$BASE/namespaces/<ns>/statements/<name>?apiVersion=context.chthonios.org/v1"
```

Useful queries (repeat `w=` to combine conditions; `and` inside one `w=` returns nothing):

```text
# A graph's statements
$BASE/namespaces/<ns>/statements?apiVersion=context.chthonios.org/v1&w=context = prov.chthonios.org/v1/<ns>/Entity/<graph>
# Candidate status statements (their subjects are the unreviewed Statements); use draft, accepted ... likewise
$BASE/namespaces/<ns>/statements?apiVersion=context.chthonios.org/v1&w=predicate = owl.chthonios.org/v1/context/ObjectProperty/status&w=object = skos.chthonios.org/v1/context/Concept/candidate
# Free-text predicates (bounded = false also counts every literal object, so it isn't a gap list)
$BASE/namespaces/<ns>/statements?apiVersion=context.chthonios.org/v1&w=boundedPredicate = false
```

### Phase 10. Close

Run the Phase 7 check once more with `--complete`, which also fails on segments not started and claims without Statements. Then upload each file in `ledger/` beside its source, with `upload_document` or as in Phase 1. In eval mode, do this even though each batch uploaded it, and before any evidence that is still to apply. It holds positions and reasons, not the text, so keep quotations out of the reasons. Later checks use it to find what is missing.

**Eval mode: ask for the corpus assessment after the upload.** Uploading a ledger doesn't start one. Call `rescore` on any Statement of the corpus, then read the `CorpusAssessment` and each `CorpusGap` (`eval.chthonios.org/v1`) in its namespace. Compare the counts with the summary that `check` printed. If there is no assessment, or its `rdfs.comment` says that a ledger is missing or unusable, fix that and rescore. If it still fails, report it. An older eval service writes none.

**Eval mode: request the check once, after the last batch.** In a corpus with a ledger, a relation stays `eval:insufficient` until the task `check-corpus` passes its claim. Types don't wait. Once every source has its ledger on the server, [request the check](eval.md#request-a-check), even if nothing is held back: a claim accepted before its ledger went up has never been checked. Then read the gates again, and follow [held back by the checks](eval.md#held-back-by-the-checks) for each Statement whose Assessment has an `evidenceGate`.

Report the selected mode and the verified outcomes to the ontologist:
- **Accounted for**: the counts of claimed, skipped and gap units, from the `CorpusAssessment` in `eval` mode and the ledger otherwise, with every gap and skip reason. Say that this shows each unit has a claim, not that the claims are complete. If a check has finished, give its result too: that does say what is complete.
- **Coverage**: claims per segment by human-reviewed status in `ontologist` mode or by observed gate in `eval` mode, unbounded Statements left. Include pending, insufficient or escalated claims, those that the checks hold back and why, scoring failures and deferred relations. Identify batches awaiting independent review.
- **Not checked** (eval mode): each source that couldn't be uploaded, or whose ledger couldn't. Say that its claims are scored on evidence alone and nothing checks them, and that no check of the corpus can run until it is uploaded.
- **Competency questions**: for each, the query that answers it against the server and its result. A question that can't be answered is a gap. Name the missing claims or terms.
- **New terms** accepted, for adding to a vocabulary later.

Once review and apply are verified, make the corpus discoverable if writes are authorised and the run is outside the benchmark. Until indexed, the corpus is missing from discovery:

1. Run `index_corpus` with `dryRun: true`, the `title`, the one-sentence `covers`, a `summary` (what the sources are, what they cover, what they leave out) and the competency `questions` the graph answered. For an existing namespace, revise its prose to cover the old and the new.
2. Show the ontologist the result. The title and `covers` line are visible to everyone who can read `context`.
3. Run it again without `dryRun`, and report any `warnings`.

## Quick reference

| Situation | Do |
|---|---|
| Choosing a namespace | `discover`, then [Placing the corpus](#placing-the-corpus) |
| A predicate is needed | `terms search`, then `terms get`; copy the reference |
| No term fits | Propose a sub-term of the nearest loaded term; show it first in review |
| A fact has a time, role, quantity, source or more than two participants | A relation node (patterns.md) |
| The text says "must", "shall", "should", "may" | Normative pattern with a `bcp14` keyword |
| The text reports what someone said or believes | Attributed pattern: don't assert it as fact |
| A sentence would be the object | Split it into claims; a literal is a value, not a statement |
| Same thing, different names | One entity, all mentions recorded |
| Evidence can't be quoted verbatim | No Statement; raise it as inference |
| Full review, a decision is pending | The Statement remains `context:candidate` (or `context:draft` once changed) |
| Eval mode, scoring is unverified or stalled | Keep the outcome pending, report the blocker and follow the gate recovery guidance |
| Eval mode, a Statement's Assessment has an `evidenceGate` | The checks hold it back. Don't add evidence. Follow [held back by the checks](eval.md#held-back-by-the-checks) |
| Eval mode, what sources are available? | Use authorised session connectors for authenticated sources. Run the web pass within the user's scope, never for a closed corpus, and through `query-check` for a guarded one |
| Eval mode, a Statement is still escalated after the targeted pass | Show its evidence, scores and dependencies. Record the person's answer as `human` evidence and read the gate again |

## Common mistakes

| Mistake | Fix |
|---|---|
| A new top-level namespace for a subject the server already covers | Call `discover` first |
| Finishing without `index_corpus` | The corpus can't be found. Phase 10 |
| Asserting the whole corpus in one pass | One batch per round |
| A graph for each topic or section | One graph for the corpus. The `source` annotation gives the section |
| Free-text predicates ("is responsible for") | Search for the term; propose a sub-property if none fits |
| `dcterms:description` holding a paragraph | Extract the facts in the paragraph as claims |
| References typed from memory | Copy from `terms get`; run `check` |
| A dated or qualified fact flattened to one triple, the date lost | Relation node with `time:Interval` or a qualifier |
| "X must do Y" asserted as "X does Y" | Normative pattern |
| Using `rdf.chthonios.org/v1` `Statement` | Always `context.chthonios.org/v1` |
| Facts written into a resource's `spec` | Statements, so they carry evidence, graph and status |
| Treating a pass from `check` as acceptance | In full review, acceptance requires a human decision. In eval, read the service's gate |
| Eval mode: writing an Assessment or a gate status by hand | Apply evidence and let the service write Assessments and gates |
| Eval mode: reapplying local candidate statuses on retry | Read back each batch and omit existing statuses from retries |
| Eval mode: applying evidence before the ledger is uploaded | Upload the ledger, then apply the evidence |
| Eval mode: one long evidence paragraph | One short claim per Evidence, each with its own basis and source |
| Re-proposing a rejected claim in a later round | Read the claim files' rejections first |
| Correcting a claim from the check's suggestion without reading the source | Read the unit and its context first ([repair.md](repair.md)) |
| Repairing past the passes `corpus_repairs` gives | Work only on `repair`. Record each entry of `gaps` in its claim file |
