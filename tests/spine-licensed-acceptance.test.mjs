import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const workflow = fs.readFileSync('.github/workflows/spine-licensed-acceptance.yml', 'utf8');
const harness = fs.readFileSync('scripts/spine-licensed-acceptance.mjs', 'utf8');

test('acceptance workflow uses a public Ubuntu runner and automatic repository token', () => {
  assert.ok(workflow.includes('runs-on: ubuntu-24.04'));
  assert.ok(workflow.includes('GITHUB_TOKEN: ${{ github.token }}'));
  const workflowLines = workflow.split(String.fromCharCode(10));
  assert.ok(workflowLines.some((line, index, lines) =>
    line === 'permissions:' && lines[index + 1] === '  contents: read'));
  assert.ok(workflowLines.some((line, index, lines) =>
    line === '    permissions:' && lines[index + 1] === '      contents: write'));
  assert.ok(workflow.includes("if: github.event_name != 'pull_request' && github.ref == 'refs/heads/main'"));
  assert.ok(workflow.includes('workflow_dispatch:'));
  assert.ok(workflow.includes('branches: [main]'));
});

test('acceptance writes directly to this repository instead of calling the Vercel upload API', () => {
  assert.ok(harness.includes('process.env.GITHUB_TOKEN'));
  assert.ok(harness.includes('https://api.github.com/repos/'));
  assert.ok(harness.includes('/git/blobs'));
  assert.ok(harness.includes('/git/trees'));
  assert.ok(harness.includes('/git/commits'));
  assert.ok(harness.includes('/git/refs/heads/main'));
  assert.doesNotMatch(harness, /api\/github-upload|multipart-upload-chunk|reassemble-file/);
});

test('queue entry is compatible with the trusted licensed exporter and remains hidden', () => {
  assert.match(harness, /sourceKind:\s*'spine-project'/);
  assert.match(harness, /conversionStatus:\s*'pending'/);
  assert.match(harness, /hiddenFromPublicLibrary:\s*true/);
  assert.match(harness, /previewPath:/);
  assert.match(harness, /projectFile:/);
  assert.doesNotMatch(harness, /testOnly:\s*true/);
});

test('dispatches the existing licensed exporter using the in-repository Actions token', () => {
  assert.ok(harness.includes('/dispatches'));
  assert.match(harness, /event_type:\s*'spine-project-export'/);
  assert.match(harness, /client_payload:\s*\{\s*uploadId/);
});

test('waits for actual licensed export artifacts and validates Spine 4.3 output', () => {
  assert.ok(harness.includes("const status = String(current.entry.conversionStatus || 'missing')"));
  assert.ok(harness.includes("if (status === 'ready') return current"));
  assert.ok(harness.includes('entry.skeleton'));
  assert.ok(harness.includes('entry.atlas'));
  assert.ok(harness.includes('entry.textures'));
  assert.ok(harness.includes('skeleton?.skeleton?.spine'));
  assert.ok(harness.includes('source bytes changed'));
});

test('checks real desktop and mobile Chromium canvas motion', () => {
  assert.match(harness, /width:\s*1280,\s*height:\s*800/);
  assert.match(harness, /width:\s*390,\s*height:\s*844/);
  assert.ok(harness.includes('canvas.screenshot'));
  assert.ok(harness.includes('Chromium Spine canvas did not change frames'));
});

test('cleanup removes the temporary index entry and every file even after a failure', () => {
  assert.ok(harness.includes('finally'));
  assert.ok(harness.includes('cleanupTemporaryProject'));
  assert.ok(harness.includes('sha: null'));
  assert.ok(harness.includes('hiddenFromPublicLibrary: true'));
});

test('credentials never enter the test harness or workflow diagnostics', () => {
  assert.doesNotMatch(harness, /SPINE_LICENSE|SPINE_LINUX_URL/);
  assert.doesNotMatch(harness, /console\.(?:log|warn|error)\([^\n]*(?:GITHUB_TOKEN|process\.env\.GITHUB_TOKEN)/);
  assert.doesNotMatch(workflow, /\$\{\{\s*secrets\.SPINE_LICENSE/);
  assert.doesNotMatch(workflow, /\$\{\{\s*secrets\.SPINE_LINUX_URL/);
});

test('cleanup remains pinned to the library shard that received the temporary project', () => {
  assert.ok(harness.includes("async function latestRootState(preferredCollection = '')"));
  assert.ok(harness.includes('const selectedFolders = preferredCollection'));
  assert.ok(harness.includes('folders.filter(folder => folder.path === preferredCollection)'));
  assert.ok(harness.includes('Original storage collection disappeared before cleanup'));
  assert.match(harness, /const targetCollection = collection/);
  assert.ok(harness.includes('latestRootState(targetCollection)'));
});

test('cleanup failure is fatal and cannot produce a green acceptance result', () => {
  assert.ok(harness.includes('let acceptanceError'));
  assert.ok(harness.includes('new AggregateError([acceptanceError, cleanupError]'));
  assert.ok(harness.includes('if (acceptanceError) throw acceptanceError'));
  assert.ok(harness.includes('CLEANUP_FAILED:'));
});
