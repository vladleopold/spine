#!/usr/bin/env node
// Runs a disposable, real Spine 4.3 licensed-export acceptance test from inside
// the storage repository. All Git writes use the scoped GitHub Actions token.
// Licensed Editor credentials stay inside the existing exporter workflow.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import {
  fetchWithGitHubRetry,
  isGitHubRateLimitResponse,
  githubRateLimitRetryAfterMs,
} from './github-api-retry.mjs';

const repo = process.env.GITHUB_REPOSITORY || '';
assert.equal(repo, 'vladleopold/spine', 'acceptance is restricted to its storage repository');
const token = String(process.env.GITHUB_TOKEN || '');
assert.ok(token, 'GitHub Actions token is unavailable');
const fixtureRoot = path.resolve(String(process.env.SPINE_FIXTURE_DIR || ''));
assert.ok(fs.existsSync(path.join(fixtureRoot, 'spineboy-ess.spine')), 'official Spineboy fixture is missing');
const site = process.env.SPINE_SITE_ORIGIN || 'https://spine-link.vercel.app';
const apiRoot = 'https://api.github.com/repos/' + repo;
const id = 'licensed-actions-e2e-' + new Date().toISOString().replace(/[:.]/g, '-') +
  '-' + crypto.randomBytes(5).toString('hex');
const sourceFile = 'spineboy-ess.spine';
const imageDir = path.join(fixtureRoot, 'images');
const imageFiles = fs.readdirSync(imageDir).filter(name => /\.(png|jpe?g|webp)$/i.test(name)).sort();
assert.ok(imageFiles.length >= 30, 'expected the complete official Spineboy image folder');
const inputFiles = [
  { relative: sourceFile, local: path.join(fixtureRoot, sourceFile) },
  { relative: 'license.txt', local: path.join(fixtureRoot, 'license.txt') },
  ...imageFiles.map(name => ({ relative: 'images/' + name, local: path.join(imageDir, name) })),
];
for (const item of inputFiles) assert.ok(fs.statSync(item.local).isFile(), 'missing fixture file: ' + item.relative);

const maxRateLimitWaitMs = 30 * 60 * 1000;
const retryDeadline = Date.now() + maxRateLimitWaitMs;
const delayMs = 20_000;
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
        console.warn('GitHub Actions API rate limit; waiting ' + Math.ceil(waitMs / 1000) + 's before ' + method + ' ' + pathname);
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
    const indexEntry = (tree.tree || []).find(entry => entry.type === 'blob' && entry.path === 'index.json');
    if (!indexEntry) continue;
    const blob = await github('/git/blobs/' + indexEntry.sha);
    const items = JSON.parse(decodeBlob(blob).toString('utf8'));
    assert.ok(Array.isArray(items), 'storage index is not an array');
    return {
      headSha,
      rootTreeSha,
      collection: folder.path,
      collectionTreeSha: folder.sha,
      indexBlobSha: indexEntry.sha,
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

async function registerTemporaryProject() {
  const blobs = [];
  for (const item of inputFiles) {
    const bytes = fs.readFileSync(item.local);
    const sha = await createBlob(bytes);
    blobs.push({ ...item, sha, bytes });
  }
  for (let attempt = 0; attempt < 7; attempt++) {
    const state = await latestRootState(collection);
    collection = state.collection;
    uploadPath = collection + '/' + id;
    const entry = {
      id,
      title: 'Temporary licensed Spine 4.3 acceptance',
      uploadedAt: new Date().toISOString(),
      previewPath: uploadPath,
      sourceKind: 'spine-project',
      projectFile: sourceFile,
      imagesRoot: 'images',
      conversionStatus: 'pending',
      hiddenFromPublicLibrary: true,
      files: inputFiles.map(item => item.relative),
      skeleton: '',
      atlas: '',
      textures: [],
      animations: [],
      defaultAnimation: '',
      uploadedFilesCount: inputFiles.length,
    };
    const nextItems = state.items.filter(item => item?.id !== id);
    nextItems.push(entry);
    const indexBlobSha = await createBlob(Buffer.from(JSON.stringify(nextItems, null, 2)));
    const treeEntries = blobs.map(item => ({
      path: uploadPath + '/' + item.relative,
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
    // Set this before the ref update: a transport error can occur after GitHub
    // commits main, in which case finally must still attempt a lookup and cleanup.
    indexed = true;
    const committed = await commitTreeUpdate(
      state,
      treeEntries,
      'Licensed Spine Actions acceptance: register ' + id,
    );
    if (committed) {
      console.log('TEMPORARY_PROJECT_REGISTERED id=' + id + ' collection=' + collection +
        ' source_files=' + inputFiles.length);
      await verifyCommittedOriginalSources();
      return;
    }
  }
  throw new Error('Could not register temporary project after concurrent main-branch updates');
}

async function verifyCommittedOriginalSources() {
  const state = await latestRootState(collection);
  const folderTree = await github('/git/trees/' + state.collectionTreeSha + '?recursive=1');
  if (folderTree.truncated) throw new Error('Storage library tree was truncated after upload');
  const files = new Map((folderTree.tree || []).map(entry => [entry.path, entry]));
  const firstTexture = inputFiles.find(item => item.relative.startsWith('images/'));
  for (const relative of [sourceFile, firstTexture.relative]) {
    const node = files.get(id + '/' + relative);
    assert.ok(node?.type === 'blob' && node.sha, 'uploaded source file not committed: ' + relative);
    const stored = await github('/git/blobs/' + node.sha);
    const expected = fs.readFileSync(inputFiles.find(item => item.relative === relative).local);
    assert.equal(sha256(decodeBlob(stored)), sha256(expected),
      'source bytes changed in committed storage: ' + relative);
  }
  console.log('PASS: committed .spine project and source texture preserved byte-for-byte');
}

async function readCurrentProjectAndTree() {
  const state = await latestRootState(collection);
  const folderTree = await github('/git/trees/' + state.collectionTreeSha + '?recursive=1');
  if (folderTree.truncated) throw new Error('Storage library tree was truncated during acceptance');
  const byPath = new Map((folderTree.tree || []).map(entry => [entry.path, entry]));
  const entry = state.items.find(item => item?.id === id);
  return { state, entry, byPath };
}

async function readStoredBlob(byPath, relativePath) {
  const node = byPath.get(id + '/' + relativePath);
  assert.ok(node?.type === 'blob' && node.sha, 'missing stored acceptance asset: ' + relativePath);
  return decodeBlob(await github('/git/blobs/' + node.sha));
}

async function waitForLicensedExport() {
  const deadline = Date.now() + 27 * 60 * 1000;
  while (Date.now() < deadline) {
    const current = await readCurrentProjectAndTree();
    assert.ok(current.entry, 'temporary project entry disappeared before export completed');
    const status = String(current.entry.conversionStatus || 'missing');
    console.log('LICENSED_EXPORT_STATUS=' + status);
    if (status === 'ready') return current;
    if (status === 'needs-editor') {
      throw new Error('LICENSED_EXPORT_BLOCKED: the existing exporter recorded needs-editor');
    }
    if (status === 'failed') {
      throw new Error('LICENSED_EXPORT_FAILED: ' + String(current.entry.conversionError || 'unknown').slice(0, 180));
    }
    await delay(delayMs);
  }
  throw new Error('LICENSED_EXPORT_TIMEOUT: no ready export within 27 minutes');
}

async function verifyRuntimeExport(current) {
  const entry = current.entry;
  assert.match(String(entry.skeleton || ''), /^export\/.+\.(?:json|skel)$/i);
  assert.match(String(entry.atlas || ''), /^export\/.+\.atlas(?:\.txt)?$/i);
  assert.ok(Array.isArray(entry.textures) && entry.textures.length, 'export has no texture pages');
  assert.ok(Array.isArray(entry.animations) && entry.animations.length, 'export has no animation names');

  const skeletonBytes = await readStoredBlob(current.byPath, entry.skeleton);
  assert.ok(entry.skeleton.endsWith('.json'), 'acceptance requires a JSON runtime export');
  const skeleton = JSON.parse(skeletonBytes.toString('utf8'));
  assert.match(String(skeleton?.skeleton?.spine || ''), /^4\.3\./, 'runtime export is not Spine 4.3');
  assert.ok(Object.keys(skeleton.animations || {}).length, 'runtime export has no playable animations');

  const atlas = (await readStoredBlob(current.byPath, entry.atlas)).toString('utf8');
  const pages = [...atlas.matchAll(/^([^\r\n]+\.(?:png|jpe?g|webp))\s*$/gmi)].map(match => match[1].trim());
  assert.ok(pages.length, 'exported atlas has no texture-page entries');
  const exportedTextureNames = new Set(entry.textures.map(value => String(value).split('/').at(-1)));
  for (const page of pages) {
    assert.ok(exportedTextureNames.has(page), 'atlas texture page missing from entry: ' + page);
  }
  for (const texture of entry.textures) {
    await readStoredBlob(current.byPath, texture);
  }
  console.log('PASS: genuine Spine 4.3 JSON, atlas, texture pages and animations stored');
  return { entry, skeleton };
}

async function verifyPublicPlayer(entry) {
  const { chromium } = await import('playwright');
  const animation = entry.animations.find(name => /^run$/i.test(name)) ||
    entry.animations.find(name => /walk|run|idle/i.test(name)) || entry.animations[0];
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
        for (let attempt = 0; attempt < 5; attempt++) {
          response = await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 90_000 });
          if (response?.status() === 200) break;
          await delay(15_000);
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
        assert.ok(changed, 'Chromium Spine canvas did not change frames at ' + viewport.width +
          'px. Browser errors: ' + errors.slice(0, 4).join(' | '));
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
  assert.ok(targetCollection, 'temporary project storage collection was not recorded');
  for (let attempt = 0; attempt < 7; attempt++) {
    const state = await latestRootState(targetCollection);
    const folderTree = await github('/git/trees/' + state.collectionTreeSha + '?recursive=1');
    if (folderTree.truncated) throw new Error('Cleanup refused: library tree is truncated');
    const entryPresent = state.items.some(item => item?.id === id);
    const deleteEntries = (folderTree.tree || [])
      .filter(item => item.type === 'blob' && (item.path === id || item.path.startsWith(id + '/')))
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
      'Licensed Spine Actions acceptance: remove ' + id,
    );
    if (committed) {
      cleaned = true;
      console.log('PASS: temporary project index entry and uploaded/exported files removed');
      return;
    }
  }
  throw new Error('Cleanup could not update main after concurrent branch changes');
}

async function main() {
  console.log('START_LICENSED_ACCEPTANCE id=' + id + ' fixture_images=' + imageFiles.length);
  await registerTemporaryProject();
  const dispatch = await github('/dispatches', {
    method: 'POST',
    body: JSON.stringify({
      event_type: 'spine-project-export',
      client_payload: { uploadId: id },
    }),
  });
  assert.equal(dispatch, null);
  console.log('PASS: dispatched the existing licensed public Spine Editor workflow');
  const current = await waitForLicensedExport();
  const runtime = await verifyRuntimeExport(current);
  await verifyPublicPlayer(runtime.entry);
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
      console.error('CLEANUP_FAILED: temporary project could not be removed from the library shard (' +
        String(cleanupError?.message || cleanupError).slice(0, 180) + ')');
      acceptanceError = acceptanceError
        ? new AggregateError([acceptanceError, cleanupError], 'Acceptance failed and cleanup was not confirmed')
        : cleanupError;
    }
  }
}
if (acceptanceError) throw acceptanceError;
