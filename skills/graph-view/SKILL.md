---
name: graph-view
description: Use when someone wants to see, browse, share or hand over a set of chthonios context Statements as a picture or navigable page, such as a namespace's statements, the result of a Statement query (by subject, predicate, object or context), a corpus's draft graph for review, or the whole context base. Produces one static, self-contained HTML file, and the Statements by which that page describes itself, so the dated view can be uploaded and made part of the graph it shows.
---

# Graph view

## Overview

Render a set of `context.chthonios.org/v1` Statements as **one static HTML file**: an interactive graph that works offline, from a file share or as an uploaded chthonios document. The libraries and data are inlined, with no network calls.

**Core principle: a view is a dated document about the graph, and is itself in the graph.** Each page is a `bibo:Document` typed `dcmitype:InteractiveResource`, with its title, creation time, sources (the queries or files it was made from), extent and location. Those facts are Statements, shown in the page's own graph (the star node, and the date stamp in the header). They're also written out, so the view can be applied next to the uploaded page.

## Requirements

- Run from the `chthonios-context` repository root.
- `.venv` with `pyyaml` (`python3 -m venv .venv && .venv/bin/pip install jsonschema referencing pyyaml`).
- The service, for API inputs and the page's "On the server" links. Default `http://localhost:8080/iac`.

```sh
view() { .venv/bin/python -I .claude/skills/graph-view/scripts/render.py "$@"; }
```

## Inputs

Any mix of the following, de-duplicated by Statement namespace and name:

| Input | Example |
|---|---|
| A Statements file, multi-document YAML | `skos/statements.yaml`, `corpora/<c>/statements.yaml` |
| A `ResourceList` saved as JSON or YAML | `curl ... > result.json` |
| An API list URL. Every page is fetched (`offset`/`limit`, `metadata.continue`) | `"$BASE/namespaces/dcat/Statement?apiVersion=context.chthonios.org/v1"` |
| A query by index (`w=` on `subject`, `predicate`, `object`, `context`) | `"$BASE/kinds/Statement?apiVersion=context.chthonios.org/v1&w=predicate = rdf.chthonios.org/v1/rdfs/Property/subClassOf"` |

Quote URLs. Spaces in `w=` are fine: the script encodes them.

With the `chthonios` MCP server: `save_statements` runs a Statement query (all pages) and writes a `ResourceList` JSON file; render that file with `render.py <file>`. This works against servers that need auth headers, which the script's own URL fetching can't send.

## Making a view

```sh
view "$BASE/kinds/Statement?apiVersion=context.chthonios.org/v1&w=predicate = rdf.chthonios.org/v1/rdfs/Property/subClassOf" \
  --title "Every rdfs:subClassOf across the context base" \
  --namespace acme --glossary . \
  --out views/subclass-20261204.html --emit views/subclass-20261204.yaml
```

| Option | Use |
|---|---|
| `--title` (required) | The view's `dcterms:title`, the page heading |
| `--out` (required) | The HTML file |
| `--namespace` | The namespace the view belongs to. Default: the most common namespace among the Statements. Prefer the namespace of the work the view documents (a corpus namespace). The reference namespaces' views are made by `tools/views.py` (see below) |
| `--name` | The view's resource name. Default `view-<title slug>-<yyyymmdd>-<hhmm>`, a new view each time. Give a stable name (`index-html`) for a view that stands for the current state: Statements of an earlier rendering with that name found in the input, and Statements about them, are dropped, so a rerun replaces them |
| `--subject PREFIX:NAME` | What the view is about (`dcterms:subject`), repeatable. It must be a resource in the set. Default: the subjects of `rdf:type owl:Ontology` in the set. This is also what links the view's node to the rest of the graph |
| `--description` | `dcterms:description`, also shown on the page |
| `--glossary .` | Adds labels and definitions for the shown resources from `*/statements.yaml` under the repository root. Use it for query results (such as a predicate's Statements) that carry no labels. The page marks such text as coming from the reference vocabulary, not from the view's data |
| `--emit FILE` | Writes the view's resource and Statements as YAML, for applying |
| `--document-path` | The view's `bibo:uri`. Default `/iac/documents/<namespace>/<out file name>`. Set it when the page goes elsewhere |
| `--base` | API base, for fetching and for making `dcterms:source` server-relative |
| `--link-base` | Prefix of the page's "On the server" links. Default: the path of `--base` (`/iac`), right for a page the service serves. Give the full URL for a page opened from disk |
| `--home URL`, `--home-label` | A link back from the page header, such as `index.md` |
| `--created` | Fix the creation time (ISO 8601) instead of now |
| `--no-self` | Leave the view's own Statements out of the page |

### What the view says about itself

| Statement | Object |
|---|---|
| `rdf:type` | `dcmitype:InteractiveResource` (the resource itself is kind `Document`, `bibo.chthonios.org/v1`) |
| `dcterms:title` | `{value, language: en}` |
| `dcterms:created` | `{value, datatype: xsd:dateTime}` |
| `dcterms:format` | `text/html` |
| `dcterms:extent` | `"<n> statements, <m> resources"` |
| `bibo:uri` | `{value: /iac/documents/..., datatype: xsd:anyURI}` |
| `dcterms:source` (one per input) | API inputs: the query, server-relative, as `xsd:anyURI`. Files: the path |
| `dcterms:subject` | See `--subject` |
| `dcterms:references` | Every named graph (`spec.context` reference) in the set |
| `dcterms:description` | If given |

These are metadata the process creates, like a corpus's document and graph resources, so they carry no evidence or status. `check.py` from corpus-to-statements reports only those convention errors on them. Their schemas and references pass.

## Publishing

Only when the person asks to publish. Uploading and applying change the service.

```sh
curl -s -w '%{http_code}\n' -F "document=@views/subclass-20261204.html;type=text/html" $BASE/documents/<namespace>
.venv/bin/python -I tools/apply.py views/subclass-20261204.yaml
```

With the MCP: `upload_document` for the page, then `apply` for its Statements.

The upload must land at the `--document-path` the view states. Check with `curl -s -o /dev/null -w '%{http_code}\n' $BASE/documents/<namespace>/<file>`. A later view of the same namespace can then show the earlier views as nodes.

## Namespace views

Each reference namespace has a view of its current Statements at `/iac/documents/<ns>/index.html`, linked from its `index.md` and from `context/index.md`. They're made, and with `--publish` uploaded and applied, by:

```sh
.venv/bin/python -I tools/views.py [--publish] [<ns> ...]
```

It renders from the service (not the YAML), names every view `index-html`, titles it from the `index.md` front matter, and writes `<ns>/index.html` and `<ns>/view.yaml` (both gitignored). Rerun it after a namespace's Statements change.

The service refuses documents over `chthonios.service.iac.document.stores.default.max.size` bytes, which defaults in code to 50,000 (`Document exceeds max size (50000)`). A page is at least 800 KB, so the service must run with a larger limit (the `default` profile sets 20 MB).

## The page

- **Graph.** fcose force layout. Nodes are coloured by namespace and sized by degree. The shape shows the role: class (square), property (diamond), SKOS concept (hexagon), other resource (circle), Statement used as a subject (tag), this view (star). Edges are labelled with the predicate. Free-text predicates are dashed and italic. Statements whose `context:status` is `candidate` or `draft` are dashed, and `published` ones are heavier.
- **By default** `rdf:type` edges are hidden (they make hubs of `owl:Class` and `rdf:Property`), and so are resources left with no visible edge. Types show as chips in the inspector instead. Literals show in the inspector, and can be turned into nodes.
- **Inspector.** For a resource: label, CURIE, types, definition, values (with language and datatype), "points to" and "pointed to by", grouped by predicate. Every reference is a link. ¶ opens the Statement itself: the triple, its context, its evidence, the Statements about it (such as its status) and its annotations.
- **Navigation.** The URL hash holds the selection (`#<apiVersion>/<ns>/<kind>/<name>`, or a Statement's id), so the browser's back button, bookmarks and shared links work. A breadcrumb trail shows the last seven steps. `/` searches CURIEs and labels; `f` fits; `n` shows neighbours; `a` returns to the whole graph; `Esc` clears.
- **Filters.** Namespaces and predicates, with counts.
- **Export.** PNG of the whole graph, and the embedded Statements as JSON.
- **Theme.** Light and dark (the system preference, or the toggle).

## Scale

Tested from 250 Statements up to the whole context base (9,084 Statements, 1,073 resources: a 4 MB page laid out in about 1.5 s). The page is about 770 KB of libraries plus about 0.4 KB per Statement. Literals as nodes, on a whole large set, adds a node per literal: use it on a focused neighbourhood.

## Changing the page

The page is `assets/template.html`. `render.py` replaces `__VIEW_TITLE__`, `/*__VENDOR__*/` and `/*__DATA__*/null`. The data is `{view: {ref, title, created, description, sources, documentPath, base, self}, statements: [{n, ns, s, p, o, c?, a?}], glossary?: {<id>: {label, desc}}}`, where `a` keeps only `context.chthonios.org/*` and `rdf.chthonios.org/*` annotations. Vendored library versions are in `assets/vendor/VERSIONS.md`.

After a change, regenerate a small view and a large one, open both, and check the console for errors. Check the inspector, search, the neighbours focus with literals as nodes, and the dark theme.
