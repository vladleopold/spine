#!/usr/bin/env python3
"""Read-only diagnostics for recovering named source sprites from an uploaded atlas page.

This tool never writes into the source project. It writes candidate crops and a report
into a caller-provided diagnostics directory. Size matches are hints, not proof of identity.
"""
from __future__ import annotations

import argparse
import json
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage


def inspect_atlas(image_path: Path, manifest_path: Path, output_dir: Path, min_area: int = 8) -> dict:
    image_path = Path(image_path)
    manifest_path = Path(manifest_path)
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    with Image.open(image_path) as source:
        source.verify()
    with Image.open(image_path) as source:
        rgba = source.convert("RGBA")

    alpha = np.asarray(rgba.getchannel("A"))
    labels, label_count = ndimage.label(alpha > 8, structure=np.ones((3, 3), dtype=np.uint8))
    objects = ndimage.find_objects(labels)

    # A packed sprite can contain several disconnected opaque islands. Sweep
    # small dilation radii to estimate whether those islands cluster into
    # plausible sprite groups. This is diagnostic only; it never names a crop.
    cluster_sweep = []
    foreground = alpha > 8

    def summarize(mask):
        found_labels, _ = ndimage.label(mask, structure=np.ones((3, 3), dtype=np.uint8))
        found_objects = ndimage.find_objects(found_labels)
        boxes = []
        for found_id, found_bounds in enumerate(found_objects, start=1):
            if found_bounds is None:
                continue
            ys, xs = found_bounds
            area = int(np.count_nonzero(found_labels[ys, xs] == found_id))
            if area < min_area:
                continue
            boxes.append((int(xs.start), int(ys.start), int(xs.stop), int(ys.stop), area))
        return boxes

    for shape_name in ("square", "diamond", "disk"):
        for radius in (1, 2, 3, 4, 5, 6, 8, 12):
            axis = np.arange(-radius, radius + 1)
            yy, xx = np.meshgrid(axis, axis, indexing="ij")
            if shape_name == "square":
                footprint = np.ones((radius * 2 + 1, radius * 2 + 1), dtype=np.uint8)
            elif shape_name == "diamond":
                footprint = (np.abs(xx) + np.abs(yy) <= radius).astype(np.uint8)
            else:
                footprint = (xx * xx + yy * yy <= radius * radius).astype(np.uint8)
            merged = ndimage.binary_dilation(foreground, structure=footprint)
            cluster_sweep.append({
                "shape": shape_name,
                "dilation_radius": radius,
                "cluster_count": len(summarize(merged)),
            })

    closest_cluster = min(cluster_sweep, key=lambda item: abs(item["cluster_count"] - 205))
    axis = np.arange(-closest_cluster["dilation_radius"], closest_cluster["dilation_radius"] + 1)
    yy, xx = np.meshgrid(axis, axis, indexing="ij")
    radius = closest_cluster["dilation_radius"]
    if closest_cluster["shape"] == "square":
        best_footprint = np.ones((radius * 2 + 1, radius * 2 + 1), dtype=np.uint8)
    elif closest_cluster["shape"] == "diamond":
        best_footprint = (np.abs(xx) + np.abs(yy) <= radius).astype(np.uint8)
    else:
        best_footprint = (xx * xx + yy * yy <= radius * radius).astype(np.uint8)
    best_mask = ndimage.binary_dilation(foreground, structure=best_footprint)
    best_labels, _ = ndimage.label(best_mask, structure=np.ones((3, 3), dtype=np.uint8))
    best_objects = ndimage.find_objects(best_labels)
    best_boxes = []
    for label_id, bounds in enumerate(best_objects, start=1):
        if bounds is None:
            continue
        ys, xs = bounds
        content = foreground[ys, xs] & (best_labels[ys, xs] == label_id)
        if not np.any(content):
            continue
        content_y, content_x = np.where(content)
        best_boxes.append((
            int(xs.start + content_x.min()),
            int(ys.start + content_y.min()),
            int(xs.start + content_x.max() + 1),
            int(ys.start + content_y.max() + 1),
            int(np.count_nonzero(content)),
        ))

    regions = []
    for label_id, bounds in enumerate(objects, start=1):
        if bounds is None:
            continue
        ys, xs = bounds
        local = labels[ys, xs]
        area = int(np.count_nonzero(local == label_id))
        if area < min_area:
            continue
        x0, y0, x1, y1 = int(xs.start), int(ys.start), int(xs.stop), int(ys.stop)
        width, height = x1 - x0, y1 - y0
        region_id = len(regions) + 1
        crop_name = f"region_{region_id:04d}.png"
        rgba.crop((x0, y0, x1, y1)).save(output_dir / crop_name)
        regions.append({
            "id": region_id,
            "file": crop_name,
            "bbox": [x0, y0, x1, y1],
            "width": width,
            "height": height,
            "alpha_pixels": area,
        })

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    references = defaultdict(set)
    for item in manifest.get("references", []):
        path = item.get("path")
        width, height = item.get("width"), item.get("height")
        if isinstance(path, str) and isinstance(width, int) and isinstance(height, int):
            references[path].add((width, height))

    for region in regions:
        dims = (region["width"], region["height"])
        rotated = (region["height"], region["width"])
        exact = sorted(path for path, sizes in references.items() if dims in sizes)
        rotated_matches = sorted(path for path, sizes in references.items()
                                 if rotated in sizes and dims not in sizes)
        region["dimension_only_candidates"] = exact
        region["rotated_dimension_only_candidates"] = rotated_matches
        # Attachment dimensions are not packed atlas-region dimensions. Never
        # infer source identity from a size match, even when it is unique.
        region["verified_source_path"] = None

    # Save diagnostic crops for the dilation/shape whose cluster count is
    # closest to the known 205 source paths. These are candidates only.
    cluster_dir = output_dir / "best-cluster-candidates"
    cluster_dir.mkdir(parents=True, exist_ok=True)
    cluster_regions = []
    for index, (x0, y0, x1, y1, area) in enumerate(best_boxes, start=1):
        width, height = x1 - x0, y1 - y0
        crop_name = f"cluster_{index:04d}.png"
        rgba.crop((x0, y0, x1, y1)).save(cluster_dir / crop_name)
        dims = (width, height)
        rotated = (height, width)
        exact = sorted(path for path, sizes in references.items() if dims in sizes)
        rotated_matches = sorted(path for path, sizes in references.items()
                                 if rotated in sizes and dims not in sizes)
        cluster_regions.append({
            "id": index,
            "file": crop_name,
            "bbox": [x0, y0, x1, y1],
            "width": width,
            "height": height,
            "content_alpha_pixels": area,
            "exact_size_candidates": exact,
            "rotated_size_candidates": rotated_matches,
        })

    columns, cell_w, cell_h = 8, 180, 210
    cluster_rows = max(1, (len(cluster_regions) + columns - 1) // columns)
    cluster_sheet = Image.new("RGBA", (columns * cell_w, cluster_rows * cell_h), (36, 36, 36, 255))
    cluster_draw = ImageDraw.Draw(cluster_sheet)
    for index, region in enumerate(cluster_regions):
        crop = Image.open(cluster_dir / region["file"]).convert("RGBA")
        crop.thumbnail((cell_w - 16, cell_h - 48), Image.Resampling.LANCZOS)
        col, row = index % columns, index // columns
        x = col * cell_w + (cell_w - crop.width) // 2
        y = row * cell_h + 4
        cluster_sheet.alpha_composite(crop, (x, y))
        cluster_draw.text((col * cell_w + 6, row * cell_h + cell_h - 38),
                          f'#{region["id"]} {region["width"]}x{region["height"]}', fill=(255, 255, 255, 255))
    cluster_sheet.save(output_dir / "best-cluster-contact-sheet.png")

    # A labeled contact sheet makes visual review possible without mutating originals.
    columns, cell_w, cell_h = 8, 180, 210
    rows = max(1, (len(regions) + columns - 1) // columns)
    sheet = Image.new("RGBA", (columns * cell_w, rows * cell_h), (36, 36, 36, 255))
    draw = ImageDraw.Draw(sheet)
    for index, region in enumerate(regions):
        crop = Image.open(output_dir / region["file"]).convert("RGBA")
        crop.thumbnail((cell_w - 16, cell_h - 48), Image.Resampling.LANCZOS)
        col, row = index % columns, index // columns
        x = col * cell_w + (cell_w - crop.width) // 2
        y = row * cell_h + 4
        sheet.alpha_composite(crop, (x, y))
        draw.text((col * cell_w + 6, row * cell_h + cell_h - 38),
                  f'#{region["id"]} {region["width"]}x{region["height"]}', fill=(255, 255, 255, 255))
    sheet.save(output_dir / "atlas-contact-sheet.png")

    exact_counts = Counter((r["width"], r["height"]) for r in regions)
    unique_dimension_candidates = [r for r in regions if len(r["dimension_only_candidates"]) == 1]
    report = {
        "image": image_path.name,
        "image_size": list(rgba.size),
        "alpha_threshold": 8,
        "connected_component_count_before_area_filter": int(label_count),
        "min_component_area": min_area,
        "region_count_after_filter": len(regions),
        "cluster_sweep": cluster_sweep,
        "closest_cluster_count_to_expected_205": closest_cluster,
        "best_cluster_candidate_count": len(cluster_regions),
        "best_cluster_candidates": cluster_regions,
        "manifest_missing_path_count": manifest.get("missingImagePathCount"),
        "manifest_unique_reference_path_count": len(references),
        "unique_dimension_candidate_count": len(unique_dimension_candidates),
        "regions": regions,
        "region_dimension_frequencies": [
            {"width": width, "height": height, "count": count}
            for (width, height), count in exact_counts.most_common()
        ],
        "safety": "All crops and dimension matches are diagnostic candidates only. Attachment dimensions are not atlas-region dimensions. No source identity or source path is inferred; atlas metadata, coordinates, rotation and image content require independent verification.",
    }
    (output_dir / "atlas-region-candidates.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return report


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--image", required=True, type=Path)
    parser.add_argument("--manifest", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--min-area", type=int, default=8)
    args = parser.parse_args()
    report = inspect_atlas(args.image, args.manifest, args.output, args.min_area)
    summary = {key: value for key, value in report.items() if key != "regions"}
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
