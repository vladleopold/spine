#!/usr/bin/env node
// Licensed Spine acceptance. Source project files remain on the ephemeral runner;
// only validated public runtime outputs are published temporarily for player E2E.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { runLicensedSpineExport } from './spine-editor-export.mjs';
import {
  fetchWithGitHubRetry,
  isGitHubRateLimitResponse,
  githubRateLimitRetryAfterMs,
} from './github-api-retry.mjs';
import { inspectSpineAtlasIntegrity } from './lib/spine-atlas-integrity.mjs';

const repo = process.env.GITHUB_REPOSITORY || '';
assert.equal(repo, 'vladleopold/spine', 'acceptance is restricted to its storage repository');
const token = String(process.env.GITHUB_TOKEN || '');
assert.ok(token, 'GitHub Actions token is unavailable');
// Keep the repository-write token out of the licensed Editor child process.
delete process.env.GITHUB_TOKEN;
const license = String(process.env.SPINE_LICENSE || '').trim();
const cli = String(process.env.SPINE_CLI || '');
assert.ok(license, 'SPINE_LICENSE is not configured');
assert.ok(cli && fs.existsSync(cli), 'Licensed Spine Editor CLI is unavailable');

const fixtureRoot = path.resolve(String(process.env.SPINE_FIXTURE_DIR || ''));
const site = String(process.env.SPINE_SITE_ORIGIN || 'https://spine-link.vercel.app').replace(/\/+$/, '');
const apiRoot = 'https://api.github.com/repos/' + repo;
const id = 'licensed-actions-e2e-' + new Date().toISOString().replace(/[:.]/g, '-') +
  '-' + crypto.randomBytes(5).toString('hex');
const sourceFile = 'spineboy-ess.spine';
const project = path.join(fixtureRoot, sourceFile);
const imageDir = path.join(fixtureRoot, 'images');
assert.ok(fs.statSync(project).isFile(), 'official Spineboy source project is missing');
assert.ok(fs.statSync(imageDir).isDirectory(), 'official Spineboy images directory is missing');

const imageFiles = fs.readdirSync(imageDir)
  .filter(name => /\.(png|jpe?g|webp)$/i.test(name))
  .sort();
assert.ok(imageFiles.length >= 30, 'expected the complete official Spineboy image folder');
const inputFiles = [
  { relative: sourceFile, local: project },
  ...imageFiles.map(name => ({ relative: 'images/' + name, local: path.join(imageDir, name) })),
];
for (const item of inputFiles) {
  assert.ok(fs.statSync(item.local).isFile(), 'missing local fixture file: ' + item.relative);
}

const sourceChecksums = new Map(
  inputFiles.map(item => [item.relative, sha256(fs.readFileSync(item.local))]),
);
const outputDir = path.join(
  process.env.RUNNER_TEMP || path.dirname(fixtureRoot),
  id + '-runtime-export',
);
const maxRateLimitWaitMs = 30 * 60 * 1000;
const retryDeadline = Date.now() + maxRateLimitWaitMs;
let collection = '';
let uploadPath = '';
let indexed = false;
let cleaned = false;

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function decodeBlob(blob) {
  if (blob?.encoding !== 'base64' || typeof blob.content !== 'string') {
    throw new Error('GitHub returned an unsupported Git blob encoding');
  }
  return Buffer.from(blob.content.replace(/\s/g, ''), 'base64');
}

async function assertOriginalSourcesUnchanged() {
  for (const item of inputFiles) {
    const actual = sha256(fs.readFileSync(item.local));
    assert.equal(actual, sourceChecksums.get(item.relative),
      'Spine Editor modified the original source file: ' + item.relative);
  }
  console.log('PASS: original .spine source and ' + imageFiles.length +
    ' source images remained local and byte-for-byte unchanged');
}

async function github(pathname, init = {}) {
  const url = apiRoot + pathname;
  const method = String(init.method || 'GET').toUpperCase();
  for (let attempt = 0; attempt < 6; attempt++) {
    const response = await fetchWithGitHubRetry(fetch, url, {
      ...init,
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers || {}),
      },
      signal: AbortSignal.timeout(60_000),
    }, { maxAttempts: 2, maxWaitMs: 8_000 });
    if (await isGitHubRateLimitResponse(response)) {
      const waitMs = githubRateLimitRetryAfterMs(response);
      const remaining = retryDeadline - Date.now();
      if (waitMs > 0 && waitMs <= remaining) {
        console.warn('GitHub Actions API rate limit; waiting ' +
          Math.ceil(waitMs / 1000) + 's before ' + method + ' ' + pathname);
        try { await response.body?.cancel?.(); } catch {}
        await delay(waitMs + 500);
        continue;
      }
      throw new Error('MAX_RATE_LIMIT_WAIT_EXHAUSTED: GitHub requested a retry beyond the remaining 30-minute budget');
    }
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      const error = new Error('GitHub ' + method + ' ' + pathname + ' returned HTTP ' +
        response.status + ': ' + String(payload.message || 'request failed').slice(0, 180));
      error.status = response.status;
      throw error;
    }
    if (response.status === 204) return null;
    return response.json();
  }
  throw new Error('GitHub request retry attempts exhausted: ' + method + ' ' + pathname);
}

async function latestRootState(preferredCollection = '') {
  const ref = await github('/git/refs/heads/main');
  const headSha = String(ref?.object?.sha || '');
  assert.ok(headSha, 'could not read main branch head');
  const commit = await github('/git/commits/' + headSha);
  const rootTreeSha = String(commit?.tree?.sha || '');
  assert.ok(rootTreeSha, 'could not read main root tree');
  const rootTree = await github('/git/trees/' + rootTreeSha);
  const folders = (rootTree.tree || [])
    .filter(entry => entry.type === 'tree' && /^library(?:_\d+)?$/.test(entry.path))
    .sort((a, b) => b.path.localeCompare(a.path, undefined, { numeric: true }));
  const selectedFolders = preferredCollection
    ? folders.filter(folder => folder.path === preferredCollection)
    : folders;
  if (preferredCollection && selectedFolders.length === 0) {
    throw new Error('Original storage collection disappeared before cleanup: ' + preferredCollection);
  }
  for (const folder of selectedFolders) {
    const tree = await github('/git/trees/' + folder.sha);
    const indexEntry = (tree.tree || []).find(entry =>
      entry.type === 'blob' && entry.path === 'index.json');
    if (!indexEntry) continue;
    const blob = await github('/git/blobs/' + indexEntry.sha);
    const items = JSON.parse(decodeBlob(blob).toString('utf8'));
    assert.ok(Array.isArray(items), 'storage index is not an array');
    return {
      headSha,
      rootTreeSha,
      collection: folder.path,
      collectionTreeSha: folder.sha,
      items,
    };
  }
  throw new Error('No indexed library_NN storage collection was found');
}

async function createBlob(bytes) {
  const blob = await github('/git/blobs', {
    method: 'POST',
    body: JSON.stringify({ content: bytes.toString('base64'), encoding: 'base64' }),
  });
  assert.ok(blob?.sha, 'GitHub did not return a blob SHA');
  return blob.sha;
}

async function commitTreeUpdate(state, treeEntries, message) {
  const tree = await github('/git/trees', {
    method: 'POST',
    body: JSON.stringify({ base_tree: state.rootTreeSha, tree: treeEntries }),
  });
  assert.ok(tree?.sha, 'GitHub did not create the Git tree');
  const commit = await github('/git/commits', {
    method: 'POST',
    body: JSON.stringify({ message, tree: tree.sha, parents: [state.headSha] }),
  });
  assert.ok(commit?.sha, 'GitHub did not create the Git commit');
  try {
    await github('/git/refs/heads/main', {
      method: 'PATCH',
      body: JSON.stringify({ sha: commit.sha, force: false }),
    });
    return commit.sha;
  } catch (error) {
    if ([409, 422].includes(error.status)) return null;
    throw error;
  }
}

function collectRuntimeOutput() {
  const names = fs.readdirSync(outputDir, { withFileTypes: true })
    .filter(item => item.isFile() &&
      /\.(json|atlas|png|jpe?g|webp)$/i.test(item.name) &&
      item.name !== 'source-proof.json')
    .map(item => item.name)
    .sort();
  const skeletonName = names.find(name => /\.json$/i.test(name));
  const atlasName = names.find(name => /\.atlas(?:\.txt)?$/i.test(name));
  const textureNames = names.filter(name => /\.(png|jpe?g|webp)$/i.test(name));
  assert.ok(skeletonName, 'licensed Editor produced no JSON skeleton');
  assert.ok(atlasName, 'licensed Editor produced no atlas');
  assert.ok(textureNames.length, 'licensed Editor produced no packed texture pages');
  return {
    files: names.map(name => ({ name, bytes: fs.readFileSync(path.join(outputDir, name)) })),
    skeletonName,
    atlasName,
    textureNames,
  };
}

function verifyRuntimeExport(runtime) {
  const skeleton = JSON.parse(
    fs.readFileSync(path.join(outputDir, runtime.skeletonName), 'utf8'),
  );
  assert.match(String(skeleton?.skeleton?.spine || ''), /^4\.3\./,
    'runtime export is not Spine 4.3');
  const animations = Object.keys(skeleton.animations || {});
  assert.ok(animations.length, 'runtime export has no playable animations');

  const atlas = fs.readFileSync(path.join(outputDir, runtime.atlasName), 'utf8');
  const pages = [...atlas.matchAll(/^([^\r\n]+\.(?:png|jpe?g|webp))\s*$/gmi)]
    .map(match => match[1].trim());
  assert.ok(pages.length, 'exported atlas has no texture-page entries');
  const exportedTextureNames = new Set(runtime.textureNames);
  for (const page of pages) {
    assert.ok(exportedTextureNames.has(page),
      'atlas texture page missing from exported runtime output: ' + page);
  }

  const integrity = inspectSpineAtlasIntegrity(skeleton, atlas);
  assert.ok(integrity.ok,
    'exported atlas is incomplete: ' + integrity.missingCount + ' attachment region(s) missing');
  console.log('PASS: genuine Spine 4.3 JSON, atlas, ' + runtime.textureNames.length +
    ' texture page(s), ' + animations.length + ' animation(s), atlas integrity');
  return { skeleton, animations };
}

async function publishRuntimePreview(runtime, verified) {
  const runtimeBlobs = [];
  for (const file of runtime.files) {
    // Only JSON/atlas/packed runtime texture outputs are passed to GitHub.
    // The original .spine source and images/ directory are never uploaded.
    runtimeBlobs.push({
      name: file.name,
      sha: await createBlob(file.bytes),
    });
  }

  for (let attempt = 0; attempt < 7; attempt++) {
    const state = await latestRootState(collection);
    collection = state.collection;
    uploadPath = collection + '/' + id;

    const skeletonPath = 'export/' + runtime.skeletonName;
    const atlasPath = 'export/' + runtime.atlasName;
    const textures = runtime.textureNames.map(name => 'export/' + name);
    const files = runtime.files.map(file => 'export/' + file.name);
    const entry = {
      id,
      title: 'Temporary licensed Spine 4.3 acceptance',
      uploadedAt: new Date().toISOString(),
      previewPath: uploadPath,
      sourceKind: 'licensed-e2e-runtime',
      conversionStatus: 'ready',
      hiddenFromPublicLibrary: true,
      files,
      skeleton: skeletonPath,
      atlas: atlasPath,
      textures,
      animations: verified.animations,
      defaultAnimation: verified.animations.find(name => /^run$/i.test(name)) ||
        verified.animations.find(name => /walk|run|idle/i.test(name)) || verified.animations[0],
      uploadedFilesCount: runtime.files.length,
    };
    const nextItems = state.items.filter(item => item?.id !== id);
    nextItems.push(entry);
    const indexBlobSha = await createBlob(Buffer.from(JSON.stringify(nextItems, null, 2)));
    const treeEntries = runtimeBlobs.map(item => ({
      path: uploadPath + '/export/' + item.name,
      mode: '100644',
      type: 'blob',
      sha: item.sha,
    }));
    treeEntries.push({
      path: collection + '/index.json',
      mode: '100644',
      type: 'blob',
      sha: indexBlobSha,
    });

    indexed = true;
    const committed = await commitTreeUpdate(
      state,
      treeEntries,
      'Licensed Spine acceptance: publish runtime-only fixture ' + id,
    );
    if (committed) {
      console.log('TEMPORARY_RUNTIME_PREVIEW_PUBLISHED id=' + id +
        ' collection=' + collection + ' runtime_files=' + runtime.files.length);
      return entry;
    }
  }
  throw new Error('Could not publish temporary runtime fixture after concurrent main-branch updates');
}

async function verifyPublicPlayer(entry) {
  const { chromium } = await import('playwright');
  const animation = entry.defaultAnimation;
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  try {
    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 390, height: 844 },
    ]) {
      const context = await browser.newContext({
        viewport,
        isMobile: viewport.width < 500,
        hasTouch: viewport.width < 500,
      });
      const page = await context.newPage();
      try {
        const errors = [];
        page.on('pageerror', error => errors.push(String(error.message || error)));
        const pageUrl = site + '/p/' + encodeURIComponent(id) +
          '?animation=' + encodeURIComponent(animation) + '&acceptance=' + Date.now();
        let response;
        for (let attempt = 0; attempt < 8; attempt++) {
          response = await page.goto(pageUrl, {
            waitUntil: 'domcontentloaded',
            timeout: 90_000,
          });
          if (response?.status() === 200) break;
          await delay(10_000);
        }
        assert.equal(response?.status(), 200, 'permanent /p/:id route did not resolve');
        const canvas = page.locator('#player canvas').first();
        await canvas.waitFor({ state: 'visible', timeout: 90_000 });
        await page.waitForFunction(() => {
          const element = document.querySelector('#player canvas');
          return element && element.width > 50 && element.height > 50;
        }, null, { timeout: 90_000 });
        await page.waitForTimeout(1800);
        let previous = sha256(await canvas.screenshot({ timeout: 30_000 }));
        let changed = false;
        for (let frame = 0; frame < 10; frame++) {
          await page.waitForTimeout(650);
          const current = sha256(await canvas.screenshot({ timeout: 30_000 }));
          if (current !== previous) {
            changed = true;
            break;
          }
          previous = current;
        }
        assert.ok(changed, 'Chromium Spine canvas did not change frames at ' +
          viewport.width + 'px. Browser errors: ' + errors.slice(0, 4).join(' | '));
        console.log('PASS: animated Spine canvas at ' + viewport.width + 'x' + viewport.height);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}

async function cleanupTemporaryProject() {
  const targetCollection = collection;
  assert.ok(targetCollection, 'temporary preview storage collection was not recorded');
  for (let attempt = 0; attempt < 7; attempt++) {
    const state = await latestRootState(targetCollection);
    const folderTree = await github('/git/trees/' + state.collectionTreeSha + '?recursive=1');
    if (folderTree.truncated) throw new Error('Cleanup refused: library tree is truncated');
    const entryPresent = state.items.some(item => item?.id === id);
    const deleteEntries = (folderTree.tree || [])
      .filter(item => item.type === 'blob' &&
        (item.path === id || item.path.startsWith(id + '/')))
      .map(item => ({
        path: state.collection + '/' + item.path,
        mode: '100644',
        type: 'blob',
        sha: null,
      }));
    if (!entryPresent && !deleteEntries.length) {
      cleaned = true;
      return;
    }
    const nextItems = state.items.filter(item => item?.id !== id);
    const indexBlobSha = await createBlob(Buffer.from(JSON.stringify(nextItems, null, 2)));
    deleteEntries.push({
      path: state.collection + '/index.json',
      mode: '100644',
      type: 'blob',
      sha: indexBlobSha,
    });
    const committed = await commitTreeUpdate(
      state,
      deleteEntries,
      'Licensed Spine acceptance: remove runtime-only fixture ' + id,
    );
    if (!committed) continue;

    const verified = await latestRootState(targetCollection);
    const remainingTree = await github('/git/trees/' + verified.collectionTreeSha + '?recursive=1');
    assert.ok(!verified.items.some(item => item?.id === id),
      'temporary runtime preview index entry remains after cleanup');
    assert.ok(!(remainingTree.tree || []).some(item =>
      item.type === 'blob' && (item.path === id || item.path.startsWith(id + '/'))),
    'temporary runtime preview files remain after cleanup');
    cleaned = true;
    console.log('PASS: temporary runtime preview has been removed from the public branch');
    return;
  }
  throw new Error('Cleanup could not update main after concurrent branch changes');
}

async function main() {
  console.log('START_LICENSED_ACCEPTANCE id=' + id + ' fixture_images=' + imageFiles.length);
  const exportResult = runLicensedSpineExport({
    cli,
    project,
    output: outputDir,
    images: imageDir,
    workspaceRoot: path.resolve(fixtureRoot, '..'),
    license,
    timeoutMs: 15 * 60 * 1000,
    env: {
      LIBGL_ALWAYS_SOFTWARE: '1',
      GALLIUM_DRIVER: 'llvmpipe',
    },
  });
  // Do not write or print Editor stdout/stderr. They can contain license metadata.
  const safeOutput = (String(exportResult.stdout || '') + '\n' + String(exportResult.stderr || ''))
    .replaceAll(license, '[REDACTED]')
    .replace(/Licensed to:.*$/gmi, 'Licensed to: [REDACTED]')
    .slice(-1600);
  if (exportResult.remappedPaths.length) {
    console.log('PASS: legacy image references were safely rebound inside the runner workspace (' +
      exportResult.remappedPaths.length + ')');
  }
  assert.ok(!safeOutput.includes(license), 'license redaction failed');
  await assertOriginalSourcesUnchanged();

  const runtime = collectRuntimeOutput();
  const verified = verifyRuntimeExport(runtime);
  const entry = await publishRuntimePreview(runtime, verified);
  await verifyPublicPlayer(entry);
  console.log('ACCEPTANCE=PASS id=' + id + ' collection=' + collection);
}

let acceptanceError = null;
try {
  await main();
} catch (error) {
  acceptanceError = error;
} finally {
  if (indexed && !cleaned) {
    try {
      await cleanupTemporaryProject();
    } catch (cleanupError) {
      console.error('CLEANUP_FAILED: temporary runtime preview could not be removed from the library shard (' +
        String(cleanupError?.message || cleanupError).slice(0, 180) + ')');
      acceptanceError = acceptanceError
        ? new AggregateError([acceptanceError, cleanupError], 'Acceptance failed and cleanup was not confirmed')
        : cleanupError;
    }
  }
  fs.rmSync(outputDir, { recursive: true, force: true });
}
if (acceptanceError) throw acceptanceError;
