import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const workflow = fs.readFileSync(
  new URL('../.github/workflows/spine-link-project-export.yml', import.meta.url),
  'utf8',
);

test('licensed Editor readiness is reported without exposing credential values', () => {
  const step = workflow.indexOf('name: Report licensed Editor credential readiness');
  assert.ok(step >= 0, 'licensed credential readiness must be checked on every export run');
  const nextStep = workflow.indexOf('\n      - name:', step + 1);
  const block = workflow.slice(step, nextStep < 0 ? undefined : nextStep);
  assert.ok(block.includes('SPINE_EDITOR_CREDENTIALS_CONFIGURED=true'));
  assert.ok(block.includes('SPINE_EDITOR_CREDENTIALS_CONFIGURED=false'));
  assert.ok(block.includes('if: always()'));
  assert.doesNotMatch(block, /echo[^\n]*(?:SPINE_LICENSE|SPINE_LINUX_URL)/);
});

test('public storage repository directly receives Spine project export dispatches', () => {
  assert.ok(workflow.includes('repository_dispatch:'));
  assert.ok(workflow.includes('types: [spine-project-export]'));
  assert.ok(workflow.includes('runs-on: ubuntu-24.04'));
  assert.ok(!workflow.includes('workflow_call:'));
  assert.ok(!workflow.includes('3Spine-core'));
});

test('public exporter uses its own least-privilege GitHub token for storage writes', () => {
  assert.ok(workflow.includes('contents: write'));
  assert.ok(workflow.includes('STORAGE_GITHUB_TOKEN: ${{ github.token }}'));
});

test('push and pull-request validation never starts a licensed project export', () => {
  assert.ok(workflow.includes('pull_request:'));
  assert.ok(workflow.includes('push:'));
  const licensedJob = workflow.slice(workflow.indexOf('  licensed-project-export:'));
  const gate = licensedJob.match(/^    if: (.+)$/m)?.[1] || '';
  assert.match(gate, /github\.event_name == 'repository_dispatch'/);
  assert.match(gate, /github\.event_name == 'workflow_dispatch'/);
  assert.match(gate, /github\.event_name == 'schedule'/);
  assert.doesNotMatch(gate, /github\.event_name == 'push'/);
});

test('licensed Editor configuration is checked before any project is marked ready', () => {
  assert.ok(workflow.includes('SPINE_LICENSE'));
  assert.ok(workflow.includes('SPINE_LINUX_URL'));
  assert.ok(workflow.includes("cron: '17 * * * *'"));
  assert.ok(workflow.includes("github.event_name == 'schedule'"));
  assert.ok(workflow.includes('conversion will be recorded as needs-editor'));
  assert.ok(workflow.includes('node scripts/spine-link-project-cloud-export.mjs'));
});

const fullExportWorkflow = fs.readFileSync(
  new URL('../.github/workflows/spine-export-full.yml', import.meta.url),
  'utf8',
);

test('full export pushes detached-checkout commits with an explicit main refspec', () => {
  assert.match(fullExportWorkflow, /git push origin HEAD:main/);
  assert.doesNotMatch(fullExportWorkflow, /git push origin main/);
});

test('missing licensed Editor is persisted as needs-editor after queue selection', () => {
  const preflight = workflow.indexOf('name: Require licensed Spine Editor credentials');
  const queue = workflow.indexOf('name: Select authorized project from public storage queue');
  const install = workflow.indexOf('name: Install licensed Spine 4.3.26 Linux Editor');
  const exportStep = workflow.indexOf('name: Export actual Spine JSON, atlas and texture pages');
  assert.equal(preflight, -1, 'a fail-fast preflight must not bypass conversion status persistence');
  assert.ok(queue >= 0, 'queue selection must remain enabled');
  assert.ok(install > queue, 'Editor install follows selected project');
  assert.ok(exportStep > install, 'exporter must run after the optional Editor install');
  assert.ok(workflow.includes('conversion will be recorded as needs-editor'));
  assert.ok(workflow.includes('node scripts/spine-link-project-cloud-export.mjs'));
});

test('empty queue is explicitly reported as no-work, not confused with an export', () => {
  assert.ok(workflow.includes('name: Report empty queue as NO_WORK'));
  assert.ok(workflow.includes("steps.pick.outputs.found != 'true'"));
  assert.ok(workflow.includes('NO_WORK: no pending Spine project was selected'));
});

test('unrelated exporter pushes and PRs do not fail on pre-existing preview-index drift', () => {
  assert.match(fullExportWorkflow, /PR_BASE_SHA/);
  assert.ok(fullExportWorkflow.includes('PUSH_BASE_SHA: ${{ github.event.before }}'));
  assert.ok(fullExportWorkflow.includes('INDEX_BASE_SHA="$PR_BASE_SHA"'));
  assert.ok(fullExportWorkflow.includes('INDEX_BASE_SHA="$PUSH_BASE_SHA"'));
  assert.match(fullExportWorkflow, /git diff --quiet "\$INDEX_BASE_SHA" HEAD -- library_01\/index\.json scripts\/build-library01-preview-index\.mjs library_01\/preview-index/);
  assert.ok(fullExportWorkflow.includes('SKIP_LIBRARY01_INDEX_REBUILD_UNRELATED_PR'));
  assert.ok(fullExportWorkflow.includes('SKIP_LIBRARY01_INDEX_REBUILD_UNRELATED_PUSH'));
  assert.match(fullExportWorkflow, /node scripts\/build-library01-preview-index\.mjs[\s\S]*?git diff --exit-code -- library_01\/preview-index/);
});

test('licensed export reads protected settings from the existing Production environment', () => {
  const job = workflow.slice(workflow.indexOf('  licensed-project-export:'));
  assert.match(job, /^    environment: Production$/m);
  assert.ok(job.includes('SPINE_LICENSE: ${{ secrets.SPINE_LICENSE }}'));
  assert.ok(job.includes('SPINE_LINUX_URL: ${{ secrets.SPINE_LINUX_URL }}'));
});
