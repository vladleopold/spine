export function lookupRuntimeAtlas(assetManager, atlasUrl) {
  if (!assetManager || !atlasUrl) return { atlas: null, lookupMethod: "unavailable" };

  if (typeof assetManager.require === "function") {
    try {
      const atlas = assetManager.require(atlasUrl);
      if (atlas) return { atlas, lookupMethod: "require" };
    } catch {}
  }

  // Spine Player 3.8 exposes AssetManager.get(); newer runtime bundles may
  // expose require(). Try both so diagnostics match the pinned runtime API.
  if (typeof assetManager.get === "function") {
    try {
      const atlas = assetManager.get(atlasUrl);
      if (atlas) return { atlas, lookupMethod: "get" };
    } catch {}
  }

  return { atlas: null, lookupMethod: "unavailable" };
}

export function resolveRuntimeViewport(currentViewport, declaredBounds) {
  const finite = value => Number.isFinite(Number(value));
  const positive = value => finite(value) && Number(value) > 0;
  if (
    currentViewport &&
    finite(currentViewport.x) &&
    finite(currentViewport.y) &&
    positive(currentViewport.width) &&
    positive(currentViewport.height)
  ) {
    return {
      viewport: currentViewport,
      fallbackApplied: false,
      reason: "current-viewport-valid",
    };
  }

  if (!declaredBounds || !positive(declaredBounds.width) || !positive(declaredBounds.height)) {
    return {
      viewport: null,
      fallbackApplied: false,
      reason: "declared-bounds-unavailable",
    };
  }

  const nonNegative = value => finite(value) && Number(value) >= 0 ? Number(value) : 0;
  const viewport = {
    x: finite(declaredBounds.x) ? Number(declaredBounds.x) : 0,
    y: finite(declaredBounds.y) ? Number(declaredBounds.y) : 0,
    width: Number(declaredBounds.width),
    height: Number(declaredBounds.height),
    padLeft: nonNegative(currentViewport && currentViewport.padLeft),
    padRight: nonNegative(currentViewport && currentViewport.padRight),
    padTop: nonNegative(currentViewport && currentViewport.padTop),
    padBottom: nonNegative(currentViewport && currentViewport.padBottom),
  };

  return {
    viewport,
    fallbackApplied: true,
    reason: "declared-skeleton-bounds",
  };
}
