import json
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageDraw

from inspect_spine_atlas_regions import inspect_atlas


class AtlasRegionInspectionTests(unittest.TestCase):
    def test_reports_alpha_components_without_guessing_sprite_count_or_source_identity(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            image_path = root / "atlas.png"
            manifest_path = root / "manifest.json"
            output = root / "out"

            image = Image.new("RGBA", (40, 30), (0, 0, 0, 0))
            draw = ImageDraw.Draw(image)
            draw.rectangle((1, 1, 5, 5), fill=(255, 0, 0, 255))   # 5x5
            draw.rectangle((12, 2, 19, 9), fill=(0, 255, 0, 255)) # 8x8
            image.save(image_path)
            manifest_path.write_text(json.dumps({
                "missingImagePathCount": 2,
                "references": [
                    {"path": "unique", "width": 5, "height": 5},
                    {"path": "ambiguous-a", "width": 8, "height": 8},
                    {"path": "ambiguous-b", "width": 8, "height": 8},
                ],
            }), encoding="utf-8")

            report = inspect_atlas(image_path, manifest_path, output)
            self.assertEqual(report["region_count_after_filter"], 2)
            self.assertEqual(report["cluster_sweep"][0]["cluster_count"], 2)
            self.assertNotIn("closest_cluster_count_to_expected_205", report)
            self.assertNotIn("best_cluster_candidates", report)
            self.assertEqual(report["segmentation_method"], "8-connected alpha components (threshold > 8)")
            self.assertTrue(any("Touching sprites" in item for item in report["segmentation_limitations"]))
            self.assertEqual(report["unique_dimension_candidate_count"], 1)
            self.assertIsNone(report["regions"][0]["verified_source_path"])
            self.assertIsNone(report["regions"][1]["verified_source_path"])
            self.assertEqual(report["regions"][0]["dimension_only_candidates"], ["unique"])
            self.assertEqual(report["regions"][1]["dimension_only_candidates"], ["ambiguous-a", "ambiguous-b"])
            self.assertTrue((output / "atlas-contact-sheet.png").is_file())
            self.assertTrue((output / "atlas-region-candidates.json").is_file())


    def test_documents_touching_sprite_merge_and_transparent_hole_behavior(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            image_path = root / "atlas.png"
            manifest_path = root / "manifest.json"
            output = root / "out"

            image = Image.new("RGBA", (32, 18), (0, 0, 0, 0))
            draw = ImageDraw.Draw(image)
            # Two touching opaque sprites become one connected component.
            draw.rectangle((1, 1, 5, 5), fill=(255, 0, 0, 255))
            draw.rectangle((6, 1, 10, 5), fill=(0, 255, 0, 255))
            # A transparent hole does not split the surrounding component.
            draw.rectangle((15, 2, 25, 12), fill=(0, 0, 255, 255))
            draw.rectangle((18, 5, 22, 9), fill=(0, 0, 0, 0))
            image.save(image_path)
            manifest_path.write_text(json.dumps({
                "missingImagePathCount": 0,
                "references": [],
            }), encoding="utf-8")

            report = inspect_atlas(image_path, manifest_path, output)
            self.assertEqual(report["region_count_after_filter"], 2)
            boxes = [region["bbox"] for region in report["regions"]]
            self.assertIn([1, 1, 11, 6], boxes)
            self.assertIn([15, 2, 26, 13], boxes)


if __name__ == "__main__":
    unittest.main()
