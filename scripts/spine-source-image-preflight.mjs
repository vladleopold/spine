#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.dds'];

function result(status, values = {}) {
  return {
    ok: status === 'unverified' || status === 'ready',
    status,
    manifestFound: values.manifestFound ?? false,
    missingImagePathCount: values.missingImagePathCount ?? 0,
    unresolvedPaths: values.unresolvedPaths ?? [],
    reason: values.reason ?? '',
  };
}

function normalizeImagePath(value) {
  if (typeof value !== 'string') throw new Error('invalid-image-path');
  let normalized = value.trim().replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  if (!normalized || path.posix.isAbsolute(normalized) || /^[a-z]:\//i.test(normalized) ||
      normalized.startsWith('//') || /[\u0000-\u001f\u007f]/.test(normalized)) {
    throw new Error('unsafe-image-path');
  }

  const parts = normalized.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) {
    throw new Error('unsafe-image-path');
  }
  if (parts[0].toLowerCase() === 'images') parts.shift();
  if (!parts.length) throw new Error('unsafe-image-path');
  return parts.join('/');
}

function sourceImageExists(imagesRoot, relativePath) {
  const extension = path.posix.extname(relativePath).toLowerCase();
  const candidates = extension
    ? [relativePath]
    : IMAGE_EXTENSIONS.map(ext => relativePath + ext);

  for (const relative of candidates) {
    const absolute = path.resolve(imagesRoot, ...relative.split('/'));
    const inside = path.relative(imagesRoot, absolute);
    if (!inside || inside === '..' || inside.startsWith('..' + path.sep) || path.isAbsolute(inside)) {
      continue;
    }
    try {
      const stat = fs.lstatSync(absolute);
      if (!stat.isFile()) continue;
      const realRoot = fs.realpathSync(imagesRoot);
      const realFile = fs.realpathSync(absolute);
      const realRelative = path.relative(realRoot, realFile);
      if (realRelative === '..' || realRelative.startsWith('..' + path.sep) || path.isAbsolute(realRelative)) {
        continue;
      }
      return true;
    } catch {
      // Try the next supported extension.
    }
  }
  return false;
}

export function inspectSourceImageManifest({ projectRoot } = {}) {
  if (typeof projectRoot !== 'string' || !projectRoot.trim()) {
    return result('invalid', { reason: 'project-root-required' });
  }

  const root = path.resolve(projectRoot);
  const manifestPath = path.join(root, 'diagnostics', 'source-image-manifest.json');
  if (!fs.existsSync(manifestPath)) {
    return result('unverified', { reason: 'manifest-not-found' });
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    return result('invalid', { manifestFound: true, reason: 'manifest-invalid' });
  }

  if (!manifest || manifest.kind !== 'spine-source-image-manifest' ||
      manifest.schemaVersion !== 1 || !Array.isArray(manifest.missingImagePaths) ||
      !Number.isSafeInteger(manifest.missingImagePathCount) ||
      manifest.missingImagePathCount < 0 ||
      manifest.missingImagePathCount !== manifest.missingImagePaths.length ||
      manifest.missingImagePaths.some(value => typeof value !== 'string' || !value.trim())) {
    return result('invalid', { manifestFound: true, reason: 'manifest-count-mismatch' });
  }

  let normalizedPaths;
  try {
    normalizedPaths = manifest.missingImagePaths.map(normalizeImagePath);
  } catch {
    return result('invalid', {
      manifestFound: true,
      missingImagePathCount: manifest.missingImagePathCount,
      reason: 'unsafe-image-path',
    });
  }

  const imagesRoot = path.join(root, 'images');
  if (!fs.existsSync(imagesRoot) || !fs.statSync(imagesRoot).isDirectory()) {
    return result('blocked', {
      manifestFound: true,
      missingImagePathCount: manifest.missingImagePathCount,
      unresolvedPaths: manifest.missingImagePaths,
      reason: 'images-directory-missing',
    });
  }

  const unresolvedPaths = manifest.missingImagePaths.filter((_, index) =>
    !sourceImageExists(imagesRoot, normalizedPaths[index]),
  );
  return result(unresolvedPaths.length ? 'blocked' : 'ready', {
    manifestFound: true,
    missingImagePathCount: manifest.missingImagePathCount,
    unresolvedPaths,
    reason: unresolvedPaths.length ? 'source-images-not-restored' : '',
  });
}

function isMainModule() {
  return Boolean(process.argv[1]) &&
    path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  const uploadPath = String(process.env.SPINE_UPLOAD_PATH || '').trim();
  const storageRoot = path.resolve(process.env.SPINE_STORAGE_WORKSPACE || process.cwd());
  if (!/^library(?:_\d+)?\/[\w.-]{3,180}$/.test(uploadPath)) {
    console.error('::error::A valid SPINE_UPLOAD_PATH is required for source-image preflight.');
    process.exitCode = 2;
  } else {
    const projectRoot = path.resolve(storageRoot, uploadPath);
    const relative = path.relative(storageRoot, projectRoot);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      console.error('::error::Source project path escapes the selected storage workspace.');
      process.exitCode = 2;
    } else {
      const check = inspectSourceImageManifest({ projectRoot });
      if (check.status === 'unverified') {
        console.log('No previous source-image manifest; the first diagnostic export may proceed.');
      } else if (check.status === 'ready') {
        console.log('PASS: all ' + check.missingImagePathCount + ' previously missing source image paths now resolve.');
      } else {
        console.error('::error::Source-image preflight blocked licensed Spine export: ' +
          (check.unresolvedPaths.length || check.missingImagePathCount) +
          ' unresolved source image path(s). No Editor license was requested or activated.');
        for (const item of check.unresolvedPaths.slice(0, 25)) console.error('MISSING_SOURCE_IMAGE ' + item);
        if (check.unresolvedPaths.length > 25) {
          console.error('... ' + (check.unresolvedPaths.length - 25) + ' additional paths remain in diagnostics/source-image-manifest.json');
        }
        process.exitCode = 78;
      }
    }
  }
}
