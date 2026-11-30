import gzip
import json
import tempfile
import unittest
from pathlib import Path

from inspect_spine_project_container import inspect_project_container


class SpineProjectContainerTests(unittest.TestCase):
    def test_finds_gzip_stream_after_small_container_header(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "fixture.spine"
            payload = b'{"version":"3.8.9","skeleton":"fixture","images":["part.png"],"padding":"' + b"x" * 256 + b'"}'
            path.write_bytes(b"SPN\x01" + gzip.compress(payload))

            report = inspect_project_container(path)
            self.assertEqual(report["container_signature"], "unknown")
            self.assertTrue(any(
                item["algorithm"] == "gzip" and item["offset"] == 4 and
                item["decoded_signature"] == "json-like"
                for item in report["standard_compression_candidates"]
            ))
            self.assertIn("3.8.9", report["project_version_candidates"])
            self.assertIn("No decryption", report["safety"])

    def test_reports_opaque_container_without_claiming_encryption(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "opaque.spine"
            path.write_bytes(bytes(range(1, 128)))

            report = inspect_project_container(path)
            self.assertEqual(report["standard_compression_candidates"], [])
            self.assertIn("format remains opaque", report["conclusion"])
            self.assertNotIn("encrypted", report["conclusion"])


if __name__ == "__main__":
    unittest.main()
