#!/usr/bin/env python3
"""
Look up terms in the reference vocabularies a chthonios service holds, and the properties a kind accepts.

    python3 terms.py [--base URL] [--refresh] search <word> [<word> ...] [--type class|property|individual] [--with FILE ...] [--limit N]
    python3 terms.py [--base URL] [--refresh] get <prefix:name> [--with FILE ...]
    python3 terms.py [--base URL] [--refresh] props <apiVersion> <Kind> [<group>]

search  every word must occur in the term's name, label, comment or definition (case-insensitive). Results are
        ranked: a word in the name beats one in a label, which beats one in a comment.
get     one term in full: its reference (copy it as-is into a Statement), types, domain, range, super-terms.
props   the spec groups and properties a kind's schema accepts (closed groups for every loaded vocabulary).

Everything comes from the service (--base, then $CHTHONIOS_BASE, then http://localhost:8080/iac), cached per server
(chthonios_api.py); --refresh rebuilds the cache. Run it from anywhere. --with adds terms from your own files (new
classes and properties in a corpus namespace) to the search. Every reference printed is the exact
{namespace, apiVersion, kind, name} the service holds. Never write one by hand.
"""
import argparse
import sys
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parent))
from chthonios_api import base_url, load_catalogue  # noqa: E402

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
            return f"{v.get('namespace', '?')}:{v['name']}"
        return str(v)
    return str(v)


def category(kind):
    if kind in CLASS_KINDS:
        return "class"
    return "property" if PROPERTY_HINT in kind else "individual"


def from_file(d, path):
    """A term from one of your own resources (--with)."""
    m, spec = d["metadata"], d.get("spec") or {}
    rdfs, skos = spec.get("rdfs") or {}, spec.get("skos") or {}
    lst = lambda v: [text(x) for x in (v if isinstance(v, list) else [v])] if v else []
    return {"ref": {"namespace": m.get("namespace"), "apiVersion": d["apiVersion"], "kind": d["kind"], "name": m["name"]},
            "curie": f"{m.get('namespace')}:{m['name']}", "label": text(rdfs.get("label")) or text(skos.get("prefLabel")),
            "comment": text(rdfs.get("comment")), "definition": text(skos.get("definition")),
            "types": lst((spec.get("rdf") or {}).get("type")), "domain": lst(rdfs.get("domain")),
            "range": lst(rdfs.get("range")), "subClassOf": lst(rdfs.get("subClassOf")),
            "subPropertyOf": lst(rdfs.get("subPropertyOf")), "broader": lst(skos.get("broader")),
            "inScheme": lst(skos.get("inScheme")), "file": path}


def load_terms(a):
    out = list(load_catalogue(a.base, a.refresh)["terms"])
    for p in getattr(a, "with_files", []):
        out += [from_file(d, p) for d in docs(p)
                if "metadata" in d and d.get("kind") not in ("Namespace", "Statement", "Ontology")]
    for t in out:
        t["category"] = category(t["ref"]["kind"])
        t["name"] = t["ref"]["name"]
    return out


def show(t, full=False):
    r = t["ref"]
    print(f"{t['curie']}  [{t['category']}, kind {r['kind']}]")
    print(f"  ref: {{ namespace: {r['namespace']}, apiVersion: {r['apiVersion']}, kind: {r['kind']}, name: {r['name']} }}")
    if t["label"].strip():
        print(f"  label: {t['label'].strip()}")
    for key in ("domain", "range", "subClassOf", "subPropertyOf", "broader", "inScheme"):
        if t.get(key):
            print(f"  {key}: {', '.join(t[key])}")
    if full and t.get("types"):
        print(f"  rdf:type: {', '.join(t['types'])}")
    c = (t["comment"] + " " + t["definition"]).strip()
    if c:
        print(f"  comment: {c if full else c[:220] + ('...' if len(c) > 220 else '')}")
    if full and t.get("file"):
        print(f"  file: {t['file']}")


def cmd_search(a):
    words = [w.lower() for w in a.words]
    hits = []
    for t in load_terms(a):
        if a.type and t["category"] != a.type:
            continue
        fields = (t["name"].lower(), t["label"].lower(), (t["comment"] + " " + t["definition"]).lower())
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
    found = [t for t in load_terms(a)
             if t["curie"].lower() == a.curie.lower()
             or (t["ref"]["namespace"] == prefix and t["name"].lower() == name.lower())]
    if not found:
        sys.exit(f"no term {a.curie} is loaded. Search for an alternative, or propose a new term in your namespace.")
    for t in found:
        show(t, full=True)


def cmd_props(a):
    for d in load_catalogue(a.base, a.refresh)["crds"]:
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


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base", default=None, help="the iac API (default $CHTHONIOS_BASE or http://localhost:8080/iac)")
    ap.add_argument("--refresh", action="store_true", help="rebuild the cached catalogue")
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
    a = ap.parse_args(argv)
    a.base = base_url(a.base)
    {"search": cmd_search, "get": cmd_get, "props": cmd_props}[a.cmd](a)


if __name__ == "__main__":
    main()
