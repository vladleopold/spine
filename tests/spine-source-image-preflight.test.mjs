import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { inspectSourceImageManifest } from '../scripts/spine-source-image-preflight.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spine-source-image-preflight-'));
  const projectRoot = path.join(root, 'library_02', 'fixture-upload-001');
  const imagesRoot = path.join(projectRoot, 'images');
  const diagnosticsRoot = path.join(projectRoot, 'diagnostics');
  fs.mkdirSync(imagesRoot, { recursive: true });
  fs.mkdirSync(diagnosticsRoot, { recursive: true });

  return {
    projectRoot,
    imagesRoot,
    writeManifest(value) {
      fs.writeFileSync(
        path.join(diagnosticsRoot, 'source-image-manifest.json'),
        JSON.stringify(value, null, 2),
      );
    },
    writeImage(relativePath, bytes = 'image') {
      const target = path.join(imagesRoot, relativePath);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, bytes);
    },
    inspect() {
      return inspectSourceImageManifest({ projectRoot });
    },
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

test('allows a first diagnostic export when no previous source-image manifest exists', () => {
  const f = fixture();
  try {
    const result = f.inspect();
    assert.equal(result.ok, true);
    assert.equal(result.status, 'unverified');
    assert.equal(result.manifestFound, false);
  } finally {
    f.cleanup();
  }
});

test('blocks licensed export while previously reported source image paths are still absent', () => {
  const f = fixture();
  try {
    f.writeManifest({
      kind: 'spine-source-image-manifest',
      schemaVersion: 1,
      missingImagePathCount: 3,
      missingImagePaths: [
        'effects/flare/frame_01',
        'images/ui/shine_02',
        'portraits/hero.png',
      ],
    });

    const result = f.inspect();
    assert.equal(result.ok, false);
    assert.equal(result.status, 'blocked');
    assert.equal(result.missingImagePathCount, 3);
    assert.deepEqual(result.unresolvedPaths, [
      'effects/flare/frame_01',
      'images/ui/shine_02',
      'portraits/hero.png',
    ]);
  } finally {
    f.cleanup();
  }
});

test('passes after every previously missing image is restored with its original relative path', () => {
  const f = fixture();
  try {
    f.writeManifest({
      kind: 'spine-source-image-manifest',
      schemaVersion: 1,
      missingImagePathCount: 3,
      missingImagePaths: [
        'effects/flare/frame_01',
        'images/ui/shine_02',
        'portraits/hero.png',
      ],
    });
    f.writeImage('effects/flare/frame_01.png');
    f.writeImage('ui/shine_02.webp');
    f.writeImage('portraits/hero.png');

    const result = f.inspect();
    assert.equal(result.ok, true);
    assert.equal(result.status, 'ready');
    assert.equal(result.missingImagePathCount, 3);
    assert.deepEqual(result.unresolvedPaths, []);
  } finally {
    f.cleanup();
  }
});

test('does not pass when only some of the previously missing images are restored', () => {
  const f = fixture();
  try {
    f.writeManifest({
      kind: 'spine-source-image-manifest',
      schemaVersion: 1,
      missingImagePathCount: 2,
      missingImagePaths: ['effects/smoke/frame_01', 'effects/smoke/frame_02'],
    });
    f.writeImage('effects/smoke/frame_01.png');

    const result = f.inspect();
    assert.equal(result.ok, false);
    assert.equal(result.status, 'blocked');
    assert.deepEqual(result.unresolvedPaths, ['effects/smoke/frame_02']);
  } finally {
    f.cleanup();
  }
});

test('fails closed on unsafe paths and inconsistent diagnostic manifests', () => {
  const f = fixture();
  try {
    f.writeManifest({
      kind: 'spine-source-image-manifest',
      schemaVersion: 1,
      missingImagePathCount: 1,
      missingImagePaths: ['../../outside/secret'],
    });
    const unsafe = f.inspect();
    assert.equal(unsafe.ok, false);
    assert.equal(unsafe.status, 'invalid');
    assert.equal(unsafe.reason, 'unsafe-image-path');

    f.writeManifest({
      kind: 'spine-source-image-manifest',
      schemaVersion: 1,
      missingImagePathCount: 2,
      missingImagePaths: ['effects/smoke/frame_01'],
    });
    const inconsistent = f.inspect();
    assert.equal(inconsistent.ok, false);
    assert.equal(inconsistent.status, 'invalid');
    assert.equal(inconsistent.reason, 'manifest-count-mismatch');
  } finally {
    f.cleanup();
  }
});


import { readFileSync } from 'node:fs';

test('manual YanShi recovery blocks before downloading or activating the licensed Editor', () => {
  const workflow = readFileSync(
    new URL('../.github/workflows/recover-yanshi-003-fanji.yml', import.meta.url),
    'utf8',
  );
  const verify = workflow.indexOf('name: Verify exact source project and uploaded images');
  const preflight = workflow.indexOf('name: Preflight previously missing source images before licensed Editor');
  const install = workflow.indexOf('name: Install Spine Editor 4.3.26 and Linux display dependencies');
  assert.ok(verify >= 0 && preflight > verify && install > preflight);
  const step = workflow.slice(preflight, install);
  assert.match(step, /node scripts\/spine-source-image-preflight\.mjs/);
  assert.doesNotMatch(step, /continue-on-error:\s*true/);
});

test('automatic project export preflights source images before graphics setup, OIDC and Editor download', () => {
  const workflow = readFileSync(
    new URL('../.github/workflows/spine-link-project-export.yml', import.meta.url),
    'utf8',
  );
  const checkout = workflow.indexOf('name: Checkout exact stored project and exporter');
  const preflight = workflow.indexOf('name: Preflight previously missing source images before obtaining a license');
  const graphics = workflow.indexOf('name: Install isolated Linux graphics dependencies');
  const credentials = workflow.indexOf('name: Obtain license through exact-workflow OIDC relay');
  const editor = workflow.indexOf('name: Download and install official licensed Spine Linux Editor');
  assert.ok(checkout >= 0 && preflight > checkout && graphics > preflight &&
    credentials > graphics && editor > credentials);
  const step = workflow.slice(preflight, graphics);
  assert.match(step, /node scripts\/spine-source-image-preflight\.mjs/);
  assert.doesNotMatch(step, /continue-on-error:\s*true/);
});

test('cloud exporter independently blocks known incomplete source manifests before calling Spine Editor', () => {
  const exporter = readFileSync(
    new URL('../scripts/spine-link-project-cloud-export.mjs', import.meta.url),
    'utf8',
  );
  const importAt = exporter.indexOf("from './spine-source-image-preflight.mjs'");
  const inspectAt = exporter.indexOf('inspectSourceImageManifest({ projectRoot: folder })');
  const licensedExportAt = exporter.indexOf('runLicensedSpineExport({');
  assert.ok(importAt >= 0 && inspectAt > importAt && licensedExportAt > inspectAt);
});
