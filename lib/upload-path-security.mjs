const SAFE_ENTRY_ID = /^[A-Za-z0-9._-]{1,220}$/;
const SAFE_LIBRARY_NAME = /^library(?:_\d+)?$/;

/**
 * Restrict direct asset writes to a single entry directory in a public
 * library namespace. This deliberately excludes repository metadata,
 * application source, workflow files, and data-science catalogs.
 */
export function parseLibraryAssetPath(value) {
  if (typeof value !== 'string' || !value || value.length > 1024) return null;
  if (value.startsWith('/') || value.includes('\\') || /[\u0000-\u001f\u007f]/.test(value)) return null;

  const segments = value.split('/');
  if (segments.length < 3 || segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    return null;
  }

  const [library, entryId, ...relativeSegments] = segments;
  if (!SAFE_LIBRARY_NAME.test(library) || !SAFE_ENTRY_ID.test(entryId)) return null;
  if (entryId === '.' || entryId === '..') return null;
  if (relativeSegments.some((segment) => segment.length > 260)) return null;

  return {
    library,
    entryId,
    relativePath: relativeSegments.join('/'),
  };
}
