import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('all direct asset write actions enforce library path confinement', () => {
  const api = readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
  for (const action of ['put-file', 'multipart-upload-chunk', 'reassemble-file']) {
    const start = api.indexOf(`if (action === '${action}')`);
    assert.ok(start >= 0, `${action} action must exist`);
    const next = api.indexOf("if (action === '", start + 1);
    const block = api.slice(start, next < 0 ? undefined : next);
    assert.match(block, /parseLibraryAssetPath/);
  }
});

test('main upload validates entry ownership before writing any uploaded files', () => {
  const api = readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
  const actionStart = api.indexOf('const normalizedSpineEntry = normalizeSpineExportEntry(entry);');
  const writeStart = api.indexOf('for (const file of files)', actionStart);
  const ownershipCheck = api.indexOf('canEditEntry(preexistingEntry, googlePayload)', actionStart);
  assert.ok(actionStart >= 0 && writeStart > actionStart, 'main upload file-write loop must exist');
  assert.ok(ownershipCheck > actionStart && ownershipCheck < writeStart,
    'existing entry ownership must be checked before asset writes');
});
