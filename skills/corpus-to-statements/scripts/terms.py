#!/usr/bin/env python3
"""
Look up terms in the loaded reference vocabularies, and the properties a kind accepts.

Run from the chthonios-context repository root:

    .venv/bin/python -I .claude/skills/corpus-to-statements/scripts/terms.py search <word> [<word> ...] [--type class|property|individual] [--with FILE ...] [--limit N]
    .venv/bin/python -I .claude/skills/corpus-to-statements/scripts/terms.py get <prefix:name> [--with FILE ...]
    .venv/bin/python -I .claude/skills/corpus-to-statements/scripts/terms.py props <apiVersion> <Kind> [<group>]

search  every word must occur in the term's name, label, comment or definition (case-insensitive). Results are
        ranked: a word in the name beats one in a label, which beats one in a comment.
get     one term in full: its reference (copy it as-is into a Statement), types, domain, range, super-terms.
props   the spec groups and properties a kind's schema accepts (closed groups for every loaded vocabulary).

--with adds terms from your own files (new classes and properties in a corpus namespace) to the search.
Every reference printed is the exact {namespace, apiVersion, kind, name} the service holds. Never write one by hand.
"""
import argparse
import glob
import os
import sys

import yaml

TERM_FILES = ("classes.yaml", "properties.yaml", "instances.yaml")
CLASS_KINDS = {"Class", "Datatype"}
PROPERTY_HINT = "Property"


LOADER = getattr(yaml, "CSafeLoader", yaml.SafeLoader)


def docs(path):
    with open(path) as f:
        return [d for d in yaml.load_all(f, Loader=LOADER) if d]


def text(v):
    """A literal, a list of literals or a reference, as plain text."""
    if v is None:
        return ""
    if isinstance(v, list):
        return " | ".join(text(x) for x in v)
    if isinstance(v, dict):
        if "value" in v:
            return str(v["value"])
        if "name" in v:
            return curie(v)
        return str(v)
    return str(v)


def curie(ref):
    if isinstance(ref, list):
        return ", ".join(curie(r) for r in ref)
    if isinstance(ref, dict) and "name" in ref:
        return f"{ref.get('namespace', '?')}:{ref['name']}"
    return text(ref)


def ref_of(d):
    m = d["metadata"]
    return {"namespace": m.get("namespace"), "apiVersion": d["apiVersion"], "kind": d["kind"], "name": m["name"]}


def category(d):
    k = d["kind"]
    if k in CLASS_KINDS:
        return "class"
    if PROPERTY_HINT in k:
        return "property"
    return "individual"


def load_terms(extra):
    paths = sorted(p for f in TERM_FILES for p in glob.glob(f"*/{f}"))
    paths += [p for p in ("context/status.yaml",) if os.path.exists(p)] + extra
    out = []
    for p in paths:
        for d in docs(p):
            if "metadata" not in d or d.get("kind") in ("Namespace", "Statement", "Ontology"):
                continue
            spec = d.get("spec") or {}
            rdfs, skos = spec.get("rdfs") or {}, spec.get("skos") or {}
            out.append({
                "doc": d,
                "file": p,
                "name": d["metadata"]["name"],
                "curie": (d["metadata"].get("annotations") or {}).get("rdf.chthonios.org/curie")
                         or f"{d['metadata'].get('namespace')}:{d['metadata']['name']}",
                "label": text(rdfs.get("label")) + " " + text(skos.get("prefLabel")),
                "comment": text(rdfs.get("comment")) + " " + text(skos.get("definition")),
                "category": category(d),
            })
    return out


def show(t, full=False):
    d, spec = t["doc"], t["doc"].get("spec") or {}
    rdfs, rdf = spec.get("rdfs") or {}, spec.get("rdf") or {}
    r = ref_of(d)
    print(f"{t['curie']}  [{t['category']}, kind {d['kind']}]")
    print(f"  ref: {{ namespace: {r['namespace']}, apiVersion: {r['apiVersion']}, kind: {r['kind']}, name: {r['name']} }}")
    if t["label"].strip():
        print(f"  label: {t['label'].strip()}")
    for key in ("domain", "range", "subClassOf", "subPropertyOf"):
        if rdfs.get(key):
            print(f"  {key}: {curie(rdfs[key])}")
    if full and rdf.get("type"):
        print(f"  rdf:type: {curie(rdf['type'])}")
    c = t["comment"].strip()
    if c:
        print(f"  comment: {c if full else c[:220] + ('...' if len(c) > 220 else '')}")
    if full:
        print(f"  file: {t['file']}")


def cmd_search(a):
    words = [w.lower() for w in a.words]
    hits = []
    for t in load_terms(a.with_files):
        if a.type and t["category"] != a.type:
            continue
        fields = (t["name"].lower(), t["label"].lower(), t["comment"].lower())
        if not all(any(w in f for f in fields) for w in words):
            continue
        score = sum(3 if w in fields[0] else 2 if w in fields[1] else 1 for w in words)
        hits.append((-score, len(t["name"]), t["curie"], t))
    hits.sort(key=lambda h: h[:3])
    for h in hits[: a.limit]:
        show(h[3])
    print(f"-- {len(hits)} match(es){', showing ' + str(a.limit) if len(hits) > a.limit else ''}", file=sys.stderr)


def cmd_get(a):
    prefix, _, name = a.curie.partition(":")
    found = [t for t in load_terms(a.with_files)
             if t["curie"].lower() == a.curie.lower()
             or (t["doc"]["metadata"].get("namespace") == prefix and t["name"].lower() == name.lower())]
    if not found:
        sys.exit(f"no term {a.curie} is loaded. Search for an alternative, or propose a new term in your namespace.")
    for t in found:
        show(t, full=True)


def cmd_props(a):
    for p in glob.glob("*/CustomResourceDefinitions.yaml"):
        for d in docs(p):
            s = d.get("spec", {})
            if s.get("apiVersion") == a.api and s.get("kind") == a.kind:
                groups = s["schema"]["schema"]["properties"]["spec"].get("properties", {})
                for g, gs in sorted(groups.items()):
                    if a.group and g != a.group:
                        continue
                    props = sorted((gs.get("properties") or {}).keys())
                    if props:
                        print(f"{g}: {', '.join(props)}")
                return
    sys.exit(f"no kind {a.kind} in {a.api}. A context Statement takes no spec groups: use subject/predicate/object/context.")


def main():
    if not os.path.isdir("rdfs") or not os.path.isdir("default"):
        sys.exit("run from the chthonios-context repository root")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("search")
    s.add_argument("words", nargs="+")
    s.add_argument("--type", choices=["class", "property", "individual"])
    s.add_argument("--with", dest="with_files", action="append", default=[])
    s.add_argument("--limit", type=int, default=12)
    g = sub.add_parser("get")
    g.add_argument("curie")
    g.add_argument("--with", dest="with_files", action="append", default=[])
    p = sub.add_parser("props")
    p.add_argument("api")
    p.add_argument("kind")
    p.add_argument("group", nargs="?")
    a = ap.parse_args()
    {"search": cmd_search, "get": cmd_get, "props": cmd_props}[a.cmd](a)


if __name__ == "__main__":
    main()
