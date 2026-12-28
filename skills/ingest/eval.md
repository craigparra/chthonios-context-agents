# Eval mode

Use this when `plan.yaml` records `reviewMode: eval`. Agents write **evidence**, and the site's eval service scores it and sets each Statement's gate. The ontologist answers escalations and unresolved conflicts, and their answers become `human` evidence. Use the connected chthonios service for vocabulary and all eval operations.

**Never write an Assessment or a gate status yourself.** Write evidence, and read the gates.

## Before you start

- Phase 0 checks `eval/Method/default` (`eval.chthonios.org/v1`) and the `eval` Routes `evidence-topic`, `evidence-forward` and `statement-verbs` (`iac.chthonios.org/v1`) through chthonios where visible. The metadata describes the deployment. Verify scoring by reading the gates after the first authorised evidence write.
- `GET $BASE/namespaces/eval/eval-heuristics?apiVersion=eval.chthonios.org/v1` lists the heuristics. Read each visible heuristic's `rdfs.comment` for its rule.
- Read the **corpus** and **session** resources (Phase 0): the members' `dcterms:accessRights` decide whether the web pass runs, and the session's `eval:connectedTo` services are where the authenticated pass may go (Corpus, session and access, below).
- For read-only work, draft evidence and report any existing gates you can verify. Leave new scores pending until writes are authorised.

## The ledger goes up first

Eval looks for a claim's check only when a ledger on the Chthonios server has the claim. Without one, it accepts the claim on its evidence alone, and the claim keeps that acceptance until a check fails it or goes out of date. So before you apply any evidence, in every batch and on a resumed run:

1. If they aren't on the Chthonios server yet, apply the `Corpus`, its members and their document parts, and upload each source (Phase 1). Eval finds the ledger through them.
2. Run the Phase 7 check with `--ledger` and `--made-by`. It writes the batch's new claims to `ledger/`.
3. Upload every file in `ledger/` beside its source, with `upload_document`. If an upload fails, try again before you apply evidence. If the source or its ledger can't be uploaded at all, go on, and say in the report at close that its claims are scored on evidence alone and nothing checks them. While any source or ledger of the corpus is missing, no check of the corpus can run, so the claims of its other sources stay held back too.

Repeat steps 2 and 3 whenever you add or change a claim. A partly finished ledger is fine: units not reached yet are `unexamined`.

## The loop, per batch

1. **Kinds first.** Reuse existing entities by reference and start new ones as `owl.chthonios.org/v1` `Thing` with a label. Write candidate `rdf:type` Statements for all the types the text could plausibly support. Use the heuristics' `prefers`/`over`, `eval:competesWith` and `owl:disjointWith` to find the alternatives. Include the evidence annotation and claim as in Phase 6. Run `check`, then apply new candidates with their initial `context:candidate` statuses. Preserve existing statuses and read them back on resume.
2. **Look up existing evidence first** (Reusing evidence, below), and draft links for what applies. Then **draft new evidence for types**: run the passes below for each type Statement, as short separate steps, each producing a few small pieces of evidence. Before linking evidence, run the source check in [reviewer.md](reviewer.md). Validate findings and correct claims or links. Add only genuinely new evidence or refutations, preserving original source keys. Reviewer agreement adds no evidence. Recheck and apply authorised corrections, [upload the ledger](#the-ledger-goes-up-first), then apply the Evidence resources and finally their links.
3. **Read the gates** after applying evidence (queries below). Where the Assessment has an `evidenceGate`, the checks hold the Statement back: leave it pending until the check in step 6, add no evidence, and ask nobody about it. For any other `eval:insufficient` or `eval:escalated`, run **one** targeted follow-up pass. Look for counterevidence about the competing claims or for a missing source. Check any new or changed claims, evidence or links in the same way before applying updates. Reread the gates after updates. Do not restart the follow-up pass. Bring remaining escalations and unresolved conflicts to the ontologist (below), and record insufficient evidence as pending. A missing gate needs scoring verification or recovery.
4. **Relations.** Choose predicates against settled types (Phase 5). Where types compete, require one verified `eval:auto-accepted` type and a resolved conflict before relying on a type. The losing types stay `eval:insufficient`: don't reject or delete them, or write more evidence for them. Defer any dependent relation while the type remains unresolved. Apply checked new relation candidates with their initial statuses, then repeat steps 2 and 3 for them. In a corpus with a ledger they stay `eval:insufficient` until a check passes their claims. Types don't wait.
5. **Escalations** go to the ontologist as they come up in either batch. Their answers become `human` evidence. Read the gate after the service rescores.
6. **Request the check** once, in Phase 10, when the last batch's ledger is uploaded and its evidence is applied ([Request a check](#request-a-check)), even if nothing is held back.
7. **Close** (Phase 10) with coverage by observed gate, unresolved work and the competency queries.

## Evidence passes

Each pass is a short, focused step that gathers **distinct** evidence. Don't restate one fact several times: evidence from one source counts once.

| Pass | Basis | Looks for |
|---|---|---|
| Corpus | `corpus-verbatim` (a quote states it), `corpus-inferred` (passages imply it) | Every passage about the subject. "Alice is listed in the directory with an email." "Alice chaired the March meeting." |
| Heuristics | `heuristic-basis`, with `eval.cites` | Each heuristic whose rule applies. Say why in the comment |
| Model | `model` | What you know about the world that bears on it, without a source. Weakest basis, and all model evidence counts as one source |
| Authenticated | `authenticated` | The organisation's own record of it, through the session's connectors (Jira, Confluence, SharePoint, GitLab): the ticket, page or issue that states or contradicts it. Quote it in `eval.quote` and put the item's URL or key in `dcterms:source` and `eval.sourceKey` |
| Web (unless the corpus is closed) | `web` | A quoted page about **this** referent. A page about someone else with the same name says nothing about this entity |
| Refutation | any basis, as `eval:refutes` | Evidence **against** the Statement, and against weak evidence for it ("the name alone doesn't show a person"). Always run this pass |

The reasoning goes from small observations to the type, and lets them compete:

```
alice-ev-1  corpus-verbatim  "Alice is listed in the staff directory with an email and phone"   supports alice rdf:type vcard:Individual
alice-ev-2  corpus-inferred  "The listed email and phone likely reach Alice alone"              supports alice rdf:type vcard:Individual
alice-ev-3  corpus-verbatim  "Alice chaired the March meeting and approved the budget"          supports alice rdf:type foaf:Person
alice-ev-4  heuristic-basis  "Alice acts and decides in the minutes" (actor-person)             supports alice rdf:type foaf:Person
alice-ev-5  corpus-verbatim  "The email and phone listed for Alice are shared team contacts"    refutes  alice-ev-2
```

## Corpus, session and access

Phase 0 records the corpus and session as resources in the corpus namespace. `plan.yaml` holds the review mode.

- **The corpus** is an `eval.chthonios.org/v1` `Corpus`, its members `dcterms.hasPart`. Each member has `eval.genre` (a concept in `eval:GenreScheme`: `agent-transcript`, `meeting-notes`, `email-thread`, `chat`, `ticket`, `wiki-page`, `document`, `commit`, `feature-file`, `test-code`, `test-report`, `web-page`) and `dcterms.accessRights` (`eval:open`, `eval:guarded` or `eval:closed`). When members are added, the corpus gets a new version (`dcterms.isVersionOf`, `prov.wasRevisionOf`).
- **The session** is an `eval.chthonios.org/v1` `Session`, `prov.wasAssociatedWith` its driver: the ontologist, or the `sdlc` `Persona` a pipeline acts as (with `prov.actedOnBehalfOf` the person). It is `eval.connectedTo` one `dcat` `DataService` (with `dcat.endpointURL`) for each authenticated source available through an MCP server or plugin in this session.

**Access is `open` by default.** Suggest `guarded` for ordinary company documents when you agree the scope: it allows web searches for public terms only. A member is `guarded` or `closed` only when the ontologist says so (`closed` under an NDA, for example). Don't classify access from markings such as "internal" or "confidential". The corpus takes the most restrictive access of its members. On a closed corpus, the web pass doesn't run, and no query is sent, not even a public name.

**The authenticated pass** runs through the session's connectors, whatever the corpus's access: they don't disclose anything to anyone new. When evidence is needed from a source that isn't connected (a Confluence page that a ticket links to), ask the ontologist to connect it. Never fall back to the web for it. Each piece of `authenticated` evidence has `prov.wasGeneratedBy` the session.

## Web evidence

The web pass runs by default, on an open or guarded corpus.

On either:
- **Quote the page itself.** Fetch it and copy the passage word for word into `eval.quote`. A search engine's summary isn't the page.
- **One source per page:** `sourceKey` is the page's URL.
- **On an open corpus, query with names and short claims** ("Hunter S. Thompson Hell's Angels 1967"), not passages of the corpus.
- **Link each page to what it bears on:** the Statement, or the evidence it confirms or refutes (a chain). Method 1.2.0 counts a page as its own source either way.

On a guarded corpus, search only for public standards, products, technologies, laws and general concepts. Never use a quotation, an internal name, a person, an amount, or a combination that links a party to an activity. Check **every** query first, and send it only if the command exits with 0:

```sh
chth-ctx query-check --source source/report.md --entities entities.yaml --log queries.jsonl "ISO 27001 supplier access control"
```

- Pass every source and the current entity list. The command logs each query, including those it refuses. Keep the log in the workspace.
- It refuses any listed name, even a public one. `--allow "ISO 27001"` clears a name, only when a person cleared it at the start. Record the cleared names in `plan.yaml`, and never clear one yourself.
- It can't recognise a paraphrase that reveals something. If a query could, don't send it.
- If the command is missing or fails, don't search.

## Reusing evidence

Before writing evidence for a Statement, ask the service what already exists:

```sh
curl -s -X POST -H 'Content-Type: application/json' -d '{}' "$BASE/namespaces/<ns>/Statement/<statement>/similar?apiVersion=context.chthonios.org/v1"
```

(or the MCP tool `similar_evidence`). Never call the eval service directly. Without eval, it fails with a 500 naming `direct://eval-statement-verbs`.

It finds candidates by fixed rules and leaves the decision to you. Evidence already linked to the Statement isn't offered.

| `via` | Found by | Reuse it by |
|---|---|---|
| `same-claim` | Another Statement with the same subject, predicate and object, in another graph or namespace | Linking the existing Evidence directly: a link Statement in your namespace and graph whose subject is that Evidence, in its own namespace |
| `same-entity` | The same predicate and object about a subject linked by `owl:sameAs` or `skos:exactMatch` | Linking it directly, as for `same-claim`, once you're sure the identity holds. Check the sameAs Statement's own assessment |
| `pattern` | The same predicate and object about another subject whose Statement is `auto-accepted`; its supporting corpus, heuristic and human evidence | Analogy, never a direct link. Only if the same reasoning applies, write a new Evidence (`corpus-inferred`, `strength` = `suggestedStrength`, comment "By analogy with <statement>: ...", the original's `sourceKey`). Propose a recurring pattern as a heuristic |

Before linking a candidate, read its `comment` and `basis`: does it bear on **this** subject?

## Writing evidence

- **One claim per Evidence**, in `rdfs.comment`, as one short sentence.
- **`eval.quote`**: the shortest verbatim passage, for corpus and web evidence. Word for word.
- **`eval.sourceKey`**: the independent source, stable across passes: the document part (`minutes-2026-03`, `s3`), the URL, `review-<n>` for a person's answers. One source counts once.
- **`eval.strength`**, from 0 to 1: 1 when it bears directly on the Statement, about 0.5 when indirectly, about 0.2 when tangentially. Default 1.
- **Names**: `<entity or claim>-ev-<n>` for evidence, `<evidence>-supports-<statement>` or `<evidence>-refutes-<target>` for links. When that passes 128 characters, end it with a number in place of the target (`s02-c01-ev-1-supports-1`): the next one that no link in the namespace has. Links go in the target's namespace and graph. They need no evidence annotation or status.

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
  context:   { namespace: acme, apiVersion: prov.chthonios.org/v1, kind: Entity, name: g-acme }
```

The server rejects a link whose subject isn't an Evidence, or whose object isn't a Statement or Evidence. The bases are `corpus-verbatim`, `corpus-inferred`, `heuristic-basis`, `model`, `web`, `authenticated` and `human`. A complete example is `eval/examples/alice.yaml` and `alice-human.yaml`.

## Escalations

After the targeted pass, show the ontologist the remaining `eval:escalated` Statements and unresolved competing-type conflicts for the batch. Include a row number, the Statement in CURIE form, score, margin, competitors' scores, evidence for and against, and dependent claims. The ontologist can respond with `yes 1-4`, `no 5: <reason>` or `prefer 6: <class>`.

Record only actual human answers as **`human` evidence**, with `sourceKey: review-<n>`. A `yes` supports, a `no` refutes, and a `prefer` supports the preferred type and refutes its competitors. Write the answers verbatim in `review.md`. Apply the evidence and links, then read the resulting gate. Keep the outcome pending if it cannot be verified.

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

## Reading and recovering gates

After an authorised write, read the Assessment and status for the affected Statement. Eval scores about 1.5 to 2 Statements a second at first, so 1,000 take about 10 minutes. It has finished when every Statement with evidence has an Assessment made after your write: the `count` of the assessments query reaches their number, and after a rescore each time is new. While either still moves, scoring isn't stalled. Use `spec.prov.generatedAtTime.value` on the Assessment, where visible, to verify that it was produced after the evidence update. A refreshed assessment can return the same gate, including `eval:insufficient`. Keep the outcome pending until you can verify a fresh gate. A timeout establishes no decision.

Apply `context:candidate` statuses only for new Statements. A full reapply of workspace files can overwrite service-set gates with their local candidate statuses. For retries and ordinary updates, send only missing or intended changes and omit existing status documents.

After an intended reapply that reset gates, or when readable results show a gate is missing or still reflects an earlier assessment, verify that the current Evidence resources and links persisted. If writes are authorised for the namespace, run the MCP `rescore` tool with `namespace`, or the `rescore` verb on any Statement in that namespace:

```sh
curl -s -X POST -H 'Content-Type: application/json' -d '{}' "$BASE/namespaces/<ns>/Statement/<statement>/rescore?apiVersion=context.chthonios.org/v1"
```

This rescores the entire namespace from stored evidence. Verify the affected Assessments and gates again. A denied read leaves scoring unverified. Offer full ontologist review or a pause if the outcome remains unverified or scoring stalls. Keep the recorded mode until the user chooses to change it.

## Held back by the checks

An `insufficient` Statement has one of two causes. Read its Assessment:

- **No `evidenceGate`:** it lacks evidence, or another Statement of its claim does. Follow step 3 of the loop.
- **An `evidenceGate`:** the checks hold it back. `evidenceGate` is the gate its evidence alone would give. More evidence never clears this, and nor does a person's answer as `human` evidence. Until its check passes, an uncertain claim is `insufficient` and never `escalated`.

The reason is in the Assessment's `rdfs:comment`, after `Held back by the checks: `. There can be several, joined by "and". Deal with each:

| Reason | Do |
|---|---|
| `claim <id> has not been checked`, or `unit <id> has not been checked` | Request a check, unless `corpus_work` lists the item as `over 32 KB`: then [a person decides](#request-a-check) |
| `... was found <answer>`, such as `overstated`, `incomplete` or `unsure` | Repair it: [repair.md](repair.md) |
| `... has changed since its check` | Request a check, unless `corpus_work` lists the item as `over 32 KB`: then [a person decides](#request-a-check). If the change was a mistake, put it right first |
| `unit <id> is a gap`, or `skipped` or `unexamined` | If the unit's entry in the claim file is wrong or unfinished, correct it, run the Phase 7 check, upload the ledger and request a check. Otherwise leave the claim held back, and report it |
| `the checks couldn't be read` | See that each source and its ledger are on the Chthonios server, and upload what is missing. Then `rescore`. If the reason stays, `rescore` again later, and report it if it still stays |
| `its check can't be found` | Eval can't find the claim in a usable ledger. See that the namespace has one current `Corpus`, that the document part in the Statement's `source` annotation exists, and that the source's ledger is on the Chthonios server and lists the claim. Put right what is missing, `rescore`, and request a check. If you can't, a person has to accept the claim |

## Request a check

First make sure that the ledger is uploaded and the evidence is applied. Then call `corpus_work`. Whether or not it lists `items`, deal with its `unchecked` first:

- **`unknown claim`:** no ledger lists the claim. If a gap names its Statement as kept, or a person set its status and its passage has changed or gone, an update of the source left it for that status: change nothing, and tell the user. If an update stopped part way, the user gives the same file again. Otherwise correct its claim file, run the Phase 7 check, upload the ledger and call `corpus_work` again.
- **Anything else**, such as `over 32 KB`: no check can judge it, so request none for it. Ask the user to read the passage beside its claims, and accept or reject the Statements.

Then go by the rest of what it gives:

- **It gives an error**, such as `no ledger for <source>`. No check of the corpus can run. Put right what it names. If you can't, don't request a check: report the error, and treat the claims held back as when the task isn't listed, below.
- **It lists no `items`.** There is nothing to request.
- **It lists `items`.** Call `open_work`. If its `open` has a `check-corpus` for this corpus, wait for that one and don't request another. When it finishes, call `corpus_work` again. Otherwise look for `check-corpus` in `tasks`.

What to do about the task:

- **It is listed.** Tell the user that a check can incur a model charge, and get their go-ahead. Call `request_task` for `check-corpus` once, with the corpus's `Corpus` (`eval.chthonios.org/v1`) as the ref and the user's words as `note`. One request covers the whole corpus, and judges only what has no current verdict. Read the result with `open_work`. If it is still running, say so and leave the claims pending.
- **It isn't listed, or the user declines.** Say so, and that the claims held back stay `insufficient` until a check passes them or a person accepts them. Show them as in [Escalations](#escalations). For each claim that the person explicitly accepts, call `set_status` with `context:accepted` on its Statements, and write their answer in `review.md`. Eval never changes a status that a person set.

When the check finishes, eval rescores the namespace, at the rate that [Reading and recovering gates](#reading-and-recovering-gates) gives. Then read the gates again. A claim that passed now has the gate its evidence gives. If that is `escalated`, follow steps 3 and 5 of the loop. If the check found faults or unsure items, follow [repair.md](repair.md). If a claim still `has not been checked`, `corpus_summary` says why. Go by [its reason](repair.md#2-read-what-to-repair).

An older eval service never writes an `evidenceGate`, and a check doesn't change its gates.
