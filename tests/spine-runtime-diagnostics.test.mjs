import test from 'node:test';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import {
  computeSpineAttachmentWorldVertices,
  summarizeSpineRuntimeSkeleton,
} from '../scripts/lib/spine-runtime-diagnostics.mjs';

test('computes Spine 3.8 RegionAttachment vertices with the bone-based signature', () => {
  const expected = [1, 2, 3, 4, 5, 6, 7, 8];
  const bone = { data: { name: 'root' } };
  const attachment = {
    name: 'region',
    region: {},
    computeWorldVertices(receivedBone, vertices, offset, stride) {
      assert.equal(receivedBone, bone);
      assert.equal(offset, 0);
      assert.equal(stride, 2);
      vertices.set(expected);
    },
  };

  assert.deepEqual(computeSpineAttachmentWorldVertices(attachment, { bone }), expected);
});

test('computes Spine 3.8 MeshAttachment vertices with the slot/range signature', () => {
  const expected = [1, 2, 3, 4, 5, 6];
  const slot = { bone: {}, data: { name: 'mesh-slot' } };
  const attachment = {
    name: 'mesh',
    worldVerticesLength: expected.length,
    computeWorldVertices(receivedSlot, start, count, vertices, offset, stride) {
      assert.equal(receivedSlot, slot);
      assert.equal(start, 0);
      assert.equal(count, expected.length);
      assert.equal(offset, 0);
      assert.equal(stride, 2);
      vertices.set(expected);
    },
  };

  assert.deepEqual(computeSpineAttachmentWorldVertices(attachment, slot), expected);
});

test('serializes as a self-contained browser-evaluable runtime diagnostic helper', () => {
  const browserHelper = runInNewContext(`(${summarizeSpineRuntimeSkeleton.toString()})`);
  const skeleton = {
    bones: [{
      worldX: 4, worldY: 8, a: 1, b: 0, c: 0, d: 1,
      x: 4, y: 8, rotation: 0, scaleX: 1, scaleY: 1,
      active: true, appliedValid: true, parent: null,
    }],
  };
  assert.deepEqual(JSON.parse(JSON.stringify(browserHelper(skeleton))), summarizeSpineRuntimeSkeleton(skeleton));
});

test('reports every skeleton bone rather than a hard-coded name allowlist', () => {
  const skeleton = {
    bones: [
      { data: { name: 'root' }, worldX: 0, worldY: 0, worldScaleX: 1, worldScaleY: 1 },
      { data: { name: 'Ranger_Arm_L' }, worldX: 12, worldY: 24, worldScaleX: 1.2, worldScaleY: 0.8 },
      { data: { name: 'Ranger_Head' }, worldX: 30, worldY: 40, worldScaleX: 1, worldScaleY: 1 },
    ],
    slots: [],
  };

  const result = summarizeSpineRuntimeSkeleton(skeleton);
  assert.equal(result.boneCount, 3);
  assert.deepEqual(result.bones.map(bone => bone.name), ['root', 'Ranger_Arm_L', 'Ranger_Head']);
});

test('reports Spine 3.8 world matrices, local transforms, active state, and parent indices', () => {
  const root = {
    worldX: 10, worldY: 20, a: 1, b: 0, c: 0, d: 1,
    x: 10, y: 20, rotation: 0, scaleX: 1, scaleY: 1,
    active: true, appliedValid: true, parent: null,
  };
  const child = {
    worldX: 12, worldY: 24, a: 0, b: -1, c: 1, d: 0,
    x: 2, y: 4, rotation: 90, scaleX: 1, scaleY: 1,
    active: true, appliedValid: true, parent: root,
  };
  const invalid = {
    worldX: Number.NaN, worldY: Number.NaN, a: Number.NaN, b: 0, c: 0, d: 1,
    x: 1, y: 2, rotation: 0, scaleX: 1, scaleY: 1,
    active: false, appliedValid: false, parent: child,
  };
  const result = summarizeSpineRuntimeSkeleton({ bones: [root, child, invalid] });
  assert.equal(result.boneCount, 3);
  assert.deepEqual(result.bones[0].matrix, { a: 1, b: 0, c: 0, d: 1 });
  assert.deepEqual(result.bones[1].matrix, { a: 0, b: -1, c: 1, d: 0 });
  assert.equal(result.bones[1].parentIndex, 0);
  assert.equal(result.bones[1].active, true);
  assert.equal(result.bones[1].appliedValid, true);
  assert.equal(result.bones[1].local.rotation, 90);
  assert.equal(result.bones[2].matrix.a, null);
  assert.equal(result.bones[2].x, null);
  assert.equal(result.bones[2].parentIndex, 1);
  assert.equal(result.bones[2].active, false);
  assert.equal(result.bones[2].appliedValid, false);
});

test('refuses non-finite vertex output for attached slots', () => {
  const slot = {
    data: { name: 'body-slot' },
    bone: {},
    attachment: {
      name: 'broken-mesh',
      worldVerticesLength: 2,
      computeWorldVertices(_slot, _start, _count, vertices) {
        vertices[0] = Number.NaN;
        vertices[1] = 1;
      },
    },
  };
  assert.deepEqual(computeSpineAttachmentWorldVertices(slot.attachment, slot), []);
});

import { sanitizeRuntimeDiagnostics, sanitizePageLifecycleDiagnostics } from '../scripts/renderer-failure-class.mjs';

test('preserves bounded per-slot geometry, atlas state, bounds origin, and viewport sentinels without private names', () => {
  const sanitized = sanitizeRuntimeDiagnostics({
    attachedSlots: [{
      slotIndex: 4,
      attachmentType: 'mesh',
      attachmentSize: { width: 80, height: 90 },
      regionUV: { u: 0.1, v: 0.2, u2: 0.9, v2: 0.8 },
      worldVertices: [10, 20, 30, 40, 50, 60],
      slotColor: { a: 1 },
      attachmentColor: { a: 0.5 },
      regionSize: { width: 128, height: 64, originalWidth: 256, originalHeight: 128 },
      image: { width: 1024, height: 1024 },
      pageLoaded: true,
      slot: 'private-slot-name',
      attachment: 'private-attachment-name',
    }],
    bones: [{ name: 'private-bone-name', x: 2, y: 3, scaleX: 1, scaleY: 1 }],
    bounds: { x: -12, y: -24, width: 300, height: 400 },
    atlasPages: [{ textureLoaded: true, textureWidth: 1024, textureHeight: 1024, name: 'private-atlas' }],
    viewport: { x: 0, y: 0, width: -200000000, height: -200000000 },
  });

  assert.deepEqual(sanitized.bounds, { x: -12, y: -24, width: 300, height: 400 });
  assert.deepEqual(sanitized.viewport, { x: 0, y: 0, width: -200000000, height: -200000000 });
  assert.equal(sanitized.slotGeometry.length, 1);
  assert.deepEqual(sanitized.slotGeometry[0], {
    slotIndex: 4,
    attachmentType: 'mesh',
    vertexCount: 3,
    finiteVertices: true,
    worldBounds: { minX: 10, minY: 20, maxX: 50, maxY: 60, width: 40, height: 40 },
    slotAlpha: 1,
    attachmentAlpha: 0.5,
    attachmentSize: { width: 80, height: 90 },
    regionSize: { width: 128, height: 64, originalWidth: 256, originalHeight: 128 },
    regionUV: { u: 0.1, v: 0.2, u2: 0.9, v2: 0.8 },
    imageSize: { width: 1024, height: 1024 },
    pageLoaded: true,
  });
  assert.equal(sanitized.boneCount, 1);
  assert.equal(sanitized.invalidBoneMatrixCount, 1);
  assert.deepEqual(sanitized.boneGeometry, [{
    boneIndex: 0, x: 2, y: 3, scaleX: 1, scaleY: 1,
    matrixFinite: false,
    matrix: { a: null, b: null, c: null, d: null },
    matrixDeterminant: null,
    local: { x: null, y: null, rotation: null, scaleX: null, scaleY: null },
    parentIndex: null, active: false, appliedValid: false,
  }]);
  assert.deepEqual(sanitized.boneWorldBounds, { minX: 2, minY: 3, maxX: 2, maxY: 3 });
  assert.deepEqual(sanitized.atlasPages, [{ pageIndex: 0, textureLoaded: true, textureWidth: 1024, textureHeight: 1024 }]);
  assert.doesNotMatch(JSON.stringify(sanitized), /private-slot-name|private-attachment-name|private-bone-name|private-atlas/);
});

test('caps slot geometry and marks non-finite vertices instead of treating them as visible', () => {
  const slots = Array.from({ length: 80 }, (_, slotIndex) => ({
    slotIndex,
    attachmentType: 'region',
    worldVertices: slotIndex === 0 ? [0, Number.NaN, 1, 2] : [0, 0, 1, 1],
  }));
  const sanitized = sanitizeRuntimeDiagnostics({ attachedSlots: slots });
  assert.equal(sanitized.slotGeometry.length, 64);
  assert.equal(sanitized.slotGeometry[0].finiteVertices, false);
  assert.equal(sanitized.slotGeometry[0].vertexCount, 2);
});


test('reports runtime player and decoded skeleton-data presence without leaking asset names', () => {
  const sanitized = sanitizeRuntimeDiagnostics({
    playerPresent: true,
    playerSkeletonPresent: false,
    playerSkeletonDataPresent: true,
    playerCanvasPresent: true,
    playerAssetManagerPresent: true,
    runtimeAnimationNames: ['IdleAnim', 'TalkAnim'],
    runtimeBoneCount: 12,
    runtimeSlotCount: 8,
    runtimeSkinCount: 3,
  });
  assert.equal(sanitized.playerPresent, true);
  assert.equal(sanitized.playerSkeletonPresent, false);
  assert.equal(sanitized.playerSkeletonDataPresent, true);
  assert.equal(sanitized.playerCanvasPresent, true);
  assert.equal(sanitized.playerAssetManagerPresent, true);
  assert.equal(sanitized.runtimeAnimationCount, 2);
  assert.equal(sanitized.runtimeBoneCount, 12);
  assert.equal(sanitized.runtimeSlotCount, 8);
  assert.equal(sanitized.runtimeSkinCount, 3);
  assert.doesNotMatch(JSON.stringify(sanitized), /IdleAnim|TalkAnim/);
});


test('reports bounded player bootstrap signals when the Spine success callback never exposes a player', () => {
  const sanitized = sanitizeRuntimeDiagnostics({
    playerPresent: false,
    spineRuntimePresent: true,
    playerElementPresent: true,
    captureCanvasPresent: true,
    canvasElementCount: 1,
    captureErrorPresent: true,
    warmupPlayerPresent: false,
    warmupErrorPresent: false,
  });
  assert.equal(sanitized.playerPresent, false);
  assert.equal(sanitized.spineRuntimePresent, true);
  assert.equal(sanitized.playerElementPresent, true);
  assert.equal(sanitized.captureCanvasPresent, true);
  assert.equal(sanitized.canvasElementCount, 1);
  assert.equal(sanitized.captureErrorPresent, true);
  assert.equal(sanitized.warmupPlayerPresent, false);
  assert.equal(sanitized.warmupErrorPresent, false);
});


test('sanitizes page lifecycle telemetry without exposing URLs or browser details', () => {
  const sanitized = sanitizePageLifecycleDiagnostics({
    closeCount: 1,
    crashCount: 0,
    mainFrameNavigationCount: 3,
    domContentLoadedCount: 4,
    pageClosed: true,
    contextPageCount: 0,
    mainFrameUrl: 'https://private.example/path?token=secret',
  });
  assert.deepEqual(sanitized, {
    closeCount: 1,
    crashCount: 0,
    mainFrameNavigationCount: 3,
    domContentLoadedCount: 4,
    pageClosed: true,
    contextPageCount: 0,
  });
  assert.doesNotMatch(JSON.stringify(sanitized), /private|token|secret|https/);
});

test('rejects a player-ready snapshot from a previous setContent document', () => {
  const sanitized = sanitizeRuntimeDiagnostics({
    playerReadySnapshot: { playerPresent: true, playerSkeletonPresent: true },
    readySnapshotCurrentDocument: true,
    playerReadySnapshotGeneration: 1,
    currentDocumentGeneration: 2,
  });
  assert.equal(sanitized.playerReadySnapshotPresent, true);
  assert.equal(sanitized.readyPlayerPresent, true);
  assert.equal(sanitized.readySnapshotCurrentDocument, false);
  assert.equal(sanitized.playerReadySnapshotGeneration, 1);
  assert.equal(sanitized.currentDocumentGeneration, 2);
});
