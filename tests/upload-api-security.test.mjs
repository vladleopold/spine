import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('all direct asset write actions enforce library path confinement', () => {
  const api = readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
  for (const action of ['put-file', 'multipart-upload-chunk', 'reassemble-file', 'anchor-source-proof']) {
    const start = api.indexOf(`if (action === '${action}')`);
    assert.ok(start >= 0, `${action} action must exist`);
    const next = api.indexOf("if (action === '", start + 1);
    const block = api.slice(start, next < 0 ? undefined : next);
    assert.match(block, /authorizeLibraryAssetWrite/);
  }
});

test('main upload validates entry ownership before writing any uploaded files', () => {
  const api = readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
  const actionStart = api.indexOf("if (!settings.owner || !settings.repo || !uploadPath || !entry || !previewHtml || files.length < 3)");
  const normalizeStart = api.indexOf('const normalizedSpineEntry = normalizeSpineExportEntry(entry);', actionStart);
  const writeStart = api.indexOf('for (const file of files)', normalizeStart);
  const ownershipCheck = api.indexOf('canEditEntry(preexistingEntry, googlePayload)', normalizeStart);
  assert.ok(actionStart >= 0 && normalizeStart > actionStart && writeStart > normalizeStart, 'main upload file-write loop must exist');
  assert.ok(ownershipCheck > actionStart && ownershipCheck < writeStart,
    'existing entry ownership must be checked before asset writes');
});

test('anonymous uploads cannot assign a victim email as the public owner', () => {
  const api = readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
  assert.equal((api.match(/if\s*\(!googlePayload\?\.email\)\s*delete\s+nextEntry\.ownerEmail/g) || []).length, 2);
});

test('main upload protects preview and manifest from unclaimed overwrites', () => {
  const api = readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
  const actionStart = api.indexOf("if (!settings.owner || !settings.repo || !uploadPath || !entry || !previewHtml || files.length < 3)");
  const action = api.slice(actionStart);
  assert.match(action, /if\s*\(currentPreview\s*&&\s*!preexistingEntry\)/);
  assert.match(action, /if\s*\(currentManifest\s*&&\s*!preexistingEntry\)/);
});

test('main upload replaces an existing owned entry instead of appending a duplicate', () => {
  const api = readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
  const actionStart = api.indexOf("if (!settings.owner || !settings.repo || !uploadPath || !entry || !previewHtml || files.length < 3)");
  const action = api.slice(actionStart);
  assert.match(action, /existingEntry\s*\?\s*currentEntries\.map/);
});

test('data-science catalog writes cannot be redirected by request payloads', () => {
  const api = readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
  assert.match(api, /process\.env\.DATA_SCIENCE_BASE_PATH\s*\|\|\s*'data-science'/);
  assert.doesNotMatch(api, /process\.env\.DATA_SCIENCE_BASE_PATH\s*\|\|\s*body\?\.dataScience\?\.basePath/);
});

test('GitHub repository and branch are never selected from an unauthenticated request body', () => {
  const api = readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
  const start = api.indexOf('    const settings = {');
  const end = api.indexOf('    };', start);
  assert.ok(start >= 0 && end > start, 'server settings block must exist');
  const settings = api.slice(start, end);
  assert.doesNotMatch(settings, /body\?\.settings\?\.(owner|repo|branch)/);
  assert.match(settings, /process\.env\.GITHUB_OWNER\s*\|\|\s*defaultOwner/);
  assert.match(settings, /process\.env\.GITHUB_REPO\s*\|\|\s*defaultRepo/);
  assert.match(settings, /process\.env\.GITHUB_BRANCH\s*\|\|\s*defaultBranch/);
});

test('request-supplied library base paths are constrained to library namespaces', () => {
  const api = readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
  assert.match(api, /SAFE_LIBRARY_BASE_PATH|\^library\(\?:_\\d\+\)\?\$/);
});
