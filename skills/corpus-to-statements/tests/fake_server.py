"""A tiny chthonios stand-in for tests: serves canned list responses, like the iac API, from a dict of paths."""
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

CTX = "context.chthonios.org/v1"


def ref(ns, api, kind, name):
    return {"namespace": ns, "apiVersion": api, "kind": kind, "name": name}


def stmt(name, ns, s, p, o):
    return {"apiVersion": CTX, "kind": "Statement", "metadata": {"name": name, "namespace": ns},
            "spec": {"subject": s, "predicate": p, "object": o}}


RDF_TYPE = ref("rdf", "rdf.chthonios.org/v1", "Property", "type")
LABEL = ref("rdfs", "owl.chthonios.org/v1", "AnnotationProperty", "label")
COMMENT = ref("rdfs", "owl.chthonios.org/v1", "AnnotationProperty", "comment")
DOMAIN = ref("rdfs", "rdf.chthonios.org/v1", "Property", "domain")
RANGE = ref("rdfs", "rdf.chthonios.org/v1", "Property", "range")
OWL_CLASS = ref("owl", "rdfs.chthonios.org/v1", "Class", "Class")
OBJ_PROP = ref("owl", "rdfs.chthonios.org/v1", "Class", "ObjectProperty")
AGENT = ref("foaf", "owl.chthonios.org/v1", "Class", "Agent")
PERSON = ref("foaf", "owl.chthonios.org/v1", "Class", "Person")
KNOWS = ref("foaf", "owl.chthonios.org/v1", "ObjectProperty", "knows")
TITLE = ref("dcterms", "rdf.chthonios.org/v1", "Property", "title")
EN = lambda v: {"value": v, "language": "en"}

STATEMENTS = {
    "foaf": [
        stmt("a", "foaf", AGENT, RDF_TYPE, OWL_CLASS),
        stmt("b", "foaf", AGENT, LABEL, EN("Agent")),
        stmt("c", "foaf", PERSON, RDF_TYPE, OWL_CLASS),
        stmt("d", "foaf", PERSON, LABEL, EN("Person")),
        stmt("e", "foaf", KNOWS, RDF_TYPE, OBJ_PROP),
        stmt("f", "foaf", KNOWS, LABEL, EN("knows")),
        stmt("g", "foaf", KNOWS, COMMENT, EN("A person known by this person (indicating some level of reciprocated interaction).")),
        stmt("h", "foaf", KNOWS, DOMAIN, PERSON),
        stmt("i", "foaf", KNOWS, RANGE, PERSON),
    ],
    "dcterms": [
        stmt("j", "dcterms", TITLE, RDF_TYPE, ref("rdf", "rdfs.chthonios.org/v1", "Class", "Property")),
        stmt("k", "dcterms", TITLE, LABEL, EN("Title")),
        stmt("l", "dcterms", TITLE, COMMENT, EN("A name given to the resource.")),
    ],
}

PERSON_CRD = {
    "apiVersion": "iac.chthonios.org/v1", "kind": "CustomResourceDefinition",
    "metadata": {"name": "foaf-chthonios-org-v1-Person"},
    "spec": {"apiVersion": "foaf.chthonios.org/v1", "kind": "Person", "schema": {"schema": {
        "$id": "https://iac.chthonios.org/json-schemas/foaf-chthonios-org-v1-Person",
        "type": "object", "additionalProperties": False,
        "properties": {
            "apiVersion": {"const": "foaf.chthonios.org/v1"}, "kind": {"const": "Person"},
            "metadata": {"type": "object"},
            "spec": {"type": "object", "additionalProperties": False, "properties": {
                "foaf": {"type": "object", "additionalProperties": False,
                         "properties": {"name": {"type": "string"}, "knows": {"type": "object"}}},
                "dcterms": {"type": "object", "additionalProperties": False,
                            "properties": {"title": {"type": "string"}}},
            }},
        }}}},
}


STATEMENT_CRD = {
    "apiVersion": "iac.chthonios.org/v1", "kind": "CustomResourceDefinition",
    "metadata": {"name": "context-chthonios-org-v1-Statement"},
    "spec": {"apiVersion": CTX, "kind": "Statement", "schema": {"schema": {
        "$id": "https://iac.chthonios.org/json-schemas/context-chthonios-org-v1-Statement",
        "type": "object", "properties": {
            "apiVersion": {"const": CTX}, "kind": {"const": "Statement"}, "metadata": {"type": "object"},
            "spec": {"type": "object", "required": ["subject", "predicate", "object"], "additionalProperties": False,
                     "properties": {"subject": {"type": "object"}, "predicate": {"type": "object"}, "object": {},
                                    "context": {"type": "object"}}},
        }}}},
}


class Fake:
    """Serves GET /namespaces/<ns>/Statement and /kinds/<Kind> (with limit/offset); everything else is a 404."""

    def __init__(self, statements=None, kinds=None):
        self.statements = STATEMENTS if statements is None else statements
        self.kinds = {"CustomResourceDefinition": [PERSON_CRD, STATEMENT_CRD], "ResourceSchema": []} if kinds is None else kinds
        self.requests = []
        fake = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                u = urlparse(self.path)
                fake.requests.append(self.path)
                q = parse_qs(u.query)
                parts = u.path.split("/")[2:]  # after /iac
                items = None
                if len(parts) == 3 and parts[0] == "namespaces" and parts[2] == "Statement":
                    items = fake.statements.get(parts[1])
                elif len(parts) == 2 and parts[0] == "kinds":
                    items = fake.kinds.get(parts[1])
                if items is None:
                    self.send_response(404)
                    self.end_headers()
                    self.wfile.write(b'"not found"')
                    return
                off, lim = int(q.get("offset", ["0"])[0]), int(q.get("limit", ["25"])[0])
                page = items[off:off + lim]
                body = {"apiVersion": "iac.chthonios.org/v1", "kind": "ResourceList",
                        "metadata": {"count": len(items), "offset": off, "size": len(page),
                                     "continue": off + lim < len(items)},
                        "spec": {"items": page}}
                data = json.dumps(body).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(data)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}/iac"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()
