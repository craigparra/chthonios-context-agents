"""Run: .venv/bin/python -I -m unittest discover -s skills/corpus-to-statements/tests"""
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "scripts"))

from fake_server import Fake  # noqa: E402
import chthonios_api as api  # noqa: E402


class CatalogueTest(unittest.TestCase):
    def setUp(self):
        os.environ["XDG_CACHE_HOME"] = tempfile.mkdtemp()
        os.environ.pop("CHTHONIOS_REFERENCE_NAMESPACES", None)
        os.environ.pop("CHTHONIOS_CACHE_TTL_HOURS", None)

    def test_empty_catalogue_is_refused_and_not_cached(self):
        fake = Fake(statements={}, kinds={})  # a wrong base URL, or a server without the pack
        try:
            with self.assertRaises(SystemExit) as e:
                api.load_catalogue(fake.base)
            self.assertIn("no context pack", str(e.exception))
            self.assertFalse((api.cache_dir(fake.base) / "catalogue.json").exists())
        finally:
            fake.close()

    def test_stale_cache_is_rebuilt(self):
        fake = Fake()
        try:
            api.load_catalogue(fake.base)
            f = api.cache_dir(fake.base) / "catalogue.json"
            cat = json.loads(f.read_text())
            cat["builtAt"] = time.time() - 25 * 3600  # older than the default 24 h
            f.write_text(json.dumps(cat))
            n = len(fake.requests)
            api.load_catalogue(fake.base)
            self.assertGreater(len(fake.requests), n, "a stale catalogue should be rebuilt")
            n = len(fake.requests)
            api.load_catalogue(fake.base)
            self.assertEqual(len(fake.requests), n, "a fresh one is read from the cache")
        finally:
            fake.close()

    def test_cache_key_includes_reference_namespaces(self):
        a = api.cache_dir("http://h/iac")
        os.environ["CHTHONIOS_REFERENCE_NAMESPACES"] = "foaf,dcterms"
        try:
            self.assertNotEqual(a, api.cache_dir("http://h/iac"))
        finally:
            del os.environ["CHTHONIOS_REFERENCE_NAMESPACES"]


if __name__ == "__main__":
    unittest.main()
