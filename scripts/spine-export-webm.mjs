#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { chooseAtlasForSkeleton, reconcileDdsAtlasPages, reconcileAtlasPageReferences, stripLegacyPmaMetadata, readAtlasPremultipliedAlpha, isLegacyAtlasFormat } from "./atlas-pages.mjs";
import { shouldUseCanvasFallback, fallbackFrameCount, deterministicFallbackFps, shouldRecoverVisibleCanvas } from "./lib/canvas-fallback.mjs";
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { trimBlackLead } from './lib/black-lead.mjs';
import { collectionPathForUpload, entryForUpload } from './resolve-library.mjs';
import { detectSkeletonVersion } from './spine-version-detect.mjs';
import { readSpineSkeletonDocument } from './lib/spine-skeleton-document.mjs';
import { spinePlayerConfigKeys } from './lib/spine-player-config.mjs';
import {prepareBinaryJsonSkeletonAliases} from './lib/spine-binary-json-alias.mjs';
import {resolveSpineRuntimeSkeletonUrl} from './lib/spine-runtime-skeleton-url.mjs';
import {resolveSpinePlayerCanvas} from './lib/spine-player-canvas.mjs';
import { computeSpineAttachmentWorldVertices, summarizeSpineRuntimeSkeleton } from './lib/spine-runtime-diagnostics.mjs';
import {reconcileSpineJsonAttachmentPaths} from './lib/spine-json-atlas-paths.mjs';
import { choosePreviewAnimation, resolvePreviewAnimation } from './preview-animation-choice.mjs';
import { orderedPreviewSkinCandidates, sourcePreviewSkinNames } from './preview-skin-choice.mjs';
import { hasVisibleScreenshotPixels } from './lib/preview-visibility-recovery.mjs';
import { hasVisibleRgbContent } from './lib/preview-frame-content.mjs';
import { resolveLocalSpinePlayerAssets, createInlineSpinePlayerAssetUrls } from './lib/spine-player-runtime-assets.mjs';
import { generateFirstFrameWebp } from './lib/first-frame-poster.mjs';
import { chooseSourceSkeleton } from './source-skeleton-choice.mjs';
import { chooseSourceSet } from './lib/source-set-choice.mjs';
import { runtimeMinorForSpineSkeleton, spinePlayerSourceBlocker } from './lib/spine-player-source-support.mjs';
import { parseGameCamera, shouldUseGameCamera } from './lib/game-camera.mjs';
import { setPlayerAnimation } from './lib/player-animation.mjs';
import { normalizeSpineJsonForLegacy38Runtime } from './lib/spine-json-runtime-compat.mjs';
import { sanitizeRuntimeDiagnostics } from './renderer-failure-class.mjs';

const args = {
  uploadId: '',
  origin: 'https://spine-link.vercel.app',
  animation: '',
  defaultAnimation: '',
  output: '',
  repoPath: '.',
  basePath: 'library',
  owner: 'vladleopold',
  repo: 'spine',
  branch: 'main',
  githubToken: '',
  sanitizeSkel: false,
  fps: 60,
  alpha: false,
  allowVisibleTrackFallback: false,
};

for (let i = 2; i < process.argv.length; i++) {
  const arg = process.argv[i];
  if (arg === '--alpha') args.alpha = true;
  else if (arg === '--allow-visible-track-fallback') args.allowVisibleTrackFallback = true;
  else if (arg.startsWith('--fps=')) args.fps = Number(arg.slice(arg.indexOf('=') + 1));
  else if (arg.startsWith('--upload-id=')) args.uploadId = arg.slice(arg.indexOf('=') + 1);
  else if (arg.startsWith('--origin=')) args.origin = arg.slice(arg.indexOf('=') + 1);
  else if (arg.startsWith('--animation=')) args.animation = arg.slice(arg.indexOf('=') + 1);
  else if (arg.startsWith('--default-animation=')) args.defaultAnimation = arg.slice(arg.indexOf('=') + 1);
  else if (arg.startsWith('--output=')) args.output = arg.slice(arg.indexOf('=') + 1);
  else if (arg.startsWith('--repo-path=')) args.repoPath = arg.slice(arg.indexOf('=') + 1);
  else if (arg.startsWith('--base-path=')) args.basePath = arg.slice(arg.indexOf('=') + 1);
  else if (arg.startsWith('--owner=')) args.owner = arg.slice(arg.indexOf('=') + 1);
  else if (arg.startsWith('--repo=')) args.repo = arg.slice(arg.indexOf('=') + 1);
  else if (arg.startsWith('--github-token=')) args.githubToken = arg.slice(arg.indexOf('=') + 1);
  else if (arg.startsWith('--sanitize-skel=')) args.sanitizeSkel = arg.slice(arg.indexOf('=') + 1) !== 'false';
}

if (![30, 60, 90, 120, 190, 300].includes(args.fps)) throw new Error('Unsupported FPS; use 30,60,90,120,190,300');

if (!args.uploadId) {
  console.error('Usage: spine-export-webm.mjs --upload-id=<id> --animation=<name> [options]');
  process.exit(1);
}

const repoRoot = path.resolve(args.repoPath);

// The work may sit in any library_NN collection, and the active one moves as the
// library rotates, so the folder is looked up by upload id instead of being
// assumed from --base-path. The flag stays as an override and a last resort.
const found = entryForUpload(repoRoot, args.uploadId);
const basePath = found ? found.basePath : collectionPathForUpload(repoRoot, args.uploadId, args.basePath);
const indexPath = path.join(repoRoot, basePath, 'index.json');
if (!fs.existsSync(indexPath)) {
  console.error(`Index not found at ${indexPath}`);
  process.exit(1);
}

const indexEntries = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
const entry = found ? found.entry : indexEntries.find(e => e.id === args.uploadId);
if (!entry) {
  console.error(`Entry ${args.uploadId} not found in index`);
  process.exit(1);
}

console.log(`Collection folder for ${args.uploadId}: ${basePath}`);

const uploadPath = entry.previewPath || path.posix.join(basePath, args.uploadId);

function findSetDirectories(baseDir, depth = 0) {
  if (depth > 6 || !fs.existsSync(baseDir)) return [];
  const entries = fs.readdirSync(baseDir, { withFileTypes: true });
  const files = entries.filter(e => e.isFile()).map(e => e.name);
  const skeletons = files.filter(f => /\.(json|skel)$/i.test(f));
  const validSkeleton = skeletons.some(f => {
    if (/\.skel$/i.test(f)) return true;
    try { return Array.isArray(JSON.parse(fs.readFileSync(path.join(baseDir, f), 'utf8')).bones); } catch { return false; }
  });
  if (validSkeleton && files.some(f => /\.atlas(?:\.txt|\.docx)?$/i.test(f)) && files.some(f => /\.(png|jpe?g|webp)$/i.test(f))) {
    return [{ name: path.basename(baseDir), path: baseDir }];
  }
  return entries.filter(e => e.isDirectory() && !e.name.endsWith('.__chunks') && e.name !== 'animations')
    .flatMap(e => findSetDirectories(path.join(baseDir, e.name), depth + 1));
}

const previewDir = path.join(repoRoot, uploadPath);
// The source upload is immutable. Create a byte-identical temporary .skel
// alias only when the misnamed .json has a genuine Spine binary header.
const removeTemporaryBinaryAliases=prepareBinaryJsonSkeletonAliases(previewDir);
process.once('exit',removeTemporaryBinaryAliases);
const sets = findSetDirectories(previewDir);

if (sets.length === 0) {
  console.error(`No Spine sets found in ${previewDir}`);
  process.exit(1);
}

const requestedSkeleton = String(entry.skeleton || entry.skeletonFile || '');
const firstSet = chooseSourceSet(sets, requestedSkeleton, (set) => fs.readdirSync(set.path));
if (!firstSet) {
  console.error(requestedSkeleton
    ? 'REQUESTED_SOURCE_SET_MISSING_OR_AMBIGUOUS'
    : 'AMBIGUOUS_SOURCE_SKELETON_SET');
  process.exit(1);
}
const setFiles = fs.readdirSync(firstSet.path);
const isValidJsonSkeleton = file => {
  if (!/\.json$/i.test(file)) return false;
  try { return Array.isArray(JSON.parse(fs.readFileSync(path.join(firstSet.path, file), 'utf8')).bones); }
  catch { return false; }
};
let skeletonFile;
try {
  skeletonFile = chooseSourceSkeleton(requestedSkeleton, setFiles, isValidJsonSkeleton);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
// A project may include several atlases (e.g. its skeleton and an unrelated
// character). Taking the first atlas breaks valid animations and preview jobs.
const atlasFile = chooseAtlasForSkeleton(skeletonFile, setFiles);
const textureFiles = setFiles.filter(f => /\.(png|jpg|jpeg|webp)$/i.test(f));

if (!skeletonFile || !atlasFile || textureFiles.length === 0) {
  console.error(`Set ${firstSet.name} is missing required files`);
  process.exit(1);
}

/**
 * Read skeleton bounding box (width/height) from the skeleton file.
 * JSON skeletons store bounds in skeleton.width / skeleton.height.
 * Binary .skel files: we attempt a best-effort parse of the header.
 * Returns { width, height } or { width: 0, height: 0 } if unreadable.
 */
function readSkeletonBounds(filePath) {
  try {
    const document = readSpineSkeletonDocument(fs.readFileSync(filePath));
    if (document.format === 'json') {
      const w = Number(document.data?.skeleton?.width) || 0;
      const h = Number(document.data?.skeleton?.height) || 0;
      return { width: w, height: h };
    }
    if (path.extname(filePath).toLowerCase() === '.skel') {
      const dir = path.dirname(filePath);
      const base = path.basename(filePath, '.skel');
      const jsonSibling = path.join(dir, base + '.json');
      if (fs.existsSync(jsonSibling)) {
        const content = JSON.parse(fs.readFileSync(jsonSibling, 'utf8'));
        const w = Number(content?.skeleton?.width) || 0;
        const h = Number(content?.skeleton?.height) || 0;
        return { width: w, height: h };
      }
      return { width: 0, height: 0 };
    }
  } catch { }
  return { width: 0, height: 0 };
}

function readAnimationNames(filePath) {
  try {
    const document = readSpineSkeletonDocument(fs.readFileSync(filePath));
    let content = document.format === 'json' ? document.data : null;
    if (!content && path.extname(filePath).toLowerCase() === '.skel') {
      const jsonSibling=path.join(path.dirname(filePath),path.basename(filePath,'.skel')+'.json');
      if(fs.existsSync(jsonSibling))content=JSON.parse(fs.readFileSync(jsonSibling,'utf8'));
    }
    const animations=content?.animations||{};
    const names=Object.keys(animations);
    // When no default is selected, prefer tracks with multiple distinct
    // timeline times. A one-key pose is not a useful video preview when a
    // genuinely animated source track is available.
    const moving=names.filter(name=>{
      const times=new Set();
      const walk=value=>{
        if(!value||typeof value!=='object')return;
        if(Array.isArray(value)){for(const item of value)walk(item);return;}
        if(typeof value.time==='number')times.add(value.time);
        for(const key of Object.keys(value))walk(value[key]);
      };
      walk(animations[name]);
      return times.size>1;
    });
    return moving.length?moving:names;
  } catch { }
  return [];
}

function readSkinNames(filePath) {
  try {
    const document = readSpineSkeletonDocument(fs.readFileSync(filePath));
    let content = document.format === 'json' ? document.data : null;
    if(!content && path.extname(filePath).toLowerCase() === '.skel'){
      const sibling=path.join(path.dirname(filePath),path.basename(filePath,'.skel')+'.json');
      if(fs.existsSync(sibling))content=JSON.parse(fs.readFileSync(sibling,'utf8'));
    }
    const skins=content?.skins;
    return sourcePreviewSkinNames(skins);
  }catch{}
  return [];
}

/**
 * Compute animation duration from JSON skeleton timeline data as a fallback
 * when the player reports duration=0 (Spine 4.2.x JSON exports sometimes
 * omit the top-level 'duration' field on animations).
 * Walks all timeline keys for the given animation and returns the max 'time'.
 */
function readJsonAnimationDuration(filePath, animationName) {
  try {
    const document = readSpineSkeletonDocument(fs.readFileSync(filePath));
    let content = document.format === 'json' ? document.data : null;
    if (!content && path.extname(filePath).toLowerCase() === '.skel') {
      const dir = path.dirname(filePath);
      const base = path.basename(filePath, '.skel');
      const jsonSibling = path.join(dir, base + '.json');
      if (fs.existsSync(jsonSibling)) {
        content = JSON.parse(fs.readFileSync(jsonSibling, 'utf8'));
      }
    }
    if (!content || !content.animations || !content.animations[animationName]) return 0;
    const anim = content.animations[animationName];
    let maxTime = 0;
    const collect = (obj) => {
      if (!obj) return;
      if (Array.isArray(obj)) {
        for (const v of obj) {
          if (v && typeof v === 'object' && 'time' in v && typeof v.time === 'number') {
            if (v.time > maxTime) maxTime = v.time;
          }
        }
        return;
      }
      if (typeof obj !== 'object') return;
      for (const k of Object.keys(obj)) collect(obj[k]);
    };
    collect(anim);
    return maxTime;
  } catch { }
  return 0;
}

class SpineBinaryCursor {
  constructor(bytes) {
    this.bytes = bytes;
    this.index = 0;
  }
  readByte() { return this.bytes[this.index++] ?? 0; }
  skip(length) { this.index += length; }
  readInt(optimizePositive) {
    let byte = this.readByte();
    let result = byte & 0x7f;
    if ((byte & 0x80) !== 0) {
      byte = this.readByte(); result |= (byte & 0x7f) << 7;
      if ((byte & 0x80) !== 0) {
        byte = this.readByte(); result |= (byte & 0x7f) << 14;
        if ((byte & 0x80) !== 0) {
          byte = this.readByte(); result |= (byte & 0x7f) << 21;
          if ((byte & 0x80) !== 0) {
            byte = this.readByte(); result |= (byte & 0x7f) << 28;
          }
        }
      }
    }
    return optimizePositive ? result : (result >>> 1) ^ -(result & 1);
  }
  readStringMeta() {
    const start = this.index;
    const byteCount = this.readInt(true);
    const contentStart = this.index;
    if (byteCount === 0) return { start, end: this.index, value: null };
    if (byteCount === 1) return { start, end: this.index, value: "" };
    this.skip(byteCount - 1);
    return {
      start, end: this.index,
      value: new TextDecoder().decode(this.bytes.slice(contentStart, this.index)),
    };
  }
}

function encodeSpineBinaryString(value) {
  const textBytes = new TextEncoder().encode(value);
  const byteCount = textBytes.length + 1;
  const lengthBytes = [];
  let remaining = byteCount;
  while (true) {
    let byte = remaining & 0x7f;
    remaining >>>= 7;
    if (remaining) byte |= 0x80;
    lengthBytes.push(byte);
    if (!remaining) break;
  }
  return new Uint8Array([...lengthBytes, ...textBytes]);
}

function replaceByteRanges(bytes, replacements) {
  if (!replacements.length) return bytes;
  const sorted = [...replacements].sort((a, b) => a.start - b.start);
  const nextLength = sorted.reduce((length, replacement) => length - (replacement.end - replacement.start) + replacement.bytes.length, bytes.length);
  if (nextLength < 0) return bytes;
  const nextBytes = new Uint8Array(nextLength);
  let sourceIndex = 0, targetIndex = 0;
  for (const replacement of sorted) {
    const prefix = bytes.slice(sourceIndex, replacement.start);
    if (targetIndex + prefix.length > nextLength) return bytes;
    nextBytes.set(prefix, targetIndex);
    targetIndex += prefix.length;
    if (targetIndex + replacement.bytes.length > nextLength) return bytes;
    nextBytes.set(replacement.bytes, targetIndex);
    targetIndex += replacement.bytes.length;
    sourceIndex = replacement.end;
  }
  const tail = bytes.slice(sourceIndex);
  if (targetIndex + tail.length > nextLength) return bytes;
  nextBytes.set(tail, targetIndex);
  return nextBytes;
}

function sanitizedSkelBuffer(buffer, version = "") {
  const bytes = new Uint8Array(buffer);
  
  if (/^3\./.test(version)) {
    const patchCursor = new SpineBinaryCursor(new Uint8Array(bytes));
    try {
      patchCursor.readStringMeta();
      patchCursor.readStringMeta();
      patchCursor.skip(8);
      const nonessential = patchCursor.readByte() !== 0;
      if (nonessential) {
        patchCursor.skip(4);
        const imagesPathPos = patchCursor.index;
        if (bytes[imagesPathPos] === 0x00) bytes[imagesPathPos] = 0x01;
        patchCursor.readStringMeta();
        const audioPathPos = patchCursor.index;
        if (bytes[audioPathPos] === 0x00) bytes[audioPathPos] = 0x01;
      }
    } catch {}
  }

  const cursor = new SpineBinaryCursor(bytes);
  const replacements = [];
  try {
    if (/^3\./.test(version)) {
      cursor.readStringMeta(); cursor.readStringMeta();
      cursor.skip(8);
    } else {
      cursor.skip(8); cursor.readStringMeta(); cursor.skip(4);
      cursor.skip(16);
    }
    const nonessential = cursor.readByte() !== 0;
    if (nonessential) {
      cursor.skip(4); cursor.readStringMeta(); cursor.readStringMeta();
    }

    const stringCount = cursor.readInt(true);
    for (let index = 0; index < stringCount; index += 1) {
      const stringStart = cursor.index;
      const stringMeta = cursor.readStringMeta();
      if (stringMeta.value === null) {
        replacements.push({
          start: stringStart, end: stringMeta.end,
          bytes: encodeSpineBinaryString(''),
        });
      }
    }

    const boneCount = cursor.readInt(true);
    for (let index = 0; index < boneCount; index += 1) {
      const name = cursor.readStringMeta();
      if (!name.value) {
        replacements.push({
          start: name.start, end: name.end,
          bytes: encodeSpineBinaryString(`__placeholder_bone_${index}`),
        });
      }
      if (index > 0) cursor.readInt(true);
      cursor.skip(32); cursor.readInt(true); cursor.skip(1);
      if (nonessential) cursor.skip(4);
    }
    return Buffer.from(replaceByteRanges(bytes, replacements));
  } catch {
    return Buffer.from(bytes);
  }
}

const skeletonFilePath = path.join(firstSet.path, skeletonFile);
const skeletonDocument = readSpineSkeletonDocument(fs.readFileSync(skeletonFilePath));
const skeletonIsJson = skeletonDocument.format === 'json';
console.error('SPINE_SOURCE_FORMAT=' + skeletonDocument.format);
const skeletonVersion = detectSkeletonVersion(skeletonFilePath);
const skeletonBounds = readSkeletonBounds(skeletonFilePath);
const availableAnimations = readAnimationNames(skeletonFilePath);
const indexedAnimation = typeof entry.defaultAnimation === 'string' ? entry.defaultAnimation : '';
const requestedAnimation = args.animation !== '' ? args.animation : indexedAnimation;
const autoAnimation = requestedAnimation === '__SPINE_AUTO__';
let targetAnimation = autoAnimation ? '' : (requestedAnimation && availableAnimations.includes(requestedAnimation)
  ? requestedAnimation
  : (availableAnimations.length ? choosePreviewAnimation(availableAnimations, '') : requestedAnimation));
if (!targetAnimation && !autoAnimation) {
  console.error('NO_DEFAULT_SPINE_ANIMATION: no source animation is available for preview');
  process.exit(1);
}
if (availableAnimations.length && targetAnimation && !availableAnimations.includes(targetAnimation)) {
  console.error('SELECTED_SPINE_ANIMATION_UNAVAILABLE');
  process.exit(1);
}
if (skeletonVersion === 'unknown') {
  console.error('SPINE_VERSION_UNKNOWN: cannot select a compatible player runtime for this skeleton');
  process.exit(1);
}
if (skeletonVersion === '3.8.75') {
  console.error('UNSUPPORTED_SPINE_EXPORT_3_8_75: official 3.8 runtime rejects this exported skeleton format; source re-export required');
  process.exit(1);
}

const sourceBlocker = spinePlayerSourceBlocker(skeletonVersion, skeletonFile);
if (sourceBlocker) {
  console.error(`${sourceBlocker.code}: ${sourceBlocker.message}`);
  process.exit(1);
}

// --- Calculate dynamic video dimensions from skeleton bounds ---
const PAD_RATIO = 0.14; // 14% padding on each side
const MIN_VIDEO_DIM = 200;
const MAX_VIDEO_DIM = 1920;
// Bound archive previews even when source animations contain unusually long timelines.
// The selected source track still loops from its first key; only preview capture length is capped.
const MAX_PREVIEW_CAPTURE_SECONDS = 30;

// Huge skeleton bounds commonly include off-camera game assets. Preserve a
// native 1:1 game-camera crop instead of zooming out to show every attachment.
// Override per upload with --game-camera=WIDTHxHEIGHT when the game uses a
// different logical viewport. The camera is centered on the Spine origin.
const cameraFlag = process.argv.find(arg => arg.startsWith('--game-camera='));
const cameraMatch = parseGameCamera(cameraFlag?.split('=')[1] || '');
const gameCameraWidth = cameraMatch?.width ?? 1920;
const gameCameraHeight = cameraMatch?.height ?? 1080;
const hugeScene = shouldUseGameCamera(
  skeletonBounds,
  { width: gameCameraWidth, height: gameCameraHeight },
  Boolean(cameraMatch),
);
if (hugeScene) console.error(`Huge game scene: ${skeletonBounds.width}x${skeletonBounds.height}; capturing ${gameCameraWidth}x${gameCameraHeight} camera at native scale, not off-screen content`);

const rawSkelWidth = skeletonBounds.width;
const rawSkelHeight = skeletonBounds.height;

// Add padding to skeleton bounds; fall back to 960x720 if bounds unknown
const rawVideoWidth = rawSkelWidth > 0 ? rawSkelWidth * (1 + PAD_RATIO * 2) : 960;
const rawVideoHeight = rawSkelHeight > 0 ? rawSkelHeight * (1 + PAD_RATIO * 2) : 720;

// Clamp to min/max and ensure even dimensions (required by video codecs)
const videoWidth = hugeScene ? (gameCameraWidth & ~1) : (Math.min(MAX_VIDEO_DIM, Math.max(MIN_VIDEO_DIM, Math.round(rawVideoWidth))) & ~1) || 960;
const videoHeight = hugeScene ? (gameCameraHeight & ~1) : (Math.min(MAX_VIDEO_DIM, Math.max(MIN_VIDEO_DIM, Math.round(rawVideoHeight))) & ~1) || 720;

const versionMajor = skeletonVersion.split('.')[0] || '4';
const isLegacy = parseInt(versionMajor, 10) < 4;
const runtimeMinor = isLegacy ? runtimeMinorForSpineSkeleton(skeletonVersion, skeletonFile) : '';
const modernRuntime = /^4\.[012](?:\.|$)/.test(skeletonVersion) ? skeletonVersion.slice(0,3) : '4.3';
// Spine Player 4.0/4.1 consumes jsonUrl/binaryUrl + atlasUrl. The modern
// skeleton/atlas keys were introduced later; passing them leaves a blank canvas.
const playerConfigKeys = spinePlayerConfigKeys({ isLegacy, modernRuntime, skeletonIsJson });
const skeletonPlayerKey = playerConfigKeys.skeletonKey;
const atlasPlayerKey = playerConfigKeys.atlasKey;

// Use reliable Vercel domain for legacy player assets to avoid DNS resolution issues in GitHub Actions
const stableOrigin = 'https://spine-link.vercel.app';
const playerJsUrl = isLegacy
  ? `${stableOrigin}/vendor-spine-player-${versionMajor}.${runtimeMinor}.js`
  : modernRuntime === '4.3' ? 'https://cdn.jsdelivr.net/npm/@esotericsoftware/spine-player@4.3.13/dist/iife/spine-player.js'
    : `https://unpkg.com/@esotericsoftware/spine-player@${modernRuntime}.*/dist/iife/spine-player.js`;
const playerCssUrl = isLegacy
  ? `${stableOrigin}/vendor-spine-player-${versionMajor}.${runtimeMinor}.css`
  : modernRuntime === '4.3' ? 'https://cdn.jsdelivr.net/npm/@esotericsoftware/spine-player@4.3.13/dist/spine-player.css'
    : `https://unpkg.com/@esotericsoftware/spine-player@${modernRuntime}.*/dist/spine-player.css`;

const versionedRuntimeRoot = process.env.SPINE_VERSIONED_PLAYER_DIR || '';
const localPlayerAssets = resolveLocalSpinePlayerAssets({
  isLegacy, versionedRuntimeRoot, modernRuntime, repoRoot, versionMajor, runtimeMinor,
  playerJsUrl, playerCssUrl,
});
const inlinePlayerAssets = createInlineSpinePlayerAssetUrls(localPlayerAssets, { playerJsUrl, playerCssUrl });
const capturePlayerJsUrl = inlinePlayerAssets.playerJsUrl;
const capturePlayerCssUrl = inlinePlayerAssets.playerCssUrl;
for (const asset of localPlayerAssets) {
  if (fs.existsSync(asset.filename)) console.error('LOCAL_SPINE_RUNTIME_READY ' + path.basename(asset.filename));
}

const skeletonKey = skeletonPlayerKey;
const atlasKey = atlasPlayerKey;

const setSegments = [path.relative(repoRoot, firstSet.path).split(path.sep).join('/')];

function rawUrl(filename) {
  return `https://raw.githubusercontent.com/${args.owner}/${args.repo}/${args.branch}/${setSegments.join('/')}/${encodeURIComponent(filename)}`;
}

const skeletonRawUrl = rawUrl(skeletonFile);
// Unity TextAsset extraction can turn a .skel source into JSON in memory.
// Spine 4.2/4.3 selects its parser from the URL suffix, so expose those exact
// extracted bytes under a synthetic .json URL without changing the source file.
const skeletonPlayerUrl = resolveSpineRuntimeSkeletonUrl(skeletonRawUrl, skeletonIsJson ? 'json' : 'binary');
console.error('SPINE_PLAYER_CONFIG_KEYS=' + skeletonPlayerKey + ',' + atlasPlayerKey);
console.error('SPINE_PLAYER_SKELETON_URL_SUFFIX=' + path.extname(skeletonPlayerUrl.split(/[?#]/)[0]));
const atlasRawUrl = rawUrl(atlasFile);
const textureRawUrls = textureFiles.map(f => rawUrl(f));

async function warmUpAnimations() {
  const skelUrl = skeletonPlayerUrl;
  const atlasUrl = atlasRawUrl;
  const texUrls = JSON.stringify(textureRawUrls);
  const legacy = isLegacy;
  const skelKey = skeletonKey;
  const aKey = atlasKey;

  const page = await browser.newPage();
  try {
    const warmupHtml = `<!DOCTYPE html><html><head><meta charset="UTF-8"><link rel="stylesheet" href="${capturePlayerCssUrl}"><style>*{margin:0;padding:0;box-sizing:border-box}html,body{width:100%;height:100%;background:transparent;overflow:hidden}#player{width:100%;height:100%}</style></head><body><div id="player"></div><script src="${capturePlayerJsUrl}"></script><script>(function(){window.__warmup=null;var cfg={${skeletonPlayerKey}: '${skeletonPlayerUrl}',${atlasPlayerKey}: '${atlasRawUrl}',textures:${texUrls},showLoading:false,premultipliedAlpha:${atlasPremultipliedAlpha},preserveDrawingBuffer:true,alpha:true,backgroundColor:'#00000000',success:function(p){window.__warmup=p;},error:function(p,e){window.__warmupError=e;}};try{if(typeof spine.SpinePlayer==='function'){new spine.SpinePlayer('player',cfg);}else{window.__warmupError='spine.SpinePlayer is not a function';}}catch(e){window.__warmupError=e.message||e;}})();</script></body></html>`;
    await page.setContent(warmupHtml, { waitUntil: 'networkidle', timeout: 60000 });
    let names = [];
    for (let i = 0; i < 40; i++) {
      await new Promise(r => setTimeout(r, 500));
      if (page.isClosed()) break;
      try {
        const w = await page.evaluate(() => window);
        if (w.__warmup && w.__warmup.skeletonData && w.__warmup.skeletonData.animations) {
          names = w.__warmup.skeletonData.animations.map(a => a.name).filter(Boolean);
          break;
        }
        if (w.__warmupError) {
          if (w.spine && w.spine.SkeletonData) {
            try {
              const sd = await page.evaluate(() => {
                if (window.spine && window.spine.SkeletonData) {
                  const s = new window.spine.SkeletonData();
                  return { hasAnimations: !!s.animations, animNames: s.animations ? Object.keys(s.animations) : [] };
                }
                return null;
              });
              if (sd && sd.animNames.length > 0) { names = sd.animNames; break; }
            } catch {}
          }
          break;
        }
      } catch {}
    }
    return names;
  } finally {
    try { await page.close(); } catch {}
  }
}

const atlasLocalPath = path.join(firstSet.path, atlasFile);
let atlasContent = fs.readFileSync(atlasLocalPath, 'utf8');
atlasContent = atlasContent.replace(/^\.\.[\/\\]textures[\/\\]/gm, '');
const reconciledAtlas = reconcileDdsAtlasPages(atlasContent,textureFiles);
atlasContent = reconciledAtlas.text;
const atlasPremultipliedAlpha = readAtlasPremultipliedAlpha(atlasContent, isLegacyAtlasFormat(atlasContent));
if (isLegacy) {
  const legacyAtlas = stripLegacyPmaMetadata(atlasContent);
  atlasContent = legacyAtlas.text;
  if (legacyAtlas.removed) console.error(`LEGACY_ATLAS_PMA_STRIPPED=${legacyAtlas.removed}`);
}
const textureMetadata=textureFiles.map(name=>{
  let width=0,height=0;
  try{
    const fd=fs.openSync(path.join(firstSet.path,name),'r');
    try{
      const header=Buffer.alloc(24);
      if(fs.readSync(fd,header,0,24,0)===24&&
        header.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))){
        width=header.readUInt32BE(16);
        height=header.readUInt32BE(20);
      }
    }finally{fs.closeSync(fd);}
  }catch{}
  return {name,width,height};
});
const reconciledPages=reconcileAtlasPageReferences(atlasContent,textureMetadata);
atlasContent=reconciledPages.text;
if(reconciledPages.aliases||reconciledPages.unresolved)
  console.error('ATLAS_PAGE_RESOLUTION_COUNTS='+JSON.stringify({
    matched:reconciledPages.pages-reconciledPages.unresolved,
    aliases:reconciledPages.aliases,unresolved:reconciledPages.unresolved
  }));


const isDefault = args.animation && args.defaultAnimation && args.animation === args.defaultAnimation;

console.error(`Entry: ${args.uploadId}`);
console.error(`Set: ${firstSet.name}`);
console.error(`Skeleton: ${skeletonFile} (v${skeletonVersion})`);
console.error(`Skeleton bounds: ${rawSkelWidth}x${rawSkelHeight}`);
console.error(`Video dimensions: ${videoWidth}x${videoHeight} (from bounds + ${PAD_RATIO * 100}% padding)`);
console.error(`Atlas: ${atlasFile}`);
// Record one original Spine animation timeline only.
const captureAnimation = targetAnimation;
console.error(`Animation: ${captureAnimation}`);
console.error(`Is default: ${isDefault}`);

// Capture page builder. Keep the source/default skin unchanged. If it draws
// no visible content, the selected preview is blocked rather than relayered.
function buildCaptureHtml(activeSkin) {
const skinLine = typeof activeSkin === 'string' && activeSkin ? `    skin: ${JSON.stringify(activeSkin)},\n` : '';
const skinStackLine = Array.isArray(activeSkin) ? `var previewSkinStack = ${JSON.stringify(activeSkin)};` : 'var previewSkinStack = null;';
return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${capturePlayerCssUrl}">
<style>
* { margin: 0; padding: 0; box-sizing: border-box; }
html, body { width: 100%; height: 100%; background: ${args.alpha ? 'transparent' : '#050607'}; overflow: hidden; }
#player { width: 100%; height: 100%; }
</style>
</head>
<body>
<div id="player"></div>
<script src="${capturePlayerJsUrl}"></script>
<script>
(function() {
  window.__captureError = null;
  window.__animDuration = 0;
  window.__ready = false;

  var player;
  window.__resolveSpinePlayerCanvas = (${resolveSpinePlayerCanvas.toString()});
  window.__summarizeSpineRuntimeSkeleton = (${summarizeSpineRuntimeSkeleton.toString()});
  window.__captureCanvas = function () {
    var resolved = window.__resolveSpinePlayerCanvas(player, document);
    window.__captureCanvasSource = resolved.source;
    return resolved.canvas;
  };
  // Read the active WebGL framebuffer directly, then encode those pixels on a
  // separate 2D canvas. WebGL canvas toDataURL() and compositor screenshots
  // can both return blank frames even when readPixels sees the rendered scene.
  window.__captureCanvasPng = function () {
    // Read on the next browser frame, after Spine's own animation/render callback.
    return new Promise(function (resolve) {
      requestAnimationFrame(function () {
        try {
          var canvas = window.__captureCanvas();
          if (!canvas) return resolve(null);
          var gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
          if (!gl) return resolve(null);
          var width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
          if (!width || !height) return resolve(null);
          if (typeof gl.finish === 'function') gl.finish();
          var pixels = new Uint8Array(width * height * 4);
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
          var frameCanvas = document.createElement('canvas');
          frameCanvas.width = width;
          frameCanvas.height = height;
          var frameContext = frameCanvas.getContext('2d');
          if (!frameContext) return resolve(null);
          var imageData = frameContext.createImageData(width, height);
          var rowBytes = width * 4;
          for (var y = 0; y < height; y++) {
            var sourceOffset = (height - 1 - y) * rowBytes;
            imageData.data.set(pixels.subarray(sourceOffset, sourceOffset + rowBytes), y * rowBytes);
          }
          var corners = [0, (width - 1) * 4, (height - 1) * width * 4, (width * height - 1) * 4];
          var background = [0, 1, 2].map(function (channel) {
            var values = corners.map(function (offset) { return pixels[offset + channel]; }).sort(function (a, b) { return a - b; });
            return (values[1] + values[2]) / 2;
          });
          var rgbPeak = 0, alphaPeak = 0, opaquePixels = 0;
          var rgbVisiblePixels = 0, alphaVisiblePixels = 0;
          for (var p = 0; p < pixels.length; p += 4) {
            var red = pixels[p], green = pixels[p + 1], blue = pixels[p + 2], alpha = pixels[p + 3];
            rgbPeak = Math.max(rgbPeak, red, green, blue);
            alphaPeak = Math.max(alphaPeak, alpha);
            if (alpha >= 16) opaquePixels++;
            var contrast = Math.max(
              Math.abs(red - background[0]),
              Math.abs(green - background[1]),
              Math.abs(blue - background[2])
            );
            if (contrast >= 12) {
              rgbVisiblePixels++;
              if (alpha >= 16) alphaVisiblePixels++;
            }
          }
          var stats = {
            source: window.__captureCanvasSource || 'unknown',
            width: width,
            height: height,
            rgbPeak: rgbPeak,
            alphaPeak: alphaPeak,
            opaquePixels: opaquePixels,
            rgbVisiblePixels: rgbVisiblePixels,
            alphaVisiblePixels: alphaVisiblePixels,
            minVisiblePixels: Math.max(8, Math.ceil(width * height * 0.003))
          };
          frameContext.putImageData(imageData, 0, 0);
          resolve({ dataUrl: frameCanvas.toDataURL('image/png'), stats: stats });
        } catch (error) {
          window.__captureCanvasPngError = String(error && error.message || error);
          resolve(null);
        }
      });
    });
  };
  ${skinStackLine}
  window.__setPlayerAnimation = (${setPlayerAnimation.toString()});
  window.__detectSpineBoundsOutliers = (function detectSpineBoundsOutliers(rows) {
  const valid = (Array.isArray(rows) ? rows : []).filter(row =>
    Number.isInteger(row?.index) && [row.x, row.y, row.width, row.height].every(Number.isFinite) && row.width > 0 && row.height > 0
  );
  const median = values => { const sorted=[...values].sort((a,b)=>a-b); if(!sorted.length)return 0; const m=Math.floor(sorted.length/2); return sorted.length%2?sorted[m]:(sorted[m-1]+sorted[m])/2; };
  if(valid.length<5)return {excludedIndices:[],excludedSlots:[],stats:{totalRows:valid.length,excludedCount:0,reason:"insufficient-attachments"}};
  const medianCenterX=median(valid.map(r=>r.x+r.width/2)),medianCenterY=median(valid.map(r=>r.y+r.height/2));
  const medianArea=median(valid.map(r=>r.width*r.height)),medianDimension=median(valid.flatMap(r=>[r.width,r.height]));
  const areaLimit=Math.max(medianArea*100,100_000_000),distanceLimit=Math.max(medianDimension*8,1_000);
  const excluded=valid.filter(r=>r.width*r.height>areaLimit&&Math.hypot(r.x+r.width/2-medianCenterX,r.y+r.height/2-medianCenterY)>distanceLimit);
  return {excludedIndices:excluded.map(r=>r.index),excludedSlots:excluded.map(r=>String(r.slot||r.attachment||r.index)),stats:{totalRows:valid.length,excludedCount:excluded.length,medianArea,areaLimit,medianDimension,distanceLimit,medianCenterX,medianCenterY}};
});
  window.__fitPlayerToVisibleBounds = function (targetPlayer) {
    var p = targetPlayer || player;
    if (${hugeScene}) {
      return window.__viewportFitDiagnostics = { status: 'skipped', reason: 'explicit-game-camera' };
    }
    if (p && p.currentViewport && p.currentViewport.__locked) {
      return window.__viewportFitDiagnostics = { status: 'skipped', reason: 'explicit-author-viewport' };
    }
    var skeleton = p && p.skeleton;
    var animationName = window.__selectedAnimation || '';
    if (!skeleton || !skeleton.data || !animationName || !p.currentViewport) {
      return window.__viewportFitDiagnostics = { status: 'skipped', reason: 'missing-player-animation-or-viewport' };
    }
    var animation = typeof skeleton.data.findAnimation === 'function' ? skeleton.data.findAnimation(animationName) : null;
    if (!animation) return window.__viewportFitDiagnostics = { status: 'skipped', reason: 'animation-not-found', animationName: animationName };
    var originalAttachments = skeleton.slots.map(function (slot) { return slot.attachment; });
    var rows = [];
    var scratch = [0, 0];
    function makeVector() {
      var vector = spine.Vector2 ? new spine.Vector2() : { x: 0, y: 0 };
      if (typeof vector.set !== 'function') vector.set = function (x, y) { this.x = x; this.y = y; };
      return vector;
    }
    try {
      skeleton.updateWorldTransform();
      for (var index = 0; index < skeleton.slots.length; index++) {
        var attachment = originalAttachments[index];
        if (!attachment) continue;
        for (var other = 0; other < skeleton.slots.length; other++) {
          skeleton.slots[other].attachment = other === index ? attachment : null;
        }
        try {
          var slotOffset = makeVector(), slotSize = makeVector();
          skeleton.getBounds(slotOffset, slotSize, scratch);
          if ([slotOffset.x, slotOffset.y, slotSize.x, slotSize.y].every(Number.isFinite) && slotSize.x > 0 && slotSize.y > 0) {
            rows.push({ index:index, slot:skeleton.slots[index].data && skeleton.slots[index].data.name || '', attachment:attachment.name || '', x:slotOffset.x, y:slotOffset.y, width:slotSize.x, height:slotSize.y });
          }
        } catch (error) {}
      }
    } finally {
      for (var restoreIndex = 0; restoreIndex < skeleton.slots.length; restoreIndex++) skeleton.slots[restoreIndex].attachment = originalAttachments[restoreIndex];
      try { p.animationState && p.animationState.apply(skeleton); skeleton.updateWorldTransform(); } catch (error) {}
    }
    var detection = window.__detectSpineBoundsOutliers(rows);
    var excludedIndices = new Set(detection.excludedIndices || []);
    var duration = Number(animation.duration) || 0;
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    var blend = spine.MixBlend ? spine.MixBlend.setup : 0;
    var direction = spine.MixDirection ? spine.MixDirection.mixIn : 0;
    var steps = 60;
    for (var frame = 0; frame <= steps; frame++) {
      var time = duration > 0 ? duration * frame / steps : 0;
      try {
        skeleton.setToSetupPose();
        animation.apply(skeleton, time, time, false, [], 1, blend, direction);
        skeleton.updateWorldTransform();
        var hidden = [];
        excludedIndices.forEach(function (slotIndex) {
          var slot = skeleton.slots[slotIndex];
          if (!slot) return;
          hidden.push([slot, slot.attachment]);
          slot.attachment = null;
        });
        var offset = makeVector(), size = makeVector();
        skeleton.getBounds(offset, size, scratch);
        for (var hiddenIndex = 0; hiddenIndex < hidden.length; hiddenIndex++) hidden[hiddenIndex][0].attachment = hidden[hiddenIndex][1];
        if ([offset.x, offset.y, size.x, size.y].every(Number.isFinite) && size.x > 0 && size.y > 0) {
          minX = Math.min(minX, offset.x); minY = Math.min(minY, offset.y);
          maxX = Math.max(maxX, offset.x + size.x); maxY = Math.max(maxY, offset.y + size.y);
        }
      } catch (error) {}
    }
    try { skeleton.setToSetupPose(); if (p.animationState && typeof p.animationState.apply === 'function') p.animationState.apply(skeleton); skeleton.updateWorldTransform(); } catch (error) {}
    if (![minX, minY, maxX, maxY].every(Number.isFinite) || maxX <= minX || maxY <= minY) {
      return window.__viewportFitDiagnostics = { status:'skipped', reason:'no-measurable-bounds', excludedSlots:detection.excludedSlots, stats:detection.stats };
    }
    var bounds = { x:minX, y:minY, width:maxX-minX, height:maxY-minY };
    var canvas = p.canvas || document.querySelector('#player canvas');
    var rect = canvas && canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : null;
    var canvasWidth = rect && rect.width || canvas && canvas.width || ${videoWidth};
    var canvasHeight = rect && rect.height || canvas && canvas.height || ${videoHeight};
    var aspect = canvasWidth > 0 && canvasHeight > 0 ? canvasWidth / canvasHeight : ${videoWidth / videoHeight};
    var margin = 1.16;
    var width = Math.max(0.0001, bounds.width * margin), height = Math.max(0.0001, bounds.height * margin);
    if (width / height < aspect) width = height * aspect; else height = width / aspect;
    var centerX = bounds.x + bounds.width / 2, centerY = bounds.y + bounds.height / 2;
    var next = Object.assign({}, p.currentViewport, {
      x:centerX-width/2, y:centerY-height/2, width:width, height:height,
      padLeft:0, padRight:0, padTop:0, padBottom:0
    });
    p.previousViewport = Object.assign({}, next);
    p.currentViewport = next;
    p.viewportTransitionStart = performance.now();
    return window.__viewportFitDiagnostics = {
      status:'fitted', animation:animationName, bounds:bounds, viewport:next,
      excludedSlots:detection.excludedSlots, excludedCount:(detection.excludedIndices||[]).length,
      stats:detection.stats, canvasAspect:aspect
    };
  };
  // Peak brightness of the currently rendered frame (center sample).
  // Used by the exporter to detect "rendered nothing but background" and
  // mark the selected preview as blocked. Requires preserveDrawingBuffer (set below).
  window.__framePeak = function () {
    try {
      var c = window.__captureCanvas();
      if (!c) return -1;
      var g = c.getContext('webgl2') || c.getContext('webgl');
      if (!g) return -1;
      var w = g.drawingBufferWidth, h = g.drawingBufferHeight;
      if (!w || !h) return -1;
      // Check nine locations, not just the center of the game camera.
      // No pixels are persisted or sent to CI.
      var sw = Math.min(w, 112), sh = Math.min(h, 112);
      var buf = new Uint8Array(sw * sh * 4), mx = 0;
      for (var gy = 0; gy < 3; gy++) for (var gx = 0; gx < 3; gx++) {
        var x = Math.max(0, Math.round((w - sw) * gx / 2));
        var y = Math.max(0, Math.round((h - sh) * gy / 2));
        g.readPixels(x, y, sw, sh, g.RGBA, g.UNSIGNED_BYTE, buf);
        for (var i = 0; i < buf.length; i += 4) {
          var m = Math.max(buf[i], buf[i+1], buf[i+2]);
          if (m > mx) mx = m;
        }
      }
      return mx;
    } catch (e) { return -1; }
  };
  window.__frameSignature = function () {
    try {
      var c = window.__captureCanvas();
      if (!c) return '';
      var g = c.getContext('webgl2') || c.getContext('webgl');
      if (!g) return '';
      var w = g.drawingBufferWidth, h = g.drawingBufferHeight;
      if (!w || !h) return '';
      var sw = Math.min(w, 112), sh = Math.min(h, 112);
      var buf = new Uint8Array(sw * sh * 4), hash = 2166136261;
      for (var gy = 0; gy < 3; gy++) for (var gx = 0; gx < 3; gx++) {
        var x = Math.max(0, Math.round((w - sw) * gx / 2));
        var y = Math.max(0, Math.round((h - sh) * gy / 2));
        g.readPixels(x, y, sw, sh, g.RGBA, g.UNSIGNED_BYTE, buf);
        for (var i = 0; i < buf.length; i += 4) {
          hash = Math.imul(hash ^ buf[i], 16777619);
          hash = Math.imul(hash ^ buf[i + 1], 16777619);
          hash = Math.imul(hash ^ buf[i + 2], 16777619);
          hash = Math.imul(hash ^ buf[i + 3], 16777619);
        }
      }
      return (hash >>> 0).toString(16);
    } catch (e) { return ''; }
  };

  var config = {
    ${skeletonPlayerKey}: '${skeletonPlayerUrl}',
    ${atlasPlayerKey}: '${atlasRawUrl}',
    textures: ${JSON.stringify(textureRawUrls)},
    animation: ${captureAnimation ? JSON.stringify(captureAnimation) : 'undefined'},
${skinLine}    showLoading: false,
    premultipliedAlpha: ${atlasPremultipliedAlpha},
    preserveDrawingBuffer: true,
    alpha: true,
    backgroundColor: '${args.alpha ? '#00000000' : '#050607'}',
    viewport: ${hugeScene ? JSON.stringify({ x: -videoWidth / 2, y: -videoHeight / 2, width: videoWidth, height: videoHeight, padLeft: '0%', padRight: '0%', padTop: '0%', padBottom: '0%' }) : "{ padLeft: '0%', padRight: '0%', padTop: '0%', padBottom: '0%' }"},
    success: function (p) {
      player = p;
      window.__exportPlayer = p;
      var runtimeData = player.skeleton && player.skeleton.data || player.skeletonData;
      window.__playerReadySnapshot = {
        playerPresent: Boolean(player),
        playerSkeletonPresent: Boolean(player && player.skeleton),
        playerSkeletonDataPresent: Boolean(runtimeData),
        playerCanvasPresent: Boolean(player && player.canvas),
        playerAssetManagerPresent: Boolean(player && player.assetManager),
        runtimeAnimationCount: runtimeData && Array.isArray(runtimeData.animations) ? runtimeData.animations.length : 0,
        runtimeBoneCount: runtimeData && Array.isArray(runtimeData.bones) ? runtimeData.bones.length : 0,
        runtimeSlotCount: runtimeData && Array.isArray(runtimeData.slots) ? runtimeData.slots.length : 0,
        runtimeSkinCount: runtimeData && Array.isArray(runtimeData.skins) ? runtimeData.skins.length : 0
      };
      // Mirror the success-time snapshot into Node immediately. If a later
      // setContent/navigation replaces this document, the evidence survives.
      try {
        if (typeof window.__reportPlayerReadySnapshot === 'function') {
          window.__reportPlayerReadySnapshot(window.__playerReadySnapshot).catch(function () {});
        }
      } catch {}
      window.__animationNames = runtimeData && runtimeData.animations ? runtimeData.animations.map(function(a) { return a.name; }) : [];
      var runtimeSkins = runtimeData && runtimeData.skins;
      window.__skinNames = Array.isArray(runtimeSkins) ? runtimeSkins.map(function(s) { return s && s.name; }).filter(Boolean) : (runtimeSkins && typeof runtimeSkins === 'object' ? Object.keys(runtimeSkins) : []);
      window.__defaultSkinName = runtimeData && runtimeData.defaultSkin && runtimeData.defaultSkin.name ? runtimeData.defaultSkin.name : '';
      var runtimeSkinEntries = Array.isArray(runtimeSkins) ? runtimeSkins : (runtimeSkins && typeof runtimeSkins === 'object' ? Object.values(runtimeSkins) : []);
      window.__runtimeSkinDiscovery = {
        runtimeDataKeys: runtimeData ? Object.keys(runtimeData).slice(0, 48) : [],
        skinsType: Array.isArray(runtimeSkins) ? 'array' : (runtimeSkins === null ? 'null' : typeof runtimeSkins),
        skinCount: runtimeSkinEntries.length,
        skinNames: runtimeSkinEntries.map(function(s) { return s && (s.name || (s.data && s.data.name)) || ''; }).filter(Boolean).slice(0, 24),
        defaultSkinName: window.__defaultSkinName,
        defaultSkinAttachmentCount: runtimeData && runtimeData.defaultSkin && Array.isArray(runtimeData.defaultSkin.attachments) ? runtimeData.defaultSkin.attachments.length : null,
        skeletonDataAvailable: Boolean(player.skeleton && player.skeleton.data),
        legacySkeletonDataAvailable: Boolean(player.skeletonData)
      };
      // Explicit modular preview stacks combine base/head, body, and outfit
      // skins into one runtime Skin. This is opt-in per upload via config.json.
      var runtimeSkeleton = player.skeleton;
      if (Array.isArray(previewSkinStack) && previewSkinStack.length &&
          runtimeSkeleton && typeof runtimeSkeleton.setSkin === 'function' &&
          typeof spine.Skin === 'function') {
        var combinedPreviewSkin = new spine.Skin('preview-' + previewSkinStack.join('+'));
        var appliedPreviewSkinNames = [];
        for (var skinIndex = 0; skinIndex < previewSkinStack.length; skinIndex++) {
          var skinName = previewSkinStack[skinIndex];
          var sourceSkin = runtimeData && typeof runtimeData.findSkin === 'function'
            ? runtimeData.findSkin(skinName)
            : null;
          if (!sourceSkin && runtimeData && Array.isArray(runtimeData.skins)) {
            sourceSkin = runtimeData.skins.find(function(item) { return item && item.name === skinName; });
          }
          if (!sourceSkin && runtimeData && runtimeData.skins && !Array.isArray(runtimeData.skins)) {
            sourceSkin = runtimeData.skins[skinName] || null;
          }
          if (sourceSkin && typeof combinedPreviewSkin.addSkin === 'function') {
            combinedPreviewSkin.addSkin(sourceSkin);
            appliedPreviewSkinNames.push(skinName);
          }
        }
        if (appliedPreviewSkinNames.length === previewSkinStack.length) {
          runtimeSkeleton.setSkin(combinedPreviewSkin);
          if (typeof runtimeSkeleton.setupPoseSlots === 'function') runtimeSkeleton.setupPoseSlots();
          else if (typeof runtimeSkeleton.setSlotsToSetupPose === 'function') runtimeSkeleton.setSlotsToSetupPose();
          if (typeof runtimeSkeleton.updateWorldTransform === 'function') {
            try { runtimeSkeleton.updateWorldTransform(spine.Physics.update); }
            catch (e) { try { runtimeSkeleton.updateWorldTransform(); } catch (e2) {} }
          }
          window.__previewSkinStackApplied = appliedPreviewSkinNames.join('+');
        } else {
          window.__captureError = 'PREVIEW_SKIN_STACK_INCOMPLETE';
        }
      }
      // Some legacy Spine 3.8 players do not apply the implicit default skin
      // automatically. Apply the runtime's actual Skin object, never its name.
      var runtimeDefaultSkin = runtimeData && runtimeData.defaultSkin;
      if (${activeSkin === null ? 'true' : 'false'} && runtimeDefaultSkin && runtimeSkeleton &&
          typeof runtimeSkeleton.setSkin === 'function') {
        runtimeSkeleton.setSkin(runtimeDefaultSkin);
        if (typeof runtimeSkeleton.setupPoseSlots === 'function') runtimeSkeleton.setupPoseSlots();
        else if (typeof runtimeSkeleton.setSlotsToSetupPose === 'function') runtimeSkeleton.setSlotsToSetupPose();
        window.__defaultSkinApplied = true;
      }
      window.__selectedAnimation = ${JSON.stringify(captureAnimation)} ||
        window.__animationNames.find(function(name) { return /^idle$/i.test(name); }) ||
        window.__animationNames.find(function(name) { return /idle/i.test(name); }) ||
        window.__animationNames[0] || '';
      if (window.__selectedAnimation) window.__setPlayerAnimation(player, window.__selectedAnimation);
      window.__fitPlayerToVisibleBounds(player);
      window.__ready = true;
      var initialCanvas = window.__captureCanvas();
      window.__canvasWidth = initialCanvas ? initialCanvas.width : 0;
      window.__canvasHeight = initialCanvas ? initialCanvas.height : 0;
      
      // Older runtime TrackEntry implementations may report duration=0
      // even when the decoded animation has real keyframe timelines.
      try {
        var track = player.animationState ? player.animationState.getCurrent(0) : null;
        var trackDuration = Number(track && track.animation && track.animation.duration) || 0;
        var sourceAnimation = runtimeData && Array.isArray(runtimeData.animations)
          ? runtimeData.animations.find(function(a){ return a && a.name === window.__selectedAnimation; })
          : null;
        var skeletonDuration = Number(sourceAnimation && sourceAnimation.duration) || 0;
        var foundAnimation = runtimeData && typeof runtimeData.findAnimation === 'function'
          ? runtimeData.findAnimation(window.__selectedAnimation) : null;
        var foundDuration = Number(foundAnimation && foundAnimation.duration) || 0;
        window.__animDuration = Math.max(trackDuration, skeletonDuration, foundDuration);
      } catch (e) {}

      // Recording is started explicitly via window.__startRecording() AFTER
      // the canvas has reached its final size. Starting captureStream on the
      // initial 300x150 default canvas breaks the track when the player
      // resizes it: every recorded frame comes out black even though the
      // live canvas renders fine.
      window.__canvasSize = function () {
        var canvas = window.__captureCanvas();
        if (canvas) return [canvas.width, canvas.height];
        return [0, 0];
      };
      window.__startRecording = function () {
        try {
          var canvas = window.__captureCanvas();
          if (!canvas) return 'no-canvas';
          var stream = canvas.captureStream(${args.fps});
          var recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp9' });
          var chunks = [];
          recorder.ondataavailable = function(e) { if (e.data.size > 0) chunks.push(e.data); };
          recorder.onstop = function() {
            var blob = new Blob(chunks, { type: 'video/webm' });
            var reader = new FileReader();
            reader.onload = function() { window.__videoData = reader.result; };
            reader.readAsDataURL(blob);
          };
          recorder.start();

          window.__stopRecording = function() {
            if (recorder.state === 'recording') recorder.stop();
          };
          return 'recording';
        } catch (err) {
          return 'error: ' + err.message;
        }
      };
    },
    error: function (p, err) {
      window.__captureError = 'Player creation failed: ' + err;
    }
  };



  try {
    if (typeof spine.SpinePlayer === 'function') {
      new spine.SpinePlayer('player', config);
    } else {
      window.__captureError = 'spine.SpinePlayer is not a function';
    }
  } catch (e) {
    window.__captureError = 'Player creation failed: ' + (e.message || e);
  }
})();
</script>
</body>
</html>`;
}

const tempDir = path.join('/tmp', `spine-export-${Date.now()}`);
fs.mkdirSync(tempDir, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE } : {}),
  args: [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    // Modern headless Chrome requires ANGLE's SwiftShader backend and an
    // explicit opt-in for software WebGL. Without it, Spine Player can create
    // a player shell but WebGL VERSION is null and skeleton initialization
    // fails with `Cannot read properties of null (reading 'indexOf')`.
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--disable-gpu-sandbox',
    '--disable-features=Vulkan',
  ],
});

try {
  const context = await browser.newContext({
    viewport: { width: videoWidth, height: videoHeight },
    reducedMotion: 'no-preference',
  });
  const page = await context.newPage();
  const pageLifecycle = {
    closeCount: 0,
    crashCount: 0,
    mainFrameNavigationCount: 0,
    domContentLoadedCount: 0,
  };
  let playerReadySnapshotFromNode = null;
  let playerReadySnapshotNavigationCount = -1;
  let currentDocumentGeneration = 0;
  let playerReadySnapshotGeneration = -1;
  page.on('close', () => { pageLifecycle.closeCount++; });
  page.on('crash', () => { pageLifecycle.crashCount++; });
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame()) pageLifecycle.mainFrameNavigationCount++;
  });
  page.on('domcontentloaded', () => { pageLifecycle.domContentLoadedCount++; });
  await page.exposeFunction('__reportPlayerReadySnapshot', snapshot => {
    if (snapshot && typeof snapshot === 'object') {
      playerReadySnapshotFromNode = snapshot;
      playerReadySnapshotNavigationCount = pageLifecycle.mainFrameNavigationCount;
      playerReadySnapshotGeneration = currentDocumentGeneration;
    }
  });
  const webglProbe = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return { available: false, version: null };
    return { available: true, version: gl.getParameter(gl.VERSION),
      renderer: gl.getParameter(gl.RENDERER) };
  });
  if (!webglProbe.available || typeof webglProbe.version !== 'string' || !webglProbe.version)
    throw new Error('HEADLESS_WEBGL_UNAVAILABLE: ' + JSON.stringify(webglProbe));
  console.error('HEADLESS_WEBGL_READY ' + JSON.stringify(webglProbe));

  page.on('console', msg => console.error(`[BROWSER ${msg.type()}] ${msg.text()}`));
  page.on('pageerror', err => console.error(`[BROWSER ERROR] ${err.stack || err.message}`));

  await page.route(atlasRawUrl, async route => {
    await route.fulfill({
      status: 200,
      contentType: 'application/octet-stream',
      body: atlasContent,
    });
  });
  await page.route(skeletonPlayerUrl, async route => {
    console.error('SPINE_SKELETON_ROUTE_HIT=' + (skeletonIsJson ? 'json' : 'binary'));
    let body;
    if (!skeletonIsJson) {
      const rawBuffer = fs.readFileSync(skeletonFilePath);
      body = args.sanitizeSkel ? sanitizedSkelBuffer(rawBuffer, skeletonVersion) : rawBuffer;
    } else {
      const sourceJson = JSON.stringify(skeletonDocument.data);
      const runtimeJson = normalizeSpineJsonForLegacy38Runtime(sourceJson, skeletonVersion);
      if (runtimeJson !== sourceJson) console.error('LEGACY_SPINE38_SKIN_MAP_NORMALIZED=1');
      const reconciledAttachments = reconcileSpineJsonAttachmentPaths(runtimeJson, atlasContent);
      body = reconciledAttachments.text;
      if (reconciledAttachments.aliases)
        console.error('SPINE_JSON_ATLAS_ATTACHMENT_PATHS_RECONCILED=' + reconciledAttachments.aliases);
    }
    console.error('SPINE_SKELETON_ROUTE_BYTES=' + (Buffer.isBuffer(body) ? body.length : Buffer.byteLength(String(body))));
    await route.fulfill({
      status: 200,
      contentType: skeletonIsJson ? 'application/json' : 'application/octet-stream',
      body: body,
    });
  });
  for (const texFile of textureFiles) {
    const texUrl = rawUrl(texFile);
    const texPath = path.join(firstSet.path, texFile);
    const texExt = path.extname(texFile).toLowerCase();
    const texContentType = texExt === '.png' ? 'image/png' : texExt === '.webp' ? 'image/webp' : texExt === '.jpg' || texExt === '.jpeg' ? 'image/jpeg' : 'application/octet-stream';
    await page.route(texUrl, async route => {
      await route.fulfill({
        status: 200,
        contentType: texContentType,
        body: fs.readFileSync(texPath),
      });
    });
  }
  // An explicit config.defaultSkin is authoritative for the preview appearance.
  // Otherwise keep the runtime-native default first, then inspect declared skins.
  // The runtime default remains a fallback because it supplies base attachments
  // omitted by a selected modular outfit skin.
  const FRAME_PEAK_MIN = 40;
  let skinConfig = null;
  try {
    skinConfig = JSON.parse(fs.readFileSync(path.join(previewDir, 'config.json'), 'utf8'));
  } catch { /* uploads without a skin config keep the source/runtime discovery path */ }
  const configuredList = Array.isArray(skinConfig?.skins) ? skinConfig.skins
    : (skinConfig?.skins && typeof skinConfig.skins === 'object' ? Object.keys(skinConfig.skins) : []);
  const hasExplicitSkinList = configuredList.length > 0;
  const skinCandidates = orderedPreviewSkinCandidates(skinConfig);
  // JSON source skins are authoritative when no upload config lists selectable
  // skins. Bound fallbacks so huge Spine 3.8 skin maps cannot stall a batch.
  const sourceSkinNames = hasExplicitSkinList ? [] : readSkinNames(skeletonFilePath).slice(0, 12);
  for (const name of sourceSkinNames) {
    if (name && name.toLowerCase() !== 'default' && !skinCandidates.includes(name)) {
      skinCandidates.push(name);
    }
  }
  if (skinCandidates.length > 1) {
    console.error(`SOURCE_DECLARED_SKIN_FALLBACK=${skinCandidates.slice(1).join(',')}`);
  }

  let chosenSkin = null;
  let animDuration = 0;
  let effectiveDuration = 0;
  let captureDuration = 0;
  let canvasWidth = videoWidth;
  let canvasHeight = videoHeight;
  let videoDataUrl = null;
  let lastCaptureError = null;
  let lastVisibleFramePeak = -1;

  // WebGL readPixels sometimes returns an empty back buffer even when the
  // browser compositor draws the real skeleton. Confirm visible pixels from
  // a temporary on-screen canvas screenshot before declaring the art blank.
  async function compositedCanvasSignature() {
    try {
      const png=await page.locator('#player canvas').first().screenshot({type:'png',timeout:15000});
      return createHash('sha256').update(png).digest('hex');
    } catch { return ''; }
  }
  async function hasVisibleCompositedCanvas() {
    try {
      const png=await page.locator('#player canvas').first().screenshot({type:'png',timeout:15000});
      const rgb=execFileSync('ffmpeg',[
        '-v','error','-f','image2pipe','-i','pipe:0',
        '-vf','scale=64:64','-f','rawvideo','-pix_fmt','rgb24','pipe:1'
      ],{input:png,timeout:20000,maxBuffer:32768});
      return hasVisibleScreenshotPixels(rgb);
    } catch { return false; }
  }

  // Preload the default runtime once and freeze the full skin candidate list
  // before capture begins. This prevents adding new candidates while iterating.
  currentDocumentGeneration += 1;
  playerReadySnapshotFromNode = null;
  playerReadySnapshotNavigationCount = -1;
  playerReadySnapshotGeneration = -1;
  await page.setContent(buildCaptureHtml(null), { waitUntil: 'load', timeout: 60000 });
  let defaultReady = true;
  try {
    await page.waitForFunction(() => window.__ready === true || window.__captureError, { timeout: 60000, polling: 200 });
  } catch {
    defaultReady = false;
  }
  const defaultCaptureError = defaultReady
    ? await page.evaluate(() => window.__captureError || null)
    : 'Timed out waiting for player ready';
  const runtimeSkinDiscovery = await page.evaluate(() => window.__runtimeSkinDiscovery || {});
  console.error('SPINE_RUNTIME_SKIN_DISCOVERY=' + JSON.stringify(runtimeSkinDiscovery));
  const runtimeVisualDiscovery = await page.evaluate(() => {
    const p = window.__exportPlayer;
    const skeleton = p && p.skeleton;
    const data = skeleton && skeleton.data || p && p.skeletonData;
    const slots = skeleton && Array.isArray(skeleton.slots) ? skeleton.slots : [];
    const attached = slots.filter(slot => slot && slot.attachment);
    let atlasPages = [];
    try {
      const atlas = p && p.assetManager && p.config && p.config.atlasUrl ? p.assetManager.require(p.config.atlasUrl) : null;
      atlasPages = atlas && Array.isArray(atlas.pages) ? atlas.pages.map(page => ({
        name: page.name || '',
        width: page.width || 0,
        height: page.height || 0,
        textureLoaded: Boolean(page.texture),
        imageWidth: page.texture && page.texture._image ? (page.texture._image.naturalWidth || page.texture._image.width || 0) : 0,
        imageHeight: page.texture && page.texture._image ? (page.texture._image.naturalHeight || page.texture._image.height || 0) : 0
      })) : [];
    } catch (error) {
      atlasPages = [{ error: String(error && error.message || error) }];
    }
    return {
      activeSkin: skeleton && skeleton.skin && skeleton.skin.name || '',
      defaultSkin: data && data.defaultSkin && data.defaultSkin.name || '',
      slotCount: slots.length,
      attachedSlotCount: attached.length,
      attachmentSamples: attached.slice(0, 16).map(slot => ({
        slot: slot.data && slot.data.name || '',
        attachment: slot.attachment && slot.attachment.name || '',
        region: slot.attachment && slot.attachment.region && slot.attachment.region.name || '',
        page: slot.attachment && slot.attachment.region && slot.attachment.region.page && slot.attachment.region.page.name || '',
        bone: slot.bone && slot.bone.data && slot.bone.data.name || ''
      })),
      atlasPages
    };
  });
  console.error('SPINE_RUNTIME_VISUAL_DIAGNOSTICS=' + JSON.stringify(runtimeVisualDiscovery));
  if (!defaultCaptureError) {
    const runtimeSkinNames = await page.evaluate(() => ({ names: window.__skinNames || [], defaultName: window.__defaultSkinName || '' }));
    // Older Spine runtimes may omit named skins from runtime metadata.
    // Retry only selectable source/runtime-declared names after the native
    // default. The synthetic "default" alias is represented by null and is never
    // passed to setSkinByName, even when legacy JSON/runtime metadata exposes it.
    // Retry only a genuinely named defaultSkin when the runtime reports one.
    const runtimeDefaultName = typeof runtimeSkinNames.defaultName === 'string'
      ? runtimeSkinNames.defaultName.trim() : '';
    if (runtimeDefaultName && runtimeDefaultName.toLowerCase() !== 'default' &&
        !skinCandidates.includes(runtimeDefaultName) &&
        skinCandidates.length < 13) {
      skinCandidates.push(runtimeDefaultName);
      console.error('SOURCE_RUNTIME_DEFAULT_SKIN_FALLBACK=1');
    }
    const runtimeFallbacks = hasExplicitSkinList ? [] : runtimeSkinNames.names.slice(0, 12);
    for (const name of [...runtimeFallbacks, ...sourceSkinNames]) {
      const normalizedName = typeof name === 'string' ? name.trim() : '';
      if (normalizedName && normalizedName.toLowerCase() !== 'default' &&
          !skinCandidates.includes(normalizedName) && skinCandidates.length < 13) {
        skinCandidates.push(normalizedName);
      }
    }
  }

  for (let skinIndex = 0; skinIndex < skinCandidates.length; skinIndex++) {
    const skin = skinCandidates[skinIndex];
    const label = Array.isArray(skin) ? `[${skin.join('+')}]` : (skin === null ? '(default)' : `'${skin}'`);
    const useInitialDefaultPage = skinIndex === 0 && skin === null;
    if (!useInitialDefaultPage) {
      currentDocumentGeneration += 1;
      playerReadySnapshotFromNode = null;
      playerReadySnapshotNavigationCount = -1;
      playerReadySnapshotGeneration = -1;
      await page.setContent(buildCaptureHtml(skin), { waitUntil: 'load', timeout: 60000 });
    }
    let ready = useInitialDefaultPage ? defaultReady : true;
    if (!useInitialDefaultPage) {
      try {
        await page.waitForFunction(() => window.__ready === true || window.__captureError, { timeout: 60000, polling: 200 });
      } catch {
        ready = false;
      }
    }
    const error = useInitialDefaultPage
      ? defaultCaptureError
      : (ready ? await page.evaluate(() => window.__captureError || null) : 'Timed out waiting for player ready');
    if (error) {
      lastCaptureError = error;
      console.error(`Capture with skin ${label} failed: ${error}`);
      break; // player/skeleton broken — another skin will not fix it
    }
    const viewportFitDiagnostics = await page.evaluate(() => window.__viewportFitDiagnostics || null);
    console.error('SPINE_VIEWPORT_FIT_DIAGNOSTICS=' + JSON.stringify(viewportFitDiagnostics));
    if (Array.isArray(skin)) {
      const appliedSkinStack = await page.evaluate(() => window.__previewSkinStackApplied || '');
      if (!appliedSkinStack) {
        lastCaptureError = 'PREVIEW_SKIN_STACK_NOT_APPLIED';
        console.error('PREVIEW_SKIN_STACK_NOT_APPLIED');
        break; // never publish a partial default-skin preview when a stack was requested
      }
      console.error('PREVIEW_SKIN_STACK_APPLIED=' + appliedSkinStack);
    }

    // Stable, non-sensitive stage markers distinguish startup from later visibility failure.
    console.error('PLAYER_READY=1');
    // Emit a bounded structural snapshot before capture probes. Spine Player 3.8
    // exposes runtime objects differently across builds; distinguish a missing
    // skeleton instance from a missing skeleton data graph.
    const runtimeStructure = await page.evaluate(() => {
      const p = window.__exportPlayer;
      const s = p && p.skeleton;
      const d = s && s.data || p && p.skeletonData;
      const keys = value => value && typeof value === 'object' ? Object.keys(value).slice(0, 48) : [];
      return {
        playerKeys: keys(p), skeletonPresent: Boolean(s), skeletonKeys: keys(s),
        skeletonDataPresent: Boolean(d), skeletonDataKeys: keys(d),
        boneCount: Array.isArray(d && d.bones) ? d.bones.length : -1,
        slotCount: Array.isArray(d && d.slots) ? d.slots.length : -1,
        skinCount: Array.isArray(d && d.skins) ? d.skins.length : -1,
        animationCount: Array.isArray(d && d.animations) ? d.animations.length : -1,
        runtimeBones: Array.isArray(s && s.bones) ? s.bones.length : -1,
        runtimeSlots: Array.isArray(s && s.slots) ? s.slots.length : -1,
        runtimeDrawOrder: Array.isArray(s && s.drawOrder) ? s.drawOrder.length : -1,
        assetManagerKeys: keys(p && p.assetManager), configKeys: keys(p && p.config),
      };
    }).catch(error => ({ snapshotError: String(error && error.message || error) }));
    console.error('SPINE_RUNTIME_STRUCTURE=' + JSON.stringify(runtimeStructure));
    console.error(Array.isArray(skin) ? 'SOURCE_SKIN_MODE=explicit-composite' : 'SOURCE_SKIN_MODE=default');
    console.error('SOURCE_SKIN_FALLBACK=runtime-discovered');

    const runtimeAnimations = await page.evaluate(() => window.__animationNames || []);
    const pinnedAnimation = resolvePreviewAnimation(
      runtimeAnimations,
      autoAnimation ? '' : targetAnimation,
      args.allowVisibleTrackFallback,
    );
    if (!autoAnimation && pinnedAnimation !== targetAnimation) {
      console.error('REQUESTED_ANIMATION_FALLBACK=1');
    }
    if (!pinnedAnimation || !runtimeAnimations.includes(pinnedAnimation)) {
      lastCaptureError = 'SELECTED_SPINE_ANIMATION_UNAVAILABLE';
      console.error('SELECTED_SPINE_ANIMATION_UNAVAILABLE');
      break;
    }
    targetAnimation = pinnedAnimation;
    console.error('SPINE_SELECTED_ANIMATION_B64=' + Buffer.from(targetAnimation, 'utf8').toString('base64'));
    if (!availableAnimations.length) availableAnimations.push(...runtimeAnimations);
    animDuration = await page.evaluate(() => window.__animDuration || 0);
    canvasWidth = await page.evaluate(() => window.__canvasWidth || 0) || videoWidth;
    canvasHeight = await page.evaluate(() => window.__canvasHeight || 0) || videoHeight;

    // Fallback: if the player reported duration=0 (e.g. Spine 4.2.x JSON with
    // no top-level 'duration' field), compute it from raw JSON timeline data.
    effectiveDuration = animDuration;
    if (effectiveDuration <= 0 && targetAnimation) {
      const fallbackDuration = readJsonAnimationDuration(skeletonFilePath, targetAnimation);
      if (fallbackDuration > 0) {
        console.error(`Player reported duration=0, using JSON timeline max time=${fallbackDuration}s for '${targetAnimation}'`);
        effectiveDuration = fallbackDuration;
      }
    }

    // Let a few frames render, then wait for the canvas backing store to
    // settle at its final size. Starting the recorder earlier (on the
    // initial 300x150 canvas) breaks the capture track on resize.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    let canvasSize = [0, 0];
    let stableCount = 0;
    for (let i = 0; i < 20; i++) {
      const s = await page.evaluate(() => (typeof window.__canvasSize === 'function' ? window.__canvasSize() : [0, 0]));
      if (s[0] > 0 && s[0] === canvasSize[0] && s[1] === canvasSize[1]) {
        stableCount++;
        if (stableCount >= 2) break;
      } else {
        stableCount = 0;
      }
      canvasSize = s;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    canvasWidth = canvasSize[0] || videoWidth;
    canvasHeight = canvasSize[1] || videoHeight;
    let framePeak = await page.evaluate(() => (typeof window.__framePeak === 'function' ? window.__framePeak() : -1));
    if (args.allowVisibleTrackFallback) {
      const scoreAnimation = name => {
        let score = 0;
        if (/idle|loop|walk|run|move|attack|play|breathe|talk|hit/i.test(name)) score += 20;
        if (/background|bkg|camera|intro|outro|transition|popup|overlay/i.test(name)) score -= 30;
        return score;
      };
      const alternatives = runtimeAnimations
        .filter(name => typeof name === 'string' && name && name !== targetAnimation)
        .sort((a, b) => scoreAnimation(b) - scoreAnimation(a) ||
          runtimeAnimations.indexOf(a) - runtimeAnimations.indexOf(b));
      const candidates = [targetAnimation, ...alternatives.slice(0, 7)];
      let acceptedAnimation = '';
      for (let candidateIndex = 0; candidateIndex < candidates.length; candidateIndex++) {
        const candidate = candidates[candidateIndex];
        const candidateInfo = await page.evaluate(name => {
          const p = window.__exportPlayer;
          if (!p || !p.animationState) return null;
          const data = p.skeleton && p.skeleton.data || p.skeletonData;
          const animation = data && typeof data.findAnimation === 'function'
            ? data.findAnimation(name)
            : (data && data.animations || []).find(item => item && item.name === name);
          try {
            window.__setPlayerAnimation(p, name);
            window.__selectedAnimation = name;
            window.__animDuration = animation && Number(animation.duration) || 0;
            return { duration: window.__animDuration };
          } catch { return null; }
        }, candidate);
        if (!candidateInfo) continue;
        // A short fixed probe falsely rejects slow idle/breathing loops whose
        // visible pose changes later in their source timeline. Sample a bounded
        // duration-aware window; never accept a static poster as moving video.
        const probeWindowMs = Math.min(5000, Math.max(1800,
          Math.round((Number(candidateInfo.duration) || 2) * 1000)));
        const probeIntervalMs = Math.max(600, Math.floor(probeWindowMs / 3));
        await new Promise(resolve => setTimeout(resolve, probeIntervalMs));
        let candidatePeak = await page.evaluate(() =>
          typeof window.__framePeak === 'function' ? window.__framePeak() : -1).catch(() => -1);
        if (candidatePeak < FRAME_PEAK_MIN && await hasVisibleCompositedCanvas())
          candidatePeak = FRAME_PEAK_MIN;
        const signatureA = await compositedCanvasSignature();
        await new Promise(resolve => setTimeout(resolve, probeIntervalMs));
        const signatureB = await compositedCanvasSignature();
        await new Promise(resolve => setTimeout(resolve, probeIntervalMs));
        const signatureC = await compositedCanvasSignature();
        const changing = Boolean(signatureA && signatureB && signatureC &&
          (signatureA !== signatureB || signatureB !== signatureC));
        if (candidatePeak >= FRAME_PEAK_MIN && changing) {
          targetAnimation = candidate;
          animDuration = Number(candidateInfo.duration) || 0;
          effectiveDuration = animDuration > 0
            ? animDuration
            : readJsonAnimationDuration(skeletonFilePath, targetAnimation);
          framePeak = candidatePeak;
          acceptedAnimation = candidate;
          console.error(candidateIndex === 0
            ? 'REQUESTED_TRACK_VISIBLE_AND_MOVING=1'
            : 'SOURCE_TRACK_FALLBACK_VISIBLE_AND_MOVING=1');
          break;
        }
      }
      if (!acceptedAnimation) {
        const runtimeDiagnostics = await page.evaluate(() => {
          const p = window.__exportPlayer;
          const skeleton = p && p.skeleton;
          const data = skeleton && skeleton.data || p && p.skeletonData;
          const track = p && p.animationState && p.animationState.getCurrent(0);
          const offset = { x: 0, y: 0 };
          const size = { x: 0, y: 0 };
          try {
            skeleton && skeleton.updateWorldTransform && skeleton.updateWorldTransform();
            skeleton && skeleton.getBounds && skeleton.getBounds(offset, size);
          } catch {}
          let atlasPages = [];
          try {
            const atlas = p && p.assetManager && p.config && p.config.atlasUrl
              ? p.assetManager.require(p.config.atlasUrl)
              : null;
            atlasPages = atlas && Array.isArray(atlas.pages) ? atlas.pages.map(page => ({
              name: page.name || '',
              width: page.width || 0,
              height: page.height || 0,
              textureLoaded: Boolean(page.texture),
              textureWidth: page.texture && page.texture._image
                ? (page.texture._image.naturalWidth || page.texture._image.width || 0)
                : 0,
              textureHeight: page.texture && page.texture._image
                ? (page.texture._image.naturalHeight || page.texture._image.height || 0)
                : 0,
              glTextureCreated: Boolean(page.texture && page.texture.texture),
            })) : [];
          } catch (error) {
            atlasPages = [{ error: String(error && error.message || error) }];
          }
          try {
            if (p && p.config && p.config.debug) {
              p.config.debug.bones = true;
              p.config.debug.regions = true;
              p.config.debug.bounds = true;
            }
          } catch {}
          const runtimeBones = data && Array.isArray(data.bones) ? data.bones : [];
          const runtimeSlots = data && Array.isArray(data.slots) ? data.slots : [];
          const runtimeSkins = data && Array.isArray(data.skins) ? data.skins : [];
          return {
            playerReadySnapshot: window.__playerReadySnapshot || null,
            playerPresent: Boolean(p),
            spineRuntimePresent: Boolean(window.spine && typeof window.spine.SpinePlayer === 'function'),
            playerElementPresent: Boolean(document.getElementById('player')),
            captureCanvasPresent: typeof window.__captureCanvas === 'function' && Boolean(window.__captureCanvas()),
            canvasElementCount: document.querySelectorAll('canvas').length,
            captureErrorPresent: Boolean(window.__captureError),
            warmupPlayerPresent: Boolean(window.__warmup),
            warmupErrorPresent: Boolean(window.__warmupError),
            playerSkeletonPresent: Boolean(p && p.skeleton),
            playerSkeletonDataPresent: Boolean(data),
            playerCanvasPresent: Boolean(p && p.canvas),
            playerAssetManagerPresent: Boolean(p && p.assetManager),
            runtimeAnimationNames: data && Array.isArray(data.animations) ? data.animations.map(item => item && item.name).filter(Boolean) : [],
            runtimeBoneCount: runtimeBones.length,
            runtimeSlotCount: runtimeSlots.length,
            runtimeSkinCount: runtimeSkins.length,
            selectedAnimation: window.__selectedAnimation || '',
            trackAnimation: track && track.animation && track.animation.name || '',
            trackTime: track && Number(track.trackTime) || 0,
            defaultSkin: data && data.defaultSkin && data.defaultSkin.name || '',
            skinNames: window.__skinNames || [],
            activeSkin: skeleton && skeleton.skin && skeleton.skin.name || '',
            bounds: { x: offset.x, y: offset.y, width: size.x, height: size.y },
            attachedSlots: skeleton && Array.isArray(skeleton.slots)
              ? skeleton.slots.map((slot, slotIndex) => slot && slot.attachment ? ({
                  slotIndex,
                  attachmentType: window.spine && window.spine.MeshAttachment && slot.attachment instanceof window.spine.MeshAttachment
                    ? 'mesh'
                    : window.spine && window.spine.RegionAttachment && slot.attachment instanceof window.spine.RegionAttachment
                      ? 'region'
                      : Number.isInteger(slot.attachment.worldVerticesLength) ? 'vertex' : 'other',
                  slot: slot.data && slot.data.name || '',
                  attachment: slot.attachment && slot.attachment.name || '',
                  region: slot.attachment && slot.attachment.region && slot.attachment.region.name || '',
                  attachmentSize: slot.attachment ? { width: slot.attachment.width || 0, height: slot.attachment.height || 0 } : null,
                  regionUV: slot.attachment && slot.attachment.region ? {
                    u: slot.attachment.region.u || 0,
                    v: slot.attachment.region.v || 0,
                    u2: slot.attachment.region.u2 || 0,
                    v2: slot.attachment.region.v2 || 0,
                  } : null,
                  regionSize: slot.attachment && slot.attachment.region ? {
                    width: slot.attachment.region.width || 0,
                    height: slot.attachment.region.height || 0,
                    originalWidth: slot.attachment.region.originalWidth || 0,
                    originalHeight: slot.attachment.region.originalHeight || 0,
                    u: slot.attachment.region.u || 0,
                    v: slot.attachment.region.v || 0,
                    u2: slot.attachment.region.u2 || 0,
                    v2: slot.attachment.region.v2 || 0,
                  } : null,
                  pageLoaded: Boolean(slot.attachment && slot.attachment.region && slot.attachment.region.page && slot.attachment.region.page.texture),
                  image: slot.attachment && slot.attachment.region && slot.attachment.region.page && slot.attachment.region.page.texture && slot.attachment.region.page.texture._image
                    ? {
                        width: slot.attachment.region.page.texture._image.naturalWidth || slot.attachment.region.page.texture._image.width || 0,
                        height: slot.attachment.region.page.texture._image.naturalHeight || slot.attachment.region.page.texture._image.height || 0,
                      }
                    : null,
                  slotColor: slot.color ? { r: slot.color.r, g: slot.color.g, b: slot.color.b, a: slot.color.a } : null,
                  attachmentColor: slot.attachment && slot.attachment.color
                    ? { r: slot.attachment.color.r, g: slot.attachment.color.g, b: slot.attachment.color.b, a: slot.attachment.color.a }
                    : null,
                  worldVertices: computeSpineAttachmentWorldVertices(slot.attachment, slot),
                  bone: slot.bone && slot.bone.data && slot.bone.data.name || '',
                }) : null).filter(Boolean)
              : [],
            ...window.__summarizeSpineRuntimeSkeleton(skeleton),
            atlasPages,
            assetErrors: p && p.assetManager && p.assetManager.getErrors ? p.assetManager.getErrors() : [],
            gl: p && p.context && p.context.gl ? {
              error: p.context.gl.getError(),
              contextLost: p.context.gl.isContextLost(),
            } : null,
            canvas: p && p.canvas ? { width: p.canvas.width, height: p.canvas.height } : null,
            viewport: p && p.currentViewport ? {
              x: p.currentViewport.x, y: p.currentViewport.y,
              width: p.currentViewport.width, height: p.currentViewport.height,
              padLeft: p.currentViewport.padLeft, padRight: p.currentViewport.padRight,
              padTop: p.currentViewport.padTop, padBottom: p.currentViewport.padBottom,
            } : null,
            configuredViewport: p && p.config ? p.config.viewport : null,
          };
        }).catch(error => ({ diagnosticError: String(error && error.message || error) }));
        await page.waitForTimeout(50);
        runtimeDiagnostics.playerReadySnapshot =
          runtimeDiagnostics.playerReadySnapshot || playerReadySnapshotFromNode;
        runtimeDiagnostics.playerReadySnapshotGeneration = playerReadySnapshotGeneration;
        runtimeDiagnostics.currentDocumentGeneration = currentDocumentGeneration;
        runtimeDiagnostics.pageLifecycle = {
          ...pageLifecycle,
          pageClosed: page.isClosed(),
          contextPageCount: context.pages().length,
        };
        runtimeDiagnostics.readySnapshotCurrentDocument =
          Boolean(playerReadySnapshotFromNode) &&
          playerReadySnapshotGeneration === currentDocumentGeneration &&
          playerReadySnapshotNavigationCount === pageLifecycle.mainFrameNavigationCount;
        console.error('SPINE_RUNTIME_DIAGNOSTICS=' + JSON.stringify(sanitizeRuntimeDiagnostics(runtimeDiagnostics)));
        lastCaptureError = 'No source animation produced visible changing frames';
        console.error('NO_VISIBLE_MOVING_SOURCE_TRACK');
        continue;
      }
    }
    if(framePeak<FRAME_PEAK_MIN && await hasVisibleCompositedCanvas()) {
      framePeak=FRAME_PEAK_MIN;
      console.error('VISIBLE_COMPOSITED_SPINE_CANVAS');
    }
    // Some genuine animations start with hidden/faded attachments. A single
    // frame at ~1s is not enough to declare the SAME animation invisible.
    // Sample a bounded section of the existing timeline, never another name.
    if(framePeak<FRAME_PEAK_MIN) {
      const probeWindowMs=Math.min(3500,Math.max(1000,
        Math.round((effectiveDuration>0?effectiveDuration:2)*1000)));
      let probes=0;
      for(let sample=0;sample<6&&framePeak<FRAME_PEAK_MIN;sample++) {
        await new Promise(resolve=>setTimeout(resolve,probeWindowMs/6));
        probes++;
        framePeak=await page.evaluate(()=>
          typeof window.__framePeak==='function'?window.__framePeak():-1).catch(()=>-1);
        if(framePeak<FRAME_PEAK_MIN&&await hasVisibleCompositedCanvas())
          framePeak=FRAME_PEAK_MIN;
      }
      console.error('SAME_ANIMATION_VISIBILITY_PROBES='+probes+
        ' VISIBLE='+String(framePeak>=FRAME_PEAK_MIN));
    }
    // Without the repair-only fallback flag, the exact requested/default
    // animation remains mandatory. When fallback is enabled, targetAnimation
    // has already passed visible-pixel and changing-frame checks above; the
    // original source defaultAnimation remains untouched in the index.
    console.error(`Skin ${label}: frame peak=${framePeak}, canvas=${canvasWidth}x${canvasHeight}, duration=${animDuration}s`);
    if (framePeak < FRAME_PEAK_MIN) {
      // The selected track exists but produces no visible pixels. Capture the
      // same structural snapshot as the no-moving-track path so this failure
      // class cannot silently omit the geometry/viewport evidence.
      const visibilityDiagnostics = await page.evaluate(() => {
        const p = window.__exportPlayer;
        const skeleton = p && p.skeleton;
        const offset = { x: 0, y: 0 }, size = { x: 0, y: 0 };
        try {
          skeleton && skeleton.updateWorldTransform && skeleton.updateWorldTransform();
          skeleton && skeleton.getBounds && skeleton.getBounds(offset, size);
        } catch {}
        const attachedSlots = skeleton && Array.isArray(skeleton.slots)
          ? skeleton.slots.map((slot, slotIndex) => {
              if (!slot || !slot.attachment) return null;
              const attachment = slot.attachment;
              const vertices = [];
              try {
                if (window.spine && window.spine.RegionAttachment &&
                    attachment instanceof window.spine.RegionAttachment) {
                  const world = new Float32Array(8);
                  attachment.computeWorldVertices(slot.bone || slot, world, 0, 2);
                  vertices.push(...world);
                } else if (typeof attachment.computeWorldVertices === 'function' &&
                    Number.isInteger(attachment.worldVerticesLength)) {
                  const world = new Float32Array(attachment.worldVerticesLength);
                  attachment.computeWorldVertices(slot, 0, world.length, world, 0, 2);
                  vertices.push(...world);
                }
              } catch {}
              const region = attachment.region || null;
              const page = region && region.page || null;
              const image = page && page.texture && page.texture._image || null;
              return {
                slotIndex,
                attachmentType: window.spine && window.spine.MeshAttachment && attachment instanceof window.spine.MeshAttachment
                  ? 'mesh'
                  : window.spine && window.spine.RegionAttachment && attachment instanceof window.spine.RegionAttachment
                    ? 'region' : Number.isInteger(attachment.worldVerticesLength) ? 'vertex' : 'other',
                attachmentSize: { width: attachment.width || 0, height: attachment.height || 0 },
                regionUV: region ? { u: region.u || 0, v: region.v || 0, u2: region.u2 || 0, v2: region.v2 || 0 } : null,
                regionSize: region ? { width: region.width || 0, height: region.height || 0,
                  originalWidth: region.originalWidth || 0, originalHeight: region.originalHeight || 0 } : null,
                pageLoaded: Boolean(page && page.texture),
                image: image ? { width: image.naturalWidth || image.width || 0, height: image.naturalHeight || image.height || 0 } : null,
                slotColor: slot.color ? { a: slot.color.a } : null,
                attachmentColor: attachment.color ? { a: attachment.color.a } : null,
                worldVertices: vertices,
              };
            }).filter(Boolean) : [];
        const bones = skeleton && Array.isArray(skeleton.bones)
          ? skeleton.bones.map(bone => ({ x: bone.worldX, y: bone.worldY,
              scaleX: bone.a, scaleY: bone.d })) : [];
        let atlasPages = [];
        try {
          const atlas = p && p.assetManager && p.config && p.config.atlasUrl
            ? p.assetManager.require(p.config.atlasUrl) : null;
          atlasPages = atlas && Array.isArray(atlas.pages) ? atlas.pages.map(page => ({
            textureLoaded: Boolean(page.texture),
            textureWidth: page.texture && page.texture._image
              ? page.texture._image.naturalWidth || page.texture._image.width || 0 : 0,
            textureHeight: page.texture && page.texture._image
              ? page.texture._image.naturalHeight || page.texture._image.height || 0 : 0,
          })) : [];
        } catch {}
        const track = p && p.animationState && p.animationState.getCurrent(0);
        return {
          selectedAnimation: window.__selectedAnimation || '',
          trackAnimation: track && track.animation && track.animation.name || '',
          trackTime: track && Number(track.trackTime) || 0,
          defaultSkin: skeleton && skeleton.data && skeleton.data.defaultSkin ? 'present' : '',
          skinNames: window.__skinNames || [],
          activeSkin: skeleton && skeleton.skin ? 'present' : '',
          bounds: { x: offset.x, y: offset.y, width: size.x, height: size.y },
          attachedSlots, bones, atlasPages,
          // Include the exact Spine 3.8 Bone matrix/local-transform snapshot in
          // the visibility-failure path too. The no-moving-track path already
          // uses this helper; omitting it here hid the actual cause of NaN
          // attachment vertices behind a list of world positions only.
          ...window.__summarizeSpineRuntimeSkeleton(skeleton),
          gl: p && p.context && p.context.gl ? {
            error: p.context.gl.getError(), contextLost: p.context.gl.isContextLost()
          } : null,
          canvas: p && p.canvas ? { width: p.canvas.width, height: p.canvas.height } : null,
          viewport: p && p.currentViewport ? {
            x: p.currentViewport.x, y: p.currentViewport.y,
            width: p.currentViewport.width, height: p.currentViewport.height
          } : null,
        };
      }).catch(() => ({ diagnosticCaptureFailed: true }));
      console.error('SPINE_RUNTIME_DIAGNOSTICS=' + JSON.stringify(sanitizeRuntimeDiagnostics(visibilityDiagnostics)));
      lastCaptureError = 'No visible pixels from the selected source skin';
      console.error('NO_VISIBLE_SPINE_FRAME');
      continue;
    }

    lastVisibleFramePeak = Math.max(lastVisibleFramePeak, framePeak);

    // Preserve only the selected animation's own duration.
    captureDuration = Math.min(effectiveDuration, MAX_PREVIEW_CAPTURE_SECONDS);
    if (captureDuration < effectiveDuration) {
      console.error(`PREVIEW_CAPTURE_DURATION_CAPPED source=${effectiveDuration}s preview=${captureDuration}s`);
    }
    // A 1/30-second fallback produces a technically decodable but invisible
    // 8-frame clip. When an old binary omits a duration, sample a real 2s
    // loop of the actual Spine runtime instead. Source duration stays marked
    // unknown; the resulting preview duration is measured from the recording.
    if (!(captureDuration >= 0.5) && availableAnimations.includes(targetAnimation)) {
      captureDuration = 2;
      console.error('ANIMATION_SOURCE_DURATION_UNKNOWN: capturing 2s live preview loop');
    }
    if (!(captureDuration >= 0.5)) throw new Error('Cannot establish playable animation duration');
    if (args.alpha) {
      const framesDir = path.join(tempDir, 'alpha-frames');
      fs.mkdirSync(framesDir, { recursive: true });
      await page.clock.install({ time: new Date('2020-01-01T00:00:00Z') });
      await page.clock.pauseAt(new Date('2020-01-01T00:01:00Z'));
      await page.evaluate(name => {
        const p = window.__exportPlayer;
        window.__setPlayerAnimation(p, name);
      }, targetAnimation);
      const count = Math.max(1, Math.ceil(captureDuration * args.fps));
      for (let index = 0; index < count; index++) {
        await page.clock.runFor(1000 / args.fps);
        const png = await page.evaluate(() => window.__exportPlayer.canvas.toDataURL('image/png').split(',')[1]);
        fs.writeFileSync(path.join(framesDir, `${String(index).padStart(6, '0')}.png`), Buffer.from(png, 'base64'));
      }
      videoDataUrl = 'alpha-frames';
      chosenSkin = skin;
      break;
    }
    // Rewind the SAME source animation so the recorded video starts at its
    // actual first key, rather than in the middle of the visibility probe.
    if(targetAnimation) {
      const reset=await page.evaluate(name=>{
        const p=window.__exportPlayer;
        if(!p?.animationState)return false;
        try {
          window.__setPlayerAnimation(p, name);
          return true;
        }catch{return false;}
      },targetAnimation);
      if(!reset)throw new Error('SELECTED_SPINE_ANIMATION_RESET_FAILED');
    }
    // Start recording only now, on the settled canvas showing content.
    const captureInput = await page.evaluate(() => {
      const canvas = typeof window.__captureCanvas === 'function' ? window.__captureCanvas() : null;
      return {
        source: window.__captureCanvasSource || 'missing',
        width: canvas ? canvas.width : 0,
        height: canvas ? canvas.height : 0,
        captureStream: canvas ? typeof canvas.captureStream : 'missing',
        mediaRecorder: typeof MediaRecorder,
      };
    });
    console.error('SPINE_CAPTURE_INPUT=' + JSON.stringify(captureInput));
    const recState = await page.evaluate(() => (typeof window.__startRecording === 'function' ? window.__startRecording() : 'missing'));
    console.error(`Skin ${label}: recorder ${recState}`);
    if (recState !== 'recording') {
      lastCaptureError = `MediaRecorder failed to start (${recState})`;
      console.error(`Capture with skin ${label} failed: ${lastCaptureError}`);
      break;
    }

    console.error('RECORDER_STATE=recording');
    await new Promise((resolve) => setTimeout(resolve, captureDuration * 1000));

    await page.evaluate(() => {
      if (window.__stopRecording) window.__stopRecording();
    });

    try {
      videoDataUrl = await page.waitForFunction(() => window.__videoData, { timeout: 15000 }).then((h) => h.jsonValue());
    } catch {
      videoDataUrl = null;
    }
    if (!videoDataUrl) {
      // Headless MediaRecorder can return no Blob even though the real Spine
      // canvas is visibly animating. Keep the live page for CDP frame recovery.
      chosenSkin = skin;
      lastCaptureError = 'No video data captured by MediaRecorder';
      console.error(`Capture with skin ${label} failed: ${lastCaptureError}`);
      break;
    }
    chosenSkin = skin;
    console.error(`Capture skin: ${label} (peak ${framePeak})`);
    break;
  }

  if (!videoDataUrl) {
    const livePeak = await page.evaluate(() =>
      typeof window.__framePeak === 'function' ? window.__framePeak() : -1).catch(() => -1);
    const peak = Math.max(lastVisibleFramePeak, livePeak);
    if (shouldRecoverVisibleCanvas({alpha:args.alpha,peak,minPeak:FRAME_PEAK_MIN})) {
      // Keep the last validated visible-frame peak: WebGL readPixels can return
      // an empty back buffer after MediaRecorder stops despite visible motion
      // immediately before recording ended.
      console.error('MEDIARECORDER_CAPTURE_INCOMPLETE: recovering validated visible live canvas');
      videoDataUrl = 'canvas-fallback';
    } else {
      throw new Error(`Capture failed: ${lastCaptureError || 'selected default skin produced no visible content'}`);
    }
  }

  const videoPath = path.join(tempDir, 'browser-recording.webm');
  if (args.alpha) {
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-framerate', String(args.fps), '-i', path.join(tempDir, 'alpha-frames', '%06d.png'), '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', '-deadline', 'realtime', '-cpu-used', '8', videoPath], { stdio: 'inherit' });
  } else if (videoDataUrl !== 'canvas-fallback') {
    fs.writeFileSync(videoPath, Buffer.from(videoDataUrl.split(',')[1], 'base64'));
  }
  // Headless Chromium may display a nonempty WebGL canvas while
  // MediaRecorder captures uniform dark frames on legacy Spine 3.8 runtimes.
  // Sample the ENCODED result, not just a live player pixel, and if it is
  // effectively blank, capture deterministic PNG frames from the real Spine
  // runtime and encode those as the WebM source. These temporary frames never
  // leave the private runner and are not included in any artifact.
  if (!args.alpha) {
    // Match the final RGB motion verifier. Grayscale can erase genuine
    // low-luminance chromatic artwork; the multi-frame motion gate below remains
    // mandatory, so this does not relax acceptance of blank or static videos.
    const encodedHasContent = (filename, duration) => {
      const seconds = [0,0.18,0.55,1,2];
      if (duration > 0) for (const part of [0.12,0.32,0.57,0.81,0.94])
        seconds.push(Math.max(0, duration * part));
      for (const ss of seconds.filter(x => x < duration || duration <= 0)) {
        try {
          const rgb = execFileSync('ffmpeg', [
            '-v','error','-ss',String(ss),'-i',filename,'-frames:v','1',
            '-vf','scale=48:48,format=rgb24','-f','rawvideo','-pix_fmt','rgb24','-',
          ], {stdio:['ignore','pipe','ignore'],maxBuffer:100000});
          if (hasVisibleRgbContent(rgb)) return true;
        } catch {}
      }
      return false;
    };
    // A decodable, nonblank MediaRecorder clip can still contain almost no
    // changing frames when headless WebGL stalls. Reuse the exact strict motion
    // gate before accepting it; a failure routes through the same-animation
    // real-canvas capture below rather than weakening the acceptance threshold.
    const hasSufficientMotion = (filename) => {
      try {
        const output = execFileSync(process.execPath, [
          path.join(repoRoot, 'scripts/verify-preview-motion.mjs'), filename,
        ], { encoding: 'utf8', timeout: 120000, maxBuffer: 2 * 1024 * 1024 });
        if (output.trim()) console.error(output.trim());
        return true;
      } catch (error) {
        const detail = [error.stdout, error.stderr].map(value => String(value || '').trim())
          .filter(Boolean).join(' ');
        console.error('RECORDED_WEBM_MOTION_INCOMPLETE ' + detail);
        return false;
      }
    };
    let mediaFrames=0;
    try{
      mediaFrames=Number(execFileSync('ffprobe',['-v','error','-count_frames',
        '-select_streams','v:0','-show_entries','stream=nb_read_frames',
        '-of','default=nw=1:nk=1',videoPath],{encoding:'utf8',timeout:30000}).trim())||0;
    }catch{mediaFrames=0;}
    const mediaBytes=fs.existsSync(videoPath) ? fs.statSync(videoPath).size : 0;
    const shortCapture=!fs.existsSync(videoPath) ||
      shouldUseCanvasFallback({bytes:mediaBytes,frames:mediaFrames,
      duration:captureDuration,fps:args.fps});
    if (shortCapture || !encodedHasContent(videoPath, captureDuration) || !hasSufficientMotion(videoPath)) {
      console.error('RECORDED_WEBM_INCOMPLETE: fallback to deterministic on-screen Spine rendering');
      const framesDir = path.join(tempDir,'deterministic-frames');
      fs.mkdirSync(framesDir,{recursive:true});
      const requestedDuration = Math.max(.25, Math.min(30, captureDuration || effectiveDuration || 1));
      // Preserve the requested export FPS in the deterministic recovery path.
      // The frame-count helper bounds temporary PNG capture to 1800 frames.
      const fallbackFps = deterministicFallbackFps(args.fps);
      const frameCount = fallbackFrameCount({fps:fallbackFps,duration:requestedDuration});
      const duration = frameCount / fallbackFps;
      const intervalMs = 1000 / fallbackFps;
      console.error('DETERMINISTIC_CAPTURE_FPS=' + fallbackFps + ' FRAME_COUNT=' + frameCount);
      // The browser still renders a visible WebGL scene, but Playwright's
      // fake-clock pause can prevent Spine's rAF/WebGL compositor from drawing.
      // Capture REAL on-screen canvas frames using wall-clock rAF and Chromium's
      // compositor. All PNGs stay in this private runner's temporary folder.
      await page.evaluate(name=>{
        const player=window.__exportPlayer;
        const canvas=typeof window.__captureCanvas==='function'?window.__captureCanvas():null;
        if(!player || !canvas || !player.animationState)
          throw new Error('No active Spine runtime or capture canvas for real-time fallback');
        window.__setPlayerAnimation(player, name);
      },targetAnimation);
      console.error('CANVAS_FALLBACK_CAPTURE=started');
      console.error('DETERMINISTIC_CAPTURE_SOURCE=SPINE_WEBGL_CANVAS');
      const canvasReady = await page.evaluate(() => {
        const canvas = typeof window.__captureCanvas === 'function' ? window.__captureCanvas() : null;
        return Boolean(canvas && canvas.width > 0 && canvas.height > 0 &&
          typeof window.__captureCanvasPng === 'function');
      });
      if (!canvasReady) throw new Error('SPINE_WEBGL_READPIXELS_NOT_CAPTUREABLE');
      let visibleFrames=0;
      const frameHashes=new Set();
      for(let frame=0;frame<frameCount;frame++){
        await new Promise(r=>setTimeout(r,Math.max(10,intervalMs)));
        // Read the complete WebGL framebuffer that passed __framePeak, flip its
        // bottom-left origin into a 2D canvas, then encode that pixel buffer.
        const captureResult = await page.evaluate(() =>
          typeof window.__captureCanvasPng === 'function' ? window.__captureCanvasPng() : null);
        const pngDataUrl = captureResult && captureResult.dataUrl;
        if (typeof pngDataUrl !== 'string' || !pngDataUrl.startsWith('data:image/png;base64,'))
          throw new Error('SPINE_WEBGL_READPIXELS_PNG_UNAVAILABLE');
        if (frame === 0 && captureResult.stats)
          console.error('SPINE_READPIXELS_FRAME_STATS=' + JSON.stringify(captureResult.stats));
        const png = Buffer.from(pngDataUrl.slice('data:image/png;base64,'.length), 'base64');
        if (png.length < 100) throw new Error('SPINE_WEBGL_CANVAS_PNG_EMPTY');
        const rgb = execFileSync('ffmpeg', [
          '-v', 'error', '-f', 'image2pipe', '-i', 'pipe:0',
          '-vf', 'scale=64:64', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
        ], { input: png, timeout: 20000, maxBuffer: 1024 * 1024 });
        if (hasVisibleScreenshotPixels(rgb)) visibleFrames++;
        frameHashes.add(createHash('sha256').update(png).digest('hex'));
        fs.writeFileSync(path.join(framesDir,String(frame).padStart(6,'0')+'.png'),png);
      }
      if(visibleFrames<2)throw new Error('No visible real-time Spine frames');
      if(frameHashes.size<2)throw new Error('Selected animation has no changing canvas frames');
      console.error('REALTIME_CANVAS_CAPTURE_PASS VISIBLE_FRAMES='+visibleFrames+' DISTINCT='+frameHashes.size);
      console.error('CANVAS_FALLBACK_CAPTURE=passed');
      const recovered=path.join(tempDir,'deterministic.webm');
      const encodeArgs=[
        '-y','-v','error','-framerate',String(fallbackFps),
        '-start_number','0','-i',path.join(framesDir,'%06d.png'),
        '-c:v','libvpx-vp9','-pix_fmt','yuv420p','-deadline','realtime',
        '-cpu-used','8','-threads','3','-auto-alt-ref','0',recovered,
      ];
      try {
        execFileSync('ffmpeg',encodeArgs,{stdio:['ignore','pipe','pipe'],maxBuffer:4*1024*1024});
      } catch (error) {
        const stderr=String(error.stderr||'').replaceAll(tempDir,'[renderer-temp]').slice(0,1200);
        console.error('DETERMINISTIC_FFMPEG_ENCODE_FAILED ' + JSON.stringify({
          status:Number.isInteger(error.status)?error.status:null,
          signal:error.signal||null,
          code:error.code||null,
          stderr,
        }));
        throw error;
      }
      if (!encodedHasContent(recovered,duration))
        throw new Error('Spine runtime generated blank deterministic frames; artwork requires native inspection');
      if (!hasSufficientMotion(recovered))
        throw new Error('Selected Spine animation still has insufficient distinct motion after real-canvas recovery');
      const actualFrames=Number(execFileSync('ffprobe',['-v','error','-count_frames',
        '-select_streams','v:0','-show_entries','stream=nb_read_frames',
        '-of','default=nw=1:nk=1',recovered],{encoding:'utf8',timeout:30000}).trim())||0;
      if(actualFrames<frameCount-2)throw new Error('Recovered canvas animation is missing encoded frames');
      fs.copyFileSync(recovered,videoPath);
      fs.rmSync(framesDir,{recursive:true,force:true});
      console.error('DETERMINISTIC_FRAME_FALLBACK_PASS FRAMES='+actualFrames);
    }
  }
  const webmBuffer = fs.readFileSync(videoPath);

  await context.close();

  const videoSize = webmBuffer.length;
  console.error(`MediaRecorder recording: ${videoPath} (${videoSize} bytes)`);

  if (videoSize < 100) {
    console.error('Recorded video is too small, possibly empty');
    process.exit(1);
  }

  const outputPath = args.output || `${args.uploadId}-${targetAnimation}-preview.webm`;
  fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
  fs.copyFileSync(videoPath, outputPath);

  console.error(`WebM saved: ${outputPath} (${webmBuffer.length} bytes, ${canvasWidth}x${canvasHeight})`);

  // MediaRecorder can start before the first real frame lands on the canvas,
  // and the amount of leading black it captures varies per run (7 frames for
  // one variant, 21 for another), so waiting a fixed time is not reliable.
  // Measure the file that was actually recorded and drop a leading *flat* black
  // run. Deliberate fade-ins ramp out of black and are kept.
  //
  // This runs before the quality ladder and the posters are generated, so all
  // three WebM variants and all three WebP posters inherit the trimmed start.
  const leadResult = args.alpha ? {} : trimBlackLead(outputPath, {
    label: path.basename(outputPath),
    log: (line) => console.error(line),
  });
  if (leadResult.trimmed) {
    console.error(`Black lead trimmed: ${leadResult.cut} frame(s) removed before export`);
  }

  const qualitySource = path.join(tempDir, 'quality-source.webm');
  fs.copyFileSync(outputPath, qualitySource);

  // Use ffmpeg to generate 3 qualities of WebM and 3 WebP posters
  const baseOutputPath = outputPath.replace(/\.webm$/i, '');
  const outPaths = {
    webmHigh: outputPath,
    webmMedium: `${baseOutputPath}-medium.webm`,
    webmLow: `${baseOutputPath}-low.webm`,
    webpHigh: `${baseOutputPath}.webp`,
    webpMedium: `${baseOutputPath}-medium.webp`,
    webpLow: `${baseOutputPath}-low.webp`,
  };
  // Accessible to the output-metadata builder after the try/catch block.

  // Битрейт считаем от числа пикселей кадра. Раньше стояло фиксированное
  // 1200k, а на кадре 1644x1612 это меньше половины бита на пиксель —
  // картинка рассыпается, и это выглядит как низкий фреймрейт.
  const pixels = videoWidth * videoHeight;
  const bitrateFor = (bitsPerPixel) => {
    const kbps = Math.round((pixels * bitsPerPixel) / 1000);
    return `${Math.max(450, Math.min(6000, kbps))}k`;
  };
  const bitrates = { high: bitrateFor(120), medium: bitrateFor(60), low: bitrateFor(28) };
  
  // Calculate scaled dimensions (keeping aspect ratio, ensuring even numbers).
  //
  // The three tiers used to be absolute width caps: 1080 / 720 / 360. Because
  // calcScale returned the source size untouched whenever the source was
  // already at or below the cap, any clip rendered at 960 wide produced a
  // "720p" file that was byte-for-byte the 1080p one — the picker handed out
  // two names for the same video. Tiers are now proportional steps of the
  // source, so each one is genuinely smaller than the tier above it.
  function scaleTo(targetWidth) {
    if (videoWidth <= targetWidth) return `${videoWidth & ~1}x${videoHeight & ~1}`;
    const scale = targetWidth / videoWidth;
    const width = Math.round(videoWidth * scale) & ~1;
    const height = Math.round(videoHeight * scale) & ~1;
    return `${Math.max(2, width)}x${Math.max(2, height)}`;
  }

  // high = source, medium = 2/3 of source, low = 1/3 of source. Each step is
  // applied only when it actually shrinks the frame, so small clips keep a
  // readable size at the high tier instead of collapsing to a few pixels.
  const dimHigh = `${videoWidth & ~1}x${videoHeight & ~1}`;
  const dimMedium = scaleTo(Math.round(videoWidth * 0.66));
  const dimLow = scaleTo(Math.round(videoWidth * 0.33));
  console.error(`Quality ladder: high=${dimHigh} medium=${dimMedium} low=${dimLow}`);

  try {
    const { execSync } = await import('child_process');
    console.error(`Running ffmpeg to generate multiple qualities...`);
    
    // WebM Generation
    // High Quality
    // deadline=realtime заставляет кодировщик выдать все кадры: при
    // deadline=good он часть просто отбрасывает, и анимация идёт рывками.
    // lag-in-frames 0 убирает задержку между кадрами на выходе.
    const vp9 = (dim, bitrate, out) =>
      `ffmpeg -y -v error -i "${qualitySource}" -vf "fps=${args.fps},scale=${dim}:flags=lanczos" -c:v libvpx-vp9 -b:v ${bitrate} ` +
      `-pix_fmt ${args.alpha ? "yuva420p" : "yuv420p"} -fps_mode cfr -r ${args.fps} -deadline realtime -cpu-used 8 -lag-in-frames 0 ` +
      `-auto-alt-ref 0 -row-mt 1 -g ${args.fps} -threads 4 "${out}"`;

    // MediaRecorder already produces a VP9 full-resolution source. It was
    // wastefully transcoded AGAIN with 16 threads even for 1920px/long clips;
    // that exhausted ffmpeg resources for the four large legacy projects.
    // Preserve the original validated high-quality VP9 bytes, and encode only
    // genuinely smaller medium/low variants with bounded thread counts.
    // Re-encode every tier to constant-frame-rate output. MediaRecorder's
    // captureStream(fps) is only a requested maximum and its WebM timestamps
    // can be variable (15/120fps or 0/0 avg rate). Never publish the raw
    // MediaRecorder file as the high tier.
    execSync(vp9(dimHigh, bitrates.high, outPaths.webmHigh), { stdio: 'inherit' });
    // Never label a copied high-quality source as medium/low. A tier that
    // cannot be encoded is a failed render, not permission to substitute quality.
    execSync(vp9(dimMedium, bitrates.medium, outPaths.webmMedium), { stdio: 'inherit' });
    execSync(vp9(dimLow, bitrates.low, outPaths.webmLow), { stdio: 'inherit' });

    // The WebP is frame zero of this exact quality-tier WebM. A black or
    // transparent opening frame is preserved; no later frame is substituted.
    function convertToWebp(source, out, dim) {
      try {
        generateFirstFrameWebp(source, out);
      } catch (err) {
        throw new Error(`WebP generation failed for ${out}: ${err.message}`);
      }
    }
    const webpDims = {
      high: dimHigh,
      medium: dimMedium,
      low: dimLow,
    };
    for (const q of ['high', 'medium', 'low']) {
      const webmSrc = outPaths[`webm${q[0].toUpperCase()}${q.slice(1)}`];
      const webpOut = outPaths[`webp${q[0].toUpperCase()}${q.slice(1)}`];
      convertToWebp(webmSrc, webpOut, webpDims[q]);
    }
    console.error(`All three WebP posters verified against their own WebM frame zero.`);
  } catch (err) {
    console.error(`FFmpeg processing failed or skipped: ${err.message}`);
    // A failed encoder or poster is a failed render. Never publish a
    // partial ladder or substitute a different frame/quality.
    throw err;
  }

  function getFileSize(filePath) {
    return fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
  }

  let previewFrameCount = 0;
  let previewFps = 0;
  for (const output of [outPaths.webmHigh, outPaths.webmMedium, outPaths.webmLow]) {
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,nb_read_frames,avg_frame_rate', '-of', 'json', output], { encoding: 'utf8' }));
    const stream=probe.streams?.[0]||{};
    const frameCount = Number(stream.nb_read_frames);
    const [rateNumerator,rateDenominator]=String(stream.avg_frame_rate||'0/1').split('/').map(Number);
    const fps=rateDenominator>0?rateNumerator/rateDenominator:0;
    if (!(stream.width > 0) || !Number.isSafeInteger(frameCount) || frameCount <= 0 || fps<59.5)
      throw new Error(`Invalid rendered video or frame rate (${fps}fps): ${output}`);
    if (output === outPaths.webmHigh) {
      previewFrameCount = frameCount;
      previewFps = fps;
    }
  }
  const finalWebmBuffer = fs.existsSync(outPaths.webmHigh) ? fs.readFileSync(outPaths.webmHigh) : Buffer.from([]);
  
  const widthOf = (dim) => Number(String(dim).split('x')[0]) || 0;
  const meta = {
    animation: targetAnimation,
    animationFallbackUsed: Boolean(args.allowVisibleTrackFallback && targetAnimation !== requestedAnimation),
    skin: chosenSkin === null ? 'default' : chosenSkin,
    animationDuration: captureDuration,
    previewFrameCount,
    previewFps,
    sourceAnimationDuration: effectiveDuration || null,
    previewDurationInferred: !(effectiveDuration >= 0.5),
    // Real pixel width of each tier. The download picker labels its buttons
    // with these instead of a fixed "1080p/720p/360p", which only matched the
    // file for a handful of works and was wrong for the rest.
    animations: availableAnimations,
    skeleton: skeletonFile,
    atlas: atlasFile,
    textures: textureFiles,
    alpha: args.alpha,
    qualityWidths: { high: widthOf(dimHigh), medium: widthOf(dimMedium), low: widthOf(dimLow) },
    capturedDuration: captureDuration,
    width: videoWidth,
    height: videoHeight,
    skeletonWidth: rawSkelWidth,
    skeletonHeight: rawSkelHeight,
    bytes: finalWebmBuffer.length,
    sha256: finalWebmBuffer.length > 0 ? createHash('sha256').update(finalWebmBuffer).digest('hex') : '',
    isDefault,
    files: {
      webmHigh: getFileSize(outPaths.webmHigh),
      webmMedium: getFileSize(outPaths.webmMedium),
      webmLow: getFileSize(outPaths.webmLow),
      webpHigh: getFileSize(outPaths.webpHigh),
      webpMedium: getFileSize(outPaths.webpMedium),
      webpLow: getFileSize(outPaths.webpLow)
    }
  };
  fs.writeFileSync(outPaths.webmHigh + '.json', JSON.stringify(meta, null, 2));

  console.error(`Final High WebM size: ${meta.files.webmHigh} bytes`);
  console.log(JSON.stringify({ ...meta, ok: true, path: outputPath }));

  try { fs.rmSync(tempDir, { recursive: true }); } catch { }

} finally {
  await browser.close();
  try { fs.rmSync(tempDir, { recursive: true }); } catch { }
}

// Trigger full Spine export matrix after the workflow fix.
