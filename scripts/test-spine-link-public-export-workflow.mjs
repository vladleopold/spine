import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const workflow = fs.readFileSync(
  new URL('../.github/workflows/spine-link-project-export.yml', import.meta.url),
  'utf8',
);

test('public storage repo runs code validation only, never a licensed Editor job', () => {
  assert.match(workflow, /name: Spine-Link project export code validation/);
  assert.match(workflow, /  validate:/);
  assert.doesNotMatch(workflow, /licensed-project-export:/);
  assert.doesNotMatch(workflow, /SPINE_LICENSE:/);
  assert.doesNotMatch(workflow, /SPINE_LINUX_URL:/);
  assert.doesNotMatch(workflow, /STORAGE_GITHUB_TOKEN:/);
});

test('public storage repo does not consume runtime dispatches or scan the queue', () => {
  assert.doesNotMatch(workflow, /^  repository_dispatch:/m);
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
});

test('validation job checks source syntax and licensed Editor/exporter regression contracts', () => {
  const validate = workflow.slice(workflow.indexOf('  validate:'));
  assert.match(validate, /runs-on: ubuntu-24\.04/);
  assert.match(validate, /node --check scripts\/spine-link-project-cloud-export\.mjs/);
  assert.match(validate, /node --check scripts\/spine-editor-export\.mjs/);
  assert.match(validate, /node --test[\s\S]*tests\/spine-editor-export\.test\.mjs/);
});

test('public storage workflow does not have write permission', () => {
  assert.match(workflow, /permissions:\n  contents: read/);
  assert.doesNotMatch(workflow, /contents: write/);
});

test('only validation jobs are serialized per PR or ref', () => {
  assert.match(workflow, /group: spine-link-project-export-validation-/);
  assert.match(workflow, /cancel-in-progress: true/);
  assert.doesNotMatch(workflow, /group:.*queue/i);
});
