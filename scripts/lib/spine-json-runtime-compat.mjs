// The bundled Spine 3.8.75 JSON reader consumes `skins` as an array.
// Some valid 3.8 editor exports serialize the same data as an object map;
// the old reader silently skips every skin, leaving no attachments and zero
// bounds. Normalize only the preview response, never the stored source file.
const SKIN_METADATA_KEYS = new Set(['bones', 'ik', 'transform', 'path', 'physics']);

function legacy38SkinRecord(key, value) {
  if (!key || !value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid Spine 3.8 skin map entry');
  }
  const name = typeof value.name === 'string' && value.name.trim()
    ? value.name.trim()
    : key;
  const attachments = {};
  const metadata = {};
  for (const [property, child] of Object.entries(value)) {
    if (property === 'name') continue;
    if (property === 'attachments') {
      if (!child || typeof child !== 'object' || Array.isArray(child)) {
        throw new Error('Invalid Spine 3.8 skin attachments');
      }
      Object.assign(attachments, child);
    } else if (SKIN_METADATA_KEYS.has(property)) {
      metadata[property] = child;
    } else {
      attachments[property] = child;
    }
  }
  return { ...metadata, name, attachments };
}

export function normalizeSpineJsonForLegacy38Runtime(source, version) {
  const text = Buffer.isBuffer(source) ? source.toString('utf8') : String(source);
  if (!/^3\.8(?:[.-]|$)/.test(String(version || '').trim())) return text;
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Invalid Spine JSON root');
  }
  if (!data.skins || Array.isArray(data.skins) || typeof data.skins !== 'object') return text;
  const entries = Object.entries(data.skins);
  data.skins = entries.map(([key, value]) => legacy38SkinRecord(key, value));
  return JSON.stringify(data);
}

/**
 * Convert Spine 3.8 JSON Bezier curves from the legacy four-element array
 * into the scalar curve/c2/c3/c4 fields consumed by the bundled 3.8 player.
 * The source buffer/object is never mutated.
 */
export function normalizeSpine38CurveArrays(input, skeletonVersion = '') {
  const sourceText = Buffer.isBuffer(input) ? input.toString('utf8') : String(input);
  const parsed = JSON.parse(sourceText);
  const version = String(skeletonVersion || parsed?.skeleton?.spine || '');
  if (!/^3\\.8(?:\\.|-|$)/.test(version)) {
    return { json: sourceText, normalizedCount: 0 };
  }

  let normalizedCount = 0;
  const visit = (value) => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (!value || typeof value !== 'object') return;

    if (Array.isArray(value.curve) && value.curve.length === 4 &&
        value.curve.every((part) => typeof part === 'number' && Number.isFinite(part))) {
      const [cx1, cy1, cx2, cy2] = value.curve;
      value.curve = cx1;
      value.c2 = cy1;
      value.c3 = cx2;
      value.c4 = cy2;
      normalizedCount += 1;
    }

    for (const child of Object.values(value)) visit(child);
  };

  if (parsed.animations && typeof parsed.animations === 'object') visit(parsed.animations);
  return {
    json: normalizedCount > 0 ? JSON.stringify(parsed) : sourceText,
    normalizedCount,
  };
}

