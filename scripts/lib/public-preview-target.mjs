// Resolve only a preview animation that was explicitly requested or persisted
// by the renderer. The source default remains authoritative when present.
export function resolvePublicPreviewTarget(entry, {
  requestedAnimation = "",
  repairAssetUrl,
} = {}) {
  const previews = entry && entry.allAnimationPreviews && typeof entry.allAnimationPreviews === "object"
    ? entry.allAnimationPreviews
    : null;
  const indexedDefault = typeof entry?.defaultAnimation === "string" && entry.defaultAnimation !== ""
    ? entry.defaultAnimation
    : "";
  const persistedPreviewAnimation = typeof entry?.previewAnimation === "string" && entry.previewAnimation !== ""
    ? entry.previewAnimation
    : "";
  const requested = typeof requestedAnimation === "string" && requestedAnimation !== ""
    ? requestedAnimation
    : "";
  // A generated preview may exist for a source with no defaultAnimation.
  // Its exact persisted track is safe to display; the first map key is not.
  const chosen = requested || indexedDefault || persistedPreviewAnimation;
  const fix = typeof repairAssetUrl === "function" ? repairAssetUrl : (value) => value;
  const pick = (name) => {
    const preview = previews && previews[name];
    if (!preview) return null;
    return {
      name,
      url: typeof preview.webmPreview === "string" && preview.webmPreview.trim()
        ? fix(preview.webmPreview.trim())
        : "",
      lowUrl: typeof preview.webmPreviewLow === "string" && preview.webmPreviewLow.trim()
        ? fix(preview.webmPreviewLow.trim())
        : typeof preview.webmPreviewMedium === "string" && preview.webmPreviewMedium.trim()
          ? fix(preview.webmPreviewMedium.trim())
          : typeof preview.webmPreview === "string" && preview.webmPreview.trim()
            ? fix(preview.webmPreview.trim())
            : "",
      poster: typeof preview.webpPoster === "string" && preview.webpPoster.trim()
        ? preview.webpPoster.trim()
        : "",
      duration: Number(preview.previewDuration),
    };
  };

  const selected = chosen ? pick(chosen) : null;
  // Legacy single-preview fields are valid only for the exact indexed default.
  const legacyDefault = Boolean(chosen && chosen === indexedDefault && !previews);
  const legacyUrl = legacyDefault
    ? (typeof entry?.webmPreview === "string" ? fix(entry.webmPreview.trim()) : "")
    : "";
  const legacyLowUrl = legacyDefault
    ? (typeof entry?.webmPreviewLow === "string" && entry.webmPreviewLow.trim()
        ? fix(entry.webmPreviewLow.trim())
        : typeof entry?.webmPreviewMedium === "string" && entry.webmPreviewMedium.trim()
          ? fix(entry.webmPreviewMedium.trim())
          : legacyUrl)
    : "";
  const url = selected ? selected.url : legacyUrl;
  const lowUrl = selected ? selected.lowUrl : legacyLowUrl;
  const poster = selected
    ? selected.poster
    : legacyDefault
      ? String(entry?.webpPoster || entry?.thumbnailPoster || "")
      : "";
  const durationValue = selected
    ? selected.duration
    : legacyDefault
      ? Number(entry?.previewDuration || 0)
      : 0;

  return {
    name: chosen,
    url,
    lowUrl,
    poster,
    duration: Number.isFinite(durationValue) ? durationValue : 0,
    isFallback: false,
  };
}
