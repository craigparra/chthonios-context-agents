"""Tests for mapping.py. Run: .venv/bin/python -I skills/neo4j-export/scripts/test_mapping.py -v"""
import json
import re
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
FIXTURES = HERE / "fixtures"  # three vocabularies' generated Statements (vann, dcam, bcp14), copied from the context pack
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parents[1] / "graph-view/scripts"))

from mapping import LABEL, build_rows, curie, dedupe, uid  # noqa: E402

SG = "context.chthonios.org/v1"
NOW = "2026-12-04T00:00:00Z"


def ref(ns, api, kind, name):
    return {"namespace": ns, "apiVersion": api, "kind": kind, "name": name}


FOAF_PERSON = ref("foaf", "owl.chthonios.org/v1", "Class", "Person")
OWL_CLASS = ref("owl", "rdfs.chthonios.org/v1", "Class", "Class")
RDF_TYPE = ref("rdf", "rdf.chthonios.org/v1", "Property", "type")
RDFS_LABEL = ref("rdfs", "rdf.chthonios.org/v1", "Property", "label")


def st(name, s, p, o, ns="foaf", context=None):
    spec = {"subject": s, "predicate": p, "object": o}
    if context is not None:
        spec["context"] = context
    return {"apiVersion": SG, "kind": "Statement",
            "metadata": {"name": name, "namespace": ns}, "spec": spec}


def suid(ns, name):
    return f"{SG}/{ns}/Statement/{name}"


class MappingTest(unittest.TestCase):
    def test_uid_and_curie(self):
        r = ref("owl", "rdfs.chthonios.org/v1", "Class", "Ontology")
        self.assertEqual(uid(r), "rdfs.chthonios.org/v1/owl/Class/Ontology")
        self.assertEqual(curie(r), "owl:Ontology")

    def test_ref_object_makes_rel(self):
        rows = build_rows([st("a", FOAF_PERSON, RDF_TYPE, OWL_CLASS)], NOW)
        self.assertEqual(rows.rels["rdf:type"], [{
            "start": uid(FOAF_PERSON), "end": uid(OWL_CLASS),
            "statement": suid("foaf", "a"), "namespace": "foaf", "context": None}])
        s = rows.statements[0]
        self.assertEqual(s["object_kind"], "ref")
        self.assertEqual(s["object_uid"], uid(OWL_CLASS))
        self.assertEqual(s["subject_uid"], uid(FOAF_PERSON))
        self.assertEqual(s["predicate_uid"], uid(RDF_TYPE))
        self.assertEqual(s["predicate"], "rdf:type")
        self.assertEqual(s["loaded_at"], NOW)

    def test_literal_object(self):
        rows = build_rows([st("a", FOAF_PERSON, RDFS_LABEL, {"value": "x", "language": "en"})], NOW)
        self.assertEqual(rows.rels, {})
        self.assertEqual(rows.literals["rdfs:label"], [{"uid": uid(FOAF_PERSON), "value": "x"}])
        s = rows.statements[0]
        self.assertEqual((s["object_kind"], s["value"], s["language"], s["datatype"]),
                         ("literal", "x", "en", None))
        for v, text in (("plain", "plain"), (True, "true"), (3, "3")):
            rows = build_rows([st("b", FOAF_PERSON, RDFS_LABEL, v)], NOW)
            self.assertEqual(rows.statements[0]["object_kind"], "literal")
            self.assertEqual(rows.literals["rdfs:label"][0]["value"], text)

    def test_blank_object(self):
        obj = {"owl": {"unionOf": {"@list": ["rdf:List"]}}}
        rows = build_rows([st("a", FOAF_PERSON, RDF_TYPE, obj)], NOW)
        s = rows.statements[0]
        self.assertEqual(s["object_kind"], "blank")
        self.assertEqual(json.loads(s["object_json"]), obj)
        self.assertEqual(rows.rels, {})
        self.assertEqual(rows.literals, {})

    def test_statement_reference_is_statement_uid(self):
        a = st("a", FOAF_PERSON, RDF_TYPE, OWL_CLASS)
        b = st("b", ref("foaf", SG, "Statement", "a"), RDFS_LABEL, "about a")
        rows = build_rows([a, b], NOW)
        sb = [s for s in rows.statements if s["uid"] == suid("foaf", "b")][0]
        self.assertEqual(sb["subject_uid"], suid("foaf", "a"))
        self.assertEqual(len([u for u in rows.resources if u == suid("foaf", "a")]), 1)
        # resources: Person, Class, type, label, statement a, statement b
        self.assertEqual(len(rows.resources), 6)

    def test_same_name_different_group_distinct(self):
        rdfs_class = ref("rdfs", "rdfs.chthonios.org/v1", "Class", "Class")
        owl_class = ref("rdfs", "owl.chthonios.org/v1", "Class", "Class")
        rows = build_rows([st("a", FOAF_PERSON, RDF_TYPE, rdfs_class),
                           st("b", FOAF_PERSON, RDF_TYPE, owl_class)], NOW)
        self.assertIn(uid(rdfs_class), rows.resources)
        self.assertIn(uid(owl_class), rows.resources)
        self.assertNotEqual(uid(rdfs_class), uid(owl_class))

    def test_context_ref_and_text(self):
        g = ref("acme", "owl.chthonios.org/v1", "Graph", "g1")
        rows = build_rows([st("a", FOAF_PERSON, RDF_TYPE, OWL_CLASS, context=g)], NOW)
        self.assertEqual(rows.statements[0]["context_uid"], uid(g))
        self.assertIsNone(rows.statements[0]["context_text"])
        self.assertEqual(rows.rels["rdf:type"][0]["context"], uid(g))
        self.assertIn(uid(g), rows.resources)
        rows = build_rows([st("a", FOAF_PERSON, RDF_TYPE, OWL_CLASS, context="a note")], NOW)
        self.assertEqual(rows.statements[0]["context_text"], "a note")
        self.assertIsNone(rows.statements[0]["context_uid"])
        self.assertEqual(rows.rels["rdf:type"][0]["context"], "a note")

    def test_bad_predicate_skipped(self):
        bad = ref("foaf", "rdf.chthonios.org/v1", "Property", "bad name")
        rows = build_rows([st("a", FOAF_PERSON, bad, OWL_CLASS),
                           st("b", FOAF_PERSON, bad, "lit")], NOW)
        self.assertEqual(rows.rels, {})
        self.assertEqual(rows.literals, {})
        self.assertEqual([u for u, _ in rows.skipped], [suid("foaf", "a"), suid("foaf", "b")])
        self.assertEqual(len(rows.statements), 2)

    def test_free_text_predicate(self):
        rows = build_rows([st("a", FOAF_PERSON, "vs:term_status", "stable"),
                           st("b", FOAF_PERSON, "schema:rangeIncludes", OWL_CLASS),
                           st("c", FOAF_PERSON, "is related to", OWL_CLASS)], NOW)
        a, b, c = rows.statements
        self.assertEqual((a["predicate"], a["predicate_uid"]), ("vs:term_status", None))
        self.assertEqual(rows.literals["vs:term_status"], [{"uid": uid(FOAF_PERSON), "value": "stable"}])
        self.assertEqual(rows.rels["schema:rangeIncludes"][0]["statement"], suid("foaf", "b"))
        self.assertEqual([u for u, _ in rows.skipped], [suid("foaf", "c")])
        # no resource node for a free-text predicate
        self.assertEqual(len(rows.resources), 5)

    def test_reference_without_api_version(self):
        # The reference schema requires only kind and name.
        r = {"namespace": "context", "kind": "Resource", "name": "craig-parra"}
        self.assertEqual(uid(r), "/context/Resource/craig-parra")
        self.assertEqual(uid({"kind": "Resource", "name": "x"}), "//Resource/x")
        rows = build_rows([st("a", r, "is married to", {"kind": "Resource", "name": "x"}, ns="context")], NOW)
        s = rows.statements[0]
        self.assertEqual((s["subject_uid"], s["object_uid"], s["object_kind"]),
                         ("/context/Resource/craig-parra", "//Resource/x", "ref"))
        self.assertEqual(rows.resources["/context/Resource/craig-parra"]["apiVersion"], "")

    def test_date_literal(self):
        # yaml.safe_load turns an unquoted 2004-01-01 into a date
        import datetime
        rows = build_rows([st("a", FOAF_PERSON, RDFS_LABEL, datetime.date(2004, 1, 1)),
                           st("b", FOAF_PERSON, RDFS_LABEL, {"value": datetime.datetime(2004, 1, 1, 12, 0)})], NOW)
        self.assertEqual([s["object_kind"] for s in rows.statements], ["literal", "literal"])
        self.assertEqual([s["value"] for s in rows.statements], ["2004-01-01", "2004-01-01T12:00:00"])

    def test_kind_label_validated(self):
        self.assertTrue(LABEL.match("Class"))
        self.assertFalse(LABEL.match("Bad-Kind"))
        self.assertFalse(LABEL.match("X`) DETACH DELETE n //"))

    def test_literal_values_deduplicated(self):
        rows = build_rows([st("a", FOAF_PERSON, RDFS_LABEL, "Person"),
                           st("b", FOAF_PERSON, RDFS_LABEL, {"value": "Person", "language": "en"})], NOW)
        self.assertEqual(rows.literals["rdfs:label"], [{"uid": uid(FOAF_PERSON), "value": "Person"}])

    def test_dedupe_by_namespace_and_name(self):
        first = st("a", FOAF_PERSON, RDF_TYPE, OWL_CLASS)
        second = st("a", FOAF_PERSON, RDFS_LABEL, "other")
        other_ns = st("a", FOAF_PERSON, RDF_TYPE, OWL_CLASS, ns="acme")
        out = dedupe([first, second, other_ns])
        self.assertEqual(out, [first, other_ns])

    def test_real_files_parse(self):
        from render import load
        files = sorted(FIXTURES.glob("*/statements.yaml"))
        self.assertEqual(len(files), 3)
        expected = sum(len(re.findall(r"(?m)^kind: Statement$", f.read_text(encoding="utf-8"))) for f in files)
        statements = []
        for f in files:
            statements.extend(load(str(f)))
        rows = build_rows(dedupe(statements), NOW)
        self.assertEqual(len(rows.statements), expected)
        self.assertEqual(rows.skipped, [])


if __name__ == "__main__":
    unittest.main()
