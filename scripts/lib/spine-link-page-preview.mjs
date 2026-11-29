function pathVariants(path) {
  const parts = String(path || '').split('/').filter(Boolean);
  if (!parts.length) return [];
  return [
    parts.join('/'),
    parts.map((part) => encodeURIComponent(part)).join('/'),
  ];
}

export function pageContainsPublishedPreview(html, previewPath) {
  const source = String(html || '');
  const videoBlocks = source.match(/<video\b[\s\S]*?<\/video\s*>/gi) || [];
  const variants = pathVariants(previewPath);
  if (!variants.length) return false;

  return videoBlocks.some((block) => {
    const lower = block.toLowerCase();
    return lower.includes('https://spine-link.vercel.app/assets/') &&
      variants.some((path) => lower.includes('/assets/' + path.toLowerCase() + '/')) &&
      lower.includes('.webm');
  });
}


// Public work pages are a client-rendered application: the server HTML may
// contain only the app shell while the video element is created after hydration.
// Verify the runtime-discovered media URL separately from the static HTML check.
export function pageHasPublishedPreviewSource(sources, previewPath) {
  const variants = pathVariants(previewPath).map((value) => value.toLowerCase());
  if (!Array.isArray(sources) || !variants.length) return false;

  return sources.some((source) => {
    try {
      const url = new URL(String(source || ''));
      if (url.origin !== 'https://spine-link.vercel.app') return false;
      if (!url.pathname.toLowerCase().endsWith('.webm')) return false;
      return variants.some((path) =>
        url.pathname.toLowerCase().includes('/assets/' + path + '/')
      );
    } catch {
      return false;
    }
  });
}
