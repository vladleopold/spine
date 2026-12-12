import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chmodSync, mkdtempSync, rmSync, writeFileSync, mkdirSync, realpathSync } from 'node:fs';
import { resolveLegacyImagesDirectory, parseMissingImagesPaths, parseMissingImageAttachments, runLicensedSpineExport } from '../scripts/spine-editor-export.mjs';

test('resolve stale project-relative image path inside the isolated workspace', () => {
  const workspaceRoot = '/workspace';
  const projectDir = '/workspace/storage/library_02/upload-123';
  const imagesDir = path.join(projectDir, 'images');
  assert.equal(
    resolveLegacyImagesDirectory({ projectDir, imagesDir, workspaceRoot,
      missingPath: '../../../SpineVersion/Spine_sample_01/images/' }),
    '/workspace/SpineVersion/Spine_sample_01/images',
  );
});

test('maps a legacy Windows absolute images directory to a safe project-local directory', () => {
  const args = { projectDir:'/workspace/storage/library_02/upload-123',
    imagesDir:'/workspace/storage/library_02/upload-123/images', workspaceRoot:'/workspace' };
  assert.equal(resolveLegacyImagesDirectory({ ...args,
    missingPath:'C:\\Users\\EliaT\\Downloads\\bass machine images' }),
    '/workspace/storage/library_02/upload-123/bass machine images');
  assert.throws(() => resolveLegacyImagesDirectory({ ...args, missingPath:'/Users/name/project/images' }), /absolute/);
  assert.throws(() => resolveLegacyImagesDirectory({ ...args, missingPath:'../../../../tmp/images' }), /escapes/);
});

test('parse Editor image-path diagnostics without duplicate paths', () => {
  assert.deepEqual(parseMissingImagesPaths(`Images path not found: ../../../one/images/
Images path not found: ../../../one/images/
Images path not found: ../two/images/`),
  ['../../../one/images/', '../two/images/']);
});

test('parse missing source images reported for individual Spine attachments', () => {
  const output = [
    'Image for attachment [region: baozha_02, skeleton: YanShi, slot: effect] not found: baozha/baozha_02',
    'Image for attachment [region: dg1_17, skeleton: YanShi, slot: light] not found: daoguang1' + String.fromCharCode(92) + 'dg1_17',
    'Image for attachment [region: baozha_02, skeleton: YanShi, slot: effect] not found: baozha/baozha_02',
    'A separate warning without an attachment image path',
  ].join(String.fromCharCode(10));

  assert.deepEqual(parseMissingImageAttachments(output), [
    'baozha/baozha_02',
    'daoguang1/dg1_17',
  ]);
});

test('rebind missing project images to uploaded images/ and retry the real CLI without changing source', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'spine-editor-export-'));
  try {
    const workspaceRoot = root;
    const projectDir = path.join(root, 'storage', 'library_02', 'fixture-123');
    const imagesDir = path.join(projectDir, 'images');
    const output = path.join(projectDir, 'export');
    mkdirSync(imagesDir, { recursive:true });
    writeFileSync(path.join(imagesDir, 'texture.png'), 'image');
    const project = path.join(projectDir, 'spine.spine');
    writeFileSync(project, 'original project bytes');
    const counter = path.join(root, 'calls.txt');
    const cli = path.join(root, 'fake-spine');
    writeFileSync(cli, `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
if (args[0] === '--install') process.exit(0);
const out = args[args.indexOf('--output') + 1];
const counter = process.env.FAKE_SPINE_COUNTER;
const n = Number(fs.existsSync(counter) ? fs.readFileSync(counter, 'utf8') : 0) + 1;
fs.writeFileSync(counter, String(n));
if (n === 1) {
  console.error('Images path not found: ../../../SpineVersion/Spine_sample_01/images/');
  process.exit(0);
}
fs.mkdirSync(out, {recursive:true});
fs.writeFileSync(path.join(out,'spine.json'), JSON.stringify({skeleton:{spine:'4.3.26'},animations:{idle:{}}}));
fs.writeFileSync(path.join(out,'spine.atlas'), 'page.png\\nsize: 1,1\\nformat: RGBA8888\\nfilter: Linear,Linear\\nrepeat: none\\n');
fs.writeFileSync(path.join(out,'page.png'), 'png');
`);
    chmodSync(cli, 0o755);
    const original = fs.readFileSync(project);
    const result = runLicensedSpineExport({ cli, project, output, images:imagesDir,
      workspaceRoot, license:'test-license', timeoutMs:10000, env:{FAKE_SPINE_COUNTER:counter} });
    assert.equal(fs.readFileSync(counter, 'utf8'), '2');
    assert.equal(result.remappedPaths.length, 1);
    assert.equal(realpathSync(result.remappedPaths[0]), realpathSync(imagesDir));
    assert.deepEqual(fs.readFileSync(project), original);
    assert.ok(fs.existsSync(path.join(output, 'spine.json')));
    assert.ok(fs.existsSync(path.join(output, 'spine.atlas')));
    assert.ok(fs.existsSync(path.join(output, 'page.png')));
  } finally {
    rmSync(root, {recursive:true,force:true});
  }
});


test('installs the licensed activation code with the documented CLI command before exporting', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'spine-editor-activation-'));
  try {
    const projectDir = path.join(root, 'storage', 'library_02', 'activation-fixture');
    const imagesDir = path.join(projectDir, 'images');
    const output = path.join(projectDir, 'export');
    mkdirSync(imagesDir, { recursive:true });
    writeFileSync(path.join(projectDir, 'spine.spine'), 'source project');
    const calls = path.join(root, 'calls.jsonl');
    const cli = path.join(root, 'fake-spine');
    writeFileSync(cli, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const input = fs.readFileSync(0, 'utf8');
fs.appendFileSync(process.env.FAKE_SPINE_CALLS, JSON.stringify({args, input}) + '\\n');
if (args[0] === '--install') process.exit(0);
process.exit(0);
`);
    chmodSync(cli, 0o755);

    runLicensedSpineExport({
      cli,
      project:path.join(projectDir, 'spine.spine'),
      output,
      images:imagesDir,
      workspaceRoot:root,
      license:'test-activation-code',
      timeoutMs:10000,
      env:{FAKE_SPINE_CALLS:calls},
    });

    const invocations = fs.readFileSync(calls, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
    assert.deepEqual(invocations.map(call => call.args), [
      ['--install', 'test-activation-code'],
      ['--update', '4.3.26', '--input', path.join(projectDir, 'spine.spine'),
        '--output', output, '--export', 'json+pack'],
    ]);
    assert.equal(invocations[0].input, '');
    assert.equal(invocations[1].input, '',
      'the activation code must not be piped into the export command');
  } finally {
    rmSync(root, {recursive:true,force:true});
  }
});

test('aborts before project export when licensed CLI activation fails', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'spine-editor-activation-failure-'));
  try {
    const projectDir = path.join(root, 'storage', 'library_02', 'activation-failure');
    const imagesDir = path.join(projectDir, 'images');
    mkdirSync(imagesDir, { recursive:true });
    writeFileSync(path.join(projectDir, 'spine.spine'), 'source project');
    const calls = path.join(root, 'calls.jsonl');
    const cli = path.join(root, 'fake-spine');
    writeFileSync(cli, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_SPINE_CALLS, JSON.stringify(args) + '\\n');
process.exit(args[0] === '--install' ? 19 : 0);
`);
    chmodSync(cli, 0o755);

    assert.throws(() => runLicensedSpineExport({
      cli,
      project:path.join(projectDir, 'spine.spine'),
      output:path.join(projectDir, 'export'),
      images:imagesDir,
      workspaceRoot:root,
      license:'test-activation-code',
      timeoutMs:10000,
      env:{FAKE_SPINE_CALLS:calls},
    }), /Spine Editor activation failed, exit 19/);

    const invocations = fs.readFileSync(calls, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
    assert.deepEqual(invocations, [['--install', 'test-activation-code']],
      'the project must not be exported when license activation fails');
  } finally {
    rmSync(root, {recursive:true,force:true});
  }
});

test('rebinds a legacy Windows absolute Spine images path inside the upload workspace', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'spine-editor-windows-path-'));
  try {
    const projectDir = path.join(root, 'storage', 'library_03', 'bass-machine');
    const imagesDir = path.join(projectDir, 'images');
    const output = path.join(projectDir, 'export');
    mkdirSync(imagesDir, { recursive:true });
    writeFileSync(path.join(imagesDir, 'Arm.png'), 'image');
    const project = path.join(projectDir, 'bass_machine.spine');
    writeFileSync(project, 'original project bytes');
    const counter = path.join(root, 'calls.txt');
    const cli = path.join(root, 'fake-spine');
    writeFileSync(cli, `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
if (args[0] === '--install') process.exit(0);
const out = args[args.indexOf('--output') + 1];
const counter = process.env.FAKE_SPINE_COUNTER;
const n = Number(fs.existsSync(counter) ? fs.readFileSync(counter, 'utf8') : 0) + 1;
fs.writeFileSync(counter, String(n));
if (n === 1) {
  console.error('Images path not found: C:\\\\Users\\\\EliaT\\\\Downloads\\\\bass machine images');
  process.exit(0);
}
if (!fs.existsSync(path.join(path.dirname(args[args.indexOf('--input') + 1]), 'bass machine images', 'Arm.png'))) {
  console.error('Windows image directory was not rebound');
  process.exit(7);
}
fs.mkdirSync(out, {recursive:true});
fs.writeFileSync(path.join(out,'spine.json'), JSON.stringify({skeleton:{spine:'4.3.26'},animations:{idle:{}}}));
fs.writeFileSync(path.join(out,'spine.atlas'), 'page.png\\nsize: 1,1\\nformat: RGBA8888\\nfilter: Linear,Linear\\nrepeat: none\\n');
fs.writeFileSync(path.join(out,'page.png'), 'png');
`);
    chmodSync(cli, 0o755);
    const original = fs.readFileSync(project);
    const result = runLicensedSpineExport({ cli, project, output, images:imagesDir,
      workspaceRoot:root, license:'test-license', timeoutMs:10000, env:{FAKE_SPINE_COUNTER:counter} });
    const rebound = path.join(projectDir, 'bass machine images');
    assert.equal(fs.readFileSync(counter, 'utf8'), '2');
    assert.deepEqual(result.remappedPaths, [rebound]);
    assert.equal(realpathSync(rebound), realpathSync(imagesDir));
    assert.deepEqual(fs.readFileSync(project), original);
    assert.ok(fs.existsSync(path.join(output, 'spine.json')));
  } finally {
    rmSync(root, {recursive:true,force:true});
  }
});
