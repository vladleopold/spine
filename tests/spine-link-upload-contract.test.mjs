import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const api = fs.readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
const exportScript = fs.readFileSync(new URL('../scripts/spine-link-project-cloud-export.mjs', import.meta.url), 'utf8');
const rewrite = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));

test('the upload API uses a bounded GitHub rate-limit-aware transport', () => {
  assert.match(api, /fetchWithGitHubRetry/);
  assert.match(api, /githubRateLimitFailure/);
  assert.match(api, /Retry-After/);
});

test('new pending Spine source projects dispatch to the public licensed exporter', () => {
  assert.match(api, /async function dispatchSpineProjectExport/);
  assert.match(api, /event_type:\s*'spine-project-export'/);
  assert.match(api, /action === 'update-index'[\s\S]*?dispatchSpineProjectExport/);
  assert.match(api, /sourceKind === 'spine-project'/);
  assert.match(api, /indexPath:\s*\w+/);
});

test('pending project export is explicitly routed through the configured public runner repository', () => {
  assert.match(api, /SPINE_LICENSED_EXPORT_REPO/);
  assert.match(api, /dispatchOwner/);
  assert.match(api, /dispatchRepo/);
  assert.match(api, /event_type:\s*'spine-project-export'/);
});

test('the cloud exporter accepts only the ephemeral repository-scoped Actions token', () => {
  assert.match(exportScript, /process\.env\.STORAGE_GITHUB_TOKEN\s*\|\|\s*process\.env\.GITHUB_TOKEN/);
  assert.match(exportScript, /const repo = 'vladleopold\/spine'/);
});

test('permanent /p/:id links resolve the current sharded library folder', () => {
  const page = rewrite.rewrites.find(item => item.source === '/p/:id');
  assert.equal(page?.destination, '/api/github-preview?entry=:id');
  assert.match(fs.readFileSync(new URL('../api/github-preview.js', import.meta.url), 'utf8'), /resolveEntryPath\(settings, entryId\)/);
});

test('licensed project export requires an explicit repository target', () => {
  assert.ok(api.includes("const exportRepository = String(process.env.SPINE_LICENSED_EXPORT_REPO || '').trim();"));
  assert.ok(api.includes('if (!exportRepository) {'));
  assert.ok(api.includes('SPINE_LICENSED_EXPORT_REPO must explicitly target the protected private exporter repository'));
  assert.ok(!api.includes('process.env.SPINE_LICENSED_EXPORT_REPO || `${settings.owner}/${settings.repo}`'));
});
