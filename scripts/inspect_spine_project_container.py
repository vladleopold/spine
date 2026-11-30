#!/usr/bin/env python3
"""Read-only inspection of a Spine .spine project container.

This deliberately does not attempt decryption or modify the project. It identifies
common container/compression signatures and reports printable metadata for diagnosis.
"""
from __future__ import annotations

import argparse
import bz2
import hashlib
import json
import lzma
import re
import zipfile
import zlib
from pathlib import Path


MAX_DECODED_BYTES = 2_000_000
MIN_DECODED_BYTES = 128


def _signature(data: bytes) -> str:
    if data.startswith(b"PK\x03\x04"):
        return "zip"
    if data.startswith(b"\x1f\x8b"):
        return "gzip"
    if data.startswith(b"x\x9c") or data.startswith(b"x\xda") or data.startswith(b"x\x01"):
        return "zlib"
    if data.startswith(b"\x28\xb5\x2f\xfd"):
        return "zstd"
    if data.startswith(b"\x04\x22\x4d\x18"):
        return "lz4"
    if data.startswith(b"{") or data.startswith(b"["):
        return "json-like"
    if data.startswith(b"<?xml") or data.startswith(b"<"):
        return "xml-like"
    return "unknown"


def _printable_strings(data: bytes, minimum: int = 5) -> list[str]:
    matches = re.findall(rb"[\x20-\x7e]{%d,}" % minimum, data)
    return [item.decode("ascii", errors="replace") for item in matches[:100]]


def inspect_project_container(path: Path) -> dict:
    path = Path(path)
    data = path.read_bytes()
    candidates = []

    for offset in range(min(65, len(data))):
        payload = data[offset:]
        for algorithm, wbits in (("zlib", zlib.MAX_WBITS), ("deflate-raw", -zlib.MAX_WBITS), ("gzip", zlib.MAX_WBITS | 16)):
            try:
                decoder = zlib.decompressobj(wbits)
                decoded = decoder.decompress(payload, MAX_DECODED_BYTES + 1)
                if decoded and decoder.eof and len(decoded) >= MIN_DECODED_BYTES:
                    candidates.append({
                        "algorithm": algorithm,
                        "offset": offset,
                        "decoded_bytes": len(decoded),
                        "truncated_at_limit": len(decoded) > MAX_DECODED_BYTES,
                        "decoded_preview_hex": decoded[:128].hex(),
                        "decoded_signature": _signature(decoded),
                        "decoded_sha256": hashlib.sha256(decoded).hexdigest(),
                        "printable_strings": _printable_strings(decoded)[:30],
                    })
            except zlib.error:
                pass

    for algorithm, decoder in (
        ("bz2", lambda value: bz2.BZ2Decompressor().decompress(value, max_length=MAX_DECODED_BYTES + 1)),
        ("lzma", lambda value: lzma.LZMADecompressor().decompress(value, max_length=MAX_DECODED_BYTES + 1)),
    ):
        try:
            decoded = decoder(data)
            if decoded and len(decoded) >= MIN_DECODED_BYTES:
                candidates.append({
                    "algorithm": algorithm,
                    "offset": 0,
                    "decoded_bytes": len(decoded),
                    "truncated_at_limit": len(decoded) > MAX_DECODED_BYTES,
                    "decoded_preview_hex": decoded[:128].hex(),
                    "decoded_signature": _signature(decoded),
                    "decoded_sha256": hashlib.sha256(decoded).hexdigest(),
                    "printable_strings": _printable_strings(decoded)[:30],
                })
        except (OSError, EOFError, ValueError, lzma.LZMAError):
            pass

    try:
        is_zip = zipfile.is_zipfile(path)
        if is_zip:
            with zipfile.ZipFile(path) as archive:
                zip_members = archive.namelist()[:100]
        else:
            zip_members = []
    except (OSError, zipfile.BadZipFile):
        is_zip, zip_members = False, []

    return {
        "file": path.name,
        "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "first_64_bytes_hex": data[:64].hex(),
        "container_signature": _signature(data),
        "zip_container": is_zip,
        "zip_members": zip_members,
        "printable_strings": _printable_strings(data),
        "standard_compression_candidates": candidates,
        "project_version_candidates": sorted({
            version
            for candidate in candidates
            for value in candidate.get("printable_strings", [])
            for version in re.findall(r"\\b\\d+\\.\\d+\\.\\d+\\b", value)
        }),
        "decoded_preview_hex": candidates[0].get("decoded_preview_hex") if candidates else None,
        "conclusion": (
            "ZIP archive detected" if is_zip else
            "compressed stream detected" if candidates else
            "no common ZIP, zlib/deflate, gzip, bzip2 or LZMA stream detected; format remains opaque"
        ),
        "safety": "No decryption, project rewrite, export, or source-image restoration was attempted.",
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--project", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    report = inspect_project_container(args.project)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
