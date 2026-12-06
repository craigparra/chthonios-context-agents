#!/usr/bin/env python3
"""Render a set of chthonios context Statements as one self-contained, navigable HTML page.

The page is a dated view: it describes itself with Statements (a bibo:Document typed
dcmitype:InteractiveResource, with its title, creation time, sources and extent), shows them
in its own graph, and can write them out to apply next to the uploaded page.

Inputs, in any mix:
  - a YAML or JSON file: multi-document Statements (statements.yaml), or a ResourceList
  - an API URL that lists Statements; every page is fetched (offset/limit, metadata.continue)

Usage (from your workspace; $SKILL is this skill's directory):
  .venv/bin/python -I "$SKILL/scripts/render.py" INPUT [INPUT ...] --title "..." --out view.html
      [--namespace NS] [--name VIEW-NAME] [--base http://localhost:8080/iac]
      [--document-path /iac/documents/NS/view.html] [--emit view-statements.yaml]
      [--description "..."] [--created 2026-12-04T12:00:00Z]
"""
import argparse
import datetime as dt
import html
import json
import re
import sys
import urllib.parse
import urllib.request
from collections import Counter
from pathlib import Path

import yaml

HERE = Path(__file__).resolve().parent
ASSETS = HERE.parent / "assets"
VENDOR = ["cytoscape.min.js", "layout-base.js", "cose-base.js", "cytoscape-fcose.js"]
STATEMENT_GROUP = "context.chthonios.org/v1"
KEEP_ANNOTATION_PREFIXES = ("context.chthonios.org/", "rdf.chthonios.org/")
PAGE_LIMIT = 500


def ref(ns, api, kind, name):
    return {"namespace": ns, "apiVersion": api, "kind": kind, "name": name}


# Term references, as `terms get` prints them.
RDF_TYPE = ref("rdf", "rdf.chthonios.org/v1", "Property", "type")
INTERACTIVE = ref("dcmitype", "rdfs.chthonios.org/v1", "Class", "InteractiveResource")
BIBO_URI = ref("bibo", "owl.chthonios.org/v1", "DatatypeProperty", "uri")


def dcterms(name):
    return ref("dcterms", "rdf.chthonios.org/v1", "Property", name)


def is_statement(doc):
    return isinstance(doc, dict) and doc.get("kind") == "Statement" and doc.get("apiVersion") == STATEMENT_GROUP


def statements_in(doc):
    if is_statement(doc):
        yield doc
    elif isinstance(doc, dict) and doc.get("kind") == "ResourceList":
        for item in (doc.get("spec") or {}).get("items") or []:
            if is_statement(item):
                yield item


def fetch(url):
    parts = urllib.parse.urlsplit(url)
    query = urllib.parse.parse_qsl(parts.query, keep_blank_values=True)
    params = dict(query)
    offset = int(params.get("offset", 0))
    limit = int(params.get("limit", PAGE_LIMIT))
    limit = max(limit, PAGE_LIMIT)
    out = []
    while True:
        params.update(offset=str(offset), limit=str(limit))
        q = urllib.parse.urlencode(params, quote_via=urllib.parse.quote, safe="/:")
        page_url = urllib.parse.urlunsplit(parts._replace(query=q))
        with urllib.request.urlopen(page_url, timeout=60) as r:
            doc = json.load(r)
        items = list(statements_in(doc))
        out.extend(items)
        meta = doc.get("metadata") or {}
        size = meta.get("size") or len(items)
        if not meta.get("continue") or size == 0:
            return out
        offset += size


def load(src):
    if re.match(r"https?://", src):
        return fetch(src)
    text = Path(src).read_text(encoding="utf-8")
    out = []
    for doc in yaml.safe_load_all(text):
        out.extend(statements_in(doc))
    return out


def compact(st):
    md = st.get("metadata") or {}
    spec = st.get("spec") or {}
    ann = {k: v for k, v in (md.get("annotations") or {}).items()
           if k.startswith(KEEP_ANNOTATION_PREFIXES)}
    row = {"n": md.get("name"), "ns": md.get("namespace"),
           "s": spec.get("subject"), "p": spec.get("predicate"), "o": spec.get("object")}
    if spec.get("context") is not None:
        row["c"] = spec["context"]
    if ann:
        row["a"] = ann
    return row


LABEL_PREDICATES = ("rdfs:label", "skos:prefLabel", "dcterms:title", "foaf:name")
DESC_PREDICATES = ("skos:definition", "rdfs:comment", "dcterms:description")


def literal_text(o):
    if isinstance(o, dict):
        if "value" in o and (o.get("language") in (None, "en") or "datatype" in o):
            return str(o["value"])
        return None
    return None if o is None or isinstance(o, list) else str(o)


def glossary(root, rows):
    """Labels and definitions for the view's resources, from the vocabularies' statements.yaml
    under ROOT. They help a reader but aren't part of the queried data, and the page says so."""
    loader = getattr(yaml, "CSafeLoader", yaml.SafeLoader)
    rid = lambda r: f'{r.get("apiVersion", "")}/{r.get("namespace", "")}/{r["kind"]}/{r["name"]}'
    wanted = {rid(e) for r in rows for e in (r["s"], r["o"]) if isinstance(e, dict) and "kind" in e and "name" in e}
    out = {}
    for f in sorted(Path(root).glob("*/statements.yaml")):
        for doc in yaml.load_all(f.read_text(encoding="utf-8"), Loader=loader):
            if not is_statement(doc):
                continue
            sp = doc["spec"]
            s, p = sp.get("subject"), sp.get("predicate")
            if not (isinstance(s, dict) and isinstance(p, dict)) or rid(s) not in wanted:
                continue
            pk = f'{p.get("namespace")}:{p.get("name")}'
            text = literal_text(sp.get("object"))
            if not text:
                continue
            g = out.setdefault(rid(s), {})
            for field, prefs in (("label", LABEL_PREDICATES), ("desc", DESC_PREDICATES)):
                if pk in prefs:
                    rank = prefs.index(pk)
                    if rank < g.get(field + "_rank", 99):
                        g[field], g[field + "_rank"] = text, rank
    return {k: {f: v[f] for f in ("label", "desc") if f in v} for k, v in out.items()}


def slug(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:40].strip("-") or "graph"


def source_value(src, base):
    """Where the data came from, as stored in dcterms:source: server-relative for API URLs."""
    if re.match(r"https?://", src):
        if base and src.startswith(base.rstrip("/")):
            path = urllib.parse.urlsplit(base).path.rstrip("/") + src[len(base.rstrip("/")):]
            return {"value": urllib.parse.unquote(path), "datatype": "xsd:anyURI"}
        return {"value": urllib.parse.unquote(src), "datatype": "xsd:anyURI"}
    return str(src)


def topics(rows, wanted):
    """What the view is about: the resources named with --subject (prefix:name), or else the
    ontology headers in the set (subjects of rdf:type owl:Ontology)."""
    refs = {}
    for r in rows:
        for end in (r["s"], r["o"]):
            if isinstance(end, dict) and "kind" in end and "name" in end:
                refs.setdefault(f'{end.get("namespace")}:{end["name"]}', end)
    if wanted:
        missing = [w for w in wanted if w not in refs]
        if missing:
            sys.exit(f"--subject not found among the statements' resources: {', '.join(missing)}")
        return [refs[w] for w in wanted]
    out = []
    for r in rows:
        o, p = r["o"], r["p"]
        if (isinstance(p, dict) and p.get("namespace") == "rdf" and p.get("name") == "type"
                and isinstance(o, dict) and o.get("namespace") == "owl" and o.get("name") == "Ontology"
                and r["s"] not in out):
            out.append(r["s"])
    return out


def self_statements(view, args, created, sources, rows):
    """The Statements by which the view describes itself."""
    subj = ref(args.namespace, "bibo.chthonios.org/v1", "Document", view)
    contexts = {}
    for r in rows:
        c = r.get("c")
        if isinstance(c, dict) and "name" in c:
            contexts[(c.get("apiVersion"), c.get("namespace"), c.get("kind"), c["name"])] = c
    resources = set()
    for r in rows:
        for end in (r["s"], r["o"]):
            if isinstance(end, dict) and "kind" in end and "name" in end:
                resources.add((end.get("apiVersion"), end.get("namespace"), end["kind"], end["name"]))
    extent = f"{len(rows)} statements, {len(resources)} resources"
    subjects = topics(rows, args.subject)

    facts = [("a-dcmitype-InteractiveResource", RDF_TYPE, INTERACTIVE),
             ("dcterms-title", dcterms("title"), {"value": args.title, "language": "en"}),
             ("dcterms-created", dcterms("created"), {"value": created, "datatype": "xsd:dateTime"}),
             ("dcterms-format", dcterms("format"), "text/html"),
             ("dcterms-extent", dcterms("extent"), extent),
             ("bibo-uri", BIBO_URI, {"value": args.document_path, "datatype": "xsd:anyURI"})]
    if args.description:
        facts.append(("dcterms-description", dcterms("description"), {"value": args.description, "language": "en"}))
    for i, s in enumerate(sources):
        facts.append(("dcterms-source" + (f"-{i + 1}" if i else ""), dcterms("source"), s))
    for i, t in enumerate(subjects):
        facts.append(("dcterms-subject" + (f"-{i + 1}" if i else ""), dcterms("subject"), t))
    for i, c in enumerate(contexts.values()):
        facts.append(("dcterms-references" + (f"-{i + 1}" if i else ""), dcterms("references"), c))

    docs = []
    for suffix, pred, obj in facts:
        docs.append({"apiVersion": STATEMENT_GROUP, "kind": "Statement",
                     "metadata": {"name": f"{view}-{suffix}", "namespace": args.namespace},
                     "spec": {"subject": subj, "predicate": pred, "object": obj}})
    resource = {"apiVersion": "bibo.chthonios.org/v1", "kind": "Document",
                "metadata": {"name": view, "namespace": args.namespace},
                "spec": {"dcterms": {"title": args.title, "created": {"value": created, "datatype": "xsd:dateTime"},
                                     "format": "text/html"},
                         "bibo": {"uri": {"value": args.document_path, "datatype": "xsd:anyURI"}}}}
    return subj, resource, docs


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("inputs", nargs="+", help="Statement files (YAML/JSON) or API list URLs")
    ap.add_argument("--title", required=True)
    ap.add_argument("--out", required=True, help="the HTML file to write")
    ap.add_argument("--namespace", help="namespace the view belongs to (default: the most common statement namespace)")
    ap.add_argument("--name", help="the view's resource name (default: view-<title>-<yyyymmdd-hhmm>)")
    ap.add_argument("--base", default="http://localhost:8080/iac", help="API base, for fetching and for server-relative sources")
    ap.add_argument("--link-base", help="prefix of the page's links to resources on the server (default: --base's path, e.g. /iac, "
                                         "right for a page served by the service; give the full URL for a page kept elsewhere)")
    ap.add_argument("--home", metavar="URL", help="a link back from the page's header, e.g. index.md")
    ap.add_argument("--home-label", default="About this namespace")
    ap.add_argument("--document-path", help="where the page will be uploaded (default: /iac/documents/<ns>/<out file>)")
    ap.add_argument("--emit", help="write the view's resource and Statements to this YAML file")
    ap.add_argument("--description")
    ap.add_argument("--subject", action="append", metavar="PREFIX:NAME",
                    help="a resource the view is about (dcterms:subject); repeatable. Default: the ontology headers in the set")
    ap.add_argument("--created", help="ISO 8601 creation time (default: now, UTC)")
    ap.add_argument("--glossary", metavar="ROOT", help="add labels and definitions for the shown resources from ROOT/*/statements.yaml (local vocabulary Statement files)")
    ap.add_argument("--no-self", action="store_true", help="don't include the view's own Statements in the graph")
    args = ap.parse_args(argv)

    rows, seen, sources = [], set(), []
    for src in args.inputs:
        got = load(src)
        print(f"{src}: {len(got)} statements", file=sys.stderr)
        sources.append(source_value(src, args.base))
        for st in got:
            r = compact(st)
            key = (r["ns"], r["n"])
            if key in seen:
                continue
            seen.add(key)
            rows.append(r)
    if not rows:
        sys.exit("no context.chthonios.org/v1 Statements found in the inputs")


    created = args.created or dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    args.namespace = args.namespace or Counter(r["ns"] for r in rows).most_common(1)[0][0]
    stamp = re.sub(r"[^0-9]", "", created)[:12]
    view = args.name or f"view-{slug(args.title)}-{stamp[:8]}-{stamp[8:12]}"
    out = Path(args.out)
    args.document_path = args.document_path or f"/iac/documents/{args.namespace}/{out.name}"

    # A view with a stable name, regenerated from a namespace that already holds it: its earlier Statements
    # (and any Statements about those) are replaced by this rendering's, not shown twice.
    own = ref(args.namespace, "bibo.chthonios.org/v1", "Document", view)
    def is_own(end):
        return isinstance(end, dict) and all(end.get(k) == own[k] for k in ("namespace", "kind", "name"))
    old = {(r["ns"], r["n"]) for r in rows if is_own(r["s"])}
    if old:
        def about_old(r):
            s = r["s"]
            return isinstance(s, dict) and s.get("kind") == "Statement" and (s.get("namespace"), s.get("name")) in old
        rows = [r for r in rows if (r["ns"], r["n"]) not in old and not about_old(r)]
        print(f"replacing {len(old)} statements of the earlier {view}", file=sys.stderr)

    subj, resource, docs = self_statements(view, args, created, sources, rows)
    self_rows = [] if args.no_self else [compact(d) for d in docs]

    data = {"view": {"ref": subj, "title": args.title, "created": created, "description": args.description,
                     "sources": [s["value"] if isinstance(s, dict) else s for s in sources],
                     "documentPath": args.document_path,
                     "base": (args.link_base or urllib.parse.urlsplit(args.base).path or "").rstrip("/") or None,
                     "home": {"href": args.home, "label": args.home_label} if args.home else None,
                     "self": not args.no_self},
            "statements": rows + self_rows}
    if args.glossary:
        data["glossary"] = glossary(args.glossary, rows)
        print(f"glossary: {len(data['glossary'])} resources described", file=sys.stderr)

    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    vendor = "\n".join((ASSETS / "vendor" / f).read_text(encoding="utf-8").replace("</script", "<\\/script")
                       for f in VENDOR)
    page = (ASSETS / "template.html").read_text(encoding="utf-8")
    page = (page.replace("__VIEW_TITLE__", html.escape(args.title))
                .replace("/*__VENDOR__*/", vendor)
                .replace("/*__DATA__*/null", payload))
    out.write_text(page, encoding="utf-8")
    print(f"wrote {out} ({out.stat().st_size // 1024} KB): {len(rows)} statements + {len(self_rows)} about the view",
          file=sys.stderr)

    if args.emit:
        with open(args.emit, "w", encoding="utf-8") as f:
            f.write("# The view's own resource and Statements. Apply them, and upload the page to\n")
            f.write(f"# {args.document_path}, so the view is part of the graph it shows.\n")
            yaml.safe_dump_all([resource] + docs, f, sort_keys=False, allow_unicode=True,
                               explicit_start=True, width=1000)
        print(f"wrote {args.emit}", file=sys.stderr)


if __name__ == "__main__":
    main()
