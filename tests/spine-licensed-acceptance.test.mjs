import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const workflow = fs.readFileSync('.github/workflows/spine-licensed-acceptance.yml', 'utf8');
const harness = fs.readFileSync('scripts/spine-licensed-acceptance.mjs', 'utf8');

test('privileged acceptance is attached to the protected Production environment', () => {
  const job = workflow.slice(workflow.indexOf('  acceptance:'));
  assert.match(job, /^    environment: Production$/m);
});

test('acceptance workflow keeps the fixture and licensed editor on an ephemeral public runner', () => {
  assert.match(workflow, /runs-on: ubuntu-24\.04/);
  assert.match(workflow, /GITHUB_TOKEN:.*github\.token/);
  assert.match(workflow, /SPINE_LICENSE:.*secrets\.SPINE_LICENSE/);
  assert.match(workflow, /SPINE_LINUX_URL:.*secrets\.SPINE_LINUX_URL/);
  assert.match(workflow, /Install licensed Spine 4\.3\.26 Linux Editor/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /timeout-minutes: 45/);
  assert.match(workflow, /Deactivate licensed Spine session/);
});

test('original .spine source and source images never enter public Git objects', () => {
  assert.match(harness, /runLicensedSpineExport/);
  assert.match(harness, /sourceFile = 'spineboy-ess\.spine'/);
  assert.match(harness, /sourceChecksums/);
  assert.match(harness, /assertOriginalSourcesUnchanged/);
  assert.match(harness, /publishRuntimePreview/);
  assert.doesNotMatch(harness, /license\.txt/);
  assert.doesNotMatch(harness, /path: uploadPath \+ ['"]\/['"] \+ item\.relative/);
  assert.doesNotMatch(harness, /files: inputFiles\.map/);
  assert.doesNotMatch(harness, /projectFile:\s*sourceFile/);
});

test('public Git commits contain only validated runtime outputs and a hidden temporary index record', () => {
  assert.match(harness, /conversionStatus:\s*'ready'/);
  assert.match(harness, /hiddenFromPublicLibrary:\s*true/);
  assert.match(harness, /export\//);
  assert.match(harness, /skeleton:/);
  assert.match(harness, /atlas:/);
  assert.match(harness, /\btextures\b/);
  assert.match(harness, /animations:/);
  assert.match(harness, /inspectSpineAtlasIntegrity/);
  assert.match(harness, /commitTreeUpdate/);
  assert.match(harness, /sha:\s*null/);
});

test('the acceptance runs the local licensed Editor and does not dispatch a second public storage exporter', () => {
  assert.match(harness, /SPINE_CLI/);
  assert.match(harness, /SPINE_LICENSE/);
  assert.match(harness, /delete process\.env\.GITHUB_TOKEN/);
  assert.match(harness, /runLicensedSpineExport\(/);
  assert.doesNotMatch(harness, /event_type:\s*['"]spine-project-export['"]/);
  assert.doesNotMatch(harness, /github\(['"]POST['"],\s*['"]\/dispatches/);
});

test('validates genuine Spine 4.3 data and tests desktop and mobile production playback', () => {
  assert.match(harness, /skeleton\?\.skeleton\?\.spine/);
  assert.match(harness, /Object\.keys\(skeleton\.animations/);
  assert.match(harness, /inspectSpineAtlasIntegrity/);
  assert.match(harness, /width:\s*1280,\s*height:\s*800/);
  assert.match(harness, /width:\s*390,\s*height:\s*844/);
  assert.match(harness, /canvas\.screenshot/);
  assert.match(harness, /Chromium Spine canvas did not change frames/);
});

test('cleanup removes only the hidden runtime fixture and its generated output', () => {
  assert.match(harness, /finally/);
  assert.match(harness, /cleanupTemporaryProject/);
  assert.match(harness, /latestRootState\(targetCollection\)/);
  assert.match(harness, /library tree is truncated/i);
  assert.match(harness, /temporary runtime preview has been removed/i);
});

test('license and GitHub credentials are never printed into logs or uploaded as artifacts', () => {
  assert.doesNotMatch(harness, /console\.(?:log|warn|error)\([^\n]*(?:GITHUB_TOKEN|SPINE_LICENSE|SPINE_LINUX_URL)/);
  assert.match(harness, /replaceAll\(license, ['"]\[REDACTED\]['"]\)/);
  assert.match(workflow, /path: artifacts\/spine-licensed-acceptance\.log/);
  assert.doesNotMatch(workflow, /echo[^\n]*SPINE_LICENSE/);
  assert.doesNotMatch(workflow, /echo[^\n]*SPINE_LINUX_URL/);
});

test('cleanup failure is fatal and cannot produce a green acceptance result', () => {
  assert.ok(harness.includes('let acceptanceError'));
  assert.ok(harness.includes('new AggregateError([acceptanceError, cleanupError]'));
  assert.ok(harness.includes('if (acceptanceError) throw acceptanceError'));
  assert.ok(harness.includes('CLEANUP_FAILED:'));
});
