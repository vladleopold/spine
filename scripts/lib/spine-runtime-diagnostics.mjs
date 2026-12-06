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
    } else if (attachment.region) {
      // RegionAttachment: (bone, worldVertices, offset, stride)
      vertices = new Float32Array(8);
      attachment.computeWorldVertices(slot.bone || slot, vertices, 0, 2);
    } else {
      return [];
    }

    const result = Array.from(vertices);
    return result.length && result.every(Number.isFinite) ? result : [];
  } catch {
    return [];
  }
}

export function summarizeSpineRuntimeSkeleton(skeleton) {
  // Keep this helper self-contained: the renderer serializes it into the
  // browser page for diagnostics, where module-scope bindings do not exist.
  const finiteOrNull = value => Number.isFinite(value) ? value : null;
  const bones = Array.isArray(skeleton && skeleton.bones) ? skeleton.bones : [];
  return {
    boneCount: bones.length,
    bones: bones.map(bone => ({
      name: bone && bone.data && bone.data.name || '',
      x: finiteOrNull(bone && bone.worldX),
      y: finiteOrNull(bone && bone.worldY),
      // Spine 3.8 exposes the world transform matrix as a/b/c/d. It does not
      // expose worldScaleX/worldScaleY, so preserve the actual matrix instead
      // of reporting those version-incompatible properties as missing scale.
      scaleX: finiteOrNull(bone && bone.worldScaleX),
      scaleY: finiteOrNull(bone && bone.worldScaleY),
      matrix: {
        a: finiteOrNull(bone && bone.a),
        b: finiteOrNull(bone && bone.b),
        c: finiteOrNull(bone && bone.c),
        d: finiteOrNull(bone && bone.d),
      },
      local: {
        x: finiteOrNull(bone && bone.x),
        y: finiteOrNull(bone && bone.y),
        rotation: finiteOrNull(bone && bone.rotation),
        scaleX: finiteOrNull(bone && bone.scaleX),
        scaleY: finiteOrNull(bone && bone.scaleY),
      },
      parentIndex: bone && bone.parent ? bones.indexOf(bone.parent) : null,
      active: Boolean(bone && bone.active),
      appliedValid: Boolean(bone && bone.appliedValid),
    })),
  };
}
