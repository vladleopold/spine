import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const acceptanceWorkflow = fs.readFileSync('.github/workflows/spine-licensed-acceptance.yml', 'utf8');
const publicExporterWorkflow = fs.readFileSync('.github/workflows/spine-link-project-export.yml', 'utf8');
const fullExportWorkflow = fs.readFileSync('.github/workflows/spine-export-full.yml', 'utf8');
const uploadApi = fs.readFileSync('api/github-upload.js', 'utf8');
const harness = fs.readFileSync('scripts/spine-licensed-acceptance.mjs', 'utf8');

test('public licensed-acceptance workflow is validation-only and receives no credentials', () => {
  assert.match(acceptanceWorkflow, /name: Spine licensed export contract/);
  assert.match(acceptanceWorkflow, /^  pull_request:/m);
  assert.match(acceptanceWorkflow, /^  push:/m);
  assert.match(acceptanceWorkflow, /^  contract:/m);
  assert.doesNotMatch(acceptanceWorkflow, /^  acceptance:/m);
  assert.doesNotMatch(acceptanceWorkflow, /workflow_dispatch:/);
  assert.doesNotMatch(acceptanceWorkflow, /environment:\\s*Production/);
  assert.doesNotMatch(acceptanceWorkflow, /SPINE_LICENSE|SPINE_LINUX_URL/);
  assert.doesNotMatch(acceptanceWorkflow, /GITHUB_TOKEN:\\s*\\$\\{\\{/);
  assert.match(acceptanceWorkflow, /permissions:\\n  contents: read/);
  assert.doesNotMatch(acceptanceWorkflow, /contents: write/);
});

test('public storage project-export workflow only validates code and has no licensed dispatch listener', () => {
  assert.match(publicExporterWorkflow, /name: Spine-Link project export code validation/);
  assert.match(publicExporterWorkflow, /^  pull_request:/m);
  assert.match(publicExporterWorkflow, /^  push:/m);
  assert.doesNotMatch(publicExporterWorkflow, /repository_dispatch:/);
  assert.doesNotMatch(publicExporterWorkflow, /licensed-project-export:/);
  assert.doesNotMatch(publicExporterWorkflow, /SPINE_LICENSE:|SPINE_LINUX_URL:/);
  assert.match(publicExporterWorkflow, /scripts\\/spine-link-project-cloud-export\\.mjs/);
});

test('public upload API requires an explicit private destination and never falls back to itself', () => {
  assert.match(uploadApi, /const exportRepository = String\\(process\\.env\\.SPINE_LICENSED_EXPORT_REPO \\|\\| ''\\)/);
  assert.match(uploadApi, /if \\(!exportRepository\\)[\\s\\S]*?SPINE_LICENSED_EXPORT_REPO must explicitly target the protected private exporter repository/);
  assert.match(uploadApi, /event_type:\\s*'spine-project-export'/);
  assert.match(uploadApi, /dispatchOwner/);
  assert.match(uploadApi, /dispatchRepo/);
  assert.doesNotMatch(uploadApi, /SPINE_LICENSED_EXPORT_REPO \\|\\| `\\$\\{settings\\.owner\\}\\/\\$\\{settings\\.repo\\}`/);
});

test('full-export validation checks the upload API contract in both changed-file paths and sparse checkout', () => {
  assert.match(fullExportWorkflow, /- api\\/github-upload\\.js/);
  assert.match(fullExportWorkflow, /- \\/api\\/github-upload\\.js/);
  assert.match(fullExportWorkflow, /tests\\/spine-link-project-queue\\.test\\.mjs/);
});

test('private-runner helper keeps original sources local and publishes only validated runtime output', () => {
  assert.match(harness, /runLicensedSpineExport/);
  assert.match(harness, /sourceChecksums/);
  assert.match(harness, /assertOriginalSourcesUnchanged/);
  assert.match(harness, /publishRuntimePreview/);
  assert.match(harness, /inspectSpineAtlasIntegrity/);
  assert.doesNotMatch(harness, /license\\.txt/);
  assert.doesNotMatch(harness, /path: uploadPath \\+ ['"]\\/['"] \\+ item\\.relative/);
  assert.match(harness, /cleanupTemporaryProject/);
  assert.match(harness, /CLEANUP_FAILED:/);
  assert.match(harness, /if \\(acceptanceError\\) throw acceptanceError/);
});
