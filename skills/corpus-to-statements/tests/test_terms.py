"""Run: python3 -m unittest discover -s skills/corpus-to-statements/tests"""
import builtins
import io
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout, redirect_stderr
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "scripts"))

from fake_server import Fake  # noqa: E402

PACK_FILES = ("classes.yaml", "properties.yaml", "instances.yaml", "CustomResourceDefinitions.yaml", "status.yaml")


class TermsTest(unittest.TestCase):
    def setUp(self):
        self.fake = Fake()
        self.cache = tempfile.mkdtemp()
        os.environ["XDG_CACHE_HOME"] = self.cache
        self.cwd = os.getcwd()
        os.chdir(tempfile.mkdtemp())  # an empty workspace: no pack files anywhere near

    def tearDown(self):
        os.chdir(self.cwd)
        self.fake.close()

    def run_terms(self, *argv):
        import terms
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            try:
                terms.main(["--base", self.fake.base, *argv])
            except SystemExit as e:
                if e.code not in (0, None):
                    raise
        return out.getvalue()

    def test_search_finds_property(self):
        out = self.run_terms("search", "known")
        self.assertIn("foaf:knows  [property, kind ObjectProperty]", out)

    def test_get_prints_reference(self):
        out = self.run_terms("get", "dcterms:title")
        self.assertIn("ref: { namespace: dcterms, apiVersion: rdf.chthonios.org/v1, kind: Property, name: title }", out)
        self.assertIn("comment: A name given to the resource.", out)

    def test_get_shows_domain_and_range(self):
        out = self.run_terms("get", "foaf:knows")
        self.assertIn("domain: foaf:Person", out)
        self.assertIn("range: foaf:Person", out)

    def test_props_lists_domain_properties(self):
        out = self.run_terms("props", "foaf.chthonios.org/v1", "Person")
        self.assertIn("foaf: knows, name", out)
        self.assertIn("dcterms: title", out)

    def test_catalogue_is_cached(self):
        self.run_terms("search", "known")
        n = len(self.fake.requests)
        self.run_terms("search", "person")
        self.assertEqual(len(self.fake.requests), n, "the second run should read the cache")

    def test_no_pack_files_read(self):
        real_open = builtins.open

        def guarded(p, *a, **k):
            if str(p).endswith(PACK_FILES):
                raise AssertionError(f"read a pack file: {p}")
            return real_open(p, *a, **k)

        builtins.open = guarded
        try:
            out = self.run_terms("search", "title")
        finally:
            builtins.open = real_open
        self.assertIn("dcterms:title", out)


if __name__ == "__main__":
    unittest.main()
