# Modelling patterns for corpus claims

Each claim's `shape` and `modality` (Phase 3) pick one pattern below. They adapt [W3C's n-ary relations](https://www.w3.org/TR/swbp-n-aryRelations/), Dodds and Davis's [Linked Data Patterns](https://patterns.dataincubator.org/) and the [Ontology Design Patterns portal](http://ontologydesignpatterns.org/) (ODP) to chthonios Statements and the loaded vocabularies.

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
| `qualified-relation` | links two things and also says how, when, how much, how sure, in what role | Relation node (n-ary, one distinguished participant) |
| `time-indexed-role` | says someone held a role or membership for a period | `org:Membership` or `org:Post` with a `time:Interval` |
| `event` | describes something that happened, with several participants | `prov:Activity` with participants and times |
| `quantity` | gives an amount with a unit | Value node with `rdf:value` and a unit |
| `normative` | says something must, shall, should or may happen | Requirement Statement plus a `bcp14` strength |
| `attributed` | reports what someone said, claimed or believes, or gives the author's opinion | Claim in an attributed graph; not asserted as fact |
| `negated` | denies something | An `owl:NegativePropertyAssertion` |
| `hypothetical` | says what would, could, might or will be | Relation node with its certainty; no plain triple |
| `definition` | defines a term | `skos:definition` / `rdfs:comment` on the term |
| `identity` | says two names refer to the same thing | One entity; `owl:sameAs` only across namespaces |
| `meta` | gives the source, confidence or date of another fact | A Statement whose subject is that Statement |

## Identifier patterns

- **Natural keys** first: a standard number, registration, code or RFC number (`rfc-9110`, `iso-27001`). Else a **URL slug** of the canonical name (`acme-ltd`). Never a slug of a sentence.
- **Patterned names** for relation nodes, so the same fact always gets the same name: `membership-<member>-<organization>-<role>`, `activity-<verb>-<object>-<date>`.
- **Shared keys**: when the Chthonios server already holds the thing, reference it. Don't mint a second name.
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

Use only when the text links exactly two things and says nothing more about the link. Check the domain and range against both kinds (`terms get`). If the text adds a date, role, amount, manner, location or certainty, it's `qualified-relation`, not this.

## type: what kind of thing

The resource's kind is its main type (`foaf.chthonios.org/v1 Person`). When the text states a further type, or a corpus class (`acme:Board`), it's an `rdf:type` Statement, with evidence and status like any other: the resource uses the nearest generated kind (`org:OrganizationalUnit`), and `acme:acme-board rdf:type acme:Board` is the Statement. Use `rdf:type` only for genuine class membership. "Acme is a widget company" may be a type (`acme:WidgetCompany`), or a topic (`acme:acme-ltd dcterms:subject acme:widgets`). Ask in review when it's unclear.

## topic: classification and aboutness

```text
acme:annual-review  dcterms:subject  acme:widget-manufacturing      # a skos:Concept in the corpus namespace
acme:widget-manufacturing  skos:broader  acme:manufacturing
```

ODP **Classification**: a thing is classified under a concept, not made an instance of it. Concepts are `skos.chthonios.org/v1 Concept` resources, gathered in a `ConceptScheme` for the corpus. Reuse a loaded scheme's concept when one fits (`dcmitype`, `bcp14`).

For architecture descriptions, analyst workshops and project records, search the reference schemes by label or acronym, then use `terms get` to confirm the namespace and kind. Keep a framework concept as the topic of a passage and create a separate resource for the particular architecture, requirement or project item. For example:

```text
acme:future-state-section  dcterms:subject  togaf:target-architecture
acme:cutover-needs         dcterms:subject  babok:transition-requirement
acme:cutover-plan          dcterms:subject  pmbok:milestone
```

Use the claim's context when choosing between identically labelled concepts such as “stakeholder”. A reference to a planned cutover supports a milestone. A dated account of the completed cutover can support a separate activity. For delivery practices, distinguish `sdlc:continuous-delivery` (ready to release) from `sdlc:continuous-deployment` (automatic release to production). An isolated build is evidence for a run. A claim about a team's regular practice needs evidence of that practice.

## part-whole

```text
acme:acme-ltd       org:hasSubOrganization  acme:acme-board
acme:annual-review  dcterms:hasPart         acme:annual-review-s02
```

ODP **Part-Of** and **Componency**. Prefer the domain's own part relation (`org:hasSubOrganization`, `org:hasSite`, `dcat:dataset`) over the general `dcterms:hasPart`. State one direction only, unless the ontologist wants both.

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

When a link carries its own facts, the link becomes a resource, and each argument is a Statement from that node:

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
- **Shortcut triple**: Linked Data Patterns keeps a direct binary triple next to the qualified node for simple queries (`alice org:memberOf acme`). Add it only if the ontologist wants it. It's a second Statement with the same evidence.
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

## normative: must, shall, should, may

The `bcp14` documented pattern: the requirement is a Statement, and a second Statement gives its strength.

```text
"The payments service MUST encrypt stored card data."
acme:payments-service  acme:encryptsAtRest  acme:card-data                          # the requirement (a corpus property)
<that Statement>       dcterms:type         bcp14:MUST
```

- The requirement Statement isn't a fact about what happens. The `dcterms:type` Statement says it's a requirement. Both have the same evidence.
- Map `shall`/`required` to `MUST`, `shall not` to `MUST_NOT`, `recommended` to `SHOULD`, `optional` to `MAY`, using the `bcp14` keywords' `skos:exactMatch`.
- Lower-case "must", "should" and "may" count too, when they state an obligation, advice or a permission. The text states the strength, so quote the words that hold it as `corpus-verbatim`, from the lead-in if that is where they are. Don't refute a strength for being in lower case. "May" that means "might" isn't a permission: see hypothetical.
- When the requirement itself has several facts (who, what, by when, under which condition), make it a relation node: a corpus `Requirement` class, with the strength as one of its Statements.

## attributed: what someone says

"The CEO said the merger would double revenue" doesn't assert the merger doubles revenue.

- Put the reported claim's Statements in a graph of their own (`g-ceo-statements-2026`), a `prov:Entity`, `dcterms.isPartOf` the corpus graph.
- The corpus's own assertion is the attribution, a Statement in the **corpus graph**, with the "According to..." sentence as evidence: `acme:g-ceo-statements-2026  prov:wasAttributedTo  acme:ceo`. The speaker must be a `prov:Agent` kind for that predicate. Otherwise use `dcterms:creator`.
- These are two claims: the attribution (asserted) and the reported content (modality `attributed`).
- Consumers then choose whether to trust that graph.

**The author's own opinion** is attributed too: a judgement, a belief or advice that an essay, a review or a letter gives as the author's view. Its graph is attributed to the author, with the byline as evidence. Advice with "should" also gets its `bcp14` strength. What the author reports as fact stays in the corpus graph, and a rule that a policy sets is normative, not an opinion. If the text names no author, give the graph's `dcterms.source` as the document, and make no attribution Statement.

## negated

"Acme does not operate in France" is a fact, and dropping it loses what the text says. Store it as an `owl:NegativePropertyAssertion`, a relation node whose Statements all belong to the one claim:

```text
acme:acme-not-operates-in-france  rdf:type               owl:NegativePropertyAssertion
acme:acme-not-operates-in-france  owl:sourceIndividual   acme:acme
acme:acme-not-operates-in-france  owl:assertionProperty  acme:operatesIn
acme:acme-not-operates-in-france  owl:targetIndividual   acme:france      # owl:targetValue for a literal
```

- Never add `acme:acme acme:operatesIn acme:france`. `check` fails if the claim has both.
- Resolve what the text leaves out, and cite where it comes from in `context`. "The Leeds office opens on Saturdays. The York office does not." denies that the York office opens on Saturdays.
- "Must not" and "shall not" are normative: use the normative pattern with `bcp14:MUST_NOT`.

## hypothetical

"Would", "could", "might" and a prediction with "will" don't say that something is so. If Phase 0 puts them out of scope, skip them. Otherwise store what the text does say, as a relation node that carries the certainty and any condition:

```text
"If the merger went ahead, prices would rise."
acme:merger-price-rise  rdf:type        acme:PossibleSituation   # a corpus class
acme:merger-price-rise  acme:affects    acme:prices
acme:merger-price-rise  acme:change     "rise"
acme:merger-price-rise  acme:condition  acme:merger-goes-ahead
acme:merger-price-rise  acme:certainty  "would"                  # the text's own word
```

- No loaded term gives a certainty or a condition. Propose these properties once (Phase 5), and use them for every such claim.
- Never add the plain triple, and never leave out `certainty`: "would" then reads as "is".
- "Should" is normative. An author's own prediction goes in the author's graph ([attributed](#attributed-what-someone-says)).

The consequence that a rule gives for breaking it is different, even with "may" or "might": the rule states it. "Return the key by Friday, or the deposit may be kept" says that keeping the deposit is a possible consequence. Make it a second claim, modality `normative`, and a Statement on the rule's node. Never assert that the event happened.

```text
acme:provision-return-key  acme:possibleConsequence  acme:deposit-kept      # acme:consequence when the text says "will"
```

## definition

A term the text defines becomes a corpus term (a class, property or `skos:Concept`) with `skos:definition` or `rdfs:comment` holding the definition, language-tagged. The evidence is the defining sentence. Don't assert a definition as facts about instances.

## identity

The Linked Data Patterns **Equivalence Links** recipe:
- Within the corpus: one entity, every mention in `entities.yaml`. No `owl:sameAs` between two corpus resources. Merge them. The claim's status is `merged`. A defined short name ("the Trust") can become a `skos:altLabel` in the entity's spec.
- Across namespaces (the corpus's `alice` and another team's): `owl:sameAs` only when the text or the ontologist establishes identity. `skos:exactMatch`/`closeMatch` for concepts.

## meta: statements about statements

Each context Statement is a resource, so its source, confidence or date is a Statement whose subject is that Statement (as with the status Statement):

```text
<acme:alice-example-org-headOf-acme-ltd>  dcterms:source  acme:companies-house-filing-2026
```

The evidence annotation already gives the corpus passage. Use meta Statements for what the text itself says about a fact ("according to the 2026 filing...").

## Named graphs

One corpus graph, and one for each speaker ([attributed](#attributed-what-someone-says)), `dcterms.isPartOf` it. Facts about a graph (its sources, its attribution) are on the graph resource or are Statements about it, never repeated on each Statement. The section is on each Statement, because it differs between them.
