import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('missing licensed Editor persists needs-editor and never publishes export artifacts', () => {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'spine-needs-editor-'));
  try {
    const uploadId = 'fixture-upload-001';
    const uploadPath = 'library_01/' + uploadId;
    const storageRoot = path.join(temporaryRoot, 'storage');
    const projectFolder = path.join(storageRoot, uploadPath);
    fs.mkdirSync(path.join(projectFolder, 'images'), { recursive: true });
    fs.writeFileSync(path.join(projectFolder, 'fixture.spine'), 'fixture-only Spine source');
    const capturePath = path.join(temporaryRoot, 'github-api-calls.json');

    const env = {
      ...process.env,
      STORAGE_GITHUB_TOKEN: 'test-only-token',
      SPINE_LICENSE: '',
      SPINE_CLI: '',
      SPINE_STORAGE_WORKSPACE: storageRoot,
      SPINE_UPLOAD_ID: uploadId,
      SPINE_UPLOAD_PATH: uploadPath,
      SPINE_PROJECT_FILE: 'fixture.spine',
      SPINE_SITE_ORIGIN: 'https://spine-link.vercel.app',
      MOCK_GITHUB_CAPTURE: capturePath,
    };
    delete env.GITHUB_EVENT_PATH;

    const result = spawnSync(process.execPath, [
      '--import',
      path.join(repoRoot, 'tests/helpers/mock-github-storage-api.mjs'),
      path.join(repoRoot, 'scripts/spine-link-project-cloud-export.mjs'),
    ], {
      cwd: repoRoot,
      env,
      encoding: 'utf8',
      timeout: 15000,
    });

    assert.ifError(result.error);
    assert.equal(result.status, 78,
      'missing Editor must persist needs-editor and return EX_CONFIG\n' +
      String(result.stdout || '') + '\n' + String(result.stderr || ''));
    assert.match(result.stdout, /Spine project conversion status: needs-editor files: 0/);
    assert.equal(fs.existsSync(path.join(projectFolder, 'export')), false,
      'missing Editor must not create an export directory');

    const captured = JSON.parse(fs.readFileSync(capturePath, 'utf8'));
    const blobWrites = captured.calls.filter(call =>
      call.method === 'POST' && call.pathname.endsWith('/git/blobs'));
    assert.equal(blobWrites.length, 1, 'only the updated storage index may be written');
    const updatedIndex = JSON.parse(
      Buffer.from(blobWrites[0].body.content, 'base64').toString('utf8'),
    );
    assert.equal(updatedIndex[0].conversionStatus, 'needs-editor');
    assert.equal(updatedIndex[0].conversionError,
      'Licensed Spine Editor 4.3.26 cloud exporter is not configured');
    assert.equal(updatedIndex[0].skeleton, undefined);
    assert.equal(updatedIndex[0].atlas, undefined);
    assert.equal(updatedIndex[0].textures, undefined);
    assert.ok(captured.calls.some(call =>
      call.method === 'PATCH' && call.pathname.endsWith('/git/refs/heads/main')),
    'needs-editor status must be committed to the storage branch');
    assert.equal(captured.calls.some(call =>
      call.method === 'POST' && call.pathname.endsWith('/dispatches')),
    false, 'video rendering must not be dispatched for a non-export');
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});


import { inspectSpineAtlasIntegrity } from '../scripts/lib/spine-atlas-integrity.mjs';

test('accepts ordinary texture attachments whose atlas regions are present', () => {
  const skeleton = {
    skins: [{
      name: 'default',
      attachments: {
        body: {
          torso: { path: 'images/torso.png', width: 64, height: 64 },
          sleeve: { type: 'mesh', path: 'FX/sleeve' },
        },
      },
    }],
  };
  const atlas = [
    'page.png',
    'size: 1024, 1024',
    'format: RGBA8888',
    'filter: Linear, Linear',
    'repeat: none',
    'images/torso',
    'bounds: 0, 0, 64, 64',
    'FX/sleeve',
    'bounds: 64, 0, 64, 64',
  ].join('\n');

  const result = inspectSpineAtlasIntegrity(skeleton, atlas);
  assert.equal(result.ok, true);
  assert.equal(result.pageCount, 1);
  assert.equal(result.regionCount, 2);
  assert.equal(result.missingCount, 0);
  assert.deepEqual(result.missingRegions, []);
});

test('rejects sequence attachments when one or more numbered atlas regions are missing', () => {
  const skeleton = {
    skins: [{
      name: 'default',
      attachments: {
        effects: {
          spark: {
            path: 'FX_1/spark_',
            sequence: { count: 4, start: 0, digits: 2 },
          },
        },
      },
    }],
  };
  const atlas = [
    'page.png',
    'size: 1024, 1024',
    'format: RGBA8888',
    'filter: Linear, Linear',
    'repeat: none',
    'FX_1/spark_00',
    'bounds: 0, 0, 16, 16',
    'FX_1/spark_02',
    'bounds: 16, 0, 16, 16',
    'FX_1/spark_03',
    'bounds: 32, 0, 16, 16',
  ].join('\n');

  const result = inspectSpineAtlasIntegrity(skeleton, atlas);
  assert.equal(result.ok, false);
  assert.equal(result.missingCount, 1);
  assert.deepEqual(result.missingRegions, ['FX_1/spark_01']);
});

test('supports object-shaped skins and ignores attachments that do not reference texture regions', () => {
  const skeleton = {
    skins: {
      default: {
        effects: {
          bounds: { type: 'boundingbox', vertexCount: 8, vertices: [0, 0, 1, 1] },
          clipping: { type: 'clipping', end: 'body', vertexCount: 6, vertices: [0, 0, 1, 1, 2, 2] },
          path: { type: 'path', vertexCount: 2, vertices: [0, 0, 1, 1] },
          point: { type: 'point', x: 0, y: 0 },
          transform: { type: 'transform' },
        },
      },
    },
  };
  const atlas = [
    'page.png',
    'size: 64, 64',
    'format: RGBA8888',
    'filter: Linear, Linear',
    'repeat: none',
  ].join('\n');

  const result = inspectSpineAtlasIntegrity(skeleton, atlas);
  assert.equal(result.ok, true);
  assert.equal(result.pageCount, 1);
  assert.equal(result.regionCount, 0);
  assert.equal(result.missingCount, 0);
});

test('reports every missing sequence frame but caps diagnostic examples', () => {
  const skeleton = {
    skins: [{
      name: 'default',
      attachments: {
        effects: {
          spark: {
            path: 'FX_1/spark_',
            sequence: { count: 60, start: 0, digits: 2 },
          },
        },
      },
    }],
  };
  const result = inspectSpineAtlasIntegrity(skeleton, [
    'page.png',
    'size: 1024, 1024',
    'format: RGBA8888',
    'filter: Linear, Linear',
    'repeat: none',
  ].join('\n'));

  assert.equal(result.ok, false);
  assert.equal(result.missingCount, 60);
  assert.deepEqual(result.missingRegions, [
    'FX_1/spark_00','FX_1/spark_01','FX_1/spark_02','FX_1/spark_03',
    'FX_1/spark_04','FX_1/spark_05','FX_1/spark_06','FX_1/spark_07',
    'FX_1/spark_08','FX_1/spark_09','FX_1/spark_10','FX_1/spark_11',
  ]);
});


test('normalizes Windows separators and relative attachment paths before atlas comparison', () => {
  const skeleton = {
    skins: [{
      name: 'default',
      attachments: {
        body: {
          torso: { path: ['.', 'images', 'torso.png'].join(String.fromCharCode(92)) },
        },
      },
    }],
  };
  const atlas = [
    'page.png',
    'size: 64, 64',
    'format: RGBA8888',
    'filter: Linear, Linear',
    'repeat: none',
    'images/torso',
    'bounds: 0, 0, 32, 32',
  ].join('\n');

  const result = inspectSpineAtlasIntegrity(skeleton, atlas);
  assert.equal(result.ok, true);
  assert.equal(result.missingCount, 0);
});

test('missing Editor source images persist a safe aggregate failure and publish no runtime assets', () => {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'spine-missing-source-images-'));
  try {
    const uploadId = 'fixture-missing-images-001';
    const uploadPath = 'library_01/' + uploadId;
    const storageRoot = path.join(temporaryRoot, 'storage');
    const projectFolder = path.join(storageRoot, uploadPath);
    fs.mkdirSync(path.join(projectFolder, 'images'), { recursive: true });
    fs.writeFileSync(path.join(projectFolder, 'fixture.spine'), 'fixture-only Spine source');
    fs.writeFileSync(path.join(projectFolder, 'images', 'uploaded.png'), 'uploaded texture');
    const capturePath = path.join(temporaryRoot, 'github-api-calls.json');
    const cliPath = path.join(temporaryRoot, 'fake-spine-editor');

    fs.writeFileSync(cliPath, [
      '#!/usr/bin/env node',
      "const args = process.argv.slice(2);",
      "if (args[0] === '--install') process.exit(0);",
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "const outputIndex = args.indexOf('--output');",
      "const outputDirectory = args[outputIndex + 1];",
      "fs.mkdirSync(outputDirectory, { recursive: true });",
      "fs.writeFileSync(path.join(outputDirectory, 'fixture.json'), JSON.stringify({",
      "  skeleton: { spine: '4.3.26' }, animations: { idle: {} }, bones: [{ name: 'root' }],",
      "  skins: [{ name: 'default', attachments: { fx: {",
      "    region_a: { path: 'private/fx_a', width: 30, height: 40, rotation: 0 },",
      "    region_b: { path: 'private/fx_b', width: 50, height: 60, rotation: 0 },",
      "  } } }],",
      "}));",
      "console.error('Image for attachment [region: private_region_a, skeleton: fixture, slot: fx] not found: private/fx_a');",
      "console.error('Image for attachment [region: private_region_b, skeleton: fixture, slot: fx] not found: private/fx_b');",
      'process.exit(0);',
      '',
    ].join(String.fromCharCode(10)), 'utf8');
    fs.chmodSync(cliPath, 0o755);

    const env = {
      ...process.env,
      STORAGE_GITHUB_TOKEN: 'test-only-token',
      SPINE_LICENSE: 'test-only-license',
      SPINE_CLI: cliPath,
      SPINE_STORAGE_WORKSPACE: storageRoot,
      SPINE_UPLOAD_ID: uploadId,
      SPINE_UPLOAD_PATH: uploadPath,
      SPINE_PROJECT_FILE: 'fixture.spine',
      SPINE_SITE_ORIGIN: 'https://spine-link.vercel.app',
      MOCK_GITHUB_CAPTURE: capturePath,
    };
    delete env.GITHUB_EVENT_PATH;

    const result = spawnSync(process.execPath, [
      '--import',
      path.join(repoRoot, 'tests/helpers/mock-github-storage-api.mjs'),
      path.join(repoRoot, 'scripts/spine-link-project-cloud-export.mjs'),
    ], {
      cwd: repoRoot,
      env,
      encoding: 'utf8',
      timeout: 15000,
    });

    assert.ifError(result.error);
    assert.equal(result.status, 1, String(result.stdout || '') + String(result.stderr || ''));
    assert.match(result.stdout, /Spine project conversion status: failed files: 0/);
    assert.match(result.stdout, /2 missing source image files; individual paths redacted/);
    assert.doesNotMatch(result.stdout, /private_region_a|private_region_b|private\/fx_a|private\/fx_b/);

    const captured = JSON.parse(fs.readFileSync(capturePath, 'utf8'));
    const blobWrites = captured.calls.filter(call =>
      call.method === 'POST' && call.pathname.endsWith('/git/blobs'));
    assert.equal(blobWrites.length, 2, 'only the source manifest and updated index may be written');
    const decodedBlobs = blobWrites.map(call =>
      JSON.parse(Buffer.from(call.body.content, 'base64').toString('utf8')),
    );
    const manifest = decodedBlobs.find(value => value?.kind === 'spine-source-image-manifest');
    const updatedIndex = decodedBlobs.find(Array.isArray);
    assert.ok(manifest, 'a source-image diagnostic manifest must be persisted');
    assert.deepEqual(manifest.missingImagePaths, ['private/fx_a', 'private/fx_b']);
    assert.equal(manifest.references.length, 2);
    assert.deepEqual(
      manifest.references.map(({ path, width, height }) => ({ path, width, height })),
      [
        { path: 'private/fx_a', width: 30, height: 40 },
        { path: 'private/fx_b', width: 50, height: 60 },
      ],
    );
    const treeWrite = captured.calls.find(call =>
      call.method === 'POST' && call.pathname.endsWith('/git/trees'));
    assert.ok(treeWrite.body.tree.some(item =>
      item.path === uploadPath + '/diagnostics/source-image-manifest.json'),
    'diagnostic manifest is stored without becoming a public runtime asset');
    assert.equal(updatedIndex[0].conversionStatus, 'failed');
    assert.equal(updatedIndex[0].conversionError,
      'Runtime validation failed: 2 source image files are missing');
    assert.equal(updatedIndex[0].skeleton, undefined);
    assert.equal(updatedIndex[0].atlas, undefined);
    assert.equal(updatedIndex[0].textures, undefined);
    assert.equal(captured.calls.some(call =>
      call.method === 'POST' && call.pathname.endsWith('/dispatches')),
    false, 'video rendering must not be dispatched for an incomplete export');
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});
