import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const workflow = fs.readFileSync(
  new URL('../.github/workflows/spine-link-project-export.yml', import.meta.url),
  'utf8',
);

test('public storage repo accepts only the named project-export repository dispatch', () => {
  assert.match(workflow, /name: Spine-Link project export code validation/);
  assert.match(workflow, /^  repository_dispatch:\n    types:\n      - spine-project-export/m);
  assert.match(workflow, /  licensed_export:/);
  assert.match(workflow, /if:.*repository_dispatch/);
  assert.match(workflow, /scripts\/spine-link-project-credentials\.mjs/);
  assert.doesNotMatch(workflow, /SPINE_LICENSE:/);
  assert.doesNotMatch(workflow, /SPINE_LINUX_URL:/);
  assert.doesNotMatch(workflow, /STORAGE_GITHUB_TOKEN:/);
});

test('the runtime export uses GitHub OIDC and never scans the library queue', () => {
  assert.match(workflow, /id-token: write/);
  assert.match(workflow, /contents: write/);
  assert.match(workflow, /repository_dispatch/);
  assert.match(workflow, /client_payload\.uploadPath/);
  assert.match(workflow, /client_payload\.projectFile/);
  assert.doesNotMatch(workflow, /^  schedule:/m);
  assert.doesNotMatch(workflow, /^  workflow_dispatch:/m);
  assert.doesNotMatch(workflow, /library_\*\/index\.json/);
  assert.doesNotMatch(workflow, /library_\*\/\*\.spine/);
});

test('public code validation still runs on relevant workflow and exporter changes', () => {
  assert.match(workflow, /^  pull_request:/m);
  assert.match(workflow, /^  push:/m);
  assert.match(workflow, /scripts\/spine-link-project-cloud-export\.mjs/);
  assert.match(workflow, /scripts\/spine-editor-export\.mjs/);
  assert.match(workflow, /scripts\/github-api-retry\.mjs/);
  assert.match(workflow, /scripts\/test-spine-link-public-export-workflow\.mjs/);
  assert.match(workflow, /tests\/github-actions-oidc\.test\.mjs/);
});

test('validation job and hosted exporter have separate permissions and gates', () => {
  const validate = workflow.slice(workflow.indexOf('  validate:'));
  const exporter = workflow.slice(workflow.indexOf('  licensed_export:'));
  assert.match(validate, /if:.*repository_dispatch/);
  assert.match(validate, /runs-on: ubuntu-24\.04/);
  assert.match(validate, /node --check scripts\/spine-link-project-cloud-export\.mjs/);
  assert.match(validate, /node --check scripts\/spine-editor-export\.mjs/);
  assert.match(validate, /node --test[\s\S]*tests\/spine-editor-export\.test\.mjs/);
  assert.match(exporter, /runs-on: ubuntu-24\.04/);
  assert.match(exporter, /id-token: write/);
  assert.match(exporter, /contents: write/);
  assert.match(exporter, /timeout-minutes: 40/);\n  assert.match(exporter, /group: spine-link-licensed-editor-single-seat/);
});

test('the public runtime publisher uses only the run-scoped GITHUB_TOKEN', () => {
  const exporter = workflow.slice(workflow.indexOf('  licensed_export:'));
  assert.match(exporter, /GITHUB_TOKEN:\s*\$\{\{ github\.token \}\}/);
  assert.doesNotMatch(exporter, /SPINE_LINK_AGENT_API_KEY/);
  assert.doesNotMatch(exporter, /GITHUB_TOKEN:\s*\$\{\{ secrets\./);
});

test('validation and export use independent concurrency groups', () => {
  assert.match(workflow, /group: spine-link-project-export-validation-/);
  assert.match(workflow, /group: spine-link-project-export-/);
});
