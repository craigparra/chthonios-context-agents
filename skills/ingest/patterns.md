# Modelling patterns for corpus claims

Each claim's `shape` and `modality` (Phase 3) pick one pattern below.

The triples below are written as `subject  predicate  object` in CURIE form. Each is one context Statement with its graph, evidence and status Statement. Get every reference with `terms get`.

## Contents

| Shape | Use when the text... | Pattern |
|---|---|---|
| `attribute` | gives a value of something (a name, date, number, code) | Typed or language-tagged literal |
| `relation` | links two things, and nothing else qualifies the link | One Statement between two references |
| `type` | says what kind of thing something is | Kind, plus `rdf:type` for a corpus class |
| `topic` | says what something is about, or classifies it under a category | `dcterms:subject` to a `skos:Concept` |
| `part-whole` | says something is part of, contains or consists of something | `dcterms:hasPart`/`isPartOf`, or the domain's own part relation |
| `sequence` | gives an order (steps, ranking, route) | RDF list, or ordered nodes |
| `qualified-relation` | links two things and also says how, when, how much, in what role | Relation node (n-ary, one distinguished participant) |
| `time-indexed-role` | says someone held a role or membership for a period | `org:Membership` or `org:Post` with a `time:Interval` |
| `event` | describes something that happened, with several participants | `prov:Activity` with participants and times |
| `quantity` | gives an amount with a unit | Value node with `rdf:value` and a unit |
| `normative`, `attributed`, `hypothetical` | gives a rule, advice, an opinion, someone's words, or what would, may or will be | [Rules and views](#rules-and-views) |
| `negated` | denies something | An `owl:NegativePropertyAssertion` |
| `definition` | defines a term | `skos:definition` / `rdfs:comment` on the term |
| `identity` | says two names refer to the same thing | One entity; `owl:sameAs` only across namespaces |
| `meta` | gives the source, confidence or date of another fact | A Statement whose subject is that Statement |

## Identifier patterns

- **Natural keys** first: a standard number, registration, code or RFC number (`rfc-9110`, `iso-27001`). Else a **URL slug** of the name (`acme-ltd`), never of a sentence.
- **Patterned names** for relation nodes, so the same fact always gets the same name: `membership-<member>-<organization>-<role>`, `activity-<verb>-<object>-<date>`.
- **Shared keys**: when the Chthonios server already holds the thing, reference it. 
- **Label Everything**: every resource you create carries an `rdfs.label` in its spec, in the source's own words where it has them (Phase 4).

## attribute: typed and language-tagged literals

```text
acme:acme-ltd       foaf:name          "Acme Ltd"
acme:annual-review  dcterms:issued     {value: 2026-03-31, datatype: xsd:date}
acme:acme-ltd       dcterms:description {value: "A widget maker", language: en}
```

- **Typed Literal**: dates, numbers and booleans carry an `xsd:` datatype, never a bare string.
- **Multi-lingual Literal**: prose carries a language tag.
- **Link Not Label**: if the value names a thing that has identity of its own (a person, organisation, place, standard), it's a reference to that thing's resource, not its name as a string. `acme:report dcterms:creator acme:alice-example`, not `"Alice Example"`.
- A literal is a value, not a statement. A sentence-length object means a claim wasn't split.

## relation: one Statement between two references

```text
acme:alice-example  org:headOf  acme:acme-ltd
```

Use only when the text links exactly two things and says nothing more about the link. Check the domain and range against both kinds (`terms get`). If the text adds a date, role, amount, manner or location, it's `qualified-relation`.

## type: what kind of thing

The resource's kind is its main type (`foaf.chthonios.org/v1 Person`). When the text states a further type, or a corpus class (`acme:Board`), it's an `rdf:type` Statement, with evidence and status like any other: the resource uses the nearest generated kind (`org:OrganizationalUnit`), and `acme:acme-board rdf:type acme:Board` is the Statement. Use `rdf:type` only for genuine class membership. "Acme is a widget company" may be a type (`acme:WidgetCompany`), or a topic (`acme:acme-ltd dcterms:subject acme:widgets`). Ask in review when it's unclear.

## topic: classification and aboutness

```text
acme:annual-review  dcterms:subject  acme:widget-manufacturing      # a skos:Concept in the corpus namespace
acme:widget-manufacturing  skos:broader  acme:manufacturing
```

A thing is classified under a concept, not made an instance of it. Concepts are `skos.chthonios.org/v1 Concept` resources, gathered in a `ConceptScheme` for the corpus. Reuse a loaded scheme's concept when one fits (`dcmitype`, `bcp14`).

For architecture descriptions, analyst workshops and project records, search the reference schemes by label or acronym, then use `terms get` to confirm the namespace and kind. Keep a framework concept as the topic of a passage and create a separate resource for the particular architecture, requirement or project item. For example:

```text
acme:future-state-section  dcterms:subject  togaf:target-architecture
acme:cutover-needs         dcterms:subject  babok:transition-requirement
acme:cutover-plan          dcterms:subject  pmbok:milestone
```

Use the claim's context when choosing between identically labelled concepts such as “stakeholder”. A reference to a planned cutover supports a milestone. A dated account of the completed cutover can support a separate activity. For delivery practices, distinguish `sdlc:continuous-delivery` (ready to release) from `sdlc:continuous-deployment` (automatic release to production). A claim about a team's regular practice needs evidence of that practice.

## part-whole

```text
acme:acme-ltd       org:hasSubOrganization  acme:acme-board
acme:annual-review  dcterms:hasPart         acme:annual-review-s02
```

Prefer the domain's own part relation (`org:hasSubOrganization`, `org:hasSite`, `dcat:dataset`) over the general `dcterms:hasPart`. State one direction only, unless the ontologist wants both.

## sequence

When order is the point (steps of a procedure, a ranking), the object is an embedded RDF list:

```yaml
spec:
  subject:   { namespace: acme, apiVersion: prov.chthonios.org/v1, kind: Plan, name: onboarding }
  predicate: { namespace: acme, apiVersion: owl.chthonios.org/v1, kind: ObjectProperty, name: hasSteps }
  object:    { '@list': [ acme:step-sign-contract, acme:step-issue-laptop, acme:step-induction ] }
```

When each step has its own facts, make each step a resource and link them with an **ordering relation** (`dcat:next`/`dcat:prev`, or a corpus property under one of them) instead.

## qualified-relation: the relation node (n-ary)

When a link has its own facts, it becomes a resource, and each argument is a Statement from that node:

```text
"Diagnosis of Alice: hypertension, probability high"
acme:diagnosis-alice-hypertension   rdf:type             acme:Diagnosis
acme:diagnosis-alice-hypertension   acme:patient         acme:alice-example
acme:diagnosis-alice-hypertension   acme:condition       acme:hypertension
acme:diagnosis-alice-hypertension   acme:probability     acme:probability-high
```

- First look for a loaded class that already is the relation: `org:Membership`, `org:Post`, `prov:Association`, `prov:Attribution`, `prov:Usage`, `prov:Generation`, `prov:Derivation`, `vcard` structured values. PROV's `qualified...` properties are this pattern.
- Otherwise propose a corpus class for the relation, a subclass of the nearest loaded class (`prov:Influence`, `prov:Entity`, or `rdfs:Resource` as a last resort), with one property per argument.
- The node's name comes from its participants (Patterned names), so it's stable.
- **Shortcut triple** (`alice org:memberOf acme`) next to the node: only if the ontologist wants it, as a second Statement with the same evidence.
- All the node's Statements share the claim id and evidence. Show them as one row in review.

## time-indexed-role

Facts true for a period aren't binary: the time qualifies the relation, not either thing.

```text
"Alice Example has chaired the Acme board since March 2019."
acme:membership-alice-example-acme-board-chair  org:member        acme:alice-example
acme:membership-alice-example-acme-board-chair  org:organization  acme:acme-board
acme:membership-alice-example-acme-board-chair  org:role          acme:chair
acme:membership-alice-example-acme-board-chair  org:memberDuring  acme:from-2019-03
acme:from-2019-03                               time:hasBeginning acme:2019-03
acme:2019-03                                    time:inXSDgYearMonth {value: '2019-03', datatype: xsd:gYearMonth}
```

The resources (validated against the kind schemas):

```yaml
apiVersion: org.chthonios.org/v1
kind: Membership
metadata: { name: membership-alice-example-acme-board-chair, namespace: acme }
spec: { rdfs: { label: { value: "Alice Example, chair of the Acme board", language: en } } }
---
apiVersion: org.chthonios.org/v1
kind: Role
metadata: { name: chair, namespace: acme }
spec: { rdfs: { label: { value: Chair, language: en } } }
---
apiVersion: time.chthonios.org/v1
kind: Interval
metadata: { name: from-2019-03, namespace: acme }
spec: { rdfs: { label: { value: since March 2019, language: en } } }
---
apiVersion: time.chthonios.org/v1
kind: Instant
metadata: { name: '2019-03', namespace: acme }
spec: { rdfs: { label: { value: March 2019, language: en } } }
```

- Use `time:inXSDDate`, `inXSDgYearMonth` or `inXSDgYear` for the precision the text gives. Never invent a day.
- An open-ended period ("since") has a beginning and no end. Don't add an end.
- `org:Post` is for a position that exists independently of who holds it (`acme:post-chair` `org:postIn` the board, `alice org:holds acme:post-chair`).

## event: something that happened

The event is a resource of kind `prov:Activity`, one claim, with one Statement per participant and qualifier:

```text
"In June 2025 Acme acquired Beta Ltd from Gamma Holdings for £4m."
acme:acquisition-beta-ltd-2025-06  rdf:type      acme:Acquisition      # corpus class, subClassOf prov:Activity
acme:acquisition-beta-ltd-2025-06  acme:buyer    acme:acme-ltd         # corpus property, domain acme:Acquisition, range foaf:Agent
acme:acquisition-beta-ltd-2025-06  acme:seller   acme:gamma-holdings   # likewise
acme:acquisition-beta-ltd-2025-06  acme:acquired acme:beta-ltd
acme:acquisition-beta-ltd-2025-06  acme:price    acme:price-4m-gbp     # quantity pattern
acme:acquisition-beta-ltd-2025-06  dcterms:date  {value: '2025-06', datatype: xsd:gYearMonth}
```

- **PROV's participant properties need PROV classes.** `prov:wasAssociatedWith` has range `prov:Agent` and `prov:used` has range `prov:Entity`. FOAF and ORG agents (`foaf:Person`, `org:FormalOrganization`) aren't `prov:Agent`s in the loaded vocabularies, so the checker rejects them, correctly. Use corpus role properties whose range is `foaf:Agent` (as above), and don't make them `subPropertyOf` a PROV property whose range they break. Use `prov:wasAssociatedWith` only for participants that are `prov:Agent` kinds.
- `prov:startedAtTime`/`endedAtTime` need an `xsd:dateTime`. With a coarser date, use `dcterms:date` or a `time:Interval`.

## quantity

There's no units vocabulary loaded. A value with a unit is a node:

```text
acme:price-4m-gbp  rdf:value     {value: 4000000, datatype: xsd:decimal}
acme:price-4m-gbp  acme:unit     acme:gbp          # a skos:Concept in the corpus's unit scheme
```

A bare count or a percentage with no unit is a typed literal (`xsd:integer`, `xsd:decimal`).

## Rules and views

For each claim, take the first row that fits. The holder is who says it: the person, body or document that the text quotes or reports, otherwise the author.

| The text gives | How to tell | `modality` | Graph | Shape |
|---|---|---|---|---|
| A rule | "Must", "shall", "should" or "may" in a document that sets rules: a law, policy, contract or standard | `normative` | Corpus | "Must" and "shall": a [requirement](#requirement). Otherwise a node, with no holder |
| Advice | "Should", "ought", "must", "need to" or an instruction, from anyone else | `normative` | Holder's | Node |
| A conditional | "Would" or "could", or a result that hangs on an "if". Not what someone used to do or was able to do | `hypothetical` | Holder's | Node |
| A possibility | "May", "might", "perhaps" | `hypothetical` | Holder's | Node |
| A prediction | "Will", "is going to" | `hypothetical` | Holder's | Node |
| An opinion | A judgement, belief or argument that no record or measurement could settle | `attributed` | Holder's | Node |
| Reported words | "Said", "according to" | `attributed` | Holder's | Node |
| A fact | Anything else | `asserted`, or `negated` for a denial | Corpus | The pattern for its `shape` |

**The node** is an `owl` `Thing` named `view-<holder>-<subject>-<predicate>-<object>` (`rule-...` for a rule). Never add the plain triple: it reads as a fact. The node has every part that the text gives, whichever row fits:

| Part | Statement on the node |
|---|---|
| What is said | `rdf:type` `rdf:Statement`, `rdf:subject`, `rdf:predicate`, `rdf:object`: the triple you would write if the text stated it alone |
| Holder | `dcterms:creator`. Always there, except on a rule |
| Strength | `dcterms:type`: `bcp14:SHOULD` for "should", "ought" and an instruction, `SHOULD_NOT` for "should not" and "don't", `MUST` for "must", "shall" and "need to", `MUST_NOT` for "must not", "must never" and "shall not", `MAY` for a permission |
| Certainty | `acme:certainty`: all the text's words for it, such as "would" or "perhaps could" |
| Condition | `acme:condition`: a `Concept` with the text's words as its label |

| Sentence, by Jo Smith | Row | Subject, predicate, object | Other parts |
|---|---|---|---|
| "The industry would lose sales" | Conditional | `acme:industry` `acme:loses` `acme:sales` | Holder `acme:jo-smith`, certainty "would" |
| "Publishers should not control readers" | Advice | `acme:publishers` `acme:controls` `acme:readers` | Holder `acme:jo-smith`, strength `bcp14:SHOULD_NOT` |
| "It may be that the law helps readers" | Possibility | `acme:law` `acme:helps` `acme:readers` | Holder `acme:jo-smith`, certainty "may" |

- **A judgement, or a verb with no object** ("is wrong", "prices would rise"): the predicate is `dcterms:type`, and the object a `Concept` in the text's words. An action or idea as the subject is a `Concept` too.
- **More participants, times or amounts**: one more Statement each on the node.
- **A denial** ("readers would not buy"): use the type and properties of [negated](#negated) in place of the `rdf` ones. In "should not" and "must not", the strength holds the "not".
- No loaded term gives a certainty or a condition. Propose the two properties once (Phase 5).

**The holder's graph** is `g-<holder>`, a `prov:Entity`, `dcterms.isPartOf` the corpus graph. A claim of its own attributes it, in the corpus graph: `acme:g-jo-smith dcterms:creator acme:jo-smith`, with the byline or the "said" sentence as evidence. An unnamed holder is an agent labelled in the text's words. An unnamed author is `author-of-<document>`, labelled "the author of <title>", with the title as evidence.

### Requirement

```text
"The payments service MUST encrypt stored card data."
acme:payments-service  acme:encryptsAtRest  acme:card-data      # a corpus property
<that Statement>       dcterms:type         bcp14:MUST
```

- Both Statements have the same evidence. With a condition, a deadline or another part, use the node.
- Lower-case words count. Quote the words that hold the strength, from the lead-in if they are there.
- **What a rule says follows from breaking it** is part of the rule, even with "may" or "will". "Return the key by Friday, or the deposit may be kept" is a second `normative` claim: `acme:rule-return-key acme:possibleConsequence acme:deposit-kept` (`acme:consequence` for "will"). Never assert that it happened.

## negated

"Acme does not operate in France" is a fact. Store it as an `owl:NegativePropertyAssertion`, a relation node whose Statements all belong to the one claim:

```text
acme:acme-not-operates-in-france  rdf:type               owl:NegativePropertyAssertion
acme:acme-not-operates-in-france  owl:sourceIndividual   acme:acme
acme:acme-not-operates-in-france  owl:assertionProperty  acme:operatesIn
acme:acme-not-operates-in-france  owl:targetIndividual   acme:france      # owl:targetValue for a literal
```

- Never add `acme:acme acme:operatesIn acme:france`. `check` fails if the claim has both.
- Resolve what the text leaves out, and cite where it comes from in `context`. "The Leeds office opens on Saturdays. The York office does not." denies that the York office opens on Saturdays.
- "Must not" and "should not" are [rules or advice](#rules-and-views).

## definition

A term the text defines becomes a corpus term (a class, property or `skos:Concept`) with `skos:definition` or `rdfs:comment` holding the definition, language-tagged. The evidence is the defining sentence. Don't assert a definition as facts about instances.

## identity

- Within the corpus: one entity, every mention in `entities.yaml`. No `owl:sameAs` between two corpus resources. Merge them. The claim's status is `merged`. A defined short name ("the Trust") can become a `skos:altLabel` in the entity's spec.
- Across namespaces (the corpus's `alice` and another team's): `owl:sameAs` only when the text or the ontologist establishes identity. `skos:exactMatch`/`closeMatch` for concepts.

## meta: statements about statements

Each context Statement is a resource, so its source, confidence or date is a Statement whose subject is that Statement (as with the status Statement):

```text
<acme:alice-example-org-headOf-acme-ltd>  dcterms:source  acme:companies-house-filing-2026
```

Use meta Statements for what the text itself says about a fact ("according to the 2026 filing...").

## Named graphs

One corpus graph, and one for each [holder of a view](#rules-and-views). Facts about a graph (its sources, its attribution) are on the graph resource or are Statements about it, never repeated on each Statement. The section is on each Statement.
