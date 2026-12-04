"""Tests for load.py. The Neo4j tests run only with NEO4J_TEST_URI and NEO4J_TEST_PASSWORD set, and write only to
namespaces starting zz-test-, which they delete. Run:
  NEO4J_TEST_URI=bolt://localhost:17687 NEO4J_TEST_PASSWORD=... \\
  .venv/bin/python -I .claude/skills/neo4j-export/scripts/test_load.py -v
"""
import contextlib
import io
import os
import sys
import tempfile
import unittest
from pathlib import Path

import yaml

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import load  # noqa: E402

SG = "context.chthonios.org/v1"
TEST_URI = os.environ.get("NEO4J_TEST_URI")
TEST_PASSWORD = os.environ.get("NEO4J_TEST_PASSWORD")


def ref(ns, kind, name, api="foaf.chthonios.org/v1"):
    return {"namespace": ns, "apiVersion": api, "kind": kind, "name": name}


LABEL = ref("rdfs", "Property", "label", "rdf.chthonios.org/v1")
COMMENT = ref("rdfs", "Property", "comment", "rdf.chthonios.org/v1")
KNOWS = ref("foaf", "ObjectProperty", "knows", "owl.chthonios.org/v1")


def st(ns, name, s, p, o):
    return {"apiVersion": SG, "kind": "Statement", "metadata": {"name": name, "namespace": ns},
            "spec": {"subject": s, "predicate": p, "object": o}}


def quiet(argv):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            code = load.main(argv)
        except SystemExit as e:
            code = e.code
    return code, out.getvalue() + err.getvalue()


class ArgsTest(unittest.TestCase):
    def test_replace_refuses_query(self):
        code, text = quiet(["--replace", "--dry-run",
                            "http://localhost:8080/iac/kinds/Statement?apiVersion=x&w=predicate = y"])
        self.assertEqual(code, 2)
        self.assertIn("--replace", text)


@unittest.skipUnless(TEST_URI and TEST_PASSWORD, "set NEO4J_TEST_URI and NEO4J_TEST_PASSWORD")
class Neo4jTest(unittest.TestCase):
    NS = ("zz-test-a", "zz-test-b")

    @classmethod
    def setUpClass(cls):
        from neo4j import GraphDatabase
        cls.driver = GraphDatabase.driver(TEST_URI, auth=("neo4j", TEST_PASSWORD))
        os.environ.update(NEO4J_URI=TEST_URI, NEO4J_PASSWORD=TEST_PASSWORD)

    @classmethod
    def tearDownClass(cls):
        cls.driver.close()

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.n = 0
        self.cypher("MATCH (n:Resource) WHERE n.namespace IN $ns DETACH DELETE n", ns=list(self.NS))

    tearDown = setUp

    def cypher(self, q, **params):
        with self.driver.session() as s:
            return [r.data() for r in s.run(q, **params)]

    def run_load(self, statements, *flags):
        self.n += 1
        path = Path(self.tmp.name) / f"in{self.n}.yaml"
        path.write_text(yaml.safe_dump_all(statements), encoding="utf-8")
        code, text = quiet([*flags, str(path)])
        self.assertEqual(code, 0, text)

    def prop(self, ns, name, p):
        rows = self.cypher(f"MATCH (n:Resource {{namespace: $ns, name: $name}}) RETURN n.`{p}` AS v",
                           ns=ns, name=name)
        v = rows[0]["v"] if rows else None  # an orphaned node is deleted
        return sorted(v) if v is not None else None

    def test_changed_literal_replaced(self):
        a, _ = self.NS
        x = ref(a, "Person", "x")
        self.run_load([st(a, "s1", x, LABEL, "Old")])
        self.run_load([st(a, "s1", x, LABEL, "New")])
        self.assertEqual(self.prop(a, "x", "rdfs:label"), ["New"])

    def test_replace_removes_deleted_literal(self):
        a, _ = self.NS
        x = ref(a, "Person", "x")
        self.run_load([st(a, "s1", x, LABEL, "L"), st(a, "s2", x, COMMENT, "C")])
        self.run_load([st(a, "s1", x, LABEL, "L")], "--replace")
        self.assertEqual(self.prop(a, "x", "rdfs:label"), ["L"])
        self.assertIsNone(self.prop(a, "x", "rdfs:comment"))

    def test_replace_keeps_other_namespace_literal(self):
        a, b = self.NS
        x = ref(a, "Person", "x")
        self.run_load([st(a, "s1", x, LABEL, "A"), st(b, "s1", x, LABEL, "B")])
        self.run_load([st(a, "s1", x, LABEL, "C")], "--replace")
        self.assertEqual(self.prop(a, "x", "rdfs:label"), ["B", "C"])

    def test_literal_moves_with_changed_subject(self):
        a, _ = self.NS
        self.run_load([st(a, "s1", ref(a, "Person", "x"), LABEL, "L")])
        self.run_load([st(a, "s1", ref(a, "Person", "y"), LABEL, "L")])
        self.assertIsNone(self.prop(a, "x", "rdfs:label"))
        self.assertEqual(self.prop(a, "y", "rdfs:label"), ["L"])

    def test_replace_removes_orphans(self):
        a, _ = self.NS
        x, y, z = (ref(a, "Person", n) for n in "xyz")
        self.run_load([st(a, "s1", x, KNOWS, y)])
        self.run_load([st(a, "s1", x, KNOWS, z)], "--replace")
        names = [r["n"] for r in self.cypher(
            "MATCH (n:Resource {namespace: $ns}) WHERE n.kind = 'Person' RETURN n.name AS n ORDER BY n", ns=a)]
        self.assertEqual(names, ["x", "z"])


if __name__ == "__main__":
    unittest.main()
