import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const index = JSON.parse(fs.readFileSync(path.join(root, "library_02", "index.json"), "utf8"));
const byId = id => {
  const entry = index.find(item => item && item.id === id);
  assert.ok(entry, `missing source index entry: ${id}`);
  return entry;
};

const yanShiId = "YanShi_003_fanji-2026-11-27T02-08-50-459Z";
const arackuleleId = "Arackulele-2026-11-26T10-40-27-344Z";
const ariId = "ari-2026-11-25T03-22-30-920Z";
const rangerId = "ranger-2026-11-25T03-20-33-422Z";

const yanShi = byId(yanShiId);
const yanShiManifestPath = path.join(root, "library_02", yanShiId, "diagnostics", "source-image-manifest.json");
const yanShiManifest = JSON.parse(fs.readFileSync(yanShiManifestPath, "utf8"));
assert.equal(yanShi.projectFile, "YanShi_003_fanji.spine");
assert.equal(yanShiManifest.editorVersion, "4.3.26");
assert.equal(yanShiManifest.missingImagePathCount, 205);
assert.equal(yanShiManifest.missingImagePaths.length, 205);
assert.equal(yanShiManifest.unmatchedMissingPaths.length, 0);
assert.deepEqual(yanShi.files, ["YanShi_003_fanji.spine", "images/YanShi_003_fanji.png"]);
assert.ok(fs.existsSync(path.join(root, "library_02", yanShiId, "YanShi_003_fanji.spine")));
assert.ok(fs.existsSync(path.join(root, "library_02", yanShiId, "images", "YanShi_003_fanji.png")));

const arackulele = byId(arackuleleId);
const arackuleleImages = arackulele.files.filter(name => name.startsWith("images/"));
assert.equal(arackulele.projectFile, "Arackulele.spine");
assert.equal(arackuleleImages.length, 38);
assert.equal(arackulele.conversionStatus, "needs-editor");
assert.match(arackulele.conversionError, /Licensed Spine Editor 4\.3\.26 cloud exporter is not configured/);
assert.ok(arackulele.files.includes("Arackulele.spine"));
assert.equal(arackulele.files.some(name => /\.(?:json|atlas)$/i.test(name)), false,
  "the index must not claim an exported skeleton or atlas that does not exist");

const proofChecks = [
  { id: ariId, proofPath: "source-proof.json", expected: ["ari/Ari.json", "ari/Ari.atlas", "ari/Ari.png"] },
  { id: rangerId, proofPath: "source-proof.json", expected: ["ranger/Ranger.json", "ranger/Ranger.atlas", "ranger/Ranger.png"] },
];
for (const item of proofChecks) {
  const entry = byId(item.id);
  assert.equal(entry.previewPath, item.id,
    `${item.id} must retain its root-level upload path instead of being rewritten under library_02`);
  const proofPath = path.join(root, item.id, item.proofPath);
  const proof = JSON.parse(fs.readFileSync(proofPath, "utf8"));
  assert.equal(proof.github.previewPath, item.id);
  for (const relative of item.expected) {
    assert.ok(proof.files.some(file => file.name === relative),
      `${item.id} source proof must include ${relative}`);
    assert.ok(fs.existsSync(path.join(root, item.id, relative)),
      `${item.id} triad source must exist at its proven root path: ${relative}`);
    assert.equal(fs.existsSync(path.join(root, "library_02", item.id, relative)), false,
      `${item.id} must not be silently treated as a library_02 path`);
  }
}

const reportPath = path.join(root, "reports", "latest50-source-triad-audit-46279669755.md");
const report = fs.readFileSync(reportPath, "utf8");
const missingSection = report.split("### Exact missing image path references\n")[1]?.split("\n## 2. Arackulele")[0] || "";
const reportedMissing = [...missingSection.matchAll(/^- \`([^\`]*)\`$/gm)].map(match => match[1]);
assert.deepEqual(reportedMissing, yanShiManifest.missingImagePaths,
  "the audit report must enumerate every missing YanShi image reference exactly");
const arackSection = report.split("### Present source images (not missing)\n")[1]?.split("\n## 3. ari")[0] || "";
const reportedArackImages = [...arackSection.matchAll(/^- \`([^\`]*)\`$/gm)].map(match => match[1]);
assert.deepEqual(reportedArackImages, arackuleleImages,
  "the audit report must list all 38 Arackulele source image paths in index order");

console.log("PASS four source-triad records and exact missing-image references audited");
