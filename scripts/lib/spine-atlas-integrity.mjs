const imageExtension = /\.(?:png|jpe?g|webp)$/i;
const nonTextureAttachmentTypes = new Set([
  'boundingbox',
  'clipping',
  'path',
  'point',
  'transform',
]);

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeRegionName(value) {
  let normalized = String(value || '')
    .trim()
    .replaceAll(String.fromCharCode(92), '/');
  while (normalized.startsWith('./')) normalized = normalized.slice(2);
  while (normalized.includes('//')) normalized = normalized.replaceAll('//', '/');
  return normalized.replace(imageExtension, '');
}
function parseAtlas(atlasText) {
  const pages = [];
  const regions = new Set();
  let hasPage = false;

  for (const rawLine of String(atlasText || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    if (imageExtension.test(line) && !line.includes(':')) {
      pages.push(line);
      hasPage = true;
      continue;
    }

    if (!hasPage || line.includes(':')) continue;
    const name = normalizeRegionName(line);
    if (name) regions.add(name);
  }

  return { pages, regions };
}

function skinAttachmentMaps(skins) {
  if (Array.isArray(skins)) {
    return skins.map(skin => object(skin?.attachments) ? skin.attachments : {});
  }

  if (object(skins)) {
    return Object.values(skins).map(skin =>
      object(skin?.attachments) ? skin.attachments : (object(skin) ? skin : {}),
    );
  }

  return [];
}

function attachmentRegionNames(name, attachment) {
  if (!object(attachment)) return [];

  const type = String(attachment.type || 'region').toLowerCase();
  if (nonTextureAttachmentTypes.has(type)) return [];

  const base = normalizeRegionName(attachment.path || name);
  if (!base) return [];

  const sequence = object(attachment.sequence) ? attachment.sequence : null;
  const count = Number(sequence?.count);
  if (!sequence || !Number.isSafeInteger(count) || count < 1) return [base];

  const startValue = Number(sequence.start ?? 0);
  const digitsValue = Number(sequence.digits ?? 0);
  if (!Number.isSafeInteger(startValue) || startValue < 0 ||
      !Number.isSafeInteger(digitsValue) || digitsValue < 0 || digitsValue > 12 ||
      count > 10000 || startValue + count - 1 > Number.MAX_SAFE_INTEGER) {
    throw new Error('Invalid Spine attachment sequence metadata');
  }

  return Array.from({ length: count }, (_, index) =>
    base + String(startValue + index).padStart(digitsValue, '0'),
  );
}

/**
 * Check that every rendered attachment region referenced by a Spine skeleton
 * exists in its exported atlas. Numbered sequence attachments are expanded
 * using the source-declared start/count/digits metadata.
 *
 * Only aggregate counts and a small capped sample of missing names are
 * returned; callers can report useful diagnostics without logging source data.
 */
export function inspectSpineAtlasIntegrity(skeleton, atlasText) {
  if (!object(skeleton)) throw new TypeError('A Spine skeleton document is required');

  const atlas = parseAtlas(atlasText);
  const referenced = new Set();

  for (const attachments of skinAttachmentMaps(skeleton.skins)) {
    for (const slotAttachments of Object.values(attachments)) {
      if (!object(slotAttachments)) continue;
      for (const [name, attachment] of Object.entries(slotAttachments)) {
        for (const region of attachmentRegionNames(name, attachment)) {
          referenced.add(region);
        }
      }
    }
  }

  const missingRegions = [...referenced]
    .filter(region => !atlas.regions.has(region))
    .sort();

  return {
    ok: atlas.pages.length > 0 && missingRegions.length === 0,
    pageCount: atlas.pages.length,
    regionCount: atlas.regions.size,
    referencedRegionCount: referenced.size,
    missingCount: missingRegions.length,
    missingRegions: missingRegions.slice(0, 12),
  };
}
