"""Map context.chthonios.org/v1 Statements to Neo4j rows (graph shape C).

Every referenced resource is a node keyed by uid = apiVersion/namespace/kind/name. Every Statement is a node too
(the node a reference to it resolves to), linked to its subject, predicate, object and context. A Statement with a
reference object is also a direct relationship typed by the predicate's curie. A literal object is also a value in
a list property, named by the predicate's curie, on the subject node. Pure: no I/O, no driver.
"""
import datetime
import json
import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

STATEMENT_GROUP = "context.chthonios.org/v1"
REL_TYPE = re.compile(r"^[A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+$")
LABEL = re.compile(r"^[A-Za-z][A-Za-z0-9_]*$")


def uid(ref: dict) -> str:
    """apiVersion/namespace/kind/name. The reference schema requires only kind and name: a missing part is empty."""
    return f"{ref.get('apiVersion', '')}/{ref.get('namespace', '')}/{ref['kind']}/{ref['name']}"


def curie(ref: dict) -> str:
    return f"{ref.get('namespace', '')}:{ref['name']}"


def is_ref(obj) -> bool:
    return isinstance(obj, dict) and "kind" in obj and "name" in obj


def literal_text(value) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (datetime.date, datetime.datetime)):  # yaml.safe_load reads unquoted dates as these
        return value.isoformat()
    return str(value)


def statement_ref(st: dict) -> dict:
    md = st["metadata"]
    return {"namespace": md["namespace"], "apiVersion": STATEMENT_GROUP, "kind": "Statement", "name": md["name"]}


def dedupe(statements: list) -> list:
    seen = set()
    out = []
    for st in statements:
        md = st.get("metadata") or {}
        key = (md.get("namespace"), md.get("name"))
        if key not in seen:
            seen.add(key)
            out.append(st)
    return out


@dataclass
class Rows:
    resources: Dict[str, dict] = field(default_factory=dict)
    statements: List[dict] = field(default_factory=list)
    rels: Dict[str, List[dict]] = field(default_factory=dict)
    literals: Dict[str, List[dict]] = field(default_factory=dict)
    skipped: List[Tuple[str, str]] = field(default_factory=list)

    def resource(self, ref: dict) -> str:
        key = uid(ref)
        if key not in self.resources:
            self.resources[key] = {"uid": key, "namespace": ref.get("namespace", ""),
                                   "apiVersion": ref.get("apiVersion", ""),
                                   "kind": ref["kind"], "name": ref["name"], "curie": curie(ref)}
        return key


def build_rows(statements: list, loaded_at: str) -> Rows:
    rows = Rows()
    seen_literals = set()
    for st in statements:
        spec = st.get("spec") or {}
        ns = st["metadata"]["namespace"]
        st_uid = rows.resource(statement_ref(st))
        s_uid = rows.resource(spec["subject"])
        pred = spec["predicate"]
        if is_ref(pred):  # the schema also allows free text, such as a CURIE of a vocabulary not loaded here
            p_uid, p_curie = rows.resource(pred), curie(pred)
        else:
            p_uid, p_curie = None, str(pred)
        obj = spec.get("object")
        ctx = spec.get("context")

        row = {"uid": st_uid, "predicate": p_curie, "object_kind": None, "value": None, "datatype": None,
               "language": None, "object_json": None, "context_text": None, "loaded_at": loaded_at,
               "subject_uid": s_uid, "predicate_uid": p_uid, "object_uid": None, "context_uid": None}

        if is_ref(ctx):
            row["context_uid"] = rows.resource(ctx)
        elif isinstance(ctx, str):
            row["context_text"] = ctx
        rel_context = row["context_uid"] or row["context_text"]

        literal: Optional[str] = None
        if is_ref(obj):
            row["object_kind"] = "ref"
            row["object_uid"] = rows.resource(obj)
        elif isinstance(obj, dict) and "value" in obj:
            row["object_kind"] = "literal"
            row["value"] = literal = literal_text(obj["value"])
            row["datatype"] = obj.get("datatype")
            row["language"] = obj.get("language")
        elif isinstance(obj, (str, int, float, bool, datetime.date)):
            row["object_kind"] = "literal"
            row["value"] = literal = literal_text(obj)
        else:
            row["object_kind"] = "blank"
            row["object_json"] = json.dumps(obj, sort_keys=True, separators=(",", ":"))
        rows.statements.append(row)

        if not REL_TYPE.match(p_curie):
            rows.skipped.append((st_uid, f"predicate {p_curie!r} is not a valid relationship type"))
            continue
        if row["object_uid"]:
            rows.rels.setdefault(p_curie, []).append({"start": s_uid, "end": row["object_uid"], "statement": st_uid,
                                                      "namespace": ns, "context": rel_context})
        elif literal is not None and (s_uid, p_curie, literal) not in seen_literals:
            seen_literals.add((s_uid, p_curie, literal))
            rows.literals.setdefault(p_curie, []).append({"uid": s_uid, "value": literal})
    return rows
