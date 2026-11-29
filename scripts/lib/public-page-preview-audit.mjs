export function classifyPublicPagePreview({
  responseOk,
  videoCount = 0,
  sources = [],
  previewPath,
  projectStatus = false,
}) {
  if (!responseOk) return 'http-error';
  if (projectStatus) return 'project-status';
  if (!Number.isInteger(videoCount) || videoCount < 1) return 'missing-video';
  return pageHasPublishedPreviewSource(sources, previewPath)
    ? 'verified'
    : 'source-mismatch';
}

function pathVariants(path) {
  const parts = String(path || '').split('/').filter(Boolean);
  if (!parts.length) return [];
  return [parts.join('/'), parts.map((part) => encodeURIComponent(part)).join('/')];
}

export function pageHasPublishedPreviewSource(sources, previewPath) {
  const variants = pathVariants(previewPath).map((value) => value.toLowerCase());
  if (!Array.isArray(sources) || !variants.length) return false;
  return sources.some((source) => {
    try {
      const url = new URL(String(source || ''));
      if (url.origin !== 'https://spine-link.vercel.app') return false;
      if (!url.pathname.toLowerCase().endsWith('.webm')) return false;
      return variants.some((path) => url.pathname.toLowerCase().includes('/assets/' + path + '/'));
    } catch {
      return false;
    }
  });
}
