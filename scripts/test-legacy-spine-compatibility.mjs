import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { detectSkeletonVersion } from "./spine-version-detect.mjs";
import { runtimeMinorForSpineSkeleton, spinePlayerSourceBlocker } from "./lib/spine-player-source-support.mjs";

const root = process.cwd();
const indexPath = path.join(root, "library_02", "index.json");
const index = JSON.parse(fs.readFileSync(indexPath, "utf8"));
const legacyIds = [
  "Spine-animation-2026-11-20T10-13-08-632Z",
  "Spine-animation-2026-11-20T10-09-22-192Z",
  "Spine-animation-2026-11-20T10-01-52-055Z",
];
const binaryHashes = [];

for (const id of legacyIds) {
  const record = index.find(entry => entry && entry.id === id);
  assert.ok(record, `legacy index entry missing: ${id}`);
  for (const name of ["B507201.skel", "B507201.atlas.txt", "B507201.png"]) {
    assert.ok(record.files.includes(name), `${id} must retain exact source file ${name}`);
    assert.ok(fs.existsSync(path.join(root, "library_02", id, name)),
      `${id} source file must exist without relocation or substitution: ${name}`);
  }

  const skeletonPath = path.join(root, "library_02", id, "B507201.skel");
  const version = detectSkeletonVersion(skeletonPath);
  assert.match(version, /^3\.7(?:[.-]|$)/,
    `${id} must be version-detected from its own binary header; got ${version}`);

  const blocker = spinePlayerSourceBlocker(version, "B507201.skel");
  assert.equal(blocker?.code, "UNSUPPORTED_SPINE_3_7_BINARY_SKELETON",
    `${id} must be blocked from the bundled Web Player without a same-work JSON export`);
  assert.equal(runtimeMinorForSpineSkeleton(version, "B507201.skel"), "7",
    `${id} must not silently fall forward to the 3.8 runtime`);
  assert.equal(spinePlayerSourceBlocker(version, "B507201.json"), null,
    `${id} may use a same-project JSON re-export on its native 3.7 runtime`);

  const bytes = fs.readFileSync(skeletonPath);
  binaryHashes.push(crypto.createHash("sha256").update(bytes).digest("hex"));
  console.log(`PASS legacy compatibility ${id}: Spine ${version}, binary .skel blocked, JSON path remains supported`);
}

assert.equal(new Set(binaryHashes).size, 1,
  "the three legacy uploads must be byte-identical B507201 binary sources");
console.log("PASS all three legacy projects checked independently; no export, upload, or publication performed");
