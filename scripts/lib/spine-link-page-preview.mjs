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
