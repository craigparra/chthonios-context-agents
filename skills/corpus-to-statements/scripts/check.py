#!/usr/bin/env python3
"""
Check a corpus's draft resources and Statements before they're shown to the ontologist or applied.

Run from the corpus's workspace:

    python3 check.py --source source/<file> [--claims claims] resources.yaml statements.yaml [--base URL] [--offline] [--refresh]

The kinds, value schemas and terms come from the service (--base, then $CHTHONIOS_BASE, then
http://localhost:8080/iac), cached per server (chthonios_api.py). --offline uses only that cache, and makes no lookups
of unresolved references; --refresh rebuilds it.

Errors (exit 1):
  - a resource fails its kind's JSON schema (closed groups, domains, ranges, literal shapes)
  - a reference resolves to nothing (not a loaded term, not in the given files, not on the server), or has no
    apiVersion, or has the wrong one
  - two documents of one kind in one namespace whose names differ only in case (the service merges them),
    or a name over 128 characters
  - a bounded Statement whose subject or object is outside its predicate's rdfs:domain or rdfs:range: the nearest
    ones through rdfs:subPropertyOf; owl:unionOf is any-of; several rdfs:domain values are treated as any-of, like
    the kind schemas. Classes come from the kind, spec.rdf.type, and rdf:type Statements in the given files
  - a literal object whose datatype isn't the predicate's xsd range, or an xsd:date / gYear / gYearMonth / dateTime
    / integer / decimal value that doesn't parse
  - an asserted context Statement with no spec.context, no context.chthonios.org/evidence or
    context.chthonios.org/claim annotation, evidence that isn't verbatim in --source (whitespace and case
    normalised), or not exactly one status Statement
  - a status Statement (context:status) not named <statement>-status, not in its Statement's graph, or whose object
    isn't a skos Concept reference
  - with --claims: a claim annotation naming no claim, or a claim listing a Statement that doesn't exist
Warnings:
  - free-text predicate (an unbounded statement: a modelling gap to raise with the ontologist)
  - literal object over 160 characters (a sentence stored as a value, rather than modelled)
  - a Statement whose subject and object are the same resource
  - with --claims: a draft or accepted claim with no Statements

A status other than the core context:StatementStatus concepts (candidate, draft, accepted, published), such as an
organisation's gate, is warned about unless it's defined in the given files with a skos:broader chain to a core one.
Evidence is only checked to occur in the source, not to support the Statement: that's the review.
Evidence links (eval:supports, eval:refutes) need a graph but no evidence, claim or status of their own.
"""
import argparse
import functools
import glob
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import date, datetime

import yaml
from pathlib import Path
from jsonschema import Draft202012Validator
from referencing import Registry, Resource
from referencing.jsonschema import DRAFT202012

sys.path.insert(0, str(Path(__file__).resolve().parent))
from chthonios_api import base_url, cache_dir, load_catalogue  # noqa: E402

CTX = "context.chthonios.org/v1"
STATUS_PRED = ("context", "ObjectProperty", "status")
CORE_STATUSES = {"candidate", "draft", "accepted", "published"}
EVIDENCE, CLAIM = "context.chthonios.org/evidence", "context.chthonios.org/claim"
REF_KEYS = {"namespace", "apiVersion", "kind", "name"}
TOP = {"rdfs:Resource", "owl:Thing"}
LITERAL_TOPS = {"rdfs:Literal", "rdf:langString", "rdf:PlainLiteral", "rdf:HTML", "rdf:XMLLiteral", "rdf:JSON"}
RDF_TYPE = ("rdf", "type")
LOADER = getattr(yaml, "CSafeLoader", yaml.SafeLoader)
PARSERS = {
    "xsd:date": date.fromisoformat,
    "xsd:dateTime": lambda v: datetime.fromisoformat(v.replace("Z", "+00:00")),
    "xsd:gYear": lambda v: re.fullmatch(r"-?\d{4}", v) or int("x"),
    "xsd:gYearMonth": lambda v: date.fromisoformat(v + "-01"),
    "xsd:integer": int,
    "xsd:decimal": lambda v: float(v) if not isinstance(v, bool) else int("x"),
}


def docs(path):
    with open(path) as f:
        return [d for d in yaml.load_all(f, Loader=LOADER) if d]


def is_ref(v):
    return isinstance(v, dict) and "kind" in v and "name" in v and set(v) <= REF_KEYS


def refs_in(v, path=""):
    if is_ref(v):
        yield path, v
    elif isinstance(v, dict):
        for k, x in v.items():
            yield from refs_in(x, f"{path}.{k}" if path else k)
    elif isinstance(v, list):
        for i, x in enumerate(v):
            yield from refs_in(x, f"{path}[{i}]")


def key(ns, kind, name):
    return (ns or "", kind, name.lower())


def rkey(r):
    return key(r.get("namespace"), r["kind"], r["name"])


def norm(s):
    return re.sub(r"\s+", " ", s).strip().lower()


def curie_of(r):
    return f"{r.get('namespace')}:{r['name']}" if is_ref(r) else None


def classes_in(v):
    """Class CURIEs from a reference, a CURIE string, a list, or an embedded owl:unionOf."""
    if isinstance(v, list):
        return [c for x in v for c in classes_in(x)]
    if is_ref(v):
        return [curie_of(v)]
    if isinstance(v, str) and re.fullmatch(r"[a-z][\w-]*:[\w.-]+", v):
        return [v]
    if isinstance(v, dict):
        union = ((v.get("owl") or {}).get("unionOf") or {}).get("@list")
        if union:
            return classes_in(union)
    return []


def build_validators(cat):
    """A validator per kind, from the service's CustomResourceDefinitions and value schemas (ResourceSchemas)."""
    schemas = [d["spec"]["schema"] for d in cat["schemas"] if "schema" in (d.get("spec") or {})]
    crds = {(d["spec"]["apiVersion"], d["spec"]["kind"]): d["spec"]["schema"]["schema"]
            for d in cat["crds"] if ((d.get("spec") or {}).get("schema") or {}).get("schema")}
    reg = Registry().with_resources([(x["$id"], Resource.from_contents(x, default_specification=DRAFT202012)) for x in schemas + list(crds.values()) if "$id" in x])
    return {k: Draft202012Validator(x, registry=reg) for k, x in crds.items()}


class Ontology:
    """Just enough RDFS to check a Statement's predicate against its subject's and object's classes."""

    def __init__(self, terms, extra_docs, statements):
        self.supers, self.props, self.types, self.datatypes = defaultdict(set), {}, defaultdict(set), set()
        for t in terms:  # the service's terms (chthonios_api.build_terms): CURIE lists already
            c, kind = t["curie"], t["ref"]["kind"]
            if kind in ("Class", "Datatype"):
                self.supers[c] |= set(t["subClassOf"])
                if kind == "Datatype":
                    self.datatypes.add(c)
            if "Property" in kind:
                self.props[c.lower()] = {"domain": t["domain"], "range": t["range"], "super": t["subPropertyOf"]}
            self.types[c.lower()] |= set(t["types"])
        for d in extra_docs:
            m, spec = d.get("metadata") or {}, d.get("spec") or {}
            if "name" not in m:
                continue
            c = f"{m.get('namespace')}:{m['name']}"
            rdfs = spec.get("rdfs") or {}
            if d["kind"] in ("Class", "Datatype"):
                self.supers[c] |= set(classes_in(rdfs.get("subClassOf")))
                if d["kind"] == "Datatype":
                    self.datatypes.add(c)
            if "Property" in d["kind"]:
                self.props[c.lower()] = {"domain": classes_in(rdfs.get("domain")), "range": classes_in(rdfs.get("range")),
                                         "super": classes_in(rdfs.get("subPropertyOf"))}
            self.types[c.lower()] |= set(classes_in((spec.get("rdf") or {}).get("type")))
        for s in statements:  # rdf:type Statements count as types too
            p, subj = s["spec"].get("predicate"), s["spec"].get("subject")
            if is_ref(p) and (p.get("namespace"), p["name"]) == RDF_TYPE and is_ref(subj):
                self.types[curie_of(subj).lower()] |= set(classes_in(s["spec"].get("object")))

    def ancestors(self, c):
        seen, todo = set(), [c]
        while todo:
            x = todo.pop()
            if x and x not in seen:
                seen.add(x)
                todo += list(self.supers.get(x, ()))
        return seen | TOP

    def classes_of(self, r):
        group = r.get("apiVersion", "").split(".")[0]
        own = {f"{group}:{r['kind']}"} if group and group not in ("iac", "context") else set()
        own |= self.types.get(curie_of(r).lower(), set())
        return set().union(*(self.ancestors(c) for c in own)) if own else None

    def nearest(self, p, which):
        todo, seen = [p], set()
        while todo:
            q = todo.pop(0)
            if not q or q.lower() in seen or q.lower() not in self.props:
                continue
            seen.add(q.lower())
            t = self.props[q.lower()]
            if t[which]:
                return t[which]
            todo += t["super"]
        return []

    def is_literal_class(self, c):
        a = self.ancestors(c)
        return c in self.datatypes or c.startswith("xsd:") or bool(a & LITERAL_TOPS) or bool(a & self.datatypes)

    def check(self, s):
        p = curie_of(s.get("predicate"))
        if not p or p.lower() not in self.props:
            return []
        out = []
        dom = [c for c in self.nearest(p, "domain") if c not in TOP]
        subj = self.classes_of(s["subject"])
        if dom and subj is not None and not subj & set(dom):
            out.append(f"domain: {p} expects {' or '.join(dom)}; subject {curie_of(s['subject'])} is a "
                       f"{s['subject']['kind']}{' (' + ', '.join(sorted(self.types.get(curie_of(s['subject']).lower(), ()))) + ')' if self.types.get(curie_of(s['subject']).lower()) else ''}")
        rng = [c for c in self.nearest(p, "range") if c not in TOP]
        obj = s.get("object")
        if not rng:
            return out
        literal_range = all(self.is_literal_class(c) for c in rng)
        if is_ref(obj):
            oc = self.classes_of(obj)
            if literal_range:
                out.append(f"range: {p} takes a literal ({', '.join(rng)}); object is a reference")
            elif oc is not None and not oc & set(rng):
                out.append(f"range: {p} expects {' or '.join(rng)}; object {curie_of(obj)} is a {obj['kind']}")
        elif isinstance(obj, (str, int, float, bool)) or (isinstance(obj, dict) and "value" in obj):
            if not any(self.is_literal_class(c) for c in rng):
                out.append(f"range: {p} expects a resource ({' or '.join(rng)}); object is a literal")
            xsd = [c for c in rng if c.startswith("xsd:")]
            dt = obj.get("datatype") if isinstance(obj, dict) else None
            dt = curie_of(dt) if is_ref(dt) else dt
            if len(xsd) == 1 and dt and dt != xsd[0] and xsd[0] not in ("xsd:string",):
                out.append(f"datatype: {p} takes {xsd[0]}; object is {dt}")
        return out


def literal_problem(obj):
    if not (isinstance(obj, dict) and "value" in obj and obj.get("datatype")):
        return None
    dt = curie_of(obj["datatype"]) if is_ref(obj["datatype"]) else obj["datatype"]
    parse = PARSERS.get(dt)
    if not parse:
        return None
    try:
        parse(obj["value"] if dt in ("xsd:integer", "xsd:decimal") else str(obj["value"]))
    except (ValueError, TypeError):
        return f"literal {obj['value']!r} isn't a valid {dt}"
    return None


def on_server(base, r):
    ns = r.get("namespace")
    q = f"?apiVersion={urllib.parse.quote(r['apiVersion'])}" if r.get("apiVersion") else ""
    url = f"{base}/namespaces/{ns}/{r['kind']}/{r['name']}{q}" if ns else f"{base}/kinds/{r['kind']}/{r['name']}{q}"
    try:
        return urllib.request.urlopen(url, timeout=20).status == 200
    except (urllib.error.HTTPError, urllib.error.URLError):
        return False


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="+")
    ap.add_argument("--source", action="append", default=[], help="the corpus text the evidence must quote")
    ap.add_argument("--claims", help="the claims directory, to cross-check claim ids and Statement lists")
    ap.add_argument("--base", default=None, help="the iac API (default $CHTHONIOS_BASE or http://localhost:8080/iac)")
    ap.add_argument("--offline", action="store_true", help="use only the cached catalogue; don't look up unresolved references")
    ap.add_argument("--refresh", action="store_true", help="rebuild the cached catalogue")
    a = ap.parse_args(argv)
    a.base = base_url(a.base)
    if a.offline and not (cache_dir(a.base) / "catalogue.json").exists():
        sys.exit(f"--offline needs a cached catalogue for {a.base}: run once without --offline")
    cat = load_catalogue(a.base, a.refresh)

    errors, warnings = [], []
    mine = [(p, d) for p in a.files for d in docs(p)]
    known = {key(t["ref"]["namespace"], t["ref"]["kind"], t["ref"]["name"]): t["ref"]["apiVersion"] for t in cat["terms"]}
    seen_names = {}
    for p, d in mine:
        m = d.get("metadata") or {}
        k = key(m.get("namespace"), d["kind"], m["name"])
        if k in seen_names and seen_names[k] != m["name"]:
            errors.append(f"{d['kind']} {m.get('namespace')}/{m['name']}: differs only in case from {seen_names[k]} (the service merges them)")
        elif k in seen_names:
            errors.append(f"{d['kind']} {m.get('namespace')}/{m['name']}: defined twice")
        seen_names[k] = m["name"]
        if len(m["name"]) > 128:
            errors.append(f"{d['kind']} {m.get('namespace')}/{m['name'][:40]}...: name is {len(m['name'])} characters (max 128)")
        known[k] = d["apiVersion"]
    source = norm(" ".join(open(s).read() for s in a.source)) if a.source else None

    # 1. schemas
    validators = build_validators(cat)
    for p, d in mine:
        v = validators.get((d["apiVersion"], d["kind"]))
        name = f"{d['kind']} {d['metadata'].get('namespace')}/{d['metadata']['name']}"
        if v is None:
            if d["kind"] != "Namespace":
                errors.append(f"{name}: no kind {d['kind']} in {d['apiVersion']}")
            continue
        for e in sorted(v.iter_errors(d), key=lambda e: list(e.path))[:2]:
            errors.append(f"{name}: schema: {e.message[:160]} at {'/'.join(map(str, e.absolute_path))}")

    # 2. references
    cache = {}
    for p, d in mine:
        name = f"{d['kind']} {d['metadata'].get('namespace')}/{d['metadata']['name']}"
        for path, r in refs_in(d.get("spec") or {}):
            if not r.get("apiVersion"):
                errors.append(f"{name}: {path} has no apiVersion: {r}")
            k = rkey(r)
            if k in known:
                if r.get("apiVersion") and known[k] != r["apiVersion"]:
                    errors.append(f"{name}: {path} {r} is {known[k]}, not {r['apiVersion']}")
                continue
            if a.offline:
                errors.append(f"{name}: {path} unresolved (offline): {r}")
                continue
            ck = (k, r.get("apiVersion"))
            if ck not in cache:
                cache[ck] = on_server(a.base, r)
            if not cache[ck]:
                errors.append(f"{name}: {path} resolves to nothing: {r}")

    # 3. statement rules
    stmts = {d["metadata"]["name"].lower(): d for _, d in mine if d["apiVersion"] == CTX and d["kind"] == "Statement"}
    onto = Ontology(cat["terms"], [d for _, d in mine], list(stmts.values()))

    concepts = {curie_of({"namespace": d["metadata"].get("namespace"), "kind": "Concept", "name": d["metadata"]["name"]}).lower(): d
                for _, d in mine if d["kind"] == "Concept"}
    # the service's concepts (such as eval's gates): statuses whose broader chain may reach the core lifecycle
    for t in cat["terms"]:
        if t["ref"]["kind"] == "Concept" and t["broader"]:
            ns_ = lambda c: {"namespace": c.split(":", 1)[0], "kind": "Concept", "name": c.split(":", 1)[1]}
            concepts.setdefault(t["curie"].lower(), {"spec": {"skos": {"broader": [ns_(b) for b in t["broader"]]}}})

    def is_core_status(c, depth=0):
        if c.get("namespace") == "context" and c["name"] in CORE_STATUSES:
            return True
        d = concepts.get(curie_of(c).lower())
        broader = ((d or {}).get("spec") or {}).get("skos", {}).get("broader") if d else None
        return depth < 10 and any(is_core_status(b, depth + 1) for b in (broader if isinstance(broader, list) else [broader]) if is_ref(b))

    def is_status(s):
        pr = s.get("predicate")
        return is_ref(pr) and (pr.get("namespace"), pr["kind"], pr["name"]) == STATUS_PRED

    def is_eval_link(s):  # evidence links (eval mode): process Statements, not claims of the corpus
        pr = s.get("predicate")
        return is_ref(pr) and pr.get("namespace") == "eval" and pr["name"] in ("supports", "refutes")

    status_of = defaultdict(list)
    for n, d in stmts.items():
        s, label = d["spec"], f"Statement {d['metadata'].get('namespace')}/{d['metadata']['name']}"
        if not is_status(s):
            continue
        subj, obj = s.get("subject") or {}, s.get("object")
        if not (is_ref(obj) and obj.get("apiVersion") == "skos.chthonios.org/v1" and obj["kind"] == "Concept"):
            errors.append(f"{label}: status object {obj!r} isn't a skos Concept reference")
        elif not is_core_status(obj):
            warnings.append(f"{label}: status {curie_of(obj)} isn't a core status, and has no skos:broader chain to one in the given files")
        if subj.get("kind") != "Statement":
            errors.append(f"{label}: a status Statement's subject must be a Statement")
            continue
        target = stmts.get(subj["name"].lower())
        status_of[subj["name"].lower()].append(obj.get("name") if isinstance(obj, dict) else obj)
        if n != f"{subj['name'].lower()}-status":
            errors.append(f"{label}: should be named {subj['name']}-status")
        if target and target["spec"].get("context") != s.get("context"):
            errors.append(f"{label}: not in the same graph as {subj['name']}")

    counts, graphs, unbounded, claim_ids = Counter(), Counter(), 0, defaultdict(list)
    links = 0
    for n, d in stmts.items():
        s, m = d["spec"], d["metadata"]
        label = f"Statement {m.get('namespace')}/{m['name']}"
        if not s.get("context"):
            errors.append(f"{label}: no spec.context (every corpus Statement is bounded by a named graph)")
        else:
            graphs[s["context"]["name"] if isinstance(s["context"], dict) else s["context"]] += 1
        if is_status(s):
            continue
        if is_eval_link(s):
            links += 1
            continue
        st = status_of.get(n, [])
        if len(st) != 1:
            errors.append(f"{label}: {len(st)} status Statements (needs exactly one, named {m['name']}-status)")
        else:
            counts[st[0]] += 1
        ann = m.get("annotations") or {}
        ev = ann.get(EVIDENCE)
        if not ev:
            errors.append(f"{label}: no {EVIDENCE} annotation")
        elif source is not None and norm(ev) not in source:
            errors.append(f"{label}: evidence isn't verbatim in the source: {ev[:100]!r}")
        if not ann.get(CLAIM):
            errors.append(f"{label}: no {CLAIM} annotation")
        else:
            claim_ids[ann[CLAIM]].append(m["name"])
        if is_ref(s.get("subject")):
            errors += [f"{label}: {problem}" for problem in onto.check(s)]
        pred, obj = s.get("predicate"), s.get("object")
        if isinstance(pred, str):
            unbounded += 1
            warnings.append(f"{label}: free-text predicate {pred!r}")
        lp = literal_problem(obj)
        if lp:
            errors.append(f"{label}: {lp}")
        lit = obj if isinstance(obj, str) else obj.get("value") if isinstance(obj, dict) and "value" in obj else None
        if isinstance(lit, str) and len(lit) > 160:
            warnings.append(f"{label}: {len(lit)}-character literal object; model it rather than store the sentence")
        if is_ref(obj) and is_ref(s.get("subject")) and rkey(obj) == rkey(s["subject"]):
            warnings.append(f"{label}: subject and object are the same resource")

    # 4. claims
    claim_status = Counter()
    if a.claims:
        claims = {}
        for p in sorted(glob.glob(os.path.join(a.claims, "*.yaml"))):
            for c in (docs(p)[0].get("claims") or []) if docs(p) else []:
                claims[c["id"]] = c
        for cid, names in claim_ids.items():
            if cid not in claims:
                errors.append(f"claim {cid} (on {names[0]}) isn't in {a.claims}")
        for cid, c in claims.items():
            claim_status[c.get("status")] += 1
            for sn in c.get("statements") or []:
                if sn.lower() not in stmts:
                    errors.append(f"claim {cid} lists Statement {sn}, which doesn't exist")
            if c.get("status") in ("draft", "accepted") and not c.get("statements"):  # merged/deferred/skipped have none
                warnings.append(f"claim {cid} is {c.get('status')} but has no Statements")

    for w in warnings:
        print("WARN ", w)
    for e in errors:
        print("ERROR", e)
    asserted = sum(counts.values())
    print(f"\n{len(mine)} documents, {len(stmts)} Statements ({asserted} asserted, {len(stmts) - asserted - links} status, {links} evidence links)")
    print("by status:", dict(counts) or "-", "| unbounded predicates:", unbounded)
    print("by graph:", dict(graphs) or "-")
    if a.claims:
        print("claims by status:", dict(claim_status) or "-")
    print(f"{len(errors)} error(s), {len(warnings)} warning(s)")
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
