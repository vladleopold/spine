import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const api = fs.readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
const rewrite = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));

test('the upload API uses a bounded GitHub rate-limit-aware transport', () => {
  assert.match(api, /fetchWithGitHubRetry/);
  assert.match(api, /githubRateLimitFailure/);
  assert.match(api, /Retry-After/);
});

test('new pending Spine source projects are dispatched to the public licensed exporter', () => {
  assert.match(api, /async function dispatchSpineProjectExport/);
  assert.match(api, /event_type:\s*'spine-project-export'/);
  assert.match(api, /action === 'update-index'[\s\S]*?dispatchSpineProjectExport/);
  assert.match(api, /sourceKind === 'spine-project'/);
});

test('permanent /p/:id links resolve the current sharded library folder', () => {
  const page = rewrite.rewrites.find(item => item.source === '/p/:id');
  assert.equal(page?.destination, '/api/github-preview?entry=:id');
  assert.match(fs.readFileSync(new URL('../api/github-preview.js', import.meta.url), 'utf8'), /resolveEntryPath\(settings, entryId\)/);
});
