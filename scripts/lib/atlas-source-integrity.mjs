import fs from 'node:fs';
import path from 'node:path';
import { chooseAtlasForSkeleton, reconcileAtlasPageReferences } from '../atlas-pages.mjs';
import { detectBinarySpineVersion } from '../spine-version-detect.mjs';

function readPngSize(filename) {
  const fd = fs.openSync(filename, 'r');
  try {
    const bytes = Buffer.alloc(24);
    if (fs.readSync(fd, bytes, 0, bytes.length, 0) !== 24 ||
        !bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])))
      return { width: 0, height: 0 };
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  } finally { fs.closeSync(fd); }
}

function inspectAtlasPages(atlasText, textures) {
  const lines = String(atlasText).split(/\r?\n/);
  const pages = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    const name = lines[i].trim();
    if (!/\.(?:png|jpe?g|webp|dds)$/i.test(name) ||
        !/^(?:size|format|filter|repeat|pma)\s*:/i.test(lines[i + 1].trim())) continue;
    let width = 0, height = 0;
    for (let k = i + 1; k < Math.min(lines.length, i + 7); k++) {
      const match = lines[k].trim().match(/^size:\s*(\d+)\s*,\s*(\d+)/i);
      if (match) { width = Number(match[1]); height = Number(match[2]); break; }
      if (k > i + 1 && !/^\w+\s*:/i.test(lines[k].trim())) break;
    }
    pages.push({ name, width, height });
  }

  const assigned = new Set();
  return pages.map(page => {
    const basename = path.basename(page.name.replace(/\\/g, '/')).toLowerCase();
    let matches = textures.filter(item => !assigned.has(item.name) &&
      item.name.toLowerCase() === basename);
    if (matches.length !== 1 && /\.dds$/i.test(basename)) {
      const pngName = basename.replace(/\.dds$/i, '.png');
      matches = textures.filter(item => !assigned.has(item.name) &&
        item.name.toLowerCase() === pngName);
    }
    if (matches.length !== 1 && page.width > 0 && page.height > 0) {
      matches = textures.filter(item => !assigned.has(item.name) &&
        item.width === page.width && item.height === page.height);
    }
    if (matches.length !== 1 && pages.length === 1 && textures.length === 1)
      matches = textures;
    const foundTexture = matches.length === 1 ? matches[0].name : null;
    if (foundTexture) assigned.add(foundTexture);
    return { ...page, foundTexture };
  });
}

export function inspectAtlasSourceBundle(directory, filenames, preferredSkeleton = '') {
  const files = Array.isArray(filenames) ? filenames : [];
  const validJsonSkeleton = name => {
    if (!/\\.json$/i.test(name)) return false;
    try {
      const bytes = fs.readFileSync(path.join(directory, name));
      try { return Array.isArray(JSON.parse(bytes.toString('utf8')).bones); }
      catch {
        if (/^[\\s]*[\\[{]/.test(bytes.subarray(0, 32).toString('latin1'))) return false;
        return detectBinarySpineVersion(bytes.subarray(0, 512)) !== 'unknown';
      }
    } catch { return false; }
  };
  const preferred = String(preferredSkeleton || '');
  const skeleton = preferred && files.includes(preferred) &&
    (/\\.skel$/i.test(preferred) || validJsonSkeleton(preferred))
    ? preferred
    : files.find(name => validJsonSkeleton(name)) || files.find(name => /\\.skel$/i.test(name));

  let version = 'unknown';
  if (skeleton) {
    try {
      const raw = fs.readFileSync(path.join(directory, skeleton));
      if (/\.json$/i.test(skeleton)) {
        try { version = String(JSON.parse(raw.toString('utf8'))?.skeleton?.spine || 'unknown'); }
        catch { version = detectBinarySpineVersion(raw.subarray(0, 512)); }
      } else version = detectBinarySpineVersion(raw.subarray(0, 512));
    } catch {}
  }
  const atlas = skeleton ? chooseAtlasForSkeleton(skeleton, files) : null;
  const textureNames = files.filter(name => /\.(png|webp|jpe?g|dds)$/i.test(name));
  const missingComponents = [];
  if (!skeleton) missingComponents.push('skeleton');
  if (!atlas) missingComponents.push('atlas');
  if (textureNames.length === 0) missingComponents.push('texture');

  const base = {
    selectedSkeleton: skeleton || null,
    selectedAtlas: atlas || null,
    expectedAtlasPages: [],
    foundTextures: [],
    missingPaths: [],
    missingComponents,
    version,
    pages: 0,
    unresolved: 0,
  };
  if (version === '3.8.75')
    return { ...base, complete: false, reason: 'UNSUPPORTED_SPINE_EXPORT_3_8_75' };
  if (missingComponents.length)
    return { ...base, complete: false, reason: 'MISSING_SOURCE_TRIAD' };

  try {
    const textures = textureNames.map(name => {
      let size = { width: 0, height: 0 };
      try { if (/\.png$/i.test(name)) size = readPngSize(path.join(directory, name)); } catch {}
      return { name, ...size };
    });
    const raw = fs.readFileSync(path.join(directory, atlas), 'utf8');
    const expectedAtlasPages = inspectAtlasPages(raw, textures);
    const missingPaths = expectedAtlasPages.filter(page => !page.foundTexture).map(page => page.name);
    const foundTextures = textures;
    // Keep the established reconciliation check as a second guard against
    // ambiguous dimension matches and malformed page inventories.
    const reconciliation = reconcileAtlasPageReferences(raw, textures);
    const pages = expectedAtlasPages.length;
    if (pages < 1)
      return { ...base, expectedAtlasPages, foundTextures, complete: false,
        pages, unresolved: 0, reason: 'ATLAS_PAGE_INVENTORY_UNKNOWN' };
    const unresolved = Math.max(missingPaths.length, reconciliation.unresolved);
    if (unresolved > 0)
      return { ...base, expectedAtlasPages, foundTextures, missingPaths,
        complete: false, pages, unresolved, reason: 'ATLAS_PAGE_SOURCE_MISSING' };
    return { ...base, expectedAtlasPages, foundTextures, missingPaths: [],
      complete: true, pages, unresolved: 0, reason: 'COMPLETE' };
  } catch {
    return { ...base, complete: false, reason: 'ATLAS_SOURCE_UNREADABLE' };
  }
}
