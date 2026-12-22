const UPLOAD_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,200}$/i;
const MAX_REPORTED_PREVIEW_IDS = 50;

/**
 * Resolve a bounded, exact repair manifest. An explicitly present uploadIds
 * array is authoritative, including an empty array (which fails closed); only
 * legacy trigger files without uploadIds use the supplied default list.
 */
export function selectReportedPreviewIds(trigger = {}, fallbackIds = []) {
  const source = Array.isArray(trigger?.uploadIds) ? trigger.uploadIds : fallbackIds;
  if (!Array.isArray(source) || source.length === 0) {
    throw new Error('Explicit repair manifest must not be empty');
  }
  if (source.length > MAX_REPORTED_PREVIEW_IDS) {
    throw new Error('Repair manifest exceeds the maximum of 50 works per run');
  }

  const ids = source.map((value) => typeof value === 'string' ? value.trim() : '');
  if (ids.some((id) => !UPLOAD_ID_PATTERN.test(id) || id.includes('..'))) {
    throw new Error('Repair manifest contains an invalid upload ID');
  }
  if (new Set(ids).size !== ids.length) {
    throw new Error('Repair manifest contains duplicate upload IDs');
  }
  return ids;
}
