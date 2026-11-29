import test from 'node:test';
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

test('includes attached slots and refuses non-finite vertex output', () => {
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
  const result = summarizeSpineRuntimeSkeleton({ bones: [], slots: [slot] });
  assert.equal(result.attachedSlots.length, 1);
  assert.deepEqual(result.attachedSlots[0].worldVertices, []);
});
