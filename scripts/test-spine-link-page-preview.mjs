import test from 'node:test';
import assert from 'node:assert/strict';
import { pageContainsPublishedPreview, pageHasPublishedPreviewSource } from './lib/spine-link-page-preview.mjs';
import { resolvePublicPreviewTarget } from './lib/public-preview-target.mjs';

test('accepts a published page only when its video element references the exact work asset directory', () => {
  const html = '<html><video muted loop><source src="https://spine-link.vercel.app/assets/library_03/Example/preview.webm?v=123"></video></html>';
  assert.equal(pageContainsPublishedPreview(html, 'library_03/Example'), true);
});

test('rejects a page whose video element points at a different work', () => {
  const html = '<video src="https://spine-link.vercel.app/assets/library_03/Other/preview.webm"></video>';
  assert.equal(pageContainsPublishedPreview(html, 'library_03/Example'), false);
});

test('rejects a page that has the media URL only in metadata but no video element', () => {
  const html = '<meta content="https://spine-link.vercel.app/assets/library_03/Example/preview.webm">';
  assert.equal(pageContainsPublishedPreview(html, 'library_03/Example'), false);
});

test('rejects a still-image-only page', () => {
  const html = '<img src="https://spine-link.vercel.app/assets/library_03/Example/preview.webp">';
  assert.equal(pageContainsPublishedPreview(html, 'library_03/Example'), false);
});


test('accepts runtime-discovered video sources from a hydrated public page', async () => {
  const { pageHasPublishedPreviewSource } = await import('./lib/spine-link-page-preview.mjs');
  assert.equal(pageHasPublishedPreviewSource([
    'https://spine-link.vercel.app/assets/library_03/Example/preview.webm?v=123',
  ], 'library_03/Example'), true);
});

test('rejects runtime video sources belonging to another work', async () => {
  const { pageHasPublishedPreviewSource } = await import('./lib/spine-link-page-preview.mjs');
  assert.equal(pageHasPublishedPreviewSource([
    'https://spine-link.vercel.app/assets/library_03/Other/preview.webm',
  ], 'library_03/Example'), false);
});

test('rejects runtime video sources outside the trusted public origin', async () => {
  const { pageHasPublishedPreviewSource } = await import('./lib/spine-link-page-preview.mjs');
  assert.equal(pageHasPublishedPreviewSource([
    'https://evil.example/assets/library_03/Example/preview.webm',
  ], 'library_03/Example'), false);
});


test('uses the persisted preview animation when the source has no indexed default', () => {
  const target = resolvePublicPreviewTarget({
    defaultAnimation: '',
    previewAnimation: 'Idle_01',
    allAnimationPreviews: {
      Idle_01: { webmPreview: 'https://cdn.example/idle.webm', webpPoster: 'https://cdn.example/idle.webp', previewDuration: 2.4 },
      Attack: { webmPreview: 'https://cdn.example/attack.webm', webpPoster: 'https://cdn.example/attack.webp', previewDuration: 1.2 },
    },
  });
  assert.equal(target.name, 'Idle_01');
  assert.equal(target.url, 'https://cdn.example/idle.webm');
  assert.equal(target.poster, 'https://cdn.example/idle.webp');
  assert.equal(target.duration, 2.4);
});

test('keeps the indexed source default ahead of the persisted generated preview', () => {
  const target = resolvePublicPreviewTarget({
    defaultAnimation: 'Walk',
    previewAnimation: 'Idle_01',
    allAnimationPreviews: {
      Walk: { webmPreview: 'https://cdn.example/walk.webm', webpPoster: 'https://cdn.example/walk.webp', previewDuration: 3 },
      Idle_01: { webmPreview: 'https://cdn.example/idle.webm', webpPoster: 'https://cdn.example/idle.webp', previewDuration: 2.4 },
    },
  });
  assert.equal(target.name, 'Walk');
  assert.equal(target.url, 'https://cdn.example/walk.webm');
});

test('an explicit requested animation overrides both stored selections', () => {
  const target = resolvePublicPreviewTarget({
    defaultAnimation: 'Walk',
    previewAnimation: 'Idle_01',
    allAnimationPreviews: {
      Walk: { webmPreview: 'https://cdn.example/walk.webm' },
      Idle_01: { webmPreview: 'https://cdn.example/idle.webm' },
      Attack: { webmPreview: 'https://cdn.example/attack.webm' },
    },
  }, { requestedAnimation: 'Attack' });
  assert.equal(target.name, 'Attack');
  assert.equal(target.url, 'https://cdn.example/attack.webm');
});

test('does not guess the first animation when neither default nor persisted preview selection exists', () => {
  const target = resolvePublicPreviewTarget({
    defaultAnimation: '',
    allAnimationPreviews: {
      Idle_01: { webmPreview: 'https://cdn.example/idle.webm', webpPoster: 'https://cdn.example/idle.webp' },
    },
  });
  assert.equal(target.name, '');
  assert.equal(target.url, '');
  assert.equal(target.poster, '');
});
