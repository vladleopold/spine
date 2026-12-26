import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLibraryAssetPath } from '../lib/upload-path-security.mjs';

test('accepts assets inside the configured public library namespaces', () => {
  assert.deepEqual(parseLibraryAssetPath('library/entry-123/skeleton.json'), {
    library: 'library',
    entryId: 'entry-123',
    relativePath: 'skeleton.json',
  });
  assert.deepEqual(parseLibraryAssetPath('library_02/entry_456/textures/atlas.png'), {
    library: 'library_02',
    entryId: 'entry_456',
    relativePath: 'textures/atlas.png',
  });
});

test('rejects repository-root and non-library writes', () => {
  for (const path of [
    'index.json',
    '.github/workflows/deploy.yml',
    'data-science/index.json',
    'api/github-upload.js',
    'library/entry-123/../../index.json',
    'library/entry-123/..\\index.json',
    '/library/entry-123/image.png',
    'library//image.png',
    'library/../entry/image.png',
    'library/entry-123/',
  ]) {
    assert.equal(parseLibraryAssetPath(path), null, path);
  }
});

test('rejects malformed namespace, entry id, and control characters', () => {
  for (const path of [
    'library_x/entry/file.png',
    'library_1x/entry/file.png',
    'library/../file.png',
    'library/entry/\\u0000file.png',
    'library/entry/a'.repeat(250),
  ]) {
    assert.equal(parseLibraryAssetPath(path), null, path);
  }
});
