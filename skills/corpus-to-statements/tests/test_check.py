"""Run: .venv/bin/python -I -m unittest discover -s skills/corpus-to-statements/tests"""
import builtins
import io
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

import yaml

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "scripts"))

from fake_server import CTX, KNOWS, AGENT, Fake  # noqa: E402

PACK_FILES = ("classes.yaml", "properties.yaml", "instances.yaml", "CustomResourceDefinitions.yaml", "status.yaml",
              "gates.yaml", "ref-schemas.yaml", "schemas.yaml")
FOAF = "foaf.chthonios.org/v1"


def person(name, spec=None):
    return {"apiVersion": FOAF, "kind": "Person", "metadata": {"name": name, "namespace": "acme"},
            "spec": spec if spec is not None else {"foaf": {"name": name.title()}}}


def knows(obj):
    return {"apiVersion": CTX, "kind": "Statement", "metadata": {"name": f"alice-knows-{obj['name']}", "namespace": "acme"},
            "spec": {"subject": {"namespace": "acme", "apiVersion": FOAF, "kind": "Person", "name": "alice"},
                     "predicate": KNOWS, "object": obj}}


class CheckTest(unittest.TestCase):
    def setUp(self):
        self.fake = Fake()
        os.environ["XDG_CACHE_HOME"] = tempfile.mkdtemp()
        self.cwd = os.getcwd()
        os.chdir(tempfile.mkdtemp())

    def tearDown(self):
        os.chdir(self.cwd)
        self.fake.close()

    def run_check(self, docs):
        Path("draft.yaml").write_text(yaml.safe_dump_all(docs, sort_keys=False))
        import check
        out = io.StringIO()
        with redirect_stdout(out):
            try:
                check.main(["draft.yaml", "--base", self.fake.base])
            except SystemExit:
                pass
        return [l for l in out.getvalue().splitlines() if l.startswith("ERROR")]

    def test_valid_statement_passes(self):
        errs = self.run_check([person("alice"), person("bob"),
                               knows({"namespace": "acme", "apiVersion": FOAF, "kind": "Person", "name": "bob"})])
        self.assertEqual([e for e in errs if any(k in e for k in ("schema", "resolves", "range", "domain", "no kind"))], [])

    def test_unknown_property_fails(self):
        errs = self.run_check([person("alice", {"foaf": {"nmae": "Alice"}})])
        self.assertTrue(any("schema" in e and "nmae" in e for e in errs), errs)

    def test_dangling_reference_reported(self):
        errs = self.run_check([person("alice"),
                               knows({"namespace": "acme", "apiVersion": FOAF, "kind": "Person", "name": "carol"})])
        self.assertTrue(any("resolves to nothing" in e and "carol" in e for e in errs), errs)

    def test_range_checked_from_service(self):
        errs = self.run_check([person("alice"), knows(AGENT)])
        self.assertTrue(any("range: foaf:knows expects foaf:Person" in e for e in errs), errs)

    def test_no_pack_files_read(self):
        real_open = builtins.open

        def guarded(p, *a, **k):
            if str(p).endswith(PACK_FILES):
                raise AssertionError(f"read a pack file: {p}")
            return real_open(p, *a, **k)

        builtins.open = guarded
        try:
            errs = self.run_check([person("alice", {"foaf": {"nmae": "Alice"}})])
        finally:
            builtins.open = real_open
        self.assertTrue(errs)


if __name__ == "__main__":
    unittest.main()
