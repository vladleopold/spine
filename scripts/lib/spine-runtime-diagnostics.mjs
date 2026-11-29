/**
 * Spine 3.8 and newer attachment geometry diagnostics.
 *
 * RegionAttachment and MeshAttachment deliberately have different
 * computeWorldVertices signatures. Keep the dispatch here so diagnostics
 * cannot silently call the mesh signature on a region (or vice versa).
 */
export function computeSpineAttachmentWorldVertices(attachment, slot) {
  if (!attachment || !slot || typeof attachment.computeWorldVertices !== 'function') {
    return [];
  }

  try {
    let vertices;
    if (Number.isInteger(attachment.worldVerticesLength) && attachment.worldVerticesLength > 0) {
      // MeshAttachment: (slot, start, count, worldVertices, offset, stride)
      const count = attachment.worldVerticesLength;
      if (count % 2 !== 0) return [];
      vertices = new Float32Array(count);
      attachment.computeWorldVertices(slot, 0, count, vertices, 0, 2);
    } else {
      // RegionAttachment: (bone, worldVertices, offset, stride)
      vertices = new Float32Array(8);
      attachment.computeWorldVertices(slot.bone || slot, vertices, 0, 2);
    }

    const result = Array.from(vertices);
    return result.length && result.every(Number.isFinite) ? result : [];
  } catch {
    return [];
  }
}

export function summarizeSpineRuntimeSkeleton(skeleton) {
  const bones = Array.isArray(skeleton && skeleton.bones) ? skeleton.bones : [];
  const slots = Array.isArray(skeleton && skeleton.slots) ? skeleton.slots : [];
  return {
    boneCount: bones.length,
    bones: bones.map(bone => ({
      name: bone && bone.data && bone.data.name || '',
      x: Number.isFinite(bone && bone.worldX) ? bone.worldX : null,
      y: Number.isFinite(bone && bone.worldY) ? bone.worldY : null,
      scaleX: Number.isFinite(bone && bone.worldScaleX) ? bone.worldScaleX : null,
      scaleY: Number.isFinite(bone && bone.worldScaleY) ? bone.worldScaleY : null,
    })),
    attachedSlots: slots.filter(slot => slot && slot.attachment).map(slot => ({
      slot: slot.data && slot.data.name || '',
      attachment: slot.attachment && slot.attachment.name || '',
      worldVertices: computeSpineAttachmentWorldVertices(slot.attachment, slot),
    })),
  };
}
