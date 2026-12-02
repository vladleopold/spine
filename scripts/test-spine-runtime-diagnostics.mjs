import assert from "node:assert/strict";
import { summarizeSpineRuntimeSkeleton } from "./lib/spine-runtime-diagnostics.mjs";

const parent = {
  worldX: 10, worldY: 20, a: 1, b: 0, c: 0, d: 1,
  x: 10, y: 20, rotation: 0, scaleX: 1, scaleY: 1,
  active: true, appliedValid: true, parent: null,
};
const child = {
  worldX: 12, worldY: 24, a: 0, b: -1, c: 1, d: 0,
  x: 2, y: 4, rotation: 90, scaleX: 1, scaleY: 1,
  active: true, appliedValid: true, parent,
};
const invalid = {
  worldX: Number.NaN, worldY: Number.NaN,
  a: Number.NaN, b: 0, c: 0, d: 1,
  x: 1, y: 2, rotation: 0, scaleX: 1, scaleY: 1,
  active: false, appliedValid: false, parent: child,
};
const summary = summarizeSpineRuntimeSkeleton({ bones: [parent, child, invalid] });

assert.equal(summary.boneCount, 3);
assert.deepEqual(summary.bones[0].matrix, { a: 1, b: 0, c: 0, d: 1 });
assert.deepEqual(summary.bones[1].matrix, { a: 0, b: -1, c: 1, d: 0 });
assert.equal(summary.bones[1].parentIndex, 0);
assert.equal(summary.bones[1].active, true);
assert.equal(summary.bones[1].appliedValid, true);
assert.equal(summary.bones[1].local.rotation, 90);
assert.equal(summary.bones[2].matrix.a, null);
assert.equal(summary.bones[2].x, null);
assert.equal(summary.bones[2].parentIndex, 1);
assert.equal(summary.bones[2].active, false);
assert.equal(summary.bones[2].appliedValid, false);

console.log("SPINE_RUNTIME_BONE_MATRIX_DIAGNOSTICS_TESTS_PASSED");
