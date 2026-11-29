import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const acceptanceWorkflow = fs.readFileSync('.github/workflows/spine-licensed-acceptance.yml', 'utf8');
const publicExporterWorkflow = fs.readFileSync('.github/workflows/spine-link-project-export.yml', 'utf8');
const fullExportWorkflow = fs.readFileSync('.github/workflows/spine-export-full.yml', 'utf8');
const uploadApi = fs.readFileSync('api/github-upload.js', 'utf8');
const harness = fs.readFileSync('scripts/spine-licensed-acceptance.mjs', 'utf8');

test('public licensed-acceptance workflow is validation-only and receives no credentials', () => {
  assert.ok(acceptanceWorkflow.includes('name: Spine licensed export contract'));
  assert.ok(acceptanceWorkflow.includes('  pull_request:'));
  assert.ok(acceptanceWorkflow.includes('  push:'));
  assert.ok(acceptanceWorkflow.includes('  contract:'));
  assert.ok(!acceptanceWorkflow.includes('  acceptance:'));
  assert.ok(!acceptanceWorkflow.includes('workflow_dispatch:'));
  assert.ok(!acceptanceWorkflow.includes('environment: Production'));
  assert.ok(!acceptanceWorkflow.includes('SPINE_LICENSE'));
  assert.ok(!acceptanceWorkflow.includes('SPINE_LINUX_URL'));
  assert.ok(!acceptanceWorkflow.includes('GITHUB_TOKEN:'));
  assert.ok(acceptanceWorkflow.includes('contents: read'));
  assert.ok(!acceptanceWorkflow.includes('contents: write'));
});

test('public storage project-export workflow only validates code and has no licensed dispatch listener', () => {
  assert.ok(publicExporterWorkflow.includes('name: Spine-Link project export code validation'));
  assert.ok(publicExporterWorkflow.includes('  pull_request:'));
  assert.ok(publicExporterWorkflow.includes('  push:'));
  assert.ok(!publicExporterWorkflow.includes('repository_dispatch:'));
  assert.ok(!publicExporterWorkflow.includes('licensed-project-export:'));
  assert.ok(!publicExporterWorkflow.includes('SPINE_LICENSE:'));
  assert.ok(!publicExporterWorkflow.includes('SPINE_LINUX_URL:'));
  assert.ok(publicExporterWorkflow.includes('scripts/spine-link-project-cloud-export.mjs'));
});

test('public upload API requires an explicit private destination and never falls back to itself', () => {
  const start = uploadApi.indexOf('const exportRepository =');
  const end = uploadApi.indexOf('const repositoryMatch', start);
  assert.ok(start >= 0 && end > start, 'private export destination block must exist');
  const destinationBlock = uploadApi.slice(start, end);
  assert.ok(destinationBlock.includes("process.env.SPINE_LICENSED_EXPORT_REPO || ''"));
  assert.ok(destinationBlock.includes('if (!exportRepository)'));
  assert.ok(destinationBlock.includes('SPINE_LICENSED_EXPORT_REPO must explicitly target the protected private exporter repository'));
  assert.ok(!destinationBlock.includes('settings.owner'));
  assert.ok(!destinationBlock.includes('settings.repo'));
  assert.ok(uploadApi.includes("event_type: 'spine-project-export'"));
  assert.ok(uploadApi.includes('dispatchOwner'));
  assert.ok(uploadApi.includes('dispatchRepo'));
});

test('full-export validation includes upload API in changed-file paths and sparse checkout', () => {
  assert.ok(fullExportWorkflow.includes('      - api/github-upload.js'));
  assert.ok(fullExportWorkflow.includes('            /api/github-upload.js'));
  assert.ok(fullExportWorkflow.includes('tests/spine-link-project-queue.test.mjs'));
});

test('private-runner helper keeps original sources local and publishes only validated runtime output', () => {
  assert.ok(harness.includes('runLicensedSpineExport'));
  assert.ok(harness.includes('sourceChecksums'));
  assert.ok(harness.includes('assertOriginalSourcesUnchanged'));
  assert.ok(harness.includes('publishRuntimePreview'));
  assert.ok(harness.includes('inspectSpineAtlasIntegrity'));
  assert.ok(!harness.includes('license.txt'));
  assert.ok(harness.includes('cleanupTemporaryProject'));
  assert.ok(harness.includes('CLEANUP_FAILED:'));
  assert.ok(harness.includes('if (acceptanceError) throw acceptanceError'));
});
