# Eval mode: evidence instead of review rounds

Use this when the ontologist chose eval mode in Phase 0. Agents write **evidence**. The site's eval service (`services/eval/README.md`) scores it deterministically and sets each Statement's gate. The ontologist answers only `escalated` Statements, and those answers become evidence too. The vocabulary is described in `eval/index.md`.

**Never write an Assessment or a gate status yourself.** Write evidence, and read the gates.

## Before you start

- `GET $BASE/namespaces/eval/Method/default?apiVersion=eval.chthonios.org/v1` returns the method, so the service is running.
- `GET $BASE/namespaces/eval/eval-heuristics?apiVersion=eval.chthonios.org/v1` lists the heuristics. Read each one's `rdfs.comment`: it is the rule to apply.
- Read the **corpus** and **session** resources (Phase 0): the members' `dcterms:accessRights` decide whether the web pass runs, and the session's `eval:connectedTo` services are where the authenticated pass may go (Corpus, session and access, below).

## The loop, per named graph

1. **Kinds first.** Create every entity as `owl.chthonios.org/v1` `Thing`, with only a label. For each entity, write a candidate `rdf:type` Statement for **every** type the text could plausibly support, not just your favourite. Use the heuristics' `prefers`/`over`, `eval:competesWith` and `owl:disjointWith` to find the alternatives. Each Statement has its `-status` Statement (`context:candidate`), evidence annotation and claim, as in Phase 6. Run `check`, then apply.
2. **Look up existing evidence first** (Reusing evidence, below), and link what applies. Then **write new evidence for types**: run the passes below for each type Statement, as short separate steps, each producing a few small pieces of evidence. Apply the Evidence resources first, then their links.
3. **Read the gates** a few seconds later (queries below). For `insufficient` or `escalated`, run **one** more targeted pass: refute the competitors, look for the missing source. If a Statement is still `escalated` after two passes, it goes to the ontologist.
4. **Relations.** Once each entity has one `auto-accepted` type, choose predicates against the settled types (Phase 5). Write the relation Statements as candidates, then repeat steps 2 and 3 for them.
5. **Escalations** go to the ontologist (below). Their answers are `human` evidence, and the service rescores.
6. **Close** (Phase 10): report coverage by gate, and the competency queries.

## Evidence passes

Each pass is a short, focused step that gathers **distinct** evidence. Don't restate one fact several times: evidence from one source counts once.

| Pass | Basis | Looks for |
|---|---|---|
| Corpus | `corpus-verbatim` (a quote states it), `corpus-inferred` (passages imply it) | Every passage about the subject. "Alice is listed in the directory with an email." "Alice chaired the March meeting." |
| Heuristics | `heuristic-basis`, with `eval.cites` | Each heuristic whose rule applies. Say why in the comment |
| Model | `model` | What you know about the world that bears on it, without a source. Weakest basis, and all model evidence counts as one source |
| Authenticated | `authenticated` | The organisation's own record of it, through the session's connectors (Jira, Confluence, SharePoint, GitLab): the ticket, page or issue that states or contradicts it. Quote it in `eval.quote` and put the item's URL or key in `dcterms:source` and `eval.sourceKey` |
| Web (unless the corpus is closed) | `web` | A quoted page about **this** referent. A page about the name (Alice in Wonderland) is evidence about the name: use it only to refute evidence that rests on the name |
| Refutation | any basis, as `eval:refutes` | Evidence **against** the Statement, and against weak evidence for it ("the name alone doesn't show a person"). Always run this pass |

The reasoning goes from small observations to the type, and lets them compete:

```
alice-ev-1  corpus-verbatim  "Alice is listed in the staff directory with an email and phone"   supports alice rdf:type vcard:Individual
alice-ev-2  heuristic-basis  "Alice appears only as a directory entry" (contact-only-person)    supports alice rdf:type vcard:Individual
alice-ev-3  corpus-verbatim  "Alice chaired the March meeting and approved the budget"          supports alice rdf:type foaf:Person
alice-ev-4  heuristic-basis  "Alice acts and decides in the minutes" (actor-person)             supports alice rdf:type foaf:Person
alice-ev-5  model            "Alice is a common given name for people"                          supports alice rdf:type foaf:Person
alice-ev-6  web              "Alice is also a fictional character"           strength 0.3      refutes  alice-ev-5
```

## Corpus, session and access

The corpus and the session are resources in the corpus namespace, recorded in Phase 0, not fields of `plan.yaml`:

- **The corpus** is an `eval.chthonios.org/v1` `Corpus`, its members `dcterms.hasPart`. Each member has `eval.genre` (a concept in `eval:GenreScheme`: `agent-transcript`, `meeting-notes`, `email-thread`, `chat`, `ticket`, `wiki-page`, `document`, `commit`, `feature-file`, `test-code`, `test-report`, `web-page`) and `dcterms.accessRights` (`eval:open` or `eval:closed`). When members are added, the corpus gets a new version (`dcterms.isVersionOf`, `prov.wasRevisionOf`).
- **The session** is an `eval.chthonios.org/v1` `Session`, `prov.wasAssociatedWith` its driver: the ontologist, or the `sdlc` `Persona` a pipeline acts as (with `prov.actedOnBehalfOf` the person). It is `eval.connectedTo` one `dcat` `DataService` (with `dcat.endpointURL`) for each authenticated source available through an MCP server or plugin in this session.

**Access is `open` by default.** A member is `closed` only when the ontologist says so (an NDA, for example). Don't classify access from markings such as "internal" or "confidential". The corpus is closed when any member is. On a closed corpus, the web pass doesn't run, and no query is sent, not even a public name.

**The authenticated pass** runs through the session's connectors, whatever the corpus's access: they don't disclose anything to anyone new. When evidence is needed from a source that isn't connected (a Confluence page that a ticket links to), ask the ontologist to connect it. Never fall back to the web for it. Each piece of `authenticated` evidence has `prov.wasGeneratedBy` the session.

## Web evidence

The web pass runs by default, on an open corpus.

On an open corpus:
- **Quote the page itself.** Fetch it and copy the passage word for word into `eval.quote`. A search engine's summary isn't the page.
- **One source per page:** `sourceKey` is the page's URL.
- **Query with names and short claims** ("Hunter S. Thompson Hell's Angels 1967"), not passages of the corpus.
- **Link each page to what it bears on:** the Statement, or the evidence it confirms or refutes (a chain). Method 1.2.0 counts a page as its own source either way.

## Reusing evidence

Before writing evidence for a Statement, ask the service what already exists:

```sh
curl -s -X POST -H 'Content-Type: application/json' -d '{}' "$BASE/namespaces/<ns>/Statement/<statement>/similar?apiVersion=context.chthonios.org/v1"
```

(or the MCP tool `similar_evidence`). It's the Statement kind's `similar` verb, which chthonios passes to the site's eval service: never call the eval service directly. On a server without the eval deployment, it fails with a 500 naming `direct://eval-statement-verbs`.

It finds candidates by fixed rules and leaves the decision to you. Evidence already linked to the Statement isn't offered.

| `via` | Found by | Reuse it by |
|---|---|---|
| `same-claim` | Another Statement with the same subject, predicate and object, in another graph or namespace | Linking the existing Evidence directly: a link Statement in your namespace and graph whose subject is that Evidence, in its own namespace |
| `same-entity` | The same predicate and object about a subject linked by `owl:sameAs` or `skos:exactMatch` | Linking it directly, as for `same-claim`, once you're sure the identity holds. Check the sameAs Statement's own assessment |
| `pattern` | The same predicate and object about another subject whose Statement is `auto-accepted`; its supporting corpus, heuristic and human evidence | Analogy, never a direct link. Write a new Evidence (`corpus-inferred`, `strength` = `suggestedStrength`, comment "By analogy with <statement>: ...", the original's `sourceKey`) only if the same reasoning really applies. When one pattern keeps recurring, propose it as a heuristic instead |

Read each candidate's `comment` and `basis` before linking it: does it bear on **this** subject? Reused evidence keeps its source, so it never counts twice.

## Writing evidence

- **One claim per Evidence**, in `rdfs.comment`, as one short sentence.
- **`eval.quote`**: the shortest verbatim passage, for corpus and web evidence. It must be word for word.
- **`eval.sourceKey`**: the independent source, stable across passes: the document part (`minutes-2026-03`, `s3`), the URL, `review-<n>` for a person's answers. Two pieces of evidence with one source count once.
- **`eval.strength`**, from 0 to 1: 1 when it bears directly on the Statement, about 0.5 when indirectly, about 0.2 when tangentially. Leave it out for 1.
- **Names**: `<entity or claim>-ev-<n>` for evidence, `<evidence>-supports-<statement>` or `<evidence>-refutes-<target>` for links. Links go in the target's namespace and graph. They need no evidence annotation and no status (`check` knows this).

```yaml
apiVersion: eval.chthonios.org/v1
kind: Evidence
metadata: { name: alice-ev-3, namespace: acme }
spec:
  rdfs:
    comment: { value: Alice chaired the March meeting and approved the budget, language: en }
  eval:
    basedOn: { namespace: eval, apiVersion: eval.chthonios.org/v1, kind: Basis, name: corpus-verbatim }
    quote: Alice Example chaired the meeting and approved the 2026 budget
    sourceKey: minutes-2026-03
    # strength: 0.5
    # cites: { namespace: eval, apiVersion: eval.chthonios.org/v1, kind: Heuristic, name: actor-person }
---
apiVersion: context.chthonios.org/v1
kind: Statement
metadata: { name: alice-ev-3-supports-alice-rdf-type-foaf-Person, namespace: acme }
spec:
  subject:   { namespace: acme, apiVersion: eval.chthonios.org/v1, kind: Evidence, name: alice-ev-3 }
  predicate: { namespace: eval, apiVersion: owl.chthonios.org/v1, kind: ObjectProperty, name: supports }
  object:    { namespace: acme, apiVersion: context.chthonios.org/v1, kind: Statement, name: alice-rdf-type-foaf-Person }
  context:   { namespace: acme, apiVersion: prov.chthonios.org/v1, kind: Entity, name: g-people }
```

The server rejects a link whose subject isn't an Evidence, or whose object isn't a Statement or Evidence. The bases are `corpus-verbatim`, `corpus-inferred`, `heuristic-basis`, `model`, `web`, `authenticated` and `human`. A complete example is `eval/examples/alice.yaml` and `alice-human.yaml`.

## Escalations

Show the ontologist the `escalated` Statements of a graph in one message, as a table: `#`, the Statement in CURIE form, score, margin, each competitor's score, the evidence for and against (shortened), and what depends on it. Ask: `yes 1-4`, `no 5: <reason>`, `prefer 6: <class>`.

Record each answer as **`human` evidence**, with `sourceKey: review-<n>`: a `yes` supports, a `no` refutes, and a `prefer` supports the preferred type and refutes its competitors. Never set a status. The service rescores, and a human answer usually settles the gate. Write the answers verbatim in `review.md`, as before.

**Turn reasons into heuristics.** When an answer gives a general reason ("she only appears in the staff directory"), propose an `eval.chthonios.org/v1` `Heuristic`: `rdfs.label`, `rdfs.comment` (the rule), `appliesTo`, `prefers`, `over`, `unless`, `priority`, `weight`, `heuristicMode`. Name it in the corpus namespace or in the organisation's. Show it to the ontologist once, and apply it only if they accept. Later rounds cite it, so the same question isn't asked twice.

## Queries

```text
# Assessments by gate, or by score (repeat w= to combine)
$BASE/namespaces/<ns>/eval-assessments?apiVersion=eval.chthonios.org/v1&w=gate = skos.chthonios.org/v1/eval/Concept/escalated
$BASE/namespaces/<ns>/eval-assessments?apiVersion=eval.chthonios.org/v1&w=score > 0.85
# One Statement's assessment
$BASE/namespaces/<ns>/eval-assessments/<statement>-assessment?apiVersion=eval.chthonios.org/v1
# The evidence about a Statement (links whose object is it)
$BASE/namespaces/<ns>/statements?apiVersion=context.chthonios.org/v1&w=object = context.chthonios.org/v1/<ns>/Statement/<statement>
# Statements by gate, through their status Statements
$BASE/namespaces/<ns>/statements?apiVersion=context.chthonios.org/v1&w=predicate = owl.chthonios.org/v1/context/ObjectProperty/status&w=object = skos.chthonios.org/v1/eval/Concept/auto-accepted
```

**Re-applying the corpus files resets the gates.** The files' `-status` Statements say `context:candidate`, and applying them overwrites the gates the service set. After re-applying a corpus, rescore it: the MCP tool `rescore` (`namespace`), or the `rescore` verb on any Statement in the namespace, `curl -s -X POST -H 'Content-Type: application/json' -d '{}' "$BASE/namespaces/<ns>/Statement/<statement>/rescore?apiVersion=context.chthonios.org/v1"`.

If gates don't appear within a minute, the event path is down. The `rescore` verb rescores the namespace from what's stored.
