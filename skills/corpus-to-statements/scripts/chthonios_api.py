"""
A small client for the chthonios iac API, shared by terms.py and check.py. Everything about the vocabularies comes
from the service, never from files: terms from the reference namespaces' Statements (the way the MCP server builds
its catalogue), kinds from the CustomResourceDefinitions, value schemas from the ResourceSchemas. It's cached per
server and set of reference namespaces under $XDG_CACHE_HOME/chthonios-context-agents/ (default ~/.cache), rebuilt
when older than $CHTHONIOS_CACHE_TTL_HOURS (default 24); --refresh rebuilds it now. A server with no context pack (or
a wrong base URL) is an error, never an empty catalogue.

The server: --base, then $CHTHONIOS_BASE, then http://localhost:8080/iac. The reference namespaces:
$CHTHONIOS_REFERENCE_NAMESPACES (comma-separated), or REFERENCE_NAMESPACES.
"""
import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

DEFAULT_BASE = "http://localhost:8080/iac"
CTX = "context.chthonios.org/v1"
IAC = "iac.chthonios.org/v1"
PAGE = 1000
REFERENCE_NAMESPACES = (
    "context", "rdfs", "rdf", "dcam", "dc", "dcterms", "dcmitype", "xsd", "owl", "skos", "skosxl", "foaf", "vann",
    "prov", "time", "vcard", "org", "dcat", "rfc", "bcp14", "bibo", "eval", "oslc", "oslc-rm", "oslc-qm", "oslc-cm",
    "oslc-config", "sdlc",
)
# predicate ns:name -> term field
LIST_FIELDS = {"rdf:type": "types", "rdfs:domain": "domain", "rdfs:range": "range", "rdfs:subClassOf": "subClassOf",
               "rdfs:subPropertyOf": "subPropertyOf", "skos:broader": "broader", "skos:inScheme": "inScheme"}
TEXT_FIELDS = {"rdfs:label": "label", "skos:prefLabel": "label", "rdfs:comment": "comment",
               "skos:definition": "definition"}
CATALOGUE_VERSION = 2
DEFAULT_TTL_HOURS = 24


def base_url(arg=None):
    return (arg or os.environ.get("CHTHONIOS_BASE") or DEFAULT_BASE).rstrip("/")


def reference_namespaces():
    env = os.environ.get("CHTHONIOS_REFERENCE_NAMESPACES")
    return tuple(n.strip() for n in env.split(",") if n.strip()) if env else REFERENCE_NAMESPACES


def get_json(base, path, params=None):
    q = ("?" + urllib.parse.urlencode(params)) if params else ""
    with urllib.request.urlopen(f"{base}{path}{q}", timeout=120) as r:
        return json.load(r)


def list_all(base, path, params=None):
    """Every item of a list, a page at a time. A 404 (no such namespace or kind) is an empty list."""
    out, offset = [], 0
    while True:
        try:
            body = get_json(base, path, {**(params or {}), "limit": PAGE, "offset": offset})
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return out
            raise
        items = (body.get("spec") or {}).get("items") or []
        out += items
        if len(items) < PAGE:
            return out
        offset += PAGE


def cache_dir(base):
    root = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache")
    key = base + "\n" + ",".join(sorted(reference_namespaces()))
    return root / "chthonios-context-agents" / hashlib.sha256(key.encode()).hexdigest()[:16]


def is_ref(v):
    return isinstance(v, dict) and "name" in v and "kind" in v


def curie(r):
    return f"{r.get('namespace', '?')}:{r['name']}" if is_ref(r) else str(r)


def _text(o):
    if isinstance(o, dict) and "value" in o:
        return str(o["value"]), o.get("language") or ""
    return (o, "") if isinstance(o, str) else None


def build_terms(statements):
    """Terms from Statements: one per subject, with its types, labels, comments, domain, range and super-terms."""
    terms, langs = {}, {}
    for st in statements:
        spec = st.get("spec") or {}
        s, p, o = spec.get("subject"), spec.get("predicate"), spec.get("object")
        if not (is_ref(s) and is_ref(p)) or s.get("kind") in ("Statement", "Namespace"):
            continue
        k = "|".join(str(s.get(x)) for x in ("namespace", "apiVersion", "kind", "name"))
        t = terms.setdefault(k, {"ref": {x: s.get(x) for x in ("namespace", "apiVersion", "kind", "name")},
                                 "curie": curie(s), "label": "", "comment": "", "definition": "",
                                 **{f: [] for f in set(LIST_FIELDS.values())}})
        pc = curie(p)
        if pc in LIST_FIELDS and is_ref(o):
            t[LIST_FIELDS[pc]].append(curie(o))
        elif pc in TEXT_FIELDS:
            tx = _text(o)
            if tx:
                field, rank = TEXT_FIELDS[pc], {"en": 0, "": 1}.get(tx[1], 2)
                if rank < langs.get((k, field), 3):
                    t[field], langs[(k, field)] = tx[0], rank
    return list(terms.values())


def load_catalogue(base, refresh=False):
    """{"terms": [...], "crds": [...], "schemas": [...]} for the server, from the cache when it's there."""
    f = cache_dir(base) / "catalogue.json"
    ttl = float(os.environ.get("CHTHONIOS_CACHE_TTL_HOURS") or DEFAULT_TTL_HOURS) * 3600
    if not refresh and f.exists():
        try:
            cat = json.loads(f.read_text())
        except ValueError:
            cat = {}
        if cat.get("version") == CATALOGUE_VERSION and time.time() - cat.get("builtAt", 0) < ttl:
            return cat
    statements = []
    for ns in reference_namespaces():
        statements += list_all(base, f"/namespaces/{urllib.parse.quote(ns)}/Statement", {"apiVersion": CTX})
    cat = {"version": CATALOGUE_VERSION, "base": base, "builtAt": time.time(), "terms": build_terms(statements),
           "crds": list_all(base, "/kinds/CustomResourceDefinition", {"apiVersion": IAC}),
           "schemas": list_all(base, "/kinds/ResourceSchema", {"apiVersion": IAC})}
    if not cat["terms"] or not cat["crds"]:
        sys.exit(f"no context pack at {base}: {len(cat['terms'])} terms in the reference namespaces, {len(cat['crds'])} kinds. "
                 "Check the base URL (it ends in /iac) and that the pack is loaded.")
    f.parent.mkdir(parents=True, exist_ok=True)
    tmp = f.with_suffix(".tmp")
    tmp.write_text(json.dumps(cat))
    tmp.replace(f)
    return cat
