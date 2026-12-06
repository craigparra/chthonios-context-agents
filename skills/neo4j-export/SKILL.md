---
name: neo4j-export
description: Use when someone wants to query chthonios context Statements with Cypher, load or export them into Neo4j, or ask multi-hop questions the service's w= filters can't answer (subclass closures, paths, neighbourhoods, provenance chains, patterns across namespaces), for the whole context base, one namespace, a corpus, or the result of a Statement query.
---

# Neo4j export

## Overview

Load `context.chthonios.org/v1` Statements into Neo4j, and query them with Cypher.

**Core principle: Neo4j is a read-only projection. chthonios stays the source of truth.** Every load is an explicit run. Nothing is written back to chthonios. To change the knowledge, change the Statements on the service and load them again.

Every Statement is loaded twice over:

- as a **typed relationship** from subject to object, for everyday queries
- as a **`:Statement` node**, which other Statements (provenance, `context:status`) can point at

## Requirements

- Run from your own workspace, with a Python 3 that has `jsonschema referencing pyyaml 'neo4j>=5,<6'` (`python3 -m venv .venv && .venv/bin/pip install ...`). `$SKILL` is this skill's directory, where it's installed.
- A reachable Neo4j 5 (Community is enough), such as the `neo4j` service in the chthonios compose file.
- Tests: `scripts/test_mapping.py` (no Neo4j needed), and `scripts/test_load.py`, which needs `NEO4J_TEST_URI` and `NEO4J_TEST_PASSWORD` and writes only to `zz-test-*` namespaces.
- Environment variables: `NEO4J_PASSWORD` (required, never a flag), `NEO4J_URI` (default `bolt://localhost:7687`) and `NEO4J_USER` (default `neo4j`).

```sh
neo() { .venv/bin/python -I "$SKILL/scripts/load.py" "$@"; }
```

## Loading

Inputs are the same as graph-view's: Statements YAML, a `ResourceList` (JSON or YAML), an API list URL, or a `w=` query URL. Inputs can be mixed, and they're de-duplicated by Statement namespace and name.

| To load | Run |
|---|---|
| Everything on the service, fresh | `neo --all --wipe --yes` |
| Everything, keeping what's in Neo4j | `neo --all` |
| One namespace, replacing what Neo4j has for it | `neo --replace "$BASE/namespaces/foaf/Statement?apiVersion=context.chthonios.org/v1"` |
| A corpus from its files | `neo --replace statements.yaml` (in the corpus's workspace) |
| A query | `neo "$BASE/kinds/Statement?apiVersion=context.chthonios.org/v1&w=predicate = rdf.chthonios.org/v1/rdfs/Property/subClassOf"` |
| From a server that needs auth headers | Use MCP `save_statements` to write a `ResourceList` JSON file, then `neo <file>` |
| Check before loading | `neo --dry-run --all` (counts only, doesn't connect) |

The whole context base (about 9,300 Statements) loads in seconds.

| Option | Meaning |
|---|---|
| `INPUT ...` | Files and URLs, as above |
| `--all` | Every Statement on the service: `$BASE/kinds/Statement?apiVersion=context.chthonios.org/v1` |
| `--base` | The chthonios API. Default `http://localhost:8080/iac` |
| `--uri`, `--user`, `--database` | The Neo4j connection. Defaults `$NEO4J_URI` or `bolt://localhost:7687`, `$NEO4J_USER` or `neo4j`, and `neo4j` |
| `--replace` | Make Neo4j match the input for the namespaces it covers. Statements of those namespaces that aren't in the input are deleted, with their relationships. It refuses a `w=` query, which would cover a namespace only in part: load the whole namespace |
| `--wipe` | Delete everything in the database first. It asks unless `--yes` is given |
| `--batch` | Rows per transaction. Default 1000 |
| `--dry-run` | Parse and count without connecting |

Rerunning is safe: nodes and relationships are merged, never duplicated. A Statement whose subject, object, context or literal value changed loses its old edges and values when it's loaded again. Nodes left with no relationships are removed. If a run fails partway, run it again.

## The graph model

### Nodes

Every referenced resource is a node with labels `:Resource` and its kind (`:Class`, `:Property`, `:Person`, `:Statement`, …).

| Property | Example |
|---|---|
| `uid` (unique) | `owl.chthonios.org/v1/foaf/Class/Person` |
| `curie` | `foaf:Person` |
| `namespace`, `apiVersion`, `kind`, `name` | `foaf`, `owl.chthonios.org/v1`, `Class`, `Person` |

`uid` is the identity, and `curie` is the handy lookup. Kind names collide across groups, so the kind label alone identifies nothing. `:Statement` also labels `rdf:Statement` resources: filter on `apiVersion: 'context.chthonios.org/v1'` when that matters. A reference without an `apiVersion` gets an empty segment in its uid (`/context/Resource/craig-parra`).

### Statement nodes

Each Statement is the `:Resource:Statement` node with uid `context.chthonios.org/v1/<ns>/Statement/<name>`. This is the same node another Statement's reference to it resolves to. It has these properties:

- `predicate` (a curie)
- `object_kind` (`ref`, `literal` or `blank`)
- for a literal: `value`, `language`, `datatype`
- for a blank node or `@list`: `object_json`
- for a free-text context: `context_text`
- `loaded_at`

Its links:

```
(st:Statement)-[:SUBJECT]->(subject)
(st)-[:PREDICATE]->(property)     not when the predicate is free text
(st)-[:OBJECT]->(object)          reference objects only
(st)-[:CONTEXT]->(named graph)    reference contexts only
```

### Direct relationships

A reference object gives ``(subject)-[:`rdfs:subClassOf`]->(object)``. The relationship type is the predicate's curie, so it needs backticks in Cypher. Each relationship has these properties:

- `statement`: the Statement node's uid
- `namespace`: the Statement's namespace
- `context`: the named graph's uid, or the free-text context

The same triple asserted in two named graphs gives two relationships.

### Literals

Literals aren't nodes. The full literal, with its language and datatype, is on the Statement node. As a shortcut, the subject node also gets a list property named for the predicate, holding the values only, as strings: ``n.`rdfs:label` = ["Person"]``. These lists are derived: each load rebuilds the lists it touches from the literal Statement nodes, from every namespace, so a changed or deleted literal doesn't linger, and another namespace's values stay.

### What has no direct layer

- **Blank nodes and `@list` objects** (OWL unions and restrictions) exist only as `object_json` on their Statement node.
- **Free-text predicates** that are CURIEs of vocabularies not loaded here (`vs:term_status`, `schema:rangeIncludes`) still type the relationship or literal. Free text that isn't a CURIE (`is married to`) gives the Statement node only, and the run lists those Statements.

## Example Cypher

```cypher
// Every superclass of foaf:Person
MATCH (:Resource {curie: 'foaf:Person'})-[:`rdfs:subClassOf`*1..]->(sup)
RETURN DISTINCT sup.curie;

// Properties that apply to a Person: domain is Person or one of its superclasses
MATCH (:Resource {curie: 'foaf:Person'})-[:`rdfs:subClassOf`*0..]->(d)<-[:`rdfs:domain`]-(p)
RETURN DISTINCT p.curie, d.curie ORDER BY p.curie;

// Statements in a corpus still at candidate status, as readable triples
MATCH (s:Statement {namespace: $ns})-[:`context:status`]->(:Resource {curie: 'context:candidate'})
MATCH (s)-[:SUBJECT]->(subj)
OPTIONAL MATCH (s)-[:OBJECT]->(obj)
RETURN s.name, subj.curie, s.predicate, coalesce(obj.curie, s.value);

// What other Statements say about a Statement (PROV's statements about statements)
MATCH (about:Statement)-[:SUBJECT]->(st:Statement {name: 'hadMember-rdfs-range-prov-Entity'})
OPTIONAL MATCH (about)-[:OBJECT]->(o)
RETURN about.predicate, coalesce(o.curie, about.value);

// How two terms connect, ignoring the rdf:type and isDefinedBy hubs
MATCH p = shortestPath((a:Resource {curie: 'foaf:Person'})-[*..8]-(b:Resource {curie: 'prov:Agent'}))
WHERE all(r IN relationships(p) WHERE r.statement IS NOT NULL
          AND NOT type(r) IN ['rdf:type', 'rdfs:isDefinedBy'])
RETURN [n IN nodes(p) | n.curie], [r IN relationships(p) | type(r)];

// Predicate usage per namespace
MATCH ()-[r]->() WHERE r.statement IS NOT NULL
RETURN r.namespace, type(r), count(*) AS n ORDER BY n DESC;
```

## Common mistakes

| Mistake | Fix |
|---|---|
| ``MATCH ()-[:rdfs:subClassOf]->()`` | Use backticks: ``[:`rdfs:subClassOf`]`` |
| `MATCH (n {name: 'Statement'})` | Names collide across groups. Match on `curie` or `uid` |
| Expecting a literal as a node | Read ``n.`rdfs:label` ``, or the Statement nodes: `(s:Statement)-[:SUBJECT]->(n) WHERE s.object_kind = 'literal'` |
| Paths that all run through `owl:Class` | `rdf:type` and `rdfs:isDefinedBy` are hubs. Exclude them, or keep `r.statement IS NOT NULL` and name the types you want |
| Mixing structural and direct edges in a path | `SUBJECT`, `PREDICATE`, `OBJECT` and `CONTEXT` have no `statement` property. Filter on it to stay in the direct layer |
| Editing data in Neo4j | It's overwritten on the next load. Change the Statements in chthonios |
